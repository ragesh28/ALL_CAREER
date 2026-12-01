"""Latest verified event facts, separate from immutable job identity receipts."""
from datetime import datetime, timedelta, timezone
import json
from pathlib import Path

if __package__:
    from .job_retention import age_identity
else:
    from job_retention import age_identity

FIELDS=('is_walkin','walkin_verified','walkin_checked','walkin_checked_at','walkin_date','walkin_dates','walkin_time','walkin_evidence')
RELATIVE=Path('data/index/walkin_verifications.json')


def load(root):
    path=Path(root)/RELATIVE
    if not path.exists():return {'schema_version':1,'entries':{}}
    data=json.loads(path.read_bytes())
    if not isinstance(data,dict) or not isinstance(data.get('entries'),dict):
        raise ValueError('Invalid interview verification index')
    return data


def apply(job, entry):
    if not entry:return dict(job)
    result={**job,**{k:entry[k] for k in FIELDS if k in entry}}
    if not entry.get('is_walkin'):
        for field in ('walkin_date','walkin_dates','walkin_time'):
            result.pop(field,None)
    return result


def merge(root, jobs):
    state=load(root);entries=state['entries'];changed=[];now=datetime.now(timezone.utc)
    cutoff=(now-timedelta(days=40)).isoformat()
    entries={key:value for key,value in entries.items() if value.get('walkin_checked_at','')>=cutoff}
    state={**state,'entries':entries}
    for job in jobs:
        if job.get('walkin_checked') is not True and job.get('walkin_verified') is not True:
            continue
        key=age_identity(job);stamp=str(job.get('walkin_checked_at') or now.isoformat())
        job['walkin_checked_at']=stamp
        record={field:job[field] for field in FIELDS if field in job}
        record.update(walkin_checked=True,walkin_checked_at=stamp,is_walkin=job.get('is_walkin') is True,
                      walkin_verified=job.get('is_walkin') is True)
        if not record['is_walkin']:
            for field in ('walkin_date','walkin_dates','walkin_time'):record.pop(field,None)
        previous=entries.get(key)
        if previous and previous.get('walkin_checked_at','')>stamp:continue
        comparison=lambda value:{k:v for k,v in (value or {}).items() if k!='walkin_checked_at'}
        if comparison(previous)!=comparison(record):
            entries[key]=record;changed.append(job)
    return state,changed


def save(root, state):
    path=Path(root)/RELATIVE;path.parent.mkdir(parents=True,exist_ok=True)
    temporary=path.with_suffix('.json.tmp')
    temporary.write_text(json.dumps(state,ensure_ascii=False,separators=(',',':')),encoding='utf-8')
    temporary.replace(path)
