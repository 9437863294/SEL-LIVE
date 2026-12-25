/**
 * The lines the app writes to its own log for this module, and how they are read back. One line of
 * JSON each: Cloud Run hands them to Cloud Logging, and the hourly collection picks them up by the
 * field `selMonitoring`. Nothing is written to the database for a request, a page or a measure.
 */

import type { RequestKind } from './route-match.ts';
import type { Device, Vital } from './vitals.ts';

export const MARK = 'selMonitoring';

export interface BrowserLine {
  selMonitoring: 'browser';
  client: 'app' | 'web';
  who: string | null;
  device: Device;
  browser: string;
  version: string | null;
  pages: Array<[route: string, views: number]>;
  vitals: Array<[route: string, vital: Vital, value: number]>;
  signIns: [ok: number, failed: number];
}
export interface ErrorLine {
  selMonitoring: 'error';
  type: string;
  text: string;
  stack: string[];
  fingerprint: string;
  route: string;
  method: string | null;
  kind: RequestKind | null;
  /** Thrown out of a request, or caught and written to the log by the app's own code. */
  source: 'request' | 'logged';
  digest: string | null;
}
/** A call as counted between two lines: buckets of `TIME_LAYOUT`. */
export interface CallCounts {
  n: number;
  ok: number;
  auth: number;
  quota: number;
  refused: number;
  failed: number;
  timeouts: number;
  sum: number;
  max: number;
  counts: number[];
  lastOk: number;
  lastFailed: number;
  modules: Record<string, number>;
}
export interface CallsLine {
  selMonitoring: 'calls';
  services: Record<string, CallCounts>;
  database: Record<string, CallCounts>;
  collections: Record<string, { n: number; docs: number; repeated: number; modules: Record<string, number> }>;
}
export interface TracePart {
  name: string;
  type: 'service' | 'database';
  /** Milliseconds after the request began, and how long it took. */
  at: number;
  ms: number;
  ok: boolean;
}
export interface TraceLine {
  selMonitoring: 'trace';
  route: string;
  method: string;
  kind: RequestKind;
  status: number;
  ms: number;
  parts: TracePart[];
  /** Parts beyond the ones listed. */
  more: number;
  database: { n: number; ms: number };
  services: { n: number; ms: number };
  why: 'slow' | 'failed' | 'sample';
}
export type MonitoringLine = BrowserLine | ErrorLine | CallsLine | TraceLine;
