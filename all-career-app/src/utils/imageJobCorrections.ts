import corrections from '../data/imageJobCorrections.json' with { type: 'json' };
import { parseExperience } from './filterUtils.ts';
import type { Job } from '../types/jobs.ts';

const byImage = new Map(corrections.map(row => [row.flyer_image_url, row]));

/** Correct only a verified poster URL, never every job mentioning a vendor. */
export function correctImageJob<T extends Job>(job: T): T {
  const correction = [job.flyer_image_url, job.raw_flyer_src, job.url].map(url => byImage.get(url || '')).find(Boolean);
  if (!correction) return job;
  const [minimum, maximum] = parseExperience(correction.experience);
  const corrected = { ...job, company: correction.company, experience: correction.experience, _minExp:minimum, _maxExp:maximum };
  delete corrected.company_logo;
  delete corrected.company_website;
  return corrected;
}
