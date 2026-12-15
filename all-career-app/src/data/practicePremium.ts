import premiumProblems from './leetcodePremiumIds.json' with { type: 'json' };

const premiumIds = new Set<number>(premiumProblems.ids);

export function isPremiumProblem(problem: { id: number }): boolean {
  return premiumIds.has(Number(problem.id));
}
