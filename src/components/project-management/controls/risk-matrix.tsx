"use client";

/**
 * Risks on a 5 × 5 grid of probability against impact, with the four bands beside it.
 *
 * On the register a cell or a band is chosen to filter the list: the grid is one stop for Tab, the
 * arrow keys move through it, and Enter or Space chooses. On the dashboard a cell with risks in it is
 * a link to them. One drawing serves both, and it reads at a phone's width — the words beside the
 * numbers appear where there is room.
 */

import { useRef, useState, type KeyboardEvent } from "react";
import Link from "next/link";
import { BAND_STYLES, Money } from "@/components/project-management/controls/controls-ui";
import { riskBand, type RiskBand } from "@/lib/project-management-controls";
import { IMPACT_WORDS, PROBABILITY_WORDS, type riskBandTotals } from "@/lib/project-management-controls-register";
import { cn } from "@/lib/utils";

export interface MatrixCell {
  probability: number;
  impact: number;
}

const STEPS = [1, 2, 3, 4, 5] as const;
/** Most likely at the top, as the grid is usually drawn. */
const ROWS = [5, 4, 3, 2, 1] as const;
const keyOf = (cell: MatrixCell) => `${cell.probability}-${cell.impact}`;

const FOCUS = "outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card";
const CHOSEN = "ring-2 ring-primary ring-offset-2 ring-offset-card";
const CELL = "relative flex h-11 w-full items-center justify-center rounded-lg text-base font-extrabold tabular-nums transition-shadow sm:h-10";

function cellLabel({ probability, impact }: MatrixCell, count: number): string {
  const score = probability * impact;
  const risks = count === 0 ? "No risks" : count === 1 ? "1 risk" : `${count} risks`;
  return `${risks}. Probability ${probability}, ${PROBABILITY_WORDS[probability - 1]}. Impact ${impact}, ${IMPACT_WORDS[impact - 1]}. Score ${score}, ${riskBand(score)}.`;
}

export function RiskMatrix({
  matrix,
  caption,
  selected = null,
  onSelect,
  hrefFor,
}: {
  /** Counts, `matrix[probability - 1][impact - 1]`. */
  matrix: readonly (readonly number[])[];
  /** What is counted, for a screen reader: "Open risks by probability and impact". */
  caption: string;
  selected?: MatrixCell | null;
  /** Makes the grid a filter; choosing the chosen cell again clears it (`null`). */
  onSelect?: (cell: MatrixCell | null) => void;
  /** Makes each cell with risks in it a link. */
  hrefFor?: (cell: MatrixCell) => string;
}) {
  const buttons = useRef<Record<string, HTMLButtonElement | null>>({});
  const [lastFocus, setLastFocus] = useState<string | null>(null);
  const countAt = (cell: MatrixCell) => matrix[cell.probability - 1]?.[cell.impact - 1] ?? 0;

  // Where Tab lands: the last cell used, else the chosen one, else the worst one with a risk in it.
  const worst = ROWS.flatMap((probability) => STEPS.map((impact) => ({ probability, impact })))
    .filter((cell) => countAt(cell) > 0)
    .sort((a, b) => b.probability * b.impact - a.probability * a.impact)[0];
  const tabStop = lastFocus ?? (selected ? keyOf(selected) : keyOf(worst ?? { probability: 5, impact: 1 }));

  const move = (event: KeyboardEvent<HTMLButtonElement>, cell: MatrixCell) => {
    const step: Record<string, [number, number]> = { ArrowUp: [1, 0], ArrowDown: [-1, 0], ArrowRight: [0, 1], ArrowLeft: [0, -1] };
    const target =
      event.key === "Home"
        ? { ...cell, impact: 1 }
        : event.key === "End"
          ? { ...cell, impact: 5 }
          : step[event.key]
            ? { probability: cell.probability + step[event.key]![0], impact: cell.impact + step[event.key]![1] }
            : null;
    if (!target) return;
    event.preventDefault();
    buttons.current[keyOf(target)]?.focus();
  };

  const drawCell = (cell: MatrixCell) => {
    const count = countAt(cell);
    const score = cell.probability * cell.impact;
    const style = BAND_STYLES[riskBand(score)];
    const isChosen = selected?.probability === cell.probability && selected.impact === cell.impact;
    const content = (
      <>
        <span className="absolute right-1 top-0.5 text-[9.5px] font-semibold opacity-70 sm:right-1.5 sm:top-1" aria-hidden="true">
          {score}
        </span>
        <span aria-hidden="true">{count > 0 ? count : ""}</span>
      </>
    );
    const look = cn(CELL, count > 0 ? style.strong : style.quiet);
    if (onSelect) {
      const isEmpty = count === 0 && !isChosen;
      return (
        <button
          ref={(node) => {
            buttons.current[keyOf(cell)] = node;
          }}
          type="button"
          tabIndex={keyOf(cell) === tabStop ? 0 : -1}
          aria-pressed={isChosen}
          aria-disabled={isEmpty || undefined}
          aria-label={cellLabel(cell, count)}
          title={count > 0 ? `${count} with probability ${cell.probability}, impact ${cell.impact}` : undefined}
          onFocus={() => setLastFocus(keyOf(cell))}
          onKeyDown={(event) => move(event, cell)}
          onClick={() => {
            if (!isEmpty) onSelect(isChosen ? null : cell);
          }}
          className={cn(look, FOCUS, isEmpty ? "cursor-default" : "hover:shadow-md", isChosen && CHOSEN)}
        >
          {content}
        </button>
      );
    }
    if (hrefFor && count > 0) {
      return (
        <Link href={hrefFor(cell)} aria-label={cellLabel(cell, count)} className={cn(look, FOCUS, "hover:shadow-md")}>
          {content}
        </Link>
      );
    }
    return (
      <span className={look}>
        {content}
        <span className="sr-only">{count > 0 ? count : "None"}</span>
      </span>
    );
  };

  return (
    <div className="min-w-0">
      <p className="mb-0.5 text-[11px] font-bold text-muted-foreground" aria-hidden="true">
        ↑ Probability
      </p>
      <table className="w-full table-fixed border-separate border-spacing-1">
        <caption className="sr-only">{caption}</caption>
        <colgroup>
          <col className="w-6 sm:w-28" />
          <col span={5} />
        </colgroup>
        <tbody>
          {ROWS.map((probability) => (
            <tr key={probability}>
              <th scope="row" className="pr-1 text-left text-xs font-semibold text-muted-foreground">
                <span className="sr-only">Probability </span>
                <span className="tabular-nums">{probability}</span>
                <span className="ml-1.5 hidden font-medium sm:inline">{PROBABILITY_WORDS[probability - 1]}</span>
              </th>
              {STEPS.map((impact) => (
                <td key={impact} className="p-0">
                  {drawCell({ probability, impact })}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <td />
            {STEPS.map((impact) => (
              <th key={impact} scope="col" className="pt-0.5 text-center align-top text-xs font-semibold text-muted-foreground">
                <span className="sr-only">Impact </span>
                <span className="tabular-nums">{impact}</span>
                <span className="hidden truncate text-[11px] font-medium sm:block">{IMPACT_WORDS[impact - 1]}</span>
              </th>
            ))}
          </tr>
        </tfoot>
      </table>
      <p className="mt-0.5 text-right text-[11px] font-bold text-muted-foreground" aria-hidden="true">
        Impact →
      </p>
    </div>
  );
}

/**
 * The four bands with how many risks sit in each and, where the register asks for it, what they would
 * cost: the grid's legend, and a filter (or a link) of its own.
 */
export function RiskBandList({
  totals,
  showExposure,
  selected = "",
  onSelect,
  hrefFor,
  className,
}: {
  totals: ReturnType<typeof riskBandTotals>;
  showExposure: boolean;
  selected?: string;
  onSelect?: (band: RiskBand | "") => void;
  hrefFor?: (band: RiskBand) => string;
  className?: string;
}) {
  return (
    <ul className={cn("grid grid-cols-2 gap-2", className)}>
      {totals.map(({ band, scores, count, exposure }) => {
        const isChosen = selected === band;
        const isEmpty = count === 0 && !isChosen;
        const look = cn(
          "flex min-h-12 w-full min-w-0 items-center gap-2 rounded-xl border border-border/60 bg-card px-2.5 py-1.5 text-left transition-colors",
          FOCUS,
          isEmpty ? "cursor-default" : "hover:bg-muted/50",
          isChosen && CHOSEN,
        );
        const content = (
          <>
            <span className={cn("h-7 w-1.5 shrink-0 rounded-full", BAND_STYLES[band].swatch)} aria-hidden="true" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[13px] font-bold">{band}</span>
              <span className="block truncate text-[11px] tabular-nums text-muted-foreground">
                <span className="sr-only">Score </span>
                {scores}
              </span>
            </span>
            <span className="shrink-0 text-right">
              <span className="block text-base font-extrabold leading-tight tabular-nums">{count.toLocaleString("en-IN")}</span>
              {showExposure ? <Money value={exposure} className="block text-[11px] text-muted-foreground" /> : null}
            </span>
          </>
        );
        return (
          <li key={band} className="min-w-0">
            {onSelect ? (
              <button
                type="button"
                aria-pressed={isChosen}
                aria-disabled={isEmpty || undefined}
                onClick={() => {
                  if (!isEmpty) onSelect(isChosen ? "" : band);
                }}
                className={look}
              >
                {content}
              </button>
            ) : hrefFor && count > 0 ? (
              <Link href={hrefFor(band)} className={look}>
                {content}
              </Link>
            ) : (
              <span className={look}>{content}</span>
            )}
          </li>
        );
      })}
    </ul>
  );
}
