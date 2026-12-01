from datetime import date
import gzip
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from scripts.job_retention import age_identity, expired, listing_day
from scripts.build_web_catalog import build


class JobRetentionTests(unittest.TestCase):
    def test_thirty_day_boundary_and_relative_date_use_first_observation(self):
        today=date(2026,12,1)
        self.assertTrue(expired({'date_posted':'2026-11-01'},today))
        self.assertFalse(expired({'date_posted':'2026-11-02'},today))
        self.assertTrue(expired({'date_posted':'2 days ago','fetchedAt':'2026-11-01'},today))
        self.assertEqual(listing_day({'date_posted':'yesterday','first_seen':'2026-11-03'},today),date(2026,11,2))
        self.assertIsNone(listing_day({'date_posted':'not supplied'},today))
        self.assertEqual(listing_day({'fetchedAt':'2026-11-01T23:00:00Z'},today),date(2026,11,2))

    def test_specific_url_age_survives_title_city_and_tracking_changes(self):
        one={'url':'http://example.test/jobs/123?utm_source=search','title':'Engineer','location':'Chennai'}
        two={'url':'https://example.test/jobs/123?ref=board','title':'Software Engineer','location':'Bangalore'}
        self.assertEqual(age_identity(one),age_identity(two))
        self.assertNotEqual(age_identity(one),age_identity({**two,'url':'https://example.test/jobs/456'}))
        generic={'url':'https://example.test/search?location=India','company':'Example','source':'direct','job_id':'A'}
        self.assertNotEqual(age_identity(generic),age_identity({**generic,'job_id':'B'}))

    def test_expiry_rebuilds_without_changed_sources_preserves_receipts_and_counts_actual_deletions(self):
        with tempfile.TemporaryDirectory() as temp:
            root=Path(temp)
            path=root/'all_jobs_1.json'
            rows=[{'title':'Software Engineer','company':'Example','url':'https://example.test/jobs/1',
                   'source':'naukri','location':'Chennai','date_posted':'2026-11-02','experience':'0-2 years'}]
            path.write_text(json.dumps(rows));original=path.read_bytes()
            with patch('scripts.build_web_catalog.india_today',return_value=date(2026,12,1)):
                self.assertEqual(build(root)['total_jobs'],1)
            with patch('scripts.build_web_catalog.india_today',return_value=date(2026,12,2)):
                self.assertEqual(build(root)['total_jobs'],0)
            report=json.loads((root/'data/web/retention_report.json').read_bytes())
            self.assertEqual(report['jobs_deleted'],1)
            self.assertEqual(report['expired_excluded'],1)
            with patch('scripts.build_web_catalog.india_today',return_value=date(2026,12,2)),patch.dict('os.environ',{'GITHUB_RUN_ID':'9001'}):
                build(root)
            next_report=json.loads((root/'data/web/retention_report.json').read_bytes())
            self.assertEqual(next_report['jobs_deleted'],0)
            self.assertEqual(next_report['workflow_run_id'],'9001')
            self.assertEqual(json.loads((root/'data/web/retention_runs/9001.json').read_bytes()),next_report)
            self.assertEqual(path.read_bytes(),original)
            # A new fetch date cannot make the same original URL young again.
            rows.append({**rows[0],'date_posted':'2026-12-02','title':'Updated Engineer'})
            path.write_text(json.dumps(rows))
            with patch('scripts.build_web_catalog.india_today',return_value=date(2026,12,2)):
                self.assertEqual(build(root)['total_jobs'],0)
            self.assertEqual(json.loads((root/'data/web/retention_report.json').read_bytes())['jobs_deleted'],0)

    def test_undated_listings_get_a_persistent_first_seen_instead_of_refreshing_forever(self):
        with tempfile.TemporaryDirectory() as temp:
            root=Path(temp)
            (root/'all_jobs_1.json').write_text(json.dumps([{'title':'Engineer','company':'Example','url':'https://example.test/jobs/1'},
                {'title':'Engineer 2','company':'Example','url':'https://example.test/jobs/2','date_posted':'2 days ago'},
                {'title':'Engineer 3','company':'Example','url':'https://example.test/jobs/3','date_posted':'2099-01-01'}]))
            with patch('scripts.build_web_catalog.india_today',return_value=date(2026,11,1)):
                summary=build(root)
                preview=json.loads((root/'data/web/latest.json').read_bytes())
                self.assertEqual(next(row for row in preview if row['url'].endswith('/1'))['first_seen'],'2026-11-01')
            with patch('scripts.build_web_catalog.india_today',return_value=date(2026,12,1)):
                self.assertEqual(build(root)['total_jobs'],0)
            self.assertEqual(len(json.loads((root/'data/web/undated_first_seen.json').read_bytes())),3)


if __name__=='__main__':unittest.main()
