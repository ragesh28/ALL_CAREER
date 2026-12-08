"""Bounded, read-only live collection checks, with no AI or job publication."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
import os
from pathlib import Path
import re
import time

from scripts.company_ai import atomic_json
from scripts.company_monitor import company_registry
from scripts.company_sources import scrape_verified_company


def check(companies, root='.', browser=False):
    started=datetime.now(timezone.utc).isoformat()
    def one(name):
        before=time.monotonic()
        try:
            result=scrape_verified_company(name,50,allow_browser=browser,include_details=False,budget=45,with_evidence=True)
            jobs=result['jobs']
            row={'company':name,'status':result['status'],'india_jobs':len(jobs),
                 'returned_records':result['returned_records'],'complete_snapshot':result['complete_snapshot'],
                 'http_status':result['http_status'],'attempts':result['attempts'],'checked_at':datetime.now(timezone.utc).isoformat(),
                 'source':'Shared official public readers','seconds':round(time.monotonic()-before,1)}
        except Exception as error:
            row={'company':name,'status':'reader_error','note':type(error).__name__,
                 'complete_snapshot':False,'checked_at':datetime.now(timezone.utc).isoformat()}
        print(name+': '+row['status']+' · '+str(row.get('india_jobs',0))+' India jobs',flush=True)
        return row
    with ThreadPoolExecutor(max_workers=3) as pool:
        rows=list(pool.map(one,companies))
    run=os.environ.get('GITHUB_RUN_ID') or 'local-'+datetime.now(timezone.utc).strftime('%Y%m%d%H%M%S')
    report={'workflow_run_id':run,'workflow_file':'check_company_sources.yml','started_at':started,
            'updated_at':datetime.now(timezone.utc).isoformat(),'status':'completed','publication_verified':False,
            'evidence':'live_public_collection_check','browser_enabled':browser,'companies':rows}
    atomic_json(Path(root)/'data/company_scraper2/runs'/f'{run}.json',report)
    return report


def main(argv=None):
    parser=argparse.ArgumentParser();parser.add_argument('--companies',default='');parser.add_argument('--browser',action='store_true');parser.add_argument('--all',action='store_true');args=parser.parse_args(argv)
    names=[name.strip() for name in args.companies.split(',') if name.strip()]
    if args.all:
        names=sorted({row['company'] for row in company_registry('.') if row['configured']})
    if not names:
        from scripts.company_monitor import build_monitor
        names=sorted({row['company'] for row in build_monitor()['source_failures']})
    configured={row['company'] for row in company_registry('.') if row['configured']}
    if len(names)>350 or any(name not in configured for name in names):
        raise SystemExit('Use at most 350 configured exact company names.')
    check(names,browser=args.browser)


if __name__=='__main__':
    main()
