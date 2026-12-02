import assert from 'node:assert/strict';
import { matchesCompanyExperience as matches, formatCompanyExperience as label } from '../src/utils/companyExperience.ts';

assert.equal(matches('0-2 years', 0), true);
assert.equal(matches('0-2 years', 3), false);
assert.equal(matches('Minimum 3 years', 6), true);
assert.equal(matches('6-12 months', 1), true);
assert.equal(matches('6-12 months', 6), false);
assert.equal(matches('1.5-3 years', 1), false);
assert.equal(matches('1.5-3 years', 2), true);
assert.equal(matches('Fresher', 0), true);
assert.equal(matches(undefined, 0), false);
assert.equal(matches('Senior', 5), false);
assert.equal(label('Fresher'), 'Fresher');
assert.equal(label('0-2 years'), 'Fresher');
assert.equal(label('1 year'), '1');
assert.equal(label('5+'), '5+');
assert.equal(label('6-10 years of professional experience'), '6+');
assert.equal(label('Minimum of 16+ years of experience'), '16+');
assert.equal(label('7+ years'), '7+');
assert.equal(label('6 months'), '0.5');
assert.equal(label('Senior'), '');
// Displaying the minimum never widens the original bounded eligibility.
assert.equal(matches('6-10 years of professional experience', 11), false);
console.log('Company experience eligibility checks passed.');
