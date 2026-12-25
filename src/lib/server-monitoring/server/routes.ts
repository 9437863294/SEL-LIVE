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
  context: AccessRequestContext;
  rights: MonitoringRights;
  query: URLSearchParams;
  now: number;
}
interface Route {
  right: MonitoringRight;
  work: (call: Call) => Promise<unknown>;
}

/** Every look at who somebody is, and every export, leaves a line in the audit trail. */
const audit = ({ context, request }: Call, action: string, details: Record<string, unknown>) =>
  logServerActivity({ userId: context.userId, userName: context.userName, userEmail: context.userEmail ?? undefined, module: MONITORING_MODULE, action, details, source: 'api', ...requestProvenance(request) });
/** Whether addresses and names are shown: asked for, and allowed. Asking without the right is refused, not ignored. */
async function reveals(call: Call, what: string): Promise<boolean> {
  if (call.query.get('reveal') !== '1') return false;
  if (!call.rights.sensitive) throw new AccessDeniedError(`This needs ${MONITORING_MODULE} › ${RIGHT_NAMES.sensitive}.`);
  await audit(call, 'View Sensitive Monitoring Data', { screen: what, search: call.query.toString().slice(0, 500) });
  return true;
}
/** Errors and log lines shown beside something else still need their own permission. */
const within = <T extends { errors: unknown[]; logs?: unknown[] }>(view: T, rights: MonitoringRights): T => ({ ...view, ...(rights.errors ? {} : { errors: [] }), ...(view.logs && !rights.logs ? { logs: [] } : {}) });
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
  const settings = readSettings(input);
  const changes = changesBetween(before, settings);
  if (Object.keys(changes).length) {
    await storeSettings(settings, { id: context.userId, name: context.userName }, now);
    forgetLive();
    forgetViews();
    forgetAppLive();
    forgetAppViews();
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
  }
  return settingsView(true);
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
  'GET people': { right: 'errorsManage', work: async ({ query }) => ({ people: await assignable(query.get('q') ?? '') }) },
  'PUT error': { right: 'errorsManage', work: saveError },
  'GET logs': { right: 'logs', work: async (call) => logs(call.query, call.now, { reveal: await reveals(call, 'Logs'), sensitive: call.rights.sensitive, mayExport: call.rights.logsExport }) },
  'GET logs-export': { right: 'logsExport', work: takeLogs },
  'GET searches': { right: 'logs', work: async ({ context }) => ({ searches: await savedSearches(context.userId) }) },
  'PUT searches': { right: 'logs', work: async ({ request, context, now }) => ({ searches: await saveSearch(context.userId, await request.json().catch(() => null), now) }) },
  'GET traces': { right: 'traces', work: ({ query, now }) => traces(query, now) },
  'GET trace': { right: 'traces', work: async (call) => within(found(await traceDetail(call.query, call.now, await reveals(call, 'Traces')), 'Nothing is kept of this trace. Google keeps request logs for 30 days.'), call.rights) },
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
