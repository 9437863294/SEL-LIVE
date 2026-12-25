/**
 * Where a payment request stands across the three modules that handle it:
 *
 *   Expenses (expenseRequests, requestNo)                   — the request is raised
 *     → Daily Requisition (dailyRequisitions, depNo = requestNo) — received, verified, sent for payment
 *       → Bank Balance (bankPayments vouchers)              — paid, in full or in part
 *
 * One reading of a requisition, used by all three so they never disagree: its stage, what has
 * been paid, what is still due, whether payments now lock it, and the links between the modules.
 *
 * Pure (type-only imports) so it runs under plain node for tests.
 */

import type { RequisitionPaymentRef } from './bank-payments';

/** The six status-badge tones of src/lib/status-tone.ts. */
export type ProgressTone = 'neutral' | 'info' | 'progress' | 'success' | 'warning' | 'danger';

export interface ProgressRequisition {
  id?: string;
  receptionNo?: string;
  depNo?: string;
  status?: string;
  netAmount?: number;
  paidAmount?: number;
  payments?: RequisitionPaymentRef[];
  manualPaid?: boolean;
  createdAt?: unknown;
  /**
   * The Workflow Configuration approval step holding it (`heldStep` in daily-requisition-flow.ts),
   * by name, when the reader resolved one. Its status alone ("Pending") would read "At finance"
   * while Daily Requisition shows it waiting at, say, Verification.
   */
  heldStepName?: string;
}

export type ProgressStage =
  | 'not-received'
  | 'pending'
  | 'received'
  | 'needs-review'
  | 'verified'
  | 'awaiting-payment'
  | 'part-paid'
  | 'paid'
  | 'cancelled';

export interface RequisitionProgress {
  stage: ProgressStage;
  /** Short label for a badge. */
  label: string;
  tone: ProgressTone;
  net: number;
  paid: number;
  balance: number;
  /** `YYYY-MM-DD` of the last post-dated cheque still to fall due, when one paid it. */
  postDated?: string;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * What has been paid on a requisition. Vouchers record `paidAmount`; a requisition marked Paid
 * without one (by hand, or imported as Paid) counts as paid in full.
 */
export function paidOf(req: Pick<ProgressRequisition, 'status' | 'netAmount' | 'paidAmount'>): number {
  const net = Number(req.netAmount) || 0;
  const paid = Number(req.paidAmount) || 0;
  if (req.status === 'Paid') return round2(Math.max(paid, net));
  return round2(paid);
}

/** What is still due. A cancelled requisition owes nothing. */
export function balanceOf(req: Pick<ProgressRequisition, 'status' | 'netAmount' | 'paidAmount'>): number {
  if (req.status === 'Cancelled') return 0;
  return round2(Math.max(0, (Number(req.netAmount) || 0) - paidOf(req)));
}

/**
 * Once any money has gone out against a requisition, its amounts, party and stage belong to the
 * payment record: it must not be edited, sent back, cancelled or deleted from Daily Requisition
 * (reverse the voucher from the Cheque Register first).
 */
export function isPaymentLocked(req: Pick<ProgressRequisition, 'status' | 'paidAmount' | 'payments'>): boolean {
  return (req.payments?.length ?? 0) > 0 || (Number(req.paidAmount) || 0) > 0 || req.status === 'Partially Paid' || req.status === 'Paid';
}

const STAGES: Record<string, { stage: ProgressStage; label: string; tone: ProgressTone }> = {
  Pending: { stage: 'pending', label: 'At finance', tone: 'neutral' },
  Received: { stage: 'received', label: 'Received', tone: 'info' },
  'Needs Review': { stage: 'needs-review', label: 'Needs review', tone: 'warning' },
  Verified: { stage: 'verified', label: 'Verified', tone: 'info' },
  'Received for Payment': { stage: 'awaiting-payment', label: 'Awaiting payment', tone: 'progress' },
  'Partially Paid': { stage: 'part-paid', label: 'Part paid', tone: 'warning' },
  Paid: { stage: 'paid', label: 'Paid', tone: 'success' },
  Cancelled: { stage: 'cancelled', label: 'Cancelled', tone: 'danger' },
};

/** Every stage a requisition can be at, in workflow order — the choices of a status filter, in their badge tones. */
export const REQUISITION_STAGES: ReadonlyArray<{ stage: ProgressStage; label: string; tone: ProgressTone }> = Object.values(STAGES).map(
  ({ stage, label, tone }) => ({ stage, label, tone }),
);

const dayKey = (day: Date) =>
  `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dayLabel = (key: string) => `${key.slice(8, 10)} ${MONTHS[Number(key.slice(5, 7)) - 1] ?? key.slice(5, 7)} ${key.slice(0, 4)}`;

/**
 * The date of the last cheque on a requisition that cannot be banked yet, or '' when none is.
 * Bank Balance settles a requisition the day the cheque is written; the party has no money until
 * the date on it. Only cheques can be dated ahead.
 */
export function postDatedUntil(req: Pick<ProgressRequisition, 'payments'>, today: Date = new Date()): string {
  const todayKey = dayKey(today);
  let last = '';
  for (const payment of req.payments ?? []) {
    const key = String(payment?.instrumentDate ?? '').slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(key) && key > todayKey && key > last) last = key;
  }
  return last;
}

/** The stage of a requisition — or of an expense request that has none yet (`undefined`). */
export function requisitionProgress(req: ProgressRequisition | undefined, today?: Date): RequisitionProgress {
  if (!req) return { stage: 'not-received', label: 'Not received', tone: 'neutral', net: 0, paid: 0, balance: 0 };
  const known = STAGES[req.status ?? ''] ?? { stage: 'pending' as const, label: req.status || 'Pending', tone: 'neutral' as const };
  // Held at an approval step: named as Daily Requisition names it. The stage stays the status's.
  const held = (req.heldStepName || '').trim();
  const isPaidStage = known.stage === 'paid' || known.stage === 'part-paid';
  const postDated = isPaidStage ? postDatedUntil(req, today) : '';
  const label = postDated
    ? `${known.label} · cheque dated ${dayLabel(postDated)}`
    : held && req.status !== 'Cancelled'
      ? `At ${held}`
      : known.label;
  return {
    ...known,
    label,
    net: round2(Number(req.netAmount) || 0),
    paid: paidOf(req),
    balance: balanceOf(req),
    ...(postDated ? { postDated } : {}),
  };
}

const createdMillis = (value: unknown): number => {
  if (!value) return 0;
  if (typeof value === 'string') return Date.parse(value) || 0;
  if (value instanceof Date) return value.getTime();
  const maybe = value as { toMillis?: () => number; seconds?: number };
  if (typeof maybe.toMillis === 'function') return maybe.toMillis();
  if (typeof maybe.seconds === 'number') return maybe.seconds * 1000;
  return 0;
};

/** Whether `a` speaks for the request rather than `b`: live first, then paid, then newest. */
function outranks(a: ProgressRequisition, b: ProgressRequisition): boolean {
  const live = (req: ProgressRequisition) => req.status !== 'Cancelled';
  if (live(a) !== live(b)) return live(a);
  if (isPaymentLocked(a) !== isPaymentLocked(b)) return isPaymentLocked(a);
  return createdMillis(a.createdAt) > createdMillis(b.createdAt);
}

/**
 * The requisition each expense request (by requestNo = depNo) turned into. When one request was
 * received more than once, the live one wins over a cancelled one, then the one money has gone out
 * on, then the newest: a second, unpaid receipt must not make a paid request read as unpaid.
 * `duplicateRequisitions` finds those requests.
 */
export function requisitionsByRequestNo<T extends ProgressRequisition>(requisitions: T[]): Map<string, T> {
  const map = new Map<string, T>();
  for (const req of requisitions) {
    const key = (req.depNo || '').trim();
    if (!key) continue;
    const existing = map.get(key);
    if (!existing || outranks(req, existing)) map.set(key, req);
  }
  return map;
}

/**
 * The requests with more than one live requisition, each of which can be paid: request no → its
 * requisitions, the one `requisitionsByRequestNo` picks first. Cancelled ones do not count.
 */
export function duplicateRequisitions<T extends ProgressRequisition>(requisitions: readonly T[]): Map<string, T[]> {
  const live = new Map<string, T[]>();
  for (const req of requisitions) {
    const key = (req.depNo || '').trim();
    if (!key || req.status === 'Cancelled') continue;
    live.set(key, [...(live.get(key) ?? []), req]);
  }
  for (const [key, list] of live) {
    if (list.length < 2) live.delete(key);
    else list.sort((a, b) => Number(outranks(b, a)) - Number(outranks(a, b)));
  }
  return live;
}

/* ── The links between the modules. One definition, so every page points at the same place. ── */

/** A requisition in Daily Requisition's entry sheet, filtered to its Reception No. */
export const requisitionHref = (receptionNo: string) => `/daily-requisition/entry-sheet?q=${encodeURIComponent(receptionNo)}`;

/** A payment voucher in the Bank Balance Cheque Register, opened. */
export const voucherHref = (bankPaymentId: string) => `/bank-balance/cheques?voucher=${encodeURIComponent(bankPaymentId)}`;

/** New Payment with these requisitions already on the voucher. */
export const payRequisitionsHref = (requisitionIds: string[]) =>
  requisitionIds.length ? `/bank-balance/expenses/new?requisitions=${requisitionIds.map(encodeURIComponent).join(',')}` : '/bank-balance/expenses/new';
