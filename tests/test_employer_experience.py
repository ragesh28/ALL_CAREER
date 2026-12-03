import json
import tempfile
import unittest
from types import SimpleNamespace
from pathlib import Path
from unittest.mock import Mock, patch

from scripts.flyer_employer import detect_employer
from scripts.flyer_corrections import correct_flyer_job, correction_index
from scripts.experience_policy import experience_for_role, senior_role
from scripts.company_ai import validate_facts
from scripts.company_experience import ExperienceRecovery
from scripts.company_job_store import CompanyJobStore
from tests.test_company_experience import job, response, fact, ENV, DESCRIPTION


class EmployerEvidenceTests(unittest.TestCase):
    def test_amneal_is_employer_and_teams_is_interview_tool(self):
        for text in (
            'Company: Amneal Pharmaceuticals\nInterview mode: Microsoft Teams',
            'Amneal-WEAREHIRING!\nVirtualWalk-in(Online)DriveforIPQAEM\nMicrosoft.TeamsInterviewlink',
            'WEAREHIRING\nVirtualWalk-in(Online)DriveforIPQAEM&\nElectrical&MechanicalPlantMaintenance\nMicrosoft Teams interview link\nAmneal',
        ):
            self.assertTrue(detect_employer(text)['name'].casefold().startswith('amneal'))

    def test_noisy_teams_ocr_header_does_not_override_the_employer_logo(self):
        text='WEAREHIRING\nVirtualWalk-in(Online)DriveforIPQAEM&\nElectrical&MechanicalPlantMaintenance\nMicrosofTeams nterview lirik and.eracttimnesiotwll besharedwithahortusted\nAmneal'
        boxes=[SimpleNamespace(text=line,relative_top=.1,confidence=.9) for line in text.splitlines()[:-1]]
        self.assertEqual(detect_employer(text,boxes)['name'],'Amneal')

    def test_product_skill_is_not_a_company_and_real_vendor_employers_still_work(self):
        for text in ('Interview mode: Microsoft Teams', 'Skills: Microsoft Azure and Google Cloud',
                     'Interview on Google Meet\nApply online', 'MicrosoftTeamsInterviewlink'):
            self.assertIsNone(detect_employer(text)['name'])
        for company in ('Microsoft', 'Google', 'Amazon'):
            self.assertEqual(detect_employer(f'Company: {company}\nSoftware Engineer')['name'], company)

    def test_no_known_brand_wins_over_an_explicit_unknown_employer(self):
        self.assertEqual(detect_employer('Company: New Pharma Ventures\nSkills: Microsoft Excel\nInterview: Google Meet')['name'], 'New Pharma Ventures')
        self.assertIsNone(detect_employer('WE ARE HIRING\nSoftware Engineer\nChennai')['name'])

    def test_vision_cannot_replace_employer_with_the_interview_platform(self):
        from image_pipeline.ai.ai_verifier import AIVerifier
        from image_pipeline.schema.job_schema import JobExtractionResult, CompanyResult
        initial=JobExtractionResult(is_job=True,company=CompanyResult(name='Amneal',confidence=.82))
        with patch.object(AIVerifier,'verify_with_gemini',return_value={'is_job':True,'company':{'name':'Microsoft'}}):
            result=AIVerifier.verify_job_poster('not-opened.jpg','Amneal\nMicrosoft Teams Interview',initial)
        self.assertEqual(result.company.name,'Amneal')

    def test_verified_poster_corrections_preserve_identity_dates_and_other_employers(self):
        for url in correction_index():
            old = job(company='Microsoft',experience='Fresher / Experienced',flyer_image_url=url,
                      company_logo='https://example.test/microsoft.png',date_posted='2026-12-02')
            fixed = correct_flyer_job(old)
            self.assertEqual(fixed['company'],'Amneal Pharmaceuticals')
            self.assertEqual(fixed['experience'],'4-9 years')
            for field in ('job_id','apply_url','date_posted'):
                self.assertEqual(fixed[field],old[field])
            self.assertNotIn('company_logo',fixed)
            self.assertEqual(old['company'],'Microsoft')
            from storage import archive_key
            from scripts.build_web_catalog import normalize
            self.assertEqual(archive_key(old),archive_key(fixed))
            self.assertEqual(normalize(old)['company'],'Amneal Pharmaceuticals')
        original=job(company='Microsoft')
        self.assertIs(correct_flyer_job(original),original)


class ExperienceContextTests(unittest.TestCase):
    def test_unknown_senior_requirement_does_not_become_fresher_or_guessed_years(self):
        for title in ('Senior Advisor','Sr. Engineer','Engineering Manager','Principal Engineer','Team Lead'):
            self.assertTrue(senior_role(title),title)
            self.assertEqual(experience_for_role('Fresher',title),'')
            self.assertEqual(experience_for_role('0 years',title),'')
            self.assertEqual(experience_for_role('0-5 years',title),'0-5 years')
        self.assertEqual(experience_for_role('Fresher / Experienced'),'')

    def test_senior_coworker_and_negated_requirement_do_not_block_real_fresher(self):
        self.assertEqual(experience_for_role('Fresher','Graduate Engineer','Work with senior engineers. No prior work experience required.'),'Fresher')
        self.assertFalse(senior_role('Intern supporting senior engineers'))
        self.assertFalse(senior_role('Lead Generation Executive'))
        self.assertEqual(experience_for_role('Fresher','Engineer','Prior work experience is required.'),'')

    def test_ai_preserves_zero_to_five_range_instead_of_calling_it_fresher(self):
        title='Advisor/Senior Advisor – Process Engineering and Modeling'
        evidence='0–5 years of industry experience in modeling.'
        for value in ('0','Fresher'):
            self.assertNotIn('experience',validate_facts({'experience':{'value':value,'evidence':evidence}},evidence,title))
        self.assertEqual(validate_facts({'experience':{'value':'0-5','evidence':evidence}},evidence,title)['experience'],'0-5')
        self.assertNotIn('experience',validate_facts({'experience':{'value':'Fresher','evidence':'Freshers welcome'}},'Freshers welcome',title))

    def test_explicit_requirements_in_description_also_reject_a_fresher_claim(self):
        for description in ('Role: Senior Engineer', 'This position is a senior engineering role.',
                            'Required experience: at least 5 years of work experience.'):
            self.assertEqual(experience_for_role('Fresher','Engineer',description),'')
        self.assertEqual(experience_for_role('Fresher','Graduate Engineer',
                         'Requirements: work with senior colleagues who have 5 years of experience. Freshers welcome.'),'Fresher')

    def test_recovery_sends_title_and_description_together(self):
        from scripts.company_ai import JobAI
        with tempfile.TemporaryDirectory() as directory:
            session=Mock();session.post.return_value=response(fact())
            ai=JobAI(Path(directory)/'ai_status.json',ENV,session)
            row=job(title='Senior Engineer',description=DESCRIPTION)
            recovery=ExperienceRecovery(directory,ai)
            recovery.process(row,CompanyJobStore(directory))
            content=json.loads(session.post.call_args.kwargs['json']['messages'][1]['content'])
            self.assertEqual(content['job_title'],row['title'])
            self.assertEqual(content['job_description'],DESCRIPTION)
            self.assertEqual(row['experience'],'2 years')

    def test_detail_fetch_cannot_short_circuit_ai_with_a_senior_fresher_claim(self):
        from scripts.company_ai import JobAI
        with tempfile.TemporaryDirectory() as directory:
            session=Mock();session.post.return_value=response(fact())
            recovery=ExperienceRecovery(directory,JobAI(Path(directory)/'ai_status.json',ENV,session))
            row=job(title='Senior Engineer')
            recovery.process(row,CompanyJobStore(directory),lambda _: {'description':DESCRIPTION,'experience':'Fresher'})
            self.assertEqual(row['experience'],'2 years')
            self.assertEqual(recovery.calls,1)

    def test_legacy_senior_zero_metadata_can_recover_without_new_job_or_retry_reset(self):
        from scripts.company_ai import JobAI
        with tempfile.TemporaryDirectory() as directory:
            store=CompanyJobStore(directory)
            row=job(title='Senior Engineer',experience='Fresher')
            store.upsert(row);store.save()
            session=Mock();session.post.return_value=response(fact())
            recovery=ExperienceRecovery(directory,JobAI(Path(directory)/'ai_status.json',ENV,session))
            recovery.save({'job_key':recovery.key(row,store),'status':'mentioned','ai_attempts':1,
                           'description_attempts':0,'description_failures':0,'attempt_log':[]})
            self.assertTrue(recovery.eligible(row,store))
            recovery.process({**row,'description':DESCRIPTION},store)
            self.assertEqual(recovery.state(row,store)['ai_attempts'],2)
            self.assertEqual(len(store.jobs),1)


if __name__=='__main__':
    unittest.main()
