const assert = require('node:assert/strict');
const esbuild = require('esbuild');

(async () => {
  const output = await esbuild.build({
    entryPoints: ['src/utils/practiceFilters.ts'], bundle: true, platform: 'node',
    format: 'cjs', write: false,
  });
  const compiled = { exports: {} };
  new Function('module', 'exports', output.outputFiles[0].text)(compiled, compiled.exports);
  const { defaultPracticeFilters: defaults, filterPracticeProblems: filter, practiceFilterCount } = compiled.exports;
  const make = (id, title, difficulty, topics, acceptance, frequency) => ({
    id, title, difficulty, topics, acceptance, frequency, url: 'https://leetcode.com/problems/fixture-' + id + '/',
  });
  const problems = [
    make(1, 'Two Sum', 'Easy', ['Array','Hash Table'], '57.96%', 100),
    make(156, 'Binary Tree Upside Down', 'Medium', ['Tree'], '65.7%', 20),
    make(157, 'Read N Characters Given Read4', 'Easy', ['String'], '42.7%', 0),
    make(158, 'Read N Characters Given read4 II', 'Hard', ['String'], undefined, undefined),
    make(1992, 'Find All Groups of Farmland', 'Medium', ['Array','Matrix'], '77%', 40),
  ];
  const ids = patch => filter(problems, { ...defaults, ...patch, sort: patch.sort || 'id' }).map(problem => problem.id);
  assert.deepEqual(ids({ access:'premium' }), [156,157,158]);
  assert.deepEqual(ids({ access:'free' }), [1,1992]);
  assert.deepEqual(ids({ access:'premium', difficulty:'Easy' }), [157]);
  assert.deepEqual(ids({ access:'premium', difficulty:'Easy', match:'any' }), [1,156,157,158]);
  assert.deepEqual(ids({ access:'premium', query:'Farmland', match:'any' }), []);
  assert.deepEqual(ids({ topics:['Tree','Array'] }), [1,156,1992]);
  assert.deepEqual(ids({ excludedTopics:['String'] }), [1,156,1992]);
  assert.deepEqual(ids({ topics:['Array'], excludedTopics:['Matrix'] }), [1]);
  assert.deepEqual(ids({ access:'premium', language:'bash' }), []);
  assert.deepEqual(ids({ ranges:{ id:{min:156,max:158} } }), [156,157,158]);
  assert.deepEqual(ids({ ranges:{ acceptance:{min:65.7,max:77} } }), [156,1992]);
  assert.deepEqual(ids({ ranges:{ acceptance:{min:0,max:0} } }), []);
  assert.deepEqual(ids({ ranges:{ frequency:{min:0,max:0} } }), [157]);
  assert.deepEqual(ids({ ranges:{ id:{min:2000,max:100} } }), []);
  assert.deepEqual(ids({ sort:'difficulty' }), [1,157,156,1992,158]);
  assert.deepEqual(ids({ sort:'difficulty-desc' }), [158,156,1992,1,157]);
  assert.deepEqual(ids({ sort:'freq-low' }), [157,156,1992,1,158]);
  assert.deepEqual(ids({ sort:'freq' }), [1,1992,156,157,158]);
  assert.deepEqual(ids({ sort:'accept-low' }), [157,1,156,1992,158]);
  assert.deepEqual(ids({ sort:'accept' }), [1992,156,1,157,158]);
  assert.deepEqual(ids({ sort:'id-desc' }), [1992,158,157,156,1]);
  assert.deepEqual(problems.map(problem => problem.id), [1,156,157,158,1992]);
  assert.equal(practiceFilterCount({ ...defaults, access:'premium', ranges:{ frequency:{min:0} } }), 2);

  const premium = require('../src/data/leetcodePremiumIds.json');
  assert.equal(premium.ids.length, 794);
  assert.equal(new Set(premium.ids).size, 794);
  assert.ok(premium.ids.every(id => Number.isInteger(id) && id > 0));
  assert.ok(!premium.ids.includes(1992), 'The daily challenge must remain outside the supplied Premium list.');
  assert.ok(premium.ids.includes(156) && premium.ids.includes(4138));
  const direct = await import('../src/utils/practiceFilters.ts');
  assert.deepEqual(direct.filterPracticeProblems(problems, { ...defaults, access:'premium', sort:'id' })
    .map(problem => problem.id), [156,157,158]);
  console.log('PASS: supplied premium IDs, combined filters, numeric boundaries, missing metrics, stable sorting, and daily challenge exclusion');
})().catch(error => { console.error(error); process.exit(1); });
