"use client";

/**
 * One of the site's items as a card: its fields in a row — SL No, item, unit, whole quantity,
 * remarks — and its sub-items under them, in the rows of the sub-items page (`SiteSubItemRows`).
 *
 * Shared by the Add items page (a card per new item, several at once — `site-items-add.tsx`) and the
 * Edit item page (one card — `site-item-edit.tsx`; the user, 2026-11-28: "make edit also a page like
 * add"), so the two read and work the same. Change the card here once.
 *
 * With sub-items, the card carries the item's switch for how they make it done (`SiteCountByToggle`;
 * the user, 2026-12-02: "keep a button for this in item"): by share, or only when all of them are done.
 *
 * Props only: the page keeps what is typed and decides what can be saved.
 */

import type { ReactNode } from "react";
import { ListTree, Lock, Plus, Trash2 } from "lucide-react";
import { dprCanonicalUnit } from "@/lib/project-management-dpr-plan";
import type { DprSiteCountBy, DprSiteTree } from "@/lib/project-management-dpr-site";
import { DPR_SITE_ITEM_LIMITS } from "@/lib/project-management-dpr-site-items";
import { DprMessages } from "@/components/project-management/dpr/dpr-shell";
import { SiteCountByToggle, SiteSubItemRows, readNodeQty, type NodeDraft } from "@/components/project-management/dpr/site-sub-item-rows";
import { InfoTip } from "@/components/shared/info-tip";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

const FIELD_LABEL = "mb-1 block text-[11px] font-semibold uppercase tracking-wide text-muted-foreground";

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

/** An item's fields as typed (text, so a half-typed "1." stays as it is). */
export interface SiteItemCardValues {
  slNo: string;
  description: string;
  unit: string;
  qty: string;
  remarks: string;
}

/** The id of one of a card's boxes, to focus it: `field` is "slno", "description", "unit", "qty" or "remarks". */
export const siteItemFieldId = (idBase: string, field: "slno" | "description" | "unit" | "qty" | "remarks"): string =>
  `${idBase}-${field}`;

export interface SiteItemCardProps {
  /** Unique on the page: the card's own id (to scroll to it), and its boxes' (`siteItemFieldId`). */
  idBase: string;
  /** "Item 2": how its boxes are named to a screen reader. */
  label: string;
  values: SiteItemCardValues;
  /** What a blank SL No takes (Add: the next free number). Without one the SL No is typed. */
  slNoPlaceholder?: string;
  /** Why the unit cannot change, when it cannot (projections or work stand on the item). */
  unitLocked?: string | null;
  /** A `<datalist>` of the units to offer (`dprUnitOptions`: Settings' list, then those in use), rendered once by the page. */
  unitsListId: string;
  /** The same units, so one typed in another case takes the list's spelling ("nos" → "Nos"). */
  unitOptions?: readonly string[];
  tree: DprSiteTree;
  draftById: ReadonlyMap<string, NodeDraft>;
  /** How the item's top sub-items make it done; the tree is built with it. */
  countBy: DprSiteCountBy;
  onCountBy: (next: DprSiteCountBy) => void;
  /** Sub-items the site recorded against: no delete, no split, no unit change. */
  recorded?: ReadonlySet<string>;
  decimalsFor: (unit: string) => number;
  errors: readonly string[];
  warnings: readonly string[];
  /** Save was tried: the errors show (and the card is marked). */
  showErrors: boolean;
  /** Nothing typed yet: no messages. */
  blank?: boolean;
  onEdit: (patch: Partial<SiteItemCardValues>) => void;
  /** Takes the card off the page (Add). Without it there is no remove button. */
  onRemove?: () => void;
  onAddNode: (parentId: string | null) => void;
  onRemoveNode: (id: string) => void;
  onEditNode: (id: string, patch: Partial<NodeDraft>) => void;
  /** Under the fields: the optional BOQ link (`SiteBoqLinkField`). */
  linkRow?: ReactNode;
  /** Shown between the fields and the sub-items (Add: "already added?"). */
  notice?: ReactNode;
  /** How sub-items are named to a screen reader, before "Sub-item 1.2"; `${label}, ` by default. */
  subItemLabelPrefix?: string;
}

export function SiteItemCard({
  idBase,
  label,
  values,
  slNoPlaceholder,
  unitLocked,
  unitsListId,
  unitOptions,
  tree,
  draftById,
  countBy,
  onCountBy,
  recorded,
  decimalsFor,
  errors,
  warnings,
  showErrors,
  blank = false,
  onEdit,
  onRemove,
  onAddNode,
  onRemoveNode,
  onEditNode,
  linkRow,
  notice,
  subItemLabelPrefix,
}: SiteItemCardProps) {
  const unit = values.unit.trim();
  const failing = showErrors && errors.length > 0;
  const idFor = (field: Parameters<typeof siteItemFieldId>[1]) => siteItemFieldId(idBase, field);
  const lower = label.toLowerCase();
  return (
    <div id={idBase} className={cn("min-w-0 rounded-2xl border bg-card shadow-sm", failing ? "border-rose-300" : "border-border/60")}>
      <div className="flex min-w-0 flex-wrap items-end gap-x-3 gap-y-2 px-4 pt-3 pb-3 xl:flex-nowrap">
        <div className="w-20 shrink-0">
          <label htmlFor={idFor("slno")} className={FIELD_LABEL}>
            SL No
          </label>
          <Input
            id={idFor("slno")}
            aria-label={slNoPlaceholder ? `${label}: SL No (blank: ${slNoPlaceholder})` : `${label}: SL No`}
            value={values.slNo}
            placeholder={slNoPlaceholder}
            maxLength={DPR_SITE_ITEM_LIMITS.slNo}
            className="h-9 tabular-nums"
            onChange={(event) => onEdit({ slNo: event.target.value })}
          />
        </div>
        <div className="min-w-0 flex-1 basis-[calc(100%-6.5rem)] sm:basis-[16rem]">
          <label htmlFor={idFor("description")} className={FIELD_LABEL}>
            Item
          </label>
          <Input
            id={idFor("description")}
            aria-label={`${label}: description`}
            value={values.description}
            maxLength={DPR_SITE_ITEM_LIMITS.description}
            placeholder="e.g. Approach road with GSB and WMM"
            className="h-9"
            onChange={(event) => onEdit({ description: event.target.value })}
          />
        </div>
        <div className="w-28 shrink-0">
          <label htmlFor={idFor("unit")} className={cn(FIELD_LABEL, "flex items-center gap-1")}>
            Unit
            {unitLocked ? <Lock className="h-3 w-3" aria-hidden="true" /> : null}
          </label>
          {/* A disabled box takes no pointer events, so its reason sits on a wrapper. */}
          <span className="block" title={unitLocked ?? undefined}>
            <Input
              id={idFor("unit")}
              aria-label={`${label}: unit`}
              value={values.unit}
              list={unitsListId}
              maxLength={DPR_SITE_ITEM_LIMITS.unit}
              placeholder="Rmt, Cum…"
              className="h-9"
              disabled={Boolean(unitLocked)}
              onChange={(event) => onEdit({ unit: event.target.value })}
              // "nos" takes the list's "Nos" on leaving the box.
              onBlur={() => {
                if (!unitOptions) return;
                const canonical = dprCanonicalUnit(values.unit.trim(), unitOptions);
                if (canonical !== values.unit) onEdit({ unit: canonical });
              }}
            />
          </span>
        </div>
        <div className="w-28 shrink-0">
          <label htmlFor={idFor("qty")} className={FIELD_LABEL}>
            Quantity
          </label>
          <Input
            id={idFor("qty")}
            aria-label={`${label}: whole quantity (optional)`}
            inputMode="decimal"
            value={values.qty}
            placeholder="Optional"
            className="h-9 text-right tabular-nums"
            onChange={(event) => onEdit({ qty: event.target.value })}
          />
        </div>
        <div className="min-w-0 flex-1 basis-[calc(100%-3rem)] sm:basis-[12rem] xl:max-w-[16rem]">
          <label htmlFor={idFor("remarks")} className={FIELD_LABEL}>
            Remarks
          </label>
          <Input
            id={idFor("remarks")}
            aria-label={`${label}: remarks`}
            value={values.remarks}
            maxLength={DPR_SITE_ITEM_LIMITS.remarks}
            placeholder="Optional"
            className="h-9"
            onChange={(event) => onEdit({ remarks: event.target.value })}
          />
        </div>
        {onRemove ? (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-9 w-9 shrink-0 text-rose-600 hover:text-rose-700"
            aria-label={`Remove ${lower}`}
            title={`Remove ${lower} from the page`}
            onClick={onRemove}
          >
            <Trash2 className="h-4 w-4" aria-hidden="true" />
          </Button>
        ) : null}
      </div>

      {linkRow}
      {notice}

      {/* Its sub-items, in the rows of the sub-items page. */}
      <div className="border-t border-border/60">
        <div className="flex min-w-0 flex-wrap items-center gap-2 px-4 py-2">
          <ListTree className="h-4 w-4 shrink-0 text-violet-600" aria-hidden="true" />
          <span className="text-sm font-semibold">Sub-items</span>
          <span className="min-w-0 truncate text-xs text-muted-foreground">
            {tree.ordered.length === 0
              ? "None — the site records against the item"
              : countBy === "parts"
                ? `${plural(tree.ordered.length, "sub-item")} · parts of the item's ${readNodeQty(values.qty) > 0 ? `${readNodeQty(values.qty)} ` : ""}${unit || "units"}`
                : `${plural(tree.ordered.length, "sub-item")} · per 1 ${unit || "unit"} of the item`}
          </span>
          {tree.ordered.length > 0 ? (
            // How the item counts as done from its top sub-items; each sub-item with sub-items has its own.
            <span className="flex shrink-0 items-center gap-1">
              <span className="text-xs font-semibold text-muted-foreground">Item done</span>
              <SiteCountByToggle value={countBy} onChange={onCountBy} label={label} />
              <InfoTip label="How an item counts as done">
                By share: each sub-item adds its share of the item — if 1 unit of A needs 1 of X and 1 of Y, X done 5 and Y
                done 7 of 7 make 6 of A. All needed: a unit of A is done only when every sub-item has done its part for it,
                so the least done counts — X done 5 and Y done 7 (or X 7 and Y 5) make 5 of A. Shares do not apply then. A
                sub-item with sub-items of its own has the same switch on its row. Parts add up: each sub-item is some of the item&apos;s units and their done adds up — a 2 Nos item with PTR-1 1 Nos and PTR-2 1 Nos is done when both are. A part&apos;s quantity is how many of its parent&apos;s units it is (not per unit), the parts must add up to the parent, and shares do not apply.
              </InfoTip>
            </span>
          ) : null}
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="ml-auto h-8 rounded-lg px-2.5 text-xs font-semibold"
            aria-label={`${label}: add a sub-item`}
            onClick={() => onAddNode(null)}
          >
            <Plus className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
            Add sub-item
          </Button>
        </div>
        {tree.ordered.length > 0 ? (
          <div className="min-w-0 border-t border-border/60">
            <SiteSubItemRows
              tree={tree}
              draftById={draftById}
              itemUnit={unit}
              itemQty={readNodeQty(values.qty)}
              canEdit
              recorded={recorded}
              decimalsFor={decimalsFor}
              unitsListId={unitsListId}
              unitOptions={unitOptions}
              onAdd={onAddNode}
              onRemove={onRemoveNode}
              onEdit={onEditNode}
              labelPrefix={subItemLabelPrefix ?? `${label}, `}
            />
          </div>
        ) : null}
      </div>

      {(failing || warnings.length > 0) && !blank ? (
        <div className="border-t border-border/60 px-4 py-3">
          <DprMessages
            errors={failing ? [...errors] : []}
            warnings={[...warnings]}
            errorTitle={`Fix these in ${lower}`}
            warningTitle="Worth checking — these do not stop a save"
          />
        </div>
      ) : null}
    </div>
  );
}
