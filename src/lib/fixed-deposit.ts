import type { Timestamp } from "firebase/firestore";
import type { BGPeople, BGPlanStage } from "./bank-guarantee-config";

export const FD_COLLECTIONS = {
  deposits: "fixedDeposits",
  assignments: "fdAssignments",
  reservations: "fdReservations",
  renewals: "fdRenewals",
  closures: "fdClosures",
  releases: "fdReleaseRequests",
  replacements: "fdReplacementRequests",
  documents: "documents",
  interestTransactions: "interestTransactions",
  approvals: "approvals",
  audit: "auditLogs",
  notifications: "userNotifications",
  snapshots: "fdMonthlySnapshots",
  lc: "lettersOfCredit",
  bg: "bankGuarantees",
} as const;

export const FD_SETTINGS_PATH = ["settings", "fixedDeposit"] as const;
export const FD_PERMISSION_MODULE = "Fixed Deposit Management";

export const FD_STATUSES = [
  "DRAFT",
  "PENDING_APPROVAL",
  "APPROVED",
  "ACTIVE",
  "PARTIALLY_UTILIZED",
  "FULLY_UTILIZED",
  "MATURITY_APPROACHING",
  "MATURED",
  "RENEWAL_PENDING",
  "RENEWED",
  "CLOSURE_PENDING",
  "CLOSED",
  "PREMATURELY_CLOSED",
  "REPLACED",
  "CANCELLED",
  "ON_HOLD",
] as const;

export type FDStatus = (typeof FD_STATUSES)[number];

export const FD_ASSIGNMENT_STATUSES = [
  "RESERVED",
  "PENDING_APPROVAL",
  "ACTIVE",
  "PARTIALLY_RELEASED",
  "RELEASED",
  "REPLACED",
  "CANCELLED",
  "REJECTED",
  "EXPIRED",
] as const;

export type FDAssignmentStatus = (typeof FD_ASSIGNMENT_STATUSES)[number];

export const FD_TYPES = [
  ["REGULAR", "Regular FD"],
  ["TAX_SAVING", "Tax-saving FD"],
  ["CUMULATIVE", "Cumulative FD"],
  ["NON_CUMULATIVE", "Non-cumulative FD"],
  ["MARGIN", "Margin FD"],
  ["SECURITY", "Security FD"],
  ["SWEEP", "Sweep FD"],
  ["SHORT_TERM", "Short-term Deposit"],
  ["LONG_TERM", "Long-term Deposit"],
  ["OTHER", "Other"],
] as const;

export const FD_PURPOSES = [
  ["GENERAL_INVESTMENT", "General Investment"],
  ["BG_MARGIN", "BG Margin"],
  ["LC_MARGIN", "LC Margin"],
  ["BG_LC_MARGIN", "Combined BG and LC Margin"],
  ["SECURITY_DEPOSIT", "Security Deposit"],
  ["STATUTORY_DEPOSIT", "Statutory Deposit"],
  ["TENDER_DEPOSIT", "Tender Deposit"],
  ["CLIENT_REQUIREMENT", "Client Requirement"],
  ["OTHER", "Other"],
] as const;

export const INTEREST_METHODS = [
  "SIMPLE",
  "COMPOUND",
  "BANK_PROVIDED",
  "MANUAL",
] as const;

export const INTEREST_FREQUENCIES = [
  "Monthly",
  "Quarterly",
  "Half-yearly",
  "Annually",
  "On maturity",
] as const;

export const SOURCE_OF_FUNDS = [
  "Current Account",
  "Cash Credit Account",
  "Project Receipt",
  "General Fund",
  "Margin Transfer",
  "Other",
] as const;

/** Interest the bank has paid on a deposit. Kept on the deposit itself. */
export interface FDInterestReceipt {
  id: string;
  date: Timestamp;
  /** Before TDS. */
  amount: number;
  tdsAmount: number;
  bankReference?: string;
  remarks?: string;
  addedBy: string;
  addedByName: string;
  addedAt: Timestamp;
}

export interface FixedDeposit {
  id: string;
  organizationId: string;
  organizationName?: string;
  referenceNumber: string;
  fdNumber: string;
  bankId: string;
  bankName: string;
  branchId?: string;
  branchName?: string;
  ifsc?: string;
  sourceAccountId?: string;
  sourceAccountNumber?: string;
  relationshipManager?: string;
  relationshipManagerPhone?: string;
  relationshipManagerEmail?: string;
  projectId?: string;
  projectName?: string;
  holderName: string;
  holderType?: string;
  jointHolderName?: string;
  nomineeName?: string;
  pan?: string;
  beneficialOwner?: string;
  fdType: string;
  depositCategory?: string;
  purpose: string;
  sourceOfFunds?: string;
  currency: string;
  principalAmount: number;
  interestRate: number;
  interestCalculationMethod: string;
  interestPaymentFrequency: string;
  tenureDays?: number;
  tenureMonths?: number;
  creationDate: Timestamp;
  valueDate: Timestamp;
  maturityDate: Timestamp;
  expectedInterest: number;
  maturityAmount: number;
  expectedTds: number;
  expectedNetProceeds: number;
  interestReceived?: number;
  prematureClosurePenalty?: number;
  eligibleMarginPercentage: number;
  eligibleValue: number;
  bgUtilizedAmount: number;
  lcUtilizedAmount: number;
  reservedAmount: number;
  totalUtilizedAmount: number;
  availableAmount: number;
  lienMarked: boolean;
  lienHolder?: string;
  lienDate?: Timestamp | null;
  lienAmount?: number;
  lienPurpose?: string;
  bankConfirmationReference?: string;
  autoRenewal: boolean;
  status: FDStatus;
  renewalStatus?: string;
  closureStatus?: string;
  documentComplete: boolean;
  approvalStatus: "DRAFT" | "PENDING" | "APPROVED" | "REJECTED" | "RETURNED";
  approvalComments?: string;
  approvalId?: string;
  /** False: it became active without an approver, because approval was off. */
  approvalNeeded?: boolean;
  interestReceipts?: FDInterestReceipt[];
  tdsDeducted?: number;
  /** Used before it was entered here, so no assignment stands behind it. */
  openingBgAmount?: number;
  openingLcAmount?: number;
  /** The deposit this one renewed, and the one that renewed it. */
  /** "excel_import" for one brought in from a file. */
  source?: string;
  previousFdId?: string;
  previousFdNumber?: string;
  renewedAsFdId?: string;
  renewedAsFdNumber?: string;
  renewalNumber?: number;
  remarks?: string;
  fdReceiptUrl?: string;
  bankAdviceUrl?: string;
  createdBy: string;
  createdByName: string;
  createdAt: Timestamp;
  updatedBy: string;
  updatedByName: string;
  updatedAt: Timestamp;
  approvedBy?: string;
  approvedByName?: string;
  approvedAt?: Timestamp;
  workflowStage?:
    | "DRAFT"
    | "FINANCE_VERIFICATION"
    | "AUTHORIZED_APPROVAL"
    | "BANK_CONFIRMATION"
    | "COMPLETED";
  currentAssigneeIds?: string[];
  holdReason?: string;
  reopenedAt?: Timestamp;
  isDeleted: boolean;
  deletedByName?: string;
  deletionReason?: string;
}

export interface FDAssignment {
  id: string;
  organizationId: string;
  fdId: string;
  fdNumber: string;
  instrumentType: "BG" | "LC";
  instrumentId: string;
  instrumentNumber: string;
  bankId: string;
  bankName: string;
  projectId?: string;
  projectName?: string;
  partyName?: string;
  assignmentAmount: number;
  releasedAmount: number;
  activeAmount: number;
  assignmentDate: Timestamp;
  obligationEndDate?: Timestamp | null;
  expectedReleaseDate?: Timestamp | null;
  actualReleaseDate?: Timestamp | null;
  marginPercentage?: number;
  purpose?: string;
  status: FDAssignmentStatus;
  approvalId?: string;
  reservationId?: string;
  previousFdId?: string;
  previousAssignmentId?: string;
  remarks?: string;
  createdBy: string;
  createdByName: string;
  createdAt: Timestamp;
  updatedBy: string;
  updatedByName?: string;
  updatedAt: Timestamp;
  releasedBy?: string;
  releasedByName?: string;
  releaseReference?: string;
  exceptionApproved?: boolean;
  exceptionReason?: string;
  reservationExpiryDate?: Timestamp | null;
}

export interface FDReservation {
  id: string;
  organizationId: string;
  fdId: string;
  fdNumber: string;
  assignmentId: string;
  instrumentType: "BG" | "LC";
  instrumentId: string;
  instrumentNumber: string;
  amount: number;
  reservedAt: Timestamp;
  expiryDate: Timestamp;
  status: "ACTIVE" | "CONVERTED" | "EXPIRED" | "CANCELLED";
  createdBy: string;
  createdByName: string;
  releasedAt?: Timestamp;
  releasedBy?: string;
  remarks?: string;
}

export interface FDRenewal {
  id: string;
  organizationId: string;
  oldFdId: string;
  oldFdNumber: string;
  newFdId?: string;
  newFdNumber?: string;
  oldPrincipalAmount: number;
  oldMaturityAmount: number;
  interestReceived: number;
  tdsAmount: number;
  renewalPrincipalAmount: number;
  additionalDepositAmount: number;
  withdrawalAmount: number;
  newInterestRate: number;
  newMaturityDate: Timestamp;
  /** The day the renewed deposit starts. Older requests have none. */
  newValueDate?: Timestamp;
  newMaturityAmount: number;
  renewalRequestDate: Timestamp;
  bankSubmissionDate?: Timestamp | null;
  bankConfirmationDate?: Timestamp | null;
  renewalReason?: string;
  bankConfirmationReference?: string;
  approvalId?: string;
  approvedBy?: string;
  approvedByName?: string;
  approvedAt?: Timestamp;
  assignmentsTransferred: boolean;
  status:
    | "REQUESTED"
    | "PENDING_APPROVAL"
    | "SUBMITTED_TO_BANK"
    | "RENEWED"
    | "REJECTED"
    | "CANCELLED";
  remarks?: string;
  createdBy: string;
  createdByName: string;
  createdAt: Timestamp;
}

export interface FDClosure {
  id: string;
  organizationId: string;
  fdId: string;
  fdNumber: string;
  closureType: "NORMAL_MATURITY" | "PREMATURE" | "PARTIAL" | "AFTER_RENEWAL";
  requestDate: Timestamp;
  proposedClosureDate: Timestamp;
  actualClosureDate?: Timestamp | null;
  principalAmount: number;
  expectedInterest: number;
  actualInterest: number;
  tdsAmount: number;
  penaltyAmount: number;
  otherCharges: number;
  netProceeds: number;
  creditAccountId: string;
  bankReference?: string;
  activeAssignmentCount: number;
  blockingAssignmentAmount: number;
  status:
    | "REQUESTED"
    | "PENDING_APPROVAL"
    | "SUBMITTED_TO_BANK"
    | "BANK_CONFIRMED"
    | "AMOUNT_RECEIVED"
    | "COMPLETED"
    | "REJECTED"
    | "CANCELLED";
  approvalId?: string;
  approvalNote?: string;
  supportingDocumentUrl?: string;
  financialLoss?: number;
  remarks?: string;
  createdBy: string;
  createdByName: string;
  createdAt: Timestamp;
}

export interface FDReleaseRequest {
  id: string;
  organizationId: string;
  assignmentId: string;
  fdId: string;
  fdNumber: string;
  instrumentType: "BG" | "LC";
  instrumentNumber: string;
  releaseType: "PARTIAL" | "FULL";
  releaseAmount: number;
  requestDate: Timestamp;
  effectiveReleaseDate: Timestamp;
  reason: string;
  bankConfirmationReference?: string;
  supportingDocumentUrl?: string;
  authorizedOverride: boolean;
  status:
    | "REQUESTED"
    | "PENDING_APPROVAL"
    | "APPROVED"
    | "COMPLETED"
    | "REJECTED"
    | "CANCELLED";
  approvalId?: string;
  createdBy: string;
  createdByName: string;
  createdAt: Timestamp;
  approvedBy?: string;
  approvedByName?: string;
  approvedAt?: Timestamp;
  comments?: string;
}

export interface FDReplacementRequest {
  id: string;
  organizationId: string;
  oldFdId: string;
  oldFdNumber: string;
  oldAssignmentId: string;
  replacementFdId: string;
  replacementFdNumber: string;
  replacementAmount: number;
  reason: string;
  /** Why a check that stops was gone past, when one was. */
  exceptionReason?: string;
  bankConfirmationReference?: string;
  status:
    | "REQUESTED"
    | "PENDING_APPROVAL"
    | "APPROVED"
    | "NEW_ASSIGNMENT_ACTIVE"
    | "BANK_CONFIRMED"
    | "COMPLETED"
    | "REJECTED"
    | "CANCELLED";
  approvalId?: string;
  newAssignmentId?: string;
  createdBy: string;
  createdByName: string;
  createdAt: Timestamp;
  updatedAt: Timestamp;
  approvedBy?: string;
  approvedAt?: Timestamp;
}

export interface FDDocument {
  id: string;
  organizationId: string;
  fdId: string;
  documentType: string;
  fileName: string;
  fileUrl: string;
  storagePath: string;
  version: number;
  expiryDate?: Timestamp | null;
  remarks?: string;
  status: "ACTIVE" | "ARCHIVED";
  uploadedBy: string;
  uploadedByName: string;
  uploadedAt: Timestamp;
}

export interface FDInterestTransaction {
  id: string;
  organizationId: string;
  fdId: string;
  fdNumber: string;
  transactionDate: Timestamp;
  expectedAmount: number;
  receivedAmount: number;
  tdsAmount: number;
  bankReference?: string;
  remarks?: string;
  createdBy: string;
  createdAt: Timestamp;
}

export interface FDAuditEntry {
  id: string;
  organizationId: string;
  module: "Fixed Deposit Management";
  recordType:
    | "FD"
    | "ASSIGNMENT"
    | "RENEWAL"
    | "CLOSURE"
    | "RELEASE"
    | "REPLACEMENT"
    | "DOCUMENT"
    | "SETTINGS"
    | "IMPORT";
  recordId: string;
  fdId?: string;
  action: string;
  summary: string;
  previousValue?: Record<string, unknown>;
  newValue?: Record<string, unknown>;
  reason?: string;
  approvalReference?: string;
  userId: string;
  userName: string;
  userRole?: string;
  page?: string;
  createdAt: Timestamp;
}

export interface FDApprovalRecord {
  id: string;
  organizationId: string;
  module: "Fixed Deposit Management";
  recordType:
    "FD" | "ASSIGNMENT" | "RENEWAL" | "CLOSURE" | "RELEASE" | "REPLACEMENT";
  recordId: string;
  fdId?: string;
  amount: number;
  requestedBy: string;
  requestedByName: string;
  requestedAt: Timestamp;
  requiredRole: string;
  status:
    | "PENDING"
    | "APPROVED"
    | "REJECTED"
    | "RETURNED"
    | "ON_HOLD"
    | "DOCUMENTS_REQUESTED"
    | "CANCELLED";
  /** What is asked for, in words. */
  summary?: string;
  /** The stages it goes through, as they stood when it was asked for, and the one this is. */
  plan?: BGPlanStage[];
  stageIndex?: number;
  stage?: string;
  approvers?: BGPeople;
  decidedBy?: string;
  decidedByName?: string;
  decidedAt?: Timestamp;
  comments?: string;
}

const SHORT_FORMS = /\b(Fd|Bg|Lc|Tds|Pan)\b/g;
const KNOWN_LABELS: Record<string, string> = Object.fromEntries([
  ...FD_TYPES,
  ...FD_PURPOSES,
  ["OTHER", "Other"],
]);
/** A stored code as people read it: "BG_MARGIN" is "BG Margin". */
export const fdStatusLabel = (status?: string) =>
  KNOWN_LABELS[status || ""] ??
  (status || "DRAFT")
    .toLowerCase()
    .replaceAll("_", " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase())
    .replace(SHORT_FORMS, (word) => word.toUpperCase());

export const toDate = (value?: Timestamp | Date | string | null) => {
  if (!value) return null;
  if (value instanceof Date) return value;
  if (typeof value === "string") {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  if (typeof value === "object" && "toDate" in value) return value.toDate();
  return null;
};

/** The day as people here have it, "2026-12-30": never moved by the time zone. */
export const toDateInput = (value?: Timestamp | Date | string | null) => {
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const parsed = toDate(value);
  return parsed
    ? `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, "0")}-${String(parsed.getDate()).padStart(2, "0")}`
    : "";
};
export const fdToday = () => toDateInput(new Date());
export const formatFdDate = (value?: Timestamp | Date | string | null) =>
  toDate(value)?.toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }) ?? "-";
/** Whole days from one "2026-12-30" to another. */
export const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);
/** A day so many months or days on. The 31st goes to the last day of a shorter month. */
export const addTenure = (from: string, months: number, days = 0) => {
  const [year, month, day] = from.split("-").map(Number);
  if (!year) return "";
  const last = new Date(year, month - 1 + months + 1, 0).getDate();
  return toDateInput(
    new Date(year, month - 1 + months, Math.min(day, last) + days, 12),
  );
};

export const daysUntil = (value?: Timestamp | Date | string | null) => {
  const target = toDateInput(value);
  return target ? daysBetween(fdToday(), target) : null;
};

export const calculateEligibleValue = (principal: number, percentage: number) =>
  Math.max(0, Number(((principal * percentage) / 100).toFixed(2)));

export const calculateAvailableAmount = (
  eligibleValue: number,
  bgUtilized: number,
  lcUtilized: number,
  reserved: number,
) =>
  Math.max(
    0,
    Number((eligibleValue - bgUtilized - lcUtilized - reserved).toFixed(2)),
  );

/** Two accounts at one bank are the same bank. */
export const sameBank = (
  one: { bankId?: string; bankName?: string },
  other: { bankId?: string; bankName?: string },
) => {
  const name = (value?: string) => (value || "").trim().toLowerCase();
  return (
    (Boolean(one.bankId) && one.bankId === other.bankId) ||
    (Boolean(name(one.bankName)) && name(one.bankName) === name(other.bankName))
  );
};

export const ACTIVE_FD_STATUSES: FDStatus[] = [
  "ACTIVE",
  "PARTIALLY_UTILIZED",
  "FULLY_UTILIZED",
  "MATURITY_APPROACHING",
];

export const CLOSED_FD_STATUSES: FDStatus[] = [
  "CLOSED",
  "PREMATURELY_CLOSED",
  "CANCELLED",
  "RENEWED",
  "REPLACED",
];

export const ACTIVE_ASSIGNMENT_STATUSES: FDAssignmentStatus[] = [
  "ACTIVE",
  "PARTIALLY_RELEASED",
];

export const RESERVED_ASSIGNMENT_STATUSES: FDAssignmentStatus[] = [
  "RESERVED",
  "PENDING_APPROVAL",
];

export const isActiveFd = (
  fd: Pick<FixedDeposit, "status" | "maturityDate">,
  asOn = new Date(),
) => {
  if (!ACTIVE_FD_STATUSES.includes(fd.status)) return false;
  const maturity = toDate(fd.maturityDate);
  if (!maturity) return true;
  maturity.setHours(0, 0, 0, 0);
  const startOfAsOn = new Date(asOn);
  startOfAsOn.setHours(0, 0, 0, 0);
  return maturity.getTime() >= startOfAsOn.getTime();
};

export const assignmentOutstanding = (
  assignment: Pick<
    FDAssignment,
    "assignmentAmount" | "releasedAmount" | "activeAmount"
  >,
) =>
  Math.max(
    0,
    Number(
      (
        Number(assignment.activeAmount) ||
        Number(assignment.assignmentAmount || 0) -
          Number(assignment.releasedAmount || 0)
      ).toFixed(2),
    ),
  );

/**
 * Initials-based organization code used inside an FD reference number
 * (`FD/{code}/{FY}/0001`). Shared by the create form and the importer so a migrated
 * deposit and a hand-keyed one are numbered identically.
 */
export const fdOrgCode = (name: string) => {
  const words = (name || "").trim().split(/\s+/).filter(Boolean);
  const initials = words
    .map((word) => word[0])
    .join("")
    .toUpperCase();
  return (
    (initials.length >= 2 ? initials : name || "")
      .replace(/[^A-Za-z0-9]/g, "")
      .slice(0, 8)
      .toUpperCase() || "ORG"
  );
};

export const financialYearForDate = (
  value?: Timestamp | Date | string | null,
) => {
  const date = toDate(value) || new Date();
  const startYear =
    date.getMonth() >= 3 ? date.getFullYear() : date.getFullYear() - 1;
  return `${startYear}-${String(startYear + 1).slice(-2)}`;
};

export const calculateMaturity = (input: {
  principal: number;
  annualRate: number;
  tenureDays?: number;
  tenureMonths?: number;
  method: string;
  frequency: string;
  manualMaturityAmount?: number;
  tdsPercentage?: number;
}) => {
  const years = input.tenureDays
    ? input.tenureDays / 365
    : (input.tenureMonths || 0) / 12;
  const principal = Math.max(0, input.principal || 0);
  const annualRate = Math.max(0, input.annualRate || 0) / 100;
  let maturityAmount = principal;
  if (input.method === "MANUAL" || input.method === "BANK_PROVIDED") {
    maturityAmount = Math.max(
      principal,
      input.manualMaturityAmount || principal,
    );
  } else if (input.method === "SIMPLE") {
    maturityAmount = principal * (1 + annualRate * years);
  } else {
    const compounds =
      input.frequency === "Monthly"
        ? 12
        : input.frequency === "Quarterly"
          ? 4
          : input.frequency === "Half-yearly"
            ? 2
            : 1;
    maturityAmount =
      principal * Math.pow(1 + annualRate / compounds, compounds * years);
  }
  maturityAmount = Number(maturityAmount.toFixed(2));
  const expectedInterest = Number(
    Math.max(0, maturityAmount - principal).toFixed(2),
  );
  const expectedTds = Number(
    (expectedInterest * ((input.tdsPercentage || 0) / 100)).toFixed(2),
  );
  return {
    expectedInterest,
    maturityAmount,
    expectedTds,
    expectedNetProceeds: Number((maturityAmount - expectedTds).toFixed(2)),
  };
};

export const deriveOperationalStatus = (fd: FixedDeposit): FDStatus => {
  if (
    [
      "ON_HOLD",
      "CANCELLED",
      "REPLACED",
      "PREMATURELY_CLOSED",
      "CLOSED",
      "RENEWED",
    ].includes(fd.status)
  )
    return fd.status;
  if (
    [
      "DRAFT",
      "PENDING_APPROVAL",
      "APPROVED",
      "RENEWAL_PENDING",
      "CLOSURE_PENDING",
    ].includes(fd.status)
  )
    return fd.status;
  const remaining = daysUntil(fd.maturityDate);
  if (remaining !== null && remaining < 0) return "MATURED";
  if (fd.availableAmount <= 0) return "FULLY_UTILIZED";
  if (fd.availableAmount < fd.eligibleValue) return "PARTIALLY_UTILIZED";
  if (remaining !== null && remaining <= 90) return "MATURITY_APPROACHING";
  return "ACTIVE";
};

/**
 * What was in use before the deposit was entered here, with no assignment behind it. Imports made
 * before this was kept apart have it only in their totals: what those hold beyond the assignments.
 */
export function fdOpening(fd: FixedDeposit, assignments: readonly FDAssignment[]) {
  const of = (type: "BG" | "LC", own: number | undefined, total: number) => {
    if (own !== undefined || fd.source !== "excel_import") return Number(own || 0);
    const linked = assignments
      .filter(
        (item) =>
          item.fdId === fd.id &&
          item.instrumentType === type &&
          ACTIVE_ASSIGNMENT_STATUSES.includes(item.status),
      )
      .reduce((sum, item) => sum + assignmentOutstanding(item), 0);
    return Math.max(0, Number((Number(total || 0) - linked).toFixed(2)));
  };
  return {
    bg: of("BG", fd.openingBgAmount, fd.bgUtilizedAmount),
    lc: of("LC", fd.openingLcAmount, fd.lcUtilizedAmount),
  };
}

/**
 * What a deposit covers, holds and has free. Nothing is free on one that is not in force: a draft, a
 * matured or a closed deposit cannot be assigned, so it must not count as available.
 */
export function fdFigures(fd: FixedDeposit) {
  const eligible = Number(
    fd.eligibleValue ??
      calculateEligibleValue(
        fd.principalAmount,
        fd.eligibleMarginPercentage ?? 100,
      ),
  );
  const bg = Number(fd.bgUtilizedAmount || 0);
  const lc = Number(fd.lcUtilizedAmount || 0);
  const reserved = Number(fd.reservedAmount || 0);
  const unused = calculateAvailableAmount(eligible, bg, lc, reserved);
  const status = deriveOperationalStatus({
    ...fd,
    eligibleValue: eligible,
    availableAmount: unused,
  });
  const inForce =
    fd.approvalStatus === "APPROVED" && isActiveFd({ ...fd, status });
  return {
    eligible,
    bg,
    lc,
    reserved,
    used: Number((bg + lc + reserved).toFixed(2)),
    available: inForce ? unused : 0,
    status,
    inForce,
  };
}

/** Why nothing can be assigned from this deposit now, or null when something can. */
export function fdHeldBack(fd: FixedDeposit): string | null {
  const { available, status, inForce } = fdFigures(fd);
  if (fd.approvalStatus === "PENDING") return "Waiting for approval";
  if (status === "ON_HOLD") return "On hold";
  if (CLOSED_FD_STATUSES.includes(status)) return fdStatusLabel(status);
  if (fd.approvalStatus !== "APPROVED")
    return fd.approvalStatus === "DRAFT"
      ? "Draft, not submitted"
      : "Sent back, not submitted again";
  if (status === "RENEWAL_PENDING") return "Being renewed";
  if (status === "CLOSURE_PENDING") return "Being closed";
  if (!inForce) return "Matured";
  return available > 0 ? null : "Fully used";
}

export const formatFdCurrency = (value: number, currency = "INR") =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency,
    maximumFractionDigits: 2,
  }).format(Number(value || 0));

export const escapeCsv = (value: unknown) => {
  const text = String(value ?? "");
  return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};
