"use client";

/**
 * The MVAC dashboard, the module's landing screen: how many certificates there are and what has
 * become of them, what waits at each stage, what needs somebody's attention, how much was accepted,
 * and the last six months.
 *
 * Figures and charts only: the sidebar opens the stages and the register lists the certificates.
 * Everything is quantity, not money — what a certificate is worth is billing's question.
 *
 * Props only: it holds no data and reads no permissions, so the page above it keeps owning those.
 */

import type { MouseEvent, ReactNode } from "react";
import Link from "next/link";
import { ClipboardCheck, FilePlus } from "lucide-react";
import { FindingLink, StripCaption } from "@/components/mc/dashboard-parts";
import { MvacPageShell } from "@/components/mvac/mvac-page-shell";
import { MvacUnitBars } from "@/components/mvac/mvac-unit-bars";
import {
  DprFindingsList,
  DprStat,
  DprStatStrip,
  type DprFinding,
} from "@/components/project-management/dpr/reports-parts";
import { ModuleTrendCharts } from "@/components/project-management/module-dashboard-charts";
import { MODULE_STAGE_COLOURS } from "@/components/project-management/module-dashboard-kit";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import type { MvacDashboardReading } from "@/lib/project-management-mvac-dashboard";
import { supplyTotalText } from "@/lib/project-management-supply-register";
import { formatQuantity } from "@/lib/quantity-format";

export interface MvacDashboardViewProps {
  back: { href: string; label: string; onClick?: (event: MouseEvent<HTMLAnchorElement>) => void };
  create?: { href: string };
  registerHref: string;
  reading: MvacDashboardReading;
  /** Gives the certificates of one of these findings to somebody; absent for somebody who may not. */
  onAssign?: (trouble: "unowned" | "stranded") => void;
  /** False until the register has been read once: nothing is known yet, which is not zero. */
  isReady: boolean;
  isLoading?: boolean;
  /** What went wrong with a read, and the way to try again. */
  notice?: ReactNode;
}

const certificates = (count: number) => `${formatQuantity(count)} ${count === 1 ? "certificate" : "certificates"}`;

/** The strip width that fits `cells` figures with the fewest empty cells. */
const stripColumns = (cells: number): 2 | 3 | 4 | 6 | 8 =>
  cells <= 2 ? 2 : cells === 3 ? 3 : cells === 4 ? 4 : cells <= 6 ? 6 : 8;

function DashboardSkeleton() {
  return (
    <div className="space-y-4" aria-busy="true" aria-label="Loading">
      <Skeleton className="h-[74px] rounded-2xl" />
      <Skeleton className="h-[74px] rounded-2xl" />
      <Skeleton className="h-32 rounded-2xl" />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Skeleton className="h-[260px] rounded-xl" />
        <Skeleton className="h-[260px] rounded-xl" />
      </div>
    </div>
  );
}

function findingsOf(
  reading: MvacDashboardReading,
  registerHref: string,
  onAssign: MvacDashboardViewProps["onAssign"],
): DprFinding[] {
  const findings: DprFinding[] = [];
  const assign = (trouble: "unowned" | "stranded") =>
    onAssign ? (
      <Button type="button" variant="outline" size="sm" onClick={() => onAssign(trouble)}>
        Assign
      </Button>
    ) : undefined;
  const add = (count: number, finding: Omit<DprFinding, "title"> & { says: string }) => {
    const { says, ...rest } = finding;
    if (count) findings.push({ ...rest, title: `${certificates(count)} ${says}` });
  };
  add(reading.overdue, {
    key: "overdue",
    tone: "danger",
    says: "past the time allowed",
    detail: "The most urgent is first on its stage's page.",
  });
  add(reading.unowned, {
    key: "unowned",
    tone: "danger",
    says: "with nobody to act",
    detail: onAssign
      ? "Nobody is set for their stage, or its people have left."
      : "Ask somebody with the Edit Settings right on MVAC to assign them.",
    action: assign("unowned"),
  });
  add(reading.stranded, {
    key: "stranded",
    tone: "danger",
    says: "at a stage that was removed",
    detail: onAssign
      ? "No stage's page lists them. Send them to another stage."
      : "Ask somebody with the Edit Settings right on MVAC to send them to another stage.",
    action: reading.stages.length ? assign("stranded") : undefined,
  });
  add(reading.unrecorded, {
    key: "unrecorded",
    tone: "warning",
    says: "with no acceptance recorded",
    detail: "They have left the stages, and cannot be billed until it is recorded.",
    action: <FindingLink href={`${registerHref}&view=Open`}>Open these</FindingLink>,
  });
  add(reading.rejected, {
    key: "rejected",
    tone: "warning",
    says: "rejected but not cancelled",
    detail: "Each still holds its quantity. Cancel it on the register to free it.",
  });
  return findings;
}

export function MvacDashboardView({
  back,
  create,
  registerHref,
  reading,
  onAssign,
  isReady,
  isLoading,
  notice,
}: MvacDashboardViewProps) {
  const findings = findingsOf(reading, registerHref, onAssign);
  const units = reading.totals.map((total) => total.unit);
  // Quantities add up only while the register has one unit; with several, count the items instead.
  const onlyUnit = units.length === 1 ? units[0] || "no unit" : "";

  return (
    <MvacPageShell>
      <PageHeader
        title="MVAC"
        icon={ClipboardCheck}
        backHref={back.href}
        backLabel={back.label}
        onBackClick={back.onClick}
        actions={
          create ? (
            <Button asChild>
              <Link href={create.href}>
                <FilePlus className="mr-2 h-4 w-4" aria-hidden="true" />
                Create MVAC
              </Link>
            </Button>
          ) : undefined
        }
      />
      {notice}
      {isLoading ? <DashboardSkeleton /> : null}

      {!isLoading && isReady ? (
        <>
          <div className="space-y-2">
            <StripCaption
              title="Certificates"
              tip="Every certificate raised on this project. One that is signed off has passed every stage or, where it was never sent through stages, has its acceptance recorded. Drafts and cancelled certificates hold no quantity."
            />
            <DprStatStrip label="Certificates" columns={6}>
              <DprStat
                label="Raised"
                value={formatQuantity(reading.count)}
                detail={
                  reading.count
                    ? `${formatQuantity(reading.lines)} ${reading.lines === 1 ? "item" : "items"} on ${formatQuantity(reading.orders)} ${reading.orders === 1 ? "order" : "orders"}`
                    : "Nothing raised yet"
                }
                accent="#7c3aed"
              />
              <DprStat label="At a stage" value={formatQuantity(reading.inWorkflow)} accent="#0284c7" />
              <DprStat
                label="Signed off"
                value={formatQuantity(reading.completed)}
                detail={reading.count ? `${Math.floor((reading.completed / reading.count) * 100)}% of those raised` : undefined}
                accent="#059669"
              />
              <DprStat label="Rejected" value={formatQuantity(reading.rejected)} accent="#e11d48" />
              <DprStat label="Drafts" value={formatQuantity(reading.drafts)} accent="#64748b" />
              <DprStat label="Cancelled" value={formatQuantity(reading.cancelled)} accent="#94a3b8" />
            </DprStatStrip>
          </div>

          {reading.stages.length ? (
            <div className="space-y-2">
              <StripCaption
                title="Waiting for approval"
                tip="Certificates at each stage and the quantity they submit, as that stage's page lists them."
              />
              <DprStatStrip label="Waiting for approval" columns={stripColumns(reading.stages.length + 1)}>
                <DprStat
                  label="All stages"
                  value={formatQuantity(reading.inWorkflow)}
                  detail={
                    reading.oldestWaitingDays === null
                      ? "Nothing is waiting"
                      : `Oldest open ${formatQuantity(reading.oldestWaitingDays)} ${reading.oldestWaitingDays === 1 ? "day" : "days"}`
                  }
                  accent="#475569"
                />
                {reading.stages.map((stage, index) => (
                  <DprStat
                    key={stage.id}
                    label={stage.name}
                    value={formatQuantity(stage.waiting)}
                    detail={stage.waiting ? supplyTotalText(stage.waitingTotals, "presentedQty", 2) : undefined}
                    accent={MODULE_STAGE_COLOURS[index % MODULE_STAGE_COLOURS.length][1]}
                  />
                ))}
              </DprStatStrip>
            </div>
          ) : (
            <p className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
              No approval stage is set, so a certificate is raised and accepted on the register. Stages are set in
              Settings.
            </p>
          )}

          {findings.length ? <DprFindingsList findings={findings} empty="" /> : null}

          <MvacUnitBars totals={reading.totals} empty="Nothing has been submitted for joint acceptance yet." />

          <ModuleTrendCharts
            months={reading.months.map((month) => ({
              key: month.key,
              label: month.label,
              count: month.raised,
              value: onlyUnit ? month.acceptedQty : month.acceptedLines,
            }))}
            countTitle="Certificates raised each month"
            countLabel="Raised"
            countEmpty="No certificate was raised in the last six months."
            valueTitle={onlyUnit ? `Quantity accepted each month (${onlyUnit})` : "Items accepted each month"}
            valueLabel="Accepted"
            valueEmpty="Nothing was accepted in the last six months."
            formatValue={formatQuantity}
          />
        </>
      ) : null}
    </MvacPageShell>
  );
}
