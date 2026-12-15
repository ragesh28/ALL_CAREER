import { practiceLanguageGroups } from '../data/practiceLanguages.ts';
import { defaultPracticeFilters, practiceSortOptions, type PracticeFilters, type PracticeRangeField } from './practiceFilters.ts';

export interface PracticeLocation {
  mode: string;
  company: string;
  filters: PracticeFilters;
}
const languages = new Set(['all', ...practiceLanguageGroups.flatMap(group => [...group.options].map(([value]) => value))]);
const ranges: PracticeRangeField[] = ['id', 'acceptance', 'frequency'];
const choose = <T extends string>(value: string | null, options: readonly T[], fallback: T): T =>
  options.includes(value as T) ? value as T : fallback;

export function readPracticeHash(hash: string): PracticeLocation {
  const params = new URLSearchParams(hash.split('?')[1] || '');
  const company = (params.get('company') || '').trim().slice(0, 150);
  const mode = company ? 'company' : choose(params.get('mode'), ['all_questions', 'top150'], 'all_questions');
  const topics = (name: string) => [...new Set(params.getAll(name).map(value => value.trim().slice(0, 120)).filter(Boolean))].slice(0, 100);
  const filters: PracticeFilters = {
    ...defaultPracticeFilters,
    query: (params.get('q') || '').slice(0, 300),
    difficulty: choose(params.get('difficulty'), ['All', 'Easy', 'Medium', 'Hard'], 'All'),
    level: choose(params.get('topicLevel'), ['All', 'Beginner', 'Intermediate', 'Advanced'], 'All'),
    sort: choose(params.get('sort'), practiceSortOptions.map(option => option.value), 'recommended'),
    language: languages.has(params.get('language') || '') ? params.get('language')! : 'all',
    access: choose(params.get('access'), ['all', 'free', 'premium'], 'all'),
    match: choose(params.get('match'), ['all', 'any'], 'all'),
    topics: topics('topic'), excludedTopics: topics('excludeTopic'), ranges: {},
  };
  for (const field of ranges) for (const bound of ['min', 'max'] as const) {
    const raw = params.get(field + (bound === 'min' ? 'Min' : 'Max'));
    if (raw === null || !raw.trim()) continue;
    const value = Number(raw);
    if (!Number.isFinite(value) || value < (field === 'id' ? 1 : 0) ||
      (field === 'id' ? !Number.isInteger(value) : value > 100)) continue;
    filters.ranges![field] = { ...filters.ranges![field], [bound]: value };
  }
  return { mode, company, filters };
}

export function writePracticeHash({ mode, company, filters }: PracticeLocation): string {
  const params = new URLSearchParams();
  if (mode === 'company' && company) params.set('company', company);
  else if (mode === 'top150') params.set('mode', 'top150');
  if (filters.query) params.set('q', filters.query);
  if (filters.difficulty !== 'All') params.set('difficulty', filters.difficulty);
  if (filters.level !== 'All') params.set('topicLevel', filters.level);
  for (const topic of filters.topics) params.append('topic', topic);
  for (const topic of filters.excludedTopics || []) params.append('excludeTopic', topic);
  if (filters.language && filters.language !== 'all') params.set('language', filters.language);
  if (filters.access && filters.access !== 'all') params.set('access', filters.access);
  if (filters.match === 'any') params.set('match', 'any');
  if (filters.sort !== 'recommended') params.set('sort', filters.sort);
  for (const field of ranges) for (const bound of ['min', 'max'] as const) {
    const value = filters.ranges?.[field]?.[bound];
    if (value !== undefined && Number.isFinite(value)) params.set(field + (bound === 'min' ? 'Min' : 'Max'), String(value));
  }
  return '#practice' + (params.size ? '?' + params.toString() : '');
}
