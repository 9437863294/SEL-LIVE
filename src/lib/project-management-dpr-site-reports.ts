/**
 * Daily Progress — Site progress reports (the user, 2026-11-28, of the site's data: "where is report,
 * if not available make all the possible reports").
 *
 * The figures behind the site's own Reports screen, over the site's own records only — its items and
 * their sub-items (`buildDprSiteBreakdown`), its projections (the site plan) and its daily entries.
 * Counted work is submitted work (`dprSiteEntryCounts`), as everywhere else on the site screens.
 *
 *  - **Progress** (`buildDprSiteProgressReport`): every item and sub-item over a period — planned
 *    (the item's projections; a sub-item its share by its quantity per unit of the item), done,
 *    variance, achievement, done to date, against the scope — the item's quantity, or 1 unit of it
 *    when none is given — the days worked. Parents follow their children (`rollUpDprSiteFigures`).
 *  - **Day by day** (`buildDprSiteDailyRegister`): what was done on each day the site recorded, item
 *    by item and sub-item by sub-item.
 *  - **Recording** (`buildDprSiteRecordingStatus`): each day a scope was due, or entered — submitted,
 *    a draft, or missing — with who prepared it and what it holds.
 *
 * Manpower, plant, delays and plan vs actual are read by the main module's builders over the site's
 * days as sheets (`dprSiteEntriesAsSheets`), so they agree with the main reports in every rule.
 *
 * Units are never added together: every figure is in its own row's unit, and the summaries count rows.
 *
 * Pure — no Firebase, no React — so it is tested with `node --experimental-strip-types --test`.
 */

import { dprNumber, type DprDateRange, type DprScope } from "./project-management-dpr.ts";
import type { DprBreakdown, DprBreakdownNode } from "./project-management-dpr-breakdown.ts";
import { dprSiteEntryCounts, type DprSiteEntry } from "./project-management-dpr-site.ts";
import {
  dprSiteBefore,
  rollUpDprSiteChange,
  rollUpDprSiteFigures,
  type DprSiteItem,
  type DprSiteRollUpTree,
} from "./project-management-dpr-site-items.ts";

const EPSILON = 1e-9;
const tidy = (value: number): number => Math.round(value * 1e6) / 1e6;
const inRange = (date: string, range: Partial<DprDateRange>): boolean =>
  (!range.startDate || date >= range.startDate) && (!range.endDate || date <= range.endDate);

/** Counted work per line id and date: id → date → quantity (submitted entries in the scope only). */
function countedByIdAndDate(
  entries: readonly DprSiteEntry[],
  filter: { scope?: DprScope; range?: Partial<DprDateRange> },
): Map<string, Map<string, number>> {
  const byId = new Map<string, Map<string, number>>();
  for (const entry of entries) {
    if (!dprSiteEntryCounts(entry)) continue;
    if (filter.scope && entry.scope !== filter.scope) continue;
    if (filter.range && !inRange(entry.date, filter.range)) continue;
    for (const line of entry.lines ?? []) {
      const id = line?.boqItemId;
      const qty = dprNumber(line?.qty);
      if (!id || !qty) continue;
      const perDate = byId.get(id) ?? new Map<string, number>();
      perDate.set(entry.date, tidy((perDate.get(entry.date) ?? 0) + qty));
      byId.set(id, perDate);
    }
  }
  return byId;
}

const totalOf = (perDate: ReadonlyMap<string, number> | undefined): number =>
  tidy([...(perDate?.values() ?? [])].reduce((sum, qty) => sum + qty, 0));

/* ── Progress over a period ─────────────────────────────────────────────────────────────────── */

export interface DprSiteProgressRow {
  node: DprBreakdownNode;
  /**
   * The scope: the item's quantity, a sub-item's that times its quantity per unit of the item. An item
   * with no quantity given is read as 1 unit (1 Lot), so its sub-items still have theirs
   * (`scopeGiven` false) — as the sub-items page and the daily entry read it.
   */
  totalQty: number;
  /** The item's quantity was given; false: read as 1 unit of the item. */
  scopeGiven: boolean;
  /** Projected for the period: the item's projections; a sub-item its share of them by quantity. */
  plannedQty: number;
  /** Submitted work in the period, every parent rolled up from its children. */
  doneQty: number;
  varianceQty: number;
  /** Done ÷ planned; null with nothing planned. */
  achievementPct: number | null;
  /** Submitted work up to the period's end. */
  toDateQty: number;
  /** To date ÷ the scope; null with a scope of 0. */
  progressPct: number | null;
  balanceQty: number;
  /** Days anything was done on it, or under it, in the period. */
  workedDays: number;
  lastWorkedDate: string;
}

export interface DprSiteProgressSummary {
  /** Main items in the scope. */
  items: number;
  /** Items with something projected for the period. */
  planned: number;
  /** Items with work done in the period. */
  worked: number;
  /** Planned items whose work in the period reached the plan. */
  onPlan: number;
  /** Planned items short of it. */
  behind: number;
  /** Items worked without anything projected for the period. */
  unplanned: number;
  /** Items done in full against their scope by the period's end. */
  completed: number;
  /** Days with submitted work in the period. */
  daysWorked: number;
}

export function buildDprSiteProgressReport(input: {
  /** The site's items and sub-items (`DprSiteRegister.siteTree`), with the parents counted when all are done. */
  tree: DprBreakdown & Pick<DprSiteRollUpTree, "allNeeded">;
  items: readonly Pick<DprSiteItem, "id" | "qty">[];
  entries: readonly DprSiteEntry[];
  /** The site's plan (its projections): what an item is planned to do over a range. */
  plan: { qtyInRange(itemId: string, range: DprDateRange): number };
  range: DprDateRange;
  scope?: DprScope;
}): { rows: DprSiteProgressRow[]; summary: DprSiteProgressSummary } {
  const { tree, range, scope } = input;
  const inPeriod = countedByIdAndDate(input.entries, { scope, range });
  const toDate = countedByIdAndDate(input.entries, { scope, range: { endDate: range.endDate } });
  const beforePeriod = countedByIdAndDate(input.entries, { scope, range: dprSiteBefore(range.startDate) });
  // Where all sub-items are needed, the period's figure is the units completed in it.
  const done = rollUpDprSiteChange(
    tree,
    (id) => totalOf(beforePeriod.get(id)),
    (id) => totalOf(inPeriod.get(id)),
  );
  const upToEnd = rollUpDprSiteFigures(tree, (id) => totalOf(toDate.get(id)));
  const qtyByItem = new Map(input.items.map((item) => [item.id, dprNumber(item.qty)]));
  const plannedByItem = new Map<string, number>();
  const plannedOfItem = (itemId: string): number => {
    let planned = plannedByItem.get(itemId);
    if (planned === undefined) {
      planned = tidy(Math.max(0, dprNumber(input.plan.qtyInRange(itemId, range))));
      plannedByItem.set(itemId, planned);
    }
    return planned;
  };

  const rows: DprSiteProgressRow[] = [];
  const daysWorked = new Set<string>();
  for (const node of tree.ordered) {
    if (scope && node.scope !== scope) continue;
    const root = tree.nodes.get(node.boqItemId) ?? node;
    // A sub-item's quantity is its share of one unit of the item times the item's (`buildDprSiteBreakdown`).
    const ofItem = node.depth === 0 ? 1 : root.qty > 0 ? node.qty / root.qty : 0;
    const itemQty = qtyByItem.get(root.id) ?? 0;
    // No quantity given: one unit of the item, as its sub-items are entered per unit of it.
    const scopeGiven = itemQty > 0;
    const totalQty = tidy((scopeGiven ? itemQty : 1) * ofItem);
    const plannedQty = tidy(plannedOfItem(root.id) * ofItem);
    const doneQty = tidy(done.get(node.id) ?? 0);
    const toDateQty = tidy(upToEnd.get(node.id) ?? 0);
    const dates = new Set<string>();
    for (const id of [node.id, ...tree.descendantIds(node.id)]) {
      for (const [date, qty] of inPeriod.get(id) ?? []) if (qty) dates.add(date);
    }
    if (node.depth === 0) for (const date of dates) daysWorked.add(date);
    const sorted = [...dates].sort();
    rows.push({
      node,
      totalQty,
      scopeGiven,
      plannedQty,
      doneQty,
      varianceQty: tidy(doneQty - plannedQty),
      achievementPct: plannedQty > EPSILON ? (doneQty / plannedQty) * 100 : null,
      toDateQty,
      progressPct: totalQty > EPSILON ? (toDateQty / totalQty) * 100 : null,
      balanceQty: tidy(Math.max(0, totalQty - toDateQty)),
      workedDays: sorted.length,
      lastWorkedDate: sorted[sorted.length - 1] ?? "",
    });
  }

  const roots = rows.filter((row) => row.node.depth === 0);
  const plannedRoots = roots.filter((row) => row.plannedQty > EPSILON);
  return {
    rows,
    summary: {
      items: roots.length,
      planned: plannedRoots.length,
      worked: roots.filter((row) => row.doneQty > EPSILON).length,
      onPlan: plannedRoots.filter((row) => row.doneQty >= row.plannedQty - EPSILON).length,
      behind: plannedRoots.filter((row) => row.doneQty < row.plannedQty - EPSILON).length,
      unplanned: roots.filter((row) => row.plannedQty <= EPSILON && row.doneQty > EPSILON).length,
      completed: roots.filter((row) => row.totalQty > EPSILON && row.toDateQty >= row.totalQty - EPSILON).length,
      daysWorked: daysWorked.size,
    },
  };
}

/* ── Day by day ─────────────────────────────────────────────────────────────────────────────── */

export interface DprSiteDailyRow {
  node: DprBreakdownNode;
  /** Done on each day, in its unit; a parent rolled up from its children that day. */
  byDate: ReadonlyMap<string, number>;
  total: number;
}

/**
 * What the site did on each day it recorded in the period, line by line. A parent counted when all
 * its sub-items are done shows, on a day, the units completed that day.
 */
export function buildDprSiteDailyRegister(input: {
  tree: DprBreakdown & Pick<DprSiteRollUpTree, "allNeeded">;
  entries: readonly DprSiteEntry[];
  range: DprDateRange;
  scope?: DprScope;
}): { dates: string[]; rows: DprSiteDailyRow[] } {
  const { tree, range, scope } = input;
  const counted = countedByIdAndDate(input.entries, { scope, range });
  const dates = [...new Set([...counted.values()].flatMap((perDate) => [...perDate.keys()]))].sort();
  const rolledByDate = new Map<string, Map<string, number>>();
  if (!tree.allNeeded || tree.allNeeded.size === 0) {
    for (const date of dates) rolledByDate.set(date, rollUpDprSiteFigures(tree, (id) => counted.get(id)?.get(date) ?? 0));
  } else {
    // Counted work before each day, from before the period on, in date order.
    const running = new Map<string, number>();
    for (const [id, perDate] of countedByIdAndDate(input.entries, { scope, range: dprSiteBefore(range.startDate) })) {
      running.set(id, totalOf(perDate));
    }
    for (const date of dates) {
      const before = new Map(running);
      rolledByDate.set(
        date,
        rollUpDprSiteChange(tree, (id) => before.get(id) ?? 0, (id) => counted.get(id)?.get(date) ?? 0),
      );
      for (const [id, perDate] of counted) {
        const qty = perDate.get(date);
        if (qty) running.set(id, tidy((running.get(id) ?? 0) + qty));
      }
    }
  }
  const rows: DprSiteDailyRow[] = [];
  for (const node of tree.ordered) {
    if (scope && node.scope !== scope) continue;
    const byDate = new Map<string, number>();
    for (const date of dates) {
      const qty = tidy(rolledByDate.get(date)?.get(node.id) ?? 0);
      if (qty) byDate.set(date, qty);
    }
    rows.push({ node, byDate, total: tidy([...byDate.values()].reduce((sum, qty) => sum + qty, 0)) });
  }
  return { dates, rows };
}

/* ── Recording status ───────────────────────────────────────────────────────────────────────── */

export type DprSiteDayState = "Submitted" | "Draft" | "Missing";

export interface DprSiteRecordingRow {
  date: string;
  scope: DprScope;
  state: DprSiteDayState;
  /** The day's entry; null when it is missing. */
  entry: DprSiteEntry | null;
  /** A recording day for the scope (Daily Progress › Settings); an entry may stand on another day too. */
  expected: boolean;
  /** Lines with a quantity on them. */
  lines: number;
  /** Headcount entered, all trades. */
  manpower: number;
  lostTimeHours: number;
}

export interface DprSiteRecordingSummary {
  /** Recording days up to today (or the period's end) across the scopes. */
  expected: number;
  submitted: number;
  drafts: number;
  missing: number;
  /** Entries on a day that was not a recording day. */
  extra: number;
}

/**
 * Every recording day of each scope in the period up to today, and every day entered: submitted, a
 * draft, or missing. Newest first. A day still to come is not missing.
 */
export function buildDprSiteRecordingStatus(input: {
  entries: readonly DprSiteEntry[];
  scopes: readonly DprScope[];
  range: DprDateRange;
  /** A scope's recording days in the range (`dprExpectedDaysIn` with the site's settings). */
  expectedDates: (scope: DprScope) => readonly string[];
  today: string;
}): { rows: DprSiteRecordingRow[]; summary: DprSiteRecordingSummary } {
  const { range, today } = input;
  const rows: DprSiteRecordingRow[] = [];
  const summary: DprSiteRecordingSummary = { expected: 0, submitted: 0, drafts: 0, missing: 0, extra: 0 };
  for (const scope of input.scopes) {
    const expected = new Set(input.expectedDates(scope).filter((date) => inRange(date, range) && date <= today));
    const byDate = new Map(
      input.entries.filter((entry) => entry.scope === scope && inRange(entry.date, range)).map((entry) => [entry.date, entry]),
    );
    summary.expected += expected.size;
    for (const date of new Set([...expected, ...byDate.keys()])) {
      const entry = byDate.get(date) ?? null;
      const state: DprSiteDayState = !entry ? "Missing" : dprSiteEntryCounts(entry) ? "Submitted" : "Draft";
      if (state === "Submitted") summary.submitted += 1;
      else if (state === "Draft") summary.drafts += 1;
      else summary.missing += 1;
      if (entry && !expected.has(date)) summary.extra += 1;
      rows.push({
        date,
        scope,
        state,
        entry,
        expected: expected.has(date),
        lines: (entry?.lines ?? []).filter((line) => dprNumber(line?.qty) !== 0).length,
        manpower: (entry?.manpower ?? []).reduce((sum, line) => sum + Math.max(0, dprNumber(line?.count)), 0),
        lostTimeHours: Math.max(0, dprNumber(entry?.lostTimeHours)),
      });
    }
  }
  const scopeIndex = (scope: DprScope) => input.scopes.indexOf(scope);
  rows.sort((a, b) => b.date.localeCompare(a.date) || scopeIndex(a.scope) - scopeIndex(b.scope));
  return { rows, summary };
}
