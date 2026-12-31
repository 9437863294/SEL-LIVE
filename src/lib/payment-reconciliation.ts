/**
 * Requisition Check: Expenses, Daily Requisition and Bank Balance set against each other.
 *
 * One payment is written down three times — the request, the requisition it became, and the bank
 * Debit that paid it. The modules keep each other in step as they go, but not always: a requisition
 * can be marked paid by hand, a payment typed in without its requisition, history imported on one
 * side only, or a record edited after it was copied. This finds where they disagree and says which
 * way each is usually put right. It changes nothing itself.
 *
 * It reads the Debits (`bankExpenses`), not the vouchers: a Debit is what moved the balance, and
 * cancelling or bouncing a voucher deletes its Debits, so the ones that exist are the live ones.
 *
 * Every record is compared, and only then are the findings cut to the period: a requisition paid
 * this month may have been received last month. Pure, so it runs under plain node for tests.
 */

import type { RequisitionPaymentRef } from './bank-payments';
import { duplicateRequisitions, isPaymentLocked, requisitionProgress, requisitionsByRequestNo } from './requisition-progress.ts';
import { receivedFigures } from './daily-requisition-receive.ts';
import { refKey } from './requisition-lookup-core.ts';

/* ── what is read ─────────────────────────────────────────────────────────── */

export interface CheckRequest {
  id: string;
  requestNo?: string;
  receptionNo?: string;
  receptionDate?: string;
  createdAt?: unknown;
  partyName?: string;
  projectId?: string;
  departmentId?: string;
  description?: string;
  amount?: number;
  statutory?: { taxableAmount?: number; netPayable?: number } | null;
}

export interface CheckRequisition {
  id: string;
  receptionNo?: string;
  depNo?: string;
  date?: unknown;
  createdAt?: unknown;
  status?: string;
  partyName?: string;
  projectId?: string;
  departmentId?: string;
  grossAmount?: number;
  netAmount?: number;
  taxableValue?: number;
  gstInclusive?: boolean;
  reverseCharge?: boolean;
  igstAmount?: number;
  cgstAmount?: number;
  sgstAmount?: number;
  tdsAmount?: number;
  retentionAmount?: number;
  otherDeduction?: number;
  verifiedAt?: unknown;
  paidAt?: unknown;
  lastPaidAt?: unknown;
  paidAmount?: number;
  manualPaid?: boolean;
  payments?: RequisitionPaymentRef[];
}

/** A row of `bankExpenses`. */
export interface CheckDebit {
  id: string;
  date?: unknown;
  type?: string;
  isContra?: boolean;
  entryKind?: string;
  amount?: number;
  description?: string;
  partyName?: string;
  departmentId?: string;
  paymentRequestRefNo?: string;
  requisitionId?: string;
  bankPaymentId?: string;
  voucherNo?: string;
}

/* ── what is found ────────────────────────────────────────────────────────── */

export type CheckKey = 'direct' | 'voucher' | 'total' | 'twice' | 'by-hand' | 'not-on-sheet' | 'differs';

export interface CheckInfo {
  key: CheckKey;
  title: string;
  /** What it compares. */
  about: string;
  /** What to do with one. */
  action: string;
  /** `bad`: money may be paid twice or be unaccounted for. `warn`: a record to put right. */
  level: 'bad' | 'warn';
  /** Headings of the two sides. A side with '' is not shown. */
  left: string;
  right: string;
}

/** The checks, worst first. */
export const PAYMENT_CHECKS: readonly CheckInfo[] = [
  {
    key: 'direct',
    title: 'Paid without its requisition',
    about: 'A payment entered in Bank Balance without choosing a requisition, whose reference or description names one.',
    action:
      'If it settles that requisition, use Mark as Paid on it in Daily Requisition so that it is not paid again. If a voucher paid the requisition too, the party may have been paid twice: check before paying them anything more.',
    level: 'bad',
    left: 'Still due',
    right: 'Paid directly',
  },
  {
    key: 'twice',
    title: 'One request received twice',
    about: 'A second live requisition with the same DEP No. Each of them can be paid.',
    action: 'If they are the same bill, cancel the one that is not paid. If both are paid, check with the party.',
    level: 'bad',
    left: 'Net payable',
    right: 'Paid',
  },
  {
    key: 'voucher',
    title: 'Voucher and requisition differ',
    about: 'What each requisition records as paid by a voucher, against the bank entries of that voucher.',
    action:
      'Compare the voucher and the requisition with the bank statement. A voucher that is not cleared yet can be cancelled in the Cheque Register and paid again, which writes both sides afresh.',
    level: 'bad',
    left: 'On the requisition',
    right: 'In Bank Balance',
  },
  {
    key: 'total',
    title: 'Paid total does not add up',
    about: 'The paid total and status a requisition shows, against the payments listed on it and its net payable.',
    action: 'Compare the payments listed on the requisition with its net payable. The status decides whether New Payment still offers it.',
    level: 'bad',
    left: 'Paid total',
    right: 'Its payments',
  },
  {
    key: 'by-hand',
    title: 'Marked paid, no bank entry',
    about: 'Requisitions marked paid by hand, or imported as paid, that no payment in Bank Balance names.',
    action:
      'Find it on the bank statement. If a company account paid it, add the missing payment in Bank Balance with the Reception No. in its description. If it was paid another way, nothing is needed.',
    level: 'warn',
    left: 'Marked paid',
    right: 'In Bank Balance',
  },
  {
    key: 'not-on-sheet',
    title: 'Received, but no requisition',
    about: 'Requests with a Reception No. that no live requisition carries. They are never paid, and cannot be received again.',
    action: 'If its requisition was cancelled, return that one to Pending in Daily Requisition. If it was deleted, the request has to be raised again.',
    level: 'warn',
    left: 'Requested',
    right: '',
  },
  {
    key: 'differs',
    title: 'Request and requisition differ',
    about: 'Party, project, department and amounts of each request against its live requisition. A net explained by the GST, TDS and deductions verified on it is not a difference.',
    action: 'The requisition decides what is paid. Check it against the bill, then correct whichever is wrong.',
    level: 'warn',
    left: 'On the request',
    right: 'On the requisition',
  },
];

export interface Finding {
  id: string;
  check: CheckKey;
  /** `YYYY-MM-DD`, or '' when the record has no date. */
  date: string;
  requestNo: string;
  receptionNo: string;
  voucherNo: string;
  partyName: string;
  departmentId: string;
  problem: string;
  /** Rupees as numbers, names as text; null when there is nothing on that side. */
  left: number | string | null;
  right: number | string | null;
  /** For the links to the records. */
  requisitionId?: string;
  bankPaymentId?: string;
}

export interface CheckResult {
  findings: Finding[];
  /** Records of the period that were compared. */
  checked: { payments: number; requisitions: number; requests: number };
}

/* ── helpers ──────────────────────────────────────────────────────────────── */

const text = (value: unknown) => String(value ?? '').trim();
const round2 = (value: number) => Math.round(value * 100) / 100;
const money = (value: unknown) => round2(Number(value) || 0);
const sum = (values: readonly number[]) => round2(values.reduce((total, value) => total + value, 0));
/** A paisa of rounding is not a difference. */
const same = (a: number, b: number) => Math.abs(a - b) < 0.015;

/** The local calendar day of a stored date: a Timestamp, a Date, an ISO instant or a plain day. */
export function dayOf(value: unknown): string {
  if (!value) return '';
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value.trim())) return value.trim();
  const stamp = value as { toDate?: () => Date; seconds?: number };
  const date =
    value instanceof Date
      ? value
      : typeof stamp.toDate === 'function'
        ? stamp.toDate()
        : typeof stamp.seconds === 'number'
          ? new Date(stamp.seconds * 1000)
          : typeof value === 'string'
            ? new Date(value)
            : null;
  if (!date || Number.isNaN(date.getTime())) return '';
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

const paidDay = (req: CheckRequisition) => dayOf(req.lastPaidAt) || dayOf(req.paidAt) || dayOf(req.date) || dayOf(req.createdAt);
const requisitionDay = (req: CheckRequisition) => dayOf(req.date) || dayOf(req.createdAt);
const isLive = (req: CheckRequisition) => req.status !== 'Cancelled';
const paymentsOf = (req: CheckRequisition) => sum((req.payments ?? []).map((payment) => Number(payment?.amount) || 0));
const vouchersOf = (req: CheckRequisition) => [...new Set((req.payments ?? []).map((payment) => text(payment?.voucherNo)).filter(Boolean))].join(', ');

/** The part of a Paid requisition that no voucher on it accounts for. */
const byHandAmount = (req: CheckRequisition): number => {
  if (req.status !== 'Paid') return 0;
  const vouchers = paymentsOf(req);
  // With a voucher on it and no mark by hand, a shortfall is a wrong total, not a payment by hand.
  if (vouchers > 0 && !req.manualPaid) return 0;
  const rest = round2(money(req.netAmount) - vouchers);
  return rest > 0.015 ? rest : 0;
};

/**
 * The requisition numbers a direct payment names: its reference, whole or as a list, and any word
 * of its description that is one. A short or digitless word is never taken for a number.
 */
export function namedRefs(debit: Pick<CheckDebit, 'paymentRequestRefNo' | 'description'>): string[] {
  const reference = text(debit.paymentRequestRefNo);
  const words = text(debit.description)
    .split(/[\s,;()|]+/)
    .map((word) => word.replace(/^[.:]+|[.:]+$/g, ''))
    .filter((word) => word.length >= 5 && /\d/.test(word));
  return [...new Set([reference, ...reference.split(/[,;]+/), ...words].map(refKey).filter(Boolean))];
}

/** The net a requisition's own GST and deductions come to: a verified net that differs from the request for a reason. */
function isExplainedNet(req: CheckRequisition): boolean {
  if (!req.verifiedAt) return false;
  const base = req.gstInclusive && money(req.taxableValue) > 0 ? money(req.taxableValue) : money(req.grossAmount);
  const gst = req.reverseCharge ? 0 : money(req.igstAmount) + money(req.cgstAmount) + money(req.sgstAmount);
  const deductions = money(req.tdsAmount) + money(req.retentionAmount) + money(req.otherDeduction);
  // Bills round to the rupee.
  return Math.abs(base + gst - deductions - money(req.netAmount)) <= 1;
}

const nameKey = (value: unknown) => text(value).replace(/\s+/g, ' ').toLowerCase();

/* ── the check ────────────────────────────────────────────────────────────── */

export interface CheckInput {
  requests: readonly CheckRequest[];
  requisitions: readonly CheckRequisition[];
  debits: readonly CheckDebit[];
  /** `YYYY-MM-DD`, inclusive; '' leaves that end open. */
  from: string;
  to: string;
  names: { department(id: string): string | undefined; project(id: string): string | undefined };
}

/**
 * Every disagreement dated in the period, worst check first and newest first within it. One whose
 * record has no date is always included: leaving it out would hide it from every period.
 */
export function checkPayments({ requests, requisitions, debits, from, to, names }: CheckInput): CheckResult {
  const findings: Finding[] = [];
  const inPeriod = (day: string) => !day || ((!from || day >= from) && (!to || day <= to));
  const add = (finding: Finding) => {
    if (inPeriod(finding.date)) findings.push(finding);
  };
  const about = (req: CheckRequisition) => ({
    requestNo: text(req.depNo),
    receptionNo: text(req.receptionNo),
    partyName: text(req.partyName),
    departmentId: text(req.departmentId),
    requisitionId: req.id,
  });

  // Money out to a party: not a transfer between our accounts, nor a charge the bank took itself.
  const payments = debits.filter((debit) => debit.type === 'Debit' && !debit.isContra && debit.entryKind !== 'bankCharge');
  const byId = new Map(requisitions.map((req) => [req.id, req]));
  const byNumber = new Map<string, CheckRequisition[]>();
  for (const req of requisitions) {
    for (const key of new Set([refKey(req.receptionNo), refKey(req.depNo)])) {
      if (key) byNumber.set(key, [...(byNumber.get(key) ?? []), req]);
    }
  }

  /* direct: payments that name a requisition without settling it */
  const settledDirectly = new Map<string, { amounts: number[]; shared: boolean }>();
  for (const debit of payments) {
    if (debit.requisitionId) continue;
    const named = new Map<string, CheckRequisition>();
    for (const ref of namedRefs(debit)) {
      const matches = byNumber.get(ref) ?? [];
      const match =
        matches.find((req) => isLive(req) && byHandAmount(req) > 0) ??
        matches.find((req) => isLive(req) && isPaymentLocked(req)) ??
        matches.find(isLive) ??
        matches[0];
      if (match) named.set(match.id, match);
    }
    for (const req of named.values()) {
      if (byHandAmount(req) > 0) {
        // Marked paid by hand, and here is the payment: the two sides meet. Amounts are compared below.
        const settled = settledDirectly.get(req.id) ?? { amounts: [], shared: false };
        settled.amounts.push(money(debit.amount));
        settled.shared = settled.shared || named.size > 1;
        settledDirectly.set(req.id, settled);
        continue;
      }
      const progress = requisitionProgress(req);
      const problem = !isLive(req)
        ? 'The requisition it names is cancelled'
        : progress.stage === 'paid'
          ? `Also paid by voucher ${vouchersOf(req)}`.trim()
          : progress.stage === 'part-paid'
            ? 'The requisition is part paid by voucher'
            : `The requisition still reads “${progress.label}”`;
      add({
        id: `direct:${debit.id}:${req.id}`,
        check: 'direct',
        date: dayOf(debit.date),
        ...about(req),
        voucherNo: text(debit.voucherNo),
        partyName: text(debit.partyName) || text(req.partyName),
        problem,
        left: progress.balance,
        right: money(debit.amount),
        ...(debit.bankPaymentId ? { bankPaymentId: debit.bankPaymentId } : {}),
      });
    }
  }

  /* voucher: each requisition's payments against the Debits that settle it, voucher by voucher */
  const settling = new Map<string, CheckDebit[]>();
  for (const debit of payments) {
    if (debit.requisitionId) settling.set(debit.requisitionId, [...(settling.get(debit.requisitionId) ?? []), debit]);
  }
  for (const [requisitionId, entries] of settling) {
    if (byId.has(requisitionId)) continue;
    for (const debit of entries) {
      add({
        id: `voucher:gone:${debit.id}`,
        check: 'voucher',
        date: dayOf(debit.date),
        requestNo: '',
        receptionNo: text(debit.paymentRequestRefNo),
        voucherNo: text(debit.voucherNo),
        partyName: text(debit.partyName),
        departmentId: text(debit.departmentId),
        problem: 'The requisition it paid no longer exists',
        left: null,
        right: money(debit.amount),
        ...(debit.bankPaymentId ? { bankPaymentId: debit.bankPaymentId } : {}),
      });
    }
  }
  for (const req of requisitions) {
    type Side = { recorded: number; bank: number; voucherNo: string; day: string; bankPaymentId: string };
    const vouchers = new Map<string, Side>();
    const side = (key: string): Side => {
      const found = vouchers.get(key) ?? { recorded: 0, bank: 0, voucherNo: '', day: '', bankPaymentId: '' };
      vouchers.set(key, found);
      return found;
    };
    for (const payment of req.payments ?? []) {
      const entry = side(text(payment?.bankPaymentId) || `payment:${text(payment?.lineId)}`);
      entry.recorded = round2(entry.recorded + (Number(payment?.amount) || 0));
      entry.voucherNo = entry.voucherNo || text(payment?.voucherNo);
      entry.day = entry.day || dayOf(payment?.instrumentDate);
      entry.bankPaymentId = text(payment?.bankPaymentId);
    }
    for (const debit of settling.get(req.id) ?? []) {
      const entry = side(text(debit.bankPaymentId) || `debit:${debit.id}`);
      entry.bank = round2(entry.bank + (Number(debit.amount) || 0));
      entry.voucherNo = entry.voucherNo || text(debit.voucherNo);
      entry.day = dayOf(debit.date) || entry.day;
      entry.bankPaymentId = text(debit.bankPaymentId);
    }
    for (const [key, entry] of vouchers) {
      const agree = same(entry.recorded, entry.bank);
      if (agree && isLive(req)) continue;
      add({
        id: `voucher:${req.id}:${key}`,
        check: 'voucher',
        date: entry.day || paidDay(req),
        ...about(req),
        voucherNo: entry.voucherNo,
        problem: agree
          ? 'Paid, but the requisition is cancelled'
          : !entry.bank
            ? 'No entry in Bank Balance'
            : !entry.recorded
              ? 'Not recorded on the requisition'
              : 'The amounts differ',
        left: entry.recorded || null,
        right: entry.bank || null,
        ...(entry.bankPaymentId ? { bankPaymentId: entry.bankPaymentId } : {}),
      });
    }

    /* by-hand and total: what the requisition says of itself */
    if (!isLive(req)) continue;
    const byHand = byHandAmount(req);
    if (byHand > 0) {
      const direct = settledDirectly.get(req.id);
      const paid = direct ? sum(direct.amounts) : 0;
      // One payment covering several requisitions says nothing about the amount of each.
      if (direct && (direct.shared || Math.abs(paid - byHand) <= 1)) continue;
      add({
        id: `by-hand:${req.id}`,
        check: 'by-hand',
        date: paidDay(req),
        ...about(req),
        voucherNo: vouchersOf(req),
        problem: direct ? 'Bank Balance shows a different amount' : req.manualPaid ? 'Marked paid by hand' : 'Imported or set as paid',
        left: byHand,
        right: direct ? paid : null,
      });
      continue;
    }
    const listed = paymentsOf(req);
    const total = money(req.paidAmount);
    if (req.status !== 'Paid' && !listed && !total) continue;
    const net = money(req.netAmount);
    const label = requisitionProgress(req).label;
    const problem = !same(total, listed)
      ? 'The paid total is not the sum of its payments'
      : listed > net + 0.015
        ? `Paid ${inr(listed - net)} more than its net payable`
        : req.status === 'Paid' && !same(listed, net)
          ? `Reads “Paid” with ${inr(net - listed)} still due`
          : req.status !== 'Paid' && same(listed, net)
            ? `Fully paid, but reads “${label}”`
            : req.status !== 'Paid' && req.status !== 'Partially Paid'
              ? `Part paid, but reads “${label}”`
              : '';
    if (problem) {
      add({ id: `total:${req.id}`, check: 'total', date: paidDay(req), ...about(req), voucherNo: vouchersOf(req), problem, left: total, right: listed });
    }
  }

  /* twice: every live requisition of a request after the one that counts */
  for (const [, [first, ...others]] of duplicateRequisitions([...requisitions])) {
    for (const req of others) {
      const progress = requisitionProgress(req);
      add({
        id: `twice:${req.id}`,
        check: 'twice',
        date: requisitionDay(req),
        ...about(req),
        voucherNo: vouchersOf(req),
        problem: `Also received as ${text(first.receptionNo) || 'another requisition'} (${requisitionProgress(first).label})`,
        left: progress.net,
        right: progress.paid,
      });
    }
  }

  /* not-on-sheet and differs: the requests' side */
  const liveByRequest = requisitionsByRequestNo(requisitions.filter(isLive));
  const liveReceptions = new Set(requisitions.filter(isLive).map((req) => refKey(req.receptionNo)).filter(Boolean));
  const cancelledReceptions = new Set(requisitions.filter((req) => !isLive(req)).map((req) => refKey(req.receptionNo)).filter(Boolean));
  const sameNumber = new Map<string, number>();
  for (const request of requests) sameNumber.set(text(request.requestNo), (sameNumber.get(text(request.requestNo)) ?? 0) + 1);

  for (const request of requests) {
    const requestNo = text(request.requestNo);
    const receptionNo = text(request.receptionNo);
    const requisition = liveByRequest.get(requestNo);
    if (receptionNo && !requisition && !liveReceptions.has(refKey(receptionNo))) {
      add({
        id: `not-on-sheet:${request.id}`,
        check: 'not-on-sheet',
        date: dayOf(request.receptionDate) || dayOf(request.createdAt),
        requestNo,
        receptionNo,
        voucherNo: '',
        partyName: text(request.partyName),
        departmentId: text(request.departmentId),
        problem: cancelledReceptions.has(refKey(receptionNo)) ? 'Its requisition was cancelled' : 'No requisition carries its number',
        left: money(request.amount),
        right: null,
      });
      continue;
    }
    if (!requisition || !requestNo) continue;
    // Two requests with one number: compare only the one this requisition was received from.
    if ((sameNumber.get(requestNo) ?? 0) > 1 && refKey(receptionNo) !== refKey(requisition.receptionNo)) continue;

    const asked = receivedFigures(request);
    const differ = (field: string, problem: string, left: number | string, right: number | string) =>
      add({
        id: `differs:${request.id}:${field}`,
        check: 'differs',
        date: requisitionDay(requisition),
        ...about(requisition),
        requestNo,
        voucherNo: '',
        problem,
        left,
        right,
      });
    const nameOf = (find: (id: string) => string | undefined, id: string) => find(id) || 'Not in the list';
    // A side left blank was never recorded, which is not a disagreement.
    if (nameKey(asked.partyName) && nameKey(requisition.partyName) && nameKey(asked.partyName) !== nameKey(requisition.partyName)) {
      differ('party', 'Party', asked.partyName, text(requisition.partyName));
    }
    if (asked.departmentId && text(requisition.departmentId) && asked.departmentId !== text(requisition.departmentId)) {
      differ('department', 'Department', nameOf(names.department, asked.departmentId), nameOf(names.department, text(requisition.departmentId)));
    }
    if (asked.projectId && text(requisition.projectId) && asked.projectId !== text(requisition.projectId)) {
      differ('project', 'Project', nameOf(names.project, asked.projectId), nameOf(names.project, text(requisition.projectId)));
    }
    if (!same(asked.grossAmount, money(requisition.grossAmount))) {
      differ('gross', 'Gross amount', asked.grossAmount, money(requisition.grossAmount));
    }
    if (!same(asked.netAmount, money(requisition.netAmount)) && !isExplainedNet(requisition)) {
      differ('net', 'Net payable', asked.netAmount, money(requisition.netAmount));
    }
  }

  const rank = new Map(PAYMENT_CHECKS.map((check, index) => [check.key, index]));
  findings.sort(
    (a, b) =>
      (rank.get(a.check) ?? 0) - (rank.get(b.check) ?? 0) ||
      b.date.localeCompare(a.date) ||
      a.receptionNo.localeCompare(b.receptionNo, 'en', { numeric: true }),
  );
  return {
    findings,
    checked: {
      payments: payments.filter((debit) => inPeriod(dayOf(debit.date))).length,
      requisitions: requisitions.filter((req) => inPeriod(requisitionDay(req))).length,
      requests: requests.filter((request) => inPeriod(dayOf(request.createdAt))).length,
    },
  };
}

const inr = (value: number) => `₹${round2(value).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/* ── the workbook ─────────────────────────────────────────────────────────── */

export interface CheckSheet {
  name: string;
  columns: Array<{ header: string; key: string; width: number; numFmt?: string }>;
  rows: Array<Record<string, unknown>>;
}

/** A Summary of every check, then one sheet per check with findings. Amounts are numbers and dates are dates. */
export function checkSheets(findings: readonly Finding[], departmentName: (id: string) => string): CheckSheet[] {
  const summary: CheckSheet = {
    name: 'Summary',
    columns: [
      { header: 'Check', key: 'check', width: 34 },
      { header: 'Found', key: 'found', width: 10 },
      { header: 'What to do', key: 'action', width: 90 },
    ],
    rows: PAYMENT_CHECKS.map((check) => ({
      check: check.title,
      found: findings.filter((finding) => finding.check === check.key).length,
      action: check.action,
    })),
  };
  const sheets = PAYMENT_CHECKS.flatMap((check): CheckSheet[] => {
    const own = findings.filter((finding) => finding.check === check.key);
    if (!own.length) return [];
    const amounts = own.some((finding) => typeof finding.left === 'number' || typeof finding.right === 'number');
    const sides = [
      { header: check.left, key: 'left' },
      { header: check.right, key: 'right' },
    ].filter((entry) => entry.header);
    return [
      {
        name: check.title.slice(0, 31),
        columns: [
          { header: 'Date', key: 'date', width: 13, numFmt: 'dd-mmm-yyyy' },
          { header: 'Reception No.', key: 'receptionNo', width: 24 },
          { header: 'Request No.', key: 'requestNo', width: 26 },
          { header: 'Voucher No.', key: 'voucherNo', width: 20 },
          { header: 'Party', key: 'partyName', width: 32 },
          { header: 'Department', key: 'department', width: 22 },
          { header: 'Problem', key: 'problem', width: 44 },
          ...sides.map((entry) => ({ ...entry, width: 20, ...(amounts ? { numFmt: '#,##0.00' } : {}) })),
        ],
        rows: own.map((finding) => ({
          date: finding.date ? new Date(`${finding.date}T00:00:00Z`) : '',
          receptionNo: finding.receptionNo,
          requestNo: finding.requestNo,
          voucherNo: finding.voucherNo,
          partyName: finding.partyName,
          department: finding.departmentId ? departmentName(finding.departmentId) : '',
          problem: finding.problem,
          left: finding.left ?? '',
          ...(check.right ? { right: finding.right ?? '' } : {}),
        })),
      },
    ];
  });
  return [summary, ...sheets];
}
