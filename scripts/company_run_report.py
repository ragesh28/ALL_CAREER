"""Credential-free, per-run evidence for every writer of the company catalog."""
from datetime import datetime, timezone
import os
from pathlib import Path
import re

from scripts.company_ai import atomic_json, load_json
from scripts.company_identity import canonical_company


def timestamp():
    return datetime.now(timezone.utc).isoformat()


def load_report(root):
    run_id = os.environ.get('GITHUB_RUN_ID', 'local')
    path = Path(root) / 'data/company_scraper2/runs' / (run_id + '.json')
    report = load_json(path, {})
    if not report:
        report = {'workflow_run_id':run_id, 'workflow':os.environ.get('GITHUB_WORKFLOW','Local company scraper'),
                  'started_at':timestamp(), 'status':'running', 'companies':[], 'locations':{},
                  'new_jobs':0, 'jobs_deleted':0, 'walkins':0,
                  'retention':{'days':30,'expired_jobs_removed':0,'closed_jobs_removed':0,'expired_ids_retained':True}}
        workflow_ref = re.search(r'\.github/workflows/([^@]+)',os.environ.get('GITHUB_WORKFLOW_REF',''))
        if workflow_ref:
            report['workflow_file'] = workflow_ref[1]
    return report


def save_report(root, report):
    report['updated_at'] = timestamp()
    directory = Path(root) / 'data/company_scraper2'
    atomic_json(directory / 'runs' / (report['workflow_run_id'] + '.json'), report)
    slug = re.sub('[^a-z0-9]+','-', report.get('workflow','company-scraper').lower()).strip('-')
    atomic_json(directory / 'workflows' / (slug + '.json'), report)


def company_entry(report, company):
    company = canonical_company(company)
    row = next((row for row in report['companies'] if row['company'] == company), None)
    if row is None:
        row = {'company':company,'india_jobs':0,'new_jobs':0,'existing_jobs':0,'old_jobs':0,
               'descriptions_read':0,'ai_enriched':0,'known_ai_skipped':0,'locations':{},'status':'not_checked',
               'complete_snapshot':False}
        report['companies'].append(row)
    return row


def record_batch(root, store, outcomes, descriptions_read=0, enriched=0):
    report = load_report(root)
    for job, outcome in outcomes:
        if outcome not in ('new','existing','old'):
            continue
        row = company_entry(report, job['company'])
        row['india_jobs'] += 1
        row['status'] = 'ok'
        row['checked_at'] = timestamp()
        if outcome in ('new','existing','old'):
            row[{'new':'new_jobs','existing':'existing_jobs','old':'old_jobs'}[outcome]] += 1
        if outcome != 'new' and not job.get('_recovery_attempted') and not job.get('_ai_enriched'):
            row['known_ai_skipped'] += 1
        row['descriptions_read'] += int(bool(job.get('_description_read')))
        row['ai_enriched'] += int(bool(job.get('_ai_enriched')))
        if outcome == 'new':
            report['new_jobs'] += 1
            city = job.get('location','Unknown')
            for counts in (row['locations'], report['locations']):
                counts[city] = counts.get(city,0) + 1
            report['walkins'] += int(bool(job.get('is_walkin')))
    report['jobs_deleted'] += store.jobs_deleted
    report['retention']['expired_jobs_removed'] += len(store.retention_deleted_keys)
    report['retention']['closed_jobs_removed'] += len(store.closed_deleted_keys)
    report['catalog_total'] = len(store.jobs)
    save_report(root, report)


def record_source_result(root, company, status, returned=0, source='company_careers', http_status=None, note=''):
    report = load_report(root)
    row = company_entry(report, company)
    from scripts.company_collection_policy import collection_paused
    if not returned and collection_paused(company, root):status = 'collection_paused'
    row.update(status=status,returned_records=returned,source=source,checked_at=timestamp())
    if http_status is not None:
        row['http_status'] = int(http_status)
    if note:
        # Callers supply fixed explanations or exception class names, never response bodies.
        row['note'] = note[:240]
    save_report(root, report)


def finish_report(root, status='completed'):
    report = load_report(root)
    report['status'] = status
    save_report(root, report)
