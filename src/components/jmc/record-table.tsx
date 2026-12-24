"use client";

/**
 * How the wide registers of JMC, MVAC and Survey keep a record's status and its buttons in sight.
 *
 * The buttons stay at the right edge (`PINNED_COLUMN`), cells sit closer together until the window
 * has the room, and the columns worth least wait for a wide screen. A phone card, the details and
 * the Excel file have them all at any width.
 */

import type { ReactNode } from "react";
import Link from "next/link";
import { Printer, type LucideIcon } from "lucide-react";
import { PINNED_COLUMN, ROW_BUTTON } from "@/components/project-management/register-tools";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** For `tableClassName`. The row that opens under a record keeps its own padding. */
export const CLOSE_TABLE =
  "[&_td:not([colspan])]:px-2 [&_th]:px-2 2xl:[&_td:not([colspan])]:px-3 2xl:[&_th]:px-3";

/** For `headClassName`: a long heading over short figures takes a second line, not another column's room. */
export const TWO_LINE_HEAD = "whitespace-normal leading-tight";

/** A column left out on the smallest laptops, under 1400px. */
export const ROOMY_ONLY = "hidden min-[1400px]:table-cell";
/** A column drawn once the window is 1700px wide. */
export const WIDE_ONLY = "hidden min-[1700px]:table-cell";
/** A column drawn once the window is 1900px wide. */
export const WIDEST_ONLY = "hidden min-[1900px]:table-cell";

/** A text column that takes the room the others leave. */
export const FLEXIBLE_COLUMN = "w-full min-w-[6.5rem] max-w-0 min-[1400px]:min-w-[9rem]";

/**
 * A record's own number, never cut short: without its end, long ones would all read alike. On a small
 * laptop it takes a second line instead.
 */
export const NUMBER_COLUMN =
  "min-w-[8rem] max-w-[12rem] [overflow-wrap:anywhere] min-[1400px]:max-w-none min-[1400px]:whitespace-nowrap";

export const ACTIONS_COLUMN = cn("w-px whitespace-nowrap", PINNED_COLUMN);

/** For `rowClassName` on a form: a line that has to be put right, the pinned cell included. */
export const PROBLEM_ROW = "bg-rose-50 [&>td:last-child]:bg-inherit";

/** A row's buttons, in one line at the right; across the whole card on a phone. */
export const RowButtons = ({ children }: { children: ReactNode }) => (
  <div className="flex w-full items-center justify-end gap-1.5 max-sm:gap-2 sm:w-auto">{children}</div>
);

const ICON_BUTTON = cn(ROW_BUTTON, "sm:w-7 sm:px-0");

const IconAndWord = ({ icon: Icon, word }: { icon: LucideIcon; word: string }) => (
  <>
    <Icon className="h-3.5 w-3.5 max-sm:mr-1.5" aria-hidden="true" />
    <span className="sm:hidden">{word}</span>
  </>
);

/** A row's second button: its icon alone in a table, with its word on a phone. */
export function RowIconButton({
  icon,
  word,
  label,
  onClick,
}: {
  icon: LucideIcon;
  /** "Details". */
  word: string;
  /** The same with the record in it, for a screen reader: "Details of 1.04". */
  label: string;
  onClick: () => void;
}) {
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className={ICON_BUTTON}
      aria-label={label}
      title={word}
      onClick={onClick}
    >
      <IconAndWord icon={icon} word={word} />
    </Button>
  );
}

/** Opens a record on paper, drawn like the button above. */
export function PrintLink({ href, label }: { href: string; label: string }) {
  return (
    <Button asChild variant="outline" size="sm" className={cn(ICON_BUTTON, "max-sm:h-11 max-sm:flex-1")}>
      <Link href={href} target="_blank" aria-label={label} title="Print">
        <IconAndWord icon={Printer} word="Print" />
      </Link>
    </Button>
  );
}
