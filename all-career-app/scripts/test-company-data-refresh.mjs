import assert from 'node:assert/strict';
import { fetchJsonWithFallback } from '../src/utils/urlHelper.ts';

const seen=[];
globalThis.fetch=async (url,options)=>{
  seen.push({url,options});
  return {ok:true,json:async()=>[{title:'Engineer',experience:seen.length===1?undefined:'3 years'}]};
};
const first=await fetchJsonWithFallback('data/big_company_jobs.json');
const second=await fetchJsonWithFallback('data/big_company_jobs.json');
assert.equal(first[0].experience,undefined);
assert.equal(second[0].experience,'3 years');
assert.notEqual(seen[0].url,seen[1].url);
assert.ok(seen.every(request=>request.options.cache==='no-store'));
assert.ok(seen.every(request=>request.url.includes('_fresh=')));
console.log('Company metadata reload check passed');
