import { auth, db } from './firebase';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { auditValuesEqual } from './audit/audit-diff';
import { buildAuditEventFields, isEmptyUpdate, newAuditEventId, type AuditEventFields } from './audit/audit-event';
import { AUDIT_LOG_COLLECTION, type ActionType, type AuditStatus } from './audit/audit-types';

/**
 * Structured audit log entry written to the `userLogs` Firestore collection.
 *
 * Every action across every module should call logUserActivity so that
 * administrators can see WHO did WHAT, WHEN, and WHERE across the entire app.
 *
 * Server-side callers cannot use this module — it imports the browser Firebase
 * SDK. Use logServerActivity from @/lib/activity-logger-server instead; it writes
 * the same fields to the same collection.
 *
 * Since 15 Dec 2026 (schema version 2, `@/lib/audit/audit-event`) every entry also stores its
 * action type, the page it happened on, the fields it changed, its status and an event id that is
 * also its document id. Callers did not change: those are worked out here. Application Update
 * Status (/application-update-status) reads them.
 */
export interface ActivityLogData {
  /** Firebase Auth / Firestore user document ID */
  userId: string;
  /** Display name of the user */
  userName?: string;
  /** Email of the user */
  userEmail?: string;
  /** The greytHR employee id of the user, when their login is linked to one. */
  employeeId?: string | null;
  /**
   * Top-level module identifier — use a consistent string per module.
   * Examples: 'Vehicle Management', 'Daily Requisition', 'Billing Recon',
   *           'Expenses', 'Settings', 'Loan', 'Insurance', 'Bank Balance'
   */
  module: string;
  /**
   * Short verb + noun describing the action.
   * Examples: 'Add Vehicle', 'Update EMI', 'Delete Role', 'Login'
   */
  action: string;
  /**
   * Structured payload with any relevant context —
   * IDs, names, changed fields, record references, etc.
   */
  details: Record<string, any>;
  /**
   * Firestore document ID of the record the action touched, when there is one.
   * Promoted out of `details` so a reviewer can pull up every action against one
   * record without string-matching a free-form payload.
   */
  recordId?: string;
  /** Human-readable reference for the record, e.g. a vehicle number or PO number. */
  recordRef?: string;
  /** Session ID from localStorage (links to userSessions collection) */
  sessionId?: string;
  /** IP address of the user at time of action (from active session geo) */
  ipAddress?: string;
  /** Browser / device info */
  userAgent?: string;
  /** CREATE, UPDATE, APPROVE… Worked out from `action` when not given. */
  actionType?: ActionType;
  /** The page the action happened on. Defaults to the current address. */
  pagePath?: string;
  /** The project the record belongs to; also read from `details.projectId`. */
  projectId?: string | null;
  departmentId?: string | null;
  /** The record's collection and document path, for a deleted-record snapshot. */
  collectionName?: string | null;
  documentPath?: string | null;
  /** Ties the entries of one operation together — the rows of one import. */
  correlationId?: string | null;
  /** 'failed' records an operation that did not go through, with `errorMessage`. */
  status?: AuditStatus;
  errorMessage?: string | null;
  /** A known id makes a retried write land on the same document instead of a second one. */
  eventId?: string;
}

const currentPath = (): string | undefined =>
  typeof window !== 'undefined' ? window.location.pathname : undefined;

const eventFields = (logData: ActivityLogData, eventId: string) =>
  buildAuditEventFields({
    eventId,
    userId: logData.userId,
    userName: logData.userName,
    userEmail: logData.userEmail,
    employeeId: logData.employeeId,
    authUid: auth.currentUser?.uid ?? null,
    module: logData.module,
    action: logData.action,
    actionType: logData.actionType,
    details: logData.details,
    recordId: logData.recordId,
    recordRef: logData.recordRef,
    pagePath: logData.pagePath ?? currentPath(),
    projectId: logData.projectId,
    departmentId: logData.departmentId,
    collectionName: logData.collectionName,
    documentPath: logData.documentPath,
    correlationId: logData.correlationId,
    status: logData.status,
    errorMessage: logData.errorMessage,
    source: 'user',
    sessionId: logData.sessionId,
    ipAddress: logData.ipAddress,
    userAgent: logData.userAgent,
  });

/**
 * The `userLogs` document for one action. Exposed so a bulk write (an import) can put each record's
 * log in the same batch as the record itself — the two then land, or fail, together.
 */
export function activityLogDoc(logData: ActivityLogData) {
  return {
    ...eventFields(logData, logData.eventId ?? newAuditEventId()),
    timestamp: serverTimestamp(),
  };
}

/**
 * Hand an event the browser could not write to the server, which stores it under the verified
 * caller's identity. Covers a write the security rules refused or a flaky connection that recovered;
 * the event id makes a second arrival of the same event a no-op. Never throws.
 */
async function relayToServer(fields: AuditEventFields, error: unknown): Promise<void> {
  try {
    const user = auth.currentUser;
    if (!user || typeof fetch === 'undefined') return;
    const token = await user.getIdToken();
    await fetch('/api/application-update-status/events', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        event: fields,
        failure: { code: (error as { code?: string })?.code ?? null, message: error instanceof Error ? error.message.slice(0, 300) : null },
      }),
      keepalive: true,
    });
  } catch (relayError) {
    console.error('[activity-logger] Could not hand the log to the server either:', relayError);
  }
}

export async function logUserActivity(logData: ActivityLogData): Promise<void> {
  let fields: AuditEventFields | null = null;
  try {
    const eventId = logData.eventId ?? newAuditEventId();
    fields = eventFields(logData, eventId);
    // An update whose diff came back empty changed nothing worth a row.
    if (isEmptyUpdate(fields)) return;
    await setDoc(doc(db, AUDIT_LOG_COLLECTION, eventId), { ...fields, timestamp: serverTimestamp() });
  } catch (err) {
    // Logging must never crash the calling feature.
    console.error('[activity-logger] Failed to write log:', err);
    if (fields) await relayToServer(fields, err);
  }
}

/* ── what changed ──────────────────────────────────────────────────────────── */

/** One field's before/after, as recorded in an update log's details.changes. */
export interface FieldChange {
  from: unknown;
  to: unknown;
}

/** Fields that describe the audit trail itself, not the record's data. */
const AUDIT_FIELDS = new Set([
  'createdBy', 'createdByName', 'createdAt',
  'updatedBy', 'updatedByName', 'updatedAt',
  'deletedBy', 'deletedByName', 'deletedAt',
]);

/**
 * Field-level before/after for an edit, so an update log says what changed rather
 * than just that something did.
 *
 * Audit stamps are skipped — they change on every write by definition, and
 * reporting them would bury the real edit. Pass only the fields the form owns;
 * comparing a whole Firestore document against form values flags every field the
 * form does not manage.
 *
 * Values are compared the way `@/lib/audit/audit-diff` compares them: blanks are equal, a
 * Timestamp equals the Date it came from, and 15000 equals "15000" from a text input — so
 * re-saving an untouched form reports nothing. For nested paths and whole documents, use
 * `diffRecords` there.
 *
 *   const changes = diffFields(existingVehicle, formValues);
 *   if (Object.keys(changes).length) {
 *     await log('Update Vehicle', { vehicleNumber, changes });
 *   }
 */
export function diffFields(
  before: Record<string, any> | null | undefined,
  after: Record<string, any> | null | undefined,
): Record<string, FieldChange> {
  const changes: Record<string, FieldChange> = {};
  if (!after) return changes;

  for (const key of Object.keys(after)) {
    if (AUDIT_FIELDS.has(key)) continue;
    const from = before?.[key];
    const to = after[key];
    if (!auditValuesEqual(from, to)) {
      changes[key] = { from: from ?? null, to: to ?? null };
    }
  }
  return changes;
}
