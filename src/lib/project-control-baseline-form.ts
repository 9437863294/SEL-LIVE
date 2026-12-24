/**
 * The forms a baseline draft is edited with: what was typed, read into what is stored, with what is
 * wrong beside each box.
 *
 * A box is refused only for what cannot be read or cannot be true — letters in an amount, a finish
 * before the start. One left blank is not: a draft is worked on over days, and what is still missing
 * is listed on the page (`baselineFindings`) and stops the approval there.
 *
 * Pure (no Firebase, no React) so the rules are unit-testable with `node --test`.
 */

import {
  BASELINE_TYPES,
  baselineLineLabel,
  changeBaselineLine,
  formatPeriodKey,
  isDateKey,
  manualCurvePeriods,
  resolveActiveBaseline,
  sortBaselines,
  type BaselineComparison,
  type BaselineCompareRow,
  type BaselineFinding,
  type BaselineLine,
  type BaselineLineChanges,
  type BaselineStatus,
  type BaselineType,
  type CurveShape,
  type ProjectBaseline,
} from "./project-control-baseline.ts";
import { TYPED_NUMBER, parseAmount, typedAmount } from "./project-control-cost.ts";
import type { ExecutionLane } from "./project-control-progress.ts";

/* ── One line ───────────────────────────────────────────────────────────────────────────────── */

export interface LineForm {
  budget: string;
  start: string;
  end: string;
  curveShape: CurveShape;
  /** Month → what was typed for it. */
  months: Record<string, string>;
}

export interface LineFormErrors {
  budget?: string;
  start?: string;
  end?: string;
  months: Record<string, string>;
}

const AMOUNT_HINT = "Enter an amount in rupees, such as 12,50,000.";

export const lineForm = (line: BaselineLine): LineForm => ({
  budget: line.budgetValue ? typedAmount(line.budgetValue) : "",
  start: line.plannedStartDate,
  end: line.plannedEndDate,
  curveShape: line.curveShape,
  months: Object.fromEntries(Object.entries(line.manualCurve ?? {}).map(([periodKey, pct]) => [periodKey, String(pct)])),
});

/** A percentage as typed: "62.5" or "62.5%". `null` for blank, `NaN` for what is not one. */
export function parsePercent(value: string): number | null {
  const cleaned = value.replace(/[%\s]/g, "");
  if (!cleaned) return null;
  return TYPED_NUMBER.test(cleaned) ? Number(cleaned) : NaN;
}

/** What is wrong with one date. A year still being typed reads as the year 202. */
function dateError(date: string): string | undefined {
  if (!date) return undefined;
  if (!isDateKey(date)) return "Enter a real date.";
  return date < "2000-01-01" || date > "2100-12-31" ? "Check the year." : undefined;
}

function dateErrors(start: string, end: string): Pick<LineFormErrors, "start" | "end"> {
  const startError = dateError(start);
  const endError = dateError(end);
  if (startError || endError) {
    return { ...(startError ? { start: startError } : {}), ...(endError ? { end: endError } : {}) };
  }
  return start && end && end < start ? { end: "The finish cannot be before the start." } : {};
}

/** The months a line can be planned by; none while its dates are missing or wrong. */
export const lineFormMonths = (form: Pick<LineForm, "start" | "end">): string[] =>
  Object.keys(dateErrors(form.start, form.end)).length
    ? []
    : manualCurvePeriods({ plannedStartDate: form.start, plannedEndDate: form.end });

/** Months typed for a line, for the months inside its dates; the rest are neither read nor complained of. */
function readMonths(form: LineForm): { curve: Record<string, number>; errors: Record<string, string> } {
  const curve: Record<string, number> = {};
  const errors: Record<string, string> = {};
  let highest = 0;
  let highestMonth = "";
  for (const periodKey of lineFormMonths(form)) {
    const pct = parsePercent(form.months[periodKey] ?? "");
    if (pct === null) continue;
    if (Number.isNaN(pct) || pct > 100) {
      errors[periodKey] = "Enter 0 to 100.";
      continue;
    }
    if (pct < highest) errors[periodKey] = `Lower than ${formatPeriodKey(highestMonth)}.`;
    else {
      highest = pct;
      highestMonth = periodKey;
    }
    curve[periodKey] = pct;
  }
  return { curve, errors };
}

/** The changes a form makes to its line, and what is wrong with it. */
export function readLineForm(form: LineForm): { changes: BaselineLineChanges; errors: LineFormErrors } {
  const budget = parseAmount(form.budget);
  const { curve, errors: months } = form.curveShape === "manual" ? readMonths(form) : { curve: {}, errors: {} };
  return {
    changes: {
      budgetValue: budget ?? 0,
      plannedStartDate: form.start,
      plannedEndDate: form.end,
      curveShape: form.curveShape,
      ...(form.curveShape === "manual" ? { manualCurve: curve } : {}),
    },
    errors: {
      ...(Number.isNaN(budget) ? { budget: AMOUNT_HINT } : {}),
      ...dateErrors(form.start, form.end),
      months,
    },
  };
}

export const hasLineFormErrors = (errors: LineFormErrors): boolean =>
  Boolean(errors.budget || errors.start || errors.end) || Object.keys(errors.months).length > 0;

const sameLine = (a: BaselineLine, b: BaselineLine): boolean =>
  a.budgetValue === b.budgetValue &&
  a.plannedStartDate === b.plannedStartDate &&
  a.plannedEndDate === b.plannedEndDate &&
  a.curveShape === b.curveShape &&
  JSON.stringify(Object.entries(a.manualCurve ?? {}).sort()) === JSON.stringify(Object.entries(b.manualCurve ?? {}).sort());

/**
 * The lines with one of them changed. The very same list when nothing is different, which is how the
 * page knows whether there is anything to save.
 */
export function changeLine(
  lines: readonly BaselineLine[],
  controlAccountId: string,
  changes: BaselineLineChanges,
): readonly BaselineLine[] {
  const index = lines.findIndex((line) => line.controlAccountId === controlAccountId);
  if (index < 0) return lines;
  const next = changeBaselineLine(lines[index], changes);
  return sameLine(next, lines[index]) ? lines : lines.map((line, position) => (position === index ? next : line));
}

/* ── Many lines at once ─────────────────────────────────────────────────────────────────────── */

/** Which lines a set of dates is for. */
export interface BulkDatesForm {
  lane: ExecutionLane | "all";
  /** Leave alone the lines that have both dates already. */
  onlyUndated: boolean;
  start: string;
  end: string;
  /** Empty keeps each line's own. */
  curveShape: CurveShape | "";
}

export const bulkDatesFor = (line: BaselineLine, form: Pick<BulkDatesForm, "lane" | "onlyUndated">): boolean =>
  (form.lane === "all" || (line.lane ?? "supply") === form.lane) &&
  !(form.onlyUndated && line.plannedStartDate && line.plannedEndDate);

/** What is wrong with the form; a date left blank is not, since each line keeps its own. */
export function validateBulkDates(
  form: BulkDatesForm,
  lines: readonly BaselineLine[],
): Partial<Record<"start" | "end" | "lines", string>> {
  const errors: Partial<Record<"start" | "end" | "lines", string>> = dateErrors(form.start, form.end);
  if (!form.start && !form.end && !form.curveShape) errors.start = "Enter a start, a finish or a spread to set.";
  const reached = lines.filter((line) => bulkDatesFor(line, form));
  if (!reached.length) errors.lines = "No line is reached by this choice.";
  else if (!errors.start && !errors.end) {
    // One date alone can end up on the wrong side of the other one a line already has.
    const reversed = reached.filter((line) => {
      const start = form.start || line.plannedStartDate;
      const end = form.end || line.plannedEndDate;
      return Boolean(start && end && end < start);
    }).length;
    if (reversed) {
      errors[form.end ? "end" : "start"] =
        `${reversed === 1 ? "1 line" : `${reversed} lines`} would finish before ${reversed === 1 ? "it starts" : "they start"}.`;
    }
  }
  return errors;
}

export const applyBulkDates = (lines: readonly BaselineLine[], form: BulkDatesForm): readonly BaselineLine[] =>
  lines.reduce<readonly BaselineLine[]>(
    (all, line) =>
      bulkDatesFor(line, form)
        ? changeLine(all, line.controlAccountId, {
            ...(form.start ? { plannedStartDate: form.start } : {}),
            ...(form.end ? { plannedEndDate: form.end } : {}),
            ...(form.curveShape ? { curveShape: form.curveShape } : {}),
          })
        : all,
    lines,
  );

/* ── The table of lines ─────────────────────────────────────────────────────────────────────── */

export const LINE_SORTS = {
  boq: "BOQ order",
  budget: "Largest budget",
  start: "Earliest start",
  finish: "Latest finish",
} as const;
export type LineSort = keyof typeof LINE_SORTS;

export interface LineFilters {
  search: string;
  lane: ExecutionLane | "all";
  /** Every line, those with anything to put right, or those of one finding. */
  show: "all" | "attention" | BaselineFinding["key"];
  sort: LineSort;
}

export const NO_LINE_FILTERS: LineFilters = { search: "", lane: "all", show: "all", sort: "boq" };

export interface BaselineLineRow {
  id: string;
  line: BaselineLine;
  /** Its part of the whole budget, in percent. */
  share: number;
  /** What there is to put right in it. */
  findings: ReadonlyArray<BaselineFinding["key"]>;
}

/** The lines to show. A line without a date comes last when they are sorted by one. */
export function baselineLineRows(
  lines: readonly BaselineLine[],
  findings: readonly BaselineFinding[],
  filters: LineFilters,
): BaselineLineRow[] {
  const total = lines.reduce((sum, line) => sum + line.budgetValue, 0);
  const words = wordsOf(filters.search);
  const rows = lines
    .map((line): BaselineLineRow => ({
      id: line.controlAccountId,
      line,
      share: total > 0 ? Math.round((line.budgetValue / total) * 10000) / 100 : 0,
      findings: findings
        .filter((finding) => finding.lineIds.includes(line.controlAccountId))
        .map((finding) => finding.key),
    }))
    .filter(({ line, findings: found }) => {
      if (filters.lane !== "all" && (line.lane ?? "supply") !== filters.lane) return false;
      if (filters.show === "attention" && !found.length) return false;
      if (filters.show !== "all" && filters.show !== "attention" && !found.includes(filters.show)) return false;
      const text = `${baselineLineLabel(line)} ${line.scope ?? ""} ${line.category ?? ""}`.toLowerCase();
      return words.every((word) => text.includes(word));
    });
  if (filters.sort === "budget") return rows.sort((a, b) => b.line.budgetValue - a.line.budgetValue);
  if (filters.sort === "start") {
    return rows.sort((a, b) => (a.line.plannedStartDate || "9999").localeCompare(b.line.plannedStartDate || "9999"));
  }
  if (filters.sort === "finish") return rows.sort((a, b) => b.line.plannedEndDate.localeCompare(a.line.plannedEndDate));
  return rows;
}

/* ── Lists of baselines ─────────────────────────────────────────────────────────────────────── */

const wordsOf = (search: string): string[] => search.toLowerCase().split(/\s+/).filter(Boolean);

export interface BaselineFilters {
  search: string;
  status: BaselineStatus | "all";
}

/** The baselines to list, newest version first. */
export function baselineRows(baselines: readonly ProjectBaseline[], filters: BaselineFilters): ProjectBaseline[] {
  const words = wordsOf(filters.search);
  return sortBaselines(baselines)
    .reverse()
    .filter((baseline) => {
      if (filters.status !== "all" && baseline.status !== filters.status) return false;
      const text = [baseline.label, BASELINE_TYPE_NAMES[baseline.type], baseline.note, baseline.approvedByName]
        .join(" ")
        .toLowerCase();
      return words.every((word) => text.includes(word));
    });
}

export interface ComparisonChoice {
  from: ProjectBaseline;
  to: ProjectBaseline;
}

/**
 * Which two baselines to set side by side. The ones asked for, as far as they exist; otherwise the
 * newest one, against the plan in force, or — when it is the plan in force — against the approved
 * plan before it. `null` with fewer than two baselines.
 */
export function chooseComparison(
  baselines: readonly ProjectBaseline[],
  fromId: string,
  toId: string,
): ComparisonChoice | null {
  const newestFirst = sortBaselines(baselines).reverse();
  if (newestFirst.length < 2) return null;
  const asked = (id: string) => newestFirst.find((baseline) => baseline.id === id);
  const other = (taken: ProjectBaseline | undefined): ProjectBaseline => {
    const free = newestFirst.filter((baseline) => baseline.id !== taken?.id);
    const active = resolveActiveBaseline(free);
    const plans = free.filter((baseline) => baseline.status !== "Draft" && baseline.type !== "Tender");
    return active ?? plans[0] ?? free[0];
  };
  const from = asked(fromId);
  const to = asked(toId) ?? (from?.id === newestFirst[0].id ? other(from) : newestFirst[0]);
  return { from: from && from.id !== to.id ? from : other(to), to };
}

/** A comparison's rows, by name and, when asked, without those where nothing changed. */
export function comparisonRows(
  comparison: BaselineComparison,
  filters: { search: string; onlyChanged: boolean },
): BaselineCompareRow[] {
  const words = wordsOf(filters.search);
  return comparison.rows.filter(
    (row) =>
      !(filters.onlyChanged && row.change === "same") && words.every((word) => row.label.toLowerCase().includes(word)),
  );
}

/* ── The baseline itself ────────────────────────────────────────────────────────────────────── */

export const BASELINE_TYPE_NAMES: Record<BaselineType, string> = Object.fromEntries(
  BASELINE_TYPES.map((type) => [
    type,
    type === "Tender" ? "Tender price" : type === "B0" ? "B0, the first plan" : `${type}, re-plan ${type.slice(1)}`,
  ]),
) as Record<BaselineType, string>;

/** A name to start from, for the kind chosen. */
export const suggestBaselineLabel = (type: BaselineType): string =>
  type === "Tender" ? "Tender price" : type === "B0" ? "Approved plan B0" : `Revised plan ${type}`;

export const MAX_BASELINE_LABEL = 80;

/** What is wrong with a baseline's name; another baseline of the same name could not be told from it. */
export function validateBaselineLabel(label: string, others: ReadonlyArray<{ label: string }>): string | undefined {
  const name = label.trim();
  if (!name) return "Give this baseline a name.";
  if (name.length > MAX_BASELINE_LABEL) return `Keep the name to ${MAX_BASELINE_LABEL} letters.`;
  return others.some((other) => other.label.trim().toLowerCase() === name.toLowerCase())
    ? "Another baseline has this name."
    : undefined;
}
