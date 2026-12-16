/**
 * Daily Progress — Site progress's own items (the user, 2026-11-27: "i will give manual item
 * separately from the boq item … just keep the manual item, this is for the site only"), each with a
 * tree of sub-items (the same day: "that item can hold multiple sub item and that sub item also can,
 * it should never stop" — and, of the sub-item page, "adding subitem should be like this").
 *
 *  - **Main items** are typed by hand: a scope, an SL No, a description, a unit, and — if known — the
 *    whole quantity of work. Projections (`dprSiteTargets`, set as the main module's Projections
 *    are) go on them. Each may be linked to a BOQ line, for reference only (`DprSiteBoqLink`).
 *  - **Sub-items** are the item's own, kept from month to month (`dprSiteItemBreakdowns`, one record
 *    per item): sub-items, and sub-items of those, to any depth, each with its quantity for ONE unit
 *    of its parent and a share of it — the breakdown the site's daily entry has always worked on
 *    (`buildDprSiteTree` in `project-management-dpr-site.ts`). A sub-item's month figure is the
 *    item's target × its quantity per unit of the item; every parent follows its children by share.
 *  - For the screens that read a tree the main module's way, the breakdown is handed over as one
 *    (`buildDprSiteBreakdown`): quantities per unit turned into the item's, the shares as worked out.
 *    The site's daily figures go on its lowest level.
 *
 * Nothing here reaches the main module: no sheet, dashboard or report reads these records, and a
 * BOQ link carries nothing either way.
 *
 * Pure — no Firebase, no React — so it is tested with `node --experimental-strip-types --test`.
 */

import {
  DPR_SCOPES,
  addDays,
  dprNumber,
  type DprBoqLike,
  type DprDateRange,
  type DprEntry,
  type DprScope,
  type DprTarget,
} from "./project-management-dpr.ts";
import {
  dprUnitDecimals,
  dprUnitInList,
  fitsUnitPrecision,
  precisionMessage,
  type DprPlan,
  type DprSettings,
} from "./project-management-dpr-plan.ts";
import { buildBreakdown, compareSlNo, type BreakdownSubItem } from "./boq-breakdown.ts";
import type { DprBreakdown, DprBreakdownNode } from "./project-management-dpr-breakdown.ts";
import {
  buildDprSiteTree,
  dprSiteEntryCounts,
  readDprSiteCountBy,
  type DprSiteCountBy,
  type DprSiteEntry,
  type DprSiteNode,
  type DprSiteProgressIndex,
  type DprSiteTree,
} from "./project-management-dpr-site.ts";

/* ── Where it lives ─────────────────────────────────────────────────────────────────────────── */

/** `projects/{globalProjectId}/dprSiteItems/{id}` — one of the site's own main items. */
export const DPR_SITE_ITEM_COLLECTION = "dprSiteItems";
/** `projects/{globalProjectId}/dprSiteItemBreakdowns/{itemId}` — an item's sub-items, as one record. */
export const DPR_SITE_BREAKDOWN_COLLECTION = "dprSiteItemBreakdowns";
/** `projects/{globalProjectId}/dprSiteTargets/{id}` — the site's projections, shaped as the main module's. */
export const DPR_SITE_TARGET_COLLECTION = "dprSiteTargets";

export const DPR_SITE_ITEM_LIMITS = { slNo: 30, description: 300, unit: 20, remarks: 500 } as const;

/* ── The items and their sub-items ──────────────────────────────────────────────────────────── */

export interface DprSiteItem {
  id: string;
  scope: DprScope;
  /** Unique within its scope, so a day's lines and the projections name it without doubt. */
  slNo: string;
  description: string;
  unit: string;
  /** The whole quantity of work in its unit; 0 when it was not given. */
  qty: number;
  remarks?: string;
  /** The BOQ line it is linked to, if any — for reference only (`DprSiteBoqLink`). */
  boqLink?: DprSiteBoqLink | null;
  createdAt?: unknown;
  createdBy?: string;
  createdByName?: string;
  updatedAt?: unknown;
  updatedBy?: string;
  updatedByName?: string;
}

export type DprSiteItemDraft = Pick<DprSiteItem, "scope" | "slNo" | "description" | "unit" | "qty"> & {
  remarks: string;
  /** Left out: the stored link stays as it is. Null: no link. */
  boqLink?: DprSiteBoqLink | null;
};

/**
 * The BOQ line a site item is linked to, if any (the user, 2026-11-28, of the site's items: "keep
 * this as optional as link with boq item"). A reference only: the item keeps its own SL No, unit,
 * sub-items, projections and entries, and nothing flows between it and the BOQ line. The line's SL
 * No, description and unit are copied in, so the link reads the same when the BOQ is not loaded.
 */
export interface DprSiteBoqLink {
  boqItemId: string;
  boqSlNo: string;
  description: string;
  unit: string;
}

/** An item's sub-items: the breakdown's nodes, quantities per one unit of each parent. */
export interface DprSiteItemBreakdown {
  /** The item's id. */
  id: string;
  itemId: string;
  scope: DprScope;
  nodes: DprSiteNode[];
  /** How the top sub-items make the item done (`DprSiteCountBy`); absent is by share. */
  countBy?: DprSiteCountBy;
  updatedAt?: unknown;
  updatedBy?: string;
  updatedByName?: string;
}

const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

/** Whatever is stored, as an item every screen can rely on. */
export function sanitizeDprSiteItem(raw: Record<string, unknown> & { id: string }): DprSiteItem {
  const scope = (DPR_SCOPES as readonly unknown[]).includes(raw.scope) ? (raw.scope as DprScope) : "Civil";
  return {
    ...(raw as unknown as DprSiteItem),
    id: raw.id,
    scope,
    slNo: text(raw.slNo),
    description: text(raw.description),
    unit: text(raw.unit),
    qty: Math.max(0, dprNumber(raw.qty)),
    remarks: text(raw.remarks),
    boqLink: sanitizeDprSiteBoqLink(raw.boqLink),
  };
}

/* ── An optional link to a BOQ line ─────────────────────────────────────────────────────────── */

/** A link as stored: one without a BOQ line id is no link. */
export function sanitizeDprSiteBoqLink(raw: unknown): DprSiteBoqLink | null {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as Record<string, unknown>;
  const boqItemId = text(value.boqItemId);
  if (!boqItemId) return null;
  return { boqItemId, boqSlNo: text(value.boqSlNo), description: text(value.description), unit: text(value.unit) };
}

/** A link to this BOQ line, with what it says copied in (its ERP SL No when it has no BOQ one). */
export function dprSiteBoqLinkOf(line: Pick<DprBoqLike, "id" | "boqSlNo" | "erpSlNo" | "description" | "unit">): DprSiteBoqLink {
  return {
    boqItemId: line.id,
    boqSlNo: text(line.boqSlNo) || text(line.erpSlNo),
    description: text(line.description),
    unit: text(line.unit),
  };
}

/** "BOQ 7.2" — a link as the screens name it. */
export const dprSiteBoqLinkLabel = (link: Pick<DprSiteBoqLink, "boqSlNo">): string => `BOQ ${link.boqSlNo || "line"}`;

/**
 * What is worth a word about a link — none of it stops a save: the BOQ line is gone from the BOQ (once
 * the BOQ is loaded), it is measured in another unit (nothing is converted), or another site item is
 * linked to it too (a BOQ line may well be split across site items, so this is only flagged).
 */
export function dprSiteBoqLinkWarnings(input: {
  link: DprSiteBoqLink | null | undefined;
  /** The site item's unit as typed. */
  unit: string;
  /** The site's items (and, on the Add page, the rows above): the one checked is left out by `itemId`. */
  items: readonly Pick<DprSiteItem, "id" | "scope" | "slNo" | "boqLink">[];
  itemId?: string | null;
  /** The BOQ's line ids, once loaded; null or none skips the "gone" check. */
  boqLineIds?: ReadonlySet<string> | null;
}): string[] {
  const { link } = input;
  if (!link) return [];
  const warnings: string[] = [];
  const label = dprSiteBoqLinkLabel(link);
  const unit = input.unit.trim();
  if (input.boqLineIds && input.boqLineIds.size > 0 && !input.boqLineIds.has(link.boqItemId)) {
    warnings.push(`${label} is no longer in the project's BOQ. Link another line, or remove the link.`);
  }
  if (unit && link.unit && !unitSame(unit, link.unit)) {
    warnings.push(`${label} is measured in ${link.unit} and this item in ${unit}. The link is for reference: nothing is converted.`);
  }
  const others = input.items.filter((item) => item.id !== input.itemId && item.boqLink?.boqItemId === link.boqItemId);
  if (others.length > 0) {
    warnings.push(`${label} is also linked to ${others.map((item) => `${item.scope} ${item.slNo}`).join(", ")}.`);
  }
  return warnings;
}

export function sanitizeDprSiteItemBreakdown(raw: Record<string, unknown> & { id: string }): DprSiteItemBreakdown {
  const nodes = Array.isArray(raw.nodes) ? raw.nodes : [];
  return {
    ...(raw as unknown as DprSiteItemBreakdown),
    id: raw.id,
    itemId: text(raw.itemId) || raw.id,
    scope: (DPR_SCOPES as readonly unknown[]).includes(raw.scope) ? (raw.scope as DprScope) : "Civil",
    countBy: readDprSiteCountBy(raw.countBy),
    nodes: nodes
      .filter((node): node is Record<string, unknown> => Boolean(node) && typeof node === "object")
      .map((node, index) => ({
        id: String(node.id ?? ""),
        parentId: typeof node.parentId === "string" && node.parentId ? node.parentId : null,
        description: String(node.description ?? ""),
        qty: dprNumber(node.qty),
        unit: typeof node.unit === "string" ? node.unit : "",
        share: typeof node.share === "number" && Number.isFinite(node.share) && node.share > 0 ? node.share : null,
        order: node.order === undefined ? index : dprNumber(node.order),
        // By share is the default, left out; "all needed" and "parts add up" are carried.
        ...(readDprSiteCountBy(node.countBy) !== "share" ? { countBy: readDprSiteCountBy(node.countBy) } : {}),
      }))
      .filter((node) => node.id),
  };
}

const scopeOrder = (scope: DprScope): number => {
  const index = DPR_SCOPES.indexOf(scope);
  return index < 0 ? 99 : index;
};

/** Register order: Civil, Erection, Supply, and by SL No within each (2 before 10, 1.2 before 1.10). */
export function sortDprSiteItems<T extends Pick<DprSiteItem, "scope" | "slNo" | "description" | "id">>(
  items: readonly T[],
): T[] {
  return [...items].sort(
    (a, b) =>
      scopeOrder(a.scope) - scopeOrder(b.scope) ||
      compareSlNo(a.slNo, b.slNo) ||
      a.description.localeCompare(b.description) ||
      a.id.localeCompare(b.id),
  );
}

/** An item as the planning engine and the site screens read a line: SL No, unit and quantity. */
export interface DprSiteItemLine extends DprBoqLike {
  scope: DprScope;
}

export function dprSiteItemLine(item: DprSiteItem): DprSiteItemLine {
  return {
    id: item.id,
    scope: item.scope,
    boqSlNo: item.slNo,
    erpSlNo: "",
    description: item.description,
    unit: item.unit,
    boqQty: item.qty,
    // Site items carry no money: progress is weighed in quantities only.
    rate: 0,
  };
}

/** An item's sub-items as a tree (quantities per unit, shares worked out); empty without any. */
export function dprSiteItemTree(
  item: Pick<DprSiteItem, "id" | "unit">,
  breakdowns: readonly Pick<DprSiteItemBreakdown, "itemId" | "nodes" | "countBy">[],
): DprSiteTree {
  const own = breakdowns.find((breakdown) => breakdown.itemId === item.id);
  return buildDprSiteTree(own?.nodes ?? [], item.unit, own?.countBy);
}

/** The site's items and sub-items in the main module's shape, with how each parent counts as done. */
export interface DprSiteBreakdown extends DprBreakdown {
  /**
   * Items and sub-items counted done only when every sub-item under them is (`DprSiteCountBy`
   * "all"): the least done of them. `rollUp` reads them so; every other parent goes by share.
   */
  allNeeded: ReadonlySet<string>;
  /**
   * Items and sub-items whose sub-items are parts adding up (`DprSiteCountBy` "parts"). They roll up
   * by share like any other — each part's weight is its figure over the parts' total — so this is
   * only for the screens to say so ("Adds up" in place of a share).
   */
  addsUp: ReadonlySet<string>;
}

const tidy = (value: number): number => Math.round(value * 1e6) / 1e6;

/**
 * The site's items with their sub-items as one tree in the main module's shape, to any depth. Each
 * sub-item's quantity there is its share of the item's (per-unit quantities down its path × the
 * item's quantity, or × 1 where the item has none), its weight the share worked out for it, and its
 * SL No the item's followed by its place ("2.1.3") — so that rolling figures up gives what the
 * per-unit breakdown gives, and the lowest level is what the site records against. A parent counted
 * when all its sub-items are done (`allNeeded`) rolls up to the least done of them.
 */
export function buildDprSiteBreakdown(
  items: readonly DprSiteItem[],
  breakdowns: readonly Pick<DprSiteItemBreakdown, "itemId" | "nodes" | "countBy">[],
): DprSiteBreakdown {
  const sorted = sortDprSiteItems(items);
  const lines = sorted.map((item) => ({ ...dprSiteItemLine(item), boqQty: item.qty > 0 ? item.qty : 1 }));
  const subs: BreakdownSubItem[] = [];
  const allNeeded = new Set<string>();
  const addsUp = new Set<string>();
  for (const item of sorted) {
    const tree = dprSiteItemTree(item, breakdowns);
    const base = item.qty > 0 ? item.qty : 1;
    if (tree.countBy === "all" && tree.roots.length > 0) allNeeded.add(item.id);
    if (tree.countBy === "parts" && tree.roots.length > 0) addsUp.add(item.id);
    for (const node of tree.ordered) {
      if (!node.isLeaf && node.countBy === "all") allNeeded.add(node.id);
      if (!node.isLeaf && node.countBy === "parts") addsUp.add(node.id);
      subs.push({
        id: node.id,
        boqItemId: item.id,
        parentId: node.parentId ?? item.id,
        slNo: item.slNo ? `${item.slNo}.${node.slNo}` : node.slNo,
        description: node.description.trim(),
        unit: node.unit,
        qty: node.perItemUnit * base,
        weightPct: node.weight * 100,
        order: node.order,
      });
    }
  }
  const tree = buildBreakdown<DprScope>(lines, subs, { maxDepth: Number.POSITIVE_INFINITY });
  if (allNeeded.size === 0) return { ...tree, allNeeded, addsUp };

  // The tree's roll-up, with the least done of the sub-items where all of them are needed.
  const rollUp = (perLeaf: (leafId: string) => number): Map<string, number> => {
    const values = new Map<string, number>();
    /** Progress as a fraction of the node's own quantity. */
    const fraction = (node: DprBreakdownNode): number => {
      if (node.isLeaf) {
        const value = dprNumber(perLeaf(node.id));
        values.set(node.id, value);
        return node.qty > 0 ? value / node.qty : 0;
      }
      const parts = tree.childrenOf(node.id).map((child) => ({ child, fraction: fraction(child) }));
      let sum = 0;
      if (allNeeded.has(node.id)) {
        const counted = parts.filter((part) => part.child.qty > 0).map((part) => part.fraction);
        sum = counted.length > 0 ? Math.min(...counted) : 0;
      } else {
        for (const part of parts) sum += part.child.weight * part.fraction;
      }
      values.set(node.id, tidy(sum * node.qty));
      return sum;
    };
    for (const node of tree.ordered) if (node.depth === 0) fraction(node);
    return values;
  };
  return { ...tree, rollUp, allNeeded, addsUp };
}

/**
 * Figures rolled up the tree — every parent from its children, by share or, where all are needed,
 * the least done — with what was entered on an item itself before it had sub-items kept in the
 * item's total (the tree's own roll-up reads a parent from its children only). Sub-items cannot
 * take work of their own once split. For a period's figures use `rollUpDprSiteChange`.
 */
export function rollUpDprSiteFigures(
  tree: Pick<DprBreakdown, "nodes" | "rollUp">,
  perId: (id: string) => number,
): Map<string, number> {
  const rolled = tree.rollUp(perId);
  for (const node of tree.nodes.values()) {
    if (node.depth !== 0 || node.isLeaf) continue;
    const direct = dprNumber(perId(node.id));
    if (direct) rolled.set(node.id, Math.round(((rolled.get(node.id) ?? 0) + direct) * 1e6) / 1e6);
  }
  return rolled;
}

/** The tree as the site's figures need it: its nodes, its roll-up, and the parents counted when all are done. */
export type DprSiteRollUpTree = Pick<DprBreakdown, "nodes" | "rollUp"> & { allNeeded?: ReadonlySet<string> };

/**
 * What a period's figures (`during` — a day, a month) add on top of everything counted before it
 * (`before`), at every level. By share that is the period's own figures rolled up. A parent counted
 * when all its sub-items are done gains only the units completed in the period — x done one day and
 * y the next completes them on the second (the user, 2026-12-02: "if we completed x = 5 and y = 7
 * … it should show 5 qty of a") — so it is read from the totals: after the period less before it.
 */
export function rollUpDprSiteChange(
  tree: DprSiteRollUpTree,
  before: (id: string) => number,
  during: (id: string) => number,
): Map<string, number> {
  if (!tree.allNeeded || tree.allNeeded.size === 0) return rollUpDprSiteFigures(tree, during);
  const was = rollUpDprSiteFigures(tree, before);
  const now = rollUpDprSiteFigures(tree, (id) => dprNumber(before(id)) + dprNumber(during(id)));
  const change = new Map<string, number>();
  for (const [id, value] of now) change.set(id, tidy(value - (was.get(id) ?? 0)));
  return change;
}

/** The range up to the day before a date: what was counted before it (nothing, without a date). */
export function dprSiteBefore(isoDate: string): DprDateRange {
  const dayBefore = isoDate ? addDays(isoDate, -1) : "";
  // A blank end is no end at all, so a date that cannot be read takes in nothing.
  return { startDate: "", endDate: dayBefore && dayBefore !== isoDate ? dayBefore : "0000-00-00" };
}

/** "1.2 GSB layer" — a node as messages and tooltips name it. */
export const dprSiteItemLabel = (node: Pick<DprBreakdownNode, "slNo" | "description">): string =>
  `${node.slNo} ${node.description}`.trim() || "This item";

/* ── What stands on an item ─────────────────────────────────────────────────────────────────── */

export interface DprSiteItemUse {
  /** Projections set on it. */
  projections: number;
  /** Days with anything entered against it, in any status. */
  recordedDays: number;
  /** Everything its projections plan, in its unit. */
  projectedQty: number;
}

export const DPR_SITE_ITEM_UNUSED: DprSiteItemUse = { projections: 0, recordedDays: 0, projectedQty: 0 };

/** What stands on each item or sub-item of its own: projections (on items), days with work entered. */
export function dprSiteItemUses(input: {
  targets: readonly Pick<DprTarget, "boqItemId" | "plannedQty">[];
  entries: readonly Pick<DprSiteEntry, "date" | "lines">[];
}): Map<string, DprSiteItemUse> {
  const uses = new Map<string, DprSiteItemUse>();
  const of = (id: string): DprSiteItemUse => {
    const found = uses.get(id);
    if (found) return found;
    const fresh = { ...DPR_SITE_ITEM_UNUSED };
    uses.set(id, fresh);
    return fresh;
  };
  for (const target of input.targets) {
    if (!target.boqItemId) continue;
    const use = of(target.boqItemId);
    use.projections += 1;
    use.projectedQty = Math.round((use.projectedQty + dprNumber(target.plannedQty)) * 1e6) / 1e6;
  }
  const days = new Map<string, Set<string>>();
  for (const entry of input.entries) {
    for (const line of entry.lines ?? []) {
      if (!line?.boqItemId) continue;
      const set = days.get(line.boqItemId) ?? new Set<string>();
      set.add(entry.date);
      days.set(line.boqItemId, set);
    }
  }
  for (const [id, set] of days) of(id).recordedDays = set.size;
  return uses;
}

/**
 * What stands on a node and everything under it: projections and days added up (days counted on
 * each node — a day with work on two sub-items is two). Its own projected quantity only.
 */
export function dprSiteSubtreeUse(
  breakdown: Pick<DprBreakdown, "descendantIds">,
  id: string,
  uses: ReadonlyMap<string, DprSiteItemUse>,
): DprSiteItemUse {
  const own = uses.get(id) ?? DPR_SITE_ITEM_UNUSED;
  const total = { ...own };
  for (const below of breakdown.descendantIds(id)) {
    const use = uses.get(below);
    if (!use) continue;
    total.projections += use.projections;
    total.recordedDays += use.recordedDays;
  }
  return total;
}

/** Whether an item can be deleted — with its sub-items: not while projections or work stand on it or under it. */
export function dprSiteItemRemoval(use: DprSiteItemUse): { allowed: boolean; reason?: string } {
  if (use.projections > 0) {
    return {
      allowed: false,
      reason: `It has ${use.projections} projection${use.projections === 1 ? "" : "s"}. Take them off in Projections first.`,
    };
  }
  if (use.recordedDays > 0) {
    return { allowed: false, reason: "Work is entered against it (or a sub-item under it), so it stays." };
  }
  return { allowed: true };
}

/* ── Checks ─────────────────────────────────────────────────────────────────────────────────── */

const slKey = (slNo: string): string => slNo.trim().toLowerCase();
const unitSame = (a: string, b: string): boolean =>
  a.toLowerCase().replace(/[^a-z0-9]/g, "") === b.toLowerCase().replace(/[^a-z0-9]/g, "");

const describeUse = (use: DprSiteItemUse): string =>
  [
    use.projections > 0 ? `${use.projections} projection${use.projections === 1 ? "" : "s"}` : "",
    use.recordedDays > 0 ? "work entered" : "",
  ]
    .filter(Boolean)
    .join(" and ");

/**
 * A main item as typed, before it is saved. Refused: no scope, no SL No or one already used in the
 * scope, no description or unit, a quantity that is not a number at the unit's precision, and —
 * once projections or work stand on it or under it (`use`, the subtree's) — a change of scope or
 * unit. Flagged: projections planning more than its quantity.
 */
export function checkDprSiteItem(input: {
  draft: DprSiteItemDraft;
  /** The item being edited; null for a new one. */
  editing: DprSiteItem | null;
  items: readonly DprSiteItem[];
  settings: Pick<DprSettings, "wholeNumberUnits">;
  use?: DprSiteItemUse;
}): { errors: string[]; warnings: string[] } {
  const { draft, editing, items, settings } = input;
  const use = input.use ?? DPR_SITE_ITEM_UNUSED;
  const errors: string[] = [];
  const warnings: string[] = [];
  const slNo = draft.slNo.trim();
  const description = draft.description.trim();
  const unit = draft.unit.trim();

  if (!(DPR_SCOPES as readonly string[]).includes(draft.scope)) errors.push("Choose the item's scope.");
  if (!slNo) errors.push("Give the item an SL No.");
  else if (slNo.length > DPR_SITE_ITEM_LIMITS.slNo) errors.push(`Keep the SL No to ${DPR_SITE_ITEM_LIMITS.slNo} characters.`);
  else {
    const clash = items.find(
      (item) => item.id !== editing?.id && item.scope === draft.scope && slKey(item.slNo) === slKey(slNo),
    );
    if (clash) errors.push(`SL No ${slNo} is already used in ${draft.scope} (${clash.description || "another item"}).`);
  }
  if (!description) errors.push("Describe the item.");
  else if (description.length > DPR_SITE_ITEM_LIMITS.description) {
    errors.push(`Keep the description to ${DPR_SITE_ITEM_LIMITS.description} characters.`);
  }
  if (!unit) errors.push("Give the item's unit.");
  else if (unit.length > DPR_SITE_ITEM_LIMITS.unit) errors.push(`Keep the unit to ${DPR_SITE_ITEM_LIMITS.unit} characters.`);
  if (draft.remarks.trim().length > DPR_SITE_ITEM_LIMITS.remarks) {
    errors.push(`Keep the remarks to ${DPR_SITE_ITEM_LIMITS.remarks} characters.`);
  }

  const qty = Number(draft.qty);
  if (!Number.isFinite(qty) || qty < 0) errors.push("The quantity must be a number, 0 or more.");
  else if (unit && !fitsUnitPrecision(qty, dprUnitDecimals(unit, settings))) {
    errors.push(precisionMessage(unit, dprUnitDecimals(unit, settings)));
  }

  if (editing) {
    const inUse = use.projections > 0 || use.recordedDays > 0;
    if (inUse && draft.scope !== editing.scope) {
      errors.push(`It has ${describeUse(use)} in ${editing.scope}, so its scope stays ${editing.scope}.`);
    }
    if (inUse && unit && !unitSame(unit, editing.unit)) {
      errors.push(`It has ${describeUse(use)} in ${editing.unit || "its unit"}, so its unit stays ${editing.unit || "as it is"}.`);
    }
  }

  if (Number.isFinite(qty) && qty > 0 && use.projectedQty > qty + 1e-9) {
    warnings.push(`Its projections plan ${use.projectedQty} ${unit}, more than the ${qty} ${unit} given for the whole item.`);
  }
  return { errors, warnings };
}

/**
 * Units typed on an item or its sub-items that are not in Daily Progress › Settings › Lists › Units
 * (any case or spacing matches): a word, never a stop. A project that emptied the list types freely.
 */
export function dprSiteUnitWarnings(typed: Iterable<string>, settings: Pick<DprSettings, "units">): string[] {
  if (settings.units.length === 0) return [];
  const missing: string[] = [];
  for (const unit of typed) {
    const text = String(unit ?? "").trim();
    if (!text || dprUnitInList(text, settings.units) || dprUnitInList(text, missing)) continue;
    missing.push(text);
  }
  if (missing.length === 0) return [];
  const names = missing.length === 1 ? missing[0] : `${missing.slice(0, -1).join(", ")} and ${missing[missing.length - 1]}`;
  return [
    `${names} ${missing.length === 1 ? "is" : "are"} not in the units list (Daily Progress › Settings › Lists). Pick from the list, or add ${missing.length === 1 ? "it" : "them"} there.`,
  ];
}

/** The next whole SL No for a new main item in a scope: one past the highest whole number used, or 1. */
export function nextDprSiteItemSlNo(items: readonly Pick<DprSiteItem, "scope" | "slNo">[], scope: DprScope): string {
  const whole = items
    .filter((item) => item.scope === scope && /^\d+$/.test(item.slNo.trim()))
    .map((item) => Number(item.slNo.trim()));
  return String(whole.length > 0 ? Math.max(...whole) + 1 : 1);
}

/* ── Already added? ─────────────────────────────────────────────────────────────────────────── */

const normal = (value: string): string => value.toLowerCase().replace(/\s+/g, " ").trim();

/**
 * Items and sub-items a typed name may mean (the user: "if the item is already added it ask to
 * select or add new item"): the same name exactly, then names containing it (from 3 characters),
 * in register order, in the scope.
 */
export function findDprSiteMatches(
  breakdown: Pick<DprBreakdown, "ordered">,
  query: { text: string; scope: DprScope; limit?: number },
): { exact: DprBreakdownNode[]; similar: DprBreakdownNode[] } {
  const wanted = normal(query.text);
  if (!wanted) return { exact: [], similar: [] };
  const inScope = breakdown.ordered.filter((node) => node.scope === query.scope);
  const exact = inScope.filter((node) => normal(node.description) === wanted);
  const similar =
    wanted.length >= 3
      ? inScope.filter((node) => normal(node.description) !== wanted && normal(node.description).includes(wanted))
      : [];
  const limit = query.limit ?? 5;
  return { exact: exact.slice(0, limit), similar: similar.slice(0, Math.max(0, limit - exact.length)) };
}

/* ── A list pasted from Excel ───────────────────────────────────────────────────────────────── */

export interface DprSitePastedRow {
  /** The row's line in the paste, from 1. */
  line: number;
  draft: DprSiteItemDraft;
  errors: string[];
}

/**
 * Excel's rows — SL No, description, unit, quantity, tab-separated — read as main items of one
 * scope, each checked as it would be added by hand (its SL No against the items there and the rows
 * above it). Sub-items are added on the item's own page.
 */
export function readDprSitePastedRows(
  pasted: string,
  input: { scope: DprScope; items: readonly DprSiteItem[]; settings: Pick<DprSettings, "wholeNumberUnits"> },
): DprSitePastedRow[] {
  const rows: DprSitePastedRow[] = [];
  const known: DprSiteItem[] = [...input.items];
  pasted.split(/\r?\n/).forEach((raw, index) => {
    if (!raw.trim()) return;
    const [slNo = "", description = "", unit = "", qtyText = ""] = raw.split("\t").map((cell) => cell.trim());
    const cleaned = qtyText.replace(/,/g, "");
    const draft: DprSiteItemDraft = { scope: input.scope, slNo, description, unit, qty: cleaned === "" ? 0 : Number(cleaned), remarks: "" };
    const { errors } = checkDprSiteItem({ draft, editing: null, items: known, settings: input.settings });
    rows.push({ line: index + 1, draft, errors });
    known.push({ id: `pasted-${index}`, scope: input.scope, slNo, description, unit, qty: Number.isFinite(draft.qty) ? draft.qty : 0 });
  });
  return rows;
}

/* ── Site entries as the engine's sheets ────────────────────────────────────────────────────── */

/**
 * The site's days as sheets of the main module's shape, one line per main item entered on — its
 * day's figure in its unit, rolled up from its sub-items by share — so the Projections screens show
 * work done against the site's projections exactly as the main ones do. A draft reads as a draft,
 * which those screens leave out.
 */
export function dprSiteEntriesAsSheets(
  entries: readonly DprSiteEntry[],
  input: { tree: DprSiteRollUpTree; unitOf: (itemId: string) => string },
): DprEntry[] {
  const { tree } = input;
  const linesOf = (entry: DprSiteEntry): Map<string, number> => {
    const byLine = new Map<string, number>();
    for (const line of entry.lines ?? []) {
      if (!line?.boqItemId) continue;
      byLine.set(line.boqItemId, (byLine.get(line.boqItemId) ?? 0) + dprNumber(line.qty));
    }
    return byLine;
  };
  /**
   * Where a parent is counted when all its sub-items are done, a day's figure is the units it
   * completed that day: counted work before the day's date, totted up in date order, is needed.
   */
  const countedBefore = new Map<string, ReadonlyMap<string, number>>();
  if (tree.allNeeded && tree.allNeeded.size > 0) {
    const running = new Map<string, number>();
    const counted = entries.filter(dprSiteEntryCounts);
    for (const date of [...new Set(entries.map((entry) => entry.date))].sort()) {
      countedBefore.set(date, new Map(running));
      for (const entry of counted) {
        if (entry.date !== date) continue;
        for (const [id, qty] of linesOf(entry)) running.set(id, tidy((running.get(id) ?? 0) + qty));
      }
    }
  }
  return entries.map((entry) => {
    const byLine = linesOf(entry);
    const before = countedBefore.get(entry.date);
    const rolled = rollUpDprSiteChange(tree, (id) => before?.get(id) ?? 0, (id) => byLine.get(id) ?? 0);
    const roots = [...new Set([...byLine.keys()].map((id) => tree.nodes.get(id)?.boqItemId ?? id))];
    return {
      id: entry.id,
      scope: entry.scope,
      date: entry.date,
      status: dprSiteEntryCounts(entry) ? "Submitted" : "Draft",
      lines: roots.map((itemId) => ({
        id: itemId,
        boqItemId: itemId,
        boqSlNo: "",
        description: "",
        unit: input.unitOf(itemId),
        plannedQty: 0,
        actualQty: Math.round((tree.nodes.has(itemId) ? (rolled.get(itemId) ?? 0) : (byLine.get(itemId) ?? 0)) * 1e6) / 1e6,
        actualEntered: true,
      })),
      manpower: entry.manpower ?? [],
      equipment: entry.equipment ?? [],
      // The rest of the site diary, for the site's reports (delays: weather, time lost, hindrances).
      weather: entry.weather ?? "",
      lostTimeHours: dprNumber(entry.lostTimeHours),
      lostTimeReason: entry.lostTimeReason ?? "",
      hindrances: entry.hindrances ?? "",
      remarks: entry.remarks ?? "",
      preparedByName: entry.preparedByName ?? "",
    } satisfies DprEntry;
  });
}

/* ── A day's items, for the daily entry ─────────────────────────────────────────────────────── */

/** One place the site types a figure: the lowest level of an item's tree (the item itself without sub-items). */
export interface DprSiteDayLeaf {
  /** The line's key, and the id its figure is stored against: the leaf's own id. */
  key: string;
  node: DprBreakdownNode;
  /** What it comes to on the item's month target, in its unit. */
  planned: number;
  unit: string;
}

/** A main item on the day: its tree, what is planned and done this month at every level. */
export interface DprSiteDayItem<T> {
  item: T;
  /** Its sub-items, depth first; empty when the item is entered on directly. */
  nodes: DprBreakdownNode[];
  leaves: DprSiteDayLeaf[];
  /** Planned this month per node (the item included), each in its own unit. */
  planned: ReadonlyMap<string, number>;
  /** Counted (submitted) this month per node, groups rolled up by share (an item keeps work entered on it). */
  done: ReadonlyMap<string, number>;
  /** The item's month target: what its projections plan for it in the month. */
  target: number;
}

/**
 * The scope's main items with their trees for a month: the item's target from its projections, and
 * every sub-item's share of it (its quantity per unit of the item × the target); what was done,
 * from the lowest level up, by share — the parent follows its children (the user, 2026-11-26).
 */
export function buildDprSiteDayItems<T extends { id: string; scope: DprScope }>(input: {
  items: readonly T[];
  breakdown: Pick<DprBreakdown, "nodes" | "descendantIds" | "leavesUnder" | "rollUp"> & { allNeeded?: ReadonlySet<string> };
  plan: Pick<DprPlan, "qtyInRange">;
  range: DprDateRange;
  scope?: DprScope;
  progress: Pick<DprSiteProgressIndex, "line">;
}): Array<DprSiteDayItem<T>> {
  const { items, breakdown, plan, range, scope, progress } = input;
  // Where all sub-items are needed, the month's figure is the units completed in it.
  const before = dprSiteBefore(range.startDate);
  const done = rollUpDprSiteChange(
    breakdown,
    (id) => progress.line(id, before),
    (id) => progress.line(id, range),
  );
  const result: Array<DprSiteDayItem<T>> = [];
  for (const item of items) {
    if (scope && item.scope !== scope) continue;
    const root = breakdown.nodes.get(item.id);
    if (!root) continue;
    const target = Math.round(plan.qtyInRange(item.id, range) * 1e6) / 1e6;
    const nodes = breakdown.descendantIds(item.id).map((id) => breakdown.nodes.get(id)!).filter(Boolean);
    const planned = new Map<string, number>([[item.id, target]]);
    // A sub-item's quantity in the tree is its share of the item's; on the target, the same share.
    for (const node of nodes) planned.set(node.id, root.qty > 0 ? Math.round(((target * node.qty) / root.qty) * 1e6) / 1e6 : 0);
    const leaves = breakdown.leavesUnder(item.id).map((node) => ({
      key: node.id,
      node,
      planned: planned.get(node.id) ?? 0,
      unit: node.unit,
    }));
    result.push({ item, nodes, leaves, planned, done, target });
  }
  return result;
}
