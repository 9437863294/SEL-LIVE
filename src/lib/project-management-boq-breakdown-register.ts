/**
 * Work Breakdown: which lines the screen lists, what a search finds in them, how a sub-item is typed
 * and checked, and what goes into the Excel file.
 *
 * The tree, the shares and the rules themselves are `project-management-boq-subitems.ts`; this is
 * what stands between them and the page.
 *
 * Pure — no Firebase, no React — so it is tested with `node --experimental-strip-types --test`.
 */

import { civilBoqKey, compareByErpSlNo, readBoqSlNo, readErpSlNo, readLooseScope } from "./civil-execution.ts";
import { isBoqSectionHeader } from "./project-management-boq-columns.ts";
import { boqNumber, boqScopeKey, compareBoqSlNo } from "./project-management-boq-register.ts";
import {
  boqLineValues,
  boqNodeValues,
  buildBoqBreakdown,
  checkBoqSubItem,
  nextSubItemSlNo,
  type BoqBreakdown,
  type BoqBreakdownLine,
  type BoqBreakdownNode,
  type BoqNodeValue,
  type BoqRecordedIds,
  type BoqSubItem,
  type BoqSubItemDraft,
} from "./project-management-boq-subitems.ts";
import { storedIndentLines } from "./project-management-indent-workflow.ts";
import type { ExcelColumn } from "./report-excel.ts";

type SourceRecord = Readonly<Record<string, unknown>>;

/* ── The BOQ lines, and what holds work already ─────────────────────────────────────────────── */

export interface BreakdownLine extends BoqBreakdownLine {
  values: { contract: number; budget: number };
  /** How a measurement, which stores no id, names the line; empty when the line has no serial. */
  measuredAs: string;
}

const firstText = (record: SourceRecord, keys: readonly string[]): string => {
  for (const key of keys) {
    const text = String(record[key] ?? "").trim();
    if (text) return text;
  }
  return "";
};

/** Both scopes and the client's serial, however the record spells their names. */
const measurementKey = (record: SourceRecord): string => {
  const serial = readBoqSlNo(record);
  return serial ? civilBoqKey(readLooseScope(record, 1), readLooseScope(record, 2), serial) : "";
};

/** The lines that can be broken down, in the BOQ's own order. A section heading is not a line. */
export function readBreakdownLines(items: ReadonlyArray<{ id: string; data: SourceRecord }>): BreakdownLine[] {
  return items
    .filter(({ data }) => !isBoqSectionHeader(data))
    .map(({ id, data }) => ({
      id,
      boqSlNo: readBoqSlNo(data),
      erpSlNo: readErpSlNo(data),
      description: firstText(data, ["Description", "DESCRIPTION OF ITEMS", "description"]),
      unit: firstText(data, ["Unit", "UNIT", "Units"]),
      boqQty: boqNumber(data.QTY ?? data.Quantity ?? data.quantity) ?? 0,
      scope: readLooseScope(data, 2) || "Unscoped",
      values: boqLineValues(data),
      measuredAs: measurementKey(data),
    }))
    .sort((a, b) => compareByErpSlNo(a, b) || compareBoqSlNo(a.boqSlNo, b.boqSlNo));
}

export interface BreakdownRegisters {
  indents: readonly SourceRecord[];
  purchaseOrders: readonly SourceRecord[];
  workOrders: readonly SourceRecord[];
  jmcEntries: readonly SourceRecord[];
}

const itemsOf = (record: SourceRecord): SourceRecord[] =>
  Array.isArray(record.items) ? (record.items as Array<SourceRecord | null>).filter((item) => item !== null) : [];

/**
 * Lines and sub-items that hold work already: an indent, an order or a measurement names them.
 * Breaking one of them down would count its work once on the line and again on its parts.
 */
export function recordedBoqIds(lines: readonly BreakdownLine[], registers: BreakdownRegisters): Set<string> {
  const recorded = new Set<string>();
  const items = [
    ...registers.indents.flatMap(storedIndentLines),
    ...[...registers.purchaseOrders, ...registers.workOrders].flatMap(itemsOf),
  ];
  for (const item of items) {
    const id = String(item.boqItemId ?? "").trim();
    if (id) recorded.add(id);
  }
  const measured = new Set(registers.jmcEntries.flatMap(itemsOf).map(measurementKey));
  // Two lines can share their scopes and serial. A measurement does not say which one it is for, so
  // it holds both.
  for (const line of lines) if (line.measuredAs && measured.has(line.measuredAs)) recorded.add(line.id);
  return recorded;
}

/* ── What the screen lists ──────────────────────────────────────────────────────────────────── */

/** A BOQ line with all its parts, top first, and what a search looks in for each. */
export interface BreakdownBranch {
  line: BoqBreakdownNode;
  nodes: readonly BoqBreakdownNode[];
  texts: readonly string[];
  /** Somewhere in it the parts take less, or more, than all of what they divide. */
  isUneven: boolean;
}

/**
 * How much of a line, or of a sub-item, its own parts take between them: 1 when they divide all of
 * it. Null when it has no parts.
 */
export const breakdownCover = (breakdown: BoqBreakdown, node: BoqBreakdownNode): number | null =>
  node.isLeaf ? null : breakdown.childrenOf(node.id).reduce((sum, child) => sum + child.weight, 0);

export const isCoverUneven = (cover: number | null): boolean => cover !== null && Math.abs(cover - 1) > 1e-6;

export function breakdownBranches(breakdown: BoqBreakdown): BreakdownBranch[] {
  const branches: Array<{ line: BoqBreakdownNode; nodes: BoqBreakdownNode[]; texts: string[]; isUneven: boolean }> = [];
  for (const node of breakdown.ordered) {
    if (node.depth === 0) branches.push({ line: node, nodes: [], texts: [], isUneven: false });
    const branch = branches[branches.length - 1];
    branch.nodes.push(node);
    // The ERP number belongs to the line; found on every part of it, it would find them all.
    const erp = node.kind === "boq" ? (node.erpSlNo ?? "") : "";
    branch.texts.push(boqScopeKey(`${node.slNo} ${erp} ${node.description} ${node.unit}`));
    if (isCoverUneven(breakdownCover(breakdown, node))) branch.isUneven = true;
  }
  return branches;
}

export type BreakdownShow = "all" | "broken" | "whole" | "uneven";

export interface BreakdownFilters {
  search: string;
  scope: string;
  show: BreakdownShow;
}

export const NO_BREAKDOWN_FILTERS: BreakdownFilters = { search: "", scope: "all", show: "all" };

/** One entry per scope as the reader sees it, spelt as the first line spells it. */
export function breakdownScopes(lines: ReadonlyArray<Pick<BreakdownLine, "scope">>): string[] {
  const seen = new Map<string, string>();
  for (const { scope } of lines) if (!seen.has(boqScopeKey(scope))) seen.set(boqScopeKey(scope), scope);
  return [...seen.values()].sort((a, b) => a.localeCompare(b));
}

const isShown = (branch: BreakdownBranch, show: BreakdownShow): boolean => {
  if (show === "broken") return !branch.line.isLeaf;
  if (show === "whole") return branch.line.isLeaf;
  return show === "uneven" ? branch.isUneven : true;
};

/** What a search finds in one branch: each match, what it is part of, and its own parts. */
function foundIn(branch: BreakdownBranch, words: readonly string[]): BoqBreakdownNode[] {
  const keep = new Set<string>();
  branch.nodes.forEach((node, index) => {
    const text = branch.texts[index];
    const isUnderMatch = node.parentId !== null && keep.has(node.parentId);
    if (isUnderMatch || words.every((word) => text.includes(word))) keep.add(node.id);
  });
  // From the bottom up, so a match five levels down brings every level above it.
  for (let index = branch.nodes.length - 1; index > 0; index -= 1) {
    const { id, parentId } = branch.nodes[index];
    if (parentId !== null && keep.has(id)) keep.add(parentId);
  }
  return branch.nodes.filter((node) => keep.has(node.id));
}

/** One BOQ line the filters let through, with what they let through of its parts. */
export interface BreakdownGroup {
  line: BoqBreakdownNode;
  nodes: readonly BoqBreakdownNode[];
}

export function filterBreakdown(branches: readonly BreakdownBranch[], filters: BreakdownFilters): BreakdownGroup[] {
  const words = boqScopeKey(filters.search).split(" ").filter(Boolean);
  const scope = filters.scope === "all" ? null : boqScopeKey(filters.scope);
  return branches
    .filter((branch) => (scope === null || boqScopeKey(branch.line.scope) === scope) && isShown(branch, filters.show))
    .map((branch) => ({ line: branch.line, nodes: words.length ? foundIn(branch, words) : branch.nodes }))
    .filter((group) => group.nodes.length > 0);
}

/** What is on screen of a group while some of its levels are closed. */
export function openBreakdownNodes(
  nodes: readonly BoqBreakdownNode[],
  closed: ReadonlySet<string>,
): BoqBreakdownNode[] {
  const hidden = new Set<string>();
  for (const { id, parentId } of nodes) {
    if (parentId !== null && (closed.has(parentId) || hidden.has(parentId))) hidden.add(id);
  }
  return nodes.filter((node) => !hidden.has(node.id));
}

export interface BreakdownFigures {
  lines: number;
  broken: number;
  subItems: number;
  uneven: number;
  contract: number;
  budget: number;
}

/** What the listed lines come to. Only the lines are added: their parts are the same money again. */
export function breakdownFigures(
  groups: readonly BreakdownGroup[],
  breakdown: BoqBreakdown,
  values: ReadonlyMap<string, BoqNodeValue>,
): BreakdownFigures {
  const figures: BreakdownFigures = { lines: groups.length, broken: 0, subItems: 0, uneven: 0, contract: 0, budget: 0 };
  for (const { line, nodes } of groups) {
    if (!line.isLeaf) figures.broken += 1;
    figures.subItems += nodes.length - 1;
    if (nodes.some((node) => isCoverUneven(breakdownCover(breakdown, node)))) figures.uneven += 1;
    figures.contract += values.get(line.id)?.contractValue ?? 0;
    figures.budget += values.get(line.id)?.budgetValue ?? 0;
  }
  return figures;
}

/* ── Typing a sub-item ──────────────────────────────────────────────────────────────────────── */

/** The form's boxes, in the order they stand. */
export const SUB_ITEM_FIELDS = ["slNo", "unit", "description", "qty", "weightPct", "remarks"] as const;
export type SubItemField = (typeof SUB_ITEM_FIELDS)[number];

/**
 * The boxes as typed. Numbers stay text until they are checked: turned into a number at every key,
 * "0" became an empty box and "0.5" could not be typed at all.
 */
export type SubItemText = Readonly<Record<SubItemField, string>>;

export const storedSubItemText = (item: BoqSubItem): SubItemText => ({
  slNo: String(item.slNo ?? ""),
  unit: String(item.unit ?? ""),
  description: String(item.description ?? ""),
  qty: item.qty ? String(item.qty) : "",
  weightPct: item.weightPct === null || item.weightPct === undefined ? "" : String(item.weightPct),
  remarks: String(item.remarks ?? ""),
});

/** A new part of `parent`: the next free serial under it, and its unit. */
export const newSubItemText = (
  parent: Pick<BoqBreakdownNode, "slNo" | "unit">,
  siblings: ReadonlyArray<{ slNo: string }>,
): SubItemText => ({
  slNo: nextSubItemSlNo(parent.slNo, siblings),
  unit: parent.unit,
  description: "",
  qty: "",
  weightPct: "",
  remarks: "",
});

/** Which box a refusal of `checkBoqSubItem` belongs beside. One it does not know stands by itself. */
const FIELD_OF_REFUSAL: ReadonlyArray<readonly [RegExp, SubItemField]> = [
  [/^(Give the sub-item an SL No|SL No )/, "slNo"],
  [/^(Give the unit|The unit cannot)/, "unit"],
  [/^Describe /, "description"],
  [/^(Quantity must|Use at most \d+ decimals)|counted in whole numbers\.$/, "qty"],
  [/^Shares? (of|under) /, "weightPct"],
];

export interface SubItemCheck {
  draft: BoqSubItemDraft;
  /** What is wrong, by box; `form` holds what no box can put right. */
  problems: Partial<Record<SubItemField | "form", string>>;
  warnings: string[];
}

export function checkSubItemText({
  text,
  place,
  editingId,
  breakdown,
  recordedIds,
}: {
  text: SubItemText;
  /** Where it hangs, and its position among the parts beside it. */
  place: Pick<BoqSubItemDraft, "boqItemId" | "parentId" | "order">;
  editingId?: string;
  breakdown: BoqBreakdown;
  recordedIds: BoqRecordedIds;
}): SubItemCheck {
  const qty = boqNumber(text.qty);
  const share = text.weightPct.replace("%", "").trim();
  const weightPct = share ? (boqNumber(share) ?? Number.NaN) : null;
  const draft: BoqSubItemDraft = {
    boqItemId: place.boqItemId,
    parentId: place.parentId,
    slNo: text.slNo.trim(),
    description: text.description.trim(),
    unit: text.unit.trim(),
    qty: qty ?? 0,
    weightPct,
    order: place.order,
    remarks: text.remarks.trim(),
  };
  const { errors, warnings } = checkBoqSubItem({ draft, editingId, breakdown, recordedIds });
  const problems: SubItemCheck["problems"] = {};
  for (const error of errors) {
    const field = FIELD_OF_REFUSAL.find(([pattern]) => pattern.test(error))?.[1] ?? "form";
    problems[field] ??= error;
  }
  if (qty === null) problems.qty = text.qty.trim() ? "Type a number, like 12 or 12.5." : "Type the quantity.";
  if (Number.isNaN(weightPct)) problems.weightPct = "Type a number, like 40, or leave it blank.";
  return { draft, problems, warnings };
}

export interface SubItemEffect {
  /** Its share of what it hangs under, 0–1. */
  share: number;
  contract: number;
  budget: number;
}

/** What a sub-item would take of its BOQ line, saved as it is typed now. */
export function subItemEffect({
  draft,
  editingId,
  line,
  subItems,
}: {
  draft: BoqSubItemDraft;
  editingId?: string;
  line: BreakdownLine;
  subItems: readonly BoqSubItem[];
}): SubItemEffect | null {
  const id = editingId ?? "being-typed";
  const beside = subItems.filter((item) => item.boqItemId === line.id && item.id !== editingId);
  const tree = buildBoqBreakdown([line], [...beside, { ...draft, id }]);
  const node = tree.nodes.get(id);
  const value = boqNodeValues(tree, () => line.values).get(id);
  return node && value ? { share: node.weight, contract: value.contractValue, budget: value.budgetValue } : null;
}

/** The units this BOQ uses, for the unit box to offer. */
export function breakdownUnits(lines: readonly BreakdownLine[], subItems: readonly BoqSubItem[]): string[] {
  const seen = new Map<string, string>();
  for (const { unit } of [...lines, ...subItems]) {
    const text = String(unit ?? "").trim();
    if (text && !seen.has(boqScopeKey(text))) seen.set(boqScopeKey(text), text);
  }
  return [...seen.values()].sort((a, b) => a.localeCompare(b));
}

/* ── The Excel file ─────────────────────────────────────────────────────────────────────────── */

export const BREAKDOWN_EXPORT_COLUMNS: ExcelColumn[] = [
  { header: "Level", key: "level", width: 8 },
  { header: "SL No", key: "serial", width: 16 },
  { header: "Part of", key: "partOf", width: 16 },
  { header: "ERP SL NO", key: "erp", width: 12 },
  { header: "Scope", key: "scope", width: 16 },
  { header: "Description", key: "description", width: 60 },
  { header: "Unit", key: "unit", width: 10 },
  { header: "Quantity", key: "quantity", width: 14, numFmt: "#,##0.###" },
  { header: "Share of what it is part of", key: "share", width: 24, numFmt: "0.0#%" },
  { header: "Covered by its parts", key: "cover", width: 20, numFmt: "0.0#%" },
  { header: "Contract value", key: "contract", width: 18, numFmt: "#,##0.00" },
  { header: "Budget value", key: "budget", width: 18, numFmt: "#,##0.00" },
  { header: "Contract rate", key: "contractRate", width: 16, numFmt: "#,##0.00" },
  { header: "Budget rate", key: "budgetRate", width: 16, numFmt: "#,##0.00" },
  { header: "Work recorded", key: "recorded", width: 14 },
  { header: "Remarks", key: "remarks", width: 40 },
];

/** Every line and part the filters let through, whether or not its level is open on screen. */
export function breakdownExportRows({
  groups,
  breakdown,
  values,
  subItems,
  recordedIds,
}: {
  groups: readonly BreakdownGroup[];
  breakdown: BoqBreakdown;
  values: ReadonlyMap<string, BoqNodeValue>;
  subItems: readonly BoqSubItem[];
  /** Null when it is not known: the column is then left blank rather than saying "No". */
  recordedIds: BoqRecordedIds | null;
}): Array<Record<string, unknown>> {
  const remarks = new Map(subItems.map((item) => [item.id, item.remarks ?? ""]));
  return groups.flatMap(({ nodes }) =>
    nodes.map((node) => {
      const value = values.get(node.id);
      return {
        level: node.depth,
        serial: node.slNo,
        partOf: node.ancestors[node.ancestors.length - 1]?.slNo ?? "",
        erp: node.erpSlNo ?? "",
        scope: node.scope,
        description: node.description,
        unit: node.unit,
        quantity: node.qty,
        share: node.kind === "sub" ? node.weight : null,
        cover: breakdownCover(breakdown, node),
        contract: value?.contractValue ?? null,
        budget: value?.budgetValue ?? null,
        contractRate: value?.contractRate ?? null,
        budgetRate: value?.budgetRate ?? null,
        recorded: recordedIds === null ? "" : recordedIds.has(node.id) ? "Yes" : "No",
        remarks: remarks.get(node.id) ?? "",
      };
    }),
  );
}
