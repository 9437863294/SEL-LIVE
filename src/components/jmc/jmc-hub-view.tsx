"use client";

/**
 * The JMC dashboard — the module's landing screen.
 *
 * Figures and charts, not a run of stage cards and a list of certificates (the user, 2026-12-03:
 * "jmc dashboard should show dashboard not just links and cards"). The stages are the sidebar's to
 * open and the log lists the certificates; here the register is read as numbers — how much has been
 * measured and certified, where the value is held in the pipeline and by scope, how long the open
 * certificates have waited, and which step keeps them waiting.
 *
 * Props only: it holds no data and reads no permissions, so the page above it keeps owning those
 * and this can be rendered from fabricated props to check a design. Every figure comes from
 * project-management-jmc-dashboard.ts, the same arithmetic the JMC log uses.
 *
 * Colours are plain hex and theme tokens — no `color-mix()`, which Chrome 109 on the Windows 7 PCs
 * drops silently, leaving blank backgrounds.
 */

import { type MouseEvent, type ReactNode } from "react";
import Link from "next/link";
import { CalendarClock, ClipboardList, FileCheck2, Hourglass, IndianRupee } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { HeroBand, HERO_PRIMARY_BUTTON } from "@/components/project-management/hero-band";
import {
  MODULE_STAGE_COLOURS,
  ModuleSectionHeading,
  ModuleStatTile,
} from "@/components/project-management/module-dashboard-kit";
import { JMC_MAIN_CLASS } from "@/components/jmc/jmc-page-shell";
import { JmcDashboardCharts } from "@/components/jmc/jmc-dashboard-charts";
import {
  JmcAgeingChart,
  JmcPipelineChart,
  JmcScopeChart,
  JmcStageTimeChart,
} from "@/components/jmc/jmc-analytics-charts";
import {
  formatJmcAmount,
  type JmcAnalytics,
  type JmcDashboardReading,
} from "@/lib/project-management-jmc-dashboard";
import { cn } from "@/lib/utils";

/**
 * The stage band colours, shared with the other module dashboards.
 *
 * Kept exported under this name because the JMC screens have always read it here.
 */
export const JMC_STAGE_COLOURS = MODULE_STAGE_COLOURS;

export interface JmcDashboardViewProps {
  back: { href: string; label: string; onClick?: (event: MouseEvent<HTMLAnchorElement>) => void };
  crumbs?: readonly { label: string; href?: string }[];
  projectName: string;
  description: ReactNode;
  /** The register's month series, for the two trend charts. */
  reading: JmcDashboardReading;
  /** Everything the other figures and charts read. */
  analytics: JmcAnalytics;
  create?: { href: string };
  isLoading?: boolean;
  /** Shown in place of the figures when the register could not be read. */
  loadError?: string;
}

const jmcs = (count: number) => `${count} JMC${count === 1 ? "" : "s"}`;

/* ── The screen ─────────────────────────────────────────────────────────────────────────────── */

export function JmcDashboardView({
  back,
  crumbs,
  projectName,
  description,
  reading,
  analytics,
  create,
  isLoading,
  loadError,
}: JmcDashboardViewProps) {
  const stageCount = analytics.stageTimes.length;

  return (
    <main className={JMC_MAIN_CLASS}>
      <HeroBand
        band="emerald"
        icon={ClipboardList}
        back={back}
        crumbs={crumbs}
        title="JMC Management"
        description={description}
        actions={
          <>
            {projectName ? (
              <span className="inline-flex items-center gap-2 rounded-xl border border-white/30 bg-white/10 px-3.5 py-2 font-extrabold">
                <span
                  className="h-2 w-2 rounded-full bg-yellow-300 ring-4 ring-yellow-300/25"
                  aria-hidden="true"
                />
                <span className="max-w-[12rem] truncate">{projectName}</span>
              </span>
            ) : null}
            {create ? (
              <Button asChild className={cn(HERO_PRIMARY_BUTTON, "text-emerald-900")}>
                <Link href={create.href}>Create JMC</Link>
              </Button>
            ) : null}
          </>
        }
      />

      {loadError ? (
        <Card className="border-destructive/40">
          <CardContent className="p-6 text-sm font-semibold text-muted-foreground">
            {loadError} The pages in the sidebar still work; reload to try the figures again.
          </CardContent>
        </Card>
      ) : isLoading ? (
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {[0, 1, 2, 3].map((tile) => (
              <Skeleton key={tile} className="h-[86px] rounded-xl" />
            ))}
          </div>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {[0, 1].map((chart) => (
              <Skeleton key={chart} className="h-[260px] rounded-xl" />
            ))}
          </div>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <ModuleStatTile
              icon={IndianRupee}
              label="Measured value"
              value={formatJmcAmount(analytics.measuredValue)}
              note={analytics.liveCount > 0 ? `${jmcs(analytics.liveCount)} raised` : "Nothing raised yet"}
              tone={["#6ee7b7", "#059669"]}
            />
            <ModuleStatTile
              icon={FileCheck2}
              label="Certified value"
              value={formatJmcAmount(analytics.certifiedValue)}
              note={
                analytics.certifiedPct === null
                  ? "Nothing measured yet"
                  : `${analytics.certifiedPct}% of the measured value`
              }
              tone={["#93c5fd", "#2563eb"]}
            />
            <ModuleStatTile
              icon={Hourglass}
              label="Awaiting certification"
              value={formatJmcAmount(analytics.openValue)}
              note={
                analytics.openCount > 0 ? `${jmcs(analytics.openCount)} in the workflow` : "Nothing waiting"
              }
              tone={["#c4b5fd", "#7c3aed"]}
            />
            <ModuleStatTile
              icon={CalendarClock}
              label="Past their deadline"
              value={String(analytics.overdueCount)}
              note={
                analytics.oldestOpenDays === null
                  ? "Nothing outstanding"
                  : `Oldest open JMC: ${analytics.oldestOpenDays} day${analytics.oldestOpenDays === 1 ? "" : "s"}`
              }
              tone={["#fcd34d", "#d97706"]}
            />
          </div>

          <ModuleSectionHeading
            title="Where the value is"
            hint={[
              stageCount === 0 ? "No workflow stages configured" : `Across the ${stageCount} stages`,
              analytics.rejectedCount > 0
                ? `${jmcs(analytics.rejectedCount)} rejected (${formatJmcAmount(analytics.rejectedValue)}), not counted`
                : "",
            ]
              .filter(Boolean)
              .join(" · ")}
          />
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <JmcPipelineChart pipeline={analytics.pipeline} />
            <JmcScopeChart byScope={analytics.byScope} scopeField={analytics.scopeField} />
          </div>

          <ModuleSectionHeading title="Over time" hint="The last six months" />
          <JmcDashboardCharts months={reading.months} />

          <ModuleSectionHeading title="Where time goes" hint="Open certificates, and the steps that hold them" />
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <JmcAgeingChart ageing={analytics.ageing} />
            <JmcStageTimeChart stageTimes={analytics.stageTimes} />
          </div>
        </>
      )}
    </main>
  );
}
