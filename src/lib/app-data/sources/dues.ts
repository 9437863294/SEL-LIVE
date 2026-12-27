/** Insurance (with licences), Recurring Payments and Loan: what falls due, and where each payment stands. */

import {
  PERSONAL_STATE_LABEL, PROJECT_STATE_LABEL, personalNextDue, personalPolicyState, personalStateLabel, policyCoverType, projectPolicyState,
} from '../../insurance.ts';
import { LICENCE_STATE_LABEL, applyBy, isLicenceTracked, licenceExpiry, licenceNeedsAction, licenceState } from '../../insurance-licences.ts';
import { CONCLUDED_PAYMENT_STATUSES, obligationAmountOf, outstandingAmountOf } from '../../recurring-payments-obligation.ts';
import type { PaymentObligation } from '../../recurring-payments.ts';
import { at, day, dayOfLocal, daysLeft, filled, flag, list, local, namesIn, namesOf, num, parentId, text } from '../kit.ts';
import type { DataSource, DataViewer } from '../types.ts';

const DAYS_LEFT = { key: 'days_left', label: 'Days left', type: 'number', about: 'Days from today to the due date; negative when it has passed' } as const;

/* ── Insurance ───────────────────────────────────────────────────────────────────────────────── */

const personalPolicies: DataSource = {
  id: 'personal_policies',
  module: 'Insurance',
  title: 'Personal insurance policies',
  about: 'Life, health, motor and other policies of people (directors, family, staff): premium, next due date, maturity. Use for "insurance due", "premium due", "policy of <person>".',
  name: 'policy',
  fields: [
    { key: 'policy', label: 'Policy', type: 'text' },
    { key: 'policy_no', label: 'Policy number', type: 'text' },
    { key: 'insured_person', label: 'Insured person', type: 'text' },
    { key: 'company', label: 'Insurance company', type: 'text' },
    { key: 'category', label: 'Category', type: 'text' },
    { key: 'premium', label: 'Premium', type: 'money' },
    { key: 'sum_insured', label: 'Sum insured', type: 'money' },
    { key: 'paid_every', label: 'Premium frequency', type: 'text' },
    { key: 'next_due', label: 'Next due date', type: 'date', about: 'Next unpaid premium, or the renewal date for health and motor. Empty when nothing more is due' },
    DAYS_LEFT,
    { key: 'status', label: 'Status', type: 'text', values: Object.values(PERSONAL_STATE_LABEL), about: 'Standing today, as the Insurance screens show it' },
    { key: 'needs_payment', label: 'In force and has a due date', type: 'yesno', about: 'Use this with next_due for "what is due"' },
    { key: 'maturity_date', label: 'Maturity date', type: 'date', about: 'Life and savings policies only' },
    { key: 'last_paid', label: 'Last premium date', type: 'date' },
    { key: 'auto_debit', label: 'Auto debit', type: 'yesno' },
  ],
  brief: ['policy', 'policy_no', 'insured_person', 'company', 'premium', 'next_due', 'days_left', 'status'],
  open: (viewer) => viewer.can('View', 'Insurance.Personal Insurance'),
  async load(read, today) {
    const docs = await read.all('insurance_policies', [
      'insured_person', 'policy_no', 'insurance_company', 'policy_category', 'policy_name', 'premium', 'sum_insured', 'payment_type', 'due_date', 'date_of_maturity',
      'date_of_comm', 'last_premium_date', 'auto_debit', 'status', 'tenure', 'grace_period_days', 'cover_type', 'cover_from', 'cover_until',
    ]);
    return docs.map(({ id, data }) => {
      const policy = {
        ...data,
        due_date: local(data.due_date), date_of_maturity: local(data.date_of_maturity), date_of_comm: local(data.date_of_comm),
        cover_from: local(data.cover_from), cover_until: local(data.cover_until),
      } as Parameters<typeof personalPolicyState>[0];
      const state = personalPolicyState(policy, local(today)!);
      const renewable = policyCoverType(policy) === 'renewal';
      const inForce = ['active', 'due-soon', 'grace', 'lapsed'].includes(state);
      const due = inForce ? dayOfLocal(personalNextDue(policy)) : null;
      return {
        id,
        href: `/insurance/personal/${id}`,
        scope: {},
        values: filled({
          policy: text(data.policy_name) ?? text(data.policy_category) ?? text(data.policy_no),
          policy_no: text(data.policy_no), insured_person: text(data.insured_person), company: text(data.insurance_company), category: text(data.policy_category),
          premium: num(data.premium), sum_insured: num(data.sum_insured), paid_every: text(data.payment_type),
          next_due: due, days_left: daysLeft(due, today), status: personalStateLabel(state, renewable), needs_payment: due !== null,
          maturity_date: renewable ? null : day(data.date_of_maturity), last_paid: day(data.last_premium_date), auto_debit: flag(data.auto_debit),
        }),
      };
    });
  },
  visible: () => () => true,
};

const projectPolicies: DataSource = {
  id: 'project_policies',
  module: 'Insurance',
  title: 'Project and property insurance policies',
  about: 'Policies on projects, sites and properties: premium, cover end date, renewal due. Use for "insurance due" and "renewals due" as well as personal_policies.',
  name: 'asset',
  fields: [
    { key: 'asset', label: 'Project or property', type: 'text' },
    { key: 'asset_type', label: 'Type', type: 'text', values: ['Project', 'Property'] },
    { key: 'policy_no', label: 'Policy number', type: 'text' },
    { key: 'company', label: 'Insurance company', type: 'text' },
    { key: 'category', label: 'Category', type: 'text' },
    { key: 'premium', label: 'Premium', type: 'money' },
    { key: 'sum_insured', label: 'Sum insured', type: 'money' },
    { key: 'cover_from', label: 'Cover starts', type: 'date' },
    { key: 'insured_until', label: 'Insured until', type: 'date', about: 'The renewal is due by this date' },
    DAYS_LEFT,
    { key: 'status', label: 'Status', type: 'text', values: Object.values(PROJECT_STATE_LABEL) },
    { key: 'needs_renewal', label: 'Can fall due for renewal', type: 'yesno', about: 'False for policies closed or marked not required' },
  ],
  brief: ['asset', 'policy_no', 'company', 'category', 'premium', 'insured_until', 'days_left', 'status'],
  open: (viewer) => viewer.can('View', 'Insurance.Project Insurance'),
  async load(read, today) {
    const docs = await read.all('project_insurance_policies', [
      'assetId', 'assetName', 'assetType', 'policy_no', 'insurance_company', 'policy_category', 'premium', 'sum_insured', 'insurance_start_date', 'insured_until', 'status',
    ]);
    return docs.map(({ id, data }) => {
      const state = projectPolicyState({ status: data.status as string, insured_until: local(data.insured_until) }, local(today)!);
      const until = day(data.insured_until);
      const live = state !== 'closed' && state !== 'not-required';
      return {
        id,
        href: `/insurance/project/policy/${id}`,
        scope: {},
        values: filled({
          asset: text(data.assetName), asset_type: text(data.assetType), policy_no: text(data.policy_no), company: text(data.insurance_company), category: text(data.policy_category),
          premium: num(data.premium), sum_insured: num(data.sum_insured), cover_from: day(data.insurance_start_date), insured_until: until,
          days_left: live ? daysLeft(until, today) : null, status: PROJECT_STATE_LABEL[state], needs_renewal: live && until !== null,
        }),
      };
    });
  },
  visible: () => () => true,
};

const licences: DataSource = {
  id: 'licences',
  module: 'Insurance',
  title: 'Licences and registrations',
  about: 'Labour licence, BOCW, factory licence, fire NOC, EPF, ESI and other statutory licences by project or property: number, validity, workers permitted, renewal due or applied for. Use for "labour licence of <project>", "licence expired", "licences due for renewal".',
  name: 'licence_type',
  fields: [
    { key: 'licence_type', label: 'Licence type', type: 'text' },
    { key: 'licence_no', label: 'Licence number', type: 'text' },
    { key: 'applies_to', label: 'Project, property or whole company', type: 'text' },
    { key: 'held_by', label: 'Held by', type: 'text' },
    { key: 'authority', label: 'Issuing authority', type: 'text' },
    { key: 'state', label: 'State', type: 'text' },
    { key: 'valid_from', label: 'Valid from', type: 'date' },
    { key: 'valid_until', label: 'Valid until', type: 'date', about: 'Empty for a registration that does not expire' },
    { key: 'apply_by', label: 'Apply for renewal by', type: 'date' },
    DAYS_LEFT,
    { key: 'status', label: 'Status', type: 'text', values: Object.values(LICENCE_STATE_LABEL) },
    { key: 'needs_renewal', label: 'Renewal still to be applied for', type: 'yesno', about: 'Inside its renewal window or expired, with no application made in time' },
    { key: 'applied_on', label: 'Renewal applied on', type: 'date' },
    { key: 'workers_permitted', label: 'Workers permitted', type: 'number' },
    { key: 'workers_deployed', label: 'Workers deployed', type: 'number' },
    { key: 'fee', label: 'Licence fee', type: 'money' },
    { key: 'deposit', label: 'Security deposit', type: 'money' },
  ],
  brief: ['licence_type', 'licence_no', 'applies_to', 'valid_until', 'days_left', 'status'],
  open: (viewer) => viewer.can('View', 'Insurance.Licences'),
  async load(read, today) {
    const docs = await read.all('insuranceLicences', [
      'licence_type', 'licence_no', 'scope_name', 'held_by', 'authority', 'state', 'valid_from', 'valid_until', 'no_expiry', 'renew_before_days', 'status',
      'application', 'workers_permitted', 'workers_deployed', 'licence_fee', 'security_deposit',
    ]);
    return docs.map(({ id, data }) => {
      const applied = (data.application as { applied_on?: unknown } | null | undefined)?.applied_on;
      const licence = {
        status: data.status as string, valid_from: local(data.valid_from), valid_until: local(data.valid_until), no_expiry: data.no_expiry === true, renew_before_days: num(data.renew_before_days),
        application: applied ? { applied_on: local(applied) } : null,
      };
      const state = licenceState(licence, local(today)!);
      const until = dayOfLocal(licenceExpiry(licence));
      const live = isLicenceTracked(licence);
      return {
        id,
        href: `/insurance/licences/${id}`,
        scope: {},
        values: filled({
          licence_type: text(data.licence_type), licence_no: text(data.licence_no), applies_to: text(data.scope_name), held_by: text(data.held_by),
          authority: text(data.authority), state: text(data.state), valid_from: day(data.valid_from), valid_until: until, apply_by: live ? dayOfLocal(applyBy(licence)) : null,
          days_left: live ? daysLeft(until, today) : null, status: LICENCE_STATE_LABEL[state], needs_renewal: licenceNeedsAction(state), applied_on: day(applied),
          workers_permitted: num(data.workers_permitted), workers_deployed: num(data.workers_deployed), fee: num(data.licence_fee), deposit: num(data.security_deposit),
        }),
      };
    });
  },
  visible: () => () => true,
};

/* ── Recurring Payments ──────────────────────────────────────────────────────────────────────── */

const RP = 'Recurring Payments';
const rpModuleUser = (viewer: DataViewer) =>
  viewer.can('View Module', RP) && viewer.can('View', `${RP}.Payments`);

/** Everybody a payment names; being one of them is enough to see it. */
const RP_PEOPLE = ['assignedTo', 'backupAssignedTo', 'verifierId', 'approverId', 'accountsProcessorId'] as const;

const recurringPayments: DataSource = {
  id: 'recurring_payments',
  module: RP,
  title: 'Recurring payments (each bill)',
  about: 'One row per bill that repeats: rent, internet, electricity, subscriptions, AMC. Due date, amount, how much is still owed, which step it is at, and its place in Expenses and Daily Requisition. Use for "payments due", "overdue bills", "status of the <vendor> bill".',
  name: 'title',
  fields: [
    { key: 'title', label: 'Payment', type: 'text' },
    { key: 'vendor', label: 'Vendor', type: 'text' },
    { key: 'category', label: 'Category', type: 'text' },
    { key: 'project', label: 'Project', type: 'text' },
    { key: 'department', label: 'Department', type: 'text' },
    { key: 'bill_no', label: 'Bill number', type: 'text' },
    { key: 'period_from', label: 'Billing period from', type: 'date' },
    { key: 'period_to', label: 'Billing period to', type: 'date' },
    { key: 'due_date', label: 'Due date', type: 'date' },
    { ...DAYS_LEFT, about: 'Days to the due date, only while money is still owed; negative when it has passed' },
    { key: 'amount', label: 'Amount', type: 'money', about: 'The bill, or the expected amount before a bill comes' },
    { key: 'outstanding', label: 'Still to pay', type: 'money' },
    { key: 'paid', label: 'Paid', type: 'money' },
    { key: 'status', label: 'Status', type: 'text', about: 'Overdue once the due date and its grace days have passed unpaid' },
    { key: 'open', label: 'Still to be settled', type: 'yesno', about: 'False when paid, closed, cancelled, waived or rejected. Use with due_date for "what is due"' },
    { key: 'step', label: 'Workflow step now', type: 'text' },
    { key: 'waiting_with', label: 'Waiting with', type: 'list' },
    { key: 'expense_no', label: 'Expense request number', type: 'text' },
    { key: 'payment_stage', label: 'Place in Expenses and Daily Requisition', type: 'text' },
    { key: 'paid_on', label: 'Paid on', type: 'date' },
    { key: 'payment_reference', label: 'UTR, cheque or voucher', type: 'text' },
  ],
  brief: ['title', 'vendor', 'due_date', 'days_left', 'amount', 'outstanding', 'status', 'step', 'waiting_with', 'payment_stage'],
  // Somebody named on a payment sees that payment without holding the module (`visible` below).
  open: () => true,
  async load(read, today) {
    const [docs, person] = await Promise.all([
      read.all('paymentObligations', [
        'organizationId', 'title', 'vendorName', 'category', 'projectName', 'department', 'billNumber', 'billingPeriodStart', 'billingPeriodEnd', 'dueDate', 'overdueDate',
        'billAmount', 'expectedAmount', 'settledAmount', 'paidAmount', 'status', 'stage', 'currentStepId', 'assignees', 'approvalLevels', ...RP_PEOPLE,
        'expenseRequestNo', 'expense.requestNo', 'expense.label', 'expense.state', 'expense.paidOn', 'paymentDate', 'transactionReference', 'deleted',
      ]),
      namesOf(read, 'users'),
    ]);
    return docs.filter(({ data }) => data.deleted !== true).map(({ id, data }) => {
      const payment = data as unknown as PaymentObligation;
      const open = !CONCLUDED_PAYMENT_STATUSES.includes(payment.status);
      const due = day(data.dueDate);
      const last = day(data.overdueDate) ?? due;
      const live = at(data, 'expense.state');
      return {
        id,
        href: `/recurring-payments/payments/${id}`,
        scope: { organizationId: data.organizationId, people: [...RP_PEOPLE.map((key) => data[key]), ...list(data.assignees), ...list(data.approvalLevels)] },
        values: filled({
          title: text(data.title), vendor: text(data.vendorName), category: text(data.category), project: text(data.projectName), department: text(data.department),
          bill_no: text(data.billNumber), period_from: day(data.billingPeriodStart), period_to: day(data.billingPeriodEnd),
          due_date: due, days_left: open ? daysLeft(due, today) : null,
          amount: num(obligationAmountOf(payment)), outstanding: open ? num(outstandingAmountOf(payment)) : 0, paid: num(data.paidAmount),
          status: open && last !== null && last < today ? 'Overdue' : text(data.status), open,
          step: open && data.currentStepId ? text(data.stage) : null, waiting_with: open ? namesIn(data.assignees, person) : [],
          expense_no: text(at(data, 'expense.requestNo')) ?? text(data.expenseRequestNo),
          payment_stage: live === 'sent' ? text(at(data, 'expense.label')) ?? 'Raised in Expenses' : live === 'to-send' ? 'Approved, not yet raised in Expenses' : live === 'cancelled' ? 'Its requisition was cancelled' : null,
          paid_on: day(at(data, 'expense.paidOn')) ?? day(data.paymentDate), payment_reference: text(data.transactionReference),
        }),
      };
    });
  },
  visible(viewer) {
    const all = rpModuleUser(viewer);
    return (row) => row.scope.organizationId === viewer.organizationId && (all || (row.scope.people as unknown[]).includes(viewer.userId));
  },
};

/* ── Loan ────────────────────────────────────────────────────────────────────────────────────── */

const loans: DataSource = {
  id: 'loans',
  module: 'Loan',
  title: 'Loans',
  about: 'Each loan taken: lender, amount, EMI, how much is repaid and whether it is closed.',
  name: 'lender',
  fields: [
    { key: 'lender', label: 'Lender', type: 'text' },
    { key: 'loan_amount', label: 'Loan amount', type: 'money' },
    { key: 'emi', label: 'EMI', type: 'money' },
    { key: 'interest_rate', label: 'Interest rate %', type: 'number' },
    { key: 'months', label: 'Tenure in months', type: 'number' },
    { key: 'paid', label: 'Repaid so far', type: 'money' },
    { key: 'starts', label: 'Start date', type: 'date' },
    { key: 'ends', label: 'End date', type: 'date' },
    { key: 'kind', label: 'Kind', type: 'text', values: ['Loan', 'Investment'] },
    { key: 'status', label: 'Status', type: 'text', values: ['Active', 'Closed', 'Pre-closure Pending'] },
  ],
  brief: ['lender', 'loan_amount', 'emi', 'paid', 'ends', 'status'],
  open: (viewer) => viewer.can('View', 'Loan.Dashboard'),
  async load(read) {
    const docs = await read.all('loans', ['lenderName', 'loanAmount', 'emiAmount', 'interestRate', 'tenure', 'totalPaid', 'startDate', 'endDate', 'loanType', 'status']);
    return docs.map(({ id, data }) => ({
      id,
      href: `/loan/${id}`,
      scope: {},
      values: filled({
        lender: text(data.lenderName), loan_amount: num(data.loanAmount), emi: num(data.emiAmount), interest_rate: num(data.interestRate), months: num(data.tenure),
        paid: num(data.totalPaid), starts: day(data.startDate), ends: day(data.endDate), kind: text(data.loanType), status: text(data.status),
      }),
    }));
  },
  visible: () => () => true,
};

const loanEmis: DataSource = {
  id: 'loan_emis',
  module: 'Loan',
  title: 'Loan EMIs',
  about: 'Every instalment of every loan with its due date and whether it is paid. Use for "EMI due", "loan payment this month".',
  name: 'loan',
  fields: [
    { key: 'loan', label: 'Lender', type: 'text' },
    { key: 'emi_no', label: 'EMI number', type: 'number' },
    { key: 'due_date', label: 'Due date', type: 'date' },
    { ...DAYS_LEFT, about: 'Only for EMIs not paid; negative when overdue' },
    { key: 'emi', label: 'EMI amount', type: 'money' },
    { key: 'principal', label: 'Principal part', type: 'money' },
    { key: 'interest', label: 'Interest part', type: 'money' },
    { key: 'paid', label: 'Paid', type: 'money' },
    { key: 'status', label: 'Status', type: 'text', values: ['Paid', 'Pending', 'Overdue'] },
    { key: 'paid_on', label: 'Paid on', type: 'date' },
    { key: 'expense_no', label: 'Expense request number', type: 'text' },
  ],
  brief: ['loan', 'emi_no', 'due_date', 'days_left', 'emi', 'status'],
  open: (viewer) => viewer.can('View', 'Loan.Dashboard'),
  async load(read, today) {
    const [docs, lender] = await Promise.all([
      read.group('emis', ['emiNo', 'dueDate', 'emiAmount', 'principal', 'interest', 'paidAmount', 'status', 'paidAt', 'expenseRequestNo']),
      namesOf(read, 'loans', 'lenderName'),
    ]);
    return docs.filter(({ path }) => path.startsWith('loans/')).map(({ id, path, data }) => {
      const loanId = parentId(path);
      const due = day(data.dueDate);
      const paid = data.status === 'Paid';
      return {
        id: `${loanId}.${id}`,
        href: `/loan/${loanId}`,
        scope: {},
        values: filled({
          loan: lender(loanId), emi_no: num(data.emiNo), due_date: due, days_left: paid ? null : daysLeft(due, today), emi: num(data.emiAmount), principal: num(data.principal),
          interest: num(data.interest), paid: num(data.paidAmount), status: paid ? 'Paid' : due !== null && due < today ? 'Overdue' : 'Pending', paid_on: day(data.paidAt), expense_no: text(data.expenseRequestNo),
        }),
      };
    });
  },
  visible: () => () => true,
};

export const DUES_SOURCES: readonly DataSource[] = [personalPolicies, projectPolicies, licences, recurringPayments, loans, loanEmis];
