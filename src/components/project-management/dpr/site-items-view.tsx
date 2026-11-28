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
 *    i can add multiple items and also able to add subitems over there"); changed here, in a dialog.
 *    The site's projections go on them.
 *  - **Sub-items** are each item's own, to any depth, added on the item's page ("Sub-items" on its
 *    row — `site-breakdown-editor.tsx`), each per ONE unit of its parent. They show here under their
 *    item, read-only: their quantity per unit of the parent, their share, what the item's projections
 *    come to on them, and the site's work done to date — every parent rolled up from its children.
 *
 * Props only — the page does the writes — so a probe can render it with fabricated data.
 */

import { useMemo, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  ClipboardPaste,
  CornerDownRight,
  ListPlus,
  ListTree,
  Pencil,
  Plus,
  Trash2,
} from "lucide-react";
import { DPR_SCOPES, type DprScope } from "@/lib/project-management-dpr";
import type { DprBreakdownNode } from "@/lib/project-management-dpr-breakdown";
import { indexDprSiteProgress } from "@/lib/project-management-dpr-site";
import {
  DPR_SITE_ITEM_LIMITS,
  checkDprSiteItem,
  dprSiteItemLabel,
  dprSiteItemRemoval,
  dprSiteItemUses,
  dprSiteSubtreeUse,
  rollUpDprSiteFigures,
  type DprSiteItem,
  type DprSiteItemDraft,
  type DprSiteItemUse,
} from "@/lib/project-management-dpr-site-items";
import type { DprSiteRegister } from "@/components/project-management/dpr/use-dpr-site-register";
import type { DprSiteDataState } from "@/components/project-management/dpr/use-dpr-site-data";
import type { DprSiteItemDeleteRequest } from "@/components/project-management/dpr/use-dpr-site-actions";
import { DprMessages, dprScopeTone, formatQtyAt } from "@/components/project-management/dpr/dpr-shell";
import { DprSlNoPill, dprSlNoColumnWidth } from "@/components/project-management/dpr/reports-parts";
import {
  DPR_SHEET_DIALOG,
  DprKpiCard,
  DprRowFilter,
  DprScopePills,
  DprSheetHandle,
  DprWorkCard,
} from "@/components/project-management/dpr/sheet-parts";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { InfoTip } from "@/components/shared/info-tip";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

const SCOPE_OPTIONS: ReadonlyArray<DprScope | "All"> = ["All", ...DPR_SCOPES];
const ICON_BUTTON = "h-8 w-8 rounded-[10px]";
/** A quantity per unit can be a fraction of anything (0.1 lamp post per metre): six places. */
const PER_UNIT_DECIMALS = 6;
/** Indentation per level; past twelve levels the rows stop moving right (the SL No still says where). */
const indentFor = (depth: number): number => Math.min(depth, 12) * 14;

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

/** A typed quantity: blank is 0; anything else as a number, NaN when it is not one. */
const readQty = (text: string): number => {
  const cleaned = text.replace(/,/g, "").trim();
  return cleaned === "" ? 0 : Number(cleaned);
};
const pathOf = (node: DprBreakdownNode): string =>
  [...node.ancestors.map((ancestor) => `${ancestor.slNo} ${ancestor.description}`.trim()), dprSiteItemLabel(node)].join(" › ");

export interface DprSiteItemsViewProps {
  /** The site register (`useDprSiteRegister`): the items' tree and unit precision. */
  register: Pick<DprSiteRegister, "settings" | "decimalsFor" | "isLoading" | "siteTree">;
  site: Pick<DprSiteDataState, "items" | "targets" | "entries" | "isLoading">;
  scope: DprScope | "All";
  onScope: (next: DprScope | "All") => void;
  /** Site progress › Break Down: may add, change and delete items (and their sub-items, on their page). */
  canBreakDown: boolean;
  /** An item changed; resolves true once saved (the page reloads the site's records). */
  onSaveItem: (draft: DprSiteItemDraft, existing: DprSiteItem) => Promise<boolean>;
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
  onSaveItem,
  onAddItems,
  onPasteItems,
  onDeleteItem,
  onOpenItem,
}: DprSiteItemsViewProps) {
  const tree = register.siteTree;
  const [search, setSearch] = useState("");
  /** The item being changed, in the dialog. */
  const [editing, setEditing] = useState<DprSiteItem | null>(null);
  const [deleting, setDeleting] = useState<DprBreakdownNode | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  /** Items and sub-items folded down to their own row. */
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set());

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
        if (`${node.slNo} ${node.description} ${node.unit}`.toLowerCase().includes(query)) {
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
      if (node.parentId && (hidden.has(node.parentId) || collapsed.has(node.parentId))) hidden.add(node.id);
    }
    return inScope.filter((node) => !hidden.has(node.id));
  }, [inScope, search, collapsed, tree]);

  const toggle = (id: string) =>
    setCollapsed((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const anyCollapsed = groups.some((node) => collapsed.has(node.id));

  const planned = roots.filter((node) => (uses.get(node.id)?.projections ?? 0) > 0).length;
  const subCount = inScope.length - roots.length;
  const loading = register.isLoading || site.isLoading;
  const slNoWidth = dprSlNoColumnWidth(shown.map((node) => node.slNo));

  const qty = (value: number, unit: string) => formatQtyAt(value, register.decimalsFor(unit));
  const shareText = (node: DprBreakdownNode): string => `${Math.round(node.weight * 10000) / 100}%`;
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
                const found = itemById.get(node.id);
                if (found) setEditing(found);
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
    const folded = collapsed.has(node.id) && !search.trim();
    const below = tree.descendantIds(node.id).length;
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
      </span>
    );
  };

  /** The quantity column: an item's whole quantity; a sub-item's per unit of its parent. */
  const qtyCell = (node: DprBreakdownNode) => {
    if (node.depth === 0) {
      const own = itemById.get(node.id)?.qty ?? 0;
      return own > 0 ? `${qty(own, node.unit)} ${node.unit}` : `— ${node.unit}`;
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
        <section className="grid grid-cols-3 gap-2 sm:gap-3">
          <DprKpiCard label="Items" value={String(roots.length)} detail={scope === "All" ? "In every scope" : `In ${scope}`} />
          <DprKpiCard
            label="Sub-items"
            value={String(subCount)}
            valueClassName="text-indigo-700 dark:text-indigo-300"
            detail={subCount > 0 ? `Under ${plural(roots.filter((node) => !node.isLeaf).length, "item")}` : "None yet"}
          />
          <DprKpiCard
            label="Planned"
            value={`${planned} / ${roots.length}`}
            valueClassName="text-emerald-700 dark:text-emerald-300"
            detail="Items with a projection"
          />
        </section>
      ) : null}

      <DprWorkCard
        title="The site's items"
        info={
          <InfoTip label="About the site's items">
            The site&apos;s own items, kept apart from the BOQ. Projections go on the items. Each item can hold sub-items,
            and any sub-item its own, as deep as the work needs — open them with the sub-items button on the item&apos;s
            row. A sub-item&apos;s quantity is for one unit of its parent. The site enters its daily work on the lowest
            level; everything above follows it by each sub-item&apos;s share. An item with projections or work on it or
            under it cannot be deleted.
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
                onClick={() => setCollapsed(anyCollapsed ? new Set() : new Set(groups.map((node) => node.id)))}
              >
                {anyCollapsed ? <ChevronsUpDown className="mr-1 h-3.5 w-3.5" /> : <ChevronsDownUp className="mr-1 h-3.5 w-3.5" />}
                {anyCollapsed ? "Expand all" : "Collapse all"}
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
                    <dl className="grid min-w-0 flex-1 grid-cols-3 gap-x-2 rounded-lg bg-muted/40 px-2.5 py-1.5 text-[11px]">
                      <div className="min-w-0">
                        <dt className="truncate text-muted-foreground">{node.depth === 0 ? "Quantity" : "Per unit"}</dt>
                        <dd className="truncate font-semibold tabular-nums" title={qtyCell(node)}>
                          {qtyCell(node)}
                        </dd>
                      </div>
                      <div className="min-w-0">
                        <dt className="truncate text-muted-foreground">{node.depth === 0 ? "Projected" : "Share"}</dt>
                        <dd className="truncate font-semibold tabular-nums">
                          {node.depth === 0 ? qty(projectedOf(node), node.unit) : shareText(node)}
                        </dd>
                      </div>
                      <div className="min-w-0">
                        <dt className="truncate text-muted-foreground">Done</dt>
                        <dd className="truncate font-semibold tabular-nums">{qty(doneRolled.get(node.id) ?? 0, node.unit)}</dd>
                      </div>
                    </dl>
                    <div className="flex shrink-0 items-center gap-1">{actionsFor(node)}</div>
                  </div>
                </li>
              ))}
            </ul>

            {/* From sm up: one line per item and sub-item, all of it inside the table. */}
            <div className="hidden min-w-0 sm:block">
              <Table stickyHeader containerClassName="max-h-[70vh]" className="min-w-[1100px] table-fixed">
                <colgroup>
                  <col style={{ width: slNoWidth }} />
                  <col />
                  {scope === "All" ? <col className="w-[96px]" /> : null}
                  <col className="w-[84px]" />
                  <col className="w-[150px]" />
                  <col className="w-[84px]" />
                  <col className="w-[110px]" />
                  <col className="w-[124px]" />
                  <col className={canBreakDown ? "w-[124px]" : "w-[56px]"} />
                </colgroup>
                <TableHeader>
                  <TableRow>
                    <TableHead className="truncate">SL No</TableHead>
                    <TableHead className="truncate">Item / sub-item</TableHead>
                    {scope === "All" ? <TableHead className="truncate">Scope</TableHead> : null}
                    <TableHead className="truncate">Unit</TableHead>
                    <TableHead className="truncate text-right" title="An item's whole quantity; a sub-item's for one unit of its parent">
                      Quantity
                    </TableHead>
                    <TableHead className="truncate text-right" title="Its share of the item or sub-item above it">
                      Share
                    </TableHead>
                    <TableHead className="truncate text-right" title="Everything the item's projections plan — on a sub-item, its share of it">
                      Projected
                    </TableHead>
                    <TableHead className="truncate text-right" title="Submitted site entries, rolled up from the lowest level">
                      Done to date
                    </TableHead>
                    <TableHead>
                      <span className="sr-only">Actions</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {shown.map((node) => {
                    const projected = projectedOf(node);
                    const own = node.depth === 0 ? (itemById.get(node.id)?.qty ?? 0) : 0;
                    const projections = uses.get(node.id)?.projections ?? 0;
                    return (
                      <TableRow
                        key={node.id}
                        className={cn(node.depth === 0 && "border-t-2 border-border/60 bg-muted/20", !node.isLeaf && "cursor-pointer")}
                        onClick={!node.isLeaf ? () => toggle(node.id) : undefined}
                      >
                        <TableCell className="py-1.5">
                          {node.depth === 0 ? (
                            <DprSlNoPill slNo={node.slNo} seed={node.id} />
                          ) : (
                            <span className="block truncate text-xs font-semibold tabular-nums text-muted-foreground" title={node.slNo}>
                              {node.slNo}
                            </span>
                          )}
                        </TableCell>
                        <TableCell className="text-sm">{nameCell(node, indentFor(node.depth))}</TableCell>
                        {scope === "All" ? (
                          <TableCell className="py-1.5">
                            {node.depth === 0 ? <StatusBadge status={node.scope} tone={dprScopeTone(node.scope)} /> : null}
                          </TableCell>
                        ) : null}
                        <TableCell className="truncate text-sm" title={node.unit}>
                          {node.unit}
                        </TableCell>
                        <TableCell className="truncate text-right text-sm tabular-nums" title={qtyCell(node)}>
                          {node.depth === 0 ? (
                            own > 0 ? qty(own, node.unit) : <span className="text-muted-foreground">—</span>
                          ) : (
                            <span className="text-muted-foreground">{qtyCell(node)}</span>
                          )}
                        </TableCell>
                        <TableCell
                          className="truncate text-right text-sm tabular-nums text-muted-foreground"
                          title={node.depth > 0 ? (node.weightPct ? "Typed" : "Worked out: no share typed") : undefined}
                        >
                          {node.depth === 0 ? "" : node.weightPct ? <b className="text-foreground">{shareText(node)}</b> : `≈ ${shareText(node)}`}
                        </TableCell>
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
                        <TableCell className="truncate text-right text-sm font-semibold tabular-nums">
                          {qty(doneRolled.get(node.id) ?? 0, node.unit)}
                        </TableCell>
                        <TableCell className="py-1.5">
                          <div className="flex items-center justify-end gap-1">{actionsFor(node)}</div>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          </>
        )}
      </DprWorkCard>

      <ItemDialog
        editing={editing}
        onClose={() => setEditing(null)}
        items={site.items}
        tree={tree}
        settings={register.settings}
        uses={uses}
        onSaveItem={onSaveItem}
      />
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

/* ── Changing an item ───────────────────────────────────────────────────────────────────────── */

interface ItemDialogProps {
  /** The item changed; null: closed. */
  editing: DprSiteItem | null;
  onClose: () => void;
  items: readonly DprSiteItem[];
  tree: DprSiteRegister["siteTree"];
  settings: DprSiteRegister["settings"];
  uses: ReadonlyMap<string, DprSiteItemUse>;
  onSaveItem: DprSiteItemsViewProps["onSaveItem"];
}

function ItemDialog(props: ItemDialogProps) {
  const { editing, onClose } = props;
  return (
    <Dialog open={editing !== null} onOpenChange={(next) => (!next ? onClose() : undefined)}>
      <DialogContent size="md" className={cn("gap-4", DPR_SHEET_DIALOG)}>
        <DprSheetHandle />
        {/* Keyed, so each opening starts afresh; Cancel drops what was typed. */}
        {editing ? <ItemForm key={editing.id} {...props} existing={editing} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function ItemForm({ existing, onClose, items, tree, settings, uses, onSaveItem }: ItemDialogProps & { existing: DprSiteItem }) {
  const [scope, setScope] = useState<DprScope>(existing.scope);
  const [slNo, setSlNo] = useState(existing.slNo);
  const [description, setDescription] = useState(existing.description);
  const [unit, setUnit] = useState(existing.unit);
  const [qtyText, setQtyText] = useState(existing.qty > 0 ? String(existing.qty) : "");
  const [remarks, setRemarks] = useState(existing.remarks ?? "");
  const [attempted, setAttempted] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  const units = useMemo(
    () => [...new Set(tree.ordered.map((candidate) => candidate.unit).filter(Boolean))].sort((a, b) => a.localeCompare(b)),
    [tree],
  );
  const ownUse = dprSiteSubtreeUse(tree, existing.id, uses);
  const draft: DprSiteItemDraft = { scope, slNo, description, unit, qty: readQty(qtyText), remarks };
  const check = checkDprSiteItem({ draft, editing: existing, items, settings, use: ownUse });
  const locked = ownUse.projections > 0 || ownUse.recordedDays > 0;

  const save = async () => {
    setAttempted(true);
    if (check.errors.length > 0) return;
    setIsSaving(true);
    try {
      if (await onSaveItem(draft, existing)) onClose();
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>Edit item {existing.slNo}</DialogTitle>
        <DialogDescription>Changes reach its projections and the site&apos;s entries straight away.</DialogDescription>
      </DialogHeader>
      <DialogBody className="space-y-3">
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Label htmlFor="site-item-scope">Scope</Label>
            <Select value={scope} onValueChange={(next) => setScope(next as DprScope)} disabled={locked}>
              <SelectTrigger id="site-item-scope" className="text-left">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {DPR_SCOPES.map((option) => (
                  <SelectItem key={option} value={option}>
                    {option}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="site-item-slno">SL No</Label>
            <Input id="site-item-slno" value={slNo} maxLength={DPR_SITE_ITEM_LIMITS.slNo} onChange={(event) => setSlNo(event.target.value)} />
          </div>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="site-item-description">Item</Label>
          <Textarea
            id="site-item-description"
            rows={2}
            value={description}
            maxLength={DPR_SITE_ITEM_LIMITS.description}
            onChange={(event) => setDescription(event.target.value)}
          />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Label htmlFor="site-item-unit">Unit</Label>
            <Input
              id="site-item-unit"
              value={unit}
              list="site-item-units"
              maxLength={DPR_SITE_ITEM_LIMITS.unit}
              placeholder="Rmt, Cum, Nos…"
              disabled={locked}
              onChange={(event) => setUnit(event.target.value)}
            />
            <datalist id="site-item-units">
              {units.map((option) => (
                <option key={option} value={option} />
              ))}
            </datalist>
          </div>
          <div className="space-y-1.5">
            <div className="flex h-5 items-center gap-1.5">
              <Label htmlFor="site-item-qty">Quantity</Label>
              <InfoTip label="About the quantity">
                The whole quantity of work in the item&apos;s unit, if known. Its sub-items are entered per unit of it, so they
                need none of their own.
              </InfoTip>
            </div>
            <Input
              id="site-item-qty"
              inputMode="decimal"
              value={qtyText}
              placeholder="Optional"
              className="text-right tabular-nums"
              onChange={(event) => setQtyText(event.target.value)}
            />
          </div>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="site-item-remarks">Remarks</Label>
          <Input
            id="site-item-remarks"
            value={remarks}
            maxLength={DPR_SITE_ITEM_LIMITS.remarks}
            placeholder="Optional"
            onChange={(event) => setRemarks(event.target.value)}
          />
        </div>
        {locked ? (
          <p className="text-xs text-muted-foreground">It has projections or work on it or under it, so its unit and scope stay as they are.</p>
        ) : null}
        {attempted && (check.errors.length > 0 || check.warnings.length > 0) ? (
          <DprMessages errors={check.errors} warnings={check.warnings} errorTitle="Fix these first" />
        ) : !attempted && check.warnings.length > 0 ? (
          <DprMessages errors={[]} warnings={check.warnings} />
        ) : null}
      </DialogBody>
      <DialogFooter className="grid grid-cols-2 gap-2 sm:flex sm:gap-0">
        <Button variant="outline" onClick={onClose} disabled={isSaving}>
          Cancel
        </Button>
        <Button onClick={() => void save()} disabled={isSaving}>
          Save
        </Button>
      </DialogFooter>
    </>
  );
}
