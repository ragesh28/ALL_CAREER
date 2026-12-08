from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from scripts.company_issue_history import reconcile_issues
from scripts.company_collection_policy import collection_paused
from scripts.company_monitor import build_monitor, write_monitor
from scripts.publish_company_catalog import merge_json


def row(name='Google', category='source_error', checked='2026-12-08T06:00:00Z'):
    return {'company':name,'category':category,'checked_at':checked}


class CompanyIssueHistoryTests(unittest.TestCase):
    def test_first_failure_date_survives_ten_days_and_missing_checks(self):
        first=row();state=reconcile_issues([first],{})
        later=row(checked='2026-12-18T06:00:00Z')
        state=reconcile_issues([later],state)
        self.assertEqual(later['issue_day'],'2026-12-08')
        stale=row(category='not_checked',checked=None)
        state=reconcile_issues([stale],state)
        self.assertEqual(stale['category'],'needs_review')
        self.assertEqual(stale['first_failed_at'],first['first_failed_at'])

    def test_recovery_removes_issue_and_later_failure_opens_a_new_episode(self):
        state=reconcile_issues([row()],{})
        healthy=row(category='working',checked='2026-12-09T06:00:00Z')
        state=reconcile_issues([healthy],state)
        self.assertNotIn('issue_day',healthy)
        self.assertFalse(state['entries']['google']['active'])
        failed=row(checked='2026-12-10T06:00:00Z')
        state=reconcile_issues([failed],state)
        self.assertEqual(failed['issue_day'],'2026-12-10')
        self.assertEqual(len(state['entries']['google']['previous_episodes']),1)

    def test_older_failure_cannot_reopen_a_verified_recovery(self):
        state=reconcile_issues([row()],{})
        state=reconcile_issues([row(category='working',checked='2026-12-09T06:00:00Z')],state)
        slow=row(checked='2026-12-08T07:00:00Z')
        state=reconcile_issues([slow],state)
        self.assertFalse(state['entries']['google']['active'])
        self.assertEqual(slow['category'],'not_checked')

    def test_same_india_day_and_midnight_boundary(self):
        rows=[row('Google',checked='2026-12-08T20:00:00Z'),row('Microsoft',checked='2026-12-09T03:00:00Z')]
        reconcile_issues(rows,{})
        self.assertEqual([r['issue_day'] for r in rows],['2026-12-09']*2)

    def test_existing_pauses_start_tracking_today_without_inventing_past_dates(self):
        rows=[row(checked='2026-12-07T06:00:00Z')]
        reconcile_issues(rows,{},['Google'])
        self.assertEqual(rows[0]['issue_day'],'2026-12-08')
        self.assertTrue(rows[0]['tracking_baseline'])

    def test_provider_outage_does_not_create_a_new_source_failure(self):
        current=row(category='provider_issue')
        state=reconcile_issues([current],{})
        self.assertNotIn('issue_day',current)
        self.assertFalse(state['entries'])

    def fixture(self,root):
        for name in ('scripts','workday_scraper','data/company_scraper2/runs','data/web'):
            (root/name).mkdir(parents=True,exist_ok=True)
        (root/'scripts/company_sources.json').write_text(json.dumps([{'company':'Google'}]))
        (root/'workday_scraper/big_company_jobs.json').write_text('[]')

    def test_persisted_issue_remains_visible_when_original_run_is_no_longer_fresh(self):
        with tempfile.TemporaryDirectory() as temp:
            root=Path(temp);self.fixture(root)
            now=datetime.now(timezone.utc)
            failed={'workflow_run_id':'1','workflow_file':'example.yml','updated_at':now.isoformat(),
                    'companies':[{'company':'Google','status':'http_error','http_status':403}]}
            write_monitor(root,[failed])
            monitor=build_monitor(root)
            self.assertEqual(monitor['counts']['source_issues'],1)
            self.assertEqual(monitor['source_failures'][0]['company'],'Google')
            self.assertTrue((root/'data/company_scraper2/source_issue_history.json').exists())

    def test_published_monitor_restores_dates_if_standalone_history_is_missing(self):
        with tempfile.TemporaryDirectory() as temp:
            root=Path(temp);self.fixture(root);now=datetime.now(timezone.utc)
            failed={'workflow_run_id':'1','workflow_file':'example.yml','updated_at':now.isoformat(),
                    'companies':[{'company':'Google','status':'http_error','http_status':403}]}
            first=write_monitor(root,[failed])
            (root/'data/company_scraper2/source_issue_history.json').unlink()
            rebuilt=build_monitor(root)
            self.assertEqual(rebuilt['counts']['source_issues'],1)
            self.assertEqual(rebuilt['source_failures'][0]['first_failed_at'],first['source_failures'][0]['first_failed_at'])

    def test_resolved_history_suppresses_delayed_old_report_in_source_list(self):
        with tempfile.TemporaryDirectory() as temp:
            root=Path(temp);self.fixture(root);now=datetime.now(timezone.utc)
            bad={'workflow_run_id':'1','workflow_file':'example.yml','updated_at':(now-timedelta(hours=2)).isoformat(),
                 'companies':[{'company':'Google','status':'http_error','http_status':403}]}
            good={'workflow_run_id':'2','workflow_file':'example.yml','updated_at':(now-timedelta(hours=1)).isoformat(),
                  'companies':[{'company':'Google','status':'ok','india_jobs':3}]}
            write_monitor(root,[bad]);write_monitor(root,[good])
            self.assertEqual(build_monitor(root,[bad])['source_failures'],[])

    def test_pause_requires_a_fresh_verified_positive_result_and_not_an_empty_page(self):
        with tempfile.TemporaryDirectory() as temp:
            root=Path(temp);(root/'scripts').mkdir()
            since=(datetime.now(timezone.utc)-timedelta(days=2)).isoformat()
            (root/'scripts/company_collection_policy.json').write_text(json.dumps({'paused_since':since,'paused_companies':['Google']}))
            self.assertTrue(collection_paused('Google',root))
            self.assertFalse(collection_paused('Microsoft',root))
            observation={**row(category='working',checked=datetime.now(timezone.utc).isoformat()),'india_jobs':3}
            self.assertFalse(collection_paused('Google',root,observation))
            self.assertTrue(collection_paused('Google',root,{**observation,'india_jobs':0}))
            self.assertTrue(collection_paused('Google',root,{**observation,'category':'no_india_listings'}))
            self.assertTrue(collection_paused('Google',root,{**observation,'checked_at':(datetime.now(timezone.utc)-timedelta(days=4)).isoformat()}))

    def test_paused_production_board_does_not_scrape_or_erase_job_identities(self):
        from scripts.company_scraper2 import run
        from scripts.company_job_store import CompanyJobStore
        with tempfile.TemporaryDirectory() as temp:
            root=Path(temp);self.fixture(root)
            (root/'scripts/company_collection_policy.json').write_text(json.dumps({'paused_since':'2026-12-08T00:00:00+05:30','paused_companies':['Google']}))
            store=CompanyJobStore(root)
            store.upsert({'company':'Google','title':'Engineer','location':'Chennai','job_id':'123','apply_url':'https://example.test/jobs/123'})
            store.save()
            before=(root/'data/company_job_history/google.json').read_bytes()
            with patch('scripts.company_scraper2.scrape_board') as scrape,patch.dict('os.environ',{'GITHUB_STEP_SUMMARY':str(root/'summary.md'),'COMPANY_AI_DISABLED':'1'}):
                report=run([{'company':'Google','board_id':'google'}],root,max_seconds=120)
            scrape.assert_not_called()
            self.assertEqual(report['companies'][0]['status'],'collection_paused')
            self.assertEqual((root/'data/company_job_history/google.json').read_bytes(),before)
            self.assertIn('collection_paused',(root/'summary.md').read_text())

    def test_daily_all_check_includes_paused_companies_without_using_production_guards(self):
        from scripts.check_company_sources import main
        with patch('scripts.check_company_sources.company_registry',return_value=[{'company':'Google','configured':True}]),patch('scripts.check_company_sources.check') as check:
            main(['--all','--browser'])
            check.assert_called_once_with(['Google'],browser=True)


if __name__=='__main__':unittest.main()
