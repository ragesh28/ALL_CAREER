import unittest
from unittest.mock import Mock, patch

from scripts.company_boards import BoardResult, parse_payload, next_request
from scripts.company_recovery import jobs_from_html, records_from_json
from scripts.company_sources import scrape_verified_company, fetch_feed_pages, html_next_page


class SourceRepairTests(unittest.TestCase):
    def test_empty_legacy_board_does_not_prove_complete_employer_absence(self):
        from scripts.company_boards import scrape_board
        config={'company':'Example','ats':'smartrecruiters','endpoint':'https://api.smartrecruiters.com/v1/companies/example/postings',
                'career_url':'https://example.test/careers','can_confirm_absence':False}
        response=Mock(status_code=200,headers={'content-type':'application/json'},json=lambda:{'content':[],'totalFound':0})
        with patch('scripts.company_boards.requests.Session') as session:
            session.return_value.request.return_value=response
            result=scrape_board(config)
        self.assertFalse(result.complete);self.assertNotEqual(result.status,'empty_confirmed')

    def test_an_empty_alternate_does_not_authorize_deletion_from_a_partial_live_feed(self):
        config={'company':'Example','career_url':'','feeds':[{'url':'https://boards-api.greenhouse.io/v1/boards/example/jobs'},
              {'url':'https://example.test/jobs','format':'html'}]}
        first=Mock(status_code=200,url=config['feeds'][0]['url'],json=lambda:{'jobs':[]})
        second=Mock(status_code=200,url='https://example.test/jobs',text='<article><h2><a href="/job/123">Engineer</a></h2><span class="location">Pune, India</span></article>')
        with patch('scripts.company_sources.configuration',return_value=config),patch('scripts.company_sources.board_registry',return_value=[]),\
             patch('scripts.company_sources.public_request',side_effect=[first,second]):
            result=scrape_verified_company('Example',allow_browser=False,include_details=False,with_evidence=True)
        self.assertEqual(result['status'],'ok');self.assertFalse(result['complete_snapshot'])

    def test_confirmed_filtered_empty_board_cannot_fall_back_to_its_unfiltered_parent(self):
        feed={'url':'https://example.wd1.myworkdayjobs.com/wday/cxs/example/External/jobs','method':'POST','payload':{'searchText':'Subsidiary','offset':0}}
        config={'company':'Example','career_url':'https://example.wd1.myworkdayjobs.com/External','feeds':[feed]}
        response=Mock(status_code=200,url=feed['url'],json=lambda:{'total':0,'jobPostings':[]})
        with patch('scripts.company_sources.configuration',return_value=config),patch('scripts.company_sources.board_registry',return_value=[]),\
             patch('scripts.company_sources.public_request',return_value=response) as request,patch('scripts.company_sources.browser_listing') as browser:
            result=scrape_verified_company('Example',with_evidence=True)
        self.assertEqual(result['status'],'empty_confirmed');self.assertEqual(request.call_count,1);browser.assert_not_called()

    def test_mercedes_uses_publication_date_instead_of_position_start_date(self):
        payload={'SearchResult':{'SearchResultItems':[{'MatchedObjectDescriptor':{'ID':'123','PositionID':'MER123',
          'PositionTitle':'Engineer','PositionURI':'https://jobs.mercedes-benz.com/engineer-123-MER123',
          'PublicationStartDate':'2026-12-03','PositionStartDate':'2026-08-03','PositionLocation':[{'CityName':'Bengaluru','CountryCode':'IN'}]}}]}}
        job=records_from_json(payload,'https://jobs.api.mercedes-benz.com/search')[0]
        self.assertEqual(job['date_posted'],'2026-12-03');self.assertEqual(job['job_id'],'MER123');self.assertEqual(job['location'],'Bengaluru, India')

    def test_snap_query_id_links_and_table_city_are_genuine_postings(self):
        html='<table><tr><td><a href="/job?id=R1234">Engineer</a></td><td>Engineering</td><td>Regular</td><td>Delhi</td></tr></table>'
        job=jobs_from_html(html,'https://careers.snap.com/jobs')[0]
        self.assertEqual(job['job_id'],'R1234');self.assertEqual(job['location'],'Delhi')

    def test_makemytrip_ignores_nonpublic_and_other_group_employers(self):
        row={'job_id':'a1234567890123','job_title':'Data Engineer','location':['Gurugram, India'],'group_company':'MakeMyTrip (India) Limited','post_on_careers_page':1}
        jobs=records_from_json({'allJobs':[row,{**row,'job_id':'private','post_on_careers_page':0},
                 {**row,'job_id':'other','group_company':'Another Employer'}]},'https://careers.makemytrip.com/api/jobs')
        self.assertEqual(len(jobs),1);self.assertEqual(jobs[0]['job_id'],row['job_id'])

    def test_unparseable_records_do_not_clear_a_source_as_empty(self):
        url='https://boards-api.greenhouse.io/v1/boards/example/jobs'
        response=Mock(status_code=200,url=url,json=lambda:{'jobs':[{'title':'Engineer'}]})
        with patch('scripts.company_sources.public_request',return_value=response):
            jobs,evidence=fetch_feed_pages({'url':url})
        self.assertFalse(jobs);self.assertFalse(evidence[-1]['complete_snapshot'])
        self.assertEqual(evidence[-1]['status'],'parse_error')

    def test_globant_native_ids_and_source_share_urls_are_preserved(self):
        payload={'jobRequisition':[{'jobReqId':'1234','jobTitle':'AI Architect _Sr Level 3','location':'Pune, India'}]}
        job=records_from_json(payload,'https://career.globant.com/api/sap/job-requisition-v1')[0]
        self.assertEqual(job['job_id'],'1234');self.assertEqual(job['apply_url'],'https://career.globant.com/job/ai-architect-sr-level-3/1234')

    def test_ubs_public_preload_contains_jobs_without_a_browser_or_login(self):
        import json
        from html import escape
        payload={'searchResultsResponse':{'Jobs':{'Job':[{'Questions':[{'QuestionName':'reqid','Value':'123'},
            {'QuestionName':'jobtitle','Value':'Engineer'},{'QuestionName':'formtext23','Value':'India'}]}]}}}
        html='<input id="preLoadJSON" value="'+escape(json.dumps(payload))+'">'
        jobs=jobs_from_html(html,'https://jobs.ubs.com/TGnewUI/Search/home/HomeWithPreLoad')
        self.assertEqual(jobs[0]['job_id'],'123');self.assertEqual(jobs[0]['location'],'India')
        self.assertIn('jobid=123',jobs[0]['apply_url']);self.assertNotIn('description',jobs[0])

    def test_cult_public_form_paginates_without_exposing_recruiter_data(self):
        payload={'code':200,'data':{'data':[{'_source':{'id':55,'companyId':15470,'jobTitle':'Trainer','jobUrl':'trainer-55',
                    'jobLocationRecord':[{'formattedLocation':'Chennai, India'}],'primaryRecruiterName':'Private name'}}],
                    'hasMoreData':True,'totalCount':2}}
        response=Mock(status_code=200,url='https://public.zwayam.com/jobs/search',json=lambda:payload)
        feed={'url':response.url,'method':'POST','encoding':'form','payload':{'companyId':'MTU0NzA=','filterCri':{'paginationStartNo':0}}}
        with patch('scripts.company_sources.public_request',return_value=response) as call:
            jobs,evidence=fetch_feed_pages(feed,limit=1,only_india=True)
        self.assertEqual(jobs[0]['job_id'],'55');self.assertNotIn('primaryRecruiterName',jobs[0]);self.assertNotIn('json',call.call_args.kwargs)
        self.assertFalse(evidence[-1]['complete_snapshot'])

    def test_capitalized_location_and_hidden_location_label_stay_with_their_card(self):
        html='<div><h2><a href="/job/a/123">Engineer</a></h2><span class="jobLocation">Chennai, India</span></div><div class="row"><div><h2><a href="/jobs/456-analyst">Analyst</a></h2></div><div><span class="hide">Location: </span>\n    Gurugram, India</div></div>'
        jobs=jobs_from_html(html,'https://example.test/jobs')
        self.assertEqual([j['location'] for j in jobs],['Chennai, India','Gurugram, India'])

    def test_navigation_is_not_a_job_and_posting_links_do_not_capture_neighboring_rows(self):
        html='<a href="/search/jobs?country=India">India jobs</a><article><h2><a href="/jobs/123-engineer">Engineer</a></h2><span class="job-location">Bengaluru, India</span><a href="/jobs/123-engineer#apply">Apply</a></article>'
        jobs=jobs_from_html(html,'https://example.test/')
        self.assertEqual(len(jobs),1);self.assertEqual(jobs[0]['title'],'Engineer')

    def test_foreign_first_page_does_not_exhaust_an_india_sample_limit(self):
        feed={'url':'https://jobs.example.test/api/jobs?limit=1&page=1'}
        def page(location, identifier):
            return Mock(status_code=200,url=feed['url'],json=lambda:{'totalCount':2,'jobs':[{'title':'Engineer','location':location,'url':f'https://jobs.example.test/job/{identifier}'}]})
        with patch('scripts.company_sources.public_request',side_effect=[page('London, UK','one'),page('Pune, India','two')]) as call:
            jobs,evidence=fetch_feed_pages(feed,limit=1,only_india=True)
        self.assertEqual(len(jobs),1);self.assertEqual(jobs[0]['location'],'Pune, India')
        self.assertEqual(call.call_count,2);self.assertIn('page=2',call.call_args.args[1])

    def test_html_and_unknown_json_contract_cannot_confirm_board_absence(self):
        response=Mock(status_code=200,text='<article><h2><a href="/job/a">Engineer</a></h2><span class="location">London, UK</span></article>',url='https://example.test/jobs')
        with patch('scripts.company_sources.public_request',return_value=response):
            jobs,evidence=fetch_feed_pages({'url':response.url,'format':'html'},only_india=True)
        self.assertEqual(jobs,[]);self.assertFalse(evidence[-1]['complete_snapshot'])
        response.json=lambda:{'jobs':[]}
        with patch('scripts.company_sources.public_request',return_value=response):
            _,evidence=fetch_feed_pages({'url':response.url})
        self.assertFalse(evidence[-1]['complete_snapshot'])

    def test_known_global_feed_can_distinguish_no_india_from_a_failed_reader(self):
        config={'company':'Example','career_url':'','feeds':[{'url':'https://boards-api.greenhouse.io/v1/boards/example/jobs'}]}
        response=Mock(status_code=200,url=config['feeds'][0]['url'],json=lambda:{'jobs':[{'title':'Engineer','absolute_url':'https://boards.greenhouse.io/example/jobs/1234','location':{'name':'London, UK'}}]})
        with patch('scripts.company_sources.configuration',return_value=config),patch('scripts.company_sources.board_registry',return_value=[]),patch('scripts.company_sources.public_request',return_value=response):
            result=scrape_verified_company('Example',allow_browser=False,include_details=False,with_evidence=True)
        self.assertEqual(result['status'],'no_india_listings');self.assertTrue(result['complete_snapshot'])

    def test_modern_verified_adapter_does_not_recurse_back_into_itself(self):
        from scripts.company_boards import scrape_board
        board={'ats':'verified','company':'Example','endpoint':'https://example.test/jobs','career_url':'https://example.test/jobs'}
        shared={**board,'feeds':[{'url':board['endpoint'],'format':'html'}]}
        response=Mock(status_code=200,url=board['endpoint'],text='<article><h2><a href="/job/123">Engineer</a></h2><span class="location">Mumbai, India</span></article>')
        with patch('scripts.company_sources.configuration',return_value=shared),patch('scripts.company_sources.board_registry',return_value=[board]),patch('scripts.company_sources.public_request',return_value=response):
            result=scrape_board(board,max_pages=1)
        self.assertEqual(len(result.jobs),1);self.assertFalse(result.complete)

    def test_pagination_follows_observed_forward_links_on_same_board_only(self):
        self.assertEqual(html_next_page('https://example.test/job_boards/1?p=1','<a href="?p=2">Next</a><a href="https://other.test/?p=2">Next</a>'),'https://example.test/job_boards/1?p=2')

    def test_source_health_cli_supplies_the_registry_root(self):
        from scripts.check_company_sources import main
        with patch('scripts.check_company_sources.company_registry',return_value=[{'company':'Example','configured':True}]) as registry,\
             patch('scripts.check_company_sources.check') as check:
            main(['--companies','Example'])
        registry.assert_called_once_with('.')
        check.assert_called_once_with(['Example'],browser=False)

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
