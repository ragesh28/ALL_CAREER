import { isExpiredWalkinJob } from './filterUtils.ts';
const DAY = 86400000;
const IST_OFFSET = 330 * 60000;

export function isExpiredListing(job: Record<string, unknown>, now = Date.now()): boolean {
  const today = Math.floor((now + IST_OFFSET) / DAY);
  const dates = ['first_seen', 'date_posted', 'job_posted_date', 'fetchedAt', 'fetched_at', 'date', 'posted']
    .map(key => String(job[key] || '').slice(0, 10))
    .filter(value => /^\d{4}-\d{2}-\d{2}$/.test(value))
    .map(value => Date.parse(value + 'T00:00:00Z') / DAY)
    .filter(value => Number.isFinite(value) && value <= today);
  return isExpiredWalkinJob(job,now) || dates.length > 0 && today - Math.min(...dates) >= 30;
}
