import json
import tempfile
import time
import unittest
from copy import deepcopy
from datetime import date
from pathlib import Path
from unittest.mock import Mock, patch

from scripts.company_ai import JobAI, CF_MODELS, CF_QUALITY_MODELS, validate_facts
from scripts.company_experience import ExperienceRecovery, recovery_summary, run_backfill
from scripts.company_job_details import fetch_details, details_from_record
from scripts.company_job_store import CompanyJobStore, identity, save_legacy_batch
from scripts.publish_company_catalog import merge_json


DESCRIPTION = 'Requirements for this software role. Required work experience: two years. You will build Python services and work with the engineering team.'
ENV = {'CLOUDFLARE_WORKERS_AI_ACCOUNTS':json.dumps([{'account_id':'a'*32,'api_token':'do-not-publish'}])}


def job(**changes):
    return {'company':'Example','title':'Software Engineer','location':'Chennai, India',
            'job_id':'req-1','apply_url':'https://example.test/job/1',**changes}


def response(raw=None, status=200):
    result=Mock(status_code=status,headers={},text='')
    result.json.return_value={'success':True,'result':{'response':json.dumps(raw if raw is not None else {})}}
    return result


def fact():
    return {'experience':{'value':'2 years','evidence':'Required work experience: two years.'},'experience_status':'mentioned'}


class RecoveryTests(unittest.TestCase):
    def ai(self, root, responses):
        session=Mock()
        session.post.side_effect=responses
        return JobAI(Path(root)/'data/company_scraper2/ai_status.json',ENV,session)

    def test_two_normal_calls_then_quality_and_next_job_returns_to_normal(self):
        with tempfile.TemporaryDirectory() as root:
            ai=self.ai(root,[response(),response(),response(fact()),response(fact())])
            store=CompanyJobStore(root)
            recovery=ExperienceRecovery(root,ai)
            first=job(description=DESCRIPTION)
            recovery.process(first,store)
            self.assertEqual(first['experience'],'2 years')
            self.assertEqual(recovery.state(first,store)['ai_attempts'],3)
            second=job(job_id='req-2',apply_url='https://example.test/job/2',description=DESCRIPTION)
            recovery.process(second,store)
            models=[call.args[0].split('/ai/run/')[1] for call in ai.session.post.call_args_list]
            self.assertEqual(models,[CF_MODELS[0],CF_MODELS[0],CF_QUALITY_MODELS[0],CF_MODELS[0]])

    def test_not_mentioned_is_explicit_terminal_and_survives_restart(self):
        with tempfile.TemporaryDirectory() as root:
            ai=self.ai(root,[response({'experience':None,'experience_status':'not_mentioned'})])
            store=CompanyJobStore(root)
            row=job(description='Build software and maintain tests. Requirements: Python, SQL and clear communication.')
            recovery=ExperienceRecovery(root,ai)
            recovery.process(row,store)
            store.upsert(row);store.save()
            fetch=Mock()
            later=ExperienceRecovery(root,ai)
            later.process(job(),CompanyJobStore(root),fetch)
            self.assertEqual(ai.calls,1)
            fetch.assert_not_called()
            self.assertEqual(later.state(row,store)['status'],'not_mentioned')
            self.assertNotIn('experience',row)

    def test_null_without_explicit_status_retries_then_reports_unknown(self):
        with tempfile.TemporaryDirectory() as root:
            ai=self.ai(root,[response(),response(),response()])
            store=CompanyJobStore(root)
            row=job(description=DESCRIPTION)
            recovery=ExperienceRecovery(root,ai)
            recovery.process(row,store)
            self.assertEqual(ai.calls,3)
            self.assertEqual(recovery.state(row,store)['status'],'ai_error')
            recovery.process(row,store)
            self.assertEqual(ai.calls,3)
            self.assertEqual(recovery_summary(root)['counts'],{'ai_error':1})

    def test_false_not_mentioned_does_not_hide_explicit_fresher_eligibility(self):
        with tempfile.TemporaryDirectory() as root:
            raw={'experience':{'value':'Fresher','evidence':'Freshers welcome'},'experience_status':'mentioned'}
            ai=self.ai(root,[response({'experience_status':'not_mentioned'}),response(raw)])
            row=job(description='Freshers welcome. You will maintain our software tools and learn Python on the job.')
            recovery=ExperienceRecovery(root,ai)
            recovery.process(row,CompanyJobStore(root))
            self.assertEqual(row['experience'],'Fresher')
            self.assertEqual(ai.calls,2)

    def test_model_error_uses_another_model_within_three_calls(self):
        with tempfile.TemporaryDirectory() as root:
            ai=self.ai(root,[response(status=404),response(fact())])
            row=job(description=DESCRIPTION)
            ExperienceRecovery(root,ai).process(row,CompanyJobStore(root))
            self.assertEqual(row['experience'],'2 years')
            self.assertIn(CF_MODELS[1],ai.session.post.call_args.args[0])
            self.assertEqual(ai.calls,2)

    def test_gated_model_does_not_disable_a_verified_account(self):
        with tempfile.TemporaryDirectory() as root:
            ai=self.ai(root,[response(status=403),response(fact())])
            stat=next(iter(ai.state['accounts'].values()))
            stat['credential_status']='verified'
            row=job(description=DESCRIPTION)
            ExperienceRecovery(root,ai).process(row,CompanyJobStore(root))
            self.assertEqual(row['experience'],'2 years')
            self.assertNotIn('retry_at',stat)

    def test_zero_years_with_explicit_no_experience_quote_means_fresher(self):
        evidence='No prior work experience required'
        self.assertEqual(validate_facts({'experience':{'value':'0 years','evidence':evidence}},evidence)['experience'],'Fresher')

    def test_experienced_requirement_cannot_be_relabelled_fresher(self):
        evidence='Minimum 5 years of experience'
        self.assertEqual(validate_facts({'experience':{'value':'Fresher','evidence':evidence}},evidence),{})

    def test_structured_experience_stops_detail_retries_without_description(self):
        with tempfile.TemporaryDirectory() as root:
            fetch=Mock(return_value={'experience':'3 years'})
            row=job();store=CompanyJobStore(root)
            recovery=ExperienceRecovery(root,self.ai(root,[]))
            recovery.process(row,store,fetch)
            self.assertEqual(fetch.call_count,1)
            self.assertEqual(row['experience'],'3 years')

    def test_three_detail_failures_are_checkpointed_and_never_call_ai(self):
        with tempfile.TemporaryDirectory() as root:
            ai=self.ai(root,[])
            row=job()
            recovery=ExperienceRecovery(root,ai)
            store=CompanyJobStore(root)
            fetch=Mock(side_effect=[{},RuntimeError('token-secret response body'),{}])
            recovery.process(row,store,fetch)
            self.assertEqual(fetch.call_count,3)
            self.assertEqual(recovery.state(row,store)['status'],'description_error')
            self.assertEqual(recovery.state(row,store)['description_failures'],3)
            recovery.process(row,store,fetch)
            self.assertEqual(fetch.call_count,3)
            ai.session.post.assert_not_called()
            self.assertNotIn('token-secret',json.dumps(recovery.state(row,store)))

    def test_detail_failure_then_success_retries_only_target_job(self):
        with tempfile.TemporaryDirectory() as root:
            ai=self.ai(root,[response(fact())])
            row=job()
            fetch=Mock(side_effect=[{}, {'description':DESCRIPTION}])
            recovery=ExperienceRecovery(root,ai)
            recovery.process(row,CompanyJobStore(root),fetch)
            self.assertEqual(fetch.call_count,2)
            self.assertEqual(row['experience'],'2 years')
            self.assertTrue(all(call.args[0]['job_id']=='req-1' for call in fetch.call_args_list))

    def test_known_active_missing_experience_gets_metadata_without_new_job_or_age_reset(self):
        with tempfile.TemporaryDirectory() as root:
            store=CompanyJobStore(root,date(2026,11,20));store.upsert(job());store.save()
            store=CompanyJobStore(root,date(2026,12,1))
            ai=self.ai(root,[response(fact())])
            recovery=ExperienceRecovery(root,ai)
            row=job(description=DESCRIPTION)
            self.assertTrue(recovery.eligible(row,store))
            recovery.process(row,store)
            self.assertEqual(store.upsert(row),'existing')
            self.assertEqual(store.new_count,0)
            self.assertEqual(next(iter(store.jobs.values()))['first_seen'],'2026-11-20')
            store.save()
            for path in Path(root).rglob('*.json'):
                self.assertNotIn(DESCRIPTION,path.read_text(encoding='utf-8'))
                self.assertNotIn('do-not-publish',path.read_text(encoding='utf-8'))

    def test_expired_id_and_known_experience_are_never_retried(self):
        with tempfile.TemporaryDirectory() as root:
            store=CompanyJobStore(root,date(2026,10,1));store.upsert(job());store.save()
            store=CompanyJobStore(root,date(2026,12,1))
            recovery=ExperienceRecovery(root,self.ai(root,[]))
            fetch=Mock()
            recovery.process(job(),store,fetch)
            recovery.process(job(job_id='req-2',experience='3 years'),store,fetch)
            fetch.assert_not_called()
            self.assertEqual(recovery.ai.calls,0)

    def test_deadline_deferral_does_not_consume_attempts(self):
        with tempfile.TemporaryDirectory() as root:
            recovery=ExperienceRecovery(root,self.ai(root,[]),time.monotonic()-1)
            row=job();fetch=Mock();store=CompanyJobStore(root)
            recovery.process(row,store,fetch)
            state=recovery.state(row,store)
            self.assertEqual(state['status'],'deferred')
            self.assertEqual(state['description_attempts'],0)
            self.assertEqual(state['ai_attempts'],0)
            fetch.assert_not_called()

    def test_attempts_resume_from_saved_budget(self):
        with tempfile.TemporaryDirectory() as root:
            store=CompanyJobStore(root)
            ai=self.ai(root,[response(fact())])
            recovery=ExperienceRecovery(root,ai)
            row=job(description=DESCRIPTION)
            key=identity(row)
            recovery.save({'job_key':key,'status':'deferred','description_attempts':1,'description_failures':0,'ai_attempts':2,'attempt_log':[]})
            recovery.process(row,store)
            self.assertEqual(ai.calls,1)
            self.assertIn(CF_QUALITY_MODELS[0],ai.session.post.call_args.args[0])
            self.assertEqual(recovery.state(row,store)['ai_attempts'],3)

    def test_native_id_promotion_preserves_terminal_outcome_and_attempt_budget(self):
        with tempfile.TemporaryDirectory() as root:
            store=CompanyJobStore(root)
            row=job(job_id='');store.upsert(row)
            recovery=ExperienceRecovery(root,self.ai(root,[]))
            key=identity(row)
            recovery.save({'job_key':key,'status':'not_mentioned','ai_attempts':1})
            store.upsert(job());store.save()
            self.assertEqual(recovery.state(job(),store)['status'],'not_mentioned')
            self.assertFalse(recovery.eligible(job(),store))
            self.assertEqual(recovery.state(job(),store)['ai_attempts'],1)

    def test_backfill_updates_only_missing_metadata_and_publishes_no_descriptions(self):
        with tempfile.TemporaryDirectory() as root:
            store=CompanyJobStore(root);store.upsert(job())
            store.upsert(job(job_id='req-2',apply_url='https://example.test/job/2',experience='5 years'))
            store.save()
            first_seen=next(iter(store.jobs.values()))['first_seen']
            ai=self.ai(root,[response(fact())])
            recovery=ExperienceRecovery(root,ai)
            with patch('scripts.company_experience.ExperienceRecovery',return_value=recovery),patch('scripts.company_job_details.fetch_details',return_value={'description':DESCRIPTION}) as fetch:
                report=run_backfill(root,limit=5)
                self.assertEqual(report['jobs_checked'],1)
                self.assertEqual(report['experience_recovered'],1)
                self.assertEqual(fetch.call_count,1)
            rows=json.loads(Path(root,'data/big_company_jobs.json').read_text())
            self.assertEqual(len(rows),2)
            self.assertTrue(all(row['first_seen']==first_seen for row in rows))
            self.assertEqual(next(row for row in rows if row['job_id']=='req-1')['experience'],'2 years')
            for path in Path(root).rglob('*.json'):self.assertNotIn(DESCRIPTION,path.read_text())

    def test_backfill_uses_individual_ats_reader_instead_of_a_js_shell(self):
        with tempfile.TemporaryDirectory() as root:
            store=CompanyJobStore(root);store.upsert(job(company='Micron Technology',apply_url='https://micron.eightfold.ai/careers/job/123'));store.save()
            recovery=ExperienceRecovery(root,self.ai(root,[]))
            def details(row,config,**kwargs):
                self.assertEqual(config['ats'],'eightfold')
                row['experience']='3 years'
                return row
            with patch('scripts.company_experience.ExperienceRecovery',return_value=recovery),patch('scripts.company_boards.posting_details',side_effect=details) as specific,patch('scripts.company_job_details.fetch_details') as generic:
                report=run_backfill(root,limit=1)
                self.assertEqual(report['experience_recovered'],1)
                self.assertEqual(specific.call_count,1)
                generic.assert_not_called()

    def test_metadata_recovery_does_not_hide_a_collection_failure(self):
        from scripts.company_monitor import build_monitor
        from datetime import datetime,timezone
        stamp=datetime.now(timezone.utc).isoformat()
        with tempfile.TemporaryDirectory() as root:
            store=CompanyJobStore(root);store.upsert(job());store.save()
            reports=[{'workflow_run_id':'1','workflow_file':'api_call_jobs.yml','updated_at':stamp,'companies':[{'company':'Example','status':'blocked','http_status':403}]},
                     {'workflow_run_id':'2','workflow_file':'recover_company_experience.yml','updated_at':stamp,'companies':[{'company':'Example','status':'ok','india_jobs':1}]}]
            monitor=build_monitor(root,extra_reports=reports)
            row=next(row for row in monitor['companies'] if row['company']=='Example')
            self.assertEqual(row['category'],'source_error')

    def test_missing_provider_defers_instead_of_inventing_unknown_failure(self):
        with tempfile.TemporaryDirectory() as root:
            ai=JobAI(Path(root)/'ai.json',{})
            recovery=ExperienceRecovery(root,ai)
            row=job(description=DESCRIPTION);store=CompanyJobStore(root)
            recovery.process(row,store)
            self.assertEqual(recovery.state(row,store)['status'],'deferred')
            self.assertEqual(recovery.state(row,store)['ai_attempts'],0)

    def test_success_state_wins_over_concurrent_pending_writer(self):
        path='data/company_scraper2/experience/a.json'
        good={'status':'not_mentioned','updated_at':'2026-12-01T01:00:00Z','ai_attempts':1}
        late={'status':'pending','updated_at':'2026-12-01T02:00:00Z','ai_attempts':2}
        self.assertEqual(merge_json({},late,good,path)['status'],'not_mentioned')

    def test_backfill_preserves_other_collectors_concurrent_metadata(self):
        base=[job(experience='2 years',salary='INR 5 LPA')]
        ours=[job(experience='3 years',salary='INR 5 LPA')]
        theirs=[job(experience='2 years',salary='INR 6 LPA')]
        merged=merge_json(base,ours,theirs,'data/big_company_jobs.json')
        self.assertEqual(merged[0]['experience'],'3 years')
        self.assertEqual(merged[0]['salary'],'INR 6 LPA')
        merged=merge_json(base,base,[job(experience='4 years',salary='INR 5 LPA')],'data/big_company_jobs.json')
        self.assertEqual(merged[0]['experience'],'4 years')

    def test_later_source_metadata_clears_an_active_admin_error_without_ai(self):
        with tempfile.TemporaryDirectory() as root:
            key=identity(job())
            recovery=ExperienceRecovery(root,self.ai(root,[]))
            recovery.save({'job_key':key,'status':'ai_error','ai_attempts':3})
            summary=recovery_summary(root,{key},{key})
            self.assertEqual(summary['counts'],{'mentioned':1})
            self.assertEqual(summary['issues'],[])
            self.assertEqual(recovery.ai.calls,0)

    def test_malformed_evidence_and_education_do_not_become_experience(self):
        for evidence in ('Four year university degree','We have 20 years of history','Junior graduate engineer'):
            self.assertEqual(validate_facts({'experience':{'value':'Fresher','evidence':evidence}},evidence),{})

    def test_structured_experience_and_zero_months_are_preserved(self):
        self.assertEqual(details_from_record({'experienceRequirements':{'monthsOfExperience':0}})['experience'],'Fresher')
        self.assertEqual(details_from_record({'experienceRequirements':{'monthsOfExperience':18}})['experience'],'18 months')
        self.assertEqual(details_from_record({'experienceRequirements':'3 years'})['experience'],'3 years')
        self.assertNotIn('experience',details_from_record({'experienceRequirements':'Not specified'}))

    def test_required_practical_work_and_written_numbers_validate(self):
        evidence='At least twelve years of related experience'
        self.assertEqual(validate_facts({'experience':{'value':'12 years','evidence':evidence}},evidence)['experience'],'12 years')
        evidence='5 years developing Python software'
        self.assertEqual(validate_facts({'experience':{'value':'5 years','evidence':evidence}},evidence)['experience'],'5 years')

    def test_failed_detail_results_are_not_cached(self):
        fetch_details.cache_clear()
        with patch('scripts.company_job_details._fetch_details',side_effect=[{}, {'description':DESCRIPTION}]) as fetch:
            self.assertEqual(fetch_details('https://example.test/job/1'),{})
            self.assertEqual(fetch_details('https://example.test/job/1')['description'],DESCRIPTION)
            self.assertEqual(fetch_details('https://example.test/job/1')['description'],DESCRIPTION)
            self.assertEqual(fetch.call_count,2)
        fetch_details.cache_clear()

    def test_truncated_description_is_retried_instead_of_cached(self):
        fetch_details.cache_clear()
        with patch('scripts.company_job_details._fetch_details',side_effect=[{'description':'Preview only...'}, {'description':DESCRIPTION}]) as fetch:
            self.assertEqual(fetch_details('https://example.test/job/1')['description'],'Preview only...')
            self.assertEqual(fetch_details('https://example.test/job/1')['description'],DESCRIPTION)
            self.assertEqual(fetch.call_count,2)
        fetch_details.cache_clear()

    def test_google_legacy_url_uses_redirected_role_page(self):
        fetch_details.cache_clear()
        result=Mock(status_code=200,headers={'Content-Type':'text/html'},
                    url='https://www.google.com/about/careers/applications/jobs/results/123-engineer/',
                    text='<section><h2>Minimum qualifications</h2><p>Requires three years of experience with Python software and distributed services. Work with an engineering team.</p></section>')
        with patch('scripts.company_job_details.requests.get',return_value=result):
            details=fetch_details('https://careers.google.com/jobs/results/123-engineer/')
            self.assertIn('three years',details['description'])
        fetch_details.cache_clear()


if __name__=='__main__':unittest.main()
