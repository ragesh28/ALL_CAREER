"""Apply the shared employer/retention contract to both existing catalog mirrors."""
import json
from pathlib import Path

from scripts.company_ai import load_json
from scripts.company_identity import accepted_company_job, canonical_company
from scripts.company_job_store import CompanyJobStore


def normalize(root='.'):
    root = Path(root)
    before = load_json(root / 'workday_scraper/big_company_jobs.json', [])
    rejected = sum(isinstance(row, dict) and not accepted_company_job(row) for row in before)
    renamed = sum(isinstance(row, dict) and accepted_company_job(row)
                  and canonical_company(row.get('company', '')) != row.get('company', '') for row in before)
    store = CompanyJobStore(root)
    saved = store.save()
    return {'before': len(before), 'saved': saved, 'unrelated_employers_removed': rejected,
            'employer_labels_normalized': renamed}


if __name__ == '__main__':
    print(json.dumps(normalize(), indent=2))
