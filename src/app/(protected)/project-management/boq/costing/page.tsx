"use client";

/**
 * BOQ costing: the project's BOQ with its rates and budget, and what every register has recorded
 * against each line. The register itself is shared with the Operational BOQ; this page adds editing
 * and deleting lines.
 */

import { useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Calculator, ListPlus, Upload } from "lucide-react";
import { BoqDeleteLines } from "@/components/project-management/boq/boq-delete-lines";
import { BoqLineEditDialog } from "@/components/project-management/boq/boq-line-edit-dialog";
import { BoqRegister, BoqRegisterSkeleton } from "@/components/project-management/boq/boq-register";
import { useBoqRegister } from "@/components/project-management/boq/use-boq-register";
import { PmAccessDenied, PmSelectProject } from "@/components/project-management/pm-page-states";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { useAuthorization } from "@/hooks/useAuthorization";
import { useBackNavigation } from "@/hooks/use-back-navigation";
import { boqLinesInUse, type BoqRegisterRow } from "@/lib/project-management-boq-register";

const BOQ_PERMISSION = "Project Management.BOQ";

/** The pages that open this one on their own Scope 2, and that Back leads to when they did. */
const SCOPE_PAGES: Readonly<Record<string, string>> = { supply: "Supply", civil: "Civil", erection: "Erection" };

function CostingRegister({ mappingId, scope2 }: { mappingId: string; scope2: string }) {
  const { can } = useAuthorization();
  const canEdit = can("Edit", BOQ_PERMISSION);
  const canDelete = can("Delete", BOQ_PERMISSION);
  const register = useBoqRegister({ mappingId, view: "costing", enabled: true, withReferences: canDelete });
  const [editing, setEditing] = useState<BoqRegisterRow | null>(null);
  const { sources } = register;
  const inUse = useMemo(() => boqLinesInUse(sources), [sources]);

  return (
    <>
      <BoqRegister
        register={register}
        mappingId={mappingId}
        view="costing"
        scope2={scope2}
        canExport={can("Export", BOQ_PERMISSION)}
        onEdit={canEdit ? setEditing : undefined}
        selectionActions={
          canDelete
            ? (selected, notShown) => (
                <BoqDeleteLines
                  selected={selected}
                  notShown={notShown}
                  inUse={inUse}
                  onDelete={register.deleteLines}
                />
              )
            : undefined
        }
      />
      <BoqLineEditDialog
        row={editing}
        rows={register.rows}
        labels={register.labels}
        onSave={register.saveLine}
        onClose={() => setEditing(null)}
      />
    </>
  );
}

export default function BoqCostingPage() {
  const searchParams = useSearchParams();
  const { can, isLoading: isAuthLoading } = useAuthorization();
  const mappingId = searchParams?.get("project") ?? "";
  const project = encodeURIComponent(mappingId);
  const scope2 = searchParams?.get("scope2")?.trim() || "all";
  const scope = scope2.toLowerCase();
  const back = useBackNavigation(
    SCOPE_PAGES[scope]
      ? `/project-management/${scope}?project=${project}`
      : `/project-management/boq?project=${project}`,
    { fallbackLabel: `Back to ${SCOPE_PAGES[scope] ?? "BOQ"}` },
  );

  const canView = can("View", BOQ_PERMISSION);
  const canAdd = can("Add Manual", BOQ_PERMISSION);
  const canImport = can("Import", BOQ_PERMISSION);

  return (
    <main className="min-h-[calc(100dvh-4rem)] space-y-4 p-4 sm:p-6">
      <PageHeader
        title="BOQ costing"
        icon={Calculator}
        backHref={back.href}
        backLabel={back.label}
        onBackClick={back.onClick}
        actions={
          canView && mappingId ? (
            <>
              {canImport ? (
                <Button asChild variant="outline">
                  <Link href={`/project-management/boq/import?project=${project}`}>
                    <Upload className="mr-2 h-4 w-4" aria-hidden="true" />
                    Import
                  </Link>
                </Button>
              ) : null}
              {canAdd ? (
                <Button asChild>
                  <Link href={`/project-management/boq/add?project=${project}`}>
                    <ListPlus className="mr-2 h-4 w-4" aria-hidden="true" />
                    Add items
                  </Link>
                </Button>
              ) : null}
            </>
          ) : undefined
        }
      />

      {isAuthLoading ? (
        <BoqRegisterSkeleton />
      ) : !canView ? (
        <PmAccessDenied what="view BOQ costing" />
      ) : !mappingId ? (
        <PmSelectProject what="see its BOQ" />
      ) : (
        // A new project, or a link to another scope, starts with its own filters and nothing ticked.
        <CostingRegister key={`${mappingId}|${scope}`} mappingId={mappingId} scope2={scope2} />
      )}
    </main>
  );
}
