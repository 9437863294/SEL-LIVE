/**
 * Attendance as the registers write it.
 *
 * greytHR labels each half of a day. A register has one box per day, so a day whose halves agree is
 * written as that code, a half day worked as `HD` (half present, half absent), and any other mix as
 * both codes, `P/L`. Half days count as halves everywhere.
 */

import type { EmployeeSwipeDay } from '../greythr';
import { daysIn, pad } from './dates.ts';

/** Present, absent, weekly off, paid holiday, paid leave. */
export const DAY_CODES = ['P', 'A', 'WO', 'H', 'L'] as const;
export type DayCode = (typeof DAY_CODES)[number];
export const DAY_CODE_LABEL: Record<DayCode, string> = { P: 'Present', A: 'Absent', WO: 'Weekly off', H: 'Paid holiday', L: 'Paid leave' };

/** greytHR's codes → the registers'. Settings can add to or change these. */
export const DEFAULT_ATTENDANCE_MAP: Record<string, DayCode> = { P: 'P', OD: 'P', A: 'A', WO: 'WO', H: 'H', L: 'L' };

/** The two halves of a register code; both empty when nothing is marked. */
export function halves(code: string): [string, string] {
  if (!code) return ['', ''];
  if (code === 'HD') return ['P', 'A'];
  const [first, second] = code.split('/');
  return [first, second ?? first];
}

export function joinHalves(first: string, second: string): string {
  if (first === second) return first;
  if (!first || !second) return first || second;
  if ((first === 'P' && second === 'A') || (first === 'A' && second === 'P')) return 'HD';
  return `${first}/${second}`;
}

/** What a day can be marked as by hand; a mix of two (`P/L`) can be typed or pasted. */
export const MARK_CODES = ['P', 'HD', 'A', 'WO', 'H', 'L'] as const;
export const MARK_LABEL: Record<(typeof MARK_CODES)[number], string> = { ...DAY_CODE_LABEL, HD: 'Half day' };
/** A register code as this module writes it, or nothing. */
export function isDayMark(code: string): boolean {
  if (!code) return true;
  const [first, second] = halves(code);
  return (DAY_CODES as readonly string[]).includes(first) && (DAY_CODES as readonly string[]).includes(second) && joinHalves(first, second) === code;
}

export type DayCount = Record<DayCode, number> & { marked: number };

/** Days of each code, a half day as 0.5. */
export function countDays(codes: readonly string[]): DayCount {
  const count: DayCount = { P: 0, A: 0, WO: 0, H: 0, L: 0, marked: 0 };
  for (const code of codes) {
    if (code) count.marked += 1;
    for (const half of halves(code)) if (half in count && half !== 'marked') count[half as DayCode] += 0.5;
  }
  return count;
}

/** Days paid for: everything but absence, and for daily wages not the weekly off either. */
export function paidDaysOf(codes: readonly string[], wageType: 'monthly' | 'daily'): number {
  const count = countDays(codes);
  return count.P + count.H + count.L + (wageType === 'daily' ? 0 : count.WO);
}

/**
 * A person's month as greytHR labelled it, one `first|second` per day ('' when there is no record).
 * Stored like this rather than as register codes, so a change to the code settings needs no refetch.
 */
export function rawDays(days: readonly Pick<EmployeeSwipeDay, 'date' | 'session1' | 'session2'>[], month: string): string[] {
  const raw = Array.from({ length: daysIn(month) }, () => '');
  for (const day of days) {
    if (day.date.slice(0, 7) !== month) continue;
    const index = Number(day.date.slice(8, 10)) - 1;
    if (index >= 0 && index < raw.length && (day.session1 || day.session2)) raw[index] = `${day.session1}|${day.session2}`;
  }
  return raw;
}

/** The register's code for each day, plus any greytHR code nothing maps. */
export function dayCodes(raw: readonly string[], map: Record<string, DayCode> = DEFAULT_ATTENDANCE_MAP): { codes: string[]; unknown: string[] } {
  const unknown = new Set<string>();
  const read = (label: string) => {
    if (!label) return '';
    if (Object.hasOwn(map, label)) return map[label];
    unknown.add(label);
    return '';
  };
  const codes = raw.map((day) => { const [first, second = ''] = day.split('|'); return joinHalves(read(first), read(second)); });
  return { codes, unknown: [...unknown].sort() };
}

/** Whether each day of the month falls in the deployment. */
export function windowDays(month: string, period: { from: string; to: string | null }): boolean[] {
  return Array.from({ length: daysIn(month) }, (_, index) => {
    const date = `${month}-${pad(index + 1)}`;
    return date >= period.from && (!period.to || date <= period.to);
  });
}

/** Stretches of a month as [start, end] of 0…1; the whole month is `[[0, 1]]`. */
export type MonthShare = ReadonlyArray<readonly [number, number]>;
export const WHOLE_MONTH: MonthShare = [[0, 1]];

/**
 * The part of a person's month spent on one PO, by paid days, so a salary greytHR pays once is
 * shared between the POs worked on. One stretch ends exactly where the next begins, so the shares of
 * two POs add up to the whole. A month with no paid day is shared by calendar days.
 */
export function monthShare(codes: readonly string[], window: readonly boolean[]): MonthShare {
  if (window.every(Boolean)) return WHOLE_MONTH;
  const total = paidDaysOf(codes, 'monthly');
  const upTo = (day: number) => (total ? paidDaysOf(codes.slice(0, day), 'monthly') / total : day / window.length);
  const share: Array<[number, number]> = [];
  window.forEach((inside, day) => {
    if (!inside) return;
    if (day > 0 && window[day - 1]) share[share.length - 1][1] = upTo(day + 1);
    else share.push([upTo(day), upTo(day + 1)]);
  });
  return share;
}

/** An amount's part for a share, rounded so the shares of a month still add up to the amount. */
export function shareOf(amount: number, share: MonthShare): number {
  if (share.length === 1 && share[0][0] === 0 && share[0][1] === 1) return amount;
  return share.reduce((total, [start, end]) => total + Math.round(amount * end) - Math.round(amount * start), 0);
}
