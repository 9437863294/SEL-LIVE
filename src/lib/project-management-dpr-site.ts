/**
 * Daily Progress — Site progress: the field sub-module where site staff log work every day against
 * the site's own items, planned and broken down for the site alone.
 *
 * Built 2026-11-26 from the user's specification ("Field Daily Progress & HO Review Sub-Module") and
 * reshaped 2026-11-27 (the user: "it should not take [the main Projections] … remove [Review &
 * push] … i will give manual item separately from the boq item … this is for the site only"):
 *
 *  1. **The site's own items and projections.** Main items are typed by hand
 *     (`project-management-dpr-site-items.ts`, `dprSiteItems`), never BOQ lines, and planned with
 *     projections of their own (`dprSiteTargets`), set as the main module's Projections are. An
 *     item's target for a month is what those projections plan for it in the month
 *     (`plan.qtyInRange` over the month, whatever period they were set at).
 *  2. **Breakdown.** Planners or site leads split an item into sub-items, and those into sub-items
 *     of their own, to any depth (the user, 2026-11-27: "it should never stop"). Since 2026-11-27 the
 *     breakdown is the item's own, kept from month to month (`dprSiteItemBreakdowns`), and needs no
 *     projection first; the month breakdowns (`dprSitePlans`) before it are no longer read. Each
 *     sub-item's quantity is for ONE unit of its parent (the user: "100 mtr road we will add sub item
 *     for 1 mtr"), so the month's figures follow the target; a sub-item with sub-items of its own
 *     may leave it blank — it then covers all of its parent. Each may carry a share % of its parent;
 *     blank shares are worked out.
 *  3. **Daily entry.** Site staff log daily — one entry per scope per day — on the leaves: the item
 *     itself when it has no breakdown. A group, and the item, roll their children's figures up. A
 *     submitted day is locked; someone with the Reopen action reopens it for a correction.
 *  4. **Isolation.** Nothing here reaches the main module: no DPR sheet, dashboard, report or bill
 *     reads the site's items, projections or entries. (Head Office's review and push into the DPR
 *     sheets was removed on 2026-11-27; sheets pushed before then keep their trace.)
 *
 * Pure — no Firebase, no React — so it is tested with `node --experimental-strip-types --test`.
 */

import {
  dprNumber,
  endOfMonth,
  parseIsoDate,
  type DprBoqLike,
  type DprDateRange,
  type DprEquipmentLine,
  type DprManpowerLine,
  type DprScope,
} from "./project-management-dpr.ts";
import {
  dprShortDate,
  dprUnitDecimals,
  fitsUnitPrecision,
  precisionMessage,
  roundToDecimals,
  type DprPlan,
  type DprSettings,
} from "./project-management-dpr-plan.ts";

/* ── Where it lives ─────────────────────────────────────────────────────────────────────────── */

/** `projects/{globalProjectId}/dprSitePlans/{month}~{boqItemId}` — one item's breakdown for a month. */
export const DPR_SITE_PLAN_COLLECTION = "dprSitePlans";
/**
 * `projects/{globalProjectId}/dprSiteDayEntries/{scope}-{date}` — one scope's site log for a day,
 * recorded against the site's own items. The days logged before 2026-11-27 against BOQ lines stay
 * untouched in `dprSiteEntries`; no screen reads them (the user chose to hide them).
 */
export const DPR_SITE_ENTRY_COLLECTION = "dprSiteDayEntries";

/**
 * Its own permission, so site staff can be given the field screens without the main module:
 * View, Record (site staff), Break Down (planners and site leads: the site's items, projections
 * and breakdowns) and Reopen (reopen a submitted day for a correction).
 */
export const DPR_SITE_PERMISSION_RESOURCE = "Project Management.Site Progress";

/**
 * Site figures take 2 decimals in every unit — whole-number units (Nos, Each…) included (the user,
 * 2026-11-28: "if its completed below 1 qty its not showing how much, like .2 or .31", then "keep 2
 * decimals"). The site's sub-items are shares of ONE unit of their parent, so work is often part of
 * a unit: an item whose 70% sub-item is done stands at 0.7 Nos, not 1, and a sub-item can be 0.31
 * done. The site enters such figures and every site screen shows them; a whole number still shows
 * whole. The projections are planned as before, and a sub-item's quantity per unit of its parent
 * keeps its own finer precision (it defines the work; it is not work done).
 */
export const DPR_SITE_QTY_DECIMALS = 2;

/** The site rule as a `decimalsFor(unit)`, for the screens that take one: the same two places in every unit. */
export const dprSiteQtyDecimals: (unit?: string) => number = () => DPR_SITE_QTY_DECIMALS;
export const DPR_SITE_BASE_PATH = "/project-management/dpr/site";

/** Levels of sub-items below an item: no limit (the user, 2026-11-27: "it should never stop"). */
export const DPR_SITE_MAX_DEPTH = Number.POSITIVE_INFINITY;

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
 * One sub-item of a breakdown. Its quantity is for ONE unit of its parent — of the item at the
 * top, else of the sub-item above it (the user, 2026-11-26: "like 100 mtr road we will add sub item
 * for 1 mtr not for 100"). Its planned quantity in a month is that × the per-unit quantities above
 * it × the month's target, so the breakdown never needs typing again when the target changes.
 */
export interface DprSiteNode {
  /** Unique (generated); kept when a breakdown carries over, so entries stay attached. */
  id: string;
  /** null: directly under the item. */
  parentId: string | null;
  description: string;
  /**
   * Per one unit of its parent, in its own unit: 1 m of earthwork per 1 m of road, 0.45 Cum… 0 —
   * left blank — on a sub-item with sub-items of its own, in its parent's unit: it covers all of its
   * parent, 1 per unit (the user: "only sub item are need to update, the parent will auto update").
   */
  qty: number;
  /** Its own unit; blank uses its parent's (the item's at the top). */
  unit?: string;
  /**
   * Its share of its parent's progress, in percent (the user, 2026-11-26: "add share % for each sub
   * item"). null — blank — shares automatically (`buildDprSiteTree`).
   */
  share?: number | null;
  /** Position among its siblings. */
  order: number;
  /**
   * How its own sub-items make it done (`DprSiteCountBy`); on a sub-item with sub-items only. Absent
   * is by share.
   */
  countBy?: DprSiteCountBy;
}

/**
 * How a parent — an item, or a sub-item with sub-items of its own — counts as done from its
 * sub-items (the user, 2026-12-02: "to complete a = 1 qty we need to do x = 1 and y = 1, so if we
 * completed x = 5 and y = 7 … it should show 5 qty of a is complete … keep a button for this in
 * item", and "for main item and sub item or sub of sub where we want"):
 *
 *  - **"share"** (the default): each sub-item adds its share of the parent — x at 5 and y at 7 of
 *    7, half each, make 6.
 *  - **"all"**: a unit of the parent is done only when every sub-item under it has done its part
 *    for that unit — the least done of them, x at 5 and y at 7 make 5. Shares do not apply.
 *  - **"parts"**: each sub-item IS some of the parent's units, and the parent is done as they add up
 *    (the user, 2026-12-16: "item a qty 2, there sub item x 1 and y 1 qty — if both x and y 1 and 1
 *    qty is done then we can [be] sure the a qty 2 is finished"). A part's quantity is how many of
 *    the parent's units it is across the whole item, in the parent's unit — not per unit of it — and
 *    the parts must add up to the parent (`checkDprSitePlan`). Shares do not apply.
 */
export type DprSiteCountBy = "share" | "all" | "parts";

/** A stored counting rule: "all", "parts", or by share for anything else (absent included). */
export const readDprSiteCountBy = (value: unknown): DprSiteCountBy =>
  value === "all" ? "all" : value === "parts" ? "parts" : "share";

/** An item's breakdown for one month. */
export interface DprSitePlan {
  /** `dprSitePlanId(month, boqItemId)`. */
  id: string;
  month: string;
  scope: DprScope;
  /** The site item it breaks down (`dprSiteItems`). */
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
  /** 1 directly under the item, 2 below that, and so on. */
  depth: number;
  /** "1", "1.2", "1.2.1" — numbered by position under the item. */
  slNo: string;
  children: DprSiteTreeNode[];
  isLeaf: boolean;
  /** Ancestors' ids, top first. */
  ancestorIds: string[];
  /** Its unit: its own, else its parent's (the item's at the top). */
  unit: string;
  /**
   * In force, per one unit of the parent: as typed, or 1 where a parent in its parent's unit was left
   * blank (`qtyAuto`). A part (under a parent whose parts add up) has its figure turned into this —
   * its share of the parts' total — so every roll-up reads it as any other sub-item.
   */
  qty: number;
  /** Under a parent whose parts add up: the figure typed — how many of the parent's units it is. Else null. */
  partQty: number | null;
  /** Left blank on a sub-item with sub-items of its own, in its parent's unit: it covers all of it. */
  qtyAuto: boolean;
  /** The share typed, in percent; null when left blank. */
  share: number | null;
  /**
   * Its share of its parent when progress rolls up, 0–1 (`dprSiteSiblingWeights`): the share typed,
   * or one worked out. Under a parent counted when all its sub-items are done ("all"), shares do not
   * apply: an equal split, never used to roll up.
   */
  weight: number;
  /** How its own sub-items make it done; "share" on a leaf. */
  countBy: DprSiteCountBy;
  /** Its quantity per one unit of the item: the per-unit quantities down its path multiplied. */
  perItemUnit: number;
  /** What one unit of it is worth in the item's unit: weight ÷ per-unit quantity, down its path. */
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
  /** How the top sub-items make the item done. */
  countBy: DprSiteCountBy;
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

/**
 * The breakdown as a tree, with each sub-item's unit, share and worth in the item's unit. `countBy`
 * is how the top sub-items make the item done (stored beside the sub-items, not on one of them).
 */
export function buildDprSiteTree(nodes: readonly DprSiteNode[], itemUnit = "", countBy: DprSiteCountBy = "share"): DprSiteTree {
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
    parent: {
      unit: string;
      depth: number;
      slNo: string;
      ancestorIds: string[];
      perItemUnit: number;
      toItem: number;
      countBy: DprSiteCountBy;
    },
  ): DprSiteTreeNode[] => {
    const parts = parent.countBy === "parts";
    const siblings = childrenOf(parentId).map((sibling) => {
      // A part is some of its parent's units: it is counted in the parent's unit.
      const unit = parts ? parent.unit : String(sibling.unit ?? "").trim() || parent.unit;
      const typed = dprNumber(sibling.qty);
      // A parent left blank in its parent's unit covers all of it: 1 per unit (never a part: it must say how many).
      const qtyAuto = !parts && typed === 0 && byParent.has(sibling.id) && unitKey(unit) === unitKey(parent.unit);
      return { node: sibling, unit, qty: qtyAuto ? 1 : typed, qtyAuto, share: typedShare(sibling.share) };
    });
    // Parts add up: each is its figure over the parts' total, per unit of the parent and as its weight
    // alike — so the parent's figure is the parts' figures added up, in its unit.
    const partsTotal = parts ? siblings.reduce((total, sibling) => total + Math.max(0, sibling.qty), 0) : 0;
    const partOf = (qty: number) => (partsTotal > 0 && qty > 0 ? qty / partsTotal : 0);
    // Counted when all are done, shares do not apply: an equal split stands in (never rolled up by).
    const weights = parts
      ? siblings.map((sibling) => partOf(sibling.qty))
      : parent.countBy === "all"
        ? siblings.map(() => 1 / siblings.length)
        : dprSiteSiblingWeights(siblings, parent.unit);
    return siblings.map(({ node: sibling, unit, qty: typedQty, qtyAuto, share }, index) => {
      const qty = parts ? partOf(typedQty) : typedQty;
      const weight = weights[index];
      const slNo = parent.slNo ? `${parent.slNo}.${index + 1}` : String(index + 1);
      const placed: DprSiteTreeNode = {
        id: sibling.id,
        parentId: sibling.parentId ?? null,
        description: String(sibling.description ?? ""),
        qty,
        partQty: parts ? typedQty : null,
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
        countBy: byParent.has(sibling.id) ? readDprSiteCountBy(sibling.countBy) : "share",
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
        countBy: placed.countBy,
      });
      placed.isLeaf = placed.children.length === 0;
      if (placed.isLeaf) leaves.push(placed);
      return placed;
    });
  };
  const itemCountBy = readDprSiteCountBy(countBy);
  const roots = placeUnder(null, {
    unit: itemUnit,
    depth: 0,
    slNo: "",
    ancestorIds: [],
    perItemUnit: 1,
    toItem: 1,
    countBy: itemCountBy,
  });
  // A loop (A under B under A) is never reached from the top: count it as an orphan.
  for (const node of valid) if (!map.has(node.id) && !orphans.includes(node)) orphans.push(node);
  return { roots, nodes: map, ordered, leaves, orphans, countBy: itemCountBy };
}

/** Any level of the tree — the item, or a sub-item — counted done only when all its sub-items are. */
export const dprSiteCountsAll = (tree: Pick<DprSiteTree, "countBy" | "ordered" | "roots">): boolean =>
  (tree.countBy === "all" && tree.roots.length > 0) || tree.ordered.some((node) => !node.isLeaf && node.countBy === "all");

/**
 * A parent's figure in its own unit from its sub-items' (`value`, each in its own): by share, each
 * one's figure ÷ its quantity per unit of the parent × its share, added up; counted when all are
 * done, the least of those — the units every sub-item has done its part of. A sub-item with no
 * quantity holds nothing back.
 */
export function dprSiteCombine(
  parts: ReadonlyArray<{ qty: number; weight: number; value: number }>,
  countBy: DprSiteCountBy,
): number {
  if (countBy === "all") {
    const units = parts.filter((part) => part.qty > 0).map((part) => part.value / part.qty);
    return units.length > 0 ? Math.min(...units) : 0;
  }
  return parts.reduce((total, part) => total + (part.qty > 0 ? (part.weight * part.value) / part.qty : 0), 0);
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
 * A parent counted when all its sub-items are done takes the least of them (`dprSiteCombine`).
 */
export function dprSiteRollUp(tree: DprSiteTree, leafQty: (node: DprSiteTreeNode) => number): Map<string, number> {
  const rolled = new Map<string, number>();
  const value = (node: DprSiteTreeNode): number => {
    const own = node.isLeaf
      ? dprNumber(leafQty(node))
      : dprSiteCombine(
          node.children.map((child) => ({ qty: child.qty, weight: child.weight, value: value(child) })),
          node.countBy,
        );
    rolled.set(node.id, tidy(own));
    return own;
  };
  for (const root of tree.roots) value(root);
  return rolled;
}

/** The leaves' figures in the item's unit — what the item stands at. */
export function dprSiteItemValue(tree: DprSiteTree, leafQty: (node: DprSiteTreeNode) => number): number {
  if (!dprSiteCountsAll(tree)) return tidy(tree.leaves.reduce((sum, leaf) => sum + dprNumber(leafQty(leaf)) * leaf.toItem, 0));
  const rolled = dprSiteRollUp(tree, leafQty);
  return tidy(
    dprSiteCombine(
      tree.roots.map((root) => ({ qty: root.qty, weight: root.weight, value: rolled.get(root.id) ?? 0 })),
      tree.countBy,
    ),
  );
}

/**
 * What the figures of a period (`during`) add on top of what was done before it (`before`), at every
 * level and on the item. By share that is simply the period's own figures rolled up. A parent
 * counted when all its sub-items are done gains only the units completed in the period — x done one
 * day and y the next completes the units on the second — so it is read from the totals: after the
 * period less before it.
 */
export function dprSiteDoneChange(
  tree: DprSiteTree,
  before: (node: DprSiteTreeNode) => number,
  during: (node: DprSiteTreeNode) => number,
): { byNode: Map<string, number>; item: number } {
  if (!dprSiteCountsAll(tree)) return { byNode: dprSiteRollUp(tree, during), item: dprSiteItemValue(tree, during) };
  const after = (node: DprSiteTreeNode) => dprNumber(before(node)) + dprNumber(during(node));
  const was = dprSiteRollUp(tree, before);
  const byNode = new Map<string, number>();
  for (const [id, value] of dprSiteRollUp(tree, after)) byNode.set(id, tidy(value - (was.get(id) ?? 0)));
  return { byNode, item: tidy(dprSiteItemValue(tree, after) - dprSiteItemValue(tree, before)) };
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
      // As typed: a parent left blank stays blank; a part keeps its own figure.
      qty: node.partQty ?? (node.qtyAuto ? 0 : node.qty),
      unit: original?.unit ?? "",
      share: node.share,
      order: node.order,
      ...(node.countBy !== "share" ? { countBy: node.countBy } : {}),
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
 * (it covers all of its parent); a share that is not above 0 and at
 * most 100% (two decimals), shares under one parent adding up to more than 100% or leaving nothing
 * for a blank one; and — so nothing is counted twice or lost — deleting, splitting or re-uniting a
 * sub-item the site recorded against.
 *
 * Flagged only: a parent its sub-items cannot complete (parts in its unit covering less than all of
 * each unit of it, or shares all typed and short of 100%); a sub-item that comes to too little on
 * the month's target to record; progress already recorded that the new quantities or shares
 * count differently; and work entered on the item itself before it was broken down. Quantities are
 * per unit, so there is no ceiling on what sub-items add up to: a road's four layers are each 1 m
 * per metre of road.
 */
export function checkDprSitePlan(input: {
  nodes: readonly DprSiteNode[];
  /**
   * The item's target for a month, from the site's projections — only to flag a sub-item that comes
   * to too little on it. 0 (none yet) is fine: an item is broken down before it is planned.
   */
  target: number;
  item: Pick<DprBoqLike, "boqSlNo" | "erpSlNo" | "unit">;
  /** The month the target is for ("2026-11"). */
  month: string;
  settings?: Pick<DprSettings, "wholeNumberUnits">;
  /** Node ids site entries recorded against, in any status: they cannot be split, deleted or re-united. */
  recorded: ReadonlySet<string>;
  /** The breakdown in force before this edit, to tell what was deleted or re-united. */
  stored?: readonly DprSiteNode[];
  /** Counted site progress on the item itself (entered before it had sub-items). */
  itemDone?: number;
  /** How the top sub-items make the item done, as set now and as stored (`DprSiteCountBy`). */
  countBy?: DprSiteCountBy;
  storedCountBy?: DprSiteCountBy;
  /**
   * The item's own quantity, where it is known — what parts that add up must come to (one with none
   * reads as 1). Left out, the parts are not measured against it.
   */
  itemQty?: number;
}): DprSiteCheck {
  const { nodes, item, month, recorded } = input;
  const target = dprNumber(input.target);
  const errors: string[] = [];
  const warnings: string[] = [];
  const itemUnit = item.unit || "";
  const itemLabel = item.boqSlNo || item.erpSlNo || "This item";
  const monthText = formatDprMonth(month);
  const tree = buildDprSiteTree(nodes, itemUnit, input.countBy);

  if (tree.orphans.length > 0) {
    errors.push("A sub-item has lost the line it sat under. Delete it and add it again.");
  }

  const decimalsOf = (unit: string) => dprUnitDecimals(unit, input.settings ?? { wholeNumberUnits: [] });
  for (const node of tree.ordered) {
    const label = node.slNo;
    const parent = node.parentId ? tree.nodes.get(node.parentId) : null;
    const parentUnit = parent ? parent.unit : itemUnit;
    const parentName = parent ? dprSiteNodeLabel(parent) : itemLabel;
    if (!node.description.trim()) errors.push(`${label}: describe the sub-item.`);
    if (!node.unit.trim()) errors.push(`${label}: give the unit it is measured in.`);
    if (node.partQty !== null) {
      // A part: how many of its parent's units it is.
      if (!(node.partQty > 0)) {
        errors.push(`${label}: enter how many ${parentUnit || "units"} of ${parentName} it is, more than zero.`);
      } else if (!fitsUnitPrecision(node.partQty, 6)) {
        errors.push(`${label}: use at most 6 decimals for its quantity.`);
      }
    } else if (!(node.qty > 0)) {
      errors.push(
        !node.isLeaf && node.qty === 0
          ? // A blank parent covers all of its parent only in the same unit; in another it needs a figure.
            `${label}: it is in ${node.unit}, not ${parentUnit || "its parent's unit"}, so enter how much of it 1 ${parentUnit || "unit"} of ${parentName} takes.`
          : `${label}: enter its quantity per 1 ${parentUnit || "unit"} of ${parentName}, more than zero.`,
      );
    } else if (!node.qtyAuto && !fitsUnitPrecision(node.qty, 6)) {
      errors.push(`${label}: use at most 6 decimals for a quantity per unit.`);
    }
    // Under a parent counted when all its sub-items are done, or whose parts add up, shares do not apply (nor show).
    const sharesApply = (parent ? parent.countBy : tree.countBy) === "share";
    if (sharesApply && node.share !== null) {
      if (!Number.isFinite(node.share) || node.share <= 0 || node.share > 100) {
        errors.push(`${label}: its share of ${parentName} must be above 0 and at most 100%, or left blank.`);
      } else if (!fitsUnitPrecision(node.share, 2)) {
        errors.push(`${label}: use at most 2 decimals for a share.`);
      }
    }
    if (recorded.has(node.id) && !node.isLeaf) {
      errors.push(
        `${dprSiteNodeLabel(node)}: site progress is already recorded against it, so it cannot be split into sub-items. Add the new work beside it instead.`,
      );
    }
  }

  // Deleting a sub-item the site recorded against, or changing its unit, would change what was entered.
  if (input.stored) {
    const storedTree = buildDprSiteTree(input.stored, itemUnit, input.storedCountBy);
    /** Under `id` ("" for the item) lies a sub-item the site recorded against. */
    const holdsWork = (id: string) =>
      storedTree.leaves.some((leaf) => recorded.has(leaf.id) && (id === "" || leaf.ancestorIds.includes(id)));
    // A parent now counted the other way (by share, or when all are done), with work under it.
    const switchedIds = new Set<string>();
    const switched: string[] = [];
    if (tree.countBy !== storedTree.countBy && storedTree.roots.length > 0 && tree.roots.length > 0 && holdsWork("")) {
      switchedIds.add("");
      switched.push(item.boqSlNo || item.erpSlNo ? `Item ${itemLabel}` : "The item");
    }
    for (const node of storedTree.ordered) {
      const now = tree.nodes.get(node.id);
      if (node.isLeaf || !now || now.isLeaf || now.countBy === node.countBy || !holdsWork(node.id)) continue;
      switchedIds.add(node.id);
      switched.push(dprSiteNodeLabel(now));
    }
    const recounted: string[] = [];
    for (const node of storedTree.ordered) {
      if (!recorded.has(node.id)) continue;
      const now = tree.nodes.get(node.id);
      if (!now) {
        errors.push(`${dprSiteNodeLabel(node)}: site progress is recorded against it, so it cannot be deleted.`);
      } else if (unitKey(now.unit) !== unitKey(node.unit)) {
        errors.push(
          `${dprSiteNodeLabel(now)}: site progress is recorded against it in ${node.unit}, so its unit cannot change.`,
        );
      } else if (
        now.isLeaf &&
        // Under a parent counted the other way now, that says it.
        !switchedIds.has("") &&
        !now.ancestorIds.some((id) => switchedIds.has(id)) &&
        Math.abs(now.toItem - node.toItem) > 1e-9 * Math.max(1, Math.abs(node.toItem))
      ) {
        recounted.push(dprSiteNodeLabel(now));
      }
    }
    // A share or quantity changed, or a sub-item added beside them: what they did counts differently.
    if (recounted.length > 0) {
      warnings.push(
        `Site progress already recorded on ${andList(recounted)} will count differently toward ${itemLabel} under the new quantities and shares.`,
      );
    }
    if (switched.length > 0) {
      warnings.push(
        `${andList(switched)} ${switched.length === 1 ? "is" : "are"} now counted another way (by share, when all ${switched.length === 1 ? "its" : "their"} sub-items are done, or as parts adding up), so the work already recorded under ${switched.length === 1 ? "it" : "them"} shows a different figure there.`,
      );
    }
  }

  // What a parent's sub-items cannot complete, and shares that do not add up.
  const itemBase = input.itemQty === undefined ? null : dprNumber(input.itemQty) > 0 ? dprNumber(input.itemQty) : 1;
  const checkLevel = (
    children: readonly DprSiteTreeNode[],
    unit: string,
    name: string,
    countBy: DprSiteCountBy,
    /** The parent's quantity per unit of the item (1 for the item itself). */
    perItemUnit: number,
    isItem = false,
  ) => {
    // Parts add up: they must come to the parent — all of it, no more — or it is never complete, or done twice over.
    if (countBy === "parts") {
      if (children.length === 0 || itemBase === null) return;
      const sum = tidy(children.reduce((total, child) => total + Math.max(0, child.partQty ?? 0), 0));
      const whole = tidy(perItemUnit * itemBase);
      if (sum > 0 && Math.abs(sum - whole) > 1e-6 * Math.max(1, whole)) {
        const noQty = isItem && !(dprNumber(input.itemQty) > 0);
        errors.push(
          noQty
            ? `${name} has no quantity of its own, so it reads as 1 ${unit || "unit"}, but its parts add up to ${fmtQty(sum)} ${unit || "units"}. Give it its quantity, ${fmtQty(sum)}.`
            : `The parts of ${name} add up to ${fmtQty(sum)} ${unit || "units"}, but it is ${fmtQty(whole)} ${unit || "units"}. Make them add up to ${fmtQty(whole)}.`,
        );
      }
      return;
    }
    // Counted when all are done: each sub-item done in full completes it, and shares do not apply.
    if (children.length === 0 || countBy === "all") return;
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
  checkLevel(tree.roots, itemUnit, itemLabel, tree.countBy, 1, true);
  for (const node of tree.ordered) {
    if (!node.isLeaf) checkLevel(node.children, node.unit, dprSiteNodeLabel(node), node.countBy, node.perItemUnit);
  }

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
      `${fmtQty(itemDone)} ${itemUnit} was entered on ${itemLabel} itself, before it had sub-items. It stays in the item's total but under no sub-item.`,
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
 *  - `Submitted`: done for the day; locked. The Reopen action makes it a draft again.
 */
export const DPR_SITE_STATUSES = ["Draft", "Submitted"] as const;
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
  /** The last reopen of a submitted day back to a draft (the Reopen action). */
  reopenedAt?: unknown;
  reopenedBy?: string;
  reopenedByName?: string;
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

/** Submitted: what counts as done. A draft does not. */
export const dprSiteEntryCounts = (entry: Pick<DprSiteEntry, "status">): boolean => entry.status === "Submitted";

/** The site may change it: a new day, or a draft. */
export const dprSiteEntryEditable = (entry: Pick<DprSiteEntry, "status"> | null | undefined): boolean =>
  !entry || entry.status === "Draft";

/* ── Site entries as records (the site's log, after Record progress's) ──────────────────────── */

/** An allowed action, or why not — the reason goes on the disabled button. */
export interface DprSiteRecordAction {
  allowed: boolean;
  reason?: string;
}

/**
 * What may be done with an entry from the log: edit or delete it while it is a draft; reopen a
 * submitted one (the Reopen action), which makes it a draft again. Each with the reason when not.
 */
export function dprSiteRecordActions(
  entry: Pick<DprSiteEntry, "status">,
  access: { canRecord: boolean; canReopen?: boolean },
): { edit: DprSiteRecordAction; remove: DprSiteRecordAction; reopen: DprSiteRecordAction } {
  const noRecord = "Entering site progress needs the Record action on Site progress.";
  const draft = entry.status === "Draft";
  const locked = "Submitted — locked. Someone with Reopen on Site progress can reopen it for a correction.";
  return {
    edit: !access.canRecord ? { allowed: false, reason: noRecord } : draft ? { allowed: true } : { allowed: false, reason: locked },
    remove: !access.canRecord
      ? { allowed: false, reason: noRecord }
      : draft
        ? { allowed: true }
        : { allowed: false, reason: "Only a draft can be deleted." },
    reopen: draft
      ? { allowed: false, reason: "It is a draft already." }
      : access.canReopen
        ? { allowed: true }
        : { allowed: false, reason: "Reopening a submitted day needs the Reopen action on Site progress." },
  };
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
  /** items entered on. */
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
 * A day's figures per item, in the item's unit: each line × what one unit of its sub-item is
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
  /** Counted quantity on an item, whichever sub-item it was recorded on. */
  item(boqItemId: string, range?: DprDateRange): number;
  /** Sub-item ids with anything recorded against them, in any status, on any entry. */
  recordedNodes: ReadonlySet<string>;
  /**
   * Sub-item ids with anything recorded against them in a range (a month), in any status — what
   * locks a sub-item in that month's breakdown. A carried-over sub-item finished last month can
   * still be taken out of this month's.
   */
  recordedNodesIn(range: DprDateRange): ReadonlySet<string>;
  /** Counted quantity per sub-item of an item over a range ("" for the item itself), in its unit. */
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
 * The month's targets for one scope (or all): every item the projections put work on in the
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
  /** Someone with the Reopen action may record a date past the backdating limit. */
  canRecordAnyDate: boolean;
  leafOf: (key: string) => DprSiteLeafInfo | null;
  /**
   * Site progress plans its items (Settings › Site progress › Projections). Off, nothing is planned
   * by design: work is never measured against a plan, so neither plan warning is given.
   */
  projections?: boolean;
}): DprSiteCheck {
  const { date, today, rows, settings, projectDates } = input;
  const planned = input.projections !== false;
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!parseIsoDate(date)) {
    errors.push("Pick the day this work was done.");
    return { errors, warnings };
  }
  if (date > today) errors.push("Work cannot be entered for a day that has not come yet.");
  else if (!input.canRecordAnyDate && daysBetween(date, today) > settings.backdateDays) {
    errors.push(
      `This day is more than ${settings.backdateDays} day${settings.backdateDays === 1 ? "" : "s"} back. Ask someone with Reopen on Site progress to enter it.`,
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
    // Part of a unit is real site work (0.31 of a Nos sub-item): any unit takes 2 decimals here.
    const decimals = DPR_SITE_QTY_DECIMALS;
    if (!fitsUnitPrecision(qty, decimals)) errors.push(`${leaf.label}: ${precisionMessage(leaf.unit, decimals)}`);
    if (qty > 0) anyWork = true;
    if (!planned) continue;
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
