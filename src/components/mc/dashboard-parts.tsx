"use client";

/**
 * What the Manufacturing Clearance and Inspections dashboards are both built from: captions, what
 * waits at each approval stage, how far each unit has come, and the reads that failed.
 *
 * Quantities are never added across units: tonnes and numbers do not come to anything.
 */

import type { ReactNode } from "react";
import Link from "next/link";
import type { ApprovalLoad } from "@/components/mc/load-approvals";
import type { ProjectLoad } from "@/components/mc/use-project-load";
import {
  DprStat,
  DprStatStrip,
  type DprFinding,
} from "@/components/project-management/dpr/reports-parts";
import { MODULE_STAGE_COLOURS } from "@/components/project-management/module-dashboard-kit";
import { PmLoadError } from "@/components/project-management/pm-page-states";
import { InfoTip } from "@/components/shared/info-tip";
import { Button } from "@/components/ui/button";
import { plural, type ApprovalQueue, type UnitProgress } from "@/lib/project-management-mc-register";
import { formatQuantity } from "@/lib/quantity-format";
import type { WorkflowStep } from "@/lib/types";
import { cn } from "@/lib/utils";

/** The small caption over a strip. The strip's own label is for screen readers only. */
export function StripCaption({ title, tip }: { title: string; tip: ReactNode }) {
  return (
    <h2 className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-muted-foreground">
      {title}
      <InfoTip label={`About ${title.toLowerCase()}`}>{tip}</InfoTip>
    </h2>
  );
}

/** For the axis of a chart that counts things: the halves the chart marks in between say nothing. */
export const wholeNumber = (value: number): string => (Number.isInteger(value) ? formatQuantity(value) : "");

/** The strip width that fits `cells` figures with the fewest empty cells. */
const stripColumns = (cells: number): 2 | 3 | 4 | 6 | 8 =>
  cells <= 2 ? 2 : cells === 3 ? 3 : cells === 4 ? 4 : cells <= 6 ? 6 : 8;

/**
 * Requests waiting at each approval stage. There is nothing to show while the register decides and
 * nothing is left in the stages from before.
 */
export function ApprovalFigures({
  load,
  queue,
  tip,
}: {
  load: ProjectLoad<ApprovalLoad<unknown>>;
  queue: ApprovalQueue | null;
  tip: string;
}) {
  const steps: WorkflowStep[] = load.data?.steps ?? [];
  if (!queue || !steps.length) return null;
  if (load.data?.route !== "stages" && !queue.open && !queue.sentBack) return null;
  return (
    <div className="space-y-2">
      <StripCaption title="Waiting for approval" tip={tip} />
      <DprStatStrip label="Waiting for approval" columns={stripColumns(steps.length + (queue.sentBack ? 2 : 1))}>
        <DprStat
          label="All stages"
          value={formatQuantity(queue.open)}
          detail={queue.open ? "Still open" : "Nothing is waiting"}
          accent="#475569"
        />
        {steps.map((step, index) => (
          <DprStat
            key={step.id}
            label={step.name}
            value={formatQuantity(queue.byStage[index] ?? 0)}
            accent={MODULE_STAGE_COLOURS[index % MODULE_STAGE_COLOURS.length][1]}
          />
        ))}
        {queue.sentBack ? (
          <DprStat
            label="Sent back"
            value={formatQuantity(queue.sentBack)}
            detail="To be corrected"
            accent="#d97706"
          />
        ) : null}
      </DprStatStrip>
    </div>
  );
}

/** The button at the end of a finding, to the list it is about. */
export function FindingLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Button asChild variant="outline" size="sm" className="h-7 px-2.5 text-xs max-sm:h-9">
      <Link href={href}>{children}</Link>
    </Button>
  );
}

/** What is wrong with the requests in the stages. */
export function approvalFindings(queue: ApprovalQueue | null): DprFinding[] {
  if (!queue) return [];
  const findings: DprFinding[] = [];
  if (queue.overdue) {
    findings.push({
      key: "approval-overdue",
      tone: "danger",
      title: `${plural(queue.overdue, "approval request")} past the time allowed`,
      detail: "The most urgent is first on its stage's page.",
    });
  }
  if (queue.unowned) {
    findings.push({
      key: "approval-unowned",
      tone: "danger",
      title: `${plural(queue.unowned, "approval request")} with nobody to act`,
      detail: "Ask an administrator to choose the stage's people.",
    });
  }
  if (queue.stranded) {
    findings.push({
      key: "approval-stranded",
      tone: "danger",
      title: `${plural(queue.stranded, "approval request")} without a stage`,
      detail: "Every stage was taken away, so no page lists them. Ask an administrator to put one back.",
    });
  }
  return findings;
}

/** One bar for each unit: what is done, what waits, and what is left. */
export function UnitBars({
  title,
  tip,
  words,
  units,
  empty,
}: {
  title: string;
  tip: string;
  /** For the legend and, in lower case, for the line under each bar. */
  words: { done: string; waiting: string; left: string };
  units: readonly UnitProgress[];
  empty: string;
}) {
  const legend = [
    { label: words.done, dot: "bg-emerald-600" },
    { label: words.waiting, dot: "bg-amber-400" },
    { label: words.left, dot: "border border-border bg-muted" },
  ];
  return (
    <section aria-label={title} className="rounded-2xl border border-border/60 bg-card p-4 shadow-sm sm:p-5">
      <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-1.5">
        <h2 className="flex items-center gap-1.5 text-sm font-extrabold">
          {title}
          <InfoTip label={`About ${title.toLowerCase()}`}>{tip}</InfoTip>
        </h2>
        {units.length ? (
          <ul className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
            {legend.map((part) => (
              <li key={part.label} className="flex items-center gap-1.5">
                <span className={cn("h-2 w-2 rounded-full", part.dot)} aria-hidden="true" />
                {part.label}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      {units.length ? (
        <ul className="grid grid-cols-1 gap-x-8 gap-y-4 lg:grid-cols-2">
          {units.map((entry) => {
            const unit = entry.unit || "No unit";
            // An order cut after it was cleared leaves more done than there is to do.
            const whole = Math.max(entry.total, entry.done + entry.waiting);
            const facts = [
              `${Math.floor((entry.done / entry.total) * 100)}% ${words.done.toLowerCase()}`,
              entry.waiting > 0 ? `${formatQuantity(entry.waiting)} ${words.waiting.toLowerCase()}` : "",
              entry.left > 0 ? `${formatQuantity(entry.left)} ${words.left.toLowerCase()}` : "",
              entry.rejected > 0 ? `${formatQuantity(entry.rejected)} rejected so far` : "",
            ].filter(Boolean);
            return (
              <li key={unit.toLowerCase()} className="min-w-0">
                <div className="flex items-baseline justify-between gap-3 text-sm">
                  <span className="truncate font-medium" title={unit}>
                    {unit}
                  </span>
                  <span className="shrink-0 tabular-nums text-muted-foreground">
                    <b className="font-semibold text-foreground">{formatQuantity(entry.done)}</b> of{" "}
                    {formatQuantity(entry.total)}
                  </span>
                </div>
                <div className="mt-1.5 flex h-2.5 overflow-hidden rounded-full bg-muted" aria-hidden="true">
                  <span className="bg-emerald-600" style={{ width: `${(entry.done / whole) * 100}%` }} />
                  <span className="bg-amber-400" style={{ width: `${(entry.waiting / whole) * 100}%` }} />
                </div>
                <p className="mt-1 text-xs tabular-nums text-muted-foreground">{facts.join(", ")}</p>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="py-4 text-center text-sm text-muted-foreground">{empty}</p>
      )}
    </section>
  );
}

/** One message for whichever reads failed, and one button that tries only those again. */
export function DashboardLoadError({
  reads,
}: {
  /** `what` starts the sentence "… could not be read": "the clearance figures". */
  reads: ReadonlyArray<{ what: string; load: ProjectLoad<unknown> }>;
}) {
  const failed = reads.filter(({ load }) => load.error);
  if (!failed.length) return null;
  const what = failed.map((read) => read.what).join(" and ");
  return (
    <PmLoadError
      message={`${what.charAt(0).toUpperCase()}${what.slice(1)} could not be read. ${failed[0].load.error}`}
      onRetry={() => failed.forEach(({ load }) => load.reload())}
    />
  );
}
