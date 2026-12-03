import assert from 'node:assert/strict';
import { safeExperience } from '../src/utils/experiencePolicy.ts';
import { parseExperience } from '../src/utils/filterUtils.ts';
import { companyExperienceRange, formatCompanyExperience, matchesCompanyExperience } from '../src/utils/companyExperience.ts';

for (const value of ['3506Years', '3506', '36 years', '3-3506', 'Fresher / 3506 years', '-1 years', '421 months']) {
  assert.equal(safeExperience(value), '', value);
  assert.deepEqual(parseExperience(value), [null, null], value);
  assert.equal(companyExperienceRange(value), null, value);
  assert.equal(formatCompanyExperience(value), '', value);
  assert.equal(matchesCompanyExperience(value, 10), false, value);
}
assert.equal(safeExperience('3–6 Years'), '3–6 Years');
assert.deepEqual(parseExperience('3–6 Years'), [3, 6]);
assert.deepEqual(parseExperience('35 years'), [35, 35]);
assert.deepEqual(parseExperience('35+'), [35, 35]);
assert.deepEqual(parseExperience('6-12 months'), [0.5, 1]);
assert.deepEqual(companyExperienceRange('420 months'), [35, 35]);
assert.equal(formatCompanyExperience('35+'), '35+');
console.log('Experience policy: OCR corruption, ranges, 35-year maximum and months passed.');
