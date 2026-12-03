import assert from 'node:assert/strict';
import { safeExperience, seniorRole } from '../src/utils/experiencePolicy.ts';
import { formatCompanyExperience, matchesCompanyExperience } from '../src/utils/companyExperience.ts';
import { indexCompanyJobs, filterCompanyJobs } from '../src/utils/companyJobFilters.ts';
import { correctImageJob } from '../src/utils/imageJobCorrections.ts';

const title = 'Advisor/Senior Advisor – Process Engineering and Modeling';
assert.equal(formatCompanyExperience('0–5 years', title), '0–5');
assert.equal(formatCompanyExperience('Fresher', title), '');
assert.equal(matchesCompanyExperience('0–5 years', 0, title), false);
assert.equal(matchesCompanyExperience('0–5 years', 2, title), true);
assert.equal(safeExperience('Fresher / Experienced'), '');
assert.equal(safeExperience('Fresher', 'Graduate Engineer', 'Work with senior colleagues. No prior work experience required.'), 'Fresher');
assert.equal(seniorRole('Lead Generation Executive'), false);
assert.equal(safeExperience('Fresher','Engineer','Role: Senior Engineer'), '');
assert.equal(safeExperience('Fresher','Engineer','Required experience: at least 5 years of work experience.'), '');
assert.equal(safeExperience('Fresher','Graduate Engineer','Requirements: work with senior colleagues who have 5 years of experience. Freshers welcome.'), 'Fresher');

const jobs = [
  { title, company:'Eli Lilly', location:'Bengaluru', experience:'0–5 years' },
  { title:'Junior Engineer', company:'Example', location:'Chennai', experience:'Fresher' },
  { title:'Senior Engineer', company:'Example', location:'Chennai', experience:'Fresher' },
];
const index=indexCompanyJobs(jobs,[],[],{});
const filters={searchTerm:'',selectedDateFilter:'all',selectedLocations:new Set(),selectedRoles:new Set(),experience:'0',exactExperience:false,companyTypes:new Set(),sortBy:'date'};
assert.deepEqual(filterCompanyJobs(index,filters).jobs.map(job=>job.title),['Junior Engineer']);
assert.deepEqual(filterCompanyJobs(index,{...filters,experience:'2'}).jobs.map(job=>job.title),[title]);

const old={title:'Electrical',company:'Microsoft',experience:'Fresher / Experienced',date_posted:'2026-12-02',id:'walkin_c3d46fd0fa4d7c5d',flyer_image_url:'https://lookaside.instagram.com/seo/google_widget/crawler/?media_id=4043278731194108658',company_logo:'https://example.test/microsoft.png'};
const fixed=correctImageJob(old);
assert.equal(fixed.company,'Amneal Pharmaceuticals');
assert.equal(fixed.experience,'4-9 years');
assert.equal(fixed.id,old.id);
assert.equal(fixed.date_posted,old.date_posted);
assert.equal(fixed.company_logo,undefined);
const real={title:'Engineer',company:'Microsoft',url:'https://careers.microsoft.com/job/1'};
assert.equal(correctImageJob(real),real);
console.log('Employer corrections, title context, range badges and senior fresher-filter checks passed.');
