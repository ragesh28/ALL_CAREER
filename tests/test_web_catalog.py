import gzip
import json
import tempfile
import unittest
from datetime import date
from pathlib import Path
from unittest.mock import patch

import storage
from scripts.build_web_catalog import build
from scripts.job_archive_paths import ARCHIVE_DIRECTORY


class WebCatalogTests(unittest.TestCase):
    def setUp(self):
        frozen=patch('scripts.build_web_catalog.india_today',return_value=date(2026,11,17))
        frozen.start()
        self.addCleanup(frozen.stop)

    def test_prepares_software_jobs_that_accept_zero_years(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            archive = root / 'all_jobs_1.json'
            base = {
                'title': 'Software Developer',
                'company': 'Fixture',
                'source': 'naukri',
                'location': 'Chennai',
                'experience': '0 - 2 Years',
            }
            jobs = [
                {**base, 'url': f'https://example.com/job/{i}', 'date_posted': f'2026-11-{i // 5 + 4:02d}'}
                for i in range(52)
            ]
            jobs.extend([
                {**base, 'url': 'https://example.com/fresher', 'experience': 'Fresher', 'date_posted': '2026-11-15'},
                {**base, 'url': 'https://example.com/senior', 'experience': '1 - 3 Years', 'date_posted': '2026-11-16'},
                {**base, 'url': 'https://example.com/support', 'title': 'Customer Service Executive', 'date_posted': '2026-11-16'},
                {**base, 'url': 'https://example.com/electrical', 'title': 'Electrical Engineer', 'date_posted': '2026-11-16'},
                {**base, 'url': 'https://example.com/other-source', 'source': 'indeed'},
                {**base, 'url': 'https://example.com/other-city', 'location': 'Bengaluru'},
                {**base, 'url': 'https://example.com/unspecified', 'experience': None},
            ])
            archive.write_text(json.dumps(jobs), encoding='utf-8')
            summary = build(root)

            def read(path):
                return json.loads(gzip.decompress((root / path).read_bytes()))

            index = read(summary['filtered_catalog'])
            normal = index['queries']['naukri/chennai/software_technical/zero']
            exact = index['queries']['naukri/chennai/software_technical/exact-zero']
            self.assertEqual(index['page_size'], 50)
            self.assertEqual(normal['count'], 53)
            pages = [read(path) for path in normal['pages']]
            self.assertEqual([len(rows) for rows in pages], [50, 3])
            rows = [job for page in pages for job in page]
            dates = [job['date_posted'] for job in rows]
            self.assertEqual(dates, sorted(dates, reverse=True))
            self.assertEqual(rows[0]['url'], 'https://example.com/fresher')
            self.assertTrue(all(job['_minExp'] == 0 and job['_normCategory'] == 'Software Technical' for job in rows))
            self.assertEqual(exact['count'], 1)
            self.assertEqual([job['url'] for job in read(exact['pages'][0])], ['https://example.com/fresher'])
            self.assertEqual(index['queries']['naukri/bangalore/software_technical/zero']['count'], 1)
            self.assertEqual(index['queries']['naukri/pune/software_technical/zero'], {'count': 0, 'pages': []})
            retention = json.loads((root / 'data/web/retention.json').read_bytes())
            self.assertTrue({summary['filtered_catalog'], *normal['pages'], *exact['pages']} <= set(retention))

    def test_prepares_sidebar_roles_with_zero_years_across_categories(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            base = {
                'title': 'Software Engineer', 'company': 'Fixture', 'source': 'naukri',
                'location': 'Chennai', 'experience': '0 - 2 years',
            }
            rows = [
                {**base, 'url': f'https://example.com/role/{i}', 'date_posted': f'2026-11-{i // 5 + 1:02d}'}
                for i in range(54)
            ]
            rows.extend([
                {**base, 'url': 'https://example.com/exact', 'title': 'SDE I', 'experience': 'Fresher', 'date_posted': '2026-11-16'},
                {**base, 'url': 'https://example.com/role-search', 'title': 'Sales Executive', 'role_search': 'Software Engineer', 'date_posted': '2026-11-15'},
                {**base, 'url': 'https://example.com/different-role', 'title': 'Python Developer', 'date_posted': '2026-11-17'},
                {**base, 'url': 'https://example.com/python-suffix', 'title': 'Senior Backend Engineer - Python', 'date_posted': '2026-11-17'},
                {**base, 'url': 'https://example.com/python-skill', 'title': 'GCP Big Query Developer | Python | SQL', 'date_posted': '2026-11-17'},
                {**base, 'url': 'https://example.com/python-backend', 'title': 'Python Backend Engineer', 'date_posted': '2026-11-17'},
                {**base, 'url': 'https://example.com/devops', 'title': 'Senior Dev-Ops Engineer', 'date_posted': '2026-11-17'},
                {**base, 'url': 'https://example.com/devops-sre', 'title': 'AWS DevOps + SRE', 'date_posted': '2026-11-17'},
                {**base, 'url': 'https://example.com/sre', 'title': 'Site Reliability Engineer', 'date_posted': '2026-11-17'},
                {**base, 'url': 'https://example.com/cloud', 'title': 'AWS Cloud Engineer', 'role_search': 'DevOps Engineer', 'date_posted': '2026-11-17'},
                {**base, 'url': 'https://example.com/java', 'title': 'Java Developer', 'role_search': 'Python Developer', 'date_posted': '2026-11-17'},
                {**base, 'url': 'https://example.com/sre-substring', 'title': 'SalesResearch Engineer', 'date_posted': '2026-11-17'},
                {**base, 'url': 'https://example.com/different-city', 'location': 'Pune', 'date_posted': '2026-11-17'},
                {**base, 'url': 'https://example.com/different-source', 'source': 'indeed', 'date_posted': '2026-11-17'},
                {**base, 'url': 'https://example.com/different-experience', 'experience': '1 - 3 years', 'date_posted': '2026-11-17'},
            ])
            (root / 'all_jobs_1.json').write_text(json.dumps(rows), encoding='utf-8')
            summary = build(root)

            def read(path):
                return json.loads(gzip.decompress((root / path).read_bytes()))

            index = read(summary['filtered_catalog'])
            self.assertTrue(index['zero_year_roles'])
            self.assertEqual(index['role_match_version'], 2)
            normal = index['queries']['naukri/chennai/role/Software%20Engineer/zero']
            exact = index['queries']['naukri/chennai/role/Software%20Engineer/exact-zero']
            self.assertEqual(normal['count'], 55)
            pages = [read(path) for path in normal['pages']]
            self.assertEqual([len(page) for page in pages], [50, 5])
            jobs = pages[0] + pages[1]
            self.assertEqual(jobs[0]['url'], 'https://example.com/exact')
            self.assertNotIn('https://example.com/role-search', {job['url'] for job in jobs})
            self.assertEqual([job['date_posted'] for job in jobs], sorted((job['date_posted'] for job in jobs), reverse=True))
            self.assertEqual(exact['count'], 1)
            self.assertEqual([job['url'] for job in read(exact['pages'][0])], ['https://example.com/exact'])
            self.assertNotIn('naukri/chennai/role/Accountant/zero', index['queries'])
            for role, expected in (
                ('DevOps%20Engineer', {'devops', 'devops-sre'}), ('devops', {'devops', 'devops-sre'}),
                ('Site%20Reliability%20Engineer', {'devops-sre', 'sre'}),
                ('Python%20Developer', {'different-role', 'python-backend', 'python-suffix'}),
                ('python', {'different-role', 'python-backend', 'python-suffix'}),
            ):
                query = index['queries'][f'naukri/chennai/role/{role}/zero']
                self.assertEqual(query['count'], len(expected))
                self.assertEqual({job['url'].rsplit('/', 1)[-1] for job in read(query['pages'][0])}, expected)
            retention = json.loads((root / 'data/web/retention.json').read_bytes())
            self.assertTrue({*normal['pages'], *exact['pages']} <= set(retention))

    def test_recovers_both_archive_conflict_alternatives(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            common = {'title': 'Common', 'company': 'A', 'source': 'apna', 'location': 'Chennai', 'url': 'https://apna.co/job/1'}
            left = {**common, 'title': 'Left', 'url': 'https://apna.co/job/2'}
            right = {**common, 'title': 'Right', 'url': 'https://apna.co/job/3'}
            raw = '<<<<<<< Updated upstream\n' + json.dumps([common, left]) + '\n=======\n' + json.dumps([common, right]) + '\n>>>>>>> Stashed changes\n'
            archive = root / ARCHIVE_DIRECTORY / 'all_jobs_1.json'
            archive.parent.mkdir(parents=True)
            archive.write_text(raw, encoding='utf8')
            summary = build(root)
            self.assertEqual(summary['total_jobs'], 3)
            self.assertEqual(summary['sources']['apna'], 3)
            self.assertEqual(summary['audit']['recovered_conflict_files'], ['data/job_archives/all_jobs_1.json'])
            self.assertEqual(archive.read_text(encoding='utf8'), raw)

    def test_recovers_sources_and_archive_only_records(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            shards = root / 'data/jobs/developer'
            shards.mkdir(parents=True)
            legacy = {'title': 'Legacy opening', 'company': 'A', 'location': 'Chennai', 'url': 'https://example.com/old', 'date_posted': '2026-11-05'}
            (shards / 'workindia_chennai.json').write_text(json.dumps([legacy]), encoding='utf-8')
            archive_only = {'title': 'Archived opening', 'company_name': 'B', 'location': 'Chennai', 'apply_link': 'https://apna.co/job/123', 'job_posted_date': '2026-11-01'}
            archive = root / ARCHIVE_DIRECTORY / 'all_jobs_1.json'
            archive.parent.mkdir(parents=True)
            archive.write_text(json.dumps([archive_only]), encoding='utf-8')
            summary = build(root)
            self.assertEqual(summary['total_jobs'], 2)
            self.assertEqual(summary['sources'], {'apna': 1, 'workindia': 1})
            self.assertEqual(summary['audit']['input_records'], {'archive': 1, 'shard': 1})
            manifest = json.loads(gzip.decompress((root / summary['manifest']).read_bytes()))
            self.assertEqual(manifest['sources']['apna'][0]['count'], 1)

    def test_moving_archives_keeps_published_snapshot(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            archive = root / 'all_jobs_37.json'
            archive.write_text(json.dumps([{'title': 'Walk-in Engineer', 'company': 'A', 'location': 'Chennai'}]), encoding='utf-8')
            original = build(root)
            published = {p.relative_to(root): p.read_bytes() for p in (root / 'data/web').rglob('*') if p.is_file()}
            archive_dir = root / ARCHIVE_DIRECTORY
            archive_dir.mkdir(parents=True)
            archive.rename(archive_dir / archive.name)
            self.assertEqual(build(root), original)
            self.assertEqual({path: (root / path).read_bytes() for path in published}, published)

    def test_append_creates_next_archive_after_numbering_gap(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(storage, 'ROOT_DIR', directory):
            with patch.object(storage, 'MAX_FILE_SIZE', 5):
                storage.archive_chunk_path(1).write_text('[]', encoding='utf-8')
                last = storage.archive_chunk_path(37)
                last.write_text('[{"title":"Original"}]', encoding='utf-8')
                storage.append_to_archival_chunks([{'title': 'New'}])
            self.assertEqual(json.loads(last.read_bytes()), [{'title': 'Original'}])
            self.assertEqual(json.loads(storage.archive_chunk_path(38).read_bytes()), [{'title': 'New'}])
            self.assertEqual(list(Path(directory).glob('all_jobs_*.json')), [])

    def test_walkin_enrichment_keeps_posting_date_and_source_consistent(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            shards = root / 'data/jobs/developer'
            shards.mkdir(parents=True)
            job = {'title': 'Engineer', 'company': 'A', 'location': 'Chennai', 'url': 'https://example.com/job', 'date_posted': '2026-11-04'}
            (shards / 'naukri_chennai.json').write_text(json.dumps([job]), encoding='utf-8')
            index = root / 'data/index'
            index.mkdir()
            (index / 'walkin_jobs.json').write_text(json.dumps([{**job, 'source': 'naukri', 'date_posted': '2026-11-01', 'walkin_verified': True, 'is_walkin': True, 'walkin_date': '25 November 2026'}]), encoding='utf-8')
            summary = build(root)
            row = json.loads((root / 'data/web/latest.json').read_bytes())[0]
            self.assertEqual(summary['walkins']['total'], 1)
            self.assertIs(row['is_walkin'], True)
            self.assertEqual(row['date_posted'], '2026-11-04')
            self.assertEqual(row['source'], 'naukri')

    def test_paging_sort_counts_and_aliases(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            shards = root / 'data/jobs/developer'
            shards.mkdir(parents=True)
            jobs = [
                {'title': 'Old', 'company': 'A', 'location': 'Chennai', 'source': 'naukri', 'url': 'https://example.com/old', 'date_posted': '2026-10-19'},
                {'title': 'New', 'company': 'A', 'location': 'Chennai', 'source': 'naukri', 'url': 'https://example.com/new', 'date_posted': '2026-11-04', 'walkin_verified': True, 'is_walkin': True, 'walkin_date': '25 November 2026'},
                {'title': 'Middle', 'company': {'name': 'B'}, 'location': {'city': 'Bengaluru'}, 'source': 'telegram_post', 'url': 'https://example.com/mid', 'date_posted': '2026-10-20'},
            ]
            (shards / 'naukri_chennai.json').write_text(json.dumps(jobs), encoding='utf-8')
            index = root / 'data/index'
            index.mkdir()
            (index / 'walkin_jobs.json').write_text(json.dumps([jobs[1]]), encoding='utf-8')
            original = (shards / 'naukri_chennai.json').read_bytes()
            summary = build(root, page_size=2)
            self.assertEqual(summary['total_jobs'], 3)
            self.assertEqual(summary['locations'], {'bangalore': 1, 'chennai': 2})
            self.assertEqual(summary['source_locations']['naukri']['chennai'], 2)
            self.assertEqual(summary['walkins']['total'], 1)
            manifest = json.loads(gzip.decompress((root / summary['manifest']).read_bytes()))
            loaded = []
            for page in manifest['pages']:
                rows = json.loads(gzip.decompress((root / page['path']).read_bytes()))
                self.assertLessEqual(len(rows), 2)
                loaded.extend(rows)
            self.assertEqual([j['title'] for j in loaded], ['New', 'Middle', 'Old'])
            self.assertEqual((shards / 'naukri_chennai.json').read_bytes(), original)
            second = build(root, page_size=2)
            self.assertEqual(summary['manifest'], second['manifest'])

    def test_broken_source_does_not_publish_empty_catalog(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            shards = root / 'data/jobs/developer'
            shards.mkdir(parents=True)
            (shards / 'naukri_chennai.json').write_text('{broken', encoding='utf-8')
            with self.assertRaises(json.JSONDecodeError):
                build(root)
            self.assertFalse((root / 'data/web/summary.json').exists())


if __name__ == '__main__':
    unittest.main()
