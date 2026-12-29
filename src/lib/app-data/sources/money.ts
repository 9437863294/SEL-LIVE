/** Expenses, Daily Requisition, Bank Balance, Site Fund and Site Account: what was asked for, where it is, and what was paid. */

import { accountPositions } from '../../bank-balance-dashboard.ts';
import { balancesAt, buildLedgers, entryAppliesOn, type LedgerAccount, type LedgerTxn } from '../../bank-balance-ledger.ts';
import { payerOf } from '../../bank-balance-receipts.ts';
import { displayStatus, type VoucherStatus } from '../../bank-payments.ts';
import { payeeAndWork } from '../../bank-voucher.ts';
import { documentStatusOf } from '../../daily-requisition-dashboard.ts';
import {
  PAYMENT_PAGE_NAME, assignedStageOf, heldStep, placeSteps, positionOf, resolveStepAssignees, stageOfStatus, waitingSince, type FlowEntryLike, type FlowStepLike, type PlacedStep,
} from '../../daily-requisition-flow.ts';
import { dueOn } from '../../expenses-figures.ts';
import { receptionOf, requisitionOf, stageFilterOf } from '../../expenses-progress.ts';
import { DEPARTMENT_WORK_ACTIONS, assignmentFor, resolveExpensesRolesDoc, viewableDepartmentsFor } from '../../expenses-roles.ts';
import { postDatedUntil, requisitionHref, requisitionProgress, requisitionsByRequestNo, voucherHref, type ProgressRequisition } from '../../requisition-progress.ts';
import { at, day, daysLeft, filled, flag, list, local, namesIn, namesOf, num, text } from '../kit.ts';
import type { DataSource, DataViewer, Reader } from '../types.ts';

/* ── A requisition, as Expenses and Daily Requisition both read it ───────────────────────────── */

type Requisition = ProgressRequisition & FlowEntryLike & Parameters<typeof waitingSince>[1] & { id: string; date?: string };

/** What the stage, the balance and the payments are worked out from. */
const PROGRESS_FIELDS = [
  'depNo', 'receptionNo', 'date', 'status', 'netAmount', 'paidAmount', 'payments', 'createdAt', 'heldAt', 'paidAt', 'lastPaidAt',
] as const;

const asRequisition = (id: string, data: Record<string, unknown>): Requisition => ({ ...data, id, date: day(data.date) ?? undefined }) as unknown as Requisition;

/** The configured steps, filtered as the menus filter them (components/daily-requisition/nav.ts). */
async function workflowSteps(read: Reader): Promise<PlacedStep[]> {
  const steps = (await read.one('workflows/daily-requisition-workflow'))?.data.steps;
  return placeSteps(Array.isArray(steps) ? (steps as FlowStepLike[]).filter((step) => typeof step?.name === 'string' && step.name.trim() !== '') : []);
}

/** The stage in the screens' words ("At Verification", "Awaiting payment", "Paid"); a cheque dated ahead is a field of its own. */
const stageNow = (placed: readonly PlacedStep[], entry: Requisition | undefined) =>
  requisitionProgress(entry && { ...entry, payments: [], heldStepName: heldStep(placed, entry)?.step.name });

const paymentsOf = (entry: Requisition | undefined): string[] =>
  (Array.isArray(entry?.payments) ? entry.payments : []).flatMap((payment) => [payment.voucherNo, payment.mode, payment.instrumentNo].map(text).filter(Boolean).join(' · ') || []);

const paidOn = (data: Record<string, unknown> | Requisition | undefined) => day(at(data, 'paidAt')) ?? day(at(data, 'lastPaidAt'));

const STAGE_ABOUT = 'Not received (Daily Requisition has not taken it in), At finance, At <step> while an approval step holds it, Received, Verified, Needs review, Awaiting payment, Part paid, Paid or Cancelled';

/* ── Expenses ────────────────────────────────────────────────────────────────────────────────── */

const expenseRequests: DataSource = {
  id: 'expense_requests',
  module: 'Expenses',
  title: 'Expense requests',
  about: 'One row per expense request (payment request) raised by a department, with how far its payment has got. Use for "status of request <no>", "is <party> paid", "what is still to be paid". Its request_no is expense_no in daily_requisitions, which says who has it now.',
  name: 'request_no',
  fields: [
    { key: 'request_no', label: 'Request number', type: 'text' },
    { key: 'raised_on', label: 'Raised on', type: 'date' },
    { key: 'raised_by', label: 'Raised by', type: 'text' },
    { key: 'department', label: 'Department', type: 'text' },
    { key: 'project', label: 'Project', type: 'text' },
    { key: 'party', label: 'Party', type: 'text', about: 'Who is to be paid' },
    { key: 'description', label: 'Description', type: 'text' },
    { key: 'head', label: 'Head of account', type: 'text' },
    { key: 'sub_head', label: 'Sub-head of account', type: 'text' },
    { key: 'invoice_no', label: 'Invoice number', type: 'text' },
    { key: 'amount', label: 'Amount asked for', type: 'money' },
    { key: 'status', label: 'Stage', type: 'text', about: STAGE_ABOUT },
    { key: 'open', label: 'Still to be paid', type: 'yesno', about: 'False once paid in full or cancelled' },
    { key: 'net', label: 'Net payable', type: 'money', about: 'After GST, TDS and deductions; known once received' },
    { key: 'paid', label: 'Paid', type: 'money' },
    { key: 'outstanding', label: 'Still to pay', type: 'money' },
    { key: 'reception_no', label: 'Reception number', type: 'text' },
    { key: 'reception_date', label: 'Reception date', type: 'date' },
    { key: 'payments', label: 'Vouchers', type: 'list', about: 'Voucher number, mode, and cheque or batch number' },
    { key: 'paid_on', label: 'Paid on', type: 'date' },
    { key: 'cheque_date', label: 'Cheque dated ahead', type: 'date', about: 'Only when it was paid by a cheque that cannot be banked before this date' },
  ],
  brief: ['request_no', 'raised_on', 'department', 'project', 'party', 'amount', 'status', 'paid', 'outstanding', 'payments', 'paid_on'],
  // My Requests asks for no right: a person's own requests are theirs to follow.
  open: () => true,
  async load(read, today) {
    const [docs, received, placed, project, department] = await Promise.all([
      read.all('expenseRequests', [
        'requestNo', 'createdAt', 'generatedByUser', 'generatedByUserId', 'generatedByDepartment', 'departmentId', 'projectId', 'partyName', 'description', 'headOfAccount',
        'subHeadOfAccount', 'statutory.invoiceNo', 'amount', 'receptionNo', 'receptionDate',
      ]),
      read.all('dailyRequisitions', PROGRESS_FIELDS),
      workflowSteps(read),
      namesOf(read, 'projects', 'projectName'),
      namesOf(read, 'departments'),
    ]);
    const byRequestNo = requisitionsByRequestNo(received.map(({ id, data }) => asRequisition(id, data)));
    return docs.map(({ id, data }) => {
      const requisition = requisitionOf(byRequestNo, { requestNo: text(data.requestNo) ?? '' });
      const progress = stageNow(placed, requisition);
      const stageGroup = stageFilterOf(progress.stage);
      const reception = receptionOf({ receptionNo: text(data.receptionNo) ?? '', receptionDate: day(data.receptionDate) ?? '' }, requisition);
      const departmentId = text(data.departmentId) ?? '';
      const paid = progress.stage === 'paid' || progress.stage === 'part-paid';
      return {
        id,
        href: departmentId ? `/expenses/${encodeURIComponent(departmentId)}` : '/expenses/my-requests',
        scope: { departmentId, userId: data.generatedByUserId },
        values: filled({
          request_no: text(data.requestNo), raised_on: day(data.createdAt), raised_by: text(data.generatedByUser),
          department: department(departmentId) ?? text(data.generatedByDepartment), project: project(data.projectId), party: text(data.partyName), description: text(data.description),
          head: text(data.headOfAccount), sub_head: text(data.subHeadOfAccount), invoice_no: text(at(data, 'statutory.invoiceNo')), amount: num(data.amount),
          status: progress.label, open: stageGroup !== 'paid' && stageGroup !== 'cancelled', net: requisition ? progress.net : null, paid: progress.paid,
          outstanding: num(dueOn({ stageGroup, requisition, progress, amount: num(data.amount) ?? 0 })),
          reception_no: text(reception.receptionNo), reception_date: day(reception.receptionDate),
          payments: paymentsOf(requisition), paid_on: paid ? paidOn(requisition) : null, cheque_date: paid && requisition ? text(postDatedUntil(requisition, local(today)!)) : null,
        }),
      };
    });
  },
  /** As `expensesActorFor` (expenses-actor-server.ts) decides `canViewDepartment`, and one's own requests. */
  async visible(viewer, read) {
    const viewAll = viewer.can('View All', 'Expenses.Expense Requests');
    let limitedTo: string[] | null = null;
    if (!viewAll) {
      const roles = resolveExpensesRolesDoc((await read.one('expensesSettings/user-roles'))?.data);
      // An assignment by role holds role ids; the session knows the names.
      const held = new Set(viewer.roleNames.map((name) => name.trim().toLowerCase()));
      const byRole = held.size > 0 && DEPARTMENT_WORK_ACTIONS.some((key) => assignmentFor(roles, key).type === 'roles');
      const ids = byRole ? (await read.all('roles', ['name'])).filter(({ data }) => held.has((text(data.name) ?? '').toLowerCase())).map(({ id }) => id) : [];
      limitedTo = viewableDepartmentsFor(roles, { userId: viewer.userId, roleIds: [...viewer.roleNames, ...ids] });
    }
    return ({ scope }) => {
      const departmentId = scope.departmentId as string;
      return viewAll || scope.userId === viewer.userId || ((!limitedTo || limitedTo.includes(departmentId)) && viewer.can('View', 'Expenses.Departments', departmentId));
    };
  },
};

/* ── Daily Requisition ───────────────────────────────────────────────────────────────────────── */

/** The pages that show the whole register: the dashboard's `canView`, and Manage Documents. */
export const DR_REGISTER = ['Entry Sheet', 'Reports', 'Receiving at Finance', 'GST & TDS Verification', 'Processed for Payment', 'Manage Documents'].map((page) => `Daily Requisition.${page}`);

const dailyRequisitions: DataSource = {
  id: 'daily_requisitions',
  module: 'Daily Requisition',
  title: 'Daily requisitions',
  about: 'Each request finance received for payment: gross, GST, TDS, net, the step it is at, who has it, how long it has waited, and what is paid. Use for "where is requisition <no>", "what is waiting with <person>", "awaiting payment". Its expense_no is request_no in expense_requests.',
  name: 'reception_no',
  fields: [
    { key: 'reception_no', label: 'Reception number', type: 'text' },
    { key: 'expense_no', label: 'Department (DEP) number', type: 'text', about: 'The expense request number' },
    { key: 'date', label: 'Date', type: 'date' },
    { key: 'party', label: 'Party', type: 'text' },
    { key: 'project', label: 'Project', type: 'text' },
    { key: 'department', label: 'Department', type: 'text' },
    { key: 'description', label: 'Description', type: 'text' },
    { key: 'gross', label: 'Gross amount', type: 'money' },
    { key: 'gst', label: 'GST', type: 'money' },
    { key: 'tds', label: 'TDS', type: 'money' },
    { key: 'net', label: 'Net payable', type: 'money' },
    { key: 'paid', label: 'Paid', type: 'money' },
    { key: 'balance', label: 'Still to pay', type: 'money' },
    { key: 'status', label: 'Status', type: 'text', about: STAGE_ABOUT },
    { key: 'open', label: 'Still to be paid', type: 'yesno', about: 'False once paid in full or cancelled' },
    { key: 'step', label: 'Step now', type: 'text' },
    { key: 'waiting_with', label: 'Waiting with', type: 'list', about: 'Empty where the step names nobody, as at payment' },
    { key: 'waiting_since', label: 'At this step since', type: 'date' },
    { key: 'documents', label: 'Documents', type: 'text', values: ['Pending', 'Uploaded', 'Missing', 'Not Required'] },
    { key: 'payments', label: 'Vouchers', type: 'list', about: 'Voucher number, mode, and cheque or batch number' },
    { key: 'paid_on', label: 'Paid on', type: 'date' },
    { key: 'cheque_date', label: 'Cheque dated ahead', type: 'date', about: 'Only when it was paid by a cheque that cannot be banked before this date' },
  ],
  brief: ['reception_no', 'expense_no', 'date', 'party', 'project', 'net', 'balance', 'status', 'step', 'waiting_with', 'waiting_since', 'payments'],
  // A step's own people hold no right in the module (`visible` below).
  open: () => true,
  async load(read, today) {
    const [docs, placed, project, department, person] = await Promise.all([
      read.all('dailyRequisitions', [
        ...PROGRESS_FIELDS, 'partyName', 'projectId', 'departmentId', 'description', 'grossAmount', 'igstAmount', 'cgstAmount', 'sgstAmount', 'tdsAmount', 'documentStatus', 'attachments',
        'heldAssignees', 'heldSince', 'assignedStage', 'assignedTo', 'assignedSince', 'receivedAt', 'verifiedAt', 'flowTrail',
      ]),
      workflowSteps(read),
      namesOf(read, 'projects', 'projectName'),
      namesOf(read, 'departments'),
      namesOf(read, 'users'),
    ]);
    return docs.map(({ id, data }) => {
      const entry = asRequisition(id, data);
      const progress = stageNow(placed, entry);
      const open = progress.stage !== 'paid' && progress.stage !== 'cancelled';
      const held = heldStep(placed, entry);
      const index = positionOf(placed, entry);
      // Whose turn it is, as `waitingForUser` decides "Waiting for you" on the dashboard.
      const people = held ? list(data.heldAssignees) : assignedStageOf(placed, entry) ? list(data.assignedTo) : index !== null ? resolveStepAssignees(placed[index]!.step, entry) : [];
      const since = open ? waitingSince(placed, entry) : null;
      const gst = [data.igstAmount, data.cgstAmount, data.sgstAmount].map(num).filter((part) => part !== null);
      const paid = progress.stage === 'paid' || progress.stage === 'part-paid';
      const receptionNo = text(data.receptionNo);
      return {
        id,
        href: receptionNo ? requisitionHref(receptionNo) : '/daily-requisition',
        // New Payment lists what is sent for payment, has a balance and is held by no approval step.
        scope: { people, payable: !held && stageOfStatus(entry.status) === 'payment' && progress.balance > 0 },
        values: filled({
          reception_no: receptionNo, expense_no: text(data.depNo), date: day(data.date), party: text(data.partyName), project: project(data.projectId), department: department(data.departmentId),
          description: text(data.description), gross: num(data.grossAmount), gst: gst.length ? num(gst.reduce((sum, part) => sum + part, 0)) : null, tds: num(data.tdsAmount),
          net: progress.net, paid: progress.paid, balance: progress.balance, status: progress.label, open,
          step: !open ? null : index !== null ? placed[index]!.step.name : stageOfStatus(entry.status) === 'payment' ? PAYMENT_PAGE_NAME : null,
          waiting_with: open ? namesIn(people, person) : [], waiting_since: since === null ? null : day(new Date(since)),
          documents: documentStatusOf({ documentStatus: text(data.documentStatus), attachments: Array.isArray(data.attachments) ? data.attachments : [] }),
          payments: paymentsOf(entry), paid_on: paid ? paidOn(data) : null, cheque_date: paid ? text(postDatedUntil(entry, local(today)!)) : null,
        }),
      };
    });
  },
  visible(viewer) {
    const register = DR_REGISTER.some((page) => viewer.can('View', page));
    const pays = viewer.can('Add', 'Bank Balance.Expenses');
    return ({ scope }) => register || (pays && scope.payable === true) || list(scope.people).includes(viewer.userId);
  },
};

/* ── Bank Balance ────────────────────────────────────────────────────────────────────────────── */

const BANK = 'Bank Balance';
const bankReports = (viewer: DataViewer) => viewer.can('View', `${BANK}.Reports`);

/** Accounts go by their short name (page-kit.tsx accountLabel); the number is never read. */
async function accountNames(read: Reader): Promise<(id: unknown) => string | null> {
  const names = new Map((await read.all('bankAccounts', ['shortName', 'bankName'])).map(({ id, data }) => [id, text(data.shortName) ?? text(data.bankName)]));
  return (id) => (typeof id === 'string' ? names.get(id) ?? null : null);
}

/** DP + OD + TOD in force on a day. The same as bank-balance-limit.ts, which cannot be loaded outside the app. */
function limitOn(log: unknown, on: Date): number {
  const entries = (Array.isArray(log) ? log : []).filter((entry) => typeof entry?.fromDate === 'string').sort((a, b) => b.fromDate.localeCompare(a.fromDate));
  const entry = entries.find((item) => entryAppliesOn({ fromDate: item.fromDate, toDate: text(item.toDate) }, on));
  return entry ? (num(entry.amount) ?? 0) + (num(entry.odAmount) ?? 0) + (num(entry.todAmount) ?? 0) : 0;
}

const bankAccounts: DataSource = {
  id: 'bank_accounts',
  module: BANK,
  title: 'Bank accounts and their balance today',
  about: 'One row per company bank account with today\'s closing position, as the Bank Position report shows it. Use for "bank balance", "how much can we pay today", "cash credit limit left". The sum of available is the net position.',
  name: 'account',
  fields: [
    { key: 'account', label: 'Account', type: 'text', about: 'Its short name' },
    { key: 'bank', label: 'Bank', type: 'text' },
    { key: 'kind', label: 'Kind', type: 'text', values: ['Current Account', 'Cash Credit'] },
    { key: 'status', label: 'Status', type: 'text', values: ['Active', 'Inactive'], about: 'The screens total only Active accounts' },
    { key: 'balance', label: 'Balance', type: 'money', about: 'Current accounts only: money held' },
    { key: 'utilised', label: 'Utilised', type: 'money', about: 'Cash Credit only: money drawn, which is owed. Never add it to balance' },
    { key: 'limit', label: 'Limit in force', type: 'money', about: 'Cash Credit only: DP + OD + TOD today' },
    { key: 'available', label: 'Available to spend', type: 'money', about: 'The balance, or for Cash Credit the limit less what is drawn' },
    { key: 'utilised_percent', label: 'Utilisation %', type: 'number' },
  ],
  brief: ['account', 'bank', 'kind', 'status', 'balance', 'utilised', 'limit', 'available', 'utilised_percent'],
  open: (viewer) => viewer.can('View Module', BANK) || bankReports(viewer),
  async load(read, today) {
    const [docs, entries] = await Promise.all([
      read.all('bankAccounts', ['shortName', 'bankName', 'accountType', 'status', 'openingBalance', 'openingUtilization', 'openingDate', 'drawingPower']),
      read.all('bankExpenses', ['accountId', 'amount', 'type', 'isContra', 'date']),
    ]);
    const now = local(today)!;
    const accounts = docs.map(({ id, data }) => ({
      id, data, accountType: data.accountType as LedgerAccount['accountType'], openingDate: day(data.openingDate),
      openingBalance: num(data.openingBalance) ?? 0, openingUtilization: num(data.openingUtilization) ?? 0,
    }));
    // The ledger reads dates in the machine's time zone, so each is given as its day in India.
    const txns = entries.flatMap(({ data }) => {
      const date = local(data.date);
      return date ? [{ ...data, date } as unknown as LedgerTxn] : [];
    });
    return accountPositions(accounts, balancesAt(buildLedgers(accounts, txns), now), (account) => limitOn(account.data.drawingPower, now)).map(({ account: { id, data }, cc, figure, limit, available, pct }) => ({
      id,
      href: '/bank-balance',
      scope: {},
      values: filled({
        account: text(data.shortName) ?? text(data.bankName), bank: text(data.bankName), kind: cc ? 'Cash Credit' : 'Current Account', status: text(data.status),
        balance: cc ? null : num(figure), utilised: cc ? num(figure) : null, limit: cc ? num(limit) : null, available: num(available), utilised_percent: cc && limit > 0 ? num(pct) : null,
      }),
    }));
  },
  visible: () => () => true,
};

/** Each kind of entry has its own page and right; the reports list all three. */
const BANK_PAGES: Record<string, string> = { Payment: `${BANK}.Expenses`, Receipt: `${BANK}.Receipts`, Transfer: `${BANK}.Internal Transaction` };

const bankEntries: DataSource = {
  id: 'bank_entries',
  module: BANK,
  title: 'Bank payments, receipts and transfers',
  about: 'Every entry in the company\'s bank accounts: money paid out (Payment, bank charges included), money received (Receipt) and moves between own accounts (Transfer). Use for "paid to <party>", "received this month", "UTR of <payment>". Always filter by kind before adding up.',
  name: 'description',
  fields: [
    { key: 'kind', label: 'Kind', type: 'text', values: ['Payment', 'Receipt', 'Transfer'] },
    { key: 'date', label: 'Date', type: 'date', about: 'For a cheque, the date on it' },
    { key: 'account', label: 'Bank account', type: 'text', about: 'For a transfer, the account it left' },
    { key: 'to_account', label: 'To account', type: 'text', about: 'Transfers only' },
    { key: 'party', label: 'Party', type: 'text', about: 'Who was paid, or who paid. Older payments name them only in the description' },
    { key: 'description', label: 'Description', type: 'text' },
    { key: 'amount', label: 'Amount', type: 'money' },
    { key: 'department', label: 'Department', type: 'text', about: 'Payments since 24 Dec 2026' },
    { key: 'project', label: 'Project', type: 'text', about: 'Payments since 24 Dec 2026' },
    { key: 'receipt_type', label: 'Receipt type', type: 'text' },
    { key: 'method', label: 'Method', type: 'text', about: 'Cheque, RTGS, NEFT, Bank Charges…' },
    { key: 'reference', label: 'UTR or cheque number', type: 'list' },
    { key: 'reception_no', label: 'Requisition reception number', type: 'text' },
    { key: 'voucher_no', label: 'Voucher number', type: 'text' },
    { key: 'cleared_on', label: 'Cleared by the bank on', type: 'date' },
    { key: 'post_dated', label: 'Dated after today', type: 'yesno', about: 'The bank has not moved this money yet; the registers leave it out of their totals' },
  ],
  brief: ['kind', 'date', 'account', 'to_account', 'party', 'description', 'amount', 'method', 'reference', 'voucher_no', 'post_dated'],
  open: (viewer) => bankReports(viewer) || Object.values(BANK_PAGES).some((page) => viewer.can('View', page)),
  async load(read, today) {
    const [docs, account, department, project] = await Promise.all([
      read.all('bankExpenses', [
        'date', 'accountId', 'description', 'amount', 'type', 'isContra', 'contraId', 'paymentRequestRefNo', 'utrNumber', 'paymentMethod', 'paymentRefNo', 'bankPaymentId', 'departmentId', 'departmentName',
        'projectId', 'projectName', 'partyName', 'billCollectionId', 'voucherNo', 'clearedDate', 'transferMode', 'receiptType', 'payerName',
      ]),
      accountNames(read),
      namesOf(read, 'departments'),
      namesOf(read, 'projects', 'projectName'),
    ]);
    // An entry without a readable date is in no list and no balance.
    const entries = docs.flatMap(({ id, data }) => { const date = day(data.date); return date ? [{ id, data, date }] : []; });
    // A transfer is two legs sharing a contraId, and one row; the Transfers page leaves out one that lost a leg.
    const legs = new Map(entries.filter(({ data }) => data.isContra === true && data.type === 'Credit').map((leg) => [text(leg.data.contraId), leg]));
    return entries.flatMap(({ id, data, date }) => {
      const transfer = data.isContra === true;
      const into = transfer && data.type === 'Debit' && text(data.contraId) ? legs.get(text(data.contraId)) : undefined;
      if (transfer ? !into : data.type !== 'Debit' && data.type !== 'Credit') return [];
      const kind = transfer ? 'Transfer' : data.type === 'Debit' ? 'Payment' : 'Receipt';
      const voucherId = text(data.bankPaymentId);
      const paid = payeeAndWork({ partyName: text(data.partyName) ?? '', description: text(data.description) ?? '' });
      return [{
        id: transfer ? text(data.contraId)! : id,
        href: transfer ? '/bank-balance/internal-transaction' : kind === 'Receipt' ? '/bank-balance/receipts' : voucherId ? voucherHref(voucherId) : '/bank-balance/expenses',
        scope: { kind },
        values: filled({
          kind, date, account: account(data.accountId), to_account: into ? account(into.data.accountId) : null,
          party: kind === 'Payment' ? text(paid.payee) : kind === 'Receipt' ? text(payerOf({ payerName: text(data.payerName) ?? '', billCollectionId: text(data.billCollectionId) ?? '', description: text(data.description) ?? '' })) : null,
          description: kind === 'Payment' ? text(paid.work) : text(data.description) ?? text(into?.data.description), amount: num(data.amount),
          department: department(data.departmentId) ?? text(data.departmentName), project: project(data.projectId) ?? text(data.projectName), receipt_type: text(data.receiptType),
          method: text(data.paymentMethod) ?? text(data.transferMode), reference: [...new Set([data.utrNumber, data.paymentRefNo].flatMap((ref) => text(ref) ?? []))],
          reception_no: text(data.paymentRequestRefNo), voucher_no: text(data.voucherNo), cleared_on: day(data.clearedDate), post_dated: date > today,
        }),
      }];
    });
  },
  visible(viewer) {
    const all = bankReports(viewer);
    const kinds = Object.keys(BANK_PAGES).filter((kind) => viewer.can('View', BANK_PAGES[kind]!));
    return ({ scope }) => all || kinds.includes(scope.kind as string);
  },
};

const bankVouchers: DataSource = {
  id: 'bank_vouchers',
  module: BANK,
  title: 'Payment vouchers and cheques',
  about: 'One row per cheque, transfer or demand draft issued, as the Cheque Register shows it: who it pays, its date, and whether it has cleared. Use for "status of cheque <no>", "post-dated cheques", "uncleared cheques".',
  name: 'voucher_no',
  fields: [
    { key: 'voucher_no', label: 'Voucher number', type: 'text' },
    { key: 'mode', label: 'Mode', type: 'text', about: 'Cheque, e-Cheque, RTGS, NEFT, IMPS, Demand Draft…' },
    { key: 'cheque_no', label: 'Cheque, DD or batch number', type: 'text' },
    { key: 'dated', label: 'Date on it', type: 'date', about: 'The balance moves on this day' },
    { key: 'issued_on', label: 'Entered on', type: 'date' },
    { key: 'account', label: 'Drawn on', type: 'text' },
    { key: 'payees', label: 'Payees', type: 'list', about: 'Not known for a cancelled or bounced voucher' },
    { key: 'reception_nos', label: 'Requisitions it pays', type: 'list', about: 'Reception numbers' },
    { key: 'amount', label: 'Amount', type: 'money' },
    { key: 'status', label: 'Status', type: 'text', values: ['Issued', 'Post-dated', 'Stale', 'Cleared', 'Cancelled', 'Bounced'], about: 'Issued, Post-dated and Stale have not cleared; Stale is over three months old, so the bank will refuse it' },
    { key: 'cleared_on', label: 'Cleared on', type: 'date' },
    { key: 'closed_on', label: 'Cancelled or bounced on', type: 'date' },
    { key: 'closed_reason', label: 'Why it was cancelled or bounced', type: 'text' },
    { key: 'utrs', label: 'UTRs', type: 'list' },
    { key: 'reissue_of', label: 'Issued in place of voucher', type: 'text' },
  ],
  brief: ['voucher_no', 'mode', 'cheque_no', 'dated', 'account', 'payees', 'amount', 'status', 'cleared_on'],
  open: (viewer) => viewer.can('View', `${BANK}.Expenses`),
  async load(read, today) {
    // The payees come from the ledger: a voucher's own lines also hold each payee's bank details.
    const [docs, entries, account] = await Promise.all([
      read.all('bankPayments', ['voucherNo', 'mode', 'accountId', 'instrumentNo', 'instrumentDate', 'issueDate', 'total', 'status', 'clearedDate', 'closedAt', 'closedReason', 'reissueOfNo']),
      read.all('bankExpenses', ['bankPaymentId', 'partyName', 'description', 'paymentRequestRefNo', 'utrNumber']),
      accountNames(read),
    ]);
    const paid = new Map<string, { payees: Set<string>; receptions: Set<string>; utrs: Set<string> }>();
    for (const { data } of entries) {
      const voucherId = text(data.bankPaymentId);
      if (!voucherId) continue;
      const on = paid.get(voucherId) ?? { payees: new Set(), receptions: new Set(), utrs: new Set() };
      // Before payees were stored, the entry only read "PAYEE — work".
      const payee = text(data.partyName) ?? text(text(data.description)?.split(' — ')[0]);
      const reception = text(data.paymentRequestRefNo);
      const utr = text(data.utrNumber);
      if (payee) on.payees.add(payee);
      if (reception) on.receptions.add(reception);
      if (utr) on.utrs.add(utr);
      paid.set(voucherId, on);
    }
    return docs.map(({ id, data }) => {
      const on = paid.get(id);
      const dated = day(data.instrumentDate);
      return {
        id,
        href: voucherHref(id),
        scope: {},
        values: filled({
          voucher_no: text(data.voucherNo), mode: text(data.mode), cheque_no: text(data.instrumentNo), dated, issued_on: day(data.issueDate), account: account(data.accountId),
          payees: [...(on?.payees ?? [])], reception_nos: [...(on?.receptions ?? [])], amount: num(data.total),
          status: dated ? displayStatus({ status: data.status as VoucherStatus, instrumentDate: dated, mode: text(data.mode) ?? '' }, today) : text(data.status),
          cleared_on: day(data.clearedDate), closed_on: day(data.closedAt), closed_reason: text(data.closedReason), utrs: [...(on?.utrs ?? [])], reissue_of: text(data.reissueOfNo),
        }),
      };
    });
  },
  visible: () => () => true,
};

/* ── Site Fund Request and Site Fund Requisition 2: one form and one workflow, two registers ─── */

interface SiteFundModule {
  id: string;
  module: string;
  title: string;
  about: string;
  collection: string;
  href: string;
  /** The rows of a project are also seen by its people here (Settings › Project Access). */
  projectAccess?: string;
  seesAll(viewer: DataViewer): boolean;
}

const siteFund = (fund: SiteFundModule): DataSource => ({
  id: fund.id,
  module: fund.module,
  title: fund.title,
  about: `${fund.about} Its expense_no is request_no in expense_requests, which says whether it is paid.`,
  name: 'request_no',
  fields: [
    { key: 'request_no', label: 'Request number', type: 'text' },
    { key: 'date', label: 'Date', type: 'date' },
    { key: 'project', label: 'Project', type: 'text' },
    { key: 'department', label: 'Department', type: 'text' },
    { key: 'raised_by', label: 'Raised by', type: 'text' },
    { key: 'party', label: 'Party', type: 'text' },
    { key: 'description', label: 'Description', type: 'text' },
    { key: 'amount', label: 'Amount', type: 'money' },
    { key: 'status', label: 'Status', type: 'text', values: ['Pending', 'In Progress', 'Needs Review', 'Completed', 'Rejected'], about: 'Of its approval, not of its payment' },
    { key: 'open', label: 'Still in approval', type: 'yesno' },
    { key: 'step', label: 'Step now', type: 'text' },
    { key: 'waiting_with', label: 'Waiting with', type: 'list' },
    { key: 'deadline', label: 'Step deadline', type: 'date' },
    { key: 'days_left', label: 'Days left', type: 'number', about: 'To the step deadline; negative when it is overdue' },
    { key: 'expense_no', label: 'Expense request number', type: 'text' },
    { key: 'reception_no', label: 'Reception number', type: 'text' },
    { key: 'reception_date', label: 'Reception date', type: 'date' },
  ],
  brief: ['request_no', 'date', 'project', 'party', 'amount', 'status', 'step', 'waiting_with', 'days_left', 'expense_no'],
  // Its raiser and the people of its step need no right in the module.
  open: () => true,
  async load(read, today) {
    const [docs, access, expenses, project, department, person] = await Promise.all([
      read.all(fund.collection, [
        'requisitionId', 'date', 'projectId', 'departmentId', 'raisedBy', 'raisedById', 'partyName', 'description', 'amount', 'status', 'stage', 'assignees', 'deadline', 'expenseRequestNo',
      ]),
      fund.projectAccess ? read.all(fund.projectAccess, ['centralProjectId', 'status', 'assignedPersonId', 'altUserId', 'viewerId']) : [],
      read.all('expenseRequests', ['requestNo', 'receptionNo', 'receptionDate']),
      namesOf(read, 'projects', 'projectName'),
      namesOf(read, 'departments'),
      namesOf(read, 'users'),
    ]);
    const members = new Map<string, string[]>();
    for (const { data } of access) {
      const projectId = text(data.centralProjectId);
      if (projectId && data.status === 'Active') members.set(projectId, [...(members.get(projectId) ?? []), ...list([data.assignedPersonId, data.altUserId, data.viewerId])]);
    }
    const expenseOf = new Map(expenses.map(({ data }) => [text(data.requestNo), data]));
    return docs.map(({ id, data }) => {
      const open = data.status !== 'Completed' && data.status !== 'Rejected';
      const waiting = open ? list(data.assignees) : [];
      const deadline = open ? day(data.deadline) : null;
      const expense = text(data.expenseRequestNo) ? expenseOf.get(text(data.expenseRequestNo)) : undefined;
      return {
        id,
        href: fund.href,
        scope: { people: [...list([data.raisedById]), ...waiting, ...(members.get(text(data.projectId) ?? '') ?? [])] },
        values: filled({
          request_no: text(data.requisitionId), date: day(data.date), project: project(data.projectId), department: department(data.departmentId), raised_by: person(data.raisedById) ?? text(data.raisedBy),
          party: text(data.partyName), description: text(data.description), amount: num(data.amount), status: text(data.status), open, step: open ? text(data.stage) : null,
          waiting_with: namesIn(waiting, person), deadline, days_left: daysLeft(deadline, today),
          expense_no: text(data.expenseRequestNo), reception_no: text(expense?.receptionNo), reception_date: day(expense?.receptionDate),
        }),
      };
    });
  },
  visible(viewer) {
    const all = fund.seesAll(viewer);
    return ({ scope }) => all || list(scope.people).includes(viewer.userId);
  },
});

const siteFundRequests = siteFund({
  id: 'site_fund_requests',
  module: 'Site Fund Request',
  title: 'Site fund requests',
  about: 'Money a site asks head office for, in the Site Fund Request module: its approval step and who has it. Use for "status of site fund request <no>", as well as site_fund_requisitions.',
  collection: 'siteFundRequests',
  href: '/site-fund-request/requests',
  projectAccess: 'siteFundRequestProjects',
  // The shell lets in View Module or a page's View; View All alone opens nothing.
  seesAll: (viewer) =>
    viewer.can('View All', 'Site Fund Request.Requests') && (viewer.can('View Module', 'Site Fund Request') || viewer.can('View', 'Site Fund Request.Requests')),
});

const siteFundRequisitions = siteFund({
  id: 'site_fund_requisitions',
  module: 'Site Fund Requisition 2',
  title: 'Site fund requisitions',
  about: 'Money a site asks head office for, in the Site Fund Requisition 2 module: its approval step and who has it. Use for "status of site fund requisition <no>", as well as site_fund_requests.',
  collection: 'requisitions',
  href: '/site-fund-requisition-2/requests',
  // The register opens on one's own; View All lifts that (its older name first), and the summary report lists every one.
  seesAll: (viewer) =>
    viewer.can('View All', 'Site Fund Requisition') || viewer.can('View All', 'Site Fund Requisition 2.Requests') || viewer.can('View', 'Site Fund Requisition 2.Reports.Site Fund Summary'),
});

/* ── Site Account Statement ──────────────────────────────────────────────────────────────────── */

const SAS = 'Site Account Statement';

interface SiteProject {
  name: string | null;
  inCharge: string | null;
  status: string | null;
  enabled: boolean;
  people: string[];
}

/** The site projects, each with the people attached to it: primary, alternate and viewer (firestore.rules sasMember). */
async function siteProjects(read: Reader): Promise<Map<string, SiteProject>> {
  const docs = await read.all('siteAccountProjects', ['projectName', 'enabledForSiteAccount', 'status', 'assignedPersonId', 'assignedPersonName', 'altUserId', 'viewerId']);
  return new Map(docs.map(({ id, data }) => {
    const enabled = flag(data.enabledForSiteAccount);
    return [id, {
      name: text(data.projectName), inCharge: text(data.assignedPersonName), status: text(data.status), enabled,
      // The pages list only enabled projects to the people attached to them.
      people: enabled ? list([data.assignedPersonId, data.altUserId, data.viewerId]) : [],
    }];
  }));
}

/** All Projects lifts the project limit; `pages` are the ones that list these rows to somebody attached to no project. */
const siteRows = (viewer: DataViewer, pages: readonly string[]) => {
  const all = viewer.can('View', `${SAS}.All Projects`) && (pages.length === 0 || pages.some((page) => viewer.can('View', `${SAS}.${page}`)));
  return ({ scope }: { scope: Record<string, unknown> }) => all || list(scope.people).includes(viewer.userId);
};

const siteBalances: DataSource = {
  id: 'site_account_balances',
  module: SAS,
  title: 'Site accounts: received, spent and balance',
  about: 'One row per site project with the money it has received, what it has spent and what is in hand, from the start to today. Use for "balance with <site>", "how much has <site> spent". For a month or a category use site_expenses and site_receipts.',
  name: 'project',
  fields: [
    { key: 'project', label: 'Site project', type: 'text' },
    { key: 'in_charge', label: 'Person in charge', type: 'text' },
    { key: 'status', label: 'Status', type: 'text', values: ['Active', 'Inactive'] },
    { key: 'received', label: 'Received', type: 'money' },
    { key: 'spent', label: 'Spent', type: 'money' },
    { key: 'balance', label: 'Balance in hand', type: 'money', about: 'Received less spent; negative when the site has spent more than it received' },
    { key: 'last_received', label: 'Money last received', type: 'date' },
    { key: 'last_spent', label: 'Last expense', type: 'date' },
  ],
  brief: ['project', 'in_charge', 'status', 'received', 'spent', 'balance', 'last_received', 'last_spent'],
  // Being attached to a site project is the right to see it, in all three of these.
  open: () => true,
  async load(read) {
    const [projects, receipts, expenses] = await Promise.all([
      siteProjects(read),
      read.all('siteAccountPayments', ['projectId', 'receivedAmount', 'receiptDate']),
      read.all('siteAccountExpenses', ['projectId', 'expenseAmount', 'expenseDate']),
    ]);
    const sums = (docs: typeof receipts, amount: string, date: string) => {
      const found = new Map<unknown, { total: number; last: string | null }>();
      for (const { data } of docs) {
        const on = day(data[date]);
        const so = found.get(data.projectId) ?? { total: 0, last: null };
        found.set(data.projectId, { total: so.total + (num(data[amount]) ?? 0), last: on && (!so.last || on > so.last) ? on : so.last });
      }
      return found;
    };
    const received = sums(receipts, 'receivedAmount', 'receiptDate');
    const spent = sums(expenses, 'expenseAmount', 'expenseDate');
    return [...projects].filter(([, project]) => project.enabled).map(([id, project]) => {
      const into = received.get(id);
      const out = spent.get(id);
      return {
        id,
        href: '/site-account-statement',
        scope: { people: project.people },
        values: filled({
          project: project.name, in_charge: project.inCharge, status: project.status,
          received: num(into?.total ?? 0), spent: num(out?.total ?? 0), balance: num((into?.total ?? 0) - (out?.total ?? 0)), last_received: into?.last, last_spent: out?.last,
        }),
      };
    });
  },
  visible: (viewer) => siteRows(viewer, []),
};

const siteExpenses: DataSource = {
  id: 'site_expenses',
  module: SAS,
  title: 'Site expenses',
  about: 'Every expense a site recorded in Site Account Statement: category, who spent it, the party and bill. Use for "site expenses this month", "spent on <category>", "bill <no>". Not the same as expense_requests, which head office pays.',
  name: 'party',
  fields: [
    { key: 'date', label: 'Date', type: 'date' },
    { key: 'project', label: 'Site project', type: 'text' },
    { key: 'category', label: 'Category', type: 'text' },
    { key: 'sub_category', label: 'Sub-category', type: 'text' },
    { key: 'narration', label: 'Narration', type: 'text' },
    { key: 'party', label: 'Vendor or party', type: 'text' },
    { key: 'bill_no', label: 'Bill number', type: 'text' },
    { key: 'gst_bill', label: 'GST bill', type: 'yesno' },
    { key: 'amount', label: 'Amount', type: 'money' },
    { key: 'mode', label: 'Payment mode', type: 'text' },
    { key: 'spent_by', label: 'Spent by', type: 'text' },
    { key: 'vehicle', label: 'Vehicle', type: 'text', about: 'Fuel expenses only' },
    { key: 'recorded_by', label: 'Recorded by', type: 'text' },
  ],
  brief: ['date', 'project', 'category', 'sub_category', 'narration', 'party', 'bill_no', 'amount', 'mode', 'spent_by'],
  open: () => true,
  async load(read) {
    const [docs, projects] = await Promise.all([
      read.all('siteAccountExpenses', [
        'projectId', 'projectName', 'expenseDate', 'expenseCategory', 'expenseSubCategory', 'narration', 'vendorPartyName', 'billNo', 'isGstBill', 'expenseAmount', 'paymentMode', 'expensedBy',
        'vehicleNumber', 'createdByName',
      ]),
      siteProjects(read),
    ]);
    return docs.map(({ id, data }) => {
      const project = projects.get(text(data.projectId) ?? '');
      return {
        id,
        href: '/site-account-statement/expenses',
        scope: { people: project?.people ?? [] },
        values: filled({
          date: day(data.expenseDate), project: project?.name ?? text(data.projectName), category: text(data.expenseCategory), sub_category: text(data.expenseSubCategory),
          narration: text(data.narration), party: text(data.vendorPartyName), bill_no: text(data.billNo), gst_bill: flag(data.isGstBill), amount: num(data.expenseAmount), mode: text(data.paymentMode),
          spent_by: text(data.expensedBy), vehicle: text(data.vehicleNumber), recorded_by: text(data.createdByName),
        }),
      };
    });
  },
  visible: (viewer) => siteRows(viewer, ['Expenses', 'Reports']),
};

const siteReceipts: DataSource = {
  id: 'site_receipts',
  module: SAS,
  title: 'Money received by sites',
  about: 'Every amount a site recorded as received (Payments Received in Site Account Statement). Use for "how much was sent to <site>", "when did <site> last get money".',
  name: 'project',
  fields: [
    { key: 'date', label: 'Date', type: 'date' },
    { key: 'project', label: 'Site project', type: 'text' },
    { key: 'in_charge', label: 'Person in charge of the site', type: 'text' },
    { key: 'amount', label: 'Amount received', type: 'money' },
    { key: 'mode', label: 'Payment mode', type: 'text' },
    { key: 'reference', label: 'Reference number', type: 'text' },
    { key: 'received_by', label: 'Received by', type: 'text' },
    { key: 'recorded_by', label: 'Recorded by', type: 'text' },
  ],
  brief: ['date', 'project', 'amount', 'mode', 'reference', 'received_by'],
  open: () => true,
  async load(read) {
    const [docs, projects] = await Promise.all([
      read.all('siteAccountPayments', ['projectId', 'projectName', 'receiptDate', 'receivedAmount', 'paymentMode', 'referenceNo', 'receivedBy', 'createdByName']),
      siteProjects(read),
    ]);
    return docs.map(({ id, data }) => {
      const project = projects.get(text(data.projectId) ?? '');
      return {
        id,
        href: '/site-account-statement/payments',
        scope: { people: project?.people ?? [] },
        values: filled({
          date: day(data.receiptDate), project: project?.name ?? text(data.projectName), in_charge: project?.inCharge, amount: num(data.receivedAmount), mode: text(data.paymentMode),
          reference: text(data.referenceNo), received_by: text(data.receivedBy), recorded_by: text(data.createdByName),
        }),
      };
    });
  },
  visible: (viewer) => siteRows(viewer, ['Payments', 'Reports']),
};

export const MONEY_SOURCES: readonly DataSource[] = [
  expenseRequests, dailyRequisitions, bankAccounts, bankEntries, bankVouchers, siteFundRequests, siteFundRequisitions, siteBalances, siteExpenses, siteReceipts,
];
