"use client";

/**
 * Choosing purchase order lines and a quantity for each, on a new clearance and on a new inspection
 * call: what is free on every line, what this document takes and leaves, and why a line cannot be
 * chosen.
 *
 *   const picker = useLinePicker(lines);
 *   <LinePicker picker={picker} chosen={chosen} onChange={setChosen} … />
 *
 * Ticking a line takes all that is free on it, the usual case; typing a quantity ticks it.
 */

import { useId, useMemo, useState, type ReactNode } from "react";
import { AlertCircle, ListChecks, SearchX } from "lucide-react";
import { INVALID_CONTROL } from "@/components/indent/form-field";
import { DrawingCell } from "@/components/mc/drawing-concerns";
import {
  PmDataList,
  PmEmptyState,
  PmSectionHead,
  PmTableFoot,
  type PmListColumn,
} from "@/components/project-management/pm-shell";
import { PINNED_COLUMN } from "@/components/project-management/register-tools";
import { usePaging } from "@/components/project-management/use-paging";
import { ClampedText } from "@/components/shared/clamped-text";
import { FilterBar } from "@/components/shared/filter-bar";
import { Pager } from "@/components/shared/pager";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { OpenDrawing } from "@/lib/project-management-drawing-check";
import {
  leftAfter,
  parseQtyInput,
  plural,
  qtyWithUnit,
  round3,
  sumByUnit,
  unitTotalText,
  type FilterOption,
  type LineAvailability,
  type StatusTone,
} from "@/lib/project-management-mc-register";
import { formatQuantity } from "@/lib/quantity-format";
import { cn } from "@/lib/utils";

/** One purchase order line on offer. */
export interface PickerLine {
  /** The purchase order line's key. */
  id: string;
  poId: string;
  poNumber: string;
  description: string;
  unit: string;
  availability: LineAvailability;
  /** How far along the line is: "45% cleared". */
  status: { text: string; tone: StatusTone };
  /** Quantities by `LineFigure.key`. */
  figures: Readonly<Record<string, number>>;
  availableQty: number;
  /** On other drafts, which hold nothing until they are submitted. */
  draftQty: number;
  /** The item's drawings that are not approved yet, where that matters. */
  drawings?: readonly OpenDrawing[];
}

/** One quantity column before "Available". A column that is zero on every line is left out. */
export interface LineFigure {
  key: string;
  header: string;
  className?: string;
}

/** The typed quantity by line. A line that is absent is not on the document. */
export type ChosenLines = Readonly<Record<string, string>>;

type Show = "all" | "ready" | "chosen";

const SHOW_OPTIONS: ReadonlyArray<{ value: Show; label: string }> = [
  { value: "all", label: "All lines" },
  { value: "ready", label: "Available lines" },
  { value: "chosen", label: "Ticked lines" },
];

const wholeBalance = (line: PickerLine): string => String(round3(line.availableQty));

/** The state of the list, held by the page so it can bring a line with a problem into view. */
export function useLinePicker(lines: readonly PickerLine[], chosen: ChosenLines) {
  const [search, setSearch] = useState("");
  const [po, setPo] = useState("");
  const [show, setShow] = useState<Show>("all");

  // What can be chosen first, each part in purchase order and item order.
  const ordered = useMemo(
    () =>
      [...lines].sort(
        (a, b) =>
          Number(a.availability.state !== "ready") - Number(b.availability.state !== "ready") ||
          a.poNumber.localeCompare(b.poNumber, "en", { numeric: true }) ||
          a.description.localeCompare(b.description, "en", { numeric: true }),
      ),
    [lines],
  );
  const purchaseOrders = useMemo<FilterOption[]>(
    () =>
      [...new Map(lines.map((line) => [line.poId, line.poNumber]))]
        .map(([value, label]) => ({ value, label: label || "No PO number" }))
        .sort((a, b) => a.label.localeCompare(b.label, "en", { numeric: true })),
    [lines],
  );

  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = ordered.filter((line) => {
    if (po && line.poId !== po) return false;
    if (show === "ready" && line.availability.state !== "ready") return false;
    if (show === "chosen" && chosen[line.id] === undefined) return false;
    const text = `${line.poNumber} ${line.description}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
  const paging = usePaging(shown);

  const clear = () => {
    setSearch("");
    setPo("");
    setShow("all");
    paging.pager.onPage(1);
  };

  return {
    lines: ordered,
    shown,
    paging,
    purchaseOrders,
    search,
    po,
    show,
    clear,
    setSearch: (value: string) => {
      setSearch(value);
      paging.pager.onPage(1);
    },
    setPo: (value: string) => {
      setPo(value);
      paging.pager.onPage(1);
    },
    setShow: (value: Show) => {
      setShow(value);
      paging.pager.onPage(1);
    },
    /** Takes the filters off, turns to the line's page and puts the cursor in its quantity. */
    reveal: (lineId: string) => {
      const index = ordered.findIndex((line) => line.id === lineId);
      if (index < 0) return;
      clear();
      paging.pager.onPage(Math.floor(index / paging.pager.pageSize) + 1);
      focusLine(lineId);
    },
  };
}

export type LinePickerState = ReturnType<typeof useLinePicker>;

/** The list draws every line twice, a card and a table row; the cursor goes to the one on screen. */
function focusLine(lineId: string): void {
  // The first frame draws the line's page; the second finds it there.
  window.requestAnimationFrame(() =>
    window.requestAnimationFrame(() => {
      const input = [...document.querySelectorAll<HTMLElement>("[data-line-quantity]")].find(
        (candidate) => candidate.dataset.lineQuantity === lineId && candidate.offsetParent !== null,
      );
      input?.scrollIntoView({ behavior: "smooth", block: "center" });
      input?.focus({ preventScroll: true });
    }),
  );
}

function QuantityCell({
  line,
  label,
  typed,
  problem,
  disabled,
  onType,
}: {
  line: PickerLine;
  /** "This MC". */
  label: string;
  /** What is typed; undefined when the line is not ticked. */
  typed: string | undefined;
  problem: string | undefined;
  disabled: boolean;
  onType: (value: string) => void;
}) {
  const id = useId();
  const noteId = `${id}-note`;
  const isTicked = typed !== undefined;

  // A line that filled up after it was ticked keeps its box, so it can be seen and unticked.
  if (line.availability.state !== "ready" && !isTicked) {
    return (
      <p className="w-full whitespace-normal text-xs text-muted-foreground">{line.availability.reason}</p>
    );
  }

  const left = isTicked ? leftAfter(typed, line.availableQty) : null;
  // Whichever of the two is submitted second would find too little left.
  const clashes = left !== null && line.draftQty > left;
  const note =
    left !== null
      ? `${qtyWithUnit(left, line.unit)} left after this${
          clashes ? `, but other drafts want ${qtyWithUnit(line.draftQty, line.unit)}` : ""
        }`
      : line.draftQty > 0
        ? `${qtyWithUnit(line.draftQty, line.unit)} on other drafts`
        : "";

  return (
    <div className="relative w-full min-w-0 space-y-1">
      {/* A phone card's last row carries no column heading of its own. */}
      <Label htmlFor={id} className="block text-xs text-muted-foreground sm:sr-only">
        {label}
        {line.unit ? ` (${line.unit})` : ""}
        <span className="sr-only">
          {" "}
          for {line.description}, {line.poNumber}
        </span>
      </Label>
      {/* Text, not `type="number"`: a mouse wheel over a number box changes it unnoticed. */}
      <Input
        id={id}
        data-line-quantity={line.id}
        type="text"
        inputMode="decimal"
        autoComplete="off"
        value={typed ?? ""}
        disabled={disabled}
        onChange={(event) => onType(event.target.value)}
        onFocus={(event) => event.target.select()}
        aria-invalid={problem ? true : undefined}
        aria-describedby={problem || note ? noteId : undefined}
        className={cn(
          "h-11 text-right text-base tabular-nums sm:h-8 sm:text-sm",
          problem && INVALID_CONTROL,
        )}
      />
      {problem ? (
        <p id={noteId} className="whitespace-normal text-left text-xs font-medium text-rose-700">
          <AlertCircle className="mr-1 inline h-3.5 w-3.5 align-[-2px]" aria-hidden="true" />
          {problem}
        </p>
      ) : note ? (
        <p
          id={noteId}
          className={cn(
            "whitespace-normal text-xs tabular-nums",
            clashes ? "font-medium text-amber-700" : "text-muted-foreground",
          )}
        >
          {note}
        </p>
      ) : null}
    </div>
  );
}

export function LinePicker({
  title,
  info,
  picker,
  chosen,
  onChange,
  problems,
  showMissing,
  figures,
  quantityLabel,
  tickLabel,
  disabled,
  empty,
}: {
  title: string;
  /** How the balance is worked out, behind an (i) beside the title. */
  info: ReactNode;
  picker: LinePickerState;
  chosen: ChosenLines;
  onChange: (update: (current: ChosenLines) => ChosenLines) => void;
  /** What is wrong with each ticked line's quantity, by line. */
  problems: ReadonlyMap<string, string>;
  /** Point out boxes left blank as well, once a save has been tried. */
  showMissing: boolean;
  figures: readonly LineFigure[];
  /** The quantity's column: "This MC". */
  quantityLabel: string;
  /** Completes the tick box's name: "Clear", "Offer". */
  tickLabel: string;
  disabled: boolean;
  /** When the vendor has no line at all. */
  empty: string;
}) {
  const { lines, shown, paging } = picker;

  const type = (lineId: string, value: string) =>
    onChange((current) => ({ ...current, [lineId]: value }));
  const tick = (line: PickerLine, on: boolean) =>
    onChange((current) => {
      const next = { ...current };
      if (on) next[line.id] = wholeBalance(line);
      else delete next[line.id];
      return next;
    });

  const problemOf = (line: PickerLine): string | undefined => {
    const typed = chosen[line.id];
    if (typed === undefined || (!showMissing && !typed.trim())) return undefined;
    return problems.get(line.id);
  };

  const ticked = lines.filter((line) => chosen[line.id] !== undefined);
  const totals = sumByUnit(
    ticked.map((line) => ({ unit: line.unit, qty: Math.max(0, parseQtyInput(chosen[line.id]) ?? 0) })),
  );
  const readyShown = shown.filter((line) => line.availability.state === "ready");
  const unticked = readyShown.filter((line) => chosen[line.id] === undefined);
  const setAll = () =>
    onChange((current) => {
      const next = { ...current };
      if (unticked.length) for (const line of unticked) next[line.id] = wholeBalance(line);
      else for (const line of readyShown) delete next[line.id];
      return next;
    });

  const shownFigures = figures.filter((figure) => lines.some((line) => line.figures[figure.key] > 0));

  const columns: PmListColumn<PickerLine>[] = [
    {
      header: "",
      className: "w-9",
      mobile: "aside",
      cell: (line) => (
        <Checkbox
          checked={chosen[line.id] !== undefined}
          disabled={disabled || (line.availability.state !== "ready" && chosen[line.id] === undefined)}
          onCheckedChange={(checked) => tick(line, checked === true)}
          aria-label={`${tickLabel} ${line.description}, ${line.poNumber}`}
          // The invisible edge gives a thumb room without a bigger box.
          className="relative h-6 w-6 after:absolute after:-inset-2.5 sm:h-4 sm:w-4"
        />
      ),
    },
    {
      header: "Purchase order",
      className: "whitespace-nowrap",
      cell: (line) => <span title={line.poNumber}>{line.poNumber || "—"}</span>,
    },
    {
      header: "Item",
      className: "max-w-[13rem] 2xl:max-w-[24rem]",
      mobile: "title",
      cell: (line) => <ClampedText text={line.description} lines={2} />,
    },
    ...(lines.some((line) => line.drawings?.length)
      ? [
          {
            header: "Drawing",
            className: "min-w-[10rem] max-w-[13rem]",
            mobile: "title",
            cell: (line) => <DrawingCell open={line.drawings ?? []} onCard />,
          } satisfies PmListColumn<PickerLine>,
        ]
      : []),
    {
      header: "Line status",
      className: "hidden whitespace-nowrap 2xl:table-cell",
      cell: (line) => <StatusBadge tone={line.status.tone}>{line.status.text}</StatusBadge>,
    },
    { header: "Unit", cell: (line) => line.unit || "—" },
    ...shownFigures.map(
      (figure): PmListColumn<PickerLine> => ({
        header: figure.header,
        className: cn("text-right tabular-nums", figure.className),
        // Its name on two lines, so that the quantity box beside it stays in view.
        headClassName: "min-w-[6rem] whitespace-normal leading-tight",
        cell: (line) =>
          line.figures[figure.key] > 0 ? (
            <span className="tabular-nums">{formatQuantity(line.figures[figure.key])}</span>
          ) : (
            <span className="text-muted-foreground">—</span>
          ),
      }),
    ),
    {
      header: "Available",
      className: "text-right font-semibold tabular-nums",
      cell: (line) => <span className="font-semibold tabular-nums">{formatQuantity(line.availableQty)}</span>,
    },
    {
      header: quantityLabel,
      // Always in view: it is the one column that is typed into.
      className: cn(PINNED_COLUMN, "w-[12rem] min-w-[12rem] text-right"),
      mobile: "footer",
      cell: (line) => (
        <QuantityCell
          line={line}
          label={quantityLabel}
          typed={chosen[line.id]}
          problem={problemOf(line)}
          disabled={disabled}
          onType={(value) => type(line.id, value)}
        />
      ),
    },
  ];

  const wrong = ticked.filter((line) => problemOf(line)).length;

  return (
    <div className="space-y-3">
      <PmSectionHead
        title={title}
        info={info}
        stats={
          ticked.length
            ? [
                { label: ticked.length === 1 ? "line ticked" : "lines ticked", value: formatQuantity(ticked.length) },
                { label: "in all", value: unitTotalText(totals) },
                ...(wrong ? [{ label: "to put right", value: formatQuantity(wrong), tone: "flag" as const }] : []),
              ]
            : []
        }
      />

      {lines.length ? (
        <FilterBar
          search={
            lines.length > 5
              ? {
                  value: picker.search,
                  onChange: picker.setSearch,
                  placeholder: "Item or purchase order",
                  label: "Search the lines by item or purchase order",
                }
              : undefined
          }
          activeCount={Number(Boolean(picker.po)) + Number(picker.show !== "all")}
          onClear={picker.clear}
          actions={
            readyShown.length ? (
              <Button type="button" variant="outline" disabled={disabled} onClick={setAll}>
                <ListChecks className="mr-2 h-4 w-4" aria-hidden="true" />
                {unticked.length ? `Tick all available (${unticked.length})` : "Untick all"}
              </Button>
            ) : null
          }
        >
          {lines.length > 5 ? (
            <>
              {picker.purchaseOrders.length > 1 ? (
                <Select
                  value={picker.po || "all"}
                  onValueChange={(value) => picker.setPo(value === "all" ? "" : value)}
                >
                  <SelectTrigger aria-label="Purchase order" className="gap-2 text-left sm:max-w-[14rem]">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All purchase orders</SelectItem>
                    {picker.purchaseOrders.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : null}
              <Select value={picker.show} onValueChange={(value) => picker.setShow(value as Show)}>
                <SelectTrigger aria-label="Which lines to show" className="gap-2 text-left">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {SHOW_OPTIONS.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </>
          ) : null}
        </FilterBar>
      ) : null}

      <PmDataList
        rows={paging.rows}
        columns={columns}
        dense
        rowClassName={(line) =>
          problemOf(line)
            ? "bg-rose-50/60"
            : line.availability.state !== "ready"
              ? "text-muted-foreground"
              : undefined
        }
        empty={
          lines.length ? (
            <PmEmptyState
              icon={SearchX}
              title="No line matches"
              description="Try another word, or clear the filters to see every line."
              action={
                <Button type="button" variant="outline" size="sm" onClick={picker.clear}>
                  Clear search and filters
                </Button>
              }
            />
          ) : (
            <PmEmptyState title={empty} />
          )
        }
        foot={
          <PmTableFoot
            left={`${plural(ticked.length, "line")} ticked of ${plural(lines.length, "line")}`}
            right={
              ticked.length ? (
                <b className="font-semibold tabular-nums text-foreground">{unitTotalText(totals)}</b>
              ) : (
                "Tick a line to add it"
              )
            }
          />
        }
      />
      {shown.length > 50 ? <Pager {...paging.pager} /> : null}
    </div>
  );
}
