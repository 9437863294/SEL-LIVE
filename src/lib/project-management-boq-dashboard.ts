/**
 * What the BOQ dashboard counts: the lines and their value and budget, by scope, and where the value
 * sits (by a column of the BOQ, or by how few lines hold most of it).
 *
 * Pure (no Firebase, no React) so the counting stays unit-testable. A value that no line stores is
 * never made up: it is left out and counted as such.
 */

import { isBoqSectionHeader } from "./project-management-boq-columns.ts";
import { boqNumber, boqScopeKey } from "./project-management-boq-register.ts";
import { boqLineValues } from "./project-management-boq-subitems.ts";

export type BoqRow = Record<string, unknown>;

/** The lanes a BOQ line's `Scope 2` names, plus everything else (blank or another word). */
export const SCOPE_LANES = ["supply", "civil", "erection", "other"] as const;
export type ScopeLane = (typeof SCOPE_LANES)[number];

export interface BoqScopeFigures {
  lines: number;
  value: number;
  budget: number;
  /** The value of the lines that have a budget: what the budget may be compared with. */
  budgetedValue: number;
}

export interface BoqLine {
  id: string;
  item: BoqRow;
  value: number;
}

export interface BoqSummary {
  /** Orderable lines — section heading rows are not counted. */
  lines: number;
  sectionHeadings: number;
  contractValue: number;
  /** Lines storing neither a Total Amount nor a QTY and Unit Rate — left out of the values. */
  unpriced: number;
  budgetValue: number;
  /** Lines whose budget value is above zero, and what those lines are worth. */
  budgeted: number;
  budgetedValue: number;
  byScope: Record<ScopeLane, BoqScopeFigures>;
}

/** The lane in `Scope 2`, compared as the Costing grid compares it. */
export const laneOf = (item: BoqRow): ScopeLane => {
  const key = boqScopeKey(item["Scope 2"]);
  return key === "supply" || key === "civil" || key === "erection" ? key : "other";
};

/** Whether a line stores a contract value at all — the same test as the Costing grid's N/A. */
const hasContractValue = (item: BoqRow): boolean =>
  boqNumber(item["Total Amount"] ?? item.totalAmount) !== null ||
  (boqNumber(item.QTY ?? item.Quantity ?? item.quantity) !== null &&
    boqNumber(item["Unit Rate"] ?? item.Rate ?? item.rate) !== null);

const noFigures = (): BoqScopeFigures => ({ lines: 0, value: 0, budget: 0, budgetedValue: 0 });

export function summariseBoq(
  rows: ReadonlyArray<{ id: string; item: BoqRow }>,
): { summary: BoqSummary; lines: BoqLine[] } {
  const summary: BoqSummary = {
    lines: 0,
    sectionHeadings: 0,
    contractValue: 0,
    unpriced: 0,
    budgetValue: 0,
    budgeted: 0,
    budgetedValue: 0,
    byScope: { supply: noFigures(), civil: noFigures(), erection: noFigures(), other: noFigures() },
  };
  const lines: BoqLine[] = [];
  for (const { id, item } of rows) {
    // A heading groups the lines under it and is not itself a line; some sheets also put the
    // section's subtotal on it, which would count that money twice.
    if (isBoqSectionHeader(item)) {
      summary.sectionHeadings += 1;
      continue;
    }
    const { contract, budget } = boqLineValues(item);
    const lane = summary.byScope[laneOf(item)];
    lines.push({ id, item, value: contract });
    summary.lines += 1;
    lane.lines += 1;
    if (!hasContractValue(item)) summary.unpriced += 1;
    summary.contractValue += contract;
    lane.value += contract;
    summary.budgetValue += budget;
    lane.budget += budget;
    if (budget > 0) {
      summary.budgeted += 1;
      summary.budgetedValue += contract;
      lane.budgetedValue += contract;
    }
  }
  return { summary, lines };
}

/** What is left of the value of the budgeted lines after their budget; null while nothing is budgeted. */
export function boqMargin({
  budgetedValue,
  budget,
}: {
  budgetedValue: number;
  budget: number;
}): { amount: number; pct: number | null } | null {
  if (budget <= 0) return null;
  const amount = budgetedValue - budget;
  return { amount, pct: budgetedValue > 0 ? (amount / budgetedValue) * 100 : null };
}

/* ── Where the value sits ───────────────────────────────────────────────────────────────────── */

/** The columns of the BOQ its value can be split by. */
export const BOQ_GROUP_COLUMNS = ["Category 1", "Category 2", "Category 3", "Scope 1", "Sub-Division", "Site"] as const;
export type BoqGroupColumn = (typeof BOQ_GROUP_COLUMNS)[number];

export interface BoqGroup {
  key: string;
  label: string;
  lines: number;
  value: number;
}

const nameOf = (item: BoqRow, column: BoqGroupColumn): string =>
  String(item[column] ?? "")
    .trim()
    .replace(/\s+/g, " ");

/** The columns this BOQ really uses: at least two different names in them. */
export const boqGroupColumns = (lines: readonly BoqLine[]): BoqGroupColumn[] =>
  BOQ_GROUP_COLUMNS.filter(
    (column) =>
      new Set(lines.map(({ item }) => boqScopeKey(nameOf(item, column))).filter(Boolean)).size > 1,
  );

/**
 * The value by the names in a column, largest first. What does not fit in `most` rows is added up as
 * one more; lines with nothing in the column come last, under "Not set".
 */
export function groupBoqValue(lines: readonly BoqLine[], column: BoqGroupColumn, most = 7): BoqGroup[] {
  const groups = new Map<string, BoqGroup>();
  for (const { item, value } of lines) {
    const label = nameOf(item, column);
    const key = boqScopeKey(label);
    const group = groups.get(key) ?? { key, label, lines: 0, value: 0 };
    group.lines += 1;
    group.value += value;
    groups.set(key, group);
  }
  const unset = groups.get("");
  groups.delete("");
  const named = [...groups.values()].sort(
    (left, right) => right.value - left.value || right.lines - left.lines || left.label.localeCompare(right.label),
  );
  // One name on its own is shown as itself, never as "1 more".
  const shown = named.length > most + 1 ? named.slice(0, most) : named;
  const rest = named.slice(shown.length);
  return [
    ...shown,
    ...(rest.length
      ? [
          {
            key: "\u0000rest",
            label: `${rest.length} more`,
            lines: rest.reduce((sum, group) => sum + group.lines, 0),
            value: rest.reduce((sum, group) => sum + group.value, 0),
          },
        ]
      : []),
    ...(unset ? [{ ...unset, key: "\u0000unset", label: "Not set" }] : []),
  ];
}

export type BoqClass = "A" | "B" | "C";

export interface BoqClassFigures {
  key: BoqClass;
  lines: number;
  value: number;
}

/**
 * The lines by how much of the value they hold, largest first: A the first 80%, B the next 15%, C the
 * last 5%. The line that crosses a mark still belongs to the class before it. Lines without a value
 * are in none; null when no line has one.
 */
export function classifyBoqLines(lines: readonly BoqLine[]): BoqClassFigures[] | null {
  const priced = lines.filter(({ value }) => value > 0).sort((left, right) => right.value - left.value);
  const total = priced.reduce((sum, { value }) => sum + value, 0);
  if (total <= 0) return null;
  const classes: Record<BoqClass, BoqClassFigures> = {
    A: { key: "A", lines: 0, value: 0 },
    B: { key: "B", lines: 0, value: 0 },
    C: { key: "C", lines: 0, value: 0 },
  };
  let before = 0;
  for (const { value } of priced) {
    const share = before / total;
    const into = classes[share < 0.8 ? "A" : share < 0.95 ? "B" : "C"];
    into.lines += 1;
    into.value += value;
    before += value;
  }
  return [classes.A, classes.B, classes.C];
}
