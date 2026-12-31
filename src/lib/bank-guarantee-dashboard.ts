/**
 * What the BG dashboard shows, worked out from the module's records. Pure: no database, no React.
 *
 * Every amount is in the base currency. Bank limits are kept in it already; what belongs to a
 * guarantee or a request (margin, charges, claims) is in that one's own currency and is converted.
 */

import {
  BG_STEP_ENDED,
  bgBaseAmount,
  bgLabel,
  calculateBgAvailableLimit,
  daysToBgDate,
  financialYearForBgDate,
  formatBgCurrency,
  formatBgDate,
  isClosedBg,
  liveBgStatus,
  roundBg,
  toBgDate,
  type BGRequest,
  type BankGuarantee,
} from "@/lib/bank-guarantee";
import { approvalPosition, type BGSettings } from "@/lib/bank-guarantee-config";
import { formatINRCompact } from "@/lib/bill-tracking/money";

type Rec = Record<string, unknown> & { id: string };
export interface BGDashboardRecords {
  guarantees: BankGuarantee[];
  requests: BGRequest[];
  limits: Rec[];
  extensions: Rec[];
  amendments: Rec[];
  cancellations: Rec[];
  invocations: Rec[];
  commissions: Rec[];
  documents: Rec[];
}
export interface BGDashboardFilters {
  bank: string;
  project: string;
  beneficiary: string;
  purpose: string;
}
export const NO_BG_FILTERS: BGDashboardFilters = {
  bank: "",
  project: "",
  beneficiary: "",
  purpose: "",
};

/** "₹4.09 Cr"; another currency in its own short form. */
export const bgShort = (value: number, base = "INR") => {
  if (base === "INR") return formatINRCompact(value);
  try {
    return new Intl.NumberFormat("en-IN", {
      style: "currency",
      currency: base,
      notation: "compact",
      maximumFractionDigits: 2,
    }).format(value);
  } catch {
    return formatBgCurrency(value, base);
  }
};
const many = (count: number, one: string, more = `${one}s`) =>
  `${count.toLocaleString("en-IN")} ${count === 1 ? one : more}`;
const sum = <T>(rows: readonly T[], value: (row: T) => number) =>
  roundBg(rows.reduce((total, row) => total + (Number(value(row)) || 0), 0));
const num = (row: Rec, key: string) => Number(row[key] || 0);

/* ── what a guarantee needs ─────────────────────────────────────────────────────────────────── */

/** The register opens on these from the dashboard (`?show=`), and offers them beside the statuses. */
export const BG_NEEDS = {
  over: "Claim period over, not closed",
  claim: "Expired, claim period running",
  due: "Extension due",
  margin: "Margin is short",
  original: "Original not received",
  unacknowledged: "Original not acknowledged",
} as const;
export type BGNeed = keyof typeof BG_NEEDS;
export const isBGNeed = (value: unknown): value is BGNeed =>
  typeof value === "string" && Object.keys(BG_NEEDS).includes(value);

/** Known from what is under way beside a guarantee, so the register reads those records for them. */
export const BG_STEP_NEEDS = {
  extending: { label: "Extension under way", records: "extensions" },
  amending: { label: "Amendment under way", records: "amendments" },
  claimed: { label: "Claim open", records: "invocations" },
  cancelling: { label: "Cancellation under way", records: "cancellations" },
} as const;
export type BGStepNeed = keyof typeof BG_STEP_NEEDS;
export const isBGStepNeed = (value: unknown): value is BGStepNeed =>
  typeof value === "string" && Object.keys(BG_STEP_NEEDS).includes(value);

export const bgMarginHeld = (
  bg: Pick<
    BankGuarantee,
    "fdMarginAmount" | "cashMarginAmount" | "otherCollateralAmount"
  >,
) =>
  roundBg(
    Number(bg.fdMarginAmount || 0) +
      Number(bg.cashMarginAmount || 0) +
      Number(bg.otherCollateralAmount || 0),
  );
const marginShort = (bg: BankGuarantee) =>
  Math.max(0, roundBg(Number(bg.requiredMarginAmount || 0) - bgMarginHeld(bg)));

/** `bg.status` is the live one (`liveBgStatus`). A closed guarantee needs nothing. */
export function bgHasNeed(bg: BankGuarantee, need: BGNeed): boolean {
  if (isClosedBg(bg)) return false;
  const expiry = daysToBgDate(bg.currentExpiryDate);
  const claim = daysToBgDate(bg.currentClaimExpiryDate);
  const expired = expiry !== null && expiry < 0;
  switch (need) {
    case "over":
      return expired && (claim === null || claim < 0);
    case "claim":
      return expired && claim !== null && claim >= 0;
    case "due":
      return bg.status === "EXTENSION_DUE";
    case "margin":
      return marginShort(bg) > 0.01;
    case "original":
      return (
        !bg.originalReceived && !bg.originalDispatched && !bg.originalReturned
      );
    case "unacknowledged":
      return (
        bg.originalDispatched &&
        !bg.beneficiaryAcknowledged &&
        !bg.originalReturned
      );
  }
}

/* ── the parts ──────────────────────────────────────────────────────────────────────────────── */

export interface BGLine {
  key: string;
  label: string;
  count: number;
  amount: number;
}
/** The largest first; what does not fit is one last line, so the lines always add up. */
export function foldBGLines(lines: BGLine[], most: number, rest = "Others") {
  const sorted = [...lines].sort(
    (a, b) => b.amount - a.amount || b.count - a.count,
  );
  if (sorted.length <= most) return sorted;
  const others = sorted.slice(most - 1);
  return [
    ...sorted.slice(0, most - 1),
    {
      key: "",
      label: `${rest} (${others.length})`,
      count: sum(others, (row) => row.count),
      amount: sum(others, (row) => row.amount),
    },
  ];
}
function group<T>(
  rows: readonly T[],
  key: (row: T) => string,
  amount: (row: T) => number,
  label: (key: string) => string = (value) => value,
): BGLine[] {
  const groups = new Map<string, BGLine>();
  for (const row of rows) {
    const name = key(row);
    const line = groups.get(name) ?? {
      key: name,
      label: name ? label(name) : "Not named",
      count: 0,
      amount: 0,
    };
    line.count += 1;
    line.amount = roundBg(line.amount + (Number(amount(row)) || 0));
    groups.set(name, line);
  }
  return [...groups.values()];
}

export interface BGMonth {
  key: string;
  name: string;
}
const monthKey = (date: Date) => `${date.getFullYear()}-${date.getMonth()}`;
/** `from` months away from this one, and `count` of them. */
const monthsFrom = (from: number, count: number, now: Date): BGMonth[] =>
  Array.from({ length: count }, (_, index) => {
    const month = new Date(now.getFullYear(), now.getMonth() + from + index, 1);
    return {
      key: monthKey(month),
      name: month.toLocaleDateString("en-IN", {
        month: "short",
        year: "2-digit",
      }),
    };
  });

const daysBetween = (from: unknown, to: unknown) => {
  const start = toBgDate(from);
  const end = toBgDate(to);
  return start && end
    ? Math.round(
        (new Date(end).setHours(0, 0, 0, 0) -
          new Date(start).setHours(0, 0, 0, 0)) /
          86_400_000,
      )
    : null;
};
/** Of those that have both dates in the right order; null when none has. */
const average = (days: Array<number | null>) => {
  const known = days.filter(
    (value): value is number => value !== null && value >= 0,
  );
  return known.length
    ? Math.round(
        known.reduce((total, value) => total + value, 0) / known.length,
      )
    : null;
};

/** The bank and we do not agree on these yet. */
const UNSETTLED = [
  "OVERCHARGED",
  "UNDERCHARGED",
  "UNDER_REVIEW",
  "REFUND_REQUESTED",
];
const REQUEST_STEPS = [
  ["draft", "Draft", ["DRAFT"]],
  ["returned", "Sent back", ["RETURNED"]],
  ["waiting", "Waiting for approval", ["SUBMITTED", "UNDER_VERIFICATION"]],
  ["approved", "Approved, to be issued", ["APPROVED"]],
  ["issued", "Issued", ["ISSUED"]],
  ["refused", "Refused or cancelled", ["REJECTED", "CANCELLED"]],
] as const;
export type BGRequestStep = (typeof REQUEST_STEPS)[number][0];

export interface BGAttention {
  key: string;
  tone: "danger" | "warning" | "info";
  title: string;
  detail: string;
  /** Where it is put right, and the right that opens that page. */
  href: string;
  resource: string;
}

export function bgDashboard(
  records: BGDashboardRecords,
  filters: BGDashboardFilters,
  settings: BGSettings,
  now = new Date(),
) {
  const base = settings.baseCurrency;
  const short = (value: number) => bgShort(value, base);
  const year = financialYearForBgDate(now);
  const inYear = (value: unknown) => {
    const date = toBgDate(value);
    return date !== null && financialYearForBgDate(date) === year;
  };
  const fits = (row: {
    bank?: string;
    project?: string;
    beneficiary?: string;
    purpose?: string;
  }) =>
    (Object.keys(filters) as Array<keyof BGDashboardFilters>).every(
      (key) => !filters[key] || row[key] === filters[key],
    );

  const mine = records.guarantees
    .filter((bg) =>
      fits({
        bank: bg.bankName,
        project: bg.projectName,
        beneficiary: bg.beneficiaryName,
        purpose: bg.purpose,
      }),
    )
    .map((bg) => ({
      ...bg,
      status: liveBgStatus(bg, settings.extensionDueDays),
      base: bgBaseAmount(bg),
      rate: Number(bg.exchangeRate || 1),
      days: daysToBgDate(bg.currentExpiryDate),
    }));
  const live = mine.filter((bg) => !isClosedBg(bg));
  const closed = mine.filter(isClosedBg);
  const byId = new Map(mine.map((bg) => [bg.id, bg]));
  /** An amount of a guarantee's record, in the base currency. */
  const worth = (row: Rec, key: string) =>
    num(row, key) * (byId.get(String(row.bgId))?.rate ?? 1);
  const ofMine = (rows: Rec[]) =>
    rows.filter((row) => byId.has(String(row.bgId)));
  const ended = (row: Rec) => BG_STEP_ENDED.includes(String(row.status));
  const completed = (row: Rec) => String(row.status) === "COMPLETED";
  const waits = (row: Rec) => String(row.status) === "PENDING_APPROVAL";

  /* Bank limits: the bank's, so only the bank filter applies. A combined one is shared with LCs. */
  const accounts = records.limits
    .filter(
      (row) =>
        ["BG", "COMBINED_BG_LC"].includes(String(row.limitType)) &&
        row.status !== "EXPIRED" &&
        (!filters.bank || row.bankName === filters.bank),
    )
    .map((row) => {
      const sanctioned = roundBg(
        num(row, "sanctionedAmount") + num(row, "temporaryLimit"),
      );
      const bg = num(row, "bgUtilizedAmount");
      const used = num(row, "utilizedAmount");
      const reserved = num(row, "reservedAmount");
      return {
        id: row.id,
        bankId: String(row.bankId || ""),
        bank: String(row.bankName || "Not named"),
        type: String(row.limitType),
        sanctioned,
        used,
        bg,
        lc: Math.max(0, roundBg(used - bg)),
        reserved,
        available: calculateBgAvailableLimit(sanctioned, 0, used, reserved),
        over: Math.max(0, roundBg(used + reserved - sanctioned)),
        share: sanctioned > 0 ? (used + reserved) / sanctioned : 0,
        validUntil: row.validityDate ?? null,
        validDays: daysToBgDate(row.validityDate),
      };
    })
    .sort((a, b) => b.sanctioned - a.sanctioned);
  const limits = {
    accounts,
    sanctioned: sum(accounts, (row) => row.sanctioned),
    used: sum(accounts, (row) => row.used),
    bg: sum(accounts, (row) => row.bg),
    lc: sum(accounts, (row) => row.lc),
    reserved: sum(accounts, (row) => row.reserved),
    // Added up bank by bank: one that is overdrawn takes nothing from another.
    available: sum(accounts, (row) => row.available),
  };

  /* The register */
  const within = (from: number, to: number) =>
    live.filter((bg) => bg.days !== null && bg.days >= from && bg.days <= to);
  const line = (key: string, label: string, rows: typeof live): BGLine => ({
    key,
    label,
    count: rows.length,
    amount: sum(rows, (bg) => bg.base),
  });
  const soon = settings.extensionDueDays;
  const past = live.filter((bg) => bg.days !== null && bg.days < 0);
  const register = {
    live: live.length,
    amount: sum(live, (bg) => bg.base),
    past: line("past", "Past expiry", past),
    claimRunning: line(
      "claim",
      "Claim period running",
      live.filter((bg) => bgHasNeed(bg, "claim")),
    ),
    soonDays: soon,
    soon: within(0, soon).length,
    next90: within(0, 90).length,
    soonAmount: sum(within(0, soon), (bg) => bg.base),
    /** The live guarantee that runs out first of those that have not. */
    next: [...within(0, Infinity)].sort(
      (a, b) => (a.days ?? 0) - (b.days ?? 0),
    )[0],
    closed: closed.length,
    issuedThisYear: line(
      "issued",
      "Issued",
      mine.filter((bg) => inYear(bg.issueDate)),
    ),
    closedThisYear: line(
      "closed",
      "Closed",
      closed.filter((bg) => inYear(bg.closureDate)),
    ),
    year,
  };
  const timeLeft = [
    line("past", "Past expiry", past),
    line("30", "Up to 30 days", within(0, 30)),
    line("90", "31 to 90 days", within(31, 90)),
    line("180", "91 to 180 days", within(91, 180)),
    line("365", "181 days to a year", within(181, 365)),
    line("more", "More than a year", within(366, Infinity)),
    line(
      "none",
      "No expiry date",
      live.filter((bg) => bg.days === null),
    ),
  ].filter((row) => row.key !== "none" || row.count);

  const expiring = monthsFrom(0, 12, now).map((month) => ({
    ...month,
    count: 0,
    amount: 0,
  }));
  for (const bg of live) {
    const date = toBgDate(bg.currentExpiryDate);
    if (!date || (bg.days ?? -1) < 0) continue;
    const month = expiring.find((row) => row.key === monthKey(date));
    if (!month) continue;
    month.count += 1;
    month.amount = roundBg(month.amount + bg.base);
  }
  const flow = monthsFrom(-11, 12, now).map((month) => {
    const at = (rows: typeof mine, field: "issueDate" | "closureDate") =>
      rows.filter((bg) => {
        const date = toBgDate(bg[field]);
        return date !== null && monthKey(date) === month.key;
      });
    const issued = at(mine, "issueDate");
    const shut = at(closed, "closureDate");
    // A closed guarantee keeps its last amount; one paid out in full has none left.
    const was = (bg: (typeof mine)[number]) =>
      bg.base || Number(bg.originalAmount || 0) * bg.rate;
    return {
      ...month,
      issued: sum(issued, (bg) => Number(bg.originalAmount || 0) * bg.rate),
      issuedCount: issued.length,
      closed: sum(shut, was),
      closedCount: shut.length,
    };
  });

  /* Requests */
  const requests = records.requests
    .filter((row) =>
      fits({
        bank: row.preferredBankName,
        project: row.projectName,
        beneficiary: row.beneficiaryName,
        purpose: row.purpose,
      }),
    )
    .map((row) => ({
      ...row,
      base: roundBg(
        Number(row.requestedAmount || 0) * Number(row.exchangeRate || 1),
      ),
    }));
  const stepOf = (status: string): BGRequestStep =>
    status.startsWith("PENDING_")
      ? "waiting"
      : (REQUEST_STEPS.find(([, , statuses]) =>
          (statuses as readonly string[]).includes(status),
        )?.[0] ?? "draft");
  const steps = REQUEST_STEPS.map(([key, label]) => {
    const rows = requests.filter((row) => stepOf(row.status) === key);
    return {
      key,
      label,
      count: rows.length,
      amount: sum(rows, (row) => row.base),
    };
  });
  const waiting = requests.filter((row) => row.status.startsWith("PENDING_"));
  const waited = (row: BGRequest) =>
    daysBetween(row.stageSince ?? row.submittedAt ?? row.requestDate, now) ?? 0;
  const toIssue = requests.filter((row) => row.status === "APPROVED");
  const asked = {
    total: requests.length,
    steps,
    waiting: waiting.length,
    waitingAmount: sum(waiting, (row) => row.base),
    longestWait: Math.max(0, ...waiting.map(waited)),
    /** Who it waits for, by the name of the stage. */
    stages: group(
      waiting,
      (row) => approvalPosition(settings, row)?.stage.name ?? "Approval",
      (row) => row.base,
    ).sort((a, b) => b.count - a.count),
    toIssue: toIssue.length,
    toIssueAmount: sum(toIssue, (row) => row.base),
    late: toIssue.filter(
      (row) => (daysToBgDate(row.requiredIssueDate) ?? 0) < 0,
    ).length,
    daysToApprove: average(
      requests.map((row) =>
        row.approvalStatus === "APPROVED"
          ? daysBetween(row.submittedAt, row.approvedAt)
          : null,
      ),
    ),
    daysToIssue: average(
      requests.map((row) =>
        row.bgId
          ? daysBetween(row.requestDate, byId.get(row.bgId)?.issueDate)
          : null,
      ),
    ),
  };

  /* Extensions and amendments */
  const extended = ofMine(records.extensions);
  const amended = ofMine(records.amendments);
  const extensions = {
    total: extended.length + amended.length,
    open: extended.filter((row) => !ended(row)).length,
    waiting: extended.filter(waits).length,
    byStatus: group(
      extended.filter((row) => !ended(row)),
      (row) => String(row.status || ""),
      () => 0,
      bgLabel,
    ),
    done: extended.filter(completed).length,
    averageDays: average(
      extended
        .filter(completed)
        .map((row) =>
          daysBetween(
            row.previousExpiryDate,
            row.approvedExpiryDate ?? row.proposedExpiryDate,
          ),
        ),
    ),
    commission: sum(extended.filter(completed), (row) =>
      worth(row, "additionalCommission"),
    ),
    amendmentsOpen: amended.filter((row) => !ended(row)).length,
    amendmentsDone: amended.filter(completed).length,
  };

  /* Claims */
  const notices = ofMine(records.invocations);
  const openNotices = notices.filter((row) => !ended(row));
  const claims = {
    total: notices.length,
    open: openNotices.length,
    openAmount: sum(openNotices, (row) => worth(row, "claimedAmount")),
    claimed: sum(notices, (row) => worth(row, "claimedAmount")),
    paid: sum(notices, (row) => worth(row, "settlementAmount")),
    ended: notices.length - openNotices.length,
    byStatus: group(
      openNotices,
      (row) => String(row.status || ""),
      (row) => worth(row, "claimedAmount"),
      bgLabel,
    ),
  };

  /* Cancellation and release */
  const asks = ofMine(records.cancellations);
  const openAsks = asks.filter((row) => !ended(row));
  const doneAsks = asks.filter(completed);
  const cancellations = {
    total: asks.length,
    open: openAsks.length,
    openAmount: sum(openAsks, (row) => byId.get(String(row.bgId))?.base ?? 0),
    waiting: openAsks.filter(waits).length,
    byStatus: group(
      openAsks,
      (row) => String(row.status || ""),
      (row) => byId.get(String(row.bgId))?.base ?? 0,
      bgLabel,
    ),
    done: doneAsks.length,
    doneThisYear: doneAsks.filter((row) =>
      inYear(row.cancellationEffectiveDate),
    ).length,
    released: sum(
      closed,
      (bg) => Number(bg.marginReleasedAmount || 0) * bg.rate,
    ),
    averageDays: average(
      doneAsks.map((row) =>
        daysBetween(row.requestDate, row.cancellationEffectiveDate),
      ),
    ),
  };

  /* Where the originals of live guarantees are. Each is in one place. */
  const place = (bg: BankGuarantee) =>
    bg.originalReturned
      ? "returned"
      : bg.originalDispatched
        ? bg.beneficiaryAcknowledged
          ? "acknowledged"
          : "sent"
        : bg.originalReceived
          ? "held"
          : "bank";
  const originals = (
    [
      ["bank", "Not received yet"],
      ["held", "With us"],
      ["sent", "Sent, not acknowledged"],
      ["acknowledged", "Acknowledged"],
      ["returned", "Returned by the beneficiary"],
    ] as const
  ).map(([key, label]) =>
    line(
      key,
      label,
      live.filter((bg) => place(bg) === key),
    ),
  );

  /* Margin of live guarantees */
  const shorts = live.filter((bg) => bgHasNeed(bg, "margin"));
  const inBase = (key: keyof BankGuarantee) =>
    sum(live, (bg) => Number(bg[key] || 0) * bg.rate);
  const margin = {
    needed: inBase("requiredMarginAmount"),
    fd: inBase("fdMarginAmount"),
    cash: inBase("cashMarginAmount"),
    other: inBase("otherCollateralAmount"),
    held: sum(live, (bg) => bgMarginHeld(bg) * bg.rate),
    short: sum(shorts, (bg) => marginShort(bg) * bg.rate),
    shortCount: shorts.length,
    share: register.amount
      ? sum(live, (bg) => bgMarginHeld(bg) * bg.rate) / register.amount
      : 0,
  };

  /* Commission and charges */
  const charged = ofMine(records.commissions);
  const chargeDate = (row: Rec) =>
    row.transactionDate ?? row.calculationFromDate ?? row.createdAt;
  const allOf = (row: Rec) =>
    worth(row, "bankChargedCommission") +
    worth(row, "gstAmount") +
    worth(row, "otherCharges");
  const unsettled = charged.filter((row) =>
    UNSETTLED.includes(String(row.reconciliationStatus)),
  );
  const charges = {
    count: charged.length,
    commission: sum(charged, (row) => worth(row, "bankChargedCommission")),
    gst: sum(charged, (row) => worth(row, "gstAmount")),
    other: sum(charged, (row) => worth(row, "otherCharges")),
    total: sum(charged, allOf),
    thisYear: sum(
      charged.filter((row) => inYear(chargeDate(row))),
      allOf,
    ),
    ours: sum(charged, (row) => worth(row, "calculatedCommission")),
    difference: sum(unsettled, (row) => worth(row, "differenceAmount")),
    unsettled: unsettled.length,
    byType: group(
      charged,
      (row) => String(row.commissionType || ""),
      allOf,
      bgLabel,
    ),
  };

  /* Documents: those of a guarantee, and those of the request it came from. */
  const papers = records.documents.filter(
    (row) => !row.status || row.status === "ACTIVE",
  );
  const byRequest = new Map(
    mine.filter((bg) => bg.requestId).map((bg) => [bg.requestId, bg.id]),
  );
  const filed = papers.flatMap((row) => {
    const bgId = byId.has(String(row.bgId))
      ? String(row.bgId)
      : byRequest.get(String(row.requestId || ""));
    return bgId ? [{ ...row, bgId } as Rec] : [];
  });
  const withPapers = new Set(filed.map((row) => String(row.bgId)));
  const documents = {
    total: filed.length,
    covered: live.filter((bg) => withPapers.has(bg.id)).length,
    without: live.filter((bg) => !withPapers.has(bg.id)).length,
    byType: group(
      filed,
      (row) => String(row.documentType || ""),
      () => 0,
    ),
  };

  /* What needs somebody */
  const attention: BGAttention[] = [];
  const need = (
    key: BGNeed,
    tone: BGAttention["tone"],
    title: (count: number) => string,
    detail: (rows: typeof live) => string,
  ) => {
    const rows = live.filter((bg) => bgHasNeed(bg, key));
    if (!rows.length) return;
    const query = new URLSearchParams({ show: key });
    for (const [name, value] of Object.entries(filters))
      if (value) query.set(name, value);
    attention.push({
      key,
      tone,
      title: title(rows.length),
      detail: detail(rows),
      href: `/bank-guarantee/register?${query}`,
      resource: "BG Register",
    });
  };
  const add = (count: number, entry: BGAttention) => {
    if (count) attention.push(entry);
  };
  const first = (
    rows: typeof live,
    field: "currentExpiryDate" | "currentClaimExpiryDate",
  ) =>
    formatBgDate(
      rows
        .map((bg) => toBgDate(bg[field]))
        .filter((date): date is Date => date !== null)
        .sort((a, b) => a.getTime() - b.getTime())[0],
    );
  const amountOf = (rows: typeof live) => short(sum(rows, (bg) => bg.base));

  add(claims.open, {
    key: "claims",
    tone: "danger",
    title: `${many(claims.open, "claim")} open`,
    detail: `${short(claims.openAmount)} claimed`,
    href: "/bank-guarantee/register?show=claimed",
    resource: "BG Register",
  });
  need(
    "over",
    "danger",
    (count) => `${many(count, "BG")} past the claim period and not closed`,
    (rows) => `${amountOf(rows)} still counts on the bank limits`,
  );
  const overdrawn = accounts.filter((row) => row.over > 0.01);
  add(overdrawn.length, {
    key: "overdrawn",
    tone: "danger",
    title: `${many(overdrawn.length, "bank limit")} used beyond the sanctioned amount`,
    detail: `${short(sum(overdrawn, (row) => row.over))} over`,
    href: "/bank-guarantee/settings/limits",
    resource: "Settings",
  });
  const lapsed = accounts.filter((row) => (row.validDays ?? 0) < 0);
  const lapsing = accounts.filter(
    (row) =>
      row.validDays !== null && row.validDays >= 0 && row.validDays <= soon,
  );
  add(lapsed.length, {
    key: "lapsed",
    tone: "danger",
    title: `${many(lapsed.length, "bank limit")} past the valid until date`,
    detail: `${short(sum(lapsed, (row) => row.sanctioned))} sanctioned`,
    href: "/bank-guarantee/settings/limits",
    resource: "Settings",
  });
  need(
    "due",
    "warning",
    (count) =>
      `${many(count, "BG expires", "BGs expire")} within ${many(soon, "day")}, no extension asked for`,
    (rows) =>
      `${amountOf(rows)}, ${rows.length === 1 ? "on" : "the first on"} ${first(rows, "currentExpiryDate")}`,
  );
  need(
    "claim",
    "warning",
    (count) =>
      `${many(count, "BG has", "BGs have")} expired with the claim period running`,
    (rows) =>
      `${amountOf(rows)}, ${rows.length === 1 ? "it ends" : "the first ends"} on ${first(rows, "currentClaimExpiryDate")}`,
  );
  need(
    "margin",
    "warning",
    (count) => `${many(count, "BG")} short of margin`,
    () => `${short(margin.short)} short in all`,
  );
  const limitDays = settings.reminders.escalations
    .filter((rule) => rule.waiting === "APPROVAL")
    .map((rule) => rule.afterDays);
  add(asked.waiting, {
    key: "approval",
    tone:
      limitDays.length && asked.longestWait >= Math.min(...limitDays)
        ? "warning"
        : "info",
    title: `${many(asked.waiting, "request")} waiting for approval`,
    detail: `${short(asked.waitingAmount)}, ${asked.longestWait ? `${asked.waiting === 1 ? "for" : "the longest for"} ${many(asked.longestWait, "day")}` : "since today"}`,
    href: "/bank-guarantee/approvals",
    resource: "Pending Approvals",
  });
  add(asked.toIssue, {
    key: "issue",
    tone: asked.late ? "warning" : "info",
    title: `${many(asked.toIssue, "approved request")} not issued yet`,
    detail: `${short(asked.toIssueAmount)}${asked.late ? `, ${asked.late} past the date needed` : ""}`,
    href: "/bank-guarantee/issuance",
    resource: "BG Issuance",
  });
  add(extensions.waiting, {
    key: "extensions",
    tone: "warning",
    title: `${many(extensions.waiting, "extension")} waiting for approval`,
    detail: `${extensions.open} under way in all`,
    href: "/bank-guarantee/approvals",
    resource: "Pending Approvals",
  });
  add(cancellations.waiting, {
    key: "cancellations",
    tone: "warning",
    title: `${many(cancellations.waiting, "cancellation")} waiting for approval`,
    detail: `${cancellations.open} under way in all`,
    href: "/bank-guarantee/approvals",
    resource: "Pending Approvals",
  });
  add(charges.unsettled, {
    key: "charges",
    tone: "warning",
    title: `${many(charges.unsettled, "bank charge")} to settle with the bank`,
    detail:
      charges.difference > 0
        ? `${short(charges.difference)} more than we worked out`
        : charges.difference < 0
          ? `${short(-charges.difference)} less than we worked out`
          : "The amounts agree in all",
    href: "/bank-guarantee/commissions",
    resource: "Commission Reconciliation",
  });
  add(lapsing.length, {
    key: "lapsing",
    tone: "warning",
    title: `${many(lapsing.length, "bank limit")} to renew within ${many(soon, "day")}`,
    detail: `${short(sum(lapsing, (row) => row.sanctioned))} sanctioned`,
    href: "/bank-guarantee/settings/limits",
    resource: "Settings",
  });
  need(
    "unacknowledged",
    "info",
    (count) => `${many(count, "original")} sent and not acknowledged`,
    amountOf,
  );
  need(
    "original",
    "info",
    (count) => `${many(count, "original")} not received from the bank`,
    amountOf,
  );

  return {
    limits,
    register,
    timeLeft,
    expiring,
    flow,
    statuses: group(
      mine,
      (bg) => bg.status,
      (bg) => bg.base,
      bgLabel,
    ).sort((a, b) => b.count - a.count),
    banks: group(
      live,
      (bg) => bg.bankName || "",
      (bg) => bg.base,
    ),
    projects: group(
      live,
      (bg) => bg.projectName || "",
      (bg) => bg.base,
    ),
    beneficiaries: group(
      live,
      (bg) => bg.beneficiaryName || "",
      (bg) => bg.base,
    ),
    purposes: group(
      live,
      (bg) => bg.purpose || "",
      (bg) => bg.base,
      bgLabel,
    ),
    requests: asked,
    extensions,
    claims,
    cancellations,
    originals,
    margin,
    charges,
    documents,
    attention,
  };
}
export type BGDashboardView = ReturnType<typeof bgDashboard>;
