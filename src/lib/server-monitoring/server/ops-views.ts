import 'server-only';

/** Database, Scheduled Jobs, Deployments, Uptime, Billing, Security, Insights and Capacity. */

import { emptyPoint, pointOf, type Point } from '../aggregate';
import { moduleOf } from '../app/modules';
import { average, quantile, type JobTally, type Parts } from '../app/tally';
import type { AppMeta } from '../app/views';
import { MONITORING_COLLECTIONS as C } from '../collections';
import { alertKey } from '../ops/alerts';
import { byName, dayValues, dearDays, monthEnd, netOf, totalOf } from '../ops/cost';
import { firstMissed, nextRun, runsBetween } from '../ops/cron';
import { JOB_ROUTES, KNOWN_JOBS } from '../ops/known-jobs';
import { insightsOf, type Facts } from '../ops/insights';
import type { SecurityEvent } from '../ops/security';
import { ahead, trendOf, type DayValue } from '../ops/series';
import { objectiveOf, outagesOf, type UptimeSlot } from '../ops/uptime';
import type { CapacityLine, CapacityView, CollectionRow, CostView, DatabaseView, DeploymentRow, DeploymentsView, InsightsView, JobRow, JobState, JobView, JobsView, OverviewView, SecurityView, UptimeCheck, UptimeView } from '../ops/views';
import { atCeiling, quietWindow, recurringPeaks, spikes, weekProfile } from '../peaks';
import { fullDay, hoursName } from '../format';
import { DAY_MS, HOUR_MS, MINUTE_MS, SLOT_MS, dayKeyOf, dayStartMs, floorDay, floorHour } from '../time';
import type { Meta } from '../types';
import { readRequestKey } from './app-collector';
import { appFrame, loadApp, noteCompleteness, reportsFrom, type AppRow, type AppStretch } from './app-loader';
import { ShortCache } from './cache';
import { compareAround, loadDeployments } from './deployments';
import { loadStretch, type Stretch } from './loader';
import { ownCost, readCopy, readCost, securityRef, type Backups, type Schedules } from './ops-sync';
import { db, namedApart, projectsOf, readHours } from './store';
import { frame, type Frame } from './views';

const answers = new ShortCache<unknown>(20_000, 60);
export const forgetOps = (): void => answers.clear();
const once = <T>(name: string, query: URLSearchParams, fields: string[], make: () => Promise<T>): Promise<T> =>
  answers.get([name, ...['range', 'from', 'to', 'service', ...fields].map((field) => query.get(field) ?? '')].join('|'), make) as Promise<T>;

const load = (f: Frame, from: number, to: number, grain = f.range.grain) => loadStretch(f.scope, from, to, grain, f.recent, f.checkpoint.dataFrom);
const wholeBefore = (f: Frame, stretch: Stretch): Point => {
  const { from, to } = f.range.previous;
  return f.checkpoint.dataFrom !== null && f.checkpoint.dataFrom <= from && stretch.hours.length >= Math.floor((to - from) / HOUR_MS) ? stretch.point : emptyPoint(from);
};
const metaOf = (f: Frame, stretch: Stretch): Meta => {
  const from = Math.max(f.range.from, f.checkpoint.dataFrom ?? f.range.to);
  const hours = Math.ceil((f.range.to - from) / HOUR_MS);
  return { ...f.meta, completeness: hours > 0 ? Math.min(1, stretch.hours.filter((point) => point.t + HOUR_MS > from).length / hours) : null };
};

/* ── database ────────────────────────────────────────────────────────────────────────────────── */

const collectionsOf = (total: Parts): CollectionRow[] =>
  Object.entries(total.collections)
    .map(([name, tally]) => ({ name, n: tally.n, docs: tally.docs, each: tally.docs / tally.n, repeated: tally.repeated, modules: Object.entries(tally.modules).filter(([module]) => module).sort((a, b) => b[1] - a[1]).map(([module]) => module).slice(0, 4) }))
    .sort((a, b) => b.docs - a.docs);
/** Three times the same hour of other days, or more. */
async function readSpikes(f: Frame): Promise<Array<{ t: number; value: number; usual: number }>> {
  const first = floorHour(f.range.from);
  const { hours } = await load(f, first - 14 * DAY_MS, Math.min(f.range.to, floorHour(f.now)), 'hour');
  return spikes(hours.map((hour) => ({ t: hour.t, value: hour.reads })), f.range.from);
}

export const databaseUsage = (query: URLSearchParams, now: number, mayCost: boolean): Promise<DatabaseView> =>
  once('database', query, [String(mayCost)], async () => {
    const [f, app] = await Promise.all([frame(query, now), appFrame(query, now)]);
    const [current, previous, tracked, peaks, today, copy, months] = await Promise.all([load(f, f.range.from, f.range.to), load(f, f.range.previous.from, f.range.previous.to), loadApp(app, ['services'], app.range.from, app.range.to), readSpikes(f), load(f, floorDay(now), now, 'hour'), f.scope.firestore ? readCopy<Backups>('backups', f.scope.firestore.split('~')[0]) : null, mayCost && f.service ? readCost(f.service.project, now, 1) : []]);
    const calls = current.total.sums.calls;
    const connections = current.total.gauges.connections;
    const daily = f.settings.ops.levels.dailyReads;
    const own = copy?.data && f.scope.firestore ? copy.data[f.scope.firestore] : undefined;
    const collections = collectionsOf(tracked.total);
    return {
      meta: metaOf(f, current),
      total: current.point,
      previous: wholeBefore(f, previous),
      rows: current.rows,
      previousRows: previous.rows,
      spikes: peaks.sort((a, b) => b.t - a.t).slice(0, 20),
      answers: calls ? Object.entries(calls.by ?? {}).map(([code, n]) => ({ code: code || 'Not named', n })).sort((a, b) => b.n - a.n) : null,
      connections: connections ? connections.max : null,
      collections: collections.slice(0, 100),
      tracked: reportsFrom(app, tracked.rows) < app.range.to,
      operations: Object.entries(tracked.total.database).map(([name, tally]) => ({ name, n: tally.n, avg: average(tally.time), p95: quantile(tally.time, 0.95), failed: tally.failed + tally.timeouts + tally.auth + tally.quota, refused: tally.refused })).sort((a, b) => b.n - a.n),
      limit: daily ? { daily, today: today.point.reads } : null,
      backups: copy ? { schedules: own?.schedules ?? [], newest: own?.newest ?? null, count: own?.count ?? 0, at: copy.at, error: copy.error } : null,
      cost: months.length && months[0].days.some((day) => Object.keys(day.services).some((name) => /firestore/i.test(name))) ? { value: months[0].days.reduce((sum, day) => sum + Object.entries(day.services).filter(([name]) => /firestore/i.test(name)).reduce((all, [, value]) => all + value, 0), 0), currency: months[0].currency } : null,
      advice: insightsOf({ ...NO_FACTS, service: 'Firestore', period: '', collections: collections.map(({ name, docs, n, repeated }) => ({ name, reads: docs, n, repeated })), readSpikes: peaks.length || null }).filter((item) => item.link === 'database'),
    };
  });

/* ── scheduled jobs ──────────────────────────────────────────────────────────────────────────── */

const IST = 'Asia/Kolkata';
const pathOfUrl = (url: string) => url.replace(/^https?:\/\/[^/]+/, '').replace(/\?.*$/, '');
const protectionOf = (path: string) => JOB_ROUTES.find((route) => route.path === path || (route.path.endsWith('/[job]') && path.startsWith(route.path.slice(0, -5))))?.protection ?? null;
const overlapsIn = (runs: JobTally['runs']) => runs.filter((run, i) => i > 0 && run.at < runs[i - 1].at + runs[i - 1].ms).length;

function jobRows(total: Parts, schedules: Schedules | null, readAt: number, from: number, to: number, now: number): JobRow[] {
  const listed = new Map((schedules?.jobs ?? []).map((job) => [job.name, job]));
  const rows = [...KNOWN_JOBS.map((job) => ({ ...job, zone: IST })), ...[...listed.values()].filter((job) => !KNOWN_JOBS.some((known) => known.name === job.name)).map((job) => ({ name: job.name, path: pathOfUrl(job.url), schedule: job.schedule, zone: job.zone }))];
  return rows.map(({ name, path, schedule: planned, zone: plannedZone }): JobRow => {
    const job = listed.get(name);
    const [schedule, zone] = job ? [job.schedule, job.zone] : [planned, plannedZone];
    const tally = total.jobs[path];
    const runs = tally?.runs ?? [];
    const last = Math.max(job?.lastAttempt ?? 0, runs.at(-1)?.at ?? 0) || null;
    // Whether a run is missing can be said only of the time there are figures for.
    // A job is counted from when it was made: before that, nothing was missed.
    const start = Math.max(from, job?.since ?? 0);
    const dueUntil = (end: number) => (to - from > 40 * DAY_MS ? null : start >= end ? [] : runsBetween(schedule, zone, start, end));
    const [due, dueByNow] = [dueUntil(Math.min(to, now - 10 * MINUTE_MS)), dueUntil(Math.min(to, now))];
    const counted = tally ? tally.n + tally.denied : 0;
    // By when Cloud Scheduler was asked: what it did after that is not known.
    const late = Boolean(job?.enabled) && firstMissed({ schedule, zone, lastAttempt: job!.lastAttempt, since: job!.since }, Math.min(now, readAt) - 10 * MINUTE_MS) !== null;
    const failing = (runs.at(-1)?.status ?? 0) >= 400 || (job?.code ?? 0) !== 0;
    const state: JobState = schedules && !job ? 'missing' : job && !job.enabled ? 'paused' : late ? 'late' : failing ? 'failing' : last ? 'fine' : 'unknown';
    return {
      id: name,
      name,
      path,
      module: moduleOf(path),
      schedule,
      zone,
      state,
      protection: protectionOf(path),
      next: job ? (job.enabled ? job.next : null) : schedules ? null : nextRun(schedule, zone, now),
      last,
      lastOk: tally?.lastOk || null,
      lastFailed: tally?.lastFailed || null,
      runs: tally?.n ?? 0,
      failed: tally?.failed ?? 0,
      denied: tally?.denied ?? 0,
      avg: tally ? average(tally.time) : null,
      p95: tally ? quantile(tally.time, 0.95) : null,
      max: tally?.time.n ? tally.time.max : null,
      // More runs than since it was made: it was changed, and the runs before that cannot be told from those after.
      // Cloud Scheduler says it ran, and the log has none of it: the calls go to another service, and were not missed.
      missed: due && job?.enabled && !(start > from && counted > due.length) && !(counted === 0 && (job.lastAttempt ?? 0) >= from && due.length > 0) ? Math.max(0, due.length - counted) : null,
      extra: dueByNow && job?.enabled && start === from ? Math.max(0, counted - dueByNow.length) : null,
      overlaps: overlapsIn(runs),
      error: job?.code ? `Cloud Scheduler: code ${job.code}` : runs.at(-1) && runs.at(-1)!.status >= 400 ? `Answered with ${runs.at(-1)!.status}` : null,
    };
  });
}
const jobPoints = (rows: readonly AppRow[], pick: (parts: Parts) => JobTally[]) =>
  rows.map(({ t, parts }) => {
    const list = parts ? pick(parts) : [];
    const n = list.reduce((sum, tally) => sum + tally.n, 0);
    const failed = list.reduce((sum, tally) => sum + tally.failed, 0);
    return { t, measured: parts !== null, ok: n - failed, failed, p95: list.length === 1 ? quantile(list[0].time, 0.95) : null };
  });

async function jobsIn(query: URLSearchParams, now: number): Promise<{ meta: AppMeta; current: AppStretch; rows: JobRow[]; copy: { at: number | null; error: string | null } }> {
  const f = await appFrame(query, now);
  const [current, copy] = await Promise.all([loadApp(f, ['jobs'], f.range.from, f.range.to), readCopy<Schedules>('schedules', f.project ?? '-')]);
  const from = Math.max(f.range.from, f.checkpoint.dataFrom ?? f.range.to);
  return { meta: noteCompleteness(f, current), current, rows: jobRows(current.total, copy.data, copy.at ?? now, from, f.range.to, now), copy: { at: copy.at, error: copy.error } };
}
export const jobs = (query: URLSearchParams, now: number): Promise<JobsView> =>
  once('jobs', query, [], async () => {
    const { meta, current, rows, copy } = await jobsIn(query, now);
    const order: Record<JobState, number> = { failing: 0, late: 1, missing: 2, paused: 3, unknown: 4, fine: 5 };
    return { meta, rows: rows.sort((a, b) => order[a.state] - order[b.state] || a.name.localeCompare(b.name)), scheduler: copy, open: JOB_ROUTES.filter((route) => route.protection !== 'closed').map(({ path, protection }) => ({ path, protection })), secretSet: Boolean(process.env.CRON_SECRET), points: jobPoints(current.rows, (parts) => Object.values(parts.jobs)) };
  });
export const jobDetail = (query: URLSearchParams, now: number): Promise<JobView | null> =>
  once('job', query, ['job'], async () => {
    const { meta, current, rows } = await jobsIn(query, now);
    const job = rows.find((row) => row.name === query.get('job'));
    if (!job) return null;
    return { meta, job, secretSet: Boolean(process.env.CRON_SECRET), points: jobPoints(current.rows, (parts) => (parts.jobs[job.path] ? [parts.jobs[job.path]] : [])), history: [...(current.total.jobs[job.path]?.runs ?? [])].reverse() };
  });

/* ── deployments ─────────────────────────────────────────────────────────────────────────────── */

export async function deployments(query: URLSearchParams, now: number, sensitive: boolean): Promise<DeploymentsView> {
  const view = await once('deployments', query, ['deployment'], async (): Promise<DeploymentsView> => {
    const { f, copy, list } = await loadDeployments(query, now);
    const row = list.find((item) => item.id === query.get('deployment'));
    return { meta: f.meta, rows: list.slice(0, 60), copy: { at: copy.at, error: copy.error }, opened: row ? { row, comparison: await compareAround(f, list, row.id) } : null };
  });
  const hide = (row: DeploymentRow): DeploymentRow => (sensitive ? row : { ...row, author: null });
  return { ...view, rows: view.rows.map(hide), opened: view.opened && { ...view.opened, row: hide(view.opened.row) } };
}

/* ── uptime ──────────────────────────────────────────────────────────────────────────────────── */

export const uptime = (query: URLSearchParams, now: number): Promise<UptimeView> =>
  once('uptime', query, [], async () => {
    const f = await frame(query, now);
    const { uptime: target } = f.settings.ops.levels;
    const found = namedApart(f.resources.filter((resource) => resource.kind === 'uptime')).slice(0, 10);
    const all = await Promise.all(
      found.map(async (resource): Promise<{ check: UptimeCheck; rows: Point[] }> => {
        const scope = { run: null, firestore: null, uptime: resource.id };
        const stretch = await loadStretch(scope, f.range.from, f.range.to, f.range.grain, f.recent, f.checkpoint.dataFrom);
        // Only the hours in which a check failed have to be looked at slot by slot.
        const bad = stretch.hours.filter((hour) => hour.uptime !== null && hour.uptime < 1).map((hour) => hour.t);
        const stored = new Map((await readHours([resource.id], bad)).map((record) => [record.hour, record.slots]));
        const live = f.recent?.found.get(resource.id)?.slots;
        const slots = stretch.hours.flatMap((hour): UptimeSlot[] =>
          Array.from({ length: 12 }, (_, i) => {
            const t = hour.t + i * SLOT_MS;
            if (hour.uptime === 1) return { t, passed: 1 };
            const cells = stored.get(hour.t)?.[i] ?? live?.get(t) ?? null;
            return { t, passed: cells ? pointOf(t, cells, 5).uptime : null };
          }),
        );
        const days = new Map<number, Point[]>();
        for (const hour of stretch.hours) if (hour.uptime !== null) days.set(floorDay(hour.t), [...(days.get(floorDay(hour.t)) ?? []), hour]);
        const list: UptimeCheck['days'] = [];
        for (let day = floorDay(f.range.from); day < f.range.to; day += DAY_MS) {
          const hours = days.get(day);
          list.push({ t: day, passed: hours ? hours.reduce((sum, hour) => sum + hour.uptime!, 0) / hours.length : null });
        }
        const passed = stretch.point.uptime;
        const minutes = stretch.hours.reduce((sum, hour) => sum + (hour.uptime === null ? 0 : hour.minutes), 0);
        return { check: { id: resource.id, name: resource.name, passed, objective: objectiveOf(target, passed, minutes), outages: outagesOf(slots).reverse(), days: list }, rows: stretch.rows };
      }),
    );
    const outages = all.flatMap(({ check }) => check.outages.map((outage) => ({ ...outage, key: alertKey({ type: 'availability', target: check.name, id: check.id }) })));
    const { docs } = outages.length ? await db().collection(C.alerts).where('type', '==', 'availability').limit(200).get() : { docs: [] };
    const raised = docs.map((document) => document.data() as { key: string; openedAt: number });
    const waits = outages.flatMap((outage) => {
      const alert = raised.filter((item) => item.key === outage.key && item.openedAt >= outage.from && item.openedAt <= outage.to + HOUR_MS).sort((a, b) => a.openedAt - b.openedAt)[0];
      return alert ? [(alert.openedAt - outage.from) / MINUTE_MS] : [];
    });
    const over = outages.filter((outage) => !outage.open);
    const mean = (list: number[]) => (list.length ? list.reduce((sum, value) => sum + value, 0) / list.length : null);
    const last = all.map(({ rows }) => rows.findLast((row) => row.uptime !== null)?.uptime ?? null);
    // A period that ended yesterday tells how it ended, and not how it is.
    const running = f.range.to > now - HOUR_MS / 2;
    return {
      meta: f.meta,
      target,
      checks: all.map(({ check }) => (running ? check : { ...check, outages: check.outages.map((outage) => ({ ...outage, open: false })) })),
      rows: (all[0]?.rows ?? []).map((row, i) => ({ t: row.t, values: Object.fromEntries(all.map(({ check, rows }) => [check.id, rows[i]?.uptime ?? null])) })),
      detect: mean(waits),
      resolve: mean(over.map((outage) => (outage.to - outage.from) / MINUTE_MS)),
      now: running && last.some((value) => value !== null) ? !all.some(({ check }) => check.outages[0]?.open) : null,
    };
  });

/* ── cost ────────────────────────────────────────────────────────────────────────────────────── */

export const billing = (now: number): Promise<CostView> =>
  once('billing', new URLSearchParams(), [], async () => {
    const f = await frame(new URLSearchParams({ range: 'today' }), now);
    const project = projectsOf(f.settings)[0]?.id ?? '-';
    const [months, state] = await Promise.all([readCost(project, now, 6), readCopy<{ exportedAt: number | null }>('cost', project)]);
    const today = dayKeyOf(now);
    const month = today.slice(0, 7);
    const [current, last] = [months.find((item) => item.month === month) ?? null, months.find((item) => item.month === dayKeyOf(dayStartMs(`${month}-01`) - 1).slice(0, 7)) ?? null];
    const days = months.flatMap((item) => item.days);
    const recent = days.slice(-62);
    const first = recent[0] ? dayStartMs(recent[0].day) : now;
    const traffic = recent.length ? await load(f, first, floorDay(now), 'day') : null;
    const requests = new Map((traffic?.rows ?? []).map((row) => [dayKeyOf(row.t), row.requests]));
    const values = dayValues(days, dayStartMs);
    // Only days Google has reported whole, and the same ones of the last month, or this month would always seem cheaper.
    const isWhole = (day: { day: string }) => day.day < dayKeyOf(now - DAY_MS);
    const [wholeNow, sameBefore] = [(current?.days ?? []).filter(isWhole), (last?.days ?? []).filter((day) => isWhole({ day: `${month}${day.day.slice(7)}` }))];
    const comparable = wholeNow.length > 0 && sameBefore.length > 0;
    const of = (days: typeof wholeNow) => new Map(byName(days, 'services').map((item) => [item.name, item.value]));
    const [byNow, byBefore] = [of(wholeNow), of(sameBefore)];
    // Cost and requests of the same whole days, or the sum would say nothing.
    const paired = recent.filter((day) => day.day < dayKeyOf(now - DAY_MS) && (requests.get(day.day) ?? 0) > 0).slice(-30);
    const thousand = paired.reduce((sum, day) => sum + requests.get(day.day)!, 0) / 1000;
    const spent = current ? totalOf(current.days) : null;
    const { budget, marks, table } = f.settings.ops.cost;
    const environments = new Map(projectsOf(f.settings).map((item) => [item.id, item.environment]));
    return {
      configured: table !== '',
      currency: (current ?? last ?? months.at(-1))?.currency ?? '',
      exportedAt: months.reduce<number | null>((newest, item) => Math.max(newest ?? 0, item.exportedAt ?? 0) || newest, null),
      readAt: state.at,
      error: state.error,
      month,
      thisMonth: spent,
      lastMonth: last ? totalOf(last.days) : null,
      sameDays: comparable ? { now: totalOf(wholeNow), before: totalOf(sameBefore) } : null,
      today: current?.days.find((day) => day.day === today) ? netOf(current.days.find((day) => day.day === today)!) : null,
      estimate: monthEnd(month, days, today),
      credits: current ? current.days.reduce((sum, day) => sum + day.credits, 0) : null,
      budget: budget > 0 ? { amount: budget, share: (spent ?? 0) / budget, marks } : null,
      days: recent.map((day) => ({ day: day.day, t: dayStartMs(day.day), value: netOf(day), requests: requests.get(day.day) ?? null })),
      odd: dearDays(values.filter((day) => day.t < floorDay(now) - DAY_MS)).slice(-10).reverse(),
      services: byName(current?.days ?? [], 'services').map((item) => ({ ...item, whole: byNow.get(item.name) ?? 0, before: comparable ? (byBefore.get(item.name) ?? 0) : null })).slice(0, 30),
      projects: byName(current?.days ?? [], 'projects').map((item) => ({ ...item, environment: environments.get(item.name) ?? 'Not mapped' })).slice(0, 20),
      months: months.map((item) => ({ month: item.month, value: totalOf(item.days) })),
      perThousand: thousand > 0 ? totalOf(paired) / thousand : null,
      monitoring: current ? current.days.reduce((sum, day) => sum + ownCost(day), 0) : null,
      now,
    };
  });

/* ── security ────────────────────────────────────────────────────────────────────────────────── */

const EVENTS_MOST = 300;
export async function security(query: URLSearchParams, now: number, reveal: boolean): Promise<SecurityView> {
  const view = await once('security', query, [], async (): Promise<SecurityView> => {
    const f = await appFrame(query, now);
    const [current, { docs }, copy] = await Promise.all([loadApp(f, ['requests', 'use', 'jobs'], f.range.from, f.range.to), db().collection(C.security).where('at', '>=', f.range.from).where('at', '<', f.range.to).orderBy('at', 'desc').limit(EVENTS_MOST + 1).get(), readCopy<null>('security', f.project ?? '-')]);
    const rows = docs.map((document) => document.data() as SecurityEvent);
    const deniedIn = (parts: Parts | null) => Object.values(parts?.requests ?? {}).reduce((sum, tally) => sum + tally.denied, 0);
    return {
      rows: rows.slice(0, EVENTS_MOST),
      more: rows.length > EVENTS_MOST,
      from: f.range.from,
      to: f.range.to,
      range: f.range,
      now,
      at: copy.at,
      error: copy.error,
      denied: Object.entries(current.total.requests).filter(([, tally]) => tally.denied).map(([key, tally]) => ({ method: readRequestKey(key).method, route: readRequestKey(key).route, module: moduleOf(readRequestKey(key).route), n: tally.denied, share: tally.denied / tally.n })).sort((a, b) => b.n - a.n).slice(0, 50),
      points: current.rows.map(({ t, parts }) => ({ t, measured: parts !== null, denied: deniedIn(parts) })),
      failedSignIns: reportsFrom(f, current.rows) < f.range.to ? current.total.signIns.failed : null,
      turnedAway: Object.values(current.total.jobs).reduce((sum, tally) => sum + tally.denied, 0),
      sensitive: false,
    };
  });
  return { ...view, sensitive: reveal, rows: reveal ? view.rows : view.rows.map((event) => ({ ...event, actor: '' })) };
}
export async function reviewEvent(input: unknown, by: string, now: number): Promise<{ event: SecurityEvent; changes: Record<string, { from: unknown; to: unknown }> } | string | null> {
  const { id, review, note } = (typeof input === 'object' && input !== null ? input : {}) as Record<string, unknown>;
  if (typeof id !== 'string' || !/^[\w~-]{5,300}$/.test(id)) return 'Choose an event.';
  if (review !== 'open' && review !== 'reviewed' && review !== 'dismissed') return 'Choose what came of it.';
  if (note !== undefined && (typeof note !== 'string' || note.length > 500)) return 'Keep the note to 500 characters.';
  const stored = (await securityRef(id).get()).data() as SecurityEvent | undefined;
  if (!stored) return null;
  const change = { review, note: typeof note === 'string' ? note.trim() : stored.note, reviewedBy: review === 'open' ? null : by, reviewedAt: review === 'open' ? null : now } as const;
  await securityRef(id).set(change, { merge: true });
  forgetOps();
  return { event: { ...stored, ...change }, changes: { review: { from: stored.review, to: review }, ...(change.note !== stored.note ? { note: { from: stored.note, to: change.note } } : {}) } };
}

/* ── insights ────────────────────────────────────────────────────────────────────────────────── */

const NO_FACTS: Facts = { service: '', period: '', days: 0, slotsAtLimit: null, slots: 0, maxInstances: null, minInstances: null, cpuHigh: null, cpuTypical: null, memoryHigh: null, memoryTypical: null, memoryTrend: null, readsPerRequest: null, readSpikes: null, slowRoutes: [], failingRoutes: [], collections: [], slips: [], peaks: [], quiet: null, failingJobs: [], openJobs: 0, services: [], costRise: null, gaps: [], slowMs: 0 };
const WAITED = new Set(['page', 'navigation', 'api']);

export const insights = (query: URLSearchParams, now: number, mayCost: boolean): Promise<InsightsView> =>
  once('insights', query, [String(mayCost)], async () => {
    const asked = new URLSearchParams(query);
    const given = (await frame(asked, now)).range;
    if (given.to - given.from < 6 * DAY_MS) asked.set('range', '7d');
    const [f, app] = await Promise.all([frame(asked, now), appFrame(asked, now)]);
    const month = floorDay(now) - 30 * DAY_MS;
    const [current, previous, long, own, jobsNow, peaks, around, months] = await Promise.all([load(f, f.range.from, f.range.to, 'day'), load(f, f.range.previous.from, f.range.previous.to, 'day'), load(f, month, floorDay(now), 'day'), loadApp(app, ['requests', 'services'], app.range.from, app.range.to), jobsIn(asked, now), readSpikes(f), loadDeployments(asked, now), mayCost ? readCost(projectsOf(f.settings)[0]?.id ?? '-', now, 2) : []]);
    const measured = long.rows.filter((row) => row.minutes >= 20 * 60);
    const ceiling = atCeiling(current.slots, f.service?.config?.maxInstances ?? null);
    const before = wholeBefore(f, previous);
    const each = (point: Point) => (point.reads !== null && point.requests ? point.reads / point.requests : null);
    const [is, was] = [each(current.point), each(before)];
    const routes = Object.entries(own.total.requests).map(([key, tally]) => ({ ...readRequestKey(key), tally })).filter(({ kind, route }) => WAITED.has(kind) && route.startsWith('/'));
    const { slowMs } = f.settings.telemetry;
    const recentDeployments = around.list.filter((item) => item.revision && item.status !== 'failed' && item.at !== null && item.at >= f.range.from).slice(0, 5);
    const compared = await Promise.all(recentDeployments.map(async (item) => ({ version: item.id, found: await compareAround(around.f, around.list, item.id) })));
    const quiet = quietWindow(weekProfile(long.hours));
    const whole = months.flatMap((item) => item.days).filter((day) => dayStartMs(day.day) < floorDay(now) - DAY_MS);
    const gaps = [
      f.scope.uptime ? '' : 'No uptime check watches the site from outside.',
      f.settings.ops.alerts.recipients.length ? '' : 'Nobody is set to be told of alerts.',
      f.settings.ops.cost.table ? '' : 'Google Cloud’s billing export is not connected.',
      reportsFrom(app, own.rows) < app.range.to ? '' : 'Neither browsers nor the app’s tracker have reported yet.',
      jobsNow.copy.at === null ? 'Cloud Scheduler has not been read.' : '',
    ].filter(Boolean);
    const facts: Facts = {
      service: f.service?.name ?? 'No service',
      period: `${fullDay(f.range.from)} to ${fullDay(f.range.to - 1)}`,
      days: current.rows.filter((row) => row.minutes >= 20 * 60).length,
      slotsAtLimit: ceiling && ceiling.minutes / 5,
      slots: ceiling ? ceiling.measured / 5 : 0,
      maxInstances: f.service?.config?.maxInstances ?? null,
      minInstances: f.service?.config?.minInstances ?? null,
      cpuHigh: current.rows.reduce<number | null>((top, row) => (row.cpu === null ? top : Math.max(top ?? 0, row.cpu)), null),
      cpuTypical: current.point.cpuAvg,
      memoryHigh: current.rows.reduce<number | null>((top, row) => (row.memory === null ? top : Math.max(top ?? 0, row.memory)), null),
      memoryTypical: current.point.memoryAvg,
      memoryTrend: trendOf(measured.flatMap((row) => (row.memoryAvg === null ? [] : [{ t: row.t, value: row.memoryAvg }]))),
      readsPerRequest: is !== null && was !== null ? { now: is, before: was } : null,
      readSpikes: peaks.length || null,
      slowRoutes: routes.map(({ route, method, tally }) => ({ route: `${method} ${route}`, p95: quantile(tally.time, 0.95) ?? 0, n: tally.n })).filter((item) => item.n >= 50 && item.p95 >= slowMs).sort((a, b) => b.p95 * b.n - a.p95 * a.n),
      failingRoutes: routes.map(({ route, method, tally }) => ({ route: `${method} ${route}`, failed: tally.s5, n: tally.n })).filter((item) => item.n >= 20 && item.failed >= 5 && item.failed / item.n >= 0.02).sort((a, b) => b.failed - a.failed),
      collections: collectionsOf(own.total).map(({ name, docs, n, repeated }) => ({ name, reads: docs, n, repeated })),
      slips: compared.flatMap(({ version, found }) => (found?.slips ?? []).map((slip) => ({ version, what: slip.what }))),
      peaks: recurringPeaks(long.hours).map((peak) => ({ hour: hoursName(peak.hour), days: peak.days, of: peak.of })),
      quiet: quiet && hoursName(quiet.hour, quiet.length),
      failingJobs: jobsNow.rows.filter((row) => row.failed >= 2 && row.failed / row.runs >= 0.2).map(({ name, failed, runs }) => ({ name, failed, n: runs })),
      openJobs: process.env.CRON_SECRET ? 0 : JOB_ROUTES.filter((route) => route.protection === 'open').length,
      services: Object.entries(own.total.services).map(([name, tally]) => ({ name, failed: tally.failed + tally.timeouts + tally.auth + tally.quota, n: tally.n })).filter((item) => item.n >= 20 && item.failed / item.n >= 0.05).sort((a, b) => b.failed / b.n - a.failed / a.n),
      costRise: whole.length >= 14 ? { now: totalOf(whole.slice(-7)), before: totalOf(whole.slice(-14, -7)), currency: months[0].currency } : null,
      gaps,
      slowMs,
    };
    return { meta: metaOf(f, current), insights: insightsOf(facts), days: facts.days, period: facts.period };
  });

/* ── capacity ────────────────────────────────────────────────────────────────────────────────── */

export const capacity = (query: URLSearchParams, now: number, mayCost: boolean): Promise<CapacityView> =>
  once('capacity', query, [String(mayCost)], async () => {
    const asked = new URLSearchParams(query);
    if (!['30d', '90d'].includes(asked.get('range') ?? '')) asked.set('range', '90d');
    const f = await frame(asked, now);
    const [current, months] = await Promise.all([load(f, f.range.from, floorDay(now), 'day'), mayCost ? readCost(projectsOf(f.settings)[0]?.id ?? '-', now, 4) : []]);
    const whole = current.rows.filter((row) => row.minutes >= 20 * 60);
    const config = f.service?.config ?? null;
    const line = (key: CapacityLine['key'], label: string, days: DayValue[]): CapacityLine => {
      const trend = trendOf(days);
      return { key, label, days, trend: trend && { level: trend.level, month: trend.slope * 30, in30: ahead(trend, 30), in90: ahead(trend, 90), fit: trend.fit } };
    };
    const of = (value: (row: Point) => number | null) => whole.flatMap((row) => (value(row) === null ? [] : [{ t: row.t, value: value(row)! }]));
    const run = (name: string) => /^Cloud Run$/i.test(name);
    const costs = months.flatMap((item) => item.days).filter((day) => dayStartMs(day.day) < floorDay(now) - DAY_MS && dayStartMs(day.day) >= f.range.from);
    const last30 = costs.slice(-30);
    const runCost = last30.length >= 7 ? (last30.reduce((sum, day) => sum + Object.entries(day.services).filter(([name]) => run(name)).reduce((all, [, value]) => all + value, 0), 0) / last30.length) * 30 : null;
    const busy = [...whole].slice(-14).sort((a, b) => (b.peakRpm ?? 0) - (a.peakRpm ?? 0))[0];
    const recent = whole.slice(-14);
    const share = (key: 'cpu' | 'memory', level: number) => {
      const known = current.slots.filter((slot) => slot[key] !== null);
      return known.length ? known.filter((slot) => slot[key]! * 100 >= level).length / known.length : null;
    };
    const ceiling = atCeiling(current.slots, config?.maxInstances ?? null);
    const { thresholds } = f.settings;
    return {
      meta: metaOf(f, current),
      load: busy?.instances ? { rpm: busy.peakRpm ?? 0, concurrency: Math.max(0, ...recent.map((row) => row.concurrency ?? 0)) || null, instances: Math.max(...recent.map((row) => row.instances ?? 0)), cpu: Math.max(0, ...recent.map((row) => row.cpu ?? 0)) || null, memory: Math.max(0, ...recent.map((row) => row.memory ?? 0)) || null, billedSeconds: recent.length ? (recent.reduce((sum, row) => sum + (row.billable ?? 0), 0) / recent.length) * 30 : null, cost: runCost } : null,
      plan: { growth: 0.25, maxInstances: config?.maxInstances ?? 5, concurrency: config?.concurrency ?? 80 },
      limits: { maxInstances: config?.maxInstances ?? null, concurrency: config?.concurrency ?? null, cpu: config?.cpu ?? null, memoryMiB: config?.memoryMiB ?? null },
      lines: [
        line('requests', 'Requests a day', of((row) => row.requests)),
        line('peak', 'Busiest minute', of((row) => row.peakRpm)),
        line('concurrency', 'Requests at once', of((row) => row.concurrency)),
        line('instances', 'Most instances', of((row) => row.instances)),
        line('cpu', 'CPU', of((row) => row.cpu)),
        line('memory', 'Memory', of((row) => row.memory)),
        line('reads', 'Database reads a day', of((row) => row.reads)),
        ...(costs.length ? [line('cost', 'Cost a day', dayValues(costs, dayStartMs))] : []),
      ],
      saturation: { instances: ceiling ? ceiling.minutes / ceiling.measured : null, cpu: share('cpu', thresholds.cpu.critical), memory: share('memory', thresholds.memory.critical) },
      currency: months[0]?.currency ?? '',
      days: whole.length,
    };
  });

/* ── what the Dashboard adds ─────────────────────────────────────────────────────────────────── */

/** The rules are looked at every five minutes; after four times that, nobody is looking. */
const ALERTS_STALE_MS = 20 * MINUTE_MS;
export async function overview(query: URLSearchParams, now: number, may: { alerts: boolean; incidents: boolean; billing: boolean; deployments: boolean }): Promise<OverviewView> {
  const [ran, alerts, incidents, cost, deployed] = await Promise.all([
    may.alerts ? db().collection(C.checkpoints).doc('alerts').get() : null,
    may.alerts ? db().collection(C.alerts).where('status', 'in', ['open', 'acknowledged']).limit(200).get() : null,
    may.incidents ? db().collection(C.incidents).where('status', 'in', ['new', 'investigating', 'identified', 'fixing', 'monitoring']).limit(200).get() : null,
    may.billing ? billing(now) : null,
    may.deployments ? loadDeployments(query, now) : null,
  ]);
  const priorities = incidents?.docs.map((document) => String(document.data().priority)).sort() ?? [];
  const newest = deployed?.list[0];
  return {
    alerts: alerts && ((ran?.data()?.at ?? 0) < now - ALERTS_STALE_MS ? { open: null, critical: null } : { open: alerts.docs.length, critical: alerts.docs.filter((document) => document.data().severity === 'critical').length }),
    incidents: incidents && { open: incidents.docs.length, worst: priorities[0]?.toUpperCase() ?? null },
    cost: cost?.days.length ? { value: cost.thisMonth, currency: cost.currency, share: cost.budget?.share ?? null, days: cost.days.slice(-30).map(({ t, value }) => ({ t, value })), exportedAt: cost.exportedAt } : null,
    deployment: newest ? { at: newest.at, status: newest.status } : null,
  };
}
