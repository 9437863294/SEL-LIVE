/**
 * BOQ groups — the lines a baseline is made of.
 *
 * A control account is meant to be a set of rules somebody writes (`project-control-wbs.ts`), and no
 * screen lets anybody write them. The BOQ already carries the two columns the module filters and
 * prices by, Scope 2 and Category 1, so a group is every BOQ line that shares the two, and its key
 * stands in as the control account. The key comes from the words alone: a line added to "Supply /
 * Conductor" next month falls into the same group, and so into the same baseline line.
 *
 * A group is worth what its lines are worth, never a figure of its own.
 *
 * Pure (no Firebase, no React) so the grouping is unit-testable with `node --test`.
 */

import {
  isDateKey,
  type BaselineLine,
  type BaselineValueBasis,
  type CurveShape,
} from "./project-control-baseline.ts";
import { EXECUTION_LANES, detectLane, type ExecutionLane } from "./project-control-progress.ts";
import { readBoqDimension } from "./project-control-wbs.ts";
import { isBoqSectionHeader } from "./project-management-boq-columns.ts";
import { boqLineValues } from "./project-management-boq-subitems.ts";

/** A BOQ document with its id: its columns are the headings of the sheet it came from. */
export type BoqRecord = Record<string, unknown> & { id: string; Unit?: unknown; QTY?: unknown };

export interface BoqGroup {
  /** The baseline line's `controlAccountId`. */
  key: string;
  label: string;
  /** As the BOQ writes them; empty when it says nothing. */
  scope: string;
  category: string;
  /** Which registers measure its progress. */
  lane: ExecutionLane;
  /** Scope 2 is none of supply, civil or erection, so the group is measured as supply by default. */
  isLaneAssumed: boolean;
  itemIds: string[];
  value: Record<BaselineValueBasis, number>;
  /** Lines without a price on each basis: they weigh nothing in the group's value or its progress. */
  unpriced: Record<BaselineValueBasis, number>;
  /** Earliest BOQ Start Date and latest End Date of its lines. */
  startDate: string;
  endDate: string;
}

const LANE_NAMES: ReadonlySet<string> = new Set(EXECUTION_LANES);

/** The key of the group a BOQ line belongs to. */
export const boqGroupKey = (item: Record<string, unknown>): string =>
  `${readBoqDimension(item, "scope2")}|${readBoqDimension(item, "category1")}`.toLowerCase();

const groupLabel = (scope: string, category: string): string =>
  `${scope || "No scope"} – ${category || "No category"}`;

/**
 * A BOQ date as yyyy-mm-dd. The import and the edit form store the text; a sheet read by an older
 * import may hold a Firestore timestamp or a Date.
 */
function readBoqDate(value: unknown): string {
  if (typeof value === "string") {
    const day = value.trim().slice(0, 10);
    return isDateKey(day) ? day : "";
  }
  const stored = value as { toDate?: () => Date } | null | undefined;
  const date = value instanceof Date ? value : typeof stored?.toDate === "function" ? stored.toDate() : null;
  if (!date || Number.isNaN(date.getTime())) return "";
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

const round2 = (value: number): number => Math.round(value * 100) / 100;

/** Every group of the BOQ: supply, then civil, then erection, each by scope and category. */
export function groupBoqItems(items: readonly BoqRecord[]): BoqGroup[] {
  const groups = new Map<string, BoqGroup>();
  for (const item of items) {
    if (isBoqSectionHeader(item)) continue;
    const key = boqGroupKey(item);
    let group = groups.get(key);
    if (!group) {
      const scope = readBoqDimension(item, "scope2");
      const category = readBoqDimension(item, "category1");
      group = {
        key,
        label: groupLabel(scope, category),
        scope,
        category,
        lane: detectLane(item),
        isLaneAssumed: !LANE_NAMES.has(scope.toLowerCase()),
        itemIds: [],
        value: { budget: 0, contract: 0 },
        unpriced: { budget: 0, contract: 0 },
        startDate: "",
        endDate: "",
      };
      groups.set(key, group);
    }
    group.itemIds.push(item.id);
    const values = boqLineValues(item);
    for (const basis of ["budget", "contract"] as const) {
      if (values[basis] > 0) group.value[basis] = round2(group.value[basis] + values[basis]);
      else group.unpriced[basis] += 1;
    }
    const start = readBoqDate(item["Start Date"]);
    const end = readBoqDate(item["End Date"]);
    if (start && (!group.startDate || start < group.startDate)) group.startDate = start;
    if (end && end > group.endDate) group.endDate = end;
  }
  return [...groups.values()].sort(
    (a, b) =>
      EXECUTION_LANES.indexOf(a.lane) - EXECUTION_LANES.indexOf(b.lane) ||
      a.scope.localeCompare(b.scope, undefined, { sensitivity: "base" }) ||
      a.category.localeCompare(b.category, undefined, { numeric: true, sensitivity: "base" }),
  );
}

export interface BoqGroupTotals {
  value: number;
  lineCount: number;
  unpricedCount: number;
  /** Groups worth nothing on this basis: their baseline lines need a budget typed in. */
  unpricedGroups: number;
}

export function totalBoqGroups(groups: readonly BoqGroup[], basis: BaselineValueBasis): BoqGroupTotals {
  return {
    value: round2(groups.reduce((sum, group) => sum + group.value[basis], 0)),
    lineCount: groups.reduce((sum, group) => sum + group.itemIds.length, 0),
    unpricedCount: groups.reduce((sum, group) => sum + group.unpriced[basis], 0),
    unpricedGroups: groups.filter((group) => group.value[basis] <= 0).length,
  };
}

/** Budget prices are what actual cost compares with; the contract value only when there are none. */
export const suggestValueBasis = (groups: readonly BoqGroup[]): BaselineValueBasis =>
  totalBoqGroups(groups, "budget").value > 0 ? "budget" : "contract";

/** Supply is bought at a steady rate; construction starts slowly, and finishes slowly. */
const defaultCurve = (lane: ExecutionLane): CurveShape => (lane === "supply" ? "linear" : "sCurve");

function lineOfGroup(group: BoqGroup, basis: BaselineValueBasis): BaselineLine {
  return {
    controlAccountId: group.key,
    label: group.label,
    scope: group.scope,
    category: group.category,
    lane: group.lane,
    itemCount: group.itemIds.length,
    boqValue: group.value[basis],
    budgetValue: group.value[basis],
    plannedStartDate: group.startDate,
    plannedEndDate: group.endDate,
    curveShape: defaultCurve(group.lane),
  };
}

/** One baseline line per group: its value on the basis chosen, and the dates the BOQ gives it. */
export const baselineLinesFromBoq = (groups: readonly BoqGroup[], basis: BaselineValueBasis): BaselineLine[] =>
  groups.map((group) => lineOfGroup(group, basis));

export interface BoqRefresh {
  lines: BaselineLine[];
  added: number;
  /** Lines whose budget now follows the BOQ's new value. */
  repriced: number;
  /** Lines whose group the BOQ no longer has. They stay; the person decides. */
  missing: string[];
}

/**
 * Brings a draft up to date with the BOQ: groups it did not have are added, and budgets follow the
 * BOQ's present value. What a planner entered — dates, curve, a budget typed by hand — is kept.
 */
export function refreshLinesFromBoq(
  lines: readonly BaselineLine[],
  groups: readonly BoqGroup[],
  basis: BaselineValueBasis,
): BoqRefresh {
  const byKey = new Map(groups.map((group) => [group.key, group]));
  const known = new Set(lines.map((line) => line.controlAccountId));
  const missing: string[] = [];
  let repriced = 0;

  const kept = lines.map((line): BaselineLine => {
    const group = byKey.get(line.controlAccountId);
    if (!group) {
      missing.push(line.label ?? line.controlAccountId);
      return line;
    }
    const isTyped = line.boqValue !== undefined && line.budgetValue !== line.boqValue && line.budgetValue > 0;
    const budgetValue = isTyped ? line.budgetValue : group.value[basis];
    if (budgetValue !== line.budgetValue) repriced += 1;
    return {
      ...line,
      label: group.label,
      scope: group.scope,
      category: group.category,
      lane: group.lane,
      itemCount: group.itemIds.length,
      boqValue: group.value[basis],
      budgetValue,
    };
  });
  const added = groups.filter((group) => !known.has(group.key)).map((group) => lineOfGroup(group, basis));
  return { lines: [...kept, ...added], added: added.length, repriced, missing };
}
