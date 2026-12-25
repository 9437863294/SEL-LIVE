import 'server-only';

/**
 * The scheduled jobs. Each may run twice, late, or after days of silence and still leave the same
 * documents: what to collect follows from the checkpoint and the clock, never from the schedule.
 */

import { randomUUID } from 'node:crypto';

import { MONITORING_COLLECTIONS as C } from '../collections';
import { GOOGLE_RETENTION_DAYS, type ResourceKind } from '../metrics';
import { DAY_MS, HOUR_MS, addDays, dayKeyOf, dayStartMs, floorDay, floorHour } from '../time';
import type { MonitoringSettings } from '../settings';
import type { CollectionRun, Resource } from '../types';
import { hasReports, newParts } from '../app/tally';
import { readApp } from './app-collector';
import { LOG_PARTS, readAppCheckpoint, rebuildAppDay, saveAppCheckpoint, writeAppHours } from './app-store';
import { blocking, inTurns, readMetrics, rebuildDay, storeReading, type Found } from './collector';
import { runAlerts } from './alert-engine';
import { removeOldErrors, storeErrors } from './error-store';
import { asGoogleError, providers } from './google';
import { alertRunRef, sendReports } from './ops-lists';
import { collectSecurity, syncCost, syncBuilds, syncOperations } from './ops-sync';
import { buildReport } from './report-builder';
import { sessionHour, sessionsOwner } from './sessions';
import { db, dropLease, loadSettings, projectsOf, readCheckpoint, readResources, removeOld, saveCheckpoint, takeLease, type Checkpoint } from './store';

/** Hours read again on every run, for figures Google received late. */
export const LATE_HOURS = 3;
/** Cloud Run ends a request after five minutes; stop starting new work well before that. */
const BUDGET_MS = 200_000;
/** Going back stops after this many days in a row with nothing in them. */
const EMPTY_DAYS = 5;
const RUNS_KEPT = 12;

export interface JobResult {
  failed: boolean;
  skipped?: string;
  [detail: string]: unknown;
}
interface Run {
  now: number;
  /** False when the time budget is spent. */
  timeLeft: (budget?: number) => boolean;
  /** Renew the lease; false when it was lost to another run. */
  hold: () => Promise<boolean>;
}
interface Seen extends Omit<Found, 'slots'> {
  first: number;
  last: number;
}

const note = (seen: Map<string, Seen>, found: Iterable<Found>) => {
  for (const { slots, ...who } of found) {
    if (!slots.size) continue;
    const times = [...slots.keys()];
    const held = seen.get(who.id);
    seen.set(who.id, { ...who, first: Math.min(...times, held?.first ?? Infinity), last: Math.max(...times, held?.last ?? 0) });
  }
};

/** Record what was seen, and return every resource known in the project. */
async function saveSeen(project: string, seen: Map<string, Seen>): Promise<Array<{ id: string; kind: ResourceKind }>> {
  const { docs } = await db().collection(C.resources).where('project', '==', project).get();
  const known = new Map(docs.map((document) => [document.data().id as string, document.data()]));
  const batch = db().batch();
  for (const { first, last, ...who } of seen.values()) {
    const held = known.get(who.id);
    batch.set(db().collection(C.resources).doc(who.id), { ...who, firstSeenAt: Math.min(first, held?.firstSeenAt ?? Infinity), lastSeenAt: Math.max(last, held?.lastSeenAt ?? 0) }, { merge: true });
    known.set(who.id, who);
  }
  if (seen.size) await batch.commit();
  return [...known.values()].map((resource) => ({ id: resource.id, kind: resource.kind }));
}

async function syncConfigs(resources: readonly Resource[], now: number): Promise<{ synced: number; errors: string[] }> {
  let synced = 0;
  const errors = new Set<string>();
  await inTurns(resources.filter((resource) => resource.kind === 'run'), 3, async ({ id, project, region, name }) => {
    const ref = db().collection(C.resources).doc(id);
    try {
      const config = await providers().resources.service(project, region, name);
      await ref.set({ config, configError: null, syncedAt: now }, { merge: true });
      synced += 1;
    } catch (error) {
      const { message } = asGoogleError(error);
      errors.add(message);
      // The last configuration read stays, with why it is not fresher.
      await ref.set({ configError: message }, { merge: true });
    }
  });
  return { synced, errors: [...errors] };
}

interface ProjectResult {
  project: string;
  hours: number;
  series: number;
  backfilledDays: number;
  error: string | null;
}

async function collectProject(project: string, settings: MonitoringSettings, run: Run): Promise<ProjectResult> {
  const startedAt = Date.now();
  const checkpoint: Checkpoint = { ...(await readCheckpoint(project)), lastAttemptAt: run.now };
  const target = floorHour(run.now);
  const oldest = floorDay(run.now - (GOOGLE_RETENTION_DAYS - 1) * DAY_MS);
  const result: ProjectResult = { project, hours: 0, series: 0, backfilledDays: 0, error: null };
  const seen = new Map<string, Seen>();
  const known = new Map((await readResources(settings)).filter((resource) => resource.project === project).map((resource) => [resource.id, { id: resource.id, kind: resource.kind }]));

  /** One stretch inside a single IST day; false when it must be asked again. */
  const collect = async (from: number, to: number): Promise<{ ok: boolean; empty: boolean }> => {
    const reading = await readMetrics(project, from, to);
    result.series += reading.series;
    const problem = blocking(reading);
    const records = await storeReading(reading, run.now);
    result.hours += records.length;
    note(seen, reading.found.values());
    for (const found of reading.found.values()) known.set(found.id, { id: found.id, kind: found.kind });
    if (records.length) checkpoint.dataFrom = Math.min(checkpoint.dataFrom ?? Infinity, ...records.map((record) => record.hour));
    if (to - dayStartMs(dayKeyOf(from)) === DAY_MS && records.length) await rebuildDay([...known.values()], dayKeyOf(from), run.now);
    if (problem) result.error = problem.message;
    return { ok: !problem, empty: !records.length };
  };

  // Forward: from the last hour collected, a little earlier for late figures, up to this hour.
  const start = checkpoint.forwardTo === null ? floorDay(target - DAY_MS) : Math.max(oldest, Math.min(checkpoint.forwardTo, target) - LATE_HOURS * HOUR_MS);
  checkpoint.backfillFrom ??= start;
  let held = true;
  let caughtUp = start >= target;
  for (let from = start; from < target; ) {
    held = await run.hold();
    if (!held || !run.timeLeft()) break;
    const to = Math.min(floorDay(from) + DAY_MS, target);
    if (!(await collect(from, to)).ok) break;
    checkpoint.forwardTo = to;
    from = to;
    caughtUp = to === target;
  }
  if (caughtUp) checkpoint.lastSuccessAt = run.now;

  // Then back, a day at a time, as far as Google still holds anything.
  while (caughtUp && !checkpoint.backfillDone && held && run.timeLeft()) {
    const to: number = checkpoint.backfillFrom;
    if (to <= oldest) {
      checkpoint.backfillDone = true;
      break;
    }
    held = await run.hold();
    if (!held) break;
    const { ok, empty } = await collect(to - DAY_MS, to);
    if (!ok) break;
    checkpoint.backfillFrom = to - DAY_MS;
    checkpoint.emptyDays = empty ? checkpoint.emptyDays + 1 : 0;
    if (checkpoint.emptyDays >= EMPTY_DAYS) checkpoint.backfillDone = true;
    result.backfilledDays += 1;
  }

  if (!held) return { ...result, error: 'Another run took over.' };
  await saveSeen(project, seen);
  checkpoint.lastError = result.error;
  checkpoint.runs = [runOf('hourly-summary', startedAt, run.now, result), ...checkpoint.runs].slice(0, RUNS_KEPT);
  await saveCheckpoint(project, checkpoint);
  return result;
}

/* ── the app itself, from its log ────────────────────────────────────────────────────────────── */

/** Google Cloud keeps these logs thirty days unless told otherwise. */
const LOG_DAYS = 30;
/** Cloud Logging answers 60 lists a minute for the whole project; half of them are left to others. */
const PAUSE_MS = 1000;
const PAGES_A_CHUNK = 25;
const PAGES_A_RUN = 90;
const CHUNK_MS = 6 * HOUR_MS;
/** A chunk may take two minutes, and the request ends after five. */
const LAST_START_MS = 150_000;

/** The part of the day ending at `to` that is read at once. */
const chunkStart = (to: number, floor: number) => Math.max(floor, floorDay(to - 1), to - CHUNK_MS);

async function collectApp(project: string, settings: MonitoringSettings, run: Run): Promise<ProjectResult> {
  const startedAt = Date.now();
  const checkpoint: Checkpoint = { ...(await readAppCheckpoint(project)), lastAttemptAt: run.now };
  const target = floorHour(run.now);
  const oldest = floorDay(run.now - (LOG_DAYS - 1) * DAY_MS);
  const result: ProjectResult = { project, hours: 0, series: 0, backfilledDays: 0, error: null };
  const services = new Set((await readResources(settings)).filter((resource) => resource.project === project && resource.kind === 'run').map((resource) => resource.id));
  let pages = PAGES_A_RUN;
  /** Said on the screens, but no failure: asking again would read no more. */
  let note: string | null = null;
  const more = () => pages > 0 && run.timeLeft(LAST_START_MS);

  const rebuild = async (day: number) => {
    for (const id of services) await rebuildAppDay(id, dayKeyOf(day), run.now);
  };
  /** Read `[from, to)` and keep its whole hours. Answers how far that got, or null when Google failed. */
  const seen = new Map<string, Seen>();
  const collect = async (from: number, to: number, forward: boolean): Promise<{ to: number; empty: boolean } | null> => {
    const reading = await readApp(project, from, to, { most: PAGES_A_CHUNK, pause: () => new Promise((resolve) => setTimeout(resolve, PAUSE_MS)) });
    pages -= reading.pages;
    result.series += reading.entries;
    if (reading.error) {
      result.error = reading.error.message;
      return null;
    }
    // One hour too full to be read whole is kept as far as it was read, or nothing after it ever would be.
    const reached = reading.readTo >= to ? to : Math.max(from + HOUR_MS, floorHour(reading.readTo));
    if (reading.readTo < Math.min(to, from + HOUR_MS)) note = 'An hour held more log entries than are read at once, so its figures are too low.';
    // Before the history starts, nothing means nothing was kept. After it, it means nothing happened.
    if (!reading.entries && !(forward && checkpoint.dataFrom !== null)) {
      checkpoint.silent = [...(checkpoint.silent ?? []), { from, to: reached }];
      return { to: reached, empty: true };
    }
    const hours = Array.from({ length: (reached - from) / HOUR_MS }, (_, i) => from + i * HOUR_MS);
    for (const { id, name, region } of reading.services.values()) {
      services.add(id);
      const held = seen.get(id);
      seen.set(id, { id, project, kind: 'run', name, region, first: Math.min(from, held?.first ?? Infinity), last: Math.max(reached, held?.last ?? 0) });
    }
    for (const id of services) {
      const service = reading.services.get(id);
      // An hour without a request was still measured: it is kept as an hour of nothing.
      await writeAppHours(id, new Map(hours.map((hour) => [hour, service?.stretches.get(hour) ?? newParts()])), LOG_PARTS, run.now);
      if (service) await storeErrors(project, service, hours, settings, run.now);
    }
    result.hours += hours.length;
    const reported = hours.find((hour) => [...reading.services.values()].some((service) => hasReports(service.stretches.get(hour))));
    if (reported !== undefined) checkpoint.reportsFrom = Math.min(checkpoint.reportsFrom ?? Infinity, reported);
    checkpoint.dataFrom = Math.min(checkpoint.dataFrom ?? Infinity, from);
    // The history goes back further than the silence did: those hours were quiet, not missing.
    const quiet = (checkpoint.silent ?? []).filter((stretch) => stretch.from >= from);
    if (quiet.length) {
      const still = quiet.flatMap((stretch) => Array.from({ length: (stretch.to - stretch.from) / HOUR_MS }, (_, i) => stretch.from + i * HOUR_MS));
      for (const id of services) await writeAppHours(id, new Map(still.map((hour) => [hour, newParts()])), LOG_PARTS, run.now);
      for (const day of new Set(still.map(floorDay))) if (day + DAY_MS <= target && day !== floorDay(from)) await rebuild(day);
      checkpoint.silent = checkpoint.silent!.filter((stretch) => stretch.from < from);
    }
    return { to: reached, empty: false };
  };
  const start = checkpoint.forwardTo === null ? floorDay(target - 1) : Math.max(oldest, Math.min(checkpoint.forwardTo, target) - HOUR_MS);
  checkpoint.backfillFrom ??= start;
  let held = true;
  let at = start;
  while (at < target && more()) {
    held = await run.hold();
    if (!held) break;
    const done = await collect(at, Math.min(at + CHUNK_MS, floorDay(at) + DAY_MS, target), true);
    if (!done) break;
    at = done.to;
    checkpoint.forwardTo = Math.max(at, checkpoint.forwardTo ?? 0);
    if (at === floorDay(at)) await rebuild(at - DAY_MS);
  }
  const caughtUp = at >= target;
  if (caughtUp) checkpoint.lastSuccessAt = run.now;

  while (caughtUp && !checkpoint.backfillDone && held && more()) {
    const to: number = checkpoint.backfillFrom;
    if (to <= oldest) {
      checkpoint.backfillDone = true;
      break;
    }
    held = await run.hold();
    if (!held) break;
    const from = chunkStart(to, oldest);
    const done = await collect(from, to, false);
    if (!done) break;
    checkpoint.backfillFrom = from;
    if (from === floorDay(from)) {
      await rebuild(from);
      result.backfilledDays += 1;
      checkpoint.emptyDays = done.empty ? checkpoint.emptyDays + 1 : 0;
      if (checkpoint.emptyDays >= EMPTY_DAYS) checkpoint.backfillDone = true;
    }
  }

  if (!held) return { ...result, error: 'Another run took over.' };
  await saveSeen(project, seen);
  checkpoint.lastError = result.error ?? note;
  checkpoint.runs = [runOf('app-hourly', startedAt, run.now, result), ...checkpoint.runs].slice(0, RUNS_KEPT);
  await saveAppCheckpoint(project, checkpoint);
  return result;
}

async function collectSessions(project: string, now: number): Promise<string | null> {
  try {
    const hour = floorHour(now) - HOUR_MS;
    await writeAppHours(sessionsOwner(project), new Map([[hour, { sessions: await sessionHour(hour) }]]), ['sessions'], now);
    if (floorHour(now) === floorDay(now)) await rebuildAppDay(sessionsOwner(project), dayKeyOf(hour), now);
    return null;
  } catch (error) {
    return error instanceof Error ? error.name : 'unknown';
  }
}

const runOf = (job: string, startedAt: number, at: number, result: ProjectResult): CollectionRun => ({ job, at, ms: Date.now() - startedAt, ok: !result.error, hours: result.hours, series: result.series, error: result.error });

async function hourly(run: Run): Promise<JobResult> {
  const settings = await loadSettings();
  const projects: ProjectResult[] = [];
  for (const { id } of projectsOf(settings)) projects.push(await collectProject(id, settings, run));
  const own = projectsOf(settings)[0]?.id;
  const security: Array<string | null> = [];
  for (const { id } of projectsOf(settings)) security.push(await collectSecurity(id, run.now));
  // Sessions first: they can only be counted now, while the log waits.
  const sessions = own ? await collectSessions(own, run.now) : null;
  const app: ProjectResult[] = [];
  for (const { id } of projectsOf(settings)) app.push(await collectApp(id, settings, run));
  // What is live now, and whether the last build failed, must not wait for the next sync of everything.
  const fresh = (await readResources(settings)).filter((resource) => (!resource.syncedAt && !resource.configError) || (resource.syncedAt !== null && (resource.lastSeenAt ?? 0) > run.now - DAY_MS));
  for (const { id } of projectsOf(settings)) await syncBuilds(id, settings, run.now);
  const sync = await syncConfigs(fresh, run.now);
  return { failed: !projects.length || [...projects, ...app].some((project) => project.error) || sessions !== null, projects, app, sessions, security: security.filter(Boolean), synced: sync.synced, ...(projects.length ? {} : { error: 'No project to read.' }) };
}

/** Read yesterday whole once more, when nothing can still be on its way, and work the day out again. */
async function daily(run: Run): Promise<JobResult> {
  const settings = await loadSettings();
  const day = addDays(dayKeyOf(run.now), -1);
  const from = dayStartMs(day);
  const projects: ProjectResult[] = [];
  for (const { id: project } of projectsOf(settings)) {
    const startedAt = Date.now();
    if (!(await run.hold())) return { failed: true, day, projects, error: 'Another run took over.' };
    const reading = await readMetrics(project, from, from + DAY_MS);
    const records = await storeReading(reading, run.now);
    const seen = new Map<string, Seen>();
    note(seen, reading.found.values());
    const resources = await saveSeen(project, seen);
    await rebuildDay(resources, day, run.now);
    for (const id of [...resources.filter((resource) => resource.kind === 'run').map((resource) => resource.id), sessionsOwner(project)]) await rebuildAppDay(id, day, run.now);
    const result: ProjectResult = { project, hours: records.length, series: reading.series, backfilledDays: 0, error: blocking(reading)?.message ?? null };
    projects.push(result);
    const checkpoint = await readCheckpoint(project);
    await saveCheckpoint(project, { ...checkpoint, runs: [runOf('daily-summary', startedAt, run.now, result), ...checkpoint.runs].slice(0, RUNS_KEPT) });
  }
  // The bill is the first project's to ask for: one export holds all of them.
  const payer = projectsOf(settings)[0]?.id;
  const cost = payer ? await syncCost(payer, settings, run.now) : null;
  return { failed: projects.some((project) => project.error), day, projects, cost };
}

/** Security events are kept for more than a year, whatever is set for figures. */
const SECURITY_DAYS = 400;
async function removeWhere(collection: 'alerts' | 'security', field: string, before: number): Promise<number> {
  const { docs } = await db().collection(C[collection]).where(field, '>', 0).where(field, '<', before).limit(300).get();
  if (!docs.length) return 0;
  const batch = db().batch();
  for (const document of docs) batch.delete(document.ref);
  await batch.commit();
  return docs.length;
}

async function alerts(run: Run): Promise<JobResult> {
  const { failed, ...result } = await runAlerts(run.now);
  await alertRunRef().set({ at: run.now, looked: result.looked });
  return { failed, ...result };
}

async function reports(run: Run): Promise<JobResult> {
  const { skipped, ...result } = await sendReports((plan, query, person, rights) => buildReport(plan.type, query, plan.audience, rights, person.name, run.now), run.now, run.timeLeft);
  // A failure makes Cloud Scheduler ask again, and whoever was sent one is not sent another.
  return { failed: result.cut || result.problems.length > 0, already: skipped, ...result };
}

async function cleanup(run: Run): Promise<JobResult> {
  const { retention } = await loadSettings();
  const hourlyBefore = floorDay(run.now - retention.hourlyDays * DAY_MS);
  const dailyBefore = floorDay(run.now - retention.dailyDays * DAY_MS);
  return { failed: false, hourly: await removeOld('hourly', hourlyBefore, 6000), daily: await removeOld('daily', dailyBefore, 1500), appHourly: await removeOld('appHourly', hourlyBefore, 6000), appDaily: await removeOld('appDaily', dailyBefore, 1500), alerts: await removeWhere('alerts', 'clearedAt', dailyBefore), security: await removeWhere('security', 'at', run.now - SECURITY_DAYS * DAY_MS), errors: await removeOldErrors(run.now - retention.errorDays * DAY_MS, 300) };
}

async function resourceSync(run: Run): Promise<JobResult> {
  const recent = (await readResources(await loadSettings())).filter((resource) => (resource.lastSeenAt ?? 0) > run.now - 30 * DAY_MS);
  const { synced, errors } = await syncConfigs(recent, run.now);
  const settings = await loadSettings();
  const operations: Record<string, Record<string, string | null>> = {};
  // What is not permitted is said on its screen; it is no reason to repeat the job.
  for (const { id } of projectsOf(settings)) operations[id] = await syncOperations(id, settings, run.now);
  return { failed: errors.length > 0, synced, errors, operations };
}

/** The jobs there are, and the lease each needs: the two that collect never run side by side. */
export const MONITORING_JOBS = {
  'hourly-summary': { lease: 'collect', work: hourly },
  'daily-summary': { lease: 'collect', work: daily },
  cleanup: { lease: 'cleanup', work: cleanup },
  alerts: { lease: 'alerts', work: alerts },
  'daily-report': { lease: 'reports', work: reports },
  'resource-sync': { lease: 'resources', work: resourceSync },
} as const;
export type MonitoringJob = keyof typeof MONITORING_JOBS;
export const isMonitoringJob = (name: string): name is MonitoringJob => Object.hasOwn(MONITORING_JOBS, name);

export async function runMonitoringJob(job: MonitoringJob, now: number): Promise<JobResult> {
  // A development server is usually connected to the production database.
  if (process.env.NODE_ENV === 'development' && !process.env.FIRESTORE_EMULATOR_HOST) return { failed: true, skipped: 'A development server does not collect.' };
  const { lease, work } = MONITORING_JOBS[job];
  const holder = randomUUID();
  const startedAt = Date.now();
  if (!(await takeLease(lease, holder, now))) return { failed: false, skipped: 'Another run is still working.' };
  try {
    return await work({ now, timeLeft: (budget = BUDGET_MS) => Date.now() - startedAt < budget, hold: () => takeLease(lease, holder, now + (Date.now() - startedAt)) });
  } finally {
    await dropLease(lease, holder);
  }
}
