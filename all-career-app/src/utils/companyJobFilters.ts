import type { Job } from '../types/jobs.ts';
import { classifyJobCategory } from './filterUtils.ts';
import { seniorRole, requiresPriorExperience } from './experiencePolicy.ts';
import { companyExperienceRange } from './companyExperience.ts';
import { companyBusinessTypes, companyCityNames, type CompanyBusinessType } from './companyJobPresentation.ts';

export type CompanyJobRecord = Job & { title: string; company: string; location: string; _companyCardKey?: string };
export interface CompanyFilters {
  searchTerm: string;
  selectedDateFilter: string;
  selectedLocations: ReadonlySet<string>;
  selectedRoles: ReadonlySet<string>;
  experience: string;
  exactExperience: boolean;
  companyTypes: ReadonlySet<CompanyBusinessType>;
  sortBy: 'date' | 'company';
}
interface IndexedJob {
  job: CompanyJobRecord;
  search: string;
  cities: string[];
  roles: string[];
  types: CompanyBusinessType[];
  experience: [number, number] | null;
  fresherEligible: boolean;
  posted: number | null;
  sortDate: string;
}
export interface CompanyIndex {
  jobs: IndexedJob[];
  cities: readonly string[];
  roles: readonly string[];
}

/** Parse locations and compile title patterns once, never inside a filter click. */
export function indexCompanyJobs(jobs: readonly CompanyJobRecord[], cities: readonly string[], roles: readonly string[],
  keywords: Record<string, string[]>): CompanyIndex {
  const cityNames = cities.map(label => ({ label, canonical: companyCityNames(label)[0] || label }));
  const roleMatchers = roles.map(role => ({ role, patterns: (keywords[role] || [role.toLowerCase()]).map(word =>
    word.endsWith(' ') ? word : new RegExp('(?:^|\\s|[\\-_/,])' + word.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&') + '(?:$|\\s|[\\-_/,])', 'i')) }));
  const indexed = jobs.map((original, position) => {
    const job = { ...original, url: original.apply_url || original.url,
      _companyCardKey: (original.apply_url || original.url || original.title) + '|' + position,
      _normCategory: original._normCategory || classifyJobCategory(original) };
    const title = (job.title || '').toLowerCase();
    const names = companyCityNames(job.location);
    const posted = (job.date_posted || job.posted || job.date || '').slice(0,10);
    return {
      job, search: [job.title, job.company, job.location].filter(Boolean).join(' ').toLowerCase(),
      cities: cityNames.filter(city => names.includes(city.canonical) || city.label === 'Remote' && /\bremote|work from home\b/i.test(job.location)).map(city => city.label),
      roles: roleMatchers.filter(({ patterns }) => patterns.some(pattern => typeof pattern === 'string' ? title.includes(pattern) : pattern.test(title))).map(({ role }) => role),
      types: companyBusinessTypes(job.company), experience: companyExperienceRange(job.experience, job.title),
      fresherEligible: !seniorRole(job.title) && !requiresPriorExperience(job.description || ''),
      posted: posted ? new Date(posted).getTime() : null,
      sortDate: job.first_seen || job.fetched_at || job.fetchedAt || job.date || '',
    };
  });
  indexed.sort((a,b) => b.sortDate.localeCompare(a.sortDate));
  return { jobs: indexed, cities, roles };
}

/** One pass supplies results and each facet, using cached tags and numeric bounds. */
export function filterCompanyJobs(index: CompanyIndex, filters: CompanyFilters, now = new Date()) {
  const term = filters.searchTerm.toLowerCase().trim();
  const midnight = new Date(now); midnight.setHours(0,0,0,0);
  const days: Record<string, number> = { '24h':1, '3d':3, '7d':7, '15d':15 };
  const limit = days[filters.selectedDateFilter];
  const years = Number(filters.experience);
  const locCounts: Record<string, number> = Object.fromEntries(index.cities.map(city => [city,0]));
  const roleCounts: Record<string, number> = Object.fromEntries(index.roles.map(role => [role,0]));
  const typeCounts = { product:0, services:0 };
  const jobs: CompanyJobRecord[] = [];
  for (const row of index.jobs) {
    if (term && !row.search.includes(term)) continue;
    if (filters.experience !== '') {
      if (years === 0 && !row.fresherEligible) continue;
      const range = row.experience;
      if (!range || !(years >= 10 ? range[1] >= 10 : filters.exactExperience
        ? range[0] === years && range[1] === years : years >= range[0] && years <= range[1])) continue;
    }
    const date = limit === undefined || row.posted !== null && !(Math.floor((midnight.getTime()-row.posted)/86400000) > limit);
    const location = !filters.selectedLocations.size || row.cities.some(city => filters.selectedLocations.has(city));
    const role = !filters.selectedRoles.size || row.roles.some(value => filters.selectedRoles.has(value));
    const type = !filters.companyTypes.size || row.types.some(value => filters.companyTypes.has(value));
    if (date && location && role && type) jobs.push(row.job);
    if (date && role && type) for (const city of row.cities) locCounts[city]++;
    if (date && location && type) for (const value of row.roles) roleCounts[value]++;
    if (date && location && role) for (const value of row.types) typeCounts[value]++;
  }
  if (filters.sortBy === 'company') jobs.sort((a,b) => (a.company || '').localeCompare(b.company || ''));
  return { jobs, counts: { locCounts, roleCounts, typeCounts } };
}
