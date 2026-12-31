/**
 * What the ROI of a project says, beyond its figures: how it stands against the target, what it comes
 * to once everything billed is received and everything passed is paid, what moves it, and how the
 * projects compare. Every sentence is worked out from the project's own records; nothing is guessed.
 *
 * Pure.
 */

import { formatINRCompact } from '../bill-tracking/money.ts';
import { groupDays, type Period, type RoiDay, type RoiPeriod, type RoiRules } from './roi.ts';
import type { RoiFigures } from './roi-settings.ts';

const money = (value: number): string => formatINRCompact(value);
const round = (value: number): number => Math.round(value * 100) / 100 || 0;
const percentOf = (part: number, whole: number): number | null => (whole > 0 ? Math.round((part / whole) * 1000) / 10 || 0 : null);
/** "4.1 points": the difference between two percentages. */
export const pointsText = (points: number): string => `${Math.abs(points).toLocaleString('en-IN', { maximumFractionDigits: 1 })} ${Math.abs(points) === 1 ? 'point' : 'points'}`;
const tenth = (value: number): number => Math.round(value * 10) / 10 || 0;

type Known = Pick<RoiFigures, 'statement' | 'toCome' | 'ifs' | 'rules'>;

/** The return the page leads with: after interest where it is counted. */
export const roiNow = ({ statement }: Pick<RoiFigures, 'statement'>): number | null => (statement.isCharged ? statement.roiAfter : statement.roiBefore);

/* ── Against the target ──────────────────────────────────────────────────────────────────────── */

export interface RoiStanding {
  tone: 'success' | 'warning' | 'danger' | 'neutral';
  text: string;
}
/** What the target asks to be left, in rupees; null where none is set or there is nothing to measure against. */
const targetLeft = ({ statement, rules }: Pick<RoiFigures, 'statement' | 'rules'>): number | null => (rules.target === null || statement.base <= 0 ? null : round((statement.base * rules.target) / 100));

/**
 * How a project stands, in two or three words. It goes by the rupees and not by the percentage, which
 * is rounded. Money still out is how every project begins, so it is no alarm by itself.
 */
export function roiStanding(roi: Pick<RoiFigures, 'statement' | 'rules'>): RoiStanding {
  const { statement } = roi;
  if (!statement.received && !statement.spent) return { tone: 'neutral', text: 'Not started' };
  if (statement.after < 0) return { tone: 'warning', text: 'Not paid back yet' };
  const wanted = targetLeft(roi);
  if (wanted === null) return { tone: 'success', text: 'Paid for itself' };
  return statement.after >= wanted ? { tone: 'success', text: 'On target' } : { tone: 'warning', text: 'Below target' };
}

/* ── What moves it ───────────────────────────────────────────────────────────────────────────── */

export interface RoiFinding {
  key: string;
  tone: 'danger' | 'warning' | 'success' | 'info';
  title: string;
  detail: string;
}
/** A rate a year as money really grows by it: 12% added every month is 12.68%. */
const asYearly = (pct: number, per: 'month' | 'year', adding: RoiRules['adding']): number => {
  const year = per === 'year' ? pct : pct * 12;
  return adding === 'month' ? Math.round(((1 + year / 1200) ** 12 - 1) * 1000) / 10 : tenth(year);
};

export function roiFindings(roi: Known): RoiFinding[] {
  const { statement, toCome, ifs, rules } = roi;
  const pct = roiNow(roi);
  if (pct === null) return [];
  const found: RoiFinding[] = [];
  const add = (when: boolean, key: string, tone: RoiFinding['tone'], title: string, detail: string) => {
    if (when) found.push({ key, tone, title, detail });
  };
  const { received, released, paid } = ifs;
  /** Only day by day, and where any receipt pays the CC back, does money received stop its interest at once. */
  const stops = received && rules.count === 'days' && rules.lowers === 'all' ? round(statement.interestADay - received.aDay) : 0;
  if (received) add(true, 'receive', 'warning', `Collect the ${money(toCome.toReceive)} outstanding`, `The ROI goes from ${pct}% to ${received.pct}%${stops > 0 ? `, and ${money(stops)} of interest a day stops` : ''}.`);
  add(statement.interestADay > 0, 'a-day', 'warning', `CC in use costs ${money(statement.interestADay)} a day`, `${money(statement.interestADay * 30)} in thirty days, on ${money(Math.max(0, statement.balance))} not paid back yet.`);
  const cost = statement.isCharged && statement.roiBefore !== null && statement.roiAfter !== null ? tenth(statement.roiBefore - statement.roiAfter) : 0;
  add(cost > 0, 'interest', 'info', `Interest has taken ${pointsText(cost)} off the ROI`, `${money(statement.interest)} so far. Before it the ROI is ${statement.roiBefore}%.`);
  const wanted = targetLeft(roi);
  if (wanted !== null && rules.target !== null) {
    const needs = round(wanted - statement.after);
    const apart = tenth(Math.abs(rules.target - pct));
    // Money received changes what cash flow and CC in use come to, so only spending says how much is needed.
    const isFixed = rules.against === 'spent' || rules.against === 'cost';
    add(needs > 0, 'target', 'warning', isFixed ? `${money(needs)} more to reach the ${rules.target}% target` : `Below the ${rules.target}% target`, `${isFixed ? 'Received with nothing more spent. ' : ''}The ROI is ${apart ? `${pointsText(apart)} below it` : 'just below it'} now.`);
    add(needs <= 0, 'target', 'success', `The ${rules.target}% target is reached`, `The ROI is ${apart ? `${pointsText(apart)} above it` : 'right on it'}.`);
  }
  if (released) add(true, 'retention', 'info', `${money(toCome.retention)} of retention is held by the client`, `Its release alone takes the ROI to ${released.pct}%.`);
  if (paid) add(true, 'pay', 'info', `${money(toCome.toPay)} is waiting to be paid`, `The ROI is ${paid.pct}% once it is, with nothing more received.`);
  if (rules.charge && statement.irrPct !== null && statement.lastRatePct !== null) {
    const rate = asYearly(statement.lastRatePct, statement.ratePer, rules.adding);
    const isMore = statement.irrPct >= rate;
    // The rate is the last one, and the money was out at others too: where the two do not agree, nothing is said.
    add(isMore === (statement.after >= 0), 'irr', isMore ? 'success' : 'danger', `It earns ${statement.irrPct}% a year against ${rules.rateFrom === 'bank' ? 'the bank’s' : 'the rate of'} ${rate}%`, isMore ? 'The money makes more here than it costs.' : 'The money costs more than it makes here.');
  }
  return found;
}

/* ── One financial year ──────────────────────────────────────────────────────────────────────── */

/** "2026-27", from April to March. */
export const yearOf = (date: string): string => {
  const year = Number(date.slice(0, 4)) - (date.slice(5, 7) < '04' ? 1 : 0);
  return `${year}-${String((year + 1) % 100).padStart(2, '0')}`;
};
/** The financial years the project has days in, the latest first. */
export const yearsOf = (days: readonly RoiDay[]): string[] => (days.length ? [...new Set([days[0]!, ...days.filter((day) => day.date.slice(5) === '04-01'), days.at(-1)!].map((day) => yearOf(day.date)))].sort().reverse() : []);
/** The days of one year, and what had been received, spent and charged before it began. Null: every day. */
export function daysOf(days: readonly RoiDay[], year: string | null): { days: RoiDay[]; before: { received: number; spent: number; interest: number } } {
  if (year === null) return { days: [...days], before: { received: 0, spent: 0, interest: 0 } };
  const from = `${year.slice(0, 4)}-04-01`;
  const earlier = days.filter((day) => day.date < from);
  const sum = (key: 'received' | 'spent') => round(earlier.reduce((so, day) => so + day[key], 0));
  return { days: days.filter((day) => yearOf(day.date) === year), before: { received: sum('received'), spent: sum('spent'), interest: earlier.at(-1)?.interestSoFar ?? 0 } };
}

/** The days, weeks or months of one year, or of all. A week that crosses 31 March is in both years, each with its own days of it. */
export function periodsOf(days: readonly RoiDay[], by: Period, year: string | null): { periods: RoiPeriod[]; before: { received: number; spent: number; interest: number } } {
  const chosen = daysOf(days, year);
  const periods = groupDays(chosen.days, by, chosen.before.interest);
  if (year === null) return { periods, before: chosen.before };
  const [first, last] = [`${year.slice(0, 4)}-04-01`, `${Number(year.slice(0, 4)) + 1}-03-31`];
  return { periods: periods.map((period) => ({ ...period, from: period.from < first ? first : period.from, to: period.to > last ? last : period.to })), before: chosen.before };
}

export interface CashPoint extends Pick<RoiPeriod, 'from' | 'to'> {
  /** Received to date, and spent to date with its interest. */
  received: number;
  out: number;
}
/** All that had come in and gone out by the end of each period. */
export function cashCurve(periods: readonly RoiPeriod[], before: { received: number; spent: number }): CashPoint[] {
  const points: CashPoint[] = [];
  let [received, spent] = [before.received, before.spent];
  for (const row of periods) {
    received = round(received + row.received);
    spent = round(spent + row.spent);
    points.push({ from: row.from, to: row.to, received, out: round(spent + row.interestSoFar) });
  }
  return points;
}

/* ── The projects side by side ───────────────────────────────────────────────────────────────── */

export interface ProjectReturnRow {
  id: string;
  name: string;
  received: number;
  spent: number;
  interest: number;
  left: number;
  pct: number | null;
  /** The same once all is settled. */
  expectedPct: number | null;
  target: number | null;
  standing: RoiStanding;
  balance: number;
  aDay: number;
}
export function returnRow(project: { id: string; name: string }, roi: RoiFigures): ProjectReturnRow {
  const { statement, rules } = roi;
  return {
    id: project.id, name: project.name, received: statement.received, spent: statement.spent, interest: statement.interest, left: statement.after, pct: roiNow(roi), expectedPct: roi.ifs.settled.pct,
    target: rules.target, standing: roiStanding(roi), balance: Math.max(0, statement.balance), aDay: statement.interestADay,
  };
}

export interface ReturnTotals {
  received: number;
  spent: number;
  interest: number;
  left: number;
  pct: number | null;
  balance: number;
  aDay: number;
  /** Projects with a return below nought. */
  below: number;
}
/**
 * The company's return on these projects: what is left of them all, on all that was spent on them.
 * Always on spending, whatever each project is measured on: cash flows and CC in use of different
 * days do not add up to anything.
 */
export function returnTotals(rows: readonly ProjectReturnRow[]): ReturnTotals {
  const sum = (key: 'received' | 'spent' | 'interest' | 'left' | 'balance' | 'aDay') => round(rows.reduce((so, row) => so + row[key], 0));
  return { received: sum('received'), spent: sum('spent'), interest: sum('interest'), left: sum('left'), pct: percentOf(sum('left'), sum('spent')), balance: sum('balance'), aDay: sum('aDay'), below: rows.filter((row) => row.left < 0).length };
}
export const RETURN_ORDERS = ['roi', 'left', 'balance'] as const;
export type ReturnOrder = (typeof RETURN_ORDERS)[number];
/** The best return first, the most left, or the most CC in use. A project with no return yet comes last. */
export const inOrder = (rows: readonly ProjectReturnRow[], order: ReturnOrder): ProjectReturnRow[] =>
  [...rows].sort((a, b) => (order === 'roi' ? (b.pct ?? -Infinity) - (a.pct ?? -Infinity) || 0 : b[order] - a[order]) || a.name.localeCompare(b.name));
