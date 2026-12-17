"""Short-lived, verified closure receipts shared by collectors and publication."""
from datetime import datetime, timezone
import re
from urllib.parse import urlsplit, urlunsplit
from scripts.company_identity import canonical_company
from scripts.company_job_store import canonical_url, identity, native_id

CLOSURES_PATH = 'data/company_scraper2/availability/closed.json'
DELOITTE_USI_HOST = 'usijobs.deloitte.com'
SPGLOBAL_WORKDAY_HOST = 'spgi.wd5.myworkdayjobs.com'
SPGLOBAL_CAREERS_HOST = 'careers.spglobal.com'


def official_posting(url):
    """Recognize the posting ID in the verified career-site URL formats."""
    parsed = urlsplit(url)
    host = parsed.hostname
    if host == DELOITTE_USI_HOST:
        match = re.fullmatch(r'/(?:en_US/)?careersUSI/JobDetail/[^/]+/(\d+)/?', parsed.path, re.I)
        if match:
            return 'deloitte_usi', match[1]
    if host == SPGLOBAL_WORKDAY_HOST:
        match = re.fullmatch(r'/(?:en-US/)?SPGI_Careers/job/(?:[^/]+/)*[^/]+_(\d+(?:-\d+)?)/?',
                             parsed.path, re.I)
        if match:
            return 'spglobal_careers', match[1]
    if host == SPGLOBAL_CAREERS_HOST:
        match = re.fullmatch(r'/jobs/(\d+)/?', parsed.path)
        if match:
            return 'spglobal_careers', match[1]
    return '', ''


def availability_url(url):
    """Match query variants only for career URLs with a requisition in the path."""
    canonical = canonical_url(url)
    if official_posting(canonical)[0]:
        parts = urlsplit(canonical)
        return urlunsplit((parts.scheme, parts.netloc, parts.path, '', ''))
    return canonical


class ClosedJobs:
    def __init__(self, manifest=None, now=None):
        self.entries = {}
        self.by_url = {}
        self.by_id = {}
        now = now or datetime.now(timezone.utc)
        for key, record in (manifest or {}).get('entries', {}).items():
            try:
                expires = datetime.fromisoformat(record['expires_at'].replace('Z', '+00:00'))
                if expires <= now or not record.get('verified_closed'):
                    continue
            except (KeyError, ValueError, TypeError):
                continue
            company = canonical_company(record.get('company', '')).casefold()
            url = availability_url(record.get('url', ''))
            if not company or not url:
                continue
            self.entries[key] = record
            self.by_url[(company, url)] = record
            if record.get('job_id'):
                self.by_id[(company, str(record['job_id']))] = record

    def contains(self, job):
        company = canonical_company(job.get('company', '')).casefold()
        jid = native_id(job)
        record = self.entries.get(identity(job)) or self.by_id.get((company, jid))
        if record:
            url = job.get('apply_url') or job.get('url') or ''
            if not url:
                return True  # Legacy ID-only receipt, already scoped by employer.
            left, right = urlsplit(record['url']), urlsplit(url)
            # Independent ATS boards can use the same numeric requisition ID.
            if left.hostname == right.hostname:
                if left.hostname == SPGLOBAL_WORKDAY_HOST:
                    # Separate postings on the same Workday requisition can have different suffixes.
                    if availability_url(record['url']) == availability_url(url):
                        return True
                elif 'greenhouse.io' not in (left.hostname or '') and 'lever.co' not in (left.hostname or ''):
                    return True
                elif left.path.strip('/').split('/')[0] == right.path.strip('/').split('/')[0]:
                    return True
        record = self.by_url.get((company, availability_url(job.get('apply_url') or job.get('url', ''))))
        return bool(record and not (jid and record.get('job_id') and jid != str(record['job_id'])))
