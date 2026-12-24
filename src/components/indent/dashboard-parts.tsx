"use client";

/**
 * What the Indent and RFQ dashboards are built from: a caption over a strip of figures, a figure that
 * opens the list it counts, the strip of approval stages, and the finding with a way to look at it.
 */

import type { ReactNode } from "react";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { DprStat, DprStatStrip } from "@/components/project-management/dpr/reports-parts";
import { InfoTip } from "@/components/shared/info-tip";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import type { StageLoad } from "@/lib/project-management-indent-rfq-dashboard";
import { formatJmcAmount } from "@/lib/project-management-jmc-dashboard";
import { formatRupees } from "@/lib/project-management-supply-money";
import type { WorkflowStep } from "@/lib/types";

/** Dot colours for the approval stages, used in turn. */
const STAGE_ACCENTS = ["#2563eb", "#7c3aed", "#0891b2", "#d97706", "#db2777", "#4f46e5", "#0d9488", "#ea580c"];

export const countText = (count: number): string => count.toLocaleString("en-IN");

export const plural = (count: number, one: string, many = `${one}s`): string =>
  `${countText(count)} ${count === 1 ? one : many}`;

/** "₹4.28 L" in the strip, the whole figure on hover. */
export function ShortRupees({ value }: { value: number }) {
  return <span title={formatRupees(value)}>{formatJmcAmount(value)}</span>;
}

/** A caption over what it introduces. The strips' own labels are for screen readers only. */
export function FigureSection({ title, tip, children }: { title: string; tip?: ReactNode; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-muted-foreground">
        {title}
        {tip ? <InfoTip label={`About ${title.toLowerCase()}`}>{tip}</InfoTip> : null}
      </h2>
      {children}
    </section>
  );
}

/** A figure of a strip that opens the list it counts. */
export function StatLink({
  href,
  value,
  ...stat
}: {
  href: string;
  label: string;
  value: ReactNode;
  detail?: string;
  accent: string;
  valueClassName?: string;
}) {
  return (
    <Link
      href={href}
      // The hover tint and the focus ring lie over the figure, whose own background would hide them.
      className="group relative block min-w-0 bg-card outline-none after:pointer-events-none after:absolute after:inset-0 hover:after:bg-violet-500/5 focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring"
    >
      <DprStat
        {...stat}
        value={
          <span className="inline-flex items-center gap-1">
            {value}
            <ChevronRight
              className="h-4 w-4 text-muted-foreground transition-transform group-hover:translate-x-0.5"
              aria-hidden="true"
            />
          </span>
        }
      />
    </Link>
  );
}

/** Columns for a strip of `count` figures. */
const stripColumns = (count: number): 2 | 3 | 4 | 6 | 8 =>
  count <= 2 ? 2 : count === 3 ? 3 : count === 4 ? 4 : count <= 6 ? 6 : 8;

/** What waits at each approval stage, for the reader and past its deadline. A stage opens its own page. */
export function StageStrip({
  label,
  steps,
  load,
  stageHref,
  mineHref,
}: {
  label: string;
  steps: readonly WorkflowStep[];
  load: StageLoad;
  stageHref: (stepId: string) => string;
  /** The list of what waits for the reader, where there is one. */
  mineHref?: string;
}) {
  const count = steps.length + 2;
  const waiting = load.byStage.reduce((sum, stage) => sum + stage.waiting, load.stranded);
  const mine = {
    label: "Waiting for you",
    value: countText(load.mine),
    detail: load.mine ? "To act on" : "Nothing to act on",
    accent: "#d97706",
    valueClassName: load.mine ? "text-amber-700" : undefined,
  };
  return (
    <DprStatStrip label={label} columns={stripColumns(count)}>
      {mineHref && load.mine ? <StatLink {...mine} href={mineHref} /> : <DprStat {...mine} />}
      {steps.map((step, index) => {
        const stage = load.byStage[index];
        return (
          <StatLink
            key={step.id}
            href={stageHref(String(step.id))}
            label={step.name}
            value={countText(stage?.waiting ?? 0)}
            detail={stage?.sentBack ? `and ${countText(stage.sentBack)} sent back` : `Stage ${index + 1} of ${steps.length}`}
            accent={STAGE_ACCENTS[index % STAGE_ACCENTS.length]}
          />
        );
      })}
      <DprStat
        label="Past deadline"
        value={countText(load.pastDeadline)}
        detail={waiting ? `Of ${countText(waiting)} waiting` : "Nothing waiting"}
        accent="#e11d48"
        valueClassName={load.pastDeadline ? "text-rose-700" : undefined}
      />
      {/* An odd number of figures leaves the last cell of the strip empty. */}
      {count % 2 === 1 && count !== 3 ? <div className="bg-card" aria-hidden="true" /> : null}
    </DprStatStrip>
  );
}

/** The small button at the end of a finding that opens what it is about. */
export function FindingLink({ href, children }: { href: string; children: string }) {
  return (
    <Button asChild variant="outline" size="sm" className="h-9 shrink-0 sm:h-7 sm:px-2.5 sm:text-xs">
      <Link href={href}>{children}</Link>
    </Button>
  );
}

/** A dashboard still loading: two strips of figures and two charts. The header is already on the page. */
export function DashboardSkeleton() {
  return (
    <div className="space-y-4" role="status" aria-label="Loading">
      <Skeleton className="h-48 rounded-2xl sm:h-32 2xl:h-16" />
      <Skeleton className="h-32 rounded-2xl sm:h-16" />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Skeleton className="h-64 rounded-2xl" />
        <Skeleton className="h-64 rounded-2xl" />
      </div>
    </div>
  );
}
