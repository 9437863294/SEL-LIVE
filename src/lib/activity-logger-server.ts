import 'server-only';

import { FieldValue } from 'firebase-admin/firestore';

import { getFirebaseAdminFirestore } from './firebase-admin';
import type { ActivityLogData } from './activity-logger';
import { buildAuditEventFields, isEmptyUpdate, newAuditEventId, type AuditEventFields } from './audit/audit-event';
import { AUDIT_FAILURE_COLLECTION, AUDIT_LOG_COLLECTION } from './audit/audit-types';

/**
 * Server-side twin of @/lib/activity-logger.
 *
 * The client logger imports the browser Firebase SDK, so nothing running on the
 * server could use it — which meant every admin-SDK service write and every API
 * route mutated data without leaving an audit trail. Those are exactly the writes
 * a reviewer most wants to see, because they include the scheduled jobs that move
 * money without anyone clicking a button.
 *
 * Writes to the same `userLogs` collection as the client logger and with the same
 * field names, so the audit viewer needs no changes to show both. Both build the
 * document with `buildAuditEventFields` (@/lib/audit/audit-event), so the version-2
 * fields Application Update Status reads are on server events too.
 */

/** Same payload as the client logger, minus the browser-only session fields. */
export type ServerActivityLogData = Omit<ActivityLogData, 'sessionId' | 'userAgent' | 'pagePath'> & {
  /** Set when the action originated from a request carrying a session. */
  sessionId?: string;
  /** Set from the request's user-agent header when available. */
  userAgent?: string;
  /**
   * What triggered the write, so a reviewer can tell a user action from an
   * automated one. Defaults to 'server'.
   */
  source?: 'server' | 'api' | 'cron' | 'webhook';
  /** The page the request came from, when the caller knows it (a Referer header). */
  pagePath?: string | null;
};

export async function logServerActivity(logData: ServerActivityLogData): Promise<void> {
  const eventId = logData.eventId ?? newAuditEventId();
  let fields: AuditEventFields | null = null;
  try {
    fields = buildAuditEventFields({
      ...logData,
      eventId,
      details: logData.details,
      source: logData.source ?? 'server',
    });
    if (isEmptyUpdate(fields)) return;
    const db = getFirebaseAdminFirestore();
    // `create` refuses an id that exists, so a retried call cannot write the event twice.
    await db.collection(AUDIT_LOG_COLLECTION).doc(eventId).create({ ...fields, timestamp: FieldValue.serverTimestamp() });
  } catch (err) {
    if ((err as { code?: number | string })?.code === 6 || (err as { code?: string })?.code === 'already-exists') return;
    // Logging must never crash the calling feature — matches the client logger.
    console.error('[activity-logger-server] Failed to write log:', err);
    await recordAuditFailure({
      stage: 'server-write',
      eventId,
      userId: logData.userId,
      module: logData.module,
      action: logData.action,
      error: err,
    });
  }
}

/**
 * Note that an event could not be stored, for the Coverage page's "audit processing failures".
 * Holds no details — only enough to say which module lost what, and why. Never throws.
 */
export async function recordAuditFailure(input: {
  stage: 'server-write' | 'browser-write' | 'relay-write';
  eventId?: string | null;
  userId?: string | null;
  module?: string | null;
  action?: string | null;
  error: unknown;
}): Promise<void> {
  try {
    const error = input.error as { code?: unknown; message?: unknown } | null;
    await getFirebaseAdminFirestore()
      .collection(AUDIT_FAILURE_COLLECTION)
      .add({
        stage: input.stage,
        eventId: input.eventId ?? null,
        userId: input.userId ? String(input.userId).slice(0, 200) : null,
        module: input.module ? String(input.module).slice(0, 120) : null,
        action: input.action ? String(input.action).slice(0, 300) : null,
        code: error?.code !== undefined && error?.code !== null ? String(error.code).slice(0, 100) : null,
        message: typeof error?.message === 'string' ? error.message.slice(0, 500) : null,
        at: FieldValue.serverTimestamp(),
      });
  } catch (failure) {
    console.error('[activity-logger-server] Could not record the audit failure:', failure);
  }
}

/**
 * The actor recorded for writes with no human behind them. Kept identical to
 * SYSTEM_ACTOR in @/lib/audit-fields-server so a cron-written record and its log
 * row name the same author.
 */
export const SYSTEM_LOG_ACTOR = {
  userId: 'system',
  userName: 'System',
} as const;

/**
 * Pull the caller's IP and user-agent off an incoming request, so an API-route log
 * row carries the same provenance a client-logged row does.
 *
 * Reads x-forwarded-for first because the app runs behind Vercel's proxy, where
 * the socket address is the proxy's, not the caller's.
 */
export function requestProvenance(request: Request): {
  ipAddress?: string;
  userAgent?: string;
  pagePath?: string;
} {
  const forwarded = request.headers.get('x-forwarded-for');
  let pagePath: string | undefined;
  try {
    const referer = request.headers.get('referer');
    if (referer) pagePath = new URL(referer).pathname;
  } catch {
    // A malformed Referer is simply not a page.
  }
  return {
    ipAddress: forwarded?.split(',')[0]?.trim() || request.headers.get('x-real-ip') || undefined,
    userAgent: request.headers.get('user-agent') || undefined,
    pagePath,
  };
}
