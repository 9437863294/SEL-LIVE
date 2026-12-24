/**
 * The Excel files of the Baseline and Earned value screens: what each sheet holds, ready for
 * `exportWorkbook`. A figure that could not be worked out leaves its cell empty and says why in the
 * next one, as the screen does — a 0 in a spreadsheet is a number somebody will add up.
 *
 * Pure (no Firebase, no React) so the sheets are unit-testable with `node --test`.
 */

import {
  baselineChangeWords,
  baselineLineLabel,
  baselineValueBasisLabels,
  baselineWindow,
  curveShapeLabels,
  formatPeriodKey,
  isDateKey,
  plannedCurve,
  type BaselineComparison,
  type BaselineLine,
  type ProjectBaseline,
} from "./project-control-baseline.ts";
import { LANE_LABELS, type ActualCost } from "./project-control-cost.ts";
import {
  EVM_FIGURE_KEYS,
  laneEvmFigures,
  type EarnedLine,
  type EvmCurveRow,
  type EvmFigure,
  type EvmFigureKey,
  type EvmPosition,
  type SavedMonthRow,
} from "./project-control-earned-value.ts";
import type { ExcelColumn, ExcelSheet } from "./report-excel.ts";

const MONEY = "#,##,##0.00";
const PERCENT = "0.00";
const DAY = "dd-mmm-yyyy";

const money = (header: string, key: string, width = 18): ExcelColumn => ({ header, key, width, numFmt: MONEY });
const month = (header: string, key: string): ExcelColumn => ({ header, key, width: 12, numFmt: "mmm yyyy" });
const day = (header: string, key: string): ExcelColumn => ({ header, key, width: 14, numFmt: DAY });
const words = (header: string, key: string, width = 20): ExcelColumn => ({ header, key, width });

/** A yyyy-mm-dd date as a cell Excel can sort and count days with; empty when there is none. */
const dayCell = (value: string | null | undefined): Date | "" =>
  isDateKey(value) ? new Date(`${value}T00:00:00Z`) : "";

const monthCell = (periodKey: string): Date => new Date(`${periodKey}-01T00:00:00Z`);

/** The day something was saved, here rather than in Greenwich: from Firestore, or just written. */
const savedOnCell = (value: unknown): Date | "" => {
  const stored = value as { toDate?: () => Date } | null | undefined;
  const moment = value instanceof Date ? value : typeof stored?.toDate === "function" ? stored.toDate() : null;
  return moment && !Number.isNaN(moment.getTime())
    ? new Date(Date.UTC(moment.getFullYear(), moment.getMonth(), moment.getDate()))
    : "";
};

const cell = (value: number | undefined): number | "" => value ?? "";

/** A file name Windows takes: "Approved plan B0 / 765 kV" has a slash in it. */
export const exportFileName = (...parts: string[]): string =>
  `${parts
    .map((part) => part.replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .join(" - ")
    .slice(0, 150)}.xlsx`;

const totalBudget = (lines: readonly BaselineLine[]): number => lines.reduce((sum, line) => sum + line.budgetValue, 0);

/* ── Baseline ───────────────────────────────────────────────────────────────────────────────── */

export function baselineListSheet(baselines: readonly ProjectBaseline[]): ExcelSheet {
  return {
    name: "Baselines",
    columns: [
      words("Baseline", "label", 36),
      words("Kind", "type", 10),
      { header: "Version", key: "version", width: 10 },
      words("Status", "status", 14),
      { header: "Lines", key: "lines", width: 10 },
      money("Budget (₹)", "budget"),
      words("Priced at", "basis", 18),
      day("Planned start", "start"),
      day("Planned finish", "finish"),
      day("In force from", "effectiveFrom"),
      day("Approved on", "approvedOn"),
      words("Approved by", "approvedBy", 24),
      words("Note", "note", 44),
    ],
    rows: baselines.map((baseline) => {
      const window = baselineWindow(baseline.lines);
      return {
        label: baseline.label,
        type: baseline.type,
        version: baseline.version,
        status: baseline.status,
        lines: baseline.lines.length,
        budget: totalBudget(baseline.lines),
        basis: baselineValueBasisLabels[baseline.valueBasis ?? "budget"],
        start: dayCell(window.startDate),
        finish: dayCell(window.endDate),
        effectiveFrom: dayCell(baseline.effectiveFrom),
        approvedOn: dayCell(baseline.approvedOn),
        approvedBy: baseline.approvedByName ?? "",
        note: baseline.note ?? "",
      };
    }),
  };
}

/** One baseline: its lines, and the plan month by month. */
export function baselineSheets(baseline: Pick<ProjectBaseline, "lines">): ExcelSheet[] {
  const bac = totalBudget(baseline.lines);
  return [
    {
      name: "Lines",
      columns: [
        words("Scope", "scope"),
        words("Category", "category", 28),
        words("Measured as", "lane", 14),
        { header: "BOQ lines", key: "items", width: 11 },
        money("BOQ value (₹)", "boqValue"),
        money("Budget (₹)", "budget"),
        { header: "Share of budget (%)", key: "share", width: 18, numFmt: PERCENT },
        day("Planned start", "start"),
        day("Planned finish", "finish"),
        words("Spread", "curve", 16),
        words("Planned % by month", "months", 44),
      ],
      rows: baseline.lines.map((line) => ({
        // A line without the two names still has to be told apart from the others.
        scope: line.scope || (line.category ? "" : baselineLineLabel(line)),
        category: line.category ?? "",
        lane: line.lane ? LANE_LABELS[line.lane] : "",
        items: cell(line.itemCount),
        boqValue: cell(line.boqValue),
        budget: line.budgetValue,
        share: bac > 0 ? Math.round((line.budgetValue / bac) * 10000) / 100 : "",
        start: dayCell(line.plannedStartDate),
        finish: dayCell(line.plannedEndDate),
        curve: curveShapeLabels[line.curveShape],
        months:
          line.curveShape === "manual"
            ? Object.entries(line.manualCurve ?? {})
                .sort(([a], [b]) => a.localeCompare(b))
                .map(([periodKey, pct]) => `${formatPeriodKey(periodKey)} ${pct}%`)
                .join(", ")
            : "",
      })),
    },
    {
      name: "Plan by month",
      columns: [
        day("As of", "date"),
        money("Planned value (₹)", "value"),
        { header: "Planned (%)", key: "pct", width: 14, numFmt: PERCENT },
      ],
      rows: plannedCurve(baseline.lines).map((point) => ({
        date: dayCell(point.date),
        value: point.plannedValue,
        pct: point.plannedPct,
      })),
    },
  ];
}

export function comparisonSheet(fromLabel: string, toLabel: string, comparison: BaselineComparison): ExcelSheet {
  return {
    name: "Comparison",
    columns: [
      words("Line", "label", 36),
      words("What changed", "change", 24),
      money(`Budget, ${fromLabel} (₹)`, "fromBudget", 24),
      money(`Budget, ${toLabel} (₹)`, "toBudget", 24),
      money("Change in budget (₹)", "budgetChange", 20),
      day(`Start, ${fromLabel}`, "fromStart"),
      day(`Start, ${toLabel}`, "toStart"),
      { header: "Start moved (days)", key: "startShift", width: 18 },
      day(`Finish, ${fromLabel}`, "fromFinish"),
      day(`Finish, ${toLabel}`, "toFinish"),
      { header: "Finish moved (days)", key: "endShift", width: 18 },
    ],
    rows: comparison.rows.map((row) => ({
      label: row.label,
      change: baselineChangeWords(row),
      fromBudget: cell(row.from?.budgetValue),
      toBudget: cell(row.to?.budgetValue),
      budgetChange: row.budgetChange,
      fromStart: dayCell(row.from?.plannedStartDate),
      toStart: dayCell(row.to?.plannedStartDate),
      startShift: cell(row.startShiftDays),
      fromFinish: dayCell(row.from?.plannedEndDate),
      toFinish: dayCell(row.to?.plannedEndDate),
      endShift: cell(row.endShiftDays),
    })),
  };
}

/* ── Earned value ───────────────────────────────────────────────────────────────────────────── */

/** The name and the initials planners know each figure by. */
export const EVM_FIGURE_NAMES: Record<EvmFigureKey, { name: string; short: string }> = {
  bac: { name: "Total budget", short: "BAC" },
  pv: { name: "Planned value", short: "PV" },
  ev: { name: "Earned value", short: "EV" },
  ac: { name: "Actual cost", short: "AC" },
  sv: { name: "Schedule variance", short: "SV" },
  cv: { name: "Cost variance", short: "CV" },
  spi: { name: "Schedule index", short: "SPI" },
  cpi: { name: "Cost index", short: "CPI" },
  eac: { name: "Forecast cost", short: "EAC" },
  vac: { name: "Final variance", short: "VAC" },
  tcpi: { name: "Index needed", short: "TCPI" },
  finish: { name: "Forecast finish", short: "Finish" },
};

const LANE_COLUMNS: readonly EvmFigureKey[] = ["bac", "pv", "ev", "ac", "sv", "cv", "spi", "cpi"];

export function earnedValueSheets(input: {
  position: EvmPosition;
  figures: Record<EvmFigureKey, EvmFigure>;
  /** Line by line; empty for a date other than today, whose lines nobody saved. */
  lines: readonly EarnedLine[];
  curve: readonly EvmCurveRow[];
}): ExcelSheet[] {
  const { position, figures, lines, curve } = input;
  const byLane = position.lanes.map((lane) => ({ lane, figures: laneEvmFigures(position, lane) }));
  return [
    {
      name: "Figures",
      columns: [
        words("Figure", "name", 28),
        words("Short name", "short", 12),
        { header: "Value", key: "value", width: 20, numFmt: "#,##,##0.00#" },
        day("Date", "date"),
        words("Why there is no figure", "reason", 70),
      ],
      rows: [
        { name: "As of", short: "", value: "", date: dayCell(position.asOfDate), reason: "" },
        ...EVM_FIGURE_KEYS.map((key) => ({
          name: EVM_FIGURE_NAMES[key].name,
          short: EVM_FIGURE_NAMES[key].short,
          value: cell(figures[key].value),
          date: dayCell(figures[key].date),
          reason: figures[key].reason ?? "",
        })),
      ],
    },
    {
      name: "By scope",
      columns: [
        words("Scope", "lane", 14),
        ...LANE_COLUMNS.map((key) =>
          key === "spi" || key === "cpi"
            ? { header: EVM_FIGURE_NAMES[key].short, key, width: 10, numFmt: PERCENT }
            : money(`${EVM_FIGURE_NAMES[key].name} (₹)`, key, 22),
        ),
      ],
      rows: byLane.map((entry) => ({
        lane: LANE_LABELS[entry.lane.lane],
        ...Object.fromEntries(LANE_COLUMNS.map((key) => [key, cell(entry.figures[key].value)])),
      })),
    },
    ...(lines.length
      ? [
          {
            name: "By line",
            columns: [
              words("Scope", "scope"),
              words("Category", "category", 28),
              words("Measured as", "lane", 14),
              money("Budget (₹)", "budget"),
              { header: "Planned (%)", key: "plannedPct", width: 14, numFmt: PERCENT },
              money("Planned value (₹)", "planned"),
              { header: "Earned (%)", key: "earnedPct", width: 14, numFmt: PERCENT },
              money("Earned value (₹)", "earned"),
              money("Waiting for certification (₹)", "uncertified", 26),
              words("Why it cannot be measured", "problem", 60),
            ],
            rows: lines.map((line) => ({
              scope: line.scope || (line.category ? "" : line.label),
              category: line.category,
              lane: LANE_LABELS[line.lane],
              budget: line.budgetValue,
              plannedPct: line.plannedPct,
              planned: line.plannedValue,
              earnedPct: cell(line.earnedPct),
              earned: cell(line.earnedValue),
              uncertified: line.uncertifiedValue,
              problem: line.problem ?? "",
            })),
          },
        ]
      : []),
    {
      name: "Over time",
      columns: [
        day("As of", "date"),
        money("Planned value (₹)", "planned"),
        money("Earned value (₹)", "earned"),
        money("Actual cost (₹)", "cost"),
        words("Saved as", "saved", 14),
      ],
      rows: curve.map((row) => ({
        date: dayCell(row.id),
        planned: row.planned,
        earned: cell(row.earned),
        cost: cell(row.cost),
        saved: row.savedPeriod ? formatPeriodKey(row.savedPeriod) : row.isToday && row.earned !== undefined ? "Today" : "",
      })),
    },
  ];
}

/** The months saved: the only history earned value has. */
export function savedMonthsSheet(months: readonly SavedMonthRow[]): ExcelSheet {
  return {
    name: "Saved months",
    columns: [
      month("Month", "month"),
      day("Read on", "readOn"),
      words("Measured against", "baseline", 32),
      money("Total budget (₹)", "budget"),
      money("Planned value (₹)", "planned"),
      money("Earned value (₹)", "earned"),
      money("Verified of it (₹)", "verified"),
      money("Actual cost (₹)", "cost"),
      { header: "SPI", key: "spi", width: 10, numFmt: PERCENT },
      { header: "CPI", key: "cpi", width: 10, numFmt: PERCENT },
      words("Saved by", "by", 24),
      day("Saved on", "on"),
    ],
    rows: months.map((saved) => ({
      month: monthCell(saved.periodKey),
      readOn: dayCell(saved.asOfDate),
      baseline: saved.baselineLabel,
      budget: saved.bac,
      planned: saved.pv,
      earned: saved.ev,
      verified: saved.verifiedEv,
      cost: cell(saved.cost),
      spi: cell(saved.spi),
      cpi: cell(saved.cpi),
      by: saved.savedByName ?? "",
      on: savedOnCell(saved.savedAt),
    })),
  };
}

export function actualCostSheet(costs: readonly ActualCost[]): ExcelSheet {
  return {
    name: "Actual cost",
    columns: [
      month("Month", "month"),
      words("Scope", "lane", 14),
      money("Cost (₹)", "amount"),
      words("Note", "note", 60),
      words("Recorded by", "by", 24),
      day("Recorded on", "on"),
    ],
    rows: costs.map((cost) => ({
      month: monthCell(cost.periodKey),
      lane: LANE_LABELS[cost.lane],
      amount: cost.amount,
      note: cost.note,
      by: cost.updatedByName ?? "",
      on: savedOnCell(cost.updatedAt),
    })),
  };
}
