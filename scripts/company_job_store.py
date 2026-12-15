"""One retention/identity contract shared by the big-company writers."""
import hashlib
import json
import re
import time
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

from scripts.company_ai import atomic_json, load_json
from scripts.company_identity import accepted_company_job, canonical_company

PUBLIC_FIELDS = {'title', 'company', 'source_company', 'location', 'apply_url', 'job_id', 'source', 'experience', 'salary',
                 'date_posted', 'posted', 'fetched_at', 'first_seen', 'last_seen', 'company_logo',
                 'company_website', 'job_type', 'work_mode', 'employment_type', 'is_walkin', 'walkin_verified',
                 'walkin_date', 'walkin_dates', 'walkin_time', 'walkin_venue', 'contact_phone', 'contact_email', 'metadata_checked_at'}


def india_today():
    return datetime.now(timezone(timedelta(hours=5,minutes=30))).date()


def native_id(job):
    value = str(job.get('job_id') or job.get('id') or '').strip()
    return '' if value.casefold() in ('none','nan','null','undefined') else value


def canonical_url(value):
    parts = urlsplit(str(value).strip())
    if parts.scheme not in ('http', 'https') or not parts.hostname:
        return ''
    # Query strings can contain the only requisition ID. Keep them except known tracking fields.
    query = [(k, v) for k, v in parse_qsl(parts.query, keep_blank_values=True)
             if not re.match(r'^(utm_|ref$|source$|src$|tracking|gh_src$|rx_|token$)', k, re.I)]
    path = re.sub(r'/en[-_]US(?=/)', '', parts.path, flags=re.I).rstrip('/')
    fragment = parts.fragment if re.search(r'\d', parts.fragment) else ''
    return urlunsplit((parts.scheme.lower(), parts.netloc.lower(), path, urlencode(sorted(query)), fragment))


def identity(job):
    url = canonical_url(job.get('apply_url') or job.get('url') or '')
    jid = native_id(job)
    source_id = canonical_company(job.get('company','')).casefold() + '|' + jid if jid else url
    return hashlib.sha256(source_id.encode()).hexdigest() if url else ''


def posted_day(value, today=None):
    """Parse original publication only; updated-at fields must not be supplied here."""
    today = today or india_today()
    value = str(value or '').strip()
    if not value or value.lower() in ('none', 'nan', 'null'):
        return None
    try:
        stamp = datetime.fromisoformat(value.replace('Z','+00:00')) if 'T' in value else None
        parsed = stamp.astimezone(timezone(timedelta(hours=5,minutes=30))).date() if stamp and stamp.tzinfo else date.fromisoformat(value[:10])
        return parsed if parsed <= today + timedelta(days=1) else None
    except ValueError:
        pass
    match = re.fullmatch(r'(?:posted\s+)?(\d+)\+?\s*(days?|weeks?|months?)\s+ago', value, re.I)
    if match:
        return today - timedelta(days=int(match[1]) * (7 if match[2].lower().startswith('week') else 30 if match[2].lower().startswith('month') else 1))
    if re.fullmatch(r'(?:posted\s+)?(today|yesterday|just now)', value, re.I):
        return today - timedelta(days=int('yesterday' in value.lower()))
    for fmt in ('%d-%b-%Y', '%B %d, %Y', '%b %d, %Y', '%d %B %Y'):
        try:
            return datetime.strptime(value, fmt).date()
        except ValueError:
            pass
    return None


def public_job(job):
    from scripts.experience_policy import experience_for_role
    job = {**job, 'experience':experience_for_role(job.get('experience'), job.get('title'), job.get('description'))}
    return {k: v for k, v in job.items() if k in PUBLIC_FIELDS and v is not None and v != ''}


class CompanyJobStore:
    def __init__(self, root='.', today=None):
        self.root = Path(root)
        self.today = today or india_today()
        from scripts.company_availability_rules import CLOSURES_PATH, ClosedJobs
        self.closed = ClosedJobs(load_json(self.root / CLOSURES_PATH, {}))
        self.directory = self.root / 'data/company_job_history'
        self.file = self.root / 'workday_scraper/big_company_jobs.json'
        self.jobs = {}
        self.histories = {}
        self.history_paths = {}
        self.obsolete_history_paths = set()
        for path in self.directory.glob('*.json'):
            canonical = canonical_company(path.stem)
            slug = re.sub(r'[^a-z0-9]+', '-', canonical.casefold()).strip('-') or 'unknown'
            self.history_paths.setdefault(slug, []).append(path)
        self.new_count = self.updated_count = self.old_count = 0
        self.retention_deleted_keys = set()
        self.closed_deleted_keys = set()
        self.legacy_seen = {}
        for company, values in load_json(self.root / 'seen_job_ids.json', {}).items():
            if isinstance(values,list):
                self.legacy_seen.setdefault(canonical_company(company),set()).update(str(value) for value in values)
        for job in load_json(self.file, []):
            if not isinstance(job, dict):
                continue
            if not accepted_company_job(job):
                continue
            job = {**job,'company':canonical_company(job.get('company',''))}
            if self.closed.contains(job):
                continue
            key = identity(job)
            if not key:
                continue
            clean = public_job(job)
            clean['apply_url'] = job.get('apply_url') or job.get('url')
            company = clean.get('company', 'Unknown')
            entries = self.history(company)['entries']
            first = str(job.get('first_seen') or job.get('fetched_at') or job.get('fetchedAt') or self.today.isoformat())[:10]
            if not posted_day(first,self.today):first=self.today.isoformat()
            record = entries.setdefault(key, {'first_seen': first, 'last_seen': first, 'url': clean['apply_url'], 'job_id': str(job.get('job_id', ''))})
            if not posted_day(record.get('first_seen'),self.today):record['first_seen']=first
            clean['first_seen'] = clean['fetched_at'] = record['first_seen']
            published = posted_day(record.get('date_posted') or clean.get('date_posted') or clean.get('posted'), self.today)
            if published:
                record['date_posted'] = published.isoformat()
            cutoff = min(published or self.today, posted_day(record['first_seen'], self.today) or self.today)
            record['expired'] = bool(record.get('expired') or (self.today-cutoff).days >= 30)
            if not record['expired']:
                self.jobs.setdefault(key, clean)
            else:
                self.retention_deleted_keys.add(key)

    def history(self, company):
        company = canonical_company(company)
        slug = re.sub(r'[^a-z0-9]+', '-', company.casefold()).strip('-') or 'unknown'
        if slug not in self.histories:
            target = self.directory / (slug + '.json')
            combined = {'company':company,'entries':{}}
            for path in self.history_paths.get(slug, [target]):
                history = load_json(path, {'entries':{}})
                for original_key, item in history.get('entries',{}).items():
                    if self.closed.contains({'company': company, **item}):
                        continue
                    key = identity({'company':company,'job_id':item.get('job_id'),'apply_url':item.get('url')}) or original_key
                    previous = combined['entries'].get(key)
                    entry = dict(item)
                    if previous:
                        for field in ('first_seen','date_posted'):
                            values = [row.get(field) for row in (previous,entry) if row.get(field)]
                            if values:entry[field] = min(values)
                        entry['last_seen'] = max(previous.get('last_seen',''),entry.get('last_seen',''))
                        entry['expired'] = bool(previous.get('expired') or entry.get('expired'))
                        entry['missing_scans'] = min(previous.get('missing_scans',0),entry.get('missing_scans',0))
                    combined['entries'][key] = entry
                if path != target:self.obsolete_history_paths.add(path)
            self.histories[slug] = combined
        return self.histories[slug]

    def history_key(self, job):
        entries = self.history(job.get('company', 'Unknown'))['entries']
        key = identity(job)
        if key in entries:
            return key
        jid = native_id(job)
        url = canonical_url(job.get('apply_url') or job.get('url') or '')
        return next((k for k, entry in entries.items()
                     if (jid and str(entry.get('job_id', '')) == jid)
                     or (url and canonical_url(entry.get('url') or '') == url
                         and not (jid and entry.get('job_id') and jid != str(entry['job_id'])))), None)

    def is_known(self, job):
        if self.closed.contains(job):
            return True
        if identity(job) in self.jobs or self.history_key(job) is not None:
            return True
        return self.legacy_known(job)

    def legacy_known(self, job):
        legacy = self.legacy_seen.get(canonical_company(job.get('company', '')), [])
        return bool((native_id(job) and native_id(job) in legacy)
                    or (job.get('apply_url') or job.get('url')) in legacy
                    or any(canonical_url(value) == canonical_url(job.get('apply_url') or job.get('url')) for value in legacy if value.startswith(('http://','https://'))))

    def should_enrich(self, job):
        """Only unseen, valid, recent jobs can spend description/AI requests."""
        if not identity(job) or not accepted_company_job(job) or self.is_known(job):
            return False
        original = posted_day(job.get('date_posted') or job.get('posted') or job.get('date'), self.today)
        return original is None or (self.today - original).days < 30

    @property
    def jobs_deleted(self):
        return len(self.retention_deleted_keys | self.closed_deleted_keys)

    def upsert(self, job):
        if self.closed.contains(job):
            return 'closed'
        if not accepted_company_job(job):
            return 'invalid'
        job = {**job,'company':canonical_company(job.get('company',''))}
        key = identity(job)
        if not key or not job.get('title') or not job.get('company'):
            return 'invalid'
        entries = self.history(job['company'])['entries']
        today = self.today.isoformat()
        jid = native_id(job)
        # Native requisition IDs survive URL changes, locale changes and tracking parameters.
        previous_key = self.history_key(job)
        if previous_key and not jid and entries[previous_key].get('job_id'):
            jid = entries[previous_key]['job_id']
            key = identity({**job,'job_id':jid})
        if previous_key and previous_key != key:
            recovery = self.root/'data/company_scraper2/experience'
            prior_state = load_json(recovery/(previous_key+'.json'),{})
            if prior_state:
                current_state = load_json(recovery/(key+'.json'),{})
                candidates = [row for row in (prior_state,current_state) if row]
                complete = [row for row in candidates if row.get('status') in ('mentioned','not_mentioned')]
                state = dict(max(complete or candidates,key=lambda row:row.get('updated_at','')))
                state['job_key'] = key
                for counter in ('description_attempts','description_failures','ai_attempts'):
                    state[counter] = max(row.get(counter,0) for row in candidates)
                atomic_json(recovery/(key+'.json'),state)
                # Keep the old alias receipt too: a crash before history/catalog
                # publication must not reset its three-attempt budget.
            entries[key] = entries.pop(previous_key)
            if previous_key in self.jobs:
                self.jobs[key] = self.jobs.pop(previous_key)
        old = entries.get(key)
        was_legacy_seen = self.legacy_known(job)
        first = old.get('first_seen') if old else today
        original = posted_day(job.get('date_posted') or job.get('posted'), self.today)
        prior_original = posted_day(old.get('date_posted'),self.today) if old else None
        original = min(original,prior_original) if original and prior_original else original or prior_original
        # Remember older records without publishing them as newly discovered work.
        entries[key] = {'first_seen': first, 'last_seen': today, 'url': job.get('apply_url') or job.get('url'), 'job_id': jid, 'missing_scans': 0, 'date_posted':original.isoformat() if original else '', 'expired':bool(old and old.get('expired'))}
        age_day = min(original or self.today, posted_day(first, self.today) or self.today)
        if entries[key]['expired'] or (self.today - age_day).days >= 30 or (was_legacy_seen and key not in self.jobs and not old):
            entries[key]['expired'] = True
            if was_legacy_seen and not old:
                entries[key]['first_seen'] = (self.today - timedelta(days=30)).isoformat()
            if key in self.jobs:
                self.retention_deleted_keys.add(key)
                self.jobs.pop(key, None)
            self.old_count += 1
            return 'old'
        clean = public_job({**job, 'apply_url': job.get('apply_url') or job.get('url'), 'job_id': jid,
                            'first_seen': first, 'fetched_at': first, 'last_seen': today})
        if original:
            clean['date_posted'] = original.isoformat()
            clean['posted'] = original.isoformat()
        if key in self.jobs:
            before = self.jobs[key].copy()
            # Missing extraction must not erase already verified metadata.
            self.jobs[key] = public_job({**self.jobs[key], **clean})
            self.updated_count += before != self.jobs[key]
            return 'existing'
        if old:
            # Replay after a history-first crash: restore the young listing with
            # its original first_seen, without counting it as newly discovered.
            self.jobs[key] = clean
            return 'existing'
        self.jobs[key] = clean
        self.new_count += 1
        return 'new'

    def reconcile(self, company, present_keys, complete=False, verify_closed=None,
                  deadline=None, max_verifications=20):
        """Failures, pagination caps and partial pages never delete history IDs."""
        if not complete:
            return 0
        entries = self.history(company)['entries']
        removed = 0
        candidates = []
        for key, entry in list(entries.items()):
            if key in present_keys:
                entry['missing_scans'] = 0
                continue
            entry['missing_scans'] = entry.get('missing_scans', 0) + 1
            if entry['missing_scans'] >= 2:
                candidates.append((key, entry))
        # Rotate deferred checks fairly and leave time to save the checkpoint.
        candidates.sort(key=lambda item: item[1].get('last_closure_check', ''))
        for key, entry in candidates[:max(0, max_verifications)]:
            if not verify_closed or (deadline is not None and time.monotonic() >= deadline):
                break
            entry['last_closure_check'] = datetime.now(timezone.utc).isoformat()
            if verify_closed(entry['url']):
                del entries[key]
                if key in self.jobs:
                    self.closed_deleted_keys.add(key)
                self.jobs.pop(key, None)
                removed += 1
        return removed

    def save(self):
        jobs = sorted(self.jobs.values(), key=lambda j: (j.get('first_seen', ''), j.get('date_posted', '')), reverse=True)
        # Write history first. A crash before the catalog write can be replayed safely:
        # first_seen is retained; current records younger than 30 days are restored below.
        for slug, history in self.histories.items():
            atomic_json(self.directory / (slug + '.json'), history)
        atomic_json(self.file, jobs)
        atomic_json(self.root / 'data/big_company_jobs.json', jobs)
        # Remove only alias histories whose complete contents have been written
        # into their canonical history, after both catalog mirrors are durable.
        for path in self.obsolete_history_paths:
            if path.parent.resolve() == self.directory.resolve() and path.exists():
                path.unlink()
        return len(jobs)


def save_legacy_batch(jobs, existing=None, company=None, root=None, fetch_details=False):
    """Legacy entry points use the same AI/privacy/identity rules as the new workflow."""
    from scripts.company_ai import extract_transient
    from scripts.company_job_details import confirmed_india_location, details_from_record, enrich_jobs, fetch_details as fetch_posting_details
    from scripts.company_run_report import record_batch
    from scripts.company_experience import legacy_recovery
    root = Path(root) if root else Path(__file__).resolve().parents[1]
    store = CompanyJobStore(root)
    recovery = legacy_recovery(root)
    prepared = []
    for raw in jobs:
        job = {**raw, **details_from_record(raw)}
        job['company'] = canonical_company(company or job.get('company'))
        job['apply_url'] = job.get('apply_url') or job.get('url')
        if not job.get('date_posted'):
            job['date_posted'] = raw.get('posted') or raw.get('date') or ''
        if not confirmed_india_location(job.get('location')):
            continue
        prepared.append(job)
    descriptions_read = enriched = 0
    outcomes = []
    processed = set()
    for job in prepared:
        # Known active jobs can recover missing experience; expired IDs cannot.
        new_candidate = store.should_enrich(job)
        key = recovery.key(job,store)
        if key in processed:
            pass
        elif recovery.eligible(job,store):
            job['_recovery_attempted'] = True
            def recover_details(item):
                return fetch_posting_details(item['apply_url'])
            recovery.process(job,store,recover_details if fetch_details else None)
        elif new_candidate:
            if fetch_details:enrich_jobs([job],limit=1)
            extract_transient(job)
        if key in processed:
            job.pop('description',None)
        job['_description_read'] = bool(job.get('description'))
        job['_ai_enriched'] = bool(job.get('metadata_checked_at'))
        descriptions_read += job['_description_read']
        enriched += job['_ai_enriched']
        outcomes.append((job, store.upsert(job)))
        processed.add(recovery.key(job,store))
    store.save()
    record_batch(root, store, outcomes, descriptions_read, enriched)
    if existing is not None:
        existing[:] = list(store.jobs.values())
    return store.new_count


def without_descriptions(value):
    if isinstance(value, dict):
        return {k:without_descriptions(v) for k,v in value.items()
                if k.casefold() not in ('description','jobdescription','job_description','content','content_plain','description_source','descriptionhtml','descriptionplain','jobdescriptionhtml','jobdescriptionplain','jobdescriptiontext','externaldescriptionstr','externalqualificationsstr')
                and not (k.casefold().endswith('description') and isinstance(v,str))}
    if isinstance(value, list):
        return [without_descriptions(v) for v in value]
    return value
