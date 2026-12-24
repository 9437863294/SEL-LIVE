"use client";

import Link from "next/link";
import { FileSpreadsheet, type LucideIcon } from "lucide-react";
import { PmEmptyState } from "@/components/project-management/pm-shell";
import { Button } from "@/components/ui/button";
import { useAuthorization } from "@/hooks/useAuthorization";

/**
 * A project without BOQ lines: how they get there. Whoever may import the BOQ or add its lines has
 * the buttons for it; anybody else is told whom to ask.
 */
export function BoqEmpty({
  mappingId,
  icon = FileSpreadsheet,
  title = "This project has no BOQ yet",
  then = "Its lines will show here.",
}: {
  mappingId: string;
  icon?: LucideIcon;
  title?: string;
  /** What this page shows once there are lines. */
  then?: string;
}) {
  const { can } = useAuthorization();
  const canImport = can("Import", "Project Management.BOQ");
  const canAdd = can("Add Manual", "Project Management.BOQ");
  const project = encodeURIComponent(mappingId);
  const how =
    canImport && canAdd
      ? "Import the BOQ from Excel, or add its lines by hand."
      : canImport
        ? "Import the BOQ from Excel."
        : canAdd
          ? "Add its lines by hand."
          : "Ask somebody who may import the BOQ, or add its lines, to start it.";
  return (
    <section className="rounded-2xl border border-border/60 bg-card shadow-sm">
      <PmEmptyState
        icon={icon}
        title={title}
        description={`${how} ${then}`}
        action={
          canImport || canAdd ? (
            <div className="flex flex-wrap justify-center gap-2">
              {canImport ? (
                <Button asChild>
                  <Link href={`/project-management/boq/import?project=${project}`}>Import the BOQ</Link>
                </Button>
              ) : null}
              {canAdd ? (
                <Button asChild variant={canImport ? "outline" : "default"}>
                  <Link href={`/project-management/boq/add?project=${project}`}>Add lines by hand</Link>
                </Button>
              ) : null}
            </div>
          ) : null
        }
      />
    </section>
  );
}
