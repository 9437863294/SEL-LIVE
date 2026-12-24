"use client";

/**
 * Project Management › Settings › Access — who has which Project Management rights, and on which
 * projects. Opening a person edits them on their own page (`./person`).
 *
 * Reads go through `/api/project-management/access`, which checks Access › View app-wide; see
 * `src/lib/project-management-access-server.ts`.
 */

import { useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { KeyRound, Plus, SearchX } from "lucide-react";
import {
  PM_ACCESS_BASE_PATH,
  pmAccessPersonHref,
  usePmAccess,
} from "@/components/project-management/access/use-pm-access";
import { PmExportButton } from "@/components/project-management/pm-export-button";
import { PmAccessDenied, PmLoadError } from "@/components/project-management/pm-page-states";
import { PmDataList, PmEmptyState, type PmListColumn } from "@/components/project-management/pm-shell";
import { CELL_DASH, RegisterFilter, cellText, useRegisterSort } from "@/components/project-management/register-tools";
import { usePaging } from "@/components/project-management/use-paging";
import { CellLink } from "@/components/shared/data-list";
import { FilterBar } from "@/components/shared/filter-bar";
import { InfoTip } from "@/components/shared/info-tip";
import { ListSortControl } from "@/components/shared/list-sort-control";
import { PageHeader } from "@/components/shared/page-header";
import { Pager } from "@/components/shared/pager";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuthorization } from "@/hooks/useAuthorization";
import { useBackNavigation } from "@/hooks/use-back-navigation";
import { PM_ACCESS_RESOURCE, pmAccessCatalogue } from "@/lib/project-management-access";
import { ANY, localToday } from "@/lib/project-management-projects-register";
import {
  ACCESS_SORT_FIELDS,
  DEFAULT_ACCESS_SORT,
  NO_ACCESS_FILTERS,
  accessExport,
  activeAccessFilters,
  buildAccessRows,
  filterAccessRows,
  sortAccessRows,
  type AccessFilters,
  type AccessRow,
  type AccessView,
} from "@/lib/project-management-settings-access";

const show = (value: number) => value.toLocaleString("en-IN");
const figure = (value: number) => (value ? <span className="tabular-nums">{show(value)}</span> : CELL_DASH);

const COLUMNS: PmListColumn<AccessRow>[] = [
  {
    header: "Name",
    mobile: "title",
    cell: (row) => (
      <CellLink
        href={pmAccessPersonHref(row.id)}
        className="block max-w-[13rem] truncate font-semibold underline-offset-2 hover:underline"
      >
        <span title={row.name}>{row.name}</span>
      </CellLink>
    ),
  },
  { header: "Code", cell: (row) => cellText(row.code) },
  { header: "Designation", cell: (row) => cellText(row.designation, "max-w-[11rem]") },
  { header: "Department", cell: (row) => cellText(row.department, "max-w-[9rem]") },
  {
    header: "Status",
    mobile: "aside",
    cell: (row) => <StatusBadge status={row.status} tone={row.status === "Active" ? "success" : "neutral"} />,
  },
  { header: "Given here", className: "text-right", cell: (row) => figure(row.given) },
  { header: "They apply on", cell: (row) => cellText(row.where, "max-w-[14rem]") },
  { header: "From roles", className: "text-right", cell: (row) => figure(row.inherited) },
  { header: "Email", cell: (row) => cellText(row.email, "max-w-[12rem]") },
];

export default function PmAccessRegisterPage() {
  const { can, isLoading: isAuthLoading } = useAuthorization();
  const back = useBackNavigation("/project-management/settings", { fallbackLabel: "Back to Settings" });
  const canView = !isAuthLoading && (can("View", PM_ACCESS_RESOURCE) || can("Manage", PM_ACCESS_RESOURCE));
  const { register, projects, projectNames, failure, isFetching, retry } = usePmAccess(canView);

  const [filters, setFilters] = useState<AccessFilters>(NO_ACCESS_FILTERS);
  const sorting = useRegisterSort(ACCESS_SORT_FIELDS, DEFAULT_ACCESS_SORT);
  const { sort } = sorting;
  const rows = useMemo(() => buildAccessRows(register?.people ?? [], projectNames), [register, projectNames]);
  const shown = useMemo(() => sortAccessRows(filterAccessRows(rows, filters), sort), [rows, filters, sort]);
  const paging = usePaging(shown);

  const page = (body: ReactNode) => (
    <main className="min-h-[calc(100dvh-4rem)] space-y-4 p-4 sm:p-6">
      <PageHeader
        title="Access"
        icon={KeyRound}
        breadcrumbs={[
          { label: "Project Management", href: "/project-management" },
          { label: "Settings", href: "/project-management/settings" },
        ]}
        backHref={back.href}
        backLabel={back.label}
        onBackClick={back.onClick}
        actions={
          register?.canManage ? (
            <Button asChild>
              <Link href={`${PM_ACCESS_BASE_PATH}/person`}>
                <Plus className="mr-2 h-4 w-4" aria-hidden="true" />
                Give access
              </Link>
            </Button>
          ) : null
        }
      />
      {body}
    </main>
  );

  if (!isAuthLoading && !canView) return page(<PmAccessDenied what="see who has Project Management access" />);
  if (!register) {
    return page(
      failure ? (
        <PmLoadError message={failure} retrying={isFetching} onRetry={retry} />
      ) : (
        <div role="status" aria-label="Loading access" className="space-y-4">
          <Skeleton className="h-10 rounded-xl" />
          <Skeleton className="h-96 rounded-2xl" />
        </div>
      ),
    );
  }

  const clear = () => setFilters(NO_ACCESS_FILTERS);
  const statuses = [...new Set(rows.map((row) => row.status))].sort((a, b) => a.localeCompare(b));

  return page(
    <>
      <FilterBar
        search={{
          value: filters.search,
          onChange: (search) => setFilters((current) => ({ ...current, search })),
          placeholder: "Find a person",
          label: "Find a person by code, name, designation, department or email",
        }}
        activeCount={activeAccessFilters(filters)}
        onClear={clear}
        summary={
          <span className="flex items-center gap-2">
            {shown.length === rows.length ? `${show(rows.length)} people` : `${show(shown.length)} of ${show(rows.length)} people`}
            <InfoTip label="About the rights in this list" className="-m-2 h-9 w-9">
              Rights given here are set on this page. Rights from roles come from a role, a department, a project rule
              or temporary access, and are changed in Access Management.
            </InfoTip>
          </span>
        }
        actions={
          <PmExportButton
            filename={`Project Management access ${localToday()}`}
            sheetName="Access"
            disabled={shown.length === 0}
            build={() =>
              accessExport(shown, {
                catalogue: pmAccessCatalogue(),
                names: projectNames,
                projectId: filters.projectId,
              })
            }
          />
        }
      >
        <Select
          value={filters.projectId}
          onValueChange={(projectId) =>
            // Everybody is listed whatever the project, so choosing one means those who can get in.
            setFilters((current) => ({
              ...current,
              projectId,
              access: projectId !== ANY && current.access === "everyone" ? "with" : current.access,
            }))
          }
        >
          <SelectTrigger aria-label="Project" className="text-left sm:max-w-[16rem]">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ANY}>Any project</SelectItem>
            {projects.map((project) => (
              <SelectItem key={project.id} value={project.id}>
                {project.name}
                {project.active ? "" : " (not active)"}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select
          value={filters.access}
          onValueChange={(value) => {
            const access = value as AccessView;
            setFilters((current) => ({
              ...current,
              access,
              projectId: access === "everyone" ? ANY : current.projectId,
            }));
          }}
        >
          <SelectTrigger aria-label="Access" className="text-left">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="with">With access</SelectItem>
            <SelectItem value="without">Without access</SelectItem>
            <SelectItem value="everyone">Everyone</SelectItem>
          </SelectContent>
        </Select>
        <RegisterFilter
          label="Status"
          all="All statuses"
          blank="No status"
          value={filters.status}
          onChange={(status) => setFilters((current) => ({ ...current, status }))}
          choices={{ values: statuses, hasBlank: false }}
        />
        <ListSortControl control={sorting} />
      </FilterBar>

      <PmDataList
        rows={paging.rows}
        columns={COLUMNS}
        cardHref={(row) => pmAccessPersonHref(row.id)}
        dense
        maxHeightClassName="sm:max-h-[65vh]"
        empty={
          filters.search || activeAccessFilters(filters) ? (
            <PmEmptyState
              icon={SearchX}
              title="Nobody matches"
              description="Change the search or the filters to see more people."
              action={
                <Button type="button" variant="outline" onClick={clear}>
                  Clear filters
                </Button>
              }
            />
          ) : (
            <PmEmptyState icon={KeyRound} title="Nobody has Project Management access yet" />
          )
        }
      />
      {shown.length > 25 ? <Pager {...paging.pager} /> : null}
    </>,
  );
}
