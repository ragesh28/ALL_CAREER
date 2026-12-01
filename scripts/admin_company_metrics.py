"""Measured dashboard data. Missing observations stay unknown, never demo estimates."""
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
import json
import os
from pathlib import Path
import re
import subprocess

from scripts.company_ai import atomic_json
from scripts.company_identity import canonical_company, employer_key
from scripts.company_monitor import AI_SECRETS, company_registry, read, run_reports, timestamp, write_monitor
from scripts.job_retention import IST, india_today
from scripts.job_collection_metrics import collection_series

REPO = 'ragesh28/ALL_CAREER'
ROOT = Path(__file__).resolve().parents[1]
COMPANY_WORKFLOWS = {'big_company_scrape.yml','api_call_jobs.yml','api_call_jobs2.yml','big_company_scraper_2.yml'}


def command(args, default='', timeout=40):
    try:
        result = subprocess.run(args,capture_output=True,text=True,encoding='utf-8',errors='replace',timeout=timeout)
        return result.stdout if result.returncode == 0 else default
    except (OSError,subprocess.TimeoutExpired):
        return default


def gh_json(args, default):
    try:
        return json.loads(command(['gh',*args],default='null')) or default
    except (ValueError,TypeError):
        return default


def duration(seconds):
    seconds = max(0,int(seconds))
    return f'{seconds//3600}h {(seconds%3600)//60}m' if seconds>=3600 else f'{seconds//60}m {seconds%60}s' if seconds>=60 else f'{seconds}s'


def workflow_statuses(root=ROOT):
    definitions = gh_json(['workflow','list','--repo',REPO,'--all','--limit','100','--json','id,name,state,path'],[])
    now = datetime.now(timezone.utc)
    reports = {str(report.get('workflow_run_id')):report for report in run_reports(root)}
    retention = read(Path(root)/'data/web/retention_report.json',{})
    def latest(definition):
        rows = gh_json(['run','list','--repo',REPO,'--workflow',str(definition['id']),'--branch','main','--limit','4','--json','databaseId,status,conclusion,createdAt,updatedAt,event,url'],[])
        run = rows[0] if rows else {}
        filename = Path(definition.get('path','')).name
        start = timestamp(run.get('createdAt'))
        end = timestamp(run.get('updatedAt'))
        seconds = ((now if run.get('status')=='in_progress' else end or start)-start).total_seconds() if start else 0
        report = reports.get(str(run.get('databaseId')))
        metrics = {'newJobsStored':report.get('new_jobs'),'jobsDeleted':report.get('jobs_deleted'),
                   'walkinsStored':report.get('walkins'),'locations':report.get('locations',{})} if report else None
        if filename == 'publish_web_catalog.yml' and str(retention.get('workflow_run_id')) == str(run.get('databaseId')):
            metrics = {'newJobsStored':None,'jobsDeleted':retention.get('jobs_deleted'),
                       'activeJobs':retention.get('active_jobs'),'expiredExcluded':retention.get('expired_excluded')}
        return {'name':definition['name'],'workflowId':definition['id'],'workflowFile':filename,
                'status':run.get('status','not_run'),'conclusion':run.get('conclusion') or run.get('status','not_run'),'branch':'main',
                'isRunning':run.get('status')=='in_progress','duration':duration(seconds),'durationSeconds':int(seconds),
                'accumulatedDuration':duration(seconds),'accumulatedSeconds':int(seconds),
                'lastRunTime':run.get('createdAt'),'trigger':run.get('event'),'runId':run.get('databaseId'),
                'runUrl':run.get('url'),'runMetrics':metrics,'companyReport':report,
                'newJobsScraped':metrics.get('newJobsStored') if metrics else None,
                'jobsDeleted':metrics.get('jobsDeleted') if metrics else None}
    with ThreadPoolExecutor(max_workers=6) as pool:
        return list(pool.map(latest,[definition for definition in definitions if definition.get('state')=='active']))


def report_from_log(text, workflow, registry):
    """Extract only company labels/counts from masked logs; never retain raw logs."""
    known = {employer_key(row['company']):row['company'] for row in registry}
    companies = {}
    current = None
    for line in text.splitlines():
        header = re.search(r'\[\s*\d+/\d+\]\s+(.+?)(?:\s+\([^\n]*\))?\s*$',line)
        if header:
            name = canonical_company(header[1].strip())
            current = known.get(employer_key(name))
            if current:
                companies.setdefault(current,{'company':current,'status':'not_reported','complete_snapshot':False})
        summary = re.search(r'\[([^\]]+)\] Summary: Scraped (\d+) jobs',line)
        final = re.search(r'\d+\.\s+([^:]+):\s*(\d+) Scraped',line)
        if summary or final:
            match = summary or final
            name = known.get(employer_key(canonical_company(match[1].strip())))
            if name:
                count = int(match[2])
                companies[name] = {**companies.get(name,{}),'company':name,'returned_records':count,
                                   'status':'ok' if count else 'no_usable_sample','complete_snapshot':False}
        elif current:
            row = companies[current]
            if 'BLOCKED' in line or 'Max retries' in line:
                row['status'] = 'blocked'
            collected = re.search(r'SUCCESS: Scraped (\d+) jobs',line)
            if collected:
                row.update(returned_records=int(collected[1]),status='ok')
            elif 'FAILED (No jobs found or error)' in line:
                row['status'] = 'no_usable_sample'
    return {'workflow_run_id':str(workflow['runId']),'workflow_file':workflow['workflowFile'],
            'started_at':workflow.get('lastRunTime'),'updated_at':workflow.get('lastRunTime'),
            'status':'completed','evidence':'masked_workflow_log','companies':list(companies.values())}


def legacy_observations(workflows, root=ROOT):
    registry = company_registry(root)
    observed = []
    for workflow in workflows:
        if workflow['workflowFile'] not in COMPANY_WORKFLOWS or workflow.get('companyReport') or not workflow.get('runId') or workflow.get('status')!='completed':
            continue
        log = command(['gh','run','view',str(workflow['runId']),'--repo',REPO,'--log'],timeout=45)
        report = report_from_log(log[:12_000_000],workflow,registry)
        if report['companies']:
            observed.append(report)
    return observed


def measured_days(reports, days=7):
    today = india_today()
    daily = defaultdict(int)
    for report in reports:
        date = timestamp(report.get('started_at'))
        value = report.get('new_jobs')
        if date and report.get('publication_verified') and isinstance(value,int) and not isinstance(value,bool) and 0 <= (today-date.astimezone(IST).date()).days < days:
            daily[date.astimezone(IST).date()] += value
    return [{'day':day.isoformat(),'dayShort':day.strftime('%a'),'count':count,'newAdded':count} for day,count in sorted(daily.items())]


def api_credits(monitor):
    items = []
    for profile in monitor['ai']['profiles']:
        provider = profile['provider']
        status = profile.get('status','not_checked')
        job_calls = profile.get('extraction_calls',profile.get('calls',0)-profile.get('probe_calls',0))
        items.append({'name':f'{provider.title()} profile {profile.get("slot",1)}','provider':provider,
                      'secretKey':AI_SECRETS.get(provider,''),'category':'Job metadata AI',
                      'slots':f'Profile {profile.get("slot",1)} · {job_calls} job calls · {profile.get("probe_calls",0)} health calls',
                      'creditsRemaining':status.replace('_',' '),'creditsPct':None,
                      'status':'HEALTHY' if status=='working' else 'UNKNOWN' if status=='not_checked' else 'WARNING',
                      'updatedAt':profile.get('checked_at') or monitor['ai'].get('updated_at'),
                      'canCheck':True,'checkWorkflow':'check_company_ai.yml'})
    for profile in monitor['proxy_profiles']:
        remaining = profile.get('remaining') if profile.get('quota_measured') else None
        limit = profile.get('limit')
        items.append({'name':profile['label'],'provider':profile['provider'],'secretKey':profile.get('secret_name',''),
                      'category':'Proxy/provider','slots':'1 configured profile',
                      'creditsRemaining':f'{remaining:,} reported credits remaining' if remaining is not None else profile['status'].replace('_',' ')+' · balance not reported',
                      'creditsPct':round(100*remaining/limit,1) if remaining is not None and isinstance(limit,(int,float)) and limit>0 else None,
                      'status':'HEALTHY' if profile['status']=='working' else 'WARNING',
                      'updatedAt':monitor.get('proxy_checked_at'),'canCheck':True,'checkWorkflow':'check_api_credits.yml'})
    return items


def build_metrics(root=ROOT, workflows=None, extra_reports=None):
    root = Path(root)
    workflows = workflow_statuses(root) if workflows is None else workflows
    extra_reports = legacy_observations(workflows,root) if extra_reports is None else extra_reports
    monitor = write_monitor(root,extra_reports,workflows)
    reports = run_reports(root)
    history = measured_days(reports)
    counts = read(root/'data/web/summary.json',{}) or read(root/'data/index/sidebar_counts.json',{})
    sources = counts.get('sources') or counts.get('source_counts') or {}
    sources = {name:value for name,value in sources.items() if isinstance(value,int)} if isinstance(sources,dict) else {}
    total = counts.get('total_jobs',counts.get('total'))
    all_history = read(root/'data/web/collection_history.json',{})
    collections = {
        'all_jobs':collection_series(all_history.get('days',[]),india_today(),total,
            all_history.get('scope','Publication identity tracking has not run yet.'),all_history.get('updated_at')),
        'big_company_jobs':collection_series(history,india_today(),monitor['counts']['saved_jobs'],
            'Verified new jobs saved by company collection workflows. Repeat jobs and metadata-only recovery are excluded.',
            max((r.get('updated_at','') for r in reports if r.get('publication_verified')),default=None))}
    now = datetime.now(timezone.utc)
    today_rows = [report for report in reports if report.get('publication_verified') and (timestamp(report.get('started_at')) or datetime.min.replace(tzinfo=timezone.utc)).astimezone(IST).date()==india_today()]
    known_new = [report['new_jobs'] for report in today_rows if isinstance(report.get('new_jobs'),int)]
    known_deleted = [report['jobs_deleted'] for report in today_rows if isinstance(report.get('jobs_deleted'),int)]
    average = round(sum(row['count'] for row in history)/len(history)) if history else None
    peak = max(history,key=lambda row:row['count']) if history else {}
    denominator = sum(sources.values())
    distribution = [{'id':name,'name':name.replace('_',' ').title(),'total':value,'todayAdded':None,'yesterdayAdded':None,
                     'sharePct':round(100*value/denominator,1) if denominator else None,'status':'Published catalog count','badge':'Catalog snapshot'} for name,value in sorted(sources.items(),key=lambda item:-item[1])]
    return {'generatedAt':now.isoformat(),'systemStatus':'DEGRADED' if any(w.get('conclusion')=='failure' for w in workflows) else 'HEALTHY' if workflows else 'UNKNOWN',
            'activeScrapersRunning':sum(w['isRunning'] for w in workflows),'totalWorkflows':len(workflows),
            'targetDailyBenchmark':average,'isBelowTarget':None,
            'sevenDayRollingAverage':{'currentAvg':average,'previousAvg':None,'deltaPct':None,
                                     'totalScraped7d':sum(row['count'] for row in history) if history else None,
                                     'peakDay':peak.get('day'),'peakCount':peak.get('count'),'observedDays':len(history),
                                     'scope':'Measured company publishing reports; missing days are not treated as zero.'},
            'jobMetrics':{'totalJobs':total if isinstance(total,int) else None,
                          'todayScraped':sum(known_new) if known_new else None,'newJobsAdded':sum(known_new) if known_new else None,
                          'yesterdayScraped':None,'jobsDeleted':sum(known_deleted) if known_deleted else None,
                          'sources':sources,'locations':counts.get('locations',{}),'roleCategories':{},
                          'coverage':'Only workflows with published numeric run reports contribute to daily counts.'},
            'visitorMetrics':{'measured':False,'todayVisitors':None,'yesterdayVisitors':None,'totalPageviews':None},
            'apiCredits':api_credits(monitor),'sourceDistribution':distribution,'workflows':workflows,'historicalScrapes':history,
            'jobCollections':collections,
            'companyMonitor':{'companies':monitor['counts']['companies'],'source_issues':monitor['counts']['source_issues'],
                              'provider_issues':monitor['counts']['provider_issues']}}


def main():
    data = build_metrics()
    for relative in ('data/admin_metrics.json','data/string_theory_metrics.json'):
        atomic_json(ROOT/relative,data)
    print(f'Measured {len(data["workflows"])} workflow states and {len(data["apiCredits"])} configured provider profiles.')


if __name__ == '__main__':
    main()
