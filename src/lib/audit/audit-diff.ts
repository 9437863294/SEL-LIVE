/**
 * Field-level change detection for audit events: what changed, from what, to what.
 *
 * `diffFields` in `@/lib/activity-logger` compares top-level fields only, which is what most
 * forms need. This is the deeper version for code that holds whole documents — server routes,
 * imports, restores — and it understands the values this database actually holds:
 *
 *   - Firestore Timestamps (live, or serialised as `{ seconds, nanoseconds }`), Dates and ISO
 *     strings all compare as instants, so a record re-saved with the same date is not an edit;
 *   - `null`, `undefined` and `''` are all "no value", as they are everywhere else in this app;
 *   - nested objects are walked and reported by dotted path (`address.city`);
 *   - arrays are compared whole and reported whole — a list of attachments shows as the file names
 *     before and after, not as index-by-index noise;
 *   - audit stamps (`updatedAt`, `updatedBy`…) are skipped: they change on every write.
 *
 * Returns `{}` when nothing a person would call a change happened, which is how the loggers know
 * not to write an empty update.
 */

import type { FieldChange } from './audit-types.ts';

/** Fields that describe the write rather than the record. */
export const AUDIT_STAMP_FIELDS: ReadonlySet<string> = new Set([
  'createdBy', 'createdByName', 'createdByEmail', 'createdAt',
  'updatedBy', 'updatedByName', 'updatedByEmail', 'updatedAt',
  'deletedBy', 'deletedByName', 'deletedAt',
  'lastModified', 'lastModifiedAt', 'lastModifiedBy', 'modifiedAt', 'modifiedBy',
  'version', '_version',
]);

const isBlank = (value: unknown): boolean => value === null || value === undefined || value === '';

const isPlainObject = (value: unknown): value is Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
};

/** An instant in milliseconds when `value` is a date in any of its stored forms, else null. */
export function instantOf(value: unknown): number | null {
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.getTime() : null;
  if (value && typeof value === 'object') {
    const v = value as { toMillis?: () => number; toDate?: () => Date; seconds?: unknown; nanoseconds?: unknown; _seconds?: unknown; _nanoseconds?: unknown };
    if (typeof v.toMillis === 'function') return v.toMillis();
    if (typeof v.toDate === 'function') return v.toDate().getTime();
    if (typeof v.seconds === 'number' && typeof v.nanoseconds === 'number') return v.seconds * 1000 + Math.floor(v.nanoseconds / 1e6);
    if (typeof v._seconds === 'number' && typeof v._nanoseconds === 'number') return v._seconds * 1000 + Math.floor(v._nanoseconds / 1e6);
  }
  return null;
}

const ISO = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/;

/** Attachment-like entries reduce to their file name, so a list reads as names. */
const attachmentName = (value: unknown): string | null => {
  if (!isPlainObject(value)) return null;
  for (const key of ['fileName', 'name', 'originalName', 'filename', 'title']) {
    if (typeof value[key] === 'string' && value[key]) return value[key] as string;
  }
  return null;
};

/** A value in the comparable, storable form an audit event holds. */
export function normalizeAuditValue(value: unknown, depth = 0): unknown {
  if (isBlank(value)) return null;
  const instant = instantOf(value);
  if (instant !== null) return new Date(instant).toISOString();
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'object') return value;
  if (depth > 6) return '[nested]';
  if (Array.isArray(value)) {
    const names = value.map(attachmentName);
    if (value.length && names.every(Boolean)) return names;
    return value.map((item) => normalizeAuditValue(item, depth + 1));
  }
  if (!isPlainObject(value)) {
    // A document reference or other SDK object: its path is the readable part.
    const path = (value as { path?: unknown }).path;
    return typeof path === 'string' ? path : String(value);
  }
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(value).sort()) {
    const normalized = normalizeAuditValue(value[key], depth + 1);
    if (normalized !== null) out[key] = normalized;
  }
  return out;
}

const sameInstantString = (a: unknown, b: unknown): boolean => {
  if (typeof a !== 'string' || typeof b !== 'string' || !ISO.test(a) || !ISO.test(b)) return false;
  // A date-only string equals a timestamp on the same calendar day only when the time is midnight.
  const ta = Date.parse(a.length === 10 ? `${a}T00:00:00` : a);
  const tb = Date.parse(b.length === 10 ? `${b}T00:00:00` : b);
  return Number.isFinite(ta) && ta === tb;
};

/** Whether two stored values mean the same thing. */
export function auditValuesEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  const na = normalizeAuditValue(a);
  const nb = normalizeAuditValue(b);
  if (na === nb) return true;
  if (sameInstantString(na, nb)) return true;
  if (typeof na === 'number' && typeof nb === 'string' && nb.trim() !== '' && Number(nb) === na) return true;
  if (typeof nb === 'number' && typeof na === 'string' && na.trim() !== '' && Number(na) === nb) return true;
  if (typeof na === 'object' && typeof nb === 'object' && na !== null && nb !== null) {
    return JSON.stringify(na) === JSON.stringify(nb);
  }
  return false;
}

export interface DiffOptions {
  /**
   * `patch` (default) compares only the keys present in `after` — a form's values against the
   * stored record, where the form does not own every field. `full` also reports keys that
   * disappeared, for two whole documents.
   */
  mode?: 'patch' | 'full';
  /** Only these top-level keys. */
  keys?: readonly string[];
  /** Top-level keys to leave out, on top of the audit stamps. */
  ignore?: readonly string[];
  /** How deep nested objects are walked before being compared whole. Default 3. */
  maxDepth?: number;
}

/** Field-level changes between two versions of a record: `{ 'path.to.field': { from, to } }`. */
export function diffRecords(
  before: Record<string, unknown> | null | undefined,
  after: Record<string, unknown> | null | undefined,
  options: DiffOptions = {},
): Record<string, FieldChange> {
  const changes: Record<string, FieldChange> = {};
  const mode = options.mode ?? 'patch';
  const maxDepth = options.maxDepth ?? 3;
  const ignore = new Set(options.ignore ?? []);

  const walk = (b: Record<string, unknown> | null | undefined, a: Record<string, unknown> | null | undefined, prefix: string, depth: number) => {
    const keys = new Set<string>(Object.keys(a ?? {}));
    if (mode === 'full') Object.keys(b ?? {}).forEach((key) => keys.add(key));
    for (const key of keys) {
      if (!prefix) {
        if (AUDIT_STAMP_FIELDS.has(key) || ignore.has(key)) continue;
        if (options.keys && !options.keys.includes(key)) continue;
      }
      const from = b?.[key];
      const to = a?.[key];
      const path = prefix ? `${prefix}.${key}` : key;
      if (depth < maxDepth && isPlainObject(from) && isPlainObject(to) && instantOf(from) === null && instantOf(to) === null) {
        walk(from, to, path, depth + 1);
        continue;
      }
      if (!auditValuesEqual(from, to)) {
        changes[path] = { from: normalizeAuditValue(from), to: normalizeAuditValue(to) };
      }
    }
  };

  walk(before, after, '', 0);
  return changes;
}

/** The changed field names of an event's details (`details.changes`), in order. */
export function changedFieldNames(details: Record<string, unknown> | null | undefined): string[] {
  const changes = details?.changes;
  if (!isPlainObject(changes)) return [];
  return Object.entries(changes)
    .filter(([, change]) => isPlainObject(change) && ('from' in change || 'to' in change))
    .map(([field]) => field);
}

/** The change map of an event's details, keeping only well-formed entries. */
export function changesOf(details: Record<string, unknown> | null | undefined): Record<string, FieldChange> {
  const changes = details?.changes;
  if (!isPlainObject(changes)) return {};
  const out: Record<string, FieldChange> = {};
  for (const [field, change] of Object.entries(changes)) {
    if (isPlainObject(change) && ('from' in change || 'to' in change)) out[field] = { from: change.from ?? null, to: change.to ?? null };
  }
  return out;
}
