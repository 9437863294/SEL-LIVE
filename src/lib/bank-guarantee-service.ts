"use client";

import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  runTransaction,
  setDoc,
  Timestamp,
  where,
  type DocumentData,
  type DocumentReference,
  type Transaction,
} from "firebase/firestore";
import { db } from "@/lib/firebase";
import {
  ACTIVE_ASSIGNMENT_STATUSES,
  RESERVED_ASSIGNMENT_STATUSES,
  FD_COLLECTIONS,
  assignmentOutstanding,
  calculateAvailableAmount as calculateFdAvailable,
  deriveOperationalStatus as deriveFdStatus,
  type FDAssignment,
  type FixedDeposit,
} from "@/lib/fixed-deposit";
import {
  createFdAssignments,
  linkMarginToBg,
  type AssignmentInstrumentInput,
} from "@/lib/fixed-deposit-service";
import {
  missingBGDocumentTypes,
} from "@/lib/bank-guarantee-documents";
import {
  bgSettingsReference,
  loadBGSettings,
} from "@/lib/bank-guarantee-settings";
import { requestPushDelivery } from "@/lib/notifications";
import {
  BG_COLLECTIONS,
  BG_PERMISSION_MODULE,
  BG_STEP_ENDED,
  addBgDays,
  bgAmendmentChange,
  bgBaseAmount,
  bgStatusByDates,
  bgToday,
  isClosedBg,
  toBgDateInput,
  bgTabHref,
  calculateBgAvailableLimit,
  calculateBgMargin,
  calculateCommission,
  financialYearForBgDate,
  roundBg,
  type BGCancellation,
  type BGRequest,
  type BGRequestStatus,
  type BankGuarantee,
} from "@/lib/bank-guarantee";
import {
  approvalPlan,
  approvalPosition,
  bgChangeRule,
  bgListedDocuments,
  bgStepDocuments,
  dateWindowProblem,
  isNamed,
  namesNobody,
  type BGNoticeKey,
  type BGPeople,
  type BGPlanStage,
  type BGSettings,
} from "@/lib/bank-guarantee-config";
import { missingBGFields, type BGFormKey } from "@/lib/bank-guarantee-fields";
import { limitShareOf } from "@/lib/bank-guarantee-limits";

export type BGActor = {
  userId: string;
  userName: string;
  role?: string;
  organizationId: string;
  organizationName?: string;
};

export type BGRequestInput = {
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
  contractDate?: string;
  contractCompletionDate?: string;
  defectLiabilityEndDate?: string;
  warrantyEndDate?: string;
  clientBgFormat?: string;
  contractValue: number;
  bgPercentage: number;
  existingBgAmount?: number;
  purpose: string;
  description?: string;
  currency: string;
  exchangeRate: number;
  requestedAmount: number;
  requiredIssueDate: string;
  proposedStartDate: string;
  proposedExpiryDate: string;
  proposedClaimExpiryDate: string;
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
  fdMarginAmount?: number;
  cashMarginAmount?: number;
  otherCollateralAmount?: number;
  estimatedCommission?: number;
  estimatedGst?: number;
  estimatedOtherCharges?: number;
  debitAccountId?: string;
  remarks?: string;
};

export type BGIssuanceInput = {
  requestId: string;
  bankBgNumber: string;
  bankId: string;
  bankName: string;
  branchId?: string;
  branchName?: string;
  bankLimitId?: string;
  issueDate: string;
  effectiveDate?: string;
  startDate: string;
  expiryDate: string;
  claimExpiryDate: string;
  issuedAmount: number;
  currency: string;
  exchangeRate: number;
  marginPercentage: number;
  fdMarginAmount: number;
  cashMarginAmount: number;
  otherCollateralAmount: number;
  bankCommission: number;
  gstAmount: number;
  stampDuty: number;
  swiftCharges: number;
  courierCharges: number;
  otherCharges: number;
  debitAccountId?: string;
  originalReceived: boolean;
  originalReceivedDate?: string;
  numberOfOriginals: number;
  numberOfCopies: number;
  dispatchRequired: boolean;
  documentComplete: boolean;
  remarks?: string;
};

/** A guarantee the bank has already issued, recorded without a request. */
export type BGDirectEntryInput = {
  projectId: string;
  projectName: string;
  beneficiaryId: string;
  beneficiaryName: string;
  contractId?: string;
  tenderNumber?: string;
  contractNumber?: string;
  workOrderNumber?: string;
  contractValue: number;
  bgPercentage: number;
  purpose: string;
  currency: string;
  exchangeRate: number;
  amount: number;
  bankBgNumber: string;
  bankId: string;
  bankName: string;
  branchName?: string;
  bankLimitId?: string;
  /** The limit's used amount was entered with this guarantee in it: link it, add nothing. */
  limitAlreadyCounted: boolean;
  /** Already over, kept for the record: it holds nothing on a limit or as margin. */
  closed?: boolean;
  /** The file it was brought in from. */
  importedFrom?: string;
  issueDate: string;
  /** Empty: the guarantee starts on its issue date. */
  startDate?: string;
  expiryDate: string;
  claimExpiryDate: string;
  autoExtensionClause: boolean;
  marginPercentage: number;
  fdMarginAmount: number;
  cashMarginAmount: number;
  otherCollateralAmount: number;
  bankCommission: number;
  gstAmount: number;
  otherCharges: number;
  /** Who holds the original today, as named in the settings. "Bank" and "Beneficiary" mean themselves. */
  originalWith: string;
  remarks?: string;
};

const now = () => Timestamp.now();
const dateValue = (value: string, label: string) => {
  const date = new Date(`${value}T12:00:00`);
  if (!value || Number.isNaN(date.getTime()))
    throw new Error(`${label} is invalid.`);
  return Timestamp.fromDate(date);
};
const optionalDate = (value?: string) =>
  value ? dateValue(value, "Date") : null;
const keyValue = (value: string) =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 160);
const orgCode = (value: string) =>
  value
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part[0])
    .join("")
    .replace(/\W/g, "")
    .slice(0, 8)
    .toUpperCase() || "ORG";
const requestFrom = (data: DocumentData, id: string) =>
  ({ id, ...data }) as BGRequest;
const guaranteeFrom = (data: DocumentData, id: string) =>
  ({ id, ...data }) as BankGuarantee;

function assertOrganization(organizationId: string, actor: BGActor) {
  if (organizationId !== actor.organizationId && actor.role !== "Super Admin")
    throw new Error("You cannot act on another organization’s Bank Guarantee.");
}

type Notice = {
  /** Which switch in Data Control it answers to. */
  kind: BGNoticeKey;
  title: string;
  message: string;
  /** People get their own notice; a role gets one that everybody holding it sees. */
  tell: BGPeople;
  pageUrl: string;
  severity?: "INFO" | "WARNING" | "CRITICAL";
  recordId?: string;
};
/** Writes the notices with the change itself; gives their ids, for push once the change is saved. */
function notify(
  transaction: Transaction,
  actor: BGActor,
  settings: BGSettings,
  { kind, title, message, tell, pageUrl, severity = "INFO", recordId = "" }: Notice,
): string[] {
  if (!settings.data.notices[kind]) return [];
  const write = (fields: Record<string, unknown>) => {
    const reference = doc(collection(db, BG_COLLECTIONS.notifications));
    transaction.set(reference, {
      organizationId: actor.organizationId,
      module: BG_PERMISSION_MODULE,
      title,
      severity,
      recordId,
      read: false,
      createdBy: actor.userId,
      createdAt: now(),
      ...fields,
    });
    return reference.id;
  };
  const people = [...new Set(tell.userIds)].filter(
    (id) => id && id !== actor.userId,
  );
  return [
    ...people.map((userId) =>
      write({
        userId,
        type: "bank_guarantee",
        body: message,
        itemId: recordId,
        link: pageUrl,
      }),
    ),
    ...(tell.roles.length
      ? [
          write({
            type: "BANK_GUARANTEE",
            message,
            targetRoles: tell.roles,
            pageUrl,
            channels: ["IN_APP", "DASHBOARD"],
            status: "ACTIVE",
          }),
        ]
      : []),
  ];
}
const toRoles = (...roles: string[]): BGPeople => ({ userIds: [], roles });
/** Who to tell about a stage: the people it names, or the role it is routed to. */
const stagePeople = (stage: BGPlanStage): BGPeople =>
  namesNobody(stage.approvers) && stage.routeRole
    ? toRoles(stage.routeRole)
    : stage.approvers;
const isBoss = (actor: BGActor) => actor.role === "Super Admin";

function audit(
  transaction: Transaction,
  actor: BGActor,
  input: {
    recordType: string;
    recordId: string;
    bgId?: string;
    requestId?: string;
    action: string;
    summary: string;
    previousValue?: unknown;
    newValue?: unknown;
    reason?: string;
    page?: string;
  },
) {
  const reference = doc(collection(db, BG_COLLECTIONS.audit));
  transaction.set(reference, {
    organizationId: actor.organizationId,
    module: BG_PERMISSION_MODULE,
    ...input,
    userId: actor.userId,
    userName: actor.userName,
    userRole: actor.role || "",
    createdAt: now(),
  });
}

function approval(
  transaction: Transaction,
  actor: BGActor,
  input: {
    requestId?: string;
    bgId?: string;
    recordType: string;
    recordId: string;
    amount: number;
    requiredRole: string;
    approvers?: BGPeople;
    stage: string;
  },
) {
  const reference = doc(collection(db, BG_COLLECTIONS.approvals));
  transaction.set(reference, {
    organizationId: actor.organizationId,
    module: BG_PERMISSION_MODULE,
    ...input,
    requestedBy: actor.userId,
    requestedByName: actor.userName,
    requestedAt: now(),
    status: "PENDING",
  });
  return reference.id;
}

/** The next BG/ORG/FY/00001 reference: one series for requests and for guarantees added directly. */
async function nextReference(
  transaction: Transaction,
  actor: BGActor,
  prefix: string,
) {
  const financialYear = financialYearForBgDate(new Date());
  const counterRef = doc(
    db,
    BG_COLLECTIONS.counters,
    keyValue(`${actor.organizationId}-${financialYear}`),
  );
  const counter = await transaction.get(counterRef);
  const sequence = Number(counter.data()?.nextSequence || 1);
  return {
    referenceNumber: `${prefix}/${orgCode(actor.organizationName || actor.organizationId)}/${financialYear}/${String(sequence).padStart(5, "0")}`,
    /** Takes the number. Called with the other writes, after every read. */
    claim: () =>
      transaction.set(
        counterRef,
        {
          organizationId: actor.organizationId,
          financialYear,
          nextSequence: sequence + 1,
          updatedAt: now(),
        },
        { merge: true },
      ),
  };
}

/** Holds a request's amount against its bank limit until the guarantee is issued. Gives the hold's id. */
function reserveBankLimit(
  transaction: Transaction,
  actor: BGActor,
  request: BGRequest,
  limitRef: DocumentReference,
  limit: DocumentData,
  settings: BGSettings,
) {
  const amount = roundBg(
    request.requestedAmount * Number(request.exchangeRate || 1),
  );
  const available =
    Number(limit.sanctionedAmount || 0) +
    Number(limit.temporaryLimit || 0) -
    Number(limit.utilizedAmount || 0) -
    Number(limit.reservedAmount || 0);
  if (
    settings.enforceBankLimit &&
    available < amount &&
    !limit.overrideApproved
  )
    throw new Error(`Available bank limit is only ${roundBg(available)}.`);
  const reservationRef = doc(collection(db, BG_COLLECTIONS.limitReservations));
  const expiry = new Date();
  expiry.setDate(
    expiry.getDate() + Math.max(1, settings.reservationExpiryDays),
  );
  transaction.set(reservationRef, {
    organizationId: actor.organizationId,
    bankLimitId: request.bankLimitId,
    bankId: request.preferredBankId,
    requestId: request.id,
    instrumentType: "BG",
    amount,
    reservedAt: now(),
    expiryDate: Timestamp.fromDate(expiry),
    status: "ACTIVE",
    createdBy: actor.userId,
    createdByName: actor.userName,
  });
  transaction.update(limitRef, {
    reservedAmount: roundBg(Number(limit.reservedAmount || 0) + amount),
    availableAmount: Math.max(0, roundBg(available - amount)),
    updatedAt: now(),
    updatedBy: actor.userId,
  });
  return reservationRef.id;
}

/** Changes these settings and leaves the rest, and records who changed which. */
export async function saveBGSettings(
  changes: Partial<BGSettings>,
  actor: BGActor,
) {
  const current = await loadBGSettings(actor.organizationId);
  // Written whole, not merged: a field put back to its standard must leave the stored document, and
  // a first save must not hide the older company-wide settings loadBGSettings falls back to.
  await setDoc(bgSettingsReference(actor.organizationId), {
    ...current,
    ...changes,
    updatedBy: actor.userId,
    updatedByName: actor.userName,
    updatedAt: now(),
  });
  const keys = Object.keys(changes) as Array<keyof BGSettings>;
  const changed = keys.filter(
    (key) => JSON.stringify(current[key]) !== JSON.stringify(changes[key]),
  );
  if (!changed.length) return;
  await setDoc(doc(collection(db, BG_COLLECTIONS.audit)), {
    organizationId: actor.organizationId,
    module: BG_PERMISSION_MODULE,
    recordType: "BG_SETTINGS",
    recordId: actor.organizationId,
    action:
      changes.approvalRequired !== undefined &&
      changes.approvalRequired !== current.approvalRequired
        ? changes.approvalRequired
          ? "BG_APPROVAL_TURNED_ON"
          : "BG_APPROVAL_TURNED_OFF"
        : "BG_SETTINGS_CHANGED",
    summary: `Bank Guarantee settings changed: ${changed.join(", ")}`,
    previousValue: Object.fromEntries(changed.map((key) => [key, current[key]])),
    newValue: Object.fromEntries(changed.map((key) => [key, changes[key]])),
    page: "/bank-guarantee/settings",
    userId: actor.userId,
    userName: actor.userName,
    userRole: actor.role || "",
    createdAt: now(),
  });
}

/** Refuses a date outside Data Control's window. */
function assertWindow(settings: BGSettings, what: string, date: string) {
  const problem = dateWindowProblem(settings.data, what, date, bgToday());
  if (problem) throw new Error(problem);
}
function assertFields(
  settings: BGSettings,
  form: BGFormKey,
  values: Record<string, unknown>,
) {
  const missing = missingBGFields(settings.fields, form, values);
  if (missing.length) throw new Error(`Fill in: ${missing.join(", ")}.`);
}
/** The documents a step asks for that are not on the guarantee. Refuses when the settings say to stop. */
async function missingForStep(
  settings: BGSettings,
  kind: BGStepKind,
  step: Record<string, any>,
  ending: string,
): Promise<string[]> {
  const types = bgStepDocuments(settings, kind, Boolean(step.approvalId));
  if (!types.length) return [];
  const snapshot = await getDocs(
    query(
      collection(db, BG_COLLECTIONS.documents),
      where("bgId", "==", String(step.bgId)),
    ),
  );
  const missing = missingBGDocumentTypes(
    types,
    snapshot.docs.map((entry) => entry.data()),
  );
  if (missing.length && settings.documentCheck === "stop")
    throw new Error(
      `Add these documents to the BG before ${ending}: ${missing.join(", ")}.`,
    );
  return missing;
}
const without = (missing: string[]) =>
  missing.length ? `, without: ${missing.join(", ")}` : "";
/** An assignment that holds part of a deposit: put to use, or only reserved. */
const HOLDING_FD = [
  ...ACTIVE_ASSIGNMENT_STATUSES,
  ...RESERVED_ASSIGNMENT_STATUSES,
];
/** What a request holds on its bank limit now: nothing once the hold has run out or been let go. */
async function heldOnLimit(
  transaction: Transaction,
  request: BGRequest,
): Promise<number> {
  if (!request.limitReservationId || !request.bankLimitId) return 0;
  const hold = (
    await transaction.get(
      doc(db, BG_COLLECTIONS.limitReservations, request.limitReservationId),
    )
  ).data();
  return hold?.status === "ACTIVE" ? Number(hold.amount || 0) : 0;
}
/** Gives back what a request or a guarantee holds on fixed deposits, reserved or in use. */
function releaseFds(
  transaction: Transaction,
  actor: BGActor,
  assignments: FDAssignment[],
  deposits: Map<string, FixedDeposit>,
  how: { date: Timestamp; reference: string },
) {
  for (const assignment of assignments) {
    const fd = deposits.get(assignment.fdId);
    if (!fd) continue;
    const amount = assignmentOutstanding(assignment);
    const wasReserved = ["RESERVED", "PENDING_APPROVAL"].includes(
      assignment.status,
    );
    const less = (value: number, by: number) =>
      Math.max(0, roundBg(Number(value || 0) - by));
    const reserved = less(fd.reservedAmount, wasReserved ? amount : 0);
    const bgUsed = less(fd.bgUtilizedAmount, wasReserved ? 0 : amount);
    const next: FixedDeposit = {
      ...fd,
      reservedAmount: reserved,
      bgUtilizedAmount: bgUsed,
      availableAmount: calculateFdAvailable(
        fd.eligibleValue,
        bgUsed,
        fd.lcUtilizedAmount,
        reserved,
      ),
      totalUtilizedAmount: roundBg(bgUsed + fd.lcUtilizedAmount + reserved),
    };
    // Carried on: two assignments may sit on one deposit.
    deposits.set(fd.id, next);
    transaction.update(doc(db, FD_COLLECTIONS.assignments, assignment.id), {
      status: "RELEASED",
      releasedAmount: roundBg(Number(assignment.releasedAmount || 0) + amount),
      activeAmount: 0,
      actualReleaseDate: how.date,
      releaseReference: how.reference,
      releasedBy: actor.userId,
      releasedByName: actor.userName,
      updatedAt: now(),
    });
    transaction.update(doc(db, FD_COLLECTIONS.deposits, fd.id), {
      reservedAmount: next.reservedAmount,
      bgUtilizedAmount: next.bgUtilizedAmount,
      availableAmount: next.availableAmount,
      totalUtilizedAmount: next.totalUtilizedAmount,
      status: deriveFdStatus(next),
      updatedBy: actor.userId,
      updatedByName: actor.userName,
      updatedAt: now(),
    });
  }
}
const depositsOf = async (
  transaction: Transaction,
  assignments: FDAssignment[],
) => {
  const ids = [...new Set(assignments.map((entry) => entry.fdId))];
  const snapshots = await Promise.all(
    ids.map((id) => transaction.get(doc(db, FD_COLLECTIONS.deposits, id))),
  );
  return new Map(
    snapshots
      .filter((entry) => entry.exists())
      .map((entry) => [
        entry.id,
        { id: entry.id, ...entry.data() } as FixedDeposit,
      ]),
  );
};
/** Moves a limit's used and reserved amounts, and what is left with them. */
function moveLimit(
  transaction: Transaction,
  actor: BGActor,
  limitRef: DocumentReference,
  limit: DocumentData,
  by: { used?: number; reserved?: number },
) {
  const moved = (value: unknown, change = 0) =>
    Math.max(0, roundBg(Number(value || 0) + change));
  const utilizedAmount = moved(limit.utilizedAmount, by.used);
  const reservedAmount = moved(limit.reservedAmount, by.reserved);
  transaction.update(limitRef, {
    utilizedAmount,
    bgUtilizedAmount: moved(limit.bgUtilizedAmount, by.used),
    reservedAmount,
    availableAmount: calculateBgAvailableLimit(
      Number(limit.sanctionedAmount || 0),
      Number(limit.temporaryLimit || 0),
      utilizedAmount,
      reservedAmount,
    ),
    updatedAt: now(),
    updatedBy: actor.userId,
  });
}
function settleApproval(
  transaction: Transaction,
  actor: BGActor,
  approvalId: string | undefined,
  status: string,
  comments: string,
) {
  if (approvalId)
    transaction.update(doc(db, BG_COLLECTIONS.approvals, approvalId), {
      status,
      decidedBy: actor.userId,
      decidedByName: actor.userName,
      decidedAt: now(),
      comments,
    });
}

function validateRequest(input: BGRequestInput, settings: BGSettings) {
  if (!input.projectId || !input.beneficiaryId || !input.preferredBankId)
    throw new Error("Project, beneficiary, and preferred bank are required.");
  if (input.requestedAmount <= 0)
    throw new Error("Requested BG amount must be greater than zero.");
  const most = settings.data.maxRequestAmount;
  if (most > 0 && input.requestedAmount * Number(input.exchangeRate || 1) > most)
    throw new Error(
      `A BG of more than ${most.toLocaleString("en-IN")} ${settings.baseCurrency} cannot be requested.`,
    );
  const requirement =
    input.contractValue > 0 && input.bgPercentage > 0
      ? (input.contractValue * input.bgPercentage) / 100
      : 0;
  if (
    settings.enforceContractBalance &&
    requirement > 0 &&
    input.requestedAmount > requirement - Number(input.existingBgAmount || 0)
  )
    throw new Error(
      "Requested BG amount exceeds the balance contractual BG requirement.",
    );
  const start = dateValue(input.proposedStartDate, "Start date").toMillis();
  const expiry = dateValue(input.proposedExpiryDate, "Expiry date").toMillis();
  const claim = dateValue(
    input.proposedClaimExpiryDate,
    "Claim expiry date",
  ).toMillis();
  if (expiry <= start)
    throw new Error("Expiry date must be after the BG start date.");
  if (claim < expiry)
    throw new Error("Claim expiry date cannot be before BG expiry.");
  const contractualEndDates = [
    input.contractCompletionDate,
    input.defectLiabilityEndDate,
    input.warrantyEndDate,
  ]
    .filter(Boolean)
    .map((value) => dateValue(String(value), "Contractual end date").toMillis());
  if (
    contractualEndDates.length > 0 &&
    expiry < Math.max(...contractualEndDates)
  )
    throw new Error(
      "BG expiry must cover the contract, warranty, or defect-liability requirement.",
    );
  if (
    !settings.allowManualDateOverride &&
    claim !==
      dateValue(
        addBgDays(input.proposedExpiryDate, Number(input.claimPeriodDays || 0)),
        "Claim expiry date",
      ).toMillis()
  )
    throw new Error(
      "Claim expiry must be the expiry date plus the claim period.",
    );
  if (input.currency !== settings.baseCurrency && input.exchangeRate <= 0)
    throw new Error("Exchange rate is required for a foreign-currency BG.");
}

/** What a request holds of what was typed, for a new one and for a correction alike. */
const requestFields = (input: BGRequestInput) => {
  const requiredBgAmount = roundBg(
    (input.contractValue * input.bgPercentage) / 100,
  );
  const existingBgAmount = roundBg(input.existingBgAmount || 0);
  // “No Margin” needs none, whatever the percentage field was left at.
  const marginPercentage =
    input.marginType === "NONE" ? 0 : Number(input.marginPercentage || 0);
  return {
    departmentId: input.departmentId || "",
    departmentName: input.departmentName || "",
    projectId: input.projectId,
    projectName: input.projectName,
    beneficiaryId: input.beneficiaryId,
    beneficiaryName: input.beneficiaryName,
    beneficiaryAddress: input.beneficiaryAddress || "",
    beneficiaryEmail: input.beneficiaryEmail || "",
    contractId: input.contractId || "",
    contractReference: input.contractReference || "",
    tenderNumber: input.tenderNumber || "",
    contractNumber: input.contractNumber || "",
    workOrderNumber: input.workOrderNumber || "",
    contractDate: optionalDate(input.contractDate),
    contractCompletionDate: optionalDate(input.contractCompletionDate),
    defectLiabilityEndDate: optionalDate(input.defectLiabilityEndDate),
    warrantyEndDate: optionalDate(input.warrantyEndDate),
    contractValue: roundBg(input.contractValue),
    bgPercentage: Number(input.bgPercentage || 0),
    requiredBgAmount,
    existingBgAmount,
    balanceBgRequirement: Math.max(
      0,
      roundBg(requiredBgAmount - existingBgAmount - input.requestedAmount),
    ),
    purpose: input.purpose,
    description: input.description || "",
    currency: input.currency,
    exchangeRate: Number(input.exchangeRate || 1),
    requestedAmount: roundBg(input.requestedAmount),
    baseCurrencyAmount: roundBg(
      input.requestedAmount * Number(input.exchangeRate || 1),
    ),
    requiredIssueDate: dateValue(
      input.requiredIssueDate || input.proposedStartDate,
      "Required issue date",
    ),
    proposedStartDate: dateValue(input.proposedStartDate, "Start date"),
    proposedExpiryDate: dateValue(input.proposedExpiryDate, "Expiry date"),
    proposedClaimExpiryDate: dateValue(
      input.proposedClaimExpiryDate,
      "Claim expiry date",
    ),
    claimPeriodDays: Number(input.claimPeriodDays || 0),
    autoExtensionClause: input.autoExtensionClause,
    preferredBankId: input.preferredBankId,
    preferredBankName: input.preferredBankName,
    bankLimitId: input.bankLimitId || "",
    marginType: input.marginType,
    marginPercentage,
    requiredMarginAmount: calculateBgMargin(
      input.requestedAmount,
      marginPercentage,
    ),
    fdMarginAmount: roundBg(input.fdMarginAmount || 0),
    cashMarginAmount: roundBg(input.cashMarginAmount || 0),
    otherCollateralAmount: roundBg(input.otherCollateralAmount || 0),
    estimatedCommission: roundBg(input.estimatedCommission || 0),
    estimatedGst: roundBg(input.estimatedGst || 0),
    estimatedOtherCharges: roundBg(input.estimatedOtherCharges || 0),
    debitAccountId: input.debitAccountId || "",
    remarks: input.remarks || "",
  };
};
/** A request that can still be changed: not yet sent, or sent back. */
export const EDITABLE_BG_REQUEST = ["DRAFT", "RETURNED", "REJECTED"];

export async function createBGRequest(input: BGRequestInput, actor: BGActor) {
  const settings = await loadBGSettings(actor.organizationId);
  validateRequest(input, settings);
  return runTransaction(db, async (transaction) => {
    const reference = await nextReference(
      transaction,
      actor,
      settings.referencePrefix,
    );
    const { referenceNumber } = reference;
    const requestRef = doc(collection(db, BG_COLLECTIONS.requests));
    const payload: Omit<BGRequest, "id"> = {
      organizationId: actor.organizationId,
      organizationName: actor.organizationName || "",
      referenceNumber,
      requestDate: now(),
      requestedBy: actor.userId,
      requestedByName: actor.userName,
      ...requestFields(input),
      status: "DRAFT",
      approvalStatus: "DRAFT",
      workflowStage: "DRAFT",
      createdBy: actor.userId,
      createdByName: actor.userName,
      createdAt: now(),
      updatedBy: actor.userId,
      updatedByName: actor.userName,
      updatedAt: now(),
      isDeleted: false,
    };
    transaction.set(requestRef, payload);
    reference.claim();
    audit(transaction, actor, {
      recordType: "BG_REQUEST",
      recordId: requestRef.id,
      requestId: requestRef.id,
      action: "BG_REQUEST_CREATED",
      summary: `${referenceNumber} created as draft`,
      newValue: {
        amount: payload.requestedAmount,
        beneficiary: payload.beneficiaryName,
      },
      page: `/bank-guarantee/${requestRef.id}`,
    });
    return { id: requestRef.id, referenceNumber };
  });
}

/** Corrects a draft, or a request that was returned or refused. It is sent again on its own. */
export async function updateBGRequest(
  requestId: string,
  input: BGRequestInput,
  actor: BGActor,
) {
  validateRequest(input, await loadBGSettings(actor.organizationId));
  return runTransaction(db, async (transaction) => {
    const ref = doc(db, BG_COLLECTIONS.requests, requestId);
    const snapshot = await transaction.get(ref);
    if (!snapshot.exists()) throw new Error("BG request was not found.");
    const request = requestFrom(snapshot.data(), snapshot.id);
    assertOrganization(request.organizationId, actor);
    if (!EDITABLE_BG_REQUEST.includes(request.status))
      throw new Error("Only a draft or a returned request can be changed.");
    const fields = requestFields(input);
    transaction.update(ref, {
      ...fields,
      updatedBy: actor.userId,
      updatedByName: actor.userName,
      updatedAt: now(),
    });
    audit(transaction, actor, {
      recordType: "BG_REQUEST",
      recordId: requestId,
      requestId,
      action: "BG_REQUEST_CHANGED",
      summary: `${request.referenceNumber} changed`,
      previousValue: {
        amount: request.requestedAmount,
        beneficiary: request.beneficiaryName,
      },
      newValue: {
        amount: fields.requestedAmount,
        beneficiary: fields.beneficiaryName,
      },
      page: `/bank-guarantee/${requestId}`,
    });
    return { id: requestId, referenceNumber: request.referenceNumber };
  });
}

/**
 * A request like this one from the last days Data Control names: the same beneficiary, project and
 * amount, not cancelled. Its reference, or null.
 */
export async function findSameBGRequest(
  like: { beneficiaryId: string; projectId: string; requestedAmount: number },
  settings: BGSettings,
  exceptId = "",
): Promise<string | null> {
  if (settings.data.sameRequest === "off" || !like.beneficiaryId) return null;
  const since = Date.now() - settings.data.sameRequestDays * 86400000;
  const found = (
    await getDocs(
      query(
        collection(db, BG_COLLECTIONS.requests),
        where("beneficiaryId", "==", like.beneficiaryId),
      ),
    )
  ).docs.find((entry) => {
    const row = entry.data();
    return (
      entry.id !== exceptId &&
      !row.isDeleted &&
      // A draft has asked for nothing yet.
      !["DRAFT", "CANCELLED", "REJECTED"].includes(row.status) &&
      row.projectId === like.projectId &&
      roundBg(row.requestedAmount) === roundBg(like.requestedAmount) &&
      (row.requestDate?.toMillis?.() ?? 0) >= since
    );
  });
  return found ? String(found.data().referenceNumber) : null;
}

/** Sends a request to its first stage, or readies it for issue at once when none applies. */
export async function submitBGRequest(
  requestId: string,
  actor: BGActor,
): Promise<BGRequestStatus> {
  const [settings, documentSnapshot] = await Promise.all([
    loadBGSettings(actor.organizationId),
    getDocs(
      query(
        collection(db, BG_COLLECTIONS.documents),
        where("requestId", "==", requestId),
      ),
    ),
  ]);
  // The request documents are what the approvers read: with approval off nobody waits for them.
  const missingDocuments = settings.approvalRequired
    ? missingBGDocumentTypes(
        settings.mandatoryRequestDocuments,
        documentSnapshot.docs.map((item) => item.data()),
      )
    : [];
  if (missingDocuments.length)
    throw new Error(
      `Upload required request documents: ${missingDocuments.join(", ")}.`,
    );
  if (settings.data.sameRequest === "stop") {
    const stored = await getDoc(doc(db, BG_COLLECTIONS.requests, requestId));
    const twin = stored.exists()
      ? await findSameBGRequest(
          requestFrom(stored.data(), requestId),
          settings,
          requestId,
        )
      : null;
    if (twin)
      throw new Error(
        `${twin} already asks for the same amount for this project and beneficiary.`,
      );
  }
  // Captured inside the transaction so push can be requested once it commits; a retried transaction
  // overwrites them with the ids of the attempt that was saved.
  let raised: string[] = [];
  const submitted = await runTransaction(db, async (transaction) => {
    const ref = doc(db, BG_COLLECTIONS.requests, requestId);
    const snapshot = await transaction.get(ref);
    if (!snapshot.exists()) throw new Error("BG request was not found.");
    const request = requestFrom(snapshot.data(), snapshot.id);
    assertOrganization(request.organizationId, actor);
    if (!EDITABLE_BG_REQUEST.includes(request.status))
      throw new Error("Only a draft or returned request can be submitted.");
    assertFields(settings, "request", snapshot.data());
    const plan = settings.approvalRequired
      ? approvalPlan(settings, {
          baseAmount:
            request.requestedAmount * Number(request.exchangeRate || 1),
          currency: request.currency,
          marginType: request.marginType,
        })
      : [];
    const stamp = {
      submittedAt: now(),
      stageSince: now(),
      approvalComments: "",
      updatedBy: actor.userId,
      updatedByName: actor.userName,
      updatedAt: now(),
    };
    if (!plan.length) {
      const limitRef = request.bankLimitId
        ? doc(db, BG_COLLECTIONS.bankLimits, request.bankLimitId)
        : null;
      const limitSnapshot = limitRef ? await transaction.get(limitRef) : null;
      const limitReservationId =
        limitRef && limitSnapshot?.exists()
          ? reserveBankLimit(
              transaction,
              actor,
              request,
              limitRef,
              limitSnapshot.data(),
              settings,
            )
          : "";
      transaction.update(ref, {
        ...stamp,
        status: "APPROVED",
        approvalStatus: "NOT_REQUIRED",
        workflowStage: "APPROVED_FOR_ISSUANCE",
        approvalId: "",
        approvalPlan: [],
        limitReservationId,
      });
      audit(transaction, actor, {
        recordType: "BG_REQUEST",
        recordId: requestId,
        requestId,
        action: "BG_REQUEST_SUBMITTED",
        summary: `${request.referenceNumber} submitted and ready to issue: no approval is needed`,
        previousValue: { status: request.status },
        newValue: { status: "APPROVED" },
        page: `/bank-guarantee/${requestId}`,
      });
      raised = notify(transaction, actor, settings, {
        kind: "approved",
        title: "BG request ready for issuance",
        message: `${request.referenceNumber} is ready to issue.`,
        tell: toRoles("Finance Executive", "Finance Manager"),
        pageUrl: `/bank-guarantee/${requestId}/issue`,
        recordId: requestId,
      });
      return "APPROVED" as const;
    }
    const [first] = plan;
    const approvalId = approval(transaction, actor, {
      requestId,
      recordType: "BG_REQUEST",
      recordId: requestId,
      amount: request.requestedAmount,
      requiredRole: stagePeople(first).roles[0] || "",
      approvers: first.approvers,
      stage: first.name,
    });
    transaction.update(ref, {
      ...stamp,
      status: "PENDING_APPROVAL",
      approvalStatus: "PENDING",
      workflowStage: first.name,
      approvalPlan: plan,
      approvalStageIndex: 0,
      approvalId,
    });
    audit(transaction, actor, {
      recordType: "BG_REQUEST",
      recordId: requestId,
      requestId,
      action: "BG_REQUEST_SUBMITTED",
      summary: `${request.referenceNumber} submitted for ${first.name}`,
      previousValue: { status: request.status },
      newValue: { status: "PENDING_APPROVAL", stage: first.name },
      page: "/bank-guarantee/approvals",
    });
    raised = notify(transaction, actor, settings, {
      kind: "waiting",
      title: `BG request waiting for ${first.name}`,
      message: `${request.referenceNumber} for ${request.beneficiaryName} is ready for ${first.name}.`,
      tell: stagePeople(first),
      pageUrl: `/bank-guarantee/${requestId}`,
      recordId: requestId,
    });
    return "PENDING_APPROVAL" as const;
  });
  await requestPushDelivery(raised);
  return submitted;
}

export async function decideBGRequest(
  requestId: string,
  action: "APPROVE" | "REJECT" | "RETURN",
  comments: string,
  actor: BGActor,
): Promise<BGRequestStatus> {
  if (action !== "APPROVE" && !comments.trim())
    throw new Error("Decision remarks are required.");
  const settings = await loadBGSettings(actor.organizationId);
  let raised: string[] = [];
  const decided = await runTransaction(
    db,
    async (transaction): Promise<BGRequestStatus> => {
      const requestRef = doc(db, BG_COLLECTIONS.requests, requestId);
      const snapshot = await transaction.get(requestRef);
      if (!snapshot.exists()) throw new Error("BG request was not found.");
      const request = requestFrom(snapshot.data(), snapshot.id);
      assertOrganization(request.organizationId, actor);
      const position = approvalPosition(settings, request);
      if (!position)
        throw new Error("This BG request is not pending a decision.");
      if (
        request.createdBy === actor.userId &&
        !settings.allowSelfApproval &&
        !isBoss(actor)
      )
        throw new Error("You cannot approve your own BG request.");
      if (!isNamed(position.stage.approvers, actor) && !isBoss(actor))
        throw new Error(
          `Only the people named for “${position.stage.name}” can decide this request.`,
        );
      const stamp = {
        updatedBy: actor.userId,
        updatedByName: actor.userName,
        updatedAt: now(),
      };
      const requester: BGPeople = { userIds: [request.createdBy], roles: [] };
      if (action !== "APPROVE") {
        const status = action === "REJECT" ? "REJECTED" : "RETURNED";
        settleApproval(
          transaction,
          actor,
          request.approvalId,
          status,
          comments,
        );
        transaction.update(requestRef, {
          ...stamp,
          status,
          approvalStatus: status,
          workflowStage: "DRAFT",
          approvalId: "",
          approvalComments: comments,
        });
        audit(transaction, actor, {
          recordType: "BG_REQUEST",
          recordId: requestId,
          requestId,
          action: `BG_REQUEST_${status}`,
          summary: `${request.referenceNumber} ${status.toLowerCase()} at ${position.stage.name}`,
          reason: comments,
          page: `/bank-guarantee/${requestId}`,
        });
        raised = notify(transaction, actor, settings, {
          kind: "returned",
          title: `BG request ${status.toLowerCase()}`,
          message: `${request.referenceNumber}: ${comments}`,
          tell: requester,
          pageUrl: `/bank-guarantee/${requestId}`,
          severity: "WARNING",
          recordId: requestId,
        });
        return status;
      }
      const next = position.plan[position.index + 1];
      if (next) {
        settleApproval(
          transaction,
          actor,
          request.approvalId,
          "APPROVED",
          comments,
        );
        const approvalId = approval(transaction, actor, {
          requestId,
          recordType: "BG_REQUEST",
          recordId: requestId,
          amount: request.requestedAmount,
          requiredRole: stagePeople(next).roles[0] || "",
          approvers: next.approvers,
          stage: next.name,
        });
        transaction.update(requestRef, {
          ...stamp,
          status: "PENDING_APPROVAL",
          approvalStatus: "PENDING",
          workflowStage: next.name,
          approvalPlan: position.plan,
          approvalStageIndex: position.index + 1,
          stageSince: now(),
          approvalId,
        });
        audit(transaction, actor, {
          recordType: "BG_REQUEST",
          recordId: requestId,
          requestId,
          action: "BG_REQUEST_STAGE_APPROVED",
          summary: `${request.referenceNumber} passed ${position.stage.name}; now at ${next.name}`,
          reason: comments,
          page: `/bank-guarantee/${requestId}`,
        });
        raised = notify(transaction, actor, settings, {
          kind: "waiting",
          title: `BG request waiting for ${next.name}`,
          message: `${request.referenceNumber} for ${request.beneficiaryName} is ready for ${next.name}.`,
          tell: stagePeople(next),
          pageUrl: `/bank-guarantee/${requestId}`,
          recordId: requestId,
        });
        return "PENDING_APPROVAL";
      }
      const limitRef = request.bankLimitId
        ? doc(db, BG_COLLECTIONS.bankLimits, request.bankLimitId)
        : null;
      const limitSnapshot = limitRef ? await transaction.get(limitRef) : null;
      const limitReservationId =
        limitRef && limitSnapshot?.exists()
          ? reserveBankLimit(
              transaction,
              actor,
              request,
              limitRef,
              limitSnapshot.data(),
              settings,
            )
          : "";
      settleApproval(
        transaction,
        actor,
        request.approvalId,
        "APPROVED",
        comments,
      );
      transaction.update(requestRef, {
        ...stamp,
        status: "APPROVED",
        approvalStatus: "APPROVED",
        workflowStage: "APPROVED_FOR_ISSUANCE",
        approvalId: "",
        limitReservationId,
        approvedBy: actor.userId,
        approvedByName: actor.userName,
        approvedAt: now(),
      });
      audit(transaction, actor, {
        recordType: "BG_REQUEST",
        recordId: requestId,
        requestId,
        action: "BG_REQUEST_APPROVED",
        summary: `${request.referenceNumber} approved for issue`,
        reason: comments,
        page: `/bank-guarantee/${requestId}`,
      });
      raised = notify(transaction, actor, settings, {
        kind: "approved",
        title: "BG request approved for issuance",
        message: `${request.referenceNumber} is approved and ready to issue.`,
        tell: {
          userIds: requester.userIds,
          roles: ["Finance Executive", "Finance Manager"],
        },
        pageUrl: `/bank-guarantee/${requestId}`,
        recordId: requestId,
      });
      return "APPROVED";
    },
  );
  await requestPushDelivery(raised);
  return decided;
}

/** Withdraws a request that has not been issued, and gives back the limit and the FDs it holds. */
export async function cancelBGRequest(
  requestId: string,
  reason: string,
  actor: BGActor,
) {
  if (!reason.trim()) throw new Error("Cancellation reason is required.");
  const held = (
    await getDocs(
      query(
        collection(db, FD_COLLECTIONS.assignments),
        where("instrumentId", "==", requestId),
      ),
    )
  ).docs
    .map((entry) => ({ id: entry.id, ...entry.data() }) as FDAssignment)
    .filter((entry) => HOLDING_FD.includes(entry.status));
  return runTransaction(db, async (transaction) => {
    const ref = doc(db, BG_COLLECTIONS.requests, requestId);
    const snapshot = await transaction.get(ref);
    if (!snapshot.exists()) throw new Error("BG request was not found.");
    const request = requestFrom(snapshot.data(), snapshot.id);
    assertOrganization(request.organizationId, actor);
    if (request.status === "ISSUED")
      throw new Error("An issued BG must use the cancellation workflow.");
    if (request.status === "CANCELLED")
      throw new Error("This request is already cancelled.");
    const reserved = await heldOnLimit(transaction, request);
    const limitRef =
      reserved > 0
        ? doc(db, BG_COLLECTIONS.bankLimits, String(request.bankLimitId))
        : null;
    const limitSnapshot = limitRef ? await transaction.get(limitRef) : null;
    const deposits = await depositsOf(transaction, held);
    if (limitRef && limitSnapshot?.exists())
      moveLimit(transaction, actor, limitRef, limitSnapshot.data(), {
        reserved: -reserved,
      });
    if (reserved > 0 && request.limitReservationId)
      transaction.update(
        doc(db, BG_COLLECTIONS.limitReservations, request.limitReservationId),
        { status: "RELEASED", releasedAt: now(), releasedBy: actor.userId },
      );
    releaseFds(transaction, actor, held, deposits, {
      date: now(),
      reference: `${request.referenceNumber} cancelled`,
    });
    settleApproval(
      transaction,
      actor,
      request.approvalId,
      "CANCELLED",
      reason,
    );
    transaction.update(ref, {
      status: "CANCELLED",
      approvalId: "",
      limitReservationId: "",
      cancellationReason: reason,
      cancelledBy: actor.userId,
      cancelledByName: actor.userName,
      cancelledAt: now(),
      updatedBy: actor.userId,
      updatedByName: actor.userName,
      updatedAt: now(),
    });
    audit(transaction, actor, {
      recordType: "BG_REQUEST",
      recordId: requestId,
      requestId,
      action: "BG_REQUEST_CANCELLED",
      summary: `${request.referenceNumber} cancelled`,
      reason,
      page: `/bank-guarantee/${requestId}`,
    });
  });
}

/** Holds fixed deposits as margin: reserved for a request, put to use at once for an issued BG. */
export async function reserveBGFdMargin(
  input: Omit<AssignmentInstrumentInput, "instrumentType" | "reserveOnly"> & {
    /** The request's or the guarantee's id. */
    instrumentId: string;
    issued: boolean;
  },
  actor: BGActor,
) {
  const { issued, ...instrument } = input;
  const created = await createFdAssignments(
    { ...instrument, instrumentType: "BG", reserveOnly: !issued },
    actor,
  );
  if (issued) await linkMarginToBg(input.instrumentId, actor);
  return created;
}

/** The signed approval among the issuance documents: a request that needed none has none to upload. */

export async function issueBankGuarantee(
  input: BGIssuanceInput,
  actor: BGActor,
) {
  const [reservationsSnap, settings, documentSnapshot] = await Promise.all([
    getDocs(
      query(
        collection(db, FD_COLLECTIONS.assignments),
        where("instrumentId", "==", input.requestId),
      ),
    ),
    loadBGSettings(actor.organizationId),
    getDocs(
      query(
        collection(db, BG_COLLECTIONS.documents),
        where("requestId", "==", input.requestId),
      ),
    ),
  ]);
  const requestDocuments = documentSnapshot.docs.filter(
    (item) =>
      item.data().organizationId === actor.organizationId &&
      item.data().status !== "ARCHIVED",
  );
  const reservations = reservationsSnap.docs
    .map((entry) => ({ id: entry.id, ...entry.data() }) as FDAssignment)
    .filter((item) =>
      ["RESERVED", "PENDING_APPROVAL", "ACTIVE", "PARTIALLY_RELEASED"].includes(
        item.status,
      ),
    );
  let raised: string[] = [];
  const issued = await runTransaction(db, async (transaction) => {
    const requestRef = doc(db, BG_COLLECTIONS.requests, input.requestId);
    const uniqueRef = doc(
      db,
      BG_COLLECTIONS.uniqueKeys,
      keyValue(`${actor.organizationId}-${input.bankId}-${input.bankBgNumber}`),
    );
    const bgRef = doc(collection(db, BG_COLLECTIONS.guarantees));
    const limitRef = input.bankLimitId
      ? doc(db, BG_COLLECTIONS.bankLimits, input.bankLimitId)
      : null;
    const assignmentRefs = reservations.map((item) =>
      doc(db, FD_COLLECTIONS.assignments, item.id),
    );
    const fdRefs = Array.from(
      new Map(
        reservations.map((item) => [
          item.fdId,
          doc(db, FD_COLLECTIONS.deposits, item.fdId),
        ]),
      ).values(),
    );
    const requestSnap = await transaction.get(requestRef);
    if (!requestSnap.exists())
      throw new Error("Approved BG request was not found.");
    const request = requestFrom(requestSnap.data(), requestSnap.id);
    // The limit the request holds may not be the one it is issued under.
    const reserved = await heldOnLimit(transaction, request);
    const sameLimit =
      reserved > 0 && request.bankLimitId === input.bankLimitId;
    // The limit is kept in the base currency.
    const issuedBase = roundBg(
      input.issuedAmount * Number(input.exchangeRate || 1),
    );
    const heldRef =
      reserved > 0 && !sameLimit
        ? doc(db, BG_COLLECTIONS.bankLimits, String(request.bankLimitId))
        : null;
    const [duplicate, limitSnap, heldSnap, assignmentSnaps, fdSnaps] =
      await Promise.all([
        transaction.get(uniqueRef),
        limitRef ? transaction.get(limitRef) : Promise.resolve(null),
        heldRef ? transaction.get(heldRef) : Promise.resolve(null),
        Promise.all(assignmentRefs.map((ref) => transaction.get(ref))),
        Promise.all(fdRefs.map((ref) => transaction.get(ref))),
      ]);
    if (duplicate.exists())
      throw new Error("Bank BG number already exists for this bank.");
    assertFields(settings, "issuance", { ...input });
    assertWindow(settings, "Issue date", input.issueDate);
    assertOrganization(request.organizationId, actor);
    if (request.status !== "APPROVED")
      throw new Error("Only a fully approved BG request can be issued.");
    // Goes by how this request was approved, not by how the switch stands today.
    const missingDocuments = missingBGDocumentTypes(
      bgListedDocuments(
        settings,
        "mandatoryIssuanceDocuments",
        request.approvalStatus !== "NOT_REQUIRED",
      ),
      requestDocuments.map((item) => item.data()),
    );
    if (missingDocuments.length)
      throw new Error(
        `Upload required issuance documents: ${missingDocuments.join(", ")}.`,
      );
    const issueDate = dateValue(input.issueDate, "Issue date"),
      startDate = dateValue(input.startDate, "Start date"),
      expiry = dateValue(input.expiryDate, "Expiry date"),
      claimExpiry = dateValue(input.claimExpiryDate, "Claim expiry date");
    if (
      expiry.toMillis() <= issueDate.toMillis() ||
      expiry.toMillis() <= startDate.toMillis()
    )
      throw new Error("Expiry must be after issue and start dates.");
    if (claimExpiry.toMillis() < expiry.toMillis())
      throw new Error("Claim expiry cannot be before BG expiry.");
    // An approval is for an amount in a currency, not for a number.
    if (input.currency !== request.currency)
      throw new Error(
        `This request was approved in ${request.currency}, so it is issued in ${request.currency}.`,
      );
    if (input.issuedAmount <= 0 || input.issuedAmount > request.requestedAmount)
      throw new Error("Issued amount cannot exceed the approved amount.");
    const requiredMargin = calculateBgMargin(
      input.issuedAmount,
      input.marginPercentage,
    );
    const assignedFd = reservations.reduce(
      (sum, item) => sum + assignmentOutstanding(item),
      0,
    );
    if (
      ["FD", "COMBINED"].includes(request.marginType) &&
      input.fdMarginAmount > assignedFd
    )
      throw new Error(
        `FD margin shortfall. Reserved ${roundBg(assignedFd)}; required ${input.fdMarginAmount}.`,
      );
    if (
      settings.requireMarginBeforeIssuance &&
      request.marginType !== "NONE" &&
      input.fdMarginAmount +
        input.cashMarginAmount +
        input.otherCollateralAmount <
        requiredMargin
    )
      throw new Error(
        `Margin shortfall of ${roundBg(requiredMargin - input.fdMarginAmount - input.cashMarginAmount - input.otherCollateralAmount)}.`,
      );
    if (limitRef && limitSnap?.exists()) {
      const limit = limitSnap.data();
      const available =
        Number(limit.sanctionedAmount || 0) +
        Number(limit.temporaryLimit || 0) -
        Number(limit.utilizedAmount || 0) -
        Math.max(
          0,
          Number(limit.reservedAmount || 0) -
            (sameLimit ? reserved : 0),
        );
      if (
        settings.enforceBankLimit &&
        available < issuedBase &&
        !limit.overrideApproved
      )
        throw new Error(`Available bank limit is ${roundBg(available)}.`);
    }
    const baseCurrencyAmount = roundBg(
      input.issuedAmount * Number(input.exchangeRate || 1),
    );
    const totalCharges = roundBg(
      input.bankCommission +
        input.gstAmount +
        input.stampDuty +
        input.swiftCharges +
        input.courierCharges +
        input.otherCharges,
    );
    const payload: Omit<BankGuarantee, "id"> = {
      organizationId: actor.organizationId,
      organizationName:
        actor.organizationName || request.organizationName || "",
      requestId: request.id,
      requestReference: request.referenceNumber,
      internalReferenceNumber: request.referenceNumber,
      bankBgNumber: input.bankBgNumber.trim(),
      bankId: input.bankId,
      bankName: input.bankName,
      branchId: input.branchId || "",
      branchName: input.branchName || "",
      bankLimitId: input.bankLimitId || "",
      limitRate: Number(input.exchangeRate || 1),
      beneficiaryId: request.beneficiaryId,
      beneficiaryName: request.beneficiaryName,
      projectId: request.projectId,
      projectName: request.projectName,
      contractId: request.contractId || "",
      contractReference: request.contractReference || "",
      purpose: request.purpose,
      currency: input.currency,
      exchangeRate: Number(input.exchangeRate || 1),
      originalAmount: roundBg(input.issuedAmount),
      currentAmount: roundBg(input.issuedAmount),
      baseCurrencyAmount,
      issueDate,
      effectiveDate: optionalDate(input.effectiveDate),
      startDate,
      originalExpiryDate: expiry,
      currentExpiryDate: expiry,
      originalClaimExpiryDate: claimExpiry,
      currentClaimExpiryDate: claimExpiry,
      claimPeriodDays: request.claimPeriodDays,
      autoExtensionClause: request.autoExtensionClause,
      marginPercentage: Number(input.marginPercentage || 0),
      requiredMarginAmount: requiredMargin,
      fdMarginAmount: roundBg(input.fdMarginAmount),
      cashMarginAmount: roundBg(input.cashMarginAmount),
      otherCollateralAmount: roundBg(input.otherCollateralAmount),
      openingCommission: roundBg(input.bankCommission),
      extensionCommission: 0,
      amendmentCommission: 0,
      internalCommission: roundBg(
        request.estimatedCommission || input.bankCommission,
      ),
      bankCommission: roundBg(input.bankCommission),
      commissionDifference: roundBg(
        input.bankCommission -
          Number(request.estimatedCommission || input.bankCommission),
      ),
      gstAmount: roundBg(input.gstAmount),
      otherCharges: roundBg(
        input.stampDuty +
          input.swiftCharges +
          input.courierCharges +
          input.otherCharges,
      ),
      totalCharges,
      originalReceived: input.originalReceived,
      originalReceivedDate: optionalDate(input.originalReceivedDate),
      numberOfOriginals: Number(input.numberOfOriginals || 0),
      numberOfCopies: Number(input.numberOfCopies || 0),
      originalDispatched: !input.dispatchRequired,
      beneficiaryAcknowledged: false,
      originalReturned: false,
      currentCustodian: input.originalReceived ? "Finance" : "Bank",
      invocationAmount: 0,
      marginReleasedAmount: 0,
      status: "ACTIVE",
      extensionDecision: "NO_ACTION_YET",
      bankCancellationConfirmed: false,
      closureDate: null,
      documentComplete: missingDocuments.length === 0,
      debitAccountId: input.debitAccountId || "",
      remarks: input.remarks || "",
      createdBy: actor.userId,
      createdByName: actor.userName,
      createdAt: now(),
      updatedBy: actor.userId,
      updatedByName: actor.userName,
      updatedAt: now(),
      isDeleted: false,
    };
    transaction.set(bgRef, payload);
    transaction.set(uniqueRef, {
      organizationId: actor.organizationId,
      bankId: input.bankId,
      bankBgNumber: input.bankBgNumber.trim(),
      bgId: bgRef.id,
      createdAt: now(),
    });
    transaction.update(requestRef, {
      status: "ISSUED",
      workflowStage: "ISSUED",
      bgId: bgRef.id,
      bankBgNumber: input.bankBgNumber.trim(),
      issuedAt: now(),
      updatedAt: now(),
      updatedBy: actor.userId,
      updatedByName: actor.userName,
    });
    requestDocuments.forEach((documentRow) =>
      transaction.update(documentRow.ref, {
        bgId: bgRef.id,
        updatedAt: now(),
      }),
    );
    if (request.limitReservationId)
      transaction.update(
        doc(
          db,
          BG_COLLECTIONS.limitReservations,
          String(request.limitReservationId),
        ),
        {
          status: "CONVERTED",
          bgId: bgRef.id,
          convertedAt: now(),
          convertedBy: actor.userId,
        },
      );
    if (heldRef && heldSnap?.exists())
      moveLimit(transaction, actor, heldRef, heldSnap.data(), {
        reserved: -reserved,
      });
    if (limitRef && limitSnap?.exists())
      moveLimit(transaction, actor, limitRef, limitSnap.data(), {
        used: issuedBase,
        reserved: sameLimit ? -reserved : 0,
      });
    const fdById = new Map(
      fdSnaps
        .filter((item) => item.exists())
        .map((item) => [
          item.id,
          { id: item.id, ...item.data() } as FixedDeposit,
        ]),
    );
    assignmentSnaps.forEach((assignmentSnap, index) => {
      if (!assignmentSnap.exists()) return;
      const assignment = {
        id: assignmentSnap.id,
        ...assignmentSnap.data(),
      } as FDAssignment;
      const fd = fdById.get(assignment.fdId);
      if (!fd)
        throw new Error(`Linked FD ${assignment.fdNumber} no longer exists.`);
      const amount = assignmentOutstanding(assignment);
      const wasReserved = ["RESERVED", "PENDING_APPROVAL"].includes(
        assignment.status,
      );
      const reserved = Math.max(
          0,
          roundBg(Number(fd.reservedAmount || 0) - (wasReserved ? amount : 0)),
        ),
        bgUsed = roundBg(
          Number(fd.bgUtilizedAmount || 0) + (wasReserved ? amount : 0),
        ),
        available = calculateFdAvailable(
          fd.eligibleValue,
          bgUsed,
          fd.lcUtilizedAmount,
          reserved,
        );
      const computed = {
        ...fd,
        reservedAmount: reserved,
        bgUtilizedAmount: bgUsed,
        availableAmount: available,
        totalUtilizedAmount: roundBg(bgUsed + fd.lcUtilizedAmount + reserved),
      };
      // Carried on: two assignments may sit on one deposit.
      fdById.set(fd.id, computed);
      transaction.update(assignmentRefs[index], {
        instrumentId: bgRef.id,
        instrumentNumber: input.bankBgNumber.trim(),
        status: "ACTIVE",
        activeAmount: amount,
        approvalId: "",
        updatedBy: actor.userId,
        updatedByName: actor.userName,
        updatedAt: now(),
      });
      transaction.update(doc(db, FD_COLLECTIONS.deposits, fd.id), {
        reservedAmount: reserved,
        bgUtilizedAmount: bgUsed,
        availableAmount: available,
        totalUtilizedAmount: computed.totalUtilizedAmount,
        status: deriveFdStatus(computed),
        updatedBy: actor.userId,
        updatedByName: actor.userName,
        updatedAt: now(),
      });
    });
    if (input.cashMarginAmount > 0)
      transaction.set(doc(collection(db, BG_COLLECTIONS.cashMargins)), {
        organizationId: actor.organizationId,
        bgId: bgRef.id,
        bgNumber: input.bankBgNumber.trim(),
        bankId: input.bankId,
        bankName: input.bankName,
        amount: roundBg(input.cashMarginAmount),
        blockDate: issueDate,
        releaseDate: null,
        status: "BLOCKED",
        createdBy: actor.userId,
        createdByName: actor.userName,
        createdAt: now(),
      });
    const commissionRef = doc(collection(db, BG_COLLECTIONS.commissions));
    transaction.set(commissionRef, {
      organizationId: actor.organizationId,
      bgId: bgRef.id,
      bgNumber: input.bankBgNumber.trim(),
      bankId: input.bankId,
      bankName: input.bankName,
      commissionType: "OPENING",
      calculationFromDate: issueDate,
      calculationToDate: expiry,
      calculationBasis: "MANUAL",
      bgAmount: input.issuedAmount,
      commissionRate: 0,
      calculatedCommission: roundBg(
        request.estimatedCommission || input.bankCommission,
      ),
      bankChargedCommission: roundBg(input.bankCommission),
      gstAmount: roundBg(input.gstAmount),
      otherCharges: roundBg(
        input.stampDuty +
          input.swiftCharges +
          input.courierCharges +
          input.otherCharges,
      ),
      differenceAmount: roundBg(
        input.bankCommission -
          Number(request.estimatedCommission || input.bankCommission),
      ),
      reconciliationStatus:
        input.bankCommission ===
        Number(request.estimatedCommission || input.bankCommission)
          ? "MATCHED"
          : input.bankCommission >
              Number(request.estimatedCommission || input.bankCommission)
            ? "OVERCHARGED"
            : "UNDERCHARGED",
      createdAt: now(),
      createdBy: actor.userId,
    });
    audit(transaction, actor, {
      recordType: "BG",
      recordId: bgRef.id,
      bgId: bgRef.id,
      requestId: request.id,
      action: "BG_ISSUED",
      summary: `${input.bankBgNumber} issued for ${request.beneficiaryName}`,
      newValue: {
        amount: input.issuedAmount,
        expiry: input.expiryDate,
        claimExpiry: input.claimExpiryDate,
      },
      page: `/bank-guarantee/${bgRef.id}`,
    });
    raised = notify(transaction, actor, settings, {
      kind: "issued",
      title: "Bank Guarantee issued",
      message: `${input.bankBgNumber} was issued for ${request.beneficiaryName}.`,
      tell: {
        userIds: [request.createdBy],
        roles: ["Finance Manager", "Project User", "Commercial User"],
      },
      pageUrl: `/bank-guarantee/${bgRef.id}`,
      recordId: bgRef.id,
    });
    return bgRef.id;
  });
  await requestPushDelivery(raised);
  return issued;
}

/** A guarantee's particulars, checked and read: what adding one and correcting one both need. */
function readEntry(input: BGDirectEntryInput, settings: BGSettings) {
  const bankBgNumber = input.bankBgNumber.trim();
  const missing = [
    [input.projectId, "project"],
    [input.beneficiaryId, "beneficiary"],
    [bankBgNumber, "BG number"],
    [input.bankId, "bank"],
    [input.issueDate, "issue date"],
    [input.expiryDate, "expiry date"],
    [input.claimExpiryDate, "claim expiry date"],
  ]
    .filter(([value]) => !value)
    .map(([, label]) => label);
  if (missing.length) throw new Error(`Fill in: ${missing.join(", ")}.`);
  if (!(input.amount > 0))
    throw new Error("BG amount must be greater than zero.");
  if (input.currency !== settings.baseCurrency && !(input.exchangeRate > 0))
    throw new Error("Exchange rate is required for a foreign-currency BG.");
  const issueDate = dateValue(input.issueDate, "Issue date"),
    startDate = dateValue(input.startDate || input.issueDate, "Start date"),
    expiry = dateValue(input.expiryDate, "Expiry date"),
    claimExpiry = dateValue(input.claimExpiryDate, "Claim expiry date");
  if (
    expiry.toMillis() <= issueDate.toMillis() ||
    expiry.toMillis() <= startDate.toMillis()
  )
    throw new Error("Expiry must be after the issue and start dates.");
  if (claimExpiry.toMillis() < expiry.toMillis())
    throw new Error("Claim expiry cannot be before the BG expiry.");
  return { bankBgNumber, issueDate, startDate, expiry, claimExpiry };
}
/** Refuses a number this bank already has in the register, on any guarantee but this one. */
async function assertNewNumber(
  input: Pick<BGDirectEntryInput, "bankBgNumber" | "bankId" | "bankName">,
  actor: BGActor,
  exceptId = "",
) {
  const bankBgNumber = input.bankBgNumber.trim();
  // Imported guarantees have no unique key, so the register itself is asked too.
  const sameNumber = await getDocs(
    query(
      collection(db, BG_COLLECTIONS.guarantees),
      where("bankBgNumber", "==", bankBgNumber),
    ),
  );
  if (
    sameNumber.docs.some((entry) => {
      const row = entry.data();
      return (
        entry.id !== exceptId &&
        !row.isDeleted &&
        row.organizationId === actor.organizationId &&
        (row.bankId === input.bankId ||
          String(row.bankName).trim().toLowerCase() ===
            input.bankName.trim().toLowerCase())
      );
    })
  )
    throw new Error(`${bankBgNumber} is already in the register for this bank.`);
}

/**
 * Puts a guarantee the bank has already issued straight into the register: no request, no approval.
 * It counts against its bank limit unless the limit's used amount already includes it. A limit it
 * goes over does not stop it, because the bank has issued it. Gives the new record's id.
 */
export async function addBankGuaranteeDirectly(
  input: BGDirectEntryInput,
  actor: BGActor,
) {
  const settings = await loadBGSettings(actor.organizationId);
  const { bankBgNumber, issueDate, startDate, expiry, claimExpiry } =
    readEntry(input, settings);
  assertFields(settings, "direct", { ...input });
  const window = settings.data.dateWindow;
  if (input.importedFrom ? window.applyToImport : window.applyToDirect)
    assertWindow(settings, "Issue date", input.issueDate);
  await assertNewNumber(input, actor);
  const amount = roundBg(input.amount);
  const commission = roundBg(input.bankCommission),
    gstAmount = roundBg(input.gstAmount),
    otherCharges = roundBg(input.otherCharges),
    totalCharges = roundBg(commission + gstAmount + otherCharges);
  return runTransaction(db, async (transaction) => {
    const uniqueRef = doc(
      db,
      BG_COLLECTIONS.uniqueKeys,
      keyValue(`${actor.organizationId}-${input.bankId}-${bankBgNumber}`),
    );
    const limitRef = input.bankLimitId
      ? doc(db, BG_COLLECTIONS.bankLimits, input.bankLimitId)
      : null;
    const [duplicate, limitSnap, reference] = await Promise.all([
      transaction.get(uniqueRef),
      limitRef ? transaction.get(limitRef) : Promise.resolve(null),
      nextReference(transaction, actor, settings.referencePrefix),
    ]);
    if (duplicate.exists())
      throw new Error(
        `${bankBgNumber} is already in the register for this bank.`,
      );
    if (limitRef && !limitSnap?.exists())
      throw new Error("The selected bank limit no longer exists.");
    const bgRef = doc(collection(db, BG_COLLECTIONS.guarantees));
    const payload: Omit<BankGuarantee, "id"> = {
      organizationId: actor.organizationId,
      organizationName: actor.organizationName || "",
      requestId: "",
      requestReference: "",
      internalReferenceNumber: reference.referenceNumber,
      entryType: "DIRECT",
      bankBgNumber,
      bankId: input.bankId,
      bankName: input.bankName,
      branchId: "",
      branchName: input.branchName || "",
      bankLimitId: input.bankLimitId || "",
      limitRate: Number(input.exchangeRate || 1),
      beneficiaryId: input.beneficiaryId,
      beneficiaryName: input.beneficiaryName,
      projectId: input.projectId,
      projectName: input.projectName,
      contractId: input.contractId || "",
      contractReference:
        input.contractNumber || input.tenderNumber || input.workOrderNumber || "",
      tenderNumber: input.tenderNumber || "",
      contractNumber: input.contractNumber || "",
      workOrderNumber: input.workOrderNumber || "",
      contractValue: roundBg(input.contractValue),
      bgPercentage: Number(input.bgPercentage || 0),
      purpose: input.purpose,
      currency: input.currency,
      exchangeRate: Number(input.exchangeRate || 1),
      originalAmount: amount,
      currentAmount: amount,
      baseCurrencyAmount: roundBg(amount * Number(input.exchangeRate || 1)),
      issueDate,
      effectiveDate: null,
      startDate,
      originalExpiryDate: expiry,
      currentExpiryDate: expiry,
      originalClaimExpiryDate: claimExpiry,
      currentClaimExpiryDate: claimExpiry,
      claimPeriodDays: Math.round(
        (claimExpiry.toMillis() - expiry.toMillis()) / 86400000,
      ),
      autoExtensionClause: input.autoExtensionClause,
      marginPercentage: Number(input.marginPercentage || 0),
      requiredMarginAmount: calculateBgMargin(amount, input.marginPercentage),
      fdMarginAmount: roundBg(input.fdMarginAmount),
      cashMarginAmount: roundBg(input.cashMarginAmount),
      otherCollateralAmount: roundBg(input.otherCollateralAmount),
      openingCommission: commission,
      extensionCommission: 0,
      amendmentCommission: 0,
      internalCommission: commission,
      bankCommission: commission,
      commissionDifference: 0,
      gstAmount,
      otherCharges,
      totalCharges,
      originalReceived: input.originalWith !== "Bank",
      originalReceivedDate: null,
      numberOfOriginals: 0,
      numberOfCopies: 0,
      originalDispatched: input.originalWith === "Beneficiary",
      beneficiaryAcknowledged: false,
      originalReturned: false,
      currentCustodian: input.originalWith,
      invocationAmount: 0,
      marginReleasedAmount: 0,
      status: input.closed
        ? "CLOSED"
        : bgStatusByDates({
            currentExpiryDate: expiry,
            currentClaimExpiryDate: claimExpiry,
          }),
      ...(input.importedFrom ? { migratedFrom: input.importedFrom } : {}),
      extensionDecision: "NO_ACTION_YET",
      bankCancellationConfirmed: false,
      closureDate: null,
      documentComplete: false,
      debitAccountId: "",
      remarks: input.remarks || "",
      createdBy: actor.userId,
      createdByName: actor.userName,
      createdAt: now(),
      updatedBy: actor.userId,
      updatedByName: actor.userName,
      updatedAt: now(),
      isDeleted: false,
    };
    transaction.set(bgRef, payload);
    reference.claim();
    transaction.set(uniqueRef, {
      organizationId: actor.organizationId,
      bankId: input.bankId,
      bankBgNumber,
      bgId: bgRef.id,
      createdAt: now(),
    });
    if (
      limitRef &&
      limitSnap?.exists() &&
      !input.limitAlreadyCounted &&
      !input.closed
    )
      moveLimit(transaction, actor, limitRef, limitSnap.data(), {
        used: payload.baseCurrencyAmount,
      });
    if (payload.cashMarginAmount > 0 && !input.closed)
      transaction.set(doc(collection(db, BG_COLLECTIONS.cashMargins)), {
        organizationId: actor.organizationId,
        bgId: bgRef.id,
        bgNumber: bankBgNumber,
        bankId: input.bankId,
        bankName: input.bankName,
        amount: payload.cashMarginAmount,
        blockDate: issueDate,
        releaseDate: null,
        status: "BLOCKED",
        createdBy: actor.userId,
        createdByName: actor.userName,
        createdAt: now(),
      });
    if (totalCharges > 0)
      transaction.set(doc(collection(db, BG_COLLECTIONS.commissions)), {
        organizationId: actor.organizationId,
        bgId: bgRef.id,
        bgNumber: bankBgNumber,
        bankId: input.bankId,
        bankName: input.bankName,
        commissionType: "OPENING",
        calculationFromDate: issueDate,
        calculationToDate: expiry,
        calculationBasis: "MANUAL",
        bgAmount: amount,
        commissionRate: 0,
        calculatedCommission: commission,
        bankChargedCommission: commission,
        gstAmount,
        otherCharges,
        differenceAmount: 0,
        reconciliationStatus: "MATCHED",
        createdAt: now(),
        createdBy: actor.userId,
      });
    audit(transaction, actor, {
      recordType: "BG",
      recordId: bgRef.id,
      bgId: bgRef.id,
      action: "BG_ADDED_TO_REGISTER",
      summary: `${bankBgNumber} for ${input.beneficiaryName} added to the register without a request`,
      newValue: {
        amount,
        expiry: input.expiryDate,
        claimExpiry: input.claimExpiryDate,
      },
      page: `/bank-guarantee/${bgRef.id}`,
    });
    return bgRef.id;
  });
}

/** What has been recorded on a guarantee since it was added. A withdrawn or refused step changed nothing. */
export async function hasBGHistory(bgId: string): Promise<boolean> {
  const found = await Promise.all(
    (
      ["extensions", "invocations", "cancellations", "amendments"] as const
    ).map(async (kind) =>
      (
        await getDocs(
          query(collection(db, BG_COLLECTIONS[kind]), where("bgId", "==", bgId)),
        )
      ).docs.some((entry) =>
        kind === "amendments"
          ? Boolean(entry.data().appliedAt || entry.data().applyPending)
          : !["REJECTED", "CANCELLED"].includes(String(entry.data().status)),
      ),
    ),
  );
  return found.some(Boolean);
}
const changeRule = (settings: BGSettings, bg: BankGuarantee, history: boolean) =>
  bgChangeRule(
    settings.data,
    {
      entryType: bg.entryType,
      status: bg.status,
      addedOn: toBgDateInput(bg.createdAt) || null,
    },
    history,
    bgToday(),
  );
const uniqueNumber = (actor: BGActor, bankId: string, number: string) =>
  doc(
    db,
    BG_COLLECTIONS.uniqueKeys,
    keyValue(`${actor.organizationId}-${bankId}-${number}`),
  );
const rowsOf = async (name: string, bgId: string) =>
  (
    await getDocs(query(collection(db, name), where("bgId", "==", bgId)))
  ).docs.filter((entry) => !entry.data().isDeleted);

/**
 * Corrects a guarantee in the register. One added directly, and nothing done to it since, can be
 * corrected in everything: its bank limit, cash margin and opening charge follow. Any other only in
 * its particulars.
 */
export async function updateBankGuarantee(
  bgId: string,
  input: BGDirectEntryInput,
  actor: BGActor,
) {
  const settings = await loadBGSettings(actor.organizationId);
  const entry = readEntry(input, settings);
  await assertNewNumber(input, actor, bgId);
  const [history, cash, charges] = await Promise.all([
    hasBGHistory(bgId),
    rowsOf(BG_COLLECTIONS.cashMargins, bgId),
    rowsOf(BG_COLLECTIONS.commissions, bgId),
  ]);
  return runTransaction(db, async (transaction) => {
    const ref = doc(db, BG_COLLECTIONS.guarantees, bgId);
    const snapshot = await transaction.get(ref);
    if (!snapshot.exists() || snapshot.data().isDeleted)
      throw new Error("Bank Guarantee was not found.");
    const bg = guaranteeFrom(snapshot.data(), bgId);
    assertOrganization(bg.organizationId, actor);
    const rule = changeRule(settings, bg, history);
    if (!rule.edit) throw new Error(rule.why);
    const all = rule.edit === "all";
    // Where only the particulars are open, a field required since cannot be filled in here. Who has
    // the original is changed by a movement, not here.
    if (all)
      assertFields(settings, "direct", {
        ...input,
        originalWith: input.originalWith || "-",
      });
    const bankId = all ? input.bankId : bg.bankId;
    const bankName = all ? input.bankName : bg.bankName;
    const oldKey = uniqueNumber(actor, bg.bankId, bg.bankBgNumber);
    const newKey = uniqueNumber(actor, bankId, entry.bankBgNumber);
    const moved = oldKey.path !== newKey.path;
    const taken = moved ? await transaction.get(newKey) : null;
    if (taken?.exists() && taken.data().bgId !== bgId)
      throw new Error(
        `${entry.bankBgNumber} is already in the register for this bank.`,
      );
    const particulars = {
      bankBgNumber: entry.bankBgNumber,
      purpose: input.purpose,
      contractId: input.contractId || "",
      contractReference:
        input.contractNumber || input.tenderNumber || input.workOrderNumber || "",
      tenderNumber: input.tenderNumber || "",
      contractNumber: input.contractNumber || "",
      workOrderNumber: input.workOrderNumber || "",
      contractValue: roundBg(input.contractValue),
      bgPercentage: Number(input.bgPercentage || 0),
      autoExtensionClause: input.autoExtensionClause,
      remarks: input.remarks || "",
    };
    let update: Record<string, unknown> = particulars;
    const open = !isClosedBg(bg);
    if (all) {
      const amount = roundBg(input.amount);
      const rate = Number(input.exchangeRate || 1);
      const newLimitId = input.bankLimitId || "";
      const oldLimitId = bg.bankLimitId || "";
      const refOf = (id: string) =>
        id ? doc(db, BG_COLLECTIONS.bankLimits, id) : null;
      const [oldRef, newRef] = [refOf(oldLimitId), refOf(newLimitId)];
      const oldLimit = oldRef ? await transaction.get(oldRef) : null;
      const newLimit =
        newRef && newLimitId !== oldLimitId
          ? await transaction.get(newRef)
          : oldLimit;
      if (newRef && !newLimit?.exists())
        throw new Error("The selected bank limit no longer exists.");
      const was = bg.currentAmount * Number(bg.limitRate || 1);
      const will = roundBg(amount * rate);
      if (open && oldRef && oldLimit?.exists() && oldLimitId === newLimitId)
        moveLimit(transaction, actor, oldRef, oldLimit.data(), {
          used: will - was,
        });
      else if (open) {
        if (oldRef && oldLimit?.exists())
          moveLimit(transaction, actor, oldRef, oldLimit.data(), { used: -was });
        if (newRef && newLimit?.exists() && !input.limitAlreadyCounted)
          moveLimit(transaction, actor, newRef, newLimit.data(), { used: will });
      }
      const commission = roundBg(input.bankCommission),
        gstAmount = roundBg(input.gstAmount),
        otherCharges = roundBg(input.otherCharges);
      const cashMargin = roundBg(input.cashMarginAmount);
      update = {
        ...particulars,
        bankId,
        bankName,
        branchName: input.branchName || "",
        bankLimitId: newLimitId,
        limitRate: rate,
        beneficiaryId: input.beneficiaryId,
        beneficiaryName: input.beneficiaryName,
        projectId: input.projectId,
        projectName: input.projectName,
        currency: input.currency,
        exchangeRate: rate,
        originalAmount: amount,
        currentAmount: amount,
        baseCurrencyAmount: will,
        issueDate: entry.issueDate,
        startDate: entry.startDate,
        originalExpiryDate: entry.expiry,
        currentExpiryDate: entry.expiry,
        originalClaimExpiryDate: entry.claimExpiry,
        currentClaimExpiryDate: entry.claimExpiry,
        claimPeriodDays: Math.round(
          (entry.claimExpiry.toMillis() - entry.expiry.toMillis()) / 86400000,
        ),
        marginPercentage: Number(input.marginPercentage || 0),
        requiredMarginAmount: calculateBgMargin(amount, input.marginPercentage),
        fdMarginAmount: roundBg(input.fdMarginAmount),
        cashMarginAmount: cashMargin,
        otherCollateralAmount: roundBg(input.otherCollateralAmount),
        openingCommission: commission,
        internalCommission: commission,
        bankCommission: commission,
        gstAmount,
        otherCharges,
        totalCharges: roundBg(commission + gstAmount + otherCharges),
        ...(open
          ? {
              status: bgStatusByDates({
                currentExpiryDate: entry.expiry,
                currentClaimExpiryDate: entry.claimExpiry,
              }),
            }
          : {}),
      };
      const about = {
        organizationId: actor.organizationId,
        bgId,
        bgNumber: entry.bankBgNumber,
        bankId,
        bankName,
      };
      const [block] = cash.filter((row) => row.data().status === "BLOCKED");
      if (block)
        transaction.update(
          block.ref,
          cashMargin > 0
            ? { ...about, amount: cashMargin, blockDate: entry.issueDate }
            : { ...about, amount: 0, status: "RELEASED", releaseDate: now() },
        );
      else if (cashMargin > 0 && open)
        transaction.set(doc(collection(db, BG_COLLECTIONS.cashMargins)), {
          ...about,
          amount: cashMargin,
          blockDate: entry.issueDate,
          releaseDate: null,
          status: "BLOCKED",
          createdBy: actor.userId,
          createdByName: actor.userName,
          createdAt: now(),
        });
      const opening = charges.find(
        (row) => row.data().commissionType === "OPENING",
      );
      const charge = {
        ...about,
        calculationFromDate: entry.issueDate,
        calculationToDate: entry.expiry,
        bgAmount: amount,
        gstAmount,
        otherCharges,
      };
      // One already looked into at reconciliation keeps the figures it was looked into with.
      if (opening?.data().reconciliationStatus === "MATCHED")
        transaction.update(opening.ref, {
          ...charge,
          calculatedCommission: commission,
          bankChargedCommission: commission,
          differenceAmount: 0,
        });
      else if (!opening && commission + gstAmount + otherCharges > 0)
        transaction.set(doc(collection(db, BG_COLLECTIONS.commissions)), {
          ...charge,
          commissionType: "OPENING",
          calculationBasis: "MANUAL",
          commissionRate: 0,
          calculatedCommission: commission,
          bankChargedCommission: commission,
          differenceAmount: 0,
          reconciliationStatus: "MATCHED",
          createdAt: now(),
          createdBy: actor.userId,
        });
    }
    if (moved) {
      transaction.delete(oldKey);
      transaction.set(newKey, {
        organizationId: actor.organizationId,
        bankId,
        bankBgNumber: entry.bankBgNumber,
        bgId,
        createdAt: now(),
      });
    }
    transaction.update(ref, { ...update, ...stampOf(actor) });
    const before = bg as unknown as Record<string, unknown>;
    const text = (value: unknown) =>
      value instanceof Timestamp ? toBgDateInput(value) : (value ?? "");
    const changed = Object.keys(update).filter(
      (key) => String(text(before[key])) !== String(text(update[key])),
    );
    audit(transaction, actor, {
      recordType: "BG",
      recordId: bgId,
      bgId,
      action: "BG_CORRECTED",
      summary: `${entry.bankBgNumber} corrected`,
      previousValue: Object.fromEntries(
        changed.map((key) => [key, before[key] ?? null]),
      ),
      newValue: Object.fromEntries(changed.map((key) => [key, update[key]])),
      page: `/bank-guarantee/${bgId}`,
    });
  });
}

/** How many guarantees one transaction takes on: each is read and written, with a line of history. */
const LIMIT_BATCH = 100;
const limitPage = "/bank-guarantee/settings/limits";
/**
 * Links guarantees no limit has to one, and adds them to its used amount unless that already includes
 * them. The bank has issued them, so going over the limit does not stop it. Gives what was added.
 */
export async function countBGsInLimit(
  input: { limitId: string; bgIds: string[]; alreadyCounted: boolean },
  actor: BGActor,
): Promise<number> {
  if (!input.limitId) throw new Error("Choose the bank limit.");
  if (!input.bgIds.length) throw new Error("Choose at least one BG.");
  const limitRef = doc(db, BG_COLLECTIONS.bankLimits, input.limitId);
  let added = 0;
  for (let from = 0; from < input.bgIds.length; from += LIMIT_BATCH) {
    const ids = input.bgIds.slice(from, from + LIMIT_BATCH);
    added += await runTransaction(db, async (transaction) => {
      const [limitSnap, ...found] = await Promise.all([
        transaction.get(limitRef),
        ...ids.map((id) =>
          transaction.get(doc(db, BG_COLLECTIONS.guarantees, id)),
        ),
      ]);
      if (!limitSnap.exists())
        throw new Error("The selected bank limit no longer exists.");
      const limit = limitSnap.data();
      if (limit.organizationId) assertOrganization(limit.organizationId, actor);
      const bgs = found.map((entry) => {
        if (!entry.exists() || entry.data().isDeleted)
          throw new Error("One of these BGs is no longer in the register.");
        return guaranteeFrom(entry.data(), entry.id);
      });
      const before = await Promise.all(
        [...new Set(bgs.map((bg) => bg.bankLimitId || ""))]
          .filter(Boolean)
          .map((id) => transaction.get(doc(db, BG_COLLECTIONS.bankLimits, id))),
      );
      const standing = new Set(
        before.filter((entry) => entry.exists()).map((entry) => entry.id),
      );
      let used = 0;
      for (const bg of bgs) {
        assertOrganization(bg.organizationId, actor);
        if (isClosedBg(bg))
          throw new Error(`${bg.bankBgNumber} is closed, so it uses no limit.`);
        if (bg.bankLimitId && standing.has(bg.bankLimitId))
          throw new Error(
            `${bg.bankBgNumber} has been linked to a limit since. Open this page again.`,
          );
        used += limitShareOf({ ...bg, bankLimitId: "" });
      }
      for (const bg of bgs) {
        transaction.update(doc(db, BG_COLLECTIONS.guarantees, bg.id), {
          bankLimitId: input.limitId,
          limitRate: Number(bg.exchangeRate || 1),
          ...stampOf(actor),
        });
        audit(transaction, actor, {
          recordType: "BG",
          recordId: bg.id,
          bgId: bg.id,
          action: "BG_LINKED_TO_LIMIT",
          summary: `${bg.bankBgNumber} linked to the ${limit.bankName || "bank"} limit${input.alreadyCounted ? ", whose used amount already had it" : ""}`,
          newValue: { bankLimitId: input.limitId },
          page: `/bank-guarantee/${bg.id}`,
        });
      }
      if (input.alreadyCounted) return 0;
      moveLimit(transaction, actor, limitRef, limit, { used });
      return used;
    });
  }
  return roundBg(added);
}

/** Raises a limit's used amount to what the live guarantees linked to it come to. Gives what was added. */
export async function raiseLimitToItsBGs(
  limitId: string,
  actor: BGActor,
): Promise<number> {
  const linked = await getDocs(
    query(
      collection(db, BG_COLLECTIONS.guarantees),
      where("bankLimitId", "==", limitId),
    ),
  );
  const limitRef = doc(db, BG_COLLECTIONS.bankLimits, limitId);
  return runTransaction(db, async (transaction) => {
    const [limitSnap, ...found] = await Promise.all([
      transaction.get(limitRef),
      ...linked.docs.map((entry) => transaction.get(entry.ref)),
    ]);
    if (!limitSnap.exists())
      throw new Error("The selected bank limit no longer exists.");
    const limit = limitSnap.data();
    if (limit.organizationId) assertOrganization(limit.organizationId, actor);
    const total = roundBg(
      found
        .filter((entry) => entry.exists())
        .map((entry) => guaranteeFrom(entry.data()!, entry.id))
        .filter(
          (bg) =>
            !bg.isDeleted && !isClosedBg(bg) && bg.bankLimitId === limitId,
        )
        .reduce((sum, bg) => sum + limitShareOf(bg), 0),
    );
    const was = Number(limit.bgUtilizedAmount || 0);
    const used = roundBg(total - was);
    if (used <= 0) return 0;
    moveLimit(transaction, actor, limitRef, limit, { used });
    audit(transaction, actor, {
      recordType: "BANK_LIMIT",
      recordId: limitId,
      action: "BANK_LIMIT_USED_CORRECTED",
      summary: `BG used of the ${limit.bankName || "bank"} limit raised to the BGs linked to it`,
      previousValue: { bgUtilizedAmount: was },
      newValue: { bgUtilizedAmount: total },
      page: limitPage,
    });
    return used;
  });
}

/** Takes a guarantee added directly out of the register again, and gives back all it held. The record itself is kept. */
export async function deleteBankGuarantee(
  bgId: string,
  reason: string,
  actor: BGActor,
) {
  if (!reason.trim()) throw new Error("Say why it is deleted.");
  const settings = await loadBGSettings(actor.organizationId);
  const [history, cash, charges, holding] = await Promise.all([
    hasBGHistory(bgId),
    rowsOf(BG_COLLECTIONS.cashMargins, bgId),
    rowsOf(BG_COLLECTIONS.commissions, bgId),
    getDocs(
      query(
        collection(db, FD_COLLECTIONS.assignments),
        where("instrumentId", "==", bgId),
      ),
    ),
  ]);
  const assignments = holding.docs
    .map((entry) => ({ id: entry.id, ...entry.data() }) as FDAssignment)
    .filter((entry) => HOLDING_FD.includes(entry.status));
  return runTransaction(db, async (transaction) => {
    const ref = doc(db, BG_COLLECTIONS.guarantees, bgId);
    const snapshot = await transaction.get(ref);
    if (!snapshot.exists() || snapshot.data().isDeleted)
      throw new Error("Bank Guarantee was not found.");
    const bg = guaranteeFrom(snapshot.data(), bgId);
    assertOrganization(bg.organizationId, actor);
    const rule = changeRule(settings, bg, history);
    if (!rule.remove)
      throw new Error(rule.why || "Deleting a BG is turned off in Data Control.");
    const limitRef =
      bg.bankLimitId && !isClosedBg(bg)
        ? doc(db, BG_COLLECTIONS.bankLimits, bg.bankLimitId)
        : null;
    const limitSnap = limitRef ? await transaction.get(limitRef) : null;
    const deposits = await depositsOf(transaction, assignments);
    if (limitRef && limitSnap?.exists())
      moveLimit(transaction, actor, limitRef, limitSnap.data(), {
        used: -bg.currentAmount * Number(bg.limitRate || 1),
      });
    releaseFds(transaction, actor, assignments, deposits, {
      date: now(),
      reference: `${bg.bankBgNumber} deleted`,
    });
    const gone = {
      isDeleted: true,
      deletedAt: now(),
      deletedBy: actor.userId,
      deletedByName: actor.userName,
    };
    cash.forEach((row) =>
      transaction.update(row.ref, {
        ...gone,
        status: "RELEASED",
        releaseDate: now(),
      }),
    );
    charges.forEach((row) => transaction.update(row.ref, gone));
    transaction.delete(uniqueNumber(actor, bg.bankId, bg.bankBgNumber));
    transaction.update(ref, { ...gone, deleteReason: reason, ...stampOf(actor) });
    audit(transaction, actor, {
      recordType: "BG",
      recordId: bgId,
      bgId,
      action: "BG_DELETED",
      summary: `${bg.bankBgNumber} for ${bg.beneficiaryName} deleted from the register`,
      previousValue: { amount: bg.currentAmount, status: bg.status },
      reason,
      page: "/bank-guarantee/register",
    });
  });
}

/** The statuses a person may set by hand while a step is on its way. Ends are reached by their own action. */
export const BG_STEP_STATUSES = {
  extensions: [
    "SUBMITTED_TO_BANK",
    "AMENDMENT_RECEIVED",
    "ACKNOWLEDGEMENT_PENDING",
  ],
  invocations: [
    "NOTICE_RECEIVED",
    "UNDER_REVIEW",
    "RESPONSE_SUBMITTED",
    "CLAIM_ACCEPTED",
    "CLAIM_DISPUTED",
    "PARTIALLY_INVOKED",
    "FULLY_INVOKED",
  ],
  cancellations: [
    "CLIENT_RELEASE_AWAITED",
    "ORIGINAL_BG_AWAITED",
    "SUBMITTED_TO_BANK",
    "BANK_CONFIRMATION_AWAITED",
  ],
} as const;
export type BGStepKind = keyof typeof BG_STEP_STATUSES;
export { BG_STEP_ENDED };
const STEP = {
  extensions: { name: "extension", record: "BG_EXTENSION" },
  invocations: { name: "claim", record: "BG_INVOCATION" },
  cancellations: { name: "cancellation", record: "BG_CANCELLATION" },
} as const;

/** Reads a step and its guarantee, inside a transaction. */
async function stepAndBg(
  transaction: Transaction,
  kind: BGStepKind,
  id: string,
  actor: BGActor,
) {
  const stepRef = doc(db, BG_COLLECTIONS[kind], id);
  const stepSnap = await transaction.get(stepRef);
  if (!stepSnap.exists())
    throw new Error(`This ${STEP[kind].name} was not found.`);
  const step = { id, ...stepSnap.data() } as Record<string, any> & {
    id: string;
  };
  const bgRef = doc(db, BG_COLLECTIONS.guarantees, String(step.bgId));
  const bgSnap = await transaction.get(bgRef);
  if (!bgSnap.exists()) throw new Error("Bank Guarantee was not found.");
  const bg = guaranteeFrom(bgSnap.data(), bgSnap.id);
  assertOrganization(bg.organizationId, actor);
  return { stepRef, step, bgRef, bg };
}
/** What is still under way on a guarantee, other than the step in hand. */
async function openSteps(bgId: string, exceptId = "") {
  const kinds = ["cancellations", "extensions", "invocations"] as const;
  const found = await Promise.all(
    kinds.map(async (kind) =>
      (
        await getDocs(
          query(collection(db, BG_COLLECTIONS[kind]), where("bgId", "==", bgId)),
        )
      ).docs.some(
        (entry) =>
          entry.id !== exceptId &&
          !BG_STEP_ENDED.includes(String(entry.data().status)),
      ),
    ),
  );
  return Object.fromEntries(
    kinds.map((kind, index) => [kind, found[index]]),
  ) as Record<BGStepKind, boolean>;
}
/** The status a guarantee goes to when a step ends: that of whatever is still open, or what its dates say. */
const restingStatus = (
  bg: Pick<
    BankGuarantee,
    "status" | "currentExpiryDate" | "currentClaimExpiryDate"
  >,
  open: Record<BGStepKind, boolean>,
): BankGuarantee["status"] =>
  isClosedBg(bg)
    ? bg.status
    : open.cancellations
      ? "CANCELLATION_REQUESTED"
      : open.extensions
        ? "EXTENSION_PENDING"
        : open.invocations
          ? "INVOCATION_NOTICE_RECEIVED"
          : bgStatusByDates(bg);
const stampOf = (actor: BGActor) => ({
  updatedBy: actor.userId,
  updatedByName: actor.userName,
  updatedAt: now(),
});

/** What else is open on the guarantee a step belongs to. */
async function othersOpen(kind: BGStepKind, id: string) {
  const step = await getDoc(doc(db, BG_COLLECTIONS[kind], id));
  return openSteps(String(step.data()?.bgId || ""), id);
}

/** Approves or refuses an extension or a cancellation that is waiting for approval. */
export async function decideBGStep(
  kind: "extensions" | "cancellations",
  id: string,
  action: "APPROVE" | "REJECT",
  comments: string,
  actor: BGActor,
) {
  if (action === "REJECT" && !comments.trim())
    throw new Error("Say why it is refused.");
  const settings = await loadBGSettings(actor.organizationId);
  const others = await othersOpen(kind, id);
  let raised: string[] = [];
  await runTransaction(db, async (transaction) => {
    const { stepRef, step, bgRef, bg } = await stepAndBg(
      transaction,
      kind,
      id,
      actor,
    );
    if (step.status !== "PENDING_APPROVAL")
      throw new Error(`This ${STEP[kind].name} is not waiting for approval.`);
    const approvers =
      kind === "extensions"
        ? settings.extensionApprovers
        : settings.cancellationApprovers;
    if (!isNamed(approvers, actor) && !isBoss(actor))
      throw new Error(`Only the people named to approve can decide this.`);
    if (
      step.createdBy === actor.userId &&
      !settings.allowSelfApproval &&
      !isBoss(actor)
    )
      throw new Error("You cannot approve your own request.");
    const approved = action === "APPROVE";
    settleApproval(
      transaction,
      actor,
      step.approvalId,
      approved ? "APPROVED" : "REJECTED",
      comments,
    );
    transaction.update(stepRef, {
      status: approved
        ? kind === "extensions"
          ? "APPROVED"
          : firstCancellationStatus(step)
        : "REJECTED",
      decisionComments: comments,
      decidedBy: actor.userId,
      decidedByName: actor.userName,
      decidedAt: now(),
      ...stampOf(actor),
    });
    if (!approved)
      transaction.update(bgRef, {
        status: restingStatus(bg, others),
        ...stampOf(actor),
      });
    audit(transaction, actor, {
      recordType: STEP[kind].record,
      recordId: id,
      bgId: bg.id,
      action: `${STEP[kind].record}_${approved ? "APPROVED" : "REJECTED"}`,
      summary: `${bg.bankBgNumber}: ${STEP[kind].name} ${approved ? "approved" : "refused"}`,
      reason: comments,
      page: bgTabHref(bg.id, kind),
    });
    raised = notify(transaction, actor, settings, {
      kind: "stepDecided",
      title: `BG ${STEP[kind].name} ${approved ? "approved" : "refused"}`,
      message: `${bg.bankBgNumber}${comments ? `: ${comments}` : ""}`,
      tell: { userIds: [String(step.createdBy || "")], roles: [] },
      pageUrl: bgTabHref(bg.id, kind),
      recordId: id,
    });
  });
  await requestPushDelivery(raised);
}

/** Moves a step along by hand, or withdraws it ("CANCELLED"), which puts the guarantee back as its dates say. */
export async function setBGStepStatus(
  kind: BGStepKind,
  id: string,
  status: string,
  actor: BGActor,
) {
  const withdraw = status === "CANCELLED" && kind !== "invocations";
  if (
    !withdraw &&
    !(BG_STEP_STATUSES[kind] as readonly string[]).includes(status)
  )
    throw new Error("That status is reached by its own action.");
  const others = await othersOpen(kind, id);
  return runTransaction(db, async (transaction) => {
    const { stepRef, step, bgRef, bg } = await stepAndBg(
      transaction,
      kind,
      id,
      actor,
    );
    if (BG_STEP_ENDED.includes(String(step.status)))
      throw new Error(`This ${STEP[kind].name} has already ended.`);
    if (step.status === "PENDING_APPROVAL" && !withdraw)
      throw new Error("It must be approved first.");
    if (withdraw) {
      settleApproval(transaction, actor, step.approvalId, "CANCELLED", "");
      transaction.update(bgRef, {
        status: restingStatus(bg, others),
        ...stampOf(actor),
      });
    }
    transaction.update(stepRef, { status, ...stampOf(actor) });
    audit(transaction, actor, {
      recordType: STEP[kind].record,
      recordId: id,
      bgId: bg.id,
      action: `${STEP[kind].record}_STATUS`,
      summary: `${bg.bankBgNumber}: ${STEP[kind].name} ${withdraw ? "withdrawn" : `now ${status}`}`,
      previousValue: { status: step.status },
      newValue: { status },
      page: bgTabHref(bg.id, kind),
    });
  });
}

/** One line in Commission Reconciliation for what the bank charged on a change to a guarantee. */
function chargeEntry(
  transaction: Transaction,
  actor: BGActor,
  bg: BankGuarantee,
  entry: {
    type: "EXTENSION" | "AMENDMENT";
    commission: number;
    gst: number;
    other: number;
    from: Timestamp;
    to: Timestamp;
  },
) {
  if (entry.commission + entry.gst + entry.other <= 0) return;
  transaction.set(doc(collection(db, BG_COLLECTIONS.commissions)), {
    organizationId: actor.organizationId,
    bgId: bg.id,
    bgNumber: bg.bankBgNumber,
    bankId: bg.bankId,
    bankName: bg.bankName,
    commissionType: entry.type,
    calculationFromDate: entry.from,
    calculationToDate: entry.to,
    calculationBasis: "MANUAL",
    bgAmount: bg.currentAmount,
    commissionRate: 0,
    calculatedCommission: roundBg(entry.commission),
    bankChargedCommission: roundBg(entry.commission),
    gstAmount: roundBg(entry.gst),
    otherCharges: roundBg(entry.other),
    differenceAmount: 0,
    reconciliationStatus: "MATCHED",
    createdAt: now(),
    createdBy: actor.userId,
  });
}

export async function createBGExtension(
  input: {
    bgId: string;
    proposedExpiryDate: string;
    proposedClaimExpiryDate: string;
    reason: string;
    clientRequestReference?: string;
    additionalMarginAmount: number;
    additionalCommission: number;
    gstAmount: number;
    otherCharges: number;
  },
  actor: BGActor,
) {
  const settings = await loadBGSettings(actor.organizationId);
  assertFields(settings, "extension", { ...input });
  const { approvalRequired, extensionApprovers } = settings;
  const open = await openSteps(input.bgId);
  let raised: string[] = [];
  const created = await runTransaction(db, async (transaction) => {
    const bgRef = doc(db, BG_COLLECTIONS.guarantees, input.bgId);
    const snapshot = await transaction.get(bgRef);
    if (!snapshot.exists()) throw new Error("Bank Guarantee was not found.");
    const bg = guaranteeFrom(snapshot.data(), snapshot.id);
    assertOrganization(bg.organizationId, actor);
    assertFree(bg, open);
    const expiry = dateValue(input.proposedExpiryDate, "New expiry"),
      claim = dateValue(input.proposedClaimExpiryDate, "New claim expiry");
    if (expiry.toMillis() <= bg.currentExpiryDate.toMillis())
      throw new Error("New expiry must be later than the current expiry.");
    if (claim.toMillis() < expiry.toMillis())
      throw new Error("Claim expiry cannot be before the new expiry.");
    const extensionRef = doc(collection(db, BG_COLLECTIONS.extensions));
    const approvalId = approvalRequired
      ? approval(transaction, actor, {
          bgId: bg.id,
          recordType: "BG_EXTENSION",
          recordId: extensionRef.id,
          amount: bg.currentAmount,
          requiredRole: extensionApprovers.roles[0] || "Finance Manager",
          approvers: extensionApprovers,
          stage: "Extension approval",
        })
      : "";
    transaction.set(extensionRef, {
      organizationId: actor.organizationId,
      bgId: bg.id,
      bgNumber: bg.bankBgNumber,
      beneficiaryName: bg.beneficiaryName,
      projectName: bg.projectName,
      extensionReference: `${bg.internalReferenceNumber}/EXT/${Date.now().toString().slice(-6)}`,
      requestDate: now(),
      previousExpiryDate: bg.currentExpiryDate,
      proposedExpiryDate: expiry,
      approvedExpiryDate: null,
      previousClaimExpiryDate: bg.currentClaimExpiryDate,
      proposedClaimExpiryDate: claim,
      approvedClaimExpiryDate: null,
      reason: input.reason || "",
      clientRequestReference: input.clientRequestReference || "",
      additionalMarginAmount: roundBg(input.additionalMarginAmount),
      additionalCommission: roundBg(input.additionalCommission),
      gstAmount: roundBg(input.gstAmount),
      otherCharges: roundBg(input.otherCharges),
      beneficiaryAcknowledged: false,
      status: approvalRequired ? "PENDING_APPROVAL" : "APPROVED",
      approvalId,
      createdBy: actor.userId,
      createdByName: actor.userName,
      createdAt: now(),
    });
    transaction.update(bgRef, {
      status: "EXTENSION_PENDING",
      ...stampOf(actor),
    });
    audit(transaction, actor, {
      recordType: "BG_EXTENSION",
      recordId: extensionRef.id,
      bgId: bg.id,
      action: "BG_EXTENSION_REQUESTED",
      summary: `Extension requested for ${bg.bankBgNumber}`,
      newValue: {
        expiry: input.proposedExpiryDate,
        claimExpiry: input.proposedClaimExpiryDate,
      },
      reason: input.reason || "",
      page: bgTabHref(bg.id, "extensions"),
    });
    if (approvalRequired)
      raised = notify(transaction, actor, settings, {
        kind: "stepWaiting",
        title: "BG extension waiting for approval",
        message: `${bg.bankBgNumber} for ${bg.beneficiaryName}`,
        tell: namesNobody(extensionApprovers)
          ? toRoles("Finance Manager")
          : extensionApprovers,
        pageUrl: "/bank-guarantee/approvals",
        recordId: extensionRef.id,
      });
    return extensionRef.id;
  });
  await requestPushDelivery(raised);
  return created;
}
/** One change at a time: a second one would be worked out from dates and amounts about to move. */
function assertFree(bg: BankGuarantee, open: Record<BGStepKind, boolean>) {
  if (isClosedBg(bg)) throw new Error("This BG is closed.");
  // Asked of the steps themselves: a claim recorded meanwhile changes the status, not what is open.
  if (open.extensions)
    throw new Error("This BG already has an extension that is not completed.");
  if (open.cancellations) throw new Error("This BG is being cancelled.");
}

export async function completeBGExtension(extensionId: string, actor: BGActor) {
  const settings = await loadBGSettings(actor.organizationId);
  const stored = await getDoc(doc(db, BG_COLLECTIONS.extensions, extensionId));
  if (!stored.exists()) throw new Error("BG extension was not found.");
  const missing = await missingForStep(
    settings,
    "extensions",
    stored.data(),
    "completing the extension",
  );
  const others = await openSteps(String(stored.data().bgId), extensionId);
  return runTransaction(db, async (transaction) => {
    const { stepRef, step, bgRef, bg } = await stepAndBg(
      transaction,
      "extensions",
      extensionId,
      actor,
    );
    if (
      step.status === "PENDING_APPROVAL" ||
      BG_STEP_ENDED.includes(String(step.status))
    )
      throw new Error("Extension must be approved and not already ended.");
    if (isClosedBg(bg)) throw new Error("This BG is closed.");
    const expiry: Timestamp = step.approvedExpiryDate || step.proposedExpiryDate;
    const claim: Timestamp =
      step.approvedClaimExpiryDate || step.proposedClaimExpiryDate;
    const commission = Number(step.additionalCommission || 0);
    const gst = Number(step.gstAmount || 0);
    const other = Number(step.otherCharges || 0);
    transaction.update(bgRef, {
      currentExpiryDate: expiry,
      currentClaimExpiryDate: claim,
      claimPeriodDays: Math.round(
        (claim.toMillis() - expiry.toMillis()) / 86400000,
      ),
      requiredMarginAmount: roundBg(
        Number(bg.requiredMarginAmount || 0) +
          Number(step.additionalMarginAmount || 0),
      ),
      extensionCommission: roundBg(bg.extensionCommission + commission),
      bankCommission: roundBg(bg.bankCommission + commission),
      gstAmount: roundBg(Number(bg.gstAmount || 0) + gst),
      otherCharges: roundBg(Number(bg.otherCharges || 0) + other),
      totalCharges: roundBg(bg.totalCharges + commission + gst + other),
      status: restingStatus(
        {
          status: bg.status,
          currentExpiryDate: expiry,
          currentClaimExpiryDate: claim,
        },
        others,
      ),
      extensionDecision: "EXTENSION_COMPLETED",
      ...stampOf(actor),
    });
    transaction.update(stepRef, {
      status: "COMPLETED",
      missingDocuments: missing,
      completedBy: actor.userId,
      completedByName: actor.userName,
      completedAt: now(),
    });
    chargeEntry(transaction, actor, bg, {
      type: "EXTENSION",
      commission,
      gst,
      other,
      from: bg.currentExpiryDate,
      to: expiry,
    });
    audit(transaction, actor, {
      recordType: "BG_EXTENSION",
      recordId: extensionId,
      bgId: bg.id,
      action: "BG_EXTENSION_COMPLETED",
      summary: `${bg.bankBgNumber} extended${without(missing)}`,
      previousValue: { expiry: bg.currentExpiryDate },
      newValue: { expiry, claimExpiry: claim },
      page: `/bank-guarantee/${bg.id}`,
    });
  });
}

export async function createBGInvocation(
  input: {
    bgId: string;
    noticeNumber: string;
    noticeDate: string;
    receivedDate: string;
    claimType: "PARTIAL" | "FULL";
    claimedAmount: number;
    claimReason: string;
    legalReviewRequired: boolean;
    projectResponse?: string;
    commercialResponse?: string;
    legalOpinion?: string;
    financeResponse?: string;
    bankReference?: string;
  },
  actor: BGActor,
) {
  const settings = await loadBGSettings(actor.organizationId);
  assertFields(settings, "invocation", { ...input });
  assertWindow(settings, "Received date", input.receivedDate);
  return runTransaction(db, async (transaction) => {
    const bgRef = doc(db, BG_COLLECTIONS.guarantees, input.bgId);
    const snapshot = await transaction.get(bgRef);
    if (!snapshot.exists()) throw new Error("Bank Guarantee was not found.");
    const bg = guaranteeFrom(snapshot.data(), snapshot.id);
    assertOrganization(bg.organizationId, actor);
    if (["CLOSED", "CANCELLED", "REPLACED"].includes(bg.status))
      throw new Error("This BG is closed.");
    const received = dateValue(input.receivedDate, "Notice received date");
    if (received.toMillis() > bg.currentClaimExpiryDate.toMillis())
      throw new Error("Invocation notice is outside the BG claim period.");
    if (input.claimedAmount <= 0 || input.claimedAmount > bg.currentAmount)
      throw new Error("Claimed amount cannot exceed the current BG amount.");
    const ref = doc(collection(db, BG_COLLECTIONS.invocations));
    transaction.set(ref, {
      organizationId: actor.organizationId,
      bgId: bg.id,
      bgNumber: bg.bankBgNumber,
      beneficiaryName: bg.beneficiaryName,
      noticeNumber: input.noticeNumber,
      noticeDate: dateValue(input.noticeDate, "Notice date"),
      receivedDate: received,
      claimType: input.claimType,
      claimedAmount: roundBg(input.claimedAmount),
      claimReason: input.claimReason || "",
      claimWithinValidity: true,
      legalReviewRequired: input.legalReviewRequired,
      projectResponse: input.projectResponse || "",
      commercialResponse: input.commercialResponse || "",
      legalOpinion: input.legalOpinion || "",
      financeResponse: input.financeResponse || "",
      bankReference: input.bankReference || "",
      settlementAmount: 0,
      settlementDate: null,
      status: "NOTICE_RECEIVED",
      createdBy: actor.userId,
      createdByName: actor.userName,
      createdAt: now(),
    });
    transaction.update(bgRef, {
      invocationAmount: roundBg(bg.invocationAmount + input.claimedAmount),
      status: "INVOCATION_NOTICE_RECEIVED",
      updatedBy: actor.userId,
      updatedByName: actor.userName,
      updatedAt: now(),
    });
    audit(transaction, actor, {
      recordType: "BG_INVOCATION",
      recordId: ref.id,
      bgId: bg.id,
      action: "BG_INVOCATION_RECEIVED",
      summary: `Invocation notice received for ${bg.bankBgNumber}`,
      newValue: {
        claimedAmount: input.claimedAmount,
        noticeNumber: input.noticeNumber,
      },
      reason: input.claimReason || "",
      page: bgTabHref(bg.id, "invocations"),
    });
    return ref.id;
  });
}

/** Closes a claim. What the bank paid comes off the guarantee, and off the limit it is under. */
export async function closeBGInvocation(
  invocationId: string,
  input: { settlementAmount: number; settlementDate: string; comments?: string },
  actor: BGActor,
) {
  const settings = await loadBGSettings(actor.organizationId);
  const stored = await getDoc(
    doc(db, BG_COLLECTIONS.invocations, invocationId),
  );
  if (!stored.exists()) throw new Error("This claim was not found.");
  const missing = await missingForStep(
    settings,
    "invocations",
    stored.data(),
    "closing the claim",
  );
  const paid = roundBg(input.settlementAmount);
  if (paid < 0) throw new Error("The amount paid cannot be negative.");
  const settled = dateValue(input.settlementDate, "Settlement date");
  const others = await openSteps(String(stored.data().bgId), invocationId);
  return runTransaction(db, async (transaction) => {
    const { stepRef, step, bgRef, bg } = await stepAndBg(
      transaction,
      "invocations",
      invocationId,
      actor,
    );
    if (BG_STEP_ENDED.includes(String(step.status)))
      throw new Error("This claim is already closed.");
    if (paid > bg.currentAmount)
      throw new Error("The amount paid cannot be more than the BG amount.");
    const limitRef =
      paid > 0 && bg.bankLimitId
        ? doc(db, BG_COLLECTIONS.bankLimits, bg.bankLimitId)
        : null;
    const limitSnap = limitRef ? await transaction.get(limitRef) : null;
    const left = roundBg(bg.currentAmount - paid);
    transaction.update(stepRef, {
      status: "CLOSED",
      settlementAmount: paid,
      settlementDate: settled,
      settlementComments: input.comments || "",
      missingDocuments: missing,
      ...stampOf(actor),
    });
    transaction.update(bgRef, {
      currentAmount: left,
      baseCurrencyAmount: roundBg(left * Number(bg.exchangeRate || 1)),
      status: left <= 0 && !isClosedBg(bg) ? "INVOKED" : restingStatus(bg, others),
      ...stampOf(actor),
    });
    if (limitRef && limitSnap?.exists())
      moveLimit(transaction, actor, limitRef, limitSnap.data(), {
        used: -paid * Number(bg.limitRate || 1),
      });
    audit(transaction, actor, {
      recordType: "BG_INVOCATION",
      recordId: invocationId,
      bgId: bg.id,
      action: "BG_INVOCATION_CLOSED",
      summary: `Claim on ${bg.bankBgNumber} closed${paid ? `; ${paid} paid` : " without payment"}${without(missing)}`,
      previousValue: { currentAmount: bg.currentAmount },
      newValue: { currentAmount: left, settlementAmount: paid },
      reason: input.comments || "",
      page: `/bank-guarantee/${bg.id}`,
    });
  });
}

/** What a cancellation is really waiting for. */
const firstCancellationStatus = (step: Record<string, any>) =>
  !step.clientReleaseReceived
    ? "CLIENT_RELEASE_AWAITED"
    : !step.originalBgReturned
      ? "ORIGINAL_BG_AWAITED"
      : "BANK_CONFIRMATION_AWAITED";

export async function requestBGCancellation(
  input: {
    bgId: string;
    reason: string;
    projectCompletionConfirmed: boolean;
    clientReleaseReceived: boolean;
    originalBgReturned: boolean;
    noClaimConfirmationReceived: boolean;
    bankSubmissionDate?: string;
    bankReference?: string;
    remarks?: string;
  },
  actor: BGActor,
) {
  const invocationSnapshot = await getDocs(
    query(
      collection(db, BG_COLLECTIONS.invocations),
      where("bgId", "==", input.bgId),
    ),
  );
  if (
    invocationSnapshot.docs.some(
      (entry) => !BG_STEP_ENDED.includes(String(entry.data().status)),
    )
  )
    throw new Error(
      "BG cancellation is blocked while an invocation remains open.",
    );
  const settings = await loadBGSettings(actor.organizationId);
  assertFields(settings, "cancellation", { ...input });
  const { approvalRequired, cancellationApprovers } = settings;
  const open = await openSteps(input.bgId);
  let raised: string[] = [];
  const created = await runTransaction(db, async (transaction) => {
    const bgRef = doc(db, BG_COLLECTIONS.guarantees, input.bgId);
    const snapshot = await transaction.get(bgRef);
    if (!snapshot.exists()) throw new Error("Bank Guarantee was not found.");
    const bg = guaranteeFrom(snapshot.data(), snapshot.id);
    assertOrganization(bg.organizationId, actor);
    assertFree(bg, open);
    const cancellationRef = doc(collection(db, BG_COLLECTIONS.cancellations));
    const approvalId = approvalRequired
      ? approval(transaction, actor, {
          bgId: bg.id,
          recordType: "BG_CANCELLATION",
          recordId: cancellationRef.id,
          amount: bg.currentAmount,
          requiredRole: cancellationApprovers.roles[0] || "Finance Manager",
          approvers: cancellationApprovers,
          stage: "Cancellation approval",
        })
      : "";
    transaction.set(cancellationRef, {
      organizationId: actor.organizationId,
      bgId: bg.id,
      bgNumber: bg.bankBgNumber,
      beneficiaryName: bg.beneficiaryName,
      projectName: bg.projectName,
      requestDate: now(),
      reason: input.reason || "",
      projectCompletionConfirmed: Boolean(input.projectCompletionConfirmed),
      clientReleaseReceived: Boolean(input.clientReleaseReceived),
      originalBgReturned: Boolean(input.originalBgReturned),
      noClaimConfirmationReceived: Boolean(input.noClaimConfirmationReceived),
      bankSubmissionDate: optionalDate(input.bankSubmissionDate),
      bankReference: input.bankReference || "",
      bankConfirmationDate: null,
      cancellationEffectiveDate: null,
      // Everything the guarantee holds is given back when it closes.
      fdReleaseAmount: roundBg(bg.fdMarginAmount),
      cashMarginReleaseAmount: roundBg(bg.cashMarginAmount),
      otherCollateralReleaseAmount: roundBg(bg.otherCollateralAmount),
      status: approvalRequired
        ? "PENDING_APPROVAL"
        : firstCancellationStatus(input),
      approvalId,
      remarks: input.remarks || "",
      createdBy: actor.userId,
      createdByName: actor.userName,
      createdAt: now(),
    });
    transaction.update(bgRef, {
      status: "CANCELLATION_REQUESTED",
      ...stampOf(actor),
    });
    audit(transaction, actor, {
      recordType: "BG_CANCELLATION",
      recordId: cancellationRef.id,
      bgId: bg.id,
      action: "BG_CANCELLATION_REQUESTED",
      summary: `Cancellation requested for ${bg.bankBgNumber}`,
      reason: input.reason || "",
      page: bgTabHref(bg.id, "cancellations"),
    });
    if (approvalRequired)
      raised = notify(transaction, actor, settings, {
        kind: "stepWaiting",
        title: "BG cancellation waiting for approval",
        message: `${bg.bankBgNumber} for ${bg.beneficiaryName}`,
        tell: namesNobody(cancellationApprovers)
          ? toRoles("Finance Manager")
          : cancellationApprovers,
        pageUrl: "/bank-guarantee/approvals",
        recordId: cancellationRef.id,
      });
    return cancellationRef.id;
  });
  await requestPushDelivery(raised);
  return created;
}

export async function completeBGCancellation(
  cancellationId: string,
  input: {
    bankConfirmationDate: string;
    cancellationEffectiveDate: string;
    bankReference: string;
    comments?: string;
    authorizedOverride?: boolean;
    /** What has arrived since it was requested. Left out, what was recorded then stands. */
    clientReleaseReceived?: boolean;
    originalBgReturned?: boolean;
  },
  actor: BGActor,
) {
  const settings = await loadBGSettings(actor.organizationId);
  const cancellationSnapshot = await getDoc(
    doc(db, BG_COLLECTIONS.cancellations, cancellationId),
  );
  if (!cancellationSnapshot.exists())
    throw new Error("BG cancellation was not found.");
  const cancellation = {
    id: cancellationSnapshot.id,
    ...cancellationSnapshot.data(),
  } as BGCancellation;
  const missing = await missingForStep(
    settings,
    "cancellations",
    cancellation,
    "closing it",
  );
  const released =
      input.clientReleaseReceived ?? cancellation.clientReleaseReceived,
    returned = input.originalBgReturned ?? cancellation.originalBgReturned;
  const effectiveDate = dateValue(
    input.cancellationEffectiveDate || bgToday(),
    "Cancellation date",
  );
  const [assignmentSnapshot, cashSnapshot, invocationSnapshot] =
    await Promise.all([
      getDocs(
        query(
          collection(db, FD_COLLECTIONS.assignments),
          where("instrumentId", "==", cancellation.bgId),
        ),
      ),
      getDocs(
        query(
          collection(db, BG_COLLECTIONS.cashMargins),
          where("bgId", "==", cancellation.bgId),
        ),
      ),
      getDocs(
        query(
          collection(db, BG_COLLECTIONS.invocations),
          where("bgId", "==", cancellation.bgId),
        ),
      ),
    ]);
  const assignments = assignmentSnapshot.docs
    .map((entry) => ({ id: entry.id, ...entry.data() }) as FDAssignment)
    .filter((item) => HOLDING_FD.includes(item.status));
  const cashMargins = cashSnapshot.docs.filter(
    (entry) => entry.data().status === "BLOCKED",
  );
  const openInvocation = invocationSnapshot.docs.some(
    (entry) => !["SETTLED", "CLOSED"].includes(String(entry.data().status)),
  );
  return runTransaction(db, async (transaction) => {
    const cancelRef = doc(db, BG_COLLECTIONS.cancellations, cancellationId),
      bgRef = doc(db, BG_COLLECTIONS.guarantees, cancellation.bgId);
    const [cancelCurrent, bgSnap] = await Promise.all([
      transaction.get(cancelRef),
      transaction.get(bgRef),
    ]);
    if (!cancelCurrent.exists() || !bgSnap.exists())
      throw new Error("BG or cancellation request no longer exists.");
    const bg = guaranteeFrom(bgSnap.data(), bgSnap.id);
    assertOrganization(bg.organizationId, actor);
    const stage = String(cancelCurrent.data().status);
    if (stage === "PENDING_APPROVAL")
      throw new Error("The cancellation must be approved first.");
    if (BG_STEP_ENDED.includes(stage))
      throw new Error("This cancellation has already ended.");
    if (isClosedBg(bg)) throw new Error("This BG is already closed.");
    const limitRef = bg.bankLimitId
      ? doc(db, BG_COLLECTIONS.bankLimits, bg.bankLimitId)
      : null;
    const limitSnap = limitRef ? await transaction.get(limitRef) : null;
    const deposits = await depositsOf(transaction, assignments);
    if (openInvocation)
      throw new Error(
        "Cancellation is blocked while an invocation remains open.",
      );
    const awaited = [
      settings.requireBeneficiaryRelease && !released
        ? "the beneficiary's release"
        : "",
      settings.requireOriginalReturn && !returned ? "the original BG" : "",
    ].filter(Boolean);
    const exception =
      Boolean(input.authorizedOverride) && settings.allowReleaseException;
    if (awaited.length && !exception)
      throw new Error(`Still awaited: ${awaited.join(" and ")}.`);
    if (
      settings.requireBankCancellationConfirmation &&
      (!input.bankReference.trim() || !input.bankConfirmationDate)
    )
      throw new Error("Bank cancellation confirmation is mandatory.");
    releaseFds(transaction, actor, assignments, deposits, {
      date: effectiveDate,
      reference: input.bankReference,
    });
    cashMargins.forEach((entry) =>
      transaction.update(entry.ref, {
        status: "RELEASED",
        releaseDate: effectiveDate,
        releaseReference: input.bankReference,
        releasedBy: actor.userId,
        releasedByName: actor.userName,
        updatedAt: now(),
      }),
    );
    if (limitRef && limitSnap?.exists())
      moveLimit(transaction, actor, limitRef, limitSnap.data(), {
        used: -bg.currentAmount * Number(bg.limitRate || 1),
      });
    transaction.update(bgRef, {
      status: "CLOSED",
      bankCancellationConfirmed: Boolean(input.bankConfirmationDate),
      closureDate: effectiveDate,
      originalReturned: returned,
      marginReleasedAmount: roundBg(
        bg.fdMarginAmount + bg.cashMarginAmount + bg.otherCollateralAmount,
      ),
      updatedBy: actor.userId,
      updatedByName: actor.userName,
      updatedAt: now(),
    });
    transaction.update(cancelRef, {
      status: "COMPLETED",
      bankConfirmationDate: optionalDate(input.bankConfirmationDate),
      cancellationEffectiveDate: effectiveDate,
      bankReference: input.bankReference,
      clientReleaseReceived: released,
      originalBgReturned: returned,
      closedAsException: awaited.length > 0,
      missingDocuments: missing,
      completedBy: actor.userId,
      completedByName: actor.userName,
      completedAt: now(),
      comments: input.comments || "",
    });
    audit(transaction, actor, {
      recordType: "BG_CANCELLATION",
      recordId: cancellationId,
      bgId: bg.id,
      action: "BG_CLOSED",
      summary: `${bg.bankBgNumber} cancelled, limit and collateral released${without(missing)}`,
      previousValue: { status: bg.status },
      newValue: { status: "CLOSED", fdAssignmentsReleased: assignments.length },
      reason: input.comments || cancellation.reason,
      page: `/bank-guarantee/${bg.id}`,
    });
  });
}

/** Carries a completed amendment into its guarantee, once: the amount and limit, a date, or a name. */
export async function applyBGAmendment(amendmentId: string, actor: BGActor) {
  return runTransaction(db, async (transaction) => {
    const ref = doc(db, BG_COLLECTIONS.amendments, amendmentId);
    const snapshot = await transaction.get(ref);
    if (!snapshot.exists()) throw new Error("This amendment was not found.");
    const amendment = snapshot.data();
    // One completed before the BG followed its amendments has no such mark, and is left alone.
    if (!amendment.applyPending || amendment.status !== "COMPLETED")
      return false;
    const change = bgAmendmentChange(
      String(amendment.amendmentType),
      String(amendment.proposedValue ?? ""),
    );
    if ("problem" in change) throw new Error(change.problem);
    const bgRef = doc(db, BG_COLLECTIONS.guarantees, String(amendment.bgId));
    const bgSnap = await transaction.get(bgRef);
    if (!bgSnap.exists()) throw new Error("Bank Guarantee was not found.");
    const bg = guaranteeFrom(bgSnap.data(), bgSnap.id);
    assertOrganization(bg.organizationId, actor);
    if (isClosedBg(bg)) throw new Error("This BG is closed.");
    const limitRef =
      change.kind === "amount" && bg.bankLimitId
        ? doc(db, BG_COLLECTIONS.bankLimits, bg.bankLimitId)
        : null;
    const limitSnap = limitRef ? await transaction.get(limitRef) : null;
    const update: Record<string, unknown> = {};
    if (change.kind === "amount") {
      update.currentAmount = change.amount;
      update.baseCurrencyAmount = bgBaseAmount({
        currentAmount: change.amount,
        exchangeRate: bg.exchangeRate,
      });
      update.requiredMarginAmount = calculateBgMargin(
        change.amount,
        bg.marginPercentage,
      );
    } else if (change.kind === "expiry" || change.kind === "claim") {
      const date = dateValue(change.date, "New date");
      const expiry = change.kind === "expiry" ? date : bg.currentExpiryDate;
      // A later expiry takes the claim period along with it.
      const claim =
        change.kind === "claim"
          ? date
          : Timestamp.fromMillis(
              Math.max(
                bg.currentClaimExpiryDate.toMillis(),
                date.toMillis() + Number(bg.claimPeriodDays || 0) * 86400000,
              ),
            );
      if (claim.toMillis() < expiry.toMillis())
        throw new Error("Claim expiry cannot be before the BG expiry.");
      update.currentExpiryDate = expiry;
      update.currentClaimExpiryDate = claim;
      update.claimPeriodDays = Math.round(
        (claim.toMillis() - expiry.toMillis()) / 86400000,
      );
    } else if (change.kind === "text") {
      update[change.field] = change.text;
    }
    const commission = roundBg(Number(amendment.commission || 0));
    if (commission > 0) {
      update.amendmentCommission = roundBg(
        Number(bg.amendmentCommission || 0) + commission,
      );
      update.bankCommission = roundBg(bg.bankCommission + commission);
      update.totalCharges = roundBg(bg.totalCharges + commission);
    }
    transaction.update(bgRef, { ...update, ...stampOf(actor) });
    if (change.kind === "amount" && limitRef && limitSnap?.exists())
      moveLimit(transaction, actor, limitRef, limitSnap.data(), {
        used: (change.amount - bg.currentAmount) * Number(bg.limitRate || 1),
      });
    chargeEntry(transaction, actor, bg, {
      type: "AMENDMENT",
      commission,
      gst: 0,
      other: 0,
      from: now(),
      to: bg.currentExpiryDate,
    });
    transaction.update(ref, {
      applyPending: false,
      appliedAt: now(),
      appliedBy: actor.userId,
      appliedByName: actor.userName,
    });
    audit(transaction, actor, {
      recordType: "BG_AMENDMENT",
      recordId: amendmentId,
      bgId: bg.id,
      action: "BG_AMENDED",
      summary: `${bg.bankBgNumber} amended: ${amendment.amendmentType}`,
      previousValue: Object.fromEntries(
        Object.keys(update).map((key) => [
          key,
          (bg as unknown as Record<string, unknown>)[key] ?? null,
        ]),
      ),
      newValue: update,
      reason: String(amendment.reason || ""),
      page: `/bank-guarantee/${bg.id}`,
    });
    return true;
  });
}

export const calculateBGCommission = (
  amount: number,
  rate: number,
  from: string,
  to: string,
  basis: string,
  minimum = 0,
) =>
  calculateCommission(
    amount,
    rate,
    new Date(`${from}T12:00:00`),
    new Date(`${to}T12:00:00`),
    basis,
    minimum,
  );
