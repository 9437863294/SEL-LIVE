import 'server-only';

/** What each screen shows, put together from the loader. Rights are checked before any of this runs. */

import { SLOT_MINUTES, emptyPoint, mergeCells, pointOf, type Point } from '../aggregate';
import { healthOf, loadFlag, scalingEvents } from '../health';
import { METRICS } from '../metrics';
import { HIGH_SHARE, atCeiling, busiest, businessSplit, enoughDays, highestIndex, longestHigh, quietWindow, recurringPeaks, spikes, sustainedPeak, weekProfile } from '../peaks';
import type { MonitoringSettings } from '../settings';
import { DAY_MS, HOUR_MS, SLOT_MS, dayStartMs, dayKeyOf, floorDay, floorHour, resolveRange, isRangePreset, type TimeRange } from '../time';
import type { ConnectionCheck, DashboardView, InfrastructureRow, InfrastructureView, Meta, NetworkView, PeakLoadView, Resource, ResourceView, ServiceOption, SettingsView } from '../types';
import { REQUEST_LOG, iso } from './app-collector';
import { readAppCheckpoint } from './app-store';
import { ShortCache } from './cache';
import { asGoogleError, canConnect, ownIdentity, ownProjectId, ownServiceName, providers } from './google';
import { blocking, type Reading } from './collector';
import { liveEnd, loadStretch, readLive, type Scope, type Stretch } from './loader';
import { db, loadSettings, projectsOf, readCheckpoint, readResources, type Checkpoint } from './store';

const STALE_AFTER = 2 * HOUR_MS + 30 * 60_000;
const PROFILE_DAYS = 28;
/** How far back an hour is compared with the same hour of other days. */
const SPIKE_DAYS = 14;

const answers = new ShortCache<unknown>(20_000, 80);
export const forgetViews = (): void => answers.clear();
/** The same question within twenty seconds, from anybody, is one piece of work. */
const once = <T>(name: string, query: URLSearchParams, make: () => Promise<T>): Promise<T> => {
  const key = ['range', 'from', 'to', 'service', 'resource'].map((field) => query.get(field) ?? '').join('|');
  return answers.get(`${name}|${key}`, make) as Promise<T>;
};

export interface Frame {
  settings: MonitoringSettings;
  range: TimeRange;
  resources: Resource[];
  service: Resource | null;
  scope: Scope;
  recent: Reading | null;
  checkpoint: Checkpoint;
  meta: Meta;
  now: number;
}

function rangeFrom(query: URLSearchParams, now: number): TimeRange {
  const asked = query.get('range');
  const preset = isRangePreset(asked) ? asked : 'today';
  // The shortest ranges end where Google's figures are complete, not in slots still filling up.
  const asOf = preset === '15m' || preset === '30m' || preset === '1h' ? liveEnd(now) : now;
  return resolveRange(preset, asOf, { from: query.get('from'), to: query.get('to') });
}

/** Resources seen in the last hours that no collection has recorded yet, so a new setup shows them. */
function withLive(resources: Resource[], recent: Reading | null, environment: string): Resource[] {
  const known = new Set(resources.map((resource) => resource.id));
  const added = [...(recent?.found.values() ?? [])]
    .filter((found) => !known.has(found.id))
    .map(({ slots: _slots, ...who }): Resource => ({ ...who, environment, firstSeenAt: null, lastSeenAt: null, syncedAt: null, config: null, configError: null }));
  return [...resources, ...added].sort((a, b) => a.name.localeCompare(b.name));
}

export function pickService(services: Resource[], asked: string | null, settings: MonitoringSettings, recent: Reading | null): Resource | null {
  const requests = (resource: Resource) => [...(recent?.found.get(resource.id)?.slots.values() ?? [])].reduce((sum, cells) => sum + (cells.sums.requests?.v ?? 0), 0);
  return (
    services.find((service) => service.id === asked) ??
    services.find((service) => settings.primaryService && service.name === settings.primaryService) ??
    services.find((service) => service.name === ownServiceName()) ??
    [...services].sort((a, b) => requests(b) - requests(a) || (b.lastSeenAt ?? 0) - (a.lastSeenAt ?? 0))[0] ??
    null
  );
}

const METRIC_NAMES: Record<string, string> = Object.fromEntries(METRICS.map((spec) => [spec.key, spec.metric]));

function liveOf(recent: Reading | null, at: number): Meta['live'] {
  if (!recent) return { state: 'off', message: 'No Google Cloud project is set up.', at: null };
  const problem = blocking(recent);
  if (problem) {
    const partly = recent.found.size > 0;
    return { state: problem.kind === 'notConnected' ? 'off' : partly ? 'partial' : 'error', message: problem.message, at: partly ? at : null };
  }
  return { state: 'ok', message: recent.failed.size ? `Not available in this project: ${[...recent.failed.keys()].map((key) => METRIC_NAMES[key]).join(', ')}.` : null, at };
}

export async function frame(query: URLSearchParams, now: number): Promise<Frame> {
  const settings = await loadSettings();
  const projects = projectsOf(settings);
  const range = rangeFrom(query, now);
  const stored = await readResources(settings);
  const asked = query.get('service');
  const project = stored.find((resource) => resource.id === asked)?.project ?? projects.find((item) => asked?.startsWith(`${item.id}~`))?.id ?? projects[0]?.id ?? null;
  const [recent, checkpoint] = await Promise.all([project ? readLive(project, now) : null, readCheckpoint(project ?? '-')]);
  const resources = withLive(stored, recent, projects.find((item) => item.id === project)?.environment ?? 'Production');
  const services = resources.filter((resource) => resource.kind === 'run');
  const service = pickService(services, asked, settings, recent);
  const beside = resources.filter((resource) => resource.project === (service?.project ?? project));
  const databases = beside.filter((resource) => resource.kind === 'firestore');
  const scope: Scope = {
    run: service?.id ?? null,
    firestore: (databases.find((database) => database.name === '(default)') ?? databases[0])?.id ?? null,
    uptime: beside.find((resource) => resource.kind === 'uptime')?.id ?? null,
  };
  return {
    settings,
    range,
    resources,
    service,
    scope,
    recent,
    checkpoint,
    now,
    meta: {
      range,
      services: services.map(optionOf),
      service: service?.id ?? null,
      now,
      lastCollectedAt: checkpoint.lastSuccessAt,
      lastAttemptAt: checkpoint.lastAttemptAt,
      collectionError: checkpoint.lastError,
      stale: checkpoint.lastSuccessAt !== null && now - checkpoint.lastSuccessAt > STALE_AFTER,
      dataFrom: checkpoint.dataFrom,
      backfilling: checkpoint.forwardTo !== null && !checkpoint.backfillDone,
      completeness: null,
      live: liveOf(recent, now),
      refreshSeconds: settings.refreshSeconds,
    },
  };
}
export const optionOf = ({ id, name, region, environment }: Resource): ServiceOption => ({ id, name, region, environment });

/** Whole hours measured, of those the range has since the history starts. */
function completeness(range: TimeRange, stretch: Stretch, dataFrom: number | null): number | null {
  if (dataFrom === null) return null;
  const from = Math.max(range.from, dataFrom);
  const expected = Math.ceil((range.to - from) / HOUR_MS);
  return expected > 0 ? Math.min(1, stretch.hours.filter((point) => point.t + HOUR_MS > from).length / expected) : null;
}

const load = (f: Frame, from: number, to: number, grain: TimeRange['grain']) => loadStretch(f.scope, from, to, grain, f.recent, f.checkpoint.dataFrom);
const both = (f: Frame) => Promise.all([load(f, f.range.from, f.range.to, f.range.grain), load(f, f.range.previous.from, f.range.previous.to, f.range.grain)]);
/** The period before, when all of it was measured: part of a period is nothing to compare with. */
const compared = (f: Frame, previous: Stretch): Point => {
  const { from, to } = f.range.previous;
  return completeness({ ...f.range, from, to }, previous, f.checkpoint.dataFrom) === 1 && f.checkpoint.dataFrom! <= from ? previous.point : emptyPoint(from);
};
const complete = (f: Frame, stretch: Stretch): Meta => ({ ...f.meta, completeness: completeness(f.range, stretch, f.checkpoint.dataFrom) });

/** The last fifteen minutes Google has settled. */
function recentPoint(f: Frame): Point | null {
  const end = liveEnd(f.now);
  const cells = Object.values(f.scope).flatMap((id) => {
    const slots = id ? f.recent?.found.get(id)?.slots : undefined;
    return slots ? [3, 2, 1].map((back) => slots.get(end - back * SLOT_MS) ?? null) : [];
  });
  const held = cells.filter(Boolean);
  const slots = new Set([3, 2, 1].filter((back) => f.scope.run && f.recent?.found.get(f.scope.run)?.slots.has(end - back * SLOT_MS)));
  return held.length ? pointOf(end - 3 * SLOT_MS, mergeCells(held), slots.size * SLOT_MINUTES) : null;
}

/** Sessions with a sign of life in the last five minutes: a count, never who. */
async function activeUsers(now: number): Promise<number | null> {
  try {
    const answer = await db().collection('userSessions').where('lastActiveAt', '>=', new Date(now - 5 * 60_000)).count().get();
    return answer.data().count;
  } catch {
    return null;
  }
}

export const dashboard = (query: URLSearchParams, now: number): Promise<DashboardView> =>
  once('dashboard', query, async () => {
    const f = await frame(query, now);
    const today = dayStartMs(dayKeyOf(now));
    const [[current, previous], day, pattern, users] = await Promise.all([both(f), load(f, today, now, 'hour'), load(f, today - PROFILE_DAYS * DAY_MS, now, 'day'), activeUsers(now)]);
    const recent = recentPoint(f);
    const config = f.service?.config ?? null;
    return {
      meta: complete(f, current),
      health: healthOf(recent, config?.maxInstances ?? null, f.settings),
      recent,
      today: day.measured ? day.point : null,
      todayPeak: sustainedPeak(day.slots, 'requests'),
      total: current.point,
      previous: compared(f, previous),
      rows: current.rows,
      previousRows: previous.rows,
      profile: weekProfile(pattern.hours),
      config,
      activeUsers: users,
      lastDeployment: config?.revisions[0] ?? null,
      hasFirestore: f.scope.firestore !== null,
      hasUptime: f.scope.uptime !== null,
    };
  });

async function infrastructureRow(f: Frame, resource: Resource): Promise<{ row: InfrastructureRow; stretch: Stretch }> {
  const scope: Scope = { run: null, firestore: null, uptime: null, [resource.kind]: resource.id };
  const recent = resource.project === f.service?.project || f.recent?.found.has(resource.id) ? f.recent : await readLive(resource.project, f.now);
  const { dataFrom } = resource.project === f.service?.project ? f.checkpoint : await readCheckpoint(resource.project);
  const stretch = await loadStretch(scope, f.range.from, f.range.to, f.range.grain, recent, dataFrom);
  const events = resource.kind === 'run' ? scalingEvents(stretch.slots) : null;
  const now = resource.kind === 'run' ? recentPoint({ ...f, scope, recent }) : null;
  return {
    stretch,
    row: {
      resource,
      total: stretch.point,
      health: resource.kind === 'run' ? healthOf(now, resource.config?.maxInstances ?? null, f.settings).state : 'unknown',
      flag: resource.kind === 'run' ? loadFlag(stretch.point, f.settings.thresholds) : 'unknown',
      scaleUps: events?.ups ?? null,
      scaleDowns: events?.downs ?? null,
    },
  };
}

export const infrastructure = (query: URLSearchParams, now: number): Promise<InfrastructureView> =>
  once('infrastructure', query, async () => {
    const f = await frame(query, now);
    const list = f.resources.filter((resource) => resource.kind !== 'uptime').sort((a, b) => b.kind.localeCompare(a.kind) || a.name.localeCompare(b.name));
    const [stretch, ...rows] = await Promise.all([load(f, f.range.from, f.range.to, f.range.grain), ...list.slice(0, 25).map((resource) => infrastructureRow(f, resource).then(({ row }) => row))]);
    return { meta: complete(f, stretch), rows };
  });

export const resourceDetail = (query: URLSearchParams, now: number): Promise<ResourceView | null> =>
  once('resource', query, async () => {
    const f = await frame(query, now);
    const resource = f.resources.find((item) => item.id === query.get('resource'));
    if (!resource) return null;
    const { row, stretch } = await infrastructureRow(f, resource);
    return { meta: complete(f, stretch), row, rows: stretch.rows };
  });

const highestOf = (points: readonly Point[], key: 'reads' | 'received' | 'sent') => {
  const best = points.reduce<Point | null>((top, point) => ((point[key] ?? 0) > (top?.[key] ?? 0) ? point : top), null);
  return best ? { t: best.t, value: best[key]! } : null;
};
const requestsAt = (point: Point | null) => (point ? { t: point.t, requests: point.requests! } : null);

function daysOf(hours: readonly Point[]): Point[] {
  const days = new Map<number, Point>();
  for (const hour of hours) {
    if (hour.requests === null) continue;
    const day = floorDay(hour.t);
    const held = days.get(day) ?? { ...emptyPoint(day), requests: 0 };
    held.requests! += hour.requests;
    days.set(day, held);
  }
  return [...days.values()];
}

export const peakLoad = (query: URLSearchParams, now: number): Promise<PeakLoadView> =>
  once('peakLoad', query, async () => {
    const f = await frame(query, now);
    const [current, previous] = await both(f);
    const { slots } = current;
    // An hour the period cuts, or one still running, is no hour to compare with others.
    const hours = current.hours.filter((hour) => hour.t >= f.range.from && hour.t + HOUR_MS <= f.range.to);
    const config = f.service?.config ?? null;
    const profile = weekProfile(hours);
    const requests = sustainedPeak(slots, 'requests');
    const threshold = requests ? requests.value * HIGH_SHARE : 0;
    const high = longestHigh(slots, 'requests', threshold);
    return {
      meta: complete(f, current),
      total: current.point,
      previous: compared(f, previous),
      rows: current.rows,
      previousRows: previous.rows,
      profile,
      config,
      businessHours: f.settings.businessHours,
      business: businessSplit(hours, f.settings.businessHours),
      busiestHour: requestsAt(busiest(hours)),
      busiestDay: requestsAt(busiest(daysOf(current.hours))),
      busiestWeekday: profile.days >= 7 ? highestIndex(profile.byWeekday) : null,
      sustained: { requests, cpu: sustainedPeak(slots, 'cpu'), memory: sustainedPeak(slots, 'memory'), latency: sustainedPeak(slots, 'p95') },
      longestHigh: high && { period: high, threshold },
      enoughDays: enoughDays(hours),
      recurring: recurringPeaks(hours),
      quiet: quietWindow(profile),
      ceiling: atCeiling(slots, config?.maxInstances ?? null),
      highs: { reads: highestOf(hours, 'reads'), received: highestOf(hours, 'received'), sent: highestOf(hours, 'sent') },
    };
  });

export const network = (query: URLSearchParams, now: number): Promise<NetworkView> =>
  once('network', query, async () => {
    const f = await frame(query, now);
    const { from, to } = f.range;
    const first = floorHour(from);
    const [[current, previous], earlier] = await Promise.all([both(f), load(f, first - SPIKE_DAYS * DAY_MS, first, 'hour')]);
    // Only whole hours are compared: one still running, or cut by the period, says too little.
    const hours = [...earlier.hours, ...current.hours.filter((hour) => hour.t >= from && hour.t + HOUR_MS <= Math.min(to, liveEnd(now)))];
    const found = (['sent', 'received'] as const).flatMap((direction) => spikes(hours.map((hour) => ({ t: hour.t, value: hour[direction] })), from).map((spike) => ({ ...spike, direction })));
    return {
      meta: complete(f, current),
      total: current.point,
      previous: compared(f, previous),
      rows: current.rows,
      previousRows: previous.rows,
      sentBy: current.total.sums.sent?.by ?? {},
      receivedBy: current.total.sums.received?.by ?? {},
      spikes: found.sort((a, b) => b.t - a.t).slice(0, 20),
      seconds: current.point.minutes * 60,
    };
  });

/* ── settings ────────────────────────────────────────────────────────────────────────────────── */

export async function settingsView(canManage: boolean): Promise<SettingsView> {
  const settings = await loadSettings();
  const project = projectsOf(settings)[0]?.id ?? null;
  const [resources, checkpoint, app] = await Promise.all([readResources(settings), readCheckpoint(project ?? '-'), readAppCheckpoint(project ?? '-')]);
  return {
    settings,
    canManage,
    ownProject: ownProjectId(),
    services: resources.filter((resource) => resource.kind === 'run').map(optionOf),
    runs: [...checkpoint.runs, ...app.runs].sort((a, b) => b.at - a.at).slice(0, 16),
    dataFrom: checkpoint.dataFrom,
    backfilling: (checkpoint.forwardTo !== null && !checkpoint.backfillDone) || (app.forwardTo !== null && !app.backfillDone),
    lastCollectedAt: checkpoint.lastSuccessAt,
  };
}

/** Try each thing the module depends on and say what is missing. Reads only. */
export async function connectionChecks(now: number): Promise<ConnectionCheck[]> {
  const settings = await loadSettings();
  const project = projectsOf(settings)[0]?.id ?? null;
  const checks: ConnectionCheck[] = [];
  const add = (key: string, label: string, state: ConnectionCheck['state'], detail: string, fix: string | null = null) => checks.push({ key, label, state, detail, fix });

  if (project) add('project', 'Google Cloud project', 'ok', project);
  else add('project', 'Google Cloud project', 'failed', 'Not known.', 'Add the project below.');

  const identity = await ownIdentity();
  if (identity) add('identity', 'Runs as', 'ok', identity);
  else if (canConnect()) add('identity', 'Runs as', 'warning', 'An identity is set, but its name is known only on Google Cloud.');
  else add('identity', 'Runs as', 'failed', 'This server has no Google Cloud identity.', 'Open this page in the deployed app. A development server does not connect.');
  const who = identity ?? 'the service account the app runs as';

  let metrics = 0;
  let service: { name: string; region: string } | null = null;
  if (project) {
    try {
      const spec = METRICS.find((item) => item.key === 'instances')!;
      const series = await providers().metrics.series(project, spec, floorHour(now) - HOUR_MS, liveEnd(now));
      metrics = series.length;
      const own = series.find((item) => item.labels['resource.labels.service_name'] === ownServiceName()) ?? series[0];
      if (own) service = { name: own.labels['resource.labels.service_name'], region: own.labels['resource.labels.location'] };
      if (metrics) add('monitoring', 'Cloud Monitoring', 'ok', `${metrics} Cloud Run service${metrics === 1 ? '' : 's'} reporting.`);
      else add('monitoring', 'Cloud Monitoring', 'warning', 'Connected, but no Cloud Run service reported in the last hour.', 'Check that the project is the one the app is deployed in.');
    } catch (error) {
      const known = asGoogleError(error);
      add('monitoring', 'Cloud Monitoring', 'failed', known.message, known.kind === 'disabled' ? 'Enable monitoring.googleapis.com in the project.' : known.kind === 'permission' ? `Grant Monitoring Viewer (roles/monitoring.viewer) to ${who}.` : null);
    }
  }
  if (project && service) {
    try {
      await providers().resources.service(project, service.region, service.name);
      add('run', 'Cloud Run configuration', 'ok', `${service.name}, ${service.region}`);
    } catch (error) {
      const known = asGoogleError(error);
      add('run', 'Cloud Run configuration', 'failed', known.message, known.kind === 'disabled' ? 'Enable run.googleapis.com in the project.' : known.kind === 'permission' ? `Grant Cloud Run Viewer (roles/run.viewer) to ${who}.` : null);
    }
  } else add('run', 'Cloud Run configuration', 'warning', 'Not tried: no service is known yet.');

  if (project) {
    const tried = async (key: string, label: string, api: string, role: string, ask: () => Promise<[ConnectionCheck['state'], string, string | null]>) => {
      try {
        add(key, label, ...(await ask()));
      } catch (error) {
        const known = asGoogleError(error);
        add(key, label, 'failed', known.message, known.kind === 'disabled' ? `Enable ${api} in the project.` : known.kind === 'permission' ? `Grant ${role} to ${who}.` : null);
      }
    };
    await tried('logging', 'Cloud Logging', 'logging.googleapis.com', 'Logs Viewer (roles/logging.viewer)', async () => {
      const { entries } = await providers().logs.entries(project, { filter: `logName="${REQUEST_LOG(project)}" AND timestamp>="${iso(now - HOUR_MS)}"`, newestFirst: true, size: 1 });
      return entries.length ? ['ok', 'Requests are in the log.', null] : ['warning', 'Connected, but no request was logged in the last hour.', 'Check that request logs are not excluded in Cloud Logging.'];
    });
    const { ops } = settings;
    await tried('schedules', 'Cloud Scheduler', 'cloudscheduler.googleapis.com', 'Cloud Scheduler Viewer (roles/cloudscheduler.viewer)', async () => {
      const list = await providers().operations.jobs(project, ops.schedulerRegion);
      return list.length ? ['ok', `${list.length} jobs in ${ops.schedulerRegion}.`, null] : ['warning', `No job in ${ops.schedulerRegion}.`, 'Create the jobs, or set their region under Cost and service levels.'];
    });
    if (service) {
      const { region } = service;
      await tried('builds', 'Firebase App Hosting', 'firebaseapphosting.googleapis.com', 'Firebase App Hosting Viewer (roles/firebaseapphosting.viewer)', async () => ['ok', `${(await providers().operations.builds(project, region)).length} builds.`, null]);
    }
    const database = (await readResources(settings)).find((resource) => resource.kind === 'firestore' && resource.project === project);
    if (database) await tried('backups', 'Firestore backups', 'firestore.googleapis.com', 'Cloud Datastore Viewer (roles/datastore.viewer)', async () => {
      const { schedules, count } = await providers().operations.backups(project, database.name, database.region);
      return schedules.length ? ['ok', `${schedules.length} schedules, ${count} backups.`, null] : ['warning', 'No backup is scheduled.', 'Schedule one in Google Cloud: Firestore › Disaster recovery.'];
    });
    await tried('trace', 'Cloud Trace', 'cloudtrace.googleapis.com', 'Cloud Trace User (roles/cloudtrace.user)', async () => {
      // A trace that cannot exist: being told so is what shows that asking is allowed.
      await providers().traces.spans(project, '0'.repeat(31) + '1');
      return ['ok', 'Connected.', null];
    });
  }

  // Only whether it is there. Its value never leaves the server.
  if (process.env.CRON_SECRET) add('secret', 'Scheduler secret', 'ok', 'CRON_SECRET is set.');
  else add('secret', 'Scheduler secret', 'failed', 'CRON_SECRET is not set, so scheduled collection is refused.', 'Set CRON_SECRET for the deployed app and use the same value in the scheduler jobs.');

  const { lastSuccessAt, lastError } = await readCheckpoint(project ?? '-');
  if (lastSuccessAt === null) add('collection', 'Hourly collection', 'warning', lastError ?? 'Has not run yet.', 'Create the scheduler jobs (docs/server-monitoring.md).');
  else if (now - lastSuccessAt > STALE_AFTER) add('collection', 'Hourly collection', 'failed', lastError ?? 'Has stopped: nothing was collected for more than two hours.', 'Check the hourly-summary job in Cloud Scheduler.');
  else add('collection', 'Hourly collection', lastError ? 'warning' : 'ok', lastError ?? 'Running.');
  return checks;
}
