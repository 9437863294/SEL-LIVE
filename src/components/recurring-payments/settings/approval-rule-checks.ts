import type { ApprovalRule } from '@/lib/recurring-payments';

/**
 * Which approval rules collide and which amounts none of them covers. Pure, so it is unit-tested
 * (`tests/recurring-payments-settings.test.mjs`); it reads a rule exactly as `matchApprovalRule` does.
 */

type ProjectRef = { id: string; projectName?: string };
type RuleBand = Pick<ApprovalRule, 'id' | 'minAmount' | 'maxAmount' | 'category' | 'project'>;

/** A rule's upper bound. 0 or blank means "no limit", as the matcher reads it. */
export const ruleCeiling = (rule: Pick<ApprovalRule, 'maxAmount'>) =>
  Number(rule.maxAmount) > 0 ? Number(rule.maxAmount) : Number.POSITIVE_INFINITY;

/** Blank for "all"; `*` is the form's own "All" value, normally blanked before saving. */
export const scopeOf = (value?: string | null) => (!value || value === '*' ? '' : value);

/** Older rules stored the project's name; both sides are compared by id where the name resolves. */
const projectKey = (value: string | undefined, projects: readonly ProjectRef[]) => {
  const scope = scopeOf(value);
  return scope && (projects.find((item) => item.id === scope || item.projectName === scope)?.id || scope);
};

const collide = (a: RuleBand, b: RuleBand, projects: readonly ProjectRef[]) =>
  a.id !== b.id &&
  scopeOf(a.category) === scopeOf(b.category) &&
  projectKey(a.project, projects) === projectKey(b.project, projects) &&
  Number(b.minAmount || 0) < ruleCeiling(a) &&
  Number(a.minAmount || 0) < ruleCeiling(b);

/**
 * Another active rule for the same category and project whose amounts overlap this one's. Bands that
 * only share an endpoint are allowed — the matcher prefers the narrower there.
 */
export function overlappingRule(candidate: RuleBand, rules: readonly ApprovalRule[], projects: readonly ProjectRef[]) {
  return rules.find((other) => other.active && collide(candidate, other, projects));
}

/** Every pair of active rules that already overlap. */
export function overlappingPairs(rules: readonly ApprovalRule[], projects: readonly ProjectRef[]): Array<[ApprovalRule, ApprovalRule]> {
  const active = rules.filter((rule) => rule.active);
  const pairs: Array<[ApprovalRule, ApprovalRule]> = [];
  active.forEach((rule, index) => {
    for (const other of active.slice(index + 1)) if (collide(rule, other, projects)) pairs.push([rule, other]);
  });
  return pairs;
}

/** Amounts above `above` and below `below`; a null end is open. */
export interface AmountGap {
  above: number | null;
  below: number | null;
}

/**
 * Amounts no general rule (all categories, all projects) covers. Bands a rupee apart ("to 50,000",
 * "from 50,001") are read as touching.
 */
export function uncoveredAmounts(rules: readonly ApprovalRule[]): AmountGap[] {
  const general = rules
    .filter((rule) => rule.active && !scopeOf(rule.category) && !scopeOf(rule.project))
    .sort((a, b) => Number(a.minAmount || 0) - Number(b.minAmount || 0));
  if (!general.length) return [{ above: null, below: null }];
  const gaps: AmountGap[] = [];
  let covered = 0;
  general.forEach((rule, index) => {
    const from = Number(rule.minAmount || 0);
    if (from > covered + 1) gaps.push({ above: index === 0 ? null : covered, below: from });
    covered = Math.max(covered, ruleCeiling(rule));
  });
  if (Number.isFinite(covered)) gaps.push({ above: covered, below: null });
  return gaps;
}
