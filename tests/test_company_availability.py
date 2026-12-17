import json
import os
from pathlib import Path
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from unittest.mock import Mock, patch

from scripts.company_availability import AvailabilityClient, Observation, locator, public_url, run
from scripts.company_availability_rules import CLOSURES_PATH, ClosedJobs
from scripts.company_job_store import CompanyJobStore, identity, india_today
from scripts.company_ai import atomic_json, load_json

URL = 'https://job-boards.greenhouse.io/razorpaysoftwareprivatelimited/jobs/4761165005'
DELOITTE_BASE = 'https://usijobs.deloitte.com/en_US/careersUSI'
DELOITTE_JOB = DELOITTE_BASE + '/JobDetail/Payroll-Hyderabad/376700'
DELOITTE_ERROR = DELOITTE_BASE + '/Error'
DELOITTE_NOT_FOUND = '<title>Error | Deloitte | India Offices of the US</title><p>Page not found</p>'
SPGLOBAL_WORKDAY = ('https://spgi.wd5.myworkdayjobs.com/en-US/SPGI_Careers/job/Gurugram-Haryana/'
                    'Associate--Corporate-Actions_333095-2')
SPGLOBAL_CURRENT = 'https://careers.spglobal.com/jobs/333095?lang=en-us'
SPGLOBAL_NOT_FOUND = ('<title>S&amp;P Global Apply</title>'
                     '<p>It looks like this job may be no longer available or does not exist.</p>')


def job(jid='4761165005', url=URL, age=0):
    return {'company': 'Razorpay', 'title': 'Engineer', 'location': 'Bengaluru', 'job_id': jid,
            'apply_url': url, 'first_seen': (india_today()-timedelta(days=age)).isoformat()}


def response(status=200, data=None, body='', url=''):
    result = Mock(status_code=status, text=body, url=url)
    result.json.return_value = data
    result.iter_content.return_value = iter([body.encode('utf-8')])
    return result


def closure(row):
    return {'entries': {identity(row): {'company': row['company'], 'url': row['apply_url'],
        'job_id': row.get('job_id', ''), 'verified_closed': True,
        'expires_at': (datetime.now(timezone.utc)+timedelta(days=7)).isoformat()}}}


class ReaderTests(unittest.TestCase):
    def test_deloitte_branded_403_after_detail_redirect_does_not_pause_live_jobs(self):
        redirect = response(302, url=DELOITTE_JOB)
        redirect.headers = {'Location': DELOITTE_ERROR}
        missing = response(403, body=DELOITTE_NOT_FOUND, url=DELOITTE_ERROR)
        active_url = DELOITTE_BASE + '/JobDetail/Consultant/378629'
        active = response(body='<a href="/en_US/careersUSI/Login?jobId=378629">Apply Now</a>', url=active_url)
        client = AvailabilityClient()
        client.local.session = Mock()
        client.local.session.get.side_effect = [redirect, missing, active]
        self.assertEqual(client.check(job('', DELOITTE_JOB)),
                         Observation('closed', 'deloitte_usi_detail_redirected_to_page_not_found', True))
        self.assertEqual(client.check(job('', active_url)),
                         Observation('active', 'deloitte_usi_matching_application_link', True))
        self.assertEqual([call.args[0] for call in client.local.session.get.call_args_list],
                         [DELOITTE_JOB, DELOITTE_ERROR, active_url])

    def test_deloitte_does_not_remove_unbranded_error_or_rate_limited_page(self):
        client = AvailabilityClient()
        for result in (response(404, body='<p>Page not found</p>', url=DELOITTE_ERROR),
                       response(429, body=DELOITTE_NOT_FOUND, url=DELOITTE_ERROR),
                       response(403, body=DELOITTE_NOT_FOUND, url='https://other.example.test/Error')):
            client.get = Mock(return_value=result)
            self.assertEqual(client.check(job('', DELOITTE_JOB)).status, 'unknown')

    def test_spglobal_uses_current_official_requisition_for_legacy_workday_url(self):
        client = AvailabilityClient()
        client.get = Mock(return_value=response(404, body=SPGLOBAL_NOT_FOUND, url=SPGLOBAL_CURRENT))
        self.assertEqual(client.check(job('', SPGLOBAL_WORKDAY + '?q=India')),
                         Observation('closed', 'spglobal_careers_requisition_no_longer_available', True))
        client.get.assert_called_once_with(SPGLOBAL_CURRENT)
        active_url = SPGLOBAL_CURRENT.replace('333095', '332156')
        active_old_url = SPGLOBAL_WORKDAY.replace('333095', '332156')
        client.get = Mock(return_value=response(body='<script type="application/ld+json">'
                                                + json.dumps({'@type': 'JobPosting', 'url': active_url}) + '</script>',
                                                url=active_url))
        self.assertEqual(client.check(job('', active_old_url)).status, 'active')
        client.get.assert_called_once_with(active_url)

    def test_spglobal_requires_specific_official_not_found_confirmation(self):
        client = AvailabilityClient()
        for result in (response(404, body='<h1>Not found</h1>', url=SPGLOBAL_CURRENT),
                       response(403, body=SPGLOBAL_NOT_FOUND, url=SPGLOBAL_CURRENT),
                       response(404, body=SPGLOBAL_NOT_FOUND, url=SPGLOBAL_CURRENT.replace('333095', '2'))):
            client.get = Mock(return_value=result)
            self.assertEqual(client.check(job('', SPGLOBAL_WORKDAY)).status, 'unknown')
        other_board = SPGLOBAL_WORKDAY.replace('SPGI_Careers', 'other_board')
        client.get = Mock(return_value=response(body='<h1>Search jobs</h1>', url=other_board))
        self.assertEqual(client.check(job('', other_board)).status, 'unknown')
        client.get.assert_called_once_with(other_board)

    def test_greenhouse_redirect_case_uses_full_board_and_specific_api(self):
        client = AvailabilityClient()
        client.get = Mock(side_effect=[response(data={'jobs': [{'id': 7}], 'meta': {'total': 1}}),
                                       response(404, {'error': 'Job not found'})])
        result = client.check(job())
        self.assertEqual(result, Observation('closed', 'official_board_absent_and_job_api_not_found', True))
        self.assertIn('/jobs/4761165005', client.get.call_args.args[0])

    def test_known_active_greenhouse_id_uses_one_cached_board_request(self):
        client = AvailabilityClient()
        client.get = Mock(return_value=response(data={'jobs': [{'id': 4761165005}], 'meta': {'total': 1}}))
        self.assertEqual(client.check(job()).status, 'active')
        self.assertEqual(client.check(job()).status, 'active')
        self.assertEqual(client.get.call_count, 1)

    def test_partial_malformed_blocked_and_absent_unconfirmed_lists_never_close(self):
        for data in ({'jobs': [], 'meta': {'total': 3}}, {'jobs': []}, {'error': 'blocked'}):
            client = AvailabilityClient(); client.get = Mock(return_value=response(data=data))
            self.assertEqual(client.check(job()).status, 'unknown')
        client = AvailabilityClient()
        client.get = Mock(side_effect=[response(data={'jobs': [], 'meta': {'total': 0}}), response(403)])
        self.assertEqual(client.check(job()).status, 'unknown')

    def test_empty_valid_greenhouse_board_can_confirm_closure(self):
        client = AvailabilityClient()
        client.get = Mock(side_effect=[response(data={'jobs': [], 'meta': {'total': 0}}), response(404, {'error': 'Job not found'})])
        self.assertEqual(client.check(job()).status, 'closed')

    def test_generic_status_shell_and_redirect_are_unknown(self):
        row = job('x', 'https://careers.example.test/job/x')
        for result in (None, response(429), response(500), response(body='<h1>Current openings</h1>'),
                       response(404, body='Please verify you are human')):
            client = AvailabilityClient(); client.get = Mock(return_value=result)
            self.assertEqual(client.check(row).status, 'unknown')

    def test_only_job_specific_closed_heading_is_a_closure_candidate(self):
        row = job('x', 'https://careers.example.test/job/x')
        client = AvailabilityClient()
        client.get = Mock(return_value=response(body='<h1>This position is no longer available</h1>'))
        self.assertEqual(client.check(row).status, 'closed')
        client.get = Mock(return_value=response(body='<h1>Engineer</h1><footer>Another job is closed</footer>'))
        self.assertEqual(client.check(row).status, 'unknown')

    def test_matching_jobposting_is_active_without_guessing_from_http_200(self):
        row = job('x', 'https://careers.example.test/job/x')
        client = AvailabilityClient()
        client.get = Mock(return_value=response(body='<script type="application/ld+json">'+json.dumps(
            {'@type': 'JobPosting', 'url': row['apply_url']})+'</script>'))
        self.assertEqual(client.check(row).status, 'active')

    def test_observed_provider_identifiers_and_url_fallbacks(self):
        self.assertEqual(locator(URL), ('greenhouse', 'razorpaysoftwareprivatelimited', '4761165005'))
        self.assertEqual(locator('https://jobs.smartrecruiters.com/Example/123456-engineer')[2], '123456')
        self.assertEqual(locator('https://jobs.lever.co/example/23ac23ac-1234-1234-1234-123456789abc')[0], 'lever')
        self.assertEqual(locator('https://example.test/job?career_job_req_id=42')[2], '42')
        self.assertEqual(locator('https://example.test/careers/engineer')[2], '')
        for url in ('file:///etc/passwd', 'http://127.0.0.1/x', 'http://169.254.169.254/x', 'http://localhost/x'):
            self.assertFalse(public_url(url))


class LifecycleTests(unittest.TestCase):
    def seed(self, root, rows):
        atomic_json(root/'workday_scraper/big_company_jobs.json', rows)
        atomic_json(root/'data/big_company_jobs.json', rows)

    def test_targeted_recheck_retires_both_spglobal_link_variants_and_deloitte(self):
        deloitte = {**job('', DELOITTE_JOB), 'company': 'Deloitte'}
        spglobal = {**job('', SPGLOBAL_WORKDAY), 'company': 'S&P Global'}
        spglobal_search = {**spglobal, 'apply_url': SPGLOBAL_WORKDAY + '?q=India'}
        sibling = {**spglobal, 'apply_url': SPGLOBAL_WORKDAY.replace('333095-2', '333095-1'),
                   'job_id': '333095'}
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            self.seed(root, [deloitte, spglobal, spglobal_search, sibling])
            atomic_json(root/'seen_job_ids.json', {'Deloitte': ['376700', 'keep'],
                                                  'S&P Global': [SPGLOBAL_WORKDAY, '333095-2', '333095', 'keep']})
            client = AvailabilityClient()
            replies = {DELOITTE_JOB: response(403, body=DELOITTE_NOT_FOUND, url=DELOITTE_ERROR),
                       SPGLOBAL_CURRENT: response(404, body=SPGLOBAL_NOT_FOUND, url=SPGLOBAL_CURRENT)}
            client.get = Mock(side_effect=replies.__getitem__)
            report = run(root, max_seconds=20, client=client, force=True,
                         job_urls=[DELOITTE_JOB, SPGLOBAL_WORKDAY + '?q=India'])
            self.assertEqual(report['results'], {'closed': 3})
            self.assertEqual(report['closed_jobs_removed'], 3)
            self.assertEqual(report['retired_history_ids'], 3)
            for name in ('data/big_company_jobs.json', 'workday_scraper/big_company_jobs.json'):
                self.assertEqual([row['apply_url'] for row in load_json(root/name, [])], [sibling['apply_url']])
            self.assertEqual(load_json(root/'seen_job_ids.json', {}),
                             {'Deloitte': ['keep'], 'S&P Global': ['333095', 'keep']})
            store = CompanyJobStore(root)
            self.assertEqual(store.upsert({**spglobal, 'apply_url': SPGLOBAL_WORKDAY + '?q=Gurgaon'}), 'closed')
            self.assertEqual([row['url'] for row in store.history('S&P Global')['entries'].values()],
                             [sibling['apply_url']])

    def test_verified_closure_removes_both_catalogs_history_and_legacy_id(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp); row = job(); self.seed(root, [row])
            atomic_json(root/'seen_job_ids.json', {'Razorpay': [row['job_id'], URL, 'keep']})
            client = Mock(); client.check.return_value = Observation('closed', 'official_missing', True)
            report = run(root, client=client, max_seconds=20)
            self.assertEqual(report['closed_jobs_removed'], 1)
            self.assertEqual(load_json(root/'data/big_company_jobs.json', []), [])
            self.assertEqual(load_json(root/'workday_scraper/big_company_jobs.json', []), [])
            self.assertEqual(load_json(root/'data/company_job_history/razorpay.json', {})['entries'], {})
            self.assertEqual(load_json(root/'seen_job_ids.json', {})['Razorpay'], ['keep'])
            # A stale collector cannot spend AI calls or republish this job.
            store = CompanyJobStore(root)
            self.assertFalse(store.should_enrich(row))
            self.assertEqual(store.upsert(row), 'closed')

    def test_retention_deletes_public_job_but_keeps_active_expired_identity(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp); row = job(age=31); self.seed(root, [row])
            client = Mock(); client.check.return_value = Observation('active', 'official_present', True)
            report = run(root, client=client, max_seconds=20)
            self.assertEqual(report['expired_jobs_removed'], 1)
            store = CompanyJobStore(root)
            self.assertTrue(store.history('Razorpay')['entries'][identity(row)]['expired'])
            self.assertFalse(store.should_enrich(row))
            self.assertEqual(store.upsert(row), 'old')
            self.assertEqual(len(store.jobs), 0)

    def test_unconfirmed_closure_needs_two_different_days_not_reruns(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp); row = job('x', 'https://example.test/job/x'); self.seed(root, [row])
            client = Mock(); client.check.return_value = Observation('closed', 'job_endpoint_http_404')
            for _ in range(2):
                report = run(root, client=client, max_seconds=20, force=True)
                self.assertEqual(report['closed_jobs_removed'], 0)
            with patch('scripts.company_availability.india_today', return_value=india_today()+timedelta(days=1)):
                report = run(root, client=client, max_seconds=20)
            self.assertEqual(report['closed_jobs_removed'], 1)

    def test_unknown_keeps_jobs_and_daily_checkpoint_skips_already_checked_ids(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp); self.seed(root, [job()])
            client = Mock(); client.check.return_value = Observation('unknown', 'blocked')
            self.assertEqual(run(root, client=client, max_seconds=20)['remaining'], 0)
            self.assertEqual(run(root, client=client, max_seconds=20)['checked'], 0)
            self.assertEqual(client.check.call_count, 1)
            self.assertEqual(len(load_json(root/'data/big_company_jobs.json', [])), 1)

    def test_limited_run_resumes_without_rechecking_and_reopened_jobs_clear_receipt(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp); self.seed(root, [job(), job('2', 'https://example.test/job/2')])
            client = Mock(); client.check.return_value = Observation('active', 'present', True)
            self.assertEqual(run(root, client=client, max_seconds=20, limit=1)['remaining'], 1)
            self.assertEqual(run(root, client=client, max_seconds=20)['checked'], 1)
            self.assertEqual(client.check.call_count, 2)
            atomic_json(root/CLOSURES_PATH, closure(job()))
            run(root, client=client, max_seconds=20, force=True)
            self.assertEqual(load_json(root/CLOSURES_PATH, {})['entries'], {})
            self.assertEqual(CompanyJobStore(root).upsert(job()), 'new')

    def test_closure_receipts_expire_and_different_requisition_on_same_url_is_allowed(self):
        row = job(); manifest = closure(row)
        self.assertTrue(ClosedJobs(manifest).contains({**row, 'job_id': ''}))
        self.assertFalse(ClosedJobs(manifest).contains({**row, 'job_id': 'different'}))
        self.assertFalse(ClosedJobs(manifest, datetime.now(timezone.utc)+timedelta(days=8)).contains(row))
        self.assertFalse(ClosedJobs(manifest).contains({**row, 'apply_url': 'https://another-ats.example.test/jobs/4761165005'}))

    def test_budget_deferred_ids_remain_due_for_resume(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp); self.seed(root, [job()])
            client = Mock(); client.check.return_value = Observation('deferred', 'time_budget')
            report = run(root, client=client, max_seconds=20)
            self.assertEqual(report['remaining'], 1)
            self.assertEqual(load_json(root/'data/company_scraper2/availability/state.json', {})['checks'], {})

    def test_concurrent_publication_cannot_resurrect_verified_closure(self):
        import scripts.publish_company_catalog as publisher
        row = job(); path = 'workday_scraper/big_company_jobs.json'
        manifest = closure(row)
        class Remote:
            saved = None
            def snapshot(self, paths, base, hashes, missing):
                return 'latest', 'tree', {name: manifest if name == CLOSURES_PATH else [{**row, 'salary': '100'}] for name in paths}
            def commit(self, latest, tree, merged, remote, missing):
                self.saved = merged
                return True
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp); atomic_json(root/path, [row]); remote = Remote()
            def git(repo, *args, **kwargs):
                return (path+'\0').encode() if args[0] == 'diff' else b''
            with patch.dict(os.environ, {'GITHUB_ACTIONS': 'true'}), patch.object(publisher, 'git', side_effect=git), \
                 patch.object(publisher, 'at', side_effect=lambda repo, revision, name: [row] if name == path else publisher.MISSING):
                publisher.publish(root, api_client=remote)
            self.assertEqual(remote.saved[path], [])
            self.assertEqual(remote.saved[CLOSURES_PATH], manifest)


if __name__ == '__main__':
    unittest.main()
