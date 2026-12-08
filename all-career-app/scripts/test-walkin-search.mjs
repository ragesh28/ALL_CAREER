import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  CITIES, DEFAULT_FILTERS, ROLE_GROUPS, buildQuery, cleanRole, dateError,
  googleImagesUrl, savedRoles, timeFilter, todayInIndia, toggleSource, validDate,
} from '../src/walkin/search.ts';

const filters = changes => ({ ...DEFAULT_FILTERS, sources: ['others'], ...changes });
const now = new Date('2026-12-08T00:00:00Z');

test('Others is exclusive and the final unchecked platform returns to whole-web search', () => {
  let state = toggleSource(['others'], 'linkedin');
  assert.deepEqual(state, ['linkedin']);
  state = toggleSource(state, 'instagram');
  assert.deepEqual(new Set(state), new Set(['linkedin', 'instagram']));
  assert.deepEqual(toggleSource(state, 'others'), ['others']);
  assert.deepEqual(toggleSource(['linkedin'], 'linkedin'), ['others']);
});

test('one site is restricted and multiple sites use a parenthesized OR, without excluding Others results', () => {
  const one = buildQuery(filters({ sources: ['linkedin'], city: 'Chennai' }), now);
  assert.match(one, /site:linkedin\.com/);
  assert.doesNotMatch(one, /instagram|facebook/);
  const multiple = buildQuery(filters({ sources: ['instagram', 'linkedin'] }), now);
  assert.match(multiple, /\(site:instagram\.com OR site:linkedin\.com\)/);
  assert.doesNotMatch(buildQuery(filters(), now), /site:/);
});

test('the three recent periods use Images mode and the expected Google time controls', () => {
  for (const [date, period] of [['day', 'd'], ['week', 'w'], ['month', 'm']]) {
    const state = filters({ date, city: 'Chennai' });
    const url = new URL(googleImagesUrl(buildQuery(state, now), state));
    assert.equal(url.origin, 'https://www.google.com');
    assert.equal(url.pathname, '/search');
    assert.equal(url.searchParams.get('udm'), '2');
    assert.equal(url.searchParams.get('tbs'), `qdr:${period}`);
    assert.match(url.searchParams.get('q'), /walk-in jobs in Chennai/);
    assert.equal(url.searchParams.has('sxsrf'), false);
  }
});

test('arbitrary custom years support an after date and optional inclusive end date', () => {
  const after = filters({ date: 'custom', from: '2025-11-03' });
  assert.equal(timeFilter(after), 'cdr:1,cd_min:11/3/2025,cd_max:');
  assert.match(buildQuery(after, now), /after:2025-11-03$/);
  const range = { ...after, to: '2025-11-30' };
  assert.equal(timeFilter(range), 'cdr:1,cd_min:11/3/2025,cd_max:11/30/2025');
  assert.match(buildQuery(range, now), /before:2025-12-01$/);
  assert.equal(dateError(range), '');
  assert.equal(dateError(filters({ date: 'custom', from: '0001-01-01', to: '9999-12-31' })), '');
  assert.doesNotMatch(buildQuery(filters({ date: 'custom', from: '0001-01-01', to: '9999-12-31' }), now), /\+010000/);
});

test('invalid and backwards dates cannot produce a usable custom time filter', () => {
  assert.equal(validDate('2025-02-29'), false);
  assert.equal(validDate('2024-02-29'), true);
  assert.equal(validDate('2026-13-01'), false);
  assert.equal(validDate('2026-04-31'), false);
  assert.equal(validDate('0000-01-01'), false);
  for (const state of [filters({ date: 'custom' }), filters({ date: 'custom', from: '2026-12-08', to: '2026-12-01' })]) {
    assert.ok(dateError(state));
    assert.equal(timeFilter(state), '');
  }
});

test('India dates and city aliases work across midnight and daylight-saving offsets', () => {
  assert.equal(todayInIndia(new Date('2026-12-07T19:00:00Z')), '2026-12-08');
  assert.equal(CITIES.length, 20);
  assert.equal(new Set(CITIES.map(city => city.name)).size, 20);
  assert.match(buildQuery(filters({ city: 'Bengaluru' }), now), /\("Bengaluru" OR "Bangalore"\)/);
  assert.match(buildQuery(filters({ city: 'Gurugram' }), now), /Gurgaon/);
});

test('custom roles are literal, normalized, deduplicated and bounded', () => {
  assert.deepEqual(savedRoles(['  Robotics engineer ', 'robotics engineer', null, 12, '', 'Nurse']), ['Robotics engineer', 'Nurse']);
  assert.deepEqual(savedRoles({ bad: true }), []);
  assert.equal(savedRoles(Array.from({ length: 30 }, (_, i) => `Role ${i}`)).length, 20);
  assert.equal(cleanRole('A'.repeat(100)).length, 80);
  assert.match(buildQuery(filters({ role: 'Robotics engineer' }), now), /"Robotics engineer"/);
  assert.doesNotMatch(cleanRole('Role\u0000"\\'), /[\u0000"\\]/);
});

test('broad roles cover technical and non-technical searches, while manual query edits are preserved', () => {
  assert.match(buildQuery(filters({ role: 'IT technical jobs' }), now), /data analyst.*AI engineer/);
  assert.match(buildQuery(filters({ role: 'IT non-technical jobs' }), now), /HR OR recruitment OR marketing/);
  assert.ok(ROLE_GROUPS.flatMap(group => group.roles).includes('Pharmacist'));
  const edited = 'walk-in jobs robotics Chennai site:linkedin.com after:2025-11-03';
  assert.equal(new URL(googleImagesUrl(edited, filters())).searchParams.get('q'), edited);
});
