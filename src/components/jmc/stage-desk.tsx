"use client";

/**
 * A workflow stage — the desk a record waits on. JMC, MVAC and Survey show theirs with it, so in all
 * three a person finds the same things in the same place: where the stage sits in the run, what it
 * asks and how long it allows, what is waiting for them and by when, what is with somebody else, and
 * what they have already done here.
 *
 * The module supplies its columns, its figure and its words, and opens its own review. Nothing here
 * knows what a record is, or moves one on.
 */

import { useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { Check, ChevronRight, FilePlus, FileText, GitMerge, History } from "lucide-react";
import { ACTIONS_COLUMN, CLOSE_TABLE, RowButtons, RowIconButton } from "@/components/jmc/record-table";
import { DprStat, DprStatStrip } from "@/components/project-management/dpr/reports-parts";
import { PmDataList, PmEmptyState, type PmListColumn } from "@/components/project-management/pm-shell";
import { ROW_BUTTON } from "@/components/project-management/register-tools";
import { usePaging } from "@/components/project-management/use-paging";
import { FilterBar } from "@/components/shared/filter-bar";
import { PageHeader, type HeaderCrumb } from "@/components/shared/page-header";
import { Pager } from "@/components/shared/pager";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  compareByDue,
  formatDay,
  formatMoment,
  waitingNames,
  type DueReading,
} from "@/lib/project-management-jmc-desk";
import { cn } from "@/lib/utils";
import { hasNobodyToAct } from "@/lib/workflow-assign";

export interface StageDeskRow {
  id: string;
  /** The people it waits for, by user id. Empty when the stage has nobody. */
  assignees: readonly unknown[];
  due: DueReading;
  /** When the record was made. */
  raised: Date | null;
  /** What the person at the desk last did to it here; read on the "Done by you" list only. */
  own?: { action: string; at: Date | null } | null;
}

export interface StageDeskProps<Row extends StageDeskRow> {
  back: { href: string; label: string };
  /** The path above the stage's name. */
  crumbs: HeaderCrumb[];
  stage: { name: string; description?: string; tat?: number };
  /** This stage's place in the configured run, 0-based. */
  stageIndex: number;
  /** The configured stages, in order. */
  steps: readonly string[];
  /** What comes before the first stage: "Create JMC". */
  raiseLabel: string;
  /** What a record is called, for one and for several: "survey", "surveys". */
  nouns: { one: string; many: string };
  /** The module's whole list, whoever has each record. */
  log: { href: string; label: string };
  /** Offered while nothing is waiting, to somebody who may raise one. */
  create?: { href: string; label: string };
  userId: string;
  people: ReadonlyArray<{ id: string; name?: string; email?: string; status?: string }>;
  /** Everything waiting at this stage, whoever it is with. */
  waiting: readonly Row[];
  /** What the person has acted on here and no longer has. */
  done: readonly Row[];
  /** The record's own columns; the desk adds who it is with, when it is due, and the buttons. */
  columns: readonly PmListColumn<Row>[];
  searchText: (row: Row) => string;
  searchPlaceholder: string;
  /** What the records with this person come to, in the module's own terms. */
  figure: (mine: readonly Row[]) => { label: string; value: string; detail?: string };
  /** Opens the review of a record with this person; absent when the stage offers no action. */
  onReview?: (row: Row) => void;
  onDetails: (row: Row) => void;
  /** Gives a record that nobody here can act on to somebody; only for a person who may. */
  onAssign?: (row: Row) => void;
  /** Another button for each row, after its main one: Print. */
  rowExtra?: (row: Row) => ReactNode;
  /** Anything that has to be said before the list: a refresh that failed. */
  notice?: ReactNode;
}

type DeskTab = "mine" | "others" | "done";

const plural = (count: number, nouns: { one: string; many: string }) =>
  `${count.toLocaleString("en-IN")} ${count === 1 ? nouns.one : nouns.many}`;

/** The run a record travels, with this stage marked; `at` is -1 while it is being raised. */
export function StageRun({
  raiseLabel,
  steps,
  at,
}: {
  raiseLabel: string;
  steps: readonly string[];
  at: number;
}) {
  const labels = [raiseLabel, ...steps];
  const here = at + 1;
  return (
    <ol aria-label="Stages" className="flex flex-wrap items-center gap-x-1 gap-y-2">
      {labels.map((label, index) => {
        const isHere = index === here;
        const isBefore = index < here;
        return (
          // Two stages may share a name, so the position is part of the key.
          <li
            key={`${index}-${label}`}
            aria-current={isHere ? "step" : undefined}
            className="flex min-w-0 max-w-full items-center gap-1"
          >
            {index > 0 ? (
              <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            ) : null}
            <span
              className={cn(
                "inline-flex min-w-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium",
                isHere && "border-violet-600 bg-violet-600 text-white",
                isBefore && "border-emerald-200 bg-emerald-50 text-emerald-800",
                !isHere && !isBefore && "border-border bg-card text-muted-foreground",
              )}
            >
              {isBefore ? (
                <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              ) : (
                <span className="tabular-nums" aria-hidden="true">
                  {index + 1}
                </span>
              )}
              <span className="truncate" title={label}>
                {label}
              </span>
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/** One of the three lists, with a search and pages of its own. */
function DeskList<Row extends StageDeskRow>({
  rows,
  columns,
  searchText,
  searchPlaceholder,
  nouns,
  empty,
}: {
  rows: readonly Row[];
  columns: PmListColumn<Row>[];
  searchText: (row: Row) => string;
  searchPlaceholder: string;
  nouns: { one: string; many: string };
  empty: ReactNode;
}) {
  const [search, setSearch] = useState("");
  const term = search.trim().toLowerCase();
  const found = term ? rows.filter((row) => searchText(row).toLowerCase().includes(term)) : rows;
  const paging = usePaging(found);

  return (
    <div className="space-y-3">
      {rows.length ? (
        <FilterBar
          search={{
            value: search,
            onChange: setSearch,
            placeholder: searchPlaceholder,
            label: `Search ${nouns.many}`,
          }}
          onClear={() => setSearch("")}
          summary={
            term ? `${found.length.toLocaleString("en-IN")} of ${plural(rows.length, nouns)}` : plural(rows.length, nouns)
          }
        />
      ) : null}
      <PmDataList
        dense
        rows={paging.rows}
        columns={columns}
        tableClassName={CLOSE_TABLE}
        empty={
          rows.length ? (
            <PmEmptyState
              icon={GitMerge}
              title={`No ${nouns.one} matches`}
              description="Change the search to see more of them."
            />
          ) : (
            empty
          )
        }
      />
      <Pager {...paging.pager} />
    </div>
  );
}

export function StageDesk<Row extends StageDeskRow>({
  back,
  crumbs,
  stage,
  stageIndex,
  steps,
  raiseLabel,
  nouns,
  log,
  create,
  userId,
  people,
  waiting,
  done,
  columns,
  searchText,
  searchPlaceholder,
  figure,
  onReview,
  onDetails,
  onAssign,
  rowExtra,
  notice,
}: StageDeskProps<Row>) {
  const [tab, setTab] = useState<DeskTab>("mine");

  const { mine, others } = useMemo(() => {
    const sorted = [...waiting].sort((a, b) =>
      compareByDue(
        { due: a.due.date, raised: a.raised, id: a.id },
        { due: b.due.date, raised: b.raised, id: b.id },
      ),
    );
    const isMine = (row: Row) => Boolean(userId) && row.assignees.some((id) => String(id) === userId);
    return { mine: sorted.filter(isMine), others: sorted.filter((row) => !isMine(row)) };
  }, [waiting, userId]);
  const finished = useMemo(
    () => [...done].sort((a, b) => (b.own?.at?.getTime() ?? 0) - (a.own?.at?.getTime() ?? 0)),
    [done],
  );

  const overdue = mine.filter((row) => row.due.state === "overdue").length;
  const unowned = others.filter((row) => hasNobodyToAct(row.assignees, people)).length;
  const amount = figure(mine);
  const hours = Number(stage.tat) || 0;
  const instructions = String(stage.description ?? "").trim();

  const dueColumn: PmListColumn<Row> = {
    header: "Due",
    className: "whitespace-nowrap",
    mobile: tab === "mine" ? "aside" : undefined,
    cell: ({ due }) => (
      <span
        className={cn(
          "max-sm:text-sm",
          due.state === "overdue" && "font-medium text-rose-700",
          due.state === "today" && "font-medium text-amber-700",
          due.state === "none" && "text-muted-foreground",
        )}
        title={due.date ? `${due.text}: ${formatMoment(due.date)}` : undefined}
      >
        {due.short}
      </span>
    ),
  };
  const withColumn: PmListColumn<Row> = {
    header: "With",
    className: "max-w-[10rem] min-[1700px]:max-w-[16rem]",
    cell: ({ assignees }) => {
      if (!assignees.length) return <span className="font-medium text-rose-700">Nobody</span>;
      const { names, unknown } = waitingNames(assignees, people);
      const text = [
        ...names,
        ...(unknown ? [unknown === 1 ? "1 person no longer listed" : `${unknown} people no longer listed`] : []),
      ].join(", ");
      return (
        <span className="block truncate" title={text}>
          {text}
        </span>
      );
    },
  };
  const ownColumns: PmListColumn<Row>[] = [
    { header: "What you did", cell: ({ own }) => own?.action || "—" },
    {
      header: "On",
      className: "whitespace-nowrap",
      cell: ({ own }) => (
        <span className="tabular-nums" title={own?.at ? formatMoment(own.at) : undefined}>
          {formatDay(own?.at)}
        </span>
      ),
    },
  ];
  const actionsColumn: PmListColumn<Row> = {
    header: "Actions",
    align: "right",
    className: ACTIONS_COLUMN,
    mobile: "footer",
    cell: (row) => (
      <RowButtons>
        {rowExtra?.(row)}
        {tab === "mine" && onReview ? (
          <Button type="button" size="sm" className={ROW_BUTTON} onClick={() => onReview(row)}>
            Review
          </Button>
        ) : tab === "others" && onAssign && hasNobodyToAct(row.assignees, people) ? (
          <>
            <RowIconButton icon={FileText} word="Details" label="Details" onClick={() => onDetails(row)} />
            <Button type="button" size="sm" className={ROW_BUTTON} onClick={() => onAssign(row)}>
              Assign
            </Button>
          </>
        ) : (
          <Button type="button" variant="outline" size="sm" className={ROW_BUTTON} onClick={() => onDetails(row)}>
            Details
          </Button>
        )}
      </RowButtons>
    ),
  };

  const lists: Record<DeskTab, { label: string; rows: Row[]; columns: PmListColumn<Row>[]; empty: ReactNode }> = {
    mine: {
      label: "With you",
      rows: mine,
      columns: [...columns, dueColumn, actionsColumn],
      empty: (
        <PmEmptyState
          icon={Check}
          title="Nothing is waiting for you"
          description={
            others.length
              ? `${plural(others.length, nouns)} at this stage ${others.length === 1 ? "is" : "are"} with other people.`
              : `No ${nouns.one} is at this stage now. The ones that reach it and are given to you are listed here.`
          }
          action={
            create ? (
              <Button asChild variant="outline" size="sm">
                <Link href={create.href}>
                  <FilePlus className="mr-1.5 h-4 w-4" aria-hidden="true" />
                  {create.label}
                </Link>
              </Button>
            ) : undefined
          }
        />
      ),
    },
    others: {
      label: "With others",
      rows: others,
      columns: [...columns, withColumn, dueColumn, actionsColumn],
      empty: <PmEmptyState icon={GitMerge} title="Nothing here is with anybody else" />,
    },
    done: {
      label: "Done by you",
      rows: finished,
      columns: [...columns, ...ownColumns, actionsColumn],
      empty: (
        <PmEmptyState
          icon={History}
          title="You have not acted on anything here yet"
          description={`Every ${nouns.one} you act on at this stage is listed here once it moves on.`}
        />
      ),
    },
  };

  return (
    <>
      <PageHeader
        title={stage.name}
        icon={GitMerge}
        breadcrumbs={crumbs}
        backHref={back.href}
        backLabel={back.label}
        actions={
          <Button asChild variant="outline">
            <Link href={log.href}>
              <History className="mr-2 h-4 w-4" aria-hidden="true" />
              {log.label}
            </Link>
          </Button>
        }
      />

      {notice}

      <section
        aria-label="About this stage"
        className="space-y-3 rounded-2xl border border-border/60 bg-card p-4 shadow-sm sm:p-5"
      >
        <StageRun raiseLabel={raiseLabel} steps={steps} at={stageIndex} />
        {instructions ? <p className="max-w-prose whitespace-pre-wrap break-words text-sm">{instructions}</p> : null}
        <p className="text-sm text-muted-foreground">
          {hours > 0
            ? `Each ${nouns.one} is to be dealt with inside ${hours.toLocaleString("en-IN")} working ${hours === 1 ? "hour" : "hours"}.`
            : "No time limit is set for this stage."}
        </p>
      </section>

      {!onReview || unowned ? (
        <div className="space-y-1 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          {!onReview ? (
            <p>
              No action is set for this stage, so nobody can move a {nouns.one} on from here. Ask an administrator to
              set them in Settings, under Approval workflow.
            </p>
          ) : null}
          {unowned ? (
            <p>
              {plural(unowned, nouns)} here {unowned === 1 ? "has" : "have"} nobody to act on{" "}
              {unowned === 1 ? "it" : "them"}.{" "}
              {onAssign
                ? `Assign ${unowned === 1 ? "it" : "them"} on the “With others” list.`
                : `Ask an administrator to assign ${unowned === 1 ? "it" : "them"}, and to choose the people for this stage.`}
            </p>
          ) : null}
        </div>
      ) : null}

      <DprStatStrip label="This stage in figures" columns={4}>
        <DprStat
          label="With you"
          value={mine.length.toLocaleString("en-IN")}
          detail={overdue ? `${overdue.toLocaleString("en-IN")} overdue` : mine.length ? "None overdue" : "Nothing to do"}
          accent={overdue ? "#e11d48" : "#d97706"}
          valueClassName={overdue ? "text-rose-700" : undefined}
        />
        <DprStat label={amount.label} value={amount.value} detail={amount.detail} accent="#7c3aed" />
        <DprStat
          label="With others"
          value={others.length.toLocaleString("en-IN")}
          detail="at this stage"
          accent="#0284c7"
        />
        <DprStat
          label="Done by you"
          value={finished.length.toLocaleString("en-IN")}
          detail="at this stage"
          accent="#059669"
        />
      </DprStatStrip>

      <Tabs value={tab} onValueChange={(value) => setTab(value as DeskTab)} className="space-y-3">
        <TabsList>
          {(Object.keys(lists) as DeskTab[]).map((key) => (
            <TabsTrigger key={key} value={key}>
              {lists[key].label}
              <span className="ml-1.5 tabular-nums opacity-70">{lists[key].rows.length.toLocaleString("en-IN")}</span>
            </TabsTrigger>
          ))}
        </TabsList>
        <TabsContent value={tab} className="mt-0">
          <DeskList
            key={tab}
            rows={lists[tab].rows}
            columns={lists[tab].columns}
            searchText={searchText}
            searchPlaceholder={searchPlaceholder}
            nouns={nouns}
            empty={lists[tab].empty}
          />
        </TabsContent>
      </Tabs>
    </>
  );
}
