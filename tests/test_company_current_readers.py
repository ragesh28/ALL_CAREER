import unittest
from unittest.mock import Mock, patch

from scripts.company_job_details import fetch_details
from scripts.company_public_readers import confirmed_empty_india_page
from scripts.company_recovery import jobs_from_html, records_from_json
from scripts.company_sources import browser_listing, fetch_feed_pages, html_next_page, next_page


class CurrentReaderTests(unittest.TestCase):
    def test_ibm_keeps_native_identity_and_explicit_country_without_search_snippets(self):
        row = {'title': 'Engineer', 'url': 'https://careers.ibm.com/careers/JobDetail?jobId=123',
               'field_keyword_19': 'Bangalore, IN', 'description': 'A truncated search preview...'}
        jobs = records_from_json({'hits': {'hits': [{'_source': row}]}}, 'https://www-api.ibm.com/search/api/v2')
        self.assertEqual(jobs[0]['job_id'], '123')
        self.assertEqual(jobs[0]['location'], 'Bangalore, India')
        self.assertNotIn('description', jobs[0])
        foreign = records_from_json({'hits': {'hits': [{'_source': {**row, 'field_keyword_19': 'Indianapolis, IN, US'}}]}}, 'https://www-api.ibm.com/search/api/v2')
        self.assertEqual(foreign[0]['location'], 'Indianapolis, IN, US')
        self.assertFalse(records_from_json({'hits': {'hits': [{'_source': {**row, 'url': 'https://unrelated.test/job/123'}}]}}, 'https://www-api.ibm.com/search/api/v2'))

    def test_ibm_pagination_uses_actual_results_and_keeps_the_india_filter(self):
        feed = {'url': 'https://www-api.ibm.com/search/api/v2', 'payload': {'from': 0, 'size': 30, 'post_filter': {'term': {'field_keyword_05': 'India'}}}}
        following = next_page(feed, {'hits': {'total': {'value': 31}}}, 30)
        self.assertEqual(following['payload']['from'], 30)
        self.assertEqual(following['payload']['post_filter'], feed['payload']['post_filter'])

    def test_grundfos_preserves_native_id_and_start_date_instead_of_closing_date(self):
        payload = {'jobSearchResult': [{'response': {'id': '77571', 'unifiedStandardTitle': 'Engineer',
                   'unifiedUrlTitle': 'Engineer', 'jobLocationShort': ['Chennai, India'],
                   'unifiedStandardStart': '05/10/2026', 'unifiedStandardEnd': '25/12/2026'}}], 'totalJobs': 31}
        feed = {'url': 'https://jobs.grundfos.com/services/recruiting/v1/jobs', 'payload': {'pageNumber': 0, 'location': 'India'}}
        job = records_from_json(payload, feed['url'])[0]
        self.assertEqual(job['job_id'], '77571')
        self.assertEqual(job['date_posted'], '2026-10-05')
        self.assertEqual(job['apply_url'], 'https://jobs.grundfos.com/job/Engineer/77571-en_GB/')
        self.assertEqual(next_page(feed, payload, 10)['payload']['pageNumber'], 1)

    def test_lenovo_location_is_the_place_in_its_card(self):
        html = '<article><h3><a href="/en_US/careers/JobDetail/Engineer/84697">Engineer</a></h3><div class="article__header__text__subtitle"><span>India, Karnataka, BANGALORE</span><span>Req #: WD1</span><span>Posted 03-Dec-2026</span></div></article>'
        job = jobs_from_html(html, 'https://jobs.lenovo.com/en_US/careers/SearchJobs/')[0]
        self.assertEqual(job['location'], 'India, Karnataka, BANGALORE')
        self.assertEqual(job['job_id'], '84697')
        self.assertEqual(job['date_posted'], '2026-12-03')

    def test_lenovo_description_excludes_the_corporate_introduction(self):
        html = '<article class="article--details"><h2 class="article__header__text__title">Why Work at Lenovo</h2><div class="article__content__view">Company introduction</div></article><article class="article--details"><h2 class="article__header__text__title">Description and Requirements</h2><div class="article__content__view">Requires five years of hardware engineering.</div></article>'
        response = Mock(status_code=200, url='https://jobs.lenovo.com/en_US/careers/JobDetail/Engineer/84697', text=html, headers={'content-type': 'text/html'})
        fetch_details.cache_clear()
        with patch('scripts.company_job_details.requests.get', return_value=response):
            detail = fetch_details(response.url)
        self.assertIn('five years', detail['description'])
        self.assertNotIn('introduction', detail['description'])

    def test_globallogic_current_cards_and_pagination_retain_the_country_filter(self):
        url = 'https://www.globallogic.com/in/career-search-page/?location%5B%5D=india'
        html = '<a class="job_box" href="/in/careers/engineer-irc12345/"><span class="job_location">India Noida</span><h4>Engineer IRC12345</h4></a><a href="/in/career-search-page/page/2/?location%5B%5D=india">Next</a>'
        job = jobs_from_html(html, url)[0]
        self.assertEqual(job['job_id'], 'IRC12345')
        self.assertEqual(job['location'], 'India Noida')
        self.assertEqual(html_next_page(url, html), 'https://www.globallogic.com/in/career-search-page/page/2/?location%5B%5D=india')

    def test_explicit_filtered_empty_html_is_healthy_without_enabling_identity_deletion(self):
        url = 'https://jobs.totalenergies.com/en_US/careers/SearchJobs/?3834=%5B41604%5D'
        html = '<select id="3834"><option selected value="41604">India</option></select><h3 class="article__header__text__title">No jobs found</h3>'
        self.assertTrue(confirmed_empty_india_page(url, html))
        self.assertFalse(confirmed_empty_india_page(url.split('?')[0], html))
        self.assertFalse(confirmed_empty_india_page(url, '<h1>Access denied</h1>'))
        response = Mock(status_code=200, url=url, text=html)
        with patch('scripts.company_sources.public_request', return_value=response):
            jobs, evidence = fetch_feed_pages({'url': url, 'format': 'html'})
        self.assertFalse(jobs)
        self.assertEqual(evidence[-1]['status'], 'no_india_listings')
        self.assertFalse(evidence[-1]['complete_snapshot'])

    def test_browser_keeps_india_results_before_applying_the_sample_limit(self):
        html = '<article><a href="/job/111">Engineer US</a><span class="location">New York, US</span></article><article><a href="/job/222">Engineer IN</a><span class="location">Pune, India</span></article>'
        with patch('playwright.sync_api.sync_playwright') as factory:
            browser = factory.return_value.__enter__.return_value.chromium.launch.return_value
            page = browser.new_context.return_value.new_page.return_value
            page.content.return_value = html
            page.url = 'https://example.test/jobs'
            jobs = browser_listing('Example', page.url, limit=1)
        self.assertEqual(jobs[0]['title'], 'Engineer IN')

    def test_dell_oracle_ids_can_be_alphanumeric(self):
        payload = {'items': [{'requisitionList': [{'Id': 'R286084', 'Title': 'Engineer', 'PrimaryLocation': 'Bengaluru, India'}]}]}
        job = records_from_json(payload, 'https://enterpriseplatform.dell.com/hcmRestApi/resources/latest/recruitingCEJobRequisitions?finder=findReqs;siteNumber=CX_1001')[0]
        self.assertEqual(job['job_id'], 'R286084')
        self.assertIn('/sites/CX_1001/job/R286084', job['apply_url'])
        encoded_page = 'https://enterpriseplatform.dell.com/hcmRestApi/resources/latest/recruitingCEJobRequisitions?finder=findReqs%3BsiteNumber%3DCX_1001%2Climit%3D25%2Coffset%3D25'
        self.assertEqual(records_from_json(payload, encoded_page)[0]['apply_url'], job['apply_url'])

    def test_thoughtworks_does_not_relabel_overseas_roles_as_india(self):
        jobs = records_from_json({'jobs': [{'sourceSystemId': 'native-123', 'name': 'Engineer', 'location': 'Chicago', 'country': 'United States'}]}, 'https://www.thoughtworks.com/rest/careersv2/jobs')
        self.assertEqual(jobs[0]['location'], 'Chicago, United States')
        self.assertEqual(jobs[0]['apply_url'], 'https://www.thoughtworks.com/careers/jobs/native-123')

    def test_a_parse_gap_on_an_earlier_page_disables_whole_snapshot_deletion(self):
        url = 'https://www-api.ibm.com/search/api/v2'
        def hit(identifier):
            return {'_source': {'title': 'Engineer', 'url': 'https://careers.ibm.com/careers/JobDetail?jobId=' + identifier, 'field_keyword_19': 'Pune, IN'}}
        first = {'hits': {'hits': [hit('123'), {'_source': {'title': 'Broken record'}}], 'total': {'value': 3, 'relation': 'eq'}}}
        last = {'hits': {'hits': [hit('124')], 'total': {'value': 3, 'relation': 'eq'}}}
        responses = [Mock(status_code=200, url=url, json=lambda: first), Mock(status_code=200, url=url, json=lambda: last)]
        with patch('scripts.company_sources.public_request', side_effect=responses):
            jobs, evidence = fetch_feed_pages({'url': url, 'method': 'POST', 'payload': {'from': 0, 'size': 2}})
        self.assertEqual(len(jobs), 2)
        self.assertFalse(evidence[-1]['complete_snapshot'])

    def test_investigation_includes_new_boards_and_prefers_the_current_career_url(self):
        import json
        import tempfile
        from pathlib import Path
        from scripts.company_investigation_inventory import build
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            (root / 'scripts').mkdir()
            (root / 'scripts/company_scraper2_sources.json').write_text(json.dumps([{'company': 'Alvarez & Marsal', 'career_url': 'https://current.test/jobs'}]), encoding='utf-8')
            (root / 'scripts/company_sources.json').write_text(json.dumps([{'company': 'Alvarez & Marsal', 'career_url': 'https://current.test/jobs?country=India'}]), encoding='utf-8')
            with patch('scripts.company_investigation_inventory.ROOT', root), patch('scripts.company_investigation_inventory.companies', return_value=[]):
                rows = build()
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]['company'], 'Alvarez & Marsal')
        self.assertEqual(rows[0]['career_url'], 'https://current.test/jobs?country=India')
        self.assertEqual(len(rows[0]['sources']), 2)
