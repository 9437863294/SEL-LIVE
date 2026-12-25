import 'server-only';

/**
 * The alerts, every five minutes: look at everything once, open what has been bad for long enough,
 * clear what is over, then send what is waiting. An alert is one document whose id follows from what
 * it is about, and every step is a transaction, so two runs at once open one alert and send one message.
 */

import { pointOf } from '../aggregate';
import { MONITORING_COLLECTIONS as C } from '../collections';
import { ALERT_TYPES, DELIVERY_TRIES, alertKey, alertTitle, inMaintenance, judge, retryAfter, type Alert, type AlertEvent, type AlertType, type Delivery, type Observation } from '../ops/alerts';
import { dayValues, dearDays, totalOf } from '../ops/cost';
import { firstMissed } from '../ops/cron';
import { SECURITY_KINDS, type SecurityEvent } from '../ops/security';
import { ruleFor, type Person } from '../ops/settings';
import { spikes } from '../peaks';
import { dayName, moment } from '../format';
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
import { personFor } from './people';
import { db, loadSettings, namedApart, projectsOf, readCheckpoint } from './store';
import { frame, type Frame } from './views';

export const alertRef = (id: string) => db().collection(C.alerts).doc(id);
/** What is open for one thing now, and when it was last told about. */
const markRef = (key: string) => alertRef(`now~${key}`);

const money = (value: number) => Math.round(value).toLocaleString('en-IN');

/* ── looking ─────────────────────────────────────────────────────────────────────────────────── */

const WATCHED_SLOTS = 24;
/** What was seen, and of which kinds everything there is was looked at: an open alert of those that is not among it has lost its subject. */
interface Look {
  seen: Observation[];
  whole: AlertType[];
  /** Of which kinds the source answered at all: only then does a day of silence mean something. */
  read: AlertType[];
}
const attempt = async (name: string, look: () => Promise<Look>): Promise<Look> => {
  try {
    return await look();
  } catch (error) {
    // One thing that cannot be looked at must not keep the others from being seen.
    console.error(`[server-monitoring alerts ${name}]`, error instanceof Error ? `${error.name}: ${error.message}` : 'unknown error');
    return { seen: [], whole: [], read: [] };
  }
};

function watchServices(f: Frame): Look {
  const out: Observation[] = [];
  const end = liveEnd(f.now);
  const times = Array.from({ length: WATCHED_SLOTS }, (_, i) => end - (WATCHED_SLOTS - i) * SLOT_MS);
  // A figure Google did not hand out is not a quiet service.
  const failed = (key: 'latency' | 'requests') => f.recent?.failed.has(key) ?? true;
  for (const resource of namedApart(f.resources)) {
    const slots = f.recent?.found.get(resource.id)?.slots;
    if (!slots) continue;
    const { id } = resource;
    if (resource.kind === 'uptime') {
      out.push({ type: 'availability', target: resource.name, id, value: null, slots: times.map((t) => { const passed = slots.has(t) ? pointOf(t, slots.get(t)!, 5).uptime : null; return { t, value: passed === null ? null : (1 - passed) * 100 }; }) });
      continue;
    }
    if (resource.kind !== 'run') continue;
    const points = times.map((t) => (slots.has(t) ? pointOf(t, slots.get(t)!, 5) : null));
    const line = (type: AlertType, value: (point: NonNullable<(typeof points)[number]>) => number | null, sampled = false) =>
      out.push({ type, target: resource.name, id, value: null, slots: points.map((point, i) => ({ t: times[i], value: point && value(point), ...(sampled ? { samples: point?.requests ?? 0 } : {}) })) });
    if (!failed('latency') && !failed('requests')) line('latency', (point) => point.p95, true);
    if (!failed('requests')) line('errors', (point) => (point.requests ? ((point.s5 ?? 0) / point.requests) * 100 : null), true);
    line('cpu', (point) => point.cpu && point.cpu * 100);
    line('memory', (point) => point.memory && point.memory * 100);
    const most = resource.config?.maxInstances;
    if (most) line('instances', (point) => point.instances && (point.instances / most) * 100);
  }
  return { seen: out, whole: [], read: f.meta.live.state === 'ok' ? ['availability', 'cpu', 'memory', 'instances', ...(failed('requests') ? [] : (['errors'] as const)), ...(failed('requests') || failed('latency') ? [] : (['latency'] as const))] : [] };
}

async function watchHours(f: Frame, only: boolean): Promise<Look> {
  const hour = floorHour(f.now) - HOUR_MS;
  // Google is still adding to an hour that has only just ended.
  if (f.now - floorHour(f.now) < 8 * MINUTE_MS) return { seen: [], whole: [], read: [] };
  const { hours } = await loadStretch(f.scope, hour - 14 * DAY_MS, hour + HOUR_MS, 'hour', f.recent, f.checkpoint.dataFrom);
  const last = hours.find((point) => point.t === hour);
  const found = (value: (point: (typeof hours)[number]) => number | null): number | null => {
    if (!last || value(last) === null) return null;
    const [spike] = spikes(hours.map((point) => ({ t: point.t, value: value(point) })), hour, 1);
    return spike ? spike.value / spike.usual : 0;
  };
  const out: Observation[] = [];
  // With more than one project the name says which.
  const database = only || !f.scope.firestore ? 'Firestore' : `Firestore (${f.scope.firestore.split('~')[0]})`;
  const id = f.scope.firestore ?? undefined;
  if (f.scope.firestore) out.push({ type: 'reads', target: database, id, value: found((point) => point.reads) });
  if (f.service) out.push({ type: 'network', target: f.service.name, id: f.service.id, value: found((point) => (point.sent === null && point.received === null ? null : (point.sent ?? 0) + (point.received ?? 0))) });
  const limit = f.settings.ops.levels.dailyReads;
  if (limit && f.scope.firestore) {
    const today = await loadStretch(f.scope, floorDay(f.now), f.now, 'hour', f.recent, f.checkpoint.dataFrom);
    out.push({ type: 'readLimit', target: database, id, value: today.point.reads === null ? null : (today.point.reads / limit) * 100, detail: 'Document reads since midnight.' });
  }
  // Without a limit nothing can be near it.
  return { seen: out, whole: limit ? [] : ['readLimit'], read: ['reads', 'network', 'readLimit'] };
}

async function watchApp(now: number): Promise<Look> {
  const f = await appFrame(new URLSearchParams({ range: '30m' }), now);
  const { total, hours } = await loadApp(f, ['services', 'jobs'], f.range.from, f.range.to);
  // Cut short, it would show only how the half hour began.
  if (!hours || f.meta.cut) return { seen: [], whole: [], read: [] };
  const seen = Object.entries(total.services).map(([target, tally]): Observation => ({ type: 'integration', target, value: tally.n ? ((tally.failed + tally.timeouts + tally.auth + tally.quota) / tally.n) * 100 : null, samples: tally.n, detail: tally.auth > tally.failed ? 'Most were refused: its key or permission may have ended.' : tally.quota > tally.failed ? 'Most were over its quota.' : '' }));
  return { seen, whole: [], read: ['integration'] };
}

async function watchJobs(project: string, only: boolean, settings: MonitoringSettings, now: number): Promise<Look> {
  const region = settings.ops.schedulerRegion;
  const jobs = await providers().operations.jobs(project, region);
  await db().collection(C.copies).doc(`schedules~${project}`).set({ data: JSON.stringify({ region, jobs } satisfies Schedules), at: now, error: null, triedAt: now });
  const f = await appFrame(new URLSearchParams({ range: '24h' }), now);
  const { total } = await loadApp(f, ['jobs'], now - DAY_MS, now, 'hour');
  const seen = jobs.filter((job) => job.enabled).flatMap((job): Observation[] => {
    const target = only ? job.name : `${job.name} (${project})`;
    const due = firstMissed(job, now);
    const tally = total.jobs[job.url.replace(/^https?:\/\/[^/]+/, '').replace(/\?.*$/, '')];
    const runs = tally?.runs ?? [];
    // Calls without the right secret are not runs: they count only when Cloud Scheduler says that its own did not go well.
    const turnedAway = job.code ? Math.max(tally?.denied ?? 0, runs.at(-1) && runs.at(-1)!.status >= 400 ? 0 : 1) : 0;
    const inRow = runs.length - 1 - runs.findLastIndex((run) => run.status < 400) + turnedAway;
    return [
      { type: 'jobMissed', target, value: job.lastAttempt === null && job.since === null ? null : due === null ? 0 : (now - due) / MINUTE_MS, detail: job.lastAttempt === null ? 'It has never run.' : '' },
      { type: 'jobFailed', target, value: job.code === null && !runs.length ? null : inRow, detail: turnedAway > 1 ? 'Its calls were turned away: the secret it sends is not the one of the app.' : '' },
    ];
  });
  // Every job there is was asked for: one that is gone or paused cannot be late any more.
  return { seen, whole: only ? ['jobMissed', 'jobFailed'] : [], read: ['jobMissed', 'jobFailed'] };
}

const EVENTS_MOST = 100;
async function watchCopies(project: string, only: boolean, settings: MonitoringSettings, now: number): Promise<Look> {
  const out: Observation[] = [];
  const named = (name: string) => (only ? name : `${name} (${project})`);
  const [servers, app, builds, months, open] = await Promise.all([readCheckpoint(project), readAppCheckpoint(project), readCopy<BuildInfo[]>('deployments', project), readCost(project, now, 2), db().collection(C.security).where('review', '==', 'open').where('severity', '==', 'critical').limit(EVENTS_MOST).get()]);
  const started = [servers, app].filter((checkpoint) => checkpoint.lastAttemptAt !== null);
  if (started.length) out.push({ type: 'collection', target: named('Hourly collection'), value: Math.max(...started.map((checkpoint) => (now - (checkpoint.lastSuccessAt ?? checkpoint.lastAttemptAt!)) / MINUTE_MS)), detail: started.map((checkpoint) => checkpoint.lastError).find(Boolean) ?? '' });
  const newest = builds.data?.[0];
  if (newest) out.push({ type: 'deployment', target: named('SEL Live'), value: /FAIL|ERROR|TIMEOUT/.test(`${newest.state} ${newest.run?.status ?? ''}`) ? 1 : 0, detail: [newest.id, newest.message, newest.error].filter(Boolean).join(': ') });
  const today = dayKeyOf(now);
  // The newest two days are still being added to.
  const whole = months.flatMap((month) => month.days).filter((day) => dayStartMs(day.day) < floorDay(now) - DAY_MS);
  if (whole.length >= 8) {
    const days = dayValues(whole, dayStartMs);
    const last = days[days.length - 1];
    const dear = dearDays(days, ruleFor(settings.ops, 'cost', 'Google Cloud').threshold).find((day) => day.t === last.t);
    out.push({ type: 'cost', target: 'Google Cloud', value: dear ? dear.value / dear.usual : 0, detail: dear ? `${dayName(dear.t)} cost far more than the days before.` : '', ...(dear ? { amounts: `${money(dear.value)} ${months[0].currency}, against ${money(dear.usual)} usually.` } : {}) });
  }
  const { budget, marks } = settings.ops.cost;
  const month = months.find((item) => item.month === today.slice(0, 7));
  if (budget > 0 && months.length) {
    const spent = month ? totalOf(month.days) : 0;
    for (const mark of marks) out.push({ type: 'budget', target: `${mark}% of the budget`, value: spent >= (budget * mark) / 100 ? 1 : 0, amounts: `${money(spent)} ${months[0].currency} of ${money(budget)} this month so far.` });
  }
  // Each event by itself: one that waits for somebody must not hide the next.
  for (const document of open.docs) {
    const event = document.data() as SecurityEvent;
    out.push({ type: 'security', target: event.action.split('.').at(-1) || event.action, id: event.id, value: 1, detail: `${SECURITY_KINDS[event.kind]}, ${moment(event.at)}. Look into it on Security & Audit.` });
  }
  return { seen: out, whole: [...(open.docs.length < EVENTS_MOST ? (['security'] as const) : []), ...(only ? (['budget'] as const) : [])], read: ['budget', 'cost', 'deployment'] };
}

/* ── opening and clearing ────────────────────────────────────────────────────────────────────── */

const waiting = (event: AlertEvent, channels: readonly string[], now: number): Delivery[] => channels.map((channel) => ({ key: `${event}~${channel}`, event, channel, sentAt: null, tries: 0, error: null, nextAt: now }));
const pending = (deliveries: readonly Delivery[]): boolean => deliveries.some((delivery) => delivery.sentAt === null && delivery.tries < DELIVERY_TRIES);
function channelsOf({ alerts }: MonitoringSettings['ops'], hooks: readonly Hook[]): string[] {
  const people = alerts.recipients.length > 0;
  return [...(people && alerts.inApp ? ['app'] : []), ...(people && alerts.email ? ['email'] : []), ...hooks.map((hook) => `hook-${hook.id}`)];
}

/** Why nobody is told now, or null. */
function silenceOf({ alerts }: MonitoringSettings['ops'], channels: readonly string[], toldAt: number | null | undefined, now: number): string | null {
  const maintenance = inMaintenance(alerts.maintenance, now);
  if (maintenance) return `Maintenance${maintenance.reason ? `: ${maintenance.reason}` : ''}`;
  if (toldAt != null && now - toldAt < alerts.cooldownMinutes * MINUTE_MS) return 'The same alert was sent a short while ago';
  return channels.length || alerts.escalateTo.length ? null : 'No recipient or channel is set';
}
/** Everybody who was told that it began, or that nobody took it on, is told that it is over. */
const recovery = (held: Alert, now: number): Delivery[] => waiting('recovered', [...new Set(held.deliveries.filter((item) => item.event !== 'recovered').map((item) => item.channel))], now);

type Step = 'opened' | 'cleared' | null;
interface Mark {
  alertId: string | null;
  toldAt: number | null;
}
export async function settle(seen: Observation, settings: MonitoringSettings, hooks: readonly Hook[], now: number): Promise<{ step: Step; alert: Alert | null }> {
  const rule = ruleFor(settings.ops, seen.type, seen.target);
  const key = alertKey(seen);
  const { alerts } = settings.ops;
  return db().runTransaction(async (transaction) => {
    const mark = (await transaction.get(markRef(key))).data() as Mark | undefined;
    const held = mark?.alertId ? ((await transaction.get(alertRef(mark.alertId))).data() as Alert | undefined) : undefined;
    const verdict = rule.on ? judge(seen, rule, held !== undefined) : held ? 'good' : 'unknown';
    const value = seen.slots ? (seen.slots.findLast((slot) => slot.value !== null)?.value ?? null) : seen.value;
    const channels = channelsOf(settings.ops, hooks);
    const silent = silenceOf(settings.ops, channels, mark?.toldAt, now);

    if (!held) {
      if (verdict !== 'bad') return { step: null, alert: null };
      const deliveries = silent ? [] : waiting('opened', channels, now);
      const alert: Alert = { id: `${key}~${now}`, key, type: seen.type, target: seen.target, severity: rule.severity, status: 'open', value, worst: value, threshold: rule.threshold, detail: seen.detail ?? '', amounts: seen.amounts ?? null, openedAt: now, updatedAt: now, judgedAt: now, clearedAt: null, closed: null, acknowledgedAt: null, acknowledgedBy: null, owner: null, escalatedAt: null, silent, incident: null, deliveries };
      transaction.set(alertRef(alert.id), { ...alert, pending: pending(deliveries) });
      transaction.set(markRef(key), { alertId: alert.id, toldAt: silent ? (mark?.toldAt ?? null) : now });
      return { step: 'opened', alert };
    }
    if (verdict === 'good') {
      const deliveries = [...held.deliveries, ...recovery(held, now)];
      const alert: Alert = { ...held, status: 'cleared', clearedAt: now, updatedAt: now, judgedAt: now, deliveries };
      transaction.set(alertRef(held.id), { ...alert, pending: pending(deliveries) });
      transaction.set(markRef(key), { alertId: null, toldAt: held.silent ? (mark?.toldAt ?? null) : now });
      return { step: 'cleared', alert };
    }
    const worst = value === null ? held.worst : Math.max(held.worst ?? value, value);
    // It was kept quiet for a reason that has gone, and is still there: now it is told.
    const speaks = held.silent !== null && silent === null;
    const toldSince = Math.max(held.openedAt, mark?.toldAt ?? 0);
    const late = !speaks && alerts.escalateMinutes > 0 && alerts.escalateTo.length > 0 && held.status === 'open' && !held.escalatedAt && !held.silent && now - toldSince >= alerts.escalateMinutes * MINUTE_MS;
    if (!late && !speaks && worst === held.worst && now - held.updatedAt < 15 * MINUTE_MS) return { step: null, alert: held };
    const deliveries = [...held.deliveries, ...(speaks ? waiting('opened', channels, now) : []), ...(late ? waiting('escalated', [...(alerts.inApp ? ['app'] : []), ...(alerts.email ? ['email'] : [])], now) : [])];
    const alert: Alert = { ...held, value: value ?? held.value, worst, detail: seen.detail || held.detail, amounts: seen.amounts ?? held.amounts, updatedAt: now, judgedAt: verdict === 'unknown' ? held.judgedAt : now, escalatedAt: late ? now : held.escalatedAt, silent: speaks ? null : held.silent, deliveries };
    transaction.set(alertRef(held.id), { ...alert, pending: pending(deliveries) });
    if (speaks) transaction.set(markRef(key), { alertId: held.id, toldAt: now });
    return { step: null, alert };
  });
}

const LOST_MS = DAY_MS;
/** An alert whose subject is gone can never be seen to be over. It is closed, and says why. */
export async function closeLost(open: readonly Alert[], seen: readonly Observation[], whole: readonly AlertType[], read: readonly AlertType[], now: number): Promise<Alert[]> {
  const keys = new Set(seen.map(alertKey));
  const out: Alert[] = [];
  for (const { id, key, type, judgedAt } of open) {
    const reason = !keys.has(key) && whole.includes(type) ? (type === 'security' ? 'Somebody has looked into it.' : 'It is no longer watched.') : read.includes(type) && now - judgedAt > LOST_MS ? 'Nothing has been measured of it for a day.' : null;
    if (!reason) continue;
    const closed = await db().runTransaction(async (transaction) => {
      const mark = (await transaction.get(markRef(key))).data() as Mark | undefined;
      const held = (await transaction.get(alertRef(id))).data() as Alert | undefined;
      if (!held || held.status === 'cleared') return null;
      const deliveries = [...held.deliveries, ...recovery(held, now)];
      const alert: Alert = { ...held, status: 'cleared', clearedAt: now, updatedAt: now, closed: reason, deliveries };
      transaction.set(alertRef(id), { ...alert, pending: pending(deliveries) });
      if (mark?.alertId === id) transaction.set(markRef(key), { alertId: null, toldAt: mark.toldAt });
      return alert;
    });
    if (closed) out.push(closed);
  }
  return out;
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
  // Rights change: whoever may not open Alerts any more is not told of one either.
  const allowed = new Map<string, boolean>();
  const still = async (people: readonly Person[]) => {
    for (const { id } of people) if (!allowed.has(id)) allowed.set(id, typeof (await personFor(id, 'alerts', 'Alerts')) !== 'string');
    return people.filter(({ id }) => allowed.get(id));
  };
  for (const document of docs) {
    for (const { key } of (document.data() as Alert).deliveries) {
      // Taken before it is sent: a second run that comes meanwhile leaves it alone.
      const alert = await change(document.id, key, (delivery) => (delivery.sentAt === null && delivery.tries < DELIVERY_TRIES && delivery.nextAt <= now ? { ...delivery, tries: delivery.tries + 1, nextAt: now + CLAIM_MS } : null));
      const delivery = alert?.deliveries.find((item) => item.key === key);
      if (!alert || !delivery) continue;
      try {
        const { recipients, escalateTo } = settings.ops.alerts;
        const named = delivery.event === 'escalated' ? escalateTo : delivery.event === 'recovered' && alert.escalatedAt ? [...recipients, ...escalateTo.filter((person) => !recipients.some(({ id }) => id === person.id))] : recipients;
        const people = delivery.channel.startsWith('hook-') ? [] : await still(named);
        if (!people.length && !delivery.channel.startsWith('hook-')) throw new Error('Nobody who is set to be told may open Alerts.');
        await deliver(delivery.channel, messageOf(alert, delivery.event), alert, delivery.event, people, hooks);
      } catch (error) {
        const message = error instanceof Error ? error.message.slice(0, 200) : 'It could not be sent.';
        await change(document.id, key, (item) => ({ ...item, error: message, nextAt: now + retryAfter(item.tries) }));
        result.failed += 1;
        continue;
      }
      result.sent += 1;
      // It has gone out. That it cannot be written down must not send it again.
      for (let i = 0; i < 3; i += 1) if (await change(document.id, key, (item) => ({ ...item, sentAt: now, error: null })).then(() => true, () => false)) break;
    }
  }
  return result;
}

export async function runAlerts(now: number): Promise<{ failed: boolean; looked: number; opened: string[]; cleared: string[]; sent: number; undelivered: number }> {
  const settings = await loadSettings();
  const hooks = await readHooks();
  const projects = projectsOf(settings).map((project) => project.id);
  const only = projects.length < 2;
  const first = await frame(new URLSearchParams({ range: '1h' }), now);
  // The live figures are those of one project at a time.
  const frames = [first];
  for (const project of projects) {
    const service = first.service?.project === project ? null : first.resources.find((resource) => resource.project === project && resource.kind === 'run');
    if (service) frames.push(await frame(new URLSearchParams({ range: '1h', service: service.id }), now));
  }
  const looks = await Promise.all([
    ...frames.flatMap((f) => [
      attempt('services', async () => watchServices(f)),
      attempt('hours', () => watchHours(f, only)),
      // The comparison needs hours to change: once an hour is enough.
      ...(f.service && now - floorHour(now) < 10 * MINUTE_MS ? [attempt('deployments', async () => { const found = await newestSlips(f.service!.id, now); return { seen: found ? [{ type: 'regression' as const, target: f.service!.name, id: f.service!.id, value: found.slips.length ? 1 : 0, detail: found.slips.length ? `After ${found.version}: ${found.slips.map((slip) => slip.what).join(', ')}.` : '' }] : [], whole: [], read: ['regression'] }; })] : []),
    ]),
    attempt('app', () => watchApp(now)),
    ...projects.flatMap((project) => [attempt('jobs', () => watchJobs(project, only, settings, now)), attempt('copies', () => watchCopies(project, only, settings, now))]),
  ]);
  const seen = looks.flatMap((look) => look.seen);
  const active = (await db().collection(C.alerts).where('status', 'in', ['open', 'acknowledged']).limit(300).get()).docs.map((document) => document.data() as Alert);
  const held = new Set(active.map((alert) => alert.key));
  const [opened, cleared]: [string[], string[]] = [[], []];
  for (const observation of seen) {
    const rule = ruleFor(settings.ops, observation.type, observation.target);
    // Nearly everything is fine nearly always: only what is open or bad needs the database.
    if (!held.has(alertKey(observation)) && (!rule.on || judge(observation, rule, false) !== 'bad')) continue;
    const { step, alert } = await settle(observation, settings, hooks, now);
    if (step && alert) (step === 'opened' ? opened : cleared).push(alertTitle(alert));
    // Made again if the last run stopped between the two; the incident's id follows from the alert's.
    if (alert && alert.status !== 'cleared' && !alert.incident && !alert.silent && rule.incident) await incidentFromAlert(alert, now);
  }
  const off = ALERT_TYPES.filter((type) => !settings.ops.alerts.rules[type].on && !Object.values(settings.ops.alerts.services).some((own) => own[type]?.on));
  const closed = await closeLost(active.filter((alert) => !seen.some((item) => alertKey(item) === alert.key && judge(item, ruleFor(settings.ops, item.type, item.target), true) !== 'unknown')), seen, [...looks.flatMap((look) => look.whole), ...off], looks.flatMap((look) => look.read), now);
  cleared.push(...closed.map(alertTitle));
  const { sent, failed } = await sendWaiting(settings, hooks, now);
  return { failed: false, looked: seen.length, opened, cleared, sent, undelivered: failed };
}
