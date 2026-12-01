import assert from 'node:assert/strict';
import { isExpiredListing } from '../src/utils/jobRetention.ts';

const now = Date.parse('2026-12-01T09:00:00Z');
assert.equal(isExpiredListing({date_posted:'2026-11-01'}, now), true);
assert.equal(isExpiredListing({date_posted:'2026-11-02'}, now), false);
assert.equal(isExpiredListing({first_seen:'2026-10-01',date_posted:'2026-12-01'}, now), true);
assert.equal(isExpiredListing({date_posted:'unknown'}, now), false);
assert.equal(isExpiredListing({date_posted:'2026-11-01'}, Date.parse('2026-11-30T18:29:59Z')), false);
assert.equal(isExpiredListing({date_posted:'2026-11-01'}, Date.parse('2026-11-30T18:30:00Z')), true);
console.log('Job retention: expiry boundary, stable first-seen, unknown dates and India midnight passed.');
