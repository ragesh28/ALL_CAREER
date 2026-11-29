from datetime import date
import hashlib
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from scripts.company_identity import accepted_company_job, canonical_company, employer_matches
from scripts.company_job_store import CompanyJobStore, identity


class EmployerIdentityTests(unittest.TestCase):
    def test_shared_words_are_not_evidence_of_employment(self):
        for actual,target in [('KK META SERVICES','Meta'),('Volkswagen Apple Auto','Apple'),
                ('BTW Visa Services India Pvt Ltd','Visa'),('Unity Jewels','Unity'),
                ('Snap Analytics','Snap'),('GE TEK ELECTRONCS PVT LTD','GE')]:
            with self.subTest(actual=actual):self.assertFalse(employer_matches(actual,target))

    def test_reviewed_aliases_keep_correct_brand_spelling(self):
        for actual,expected in [('Meta Platforms Inc.','Meta'),('HCL Technologies Limited','HCLTech'),
                ('Tata Consultancy Services Ltd','TCS'),('Dell Technologies Inc','Dell'),
                ('Walmart Global Tech India','Walmart'),('McKinsey & Company','McKinsey')]:
            self.assertTrue(employer_matches(actual,expected))
            self.assertEqual(canonical_company(actual),expected)

    def test_distinct_spun_off_employers_are_not_merged(self):
        self.assertFalse(employer_matches('Siemens Healthineers','Siemens'))
        self.assertFalse(employer_matches('GE Vernova','GE Aerospace'))
        self.assertEqual(canonical_company('Siemens Healthineers'),'Siemens Healthineers')

    def test_raw_employer_cannot_be_overwritten_as_meta(self):
        self.assertFalse(accepted_company_job({'company':'Meta','source_company':'KK META SERVICES'}))

    def test_alias_history_preserves_expired_id_and_original_discovery_date(self):
        with tempfile.TemporaryDirectory() as temporary:
            root=Path(temporary);directory=root/'data/company_job_history';directory.mkdir(parents=True)
            url='https://example.test/jobs/123'
            old_key=hashlib.sha256(b'facebook|123').hexdigest()
            (directory/'facebook.json').write_text(json.dumps({'company':'Facebook','entries':{old_key:{
                'url':url,'job_id':'123','first_seen':'2026-10-01','last_seen':'2026-11-28','expired':True}}}))
            store=CompanyJobStore(root,date(2026,11,29))
            self.assertEqual(store.upsert({'company':'Meta','job_id':'123','title':'Engineer','location':'Chennai','apply_url':url}),'old')
            store.save()
            self.assertFalse((directory/'facebook.json').exists())
            entry=next(iter(json.loads((directory/'meta.json').read_text())['entries'].values()))
            self.assertEqual(entry['first_seen'],'2026-10-01')
            self.assertTrue(entry['expired'])

    def test_existing_wrong_employer_is_excluded_from_big_company_catalog(self):
        from scripts.normalize_company_catalog import normalize
        with tempfile.TemporaryDirectory() as temporary:
            root=Path(temporary);(root/'workday_scraper').mkdir()
            rows=[{'company':'KK META SERVICES','title':'Sales Executive','source':'indeed','apply_url':'https://indeed.com/viewjob?jk=1','first_seen':'2026-11-28'},
                  {'company':'Meta Platforms Inc','title':'Engineer','apply_url':'https://example.test/jobs/2','first_seen':'2026-11-28'}]
            (root/'workday_scraper/big_company_jobs.json').write_text(json.dumps(rows))
            with patch('scripts.company_job_store.india_today', return_value=date(2026,11,29)):
                report=normalize(root)
            self.assertEqual(report['unrelated_employers_removed'],1)
            self.assertEqual(report['employer_labels_normalized'],1)
            saved=json.loads((root/'data/big_company_jobs.json').read_text())
            self.assertEqual([row['company'] for row in saved],['Meta'])
            self.assertEqual(saved[0]['first_seen'],'2026-11-28')

    def test_indeed_pipeline_rejects_unrelated_meta_employer(self):
        import pandas as pd
        import step3_big_company_scrape as scraper
        rows=pd.DataFrame([{'company':name,'title':'Engineer','location':'Chennai','job_url':f'https://indeed.com/viewjob?jk={number}'}
            for number,name in enumerate(['Meta','KK META SERVICES','Meta Platforms Inc'])])
        with patch('jobspy.scrape_jobs',return_value=rows):
            jobs,blocked=scraper._scrape_company('Meta',['Chennai'])
        self.assertFalse(blocked)
        self.assertEqual(len(jobs),2)
        self.assertTrue(all(job['company']=='Meta' for job in jobs))
        self.assertNotIn('KK META SERVICES',[job['source_company'] for job in jobs])


if __name__=='__main__':unittest.main()
