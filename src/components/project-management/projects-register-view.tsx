"use client";

/**
 * The Projects register: how many projects stand at each status, and the list itself with its
 * search, filters, sorting, paging and Excel export. The status figures filter the list.
 *
 * Presentational only: the page reads the projects, works out the permissions and hands the rows
 * down, so this renders the same with made-up rows in a browser probe.
 *
 * It shows no progress per project. Progress is derived from every operational register of a
 * project, so working it out for each row would multiply the reads by the number of projects; it is
 * on each project's own dashboard.
 */

import { useMemo } from "react";
import Link from "next/link";
import { ArrowRight, FolderKanban } from "lucide-react";
import { CellLink } from "@/components/shared/data-list";
import { Pager } from "@/components/shared/pager";
import { PmStateCard } from "@/components/project-management/pm-page-states";
import { PmDataList, PmTableFoot, type PmListColumn } from "@/components/project-management/pm-shell";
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
import { PINNED_COLUMN, ROW_BUTTON } from "@/components/project-management/register-tools";
import { Button } from "@/components/ui/button";
import { contractTotal, type ProjectRow } from "@/lib/project-management-projects-register";
import { cn } from "@/lib/utils";

const projectHref = (row: ProjectRow) => `/project-management?project=${encodeURIComponent(row.id)}`;

/** "14,90,00,000", with the paise only when there are any. */
const rupees = (value: number) =>
  value.toLocaleString("en-IN", { minimumFractionDigits: Number.isInteger(value) ? 0 : 2, maximumFractionDigits: 2 });

const columnsFor = (today: string): PmListColumn<ProjectRow>[] => {
  const { code, status, manager, type, scope, start, end } = projectColumns(today);
  return [
    {
      header: "Project",
      mobile: "title",
      className: NAME_COLUMN,
      cell: (row) => {
        const name = (
          <span className={cn("font-semibold", NAME_TEXT)} title={row.name}>
            {row.name}
          </span>
        );
        return row.opens ? (
          <CellLink href={projectHref(row)} className="block text-foreground hover:underline">
            {name}
          </CellLink>
        ) : (
          name
        );
      },
    },
    code,
    status,
    {
      header: "Client",
      cell: (row) => projectGlobalText(row, row.client, "sm:max-w-[9rem] min-[1900px]:max-w-[13rem]"),
    },
    { header: "Location", cell: (row) => projectGlobalText(row, row.location, PLACE_WIDTH) },
    manager,
    type,
    scope,
    {
      header: "Contract value (₹)",
      align: "right",
      cell: (row) =>
        row.contractValue === null ? (
          projectGlobalText(row, "")
        ) : (
          <span className="whitespace-nowrap tabular-nums">{rupees(row.contractValue)}</span>
        ),
    },
    start,
    end,
    {
      header: "Open",
      align: "right",
      // The whole card is the link on a phone.
      mobile: "omit",
      className: PINNED_COLUMN,
      cell: (row) =>
        row.opens ? (
          <Button variant="outline" size="sm" className={ROW_BUTTON} asChild>
            <Link href={projectHref(row)} aria-label={`Open ${row.name}`}>
              Open
              <ArrowRight className="ml-1.5 h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </Button>
        ) : (
          // As tall as the button, so a row is no lower for not having one.
          <span className="block sm:h-7" aria-hidden="true" />
        ),
    },
  ];
};

export interface ProjectsRegisterViewProps {
  rows: readonly ProjectRow[];
  /** May open Manage projects, so an empty register can say where projects come from. */
  canManage: boolean;
}

export function ProjectsRegisterView({ rows, canManage }: ProjectsRegisterViewProps) {
  const list = useProjectList(rows);
  const { shown, paging, today } = list;
  const contract = useMemo(() => contractTotal(shown), [shown]);
  const columns = useMemo(() => columnsFor(today), [today]);

  if (rows.length === 0) {
    return (
      <PmStateCard
        icon={FolderKanban}
        title="No projects yet"
        text={
          canManage
            ? "Projects are created in Manage projects, each one mapped to a project of the company."
            : "There is no project here that you have access to."
        }
        action={
          canManage ? (
            <Button asChild>
              <Link href="/project-management/settings/projects">Manage projects</Link>
            </Button>
          ) : undefined
        }
      />
    );
  }

  const isUnread = rows.some((row) => row.global === "unread");
  const listed = shown.length.toLocaleString("en-IN");

  return (
    <>
      <ProjectStatusStrip list={list} />
      <ProjectFilterBar
        list={list}
        exportName="Projects"
        info="Only an Active project can be opened. How far a project has got is on its own dashboard."
      />
      <PmDataList
        rows={paging.rows}
        columns={columns}
        cardHref={(row) => (row.opens ? projectHref(row) : "")}
        dense
        maxHeightClassName="sm:max-h-[65vh]"
        empty={<ProjectsNoMatch onClear={list.clear} />}
        foot={
          <PmTableFoot
            left={
              isUnread
                ? "The contract values were not loaded"
                : `Contract value of ${shown.length === 1 ? "this project" : `these ${listed} projects`}${
                    contract.without ? `, ${contract.without.toLocaleString("en-IN")} without one` : ""
                  }`
            }
            right={isUnread ? undefined : <b className="tabular-nums text-foreground">₹{rupees(contract.total)}</b>}
          />
        }
      />
      {shown.length > 25 ? <Pager {...paging.pager} /> : null}
    </>
  );
}
