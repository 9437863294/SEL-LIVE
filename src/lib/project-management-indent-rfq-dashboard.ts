/**
 * What the Indent and RFQ dashboards count. The rules are the registers' and the stage pages' own, so
 * a figure and the list it opens agree.
 *
 * Pure (no Firebase, no React) so the counting stays unit-testable.
 */

import {
  canActOnIndent,
  isLegacyIndent,
  type IndentStatus,
} from "./project-management-indent-workflow.ts";
import { timestampMillis, type IndentRecord } from "./project-management-indent-register.ts";
import { wentToVendors } from "./project-management-rfq-closing.ts";
import {
  awardedItems,
  awardedValue,
  awardsWithoutOrder,
  isAwardInApproval,
  isQuoteOverdue,
  type RfqRecord,
} from "./project-management-rfq-register.ts";
import { canActOnRfqAward, type RfqAwardApproval } from "./project-management-rfq-workflow.ts";
import type { RfqStatus } from "./rfq.ts";

/** One month of the charts. */
export interface DashboardMonth {
  /** `2026-12`. */
  key: string;
  label: string;
  /** Records dated in the month. */
  count: number;
  /** What those records come to, in rupees. */
  value: number;
}

/** The last `count` months, the one `today` falls in last. */
export function recentMonths(today: string, count = 6): DashboardMonth[] {
  const [year, month] = today.split("-").map(Number);
  return Array.from({ length: count }, (_, index) => {
    const first = new Date(year, month - count + index, 1);
    return {
      key: `${first.getFullYear()}-${String(first.getMonth() + 1).padStart(2, "0")}`,
      label: first.toLocaleDateString("en-IN", { month: "short" }),
      count: 0,
      value: 0,
    };
  });
}

/** What waits for approval, and where. */
export interface StageLoad {
  /** One entry for each configured stage, in order. */
  byStage: Array<{ waiting: number; sentBack: number }>;
  /** At a stage that is no longer configured, so on no stage page. */
  stranded: number;
  /** Nobody can act on them: the stage had no approver when they reached it. */
  unassigned: number;
  pastDeadline: number;
  /** Waiting for the person looking. */
  mine: number;
}

interface Routed {
  currentStepIndex?: number;
  assignees?: string[];
  deadline?: unknown;
}

function stageLoad<T extends Routed>(
  records: readonly T[],
  rules: { stageCount: number; now: number; isSentBack: (record: T) => boolean; isMine: (record: T) => boolean },
): StageLoad {
  const load: StageLoad = {
    byStage: Array.from({ length: rules.stageCount }, () => ({ waiting: 0, sentBack: 0 })),
    stranded: 0,
    unassigned: 0,
    pastDeadline: 0,
    mine: 0,
  };
  for (const record of records) {
    const stage = load.byStage[record.currentStepIndex ?? -1];
    if (rules.isSentBack(record)) {
      if (stage) stage.sentBack += 1;
      continue;
    }
    if (stage) stage.waiting += 1;
    else load.stranded += 1;
    if (!record.assignees?.length) load.unassigned += 1;
    if (rules.isMine(record)) load.mine += 1;
    const due = timestampMillis(record.deadline);
    if (due && due < rules.now) load.pastDeadline += 1;
  }
  return load;
}

/** The person looking, the stages as configured, and the moment the records were read. */
export interface DashboardReader {
  userId: string;
  stageCount: number;
  /** `YYYY-MM-DD`. */
  today: string;
  now: number;
}

/* ── Indents ────────────────────────────────────────────────────────────────────────────────── */

export interface IndentDashboard {
  total: number;
  lineItems: number;
  byStatus: Record<IndentStatus, number>;
  /** Drafts from before the approval workflow: they count as approved and are never submitted. */
  legacyDrafts: number;
  /** Drafts a reviewer sent back. */
  sentBack: number;
  approvedValue: number;
  inApprovalValue: number;
  approval: StageLoad;
  /** Not approved, though the material is asked for within a week, and how many of those are already late. */
  neededSoon: number;
  neededPast: number;
  approvedThisMonth: number;
  approvedValueThisMonth: number;
  /** By indent date. Rejected and cancelled indents are counted but add no value. */
  months: DashboardMonth[];
}

const NEEDED_SOON_DAYS = 7;
const daysAfter = (isoDate: string, days: number): string =>
  new Date(Date.parse(isoDate) + days * 86_400_000).toISOString().slice(0, 10);

const monthKeyOf = (milliseconds: number): string => {
  const date = new Date(milliseconds);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
};

export function summariseIndents(indents: readonly IndentRecord[], reader: DashboardReader): IndentDashboard {
  const summary: IndentDashboard = {
    total: indents.length,
    lineItems: 0,
    byStatus: { Draft: 0, Submitted: 0, Approved: 0, Rejected: 0, Cancelled: 0 },
    legacyDrafts: 0,
    sentBack: 0,
    approvedValue: 0,
    inApprovalValue: 0,
    approval: stageLoad(
      indents.filter((indent) => indent.status === "Submitted"),
      {
        stageCount: reader.stageCount,
        now: reader.now,
        isSentBack: () => false,
        isMine: (indent) => canActOnIndent(indent, reader.userId),
      },
    ),
    neededSoon: 0,
    neededPast: 0,
    approvedThisMonth: 0,
    approvedValueThisMonth: 0,
    months: recentMonths(reader.today),
  };
  const soon = daysAfter(reader.today, NEEDED_SOON_DAYS);

  for (const indent of indents) {
    summary.lineItems += indent.items.length;
    if (indent.status in summary.byStatus) summary.byStatus[indent.status] += 1;

    const isDraft = indent.status === "Draft";
    if (isDraft && isLegacyIndent(indent)) summary.legacyDrafts += 1;
    if (isDraft && indent.actionLogs?.some((entry) => entry.action === "Needs Correction")) summary.sentBack += 1;
    if (indent.status === "Submitted") summary.inApprovalValue += indent.totalAmount;
    if (indent.status === "Approved") {
      summary.approvedValue += indent.totalAmount;
      const approvedAt = timestampMillis(indent.approvedAt);
      if (approvedAt && monthKeyOf(approvedAt) === reader.today.slice(0, 7)) {
        summary.approvedThisMonth += 1;
        summary.approvedValueThisMonth += indent.totalAmount;
      }
    }

    const isUndecided = indent.status === "Submitted" || (isDraft && !isLegacyIndent(indent));
    if (isUndecided && indent.requiredDate && indent.requiredDate <= soon) {
      summary.neededSoon += 1;
      if (indent.requiredDate < reader.today) summary.neededPast += 1;
    }

    const month = summary.months.find((entry) => entry.key === indent.indentDate.slice(0, 7));
    if (month) {
      month.count += 1;
      if (indent.status !== "Rejected" && indent.status !== "Cancelled") month.value += indent.totalAmount;
    }
  }
  return summary;
}

/* ── RFQs ───────────────────────────────────────────────────────────────────────────────────── */

export interface RfqDashboard {
  total: number;
  /** Vendors asked, over the RFQs that have gone out. */
  invitations: number;
  byStatus: Record<RfqStatus, number>;
  /** With the vendors past the date they were given. */
  quotesOverdue: number;
  awardedItems: number;
  awardedValue: number;
  approval: StageLoad;
  requestsInApproval: number;
  inApprovalValue: number;
  requestsSentBack: number;
  requestsApproved: number;
  approvedValue: number;
  requestsRejected: number;
  /** Approved, but the purchase order was not made. */
  withoutOrder: RfqAwardApproval[];
  /** By RFQ date, with what the RFQs of that month have been awarded for so far. */
  months: DashboardMonth[];
}

export function summariseRfqs(
  rfqs: readonly RfqRecord[],
  awards: readonly RfqAwardApproval[],
  reader: DashboardReader,
): RfqDashboard {
  const valueOf = (requests: readonly RfqAwardApproval[]) =>
    requests.reduce((sum, award) => sum + award.totalAmount, 0);
  const inApproval = awards.filter(isAwardInApproval);
  const sentBack = awards.filter((award) => award.status === "Needs Correction");
  const approved = awards.filter((award) => award.status === "Approved");

  const summary: RfqDashboard = {
    total: rfqs.length,
    invitations: 0,
    byStatus: { Draft: 0, Sent: 0, "Partially Awarded": 0, Awarded: 0, Closed: 0, Cancelled: 0 },
    quotesOverdue: 0,
    awardedItems: 0,
    awardedValue: 0,
    approval: stageLoad([...inApproval, ...sentBack], {
      stageCount: reader.stageCount,
      now: reader.now,
      isSentBack: (award) => award.status === "Needs Correction",
      isMine: (award) => canActOnRfqAward(award, reader.userId),
    }),
    requestsInApproval: inApproval.length,
    inApprovalValue: valueOf(inApproval),
    requestsSentBack: sentBack.length,
    requestsApproved: approved.length,
    approvedValue: valueOf(approved),
    requestsRejected: awards.filter((award) => award.status === "Rejected").length,
    withoutOrder: awardsWithoutOrder(awards, rfqs),
    months: recentMonths(reader.today),
  };

  for (const rfq of rfqs) {
    if (rfq.status in summary.byStatus) summary.byStatus[rfq.status] += 1;
    if (wentToVendors(rfq)) summary.invitations += rfq.vendorIds.length;
    if (isQuoteOverdue(rfq, reader.today)) summary.quotesOverdue += 1;
    const value = awardedValue(rfq);
    summary.awardedItems += awardedItems(rfq).length;
    summary.awardedValue += value;
    const month = summary.months.find((entry) => entry.key === rfq.rfqDate.slice(0, 7));
    if (month) {
      month.count += 1;
      month.value += value;
    }
  }
  return summary;
}
