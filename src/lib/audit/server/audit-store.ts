import 'server-only';

/**
 * Reading and writing the audit trail for Application Update Status, on the Admin SDK.
 *
 * ── Counts: daily summaries, never a rescan ─────────────────────────────────────────────────────
 * A dashboard asks for a period. Each IST day in it is answered from, in order: this instance's
 * memory; its stored summary (`auditDailySummaries/{day}`); or, once, a read of that day's events
 * (`computeDay`), which is then stored. A day is stored only once it is over (plus a grace period),
 * because events are only ever added with the server's time: a finished day cannot change. Today
 * is counted live and kept for a minute. A long period's first load counts at most
 * `MAX_DAYS_PER_REQUEST` missing days and reports the rest as pending; the screen asks again.
 *
 * ── Lists: one index, then the rest row by row ──────────────────────────────────────────────────
 * The history filters combine freely, and an index for every combination would be absurd. A list
 * read picks the one equality an existing index serves (record, person, module, failed status),
 * adds the time range, reads newest first, and applies every filter — and the viewer's access — to
 * each row (`eventMatchesFilters`, `visibleToViewer`). It reads on until a page is full or
 * `MAX_SCAN` rows have been looked at, and says so if it stopped early. If an index is missing in
 * production, the read falls back to the time range alone, which is always indexed: slower, never
 * wrong.
 */

import { FieldPath, FieldValue, Timestamp, type DocumentData, type Query, type QueryDocumentSnapshot } from 'firebase-admin/firestore';

import { MODULE_NAME_ALIASES } from '@/lib/activity-modules';
import { recordAuditFailure } from '@/lib/activity-logger-server';
import { getFirebaseAdminFirestore } from '@/lib/firebase-admin';

import { buildAuditEventFields, normalizeAuditEvent, type AuditEventInput } from '../audit-event';
import { onlyOwn } from '../audit-permissions';
import { encodeAuditCursor, eventMatchesFilters, filterWindow, type AuditCursor, type AuditFilters } from '../audit-query';
import { DEFAULT_SENSITIVE_FIELDS, normalizeSensitiveFields } from '../audit-redact';
import { storedNamesOf } from '../audit-registry';
import { isUsableSummary, summarizeDay, summaryBytes, type SummaryInput } from '../audit-summary';
import { dayEndMs, dayKeyOf, dayStartMs, daysBetween, type Period } from '../audit-time';
import {
  AUDIT_DAY_SUMMARY_COLLECTION,
  AUDIT_FAILURE_COLLECTION,
  AUDIT_LOG_COLLECTION,
  AUDIT_SETTINGS_COLLECTION,
  AUDIT_SETTINGS_DOC,
  type AuditEvent,
  type DaySummary,
} from '../audit-types';
import { visibleToViewer, type AuditViewerContext } from './audit-viewer';

const db = () => getFirebaseAdminFirestore();
const logs = () => db().collection(AUDIT_LOG_COLLECTION);

/* ── daily summaries ─────────────────────────────────────────────────────────────────────────── */

/** A day is final this long after it ends: room for a write that was in flight at midnight. */
const SUMMARY_GRACE_MS = 10 * 60_000;
/** Today's live count is reused this long. */
const LIVE_TTL_MS = 60_000;
/** Missing finished days counted per request; the rest are reported pending. */
export const MAX_DAYS_PER_REQUEST = 31;
const COMPUTE_CONCURRENCY = 6;
/** Events read per round trip when counting a day. */
const DAY_PAGE = 1000;
/** Kept well under Firestore's 1 MiB document limit. */
const MAX_SUMMARY_BYTES = 900_000;
/** Finished days kept in this instance's memory. */
const MEMORY_DAYS = 800;

const SUMMARY_FIELDS = [
  'userId', 'userName', 'module', 'action', 'actionType', 'source', 'pageRoute', 'projectId', 'details.projectId', 'status', 'timestamp',
];

const finishedDays = new Map<string, DaySummary>();
const liveDays = new Map<string, { at: number; value: Promise<DaySummary> }>();

const remember = (summary: DaySummary) => {
  finishedDays.set(summary.day, summary);
  if (finishedDays.size > MEMORY_DAYS) finishedDays.delete(finishedDays.keys().next().value as string);
};

const isFinished = (day: string, now: number) => now >= dayEndMs(day) + SUMMARY_GRACE_MS;

const toSummaryInput = (doc: QueryDocumentSnapshot<DocumentData>): SummaryInput => {
  const ev = normalizeAuditEvent(doc.id, doc.data());
  return {
    id: ev.id,
    userId: ev.userId,
    userName: ev.userName,
    module: ev.module,
    pageRoute: ev.pageRoute,
    projectId: ev.projectId,
    actionType: ev.actionType,
    status: ev.status,
    at: ev.at,
    action: ev.action,
  };
};

/** Read one IST day's events and count them. */
export async function computeDay(day: string): Promise<DaySummary> {
  const start = Timestamp.fromMillis(dayStartMs(day));
  const end = Timestamp.fromMillis(dayEndMs(day));
  const base = logs()
    .where('timestamp', '>=', start)
    .where('timestamp', '<', end)
    .orderBy('timestamp', 'asc')
    .select(...SUMMARY_FIELDS);
  const inputs: SummaryInput[] = [];
  let last: QueryDocumentSnapshot<DocumentData> | null = null;
  for (;;) {
    const snapshot = await (last ? base.startAfter(last) : base).limit(DAY_PAGE).get();
    snapshot.docs.forEach((doc) => inputs.push(toSummaryInput(doc)));
    if (snapshot.size < DAY_PAGE) break;
    last = snapshot.docs[snapshot.docs.length - 1];
  }
  return summarizeDay(day, inputs);
}

const storeSummary = async (summary: DaySummary) => {
  if (summaryBytes(summary) > MAX_SUMMARY_BYTES) {
    console.warn(`[audit] ${summary.day} is too large to store as one summary; it will be counted on each request.`);
    return;
  }
  await db().collection(AUDIT_DAY_SUMMARY_COLLECTION).doc(summary.day).set(summary);
};

const liveDay = (day: string): Promise<DaySummary> => {
  const cached = liveDays.get(day);
  if (cached && Date.now() - cached.at < LIVE_TTL_MS) return cached.value;
  const value = computeDay(day);
  liveDays.set(day, { at: Date.now(), value });
  value.catch(() => liveDays.delete(day));
  return value;
};

async function inBatches<T, R>(items: T[], size: number, run: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < items.length; i += size) out.push(...(await Promise.all(items.slice(i, i + size).map(run))));
  return out;
}

export interface SummaryLoad {
  days: DaySummary[];
  /** Finished days not counted yet; the screen asks again for them. */
  pending: string[];
}

/** Every day of a period as a summary, counting at most `MAX_DAYS_PER_REQUEST` missing ones. */
export async function loadDaySummaries(period: Period): Promise<SummaryLoad> {
  const now = Date.now();
  const keys = daysBetween(period.from, period.to).filter((day) => dayStartMs(day) <= now);
  const found = new Map<string, DaySummary>();

  const finished = keys.filter((day) => isFinished(day, now));
  const open = keys.filter((day) => !isFinished(day, now));

  finished.forEach((day) => {
    const cached = finishedDays.get(day);
    if (cached) found.set(day, cached);
  });

  const toRead = finished.filter((day) => !found.has(day));
  for (let i = 0; i < toRead.length; i += 100) {
    const refs = toRead.slice(i, i + 100).map((day) => db().collection(AUDIT_DAY_SUMMARY_COLLECTION).doc(day));
    const snapshots = await db().getAll(...refs);
    snapshots.forEach((snapshot) => {
      const data = snapshot.data();
      if (snapshot.exists && isUsableSummary(data)) {
        found.set(snapshot.id, data);
        remember(data);
      }
    });
  }

  // Newest first, so a long period fills in from the days people look at most.
  const missing = finished.filter((day) => !found.has(day)).sort().reverse();
  const countNow = missing.slice(0, MAX_DAYS_PER_REQUEST);
  const pending = missing.slice(MAX_DAYS_PER_REQUEST);
  const computed = await inBatches(countNow, COMPUTE_CONCURRENCY, async (day) => {
    const summary = await computeDay(day);
    remember(summary);
    await storeSummary(summary).catch((error) => console.error(`[audit] Could not store the summary for ${day}`, error));
    return summary;
  });
  computed.forEach((summary) => found.set(summary.day, summary));

  const live = await Promise.all(open.map(liveDay));
  live.forEach((summary) => found.set(summary.day, summary));

  return { days: keys.map((day) => found.get(day)).filter((d): d is DaySummary => Boolean(d)), pending };
}

/** Forget a day's stored and cached summary, so it is counted again — for Settings › Recount. */
export async function forgetDaySummaries(period: Period): Promise<number> {
  const keys = daysBetween(period.from, period.to);
  keys.forEach((day) => {
    finishedDays.delete(day);
    liveDays.delete(day);
  });
  const batch = db().batch();
  keys.forEach((day) => batch.delete(db().collection(AUDIT_DAY_SUMMARY_COLLECTION).doc(day)));
  await batch.commit();
  return keys.length;
}

/* ── event lists ─────────────────────────────────────────────────────────────────────────────── */

/** Rows looked at, at most, to fill one page of a narrow filter. */
export const MAX_SCAN = 3000;

export interface EventPage {
  rows: AuditEvent[];
  nextCursor: string | null;
  /** Rows read to fill this page. */
  scanned: number;
  /** True when the read stopped at MAX_SCAN before the page was full. */
  partial: boolean;
  /** True when the index this read wanted was missing and it fell back to the time range alone. */
  fallback: boolean;
}

/** Firestore's "this query requires an index": FAILED_PRECONDITION (code 9). */
export function isMissingIndex(error: unknown): boolean {
  const { code, message } = (error ?? {}) as { code?: unknown; message?: unknown };
  if (code === 9 || code === 'failed-precondition' || code === 'FAILED_PRECONDITION') return true;
  return typeof message === 'string' && /FAILED_PRECONDITION|requires an index/i.test(message);
}

/** The one equality an index serves, chosen from the filters and the viewer's reach. */
function narrowedQuery(filters: AuditFilters, viewer: AuditViewerContext, departmentUserIds: ReadonlySet<string> | null): Query<DocumentData> | null {
  const base: Query<DocumentData> = logs();
  const modules = filters.module ? storedNamesOf(filters.module, MODULE_NAME_ALIASES).slice(0, 30) : null;
  const ownIds = [...viewer.ownIds].slice(0, 30);
  if (filters.userId && modules) return base.where('module', 'in', modules).where('userId', '==', filters.userId);
  if (filters.userId) return base.where('userId', '==', filters.userId);
  if (onlyOwn(viewer.rights)) return ownIds.length === 1 ? base.where('userId', '==', ownIds[0]) : base.where('userId', 'in', ownIds);
  if (departmentUserIds && departmentUserIds.size > 0 && departmentUserIds.size <= 30 && !modules) return base.where('userId', 'in', [...departmentUserIds]);
  if (modules) return base.where('module', 'in', modules);
  if (filters.status === 'failed') return base.where('status', '==', 'failed');
  return null;
}

const cursorOf = (doc: QueryDocumentSnapshot<DocumentData>): AuditCursor => {
  const ts = doc.get('timestamp');
  const at = ts instanceof Timestamp ? ts : Timestamp.fromMillis(0);
  return { seconds: at.seconds, nanoseconds: at.nanoseconds, id: doc.id };
};

async function scanPage(
  base: Query<DocumentData>,
  filters: AuditFilters,
  accept: (event: AuditEvent) => boolean,
  pageSize: number,
  cursor: AuditCursor | null,
): Promise<Omit<EventPage, 'fallback'>> {
  const { startMs, endMs } = filterWindow(filters);
  const ordered = base
    .where('timestamp', '>=', Timestamp.fromMillis(startMs))
    .where('timestamp', '<', Timestamp.fromMillis(endMs))
    .orderBy('timestamp', 'desc')
    .orderBy(FieldPath.documentId(), 'desc');
  const batchSize = Math.min(500, Math.max(100, pageSize * 2));
  const rows: AuditEvent[] = [];
  let after = cursor;
  let scanned = 0;
  let exhausted = false;
  let stoppedAt: AuditCursor | null = null;

  while (rows.length < pageSize && scanned < MAX_SCAN) {
    const query = after ? ordered.startAfter(new Timestamp(after.seconds, after.nanoseconds), after.id) : ordered;
    const snapshot = await query.limit(batchSize).get();
    let consumed = 0;
    for (const doc of snapshot.docs) {
      consumed += 1;
      scanned += 1;
      stoppedAt = cursorOf(doc);
      const event = normalizeAuditEvent(doc.id, doc.data());
      if (accept(event)) {
        rows.push(event);
        if (rows.length >= pageSize) break;
      }
    }
    if (snapshot.size < batchSize && consumed === snapshot.size) {
      exhausted = true;
      break;
    }
    after = stoppedAt;
  }

  return {
    rows,
    nextCursor: exhausted || !stoppedAt ? null : encodeAuditCursor(stoppedAt),
    scanned,
    partial: !exhausted && rows.length < pageSize,
  };
}

/** One page of the history, newest first, as this viewer may see it. */
export async function queryEvents(
  filters: AuditFilters,
  viewer: AuditViewerContext,
  options: {
    pageSize: number;
    cursor: AuditCursor | null;
    departmentUserIds?: ReadonlySet<string> | null;
    /** Fields a value search must not look into: the sensitive list, for viewers who see them masked. */
    hiddenFields?: readonly string[];
  },
): Promise<EventPage> {
  const departmentUserIds = options.departmentUserIds ?? null;
  // Deletions are their own right: without it they are left out of every list.
  const accept = (event: AuditEvent) =>
    visibleToViewer(viewer, event) &&
    (viewer.rights.viewDeleted || event.actionType !== 'DELETE') &&
    eventMatchesFilters(event, filters, { departmentUserIds: departmentUserIds ?? undefined, hiddenFields: options.hiddenFields });

  if (filters.record) {
    const events = (await recordEvents(filters.record)).filter(accept).sort((a, b) => b.at - a.at);
    return { rows: events.slice(0, options.pageSize), nextCursor: null, scanned: events.length, partial: false, fallback: false };
  }

  const narrowed = narrowedQuery(filters, viewer, departmentUserIds);
  try {
    return { ...(await scanPage(narrowed ?? logs(), filters, accept, options.pageSize, options.cursor)), fallback: false };
  } catch (error) {
    // The time range alone is always indexed; only a narrowed read can lack its index.
    if (!isMissingIndex(error) || !narrowed) throw error;
    console.warn('[audit] An index this list wanted is missing; reading by time alone.', (error as Error).message);
    return { ...(await scanPage(logs(), filters, accept, options.pageSize, options.cursor)), fallback: true };
  }
}

/**
 * Every event of one record, oldest first. Pass its id and its reference: older rows carry only the
 * reference, newer ones both, and either may have been written into either field.
 */
export async function recordEvents(...values: Array<string | null | undefined>): Promise<AuditEvent[]> {
  const keys = [...new Set(values.map((value) => value?.trim()).filter((value): value is string => Boolean(value)))].slice(0, 10);
  if (!keys.length) return [];
  const [byId, byRef] = await Promise.all([
    logs().where('recordId', 'in', keys).limit(500).get(),
    logs().where('recordRef', 'in', keys).limit(500).get(),
  ]);
  const events = new Map<string, AuditEvent>();
  [...byId.docs, ...byRef.docs].forEach((doc) => events.set(doc.id, normalizeAuditEvent(doc.id, doc.data())));
  return [...events.values()].sort((a, b) => a.at - b.at);
}

/** One event by its document id. */
export async function eventById(id: string): Promise<AuditEvent | null> {
  if (!id || id.length > 200 || id.includes('/')) return null;
  const snapshot = await logs().doc(id).get();
  return snapshot.exists ? normalizeAuditEvent(snapshot.id, snapshot.data() ?? {}) : null;
}

export interface RecordSummary {
  key: string;
  recordId: string | null;
  recordRef: string | null;
  module: string;
  events: number;
  firstAt: number;
  lastAt: number;
  lastAction: string;
  lastUserName: string | null;
  lastEventId: string;
  deleted: boolean;
}

/** The records touched in a period (a module's, usually), most recently active first. */
export async function recordsTouched(
  filters: AuditFilters,
  viewer: AuditViewerContext,
  hiddenFields: readonly string[] = [],
): Promise<{ records: RecordSummary[]; scanned: number; partial: boolean }> {
  // One scan's worth of the period's events; those naming a record are grouped by it.
  const page = await queryEvents({ ...filters, record: undefined }, viewer, { pageSize: MAX_SCAN, cursor: null, hiddenFields });
  const byRecord = new Map<string, RecordSummary>();
  for (const event of page.rows) {
    if (!event.recordId && !event.recordRef) continue;
    const key = event.recordId ?? `ref:${event.recordRef}`;
    let record = byRecord.get(key);
    if (!record) {
      record = {
        key,
        recordId: event.recordId,
        recordRef: event.recordRef,
        module: event.module,
        events: 0,
        firstAt: event.at,
        lastAt: event.at,
        lastAction: event.action,
        lastUserName: event.userName,
        lastEventId: event.id,
        deleted: false,
      };
      byRecord.set(key, record);
    }
    record.events += 1;
    record.recordRef ??= event.recordRef;
    if (event.at < record.firstAt) record.firstAt = event.at;
    if (event.at >= record.lastAt) {
      record.lastAt = event.at;
      record.lastAction = event.action;
      record.lastUserName = event.userName;
      record.lastEventId = event.id;
      record.deleted = event.actionType === 'DELETE';
    }
  }
  const records = [...byRecord.values()].sort((a, b) => b.lastAt - a.lastAt).slice(0, 300);
  return { records, scanned: page.scanned, partial: page.nextCursor !== null };
}

/** The newest event in the whole log, for "last application activity" on the Coverage page. */
export async function latestEvent(): Promise<AuditEvent | null> {
  const snapshot = await logs().orderBy('timestamp', 'desc').limit(1).get();
  const doc = snapshot.docs[0];
  return doc ? normalizeAuditEvent(doc.id, doc.data()) : null;
}

/* ── settings ────────────────────────────────────────────────────────────────────────────────── */

export interface AuditSettings {
  /** Fields shown as dots to viewers without "View Sensitive". */
  sensitiveFields: string[];
  updatedAt: number | null;
  updatedByName: string | null;
}

const SETTINGS_TTL_MS = 60_000;
let settingsCache: { at: number; value: Promise<AuditSettings> } | null = null;

const settingsRef = () => db().collection(AUDIT_SETTINGS_COLLECTION).doc(AUDIT_SETTINGS_DOC);

export function readAuditSettings(): Promise<AuditSettings> {
  const now = Date.now();
  if (settingsCache && now - settingsCache.at < SETTINGS_TTL_MS) return settingsCache.value;
  const value = settingsRef()
    .get()
    .then((snapshot) => {
      const data = snapshot.data() ?? {};
      const updatedAt = data.updatedAt instanceof Timestamp ? data.updatedAt.toMillis() : null;
      return {
        sensitiveFields: snapshot.exists && Array.isArray(data.sensitiveFields) ? normalizeSensitiveFields(data.sensitiveFields) : [...DEFAULT_SENSITIVE_FIELDS],
        updatedAt,
        updatedByName: typeof data.updatedByName === 'string' ? data.updatedByName : null,
      };
    })
    .catch((error) => {
      console.error('[audit] Could not read the settings; using the defaults.', error);
      return { sensitiveFields: [...DEFAULT_SENSITIVE_FIELDS], updatedAt: null, updatedByName: null };
    });
  settingsCache = { at: now, value };
  return value;
}

export async function saveAuditSettings(input: { sensitiveFields: unknown }, actor: { userId: string; userName: string }): Promise<AuditSettings> {
  const sensitiveFields = normalizeSensitiveFields(input.sensitiveFields);
  await settingsRef().set({ sensitiveFields, updatedAt: FieldValue.serverTimestamp(), updatedBy: actor.userId, updatedByName: actor.userName }, { merge: true });
  settingsCache = null;
  return readAuditSettings();
}

/* ── failures ────────────────────────────────────────────────────────────────────────────────── */

export interface FailureStats {
  last30Days: number;
  last: { at: number; stage: string; module: string | null; action: string | null; code: string | null; message: string | null } | null;
}

export async function failureStats(): Promise<FailureStats> {
  const since = Timestamp.fromMillis(Date.now() - 30 * 24 * 60 * 60_000);
  const collection = db().collection(AUDIT_FAILURE_COLLECTION);
  const [count, latest] = await Promise.all([
    collection.where('at', '>=', since).count().get(),
    collection.orderBy('at', 'desc').limit(1).get(),
  ]);
  const doc = latest.docs[0];
  const data = doc?.data();
  return {
    last30Days: count.data().count,
    last: data
      ? {
          at: data.at instanceof Timestamp ? data.at.toMillis() : 0,
          stage: String(data.stage ?? ''),
          module: data.module ?? null,
          action: data.action ?? null,
          code: data.code ?? null,
          message: data.message ?? null,
        }
      : null,
  };
}

/* ── the relay: a browser event the browser could not write ─────────────────────────────────── */

const EVENT_ID = /^[A-Za-z0-9_-]{8,100}$/;

/**
 * Store an event the browser failed to write, under the verified caller's identity — whatever
 * identity the browser's copy claimed. Idempotent on the event id. Returns 'stored' or 'duplicate'.
 */
export async function storeRelayedEvent(
  caller: { userId: string; userName: string; userEmail: string | null; authUid?: string },
  event: Record<string, unknown>,
  failure: { code?: unknown; message?: unknown } | null,
): Promise<'stored' | 'duplicate'> {
  const eventId = typeof event.eventId === 'string' && EVENT_ID.test(event.eventId) ? event.eventId : null;
  if (!eventId) throw new Error('The event has no valid id.');
  const text = (value: unknown) => (typeof value === 'string' ? value : null);
  const input: AuditEventInput = {
    eventId,
    userId: caller.userId,
    userName: caller.userName,
    userEmail: caller.userEmail,
    authUid: caller.authUid ?? null,
    employeeId: text(event.employeeId),
    module: text(event.module) ?? 'Unknown',
    action: text(event.action) ?? 'Unknown action',
    actionType: null,
    details: event.details && typeof event.details === 'object' && !Array.isArray(event.details) ? (event.details as Record<string, unknown>) : {},
    recordId: text(event.recordId),
    recordRef: text(event.recordRef),
    pagePath: text(event.pagePath),
    projectId: text(event.projectId),
    departmentId: text(event.departmentId),
    collectionName: text(event.collectionName),
    documentPath: text(event.documentPath),
    correlationId: text(event.correlationId),
    status: event.status === 'failed' ? 'failed' : 'success',
    errorMessage: text(event.errorMessage),
    source: 'relay',
    sessionId: text(event.sessionId),
    userAgent: text(event.userAgent),
  };
  // The browser's own type is kept only when it is a valid one; otherwise it is worked out again.
  const fields = buildAuditEventFields({ ...input, actionType: typeof event.actionType === 'string' ? (event.actionType as AuditEventInput['actionType']) : null });

  await recordAuditFailure({ stage: 'browser-write', eventId, userId: caller.userId, module: input.module, action: input.action, error: failure });
  try {
    await logs().doc(eventId).create({ ...fields, timestamp: FieldValue.serverTimestamp() });
    return 'stored';
  } catch (error) {
    const code = (error as { code?: unknown }).code;
    if (code === 6 || code === 'already-exists') return 'duplicate';
    await recordAuditFailure({ stage: 'relay-write', eventId, userId: caller.userId, module: input.module, action: input.action, error });
    throw error;
  }
}

/** The IST day an event belongs to (for links from a list to its day). */
export const eventDay = (event: Pick<AuditEvent, 'at'>): string => dayKeyOf(event.at);
