"use client";

/**
 * Work Breakdown — the BOQ register with the sub-items each line is broken into.
 *
 * A client's BOQ line is what you are paid for; a sub-item is what you actually buy and build.
 * Breaking "Earthing system, 1 LOT" into pits, strip and testing gives each part its own unit and
 * quantity, while the client's JMC and RA bill stay on the LOT.
 *
 * Two rules this screen exists to enforce:
 *
 *  - **A line with work against it cannot be broken down.** Its indents, orders and measurements
 *    point at the line; children would mean the line's records and its children's were both
 *    counted. The padlock on its row says so.
 *  - **The parts always add back to the line.** A sub-item takes a *share*, never its own typed
 *    rate, so the contract total cannot drift because somebody subdivided a line.
 *
 * This is not Daily Progress's breakdown. DPR splits a line for how work is sequenced day to day;
 * this splits it for what is bought and sub-contracted, and the two are separate records that
 * share only their arithmetic (`boq-breakdown.ts`).
 */

import { useSearchParams } from "next/navigation";
import { ListTree } from "lucide-react";
import {
  BoqBreakdownRegister,
  BoqBreakdownSkeleton,
} from "@/components/project-management/boq/boq-breakdown-register";
import { PmAccessDenied, PmSelectProject } from "@/components/project-management/pm-page-states";
import { PageHeader } from "@/components/shared/page-header";
import { useAuthorization } from "@/hooks/useAuthorization";
import { useBackNavigation } from "@/hooks/use-back-navigation";

export default function BoqBreakdownPage() {
  const searchParams = useSearchParams();
  const mappingId = searchParams?.get("project") ?? "";
  const { can, isLoading: isAuthLoading } = useAuthorization();
  const back = useBackNavigation(
    mappingId ? `/project-management/boq?project=${encodeURIComponent(mappingId)}` : "/project-management/boq",
    { fallbackLabel: "Back to BOQ" },
  );

  return (
    <main className="min-h-[calc(100dvh-4rem)] space-y-4 p-4 sm:p-6">
      <PageHeader
        title="Work breakdown"
        icon={ListTree}
        backHref={back.href}
        backLabel={back.label}
        onBackClick={back.onClick}
      />

      {isAuthLoading ? (
        <BoqBreakdownSkeleton />
      ) : !can("View", "Project Management.BOQ") ? (
        <PmAccessDenied what="view the work breakdown" />
      ) : !mappingId ? (
        <PmSelectProject what="see its work breakdown" />
      ) : (
        // Another project starts with its own lines, filters and open levels.
        <BoqBreakdownRegister key={mappingId} mappingId={mappingId} />
      )}
    </main>
  );
}
