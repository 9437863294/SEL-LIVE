import { reconcileBoqQuantities } from "./boq-quantity-control.ts";
import {
  aggregateMeasurementsByBoqKey,
  aggregateSubcontractorBillsByBoqItem,
  aggregateWorkOrdersByBoqItem,
  civilBoqKeyOfBoqItem,
  readLooseScope,
} from "./civil-execution.ts";
import { isBoqSectionHeader } from "./project-management-boq-columns.ts";
import { storedIndentLines } from "./project-management-indent-workflow.ts";
import { approvedBeyondSurvey } from "./project-management-variations.ts";

type UnknownRecord = Record<string, unknown>;

export type ProjectAttentionSeverity = "critical" | "warning" | "info";

export type ProjectAttentionTarget =
  | "boq"
  | "requirement-planner"
  | "mdl"
  | "purchase-orders"
  | "inspections"
  | "mdcc"
  | "dispatch-instructions"
  | "grn"
  | "mvac"
  | "projects"
  | "civil"
  | "jmc";

/**
 * How long a record may sit in a waiting state before it is reported as stalled. A gate that is
 * merely "open" is normal; one that has been open for a fortnight is somebody forgetting about it,
 * and until now nothing in the module measured the difference.
 */
export const DEFAULT_STALL_DAYS = 14;

/** A gate whose waiting records have aged past the stall threshold, and who they are sitting with. */
export interface ProjectStalledGate {
  key: string;
  label: string;
  /** Who has to act: Client, Vendor, Inspector, or SEL itself. */
  waitingOn: string;
  count: number;
  oldestDays: number;
  target: ProjectAttentionTarget;
}

export interface ProjectAttentionItem {
  id: string;
  severity: ProjectAttentionSeverity;
  title: string;
  detail: string;
  count: number;
  target: ProjectAttentionTarget;
}

/** A dated commitment that has not happened yet. */
export interface ProjectUpcomingItem {
  id: string;
  /** yyyy-mm-dd. */
  date: string;
  /** 0 is today; never negative, since anything past is an attention item, not an upcoming one. */
  daysAway: number;
  title: string;
  detail: string;
  target: ProjectAttentionTarget;
}

/** The four delivery scopes, in the order the work actually happens. */
export type ProjectScopeKey = "engineering" | "supply" | "civil" | "erection";

export interface ProjectScopeStage {
  key: ProjectScopeKey;
  label: string;
  /**
   * null when the scope has nothing recorded yet — deliberately not 0, which would read as
   * "started and achieved nothing" rather than "not started".
   */
  progressPct: number | null;
  /** What the percentage is a ratio of, so a bare number never stands on its own. */
  basis: string;
  /** The two figures behind the percentage. */
  stats: Array<{ label: string; value: string }>;
  tone: "ok" | "warn" | "bad" | "idle";
  statusLabel: string;
}

export interface ProjectControlTowerInput {
  boqItems: UnknownRecord[];
  indents: UnknownRecord[];
  rfqs: UnknownRecord[];
  purchaseOrders: UnknownRecord[];
  mdlDrawings: UnknownRecord[];
  manufacturingClearances: UnknownRecord[];
  inspections: UnknownRecord[];
  mdccRecords: UnknownRecord[];
  dispatchInstructions: UnknownRecord[];
  grns: UnknownRecord[];
  mvacRecords: UnknownRecord[];
  /* --- the project's civil registers: Subcontractors Management's work orders and bills, and
   * the project JMC register (read-only join — see src/lib/civil-execution.ts). Optional so
   * existing callers keep working unchanged. --- */
  workOrders?: UnknownRecord[];
  jmcEntries?: UnknownRecord[];
  /**
   * @deprecated Ignored. Billing Recon's MVAC entries are its own client-billing register and no
   * longer feed Project Management's figures (see src/lib/billing-recon/register.ts).
   */
  mvacEntries?: UnknownRecord[];
  subcontractorBills?: UnknownRecord[];
  /** Civil and Erection work packages (`scopeWorkPackages`) — the only record of erection progress,
   * which otherwise has nothing in this input to measure it by. Optional, like the civil joins. */
  workPackages?: UnknownRecord[];
  leadTimeDays?: number;
  /** Same variation tolerance the Indent screen enforces; used by the quantity roll-up. */
  tolerancePct?: number;
  /** Days a waiting record may age before it is reported as stalled. */
  stallDays?: number;
  /** The PM project's planned completion date (yyyy-mm-dd), when one is recorded. */
  projectEndDate?: string;
  today?: Date;
}

export interface ProjectControlTowerSummary {
  boq: {
    itemCount: number;
    budgetValue: number;
    surveyedCount: number;
    surveyCoveragePct: number;
  };
  procurement: {
    openIndentCount: number;
    openRfqCount: number;
    livePoCount: number;
    committedValue: number;
    overduePoCount: number;
  };
  /**
   * Commitment vs budget — the cost-control view the tower previously lacked. `committedValue`
   * is everything the project has promised to spend — supply POs plus civil subcontract work
   * orders; `budgetValue` is what the BOQ says the work is worth. When commitment crosses budget
   * the project is spending money the contract never priced.
   */
  cost: {
    budgetValue: number;
    committedValue: number;
    poCommittedValue: number;
    workOrderCommittedValue: number;
    /** committed − budget; positive means over-committed. */
    varianceValue: number;
    /** Rounded percentage of budget committed (0 when there is no budget to compare against). */
    committedPct: number;
    overBudget: boolean;
  };
  /** Civil execution, joined from the project's JMC and Subcontractors Management registers. */
  civil: {
    workOrderCount: number;
    workOrderValue: number;
    /** Σ rate × executedQty across non-void JMC measurement entries, at recorded rates. */
    executedValue: number;
    /** Σ rate × certifiedQty across the same entries. */
    certifiedValue: number;
    measurementEntryCount: number;
    /** Measurement entries whose certification workflow has not finished. */
    openMeasurementCount: number;
    /** Σ totalAmount of non-rejected, non-retention subcontractor bills. */
    subcontractorBilledValue: number;
  };
  engineering: {
    drawingCount: number;
    approvedDrawingCount: number;
    overdueDrawingCount: number;
  };
  supplyPipeline: Array<{
    key: "ordered" | "mc" | "inspection" | "mdcc" | "di" | "grn" | "mvac" | "billing";
    label: string;
    count: number;
  }>;
  /** Planned completion vs today — null fields when the mapping has no end date recorded. */
  schedule: {
    endDate: string | null;
    /** Negative once the date has passed. */
    daysRemaining: number | null;
    /** End date passed while procurement or the supply pipeline is still open. */
    overdueWithOpenWork: boolean;
  };
  /** Waiting-state records that have aged past the stall threshold, grouped by gate. */
  stalledGates: ProjectStalledGate[];
  /** BOQ lines whose per-stage quantities disagree (critical) or exceed approved scope (warning),
   * rolled up from reconcileBoqQuantities() across every line — the register-integrity check that
   * previously only ran when someone happened to open a single item's 360° page. */
  quantityIntegrity: {
    checkedCount: number;
    criticalCount: number;
    warningCount: number;
  };
  attention: ProjectAttentionItem[];
  /**
   * The four delivery scopes as a pipeline, each with the ratio it is measured by.
   *
   * The four percentages measure four different things — drawings approved, material delivered,
   * quantity certified, packages progressed — because that is what each scope actually has. They
   * are not interchangeable, which is why every stage carries its `basis` and the two figures
   * behind it rather than a bare percentage.
   */
  scopes: ProjectScopeStage[];
  /** Mean of the scopes that have something recorded; null when none do. */
  overallProgressPct: number | null;
  /** Dated commitments falling due soon, soonest first. */
  upcoming: ProjectUpcomingItem[];
}

const OPEN_INDENT_STATUSES = new Set(["Draft", "Submitted", "Approved"]);
const OPEN_RFQ_STATUSES = new Set(["Draft", "Sent", "Partially Awarded"]);
const LIVE_PO_STATUSES = new Set(["Issued", "Received"]);
const APPROVED_MDL_STATUSES = new Set(["Approved", "Approved with Comments"]);

const ratioPct = (done: number, total: number): number | null =>
  total > 0 ? Math.round((done / total) * 1000) / 10 : null;

const countOf = (value: number) => String(value);

/**
 * The delivery pipeline: each scope's progress, expressed in the terms that scope is actually
 * measured in.
 *
 * Exported for its own tests, and because the honest answer for a scope with nothing recorded is
 * `null` rather than `0` — a rule worth pinning down in one place.
 */
export function buildProjectScopeStages(input: {
  engineering: { drawingCount: number; approvedDrawingCount: number; overdueDrawingCount: number };
  supply: {
    orderedCount: number;
    atSiteCount: number;
    /** Share of the value on order that has been accepted at site. */
    receivedPct: number | null;
    livePoCount: number;
    overduePoCount: number;
  };
  civil: {
    workOrderCount: number;
    workOrderValue: number;
    certifiedValue: number;
    openMeasurementCount: number;
  };
  erection: { packageCount: number; completedCount: number; blockedCount: number; averageProgressPct: number | null };
}): ProjectScopeStage[] {
  const { engineering, supply, civil, erection } = input;

  return [
    {
      key: "engineering",
      label: "Design & Engineering",
      progressPct: ratioPct(engineering.approvedDrawingCount, engineering.drawingCount),
      basis: "Drawings approved out of drawings listed",
      stats: [
        { label: "Drawings", value: countOf(engineering.drawingCount) },
        { label: "Approved", value: countOf(engineering.approvedDrawingCount) },
      ],
      tone:
        engineering.drawingCount === 0
          ? "idle"
          : engineering.overdueDrawingCount > 0
            ? "warn"
            : "ok",
      statusLabel:
        engineering.drawingCount === 0
          ? "Nothing listed"
          : engineering.overdueDrawingCount > 0
            ? `${engineering.overdueDrawingCount} overdue`
            : "On track",
    },
    {
      key: "supply",
      label: "Supply",
      progressPct: supply.receivedPct,
      basis: "Value accepted at site out of the value on order",
      stats: [
        { label: "Live POs", value: countOf(supply.livePoCount) },
        { label: "Lines at site", value: countOf(supply.atSiteCount) },
      ],
      tone:
        supply.orderedCount === 0 ? "idle" : supply.overduePoCount > 0 ? "warn" : "ok",
      statusLabel:
        supply.orderedCount === 0
          ? "Nothing ordered"
          : supply.overduePoCount > 0
            ? `${supply.overduePoCount} delayed`
            : "On track",
    },
    {
      key: "civil",
      label: "Civil",
      // Against what has been subcontracted, not against the BOQ: a work order is the commitment
      // civil execution is actually measured and certified against.
      progressPct: ratioPct(civil.certifiedValue, civil.workOrderValue),
      basis: "Certified value against subcontracted value",
      stats: [
        { label: "Work orders", value: countOf(civil.workOrderCount) },
        { label: "JMCs open", value: countOf(civil.openMeasurementCount) },
      ],
      tone:
        civil.workOrderCount === 0 ? "idle" : civil.openMeasurementCount > 0 ? "warn" : "ok",
      statusLabel:
        civil.workOrderCount === 0
          ? "Not started"
          : civil.openMeasurementCount > 0
            ? `${civil.openMeasurementCount} awaiting certification`
            : "On track",
    },
    {
      key: "erection",
      label: "Erection",
      progressPct: erection.packageCount > 0 ? erection.averageProgressPct : null,
      basis: "Mean progress across erection work packages",
      stats: [
        { label: "Packages", value: countOf(erection.packageCount) },
        { label: "Completed", value: countOf(erection.completedCount) },
      ],
      tone:
        erection.packageCount === 0 ? "idle" : erection.blockedCount > 0 ? "bad" : "ok",
      statusLabel:
        erection.packageCount === 0
          ? "Not started"
          : erection.blockedCount > 0
            ? `${erection.blockedCount} blocked`
            : "On track",
    },
  ];
}

const daysBetween = (fromDate: Date, isoDate: string): number | null => {
  if (typeof isoDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return null;
  const target = new Date(`${isoDate}T00:00:00`);
  if (Number.isNaN(target.getTime())) return null;
  const startOfToday = new Date(fromDate.getFullYear(), fromDate.getMonth(), fromDate.getDate());
  return Math.round((target.getTime() - startOfToday.getTime()) / 86_400_000);
};

/**
 * Dated commitments falling due inside the horizon, soonest first.
 *
 * Deliberately only things the registers actually carry a date for — a PO's delivery date, a
 * drawing's planned approval, a work package's planned finish, a BOQ line's required-at-site date,
 * and the project's own completion. Anything already past is left out: that is a problem to be
 * reported as attention, not a date to look forward to.
 */
export function buildProjectUpcoming(
  input: Pick<
    ProjectControlTowerInput,
    "purchaseOrders" | "mdlDrawings" | "boqItems" | "workPackages" | "projectEndDate"
  >,
  today: Date = new Date(),
  horizonDays = 45,
  limit = 6,
): ProjectUpcomingItem[] {
  const items: ProjectUpcomingItem[] = [];

  const consider = (
    isoDate: unknown,
    build: (date: string, daysAway: number) => ProjectUpcomingItem,
  ) => {
    const date = String(isoDate ?? "");
    const daysAway = daysBetween(today, date);
    if (daysAway === null || daysAway < 0 || daysAway > horizonDays) return;
    items.push(build(date, daysAway));
  };

  for (const po of input.purchaseOrders) {
    if (["Received", "Cancelled"].includes(String(po.status ?? ""))) continue;
    consider(po.endDate, (date, daysAway) => ({
      id: `po-${String(po.id ?? date)}`,
      date,
      daysAway,
      title: `${String(po.poNumber ?? "Purchase order")} delivery due`,
      detail: `Supply · ${String(po.vendorName ?? po.vendor ?? "vendor")}`,
      target: "purchase-orders",
    }));
  }

  for (const drawing of input.mdlDrawings) {
    if (APPROVED_MDL_STATUSES.has(String(drawing.status ?? ""))) continue;
    consider(drawing.plannedEndDate, (date, daysAway) => ({
      id: `mdl-${String(drawing.id ?? date)}`,
      date,
      daysAway,
      title: `${String(drawing.drawingNo ?? drawing.title ?? "Drawing")} approval due`,
      detail: `Design & Engineering · ${String(drawing.status ?? "in progress")}`,
      target: "mdl",
    }));
  }

  for (const workPackage of input.workPackages ?? []) {
    if (String(workPackage.status ?? "") === "Completed") continue;
    consider(workPackage.plannedEndDate, (date, daysAway) => ({
      id: `wp-${String(workPackage.id ?? date)}`,
      date,
      daysAway,
      title: `${String(workPackage.title ?? "Work package")} due`,
      detail: `${String(workPackage.scope ?? "Execution")} · ${String(workPackage.status ?? "")}`,
      target: "civil",
    }));
  }

  for (const item of input.boqItems) {
    consider(item.requiredAtSiteDate, (date, daysAway) => ({
      id: `boq-${String(item.id ?? date)}`,
      date,
      daysAway,
      title: `${String(item["BOQ SL No"] ?? "BOQ line")} required at site`,
      detail: String(item.Description ?? "Material required on site"),
      target: "requirement-planner",
    }));
  }

  consider(input.projectEndDate, (date, daysAway) => ({
    id: "project-completion",
    date,
    daysAway,
    title: "Planned project completion",
    detail: "The contract's own completion date",
    target: "projects",
  }));

  return items
    .sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title))
    .slice(0, limit);
}

/** Mean of the scopes that have something recorded. Scopes with no data do not drag it down. */
export function overallScopeProgress(scopes: readonly ProjectScopeStage[]): number | null {
  const measured = scopes.filter((scope) => scope.progressPct !== null);
  if (measured.length === 0) return null;
  const total = measured.reduce((sum, scope) => sum + (scope.progressPct ?? 0), 0);
  return Math.round((total / measured.length) * 10) / 10;
}

export function projectManagementNumber(value: unknown): number {
  if (typeof value === "number") return Number.isFinite(value) ? value : 0;
  const parsed = Number(String(value ?? "").replace(/[^0-9.-]/g, ""));
  return Number.isFinite(parsed) ? parsed : 0;
}

export function projectBoqValue(item: UnknownRecord): number {
  const storedTotal = projectManagementNumber(item["Total Amount"] ?? item.totalAmount);
  if (storedTotal > 0) return storedTotal;
  const quantity = projectManagementNumber(item.QTY ?? item.Quantity ?? item.quantity);
  const rate = projectManagementNumber(
    item["Budget Price"] ?? item["Unit Rate"] ?? item.Rate ?? item.rate,
  );
  return quantity * rate;
}

const isPastDate = (value: unknown, today: Date): boolean => {
  if (typeof value !== "string" || !value) return false;
  const date = new Date(`${value}T00:00:00`);
  if (Number.isNaN(date.getTime())) return false;
  const startOfToday = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  return date.getTime() < startOfToday.getTime();
};

const isRequirementLate = (
  requiredAtSiteDate: string,
  leadTimeDays: number,
  remainingQty: number,
  today: Date,
): boolean => {
  if (!requiredAtSiteDate || remainingQty <= 0) return false;
  const indentBy = new Date(`${requiredAtSiteDate}T00:00:00`);
  if (Number.isNaN(indentBy.getTime())) return false;
  indentBy.setDate(indentBy.getDate() - leadTimeDays);
  return indentBy.getTime() < new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
};

const recordId = (record: UnknownRecord): string =>
  String(record.id ?? record.boqItemId ?? "").trim();

const uniqueCount = (records: UnknownRecord[], predicate: (record: UnknownRecord) => boolean) =>
  new Set(records.filter(predicate).map(recordId).filter(Boolean)).size;

const sumIndentQtyByBoqItem = (indents: UnknownRecord[]): Map<string, number> => {
  const quantities = new Map<string, number>();
  for (const indent of indents) {
    if (["Rejected", "Cancelled"].includes(String(indent.status ?? ""))) continue;
    for (const item of storedIndentLines(indent)) {
      const boqItemId = String(item.boqItemId ?? "");
      if (!boqItemId) continue;
      quantities.set(
        boqItemId,
        (quantities.get(boqItemId) ?? 0) + projectManagementNumber(item.requestedQty ?? item.qty),
      );
    }
  }
  return quantities;
};

const attentionOrder: Record<ProjectAttentionSeverity, number> = {
  critical: 0,
  warning: 1,
  info: 2,
};

/** Whole days between a yyyy-mm-dd string and today; null when the date is absent or unparsable. */
const daysSince = (value: unknown, today: Date): number | null => {
  if (typeof value !== "string" || !value) return null;
  const date = new Date(`${value.slice(0, 10)}T00:00:00`);
  if (Number.isNaN(date.getTime())) return null;
  const startOfToday = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  return Math.floor((startOfToday.getTime() - date.getTime()) / 86_400_000);
};

/**
 * The waiting states worth ageing, and who each one waits on. A record only counts once it has
 * genuinely left SEL's hands (or is sitting unactioned inside them) AND carries a date to age
 * from — a Requested record with no request date cannot be aged and is skipped rather than
 * guessed at.
 */
const WORKFLOW_WAITING_STATUSES = new Set(["Pending", "In Progress"]);

const STALL_RULES: Array<{
  key: string;
  label: string;
  waitingOn: string;
  source: keyof Pick<
    ProjectControlTowerInput,
    | "indents"
    | "rfqs"
    | "inspections"
    | "mdccRecords"
    | "dispatchInstructions"
    | "mvacRecords"
    | "jmcEntries"
    | "subcontractorBills"
  >;
  target: ProjectAttentionTarget;
  matches: (record: UnknownRecord) => boolean;
  ageFrom: (record: UnknownRecord) => unknown;
}> = [
  {
    key: "indent-approval",
    label: "Indents awaiting approval",
    waitingOn: "SEL approval",
    source: "indents",
    target: "requirement-planner",
    matches: (record) => record.status === "Submitted",
    ageFrom: (record) => record.indentDate,
  },
  {
    key: "rfq-quotes",
    label: "RFQs awaiting quotes",
    waitingOn: "Vendors",
    source: "rfqs",
    target: "purchase-orders",
    matches: (record) => record.status === "Sent",
    ageFrom: (record) => record.rfqDate,
  },
  {
    key: "inspection-visit",
    label: "Inspections awaiting visit",
    waitingOn: "Inspector",
    source: "inspections",
    target: "inspections",
    matches: (record) => record.status === "Requested",
    ageFrom: (record) => record.requestedDate,
  },
  {
    key: "mdcc-issue",
    label: "MDCCs awaiting client issue",
    waitingOn: "Client",
    source: "mdccRecords",
    target: "mdcc",
    matches: (record) => record.status === "Requested",
    ageFrom: (record) => record.requestedDate,
  },
  {
    key: "di-dispatch",
    label: "DIs awaiting vendor dispatch",
    waitingOn: "Vendor",
    source: "dispatchInstructions",
    target: "dispatch-instructions",
    matches: (record) => record.status === "Issued" || record.status === "Acknowledged",
    ageFrom: (record) => record.issuedOn,
  },
  {
    key: "mvac-signature",
    label: "MVACs awaiting client signature",
    waitingOn: "Client",
    source: "mvacRecords",
    target: "mvac",
    matches: (record) => record.status === "Requested",
    ageFrom: (record) => record.requestedDate,
  },
  {
    key: "jmc-certification",
    label: "JMC entries awaiting certification",
    waitingOn: "Certification workflow",
    source: "jmcEntries",
    // Project Management hosts the JMC screens, so this one can land on the log itself.
    // Subcontractor bills still live only in Subcontractors Management, so their rule points at
    // the Civil workspace instead.
    target: "jmc",
    matches: (record) => WORKFLOW_WAITING_STATUSES.has(String(record.status ?? "")),
    ageFrom: (record) => record.jmcDate,
  },
  {
    key: "subcontractor-bill-approval",
    label: "Subcontractor bills in approval",
    waitingOn: "Billing workflow",
    source: "subcontractorBills",
    target: "civil",
    matches: (record) => WORKFLOW_WAITING_STATUSES.has(String(record.status ?? "")),
    ageFrom: (record) => record.billDate,
  },
];

const sumItemQtyByBoqItem = (
  parents: UnknownRecord[],
  isCounted: (parent: UnknownRecord) => boolean,
  qtyOf: (item: UnknownRecord) => number,
): Map<string, number> => {
  const quantities = new Map<string, number>();
  for (const parent of parents) {
    if (!isCounted(parent)) continue;
    const items = Array.isArray(parent.items) ? (parent.items as UnknownRecord[]) : [];
    for (const item of items) {
      const boqItemId = String(item.boqItemId ?? "");
      if (!boqItemId) continue;
      quantities.set(boqItemId, (quantities.get(boqItemId) ?? 0) + qtyOf(item));
    }
  }
  return quantities;
};

/** The approved extra that comes on top of what a line is counted from. */
const approvedExtraOf = (item: UnknownRecord): number =>
  approvedBeyondSurvey(
    projectManagementNumber(item.QTY ?? item.Quantity),
    typeof item.surveyedQty === "number" ? item.surveyedQty : null,
    projectManagementNumber(item.variationApprovedQty),
  );

/**
 * How much of what is on order has been accepted at site, by value. Counted in lines, one box of a
 * hundred delivered on every line read as 100%. A line counts up to what was ordered, so one
 * delivered twice over does not hide another that is missing; with no rates at all, every line
 * weighs the same. Null while nothing is on order.
 */
export function receivedShareOfOrders(
  orders: readonly UnknownRecord[],
  acceptedByBoqItem: ReadonlyMap<string, number>,
): number | null {
  const ordered = new Map<string, { qty: number; value: number }>();
  for (const order of orders) {
    for (const item of Array.isArray(order.items) ? (order.items as UnknownRecord[]) : []) {
      const boqItemId = String(item.boqItemId ?? "");
      const qty = projectManagementNumber(item.qty) - projectManagementNumber(item.cancelledQty);
      if (!boqItemId || qty <= 0) continue;
      const line = ordered.get(boqItemId) ?? { qty: 0, value: 0 };
      line.qty += qty;
      line.value += qty * projectManagementNumber(item.rate);
      ordered.set(boqItemId, line);
    }
  }
  const hasRates = [...ordered.values()].some((line) => line.value > 0);
  let total = 0;
  let received = 0;
  for (const [boqItemId, line] of ordered) {
    const weight = hasRates ? line.value : 1;
    total += weight;
    received += weight * Math.min(1, Math.max(0, (acceptedByBoqItem.get(boqItemId) ?? 0) / line.qty));
  }
  return ratioPct(received, total);
}

/** One-doc-per-boqItemId gate registers → boqItemId → chosen numeric field (undefined when the
 * record hasn't stored one, which reconcileBoqQuantities treats as "not recorded", not zero). */
const gateQtyByBoqItem = (
  records: UnknownRecord[],
  field: string,
): Map<string, number> => {
  const quantities = new Map<string, number>();
  for (const record of records) {
    const boqItemId = String(record.boqItemId ?? record.id ?? "");
    if (!boqItemId) continue;
    const value = record[field];
    if (typeof value === "number" && Number.isFinite(value)) quantities.set(boqItemId, value);
  }
  return quantities;
};

/**
 * Builds the cross-register management summary used by the Project Management landing page.
 * The calculation is deliberately pure so the dashboard can be regression-tested without
 * Firebase and reused later by a scheduled aggregate job when data volumes require it.
 */
export function calculateProjectControlTower(
  input: ProjectControlTowerInput,
): ProjectControlTowerSummary {
  const today = input.today ?? new Date();
  const leadTimeDays = Math.max(0, input.leadTimeDays ?? 45);
  const budgetValue = input.boqItems.reduce((sum, item) => sum + projectBoqValue(item), 0);
  const surveyedCount = input.boqItems.filter((item) => typeof item.surveyedQty === "number").length;
  const committedPurchaseOrders = input.purchaseOrders.filter((po) =>
    LIVE_PO_STATUSES.has(String(po.status ?? "")),
  );
  const overduePurchaseOrders = input.purchaseOrders.filter(
    (po) =>
      !["Received", "Cancelled"].includes(String(po.status ?? "")) &&
      isPastDate(po.endDate, today),
  );
  const overdueDrawings = input.mdlDrawings.filter(
    (drawing) =>
      !APPROVED_MDL_STATUSES.has(String(drawing.status ?? "")) &&
      isPastDate(drawing.plannedEndDate, today),
  );
  const indentQtyByBoqItem = sumIndentQtyByBoqItem(input.indents);
  const lateRequirements = input.boqItems.filter((item) => {
    const requiredAtSiteDate = String(item.requiredAtSiteDate ?? "");
    if (!requiredAtSiteDate) return false;
    const indentedQty = indentQtyByBoqItem.get(recordId(item)) ?? 0;
    const baseQty = projectManagementNumber(item.surveyedQty ?? item.QTY ?? item.Quantity);
    const remainingQty = baseQty + approvedExtraOf(item) - indentedQty;
    return isRequirementLate(requiredAtSiteDate, leadTimeDays, remainingQty, today);
  });
  const failedInspections = input.inspections.filter((record) => record.status === "Failed");
  const blockingPunchItems = input.inspections.filter((record) => {
    const punchItems = Array.isArray(record.punchItems) ? (record.punchItems as UnknownRecord[]) : [];
    return punchItems.some(
      (item) =>
        item.closed !== true && ["Critical", "Major"].includes(String(item.severity ?? "")),
    );
  });
  const mdccAwaitingIssue = input.mdccRecords.filter((record) => record.status === "Requested");
  const diAwaitingDispatch = input.dispatchInstructions.filter(
    (record) => record.status === "Issued" || record.status === "Acknowledged",
  );
  const grnDiscrepancies = input.grns.filter(
    (record) => record.status === "Received with Discrepancy",
  );
  const heldMvac = input.mvacRecords.filter((record) => record.status === "Held");
  const signedNotReleased = input.mvacRecords.filter(
    (record) => record.status === "Signed" && !record.billingReleasedOn,
  );

  /* ---- stalled gates: waiting-state records that have aged past the threshold ---- */
  const stallDays = Math.max(1, input.stallDays ?? DEFAULT_STALL_DAYS);
  const stalledGates: ProjectStalledGate[] = [];
  for (const rule of STALL_RULES) {
    const ages = (input[rule.source] ?? [])
      .filter(rule.matches)
      .map((record) => daysSince(rule.ageFrom(record), today))
      .filter((age): age is number => age != null && age >= stallDays);
    if (ages.length) {
      stalledGates.push({
        key: rule.key,
        label: rule.label,
        waitingOn: rule.waitingOn,
        count: ages.length,
        oldestDays: Math.max(...ages),
        target: rule.target,
      });
    }
  }
  stalledGates.sort((a, b) => b.oldestDays - a.oldestDays);

  /* ---- civil execution: the project JMC register and Subcontractors Management's registers ---- */
  const workOrders = input.workOrders ?? [];
  const measurementEntries = input.jmcEntries ?? [];
  const subcontractorBills = input.subcontractorBills ?? [];
  const workOrderAggByBoqItem = aggregateWorkOrdersByBoqItem(workOrders);
  const measurementAggByBoqKey = aggregateMeasurementsByBoqKey(measurementEntries);
  const subBillAggByBoqItem = aggregateSubcontractorBillsByBoqItem(subcontractorBills);
  const liveWorkOrders = workOrders.filter(
    (workOrder) => !["Cancelled"].includes(String(workOrder.status ?? "")),
  );
  const workOrderValue = liveWorkOrders.reduce(
    (sum, workOrder) => sum + projectManagementNumber(workOrder.totalAmount),
    0,
  );
  const nonVoidMeasurements = measurementEntries.filter(
    (entry) => !["Rejected", "Cancelled"].includes(String(entry.status ?? "")),
  );
  let civilExecutedValue = 0;
  let civilCertifiedValue = 0;
  for (const aggregate of measurementAggByBoqKey.values()) {
    civilExecutedValue += aggregate.executedValue;
    civilCertifiedValue += aggregate.certifiedValue;
  }
  const subcontractorBilledValue = subcontractorBills
    .filter(
      (bill) =>
        !["Rejected", "Cancelled"].includes(String(bill.status ?? "")) &&
        bill.isRetentionBill !== true,
    )
    .reduce((sum, bill) => sum + projectManagementNumber(bill.totalAmount), 0);

  /* ---- quantity integrity: reconcile every BOQ line's ladder, roll up the exceptions ---- */
  const committedPoQtyByBoqItem = sumItemQtyByBoqItem(
    input.purchaseOrders,
    (po) => LIVE_PO_STATUSES.has(String(po.status ?? "")),
    (item) => projectManagementNumber(item.qty),
  );
  const inspectedQtyByBoqItem = gateQtyByBoqItem(input.inspections, "qtyAccepted");
  const dispatchedQtyByBoqItem = gateQtyByBoqItem(input.dispatchInstructions, "dispatchQty");
  const siteAcceptedQtyByBoqItem = gateQtyByBoqItem(input.grns, "acceptedQty");
  const clientAcceptedQtyByBoqItem = gateQtyByBoqItem(input.mvacRecords, "qtyAccepted");
  let quantityCheckedCount = 0;
  let quantityCriticalCount = 0;
  let quantityWarningCount = 0;
  for (const item of input.boqItems) {
    if (isBoqSectionHeader(item as { Unit?: unknown; QTY?: unknown })) continue;
    const boqItemId = recordId(item);
    if (!boqItemId) continue;
    quantityCheckedCount += 1;
    const scope2 = readLooseScope(item, 2).toLowerCase();
    const isCivilLane = scope2 === "civil" || scope2 === "erection";
    const indentedQty = indentQtyByBoqItem.get(boqItemId);
    const orderedQty = committedPoQtyByBoqItem.get(boqItemId);
    const workOrderAgg = isCivilLane ? workOrderAggByBoqItem.get(boqItemId) : undefined;
    const measurementAgg = isCivilLane
      ? measurementAggByBoqKey.get(civilBoqKeyOfBoqItem(item))
      : undefined;
    const subBillAgg = isCivilLane ? subBillAggByBoqItem.get(boqItemId) : undefined;
    const ledger = reconcileBoqQuantities({
      lane: isCivilLane ? "civil" : "supply",
      boqQty: projectManagementNumber(item.QTY ?? item.Quantity),
      surveyedQty: typeof item.surveyedQty === "number" ? item.surveyedQty : undefined,
      indentedQty: indentedQty || undefined,
      orderedQty: orderedQty || undefined,
      inspectedAcceptedQty: inspectedQtyByBoqItem.get(boqItemId),
      dispatchedQty: dispatchedQtyByBoqItem.get(boqItemId),
      siteAcceptedQty: siteAcceptedQtyByBoqItem.get(boqItemId),
      clientAcceptedQty: clientAcceptedQtyByBoqItem.get(boqItemId),
      woOrderedQty: workOrderAgg ? workOrderAgg.orderedQty : undefined,
      executedQty: measurementAgg ? measurementAgg.executedQty : undefined,
      jmcQty: measurementAgg ? measurementAgg.certifiedQty : undefined,
      subcontractorBilledQty: subBillAgg ? subBillAgg.billedQty : undefined,
      approvedVariationQty: approvedExtraOf(item),
      tolerancePct: input.tolerancePct,
    });
    if (ledger.worstSeverity === "critical") quantityCriticalCount += 1;
    else if (ledger.worstSeverity === "warning") quantityWarningCount += 1;
  }

  /* ---- cost: total commitment (supply POs + civil work orders) vs BOQ budget ---- */
  const poCommittedValue = committedPurchaseOrders.reduce(
    (sum, po) => sum + projectManagementNumber(po.totalAmount),
    0,
  );
  const committedValue = poCommittedValue + workOrderValue;
  const overBudget = budgetValue > 0 && committedValue > budgetValue;

  /* ---- schedule: planned completion vs the work still open ---- */
  const openIndentCount = input.indents.filter((indent) =>
    OPEN_INDENT_STATUSES.has(String(indent.status ?? "")),
  ).length;
  const openRfqCount = input.rfqs.filter((rfq) =>
    OPEN_RFQ_STATUSES.has(String(rfq.status ?? "")),
  ).length;
  const daysPastEnd = daysSince(input.projectEndDate, today);
  const hasOpenWork =
    openIndentCount + openRfqCount > 0 ||
    committedPurchaseOrders.some((po) => po.status === "Issued") ||
    signedNotReleased.length > 0 ||
    heldMvac.length > 0;
  const overdueWithOpenWork = daysPastEnd != null && daysPastEnd > 0 && hasOpenWork;

  // Erection has no register in this input other than its work packages, so that is what it is
  // measured by. Civil packages are ignored here: civil is certified through JMC, which is a
  // truer measure than a self-reported percentage.
  const erectionPackages = (input.workPackages ?? []).filter(
    (workPackage) => String(workPackage.scope ?? "") === "Erection",
  );
  const erectionProgressTotal = erectionPackages.reduce(
    (sum, workPackage) => sum + projectManagementNumber(workPackage.progressPct),
    0,
  );
  const orderedLineCount = uniqueCount(
    committedPurchaseOrders.flatMap((po) => (Array.isArray(po.items) ? (po.items as UnknownRecord[]) : [])),
    () => true,
  );
  const atSiteCount = uniqueCount(input.grns, (record) =>
    ["Received Clean", "Received with Discrepancy"].includes(String(record.status ?? "")),
  );
  const scopes = buildProjectScopeStages({
    engineering: {
      drawingCount: input.mdlDrawings.length,
      approvedDrawingCount: input.mdlDrawings.filter((drawing) =>
        APPROVED_MDL_STATUSES.has(String(drawing.status ?? "")),
      ).length,
      overdueDrawingCount: overdueDrawings.length,
    },
    supply: {
      orderedCount: orderedLineCount,
      atSiteCount,
      receivedPct: receivedShareOfOrders(committedPurchaseOrders, siteAcceptedQtyByBoqItem),
      livePoCount: committedPurchaseOrders.length,
      overduePoCount: overduePurchaseOrders.length,
    },
    civil: {
      workOrderCount: liveWorkOrders.length,
      workOrderValue,
      certifiedValue: civilCertifiedValue,
      openMeasurementCount: nonVoidMeasurements.filter((entry) =>
        WORKFLOW_WAITING_STATUSES.has(String(entry.status ?? "")),
      ).length,
    },
    erection: {
      packageCount: erectionPackages.length,
      completedCount: erectionPackages.filter(
        (workPackage) => String(workPackage.status ?? "") === "Completed",
      ).length,
      blockedCount: erectionPackages.filter((workPackage) =>
        ["Blocked", "On Hold"].includes(String(workPackage.status ?? "")),
      ).length,
      averageProgressPct:
        erectionPackages.length > 0
          ? Math.round((erectionProgressTotal / erectionPackages.length) * 10) / 10
          : null,
    },
  });

  const attention: ProjectAttentionItem[] = [];
  const addAttention = (
    count: number,
    item: Omit<ProjectAttentionItem, "count">,
  ) => {
    if (count > 0) attention.push({ ...item, count });
  };

  if (input.boqItems.length === 0) {
    addAttention(1, {
      id: "boq-empty",
      severity: "critical",
      title: "BOQ is missing",
      detail: "Import or add the approved BOQ before commitments are raised.",
      target: "boq",
    });
  }
  addAttention(lateRequirements.length, {
    id: "late-requirements",
    severity: "critical",
    title: "Requirements are already late",
    detail: "Supply items still need indenting after their calculated indent-by date.",
    target: "requirement-planner",
  });
  addAttention(overduePurchaseOrders.length, {
    id: "overdue-purchase-orders",
    severity: "critical",
    title: "Purchase orders are overdue",
    detail: "Open purchase orders have passed their planned completion date.",
    target: "purchase-orders",
  });
  addAttention(failedInspections.length, {
    id: "failed-inspections",
    severity: "critical",
    title: "Inspections have failed",
    detail: "Failed inspections require corrective action before dispatch.",
    target: "inspections",
  });
  addAttention(heldMvac.length, {
    id: "held-mvac",
    severity: "critical",
    title: "Client acceptance is held",
    detail: "Critical MVAC observations are blocking acceptance and billing.",
    target: "mvac",
  });
  addAttention(overdueDrawings.length, {
    id: "overdue-drawings",
    severity: "warning",
    title: "Drawing approvals are overdue",
    detail: "Engineering deliverables have passed their planned end date.",
    target: "mdl",
  });
  addAttention(blockingPunchItems.length, {
    id: "blocking-punch-items",
    severity: "warning",
    title: "Inspection punch items are blocking dispatch",
    detail: "Open critical or major punch items must be closed before MDCC issue.",
    target: "inspections",
  });
  addAttention(mdccAwaitingIssue.length, {
    id: "mdcc-awaiting-issue",
    severity: "warning",
    title: "Dispatch clearances await issue",
    detail: "Inspected material cannot leave the works until its MDCC is issued.",
    target: "mdcc",
  });
  addAttention(diAwaitingDispatch.length, {
    id: "di-awaiting-dispatch",
    severity: "warning",
    title: "Dispatch instructions await dispatch",
    detail: "Issued DIs have not yet been marked dispatched.",
    target: "dispatch-instructions",
  });
  addAttention(grnDiscrepancies.length, {
    id: "grn-discrepancies",
    severity: "warning",
    title: "GRN discrepancies are open",
    detail: "Short, damaged, or rejected quantities need resolution.",
    target: "grn",
  });
  addAttention(signedNotReleased.length, {
    id: "signed-not-released",
    severity: "warning",
    title: "Signed MVACs are not released for billing",
    detail: "Accepted material is ready for the billing hand-off.",
    target: "mvac",
  });
  if (overBudget) {
    addAttention(1, {
      id: "over-committed",
      severity: "critical",
      title: "Commitment exceeds the BOQ value",
      detail: "Purchase orders and work orders together come to more than the BOQ value.",
      target: "purchase-orders",
    });
  }
  if (overdueWithOpenWork) {
    addAttention(1, {
      id: "schedule-overrun",
      severity: "critical",
      title: "Project end date has passed with open work",
      detail: `Planned completion was ${daysPastEnd} day${daysPastEnd === 1 ? "" : "s"} ago and procurement or acceptance is still open.`,
      target: "projects",
    });
  }
  addAttention(quantityCriticalCount, {
    id: "quantity-mismatch",
    severity: "critical",
    title: "Stage quantities disagree",
    detail: "On these BOQ lines a later stage records more than the stage before it.",
    target: "boq",
  });
  addAttention(quantityWarningCount, {
    id: "quantity-over-scope",
    severity: "warning",
    title: "Quantities exceed approved scope",
    detail: "Indented or ordered quantities need a variation order to cover the excess.",
    target: "boq",
  });
  const stalledRecordCount = stalledGates.reduce((sum, gate) => sum + gate.count, 0);
  addAttention(stalledRecordCount, {
    id: "stalled-gates",
    severity: "warning",
    title: `Records stalled beyond ${stallDays} days`,
    detail: "Waiting on somebody for longer than the limit set in General settings.",
    target: stalledGates[0]?.target ?? "boq",
  });

  attention.sort(
    (a, b) => attentionOrder[a.severity] - attentionOrder[b.severity] || b.count - a.count,
  );

  return {
    boq: {
      itemCount: input.boqItems.length,
      budgetValue,
      surveyedCount,
      surveyCoveragePct: input.boqItems.length
        ? Math.round((surveyedCount / input.boqItems.length) * 100)
        : 0,
    },
    procurement: {
      openIndentCount,
      openRfqCount,
      livePoCount: committedPurchaseOrders.length,
      committedValue: poCommittedValue,
      overduePoCount: overduePurchaseOrders.length,
    },
    cost: {
      budgetValue,
      committedValue,
      poCommittedValue,
      workOrderCommittedValue: workOrderValue,
      varianceValue: Math.round((committedValue - budgetValue) * 100) / 100,
      committedPct: budgetValue > 0 ? Math.round((committedValue / budgetValue) * 100) : 0,
      overBudget,
    },
    civil: {
      workOrderCount: liveWorkOrders.length,
      workOrderValue,
      executedValue: Math.round(civilExecutedValue * 100) / 100,
      certifiedValue: Math.round(civilCertifiedValue * 100) / 100,
      measurementEntryCount: nonVoidMeasurements.length,
      openMeasurementCount: nonVoidMeasurements.filter((entry) =>
        WORKFLOW_WAITING_STATUSES.has(String(entry.status ?? "")),
      ).length,
      subcontractorBilledValue,
    },
    engineering: {
      drawingCount: input.mdlDrawings.length,
      approvedDrawingCount: input.mdlDrawings.filter((drawing) =>
        APPROVED_MDL_STATUSES.has(String(drawing.status ?? "")),
      ).length,
      overdueDrawingCount: overdueDrawings.length,
    },
    supplyPipeline: [
      {
        key: "ordered",
        label: "Ordered",
        count: uniqueCount(
          committedPurchaseOrders.flatMap((po) =>
            Array.isArray(po.items) ? (po.items as UnknownRecord[]) : [],
          ),
          () => true,
        ),
      },
      { key: "mc", label: "MC Cleared", count: uniqueCount(input.manufacturingClearances, (r) => r.status === "Cleared") },
      { key: "inspection", label: "Inspected", count: uniqueCount(input.inspections, (r) => ["Passed", "Passed with Punch Items"].includes(String(r.status ?? ""))) },
      { key: "mdcc", label: "Clearance Issued", count: uniqueCount(input.mdccRecords, (r) => r.status === "Issued") },
      { key: "di", label: "Dispatched", count: uniqueCount(input.dispatchInstructions, (r) => r.status === "Dispatched") },
      { key: "grn", label: "At Site", count: uniqueCount(input.grns, (r) => ["Received Clean", "Received with Discrepancy"].includes(String(r.status ?? ""))) },
      { key: "mvac", label: "Client Accepted", count: uniqueCount(input.mvacRecords, (r) => r.status === "Signed") },
      { key: "billing", label: "Billing Released", count: uniqueCount(input.mvacRecords, (r) => Boolean(r.billingReleasedOn)) },
    ],
    schedule: {
      endDate: input.projectEndDate ?? null,
      daysRemaining: daysPastEnd != null ? -daysPastEnd : null,
      overdueWithOpenWork,
    },
    stalledGates,
    quantityIntegrity: {
      checkedCount: quantityCheckedCount,
      criticalCount: quantityCriticalCount,
      warningCount: quantityWarningCount,
    },
    attention,
    scopes,
    overallProgressPct: overallScopeProgress(scopes),
    upcoming: buildProjectUpcoming(input, today),
  };
}
