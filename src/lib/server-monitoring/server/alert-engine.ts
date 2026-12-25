import 'server-only';

/**
 * The alerts, every five minutes: look at everything once, open what has been bad for long enough,
 * clear what is over, then send what is waiting. An alert is one document whose id follows from what
 * it is about, and every step is a transaction, so two runs at once open one alert and send one message.
 */

import { pointOf } from '../aggregate';
import { MONITORING_COLLECTIONS as C } from '../collections';
import { DELIVERY_TRIES, alertTitle, inMaintenance, judge, retryAfter, type Alert, type AlertEvent, type AlertType, type Delivery, type Observation } from '../ops/alerts';
import { dayValues, dearDays, totalOf } from '../ops/cost';
import { lastDue } from '../ops/cron';
import { ruleFor } from '../ops/settings';
import { spikes } from '../peaks';
import type { MonitoringSettings } from '../settings';
import { DAY_MS, HOUR_MS, MINUTE_MS, SLOT_MS, dayKeyOf, dayStartMs, floorDay, floorHour } from '../time';
import { appFrame, loadApp } from './app-loader';
import { readAppCheckpoint } from './app-store';
import { providers, type BuildInfo } from './google';
import { incidentFromAlert } from './incident-store';
import { liveEnd, loadStretch } from './loader';
import { deliver, messageOf, readHooks, type Hook } from './notify';
import { newestSlips } from './deployments';
import { readCopy, readCost, type Schedules } from './ops-sync';
import { db, loadSettings, projectsOf, readCheckpoint } from './store';
import { frame, type Frame } from './views';

export const alertRef = (id: string) => db().collection(C.alerts).doc(id);
/** What is open for one thing now, and when it was last told about. */
const markRef = (key: string) => alertRef(`now~${key}`);
const keyOf = (type: AlertType, target: string) => `${type}~${target.replace(/[^\w.-]+/g, '_').slice(0, 120)}`;

/* ── looking ─────────────────────────────────────────────────────────────────────────────────── */

const WATCHED_SLOTS = 24;
const attempt = async (name: string, look: () => Promise<Observation[]>): Promise<Observation[]> => {
  try {
    return await look();
  } catch (error) {
    // One thing that cannot be looked at must not keep the others from being seen.
    console.error(`[server-monitoring alerts ${name}]`, error instanceof Error ? `${error.name}: ${error.message}` : 'unknown error');
    return [];
  }
};

function watchServices(f: Frame): Observation[] {
  const out: Observation[] = [];
  const end = liveEnd(f.now);
  const times = Array.from({ length: WATCHED_SLOTS }, (_, i) => end - (WATCHED_SLOTS - i) * SLOT_MS);
  for (const resource of f.resources) {
    const slots = f.recent?.found.get(resource.id)?.slots;
    if (!slots) continue;
    if (resource.kind === 'uptime') {
      out.push({ type: 'availability', target: resource.name, value: null, slots: times.map((t) => { const passed = slots.has(t) ? pointOf(t, slots.get(t)!, 5).uptime : null; return { t, value: passed === null ? null : (1 - passed) * 100 }; }) });
      continue;
    }
    if (resource.kind !== 'run') continue;
    const points = times.map((t) => (slots.has(t) ? pointOf(t, slots.get(t)!, 5) : null));
    const line = (type: AlertType, value: (point: NonNullable<(typeof points)[number]>) => number | null, sampled = false) =>
      out.push({ type, target: resource.name, value: null, slots: points.map((point, i) => ({ t: times[i], value: point && value(point), ...(sampled ? { samples: point?.requests ?? 0 } : {}) })) });
    line('latency', (point) => point.p95, true);
    line('errors', (point) => (point.requests ? ((point.s5 ?? 0) / point.requests) * 100 : null), true);
    line('cpu', (point) => point.cpu && point.cpu * 100);
    line('memory', (point) => point.memory && point.memory * 100);
    const most = resource.config?.maxInstances;
    if (most) line('instances', (point) => point.instances && (point.instances / most) * 100);
  }
  return out;
}

async function watchHours(f: Frame): Promise<Observation[]> {
  const hour = floorHour(f.now) - HOUR_MS;
  // Google is still adding to an hour that has only just ended.
  if (f.now - floorHour(f.now) < 8 * MINUTE_MS) return [];
  const { hours } = await loadStretch(f.scope, hour - 14 * DAY_MS, hour + HOUR_MS, 'hour', f.recent, f.checkpoint.dataFrom);
  const last = hours.find((point) => point.t === hour);
  const found = (value: (point: (typeof hours)[number]) => number | null): number | null => {
    if (!last || value(last) === null) return null;
    const [spike] = spikes(hours.map((point) => ({ t: point.t, value: value(point) })), hour, 1);
    return spike ? spike.value / spike.usual : 0;
  };
  const out: Observation[] = [];
  if (f.scope.firestore) out.push({ type: 'reads', target: 'Firestore', value: found((point) => point.reads) });
  if (f.service) out.push({ type: 'network', target: f.service.name, value: found((point) => (point.sent === null && point.received === null ? null : (point.sent ?? 0) + (point.received ?? 0))) });
  const limit = f.settings.ops.levels.dailyReads;
  if (limit && f.scope.firestore) {
    const today = await loadStretch(f.scope, floorDay(f.now), f.now, 'hour', f.recent, f.checkpoint.dataFrom);
    out.push({ type: 'readLimit', target: 'Firestore', value: today.point.reads === null ? null : (today.point.reads / limit) * 100, detail: 'Document reads since midnight.' });
  }
  return out;
}

async function watchApp(now: number): Promise<Observation[]> {
  const f = await appFrame(new URLSearchParams({ range: '1h' }), now);
  const { total, hours } = await loadApp(f, ['services', 'jobs'], f.range.from, f.range.to);
  if (!hours) return [];
  return Object.entries(total.services).map(([target, tally]) => ({ type: 'integration', target, value: tally.n ? ((tally.failed + tally.timeouts + tally.auth + tally.quota) / tally.n) * 100 : null, samples: tally.n, detail: tally.auth > tally.failed ? 'Most were refused: its key or permission may have ended.' : tally.quota > tally.failed ? 'Most were over its quota.' : '' }));
}

async function watchJobs(project: string, settings: MonitoringSettings, now: number): Promise<Observation[]> {
  const region = settings.ops.schedulerRegion;
  const jobs = await providers().operations.jobs(project, region);
  await db().collection(C.copies).doc(`schedules~${project}`).set({ data: JSON.stringify({ region, jobs } satisfies Schedules), at: now, error: null, triedAt: now });
  const f = await appFrame(new URLSearchParams({ range: '24h' }), now);
  const { total } = await loadApp(f, ['jobs'], now - DAY_MS, now, 'hour');
  return jobs.filter((job) => job.enabled).flatMap((job): Observation[] => {
    const due = lastDue(job.schedule, job.zone, now - MINUTE_MS);
    const late = due === null ? null : (job.lastAttempt ?? 0) >= due - MINUTE_MS ? 0 : (now - due) / MINUTE_MS;
    const path = job.url.replace(/^https?:\/\/[^/]+/, '').replace(/\?.*$/, '');
    const runs = total.jobs[path]?.runs ?? [];
    const good = runs.findLastIndex((run) => run.status < 400);
    const inRow = runs.length ? runs.length - 1 - good : job.code ? 1 : 0;
    return [
      { type: 'jobMissed', target: job.name, value: late, detail: job.lastAttempt === null ? 'It has never run.' : '' },
      { type: 'jobFailed', target: job.name, value: job.code === null && !runs.length ? null : inRow },
    ];
  });
}

async function watchCopies(project: string, settings: MonitoringSettings, now: number): Promise<Observation[]> {
  const out: Observation[] = [];
  const [servers, app, builds, months, open] = await Promise.all([readCheckpoint(project), readAppCheckpoint(project), readCopy<BuildInfo[]>('deployments', project), readCost(project, now, 2), db().collection(C.security).where('review', '==', 'open').where('severity', '==', 'critical').limit(20).get()]);
  const started = [servers, app].filter((checkpoint) => checkpoint.lastAttemptAt !== null);
  if (started.length) out.push({ type: 'collection', target: 'Hourly collection', value: Math.max(...started.map((checkpoint) => (now - (checkpoint.lastSuccessAt ?? checkpoint.lastAttemptAt!)) / MINUTE_MS)), detail: started.map((checkpoint) => checkpoint.lastError).find(Boolean) ?? '' });
  const newest = builds.data?.[0];
  if (newest) out.push({ type: 'deployment', target: 'SEL Live', value: /FAIL|ERROR|TIMEOUT/.test(`${newest.state} ${newest.run?.status ?? ''}`) ? 1 : 0, detail: [newest.id, newest.message, newest.error].filter(Boolean).join(': ') });
  const today = dayKeyOf(now);
  // The newest two days are still being added to.
  const whole = months.flatMap((month) => month.days).filter((day) => dayStartMs(day.day) < floorDay(now) - DAY_MS);
  if (whole.length >= 8) {
    const days = dayValues(whole, dayStartMs);
    const last = days[days.length - 1];
    const dear = dearDays(days).find((day) => day.t === last.t);
    out.push({ type: 'cost', target: 'Google Cloud', value: dear ? dear.value / dear.usual : 0, detail: dear ? `${whole[whole.length - 1].day}: ${dear.value.toFixed(2)} ${months[0].currency}, against ${dear.usual.toFixed(2)} usually.` : '' });
  }
  const { budget, marks } = settings.ops.cost;
  const month = months.find((item) => item.month === today.slice(0, 7));
  if (budget > 0 && months.length) {
    const spent = month ? totalOf(month.days) : 0;
    for (const mark of marks) out.push({ type: 'budget', target: `${mark}% of the budget`, value: spent >= (budget * mark) / 100 ? 1 : 0, detail: `${Math.round(spent).toLocaleString('en-IN')} ${months[0].currency} of ${budget.toLocaleString('en-IN')} this month so far.` });
  }
  out.push({ type: 'security', target: 'Security & Audit', value: open.docs.length ? 1 : 0, detail: open.docs.length ? `${open.docs.length === 20 ? '20 or more' : open.docs.length} to be reviewed.` : '' });
  return out;
}

/* ── opening and clearing ────────────────────────────────────────────────────────────────────── */

const waiting = (event: AlertEvent, channels: readonly string[], now: number): Delivery[] => channels.map((channel) => ({ key: `${event}~${channel}`, event, channel, sentAt: null, tries: 0, error: null, nextAt: now }));
const pending = (deliveries: readonly Delivery[]): boolean => deliveries.some((delivery) => delivery.sentAt === null && delivery.tries < DELIVERY_TRIES);
function channelsOf({ alerts }: MonitoringSettings['ops'], hooks: readonly Hook[]): string[] {
  const people = alerts.recipients.length > 0;
  return [...(people && alerts.inApp ? ['app'] : []), ...(people && alerts.email ? ['email'] : []), ...hooks.map((hook) => `hook-${hook.id}`)];
}

type Step = 'opened' | 'cleared' | null;
export async function settle(seen: Observation, settings: MonitoringSettings, hooks: readonly Hook[], now: number): Promise<{ step: Step; alert: Alert | null }> {
  const rule = ruleFor(settings.ops, seen.type, seen.target);
  const key = keyOf(seen.type, seen.target);
  const { alerts } = settings.ops;
  return db().runTransaction(async (transaction) => {
    const mark = (await transaction.get(markRef(key))).data() as { alertId: string | null; toldAt: number | null } | undefined;
    const held = mark?.alertId ? ((await transaction.get(alertRef(mark.alertId))).data() as Alert | undefined) : undefined;
    const verdict = rule.on ? judge(seen, rule, held !== undefined) : held ? 'good' : 'unknown';
    const value = seen.slots ? (seen.slots.findLast((slot) => slot.value !== null)?.value ?? null) : seen.value;

    if (!held) {
      if (verdict !== 'bad') return { step: null, alert: null };
      const maintenance = inMaintenance(alerts.maintenance, now);
      const channels = channelsOf(settings.ops, hooks);
      const recent = mark?.toldAt != null && now - mark.toldAt < alerts.cooldownMinutes * MINUTE_MS;
      const silent = maintenance ? `Maintenance${maintenance.reason ? `: ${maintenance.reason}` : ''}` : recent ? 'The same alert was sent a short while ago' : channels.length ? null : 'No recipient or channel is set';
      const deliveries = silent ? [] : waiting('opened', channels, now);
      const alert: Alert = { id: `${key}~${now}`, key, type: seen.type, target: seen.target, severity: rule.severity, status: 'open', value, worst: value, threshold: rule.threshold, detail: seen.detail ?? '', openedAt: now, updatedAt: now, clearedAt: null, acknowledgedAt: null, acknowledgedBy: null, owner: null, escalatedAt: null, silent, incident: null, deliveries };
      transaction.set(alertRef(alert.id), { ...alert, pending: pending(deliveries) });
      transaction.set(markRef(key), { alertId: alert.id, toldAt: silent ? (mark?.toldAt ?? null) : now });
      return { step: 'opened', alert };
    }
    if (verdict === 'good') {
      // Whoever was told that it began is told that it is over, and nobody else.
      const deliveries = [...held.deliveries, ...waiting('recovered', held.deliveries.filter((item) => item.event === 'opened').map((item) => item.channel), now)];
      const alert: Alert = { ...held, status: 'cleared', clearedAt: now, updatedAt: now, deliveries };
      transaction.set(alertRef(held.id), { ...alert, pending: pending(deliveries) });
      transaction.set(markRef(key), { alertId: null, toldAt: held.silent ? (mark?.toldAt ?? null) : now });
      return { step: 'cleared', alert };
    }
    const worst = value === null ? held.worst : Math.max(held.worst ?? value, value);
    const late = alerts.escalateMinutes > 0 && alerts.escalateTo.length > 0 && held.status === 'open' && !held.escalatedAt && !held.silent && now - held.openedAt >= alerts.escalateMinutes * MINUTE_MS;
    if (!late && worst === held.worst && now - held.updatedAt < 15 * MINUTE_MS) return { step: null, alert: held };
    const deliveries = late ? [...held.deliveries, ...waiting('escalated', [...(alerts.inApp ? ['app'] : []), ...(alerts.email ? ['email'] : [])], now)] : held.deliveries;
    const alert: Alert = { ...held, value: value ?? held.value, worst, detail: seen.detail || held.detail, updatedAt: now, escalatedAt: late ? now : held.escalatedAt, deliveries };
    transaction.set(alertRef(held.id), { ...alert, pending: pending(deliveries) });
    return { step: null, alert };
  });
}

/* ── sending ─────────────────────────────────────────────────────────────────────────────────── */

const CLAIM_MS = 4 * MINUTE_MS;
export async function sendWaiting(settings: MonitoringSettings, hooks: readonly Hook[], now: number): Promise<{ sent: number; failed: number }> {
  const { docs } = await db().collection(C.alerts).where('pending', '==', true).limit(50).get();
  const result = { sent: 0, failed: 0 };
  const change = (id: string, key: string, edit: (delivery: Delivery) => Delivery | null) =>
    db().runTransaction(async (transaction) => {
      const alert = (await transaction.get(alertRef(id))).data() as Alert | undefined;
      const held = alert?.deliveries.find((delivery) => delivery.key === key);
      const next = held && edit(held);
      if (!alert || !next) return null;
      const deliveries = alert.deliveries.map((delivery) => (delivery.key === key ? next : delivery));
      transaction.set(alertRef(id), { deliveries, pending: pending(deliveries) }, { merge: true });
      return { ...alert, deliveries };
    });
  for (const document of docs) {
    for (const { key } of (document.data() as Alert).deliveries) {
      // Taken before it is sent: a second run that comes meanwhile leaves it alone.
      const alert = await change(document.id, key, (delivery) => (delivery.sentAt === null && delivery.tries < DELIVERY_TRIES && delivery.nextAt <= now ? { ...delivery, tries: delivery.tries + 1, nextAt: now + CLAIM_MS } : null));
      const delivery = alert?.deliveries.find((item) => item.key === key);
      if (!alert || !delivery) continue;
      try {
        const people = delivery.event === 'escalated' ? settings.ops.alerts.escalateTo : settings.ops.alerts.recipients;
        await deliver(delivery.channel, messageOf(alert, delivery.event), alert, delivery.event, people, hooks);
        await change(document.id, key, (item) => ({ ...item, sentAt: now, error: null }));
        result.sent += 1;
      } catch (error) {
        const message = error instanceof Error ? error.message.slice(0, 200) : 'It could not be sent.';
        await change(document.id, key, (item) => ({ ...item, error: message, nextAt: now + retryAfter(item.tries) }));
        result.failed += 1;
      }
    }
  }
  return result;
}

export async function runAlerts(now: number): Promise<{ failed: boolean; looked: number; opened: string[]; cleared: string[]; sent: number; undelivered: number }> {
  const settings = await loadSettings();
  const hooks = await readHooks();
  const project = projectsOf(settings)[0]?.id;
  const f = await frame(new URLSearchParams({ range: '1h' }), now);
  const seen = (
    await Promise.all([
      attempt('services', async () => watchServices(f)),
      attempt('hours', () => watchHours(f)),
      attempt('app', () => watchApp(now)),
      ...(project ? [attempt('jobs', () => watchJobs(project, settings, now)), attempt('copies', () => watchCopies(project, settings, now))] : []),
      // The comparison needs hours to change: once an hour is enough.
      ...(f.service && now - floorHour(now) < 10 * MINUTE_MS ? [attempt('deployments', async () => { const found = await newestSlips(f.service!.id, now); return found ? [{ type: 'regression' as const, target: f.service!.name, value: found.slips.length ? 1 : 0, detail: found.slips.length ? `After ${found.version}: ${found.slips.map((slip) => slip.what).join(', ')}.` : '' }] : []; })] : []),
    ])
  ).flat();
  const [opened, cleared]: [string[], string[]] = [[], []];
  for (const observation of seen) {
    const { step, alert } = await settle(observation, settings, hooks, now);
    if (step && alert) (step === 'opened' ? opened : cleared).push(alertTitle(alert));
    // Made again if the last run stopped between the two; the incident's id follows from the alert's.
    if (alert && alert.status !== 'cleared' && !alert.incident && !alert.silent && ruleFor(settings.ops, alert.type, alert.target).incident) await incidentFromAlert(alert, now);
  }
  const { sent, failed } = await sendWaiting(settings, hooks, now);
  return { failed: false, looked: seen.length, opened, cleared, sent, undelivered: failed };
}
