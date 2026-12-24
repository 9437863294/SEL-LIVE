"use client";

/** Project Controls › Settings › Earned value rules: how this project works out what it has earned. */

import type { ReactNode } from "react";
import { SlidersHorizontal } from "lucide-react";
import { PLAN_CARD, PlanPage } from "@/components/project-management/controls/baseline-frame";
import { controlsHref } from "@/components/project-management/controls/controls-ui";
import { useEarnedValueRules } from "@/components/project-management/controls/earned-value-rules-data";
import { EarnedValueRulesView } from "@/components/project-management/controls/earned-value-rules-view";
import { PmAccessDenied, PmLoadError, PmSelectProject } from "@/components/project-management/pm-page-states";
import { Skeleton } from "@/components/ui/skeleton";

export default function EarnedValueRulesPage() {
  const { project, canView, canEdit, rules, isLoading, reload, isReloading, save } = useEarnedValueRules();

  let content: ReactNode;
  if (isLoading) content = <RulesSkeleton />;
  else if (!project) content = <PmSelectProject what="see its earned value rules" />;
  else if (!canView) content = <PmAccessDenied what="see the earned value rules" />;
  else if (!rules) {
    // Never the form: with nothing read it would show the usual rules, and saving would overwrite.
    content = (
      <PmLoadError
        message="The rules could not be loaded. Check the connection and try again."
        onRetry={reload}
        retrying={isReloading}
      />
    );
  } else {
    content = <EarnedValueRulesView key={rules.projectId} rules={rules} canEdit={canEdit} onSave={save} />;
  }

  return (
    <PlanPage
      title="Earned value rules"
      icon={SlidersHorizontal}
      project={project}
      parents={[{ label: "Settings", href: controlsHref("settings", project?.mappingId ?? "") }]}
    >
      {content}
    </PlanPage>
  );
}

function RulesSkeleton() {
  return (
    <div className="space-y-4" aria-busy="true" aria-label="Loading the earned value rules">
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className={PLAN_CARD}>
          <Skeleton className="mb-4 h-5 w-56" />
          <div className="space-y-3">
            {Array.from({ length: 9 }, (_, index) => (
              <Skeleton key={index} className="h-9 w-full" />
            ))}
          </div>
        </div>
        <div className="space-y-4">
          <div className={PLAN_CARD}>
            <Skeleton className="mb-4 h-5 w-48" />
            <Skeleton className="h-24 w-full" />
          </div>
          <div className={PLAN_CARD}>
            <Skeleton className="mb-4 h-5 w-40" />
            <Skeleton className="h-56 w-full" />
          </div>
        </div>
      </div>
    </div>
  );
}
