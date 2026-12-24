/**
 * The Requirement Planner's rows: what each supply item of the BOQ still needs and by when it has to
 * be indented, and how the list is searched, filtered, sorted and exported.
 *
 * The rules themselves are elsewhere and unchanged: the net requirement in
 * `project-management-variations.ts`, the indent-by date and its status in
 * `project-management-requirement-planner.ts`.
 *
 * Pure (no Firebase, no React) so the reading rules stay unit-testable.
 */

import { boqItemSlNo, isBoqHeading, type IndentBoqItem } from "./project-management-indent-form.ts";
import { excelDate } from "./project-management-indent-register.ts";
import {
  REQUIREMENT_STATUSES,
  classifyRequirementStatus,
  computeIndentByDate,
} from "./project-management-requirement-planner.ts";
import { approvedBeyondSurvey, computeNetRequirement } from "./project-management-variations.ts";
import { toNumber } from "./quantity-format.ts";

/** "No Quantity" is an item the BOQ gives none for: nothing to plan, which is not "Fully Indented". */
export const PLANNER_STATUSES = [...REQUIREMENT_STATUSES, "No Quantity"] as const;
export type PlannerStatus = (typeof PLANNER_STATUSES)[number];

/** A supply item with what has been indented of it, before any date is worked out. */
export interface PlannerItem {
  id: string;
  boqSlNo: string;
  description: string;
  unit: string;
  scope: string;
  category: string;
  boqQty: number;
  /** Null until a survey of the item is approved. It then stands in for the BOQ quantity. */
  surveyedQty: number | null;
  /** The approved extra that comes on top: without what a survey above the BOQ counts already. */
  variationQty: number;
  indentedQty: number;
  netRequirement: number;
  budgetPrice: number;
  /** `YYYY-MM-DD`, or empty. */
  requiredDate: string;
}

export interface PlannerRow extends PlannerItem {
  /** `YYYY-MM-DD`; null while there is no required date. */
  indentBy: string | null;
  status: PlannerStatus;
  /** Days past the indent-by date; 0 when it is not late. */
  daysLate: number;
  /** What is still to be indented, at budget price. */
  value: number;
}

const text = (value: unknown): string => String(value ?? "").trim();

const isSupplyItem = (item: IndentBoqItem): boolean =>
  text(item["Scope 2"]).toLowerCase() === "supply" && !isBoqHeading(item);

/** The supply items of a BOQ, by their BOQ number. `indented` is the quantity already indented, by item. */
export function plannerItems(
  boqItems: readonly IndentBoqItem[],
  indented: ReadonlyMap<string, number>,
): PlannerItem[] {
  return boqItems
    .filter(isSupplyItem)
    .map((item): PlannerItem => {
      const boqQty = toNumber(item["QTY"]);
      const surveyedQty = typeof item.surveyedQty === "number" ? item.surveyedQty : null;
      const variationQty = approvedBeyondSurvey(boqQty, surveyedQty, toNumber(item.variationApprovedQty));
      const indentedQty = indented.get(item.id) ?? 0;
      return {
        id: item.id,
        boqSlNo: boqItemSlNo(item).trim(),
        description: text(item["Description"]),
        unit: text(item["Unit"]),
        scope: text(item["Scope 1"]),
        category: text(item["Category 1"]),
        boqQty,
        surveyedQty,
        variationQty,
        indentedQty,
        netRequirement: computeNetRequirement(surveyedQty ?? boqQty, variationQty, indentedQty),
        budgetPrice: toNumber(item["Budget Price"]),
        requiredDate: text(item.requiredAtSiteDate),
      };
    })
    .sort(byBoqNumber);
}

const byBoqNumber = (left: PlannerItem, right: PlannerItem): number =>
  left.boqSlNo.localeCompare(right.boqSlNo, undefined, { numeric: true });

/** The items against their dates. `dates` are the ones set on screen since the items were read. */
export function plannerRows(
  items: readonly PlannerItem[],
  dates: ReadonlyMap<string, string>,
  leadTimeDays: number,
  today: Date,
): PlannerRow[] {
  return items.map((item) => {
    const requiredDate = dates.get(item.id) ?? item.requiredDate;
    const indentBy = computeIndentByDate(requiredDate, leadTimeDays);
    const { status, slippageDays } = classifyRequirementStatus(item.netRequirement, indentBy, today);
    const hasQuantity = (item.surveyedQty ?? item.boqQty) + item.variationQty > 0 || item.indentedQty > 0;
    return {
      ...item,
      requiredDate,
      indentBy,
      status: hasQuantity ? status : "No Quantity",
      daysLate: slippageDays,
      value: item.netRequirement * item.budgetPrice,
    };
  });
}

/** A date the planner accepts: none at all, or a whole one in this century. Typing 2026 passes through 0002. */
export const isPlannerDate = (value: string): boolean =>
  value === "" || (/^20\d{2}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)));

/* ── The list: search, filters, order ───────────────────────────────────────────────────────── */

export interface PlannerFilters {
  search: string;
  /** Empty for every one. */
  status: PlannerStatus | "";
  scope: string;
  category: string;
}

const NONE: ReadonlySet<string> = new Set();

/**
 * Every word typed must be found in the item's number, description or unit. `kept` rows stay whatever
 * their status is: a line just given a date must not vanish from a list of the ones without.
 */
export function filterPlannerRows(
  rows: readonly PlannerRow[],
  filters: PlannerFilters,
  kept: ReadonlySet<string> = NONE,
): PlannerRow[] {
  const words = filters.search.toLowerCase().split(/\s+/).filter(Boolean);
  return rows.filter((row) => {
    if (filters.status && row.status !== filters.status && !kept.has(row.id)) return false;
    if (filters.scope && row.scope !== filters.scope) return false;
    if (filters.category && row.category !== filters.category) return false;
    if (!words.length) return true;
    const haystack = `${row.boqSlNo} ${row.description} ${row.unit}`.toLowerCase();
    return words.every((word) => haystack.includes(word));
  });
}

/** The values a filter can choose from, once each. */
export const plannerChoices = (items: readonly PlannerItem[], field: "scope" | "category"): string[] =>
  [...new Set(items.map((item) => item[field]).filter(Boolean))].sort((left, right) =>
    left.localeCompare(right, undefined, { numeric: true }),
  );

export const PLANNER_SORTS = [
  { key: "boq", label: "BOQ number" },
  { key: "indentBy", label: "Indent by, soonest first" },
  { key: "value", label: "Highest value to indent" },
] as const;
export type PlannerSort = (typeof PLANNER_SORTS)[number]["key"];

/** What still has to be indented comes first, in the order of its date; what has no date after that. */
const dueRank = (row: PlannerRow): string =>
  row.netRequirement <= 0 ? "~~" : (row.indentBy ?? "~");

export function sortPlannerRows(rows: readonly PlannerRow[], sort: PlannerSort): PlannerRow[] {
  if (sort === "boq") return [...rows];
  // The rows come in BOQ order, which a stable sort keeps between equals.
  return [...rows].sort((left, right) => {
    if (sort === "value") return right.value - left.value;
    const [first, second] = [dueRank(left), dueRank(right)];
    return first < second ? -1 : first > second ? 1 : 0;
  });
}

/* ── Export ─────────────────────────────────────────────────────────────────────────────────── */

export function plannerExportRows(rows: readonly PlannerRow[]): Array<Record<string, unknown>> {
  return rows.map((row) => ({
    boqSlNo: row.boqSlNo,
    description: row.description,
    unit: row.unit,
    scope: row.scope,
    category: row.category,
    boqQty: row.boqQty,
    surveyedQty: row.surveyedQty ?? "",
    variationQty: row.variationQty,
    indentedQty: row.indentedQty,
    netRequirement: row.netRequirement,
    budgetPrice: row.budgetPrice,
    value: row.value,
    requiredDate: excelDate(row.requiredDate),
    indentBy: excelDate(row.indentBy ?? ""),
    daysLate: row.daysLate || "",
    status: row.status,
  }));
}
