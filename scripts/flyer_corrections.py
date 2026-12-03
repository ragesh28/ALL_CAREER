"""Verified, URL-specific metadata corrections; source identities and dates stay intact."""
import json
from functools import lru_cache
from pathlib import Path

CORRECTIONS_PATH = Path(__file__).resolve().parents[1] / 'all-career-app/src/data/imageJobCorrections.json'


@lru_cache(maxsize=1)
def correction_index():
    return {row['flyer_image_url']: row for row in json.loads(CORRECTIONS_PATH.read_text(encoding='utf-8'))}


def correct_flyer_job(job):
    correction = next((correction_index().get(job.get(field)) for field in ('flyer_image_url', 'raw_flyer_src', 'url')
                       if isinstance(job.get(field), str) and job.get(field) in correction_index()), None)
    if not correction:
        return job
    corrected = {**job, 'company': correction['company'], 'company_canonical': correction['company'],
                 'company_method': 'verified_poster', 'experience': correction['experience']}
    # An old vendor-derived logo/domain must not survive an employer correction.
    for key in ('company_logo', 'company_logo_url', 'logo_url', 'company_website', 'company_domain'):
        corrected.pop(key, None)
    return corrected
