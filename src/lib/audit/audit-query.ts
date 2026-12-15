/**
 * The filters of the history views, as one shape shared by the browser (which writes them into the
 * URL) and the server (which reads them, picks an index, and checks the rest row by row).
 */

import { isActionType, type ActionType, type AuditEvent, type AuditStatus } from './audit-types.ts';
import { clampPeriod, dayEndMs, dayStartMs, isDayKey, type Period } from './audit-time.ts';

export interface AuditFilters {
  /** IST days, inclusive. */
  from: string;
  to: string;
  /** Canonical module name. */
  module?: string;
  /** A page route; '' means "page not recorded". */
  pageRoute?: string;
  userId?: string;
  /** A record id or reference. */
  record?: string;
  actionType?: ActionType;
  /** Several types at once (the Deleted Records view asks for DELETE only; others may ask for more). */
  actionTypes?: ActionType[];
  status?: AuditStatus;
  source?: string;
  projectId?: string;
  /** People of one department, by name. */
  department?: string;
  /** Free text over action, record, person and changed fields. */
  search?: string;
}

const param = (params: URLSearchParams, key: string, max = 300): string | undefined => {
  const value = params.get(key);
  if (value === null) return undefined;
  const trimmed = value.trim().slice(0, max);
  return trimmed || undefined;
};

/** Filters from a query string. Unknown or malformed values are dropped, never trusted. */
export function parseAuditFilters(params: URLSearchParams, now: number = Date.now()): AuditFilters {
  const period: Period = clampPeriod(params.get('from'), params.get('to'), now);
  const actionType = params.get('type');
  const types = (params.get('types') ?? '').split(',').filter(isActionType);
  const status = params.get('status');
  const pageRoute = params.get('page');
  return {
    from: period.from,
    to: period.to,
    module: param(params, 'module', 120),
    pageRoute: pageRoute === null ? undefined : pageRoute.trim().slice(0, 300),
    userId: param(params, 'user', 200),
    record: param(params, 'record', 300),
    actionType: isActionType(actionType) ? actionType : undefined,
    actionTypes: types.length ? types : undefined,
    status: status === 'failed' || status === 'success' ? status : undefined,
    source: param(params, 'source', 40),
    projectId: param(params, 'project', 200),
    department: param(params, 'department', 200),
    search: param(params, 'q', 200),
  };
}

/** Filters → query string, leaving out what is unset. */
export function auditFiltersToParams(filters: Partial<AuditFilters>): URLSearchParams {
  const params = new URLSearchParams();
  const set = (key: string, value: string | undefined | null) => {
    if (value !== undefined && value !== null && value !== '') params.set(key, value);
  };
  set('from', filters.from);
  set('to', filters.to);
  set('module', filters.module);
  if (filters.pageRoute !== undefined) params.set('page', filters.pageRoute);
  set('user', filters.userId);
  set('record', filters.record);
  set('type', filters.actionType);
  if (filters.actionTypes?.length) params.set('types', filters.actionTypes.join(','));
  set('status', filters.status);
  set('source', filters.source);
  set('project', filters.projectId);
  set('department', filters.department);
  set('q', filters.search);
  return params;
}

/** The instants a filter's days cover: [start, end). */
export const filterWindow = (filters: Pick<AuditFilters, 'from' | 'to'>): { startMs: number; endMs: number } => ({
  startMs: dayStartMs(isDayKey(filters.from) ? filters.from : filters.to),
  endMs: dayEndMs(filters.to),
});

const lower = (value: unknown): string => (value === null || value === undefined ? '' : String(value).toLowerCase());

/**
 * Whether an event passes the filters. The server narrows its read with an index first and runs
 * this on every row it reads, so a filter the index did not apply is still honoured.
 */
export function eventMatchesFilters(event: AuditEvent, filters: AuditFilters, departmentUserIds?: ReadonlySet<string>): boolean {
  const { startMs, endMs } = filterWindow(filters);
  if (event.at < startMs || event.at >= endMs) return false;
  if (filters.module && event.module !== filters.module) return false;
  if (filters.pageRoute !== undefined && (event.pageRoute ?? '') !== filters.pageRoute) return false;
  if (filters.userId && event.userId !== filters.userId) return false;
  if (filters.record && event.recordId !== filters.record && event.recordRef !== filters.record) return false;
  if (filters.actionType && event.actionType !== filters.actionType) return false;
  if (filters.actionTypes && !filters.actionTypes.includes(event.actionType)) return false;
  if (filters.status && event.status !== filters.status) return false;
  if (filters.source && (event.source || 'user') !== filters.source) return false;
  if (filters.projectId && event.projectId !== filters.projectId) return false;
  if (filters.department && departmentUserIds && !departmentUserIds.has(event.userId)) return false;
  if (filters.search) {
    const q = filters.search.toLowerCase();
    const haystack = [
      event.action,
      event.recordId,
      event.recordRef,
      event.userName,
      event.userEmail,
      event.module,
      event.pageRoute,
      event.changeReason,
      ...event.changedFields,
    ]
      .map(lower)
      .join('\n');
    if (!haystack.includes(q)) return false;
  }
  return true;
}

/**
 * Where the next page of a newest-first read starts: the last row's timestamp, to the nanosecond,
 * and its id. Server timestamps have sub-millisecond precision, and a cursor rounded to the
 * millisecond would skip rows written within the same millisecond as the last one shown.
 */
export interface AuditCursor {
  seconds: number;
  nanoseconds: number;
  id: string;
}

export const encodeAuditCursor = (cursor: AuditCursor): string => `${cursor.seconds}.${cursor.nanoseconds}.${cursor.id}`;

export function decodeAuditCursor(value: string | null | undefined): AuditCursor | null {
  if (!value) return null;
  const match = /^(\d{1,12})\.(\d{1,9})\.([^/\s]{1,200})$/.exec(value);
  if (!match) return null;
  const seconds = Number(match[1]);
  const nanoseconds = Number(match[2]);
  if (!Number.isSafeInteger(seconds) || nanoseconds > 999_999_999) return null;
  return { seconds, nanoseconds, id: match[3] };
}
