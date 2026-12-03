"use client";

/**
 * Erection › Work packages — the scope's work-package register and its subcontract & measurement
 * coverage, which used to be the whole Erection page. The Erection hub (one level up) now opens on
 * the scope's figures and links here.
 */

import { useSearchParams } from "next/navigation";
import ScopeExecutionWorkspace from "@/components/project-management/scope-execution-workspace";

export default function ErectionWorkPackagesPage() {
  const searchParams = useSearchParams();
  return (
    <ScopeExecutionWorkspace
      mappingId={searchParams?.get("project") ?? ""}
      scope="Erection"
    />
  );
}
