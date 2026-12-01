import unittest
from unittest.mock import Mock, patch

from scripts.company_boards import BoardResult, parse_payload, next_request
from scripts.company_recovery import jobs_from_html, records_from_json
from scripts.company_sources import scrape_verified_company


class SourceRepairTests(unittest.TestCase):
    def test_source_health_cli_supplies_the_registry_root(self):
        from scripts.check_company_sources import main
        with patch('scripts.check_company_sources.company_registry',return_value=[{'company':'Example','configured':True}]) as registry,\
             patch('scripts.check_company_sources.check') as check:
            main(['--companies','Example'])
        registry.assert_called_once_with('.')
        check.assert_called_once_with(['Example'])

    def test_workday_custom_bullet_locations_are_not_discarded(self):
        rows=records_from_json({'jobPostings':[{'title':'Software Engineer','externalPath':'/job/Chennai/Engineer_R1234',
             'bulletFields':['R1234','Chennai, India']} ]},'https://example.wd1.myworkdayjobs.com/wday/cxs/example/External/jobs')
        self.assertEqual(rows[0]['location'],'Chennai, India')

    def test_atlassian_table_location_belongs_to_its_own_row(self):
        html='<table><tr><td><a href="/company/careers/details/1234">Software Engineer</a></td><td>Bengaluru or Remote</td></tr><tr><td><a href="/company/careers/details/5678">QA Engineer</a></td><td>New York</td></tr></table>'
        rows=jobs_from_html(html,'https://www.atlassian.com/company/careers/all-jobs')
        self.assertEqual([row['location'] for row in rows],['Bengaluru or Remote','New York'])

    def test_avature_location_can_be_a_sibling_of_the_title_heading(self):
        html='<div class="article__header__text"><h3><a href="/careers/JobDetail/Engineer/1234">Software Engineer</a></h3><div><span class="list-item-location">Mumbai, India</span></div></div>'
        self.assertEqual(jobs_from_html(html,'https://bloomberg.avature.net/careers/SearchJobs')[0]['location'],'Mumbai, India')

    def test_epam_uses_job_ids_locations_requirements_and_real_pagination(self):
        config={'ats':'epam','company':'EPAM Systems','endpoint':'https://careers.epam.com/api/jobs/v2/search/careers-i18n?from=0&size=20'}
        payload={'data':{'total':2,'jobs':[{'uid':'abc','name':'Java Engineer','seo':{'url':'/en/vacancy/java-engineer-abc'},
          'city':[{'name':'Chennai','country':{'name':'India'}}],'category':{'requirements':['3 years of Java']},'text':'Build systems.'}]}}
        rows=parse_payload(payload,config)
        self.assertEqual(rows[0]['job_id'],'abc');self.assertEqual(rows[0]['location'],'Chennai, India')
        self.assertIn('3 years of Java',rows[0]['description'])
        self.assertIn('from=1',next_request(config,config['endpoint'],None,payload,1)[0])

    def test_foreign_only_feed_does_not_suppress_html_fallback(self):
        config={'company':'Example','feeds':[{'url':'https://example.test/api'}],'career_url':'https://example.test/jobs'}
        foreign={'title':'Engineer','apply_url':'https://example.test/job/us','location':'New York'}
        india={'title':'Engineer','apply_url':'https://example.test/job/in','location':'Chennai, India'}
        response=Mock(status_code=200,text='html',url=config['career_url'])
        with patch('scripts.company_sources.configuration',return_value=config),patch('scripts.company_sources.board_registry',return_value=[]),\
             patch('scripts.company_sources.fetch_feed_pages',return_value=([foreign],[])),patch('scripts.company_sources.public_request',return_value=response),\
             patch('scripts.company_sources.jobs_from_html',return_value=[india]):
            rows=scrape_verified_company('Example',10,allow_browser=False,include_details=False)
        self.assertEqual([row['apply_url'] for row in rows],[india['apply_url']])

    def test_legacy_engine_reuses_the_modern_verified_board_reader(self):
        config={'company':'Example','feeds':[],'career_url':'https://example.test/jobs'}
        job={'title':'Engineer','apply_url':'https://example.test/job/in','location':'Chennai, India'}
        with patch('scripts.company_sources.configuration',return_value=config),patch('scripts.company_sources.board_registry',return_value=[config]),\
             patch('scripts.company_boards.scrape_board',return_value=BoardResult(jobs=[job],status='ok')) as board,\
             patch('scripts.company_sources.public_request') as request:
            rows=scrape_verified_company('Example',10,allow_browser=False,include_details=False)
        self.assertEqual(len(rows),1);board.assert_called_once();request.assert_not_called()


if __name__=='__main__':unittest.main()
