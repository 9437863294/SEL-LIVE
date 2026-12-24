"use client";

/**
 * Earned value at the top of its page: which date it is read for, and the twelve figures — each with
 * what it means in plain words, because most people who open this are not planners, and each with the
 * reason in its place when it cannot be worked out.
 */

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { PlanStat, PlanStrip, type PlanTone } from "@/components/project-management/controls/baseline-frame";
import { formatDay } from "@/components/project-management/controls/controls-ui";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { formatINR, formatINRCompact } from "@/lib/bill-tracking/money";
import {
  formatPeriodKey,
  isDateKey,
  periodEndDate,
  periodKeyOf,
  shiftPeriod,
} from "@/lib/project-control-baseline";
import {
  EVM_FIGURE_KEYS,
  describeEvmFigure,
  type AsOf,
  type EvmFigure,
  type EvmFigureKey,
  type EvmPosition,
  type EvmSnapshot,
} from "@/lib/project-control-earned-value";
import { EVM_FIGURE_NAMES } from "@/lib/project-control-export";
import { formatEvmIndex } from "@/lib/project-control-evm";
import type { ProjectControlSettings } from "@/lib/project-control-settings";

/* ── The date ───────────────────────────────────────────────────────────────────────────────── */

const TODAY = "today";
const ANOTHER = "another";

/** What a button further down the page scrolls back to once it has changed the date. */
export const AS_OF_BAR_ID = "earned-value-date";

/** Which date to report on: now, a month as it was saved, or any other day of the plan. */
export function AsOfBar({
  asOf,
  snapshots,
  readOn,
  baselineName,
  baselineHref,
  onChange,
}: {
  asOf: AsOf;
  /** Oldest month first. */
  snapshots: readonly EvmSnapshot[];
  /** The day the registers were read. */
  readOn: string;
  /** What the figures on screen are measured against. */
  baselineName: string;
  /** Left out for whoever may not open it. */
  baselineHref?: string;
  /** Takes what goes in the address: a saved month, a day, or "" for today. */
  onChange: (value: string) => void;
}) {
  const value = asOf.source === "today" ? TODAY : asOf.source === "saved" ? asOf.snapshot.periodKey : ANOTHER;
  return (
    <section
      id={AS_OF_BAR_ID}
      aria-label="Report date"
      className="flex scroll-mt-32 flex-wrap items-center gap-x-4 gap-y-3 rounded-2xl border border-border/60 bg-card px-4 py-3 shadow-sm"
    >
      <div className="flex min-w-0 flex-1 basis-full flex-wrap items-center gap-2 sm:flex-none sm:basis-auto">
        <Label htmlFor="earned-value-as-of" className="shrink-0">
          As of
        </Label>
        <Select
          value={value}
          onValueChange={(next) =>
            onChange(
              next === TODAY
                ? ""
                : // The end of last month is the date people are usually asked about.
                  next === ANOTHER
                  ? periodEndDate(shiftPeriod(periodKeyOf(readOn), -1))
                  : next,
            )
          }
        >
          <SelectTrigger id="earned-value-as-of" className="min-w-0 flex-1 text-left sm:w-60 sm:flex-none">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={TODAY}>Today, {formatDay(readOn)}</SelectItem>
            {[...snapshots].reverse().map((snapshot) => (
              <SelectItem key={snapshot.id} value={snapshot.periodKey}>
                {formatPeriodKey(snapshot.periodKey)}, as saved
              </SelectItem>
            ))}
            <SelectItem value={ANOTHER}>Another date, plan only</SelectItem>
          </SelectContent>
        </Select>
        {asOf.source === "plan" ? <PlanDate date={asOf.date} onChange={onChange} /> : null}
      </div>
      <p className="min-w-0 text-sm text-muted-foreground sm:ml-auto">
        Measured against{" "}
        {baselineHref ? (
          <Link href={baselineHref} className="font-semibold text-primary hover:underline">
            {baselineName}
          </Link>
        ) : (
          <span className="font-semibold text-foreground">{baselineName}</span>
        )}
      </p>
    </section>
  );
}

function PlanDate({ date, onChange }: { date: string; onChange: (date: string) => void }) {
  const [state, setState] = useState({ date, typed: date });
  if (state.date !== date) setState({ date, typed: date });
  return (
    <Input
      type="date"
      aria-label="Date of the plan"
      value={state.typed}
      onChange={(event) => {
        const typed = event.target.value;
        setState((current) => ({ ...current, typed }));
        // A year being typed passes through ones like 0202: a date, but nobody's report.
        if (isDateKey(typed) && typed >= "2000-01-01" && typed <= "2100-12-31") onChange(typed);
      }}
      className="w-full sm:w-44"
    />
  );
}

/* ── The figures ────────────────────────────────────────────────────────────────────────────── */

const MEANINGS: Record<EvmFigureKey, ReactNode> = {
  bac: "What the whole project should cost, from the plan it is measured against. Planners call it the budget at completion.",
  pv: "The budget of the work that should have been done by this date if everything had gone to plan.",
  ev: "The budget of the work that is really done. It is what the work was meant to cost, not what it did cost. Supply counts from its orders, clearances, inspections, dispatches and receipts; civil and erection from quantities certified in a JMC, or from Tower Progress where the rules say so.",
  ac: "What has been spent by this date, as recorded on this page month by month. Nothing else in the app adds up to a project’s whole cost.",
  sv: "Earned value less planned value. Below zero, less work is done than was planned by now. It is a sum of money, not of days.",
  cv: "Earned value less actual cost. Below zero, the work done has cost more than its budget.",
  spi: "Earned value divided by planned value. 1 is on plan; 0.90 means nine-tenths of the work planned by now is done.",
  cpi: "Earned value divided by actual cost. 1 is on budget; 0.90 means each rupee spent has done 90 paise worth of work.",
  eac: "What the whole project will cost if money goes on being spent at the rate so far: the total budget divided by the cost index. It is arithmetic, not anybody’s estimate.",
  vac: "The total budget less the forecast cost. Above zero is a saving, below zero an overrun.",
  tcpi: "How much work each rupee still in the budget has to do for the project to finish within it. Above 1, the rest of the work has to go better than planned.",
  finish: "When the work would finish if it goes on at the pace so far: the planned length of the project divided by the schedule index.",
};

/** Rupees in short, with the whole amount on hover; an index to two decimals; a date as a date. */
function shown(key: EvmFigureKey, figure: EvmFigure): { value?: string; title?: string } {
  if (figure.date) return { value: formatDay(figure.date) };
  if (figure.value === undefined) return {};
  if (key === "spi" || key === "cpi" || key === "tcpi") return { value: formatEvmIndex(figure.value) };
  return { value: formatINRCompact(figure.value), title: formatINR(figure.value) };
}

export function EarnedValueFigures({
  position,
  figures,
  settings,
  unverified,
}: {
  position: EvmPosition;
  figures: Record<EvmFigureKey, EvmFigure>;
  settings: Pick<ProjectControlSettings, "spiRedBelow" | "cpiRedBelow">;
  /** The part of today's earned value that nobody has verified yet. */
  unverified: number;
}) {
  return (
    <PlanStrip
      label={`Earned value as of ${formatDay(position.asOfDate)}`}
      className="sm:grid-cols-3 xl:grid-cols-6"
    >
      {EVM_FIGURE_KEYS.map((key) => {
        const figure = figures[key];
        const { value, title } = shown(key, figure);
        const note = describeEvmFigure(key, figures, settings);
        const tone: PlanTone = note?.tone ?? "plain";
        const { name, short } = EVM_FIGURE_NAMES[key];
        return (
          <PlanStat
            key={key}
            name={name}
            short={key === "finish" ? undefined : short}
            about={MEANINGS[key]}
            value={value}
            title={title}
            note={
              key === "ev" && note && unverified > 0 ? (
                <>
                  {note.text}
                  <span className="block text-amber-700" title={formatINR(unverified)}>
                    {formatINRCompact(unverified)} of it is not verified
                  </span>
                </>
              ) : (
                (note?.text ?? figure.reason)
              )
            }
            tone={tone}
          />
        );
      })}
    </PlanStrip>
  );
}
