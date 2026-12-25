import type { Timestamp } from 'firebase/firestore';
import { billSteps } from './recurring-payments-expense';
import { DEFAULT_RECURRING_WORKFLOW } from './recurring-payments-workflow';
import type { RecurrenceRuleInput, RecurringCycle } from './recurring-payments-schedule';
import { DEFAULT_BILLING_PERIOD_ADJUSTMENT_DAYS, parseRunTime } from './recurring-payments-schedule';

export {
  billSteps,
  canSendToExpenses,
  expenseDetailsOf,
  expensePlaceOf,
  isPaymentStep,
  isWithExpenses,
  type ExpenseDetails,
  type ExpensePlace,
} from './recurring-payments-expense';

export { loadWorkingCalendar } from './working-hours-client';
// The schedule math lives in its own dependency-free module (see recurring-payments-schedule.ts)
// but stays reachable from here, so every consumer keeps importing the module from one place.
export {
  actionableRecurringCycle,
  ALL_WEEKDAYS,
  automationRunDue,
  BILL_DATE_RULES,
  billingPeriodAdjustmentError,
  billingPeriodAdjustmentWindow,
  DEFAULT_AUTOMATION_RUN_TIME,
  DEFAULT_BILLING_PERIOD_ADJUSTMENT_DAYS,
  nextAutomationRun,
  parseRunTime,
  zonedClock,
  buildRecurringCycle,
  buildRecurringCycleSchedule,
  daysUntilDate,
  describeRecurrence,
  DUE_DATE_RULES,
  normalizeDueDateRule,
  paymentTiming,
  pendingRecurringCycles,
  recurrenceLeadDays,
  recurringDateOnly,
  type AutomationSchedule,
  type BillDateRule,
  type BillingPeriod,
  type DueDateRule,
  type LegacyDueDateRule,
  type ObligationTimingDates,
  type RecurrenceFrequency,
  type RecurrenceOptions,
  type RecurrenceRuleInput,
  type RecurringCycle,
} from './recurring-payments-schedule';
// What an obligation owes, whether it is open, and how late it is — dependency-free for the same
// reason, so the report arithmetic in recurring-payments-analytics.ts can be unit-tested.
export {
  CONCLUDED_PAYMENT_STATUSES,
  PAYMENT_PROOF_ACTIONS,
  effectiveStatus,
  hasPaymentProof,
  isAwaitingFirstStep,
  isObligationEditable,
  isOpenObligation,
  matchesScopeFilter,
  obligationAmountOf,
  outstandingAmountOf,
  visibleObligations,
} from './recurring-payments-obligation';
// Workflow assignment/activation also lives in its own dependency-free module (see
// recurring-payments-workflow.ts) so it can be unit-tested, but stays reachable from here.
export {
  DEFAULT_RECURRING_WORKFLOW,
  isWorkflowActivationDue,
  RECURRING_DATA_ENTRY_ACTIONS,
  RECURRING_FORWARD_ACTIONS,
  RECURRING_PAST_FORWARD_ACTIONS,
  recurringMirrorAction,
  recurringMirrorMode,
  resolveAssignees,
  resolveEntryAssignees,
  resolveWorkflowActivation,
  routeRecurringWorkflow,
  stepStatus,
  type ActivationTimingPayment,
  type AssigneeResolutionPayment,
  type RouteRecurringWorkflowInput,
  type RouteRecurringWorkflowResult,
  type RoutingPayment,
  type WorkflowActivation,
} from './recurring-payments-workflow';

export const RP_COLLECTIONS = {
  masters: 'recurringPaymentMasters',
  payments: 'paymentObligations',
  vendors: 'recurringPaymentVendors',
  categories: 'recurringPaymentCategories',
  approvalRules: 'recurringPaymentApprovalRules',
  notificationRules: 'recurringPaymentNotificationRules',
  notificationQueue: 'recurringPaymentNotificationQueue',
  settings: 'recurringPaymentSettings',
  transactions: 'transactions',
  auditLogs: 'auditLogs',
  comments: 'comments',
  documents: 'documents',
  approvals: 'approvals',
  automationLogs: 'recurringPaymentAutomationLogs',
} as const;

export type PaymentMode = 'NEFT' | 'RTGS' | 'IMPS' | 'UPI' | 'Cheque' | 'Cash' | 'Credit Card' | 'Auto-debit' | 'Bank Transfer' | 'Other';

export const PAYMENT_MODES: PaymentMode[] = ['NEFT', 'RTGS', 'IMPS', 'UPI', 'Cheque', 'Cash', 'Credit Card', 'Auto-debit', 'Bank Transfer', 'Other'];
/** Modes where a bank account/UTR is actually meaningful — a cash payment has neither. Shared by
 * the "Record Payment" workflow action and the transaction edit dialog so both agree on which
 * fields a given mode requires. */
export const BANK_ACCOUNT_REQUIRED_MODES: PaymentMode[] = ['NEFT', 'RTGS', 'IMPS', 'UPI', 'Auto-debit', 'Bank Transfer'];

export interface PaymentTransaction {
  id: string;
  organizationId: string;
  paymentId: string;
  paymentDate: string;
  amount: number;
  mode: PaymentMode;
  bankAccount: string;
  transactionReference: string;
  chequeNumber?: string;
  tdsAmount: number;
  gstAmount: number;
  deductionAmount: number;
  adjustmentAmount: number;
  remarks?: string;
  receiptUrl?: string;
  paidBy: string;
  paidByName: string;
  createdAt: Timestamp;
}

export interface RecurringPaymentAuditLog {
  id: string;
  organizationId: string;
  paymentId: string;
  action: string;
  summary: string;
  userId: string;
  userName: string;
  metadata?: Record<string, unknown>;
  createdAt: Timestamp;
}

export interface ApprovalRule {
  id: string;
  organizationId: string;
  name: string;
  minAmount: number;
  maxAmount: number | null;
  category: string;
  project: string;
  mode: 'Sequential' | 'Parallel';
  approvers: string[];
  finalAccountsVerification: boolean;
  active: boolean;
}

export interface RecurringAmountAssignee {
  id: string;
  minAmount: number;
  maxAmount: number | null;
  userId: string;
  alternativeUserId?: string;
}

export interface RecurringWorkflowStep {
  id: string;
  name: string;
  description: string;
  tat: number;
  assignmentType: 'Payment-owner' | 'User-based' | 'Amount-based';
  assignedTo: string[] | RecurringAmountAssignee[];
  actions: string[];
  uploadRequired: boolean;
}

export interface RecurringWorkflowHistoryEntry {
  action: string;
  comment: string;
  userId: string;
  userName: string;
  stepId: string;
  stepName: string;
  timestamp: Timestamp;
}

/** The saved workflow as the bill goes through it; the default one when nothing is saved. */
export const savedBillSteps = (saved: RecurringWorkflowStep[] | undefined): RecurringWorkflowStep[] => {
  const steps = billSteps(saved ?? []);
  return steps.length ? steps : DEFAULT_RECURRING_WORKFLOW;
};

export interface RecurringPaymentSettings {
  organizationId: string;
  organizationName: string;
  notifications: {
    inApp: boolean;
    email: boolean;
    push: boolean;
    sms: boolean;
    daysBefore: number[];
    daysAfter: number[];
    dailyOverdueEscalation: boolean;
    recipients: string[];
  };
  automation: {
    enabled: boolean;
    timezone: string;
    /** Local time (`HH:MM`, in `timezone`) the daily automatic run starts. */
    runTime: string;
    /** Days of the week the automatic run happens, 0 = Sunday … 6 = Saturday. */
    runDays: number[];
    retryFailedNotifications: boolean;
  };
  controls: {
    lockClosedPayments: boolean;
    requireBillBeforeApproval: boolean;
    requireTransactionReference: boolean;
    allowAuthorizedReopen: boolean;
    varianceWarningPercent: number;
    /**
     * How many days either end of a billing period may be moved when the bill is collected, measured
     * from the period the obligation was generated with. 0 locks the period.
     */
    billingPeriodAdjustmentDays: number;
    /** Submit Bill offers to read the bill with AI and fill the form. The person still checks and submits it. */
    billScanning: boolean;
  };
  eApproval: RecurringEApprovalSettings;
  expense: RecurringExpenseSettings;
}

/** How an approved bill becomes a request in Expenses. */
export interface RecurringExpenseSettings {
  /** Raise the request as soon as the last step is done. Off: somebody presses Send. */
  autoSend: boolean;
  /** Used where the payment and its master name none. */
  departmentId: string;
  headOfAccount: string;
  subHeadOfAccount: string;
  /** The heads for a category, used where its master names none. */
  categoryHeads: Array<{ category: string; headOfAccount: string; subHeadOfAccount: string }>;
}

export const DEFAULT_RECURRING_EXPENSE_SETTINGS: RecurringExpenseSettings = {
  autoSend: true,
  departmentId: '',
  headOfAccount: '',
  subHeadOfAccount: '',
  categoryHeads: [],
};

/**
 * Whether — and how — a payment's workflow is mirrored into the E-Approval module.
 *
 * Off by default, and every field below only matters once it is on: with `enabled: false` nothing in
 * this module reads or writes an approval request, and E-Approval never sees a payment. That is the
 * point. The two modules were built to stand alone and must keep standing alone, so the bridge is an
 * addition an organization opts into rather than a coupling it inherits.
 */
export interface RecurringEApprovalSettings {
  enabled: boolean;
  /**
   * Which steps raise a mirrored stage. 'All' mirrors the whole workflow, so a payment is one file in
   * E-Approval from bill collection to closure; 'Decision' mirrors only the steps that can actually
   * be decided there (see `recurringMirrorMode`), leaving data-entry steps out of the chain entirely.
   */
  scope: 'All' | 'Decision';
  /** Raise nothing below this figure — small recurring bills do not need a note-sheet. 0 mirrors everything. */
  minAmount: number;
  /** The E-Approval type mirrored requests are raised under. Blank raises them under no type. */
  approvalTypeId: string;
  approvalTypeName: string;
  /**
   * Mark mirrored requests confidential, so only their participants and users with confidential
   * access can open them — for organizations that treat vendor pricing that way.
   */
  confidential: boolean;
}

export const DEFAULT_RECURRING_E_APPROVAL_SETTINGS: RecurringEApprovalSettings = {
  enabled: false,
  scope: 'All',
  minAmount: 0,
  approvalTypeId: '',
  approvalTypeName: '',
  confidential: false,
};

export const DEFAULT_RECURRING_PAYMENT_SETTINGS: RecurringPaymentSettings = {
  organizationId: 'default',
  organizationName: 'Default Organization',
  notifications: {
    inApp: true, email: true, push: false, sms: false,
    daysBefore: [7, 3, 1, 0], daysAfter: [1], dailyOverdueEscalation: true,
    recipients: ['Assigned Employee', 'Accounts Team'],
  },
  automation: {
    enabled: true, timezone: 'Asia/Kolkata', retryFailedNotifications: true,
    // Literals rather than the schedule module's constants: this object is built at module load, and
    // an imported binding that isn't initialised yet there left the defaults without run days.
    runTime: '06:00', runDays: [0, 1, 2, 3, 4, 5, 6],
  },
  controls: {
    lockClosedPayments: true, requireBillBeforeApproval: true,
    requireTransactionReference: true, allowAuthorizedReopen: false,
    varianceWarningPercent: 20,
    billingPeriodAdjustmentDays: DEFAULT_BILLING_PERIOD_ADJUSTMENT_DAYS,
    billScanning: true,
  },
  eApproval: DEFAULT_RECURRING_E_APPROVAL_SETTINGS,
  expense: DEFAULT_RECURRING_EXPENSE_SETTINGS,
};

/**
 * A stored settings document merged over the defaults, field group by field group.
 *
 * Not a plain spread: a document saved before an option existed must resolve that option to its
 * default rather than to `undefined`, and a shallow merge would replace a whole nested group with
 * whatever partial version happens to be stored. Every screen that reads these settings goes through
 * here, so a new group cannot be added to the defaults and then silently missed by three of them.
 */
export function mergeRecurringPaymentSettings(
  data: Partial<RecurringPaymentSettings> | undefined,
  organizationId: string,
): RecurringPaymentSettings {
  return {
    ...DEFAULT_RECURRING_PAYMENT_SETTINGS,
    ...(data || {}),
    organizationId,
    notifications: { ...DEFAULT_RECURRING_PAYMENT_SETTINGS.notifications, ...data?.notifications },
    automation: normalizeAutomation({ ...DEFAULT_RECURRING_PAYMENT_SETTINGS.automation, ...data?.automation }),
    controls: { ...DEFAULT_RECURRING_PAYMENT_SETTINGS.controls, ...data?.controls },
    eApproval: { ...DEFAULT_RECURRING_E_APPROVAL_SETTINGS, ...data?.eApproval },
    expense: {
      ...DEFAULT_RECURRING_EXPENSE_SETTINGS,
      ...data?.expense,
      categoryHeads: Array.isArray(data?.expense?.categoryHeads) ? data.expense.categoryHeads : [],
    },
  };
}

/**
 * The automation group with its schedule fields made safe to read: a run-days list that isn't an
 * array of weekdays, or a run time that isn't HH:MM, falls back to the default rather than reaching
 * the screen (or the scheduler) as something it cannot use.
 */
function normalizeAutomation(automation: RecurringPaymentSettings['automation']): RecurringPaymentSettings['automation'] {
  const days = Array.isArray(automation.runDays)
    ? [...new Set(automation.runDays.map(Number).filter((day) => Number.isInteger(day) && day >= 0 && day <= 6))].sort()
    : null;
  return {
    ...automation,
    runDays: days ?? [0, 1, 2, 3, 4, 5, 6],
    runTime: parseRunTime(automation.runTime) === null ? '06:00' : automation.runTime,
  };
}

export const DEFAULT_PAYMENT_CATEGORIES = [
  'Office / Site Rent', 'Electricity', 'Credit Card', 'Mobile / Telephone',
  'Internet / Broadband', 'Water', 'Insurance Premium', 'Vehicle EMI', 'Loan EMI',
  'Software Subscription', 'AMC & Maintenance', 'Security Services', 'Housekeeping',
  'Professional Fees', 'Statutory Payment',
];

export type PaymentStatus = 'Draft' | 'Scheduled' | 'Generated' | 'Awaiting Bill' | 'Bill Received' | 'Under Verification' |
  'Pending Approval' | 'Approved' | 'Payment Processing' | 'Partially Paid' | 'Paid' | 'Closed' |
  'Returned for Correction' | 'Rejected' | 'Disputed' | 'Payment Failed' | 'Paid Receipt Pending' | 'On Hold' | 'Waived' | 'Cancelled' | 'Overdue';

/**
 * Extends `RecurrenceRuleInput` so a master can be handed straight to the schedule functions in
 * `recurring-payments-schedule.ts` — the recurrence fields (`frequency`, `startDate`, `endDate`,
 * `billDateRule`, `dueDay`, `gracePeriodDays`, lead time, …) are declared there, once.
 */
export interface RecurringPaymentMaster extends RecurrenceRuleInput {
  id: string;
  organizationId: string;
  organizationName?: string;
  branchId?: string;
  projectId?: string;
  title: string;
  category: string;
  vendorName: string;
  description?: string;
  accountNumber?: string;
  branchName?: string;
  projectName?: string;
  departmentId?: string;
  department?: string;
  internalReference?: string;
  costCentre?: string;
  ledger?: string;
  budgetHead?: string;
  /** What its expense requests are booked to in Expenses; blank falls back to the category, then the settings. */
  expenseDepartmentId?: string;
  headOfAccount?: string;
  subHeadOfAccount?: string;
  amountType: 'Fixed' | 'Variable' | 'Estimated';
  amount: number;
  maximumAmount?: number;
  taxAmount?: number;
  tdsApplicable?: boolean;
  gstApplicable?: boolean;
  securityDeposit?: number;
  /** @deprecated Free-text note superseded by `frequency` + `billDateRule`. Kept so saved docs still typecheck. */
  billingCycle?: string;
  /** @deprecated Free-text note superseded by `billDateRule` + `generateLeadDays`. */
  generationDateRule?: string;
  autoGenerationEnabled?: boolean;
  varianceTolerancePercent?: number;
  assignedTo?: string;
  assignedToName?: string;
  backupAssignedTo?: string;
  verifierId?: string;
  approverId?: string;
  accountsProcessorId?: string;
  escalationAuthorityId?: string;
  approvalConfiguration?: 'Default rule' | 'Custom rule' | 'No approval' | 'Bill amount based';
  customApprovalRuleId?: string;
  highVarianceAdditionalApproval?: boolean;
  notificationRuleId?: string;
  reminderRecipients?: string[];
  escalationRecipients?: string[];
  notificationChannels?: string[];
  categoryDetails?: Record<string, string | number | boolean>;
  masterDocuments?: Array<{ reference: string; fileName: string; fileType: string; fileSize: number; documentType: string; uploadedBy: string; uploadedAt: Timestamp; version: number }>;
  status: 'Draft' | 'Active' | 'Inactive' | 'Paused';
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
  deleted?: boolean;
}

/**
 * The obligation's half of the mirror (E-Approval's half is `EApprovalRequest.source`).
 *
 * Everything here is denormalised from the approval request so the payment screens can show who the
 * file is with, and link to it, without reading a collection in another module on every row.
 * Refreshed on each sync, so a stale reference is a bug rather than an expected state.
 */
export interface PaymentEApprovalMirror {
  requestId: string;
  referenceNo?: string;
  /** The approval's own status — 'Pending Approval', 'Approved', 'Rejected', … */
  status?: string;
  /**
   * Name of the workflow step the mirror is currently sitting on — "Bill Verification".
   *
   * Kept alongside `status` because the two answer different questions and the payment screens want
   * the second one. E-Approval's status is a statement about the *approval* ('Pending Verification',
   * and 'Approved' the moment its last stage clears); a payment's own vocabulary is the step it is
   * at, and 'Completed' only when the workflow has actually finished. Rendering the approval's word
   * on a payment row reads as though a five-step obligation were done after its first step.
   */
  stageName?: string;
  /** Whether the current stage can be decided in E-Approval, or only viewed there. */
  mode?: 'Decision' | 'Visibility';
  /** Readable "pending with" line, mirrored so a payment row can show it without a join. */
  pendingLabel?: string;
  raisedBy?: string;
  raisedByName?: string;
  raisedAt?: Timestamp;
  syncedAt?: Timestamp;
  /** Set when the mirror was deliberately broken; the payment then runs on its own workflow again. */
  detachedAt?: Timestamp;
  detachedReason?: string;
  /** Last sync failure, kept so a silently-stuck mirror is visible on the payment rather than only in a console. */
  lastError?: string;
}

/** One payment made on the bill, as Bank Balance recorded it on the requisition. */
export interface PaymentExpenseVoucher {
  /** The `transactions` document it is kept under. */
  id: string;
  bankPaymentId: string;
  voucherNo: string;
  amount: number;
  mode: string;
  /** UTR, cheque or draft number. */
  reference: string;
  date: string;
}

/**
 * The payment's place in Expenses → Daily Requisition → Bank Balance.
 *
 * Those modules own the payment; this is their answer, copied here so every screen, report and total
 * of this module reads it without rights in theirs. Kept current by the server
 * (`recurring-payments-expense-server.ts`) and never typed by a person.
 */
export interface PaymentExpenseLink {
  /**
   * `to-send`: approved, no request yet. `sent`: a request is live. `cancelled`: the requisition was
   * cancelled or rejected, or the request is gone; nothing will be paid until somebody acts.
   */
  state: 'to-send' | 'sent' | 'cancelled';
  /** Still to be paid or cancelled, so the scheduled check looks at it. */
  open: boolean;
  /** Why it could not be sent, or why it came back. */
  problem?: string;
  /** Somebody unlinked its request: automation leaves it for a person to send or link. */
  waitsForPerson?: boolean;
  /** The request that already carries this bill, when that is the problem. */
  duplicateOf?: string;
  requestId?: string;
  requestNo?: string;
  departmentId?: string;
  departmentName?: string;
  headOfAccount?: string;
  subHeadOfAccount?: string;
  raisedAt?: string;
  raisedById?: string;
  raisedByName?: string;
  /** An existing request was linked rather than a new one raised. */
  linkedByHand?: boolean;
  /** Where it stands: `ProgressStage` of requisition-progress.ts, and its label in words. */
  stage?: string;
  label?: string;
  stageSince?: string;
  receptionNo?: string;
  requisitionId?: string;
  /** What Daily Requisition will pay (after its GST & TDS check), has paid, and still owes. */
  net?: number;
  paid?: number;
  balance?: number;
  /** `YYYY-MM-DD` it was paid in full. */
  paidOn?: string;
  /** Marked paid by hand in Daily Requisition, with no voucher. */
  manualPaid?: boolean;
  vouchers?: PaymentExpenseVoucher[];
  /** Bill less what was paid and deducted, when they do not agree. */
  difference?: number;
  /** Recorded here by hand before the bill went to Expenses. */
  priorPaid?: number;
  priorSettled?: number;
  syncedAt?: string;
}

export interface PaymentObligation {
  id: string;
  organizationId: string;
  masterId: string;
  cycleKey: string;
  branchId?: string;
  branchName?: string;
  projectId?: string;
  projectName?: string;
  departmentId?: string;
  costCentre?: string;
  ledger?: string;
  amountType?: RecurringPaymentMaster['amountType'];
  department?: string;
  description?: string;
  priority?: 'Low' | 'Normal' | 'High' | 'Critical';
  sourceType?: 'Recurring' | 'Manual';
  accountNumber?: string;
  title: string;
  category: string;
  vendorName: string;
  billingPeriodStart: string;
  billingPeriodEnd: string;
  /**
   * The period as generated, stamped the first time bill collection moves it. Every later adjustment
   * is bounded against these, not against the last edit. Absent while the period is unchanged.
   */
  generatedBillingPeriodStart?: string;
  generatedBillingPeriodEnd?: string;
  /** When the vendor's bill is expected — distinct from `billDate`, which is the date on the bill actually received. */
  expectedBillDate?: string;
  dueDate: string;
  /** `dueDate` + the master's grace period; the date after which the obligation reads as Overdue. */
  overdueDate?: string;
  expectedAmount: number;
  maximumAmount?: number;
  billAmount?: number;
  paidAmount: number;
  settledAmount?: number;
  outstandingAmount?: number;
  status: PaymentStatus;
  assignedTo?: string;
  backupAssignedTo?: string;
  generatedAutomatically: boolean;
  transactionReference?: string;
  paymentDate?: string;
  expenseRequestNo?: string;
  billNumber?: string;
  billDate?: string;
  billReceivedDate?: string;
  taxAmount?: number;
  tdsAmount?: number;
  deductionAmount?: number;
  adjustmentAmount?: number;
  netPayableAmount?: number;
  approvedAmount?: number;
  verifierId?: string;
  approverId?: string;
  accountsProcessorId?: string;
  variancePercent?: number;
  varianceWarning?: boolean;
  varianceBaseline?: number;
  varianceComparisons?: { previous?: number; average3?: number; average6?: number; estimated?: number; maximum?: number };
  amountLimitExceeded?: boolean;
  approvalRuleId?: string | null;
  approvalMode?: 'Sequential' | 'Parallel' | null;
  approvalLevels?: string[];
  currentApprovalLevel?: number;
  approvalCompletedBy?: string[];
  finalAccountsVerification?: boolean;
  workflowStatus?: 'Scheduled' | 'In Progress' | 'Completed' | 'Rejected';
  stage?: string;
  currentStepId?: string | null;
  assignees?: string[];
  workflowDeadline?: Timestamp | null;
  workflowStartedAt?: Timestamp;
  stepEnteredAt?: Timestamp;
  documentReferences?: Array<{ stepId: string; action: string; reference: string; addedBy: string; addedAt: Timestamp; category?: string; fileType?: string; version?: number }>;
  workflowHistory?: RecurringWorkflowHistoryEntry[];
  /**
   * The E-Approval request mirroring this obligation's workflow, when the bridge is on. Absent on
   * every obligation generated with it off — which is what keeps the module working alone.
   */
  eApproval?: PaymentEApprovalMirror;
  /** The expense request this bill is paid through, and how far it has got. Written by the server only. */
  expense?: PaymentExpenseLink;
  /**
   * Soft-delete marker. An obligation carries financial history — transactions, approvals, an audit
   * trail — so "Delete" hides the record and leaves all of it intact and reportable, exactly as
   * masters already do. Every list and report must filter on this; `visibleObligations` is the one
   * place that decides what "visible" means.
   */
  deleted?: boolean;
  deletedAt?: Timestamp;
  deletedBy?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

/**
 * The Firestore document id of a master's obligation for a cycle. The id *is* the idempotency key —
 * every generation path (the cron, "Generate now", "Generate all") writes to it, so they must all
 * derive it identically.
 */
export function recurringObligationId(organizationId: string, masterId: string, cycleKey: string): string {
  return `${organizationId}_${masterId}_${cycleKey}`.replace(/[^a-zA-Z0-9_-]/g, '_');
}

export const currency = (value: number) => new Intl.NumberFormat('en-IN', {
  style: 'currency', currency: 'INR', maximumFractionDigits: 0,
}).format(value || 0);

export function maskAccount(value?: string) {
  if (!value) return '';
  return value.length <= 4 ? value : `${'•'.repeat(Math.min(8, value.length - 4))}${value.slice(-4)}`;
}

/**
 * Builds and downloads a CSV file from a header row and data rows. Every recurring-payments
 * report/register reimplemented this same Blob-escaping-anchor sequence independently; centralizing
 * it means a fix (escaping, MIME type, etc.) only has to happen once.
 */
export function downloadCsv(filename: string, header: string[], rows: Array<Array<string | number>>) {
  const csv = [header, ...rows]
    .map(row => row.map(value => `"${csvCellText(value).replaceAll('"', '""')}"`).join(','))
    .join('\r\n');
  // The BOM is what makes Excel read the file as UTF-8. Without it every generated title — "Rent —
  // Jan 2026" — opened as "Rent â€” Jan 2026", along with ₹ and any non-ASCII vendor name.
  const blob = new Blob(['﻿', csv], { type: 'text/csv;charset=utf-8' });
  const anchor = document.createElement('a');
  anchor.href = URL.createObjectURL(blob);
  anchor.download = filename;
  anchor.click();
  // Revoking synchronously can cancel the download before the browser has started reading the blob.
  setTimeout(() => URL.revokeObjectURL(anchor.href), 1000);
}

/**
 * A cell's text, neutralised against spreadsheet formula injection: vendor names, remarks and bill
 * numbers are user-entered, and a value such as `=HYPERLINK(…)` would otherwise execute when the
 * export is opened. Plain negative numbers are left alone so amounts still read as numbers.
 */
function csvCellText(value: string | number | null | undefined) {
  const text = String(value ?? '');
  return typeof value === 'string' && /^[=+\-@\t\r]/.test(text) && !/^-?[\d.,]+$/.test(text) ? `'${text}` : text;
}

/**
 * Finds the applicable approval rule for an amount/category/project combination.
 * Shared by manual "generate now" actions (master-form-page, master-detail-page),
 * the automated daily generation route, and manual payment creation so the same
 * payment amount always resolves to the same approval path regardless of where
 * the obligation was created from.
 */
export function matchApprovalRule(
  rules: ApprovalRule[],
  params: { amount: number; category?: string; projectId?: string; projectName?: string },
): ApprovalRule | undefined {
  // A max of 0 (or none) means "no upper limit" — which is how Settings displays it; read as a cap
  // of ₹0 it made such a rule match nothing but zero-value bills.
  const ceiling = (rule: ApprovalRule) => (Number(rule.maxAmount) > 0 ? Number(rule.maxAmount) : Number.POSITIVE_INFINITY);
  // Blank means "All"; '*' is the form's own "All" value, normally blanked before saving.
  const scoped = (value: string | undefined) => Boolean(value) && value !== '*';
  const matches = rules.filter(rule =>
    rule.active &&
    params.amount >= Number(rule.minAmount || 0) &&
    params.amount <= ceiling(rule) &&
    (!scoped(rule.category) || rule.category === params.category) &&
    (!scoped(rule.project) || rule.project === params.projectId || rule.project === params.projectName));
  // When rules overlap, the most specific wins — scoped to the project and category before
  // org-wide, then the narrowest amount band — rather than whichever document Firestore happened
  // to return first, which made the approvers for an amount depend on document ids.
  const specificity = (rule: ApprovalRule) => (scoped(rule.project) ? 2 : 0) + (scoped(rule.category) ? 1 : 0);
  // Band width compares unbounded rules by their floor instead — Infinity − Infinity is NaN, which
  // would otherwise skip straight to the id tie-break and let "≥ 0" beat "≥ 1 lakh" for ₹2 lakh.
  const narrower = (a: ApprovalRule, b: ApprovalRule) =>
    ceiling(a) === Number.POSITIVE_INFINITY && ceiling(b) === Number.POSITIVE_INFINITY
      ? Number(b.minAmount || 0) - Number(a.minAmount || 0)
      : (ceiling(a) - Number(a.minAmount || 0)) - (ceiling(b) - Number(b.minAmount || 0));
  return matches.sort((a, b) =>
    specificity(b) - specificity(a) ||
    narrower(a, b) ||
    a.id.localeCompare(b.id))[0];
}

export interface GeneratedObligationInput {
  organizationId: string;
  masterId: string;
  cycle: RecurringCycle;
  generatedAutomatically: boolean;
  title: string;
  category: string;
  vendorName: string;
  branchId?: string;
  branchName?: string;
  projectId?: string;
  projectName?: string;
  departmentId?: string;
  department?: string;
  costCentre?: string;
  ledger?: string;
  amountType?: RecurringPaymentMaster['amountType'];
  description?: string;
  accountNumber?: string;
  amount: number;
  maximumAmount?: number;
  assignedTo?: string;
  backupAssignedTo?: string;
  verifierId?: string;
  approverId?: string;
  accountsProcessorId?: string;
  approvalRule?: ApprovalRule;
}

/**
 * Builds the full set of `PaymentObligation` fields generated from a recurring master for a
 * given billing cycle. Used by the manual "generate now" actions and the automated daily
 * generation route so both paths always produce an obligation with the same shape — the
 * caller only needs to add `createdAt`/`updatedAt`, since the client SDK (`serverTimestamp()`)
 * and firebase-admin SDK (`FieldValue.serverTimestamp()`) use different timestamp helpers.
 */
export function buildPaymentObligationFields(input: GeneratedObligationInput) {
  const { cycle, approvalRule } = input;
  return {
    organizationId: input.organizationId,
    masterId: input.masterId,
    cycleKey: `${input.organizationId}_${input.masterId}_${cycle.key}`,
    sourceType: 'Recurring' as const,
    branchId: input.branchId || '',
    branchName: input.branchName || '',
    projectId: input.projectId || '',
    projectName: input.projectName || '',
    departmentId: input.departmentId || '',
    department: input.department || '',
    costCentre: input.costCentre || '',
    ledger: input.ledger || '',
    // Defaulted here rather than by each caller: a master saved before amount types existed has none,
    // and both SDKs reject `undefined` — the cron's create() threw on every such master, every night.
    amountType: input.amountType || 'Fixed',
    title: `${input.title} — ${cycle.label}`,
    category: input.category || '',
    vendorName: input.vendorName || '',
    description: input.description || '',
    accountNumber: input.accountNumber || '',
    billingPeriodStart: cycle.billingPeriodStart,
    billingPeriodEnd: cycle.billingPeriodEnd,
    expectedBillDate: cycle.expectedBillDate,
    dueDate: cycle.dueDate,
    overdueDate: cycle.overdueDate,
    expectedAmount: input.amount,
    maximumAmount: Number(input.maximumAmount || 0),
    paidAmount: 0,
    settledAmount: 0,
    outstandingAmount: input.amount,
    assignedTo: input.assignedTo || '',
    backupAssignedTo: input.backupAssignedTo || '',
    verifierId: input.verifierId || '',
    approverId: input.approverId || '',
    accountsProcessorId: input.accountsProcessorId || '',
    approvalRuleId: approvalRule?.id || null,
    approvalMode: approvalRule?.mode || null,
    approvalLevels: approvalRule?.approvers || [],
    currentApprovalLevel: approvalRule ? 1 : 0,
    approvalCompletedBy: [] as string[],
    finalAccountsVerification: approvalRule?.finalAccountsVerification !== false,
    status: 'Scheduled' as const,
    workflowStatus: 'Scheduled' as const,
    stage: 'Scheduled',
    currentStepId: null,
    assignees: [] as string[],
    workflowHistory: [] as RecurringWorkflowHistoryEntry[],
    generatedAutomatically: input.generatedAutomatically,
  };
}
