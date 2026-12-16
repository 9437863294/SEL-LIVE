/**
 * Daily Progress › Reports — the tables whose columns can be shown or hidden (Settings › Columns).
 * Part of `DPR_TABLES` (`project-management-dpr-columns.ts`), which explains the rules.
 *
 * Plant, Lost time, Hindrances and Trades on site are drawn by the same components on Site progress ›
 * Reports, so one setting trims both.
 */

import type { DprTableDef } from "./project-management-dpr-columns.ts";

const where = (tab: string) => `Reports › ${tab}`;

export const DPR_REPORT_TABLES: readonly DprTableDef[] = [
  {
    id: "report-boq-progress",
    label: "BOQ progress by line",
    group: "Reports",
    where: where("BOQ progress"),
    columns: [
      { id: "slNo", label: "SL No", locked: true },
      { id: "line", label: "BOQ line", locked: true },
      { id: "scope", label: "Scope" },
      { id: "unit", label: "Unit" },
      { id: "boqQty", label: "BOQ qty" },
      { id: "planned", label: "Planned" },
      { id: "actual", label: "Actual" },
      { id: "variance", label: "Variance" },
      { id: "achievement", label: "Ach." },
      { id: "status", label: "Status" },
      { id: "toDate", label: "To date" },
      { id: "boqPct", label: "% of BOQ" },
      { id: "balance", label: "Balance" },
      { id: "rate", label: "Rate" },
      { id: "plannedValue", label: "Planned value" },
      { id: "valueDone", label: "Value done" },
      { id: "valueToDate", label: "Value to date" },
      { id: "days", label: "Days" },
      { id: "lastDay", label: "Last day" },
    ],
  },
  {
    id: "report-value-by-scope",
    label: "Value by scope",
    group: "Reports",
    where: where("BOQ progress"),
    columns: [
      { id: "slNo", label: "SL No", locked: true },
      { id: "scope", label: "Scope", locked: true },
      { id: "lines", label: "Lines" },
      { id: "plannedValue", label: "Planned value" },
      { id: "valueDone", label: "Value done" },
      { id: "achieved", label: "Achieved" },
      { id: "valueToDate", label: "Value to date" },
      { id: "boqValue", label: "BOQ value" },
      { id: "boqPct", label: "% of BOQ" },
    ],
  },
  {
    id: "report-projection-vs-progress",
    label: "Projection vs progress",
    group: "Reports",
    where: where("Projection vs progress"),
    columns: [
      { id: "slNo", label: "SL No", locked: true },
      { id: "line", label: "BOQ line", locked: true },
      { id: "scope", label: "Scope" },
      { id: "unit", label: "Unit" },
      { id: "given", label: "Given" },
      { id: "projected", label: "Projected" },
      { id: "done", label: "Done" },
      { id: "overShort", label: "Over / short" },
      { id: "toDo", label: "Still to do" },
      { id: "achievement", label: "Ach." },
      { id: "result", label: "Result" },
      { id: "days", label: "Days" },
      { id: "lastDay", label: "Last worked" },
      { id: "rate", label: "Rate" },
      { id: "projectedValue", label: "Projected value" },
      { id: "valueDone", label: "Value done" },
      { id: "overShortValue", label: "Over / short value" },
      { id: "toDoValue", label: "Still-to-do value" },
      { id: "boqQty", label: "BOQ qty" },
      { id: "toDate", label: "To date" },
      { id: "boqPct", label: "% of BOQ" },
      { id: "boqBalance", label: "BOQ balance" },
    ],
  },
  {
    id: "report-value-trend",
    label: "Value by period",
    group: "Reports",
    where: where("Plan vs actual (Value)"),
    columns: [
      { id: "slNo", label: "SL No", locked: true },
      { id: "period", label: "Period", locked: true },
      { id: "plannedValue", label: "Planned value" },
      { id: "valueDone", label: "Value done" },
      { id: "cumulativePlanned", label: "Cumulative planned" },
      { id: "cumulativeDone", label: "Cumulative done" },
      { id: "pct", label: "%" },
    ],
  },
  {
    id: "report-daily",
    label: "Day by day",
    group: "Reports",
    where: where("Day by day"),
    columns: [
      { id: "slNo", label: "SL No", locked: true },
      { id: "line", label: "BOQ line", locked: true },
      { id: "scope", label: "Scope" },
      { id: "unit", label: "Unit" },
      { id: "total", label: "Total" },
      { id: "value", label: "Value" },
      { id: "days", label: "A column per day" },
    ],
  },
  {
    id: "report-projection-records",
    label: "Projection records",
    group: "Reports",
    where: where("Projection records"),
    columns: [
      { id: "scope", label: "Scope" },
      { id: "period", label: "Period", locked: true },
      { id: "type", label: "Type" },
      { id: "status", label: "Status" },
      { id: "lines", label: "Lines" },
      { id: "worked", label: "Worked" },
      { id: "met", label: "Met" },
      { id: "plannedValue", label: "Planned value" },
      { id: "valueDone", label: "Value done" },
      { id: "achievement", label: "Ach." },
      { id: "revised", label: "Revised" },
      { id: "action", label: "Action", locked: true },
    ],
  },
  {
    id: "report-revisions",
    label: "Revisions",
    group: "Reports",
    where: where("Revisions"),
    columns: [
      { id: "date", label: "Date", locked: true },
      { id: "scope", label: "Scope" },
      { id: "slNo", label: "SL No", locked: true },
      { id: "line", label: "BOQ line", locked: true },
      { id: "unit", label: "Unit" },
      { id: "rev", label: "Rev" },
      { id: "from", label: "From" },
      { id: "to", label: "To" },
      { id: "change", label: "Change" },
      { id: "valueChange", label: "Value change" },
      { id: "period", label: "Period" },
      { id: "reason", label: "Reason" },
      { id: "by", label: "By" },
    ],
  },
  {
    id: "report-forecast",
    label: "Forecast",
    group: "Reports",
    where: where("Forecast"),
    columns: [
      { id: "slNo", label: "SL No", locked: true },
      { id: "line", label: "BOQ line", locked: true },
      { id: "scope", label: "Scope" },
      { id: "unit", label: "Unit" },
      { id: "boqQty", label: "BOQ qty" },
      { id: "done", label: "Done" },
      { id: "balance", label: "Balance" },
      { id: "rate", label: "Rate / day" },
      { id: "days", label: "Days" },
      { id: "planToCome", label: "Plan to come" },
      { id: "notPlanned", label: "Not planned" },
      { id: "plannedFinish", label: "Planned finish" },
      { id: "forecastFinish", label: "Forecast finish" },
      { id: "vsPlan", label: "Vs plan" },
      { id: "vsCompletion", label: "Vs completion" },
      { id: "lastWorked", label: "Last worked" },
      { id: "status", label: "Status" },
    ],
  },
  {
    id: "report-recording",
    label: "Recording",
    group: "Reports",
    where: where("Recording"),
    columns: [
      { id: "date", label: "Date", locked: true },
      { id: "day", label: "Day" },
      { id: "scope", label: "Scope" },
      { id: "sheet", label: "Sheet" },
      { id: "due", label: "Due" },
      { id: "lines", label: "Lines" },
      { id: "manpower", label: "Manpower" },
      { id: "lostTime", label: "Lost time" },
      { id: "preparedBy", label: "Prepared by" },
      { id: "submittedBy", label: "Submitted by" },
      { id: "action", label: "Open / Record", locked: true },
    ],
  },
  {
    id: "report-manpower-trades",
    label: "Trades on site",
    group: "Reports",
    where: "Reports › Manpower (and Site progress › Reports)",
    columns: [
      { id: "trade", label: "Trade", locked: true },
      { id: "manDays", label: "Man-days" },
      { id: "days", label: "Days" },
      { id: "peak", label: "Peak" },
      { id: "avgPerDay", label: "Avg / day" },
    ],
  },
  {
    id: "report-plant",
    label: "Plant & equipment",
    group: "Reports",
    where: "Reports › Plant (and Site progress › Reports)",
    columns: [
      { id: "equipment", label: "Equipment", locked: true },
      { id: "days", label: "Days" },
      { id: "runningHours", label: "Running hrs" },
      { id: "idleHours", label: "Idle hrs" },
      { id: "utilisation", label: "Utilisation" },
    ],
  },
  {
    id: "report-lost-time",
    label: "Lost time",
    group: "Reports",
    where: "Reports › Delays (and Site progress › Reports)",
    columns: [
      { id: "date", label: "Date", locked: true },
      { id: "scope", label: "Scope" },
      { id: "hours", label: "Hours" },
      { id: "weather", label: "Weather" },
      { id: "reason", label: "Reason" },
    ],
  },
  {
    id: "report-hindrances",
    label: "Hindrances",
    group: "Reports",
    where: "Reports › Delays (and Site progress › Reports)",
    columns: [
      { id: "date", label: "Date", locked: true },
      { id: "scope", label: "Scope" },
      { id: "hindrance", label: "Hindrance" },
    ],
  },
];

/**
 * A row that spans (a total, a note) over the columns shown: the columns in order, each run of
 * columns without a cell of their own merged into one `colSpan`. The first run is where a total's
 * label goes. A hidden column is simply not in `visible`, so the spans always add up.
 */
export function dprColumnRuns(
  visible: readonly string[],
  ownCell: (columnId: string) => boolean,
): Array<{ id: string; span: number; own: boolean }> {
  const runs: Array<{ id: string; span: number; own: boolean }> = [];
  for (const id of visible) {
    if (ownCell(id)) {
      runs.push({ id, span: 1, own: true });
      continue;
    }
    const last = runs[runs.length - 1];
    if (last && !last.own) last.span += 1;
    else runs.push({ id, span: 1, own: false });
  }
  return runs;
}
