"""Verified public career sources, bounded pagination and recovery for all engines.

Configuration contains public endpoints only. Audits never invoke storage. A
failed fallback returns no rows, leaving the original engine and saved jobs intact.
"""
import json
import os
import re
import time
from copy import deepcopy
from functools import lru_cache
from pathlib import Path
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

import requests

from scripts.company_job_details import confirmed_india_location, enrich_jobs, public_request
from scripts.company_recovery import HEADERS, jobs_from_html, jobs_from_rss, records_from_json, safe_url, unique_jobs

ROOT = Path(__file__).resolve().parents[1]
ALIASES = {
    "tcs (prime/digital)": "TCS", "infosys (sp/dse)": "Infosys",
    "walmart global tech": "Walmart", "sap labs": "SAP", "citibank": "Citi",
    "amazon ai": "Amazon", "juniper networks / hpe": "Juniper Networks",
}


@lru_cache(maxsize=1)
def registry():
    return json.loads((ROOT / "scripts/company_sources.json").read_text(encoding="utf-8"))


def configuration(name):
    name = re.sub(r"^\d+\.\s*", "", name).strip()
    canonical = ALIASES.get(name.casefold(), name)
    return next((row for row in registry() if row["company"].casefold() == canonical.casefold()), None)


@lru_cache(maxsize=1)
def board_registry():
    return json.loads((ROOT / 'scripts/company_scraper2_sources.json').read_text(encoding='utf-8'))


def next_page(feed, payload, count):
    """Only paginate documented/observed listing shapes, never detail endpoints."""
    result = deepcopy(feed)
    parts = urlsplit(feed["url"])
    query = dict(parse_qsl(parts.query))
    body = result.get("payload", {})
    if parts.hostname == 'www-api.ibm.com' and parts.path == '/search/api/v2':
        offset = int(body.get('from', 0)) + count
        if not count or offset >= payload.get('hits', {}).get('total', {}).get('value', 0):return None
        body['from'] = offset
    elif parts.hostname == 'jobs.grundfos.com' and parts.path == '/services/recruiting/v1/jobs':
        page = int(body.get('pageNumber', 0)) + 1
        if not count or page * 10 >= payload.get('totalJobs', 0):return None
        body['pageNumber'] = page
    elif parts.hostname == 'www.bain.com' and parts.path.endswith('/api/jobsearch/keyword/get'):
        start = int(query.get('start', 0)) + count
        if not count or start >= payload.get('totalResults', 0):return None
        query['start'] = str(start)
    elif "/wday/cxs/" in parts.path and parts.path.endswith("/jobs"):
        offset = int(body.get("offset", 0)) + count
        if offset >= payload.get("total", 0):
            return None
        body["offset"] = offset
    elif parts.hostname == "api.smartrecruiters.com":
        offset = int(query.get("offset", 0)) + count
        if offset >= payload.get("totalFound", 0):
            return None
        query["offset"] = str(offset)
    elif "/api/pcsx/search" in parts.path:
        if count < int(query.get("num", 10)):
            return None
        query["start"] = str(int(query.get("start", 0)) + int(query.get("num", 10)))
    elif parts.hostname == "careers.kula.ai":
        meta = payload.get("meta", {})
        if meta.get("page", 1) >= meta.get("pages", 1):
            return None
        query["page"] = str(int(query.get("page", 1)) + 1)
    elif parts.hostname == 'career.globant.com' and isinstance(payload.get('jobRequisition'), list):
        page = int(body.get('page', 1))
        if page >= payload.get('totalPages', 0):return None
        body['page'] = page + 1
    elif parts.hostname == 'public.zwayam.com' and isinstance(payload.get('data'), dict):
        page = payload['data']
        if not page.get('hasMoreData'):return None
        body['filterCri']['paginationStartNo'] = int(body['filterCri'].get('paginationStartNo', 0)) + count
    elif parts.hostname == 'jobs.api.mercedes-benz.com':
        criteria = json.loads(query['data'])
        params = criteria['SearchParameters']
        start = int(params.get('FirstItem', 1)) + count
        if not count or start > payload.get('SearchResult', {}).get('SearchResultCountAll', 0):return None
        params['FirstItem'] = start
        query['data'] = json.dumps(criteria, separators=(',', ':'))
    elif parts.hostname == 'kearney.recsolu.com' and isinstance(payload.get('more_requisitions'), bool):
        if not payload['more_requisitions']:return None
        query['page_number'] = str(int(query.get('page_number', 1)) + 1)
    elif '/api/jobs' in parts.path and isinstance(payload.get('jobs'), list) and isinstance(payload.get('totalCount'), (int, float)):
        page = int(query.get('page', 1))
        size = int(query.get('limit', 20))
        if page * size >= payload['totalCount']:
            return None
        query['page'] = str(page + 1)
    elif parts.hostname == "careers.wipro.com":
        if payload.get("hasNextPage") is False or not count:
            return None
        body["pageNumber"] = int(body.get("pageNumber", 0)) + 1
    elif parts.hostname == "ibegin.tcsapps.com":
        page = payload.get("payload", {})
        if page.get("last", True):
            return None
        body["page"] = int(body.get("page", 1)) + 1
    elif "recruitingCEJobRequisitions" in parts.path:
        total = (payload.get("items") or [{}])[0].get("TotalJobsCount", 0)
        finder = query.get("finder", "")
        previous = re.search(r"(?:^|,)offset=(\d+)", finder)
        offset = (int(previous[1]) if previous else 0) + count
        if offset >= total:
            return None
        query["finder"] = re.sub(r",offset=\d+", "", finder) + f",offset={offset}"
    elif parts.hostname == "cg-jobstream-api.azurewebsites.net" and parts.path == "/api/job-search":
        page = int(query.get("page", 1))
        size = int(query.get("size", 11))
        if page * size >= payload.get("total", 0):
            return None
        query["page"] = str(page + 1)
    elif parts.hostname == "careers.publicissapient.com" and "careersJobsearch" in parts.path:
        offset = int(query.get("start", 0)) + count
        if offset >= payload.get("response", {}).get("numFound", 0):
            return None
        query["start"] = str(offset)
    else:
        return None
    result["url"] = urlunsplit((parts.scheme, parts.netloc, parts.path, urlencode(query,safe=",;"), ""))
    return result


def html_next_page(url, content):
    from bs4 import BeautifulSoup
    from urllib.parse import urljoin
    current = urlsplit(url)
    query = dict(parse_qsl(current.query))
    choices = []
    for anchor in BeautifulSoup(content, 'html.parser').select('a[href]'):
        candidate = urlsplit(urljoin(url, anchor['href']))
        if candidate.hostname != current.hostname or not (candidate.path == current.path or any(word in candidate.path.lower() for word in ('search','jobs'))):
            continue
        params = dict(parse_qsl(candidate.query))
        if current.hostname in ('www.globallogic.com','globallogic.com'):
            before = re.search(r'/page/(\d+)/?$', current.path)
            after = re.search(r'/page/(\d+)/?$', candidate.path)
            if after and int(after[1]) > (int(before[1]) if before else 1):
                choices.append((int(after[1]), candidate.geturl()))
        for name in ('startrow','jobOffset','page','p'):
            before, after = query.get(name,'1' if name in ('page','p') else '0'), params.get(name,'')
            if before.isdigit() and after.isdigit() and int(after)>int(before):
                choices.append((int(after),candidate.geturl()))
    return min(choices)[1] if choices else None


def complete_json_feed(url, payload):
    """Only listing contracts with verified totals or an unpaged public array."""
    parts = urlsplit(url)
    if isinstance(payload, list):
        return parts.hostname in ('api.lever.co', 'api.gem.com')
    if not isinstance(payload, dict):
        return False
    if parts.hostname == 'jobs.autodesk.com' and parts.path == '/api/pcsx/search':
        data = payload.get('data')
        return not payload.get('error') and isinstance(data, dict) and isinstance(data.get('positions'), list) and isinstance(data.get('count'), int)
    if parts.hostname == 'www-api.ibm.com' and parts.path == '/search/api/v2':
        hits = payload.get('hits', {})
        return isinstance(hits.get('hits'), list) and hits.get('total', {}).get('relation') == 'eq' and not payload.get('timed_out') and not payload.get('_shards', {}).get('failed')
    if parts.hostname == 'jobs.grundfos.com' and parts.path == '/services/recruiting/v1/jobs':
        return isinstance(payload.get('jobSearchResult'), list) and isinstance(payload.get('totalJobs'), int)
    if parts.hostname == 'www.bain.com' and parts.path.endswith('/api/jobsearch/keyword/get'):
        return isinstance(payload.get('results'), list) and isinstance(payload.get('totalResults'), int)
    if parts.hostname == 'www.thoughtworks.com' and parts.path == '/rest/careersv2/jobs':
        return isinstance(payload.get('jobs'), list) and isinstance(payload.get('countriesLocationsMap'), dict)
    if parts.hostname == 'career.globant.com':
        return isinstance(payload.get('jobRequisition'), list) and isinstance(payload.get('totalPages'), int) and not payload.get('error')
    if parts.hostname == 'careers.makemytrip.com':
        return isinstance(payload.get('allJobs'), list)
    if parts.hostname == 'public.zwayam.com':
        page = payload.get('data')
        return payload.get('code') == 200 and isinstance(page, dict) and isinstance(page.get('data'), list) and isinstance(page.get('hasMoreData'), bool)
    if parts.hostname == 'jobs.api.mercedes-benz.com':
        page = payload.get('SearchResult')
        return isinstance(page, dict) and isinstance(page.get('SearchResultItems'), list) and isinstance(page.get('SearchResultCountAll'), int)
    if parts.hostname == 'kearney.recsolu.com':
        return isinstance(payload.get('more_requisitions'), bool) and isinstance(payload.get('count_on_page'), int) and isinstance(payload.get('html'), str)
    if (parts.hostname or '').endswith('greenhouse.io'):
        return isinstance(payload.get('jobs'), list)
    if '/wday/cxs/' in parts.path:
        return isinstance(payload.get('jobPostings'), list) and isinstance(payload.get('total'), int)
    if parts.hostname == 'api.smartrecruiters.com':
        return isinstance(payload.get('content'), list) and isinstance(payload.get('totalFound'), int)
    if 'recruitingCEJobRequisitions' in parts.path:
        return bool(payload.get('items')) and isinstance(payload['items'][0].get('requisitionList'), list) and isinstance(payload['items'][0].get('TotalJobsCount'), (int, float))
    if '/api/jobs' in parts.path:
        return isinstance(payload.get('jobs'), list) and isinstance(payload.get('totalCount'), (int, float))
    return False


def raw_feed_count(payload):
    if isinstance(payload, list):return len(payload)
    if not isinstance(payload, dict):return 0
    if isinstance(payload.get('data'), dict) and isinstance(payload['data'].get('positions'), list):
        return len(payload['data']['positions'])
    if isinstance(payload.get('hits'), dict):return len(payload['hits'].get('hits', []))
    if isinstance(payload.get('jobSearchResult'), list):return len(payload['jobSearchResult'])
    if isinstance(payload.get('results'), list):return len(payload['results'])
    if isinstance(payload.get('allJobs'), list):
        return sum(row.get('post_on_careers_page') == 1 and 'makemytrip' in str(row.get('group_company','')).lower() for row in payload['allJobs'])
    if isinstance(payload.get('SearchResult'), dict):return len(payload['SearchResult'].get('SearchResultItems', []))
    for key in ('jobs','jobPostings','content','jobRequisition'):
        if isinstance(payload.get(key), list):return len(payload[key])
    if isinstance(payload.get('data'), dict) and isinstance(payload['data'].get('data'), list):
        return len(payload['data']['data'])
    if isinstance(payload.get('items'), list):
        return sum(len(item.get('requisitionList', [])) for item in payload['items'] if isinstance(item, dict))
    return int(payload.get('count_on_page', 0))


def fetch_feed_pages(feed, limit=1000, budget=90, session=None, only_india=False):
    jobs, attempts = [], []
    deadline = time.monotonic() + budget
    current = deepcopy(feed)
    seen = set()
    pages = 0
    all_pages_valid = True
    while current and time.monotonic() < deadline and len(jobs) < limit and pages < 100:
        entry = None
        try:
            request = session.request if session else public_request
            request_options = {'headers':{**HEADERS, **current.get('headers', {})}}
            if current.get('encoding') == 'form':
                request_options['data'] = {key:json.dumps(value) if isinstance(value, (dict, list)) else value for key,value in current.get('payload', {}).items()}
            else:
                request_options['json'] = current.get('payload')
            if current.get('http_client')=='browser_tls' and not session:
                from curl_cffi import requests as browser_http
                def request(method, url, **options):
                    try:return browser_http.request(method, url, **options)
                    except browser_http.RequestsError as error:raise requests.RequestException(type(error).__name__) from error
                request_options['headers'].pop('User-Agent', None)
                request_options['impersonate'] = 'chrome'
            if request is public_request:
                request_options['career_deadline'] = deadline
            response = request(current.get("method", "GET"), current["url"], **request_options, timeout=(6, min(20, max(1, deadline - time.monotonic()))))
            entry = {"method": "public-html" if current.get('format')=='html' else "verified-public-api", "url": safe_url(current["url"]), "http_status": response.status_code}
            attempts.append(entry);pages += 1
            if response.status_code != 200:
                entry['status'] = 'rate_limited' if response.status_code==429 else 'http_error'
                break
            if current.get('format')=='rss':
                found = jobs_from_rss(response.content,response.url)
                following = None
                from xml.etree import ElementTree as ET
                raw_count = len(list(ET.fromstring(response.content).iter('item')))
                known_shape = len(found) == raw_count
            elif current.get('format')=='html':
                found = jobs_from_html(response.text,response.url)
                following_url = html_next_page(response.url,response.text)
                following = {**current,'url':following_url} if following_url else None
                # A rendered first page does not prove an entire board was read.
                known_shape = False
                raw_count = len(found)
                if not found:
                    from scripts.company_public_readers import confirmed_empty_india_page
                    entry['confirmed_empty_india'] = confirmed_empty_india_page(response.url, response.text)
            else:
                payload = response.json()
                found = jobs_from_html(payload.get('html',''),current['url']) if current.get('format')=='html_json' else records_from_json(payload, current["url"])
                raw_count = raw_feed_count(payload)
                following = next_page(current, payload, raw_count)
                known_shape = complete_json_feed(current['url'], payload) and len(found) == raw_count
            all_pages_valid = all_pages_valid and known_shape
            entry.update(returned_records=len(found),raw_records=raw_count,india_jobs=sum(confirmed_india_location(j.get('location')) for j in found),
                         complete_snapshot=bool(all_pages_valid and not following),status='ok' if found else 'empty_confirmed' if known_shape else 'parse_error')
            facets = (current.get('payload') or {}).get('appliedFacets', {})
            india_country = any(key.casefold().replace('_', '') in ('locationcountry', 'country')
                                and isinstance(values, list) and values == ['c4f78be1a8f14da0ab49ce1162348a5e']
                                for key, values in facets.items()) if isinstance(facets, dict) else False
            if known_shape and not found and '/wday/cxs/' in urlsplit(current['url']).path and india_country:
                entry.update(confirmed_empty_india=True, status='no_india_listings')
            if entry.get('confirmed_empty_india'):
                entry['status'] = 'no_india_listings'
            fresh = [job for job in found if job["apply_url"] not in seen]
            if not fresh:
                if found:entry.update(complete_snapshot=False,status='repeated_page')
                break
            seen.update(job["apply_url"] for job in fresh)
            jobs.extend(job for job in fresh if not only_india or confirmed_india_location(job.get('location')))
            if len(jobs) > limit:
                entry['complete_snapshot'] = False
            current = following
        except (requests.RequestException, ValueError, TypeError) as error:
            if entry is None:attempts.append({"method": "verified-public-api", "url": safe_url(current["url"]), "status":"network_error", "outcome": type(error).__name__})
            else:entry.update(status='parse_error' if not isinstance(error,requests.RequestException) else 'network_error',complete_snapshot=False)
            break
    ordered = sorted(unique_jobs(jobs), key=lambda job: confirmed_india_location(job.get("location")), reverse=True)
    return ordered[:limit], attempts


def browser_listing(name, url, limit=1000, search_text='India'):
    """Use a new, unauthenticated context; request further pages in that session."""
    from playwright.sync_api import sync_playwright
    jobs, feeds = [], []
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(headless=True)
        context = browser.new_context(service_workers="block")
        page = context.new_page()
        def observe(response):
            if response.request.resource_type not in ("xhr", "fetch") or response.status != 200:
                return
            if not re.search(r"job|career|posting|position|recruit|pcsx", urlsplit(response.url).netloc + urlsplit(response.url).path, re.I):
                return
            try:
                found = records_from_json(response.json(), response.url)
                jobs.extend(found)
                if found and response.request.method in ("GET", "POST"):
                    feed = {"url": response.url, "method": response.request.method}
                    if response.request.post_data:
                        feed["payload"] = response.request.post_data_json
                    feeds.append(feed)
            except Exception:
                pass
        context.on("response", observe)
        try:
            if name == "TCS":
                with page.expect_response(lambda r: "/api/en-IN/search/jobs" in r.url, timeout=25000):
                    page.goto(url, wait_until="domcontentloaded", timeout=30000)
            else:
                page.goto(url, wait_until="domcontentloaded", timeout=30000)
            if (urlsplit(url).hostname or '').endswith('myworkdayjobs.com'):
                search = page.locator('input[data-automation-id="keywordSearchInput"]')
                try:
                    search.wait_for(state='visible',timeout=10000)
                    jobs.clear()
                    feeds.clear()
                    search.fill(search_text)
                    search.press('Enter')
                except Exception:
                    pass
            page.wait_for_timeout(5000)
            if name == 'Bain & Company':
                # The site's own public listing API needs its anonymous browser
                # session. Keep that context for pagination; no login is used.
                jobs.clear()
                feed = {'url':'https://www.bain.com/en/api/jobsearch/keyword/get?start=0&results=100&filters=&searchValue=India'}
                deadline = time.monotonic() + 45
                while feed and time.monotonic() < deadline:
                    payload = page.evaluate("""async url => {
                        const r = await fetch(url, {signal: AbortSignal.timeout(15000)});
                        if (!r.ok) throw new Error('Public listing request failed');
                        return await r.json();
                    }""", feed['url'])
                    found = records_from_json(payload, feed['url'])
                    jobs.extend(found)
                    if sum(confirmed_india_location(job.get('location')) for job in unique_jobs(jobs)) >= limit:
                        break
                    feed = next_page(feed, payload, raw_feed_count(payload))
            jobs.extend(jobs_from_html(page.content(), page.url))
            # TCS rejects bare requests: its public API works in the career session.
            if name == "TCS":
                listings = [f for f in feeds if "/search/jobs" in f["url"]]
                feed = listings[0] if listings else None
                deadline = time.monotonic() + 60
                while feed and len(unique_jobs(jobs)) < limit and time.monotonic() < deadline:
                    response = context.request.post(feed["url"], data=feed.get("payload"), timeout=15000)
                    if response.status != 200:
                        break
                    payload = response.json()
                    found = records_from_json(payload, feed["url"])
                    if not found:
                        break
                    before = len(unique_jobs(jobs))
                    jobs.extend(found)
                    feed = next_page(feed, payload, len(found))
                    if len(unique_jobs(jobs)) == before and feed and feed.get("payload", {}).get("page", 1) != 2:
                        break
                for job in unique_jobs(jobs)[:int(os.environ.get("COMPANY_DETAIL_LIMIT", "3"))]:
                    identifier = job["apply_url"].rstrip("/").split("/")[-1].rstrip("J")
                    detail = context.request.get(f"https://ibegin.tcsapps.com/candidate/next/api/en-IN/job/desc/{identifier}", timeout=15000)
                    if detail.status == 200:
                        from scripts.company_job_details import details_from_record
                        job.update(details_from_record(detail.json().get("payload", {})))
                    else:
                        # Some edge deployments reject the APIRequestContext TLS
                        # client even with cookies. Navigate the public detail page
                        # and read the response made by the actual browser.
                        try:
                            with page.expect_response(lambda r: f"/job/desc/{identifier}" in r.url, timeout=15000) as pending:
                                page.goto(job["apply_url"], wait_until="domcontentloaded", timeout=25000)
                            payload = pending.value.json().get("payload", {})
                            from scripts.company_job_details import details_from_record
                            job.update(details_from_record(payload))
                        except Exception:
                            pass
        finally:
            context.close()
            browser.close()
    return sorted(unique_jobs(jobs), key=lambda job: confirmed_india_location(job.get("location")), reverse=True)[:limit]


def scrape_verified_company(name, limit=1000, allow_browser=True, include_details=True, budget=180, with_evidence=False):
    deadline = time.monotonic()+budget
    config = configuration(name)
    board = next((row for row in board_registry() if row['company'].casefold()==ALIASES.get(name.casefold(),name).casefold()),None)
    if not config and board:
        config = {'company':board['company'],'career_url':board['career_url'],'feeds':[]}
    if not config:
        return {'jobs':[],'status':'invalid_configuration','attempts':[],'complete_snapshot':False,'returned_records':0,'http_status':None} if with_evidence else []
    sample_limit = int(os.environ.get("COMPANY_SAMPLE_LIMIT", limit))
    limit = max(1, min(limit, sample_limit))
    jobs = []
    attempts = []
    def finish(rows):
        if not with_evidence:return rows
        complete = [item for item in attempts if item.get('complete_snapshot')]
        failures = [item for item in attempts if item.get('status') in ('http_error','rate_limited','network_error','parse_error')]
        status = 'ok' if rows else 'no_india_listings' if any(item.get('confirmed_empty_india') for item in attempts) else 'no_india_listings' if complete and any(item.get('returned_records',0)>0 for item in complete) else 'empty_confirmed' if complete else failures[-1]['status'] if failures else 'no_usable_sample'
        complete_result = bool(attempts and attempts[-1].get('complete_snapshot') and len(rows) == len(jobs)) if rows else bool(complete)
        proof = next((item for item in reversed(attempts) if item.get('http_status') == 200),{}) if rows else complete[-1] if complete else failures[-1] if failures else next((item for item in reversed(attempts) if item.get('http_status')), {})
        return {'jobs':rows,'status':status,'attempts':attempts,'complete_snapshot':complete_result,
                'returned_records':max(len(rows),sum(item.get('returned_records',0) for item in attempts)),
                'http_status':proof.get('http_status')}
    # All collection engines share the verified board adapters. A foreign-only
    # result must not suppress another India reader, nor be saved as India.
    if board and board.get('ats') != 'verified':
        from scripts.company_boards import scrape_board
        result = scrape_board(board,max_pages=max(2,min(60,(limit+19)//20)),budget=min(60,max(1,deadline-time.monotonic())),browser=False)
        jobs.extend(result.jobs)
        attempts.append({'method':board.get('ats','board'),'url':safe_url(board.get('endpoint',board.get('career_url',''))),'http_status':getattr(result,'http_status',None),
                         'status':getattr(result,'status','ok' if result.jobs else 'no_usable_sample'),'returned_records':getattr(result,'returned',len(result.jobs)),'india_jobs':len(result.jobs),'complete_snapshot':getattr(result,'complete',False)})
    for feed in config.get("feeds", []):
        if jobs or time.monotonic()>=deadline:
            break
        found, evidence = fetch_feed_pages(feed, limit=limit, budget=min(60,max(1,deadline-time.monotonic())),only_india=True)
        attempts.extend(evidence)
        jobs.extend(job for job in found if confirmed_india_location(job.get('location')))
    complete_check = any(item.get('complete_snapshot') or item.get('confirmed_empty_india') for item in attempts)
    if not jobs and not complete_check and config.get("career_url") and time.monotonic()<deadline:
        try:
            response = public_request("GET", config["career_url"], headers=HEADERS, timeout=(5,min(12,max(1,deadline-time.monotonic()))))
            attempts.append({'method':'career-page','url':safe_url(response.url),'http_status':response.status_code,
                             'status':'http_error' if response.status_code!=200 else 'no_usable_sample','complete_snapshot':False})
            if response.status_code == 200:
                jobs = [job for job in jobs_from_html(response.text, response.url) if confirmed_india_location(job.get('location'))]
        except requests.RequestException:
            pass
    browser_url = config["career_url"]
    workday = next((feed for feed in config.get("feeds", []) if "/wday/cxs/" in feed["url"]), None)
    if workday:
        parsed = urlsplit(workday["url"])
        site = parsed.path.strip("/").split("/")[3]
        browser_url = f"{parsed.scheme}://{parsed.netloc}/{site}"
    if not jobs and not complete_check and allow_browser and time.monotonic()<deadline and (config.get("browser_verified") or workday):
        try:
            search_text = ((workday.get('payload') or {}).get('searchText') or 'India') if workday else 'India'
            jobs = browser_listing(config["company"], browser_url, limit, search_text=search_text)
        except Exception as error:
            print(f"    Public career browser: {type(error).__name__}")
    # Never turn a fallback failure or HTTP 200 landing page into a job.
    for job in jobs:
        job.setdefault("company", name)
        job.setdefault("url", job["apply_url"])
        job.setdefault("source", "company_careers")
    jobs = [job for job in unique_jobs(jobs) if confirmed_india_location(job.get('location'))]
    return finish((enrich_jobs(jobs) if include_details else jobs)[:limit])
