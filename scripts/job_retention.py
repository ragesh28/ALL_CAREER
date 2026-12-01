"""Shared public-listing age policy. Historical receipts are never removed here."""
from datetime import date, datetime, timedelta, timezone
import hashlib
import json
import re
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

DAYS = 30
IST = timezone(timedelta(hours=5, minutes=30))


def india_today():
    return datetime.now(IST).date()


def parse_day(value, anchor=None):
    text = str(value or '').strip()
    if not text or text.lower() in ('none', 'null', 'nan', 'unknown'):
        return None
    if len(text)>10:
        try:
            stamp=datetime.fromisoformat(text.replace('Z','+00:00'))
            if stamp.tzinfo:
                return stamp.astimezone(IST).date()
        except ValueError:
            pass
    try:
        return date.fromisoformat(text[:10].replace('/', '-'))
    except ValueError:
        pass
    for fmt in ('%d-%b-%Y', '%d %b %Y', '%B %d, %Y', '%d %B %Y'):
        try:
            return datetime.strptime(text, fmt).date()
        except ValueError:
            pass
    if anchor:
        relative = re.fullmatch(r'(?:posted\s+)?(\d+)\+?\s*(day|week|month|hour|minute)s?\s+ago', text, re.I)
        if relative:
            days = int(relative[1]) * {'day': 1, 'week': 7, 'month': 30, 'hour': 0, 'minute': 0}[relative[2].lower()]
            return anchor - timedelta(days=days)
        if text.lower() in ('today', 'just posted', 'just now'):
            return anchor
        if text.lower() == 'yesterday':
            return anchor - timedelta(days=1)
    return None


def listing_day(job, today=None):
    today = today or india_today()
    seen = [day for field in ('first_seen', 'firstSeen', 'fetched_at', 'fetchedAt', 'created_at')
            if (day := parse_day(job.get(field))) and day <= today]
    anchor = min(seen) if seen else today
    published = [day for field in ('date_posted', 'job_posted_date', 'date', 'posted', 'datePosted')
                 if (day := parse_day(job.get(field), anchor)) and day <= today]
    return min(seen + published) if seen or published else None


def expired(job, today=None):
    today = today or india_today()
    day = listing_day(job, today)
    return bool(day and (today - day).days >= DAYS)


def age_identity(job):
    """A specific application URL keeps its age even if the title/city changes."""
    raw = next((job.get(k) for k in ('url', 'apply_url', 'apply_link', 'linkedin_url', 'permanent_url',
                                     'source_url', 'telegram_url', 'flyer_image_url') if job.get(k)), '')
    parts = urlsplit(str(raw))
    query = [(k, v) for k, v in parse_qsl(parts.query)
             if not re.match(r'^(utm_|ref$|referrer$|tracking|source$|trk$)', k, re.I)]
    specific = parts.path.strip('/').lower() not in ('', 'job', 'jobs', 'careers', 'job-search', 'search') or any(
        re.fullmatch(r'(?:job_?id|requisition_?id|position_?id|jk|jid|gh_jid|rid|id)', k, re.I) for k,_ in query)
    url = urlunsplit(('https', parts.netloc.lower(), parts.path.rstrip('/'), urlencode(sorted(query)), ''))
    if raw and specific:
        values = ['url', url]
    elif job.get('job_id') or job.get('requisition_id'):
        values = ['id', job.get('source'), job.get('company'), job.get('job_id') or job.get('requisition_id')]
    else:
        values = ['record', raw, job.get('title') or job.get('role'), job.get('company') or job.get('company_name'), job.get('location')]
    return hashlib.sha256(json.dumps(values, sort_keys=True, ensure_ascii=False).encode()).hexdigest()
