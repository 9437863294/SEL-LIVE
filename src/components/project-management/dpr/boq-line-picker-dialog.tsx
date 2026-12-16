"use client";

/**
 * Pick BOQ lines from a list — the dialog behind "Add BOQ lines" on a projection record, "Add
 * projection" on Plan several lines, and "Select items" on Site daily entry. A filter, one row per
 * line (SL No, description indented by its depth, unit, balance, and what is already planned where
 * the caller says so), a box per row and one for every line shown, and the count picked. The lines
 * come back in the list's own order, whatever order they were ticked in.
 *
 * On a phone it is a sheet rising from the bottom (`DPR_SHEET_DIALOG`), and the lines are a list a
 * thumb can tick — the box, the SL No and unit, the description on up to two lines, the figures
 * under it — rather than a table that scrolls sideways; the table shows from sm up.
 *
 * Where the caller passes `headings` — BOQ rows with no unit, quantity or price, read as captions
 * — a switch lists them after the lines under "No quantity in the BOQ", so a 0-quantity row can be
 * planned or recorded all the same; `onUseHeadings` makes the ones picked lines before `onAdd`.
 */

import { Fragment, useMemo, useState } from "react";
import { ListPlus, Search } from "lucide-react";
import { cn } from "@/lib/utils";
import type { DprBoqItem } from "@/components/project-management/dpr/use-dpr-data";
import { formatQtyAt } from "@/components/project-management/dpr/dpr-shell";
import { DprIndentedText, breakdownTitle } from "@/components/project-management/dpr/dpr-indent";
import { DprSlNoPill, dprSlNoColumnWidth } from "@/components/project-management/dpr/reports-parts";
import { DPR_SHEET_DIALOG, DprSheetHandle } from "@/components/project-management/dpr/sheet-parts";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

export function DprBoqLinePickerDialog({
  open,
  onOpenChange,
  title,
  description,
  emptyText,
  candidates,
  decimalsFor,
  balanceOf,
  balanceTitle = "BOQ quantity less what is done",
  planned,
  lineLabel = "BOQ line",
  headings,
  onUseHeadings,
  onAdd,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  /** Shown when there is nothing left to pick. */
  emptyText: string;
  /** The lines that can be picked, in the order to list them. */
  candidates: readonly DprBoqItem[];
  decimalsFor: (unit: string) => number;
  /** BOQ quantity less what is done, or null when the line has no BOQ quantity. */
  balanceOf: (item: DprBoqItem) => number | null;
  /** What the Balance column means, for its tooltip, where it is not the BOQ balance. */
  balanceTitle?: string;
  /** An extra "Planned" column — what is already planned in the period in view — and its tooltip. */
  planned?: { of: (item: DprBoqItem) => number | null; title: string; /** The column heading; "Planned" by default. */ label?: string };
  /** What a line is called in the list's heading: a BOQ line, or one of Site progress's own items. */
  lineLabel?: string;
  /** BOQ rows read as headings (no unit, quantity or price) that can be picked all the same. */
  headings?: readonly DprBoqItem[];
  /** Makes the heading rows picked lines — called before `onAdd`, with those rows' ids. */
  onUseHeadings?: (ids: string[]) => void;
  onAdd: (ids: string[]) => void;
}) {
  const [filter, setFilter] = useState("");
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  /** Whether the rows with no quantity in the BOQ are listed after the lines. */
  const [showHeadings, setShowHeadings] = useState(false);
  const headingRows = useMemo(() => (onUseHeadings ? (headings ?? []) : []), [headings, onUseHeadings]);
  const headingIds = useMemo(() => new Set(headingRows.map((item) => item.id)), [headingRows]);
  /** What the list offers: the lines, then the heading rows when they are switched on. */
  const listed = useMemo(
    () => (showHeadings && headingRows.length > 0 ? [...candidates, ...headingRows] : candidates),
    [showHeadings, headingRows, candidates],
  );

  const close = (next: boolean) => {
    if (!next) {
      setFilter("");
      setPicked(new Set());
    }
    onOpenChange(next);
  };

  const shown = useMemo(() => {
    const needle = filter.trim().toLowerCase();
    if (!needle) return listed;
    return listed.filter((item) =>
      `${item.boqSlNo} ${item.erpSlNo ?? ""} ${item.description} ${item.path ?? ""}`.toLowerCase().includes(needle),
    );
  }, [listed, filter]);
  /** Where the heading rows start in the list shown, for the caption above them; -1 when none show. */
  const firstHeading = shown.findIndex((item) => headingIds.has(item.id));
  const allShownPicked = shown.length > 0 && shown.every((item) => picked.has(item.id));
  /** Wide enough for the longest SL No on the list (a sub-item's 27.1.1), so none is cut short. */
  const slNoWidth = useMemo(
    () => dprSlNoColumnWidth(listed.map((item) => item.boqSlNo || item.erpSlNo)),
    [listed],
  );

  const toggle = (id: string, on: boolean) =>
    setPicked((previous) => {
      const next = new Set(previous);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  const toggleShown = (on: boolean) =>
    setPicked((previous) => {
      const next = new Set(previous);
      for (const item of shown) {
        if (on) next.add(item.id);
        else next.delete(item.id);
      }
      return next;
    });

  const balanceText = (item: DprBoqItem) => {
    const balance = balanceOf(item);
    return balance === null ? "—" : formatQtyAt(balance, decimalsFor(item.unit));
  };
  const plannedText = (item: DprBoqItem) => {
    const plannedQty = planned ? planned.of(item) : null;
    return plannedQty !== null && plannedQty > 0 ? formatQtyAt(plannedQty, decimalsFor(item.unit)) : null;
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent size="xl" className={cn("flex flex-col gap-3 overflow-hidden sm:gap-4", DPR_SHEET_DIALOG)}>
        <DprSheetHandle />
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <div className="flex items-center gap-2 sm:gap-3">
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              aria-label="Filter the list"
              placeholder="Filter by SL No or description…"
              className="h-9 rounded-[11px] pl-9 font-semibold"
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
            />
          </div>
          {headingRows.length > 0 ? (
            <label
              className="flex shrink-0 cursor-pointer items-center gap-2 text-xs font-semibold text-muted-foreground sm:text-sm"
              title="BOQ rows with no unit, quantity or rate are read as headings. List them to plan or record one; once added it is a line."
            >
              <Switch checked={showHeadings} onCheckedChange={setShowHeadings} aria-label="List the rows with no quantity in the BOQ" />
              <span className="whitespace-nowrap">
                <span className="hidden sm:inline">No quantity in the BOQ</span>
                <span className="sm:hidden">No qty</span> ({headingRows.length})
              </span>
            </label>
          ) : null}
        </div>
        <div className="min-h-0 flex-1 overflow-hidden rounded-xl border border-border/60">
          {shown.length === 0 ? (
            <p className="p-6 text-center text-sm text-muted-foreground">
              {listed.length === 0 ? emptyText : "Nothing matches the filter."}
            </p>
          ) : (
            <>
              {/* Phones: a list to tick. */}
              <div className="sm:hidden">
                <label className="flex cursor-pointer items-center gap-2.5 border-b border-border/60 bg-muted/40 px-3 py-2 text-xs font-semibold">
                  <Checkbox
                    aria-label="Select every line shown"
                    checked={allShownPicked}
                    onCheckedChange={(checked) => toggleShown(checked === true)}
                  />
                  Every line shown ({shown.length})
                </label>
                <ul className="max-h-[48dvh] divide-y divide-border/60 overflow-y-auto">
                  {shown.map((item, index) => {
                    const on = picked.has(item.id);
                    const plannedLabel = plannedText(item);
                    return (
                      <li key={item.id}>
                        {index === firstHeading ? <HeadingsCaption /> : null}
                        <label className={cn("flex cursor-pointer items-start gap-2.5 px-3 py-2.5", on && "bg-violet-50")}>
                          <Checkbox
                            className="mt-0.5"
                            aria-label={`Add ${item.boqSlNo || item.description}`}
                            checked={on}
                            onCheckedChange={(checked) => toggle(item.id, checked === true)}
                          />
                          <span className="min-w-0 flex-1">
                            <span className="flex min-w-0 items-center gap-1.5">
                              <DprSlNoPill slNo={item.boqSlNo || item.erpSlNo || ""} seed={item.id} />
                              <span className="truncate text-[11px] text-muted-foreground">{item.unit}</span>
                            </span>
                            <span
                              className="mt-0.5 line-clamp-2 text-[13px] leading-snug"
                              style={(item.depth ?? 0) > 0 ? { paddingLeft: (item.depth ?? 0) * 10 } : undefined}
                              title={breakdownTitle(item)}
                            >
                              {(item.depth ?? 0) > 0 ? <span className="text-muted-foreground">↳ </span> : null}
                              {item.description || lineLabel}
                            </span>
                            <span className="mt-0.5 block text-[11px] tabular-nums text-muted-foreground">
                              {planned ? (
                                <>
                                  {planned.label ?? "Planned"}{" "}
                                  <b className="font-semibold text-violet-700">{plannedLabel ?? "—"}</b> ·{" "}
                                </>
                              ) : null}
                              Balance <b className="font-semibold text-foreground">{balanceText(item)}</b>
                            </span>
                          </span>
                        </label>
                      </li>
                    );
                  })}
                </ul>
              </div>

              {/* From sm up: the table. */}
              <div className="hidden sm:block">
                <Table
                  stickyHeader
                  containerClassName="max-h-[50vh]"
                  className={cn("table-fixed", planned ? "min-w-[860px]" : "min-w-[760px]")}
                >
                  <colgroup>
                    <col className="w-[44px]" />
                    <col style={{ width: slNoWidth }} />
                    <col />
                    <col className="w-[76px]" />
                    <col className="w-[120px]" />
                    {planned ? <col className="w-[100px]" /> : null}
                  </colgroup>
                  <TableHeader>
                    <TableRow>
                      <TableHead>
                        <Checkbox
                          aria-label="Select every line shown"
                          checked={allShownPicked}
                          onCheckedChange={(checked) => toggleShown(checked === true)}
                        />
                      </TableHead>
                      <TableHead className="truncate">SL No</TableHead>
                      <TableHead className="truncate">{lineLabel}</TableHead>
                      <TableHead className="truncate">Unit</TableHead>
                      <TableHead className="truncate text-right" title={balanceTitle}>
                        Balance
                      </TableHead>
                      {planned ? (
                        <TableHead className="truncate text-right" title={planned.title}>
                          {planned.label ?? "Planned"}
                        </TableHead>
                      ) : null}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {shown.map((item, index) => {
                      const on = picked.has(item.id);
                      const plannedLabel = plannedText(item);
                      return (
                        <Fragment key={item.id}>
                        {index === firstHeading ? (
                          <TableRow className="hover:bg-transparent">
                            <TableCell colSpan={planned ? 6 : 5} className="p-0">
                              <HeadingsCaption />
                            </TableCell>
                          </TableRow>
                        ) : null}
                        <TableRow
                          className={cn("cursor-pointer", on && "bg-violet-50")}
                          onClick={() => toggle(item.id, !on)}
                        >
                          <TableCell className="py-1.5" onClick={(event) => event.stopPropagation()}>
                            <Checkbox
                              aria-label={`Add ${item.boqSlNo || item.description}`}
                              checked={on}
                              onCheckedChange={(checked) => toggle(item.id, checked === true)}
                            />
                          </TableCell>
                          <TableCell className="py-1.5">
                            <DprSlNoPill slNo={item.boqSlNo || item.erpSlNo || ""} seed={item.id} />
                          </TableCell>
                          <TableCell className="text-sm" title={breakdownTitle(item)}>
                            <DprIndentedText text={item.description} depth={item.depth ?? 0} />
                          </TableCell>
                          <TableCell className="truncate text-sm" title={item.unit}>
                            {item.unit || "—"}
                          </TableCell>
                          <TableCell className="truncate text-right text-sm tabular-nums">{balanceText(item)}</TableCell>
                          {planned ? (
                            <TableCell className="truncate text-right text-sm tabular-nums">
                              {plannedLabel ? (
                                <span className="rounded-lg bg-violet-50 px-2 py-0.5 font-extrabold text-violet-700">
                                  {plannedLabel}
                                </span>
                              ) : (
                                <span className="text-muted-foreground">—</span>
                              )}
                            </TableCell>
                          ) : null}
                        </TableRow>
                        </Fragment>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
            </>
          )}
        </div>
        <DialogFooter className="flex-col items-stretch gap-2 sm:flex-row sm:items-center sm:justify-between">
          <span className="text-center text-xs font-bold tabular-nums text-muted-foreground sm:text-left sm:text-sm">
            {picked.size === 0 ? "Nothing picked yet" : `${plural(picked.size, "line")} picked`}
          </span>
          {/* Side by side on a phone too — Cancel, then the action — so the sheet stays short. */}
          <div className="grid grid-cols-2 gap-2 sm:flex">
            <Button variant="outline" onClick={() => close(false)}>
              Cancel
            </Button>
            <Button
              disabled={picked.size === 0}
              onClick={() => {
                // Keep the list's order, whatever order they were ticked in — heading rows ticked
                // and then switched out of view still count.
                const ids = [...candidates, ...headingRows].filter((item) => picked.has(item.id)).map((item) => item.id);
                const rows = ids.filter((id) => headingIds.has(id));
                if (rows.length > 0) onUseHeadings?.(rows);
                onAdd(ids);
                close(false);
              }}
            >
              <ListPlus className="mr-2 h-4 w-4" />
              {picked.size === 0 ? "Add lines" : `Add ${plural(picked.size, "line")}`}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** The caption over the heading rows, once they are switched on. */
function HeadingsCaption() {
  return (
    <div className="border-y border-amber-200/70 bg-amber-50/70 px-3 py-1.5 text-[11px] font-semibold text-amber-800">
      No quantity in the BOQ — rows read as headings. Add one and it becomes a line you can plan and record.
    </div>
  );
}
