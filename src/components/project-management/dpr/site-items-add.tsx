"use client";

/**
 * Site progress › Items › Add items — a page of its own for adding several items at once, each with
 * its sub-items (the user, 2026-11-27, of the add dialog: "this should be in a new page where i can
 * add multiple items and also able to add subitems over there").
 *
 *  - **Rows.** One card per new item: SL No (blank takes the next free number in the scope), the
 *    item, its unit, its whole quantity if known, remarks. "Add another item" adds a row; a list
 *    pasted from Excel adds rows too. A blank row is left out when saving.
 *  - **Sub-items** under each item, in the rows the user drew for them (`SiteSubItemRows`): each per
 *    ONE unit of its parent, its unit and share, "+" for one under it, to any depth.
 *  - **Already added?** A name the scope already has asks first: open that item (its sub-items page)
 *    or add a new one anyway. Similar names are offered to open too.
 *  - **Save** checks every row as the single-item checks do — the SL No against the items there and
 *    the rows above it, the sub-items as on their own page — and writes them all in one batch.
 *
 * It edits a copy: leaving with rows typed asks first. Props only — no Firebase, auth or router — so
 * a probe can render it with fabricated data. The page (`dpr/site/targets/add/page.tsx`) does the write.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { nanoid } from "nanoid";
import { ArrowLeft, CheckCircle2, ClipboardPaste, ListTree, Loader2, Lock, PencilLine, Plus, Save, Trash2 } from "lucide-react";
import { DPR_SCOPES, type DprScope } from "@/lib/project-management-dpr";
import type { DprBreakdownNode } from "@/lib/project-management-dpr-breakdown";
import { buildDprSiteTree, checkDprSitePlan, type DprSiteTree } from "@/lib/project-management-dpr-site";
import {
  DPR_SITE_ITEM_LIMITS,
  checkDprSiteItem,
  dprSiteItemLabel,
  findDprSiteMatches,
  readDprSitePastedRows,
  type DprSiteItem,
  type DprSiteItemDraft,
} from "@/lib/project-management-dpr-site-items";
import type { DprSiteRegister } from "@/components/project-management/dpr/use-dpr-site-register";
import type { DprSiteDataState } from "@/components/project-management/dpr/use-dpr-site-data";
import type { DprSiteNewItem } from "@/components/project-management/dpr/use-dpr-site-actions";
import { DprMessages } from "@/components/project-management/dpr/dpr-shell";
import { DprGradientChip } from "@/components/project-management/dpr/reports-parts";
import { DPR_SHEET_DIALOG, DprScopePills, DprSheetHandle } from "@/components/project-management/dpr/sheet-parts";
import {
  SiteSubItemRows,
  addNodeDraft,
  draftToNode,
  removeNodeDrafts,
  savedSiteNodes,
  siteNodeInputId,
  type NodeDraft,
} from "@/components/project-management/dpr/site-sub-item-rows";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { InfoTip } from "@/components/shared/info-tip";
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
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

/** One save is one batch: an item and its sub-items are two writes, and a batch takes 500. */
const MAX_ITEMS_PER_SAVE = 200;
const NO_RECORDS: ReadonlySet<string> = new Set();
const FIELD_LABEL = "mb-1 block text-[11px] font-semibold uppercase tracking-wide text-muted-foreground";

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

/** A new item as typed. */
interface ItemRow {
  key: string;
  /** As typed; null takes the next free number in the scope. */
  slNo: string | null;
  description: string;
  unit: string;
  qty: string;
  remarks: string;
  nodes: NodeDraft[];
  /** "Add as new item" was chosen over an item of the same name already there. */
  confirmedNew: boolean;
}

const blankRow = (): ItemRow => ({
  key: nanoid(),
  slNo: null,
  description: "",
  unit: "",
  qty: "",
  remarks: "",
  nodes: [],
  confirmedNew: false,
});

const isBlank = (row: ItemRow): boolean =>
  row.slNo === null && !row.description.trim() && !row.unit.trim() && !row.qty.trim() && !row.remarks.trim() && row.nodes.length === 0;

/** A typed quantity: blank is 0; anything else as a number, NaN when it is not one. */
const readQty = (text: string): number => {
  const cleaned = text.replace(/,/g, "").trim();
  return cleaned === "" ? 0 : Number(cleaned);
};

const normalName = (value: string): string => value.toLowerCase().replace(/\s+/g, " ").trim();
const itemInputId = (key: string) => `site-new-item-description-${key}`;

/** A row read for the checks and the save. */
interface RowModel {
  row: ItemRow;
  blank: boolean;
  /** The SL No it saves with: typed, or the next free one. */
  slNo: string;
  draft: DprSiteItemDraft;
  tree: DprSiteTree;
  draftById: ReadonlyMap<string, NodeDraft>;
  exact: DprBreakdownNode[];
  similar: DprBreakdownNode[];
  errors: string[];
  warnings: string[];
}

export interface DprSiteItemsAddProps {
  /** The site's register (`useDprSiteRegister`): the items already there (for "already added?") and unit precision. */
  data: Pick<DprSiteRegister, "settings" | "decimalsFor" | "isLoading" | "siteTree">;
  site: Pick<DprSiteDataState, "items" | "isLoading" | "loadError">;
  /** The scope the new items go into as the page opens. */
  initialScope: DprScope;
  /** The paste dialog opens with the page (the list's "Paste from Excel"). */
  initialPaste?: boolean;
  /** "2026-11": the month the sub-item checks word themselves in. */
  month: string;
  /** Site progress › Break Down: may add items. */
  canBreakDown: boolean;
  /** Resolves true once saved; the page then goes back to the items. */
  onSave: (items: DprSiteNewItem[]) => Promise<boolean>;
  /** Back to the items. Typed rows are confirmed here before it is called. */
  onBack: () => void;
  /** Opens an item already added (its sub-items page). Typed rows are confirmed here first. */
  onOpenItem: (itemId: string) => void;
}

export function DprSiteItemsAdd({
  data,
  site,
  initialScope,
  initialPaste = false,
  month,
  canBreakDown,
  onSave,
  onBack,
  onOpenItem,
}: DprSiteItemsAddProps) {
  const { settings, decimalsFor, siteTree } = data;
  const [scope, setScope] = useState<DprScope>(initialScope);
  const [rows, setRows] = useState<ItemRow[]>(() => [blankRow()]);
  const [attempted, setAttempted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [pasteOpen, setPasteOpen] = useState(initialPaste);
  /** What leaving would do, held while the user confirms dropping the typed rows. */
  const [leaving, setLeaving] = useState<(() => void) | null>(null);
  /** A box to take the focus once it is on screen: a new row's item, or a new sub-item's description. */
  const focusId = useRef<string | null>(null);

  const units = useMemo(
    () => [...new Set(siteTree.ordered.map((node) => node.unit).filter(Boolean))].sort((a, b) => a.localeCompare(b)),
    [siteTree],
  );

  /** Every row read in turn: each SL No checked against the items there and the rows above it. */
  const models = useMemo<RowModel[]>(() => {
    const known: DprSiteItem[] = [...site.items];
    const nextWhole = () => {
      const whole = known
        .filter((item) => item.scope === scope && /^\d+$/.test(item.slNo.trim()))
        .map((item) => Number(item.slNo.trim()));
      return String(whole.length > 0 ? Math.max(...whole) + 1 : 1);
    };
    const namesAbove = new Map<string, number>();
    return rows.map((row, index) => {
      const blank = isBlank(row);
      const slNo = row.slNo ?? nextWhole();
      const draft: DprSiteItemDraft = {
        scope,
        slNo,
        description: row.description,
        unit: row.unit,
        qty: readQty(row.qty),
        remarks: row.remarks,
      };
      const nodes = row.nodes.map(draftToNode);
      const tree = buildDprSiteTree(nodes, row.unit.trim());
      const draftById = new Map(row.nodes.map((node) => [node.id, node]));
      const matches = row.description.trim() ? findDprSiteMatches(siteTree, { text: row.description, scope }) : { exact: [], similar: [] };
      const errors: string[] = [];
      const warnings: string[] = [];
      if (!blank) {
        const itemCheck = checkDprSiteItem({ draft, editing: null, items: known, settings });
        const plan = checkDprSitePlan({
          nodes,
          target: 0,
          item: { boqSlNo: slNo, erpSlNo: "", unit: row.unit.trim() },
          month,
          settings,
          recorded: NO_RECORDS,
        });
        errors.push(...itemCheck.errors, ...plan.errors);
        warnings.push(...itemCheck.warnings, ...plan.warnings);
        if (matches.exact.length > 0 && !row.confirmedNew) {
          errors.push("This name is already added: open it, or choose Add as new item.");
        }
        const name = normalName(row.description);
        const above = name ? namesAbove.get(name) : undefined;
        if (above !== undefined) warnings.push(`Item ${above} on this page has the same name.`);
        if (name && above === undefined) namesAbove.set(name, index + 1);
        known.push({ id: `new-${row.key}`, scope, slNo, description: row.description.trim(), unit: row.unit.trim(), qty: 0 });
      }
      return { row, blank, slNo, draft, tree, draftById, exact: matches.exact, similar: matches.similar, errors, warnings };
    });
  }, [rows, scope, site.items, siteTree, settings, month]);

  const filled = models.filter((model) => !model.blank);
  const withErrors = filled.filter((model) => model.errors.length > 0);
  const subItemCount = filled.reduce((total, model) => total + model.tree.ordered.length, 0);
  const tooMany = filled.length > MAX_ITEMS_PER_SAVE;
  const dirty = filled.length > 0;

  useEffect(() => {
    const id = focusId.current;
    if (!id) return;
    focusId.current = null;
    document.getElementById(id)?.focus();
  }, [rows]);

  // A reload or a closed tab with rows typed gets the browser's own "leave this page?".
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const editRow = (key: string, patch: Partial<ItemRow>) =>
    setRows((previous) => previous.map((row) => (row.key === key ? { ...row, ...patch } : row)));
  const editNodes = (key: string, change: (nodes: NodeDraft[]) => NodeDraft[]) =>
    setRows((previous) => previous.map((row) => (row.key === key ? { ...row, nodes: change(row.nodes) } : row)));
  const addRow = () => {
    const row = blankRow();
    focusId.current = itemInputId(row.key);
    setRows((previous) => [...previous, row]);
  };
  const removeRow = (key: string) =>
    setRows((previous) => {
      const next = previous.filter((row) => row.key !== key);
      return next.length > 0 ? next : [blankRow()];
    });
  const addNode = (key: string, parentId: string | null) => {
    const id = nanoid();
    focusId.current = siteNodeInputId(id);
    editNodes(key, (nodes) => addNodeDraft(nodes, parentId, id));
  };

  /** Leave now, or — with rows typed — once the user has confirmed dropping them. */
  const requestLeave = (action: () => void) => {
    if (saving) return;
    if (dirty) setLeaving(() => action);
    else action();
  };

  const save = async () => {
    if (!canBreakDown || saving || filled.length === 0) return;
    setAttempted(true);
    if (withErrors.length > 0 || tooMany) {
      const first = withErrors[0];
      if (first) document.getElementById(`site-new-item-${first.row.key}`)?.scrollIntoView({ block: "center", behavior: "smooth" });
      return;
    }
    setSaving(true);
    try {
      const saved = await onSave(filled.map((model) => ({ draft: model.draft, nodes: savedSiteNodes(model.tree, model.draftById) })));
      // Saved: back to the items, where the new ones now are (nothing is left to confirm).
      if (saved) onBack();
    } finally {
      setSaving(false);
    }
  };

  /** Pasted rows join the page — after the rows already typed, in place of blank ones. */
  const addPasted = (pasted: readonly DprSiteItemDraft[]) => {
    setRows((previous) => [
      ...previous.filter((row) => !isBlank(row)),
      ...pasted.map((draft) => ({
        ...blankRow(),
        slNo: draft.slNo.trim() || null,
        description: draft.description,
        unit: draft.unit,
        qty: Number.isFinite(draft.qty) && draft.qty > 0 ? String(draft.qty) : "",
      })),
    ]);
    // Pasted rows are whole items: what is wrong with them shows at once.
    setAttempted(true);
    setPasteOpen(false);
  };

  if (data.isLoading || site.isLoading) {
    return (
      <div className="min-w-0 space-y-4" aria-busy="true">
        <BackButton onBack={onBack} />
        <Skeleton className="h-14 w-full rounded-2xl" />
        <Skeleton className="h-56 w-full rounded-2xl" />
      </div>
    );
  }

  if (!canBreakDown || site.loadError) {
    return (
      <div className="min-w-0 space-y-4">
        <BackButton onBack={onBack} />
        <div className="flex flex-col items-center gap-3 rounded-2xl border border-border/60 bg-card px-4 py-10 text-center">
          <Lock className="h-8 w-8 text-muted-foreground" aria-hidden="true" />
          <p className="text-sm font-semibold">
            {site.loadError ? "The site's items could not be loaded" : "Adding items needs the Break Down action on Site progress"}
          </p>
          <Button type="button" variant="outline" size="sm" onClick={onBack}>
            <ArrowLeft className="mr-1.5 h-4 w-4" aria-hidden="true" />
            Back to items
          </Button>
        </div>
      </div>
    );
  }

  const bar = !dirty
    ? {
        tone: "border-slate-200 bg-slate-50 text-slate-700",
        icon: PencilLine,
        colours: ["#cbd5e1", "#64748b"] as const,
        text: "Type the items to add — as many as you need — and their sub-items.",
      }
    : attempted && (withErrors.length > 0 || tooMany)
      ? {
          tone: "border-rose-200 bg-rose-50 text-rose-900",
          icon: PencilLine,
          colours: ["#fb7185", "#e11d48"] as const,
          text: tooMany
            ? `Save at most ${MAX_ITEMS_PER_SAVE} items at a time.`
            : `${plural(withErrors.length, "item")} to fix before anything is saved.`,
        }
      : {
          tone: "border-emerald-200 bg-emerald-50 text-emerald-900",
          icon: CheckCircle2,
          colours: ["#34d399", "#059669"] as const,
          text: `${plural(filled.length, "item")}${subItemCount > 0 ? ` and ${plural(subItemCount, "sub-item")}` : ""} to add to ${scope}.`,
        };

  return (
    <div className="min-w-0 space-y-4">
      <BackButton onBack={() => requestLeave(onBack)} />

      {/* Where the new items go, and a list from Excel. */}
      <section className="flex min-w-0 flex-wrap items-center gap-3 rounded-2xl border border-border/60 bg-card px-4 py-3 shadow-sm">
        <span className="text-xs font-semibold text-muted-foreground">Add to</span>
        <DprScopePills value={scope} options={DPR_SCOPES} onChange={setScope} />
        <InfoTip label="About adding items">
          Every item on this page goes into the scope chosen here. An SL No left blank takes the next free number in it. Each
          item can have sub-items, and each sub-item its own, as deep as the work needs: their quantity is for ONE unit of
          the item or sub-item above (a 100 m road&apos;s layers are 1 m per metre). Blank rows are left out. Nothing is
          saved until Save.
        </InfoTip>
        <Button type="button" variant="outline" size="sm" className="ml-auto h-8 rounded-lg px-3 text-xs font-semibold" onClick={() => setPasteOpen(true)}>
          <ClipboardPaste className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
          Paste from Excel
        </Button>
      </section>

      <ol className="space-y-3" aria-label="Items to add">
        {models.map((model, index) => (
          <ItemCard
            key={model.row.key}
            model={model}
            index={index}
            scope={scope}
            units={units}
            showErrors={attempted}
            decimalsFor={decimalsFor}
            onEdit={(patch) => editRow(model.row.key, patch)}
            onRemove={() => removeRow(model.row.key)}
            onAddNode={(parentId) => addNode(model.row.key, parentId)}
            onRemoveNode={(id) => editNodes(model.row.key, (nodes) => removeNodeDrafts(nodes, model.tree, id))}
            onEditNode={(id, patch) => editNodes(model.row.key, (nodes) => nodes.map((node) => (node.id === id ? { ...node, ...patch } : node)))}
            onOpenItem={(itemId) => requestLeave(() => onOpenItem(itemId))}
          />
        ))}
      </ol>
      <Button type="button" variant="outline" className="h-11 w-full rounded-2xl border-dashed font-bold" onClick={addRow}>
        <Plus className="mr-2 h-4 w-4" aria-hidden="true" />
        Add another item
      </Button>

      {/* What the page holds, and its actions, kept in reach at the foot of the screen. */}
      <div data-floating-nav="hide" className="sticky bottom-3 z-10 rounded-2xl bg-card shadow-lg">
        <div className={cn("flex flex-wrap items-center gap-3 rounded-2xl border px-3 py-3 font-bold sm:px-4", bar.tone)}>
          <DprGradientChip icon={bar.icon} colours={bar.colours} className="h-[34px] w-[34px] rounded-[11px]" iconClassName="h-4 w-4" />
          <span className="min-w-0 flex-1 basis-[12rem] text-sm">{bar.text}</span>
          <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
            <Button type="button" variant="outline" className="rounded-[11px] font-extrabold" disabled={saving} onClick={() => requestLeave(onBack)}>
              {dirty ? "Cancel" : "Back to items"}
            </Button>
            <Button
              type="button"
              className="keep-light rounded-[11px] font-extrabold text-white shadow-md hover:brightness-105"
              style={{ backgroundImage: "linear-gradient(135deg, #a78bfa, #7c3aed)" }}
              disabled={saving || filled.length === 0}
              title={filled.length === 0 ? "Type an item first" : undefined}
              onClick={() => void save()}
            >
              {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> : <Save className="mr-2 h-4 w-4" aria-hidden="true" />}
              {saving ? "Saving…" : filled.length > 1 ? `Save ${filled.length} items` : "Save item"}
            </Button>
          </div>
        </div>
      </div>

      <PasteDialog
        open={pasteOpen}
        scope={scope}
        items={site.items}
        settings={settings}
        onClose={() => setPasteOpen(false)}
        onAdd={addPasted}
      />
      <ConfirmDialog
        open={leaving !== null}
        onOpenChange={(open) => (!open ? setLeaving(null) : undefined)}
        title="Leave without saving?"
        description={`${plural(filled.length, "item")} typed here ${filled.length === 1 ? "is" : "are"} not saved. Leaving now drops ${filled.length === 1 ? "it" : "them"}.`}
        confirmLabel="Discard and leave"
        destructive
        onConfirm={() => {
          const action = leaving;
          setLeaving(null);
          action?.();
        }}
      />
    </div>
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

/* ── One new item ───────────────────────────────────────────────────────────────────────────── */

function ItemCard({
  model,
  index,
  scope,
  units,
  showErrors,
  decimalsFor,
  onEdit,
  onRemove,
  onAddNode,
  onRemoveNode,
  onEditNode,
  onOpenItem,
}: {
  model: RowModel;
  index: number;
  scope: DprScope;
  units: readonly string[];
  /** Save was tried: the errors show. */
  showErrors: boolean;
  decimalsFor: (unit: string) => number;
  onEdit: (patch: Partial<ItemRow>) => void;
  onRemove: () => void;
  onAddNode: (parentId: string | null) => void;
  onRemoveNode: (id: string) => void;
  onEditNode: (id: string, patch: Partial<NodeDraft>) => void;
  onOpenItem: (itemId: string) => void;
}) {
  const { row, tree, slNo } = model;
  const unit = row.unit.trim();
  const label = `Item ${index + 1}`;
  const failing = showErrors && model.errors.length > 0;
  const idFor = (field: string) => `site-new-item-${field}-${row.key}`;
  return (
    <li
      id={`site-new-item-${row.key}`}
      className={cn("min-w-0 rounded-2xl border bg-card shadow-sm", failing ? "border-rose-300" : "border-border/60")}
    >
      <div className="flex min-w-0 flex-wrap items-end gap-x-3 gap-y-2 px-4 pt-3 pb-3 xl:flex-nowrap">
        <div className="w-20 shrink-0">
          <label htmlFor={idFor("slno")} className={FIELD_LABEL}>
            SL No
          </label>
          <Input
            id={idFor("slno")}
            aria-label={`${label}: SL No (blank: ${slNo})`}
            value={row.slNo ?? ""}
            placeholder={slNo}
            maxLength={DPR_SITE_ITEM_LIMITS.slNo}
            className="h-9 tabular-nums"
            onChange={(event) => onEdit({ slNo: event.target.value.trim() ? event.target.value : null })}
          />
        </div>
        <div className="min-w-0 flex-1 basis-[calc(100%-6.5rem)] sm:basis-[16rem]">
          <label htmlFor={itemInputId(row.key)} className={FIELD_LABEL}>
            Item
          </label>
          <Input
            id={itemInputId(row.key)}
            aria-label={`${label}: description`}
            value={row.description}
            maxLength={DPR_SITE_ITEM_LIMITS.description}
            placeholder="e.g. Approach road with GSB and WMM"
            className="h-9"
            onChange={(event) => onEdit({ description: event.target.value, confirmedNew: false })}
          />
        </div>
        <div className="w-28 shrink-0">
          <label htmlFor={idFor("unit")} className={FIELD_LABEL}>
            Unit
          </label>
          <Input
            id={idFor("unit")}
            aria-label={`${label}: unit`}
            value={row.unit}
            list="site-new-item-units"
            maxLength={DPR_SITE_ITEM_LIMITS.unit}
            placeholder="Rmt, Cum…"
            className="h-9"
            onChange={(event) => onEdit({ unit: event.target.value })}
          />
          {index === 0 ? (
            <datalist id="site-new-item-units">
              {units.map((option) => (
                <option key={option} value={option} />
              ))}
            </datalist>
          ) : null}
        </div>
        <div className="w-28 shrink-0">
          <label htmlFor={idFor("qty")} className={FIELD_LABEL}>
            Quantity
          </label>
          <Input
            id={idFor("qty")}
            aria-label={`${label}: whole quantity (optional)`}
            inputMode="decimal"
            value={row.qty}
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
            value={row.remarks}
            maxLength={DPR_SITE_ITEM_LIMITS.remarks}
            placeholder="Optional"
            className="h-9"
            onChange={(event) => onEdit({ remarks: event.target.value })}
          />
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="h-9 w-9 shrink-0 text-rose-600 hover:text-rose-700"
          aria-label={`Remove ${label.toLowerCase()}`}
          title={`Remove ${label.toLowerCase()} from the page`}
          onClick={onRemove}
        >
          <Trash2 className="h-4 w-4" aria-hidden="true" />
        </Button>
      </div>

      {/* Already added: the same name asks first; similar names are offered. */}
      {model.exact.length > 0 && !row.confirmedNew ? (
        <div className="mx-4 mb-3 space-y-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
          <p className="font-bold">
            “{row.description.trim()}” is already added in {scope}. Open it to work on its sub-items, or add a new item.
          </p>
          <ul className="space-y-1.5">
            {model.exact.map((match) => (
              <MatchRow key={match.id} node={match} onOpen={() => onOpenItem(match.boqItemId)} />
            ))}
          </ul>
          <Button type="button" size="sm" variant="outline" className="h-8 bg-card text-xs" onClick={() => onEdit({ confirmedNew: true })}>
            <Plus className="mr-1 h-3.5 w-3.5" aria-hidden="true" /> Add as new item
          </Button>
        </div>
      ) : model.similar.length > 0 && !row.confirmedNew ? (
        <div className="mx-4 mb-3 space-y-1.5 rounded-xl border border-border/60 bg-muted/30 p-3 text-xs">
          <p className="font-semibold text-muted-foreground">Already added with a similar name — open one to work on its sub-items:</p>
          <ul className="space-y-1.5">
            {model.similar.map((match) => (
              <MatchRow key={match.id} node={match} onOpen={() => onOpenItem(match.boqItemId)} />
            ))}
          </ul>
        </div>
      ) : null}

      {/* Its sub-items, in the rows of the sub-items page. */}
      <div className="border-t border-border/60">
        <div className="flex min-w-0 flex-wrap items-center gap-2 px-4 py-2">
          <ListTree className="h-4 w-4 shrink-0 text-violet-600" aria-hidden="true" />
          <span className="text-sm font-semibold">Sub-items</span>
          <span className="min-w-0 truncate text-xs text-muted-foreground">
            {tree.ordered.length === 0
              ? "None — the site records against the item"
              : `${plural(tree.ordered.length, "sub-item")} · per 1 ${unit || "unit"} of the item`}
          </span>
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
              draftById={model.draftById}
              itemUnit={unit}
              canEdit
              decimalsFor={decimalsFor}
              onAdd={onAddNode}
              onRemove={onRemoveNode}
              onEdit={onEditNode}
              labelPrefix={`${label}, `}
            />
          </div>
        ) : null}
      </div>

      {(failing || model.warnings.length > 0) && !model.blank ? (
        <div className="border-t border-border/60 px-4 py-3">
          <DprMessages
            errors={failing ? model.errors : []}
            warnings={model.warnings}
            errorTitle={`Fix these in ${label.toLowerCase()}`}
            warningTitle="Worth checking — these do not stop a save"
          />
        </div>
      ) : null}
    </li>
  );
}

/** An item or sub-item already added, with the way to its item's sub-items. */
function MatchRow({ node, onOpen }: { node: DprBreakdownNode; onOpen: () => void }) {
  const path = [...node.ancestors.map((ancestor) => dprSiteItemLabel(ancestor)), dprSiteItemLabel(node)].join(" › ");
  return (
    <li className="flex min-w-0 items-center gap-2 rounded-lg bg-card px-2.5 py-1.5">
      <span className="min-w-0 flex-1 truncate text-foreground" title={path}>
        <b className="tabular-nums">{node.slNo}</b> {node.description}
        {node.ancestors.length > 0 ? (
          <span className="text-muted-foreground"> · under {node.ancestors[node.ancestors.length - 1].slNo}</span>
        ) : null}
      </span>
      <Button type="button" size="sm" className="h-7 shrink-0 rounded-md bg-indigo-600 px-2.5 text-[11px] text-white hover:bg-indigo-700" onClick={onOpen}>
        Open
      </Button>
    </li>
  );
}

/* ── Pasting a list from Excel ───────────────────────────────────────────────────────────────── */

interface PasteProps {
  scope: DprScope;
  items: readonly DprSiteItem[];
  settings: DprSiteRegister["settings"];
  onClose: () => void;
  /** The rows read, to join the page (they are checked there with the rest). */
  onAdd: (drafts: DprSiteItemDraft[]) => void;
}

function PasteDialog({ open, ...props }: PasteProps & { open: boolean }) {
  return (
    <Dialog open={open} onOpenChange={(next) => (!next ? props.onClose() : undefined)}>
      <DialogContent size="lg" className={cn("gap-4", DPR_SHEET_DIALOG)}>
        <DprSheetHandle />
        {open ? <PasteForm key={props.scope} {...props} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function PasteForm({ scope, items, settings, onClose, onAdd }: PasteProps) {
  const [pasted, setPasted] = useState("");
  const rows = useMemo(() => readDprSitePastedRows(pasted, { scope, items, settings }), [pasted, scope, items, settings]);
  const problems = rows.filter((row) => row.errors.length > 0);
  return (
    <>
      <DialogHeader>
        <DialogTitle>Paste items from Excel</DialogTitle>
        <DialogDescription>
          Copy four columns — SL No, description, unit and quantity — and paste them here, one item per row. They join the
          page in {scope}, where you can add their sub-items before saving.
        </DialogDescription>
      </DialogHeader>
      <DialogBody className="space-y-3">
        <Textarea
          rows={6}
          aria-label="Pasted items"
          placeholder={"4\tSide drain\tRmt\t300\n5\tKerb\tRmt\t120"}
          value={pasted}
          onChange={(event) => setPasted(event.target.value)}
          className="font-mono text-sm"
        />
        {rows.length > 0 ? (
          <div className="overflow-hidden rounded-lg border border-border/60">
            <div className="max-h-60 overflow-auto">
              <Table className="min-w-[520px] table-fixed">
                <colgroup>
                  <col className="w-[72px]" />
                  <col />
                  <col className="w-[72px]" />
                  <col className="w-[88px]" />
                </colgroup>
                <TableHeader>
                  <TableRow>
                    <TableHead>SL No</TableHead>
                    <TableHead>Item</TableHead>
                    <TableHead>Unit</TableHead>
                    <TableHead className="text-right">Quantity</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((row) => (
                    <TableRow key={row.line} className={cn(row.errors.length > 0 && "bg-rose-50 dark:bg-rose-950/30")}>
                      <TableCell className="truncate text-sm font-semibold tabular-nums">{row.draft.slNo || "—"}</TableCell>
                      <TableCell className="text-sm">
                        <span className="block truncate">{row.draft.description || "—"}</span>
                        {row.errors.length > 0 ? (
                          <span className="block text-xs font-semibold text-rose-700 dark:text-rose-300">
                            Row {row.line}: {row.errors.join(" ")}
                          </span>
                        ) : null}
                      </TableCell>
                      <TableCell className="truncate text-sm">{row.draft.unit || "—"}</TableCell>
                      <TableCell className="truncate text-right text-sm tabular-nums">
                        {Number.isFinite(row.draft.qty) ? (row.draft.qty > 0 ? row.draft.qty : "—") : "?"}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </div>
        ) : null}
        {rows.length > 0 ? (
          <p className={cn("text-xs font-semibold", problems.length > 0 ? "text-amber-700 dark:text-amber-300" : "text-muted-foreground")}>
            {problems.length > 0
              ? `${plural(problems.length, "row")} to fix — they join the page too, marked, to fix there.`
              : `${plural(rows.length, "item")} ready to join the page.`}
          </p>
        ) : null}
      </DialogBody>
      <DialogFooter className="grid grid-cols-2 gap-2 sm:flex sm:gap-0">
        <Button variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button onClick={() => onAdd(rows.map((row) => row.draft))} disabled={rows.length === 0}>
          Add {rows.length > 0 ? plural(rows.length, "item") : "items"} to the page
        </Button>
      </DialogFooter>
    </>
  );
}
