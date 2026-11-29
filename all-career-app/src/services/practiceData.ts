import { fetchJsonWithFallback, freshDataUrl } from '../utils/urlHelper';
import { mergePracticeProblems, type PracticeProblem } from '../utils/practiceFilters';
import { practiceCompanyKey } from '../utils/practiceCompanies';

export const PRACTICE_API = 'https://leetcode-api.lragesh28.workers.dev';
const requests = new Map<string, Promise<any>>();
export function practiceRequest(path: string, retry = false): Promise<any> {
  if (retry) requests.delete(path);
  const cached = requests.get(path);
  if (cached) return cached;
  const request = fetch(freshDataUrl(PRACTICE_API + path), { cache: 'no-store', credentials: 'omit', signal: AbortSignal.timeout(15000) })
    .then(response => { if (!response.ok) throw new Error('Practice data unavailable'); return response.json(); })
    .catch(error => { requests.delete(path); throw error; });
  requests.set(path, request);
  return request;
}
export async function loadPracticeMaster(retry = false): Promise<PracticeProblem[]> {
  try {
    const rows = await practiceRequest('/api/all_problems', retry);
    if (!Array.isArray(rows) || !rows.length) throw new Error('Empty catalog');
    return mergePracticeProblems(rows).sort((a,b) => a.id-b.id);
  } catch {
    const rows = await fetchJsonWithFallback<PracticeProblem[]>('data/leetcode_master.json');
    if (!Array.isArray(rows) || !rows.length) throw new Error('Could not load the question catalog');
    return mergePracticeProblems(rows).sort((a,b) => a.id-b.id);
  }
}
export async function loadPracticeCompany(name: string, aliases: string[], master: PracticeProblem[], retry = false): Promise<PracticeProblem[]> {
  const names = [...new Set(aliases.length ? aliases : [name])];
  const results = await Promise.allSettled(names.map(alias => practiceRequest('/api/company?name='+encodeURIComponent(alias), retry)));
  const failed = results.some(result => result.status === 'rejected');
  if (failed) throw new Error('Some company question sources could not be loaded. Retry to get the complete list.');
  const rows = results.flatMap(result => result.status === 'fulfilled' && Array.isArray(result.value) ? result.value : []);
  if (rows.length) return mergePracticeProblems(rows, master);
  const local = master.filter(problem => problem.companies?.some(company => practiceCompanyKey(company) === practiceCompanyKey(name)));
  return mergePracticeProblems(local, master);
}
