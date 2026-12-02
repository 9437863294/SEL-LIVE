"use client";

/**
 * Site progress's register in the shape every Daily Progress screen reads (`DprDataState`), built
 * from the site's own items and projections (the user, 2026-11-27: "it should not take [the main
 * Projections] … just keep the manual item, this is for the site only").
 *
 * The project, its settings (working calendar, unit precision, dates) and the loading state come
 * from the main register `useDprData` gives; everything planned and recorded is the site's own:
 *
 *  - the lines are the site's main items (`dprSiteItems`), and they are what the Projections screens
 *    plan: a projection goes on an item, never on a sub-item;
 *  - `siteTree` holds each item's sub-items (`dprSiteItemBreakdowns`, per unit of their parent, to
 *    any depth) as one tree in the main module's shape (`buildDprSiteBreakdown`). The daily entry
 *    records on its lowest level and rolls figures up by share;
 *  - the projections are `dprSiteTargets`, spread by the same planning engine;
 *  - the "sheets" are the site's days, one line per item entered on — its day's figure rolled up
 *    from its sub-items (`dprSiteEntriesAsSheets`) — so the Projections screens show work done as
 *    they do on the main register.
 *
 * Handed to the Projections screens it makes them the site's: `register: "site"` sends their writes
 * to the site's collection (`dprTargetCollection`) and words them for items, not BOQ lines.
 */

import { useMemo } from "react";
import { buildDprPlan, dprCalendar, dprUnitDecimals } from "@/lib/project-management-dpr-plan";
import { buildDprBreakdown } from "@/lib/project-management-dpr-breakdown";
import {
  buildDprSiteBreakdown,
  dprSiteEntriesAsSheets,
  dprSiteItemLine,
  sortDprSiteItems,
  type DprSiteBreakdown,
} from "@/lib/project-management-dpr-site-items";
import type { DprBoqItem, DprDataState } from "@/components/project-management/dpr/use-dpr-data";
import type { DprSiteDataState } from "@/components/project-management/dpr/use-dpr-site-data";

/** The site's register: the main items as the Projections screens' lines, and the sub-item tree. */
export type DprSiteRegister = DprDataState & {
  /**
   * Every item with its sub-items to any depth; its leaves are what the site records against. Its
   * `allNeeded` parents count done only when all their sub-items are.
   */
  siteTree: DprSiteBreakdown;
};

export function useDprSiteRegister(data: DprDataState, site: DprSiteDataState): DprSiteRegister {
  const { settings } = data;

  const lines = useMemo<DprBoqItem[]>(
    () =>
      sortDprSiteItems(site.items).map((item) => ({
        ...dprSiteItemLine(item),
        raw: { siteItem: true, remarks: item.remarks ?? "" },
        kind: "boq",
        rootBoqItemId: item.id,
        depth: 0,
      })),
    [site.items],
  );

  /** The Projections screens plan main items only: to them every item is a leaf. */
  const breakdown = useMemo(() => buildDprBreakdown(lines, []), [lines]);
  const siteTree = useMemo(() => buildDprSiteBreakdown(site.items, site.breakdowns), [site.items, site.breakdowns]);

  const unitById = useMemo(() => new Map(lines.map((line) => [line.id, line.unit])), [lines]);

  const plan = useMemo(
    () =>
      buildDprPlan(site.targets, {
        calendar: dprCalendar(settings),
        decimalsFor: (target) => dprUnitDecimals(unitById.get(target.boqItemId) || target.unit, settings),
      }),
    [site.targets, unitById, settings],
  );

  const entries = useMemo(
    () => dprSiteEntriesAsSheets(site.entries, { tree: siteTree, unitOf: (itemId) => unitById.get(itemId) ?? "" }),
    [site.entries, siteTree, unitById],
  );

  return useMemo<DprSiteRegister>(
    () => ({
      ...data,
      register: "site",
      boqItems: lines,
      boqLines: lines,
      subItems: [],
      breakdown,
      siteTree,
      targets: site.targets,
      plan,
      entries,
      isLoading: data.isLoading || site.isLoading,
      loadError: site.loadError,
      reload: site.reload,
    }),
    [data, lines, breakdown, siteTree, site.targets, plan, entries, site.isLoading, site.loadError, site.reload],
  );
}
