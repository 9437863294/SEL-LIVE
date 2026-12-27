/**
 * Domain types for the Bill Tracking & Collection Management module.
 *
 * This module replaces the finance team's `BILL TRACKING-<FY>.xlsx` workbook. The workbook's
 * `Bill Tracking` sheet is one row per bill with every deduction, the amount received and a
 * hand-typed STATUS on the same row; here those become separate records so that a bill can carry
 * any number of receipts, each receipt can be split across bills, and the status is computed from
 * the money instead of typed next to it:
 *
 *   billTrackingBills        one document per bill, credit note, debit note or retention bill.
 *                            Deductions are embedded line items (see `BillDeduction`) because they
 *                            are always read and rewritten together with the bill's totals.
 *   billTrackingCollections  one document per bank receipt, allocated across one or more bills.
 *   billTrackingRetention    retention release ledger (held amounts derive from bill deductions).
 *   billTrackingFollowUps    collection follow-ups, each optionally carrying a payment commitment.
 *   billTrackingTargets      weekly collection targets.
 *   billTrackingImportJobs   one document per workbook import, with `rows` as a subcollection.
 *   billTrackingActivity     immutable audit trail.
 *   billTrackingConfig       singleton settings + masters (bill types, deduction types, stages…).
 *
 * Dates are stored as local `yyyy-MM-dd` keys, the same convention Recurring Payments uses: the
 * finance calendar (FY, month, ageing, target week) is date-based and a key sorts and compares as a
 * string in Firestore queries without timezone drift. Audit instants (`createdAt`, …) are ISO
 * timestamps.
 *
 * Money is stored in rupees rounded to the paisa. Every sum goes through `money.ts`, which adds in
 * integer paise so that 143 bills × 13 amounts never accumulate floating-point dust.
 *
 * Kept free of runtime imports so it can be shared by the browser, the Admin-SDK API routes and the
 * `node --test` suite alike.
 */

import type { GstType } from '../statutory';
import type { BtCheckLevels } from './checks';

export type { GstType };

export const GST_TYPE_LABELS: Record<GstType, string> = {
  'cgst-sgst': 'CGST + SGST',
  igst: 'IGST',
  none: 'No GST',
};

/* ── transaction & status vocabularies ───────────────────────────────────── */

export const TRANSACTION_TYPES = ['invoice', 'credit_note', 'debit_note', 'adjustment', 'advance', 'retention_bill'] as const;
export type BillTransactionType = (typeof TRANSACTION_TYPES)[number];

export const TRANSACTION_TYPE_LABELS: Record<BillTransactionType, string> = {
  invoice: 'Invoice',
  credit_note: 'Credit Note',
  debit_note: 'Debit Note',
  adjustment: 'Adjustment',
  advance: 'Advance / PI',
  retention_bill: 'Retention Bill',
};

export const PAYMENT_STATUSES = ['not_received', 'partially_received', 'received', 'over_received', 'adjusted', 'cancelled'] as const;
export type BillPaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const PAYMENT_STATUS_LABELS: Record<BillPaymentStatus, string> = {
  not_received: 'Not Received',
  partially_received: 'Partially Received',
  received: 'Received',
  over_received: 'Over Received',
  adjusted: 'Adjusted',
  cancelled: 'Cancelled',
};

/**
 * The default bill workflow — the steps a new configuration starts with (Settings → Workflow can
 * rename, add, remove and reorder them; see `workflow.ts`). `returned` is a side state: a returned
 * bill remembers the step it was returned from (`returnedFrom`) and goes back to the step before it
 * once corrected.
 */
export const WORKFLOW_STATUSES = [
  'draft',
  'submitted',
  'under_verification',
  'verified',
  'approved',
  'raised',
  'certified',
  'payment_followup',
  'reconciliation',
  'closed',
  'returned',
] as const;
export type KnownWorkflowStatus = (typeof WORKFLOW_STATUSES)[number];
/**
 * The step a bill is at: a default step's key, or the id of a step added in Settings → Workflow.
 * The `string & {}` keeps the default keys suggested while allowing any configured id.
 */
export type BillWorkflowStatus = KnownWorkflowStatus | (string & {});

/**
 * The steps with a job of their own — certification, receipts, closing and reports read them — so a
 * configuration may rename them but never removes them (payment follow-up and reconciliation can be
 * switched off). Every other step is a review step, free to add, rename, remove and reorder.
 */
export const WORKFLOW_ROLES = ['raised', 'certified', 'payment_followup', 'reconciliation', 'closed'] as const;
export type WorkflowRole = (typeof WORKFLOW_ROLES)[number];

/**
 * The role permission a step falls back to (Bill Tracking · Bills · …) when nobody is named on it —
 * the Bills actions of the permission registry (`src/lib/permissions.ts`) that make sense for moving
 * a bill on. Certified by Client starts on Certify.
 */
export const WORKFLOW_STEP_PERMISSIONS = ['Add', 'Submit', 'Edit', 'Verify', 'Approve', 'Raise', 'Certify', 'Edit After Approval', 'Override Status'] as const;
export type WorkflowStepPermission = (typeof WORKFLOW_STEP_PERMISSIONS)[number];

/** The default steps' names; a configured step's own `label` wins (`stepLabel` in workflow.ts). */
export const WORKFLOW_STATUS_LABELS: Record<KnownWorkflowStatus, string> = {
  draft: 'Draft',
  submitted: 'Submitted',
  under_verification: 'Under Verification',
  verified: 'Verified',
  approved: 'Approved',
  raised: 'Bill Raised',
  certified: 'Certified by Client',
  payment_followup: 'Payment Follow-up',
  reconciliation: 'Reconciliation',
  closed: 'Closed',
  returned: 'Returned for Correction',
};

export const PAYMENT_MODES = ['NEFT', 'RTGS', 'IMPS', 'CHEQUE', 'BANK_TRANSFER', 'ADJUSTMENT', 'OTHER'] as const;
export type PaymentMode = (typeof PAYMENT_MODES)[number];

export const COLLECTION_STATUSES = ['draft', 'verified', 'cancelled'] as const;
export type CollectionStatus = (typeof COLLECTION_STATUSES)[number];

export const AGEING_BASES = ['billDate', 'submissionDate', 'dueDate', 'passedDate'] as const;
export type AgeingBasis = (typeof AGEING_BASES)[number];

export const AGEING_BASIS_LABELS: Record<AgeingBasis, string> = {
  billDate: 'Bill Date',
  submissionDate: 'Submission Date',
  dueDate: 'Due Date',
  passedDate: 'Bill Passed Date',
};

export const DOCUMENT_CATEGORIES = [
  'Invoice',
  'Submission',
  'Measurement',
  'Certification',
  'Payment Advice',
  'Bank Advice',
  'TDS Certificate',
  'Retention',
  'Client Letter',
  'Other',
] as const;
export type BillDocumentCategory = (typeof DOCUMENT_CATEGORIES)[number];

export const FOLLOW_UP_METHODS = ['Phone', 'Email', 'Meeting', 'Letter', 'Client Portal', 'Other'] as const;
export type FollowUpMethod = (typeof FOLLOW_UP_METHODS)[number];

export const COMMITMENT_STATUSES = ['pending', 'partially_fulfilled', 'fulfilled', 'missed', 'revised'] as const;
export type CommitmentStatus = (typeof COMMITMENT_STATUSES)[number];

export const COMMITMENT_STATUS_LABELS: Record<CommitmentStatus, string> = {
  pending: 'Pending',
  partially_fulfilled: 'Partially Fulfilled',
  fulfilled: 'Fulfilled',
  missed: 'Missed',
  revised: 'Revised',
};

export const RETENTION_STATUSES = ['held', 'partially_released', 'fully_released', 'disputed', 'overdue'] as const;
export type RetentionStatus = (typeof RETENTION_STATUSES)[number];

export const RETENTION_STATUS_LABELS: Record<RetentionStatus, string> = {
  held: 'Held',
  partially_released: 'Partially Released',
  fully_released: 'Fully Released',
  disputed: 'Disputed',
  overdue: 'Overdue',
};

/* ── masters (configuration) ─────────────────────────────────────────────── */

/**
 * Column of the legacy month-wise summary that a main category's taxable value is reported under.
 * The workbook's summary has Supply / Erection / Civil / F&I columns; everything else is "Other".
 */
export const SUMMARY_COLUMNS = ['supply', 'erection', 'civil', 'fi', 'other'] as const;
export type SummaryColumn = (typeof SUMMARY_COLUMNS)[number];

export const SUMMARY_COLUMN_LABELS: Record<SummaryColumn, string> = {
  supply: 'Supply',
  erection: 'Erection',
  civil: 'Civil',
  fi: 'F&I',
  other: 'Other',
};

/** A main category's id. The defaults keep the legacy ids (`supply`, `civil`…) so old bills resolve. */
export type BillCategory = string;

/** Main category — one list, the same for every project (Supply, Erection, Civil, F&I…). */
export interface BillCategoryMaster {
  id: string;
  name: string;
  code: string;
  summaryColumn: SummaryColumn;
  sequence: number;
  active: boolean;
}

/**
 * Sub category — the legacy "Type of Bill Status" (`SUPPLY-60%`, `CIVIL-PV`…). It sits under one main
 * category and is enabled per project: an empty `projectIds` means every project.
 */
export interface BillTypeMaster {
  id: string;
  /** Exactly as finance writes it on the sheet, e.g. `SUPPLY-60%`, `CIVIL-PV`. */
  name: string;
  code: string;
  /** Main category id. */
  categoryId: BillCategory;
  /** Projects this sub category is offered on; empty = all projects. */
  projectIds: string[];
  /**
   * A bill raised to recover retention (the legacy `SUPPLY-10%`, `CIVIL-10%`… rows). Its net feeds
   * "Retention Amount Raised" and its receipts feed "Retention Released by Client".
   */
  isRetentionBill: boolean;
  /** Price-variation bill (`*-PV`). */
  isPriceVariation: boolean;
  active: boolean;
}

/**
 * How a deduction type behaves in reports. `statutory` = Building Cess and the three TDS heads (the
 * legacy "STATUTORY DEDUCTION" column); the retention kinds feed the retention ledger.
 */
export const DEDUCTION_KINDS = [
  'statutory',
  'mobilization_advance',
  'mobilization_interest',
  'retention_cpbg',
  'retention_invoice',
  'retention_time_extension',
  'retention_other',
  'lc_commission',
  'other',
] as const;
export type DeductionKind = (typeof DEDUCTION_KINDS)[number];

export const RETENTION_DEDUCTION_KINDS: readonly DeductionKind[] = [
  'retention_cpbg',
  'retention_invoice',
  'retention_time_extension',
  'retention_other',
];

export interface DeductionTypeMaster {
  id: string;
  name: string;
  code: string;
  kind: DeductionKind;
  /** `percentage` types offer `defaultPercent` of the base when a row is added on the form. */
  calculation: 'fixed' | 'percentage';
  /**
   * Base the percentage applies to… `value`: the bill's value basis (`value-basis.ts`) — the value of
   * the work after any discount, at the share set for deductions — which is the taxable on a bill
   * without a basis.
   */
  percentBase: 'taxable' | 'gross' | 'value';
  /**
   * …less these other deductions on the same bill. Income TDS defaults to
   * (Taxable − Mobilisation Advance) × rate.
   */
  baseLessTypeIds?: string[];
  defaultPercent?: number;
  /** The client adds GST on top of this deduction (e.g. recovered testing or LC charges). */
  gstApplicable?: boolean;
  /** GST % added on the deduction when `gstApplicable`. */
  gstRate?: number;
  /** Column order on the register, the legacy export and the import mapping. */
  sequence: number;
  active: boolean;
}

export interface BillStageMaster {
  id: string;
  name: string;
  sequence: number;
  active: boolean;
}

export interface AgeingBucketConfig {
  /** Inclusive lower bound in days. */
  from: number;
  /** Inclusive upper bound in days; `null` = open-ended (365+). */
  to: number | null;
  label: string;
}

export interface BillNumberingConfig {
  enabled: boolean;
  /** Tokens: `{FY}`, `{SEQ}`. e.g. `SEL/BILL/{FY}/{SEQ}`. */
  pattern: string;
  padding: number;
}

/**
 * "No payment before the client certifies": a receipt cannot be allocated to a bill of these types
 * until its certification is recorded. Bills migrated from the legacy workbook (certified on paper
 * long ago) and bills dated before `fromDate` can be left out.
 */
/**
 * Which debit notes ask for the client's certification: none, only those billing the balance under a
 * note rule (lines taken of the invoice plus its notes), or every one. A note raised to settle a debit
 * note's certification (`adjustsNoteId`) never does.
 */
export const DEBIT_NOTE_CERTIFICATION = ['none', 'note_rule', 'all'] as const;
export type DebitNoteCertification = (typeof DEBIT_NOTE_CERTIFICATION)[number];

export const DEBIT_NOTE_CERTIFICATION_LABELS: Record<DebitNoteCertification, string> = {
  none: 'No debit notes',
  note_rule: 'Only balance debit notes (under a note rule)',
  all: 'Every debit note',
};

export interface CertificationReceiptRule {
  enabled: boolean;
  transactionTypes: BillTransactionType[];
  exemptImported: boolean;
  /** `yyyy-MM-dd`; bills dated earlier are exempt. Absent = every bill. */
  fromDate?: string;
}

/**
 * A note rule (Settings → Note rules; see `note-rules.ts`): a debit note against an invoice of these
 * sub categories — a SUPPLY-60% or SUPPLY-70% invoice, its balance billed by the note — takes these
 * deductions of the invoice plus its notes rather than of the note alone.
 */
export interface NoteRule {
  id: string;
  name: string;
  active: boolean;
  /** Sub categories of the invoice the debit note is raised against. */
  billTypeIds: string[];
  /** Deduction heads taken of the invoice plus its notes; any other head stays on the note's own value. */
  deductionTypeIds: string[];
  /**
   * Whether such notes count in the invoice's raised-vs-certified comparison. Off by default: they
   * bill the balance of the value, while the client certifies the invoice at its own value.
   */
  countInCertification: boolean;
}

/** Who does a workflow stage: anyone with the role permission, named people, or the bill's collection owner. */
export const WORKFLOW_ASSIGNMENTS = ['permission', 'users', 'collection_owner'] as const;
export type WorkflowAssignment = (typeof WORKFLOW_ASSIGNMENTS)[number];

/** One step of the workflow (Settings → Workflow), in order; see `workflow.ts`. */
export interface WorkflowStepSetting {
  /** The step's id, stored on a bill as its `workflowStatus`. A default step keeps its key. */
  status: BillWorkflowStatus;
  /** Its name ("Submitted", "Site check"). */
  label: string;
  /** The button that moves a bill into it ("Submit", "Mark bill raised"). */
  actionLabel: string;
  /** What being at this step means, shown in Settings and on hover. */
  description: string;
  /**
   * The role permissions that move a bill in when nobody is named — any one of them is enough
   * (Bills · Verify or Approve). Never empty.
   */
  permissions: WorkflowStepPermission[];
  /** Reaching this step locks amounts, GST and deductions (Edit After Approval and a reason to change). */
  locksAmounts: boolean;
  /** A bill at this step can be returned to its preparer for correction. */
  canReturn: boolean;
  /** False skips the step — any step but Bill Raised, Certified by Client and Closed. */
  enabled: boolean;
  assignment: WorkflowAssignment;
  /** Named people (with `users`), or backups to the collection owner. */
  userIds: string[];
  /** Only the named people — permission holders cannot do the stage. */
  onlyAssigned: boolean;
  /** Tell the named people when a bill is waiting for them. */
  notify: boolean;
}

export interface BillTrackingSettings {
  /** Amounts within this many rupees of each other are treated as equal. */
  tolerance: number;
  /** Round net receivable to the whole rupee, as the legacy sheet's ROUND(…, 0) does. */
  roundNetToRupee: boolean;
  /** GST rate the bill form starts with. */
  defaultGstRate: number;
  /** Round percentage-calculated deductions (TDS, cess…) to the whole rupee. */
  roundDeductionsToRupee: boolean;
  defaultCreditDays: number;
  defaultAgeingBasis: AgeingBasis;
  ageingBuckets: AgeingBucketConfig[];
  /** Outstanding bill with no follow-up for this many days raises an exception. */
  noFollowUpDays: number;
  /** "Old outstanding" exception threshold in days. */
  oldOutstandingDays: number;
  /** Bills at or above this net receivable count as high value. */
  highValueThreshold: number;
  numbering: BillNumberingConfig;
  /** Receipts only against bills the client has certified (Settings → Workflow). */
  certificationBeforeReceipt: CertificationReceiptRule;
  /** Which debit notes the client certifies (Settings → Workflow); credit notes never are. */
  debitNoteCertification: DebitNoteCertification;
  /** Debit notes whose deductions are taken of the invoice plus its notes (Settings → Note rules). */
  noteRules: NoteRule[];
  /**
   * The value basis a new invoice starts with, by sub category (Settings → Deduction types, All
   * projects). A project's own rules come first (`ProjectProfile.valueBasisRules`). Absent on older docs.
   */
  valueBasisRules?: ValueBasisRule[];
  /** Per-stage workflow settings, one per stage after Draft. */
  workflowSteps: WorkflowStepSetting[];
  /** What is looked at before a save, and how firmly (Settings → Checks; `checks.ts`). Absent = the standard levels. */
  checks?: Partial<BtCheckLevels>;
  /**
   * Bills not yet raised to the client count as billed and outstanding. Off by default: they are shown
   * as "Not yet raised", apart from what the client owes (`countsAsRaised` in workflow.ts).
   */
  countUnraised?: boolean;
  /**
   * Outstanding, ageing and retention are read over every year unless a year is chosen — what is owed
   * does not lapse on 31 March. False = they open on the current year. On by default.
   */
  balancesAllYears?: boolean;
  /** Month keys (`yyyy-MM`) closed for normal editing. */
  closedMonths: string[];
  /** Legacy `TAXABLE / ADVANCE` value that marks a proforma invoice row (the PI report filter). */
  piMarker: string;
  updatedAt?: string;
  updatedBy?: string;
}

/** Remembered Excel-name → project-master mapping, so the second import needs no confirmation. */
export interface ProjectNameMapping {
  /** Normalised Excel project name. */
  key: string;
  excelName: string;
  projectId: string;
  projectName: string;
  createdBy?: string;
  createdAt?: string;
}

/**
 * Bill Tracking's own attributes of a project. The global project master has no DGM office, and
 * its client link is optional and only used by Project Management, so the reporting dimensions this
 * module needs live here, keyed by the master's project id — never a second project list.
 */
export interface ProjectProfile {
  projectId: string;
  dgmOffice?: string;
  /** Overrides the project master's client when that is blank or wrong for billing purposes. */
  clientId?: string;
  clientName?: string;
  /** Overrides the client's payment terms for this project's due dates. */
  creditDays?: number;
  /**
   * The project's own settings for deduction heads (Settings → Deduction types, a project chosen):
   * each overrides the master for this project only. A head without one follows the master.
   */
  deductionTypes?: DeductionTypeOverride[];
  /** The project's own value basis rules, tried before the default ones (`value-basis.ts`). */
  valueBasisRules?: ValueBasisRule[];
}

/**
 * How a bill's taxable relates to the value of the work, and what "% of Value" deductions are taken
 * of (`value-basis.ts`):
 *
 *   value after the discount  C = value executed × (100 − discountPercent)%
 *   taxable                   E = C × taxableShare%
 *   "% of Value" base         V = C × valueShare%
 */
export interface ValueBasisTerms {
  /** Discount % on the value of the work executed; 0 = none. */
  discountPercent: number;
  /** The share of the discounted value billed as the taxable: 90 when 10% is held back. */
  taxableShare: number;
  /** The share of the discounted value "% of Value" deductions are taken of: 100 = all of it, 90 = against 90%. */
  valueShare: number;
}

/** A value basis rule (Settings → Deduction types): the terms an invoice of these sub categories starts with. */
export interface ValueBasisRule extends ValueBasisTerms {
  id: string;
  name: string;
  active: boolean;
  /** Sub categories it applies to; empty = every invoice. */
  billTypeIds: string[];
}

/** A bill's own value basis: the value of the work executed and the terms, kept as saved. */
export interface BillValueBasis extends ValueBasisTerms {
  /** Value of the work executed at 100%, before any discount — the invoice's "Total (A)". */
  executedValue: number;
  /** The rule it started from, if any, and its name then. */
  ruleId?: string;
  ruleName?: string;
}

/**
 * One deduction head as a project configures it (`deduction-types.ts`). Only how the deduction is
 * worked out, and whether it is offered, can differ: the name, code and kind stay the master's, so
 * reports, the importer and the retention ledger read every project alike. An absent field follows
 * the master; `null` clears a master's default % or GST % for this project.
 */
export interface DeductionTypeOverride {
  deductionTypeId: string;
  active?: boolean;
  calculation?: DeductionTypeMaster['calculation'];
  defaultPercent?: number | null;
  percentBase?: DeductionTypeMaster['percentBase'];
  baseLessTypeIds?: string[];
  gstApplicable?: boolean;
  gstRate?: number | null;
}

export interface BillTrackingConfig {
  settings: BillTrackingSettings;
  /** Main categories (shared by every project). */
  billCategories: BillCategoryMaster[];
  /** Sub categories (per project). */
  billTypes: BillTypeMaster[];
  deductionTypes: DeductionTypeMaster[];
  stages: BillStageMaster[];
  projectMappings: ProjectNameMapping[];
  projectProfiles: ProjectProfile[];
}

/* ── records ─────────────────────────────────────────────────────────────── */

export interface BillDeduction {
  /** Stable within the bill. */
  id: string;
  deductionTypeId: string;
  deductionTypeName: string;
  kind: DeductionKind;
  /**
   * The total deducted (base + GST on it). Signed: a negative deduction adds to the net (legacy
   * crop-compensation rows rely on this).
   */
  amount: number;
  /** Deduction before GST; equals `amount` when no GST applies. */
  baseAmount?: number;
  /** GST % and amount added on the deduction, for GST-applicable deduction types. */
  gstRate?: number;
  gstAmount?: number;
  /** That GST split like the bill's: CGST + SGST (half the rate each) or IGST. */
  cgstRate?: number;
  sgstRate?: number;
  igstRate?: number;
  cgstAmount?: number;
  sgstAmount?: number;
  igstAmount?: number;
  /** The GST amounts were typed to match the client's figures rather than computed. */
  gstManual?: boolean;
  percentage?: number;
  /** What the percentage was taken of (taxable or gross, less any configured deductions). */
  calculationBase?: number;
  /**
   * On a debit note under a note rule: the invoice plus its notes up to this one (taxable, or gross for
   * a head taken on gross), as it stood when the note was saved. A percentage line is taken of it; an
   * amount line is read against it for its retention rate (`note-rules.ts`).
   */
  invoiceBase?: number;
  /**
   * With `invoiceBase`: what the invoice and the earlier notes already hold at this head and rate,
   * taken off the line — so two balance notes never hold the same retention twice.
   */
  heldBefore?: number;
  /** Taken of the note's own value although a note rule covers its head — chosen on the line. */
  ownBase?: boolean;
  remarks?: string;
  deductionDate?: string;
}

/** One line of a receipt's allocation, mirrored onto the bill so its totals stay derivable. */
export interface BillCollectionRef {
  collectionId: string;
  receiptDate: string;
  amount: number;
  status: CollectionStatus;
  utrNumber?: string;
  paymentMode?: PaymentMode;
}

export interface DueDateRevision {
  previousDueDate?: string;
  dueDate: string;
  reason: string;
  changedBy: string;
  changedByName?: string;
  changedAt: string;
}

/**
 * The client's certification of a bill: what they approved and what they deduct, which can differ
 * from what SEL raised (a lower measured quantity, an extra penalty, a different TDS base). It is
 * recorded beside the raised figures, never over them. Its deductions replace the raised ones in
 * the bill's totals (`effectiveDeductions`) — a deduction change needs no document; a change of the
 * taxable or its GST is settled by a credit (or debit) note against the raised bill.
 * `certification.ts` compares raised, notes and certified.
 */
export interface BillCertification {
  certifiedDate: string;
  /** The client's certificate / measurement-book / RA reference. */
  reference?: string;
  /** Who certified it on the client's side. */
  certifiedBy?: string;
  taxableAmount: number;
  gstType?: GstType;
  gstPercent?: number;
  cgstRate?: number;
  sgstRate?: number;
  igstRate?: number;
  cgstAmount?: number;
  sgstAmount?: number;
  igstAmount?: number;
  gstAmount: number;
  grossAmount: number;
  /**
   * What "% of Value" deductions were taken of, from the bill's value basis and the certified taxable
   * (`certifiedValueBase`). Absent when the bill has no basis — the certified taxable then.
   */
  valueBase?: number;
  /** Retention bill only: the claim as certified. It applies directly (no note). Absent = as raised. */
  retentionClaimed?: number;
  deductions: BillDeduction[];
  totalDeduction: number;
  /** Gross (plus a retention bill's claim) less deductions, rounded like a bill's net. */
  netAmount: number;
  remarks?: string;
  /** 1 on first record, +1 on every change. */
  revision: number;
  recordedBy: string;
  recordedByName?: string;
  recordedAt: string;
  updatedBy?: string;
  updatedByName?: string;
  updatedAt?: string;
}

export const CERTIFICATION_STATES = ['not_certified', 'matched', 'adjustment_pending'] as const;
export type CertificationState = (typeof CERTIFICATION_STATES)[number];

export const CERTIFICATION_STATE_LABELS: Record<CertificationState, string> = {
  not_certified: 'Awaiting certification',
  matched: 'Certified · matched',
  adjustment_pending: 'Certified · note pending',
};

export interface Bill {
  id: string;
  financialYear: string;
  /** Legacy `Sl. No.` — preserved verbatim, never renumbered. */
  serialNumber?: number;
  /** Legacy `Bill Sl No.` / generated bill number. */
  billSerialNumber?: string;
  transactionType: BillTransactionType;
  /** Credit/debit note: the invoice it adjusts (required for a credit note entered in SEL LIVE). */
  againstBillId?: string;
  /** Snapshot of that invoice's reference and date, so the link reads even if it is later edited. */
  againstBillRef?: string;
  againstBillDate?: string;
  /**
   * A debit note a note rule leaves out of its invoice's raised-vs-certified comparison: it bills the
   * balance of the value rather than correcting the invoice. Set when the note is saved.
   */
  outsideCertification?: boolean;
  /**
   * A note raised to settle a debit note's own certification — against the same invoice, compared with
   * that debit note rather than the invoice. Its reference is kept as `adjustsNoteRef`.
   */
  adjustsNoteId?: string;
  adjustsNoteRef?: string;
  /** `undefined` for non-GST rows (the legacy sheet writes `NA`). */
  gstInvoiceNumber?: string;
  billDate: string;
  submissionDate?: string;
  passedDate?: string;
  /** Due date currently in force (revised if any revision exists). */
  dueDate?: string;
  originalDueDate?: string;
  dueDateRevisions?: DueDateRevision[];
  expectedPaymentDate?: string;

  projectId: string;
  projectNameSnapshot: string;
  clientId?: string;
  clientNameSnapshot?: string;
  dgmOffice?: string;

  description?: string;
  billTypeId?: string;
  billTypeName: string;
  /** Main category id, and its name when the bill was saved (kept if the category is later renamed or deleted). */
  billCategory: BillCategory;
  billCategoryName?: string;
  isRetentionBill: boolean;

  taxableAmount: number;
  /**
   * Invoice only: how the taxable relates to the value of the work (`value-basis.ts`) — billed at a
   * share of it, or after a discount — and so what "% of Value" deductions (retention) are taken of.
   */
  valueBasis?: BillValueBasis;
  /** Derived from `valueBasis`: what "% of Value" deductions are taken of. Absent = the taxable. */
  valueBase?: number;
  /** Total GST: CGST + SGST, or IGST. Imported legacy rows carry only this total. */
  gstAmount: number;
  /** Total GST rate %. */
  gstPercent?: number;
  /** `cgst-sgst` within the issuing registration's state, `igst` across states, `none` for non-GST. */
  gstType?: GstType;
  cgstRate?: number;
  sgstRate?: number;
  igstRate?: number;
  cgstAmount?: number;
  sgstAmount?: number;
  igstAmount?: number;
  /** SEL's GST registration that issues the invoice, with its GSTIN at the time. */
  gstRegistrationId?: string;
  gstRegistrationLabel?: string;
  gstRegistrationGstin?: string;
  /** The client's GSTIN at the time of the bill. */
  clientGstin?: string;
  /** The deductions as raised. Once certified, the certification's deductions apply instead (`effectiveDeductions`). */
  deductions: BillDeduction[];
  /**
   * Retention bill only: the retention slab it releases (head + rate, rate null = the head's fixed
   * amounts). Receipts on the bill release that slab. Absent = not tied to a slab.
   */
  releasesRetention?: { deductionTypeId: string; rate: number | null };
  /**
   * Retention bill only: the retention it claims back (`retention-bill.ts`). It was billed and taxed
   * on the original invoices, so the bill carries no taxable or GST; its net is this less what the
   * client deducts on it. Absent on other bills.
   */
  retentionClaimed?: number;
  /**
   * The client's certified figures, once recorded (invoices and retention bills — never notes). Its
   * deductions replace the raised ones in every total below; a change of taxable or GST is settled
   * by a credit / debit note against the bill instead.
   */
  certification?: BillCertification;

  /* derived — written only by the server from the source values above */
  grossAmount: number;
  /** Total, statutory and retention of the effective deductions — the certified ones once certified. */
  totalDeduction: number;
  statutoryDeduction: number;
  retentionDeducted: number;
  /** Gross (plus a retention bill's effective claim) less the effective deductions. */
  netReceivable: number;
  /**
   * The raised deductions' total and the net they give. Equal to the two above until the bill is
   * certified. Absent on bills stored before 2026-10-27 — read `totalDeduction` / `netReceivable`
   * then (those were still the raised figures).
   */
  raisedTotalDeduction?: number;
  raisedNetReceivable?: number;
  totalReceived: number;
  outstandingAmount: number;
  /** Net − received; positive = short-paid, negative = surplus. Same sign as the legacy sheet. */
  shortfallSurplus: number;
  lastReceiptDate?: string;
  paymentStatus: BillPaymentStatus;
  /** Set when a finance admin overrides the computed status (with a reason). */
  paymentStatusOverride?: { status: BillPaymentStatus; reason: string; by: string; at: string };

  collections: BillCollectionRef[];

  workflowStatus: BillWorkflowStatus;
  returnedFrom?: BillWorkflowStatus;
  currentStage?: string;

  targetWeek?: string;
  receivedWeek?: string;
  collectionOwnerId?: string;
  collectionOwnerName?: string;

  /* retention */
  retentionExpectedReleaseDate?: string;
  retentionDisputed?: boolean;

  /* follow-up rollups (maintained when follow-ups are written) */
  lastFollowUpDate?: string;
  nextFollowUpDate?: string;
  nextCommitmentDate?: string;
  nextCommitmentAmount?: number;

  remarks?: string;
  typeV2?: string;
  /** Legacy `TAXABLE / ADVANCE`: `BILL` or `PI`. */
  taxableOrAdvance?: string;

  /* legacy import trail */
  legacyStatus?: string;
  legacyTimestamp?: string;
  importedNetAmount?: number;
  importedTotalDeduction?: number;
  importedReceived?: number;
  /** Set when imported net ≠ calculated net beyond tolerance; cleared when finance resolves it. */
  netMismatch?: { imported: number; calculated: number; resolvedBy?: string; resolvedAt?: string; resolution?: string };
  importJobId?: string;
  importRowNumber?: number;
  importFingerprint?: string;
  source: 'manual' | 'excel_import' | 'api';

  /** Lower-cased tokens for the register's search box. */
  searchTokens: string[];
  /**
   * Not yet raised to the client, so left out of what is billed and owed. Worked out when bills are read
   * (`markUnraised`); never stored.
   */
  unraised?: boolean;
  /** Bumped on every write; the import rollback refuses a bill whose version moved past the import. */
  version: number;

  createdAt: string;
  createdBy: string;
  createdByName?: string;
  updatedAt: string;
  updatedBy: string;
  updatedByName?: string;
  isDeleted: boolean;
  deletedAt?: string;
  deletedBy?: string;
  deleteReason?: string;
}

export interface CollectionAllocation {
  billId: string;
  billSerialNumber?: string;
  gstInvoiceNumber?: string;
  projectId: string;
  projectNameSnapshot: string;
  amount: number;
}

export interface BillCollection {
  id: string;
  financialYear: string;
  receiptDate: string;
  amount: number;
  /** Sum of `allocations`; `amount − allocatedAmount` is held unallocated (needs permission). */
  allocatedAmount: number;
  unallocatedAmount: number;
  allocations: CollectionAllocation[];
  /** Denormalised for `array-contains` queries from a bill / project. */
  billIds: string[];
  projectIds: string[];
  clientId?: string;
  clientNameSnapshot?: string;
  paymentMode?: PaymentMode;
  bankReference?: string;
  utrNumber?: string;
  bankAccountId?: string;
  bankAccountName?: string;
  /** The Bank Balance `bankExpenses` Credit this verified receipt posted; cleared when cancelled. */
  bankExpenseId?: string;
  paymentAdviceDocumentId?: string;
  remarks?: string;
  status: CollectionStatus;
  source: 'manual' | 'excel_import' | 'api';
  importJobId?: string;
  createdBy: string;
  createdByName?: string;
  createdAt: string;
  /** Set by the form, so a save sent twice (a lost reply, a double click) records one receipt. */
  requestId?: string;
  verifiedBy?: string;
  verifiedByName?: string;
  verifiedAt?: string;
  cancelledBy?: string;
  cancelledAt?: string;
  cancelReason?: string;
  updatedAt: string;
}

export interface RetentionRelease {
  id: string;
  projectId: string;
  projectNameSnapshot: string;
  /** Bill whose retention is being released, when known. */
  againstBillId?: string;
  againstBillSerial?: string;
  /** Retention bill or collection that carried the release, when there is one. */
  retentionBillId?: string;
  collectionId?: string;
  kind: DeductionKind;
  /**
   * The slab released (see `retention.ts`): the retention head and its rate — null for the head's
   * fixed amounts. Absent = not tied to a slab (counted at project level).
   */
  deductionTypeId?: string;
  rate?: number | null;
  releaseDate: string;
  amount: number;
  remarks?: string;
  status: 'active' | 'cancelled';
  createdBy: string;
  createdByName?: string;
  createdAt: string;
  cancelledBy?: string;
  cancelledAt?: string;
  cancelReason?: string;
}

export interface BillFollowUp {
  id: string;
  billId: string;
  projectId: string;
  followUpDate: string;
  method: FollowUpMethod;
  contactPerson?: string;
  discussion: string;
  nextFollowUpDate?: string;
  ownerId?: string;
  ownerName?: string;
  commitment?: {
    date: string;
    amount: number;
    confidence?: 'low' | 'medium' | 'high';
    status: CommitmentStatus;
    fulfilledAmount?: number;
    fulfilledDate?: string;
    revisedToFollowUpId?: string;
  };
  status: 'open' | 'closed';
  createdBy: string;
  createdByName?: string;
  createdAt: string;
}

export interface BillComment {
  id: string;
  billId: string;
  text: string;
  mentions: string[];
  createdBy: string;
  createdByName?: string;
  createdAt: string;
}

export interface BillDocument {
  id: string;
  billId: string;
  category: BillDocumentCategory;
  fileName: string;
  contentType?: string;
  size?: number;
  storagePath: string;
  downloadUrl?: string;
  uploadedBy: string;
  uploadedByName?: string;
  uploadedAt: string;
  isDeleted?: boolean;
}

export interface CollectionTarget {
  id: string;
  financialYear: string;
  /** ISO week key, e.g. `2026-W41`. */
  week: string;
  /** Optional narrowing; a target with neither is the company-wide target for the week. */
  projectId?: string;
  projectNameSnapshot?: string;
  billId?: string;
  amount: number;
  responsibleId?: string;
  responsibleName?: string;
  probability?: number;
  expectedDate?: string;
  remarks?: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface BillActivity {
  id: string;
  /** `bill`, `collection`, `import`, `settings`, … */
  entityType: string;
  entityId: string;
  billId?: string;
  action: string;
  summary: string;
  previous?: Record<string, unknown>;
  next?: Record<string, unknown>;
  reason?: string;
  actorId: string;
  actorName?: string;
  at: string;
  userAgent?: string;
}

/* ── import ──────────────────────────────────────────────────────────────── */

export const IMPORT_JOB_STATUSES = ['previewed', 'importing', 'completed', 'partial', 'failed', 'rolled_back'] as const;
export type ImportJobStatus = (typeof IMPORT_JOB_STATUSES)[number];

export interface ImportReconciliationTotals {
  bills: number;
  taxable: number;
  gst: number;
  gross: number;
  deduction: number;
  net: number;
  received: number;
  outstanding: number;
  retention: number;
}

export interface BillImportJob {
  id: string;
  jobNumber: string;
  fileName: string;
  fileSize?: number;
  /** SHA-256 of the uploaded file, so a re-upload of the same workbook is recognisable. */
  checksum: string;
  sheetName: string;
  financialYear?: string;
  storagePath?: string;
  rowsDetected: number;
  rowsValid: number;
  rowsWarning: number;
  rowsFailed: number;
  rowsDuplicate: number;
  rowsImported: number;
  rowsUpdated: number;
  rowsSkipped: number;
  rowsPending: number;
  status: ImportJobStatus;
  /** Totals as the workbook states them (over the rows selected for import). */
  excelTotals?: ImportReconciliationTotals;
  uploadedBy: string;
  uploadedByName?: string;
  uploadedAt: string;
  completedAt?: string;
  rolledBackAt?: string;
  rolledBackBy?: string;
  rollbackReason?: string;
}

export type ImportRowAction = 'import' | 'skip' | 'update' | 'import_new';
export type ImportRowState = 'pending' | 'imported' | 'updated' | 'skipped' | 'failed' | 'rolled_back';
