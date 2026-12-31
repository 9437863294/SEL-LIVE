/**
 * What the company sets for ROI (`settings/projectRoi`, under Project Dashboard › Settings): the
 * interest rules, for every project and for one alone; which bank accounts, payments and receipts
 * count; and the figures and columns the ROI page shows.
 *
 * Whatever is stored is read through `normaliseRoiSettings`, so a page never meets a half-filled one.
 * Pure: the pages, the server and the tests share it.
 */

import { columnDefs, columnRulesOf, trimColumnsOf, type BGColumnRule, type SavedColumns } from '../bank-guarantee-fields.ts';
import { DEFAULT_ROI_RULES, NO_ACCOUNT, type RatePer, type RoiRules, type RoiStatement } from './roi.ts';

export const PROJECT_DASHBOARD = 'Project Dashboard';
export const ROI_RIGHT = `${PROJECT_DASHBOARD}.ROI`;
export const ROI_SETTINGS_RIGHT = `${PROJECT_DASHBOARD}.Settings`;

/** "!key:Label" is always shown, "+key:Label" is offered but not shown at first. */
export const ROI_LISTS = {
  figures: {
    title: 'Figures',
    columns: columnDefs('expected:ROI once all is settled', 'before:ROI before interest', 'irr:Yearly return', 'aDay:Interest a day now', 'balance:CC in use now', 'interest:Interest so far', 'breakEven:To break even', 'daysOut:Days money is out', '+aMonth:ROI a month', '+ccSpent:Paid from CC', '+most:Most CC in use', '+left:Left after interest', '+base:ROI is measured on', '+mostOut:Most cash the project was short of', '+received:Received', '+spent:Spent'),
  },
  months: {
    title: 'Table columns',
    columns: columnDefs('!month:Period', 'received:Received', 'spent:Spent', 'ccSpent:Paid from CC', 'paidBack:Paid back to CC', 'balance:CC in use at the end', 'rate:Rate', '!interest:Interest', 'interestSoFar:Interest so far', 'roi:ROI so far'),
  },
};
export type RoiListKey = keyof typeof ROI_LISTS;
export type RoiColumns = Partial<Record<RoiListKey, SavedColumns>>;
export const roiColumns = (columns: RoiColumns, list: RoiListKey): BGColumnRule[] => columnRulesOf(ROI_LISTS[list].columns, columns[list]);

export interface RoiSettings {
  rules: RoiRules;
  /** The projects with rules of their own, by id. */
  own: Record<string, RoiRules>;
  columns: RoiColumns;
  /** The ROI on the Project Dashboard is the one after interest. */
  onDashboard: boolean;
}

/** What is on its way: billed and not received, and passed for payment and not paid. */
export interface RoiToCome {
  toReceive: number;
  /** Deducted by the client and not released yet. */
  retention: number;
  toPay: number;
}

/** What the server sends for one project: the statement, and the rules it was worked out by. */
export interface RoiFigures {
  statement: RoiStatement;
  toCome: RoiToCome;
  rules: RoiRules;
  /** The project has rules of its own. */
  isOwn: boolean;
  onDashboard: boolean;
  columns: RoiColumns;
}

export const DEFAULT_ROI_SETTINGS: RoiSettings = { rules: DEFAULT_ROI_RULES, own: {}, columns: {}, onDashboard: true };

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const oneOf = <T extends string>(value: unknown, allowed: readonly T[], otherwise: T): T => (allowed.includes(value as T) ? (value as T) : otherwise);
const yes = (value: unknown, otherwise: boolean): boolean => (typeof value === 'boolean' ? value : otherwise);

export const MAX_PCT = 100;
const isPct = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= MAX_PCT;
export const MAX_TARGET = 1000;
const isTarget = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= MAX_TARGET;
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

export function normaliseRoiRules(stored: unknown): RoiRules {
  const its = isRecord(stored) ? stored : {};
  const usual = DEFAULT_ROI_RULES;
  const rates = (Array.isArray(its.rates) ? its.rates : []).flatMap((rate) => (isRecord(rate) && isPct(rate.pct) && (rate.from === '' || (typeof rate.from === 'string' && MONTH.test(rate.from))) ? [{ from: rate.from as string, pct: rate.pct }] : []));
  return {
    charge: yes(its.charge, usual.charge),
    counts: oneOf(its.counts, ['all', 'cc'], usual.counts),
    accounts: [...new Set((Array.isArray(its.accounts) ? its.accounts : []).filter((id): id is string => typeof id === 'string' && id !== ''))],
    unknown: oneOf(its.unknown, ['leave', 'cc'], usual.unknown),
    lowers: oneOf(its.lowers, ['all', 'cc'], usual.lowers),
    rateFrom: oneOf(its.rateFrom, ['bank', 'own'], usual.rateFrom),
    // One rate a month: a second one for the same month replaces the first.
    rates: [...new Map(rates.map((rate) => [rate.from, rate])).values()].sort((a, b) => a.from.localeCompare(b.from)),
    ratePer: oneOf(its.ratePer, ['month', 'year'], usual.ratePer),
    adding: oneOf(its.adding, ['never', 'month', 'year'], usual.adding),
    count: oneOf(its.count, ['days', 'opening', 'highest'], usual.count),
    every: oneOf(its.every, ['week', 'month'], usual.every),
    against: oneOf(its.against, ['spent', 'cost', 'flow', 'invested'], usual.against),
    flowBy: oneOf(its.flowBy, ['highest', 'average'], usual.flowBy),
    showBy: oneOf(its.showBy, ['day', 'week', 'month'], usual.showBy),
    target: isTarget(its.target) ? its.target : null,
  };
}

export function normaliseRoiSettings(stored: unknown): RoiSettings {
  const its = isRecord(stored) ? stored : {};
  const columns = isRecord(its.columns) ? its.columns : {};
  return {
    rules: normaliseRoiRules(its.rules),
    own: Object.fromEntries(Object.entries(isRecord(its.own) ? its.own : {}).flatMap(([id, rules]) => (id && isRecord(rules) ? [[id, normaliseRoiRules(rules)]] : []))),
    columns: Object.fromEntries(
      (Object.keys(ROI_LISTS) as RoiListKey[]).flatMap((list) => {
        const kept = trimColumnsOf(ROI_LISTS[list].columns, columnRulesOf(ROI_LISTS[list].columns, columns[list] as SavedColumns));
        return kept ? [[list, kept]] : [];
      }),
    ),
    onDashboard: yes(its.onDashboard, true),
  };
}

export const rulesOf = (settings: Pick<RoiSettings, 'rules' | 'own'>, projectId: string): { rules: RoiRules; isOwn: boolean } => {
  const own = Object.hasOwn(settings.own, projectId) ? settings.own[projectId] : undefined;
  return { rules: own ?? settings.rules, isOwn: Boolean(own) };
};

/* ── A save ──────────────────────────────────────────────────────────────────────────────────── */

/** What one save changes, and nothing else: two people with the settings open do not undo each other. */
export interface RoiChanges {
  rules?: Partial<RoiRules>;
  /** By project. Null takes its own rules away. */
  own?: Record<string, Partial<RoiRules> | null>;
  /** By list. Null is back to the standard. */
  columns?: Partial<Record<RoiListKey, SavedColumns | null>>;
  onDashboard?: boolean;
}

const differs = (a: unknown, b: unknown): boolean => JSON.stringify(a) !== JSON.stringify(b);
function changed<T extends object>(from: T, to: T): Partial<T> | null {
  const rows = (Object.keys(to) as (keyof T)[]).filter((key) => differs(from[key], to[key])).map((key) => [key, to[key]]);
  return rows.length ? (Object.fromEntries(rows) as Partial<T>) : null;
}

export function roiChanges(from: RoiSettings, to: RoiSettings): RoiChanges {
  const rules = changed(from.rules, to.rules);
  const own = [...new Set([...Object.keys(from.own), ...Object.keys(to.own)])].flatMap((id): [string, Partial<RoiRules> | null][] => {
    const [was, now] = [from.own[id], to.own[id]];
    if (!now) return [[id, null]];
    const its = was ? changed(was, now) : now;
    return its ? [[id, its]] : [];
  });
  const columns = (Object.keys(ROI_LISTS) as RoiListKey[]).filter((list) => differs(from.columns[list], to.columns[list])).map((list) => [list, to.columns[list] ?? null]);
  return {
    ...(rules ? { rules } : {}), ...(own.length ? { own: Object.fromEntries(own) } : {}), ...(columns.length ? { columns: Object.fromEntries(columns) } : {}),
    ...(from.onDashboard !== to.onDashboard ? { onDashboard: to.onDashboard } : {}),
  };
}

/** The stored settings with one save put into them. `sent` may be anything: what makes no sense is left out when it is read into shape. */
export function withRoiChanges(held: RoiSettings, sent: Record<string, unknown>): RoiSettings {
  const rules = { ...held.rules, ...(isRecord(sent.rules) ? sent.rules : {}) } as RoiRules;
  const own = new Map<string, RoiRules>(Object.entries(held.own));
  for (const [id, its] of Object.entries(isRecord(sent.own) ? sent.own : {})) {
    if (its === null) own.delete(id);
    else if (isRecord(its)) own.set(id, { ...(own.get(id) ?? rules), ...its } as RoiRules);
  }
  return { rules, own: Object.fromEntries(own), columns: { ...held.columns, ...(isRecord(sent.columns) ? sent.columns : {}) } as RoiColumns, onDashboard: yes(sent.onDashboard, held.onDashboard) };
}

/** Why these rules cannot be saved as they stand. */
export function rulesProblem(rules: RoiRules): string | null {
  if (rules.target !== null && !isTarget(rules.target)) return `A target is more than 0 and at most ${MAX_TARGET}%.`;
  if (rules.rates.some((rate) => !isPct(rate.pct))) return `An interest rate is between 0 and ${MAX_PCT}%.`;
  if (rules.rates.some((rate) => rate.from !== '' && !MONTH.test(rate.from))) return 'Choose the month each later rate starts from.';
  if (new Set(rules.rates.map((rate) => rate.from)).size < rules.rates.length) return 'Two rates start from the same month.';
  // Nought would read as a return after interest with none in it.
  return rules.charge && rules.rateFrom === 'own' && (!rules.rates.length || rules.rates.some((rate) => rate.pct === 0)) ? 'Enter an interest rate, or use the bank’s rates.' : null;
}

/* ── In words ────────────────────────────────────────────────────────────────────────────────── */

export const PER_WORDS: Record<RatePer, string> = { month: 'a month', year: 'a year' };
export const pctText = (pct: number): string => `${pct.toLocaleString('en-IN', { maximumFractionDigits: 4 })}%`;
const countWords = ({ count, every }: RoiRules): string => (count === 'days' ? 'counted day by day' : count === 'opening' ? `counted ${every} by ${every} on the opening amount` : `counted ${every} by ${every} on the highest amount`);
const ADDING_WORDS: Record<RoiRules['adding'], string> = { never: 'never added to the amount', month: 'added to the amount every month', year: 'added to the amount every 31 March' };
/** What the ROI is a percentage of. Without interest in the figure, "spent and its interest" is what was spent. */
export function againstWords({ against, flowBy }: Pick<RoiRules, 'against' | 'flowBy'>, hasInterest = true): string {
  if (against === 'spent' || (against === 'cost' && !hasInterest)) return 'what was spent';
  if (against === 'cost') return 'what was spent and its interest';
  const flow = against === 'flow' ? 'the cash the project was short of (spent and not yet received)' : 'the CC money in the project';
  return flowBy === 'average' ? `${flow}, on an average day` : `${flow}, at its highest`;
}
/** Said in place of a percentage while that is nought. */
export const noReturnText = (against: RoiRules['against']): string => (against === 'invested' ? 'No CC money used yet' : against === 'flow' ? 'Never short of cash' : 'Nothing spent yet');

/** How the interest is worked out, in one line. */
export const rulesInWords = (rules: RoiRules): string =>
  rules.charge ? `Interest at ${rules.rateFrom === 'bank' ? 'the bank’s rate on each CC account' : 'the rate in Settings'}, ${countWords(rules)}, ${ADDING_WORDS[rules.adding]}. ROI is a percentage of ${againstWords(rules)}.` : `Interest is switched off. ROI is a percentage of ${againstWords(rules, false)}.`;

/** Where a rate is missing for money that bore interest: what to say, and the page that puts it right. */
export function missingRate({ statement, rules }: Pick<RoiFigures, 'statement' | 'rules'>): { text: string; action: string; href: string } | null {
  if (!statement.isCharged || !statement.unrated.length) return null;
  if (rules.rateFrom === 'own') return { text: 'No interest rate is set for some of the time', action: 'Set it in Settings', href: '/project-dashboard/settings/interest' };
  const names = statement.unrated.filter((name) => name !== NO_ACCOUNT);
  return { text: `No interest rate is recorded for some of the time for ${names.length ? names.join(', ') : 'any CC account'}`, action: 'Record it in Bank Balance', href: '/bank-balance/interest-rate' };
}
