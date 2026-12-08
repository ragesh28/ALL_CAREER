"""Build public company operations evidence without credentials or job descriptions."""
import ast
from collections import Counter
from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
import re
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

from scripts.company_ai import atomic_json, load_json
from scripts.company_identity import canonical_company, employer_key
from scripts.company_job_store import identity, posted_day, india_today

WORKFLOWS = {'indeed':'big_company_scrape.yml','direct':'api_call_jobs.yml',
             'md':'api_call_jobs2.yml','boards':'big_company_scraper_2.yml'}
AI_SECRETS = {'cloudflare':'CLOUDFLARE_WORKERS_AI_ACCOUNTS','gemini':'GEMINI_API_KEYS',
              'groq':'GROQ_API_KEYS','mistral':'MISTRAL_API_KEYS','openrouter':'OPENROUTER_API_KEYS'}


def read(path, default):
    try:
        return load_json(path, default)
    except (OSError, ValueError, TypeError):
        return default


def public_url(value):
    try:
        parts = urlsplit(str(value or '').strip())
        if parts.scheme not in ('http','https') or not parts.hostname or parts.username or parts.password:
            return ''
        query = [(k,v) for k,v in parse_qsl(parts.query) if not re.search('token|key|secret|auth|password',k,re.I)]
        return urlunsplit((parts.scheme,parts.netloc,parts.path,urlencode(query),''))
    except ValueError:
        return ''


def company_registry(root):
    root = Path(root)
    rows = {}
    def add(name, url='', engine='recovery', method='', board_id=''):
        name = canonical_company(name)
        if not name:
            return
        key = employer_key(name)
        row = rows.setdefault(key,{'company':name,'career_url':'','sources':[],'workflows':[],'configured':False})
        if engine != 'catalog':
            row['configured'] = True
        if public_url(url) and not row['career_url']:
            row['career_url'] = public_url(url)
        source = {'engine':engine,'method':method or engine,'board_id':board_id}
        if source not in row['sources']:
            row['sources'].append(source)
        workflow = WORKFLOWS.get(engine)
        if workflow and workflow not in row['workflows']:
            row['workflows'].append(workflow)
    for path, engine in [('scripts/company_sources.json','recovery'),('scripts/company_scraper2_sources.json','boards'),('workday_scraper/companies_links.json','direct')]:
        for row in read(root/path,[]):
            add(row.get('company'), row.get('career_url') or next(iter(row.get('urls') or []),''), engine,
                row.get('ats') or ('Public API/browser recovery' if engine=='recovery' else ''),row.get('board_id',''))
    path = root/'step3_big_company_scrape.py'
    if path.exists():
        for node in ast.parse(path.read_text(encoding='utf-8')).body:
            if isinstance(node,ast.Assign) and any(isinstance(target,ast.Name) and target.id=='TOP_COMPANIES' for target in node.targets):
                try:
                    for name in ast.literal_eval(node.value):
                        add(name,engine='indeed',method='Indeed search / official recovery')
                except (ValueError, TypeError):
                    pass
    path = root/'job_api_calls.md'
    if path.exists():
        for block in re.split(r'\n## ',path.read_text(encoding='utf-8')):
            header = re.match(r'\d+\.\s+(.+?)(?:\s*\(|$)',block)
            if header:
                endpoint = re.search(r'`(?:GET |POST )?(https?://[^`\s]+)',block)
                add(header[1],endpoint[1] if endpoint else '', 'md','Configured API/browser board')
    # Distinct subsidiaries in saved listings must not disappear or be folded into
    # a different parent company merely because their current config uses that parent.
    for name in sorted({canonical_company(job.get('company')) for job in read(root/'workday_scraper/big_company_jobs.json',[]) if isinstance(job,dict)}):
        if employer_key(name) not in rows:
            add(name,engine='catalog',method='Saved employer; no separate current source configuration')
    return sorted(rows.values(),key=lambda row:row['company'].casefold())


def classify_source(row):
    status = str(row.get('status') or row.get('outcome') or 'not_checked').lower()
    note = str(row.get('note') or row.get('reason') or '').lower()
    provider = row.get('error_scope') == 'provider' or status.startswith(('proxy_','provider_'))
    provider |= status in ('run_request_budget_spent','no_healthy_configured_provider')
    provider |= bool(re.search(r'(?:hasdata|scraperapi|scrapingant|oxylabs|webshare).*(?:quota|credits|authentication|exhausted|unavailable)',note))
    if provider:
        return 'provider_issue','Collection is waiting for a proxy/provider.'
    if status in ('ok','browser_ok','working','success','collected') or status=='partial' and row.get('india_jobs',0)>0:
        if not isinstance(row.get('india_jobs',row.get('returned_records')), (int, float)) or row.get('india_jobs',row.get('returned_records',0)) <= 0:
            return 'needs_review','The reader reported success without usable job records.'
        return 'working','The reader returned India jobs; collection is partial.' if status=='partial' else 'The reader returned jobs.'
    if status == 'no_india_listings' and row.get('complete_snapshot'):
        return 'no_india_listings','The complete public feed works, but advertises no India-tagged openings.'
    if status == 'no_india_listings' and any(
            isinstance(attempt, dict) and attempt.get('confirmed_empty_india') is True
            and attempt.get('method') == 'public-html' and attempt.get('http_status') == 200
            and attempt.get('status') == 'no_india_listings'
            for attempt in (row.get('attempts') or [])):
        return 'no_india_listings','The verified India-filtered career page explicitly reports no current openings.'
    if status in ('empty_confirmed','no_openings'):
        if row.get('complete_snapshot'):
            return 'no_openings','A complete collection confirmed no current openings.'
        return 'needs_review','An empty sample does not confirm that the whole board has no openings.'
    if status in ('blocked','rate_limited','http_error','endpoint_error','invalid_configuration') or row.get('http_status') in (401,403,404,410,429,500,502,503):
        return 'source_error', {'blocked':'The source reported blocking.','rate_limited':'The source rate-limited collection.',
                'invalid_configuration':'The source configuration needs attention.'}.get(status,'The source request failed.')
    if status in ('not_checked','pending','unknown','not_reported'):
        return 'not_checked','No recent run result is available.'
    return 'needs_review', {'no_india_sample':'The reader did not confirm an India job.',
            'browser_failed':'The browser reader did not complete.', 'no_usable_sample':'No usable job was returned; this does not confirm an empty board.',
            'partial':'Only a partial collection was obtained.'}.get(status,'The collection needs review.')


def timestamp(value):
    try:
        return datetime.fromisoformat(str(value).replace('Z','+00:00')).astimezone(timezone.utc)
    except (ValueError, TypeError):
        return None


def run_reports(root):
    directory = Path(root)/'data/company_scraper2'
    reports = {}
    for path in [directory/'latest.json',*sorted((directory/'runs').glob('*.json'))]:
        value = read(path,{})
        if not isinstance(value,dict) or not value.get('workflow_run_id'):
            continue
        run = str(value['workflow_run_id'])
        if run not in reports or str(value.get('updated_at','')) > str(reports[run].get('updated_at','')):
            reports[run] = value
    return list(reports.values())


def ai_profiles(state):
    profiles = []
    keys = state.get('configured_keys')
    for key, stat in state.get('accounts',{}).items():
        configured = key in keys if isinstance(keys,list) else stat.get('configured',True)
        if not configured:
            continue
        profiles.append({k:stat[k] for k in ('provider','slot','status','calls','successes','extraction_calls','probe_calls','probe_successes',
                         'credential_status','credential_http_status','credential_checked_at','models','model','retry_at','checked_at',
                         'last_probe_at','input_tokens','output_tokens','token_usage_measured',
                         'catalog_status','catalog_checked_at','available_models','contract_checks') if k in stat})
    providers = []
    for provider in AI_SECRETS:
        rows = [row for row in profiles if row.get('provider')==provider]
        providers.append({'provider':provider,'secret_name':AI_SECRETS[provider],'configured':len(rows),
                          'retry_at':state.get('provider_pauses',{}).get(provider),
                          'used_for_jobs':sum(row.get('extraction_calls',row.get('calls',0)-row.get('probe_calls',0))>0 for row in rows),
                          'credential_verified':sum(row.get('credential_status')=='verified' for row in rows),
                          'working':sum(row.get('status')=='working' for row in rows),
                          'job_calls':sum(row.get('extraction_calls',row.get('calls',0)-row.get('probe_calls',0)) for row in rows),
                          'health_calls':sum(row.get('probe_calls',0) for row in rows)})
    return {'date':state.get('date'),'updated_at':state.get('updated_at'),'day_timezone':'UTC',
            'profiles':sorted(profiles,key=lambda r:(r['provider'],r.get('slot',0))), 'providers':providers,
            'configuration_errors':state.get('configuration_errors',[]),
            'quota_note':'Request counts are measured. Provider credit balances are shown only when reported by that provider.'}


def record_catalog_retention(root):
    root = Path(root)
    report = read(root/'data/web/retention_report.json',{})
    run_id = str(report.get('workflow_run_id',''))
    if not run_id.isdigit() or not timestamp(report.get('generated_at')):
        return
    fields = ('schema_version','generated_at','workflow_run_id','days','cutoff','active_jobs',
              'expired_excluded','jobs_deleted','identity_history_preserved','unchanged_snapshot','policy')
    directory = root/'data/company_scraper2/retention_runs'
    atomic_json(directory/(run_id+'.json'),{key:report[key] for key in fields if key in report})
    for path in directory.glob('*.json'):
        date = timestamp(read(path,{}).get('generated_at'))
        if date and (datetime.now(timezone.utc)-date).days>30:
            path.unlink()


def catalog_retention(root):
    root = Path(root)
    latest = read(root/'data/web/retention_report.json',{})
    paths = [*(root/'data/company_scraper2/retention_runs').glob('*.json'),*(root/'data/web/retention_runs').glob('*.json')]
    by_run = {str(report.get('workflow_run_id')):report for path in paths
              if isinstance((report:=read(path,{})),dict) and report.get('workflow_run_id')}
    if latest.get('workflow_run_id'):
        by_run[str(latest['workflow_run_id'])] = latest
    if not latest and by_run:
        latest = max(by_run.values(),key=lambda report:report.get('generated_at',''))
    from scripts.job_retention import IST
    measured = [report['jobs_deleted'] for report in by_run.values()
                if (date:=timestamp(report.get('generated_at'))) and date.astimezone(IST).date()==india_today()
                and isinstance(report.get('jobs_deleted'),int) and not isinstance(report['jobs_deleted'],bool)]
    return {**latest,'deleted_today':sum(measured) if measured else None,'measured_runs_today':len(measured),'day_timezone':'Asia/Kolkata'}


def build_monitor(root='.', extra_reports=(), workflows=()):
    from scripts.company_experience import recovery_summary
    root = Path(root)
    now = datetime.now(timezone.utc)
    companies = company_registry(root)
    registry = {employer_key(row['company']):row for row in companies}
    reports = run_reports(root) + list(extra_reports)
    workflow_by_run = {str(w.get('runId')):w.get('workflowFile') for w in workflows if w.get('runId')}
    results = {}
    failure_history = {}
    for report in sorted(reports,key=lambda r:r.get('updated_at') or r.get('started_at') or ''):
        run_id = str(report.get('workflow_run_id',''))
        workflow = workflow_by_run.get(run_id) or report.get('workflow_file') or ('big_company_scraper_2.yml' if not report.get('workflow') else '')
        if workflow=='recover_company_experience.yml':
            continue  # Metadata recovery is not evidence that listing collection works.
        for raw in report.get('companies',[]):
            if raw.get('status') == 'collection_paused':continue
            key = employer_key(canonical_company(raw.get('company')))
            if key not in registry:
                continue
            checked = raw.get('checked_at') or report.get('updated_at') or report.get('started_at')
            category, explanation = classify_source(raw)
            row = {k:raw[k] for k in ('status','http_status','india_jobs','returned_records','new_jobs','existing_jobs','old_jobs','descriptions_read','ai_enriched','known_ai_skipped','complete_snapshot','source','board_id','route_id') if k in raw}
            row.update(category=category,explanation=explanation,checked_at=checked,workflow=workflow,run_id=run_id,
                       stale=not timestamp(checked) or now-timestamp(checked)>timedelta(hours=72),
                       run_url=f'https://github.com/ragesh28/ALL_CAREER/actions/runs/{run_id}' if run_id.isdigit() else '')
            route = (key,workflow,str(raw.get('board_id') or raw.get('route_id') or ''))
            previous = results.get(route)
            if not previous or (timestamp(checked) or datetime.min.replace(tzinfo=timezone.utc)) >= (timestamp(previous.get('checked_at')) or datetime.min.replace(tzinfo=timezone.utc)):
                results[route] = row
            if category in ('source_error','needs_review') and timestamp(checked):
                failure_history.setdefault(key,[]).append(row)
    catalog = read(root/'workday_scraper/big_company_jobs.json',[])
    saved = Counter(canonical_company(row.get('company')) for row in catalog)
    overdue = 0
    description_rows = 0
    today = india_today()
    for row in catalog:
        dates = [value for value in (posted_day(row.get('first_seen') or row.get('fetched_at'),today),posted_day(row.get('date_posted') or row.get('posted'),today)) if value]
        overdue += bool(dates and (today-min(dates)).days>=30)
        description_rows += any(k.lower() in ('description','job_description','jobdescription','descriptionhtml') for k in row)
    for key,row in registry.items():
        checks = [check for (company,_,_),check in results.items() if company==key]
        fresh = [check for check in checks if not check['stale']]
        effective = fresh or []
        if any(check['category'] in ('working','no_openings','no_india_listings') for check in effective):
            selected = max((check for check in effective if check['category'] in ('working','no_openings','no_india_listings')),key=lambda c:c.get('checked_at') or '')
        elif effective:
            selected = max(effective,key=lambda c:c.get('checked_at') or '')
        else:
            selected = {'category':'not_checked','explanation':'No collection result in the last 72 hours.','checked_at':None,'status':'not_checked'}
        recovered = selected['category'] in ('working','no_openings','no_india_listings') and any(timestamp(item['checked_at']) < timestamp(selected.get('checked_at')) for item in failure_history.get(key,[]))
        row.update(selected,checks=checks,saved_jobs=saved[row['company']],recovered_at=selected.get('checked_at') if recovered else None)
    from scripts.company_issue_history import reconcile_issues
    from scripts.company_collection_policy import collection_paused
    policy = read(root/'scripts/company_collection_policy.json', {})
    issue_state = reconcile_issues(companies, read(root/'data/company_scraper2/source_issue_history.json', {}) or read(root/'data/company_scraper2/monitor.json', {}).get('issue_history', {}), policy.get('paused_companies', []), now)
    for row in companies:
        row['collection_paused'] = collection_paused(row['company'], root, row)
    history_entries = expired_ids = 0
    for path in (root/'data/company_job_history').glob('*.json'):
        entries = read(path,{}).get('entries',{})
        history_entries += len(entries)
        expired_ids += sum(bool(entry.get('expired')) for entry in entries.values())
    proxy = read(root/'data/company_scraper2/proxy_status.json',{})
    proxy_profiles = proxy.get('profiles',[])
    issues = [row for row in proxy_profiles if row.get('status') not in ('working','not_checked')]
    counts = dict(Counter(row['category'] for row in companies))
    failures = [{'company':row['company'],**check} for row in companies for check in row['checks']
                if not check['stale'] and check['category'] in ('source_error','needs_review')]
    working = {row['company'] for row in companies if row['category'] in ('working','no_openings','no_india_listings')}
    unresolved = {row['company'] for row in companies if row['category'] in ('source_error','needs_review')}
    source_failures = [check for check in failures if check['company'] in unresolved]
    alternate_failures = [check for check in failures if check['company'] in working]
    by_company = {row['company']:row for row in companies}
    for check in source_failures:
        row = by_company[check['company']]
        check.update({key:row[key] for key in ('first_failed_at','issue_day','tracking_baseline') if key in row})
    for row in companies:
        if row.get('first_failed_at') and row['company'] not in {check['company'] for check in source_failures}:
            source_failures.append({key:row.get(key) for key in ('company','category','status','explanation','checked_at','first_failed_at','issue_day','tracking_baseline','stale')})
    counts.update(companies=len(companies),configured_companies=sum(bool(row.get('configured')) for row in companies),
                  catalog_only_companies=sum(not row.get('configured') for row in companies),
                  saved_jobs=len(catalog),source_issues=sum(counts.get(category,0) for category in ('source_error','needs_review')),
                  provider_issues=len(issues),alternate_route_issues=len(alternate_failures),recovered_companies=sum(bool(row.get('recovered_at')) for row in companies))
    return {'schema_version':2,'generatedAt':now.isoformat(),'companies':companies,'counts':counts,'source_failures':source_failures,
            'alternate_route_failures':alternate_failures,'issue_history':issue_state,
            'ai':ai_profiles(read(root/'data/company_scraper2/ai_status.json',{})),
            'experience_recovery':recovery_summary(root,{identity(job) for job in catalog},{identity(job) for job in catalog if job.get('experience')}),
            'proxy_profiles':proxy_profiles,'proxy_checked_at':proxy.get('checked_at'),'provider_issues':issues,
            'retention_all_jobs':catalog_retention(root),
            'retention':{'days':30,'catalog_total':len(catalog),'overdue_listings':overdue,'retained_id_count':history_entries,
                         'expired_ids_retained':expired_ids,'description_rows':description_rows,
                         'policy':'Expired listings leave the public catalog; their IDs remain until complete absence checks and confirmed closure.'}}


def write_monitor(root='.', extra_reports=(), workflows=()):
    record_catalog_retention(root)
    value = build_monitor(root,extra_reports,workflows)
    atomic_json(Path(root)/'data/company_scraper2/source_issue_history.json',value['issue_history'])
    atomic_json(Path(root)/'data/company_scraper2/monitor.json',value)
    return value
