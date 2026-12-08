export type SourceId = 'others' | 'instagram' | 'linkedin' | 'facebook';
export type DatePreset = 'day' | 'week' | 'month' | 'custom';

export const SOURCES: { id: SourceId; label: string; domain?: string }[] = [
  { id: 'instagram', label: 'Instagram', domain: 'instagram.com' },
  { id: 'linkedin', label: 'LinkedIn', domain: 'linkedin.com' },
  { id: 'facebook', label: 'Facebook', domain: 'facebook.com' },
  { id: 'others', label: 'Others', domain: undefined },
];

export const CITIES = [
  { name: 'Bengaluru', aliases: ['Bangalore'] },
  { name: 'Chennai' }, { name: 'Hyderabad' }, { name: 'Mumbai' },
  { name: 'Pune' }, { name: 'Delhi', aliases: ['New Delhi'] },
  { name: 'Gurugram', aliases: ['Gurgaon'] }, { name: 'Noida' },
  { name: 'Kolkata' }, { name: 'Ahmedabad' }, { name: 'Coimbatore' },
  { name: 'Kochi', aliases: ['Cochin'] },
  { name: 'Thiruvananthapuram', aliases: ['Trivandrum'] },
  { name: 'Bhubaneswar' }, { name: 'Jaipur' }, { name: 'Chandigarh' },
  { name: 'Indore' }, { name: 'Lucknow' }, { name: 'Vadodara' },
  { name: 'Visakhapatnam', aliases: ['Vizag'] },
];

export const ROLE_GROUPS = [
  { label: 'Explore a field', roles: ['IT technical jobs', 'IT non-technical jobs'] },
  { label: 'Software & data', roles: [
    'Software engineer', 'Full stack developer', 'Frontend developer',
    'Backend developer', 'AI engineer', 'Machine learning engineer',
    'Data analyst', 'Data scientist', 'Data engineer', 'Python developer',
    'Java developer', 'DevOps engineer', 'Cloud engineer', 'QA / Software testing',
    'Cybersecurity', 'IT support', 'Network engineer', 'UI / UX designer',
  ] },
  { label: 'Business & operations', roles: [
    'Human resources', 'Recruiter', 'Marketing', 'Digital marketing', 'Sales',
    'Business analyst', 'Customer support', 'BPO / Voice process',
    'Non-voice process', 'Finance / Accounting', 'Banking', 'Operations',
    'Administration', 'Logistics / Supply chain', 'Retail', 'Hospitality',
  ] },
  { label: 'Engineering & manufacturing', roles: [
    'Electronics engineer', 'Electrical engineer', 'Mechanical engineer',
    'Civil engineer', 'Embedded systems', 'VLSI engineer',
    'Production engineer', 'Quality engineer', 'Technician',
  ] },
  { label: 'Pharma, healthcare & more', roles: [
    'Pharmacist', 'Pharma quality assurance', 'Pharma quality control',
    'Pharma production', 'Research and development', 'Chemist',
    'Clinical research', 'Nursing', 'Medical coding', 'Healthcare', 'Teaching',
  ] },
];

const ROLE_QUERIES: Record<string, string> = {
  'Pharma quality assurance': '(pharma OR pharmaceutical) ("quality assurance" OR QA)',
  'Pharma quality control': '(pharma OR pharmaceutical) ("quality control" OR QC)',
  'Pharma production': '(pharma OR pharmaceutical) production',
  'IT technical jobs': '(software OR developer OR "data analyst" OR "data engineer" OR "AI engineer" OR "IT support" OR testing OR cybersecurity)',
  'IT non-technical jobs': '(HR OR recruitment OR marketing OR sales OR "customer support" OR operations OR finance)',
  'QA / Software testing': '("software testing" OR QA)',
  'BPO / Voice process': '(BPO OR "voice process")',
  'Finance / Accounting': '(finance OR accounting)',
  'Logistics / Supply chain': '(logistics OR "supply chain")',
  'UI / UX designer': '("UI designer" OR "UX designer")',
};

export interface SearchFilters {
  sources: SourceId[];
  role: string;
  city: string;
  date: DatePreset;
  from: string;
  to: string;
}

export const DEFAULT_FILTERS: SearchFilters = {
  sources: ['others'], role: '', city: '', date: 'day', from: '', to: '',
};

export function toggleSource(current: SourceId[], id: SourceId): SourceId[] {
  if (id === 'others') return ['others'];
  const selected = current.filter(source => source !== 'others' && source !== id);
  if (!current.includes(id)) selected.push(id);
  return selected.length ? selected : ['others'];
}

export function daysInMonth(year: number, month: number): number {
  if (month === 1) return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28;
  return [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month];
}

export function validDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  return year >= 1 && year <= 9999 && month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(year, month - 1);
}

export function todayInIndia(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(now);
}

export function previousDay(iso: string, days: number): string {
  const date = new Date(0);
  const [year, month, day] = iso.split('-').map(Number);
  date.setUTCFullYear(year, month - 1, day - days);
  return date.toISOString().slice(0, 10);
}

export function dateError(filters: SearchFilters): string {
  if (filters.date !== 'custom') return '';
  if (!validDate(filters.from)) return 'Choose a valid start date, including the year.';
  if (filters.to && !validDate(filters.to)) return 'Choose a valid end date or leave it empty.';
  if (filters.to && filters.to < filters.from) return 'The end date must be on or after the start date.';
  return '';
}

export function timeFilter(filters: SearchFilters): string {
  if (filters.date !== 'custom') return `qdr:${{ day: 'd', week: 'w', month: 'm' }[filters.date]}`;
  if (dateError(filters)) return '';
  const googleDate = (iso: string) => {
    const [year, month, day] = iso.split('-').map(Number);
    return `${month}/${day}/${year}`;
  };
  return `cdr:1,cd_min:${googleDate(filters.from)},cd_max:${filters.to ? googleDate(filters.to) : ''}`;
}

export function cleanRole(value: string): string {
  return value.replace(/[\u0000-\u001f\u007f"\\]/g, '').replace(/\s+/g, ' ').trim().slice(0, 80);
}

export function savedRoles(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const result: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') continue;
    const role = cleanRole(item);
    if (role && !result.some(old => old.toLowerCase() === role.toLowerCase())) result.push(role);
  }
  return result.slice(0, 20);
}

function quoted(value: string): string {
  return `"${cleanRole(value)}"`;
}

export function buildQuery(filters: SearchFilters, now = new Date()): string {
  const role = cleanRole(filters.role);
  const city = CITIES.find(item => item.name === filters.city);
  const location = city ? (city.aliases?.length ? `(${[city.name, ...city.aliases].map(quoted).join(' OR ')})` : city.name) : 'India';
  const sources = SOURCES.filter(source => source.domain && filters.sources.includes(source.id));
  const sites = sources.map(source => `site:${source.domain}`);
  const siteQuery = sites.length > 1 ? `(${sites.join(' OR ')})` : sites[0] || '';
  const since = filters.date === 'custom'
    ? validDate(filters.from) ? filters.from : ''
    : previousDay(todayInIndia(now), { day: 1, week: 7, month: 30 }[filters.date]);
  // The visible query and Google's Images time control agree on the requested period.
  return ['walk-in jobs', role ? ROLE_QUERIES[role] || quoted(role) : '', `in ${location}`, siteQuery,
    since ? `after:${since}` : '', filters.date === 'custom' && validDate(filters.to) && filters.to !== '9999-12-31' ? `before:${previousDay(filters.to, -1)}` : '']
    .filter(Boolean).join(' ');
}

export function googleImagesUrl(query: string, filters: SearchFilters): string {
  const url = new URL('https://www.google.com/search');
  url.searchParams.set('q', query.trim());
  url.searchParams.set('udm', '2');
  url.searchParams.set('tbs', timeFilter(filters));
  return url.href;
}

export function readableDate(iso: string): string {
  if (!validDate(iso)) return 'Choose a date';
  const date = new Date(0);
  const [year, month, day] = iso.split('-').map(Number);
  date.setUTCFullYear(year, month - 1, day);
  return new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(date);
}

export function dateLabel(filters: SearchFilters): string {
  if (filters.date !== 'custom') return { day: 'Past 24 hours', week: 'Past week', month: 'Past month' }[filters.date];
  return filters.to ? 'Custom date range' : `After ${readableDate(filters.from)}`;
}
