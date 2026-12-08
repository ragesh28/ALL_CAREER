"""Pause failing production collectors while independent daily probes continue."""
import json
from datetime import datetime, timezone
from pathlib import Path
from scripts.company_identity import canonical_company

ROOT = Path(__file__).resolve().parents[1]


def collection_paused(company, root=None, observation=None):
    root = Path(root or ROOT)
    path = root / 'scripts/company_collection_policy.json'
    if not path.exists():
        return False
    policy = json.loads(path.read_text(encoding='utf-8'))
    company = canonical_company(company)
    if company not in policy.get('paused_companies', []):
        return False
    if observation is None:
        path = root / 'data/company_scraper2/monitor.json'
        monitor = json.loads(path.read_text(encoding='utf-8')) if path.exists() else {}
        observation = next((row for row in monitor.get('companies', []) if row['company'] == company), {})
    try:
        checked = datetime.fromisoformat(observation.get('checked_at', '').replace('Z', '+00:00'))
        since = datetime.fromisoformat(policy['paused_since'])
        fresh = -300 <= (datetime.now(timezone.utc) - checked).total_seconds() <= 72 * 3600
        return not (observation.get('category') == 'working' and observation.get('india_jobs', 0) > 0
                    and not observation.get('stale') and fresh and checked >= since)
    except (ValueError, TypeError):
        return True
