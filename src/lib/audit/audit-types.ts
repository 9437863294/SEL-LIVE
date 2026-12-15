/**
 * Shapes shared by the Application Update Status module and the central audit trail.
 *
 * The trail itself is the `userLogs` collection that every module has written since long before
 * this module existed (`@/lib/activity-logger`, `@/lib/activity-logger-server`). Nothing here
 * replaces it: schema version 2 adds fields to the same documents, and every reader in this module
 * also understands the version-1 rows already stored, so no history has to be migrated or invented.
 *
 * Dependency-free on purpose, like `access-control.ts`: these files run in the browser, in Admin-SDK
 * routes and under `node --test`.
 */

/** Bumped when the stored event shape changes. Rows without one are version 1. */
export const AUDIT_SCHEMA_VERSION = 2;

/** The Firestore collection holding every event, old and new. */
export const AUDIT_LOG_COLLECTION = 'userLogs';

/** One document per IST day: the counts the dashboards read instead of scanning the log. */
export const AUDIT_DAY_SUMMARY_COLLECTION = 'auditDailySummaries';

/** Log writes that failed (a refused write, a relay that could not be stored). Server-only. */
export const AUDIT_FAILURE_COLLECTION = 'applicationAuditFailures';

/** Settings of this module. Server-only, so a browser cannot change what gets masked. */
export const AUDIT_SETTINGS_COLLECTION = 'applicationAuditSettings';
export const AUDIT_SETTINGS_DOC = 'config';

/**
 * What an event did, in the vocabulary of the specification. Stored on new events and worked out
 * from the action text for old ones (`classifyAction`).
 */
export const ACTION_TYPES = [
  'CREATE',
  'UPDATE',
  'DELETE',
  'RESTORE',
  'APPROVE',
  'REJECT',
  'VERIFY',
  'SUBMIT',
  'RETURN',
  'IMPORT',
  'EXPORT',
  'ATTACHMENT',
  'PERMISSION',
  'SYSTEM',
  'OTHER',
] as const;

export type ActionType = (typeof ACTION_TYPES)[number];

export const isActionType = (value: unknown): value is ActionType =>
  typeof value === 'string' && (ACTION_TYPES as readonly string[]).includes(value);

export type AuditStatus = 'success' | 'failed';

/**
 * Where an event was written from. `user` is a browser write; the server sources are the ones
 * `logServerActivity` has always recorded; `relay` is a browser event the server stored after the
 * browser's own write failed.
 */
export const AUDIT_SOURCES = ['user', 'server', 'api', 'cron', 'webhook', 'relay'] as const;
export type AuditSource = (typeof AUDIT_SOURCES)[number];

export type TypeCounts = Partial<Record<ActionType, number>>;

/** One field's before and after, the shape `details.changes` has always had. */
export interface FieldChange {
  from: unknown;
  to: unknown;
}

/** An event as the screens of this module read it: every version normalised to one shape. */
export interface AuditEvent {
  /** The Firestore document id. Equal to `eventId` for version-2 events. */
  id: string;
  eventId: string;
  schemaVersion: number;
  userId: string;
  userName: string | null;
  userEmail: string | null;
  employeeId: string | null;
  /** The canonical module name (`canonicalModuleName`). */
  module: string;
  moduleId: string;
  /** The action as the module wrote it: "Update Vehicle". */
  action: string;
  actionType: ActionType;
  /** True when the type was stored; false when it was worked out from the action text. */
  actionTypeStored: boolean;
  recordId: string | null;
  recordRef: string | null;
  /** The page's route with record ids replaced by `[id]`. Null for events before version 2. */
  pageRoute: string | null;
  /** The address the event happened on. */
  pagePath: string | null;
  projectId: string | null;
  departmentId: string | null;
  collectionName: string | null;
  documentPath: string | null;
  correlationId: string | null;
  changedFields: string[];
  changes: Record<string, FieldChange>;
  changeReason: string | null;
  details: Record<string, unknown>;
  source: AuditSource | string;
  status: AuditStatus;
  errorMessage: string | null;
  /** Milliseconds since the epoch; 0 when the row has no timestamp. */
  at: number;
  ipAddress: string | null;
  userAgent: string | null;
  sessionId: string | null;
  /** The Firebase account that wrote a browser event. Differs from `userId` under Switch User. */
  authUid: string | null;
}

/**
 * The finest grain the daily summaries keep: one person's events on one page of one module (and
 * one project, when the events named one). Every dashboard figure is a sum over cells, which is
 * what lets one stored document answer "own", "department", "module" and "all" views alike.
 */
export interface SummaryCell {
  /** userId */
  u: string;
  /** canonical module name */
  m: string;
  /** page route, '' when not recorded */
  p: string;
  /** project id, '' when not recorded */
  j: string;
  /** events */
  n: number;
  /** events per action type */
  t: TypeCounts;
  /** failed events */
  f: number;
  /** last event: time, action, id */
  la: number;
  lx: string;
  le: string;
}

export interface DaySummary {
  /** IST day, YYYY-MM-DD */
  day: string;
  schemaVersion: number;
  computedAt: number;
  eventCount: number;
  cells: SummaryCell[];
  /** [userId, userName] as the events named them, for people no longer in the user master. */
  names: Array<[string, string]>;
}

export interface Counts {
  total: number;
  failed: number;
  byType: TypeCounts;
}

export interface LastActivity {
  at: number;
  userId: string;
  userName: string | null;
  module: string;
  route: string;
  action: string;
  eventId: string;
}

export interface ModuleStat {
  module: string;
  moduleId: string;
  counts: Counts;
  users: number;
  pages: number;
  last: LastActivity | null;
}

export interface PageStat {
  module: string;
  moduleId: string;
  route: string;
  counts: Counts;
  users: number;
  last: LastActivity | null;
}

export interface UserStat {
  userId: string;
  name: string | null;
  counts: Counts;
  modules: number;
  last: LastActivity | null;
}

export interface DayStat {
  day: string;
  counts: Counts;
}

/** Everything a dashboard shows for a period, after the viewer's access has been applied. */
export interface RangeStats {
  from: string;
  to: string;
  totals: Counts;
  activeUsers: number;
  activeModules: number;
  last: LastActivity | null;
  modules: ModuleStat[];
  pages: PageStat[];
  users: UserStat[];
  days: DayStat[];
}
