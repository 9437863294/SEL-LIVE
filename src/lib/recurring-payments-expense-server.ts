import 'server-only';

import { FieldValue, type DocumentData, type Firestore } from 'firebase-admin/firestore';
import { ACTIVITY_MODULES } from './activity-modules';
import { logServerActivity, SYSTEM_LOG_ACTOR } from '@/lib/activity-logger-server';
import { nextFreeRequestNo } from './expense-request-number';
import { findDuplicateBills, type BilledRequest } from './expenses-duplicate-bill';
import { EXPENSES_SETTINGS_PATH, resolveExpensesSettings } from './expenses-settings';
import { dispatchNotificationServer } from '@/lib/notifications-server';
import { heldStep, placeSteps, type FlowStepLike } from './daily-requisition-flow';
import type {
  PaymentExpenseLink,
  PaymentObligation,
  RecurringExpenseSettings,
  RecurringPaymentMaster,
  RecurringWorkflowStep,
} from './recurring-payments';
import {
  billSteps,
  canSendToExpenses,
  expenseDetailsOf,
  expenseRequestFields,
  isAutoSendable,
  settlementOf,
  type ExpenseDetails,
  type LinkedRequisition,
} from './recurring-payments-expense';
import { isOpenObligation } from './recurring-payments-obligation';
import { DEFAULT_RECURRING_WORKFLOW } from './recurring-payments-workflow';
import { requisitionsByRequestNo } from './requisition-progress';

/**
 * Pays recurring bills through Expenses: raises the request, links one raised by hand, and copies
 * back what Daily Requisition and Bank Balance did with it.
 *
 * Runs with the Admin SDK because the two ends belong to different people: whoever approves a bill
 * may hold no right in Expenses, and whoever pays it may hold none here. The caller decides who may
 * ask; this decides what is true. Everything is safe to repeat — a request is raised once per
 * payment whatever is pressed twice, and a sync with nothing new writes nothing.
 */

const PAYMENTS = 'paymentObligations';
const DEFAULT_EXPENSE: RecurringExpenseSettings = { autoSend: true, departmentId: '', headOfAccount: '', subHeadOfAccount: '', categoryHeads: [] };
/** Firestore's limit on the values of an `in` filter. */
const IN_LIMIT = 30;
/** A voucher can be cancelled or bounce after the bill is paid; paid ones are looked at again this long. */
const PAID_RECHECK_DAYS = 100;

export interface ExpenseActor {
  id: string;
  name: string;
  email?: string | null;
}

export const AUTOMATION_ACTOR: ExpenseActor = { id: 'system', name: 'Automation' };

export type SendOutcome =
  | { ok: true; paymentId: string; requestNo: string; already?: boolean }
  | { ok: false; paymentId: string; title: string; reason: string; missing?: string[]; duplicateOf?: string; /** Automatic sending is off: nothing is wrong. */ waiting?: boolean };

const text = (value: unknown) => String(value ?? '').trim();
const safeId = (value: string) => value.replace(/[^a-zA-Z0-9_-]/g, '_');
const rupees = (value: number) => `₹${(Number(value) || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const chunksOf = <T,>(items: T[], size: number) => Array.from({ length: Math.ceil(items.length / size) }, (_, at) => items.slice(at * size, (at + 1) * size));
const clean = <T extends object>(value: T): T => Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined)) as T;

/** `YYYY-MM-DD` as India sees it, from text, a Date or a Timestamp. The server's own day is UTC. */
function dayOf(value: unknown): string {
  if (!value) return '';
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const date = value instanceof Date ? value : typeof (value as { toDate?: unknown }).toDate === 'function' ? (value as { toDate: () => Date }).toDate() : new Date(String(value));
  return Number.isNaN(date.getTime()) ? '' : new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(date);
}

async function loadSteps(db: Firestore): Promise<RecurringWorkflowStep[]> {
  const snapshot = await db.collection('workflows').doc('recurring-payments-workflow').get();
  const steps = billSteps((snapshot.data()?.steps as RecurringWorkflowStep[] | undefined) ?? []);
  // With nothing saved the default steps apply, as on every screen: read as "no steps", a bill still
  // being collected would look finished and could be sent.
  return steps.length ? steps : DEFAULT_RECURRING_WORKFLOW;
}

async function loadExpenseSettings(db: Firestore, organizationId: string): Promise<RecurringExpenseSettings> {
  const snapshot = await db.collection('recurringPaymentSettings').doc(safeId(organizationId)).get();
  const saved = (snapshot.data()?.expense ?? {}) as Partial<RecurringExpenseSettings>;
  return { ...DEFAULT_EXPENSE, ...saved, categoryHeads: Array.isArray(saved.categoryHeads) ? saved.categoryHeads : [] };
}

const toPayment = (id: string, data: DocumentData | undefined) => ({ id, ...data }) as PaymentObligation;
const auditOf = (payment: PaymentObligation, actor: ExpenseActor, action: string, summary: string) => ({
  organizationId: payment.organizationId || 'default',
  paymentId: payment.id,
  action,
  summary,
  userId: actor.id,
  userName: actor.name,
  createdAt: FieldValue.serverTimestamp(),
});

/** Notes on the payment why it was not sent, once per reason, so the list can show it. */
async function recordProblem(db: Firestore, payment: PaymentObligation, reason: string, duplicateOf?: string) {
  const link = payment.expense;
  if (link?.problem === reason && (link?.duplicateOf ?? '') === (duplicateOf ?? '')) return;
  const { duplicateOf: _old, ...kept } = link ?? ({} as PaymentExpenseLink);
  await db.collection(PAYMENTS).doc(payment.id).update({
    expense: clean({ ...kept, state: link?.state === 'cancelled' ? 'cancelled' : 'to-send', open: link?.open ?? false, problem: reason, duplicateOf }),
    updatedAt: FieldValue.serverTimestamp(),
  });
}

/** The requests with this number, however its letters were typed. */
const requestByNo = async (db: Firestore, requestNo: string) =>
  (await db.collection('expenseRequests').where('requestNo', 'in', [...new Set([text(requestNo), text(requestNo).toUpperCase()])]).get()).docs;

/** The request already carrying this bill, unless its requisition was cancelled. */
async function duplicateRequest(db: Firestore, payment: PaymentObligation, partyName: string, gstNo: string): Promise<string | null> {
  if (!text(payment.billNumber)) return null;
  const requests = db.collection('expenseRequests');
  const [byParty, byBill] = await Promise.all([
    requests.where('partyName', '==', partyName.toUpperCase()).get(),
    requests.where('statutory.invoiceNo', '==', text(payment.billNumber)).get(),
  ]);
  const found = findDuplicateBills(
    [...new Map([...byParty.docs, ...byBill.docs].map((item) => [item.id, { id: item.id, ...item.data() } as BilledRequest])).values()],
    { id: payment.expense?.requestId, partyName, invoiceNo: text(payment.billNumber), gstNo },
  );
  if (!found.length) return null;
  const numbers = found.map((entry) => text(entry.request.requestNo)).filter(Boolean).slice(0, IN_LIMIT);
  const requisitions = numbers.length ? await db.collection('dailyRequisitions').where('depNo', 'in', numbers).get() : { docs: [] };
  const byNo = requisitionsByRequestNo(requisitions.docs.map((item) => ({ id: item.id, ...item.data() }) as LinkedRequisition));
  return numbers.find((no) => byNo.get(no)?.status !== 'Cancelled') ?? null;
}

/**
 * Raises the expense request for one payment, or answers with the one it already has.
 *
 * A payment whose requisition was cancelled keeps its request: Daily Requisition frees it to be
 * received again, so a second one could be paid as well. Its details are brought up to date instead.
 */
export async function sendToExpenses(
  db: Firestore,
  paymentId: string,
  input: { actor: ExpenseActor; details?: Partial<ExpenseDetails>; allowDuplicate?: boolean; /** Not asked for by a person: only if the organization sends automatically. */ auto?: boolean },
): Promise<SendOutcome> {
  const paymentRef = db.collection(PAYMENTS).doc(paymentId);
  const snapshot = await paymentRef.get();
  const payment = toPayment(paymentId, snapshot.data());
  const refuse = async (reason: string, extra: { missing?: string[]; duplicateOf?: string; record?: boolean } = {}): Promise<SendOutcome> => {
    if (extra.record) await recordProblem(db, payment, reason, extra.duplicateOf);
    return clean({ ok: false as const, paymentId, title: payment.title ?? paymentId, reason, missing: extra.missing, duplicateOf: extra.duplicateOf });
  };
  if (!snapshot.exists) return { ok: false, paymentId, title: paymentId, reason: 'The payment no longer exists.' };
  if (payment.expense?.state === 'sent' && payment.expense.requestNo) return { ok: true, paymentId, requestNo: payment.expense.requestNo, already: true };

  const organizationId = payment.organizationId || 'default';
  const [steps, settings, masterSnap, vendorSnap] = await Promise.all([
    loadSteps(db),
    loadExpenseSettings(db, organizationId),
    payment.masterId ? db.collection('recurringPaymentMasters').doc(payment.masterId).get() : null,
    db.collection('recurringPaymentVendors').where('organizationId', '==', organizationId).where('name', '==', payment.vendorName ?? '').limit(1).get(),
  ]);
  if (input.auto && !settings.autoSend) return { ok: false, paymentId, title: payment.title ?? paymentId, reason: 'Waiting for somebody to send it.', waiting: true };
  if (!canSendToExpenses(payment, steps)) return refuse('Its bill is still in the workflow, or it is already finished.');
  // Raised by the old "Create Expense Request" action, which kept only the number: that request is
  // followed rather than a second one raised.
  const earlier = payment.expense?.requestNo ? '' : text(payment.expenseRequestNo);
  if (earlier && (await requestByNo(db, earlier)).length) {
    const linked = await linkExpenseRequest(db, paymentId, earlier, input.actor);
    return linked.ok ? linked : refuse(linked.reason, { record: true });
  }
  if (!(Number(payment.billAmount) > 0) && !Number(input.details?.amount)) return refuse('No bill amount is recorded.', { record: true });

  const master = masterSnap?.data() as RecurringPaymentMaster | undefined;
  const { details, missing } = expenseDetailsOf(payment, master, settings, input.details);
  if (missing.length) return refuse(`Not known: ${missing.join(', ')}.`, { missing, record: true });
  const vendor = vendorSnap.docs[0]?.data() as { gstin?: string; pan?: string } | undefined;
  const fields = expenseRequestFields(payment, details, vendor);

  const departmentSnap = await db.collection('departments').doc(details.departmentId).get();
  if (!departmentSnap.exists) return refuse('Its department is no longer in the list of departments.', { missing: ['department'], record: true });
  const departmentName = text(departmentSnap.data()?.name);

  const expensesSnap = await db.collection(EXPENSES_SETTINGS_PATH.collection).doc(EXPENSES_SETTINGS_PATH.doc).get();
  const billCheck = resolveExpensesSettings(expensesSnap.data()).data.duplicateBillCheck;
  if (billCheck !== 'off' && !(input.allowDuplicate && billCheck === 'warn')) {
    const duplicateOf = await duplicateRequest(db, payment, details.partyName, fields.statutory?.gstNo ?? '');
    if (duplicateOf) return refuse(`Bill ${text(payment.billNumber)} is already on request ${duplicateOf}. Link that request, or raise another only if this is a different bill.`, { duplicateOf, record: true });
  }

  const configRef = db.collection('departmentSerialConfigs').doc(details.departmentId);
  const newRequestRef = db.collection('expenseRequests').doc();
  const now = new Date().toISOString();
  let requestNo = '';
  try {
    requestNo = await db.runTransaction(async (transaction) => {
      const current = toPayment(paymentId, (await transaction.get(paymentRef)).data());
      if (current.expense?.state === 'sent' && current.expense.requestNo) return current.expense.requestNo;
      if (!canSendToExpenses(current, steps)) throw new Error('The payment has moved on since. Look at it again.');

      const oldRef = current.expense?.requestId ? db.collection('expenseRequests').doc(current.expense.requestId) : null;
      const old = oldRef ? await transaction.get(oldRef) : null;
      const reused = old?.exists ? text(old.data()?.requestNo) : '';
      let number = reused;
      if (!reused) {
        const config = await transaction.get(configRef);
        if (!config.exists) throw new Error(`${departmentName} has no serial number in Expenses › Settings, so no request number can be given.`);
        const next = await nextFreeRequestNo(config.data() ?? {}, async (candidates) => {
          const used = await transaction.get(db.collection('expenseRequests').where('requestNo', 'in', candidates).select('requestNo'));
          return used.docs.map((item) => text(item.data().requestNo));
        });
        number = next.requestNo;
        transaction.update(configRef, { startingIndex: next.nextIndex });
        transaction.set(newRequestRef, {
          ...fields,
          requestNo: number,
          generatedByDepartment: departmentName,
          // Not a person: Expenses' own notices stay quiet, and this module tells the payment's owner.
          generatedByUser: `Recurring Payments (${input.actor.name})`,
          generatedByUserId: 'system',
          receptionNo: '',
          receptionDate: '',
          createdAt: now,
        });
      } else {
        // The department's number series cannot follow a request to another department.
        const { departmentId: _department, ...correctable } = fields;
        transaction.update(oldRef!, correctable);
      }
      const link: PaymentExpenseLink = clean({
        state: 'sent' as const, open: true,
        requestId: reused ? oldRef!.id : newRequestRef.id, requestNo: number,
        departmentId: reused ? current.expense?.departmentId ?? details.departmentId : details.departmentId,
        departmentName: reused ? current.expense?.departmentName ?? departmentName : departmentName,
        headOfAccount: details.headOfAccount, subHeadOfAccount: details.subHeadOfAccount,
        raisedAt: now, raisedById: input.actor.id, raisedByName: input.actor.name,
        linkedByHand: reused ? current.expense?.linkedByHand : undefined,
        stage: 'not-received', label: 'With Expenses', stageSince: now, receptionNo: '', requisitionId: '',
        net: 0, paid: 0, balance: 0, vouchers: [],
        // A cancelled request had nothing paid on it, so what the payment holds now was recorded by hand.
        priorPaid: Number(current.paidAmount) || 0,
        priorSettled: Number(current.settledAmount || current.paidAmount) || 0,
        syncedAt: now,
      });
      transaction.update(paymentRef, {
        expense: link, expenseRequestNo: number,
        status: Number(current.paidAmount) > 0 ? 'Partially Paid' : 'Payment Processing', stage: 'With Expenses',
        workflowStatus: 'Completed', currentStepId: null, assignees: [], workflowDeadline: null,
        updatedAt: FieldValue.serverTimestamp(),
      });
      transaction.set(paymentRef.collection('auditLogs').doc(), auditOf(current, input.actor, 'Sent to Expenses', `${reused ? 'Request corrected and sent again' : 'Expense request raised'}: ${number}, ${rupees(details.amount)}, ${departmentName}.`));
      return number;
    });
  } catch (error) {
    return refuse(error instanceof Error ? error.message : 'The request could not be raised.', { record: true });
  }
  await logServerActivity({
    ...(input.actor.id === 'system' ? SYSTEM_LOG_ACTOR : { userId: input.actor.id, userName: input.actor.name, ...(input.actor.email ? { userEmail: input.actor.email } : {}) }),
    module: ACTIVITY_MODULES.RECURRING_PAYMENTS, action: 'Send to Expenses',
    details: { requestNo, amount: details.amount, department: departmentName }, recordId: paymentId, recordRef: payment.title ?? '', source: 'server',
  });
  return { ok: true, paymentId, requestNo };
}

/** Follows a request somebody already raised in Expenses for this bill, instead of raising another. */
export async function linkExpenseRequest(db: Firestore, paymentId: string, requestNo: string, actor: ExpenseActor): Promise<SendOutcome> {
  const paymentRef = db.collection(PAYMENTS).doc(paymentId);
  const wanted = text(requestNo);
  const steps = await loadSteps(db);
  const found = wanted ? await requestByNo(db, wanted) : [];
  const request = found[0];
  if (!request) return { ok: false, paymentId, title: wanted, reason: `There is no request ${wanted} in Expenses.` };
  if (found.length > 1) return { ok: false, paymentId, title: wanted, reason: `More than one request is numbered ${wanted}. Correct that in Expenses first.` };
  const number = text(request.data().requestNo);
  const now = new Date().toISOString();
  try {
    await db.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(paymentRef);
      const taken = await transaction.get(db.collection(PAYMENTS).where('expenseRequestNo', '==', number));
      const current = toPayment(paymentId, snapshot.data());
      if (!snapshot.exists || !canSendToExpenses(current, steps)) throw new Error('This payment is not waiting to be sent.');
      const other = taken.docs.find((item) => item.id !== paymentId && item.data().deleted !== true);
      if (other) throw new Error(`Request ${number} is already linked to “${text(other.data().title)}”.`);
      transaction.update(paymentRef, {
        expense: clean({
          state: 'sent' as const, open: true, requestId: request.id, requestNo: number, linkedByHand: true,
          departmentId: text(request.data().departmentId), departmentName: text(request.data().generatedByDepartment),
          headOfAccount: text(request.data().headOfAccount), subHeadOfAccount: text(request.data().subHeadOfAccount),
          raisedAt: text(request.data().createdAt) || now, raisedById: text(request.data().generatedByUserId), raisedByName: text(request.data().generatedByUser),
          stage: 'not-received', label: 'With Expenses', stageSince: now, vouchers: [], net: 0, paid: 0, balance: 0,
          priorPaid: Number(current.paidAmount) || 0, priorSettled: Number(current.settledAmount || current.paidAmount) || 0, syncedAt: now,
        }),
        expenseRequestNo: number, status: Number(current.paidAmount) > 0 ? 'Partially Paid' : 'Payment Processing', stage: 'With Expenses',
        workflowStatus: 'Completed', currentStepId: null, assignees: [], workflowDeadline: null, updatedAt: FieldValue.serverTimestamp(),
      });
      transaction.set(paymentRef.collection('auditLogs').doc(), auditOf(current, actor, 'Linked to a request', `Followed through expense request ${number}, raised in Expenses.`));
    });
  } catch (error) {
    return { ok: false, paymentId, title: number, reason: error instanceof Error ? error.message : 'The request could not be linked.' };
  }
  await syncPayments(db, { paymentIds: [paymentId] });
  return { ok: true, paymentId, requestNo: number };
}

/** Lets go of a request linked by mistake. One this module raised, or one being paid, stays. */
export async function unlinkExpenseRequest(db: Firestore, paymentId: string, actor: ExpenseActor): Promise<SendOutcome> {
  await syncPayments(db, { paymentIds: [paymentId] });
  const paymentRef = db.collection(PAYMENTS).doc(paymentId);
  let requestNo = '';
  try {
    await db.runTransaction(async (transaction) => {
      const current = toPayment(paymentId, (await transaction.get(paymentRef)).data());
      const link = current.expense;
      if (!link?.requestNo) throw new Error('No request is linked to this payment.');
      if (!link.linkedByHand) throw new Error('This request was raised from here. Cancel it in Daily Requisition instead.');
      if (Number(link.paid) > 0) throw new Error('Money has already been paid on this request.');
      requestNo = link.requestNo;
      transaction.update(paymentRef, {
        expense: { state: 'to-send', open: false, waitsForPerson: true }, expenseRequestNo: '', status: Number(link.priorPaid) > 0 ? 'Partially Paid' : 'Approved', stage: 'Ready to send to Expenses',
        updatedAt: FieldValue.serverTimestamp(),
      });
      transaction.set(paymentRef.collection('auditLogs').doc(), auditOf(current, actor, 'Request unlinked', `Expense request ${requestNo} is no longer followed here.`));
    });
  } catch (error) {
    return { ok: false, paymentId, title: requestNo || paymentId, reason: error instanceof Error ? error.message : 'The request could not be unlinked.' };
  }
  return { ok: true, paymentId, requestNo };
}

/* ── following the request ──────────────────────────────────────────────────────────────────── */

export interface SyncResult {
  checked: number;
  changed: number;
  paid: number;
  cancelled: number;
}

const EVENT_WORDS = {
  paid: { title: 'Paid', severity: 'INFO' as const },
  'part-paid': { title: 'Part paid', severity: 'INFO' as const },
  cancelled: { title: 'Payment cancelled in Daily Requisition', severity: 'WARNING' as const },
  reversed: { title: 'Payment reversed', severity: 'WARNING' as const },
  'taken-up': { title: 'Request taken up again', severity: 'WARNING' as const },
};

/** Brings payments into line with their requests. Give ids or request numbers; what is not linked is skipped. */
export async function syncPayments(db: Firestore, target: { paymentIds?: string[]; requestNos?: string[]; loaded?: PaymentObligation[] }): Promise<SyncResult> {
  const result: SyncResult = { checked: 0, changed: 0, paid: 0, cancelled: 0 };
  const byId = new Map<string, PaymentObligation>((target.loaded ?? []).map((payment) => [payment.id, payment]));
  const wantedNos = [...new Set((target.requestNos ?? []).flatMap((no) => [text(no)]).filter(Boolean))];
  const [byIds, byNos] = await Promise.all([
    target.paymentIds?.length ? db.getAll(...[...new Set(target.paymentIds)].map((id) => db.collection(PAYMENTS).doc(id))) : [],
    Promise.all(chunksOf(wantedNos, IN_LIMIT).map((chunk) => db.collection(PAYMENTS).where('expenseRequestNo', 'in', chunk).get())),
  ]);
  for (const item of [...byIds, ...byNos.flatMap((snap) => snap.docs)]) if (item.exists) byId.set(item.id, toPayment(item.id, item.data()));
  const payments = [...byId.values()].filter((payment) => payment.deleted !== true && payment.expense?.requestNo && payment.expense.state !== 'to-send');
  if (!payments.length) return result;

  const requestNos = [...new Set(payments.map((payment) => text(payment.expense!.requestNo)))];
  const [requestSnaps, requisitionSnaps, drWorkflow] = await Promise.all([
    Promise.all(chunksOf(requestNos, IN_LIMIT).map((chunk) => db.collection('expenseRequests').where('requestNo', 'in', chunk).get())),
    Promise.all(chunksOf(requestNos, IN_LIMIT).map((chunk) => db.collection('dailyRequisitions').where('depNo', 'in', chunk).get())),
    db.collection('workflows').doc('daily-requisition-workflow').get(),
  ]);
  const requests = new Map(requestSnaps.flatMap((snap) => snap.docs).map((item) => [text(item.data().requestNo), { id: item.id, requestNo: text(item.data().requestNo) }]));
  const placed = placeSteps((drWorkflow.data()?.steps ?? []) as FlowStepLike[]);
  const requisitions = requisitionsByRequestNo(
    requisitionSnaps.flatMap((snap) => snap.docs).map((item) => {
      const data = item.data();
      return { id: item.id, ...data, paidOn: dayOf(data.paidAt), heldStepName: heldStep(placed, data)?.step.name } as LinkedRequisition;
    }),
  );
  const refs = [...requisitions.values()].flatMap((requisition) => requisition.payments ?? []);
  const voucherIds = [...new Set(refs.map((ref) => ref.bankPaymentId).filter(Boolean))];
  const accountIds = [...new Set(refs.map((ref) => ref.accountId).filter(Boolean))];
  const [vouchers, accounts] = await Promise.all([
    voucherIds.length ? db.getAll(...voucherIds.map((id) => db.collection('bankPayments').doc(id))) : [],
    accountIds.length ? db.getAll(...accountIds.map((id) => db.collection('bankAccounts').doc(id))) : [],
  ]);
  const voucherLines = new Map<string, { utr?: string; copyUrl?: string }>();
  for (const voucher of vouchers) {
    const data = voucher.data();
    for (const line of (data?.lines ?? []) as Array<{ lineId: string; utrNumber?: string; approvalCopyUrl?: string }>) {
      voucherLines.set(`${voucher.id}|${line.lineId}`, { utr: line.utrNumber, copyUrl: data?.transferCopyUrl || line.approvalCopyUrl });
    }
  }
  const accountNames = new Map(accounts.map((account) => [account.id, text(account.data()?.shortName) || text(account.data()?.bankName)]));

  const now = new Date();
  for (const { id } of payments) {
    result.checked += 1;
    const paymentRef = db.collection(PAYMENTS).doc(id);
    const done = await db.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(paymentRef);
      const payment = toPayment(id, snapshot.data());
      const requestNo = text(payment.expense?.requestNo);
      if (!snapshot.exists || payment.deleted || !requestNo || payment.expense?.state === 'to-send' || !requestNos.includes(requestNo)) return null;
      const settlement = settlementOf({
        payment, request: requests.get(requestNo) ?? null, requisition: requisitions.get(requestNo) ?? null, voucherLines, accounts: accountNames, now: now.toISOString(), today: dayOf(now),
      });
      if (settlement.unchanged) return null;
      // Its request was cancelled, and somebody has since reopened the bill or cancelled it here. That
      // decision stands. Should Daily Requisition take the request up again all the same, the owner is
      // told once; only money actually paid overrides what was decided here.
      if (payment.expense?.state === 'cancelled' && payment.status !== 'Payment Failed' && !(Number(settlement.link.paid) > 0)) {
        if (settlement.link.state === 'cancelled') return null;
        const problem = `Daily Requisition has taken up request ${requestNo} again. Cancel it there if it must not be paid.`;
        if (payment.expense.problem === problem) return null;
        transaction.update(paymentRef, { expense: { ...payment.expense, problem }, updatedAt: FieldValue.serverTimestamp() });
        transaction.set(paymentRef.collection('auditLogs').doc(), auditOf(payment, { id: 'system', name: 'Daily Requisition' }, 'Request taken up again', problem));
        return { payment, settlement: { ...settlement, event: 'taken-up' as const }, summary: problem };
      }
      const kept = await transaction.get(paymentRef.collection('transactions').where('source', '==', 'Bank Balance'));
      const live = new Set(settlement.transactions.map((item) => item.id));
      transaction.update(paymentRef, {
        ...settlement.patch, expense: clean(settlement.link), workflowStatus: 'Completed', currentStepId: null, assignees: [], updatedAt: FieldValue.serverTimestamp(),
      });
      for (const { id: transactionId, ...fields } of settlement.transactions) {
        transaction.set(paymentRef.collection('transactions').doc(transactionId), {
          ...fields, organizationId: payment.organizationId || 'default', paymentId: id, adjustmentAmount: 0, source: 'Bank Balance', paidBy: 'system', paidByName: 'Bank Balance', createdAt: FieldValue.serverTimestamp(),
        });
      }
      for (const old of kept.docs) {
        if (live.has(old.id) || old.data().reversed === true) continue;
        transaction.update(old.ref, { reversed: true, reversedAt: now.toISOString(), reversedBy: 'system', reversedReason: 'Its voucher was cancelled or bounced in Bank Balance.' });
      }
      const { event, link } = settlement;
      const summary = event === 'paid' || event === 'part-paid'
        ? `${rupees(link.paid ?? 0)} paid${link.vouchers?.length ? ` by voucher ${[...new Set(link.vouchers.map((voucher) => voucher.voucherNo))].join(', ')}` : ', marked by hand in Daily Requisition'}${event === 'part-paid' ? `; ${rupees(link.balance ?? 0)} still due` : ''}.`
        : event === 'cancelled' ? `${link.problem ?? 'Cancelled.'} Request ${requestNo}.`
          : event === 'reversed' ? `A voucher was cancelled or bounced; ${rupees(link.balance ?? 0)} is due again.`
            : `Request ${requestNo}: ${link.label}.`;
      transaction.set(paymentRef.collection('auditLogs').doc(), auditOf(payment, { id: 'system', name: 'Daily Requisition' }, event ? EVENT_WORDS[event].title : 'Payment progress', summary));
      return { payment, settlement, summary };
    });
    if (!done) continue;
    result.changed += 1;
    const { event } = done.settlement;
    if (event === 'paid') result.paid += 1;
    if (event === 'cancelled') result.cancelled += 1;
    const owner = text(done.payment.assignedTo) || text(done.payment.backupAssignedTo);
    if (event && owner) {
      await dispatchNotificationServer({ userIds: [owner] }, {
        type: 'recurring_payment_progress', title: `${EVENT_WORDS[event].title}: ${done.payment.title}`, body: done.summary, module: ACTIVITY_MODULES.RECURRING_PAYMENTS,
        severity: EVENT_WORDS[event].severity, itemId: id, itemRef: done.payment.title ?? '', link: `/recurring-payments/payments/${id}`,
      });
    }
  }
  return result;
}

export interface SweepResult extends SyncResult {
  raised: number;
  /** Approved bills that could not be raised; each payment says why. */
  held: number;
}

/**
 * The scheduled look: raises what was approved and not sent, follows what is out, and — once a day
 * (`full`) — looks again at what was paid lately, whose cheque may have bounced since.
 */
export async function sweepExpenses(db: Firestore, options: { full?: boolean } = {}): Promise<SweepResult> {
  const steps = await loadSteps(db);
  const settingsByOrg = new Map<string, RecurringExpenseSettings>();
  const autoSend = async (organizationId: string) => {
    if (!settingsByOrg.has(organizationId)) settingsByOrg.set(organizationId, await loadExpenseSettings(db, organizationId));
    return settingsByOrg.get(organizationId)!.autoSend;
  };
  let raised = 0;
  let held = 0;
  const approved = await db.collection(PAYMENTS).where('status', '==', 'Approved').get();
  for (const item of approved.docs) {
    const payment = toPayment(item.id, item.data());
    if (!isAutoSendable(payment) || !(await autoSend(payment.organizationId || 'default'))) continue;
    const outcome = await sendToExpenses(db, item.id, { actor: AUTOMATION_ACTOR });
    if (outcome.ok) raised += 1;
    else held += 1;
  }

  const cutoff = new Date(Date.now() - PAID_RECHECK_DAYS * 86_400_000);
  const [open, paid, inProgress] = await Promise.all([
    db.collection(PAYMENTS).where('expense.open', '==', true).get(),
    options.full ? db.collection(PAYMENTS).where('expense.paidOn', '>=', dayOf(cutoff)).get() : { docs: [] },
    options.full ? db.collection(PAYMENTS).where('workflowStatus', '==', 'In Progress').get() : { docs: [] },
  ]);
  const synced = await syncPayments(db, { loaded: [...open.docs, ...paid.docs].map((item) => toPayment(item.id, item.data())) });

  // Left at a step that is gone, "Payment Processing" or "Receipt & Closure" (whether or not the saved
  // workflow still lists it). Already paid: its workflow is finished, rather than waiting on somebody
  // for ever. Not paid but with a request number: that request is followed. Anything else waits for a
  // person, who can tell whether it was raised in Expenses by hand.
  const known = new Set(steps.map((step) => step.id));
  for (const item of inProgress.docs) {
    const payment = toPayment(item.id, item.data());
    if (payment.deleted || !payment.currentStepId || known.has(payment.currentStepId)) continue;
    if (isOpenObligation(payment)) {
      if (text(payment.expenseRequestNo) && !payment.expense?.requestNo) await linkExpenseRequest(db, item.id, text(payment.expenseRequestNo), AUTOMATION_ACTOR);
      continue;
    }
    const batch = db.batch();
    batch.update(item.ref, { workflowStatus: 'Completed', currentStepId: null, assignees: [], stage: payment.status, workflowDeadline: null, updatedAt: FieldValue.serverTimestamp() });
    batch.set(item.ref.collection('auditLogs').doc(), auditOf(payment, AUTOMATION_ACTOR, 'Workflow finished', 'Already paid. Payments are now followed through Expenses, so no closing step is left.'));
    await batch.commit();
  }
  return { ...synced, raised, held };
}
