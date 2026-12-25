/** The reports there are, the permissions their content needs, and when a scheduled one is due. */

import type { MonitoringRight } from '../permissions.ts';
import { DAY_MS, addDays, dayKeyOf, dayStartMs, weekdayOf } from '../time.ts';
import type { Every } from './settings.ts';

export type Part = 'health' | 'utilisation' | 'peaks' | 'performance' | 'routes' | 'modules' | 'api' | 'speed' | 'database' | 'network' | 'integrations' | 'errors' | 'incidents' | 'uptime' | 'cost' | 'deployments' | 'security' | 'jobs' | 'capacity' | 'insights';
/** What each part is taken from: whoever may not open that screen does not get the part. */
export const PART_RIGHTS: Record<Part, MonitoringRight> = { health: 'dashboard', utilisation: 'infrastructure', peaks: 'peakLoad', performance: 'performance', routes: 'performance', api: 'performance', modules: 'modules', speed: 'pageSpeed', database: 'database', network: 'network', integrations: 'integrations', errors: 'errors', incidents: 'incidents', uptime: 'uptime', cost: 'billing', deployments: 'deployments', security: 'security', jobs: 'jobs', capacity: 'capacity', insights: 'insights' };

const MANAGEMENT: Part[] = ['health', 'uptime', 'performance', 'peaks', 'utilisation', 'routes', 'errors', 'database', 'incidents', 'cost', 'insights'];
export const REPORT_TYPES = {
  'daily-health': { title: 'Daily system health', parts: MANAGEMENT, usual: 'yesterday' },
  'weekly-infrastructure': { title: 'Weekly infrastructure', parts: MANAGEMENT, usual: '7d' },
  'monthly-performance': { title: 'Monthly cloud performance', parts: MANAGEMENT, usual: 'prevMonth' },
  utilisation: { title: 'Server utilisation', parts: ['utilisation', 'capacity'], usual: '7d' },
  peaks: { title: 'Peak traffic', parts: ['peaks'], usual: '30d' },
  performance: { title: 'Application performance', parts: ['performance', 'routes', 'errors'], usual: '7d' },
  modules: { title: 'Module usage', parts: ['modules'], usual: '30d' },
  api: { title: 'API performance', parts: ['api'], usual: '7d' },
  speed: { title: 'Page speed', parts: ['speed'], usual: '30d' },
  database: { title: 'Database usage', parts: ['database'], usual: '7d' },
  network: { title: 'Network traffic', parts: ['network'], usual: '7d' },
  integrations: { title: 'External integrations', parts: ['integrations'], usual: '7d' },
  errors: { title: 'Errors and incidents', parts: ['errors', 'incidents'], usual: '7d' },
  uptime: { title: 'Downtime and service level', parts: ['uptime'], usual: 'prevMonth' },
  billing: { title: 'Cloud billing', parts: ['cost'], usual: 'prevMonth' },
  deployments: { title: 'Deployment comparison', parts: ['deployments'], usual: '30d' },
  security: { title: 'Security audit', parts: ['security'], usual: '30d' },
  jobs: { title: 'Scheduled jobs', parts: ['jobs'], usual: '7d' },
  capacity: { title: 'Capacity planning', parts: ['capacity'], usual: '90d' },
} as const satisfies Record<string, { title: string; parts: readonly Part[]; usual: string }>;
export type ReportType = keyof typeof REPORT_TYPES;
export const isReportType = (value: unknown): value is ReportType => typeof value === 'string' && Object.hasOwn(REPORT_TYPES, value);

/** A report as data: the page, the workbook, the CSV and the email are all made from this. */
export interface ReportTable {
  columns: Array<{ label: string; right?: boolean }>;
  rows: Array<Array<string | number | null>>;
}
export interface ReportSection {
  part: Part;
  title: string;
  /** Sentences: what the figures say. */
  text: string[];
  figures: Array<{ label: string; value: string; note?: string }>;
  tables: Array<ReportTable & { title: string }>;
  /** One line or set of bars over time, drawn beside the figures it comes from. */
  charts: Array<{ title: string; unit: string; labels: string[]; values: Array<number | null> }>;
}
export interface Report {
  type: ReportType;
  title: string;
  audience: 'management' | 'technical';
  period: string;
  comparedWith: string | null;
  service: string | null;
  environment: string | null;
  project: string | null;
  generatedAt: number;
  generatedBy: string;
  summary: string[];
  sections: ReportSection[];
  /** Parts left out because of permissions, or for want of data. */
  missing: string[];
  sources: string[];
}

/** The period a plan covers when it is sent on `day`, and null on a day it is not due. */
export function duePeriod(every: Every, now: number): { from: number; to: number; key: string } | null {
  const today = dayKeyOf(now);
  const to = dayStartMs(today);
  if (every === 'daily') return { from: to - DAY_MS, to, key: addDays(today, -1) };
  if (every === 'weekly') return weekdayOf(now) === 0 ? { from: to - 7 * DAY_MS, to, key: `w${addDays(today, -7)}` } : null;
  if (!today.endsWith('-01')) return null;
  const last = addDays(today, -1).slice(0, 7);
  return { from: dayStartMs(`${last}-01`), to, key: `m${last}` };
}
