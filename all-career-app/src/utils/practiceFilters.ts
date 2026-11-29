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
export interface PracticeFilters { query: string; difficulty: string; topics: string[]; level: TopicLevel; sort: string }
export function filterPracticeProblems(problems: PracticeProblem[], filters: PracticeFilters): PracticeProblem[] {
  const query = filters.query.trim().toLowerCase();
  const rows = problems.filter(problem => (!query || problem.title.toLowerCase().includes(query) || String(problem.id).includes(query))
    && (filters.difficulty === 'All' || problem.difficulty === filters.difficulty)
    && (filters.level === 'All' || problemStudyLevel(problem) === filters.level)
    && (!filters.topics.length || filters.topics.some(topic => problem.topics?.includes(topic))));
  if (filters.sort === 'id') rows.sort((a,b) => a.id-b.id);
  if (filters.sort === 'freq') rows.sort((a,b) => (b.frequency ?? -1)-(a.frequency ?? -1) || a.id-b.id);
  if (filters.sort === 'accept') rows.sort((a,b) => (metricScore(b.acceptance,'acceptance') ?? -1)-(metricScore(a.acceptance,'acceptance') ?? -1) || a.id-b.id);
  return rows;
}
