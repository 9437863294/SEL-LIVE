/**
 * What the ROI of a project says, beyond its figures: how it stands against the target, what it comes
 * to once everything billed is received and everything passed is paid, what moves it, and how the
 * projects compare. Every sentence is worked out from the project's own records; nothing is guessed.
 *
 * Pure.
 */

import { formatINRCompact } from '../bill-tracking/money.ts';
import type { RoiDay, RoiPeriod } from './roi.ts';
import type { RoiFigures } from './roi-settings.ts';

const money = (value: number): string => formatINRCompact(value);
const round = (value: number): number => Math.round(value * 100) / 100 || 0;
const percentOf = (part: number, whole: number): number | null => (whole > 0 ? Math.round((part / whole) * 1000) / 10 || 0 : null);
/** "4.1 points": the difference between two percentages. */
export const pointsText = (points: number): string => `${Math.abs(points).toLocaleString('en-IN', { maximumFractionDigits: 1 })} ${Math.abs(points) === 1 ? 'point' : 'points'}`;
const tenth = (value: number): number => Math.round(value * 10) / 10 || 0;

type Known = Pick<RoiFigures, 'statement' | 'toCome' | 'rules'>;

/** The return the page leads with: after interest where it is counted. */
export const roiNow = ({ statement }: Pick<RoiFigures, 'statement'>): number | null => (statement.isCharged ? statement.roiAfter : statement.roiBefore);

/* ── Against the target ──────────────────────────────────────────────────────────────────────── */

export interface RoiStanding {
  tone: 'success' | 'warning' | 'danger' | 'neutral';
  text: string;
}
/** How a return stands, in two or three words. Money still out is how every project begins, so it is no alarm by itself. */
export function roiStanding(pct: number | null, target: number | null): RoiStanding {
  if (pct === null) return { tone: 'neutral', text: 'Not started' };
  if (pct < 0) return { tone: 'warning', text: 'Not paid back yet' };
  if (target === null) return { tone: 'success', text: 'Paid for itself' };
  return pct >= target ? { tone: 'success', text: 'On target' } : { tone: 'warning', text: 'Below target' };
}

/* ── Once all is settled ─────────────────────────────────────────────────────────────────────── */

export interface ExpectedReturn {
  pct: number | null;
  left: number;
  /** Nothing is on its way, so it is the return of today. */
  isSame: boolean;
}
/** The return once the client has paid what is billed and released what is held, and what waits for payment is paid. Interest from today on is not in it. */
export function expectedReturn({ statement, toCome, rules }: Known): ExpectedReturn {
  const left = round(statement.after + toCome.toReceive + toCome.retention - toCome.toPay);
  const base = rules.against === 'spent' || rules.against === 'cost' ? statement.base + toCome.toPay : statement.base;
  return { pct: percentOf(left, base), left, isSame: !toCome.toReceive && !toCome.retention && !toCome.toPay };
}

/* ── What moves it ───────────────────────────────────────────────────────────────────────────── */

export interface RoiFinding {
  key: string;
  tone: 'danger' | 'warning' | 'success' | 'info';
  title: string;
  detail: string;
}
export function roiFindings(roi: Known): RoiFinding[] {
  const { statement, toCome, rules } = roi;
  const pct = roiNow(roi);
  if (pct === null) return [];
  const found: RoiFinding[] = [];
  const add = (when: boolean, key: string, tone: RoiFinding['tone'], title: string, detail: string) => {
    if (when) found.push({ key, tone, title, detail });
  };
  const receive = toCome.toReceive;
  const withReceived = percentOf(statement.after + receive, statement.base);
  /** What the money owed would save a day, once it has paid that much of the CC back. */
  const saves = statement.balance > 0 ? round((statement.interestADay * Math.min(receive, statement.balance)) / statement.balance) : 0;
  add(receive > 0 && withReceived !== null, 'receive', 'warning', `Collect the ${money(receive)} outstanding`, `The ROI goes from ${pct}% to ${withReceived}%${saves > 0 ? `, and ${money(saves)} of interest a day stops` : ''}.`);
  add(statement.interestADay > 0, 'a-day', 'warning', `CC in use costs ${money(statement.interestADay)} a day`, `${money(statement.interestADay * 30)} in thirty days, on ${money(Math.max(0, statement.balance))} not paid back yet.`);
  const cost = statement.isCharged && statement.roiBefore !== null && statement.roiAfter !== null ? tenth(statement.roiBefore - statement.roiAfter) : 0;
  add(cost > 0, 'interest', 'info', `Interest has taken ${pointsText(cost)} off the ROI`, `${money(statement.interest)} so far. Before it the ROI is ${statement.roiBefore}%.`);
  if (rules.target !== null && (rules.against === 'spent' || rules.against === 'cost')) {
    const needs = round((statement.base * rules.target) / 100 - statement.after);
    add(needs > 0, 'target', 'warning', `${money(needs)} more to reach the ${rules.target}% target`, `Received with nothing more spent. The ROI is ${pointsText(rules.target - pct)} below it now.`);
    add(needs <= 0, 'target', 'success', `The ${rules.target}% target is reached`, `The ROI is ${pointsText(pct - rules.target)} ${pct > rules.target ? 'above it' : 'from it'}.`);
  }
  add(toCome.retention > 0, 'retention', 'info', `${money(toCome.retention)} of retention is held by the client`, `Its release alone takes the ROI to ${percentOf(statement.after + toCome.retention, statement.base)}%.`);
  add(toCome.toPay > 0, 'pay', 'info', `${money(toCome.toPay)} is waiting to be paid`, `The ROI is ${percentOf(statement.after - toCome.toPay, rules.against === 'spent' || rules.against === 'cost' ? statement.base + toCome.toPay : statement.base)}% once it is, with nothing more received.`);
  const bank = rules.charge && statement.ratePer === 'year' ? statement.lastRatePct : null;
  if (statement.irrPct !== null && bank !== null) {
    const isMore = statement.irrPct >= bank;
    add(true, 'irr', isMore ? 'success' : 'danger', `It earns ${statement.irrPct}% a year against the bank's ${bank}%`, isMore ? 'The money makes more here than it costs.' : 'The money costs more than it makes here.');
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
  base: number;
  balance: number;
  aDay: number;
}
export function returnRow(project: { id: string; name: string }, roi: RoiFigures): ProjectReturnRow {
  const { statement, rules } = roi;
  return {
    id: project.id, name: project.name, received: statement.received, spent: statement.spent, interest: statement.interest, left: statement.after, pct: roiNow(roi), expectedPct: expectedReturn(roi).pct,
    target: rules.target, base: statement.base, balance: Math.max(0, statement.balance), aDay: statement.interestADay,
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
/** The company's return on these projects: what is left of them all, on what all of them are measured on. */
export function returnTotals(rows: readonly ProjectReturnRow[]): ReturnTotals {
  const sum = (key: 'received' | 'spent' | 'interest' | 'left' | 'base' | 'balance' | 'aDay') => round(rows.reduce((so, row) => so + row[key], 0));
  return { received: sum('received'), spent: sum('spent'), interest: sum('interest'), left: sum('left'), pct: percentOf(sum('left'), sum('base')), balance: sum('balance'), aDay: sum('aDay'), below: rows.filter((row) => row.pct !== null && row.pct < 0).length };
}
export const RETURN_ORDERS = ['roi', 'left', 'balance'] as const;
export type ReturnOrder = (typeof RETURN_ORDERS)[number];
/** The best return first, the most left, or the most CC in use. A project with no return yet comes last. */
export const inOrder = (rows: readonly ProjectReturnRow[], order: ReturnOrder): ProjectReturnRow[] =>
  [...rows].sort((a, b) => (order === 'roi' ? (b.pct ?? -Infinity) - (a.pct ?? -Infinity) || 0 : b[order] - a[order]) || a.name.localeCompare(b.name));
