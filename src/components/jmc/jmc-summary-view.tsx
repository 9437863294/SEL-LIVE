"use client";

/**
 * The JMC summary: the JMCs of a period, or of one person, and what they come to by stage, by the
 * people who decided on them, by who raised them and by BOQ item.
 *
 * The filters are for the whole report: every figure on it, and the Excel file, is of the JMCs they
 * leave. One figure is not: what is left to certify of a BOQ item always counts every JMC of the
 * project, or a month's report would offer again what other months have used up.
 *
 * Props only: the page above it answers the permission questions.
 */

import { useMemo, useState, type ReactNode } from "react";
import { BarChart3, SearchX } from "lucide-react";
import { FilterDates } from "@/components/indent/filter-dates";
import { WorkbookExportButton } from "@/components/indent/workbook-export-button";
import {
  EXCEL_MONEY,
  EXCEL_PERCENT,
  EXCEL_QTY,
  excelPercent,
  jmcLogSheet,
} from "@/components/jmc/jmc-log-sheets";
import { CLOSE_TABLE, FLEXIBLE_COLUMN, WIDE_ONLY } from "@/components/jmc/record-table";
import { DprStat, DprStatStrip } from "@/components/project-management/dpr/reports-parts";
import {
  PmDataList,
  PmEmptyState,
  PmTableFoot,
  type PmListColumn,
} from "@/components/project-management/pm-shell";
import { useRegisterSort } from "@/components/project-management/register-tools";
import { usePaging } from "@/components/project-management/use-paging";
import { FilterBar } from "@/components/shared/filter-bar";
import { InfoTip } from "@/components/shared/info-tip";
import { ListSortControl } from "@/components/shared/list-sort-control";
import { Pager } from "@/components/shared/pager";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { formatIsoDate, todayIso } from "@/lib/iso-date";
import { compareRows, type SortField } from "@/lib/list-sort";
import { personOptionLabel, type PersonLike } from "@/lib/people-directory";
import { formatJmcAmount, type JmcWorkflowStepLike } from "@/lib/project-management-jmc-dashboard";
import { isWithinDays } from "@/lib/project-management-jmc-desk";
import {
  jmcByItem,
  jmcByRaiser,
  jmcListTotals,
  jmcMoney,
  jmcPeriods,
  jmcRaisers,
  jmcStageRows,
  jmcStageWork,
  type JmcItemReading,
  type JmcRaiserRow,
  type JmcRecord,
  type JmcStageRow,
  type JmcStageWork,
} from "@/lib/project-management-jmc-register";
import { plural } from "@/lib/project-management-mc-register";
import { formatQuantity } from "@/lib/quantity-format";
import type { ExcelSheet } from "@/lib/report-excel";

export interface JmcSummaryViewProps {
  records: readonly JmcRecord[];
  steps: readonly JmcWorkflowStepLike[];
  people: ReadonlyArray<PersonLike & { id: string; name?: string; email?: string }>;
  /** The name its file is saved under. */
  projectName: string;
}

interface ItemRow extends JmcItemReading {
  /** Its place in the BOQ, for the order the report opens in. */
  position: number;
}

interface PersonRow extends JmcStageWork {
  person: string;
}

const ANY = "all";
/** Dates typed in that are not one of the periods offered. */
const OWN_DATES = "own";
const NO_FILTERS = { from: "", to: "", raisedBy: "" };

const ITEM_SORT: SortField[] = [
  { key: "position", label: "BOQ order", type: "number" },
  { key: "pendingQty", label: "Not certified yet", type: "number" },
  { key: "balanceQty", label: "Left to certify", type: "number" },
  { key: "value", label: "JMC value", type: "number" },
  { key: "certifiedValue", label: "Certified value", type: "number" },
];

type ItemView = "all" | "pending" | "full" | "over";

const ITEM_VIEWS: ReadonlyArray<{ value: ItemView; label: string; shows: (item: JmcItemReading) => boolean }> = [
  { value: "all", label: "Every item", shows: () => true },
  { value: "pending", label: "Not all certified yet", shows: (item) => item.pendingQty > 0 },
  { value: "full", label: "BOQ quantity used up", shows: (item) => item.balanceQty === 0 },
  { value: "over", label: "Certified beyond the BOQ", shows: (item) => item.overQty > 0 },
];

const Dash = () => <span className="text-muted-foreground">—</span>;
const count = (value: number) => <span className="tabular-nums">{formatQuantity(value)}</span>;
const money = (value: number, className = "") => (
  <span className={`whitespace-nowrap tabular-nums ${className}`}>{jmcMoney(value)}</span>
);
const daysText = (days: number) => `${days.toLocaleString("en-IN")} ${days === 1 ? "day" : "days"}`;
const averageCell = (days: number | null) =>
  days === null ? <Dash /> : <span className="whitespace-nowrap tabular-nums">{daysText(days)}</span>;
/** A count worth a second look once it is not nothing. */
const alarm = (value: number) => (
  <span className={value ? "font-medium tabular-nums text-rose-700" : "tabular-nums"}>{formatQuantity(value)}</span>
);

const STAGE_COLUMNS: PmListColumn<JmcStageRow>[] = [
  { header: "Stage", mobile: "title", cell: ({ name }) => <span className="font-medium">{name}</span> },
  { header: "Waiting", align: "right", cell: ({ waiting }) => count(waiting) },
  { header: "JMC value waiting", align: "right", cell: ({ waitingValue }) => money(waitingValue) },
  { header: "Overdue", align: "right", cell: ({ overdue }) => alarm(overdue) },
  { header: "Approved", align: "right", cell: ({ approved }) => count(approved) },
  { header: "Rejected", align: "right", cell: ({ rejected }) => count(rejected) },
  { header: "Average time", align: "right", cell: ({ averageDays }) => averageCell(averageDays) },
];

const PERSON_COLUMNS: PmListColumn<PersonRow>[] = [
  {
    header: "Person",
    mobile: "title",
    cell: ({ person, userId }) => (
      <span className={userId ? "font-medium" : "font-medium text-rose-700"}>{person}</span>
    ),
  },
  { header: "Stage", cell: ({ stage }) => stage },
  { header: "Waiting", align: "right", cell: ({ waiting }) => count(waiting) },
  { header: "Approved", align: "right", cell: ({ sentOn }) => count(sentOn) },
  { header: "Rejected", align: "right", cell: ({ rejected }) => count(rejected) },
  { header: "Average time", align: "right", cell: ({ averageDays }) => averageCell(averageDays) },
];

const RAISER_COLUMNS: PmListColumn<JmcRaiserRow>[] = [
  {
    header: "Raised by",
    mobile: "title",
    cell: ({ name }) => <span className="font-medium">{name || "Not recorded"}</span>,
  },
  { header: "JMCs", align: "right", cell: (row) => count(row.count) },
  { header: "In the workflow", align: "right", cell: ({ open }) => count(open) },
  { header: "Completed", align: "right", cell: ({ through }) => count(through) },
  { header: "Rejected", align: "right", cell: ({ rejected }) => count(rejected) },
  { header: "JMC value", align: "right", cell: ({ value }) => money(value) },
  { header: "Certified value", align: "right", cell: ({ certified }) => money(certified) },
  {
    header: "Certified %",
    align: "right",
    cell: ({ certifiedPct }) =>
      certifiedPct === null ? <Dash /> : <span className="tabular-nums">{certifiedPct}%</span>,
  },
];

const ITEM_COLUMNS: PmListColumn<ItemRow>[] = [
  {
    header: "BOQ SL No",
    className: "max-w-[9rem] [overflow-wrap:anywhere]",
    mobile: "title",
    cell: ({ boqSlNo }) => <span className="font-medium">{boqSlNo || "—"}</span>,
  },
  {
    header: "Description",
    className: FLEXIBLE_COLUMN,
    cell: ({ description }) => (
      <span className="line-clamp-3 sm:block sm:truncate" title={description}>
        {description || "—"}
      </span>
    ),
  },
  {
    header: "Scope",
    className: `${WIDE_ONLY} max-w-[12rem]`,
    cell: ({ scope }) => (
      <span className="block truncate" title={scope}>
        {scope}
      </span>
    ),
  },
  { header: "Unit", cell: ({ unit }) => unit || "—" },
  { header: "BOQ qty", align: "right", cell: ({ boqQty }) => (boqQty > 0 ? count(boqQty) : <Dash />) },
  { header: "Executed", align: "right", cell: ({ executedQty }) => count(executedQty) },
  {
    header: "Certified",
    align: "right",
    cell: ({ certifiedQty }) => <span className="font-semibold tabular-nums">{formatQuantity(certifiedQty)}</span>,
  },
  {
    header: "Uncertified",
    align: "right",
    cell: ({ pendingQty }) => (
      <span className={pendingQty > 0 ? "tabular-nums text-amber-700" : "tabular-nums"}>
        {formatQuantity(pendingQty)}
      </span>
    ),
  },
  {
    header: "Left to certify",
    align: "right",
    cell: ({ balanceQty, overQty }) => {
      if (balanceQty === null) return <Dash />;
      return overQty > 0 ? (
        <span className="whitespace-nowrap font-medium tabular-nums text-rose-700">{formatQuantity(overQty)} over</span>
      ) : (
        count(balanceQty)
      );
    },
  },
  { header: "JMC value", align: "right", cell: ({ value }) => money(value) },
  { header: "Certified value", align: "right", cell: ({ certifiedValue }) => money(certifiedValue, "font-semibold") },
  { header: "JMCs", align: "right", className: WIDE_ONLY, cell: ({ jmcs }) => count(jmcs) },
];

function Section({ title, tip, children }: { title: string; tip: ReactNode; children: ReactNode }) {
  return (
    <section className="min-w-0 space-y-2">
      <h2 className="flex items-center gap-1.5 text-sm font-semibold">
        {title}
        <InfoTip label={`About ${title.toLowerCase()}`}>{tip}</InfoTip>
      </h2>
      {children}
    </section>
  );
}

export function JmcSummaryView({ records, steps, people, projectName }: JmcSummaryViewProps) {
  const [filters, setFilters] = useState(NO_FILTERS);
  const patch = (change: Partial<typeof NO_FILTERS>) => setFilters((current) => ({ ...current, ...change }));
  const [itemSearch, setItemSearch] = useState("");
  const [itemView, setItemView] = useState<ItemView>("all");
  const itemSort = useRegisterSort(ITEM_SORT, { field: "position", direction: "asc" });

  const periods = useMemo(() => jmcPeriods(records), [records]);
  const raisers = useMemo(
    () =>
      jmcRaisers(records).map(({ id, name }) => {
        const person = people.find((entry) => entry.id === id);
        return { id, label: person ? personOptionLabel(person) : name || "No longer listed" };
      }),
    [records, people],
  );

  const chosen = useMemo(
    () =>
      records.filter(
        (record) =>
          isWithinDays(record.date, filters.from, filters.to) &&
          (!filters.raisedBy || record.raisedById === filters.raisedBy),
      ),
    [records, filters],
  );
  const totals = useMemo(() => jmcListTotals(chosen), [chosen]);
  const byStage = useMemo(() => jmcStageRows(chosen, steps, new Date()), [chosen, steps]);
  const byPerson = useMemo(
    () =>
      jmcStageWork(chosen, steps).map((work): PersonRow => {
        const person = people.find((entry) => entry.id === work.userId);
        const unnamed = work.userId ? "No longer listed" : work.waiting ? "Nobody" : "Not recorded";
        return { ...work, person: person?.name || person?.email || work.userName || unnamed };
      }),
    [chosen, steps, people],
  );
  const byRaiser = useMemo(() => jmcByRaiser(chosen), [chosen]);
  const items = useMemo(
    () => jmcByItem(chosen, records).map((item, position): ItemRow => ({ ...item, position })),
    [chosen, records],
  );

  const { field: sortKey, direction } = itemSort.sort;
  const shownItems = useMemo(() => {
    const words = itemSearch.toLowerCase().split(/\s+/).filter(Boolean);
    const { shows } = ITEM_VIEWS.find(({ value }) => value === itemView) ?? ITEM_VIEWS[0];
    const sortField = ITEM_SORT.find(({ key }) => key === sortKey) ?? ITEM_SORT[0];
    return items
      .filter((item) => {
        const text = `${item.boqSlNo} ${item.erpSlNo} ${item.description} ${item.scope}`.toLowerCase();
        return shows(item) && words.every((word) => text.includes(word));
      })
      .sort((a, b) =>
        compareRows(
          a as unknown as Record<string, unknown>,
          b as unknown as Record<string, unknown>,
          sortField,
          direction,
        ),
      );
  }, [items, itemSearch, itemView, sortKey, direction]);
  const paging = usePaging(shownItems);

  const hasDates = Boolean(filters.from || filters.to);
  const dates = `${filters.from}|${filters.to}`;
  const isPeriod = [...periods.financialYears, ...periods.years, ...periods.months].some(
    ({ value }) => value === dates,
  );
  const periodText = hasDates
    ? `${filters.from ? formatIsoDate(filters.from) : "the first"} to ${filters.to ? formatIsoDate(filters.to) : "today"}`
    : "Every date";

  const sheets = (): ExcelSheet[] => [
    {
      name: "Summary",
      columns: [
        { header: "JMC summary", key: "what", width: 30 },
        { header: projectName || "Project", key: "is", width: 44 },
      ],
      rows: [
        ["JMC dates", periodText],
        ["Raised by", raisers.find(({ id }) => id === filters.raisedBy)?.label ?? "Everybody"],
        ["Made on", formatIsoDate(todayIso())],
        ["JMCs", totals.count],
        ["JMC value (rejected left out)", jmcMoney(totals.value)],
        ["Certified value", jmcMoney(totals.certified)],
        ["Certified % of the JMC value", totals.certifiedPct === null ? "" : `${totals.certifiedPct}%`],
        ["In the workflow", totals.open],
        ["Completed", totals.through],
        ["Rejected", totals.rejected],
      ].map(([what, is]) => ({ what, is })),
    },
    {
      name: "By stage",
      columns: [
        { header: "Stage", key: "name", width: 34 },
        { header: "Waiting", key: "waiting", width: 12 },
        { header: "JMC value waiting", key: "waitingValue", width: 20, numFmt: EXCEL_MONEY },
        { header: "Overdue", key: "overdue", width: 12 },
        { header: "Approved", key: "approved", width: 12 },
        { header: "Rejected", key: "rejected", width: 12 },
        { header: "Average days", key: "averageDays", width: 14, numFmt: "0.0" },
      ],
      rows: byStage.map((row) => ({ ...row })),
    },
    {
      name: "By person",
      columns: [
        { header: "Person", key: "person", width: 34 },
        { header: "Stage", key: "stage", width: 34 },
        { header: "Waiting", key: "waiting", width: 12 },
        { header: "Approved", key: "sentOn", width: 12 },
        { header: "Rejected", key: "rejected", width: 12 },
        { header: "Average days", key: "averageDays", width: 14, numFmt: "0.0" },
      ],
      rows: byPerson.map((row) => ({ ...row })),
    },
    {
      name: "Raised by",
      columns: [
        { header: "Raised by", key: "name", width: 34 },
        { header: "JMCs", key: "count", width: 10 },
        { header: "In the workflow", key: "open", width: 16 },
        { header: "Completed", key: "through", width: 12 },
        { header: "Rejected", key: "rejected", width: 12 },
        { header: "JMC value", key: "value", width: 20, numFmt: EXCEL_MONEY },
        { header: "Certified value", key: "certified", width: 20, numFmt: EXCEL_MONEY },
        { header: "Certified %", key: "certifiedPct", width: 12, numFmt: EXCEL_PERCENT },
      ],
      rows: byRaiser.map((row) => ({
        ...row,
        name: row.name || "Not recorded",
        certifiedPct: excelPercent(row.certifiedPct),
      })),
    },
    {
      name: "BOQ items",
      columns: [
        { header: "BOQ SL No", key: "boqSlNo", width: 14 },
        { header: "ERP SL No", key: "erpSlNo", width: 14 },
        { header: "Description", key: "description", width: 60 },
        { header: "Scope", key: "scope", width: 26 },
        { header: "Unit", key: "unit", width: 10 },
        { header: "BOQ qty", key: "boqQty", width: 14, numFmt: EXCEL_QTY },
        { header: "Executed qty", key: "executedQty", width: 14, numFmt: EXCEL_QTY },
        { header: "Certified qty", key: "certifiedQty", width: 14, numFmt: EXCEL_QTY },
        { header: "Uncertified qty", key: "pendingQty", width: 16, numFmt: EXCEL_QTY },
        { header: "Left to certify, on every JMC", key: "balanceQty", width: 28, numFmt: EXCEL_QTY },
        { header: "Certified beyond the BOQ", key: "overQty", width: 26, numFmt: EXCEL_QTY },
        { header: "JMC value", key: "value", width: 20, numFmt: EXCEL_MONEY },
        { header: "Certified value", key: "certifiedValue", width: 20, numFmt: EXCEL_MONEY },
        { header: "JMCs", key: "jmcs", width: 8 },
      ],
      rows: items.map((item) => ({ ...item, boqQty: item.boqQty || null, overQty: item.overQty || null })),
    },
    jmcLogSheet(chosen, steps, people),
  ];

  return (
    <>
      <FilterBar
        activeCount={[hasDates, filters.raisedBy].filter(Boolean).length}
        onClear={() => setFilters(NO_FILTERS)}
        summary={`${formatQuantity(chosen.length)} of ${plural(records.length, "JMC")}`}
        actions={
          <WorkbookExportButton
            size="default"
            filename={`JMC summary ${projectName} ${todayIso()}`}
            disabled={!chosen.length}
            build={sheets}
          />
        }
      >
        <Select
          value={!hasDates ? ANY : isPeriod ? dates : OWN_DATES}
          onValueChange={(value) => {
            if (value === OWN_DATES) return;
            const [from, to] = value === ANY ? ["", ""] : value.split("|");
            patch({ from, to });
          }}
        >
          <SelectTrigger aria-label="Period" className="text-left sm:max-w-[12rem]">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ANY}>Every date</SelectItem>
            {hasDates && !isPeriod ? <SelectItem value={OWN_DATES}>Own dates</SelectItem> : null}
            {[
              { title: "Financial year", periods: periods.financialYears, before: "FY " },
              { title: "Calendar year", periods: periods.years, before: "" },
              { title: "Month", periods: periods.months, before: "" },
            ].map((group) =>
              group.periods.length ? (
                <SelectGroup key={group.title}>
                  <SelectLabel>{group.title}</SelectLabel>
                  {group.periods.map(({ value, label }) => (
                    <SelectItem key={value} value={value}>
                      {group.before}
                      {label}
                    </SelectItem>
                  ))}
                </SelectGroup>
              ) : null,
            )}
          </SelectContent>
        </Select>
        <FilterDates
          what="JMC date"
          from={filters.from}
          to={filters.to}
          onFrom={(from) => patch({ from })}
          onTo={(to) => patch({ to })}
        />
        <Select
          value={filters.raisedBy || ANY}
          onValueChange={(value) => patch({ raisedBy: value === ANY ? "" : value })}
        >
          <SelectTrigger aria-label="Raised by" className="text-left sm:max-w-[16rem]">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ANY}>Raised by anybody</SelectItem>
            {raisers.map(({ id, label }) => (
              <SelectItem key={id} value={id}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </FilterBar>

      {chosen.length ? (
        <>
          <DprStatStrip label="These JMCs in figures" columns={6}>
            <DprStat
              label="JMCs"
              value={formatQuantity(totals.count)}
              detail={`${plural(items.length, "BOQ item")} on them`}
              accent="#7c3aed"
            />
            <DprStat
              label="JMC value"
              value={<span title={jmcMoney(totals.value)}>{formatJmcAmount(totals.value)}</span>}
              detail={totals.rejected ? "Rejected JMCs left out" : "What the site measured"}
              accent="#0284c7"
            />
            <DprStat
              label="Certified value"
              value={<span title={jmcMoney(totals.certified)}>{formatJmcAmount(totals.certified)}</span>}
              detail={totals.certifiedPct === null ? "Nothing measured yet" : `${totals.certifiedPct}% of the JMC value`}
              accent="#059669"
            />
            <DprStat
              label="In the workflow"
              value={formatQuantity(totals.open)}
              detail={totals.open ? `Worth ${formatJmcAmount(totals.openValue)}` : "Nothing is waiting"}
              accent="#d97706"
            />
            <DprStat label="Completed" value={formatQuantity(totals.through)} accent="#10b981" />
            <DprStat label="Rejected" value={formatQuantity(totals.rejected)} accent="#e11d48" />
          </DprStatStrip>

          {steps.length ? (
            <Section
              title="By stage"
              tip="What waits at each approval stage now, and how many of these JMCs were approved or rejected there. The average time runs from a JMC reaching the stage to its approval."
            >
              <PmDataList dense rows={byStage} columns={STAGE_COLUMNS} tableClassName={CLOSE_TABLE} />
            </Section>
          ) : null}

          {byPerson.length ? (
            <Section
              title="By person"
              tip="Who decided at each stage, and who has JMCs waiting. One that came back and was approved again counts once; the average time runs from a JMC reaching the stage to the person's decision."
            >
              <PmDataList dense rows={byPerson} columns={PERSON_COLUMNS} tableClassName={CLOSE_TABLE} />
            </Section>
          ) : null}

          <Section title="Raised by" tip="Rejected JMCs are counted, and left out of the values.">
            <PmDataList dense rows={byRaiser} columns={RAISER_COLUMNS} tableClassName={CLOSE_TABLE} />
          </Section>

          <Section
            title="By BOQ item"
            tip="Executed is what the site measured, certified what the client agreed to, uncertified what was measured on items nobody has certified yet. What is left to certify counts every JMC of the project, whatever dates or people are chosen. Rejected JMCs are left out."
          >
            <FilterBar
              search={{
                value: itemSearch,
                onChange: setItemSearch,
                placeholder: "SL No or description…",
                label: "Search the BOQ items",
              }}
              activeCount={itemView === "all" ? 0 : 1}
              onClear={() => {
                setItemSearch("");
                setItemView("all");
              }}
              summary={`${formatQuantity(shownItems.length)} of ${plural(items.length, "item")}`}
            >
              <Select value={itemView} onValueChange={(value) => setItemView(value as ItemView)}>
                <SelectTrigger aria-label="Which items" className="text-left sm:max-w-[14rem]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {ITEM_VIEWS.map(({ value, label, shows }) => (
                    <SelectItem key={value} value={value}>
                      {label} ({formatQuantity(items.filter(shows).length)})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <ListSortControl control={itemSort} />
            </FilterBar>
            <PmDataList
              dense
              rows={paging.rows}
              columns={ITEM_COLUMNS}
              tableClassName={CLOSE_TABLE}
              empty={
                items.length ? (
                  <PmEmptyState
                    icon={SearchX}
                    title="No item matches"
                    description="Change the search or the list to see more of them."
                  />
                ) : (
                  <PmEmptyState icon={BarChart3} title="These JMCs have no items to add up" />
                )
              }
              foot={
                <PmTableFoot
                  left={plural(shownItems.length, "item")}
                  right={`JMC value ${jmcMoney(shownItems.reduce((sum, { value }) => sum + value, 0))}, certified ${jmcMoney(
                    shownItems.reduce((sum, { certifiedValue }) => sum + certifiedValue, 0),
                  )}`}
                />
              }
            />
            <Pager {...paging.pager} />
          </Section>
        </>
      ) : (
        <div className="rounded-2xl border border-border/60 bg-card shadow-sm">
          {records.length ? (
            <PmEmptyState
              icon={SearchX}
              title="No JMC matches"
              description="Change or clear the filters to see more of them."
            />
          ) : (
            <PmEmptyState
              icon={BarChart3}
              title="No JMC has been raised yet"
              description="Every JMC raised on this project is summed up here."
            />
          )}
        </div>
      )}
    </>
  );
}
