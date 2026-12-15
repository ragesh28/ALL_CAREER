import assert from 'node:assert/strict';
import test from 'node:test';
import { readPracticeHash, writePracticeHash } from '../src/utils/practiceUrl.ts';

test('copied practice URLs preserve every supported filter and company', () => {
  const state = readPracticeHash('#practice?company=Goldman+Sachs&q=tree+%26+array&difficulty=Hard&topicLevel=Advanced&topic=Tree&topic=Dynamic+Programming&excludeTopic=String&language=python3&access=premium&match=any&sort=accept-low&idMin=100&idMax=200&acceptanceMin=0&acceptanceMax=50.5&frequencyMin=5&frequencyMax=80');
  assert.equal(state.company, 'Goldman Sachs');
  assert.equal(state.mode, 'company');
  assert.deepEqual(readPracticeHash(writePracticeHash(state)), state);
  assert.equal(state.filters.ranges.acceptance.min, 0);
  assert.deepEqual(state.filters.topics, ['Tree', 'Dynamic Programming']);
});

test('default and Top 150 URLs stay compact', () => {
  assert.equal(writePracticeHash(readPracticeHash('#practice')), '#practice');
  const state = readPracticeHash('#practice?mode=top150&difficulty=Easy&access=free');
  assert.equal(state.mode, 'top150');
  assert.equal(writePracticeHash(state), '#practice?mode=top150&difficulty=Easy&access=free');
});

test('invalid URL values fall back safely; repeated topics are deduplicated', () => {
  const state = readPracticeHash('#practice?mode=unknown&difficulty=Bad&topicLevel=Bad&language=nope&access=Bad&sort=Bad&match=Bad&topic=Array&topic=Array&idMin=1.5&idMax=NaN&frequencyMin=-1&acceptanceMax=101');
  assert.equal(state.mode, 'all_questions');
  assert.equal(state.filters.difficulty, 'All');
  assert.equal(state.filters.level, 'All');
  assert.equal(state.filters.language, 'all');
  assert.equal(state.filters.sort, 'recommended');
  assert.equal(state.filters.access, 'all');
  assert.equal(state.filters.match, 'all');
  assert.deepEqual(state.filters.ranges, {});
  assert.deepEqual(state.filters.topics, ['Array']);
});
