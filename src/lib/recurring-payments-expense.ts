import type {
  PaymentExpenseLink,
  PaymentExpenseVoucher,
  PaymentObligation,
  PaymentStatus,
  RecurringExpenseSettings,
  RecurringPaymentMaster,
  RecurringWorkflowStep,
} from './recurring-payments';
// Explicit extensions, as the modules beside this one use: tested directly under Node.
import { isOpenObligation, obligationAmountOf } from './recurring-payments-obligation.ts';
import { requisitionProgress, type ProgressRequisition } from './requisition-progress.ts';
import { buildExpenseStatutory, checkGstin, EMPTY_STATUTORY, GST_RATES, normaliseTaxId, suggestGstType, type ExpenseStatutory } from './statutory.ts';

/**
 * How a recurring bill is paid: through Expenses, never here.
 *
 *   bill collected → verified → approved          (this module's own steps)
 *     → expense request, raised by the server      Expenses
 *       → received, checked, sent for payment       Daily Requisition
 *         → paid by voucher                          Bank Balance
 *   → the result comes back onto the payment by itself
 *
 * Pure: what may be sent, what the request says, and what the other modules' records mean for the
 * payment. `recurring-payments-expense-server.ts` does the reading and writing.
 */

const round2 = (value: number) => Math.round((Number(value) || 0) * 100) / 100;
const text = (value: unknown) => String(value ?? '').trim();

/* ── the workflow ───────────────────────────────────────────────────────────────────────────── */

/** Actions that paid, closed or raised a request by hand. The other modules do this now. */
const PAYMENT_ACTIONS = ['Record Payment', 'Payment Failed', 'Create Expense Request', 'Close'];
const BILL_ACTIONS = ['Submit Bill', 'Verify', 'Approve'];

/** A step that only paid or closed: "Payment Processing", "Receipt & Closure". */
export function isPaymentStep(step: Pick<RecurringWorkflowStep, 'actions'>): boolean {
  const actions = step.actions || [];
  return actions.some((action) => PAYMENT_ACTIONS.includes(action)) && !actions.some((action) => BILL_ACTIONS.includes(action));
}

/**
 * The steps a bill still goes through here. Workflows saved before payments moved to Expenses hold
 * payment steps as well; read through this, they simply end at the last step about the bill. Every
 * reader of the saved workflow goes through here, so none of them can offer a step the others skip.
 */
export function billSteps(steps: readonly RecurringWorkflowStep[]): RecurringWorkflowStep[] {
  return steps
    .filter((step) => !isPaymentStep(step))
    .map((step) => {
      const actions = (step.actions || []).filter((action) => !PAYMENT_ACTIONS.includes(action));
      return actions.length === (step.actions || []).length ? step : { ...step, actions };
    });
}

/* ── where a payment stands ─────────────────────────────────────────────────────────────────── */

type LinkedPayment = Pick<PaymentObligation, 'status' | 'deleted' | 'currentStepId' | 'workflowStatus' | 'expense' | 'billAmount' | 'expectedAmount' | 'settledAmount' | 'paidAmount'>;

/** A live request is out: nothing about the payment may be changed or cancelled from here. */
export const isWithExpenses = (payment: Pick<PaymentObligation, 'expense'>) => payment.expense?.state === 'sent';

/**
 * Whether a payment may be sent to Expenses now: its own steps are done and no live request carries it.
 *
 * Also true of a payment left at a step that no longer exists because it paid or closed by hand. Those
 * are only ever sent by a person — somebody may already have raised them in Expenses — which
 * `isAutoSendable` keeps apart.
 */
export function canSendToExpenses(payment: LinkedPayment, steps: readonly RecurringWorkflowStep[]): boolean {
  if (payment.deleted || !isOpenObligation(payment) || isWithExpenses(payment)) return false;
  if (payment.status === 'Draft') return false;
  if (payment.currentStepId) {
    const known = billSteps(steps).some((step) => step.id === payment.currentStepId);
    return !known;
  }
  return payment.workflowStatus === 'Completed' && ['Approved', 'Payment Processing', 'Partially Paid', 'Payment Failed'].includes(payment.status);
}

/**
 * Finished its last step under this arrangement, so automation may raise the request unasked. True as
 * well of one cancelled in Daily Requisition, corrected here and approved again.
 */
export const isAutoSendable = (payment: LinkedPayment) =>
  !payment.deleted && payment.status === 'Approved' && payment.workflowStatus === 'Completed' && !payment.currentStepId && !isWithExpenses(payment) && !payment.expense?.waitsForPerson;

export type ExpensePlace = 'bill' | 'to-send' | 'expenses' | 'requisition' | 'awaiting-payment' | 'part-paid' | 'cancelled' | 'paid' | 'closed';

/** One word for where a payment is, for filters, counts and the progress line. */
export function expensePlaceOf(payment: LinkedPayment, steps: readonly RecurringWorkflowStep[]): ExpensePlace {
  if (['Paid', 'Closed', 'Paid Receipt Pending'].includes(payment.status)) return 'paid';
  if (!isOpenObligation(payment)) return 'closed';
  // Reopened after its request was cancelled: it is a bill being corrected again.
  if (payment.currentStepId && billSteps(steps).some((step) => step.id === payment.currentStepId)) return 'bill';
  if (payment.expense?.state === 'cancelled') return payment.status === 'Approved' ? 'to-send' : 'cancelled';
  if (isWithExpenses(payment)) {
    const stage = payment.expense?.stage;
    if (!stage || stage === 'not-received') return 'expenses';
    if (stage === 'awaiting-payment') return 'awaiting-payment';
    return stage === 'part-paid' ? 'part-paid' : 'requisition';
  }
  return canSendToExpenses(payment, steps) ? 'to-send' : 'bill';
}

/* ── what the request says ──────────────────────────────────────────────────────────────────── */

export interface ExpenseDetails {
  departmentId: string;
  headOfAccount: string;
  subHeadOfAccount: string;
  projectId: string;
  partyName: string;
  description: string;
  /** What is still to be paid on the bill. */
  amount: number;
}

type DetailPayment = Pick<PaymentObligation, 'title' | 'description' | 'category' | 'vendorName' | 'projectId' | 'departmentId' | 'billNumber' | 'billingPeriodStart' | 'billingPeriodEnd' | 'billAmount' | 'expectedAmount' | 'settledAmount' | 'paidAmount' | 'expense'>;

const NEEDED: Array<[keyof ExpenseDetails, string]> = [
  ['departmentId', 'department'], ['projectId', 'project'], ['headOfAccount', 'head of account'], ['subHeadOfAccount', 'sub-head of account'], ['partyName', 'vendor'], ['amount', 'amount'],
];

/**
 * The request a payment would raise, and what is still missing from it.
 *
 * Each value is the first one named by: what the person sending it typed, the last request of this
 * payment, its master, its category, the settings.
 */
export function expenseDetailsOf(
  payment: DetailPayment,
  master: Partial<Pick<RecurringPaymentMaster, 'expenseDepartmentId' | 'departmentId' | 'headOfAccount' | 'subHeadOfAccount' | 'projectId'>> | null | undefined,
  settings: RecurringExpenseSettings,
  typed: Partial<ExpenseDetails> = {},
): { details: ExpenseDetails; missing: string[] } {
  const category = settings.categoryHeads.find((entry) => text(entry.category).toLowerCase() === text(payment.category).toLowerCase());
  const first = (...values: unknown[]) => values.map(text).find(Boolean) ?? '';
  // A head and its sub-head belong together: taking them from different places could pair a sub-head
  // with a head it is not under.
  const heads = [typed, payment.expense, master, category, settings].find((source) => text(source?.headOfAccount));
  const bill = obligationAmountOf(payment);
  const details: ExpenseDetails = {
    departmentId: first(typed.departmentId, payment.expense?.departmentId, master?.expenseDepartmentId, payment.departmentId, master?.departmentId, settings.departmentId),
    headOfAccount: text(heads?.headOfAccount),
    subHeadOfAccount: text(heads?.subHeadOfAccount),
    projectId: first(typed.projectId, payment.projectId, master?.projectId),
    partyName: first(typed.partyName, payment.vendorName),
    description: first(typed.description, [payment.title, payment.billNumber && `bill ${payment.billNumber}`].filter(Boolean).join(', ')),
    amount: round2(typed.amount ?? Math.max(0, bill - Number(payment.settledAmount || payment.paidAmount || 0))),
  };
  const missing = NEEDED.filter(([key]) => (key === 'amount' ? !(details.amount > 0) : !details[key])).map(([, label]) => label);
  return { details, missing };
}

/**
 * The GST rate a bill's own figures show, or null when they show none of the standard rates. Never
 * guessed: a bill with a surcharge outside GST (electricity duty, say) goes as one amount, and Daily
 * Requisition's GST & TDS check splits it.
 */
export function gstRateOf(bill: number, tax: number): number | null {
  if (!(tax > 0) || !(bill > tax)) return null;
  const taxable = bill - tax;
  return GST_RATES.find((rate) => rate > 0 && Math.abs(round2((taxable * rate) / 100) - tax) <= 1) ?? null;
}

/**
 * The `expenseRequests` fields for a payment, as Expenses' own form writes them: `amount` is the
 * taxable value, with GST in the `statutory` block; TDS is left to Daily Requisition's check.
 */
export function expenseRequestFields(
  payment: Pick<PaymentObligation, 'id' | 'title' | 'billNumber' | 'billDate' | 'billReceivedDate' | 'taxAmount' | 'billAmount' | 'expectedAmount' | 'cycleKey'>,
  details: ExpenseDetails,
  vendor: { gstin?: string; pan?: string } | null | undefined,
): { amount: number; statutory?: ExpenseStatutory } & Omit<ExpenseDetails, 'amount'> & { remarks: string; source: { module: string; recordId: string; title: string } } {
  const gstNo = checkGstin(vendor?.gstin).valid ? normaliseTaxId(vendor?.gstin) : '';
  // Only a whole bill is split: part of one carries an unknown share of its GST.
  const isWhole = Math.abs(details.amount - obligationAmountOf(payment)) <= 0.01;
  const tax = round2(Number(payment.taxAmount) || 0);
  const rate = isWhole ? gstRateOf(details.amount, tax) : null;
  const taxable = rate === null ? details.amount : round2(details.amount - tax);
  const statutory = buildExpenseStatutory(taxable, {
    ...EMPTY_STATUTORY,
    invoiceNo: text(payment.billNumber),
    invoiceDate: text(payment.billDate),
    gstNo,
    panNo: normaliseTaxId(vendor?.pan),
    ...(rate === null ? {} : { gstType: suggestGstType(checkGstin(gstNo).stateCode), gstRate: rate }),
  });
  const { amount: _whole, ...rest } = details;
  return {
    ...rest,
    // Saved in capitals, as the Expenses form saves them, so one party is not two in its registers.
    partyName: details.partyName.toUpperCase(),
    description: details.description.toUpperCase(),
    amount: taxable,
    remarks: `RECURRING PAYMENTS: ${payment.title}`.toUpperCase(),
    ...(text(payment.billNumber) || rate !== null ? { statutory } : {}),
    source: { module: 'Recurring Payments', recordId: payment.id, title: payment.title },
  };
}

/* ── what comes back ────────────────────────────────────────────────────────────────────────── */

export interface LinkedRequisition extends ProgressRequisition {
  id: string;
  igstAmount?: number;
  cgstAmount?: number;
  sgstAmount?: number;
  tdsAmount?: number;
  retentionAmount?: number;
  otherDeduction?: number;
  /** `YYYY-MM-DD` it was marked paid by hand. */
  paidOn?: string;
}

/** A payment as this module's `transactions` keep it, so its reports read bank vouchers like any other. */
export interface SettlementTransaction {
  id: string;
  paymentDate: string;
  amount: number;
  mode: string;
  bankAccount: string;
  transactionReference: string;
  chequeNumber: string;
  tdsAmount: number;
  gstAmount: number;
  deductionAmount: number;
  remarks: string;
  receiptUrl: string;
}

export interface Settlement {
  /** Fields to write on the payment. */
  patch: {
    status: PaymentStatus;
    stage: string;
    paidAmount: number;
    settledAmount: number;
    outstandingAmount: number;
    paymentDate: string;
    transactionReference: string;
    tdsAmount?: number;
    deductionAmount?: number;
  };
  link: PaymentExpenseLink;
  transactions: SettlementTransaction[];
  /** Nothing differs from what the payment already says. */
  unchanged: boolean;
  /** What to tell people about, when it has just happened. */
  event: 'paid' | 'part-paid' | 'cancelled' | 'reversed' | null;
}

const settledFields = (link: PaymentExpenseLink) =>
  JSON.stringify([
    link.state, link.stage, link.label, link.receptionNo, link.net, link.paid, link.balance, link.problem ?? '', link.manualPaid ?? false, link.difference ?? 0,
    (link.vouchers ?? []).map((voucher) => [voucher.id, voucher.amount, voucher.reference, voucher.date, voucher.mode]),
  ]);

/**
 * What the request and its requisition mean for the payment. The requisition is the truth: called
 * again with the same records it changes nothing, and with a voucher reversed it takes the payment
 * back to unpaid.
 */
export function settlementOf(input: {
  payment: Pick<PaymentObligation, 'status' | 'billAmount' | 'expectedAmount' | 'expense' | 'paidAmount' | 'settledAmount'>;
  /** Null when the request is no longer in Expenses. */
  request: { id: string; requestNo?: string } | null;
  requisition: LinkedRequisition | null;
  /** By `bankPaymentId|lineId`: what the voucher adds to the reference kept on the requisition. */
  voucherLines?: ReadonlyMap<string, { utr?: string; copyUrl?: string }>;
  /** Bank account names by id. */
  accounts?: ReadonlyMap<string, string>;
  /** ISO time of this look. */
  now: string;
  /** `YYYY-MM-DD` in the company's own time zone. */
  today: string;
}): Settlement {
  const { payment, request, requisition, voucherLines, accounts, now, today } = input;
  const before = payment.expense ?? { state: 'sent' as const, open: true };
  const bill = obligationAmountOf(payment);
  const priorPaid = round2(before.priorPaid ?? 0);
  const priorSettled = round2(before.priorSettled ?? 0);
  const progress = requisitionProgress(requisition ?? undefined);
  const isGone = !request && !requisition;
  const isCancelled = isGone || progress.stage === 'cancelled';
  const paidNow = isCancelled ? 0 : progress.paid;
  const isPaid = !isCancelled && progress.stage === 'paid';

  const gst = round2(Number(requisition?.igstAmount || 0) + Number(requisition?.cgstAmount || 0) + Number(requisition?.sgstAmount || 0));
  const tds = round2(Number(requisition?.tdsAmount) || 0);
  const deductions = round2(Number(requisition?.retentionAmount || 0) + Number(requisition?.otherDeduction || 0));

  const refs = isCancelled ? [] : requisition?.payments ?? [];
  const transactions: SettlementTransaction[] = refs.map((ref) => {
    const line = voucherLines?.get(`${ref.bankPaymentId}|${ref.lineId}`);
    const isCheque = /cheque/i.test(ref.mode);
    return {
      id: `bb_${ref.bankPaymentId}_${ref.lineId}`.replace(/[^a-zA-Z0-9_-]/g, '_'),
      paymentDate: text(ref.instrumentDate).slice(0, 10),
      amount: round2(ref.amount),
      mode: ref.mode,
      bankAccount: accounts?.get(ref.accountId) ?? '',
      transactionReference: text(line?.utr) || text(ref.instrumentNo),
      chequeNumber: isCheque ? text(ref.instrumentNo) : '',
      tdsAmount: 0, gstAmount: 0, deductionAmount: 0,
      remarks: `Voucher ${ref.voucherNo}`,
      receiptUrl: text(line?.copyUrl),
    };
  });
  // Marked paid by hand, or imported as paid: money no voucher accounts for.
  const unvouchered = round2(paidNow - transactions.reduce((sum, item) => sum + item.amount, 0));
  if (requisition && unvouchered > 0.01) {
    transactions.push({
      id: `dr_${requisition.id}`.replace(/[^a-zA-Z0-9_-]/g, '_'),
      paymentDate: text(requisition.paidOn).slice(0, 10) || today,
      amount: unvouchered, mode: 'Other', bankAccount: '', transactionReference: '', chequeNumber: '', tdsAmount: 0, gstAmount: 0, deductionAmount: 0,
      remarks: 'Marked paid in Daily Requisition', receiptUrl: '',
    });
  }
  // Tax belongs to the bill, not to an instalment: it is kept on the first payment, once.
  if (transactions.length) Object.assign(transactions[0], { tdsAmount: tds, gstAmount: gst, deductionAmount: deductions });

  const paid = round2(priorPaid + paidNow);
  const settled = isPaid ? bill : paidNow > 0 ? round2(Math.min(bill, Math.max(priorSettled + paidNow, bill - progress.balance))) : priorSettled;
  const status: PaymentStatus = isCancelled ? 'Payment Failed' : isPaid ? 'Paid' : paid > 0.004 ? 'Partially Paid' : 'Payment Processing';
  const last = [...transactions].sort((a, b) => a.paymentDate.localeCompare(b.paymentDate)).at(-1);
  const difference = isPaid ? round2(bill - priorSettled - (paidNow + tds + deductions)) : 0;

  const label = isGone ? 'Request not found' : isCancelled ? 'Cancelled in Daily Requisition' : progress.stage === 'not-received' ? 'With Expenses' : progress.label;
  const vouchers: PaymentExpenseVoucher[] = refs.map((ref, index) => ({
    id: transactions[index].id, bankPaymentId: ref.bankPaymentId, voucherNo: ref.voucherNo, amount: transactions[index].amount, mode: ref.mode, reference: transactions[index].transactionReference, date: transactions[index].paymentDate,
  }));
  const { problem: _problem, difference: _difference, paidOn: _paidOn, manualPaid: _manualPaid, ...kept } = before;
  const link: PaymentExpenseLink = {
    ...kept,
    state: isCancelled ? 'cancelled' : 'sent',
    open: !isPaid,
    stage: progress.stage,
    label,
    stageSince: before.stage === progress.stage && before.label === label && before.stageSince ? before.stageSince : now,
    receptionNo: text(requisition?.receptionNo),
    requisitionId: requisition?.id ?? '',
    net: progress.net, paid: paidNow, balance: isCancelled ? 0 : progress.balance,
    vouchers,
    syncedAt: now,
    ...(isPaid ? { paidOn: last?.paymentDate || today } : {}),
    ...(isPaid && !vouchers.length ? { manualPaid: true } : {}),
    ...(Math.abs(difference) > 1 ? { difference } : {}),
    ...(isGone
      ? { problem: `Request ${before.requestNo ?? ''} is no longer in Expenses.`.replace('  ', ' ') }
      : isCancelled
        ? { problem: 'Daily Requisition cancelled or rejected it.' }
        : {}),
  };
  const hadPaid = Number(before.paid) || 0;
  const unchanged = payment.status === status && settledFields(before as PaymentExpenseLink) === settledFields(link);
  return {
    patch: {
      status,
      stage: isPaid ? 'Paid' : label,
      paidAmount: paid,
      settledAmount: settled,
      outstandingAmount: round2(Math.max(0, bill - settled)),
      paymentDate: last?.paymentDate ?? '',
      transactionReference: last?.transactionReference ?? '',
      ...(paidNow > 0 ? { tdsAmount: tds, deductionAmount: deductions } : {}),
    },
    link,
    transactions,
    unchanged,
    event: unchanged ? null
      : isCancelled && before.state !== 'cancelled' ? 'cancelled'
        : paidNow < hadPaid - 0.01 ? 'reversed'
          : isPaid && payment.status !== 'Paid' ? 'paid'
            : paidNow > hadPaid + 0.01 ? 'part-paid'
              : null,
  };
}
