"""Bounded experience recovery shared by all company writers.

Only identities, counters and outcomes persist. Descriptions stay in memory.
An active known listing can receive metadata without becoming a new listing.
"""
from datetime import datetime, timezone
from pathlib import Path
import os
import time

from scripts.company_ai import JobAI, atomic_json, load_json
from scripts.company_job_store import identity, canonical_url

TERMINAL = {'mentioned', 'not_mentioned', 'description_error', 'ai_error'}
ERRORS = {'description_error', 'ai_error'}
MAX_ATTEMPTS = 3
_legacy_recoveries = {}


def legacy_recovery(root):
    key = str(Path(root).resolve())
    if key not in _legacy_recoveries:
        _legacy_recoveries[key] = ExperienceRecovery(root,deadline=time.monotonic()+float(os.environ.get('COMPANY_DETAIL_BUDGET_SECONDS','180')))
    return _legacy_recoveries[key]


def now():
    return datetime.now(timezone.utc).isoformat()


class ExperienceRecovery:
    def __init__(self, root='.', ai=None, deadline=None):
        self.root = Path(root)
        self.directory = self.root/'data/company_scraper2/experience'
        self.ai = ai or JobAI(self.root/'data/company_scraper2/ai_status.json')
        self.deadline = deadline if deadline is not None else float('inf')
        self.ai.deadline = min(self.ai.deadline, self.deadline)
        self.reads = self.calls = self.recovered = 0

    def key(self, job, store):
        return store.history_key(job) or identity(job)

    def state(self, job, store):
        key = self.key(job, store)
        return load_json(self.directory/(key+'.json'), {}) if key else {}

    def eligible(self, job, store):
        key = self.key(job, store)
        # Expired history and legacy-only IDs remain strictly ineligible.
        if not key or (key not in store.jobs and not store.should_enrich(job)):
            return False
        current = store.jobs.get(key, {})
        from scripts.experience_policy import experience_for_role, senior_role
        title = job.get('title') or current.get('title','')
        if experience_for_role(current.get('experience'),title) or experience_for_role(job.get('experience'),title,job.get('description','')):
            return False
        status = self.state(job, store).get('status')
        return status not in TERMINAL or status=='mentioned' and senior_role(title)

    def save(self, record):
        record['updated_at'] = now()
        atomic_json(self.directory/(record['job_key']+'.json'), record)

    def process(self, job, store, fetch_description=None):
        """Three failed detail reads; two normal AI calls and one quality call.

        Attempt counters survive restarts. Quota/deadline deferral does not spend
        attempts when no HTTP inference was sent. A final failure stays visible.
        """
        from scripts.company_job_details import details_from_record
        from scripts.experience_policy import experience_for_role
        if job.get('experience'):
            value = experience_for_role(job['experience'],job.get('title'),job.get('description'))
            if value:job['experience'] = value
            else:job.pop('experience',None)
        if not self.eligible(job, store):
            return job
        key = self.key(job, store)
        record = self.state(job, store) or {
            'job_key':key, 'company':job.get('company'), 'title':job.get('title'),
            'url':canonical_url(job.get('apply_url') or job.get('url') or ''),
            'first_checked_at':now(), 'description_attempts':0,
            'description_failures':0, 'ai_attempts':0, 'attempt_log':[],
        }
        record['workflow_run_id'] = os.environ.get('GITHUB_RUN_ID','local')
        if record['ai_attempts']>=MAX_ATTEMPTS:
            record.update(status='ai_error',reason='experience_unknown_after_three_attempts')
            self.save(record)
            return job
        # Hydrate prior verified facts; a sparse listing must not erase them.
        existing = store.jobs.get(key,{})
        for field in ('salary','date_posted','walkin_date','walkin_time','walkin_venue','is_walkin'):
            if not job.get(field) and existing.get(field):job[field]=existing[field]
        description = str(job.get('description') or '')
        incomplete = lambda value: not value.strip() or value.rstrip().endswith(('...', '…'))
        if record.get('description_received') and incomplete(description) and not self.ai.available():
            record.update(status='deferred',reason='ai_unavailable')
            self.save(record)
            return job
        while incomplete(description) and not job.get('experience') and record['description_failures']<MAX_ATTEMPTS:
            if time.monotonic()>=self.deadline:
                record.update(status='deferred',reason='workflow_budget')
                self.save(record)
                return job
            if fetch_description is None:
                break
            record['description_attempts'] += 1
            # Reserve an attempt before a request so an interrupted runner does
            # not silently reset the retry budget on restart.
            record['description_failures'] += 1
            self.save(record)
            try:
                details = fetch_description(job) or {}
                if isinstance(details,dict):
                    for field,value in details.items():
                        if value and (not job.get(field) or field=='description'):
                            job[field]=value
            except Exception:
                # Exception messages can embed proxy keys or full response bodies.
                # Store a fixed reason, never the exception or returned content.
                pass
            description = str(job.get('description') or '')
            if not incomplete(description):
                record['description_failures'] = 0
            self.save(record)
        job.update({k:v for k,v in details_from_record(job).items() if v})
        value = experience_for_role(job.get('experience'),job.get('title'),description)
        if value:job['experience'] = value
        else:job.pop('experience',None)
        if job.get('experience'):
            record.update(status='mentioned',reason='source_metadata')
            self.recovered += 1
            self.save(record)
            return job
        if incomplete(description):
            # A disabled detail reader is a deferral, not three fictional failures.
            status = 'description_error' if record['description_failures']>=MAX_ATTEMPTS else 'deferred'
            record.update(status=status,reason='description_unavailable')
            self.save(record)
            return job
        self.reads += 1
        record['description_received'] = True
        record.update(status='pending',reason='experience_unresolved')
        while record['ai_attempts']<MAX_ATTEMPTS:
            if time.monotonic()>=self.deadline:
                break
            attempt = record['ai_attempts']+1
            before = self.ai.calls
            record['ai_attempts'] += 1
            self.save(record)
            facts = self.ai.extract(description,title=job.get('title') or job.get('role',''),max_attempts=1,quality=attempt==3,require_experience=True)
            sent = self.ai.calls-before
            quality = attempt==3
            if not sent and not quality and self.ai.available():
                # If no normal model is callable, use an available quality model
                # instead of deferring forever without spending a single call.
                facts = self.ai.extract(description,title=job.get('title') or job.get('role',''),max_attempts=1,quality=True,require_experience=True)
                sent = self.ai.calls-before
                quality = True
            if not sent:
                record['ai_attempts'] -= 1
                break
            self.calls += sent
            outcome = self.ai.last_result
            record['attempt_log'].append({
                'attempt':attempt, 'tier':'quality' if quality else 'normal',
                'provider':outcome.get('provider'), 'model':outcome.get('model'),
                'outcome':outcome.get('outcome','invalid_response'), 'checked_at':now(),
            })
            for field,value in facts.items():
                if field!='experience_status' and not job.get(field):job[field]=value
            if facts.get('experience'):
                record.update(status='mentioned',reason='ai_verified')
                job['metadata_checked_at']=now()
                self.recovered += 1
                self.save(record)
                return job
            if facts.get('experience_status')=='not_mentioned':
                record.update(status='not_mentioned',reason='explicit_model_result')
                job['metadata_checked_at']=now()
                self.save(record)
                return job
            self.save(record)
        record.update(status='ai_error' if record['ai_attempts']>=MAX_ATTEMPTS else 'deferred',
                      reason='experience_unknown_after_three_attempts' if record['ai_attempts']>=MAX_ATTEMPTS else 'ai_unavailable_or_budget')
        self.save(record)
        return job


def recovery_summary(root, active_keys=None, resolved_keys=()):
    counts = {}
    issues = []
    for path in (Path(root)/'data/company_scraper2/experience').glob('*.json'):
        row = load_json(path,{})
        if active_keys is not None and row.get('job_key') not in active_keys:continue
        status = 'mentioned' if row.get('job_key') in resolved_keys else row.get('status','pending')
        counts[status] = counts.get(status,0)+1
        if status in ERRORS or status=='deferred':
            issues.append(row)
    return {'max_attempts':MAX_ATTEMPTS,'counts':counts,
            'issues':sorted(issues,key=lambda row:row.get('updated_at',''),reverse=True)}


def run_backfill(root='.', limit=100, max_seconds=6600, companies=()):
    """Resume only unfinished active jobs, independent of listing-page coverage."""
    from scripts.company_job_details import fetch_details
    from scripts.company_job_store import CompanyJobStore
    from scripts.company_identity import canonical_company
    from scripts.company_run_report import record_batch, finish_report
    store = CompanyJobStore(root)
    recovery = ExperienceRecovery(root,deadline=time.monotonic()+max_seconds-30)
    wanted = {name.casefold() for name in companies}
    configs = load_json(Path(__file__).with_name('company_scraper2_sources.json'),[])

    def read_description(job):
        # Reuse the job-specific ATS reader where the listing URL is a JS shell.
        # This never re-scrapes a whole board to recover one description.
        from urllib.parse import urlsplit
        host = urlsplit(job['apply_url']).hostname
        for config in configs:
            if (config.get('ats') in ('workable','kpit','eightfold','oracle_hcm')
                and job.get('job_id')
                and canonical_company(config.get('company'))==canonical_company(job.get('company'))
                and urlsplit(config.get('endpoint','')).hostname==host):
                from scripts.company_boards import posting_details
                posting_details(job,config,allow_browser=False)
                if job.get('description') or job.get('experience'):return job
        return fetch_details(job['apply_url'])
    done = 0
    # A deferred job cannot starve untouched jobs on every run.
    jobs = sorted(list(store.jobs.values()),key=lambda job:recovery.state(job,store).get('updated_at',''))
    for raw in jobs:
        if wanted and raw.get('company','').casefold() not in wanted:continue
        if done>=limit or time.monotonic()>=recovery.deadline:break
        if not recovery.eligible(raw,store):continue
        job = dict(raw)
        before = job.get('metadata_checked_at')
        recovery.process(job,store,read_description)
        outcome = store.upsert(job)
        job['_description_read'] = bool(job.get('description'))
        job['_ai_enriched'] = bool(job.get('metadata_checked_at') and job.get('metadata_checked_at')!=before)
        job['_recovery_attempted'] = True
        record_batch(root,store,[(job,outcome)])
        done += 1
        # Checkpoint each job, with descriptions stripped by the shared store.
        store.save()
    recovery.ai.flush()
    store.save()
    finish_report(root)
    report = {'jobs_checked':done,'experience_recovered':recovery.recovered,
              'description_reads':recovery.reads,'ai_calls':recovery.calls,**recovery_summary(root,set(store.jobs),{key for key,row in store.jobs.items() if row.get('experience')})}
    print({key:value for key,value in report.items() if key!='issues'},flush=True)
    return report


if __name__=='__main__':
    import argparse
    parser=argparse.ArgumentParser()
    parser.add_argument('--root',default=str(Path(__file__).resolve().parents[1]))
    parser.add_argument('--limit',type=int,default=100)
    parser.add_argument('--max-seconds',type=int,default=6600)
    parser.add_argument('--companies',default='')
    args=parser.parse_args()
    if not 1<=args.limit<=500:parser.error('limit must be 1–500')
    run_backfill(args.root,args.limit,args.max_seconds,[name.strip() for name in args.companies.split(',') if name.strip()])
