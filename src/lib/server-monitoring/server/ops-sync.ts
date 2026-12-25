import 'server-only';

/**
 * Copies of what Google knows besides metrics and logs: schedules, deployments, backups, cost and
 * security events. Screens read the copies, so that opening one asks Google nothing. Each copy says
 * when it was made and what went wrong the last time.
 */

import { MARK } from '../app/lines';
import { redactText } from '../app/redact';
import { MONITORING_COLLECTIONS as C } from '../collections';
import { MONITORING_SERVICES, type CostMonth, type DayCost } from '../ops/cost';
import { classify, type SecurityEvent, type SecurityKind, type SecuritySeverity } from '../ops/security';
import type { MonitoringSettings } from '../settings';
import { DAY_MS, HOUR_MS, dayKeyOf, dayStartMs } from '../time';
import type { Resource } from '../types';
import { iso } from './app-collector';
import { GoogleApiError, asGoogleError, providers, type BackupInfo, type BuildInfo, type LogEntry, type ScheduledJob } from './google';
import { db, readResources } from './store';

export interface Copy<T> {
  /** Null: never read. */
  data: T | null;
  at: number | null;
  error: string | null;
}
const copyRef = (name: string, project: string) => db().collection(C.copies).doc(`${name}~${project}`);
export async function readCopy<T>(name: string, project: string): Promise<Copy<T>> {
  const stored = (await copyRef(name, project).get()).data();
  return { data: stored?.data ? (JSON.parse(stored.data) as T) : null, at: stored?.at ?? null, error: stored?.error ?? null };
}
/** A failure keeps the last good copy, with why it is not newer. */
async function refresh<T>(name: string, project: string, now: number, ask: () => Promise<T>): Promise<string | null> {
  try {
    await copyRef(name, project).set({ data: JSON.stringify(await ask()), at: now, error: null, triedAt: now });
    return null;
  } catch (error) {
    const { message } = asGoogleError(error);
    await copyRef(name, project).set({ error: message, triedAt: now }, { merge: true });
    return message;
  }
}

export interface Schedules {
  region: string;
  jobs: ScheduledJob[];
}
/** By database resource. */
export type Backups = Record<string, BackupInfo>;

const runRegions = (resources: readonly Resource[]) => [...new Set(resources.filter((resource) => resource.kind === 'run').map((resource) => resource.region))];
export async function syncBuilds(project: string, settings: MonitoringSettings, now: number): Promise<string | null> {
  const regions = runRegions((await readResources(settings)).filter((resource) => resource.project === project));
  if (!regions.length) return null;
  return refresh<BuildInfo[]>('deployments', project, now, async () => (await Promise.all(regions.map((item) => providers().operations.builds(project, item)))).flat().sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0)).slice(0, 100));
}
export async function syncOperations(project: string, settings: MonitoringSettings, now: number): Promise<Record<string, string | null>> {
  const resources = (await readResources(settings)).filter((resource) => resource.project === project);
  const databases = resources.filter((resource) => resource.kind === 'firestore');
  const { operations } = providers();
  const region = settings.ops.schedulerRegion;
  const [schedules, deployments, backups] = await Promise.all([
    refresh<Schedules>('schedules', project, now, async () => ({ region, jobs: await operations.jobs(project, region) })),
    syncBuilds(project, settings, now),
    databases.length ? refresh<Backups>('backups', project, now, async () => Object.fromEntries(await Promise.all(databases.map(async (database) => [database.id, await operations.backups(project, database.name, database.region)])))) : null,
  ]);
  return { schedules, deployments, backups };
}

/* ── cost ────────────────────────────────────────────────────────────────────────────────────── */

/** The names of a table cannot be a value of a query, so the table is checked against its pattern when it is saved, and again here. */
const costSql = (table: string, partitioned: boolean) => `SELECT FORMAT_DATE('%F', DATE(usage_start_time, 'Asia/Kolkata')) AS day, IFNULL(project.id, '') AS project, service.description AS service,
  SUM(cost) AS cost, SUM(IFNULL((SELECT SUM(credit.amount) FROM UNNEST(credits) AS credit), 0)) AS credits, ANY_VALUE(currency) AS currency, FORMAT_TIMESTAMP('%FT%TZ', MAX(export_time)) AS exported
FROM \`${table}\`
WHERE usage_start_time >= TIMESTAMP(@from) AND usage_start_time < TIMESTAMP(@to) ${partitioned ? 'AND _PARTITIONTIME >= TIMESTAMP_SUB(TIMESTAMP(@from), INTERVAL 1 DAY)' : ''}
GROUP BY 1, 2, 3`;

const monthsBack = (now: number, count: number): string[] => {
  const out: string[] = [];
  for (let day = dayKeyOf(now); out.length < count; day = dayKeyOf(dayStartMs(`${day.slice(0, 7)}-01`) - HOUR_MS)) out.push(day.slice(0, 7));
  return out;
};
const FIRST_MONTHS = 6;

/** This month and the last; the first time, half a year. Google adds to a day for some time after it. */
export async function syncCost(project: string, settings: MonitoringSettings, now: number): Promise<string | null> {
  const { table, maxGigabytes } = settings.ops.cost;
  if (!table) return null;
  const known = await readCopy<CostMonth>(`cost-${monthsBack(now, 2)[1]}`, project);
  const months = monthsBack(now, known.data ? 2 : FIRST_MONTHS);
  try {
    const values = { from: iso(dayStartMs(`${months[months.length - 1]}-01`)), to: iso(now) };
    const ask = (partitioned: boolean) => providers().operations.query(project, costSql(table, partitioned), values, maxGigabytes * 1e9);
    // The export is kept in daily parts, and only the parts asked for are paid for. A copy of it may not be.
    const { rows } = await ask(true).catch((error: unknown) => (error instanceof GoogleApiError && error.kind === 'unsupported' ? ask(false) : Promise.reject(error)));
    const days = new Map<string, DayCost>();
    let currency = '';
    let exportedAt: number | null = null;
    for (const [day, owner, service, cost, credits, money, exported] of rows) {
      if (!day) continue;
      const held = days.get(day) ?? { day, services: {}, credits: 0, projects: {} };
      days.set(day, held);
      const [gross, less] = [Number(cost ?? 0), Number(credits ?? 0)];
      held.services[service || 'Other'] = (held.services[service || 'Other'] ?? 0) + gross;
      held.projects[owner || 'No project'] = (held.projects[owner || 'No project'] ?? 0) + gross + less;
      held.credits += less;
      currency = money ?? currency;
      const at = Date.parse(exported ?? '');
      if (Number.isFinite(at)) exportedAt = Math.max(exportedAt ?? 0, at);
    }
    // A month the export knows nothing of is not written as a month without cost.
    for (const month of months) {
      const own = [...days.values()].filter((day) => day.day.startsWith(month)).sort((a, b) => a.day.localeCompare(b.day));
      if (own.length) await copyRef(`cost-${month}`, project).set({ data: JSON.stringify({ month, currency, days: own, exportedAt, readAt: now } satisfies CostMonth), at: now, error: null, triedAt: now });
    }
    await copyRef('cost', project).set({ data: JSON.stringify({ exportedAt, currency, rows: rows.length }), at: now, error: null, triedAt: now });
    return null;
  } catch (error) {
    const { message } = asGoogleError(error);
    await copyRef('cost', project).set({ error: message, triedAt: now }, { merge: true });
    return message;
  }
}
/** Months from the oldest to this one; the ones never read are left out. */
export const readCost = async (project: string, now: number, count: number): Promise<CostMonth[]> => (await Promise.all(monthsBack(now, count).map((month) => readCopy<CostMonth>(`cost-${month}`, project)))).flatMap((copy) => (copy.data ? [copy.data] : [])).reverse();
export const ownCost = (day: DayCost): number => Object.entries(day.services).reduce((sum, [name, value]) => sum + (MONITORING_SERVICES.test(name) ? value : 0), 0);

/* ── security events ─────────────────────────────────────────────────────────────────────────── */

export const securityRef = (id: string) => db().collection(C.security).doc(id);
const text = (value: unknown): string => (typeof value === 'string' ? value : '');

interface AuditPayload {
  methodName?: unknown;
  serviceName?: unknown;
  resourceName?: unknown;
  status?: { code?: number };
  authenticationInfo?: { principalEmail?: unknown };
  request?: unknown;
  serviceData?: unknown;
}
export function securityEvent(entry: LogEntry): SecurityEvent | null {
  const payload = entry.protoPayload as AuditPayload | undefined;
  const at = Date.parse(entry.timestamp ?? '');
  const method = text(payload?.methodName);
  if (!payload || !method || !entry.insertId || !Number.isFinite(at)) return null;
  const service = text(payload.serviceName);
  const deltas = (payload.serviceData as { policyDelta?: { bindingDeltas?: Array<{ action?: string }> } } | undefined)?.policyDelta?.bindingDeltas;
  const found = classify({ method, service, code: payload.status?.code ?? 0, added: Array.isArray(deltas) ? JSON.stringify(deltas.filter((delta) => delta?.action !== 'REMOVE')) : null, policy: JSON.stringify(payload.request ?? null) });
  if (!found) return null;
  return { id: `g~${at}~${entry.insertId.replace(/[^\w-]/g, '')}`, at, ...found, source: 'Google Cloud', action: method.slice(0, 160), service, resource: redactText(text(payload.resourceName), { max: 300 }), actor: text(payload.authenticationInfo?.principalEmail).slice(0, 200), review: 'open', note: '', reviewedBy: null, reviewedAt: null };
}

const SECURITY_PAGES = 4;
/** The audit log since the last time, an hour of it again for what came late. What was reviewed stays so. */
export async function collectSecurity(project: string, now: number): Promise<string | null> {
  const ref = copyRef('security', project);
  const stored = (await ref.get()).data();
  const from = Math.max(now - 7 * DAY_MS, (stored?.to ?? now - DAY_MS) - HOUR_MS);
  try {
    const filter = `logName="projects/${project}/logs/cloudaudit.googleapis.com%2Factivity" AND timestamp>="${iso(from)}" AND timestamp<"${iso(now)}" AND NOT jsonPayload.${MARK}:*`;
    let page: string | undefined;
    let reached = now;
    for (let i = 0; i < SECURITY_PAGES; i += 1) {
      const answer = await providers().logs.entries(project, { filter, newestFirst: false, size: 500, fields: 'insertId,timestamp,protoPayload(methodName,serviceName,resourceName,status,authenticationInfo/principalEmail,request,serviceData)', ...(page ? { page } : {}) });
      const events = answer.entries.map(securityEvent).filter((event) => event !== null);
      if (events.length) {
        const documents = await db().getAll(...events.map((event) => securityRef(event.id)));
        const batch = db().batch();
        events.forEach((event, index) => !documents[index].exists && batch.set(securityRef(event.id), { ...event, project }));
        await batch.commit();
      }
      page = answer.next ?? undefined;
      if (!page) break;
      if (i === SECURITY_PAGES - 1) reached = Date.parse(answer.entries.at(-1)?.timestamp ?? '') || from + HOUR_MS;
    }
    await ref.set({ to: reached, at: now, error: null, triedAt: now });
    return null;
  } catch (error) {
    const { message } = asGoogleError(error);
    await ref.set({ error: message, triedAt: now }, { merge: true });
    return message;
  }
}

/** Something done in this module that a security administrator would want to know. Never the reason a request fails. */
export async function noteSecurity(kind: SecurityKind, severity: SecuritySeverity, action: string, resource: string, actor: string, now: number): Promise<void> {
  try {
    const id = `s~${now}~${Math.random().toString(36).slice(2, 10)}`;
    const event: SecurityEvent = { id, at: now, kind, severity, source: 'SEL Live', action, service: 'Server Monitoring', resource: redactText(resource, { max: 300 }), actor, review: 'open', note: '', reviewedBy: null, reviewedAt: null };
    await securityRef(id).set({ ...event, project: '' });
  } catch (error) {
    console.error('[server-monitoring] A security event could not be kept:', error instanceof Error ? error.name : 'unknown error');
  }
}
