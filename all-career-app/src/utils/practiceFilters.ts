import { matchesPracticeLanguage } from '../data/practiceLanguages.ts';
import { isPremiumProblem } from '../data/practicePremium.ts';

export interface PracticeProblem {
  id: number;
  title: string;
  difficulty: string;
  url: string;
  topics?: string[];
  topics_str?: string;
  acceptance?: string | number;
  frequency?: number;
  languages?: unknown;
  codeSnippets?: unknown;
  companies?: string[];
}
export type TopicLevel = 'All' | 'Beginner' | 'Intermediate' | 'Advanced';
const aliases: Record<string, string> = { arrays: 'Array', strings: 'String', trees: 'Tree', graphs: 'Graph', 'hash tables': 'Hash Table', 'two pointer': 'Two Pointers', 'union find': 'Union-Find', sort: 'Sorting', 'sweep line': 'Line Sweep' };
export function normalizePracticeTopics(value: unknown): string[] {
  const result = new Map<string, string>();
  for (const item of Array.isArray(value) ? value : [value]) {
    if (typeof item !== 'string') continue;
    for (const text of item.replace(/stack\s*\/\s*queue/gi,'Stack;Queue').split(/[,;]+/)) {
      const topic = text.trim().replace(/\s+/g, ' ');
      if (topic) { const name = aliases[topic.toLowerCase()] || topic; result.set(name.toLowerCase(), name); }
    }
  }
  return [...result.values()];
}
const beginner = new Set(['array','string','hash table','sorting','math','matrix','simulation','counting','enumeration','core dsa','prefix sum']);
const intermediate = new Set(['linked list','doubly-linked list','stack','queue','binary search','two pointers','sliding window','tree','binary tree','binary search tree','breadth-first search','depth-first search','heap (priority queue)','heap','recursion','greedy','bit manipulation','design','ordered set','monotonic stack','monotonic queue','database','sql','javascript','pandas','shell']);
export function topicStudyLevel(topic: string): Exclude<TopicLevel, 'All'> {
  const key = topic.toLowerCase();
  return beginner.has(key) ? 'Beginner' : intermediate.has(key) ? 'Intermediate' : 'Advanced';
}
// A problem that includes both Array and Dynamic Programming belongs to the
// advanced study group. Easy/Medium/Hard remains an independent official filter.
export function problemStudyLevel(problem: PracticeProblem): Exclude<TopicLevel, 'All'> | null {
  const levels = (problem.topics || []).map(topicStudyLevel);
  return levels.includes('Advanced') ? 'Advanced' : levels.includes('Intermediate') ? 'Intermediate' : levels.length ? 'Beginner' : null;
}
export function togglePracticeTopic(selected: string[], topic: string): string[] {
  return selected.includes(topic) ? selected.filter(name => name !== topic) : [...selected, topic];
}
export function metricScore(value: unknown, kind: 'acceptance' | 'frequency'): number | null {
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  const text = String(value).trim();
  if (!/^\d+(?:\.\d+)?%?$/.test(text)) return null;
  const number = Number.parseFloat(text);
  if (!Number.isFinite(number) || number < 0 || (kind === 'acceptance' && number > 100)) return null;
  return Math.min(100, number);
}
export function mergePracticeProblems(rows: any[], master: PracticeProblem[] = []): PracticeProblem[] {
  const known = new Map(master.map(problem => [Number(problem.id), problem]));
  const unique = new Map<number, PracticeProblem>();
  for (const item of rows) {
    const id = Number(item.id);
    if (!Number.isInteger(id) || id < 1) continue;
    const base = known.get(id);
    const previous = unique.get(id);
    const topics = normalizePracticeTopics([...(base?.topics || []), ...(previous?.topics || []),
      ...(Array.isArray(item.topics) ? item.topics : [item.topics]), item.topics_str]);
    const frequency = metricScore(item.frequency, 'frequency');
    unique.set(id, { ...base, ...previous, ...item, id, topics,
      title: item.title || base?.title || previous?.title || `Problem ${id}`,
      url: item.url || base?.url || previous?.url || '',
      difficulty: item.difficulty || base?.difficulty || previous?.difficulty || '',
      acceptance: metricScore(item.acceptance, 'acceptance') ?? previous?.acceptance ?? base?.acceptance,
      frequency: frequency === null ? previous?.frequency ?? base?.frequency : Math.max(frequency, previous?.frequency || 0) });
  }
  return [...unique.values()];
}
export type PracticeRangeField = 'id' | 'acceptance' | 'frequency';
export interface PracticeRange { min?: number; max?: number }
export interface PracticeFilters {
  query: string;
  difficulty: string;
  topics: string[];
  level: TopicLevel;
  sort: string;
  language?: string;
  access?: 'all' | 'free' | 'premium';
  match?: 'all' | 'any';
  excludedTopics?: string[];
  ranges?: Partial<Record<PracticeRangeField, PracticeRange>>;
}

export const defaultPracticeFilters: PracticeFilters = {
  query: '', difficulty: 'All', topics: [], level: 'All', sort: 'recommended',
  language: 'all', access: 'all', match: 'all', excludedTopics: [], ranges: {},
};

export const practiceSortOptions = [
  { value: 'recommended', label: 'Custom' },
  { value: 'id', label: 'Question ID · low to high' },
  { value: 'id-desc', label: 'Question ID · high to low' },
  { value: 'difficulty', label: 'Difficulty · easy to hard' },
  { value: 'difficulty-desc', label: 'Difficulty · hard to easy' },
  { value: 'freq', label: 'Frequency · high to low' },
  { value: 'freq-low', label: 'Frequency · low to high' },
  { value: 'accept', label: 'Acceptance · high to low' },
  { value: 'accept-low', label: 'Acceptance · low to high' },
];

export function practiceFilterCount(filters: PracticeFilters): number {
  return Number(filters.difficulty !== 'All') + Number(filters.level !== 'All') +
    Number(!!filters.topics.length) + Number(!!filters.excludedTopics?.length) +
    Number(!!filters.language && filters.language !== 'all') +
    Number(!!filters.access && filters.access !== 'all') +
    Object.values(filters.ranges || {}).filter(range => range?.min !== undefined || range?.max !== undefined).length;
}

export function filterPracticeProblems(problems: PracticeProblem[], filters: PracticeFilters): PracticeProblem[] {
  const query = filters.query.trim().toLowerCase();
  const rows = problems.filter(problem => {
    if (query && !problem.title.toLowerCase().includes(query) && !String(problem.id).includes(query)) return false;
    const checks: boolean[] = [];
    if (filters.difficulty !== 'All') checks.push(problem.difficulty === filters.difficulty);
    if (filters.level !== 'All') checks.push(problemStudyLevel(problem) === filters.level);
    if (filters.topics.length) checks.push(filters.topics.some(topic => problem.topics?.includes(topic)));
    if (filters.excludedTopics?.length) checks.push(!filters.excludedTopics.some(topic => problem.topics?.includes(topic)));
    if (filters.language && filters.language !== 'all') checks.push(matchesPracticeLanguage(problem, filters.language));
    if (filters.access && filters.access !== 'all') checks.push(isPremiumProblem(problem) === (filters.access === 'premium'));
    for (const field of ['id', 'acceptance', 'frequency'] as PracticeRangeField[]) {
      const range = filters.ranges?.[field];
      if (range?.min === undefined && range?.max === undefined) continue;
      const value = field === 'id' ? problem.id : metricScore(problem[field], field);
      checks.push(value !== null && (range.min === undefined || value >= range.min) &&
        (range.max === undefined || value <= range.max));
    }
    return !checks.length || (filters.match === 'any' ? checks.some(Boolean) : checks.every(Boolean));
  });
  const direction = filters.sort.endsWith('-low') || filters.sort === 'difficulty' || filters.sort === 'id' ? 1 : -1;
  if (filters.sort === 'id' || filters.sort === 'id-desc') rows.sort((a,b) => direction * (a.id-b.id));
  if (filters.sort.startsWith('difficulty')) {
    const difficulty = { Easy: 0, Medium: 1, Hard: 2 };
    rows.sort((a,b) => {
      const left = difficulty[a.difficulty];
      const right = difficulty[b.difficulty];
      if (left === undefined) return right === undefined ? a.id-b.id : 1;
      if (right === undefined) return -1;
      return direction * (left-right) || a.id-b.id;
    });
  }
  if (filters.sort.startsWith('freq') || filters.sort.startsWith('accept')) {
    const field = filters.sort.startsWith('freq') ? 'frequency' : 'acceptance';
    rows.sort((a,b) => {
      const left = metricScore(a[field], field);
      const right = metricScore(b[field], field);
      if (left === null) return right === null ? a.id-b.id : 1;
      if (right === null) return -1;
      return direction * (left-right) || a.id-b.id;
    });
  }
  return rows;
}
