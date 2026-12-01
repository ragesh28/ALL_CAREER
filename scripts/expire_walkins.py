"""Remove ended interviews from active indexes; keep raw identity receipts."""
import argparse
import json
from pathlib import Path

from scripts.walkin_policy import expired_interview, is_walkin, normalize_walkin
from scripts.job_retention import india_today
from scripts.job_retention import age_identity
from scripts.walkin_verification import load, apply


def cleanup(root='.'):
    root=Path(root);today=india_today()
    files=[*sorted((root/'data/jobs').glob('*/*.json')),root/'data/index/walkin_jobs.json',root/'scraped_image_walkin_jobs.json']
    removed=changed=0
    events=load(root)['entries']
    for path in files:
        if not path.exists():continue
        rows=json.loads(path.read_bytes())
        if not isinstance(rows,list):raise ValueError(f'Expected job list: {path}')
        clean=[]
        for raw in rows:
            job=normalize_walkin(apply(raw,events.get(age_identity(raw))))
            if expired_interview(job,today):removed+=1;continue
            if path.name=='walkin_jobs.json' and not is_walkin(job):continue
            clean.append(job)
        if clean!=rows:
            # Atomic replacement, matching storage's recovery convention.
            tmp=path.with_suffix(path.suffix+'.walkin.tmp')
            tmp.write_text(json.dumps(clean,ensure_ascii=False,separators=(',',':')),encoding='utf-8')
            tmp.replace(path);changed+=1
    return {'day':today.isoformat(),'expired_interviews_removed':removed,'files_updated':changed,'identity_archives_preserved':True}


if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('--root',default='.')
    print(json.dumps(cleanup(parser.parse_args().root)))
