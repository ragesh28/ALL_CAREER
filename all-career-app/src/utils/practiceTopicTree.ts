import { topicStudyLevel, type TopicLevel } from './practiceFilters.ts';

export type StudyLevel = Exclude<TopicLevel, 'All'>;
export type TopicBranch = 'structures' | 'algorithms';
export const studyLevels: StudyLevel[] = ['Beginner', 'Intermediate', 'Advanced'];
const structureOrder = [
  'Array', 'String', 'Matrix', 'Hash Table', 'Linked List', 'Doubly-Linked List',
  'Stack', 'Queue', 'Tree', 'Binary Tree', 'Binary Search Tree', 'Heap (Priority Queue)',
  'Heap', 'Ordered Set', 'Data Stream', 'Database', 'Graph', 'Trie', 'Union-Find',
  'Segment Tree', 'Binary Indexed Tree', 'Suffix Array', 'Suffix Tree', 'Suffix Automaton',
  'Sparse Table', 'Treap', 'Cartesian Tree', 'Splay Tree', 'K-D Tree',
  'Persistent Data Structure', 'Directed Acyclic Graph', 'Bipartite Graph', 'Flow Network',
  'Planar Graph', 'Eulerian Graph', 'Semi-Eulerian Graph',
];
const algorithmOrder = [
  'Core DSA', 'Math', 'Counting', 'Simulation', 'Enumeration', 'Sorting', 'Prefix Sum',
  'Brute-Force Search', 'Two Pointers', 'Sliding Window', 'Binary Search', 'Recursion',
  'Breadth-First Search', 'Depth-First Search', 'Greedy', 'Bit Manipulation', 'Design',
  'Hash Function', 'String Matching', 'Rolling Hash', 'Monotonic Stack', 'Monotonic Queue',
  'Divide and Conquer', 'Backtracking', 'Memoization', 'Dynamic Programming',
  'Knapsack Problem', 'DP on Trees', 'Graph Theory', 'Topological Sort', 'Shortest Path',
];
const structures = new Set(structureOrder.map(name => name.toLowerCase()));
export interface TopicLeaf { name: string; count: number }
export interface TopicTier { level: StudyLevel; topics: TopicLeaf[] }
export interface TopicTreeBranch {
  id: TopicBranch;
  label: string;
  description: string;
  total: number;
  tiers: TopicTier[];
}
export function topicBranch(topic: string): TopicBranch {
  return structures.has(topic.toLowerCase()) ? 'structures' : 'algorithms';
}
function searchKey(value: string) {
  return value.toLowerCase().replace(/\b2\s*pointers?\b/g, 'two pointers')
    .replace(/[-–_]+/g, ' ').replace(/\s+/g, ' ').trim();
}
export function buildPracticeTopicTree(options: [string, number][], search = ''): TopicTreeBranch[] {
  const query = searchKey(search);
  const definitions = [
    { id: 'structures' as const, label: 'Data structures', description: 'Organize and store data', order: structureOrder },
    { id: 'algorithms' as const, label: 'Algorithms & techniques', description: 'Approaches to solve problems', order: algorithmOrder },
  ];
  return definitions.map(({ order, ...branch }) => {
    const rank = new Map(order.map((name, index) => [name, index]));
    const tiers = studyLevels.map(level => ({ level,
      topics: options.filter(([topic]) => topicBranch(topic) === branch.id && topicStudyLevel(topic) === level
        && (!query || searchKey(topic).includes(query))).map(([name, count]) => ({ name, count }))
        .sort((a,b) => (rank.get(a.name) ?? 1000) - (rank.get(b.name) ?? 1000) || a.name.localeCompare(b.name)),
    }));
    return { ...branch, tiers, total: tiers.reduce((sum,tier) => sum+tier.topics.length,0) };
  });
}
