from datetime import date
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from scripts.walkin_policy import expired_interview, interview_dates, normalize_walkin, official_naukri_walkin, explicit_event, naukri_event_evidence
from scripts.expire_walkins import cleanup
from scripts.build_web_catalog import build, normalize


class WalkinPolicyTests(unittest.TestCase):
    def test_full_description_proof_survives_browser_compaction(self):
        row={'title':'Walk-in || Java Developer','description':('Java skills required. '*200)+'Walk-in interview on 5 Dec.',
             'date_posted':'2026-12-01','walkin_date':'Dec 5'}
        compact=normalize(row)
        self.assertNotIn('Walk-in interview',compact['description'])
        self.assertTrue(compact['walkin_verified'])
        self.assertTrue(normalize_walkin(compact)['is_walkin'])

    def test_duplicate_selection_keeps_the_event_flag_with_its_evidence(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            common={'title':'Engineer','company':'Example','url':'https://example.test/same'}
            old={**common,'date_posted':'2026-11-29','description':'Walk-in interview on Dec 5','walkin_date':'Dec 5'}
            corrected={**common,'date_posted':'2026-12-01','is_walkin':False,'walkin_checked':True,'walkin_verified':False}
            (root/'all_jobs_1.json').write_text(json.dumps([old,corrected]))
            with patch('scripts.build_web_catalog.india_today',return_value=date(2026,12,1)):
                result=build(root)
            self.assertEqual(result['total_jobs'],1)
            self.assertEqual(result['walkins']['total'],0)
            row=json.loads((root/'data/web/latest.json').read_bytes())[0]
            self.assertFalse(row['is_walkin'])

    def test_expired_archive_variant_does_not_report_a_surviving_job_as_deleted(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);archive=root/'all_jobs_1.json'
            common={'title':'Engineer','company':'Example','url':'https://example.test/same'}
            old={**common,'date_posted':'2026-11-29','description':'Walk-in interview on Nov 30','walkin_date':'Nov 30'}
            archive.write_text(json.dumps([old]))
            with patch('scripts.build_web_catalog.india_today',return_value=date(2026,11,30)):
                build(root)
            corrected={**common,'date_posted':'2026-12-01','is_walkin':False,'walkin_checked':True,'walkin_verified':False}
            archive.write_text(json.dumps([old,corrected]))
            with patch('scripts.build_web_catalog.india_today',return_value=date(2026,12,1)):
                result=build(root)
            self.assertEqual(result['total_jobs'],1)
            self.assertEqual(result['retention']['jobs_deleted'],0)

    def test_fresh_native_titles_are_evidence_but_imported_prefixes_are_not(self):
        self.assertTrue(naukri_event_evidence({},'Walk-in || Java Developer','Java skills required.'))
        self.assertTrue(naukri_event_evidence({},'Engineer','Direct interview on 5 December.'))
        self.assertFalse(naukri_event_evidence({'walkInDetail':{'contactPhone':'9876543210'}},
                         'AI Automation Engineer','Freshers only. Contact the recruiter.'))
        self.assertFalse(normalize_walkin({'title':'Walk-in || AI Automation Engineer','is_walkin':True,
                         'walkin_date':'30 Nov - 31 Dec'})['is_walkin'])

    def test_contact_fields_false_flags_and_ordinary_flyers_are_not_events(self):
        self.assertFalse(official_naukri_walkin({'walkinJob':'false','walkInDetail':{'contactPhone':'9876543210'}}))
        self.assertFalse(official_naukri_walkin({'walkInDetail':{'startDate':None,'contactName':'Recruiter'}}))
        self.assertTrue(official_naukri_walkin({'walkinJob':True}))
        self.assertTrue(official_naukri_walkin({'walkInDetail':{'walkinStartDate':'2026-12-05'}}))
        ordinary={'title':'AI Automation Engineer','source':'naukri','is_walkin':True,'walkin_date':'Dec 1 - Dec 5',
                  'description':'Freshers only. Salary 4 LPA. Contact 9876543210. Interview assessments required.'}
        self.assertFalse(normalize_walkin(ordinary)['is_walkin'])
        self.assertFalse(normalize_walkin({'title':'Walk-in || AI Automation Engineer','is_walkin':True,'walkin_date':'30 Nov - 31 Dec'})['is_walkin'])
        self.assertNotIn('walkin_date',normalize_walkin(ordinary))
        self.assertFalse(normalize_walkin({'title':'Data Engineer','source':'google_images','contact_phone':'9876543210'})['is_walkin'])
        self.assertFalse(explicit_event('No walk-in interviews. Apply online.'))
        self.assertTrue(normalize_walkin({'title':'Engineer','ocr_text':'Walk-in interview on 5 Dec'})['is_walkin'])

    def test_last_event_day_is_inclusive_and_posting_date_is_not_the_event(self):
        event={'title':'Walk-in Java Developer','walkin_date':'Nov 12 - Nov 13','date_posted':'2026-11-10'}
        self.assertFalse(expired_interview(event,date(2026,11,13)))
        self.assertTrue(expired_interview(event,date(2026,11,14)))
        self.assertTrue(expired_interview(event,date(2026,12,1)))
        self.assertEqual(max(interview_dates({**event,'walkin_date':'12-14 Nov'},date(2026,12,1))),date(2026,11,14))
        self.assertFalse(expired_interview({**event,'walkin_date':'Nov 28 - Dec 5'},date(2026,12,1)))
        self.assertFalse(expired_interview({'title':'Walk-in Developer','date_posted':'2026-12-01'},date(2026,12,1)))

    def test_cleanup_preserves_archive_receipts_and_regular_image_jobs(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);shard=root/'data/jobs/developer/naukri_chennai.json';shard.parent.mkdir(parents=True)
            old={'title':'Walk-in Developer','walkin_date':'Nov 12','date_posted':'2026-11-10','url':'https://example.test/1'}
            regular={'title':'Data Engineer','source':'google_images','is_walkin':False,'url':'https://example.test/2'}
            shard.write_text(json.dumps([old,regular]));archive=root/'all_jobs_1.json';archive.write_text(json.dumps([old,regular]))
            receipt=archive.read_bytes()
            with patch('scripts.expire_walkins.india_today',return_value=date(2026,11,13)):
                result=cleanup(root)
            self.assertEqual(result['expired_interviews_removed'],1)
            self.assertEqual(len(json.loads(shard.read_bytes())),1);self.assertEqual(archive.read_bytes(),receipt)

    def test_catalog_drops_expired_walkins_but_keeps_ordinary_flyers(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);archive=root/'all_jobs_1.json'
            jobs=[{'title':'Walk-in Engineer','walkin_date':'2026-11-28','date_posted':'2026-11-27','url':'https://example.test/old'},
                  {'title':'Data Engineer','source':'google_images','date_posted':'2026-12-01','url':'https://example.test/regular'}]
            archive.write_text(json.dumps(jobs))
            with patch('scripts.build_web_catalog.india_today',return_value=date(2026,12,1)):
                summary=build(root)
            self.assertEqual(summary['total_jobs'],1);self.assertEqual(summary['walkins']['total'],0)


if __name__=='__main__':unittest.main()
