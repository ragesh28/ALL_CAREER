from contextlib import chdir
from datetime import date, datetime, timedelta, timezone
import json
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

import merge_scraped_jobs
from scripts.build_web_catalog import build
import storage


def job(source="naukri", item="first", **fields):
    return {
        "title": f"Software Engineer {item}", "company": "Example",
        "location": "Chennai", "source": source,
        "url": f"https://example.test/{source}/{item}", "date_posted": date.today().isoformat(),
        **fields,
    }


class JobSavePilotTest(unittest.TestCase):
    def test_existing_jobs_accept_verified_event_corrections_without_new_archive_rows(self):
        original=job(title='Walk-in || AI Automation Engineer',is_walkin=True,
                     walkin_date=(storage.india_today()+timedelta(days=1)).isoformat())
        self.assertEqual(storage.store_jobs_batch([original]),1)
        archived=self.archive.read_bytes()
        shard=next(Path(storage.JOBS_DIR).glob('*/*.json'));before=shard.read_bytes()
        self.journal.unlink(missing_ok=True)
        stamp=datetime.now(timezone.utc)
        verified={**original,'title':'AI Automation Engineer','is_walkin':True,'walkin_verified':True,'walkin_checked':True,
                  'walkin_checked_at':stamp.isoformat()}
        self.assertEqual(storage.store_jobs_batch([verified]),0)
        self.assertEqual(self.archive.read_bytes(),archived)
        pending=storage.read_saved_jobs(self.journal)
        self.assertEqual(len(pending),1)
        # Simulate checkpoint restore, then replay a metadata-only journal.
        receipt=self.root/'data/index/walkin_verifications.json';receipt.unlink();shard.write_bytes(before)
        with patch.dict('os.environ',{'IS_MERGING_TEMP':'1'}):storage.store_jobs_batch(pending)
        self.assertTrue(receipt.exists())
        self.assertEqual(build(self.root)['walkins']['total'],1)
        confirmed={**verified,'walkin_checked_at':(stamp+timedelta(seconds=2)).isoformat()}
        self.assertEqual(storage.store_jobs_batch([confirmed]),0)
        stale={**verified,'is_walkin':False,'walkin_verified':False,
               'walkin_checked_at':(stamp+timedelta(seconds=1)).isoformat()}
        self.assertEqual(storage.store_jobs_batch([stale]),0)
        self.assertEqual(build(self.root)['walkins']['total'],1)
        negative={**verified,'is_walkin':False,'walkin_verified':False,
                  'walkin_checked_at':(stamp+timedelta(seconds=3)).isoformat()}
        self.assertEqual(storage.store_jobs_batch([negative]),0)
        self.assertEqual(build(self.root)['walkins']['total'],0)
        self.assertEqual(self.archive.read_bytes(),archived)

    def test_legacy_false_walkin_journal_keeps_its_archival_identity(self):
        record=job(title='Walk-in || AI Automation Engineer',is_walkin=True,
                   walkin_date=(storage.india_today()+timedelta(days=1)).isoformat(),
                   description='Freshers only. Salary 4 LPA. Contact the recruiter. Interview assessments required.')
        expected=storage.archive_key(record)
        with patch.dict('os.environ',{'IS_MERGING_TEMP':'1'}):
            storage.store_jobs_batch([record])
        self.assertIn(expected,storage.archived_keys(refresh=True))
        self.assertFalse(storage.read_saved_jobs(self.archive)[0]['is_walkin'])
        summary=build(self.root)
        self.assertEqual(summary['walkins']['total'],0)
        self.assertEqual(json.loads((self.root/'data/web/latest.json').read_bytes())[0]['title'],'AI Automation Engineer')

    def test_expired_interview_journal_is_durable_without_republishing(self):
        old=job(title='Walk-in Java Developer',walkin_date=(storage.india_today()-timedelta(days=1)).isoformat())
        with patch.dict('os.environ',{'IS_MERGING_TEMP':'1'}):
            self.assertEqual(storage.store_jobs_batch([old]),1)
        self.assertEqual(len(storage.read_saved_jobs(self.archive)),1)
        self.assertEqual(list(Path(storage.JOBS_DIR).glob('*/*.json')),[])

    def test_expired_journal_replay_is_durable_without_republishing_the_job(self):
        old=job(date_posted=(storage.india_today()-timedelta(days=30)).isoformat())
        with patch.dict('os.environ',{'IS_MERGING_TEMP':'1'}):
            self.assertEqual(storage.store_jobs_batch([old]),1)
        self.assertEqual(len(storage.read_saved_jobs(self.archive)),1)
        self.assertEqual(list(Path(storage.JOBS_DIR).glob('*/*.json')),[])
        refreshed={**old,'date_posted':storage.india_today().isoformat()}
        self.assertEqual(storage.store_jobs_batch([refreshed]),0)
        self.assertEqual(len(storage.read_saved_jobs(self.archive)),1)

    def test_recent_listing_is_not_dropped_by_the_previous_twenty_five_day_rule(self):
        recent=job(date_posted=(storage.india_today()-timedelta(days=28)).isoformat())
        self.assertEqual(storage.store_jobs_batch([recent]),1)
        self.assertEqual(len(storage.read_saved_jobs(self.archive)),1)

    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.workspace = Path(temp.name)
        self.root = self.workspace / "checkout"
        self.root.mkdir()
        self.enterContext(chdir(self.root))
        self.enterContext(patch.multiple(storage, ROOT_DIR=str(self.root),
                                         INDEX_DIR=str(self.root / "data/index"),
                                         JOBS_DIR=str(self.root / "data/jobs")))
        self.archive = self.root / "data/job_archives/all_jobs_1.json"
        self.journal = self.root / "temp_new_jobs.json"
        self.enterContext(patch.dict("os.environ", {}))

    def test_archive_failure_preserves_previous_records_and_retry_is_idempotent(self):
        first, second = job(), job(item="second")
        self.assertEqual(storage.store_jobs_batch([first]), 1)
        before = self.archive.read_bytes()
        write = storage.os.replace

        def fail_archive(source, destination):
            if destination == self.archive:
                raise OSError("Simulated interrupted archive write")
            write(source, destination)

        with patch.object(storage.os, "replace", side_effect=fail_archive):
            with self.assertRaises(storage.JobStorageError):
                storage.store_jobs_batch([second])
        self.assertEqual(self.archive.read_bytes(), before)
        self.assertTrue(any(row["url"] == second["url"] for row in storage.read_saved_jobs(self.journal)))
        self.assertEqual(storage.store_jobs_batch([second]), 1)
        self.assertEqual(storage.store_jobs_batch([first, second]), 0)
        self.assertEqual(len(storage.read_saved_jobs(self.archive)), 2)

    def test_legacy_shard_only_and_interruption_after_archival_write(self):
        record = job("telegram_post", title='Walk-in Software Engineer', is_walkin=True, walkin_dates=[(storage.india_today()+timedelta(days=1)).isoformat()])
        self.assertEqual(storage.store_jobs_batch([record]), 1)
        self.archive.unlink()
        self.journal.unlink()
        storage.archived_keys(refresh=True)
        self.assertEqual(storage.store_jobs_batch([record]), 1)
        self.assertEqual(storage.store_jobs_batch([record]), 0)
        self.assertTrue(storage.read_saved_jobs(self.archive)[0]["is_walkin"])

        second = job(item="after-archive")
        write = storage.safe_write_json

        def fail_shard(path, *args, **kwargs):
            if Path(path).is_relative_to(Path(storage.JOBS_DIR)):
                raise OSError("Simulated interrupted shard write")
            return write(path, *args, **kwargs)

        with patch.object(storage, "safe_write_json", side_effect=fail_shard):
            with self.assertRaises(storage.JobStorageError):
                storage.store_jobs_batch([second])
        self.assertEqual(storage.store_jobs_batch([second]), 0)
        self.assertEqual(len(storage.read_saved_jobs(self.archive)), 2)
        self.assertTrue(any(row["url"] == second["url"] for path in Path(storage.JOBS_DIR).glob("*/*.json")
                            for row in storage.read_saved_jobs(path)))

    def test_collector_formats_and_local_saving_without_d1(self):
        import requests
        import scrape_alljobs2
        import scrape_google_jobs

        with patch("requests.sessions.Session.request", side_effect=requests.HTTPError("D1 rejected the write")) as d1:
            self.assertEqual(scrape_alljobs2.store_jobs_batch([job("linkedin"), job("indeed")]), 2)
            self.assertEqual(scrape_google_jobs.store_jobs_batch([job("google_jobs")]), 1)
            d1.assert_not_called()

        self.assertEqual(storage.store_jobs_batch([
            job("naukri"), job("foundit"), job("workindia"), job("apna"), job("freshersworld"),
            job("telegram_message"), job("telegram_post"), job("direct_apply")
        ]), 8)
        flyer = job("google_images", title="Software Engineer Walk-in")
        storage.safe_write_json(self.root / "scraped_image_walkin_jobs.json", [flyer])
        storage.safe_write_json(self.root / "data/index/walkin_jobs.json", [flyer])
        storage.safe_write_json(self.root / "scraped_jobs_output.json", {"results": {"Big Co": [job("employer_report")]}})
        storage.safe_write_json(self.root / "workday_scraper/big_company_jobs.json", [job("big_company")])
        summary = build(self.root)
        self.assertEqual(summary["total_jobs"], 12)
        self.assertEqual(summary["walkins"]["total"], 1)
        self.assertIn("direct_apply", summary["sources"])
        self.assertNotIn("employer_report", summary["sources"])
        self.assertNotIn("big_company", summary["sources"])

    def test_checkpoint_commit_and_push_failure_leave_replayable_journal(self):
        upstream = self.workspace / "upstream.git"
        git = merge_scraped_jobs.git
        git("init", "--bare", str(upstream))
        git("init", "-b", "main")
        git("config", "user.name", "Checkpoint test")
        git("config", "user.email", "test@example.test")
        git("config", "commit.gpgSign", "false")
        git("remote", "add", "origin", str(upstream))
        progress = self.root / "naukri_progress.json"
        storage.safe_write_json(progress, {"finished": False, "index": 1})
        ended=job(item='ended-interview',title='Walk-in Java Developer',is_walkin=True,
                  walkin_date=(storage.india_today()-timedelta(days=1)).isoformat())
        old_shard=self.root/'data/jobs/old/naukri_chennai.json'
        storage.safe_write_json(old_shard,[ended])
        storage.safe_write_json(self.archive,[ended])
        git("add", progress.name,'data')
        git("commit", "-m", "fixture")
        git("push", "-u", "origin", "main")
        initial = git("-C", str(upstream), "rev-parse", "refs/heads/main")
        # The first normalization returns an empty location for the ambiguous
        # input. Replay must preserve the identity already in the journal.
        candidate = job(location="India, Industrial Estate", description="Office located in Chennai.")
        storage.store_jobs_batch([candidate])
        storage.safe_write_json(progress, {"finished": False, "index": 2})

        for fail in ("commit", "push"):
            with self.subTest(fail=fail):
                def fail_once(operation, *args, **kwargs):
                    if operation == fail:
                        raise subprocess.CalledProcessError(1, ["git", operation])
                    return git(operation, *args, **kwargs)

                with patch.object(merge_scraped_jobs, "git", side_effect=fail_once):
                    with self.assertRaises(subprocess.CalledProcessError):
                        merge_scraped_jobs.merge_checkpoint("Save scraped batch", [progress.name],expire_walkins=True)
                self.assertTrue(self.journal.is_file())
                self.assertEqual(git("-C", str(upstream), "rev-parse", "refs/heads/main"), initial)

        concurrent = self.workspace / "concurrent"
        git("clone", "--branch", "main", str(upstream), str(concurrent))
        git("config", "user.name", "Checkpoint test", cwd=concurrent)
        git("config", "user.email", "test@example.test", cwd=concurrent)
        new_job = job("foundit", "concurrent")
        storage.safe_write_json(concurrent / self.archive.relative_to(self.root), [ended, new_job])
        git("add", "data", cwd=concurrent)
        git("commit", "-m", "Other scraper saves a job", cwd=concurrent)

        def race_push(operation, *args, **kwargs):
            if operation == "push" and git("rev-parse", "main", cwd=concurrent).strip() != git(
                    "--git-dir", str(upstream), "rev-parse", "main").strip():
                git("push", "origin", "main", cwd=concurrent)
            return git(operation, *args, **kwargs)

        with patch.object(merge_scraped_jobs, "git", side_effect=race_push):
            merge_scraped_jobs.merge_checkpoint("Save scraped batch", [progress.name], expire_walkins=True)
        self.assertFalse(self.journal.exists())
        self.assertEqual(json.loads(git("-C", str(upstream), "show", "main:" + progress.name))["index"], 2)
        remote_rows = json.loads(git("-C", str(upstream), "show", "main:data/job_archives/all_jobs_1.json"))
        self.assertEqual({row["url"] for row in remote_rows}, {ended["url"], candidate["url"], new_job["url"]})
        self.assertEqual(json.loads(git('-C',str(upstream),'show','main:data/jobs/old/naukri_chennai.json')),[])


if __name__ == "__main__":
    unittest.main()
