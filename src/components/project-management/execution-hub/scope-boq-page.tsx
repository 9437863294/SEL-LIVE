"use client";

/**
 * The scope's BOQ page — every Civil or Erection BOQ line with what Daily Progress has booked
 * against it, what the JMCs have certified, who holds the work order, and its value.
 *
 * Opened from the hub's BOQ tile. The lines used to sit on the hub itself; the hub is a dashboard of
 * figures and charts and keeps no item lists (the user, 2026-12-03: "dont keep such things in the
 * dashboard"), so they have this page of their own. Same figures as the hub: one data hook, without
 * the tower line and work packages the list does not use.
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
import { useBackNavigation } from "@/hooks/use-back-navigation";
import { EXECUTION_HUB_THEMES, type ExecutionHubScope } from "./hub-shared";
import { useExecutionHubData } from "./use-execution-hub-data";
import { HubBoqLines } from "./hub-boq-lines";

export function ScopeBoqPage({ scope }: { scope: ExecutionHubScope }) {
  const searchParams = useSearchParams();
  const mappingId = searchParams?.get("project") ?? "";
  const data = useExecutionHubData(scope, mappingId, { towers: false, workPackages: false });
  const theme = EXECUTION_HUB_THEMES[scope];
  const isThemed = useContext(PageHeaderRendererContext) !== null;
  const projectQuery = `?project=${encodeURIComponent(mappingId)}`;
  const hubHref = `/project-management/${scope.toLowerCase()}${projectQuery}`;
  const back = useBackNavigation(hubHref, { fallbackLabel: `Back to ${theme.title}` });
  const title = `${theme.title} BOQ`;

  if (data.isResolving) {
    return (
      <main className="min-h-[calc(100dvh-4rem)] space-y-4 p-4 sm:p-6">
        <Skeleton className="h-12 w-72 max-w-full rounded-xl" />
        <Skeleton className="h-96 w-full rounded-2xl" />
      </main>
    );
  }

  if (!data.canView) {
    // Erection keeps the card it had: it is outside the module's theme.
    if (isThemed) return <PmModuleDenied title={theme.title} icon={theme.icon} />;
    return (
      <main className="min-h-[calc(100dvh-4rem)] p-4 sm:p-6">
        <PageHeader title={title} icon={theme.icon} />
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
              Return to Project Management and choose a project before opening the {theme.title} BOQ.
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
    <main className="min-h-[calc(100dvh-4rem)] p-4 sm:p-6">
      <PageHeader
        title={title}
        icon={theme.icon}
        breadcrumbs={[
          { label: "Project Management", href: "/project-management" },
          { label: data.mapping.projectName || "Project", href: `/project-management${projectQuery}` },
          { label: theme.title, href: hubHref },
        ]}
        backHref={back.href}
        backLabel={back.label}
        onBackClick={back.onClick}
      />

      {data.loadError ? (
        <Card className="mb-4 border-destructive/40">
          <CardContent className="p-4 text-sm text-destructive">{data.loadError}</CardContent>
        </Card>
      ) : null}

      <HubBoqLines
        scope={scope}
        boqLines={data.boqLines}
        underWay={data.underWay}
        isLoading={data.isLoading}
        fullBoqHref={data.links.boq}
      />
    </main>
  );
}
