"use client";

/**
 * The JMC dashboard, the module's landing screen: what the JMCs on this project come to and how much
 * of it the client has certified, what needs somebody's attention, where the value is held, the last
 * six months, and how long the stages take.
 *
 * Figures and charts only (the user, 2026-12-03: "jmc dashboard should show dashboard not just links
 * and cards"): the sidebar opens the stages and the log lists the certificates. Every figure comes from
 * the arithmetic the log uses, under the log's own names.
 *
 * Props only: it holds no data and reads no permissions, so the page above it keeps owning those.
 */

import type { MouseEvent, ReactNode } from "react";
import Link from "next/link";
import { ClipboardList, FilePlus } from "lucide-react";
import {
  JmcAgeingChart,
  JmcPipelineChart,
  JmcScopeChart,
  JmcStageTimeChart,
} from "@/components/jmc/jmc-analytics-charts";
import { JmcDashboardCharts } from "@/components/jmc/jmc-dashboard-charts";
import { JmcPageShell } from "@/components/jmc/jmc-page-shell";
import { FindingLink, StripCaption } from "@/components/mc/dashboard-parts";
import {
  DprFindingsList,
  DprStat,
  DprStatStrip,
  type DprFinding,
} from "@/components/project-management/dpr/reports-parts";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  formatJmcAmount,
  type JmcAnalytics,
  type JmcMonthReading,
} from "@/lib/project-management-jmc-dashboard";
import {
  JMC_OVERDUE,
  JMC_REMOVED,
  JMC_UNCERTIFIED,
  JMC_UNOWNED,
  jmcMoney,
} from "@/lib/project-management-jmc-register";
import { plural } from "@/lib/project-management-mc-register";
import { formatQuantity } from "@/lib/quantity-format";

export interface JmcDashboardViewProps {
  back: { href: string; label: string; onClick?: (event: MouseEvent<HTMLAnchorElement>) => void };
  create?: { href: string };
  /** The log, opened on one of its lists; absent for somebody who may not open the log. */
  logHref?: (where: string) => string;
  /** The last six months, for the two trend charts. */
  months: readonly JmcMonthReading[];
  /** Everything the other figures and charts read. */
  analytics: JmcAnalytics;
  /** Completed certificates with an item nobody entered a certified quantity for. */
  uncertified: number;
  /** False until the register has been read once: nothing is known yet, which is not zero. */
  isReady: boolean;
  isLoading?: boolean;
  /** What went wrong with a read, and the way to try again. */
  notice?: ReactNode;
}

/** Lakh and crore, with the exact rupees on hover. */
const Amount = ({ value }: { value: number }) => <span title={jmcMoney(value)}>{formatJmcAmount(value)}</span>;

function DashboardSkeleton() {
  return (
    <div className="space-y-4" role="status" aria-label="Loading the JMC figures">
      <Skeleton className="h-[132px] rounded-2xl" />
      {[0, 1, 2].map((row) => (
        <div key={row} className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <Skeleton className="h-[260px] rounded-2xl" />
          <Skeleton className="h-[260px] rounded-2xl" />
        </div>
      ))}
    </div>
  );
}

function findingsOf(
  analytics: JmcAnalytics,
  uncertified: number,
  logHref: JmcDashboardViewProps["logHref"],
): DprFinding[] {
  const found: Array<Omit<DprFinding, "title" | "action"> & { count: number; says: string }> = [
    {
      key: JMC_OVERDUE,
      tone: "danger",
      count: analytics.overdueCount,
      says: "past the time allowed",
      detail: "The most urgent is first on its stage's page.",
    },
    {
      key: JMC_UNOWNED,
      tone: "danger",
      count: analytics.unownedCount,
      says: "with nobody to act",
      detail: "Somebody with the Edit Settings right on JMC can assign them from the log.",
    },
    {
      key: JMC_REMOVED,
      tone: "danger",
      count: analytics.removedCount,
      says: "at a stage that was removed",
      detail: "Somebody with the Edit Settings right on JMC can send them to another stage from the log.",
    },
    {
      key: JMC_UNCERTIFIED,
      tone: "warning",
      count: uncertified,
      says: "completed with items nobody certified",
      detail: "Those items count as nothing certified. The people who certify at a stage can still enter them from the log.",
    },
  ];
  return found
    .filter(({ count }) => count > 0)
    .map(({ count, says, ...finding }) => ({
      ...finding,
      title: `${plural(count, "JMC")} ${says}`,
      action: logHref ? <FindingLink href={logHref(finding.key)}>Show in the log</FindingLink> : undefined,
    }));
}

export function JmcDashboardView({
  back,
  create,
  logHref,
  months,
  analytics,
  uncertified,
  isReady,
  isLoading,
  notice,
}: JmcDashboardViewProps) {
  const findings = findingsOf(analytics, uncertified, logHref);
  const { liveCount, certifiedPct, openCount, oldestOpenDays, completedCount, rejectedCount } = analytics;

  return (
    <JmcPageShell>
      <PageHeader
        title="JMC"
        icon={ClipboardList}
        backHref={back.href}
        backLabel={back.label}
        onBackClick={back.onClick}
        actions={
          create ? (
            <Button asChild>
              <Link href={create.href}>
                <FilePlus className="mr-2 h-4 w-4" aria-hidden="true" />
                Create JMC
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
              tip="Every JMC raised on this project. The JMC value is what the site measured, the certified value what the client agreed to. A completed JMC has passed every stage. A rejected one is left out of every other figure."
            />
            <DprStatStrip label="Certificates" columns={6}>
              <DprStat
                label="JMC value"
                value={<Amount value={analytics.measuredValue} />}
                detail={liveCount ? `On ${plural(liveCount, "JMC")}` : "Nothing raised yet"}
                accent="#7c3aed"
              />
              <DprStat
                label="Certified value"
                value={<Amount value={analytics.certifiedValue} />}
                detail={certifiedPct === null ? "Nothing measured yet" : `${certifiedPct}% of the JMC value`}
                accent="#059669"
              />
              <DprStat
                label="In the workflow"
                value={formatQuantity(openCount)}
                detail={openCount ? `Worth ${formatJmcAmount(analytics.openValue)}` : "Nothing is waiting"}
                accent="#0284c7"
              />
              <DprStat
                label="Overdue"
                value={formatQuantity(analytics.overdueCount)}
                detail={oldestOpenDays === null ? undefined : `Oldest open JMC ${plural(oldestOpenDays, "day")}`}
                accent="#d97706"
              />
              <DprStat
                label="Completed"
                value={formatQuantity(completedCount)}
                detail={completedCount ? `Worth ${formatJmcAmount(analytics.completedValue)}` : undefined}
                accent="#10b981"
              />
              <DprStat
                label="Rejected"
                value={formatQuantity(rejectedCount)}
                detail={rejectedCount ? `Worth ${formatJmcAmount(analytics.rejectedValue)}` : undefined}
                accent="#e11d48"
              />
            </DprStatStrip>
          </div>

          {analytics.stageTimes.length ? null : (
            <p className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
              No approval stage is set up for JMC, so one cannot be raised yet. Stages are set in Settings.
            </p>
          )}

          {findings.length ? <DprFindingsList findings={findings} empty="" /> : null}

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <JmcPipelineChart pipeline={analytics.pipeline} />
            <JmcScopeChart byScope={analytics.byScope} scopeField={analytics.scopeField} />
          </div>
          <JmcDashboardCharts months={months} />
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <JmcAgeingChart ageing={analytics.ageing} />
            <JmcStageTimeChart stageTimes={analytics.stageTimes} />
          </div>
        </>
      ) : null}
    </JmcPageShell>
  );
}
