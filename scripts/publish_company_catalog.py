"""Publish generated JSON onto the latest main tree without overwriting concurrent data.

The source checkout is never reset. A temporary Git index starts from the
latest remote tree and receives only approved generated JSON changes.
"""
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile
from collections import Counter

from scripts.company_ai import atomic_json
from scripts.company_job_store import canonical_url, identity, posted_day, without_descriptions, india_today
from scripts.company_identity import accepted_company_job, canonical_company
from scripts.company_availability_rules import CLOSURES_PATH, ClosedJobs
from datetime import datetime, timezone

ALLOWED = ('data/company_job_history/', 'data/company_scraper2/', 'data/job_archives/', 'jobs_by_role/')
FILES = {'workday_scraper/big_company_jobs.json','data/big_company_jobs.json','scrape_progress.json',
         'scrape_checkpoint.json','seen_job_ids.json','scraped_jobs_output.json','role_index.json',
         'data/admin_metrics.json','data/string_theory_metrics.json'}
MISSING = object()


def git(repo, *args, check=True, env=None, input=None):
    return subprocess.run(['git','-C',str(repo),*args],check=check,capture_output=True,
                          timeout=120,env=env,input=input).stdout


def at(repo, revision, path):
    data = git(repo,'show',revision+':'+path,check=False)
    return json.loads(data) if data else MISSING


def read_snapshot(repo, revision, paths):
    if len(paths) < 16:
        return {path: at(repo,revision,path) for path in paths}
    # One Git process reads the selected blobs, including thousands of small
    # experience records. Consume one blob at a time to limit memory use.
    values = {}
    with tempfile.TemporaryFile() as queries, tempfile.TemporaryFile() as objects:
        queries.write(''.join(f'{revision}:{path}\n' for path in paths).encode())
        queries.seek(0)
        subprocess.run(['git','-C',str(repo),'cat-file','--batch'],stdin=queries,
                       stdout=objects,check=True,timeout=120)
        objects.seek(0)
        for path in paths:
            header = objects.readline().split()
            if header and header[-1] == b'missing':
                values[path] = MISSING
                continue
            if len(header) != 3 or header[1] != b'blob':
                raise RuntimeError(f'Unable to read generated JSON at {path}')
            values[path] = json.loads(objects.read(int(header[2])))
            if objects.read(1) != b'\n':
                raise RuntimeError(f'Incomplete Git object at {path}')
    return values


def publish_git(repo, parent, merged, remote, runner_temp):
    changes = {path: value for path,value in merged.items() if value != remote[path]}
    if not changes:
        print('Concurrent publication already contains these changes',flush=True)
        return True
    with tempfile.TemporaryDirectory(prefix='company-publish-',dir=runner_temp) as tmp:
        directory = Path(tmp).resolve()
        worktree = directory / 'files'
        worktree.mkdir()
        env = {**os.environ,'GIT_INDEX_FILE':str(directory/'index'),'GIT_WORK_TREE':str(worktree)}
        git(repo,'read-tree',parent,env=env)
        for path,value in changes.items():
            if value is not MISSING:
                atomic_json(worktree/path,value)
        paths = b'\0'.join(path.encode('utf-8') for path in changes) + b'\0'
        git(repo,'--literal-pathspecs','add','--sparse','-A','--pathspec-from-file=-',
            '--pathspec-file-nul',env=env,input=paths)
        tree = git(repo,'write-tree',env=env).decode().strip()
        commit = git(repo,'-c','user.name=github-actions[bot]','-c',
                     'user.email=github-actions[bot]@users.noreply.github.com','commit-tree',tree,
                     '-p',parent,'-m','chore(jobs): merge company catalog and checkpoints [skip ci]',
                     env=env).decode().strip()
    try:
        git(repo,'push','origin',f'{commit}:refs/heads/main')
    except subprocess.CalledProcessError as error:
        ref = git(repo,'ls-remote','origin','refs/heads/main').split()
        if ref and ref[0].decode() in (commit, parent):
            if ref[0].decode() == commit:
                return True
            details = (error.stderr or b'').decode(errors='replace')
            details = re.sub(r'(https?://)[^/\s@]+@',r'\1[redacted]@',details)
            raise RuntimeError(f'Git rejected company publication: {details.strip()[-1000:]}') from None
        print('Main advanced during push. Retrying publication with the newer data.',flush=True)
        return False
    return True


def merge_rows(base, ours, theirs):
    result = dict(theirs)
    for key,value in ours.items():
        # A backfill holds the whole catalog in memory. Its untouched fields
        # must not overwrite metadata another collector repaired meanwhile.
        if value not in ('',None) and (key not in base or value!=base[key] or key not in theirs):
            result[key]=value
    for key in ('first_seen','fetched_at','date_posted'):
        values=[r.get(key) for r in (base,ours,theirs) if r.get(key)]
        if values:result[key]=min(values)
    if ours.get('last_seen') or theirs.get('last_seen'):
        result['last_seen']=max(ours.get('last_seen',''),theirs.get('last_seen',''))
    if 'expired' in ours or 'expired' in theirs:result['expired']=bool(ours.get('expired') or theirs.get('expired'))
    if 'missing_scans' in ours or 'missing_scans' in theirs:result['missing_scans']=max(ours.get('missing_scans',0),theirs.get('missing_scans',0))
    return without_descriptions(result)


def merge_job_lists(base, ours, theirs):
    result={identity(j):j for j in theirs if isinstance(j,dict) and identity(j)}
    base_by_key={identity(j):j for j in base if isinstance(j,dict) and identity(j)}
    ours_keys={identity(j) for j in ours if isinstance(j,dict) and identity(j)}
    # Respect retention deletions only if the concurrent record wasn't updated.
    for key,old in base_by_key.items():
        if key not in ours_keys and result.get(key)==old:result.pop(key,None)
    by_url={canonical_url(j.get('apply_url') or j.get('url') or ''):k for k,j in result.items()}
    for row in ours:
        if not isinstance(row,dict):continue
        key=identity(row)
        if not key:continue
        link=canonical_url(row.get('apply_url') or row.get('url') or '')
        alias=by_url.get(link)
        if alias and alias!=key:
            other=result[alias]
            if not row.get('job_id') or not other.get('job_id') or row.get('job_id')==other.get('job_id'):
                row=merge_rows({},row,other);result.pop(alias);key=identity(row)
        result[key]=merge_rows(base_by_key.get(key,{}),row,result.get(key,{}))
        by_url[link]=key
    return list(result.values())


def merge_json(base, ours, theirs, path=''):
    if ours is MISSING:
        return MISSING if theirs==base else theirs
    if theirs is MISSING or theirs==base:return without_descriptions(ours)
    if ours==base:return without_descriptions(theirs)
    if path == 'data/company_scraper2/availability/latest.json' and isinstance(ours, dict) and isinstance(theirs, dict):
        # Counts and the run ID describe one scan, including a recheck of only a few links.
        return without_descriptions(max((ours, theirs), key=lambda report: report.get('updated_at') or ''))
    if path.startswith('data/company_scraper2/experience/') and path.endswith('.json') and isinstance(ours,dict) and isinstance(theirs,dict):
        # A slower runner's pending/failure state cannot erase a verified result.
        success = [row for row in (ours,theirs) if row.get('status') in ('mentioned','not_mentioned')]
        result = dict(max(success or (ours,theirs),key=lambda row:row.get('updated_at','')))
        for counter in ('description_attempts','description_failures','ai_attempts'):
            result[counter]=max(ours.get(counter,0),theirs.get(counter,0))
        return without_descriptions(result)
    if isinstance(ours,dict) and isinstance(theirs,dict) and (path in ('data/admin_metrics.json','data/string_theory_metrics.json','data/company_scraper2/monitor.json') or path.endswith('/proxy_status.json')):
        field = 'checked_at' if path.endswith('/proxy_status.json') else 'generatedAt'
        return without_descriptions(max((ours,theirs),key=lambda value:value.get(field,'')))
    if isinstance(ours,list) and isinstance(theirs,list):
        if any(isinstance(j,dict) and (j.get('apply_url') or j.get('url')) for j in ours+theirs):
            return merge_job_lists(base if isinstance(base,list) else [],ours,theirs)
        unique={json.dumps(x,sort_keys=True):x for x in theirs+ours}
        return list(unique.values())
    if isinstance(ours,dict) and isinstance(theirs,dict):
        base=base if isinstance(base,dict) else {}
        if 'first_seen' in ours and 'last_seen' in ours:return merge_rows(base,ours,theirs)
        if path.endswith('ai_status.json') or '/ai_daily/' in path:
            if ours.get('date','') < theirs.get('date',''):return theirs
            if ours.get('date') != theirs.get('date'):return ours
            if base.get('date') != ours.get('date'):
                base = {}
            merged={**theirs,**ours,'accounts':{},'provider_pauses':{}}
            for key in set(ours.get('accounts',{}))|set(theirs.get('accounts',{})):
                a=ours.get('accounts',{}).get(key,{});b=theirs.get('accounts',{}).get(key,{});previous=base.get('accounts',{}).get(key,{})
                current=dict(max((a,b),key=lambda r:r.get('checked_at','')))
                for metric in ('calls','successes','extraction_calls','probe_calls','probe_successes','input_tokens','output_tokens'):
                    if metric in a or metric in b:
                        current[metric]=b.get(metric,0)+max(0,a.get(metric,0)-previous.get(metric,0))
                merged['accounts'][key]=current
            for provider in set(ours.get('provider_pauses',{}))|set(theirs.get('provider_pauses',{})):
                merged['provider_pauses'][provider]=max(ours.get('provider_pauses',{}).get(provider,''),theirs.get('provider_pauses',{}).get(provider,''))
            return merged
        merged={}
        for key in set(base)|set(ours)|set(theirs):
            value=merge_json(base.get(key,MISSING),ours.get(key,MISSING),theirs.get(key,MISSING),path+'/'+key)
            if value is not MISSING:merged[key]=value
        return merged
    return without_descriptions(ours)


def publish(repo='.', runner_temp=None, api_client=None):
    if os.environ.get('GITHUB_ACTIONS')!='true':
        raise RuntimeError('Publishing runs only inside a GitHub Actions checkout')
    repo=Path(repo).resolve()
    print('Collecting staged generated JSON paths',flush=True)
    paths=git(repo,'diff','--cached','--no-renames','--name-only','-z').decode().split('\0')
    paths=[p for p in paths if p]
    if not paths:
        print('No generated data changes to publish');return
    if any(not p.endswith('.json') or not (p in FILES or p.startswith(ALLOWED)) for p in paths):
        raise RuntimeError('Only approved generated JSON may be published')
    staged = set(paths)
    # Read current closure receipts even for a collector which started before
    # the checker. A sparse checkout must not delete this read-only merge input.
    if CLOSURES_PATH not in paths:
        paths.append(CLOSURES_PATH)
    from scripts.company_github_publication import GitHubPublication, PublicationBudgetExceeded
    if api_client is None and len(staged) <= 500 and os.environ.get('COMPANY_PUBLISH_GITHUB_API')=='1':
        api_client=GitHubPublication.from_environment(max_seconds=240)
    print(f'Reading baseline for {len(paths)} generated JSON paths',flush=True)
    base=read_snapshot(repo,'HEAD',paths)
    ours={p:(json.loads((repo/p).read_text(encoding='utf-8')) if (repo/p).exists() else MISSING) if p in staged else base[p] for p in paths}
    baseline_hashes={}
    if api_client:
        for row in git(repo,'ls-tree','-r','HEAD','--',*paths).decode().splitlines():
            metadata,path=row.split('\t',1)
            baseline_hashes[path]=metadata.split()[2]
    attempt = 0
    latest_git = git(repo,'rev-parse','HEAD').decode().strip() if api_client is None else None
    remote_git = dict(base)
    while attempt < (3 if api_client else 8):
        attempt += 1
        print(f'Reading current main for generated-data publication (attempt {attempt})',flush=True)
        if api_client:
            try:
                latest,tree,remote=api_client.snapshot(paths,base,baseline_hashes,MISSING)
            except PublicationBudgetExceeded as error:
                print(f'{error}. Saving through a regular Git push.', flush=True)
                api_client = None
                attempt = 0
                continue
        else:
            git(repo,'fetch','--depth=1','origin','refs/heads/main')
            latest=git(repo,'rev-parse','FETCH_HEAD').decode().strip()
            if latest_git is None:
                remote_git=read_snapshot(repo,latest,paths)
            elif latest_git != latest:
                changed=set(git(repo,'diff','--no-renames','--name-only','-z',latest_git,latest).decode().split('\0'))
                remote_git.update(read_snapshot(repo,latest,[path for path in paths if path in changed]))
            latest_git=latest
            remote=remote_git
        merged={p:merge_json(base[p],ours[p],remote[p],p) for p in paths}
        manifest = merged.get(CLOSURES_PATH)
        closed = ClosedJobs(manifest if isinstance(manifest, dict) else {})
        for p in ('data/big_company_jobs.json','workday_scraper/big_company_jobs.json'):
            rows=merged.get(p)
            if isinstance(rows,list):
                today=india_today()
                def recent(row):
                    published=posted_day(row.get('date_posted') or row.get('posted'),today)
                    first=posted_day(row.get('first_seen') or row.get('fetched_at'),today)
                    return (today-min(published or today,first or today)).days < 30
                merged[p]=sorted([{**j,'company':canonical_company(j.get('company',''))} for j in rows
                                  if recent(j) and accepted_company_job(j) and not closed.contains(j)],
                                 key=lambda j:j.get('first_seen') or j.get('fetched_at') or '',reverse=True)
        for path, value in merged.items():
            if path.startswith('data/company_job_history/') and isinstance(value, dict):
                value['entries'] = {key: entry for key, entry in value.get('entries', {}).items()
                                    if not closed.contains({'company': value.get('company', ''), **entry})}
        legacy = merged.get('seen_job_ids.json')
        if isinstance(legacy, dict):
            for company, values in legacy.items():
                if isinstance(values, list):
                    legacy[company] = [value for value in values if not closed.contains({'company': company,
                        'url': str(value) if str(value).startswith(('http://', 'https://')) else '',
                        'job_id': '' if str(value).startswith(('http://', 'https://')) else str(value)})]
        catalog='workday_scraper/big_company_jobs.json'
        if isinstance(ours.get(catalog),list):
            def index(snapshot):
                keys=set();urls={}
                for row in snapshot if isinstance(snapshot,list) else []:
                    keys.add(identity(row));urls.setdefault(canonical_url(row.get('apply_url','')),[]).append(row)
                return keys,urls
            base_index,remote_index,merged_index=map(index,(base.get(catalog),remote.get(catalog),merged.get(catalog)))
            def known(row, snapshot):
                keys,urls=snapshot
                return identity(row) in keys or any(not row.get('job_id') or not other.get('job_id') or row.get('job_id')==other.get('job_id') for other in urls.get(canonical_url(row.get('apply_url','')),[]))
            actual_new=[j for j in ours[catalog] if not known(j,base_index) and not known(j,remote_index) and known(j,merged_index)]
            actual_deleted=[j for j in remote.get(catalog,[]) if not known(j,merged_index)] if isinstance(remote.get(catalog),list) else []
            by_company=Counter(j.get('company') for j in actual_new)
            for path,report in merged.items():
                if path.startswith('data/company_scraper2/') and isinstance(report,dict) and str(report.get('workflow_run_id',''))==os.environ.get('GITHUB_RUN_ID',''):
                    if report.get('evidence') == 'live_public_collection_check':
                        report.update(publication_verified=False, report_published=True)
                        continue  # Health probes do not publish jobs or measure daily growth.
                    report.update(new_jobs=len(actual_new),jobs_deleted=len(actual_deleted),locations=dict(Counter(j.get('location','Unknown') for j in actual_new)),catalog_total=len(merged[catalog]),walkins=sum(bool(j.get('is_walkin')) for j in actual_new),publication_verified=True)
                    for entry in report.get('companies',[]):
                        own=[j for j in actual_new if j.get('company')==entry.get('company')]
                        entry.update(new_jobs=by_company[entry.get('company')],locations=dict(Counter(j.get('location','Unknown') for j in own)))
        if api_client:
            try:
                committed = api_client.commit(latest,tree,merged,remote,MISSING)
            except PublicationBudgetExceeded as error:
                print(f'{error}. Saving through a regular Git push.', flush=True)
                api_client = None
                attempt = 0
                continue
            if committed:
                for p,value in merged.items():
                    if p.startswith('data/company_scraper2/') and value is not MISSING:atomic_json(repo/p,value)
                print('Published company JSON through GitHub API without repacking repository history',flush=True)
                return
            continue
        if publish_git(repo,latest,merged,remote,runner_temp or os.environ.get('RUNNER_TEMP')):
            for p,value in merged.items():
                if p.startswith('data/company_scraper2/') and value is not MISSING:atomic_json(repo/p,value)
            print('Published company data onto latest main without resetting the source checkout')
            return
    raise RuntimeError('Company publication retries exhausted while main was changing')


if __name__=='__main__':publish()
