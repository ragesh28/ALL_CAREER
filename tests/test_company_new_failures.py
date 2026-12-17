from datetime import datetime, timezone, timedelta
import json
from pathlib import Path
import tempfile
import time
import unittest
from unittest.mock import Mock, patch

from scripts.company_boards import parse_payload, posting_details
from scripts.company_job_details import confirmed_india_location, public_request
from scripts.company_job_store import CompanyJobStore, india_today
from scripts.company_monitor import classify_source
from scripts.company_recovery import records_from_json, posting_url
from scripts.company_sources import fetch_feed_pages, scrape_verified_company, next_page

INDIA = 'c4f78be1a8f14da0ab49ce1162348a5e'
AUTODESK = 'https://jobs.autodesk.com/api/pcsx/search?domain=autodesk.com&location=India&start=0&num=20'


class NewFailureRepairs(unittest.TestCase):
    def test_3m_search_site_keeps_real_details_and_native_id(self):
        url = 'https://3m.wd1.myworkdayjobs.com/wday/cxs/3m/Search/jobs'
        payload = {'total': 1, 'jobPostings': [{'title': 'Engineer', 'externalPath': '/job/IN-Phaltan-MH/Engineer_R0111',
                    'locationsText': 'IN, Phaltan MH', 'bulletFields': ['R0111'], 'postedOn': 'Posted Today'}]}
        row = records_from_json(payload, url)[0]
        self.assertTrue(posting_url(row['apply_url']))
        self.assertFalse(posting_url('https://3m.wd1.myworkdayjobs.com/en-US/Search'))
        self.assertFalse(posting_url('https://example.test/Search/jobs/123'))
        self.assertEqual(row['job_id'], 'R0111')
        self.assertEqual(row['location'], 'India, Phaltan MH')
        self.assertTrue(confirmed_india_location(row['location']))
        foreign = records_from_json({'jobPostings': [{**payload['jobPostings'][0],
            'externalPath': '/job/US-Indianapolis/Engineer_R0112', 'locationsText': 'Indianapolis, IN, US'}]}, url)[0]
        self.assertFalse(confirmed_india_location(foreign['location']))

    def test_country_filtered_empty_is_healthy_but_never_uses_unfiltered_parent(self):
        url = 'https://sonyglobal.wd1.myworkdayjobs.com/wday/cxs/sonyglobal/SonyGlobalCareers/jobs'
        feed = {'url': url, 'payload': {'limit': 20, 'offset': 0, 'searchText': '', 'appliedFacets': {'locationCountry': [INDIA]}}}
        config = {'company': 'Sony', 'career_url': 'https://sonyglobal.wd1.myworkdayjobs.com/SonyGlobalCareers', 'feeds': [feed]}
        response = Mock(status_code=200, headers={}, url=url, json=lambda: {'total': 0, 'jobPostings': []})
        with patch('scripts.company_sources.configuration', return_value=config), patch('scripts.company_sources.board_registry', return_value=[]), \
             patch('scripts.company_sources.public_request', return_value=response) as request, patch('scripts.company_sources.browser_listing') as browser:
            result = scrape_verified_company('Sony', allow_browser=True, include_details=False, with_evidence=True)
        self.assertEqual(result['status'], 'no_india_listings')
        self.assertEqual(classify_source(result)[0], 'no_india_listings')
        self.assertTrue(result['complete_snapshot'])
        self.assertEqual(request.call_count, 1)
        browser.assert_not_called()

    def test_empty_non_india_query_is_not_reported_as_india_absence(self):
        url = 'https://example.wd1.myworkdayjobs.com/wday/cxs/example/External/jobs'
        response = Mock(status_code=200, headers={}, url=url, json=lambda: {'total': 0, 'jobPostings': []})
        with patch('scripts.company_sources.public_request', return_value=response):
            rows, evidence = fetch_feed_pages({'url': url, 'payload': {'searchText': 'Blue Prism'}})
        self.assertFalse(rows)
        self.assertNotIn('confirmed_empty_india', evidence[0])

    def test_unparsed_india_response_cannot_clear_a_failure(self):
        url = 'https://example.wd1.myworkdayjobs.com/wday/cxs/example/External/jobs'
        response = Mock(status_code=200, headers={}, url=url, json=lambda: {'total': 1, 'jobPostings': [{'title': 'Engineer'}]})
        with patch('scripts.company_sources.public_request', return_value=response):
            rows, evidence = fetch_feed_pages({'url': url, 'payload': {'appliedFacets': {'locationCountry': [INDIA]}}})
        self.assertFalse(rows); self.assertFalse(evidence[0]['complete_snapshot'])
        self.assertNotIn('confirmed_empty_india', evidence[0])

    def test_autodesk_keeps_workday_identity_while_using_public_eightfold_position(self):
        stamp = int(datetime(2026, 11, 10, tzinfo=timezone.utc).timestamp())
        data = {'status': 'success', 'error': None, 'data': {'count': 1, 'positions': [{'id': 1443154472876,
            'atsJobId': '26WD102056', 'displayJobId': '26WD102056', 'name': 'Engineer',
            'positionUrl': '/careers/job/1443154472876', 'locations': ['Bengaluru, India'],
            'creationTs': stamp, 'postedTs': stamp+30*86400}]}}
        generic = records_from_json(data, AUTODESK)[0]
        config = {'company': 'Autodesk', 'ats': 'eightfold', 'endpoint': AUTODESK}
        row = parse_payload(data, config)[0]
        self.assertEqual(row['job_id'], '26WD102056')
        self.assertEqual(row['_position_id'], '1443154472876')
        self.assertEqual(row['date_posted'], '2026-11-10')
        self.assertEqual(generic['job_id'], row['job_id'])
        response = Mock(status_code=200, json=lambda: {'data': {'position': {'jobDescription': '<p>Five years of experience</p>', 'datePosted': '2026-12-15'}}})
        with patch('scripts.company_boards.requests.get', return_value=response) as get:
            posting_details(row, config)
        self.assertIn('position_id=1443154472876', get.call_args.args[0])
        self.assertIn('Five years', row['description'])
        self.assertEqual(row['date_posted'], '2026-11-10')

    def test_new_autodesk_reader_does_not_reset_expired_workday_id(self):
        first = (india_today()-timedelta(days=31)).isoformat()
        old = {'company': 'Autodesk', 'title': 'Engineer', 'job_id': '26WD102056', 'location': 'Bengaluru, India',
               'apply_url': 'https://autodesk.wd1.myworkdayjobs.com/en-US/Ext/job/Bengaluru/Engineer_26WD102056', 'first_seen': first}
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp); path = root/'workday_scraper/big_company_jobs.json'; path.parent.mkdir(parents=True)
            path.write_text(json.dumps([old]), encoding='utf-8')
            store = CompanyJobStore(root)
            current = {**old, 'apply_url': 'https://jobs.autodesk.com/careers/job/1443154472876', '_position_id': '1443154472876'}
            self.assertFalse(store.should_enrich(current))
            self.assertEqual(store.upsert(current), 'old')
            self.assertEqual(len(store.jobs), 0)

    def test_autodesk_pagination_and_count_contract(self):
        feed = {'url': AUTODESK}
        following = next_page(feed, {'data': {'count': 21}}, 20)
        self.assertIn('start=20', following['url'])
        self.assertIn('location=India', following['url'])
        self.assertIsNone(next_page(feed, {'data': {'count': 1}}, 1))
        row = {'id': 1234, 'name': 'Engineer', 'atsJobId': '26WD1234', 'positionUrl': '/careers/job/1234', 'locations': ['Pune, India']}
        response = Mock(status_code=200, headers={}, url=AUTODESK, json=lambda: {'data': {'positions': [row], 'count': 1}, 'error': None})
        with patch('scripts.company_sources.public_request', return_value=response):
            jobs, evidence = fetch_feed_pages(feed)
        self.assertEqual(jobs[0]['job_id'], '26WD1234'); self.assertTrue(evidence[0]['complete_snapshot'])

    def test_short_retry_after_is_respected_once_without_switching_identity(self):
        limited = Mock(status_code=429, headers={'Retry-After': '2'})
        healthy = Mock(status_code=200, headers={})
        with patch('scripts.company_job_details.requests.request', side_effect=[limited, healthy]) as request, \
             patch('scripts.company_job_details.time.sleep') as sleep:
            result = public_request('POST', 'https://athenahealth.wd1.myworkdayjobs.com/wday/cxs/athenahealth/External/jobs',
                                    career_deadline=time.monotonic()+30, json={'offset': 0})
        self.assertIs(result, healthy); self.assertEqual(request.call_count, 2); sleep.assert_called_once_with(2)
        self.assertEqual(request.call_args_list[0].args, request.call_args_list[1].args)

    def test_long_retry_after_remains_rate_limited_without_repeated_requests(self):
        limited = Mock(status_code=429, headers={'Retry-After': '120'})
        with patch('scripts.company_job_details.requests.request', return_value=limited) as request, \
             patch('scripts.company_job_details.time.sleep') as sleep:
            self.assertIs(public_request('POST', 'https://example.wd1.myworkdayjobs.com/api', career_deadline=time.monotonic()+30), limited)
        self.assertEqual(request.call_count, 1); sleep.assert_not_called()


if __name__ == '__main__':
    unittest.main()
