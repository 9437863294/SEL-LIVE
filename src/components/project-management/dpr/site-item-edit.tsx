"use client";

/**
 * Site progress › Items › Edit item — a page of its own, laid out as the Add items page (the user,
 * 2026-11-28: "make edit also a page like add"): the item's card — SL No, item, unit, whole quantity,
 * remarks — with its sub-items under it, in the same rows (`SiteItemCard`), and its scope above.
 *
 *  - **One save** writes the item and its sub-items together (`saveItem` with `nodes`); a new SL No
 *    or description is carried onto its projections.
 *  - **Locks** as everywhere else: once projections or work stand on the item or under it, its scope
 *    and unit stay (`checkDprSiteItem`); a sub-item the site recorded against cannot be deleted, split
 *    or given another unit (`checkDprSitePlan` with what is stored).
 *  - **Same name?** A name another item or sub-item in the scope already has is flagged, not refused.
 *  - **BOQ link** (optional, for reference — the user, 2026-11-28): link, change or remove the BOQ
 *    line the item is linked to (`SiteBoqLinkField`); linking fills only what is still blank.
 *
 * It edits a copy: leaving with changes asks first; Undo changes starts again from what is stored.
 * Saved, it goes back to the items. Props only — no Firebase, auth or router — so a probe can render
 * it with fabricated data. The page (`dpr/site/targets/edit/page.tsx`) does the write.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { nanoid } from "nanoid";
import { ArrowLeft, CheckCircle2, CircleDashed, Loader2, Lock, PencilLine, Save, Target } from "lucide-react";
import { DPR_SCOPES, type DprScope } from "@/lib/project-management-dpr";
import { dprUnitOptions, type DprSettings } from "@/lib/project-management-dpr-plan";
import {
  buildDprSiteTree,
  checkDprSitePlan,
  dprMonthRange,
  dprSiteQtyDecimals,
  indexDprSiteProgress,
  readDprSiteCountBy,
  type DprSiteCountBy,
  type DprSiteNode,
} from "@/lib/project-management-dpr-site";
import {
  checkDprSiteItem,
  dprSiteBoqLinkOf,
  dprSiteBoqLinkWarnings,
  dprSiteItemLabel,
  dprSiteItemUses,
  dprSiteSubtreeUse,
  dprSiteUnitWarnings,
  findDprSiteMatches,
  type DprSiteBoqLink,
  type DprSiteItem,
  type DprSiteItemDraft,
  type DprSiteItemUse,
} from "@/lib/project-management-dpr-site-items";
import type { DprSiteRegister } from "@/components/project-management/dpr/use-dpr-site-register";
import type { DprSiteDataState } from "@/components/project-management/dpr/use-dpr-site-data";
import { DPR_SITE_PATHS } from "@/components/project-management/dpr/site-shared";
import { dprHref, dprScopeTone } from "@/components/project-management/dpr/dpr-shell";
import { DprGradientChip, DprReportCard, DprReportZero } from "@/components/project-management/dpr/reports-parts";
import { DprScopePills } from "@/components/project-management/dpr/sheet-parts";
import { SiteItemCard, type SiteItemCardValues } from "@/components/project-management/dpr/site-item-card";
import { SiteBoqLinkField, fillFromBoqLine, type SiteBoqLine } from "@/components/project-management/dpr/site-boq-link";
import {
  addNodeDraft,
  draftToNode,
  nodeDraftsFingerprint,
  nodeToDraft,
  removeNodeDrafts,
  savedSiteNodes,
  siteNodeInputId,
  type NodeDraft,
} from "@/components/project-management/dpr/site-sub-item-rows";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { InfoTip } from "@/components/shared/info-tip";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

const CARD_ID = "site-edit-item";
const UNITS_LIST_ID = "site-edit-item-units";
const EDIT_COLOURS = ["#a78bfa", "#7c3aed"] as const;

/** Where an item is edited: `?project=&item=` (and the scope the items list was showing, to go back to it). */
export const dprSiteItemEditHref = (mappingId: string, { itemId, scope }: { itemId: string; scope?: DprScope }): string =>
  dprHref(`${DPR_SITE_PATHS.targets}/edit`, mappingId, { item: itemId, ...(scope ? { scope } : {}) });

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

/** A typed quantity: blank is 0; anything else as a number, NaN when it is not one. */
const readQty = (text: string): number => {
  const cleaned = text.replace(/,/g, "").trim();
  return cleaned === "" ? 0 : Number(cleaned);
};
const normalName = (value: string): string => value.toLowerCase().replace(/\s+/g, " ").trim();

const valuesOf = (item: DprSiteItem): SiteItemCardValues => ({
  slNo: item.slNo,
  description: item.description,
  unit: item.unit,
  qty: item.qty > 0 ? String(item.qty) : "",
  remarks: item.remarks ?? "",
});
/** What a save would store of the item: spaces and "1,000" against "1000" are no change. */
const itemFingerprint = (scope: DprScope, values: SiteItemCardValues, link: DprSiteBoqLink | null): string =>
  JSON.stringify([
    scope,
    link?.boqItemId ?? null,
    values.slNo.trim(),
    values.description.trim(),
    values.unit.trim(),
    readQty(values.qty),
    values.remarks.trim(),
  ]);

/** "2 projections and work entered" — what keeps an item's scope and unit as they are. */
const inUseText = (use: DprSiteItemUse): string =>
  [use.projections > 0 ? plural(use.projections, "projection") : "", use.recordedDays > 0 ? "work entered" : ""]
    .filter(Boolean)
    .join(" and ");

export interface DprSiteItemEditRequest {
  draft: DprSiteItemDraft;
  existing: DprSiteItem;
  /** Its whole breakdown as checked here; left out when the sub-items did not change. */
  nodes?: readonly DprSiteNode[];
  /** With `nodes`: how the top sub-items make the item done. */
  countBy?: DprSiteCountBy;
}

export interface DprSiteItemEditProps {
  /** The site's register (`useDprSiteRegister`): every item and sub-item (for names and units), the month's target, unit precision. */
  data: Pick<DprSiteRegister, "plan" | "settings" | "decimalsFor" | "isLoading" | "siteTree">;
  /** Site progress's own records, as `useDprSiteData` gives them. */
  site: Pick<DprSiteDataState, "items" | "breakdowns" | "targets" | "entries" | "isLoading" | "loadError">;
  /** The project's BOQ lines (`useDprData().boqLines`), to link the item to one — optional. */
  boqLines: readonly SiteBoqLine[];
  boqLoading?: boolean;
  /** The site item edited (`dprSiteItems`). */
  itemId: string;
  /** "2026-11": the month whose target the sub-item checks measure against. */
  month: string;
  /** Site progress › Break Down: may change items. */
  canBreakDown: boolean;
  /** Resolves true once saved; the page then goes back to the items. */
  onSave: (request: DprSiteItemEditRequest) => Promise<boolean>;
  /** Back to the items. Unsaved changes are confirmed here before it is called. */
  onBack: () => void;
}

export function DprSiteItemEdit({
  data,
  site,
  boqLines,
  boqLoading = false,
  itemId,
  month,
  canBreakDown,
  onSave,
  onBack,
}: DprSiteItemEditProps) {
  const { plan, settings, siteTree } = data;
  // Site figures: 2 decimals in every unit (`dprSiteQtyDecimals`).
  const decimalsFor = dprSiteQtyDecimals;
  const item = useMemo(() => site.items.find((candidate) => candidate.id === itemId) ?? null, [site.items, itemId]);
  const storedBreakdown = useMemo(() => site.breakdowns.find((breakdown) => breakdown.itemId === itemId) ?? null, [site.breakdowns, itemId]);
  const storedNodes = useMemo(() => storedBreakdown?.nodes ?? [], [storedBreakdown]);
  const storedCountBy = readDprSiteCountBy(storedBreakdown?.countBy);
  /** Every id the site entered work against, in any status, on any day: those stay as they are. */
  const recorded = useMemo(() => {
    const ids = new Set<string>();
    for (const entry of site.entries) for (const line of entry.lines ?? []) if (line?.boqItemId) ids.add(line.boqItemId);
    return ids;
  }, [site.entries]);
  const progress = useMemo(() => indexDprSiteProgress(site.entries), [site.entries]);
  const uses = useMemo(() => dprSiteItemUses({ targets: site.targets, entries: site.entries }), [site.targets, site.entries]);
  const target = useMemo(
    () => (item ? Math.round(plan.qtyInRange(item.id, dprMonthRange(month)) * 1e6) / 1e6 : 0),
    [item, plan, month],
  );

  if (data.isLoading || site.isLoading) {
    return (
      <div className="min-w-0 space-y-4" aria-busy="true">
        <BackButton onBack={onBack} />
        <Skeleton className="h-14 w-full rounded-2xl" />
        <Skeleton className="h-56 w-full rounded-2xl" />
      </div>
    );
  }

  if (site.loadError || !item || !canBreakDown) {
    const reason = site.loadError
      ? { icon: CircleDashed, title: "The site's items could not be loaded", text: "Go back and try again." }
      : !item
        ? {
            icon: Target,
            title: "This item is not in the site's list",
            text: "It may have been deleted, or the link is out of date. Go back to the items and pick one.",
          }
        : { icon: Lock, title: "Editing items needs the Break Down action on Site progress", text: "Ask for it, or go back to the items." };
    return (
      <div className="min-w-0 space-y-4">
        <BackButton onBack={onBack} />
        <DprReportCard icon={PencilLine} colours={EDIT_COLOURS} title="Edit item">
          <DprReportZero
            icon={reason.icon}
            colours={EDIT_COLOURS}
            glow={["rgba(139, 92, 246, 0.35)", "rgba(16, 185, 129, 0.3)"]}
            title={reason.title}
            text={reason.text}
          />
          <div className="-mt-6 flex justify-center pb-6">
            <Button type="button" variant="outline" size="sm" onClick={onBack}>
              <ArrowLeft className="mr-1.5 h-4 w-4" aria-hidden="true" />
              Back to items
            </Button>
          </div>
        </DprReportCard>
      </div>
    );
  }

  return (
    <EditForm
      // A fresh copy per item: Undo and Cancel start from what is stored.
      key={item.id}
      item={item}
      items={site.items}
      storedNodes={storedNodes}
      storedCountBy={storedCountBy}
      siteTree={siteTree}
      use={dprSiteSubtreeUse(siteTree, item.id, uses)}
      recorded={recorded}
      directEver={progress.line(item.id)}
      target={target}
      month={month}
      settings={settings}
      decimalsFor={decimalsFor}
      boqLines={boqLines}
      boqLoading={boqLoading}
      onSave={onSave}
      onBack={onBack}
    />
  );
}

function BackButton({ onBack }: { onBack: () => void }) {
  return (
    <div className="flex min-w-0 items-center">
      <Button type="button" variant="ghost" size="sm" className="-ml-2 h-8 rounded-[10px] px-2.5 font-bold" onClick={onBack}>
        <ArrowLeft className="mr-1.5 h-4 w-4" aria-hidden="true" />
        All items
      </Button>
    </div>
  );
}

function EditForm({
  item,
  items,
  storedNodes,
  storedCountBy,
  siteTree,
  use,
  recorded,
  directEver,
  target,
  month,
  settings,
  decimalsFor,
  boqLines,
  boqLoading,
  onSave,
  onBack,
}: {
  item: DprSiteItem;
  items: readonly DprSiteItem[];
  /** Its sub-items as stored, per unit of each parent. */
  storedNodes: readonly DprSiteNode[];
  /** How its top sub-items make it done, as stored. */
  storedCountBy: DprSiteCountBy;
  siteTree: DprSiteRegister["siteTree"];
  /** What stands on the item and under it. */
  use: DprSiteItemUse;
  /** Ids the site entered work against, in any status. */
  recorded: ReadonlySet<string>;
  /** Work counted on the item itself, in any month. */
  directEver: number;
  /** The item's target for the month, from the site's projections; 0 when none is set. */
  target: number;
  month: string;
  settings: Pick<DprSettings, "wholeNumberUnits" | "units">;
  decimalsFor: (unit: string) => number;
  boqLines: readonly SiteBoqLine[];
  boqLoading: boolean;
  onSave: (request: DprSiteItemEditRequest) => Promise<boolean>;
  onBack: () => void;
}) {
  const [scope, setScope] = useState<DprScope>(item.scope);
  const [values, setValues] = useState<SiteItemCardValues>(() => valuesOf(item));
  const [boqLink, setBoqLink] = useState<DprSiteBoqLink | null>(item.boqLink ?? null);
  const [drafts, setDrafts] = useState<NodeDraft[]>(() => storedNodes.map(nodeToDraft));
  const [countBy, setCountBy] = useState<DprSiteCountBy>(storedCountBy);
  const [baseline] = useState(() => ({
    item: itemFingerprint(item.scope, valuesOf(item), item.boqLink ?? null),
    nodes: nodeDraftsFingerprint(storedNodes.map(nodeToDraft)),
  }));
  const [attempted, setAttempted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);
  /** A sub-item just added: its description box takes the focus once it is on screen. */
  const focusId = useRef<string | null>(null);

  const locked = use.projections > 0 || use.recordedDays > 0;
  const unit = values.unit.trim();
  /** The units offered: Settings' list (Daily Progress › Settings › Lists), then any other already in use. */
  const units = useMemo(() => dprUnitOptions(settings, siteTree.ordered.map((node) => node.unit)), [settings, siteTree]);

  const nodes = useMemo(() => drafts.map(draftToNode), [drafts]);
  const tree = useMemo(() => buildDprSiteTree(nodes, unit, countBy), [nodes, unit, countBy]);
  const draftById = useMemo(() => new Map(drafts.map((draft) => [draft.id, draft])), [drafts]);
  const draft: DprSiteItemDraft = useMemo(
    () => ({
      scope,
      slNo: values.slNo,
      description: values.description,
      unit: values.unit,
      qty: readQty(values.qty),
      remarks: values.remarks,
      boqLink,
    }),
    [scope, values, boqLink],
  );
  const boqLineIds = useMemo(() => (boqLines.length > 0 ? new Set(boqLines.map((line) => line.id)) : null), [boqLines]);

  const itemCheck = useMemo(() => checkDprSiteItem({ draft, editing: item, items, settings, use }), [draft, item, items, settings, use]);
  const planCheck = useMemo(
    () =>
      checkDprSitePlan({
        nodes,
        target,
        item: { boqSlNo: draft.slNo.trim() || item.slNo, erpSlNo: "", unit },
        month,
        settings,
        recorded,
        stored: storedNodes,
        itemDone: directEver,
        countBy,
        storedCountBy,
        itemQty: draft.qty,
      }),
    [nodes, target, draft.slNo, item.slNo, unit, month, settings, recorded, storedNodes, directEver, countBy, storedCountBy, draft.qty],
  );
  /** Another item or sub-item in the scope by the name now typed (only once the name or scope changes). */
  const sameName = useMemo(() => {
    if (scope === item.scope && normalName(values.description) === normalName(item.description)) return [];
    return findDprSiteMatches(siteTree, { text: values.description, scope }).exact.filter((node) => node.boqItemId !== item.id);
  }, [scope, values.description, item, siteTree]);

  const errors = [...itemCheck.errors, ...planCheck.errors];
  const warnings = [
    ...itemCheck.warnings,
    ...planCheck.warnings,
    ...dprSiteBoqLinkWarnings({ link: boqLink, unit: values.unit, items, itemId: item.id, boqLineIds }),
    ...dprSiteUnitWarnings([values.unit, ...drafts.map((node) => node.unit)], settings),
    ...(sameName.length > 0
      ? [`${scope} already has ${sameName.length === 1 ? "one" : "some"} by this name: ${sameName.map((node) => dprSiteItemLabel(node)).join(", ")}.`]
      : []),
  ];

  const itemChanged = itemFingerprint(scope, values, boqLink) !== baseline.item;
  const nodesChanged = nodeDraftsFingerprint(drafts) !== baseline.nodes || countBy !== storedCountBy;
  const dirty = itemChanged || nodesChanged;
  const failing = attempted && errors.length > 0;

  useEffect(() => {
    const id = focusId.current;
    if (!id) return;
    focusId.current = null;
    document.getElementById(siteNodeInputId(id))?.focus();
  }, [drafts]);

  // A reload or a closed tab with changes gets the browser's own "leave this page?".
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const addNode = (parentId: string | null) => {
    const id = nanoid();
    focusId.current = id;
    setDrafts((previous) => addNodeDraft(previous, parentId, id));
  };
  const removeNode = (id: string) => setDrafts((previous) => removeNodeDrafts(previous, tree, id));
  const editNode = (id: string, patch: Partial<NodeDraft>) =>
    setDrafts((previous) => previous.map((node) => (node.id === id ? { ...node, ...patch } : node)));

  const undoChanges = () => {
    setScope(item.scope);
    setValues(valuesOf(item));
    setBoqLink(item.boqLink ?? null);
    setDrafts(storedNodes.map(nodeToDraft));
    setCountBy(storedCountBy);
    setAttempted(false);
  };

  const requestBack = () => {
    if (saving) return;
    if (dirty) setConfirmLeave(true);
    else onBack();
  };

  const save = async () => {
    if (saving || !dirty) return;
    setAttempted(true);
    if (errors.length > 0) {
      document.getElementById(CARD_ID)?.scrollIntoView({ block: "center", behavior: "smooth" });
      return;
    }
    setSaving(true);
    try {
      // The sub-items go too when they changed, or when the scope they are filed under did.
      const withNodes = nodesChanged || (scope !== item.scope && storedNodes.length > 0);
      const saved = await onSave({ draft, existing: item, ...(withNodes ? { nodes: savedSiteNodes(tree, draftById), countBy } : {}) });
      // Saved: back to the items, where the change now shows (nothing is left to confirm).
      if (saved) onBack();
    } finally {
      setSaving(false);
    }
  };

  const changedText = itemChanged && nodesChanged ? "the item and its sub-items" : itemChanged ? "the item" : "its sub-items";
  const bar = !dirty
    ? {
        tone: "border-slate-200 bg-slate-50 text-slate-700",
        icon: PencilLine,
        colours: ["#cbd5e1", "#64748b"] as const,
        text: `No changes yet · ${plural(tree.ordered.length, "sub-item")}.`,
      }
    : failing
      ? {
          tone: "border-rose-200 bg-rose-50 text-rose-900",
          icon: PencilLine,
          colours: ["#fb7185", "#e11d48"] as const,
          text: "Fix what is marked before saving.",
        }
      : {
          tone: "border-amber-200 bg-amber-50 text-amber-900",
          icon: errors.length === 0 ? CheckCircle2 : PencilLine,
          colours: ["#fbbf24", "#d97706"] as const,
          text: `Unsaved changes to ${changedText}.`,
        };

  return (
    <div className="min-w-0 space-y-4">
      <BackButton onBack={requestBack} />

      {/* Its scope — fixed once projections or work stand on it. */}
      <section className="flex min-w-0 flex-wrap items-center gap-3 rounded-2xl border border-border/60 bg-card px-4 py-3 shadow-sm">
        {/* The tip sits by the label, so on a phone it does not take a line of its own under the scopes. */}
        <span className="flex items-center gap-1.5">
          <span className="text-xs font-semibold text-muted-foreground">Scope</span>
          <InfoTip label="About editing an item">
            Change the item and its sub-items here; Save keeps both together. A sub-item&apos;s quantity is for ONE unit of
            the item or sub-item above it, and + on a row adds one under it, as deep as the work needs. Once projections or
            work stand on the item, its scope and unit stay as they are; a sub-item the site recorded against (marked with a
            lock) cannot be deleted, split or given another unit. The item can be linked to a BOQ line, if you wish — for
            reference only. A new SL No or name reaches its projections and the site&apos;s entries straight away. Nothing is saved until Save.
          </InfoTip>
        </span>
        {locked ? (
          <span className="flex min-w-0 flex-wrap items-center gap-2">
            <StatusBadge status={scope} tone={dprScopeTone(scope)} />
            <span className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
              <Lock className="h-3 w-3 shrink-0" aria-hidden="true" />
              Stays: it has {inUseText(use)}
            </span>
          </span>
        ) : (
          <DprScopePills value={scope} options={DPR_SCOPES} onChange={setScope} />
        )}
      </section>

      <SiteItemCard
        idBase={CARD_ID}
        label="Item"
        values={values}
        unitLocked={locked ? `It has ${inUseText(use)} in ${item.unit || "its unit"}, so its unit stays.` : null}
        unitsListId={UNITS_LIST_ID}
        unitOptions={units}
        tree={tree}
        draftById={draftById}
        countBy={countBy}
        onCountBy={setCountBy}
        recorded={recorded}
        decimalsFor={decimalsFor}
        errors={errors}
        warnings={warnings}
        showErrors={attempted}
        onEdit={(patch) => setValues((previous) => ({ ...previous, ...patch }))}
        linkRow={
          <SiteBoqLinkField
            link={boqLink}
            scope={scope}
            boqLines={boqLines}
            boqLoading={boqLoading}
            label="Item"
            onChange={(line) => {
              setBoqLink(line ? dprSiteBoqLinkOf(line) : null);
              // What is still blank comes from the line; a locked unit is never touched.
              if (line) setValues((previous) => ({ ...previous, ...fillFromBoqLine(previous, line, { unitLocked: locked }) }));
            }}
          />
        }
        onAddNode={addNode}
        onRemoveNode={removeNode}
        onEditNode={editNode}
        subItemLabelPrefix=""
      />
      <datalist id={UNITS_LIST_ID}>
        {units.map((option) => (
          <option key={option} value={option} />
        ))}
      </datalist>

      {/* What the page holds now, and its actions, kept in reach at the foot of the screen. */}
      <div data-floating-nav="hide" className="sticky bottom-3 z-10 rounded-2xl bg-card shadow-lg">
        <div className={cn("flex flex-wrap items-center gap-3 rounded-2xl border px-3 py-3 font-bold sm:px-4", bar.tone)}>
          <DprGradientChip icon={bar.icon} colours={bar.colours} className="h-[34px] w-[34px] rounded-[11px]" iconClassName="h-4 w-4" />
          <span className="min-w-0 flex-1 basis-[12rem] text-sm">{bar.text}</span>
          <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
            {dirty ? (
              <Button type="button" variant="outline" className="rounded-[11px] font-extrabold" disabled={saving} onClick={undoChanges}>
                Undo changes
              </Button>
            ) : null}
            <Button type="button" variant="outline" className="rounded-[11px] font-extrabold" disabled={saving} onClick={requestBack}>
              {dirty ? "Cancel" : "Back to items"}
            </Button>
            <Button
              type="button"
              className="keep-light rounded-[11px] font-extrabold text-white shadow-md hover:brightness-105"
              style={{ backgroundImage: "linear-gradient(135deg, #a78bfa, #7c3aed)" }}
              disabled={saving || !dirty}
              title={!dirty ? "Nothing has changed" : undefined}
              onClick={() => void save()}
            >
              {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> : <Save className="mr-2 h-4 w-4" aria-hidden="true" />}
              {saving ? "Saving…" : "Save changes"}
            </Button>
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={confirmLeave}
        onOpenChange={setConfirmLeave}
        title="Leave without saving?"
        description={`The changes to ${changedText} are not saved. Leaving now keeps ${item.slNo || "the item"} as it was.`}
        confirmLabel="Discard changes"
        destructive
        onConfirm={() => {
          setConfirmLeave(false);
          onBack();
        }}
      />
    </div>
  );
}
