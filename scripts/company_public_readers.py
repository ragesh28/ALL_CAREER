"""Adapters for current, anonymous career-site APIs observed on their websites.

Only public posting fields are returned. Search ranking, tracking, recruiter and
candidate data are deliberately not copied into the job pipeline.
"""
import re
from datetime import datetime, timezone
from urllib.parse import parse_qsl, quote, urljoin, urlsplit

from scripts.company_job_details import details_from_record, location_text, text


def current_api_records(payload, source_url):
    """Return None for an unrelated endpoint, or its validated posting records."""
    host, path = urlsplit(source_url).hostname, urlsplit(source_url).path
    if not isinstance(payload, dict):
        return None
    jobs = []
    if host == 'jobs.autodesk.com' and path == '/api/pcsx/search':
        data = payload.get('data', {})
        for row in data.get('positions', []) if isinstance(data, dict) else []:
            position = str(row.get('id') or '')
            link = urljoin('https://jobs.autodesk.com', str(row.get('positionUrl') or ''))
            if not position.isdigit() or not row.get('name') or urlsplit(link).hostname != host or urlsplit(link).path != '/careers/job/' + position:
                continue
            job = {'job_id': str(row.get('atsJobId') or row.get('displayJobId') or position),
                   '_position_id': position, 'title': text(row['name']), 'apply_url': link,
                   'location': location_text(row.get('locations') or row.get('standardizedLocations'))}
            # The original creation date, rather than a recent search-index or
            # repost update, preserves the existing 30-day age rule.
            stamp = row.get('creationTs') or row.get('postedTs')
            if isinstance(stamp, (int, float)) and not isinstance(stamp, bool):
                try:
                    job['date_posted'] = datetime.fromtimestamp(stamp / 1000 if stamp > 1e11 else stamp, timezone.utc).date().isoformat()
                except (ValueError, OverflowError, OSError):
                    pass
            jobs.append(job)
        return jobs
    if host == 'www-api.ibm.com' and path == '/search/api/v2':
        for hit in payload.get('hits', {}).get('hits', []):
            row = hit.get('_source', {})
            link = text(row.get('url'))
            identifier = dict(parse_qsl(urlsplit(link).query)).get('jobId')
            if not identifier or not row.get('title') or urlsplit(link).hostname != 'careers.ibm.com' or urlsplit(link).scheme not in ('http','https'):
                continue
            # IN is the country in IBM's location field, not a word match in a title.
            place = re.sub(r',\s*IN\s*$', ', India', text(row.get('field_keyword_19')))
            jobs.append({'job_id': identifier, 'title': text(row['title']),
                         'apply_url': link, 'location': place})
        return jobs
    if host == 'jobs.grundfos.com' and path == '/services/recruiting/v1/jobs':
        for hit in payload.get('jobSearchResult', []):
            row = hit.get('response', {})
            identifier, title, slug = text(row.get('id')), text(row.get('unifiedStandardTitle')), text(row.get('unifiedUrlTitle'))
            if not identifier or not title or not slug:
                continue
            job = {'job_id': identifier, 'title': title,
                   'apply_url': f'https://jobs.grundfos.com/job/{slug}/{identifier}-en_GB/',
                   'location': location_text(row.get('jobLocationShort'))}
            try:
                job['date_posted'] = datetime.strptime(text(row.get('unifiedStandardStart')), '%d/%m/%Y').date().isoformat()
            except ValueError:
                pass
            jobs.append(job)
        return jobs
    if host == 'www.bain.com' and path.endswith('/api/jobsearch/keyword/get'):
        for row in payload.get('results', []):
            if not row.get('JobId') or not row.get('JobTitle') or not row.get('Link'):
                continue
            link = urljoin('https://www.bain.com', row['Link'])
            if urlsplit(link).hostname != host or dict(parse_qsl(urlsplit(link).query)).get('jobid') != str(row['JobId']):
                continue
            jobs.append({**details_from_record({'description': row.get('JobDescription'), 'employmentType': row.get('EmployeeType')}),
                         'job_id': str(row['JobId']), 'title': text(row['JobTitle']),
                         'apply_url': link, 'location': location_text(row.get('Location'))})
        return jobs
    if host == 'www.thoughtworks.com' and path == '/rest/careersv2/jobs':
        for row in payload.get('jobs', []):
            identifier = text(row.get('sourceSystemId'))
            if not re.fullmatch(r'[a-zA-Z0-9_-]{5,80}', identifier) or not row.get('name'):
                continue
            jobs.append({'job_id': identifier, 'title': text(row['name']),
                         'apply_url': 'https://www.thoughtworks.com/careers/jobs/' + quote(identifier),
                         'location': ', '.join(filter(None, [text(row.get('location')), text(row.get('country'))]))})
        return jobs
    return None


def confirmed_empty_india_page(url, content):
    """Recognize the reviewed country-filtered empty state, not a blank/blocked page.

    This evidence changes health status only. HTML never authorizes deleting
    retained job identities, including when the selected filter is empty.
    """
    from bs4 import BeautifulSoup
    parsed = urlsplit(url)
    if parsed.hostname != 'jobs.totalenergies.com' or dict(parse_qsl(parsed.query)).get('3834') != '[41604]':
        return False
    soup = BeautifulSoup(content, 'html.parser')
    selected = soup.select_one('select[id="3834"] option[selected][value="41604"]')
    return bool(selected and selected.get_text(strip=True) == 'India' and any(
        node.get_text(' ', strip=True) == 'No jobs found'
        for node in soup.select('h3.article__header__text__title')))
