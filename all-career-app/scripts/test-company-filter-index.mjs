import assert from 'node:assert/strict';
import { indexCompanyJobs, filterCompanyJobs } from '../src/utils/companyJobFilters.ts';
const jobs = [
  { title:'Software Engineer',company:'Google',location:'IN-KA-Bangalore',experience:'6-10 years of professional experience',date_posted:'2026-12-02',first_seen:'2026-12-02',url:'https://example.test/1' },
  { title:'Java Developer',company:'Accenture',location:'Chennai, TN',experience:'Fresher',date_posted:'2026-12-01',first_seen:'2026-12-01',url:'https://example.test/2' },
  { title:'HR Manager',company:'IBM',location:'Gurgaon',date_posted:'2026-11-01',first_seen:'2026-11-01',url:'https://example.test/3' },
];
const index=indexCompanyJobs(jobs,['Bengaluru','Chennai','Gurgaon'],['Engineer','Developer','Manager'],{Engineer:['engineer'],Developer:['developer'],Manager:['manager']});
const all={searchTerm:'',selectedDateFilter:'all',selectedLocations:new Set(),selectedRoles:new Set(),experience:'',exactExperience:false,companyTypes:new Set(),sortBy:'date'};
const filter=values=>filterCompanyJobs(index,{...all,...values},new Date('2026-12-02T12:00:00'));
assert.equal(filter({}).jobs.length,3);
assert.deepEqual(filter({selectedLocations:new Set(['Bengaluru'])}).jobs.map(j=>j.url),['https://example.test/1']);
assert.deepEqual(filter({selectedRoles:new Set(['Developer'])}).jobs.map(j=>j.company),['Accenture']);
assert.equal(filter({experience:'5'}).jobs.length,0);
assert.equal(filter({experience:'10'}).jobs.length,1); // 10+ includes the upper end of 6-10.
assert.equal(filter({experience:'6'}).jobs.length,1);
assert.deepEqual(filter({experience:'0',exactExperience:true}).jobs.map(j=>j.company),['Accenture']);
const product=filter({companyTypes:new Set(['product'])});
assert.ok(product.jobs.some(j=>j.company==='Google'));
assert.ok(!product.jobs.some(j=>j.company==='Accenture'));
assert.equal(product.counts.typeCounts.services,2); // Company type facet excludes its own selection, including hybrid IBM.
const chennai=filter({selectedLocations:new Set(['Chennai'])});
assert.equal(chennai.counts.locCounts.Bengaluru,1);
assert.equal(chennai.counts.roleCounts.Developer,1);
assert.equal(chennai.counts.roleCounts.Engineer,0);
assert.equal(filter({selectedDateFilter:'7d'}).jobs.length,2);
const originalKey=filter({}).jobs.find(j=>j.company==='Accenture')._companyCardKey;
assert.equal(chennai.jobs[0]._companyCardKey,originalKey);
assert.equal(jobs[0]._companyCardKey,undefined);
console.log('Indexed company filters, independent facets and stable card identities passed.');
