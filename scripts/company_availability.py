"""Daily, restartable availability checks for live company jobs AND retained IDs.

Only verified closures delete records. A shell, redirect, block, timeout, or
incomplete list alone cannot establish that a vacancy was removed.
"""
import argparse
from collections import Counter
from concurrent.futures import ThreadPoolExecutor, wait, FIRST_COMPLETED
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
import ipaddress
import json
import os
from pathlib import Path
import re
import signal
import threading
import time
from urllib.parse import parse_qs, urljoin, urlsplit

from bs4 import BeautifulSoup
import requests

from scripts.company_ai import atomic_json, load_json
from scripts.company_identity import canonical_company
from scripts.company_job_store import CompanyJobStore, india_today, native_id
from scripts.company_availability_rules import (
    CLOSURES_PATH, DELOITTE_USI_HOST, SPGLOBAL_CAREERS_HOST, ClosedJobs,
    availability_url, official_posting,
)

DIRECTORY = 'data/company_scraper2/availability'
STOP = threading.Event()


@dataclass(frozen=True)
class Observation:
    status: str  # active, closed, unknown
    reason: str
    authoritative: bool = False


def locator(url, supplied_id=''):
    """Read observed ATS IDs; never invent a job ID from a company name/title."""
    parsed = urlsplit(str(url))
    host = (parsed.hostname or '').lower()
    parts = [part for part in parsed.path.split('/') if part]
    query = parse_qs(parsed.query)
    provider, posting = official_posting(url)
    if provider:
        return provider, host, posting
    if host in ('job-boards.greenhouse.io', 'boards.greenhouse.io', 'job-boards.eu.greenhouse.io'):
        if len(parts) >= 3 and parts[1] == 'jobs' and parts[2].isdigit():
            return 'greenhouse', parts[0], parts[2]
        if parts and query.get('gh_jid', [''])[0].isdigit():
            return 'greenhouse', parts[0], query['gh_jid'][0]
    if host in ('jobs.lever.co', 'jobs.eu.lever.co') and len(parts) >= 2:
        if re.fullmatch(r'[a-fA-F0-9-]{36}', parts[1]):
            return 'lever_eu' if '.eu.' in host else 'lever', parts[0], parts[1]
    if host in ('jobs.smartrecruiters.com', 'www.smartrecruiters.com') and len(parts) >= 2:
        match = re.match(r'(\d+)(?:-|$)', parts[1])
        if match:
            return 'smartrecruiters', parts[0], match[1]
    if 'myworkdayjobs.com' in host:
        match = re.search(r'[_/](R[\w-]+)$', parsed.path)
        return 'workday', host, supplied_id or (match[1] if match else '')
    if host.endswith('oraclecloud.com'):
        match = re.search(r'/job/(\d+)', parsed.path)
        return 'oracle_hcm', host, supplied_id or (match[1] if match else '')
    if host == 'apply.workable.com' and len(parts) >= 2 and parts[0] == 'j':
        return 'workable', '', parts[1]
    for key in ('jobId', 'job_id', 'jobReqId', 'requisitionId', 'career_job_req_id', 'gh_jid'):
        if query.get(key):
            return 'career_site', host, supplied_id or query[key][0]
    return 'career_site', host, supplied_id


def public_url(url):
    try:
        parsed = urlsplit(url)
        host = parsed.hostname or ''
        if parsed.scheme not in ('http', 'https') or parsed.username or parsed.password or not host:
            return False
        if host.lower() in ('localhost', 'metadata.google.internal') or host.endswith(('.local', '.internal')):
            return False
        try:
            return ipaddress.ip_address(host).is_global
        except ValueError:
            return '.' in host
    except ValueError:
        return False


def deloitte_usi_error_url(url):
    target = urlsplit(url)
    return target.hostname == DELOITTE_USI_HOST and target.path.rstrip('/').lower() == '/en_us/careersusi/error'


def deloitte_usi_missing(response):
    """Deloitte USI redirects a retired detail URL to a branded missing-page response."""
    page = BeautifulSoup(response.text, 'html.parser')
    return (page.title is not None and page.title.get_text(' ', strip=True).startswith('Error | Deloitte |')
            and any(node.get_text(' ', strip=True).casefold() == 'page not found' for node in page.select('p')))


def spglobal_missing(response, requested_url):
    """Check the current, job-specific careers page for the official closure message."""
    if response.status_code != 404 or availability_url(response.url) != availability_url(requested_url):
        return False
    page = BeautifulSoup(response.text, 'html.parser')
    return (page.title is not None and page.title.get_text(' ', strip=True) == 'S&P Global Apply'
            and any('job may be no longer available or does not exist' in node.get_text(' ', strip=True).casefold()
                    for node in page.select('p')))


class AvailabilityClient:
    def __init__(self, deadline=None):
        self.deadline = deadline or time.monotonic() + 3600
        self.lock = threading.Lock()
        self.host_locks = {}
        self.paused_hosts = set()
        self.boards = {}
        self.local = threading.local()

    def get(self, url):
        if STOP.is_set() or time.monotonic() >= self.deadline or not public_url(url):
            return None
        original_url = url
        host = urlsplit(url).netloc.lower()
        with self.lock:
            if host in self.paused_hosts:
                return None
            guard = self.host_locks.setdefault(host, threading.BoundedSemaphore(2))
        with guard:
            remaining = self.deadline - time.monotonic()
            if remaining < 2:
                return None
            if not hasattr(self.local, 'session'):
                self.local.session = requests.Session()
            try:
                # Follow each redirect explicitly, so a public URL cannot redirect
                # the checker to a local service. Redirects alone never mean closed.
                for _ in range(6):
                    if not public_url(url) or time.monotonic() >= self.deadline:
                        return None
                    response = self.local.session.get(url, timeout=(min(4, remaining), min(10, remaining)),
                        headers={'User-Agent': 'AllCareer-Availability/1.0', 'Accept': 'application/json,text/html'},
                        allow_redirects=False, stream=True)
                    if response.status_code in (301, 302, 303, 307, 308):
                        following = urljoin(url, response.headers.get('Location', ''))
                        response.close()
                        if following == url:
                            return None
                        url = following
                        continue
                    chunks, size = [], 0
                    for chunk in response.iter_content(65536):
                        size += len(chunk)
                        if size > 2 * 1024 * 1024 or time.monotonic() >= self.deadline:
                            break
                        chunks.append(chunk)
                    complete = size <= 2 * 1024 * 1024 and time.monotonic() < self.deadline
                    if complete:
                        response._content = b''.join(chunks)
                        response._content_consumed = True
                    response.close()
                    if response.status_code in (401, 403, 429):
                        verified_missing = (complete and response.status_code == 403
                                            and deloitte_usi_error_url(response.url)
                                            and official_posting(original_url)[0] == 'deloitte_usi'
                                            and deloitte_usi_missing(response))
                        if not verified_missing:
                            with self.lock:
                                self.paused_hosts.add(host)
                    return response if complete else None
            except requests.RequestException:
                return None
        return None

    def greenhouse_board(self, board):
        # One unfiltered, validated official list per board per run.
        with self.lock:
            lock = self.boards.setdefault(board, [threading.Lock(), None])
        with lock[0]:
            if lock[1] is not None:
                return lock[1]
            result = {'healthy': False, 'ids': set()}
            response = self.get('https://boards-api.greenhouse.io/v1/boards/' + board + '/jobs')
            try:
                data = response.json() if response is not None and response.status_code == 200 else None
                if isinstance(data, dict) and isinstance(data.get('jobs'), list):
                    jobs = data['jobs']
                    ids = {str(row['id']) for row in jobs if isinstance(row, dict) and str(row.get('id', '')).isdigit()}
                    total = data.get('meta', {}).get('total')
                    if isinstance(total, int) and not isinstance(total, bool) and total == len(jobs) == len(ids):
                        result = {'healthy': True, 'ids': ids}
            except (ValueError, TypeError):
                pass
            lock[1] = result
            return result

    def check(self, job):
        if STOP.is_set() or time.monotonic() >= self.deadline:
            return Observation('deferred', 'time_budget')
        url = job.get('url') or job.get('apply_url') or ''
        if not public_url(url):
            return Observation('unknown', 'invalid_or_missing_public_url')
        provider, board, jid = locator(url, native_id(job))
        if provider == 'greenhouse':
            snapshot = self.greenhouse_board(board)
            if snapshot['healthy'] and jid in snapshot['ids']:
                return Observation('active', 'official_board_contains_id', True)
            if not snapshot['healthy']:
                if time.monotonic() >= self.deadline:
                    return Observation('deferred', 'time_budget')
                return Observation('unknown', 'official_board_incomplete_or_unavailable')
            response = self.get('https://boards-api.greenhouse.io/v1/boards/' + board + '/jobs/' + jid)
            try:
                if response is not None and response.status_code == 404 and response.json().get('error') == 'Job not found':
                    return Observation('closed', 'official_board_absent_and_job_api_not_found', True)
            except (ValueError, AttributeError):
                pass
            return Observation('unknown', 'official_board_absence_unconfirmed')
        if provider in ('lever', 'lever_eu'):
            domain = 'api.eu.lever.co' if provider == 'lever_eu' else 'api.lever.co'
            url = 'https://' + domain + '/v0/postings/' + board + '/' + jid + '?mode=json'
        elif provider == 'smartrecruiters':
            url = 'https://api.smartrecruiters.com/v1/companies/' + board + '/postings/' + jid
        elif provider == 'spglobal_careers':
            # The current official board uses the Workday requisition number
            # without the posting suffix. Its detail page exposes job status.
            requisition = jid.split('-', 1)[0]
            url = f'https://{SPGLOBAL_CAREERS_HOST}/jobs/{requisition}?lang=en-us'
        elif any(part in (urlsplit(url).hostname or '') for part in ('linkedin.com', 'indeed.com')):
            return Observation('unknown', 'aggregator_link_needs_original_career_url')
        response = self.get(url)
        if response is None:
            if STOP.is_set() or time.monotonic() >= self.deadline:
                return Observation('deferred', 'time_budget')
            return Observation('unknown', 'network_limit_or_time_budget')
        if provider == 'deloitte_usi' and deloitte_usi_error_url(response.url):
            if response.status_code in (200, 403, 404) and deloitte_usi_missing(response):
                return Observation('closed', 'deloitte_usi_detail_redirected_to_page_not_found', True)
            return Observation('unknown', 'deloitte_usi_error_unconfirmed')
        if provider == 'spglobal_careers' and response.status_code == 404:
            if spglobal_missing(response, url):
                return Observation('closed', 'spglobal_careers_requisition_no_longer_available', True)
            return Observation('unknown', 'spglobal_requisition_absence_unconfirmed')
        if response.status_code in (401, 403, 429) or response.status_code >= 500:
            return Observation('unknown', 'blocked_rate_limited_or_server_error')
        body = response.text
        if re.search(r'captcha|verify you are human|access denied|just a moment|checking your browser', body[:12000], re.I):
            return Observation('unknown', 'challenge_page')
        if response.status_code in (404, 410):
            return Observation('closed', 'job_endpoint_http_' + str(response.status_code))
        if response.status_code != 200:
            return Observation('unknown', 'unexpected_http_status')
        try:
            data = response.json()
            if provider in ('lever', 'lever_eu', 'smartrecruiters') and isinstance(data, dict) and str(data.get('id')) == jid:
                return Observation('active', 'official_job_api_contains_id', True)
        except ValueError:
            pass
        soup = BeautifulSoup(body, 'html.parser')
        if provider == 'deloitte_usi' and availability_url(response.url) == availability_url(url):
            for link in soup.select('a[href*="jobId="]'):
                apply = urlsplit(urljoin(url, link['href']))
                if (apply.hostname == DELOITTE_USI_HOST and apply.path == '/en_US/careersUSI/Login'
                        and parse_qs(apply.query).get('jobId') == [jid]):
                    return Observation('active', 'deloitte_usi_matching_application_link', True)
        # A closed-job message in the main heading is evidence; a matching phrase
        # somewhere in an unrelated footer/other vacancy is not.
        headings = ' '.join(node.get_text(' ', strip=True) for node in soup.select('title, h1, main > h2, [data-automation-id="jobPostingNotFoundError"]'))
        if re.search(r'(?:job|position|vacancy|posting|requisition).{0,60}(?:no longer available|no longer accepting|has been filled|has expired|not found|is closed|has been removed)', headings, re.I):
            return Observation('closed', 'explicit_closed_job_heading')
        # Only recognize an active generic page when it contains a matching
        # JobPosting. An HTTP 200 SPA shell or redirect stays unknown.
        posting_url = url if provider == 'spglobal_careers' else (job.get('url') or job.get('apply_url') or '')
        expected = availability_url(posting_url)
        for node in soup.find_all('script', type='application/ld+json'):
            try:
                data = json.loads(node.string or node.get_text())
            except (ValueError, TypeError):
                continue
            todo = data if isinstance(data, list) else [data]
            while todo:
                item = todo.pop()
                if not isinstance(item, dict):
                    continue
                todo.extend(item.get('@graph', []))
                types = item.get('@type', [])
                if 'JobPosting' not in (types if isinstance(types, list) else [types]):
                    continue
                if availability_url(item.get('url') or '') != expected:
                    continue
                valid = item.get('validThrough')
                if valid:
                    try:
                        if datetime.fromisoformat(str(valid).replace('Z', '+00:00')).date() < india_today():
                            return Observation('closed', 'jobposting_valid_through_expired')
                    except ValueError:
                        pass
                return Observation('active', 'matching_jobposting_structured_data')
        return Observation('unknown', 'no_definitive_job_status')


def inventory(store):
    records = {}
    for path in store.directory.glob('*.json'):
        company = load_json(path, {}).get('company') or canonical_company(path.stem)
        for key, entry in store.history(company)['entries'].items():
            records[key] = {'company': company, 'url': entry.get('url', ''), 'job_id': entry.get('job_id', '')}
    for key, job in store.jobs.items():
        records[key] = {**records.get(key, {}), 'company': job['company'],
                        'url': job.get('apply_url') or job.get('url', ''), 'job_id': native_id(job)}
    return records


def prune_closed(store, manifest, root):
    closed = ClosedJobs(manifest)
    for key, job in list(store.jobs.items()):
        if closed.contains(job):
            store.closed_deleted_keys.add(key)
            del store.jobs[key]
    retired = 0
    for history in store.histories.values():
        for key, entry in list(history['entries'].items()):
            if closed.contains({'company': history['company'], **entry}):
                del history['entries'][key]
                retired += 1
    path = Path(root) / 'seen_job_ids.json'
    if path.exists():
        legacy = load_json(path, {})
        clean = {company: [value for value in values if not closed.contains(
            {'company': company, 'url': str(value) if str(value).startswith(('http://', 'https://')) else '',
             'job_id': '' if str(value).startswith(('http://', 'https://')) else str(value)})]
            for company, values in legacy.items() if isinstance(values, list)}
        atomic_json(path, clean)
    return retired


def run(root='.', companies=None, max_seconds=19500, workers=8, limit=None, force=False, client=None, job_urls=None):
    root = Path(root)
    STOP.clear()
    now = datetime.now(timezone.utc)
    today = india_today().isoformat()
    store = CompanyJobStore(root)
    state_path = root / DIRECTORY / 'state.json'
    state = load_json(state_path, {'checks': {}})
    manifest = {'entries': dict(ClosedJobs(load_json(root / CLOSURES_PATH, {}), now).entries)}
    records = inventory(store)
    # Recently closed IDs are rechecked too, allowing a genuinely reopened
    # posting to be collected again once the official source confirms it.
    for key, record in manifest['entries'].items():
        records.setdefault(key, record)
    all_keys = set(records)
    wanted = {canonical_company(company).casefold() for company in companies or []}
    if wanted:
        records = {key: value for key, value in records.items() if canonical_company(value['company']).casefold() in wanted}
    if job_urls:
        urls = {availability_url(url) for url in job_urls if public_url(url)}
        records = {key: record for key, record in records.items()
                   if availability_url(record.get('url', '')) in urls}
        if not records:
            raise ValueError('The supplied URLs did not match any saved company job or retained ID.')
    checks = state.setdefault('checks', {})
    candidates = [(key, record) for key, record in records.items()
                  if force or checks.get(key, {}).get('checked_day') != today]
    candidates.sort(key=lambda pair: (checks.get(pair[0], {}).get('checked_at', ''), pair[0]))
    total_due = len(candidates)
    if limit is not None:
        candidates = candidates[:max(0, limit)]
    started = time.monotonic()
    deadline = started + max_seconds - min(30, max_seconds / 4)
    client = client or AvailabilityClient(deadline)
    counts = Counter()
    company_counts = {}
    report = {'workflow_run_id': os.environ.get('GITHUB_RUN_ID', 'local'), 'evidence': 'live_company_availability_check',
              'started_at': now.isoformat(), 'date': today, 'inventory': len(records), 'due': total_due,
              'new_jobs': 0, 'companies': [], 'status': 'running'}
    retired = 0

    def save():
        nonlocal retired
        retired += prune_closed(store, manifest, root)
        atomic_json(root / CLOSURES_PATH, manifest)
        store.save()
        atomic_json(state_path, state)
        report.update(checked=sum(counts.values()), results=dict(counts), remaining=max(0, total_due-sum(counts.values())),
                      catalog_total=len(store.jobs), closed_jobs_removed=len(store.closed_deleted_keys), retired_history_ids=retired,
                      expired_jobs_removed=len(store.retention_deleted_keys), updated_at=datetime.now(timezone.utc).isoformat(),
                      companies=[{'company': name, **dict(values)} for name, values in sorted(company_counts.items())])
        atomic_json(root / DIRECTORY / 'latest.json', report)

    def consume(key, record, observation):
        if observation.status == 'deferred':
            return  # No request completed: leave this ID due for the continuation.
        prior = checks.get(key, {})
        checked_at = datetime.now(timezone.utc).isoformat()
        entry = {k: record.get(k, '') for k in ('company', 'url', 'job_id')}
        entry.update(checked_day=today, checked_at=checked_at, status=observation.status, reason=observation.reason)
        if observation.status == 'closed':
            days = prior.get('closed_days', 0) + int(prior.get('last_closed_day') != today)
            entry.update(closed_days=days, last_closed_day=today)
            if observation.authoritative or days >= 2:
                provider, _, jid = locator(record['url'], record.get('job_id', ''))
                expires = manifest['entries'].get(key, {}).get('expires_at') or (datetime.now(timezone.utc)+timedelta(days=7)).isoformat()
                manifest['entries'][key] = {**entry, 'job_id': record.get('job_id') or jid, 'provider': provider,
                    'verified_closed': True, 'expires_at': expires}
            else:
                entry['status'] = 'closure_pending_confirmation'
        elif observation.status == 'active':
            manifest['entries'].pop(key, None)
            for history in store.histories.values():
                if key in history['entries']:
                    history['entries'][key].update(last_seen=today, missing_scans=0)
                    break
        elif prior.get('closed_days'):
            entry.update(closed_days=prior['closed_days'], last_closed_day=prior.get('last_closed_day'))
        checks[key] = entry
        counts[entry['status']] += 1
        company_counts.setdefault(record['company'], Counter())[entry['status']] += 1

    iterator = iter(candidates)
    pending = {}
    pool = ThreadPoolExecutor(max_workers=max(1, min(workers, 16)))
    try:
        while not STOP.is_set() and time.monotonic() < deadline:
            while len(pending) < max(1, workers) * 2:
                item = next(iterator, None)
                if item is None:
                    break
                key, record = item
                pending[pool.submit(client.check, record)] = item
            if not pending:
                break
            done, _ = wait(pending, timeout=1, return_when=FIRST_COMPLETED)
            for future in done:
                key, record = pending.pop(future)
                try:
                    observation = future.result()
                except Exception:
                    observation = Observation('unknown', 'reader_error')
                consume(key, record, observation)
                if sum(counts.values()) % 100 == 0:
                    save()
    finally:
        for future in pending:
            future.cancel()
        pool.shutdown(wait=True, cancel_futures=True)
        for future, (key, record) in pending.items():
            if not future.cancelled() and future.done():
                try:
                    consume(key, record, future.result())
                except Exception:
                    pass
        # Remove obsolete check receipts, never the retained ID ledger itself.
        cutoff = (now-timedelta(days=8)).isoformat()
        state['checks'] = {key: value for key, value in checks.items()
                           if key in all_keys or value.get('checked_at', '') >= cutoff}
        report['status'] = 'completed' if sum(counts.values()) >= total_due else 'checkpointed'
        save()
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--root', default='.')
    parser.add_argument('--companies', default='')
    parser.add_argument('--job-urls', default='', help='Check only these saved URLs, one per line')
    parser.add_argument('--max-seconds', type=int, default=19500)
    parser.add_argument('--workers', type=int, default=8)
    parser.add_argument('--limit', type=int)
    parser.add_argument('--force', action='store_true')
    args = parser.parse_args()
    for sig in (signal.SIGTERM, signal.SIGINT):
        signal.signal(sig, lambda *_: STOP.set())
    job_urls = [line.strip() for line in args.job_urls.splitlines() if line.strip()]
    if args.job_urls and not job_urls:
        parser.error('--job-urls needs at least one saved job URL')
    report = run(args.root, args.companies.split(',') if args.companies else None,
                 args.max_seconds, args.workers, args.limit, args.force, job_urls=job_urls)
    print(json.dumps(report, ensure_ascii=True), flush=True)
    output = os.environ.get('GITHUB_OUTPUT')
    if output:
        with open(output, 'a', encoding='utf-8') as stream:
            stream.write('needs_resume=' + str(bool(report['remaining'])).lower() + '\n')


if __name__ == '__main__':
    main()
