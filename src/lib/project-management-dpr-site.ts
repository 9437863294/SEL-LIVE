/**
 * Daily Progress — Site progress: the field sub-module where site staff log work every day against
 * a site-level breakdown of the month's targets, and Head Office reviews those logs and pushes them
 * into the main module's sheets on each scope's recording schedule.
 *
 * The user's specification (2026-11-26, "Field Daily Progress & HO Review Sub-Module"):
 *
 *  1. **Targets are inherited.** A BOQ item's target for a month is what the main module's
 *     projections plan for it in that month (`plan.qtyInRange` over the month, whatever period the
 *     projections were set at). Nothing is typed twice: that figure is the ceiling for the item's
 *     site breakdown.
 *  2. **Breakdown.** Planners or site leads split an item into sub-items, and those into sub-items
 *     of their own (`DPR_SITE_MAX_DEPTH` levels). Each sub-item's quantity is for ONE unit of its
 *     parent (the user: "100 mtr road we will add sub item for 1 mtr"), so the month's figures follow
 *     the target; a sub-item with sub-items of its own may leave it blank — it then covers all of its
 *     parent. Each may carry a share % of its parent; blank shares are worked out. (This replaces the
 *     spec's "children may not add up to more than their parent": per unit, a road's four layers are
 *     each 1 m per metre.)
 *  3. **Daily entry.** Site staff always log daily — one entry per scope per day, whatever the main
 *     module's schedule — on the leaves: the item itself when it has no breakdown. A group, and the
 *     item, roll their children's figures up.
 *  4. **Review and push.** HO reviews the entries of each of the main module's recording windows
 *     (`dprSheetCover`: the day itself on a daily scope, the days since the previous recording day
 *     on a weekly or specific-days one), approves them or returns them to the site, may put its own
 *     figure in place of an item's site total (with a reason), and pushes: the window's totals per
 *     BOQ item go onto the main sheet for that scope and recording day, as a draft HO completes and
 *     submits in Record progress, where every sheet rule still applies.
 *  5. **Traceability, locking, isolation.** The main sheet keeps a trace of the push — the site
 *     entries, the day-by-day totals, any figure HO changed. A pushed entry is locked; only an HO
 *     user with the Reopen action sends it back to the site. Site entries are a collection of their
 *     own, so nothing the site types reaches the dashboard, reports or billing until it is pushed
 *     and the main sheet is submitted.
 *
 * Pure — no Firebase, no React — so it is tested with `node --experimental-strip-types --test`.
 */

import {
  dprNumber,
  eachDayInRange,
  endOfMonth,
  parseIsoDate,
  type DprBoqLike,
  type DprDateRange,
  type DprEntry,
  type DprEquipmentLine,
  type DprLine,
  type DprManpowerLine,
  type DprScope,
  type DprSitePushDiary,
  type DprSitePushEquipment,
  type DprSitePushLine,
  type DprSitePushManpower,
  type DprSitePushTrace,
} from "./project-management-dpr.ts";
import {
  dprCalendar,
  dprCompletionOn,
  dprShortDate,
  dprUnitDecimals,
  fitsUnitPrecision,
  precisionMessage,
  roundToDecimals,
  type DprActualIndex,
  type DprPlan,
  type DprSettings,
} from "./project-management-dpr-plan.ts";
import {
  dprIsRecordingDay,
  dprNextRecordingDay,
  dprScopeScheduleOf,
  dprSheetCover,
  type DprScopeSchedule,
  type DprWorkingDays,
} from "./project-management-dpr-schedule.ts";

/* ── Where it lives ─────────────────────────────────────────────────────────────────────────── */

/** `projects/{globalProjectId}/dprSitePlans/{month}~{boqItemId}` — one item's breakdown for a month. */
export const DPR_SITE_PLAN_COLLECTION = "dprSitePlans";
/** `projects/{globalProjectId}/dprSiteEntries/{scope}-{date}` — one scope's site log for a day. */
export const DPR_SITE_ENTRY_COLLECTION = "dprSiteEntries";

/**
 * Its own permission, so site staff can be given the field screens without the main module:
 * View, Record (site staff), Break Down (planners and site leads), Review (HO: approve, return,
 * push) and Reopen (HO: send a pushed entry back to the site).
 */
export const DPR_SITE_PERMISSION_RESOURCE = "Project Management.Site Progress";
export const DPR_SITE_BASE_PATH = "/project-management/dpr/site";

/** Levels of sub-items below a BOQ item: sub-item, sub-of-sub, and two more. */
export const DPR_SITE_MAX_DEPTH = 4;

/** Float sums of 0.667s drift; six places is far below any measured quantity. */
const tidy = (value: number): number => Math.round(value * 1e6) / 1e6;
const EPSILON = 1e-9;

const QTY_FORMAT = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 3 });
const fmtQty = (value: number): string => QTY_FORMAT.format(roundToDecimals(value, 3));

/* ── Months ─────────────────────────────────────────────────────────────────────────────────── */

const MONTH_PATTERN = /^\d{4}-\d{2}$/;
const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-11" for any day in November 2026. */
export const dprMonthOf = (isoDate: string): string => String(isoDate ?? "").slice(0, 7);

export const isDprMonth = (value: unknown): value is string =>
  typeof value === "string" && MONTH_PATTERN.test(value) && parseIsoDate(`${value}-01`) !== null;

/** The month's first and last day. */
export function dprMonthRange(month: string): DprDateRange {
  const startDate = `${month}-01`;
  if (!isDprMonth(month)) return { startDate: "", endDate: "" };
  return { startDate, endDate: endOfMonth(startDate) };
}

export function shiftDprMonth(month: string, delta: number): string {
  const date = parseIsoDate(`${month}-01`);
  if (!date) return month;
  const shifted = new Date(date.getFullYear(), date.getMonth() + delta, 1);
  return `${shifted.getFullYear()}-${String(shifted.getMonth() + 1).padStart(2, "0")}`;
}

/** "Nov 2026". */
export function formatDprMonth(month: string): string {
  const date = parseIsoDate(`${month}-01`);
  return date ? `${MONTH_NAMES[date.getMonth()]} ${date.getFullYear()}` : month;
}

/* ── The breakdown ──────────────────────────────────────────────────────────────────────────── */

/**
 * One sub-item of a breakdown. Its quantity is for ONE unit of its parent — of the BOQ item at the
 * top, else of the sub-item above it (the user, 2026-11-26: "like 100 mtr road we will add sub item
 * for 1 mtr not for 100"). Its planned quantity in a month is that × the per-unit quantities above
 * it × the month's target, so the breakdown never needs typing again when the target changes.
 */
export interface DprSiteNode {
  /** Unique (generated); kept when a breakdown carries over, so entries stay attached. */
  id: string;
  /** null: directly under the BOQ item. */
  parentId: string | null;
  description: string;
  /**
   * Per one unit of its parent, in its own unit: 1 m of earthwork per 1 m of road, 0.45 Cum… 0 —
   * left blank — on a sub-item with sub-items of its own, in its parent's unit: it covers all of its
   * parent, 1 per unit (the user: "only sub item are need to update, the parent will auto update").
   */
  qty: number;
  /** Its own unit; blank uses its parent's (the BOQ item's at the top). */
  unit?: string;
  /**
   * Its share of its parent's progress, in percent (the user, 2026-11-26: "add share % for each sub
   * item"). null — blank — shares automatically (`buildDprSiteTree`).
   */
  share?: number | null;
  /** Position among its siblings. */
  order: number;
}

/** A BOQ item's breakdown for one month. */
export interface DprSitePlan {
  /** `dprSitePlanId(month, boqItemId)`. */
  id: string;
  month: string;
  scope: DprScope;
  /** The main module's leaf it breaks down: a BOQ line, or one of its sub-items there. */
  boqItemId: string;
  nodes: DprSiteNode[];
  /**
   * "perUnit": quantities are per one unit of the parent. Absent on a breakdown saved before
   * 2026-11-26, whose quantities were the month's own in the item's unit; it is read per unit by
   * dividing each by its parent's (`dprSitePlanNodes`), so it means what it meant.
   */
  basis?: "perUnit";
  createdAt?: unknown;
  createdBy?: string;
  createdByName?: string;
  updatedAt?: unknown;
  updatedBy?: string;
  updatedByName?: string;
}

export type DprSitePlanDraft = Pick<DprSitePlan, "month" | "scope" | "boqItemId" | "nodes">;

export const dprSitePlanId = (month: string, boqItemId: string): string => `${month}~${boqItemId}`;

/**
 * The breakdown in force for an item in a month (the user, 2026-11-26: "if a item is breaked up in
 * the previously then no need to break up again"): the month's own, or else the latest earlier
 * month's, carried over as it is — same sub-items, same ids, same quantities — so the site records
 * against it straight away. Adjusting it saves the month's own copy with the same ids, so days
 * already entered against the carried-over sub-items stay attached. A month saved with no sub-items
 * (cleared) is a breakdown of its own: nothing, carried on until the item is broken down again.
 */
export function resolveDprSitePlan(
  plans: readonly DprSitePlan[],
  boqItemId: string,
  month: string,
): { plan: DprSitePlan | null; own: DprSitePlan | null; inheritedFrom: string | null } {
  let latest: DprSitePlan | null = null;
  let own: DprSitePlan | null = null;
  for (const candidate of plans) {
    if (candidate.boqItemId !== boqItemId || !isDprMonth(candidate.month) || candidate.month > month) continue;
    if (candidate.month === month) own = candidate;
    if (!latest || candidate.month > latest.month) latest = candidate;
  }
  if (!latest || latest.nodes.length === 0) return { plan: null, own, inheritedFrom: null };
  return { plan: latest, own, inheritedFrom: latest.month === month ? null : latest.month };
}

/**
 * A breakdown's sub-items, per unit of their parent. One saved before quantities were per unit held
 * the month's own quantities in the item's unit: each is divided by its parent's — the item's target
 * in that month at the top — so it reads exactly as it did.
 *
 * Those were saved under "sub-items never add up to more than what they divide". One without the
 * marker that breaks that rule cannot be such a breakdown: it was saved per unit while the marker
 * came in (2026-11-26), and is read as it stands. Read as month figures, its sub-items divided by a
 * tiny parent showed nonsense (a parent at 0 with each child at 1 on a 5,000 target).
 */
export function dprSitePlanNodes(
  plan: DprSitePlan | null,
  monthTargetOf: (month: string) => number,
): DprSiteNode[] {
  if (!plan) return [];
  if (plan.basis === "perUnit") return plan.nodes;
  const target = dprNumber(monthTargetOf(plan.month));
  const byId = new Map(plan.nodes.map((node) => [node.id, node]));
  const sums = new Map<string | null, number>();
  for (const node of plan.nodes) {
    const parentId = node.parentId ?? null;
    if (parentId !== null && !byId.has(parentId)) continue;
    sums.set(parentId, (sums.get(parentId) ?? 0) + Math.max(0, dprNumber(node.qty)));
  }
  for (const [parentId, sum] of sums) {
    const ceiling = parentId === null ? target : dprNumber(byId.get(parentId)?.qty);
    if (ceiling > 0 && sum > ceiling + 1e-6) return plan.nodes;
  }
  return plan.nodes.map((node) => {
    const parentQty = node.parentId ? dprNumber(byId.get(node.parentId)?.qty) : target;
    return { ...node, qty: parentQty > 0 ? dprNumber(node.qty) / parentQty : dprNumber(node.qty) };
  });
}

export interface DprSiteTreeNode extends DprSiteNode {
  /** 1 directly under the BOQ item, 2 below that, and so on. */
  depth: number;
  /** "1", "1.2", "1.2.1" — numbered by position under the BOQ item. */
  slNo: string;
  children: DprSiteTreeNode[];
  isLeaf: boolean;
  /** Ancestors' ids, top first. */
  ancestorIds: string[];
  /** Its unit: its own, else its parent's (the BOQ item's at the top). */
  unit: string;
  /** In force: as typed, or 1 where a parent in its parent's unit was left blank (`qtyAuto`). */
  qty: number;
  /** Left blank on a sub-item with sub-items of its own, in its parent's unit: it covers all of it. */
  qtyAuto: boolean;
  /** The share typed, in percent; null when left blank. */
  share: number | null;
  /**
   * Its share of its parent when progress rolls up, 0–1 (`dprSiteSiblingWeights`): the share typed,
   * or one worked out.
   */
  weight: number;
  /** Its quantity per one unit of the BOQ item: the per-unit quantities down its path multiplied. */
  perItemUnit: number;
  /** What one unit of it is worth in the BOQ item's unit: weight ÷ per-unit quantity, down its path. */
  toItem: number;
}

export interface DprSiteTree {
  roots: DprSiteTreeNode[];
  nodes: ReadonlyMap<string, DprSiteTreeNode>;
  /** Depth first, the order a tree table lists them. */
  ordered: DprSiteTreeNode[];
  leaves: DprSiteTreeNode[];
  /** Records the tree cannot place (a missing parent, a loop): never shown, never counted. */
  orphans: DprSiteNode[];
}

const unitKey = (unit: unknown): string =>
  String(unit ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");

/** A share as typed: a number in percent, or null for blank. Anything else stays for the checks to refuse. */
const typedShare = (value: unknown): number | null =>
  value === null || value === undefined || value === "" ? null : Number(value);

/** A share that counts, 0–1: above 0, at most 100%. Anything else counts as blank. */
const shareWeight = (share: number | null): number | null =>
  typeof share === "number" && Number.isFinite(share) && share > 0 ? Math.min(1, share / 100) : null;

/**
 * Each sibling's share of their parent, 0–1, in order.
 *
 * Shares typed are used as they are. With none typed, siblings all in the parent's unit share by
 * quantity — each per-unit quantity over the larger of 1 and their sum — so parts of it (a tower's
 * legs, 0.25 each) add up, stages each covering all of it (a road's layers, 1 each) average, and
 * parts covering less than all of it leave it short (flagged); siblings in other units share
 * equally. With some typed, the blank ones split what is left: by quantity when all of them are in
 * the parent's unit, else equally — as the main module's sub-items do (`effectiveWeights`).
 */
export function dprSiteSiblingWeights(
  siblings: ReadonlyArray<{ qty: number; unit: string; share: number | null }>,
  parentUnit: string,
): number[] {
  const typed = siblings.map((sibling) => shareWeight(sibling.share));
  const blank = siblings.filter((_, index) => typed[index] === null);
  const inParentUnit = (sibling: { unit: string }) => unitKey(sibling.unit) === unitKey(parentUnit);
  if (blank.length === siblings.length) {
    const sameUnit = siblings.every(inParentUnit);
    const sum = siblings.reduce((total, sibling) => total + Math.max(0, sibling.qty), 0);
    return siblings.map((sibling) =>
      sameUnit ? (sibling.qty > 0 ? sibling.qty / Math.max(1, sum) : 0) : 1 / siblings.length,
    );
  }
  const left = Math.max(0, 1 - typed.reduce<number>((total, weight) => total + (weight ?? 0), 0));
  const byQty = blank.every((sibling) => inParentUnit(sibling) && sibling.qty > 0);
  const blankSum = blank.reduce((total, sibling) => total + Math.max(0, sibling.qty), 0);
  return siblings.map(
    (sibling, index) =>
      typed[index] ?? (byQty && blankSum > 0 ? (left * sibling.qty) / blankSum : left / blank.length),
  );
}

/** The breakdown as a tree, with each sub-item's unit, share and worth in the item's unit. */
export function buildDprSiteTree(nodes: readonly DprSiteNode[], itemUnit = ""): DprSiteTree {
  const valid = nodes.filter((node) => node && typeof node.id === "string" && node.id);
  const ids = new Set(valid.map((node) => node.id));
  const byParent = new Map<string | null, DprSiteNode[]>();
  const orphans: DprSiteNode[] = [];
  for (const node of valid) {
    const parentId = node.parentId ?? null;
    if (parentId !== null && !ids.has(parentId)) {
      orphans.push(node);
      continue;
    }
    const siblings = byParent.get(parentId) ?? [];
    siblings.push(node);
    byParent.set(parentId, siblings);
  }
  const childrenOf = (parentId: string | null): DprSiteNode[] =>
    [...(byParent.get(parentId) ?? [])].sort(
      (a, b) => dprNumber(a.order) - dprNumber(b.order) || a.id.localeCompare(b.id),
    );

  const map = new Map<string, DprSiteTreeNode>();
  const ordered: DprSiteTreeNode[] = [];
  const leaves: DprSiteTreeNode[] = [];
  const placeUnder = (
    parentId: string | null,
    parent: { unit: string; depth: number; slNo: string; ancestorIds: string[]; perItemUnit: number; toItem: number },
  ): DprSiteTreeNode[] => {
    const siblings = childrenOf(parentId).map((sibling) => {
      const unit = String(sibling.unit ?? "").trim() || parent.unit;
      const typed = dprNumber(sibling.qty);
      // A parent left blank in its parent's unit covers all of it: 1 per unit.
      const qtyAuto = typed === 0 && byParent.has(sibling.id) && unitKey(unit) === unitKey(parent.unit);
      return { node: sibling, unit, qty: qtyAuto ? 1 : typed, qtyAuto, share: typedShare(sibling.share) };
    });
    const weights = dprSiteSiblingWeights(siblings, parent.unit);
    return siblings.map(({ node: sibling, unit, qty, qtyAuto, share }, index) => {
      const weight = weights[index];
      const slNo = parent.slNo ? `${parent.slNo}.${index + 1}` : String(index + 1);
      const placed: DprSiteTreeNode = {
        id: sibling.id,
        parentId: sibling.parentId ?? null,
        description: String(sibling.description ?? ""),
        qty,
        qtyAuto,
        unit,
        share,
        order: dprNumber(sibling.order),
        depth: parent.depth + 1,
        slNo,
        children: [],
        isLeaf: true,
        ancestorIds: parent.ancestorIds,
        weight,
        perItemUnit: parent.perItemUnit * qty,
        toItem: qty > 0 ? (parent.toItem * weight) / qty : 0,
      };
      map.set(sibling.id, placed);
      ordered.push(placed);
      placed.children = placeUnder(sibling.id, {
        unit: placed.unit,
        depth: placed.depth,
        slNo,
        ancestorIds: [...parent.ancestorIds, sibling.id],
        perItemUnit: placed.perItemUnit,
        toItem: placed.toItem,
      });
      placed.isLeaf = placed.children.length === 0;
      if (placed.isLeaf) leaves.push(placed);
      return placed;
    });
  };
  const roots = placeUnder(null, { unit: itemUnit, depth: 0, slNo: "", ancestorIds: [], perItemUnit: 1, toItem: 1 });
  // A loop (A under B under A) is never reached from the top: count it as an orphan.
  for (const node of valid) if (!map.has(node.id) && !orphans.includes(node)) orphans.push(node);
  return { roots, nodes: map, ordered, leaves, orphans };
}

/** Every node below `id`, depth first. */
export function dprSiteDescendantIds(tree: DprSiteTree, id: string): string[] {
  const node = tree.nodes.get(id);
  if (!node) return [];
  const ids: string[] = [];
  const walk = (current: DprSiteTreeNode) => {
    for (const child of current.children) {
      ids.push(child.id);
      walk(child);
    }
  };
  walk(node);
  return ids;
}

export interface DprSiteAllocation {
  subItems: number;
  /** The sub-items the site records against. */
  leaves: number;
}

export function dprSiteAllocation(tree: DprSiteTree): DprSiteAllocation {
  return { subItems: tree.ordered.length, leaves: tree.leaves.length };
}

/**
 * Figures rolled up the breakdown, each in its own unit: a leaf's is its own; a group's is its
 * children's turned into its unit (each child's figure ÷ its per-unit quantity × its share) and
 * added up — the parent follows its children (the user: "the parent will auto update based on the
 * child"). Parts of it add up, stages each covering all of it average, other units count equally.
 */
export function dprSiteRollUp(tree: DprSiteTree, leafQty: (node: DprSiteTreeNode) => number): Map<string, number> {
  const rolled = new Map<string, number>();
  const value = (node: DprSiteTreeNode): number => {
    const own = node.isLeaf
      ? dprNumber(leafQty(node))
      : node.children.reduce((total, child) => total + (child.qty > 0 ? (child.weight * value(child)) / child.qty : 0), 0);
    rolled.set(node.id, tidy(own));
    return own;
  };
  for (const root of tree.roots) value(root);
  return rolled;
}

/** The leaves' figures in the BOQ item's unit — what the item stands at. */
export function dprSiteItemValue(tree: DprSiteTree, leafQty: (node: DprSiteTreeNode) => number): number {
  return tidy(tree.leaves.reduce((sum, leaf) => sum + dprNumber(leafQty(leaf)) * leaf.toItem, 0));
}

/** "1.2 Leg A" — a node as messages and tooltips name it. */
export const dprSiteNodeLabel = (node: Pick<DprSiteTreeNode, "slNo" | "description">): string =>
  `${node.slNo} ${String(node.description ?? "").trim()}`.trim();

/** A breakdown copied with fresh ids (kept for tools; a carried-over breakdown keeps its ids). */
export function copyDprSiteNodes(nodes: readonly DprSiteNode[], newId: () => string): DprSiteNode[] {
  const tree = buildDprSiteTree(nodes);
  const idFor = new Map<string, string>();
  for (const node of tree.ordered) idFor.set(node.id, newId());
  return tree.ordered.map((node) => {
    const original = nodes.find((candidate) => candidate.id === node.id);
    return {
      id: idFor.get(node.id)!,
      parentId: node.parentId ? (idFor.get(node.parentId) ?? null) : null,
      description: node.description,
      // As typed: a parent left blank stays blank.
      qty: node.qtyAuto ? 0 : node.qty,
      unit: original?.unit ?? "",
      share: node.share,
      order: node.order,
    };
  });
}

export interface DprSiteCheck {
  errors: string[];
  warnings: string[];
}

const PCT_FORMAT = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 });
const fmtPct = (value: number): string => PCT_FORMAT.format(roundToDecimals(value, 2));
const SMALL_FORMAT = new Intl.NumberFormat("en-IN", { maximumSignificantDigits: 2 });
/** A quantity per unit: up to six places (0.000125 of a lamp post per metre). */
const PER_UNIT_FORMAT = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 6 });

/** "1.1", "1.1 and 1.2", "1.1, 1.2 and 1.3". */
const andList = (labels: readonly string[]): string =>
  labels.length <= 1 ? (labels[0] ?? "") : `${labels.slice(0, -1).join(", ")} and ${labels[labels.length - 1]}`;

/**
 * Whether a month's breakdown can be saved.
 *
 * Blocking: a sub-item without a description or a unit; a quantity per unit of its parent that is
 * not above zero — a sub-item with sub-items of its own, in its parent's unit, may leave it blank
 * (it covers all of its parent); deeper than `DPR_SITE_MAX_DEPTH`; a share that is not above 0 and at
 * most 100% (two decimals), shares under one parent adding up to more than 100% or leaving nothing
 * for a blank one; and — so nothing is counted twice or lost — deleting, splitting or re-uniting a
 * sub-item the site recorded against this month.
 *
 * Flagged only: a parent its sub-items cannot complete (parts in its unit covering less than all of
 * each unit of it, or shares all typed and short of 100%); a sub-item that comes to too little on
 * the month's target to record; progress recorded this month that the new quantities or shares
 * count differently; and work entered on the item itself before it was broken down. Quantities are
 * per unit, so there is no ceiling on what sub-items add up to: a road's four layers are each 1 m
 * per metre of road.
 */
export function checkDprSitePlan(input: {
  nodes: readonly DprSiteNode[];
  /** The item's target for the month, from the main module's projections. */
  target: number;
  item: Pick<DprBoqLike, "boqSlNo" | "erpSlNo" | "unit">;
  month: string;
  settings?: Pick<DprSettings, "wholeNumberUnits">;
  /** Node ids site entries recorded against in this month, in any status. */
  recorded: ReadonlySet<string>;
  /** The breakdown in force before this edit, to tell what was deleted or re-united. */
  stored?: readonly DprSiteNode[];
  /** Counted site progress this month on the item itself (entered before it had a breakdown). */
  itemDone?: number;
}): DprSiteCheck {
  const { nodes, item, month, recorded } = input;
  const target = dprNumber(input.target);
  const errors: string[] = [];
  const warnings: string[] = [];
  const itemUnit = item.unit || "";
  const itemLabel = item.boqSlNo || item.erpSlNo || "This BOQ item";
  const monthText = formatDprMonth(month);
  const tree = buildDprSiteTree(nodes, itemUnit);

  if (tree.ordered.length > 0 && !(target > 0)) {
    errors.push(`${itemLabel} has nothing projected in ${monthText}. Set its projection for the month first.`);
  }
  if (tree.orphans.length > 0) {
    errors.push("A sub-item has lost the line it sat under. Delete it and add it again.");
  }

  const decimalsOf = (unit: string) => dprUnitDecimals(unit, input.settings ?? { wholeNumberUnits: [] });
  for (const node of tree.ordered) {
    const label = node.slNo;
    const parent = node.parentId ? tree.nodes.get(node.parentId) : null;
    const parentUnit = parent ? parent.unit : itemUnit;
    const parentName = parent ? dprSiteNodeLabel(parent) : itemLabel;
    if (node.depth > DPR_SITE_MAX_DEPTH) {
      errors.push(`${label}: sub-items go at most ${DPR_SITE_MAX_DEPTH} levels below the BOQ item.`);
    }
    if (!node.description.trim()) errors.push(`${label}: describe the sub-item.`);
    if (!node.unit.trim()) errors.push(`${label}: give the unit it is measured in.`);
    if (!(node.qty > 0)) {
      errors.push(
        !node.isLeaf && node.qty === 0
          ? // A blank parent covers all of its parent only in the same unit; in another it needs a figure.
            `${label}: it is in ${node.unit}, not ${parentUnit || "its parent's unit"}, so enter how much of it 1 ${parentUnit || "unit"} of ${parentName} takes.`
          : `${label}: enter its quantity per 1 ${parentUnit || "unit"} of ${parentName}, more than zero.`,
      );
    } else if (!node.qtyAuto && !fitsUnitPrecision(node.qty, 6)) {
      errors.push(`${label}: use at most 6 decimals for a quantity per unit.`);
    }
    if (node.share !== null) {
      if (!Number.isFinite(node.share) || node.share <= 0 || node.share > 100) {
        errors.push(`${label}: its share of ${parentName} must be above 0 and at most 100%, or left blank.`);
      } else if (!fitsUnitPrecision(node.share, 2)) {
        errors.push(`${label}: use at most 2 decimals for a share.`);
      }
    }
    if (recorded.has(node.id) && !node.isLeaf) {
      errors.push(
        `${dprSiteNodeLabel(node)}: site progress is already recorded against it this month, so it cannot be split into sub-items. Add the new work beside it instead.`,
      );
    }
  }

  // Deleting a sub-item the site recorded against, or changing its unit, would change what was entered.
  if (input.stored) {
    const storedTree = buildDprSiteTree(input.stored, itemUnit);
    const recounted: string[] = [];
    for (const node of storedTree.ordered) {
      if (!recorded.has(node.id)) continue;
      const now = tree.nodes.get(node.id);
      if (!now) {
        errors.push(`${dprSiteNodeLabel(node)}: site progress is recorded against it this month, so it cannot be deleted.`);
      } else if (unitKey(now.unit) !== unitKey(node.unit)) {
        errors.push(
          `${dprSiteNodeLabel(now)}: site progress is recorded against it in ${node.unit} this month, so its unit cannot change.`,
        );
      } else if (now.isLeaf && Math.abs(now.toItem - node.toItem) > 1e-9 * Math.max(1, Math.abs(node.toItem))) {
        recounted.push(dprSiteNodeLabel(now));
      }
    }
    // A share or quantity changed, or a sub-item added beside them: what they did counts differently.
    if (recounted.length > 0) {
      warnings.push(
        `Site progress already recorded this month on ${andList(recounted)} will count differently toward ${itemLabel} under the new quantities and shares. Days already pushed to the DPR sheet stay as they were pushed.`,
      );
    }
  }

  // What a parent's sub-items cannot complete, and shares that do not add up.
  const checkLevel = (children: readonly DprSiteTreeNode[], unit: string, name: string) => {
    if (children.length === 0) return;
    const typed = children.filter((child) => child.share !== null);
    if (typed.length === 0) {
      // Parts in the parent's unit that do not cover all of it leave it short of complete.
      if (!children.every((child) => unitKey(child.unit) === unitKey(unit))) return;
      const sum = tidy(children.reduce((total, child) => total + child.qty, 0));
      if (sum > 0 && sum < 1 - EPSILON) {
        warnings.push(
          `${name}: its sub-items cover ${PER_UNIT_FORMAT.format(sum)} of each ${unit || "unit"}, so it cannot be completed through them alone.`,
        );
      }
      return;
    }
    // A share out of range has its own error.
    if (!typed.every((child) => shareWeight(child.share) !== null && (child.share as number) <= 100)) return;
    const total = tidy(typed.reduce((sum, child) => sum + (child.share as number), 0));
    const blank = children.filter((child) => child.share === null);
    if (total > 100 + 1e-6) {
      errors.push(`Shares under ${name} add up to ${fmtPct(total)}%. They can be at most 100%.`);
    } else if (blank.length > 0 && total > 100 - 1e-6) {
      errors.push(
        `Shares under ${name} already make 100%, so ${andList(blank.map((child) => child.slNo))} would count for nothing. Give ${blank.length === 1 ? "it" : "them"} a share, or lower the others.`,
      );
    } else if (blank.length === 0 && total < 100 - 1e-6) {
      warnings.push(
        `Shares under ${name} add up to ${fmtPct(total)}%, so ${fmtPct(100 - total)}% of it is under no sub-item and it cannot be completed through them.`,
      );
    }
  };
  checkLevel(tree.roots, itemUnit, itemLabel);
  for (const node of tree.ordered) if (!node.isLeaf) checkLevel(node.children, node.unit, dprSiteNodeLabel(node));

  // A sub-item that comes to too little on the target to record: its quantity per unit, or one above
  // it, is likely wrong (a parent at 0.0001 per unit). Only the first on a branch is named.
  if (target > 0) {
    const flagged = new Set<string>();
    for (const node of tree.ordered) {
      if (!(node.qty > 0) || node.ancestorIds.some((id) => flagged.has(id))) continue;
      const monthQty = target * node.perItemUnit;
      if (roundToDecimals(monthQty, decimalsOf(node.unit)) !== 0) continue;
      flagged.add(node.id);
      warnings.push(
        `${dprSiteNodeLabel(node)}: on the ${monthText} target of ${fmtQty(target)} ${itemUnit} it comes to only ${SMALL_FORMAT.format(monthQty)} ${node.unit}, too little to record. Check its quantity per unit${node.depth > 1 ? " and those above it" : ""}.`,
      );
    }
  }

  const itemDone = dprNumber(input.itemDone);
  if (tree.ordered.length > 0 && itemDone > 0) {
    warnings.push(
      `${fmtQty(itemDone)} ${itemUnit} was entered on ${itemLabel} itself this month, before it had sub-items. It stays in the item's total but under no sub-item.`,
    );
  }

  return { errors, warnings };
}

/** Whatever is stored, as a breakdown every screen can rely on. */
export function sanitizeDprSitePlan(raw: Record<string, unknown> & { id: string }): DprSitePlan {
  const nodes = Array.isArray(raw.nodes) ? raw.nodes : [];
  return {
    ...(raw as unknown as DprSitePlan),
    id: raw.id,
    month: isDprMonth(raw.month) ? raw.month : String(raw.id).split("~")[0] ?? "",
    scope: raw.scope as DprScope,
    boqItemId: typeof raw.boqItemId === "string" ? raw.boqItemId : String(raw.id).split("~")[1] ?? "",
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
      }))
      .filter((node) => node.id),
    basis: raw.basis === "perUnit" ? "perUnit" : undefined,
  };
}

/* ── Site entries ───────────────────────────────────────────────────────────────────────────── */

/**
 *  - `Draft`: the site saved it and can still change it.
 *  - `Submitted`: sent to Head Office; locked for the site.
 *  - `Approved`: Head Office checked the day; it is pushed with its window.
 *  - `Returned`: Head Office sent it back with a reason (a return, or a reopen of a pushed entry);
 *    the site corrects it and submits again.
 *  - `Pushed`: its quantities are on the main sheet. Locked until Head Office reopens it.
 */
export const DPR_SITE_STATUSES = ["Draft", "Submitted", "Approved", "Returned", "Pushed"] as const;
export type DprSiteStatus = (typeof DPR_SITE_STATUSES)[number];

/** One leaf's figure for the day. */
export interface DprSiteLine {
  /** `dprSiteLineKey(boqItemId, nodeId)`. */
  key: string;
  boqItemId: string;
  /** The breakdown sub-item, or "" when the item has no breakdown and is recorded on directly. */
  nodeId: string;
  qty: number;
  remarks?: string;
}

export interface DprSiteEntry {
  /** `dprSiteEntryId(scope, date)`. */
  id: string;
  scope: DprScope;
  date: string;
  status: DprSiteStatus;
  lines: DprSiteLine[];
  /**
   * Who was on site that day, by trade (the user, 2026-11-26: "site employee should also enter
   * manpower daily"). Absent on an entry saved before manpower was asked for.
   */
  manpower?: DprManpowerLine[];
  /**
   * The rest of the site diary, as the DPR sheet keeps it (the user, 2026-11-26: "keep all of this
   * things over here"): plant on site and its hours, the weather, time lost and why, hindrances.
   * Absent on an entry saved before the site kept them.
   */
  equipment?: DprEquipmentLine[];
  weather?: string;
  lostTimeHours?: number;
  lostTimeReason?: string;
  hindrances?: string;
  /** The day's remark: the weather that stopped work, a material that did not arrive. */
  remarks?: string;
  preparedByName?: string;
  submittedAt?: unknown;
  submittedBy?: string;
  submittedByName?: string;
  approvedAt?: unknown;
  approvedBy?: string;
  approvedByName?: string;
  returnedAt?: unknown;
  returnedBy?: string;
  returnedByName?: string;
  /** Why Head Office sent it back — a return, or a reopen after a push. Kept as history. */
  returnReason?: string;
  reopenedAt?: unknown;
  reopenedBy?: string;
  reopenedByName?: string;
  pushedAt?: unknown;
  pushedBy?: string;
  pushedByName?: string;
  /** The main sheet (`dprEntries` id) its quantities went onto. */
  pushedTo?: string;
  createdAt?: unknown;
  createdBy?: string;
  createdByName?: string;
  updatedAt?: unknown;
  updatedBy?: string;
  updatedByName?: string;
}

export const dprSiteEntryId = (scope: DprScope, date: string): string => `${scope}-${date}`;

export const dprSiteLineKey = (boqItemId: string, nodeId: string): string =>
  nodeId ? `${boqItemId}~${nodeId}` : boqItemId;

/** Submitted, approved or pushed: what Head Office counts. A draft, or one sent back, is not. */
export const dprSiteEntryCounts = (entry: Pick<DprSiteEntry, "status">): boolean =>
  entry.status === "Submitted" || entry.status === "Approved" || entry.status === "Pushed";

/** The site may change it: a new day, a draft, or one Head Office sent back. */
export const dprSiteEntryEditable = (entry: Pick<DprSiteEntry, "status"> | null | undefined): boolean =>
  !entry || entry.status === "Draft" || entry.status === "Returned";

/** What a reviewer may do with an entry. */
export function dprSiteReviewActions(
  entry: Pick<DprSiteEntry, "status">,
  access: { canReview: boolean; canReopen: boolean },
): { approve: boolean; returnToSite: boolean; reopen: boolean } {
  return {
    approve: access.canReview && entry.status === "Submitted",
    returnToSite: access.canReview && (entry.status === "Submitted" || entry.status === "Approved"),
    reopen: access.canReopen && entry.status === "Pushed",
  };
}

/* ── Site entries as records (the site's log, after Record progress's) ──────────────────────── */

/** An allowed action, or why not — the reason goes on the disabled button. */
export interface DprSiteRecordAction {
  allowed: boolean;
  reason?: string;
}

const LOCKED_REASON: Record<Exclude<DprSiteStatus, "Draft" | "Returned">, string> = {
  Submitted: "Sent to Head Office — locked while it is reviewed. Head Office can return it to the site.",
  Approved: "Approved by Head Office — locked. Head Office can still return it to the site.",
  Pushed: "On the DPR sheet — locked. Only Head Office can reopen it.",
};

/**
 * What the site may do with an entry from its log: edit it while it is the site's — a draft, or a
 * day Head Office returned — and delete a draft, which nothing has seen yet. Each with the reason
 * when not.
 */
export function dprSiteRecordActions(
  entry: Pick<DprSiteEntry, "status">,
  access: { canRecord: boolean },
): { edit: DprSiteRecordAction; remove: DprSiteRecordAction } {
  const noRecord = "Entering site progress needs the Record action on Site progress.";
  const editable = dprSiteEntryEditable(entry);
  const edit: DprSiteRecordAction = !access.canRecord
    ? { allowed: false, reason: noRecord }
    : editable
      ? { allowed: true }
      : { allowed: false, reason: LOCKED_REASON[entry.status as keyof typeof LOCKED_REASON] };
  const remove: DprSiteRecordAction = !access.canRecord
    ? { allowed: false, reason: noRecord }
    : entry.status === "Draft"
      ? { allowed: true }
      : {
          allowed: false,
          reason:
            entry.status === "Returned"
              ? "Head Office returned this day: correct it and submit it again rather than delete it."
              : "Only a draft can be deleted.",
        };
  return { edit, remove };
}

/** Newest day first; on one day, scopes in their usual order. */
export function sortDprSiteEntries<T extends Pick<DprSiteEntry, "date" | "scope" | "id">>(entries: readonly T[]): T[] {
  const scopeOrder = (scope: DprScope) => {
    const index = (["Civil", "Erection", "Supply"] as const).indexOf(scope);
    return index < 0 ? 99 : index;
  };
  return [...entries].sort(
    (a, b) => b.date.localeCompare(a.date) || scopeOrder(a.scope) - scopeOrder(b.scope) || a.id.localeCompare(b.id),
  );
}

/** A day's entry at a glance — counts only: its lines are in different units, so never totalled. */
export interface DprSiteEntryStats {
  /** BOQ items entered on. */
  items: number;
  /** Lines with a figure, and those above zero. */
  lines: number;
  worked: number;
  headcount: number;
  trades: number;
  machines: number;
  runningHours: number;
  lostHours: number;
}

export function dprSiteEntryStats(entry: DprSiteEntry): DprSiteEntryStats {
  const lines = (entry.lines ?? []).filter(Boolean);
  const manpower = (entry.manpower ?? []).filter((row) => row && dprNumber(row.count) > 0);
  const equipment = (entry.equipment ?? []).filter((row) => row && String(row.name ?? "").trim());
  return {
    items: new Set(lines.map((line) => line.boqItemId)).size,
    lines: lines.length,
    worked: lines.filter((line) => dprNumber(line.qty) > 0).length,
    headcount: manpower.reduce((sum, row) => sum + dprNumber(row.count), 0),
    trades: new Set(manpower.map((row) => String(row.trade ?? "").trim().toLowerCase()).filter(Boolean)).size,
    machines: equipment.length,
    runningHours: tidy(equipment.reduce((sum, row) => sum + dprNumber(row.runningHours), 0)),
    lostHours: dprNumber(entry.lostTimeHours),
  };
}

/**
 * Whether an entry answers a search: its day (as stored, dd-mm-yyyy, or the weekday), scope or
 * status, an item's SL No or description, a remark or hindrance, or who entered it.
 */
export function dprSiteEntryMatches(
  entry: DprSiteEntry,
  search: string,
  describe: (boqItemId: string) => { slNo?: string; description?: string } | undefined,
): boolean {
  const query = search.trim().toLowerCase();
  if (!query) return true;
  const parsed = parseIsoDate(entry.date);
  const items = [...new Set((entry.lines ?? []).map((line) => line.boqItemId))].map((id) => describe(id));
  const haystack = [
    entry.date,
    entry.date.split("-").reverse().join("-"),
    parsed ? parsed.toLocaleDateString("en-IN", { weekday: "long" }) : "",
    entry.scope,
    entry.status,
    entry.remarks ?? "",
    entry.hindrances ?? "",
    entry.preparedByName ?? "",
    ...(entry.lines ?? []).map((line) => line.remarks ?? ""),
    ...items.flatMap((item) => [item?.slNo ?? "", item?.description ?? ""]),
  ]
    .join("\n")
    .toLowerCase();
  return haystack.includes(query);
}

/** The breakdown in force for an item in a month, as a tree (an older breakdown read per unit). */
export function dprSiteTreeFor(input: {
  plans: readonly DprSitePlan[];
  plan: Pick<DprPlan, "qtyInRange">;
  boqItemId: string;
  month: string;
  itemUnit: string;
}): DprSiteTree {
  const resolved = resolveDprSitePlan(input.plans, input.boqItemId, input.month);
  const nodes = dprSitePlanNodes(resolved.plan, (planMonth) =>
    input.plan.qtyInRange(input.boqItemId, dprMonthRange(planMonth)),
  );
  return buildDprSiteTree(nodes, input.itemUnit);
}

/**
 * A day's figures per BOQ item, in the item's unit: each line × what one unit of its sub-item is
 * worth by the breakdown in force that month (a line on the item itself as it stands). Sub-items are
 * in units of their own, so their figures are never simply added up. A sub-item no longer in the
 * breakdown counts nothing.
 */
export function dprSiteEntryItemTotals(
  entry: Pick<DprSiteEntry, "date" | "lines">,
  input: { plans: readonly DprSitePlan[]; plan: Pick<DprPlan, "qtyInRange">; unitOf: (boqItemId: string) => string },
): Map<string, number> {
  const month = dprMonthOf(entry.date);
  const trees = new Map<string, DprSiteTree>();
  const totals = new Map<string, number>();
  for (const line of entry.lines ?? []) {
    if (!line?.boqItemId) continue;
    let factor = 1;
    if (line.nodeId) {
      let tree = trees.get(line.boqItemId);
      if (!tree) {
        tree = dprSiteTreeFor({ ...input, boqItemId: line.boqItemId, month, itemUnit: input.unitOf(line.boqItemId) });
        trees.set(line.boqItemId, tree);
      }
      factor = tree.nodes.get(line.nodeId)?.toItem ?? 0;
    }
    totals.set(line.boqItemId, tidy((totals.get(line.boqItemId) ?? 0) + dprNumber(line.qty) * factor));
  }
  return totals;
}

/** Whatever is stored, as an entry every screen can rely on. */
export function sanitizeDprSiteEntry(raw: Record<string, unknown> & { id: string }): DprSiteEntry {
  const status = (DPR_SITE_STATUSES as readonly unknown[]).includes(raw.status) ? (raw.status as DprSiteStatus) : "Draft";
  const lines = Array.isArray(raw.lines) ? raw.lines : [];
  const manpower = Array.isArray(raw.manpower) ? raw.manpower : [];
  const equipment = Array.isArray(raw.equipment) ? raw.equipment : [];
  const text = (value: unknown): string => (typeof value === "string" ? value : "");
  return {
    ...(raw as unknown as DprSiteEntry),
    id: raw.id,
    scope: raw.scope as DprScope,
    date: typeof raw.date === "string" ? raw.date : "",
    status,
    manpower: manpower
      .filter((row): row is Record<string, unknown> => Boolean(row) && typeof row === "object")
      .map((row, index) => ({
        id: String(row.id ?? `m${index}`),
        trade: String(row.trade ?? "").trim(),
        count: dprNumber(row.count),
      }))
      .filter((row) => row.trade && row.count > 0),
    equipment: equipment
      .filter((row): row is Record<string, unknown> => Boolean(row) && typeof row === "object")
      .map((row, index) => ({
        id: String(row.id ?? `e${index}`),
        name: String(row.name ?? "").trim(),
        deployed: dprNumber(row.deployed),
        runningHours: dprNumber(row.runningHours),
        idleHours: dprNumber(row.idleHours),
      }))
      .filter((row) => row.name),
    weather: text(raw.weather),
    lostTimeHours: dprNumber(raw.lostTimeHours),
    lostTimeReason: text(raw.lostTimeReason),
    hindrances: text(raw.hindrances),
    lines: lines
      .filter((line): line is Record<string, unknown> => Boolean(line) && typeof line === "object")
      .map((line) => {
        const boqItemId = String(line.boqItemId ?? "");
        const nodeId = typeof line.nodeId === "string" ? line.nodeId : "";
        return {
          key: dprSiteLineKey(boqItemId, nodeId),
          boqItemId,
          nodeId,
          qty: dprNumber(line.qty),
          remarks: typeof line.remarks === "string" ? line.remarks : "",
        };
      })
      .filter((line) => line.boqItemId),
  };
}

export interface DprSiteProgressIndex {
  /** Counted quantity on one line key (an item, or one sub-item of it), over a range or all time. */
  line(key: string, range?: DprDateRange): number;
  /** Counted quantity on a BOQ item, whichever sub-item it was recorded on. */
  item(boqItemId: string, range?: DprDateRange): number;
  /** Sub-item ids with anything recorded against them, in any status, on any entry. */
  recordedNodes: ReadonlySet<string>;
  /**
   * Sub-item ids with anything recorded against them in a range (a month), in any status — what
   * locks a sub-item in that month's breakdown. A carried-over sub-item finished last month can
   * still be taken out of this month's.
   */
  recordedNodesIn(range: DprDateRange): ReadonlySet<string>;
  /** Counted quantity per sub-item of a BOQ item over a range ("" for the item itself), in its unit. */
  nodes(boqItemId: string, range?: DprDateRange): Map<string, number>;
}

const inRange = (isoDate: string, range?: DprDateRange): boolean =>
  !range || ((!range.startDate || isoDate >= range.startDate) && (!range.endDate || isoDate <= range.endDate));

/** Counted site progress. `excludeEntryId` leaves one entry out — the one being typed. */
export function indexDprSiteProgress(
  entries: readonly DprSiteEntry[],
  options: { excludeEntryId?: string } = {},
): DprSiteProgressIndex {
  const byKey = new Map<string, Array<[string, number]>>();
  const byItem = new Map<string, Array<[string, number]>>();
  /** item → [date, node id, qty] for every counted line. */
  const byItemNode = new Map<string, Array<[string, string, number]>>();
  const recordedNodes = new Set<string>();
  /** node id → the dates anything was entered against it. */
  const nodeDates = new Map<string, string[]>();
  for (const entry of entries) {
    for (const line of entry.lines ?? []) {
      if (!line?.nodeId) continue;
      recordedNodes.add(line.nodeId);
      nodeDates.set(line.nodeId, [...(nodeDates.get(line.nodeId) ?? []), entry.date]);
    }
    if (!dprSiteEntryCounts(entry) || entry.id === options.excludeEntryId) continue;
    for (const line of entry.lines ?? []) {
      if (!line?.boqItemId) continue;
      const qty = dprNumber(line.qty);
      const key = line.key || dprSiteLineKey(line.boqItemId, line.nodeId);
      byKey.set(key, [...(byKey.get(key) ?? []), [entry.date, qty]]);
      byItem.set(line.boqItemId, [...(byItem.get(line.boqItemId) ?? []), [entry.date, qty]]);
      byItemNode.set(line.boqItemId, [...(byItemNode.get(line.boqItemId) ?? []), [entry.date, line.nodeId ?? "", qty]]);
    }
  }
  const sum = (list: Array<[string, number]> | undefined, range?: DprDateRange): number =>
    tidy((list ?? []).reduce((total, [date, qty]) => (inRange(date, range) ? total + qty : total), 0));
  return {
    line: (key, range) => sum(byKey.get(key), range),
    item: (boqItemId, range) => sum(byItem.get(boqItemId), range),
    recordedNodes,
    recordedNodesIn: (range) =>
      new Set([...nodeDates.entries()].filter(([, dates]) => dates.some((date) => inRange(date, range))).map(([id]) => id)),
    nodes: (boqItemId, range) => {
      const totals = new Map<string, number>();
      for (const [date, nodeId, qty] of byItemNode.get(boqItemId) ?? []) {
        if (inRange(date, range)) totals.set(nodeId, tidy((totals.get(nodeId) ?? 0) + qty));
      }
      return totals;
    },
  };
}

/* ── The month's targets ────────────────────────────────────────────────────────────────────── */

export interface DprSiteTarget<T extends DprBoqLike = DprBoqLike> {
  item: T;
  /** The item's target for the month: the main module's projections over the month. */
  target: number;
  /** The breakdown in force: the month's own, or one carried over (`resolveDprSitePlan`). */
  plan: DprSitePlan | null;
  /** The month's own breakdown record, if it has one (what a save updates). */
  ownPlan?: DprSitePlan | null;
  /** The month the breakdown in force was carried over from; null when it is the month's own. */
  inheritedFrom?: string | null;
  tree: DprSiteTree;
  allocation: DprSiteAllocation;
  /** Counted site progress on the item this month, in its unit (sub-items' figures converted). */
  done: number;
}

/**
 * The month's targets for one scope (or all): every BOQ item the projections put work on in the
 * month, with the breakdown in force — its own, or carried over from an earlier month — and an item
 * whose own breakdown this month has no projection any more, so it can still be seen and corrected.
 * In register order.
 */
export function buildDprSiteTargets<T extends DprBoqLike & { scope: DprScope }>(input: {
  items: readonly T[];
  plan: Pick<DprPlan, "qtyInRange">;
  plans: readonly DprSitePlan[];
  month: string;
  scope?: DprScope;
  progress: Pick<DprSiteProgressIndex, "nodes">;
}): Array<DprSiteTarget<T>> {
  const { items, plan, plans, month, scope, progress } = input;
  const range = dprMonthRange(month);
  if (!range.startDate) return [];
  const targets: Array<DprSiteTarget<T>> = [];
  for (const item of items) {
    if (scope && item.scope !== scope) continue;
    const target = tidy(plan.qtyInRange(item.id, range));
    const resolved = resolveDprSitePlan(plans, item.id, month);
    // A carried-over breakdown alone does not list an item: only a target, or one of the month's own.
    if (!(target > 0) && !(resolved.own && resolved.own.nodes.length > 0)) continue;
    const nodes = dprSitePlanNodes(resolved.plan, (planMonth) => plan.qtyInRange(item.id, dprMonthRange(planMonth)));
    const tree = buildDprSiteTree(nodes, item.unit);
    targets.push({
      item,
      target,
      plan: resolved.plan,
      ownPlan: resolved.own,
      inheritedFrom: resolved.inheritedFrom,
      tree,
      allocation: dprSiteAllocation(tree),
      done: dprSiteDoneInItemUnit(tree, progress.nodes(item.id, range)),
    });
  }
  return targets;
}

/**
 * Counted figures per sub-item ("" for the item itself) in the item's unit: each sub-item's figure
 * × what one unit of it is worth (`toItem`). A sub-item no longer in the breakdown counts nothing.
 */
export function dprSiteDoneInItemUnit(tree: DprSiteTree, byNode: ReadonlyMap<string, number>): number {
  let total = 0;
  for (const [nodeId, qty] of byNode) total += nodeId ? qty * (tree.nodes.get(nodeId)?.toItem ?? 0) : qty;
  return tidy(total);
}

/** One place the site records a figure: a leaf sub-item, or the item itself without a breakdown. */
export interface DprSiteLeaf<T extends DprBoqLike = DprBoqLike> {
  key: string;
  item: T;
  /** null: the item itself. */
  node: DprSiteTreeNode | null;
  /** Planned for the month in its unit: the target × its quantity per unit of the item. */
  planned: number;
  /** The unit it is entered in: the sub-item's, or the item's. */
  unit: string;
}

export function dprSiteLeaves<T extends DprBoqLike>(target: Pick<DprSiteTarget<T>, "item" | "tree" | "target">): Array<DprSiteLeaf<T>> {
  if (target.tree.leaves.length === 0) {
    return [
      { key: dprSiteLineKey(target.item.id, ""), item: target.item, node: null, planned: target.target, unit: target.item.unit },
    ];
  }
  return target.tree.leaves.map((node) => ({
    key: dprSiteLineKey(target.item.id, node.id),
    item: target.item,
    node,
    planned: tidy(target.target * node.perItemUnit),
    unit: node.unit,
  }));
}

/* ── Checking a day's entry ─────────────────────────────────────────────────────────────────── */

/** One leaf as typed — text, so an empty box is told apart from a 0. */
export interface DprSiteEntryRow {
  key: string;
  qty: string;
  remarks: string;
}

/** One manpower row as typed. */
export interface DprSiteManpowerRow {
  trade: string;
  count: string;
}

/** One plant row as typed. A blank number deployed counts as one. */
export interface DprSiteEquipmentRow {
  name: string;
  deployed: string;
  runningHours: string;
  idleHours: string;
}

export interface DprSiteLeafInfo {
  /** "2.2 › 1.2 Leg A" — how messages name the leaf. */
  label: string;
  unit: string;
  /** Planned for the month on the leaf. */
  planned: number;
  /** Counted this month before this entry. */
  doneBefore: number;
}

const readTyped = (value: string): number | null => {
  const text = String(value ?? "").replace(/,/g, "").trim();
  return text === "" ? null : Number(text);
};

/** Whole days between two ISO dates (b − a). */
const daysBetween = (a: string, b: string): number => {
  const start = parseIsoDate(a);
  const end = parseIsoDate(b);
  if (!start || !end) return 0;
  return Math.round((end.getTime() - start.getTime()) / 86_400_000);
};

/**
 * Whether a day's site entry can be saved (or submitted, with `submit`). Blocking: a date that is
 * not real, in the future, before the project start, or further back than the backdating limit
 * (unless the user may record any date); a figure that is not a number of zero or more at the
 * unit's precision; a line no longer in the month's breakdown; a manpower row without a trade or a
 * whole headcount above zero; the DPR sheet's own diary rules — a plant row without a name, a whole
 * number deployed, or hours within 24 a day per unit; time lost beyond the shift, or without a
 * reason; and on submit, a day with no work and nothing saying why (a remark, a hindrance or time
 * lost), or work with no manpower behind it (as the DPR sheet itself asks). Flagged only: a leaf
 * going past its planned quantity for the month, and work on an item with nothing planned for it.
 */
export function checkDprSiteEntry(input: {
  date: string;
  today: string;
  rows: readonly DprSiteEntryRow[];
  /** Who was on site, by trade. Absent: not asked for (an older caller). */
  manpower?: readonly DprSiteManpowerRow[];
  /** Plant on site and its hours. Absent: not asked for. */
  equipment?: readonly DprSiteEquipmentRow[];
  lostTimeHours?: string;
  lostTimeReason?: string;
  hindrances?: string;
  remarks: string;
  submit: boolean;
  settings: Pick<DprSettings, "wholeNumberUnits" | "backdateDays"> & Partial<Pick<DprSettings, "shiftHours">>;
  projectDates: DprDateRange;
  /** Head Office (the Review action) may record a date past the backdating limit. */
  canRecordAnyDate: boolean;
  leafOf: (key: string) => DprSiteLeafInfo | null;
}): DprSiteCheck {
  const { date, today, rows, settings, projectDates } = input;
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!parseIsoDate(date)) {
    errors.push("Pick the day this work was done.");
    return { errors, warnings };
  }
  if (date > today) errors.push("Work cannot be entered for a day that has not come yet.");
  else if (!input.canRecordAnyDate && daysBetween(date, today) > settings.backdateDays) {
    errors.push(
      `This day is more than ${settings.backdateDays} day${settings.backdateDays === 1 ? "" : "s"} back. Ask a Head Office reviewer to enter it.`,
    );
  }
  if (projectDates.startDate && date < projectDates.startDate) {
    errors.push(`This day is before the project start (${dprShortDate(projectDates.startDate)}).`);
  }

  let anyWork = false;
  for (const row of rows) {
    const qty = readTyped(row.qty);
    const remark = String(row.remarks ?? "").trim();
    if (qty === null && !remark) continue;
    const leaf = input.leafOf(row.key);
    if (!leaf) {
      errors.push("A line on this entry is no longer in the month's breakdown. Clear its figure.");
      continue;
    }
    if (qty === null) continue; // a remark with no figure is a note, not work
    if (Number.isNaN(qty) || qty < 0) {
      errors.push(`${leaf.label}: enter a number, zero or more.`);
      continue;
    }
    const decimals = dprUnitDecimals(leaf.unit, settings);
    if (!fitsUnitPrecision(qty, decimals)) errors.push(`${leaf.label}: ${precisionMessage(leaf.unit, decimals)}`);
    if (qty > 0) anyWork = true;
    if (leaf.planned > 0 && leaf.doneBefore + qty > leaf.planned + EPSILON) {
      warnings.push(
        `${leaf.label}: ${fmtQty(leaf.doneBefore + qty)} ${leaf.unit} this month would pass its planned ${fmtQty(leaf.planned)}.`,
      );
    } else if (!(leaf.planned > 0) && qty > 0) {
      warnings.push(`${leaf.label}: nothing is planned for it this month.`);
    }
  }
  let headcount = 0;
  (input.manpower ?? []).forEach((row, index) => {
    const trade = String(row.trade ?? "").trim();
    const count = readTyped(row.count);
    if (!trade && (count === null || count === 0)) return; // an untouched row
    if (!trade) errors.push(`Manpower row ${index + 1}: name the trade.`);
    if (count === null || Number.isNaN(count) || count <= 0 || !Number.isInteger(count)) {
      errors.push(`Manpower row ${index + 1}: headcount must be a whole number above zero.`);
    } else {
      headcount += count;
    }
  });

  // The DPR sheet's diary rules, so a pushed day never brings the sheet something it would refuse.
  (input.equipment ?? []).forEach((row, index) => {
    const name = String(row.name ?? "").trim();
    const deployed = readTyped(row.deployed);
    const running = readTyped(row.runningHours) ?? 0;
    const idle = readTyped(row.idleHours) ?? 0;
    if (!name && !deployed && !running && !idle) return; // an untouched row
    if (!name) errors.push(`Equipment row ${index + 1}: name the equipment.`);
    if (deployed !== null && (Number.isNaN(deployed) || deployed < 0 || !Number.isInteger(deployed))) {
      errors.push(`Equipment row ${index + 1}: the number deployed must be a whole number.`);
      return;
    }
    if (Number.isNaN(running) || Number.isNaN(idle) || running < 0 || idle < 0) {
      errors.push(`Equipment row ${index + 1}: hours cannot be negative.`);
      return;
    }
    if (running + idle > 24 * Math.max(1, deployed ?? 1)) {
      errors.push(
        `Equipment row ${index + 1}: running and idle hours cannot add up to more than 24 a day for each unit deployed.`,
      );
    }
  });
  const shiftHours = input.settings.shiftHours ?? 8;
  const lost = readTyped(input.lostTimeHours ?? "");
  const lostReason = String(input.lostTimeReason ?? "").trim();
  if (lost !== null) {
    if (Number.isNaN(lost) || lost < 0 || lost > shiftHours) {
      errors.push(`Time lost must be between 0 and the ${shiftHours}-hour shift.`);
    } else if (lost > 0 && !lostReason) {
      errors.push("Give the reason for the time lost.");
    }
  }

  const saysWhy =
    Boolean(String(input.remarks ?? "").trim()) || Boolean(String(input.hindrances ?? "").trim()) || Boolean(lostReason);
  if (input.submit && !anyWork && !saysWhy) {
    errors.push("Enter the work done on at least one line, or say why there was none: a remark, a hindrance or time lost.");
  }
  if (input.submit && input.manpower && anyWork && headcount === 0) {
    errors.push("Work is entered, so add the manpower that did it.");
  }
  return { errors, warnings };
}

/* ── Recording windows ──────────────────────────────────────────────────────────────────────── */

/**
 * The main sheet a site entry's day goes onto: the recording day whose window covers it — the day
 * itself on a recording day; the next recording day on a weekly or specific-days scope; and its own
 * day off a daily scope's schedule (a Sunday's work, say), as the main module's off-schedule sheet.
 */
export function dprSiteBatchDay(schedule: DprScopeSchedule, calendar: DprWorkingDays, date: string): string {
  if (!parseIsoDate(date) || dprIsRecordingDay(schedule, calendar, date)) return date;
  const next = dprNextRecordingDay(schedule, calendar, date);
  if (next && dprSheetCover(schedule, calendar, next).startDate <= date) return next;
  return date;
}

/** One main sheet's worth of site entries: a recording window. */
export interface DprSiteBatch {
  scope: DprScope;
  /** The main sheet's date. */
  batchDay: string;
  /** The days the main sheet covers. */
  window: DprDateRange;
  /** Whether the batch day is one of the scope's recording days (false: a day's own sheet). */
  onSchedule: boolean;
  /** The scope's site entries in the window, oldest first. */
  entries: DprSiteEntry[];
  counts: Record<DprSiteStatus, number>;
  /** Submitted or approved and not pushed yet: what Head Office still has to act on. */
  waiting: number;
}

const emptyCounts = (): Record<DprSiteStatus, number> => ({
  Draft: 0,
  Submitted: 0,
  Approved: 0,
  Returned: 0,
  Pushed: 0,
});

/** The scope's windows that hold site entries, plus any asked for, newest first. */
export function buildDprSiteBatches(input: {
  entries: readonly DprSiteEntry[];
  scope: DprScope;
  settings: Pick<DprSettings, "weeklyOff" | "holidays" | "recordingSchedule">;
  /** Batch days to list even with no entry in them yet (the current window, say). */
  alsoDays?: readonly string[];
}): DprSiteBatch[] {
  const { entries, scope, settings } = input;
  const schedule = dprScopeScheduleOf(settings.recordingSchedule, scope);
  const calendar = dprCalendar(settings);
  const byDay = new Map<string, DprSiteEntry[]>();
  for (const entry of entries) {
    if (entry.scope !== scope || !parseIsoDate(entry.date)) continue;
    const day = dprSiteBatchDay(schedule, calendar, entry.date);
    byDay.set(day, [...(byDay.get(day) ?? []), entry]);
  }
  for (const day of input.alsoDays ?? []) if (parseIsoDate(day) && !byDay.has(day)) byDay.set(day, []);
  return [...byDay.entries()]
    .map(([batchDay, list]) => {
      const counts = emptyCounts();
      for (const entry of list) counts[entry.status] += 1;
      return {
        scope,
        batchDay,
        window: dprSheetCover(schedule, calendar, batchDay),
        onSchedule: dprIsRecordingDay(schedule, calendar, batchDay),
        entries: [...list].sort((a, b) => a.date.localeCompare(b.date)),
        counts,
        waiting: counts.Submitted + counts.Approved,
      };
    })
    .sort((a, b) => b.batchDay.localeCompare(a.batchDay));
}

/** One BOQ item's counted site figures across a window. */
export interface DprSiteWindowItem {
  boqItemId: string;
  /** Per day. */
  byDate: Map<string, number>;
  /** Per line key (a sub-item, or the item itself), per day — the breakdown drill-down. */
  byLine: Map<string, Map<string, number>>;
  siteQty: number;
  /** Line remarks, oldest first. */
  remarks: Array<{ date: string; key: string; text: string }>;
  /** Whether any line was entered on it, a 0 with a remark included. */
  reported: boolean;
}

/**
 * The counted entries' figures per BOQ item. Drafts and returned entries are left out. `byDate` and
 * `siteQty` are in the item's unit (each line × `factorOf`, what one unit of its sub-item is worth
 * — 1 for the item itself); `byLine` keeps each line in its own unit, for the drill-down.
 */
export function buildDprSiteWindowItems(
  entries: readonly DprSiteEntry[],
  factorOf: (line: DprSiteLine, date: string) => number = () => 1,
): Map<string, DprSiteWindowItem> {
  const items = new Map<string, DprSiteWindowItem>();
  for (const entry of [...entries].sort((a, b) => a.date.localeCompare(b.date))) {
    if (!dprSiteEntryCounts(entry)) continue;
    for (const line of entry.lines ?? []) {
      if (!line?.boqItemId) continue;
      const item = items.get(line.boqItemId) ?? {
        boqItemId: line.boqItemId,
        byDate: new Map<string, number>(),
        byLine: new Map<string, Map<string, number>>(),
        siteQty: 0,
        remarks: [],
        reported: false,
      };
      const qty = dprNumber(line.qty);
      const inItemUnit = qty * factorOf(line, entry.date);
      const key = line.key || dprSiteLineKey(line.boqItemId, line.nodeId);
      item.byDate.set(entry.date, tidy((item.byDate.get(entry.date) ?? 0) + inItemUnit));
      const perDay = item.byLine.get(key) ?? new Map<string, number>();
      perDay.set(entry.date, tidy((perDay.get(entry.date) ?? 0) + qty));
      item.byLine.set(key, perDay);
      item.siteQty = tidy(item.siteQty + inItemUnit);
      item.reported = true;
      const text = String(line.remarks ?? "").trim();
      if (text) item.remarks.push({ date: entry.date, key, text });
      items.set(line.boqItemId, item);
    }
  }
  return items;
}

/** One trade's counted headcount across a window. */
export interface DprSiteWindowTrade {
  trade: string;
  /** Headcount per day. */
  byDate: Map<string, number>;
  /** The days' headcounts added up: the man-days, or the one day's headcount on a one-day window. */
  total: number;
}

/**
 * The counted entries' manpower per trade (trades matched without regard to case, spelt as first
 * entered), in the order trades first appear. Drafts and returned entries are left out.
 */
export function buildDprSiteWindowManpower(entries: readonly DprSiteEntry[]): DprSiteWindowTrade[] {
  const trades = new Map<string, DprSiteWindowTrade>();
  for (const entry of [...entries].sort((a, b) => a.date.localeCompare(b.date))) {
    if (!dprSiteEntryCounts(entry)) continue;
    for (const row of entry.manpower ?? []) {
      const trade = String(row?.trade ?? "").trim();
      const count = dprNumber(row?.count);
      if (!trade || !(count > 0)) continue;
      const key = trade.toLowerCase();
      const current = trades.get(key) ?? { trade, byDate: new Map<string, number>(), total: 0 };
      current.byDate.set(entry.date, (current.byDate.get(entry.date) ?? 0) + count);
      current.total += count;
      trades.set(key, current);
    }
  }
  return [...trades.values()];
}

export interface DprSiteWindowEquipment {
  name: string;
  /** Units out and hours, per day. */
  byDate: Map<string, { deployed: number; runningHours: number; idleHours: number }>;
  /** The most units out on any day. */
  deployed: number;
  /** Hours added up over the window — the day's own on a one-day window. */
  runningHours: number;
  idleHours: number;
}

/**
 * The counted entries' plant per machine (names matched without regard to case, spelt as first
 * entered), in the order machines first appear: the most units out on any day, and the running and
 * idle hours added up — as man-days are, so plant hours in the reports (the sum over sheets) stay
 * right. A blank or zero number deployed counts as one. Drafts and returned entries are left out.
 */
export function buildDprSiteWindowEquipment(entries: readonly DprSiteEntry[]): DprSiteWindowEquipment[] {
  const machines = new Map<string, DprSiteWindowEquipment>();
  for (const entry of [...entries].sort((a, b) => a.date.localeCompare(b.date))) {
    if (!dprSiteEntryCounts(entry)) continue;
    for (const row of entry.equipment ?? []) {
      const name = String(row?.name ?? "").trim();
      if (!name) continue;
      const deployed = Math.max(1, Math.round(dprNumber(row?.deployed)));
      const running = Math.max(0, dprNumber(row?.runningHours));
      const idle = Math.max(0, dprNumber(row?.idleHours));
      const key = name.toLowerCase();
      const current = machines.get(key) ?? { name, byDate: new Map(), deployed: 0, runningHours: 0, idleHours: 0 };
      const day = current.byDate.get(entry.date) ?? { deployed: 0, runningHours: 0, idleHours: 0 };
      day.deployed += deployed;
      day.runningHours = tidy(day.runningHours + running);
      day.idleHours = tidy(day.idleHours + idle);
      current.byDate.set(entry.date, day);
      current.deployed = Math.max(current.deployed, day.deployed);
      current.runningHours = tidy(current.runningHours + running);
      current.idleHours = tidy(current.idleHours + idle);
      machines.set(key, current);
    }
  }
  return [...machines.values()];
}

/** The same plant, whatever the order of the rows or the case of the names. */
const sameEquipment = (
  a: ReadonlyArray<{ name: string; deployed: number; runningHours?: number; idleHours?: number }>,
  b: ReadonlyArray<{ name: string; deployed: number; runningHours?: number; idleHours?: number }>,
): boolean => {
  const key = (rows: ReadonlyArray<{ name: string; deployed: number; runningHours?: number; idleHours?: number }>) =>
    rows
      .filter((row) => String(row?.name ?? "").trim())
      .map(
        (row) =>
          `${String(row.name).trim().toLowerCase()}=${dprNumber(row.deployed)}/${dprNumber(row.runningHours)}/${dprNumber(row.idleHours)}`,
      )
      .sort()
      .join("|");
  return key(a) === key(b);
};

/** The same manpower, whatever the order of the rows or the case of the trades. */
const sameManpower = (
  a: ReadonlyArray<{ trade: string; count: number }>,
  b: ReadonlyArray<{ trade: string; count: number }>,
): boolean => {
  const key = (rows: ReadonlyArray<{ trade: string; count: number }>) =>
    rows
      .filter((row) => String(row?.trade ?? "").trim() && dprNumber(row?.count) > 0)
      .map((row) => `${String(row.trade).trim().toLowerCase()}=${dprNumber(row.count)}`)
      .sort()
      .join("|");
  return key(a) === key(b);
};

/* ── Pushing a window to the main sheet ─────────────────────────────────────────────────────── */

/** Head Office's own figure for an item, in place of the site total, and why. */
export interface DprSiteAdjustment {
  qty: string;
  note: string;
}

export interface DprSitePushRow<T extends DprBoqLike = DprBoqLike> {
  boqItemId: string;
  item: T;
  /** The main module's plan over the window. */
  planned: number;
  siteQty: number;
  /** What goes on the sheet: the site total, or Head Office's figure. */
  pushQty: number;
  adjusted: boolean;
  note: string;
  byDate: Map<string, number>;
  /** The figure on the main sheet now, where it has the line; null where it has none. */
  onSheet: number | null;
  /** Whether the site reported on it in this window (a pushed line can drop out after a reopen). */
  reported: boolean;
}

export interface DprSitePush<T extends DprBoqLike = DprBoqLike> {
  errors: string[];
  warnings: string[];
  rows: Array<DprSitePushRow<T>>;
  /** The sheet's lines after the push. */
  lines: DprLine[];
  /**
   * The sheet's manpower after the push: the site's per trade — the day's headcount on a one-day
   * sheet, the man-days on a longer one — unless the sheet holds manpower Head Office typed.
   */
  manpower: DprManpowerLine[];
  /** The site's manpower in the window, per trade and day (what `manpower` was made from). */
  trades: DprSiteWindowTrade[];
  /** Whether the sheet's manpower is the site's (false: none from the site, or HO's was kept). */
  manpowerFromSite: boolean;
  /**
   * The sheet's plant after the push: the site's per machine — the most units out on any day, the
   * hours added up — unless the sheet holds plant Head Office typed.
   */
  equipment: DprEquipmentLine[];
  /** The site's plant in the window, per machine and day (what `equipment` was made from). */
  plant: DprSiteWindowEquipment[];
  equipmentFromSite: boolean;
  /** The sheet's weather, time lost and hindrances after the push. */
  weather: string;
  lostTimeHours: number;
  lostTimeReason: string;
  hindrances: string;
  /** The site's diary in the window, and where Head Office's own entry on the sheet was kept instead. */
  siteDiary: DprSitePushDiary;
  /** The sheet's remarks after the push. */
  remarks: string;
  trace: Omit<DprSitePushTrace, "pushedAt" | "pushedBy" | "pushedByName">;
  /** The site entries the push marks as pushed (and approves, where they were only submitted). */
  entryIds: string[];
  /** No sheet for the scope and day yet: the push starts one. */
  createsSheet: boolean;
}

const MAX_REMARK = 500;
const clip = (text: string): string => (text.length > MAX_REMARK ? `${text.slice(0, MAX_REMARK - 1)}…` : text);

/**
 * What pushing a window does to the main sheet for the scope and recording day. The sheet a push
 * starts holds what a fresh sheet in Record progress would — every line the plan puts work on in
 * the window and not already finished — with the site's figures on the lines it reported; a draft
 * sheet already there keeps its other lines and has the reported ones updated or added. A remark a
 * reviewer typed on a line, or in the sheet's remarks, is kept; one the previous push wrote is
 * replaced. A submitted sheet is never touched: it has to be reopened in Record progress first.
 */
export function buildDprSitePush<T extends DprBoqLike & { scope: DprScope }>(input: {
  scope: DprScope;
  batchDay: string;
  window: DprDateRange;
  /** The scope's site entries in the window, any status. */
  entries: readonly DprSiteEntry[];
  /** The main module's leaves (what sheets record against), by id, in register order. */
  items: ReadonlyMap<string, T>;
  plan: Pick<DprPlan, "qtyInRange" | "ownerOn">;
  /** The main module's counted figures, leaving the batch day's own sheet out. */
  actuals: Pick<DprActualIndex, "total">;
  settings: Pick<DprSettings, "wholeNumberUnits" | "weeklyOff" | "holidays" | "backdateDays">;
  /** The main sheet already filed for the scope and batch day, if any. */
  main: DprEntry | null;
  adjustments: ReadonlyMap<string, DprSiteAdjustment>;
  today: string;
  newLineId: () => string;
  /** How a line key reads in a remark: "1.2 Leg A". Blank for the item itself. */
  lineLabel?: (key: string) => string;
  /**
   * The site breakdowns, to turn a sub-item's figure into its item's unit (per-unit breakdowns: a
   * road layer's metres average with the other layers'). Absent: every line counts as it stands.
   */
  plans?: readonly DprSitePlan[];
}): DprSitePush<T> {
  const { scope, batchDay, window, entries, items, plan, actuals, settings, main, adjustments, today } = input;
  const errors: string[] = [];
  const warnings: string[] = [];
  const decimalsOf = (unit: string) => dprUnitDecimals(unit, settings);
  const counted = entries.filter(dprSiteEntryCounts).sort((a, b) => a.date.localeCompare(b.date));
  // The breakdown in force for each item and month a line falls in, built once.
  const trees = new Map<string, DprSiteTree>();
  const treeFor = (boqItemId: string, month: string): DprSiteTree => {
    const key = `${boqItemId}|${month}`;
    let tree = trees.get(key);
    if (!tree) {
      const resolved = resolveDprSitePlan(input.plans ?? [], boqItemId, month);
      const nodes = dprSitePlanNodes(resolved.plan, (planMonth) => plan.qtyInRange(boqItemId, dprMonthRange(planMonth)));
      tree = buildDprSiteTree(nodes, items.get(boqItemId)?.unit ?? "");
      trees.set(key, tree);
    }
    return tree;
  };
  const factorOf = (line: DprSiteLine, date: string): number =>
    !line.nodeId || !input.plans ? 1 : (treeFor(line.boqItemId, dprMonthOf(date)).nodes.get(line.nodeId)?.toItem ?? 0);
  const windowItems = buildDprSiteWindowItems(counted, factorOf);
  const previous = main?.sitePush ?? null;
  const previousLines = new Map((previous?.lines ?? []).map((line) => [line.boqItemId, line]));
  const order = new Map([...items.keys()].map((id, index) => [id, index]));
  const plannedOf = (id: string) => tidy(plan.qtyInRange(id, window));

  if (main?.status === "Submitted") {
    errors.push(
      `The ${scope} sheet for ${dprShortDate(batchDay)} is submitted and locked. Reopen it in Record progress, then push again.`,
    );
  }
  if (batchDay > today) {
    errors.push(`This window's sheet is dated ${dprShortDate(batchDay)}. Push once that day has come.`);
  }
  if (counted.length === 0 && previousLines.size === 0) {
    errors.push("Nothing to push yet: no site entry in this window has been submitted.");
  }

  // Every item the site reported on, and any the last push wrote that may now have dropped out.
  const ids = [...new Set([...windowItems.keys(), ...previousLines.keys()])].sort(
    (a, b) => (order.get(a) ?? Number.MAX_SAFE_INTEGER) - (order.get(b) ?? Number.MAX_SAFE_INTEGER) || a.localeCompare(b),
  );
  const missing = ids.filter((id) => !items.has(id));
  if (missing.length > 0) {
    warnings.push(
      `${missing.length} BOQ line${missing.length === 1 ? " is" : "s are"} no longer in the register and ${missing.length === 1 ? "is" : "are"} left out.`,
    );
  }

  const label = (item: DprBoqLike) => item.boqSlNo || item.erpSlNo || "A line";
  const remarkSummary = (id: string): string => {
    const list = windowItems.get(id)?.remarks ?? [];
    return clip(
      list
        .map((remark) => {
          const where = input.lineLabel?.(remark.key) ?? "";
          return `${dprShortDate(remark.date)}${where ? ` · ${where}` : ""}: ${remark.text}`;
        })
        .join("; "),
    );
  };

  const rows: Array<DprSitePushRow<T>> = [];
  for (const id of ids) {
    const item = items.get(id);
    if (!item) continue;
    const windowItem = windowItems.get(id);
    const siteQty = windowItem?.siteQty ?? 0;
    const decimals = decimalsOf(item.unit);
    const adjustment = adjustments.get(id);
    let pushQty = roundToDecimals(siteQty, decimals);
    let adjusted = false;
    let note = "";
    if (adjustment && adjustment.qty.trim() !== "") {
      const typed = readTyped(adjustment.qty);
      if (typed === null || Number.isNaN(typed) || typed < 0) {
        errors.push(`${label(item)}: the figure to push must be a number, zero or more.`);
      } else if (!fitsUnitPrecision(typed, decimals)) {
        errors.push(`${label(item)}: ${precisionMessage(item.unit, decimals)}`);
      } else {
        adjusted = Math.abs(typed - pushQty) > EPSILON;
        pushQty = typed;
        note = adjustment.note.trim();
        if (adjusted && !note) {
          errors.push(
            `${label(item)}: give a reason for pushing ${fmtQty(typed)} ${item.unit} in place of the site's ${fmtQty(siteQty)}.`,
          );
        }
      }
    }
    const onSheetLine = main?.lines?.find((line) => line?.boqItemId === id);
    rows.push({
      boqItemId: id,
      item,
      planned: plannedOf(id),
      siteQty,
      pushQty,
      adjusted,
      note: adjusted ? note : "",
      byDate: windowItem?.byDate ?? new Map(),
      onSheet: onSheetLine ? (onSheetLine.actualEntered === false ? null : dprNumber(onSheetLine.actualQty)) : null,
      reported: Boolean(windowItem?.reported) || adjusted,
    });
  }
  const rowById = new Map(rows.map((row) => [row.boqItemId, row]));

  const lineFor = (item: T, existing?: DprLine): DprLine => {
    const row = rowById.get(item.id);
    const decimals = decimalsOf(item.unit);
    const summary = row ? remarkSummary(item.id) : "";
    const previousRemark = previousLines.get(item.id)?.remarks ?? "";
    // A remark the reviewer typed stays; one the last push wrote gives way to the new summary.
    const keepRemark = Boolean(existing?.remarks?.trim()) && existing?.remarks !== previousRemark;
    const base: DprLine = existing
      ? { ...existing }
      : {
          id: input.newLineId(),
          boqItemId: item.id,
          boqSlNo: "",
          description: "",
          unit: "",
          plannedQty: 0,
          actualQty: 0,
          actualEntered: false,
          remarks: "",
        };
    const line: DprLine = {
      ...base,
      boqSlNo: item.boqSlNo ?? "",
      erpSlNo: item.erpSlNo ?? "",
      description: item.description ?? "",
      unit: item.unit ?? "",
      plannedQty: roundToDecimals(plannedOf(item.id), decimals),
    };
    if (row) {
      line.actualQty = row.reported ? row.pushQty : 0;
      line.actualEntered = row.reported;
      line.remarks = keepRemark ? (existing?.remarks ?? "") : summary;
    }
    return line;
  };

  let lines: DprLine[];
  if (!main) {
    // What a fresh sheet opens with — every open planned line — plus the lines the site reported.
    lines = [];
    for (const item of items.values()) {
      if (item.scope !== scope) continue;
      const reported = rowById.get(item.id)?.reported ?? false;
      const planned = plannedOf(item.id);
      const open = planned > 0 && !dprCompletionOn({ item, isoDate: window.startDate, plan, actuals });
      if (reported || open) lines.push(lineFor(item));
    }
  } else {
    // An older sheet may hold a line twice (once per location): the push updates the first only,
    // so its figure is not counted twice.
    const updated = new Set<string>();
    lines = (main.lines ?? []).map((line) => {
      const item = line?.boqItemId ? items.get(line.boqItemId) : undefined;
      if (!item || !rowById.has(item.id) || updated.has(item.id)) return { ...line };
      updated.add(item.id);
      return lineFor(item, line);
    });
    for (const row of rows) {
      if (row.reported && !lines.some((line) => line.boqItemId === row.boqItemId)) lines.push(lineFor(row.item));
    }
  }

  // The site's manpower per trade: a one-day sheet takes the day's headcount; a sheet covering
  // several days takes the man-days (the daily headcounts added up), so man-days in the reports —
  // the sum over sheets — stay right. Manpower Head Office typed on the sheet is kept, as remarks are.
  const trades = buildDprSiteWindowManpower(counted);
  const sheetManpower = (main?.manpower ?? []).filter(Boolean);
  const previousManpower = previous?.manpower?.map((row) => ({ trade: row.trade, count: row.pushed })) ?? null;
  const sheetIsLastPush = previousManpower !== null && sameManpower(sheetManpower, previousManpower);
  const typedByHo = sheetManpower.length > 0 && !sheetIsLastPush;
  let manpower: DprManpowerLine[];
  let manpowerFromSite = false;
  if (trades.length === 0) {
    // Nothing from the site now: the last push's manpower goes; HO's own stays.
    manpower = sheetIsLastPush ? [] : sheetManpower.map((row) => ({ ...row }));
  } else if (typedByHo) {
    manpower = sheetManpower.map((row) => ({ ...row }));
    warnings.push(
      "The sheet already has manpower that Head Office typed, so the site's is not put on it. Compare the two in Record progress.",
    );
  } else {
    manpower = trades.map((trade) => ({ id: input.newLineId(), trade: trade.trade, count: trade.total }));
    manpowerFromSite = true;
  }
  const anyWorkCounted = counted.some((entry) => (entry.lines ?? []).some((line) => dprNumber(line?.qty) > 0));
  if (anyWorkCounted && trades.length === 0 && manpower.length === 0) {
    warnings.push("The site entered no manpower in this window. Add it on the sheet before submitting it.");
  }

  // The site's plant per machine, the same way: Head Office's own on the sheet is kept.
  const plant = buildDprSiteWindowEquipment(counted);
  const sheetEquipment = (main?.equipment ?? []).filter(Boolean);
  const previousEquipment = previous?.equipment ?? null;
  const sheetEquipmentIsLastPush = previousEquipment !== null && sameEquipment(sheetEquipment, previousEquipment);
  const equipmentTypedByHo = sheetEquipment.length > 0 && !sheetEquipmentIsLastPush;
  let equipment: DprEquipmentLine[];
  let equipmentFromSite = false;
  if (plant.length === 0) {
    equipment = sheetEquipmentIsLastPush ? [] : sheetEquipment.map((row) => ({ ...row }));
  } else if (equipmentTypedByHo) {
    equipment = sheetEquipment.map((row) => ({ ...row }));
    warnings.push(
      "The sheet already has plant that Head Office typed, so the site's is not put on it. Compare the two in Record progress.",
    );
  } else {
    equipment = plant.map((machine) => ({
      id: input.newLineId(),
      name: machine.name,
      deployed: machine.deployed,
      runningHours: machine.runningHours,
      idleHours: machine.idleHours,
    }));
    equipmentFromSite = true;
  }

  // The rest of the diary. A one-day sheet takes the day's own; a sheet covering several days the
  // weather seen on most days (the later day breaking a tie), the time lost added up, and the
  // reasons and hindrances listed by day. A field Head Office filled on the sheet is kept.
  const oneDay = window.startDate === window.endDate;
  const tally = new Map<string, { label: string; days: number; last: string }>();
  for (const entry of counted) {
    const label = String(entry.weather ?? "").trim();
    if (!label) continue;
    const current = tally.get(label.toLowerCase()) ?? { label, days: 0, last: "" };
    current.days += 1;
    current.last = entry.date;
    tally.set(label.toLowerCase(), current);
  }
  const siteWeather = [...tally.values()].sort((a, b) => b.days - a.days || b.last.localeCompare(a.last))[0]?.label ?? "";
  const lostDays = counted.filter(
    (entry) => dprNumber(entry.lostTimeHours) > 0 || String(entry.lostTimeReason ?? "").trim(),
  );
  const siteLostHours = tidy(lostDays.reduce((sum, entry) => sum + Math.max(0, dprNumber(entry.lostTimeHours)), 0));
  const siteLostReason = clip(
    lostDays
      .map((entry) => {
        const reason = String(entry.lostTimeReason ?? "").trim();
        const hours = dprNumber(entry.lostTimeHours);
        return oneDay ? reason : `${dprShortDate(entry.date)}${hours > 0 ? ` ${fmtQty(hours)} h` : ""}: ${reason}`;
      })
      .filter(Boolean)
      .join("; "),
  );
  const siteHindrances = clip(
    counted
      .filter((entry) => String(entry.hindrances ?? "").trim())
      .map((entry) => (oneDay ? "" : `${dprShortDate(entry.date)}: `) + String(entry.hindrances).trim())
      .join("\n"),
  );
  const previousDiary = previous?.diary ?? null;
  const sheetWeather = String(main?.weather ?? "").trim();
  const sheetLostHours = dprNumber(main?.lostTimeHours);
  const sheetLostReason = String(main?.lostTimeReason ?? "").trim();
  const sheetHindrances = String(main?.hindrances ?? "").trim();
  // Head Office's own: on the sheet, and not what the last push wrote there.
  const weatherByHo = sheetWeather !== "" && sheetWeather !== (previousDiary?.weather ?? "");
  const lostByHo =
    (sheetLostHours > 0 || sheetLostReason !== "") &&
    !(sheetLostHours === (previousDiary?.lostTimeHours ?? 0) && sheetLostReason === (previousDiary?.lostTimeReason ?? ""));
  const hindrancesByHo = sheetHindrances !== "" && sheetHindrances !== (previousDiary?.hindrances ?? "");
  const kept: DprSitePushDiary["kept"] = [];
  if (weatherByHo && siteWeather) kept.push("weather");
  if (lostByHo && (siteLostHours > 0 || siteLostReason)) kept.push("lostTime");
  if (hindrancesByHo && siteHindrances) kept.push("hindrances");
  if (kept.length > 0) {
    const names = kept.map((field) => (field === "weather" ? "weather" : field === "lostTime" ? "time lost" : "hindrances"));
    warnings.push(
      `The sheet already has ${andList(names)} that Head Office typed, so the site's ${kept.length === 1 && kept[0] !== "hindrances" ? "is" : "are"} not put on it. Compare them in Record progress.`,
    );
  }
  const weather = weatherByHo ? sheetWeather : siteWeather;
  const lostTimeHours = lostByHo ? sheetLostHours : siteLostHours;
  const lostTimeReason = lostByHo ? sheetLostReason : siteLostReason;
  const hindrances = hindrancesByHo ? sheetHindrances : siteHindrances;
  const siteDiary: DprSitePushDiary = {
    weather: siteWeather,
    lostTimeHours: siteLostHours,
    lostTimeReason: siteLostReason,
    hindrances: siteHindrances,
    kept,
  };

  // The site's day remarks go into the sheet's remarks, unless the reviewer wrote their own there.
  const daySummary = clip(
    counted
      .filter((entry) => String(entry.remarks ?? "").trim())
      .map((entry) => `${dprShortDate(entry.date)}: ${String(entry.remarks).trim()}`)
      .join("\n"),
  );
  const existingRemarks = String(main?.remarks ?? "").trim();
  const remarks = existingRemarks && existingRemarks !== (previous?.remarks ?? "") ? existingRemarks : daySummary;

  // Days of the window that have passed (or today) with no site entry at all.
  const calendar = dprCalendar(settings);
  const lastDay = window.endDate < today ? window.endDate : today;
  const loggedDays = new Set(entries.map((entry) => entry.date));
  const quietDays =
    window.startDate && lastDay >= window.startDate
      ? eachDayInRange(window.startDate, lastDay).filter((day) => calendar.isWorkingDay(day) && !loggedDays.has(day))
      : [];
  if (quietDays.length > 0) {
    warnings.push(`No site entry for ${quietDays.map(dprShortDate).join(", ")}.`);
  }
  const leftOut = entries.filter((entry) => !dprSiteEntryCounts(entry));
  if (leftOut.length > 0) {
    const n = leftOut.length;
    warnings.push(
      `${n} site entr${n === 1 ? "y" : "ies"} in this window ${n === 1 ? "is" : "are"} not submitted (${leftOut
        .map((entry) => `${dprShortDate(entry.date)} ${entry.status.toLowerCase()}`)
        .join(", ")}) and ${n === 1 ? "is" : "are"} left out.`,
    );
  }
  if (batchDay <= today && daysBetween(batchDay, today) > settings.backdateDays) {
    warnings.push(
      `The sheet is dated more than ${settings.backdateDays} day${settings.backdateDays === 1 ? "" : "s"} back: submitting it in Record progress needs the Reopen action.`,
    );
  }

  const traceLines: DprSitePushLine[] = rows.map((row) => ({
    boqItemId: row.boqItemId,
    siteQty: roundToDecimals(row.siteQty, decimalsOf(row.item.unit)),
    pushedQty: row.reported ? row.pushQty : 0,
    note: row.note,
    days: [...row.byDate.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, qty]) => ({ date, qty: tidy(qty) })),
    remarks: remarkSummary(row.boqItemId),
  }));

  const traceManpower: DprSitePushManpower[] = trades.map((trade) => ({
    trade: trade.trade,
    days: [...trade.byDate.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, count]) => ({ date, count })),
    pushed: trade.total,
  }));

  const tracePlant: DprSitePushEquipment[] = plant.map((machine) => ({
    name: machine.name,
    days: [...machine.byDate.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, day]) => ({ date, deployed: day.deployed, runningHours: day.runningHours, idleHours: day.idleHours })),
    deployed: machine.deployed,
    runningHours: machine.runningHours,
    idleHours: machine.idleHours,
  }));

  return {
    errors,
    warnings,
    rows,
    lines,
    manpower,
    trades,
    manpowerFromSite,
    equipment,
    plant,
    equipmentFromSite,
    weather,
    lostTimeHours,
    lostTimeReason,
    hindrances,
    siteDiary,
    remarks,
    trace: {
      window: { startDate: window.startDate, endDate: window.endDate },
      siteEntryIds: counted.map((entry) => entry.id),
      lines: traceLines,
      manpower: traceManpower,
      manpowerKept: trades.length > 0 && !manpowerFromSite,
      equipment: tracePlant,
      equipmentKept: plant.length > 0 && !equipmentFromSite,
      // What the site gave for each field: a later push compares the sheet with this, so a figure
      // Head Office typed is never mistaken for the push's own.
      diary: siteDiary,
      remarks: daySummary,
      pushCount: (previous?.pushCount ?? 0) + 1,
    },
    entryIds: counted.map((entry) => entry.id),
    createsSheet: !main,
  };
}
