"""Explicit walk-in evidence and interview-day expiry, shared by publishers.

Contact numbers, source names, generic interviews and posting dates are not
walk-in evidence. Identity receipts are preserved when an interview expires.
"""
from datetime import date
import re

if __package__:
    from .job_retention import india_today, parse_day
else:
    from job_retention import india_today, parse_day

EVENT = re.compile(r'\b(?:walk[\s-]?ins?|walking[\s-]?interview|direct[\s-]+interview|open[\s-]+interview)\b',re.I)
NEGATIVE = re.compile(r'\b(?:no|not|without)\s+(?:a\s+)?walk[\s-]?in(?:\s+interviews?)?\b',re.I)
MONTHS = 'jan feb mar apr may jun jul aug sep oct nov dec'.split()
MONTH = r'(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)'


def explicit_event(text):
    return bool(EVENT.search(NEGATIVE.sub('',str(text or ''))))


def official_naukri_walkin(record):
    flag = record.get('walkinJob')
    if flag is True or isinstance(flag,str) and flag.strip().lower() in ('true','1') or type(flag) is int and flag==1:
        return True
    detail = record.get('walkInDetail') or record.get('walkinDetails') or {}
    # Empty/contact-only objects are present on ordinary vacancies too.
    return isinstance(detail,dict) and bool(detail.get('walkinStartDate') or detail.get('walkinEndDate'))


def event_text(job):
    title = str(job.get('title') or job.get('role') or '')
    # Old imports prepended this label after classification; it is not new proof.
    title = re.sub(r'^walk[ -]?in\s*\|\|\s*','',title,flags=re.I)
    return '\n'.join([title,*[str(job.get(key) or '') for key in ('description','other_details','ocr_text','walkin_evidence')]])


def naukri_event_evidence(record, title, description):
    # These are native portal fields, before our importer adds a display label.
    # A genuine employer-written title can itself say "Walk-in || Developer".
    return official_naukri_walkin(record) or explicit_event(str(title or '')+'\n'+str(description or ''))


def is_walkin(job):
    if job.get('walkin_checked') is True:
        return job.get('is_walkin') is True and job.get('walkin_verified') is True
    if explicit_event(event_text(job)) or job.get('walkin_verified') is True:
        return True
    if job.get('is_walkin') in (False,'false'):
        return False
    # Old imports invented dates/labels from contact metadata. A retained flag
    # and date alone are not evidence, even when the description was omitted.
    return False


def interview_dates(job, today=None):
    today = today or india_today()
    reference = next((d for key in ('date_posted','fetchedAt','fetched_at','first_seen','date')
                      if (d:=parse_day(job.get(key))) and d<=today),today)
    raw = job.get('walkin_dates') or job.get('walkin_date') or ''
    if not raw and explicit_event(event_text(job)):
        raw = event_text(job)
    text = ' '.join(map(str,raw)) if isinstance(raw,list) else str(raw)
    values = []
    def add(year,month,day):
        try:
            value = date(int(year),int(month),int(day))
            if value not in values: values.append(value)
        except (ValueError,TypeError):
            pass
    # ISO and numeric dates, including both endpoints of a range.
    for match in re.finditer(r'\b(20\d{2})[-/.](\d{1,2})[-/.](\d{1,2})\b',text):
        add(*match.groups())
    for match in re.finditer(r'\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|20\d{2})\b',text):
        d,m,y=match.groups();add(int(y)+2000 if len(y)==2 else y,m,d)
    named = []
    patterns = [rf'\b(?P<day>\d{{1,2}})(?:st|nd|rd|th)?[\s-]+(?P<month>{MONTH})(?:[\s,-]+(?P<year>20\d{{2}}|\d{{2}})(?!\d|\s*[:.]))?\b',
                rf'\b(?P<month>{MONTH})\s+(?P<day>\d{{1,2}})(?:st|nd|rd|th)?(?:[\s,]+(?P<year>20\d{{2}}))?\b']
    for pattern in patterns:
        for match in re.finditer(pattern,text,re.I):
            m=MONTHS.index(match['month'][:3].lower())+1
            y=int(match['year']) if match['year'] else reference.year
            if y<100:y+=2000
            # December postings can announce January; past months never roll
            # forward merely because the browser is opened after the event.
            if not match['year'] and reference.month>=11 and m<=2:y+=1
            named.append((match.start(),y,m,int(match['day'])))
            add(y,m,match['day'])
    # "12–14 Nov": capture the last endpoint above and the first here.
    for match in re.finditer(rf'\b(\d{{1,2}})(?:st|nd|rd|th)?\s*(?:-|–|—|to|&)\s*\d{{1,2}}(?:st|nd|rd|th)?\s+({MONTH})',text,re.I):
        m=MONTHS.index(match[2][:3].lower())+1;add(reference.year,m,match[1])
    # "Nov 12–14": a missing repeated month belongs to that month's endpoint.
    for match in re.finditer(rf'\b({MONTH})\s+\d{{1,2}}(?:st|nd|rd|th)?\s*(?:-|–|—|to|&)\s*(\d{{1,2}})(?!\d|\s*[A-Za-z])',text,re.I):
        m=MONTHS.index(match[1][:3].lower())+1;add(reference.year,m,match[2])
    return sorted(values)


def expired_interview(job, today=None):
    today = today or india_today()
    dates = interview_dates(job,today) if is_walkin(job) else []
    return bool(dates and max(dates)<today)


def normalize_walkin(job):
    result = dict(job)
    result['is_walkin'] = is_walkin(job)
    if result['is_walkin']:
        # Publishers shorten descriptions. Preserve the decision made from the
        # complete source text, rather than requiring its discarded tail again.
        result['walkin_verified'] = True
    if not result['is_walkin']:
        for key in ('walkin_date','walkin_dates','walkin_time'):
            result.pop(key,None)
    return result
