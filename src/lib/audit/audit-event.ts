/**
 * One audit event, written and read.
 *
 * `buildAuditEventFields` is the single place the stored shape is decided. The browser logger, the
 * server logger, Bill Tracking's transactional writer and the relay route all call it, so the
 * version-2 fields (action type, page route, changed fields, status…) are on every new event
 * without any of the 139 call sites changing. The fields every existing reader uses keep their
 * names and meaning; version 2 only adds.
 *
 * `normalizeAuditEvent` reads any stored row, version 1 or 2, into `AuditEvent`. A version-1 row
 * gets its action type from its words and no page route — never a guessed one.
 */

import { canonicalModuleName } from '../activity-modules.ts';
import { classifyAction } from './audit-actions.ts';
import { changedFieldNames, changesOf, instantOf } from './audit-diff.ts';
import { sanitizeAuditDetails } from './audit-redact.ts';
import { moduleSlug } from './audit-registry.ts';
import { cleanPath, normalizeRoute } from './audit-route.ts';
import {
  AUDIT_SCHEMA_VERSION,
  isActionType,
  type ActionType,
  type AuditEvent,
  type AuditStatus,
} from './audit-types.ts';

/** What a writer knows about an event. Only `userId`, `module` and `action` are required. */
export interface AuditEventInput {
  eventId: string;
  userId: string;
  userName?: string | null;
  userEmail?: string | null;
  employeeId?: string | null;
  /** The Firebase account behind a browser write (checked by the security rules). */
  authUid?: string | null;
  module: string;
  action: string;
  /** Overrides the type worked out from `action`. */
  actionType?: ActionType | null;
  details?: Record<string, unknown> | null;
  recordId?: string | null;
  recordRef?: string | null;
  /** The address the event happened on; the route is worked out from it. */
  pagePath?: string | null;
  projectId?: string | null;
  departmentId?: string | null;
  collectionName?: string | null;
  documentPath?: string | null;
  /** Ties together the events of one operation — the rows of one import. */
  correlationId?: string | null;
  status?: AuditStatus | null;
  errorMessage?: string | null;
  source?: string | null;
  sessionId?: string | null;
  ipAddress?: string | null;
  userAgent?: string | null;
}

const text = (value: unknown, max = 500): string | null => {
  if (value === null || value === undefined) return null;
  const s = String(value).trim();
  return s ? s.slice(0, max) : null;
};

/** A random event id. `crypto.randomUUID` exists in every browser this app supports (Chrome 92+). */
export function newAuditEventId(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c?.randomUUID) return c.randomUUID();
  return `evt-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

/** The stored fields of an event, without its timestamp. */
export interface AuditEventFields {
  userId: string;
  userName: string | null;
  userEmail: string | null;
  module: string;
  action: string;
  details: Record<string, unknown>;
  recordId: string | null;
  recordRef: string | null;
  sessionId: string | null;
  ipAddress: string | null;
  userAgent: string | null;
  eventId: string;
  schemaVersion: number;
  source: string;
  actionType: ActionType;
  moduleId: string;
  pagePath: string | null;
  pageRoute: string | null;
  changedFields: string[];
  changeReason: string | null;
  projectId: string | null;
  departmentId: string | null;
  employeeId: string | null;
  collectionName: string | null;
  documentPath: string | null;
  correlationId: string | null;
  status: AuditStatus;
  errorMessage: string | null;
  authUid: string | null;
}

/**
 * The stored fields of an event, without its timestamp: the caller adds the server timestamp its
 * own SDK provides. Never holds `undefined`.
 */
export function buildAuditEventFields(input: AuditEventInput): AuditEventFields {
  const details = sanitizeAuditDetails(input.details ?? {});
  const moduleName = canonicalModuleName(input.module);
  const source = text(input.source, 40);
  const actionType = classifyAction(input.action, { stored: input.actionType ?? undefined, source, userId: input.userId });
  const pagePath = input.pagePath ? cleanPath(input.pagePath) : null;
  const reason = text(details.reason ?? details.changeReason ?? details.remarks, 2000);
  const projectId = text(input.projectId ?? details.projectId, 200);

  return {
    // ── version 1: the fields every existing reader uses ──
    userId: String(input.userId),
    userName: text(input.userName, 200),
    userEmail: text(input.userEmail, 200),
    module: moduleName,
    action: text(input.action, 300) ?? 'Unknown action',
    details,
    recordId: text(input.recordId, 300),
    recordRef: text(input.recordRef, 300),
    sessionId: text(input.sessionId, 200),
    ipAddress: text(input.ipAddress, 100),
    userAgent: text(input.userAgent, 500),
    // ── version 2 ──
    eventId: input.eventId,
    schemaVersion: AUDIT_SCHEMA_VERSION,
    source: source ?? 'user',
    actionType,
    moduleId: moduleSlug(moduleName),
    pagePath,
    pageRoute: pagePath ? normalizeRoute(pagePath) : null,
    changedFields: changedFieldNames(details),
    changeReason: reason,
    projectId,
    departmentId: text(input.departmentId, 200),
    employeeId: text(input.employeeId, 200),
    collectionName: text(input.collectionName, 200),
    documentPath: text(input.documentPath, 500),
    correlationId: text(input.correlationId, 200),
    status: input.status === 'failed' ? 'failed' : 'success',
    errorMessage: input.status === 'failed' ? text(input.errorMessage, 1000) : null,
    authUid: text(input.authUid, 200),
  };
}

/**
 * Whether an event is an update that changed nothing: the module diffed the record, found no
 * change, and logged anyway. Such an event is not written — "do not create duplicate update logs
 * when no actual business field has changed". An update with no diff at all (`changes` absent) is
 * kept: the module did not say what changed, which is not the same as saying nothing did.
 */
export function isEmptyUpdate(fields: Pick<AuditEventFields, 'actionType' | 'status' | 'details'>): boolean {
  if (fields.actionType !== 'UPDATE' || fields.status === 'failed') return false;
  const details = fields.details;
  if (!details || !('changes' in details)) return false;
  const changes = details.changes;
  if (!changes || typeof changes !== 'object' || Array.isArray(changes) || Object.keys(changes).length) return false;
  return !['from', 'to', 'status', 'reason', 'remarks'].some((key) => key in details);
}

const recordOf = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

/** Any stored row as an `AuditEvent`. */
export function normalizeAuditEvent(id: string, data: Record<string, unknown>): AuditEvent {
  const details = recordOf(data.details);
  const moduleName = canonicalModuleName(text(data.module) ?? undefined);
  const source = text(data.source, 40) ?? 'user';
  const userId = text(data.userId) ?? 'unknown';
  const storedType = isActionType(data.actionType) ? data.actionType : null;
  const changes = changesOf(details);
  const stored = Array.isArray(data.changedFields) ? (data.changedFields as unknown[]).map(String) : null;
  return {
    id,
    eventId: text(data.eventId) ?? id,
    schemaVersion: typeof data.schemaVersion === 'number' ? data.schemaVersion : 1,
    userId,
    userName: text(data.userName),
    userEmail: text(data.userEmail),
    employeeId: text(data.employeeId),
    module: moduleName,
    moduleId: moduleSlug(moduleName),
    action: text(data.action, 300) ?? '',
    actionType: storedType ?? classifyAction(text(data.action), { source, userId }),
    actionTypeStored: storedType !== null,
    recordId: text(data.recordId),
    recordRef: text(data.recordRef),
    pageRoute: text(data.pageRoute),
    pagePath: text(data.pagePath),
    projectId: text(data.projectId ?? details.projectId),
    departmentId: text(data.departmentId),
    collectionName: text(data.collectionName),
    documentPath: text(data.documentPath),
    correlationId: text(data.correlationId),
    changedFields: stored ?? Object.keys(changes),
    changes,
    changeReason: text(data.changeReason ?? details.reason ?? details.remarks, 2000),
    details,
    source,
    status: data.status === 'failed' ? 'failed' : 'success',
    errorMessage: text(data.errorMessage, 1000),
    at: instantOf(data.timestamp) ?? 0,
    ipAddress: text(data.ipAddress),
    userAgent: text(data.userAgent),
    sessionId: text(data.sessionId),
    authUid: text(data.authUid),
  };
}

/** An event as JSON for the browser: details already masked by the caller where needed. */
export type AuditEventJson = AuditEvent;
