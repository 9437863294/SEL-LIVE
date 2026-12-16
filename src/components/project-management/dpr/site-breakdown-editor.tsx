"use client";

/**
 * An item's sub-items, on a page of its own (the user, 2026-11-26: "this should be in a new page";
 * 2026-11-27: "adding subitem should be like this"): one of the site's own items broken into
 * sub-items, sub-items of those, and so on, to any depth ("it should never stop"). The breakdown is
 * the item's own, kept from month to month (`dprSiteItemBreakdowns/{itemId}`), and needs no
 * projection first. The site then enters its daily work against the lowest ones.
 *
 * Quantities are for ONE unit of the parent (the user, 2026-11-26: "like 100 mtr road we will add
 * sub item for 1 mtr not for 100"): for a road, what 1 m takes — four layers at 1 m each, kerb 2 m,
 * excavation 0.45 Cum — each sub-item in its own unit or its parent's. A sub-item with sub-items of
 * its own may leave its quantity blank ("only sub item are need to update"): it then covers all of
 * its parent. "This month" follows the item's target for the month (the site's projections, never
 * typed here): per-unit quantity × the quantities above it × the target. Every parent follows its
 * children ("the parent will auto update based on the child") by each child's share — typed ("add
 * share % for each sub item"), or worked out when blank: parts in its unit add up, stages covering
 * all of it average, other units count equally (`dprSiteSiblingWeights`). `checkDprSitePlan`
 * decides, live, what can be saved. A sub-item the site recorded against cannot be deleted, split or
 * given another unit, so no progress is lost or counted twice. Without the Break Down action the page
 * only shows the sub-items. The item, and every sub-item with sub-items, can instead be counted done
 * only when all its sub-items are — the least done (the user, 2026-12-02; `DprSiteCountBy`).
 *
 * It edits a copy: nothing is stored until Save. Leaving with changes asks first — Back and Cancel
 * confirm, and the browser's own leave-page prompt covers a reload or a closed tab. After a save the
 * page stays, showing the sub-items as stored (the form is keyed by them, so it starts again from them).
 *
 * Props only — no Firebase, auth or router — so a probe can render it with fabricated data. The page
 * (`dpr/site/targets/breakdown/page.tsx`) keeps the item and the month in the URL and does the write.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { nanoid } from "nanoid";
import {
  ArrowLeft,
  CheckCircle2,
  CircleDashed,
  ListTree,
  Loader2,
  Lock,
  PencilLine,
  Plus,
  Save,
  Split,
  Target,
} from "lucide-react";
import { dprUnitOptions, type DprSettings } from "@/lib/project-management-dpr-plan";
import {
  buildDprSiteTree,
  checkDprSitePlan,
  dprMonthRange,
  dprSiteDoneChange,
  dprSiteQtyDecimals,
  formatDprMonth,
  indexDprSiteProgress,
  readDprSiteCountBy,
  type DprSiteCountBy,
  type DprSiteNode,
  type DprSiteProgressIndex,
} from "@/lib/project-management-dpr-site";
import { dprSiteBefore, dprSiteItemLine, dprSiteUnitWarnings, type DprSiteItem } from "@/lib/project-management-dpr-site-items";
import type { DprDataState } from "@/components/project-management/dpr/use-dpr-data";
import type { DprSiteDataState } from "@/components/project-management/dpr/use-dpr-site-data";
import type { DprSiteBreakdownSaveRequest } from "@/components/project-management/dpr/use-dpr-site-actions";
import { DPR_SITE_PATHS } from "@/components/project-management/dpr/site-shared";
import { DprMessages, dprHref, dprScopeTone, formatQtyFixed } from "@/components/project-management/dpr/dpr-shell";
import {
  SiteCountByChip,
  SiteCountByToggle,
  SiteSubItemRows,
  addNodeDraft,
  draftToNode,
  nodeDraftsFingerprint,
  nodeToDraft,
  removeNodeDrafts,
  savedSiteNodes,
  siteNodeInputId,
  type NodeDraft,
} from "@/components/project-management/dpr/site-sub-item-rows";
import {
  DprStat,
  DprStatStrip,
  DprGradientChip,
  DprReportCard,
  DprReportZero,
  DprSlNoPill,
} from "@/components/project-management/dpr/reports-parts";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { InfoTip } from "@/components/shared/info-tip";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

const BREAKDOWN_COLOURS = ["#8b5cf6", "#6d28d9"] as const;
const UNITS_LIST_ID = "site-breakdown-units";
/** Where an item's sub-items open: `?project=&item=` (and a month for the figures, this month without one). */
export const dprSiteBreakdownHref = (mappingId: string, { itemId, month }: { itemId: string; month?: string }): string =>
  dprHref(`${DPR_SITE_PATHS.targets}/breakdown`, mappingId, { item: itemId, ...(month ? { month } : {}) });

export interface DprSiteBreakdownEditorProps {
  /** The site's register (`useDprSiteRegister`); only these parts are read. */
  data: Pick<DprDataState, "plan" | "settings" | "decimalsFor" | "isLoading">;
  /** Site progress's own records, as `useDprSiteData` gives them. */
  site: Pick<DprSiteDataState, "items" | "breakdowns" | "entries" | "isLoading" | "loadError">;
  /** The month the figures are for ("2026-11"): its target, what it comes to, what was done. */
  month: string;
  /** The site item the sub-items belong to (`dprSiteItems`). */
  itemId: string;
  /** Site progress › Break Down: may change the sub-items. Without it the page only shows them. */
  canBreakDown: boolean;
  onSave: (request: DprSiteBreakdownSaveRequest) => Promise<boolean>;
  /** Back to the items. Unsaved changes are confirmed here before it is called. */
  onBack: () => void;
}

export function DprSiteBreakdownEditor({ data, site, month, itemId, canBreakDown, onSave, onBack }: DprSiteBreakdownEditorProps) {
  const { plan, settings } = data;
  // Site figures: 2 decimals in every unit, so parts of a unit show (0.7 Nos, not 1).
  const decimalsFor = dprSiteQtyDecimals;
  const item = useMemo(() => site.items.find((candidate) => candidate.id === itemId) ?? null, [site.items, itemId]);
  /** Its sub-items as stored, per unit of each parent; none yet is an empty list. */
  const storedBreakdown = useMemo(() => site.breakdowns.find((breakdown) => breakdown.itemId === itemId) ?? null, [site.breakdowns, itemId]);
  const storedNodes = useMemo(() => storedBreakdown?.nodes ?? [], [storedBreakdown]);
  /** How its top sub-items make it done, as stored. */
  const storedCountBy = readDprSiteCountBy(storedBreakdown?.countBy);
  const progress = useMemo(() => indexDprSiteProgress(site.entries), [site.entries]);
  /** Every id the site entered work against, in any status, on any day: those stay as they are. */
  const recorded = useMemo(() => {
    const ids = new Set<string>();
    for (const entry of site.entries) for (const line of entry.lines ?? []) if (line?.boqItemId) ids.add(line.boqItemId);
    return ids;
  }, [site.entries]);
  const target = useMemo(
    () => (item ? Math.round(plan.qtyInRange(item.id, dprMonthRange(month)) * 1e6) / 1e6 : 0),
    [item, plan, month],
  );

  if (data.isLoading || site.isLoading) {
    return (
      <div className="min-w-0 space-y-4" aria-busy="true">
        <BackButton onBack={onBack} />
        <Skeleton className="h-16 w-full rounded-2xl" />
        <Skeleton className="h-[72px] w-full rounded-2xl" />
        <Skeleton className="h-72 w-full rounded-2xl" />
      </div>
    );
  }

  if (site.loadError || !item) {
    return (
      <div className="min-w-0 space-y-4">
        <BackButton onBack={onBack} />
        <DprReportCard icon={Split} colours={BREAKDOWN_COLOURS} title="Sub-items">
          <DprReportZero
            icon={site.loadError ? CircleDashed : Target}
            colours={BREAKDOWN_COLOURS}
            glow={["rgba(139, 92, 246, 0.35)", "rgba(16, 185, 129, 0.3)"]}
            title={site.loadError ? "The site progress could not be loaded" : "This item is not in the site's list"}
            text={
              site.loadError
                ? "Without it the sub-items and what the site recorded against them cannot be shown. Go back and try again."
                : "It may have been deleted, or the link is out of date. Go back to the items and pick one."
            }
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

  // Keyed by the stored sub-items: after a save the form starts again from what is stored.
  const storedKey = `${item.id}~${storedCountBy}~${nodeDraftsFingerprint(storedNodes.map(nodeToDraft))}`;
  return (
    <BreakdownForm
      key={storedKey}
      item={item}
      target={target}
      storedNodes={storedNodes}
      storedCountBy={storedCountBy}
      month={month}
      settings={settings}
      decimalsFor={decimalsFor}
      progress={progress}
      recorded={recorded}
      canBreakDown={canBreakDown}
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

function BreakdownForm({
  item: siteItem,
  target,
  storedNodes,
  storedCountBy,
  month,
  settings,
  decimalsFor,
  progress,
  recorded: recordedIds,
  canBreakDown,
  onSave,
  onBack,
}: {
  item: DprSiteItem;
  /** The item's target for the month, from the site's projections; 0 when none is set. */
  target: number;
  /** Its sub-items as stored, per unit of each parent. */
  storedNodes: readonly DprSiteNode[];
  /** How its top sub-items make it done, as stored. */
  storedCountBy: DprSiteCountBy;
  month: string;
  settings: Pick<DprSettings, "wholeNumberUnits" | "units">;
  decimalsFor: (unit: string) => number;
  /** Counted site progress, line by line. */
  progress: DprSiteProgressIndex;
  /** Ids the site entered work against, in any status. */
  recorded: ReadonlySet<string>;
  canBreakDown: boolean;
  onSave: (request: DprSiteBreakdownSaveRequest) => Promise<boolean>;
  onBack: () => void;
}) {
  const item = useMemo(() => dprSiteItemLine(siteItem), [siteItem]);
  const [drafts, setDrafts] = useState<NodeDraft[]>(() => storedNodes.map(nodeToDraft));
  const [baseline] = useState(() => nodeDraftsFingerprint(storedNodes.map(nodeToDraft)));
  const [countBy, setCountBy] = useState<DprSiteCountBy>(storedCountBy);
  const [saving, setSaving] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  /** A row just added: its description box takes the focus once it is on screen. */
  const focusId = useRef<string | null>(null);

  const unit = item.unit || "";
  const decimals = decimalsFor(unit);
  const fmt = (value: number) => formatQtyFixed(value, decimals);
  const monthRange = useMemo(() => dprMonthRange(month), [month]);
  const monthText = formatDprMonth(month);
  const itemSlNo = item.boqSlNo || item.erpSlNo || "";

  const nodes = useMemo(() => drafts.map(draftToNode), [drafts]);
  // Each sub-item's unit (its own or its parent's), its share, and its quantity per unit of the item.
  const tree = useMemo(() => buildDprSiteTree(nodes, unit, countBy), [nodes, unit, countBy]);
  const draftById = useMemo(() => new Map(drafts.map((draft) => [draft.id, draft])), [drafts]);
  /** The units offered: Settings' list (Daily Progress › Settings › Lists), then any other this item already uses. */
  const units = useMemo(() => dprUnitOptions(settings, [unit, ...tree.ordered.map((node) => node.unit)]), [settings, unit, tree]);
  const unitWarnings = useMemo(() => dprSiteUnitWarnings(drafts.map((draft) => draft.unit), settings), [drafts, settings]);
  /**
   * Done this month per sub-item and on the item, in each one's unit: a leaf's own, a parent's
   * followed from its children — where all are needed, the units completed this month.
   */
  const monthDone = useMemo(() => {
    const before = dprSiteBefore(monthRange.startDate);
    return dprSiteDoneChange(
      tree,
      (node) => progress.line(node.id, before),
      (node) => progress.line(node.id, monthRange),
    );
  }, [tree, progress, monthRange]);
  const doneByNode = monthDone.byNode;
  /** Counted on the item itself — before it had sub-items, or since, without any. */
  const directDone = progress.line(item.id, monthRange);
  /** Done this month on the item, in its unit, by the sub-items as they stand on screen. */
  const itemDone = directDone + (tree.leaves.length > 0 ? monthDone.item : 0);
  /** Work counted on the item itself in any month: a warning once it is split. */
  const directEver = progress.line(item.id);

  const check = useMemo(
    () =>
      checkDprSitePlan({
        nodes,
        target,
        item,
        month,
        settings,
        recorded: recordedIds,
        stored: storedNodes,
        itemDone: directEver,
        countBy,
        storedCountBy,
        itemQty: siteItem.qty,
      }),
    [nodes, target, item, month, settings, recordedIds, storedNodes, directEver, countBy, storedCountBy, siteItem.qty],
  );
  const dirty = nodeDraftsFingerprint(drafts) !== baseline || countBy !== storedCountBy;
  const editing = canBreakDown && dirty;

  useEffect(() => {
    const id = focusId.current;
    if (!id) return;
    focusId.current = null;
    document.getElementById(siteNodeInputId(id))?.focus();
  }, [drafts]);

  // A reload or a closed tab with unsaved changes gets the browser's own "leave this page?".
  useEffect(() => {
    if (!editing) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [editing]);

  const addNode = (parentId: string | null) => {
    const id = nanoid();
    focusId.current = id;
    setDrafts((previous) => addNodeDraft(previous, parentId, id));
  };
  const removeNode = (id: string) => setDrafts((previous) => removeNodeDrafts(previous, tree, id));
  const editNode = (id: string, patch: Partial<NodeDraft>) =>
    setDrafts((previous) => previous.map((draft) => (draft.id === id ? { ...draft, ...patch } : draft)));
  const undoChanges = () => {
    setDrafts(storedNodes.map(nodeToDraft));
    setCountBy(storedCountBy);
  };

  const requestBack = () => {
    if (saving) return;
    if (editing) {
      setConfirmDiscard(true);
      return;
    }
    onBack();
  };

  const save = async () => {
    if (!canBreakDown || saving || check.errors.length > 0) return;
    setSaving(true);
    // Positions follow the tree, so the stored order reads 0, 1, 2… under each parent.
    const saved = savedSiteNodes(tree, draftById);
    try {
      // Saved, the page stays: the stored sub-items come back through the reload and the form,
      // keyed by them, starts again from them.
      await onSave({ item: siteItem, nodes: saved, countBy });
    } finally {
      setSaving(false);
    }
  };

  const errorsBlock = check.errors.length > 0;

  const bar = !canBreakDown
    ? {
        tone: "border-slate-200 bg-slate-50 text-slate-700",
        icon: Lock,
        colours: ["#cbd5e1", "#64748b"] as const,
        text: "View only. Changing sub-items needs the Break Down action on Site progress.",
      }
    : dirty
      ? {
          tone: "border-amber-200 bg-amber-50 text-amber-900",
          icon: PencilLine,
          colours: ["#fbbf24", "#d97706"] as const,
          text: errorsBlock ? "Unsaved changes. Fix the errors above to save them." : "Unsaved changes.",
        }
      : storedNodes.length > 0
        ? {
            tone: "border-emerald-200 bg-emerald-50 text-emerald-900",
            icon: CheckCircle2,
            colours: ["#34d399", "#059669"] as const,
            text: `Saved. The site records against the ${tree.leaves.length} lowest sub-item${tree.leaves.length === 1 ? "" : "s"}.`,
          }
        : {
            tone: "border-slate-200 bg-slate-50 text-slate-700",
            icon: Split,
            colours: ["#c4b5fd", "#7c3aed"] as const,
            text: `No sub-items: the site records against ${itemSlNo || "the item"} itself.`,
          };

  return (
    <div className="min-w-0 space-y-4">
      <BackButton onBack={requestBack} />

      {/* The item, its target for the month, and where the site stands on it. */}
      <section className="space-y-3">
        <div className="flex min-w-0 flex-wrap items-start gap-x-3 gap-y-2 rounded-2xl border border-border/60 bg-card px-4 py-3 shadow-sm">
          <DprSlNoPill slNo={itemSlNo} seed={item.id} className="mt-0.5 shrink-0" />
          <span className="min-w-0 flex-1 basis-[14rem] text-sm font-semibold" title={item.description}>
            {item.description || "Item"}
          </span>
          <span className="flex shrink-0 items-center gap-2">
            <StatusBadge status={item.scope} tone={dprScopeTone(item.scope)} />
            <span className="text-xs text-muted-foreground" title="Unit">
              {unit || "—"}
            </span>
          </span>
        </div>
        <DprStatStrip label="Figures at a glance" columns={3}>
          <DprStat
            accent="#6d28d9"
            label="Target"
            value={<QtyValue value={fmt(target)} unit={unit} />}
            detail={target > 0 ? `From Projections for ${monthText}` : `Nothing projected for ${monthText} yet`}
          />
          <DprStat
            accent="#047857"
            label="Sub-items"
            value={tree.ordered.length}
            detail={
              tree.ordered.length === 0
                ? "None yet: the site records against the item"
                : `The site records against ${tree.leaves.length}`
            }
          />
          <DprStat
            accent="#0891b2"
            label="Done this month"
            value={<QtyValue value={fmt(itemDone)} unit={unit} />}
            detail="Submitted site entries, followed up from the sub-items"
          />
        </DprStatStrip>
      </section>

      {/* The sub-items: one row per sub-item, indented under its parent. */}
      <DprReportCard
        icon={ListTree}
        colours={BREAKDOWN_COLOURS}
        title="Sub-items"
        subtitle={
          tree.ordered.length === 0
            ? "None yet"
            : `${tree.ordered.length} sub-item${tree.ordered.length === 1 ? "" : "s"} · the site records against ${tree.leaves.length}`
        }
        aside={
          <span className="flex flex-wrap items-center justify-end gap-2">
            {/* How the item counts as done from its top sub-items; a sub-item with sub-items has its own on its row. */}
            {tree.ordered.length > 0 ? (
              canBreakDown ? (
                <span className="flex items-center gap-1">
                  <span className="text-xs font-semibold text-muted-foreground">Item done</span>
                  <SiteCountByToggle value={countBy} onChange={setCountBy} label={itemSlNo ? `Item ${itemSlNo}` : "The item"} />
                </span>
              ) : (
                <SiteCountByChip countBy={countBy} />
              )
            ) : null}
          <InfoTip label="About sub-items">
            Enter each sub-item&apos;s quantity for ONE unit of its parent, not for the whole item: for a 100 m road, what 1 m
            takes — four layers at 1 m each, kerb 2 m, excavation 0.45 Cum. A sub-item takes its parent&apos;s unit unless you
            give it its own. A sub-item with sub-items of its own can be left blank: it then covers all of its parent (1 per
            unit), and only the sub-items under it need quantities. &quot;This month&quot; is what that comes to on the
            item&apos;s target for the month (Projections), so it follows the target by itself. The sub-items stay with the
            item month after month. The site enters only the lowest sub-items, and every parent
            follows its children by their share: type a share % to weigh one more than another (bitumen 40%, earthwork 20%…).
            Blank shares are worked out — sub-items in the parent&apos;s unit by quantity (parts add up, stages covering all of
            it count equally), others equally — and split whatever the typed ones leave. Shares under one parent can be at most
            100% together. Numbered 1, 1.1, 1.1.1 and on, as deep as the work needs — use + on a row to add one under it. A
            lock marks a sub-item the site recorded against: it cannot be deleted, split or given another unit. Item done
            — and the same switch on a sub-item with sub-items — sets how it counts as done: By share, as above, or All
            needed: a unit is done only when every sub-item under it has done its part, so the least done counts (X done 5
            and Y done 7, 1 of each per unit, make 5). Shares do not apply then. Parts add up: each sub-item is some of the item&apos;s units and their done adds up — a 2 Nos item with PTR-1 1 Nos and PTR-2 1 Nos is done when both are. A part&apos;s quantity is how many of its parent&apos;s units it is (not per unit), the parts must add up to the parent, and shares do not apply.
          </InfoTip>
          </span>
        }
      >
        <div className="min-w-0 overflow-x-auto">
          {tree.ordered.length === 0 ? (
            <div className="space-y-3 px-4 py-10 text-center">
              <p className="text-sm font-semibold">No sub-items yet</p>
              <p className="mx-auto max-w-md text-xs text-muted-foreground">
                The site records its work against {itemSlNo || "the item"} itself.
                {canBreakDown
                  ? ` Add sub-items to have it record by tower, layer or activity instead — each with its quantity for 1 ${unit || "unit"} of the item.`
                  : ""}
              </p>
              {canBreakDown ? (
                <div className="flex flex-col items-center justify-center gap-2 sm:flex-row">
                  <Button type="button" onClick={() => addNode(null)}>
                    <Plus className="mr-2 h-4 w-4" aria-hidden="true" />
                    Add sub-item
                  </Button>
                </div>
              ) : null}
            </div>
          ) : (
            <>
              <SiteSubItemRows
                tree={tree}
                draftById={draftById}
                itemUnit={unit}
                itemQty={siteItem.qty}
                canEdit={canBreakDown}
                recorded={recordedIds}
                figures={{ target, monthText, done: doneByNode }}
                decimalsFor={decimalsFor}
                unitsListId={UNITS_LIST_ID}
                unitOptions={units}
                onAdd={addNode}
                onRemove={removeNode}
                onEdit={editNode}
              />
              <datalist id={UNITS_LIST_ID}>
                {units.map((option) => (
                  <option key={option} value={option} />
                ))}
              </datalist>
            </>
          )}
        </div>
        {canBreakDown && tree.ordered.length > 0 ? (
          <div className="border-t border-border/60 px-4 py-3">
            <Button type="button" variant="outline" size="sm" onClick={() => addNode(null)}>
              <Plus className="mr-2 h-4 w-4" aria-hidden="true" />
              Add sub-item
            </Button>
          </div>
        ) : null}
      </DprReportCard>

      <DprMessages
        errors={check.errors}
        warnings={[...check.warnings, ...unitWarnings]}
        errorTitle={canBreakDown ? "Fix these before saving" : "These sub-items need fixing"}
        warningTitle={canBreakDown ? "Worth checking — these do not stop a save" : "Worth checking"}
      />

      {/* What the page holds now, and its actions, kept in reach at the foot of the screen. */}
      <div data-floating-nav="hide" className="sticky bottom-3 z-10 rounded-2xl bg-card shadow-lg">
        <div className={cn("flex flex-wrap items-center gap-3 rounded-2xl border px-3 py-3 font-bold sm:px-4", bar.tone)}>
          <DprGradientChip icon={bar.icon} colours={bar.colours} className="h-[34px] w-[34px] rounded-[11px]" iconClassName="h-4 w-4" />
          <span className="min-w-0 flex-1 basis-[12rem] text-sm">{bar.text}</span>
          <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
            {editing ? (
              <Button type="button" variant="outline" className="rounded-[11px] font-extrabold" disabled={saving} onClick={undoChanges}>
                Undo changes
              </Button>
            ) : null}
            <Button type="button" variant="outline" className="rounded-[11px] font-extrabold" disabled={saving} onClick={requestBack}>
              {editing ? "Cancel" : "Back to items"}
            </Button>
            {canBreakDown ? (
              <Button
                type="button"
                className="keep-light rounded-[11px] font-extrabold text-white shadow-md hover:brightness-105"
                style={{ backgroundImage: "linear-gradient(135deg, #a78bfa, #7c3aed)" }}
                disabled={saving || !dirty || errorsBlock}
                title={!dirty ? "Nothing has changed" : errorsBlock ? "Fix the errors above first" : undefined}
                onClick={() => void save()}
              >
                {saving ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Save className="mr-2 h-4 w-4" aria-hidden="true" />
                )}
                {saving ? "Saving…" : "Save sub-items"}
              </Button>
            ) : null}
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={confirmDiscard}
        onOpenChange={setConfirmDiscard}
        title="Leave without saving?"
        description="The sub-items have changes that are not saved. Leaving now keeps them as they were."
        confirmLabel="Discard changes"
        destructive
        onConfirm={() => {
          setConfirmDiscard(false);
          onBack();
        }}
      />
    </div>
  );
}

/** A figure with its unit beside it, smaller. */
function QtyValue({ value, unit }: { value: string; unit: string }) {
  return (
    <span className="tabular-nums">
      {value}
      {unit ? <span className="ml-1 text-xs font-semibold text-muted-foreground">{unit}</span> : null}
    </span>
  );
}
