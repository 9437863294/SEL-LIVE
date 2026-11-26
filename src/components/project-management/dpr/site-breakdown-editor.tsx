"use client";

/**
 * The breakdown editor, on a page of its own (the user, 2026-11-26, of the dialog it replaced: "this
 * should be in a new page"): one BOQ item broken into sub-items, sub-items of those, and so on
 * (`DPR_SITE_MAX_DEPTH` levels). The site then enters its daily work against the lowest ones.
 *
 * Quantities are for ONE unit of the parent (the user, same day: "like 100 mtr road we will add sub
 * item for 1 mtr not for 100"): for a road, what 1 m takes — four layers at 1 m each, kerb 2 m,
 * excavation 0.45 Cum — each sub-item in its own unit or its parent's. A sub-item with sub-items of
 * its own may leave its quantity blank ("only sub item are need to update"): it then covers all of
 * its parent. The month's planned figures follow the target (the main module's projection for the
 * month, never typed here): per-unit quantity × the quantities above it × the target. Every parent
 * follows its children ("the parent will auto update based on the child") by each child's share —
 * typed ("add share % for each sub item"), or worked out when blank: parts in its unit add up,
 * stages covering all of it average, other units count equally (`dprSiteSiblingWeights`).
 * `checkDprSitePlan` decides, live, what can be saved. A sub-item the site recorded against this
 * month cannot be deleted, split or given another unit, so no progress is lost or counted twice.
 * Without the Break Down action the page only shows the breakdown.
 *
 * It edits a copy: nothing is stored until Save. Leaving with changes asks first — Back and Cancel
 * confirm, and the browser's own leave-page prompt covers a reload or a closed tab. After a save the
 * page stays, showing the breakdown as stored (the form is keyed by it, so it starts again from it).
 *
 * Props only — no Firebase, auth or router — so a probe can render it with fabricated data. The page
 * (`dpr/site/targets/breakdown/page.tsx`) keeps the month and the item in the URL and does the writes.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { nanoid } from "nanoid";
import {
  ArrowLeft,
  CheckCircle2,
  CircleDashed,
  CornerDownRight,
  HardHat,
  ListTree,
  Loader2,
  Lock,
  PencilLine,
  Plus,
  Save,
  Split,
  Target,
  Trash2,
} from "lucide-react";
import type { DprScope } from "@/lib/project-management-dpr";
import type { DprSettings } from "@/lib/project-management-dpr-plan";
import {
  DPR_SITE_MAX_DEPTH,
  buildDprSiteTargets,
  buildDprSiteTree,
  checkDprSitePlan,
  dprMonthRange,
  dprSiteDescendantIds,
  dprSiteDoneInItemUnit,
  dprSiteLineKey,
  dprSitePlanNodes,
  dprSiteRollUp,
  formatDprMonth,
  indexDprSiteProgress,
  type DprSiteNode,
  type DprSiteProgressIndex,
  type DprSiteTarget,
} from "@/lib/project-management-dpr-site";
import type { DprBoqItem, DprDataState } from "@/components/project-management/dpr/use-dpr-data";
import type { DprSiteDataState } from "@/components/project-management/dpr/use-dpr-site-data";
import type {
  DprSitePlanClearRequest,
  DprSitePlanSaveRequest,
} from "@/components/project-management/dpr/use-dpr-site-actions";
import { DPR_SITE_PATHS } from "@/components/project-management/dpr/site-shared";
import { DprMessages, dprHref, dprScopeTone, formatQtyAt } from "@/components/project-management/dpr/dpr-shell";
import { breakdownTitle } from "@/components/project-management/dpr/dpr-indent";
import {
  DprFigureTile,
  DprGradientChip,
  DprReportCallout,
  DprReportCard,
  DprReportZero,
  DprSlNoPill,
} from "@/components/project-management/dpr/reports-parts";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { InfoTip } from "@/components/shared/info-tip";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

const BREAKDOWN_COLOURS = ["#8b5cf6", "#6d28d9"] as const;
/** A quantity per unit can be a fraction of anything (0.1 lamp post per metre): six places. */
const PER_UNIT_DECIMALS = 6;

/** Where one item's breakdown for a month opens: `?project=&month=&item=` (and the list's scope, to go back to). */
export const dprSiteBreakdownHref = (
  mappingId: string,
  { month, boqItemId, scope }: { month: string; boqItemId: string; scope?: DprScope | "All" },
): string =>
  dprHref(`${DPR_SITE_PATHS.targets}/breakdown`, mappingId, {
    month,
    item: boqItemId,
    ...(scope && scope !== "All" ? { scope } : {}),
  });

/** A sub-item as typed: quantity and share stay text, so "1." or a blank box can be edited freely. */
interface NodeDraft {
  id: string;
  parentId: string | null;
  description: string;
  /** Per one unit of the parent; blank on a parent in its parent's unit covers all of it. */
  qty: string;
  /** Its own unit; blank uses the parent's. */
  unit: string;
  /** Its share of its parent, in percent; blank is worked out. */
  share: string;
  order: number;
}

const toDraft = (node: DprSiteNode): NodeDraft => ({
  id: node.id,
  parentId: node.parentId ?? null,
  description: node.description ?? "",
  // Six places at most: an older breakdown read per unit can divide into long fractions.
  qty: node.qty ? String(Math.round(node.qty * 10 ** PER_UNIT_DECIMALS) / 10 ** PER_UNIT_DECIMALS) : "",
  unit: node.unit ?? "",
  share: typeof node.share === "number" && node.share > 0 ? String(node.share) : "",
  order: Number.isFinite(node.order) ? node.order : 0,
});

/** What a typed quantity reads as for the checks: a blank or a non-number is 0, which they refuse. */
const readQty = (text: string): number => {
  const value = Number(String(text ?? "").replace(/,/g, "").trim());
  return Number.isFinite(value) ? value : 0;
};

/** A typed share: null when blank; anything else as a number (NaN for the checks to refuse). */
const readShare = (text: string): number | null => {
  const cleaned = String(text ?? "").replace(/[,%\s]/g, "");
  return cleaned === "" ? null : Number(cleaned);
};

const toNode = (draft: NodeDraft): DprSiteNode => ({
  id: draft.id,
  parentId: draft.parentId,
  description: draft.description,
  qty: readQty(draft.qty),
  unit: draft.unit.trim(),
  share: readShare(draft.share),
  order: draft.order,
});

/** The drafts as compared for "has anything changed": trimmed text, numbers as numbers. */
const fingerprint = (drafts: readonly NodeDraft[]): string =>
  JSON.stringify(
    [...drafts]
      .map((draft) => [
        draft.id,
        draft.parentId,
        draft.description.trim(),
        readQty(draft.qty),
        draft.unit.trim(),
        String(readShare(draft.share)),
        draft.order,
      ])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
  );

export interface DprSiteBreakdownEditorProps {
  /** The register as `useDprData` gives it; only these parts are read. */
  data: Pick<DprDataState, "boqItems" | "plan" | "settings" | "decimalsFor" | "isLoading" | "projectName">;
  /** Site progress's own records, as `useDprSiteData` gives them. */
  site: Pick<DprSiteDataState, "plans" | "entries" | "isLoading" | "loadError">;
  /** "2026-11". */
  month: string;
  /** The main module's leaf the breakdown divides (a BOQ line, or one of its sub-items there). */
  boqItemId: string;
  /** Site progress › Break Down: may change the breakdown. Without it the page only shows it. */
  canBreakDown: boolean;
  onSavePlan: (request: DprSitePlanSaveRequest) => Promise<boolean>;
  onDeletePlan: (request: DprSitePlanClearRequest) => Promise<boolean>;
  /** Back to Site targets. Unsaved changes are confirmed here before it is called. */
  onBack: () => void;
}

export function DprSiteBreakdownEditor({
  data,
  site,
  month,
  boqItemId,
  canBreakDown,
  onSavePlan,
  onDeletePlan,
  onBack,
}: DprSiteBreakdownEditorProps) {
  const { boqItems, plan, settings, decimalsFor } = data;
  const item = useMemo(() => boqItems.find((candidate) => candidate.id === boqItemId) ?? null, [boqItems, boqItemId]);
  const progress = useMemo(() => indexDprSiteProgress(site.entries), [site.entries]);
  const target = useMemo(
    () => (item ? (buildDprSiteTargets({ items: [item], plan, plans: site.plans, month, progress })[0] ?? null) : null),
    [item, plan, site.plans, month, progress],
  );
  /**
   * The breakdown in force, per unit of each parent — a breakdown saved before quantities were per
   * unit read as it meant (`dprSitePlanNodes`), so a save writes it per unit from then on.
   */
  const storedNodes = useMemo(
    () =>
      item && target
        ? dprSitePlanNodes(target.plan, (planMonth) => plan.qtyInRange(item.id, dprMonthRange(planMonth)))
        : [],
    [item, target, plan],
  );
  const monthText = formatDprMonth(month);

  if (data.isLoading || site.isLoading) {
    return (
      <div className="min-w-0 space-y-4" aria-busy="true">
        <BackButton onBack={onBack} />
        <Skeleton className="h-16 w-full rounded-2xl" />
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {Array.from({ length: 4 }).map((_, index) => (
            <Skeleton key={index} className="h-20 w-full rounded-2xl" />
          ))}
        </div>
        <Skeleton className="h-72 w-full rounded-2xl" />
      </div>
    );
  }

  if (site.loadError || !item || !target) {
    const slNo = item?.boqSlNo || item?.erpSlNo || "";
    return (
      <div className="min-w-0 space-y-4">
        <BackButton onBack={onBack} />
        <DprReportCard icon={Split} colours={BREAKDOWN_COLOURS} title={item ? `${slNo || "BOQ item"} · ${monthText}` : "Breakdown"}>
          <DprReportZero
            icon={site.loadError ? CircleDashed : Target}
            colours={BREAKDOWN_COLOURS}
            glow={["rgba(139, 92, 246, 0.35)", "rgba(16, 185, 129, 0.3)"]}
            title={
              site.loadError
                ? "The site progress could not be loaded"
                : !item
                  ? "This BOQ item is not in the register"
                  : `Nothing projected for ${slNo || "this item"} in ${monthText}`
            }
            text={
              site.loadError
                ? "Without it the breakdown and what the site recorded against it cannot be shown. Go back and try again."
                : !item
                  ? "It may have been taken off the BOQ, or the link is out of date. Go back to Site targets and pick an item."
                  : "An item can be broken down once Projections plan work for it in the month: its projection for the month is the target the breakdown divides."
            }
          />
          <div className="-mt-6 flex justify-center pb-6">
            <Button type="button" variant="outline" size="sm" onClick={onBack}>
              <ArrowLeft className="mr-1.5 h-4 w-4" aria-hidden="true" />
              Back to Site targets
            </Button>
          </div>
        </DprReportCard>
      </div>
    );
  }

  // Keyed by the stored breakdown: after a save (or a clear) the form starts again from what is stored.
  const storedKey = `${month}~${item.id}~${fingerprint(storedNodes.map(toDraft))}`;
  return (
    <BreakdownForm
      key={storedKey}
      target={target}
      storedNodes={storedNodes}
      month={month}
      settings={settings}
      decimalsFor={decimalsFor}
      progress={progress}
      canBreakDown={canBreakDown}
      onSavePlan={onSavePlan}
      onDeletePlan={onDeletePlan}
      onBack={onBack}
    />
  );
}

function BackButton({ onBack }: { onBack: () => void }) {
  return (
    <div className="flex min-w-0 items-center">
      <Button type="button" variant="ghost" size="sm" className="-ml-2 h-8 rounded-[10px] px-2.5 font-bold" onClick={onBack}>
        <ArrowLeft className="mr-1.5 h-4 w-4" aria-hidden="true" />
        All site targets
      </Button>
    </div>
  );
}

function BreakdownForm({
  target,
  storedNodes,
  month,
  settings,
  decimalsFor,
  progress,
  canBreakDown,
  onSavePlan,
  onDeletePlan,
  onBack,
}: {
  target: DprSiteTarget<DprBoqItem>;
  /** The breakdown in force (its own or carried over), per unit of each parent. */
  storedNodes: readonly DprSiteNode[];
  month: string;
  settings: Pick<DprSettings, "wholeNumberUnits">;
  decimalsFor: (unit: string) => number;
  /** Counted site progress, and which sub-items anything is recorded against. */
  progress: DprSiteProgressIndex;
  canBreakDown: boolean;
  onSavePlan: (request: DprSitePlanSaveRequest) => Promise<boolean>;
  onDeletePlan: (request: DprSitePlanClearRequest) => Promise<boolean>;
  onBack: () => void;
}) {
  const { item } = target;
  const [drafts, setDrafts] = useState<NodeDraft[]>(() => storedNodes.map(toDraft));
  const [baseline] = useState(() => fingerprint(storedNodes.map(toDraft)));
  const [saving, setSaving] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  /** A row just added: its description box takes the focus once it is on screen. */
  const focusId = useRef<string | null>(null);

  const unit = item.unit || "";
  const decimals = decimalsFor(unit);
  const fmt = (value: number) => formatQtyAt(value, decimals);
  /** A figure in a sub-item's own unit, at that unit's precision. */
  const fmtIn = (value: number, nodeUnit: string) => formatQtyAt(value, decimalsFor(nodeUnit));
  const monthRange = useMemo(() => dprMonthRange(month), [month]);
  /** Sub-items the site recorded against this month: they can be neither deleted nor split. */
  const recordedThisMonth = useMemo(() => progress.recordedNodesIn(monthRange), [progress, monthRange]);
  const monthText = formatDprMonth(month);
  const itemSlNo = item.boqSlNo || item.erpSlNo || "";

  const nodes = useMemo(() => drafts.map(toNode), [drafts]);
  // Each sub-item's unit (its own or its parent's), its share, and its quantity per unit of the item.
  const tree = useMemo(() => buildDprSiteTree(nodes, unit), [nodes, unit]);
  const draftById = useMemo(() => new Map(drafts.map((draft) => [draft.id, draft])), [drafts]);
  /** Done this month per sub-item, in its unit: a leaf's own, a parent's followed from its children. */
  const doneByNode = useMemo(
    () => dprSiteRollUp(tree, (node) => progress.line(dprSiteLineKey(item.id, node.id), monthRange)),
    [tree, progress, item.id, monthRange],
  );
  /** Done this month on the item, in its unit, by the breakdown as it stands on screen. */
  const itemDone = useMemo(
    () => dprSiteDoneInItemUnit(tree, progress.nodes(item.id, monthRange)),
    [tree, progress, item.id, monthRange],
  );
  /** Recorded on the item itself this month — before it had a breakdown. */
  const directDone = progress.line(dprSiteLineKey(item.id, ""), monthRange);

  const check = useMemo(
    () =>
      checkDprSitePlan({
        nodes,
        target: target.target,
        item,
        month,
        settings,
        recorded: recordedThisMonth,
        stored: storedNodes,
        itemDone: directDone,
      }),
    [nodes, target.target, item, month, settings, recordedThisMonth, storedNodes, directDone],
  );
  const dirty = fingerprint(drafts) !== baseline;
  const editing = canBreakDown && dirty;
  const slNoWidth = Math.max(40, Math.min(96, 16 + Math.ceil(Math.max(0, ...tree.ordered.map((node) => node.slNo.length)) * 7.4)));

  /** It, or any sub-item under it, has site progress recorded: it stays. */
  const holdsProgress = (id: string) =>
    recordedThisMonth.has(id) || dprSiteDescendantIds(tree, id).some((child) => recordedThisMonth.has(child));
  const canClear = canBreakDown && storedNodes.length > 0 && storedNodes.every((node) => !recordedThisMonth.has(node.id));
  /** The unit a sub-item's quantity is per one of: its parent's (the item's at the top). */
  const parentUnitOf = (parentId: string | null) => (parentId ? (tree.nodes.get(parentId)?.unit ?? unit) : unit);

  useEffect(() => {
    const id = focusId.current;
    if (!id) return;
    focusId.current = null;
    document.getElementById(`site-node-description-${id}`)?.focus();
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
    setDrafts((previous) => {
      const order = previous
        .filter((draft) => (draft.parentId ?? null) === parentId)
        .reduce((highest, draft) => Math.max(highest, draft.order), -1);
      return [...previous, { id, parentId, description: "", qty: "", unit: "", share: "", order: order + 1 }];
    });
  };
  const removeNode = (id: string) => {
    const gone = new Set([id, ...dprSiteDescendantIds(tree, id)]);
    setDrafts((previous) => previous.filter((draft) => !gone.has(draft.id)));
  };
  const editNode = (id: string, patch: Partial<NodeDraft>) =>
    setDrafts((previous) => previous.map((draft) => (draft.id === id ? { ...draft, ...patch } : draft)));
  const undoChanges = () => setDrafts(storedNodes.map(toDraft));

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
    const saved: DprSiteNode[] = tree.ordered.map((node) => {
      const siblings = node.parentId ? (tree.nodes.get(node.parentId)?.children ?? []) : tree.roots;
      return {
        id: node.id,
        parentId: node.parentId,
        description: node.description.trim(),
        // A parent left blank stays blank, so it keeps covering all of its parent.
        qty: node.qtyAuto ? 0 : node.qty,
        // The unit as typed: blank keeps following the parent's.
        unit: draftById.get(node.id)?.unit.trim() ?? "",
        // The share as typed: blank keeps being worked out.
        share: node.share,
        order: Math.max(0, siblings.findIndex((sibling) => sibling.id === node.id)),
      };
    });
    try {
      // Saved, the page stays: the stored breakdown comes back through the reload and the form,
      // keyed by it, starts again from it.
      await onSavePlan({
        draft: { month, scope: item.scope, boqItemId: item.id, nodes: saved },
        existing: target.ownPlan ?? null,
      });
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
        text: "View only. Changing a breakdown needs the Break Down action on Site progress.",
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
            text: `${target.inheritedFrom ? `Carried over from ${formatDprMonth(target.inheritedFrom)}.` : "Saved."} The site records against the ${tree.leaves.length} lowest sub-item${tree.leaves.length === 1 ? "" : "s"}.`,
          }
        : {
            tone: "border-slate-200 bg-slate-50 text-slate-700",
            icon: Split,
            colours: ["#c4b5fd", "#7c3aed"] as const,
            text: `Not broken down for ${monthText}: the site records against ${itemSlNo || "the item"} itself.`,
          };

  return (
    <div className="min-w-0 space-y-4">
      <BackButton onBack={requestBack} />

      {/* The item, its target for the month, and where the site stands on it. */}
      <section className="space-y-3">
        <div className="flex min-w-0 flex-wrap items-start gap-x-3 gap-y-2 rounded-2xl border border-border/60 bg-card px-4 py-3 shadow-sm">
          <DprSlNoPill slNo={itemSlNo} seed={item.id} className="mt-0.5 shrink-0" />
          <span className="min-w-0 flex-1 basis-[14rem] text-sm font-semibold" title={breakdownTitle(item)}>
            {item.description || "BOQ item"}
          </span>
          <span className="flex shrink-0 items-center gap-2">
            <StatusBadge status={item.scope} tone={dprScopeTone(item.scope)} />
            <span className="text-xs text-muted-foreground" title="Unit">
              {unit || "—"}
            </span>
          </span>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <DprFigureTile
            icon={Target}
            colours={["#8b5cf6", "#6d28d9"]}
            label="Target"
            value={<QtyValue value={fmt(target.target)} unit={unit} />}
            detail={`From Projections for ${monthText}`}
          />
          <DprFigureTile
            icon={Split}
            colours={["#10b981", "#047857"]}
            label="Sub-items"
            value={tree.ordered.length}
            detail={
              tree.ordered.length === 0
                ? "Not broken down: the site records against the item"
                : `The site records against ${tree.leaves.length}`
            }
          />
          <DprFigureTile
            icon={HardHat}
            colours={["#22d3ee", "#0891b2"]}
            label="Done this month"
            value={<QtyValue value={fmt(itemDone)} unit={unit} />}
            detail="Submitted, approved or pushed site entries, followed up from the sub-items"
          />
        </div>
      </section>

      {target.inheritedFrom ? (
        <DprReportCallout
          tone="info"
          title={`Carried over from ${formatDprMonth(target.inheritedFrom)}`}
        >
          {itemSlNo || "This item"} was broken down in {formatDprMonth(target.inheritedFrom)}, so {monthText} uses the same
          sub-items and the site records against them already — no need to break it down again. Change it here to adjust it
          for {monthText} on; {formatDprMonth(target.inheritedFrom)} keeps its own.
        </DprReportCallout>
      ) : null}

      {/* The breakdown: one row per sub-item, indented under its parent. */}
      <DprReportCard
        icon={ListTree}
        colours={BREAKDOWN_COLOURS}
        title="Sub-items"
        subtitle={
          tree.ordered.length === 0
            ? `Not broken down for ${monthText}`
            : `${tree.ordered.length} sub-item${tree.ordered.length === 1 ? "" : "s"} · the site records against ${tree.leaves.length}`
        }
        aside={
          <InfoTip label="About sub-items">
            Enter each sub-item&apos;s quantity for ONE unit of its parent, not for the whole month: for a 100 m road, what 1 m
            takes — four layers at 1 m each, kerb 2 m, excavation 0.45 Cum. A sub-item takes its parent&apos;s unit unless you
            give it its own. A sub-item with sub-items of its own can be left blank: it then covers all of its parent (1 per
            unit), and only the sub-items under it need quantities. &quot;This month&quot; is what that comes to on the
            month&apos;s target, so it follows the target by itself. The site enters only the lowest sub-items, and every parent
            follows its children by their share: type a share % to weigh one more than another (bitumen 40%, earthwork 20%…).
            Blank shares are worked out — sub-items in the parent&apos;s unit by quantity (parts add up, stages covering all of
            it count equally), others equally — and split whatever the typed ones leave. Shares under one parent can be at most
            100% together. Numbered 1, 1.1, 1.1.1, up to {DPR_SITE_MAX_DEPTH} levels. A lock marks a sub-item the site recorded
            against this month: it cannot be deleted, split or given another unit.
          </InfoTip>
        }
      >
        <div className="min-w-0 overflow-x-auto">
          {tree.ordered.length === 0 ? (
            <div className="space-y-3 px-4 py-10 text-center">
              <p className="text-sm font-semibold">Not broken down for {monthText}</p>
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
              {/* One line per sub-item from xl up, where the columns fit; below that each wraps onto two. */}
              <div className="hidden items-center gap-3 border-b border-border/60 bg-muted/40 px-4 py-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground xl:flex">
                <span className="min-w-0 flex-1">Sub-item</span>
                <span className="w-44 shrink-0 text-right" title="Its quantity for one unit of its parent">
                  Per 1 unit of parent
                </span>
                <span className="w-24 shrink-0" title="Its own unit; blank uses its parent's">
                  Unit
                </span>
                <span className="w-24 shrink-0 text-right" title="Its share of its parent's progress; blank is worked out">
                  Share
                </span>
                <span className="w-28 shrink-0 text-right" title="What it comes to on this month's target">
                  This month
                </span>
                <span className="w-28 shrink-0 text-right" title="Site progress this month, counted — a parent followed from its sub-items">
                  Done this month
                </span>
                {canBreakDown ? <span className="w-[76px] shrink-0" /> : null}
              </div>
              <ul>
                {tree.ordered.map((node) => {
                  const draft = draftById.get(node.id);
                  const recorded = recordedThisMonth.has(node.id);
                  const kept = holdsProgress(node.id);
                  /** What its quantity is per one of: its parent's unit (the item's at the top). */
                  const parentUnit = parentUnitOf(node.parentId);
                  /** What it comes to on this month's target, in its own unit. */
                  const monthQty = target.target * node.perItemUnit;
                  /** Its share of its parent in force, typed or worked out: "33.33%". */
                  const shareText = `${formatQtyAt(node.weight * 100, 2)}%`;
                  const atDepthLimit = node.depth >= DPR_SITE_MAX_DEPTH;
                  const addTitle = recorded
                    ? "Site progress is recorded against it this month, so it cannot be split. Add the new work beside it instead."
                    : atDepthLimit
                      ? `Sub-items go at most ${DPR_SITE_MAX_DEPTH} levels below the BOQ item.`
                      : `Add a sub-item under ${node.slNo}`;
                  const deleteTitle = kept
                    ? "Site progress is recorded this month against it, or a sub-item under it, so it cannot be deleted."
                    : node.isLeaf
                      ? `Delete ${node.slNo}`
                      : `Delete ${node.slNo} and every sub-item under it`;
                  return (
                    <li
                      key={node.id}
                      className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-border/60 px-4 py-2 last:border-b-0 xl:flex-nowrap"
                    >
                      <div
                        className="flex min-w-0 basis-full items-center gap-1.5 xl:basis-0 xl:flex-1"
                        style={node.depth > 1 ? { paddingLeft: (node.depth - 1) * 20 } : undefined}
                      >
                        {node.depth > 1 ? (
                          <CornerDownRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                        ) : null}
                        <span
                          className="shrink-0 rounded-md bg-violet-50 px-1.5 py-0.5 text-center text-[11px] font-extrabold tabular-nums text-violet-700"
                          style={{ minWidth: slNoWidth }}
                        >
                          {node.slNo}
                        </span>
                        {canBreakDown ? (
                          <Input
                            id={`site-node-description-${node.id}`}
                            aria-label={`Sub-item ${node.slNo}: description`}
                            placeholder="Tower, layer or activity"
                            value={draft?.description ?? ""}
                            maxLength={120}
                            className="h-9 min-w-0 flex-1"
                            onChange={(event) => editNode(node.id, { description: event.target.value })}
                          />
                        ) : (
                          <span className="min-w-0 flex-1 truncate text-sm" title={node.description}>
                            {node.description || "—"}
                          </span>
                        )}
                        {recorded ? (
                          <span title="Site progress is recorded against it this month" className="shrink-0">
                            <Lock className="h-3.5 w-3.5 text-muted-foreground" aria-label="Site progress recorded" />
                          </span>
                        ) : null}
                      </div>
                      {/* Its quantity for ONE unit of its parent — "per m" of a road, not the road's 100 m. A
                          parent left blank in its parent's unit covers all of it: 1 shows as the hint. */}
                      <div
                        className="flex w-44 shrink-0 items-center gap-1.5"
                        title={node.qtyAuto ? `Left blank: it covers all of its parent — 1 per ${parentUnit || "unit"}` : undefined}
                      >
                        {canBreakDown ? (
                          <Input
                            aria-label={`Sub-item ${node.slNo}: quantity per 1 ${parentUnit || "unit"} of its parent${node.qtyAuto ? " (blank: all of it)" : ""}`}
                            inputMode="decimal"
                            placeholder={node.qtyAuto ? "1" : "0"}
                            value={draft?.qty ?? ""}
                            className="h-9 min-w-0 flex-1 text-right tabular-nums"
                            onChange={(event) => editNode(node.id, { qty: event.target.value })}
                          />
                        ) : (
                          <span className="min-w-0 flex-1 text-right text-sm tabular-nums">
                            {formatQtyAt(node.qty, PER_UNIT_DECIMALS)}
                          </span>
                        )}
                        <span
                          className="w-[4.5rem] shrink-0 truncate text-xs text-muted-foreground"
                          title={`Per 1 ${parentUnit || "unit"} of ${node.parentId ? "the sub-item above" : "the BOQ item"}`}
                        >
                          per {parentUnit || "unit"}
                        </span>
                      </div>
                      <div className="w-24 shrink-0">
                        {canBreakDown ? (
                          <Input
                            aria-label={`Sub-item ${node.slNo}: its unit (blank uses ${parentUnit || "its parent's"})`}
                            placeholder={parentUnit || "Unit"}
                            value={draft?.unit ?? ""}
                            maxLength={20}
                            className="h-9 min-w-0"
                            onChange={(event) => editNode(node.id, { unit: event.target.value })}
                          />
                        ) : (
                          <span className="block truncate text-sm text-muted-foreground" title={node.unit}>
                            {node.unit || "—"}
                          </span>
                        )}
                      </div>
                      {/* Its share of its parent's progress: typed, or worked out (shown as the hint). */}
                      <div
                        className="flex w-24 shrink-0 items-center justify-end gap-1"
                        title={
                          node.share === null
                            ? `Worked out: ${shareText} of ${node.parentId ? "the sub-item above" : "the BOQ item"}. Type a share to set it.`
                            : `${shareText} of ${node.parentId ? "the sub-item above" : "the BOQ item"}`
                        }
                      >
                        <span className="mr-auto text-xs text-muted-foreground xl:hidden">Share</span>
                        {canBreakDown ? (
                          <Input
                            aria-label={`Sub-item ${node.slNo}: share of its parent, in percent (blank: ${shareText}, worked out)`}
                            inputMode="decimal"
                            placeholder={formatQtyAt(node.weight * 100, 2)}
                            value={draft?.share ?? ""}
                            className="h-9 w-14 min-w-0 px-2 text-right tabular-nums"
                            onChange={(event) => editNode(node.id, { share: event.target.value })}
                          />
                        ) : (
                          <span className={cn("text-right text-sm tabular-nums", node.share === null && "text-muted-foreground")}>
                            {formatQtyAt(node.weight * 100, 2)}
                          </span>
                        )}
                        <span className="text-xs text-muted-foreground">%</span>
                      </div>
                      <div
                        className="shrink-0 text-right text-sm font-semibold tabular-nums xl:w-28"
                        title={`What it comes to on ${monthText}'s target of ${fmt(target.target)} ${unit}`}
                      >
                        {/* The column headings show from xl up; below that the figure names itself. */}
                        <span className="mr-1 text-xs font-normal text-muted-foreground xl:hidden">This month</span>
                        {fmtIn(monthQty, node.unit)}
                        <span className="ml-1 text-xs font-normal text-muted-foreground">{node.unit}</span>
                      </div>
                      <div
                        className="shrink-0 text-right text-sm tabular-nums xl:w-28"
                        title={node.isLeaf ? "Site progress this month" : "Followed from its sub-items"}
                      >
                        <span className="mr-1 text-xs text-muted-foreground xl:hidden">Done this month</span>
                        {fmtIn(doneByNode.get(node.id) ?? 0, node.unit)}
                      </div>
                      {canBreakDown ? (
                        <div className="ml-auto flex w-[76px] shrink-0 justify-end gap-1">
                          <span title={addTitle}>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              className="h-8 w-8"
                              aria-label={addTitle}
                              disabled={recorded || atDepthLimit}
                              onClick={() => addNode(node.id)}
                            >
                              <Plus className="h-4 w-4" aria-hidden="true" />
                            </Button>
                          </span>
                          <span title={deleteTitle}>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              className="h-8 w-8 text-rose-600 hover:text-rose-700"
                              aria-label={deleteTitle}
                              disabled={kept}
                              onClick={() => removeNode(node.id)}
                            >
                              <Trash2 className="h-4 w-4" aria-hidden="true" />
                            </Button>
                          </span>
                        </div>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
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
        warnings={check.warnings}
        errorTitle={canBreakDown ? "Fix these before saving" : "This breakdown needs fixing"}
        warningTitle={canBreakDown ? "Worth checking — these do not stop a save" : "Worth checking"}
      />

      {/* What the page holds now, and its actions, kept in reach at the foot of the screen. */}
      <div data-floating-nav="hide" className="sticky bottom-3 z-10 rounded-2xl bg-card shadow-lg">
        <div className={cn("flex flex-wrap items-center gap-3 rounded-2xl border px-3 py-3 font-bold sm:px-4", bar.tone)}>
          <DprGradientChip icon={bar.icon} colours={bar.colours} className="h-[34px] w-[34px] rounded-[11px]" iconClassName="h-4 w-4" />
          <span className="min-w-0 flex-1 basis-[12rem] text-sm">{bar.text}</span>
          <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
            {canClear && !dirty ? (
              <Button
                type="button"
                variant="outline"
                className="rounded-[11px] font-extrabold text-rose-700"
                disabled={saving}
                onClick={() => setConfirmClear(true)}
              >
                <Trash2 className="mr-2 h-4 w-4" aria-hidden="true" />
                Clear breakdown
              </Button>
            ) : null}
            {editing ? (
              <Button type="button" variant="outline" className="rounded-[11px] font-extrabold" disabled={saving} onClick={undoChanges}>
                Undo changes
              </Button>
            ) : null}
            <Button type="button" variant="outline" className="rounded-[11px] font-extrabold" disabled={saving} onClick={requestBack}>
              {editing ? "Cancel" : "Back to targets"}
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
                {saving ? "Saving…" : "Save breakdown"}
              </Button>
            ) : null}
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={confirmDiscard}
        onOpenChange={setConfirmDiscard}
        title="Leave without saving?"
        description="The breakdown has changes that are not saved. Leaving now keeps it as it was."
        confirmLabel="Discard changes"
        destructive
        onConfirm={() => {
          setConfirmDiscard(false);
          onBack();
        }}
      />
      <ConfirmDialog
        open={confirmClear}
        onOpenChange={setConfirmClear}
        title={`Clear the ${monthText} breakdown?`}
        description={`${itemSlNo || "This item"} has no breakdown from ${monthText} on, until it is broken down again, and the site records against the item itself. Earlier months keep theirs. Nothing has been recorded against these sub-items this month.`}
        confirmLabel="Clear breakdown"
        destructive
        onConfirm={async () => {
          const cleared = await onDeletePlan({ month, scope: item.scope, boqItemId: item.id });
          // Throwing keeps the confirm open for a retry; the failure was already reported.
          if (!cleared) throw new Error("The breakdown was not cleared.");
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
