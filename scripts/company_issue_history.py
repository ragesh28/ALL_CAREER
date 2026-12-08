"""Keep the opening date of each unresolved company issue across refreshes."""
from copy import deepcopy
from datetime import datetime, timezone
from zoneinfo import ZoneInfo
from scripts.company_identity import employer_key

HEALTHY = {'working', 'no_openings', 'no_india_listings'}
FAILED = {'source_error', 'needs_review'}
TRACKING_START = '2026-12-08T00:00:00+05:30'


def parsed(value):
    try:
        return datetime.fromisoformat(str(value).replace('Z', '+00:00')).astimezone(timezone.utc)
    except (ValueError, TypeError):
        return None


def reconcile_issues(companies, previous, baseline_names=(), now=None):
    now = now or datetime.now(timezone.utc)
    state = deepcopy(previous or {'version': 1, 'tracking_started_at': TRACKING_START, 'entries': {}})
    state.setdefault('version', 1)
    state.setdefault('tracking_started_at', TRACKING_START)
    entries = state.setdefault('entries', {})
    for row in companies:
        key = employer_key(row['company'])
        entry = entries.get(key)
        checked = parsed(row.get('checked_at'))
        if row['category'] in HEALTHY:
            if entry and entry.get('active') and checked and checked >= parsed(entry['last_failed_at']):
                entry.update(active=False, resolved_at=row['checked_at'])
        elif row['category'] in FAILED:
            if entry and not entry.get('active') and checked and parsed(entry.get('resolved_at')) and checked <= parsed(entry['resolved_at']):
                row.update(category='not_checked', explanation='Older failure predates a verified recovery.')
                continue
            if not entry or not entry.get('active'):
                opened = row.get('checked_at') or now.isoformat()
                baseline = not entry and row['company'] in baseline_names and (not checked or checked < parsed(TRACKING_START))
                if baseline:
                    opened = TRACKING_START
                episodes = list(entry.get('previous_episodes', [])) if entry else []
                if entry:
                    episodes.append({k: entry.get(k) for k in ('first_failed_at', 'resolved_at')})
                entry = {'company': row['company'], 'active': True, 'first_failed_at': opened,
                         'tracking_baseline': baseline, 'previous_episodes': episodes}
                entries[key] = entry
            entry['last_failed_at'] = max(filter(None, [entry.get('last_failed_at'), row.get('checked_at'), entry['first_failed_at']]), key=parsed)
        if entry and entry.get('active'):
            if row['category'] not in FAILED:
                # Missing or stale checks do not silently resolve an open issue.
                row.update(category='needs_review', explanation='Unresolved source issue; waiting for a fresh successful check.')
            row.update(first_failed_at=entry['first_failed_at'],
                       issue_day=parsed(entry['first_failed_at']).astimezone(ZoneInfo('Asia/Kolkata')).date().isoformat(),
                       tracking_baseline=entry.get('tracking_baseline', False))
    state['updated_at'] = now.isoformat()
    return state
