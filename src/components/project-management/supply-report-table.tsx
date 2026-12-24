"use client";

/**
 * One of the Supply reports as a table, and as a card for each row on a phone. The columns, the rows
 * and the words in them come from `project-management-supply-report.ts`, which the printed page and the
 * Excel file use as well; here is only how they look.
 */

import type { ReactNode } from "react";
import { AlertTriangle, ChevronRight } from "lucide-react";
import { plural } from "@/lib/project-management-mc-register";
import { SUPPLY_STALLED_DAYS } from "@/lib/project-management-supply-analytics";
import {
  isSupplyNumber,
  supplyCellText,
  supplyReportTotals,
  type SupplyReportColumn,
  type SupplyReportKey,
  type SupplyReportRow,
  type SupplyReportTable,
} from "@/lib/project-management-supply-report";
import {
  PmDataList,
  PmTableFoot,
  type PmListColumn,
} from "@/components/project-management/pm-shell";
import { CellLink } from "@/components/shared/data-list";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** What heads a row's card on a phone; the rest is listed under it. */
const HEADLINE: Record<SupplyReportKey, readonly string[]> = {
  pipeline: ["step"],
  stuck: ["step"],
  cycle: ["step"],
  vendors: ["vendor"],
  exceptions: ["title", "detail"],
  lines: ["item", "po", "vendor"],
};

/** What a row of a wide table is about: it comes first, and stays in view while the rest is scrolled. */
const PINNED: Partial<Record<SupplyReportKey, string>> = { vendors: "vendor", lines: "item" };
const PINNED_CLASS =
  "sticky left-0 z-[1] bg-card shadow-[1px_0_0_0_hsl(var(--border))] [background-image:linear-gradient(var(--table-header-bg,transparent),var(--table-header-bg,transparent))]";

/** Shown once a line has something there, which on most projects none has. */
const ONLY_WHEN_ANY: readonly string[] = ["short", "damaged", "observations"];

/** Text that would take the table over keeps to a width of its own; the whole of it is the tooltip. */
const TEXT_WIDTH: Record<string, string> = {
  item: "max-w-[16rem] truncate 2xl:max-w-[24rem]",
  vendor: "max-w-[14rem] truncate 2xl:max-w-[20rem]",
  title: "min-w-[14rem]",
  detail: "min-w-[18rem]",
};

/** The colour of a figure that asks for attention. Its heading says what it is, so colour is never alone. */
function figureTone(key: string, value: number): string {
  if (value === 0) return "text-muted-foreground";
  switch (key) {
    case "waiting":
    case "short":
    case "damaged":
    case "observations":
      return "text-amber-700";
    case "notAccepted":
    case "overdue":
      return "text-rose-700";
    case "notAcceptedPct":
      return value >= 10 ? "text-rose-700" : "text-amber-700";
    case "oldest":
    case "average":
      if (value < SUPPLY_STALLED_DAYS) return "";
      return value < 2 * SUPPLY_STALLED_DAYS ? "text-amber-700" : "text-rose-700";
    default:
      return "";
  }
}

function ShareBar({ share, text }: { share: number; text: string }) {
  return (
    <span className="flex items-center gap-2.5">
      <span className="h-2 min-w-[3rem] flex-1 overflow-hidden rounded-full bg-muted" aria-hidden="true">
        <span
          className="block h-full rounded-full bg-primary"
          style={{ width: `${Math.min(100, Math.max(0, share))}%` }}
        />
      </span>
      <span className="min-w-[2.5rem] shrink-0 text-right tabular-nums">{text}</span>
    </span>
  );
}

function ReportCell({
  row,
  column: { key, format },
  name,
  poHref,
  onShowLines,
}: {
  row: SupplyReportRow;
  column: SupplyReportColumn;
  /** What the row is about. */
  name: string;
  poHref: (poId: string) => string;
  onShowLines: ShowLines;
}) {
  const { behind } = row;
  const value = row.cells[key];
  const text = supplyCellText(value, format);
  if (key === "lines" && behind) {
    return (
      <button
        type="button"
        title="Show these lines"
        aria-label={`${text}: show the order lines, ${name}`}
        className="-my-2 -mr-1 inline-flex h-9 min-w-9 items-center justify-end gap-0.5 rounded-md pl-2 font-medium text-primary underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        onClick={() => onShowLines(behind)}
      >
        {text}
        <ChevronRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      </button>
    );
  }
  if (key === "share") return <ShareBar share={Number(value ?? 0)} text={text} />;
  if (key === "severity") {
    return <StatusBadge status={text} tone={value === "Critical" ? "danger" : "warning"} />;
  }
  if (key === "po" && row.poId) {
    return (
      <CellLink
        href={poHref(row.poId)}
        className="-my-2.5 inline-block py-2.5 font-medium text-primary underline-offset-2 hover:underline sm:-my-1.5 sm:py-1.5"
      >
        {text}
      </CellLink>
    );
  }
  if (key === "due" && row.isLate) {
    return (
      <span className="inline-flex items-center gap-1.5 font-medium text-rose-700">
        <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-label="Late" />
        {text}
      </span>
    );
  }
  if (typeof value === "number") return <span className={figureTone(key, value)}>{text}</span>;
  // A dash, or a step the item does not need: neither is a quantity.
  if (isSupplyNumber(format)) return <span className="text-muted-foreground">{text}</span>;
  return <span title={key in TEXT_WIDTH ? text : undefined}>{text}</span>;
}

/** Lists the order lines behind a row. */
type ShowLines = (behind: NonNullable<SupplyReportRow["behind"]>) => void;

export function SupplyReportList({
  table,
  rows,
  poHref,
  onShowLines,
  empty,
}: {
  table: SupplyReportTable;
  /** The rows on this page; the totals are those of the whole table. */
  rows: SupplyReportRow[];
  poHref: (poId: string) => string;
  onShowLines: ShowLines;
  /** In place of a report that has nothing in it. */
  empty: ReactNode;
}) {
  const headline = HEADLINE[table.key];
  const pinned = PINNED[table.key];
  const canShowLines = table.rows.some((row) => row.behind);
  const nameOf = (row: SupplyReportRow) => String(row.cells[headline[0]] ?? "");
  const shown = table.columns
    .filter(
      ({ key, leftOff }) =>
        leftOff !== "paper and screen" &&
        !(ONLY_WHEN_ANY.includes(key) && !table.rows.some((row) => Number(row.cells[key]) > 0)),
    )
    .sort((a, b) => Number(b.key === pinned) - Number(a.key === pinned));
  const columns = shown.map((column): PmListColumn<SupplyReportRow> => {
    const { key, header, format } = column;
    const isFigure = isSupplyNumber(format) && key !== "share";
    return {
      header,
      align: isFigure ? "right" : "left",
      className: cn(
        isFigure && "tabular-nums",
        key === "share" ? "min-w-[10rem]" : (TEXT_WIDTH[key] ?? "whitespace-nowrap"),
        key === headline[0] && "font-medium",
        key === pinned && PINNED_CLASS,
      ),
      // Two words over a narrow figure take two lines, so more of the columns fit beside each other.
      headClassName: isFigure ? "whitespace-normal" : undefined,
      mobile: headline.includes(key)
        ? "title"
        : key === "severity"
          ? "aside"
          : key === "lines" && canShowLines
            ? "omit"
            : "detail",
      cell: (row) => (
        <ReportCell
          row={row}
          column={column}
          name={nameOf(row)}
          poHref={poHref}
          onShowLines={onShowLines}
        />
      ),
    };
  });
  // On a desktop the number of lines opens them; a card on a phone has a button of its own.
  if (canShowLines) {
    columns.push({
      header: "Action",
      className: "hidden",
      mobile: "footer",
      cell: ({ behind, cells }) =>
        behind ? (
          <Button type="button" variant="outline" size="sm" onClick={() => onShowLines(behind)}>
            {`Show ${plural(Number(cells.lines ?? 0), "line")}`}
          </Button>
        ) : null,
    });
  }

  const totals = supplyReportTotals(table);
  const sums = shown.filter(({ key, format }) => format === "money" && key in totals);
  return (
    <PmDataList
      rows={rows}
      columns={columns}
      dense
      empty={empty}
      foot={
        sums.length || table.noun !== "step" ? (
          <PmTableFoot
            left={plural(table.rows.length, table.noun)}
            right={
              <span className="flex flex-wrap gap-x-5 gap-y-1">
                {sums.map(({ key, header, format }) => (
                  <span key={key}>
                    {header}{" "}
                    <span className="font-semibold tabular-nums text-foreground">
                      {supplyCellText(totals[key], format)}
                    </span>
                  </span>
                ))}
              </span>
            }
          />
        ) : null
      }
    />
  );
}
