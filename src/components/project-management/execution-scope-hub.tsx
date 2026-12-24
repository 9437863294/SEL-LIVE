"use client";

/**
 * The Civil and Erection hubs — one page, two scopes.
 *
 * The scope read as one picture: how far the work has got, where the plan said it would be by now,
 * and how much of it the client has agreed to. Civil was built this way first; Erection used to open
 * on a bare work-package register with no BOQ in sight (the user, 2026-12-03: "make it as we design
 * supply and civil dashboard"), so both now run on this page, with Erection adding its tower line
 * and its work packages (which keep their own page, /project-management/erection/work-packages).
 *
 * A dashboard of figures and charts only — no item lists, no row of action buttons (the user,
 * 2026-12-03: "dont keep such things in the dashboard"). The scope's BOQ lines are on their own
 * page (/project-management/{civil|erection}/boq), opened from the BOQ tile.
 *
 * Each section is its own file in ./execution-hub; hub-shared.ts is the contract between them.
 * Figures come from project-management-civil-progress.ts, read per scope: value is the only
 * common denominator, and where a register is empty a figure reads "—", never 0%.
 */

import { useContext } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ShieldAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { PageHeader, PageHeaderRendererContext } from "@/components/shared/page-header";
import { PmModuleDenied } from "@/components/project-management/pm-module-denied";
import { EXECUTION_HUB_THEMES, type ExecutionHubScope } from "./execution-hub/hub-shared";
import { useExecutionHubData } from "./execution-hub/use-execution-hub-data";
import { HubHero } from "./execution-hub/hub-hero";
import { HubRegisterTiles } from "./execution-hub/hub-register-tiles";
import { HubProgressCurve } from "./execution-hub/hub-progress-curve";
import { HubTowerLineCard } from "./execution-hub/hub-tower-line";
import { HubRail } from "./execution-hub/hub-rail";

export function ExecutionScopeHub({ scope }: { scope: ExecutionHubScope }) {
  const searchParams = useSearchParams();
  const mappingId = searchParams?.get("project") ?? "";
  const data = useExecutionHubData(scope, mappingId);
  const theme = EXECUTION_HUB_THEMES[scope];
  const isThemed = useContext(PageHeaderRendererContext) !== null;

  if (data.isResolving) {
    return (
      <main className="min-h-[calc(100dvh-4rem)] space-y-5 p-4 sm:p-6">
        <Skeleton className="h-60 w-full rounded-3xl" />
        <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-3">
          {[1, 2, 3].map((index) => (
            <Skeleton key={index} className="h-48 rounded-2xl" />
          ))}
        </div>
      </main>
    );
  }

  if (!data.canView) {
    // Erection keeps the card it had: it is outside the module's theme.
    if (isThemed) return <PmModuleDenied title={theme.title} icon={theme.icon} />;
    return (
      <main className="min-h-[calc(100dvh-4rem)] p-4 sm:p-6">
        <PageHeader title={theme.title} icon={theme.icon} />
        <Card>
          <CardHeader>
            <CardTitle>Access Denied</CardTitle>
            <CardDescription>You do not have permission to view {theme.title}.</CardDescription>
          </CardHeader>
          <CardContent className="flex justify-center p-8">
            <ShieldAlert className="h-16 w-16 text-destructive" />
          </CardContent>
        </Card>
      </main>
    );
  }

  if (!data.mapping) {
    return (
      <main className="min-h-[calc(100dvh-4rem)] p-4 sm:p-6">
        <Card>
          <CardHeader>
            <CardTitle>Select a project first</CardTitle>
            <CardDescription>
              Return to Project Management and choose a project before opening {theme.title}.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button asChild>
              <Link href="/project-management">Select Project</Link>
            </Button>
          </CardContent>
        </Card>
      </main>
    );
  }

  return (
    <main className="min-h-[calc(100dvh-4rem)] space-y-5 p-4 sm:p-6">
      <HubHero
        scope={scope}
        mappingId={mappingId}
        projectName={data.mapping.projectName}
        headline={data.headline}
        isLoading={data.isLoading}
      />

      {data.loadError ? (
        <Card className="border-destructive/40">
          <CardContent className="p-4 text-sm text-destructive">{data.loadError}</CardContent>
        </Card>
      ) : null}

      <HubRegisterTiles data={data} />

      <HubRail
        scope={scope}
        isLoading={data.isLoading}
        todaySnapshot={data.todaySnapshot}
        attention={data.attention}
        subcontractors={data.subcontractors}
        subcontractorsHref={data.links.subcontractors}
      />

      {data.towers ? (
        <HubTowerLineCard line={data.towers} href={data.links.towerProgress} isLoading={data.isLoading} />
      ) : null}
      <HubProgressCurve
        scope={scope}
        points={data.curve.points}
        hasData={data.curve.hasData}
        isLoading={data.isLoading}
        rangeKey={data.curve.rangeKey}
        onRangeChange={data.curve.setRangeKey}
      />
    </main>
  );
}
