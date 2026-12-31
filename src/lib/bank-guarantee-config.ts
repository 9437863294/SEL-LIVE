/**
 * What the Bank Guarantee module can be set to do, and the rules those settings make: who approves
 * what, which checks stop somebody, which documents a step needs, who is reminded and when.
 *
 * Pure: no database, no React. `normaliseBGSettings` is the one way stored settings are read, so an
 * older document (amount thresholds, escalation rules by name) keeps meaning what it meant.
 */

import type {
  BGColumnSettings,
  BGFieldOverrides,
} from "@/lib/bank-guarantee-fields";

/** People named one by one, or by the role they hold. Nobody named means anyone with the right. */
export interface BGPeople {
  userIds: string[];
  roles: string[];
}

export interface BGApprovalStage {
  id: string;
  name: string;
  approvers: BGPeople;
  /** The stage applies to requests above this amount… */
  aboveAmount: number;
  /** …and up to this one. Null: no upper end. */
  uptoAmount: number | null;
  /** Also asked, whatever the amount, when the BG is in a foreign currency or has no margin. */
  alsoForExceptions: boolean;
  /** Told, and shown the work, while the stage names nobody. */
  routeRole?: string;
}

/** The part of a stage a request carries with it, so later changes to the settings leave it alone. */
export type BGPlanStage = Pick<
  BGApprovalStage,
  "id" | "name" | "approvers" | "routeRole"
>;

export const BG_WAITING = {
  APPROVAL: "A request waiting for approval",
  EXTENSION: "An extension not completed",
  CANCELLATION: "A cancellation not completed",
} as const;
export type BGWaiting = keyof typeof BG_WAITING;

export interface BGEscalation {
  waiting: BGWaiting;
  afterDays: number;
  tell: BGPeople;
}

export interface BGReminderSettings {
  enabled: boolean;
  tell: BGPeople;
  escalations: BGEscalation[];
}

export const BG_CHECKS = [
  [
    "requireMarginBeforeIssuance",
    "Full margin before a BG is issued",
    "The FD, cash and other margin must cover the required margin.",
  ],
  [
    "enforceBankLimit",
    "Stay within the bank limit",
    "A request or an issue that goes over the limit is refused. A BG added directly is only warned about, because the bank has already issued it.",
  ],
  [
    "enforceContractBalance",
    "Stay within the contract's BG requirement",
    "A request cannot ask for more than the contract value and BG % still need.",
  ],
  [
    "allowManualDateOverride",
    "Claim expiry may differ from the claim period",
    "Off: the claim expiry must be the expiry date plus the claim period.",
  ],
  [
    "allowCrossBankFdWithApproval",
    "An FD of another bank may be used as margin",
    "Off: only FDs of the bank that issues the BG are offered.",
  ],
  [
    "requireBeneficiaryRelease",
    "Beneficiary's release before closing",
    "A cancellation is completed only once the release is received.",
  ],
  [
    "requireOriginalReturn",
    "Original BG returned before closing",
    "A cancellation is completed only once the original is back.",
  ],
  [
    "requireBankCancellationConfirmation",
    "Bank's confirmation before closing",
    "The bank's reference and confirmation date must be entered.",
  ],
  [
    "allowReleaseException",
    "A cancellation may be completed as an exception",
    "Lets a person who completes cancellations go past the two checks on the release and the original. It is recorded.",
  ],
] as const;
export type BGCheckKey = (typeof BG_CHECKS)[number][0];

export const BG_DOCUMENT_STEPS = [
  ["mandatoryRequestDocuments", "To submit a request", "request"],
  ["mandatoryIssuanceDocuments", "To issue a BG", "request"],
  ["mandatoryExtensionDocuments", "To complete an extension", "bg"],
  ["mandatoryInvocationDocuments", "To close a claim", "bg"],
  ["mandatoryCancellationDocuments", "To complete a cancellation", "bg"],
  ["mandatoryClosureDocuments", "Also needed when the BG closes", "bg"],
] as const;
export type BGDocumentStep = (typeof BG_DOCUMENT_STEPS)[number][0];
export const normalizeBGDocumentType = (value: string) =>
  value.trim().toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
/** Notes of an approval: nobody has one for a step that went ahead without an approver. */
const APPROVAL_NOTES = ["approved bg request", "extension approval note"];
/** What ends each of a guarantee's own steps, and so which lists are asked for then. */
const STEP_LISTS = {
  extensions: ["mandatoryExtensionDocuments"],
  invocations: ["mandatoryInvocationDocuments"],
  cancellations: ["mandatoryCancellationDocuments", "mandatoryClosureDocuments"],
} as const satisfies Record<string, readonly BGDocumentStep[]>;

export const BG_PURPOSES = [
  "EARNEST_MONEY_DEPOSIT",
  "BID_SECURITY",
  "PERFORMANCE_BANK_GUARANTEE",
  "CONTRACT_PERFORMANCE_GUARANTEE",
  "ADVANCE_BANK_GUARANTEE",
  "RETENTION_BANK_GUARANTEE",
  "SECURITY_DEPOSIT_GUARANTEE",
  "PAYMENT_GUARANTEE",
  "SUPPLY_GUARANTEE",
  "ERECTION_GUARANTEE",
  "MOBILISATION_ADVANCE_GUARANTEE",
  "WARRANTY_GUARANTEE",
  "CUSTOMS_GUARANTEE",
  "STATUTORY_GUARANTEE",
  "OTHER",
] as const;

/** The notices the module sends as something happens, each switched in Data Control. */
export const BG_NOTICES = [
  ["waiting", "A request reaches a stage", "The people of the stage"],
  ["returned", "A request is sent back or refused", "The person who asked"],
  ["approved", "A request is ready to issue", "The person who asked, and finance"],
  ["issued", "A BG is issued", "The person who asked, and finance"],
  [
    "stepWaiting",
    "An extension or cancellation waits for approval",
    "The people who approve it",
  ],
  [
    "stepDecided",
    "An extension or cancellation is approved or refused",
    "The person who asked",
  ],
] as const;
export type BGNoticeKey = (typeof BG_NOTICES)[number][0];
export type BGCheckLevel = "off" | "warn" | "stop";

export interface BGDataControl {
  /** How far back or ahead a date typed in may be: issue dates, claim notices, movements of the original. */
  dateWindow: {
    enabled: boolean;
    backDays: number;
    aheadDays: number;
    /** Whether a BG added directly is held to it. They are often old. */
    applyToDirect: boolean;
    applyToImport: boolean;
  };
  /** Correcting a BG added directly: anything, until something has been done to it. */
  allowEditDirect: boolean;
  /** Correcting the particulars (not the money, dates or parties) of a BG issued from a request. */
  allowEditIssued: boolean;
  allowDeleteDirect: boolean;
  /** Only this many days after it was added. 0: any time. */
  changeWithinDays: number;
  /** The largest BG that may be asked for, in the main currency. 0: no limit. */
  maxRequestAmount: number;
  /** The same party, project and amount asked for again. */
  sameRequest: BGCheckLevel;
  sameRequestDays: number;
  /** BGs of this amount and more are marked in the register. 0: none. */
  highValueAmount: number;
  registerShows: "live" | "all";
  registerOrder: "issued" | "expiry" | "amount";
  /** What the expiry calendar opens on. 0: every live BG. */
  calendarWithinDays: number;
  importLimitsCounted: boolean;
  notices: Record<BGNoticeKey, boolean>;
}

export interface BGSettings
  extends Record<BGCheckKey, boolean>,
    Record<BGDocumentStep, string[]> {
  organizationId: string;
  /** What a missing document does when an extension, a claim or a cancellation ends. */
  documentCheck: BGCheckLevel;
  // Numbering and starting values
  referencePrefix: string;
  baseCurrency: string;
  defaultClaimPeriodDays: number;
  defaultMarginPercentage: number;
  defaultBgPercentage: number;
  reservationExpiryDays: number;
  /** A live BG this close to its expiry reads "Extension Due". */
  extensionDueDays: number;
  // Approval
  /** Off: requests, extensions and cancellations go ahead without an approver. */
  approvalRequired: boolean;
  allowSelfApproval: boolean;
  approvalStages: BGApprovalStage[];
  extensionApprovers: BGPeople;
  cancellationApprovers: BGPeople;
  // Lists
  purposes: string[];
  currencies: string[];
  documentTypes: string[];
  holders: string[];
  // Reminders
  expiryAlertDays: number[];
  claimAlertDays: number[];
  reminders: BGReminderSettings;
  data: BGDataControl;
  // Every form's fields and every register's columns: only what differs from the standard
  fields: BGFieldOverrides;
  columns: BGColumnSettings;
}

export const nobody = (): BGPeople => ({ userIds: [], roles: [] });
const stage = (
  id: string,
  name: string,
  routeRole: string,
  changes: Partial<BGApprovalStage> = {},
): BGApprovalStage => ({
  id,
  name,
  approvers: nobody(),
  aboveAmount: 0,
  uptoAmount: null,
  alsoForExceptions: false,
  routeRole,
  ...changes,
});

/** The amounts and roles the module started with, before stages could be set. */
const FIRST_THRESHOLDS = [
  { amount: 1_000_000, role: "Finance Manager" },
  { amount: 5_000_000, role: "Director Finance" },
  { amount: 20_000_000, role: "Director" },
  { amount: 999_999_999_999, role: "Managing Director" },
];
const FINANCE_ROLES = ["Finance Executive", "Finance Manager"];

/** Project, commercial and finance, then the one the amount calls for. */
export function stagesFromThresholds(
  thresholds: ReadonlyArray<{ amount: number; role: string }>,
): BGApprovalStage[] {
  const sorted = [...thresholds].sort((a, b) => a.amount - b.amount);
  const last = sorted
    .map((entry, index) => ({
      role: entry.role,
      above: index ? sorted[index - 1].amount : 0,
      upto: index === sorted.length - 1 ? null : entry.amount,
    }))
    .filter((entry) => entry.role && !FINANCE_ROLES.includes(entry.role));
  return [
    stage("project", "Project verification", "Project User"),
    stage("commercial", "Commercial verification", "Commercial User"),
    stage("finance", "Finance verification", "Finance Manager"),
    ...last.map((entry, index) =>
      stage(`final-${index + 1}`, `${entry.role} approval`, entry.role, {
        aboveAmount: entry.above,
        uptoAmount: entry.upto,
        alsoForExceptions: index === 0,
      }),
    ),
  ];
}

export const DEFAULT_BG_SETTINGS: BGSettings = {
  organizationId: "default",
  referencePrefix: "BG",
  baseCurrency: "INR",
  defaultClaimPeriodDays: 90,
  defaultMarginPercentage: 10,
  defaultBgPercentage: 10,
  reservationExpiryDays: 30,
  extensionDueDays: 30,
  approvalRequired: true,
  allowSelfApproval: false,
  approvalStages: stagesFromThresholds(FIRST_THRESHOLDS),
  extensionApprovers: nobody(),
  cancellationApprovers: nobody(),
  requireMarginBeforeIssuance: true,
  enforceBankLimit: true,
  enforceContractBalance: true,
  allowManualDateOverride: true,
  allowCrossBankFdWithApproval: true,
  requireBeneficiaryRelease: true,
  requireOriginalReturn: true,
  requireBankCancellationConfirmation: true,
  allowReleaseException: true,
  mandatoryRequestDocuments: [
    "Contract, tender or work order",
    "Beneficiary BG format",
    "BG requirement note",
  ],
  mandatoryIssuanceDocuments: [
    "Approved BG request",
    "Bank application",
    "Margin confirmation",
  ],
  // These four were listed before but never asked for, and a company that saved its settings then
  // still has the old lists. So a missing one is pointed out, and only stops the step if they say so.
  documentCheck: "warn",
  mandatoryExtensionDocuments: [],
  mandatoryInvocationDocuments: [],
  mandatoryCancellationDocuments: [],
  mandatoryClosureDocuments: [],
  purposes: [...BG_PURPOSES],
  currencies: ["INR", "USD", "EUR", "GBP", "AED", "JPY"],
  documentTypes: [
    "Copy of the BG",
    "Bank advice",
    "Beneficiary acknowledgement",
    "Extension letter",
    "Claim notice",
    "Release letter",
    "Other",
  ],
  holders: ["Bank", "Finance", "Project office", "Beneficiary"],
  expiryAlertDays: [120, 90, 60, 30, 15, 7, 3, 1],
  claimAlertDays: [30, 15, 7, 1],
  reminders: {
    enabled: true,
    tell: nobody(),
    escalations: [
      { waiting: "APPROVAL", afterDays: 2, tell: nobody() },
      { waiting: "EXTENSION", afterDays: 15, tell: nobody() },
      { waiting: "CANCELLATION", afterDays: 15, tell: nobody() },
    ],
  },
  data: {
    dateWindow: {
      enabled: false,
      backDays: 30,
      aheadDays: 0,
      applyToDirect: false,
      applyToImport: false,
    },
    allowEditDirect: true,
    allowEditIssued: true,
    allowDeleteDirect: true,
    changeWithinDays: 0,
    maxRequestAmount: 0,
    sameRequest: "warn",
    sameRequestDays: 30,
    highValueAmount: 0,
    registerShows: "all",
    registerOrder: "issued",
    calendarWithinDays: 0,
    importLimitsCounted: true,
    notices: Object.fromEntries(
      BG_NOTICES.map(([key]) => [key, true]),
    ) as Record<BGNoticeKey, boolean>,
  },
  fields: {},
  columns: {},
};

/* ── Reading what is stored ─────────────────────────────────────────────────────────────────── */

type Stored = Record<string, unknown>;
const isMap = (value: unknown): value is Stored =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);
const words = (value: unknown, fallback: string[]) =>
  Array.isArray(value)
    ? [...new Set(value.map((entry) => String(entry ?? "").trim()))].filter(
        Boolean,
      )
    : fallback;
const number = (value: unknown, fallback: number, min = 0) => {
  const parsed = Number(value);
  return value === null || value === "" || !Number.isFinite(parsed)
    ? fallback
    : Math.max(min, parsed);
};
/** Whole days, the furthest first. */
export const dayList = (value: unknown, fallback: number[]): number[] =>
  Array.isArray(value)
    ? [
        ...new Set(
          value
            .map((entry) => Math.round(Number(entry)))
            .filter((entry) => Number.isFinite(entry) && entry >= 0),
        ),
      ].sort((a, b) => b - a)
    : fallback;
const people = (value: unknown): BGPeople => ({
  userIds: words(isMap(value) ? value.userIds : [], []),
  roles: words(isMap(value) ? value.roles : [], []),
});

function readStages(stored: Stored): BGApprovalStage[] {
  if (Array.isArray(stored.approvalStages))
    return stored.approvalStages.filter(isMap).map((entry, index) => {
      const upto = Number(entry.uptoAmount);
      return {
        id: String(entry.id || `stage-${index + 1}`),
        name: String(entry.name || "").trim() || `Stage ${index + 1}`,
        approvers: people(entry.approvers),
        aboveAmount: number(entry.aboveAmount, 0),
        uptoAmount:
          entry.uptoAmount !== null && Number.isFinite(upto) && upto > 0
            ? upto
            : null,
        alsoForExceptions: entry.alsoForExceptions === true,
        ...(entry.routeRole ? { routeRole: String(entry.routeRole) } : {}),
      };
    });
  if (Array.isArray(stored.approvalThresholds))
    return stagesFromThresholds(
      stored.approvalThresholds.filter(isMap).map((entry) => ({
        amount: number(entry.amount, 0),
        role: String(entry.role || ""),
      })),
    );
  return DEFAULT_BG_SETTINGS.approvalStages;
}

function readEscalations(stored: Stored): BGEscalation[] {
  const reminders = isMap(stored.reminders) ? stored.reminders : {};
  if (Array.isArray(reminders.escalations))
    return reminders.escalations
      .filter(isMap)
      .filter((entry) => String(entry.waiting) in BG_WAITING)
      .map((entry) => ({
        waiting: String(entry.waiting) as BGWaiting,
        afterDays: number(entry.afterDays, 1, 1),
        tell: people(entry.tell),
      }));
  if (!Array.isArray(stored.escalationRules))
    return DEFAULT_BG_SETTINGS.reminders.escalations;
  // Rules written as text ("Cancellation pending", a role each to tell and to escalate to).
  return stored.escalationRules.filter(isMap).flatMap((entry) => {
    const text = String(entry.condition || "").toLowerCase();
    const waiting: BGWaiting | null = text.includes("approval")
      ? "APPROVAL"
      : text.includes("extension")
        ? "EXTENSION"
        : text.includes("cancel")
          ? "CANCELLATION"
          : null;
    return waiting
      ? [
          {
            waiting,
            afterDays: number(entry.afterDays, 1, 1),
            tell: {
              userIds: [],
              roles: words([entry.escalationRole], []),
            },
          },
        ]
      : [];
  });
}

function readData(value: unknown): BGDataControl {
  const stored = isMap(value) ? value : {};
  const base = DEFAULT_BG_SETTINGS.data;
  const window = isMap(stored.dateWindow) ? stored.dateWindow : {};
  const notices = isMap(stored.notices) ? stored.notices : {};
  const flag = (from: Stored, key: string, standard: boolean) =>
    typeof from[key] === "boolean" ? (from[key] as boolean) : standard;
  const one = <T extends string>(key: string, allowed: readonly T[], standard: T) =>
    allowed.includes(stored[key] as T) ? (stored[key] as T) : standard;
  const days = (from: Stored, key: string, standard: number) =>
    Math.round(number(from[key], standard));
  return {
    dateWindow: {
      enabled: flag(window, "enabled", base.dateWindow.enabled),
      backDays: days(window, "backDays", base.dateWindow.backDays),
      aheadDays: days(window, "aheadDays", base.dateWindow.aheadDays),
      applyToDirect: flag(window, "applyToDirect", base.dateWindow.applyToDirect),
      applyToImport: flag(window, "applyToImport", base.dateWindow.applyToImport),
    },
    allowEditDirect: flag(stored, "allowEditDirect", base.allowEditDirect),
    allowEditIssued: flag(stored, "allowEditIssued", base.allowEditIssued),
    allowDeleteDirect: flag(stored, "allowDeleteDirect", base.allowDeleteDirect),
    changeWithinDays: days(stored, "changeWithinDays", base.changeWithinDays),
    maxRequestAmount: number(stored.maxRequestAmount, base.maxRequestAmount),
    sameRequest: one("sameRequest", ["off", "warn", "stop"], base.sameRequest),
    sameRequestDays: days(stored, "sameRequestDays", base.sameRequestDays),
    highValueAmount: number(stored.highValueAmount, base.highValueAmount),
    registerShows: one("registerShows", ["live", "all"], base.registerShows),
    registerOrder: one(
      "registerOrder",
      ["issued", "expiry", "amount"],
      base.registerOrder,
    ),
    calendarWithinDays: days(
      stored,
      "calendarWithinDays",
      base.calendarWithinDays,
    ),
    importLimitsCounted: flag(
      stored,
      "importLimitsCounted",
      base.importLimitsCounted,
    ),
    notices: Object.fromEntries(
      BG_NOTICES.map(([key]) => [key, flag(notices, key, true)]),
    ) as Record<BGNoticeKey, boolean>,
  };
}

/** Stored settings, whatever their age, with everything missing or unreadable at its standard. */
export function normaliseBGSettings(
  data: unknown,
  organizationId = "default",
): BGSettings {
  const stored = isMap(data) ? data : {};
  const base = DEFAULT_BG_SETTINGS;
  const reminders = isMap(stored.reminders) ? stored.reminders : {};
  const flag = (key: BGCheckKey | "approvalRequired" | "allowSelfApproval") =>
    typeof stored[key] === "boolean" ? (stored[key] as boolean) : base[key];
  const orStandard = (list: string[], standard: string[]) =>
    list.length ? list : standard;
  return {
    organizationId,
    referencePrefix:
      String(stored.referencePrefix ?? base.referencePrefix)
        .trim()
        .toUpperCase() || base.referencePrefix,
    baseCurrency:
      String(stored.baseCurrency ?? base.baseCurrency)
        .trim()
        .toUpperCase() || base.baseCurrency,
    defaultClaimPeriodDays: number(
      stored.defaultClaimPeriodDays,
      base.defaultClaimPeriodDays,
    ),
    defaultMarginPercentage: number(
      stored.defaultMarginPercentage,
      base.defaultMarginPercentage,
    ),
    defaultBgPercentage: number(
      stored.defaultBgPercentage,
      base.defaultBgPercentage,
    ),
    reservationExpiryDays: number(
      stored.reservationExpiryDays,
      base.reservationExpiryDays,
      1,
    ),
    extensionDueDays: number(stored.extensionDueDays, base.extensionDueDays),
    approvalRequired: flag("approvalRequired"),
    allowSelfApproval: flag("allowSelfApproval"),
    approvalStages: readStages(stored),
    extensionApprovers: people(stored.extensionApprovers),
    cancellationApprovers: people(stored.cancellationApprovers),
    ...(Object.fromEntries(
      BG_CHECKS.map(([key]) => [key, flag(key)]),
    ) as Record<BGCheckKey, boolean>),
    ...(Object.fromEntries(
      BG_DOCUMENT_STEPS.map(([key]) => [key, words(stored[key], base[key])]),
    ) as Record<BGDocumentStep, string[]>),
    documentCheck:
      (["off", "warn", "stop"] as const).find(
        (level) => level === stored.documentCheck,
      ) ?? base.documentCheck,
    purposes: orStandard(words(stored.purposes, []), base.purposes),
    currencies: orStandard(
      words(stored.currencies, []).map((entry) => entry.toUpperCase()),
      base.currencies,
    ),
    documentTypes: orStandard(
      words(stored.documentTypes, []),
      base.documentTypes,
    ),
    holders: orStandard(words(stored.holders, []), base.holders),
    expiryAlertDays: dayList(stored.expiryAlertDays, base.expiryAlertDays),
    claimAlertDays: dayList(stored.claimAlertDays, base.claimAlertDays),
    reminders: {
      enabled:
        typeof reminders.enabled === "boolean"
          ? reminders.enabled
          : base.reminders.enabled,
      tell: people(reminders.tell),
      escalations: readEscalations(stored),
    },
    data: readData(stored.data),
    fields: isMap(stored.fields) ? (stored.fields as BGFieldOverrides) : {},
    columns: isMap(stored.columns) ? (stored.columns as BGColumnSettings) : {},
  };
}

/* ── Documents ──────────────────────────────────────────────────────────────────────────────── */

/** What one list asks for. `approved`: whether somebody approved the step, or is to. */
export function bgListedDocuments(
  settings: BGSettings,
  key: BGDocumentStep,
  approved: boolean,
): string[] {
  const onBg = Object.values(STEP_LISTS).some((lists) =>
    (lists as readonly string[]).includes(key),
  );
  if (onBg && settings.documentCheck === "off") return [];
  return settings[key].filter(
    (type) =>
      approved || !APPROVAL_NOTES.includes(normalizeBGDocumentType(type)),
  );
}
/** Everything asked for when an extension, a claim or a cancellation ends. */
export const bgStepDocuments = (
  settings: BGSettings,
  kind: keyof typeof STEP_LISTS,
  approved: boolean,
): string[] => [
  ...new Set(
    STEP_LISTS[kind].flatMap((key) => bgListedDocuments(settings, key, approved)),
  ),
];

/* ── Approval ───────────────────────────────────────────────────────────────────────────────── */

export const namesNobody = (who: BGPeople) =>
  !who.userIds.length && !who.roles.length;

/** Whether this person is one the list means. A list that names nobody means everyone with the right. */
export const isNamed = (
  who: BGPeople,
  person: { userId: string; role?: string },
) =>
  namesNobody(who) ||
  who.userIds.includes(person.userId) ||
  Boolean(person.role && who.roles.includes(person.role));

/** The stages a request goes through, in order, by its amount in the base currency. */
export function approvalPlan(
  settings: BGSettings,
  request: { baseAmount: number; currency: string; marginType: string },
): BGPlanStage[] {
  const exception =
    request.currency !== settings.baseCurrency || request.marginType === "NONE";
  return settings.approvalStages
    .filter(
      (entry) =>
        (entry.alsoForExceptions && exception) ||
        (request.baseAmount > entry.aboveAmount &&
          (entry.uptoAmount === null || request.baseAmount <= entry.uptoAmount)),
    )
    .map(({ id, name, approvers, routeRole }) => ({
      id,
      name,
      approvers,
      ...(routeRole ? { routeRole } : {}),
    }));
}

/** Requests sent before stages could be set say where they are by their status alone. */
const EARLIER_STAGE: Record<string, string> = {
  PENDING_PROJECT_APPROVAL: "project",
  PENDING_COMMERCIAL_APPROVAL: "commercial",
  PENDING_FINANCE_APPROVAL: "finance",
};

/** Where a waiting request stands: the stages it goes through and the one it is at. */
export function approvalPosition(
  settings: BGSettings,
  request: {
    status: string;
    approvalPlan?: BGPlanStage[];
    approvalStageIndex?: number;
    requestedAmount: number;
    exchangeRate?: number;
    currency: string;
    marginType: string;
  },
): { plan: BGPlanStage[]; index: number; stage: BGPlanStage } | null {
  if (!request.status.startsWith("PENDING_")) return null;
  const plan = request.approvalPlan?.length
    ? request.approvalPlan
    : approvalPlan(settings, {
        baseAmount: request.requestedAmount * Number(request.exchangeRate || 1),
        currency: request.currency,
        marginType: request.marginType,
      });
  if (!plan.length)
    plan.push({ id: "approval", name: "Approval", approvers: nobody() });
  const earlier = EARLIER_STAGE[request.status];
  const index = request.approvalPlan?.length
    ? Math.min(Number(request.approvalStageIndex || 0), plan.length - 1)
    : request.status === "PENDING_DIRECTOR_APPROVAL"
      ? plan.length - 1
      : Math.max(
          0,
          plan.findIndex((entry) => entry.id === earlier),
        );
  return { plan, index, stage: plan[index] };
}

const UNAPPROVED = ["", "DRAFT", "PENDING_APPROVAL", "REJECTED", "CANCELLED"];
/**
 * An amendment's status is chosen by hand, so moving it past approval is checked here: only somebody
 * who approves extensions may, and not their own. Gives what to record with it, or why not.
 */
export function amendmentStep(
  settings: BGSettings,
  person: { userId: string; userName: string; role?: string },
  mayApprove: boolean,
  before: { status?: string; createdBy?: string; approvedBy?: string } | null,
  status: string,
  contentChanged: boolean,
): { problem: string } | { approvedBy?: string; approvedByName?: string } {
  if (!settings.approvalRequired || UNAPPROVED.includes(status)) return {};
  if (before?.approvedBy && !contentChanged) return {};
  // Those past this point before approval was asked for go on as they are.
  if (before && !UNAPPROVED.includes(String(before.status || "")) && !contentChanged)
    return {};
  const boss = person.role === "Super Admin";
  const own = !before?.createdBy || before.createdBy === person.userId;
  if (
    !boss &&
    (!mayApprove || !isNamed(settings.extensionApprovers, person))
  )
    return {
      problem:
        "It must be approved first. Save it as Pending Approval for somebody who approves extensions.",
    };
  if (!boss && own && !settings.allowSelfApproval)
    return { problem: "You cannot approve your own amendment." };
  return { approvedBy: person.userId, approvedByName: person.userName };
}

/** What is wrong with the stages as set, in words, or null. */
export function stagesProblem(stages: BGApprovalStage[]): string | null {
  if (!stages.length)
    return "Add at least one stage, or turn approval off.";
  if (stages.some((entry) => !entry.name.trim())) return "Name every stage.";
  if (
    stages.some(
      (entry) =>
        entry.uptoAmount !== null && entry.uptoAmount <= entry.aboveAmount,
    )
  )
    return "A stage's upper amount must be more than its lower one.";
  return null;
}

/* ── Data Control ───────────────────────────────────────────────────────────────────────────── */

const spell = (days: number) => (days === 1 ? "1 day" : `${days} days`);
/** Why this date is outside the window, or null. Days are written "2026-12-30". */
export function dateWindowProblem(
  data: {
    dateWindow: Pick<
      BGDataControl["dateWindow"],
      "enabled" | "backDays" | "aheadDays"
    >;
  },
  what: string,
  date: string,
  today: string,
): string | null {
  const { enabled, backDays, aheadDays } = data.dateWindow;
  if (!enabled || !date) return null;
  const from = Math.round((Date.parse(date) - Date.parse(today)) / 86_400_000);
  if (from < -backDays)
    return backDays
      ? `${what} cannot be more than ${spell(backDays)} ago.`
      : `${what} cannot be before today.`;
  if (from > aheadDays)
    return aheadDays
      ? `${what} cannot be more than ${spell(aheadDays)} ahead.`
      : `${what} cannot be after today.`;
  return null;
}

export interface BGChangeRule {
  /** Everything, only its particulars, or nothing. */
  edit: "all" | "details" | null;
  remove: boolean;
  /** Why something is held back, when it is. */
  why: string;
}
/**
 * What may still be corrected on a guarantee. Once an extension, a claim, an amendment or a
 * cancellation has been recorded, its amount, dates and bank are what those were worked out from.
 */
export function bgChangeRule(
  data: BGDataControl,
  bg: { entryType?: string; status: string; addedOn: string | null },
  hasHistory: boolean,
  today: string,
): BGChangeRule {
  const none = (why: string): BGChangeRule => ({ edit: null, remove: false, why });
  if (["CLOSED", "CANCELLED", "REPLACED"].includes(bg.status) && hasHistory)
    return none("This BG is closed.");
  if (data.changeWithinDays > 0 && bg.addedOn) {
    const age = Math.round((Date.parse(today) - Date.parse(bg.addedOn)) / 86_400_000);
    if (age > data.changeWithinDays)
      return none(
        `It can be changed only within ${spell(data.changeWithinDays)} of being added.`,
      );
  }
  if (bg.entryType !== "DIRECT")
    return data.allowEditIssued
      ? { edit: "details", remove: false, why: "It was issued from an approved request, so its amount, dates and parties change only by an extension or amendment." }
      : none("Changing an issued BG is turned off in Data Control.");
  if (hasHistory)
    return data.allowEditDirect
      ? { edit: "details", remove: false, why: "Something has been recorded on it since, so its amount, dates and bank stay as they are." }
      : none("Changing a BG in the register is turned off in Data Control.");
  return {
    edit: data.allowEditDirect ? "all" : null,
    remove: data.allowDeleteDirect,
    why: data.allowEditDirect
      ? ""
      : "Changing a BG in the register is turned off in Data Control.",
  };
}
