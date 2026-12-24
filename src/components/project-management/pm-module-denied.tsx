"use client";

/**
 * What a whole sub-module shows to somebody who has no right in it: its name, and the way back. The
 * app's own card for this has neither.
 */

import { useContext } from "react";
import type { LucideIcon } from "lucide-react";
import { PmAccessDenied } from "@/components/project-management/pm-page-states";
import { PageHeader } from "@/components/shared/page-header";
import { PmProjectScopeContext } from "@/hooks/pm-project-scope-context";

export function PmModuleDenied({ title, icon }: { title: string; icon: LucideIcon }) {
  const mappingId = useContext(PmProjectScopeContext)?.mappingId;
  return (
    <main className="min-h-[calc(100dvh-4rem)] space-y-4 p-4 sm:p-6">
      <PageHeader
        title={title}
        icon={icon}
        backHref={mappingId ? `/project-management?project=${encodeURIComponent(mappingId)}` : "/project-management"}
        backLabel="Back to Project Management"
      />
      <PmAccessDenied what={`open ${title}`} />
    </main>
  );
}
