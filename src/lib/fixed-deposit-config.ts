/**
 * What the Fixed Deposit module can be set to do, and the rules those settings make: what needs
 * approval and whose, what an assignment is checked for, what may be changed, who is reminded.
 *
 * Pure: no database, no React. `normaliseFDSettings` is the one way stored settings are read, so an
 * older document (an approval matrix by amount, single switches) keeps meaning what it meant. People,
 * stages and their rules are the ones Bank Guarantee uses.
 */

import {
  dayList,
  nobody,
  type BGApprovalStage,
  type BGPeople,
  type BGPlanStage,
} from "@/lib/bank-guarantee-config";
import {
  CLOSED_FD_STATUSES,
  FD_PURPOSES,
  FD_TYPES,
  SOURCE_OF_FUNDS,
  daysBetween,
  fdFigures,
  formatFdCurrency,
  sameBank,
  toDateInput,
  type FixedDeposit,
} from "@/lib/fixed-deposit";
import type {
  FDColumnSettings,
  FDFieldOverrides,
} from "@/lib/fixed-deposit-fields";

/* ── what is asked for ──────────────────────────────────────────────────────────────────────── */

/** Everything that can wait for approval, each with its own switch. */
export const FD_STEPS = [
  ["FD", "A new fixed deposit", "Until then it is not active, and nothing can be assigned from it."],
  ["ASSIGNMENT", "An assignment to a BG or LC", "The amount is reserved on the FD until then."],
  ["RELEASE", "A release from a BG or LC", "The amount stays assigned until then."],
  ["RENEWAL", "A renewal", "Before it goes to the bank."],
  ["CLOSURE", "A closure", "Before it goes to the bank."],
  ["REPLACEMENT", "Replacing one FD by another", "Before the bank is asked."],
] as const;
export type FDStep = (typeof FD_STEPS)[number][0];
export const FD_STEP_NAMES: Record<FDStep, string> = {
  FD: "New FD",
  ASSIGNMENT: "Assignment",
  RELEASE: "Release",
  RENEWAL: "Renewal",
  CLOSURE: "Closure",
  REPLACEMENT: "Replacement",
};
/** The right that goes with each, beside the right on Pending Approvals. */
export const FD_STEP_RESOURCE: Record<FDStep, string> = {
  FD: "Approvals",
  ASSIGNMENT: "Assignments",
  RELEASE: "Releases",
  RENEWAL: "Renewals",
  CLOSURE: "Closures",
  REPLACEMENT: "Replacements",
};

export type FDCheckLevel = "off" | "warn" | "stop";
export const FD_CHECKS = [
  [
    "otherBank",
    "An FD of another bank",
    "Compared by the bank's name, so two accounts at one bank are the same bank.",
  ],
  [
    "maturesEarly",
    "An FD that matures before the BG or LC ends",
    "Counted with the days set below.",
  ],
  [
    "marginDiffers",
    "A total other than the margin needed",
    "What is already assigned to the same BG or LC counts towards it. Not checked when no amount is entered.",
  ],
] as const;
export type FDCheckKey = (typeof FD_CHECKS)[number][0];

export const FD_DOCUMENT_STEPS = [
  ["activate", "To submit a new FD"],
  ["renewal", "To complete a renewal"],
  ["closure", "To complete a closure"],
] as const;
export type FDDocumentStep = (typeof FD_DOCUMENT_STEPS)[number][0];

export const FD_NOTICES = [
  ["waiting", "A request reaches a stage", "The people of the stage"],
  ["decided", "A request is approved, sent back or refused", "The person who asked"],
] as const;
export type FDNoticeKey = (typeof FD_NOTICES)[number][0];

export interface FDDataControl {
  dateWindow: {
    enabled: boolean;
    backDays: number;
    aheadDays: number;
    /** Whether the deposit date of a new FD is held to it. Older FDs are often entered late. */
    applyToNew: boolean;
  };
  /** Correcting an active FD in what is not money, dates or bank. */
  allowEditActive: boolean;
  /** Correcting everything on an approved FD that nothing has been done to. */
  allowEditAmounts: boolean;
  allowDeleteActive: boolean;
  /** Only this many days after it was added. 0: any time. */
  changeWithinDays: number;
  registerShows: "live" | "all";
  registerOrder: "maturity" | "newest" | "amount";
  /** FDs of this amount and more are marked in the register. 0: none. */
  highValueAmount: number;
  notices: Record<FDNoticeKey, boolean>;
}

export interface FDReminderSettings {
  enabled: boolean;
  /** Days before maturity, the furthest first. */
  days: number[];
  tell: BGPeople;
  /** This many days before maturity and nearer, these are told instead. */
  urgentDays: number;
  tellUrgent: BGPeople;
  /** Told again every day while a matured FD is neither renewed nor closed. */
  overdueDaily: boolean;
  /** Something waiting for approval or at the bank this long. 0: never. */
  waitingDays: number;
  tellWaiting: BGPeople;
}

export interface FDSettings {
  organizationId: string;
  referencePrefix: string;
  defaultCurrency: string;
  defaultEligibleMarginPercentage: number;
  /** What an assignment starts with when the BG or LC does not say. */
  defaultMarginPercentage: number;
  tdsPercentage: number;
  reservationExpiryDays: number;
  // Approval
  /** Off: everything goes ahead without an approver. */
  approvalRequired: boolean;
  approvalFor: Record<FDStep, boolean>;
  allowSelfApproval: boolean;
  approvalStages: BGApprovalStage[];
  // Checks on an assignment and a release
  checks: Record<FDCheckKey, FDCheckLevel>;
  minimumMaturityBufferDays: number;
  /** A check that stops may be passed with a reason. */
  allowExceptions: boolean;
  requireReleaseReference: boolean;
  allowReleaseOverride: boolean;
  documents: Record<FDDocumentStep, string[]>;
  // Lists
  fdTypes: string[];
  purposes: string[];
  sourcesOfFunds: string[];
  currencies: string[];
  holderTypes: string[];
  documentTypes: string[];
  reminders: FDReminderSettings;
  data: FDDataControl;
  fields: FDFieldOverrides;
  columns: FDColumnSettings;
}

const toRoles = (...roles: string[]): BGPeople => ({ userIds: [], roles });
const everyStep = (value: boolean) =>
  Object.fromEntries(FD_STEPS.map(([step]) => [step, value])) as Record<
    FDStep,
    boolean
  >;
const stage = (
  id: string,
  role: string,
  above: number,
  upto: number | null,
  exceptions = false,
): BGApprovalStage => ({
  id,
  name: `${role} approval`,
  approvers: nobody(),
  aboveAmount: above,
  uptoAmount: upto,
  alsoForExceptions: exceptions,
  routeRole: role,
});

/** The approval matrix the module was shipped with, before stages could be set. */
const FIRST_RULES = [
  { minimumAmount: 0, maximumAmount: 1_000_000, approverRole: "Finance Manager" },
  { minimumAmount: 1_000_000.01, maximumAmount: 5_000_000, approverRole: "Director Finance" },
  { minimumAmount: 5_000_000.01, maximumAmount: null, approverRole: "Managing Director" },
];

export const DEFAULT_FD_SETTINGS: FDSettings = {
  organizationId: "default",
  referencePrefix: "FD",
  defaultCurrency: "INR",
  defaultEligibleMarginPercentage: 100,
  defaultMarginPercentage: 100,
  tdsPercentage: 10,
  reservationExpiryDays: 15,
  approvalRequired: true,
  approvalFor: everyStep(true),
  allowSelfApproval: false,
  approvalStages: [
    stage("finance-manager", "Finance Manager", 0, 1_000_000),
    stage("director-finance", "Director Finance", 1_000_000, 5_000_000),
    stage("managing-director", "Managing Director", 5_000_000, null),
  ],
  checks: { otherBank: "stop", maturesEarly: "stop", marginDiffers: "stop" },
  minimumMaturityBufferDays: 0,
  allowExceptions: true,
  requireReleaseReference: true,
  allowReleaseOverride: true,
  documents: { activate: ["FD_RECEIPT"], renewal: [], closure: [] },
  fdTypes: FD_TYPES.map(([value]) => value),
  purposes: FD_PURPOSES.map(([value]) => value),
  sourcesOfFunds: [...SOURCE_OF_FUNDS],
  currencies: ["INR", "USD", "EUR", "GBP", "AED"],
  holderTypes: ["Organization", "Individual", "Joint", "Project"],
  documentTypes: [
    "FD_RECEIPT",
    "BANK_DEBIT_ADVICE",
    "APPROVAL_NOTE",
    "LIEN_CONFIRMATION",
    "RENEWAL_ADVICE",
    "CLOSURE_ADVICE",
    "INTEREST_CERTIFICATE",
    "TDS_CERTIFICATE",
    "OTHER",
  ],
  reminders: {
    enabled: true,
    days: [90, 60, 30, 15, 7, 0],
    tell: toRoles("Finance Executive", "Finance Manager"),
    urgentDays: 7,
    tellUrgent: toRoles("Director Finance", "Finance Manager"),
    overdueDaily: true,
    waitingDays: 3,
    tellWaiting: nobody(),
  },
  data: {
    dateWindow: { enabled: false, backDays: 30, aheadDays: 0, applyToNew: false },
    allowEditActive: true,
    allowEditAmounts: false,
    allowDeleteActive: true,
    changeWithinDays: 0,
    registerShows: "all",
    registerOrder: "maturity",
    highValueAmount: 0,
    notices: { waiting: true, decided: true },
  },
  fields: {},
  columns: {},
};

/* ── reading what is stored ─────────────────────────────────────────────────────────────────── */

type Stored = Record<string, unknown>;
const map = (value: unknown): Stored =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Stored)
    : {};
const words = (value: unknown, standard: string[], canBeEmpty = false) => {
  if (!Array.isArray(value)) return standard;
  const list = [
    ...new Set(value.map((entry) => String(entry ?? "").trim())),
  ].filter(Boolean);
  return list.length || canBeEmpty ? list : standard;
};
const number = (value: unknown, standard: number) => {
  const parsed = Number(value);
  return value === null || value === "" || !Number.isFinite(parsed)
    ? standard
    : Math.max(0, parsed);
};
const whole = (value: unknown, standard: number) =>
  Math.round(number(value, standard));
const flag = (value: unknown, standard: boolean) =>
  typeof value === "boolean" ? value : standard;
const one = <T extends string>(
  value: unknown,
  allowed: readonly T[],
  standard: T,
) => (allowed.includes(value as T) ? (value as T) : standard);
const people = (value: unknown, standard: BGPeople): BGPeople =>
  value === undefined
    ? standard
    : {
        userIds: words(map(value).userIds, [], true),
        roles: words(map(value).roles, [], true),
      };

function readStages(stored: Stored): BGApprovalStage[] {
  if (Array.isArray(stored.approvalStages))
    return stored.approvalStages.map(map).map((entry, index) => {
      const upto = Number(entry.uptoAmount);
      return {
        id: String(entry.id || `stage-${index + 1}`),
        name: String(entry.name || "").trim() || `Stage ${index + 1}`,
        approvers: people(entry.approvers, nobody()),
        aboveAmount: number(entry.aboveAmount, 0),
        uptoAmount: entry.uptoAmount !== null && upto > 0 ? upto : null,
        alsoForExceptions: entry.alsoForExceptions === true,
        ...(entry.routeRole ? { routeRole: String(entry.routeRole) } : {}),
      };
    });
  if (!Array.isArray(stored.approvalRules) || !stored.approvalRules.length)
    return DEFAULT_FD_SETTINGS.approvalStages;
  const rules = stored.approvalRules.map(map);
  // The old page saved the whole matrix with any other change, so the one it shipped with is nobody's
  // choice: it asked for roles the company may not have, and nobody could approve.
  const untouched =
    rules.length === FIRST_RULES.length &&
    FIRST_RULES.every(
      (rule, index) =>
        rules[index].approverRole === rule.approverRole &&
        Number(rules[index].minimumAmount) === rule.minimumAmount &&
        (rules[index].maximumAmount ?? null) === rule.maximumAmount,
    );
  if (untouched) return DEFAULT_FD_SETTINGS.approvalStages;
  return rules.map((rule, index) => {
    const role = String(rule.approverRole || "").trim();
    const from = number(rule.minimumAmount, 0);
    const upto = Number(rule.maximumAmount);
    return {
      ...stage(
        String(rule.id || `stage-${index + 1}`),
        role || `Stage ${index + 1}`,
        // "From 10,00,000.01" is "above 10,00,000".
        from > 0 ? Math.max(0, Math.round((from - 0.01) * 100) / 100) : 0,
        rule.maximumAmount !== null && upto > 0 ? upto : null,
      ),
      approvers: {
        userIds: rule.approverUserId ? [String(rule.approverUserId)] : [],
        roles: role ? [role] : [],
      },
    };
  });
}

/** The days the old page started with. The daily job never read them. */
const FIRST_ALERT_DAYS = "7,30,60,90";
function readReminders(stored: Stored): FDReminderSettings {
  const base = DEFAULT_FD_SETTINGS.reminders;
  const own = map(stored.reminders);
  const older = Array.isArray(stored.maturityAlertDays)
    ? [...stored.maturityAlertDays].map(Number).sort((a, b) => a - b).join(",")
    : FIRST_ALERT_DAYS;
  return {
    enabled: flag(own.enabled, base.enabled),
    days: dayList(
      own.days,
      older === FIRST_ALERT_DAYS
        ? base.days
        : dayList(stored.maturityAlertDays, base.days),
    ),
    tell: people(own.tell, base.tell),
    urgentDays: whole(own.urgentDays, base.urgentDays),
    tellUrgent: people(own.tellUrgent, base.tellUrgent),
    overdueDaily: flag(own.overdueDaily, base.overdueDaily),
    waitingDays: whole(own.waitingDays, base.waitingDays),
    tellWaiting: people(own.tellWaiting, base.tellWaiting),
  };
}

function readData(stored: Stored): FDDataControl {
  const base = DEFAULT_FD_SETTINGS.data;
  const window = map(stored.dateWindow);
  const notices = map(stored.notices);
  return {
    dateWindow: {
      enabled: flag(window.enabled, base.dateWindow.enabled),
      backDays: whole(window.backDays, base.dateWindow.backDays),
      aheadDays: whole(window.aheadDays, base.dateWindow.aheadDays),
      applyToNew: flag(window.applyToNew, base.dateWindow.applyToNew),
    },
    allowEditActive: flag(stored.allowEditActive, base.allowEditActive),
    allowEditAmounts: flag(stored.allowEditAmounts, base.allowEditAmounts),
    allowDeleteActive: flag(stored.allowDeleteActive, base.allowDeleteActive),
    changeWithinDays: whole(stored.changeWithinDays, base.changeWithinDays),
    registerShows: one(stored.registerShows, ["live", "all"], base.registerShows),
    registerOrder: one(
      stored.registerOrder,
      ["maturity", "newest", "amount"],
      base.registerOrder,
    ),
    highValueAmount: number(stored.highValueAmount, base.highValueAmount),
    notices: {
      waiting: flag(notices.waiting, base.notices.waiting),
      decided: flag(notices.decided, base.notices.decided),
    },
  };
}

/** Stored settings, whatever their age, with everything missing or unreadable at its standard. */
export function normaliseFDSettings(
  data: unknown,
  organizationId = "default",
): FDSettings {
  const stored = map(data);
  const base = DEFAULT_FD_SETTINGS;
  const steps = map(stored.approvalFor);
  const checks = map(stored.checks);
  const documents = map(stored.documents);
  const level = (key: FDCheckKey, standard: FDCheckLevel) =>
    one(checks[key], ["off", "warn", "stop"], standard);
  const code = (value: unknown, standard: string) =>
    String(value ?? standard).trim().toUpperCase() || standard;
  return {
    organizationId,
    referencePrefix: code(stored.referencePrefix, base.referencePrefix),
    defaultCurrency: code(stored.defaultCurrency, base.defaultCurrency),
    defaultEligibleMarginPercentage: Math.min(
      100,
      number(
        stored.defaultEligibleMarginPercentage,
        base.defaultEligibleMarginPercentage,
      ),
    ),
    defaultMarginPercentage: Math.min(
      100,
      number(stored.defaultMarginPercentage, base.defaultMarginPercentage),
    ),
    tdsPercentage: Math.min(
      100,
      number(stored.tdsPercentage, base.tdsPercentage),
    ),
    reservationExpiryDays: Math.max(
      1,
      whole(stored.reservationExpiryDays, base.reservationExpiryDays),
    ),
    approvalRequired: flag(stored.approvalRequired, base.approvalRequired),
    approvalFor: Object.fromEntries(
      FD_STEPS.map(([step]) => [
        step,
        flag(
          steps[step],
          // The one switch there was, for assignments alone.
          step === "ASSIGNMENT"
            ? flag(stored.requireAssignmentApproval, true)
            : true,
        ),
      ]),
    ) as Record<FDStep, boolean>,
    allowSelfApproval: flag(stored.allowSelfApproval, base.allowSelfApproval),
    approvalStages: readStages(stored),
    checks: {
      otherBank: level(
        "otherBank",
        stored.allowCrossBankAssignment === true ? "off" : "stop",
      ),
      maturesEarly: level("maturesEarly", "stop"),
      marginDiffers: level("marginDiffers", "stop"),
    },
    minimumMaturityBufferDays: whole(
      stored.minimumMaturityBufferDays,
      base.minimumMaturityBufferDays,
    ),
    allowExceptions: flag(stored.allowExceptions, base.allowExceptions),
    requireReleaseReference: flag(
      stored.requireReleaseReference,
      base.requireReleaseReference,
    ),
    allowReleaseOverride: flag(
      stored.allowReleaseOverride,
      base.allowReleaseOverride,
    ),
    documents: {
      // The other switches of the old page were never asked for by anything.
      activate: words(
        documents.activate,
        stored.requireFdReceipt === false ? [] : base.documents.activate,
        true,
      ),
      renewal: words(documents.renewal, [], true),
      closure: words(documents.closure, [], true),
    },
    fdTypes: words(stored.fdTypes, base.fdTypes),
    purposes: words(stored.purposes, base.purposes),
    sourcesOfFunds: words(stored.sourcesOfFunds, base.sourcesOfFunds),
    currencies: words(stored.currencies, base.currencies),
    holderTypes: words(stored.holderTypes, base.holderTypes),
    documentTypes: words(stored.documentTypes, base.documentTypes),
    reminders: readReminders(stored),
    data: readData(map(stored.data)),
    fields: map(stored.fields) as FDFieldOverrides,
    columns: map(stored.columns) as FDColumnSettings,
  };
}

/* ── approval ───────────────────────────────────────────────────────────────────────────────── */

export const needsApproval = (settings: FDSettings, step: FDStep) =>
  settings.approvalRequired && settings.approvalFor[step];

/**
 * The stages a request goes through, in order, by its amount. An exception (a check passed over, a
 * premature closure, a release without the bank's word) also goes to the stages that ask for those.
 */
export function fdApprovalPlan(
  settings: FDSettings,
  amount: number,
  exception = false,
): BGPlanStage[] {
  const plan = settings.approvalStages
    .filter(
      (entry) =>
        (entry.alsoForExceptions && exception) ||
        (amount > entry.aboveAmount &&
          (entry.uptoAmount === null || amount <= entry.uptoAmount)),
    )
    .map(({ id, name, approvers, routeRole }) => ({
      id,
      name,
      approvers,
      ...(routeRole ? { routeRole } : {}),
    }));
  // No stage covers this amount: somebody still has to say yes.
  return plan.length
    ? plan
    : [{ id: "approval", name: "Approval", approvers: nobody() }];
}

/* ── assigning ──────────────────────────────────────────────────────────────────────────────── */

export interface FDFinding {
  check: FDCheckKey;
  level: "warn" | "stop";
  text: string;
}
/** What the checks say about assigning these deposits to this BG or LC. */
export function assignmentFindings(
  settings: FDSettings,
  target: {
    instrumentType: string;
    bankId?: string;
    bankName?: string;
    /** The day the BG or LC ends: "2027-05-31". */
    until: string;
    /** The margin it needs, and what other deposits already give it. */
    required: number;
    alreadyHeld?: number;
  },
  items: ReadonlyArray<{ fd: FixedDeposit; amount: number }>,
): FDFinding[] {
  const found: FDFinding[] = [];
  const add = (check: FDCheckKey, text: string) => {
    const level = settings.checks[check];
    if (level !== "off") found.push({ check, level, text });
  };
  const buffer = settings.minimumMaturityBufferDays;
  for (const { fd } of items) {
    if ((target.bankId || target.bankName) && !sameBank(fd, target))
      add("otherBank", `${fd.fdNumber} is with another bank, ${fd.bankName}.`);
    const matures = toDateInput(fd.maturityDate);
    if (target.until && matures && daysBetween(target.until, matures) < buffer)
      add(
        "maturesEarly",
        buffer
          ? `${fd.fdNumber} does not run ${buffer} days past the ${target.instrumentType}'s end.`
          : `${fd.fdNumber} matures before the ${target.instrumentType} ends.`,
      );
  }
  const held = Number(target.alreadyHeld || 0);
  const total =
    held + items.reduce((sum, item) => sum + Number(item.amount || 0), 0);
  if (target.required > 0 && Math.abs(total - target.required) > 0.01)
    add(
      "marginDiffers",
      `${formatFdCurrency(total)} ${held ? "in all " : ""}is ${total < target.required ? "less" : "more"} than the ${formatFdCurrency(target.required)} margin needed.`,
    );
  return found;
}

/* ── what may be changed ────────────────────────────────────────────────────────────────────── */

/** What is not money, dates or bank, and may be put right on an active FD. */
export const FD_DETAIL_FIELDS = [
  "holderType",
  "jointHolderName",
  "nomineeName",
  "pan",
  "beneficialOwner",
  "projectId",
  "purpose",
  "sourceOfFunds",
  "autoRenewal",
  "prematureClosurePenalty",
  "lienMarked",
  "lienHolder",
  "lienDate",
  "lienAmount",
  "lienPurpose",
  "bankConfirmationReference",
  "remarks",
] as const;

export interface FDChangeRule {
  /** Everything, only its particulars, or nothing. */
  edit: "all" | "details" | null;
  remove: boolean;
  /** Why something is held back, when it is. */
  why: string;
}
export function fdChangeRule(
  data: FDDataControl,
  fd: FixedDeposit,
  /** An assignment, release, renewal, closure or interest has been recorded on it. */
  hasHistory: boolean,
  today: string,
): FDChangeRule {
  const none = (why: string): FDChangeRule => ({ edit: null, remove: false, why });
  if (fd.approvalStatus === "PENDING")
    return {
      edit: "all",
      remove: false,
      why: "It is waiting for approval. Saving a change takes it back to a draft, and it is sent for approval again.",
    };
  if (fd.approvalStatus !== "APPROVED")
    return { edit: "all", remove: true, why: "" };
  const status = fdFigures(fd).status;
  if (CLOSED_FD_STATUSES.includes(status)) return none("This FD is closed.");
  if (["RENEWAL_PENDING", "CLOSURE_PENDING"].includes(status))
    return none(
      "It is being renewed or closed. Withdraw that first to change it.",
    );
  const added = toDateInput(fd.createdAt);
  if (
    data.changeWithinDays > 0 &&
    added &&
    daysBetween(added, today) > data.changeWithinDays
  )
    return none(
      `It can be changed only within ${data.changeWithinDays} days of being added.`,
    );
  const used = hasHistory || fdFigures(fd).used > 0;
  const freely =
    !used && (fd.approvalNeeded === false || data.allowEditAmounts);
  return {
    edit: freely ? "all" : data.allowEditActive ? "details" : null,
    remove: !used && data.allowDeleteActive,
    why: freely
      ? ""
      : !data.allowEditActive
        ? "Changing an active FD is turned off in Data Control."
        : used
          ? "Something has been recorded on it, so its amount, dates and bank stay as they are."
          : "Its amount, dates and bank were approved, so they stay as they are. FD Settings › Data Control can allow changing them.",
  };
}
