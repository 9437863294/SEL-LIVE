"use client";

/**
 * Two baselines side by side: what the change of plan did to the budget and to the finish, and which
 * lines it came from. Which two is kept in the address, so a comparison can be sent to somebody.
 */

import { useMemo, useState } from "react";
import Link from "next/link";
import { ArrowLeftRight, GitCompareArrows } from "lucide-react";
import { PlannedCurveCard } from "@/components/project-management/controls/baseline-curve-chart";
import type { BaselineData } from "@/components/project-management/controls/baseline-data";
import {
  FIGURES,
  PLAN_CARD,
  PlanNotes,
  PlanPage,
  PlanStat,
  PlanStrip,
  replaceQuery,
  rupees,
  signedRupees,
} from "@/components/project-management/controls/baseline-frame";
import { Segmented, controlsHref, formatDay } from "@/components/project-management/controls/controls-ui";
import { FieldFrame } from "@/components/project-management/controls/record-fields";
import { PmExportButton } from "@/components/project-management/pm-export-button";
import { PmStateCard } from "@/components/project-management/pm-page-states";
import {
  PmDataList,
  PmEmptyState,
  PmTableFoot,
  type PmListColumn,
} from "@/components/project-management/pm-shell";
import { usePaging } from "@/components/project-management/use-paging";
import { FilterBar } from "@/components/shared/filter-bar";
import { Pager } from "@/components/shared/pager";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { formatINR, formatINRCompact } from "@/lib/bill-tracking/money";
import {
  baselineChangeWords,
  baselineValueBasisLabels,
  baselineWindow,
  compareBaselines,
  resolveActiveBaseline,
  type BaselineCompareRow,
  type ProjectBaseline,
} from "@/lib/project-control-baseline";
import { chooseComparison, comparisonRows, type ComparisonChoice } from "@/lib/project-control-baseline-form";
import { comparisonSheet } from "@/lib/project-control-export";

const nameOf = (baseline: ProjectBaseline): string => baseline.label || baseline.type;

/** "+30" or "-12": how many days a date moved, later being positive. */
const signedDays = (days: number | undefined): string =>
  days === undefined ? "—" : `${days > 0 ? "+" : ""}${days.toLocaleString("en-IN")}`;

export function BaselineCompare({
  data,
  today,
  fromId,
  toId,
}: {
  data: BaselineData;
  today: string;
  /** From the address; one that is missing or gone is chosen here. */
  fromId: string;
  toId: string;
}) {
  const { project, baselines } = data;
  const choice = useMemo(() => chooseComparison(baselines, fromId, toId), [baselines, fromId, toId]);
  const listHref = controlsHref("baseline", project?.mappingId ?? "");
  if (choice) return <Comparison choice={choice} data={data} today={today} listHref={listHref} />;
  return (
    <PlanPage
      title="Compare baselines"
      icon={GitCompareArrows}
      project={project}
      parents={[{ label: "Baseline", href: listHref }]}
    >
      <PmStateCard
        icon={GitCompareArrows}
        title="Nothing to compare yet"
        text="This project needs two baselines before they can be set side by side."
        action={
          <Button asChild variant="outline">
            <Link href={listHref}>Back to the baselines</Link>
          </Button>
        }
      />
    </PlanPage>
  );
}

function Comparison({
  choice: { from, to },
  data: { project, baselines },
  today,
  listHref,
}: {
  choice: ComparisonChoice;
  data: BaselineData;
  today: string;
  listHref: string;
}) {
  const [search, setSearch] = useState("");
  const [show, setShow] = useState<"changed" | "every">("changed");
  const comparison = useMemo(() => compareBaselines(from, to), [from, to]);
  const rows = useMemo(
    () => comparisonRows(comparison, { search, onlyChanged: show === "changed" }),
    [comparison, search, show],
  );
  const paging = usePaging(rows);

  const budgetChange = comparison.toTotal - comparison.fromTotal;
  const shownChange = rows.reduce((sum, row) => sum + row.budgetChange, 0);
  const oldFinish = baselineWindow(from.lines).endDate;
  const newFinish = baselineWindow(to.lines).endDate;
  const moved = comparison.finishShiftDays;
  const oldBasis = from.valueBasis ?? "budget";
  const newBasis = to.valueBasis ?? "budget";

  const columns: Array<PmListColumn<BaselineCompareRow>> = [
    {
      header: "Line",
      cell: (row) => <span className="font-medium">{row.label}</span>,
      mobile: "title",
      className: "min-w-[10rem]",
    },
    { header: "What changed", cell: baselineChangeWords, className: "whitespace-nowrap" },
    {
      header: "Old budget (₹)",
      cell: (row) => (row.from ? rupees(row.from.budgetValue) : "—"),
      align: "right",
      className: FIGURES,
    },
    {
      header: "New budget (₹)",
      cell: (row) => (row.to ? rupees(row.to.budgetValue) : "—"),
      align: "right",
      className: FIGURES,
    },
    {
      header: "Change (₹)",
      cell: (row) => <span className="font-semibold">{row.budgetChange ? signedRupees(row.budgetChange) : "0"}</span>,
      align: "right",
      className: FIGURES,
    },
    { header: "Old start", cell: (row) => formatDay(row.from?.plannedStartDate), className: "whitespace-nowrap" },
    { header: "New start", cell: (row) => formatDay(row.to?.plannedStartDate), className: "whitespace-nowrap" },
    { header: "Old finish", cell: (row) => formatDay(row.from?.plannedEndDate), className: "whitespace-nowrap" },
    { header: "New finish", cell: (row) => formatDay(row.to?.plannedEndDate), className: "whitespace-nowrap" },
    {
      header: "Finish moved (days)",
      cell: (row) => signedDays(row.endShiftDays),
      align: "right",
      className: FIGURES,
    },
  ];

  return (
    <PlanPage
      title="Compare baselines"
      icon={GitCompareArrows}
      project={project}
      parents={[{ label: "Baseline", href: listHref }]}
      actions={
        <PmExportButton
          filename={`${project?.name ?? ""} ${nameOf(from)} against ${nameOf(to)}`}
          sheetName="Comparison"
          disabled={!rows.length}
          build={() => {
            const { columns: sheetColumns, rows: sheetRows } = comparisonSheet(nameOf(from), nameOf(to), {
              ...comparison,
              rows,
            });
            return { columns: sheetColumns, rows: sheetRows };
          }}
        />
      }
    >
      <section aria-label="Which baselines" className={PLAN_CARD}>
        <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] sm:gap-4">
          <BaselineSelect
            id="compare-from"
            label="Old plan"
            baselines={baselines}
            chosen={from}
            other={to}
            onChange={(id) => replaceQuery({ compare: id, with: to.id })}
          />
          <Button
            type="button"
            variant="outline"
            className="justify-self-start sm:justify-self-auto"
            onClick={() => replaceQuery({ compare: to.id, with: from.id })}
          >
            <ArrowLeftRight className="mr-2 h-4 w-4" aria-hidden="true" />
            Swap
          </Button>
          <BaselineSelect
            id="compare-to"
            label="New plan"
            baselines={baselines}
            chosen={to}
            other={from}
            onChange={(id) => replaceQuery({ compare: from.id, with: id })}
          />
        </div>
      </section>

      <PlanStrip label="What the change of plan comes to" className="sm:grid-cols-3 2xl:grid-cols-6">
        <PlanStat
          name="Old budget"
          value={formatINRCompact(comparison.fromTotal)}
          title={formatINR(comparison.fromTotal)}
          note={nameOf(from)}
        />
        <PlanStat
          name="New budget"
          value={formatINRCompact(comparison.toTotal)}
          title={formatINR(comparison.toTotal)}
          note={nameOf(to)}
        />
        <PlanStat
          name="Change in budget"
          value={`${budgetChange > 0 ? "+" : ""}${formatINRCompact(budgetChange)}`}
          title={formatINR(budgetChange)}
          note={
            budgetChange === 0
              ? "no change"
              : comparison.fromTotal > 0
                ? `${Math.abs((budgetChange / comparison.fromTotal) * 100).toFixed(2)}% ${budgetChange > 0 ? "more" : "less"}`
                : "the old plan had no budget"
          }
        />
        <PlanStat
          name="Old finish"
          value={oldFinish ? formatDay(oldFinish) : undefined}
          note={oldFinish ? undefined : "no line has a finish"}
        />
        <PlanStat
          name="New finish"
          value={newFinish ? formatDay(newFinish) : undefined}
          note={
            !newFinish
              ? "no line has a finish"
              : moved === undefined
                ? undefined
                : moved === 0
                  ? "the same day"
                  : `${Math.abs(moved).toLocaleString("en-IN")} ${Math.abs(moved) === 1 ? "day" : "days"} ${moved > 0 ? "later" : "earlier"}`
          }
        />
        <PlanStat
          name="Lines changed"
          value={comparison.changedCount.toLocaleString("en-IN")}
          note={`of ${comparison.rows.length.toLocaleString("en-IN")}`}
        />
      </PlanStrip>

      {oldBasis !== newBasis ? (
        <PlanNotes
          title="Before reading the figures"
          notes={[
            {
              key: "basis",
              tone: "warning",
              title: "The two are not priced the same way",
              detail: `${nameOf(from)} is at ${baselineValueBasisLabels[oldBasis].toLowerCase()} and ${nameOf(to)} at ${baselineValueBasisLabels[newBasis].toLowerCase()}, so part of the change in budget is the change of price.`,
            },
          ]}
        />
      ) : null}

      <PlannedCurveCard
        title="Both plans over time"
        lines={to.lines}
        label={nameOf(to)}
        other={{ label: nameOf(from), lines: from.lines }}
        today={today}
      />

      <section aria-label="Line by line" className="space-y-3">
        <FilterBar
          search={{ value: search, onChange: setSearch, placeholder: "Search scope or category" }}
          onClear={() => setSearch("")}
          actions={
            <Segmented
              label="Which lines"
              value={show}
              onChange={setShow}
              options={[
                { value: "changed", label: "What changed", count: comparison.changedCount },
                { value: "every", label: "Every line", count: comparison.rows.length },
              ]}
            />
          }
        />
        <PmDataList<BaselineCompareRow>
          rows={paging.rows}
          columns={columns}
          dense
          empty={
            search ? (
              <PmEmptyState
                icon={GitCompareArrows}
                title="No line matches"
                description="Change the search to see the others."
                action={
                  <Button type="button" variant="outline" onClick={() => setSearch("")}>
                    Clear
                  </Button>
                }
              />
            ) : (
              <PmEmptyState
                icon={GitCompareArrows}
                title="The two plans are the same"
                description="Every line has the same budget, dates and spread in both."
              />
            )
          }
          foot={
            <PmTableFoot
              left={rows.length === 1 ? "1 line" : `${rows.length.toLocaleString("en-IN")} lines`}
              right={`Change in budget ${shownChange > 0 ? "+" : ""}${formatINR(shownChange)}`}
            />
          }
        />
        <Pager {...paging.pager} />
      </section>
    </PlanPage>
  );
}

/** One of the two. The other one cannot be chosen again: a plan beside itself says nothing. */
function BaselineSelect({
  id,
  label,
  baselines,
  chosen,
  other,
  onChange,
}: {
  id: string;
  label: string;
  /** Oldest version first. */
  baselines: readonly ProjectBaseline[];
  chosen: ProjectBaseline;
  other: ProjectBaseline;
  onChange: (id: string) => void;
}) {
  const active = resolveActiveBaseline(baselines);
  return (
    <FieldFrame id={id} label={label} className="min-w-0">
      {() => (
        <Select value={chosen.id} onValueChange={onChange}>
          <SelectTrigger id={id} className="text-left">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {[...baselines].reverse().map((baseline) => (
              <SelectItem key={baseline.id} value={baseline.id} disabled={baseline.id === other.id}>
                {nameOf(baseline)} ({baseline.id === active?.id ? "in force" : baseline.status.toLowerCase()})
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    </FieldFrame>
  );
}
