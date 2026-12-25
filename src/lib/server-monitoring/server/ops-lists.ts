import 'server-only';

/** Alerts, incidents, preferences, the set-up steps and the sending of reports. */

import { buildWorkbookBuffer } from '@/lib/report-excel';
import { authenticateUserById } from '@/lib/access-control-server';
import { hasPermission } from '@/lib/access-control';
import { sendEmail } from '@/lib/mail';

import { MONITORING_COLLECTIONS as C } from '../collections';
import { fullDay } from '../format';
import { inMaintenance, type Alert, type AlertStatus } from '../ops/alerts';
import type { Incident } from '../ops/incidents';
import { KNOWN_JOBS } from '../ops/known-jobs';
import { REPORT_TYPES, duePeriod, type Report } from '../ops/reports';
import { ruleFor, type Every, type Person } from '../ops/settings';
import { readPreferences, type AlertDetailView, type AlertRow, type AlertSetup, type AlertsView, type IncidentRow, type IncidentsView, type Preferences, type SetupStep } from '../ops/views';
import { monitoringRightsFrom, type MonitoringRights } from '../permissions';
import type { MonitoringSettings } from '../settings';
import { DAY_MS, dayKeyOf, toIstInput } from '../time';
import type { ConnectionCheck } from '../types';
import { HOOK_KINDS, readHooks, viewHook } from './notify';
import { alertRef } from './alert-engine';
import { incidentRef } from './incident-store';
import { readCopy, type Schedules } from './ops-sync';
import { db, loadSettings, projectsOf, readResources } from './store';


/* ── alerts ──────────────────────────────────────────────────────────────────────────────────── */

const ALERTS_MOST = 300;
const rowOf = ({ deliveries, ...alert }: Alert): AlertRow => ({ ...alert, told: deliveries.filter((item) => item.sentAt !== null).length, undelivered: deliveries.filter((item) => item.sentAt === null && item.error).length });

export async function listAlerts(now: number): Promise<AlertsView> {
  const [{ docs }, settings, hooks, ran] = await Promise.all([db().collection(C.alerts).where('openedAt', '>', 0).orderBy('openedAt', 'desc').limit(ALERTS_MOST).get(), loadSettings(), readHooks(), alertRunRef().get()]);
  const rows = docs.map((document) => rowOf(document.data() as Alert));
  const active = rows.filter((row) => row.status !== 'cleared');
  const window = inMaintenance(settings.ops.alerts.maintenance, now);
  return { rows, open: active.length, critical: active.filter((row) => row.severity === 'critical').length, unacknowledged: active.filter((row) => row.status === 'open').length, maintenance: window && { to: window.to, reason: window.reason }, ranAt: ran.data()?.at ?? null, now, recipients: settings.ops.alerts.recipients.length, channels: hooks.length };
}
export const alertRunRef = () => db().collection(C.checkpoints).doc('alerts');

const known = (id: unknown): id is string => typeof id === 'string' && /^[\w.~-]{3,300}$/.test(id) && !id.startsWith('now~');
export async function alertDetail(id: string, now: number): Promise<AlertDetailView | null> {
  if (!known(id)) return null;
  const alert = (await alertRef(id).get()).data() as Alert | undefined;
  if (!alert) return null;
  const [settings, hooks, { docs }] = await Promise.all([loadSettings(), readHooks(), db().collection(C.incidents).where('links.alerts', 'array-contains', id).limit(20).get()]);
  return { alert, rule: ruleFor(settings.ops, alert.type, alert.target), channels: { app: 'In the app', email: 'Email', ...Object.fromEntries(hooks.map((hook) => [`hook-${hook.id}`, `${hook.name} (${HOOK_KINDS[hook.kind]})`])) }, now, incidents: docs.map((document) => document.data() as Incident).map(({ id: own, number, title }) => ({ id: own, number, title })) };
}
/** Taken on, or given to somebody. A cleared alert is history and stays as it is. */
export async function changeAlert(id: string, change: { acknowledge?: boolean; owner?: Person | null }, by: Person, now: number): Promise<{ alert: Alert; changes: Record<string, { from: unknown; to: unknown }> } | string | null> {
  if (!known(id)) return null;
  return db().runTransaction(async (transaction) => {
    const alert = (await transaction.get(alertRef(id))).data() as Alert | undefined;
    if (!alert) return null;
    if (alert.status === 'cleared') return 'This alert is over already.';
    const changes: Record<string, { from: unknown; to: unknown }> = {};
    const update: Partial<Alert> = {};
    if (change.acknowledge && alert.status === 'open') {
      Object.assign(update, { status: 'acknowledged' satisfies AlertStatus, acknowledgedAt: now, acknowledgedBy: by, owner: alert.owner ?? by });
      changes.status = { from: 'Open', to: 'Acknowledged' };
    }
    if (change.owner !== undefined && (change.owner?.id ?? null) !== (alert.owner?.id ?? null)) {
      update.owner = change.owner;
      changes.owner = { from: alert.owner?.name ?? null, to: change.owner?.name ?? null };
    }
    if (Object.keys(update).length) transaction.set(alertRef(id), update, { merge: true });
    return { alert: { ...alert, ...update }, changes };
  });
}
export async function alertSetup(): Promise<AlertSetup> {
  const settings = await loadSettings();
  const [hooks, resources] = await Promise.all([readHooks(), readResources(settings)]);
  return { settings: settings.ops.alerts, hooks: hooks.map(viewHook), services: [...new Set(resources.filter((resource) => resource.kind === 'run').map((resource) => resource.name))].sort(), emailReady: Boolean(process.env.SMTP_HOST && process.env.SMTP_USER) };
}

/* ── incidents ───────────────────────────────────────────────────────────────────────────────── */

export async function listIncidents(now: number): Promise<IncidentsView> {
  const { docs } = await db().collection(C.incidents).where('createdAt', '>', 0).orderBy('createdAt', 'desc').limit(500).get();
  const all = docs.map((document) => document.data() as Incident);
  const done = all.filter((incident) => incident.resolvedAt !== null && incident.resolvedAt > now - 90 * DAY_MS);
  return { rows: all.map(({ id, number, title, status, priority, service, module: owner, team, startedAt, updatedAt, resolvedAt, reopened, owner: person }): IncidentRow => ({ id, number, title, status, priority, service, module: owner, team, startedAt, updatedAt, resolvedAt, reopened, owner: person?.name ?? null })), now, resolve: done.length ? done.reduce((sum, incident) => sum + incident.resolvedAt! - incident.startedAt, 0) / done.length / 60_000 : null };
}
export const incidentDetail = async (id: string): Promise<Incident | null> => (/^[\w.~-]{3,320}$/.test(id) ? (((await incidentRef(id).get()).data() as Incident | undefined) ?? null) : null);

/* ── the Dashboard, as each person wants it ──────────────────────────────────────────────────── */

const preferenceRef = (userId: string) => db().collection(C.preferences).doc(userId.replace(/\//g, '_'));
export const loadPreferences = async (userId: string): Promise<Preferences> => readPreferences((await preferenceRef(userId).get()).data());
export async function savePreferences(userId: string, input: unknown, now: number): Promise<Preferences> {
  const preferences = readPreferences(input);
  await preferenceRef(userId).set({ ...preferences, updatedAt: now });
  return preferences;
}

/* ── set-up ──────────────────────────────────────────────────────────────────────────────────── */

/** The ten steps, from what the connection check found and what is set. Reads only; nothing is switched on from here. */
export async function setupSteps(checks: readonly ConnectionCheck[]): Promise<SetupStep[]> {
  const settings = await loadSettings();
  const project = projectsOf(settings)[0]?.id ?? null;
  const [resources, schedules, cost, hooks] = await Promise.all([readResources(settings), readCopy<Schedules>('schedules', project ?? '-'), readCopy<{ exportedAt: number | null }>('cost', project ?? '-'), readHooks()]);
  const found = (key: string) => checks.find((check) => check.key === key);
  const identity = found('identity');
  const who = identity?.state === 'ok' ? identity.detail : `firebase-app-hosting-compute@${project ?? 'PROJECT'}.iam.gserviceaccount.com`;
  const failed = checks.filter((check) => check.state === 'failed');
  const disabled = failed.filter((check) => check.fix?.startsWith('Enable'));
  const refused = failed.filter((check) => check.fix?.startsWith('Grant'));
  const step = (key: string, title: string, state: SetupStep['state'], detail: string, todo: string | null = null, command: string | null = null): SetupStep => ({ key, title, state, detail, todo, command });
  const from = (key: string, title: string): SetupStep => {
    const check = found(key);
    return check ? step(key, title, check.state === 'ok' ? 'done' : 'todo', check.detail, check.fix) : step(key, title, 'unknown', 'Not tried yet.');
  };
  const missing = KNOWN_JOBS.filter((job) => job.name.startsWith('server-monitoring-') && !schedules.data?.jobs.some((item) => item.name === job.name && item.enabled));
  const { alerts, cost: billing } = settings.ops;
  const of = (kind: string) => resources.filter((item) => item.kind === kind).length;
  return [
    from('project', 'Google Cloud project'),
    step('resources', 'Resources found', resources.length ? 'done' : 'todo', resources.length ? `Services: ${of('run')}. Databases: ${of('firestore')}. Uptime checks: ${of('uptime')}.` : 'None yet.', resources.length ? null : 'They are found by the first hourly collection.'),
    step('apis', 'Google APIs switched on', disabled.length ? 'todo' : checks.length ? 'done' : 'unknown', disabled.length ? disabled.map((check) => check.label).join(', ') : 'None is reported as switched off.', disabled.length ? 'An administrator of the project switches them on.' : null, disabled.length ? `gcloud services enable ${disabled.map((check) => /[\w.]+\.googleapis\.com/.exec(check.fix!)?.[0]).filter(Boolean).join(' ')} --project ${project}` : null),
    step('roles', 'Permission to read', refused.length ? 'todo' : checks.length ? 'done' : 'unknown', refused.length ? refused.map((check) => check.label).join(', ') : 'None is reported as missing.', refused.length ? 'An administrator of the project gives the app’s service account these roles. They only read.' : null, refused.length ? refused.map((check) => `gcloud projects add-iam-policy-binding ${project} --member "serviceAccount:${who}" --role ${/roles\/[\w.]+/.exec(check.fix!)?.[0]} --condition=None`).join('\n') : null),
    from('monitoring', 'Metrics'),
    from('logging', 'Logs'),
    !billing.table ? step('billing', 'Billing export', 'optional', 'Not connected.', 'Switch on the export to BigQuery in Google Cloud Billing, then enter its table under Cost and service levels.') : cost.error ? step('billing', 'Billing export', 'todo', cost.error, 'Give the service account BigQuery Job User on the project and BigQuery Data Viewer on the dataset.') : cost.at ? step('billing', 'Billing export', 'done', 'Read.') : step('billing', 'Billing export', 'unknown', 'Entered, and read with the next daily collection.'),
    schedules.data ? step('scheduler', 'Scheduled jobs', missing.length || found('secret')?.state === 'failed' ? 'todo' : 'done', found('secret')?.state === 'failed' ? found('secret')!.detail : missing.length ? `Missing or paused: ${missing.map((job) => job.name).join(', ')}.` : 'All six run.', found('secret')?.state === 'failed' ? found('secret')!.fix : missing.length ? 'Create them as docs/server-monitoring.md describes.' : null) : step('scheduler', 'Scheduled jobs', schedules.error ? 'todo' : 'unknown', schedules.error ?? 'Cloud Scheduler has not been read yet.', schedules.error ? 'Give the service account Cloud Scheduler Viewer (roles/cloudscheduler.viewer).' : null),
    step('notifications', 'Notifications', alerts.recipients.length || hooks.length ? 'done' : 'todo', alerts.recipients.length || hooks.length ? `People: ${alerts.recipients.length}. Channels: ${hooks.length}.` : 'Nobody is told of an alert.', alerts.recipients.length || hooks.length ? null : 'Choose people under Alerts › Rules and channels.'),
    step('health', 'Monitoring itself', found('collection')?.state === 'ok' ? 'done' : 'todo', found('collection')?.detail ?? 'Not known.', found('collection')?.fix ?? null),
  ];
}

/* ── scheduled reports ───────────────────────────────────────────────────────────────────────── */

export async function workbookOf(report: Report): Promise<Buffer> {
  const used = new Set<string>();
  const sheets = [
    { name: 'Summary', columns: [{ header: 'Part', key: 'a', width: 34 }, { header: 'Figure', key: 'b', width: 34 }, { header: 'Value', key: 'c', width: 24 }, { header: 'Note', key: 'd', width: 44 }], rows: [{ a: report.title, b: 'Period', c: report.period, d: report.comparedWith ? `Compared with ${report.comparedWith}` : '' }, { a: '', b: 'Made on', c: fullDay(report.generatedAt), d: `Sources: ${report.sources.join(', ')}` }, ...report.summary.map((line) => ({ a: 'Summary', b: '', c: '', d: line })), ...report.sections.flatMap((item) => item.figures.map((figure) => ({ a: item.title, b: figure.label, c: figure.value, d: figure.note ?? '' })))] },
    ...report.sections.flatMap((item) =>
      item.tables.filter((table) => table.rows.length).map((table) => {
        // Excel takes 31 characters, none of these, and no name twice.
        let name = table.title.replace(/[\\/?*[\]:]/g, ' ').slice(0, 28);
        for (let i = 2; used.has(name.toLowerCase()); i += 1) name = `${name.slice(0, 25)} ${i}`;
        used.add(name.toLowerCase());
        return { name, columns: table.columns.map((column, i) => ({ header: column.label, key: `c${i}`, width: column.right ? 14 : 30 })), rows: table.rows.map((row) => Object.fromEntries(row.map((cell, i) => [`c${i}`, cell ?? 'No data']))) };
      }),
    ),
  ];
  return Buffer.from(await buildWorkbookBuffer(sheets));
}

const site = () => (process.env.APP_BASE_URL || 'https://seltech.store').replace(/\/$/, '');
const escape = (value: string) => value.replace(/[&<>"']/g, (sign) => `&#${sign.charCodeAt(0)};`);
export const reportLink = (report: Pick<Report, 'type' | 'audience'>, from: number, to: number): string => `/server-monitoring/reports?${new URLSearchParams({ type: report.type, audience: report.audience, range: 'custom', from: toIstInput(from), to: toIstInput(to) })}`;

const SEND_FOR_MS = 200_000;
const reportsRef = () => db().collection(C.checkpoints).doc('reports');
/**
 * The reports due today, and those of a Monday or a 1st on which not all of them went out. `cut` when
 * the time was up: the job is then run again, and goes on where this one stopped.
 */
export async function sendReports(build: (plan: MonitoringSettings['ops']['reports'][number], query: URLSearchParams, person: Person, rights: MonitoringRights) => Promise<Report>, now: number, timeLeft: (budget: number) => boolean = () => true): Promise<{ sent: number; skipped: number; cut: boolean; problems: string[] }> {
  const { ops } = await loadSettings();
  const done = ((await reportsRef().get()).data() ?? {}) as Partial<Record<Every, string>>;
  const result = { sent: 0, skipped: 0, cut: false, problems: [] as string[] };
  const troubled = new Set<Every>();
  // The very first time there is no mark yet to miss.
  const begun = Object.fromEntries((['weekly', 'monthly'] as const).filter((every) => !done[every] && duePeriod(every, now)).map((every) => [every, 'begun']));
  if (Object.keys(begun).length) await reportsRef().set(begun, { merge: true });
  const dueOf = (every: Every) => {
    const today = duePeriod(every, now);
    if (today || every === 'daily') return today;
    const late = duePeriod(every, now - DAY_MS) ?? duePeriod(every, now - 2 * DAY_MS);
    // Without a mark nothing was ever sent: a plan made on a Tuesday waits for its Monday.
    return late && done[every] && done[every] !== late.key ? late : null;
  };
  for (const plan of ops.reports) {
    const due = dueOf(plan.every);
    if (!due) continue;
    for (const person of plan.recipients) {
      if (!timeLeft(SEND_FOR_MS)) {
        result.cut = true;
        return result;
      }
      const ref = db().collection(C.copies).doc(`report~${plan.id}~${due.key}~${person.id.replace(/\//g, '_')}`);
      // Written before it is sent: a second run on the same day must not send it again.
      const mine = await db().runTransaction(async (transaction) => {
        const held = (await transaction.get(ref)).data();
        const today = dayKeyOf(now);
        const tries = held?.day === today ? held.tries : 0;
        if (held?.sentAt || tries >= 3 || (held?.claimedAt ?? 0) > now - 10 * 60_000) return false;
        transaction.set(ref, { plan: plan.id, type: plan.type, person: person.id, claimedAt: now, sentAt: null, day: today, tries: tries + 1 });
        return true;
      });
      if (!mine) {
        result.skipped += 1;
        continue;
      }
      try {
        // Made for each person, with what that person may see today.
        const context = await authenticateUserById(person.id);
        const rights = monitoringRightsFrom((action, resource) => hasPermission(context.access, resource, action));
        const email = context.userEmail;
        if (!rights.reports || !rights.reportsExport) throw new Error('has no permission for reports any more');
        if (!email) throw new Error('has no email address');
        const query = new URLSearchParams({ range: 'custom', from: toIstInput(due.from), to: toIstInput(due.to) });
        const report = await build(plan, query, person, rights);
        const link = site() + reportLink(report, due.from, due.to);
        const answer = await sendEmail({ to: email, subject: `[SEL Live] ${REPORT_TYPES[plan.type].title}, ${report.period}`, text: `${report.summary.join('\n')}\n\n${link}`, html: `<h2 style="font:600 18px sans-serif">${escape(REPORT_TYPES[plan.type].title)}</h2><p style="font:14px sans-serif;color:#555">${escape(report.period)}</p><ul style="font:14px sans-serif">${report.summary.map((line) => `<li>${escape(line)}</li>`).join('')}</ul><p style="font:14px sans-serif"><a href="${escape(link)}">Open the report</a> to print it. The figures are in the attached workbook.</p>`, attachments: [{ filename: `${plan.type}-${due.key}.xlsx`, content: await workbookOf(report) }] });
        // It does not throw, it says so.
        if ((answer as { success?: boolean } | undefined)?.success === false) throw new Error('could not be sent an email: check the mail account of the app');
        await ref.set({ sentAt: now }, { merge: true });
        result.sent += 1;
      } catch (error) {
        const why = error instanceof Error ? error.message.slice(0, 160) : 'could not be sent';
        await ref.set({ error: why, claimedAt: 0 }, { merge: true });
        result.problems.push(`${plan.type}: ${why}`);
        troubled.add(plan.every);
      }
    }
  }
  // Marked when all went out, so that the next days know whether something is left.
  const marks = Object.fromEntries((['weekly', 'monthly'] as const).flatMap((every) => { const due = dueOf(every); return due && !troubled.has(every) ? [[every, due.key]] : []; }));
  if (Object.keys(marks).length) await reportsRef().set(marks, { merge: true });
  return result;
}
