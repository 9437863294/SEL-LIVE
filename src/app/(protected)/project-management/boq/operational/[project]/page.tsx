"use client";

/**
 * The Operational BOQ: the project's lines with the columns the company chose for site people, and
 * how far each one has come. Read only; BOQ Costing is where lines are changed. The same register,
 * so a quantity never reads one way here and another there.
 */

import { useSearchParams } from "next/navigation";
import { ClipboardCheck } from "lucide-react";
import { BoqRegister, BoqRegisterSkeleton } from "@/components/project-management/boq/boq-register";
import { useBoqRegister } from "@/components/project-management/boq/use-boq-register";
import { PmAccessDenied, PmSelectProject } from "@/components/project-management/pm-page-states";
import { PageHeader } from "@/components/shared/page-header";
import { useAuthorization } from "@/hooks/useAuthorization";
import { useBackNavigation } from "@/hooks/use-back-navigation";

const BOQ_PERMISSION = "Project Management.BOQ";

function OperationalRegister({ mappingId, canExport }: { mappingId: string; canExport: boolean }) {
  const register = useBoqRegister({ mappingId, view: "operational", enabled: true });
  return <BoqRegister register={register} mappingId={mappingId} view="operational" canExport={canExport} />;
}

export default function OperationalBoqProjectPage() {
  const mappingId = useSearchParams()?.get("project") ?? "";
  const { can, isLoading } = useAuthorization();
  const back = useBackNavigation(`/project-management/boq?project=${encodeURIComponent(mappingId)}`, {
    fallbackLabel: "Back to BOQ",
  });

  return (
    <main className="min-h-[calc(100dvh-4rem)] space-y-4 p-4 sm:p-6">
      <PageHeader
        title="Operational BOQ"
        icon={ClipboardCheck}
        backHref={back.href}
        backLabel={back.label}
        onBackClick={back.onClick}
      />
      {isLoading ? (
        <BoqRegisterSkeleton />
      ) : !can("View", BOQ_PERMISSION) ? (
        <PmAccessDenied what="view the Operational BOQ" />
      ) : !mappingId ? (
        <PmSelectProject what="see its Operational BOQ" />
      ) : (
        <OperationalRegister key={mappingId} mappingId={mappingId} canExport={can("Export", BOQ_PERMISSION)} />
      )}
    </main>
  );
}
