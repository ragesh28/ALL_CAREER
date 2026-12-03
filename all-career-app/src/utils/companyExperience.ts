import { validExperience, safeExperience, seniorRole, MAX_EXPERIENCE_YEARS } from './experiencePolicy.ts';

/** Match only a stated requirement; titles and seniority never supply a range. */
export function companyExperienceRange(requirement: string | undefined, title = ''): [number,number] | null {
  const value = safeExperience(requirement, title).toLowerCase();
  if (!value) return null;
  const numbers = (value.match(/\d+(?:\.\d+)?/g) || []).map(Number);
  if (!numbers.length) {
    if (/fresher|entry.level|fresh graduate/.test(value)) return [0,0];
    if (/intern|trainee/.test(value)) return [0,1];
    return null;
  }
  const divisor = /month/.test(value) && !/year|yr/.test(value) ? 12 : 1;
  let minimum = numbers[0] / divisor;
  let maximum = minimum;
  if (numbers.length > 1) {
    minimum = Math.min(numbers[0], numbers[1]) / divisor;
    maximum = Math.max(numbers[0], numbers[1]) / divisor;
  } else if (/\+|minimum|at least|above|more than/.test(value)) maximum = MAX_EXPERIENCE_YEARS;
  else if (/up to|maximum|less than/.test(value)) minimum = 0;
  return [minimum,maximum];
}

export function matchesCompanyExperience(requirement: string | undefined, years: number, title = ''): boolean {
  if (years === 0 && seniorRole(title)) return false;
  const range=companyExperienceRange(requirement,title);
  return Boolean(range && years>=range[0] && years<=range[1]);
}

export function matchesCompanyExperienceGroup(requirement: string | undefined, years: number, exact=false, title = ''): boolean {
  if (years === 0 && seniorRole(title)) return false;
  const range=companyExperienceRange(requirement,title);
  if(!range)return false;
  if(years>=10)return range[1]>=10;
  return exact ? range[0]===years && range[1]===years : years>=range[0] && years<=range[1];
}

/** Compact badge only. Keep the original range for eligibility and its tooltip. */
export function formatCompanyExperience(requirement: string | undefined, title = ''): string {
  const value = safeExperience(requirement, title);
  if (!validExperience(value) || /^(?:n\/?a|unknown|not (?:mentioned|specified|available))$/i.test(value)) return '';
  if (!/\d/.test(value)) return /fresher|entry.level|fresh graduate|no\s+(?:prior\s+|work\s+)?experience/i.test(value) ? 'Fresher' : '';
  const range = companyExperienceRange(value);
  if (!range) return '';
  const [minimum, maximum] = range;
  if (minimum === 0) return maximum === 0 ? 'Fresher' : /\+|minimum|at least/i.test(value) ? '0+' : '0–' + String(Number(maximum.toFixed(2)));
  const number = String(Number(minimum.toFixed(2)));
  return minimum === maximum && !/\+|minimum|at least|above|more than/i.test(value) ? number : number + '+';
}
