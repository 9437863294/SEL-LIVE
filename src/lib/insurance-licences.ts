import { addDays, addMonths, startOfDay, startOfMonth, format } from 'date-fns';
import { daysUntil, normalisePolicyNo, toDate } from './insurance.ts';

/**
 * Statutory licences and registrations: labour licence, BOCW, factory licence, fire NOC and the like.
 *
 * They run like renewable cover, one validity period at a time, with one difference that decides the
 * standing: a licence is renewed by *applying* before it runs out, and the authority can take weeks
 * to send the new one. So an application made in time is a state of its own, and a licence waiting on
 * the authority is not reported as one nobody has dealt with. This module is pure, so the rules can be
 * tested without Firestore; which licences exist and how long each runs is set in the module's
 * Settings › Licence Types.
 */

// ─── vocabulary ───────────────────────────────────────────────────────────────

/** What a person decided about a licence. Renewal due, applied and expired are worked out, never stored. */
export const LICENCE_LIFECYCLE = ['Active', 'Surrendered', 'Not Required', 'Closed'] as const;
export type LicenceLifecycle = (typeof LICENCE_LIFECYCLE)[number];

export const LICENCE_SCOPES = ['Project', 'Property', 'Company'] as const;
export type LicenceScope = (typeof LICENCE_SCOPES)[number];

export const LICENCE_SCOPE_LABEL: Record<LicenceScope, string> = {
  Project: 'Project',
  Property: 'Property',
  Company: 'Whole company',
};

export const DEPOSIT_STATUSES = ['Paid', 'Refund Applied', 'Refunded'] as const;
export type DepositStatus = (typeof DEPOSIT_STATUSES)[number];

/** Days before expiry in which a licence counts as due for renewal, when neither it nor its type says. */
export const DEFAULT_LEAD_DAYS = 60;
export const MAX_LEAD_DAYS = 365;

export interface LicenceTypeRules {
  name: string;
  /** Usual validity, offered when a licence of this type is recorded or renewed. */
  validity_months: number;
  /** Days before expiry in which the renewal should be applied for. */
  lead_days: number;
  /** A registration that stays valid until it is surrendered. */
  no_expiry: boolean;
  /** Whether the licence permits a number of workers, which the site must stay within. */
  tracks_workers: boolean;
  /** Whether a refundable security deposit is paid for it. */
  tracks_deposit: boolean;
  /** The usual issuing authority. */
  authority: string;
}

const type = (name: string, authority: string, rules: Partial<LicenceTypeRules> = {}): LicenceTypeRules => ({
  name, authority, validity_months: 12, lead_days: DEFAULT_LEAD_DAYS, no_expiry: false, tracks_workers: false, tracks_deposit: false, ...rules,
});

/**
 * The types offered until the company has its own list, and what "Add Standard Types" writes to it.
 * The validity and lead days are starting points: they differ by state and change with the law, so
 * each can be edited in Settings, and the certificate's own dates always win.
 */
export const STANDARD_LICENCE_TYPES: readonly LicenceTypeRules[] = [
  type('Labour Licence (Contract Labour)', 'Licensing Officer, Labour Department', { tracks_workers: true, tracks_deposit: true }),
  type('BOCW Registration', 'Registering Officer, Labour Department', { tracks_workers: true }),
  type('Inter-State Migrant Workmen Licence', 'Licensing Officer, Labour Department', { tracks_workers: true, tracks_deposit: true }),
  type('Factory Licence', 'Directorate of Factories', { tracks_workers: true }),
  type('Shops & Establishment Registration', 'Labour Department', { lead_days: 30 }),
  type('Fire NOC', 'Fire Services Department'),
  type('Trade Licence', 'Municipal Authority', { lead_days: 30 }),
  type('Pollution Consent to Operate', 'State Pollution Control Board', { validity_months: 60, lead_days: 120 }),
  type('Electrical Contractor Licence', 'State Electrical Licensing Board', { validity_months: 36 }),
  type('EPF Registration', 'EPFO', { no_expiry: true }),
  type('ESI Registration', 'ESIC', { no_expiry: true }),
  type('Professional Tax Registration', 'State Tax Department', { no_expiry: true }),
];

/** A stored type with every rule filled in: rows are edited by hand and may miss a field. */
export function licenceTypeRules(row: Partial<LicenceTypeRules> & { name?: string | null }): LicenceTypeRules {
  const whole = (value: unknown, fallback: number, max: number) => {
    const n = Math.floor(Number(value));
    return Number.isFinite(n) && n >= 0 && value !== null && value !== '' ? Math.min(n, max) : fallback;
  };
  return {
    name: (row.name ?? '').trim(),
    validity_months: Math.max(1, whole(row.validity_months, 12, 600)),
    lead_days: whole(row.lead_days, DEFAULT_LEAD_DAYS, MAX_LEAD_DAYS),
    no_expiry: !!row.no_expiry,
    tracks_workers: !!row.tracks_workers,
    tracks_deposit: !!row.tracks_deposit,
    authority: (row.authority ?? '').trim(),
  };
}

// ─── standing ─────────────────────────────────────────────────────────────────

export type LicenceState =
  | 'active'
  | 'no-expiry'
  | 'renewal-due'
  | 'applied'
  | 'expired'
  | 'surrendered'
  | 'not-required'
  | 'closed';

export const LICENCE_STATE_LABEL: Record<LicenceState, string> = {
  active: 'Active',
  'no-expiry': 'No Expiry',
  'renewal-due': 'Renewal Due',
  applied: 'Renewal Applied',
  expired: 'Expired',
  surrendered: 'Surrendered',
  'not-required': 'Not Required',
  closed: 'Closed',
};

/** Most urgent first. */
export const LICENCE_URGENCY: Record<LicenceState, number> = {
  expired: 0, 'renewal-due': 1, applied: 2, active: 3, 'no-expiry': 4, surrendered: 5, 'not-required': 6, closed: 7,
};

/** A licence as far as these rules need it — the Firestore document satisfies it. */
export interface LicenceLike {
  status?: string | null;
  valid_from?: unknown;
  valid_until?: unknown;
  no_expiry?: boolean | null;
  renew_before_days?: number | null;
  application?: { applied_on?: unknown } | null;
}

export function leadDays(licence: { renew_before_days?: number | null }): number {
  const days = licence.renew_before_days;
  return typeof days === 'number' && Number.isFinite(days) && days >= 0 ? days : DEFAULT_LEAD_DAYS;
}

/** The last day of validity, or null for a licence that does not run out. */
export function licenceExpiry(licence: LicenceLike): Date | null {
  return licence.no_expiry ? null : toDate(licence.valid_until);
}

/** The day the renewal should be applied for by: the lead days before expiry. */
export function applyBy(licence: LicenceLike): Date | null {
  const until = licenceExpiry(licence);
  return until ? addDays(startOfDay(until), -leadDays(licence)) : null;
}

/**
 * True when the renewal was applied for while the licence was still valid. An application from before
 * the present period was for that period, not the next one, and says nothing about the next renewal.
 */
export function appliedInTime(licence: LicenceLike): boolean {
  const applied = toDate(licence.application?.applied_on);
  const from = toDate(licence.valid_from);
  const until = licenceExpiry(licence);
  if (!applied || (from && daysUntil(applied, from) < 0)) return false;
  return !until || daysUntil(applied, until) <= 0;
}

/**
 * The standing of a licence today. What a person decided wins; then an application made in time,
 * which holds even after the old date has passed; then the calendar. An application made after the
 * licence ran out does not undo the gap, so that licence stays Expired until the new one is recorded.
 */
export function licenceState(licence: LicenceLike, now: Date = new Date()): LicenceState {
  switch (licence.status) {
    case 'Surrendered': return 'surrendered';
    case 'Not Required': return 'not-required';
    case 'Closed': return 'closed';
    default: break;
  }
  if (licence.no_expiry) return 'no-expiry';
  const until = licenceExpiry(licence);
  if (!until) return 'active';
  if (appliedInTime(licence)) return 'applied';
  const days = daysUntil(until, now);
  if (days < 0) return 'expired';
  return days <= leadDays(licence) ? 'renewal-due' : 'active';
}

export const isLicenceTracked = (licence: { status?: string | null }) => !licence.status || licence.status === 'Active';

/** Valid today, or treated as valid while a renewal applied for in time is with the authority. */
export const isLicenceInForce = (state: LicenceState) =>
  state === 'active' || state === 'no-expiry' || state === 'renewal-due' || state === 'applied';

/** Somebody still has to act: apply for the renewal, or put right a licence that has run out. */
export const licenceNeedsAction = (state: LicenceState) => state === 'renewal-due' || state === 'expired';

/** A licence whose next validity period can be recorded. */
export const canRenewLicence = (state: LicenceState) =>
  state === 'active' || state === 'renewal-due' || state === 'applied' || state === 'expired';

/** Workers on site beyond the number the licence permits; 0 when within it or not recorded. */
export function workersOver(licence: { workers_permitted?: number | null; workers_deployed?: number | null }): number {
  const permitted = licence.workers_permitted;
  const deployed = licence.workers_deployed;
  if (typeof permitted !== 'number' || typeof deployed !== 'number' || permitted <= 0) return 0;
  return Math.max(0, deployed - permitted);
}

/** The validity period after one ending on `until`, or one starting today when there is none. */
export function nextValidity(until: Date | null, months: number, now: Date = new Date()): { from: Date; until: Date } {
  const from = until ? addDays(startOfDay(until), 1) : startOfDay(now);
  return { from, until: validityEnd(from, months) };
}

/** The last day of a period of `months` starting on `from`: 1 Apr 2026 for a year runs to 31 Mar 2027. */
export function validityEnd(from: Date, months: number): Date {
  return addDays(addMonths(from, Math.max(1, Math.floor(months) || 1)), -1);
}

// ─── identity ─────────────────────────────────────────────────────────────────

/** Another licence of the same type already carrying this number. Numbers are compared as people mistype them. */
export function duplicateLicence<L extends { id: string; licence_no?: string | null; licence_type?: string | null }>(
  licences: L[],
  licenceNo: string,
  licenceType: string,
  excludeId?: string,
): L | null {
  const wanted = normalisePolicyNo(licenceNo);
  if (!wanted) return null;
  return licences.find((l) => l.id !== excludeId && l.licence_type === licenceType && normalisePolicyNo(l.licence_no || '') === wanted) ?? null;
}

// ─── dashboard ────────────────────────────────────────────────────────────────

export interface LicenceFigures {
  total: number;
  inForce: number;
  active: number;
  due: number;
  applied: number;
  expired: number;
  overStrength: number;
  workersPermitted: number;
  workersDeployed: number;
  depositsHeld: number;
}

export function licenceFigures(
  licences: (LicenceLike & { workers_permitted?: number | null; workers_deployed?: number | null; security_deposit?: number | null; deposit_status?: string | null })[],
  now: Date = new Date(),
): LicenceFigures {
  const f: LicenceFigures = { total: licences.length, inForce: 0, active: 0, due: 0, applied: 0, expired: 0, overStrength: 0, workersPermitted: 0, workersDeployed: 0, depositsHeld: 0 };
  for (const l of licences) {
    const state = licenceState(l, now);
    // A deposit is owed back until it is refunded, whatever became of the licence.
    if (l.deposit_status && l.deposit_status !== 'Refunded') f.depositsHeld += l.security_deposit || 0;
    if (state === 'active' || state === 'no-expiry') f.active += 1;
    if (state === 'renewal-due') f.due += 1;
    if (state === 'applied') f.applied += 1;
    if (state === 'expired') f.expired += 1;
    if (!isLicenceInForce(state)) continue;
    f.inForce += 1;
    if (typeof l.workers_permitted === 'number') {
      f.workersPermitted += l.workers_permitted;
      f.workersDeployed += l.workers_deployed || 0;
    }
    if (workersOver(l) > 0) f.overStrength += 1;
  }
  return f;
}

export interface ExpiryBucket {
  key: string;
  month: Date;
  count: number;
}

/** Licences running out in each of the coming months. One already expired is counted by its own tile, not here. */
export function expiriesByMonth(licences: LicenceLike[], months: number, now: Date = new Date()): ExpiryBucket[] {
  const first = startOfMonth(now);
  const buckets = Array.from({ length: months }, (_, i) => {
    const month = addMonths(first, i);
    return { key: format(month, 'yyyy-MM'), month, count: 0 };
  });
  const index = new Map(buckets.map((b, i) => [b.key, i]));
  for (const l of licences) {
    if (!isLicenceTracked(l)) continue;
    const until = licenceExpiry(l);
    if (!until || daysUntil(until, now) < 0) continue;
    const i = index.get(format(until, 'yyyy-MM'));
    if (i !== undefined) buckets[i].count += 1;
  }
  return buckets;
}

export interface LicenceTypeRow {
  name: string;
  good: number;
  due: number;
  expired: number;
  total: number;
}

/** Licences still being kept up, by type: in order, due for renewal, expired. Most trouble first. */
export function licencesByType(licences: (LicenceLike & { licence_type?: string | null })[], now: Date = new Date()): LicenceTypeRow[] {
  const rows = new Map<string, LicenceTypeRow>();
  for (const l of licences) {
    if (!isLicenceTracked(l)) continue;
    const name = l.licence_type?.trim() || 'Unspecified';
    const row = rows.get(name) ?? { name, good: 0, due: 0, expired: 0, total: 0 };
    const state = licenceState(l, now);
    if (state === 'expired') row.expired += 1;
    else if (state === 'renewal-due') row.due += 1;
    else row.good += 1;
    row.total += 1;
    rows.set(name, row);
  }
  return [...rows.values()].sort((a, b) => b.expired - a.expired || b.due - a.due || b.total - a.total || a.name.localeCompare(b.name));
}
