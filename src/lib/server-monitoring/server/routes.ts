import 'server-only';

/**
 * Every /api/server-monitoring request, in one table: method and path → the right it needs and the
 * work. The right is checked here, on the server, for every one of them. Reads honour Switch User.
 */

import { NextResponse } from 'next/server';

import { AccessDeniedError, accessErrorResponse, authenticateAccess, authenticateAccessViewingAs, type AccessRequestContext } from '@/lib/access-control-server';
import { hasPermission } from '@/lib/access-control';
import { logServerActivity, requestProvenance } from '@/lib/activity-logger-server';
import { dispatchNotificationServer } from '@/lib/notifications-server';

import { MONITORING_MODULE, RIGHT_NAMES, monitoringRightsFrom, type MonitoringRight, type MonitoringRights } from '../permissions';
import { readSettings, settingsProblem, type MonitoringSettings } from '../settings';
import { setTelemetry } from '../app/telemetry-config';
import { forgetAppLive } from './app-loader';
import { forgetAppViews, integrationDetail, integrations, moduleDetail, modules, pageSpeed, performance, routeDetail, sessions } from './app-views';
import { assignable, changeError, errorDetail, errors, readChange } from './error-views';
import { GoogleApiError } from './google';
import { changeAlert, alertDetail, alertSetup, incidentDetail, listAlerts, listIncidents, loadPreferences, savePreferences, setupSteps, workbookOf } from './ops-lists';
import { changeIncident, createIncident } from './incident-store';
import { HOOK_KINDS, hookProblem, saveHooks, viewHook, type HookKind } from './notify';
import { billing, capacity, databaseUsage, deployments, forgetOps, insights, jobDetail, jobs, overview, reviewEvent, security, uptime } from './ops-views';
import { noteSecurity } from './ops-sync';
import { personFor } from './people';
import { buildReport } from './report-builder';
import { readIncident } from '../ops/incidents';
import { REPORT_TYPES, isReportType, type Report } from '../ops/reports';
import type { SecurityKind } from '../ops/security';
import { forgetLive } from './loader';
import { SearchError, exportLogs, logs, saveSearch, savedSearches, traceDetail, traces } from './log-views';
import { loadSettings, storeSettings } from './store';
import { connectionChecks, dashboard, forgetViews, infrastructure, network, peakLoad, resourceDetail, settingsView } from './views';

const NO_STORE = { 'Cache-Control': 'private, no-store' } as const;
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: NO_STORE });

class RequestError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

interface Call {
  request: Request;
  context: AccessRequestContext & { viewedBy?: { userId: string; userName: string } };
  rights: MonitoringRights;
  query: URLSearchParams;
  now: number;
}
interface Route {
  right: MonitoringRight;
  work: (call: Call) => Promise<unknown>;
}

/** Who really did it. With Switch User the context is the other person's, and only what may be seen is theirs. */
const doer = ({ context }: Call): string => (context.viewedBy ? `${context.viewedBy.userName}, viewing as ${context.userName}` : context.userName);
/** Every look at who somebody is, and every export, leaves a line in the audit trail. */
const audit = ({ context, request }: Call, action: string, details: Record<string, unknown>) =>
  logServerActivity({ userId: context.viewedBy?.userId ?? context.userId, userName: context.viewedBy?.userName ?? context.userName, userEmail: context.viewedBy ? undefined : (context.userEmail ?? undefined), module: MONITORING_MODULE, action, details: context.viewedBy ? { ...details, viewedAs: context.userName } : details, source: 'api', ...requestProvenance(request) });
/** Whether addresses and names are shown: asked for, and allowed. Asking without the right is refused, not ignored. */
async function reveals(call: Call, what: string): Promise<boolean> {
  if (call.query.get('reveal') !== '1') return false;
  if (!call.rights.sensitive) throw new AccessDeniedError(`This needs ${MONITORING_MODULE} › ${RIGHT_NAMES.sensitive}.`);
  await noteSecurity('sensitive', 'warning', 'View Sensitive Monitoring Data', what, doer(call), call.now);
  await audit(call, 'View Sensitive Monitoring Data', { screen: what, search: call.query.toString().slice(0, 500) });
  return true;
}
/** Errors and log lines shown beside something else still need their own permission. */
const within = <T extends { errors: unknown[]; logs?: unknown[] }>(view: T, rights: MonitoringRights): T => ({ ...view, ...(rights.errors ? {} : { errors: [] }), ...(view.logs && !rights.logs ? { logs: [] } : {}) });
/** That a budget was passed is an alert like any other; how much was spent is for who may see Cloud Billing. */
const withoutCost = <T extends { amounts: string | null }>(alert: T, rights: MonitoringRights): T => (rights.billing ? alert : { ...alert, amounts: null });
const found = <T>(view: T | null, message: string): T => {
  if (view === null) throw new RequestError(message, 404);
  return view;
};

async function saveError(call: Call) {
  const change = readChange(await call.request.json().catch(() => null));
  if (typeof change === 'string') throw new RequestError(change);
  const done = await changeError(change, { id: call.context.userId, name: call.context.userName }, call.now);
  if (typeof done === 'string') throw new RequestError(done);
  const { title, changes, assigned } = found(done, 'This error is not kept any more.');
  if (Object.keys(changes).length) await audit(call, 'Update Error', { errorId: change.id, error: title, changes });
  if (assigned && assigned.id !== call.context.userId) {
    await dispatchNotificationServer({ userIds: [assigned.id] }, { title: 'An error was assigned to you', body: title, module: MONITORING_MODULE, itemId: change.id, link: `/server-monitoring/errors?error=${encodeURIComponent(change.id)}`, type: 'info' }).catch(() => 0);
  }
  return { saved: true };
}

async function takeLogs(call: Call) {
  const reveal = await reveals(call, 'Logs export');
  const result = await exportLogs(call.query, call.now, reveal);
  await noteSecurity('export', 'warning', 'Export Logs', result.search || 'All logs of the last hour', doer(call), call.now);
  await audit(call, 'Export Logs', { search: result.search, rows: result.rows.length, format: call.query.get('format') === 'json' ? 'JSON' : 'CSV', identitiesShown: reveal });
  return result;
}

const changesBetween = (before: MonitoringSettings, after: MonitoringSettings) =>
  Object.fromEntries(
    (Object.keys(after) as Array<keyof MonitoringSettings>)
      .filter((key) => JSON.stringify(before[key]) !== JSON.stringify(after[key]))
      .map((key) => [key, { from: before[key], to: after[key] }]),
  );

async function saveSettings({ request, context, now }: Call) {
  const input: unknown = await request.json().catch(() => null);
  const problem = settingsProblem(input);
  if (problem) throw new RequestError(problem);
  const before = await loadSettings();
  // Alerts are set on their own screen, by whoever may: this form leaves them as they are.
  const wanted = readSettings(input);
  const settings: MonitoringSettings = { ...wanted, ops: { ...wanted.ops, alerts: before.ops.alerts } };
  // Whoever may not open and take reports would silently get none.
  const known = new Set(before.ops.reports.flatMap((plan) => plan.recipients.map((person) => person.id)));
  for (const id of new Set(settings.ops.reports.flatMap((plan) => plan.recipients.map((person) => person.id)))) if (!known.has(id)) await chosen(id, 'reportsExport', 'Reports, or export them');
  const changes = changesBetween(before, settings);
  if (Object.keys(changes).length) {
    await storeSettings(settings, { id: context.userId, name: context.userName }, now);
    forgetLive();
    forgetViews();
    forgetAppLive();
    forgetAppViews();
    forgetOps();
    setTelemetry(settings.telemetry, now);
    await logServerActivity({
      userId: context.userId,
      userName: context.userName,
      userEmail: context.userEmail ?? undefined,
      module: MONITORING_MODULE,
      action: 'Update Monitoring Settings',
      details: { changes },
      source: 'api',
      ...requestProvenance(request),
    });
    await noteSecurity('settings', 'info', 'Update Monitoring Settings', Object.keys(changes).join(', '), context.userName, now);
  }
  return settingsView(true);
}

const bodyOf = async (request: Request): Promise<Record<string, unknown>> => {
  const body: unknown = await request.json().catch(() => null);
  if (typeof body !== 'object' || body === null || Array.isArray(body)) throw new RequestError('Nothing to save.');
  return body as Record<string, unknown>;
};
/** A refusal in words, or nothing there: said to the person as such. */
function done<T extends object>(result: T | string | null, gone: string): T {
  if (typeof result === 'string') throw new RequestError(result);
  return found(result, gone);
}
const me = ({ context }: Call) => ({ id: context.userId, name: context.userName });
const tracked = async (call: Call, action: string, details: Record<string, unknown>, kind: SecurityKind, resource: string) => {
  await audit(call, action, details);
  await noteSecurity(kind, 'info', action, resource, doer(call), call.now);
};
async function chosen(value: unknown, right: 'alerts' | 'incidents' | 'reportsExport', screen: string) {
  if (value === undefined || value === null) return value;
  if (typeof value !== 'string' || !/^[^/]{1,200}$/.test(value)) throw new RequestError('Choose a person.');
  const person = await personFor(value, right, screen);
  if (typeof person === 'string') throw new RequestError(person);
  return person;
}

async function saveAlert(call: Call) {
  const body = await bodyOf(call.request);
  const owner = await chosen(body.owner, 'alerts', 'Alerts');
  const { alert, changes } = done(await changeAlert(String(body.id ?? ''), { acknowledge: body.acknowledge === true, ...(owner === undefined ? {} : { owner }) }, me(call), call.now), 'This alert is not kept any more.');
  if (Object.keys(changes).length) await audit(call, 'Update Alert', { alertId: alert.id, changes });
  return { saved: true };
}
async function saveAlertSetup(call: Call) {
  const body = await bodyOf(call.request);
  if (body.hook !== undefined || body.removeHook !== undefined) {
    const hook = (typeof body.hook === 'object' && body.hook !== null ? body.hook : null) as { kind?: unknown; name?: unknown; url?: unknown } | null;
    const problem = body.hook === undefined ? null : hookProblem(hook?.kind, hook?.name, hook?.url);
    if (problem) throw new RequestError(problem);
    const hooks = await saveHooks({ ...(hook ? { add: { kind: hook.kind as HookKind, name: String(hook.name).trim(), url: String(hook.url).trim() } } : {}), ...(typeof body.removeHook === 'string' ? { remove: body.removeHook } : {}) }, call.now);
    // The address itself is a secret, and is not written into the trail.
    await tracked(call, hook ? 'Add Alert Channel' : 'Remove Alert Channel', { channel: hook ? `${HOOK_KINDS[hook.kind as HookKind]}: ${String(hook.name)}` : body.removeHook }, 'settings', 'Alert channels');
    return { ...(await alertSetup()), hooks: hooks.map(viewHook) };
  }
  const before = await loadSettings();
  const input = { ...before, ops: { ...before.ops, alerts: body.settings } };
  const problem = settingsProblem(input);
  if (problem) throw new RequestError(problem);
  const settings = readSettings(input);
  // Told people must be able to open what they are told of.
  for (const person of [...settings.ops.alerts.recipients, ...settings.ops.alerts.escalateTo]) if (![...before.ops.alerts.recipients, ...before.ops.alerts.escalateTo].some((known) => known.id === person.id)) await chosen(person.id, 'alerts', 'Alerts');
  if (JSON.stringify(settings.ops.alerts) !== JSON.stringify(before.ops.alerts)) {
    await storeSettings(settings, me(call), call.now);
    const changes = Object.fromEntries((Object.keys(settings.ops.alerts) as Array<keyof typeof settings.ops.alerts>).filter((key) => JSON.stringify(settings.ops.alerts[key]) !== JSON.stringify(before.ops.alerts[key])).map((key) => [key, { from: before.ops.alerts[key], to: settings.ops.alerts[key] }]));
    await tracked(call, 'Update Alert Rules', { changes }, 'settings', Object.keys(changes).join(', '));
  }
  return alertSetup();
}
async function saveIncident(call: Call) {
  const { id, ...raw } = await bodyOf(call.request);
  const isNew = id === undefined;
  const input = readIncident(raw, isNew, call.now);
  if (typeof input === 'string') throw new RequestError(input);
  const owner = await chosen(input.owner, 'incidents', 'Incidents');
  if (isNew) {
    const incident = await createIncident(input, owner ?? null, me(call), call.now);
    await tracked(call, 'Open Incident', { incidentId: incident.id, title: incident.title }, 'incident', `INC-${incident.number}`);
    if (owner) await tellOwner(call, incident.id, `INC-${incident.number}: ${incident.title}`, owner.id);
    return { incident };
  }
  if (typeof id !== 'string' || !/^[\w.~-]{3,320}$/.test(id)) throw new RequestError('Choose an incident.');
  const { incident, changes } = done(await changeIncident(id, input, owner, me(call), call.now), 'This incident does not exist.');
  if (Object.keys(changes).length) {
    if (changes.status) await tracked(call, 'Change Incident Status', { incidentId: id, title: incident.title, changes }, 'incident', `INC-${incident.number}`);
    else await audit(call, 'Update Incident', { incidentId: id, title: incident.title, changes });
  }
  if (owner && changes.owner) await tellOwner(call, id, `INC-${incident.number}: ${incident.title}`, owner.id);
  return { incident };
}
async function tellOwner(call: Call, id: string, title: string, userId: string) {
  if (userId !== call.context.userId) await dispatchNotificationServer({ userIds: [userId] }, { title: 'An incident was given to you', body: title, module: MONITORING_MODULE, itemId: id, link: `/server-monitoring/incidents?incident=${encodeURIComponent(id)}`, type: 'info' }).catch(() => 0);
}
async function takeReport(call: Call): Promise<Report> {
  const type = call.query.get('type');
  if (!isReportType(type)) throw new RequestError('Choose a report.');
  return buildReport(type, call.query, call.query.get('audience') === 'technical' ? 'technical' : 'management', call.rights, doer(call), call.now);
}
async function exportReport(call: Call) {
  const report = await takeReport(call);
  const format = call.query.get('format') === 'csv' ? 'CSV' : call.query.get('format') === 'print' ? 'Print' : 'Excel';
  await tracked(call, 'Export Monitoring Report', { report: REPORT_TYPES[report.type].title, period: report.period, format }, 'export', REPORT_TYPES[report.type].title);
  return { report, ...(format === 'Excel' ? { workbook: (await workbookOf(report)).toString('base64') } : {}) };
}

export const MONITORING_ROUTES: Record<string, Route> = {
  'GET dashboard': { right: 'dashboard', work: ({ query, now }) => dashboard(query, now) },
  'GET infrastructure': { right: 'infrastructure', work: ({ query, now }) => infrastructure(query, now) },
  'GET resource': {
    right: 'infrastructure',
    work: async ({ query, now }) => {
      const view = await resourceDetail(query, now);
      if (!view) throw new RequestError('This resource is not known.', 404);
      return view;
    },
  },
  'GET peak-load': { right: 'peakLoad', work: ({ query, now }) => peakLoad(query, now) },
  'GET network': { right: 'network', work: ({ query, now }) => network(query, now) },
  'GET settings': { right: 'settingsView', work: ({ rights }) => settingsView(rights.settingsManage) },
  'GET connection': { right: 'settingsView', work: async ({ now }) => ({ checks: await connectionChecks(now), at: now }) },
  'GET performance': { right: 'performance', work: ({ query, now }) => performance(query, now) },
  'GET route': { right: 'performance', work: async ({ query, now, rights }) => within(found(await routeDetail(query, now), 'Nothing was asked of this route in the period.'), rights) },
  'GET page-speed': { right: 'pageSpeed', work: ({ query, now }) => pageSpeed(query, now) },
  'GET modules': { right: 'modules', work: ({ query, now }) => modules(query, now) },
  'GET module': { right: 'modules', work: async ({ query, now, rights }) => within(found(await moduleDetail(query, now), 'This module is not known.'), rights) },
  'GET sessions': { right: 'sessions', work: async (call) => sessions(call.query, call.now, { reveal: await reveals(call, 'User Sessions'), mayAsk: call.rights.sensitive }) },
  'GET integrations': { right: 'integrations', work: ({ query, now }) => integrations(query, now) },
  'GET integration': { right: 'integrations', work: async ({ query, now, rights }) => within(found(await integrationDetail(query, now), 'This service was not called in the period.'), rights) },
  'GET errors': { right: 'errors', work: ({ query, now, rights }) => errors(query, now, rights.errorsManage) },
  'GET error': { right: 'errors', work: async ({ query, now, rights }) => found(await errorDetail(query, now, rights.errorsManage), 'This error is not kept any more.') },
  'GET people': { right: 'choosePeople', work: async ({ query }) => ({ people: await assignable(query.get('q') ?? '') }) },
  'PUT error': { right: 'errorsManage', work: saveError },
  'GET logs': { right: 'logs', work: async (call) => logs(call.query, call.now, { reveal: await reveals(call, 'Logs'), sensitive: call.rights.sensitive, mayExport: call.rights.logsExport }) },
  'GET logs-export': { right: 'logsExport', work: takeLogs },
  'GET searches': { right: 'logs', work: async ({ context }) => ({ searches: await savedSearches(context.userId) }) },
  'PUT searches': { right: 'logs', work: async ({ request, context, now }) => ({ searches: await saveSearch(context.userId, await request.json().catch(() => null), now) }) },
  'GET traces': { right: 'traces', work: ({ query, now }) => traces(query, now) },
  'GET trace': { right: 'traces', work: async (call) => within(found(await traceDetail(call.query, call.now, await reveals(call, 'Traces')), 'Nothing is kept of this trace. Google keeps request logs for 30 days.'), call.rights) },
  'GET database': { right: 'database', work: ({ query, now, rights }) => databaseUsage(query, now, rights.billing) },
  'GET jobs': { right: 'jobs', work: ({ query, now }) => jobs(query, now) },
  'GET job': { right: 'jobs', work: async ({ query, now }) => found(await jobDetail(query, now), 'This job is not known.') },
  'GET deployments': { right: 'deployments', work: async (call) => deployments(call.query, call.now, await reveals(call, 'Deployments')) },
  'GET uptime': { right: 'uptime', work: ({ query, now }) => uptime(query, now) },
  'GET billing': { right: 'billing', work: ({ now }) => billing(now) },
  'GET security': { right: 'security', work: async (call) => security(call.query, call.now, await reveals(call, 'Security & Audit')) },
  'PUT security': {
    right: 'security',
    work: async (call) => {
      const { event, changes } = done(await reviewEvent(await bodyOf(call.request), call.context.userName, call.now), 'This event is not kept any more.');
      await audit(call, 'Review Security Event', { eventId: event.id, action: event.action, changes });
      return { saved: true };
    },
  },
  'GET alerts': { right: 'alerts', work: async ({ now, rights }) => { const view = await listAlerts(now); return { ...view, rows: view.rows.map((row) => withoutCost(row, rights)) }; } },
  'GET alert': { right: 'alerts', work: async ({ query, now, rights }) => { const view = found(await alertDetail(query.get('alert') ?? '', now), 'This alert is not kept any more.'); return { ...view, alert: withoutCost(view.alert, rights), incidents: rights.incidents ? view.incidents : [] }; } },
  'PUT alert': { right: 'alertsAcknowledge', work: saveAlert },
  'GET alert-setup': { right: 'alertsManage', work: () => alertSetup() },
  'PUT alert-setup': { right: 'alertsManage', work: saveAlertSetup },
  'GET incidents': { right: 'incidents', work: ({ now }) => listIncidents(now) },
  'GET incident': { right: 'incidents', work: async ({ query, now }) => ({ incident: found(await incidentDetail(query.get('incident') ?? ''), 'This incident does not exist.'), now }) },
  'GET incident-export': {
    right: 'incidents',
    work: async (call) => {
      const incident = found(await incidentDetail(call.query.get('incident') ?? ''), 'This incident does not exist.');
      await tracked(call, 'Export Incident', { incidentId: incident.id, title: incident.title, format: 'Print' }, 'export', `INC-${incident.number}`);
      return { incident, now: call.now };
    },
  },
  'PUT incident': { right: 'incidentsManage', work: saveIncident },
  'GET insights': { right: 'insights', work: ({ query, now, rights }) => insights(query, now, rights.billing) },
  'GET capacity': { right: 'capacity', work: ({ query, now, rights }) => capacity(query, now, rights.billing) },
  'GET report': { right: 'reports', work: takeReport },
  'GET report-export': { right: 'reportsExport', work: exportReport },
  'GET overview': { right: 'dashboard', work: ({ query, now, rights }) => overview(query, now, rights) },
  'GET preferences': { right: 'dashboard', work: ({ context }) => loadPreferences(context.userId) },
  'PUT preferences': { right: 'dashboard', work: async ({ request, context, now }) => savePreferences(context.userId, await bodyOf(request), now) },
  'GET setup': { right: 'settingsView', work: async ({ now }) => ({ steps: await setupSteps(await connectionChecks(now)), at: now }) },
  'PUT settings': { right: 'settingsManage', work: saveSettings },
};

export async function serveMonitoring(request: Request, segment: { params: Promise<{ section: string }> }): Promise<Response> {
  const { section } = await segment.params;
  const name = `${request.method} ${section}`;
  try {
    const context = request.method === 'GET' ? await authenticateAccessViewingAs(request) : await authenticateAccess(request);
    if (!Object.hasOwn(MONITORING_ROUTES, name)) return json({ error: 'Not found.' }, 404);
    const route = MONITORING_ROUTES[name];
    const rights = monitoringRightsFrom((action, resource) => hasPermission(context.access, resource, action));
    if (!rights[route.right]) throw new AccessDeniedError(`This needs ${MONITORING_MODULE} › ${RIGHT_NAMES[route.right]}.`);
    return json(await route.work({ request, context, rights, query: new URL(request.url).searchParams, now: Date.now() }));
  } catch (error) {
    if (error instanceof SearchError) return json({ error: error.message }, 400);
    if (error instanceof GoogleApiError) return json({ error: error.message, kind: error.kind }, error.kind === 'quota' ? 429 : 502);
    if (error instanceof RequestError) return json({ error: error.message }, error.status);
    const { message, status } = accessErrorResponse(error);
    if (status >= 500) console.error(`[server-monitoring ${name}]`, error instanceof Error ? `${error.name}: ${error.message}` : 'unknown error');
    return json({ error: status >= 500 ? 'The monitoring data could not be read.' : message }, status);
  }
}
