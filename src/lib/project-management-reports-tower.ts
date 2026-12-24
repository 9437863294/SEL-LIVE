/**
 * The Project Management report as figures: what the Reports screen shows, what its Excel file holds
 * and what its printed page carries, all from one list — so the three can never disagree.
 *
 * Each figure knows the registers it is made of. When one of those could not be read, the figure has
 * no value and says so: a failed read shown as 0 is the one mistake a management report cannot make.
 * The same goes for the alerts — an unread indent register makes every requirement look un-indented,
 * so an alert that a missing register could raise wrongly is left out, not shown.
 *
 * Pure (no Firebase, no React): `use-control-tower-summary.ts` does the reading and
 * `calculateProjectControlTower` the arithmetic; this only decides what may be said.
 */

import { formatINR, formatINRCompact } from "./bill-tracking/money.ts";
import type {
  ProjectAttentionSeverity,
  ProjectAttentionTarget,
  ProjectControlTowerSummary,
  ProjectScopeKey,
  ProjectScopeStage,
} from "./project-management-dashboard.ts";

/** Every register the report reads, by the name a person knows it by. */
export const TOWER_REGISTER_NAMES = {
  boqItems: "BOQ",
  indents: "Indents",
  rfqs: "RFQs",
  purchaseOrders: "Purchase Orders",
  mdlDrawings: "Drawing List (MDL)",
  manufacturingClearances: "Manufacturing Clearance",
  inspections: "Inspections",
  mdccRecords: "MDCC",
  dispatchInstructions: "Dispatch Instructions",
  grns: "GRN",
  mvacRecords: "MVAC",
  workOrders: "Work Orders",
  jmcEntries: "JMC",
  subcontractorBills: "Subcontractor Bills",
  workPackages: "Work Packages",
  settings: "General settings",
} as const;
export type TowerRegister = keyof typeof TOWER_REGISTER_NAMES;

export type TowerUnit = "₹" | "%" | "days" | "";

export interface TowerFigure {
  key: string;
  label: string;
  /** Null when it is not known: a register was not read (`missing`), or there is nothing to measure. */
  value: number | null;
  unit: TowerUnit;
  /** What the figure is, or why there is none. Plain text, because it is also printed and exported. */
  note: string;
  /** The registers this figure needs that could not be read. */
  missing: TowerRegister[];
  /** Set only when the figure is a problem, never as decoration. */
  tone?: "danger" | "warning";
}

export interface TowerScope extends TowerFigure {
  scope: ProjectScopeKey;
  /** What the percentage is a share of. */
  basis: string;
  /** The counts behind it: "Drawings 120 · Approved 80". Empty when they were not read. */
  counts: string;
  /** "On track", "3 overdue"… */
  status: string;
  statusTone: ProjectScopeStage["tone"] | "unknown";
}

export interface TowerAlert {
  key: string;
  title: string;
  count: number;
  note: string;
  severity: ProjectAttentionSeverity;
  target: ProjectAttentionTarget;
}

export type TowerFigureSection = "schedule" | "cost" | "engineering" | "procurement" | "supply" | "civil" | "quantity";

export interface TowerReport {
  figures: Record<TowerFigureSection, TowerFigure[]>;
  scopes: TowerScope[];
  attention: TowerAlert[];
  stalled: TowerAlert[];
  /** Everything that could not be read, in the order the report uses it. Empty when it is complete. */
  unread: TowerRegister[];
  /** Of those, the ones each list is drawn from: when any are named, the list may be missing items. */
  unreadFor: { attention: TowerRegister[]; stalled: TowerRegister[] };
}

/** The report's parts, in the order they are read: when, how far, what is wrong, what it costs, why. */
export const TOWER_SECTION_TITLES = {
  schedule: "Schedule and progress",
  scopes: "Progress by scope",
  attention: "Needs attention",
  cost: "Cost",
  engineering: "Design & Engineering",
  procurement: "Procurement",
  supply: "Supply pipeline",
  civil: "Civil",
  stalled: "Waiting too long",
  quantity: "Quantity checks",
} as const;

const SCOPE_NEEDS: Record<ProjectScopeKey, TowerRegister[]> = {
  engineering: ["mdlDrawings"],
  supply: ["purchaseOrders", "grns"],
  civil: ["workOrders", "jmcEntries"],
  erection: ["workPackages"],
};
const OVERALL_NEEDS = Array.from(new Set(Object.values(SCOPE_NEEDS).flat()));

const QUANTITY_NEEDS: TowerRegister[] = [
  "boqItems",
  "indents",
  "purchaseOrders",
  "inspections",
  "dispatchInstructions",
  "grns",
  "mvacRecords",
  "workOrders",
  "jmcEntries",
  "subcontractorBills",
];

const PIPELINE_NEEDS: Record<ProjectControlTowerSummary["supplyPipeline"][number]["key"], TowerRegister[]> = {
  ordered: ["purchaseOrders"],
  mc: ["manufacturingClearances"],
  inspection: ["inspections"],
  mdcc: ["mdccRecords"],
  di: ["dispatchInstructions"],
  grn: ["grns"],
  mvac: ["mvacRecords"],
  billing: ["mvacRecords"],
};

const STALLED_NEEDS: TowerRegister[] = [
  "indents",
  "rfqs",
  "inspections",
  "mdccRecords",
  "dispatchInstructions",
  "mvacRecords",
  "jmcEntries",
  "subcontractorBills",
];
/** Everything but the two registers no alert looks at. The settings only move its limits. */
const ATTENTION_NEEDS: TowerRegister[] = [
  ...QUANTITY_NEEDS,
  "rfqs",
  "mdlDrawings",
  "mdccRecords",
];

/** Alerts that an unread register would raise when nothing is wrong. The rest can only be missed. */
const FALSE_WITHOUT: Record<string, TowerRegister[]> = {
  "boq-empty": ["boqItems"],
  "late-requirements": ["indents"],
  "quantity-mismatch": QUANTITY_NEEDS,
};

/** "A", "A and B", "A, B and C". */
export function inWords(names: readonly string[]): string {
  if (names.length < 2) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

export const towerRegisterNames = (registers: readonly TowerRegister[]): string =>
  inWords(registers.map((register) => TOWER_REGISTER_NAMES[register]));

const grouped = (value: number, digits = 0) =>
  new Intl.NumberFormat("en-IN", { maximumFractionDigits: digits }).format(value);

/** "31 Mar 2027" from "2027-03-31", read as a local date so it never slips a day. */
export function towerDate(iso: string | null | undefined): string {
  const parts = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? "");
  if (!parts) return "";
  const date = new Date(Number(parts[1]), Number(parts[2]) - 1, Number(parts[3]));
  return date.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}

/** "23 Dec 2026, 10:42 am" — when the registers were read. */
export const towerTime = (at: Date): string =>
  at.toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });

/**
 * A figure as it is read. `short` writes a crore or more as "₹1.49 Cr", as every other screen does,
 * for a narrow box; print and tooltips take the whole amount.
 */
export function towerValueText(
  figure: Pick<TowerFigure, "value" | "unit" | "missing">,
  options: { short?: boolean } = {},
): string {
  if (figure.missing.length > 0) return "Not loaded";
  if (figure.value === null) return "—";
  const { value, unit } = figure;
  if (unit === "₹") {
    return options.short && Math.abs(value) >= 10_000_000 ? formatINRCompact(value) : formatINR(Math.round(value));
  }
  if (unit === "%") return `${grouped(value, 1)}%`;
  if (unit === "days") return `${grouped(value)} day${value === 1 ? "" : "s"}`;
  return grouped(value);
}

const plural = (count: number, one: string, many = `${one}s`) => `${grouped(count)} ${count === 1 ? one : many}`;

/** `summary` may have been calculated with unread registers left empty, as long as `failed` names them. */
export function buildTowerReport(
  summary: ProjectControlTowerSummary,
  failed: readonly TowerRegister[] = [],
): TowerReport {
  const unread = (Object.keys(TOWER_REGISTER_NAMES) as TowerRegister[]).filter((name) => failed.includes(name));

  const figure = (
    key: string,
    label: string,
    needs: TowerRegister[],
    value: number | null,
    unit: TowerUnit,
    note: string,
    tone?: TowerFigure["tone"],
  ): TowerFigure => {
    const missing = needs.filter((name) => unread.includes(name));
    return missing.length > 0
      ? { key, label, unit, missing, value: null, note: `Could not read ${towerRegisterNames(missing)}` }
      : { key, label, unit, missing, value, note, ...(tone && value ? { tone } : {}) };
  };

  const { boq, civil, cost, engineering, procurement, quantityIntegrity, schedule } = summary;
  const costNeeds: TowerRegister[] = ["boqItems", "purchaseOrders", "workOrders"];
  const days = schedule.daysRemaining;
  const hasBudget = cost.budgetValue > 0;

  return {
    unread,
    unreadFor: {
      attention: unread.filter((name) => ATTENTION_NEEDS.includes(name)),
      stalled: unread.filter((name) => STALLED_NEEDS.includes(name)),
    },
    figures: {
      schedule: [
        figure(
          "overall",
          "Overall progress",
          OVERALL_NEEDS,
          summary.overallProgressPct,
          "%",
          summary.overallProgressPct === null
            ? "Nothing recorded yet in any scope"
            : "Average of the scopes with something recorded",
        ),
        figure(
          "completion",
          days !== null && days < 0 ? "Past completion" : "Time to completion",
          [],
          days === null ? null : Math.abs(days),
          "days",
          days === null ? "No completion date on the project" : `Planned for ${towerDate(schedule.endDate)}`,
          days !== null && days < 0 ? "danger" : undefined,
        ),
      ],
      cost: [
        figure("boqValue", "BOQ value", ["boqItems"], cost.budgetValue, "₹", plural(boq.itemCount, "BOQ line")),
        figure(
          "poValue",
          "Purchase orders",
          ["purchaseOrders"],
          cost.poCommittedValue,
          "₹",
          `${plural(procurement.livePoCount, "order")} issued or received`,
        ),
        figure(
          "woValue",
          "Work orders",
          ["workOrders"],
          cost.workOrderCommittedValue,
          "₹",
          plural(civil.workOrderCount, "work order"),
        ),
        figure(
          "committed",
          "Total committed",
          ["purchaseOrders", "workOrders"],
          cost.committedValue,
          "₹",
          "Purchase orders and work orders",
        ),
        figure(
          "committedPct",
          "Committed share",
          costNeeds,
          hasBudget ? cost.committedPct : null,
          "%",
          hasBudget ? "Total committed against the BOQ value" : "The BOQ has no value to compare with",
          cost.overBudget ? "danger" : undefined,
        ),
        figure(
          "balance",
          cost.overBudget ? "Over the BOQ value" : "Still to commit",
          costNeeds,
          hasBudget ? Math.abs(cost.varianceValue) : null,
          "₹",
          !hasBudget
            ? "The BOQ has no value to compare with"
            : cost.overBudget
              ? "Total committed less the BOQ value"
              : "BOQ value less total committed",
          cost.overBudget ? "danger" : undefined,
        ),
      ],
      engineering: [
        figure("drawings", "Drawings listed", ["mdlDrawings"], engineering.drawingCount, "", "On the Master Drawing List"),
        figure(
          "drawingsApproved",
          "Approved",
          ["mdlDrawings"],
          engineering.approvedDrawingCount,
          "",
          "Approved, with or without comments",
        ),
        figure(
          "drawingsApprovedPct",
          "Approved share",
          ["mdlDrawings"],
          engineering.drawingCount > 0
            ? Math.round((engineering.approvedDrawingCount / engineering.drawingCount) * 1000) / 10
            : null,
          "%",
          engineering.drawingCount > 0 ? "Approved out of drawings listed" : "No drawings are listed yet",
        ),
        figure(
          "drawingsOverdue",
          "Overdue",
          ["mdlDrawings"],
          engineering.overdueDrawingCount,
          "",
          "Past the planned date and not approved",
          "warning",
        ),
      ],
      procurement: [
        figure("boqLines", "BOQ lines", ["boqItems"], boq.itemCount, "", "On this project's BOQ"),
        figure(
          "surveyed",
          "Lines surveyed",
          ["boqItems"],
          boq.itemCount > 0 ? boq.surveyCoveragePct : null,
          "%",
          boq.itemCount > 0
            ? `${grouped(boq.surveyedCount)} of ${plural(boq.itemCount, "line")}`
            : "The BOQ has no lines yet",
        ),
        figure("openIndents", "Open indents", ["indents"], procurement.openIndentCount, "", "Draft, submitted or approved"),
        figure("openRfqs", "Open RFQs", ["rfqs"], procurement.openRfqCount, "", "Draft, sent or partly awarded"),
        figure(
          "livePos",
          "POs placed",
          ["purchaseOrders"],
          procurement.livePoCount,
          "",
          "Issued or received",
        ),
        figure(
          "overduePos",
          "POs overdue",
          ["purchaseOrders"],
          procurement.overduePoCount,
          "",
          "Past the end date and not received",
          "danger",
        ),
      ],
      supply: summary.supplyPipeline.map((stage) =>
        figure(`stage-${stage.key}`, stage.label, PIPELINE_NEEDS[stage.key], stage.count, "", "BOQ lines"),
      ),
      civil: [
        figure("woCount", "Work orders", ["workOrders"], civil.workOrderCount, "", "Not counting cancelled ones"),
        figure("woAmount", "Work order value", ["workOrders"], civil.workOrderValue, "₹", "Given to subcontractors"),
        figure("executed", "Executed (JMC)", ["jmcEntries"], civil.executedValue, "₹", "At the rates recorded on the JMC"),
        figure("certified", "Certified (JMC)", ["jmcEntries"], civil.certifiedValue, "₹", "Joint measurements certified"),
        figure(
          "openJmc",
          "JMC in workflow",
          ["jmcEntries"],
          civil.openMeasurementCount,
          "",
          `Of ${plural(civil.measurementEntryCount, "entry", "entries")}`,
          "warning",
        ),
        figure(
          "billed",
          "Subcontract bills",
          ["subcontractorBills"],
          civil.subcontractorBilledValue,
          "₹",
          "Not counting rejected and retention bills",
        ),
      ],
      quantity: [
        figure(
          "checked",
          "BOQ lines checked",
          QUANTITY_NEEDS,
          quantityIntegrity.checkedCount,
          "",
          "Each stage compared with the one before it",
        ),
        figure(
          "disagree",
          "Registers disagree",
          QUANTITY_NEEDS,
          quantityIntegrity.criticalCount,
          "",
          "A later stage records more than the one before it",
          "danger",
        ),
        figure(
          "overScope",
          "Over approved scope",
          QUANTITY_NEEDS,
          quantityIntegrity.warningCount,
          "",
          "Indented or ordered beyond the BOQ and its variations",
          "warning",
        ),
      ],
    },
    scopes: summary.scopes.map((stage) => {
      const base = figure(`scope-${stage.key}`, stage.label, SCOPE_NEEDS[stage.key], stage.progressPct, "%", stage.basis);
      const known = base.missing.length === 0;
      const counts = known ? stage.stats.map((stat) => `${stat.label} ${stat.value}`).join(" · ") : "";
      return {
        ...base,
        note: known ? `${stage.basis} · ${counts}` : base.note,
        scope: stage.key,
        basis: stage.basis,
        counts,
        status: known ? stage.statusLabel : "Not known",
        statusTone: known ? stage.tone : "unknown",
      };
    }),
    attention: summary.attention
      .filter((item) => !(FALSE_WITHOUT[item.id] ?? []).some((name) => unread.includes(name)))
      .map(({ id, title, detail, ...item }) => ({ key: id, title, note: detail, ...item })),
    stalled: summary.stalledGates.map((gate) => ({
      key: gate.key,
      title: gate.label,
      count: gate.count,
      note: `Waiting on ${gate.waitingOn} · oldest ${plural(gate.oldestDays, "day")}`,
      severity: "warning" as const,
      target: gate.target,
    })),
  };
}

export interface TowerReportRow {
  section: string;
  figure: string;
  value: number | null;
  unit: TowerUnit;
  text: string;
  note: string;
}

const PRIORITY: Record<ProjectAttentionSeverity, string> = { critical: "Urgent", warning: "Attend to", info: "Note" };

/** The whole report, one figure to a row, in reading order — for Excel and for print. */
export function towerReportRows(report: TowerReport): TowerReportRow[] {
  const figures = (section: TowerFigureSection): TowerReportRow[] =>
    report.figures[section].map((item) => ({
      section: TOWER_SECTION_TITLES[section],
      figure: item.label,
      value: item.value,
      unit: item.unit,
      text: towerValueText(item),
      note: item.note,
    }));
  const alerts = (section: "attention" | "stalled", none: string): TowerReportRow[] => {
    const title = TOWER_SECTION_TITLES[section];
    const unread = report.unreadFor[section];
    const rows: TowerReportRow[] = report[section].map((item) => ({
      section: title,
      figure: item.title,
      value: item.count,
      unit: "",
      text: grouped(item.count),
      note: section === "attention" ? `${PRIORITY[item.severity]}: ${item.note}` : item.note,
    }));
    if (unread.length > 0) {
      const note = `Could not read ${towerRegisterNames(unread)}`;
      rows.push({ section: title, figure: "Not fully checked", value: null, unit: "", text: "Not loaded", note });
    } else if (rows.length === 0) {
      rows.push({ section: title, figure: none, value: 0, unit: "", text: "0", note: "" });
    }
    return rows;
  };

  return [
    ...figures("schedule"),
    ...report.scopes.map((scope) => ({
      section: TOWER_SECTION_TITLES.scopes,
      figure: scope.label,
      value: scope.value,
      unit: scope.unit,
      text: towerValueText(scope),
      note: scope.missing.length > 0 ? scope.note : `${scope.status} · ${scope.note}`,
    })),
    ...alerts("attention", "Nothing needs attention"),
    ...figures("cost"),
    ...figures("engineering"),
    ...figures("procurement"),
    ...figures("supply"),
    ...figures("civil"),
    ...alerts("stalled", "Nothing has waited too long"),
    ...figures("quantity"),
  ];
}
