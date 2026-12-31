import type { Timestamp } from "firebase/firestore";
import type { BGPlanStage } from "@/lib/bank-guarantee-config";

export {
  BG_PURPOSES,
  DEFAULT_BG_SETTINGS,
  type BGSettings,
} from "@/lib/bank-guarantee-config";

export const BG_PERMISSION_MODULE = "Bank Guarantee Management";

export const BG_COLLECTIONS = {
  requests: "bgRequests",
  guarantees: "bankGuarantees",
  movements: "bgMovements",
  acknowledgements: "bgAcknowledgements",
  extensions: "bgExtensions",
  amendments: "bgAmendments",
  commissions: "bgCommissions",
  invocations: "bgInvocations",
  cancellations: "bgCancellations",
  documents: "bgDocuments",
  cashMargins: "bgCashMargins",
  marginReleases: "bgMarginReleases",
  replacements: "bgReplacements",
  lostOriginals: "bgLostOriginals",
  exceptions: "bgExceptions",
  automationRuns: "bgAutomationRuns",
  limitReservations: "bankLimitReservations",
  bankLimits: "bankLimits",
  beneficiaries: "beneficiaries",
  contracts: "contracts",
  approvals: "approvals",
  audit: "auditLogs",
  notifications: "userNotifications",
  settings: "bankGuaranteeSettings",
  counters: "bgCounters",
  uniqueKeys: "bgUniqueKeys",
} as const;

export const BG_SETTINGS_PATH = ["settings", "bankGuarantee"] as const;

export const BG_MARGIN_TYPES = [
  ["FD", "Fixed Deposit"],
  ["CASH", "Cash Margin"],
  ["PROPERTY", "Property Collateral"],
  ["COMBINED", "Combined FD and Cash"],
  ["SECURITY_POOL", "Existing Security Pool"],
  ["NONE", "No Margin"],
  ["OTHER", "Other"],
] as const;

export const BG_REQUEST_STATUSES = [
  "DRAFT",
  "SUBMITTED",
  "UNDER_VERIFICATION",
  "PENDING_APPROVAL",
  // Before the stages could be set, the status said which one a request was at.
  "PENDING_PROJECT_APPROVAL",
  "PENDING_COMMERCIAL_APPROVAL",
  "PENDING_FINANCE_APPROVAL",
  "PENDING_DIRECTOR_APPROVAL",
  "APPROVED",
  "ISSUED",
  "RETURNED",
  "REJECTED",
  "CANCELLED",
] as const;

export const BG_OPERATIONAL_STATUSES = [
  "APPROVED_FOR_ISSUANCE",
  "SUBMITTED_TO_BANK",
  "BANK_QUERY",
  "ISSUED",
  "ACTIVE",
  "EXTENSION_DUE",
  "EXTENSION_PENDING",
  "AMENDMENT_PENDING",
  "EXPIRED",
  "CLAIM_PERIOD_ACTIVE",
  "INVOCATION_NOTICE_RECEIVED",
  "INVOKED",
  "CANCELLATION_REQUESTED",
  "BANK_CANCELLATION_PENDING",
  "MARGIN_RELEASE_PENDING",
  "CANCELLED",
  "CLOSED",
  "REPLACED",
  "ON_HOLD",
] as const;

export type BGRequestStatus = (typeof BG_REQUEST_STATUSES)[number];
export type BGOperationalStatus = (typeof BG_OPERATIONAL_STATUSES)[number];

export interface BGRequest {
  id: string;
  organizationId: string;
  organizationName?: string;
  referenceNumber: string;
  requestDate: Timestamp;
  requestedBy: string;
  requestedByName?: string;
  departmentId?: string;
  departmentName?: string;
  projectId: string;
  projectName: string;
  beneficiaryId: string;
  beneficiaryName: string;
  beneficiaryAddress?: string;
  beneficiaryEmail?: string;
  beneficiaryContactPerson?: string;
  beneficiaryDepartment?: string;
  beneficiaryClientCode?: string;
  beneficiaryBgFormat?: string;
  contractId?: string;
  contractReference?: string;
  tenderNumber?: string;
  contractNumber?: string;
  workOrderNumber?: string;
  contractDate?: Timestamp | null;
  contractCompletionDate?: Timestamp | null;
  defectLiabilityEndDate?: Timestamp | null;
  warrantyEndDate?: Timestamp | null;
  clientBgFormat?: string;
  contractValue: number;
  bgPercentage: number;
  requiredBgAmount: number;
  existingBgAmount: number;
  balanceBgRequirement: number;
  purpose: string;
  description?: string;
  currency: string;
  exchangeRate: number;
  requestedAmount: number;
  baseCurrencyAmount: number;
  requiredIssueDate: Timestamp;
  proposedStartDate: Timestamp;
  proposedExpiryDate: Timestamp;
  proposedClaimExpiryDate: Timestamp;
  claimPeriodDays: number;
  claimPeriodType?: "DAYS" | "MONTHS" | "FIXED_DATE" | "BENEFICIARY_FORMAT";
  claimDateOverrideReason?: string;
  autoExtensionClause: boolean;
  preferredBankId: string;
  preferredBankName: string;
  bankLimitId?: string;
  preferredBranchName?: string;
  marginType: string;
  marginPercentage: number;
  requiredMarginAmount: number;
  fdMarginAmount: number;
  cashMarginAmount: number;
  otherCollateralAmount: number;
  estimatedCommission: number;
  estimatedGst: number;
  estimatedOtherCharges: number;
  debitAccountId?: string;
  status: BGRequestStatus;
  /** NOT_REQUIRED: submitted while approval was turned off in the module's settings. */
  approvalStatus:
    | "DRAFT"
    | "PENDING"
    | "APPROVED"
    | "RETURNED"
    | "REJECTED"
    | "NOT_REQUIRED";
  workflowStage: string;
  approvalId?: string;
  /** The stages this request goes through, as they were when it was submitted, and where it is. */
  approvalPlan?: BGPlanStage[];
  approvalStageIndex?: number;
  submittedAt?: Timestamp | null;
  /** When it came to the stage it is at. */
  stageSince?: Timestamp | null;
  /** Why it was sent back, refused or put on hold. */
  approvalComments?: string;
  limitReservationId?: string;
  /** The guarantee issued from it. */
  bgId?: string;
  approvedBy?: string;
  approvedByName?: string;
  approvedAt?: Timestamp | null;
  remarks?: string;
  createdBy: string;
  createdByName?: string;
  createdAt: Timestamp;
  updatedBy: string;
  updatedByName?: string;
  updatedAt: Timestamp;
  isDeleted: boolean;
}

export interface BankGuarantee {
  id: string;
  organizationId: string;
  organizationName?: string;
  requestId: string;
  requestReference: string;
  internalReferenceNumber: string;
  bankBgNumber: string;
  bankId: string;
  bankName: string;
  branchId?: string;
  branchName?: string;
  bankLimitId?: string;
  /**
   * What one unit of the BG counts for on its bank limit, which is kept in the base currency. Those
   * issued before this was kept counted one for one, and are given back the same way.
   */
  limitRate?: number;
  beneficiaryId: string;
  beneficiaryName: string;
  projectId: string;
  projectName: string;
  contractId?: string;
  contractReference?: string;
  purpose: string;
  currency: string;
  exchangeRate: number;
  originalAmount: number;
  currentAmount: number;
  baseCurrencyAmount: number;
  issueDate: Timestamp;
  effectiveDate?: Timestamp | null;
  startDate: Timestamp;
  originalExpiryDate: Timestamp;
  currentExpiryDate: Timestamp;
  originalClaimExpiryDate: Timestamp;
  currentClaimExpiryDate: Timestamp;
  claimPeriodDays: number;
  autoExtensionClause: boolean;
  marginPercentage: number;
  requiredMarginAmount: number;
  fdMarginAmount: number;
  cashMarginAmount: number;
  otherCollateralAmount: number;
  openingCommission: number;
  extensionCommission: number;
  amendmentCommission: number;
  internalCommission: number;
  bankCommission: number;
  commissionDifference: number;
  gstAmount: number;
  otherCharges: number;
  totalCharges: number;
  originalReceived: boolean;
  originalReceivedDate?: Timestamp | null;
  numberOfOriginals: number;
  numberOfCopies: number;
  originalDispatched: boolean;
  beneficiaryAcknowledged: boolean;
  originalReturned: boolean;
  currentCustodian?: string;
  invocationAmount: number;
  marginReleasedAmount: number;
  status: BGOperationalStatus;
  extensionDecision?: string;
  bankCancellationConfirmed: boolean;
  closureDate?: Timestamp | null;
  documentComplete: boolean;
  debitAccountId?: string;
  remarks?: string;
  /** Added to the register directly, so there is no request; the contract facts are kept here. */
  entryType?: "DIRECT";
  /** The workbook an imported guarantee came from. */
  migratedFrom?: string;
  tenderNumber?: string;
  contractNumber?: string;
  workOrderNumber?: string;
  contractValue?: number;
  bgPercentage?: number;
  createdBy: string;
  createdByName?: string;
  createdAt: Timestamp;
  updatedBy: string;
  updatedByName?: string;
  updatedAt: Timestamp;
  isDeleted: boolean;
}

export interface BGExtension {
  id: string;
  organizationId: string;
  bgId: string;
  bgNumber: string;
  extensionReference: string;
  requestDate: Timestamp;
  previousExpiryDate: Timestamp;
  proposedExpiryDate: Timestamp;
  approvedExpiryDate?: Timestamp | null;
  previousClaimExpiryDate: Timestamp;
  proposedClaimExpiryDate: Timestamp;
  approvedClaimExpiryDate?: Timestamp | null;
  reason: string;
  clientRequestReference?: string;
  additionalMarginAmount: number;
  additionalCommission: number;
  gstAmount: number;
  otherCharges: number;
  bankSubmissionDate?: Timestamp | null;
  bankConfirmationDate?: Timestamp | null;
  effectiveDate?: Timestamp | null;
  beneficiaryAcknowledged: boolean;
  status: string;
  approvalId?: string;
  createdBy: string;
  createdByName?: string;
  createdAt: Timestamp;
}

export interface BGCommission {
  id: string;
  organizationId: string;
  bgId: string;
  bgNumber: string;
  bankId: string;
  bankName: string;
  commissionType: string;
  calculationFromDate: Timestamp;
  calculationToDate: Timestamp;
  calculationBasis: string;
  bgAmount: number;
  commissionRate: number;
  calculatedCommission: number;
  bankChargedCommission: number;
  gstAmount: number;
  otherCharges: number;
  differenceAmount: number;
  reconciliationStatus: string;
  bankAdviceReference?: string;
  transactionDate?: Timestamp | null;
  remarks?: string;
  createdAt?: Timestamp;
}

export interface BGInvocation {
  id: string;
  organizationId: string;
  bgId: string;
  bgNumber: string;
  beneficiaryName: string;
  noticeNumber: string;
  noticeDate: Timestamp;
  receivedDate: Timestamp;
  claimType: "PARTIAL" | "FULL";
  claimedAmount: number;
  claimReason: string;
  claimWithinValidity: boolean;
  legalReviewRequired: boolean;
  projectResponse?: string;
  commercialResponse?: string;
  legalOpinion?: string;
  financeResponse?: string;
  bankReference?: string;
  settlementAmount?: number;
  settlementDate?: Timestamp | null;
  status: string;
  createdBy: string;
  createdByName?: string;
  createdAt: Timestamp;
}

export interface BGCancellation {
  id: string;
  organizationId: string;
  bgId: string;
  bgNumber: string;
  requestDate: Timestamp;
  reason: string;
  projectCompletionConfirmed: boolean;
  clientReleaseReceived: boolean;
  originalBgReturned: boolean;
  noClaimConfirmationReceived: boolean;
  bankSubmissionDate?: Timestamp | null;
  bankReference?: string;
  bankConfirmationDate?: Timestamp | null;
  cancellationEffectiveDate?: Timestamp | null;
  fdReleaseAmount: number;
  cashMarginReleaseAmount: number;
  otherCollateralReleaseAmount: number;
  status: string;
  approvalId?: string;
  remarks?: string;
  createdBy: string;
  createdByName?: string;
  createdAt: Timestamp;
}

export const roundBg = (value: number) => Number(Number(value || 0).toFixed(2));
export const calculateRequiredBgAmount = (
  contractValue: number,
  percentage: number,
) => roundBg((contractValue * percentage) / 100);
export const calculateBgMargin = (amount: number, percentage: number) =>
  roundBg((amount * percentage) / 100);
export const calculateBgAvailableLimit = (
  sanctioned: number,
  temporary: number,
  utilised: number,
  reserved: number,
) => Math.max(0, roundBg(sanctioned + temporary - utilised - reserved));
export const calculateCommission = (
  amount: number,
  annualRate: number,
  from: Date,
  to: Date,
  basis = "DAILY",
  minimum = 0,
) => {
  const days = Math.max(
    1,
    Math.ceil((to.getTime() - from.getTime()) / 86400000),
  );
  const chargedDays =
    basis === "QUARTERLY_OR_PART"
      ? Math.ceil(days / 90) * 90
      : basis === "MONTHLY"
        ? Math.ceil(days / 30) * 30
        : days;
  return Math.max(
    roundBg((((amount * annualRate) / 100) * chargedDays) / 365),
    minimum,
  );
};

export function toBgDate(value: unknown): Date | null {
  if (!value) return null;
  if (value instanceof Date)
    return Number.isNaN(value.getTime()) ? null : value;
  if (
    typeof value === "object" &&
    value !== null &&
    "toDate" in value &&
    typeof (value as { toDate: () => Date }).toDate === "function"
  )
    return (value as { toDate: () => Date }).toDate();
  const date = new Date(String(value));
  return Number.isNaN(date.getTime()) ? null : date;
}

/** The day on this computer's calendar, as "2026-12-30". */
const dayOf = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
export const bgToday = () => dayOf(new Date());
export const toBgDateInput = (value: unknown) => {
  const date = toBgDate(value);
  return date ? dayOf(date) : "";
};
/** "30 Dec 2026", or a dash. */
export const formatBgDate = (value: unknown) =>
  toBgDate(value)?.toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  }) ?? "-";
/** Whole days from today: 0 today, -1 yesterday. */
export const daysToBgDate = (value: unknown) => {
  const date = toBgDate(value);
  return date
    ? Math.round(
        (new Date(date).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) /
          86400000,
      )
    : null;
};
/** Empty for a date not filled in yet. */
export const addBgDays = (value: string | Date, days: number) => {
  const date =
    value instanceof Date ? new Date(value) : new Date(`${value}T12:00:00`);
  if (Number.isNaN(date.getTime())) return "";
  date.setDate(date.getDate() + Number(days || 0));
  return dayOf(date);
};
export const financialYearForBgDate = (date: Date) =>
  date.getMonth() >= 3
    ? `${date.getFullYear()}-${String(date.getFullYear() + 1).slice(-2)}`
    : `${date.getFullYear() - 1}-${String(date.getFullYear()).slice(-2)}`;
export const formatBgCurrency = (value: number, currency = "INR") => {
  const amount = Number(value || 0);
  try {
    return new Intl.NumberFormat("en-IN", {
      style: "currency",
      currency: currency || "INR",
      maximumFractionDigits: 0,
    }).format(amount);
  } catch {
    // A code Intl does not know ("RS"): the figure still shows.
    return `${currency} ${amount.toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;
  }
};
/** What a guarantee stands for in the base currency: the only figure that may be added up. */
export const bgBaseAmount = (
  bg: Pick<BankGuarantee, "currentAmount" | "exchangeRate">,
) => roundBg(Number(bg.currentAmount || 0) * Number(bg.exchangeRate || 1));
/** Short forms that are read as letters. */
const LETTERS = /\b(Bg|Lc|Fd|Gst|Emd|Pbg|Abg|Inr|Usd)\b/g;
export const bgLabel = (value: unknown) =>
  String(value || "")
    .replaceAll("_", " ")
    .toLowerCase()
    .replace(/\b\w/g, (character) => character.toUpperCase())
    .replace(LETTERS, (word) => word.toUpperCase());
/** What the dates alone say of a live guarantee. */
export function bgStatusByDates(
  bg: Pick<BankGuarantee, "currentExpiryDate" | "currentClaimExpiryDate">,
  extensionDueDays = -1,
): BGOperationalStatus {
  const expiry = daysToBgDate(bg.currentExpiryDate);
  const claim = daysToBgDate(bg.currentClaimExpiryDate);
  if (expiry !== null && expiry < 0)
    return claim !== null && claim >= 0 ? "CLAIM_PERIOD_ACTIVE" : "EXPIRED";
  return expiry !== null && expiry <= extensionDueDays
    ? "EXTENSION_DUE"
    : "ACTIVE";
}

/**
 * The status to show today. The stored one is written when something is done to the guarantee, and
 * nothing is done when a date passes; a status somebody set (a claim, a cancellation) stands.
 */
export const liveBgStatus = (
  bg: Pick<
    BankGuarantee,
    "status" | "currentExpiryDate" | "currentClaimExpiryDate"
  >,
  extensionDueDays = 30,
): BGOperationalStatus =>
  [
    "ISSUED",
    "ACTIVE",
    "EXTENSION_DUE",
    "EXPIRED",
    "CLAIM_PERIOD_ACTIVE",
  ].includes(bg.status)
    ? bgStatusByDates(bg, extensionDueDays)
    : bg.status;

/** The tabs of a guarantee's own page. Everything about one guarantee is done there. */
export const BG_TABS = [
  "overview",
  "documents",
  "extensions",
  "invocations",
  "cancellations",
  "original",
  "money",
  "approval",
  "history",
] as const;
export type BGTab = (typeof BG_TABS)[number];
export const isBGTab = (value: unknown): value is BGTab =>
  (BG_TABS as readonly unknown[]).includes(value);
export const bgTabHref = (bgId: string, tab: BGTab) =>
  `/bank-guarantee/${bgId}?show=${tab}`;

/** An extension, amendment, claim or cancellation that asks nothing more of anybody. */
export const BG_STEP_ENDED = [
  "COMPLETED",
  "REJECTED",
  "CANCELLED",
  "CLOSED",
  "SETTLED",
];

export const isClosedBg = (bg: Pick<BankGuarantee, "status">) =>
  ["CLOSED", "CANCELLED", "REPLACED"].includes(bg.status);

export const BG_MOVEMENTS = [
  "RECEIVED_FROM_BANK",
  "SENT_TO_HEAD_OFFICE",
  "SENT_TO_PROJECT",
  "SENT_TO_BENEFICIARY",
  "BENEFICIARY_ACKNOWLEDGED",
  "RETURNED_BY_BENEFICIARY",
  "SUBMITTED_TO_BANK",
  "ARCHIVED",
] as const;

/** What a movement of the original changes on its guarantee. Other movements only change who has it. */
export function custodyAfter(
  movementType: string,
): Partial<
  Pick<
    BankGuarantee,
    | "originalReceived"
    | "originalDispatched"
    | "beneficiaryAcknowledged"
    | "originalReturned"
  >
> {
  if (movementType === "RECEIVED_FROM_BANK") return { originalReceived: true };
  if (movementType === "SENT_TO_BENEFICIARY")
    return { originalDispatched: true, originalReturned: false };
  if (movementType === "BENEFICIARY_ACKNOWLEDGED")
    return { originalDispatched: true, beneficiaryAcknowledged: true };
  if (movementType === "RETURNED_BY_BENEFICIARY")
    return { originalReturned: true };
  return {};
}

export type BGAmendmentChange =
  | { kind: "amount"; amount: number }
  | { kind: "expiry" | "claim"; date: string }
  | { kind: "text"; field: "beneficiaryName" | "contractReference" | "purpose"; text: string }
  | { kind: "none" };

/** What a completed amendment does to its guarantee, read from the new value typed in; or what is wrong with it. */
export function bgAmendmentChange(
  type: string,
  value: string,
): BGAmendmentChange | { problem: string } {
  const text = value.trim();
  if (type === "AMOUNT_INCREASE" || type === "AMOUNT_REDUCTION") {
    const amount = Number(text.replace(/[,\s₹]/g, ""));
    return amount > 0
      ? { kind: "amount", amount: roundBg(amount) }
      : { problem: "Enter the new BG amount as a number." };
  }
  if (type === "VALIDITY_EXTENSION" || type === "CLAIM_PERIOD_CHANGE") {
    const parts = text.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
    const date = parts
      ? `${parts[3]}-${parts[2].padStart(2, "0")}-${parts[1].padStart(2, "0")}`
      : text;
    return /^\d{4}-\d{2}-\d{2}$/.test(date) && toBgDateInput(`${date}T12:00:00`) === date
      ? { kind: type === "VALIDITY_EXTENSION" ? "expiry" : "claim", date }
      : { problem: "Enter the new date as DD-MM-YYYY." };
  }
  if (!text) return { problem: "Enter the new value." };
  if (type === "BENEFICIARY_NAME_CHANGE")
    return { kind: "text", field: "beneficiaryName", text };
  if (type === "CONTRACT_REFERENCE_CHANGE")
    return { kind: "text", field: "contractReference", text };
  return { kind: "none" };
}
