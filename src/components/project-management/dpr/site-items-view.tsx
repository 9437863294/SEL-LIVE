"use client";

/**
 * Site progress › Items — the site's own items, each with its sub-items (the user, 2026-11-27: "i
 * will give manual item separately from the boq item … if the item is already added it ask to select
 * or add new item, and that item can hold multiple sub item and that sub item also can, it should
 * never stop"; and of the sub-items, "adding subitem should be like this").
 *
 *  - **Main items** have a scope, an SL No (unique in the scope), a description, a unit and — if
 *    known — their whole quantity. They are added on a page of their own, several at once, each with
 *    its sub-items (`site-items-add.tsx`; the user, 2026-11-27: "this should be in a new page where
 *    i can add multiple items and also able to add subitems over there"), and changed on one laid
 *    out the same, with its sub-items (`site-item-edit.tsx`; 2026-11-28: "make edit also a page like
 *    add").
 *    The site's projections go on them.
 *  - **Sub-items** are each item's own, to any depth, added on the item's page ("Sub-items" on its
 *    row — `site-breakdown-editor.tsx`), each per ONE unit of its parent. They show here under their
 *    item, read-only: their quantity per unit of the parent, their share, what the item's projections
 *    come to on them, and the site's work done to date — every parent rolled up from its children.
 *
 * Columns follow Daily Progress › Settings › Columns ("site-items"). Where Site progress has no
 * projections (Settings › Site progress), the Projected column and the Planned figure are gone.
 *
 * Props only — the page does the writes — so a probe can render it with fabricated data.
 */

import { Fragment, useMemo, useState, type ReactNode } from "react";
import {
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  ClipboardPaste,
  CornerDownRight,
  Link2,
  ListPlus,
  ListTree,
  Pencil,
  Plus,
  Trash2,
} from "lucide-react";
import { DPR_SCOPES, type DprScope } from "@/lib/project-management-dpr";
import { dprSiteProjectionsOn } from "@/lib/project-management-dpr-plan";
import { dprColumnsShown } from "@/lib/project-management-dpr-columns";
import type { DprBreakdownNode } from "@/lib/project-management-dpr-breakdown";
import { DPR_SITE_QTY_DECIMALS, indexDprSiteProgress } from "@/lib/project-management-dpr-site";
import {
  dprSiteBoqLinkLabel,
  dprSiteItemLabel,
  dprSiteItemRemoval,
  dprSiteItemUses,
  dprSiteSubtreeUse,
  rollUpDprSiteFigures,
  type DprSiteItemUse,
} from "@/lib/project-management-dpr-site-items";
import type { DprSiteRegister } from "@/components/project-management/dpr/use-dpr-site-register";
import type { DprSiteDataState } from "@/components/project-management/dpr/use-dpr-site-data";
import type { DprSiteItemDeleteRequest } from "@/components/project-management/dpr/use-dpr-site-actions";
import { dprScopeTone, formatQtyAt, formatQtyFixed } from "@/components/project-management/dpr/dpr-shell";
import { DprSlNoPill, dprSlNoColumnWidth } from "@/components/project-management/dpr/reports-parts";
import { SiteCountByChip } from "@/components/project-management/dpr/site-sub-item-rows";
import { DprKpiCard, DprRowFilter, DprScopePills, DprWorkCard } from "@/components/project-management/dpr/sheet-parts";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { InfoTip } from "@/components/shared/info-tip";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";

const SCOPE_OPTIONS: ReadonlyArray<DprScope | "All"> = ["All", ...DPR_SCOPES];
const ICON_BUTTON = "h-8 w-8 rounded-[10px]";
/** A quantity per unit can be a fraction of anything (0.1 lamp post per metre): six places. */
const PER_UNIT_DECIMALS = 6;
/** Indentation per level; past twelve levels the rows stop moving right (the SL No still says where). */
const indentFor = (depth: number): number => Math.min(depth, 12) * 14;

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

/** The table's columns, in order (Settings › Columns lists them as "site-items"). */
type ItemsColumn = "slNo" | "item" | "scope" | "unit" | "quantity" | "share" | "projected" | "doneToDate" | "actions";

const ITEMS_COLUMNS: readonly ItemsColumn[] = ["slNo", "item", "scope", "unit", "quantity", "share", "projected", "doneToDate", "actions"];

/** Each column's width (px), but the actions' (which follow Break Down); the item's name takes what is left. */
const ITEMS_WIDTH: Record<Exclude<ItemsColumn, "slNo" | "item" | "actions">, number> = {
  scope: 96,
  unit: 84,
  quantity: 150,
  // Wide enough for "All needed" under a parent counted so.
  share: 96,
  projected: 110,
  doneToDate: 124,
};

const pathOf = (node: DprBreakdownNode): string =>
  [...node.ancestors.map((ancestor) => `${ancestor.slNo} ${ancestor.description}`.trim()), dprSiteItemLabel(node)].join(" › ");

export interface DprSiteItemsViewProps {
  /** The site register (`useDprSiteRegister`): the items' tree and unit precision. */
  register: Pick<DprSiteRegister, "settings" | "decimalsFor" | "isLoading" | "siteTree">;
  site: Pick<DprSiteDataState, "items" | "targets" | "entries" | "isLoading">;
  scope: DprScope | "All";
  onScope: (next: DprScope | "All") => void;
  /** Site progress › Break Down: may add, change and delete items (and their sub-items, on their pages). */
  canBreakDown: boolean;
  /** Opens the Edit item page — the item and its sub-items, laid out as Add items. */
  onEditItem: (itemId: string) => void;
  /** Opens the Add items page — several items at once, each with its sub-items. */
  onAddItems: () => void;
  /** The same page, with a list from Excel to paste. */
  onPasteItems: () => void;
  onDeleteItem: (request: DprSiteItemDeleteRequest) => Promise<boolean>;
  /** Opens an item's sub-items, on their own page. */
  onOpenItem: (itemId: string) => void;
}

export function DprSiteItemsView({
  register,
  site,
  scope,
  onScope,
  canBreakDown,
  onEditItem,
  onAddItems,
  onPasteItems,
  onDeleteItem,
  onOpenItem,
}: DprSiteItemsViewProps) {
  const tree = register.siteTree;
  /** Site progress plans its items (Settings › Site progress): off, nothing projected shows. */
  const projectionsOn = dprSiteProjectionsOn(register.settings);
  /** Settings › Columns: whether the table shows a column. */
  const shownColumn = useMemo(() => dprColumnsShown(register.settings.hiddenColumns, "site-items"), [register.settings.hiddenColumns]);
  const [search, setSearch] = useState("");
  const [deleting, setDeleting] = useState<DprBreakdownNode | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  /**
   * Items and sub-items opened to show what is under them. Everything starts folded — only the main
   * items show (the user, 2026-11-28: "all the items should be in collapsed mode") — and each opens a
   * level at a time; held as what is open, so items loaded later arrive folded too.
   */
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());

  const uses = useMemo(() => dprSiteItemUses({ targets: site.targets, entries: site.entries }), [site.targets, site.entries]);
  const subtreeUseOf = (id: string): DprSiteItemUse => dprSiteSubtreeUse(tree, id, uses);
  const progress = useMemo(() => indexDprSiteProgress(site.entries), [site.entries]);
  /** Done to date at every level (parents rolled up from the lowest, by share), in each one's unit. */
  const doneRolled = useMemo(() => rollUpDprSiteFigures(tree, (id) => progress.line(id)), [tree, progress]);
  const itemById = useMemo(() => new Map(site.items.map((item) => [item.id, item])), [site.items]);

  const inScope = useMemo(() => tree.ordered.filter((node) => scope === "All" || node.scope === scope), [tree, scope]);
  const roots = inScope.filter((node) => node.depth === 0);
  const groups = inScope.filter((node) => !node.isLeaf);

  /** The rows shown: a search keeps the matches and the items above them, unfolded; else the fold applies. */
  const shown = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (query) {
      const keep = new Set<string>();
      for (const node of inScope) {
        // An item is found by its BOQ link too ("BOQ 7.2", or the line's words).
        const link = node.depth === 0 ? itemById.get(node.id)?.boqLink : null;
        const linkText = link ? ` ${dprSiteBoqLinkLabel(link)} ${link.description}` : "";
        if (`${node.slNo} ${node.description} ${node.unit}${linkText}`.toLowerCase().includes(query)) {
          keep.add(node.id);
          let parentId = node.parentId;
          while (parentId) {
            keep.add(parentId);
            parentId = tree.nodes.get(parentId)?.parentId ?? null;
          }
        }
      }
      return inScope.filter((node) => keep.has(node.id));
    }
    const hidden = new Set<string>();
    for (const node of inScope) {
      if (node.parentId && (hidden.has(node.parentId) || !expanded.has(node.parentId))) hidden.add(node.id);
    }
    return inScope.filter((node) => !hidden.has(node.id));
  }, [inScope, search, expanded, tree, itemById]);

  const toggle = (id: string) =>
    setExpanded((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const anyExpanded = groups.some((node) => expanded.has(node.id));

  const planned = roots.filter((node) => (uses.get(node.id)?.projections ?? 0) > 0).length;
  /** Main items with submitted work on them or under them. */
  const worked = roots.filter((node) => (doneRolled.get(node.id) ?? 0) > 0).length;
  const subCount = inScope.length - roots.length;
  const loading = register.isLoading || site.isLoading;
  const slNoWidth = dprSlNoColumnWidth(shown.map((node) => node.slNo));

  // Site figures: 2 decimals in every unit, so parts of a unit show (0.7 Nos, not 1).
  const qty = (value: number, unit: string) => formatQtyFixed(value, DPR_SITE_QTY_DECIMALS);
  /** Its parent is counted done only when all its sub-items are: no share applies. */
  const underAllNeeded = (node: DprBreakdownNode): boolean => Boolean(node.parentId && tree.allNeeded.has(node.parentId));
  /** It is a part of its parent, whose parts add up: no share applies, and it is "1 of 2 Nos". */
  const isPart = (node: DprBreakdownNode): boolean => Boolean(node.parentId && tree.addsUp.has(node.parentId));
  const shareText = (node: DprBreakdownNode): string =>
    underAllNeeded(node) ? "All needed" : isPart(node) ? "Adds up" : `${Math.round(node.weight * 10000) / 100}%`;
  /** A sub-item's quantity for one unit of its parent (in the tree both are the item's share). */
  const perUnitOf = (node: DprBreakdownNode): { value: string; per: string } | null => {
    const parent = node.parentId ? tree.nodes.get(node.parentId) : null;
    if (!parent || !(parent.qty > 0)) return null;
    return { value: formatQtyAt(node.qty / parent.qty, PER_UNIT_DECIMALS), per: parent.unit || "unit" };
  };
  /** What the item's projections come to on a row: all of them on the item, its share on a sub-item. */
  const projectedOf = (node: DprBreakdownNode): number => {
    const root = tree.nodes.get(node.boqItemId);
    const onItem = uses.get(node.boqItemId)?.projectedQty ?? 0;
    if (!root || node.depth === 0) return onItem;
    return root.qty > 0 ? (onItem * node.qty) / root.qty : 0;
  };

  const handleDelete = async () => {
    const node = deleting;
    const item = node ? itemById.get(node.id) : null;
    if (!node || !item) return;
    setIsDeleting(true);
    try {
      const done = await onDeleteItem({ item, subItems: tree.descendantIds(node.id).length, use: subtreeUseOf(node.id) });
      if (done) setDeleting(null);
    } finally {
      setIsDeleting(false);
    }
  };

  const actionsFor = (node: DprBreakdownNode) => {
    const isItem = node.depth === 0;
    const item = tree.nodes.get(node.boqItemId);
    const itemSl = item?.slNo || "the item";
    const openLabel = isItem
      ? `${canBreakDown ? (node.isLeaf ? "Add sub-items to" : "Edit the sub-items of") : "The sub-items of"} ${itemSl}`
      : `${canBreakDown ? "Edit" : "See"} it among ${itemSl}'s sub-items`;
    const removal = dprSiteItemRemoval(subtreeUseOf(node.id));
    return (
      <>
        <Button
          type="button"
          size="icon"
          variant="outline"
          className={cn(ICON_BUTTON, "text-violet-700")}
          aria-label={openLabel}
          title={openLabel}
          onClick={(event) => {
            event.stopPropagation();
            onOpenItem(node.boqItemId);
          }}
        >
          <ListTree className="h-3.5 w-3.5" />
        </Button>
        {canBreakDown && isItem ? (
          <>
            <Button
              type="button"
              size="icon"
              variant="outline"
              className={ICON_BUTTON}
              aria-label={`Edit ${itemSl}`}
              title={`Edit ${itemSl}`}
              onClick={(event) => {
                event.stopPropagation();
                onEditItem(node.id);
              }}
            >
              <Pencil className="h-3.5 w-3.5" />
            </Button>
            {/* A disabled button takes no pointer events, so its reason sits on a wrapper. */}
            <span className="inline-flex" title={removal.allowed ? `Delete ${itemSl}` : removal.reason}>
              <Button
                type="button"
                size="icon"
                variant="outline"
                className={cn(ICON_BUTTON, "text-destructive hover:bg-destructive/10 hover:text-destructive")}
                aria-label={`Delete ${itemSl}`}
                disabled={!removal.allowed}
                onClick={(event) => {
                  event.stopPropagation();
                  setDeleting(node);
                }}
              >
                <Trash2 className="h-3.5 w-3.5" />
              </Button>
            </span>
          </>
        ) : null}
      </>
    );
  };

  /** The item column: the fold arrow, the level marker, the name, and how many lie below. */
  const nameCell = (node: DprBreakdownNode, indent: number) => {
    const folded = !expanded.has(node.id) && !search.trim();
    const below = tree.descendantIds(node.id).length;
    const link = node.depth === 0 ? itemById.get(node.id)?.boqLink : null;
    return (
      <span className="flex min-w-0 items-center gap-1.5" style={{ paddingLeft: indent }}>
        {!node.isLeaf ? (
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              toggle(node.id);
            }}
            aria-expanded={!folded}
            aria-label={`${folded ? "Show" : "Hide"} what is under ${node.slNo || "it"}`}
            className="-ml-1 shrink-0 rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {folded ? <ChevronRight className="h-4 w-4" aria-hidden="true" /> : <ChevronDown className="h-4 w-4" aria-hidden="true" />}
          </button>
        ) : node.depth > 0 ? (
          <CornerDownRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
        ) : (
          <span className="w-4 shrink-0" aria-hidden="true" />
        )}
        <span className={cn("min-w-0 truncate", node.depth === 0 ? "font-bold" : !node.isLeaf ? "font-semibold" : "")} title={pathOf(node)}>
          {node.description}
        </span>
        {!node.isLeaf ? (
          <span className="shrink-0 whitespace-nowrap rounded-full bg-indigo-50 px-1.5 py-px text-[10.5px] font-bold text-indigo-700">
            {plural(below, "sub-item")}
          </span>
        ) : null}
        {/* Counted done only when all its sub-items are (the least done), not by share. */}
        {tree.allNeeded.has(node.id) ? <SiteCountByChip countBy="all" /> : tree.addsUp.has(node.id) ? <SiteCountByChip countBy="parts" /> : null}
        {link ? (
          // Its optional BOQ link, for reference: the line's SL No, the rest on hover.
          <span
            data-boq-link
            className="inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap rounded-full border border-indigo-200 bg-card px-1.5 py-px text-[10.5px] font-bold text-indigo-700"
            title={`Linked to ${dprSiteBoqLinkLabel(link)} · ${link.description}${link.unit ? ` (${link.unit})` : ""}`}
          >
            <Link2 className="h-3 w-3" aria-hidden="true" />
            {dprSiteBoqLinkLabel(link)}
          </span>
        ) : null}
      </span>
    );
  };

  /** The quantity column: an item's whole quantity; a sub-item's per unit of its parent. */
  const qtyCell = (node: DprBreakdownNode) => {
    if (node.depth === 0) {
      const own = itemById.get(node.id)?.qty ?? 0;
      return own > 0 ? `${qty(own, node.unit)} ${node.unit}` : `— ${node.unit}`;
    }
    if (isPart(node)) {
      // A part: how many of its parent's units it is, out of the parent's whole.
      const parent = node.parentId ? tree.nodes.get(node.parentId) : null;
      return parent ? `${qty(node.qty, node.unit)} of ${qty(parent.qty, parent.unit)} ${parent.unit}` : "—";
    }
    const perUnit = perUnitOf(node);
    if (!perUnit) return "—";
    // "1 per Rmt" in the parent's unit; "0.45 Cum per Rmt" in another, as the sub-items page has it.
    return node.unit === perUnit.per ? `${perUnit.value} per ${perUnit.per}` : `${perUnit.value} ${node.unit} per ${perUnit.per}`;
  };

  return (
    <div className="min-w-0 space-y-4">
      {/* The scope shown (the page draws the header). */}
      <div className="flex flex-wrap items-center gap-2">
        <DprScopePills value={scope} options={SCOPE_OPTIONS} onChange={onScope} labelOf={(option) => (option === "All" ? "All scopes" : option)} />
      </div>

      {!loading ? (
        <section className="grid grid-cols-3 gap-px overflow-hidden rounded-2xl border border-border/60 bg-border/60 shadow-sm">
          <DprKpiCard label="Items" value={String(roots.length)} detail={scope === "All" ? "In every scope" : `In ${scope}`} />
          <DprKpiCard
            label="Sub-items"
            value={String(subCount)}
            valueClassName="text-indigo-700 dark:text-indigo-300"
            detail={subCount > 0 ? `Under ${plural(roots.filter((node) => !node.isLeaf).length, "item")}` : "None yet"}
          />
          {projectionsOn ? (
            <DprKpiCard
              label="Planned"
              value={`${planned} / ${roots.length}`}
              valueClassName="text-emerald-700 dark:text-emerald-300"
              detail="Items with a projection"
            />
          ) : (
            <DprKpiCard
              label="Worked"
              value={`${worked} / ${roots.length}`}
              valueClassName="text-emerald-700 dark:text-emerald-300"
              detail="Items with work submitted"
            />
          )}
        </section>
      ) : null}

      <DprWorkCard
        title="The site's items"
        info={
          <InfoTip label="About the site's items">
            The site&apos;s own items, kept apart from the BOQ — each can be linked to a BOQ line if you wish, for
            reference only (the chip beside its name).{projectionsOn ? " Projections go on the items." : ""} Each item can hold sub-items,
            and any sub-item its own, as deep as the work needs — open them with the sub-items button on the item&apos;s
            row. A sub-item&apos;s quantity is for one unit of its parent. The site enters its daily work on the lowest
            level; everything above follows it by each sub-item&apos;s share — or, where it is marked All needed, only
            as far as every sub-item under it has gone (the least done). An item with projections or work on it or under it
            cannot be deleted. Columns can be hidden in Daily Progress › Settings › Columns.
          </InfoTip>
        }
        subtitle={loading ? "Loading…" : `${plural(roots.length, "item")} · ${plural(subCount, "sub-item")}`}
        toolbar={
          <>
            {inScope.length > 0 ? (
              <DprRowFilter value={search} onChange={setSearch} ariaLabel="Filter the items" placeholder="Filter SL No, item…" />
            ) : null}
            {groups.length > 0 && !search.trim() ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 rounded-lg px-2.5 text-xs font-semibold"
                onClick={() => setExpanded(anyExpanded ? new Set() : new Set(groups.map((node) => node.id)))}
              >
                {anyExpanded ? <ChevronsDownUp className="mr-1 h-3.5 w-3.5" /> : <ChevronsUpDown className="mr-1 h-3.5 w-3.5" />}
                {anyExpanded ? "Collapse all" : "Expand all"}
              </Button>
            ) : null}
            {canBreakDown ? (
              <>
                <Button type="button" variant="outline" size="sm" className="h-8 rounded-lg px-3 text-xs font-semibold" onClick={onPasteItems}>
                  <ClipboardPaste className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                  Paste from Excel
                </Button>
                <Button
                  type="button"
                  size="sm"
                  className="h-8 rounded-lg bg-indigo-600 px-3 text-xs font-semibold text-white hover:bg-indigo-700"
                  onClick={onAddItems}
                >
                  <Plus className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                  Add items
                </Button>
              </>
            ) : null}
          </>
        }
      >
        {loading ? (
          <div className="space-y-2 p-4">
            {Array.from({ length: 4 }).map((_, index) => (
              <div key={index} className="h-12 animate-pulse rounded bg-muted/50" />
            ))}
          </div>
        ) : inScope.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-4 py-10 text-center">
            <ListPlus className="h-8 w-8 text-indigo-500" aria-hidden="true" />
            <p className="text-sm font-semibold">No items yet</p>
            <p className="max-w-md text-xs text-muted-foreground">
              Add the site&apos;s main items — several at once, with their sub-items, or a list pasted from Excel.
            </p>
            {canBreakDown ? (
              <div className="mt-1 flex flex-wrap justify-center gap-2">
                <Button size="sm" onClick={onAddItems}>
                  <Plus className="mr-1.5 h-4 w-4" aria-hidden="true" /> Add items
                </Button>
                <Button size="sm" variant="outline" onClick={onPasteItems}>
                  <ClipboardPaste className="mr-1.5 h-4 w-4" aria-hidden="true" /> Paste from Excel
                </Button>
              </div>
            ) : null}
          </div>
        ) : shown.length === 0 ? (
          <div className="flex flex-col items-center gap-3 px-4 py-10 text-center text-sm text-muted-foreground">
            <span>Nothing matches.</span>
            <Button size="sm" variant="outline" onClick={() => setSearch("")}>
              Clear the filter
            </Button>
          </div>
        ) : (
          <>
            {/* Phones: a row per item and sub-item, indented by level, its figures and actions under it. */}
            <ul className="divide-y divide-border/60 sm:hidden" aria-label="The site's items">
              {shown.map((node) => (
                <li
                  key={node.id}
                  className={cn("py-2.5 pr-3", node.depth === 0 && "bg-muted/20")}
                  style={{ paddingLeft: 12 + Math.min(node.depth, 6) * 12 }}
                >
                  <div className="flex min-w-0 items-start gap-2">
                    <DprSlNoPill slNo={node.slNo} seed={node.boqItemId} className="mt-px shrink-0" />
                    <div className="min-w-0 flex-1 text-[13px]">{nameCell(node, 0)}</div>
                    {scope === "All" && node.depth === 0 ? <StatusBadge status={node.scope} tone={dprScopeTone(node.scope)} /> : null}
                  </div>
                  <div className="mt-1.5 flex items-center gap-2">
                    {(() => {
                      // The figures the table shows (Settings › Columns), the projections' only where there are some.
                      const middle =
                        node.depth === 0
                          ? projectionsOn && shownColumn("projected")
                            ? { label: "Projected", value: qty(projectedOf(node), node.unit) }
                            : null
                          : shownColumn("share")
                            ? { label: "Share", value: shareText(node) }
                            : null;
                      const figures = [
                        shownColumn("quantity") ? { label: node.depth === 0 ? "Quantity" : "Per unit", value: qtyCell(node) } : null,
                        middle,
                        shownColumn("doneToDate") ? { label: "Done", value: qty(doneRolled.get(node.id) ?? 0, node.unit) } : null,
                      ].filter((figure): figure is { label: string; value: string } => figure !== null);
                      return figures.length > 0 ? (
                        <dl
                          className={cn(
                            "grid min-w-0 flex-1 gap-x-2 rounded-lg bg-muted/40 px-2.5 py-1.5 text-[11px]",
                            figures.length === 3 ? "grid-cols-3" : figures.length === 2 ? "grid-cols-2" : "grid-cols-1",
                          )}
                        >
                          {figures.map((figure) => (
                            <div key={figure.label} className="min-w-0">
                              <dt className="truncate text-muted-foreground">{figure.label}</dt>
                              <dd className="truncate font-semibold tabular-nums" title={figure.value}>
                                {figure.value}
                              </dd>
                            </div>
                          ))}
                        </dl>
                      ) : (
                        <span className="min-w-0 flex-1" />
                      );
                    })()}
                    <div className="flex shrink-0 items-center gap-1">{actionsFor(node)}</div>
                  </div>
                </li>
              ))}
            </ul>

            {/* From sm up: one line per item and sub-item, all of it inside the table. */}
            <div className="hidden min-w-0 sm:block">
              {(() => {
                const columns = ITEMS_COLUMNS.filter(
                  (column) => shownColumn(column) && (column !== "scope" || scope === "All") && (projectionsOn || column !== "projected"),
                );
                const actionsWidth = canBreakDown ? 124 : 56;
                const widthOf = (column: ItemsColumn): number | null =>
                  column === "slNo" ? slNoWidth : column === "item" ? null : column === "actions" ? actionsWidth : ITEMS_WIDTH[column];
                // At least 300px for the item's name beside the columns shown; a narrower screen scrolls the table.
                const minWidth = 300 + columns.reduce((sum, column) => sum + (widthOf(column) ?? 0), 0);
                const headOf: Record<ItemsColumn, ReactNode> = {
                  slNo: <TableHead className="truncate">SL No</TableHead>,
                  item: <TableHead className="truncate">Item / sub-item</TableHead>,
                  scope: <TableHead className="truncate">Scope</TableHead>,
                  unit: <TableHead className="truncate">Unit</TableHead>,
                  quantity: (
                    <TableHead className="truncate text-right" title="An item's whole quantity; a sub-item's for one unit of its parent">
                      Quantity
                    </TableHead>
                  ),
                  share: (
                    <TableHead className="truncate text-right" title="Its share of the item or sub-item above it">
                      Share
                    </TableHead>
                  ),
                  projected: (
                    <TableHead className="truncate text-right" title="Everything the item's projections plan — on a sub-item, its share of it">
                      Projected
                    </TableHead>
                  ),
                  doneToDate: (
                    <TableHead className="truncate text-right" title="Submitted site entries, rolled up from the lowest level">
                      Done to date
                    </TableHead>
                  ),
                  actions: (
                    <TableHead>
                      <span className="sr-only">Actions</span>
                    </TableHead>
                  ),
                };
                return (
                  <Table stickyHeader containerClassName="max-h-[70vh]" className="table-fixed" style={{ minWidth }}>
                    <colgroup>
                      {columns.map((column) => {
                        const width = widthOf(column);
                        return width === null ? <col key={column} /> : <col key={column} style={{ width }} />;
                      })}
                    </colgroup>
                    <TableHeader>
                      <TableRow>
                        {columns.map((column) => (
                          <Fragment key={column}>{headOf[column]}</Fragment>
                        ))}
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {shown.map((node) => {
                        const projected = projectedOf(node);
                        const own = node.depth === 0 ? (itemById.get(node.id)?.qty ?? 0) : 0;
                        const projections = uses.get(node.id)?.projections ?? 0;
                        const cells: Record<ItemsColumn, ReactNode> = {
                          slNo: (
                            <TableCell className="py-1.5">
                              {node.depth === 0 ? (
                                <DprSlNoPill slNo={node.slNo} seed={node.id} />
                              ) : (
                                <span className="block truncate text-xs font-semibold tabular-nums text-muted-foreground" title={node.slNo}>
                                  {node.slNo}
                                </span>
                              )}
                            </TableCell>
                          ),
                          item: <TableCell className="text-sm">{nameCell(node, indentFor(node.depth))}</TableCell>,
                          scope: (
                            <TableCell className="py-1.5">
                              {node.depth === 0 ? <StatusBadge status={node.scope} tone={dprScopeTone(node.scope)} /> : null}
                            </TableCell>
                          ),
                          unit: (
                            <TableCell className="truncate text-sm" title={node.unit}>
                              {node.unit}
                            </TableCell>
                          ),
                          quantity: (
                            <TableCell className="truncate text-right text-sm tabular-nums" title={qtyCell(node)}>
                              {node.depth === 0 ? (
                                own > 0 ? qty(own, node.unit) : <span className="text-muted-foreground">—</span>
                              ) : (
                                <span className="text-muted-foreground">{qtyCell(node)}</span>
                              )}
                            </TableCell>
                          ),
                          share: (
                            <TableCell
                              className="truncate text-right text-sm tabular-nums text-muted-foreground"
                              title={
                                node.depth === 0
                                  ? undefined
                                  : underAllNeeded(node)
                                    ? "The one above is done only when all its sub-items are: no share applies"
                                    : node.weightPct
                                      ? "Typed"
                                      : "Worked out: no share typed"
                              }
                            >
                              {node.depth === 0 ? (
                                ""
                              ) : underAllNeeded(node) ? (
                                <span className="text-xs font-semibold text-violet-700">All needed</span>
                              ) : node.weightPct ? (
                                <b className="text-foreground">{shareText(node)}</b>
                              ) : (
                                `≈ ${shareText(node)}`
                              )}
                            </TableCell>
                          ),
                          projected: (
                            <TableCell
                              className={cn(
                                "truncate text-right text-sm tabular-nums",
                                node.depth === 0 && own > 0 && projected > own + 1e-9 && "font-bold text-amber-700 dark:text-amber-300",
                                node.depth > 0 && "text-muted-foreground",
                              )}
                              title={projections > 0 ? plural(projections, "projection") : undefined}
                            >
                              {projected > 0 ? qty(projected, node.unit) : <span className="text-muted-foreground">—</span>}
                            </TableCell>
                          ),
                          doneToDate: (
                            <TableCell className="truncate text-right text-sm font-semibold tabular-nums">
                              {qty(doneRolled.get(node.id) ?? 0, node.unit)}
                            </TableCell>
                          ),
                          actions: (
                            <TableCell className="py-1.5">
                              <div className="flex items-center justify-end gap-1">{actionsFor(node)}</div>
                            </TableCell>
                          ),
                        };
                        return (
                          <TableRow
                            key={node.id}
                            className={cn(node.depth === 0 && "border-t-2 border-border/60 bg-muted/20", !node.isLeaf && "cursor-pointer")}
                            onClick={!node.isLeaf ? () => toggle(node.id) : undefined}
                          >
                            {columns.map((column) => (
                              <Fragment key={column}>{cells[column]}</Fragment>
                            ))}
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                );
              })()}
            </div>
          </>
        )}
      </DprWorkCard>

      <ConfirmDialog
        open={Boolean(deleting)}
        onOpenChange={(open) => (!open ? setDeleting(null) : undefined)}
        destructive
        loading={isDeleting}
        title="Delete this item?"
        description={
          deleting
            ? `${dprSiteItemLabel(deleting)}${
                tree.descendantIds(deleting.id).length > 0 ? `, with its ${plural(tree.descendantIds(deleting.id).length, "sub-item")}` : ""
              }. This cannot be undone.`
            : undefined
        }
        confirmLabel="Delete"
        onConfirm={handleDelete}
      />
    </div>
  );
}
