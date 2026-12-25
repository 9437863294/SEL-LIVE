import 'server-only';

/** Pages & APIs, Page Speed, Module Analytics, User Sessions and External Integrations. */

import { change } from '../aggregate';
import { VITALS, type Vital } from '../app/vitals';
import { moduleNames, moduleOf } from '../app/modules';
import { KIND_LABELS, type RequestKind } from '../app/route-match';
import { OTHER, TIME_LAYOUT, average, layoutOf, mergeParts, mergeService, newRequests, newService, people, quantile, type Parts, type RequestTally, type ServiceTally, type VitalTally } from '../app/tally';
import type { Compared, ErrorSummary, ModuleRow, ModuleView, ModulesView, PerformanceView, RequestPoint, Requests, RouteRow, RouteView, ServicePoint, ServiceRow, ServiceView, ServicesView, SessionsView, SpeedGroup, SpeedRow, SpeedView, VitalFigure } from '../app/views';
import { stateOf, type HealthState } from '../health';
import type { MonitoringSettings } from '../settings';
import { DAY_MS, HOUR_MS, SLOT_MS, floorDay, floorHour, hourOfDay, weekdayOf } from '../time';
import { readRequestKey } from './app-collector';
import { appFrame, loadApp, loadBefore, noteCompleteness, reportsFrom, type AppFrame, type AppRow } from './app-loader';
import { readAppHours } from './app-store';
import { ShortCache } from './cache';
import { errorsSeen } from './error-views';
import { departmentsOf, sessionsOwner, sessionsSince } from './sessions';
import { projectsOf } from './store';

const answers = new ShortCache<unknown>(20_000, 100);
export const forgetAppViews = (): void => answers.clear();
const once = <T>(name: string, query: URLSearchParams, fields: string[], make: () => Promise<T>): Promise<T> =>
  answers.get([name, ...['range', 'from', 'to', 'service', ...fields].map((field) => query.get(field) ?? '')].join('|'), make) as Promise<T>;

const merged = (list: Iterable<RequestTally>): RequestTally => mergeParts([...list].map((tally) => ({ requests: { all: tally } }))).requests.all ?? newRequests();
export function figures(tally: RequestTally): Requests {
  const share = (count: number) => (tally.n ? count / tally.n : null);
  const time = (q: number) => quantile(tally.time, q);
  return { n: tally.n, avg: average(tally.time), p50: time(0.5), p95: time(0.95), p99: time(0.99), max: tally.time.n ? tally.time.max : null, success: share(tally.s2 + tally.s3), failed: share(tally.s5), refused: share(tally.s4), errors: tally.s5, timeouts: tally.timeouts, size: tally.sized ? tally.bytes / tally.sized : null };
}

const comparedOf = (compared: Awaited<ReturnType<typeof loadBefore>>, wanted: Wanted): Compared | null => compared && { same: figures(merged(chosen(compared.same.total, wanted))), before: figures(merged(chosen(compared.before.total, wanted))) };

type Wanted = (key: { kind: RequestKind; method: string; route: string }, full: string) => boolean;
const chosen = (parts: Parts, wanted: Wanted): RequestTally[] => Object.entries(parts.requests).filter(([key]) => wanted(readRequestKey(key), key)).map(([, tally]) => tally);
const pointsOf = (rows: readonly AppRow[], wanted: Wanted): RequestPoint[] => rows.map(({ t, parts }) => ({ t, measured: parts !== null, ...figures(parts ? merged(chosen(parts, wanted)) : newRequests()) }));

/** What people wait for: files, health checks and the app's own background work are left out unless asked for. */
const WAITED_FOR = new Set<RequestKind>(['page', 'navigation', 'api']);
const isKind = (value: string | null): value is RequestKind => value !== null && Object.hasOwn(KIND_LABELS, value);

function routeRows(total: Parts, wanted: Wanted, before: { before: Parts; same: Parts } | null): RouteRow[] {
  return Object.entries(total.requests)
    .filter(([key]) => wanted(readRequestKey(key), key))
    .map(([key, tally]) => {
      const { kind, method, route } = readRequestKey(key);
      const [was, is] = [before?.before.requests[key], before?.same.requests[key]];
      return { key, kind, method, route, module: route === OTHER ? '' : moduleOf(route), ...figures(tally), p95Change: was && is ? change(quantile(is.time, 0.95), quantile(was.time, 0.95)) : null, nChange: was ? change(is?.n ?? 0, was.n) : null };
    })
    .sort((a, b) => b.n - a.n);
}
/** The slowest and the most failing must not fall off the end because few people use them. */
function mostNotable(rows: RouteRow[], most: number): RouteRow[] {
  if (rows.length <= most) return rows;
  const third = Math.floor(most / 3);
  const by = (value: (row: RouteRow) => number) => [...rows].sort((a, b) => value(b) - value(a)).slice(0, third);
  return [...new Set([...rows.slice(0, third), ...by((row) => row.p95 ?? 0), ...by((row) => row.errors)])].sort((a, b) => b.n - a.n);
}

export const performance = (query: URLSearchParams, now: number): Promise<PerformanceView> =>
  once('performance', query, ['kind', 'module'], async () => {
    const f = await appFrame(query, now);
    const asked = query.get('kind');
    const kind = isKind(asked) ? asked : '';
    const wantedModule = (query.get('module') ?? '').slice(0, 80);
    const inModule: Wanted = ({ route }) => !wantedModule || (route !== OTHER && moduleOf(route) === wantedModule);
    const wanted: Wanted = (key, full) => (kind ? key.kind === kind : WAITED_FOR.has(key.kind)) && inModule(key, full);
    const current = await loadApp(f, ['requests'], f.range.from, f.range.to);
    const compared = await loadBefore(f, ['requests'], current);
    const routes = routeRows(current.total, wanted, compared && { before: compared.before.total, same: compared.same.total });
    const kinds = (Object.keys(KIND_LABELS) as RequestKind[]).map((name) => ({ kind: name, n: chosen(current.total, (key, full) => key.kind === name && inModule(key, full)).reduce((sum, tally) => sum + tally.n, 0) }));
    return {
      meta: noteCompleteness(f, current),
      kind,
      module: wantedModule,
      modules: [...new Set(Object.keys(current.total.requests).map((key) => readRequestKey(key).route).filter((route) => route !== OTHER).map(moduleOf))].sort((a, b) => a.localeCompare(b)),
      kinds,
      total: figures(merged(chosen(current.total, wanted))),
      compared: comparedOf(compared, wanted),
      rows: pointsOf(current.rows, wanted),
      previousRows: compared ? pointsOf(compared.before.rows, wanted) : [],
      routes: mostNotable(routes, 300),
      routesInAll: routes.length,
      versions: Object.entries(current.total.revisions).map(([name, tally]) => ({ name, ...figures(tally) })).sort((a, b) => b.name.localeCompare(a.name)),
    };
  });

/** One route. Null when the period has no request to it. */
export const routeDetail = (query: URLSearchParams, now: number): Promise<RouteView | null> =>
  once('route', query, ['route'], async () => {
    const f = await appFrame(query, now);
    const asked = query.get('route') ?? '';
    const wanted: Wanted = (_, full) => full === asked;
    const current = await loadApp(f, ['requests'], f.range.from, f.range.to);
    const tally = current.total.requests[asked];
    if (!tally) return null;
    const [compared, seen] = await Promise.all([loadBefore(f, ['requests'], current), errorsSeen(f)]);
    const [row] = routeRows(current.total, wanted, compared && { before: compared.before.total, same: compared.same.total });
    return {
      meta: noteCompleteness(f, current),
      route: row,
      compared: comparedOf(compared, wanted),
      rows: pointsOf(current.rows, wanted),
      previousRows: compared ? pointsOf(compared.before.rows, wanted) : [],
      statuses: { ok: tally.s2, moved: tally.s3, refused: tally.s4, failed: tally.s5 },
      errors: seen.filter((error) => error.route === row.route).slice(0, 20),
    };
  });

/* ── page speed ──────────────────────────────────────────────────────────────────────────────── */

const p75 = (vital: Vital, tally: VitalTally | undefined) => (tally ? quantile(tally.spread, 0.75, layoutOf(`|${vital}`)) : null);
const vitalOf = (vital: Vital, tally: VitalTally | undefined): VitalFigure => ({ vital, n: tally?.spread.n ?? 0, p75: p75(vital, tally), good: tally?.good ?? 0, fair: tally?.fair ?? 0, poor: tally?.poor ?? 0 });
const GROUPS: readonly SpeedGroup[] = ['route', 'module', 'device', 'browser', 'version'];
const mergedVital = (vital: Vital, list: VitalTally[]): VitalTally => mergeParts(list.map((tally) => ({ speed: { [`|${vital}`]: tally } }))).speed[`|${vital}`];

export const pageSpeed = (query: URLSearchParams, now: number): Promise<SpeedView> =>
  once('speed', query, ['group'], async () => {
    const f = await appFrame(query, now);
    const group = GROUPS.find((name) => name === query.get('group')) ?? 'route';
    const current = await loadApp(f, ['speed', 'use'], f.range.from, f.range.to);
    const { speed, use } = current.total;
    const known = reportsFrom(f, current.rows) < f.range.to;
    const found = new Map<string, Partial<Record<Vital, VitalTally[]>>>();
    const from = group === 'module' ? 'route' : group;
    for (const [key, tally] of Object.entries(speed)) {
      if (!key.startsWith(`${from}|`)) continue;
      const vital = key.slice(key.lastIndexOf('|') + 1) as Vital;
      const name = key.slice(from.length + 1, key.lastIndexOf('|'));
      const row = group === 'module' ? (name === OTHER ? OTHER : moduleOf(name)) : name;
      const held = found.get(row) ?? {};
      (held[vital] ??= []).push(tally);
      found.set(row, held);
    }
    const rows: SpeedRow[] = [...found].map(([name, vitals]) => ({ name, module: group === 'route' && name !== OTHER ? moduleOf(name) : null, vitals: Object.fromEntries(Object.entries(vitals).map(([vital, list]) => [vital, vitalOf(vital as Vital, mergedVital(vital as Vital, list))])) }));
    const most = (row: SpeedRow) => Math.max(0, ...Object.values(row.vitals).map((figure) => figure.n));
    return {
      meta: noteCompleteness(f, current),
      group,
      vitals: VITALS.map((vital) => vitalOf(vital, speed[`all||${vital}`])),
      points: current.rows.map(({ t, parts }) => ({ t, p75: Object.fromEntries(VITALS.map((vital) => [vital, p75(vital, parts?.speed[`all||${vital}`])])) })),
      rows: rows.sort((a, b) => most(b) - most(a)).slice(0, 200),
      views: known ? Object.values(use).reduce((sum, item) => sum + item.views, 0) : null,
      // Every page loaded reports its first byte; in-app navigation does not load a page.
      measured: known ? (speed['all||TTFB']?.spread.n ?? 0) : null,
      sampling: f.settings.telemetry.browserPercent,
    };
  });

const STEP = { slot: SLOT_MS, hour: HOUR_MS, day: DAY_MS } as const;

/* ── outside services ────────────────────────────────────────────────────────────────────────── */

const failuresOf = (tally: ServiceTally) => tally.failed + tally.timeouts + tally.auth + tally.quota;
/** Judged on ten calls or more: one failure of two is no outage. */
function serviceState(tally: ServiceTally, { errors }: MonitoringSettings['thresholds']): ServiceRow['state'] {
  if (tally.n < 10) return 'unknown';
  const percent = (failuresOf(tally) / tally.n) * 100;
  return percent >= 50 ? 'failing' : percent >= errors.critical ? 'degraded' : 'working';
}
const serviceRow = (name: string, tally: ServiceTally, settings: MonitoringSettings): ServiceRow => ({
  name,
  state: serviceState(tally, settings.thresholds),
  n: tally.n,
  avg: average(tally.time),
  p95: quantile(tally.time, 0.95),
  success: tally.n ? 1 - failuresOf(tally) / tally.n : null,
  failures: failuresOf(tally),
  timeouts: tally.timeouts,
  auth: tally.auth,
  quota: tally.quota,
  lastOk: tally.lastOk || null,
  lastFailed: tally.lastFailed || null,
  modules: Object.entries(tally.modules).filter(([name]) => name).sort((a, b) => b[1] - a[1]).map(([name]) => name),
});
const servicePoints = (f: AppFrame, rows: readonly AppRow[], pick: (parts: Parts) => ServiceTally[]): ServicePoint[] => {
  const since = reportsFrom(f, rows);
  return rows.map(({ t, parts }) => {
    const tally = parts ? pick(parts).reduce(mergeService, newService()) : newService();
    return { t, measured: parts !== null && t + STEP[f.range.grain] > since, n: tally.n, failures: failuresOf(tally), p95: quantile(tally.time, 0.95) };
  });
};
const byNumber = (counts: Record<string, number>) => Object.entries(counts).map(([module, n]) => ({ module: module || 'Outside a request', n })).sort((a, b) => b.n - a.n);

export const integrations = (query: URLSearchParams, now: number): Promise<ServicesView> =>
  once('integrations', query, [], async () => {
    const f = await appFrame(query, now);
    const current = await loadApp(f, ['services'], f.range.from, f.range.to);
    const { services, database } = current.total;
    const order = { failing: 0, degraded: 1, working: 2, unknown: 3 };
    return {
      meta: noteCompleteness(f, current),
      rows: Object.entries(services).map(([name, tally]) => serviceRow(name, tally, f.settings)).sort((a, b) => order[a.state] - order[b.state] || b.n - a.n),
      points: servicePoints(f, current.rows, (parts) => Object.values(parts.services)),
      database: Object.entries(database).map(([name, tally]) => serviceRow(name, tally, f.settings)).sort((a, b) => b.n - a.n),
      databaseModules: byNumber(Object.values(database).reduce(mergeService, newService()).modules),
      collected: Object.keys(services).length + Object.keys(database).length > 0,
    };
  });

export const integrationDetail = (query: URLSearchParams, now: number): Promise<ServiceView | null> =>
  once('integration', query, ['name'], async () => {
    const f = await appFrame(query, now);
    const name = query.get('name') ?? '';
    const current = await loadApp(f, ['services'], f.range.from, f.range.to);
    if (!Object.hasOwn(current.total.services, name)) return null;
    const tally = current.total.services[name];
    const seen = await errorsSeen(f);
    return { meta: noteCompleteness(f, current), row: serviceRow(name, tally, f.settings), points: servicePoints(f, current.rows, (parts) => (parts.services[name] ? [parts.services[name]] : [])), modules: byNumber(tally.modules), errors: seen.filter((error) => error.module && Object.hasOwn(tally.modules, error.module)).slice(0, 20) };
  });

/* ── modules ─────────────────────────────────────────────────────────────────────────────────── */

const callsOf = (table: Record<string, ServiceTally>, module: string) => Object.values(table).reduce((sum, tally) => sum + (tally.modules[module] ?? 0), 0);
const moduleWanted = (module: string): Wanted => ({ kind, route }) => WAITED_FOR.has(kind) && route !== OTHER && moduleOf(route) === module;

function moduleRow(module: string, total: Parts, { thresholds, minRequests }: MonitoringSettings): ModuleRow {
  const requests = figures(merged(chosen(total, moduleWanted(module))));
  const use = total.use[module];
  const enough = requests.n >= minRequests;
  const states = [stateOf(enough ? requests.p95 : null, thresholds.latency), stateOf(enough && requests.failed !== null ? requests.failed * 100 : null, thresholds.errors)];
  const health: HealthState = (['critical', 'warning', 'healthy'] as const).find((state) => states.includes(state)) ?? 'unknown';
  return { module, ...requests, views: use?.views ?? 0, people: use ? people(use.people) : null, api: chosen(total, (key, full) => key.kind === 'api' && moduleWanted(module)(key, full)).reduce((sum, tally) => sum + tally.n, 0), database: callsOf(total.database, module), services: callsOf(total.services, module), health };
}
const modulesIn = (total: Parts): string[] => [...new Set([...Object.keys(total.requests).map(readRequestKey).filter(({ kind, route }) => WAITED_FOR.has(kind) && route !== OTHER).map(({ route }) => moduleOf(route)), ...Object.keys(total.use).filter((name) => name !== OTHER)])];
const deploymentOf = (f: AppFrame) => f.service?.config?.revisions[0] ?? null;

export const modules = (query: URLSearchParams, now: number): Promise<ModulesView> =>
  once('modules', query, [], async () => {
    const f = await appFrame(query, now);
    const current = await loadApp(f, ['requests', 'use', 'services'], f.range.from, f.range.to);
    return { meta: noteCompleteness(f, current), rows: modulesIn(current.total).map((module) => moduleRow(module, current.total, f.settings)).sort((a, b) => b.views - a.views || b.n - a.n), known: reportsFrom(f, current.rows) < f.range.to, lastDeployment: deploymentOf(f) };
  });

const PROFILE_DAYS = 14;
async function useProfile(f: AppFrame, module: string): Promise<ModuleView['profile']> {
  const cells = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => ({ views: 0, hours: 0 })));
  const { dataFrom, forwardTo } = f.checkpoint;
  const to = Math.min(floorDay(f.now), forwardTo ?? 0);
  const from = Math.max(to - PROFILE_DAYS * DAY_MS, dataFrom ?? Infinity, f.checkpoint.reportsFrom ?? Infinity);
  const hours: number[] = [];
  for (let hour = floorHour(from); hour < to; hour += HOUR_MS) hours.push(hour);
  const found = f.service ? await readAppHours(f.service.id, ['use'], hours) : [];
  found.forEach((parts, i) => {
    if (!parts) return;
    const cell = cells[weekdayOf(hours[i])][hourOfDay(hours[i])];
    cell.hours += 1;
    cell.views += parts.use?.[module]?.views ?? 0;
  });
  return { cells: cells.map((day) => day.map((cell) => (cell.hours ? cell.views / cell.hours : null))), days: found.filter(Boolean).length / 24 };
}

export const moduleDetail = (query: URLSearchParams, now: number): Promise<ModuleView | null> =>
  once('module', query, ['module'], async () => {
    const f = await appFrame(query, now);
    const name = query.get('module') ?? '';
    const current = await loadApp(f, ['requests', 'use', 'services'], f.range.from, f.range.to);
    if (!modulesIn(current.total).includes(name) && !moduleNames().includes(name)) return null;
    const wanted = moduleWanted(name);
    const [compared, seen, profile] = await Promise.all([loadBefore(f, ['requests'], current), errorsSeen(f), useProfile(f, name)]);
    const use = current.total.use[name];
    const since = reportsFrom(f, current.rows);
    const reported = (t: number) => t + STEP[f.range.grain] > since;
    return {
      known: since < f.range.to,
      meta: noteCompleteness(f, current),
      row: moduleRow(name, current.total, f.settings),
      compared: comparedOf(compared, wanted),
      rows: pointsOf(current.rows, wanted),
      previousRows: compared ? pointsOf(compared.before.rows, wanted) : [],
      use: current.rows.map(({ t, parts }) => ({ t, views: parts && reported(t) ? (parts.use[name]?.views ?? 0) : null, people: parts && reported(t) ? people(parts.use[name]?.people ?? []) : null })),
      profile,
      web: use?.web ?? 0,
      app: use?.app ?? 0,
      routes: routeRows(current.total, wanted, compared && { before: compared.before.total, same: compared.same.total }).slice(0, 100),
      errors: seen.filter((error: ErrorSummary) => error.module === name).slice(0, 20),
      depends: Object.entries(current.total.services).filter(([, tally]) => tally.modules[name]).map(([service, tally]) => ({ ...serviceRow(service, tally, f.settings), n: tally.modules[name] })).sort((a, b) => b.n - a.n),
      lastDeployment: deploymentOf(f),
    };
  });

/* ── sessions ────────────────────────────────────────────────────────────────────────────────── */

const ACTIVE_MS = 5 * 60_000;

export async function sessions(query: URLSearchParams, now: number, { reveal, mayAsk }: { reveal: boolean; mayAsk: boolean }): Promise<SessionsView> {
  const view = await once('sessions', query, [], async (): Promise<Omit<SessionsView, 'who' | 'mayAsk'>> => {
    // The shortest periods are kept by the hour here: sessions are counted once an hour.
    const short = ['15m', '30m', '1h'].includes(query.get('range') ?? '');
    const asked = new URLSearchParams(query);
    if (short) asked.set('range', 'today');
    const f = await appFrame(asked, now);
    // The app's sessions are in the app's own database, whichever service is looked at.
    const own = projectsOf(f.settings)[0]?.id;
    const owner = own ? sessionsOwner(own) : null;
    const today = floorDay(now);
    const [current, usage, month, active] = await Promise.all([
      loadApp(f, ['sessions'], f.range.from, f.range.to, f.range.grain === 'slot' ? 'hour' : f.range.grain, owner),
      loadApp(f, ['use'], f.range.from, f.range.to),
      loadApp(f, ['sessions'], today - 29 * DAY_MS, now, 'day', owner),
      sessionsSince(now - ACTIVE_MS).catch(() => null),
    ]);
    const total = current.total.sessions;
    const peopleIn = (rows: readonly AppRow[]) => {
      const tally = mergeParts(rows.flatMap((row) => (row.parts ? [row.parts] : []))).sessions;
      return tally ? people(tally.people) : null;
    };
    const best = current.rows.reduce<{ t: number; active: number } | null>((top, { t, parts }) => (parts?.sessions && parts.sessions.active > (top?.active ?? 0) ? { t, active: parts.sessions.active } : top), null);
    // Counted here and not read from the log: the log's history and completeness say nothing about it.
    const meta = { ...f.meta, completeness: null, backfilling: false, dataFrom: month.rows.find((row) => row.parts?.sessions)?.t ?? null };
    return {
      meta,
      widened: short,
      now: active && { sessions: active.length, people: new Set(active.map((row) => row.userId)).size },
      daily: peopleIn(month.rows.slice(-1)),
      weekly: peopleIn(month.rows.slice(-7)),
      monthly: peopleIn(month.rows),
      daysKnown: month.rows.filter((row) => row.parts?.sessions).length,
      peak: best,
      started: total?.started ?? null,
      failedSignIns: reportsFrom(f, usage.rows) < f.range.to ? usage.total.signIns.failed : null,
      minutes: { median: total ? quantile(total.minutes, 0.5, TIME_LAYOUT) : null, average: total ? average(total.minutes) : null, n: total?.minutes.n ?? 0 },
      points: current.rows.map(({ t, parts }) => ({ t, active: parts?.sessions?.active ?? null, people: parts?.sessions ? people(parts.sessions.people) : null })),
      departments: Object.entries(total?.departments ?? {}).map(([name, marks]) => ({ name, people: people(marks) })).sort((a, b) => b.people - a.people),
      devices: Object.entries(total?.devices ?? {}).map(([name, count]) => ({ name, sessions: count })).sort((a, b) => b.sessions - a.sessions),
      app: total?.app ?? 0,
      web: total?.web ?? 0,
      modules: Object.entries(usage.total.use).filter(([name]) => name !== OTHER).map(([module, use]) => ({ module, people: people(use.people), views: use.views })).sort((a, b) => b.people - a.people || b.views - a.views),
    };
  });
  if (!reveal || !mayAsk) return { ...view, who: null, mayAsk };
  const rows = (await sessionsSince(now - 30 * 60_000)).sort((a, b) => (b.lastActiveAt ?? 0) - (a.lastActiveAt ?? 0)).slice(0, 200);
  const departments = await departmentsOf(rows.map((row) => row.userId));
  return { ...view, mayAsk, who: rows.map((row) => ({ id: row.id, name: row.userName, department: departments.get(row.userId) ?? '', device: row.device, browser: row.browser, app: row.app, ip: row.ip, startedAt: row.startedAt, lastActiveAt: row.lastActiveAt })) };
}

