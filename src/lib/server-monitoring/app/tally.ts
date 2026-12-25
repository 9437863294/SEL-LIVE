/**
 * What is kept of an hour of the app itself: totals by route, page speed, use, outside services and
 * errors. An hour is read from the logs as a whole and written over, never added to, so collecting it
 * twice changes nothing. Hours are folded into days and periods with the same functions.
 *
 * Every table has a most number of rows; what comes after goes into one row named "(other)", so the
 * totals stay whole.
 */

import { mean, mergeHistograms, percentile, upperBound, type Histogram, type Layout } from '../histogram.ts';

/** One layout for every time this module measures itself, so any two can be added up. 4 ms to over a minute, each bucket a quarter wider. */
export const TIME_LAYOUT: Layout = { t: 'exp', n: 45, growth: 1.25, scale: 4 };
export const SHIFT_LAYOUT: Layout = { t: 'exact', bounds: [0.01, 0.025, 0.05, 0.075, 0.1, 0.15, 0.2, 0.25, 0.35, 0.5, 0.75, 1, 2] };
export const OTHER = '(other)';

const bucketOf = (layout: Layout, value: number): number => {
  if (layout.t === 'exact') {
    const at = layout.bounds.findIndex((bound) => value < bound);
    return at < 0 ? layout.bounds.length : at;
  }
  if (layout.t !== 'exp' || value < layout.scale) return 0;
  let at = Math.min(layout.n + 1, Math.floor(Math.log(value / layout.scale) / Math.log(layout.growth)) + 1);
  // The logarithm may land a hair off at a boundary.
  while (at <= layout.n && value >= upperBound(layout, at)) at += 1;
  return at;
};

/** Times or shifts: how many fell in each bucket, their sum and the highest. */
export interface Spread {
  n: number;
  sum: number;
  max: number;
  counts: number[];
}
export const newSpread = (): Spread => ({ n: 0, sum: 0, max: 0, counts: [] });
export function addTo(spread: Spread, value: number, layout: Layout = TIME_LAYOUT): void {
  const at = bucketOf(layout, value);
  while (spread.counts.length <= at) spread.counts.push(0);
  spread.counts[at] += 1;
  spread.n += 1;
  spread.sum += value;
  spread.max = Math.max(spread.max, value);
}
const histogram = (spread: Spread, layout: Layout): Histogram => ({ count: spread.n, sum: spread.sum, parts: spread.n ? [{ layout, counts: spread.counts }] : [] });
export const mergeSpread = (a: Spread, b: Spread, layout: Layout = TIME_LAYOUT): Spread => ({
  n: a.n + b.n,
  sum: a.sum + b.sum,
  max: Math.max(a.max, b.max),
  counts: mergeHistograms(histogram(a, layout), histogram(b, layout)).parts[0]?.counts ?? [],
});
/** A percentile, never above the highest value seen. Null where nothing was measured. */
export const quantile = (spread: Spread, q: number, layout: Layout = TIME_LAYOUT): number | null => {
  const value = percentile(histogram(spread, layout), q);
  return value === null ? null : Math.min(value, spread.max);
};
export const average = (spread: Spread): number | null => mean({ count: spread.n, sum: spread.sum, parts: [] });

/* ── requests ────────────────────────────────────────────────────────────────────────────────── */

export interface RequestTally {
  n: number;
  s2: number;
  s3: number;
  s4: number;
  s5: number;
  timeouts: number;
  /** Answered 401 or 403. */
  denied: number;
  bytes: number;
  /** Requests whose size is known. */
  sized: number;
  time: Spread;
}
export const newRequests = (): RequestTally => ({ n: 0, s2: 0, s3: 0, s4: 0, s5: 0, timeouts: 0, denied: 0, bytes: 0, sized: 0, time: newSpread() });
export function countRequest(tally: RequestTally, status: number, ms: number | null, bytes: number | null): void {
  tally.n += 1;
  if (status >= 500) tally.s5 += 1;
  else if (status >= 400) tally.s4 += 1;
  else if (status >= 300) tally.s3 += 1;
  else tally.s2 += 1;
  if (status === 504 || status === 408) tally.timeouts += 1;
  if (status === 401 || status === 403) tally.denied += 1;
  if (bytes !== null) {
    tally.bytes += bytes;
    tally.sized += 1;
  }
  if (ms !== null) addTo(tally.time, ms);
}
const mergeRequests = (a: RequestTally, b: RequestTally): RequestTally => ({ n: a.n + b.n, s2: a.s2 + b.s2, s3: a.s3 + b.s3, s4: a.s4 + b.s4, s5: a.s5 + b.s5, timeouts: a.timeouts + b.timeouts, denied: a.denied + b.denied, bytes: a.bytes + b.bytes, sized: a.sized + b.sized, time: mergeSpread(a.time, b.time) });

/* ── how many people ─────────────────────────────────────────────────────────────────────────── */

/**
 * People, counted without keeping who: each sets one of 4,096 marks, and how many marks are still
 * unset tells how many people there were (linear counting; within about 2% for a thousand people).
 * Marks of two hours laid over each other count somebody seen in both once.
 */
export type Marks = number[];
export const MARKS = 4096;
export const markOf = (who: string): number => Number.parseInt(who.slice(-8), 16) % MARKS;
export const mark = (marks: Marks, who: string): void => {
  const at = markOf(who);
  if (Number.isFinite(at) && !marks.includes(at)) marks.push(at);
};
export const mergeMarks = (a: Marks, b: Marks): Marks => [...new Set([...a, ...b])];
export const people = (marks: Marks): number => (marks.length >= MARKS ? MARKS * 9 : Math.round(-MARKS * Math.log(1 - marks.length / MARKS)));

/* ── one hour ────────────────────────────────────────────────────────────────────────────────── */

export interface VitalTally {
  good: number;
  fair: number;
  poor: number;
  spread: Spread;
}
export interface UseTally {
  views: number;
  web: number;
  app: number;
  people: Marks;
}
export interface ServiceTally {
  n: number;
  ok: number;
  auth: number;
  quota: number;
  refused: number;
  failed: number;
  timeouts: number;
  time: Spread;
  lastOk: number;
  lastFailed: number;
  /** Calls by the module whose request made them. */
  modules: Record<string, number>;
}
export interface ErrorTally {
  n: number;
  /** Requests it happened in. */
  requests: number;
  first: number;
  last: number;
}
export interface SessionTally {
  active: number;
  started: number;
  ended: number;
  people: Marks;
  app: number;
  web: number;
  devices: Record<string, number>;
  /** People by department. */
  departments: Record<string, Marks>;
  /** Minutes a session that ended had lasted. */
  minutes: Spread;
}

/** Reads of one Firestore collection by the server, as the app's own tracker saw them. */
export interface CollectionTally {
  n: number;
  /** Documents returned; a read that found nothing is billed as one. */
  docs: number;
  /** Reads after the fifth of the same collection within one request. */
  repeated: number;
  modules: Record<string, number>;
}
/** Runs of one scheduled job. */
export interface JobTally {
  n: number;
  failed: number;
  /** Turned away: no secret, or a wrong one. */
  denied: number;
  time: Spread;
  lastOk: number;
  lastFailed: number;
  /** Start, milliseconds and status of the newest runs, oldest first. */
  runs: Array<{ at: number; ms: number; status: number }>;
}
export const RUNS_KEPT = 60;

/** The parts an hour is stored in: a screen reads only the parts it draws. */
export interface Parts {
  /** "api|GET|/api/hr/employees" → its requests. */
  requests: Record<string, RequestTally>;
  /** Requests by Cloud Run revision. */
  revisions: Record<string, RequestTally>;
  /** "route|/hr", "device|Mobile", "browser|Chrome", "version|x", "all|" and a measure: "all||LCP". */
  speed: Record<string, VitalTally>;
  /** By module. */
  use: Record<string, UseTally>;
  signIns: Record<'ok' | 'failed', number>;
  services: Record<string, ServiceTally>;
  /** Firestore calls of the server, by operation and by module. */
  database: Record<string, ServiceTally>;
  collections: Record<string, CollectionTally>;
  /** By the address the schedule calls. */
  jobs: Record<string, JobTally>;
  errors: Record<string, ErrorTally>;
  sessions: SessionTally | null;
}
export type Part = 'requests' | 'speed' | 'use' | 'services' | 'errors' | 'jobs' | 'sessions';
/** Which fields make up a stored part. */
export const PART_FIELDS = { requests: ['requests', 'revisions'], speed: ['speed'], use: ['use', 'signIns'], services: ['services', 'database', 'collections'], errors: ['errors'], jobs: ['jobs'], sessions: ['sessions'] } as const satisfies Record<Part, ReadonlyArray<keyof Parts>>;
export const PARTS = Object.keys(PART_FIELDS) as Part[];
export const MOST: Record<'requests' | 'speed' | 'services' | 'errors' | 'use' | 'revisions' | 'collections' | 'jobs', number> = { collections: 200, jobs: 100, requests: 700, speed: 900, services: 60, errors: 250, use: 80, revisions: 30 };

export const newParts = (): Parts => ({ requests: {}, revisions: {}, speed: {}, use: {}, signIns: { ok: 0, failed: 0 }, services: {}, database: {}, collections: {}, jobs: {}, errors: {}, sessions: null });
export const newCollection = (): CollectionTally => ({ n: 0, docs: 0, repeated: 0, modules: {} });
export const newJob = (): JobTally => ({ n: 0, failed: 0, denied: 0, time: newSpread(), lastOk: 0, lastFailed: 0, runs: [] });
export const newService = (): ServiceTally => ({ n: 0, ok: 0, auth: 0, quota: 0, refused: 0, failed: 0, timeouts: 0, time: newSpread(), lastOk: 0, lastFailed: 0, modules: {} });
export const newUse = (): UseTally => ({ views: 0, web: 0, app: 0, people: [] });
export const newVital = (): VitalTally => ({ good: 0, fair: 0, poor: 0, spread: newSpread() });
export const newSessions = (): SessionTally => ({ active: 0, started: 0, ended: 0, people: [], app: 0, web: 0, devices: {}, departments: {}, minutes: newSpread() });

/** Whether anything in it came from browsers or the tracker, and not from Google's log of requests. */
export const hasReports = (parts: Partial<Parts> | null | undefined): boolean => [parts?.use, parts?.speed, parts?.services, parts?.database].some((table) => table !== undefined && Object.keys(table).length > 0);

/** The row, or the one for everything beyond the most a table may hold. */
export function rowOf<T>(table: Record<string, T>, key: string, most: number, make: () => T, other = OTHER): T {
  if (Object.hasOwn(table, key)) return table[key];
  const name = Object.keys(table).length >= most ? other : key;
  if (!Object.hasOwn(table, name)) table[name] = make();
  return table[name];
}

const addNumbers = <K extends string>(a: Record<K, number>, b: Record<K, number>): Record<K, number> => {
  const out = { ...a };
  for (const [key, value] of Object.entries(b) as Array<[K, number]>) out[key] = (out[key] ?? 0) + value;
  return out;
};
const mergeTable = <T>(a: Record<string, T>, b: Record<string, T>, merge: (x: T, y: T) => T): Record<string, T> => {
  const out = { ...a };
  for (const [key, value] of Object.entries(b)) out[key] = Object.hasOwn(out, key) ? merge(out[key], value) : value;
  return out;
};
const speedLayout = (key: string): Layout => (key.endsWith('|CLS') ? SHIFT_LAYOUT : TIME_LAYOUT);
const mergeSpeed = (a: Parts['speed'], b: Parts['speed']): Parts['speed'] => {
  const out = { ...a };
  for (const [key, value] of Object.entries(b)) {
    const held = out[key];
    out[key] = held ? { good: held.good + value.good, fair: held.fair + value.fair, poor: held.poor + value.poor, spread: mergeSpread(held.spread, value.spread, speedLayout(key)) } : value;
  }
  return out;
};
export const layoutOf = speedLayout;
export const mergeService = (a: ServiceTally, b: ServiceTally): ServiceTally => ({ n: a.n + b.n, ok: a.ok + b.ok, auth: a.auth + b.auth, quota: a.quota + b.quota, refused: a.refused + b.refused, failed: a.failed + b.failed, timeouts: a.timeouts + b.timeouts, time: mergeSpread(a.time, b.time), lastOk: Math.max(a.lastOk, b.lastOk), lastFailed: Math.max(a.lastFailed, b.lastFailed), modules: addNumbers(a.modules, b.modules) });
export const mergeCollection = (a: CollectionTally, b: CollectionTally): CollectionTally => ({ n: a.n + b.n, docs: a.docs + b.docs, repeated: a.repeated + b.repeated, modules: addNumbers(a.modules, b.modules) });
export const mergeJob = (a: JobTally, b: JobTally): JobTally => ({ n: a.n + b.n, failed: a.failed + b.failed, denied: a.denied + b.denied, time: mergeSpread(a.time, b.time), lastOk: Math.max(a.lastOk, b.lastOk), lastFailed: Math.max(a.lastFailed, b.lastFailed), runs: [...a.runs, ...b.runs].sort((x, y) => x.at - y.at).slice(-RUNS_KEPT) });
const mergeUse = (a: UseTally, b: UseTally): UseTally => ({ views: a.views + b.views, web: a.web + b.web, app: a.app + b.app, people: mergeMarks(a.people, b.people) });
const mergeErrors = (a: ErrorTally, b: ErrorTally): ErrorTally => ({ n: a.n + b.n, requests: a.requests + b.requests, first: Math.min(a.first, b.first), last: Math.max(a.last, b.last) });
/** Active sessions cannot be added up over hours: the highest hour is kept. */
const mergeSessions = (a: SessionTally | null, b: SessionTally | null): SessionTally | null =>
  !a || !b
    ? (a ?? b)
    : { active: Math.max(a.active, b.active), started: a.started + b.started, ended: a.ended + b.ended, people: mergeMarks(a.people, b.people), app: Math.max(a.app, b.app), web: Math.max(a.web, b.web), devices: Object.fromEntries([...new Set([...Object.keys(a.devices), ...Object.keys(b.devices)])].map((key) => [key, Math.max(a.devices[key] ?? 0, b.devices[key] ?? 0)])), departments: mergeTable(a.departments, b.departments, mergeMarks), minutes: mergeSpread(a.minutes, b.minutes) };

export const mergeParts = (list: Iterable<Partial<Parts>>): Parts => {
  let out = newParts();
  for (const item of list) {
    const next = { ...newParts(), ...item };
    out = {
      requests: mergeTable(out.requests, next.requests, mergeRequests),
      revisions: mergeTable(out.revisions, next.revisions, mergeRequests),
      speed: mergeSpeed(out.speed, next.speed),
      use: mergeTable(out.use, next.use, mergeUse),
      signIns: addNumbers(out.signIns, next.signIns),
      services: mergeTable(out.services, next.services, mergeService),
      database: mergeTable(out.database, next.database, mergeService),
      collections: mergeTable(out.collections, next.collections, mergeCollection),
      jobs: mergeTable(out.jobs, next.jobs, mergeJob),
      errors: mergeTable(out.errors, next.errors, mergeErrors),
      sessions: mergeSessions(out.sessions, next.sessions),
    };
  }
  return out;
};

/* ── as stored ───────────────────────────────────────────────────────────────────────────────── */

/** Bucket counts as "3x5,1,,2": runs of a number, empty for zero. Most are zero. */
const packCounts = (counts: number[]): string => counts.map((count) => count || '').join(',');
const unpackCounts = (text: string): number[] => (text === '' ? [] : text.split(',').map(Number));
const round = (value: number) => Math.round(value * 10_000) / 10_000;
const isSpread = (value: object): value is Spread => 'counts' in value && 'max' in value;

/** One part as text: Firestore would index every key of a map. */
export const encodePart = (parts: Partial<Parts>, part: Part): string =>
  JSON.stringify(
    Object.fromEntries(PART_FIELDS[part].map((field) => [field, (parts as Parts)[field]])),
    (_, value: unknown) => (typeof value === 'object' && value !== null && !Array.isArray(value) && isSpread(value) ? { h: [value.n, round(value.sum), round(value.max), packCounts(value.counts)] } : value),
  );
export const decodePart = (text: string): Partial<Parts> =>
  JSON.parse(text, (_, value: unknown) => {
    const packed = typeof value === 'object' && value !== null && 'h' in value && Array.isArray((value as { h: unknown }).h) ? ((value as { h: [number, number, number, string] }).h) : null;
    return packed ? { n: packed[0], sum: packed[1], max: packed[2], counts: unpackCounts(packed[3]) } : value;
  }) as Partial<Parts>;
