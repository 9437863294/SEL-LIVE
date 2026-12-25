/** Spending from Google's billing export: what is reported, what is guessed, and what stands out. */

import { oddDays, type DayValue } from './series.ts';

export interface DayCost {
  /** "2026-12-25" */
  day: string;
  services: Record<string, number>;
  /** Credits and discounts, as Google gives them: below zero. */
  credits: number;
  projects: Record<string, number>;
}
export interface CostMonth {
  month: string;
  currency: string;
  days: DayCost[];
  /** The newest entry of the export this was read from. */
  exportedAt: number | null;
  readAt: number;
}
const sum = (values: Iterable<number>) => [...values].reduce((all, value) => all + value, 0);
export const grossOf = (day: DayCost): number => sum(Object.values(day.services));
export const netOf = (day: DayCost): number => grossOf(day) + day.credits;
export const totalOf = (days: readonly DayCost[]): number => sum(days.map(netOf));
export function byName(days: readonly DayCost[], key: 'services' | 'projects'): Array<{ name: string; value: number }> {
  const out = new Map<string, number>();
  for (const day of days) for (const [name, value] of Object.entries(day[key])) out.set(name, (out.get(name) ?? 0) + value);
  return [...out].map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value);
}

const daysIn = (month: string) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
/**
 * The month as it would end if its other days cost what the last seven whole ones did. Google adds to
 * a day for up to two days after it, so the newest two are not taken as whole. Null under three days.
 */
export function monthEnd(month: string, days: readonly DayCost[], today: string): { value: number; from: number } | null {
  const own = days.filter((day) => day.day.startsWith(month));
  const whole = days.filter((day) => day.day < today).slice(0, -1).slice(-7);
  if (whole.length < 3) return null;
  const usual = totalOf(whole) / whole.length;
  const known = own.filter((day) => whole.some((item) => item.day >= day.day));
  return { value: totalOf(known) + usual * (daysIn(month) - known.length), from: whole.length };
}

export const dayValues = (days: readonly DayCost[], at: (day: string) => number): DayValue[] => days.map((day) => ({ t: at(day.day), value: netOf(day) }));
/** Days half as dear again as usual, and by an amount worth looking at: a twentieth of the month's usual. */
export const dearDays = (days: readonly DayValue[], factor = 1.5) => {
  const mean = days.length ? sum(days.map((day) => day.value)) / days.length : 0;
  return oddDays(days, factor, mean * Math.min(0.25, (factor - 1) / 2));
};

/** What this module costs at most: everything the project spends on the services it asks. */
export const MONITORING_SERVICES = /^(?:Cloud Monitoring|Cloud Logging|Cloud Trace|BigQuery|Cloud Scheduler|Stackdriver.*)$/;
/** gcp_billing_export_v1_XXXXXX_XXXXXX_XXXXXX, the standard export; the detailed one has the same columns and more. */
export const BILLING_TABLE = /^[a-z][a-z0-9-]{4,28}[a-z0-9]\.\w{1,200}\.gcp_billing_export(?:_resource)?_v1_[0-9A-F_]{10,40}$/;
