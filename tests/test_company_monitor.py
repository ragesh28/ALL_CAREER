from datetime import date, datetime, timezone, timedelta
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from scripts.company_monitor import ai_profiles, build_monitor, classify_source, company_registry, public_url, write_monitor
from scripts.admin_company_metrics import build_metrics, report_from_log, workflow_statuses, measured_days


class CompanyMonitorTests(unittest.TestCase):
    def test_newer_verified_success_clears_a_company_from_attention_automatically(self):
        with tempfile.TemporaryDirectory() as temp:
            root=Path(temp);self.fixture(root)
            now=datetime.now(timezone.utc)
            failed={'workflow_run_id':'1','workflow_file':'check_company_sources.yml','updated_at':(now-timedelta(hours=1)).isoformat(),
                    'companies':[{'company':'Google','status':'http_error','http_status':403}]}
            fixed={'workflow_run_id':'2','workflow_file':'check_company_sources.yml','updated_at':now.isoformat(),
                   'companies':[{'company':'Google','status':'ok','india_jobs':3,'returned_records':3}]}
            report=build_monitor(root,[failed,fixed])
            google=next(row for row in report['companies'] if row['company']=='Google')
            self.assertEqual(google['category'],'working');self.assertEqual(google['recovered_at'],now.isoformat())
            self.assertEqual(report['source_failures'],[]);self.assertEqual(report['counts']['recovered_companies'],1)

    def test_verified_empty_india_page_clears_warning_without_a_complete_snapshot(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp); self.fixture(root)
            now = datetime.now(timezone.utc)
            failed = {'workflow_run_id':'1','workflow_file':'check_company_sources.yml',
                      'updated_at':(now-timedelta(hours=1)).isoformat(),
                      'companies':[{'company':'Google','status':'no_usable_sample'}]}
            proof = {'method':'public-html','http_status':200,'status':'no_india_listings','confirmed_empty_india':True}
            row = {'company':'Google','status':'no_india_listings','complete_snapshot':False,'india_jobs':0,'attempts':[proof]}
            healthy = {'workflow_run_id':'2','workflow_file':'check_company_sources.yml','updated_at':now.isoformat(),'companies':[row]}
            monitor = build_monitor(root,[failed,healthy])
            company = next(company for company in monitor['companies'] if company['company']=='Google')
            self.assertEqual(company['category'],'no_india_listings')
            self.assertFalse(company['complete_snapshot'])
            self.assertFalse(monitor['source_failures'])
            self.assertEqual(monitor['counts']['recovered_companies'],1)
            self.assertEqual(classify_source({**row,'attempts':[{**proof,'http_status':403}]})[0],'needs_review')

    def test_slow_old_run_cannot_override_a_newer_company_observation(self):
        with tempfile.TemporaryDirectory() as temp:
            root=Path(temp);self.fixture(root)
            now=datetime.now(timezone.utc)
            reports=[{'workflow_run_id':str(i),'workflow_file':'check_company_sources.yml','updated_at':(now+timedelta(minutes=i)).isoformat(),
                      'companies':[{'company':'Google','checked_at':(now-timedelta(hours=i)).isoformat(),
                                    'status':'ok' if i==0 else 'http_error','india_jobs':2 if i==0 else 0}]} for i in (0,1)]
            report=build_monitor(root,reports)
            self.assertEqual(next(row for row in report['companies'] if row['company']=='Google')['category'],'working')
            self.assertEqual(report['source_failures'],[])

    def test_two_boards_for_one_company_remain_separate_routes(self):
        with tempfile.TemporaryDirectory() as temp:
            root=Path(temp);self.fixture(root)
            report=build_monitor(root,[{'workflow_run_id':'3','workflow_file':'example.yml','updated_at':datetime.now(timezone.utc).isoformat(),
                'companies':[{'company':'Google','board_id':'one','status':'ok','india_jobs':2},
                             {'company':'Google','board_id':'two','status':'http_error','http_status':404}]}])
            google=next(row for row in report['companies'] if row['company']=='Google')
            self.assertEqual(len(google['checks']),2);self.assertEqual(report['source_failures'],[])
            self.assertEqual(len(report['alternate_route_failures']),1)

    def test_no_india_or_empty_status_requires_a_complete_collection(self):
        self.assertEqual(classify_source({'status':'no_india_listings','complete_snapshot':True})[0],'no_india_listings')
        self.assertEqual(classify_source({'status':'no_india_listings','complete_snapshot':False})[0],'needs_review')
        self.assertEqual(classify_source({'status':'empty_confirmed','complete_snapshot':False})[0],'needs_review')
        self.assertEqual(classify_source({'status':'ok'})[0],'needs_review')

    def test_zero_deletion_runs_do_not_erase_the_days_previous_expiries(self):
        with tempfile.TemporaryDirectory() as temp:
            root=Path(temp);self.fixture(root)
            now=datetime.now(timezone.utc).isoformat()
            report={'generated_at':now,'workflow_run_id':'123','jobs_deleted':17,'active_jobs':100}
            path=root/'data/web/retention_report.json';path.write_text(json.dumps(report))
            first=write_monitor(root)
            path.write_text(json.dumps({**report,'workflow_run_id':'124','jobs_deleted':0}))
            second=write_monitor(root)
            self.assertEqual(second['retention_all_jobs']['jobs_deleted'],0)
            self.assertEqual(second['retention_all_jobs']['deleted_today'],17)
            self.assertEqual(second['retention_all_jobs']['measured_runs_today'],2)
            self.assertTrue((root/'data/company_scraper2/retention_runs/123.json').exists())
            # Re-reading the same run never counts its deletions twice.
            self.assertEqual(write_monitor(root)['retention_all_jobs']['deleted_today'],17)

    def test_three_am_india_runs_count_toward_the_correct_local_day(self):
        rows=[{'started_at':'2026-11-30T21:30:00Z','new_jobs':7,'publication_verified':True},
              {'started_at':'2026-11-30T21:30:00Z','new_jobs':99,'publication_verified':False}]
        with patch('scripts.admin_company_metrics.india_today',return_value=date(2026,12,1)):
            self.assertEqual(measured_days(rows),[{'day':'2026-12-01','dayShort':'Tue','count':7,'newAdded':7}])

    def test_workflow_status_is_for_production_main_not_experimental_branch_runs(self):
        definitions=[{'id':1,'name':'Example','path':'.github/workflows/example.yml','state':'active'}]
        run=[{'databaseId':11,'status':'completed','conclusion':'success','createdAt':'2026-12-01T00:00:00Z','updatedAt':'2026-12-01T00:01:00Z'}]
        with tempfile.TemporaryDirectory() as temp,patch('scripts.admin_company_metrics.gh_json',side_effect=[definitions,run]) as call:
            rows=workflow_statuses(temp)
            args=call.call_args_list[1].args[0]
            self.assertEqual(args[args.index('--branch')+1],'main')
            self.assertEqual(rows[0]['branch'],'main')

    def fixture(self, root):
        for name in ('scripts','workday_scraper','data/company_scraper2/runs','data/web'):
            (root/name).mkdir(parents=True,exist_ok=True)
        (root/'scripts/company_sources.json').write_text(json.dumps([
            {'company':'Google','career_url':'https://google.com/about/careers'},
            {'company':'Meta','career_url':'https://metacareers.com'}]))
        (root/'scripts/company_scraper2_sources.json').write_text(json.dumps([
            {'company':'Meta Platforms Inc','board_id':'meta','ats':'custom'},
            {'company':'Microsoft','board_id':'microsoft','ats':'custom'}]))
        (root/'workday_scraper/big_company_jobs.json').write_text('[]')

    def test_registry_lists_all_engines_and_merges_reviewed_employer_aliases(self):
        with tempfile.TemporaryDirectory() as temp:
            root=Path(temp);self.fixture(root)
            self.assertEqual([row['company'] for row in company_registry(root)],['Google','Meta','Microsoft'])
            meta=next(row for row in company_registry(root) if row['company']=='Meta')
            self.assertEqual(len(meta['sources']),2)

    def test_saved_distinct_subsidiary_is_listed_without_claiming_a_configured_reader(self):
        with tempfile.TemporaryDirectory() as temp:
            root=Path(temp);self.fixture(root)
            (root/'workday_scraper/big_company_jobs.json').write_text(json.dumps([
                {'company':'GE Vernova','title':'Engineer','first_seen':'2026-12-01'}]))
            report=build_monitor(root)
            self.assertEqual(report['counts']['companies'],4)
            self.assertEqual(report['counts']['configured_companies'],3)
            ge=next(row for row in report['companies'] if row['company']=='GE Vernova')
            self.assertFalse(ge['configured'])
            self.assertEqual(ge['saved_jobs'],1)
            self.assertEqual(ge['category'],'not_checked')

    def test_provider_failure_is_not_reported_as_a_broken_company_website(self):
        row={'status':'blocked','http_status':403,'error_scope':'provider'}
        self.assertEqual(classify_source(row)[0],'provider_issue')
        self.assertEqual(classify_source({'status':'blocked','http_status':403})[0],'source_error')
        self.assertEqual(classify_source({'status':'ok','returned_records':0})[0],'needs_review')
        self.assertEqual(classify_source({'status':'no_usable_sample'})[0],'needs_review')

    def test_working_alternate_route_and_provider_issues_remain_separate(self):
        with tempfile.TemporaryDirectory() as temp:
            root=Path(temp);self.fixture(root)
            now=datetime.now(timezone.utc).isoformat()
            for run,workflow,rows in [('1','api_call_jobs.yml',[{'company':'Google','status':'blocked'}]),
                    ('2','big_company_scraper_2.yml',[{'company':'Google','status':'ok','india_jobs':2},
                    {'company':'Meta','status':'blocked','error_scope':'provider'}])]:
                (root/f'data/company_scraper2/runs/{run}.json').write_text(json.dumps({
                    'workflow_run_id':run,'workflow_file':workflow,'updated_at':now,'companies':rows}))
            report=build_monitor(root)
            self.assertEqual(report['counts']['working'],1)
            self.assertEqual(report['counts']['provider_issue'],1)
            self.assertEqual(report['counts']['not_checked'],1)
            self.assertEqual(report['source_failures'],[])
            self.assertEqual([row['company'] for row in report['alternate_route_failures']],['Google'])
            self.assertNotIn('Meta',[row['company'] for row in report['source_failures']])

    def test_ai_removed_keys_are_not_counted_and_probe_calls_are_not_job_calls(self):
        report=ai_profiles({'configured_keys':['current'],'accounts':{
            'current':{'provider':'cloudflare','slot':1,'calls':5,'probe_calls':5,'extraction_calls':0,'status':'working'},
            'removed':{'provider':'cloudflare','slot':2,'calls':20,'status':'working'}}})
        self.assertEqual(len(report['profiles']),1)
        cf=report['providers'][0]
        self.assertEqual((cf['configured'],cf['used_for_jobs'],cf['job_calls'],cf['health_calls']),(1,0,0,5))

    def test_missing_telemetry_is_unknown_and_zero_is_preserved(self):
        with tempfile.TemporaryDirectory() as temp:
            root=Path(temp);self.fixture(root)
            (root/'data/web/summary.json').write_text(json.dumps({'total_jobs':0,'sources':{}}))
            value=build_metrics(root,workflows=[],extra_reports=[])
            self.assertEqual(value['jobMetrics']['totalJobs'],0)
            self.assertIsNone(value['jobMetrics']['todayScraped'])
            self.assertIsNone(value['sevenDayRollingAverage']['currentAvg'])
            self.assertEqual(value['apiCredits'],[])
            self.assertFalse(value['visitorMetrics']['measured'])

    def test_masked_logs_only_keep_known_company_names_and_observed_counts(self):
        report=report_from_log('secret raw line\n[1/2] Google\nSUCCESS: Scraped 3 jobs\n[2/2] Unknown Employer\nSUCCESS: Scraped 9 jobs',
            {'runId':1,'workflowFile':'api_call_jobs.yml','lastRunTime':'2026-12-01'},[{'company':'Google'}])
        self.assertEqual(len(report['companies']),1)
        self.assertEqual(report['companies'][0]['returned_records'],3)
        self.assertNotIn('secret',json.dumps(report))

    def test_public_career_links_cannot_publish_credentials_or_secret_queries(self):
        self.assertEqual(public_url('https://user:password@example.test/jobs'),'')
        self.assertEqual(public_url('javascript:alert(1)'),'')
        self.assertEqual(public_url('https://example.test/jobs?token=private&id=123'),'https://example.test/jobs?id=123')


if __name__=='__main__':unittest.main()
