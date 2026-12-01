"""Count first publications, separately from posting dates and retention anchors.

The identity ledger stays outside the Pages artifact. A missing baseline is not
evidence of zero arrivals; the first observed day is explicitly partial.
"""
from datetime import datetime, timedelta, timezone
import gzip
import json
from pathlib import Path

if __package__:
    from .job_retention import IST, age_identity
else:
    from job_retention import IST, age_identity


def read(path, default):
    try:
        return json.loads(Path(path).read_bytes())
    except (OSError, ValueError):
        return default


def short_id(value):
    return value[:32]  # 128-bit membership key; never an employer/title match.


def previous_identities(root, summary, resolve_identity=age_identity):
    """Bootstrap against the actual last public snapshot, failing closed."""
    base = (root / 'data/web').resolve()
    def rows(relative):
        path = (root / relative).resolve()
        if not path.is_relative_to(base):
            raise ValueError('Invalid catalog membership path')
        return json.loads(gzip.decompress(path.read_bytes()))
    if not summary.get('manifest'):
        return None
    try:
        manifest = rows(summary['manifest'])
        return {short_id(resolve_identity(job)) for page in manifest['pages'] for job in rows(page['path'])}
    except (OSError, ValueError, KeyError, TypeError):
        return None


def record_all_jobs(root, db, previous, now=None, resolve_identity=age_identity):
    root = Path(root)
    now = now or datetime.now(timezone.utc)
    today = now.astimezone(IST).date()
    day = today.isoformat()
    cutoff = (today-timedelta(days=30)).isoformat()
    active = {short_id(row[0]) for row in db.execute(
        'SELECT DISTINCT jobs.age_key FROM jobs JOIN ages ON jobs.age_key=ages.id WHERE ages.first_day>?', (cutoff,))}
    path = root / 'data/job_collection/all_jobs_seen.json.gz'
    history_path = root / 'data/web/collection_history.json'
    history = read(history_path, {})
    try:
        ledger = json.loads(gzip.decompress(path.read_bytes()))
    except (OSError, ValueError, EOFError):
        ledger = {}
    # Keep 60 days of membership: longer than public retention. Jobs older than
    # 30 days also remain rejected by the independent age/duplicate safeguard.
    buckets = {date:values for date,values in ledger.get('buckets', {}).items()
               if (today-timedelta(days=60)).isoformat() <= date <= day}
    known = {key for values in buckets.values() for key in values}
    bootstrapping = not ledger
    baseline = previous_identities(root, previous, resolve_identity) if bootstrapping else known
    baseline_ok = baseline is not None
    if bootstrapping and baseline_ok:
        known.update(baseline)
        buckets[day] = sorted(known)
    added = active-known if baseline_ok else set()
    buckets[day] = sorted(set(buckets.get(day, [])) | active)
    days = {row['day']:row for row in history.get('days', []) if isinstance(row,dict) and row.get('day')}
    row = days.get(day, {'day':day, 'count':0 if baseline_ok else None, 'partial':bootstrapping, 'publications':0})
    if baseline_ok and row.get('count') is not None:
        row['count'] += len(added)
    row['publications'] = row.get('publications', 0)+1
    row['last_observed_at'] = now.isoformat()
    days[day] = row
    value = {'schema_version':1, 'timezone':'Asia/Kolkata', 'updated_at':now.isoformat(),
             'tracking_started_at':history.get('tracking_started_at') or now.isoformat(),
             'scope':'New stable job identities entering the published All Jobs catalog; existing jobs and posting dates are not arrivals.',
             'days':[r for date,r in sorted(days.items()) if (today-timedelta(days=45)).isoformat() <= date <= day]}
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(gzip.compress(json.dumps({'schema_version':1, 'buckets':buckets},separators=(',',':')).encode(),mtime=0))
    history_path.parent.mkdir(parents=True, exist_ok=True)
    history_path.write_text(json.dumps(value,separators=(',',':')),encoding='utf-8')
    return value


def collection_series(rows, today, total=None, scope='', updated_at=None):
    measured = {row['day']:row for row in rows if isinstance(row,dict) and row.get('day')}
    days = []
    for offset in range(6,-1,-1):
        date = today-timedelta(days=offset)
        row = measured.get(date.isoformat(), {})
        count = row.get('count')
        count = count if isinstance(count,int) and not isinstance(count,bool) and count>=0 else None
        days.append({'day':date.isoformat(),'dayShort':date.strftime('%a'),'count':count,
                     'partial':bool(row.get('partial')),'recorded':count is not None})
    recorded = [row['count'] for row in days if row['recorded']]
    return {'totalJobs':total, 'today':days[-1]['count'], 'last7Days':sum(recorded) if recorded else None,
            'recordedDays':len(recorded), 'partial':len(recorded)<7 or any(r['partial'] for r in days),
            'days':days,'timezone':'Asia/Kolkata','scope':scope,'updatedAt':updated_at}
