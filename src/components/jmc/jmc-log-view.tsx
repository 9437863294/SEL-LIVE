"use client";

/**
 * The JMC log: every certificate raised on the project, what it is worth, how much of it the client
 * has certified, and where it is. "Stage dates" lays the run of each one out under its row, with the
 * day every stage approved it, as the user's `sel-jmc-log` mock-up has it.
 *
 * Props only: it reads no permissions and changes nothing, so deleting a JMC, giving a stuck one to
 * somebody and entering certified quantities afterwards stay the page's business.
 */

import { useMemo, useState } from "react";
import Link from "next/link";
import { FileText, FilePlus, History, ListChecks, PencilLine, Trash2, UserCheck } from "lucide-react";
import { FilterDates } from "@/components/indent/filter-dates";
import { WorkbookExportButton } from "@/components/indent/workbook-export-button";
import {
  JmcCertificateDialog,
  JmcStageBar,
  JmcStageTrack,
  jmcHolders,
} from "@/components/jmc/jmc-certificate-details";
import { jmcLinesSheet, jmcLogSheet } from "@/components/jmc/jmc-log-sheets";
import {
  ACTIONS_COLUMN,
  CLOSE_TABLE,
  NUMBER_COLUMN,
  PrintLink,
  RowButtons,
  WIDEST_ONLY,
  WIDE_ONLY,
} from "@/components/jmc/record-table";
import { RowDetails, RowMenu, type RowMenuAction } from "@/components/mc/register-parts";
import { DprStat, DprStatStrip } from "@/components/project-management/dpr/reports-parts";
import {
  PmDataList,
  PmEmptyState,
  PmTableFoot,
  type PmListColumn,
} from "@/components/project-management/pm-shell";
import { ROW_BUTTON, useRegisterSort } from "@/components/project-management/register-tools";
import { usePaging } from "@/components/project-management/use-paging";
import { FilterBar } from "@/components/shared/filter-bar";
import { ListSortControl } from "@/components/shared/list-sort-control";
import { Pager } from "@/components/shared/pager";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { compareRows, type SortField } from "@/lib/list-sort";
import { formatJmcAmount, type JmcWorkflowStepLike } from "@/lib/project-management-jmc-dashboard";
import { formatDay, formatMoment, readDue } from "@/lib/project-management-jmc-desk";
import {
  JMC_OPEN,
  JMC_OVERDUE,
  JMC_REJECTED,
  JMC_REMOVED,
  JMC_THROUGH,
  JMC_UNCERTIFIED,
  JMC_UNOWNED,
  NO_JMC_FILTER,
  filterJmcRecords,
  isJmcAt,
  isJmcLeftUncertified,
  isJmcStuck,
  jmcFiles,
  jmcListTotals,
  jmcMoney,
  jmcScopeChoices,
  jmcStageFilter,
  type JmcRecord,
  type JmcRegisterFilter,
} from "@/lib/project-management-jmc-register";
import { plural } from "@/lib/project-management-mc-register";
import { cn } from "@/lib/utils";

export interface JmcLogViewProps {
  records: readonly JmcRecord[];
  steps: readonly JmcWorkflowStepLike[];
  people: ReadonlyArray<{ id: string; name?: string; email?: string; status?: string }>;
  /** The global project, and the name its file is saved under. */
  projectId: string;
  projectName: string;
  /** The certificate on paper; empty when there is nothing to print it with. */
  printHref: (record: JmcRecord) => string;
  /** The list to open on, as a link asked for it: one of `isJmcAt`'s. */
  initialWhere?: string;
  /** Where one is raised, for somebody who may. */
  createHref?: string;
  /** Asks before deleting one; absent for somebody who may not. */
  onDelete?: (record: JmcRecord) => void;
  /** Gives one that nobody can move on to somebody; absent for somebody who may not. */
  onAssign?: (record: JmcRecord) => void;
  /** Enters certified quantities on one that is through its stages; absent for somebody who may not. */
  onCertify?: (record: JmcRecord) => void;
  /** Who can still enter the ones a finished JMC lacks. */
  certifyNote?: string;
}

const SORT_FIELDS: SortField[] = [
  { key: "date", label: "JMC date", type: "date" },
  { key: "jmcNo", label: "JMC No.", type: "text" },
  { key: "value", label: "JMC value", type: "number" },
  { key: "certified", label: "Certified value", type: "number" },
  { key: "certifiedPct", label: "Certified %", type: "number" },
  { key: "deadline", label: "Due", type: "date" },
];

const ANY = "all";
/** Lists of what has gone wrong, offered only while there is something on them. */
const TROUBLE = new Set([JMC_REMOVED, JMC_OVERDUE, JMC_UNOWNED, JMC_UNCERTIFIED]);

const Dash = () => <span className="text-muted-foreground">—</span>;

export function JmcLogView({
  records,
  steps,
  people,
  projectId,
  projectName,
  printHref,
  initialWhere = "",
  createHref,
  onDelete,
  onAssign,
  onCertify,
  certifyNote,
}: JmcLogViewProps) {
  const places = useMemo(() => {
    const at = (value: string, label: string) => ({
      value,
      label,
      count: records.filter((record) => isJmcAt(record, value, steps, undefined, people)).length,
    });
    return [
      at(JMC_OPEN, "Still in the workflow"),
      ...steps.map((step, index) => at(jmcStageFilter(step.id), `${index + 1}. ${step.name}`)),
      at(JMC_REMOVED, "At a stage since removed"),
      at(JMC_OVERDUE, "Past the time allowed"),
      at(JMC_UNOWNED, "With nobody to act"),
      at(JMC_THROUGH, "Completed"),
      at(JMC_UNCERTIFIED, "Completed, not all certified"),
      at(JMC_REJECTED, "Rejected"),
    ];
  }, [records, steps, people]);

  const [filter, setFilter] = useState<JmcRegisterFilter>(() => ({
    ...NO_JMC_FILTER,
    // An old link can name a stage that is gone.
    where: places.some(({ value }) => value === initialWhere) ? initialWhere : "",
  }));
  const patch = (change: Partial<JmcRegisterFilter>) => setFilter((current) => ({ ...current, ...change }));
  const sort = useRegisterSort(SORT_FIELDS, { field: "date", direction: "desc" });
  const [showsStages, setShowsStages] = useState(false);
  const [openedId, setOpenedId] = useState("");

  const totals = useMemo(() => jmcListTotals(records), [records]);
  const scopes = useMemo(() => jmcScopeChoices(records.flatMap((record) => record.lines)), [records]);

  const { field: sortKey, direction } = sort.sort;
  const rows = useMemo(() => {
    const sortField = SORT_FIELDS.find((field) => field.key === sortKey) ?? SORT_FIELDS[0];
    return filterJmcRecords(records, filter, steps, undefined, people).sort((a, b) =>
      compareRows(
        a as unknown as Record<string, unknown>,
        b as unknown as Record<string, unknown>,
        sortField,
        direction,
      ),
    );
  }, [records, filter, steps, people, sortKey, direction]);
  const listed = useMemo(() => jmcListTotals(rows), [rows]);
  const paging = usePaging(rows);
  const now = new Date();

  // Read off the register as it is now, so what is open follows a refresh.
  const opened = records.find((record) => record.id === openedId);

  /** What this person can do about one that is stuck or finished; at most one of the two applies. */
  const nextStep = (record: JmcRecord) =>
    onAssign && steps.length && isJmcStuck(record, people)
      ? { key: "assign", label: "Assign", icon: UserCheck, onSelect: () => onAssign(record) }
      : onCertify && record.place.kind === "through" && record.lines.length
        ? {
            key: "certify",
            label: isJmcLeftUncertified(record) ? "Enter certified quantities" : "Correct certified quantities",
            icon: PencilLine,
            onSelect: () => onCertify(record),
          }
        : null;

  const menuOf = (record: JmcRecord): RowMenuAction[] => {
    const files = jmcFiles(record.entry);
    const next = nextStep(record);
    return [
      ...(next ? [next] : []),
      ...files.slice(0, 3).map((file) => ({
        key: file.url,
        label:
          files.length === 1 ? "Open the document" : file.name.length > 32 ? `${file.name.slice(0, 31)}…` : file.name,
        icon: FileText,
        href: file.url,
        newTab: true,
      })),
      ...(onDelete
        ? [{ key: "delete", label: "Delete", icon: Trash2, danger: true, onSelect: () => onDelete(record) }]
        : []),
    ];
  };

  const columns: PmListColumn<JmcRecord>[] = [
    {
      header: "JMC No.",
      className: NUMBER_COLUMN,
      mobile: "title",
      cell: ({ jmcNo }) => <span className="font-medium">{jmcNo || "—"}</span>,
    },
    { header: "Status", mobile: "aside", cell: ({ status }) => <StatusBadge status={status} /> },
    {
      header: "JMC date",
      className: "whitespace-nowrap",
      cell: ({ date }) => <span className="tabular-nums">{formatDay(date)}</span>,
    },
    {
      header: "Items",
      align: "right",
      className: WIDE_ONLY,
      cell: ({ lines }) => <span className="tabular-nums">{lines.length.toLocaleString("en-IN")}</span>,
    },
    {
      header: "JMC value",
      align: "right",
      className: "whitespace-nowrap",
      cell: ({ value }) => <span className="font-semibold tabular-nums">{jmcMoney(value)}</span>,
    },
    {
      header: "Certified value",
      align: "right",
      className: "whitespace-nowrap",
      cell: ({ certified }) => <span className="tabular-nums">{jmcMoney(certified)}</span>,
    },
    {
      header: "Certified %",
      align: "right",
      className: WIDE_ONLY,
      cell: ({ certifiedPct }) =>
        certifiedPct === null ? <Dash /> : <span className="tabular-nums">{certifiedPct}%</span>,
    },
    {
      header: "Stage",
      className: "w-full min-w-[7rem] max-w-0",
      cell: (record) => {
        const holders = record.place.kind === "stage" ? jmcHolders(record, people) || "nobody" : "";
        return (
          <>
            <span
              className="block truncate"
              title={holders ? `${record.stage}, with ${holders}` : record.stage}
            >
              {record.stage}
            </span>
            <JmcStageBar record={record} steps={steps} />
          </>
        );
      },
    },
    {
      header: "With",
      className: cn(WIDEST_ONLY, "max-w-[13rem]"),
      cell: (record) => {
        if (record.place.kind !== "stage") return <Dash />;
        const holders = jmcHolders(record, people);
        return holders ? (
          <span className="block truncate" title={holders}>
            {holders}
          </span>
        ) : (
          <span className="font-medium text-rose-700">Nobody</span>
        );
      },
    },
    {
      header: "Due",
      className: "whitespace-nowrap",
      cell: ({ place, deadline }) => {
        if (place.kind !== "stage") return <Dash />;
        const due = readDue(deadline, now);
        return (
          <span
            className={due.state === "overdue" ? "font-medium text-rose-700" : undefined}
            title={due.date ? `${due.text}: ${formatMoment(due.date)}` : undefined}
          >
            {due.short}
          </span>
        );
      },
    },
    {
      header: "Actions",
      align: "right",
      className: ACTIONS_COLUMN,
      mobile: "footer",
      cell: (record) => {
        const href = printHref(record);
        return (
          <RowButtons>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className={ROW_BUTTON}
              onClick={() => setOpenedId(record.id)}
            >
              Details
            </Button>
            {href ? <PrintLink href={href} label={`Print JMC ${record.jmcNo}`} /> : null}
            <RowMenu label={`More for JMC ${record.jmcNo}`} actions={menuOf(record)} />
          </RowButtons>
        );
      },
    },
  ];

  const openedNext = opened ? nextStep(opened) : null;

  return (
    <>
      <DprStatStrip label="JMC log figures" columns={4}>
        <DprStat
          label="JMCs"
          value={totals.count.toLocaleString("en-IN")}
          detail={`${totals.through.toLocaleString("en-IN")} completed, ${totals.rejected.toLocaleString("en-IN")} rejected`}
          accent="#7c3aed"
        />
        <DprStat
          label="JMC value"
          value={formatJmcAmount(totals.value)}
          detail={totals.rejected ? "Rejected JMCs left out" : "What the site measured"}
          accent="#0284c7"
        />
        <DprStat
          label="Certified value"
          value={formatJmcAmount(totals.certified)}
          detail={totals.certifiedPct === null ? "Nothing measured yet" : `${totals.certifiedPct}% of the JMC value`}
          accent="#059669"
        />
        <DprStat
          label="Still in the workflow"
          value={totals.open.toLocaleString("en-IN")}
          detail={totals.open ? `${formatJmcAmount(totals.openValue)} of JMC value` : "Nothing is waiting"}
          accent="#d97706"
        />
      </DprStatStrip>

      <FilterBar
        search={{
          value: filter.search,
          onChange: (search) => patch({ search }),
          placeholder: "JMC No., item…",
          label: "Search the JMC log",
        }}
        activeCount={[filter.where, filter.scope, filter.from || filter.to].filter(Boolean).length}
        onClear={() => setFilter(NO_JMC_FILTER)}
        summary={`${rows.length.toLocaleString("en-IN")} of ${plural(records.length, "JMC")}`}
        actions={
          <>
            {steps.length ? (
              <Button
                type="button"
                variant={showsStages ? "secondary" : "outline"}
                size="sm"
                aria-pressed={showsStages}
                disabled={!rows.length}
                onClick={() => setShowsStages((shown) => !shown)}
              >
                <ListChecks className="mr-2 h-4 w-4" aria-hidden="true" />
                Stage dates
              </Button>
            ) : null}
            <WorkbookExportButton
              filename={`JMC log ${projectName}`}
              disabled={!rows.length}
              build={() => [jmcLogSheet(rows, steps, people), jmcLinesSheet(rows)]}
            />
          </>
        }
      >
        <Select
          value={filter.where || ANY}
          onValueChange={(value) => patch({ where: value === ANY ? "" : value })}
        >
          <SelectTrigger aria-label="Where it is" className="text-left sm:max-w-[16rem]">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ANY}>Every stage</SelectItem>
            {places
              .filter(({ value, count }) => !TROUBLE.has(value) || count || filter.where === value)
              .map(({ value, label, count }) => (
                <SelectItem key={value} value={value}>
                  {label} ({count.toLocaleString("en-IN")})
                </SelectItem>
              ))}
          </SelectContent>
        </Select>
        {scopes.length > 1 || filter.scope ? (
          <Select
            value={filter.scope || ANY}
            onValueChange={(value) => patch({ scope: value === ANY ? "" : value })}
          >
            <SelectTrigger aria-label="Scope" className="text-left sm:max-w-[14rem]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ANY}>Every scope</SelectItem>
              {scopes.map(({ value, label }) => (
                <SelectItem key={value} value={value}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : null}
        <FilterDates
          what="JMC date"
          from={filter.from}
          to={filter.to}
          onFrom={(from) => patch({ from })}
          onTo={(to) => patch({ to })}
        />
        <ListSortControl control={sort} />
      </FilterBar>

      <PmDataList
        dense
        rows={paging.rows}
        columns={columns}
        tableClassName={CLOSE_TABLE}
        rowClassName={({ place }) => (place.kind === "rejected" ? "text-muted-foreground" : undefined)}
        expandedIds={showsStages ? new Set(paging.rows.map((record) => record.id)) : undefined}
        renderExpanded={
          showsStages
            ? (record) => (
                <RowDetails>
                  <JmcStageTrack record={record} steps={steps} />
                </RowDetails>
              )
            : undefined
        }
        empty={
          records.length ? (
            <PmEmptyState
              icon={History}
              title="No JMC matches"
              description="Change the search or the filters to see more JMCs."
            />
          ) : (
            <PmEmptyState
              icon={History}
              title="No JMC has been raised yet"
              description="Every JMC raised on this project is listed here."
              action={
                createHref ? (
                  <Button asChild variant="outline" size="sm">
                    <Link href={createHref}>
                      <FilePlus className="mr-1.5 h-4 w-4" aria-hidden="true" />
                      Create JMC
                    </Link>
                  </Button>
                ) : undefined
              }
            />
          )
        }
        foot={
          <PmTableFoot
            left={`${plural(listed.count, "JMC")}${listed.rejected ? `, ${listed.rejected.toLocaleString("en-IN")} rejected and left out of the value` : ""}`}
            right={`JMC value ${jmcMoney(listed.value)}, certified ${jmcMoney(listed.certified)}`}
          />
        }
      />
      <Pager {...paging.pager} />

      {opened ? (
        <JmcCertificateDialog
          record={opened}
          steps={steps}
          people={people}
          projectId={projectId}
          printHref={printHref(opened)}
          certifyNote={certifyNote}
          action={
            openedNext
              ? {
                  label: openedNext.label,
                  onSelect: () => {
                    setOpenedId("");
                    openedNext.onSelect();
                  },
                }
              : undefined
          }
          onClose={() => setOpenedId("")}
        />
      ) : null}
    </>
  );
}
