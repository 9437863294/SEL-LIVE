"use client";

/**
 * Settings › Manage Projects: how many projects stand at each status, and the projects themselves —
 * the Project Management project, the global project it is mapped to, the site, who runs it, its
 * dates and its status — each with edit and delete.
 *
 * Presentational only: the page loads the data, holds the permissions and runs every write
 * (`onSave`, `onDelete`), so this renders the same with made-up data in a browser probe.
 */

import { useMemo, useState, type ReactNode } from "react";
import { Link2, Plus } from "lucide-react";
import type { MappingForm, ProjectMapping } from "@/lib/project-management-project-form";
import { buildProjectRows, type ProjectRow } from "@/lib/project-management-projects-register";
import type { PMFieldSetting } from "@/components/project-management/use-field-control";
import { Pager } from "@/components/shared/pager";
import { PmStateCard } from "@/components/project-management/pm-page-states";
import { PmDataList, type PmListColumn } from "@/components/project-management/pm-shell";
import {
  NAME_COLUMN,
  NAME_TEXT,
  PLACE_WIDTH,
  ProjectFilterBar,
  ProjectStatusStrip,
  ProjectsNoMatch,
  projectColumns,
  projectGlobalText,
  useProjectList,
} from "@/components/project-management/project-list-tools";
import {
  ProjectWizardDialog,
  type MappingClient,
  type MappingGlobalProject,
  type MappingStaffMember,
  type ProjectSaveResult,
} from "@/components/project-management/project-wizard-dialog";
import { DeleteRecordDialog, PINNED_COLUMN, RowActions } from "@/components/project-management/register-tools";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** Which project's form is open: one that exists, a new one, or none. */
export type ProjectWizardTarget = { editing: ProjectMapping | null } | null;

/** The project's own name and the global one share the room the other columns leave. */
const HALF_COLUMN = cn(NAME_COLUMN, "w-1/2");

const columnsFor = ({
  today,
  canEdit,
  canDelete,
  onEdit,
  onDelete,
}: {
  today: string;
  canEdit: boolean;
  canDelete: boolean;
  onEdit: (id: string) => void;
  onDelete: (id: string) => void;
}): PmListColumn<ProjectRow>[] => {
  const { code, status, manager, type, scope, start, end } = projectColumns(today);
  return [
    {
      header: "Project",
      mobile: "title",
      className: HALF_COLUMN,
      cell: (row) => (
        <span
          className={cn("font-semibold", NAME_TEXT)}
          title={[row.name, row.description].filter(Boolean).join(" — ")}
        >
          {row.name}
        </span>
      ),
    },
    code,
    status,
    {
      header: "Global project",
      className: HALF_COLUMN,
      cell: (row) =>
        row.global === "missing" ? (
          <span
            className={cn("text-amber-800", NAME_TEXT)}
            title={`${row.globalName || "The global project"} is not in the company's project list any more`}
          >
            {row.globalName ? `${row.globalName} (removed)` : "Removed"}
          </span>
        ) : row.globalName ? (
          <span className={NAME_TEXT} title={row.globalName}>
            {row.globalName}
          </span>
        ) : (
          projectGlobalText(row, "")
        ),
    },
    { header: "Site", cell: (row) => projectGlobalText(row, row.site, PLACE_WIDTH) },
    manager,
    type,
    scope,
    start,
    end,
    ...(canEdit || canDelete
      ? [
          {
            header: "Actions",
            align: "right" as const,
            mobile: "footer" as const,
            className: PINNED_COLUMN,
            cell: (row: ProjectRow) => (
              <RowActions
                name={row.name}
                onEdit={canEdit ? () => onEdit(row.id) : undefined}
                onDelete={canDelete ? () => onDelete(row.id) : undefined}
              />
            ),
          },
        ]
      : []),
  ];
};

export interface ProjectMappingsViewProps {
  mappings: readonly ProjectMapping[];
  /** Null when they could not be read. */
  globalProjects: readonly MappingGlobalProject[] | null;
  /** Null when they could not be read. */
  clients: readonly MappingClient[] | null;
  /** Null when they could not be read. */
  staff: readonly MappingStaffMember[] | null;
  /** What could not be read, with a way to try again, for the form to show too. */
  loadError?: ReactNode;
  /** Field Control: label, visible and required per configurable field of the form. */
  field: (key: string) => PMFieldSetting;
  canAdd: boolean;
  canEdit: boolean;
  canDelete: boolean;
  /** The form that is open; the page opens it for "New project", which sits in the page header. */
  wizard: ProjectWizardTarget;
  onWizardChange: (target: ProjectWizardTarget) => void;
  /** Runs every rule and writes. */
  onSave: (form: MappingForm, editing: ProjectMapping | null) => Promise<ProjectSaveResult>;
  /** Checks the project has nothing under it, then deletes it. Resolves to why not, or null. */
  onDelete: (mapping: ProjectMapping) => Promise<string | null>;
}

export function ProjectMappingsView({
  mappings,
  globalProjects,
  clients,
  staff,
  loadError,
  field,
  canAdd,
  canEdit,
  canDelete,
  wizard,
  onWizardChange,
  onSave,
  onDelete,
}: ProjectMappingsViewProps) {
  const rows = useMemo(
    () =>
      buildProjectRows(mappings, globalProjects ? new Map(globalProjects.map((project) => [project.id, project])) : null),
    [mappings, globalProjects],
  );
  const list = useProjectList(rows);
  const { shown, paging, today } = list;
  const [doomed, setDoomed] = useState<ProjectMapping | null>(null);

  const find = (id: string) => mappings.find((mapping) => mapping.id === id) ?? null;
  const columns = columnsFor({
    today,
    canEdit,
    canDelete,
    onEdit: (id) => {
      const editing = find(id);
      if (editing) onWizardChange({ editing });
    },
    onDelete: (id) => setDoomed(find(id)),
  });

  return (
    <>
      {rows.length === 0 ? (
        <PmStateCard
          icon={Link2}
          title="No projects yet"
          text="A Project Management project is created here and mapped to one of the company's projects, which it takes its client, value and location from."
          action={
            canAdd ? (
              <Button type="button" onClick={() => onWizardChange({ editing: null })}>
                <Plus className="mr-2 h-4 w-4" aria-hidden="true" />
                New project
              </Button>
            ) : undefined
          }
        />
      ) : (
        <>
          <ProjectStatusStrip list={list} />
          <ProjectFilterBar
            list={list}
            exportName="Manage projects"
            info="The name given here is used inside Project Management. The client, the contract value and the location stay with the global project it is mapped to."
          />
          <PmDataList
            rows={paging.rows}
            columns={columns}
            dense
            maxHeightClassName="sm:max-h-[65vh]"
            empty={<ProjectsNoMatch onClear={list.clear} />}
          />
          {shown.length > 25 ? <Pager {...paging.pager} /> : null}
        </>
      )}

      <ProjectWizardDialog
        open={wizard !== null}
        editing={wizard?.editing ?? null}
        mappings={mappings}
        globalProjects={globalProjects}
        clients={clients}
        staff={staff}
        loadError={loadError}
        field={field}
        onClose={() => onWizardChange(null)}
        onSave={onSave}
      />

      <DeleteRecordDialog
        record={doomed}
        title="Delete this project from Project Management?"
        describe={(mapping) => (
          <>
            “{mapping.projectName || "Unnamed project"}” will be removed from every Project Management screen. The global
            project it is mapped to is not deleted.
          </>
        )}
        confirmLabel="Delete project"
        onClose={() => setDoomed(null)}
        onDelete={onDelete}
      />
    </>
  );
}
