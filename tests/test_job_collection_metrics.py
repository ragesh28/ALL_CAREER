from datetime import date, datetime, timezone
import gzip
import json
from pathlib import Path
import sqlite3
import tempfile
import unittest

from scripts.job_collection_metrics import collection_series, record_all_jobs
from scripts.job_retention import age_identity


class CollectionMetricsTests(unittest.TestCase):
    def test_new_identity_count_is_not_a_posting_date_or_repeat_counter(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);out=root/'data/web';out.mkdir(parents=True)
            old={'title':'Engineer','url':'https://example.test/jobs/1'}
            (out/'old.json.gz').write_bytes(gzip.compress(json.dumps([old]).encode()))
            (out/'manifest.json.gz').write_bytes(gzip.compress(json.dumps({'pages':[{'path':'data/web/old.json.gz'}]}).encode()))
            db=sqlite3.connect(':memory:');self.addCleanup(db.close)
            db.executescript('CREATE TABLE jobs(age_key TEXT);CREATE TABLE ages(id TEXT,first_day TEXT);')
            for url in ('https://example.test/jobs/1','https://example.test/jobs/2'):
                key=age_identity({'url':url});db.execute('INSERT INTO jobs VALUES (?)',(key,));db.execute('INSERT INTO ages VALUES (?,?)',(key,'2026-12-01'))
            previous={'manifest':'data/web/manifest.json.gz'};now=datetime(2026,12,1,9,tzinfo=timezone.utc)
            first=record_all_jobs(root,db,previous,now)
            self.assertEqual(first['days'][0]['count'],1)
            self.assertTrue(first['days'][0]['partial'])
            repeat=record_all_jobs(root,db,previous,now)
            self.assertEqual(repeat['days'][0]['count'],1)
            # A removed/reintroduced ID does not count as a new publication.
            db.execute('DELETE FROM jobs');record_all_jobs(root,db,previous,now)
            db.execute('INSERT INTO jobs VALUES (?)',(age_identity(old),))
            self.assertEqual(record_all_jobs(root,db,previous,now)['days'][0]['count'],1)

    def test_missing_baseline_is_unknown_and_missing_days_are_not_zero(self):
        with tempfile.TemporaryDirectory() as tmp:
            db=sqlite3.connect(':memory:');self.addCleanup(db.close)
            db.executescript('CREATE TABLE jobs(age_key TEXT);CREATE TABLE ages(id TEXT,first_day TEXT);')
            result=record_all_jobs(tmp,db,{},datetime(2026,12,1,9,tzinfo=timezone.utc))
            self.assertIsNone(result['days'][0]['count'])
        series=collection_series([{'day':'2026-11-30','count':0},{'day':'2026-12-01','count':12}],date(2026,12,1))
        self.assertEqual(series['today'],12);self.assertEqual(series['last7Days'],12)
        self.assertEqual(series['recordedDays'],2);self.assertIsNone(series['days'][0]['count'])


if __name__=='__main__':unittest.main()
