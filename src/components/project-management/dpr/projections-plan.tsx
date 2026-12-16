"use client";

/**
 * Plan several lines — pick the period once, add the BOQ lines to plan ("Add projection" opens a
 * picker of the scope's lines), then fill a quantity against each. Only the lines picked are shown:
 * the planner opens empty rather than listing the whole BOQ. Copy previous period, Spread remaining
 * balance and Paste from Excel add the lines they fill. Every row is checked as it is typed (rules
 * P1–P6), so a save only ever writes rows that pass; saved lines leave the planner, and rows that
 * do not pass stay on screen with their messages.
 *
 * Each line carries its price (the user, 2026-12-08: "it must show price of the projection and
 * actual also"): its BOQ rate, the value of the work done to date and the value of the quantity
 * typed for the period — quantity × rate, as everywhere else in Daily Progress — and the save bar
 * totals them. A line with no rate shows "—" and is counted, never priced.
 */

import { useMemo, useState } from "react";
import Link from "next/link";
import {
  AlignJustify,
  Ban,
  CircleAlert,
  ClipboardPaste,
  Copy,
  ListEnd,
  ListPlus,
  Loader2,
  Pencil,
  Plus,
  Save,
  Search,
  Sigma,
  Table2,
  Target,
  TriangleAlert,
  X,
  type LucideIcon,
} from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import {
  DPR_BASE_PATH,
  DPR_SCOPES,
  daysInRange,
  type DprDistribution,
  type DprProjectionPeriod,
  type DprScope,
} from "@/lib/project-management-dpr";
import type { DprBreakdownNode } from "@/lib/project-management-dpr-breakdown";
import { dprColumnsShown } from "@/lib/project-management-dpr-columns";
import {
  DPR_DISTRIBUTIONS,
  DPR_DISTRIBUTION_LABELS,
  checkDprProjection,
  dprCalendar,
  isValidRange,
  parsePastedQuantities,
  previousPeriodRange,
  roundToDecimals,
  unplannedBalance,
  type DprCheckResult,
  type DprOverlapPolicy,
} from "@/lib/project-management-dpr-plan";
import type { DprBoqItem } from "@/components/project-management/dpr/use-dpr-data";
import {
  DPR_FIELD_ACCENTS,
  DprFieldLabel,
  DprMessages,
  DprPeriodPicker,
  defaultPeriodSelection,
  dprHref,
  formatDisplayDate,
  formatQtyAt,
  formatRangeCompact,
  dprPlanChoice,
  resolvePeriodRange,
  type DprPeriodSelection,
} from "@/components/project-management/dpr/dpr-shell";
import { DprReportCard, DprSlNoPill, dprSlNoColumnWidth } from "@/components/project-management/dpr/reports-parts";
import { DprIndentedText, breakdownTitle } from "@/components/project-management/dpr/dpr-indent";
import {
  SubItemDialog,
  addBlockersFor,
  type SubItemDialogRequest,
} from "@/components/project-management/dpr/breakdown-dialogs";
import { PasteQuantitiesDialog } from "@/components/project-management/dpr/projections-dialogs";
import { DprBoqLinePickerDialog } from "@/components/project-management/dpr/boq-line-picker-dialog";
import {
  candidateFor,
  createProjections,
  projectionTerms,
  readQtyText,
  worksOutAt,
  type NewProjection,
  type ProjectionsContext,
} from "@/components/project-management/dpr/projections-shared";
import {
  buildDprRateLookup,
  dprRateOf,
  dprUnpricedText,
  formatDprRate,
  formatDprValue,
  formatDprValueCompact,
} from "@/lib/project-management-dpr-values";
import { PmEmptyState } from "@/components/project-management/pm-shell";
import { InfoTip } from "@/components/shared/info-tip";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

interface PlanRow {
  qty: string;
  remarks: string;
}

const EMPTY_ROW: PlanRow = { qty: "", remarks: "" };

/** A row of the planner: a leaf, which takes a quantity, or a group heading over its sub-items. */
interface PlanDisplayRow {
  node: DprBreakdownNode;
  /** The leaf's plannable item; null for a group. */
  item: DprBoqItem | null;
}

/** A group's tooltip: the lines above it, then its own description. */
const nodeTitle = (node: DprBreakdownNode): string =>
  [
    ...node.ancestors.map((ancestor) => `${ancestor.slNo} ${ancestor.description}`.trim()),
    node.description,
  ].join(" › ");

/** Rounds down to a unit's precision, so a filled balance never overshoots it. */
const floorToDecimals = (value: number, decimals: number): number => {
  const scale = 10 ** decimals;
  return Math.floor(value * scale + 1e-9) / scale;
};

/** The planner's own field accents, beside the shared Scope / Period ones (Reports' filter bar look). */
const SPREAD_ACCENT: { colour: string; icon: LucideIcon } = { colour: "#0891b2", icon: AlignJustify };
const OVERLAP_ACCENT: { colour: string; icon: LucideIcon } = { colour: "#e11d48", icon: Ban };
/** A box's coloured 3px left edge, as the decorated filter bar draws them. */
const edge = (colour: string) => ({ borderLeftWidth: 3, borderLeftColor: colour });

/** The planner's fixed columns and their widths (px), after the SL No and the line, in order. */
const PLAN_FIXED_COLUMNS: ReadonlyArray<readonly [string, number]> = [
  ["unit", 76],
  ["qty", 88],
  ["rate", 100],
  ["done", 76],
  ["valueDone", 116],
  ["balance", 140],
  ["planned", 92],
  ["plan", 160],
  ["worksOut", 142],
  ["planValue", 128],
  ["remarks", 124],
  ["actions", 112],
];

/** A white-text gradient button (the mock-up's `.gb`), for the planner's actions and Save. */
const gradientButton = (from: string, to: string) => ({
  backgroundImage: `linear-gradient(135deg, ${from}, ${to})`,
  boxShadow: `0 8px 16px -10px ${to}`,
});
const GRADIENT_BUTTON =
  "keep-light h-9 rounded-[11px] border-0 px-3.5 text-[12.5px] font-extrabold text-white hover:brightness-105 disabled:opacity-50";

/** The per-day figure on its own — "0.467", or "1 to 2" for a whole-number unit. */
const perDayFigure = (qty: number, decimals: number, workingDays: number): string => {
  const perDay = qty / workingDays;
  return decimals === 0 && perDay % 1 !== 0
    ? `${Math.floor(perDay)} to ${Math.ceil(perDay)}`
    : formatQtyAt(perDay, 3);
};

export function ProjectionPlanner({
  context,
  pickerOpen,
  onPickerOpenChange,
}: {
  context: ProjectionsContext;
  /** The line picker, when the page opens it (Add projection on the list); else the planner's own. */
  pickerOpen?: boolean;
  onPickerOpenChange?: (open: boolean) => void;
}) {
  const { toast } = useToast();
  const { data, actuals, today, canEdit } = context;
  const terms = projectionTerms(data);
  /** Prices: the register carries money (the site's own items do not). */
  const showValues = terms.values;
  /** The planner's columns (Settings › Columns, "projection-planner"); the value ones only where there is money. */
  const columnShown = dprColumnsShown(data.settings.hiddenColumns, "projection-planner");
  const col = (id: string) => (id === "rate" || id === "valueDone" || id === "planValue" ? showValues && columnShown(id) : columnShown(id));
  const rates = useMemo(() => buildDprRateLookup(data.boqItems), [data.boqItems]);

  const [scope, setScope] = useState<DprScope>("Civil");
  const [period, setPeriod] = useState<DprPeriodSelection>(() => defaultPeriodSelection("Week"));
  const [distribution, setDistribution] = useState<DprDistribution>("even");
  const [policy, setPolicy] = useState<DprOverlapPolicy>("block");
  const [rows, setRows] = useState<Record<string, PlanRow>>({});
  /** The BOQ lines picked to plan, per scope, in the order they were added. */
  const [picked, setPicked] = useState<Partial<Record<DprScope, string[]>>>({});
  const [ownPickerOpen, setOwnPickerOpen] = useState(false);
  const isPickerOpen = pickerOpen ?? ownPickerOpen;
  const setIsPickerOpen = onPickerOpenChange ?? setOwnPickerOpen;
  const [filter, setFilter] = useState("");
  const [isPasteOpen, setIsPasteOpen] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  /** The add / edit sub-item dialog, opened from a row's actions. */
  const [subItemRequest, setSubItemRequest] = useState<SubItemDialogRequest | null>(null);

  const range = useMemo(() => resolvePeriodRange(period), [period]);
  const rangeOk = isValidRange(range);
  const periodType: DprProjectionPeriod = dprPlanChoice(period.choice);
  const workingDays = useMemo(
    () => (rangeOk ? dprCalendar(data.settings).workingDays(range.startDate, range.endDate).length : 0),
    [data.settings, range, rangeOk],
  );

  const scopeItems = useMemo(
    () => data.boqItems.filter((item) => item.scope === scope),
    [data.boqItems, scope],
  );
  const itemById = useMemo(() => new Map(scopeItems.map((item) => [item.id, item])), [scopeItems]);
  const pickedIds = useMemo(() => picked[scope] ?? [], [picked, scope]);
  /**
   * The picked lines as plannable leaves, in the order they were added. A line picked and then split
   * into sub-items stands for the leaves under it.
   */
  const pickedItems = useMemo(() => {
    const seen = new Set<string>();
    const list: DprBoqItem[] = [];
    for (const id of pickedIds) {
      const node = data.breakdown.nodes.get(id);
      const leafIds = node && !node.isLeaf ? data.breakdown.leavesUnder(id).map((leaf) => leaf.id) : [id];
      for (const leafId of leafIds) {
        const item = itemById.get(leafId);
        if (!item || seen.has(leafId)) continue;
        seen.add(leafId);
        list.push(item);
      }
    }
    return list;
  }, [pickedIds, itemById, data.breakdown]);
  const pickedSet = useMemo(() => new Set(pickedItems.map((item) => item.id)), [pickedItems]);

  /** Add lines to the plan (once each), keeping the order they arrive in. */
  const pick = (ids: readonly string[]) =>
    setPicked((previous) => {
      const current = previous[scope] ?? [];
      const known = new Set(current);
      return { ...previous, [scope]: [...current, ...ids.filter((id) => !known.has(id))] };
    });
  /**
   * Take lines off the plan, with whatever was typed against them. Read from the latest picks (a
   * save may finish after more lines were added), and for the scope given — the one a save began in.
   */
  const unpick = (ids: readonly string[], forScope: DprScope = scope) => {
    const gone = new Set(ids);
    setPicked((previous) => {
      const kept: string[] = [];
      for (const id of previous[forScope] ?? []) {
        // A line split into sub-items since it was picked stands for its leaves.
        const node = data.breakdown.nodes.get(id);
        const leafIds = node && !node.isLeaf ? data.breakdown.leavesUnder(id).map((leaf) => leaf.id) : [id];
        for (const leafId of leafIds) if (!gone.has(leafId) && !kept.includes(leafId)) kept.push(leafId);
      }
      return { ...previous, [forScope]: kept };
    });
    setRows((previous) => {
      const next = { ...previous };
      for (const id of ids) delete next[id];
      return next;
    });
  };

  /** The scope's plannable lines not picked yet, in breakdown order — what the picker offers. */
  const pickable = useMemo(
    () =>
      data.breakdown.ordered
        .filter((node) => node.scope === scope && node.isLeaf && !pickedSet.has(node.id))
        .map((node) => itemById.get(node.id))
        .filter((item): item is DprBoqItem => Boolean(item)),
    [data.breakdown, scope, pickedSet, itemById],
  );
  /** The scope's BOQ rows with no quantity, read as headings — offered behind the picker's switch. */
  const pickableHeadings = useMemo(
    () => (data.boqHeadings ?? []).filter((item) => item.scope === scope),
    [data.boqHeadings, scope],
  );

  /**
   * The rows in breakdown order: the picked lines, each under the lines above it as read-only
   * headings (so a sub-item reads in context); only leaves take a quantity. A filter narrows the
   * picked rows, keeping the lines above a match.
   */
  const displayRows = useMemo<PlanDisplayRow[]>(() => {
    const { breakdown } = data;
    const shown = new Set<string>();
    for (const id of pickedSet) {
      shown.add(id);
      for (let parentId = breakdown.nodes.get(id)?.parentId ?? null; parentId; parentId = breakdown.nodes.get(parentId)?.parentId ?? null) {
        shown.add(parentId);
      }
    }
    const inScope = breakdown.ordered.filter((node) => node.scope === scope && shown.has(node.id));
    const needle = filter.trim().toLowerCase();
    let visible: Set<string> | null = null;
    if (needle) {
      visible = new Set<string>();
      for (const node of inScope) {
        if (!node.isLeaf) continue;
        const words = [node.slNo, node.erpSlNo ?? "", node.description, ...node.ancestors.map((a) => `${a.slNo} ${a.description}`)];
        if (!words.join(" ").toLowerCase().includes(needle)) continue;
        visible.add(node.id);
        for (let parentId = node.parentId; parentId; parentId = breakdown.nodes.get(parentId)?.parentId ?? null) {
          visible.add(parentId);
        }
      }
    }
    return inScope
      .filter((node) => !visible || visible.has(node.id))
      .map((node) => ({ node, item: node.isLeaf ? (itemById.get(node.id) ?? null) : null }))
      .filter((row) => !row.node.isLeaf || row.item !== null);
  }, [data, scope, filter, pickedSet, itemById]);

  /** Done and planned rolled up to every group, in the group's own unit. */
  const rolledDone = useMemo(
    () => data.breakdown.rollUp((id) => actuals.total(id)),
    [data.breakdown, actuals],
  );
  const rolledPlanned = useMemo(
    () =>
      rangeOk
        ? data.breakdown.rollUp((id) => data.plan.qtyInRange(id, range))
        : new Map<string, number>(),
    [data.breakdown, data.plan, range, rangeOk],
  );

  /** Why a sub-item cannot be added under a row (depth limit, records already booked), if it can't. */
  const addBlockers = useMemo(() => {
    const blockers = new Map<string, string[]>();
    for (const row of displayRows) blockers.set(row.node.id, addBlockersFor(row.node, data));
    return blockers;
  }, [displayRows, data]);

  const rowOf = (id: string): PlanRow => rows[id] ?? EMPTY_ROW;
  const setRow = (id: string, patch: Partial<PlanRow>) =>
    setRows((previous) => ({ ...previous, [id]: { ...(previous[id] ?? EMPTY_ROW), ...patch } }));

  const candidateOf = (item: DprBoqItem, qty: number) =>
    candidateFor({
      item,
      periodType,
      startDate: range.startDate,
      endDate: range.endDate,
      qty,
      distribution,
    });

  /** Live checks for every row with something typed in it. */
  const checks = useMemo(() => {
    const results = new Map<string, DprCheckResult>();
    for (const item of pickedItems) {
      const text = rows[item.id]?.qty ?? "";
      if (!text.trim()) continue;
      const qty = readQtyText(text);
      results.set(
        item.id,
        checkDprProjection({
          candidate: candidateFor({
            item,
            periodType,
            startDate: range.startDate,
            endDate: range.endDate,
            qty: qty !== null && Number.isFinite(qty) ? qty : 0,
            distribution,
          }),
          item: { unit: item.unit, boqQty: item.boqQty },
          targets: data.targets,
          actuals,
          settings: data.settings,
          projectDates: data.projectDates,
          today,
          overlapPolicy: policy,
        }),
      );
    }
    return results;
  }, [pickedItems, rows, periodType, range, distribution, data, actuals, today, policy]);

  const filledCount = pickedItems.filter((item) => (rows[item.id]?.qty ?? "").trim()).length;

  /**
   * The picked lines in money: what is typed for the period, and the work done to date on them —
   * quantity × the BOQ rate. Lines with no rate are counted, never priced.
   */
  const valueTotals = useMemo(() => {
    let plan = 0;
    let done = 0;
    let unpriced = 0;
    let typed = 0;
    for (const item of pickedItems) {
      const rate = dprRateOf(rates, item.id);
      const qty = readQtyText(rows[item.id]?.qty ?? "");
      const hasQty = qty !== null && Number.isFinite(qty) && qty > 0;
      if (hasQty) typed += 1;
      if (rate === null) {
        unpriced += 1;
        continue;
      }
      done += actuals.total(item.id) * rate;
      if (hasQty) plan += (qty as number) * rate;
    }
    return { plan, done, unpriced, typed };
  }, [pickedItems, rates, rows, actuals]);
  const blockedCount = [...checks.values()].filter((check) => check.errors.length > 0).length;

  /** Each row's problems, named by its BOQ number, for the list above the table. */
  const problemRows = useMemo(() => {
    const slOf = new Map(scopeItems.map((item) => [item.id, item.boqSlNo || item.erpSlNo || "A line"]));
    return [...checks]
      .filter(([, check]) => check.errors.length > 0 || check.warnings.length > 0)
      .map(([id, check]) => ({
        errors: check.errors.map((message) => `${slOf.get(id)}: ${message}`),
        warnings: check.warnings.map((message) => `${slOf.get(id)}: ${message}`),
      }));
  }, [checks, scopeItems]);

  const copyPrevious = () => {
    if (!rangeOk) {
      toast({ title: "Pick a valid period first", variant: "destructive" });
      return;
    }
    const previous = previousPeriodRange(periodType, range);
    let copied = 0;
    const next = { ...rows };
    const added: string[] = [];
    for (const item of scopeItems) {
      const qty = roundToDecimals(data.plan.qtyInRange(item.id, previous), data.decimalsFor(item.unit));
      if (qty <= 0) continue;
      next[item.id] = { ...(next[item.id] ?? EMPTY_ROW), qty: String(qty) };
      added.push(item.id);
      copied += 1;
    }
    setRows(next);
    pick(added);
    toast({
      title: copied
        ? `Copied ${copied} line${copied === 1 ? "" : "s"}`
        : "Nothing was planned in the previous period",
      description: `${formatDisplayDate(previous.startDate)} – ${formatDisplayDate(previous.endDate)}`,
    });
  };

  const spreadBalance = () => {
    let filled = 0;
    let noQuantity = 0;
    const next = { ...rows };
    const added: string[] = [];
    // The lines picked; with none picked yet, every line of the scope with a balance left.
    for (const item of pickedItems.length > 0 ? pickedItems : scopeItems) {
      const balance = unplannedBalance({ item, plan: data.plan, actuals, settings: data.settings, today });
      if (balance === null) {
        noQuantity += 1;
        continue;
      }
      const qty = floorToDecimals(balance, data.decimalsFor(item.unit));
      if (qty <= 0) continue;
      next[item.id] = { ...(next[item.id] ?? EMPTY_ROW), qty: String(qty) };
      added.push(item.id);
      filled += 1;
    }
    setRows(next);
    pick(added);
    toast({
      title: filled
        ? `Filled the unplanned balance on ${filled} line${filled === 1 ? "" : "s"}`
        : "Nothing is left to plan",
      description:
        noQuantity > 0
          ? `${noQuantity} line${noQuantity === 1 ? " has" : "s have"} no ${terms.quantity}, so no balance.`
          : undefined,
    });
  };

  /** A line's whole unplanned balance, at its unit's precision — what its fill button types in. */
  const openBalanceOf = (item: DprBoqItem): number | null => {
    const balance = unplannedBalance({ item, plan: data.plan, actuals, settings: data.settings, today });
    if (balance === null) return null;
    const qty = floorToDecimals(balance, data.decimalsFor(item.unit));
    return qty > 0 ? qty : null;
  };

  const applyPaste = (text: string) => {
    const pasted = parsePastedQuantities(text);
    const next = { ...rows };
    const notFound: string[] = [];
    const added: string[] = [];
    let matched = 0;
    for (const { key, qty } of pasted) {
      const wanted = key.trim().toLowerCase();
      const item =
        scopeItems.find((candidate) => candidate.boqSlNo.trim().toLowerCase() === wanted) ??
        scopeItems.find((candidate) => (candidate.erpSlNo ?? "").trim().toLowerCase() === wanted);
      if (!item) {
        notFound.push(key);
        continue;
      }
      next[item.id] = { ...(next[item.id] ?? EMPTY_ROW), qty: String(qty) };
      added.push(item.id);
      matched += 1;
    }
    setRows(next);
    pick(added);
    toast({
      title: `${matched} matched${pasted.length === 0 ? " — no rows with a number were found" : ""}`,
      description: notFound.length
        ? `Not found in ${scope}: ${notFound.slice(0, 12).join(", ")}${notFound.length > 12 ? "…" : ""}`
        : undefined,
      variant: matched === 0 ? "destructive" : undefined,
    });
  };

  const handleSave = async () => {
    if (!canEdit) return;
    const toSave: NewProjection[] = [];
    let needAttention = 0;
    for (const item of pickedItems) {
      const row = rows[item.id];
      if (!row?.qty.trim()) continue;
      const check = checks.get(item.id);
      const qty = readQtyText(row.qty);
      if (!check || check.errors.length > 0 || qty === null || !Number.isFinite(qty)) {
        needAttention += 1;
        continue;
      }
      toSave.push({ candidate: candidateOf(item, qty), item, remarks: row.remarks });
    }
    if (toSave.length === 0) {
      toast({
        title: needAttention ? "Fix the highlighted rows first" : "Enter a quantity against at least one line",
        variant: needAttention ? "destructive" : undefined,
      });
      return;
    }
    setIsSaving(true);
    const savingScope = scope;
    try {
      await createProjections(context, toSave);
      // Saved lines are projections now: they leave the planner; the rest stay to be fixed.
      unpick(
        toSave.map(({ item }) => item.id),
        savingScope,
      );
      toast({
        title: `${toSave.length} projection${toSave.length === 1 ? "" : "s"} saved`,
        description: needAttention ? `${needAttention} need attention.` : undefined,
      });
      await data.reload();
    } catch (error) {
      console.error("Failed to save the projections:", error);
      toast({
        title: "Save failed",
        description: "The projections could not be saved.",
        variant: "destructive",
      });
    } finally {
      setIsSaving(false);
    }
  };

  const missingQuantities = pickedItems.filter((item) => !(item.boqQty > 0)).length;

  /** The planner's main action: pick the BOQ lines to plan for the period. */
  const addProjectionButton = (
    <Button
      size="sm"
      className={GRADIENT_BUTTON}
      style={gradientButton("#818cf8", "#4f46e5")}
      onClick={() => setIsPickerOpen(true)}
      disabled={!canEdit || scopeItems.length === 0}
    >
      <Plus className="mr-1.5 h-4 w-4" /> Add projection
    </Button>
  );

  return (
    <div className="space-y-4">
      <DprReportCard
        icon={Target}
        colours={["#93c5fd", "#2563eb"]}
        title={`Plan several ${terms.lines} for one period`}
        subtitle="Add the lines to plan, then type a quantity against each — the rest is worked out for you"
        aside={
          <>
            <InfoTip label="About planning several lines">
              Pick the period once, then Add projection to choose the {terms.lines} to plan — only the
              lines you pick are shown — and fill a quantity against each. Copy previous period,
              Spread remaining balance and Paste from Excel add the lines they fill. Reports spread
              each quantity over working days only, in the spread you choose.
            </InfoTip>
            {addProjectionButton}
            <Button
              size="sm"
              className={GRADIENT_BUTTON}
              style={gradientButton("#a78bfa", "#7c3aed")}
              onClick={copyPrevious}
              disabled={!canEdit}
            >
              <Copy className="mr-1.5 h-4 w-4" /> Copy previous period
            </Button>
            <Button
              size="sm"
              className={GRADIENT_BUTTON}
              style={gradientButton("#60a5fa", "#2563eb")}
              onClick={spreadBalance}
              disabled={!canEdit}
            >
              <Sigma className="mr-1.5 h-4 w-4" /> Spread remaining balance
            </Button>
            <Button
              size="sm"
              className={GRADIENT_BUTTON}
              style={gradientButton("#34d399", "#059669")}
              onClick={() => setIsPasteOpen(true)}
              disabled={!canEdit}
            >
              <ClipboardPaste className="mr-1.5 h-4 w-4" /> Paste from Excel
            </Button>
          </>
        }
      >
        <div className="px-4 pb-4 pt-3.5 sm:px-5">
          {/* Every control on one line at one height: every label is the same h-6 row, every box
              the density's control height. It wraps only on a narrow screen. */}
          <div className="flex flex-wrap items-end gap-3">
            <div className="min-w-[6.5rem] flex-[0.8] space-y-1.5">
              <DprFieldLabel htmlFor="plan-scope" accent={DPR_FIELD_ACCENTS.scope}>
                Scope
              </DprFieldLabel>
              <Select value={scope} onValueChange={(next) => setScope(next as DprScope)}>
                <SelectTrigger id="plan-scope" className="text-left" style={edge(DPR_FIELD_ACCENTS.scope.colour)}>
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
            <div className="min-w-[7.5rem] flex-[0.9] space-y-1.5">
              <DprFieldLabel htmlFor="plan-spread" accent={SPREAD_ACCENT}>
                Spread
              </DprFieldLabel>
              <Select value={distribution} onValueChange={(next) => setDistribution(next as DprDistribution)}>
                <SelectTrigger id="plan-spread" className="text-left" style={edge(SPREAD_ACCENT.colour)}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {DPR_DISTRIBUTIONS.map((option) => (
                    <SelectItem key={option} value={option}>
                      {DPR_DISTRIBUTION_LABELS[option]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="min-w-[11rem] flex-[1.3] space-y-1.5">
              {/* The same h-6 row as every other label, with its InfoTip beside it. */}
              <div className="flex h-6 items-center gap-1.5">
                <DprFieldLabel htmlFor="plan-policy" accent={OVERLAP_ACCENT}>
                  Overlap rule
                </DprFieldLabel>
                <InfoTip label="About the overlap rule">
                  What happens when a line already has a projection in these dates. Overlapping
                  projections are never added together: block the entry, or let the shorter period
                  own the shared days — a catch-up week inside a month replaces the month&apos;s
                  share of that week.
                </InfoTip>
              </div>
              <Select value={policy} onValueChange={(next) => setPolicy(next as DprOverlapPolicy)}>
                <SelectTrigger id="plan-policy" className="text-left" style={edge(OVERLAP_ACCENT.colour)}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="block">Block the entry</SelectItem>
                  <SelectItem value="finer">Shorter period takes those days</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <DprPeriodPicker value={period} onChange={setPeriod} settings={data.settings} inline decorated stepper />
          </div>
        </div>
      </DprReportCard>

      {!canEdit ? (
        <Card className="border-amber-500/40">
          <CardContent className="p-4 text-sm text-muted-foreground">
            You can read projections but not set them. Ask for {terms.editRight}.
          </CardContent>
        </Card>
      ) : null}

      <section className="min-w-0 overflow-hidden rounded-2xl border border-border/60 bg-card shadow-sm">
        {/* The period, how much of the scope is filled, the BOQ register, and the filter. */}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border/60 px-4 py-3 sm:px-5">
          <span
            className="whitespace-nowrap rounded-full border border-blue-200 bg-blue-50 px-2.5 py-0.5 text-[11px] font-extrabold tabular-nums text-blue-700"
            title={rangeOk ? `${formatDisplayDate(range.startDate)} – ${formatDisplayDate(range.endDate)}` : undefined}
          >
            {rangeOk
              ? `${formatDisplayDate(range.startDate)} – ${formatDisplayDate(range.endDate)} · ${daysInRange(
                  range.startDate,
                  range.endDate,
                )}d, ${workingDays} working`
              : "Pick a valid from and to date"}
          </span>
          <span
            className="h-2 w-40 shrink-0 overflow-hidden rounded-full bg-muted"
            role="progressbar"
            aria-label="Lines filled"
            aria-valuemin={0}
            aria-valuemax={pickedItems.length}
            aria-valuenow={filledCount}
          >
            <span
              className="block h-full rounded-full transition-[width] duration-200"
              style={{
                width: `${pickedItems.length > 0 ? Math.min(100, (filledCount / pickedItems.length) * 100) : 0}%`,
                backgroundImage: "linear-gradient(90deg, #60a5fa, #7c3aed)",
              }}
            />
          </span>
          <span className="whitespace-nowrap text-sm font-bold tabular-nums text-muted-foreground">
            {filledCount} of {pickedItems.length} line{pickedItems.length === 1 ? "" : "s"} filled
            {blockedCount > 0 ? (
              <span className="text-rose-600"> · {blockedCount} need attention</span>
            ) : null}
          </span>
          {terms.subItems ? (
          <span className="flex items-center gap-1.5">
            <InfoTip label="About sub-items">
              A BOQ line can be split into sub-items (and those into their own) with + — once
              split, it is planned on its sub-items, and its figures roll up. Manage the whole
              breakdown in BOQ register.
            </InfoTip>
            <Link
              href={dprHref(`${DPR_BASE_PATH}/boq`, data.mappingId)}
              className="inline-flex items-center gap-1.5 text-sm font-bold text-violet-600 underline-offset-2 hover:underline"
            >
              <Table2 className="h-4 w-4" aria-hidden="true" />
              Open BOQ register
            </Link>
          </span>
          ) : null}
          <div className="flex w-full items-center gap-2 sm:ml-auto sm:w-auto">
            {pickedItems.length > 0 ? (
              <div className="relative min-w-0 flex-1 sm:w-64 sm:flex-none">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  aria-label="Filter the lines picked"
                  placeholder="Filter the lines picked…"
                  className="h-9 rounded-[11px] pl-9 font-semibold"
                  value={filter}
                  onChange={(event) => setFilter(event.target.value)}
                />
              </div>
            ) : null}
            {addProjectionButton}
          </div>
        </div>

          {data.isLoading ? (
            <div className="space-y-2 p-4">
              {Array.from({ length: 4 }).map((_, index) => (
                <div key={index} className="h-12 animate-pulse rounded bg-muted/50" />
              ))}
            </div>
          ) : scopeItems.length === 0 ? (
            <PmEmptyState
              icon={Target}
              title={`No ${scope} ${terms.lines} on this project`}
              description={
                terms.subItems
                  ? `BOQ items are read as ${scope} when their Scope 2 column says so.`
                  : `Add the site's ${scope} items under Items first.`
              }
            />
          ) : pickedItems.length === 0 ? (
            <PmEmptyState
              icon={ListPlus}
              title={`No ${terms.lines} added yet`}
              description={`Add projection to choose the ${scope} lines to plan for this period. Only the lines you add are shown here.`}
              action={canEdit ? addProjectionButton : undefined}
            />
          ) : displayRows.length === 0 ? (
            <PmEmptyState icon={Search} title="No picked line matches the filter" />
          ) : (
            // One line per BOQ line, every cell single-line, and all of it inside the table: a
            // bounded height that scrolls under a pinned header, and a narrow screen scrolls the
            // table sideways in its own box. The description is cut to one line (full text on
            // hover). A row's problems are a marker beside its box and the first one in rose in
            // Works out at, listed in full above the table.
            <div>
              {problemRows.length > 0 ? (
                <div className="px-4 pt-3 sm:px-5">
                  <DprMessages
                    errors={problemRows.flatMap((row) => row.errors)}
                    warnings={problemRows.flatMap((row) => row.warnings)}
                    errorTitle="Fix these before saving"
                    warningTitle="Check these"
                  />
                </div>
              ) : null}
              <div className={cn(problemRows.length > 0 && "mt-3 border-t border-border/60")}>
                <TooltipProvider delayDuration={150}>
                  <Table
                    stickyHeader
                    containerClassName="max-h-[65vh]"
                    className="table-fixed"
                    // The fixed columns shown, the SL No taken as 72px, and 254px for the line.
                    style={{ minWidth: 326 + PLAN_FIXED_COLUMNS.reduce((sum, [id, width]) => sum + (col(id) ? width : 0), 0) }}
                  >
                    <colgroup>
                      {/* Wide enough for the longest SL No, so a sub-item's number is never cut short. */}
                      <col style={{ width: dprSlNoColumnWidth(displayRows.map(({ node }) => node.slNo)) }} />
                      <col />
                      {PLAN_FIXED_COLUMNS.filter(([id]) => col(id)).map(([id, width]) => (
                        <col key={id} style={{ width }} />
                      ))}
                    </colgroup>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="truncate">SL No</TableHead>
                        <TableHead className="truncate">{terms.Line}</TableHead>
                        {col("unit") ? <TableHead className="truncate">Unit</TableHead> : null}
                        {col("qty") ? <TableHead className="truncate text-right">{terms.qty}</TableHead> : null}
                        {col("rate") ? (
                          <TableHead className="truncate text-right" title="The BOQ rate per unit">
                            Rate
                          </TableHead>
                        ) : null}
                        {col("done") ? <TableHead className="truncate text-right">Done</TableHead> : null}
                        {col("valueDone") ? (
                          <TableHead className="truncate text-right" title="Work done to date × the rate">
                            Value done
                          </TableHead>
                        ) : null}
                        {col("balance") ? <TableHead className="truncate text-right">Balance</TableHead> : null}
                        {col("planned") ? (
                          <TableHead className="truncate text-right" title="Already planned in this period">
                            Planned
                          </TableHead>
                        ) : null}
                        <TableHead className="truncate text-right">Plan for this period</TableHead>
                        {col("worksOut") ? <TableHead className="truncate">Works out at</TableHead> : null}
                        {col("planValue") ? (
                          <TableHead className="truncate text-right" title="The quantity planned for this period × the rate">
                            Plan value
                          </TableHead>
                        ) : null}
                        <TableHead className="truncate">Remarks</TableHead>
                        <TableHead className="text-right">
                          <span className="sr-only">Actions</span>
                        </TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {displayRows.map(({ node, item }) => {
                        const blockers = addBlockers.get(node.id) ?? [];
                        const sl = node.slNo || "this line";
                        // A leaf's whole open balance, typed in by its fill button; a group has none.
                        const fillQty = item ? openBalanceOf(item) : null;
                        // Fill a leaf with its balance; add a sub-item under any row; edit one that
                        // already is a sub-item.
                        const actions = (
                          <TableCell className="py-1.5">
                            {canEdit ? (
                              <div className="flex items-center justify-end gap-1">
                                {item ? (
                                  <span
                                    className="inline-flex"
                                    title={
                                      fillQty === null
                                        ? "Nothing left to plan on this line"
                                        : `Plan the whole balance this period (${formatQtyAt(fillQty, data.decimalsFor(item.unit))} ${item.unit})`
                                    }
                                  >
                                    <Button
                                      type="button"
                                      size="icon"
                                      variant="outline"
                                      className="h-8 w-8 rounded-[10px] text-blue-600 hover:bg-blue-50"
                                      aria-label={`Plan the whole balance of ${sl} this period`}
                                      disabled={fillQty === null}
                                      onClick={() => fillQty !== null && setRow(item.id, { qty: String(fillQty) })}
                                    >
                                      <ListEnd className="h-4 w-4" />
                                    </Button>
                                  </span>
                                ) : null}
                                {/* A disabled button takes no pointer events, so its reason sits on a wrapper. */}
                                {terms.subItems ? (
                                <span
                                  className="inline-flex"
                                  title={blockers.length > 0 ? blockers.join(" ") : `Add a sub-item under ${sl}`}
                                >
                                  <Button
                                    type="button"
                                    size="icon"
                                    variant="ghost"
                                    className="h-8 w-8"
                                    aria-label={`Add a sub-item under ${sl}`}
                                    disabled={blockers.length > 0}
                                    onClick={() => setSubItemRequest({ mode: "add", parentId: node.id })}
                                  >
                                    <ListPlus className="h-4 w-4" />
                                  </Button>
                                </span>
                                ) : null}
                                {node.kind === "sub" ? (
                                  <Button
                                    type="button"
                                    size="icon"
                                    variant="ghost"
                                    className="h-8 w-8"
                                    aria-label={`Edit sub-item ${sl}`}
                                    title={`Edit sub-item ${sl}`}
                                    onClick={() => setSubItemRequest({ mode: "edit", id: node.id })}
                                  >
                                    <Pencil className="h-4 w-4" />
                                  </Button>
                                ) : null}
                                {item ? (
                                  <Button
                                    type="button"
                                    size="icon"
                                    variant="ghost"
                                    className="h-8 w-8 text-muted-foreground hover:text-rose-600"
                                    aria-label={`Take ${sl} off this plan`}
                                    title={`Take ${sl} off this plan`}
                                    onClick={() => unpick([item.id])}
                                  >
                                    <X className="h-4 w-4" />
                                  </Button>
                                ) : null}
                              </div>
                            ) : null}
                          </TableCell>
                        );

                        if (!item) {
                          // A group: read-only, its figures rolled up from the sub-items under it.
                          const done = rolledDone.get(node.id) ?? 0;
                          const leaves = data.breakdown.leavesUnder(node.id);
                          const leafCount = leaves.length;
                          // A group's value is its leaves' values added up — never its rolled-up quantity × anything.
                          let groupDoneValue = 0;
                          let groupPlanValue = 0;
                          let groupPriced = 0;
                          for (const leaf of leaves) {
                            const rate = dprRateOf(rates, leaf.id);
                            if (rate === null) continue;
                            groupPriced += 1;
                            groupDoneValue += actuals.total(leaf.id) * rate;
                            const typed = pickedSet.has(leaf.id) ? readQtyText(rows[leaf.id]?.qty ?? "") : null;
                            if (typed !== null && Number.isFinite(typed) && typed > 0) groupPlanValue += typed * rate;
                          }
                          return (
                            <TableRow key={node.id} className="bg-muted/40 hover:bg-muted/40">
                              <TableCell className="py-1.5">
                                <DprSlNoPill slNo={node.slNo} seed={node.id} />
                              </TableCell>
                              <TableCell className="text-sm" title={nodeTitle(node)}>
                                <DprIndentedText text={node.description} depth={node.depth} strong />
                              </TableCell>
                              {col("unit") ? (
                                <TableCell className="truncate text-sm" title={node.unit}>
                                  {node.unit || "—"}
                                </TableCell>
                              ) : null}
                              {col("qty") ? (
                                <TableCell className="truncate text-right text-sm tabular-nums">
                                  {node.qty > 0 ? formatQtyAt(node.qty, data.decimalsFor(node.unit)) : "—"}
                                </TableCell>
                              ) : null}
                              {col("rate") ? (
                                <TableCell className="truncate text-right text-sm text-muted-foreground" title="A line with sub-items is priced on them">
                                  —
                                </TableCell>
                              ) : null}
                              {col("done") ? (
                                <TableCell className="truncate text-right text-sm tabular-nums">
                                  {formatQtyAt(done, 3)}
                                </TableCell>
                              ) : null}
                              {col("valueDone") ? (
                                <TableCell
                                  className="truncate text-right text-sm font-semibold tabular-nums"
                                  title={groupPriced > 0 ? "Its sub-items' values added up" : "No sub-item under it has a rate"}
                                >
                                  {groupPriced > 0 ? formatDprValue(groupDoneValue) : "—"}
                                </TableCell>
                              ) : null}
                              {col("balance") ? (
                                <TableCell className="truncate text-right text-sm font-medium tabular-nums">
                                  {node.qty > 0 ? formatQtyAt(node.qty - done, 3) : "—"}
                                </TableCell>
                              ) : null}
                              {col("planned") ? (
                                <TableCell className="truncate text-right text-sm tabular-nums">
                                  {rangeOk ? formatQtyAt(rolledPlanned.get(node.id) ?? 0, 3) : "—"}
                                </TableCell>
                              ) : null}
                              {/* Across the plan box and Works out at — and Remarks too where no Plan value stands between. */}
                              <TableCell
                                colSpan={1 + (col("worksOut") ? 1 : 0) + (col("planValue") ? 0 : 1)}
                                className="truncate text-xs text-muted-foreground"
                                title="A line with sub-items is planned on them; its figures roll up from theirs."
                              >
                                Plan on its sub-items · {leafCount} below
                              </TableCell>
                              {col("planValue") ? (
                                <>
                                  <TableCell className="truncate text-right text-sm font-semibold tabular-nums" title="What is typed under it, priced">
                                    {groupPlanValue > 0 ? formatDprValue(groupPlanValue) : "—"}
                                  </TableCell>
                                  <TableCell />
                                </>
                              ) : null}
                              {actions}
                            </TableRow>
                          );
                        }

                        const decimals = data.decimalsFor(item.unit);
                        const executed = actuals.total(item.id);
                        const row = rowOf(item.id);
                        const check = checks.get(item.id);
                        const hasQuantity = item.boqQty > 0;
                        const typedQty = readQtyText(row.qty);
                        const worksOut = worksOutAt(typedQty, item.unit, decimals, rangeOk ? workingDays : 0);
                        const hasErrors = Boolean(check && check.errors.length > 0);
                        const hasWarnings = Boolean(check && check.warnings.length > 0);
                        const balance = hasQuantity ? item.boqQty - executed : null;
                        const plannedHere = rangeOk ? data.plan.qtyInRange(item.id, range) : null;
                        const typedOk = typedQty !== null && Number.isFinite(typedQty) && typedQty > 0;
                        const rate = dprRateOf(rates, item.id);
                        const noRate = "This BOQ line has no rate, so it has no value.";
                        return (
                          <TableRow key={item.id}>
                            <TableCell className="py-1.5">
                              <DprSlNoPill slNo={item.boqSlNo} seed={item.id} />
                            </TableCell>
                            <TableCell className="text-sm" title={breakdownTitle(item)}>
                              <DprIndentedText text={item.description} depth={item.depth ?? 0} />
                            </TableCell>
                            {col("unit") ? (
                              <TableCell className="truncate text-sm" title={item.unit}>
                                {item.unit || "—"}
                              </TableCell>
                            ) : null}
                            {col("qty") ? (
                              <TableCell className="truncate text-right text-sm tabular-nums">
                                {hasQuantity ? formatQtyAt(item.boqQty, decimals) : "—"}
                              </TableCell>
                            ) : null}
                            {col("rate") ? (
                              <TableCell className="truncate text-right text-sm tabular-nums text-muted-foreground" title={rate === null ? noRate : undefined}>
                                {formatDprRate(rate)}
                              </TableCell>
                            ) : null}
                            {col("done") ? (
                              <TableCell
                                className={cn(
                                  "truncate text-right text-sm tabular-nums",
                                  executed > 0 && "font-bold text-emerald-600",
                                )}
                              >
                                {formatQtyAt(executed, decimals)}
                              </TableCell>
                            ) : null}
                            {col("valueDone") ? (
                              <TableCell
                                className={cn("truncate text-right text-sm tabular-nums", rate !== null && executed > 0 && "font-bold text-emerald-700")}
                                title={
                                  rate === null
                                    ? noRate
                                    : `${formatQtyAt(executed, decimals)} ${item.unit} × ${formatDprRate(rate)} = ${formatDprValue(executed * rate)}`
                                }
                              >
                                {rate === null ? <span className="text-muted-foreground">—</span> : formatDprValue(executed * rate)}
                              </TableCell>
                            ) : null}
                            {col("balance") ? (
                            <TableCell className="text-right text-sm font-medium tabular-nums">
                              {balance === null ? (
                                <span className="text-muted-foreground">—</span>
                              ) : (
                                <span className="flex min-w-0 items-center justify-end gap-1.5" title={`${formatQtyAt(executed, decimals)} of ${formatQtyAt(item.boqQty, decimals)} ${item.unit} done`}>
                                  <span className="h-1.5 w-8 shrink-0 overflow-hidden rounded-full bg-muted" aria-hidden="true">
                                    <span
                                      className="block h-full rounded-full"
                                      style={{
                                        width: `${Math.min(100, Math.max(0, (executed / item.boqQty) * 100))}%`,
                                        backgroundImage: "linear-gradient(90deg, #34d399, #059669)",
                                      }}
                                    />
                                  </span>
                                  <span className="truncate">{formatQtyAt(balance, decimals)}</span>
                                </span>
                              )}
                            </TableCell>
                            ) : null}
                            {col("planned") ? (
                            <TableCell className="truncate text-right text-sm tabular-nums">
                              {plannedHere === null ? (
                                "—"
                              ) : plannedHere > 0 ? (
                                <span className="rounded-lg bg-violet-50 px-2 py-0.5 font-extrabold text-violet-700">
                                  {formatQtyAt(plannedHere, decimals)}
                                </span>
                              ) : (
                                formatQtyAt(0, decimals)
                              )}
                            </TableCell>
                            ) : null}
                            <TableCell className="py-1.5">
                              <div className="flex items-center justify-end gap-1.5">
                                {hasErrors || hasWarnings ? (
                                  <Tooltip>
                                    <TooltipTrigger asChild>
                                      <button
                                        type="button"
                                        aria-label={`Problems with ${item.boqSlNo || "this line"}`}
                                        className={cn(
                                          "shrink-0 rounded-full",
                                          hasErrors ? "text-destructive" : "text-amber-600 dark:text-amber-400",
                                        )}
                                      >
                                        {hasErrors ? (
                                          <CircleAlert className="h-4 w-4" />
                                        ) : (
                                          <TriangleAlert className="h-4 w-4" />
                                        )}
                                      </button>
                                    </TooltipTrigger>
                                    <TooltipContent className="max-w-xs text-xs">
                                      {[...(check?.errors ?? []), ...(check?.warnings ?? [])].map((message) => (
                                        <p key={message}>{message}</p>
                                      ))}
                                    </TooltipContent>
                                  </Tooltip>
                                ) : null}
                                <Input
                                  type="number"
                                  min={0}
                                  step={decimals === 0 ? 1 : "any"}
                                  inputMode="decimal"
                                  aria-label={`Plan quantity for ${item.boqSlNo || "this line"}`}
                                  aria-invalid={hasErrors ? true : undefined}
                                  disabled={!canEdit}
                                  // Green once it passes every check, rose while it fails one,
                                  // amber with only warnings. Dark text is set explicitly: the
                                  // dark-compat layer leaves text alone beside a -300 border.
                                  className={cn(
                                    "h-8 w-full min-w-0 rounded-[10px] bg-muted/40 text-right font-extrabold tabular-nums",
                                    hasErrors
                                      ? "border-rose-300 bg-rose-50 text-rose-700 dark:text-rose-300"
                                      : hasWarnings
                                        ? "border-amber-300 bg-amber-50 text-amber-700 dark:text-amber-300"
                                        : check
                                          ? "border-emerald-300 bg-emerald-50 text-emerald-700 dark:text-emerald-300"
                                          : "",
                                  )}
                                  value={row.qty}
                                  onChange={(event) => setRow(item.id, { qty: event.target.value })}
                                />
                              </div>
                            </TableCell>
                            {col("worksOut") ? (
                            <TableCell
                              className="truncate text-xs tabular-nums text-muted-foreground"
                              title={
                                hasErrors
                                  ? check?.errors.join(" ")
                                  : worksOut === "—"
                                    ? undefined
                                    : worksOut
                              }
                            >
                              {/* One line: the row's first problem in rose, else what the quantity
                                  works out at per working day and as a share of the balance. */}
                              {hasErrors ? (
                                <span className="font-bold text-rose-600">{check?.errors[0]}</span>
                              ) : typedOk && rangeOk && workingDays > 0 ? (
                                <>
                                  <b className="text-blue-600">{perDayFigure(typedQty ?? 0, decimals, workingDays)}</b> /day
                                  {balance !== null && balance > 0
                                    ? ` · ${Math.round(((typedQty ?? 0) / balance) * 1000) / 10}% of bal.`
                                    : ""}
                                </>
                              ) : (
                                worksOut
                              )}
                            </TableCell>
                            ) : null}
                            {col("planValue") ? (
                              <TableCell
                                className={cn("truncate text-right text-sm tabular-nums", typedOk && rate !== null && "font-extrabold text-indigo-700")}
                                title={
                                  rate === null
                                    ? noRate
                                    : typedOk
                                      ? `${formatQtyAt(typedQty ?? 0, decimals)} ${item.unit} × ${formatDprRate(rate)} = ${formatDprValue((typedQty ?? 0) * rate)}`
                                      : "Type a quantity to see its value"
                                }
                              >
                                {typedOk && rate !== null ? (
                                  formatDprValue((typedQty ?? 0) * rate)
                                ) : (
                                  <span className="text-muted-foreground">—</span>
                                )}
                              </TableCell>
                            ) : null}
                            <TableCell className="py-1.5">
                              <Input
                                aria-label={`Remarks for ${item.boqSlNo || "this line"}`}
                                placeholder="Add a note"
                                disabled={!canEdit}
                                className="h-8 w-full min-w-0 rounded-[10px] bg-muted/40"
                                value={row.remarks}
                                onChange={(event) => setRow(item.id, { remarks: event.target.value })}
                              />
                            </TableCell>
                            {actions}
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </TooltipProvider>
              </div>
            </div>
          )}

        {/* The save bar: what is typed, then Clear and Save. */}
        <div className="flex flex-col gap-2.5 border-t border-indigo-100 bg-gradient-to-r from-sky-50 to-violet-50 px-4 py-3 sm:flex-row sm:items-center sm:px-5">
          <div className="min-w-0 flex-1 text-sm font-bold text-muted-foreground">
            <span className="tabular-nums">
              {filledCount > 0
                ? `${filledCount} of ${pickedItems.length} line${pickedItems.length === 1 ? "" : "s"} planned${
                    rangeOk ? ` for ${formatRangeCompact(range.startDate, range.endDate)}` : ""
                  }.`
                : pickedItems.length > 0
                  ? "Nothing typed yet."
                  : "Add projection to choose the lines to plan."}
            </span>
            {showValues && pickedItems.length > 0 ? (
              <span className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs font-semibold">
                <span title={formatDprValue(valueTotals.plan)}>
                  Plan value{" "}
                  <b className="tabular-nums text-indigo-700">{valueTotals.typed > 0 ? formatDprValueCompact(valueTotals.plan) : "—"}</b>
                </span>
                <span title={formatDprValue(valueTotals.done)}>
                  Value done to date <b className="tabular-nums text-emerald-700">{formatDprValueCompact(valueTotals.done)}</b>
                </span>
                {valueTotals.unpriced > 0 ? (
                  <span className="font-normal" title="Left out of the values: no BOQ rate">
                    {dprUnpricedText(valueTotals.unpriced)}
                  </span>
                ) : null}
              </span>
            ) : null}
            {missingQuantities > 0 && pickedItems.length > 0 ? (
              <span className="block text-xs font-normal">
                {missingQuantities} {scope} line{missingQuantities === 1 ? " has" : "s have"} no {terms.quantity},
                so the balance check is off for {missingQuantities === 1 ? "it" : "them"}.
              </span>
            ) : null}
          </div>
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center">
            <Button
              variant="outline"
              title="Take every line off this plan, with what was typed"
              onClick={() => unpick(pickedItems.map((item) => item.id))}
              disabled={isSaving || pickedItems.length === 0}
            >
              Clear
            </Button>
            <Button
              className={cn(GRADIENT_BUTTON, "h-[var(--control-h,2.5rem)] px-4 text-sm")}
              style={gradientButton("#818cf8", "#4f46e5")}
              onClick={() => void handleSave()}
              disabled={!canEdit || isSaving || filledCount === 0}
            >
              {isSaving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
              Save projections
            </Button>
          </div>
        </div>
      </section>

      <PasteQuantitiesDialog open={isPasteOpen} onOpenChange={setIsPasteOpen} onApply={applyPaste} />
      <DprBoqLinePickerDialog
        open={isPickerOpen}
        onOpenChange={setIsPickerOpen}
        title="Add projection"
        description={`Choose the ${scope} ${terms.lines} to plan${
          rangeOk ? ` for ${formatRangeCompact(range.startDate, range.endDate)}` : ""
        }. Each joins the planner with a blank quantity for you to fill.`}
        emptyText={`Every ${scope} ${terms.line} is already in the planner.`}
        lineLabel={terms.Line}
        candidates={pickable}
        headings={pickableHeadings}
        onUseHeadings={data.pickBoqRows}
        decimalsFor={data.decimalsFor}
        balanceOf={(item) => (item.boqQty > 0 ? item.boqQty - actuals.total(item.id) : null)}
        planned={
          rangeOk
            ? { of: (item) => data.plan.qtyInRange(item.id, range), title: "Already planned in this period" }
            : undefined
        }
        onAdd={pick}
      />
      {/* The BOQ register's own add / edit dialog, so a sub-item made here is the same record. */}
      <SubItemDialog
        request={subItemRequest}
        data={data}
        user={context.user}
        onClose={() => setSubItemRequest(null)}
      />
    </div>
  );
}
