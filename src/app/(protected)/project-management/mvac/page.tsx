"use client";

/**
 * Project Management's MVAC dashboard, the module's landing screen.
 *
 * This file answers the permission questions and hands over the shared register's figures; the screen
 * is `MvacDashboardView`. Moving between the MVAC screens is the module sidebar's job.
 */

import { useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useAuth } from "@/components/auth/AuthProvider";
import { MvacAssign } from "@/components/mvac/mvac-assign";
import { MvacDashboardView } from "@/components/mvac/mvac-dashboard-view";
import { useMvacRecords, useMvacRegister } from "@/components/mvac/mvac-shell";
import { PmLoadError } from "@/components/project-management/pm-page-states";
import { supplyGate, useSupplyProject } from "@/components/project-management/supply-document-shared";
import { useAuthorization } from "@/hooks/useAuthorization";
import { useBackNavigation } from "@/hooks/use-back-navigation";
import { mvacTrouble } from "@/lib/project-management-mvac-entries";
import {
  PM_MVAC_PERMISSION_RESOURCE,
  mvacParentHref,
  mvacTabHref,
} from "@/lib/project-management-mvac-module";
import { supplyStage } from "@/lib/project-management-supply-ledger";

export default function MvacDashboardPage() {
  const mappingId = useSearchParams()?.get("project") ?? "";
  const back = useBackNavigation(mvacParentHref(mappingId), { fallbackLabel: "Back to Supply" });
  const { users } = useAuth();
  const { can, isLoading: isAuthLoading } = useAuthorization();
  const project = useSupplyProject(mappingId);
  const register = useMvacRegister();
  const records = useMvacRecords();
  const { workflow } = register;
  const [assigning, setAssigning] = useState<"unowned" | "stranded" | null>(null);
  const canAssign = !isAuthLoading && can("Edit Settings", PM_MVAC_PERMISSION_RESOURCE);
  const stuck = useMemo(() => {
    const of = (trouble: "unowned" | "stranded") =>
      records.filter((record) => mvacTrouble(record, workflow, users) === trouble);
    return { unowned: of("unowned"), stranded: of("stranded") };
  }, [records, workflow, users]);
  const canCreate = !isAuthLoading && can(supplyStage("mvac").raiseAction, PM_MVAC_PERMISSION_RESOURCE);

  const isWorkingItOut = isAuthLoading || project.isResolving;
  const gate = isWorkingItOut
    ? null
    : supplyGate({
        isAuthLoading,
        canView: can("View", PM_MVAC_PERMISSION_