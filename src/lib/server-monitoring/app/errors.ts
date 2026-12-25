/** Groups of the same error: how serious they are, how often they came, and when one opens again. */

import type { ErrorLine } from './lines.ts';
import type { ReopenRule } from '../settings.ts';

export type ErrorStatus = 'open' | 'resolved' | 'ignored';
export const ERROR_STATUSES: Record<ErrorStatus, string> = { open: 'Open', resolved: 'Resolved', ignored: 'Ignored' };
export type ErrorSource = ErrorLine['source'] | 'answer' | 'system';
export const ERROR_SOURCES: Record<ErrorSource, string> = { request: 'Not caught by the app', logged: 'Caught and logged', answer: 'Failed without a reason in the log', system: 'From Google Cloud' };

export type Severity = 'critical' | 'error' | 'warning';
export const SEVERITIES: Record<Severity, string> = { critical: 'Critical', error: 'Error', warning: 'Warning' };
/** The platform complaining is worst; an error a module caught and dealt with is mildest. */
export const severityOf = (source: ErrorSource): Severity => (source === 'system' ? 'critical' : source === 'logged' ? 'warning' : 'error');

export interface ErrorNote {
  id: string;
  at: number;
  byId: string;
  by: string;
  text: string;
}
/** Hour key → how often, and in how many requests. */
export type HourCounts = Record<string, [n: number, requests: number]>;

export interface ErrorGroup {
  id: string;
  project: string;
  service: string;
  fingerprint: string;
  type: string;
  text: string;
  stack: string[];
  route: string;
  method: string | null;
  module: string;
  source: ErrorSource;
  firstSeen: number;
  lastSeen: number;
  firstRevision: string | null;
  lastRevision: string | null;
  trace: string | null;
  status: ErrorStatus;
  assignee: { id: string; name: string } | null;
  notes: ErrorNote[];
  resolvedAt: number | null;
  resolvedRevision: string | null;
  /** Times it came back after being resolved. */
  reopened: number;
  reopenedAt: number | null;
  counts: HourCounts;
  /** Everything before the hours in `counts`. */
  older: [n: number, requests: number];
}

const HOURS_KEPT = 35 * 24;

/**
 * Counts with the hours just read put in place of what was there, so reading an hour twice counts it
 * once. The oldest hours go into one figure when nothing can read them again.
 */
export function replaceHours(group: Pick<ErrorGroup, 'counts' | 'older'>, hours: Iterable<[key: string, count: [number, number] | null]>, oldestKept: string): Pick<ErrorGroup, 'counts' | 'older'> {
  const counts: HourCounts = { ...group.counts };
  for (const [key, count] of hours) {
    if (count) counts[key] = count;
    else delete counts[key];
  }
  const older: [number, number] = [...group.older];
  for (const key of Object.keys(counts)) {
    if (key >= oldestKept) continue;
    older[0] += counts[key][0];
    older[1] += counts[key][1];
    delete counts[key];
  }
  return { counts, older };
}
export const COUNTS_KEPT_MS = HOURS_KEPT * 3_600_000;

export const totalOf = ({ counts, older }: Pick<ErrorGroup, 'counts' | 'older'>): [number, number] => Object.values(counts).reduce<[number, number]>((sum, [n, requests]) => [sum[0] + n, sum[1] + requests], [older[0], older[1]]);

/** Whether a group that was put away is opened by an occurrence at `at` in `revision`. */
export function reopens(group: Pick<ErrorGroup, 'status' | 'resolvedAt' | 'resolvedRevision'>, at: number, revision: string | null, rule: ReopenRule): boolean {
  if (group.status !== 'resolved' || group.resolvedAt === null || at <= group.resolvedAt) return false;
  return rule === 'always' || (rule === 'newVersion' && revision !== null && revision !== group.resolvedRevision);
}
