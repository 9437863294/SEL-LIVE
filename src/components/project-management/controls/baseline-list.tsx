"use client";

/**
 * The project's baselines: the plan in force and how far it has moved from the first one and from
 * the tender, then every baseline there has been.
 */

import { useMemo, useState } from "react";
import Link from "next/link";
import { GitCompareArrows, Layers, Plus } from "lucide-react";
import { PlannedCurveCard } from "@/components/project-management/controls/baseline-curve-chart";
import type { BaselineData } from "@/components/project-management/controls/baseline-data";
import {
  BaselineStatusBadge,
  FIGURES,
  PlanNotes,
  PlanPage,
  PlanStat,
  PlanStrip,
  rupees,
} from "@/components/project-management/controls/baseline-frame";
import { controlsHref, formatDay } from "@/components/project-management/controls/controls-ui";
import { PmExportButton } from "@/components/project-management/pm-export-button";
import { PmStateCard } from "@/components/project-management/pm-page-states";
import {
  PmDataList,
  PmEmptyState,
  PmTableFoot,
  type PmListColumn,
} from "@/components/project-management/pm-shell";
import { usePaging } from "@/components/project-management/use-paging";
import { CellLink } from "@/components/shared/data-list";
import { FilterBar } from "@/components/shared/filter-bar";
import { Pager } from "@/components/shared/pager";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { formatINR, formatINRCompact } from "@/lib/bill-tracking/money";
import {
  BASELINE_STATUSES,
  baselineWindow,
  compareBaselines,
  computeBaselinePlannedValue,
  resolveActiveBaseline,
  resolveOriginalBaseline,
  resolveTenderBaseline,
  type ProjectBaseline,
} from "@/lib/project-control-baseline";
import { BASELINE_TYPE_NAMES, baselineRows, type BaselineFilters } from "@/lib/project-control-baseline-form";
import { baselineListSheet } from "@/lib/project-control-export";

const NO_FILTERS: BaselineFilters = { search: "", status: "all" };

const nameOf = (baseline: ProjectBaseline): string => baseline.label || baseline.type;
const budgetOf = (baseline: ProjectBaseline): number =>
  baseline.lines.reduce((sum, line) => sum + line.budgetValue, 0);

export function BaselineList({ data, today, onNew }: { data: BaselineData; today: string; onNew: () => void }) {
  const { project, rights, baselines } = data;
  const mappingId = project?.mappingId ?? "";
  const hrefOf = (baseline: ProjectBaseline) => controlsHref("baseline", mappingId, { baseline: baseline.id });

  const [filters, setFilters] = useState<BaselineFilters>(NO_FILTERS);
  const rows = useMemo(() => baselineRows(baselines, filters), [baselines, filters]);
  const paging = usePaging(rows);
  const isFiltered = filters.search !== "" || filters.status !== "all";
  const active = resolveActiveBaseline(baselines);
  const drafts = baselines.filter((baseline) => baseline.status === "Draft");
  const draft = drafts.at(-1);

  const columns: Array<PmListColumn<ProjectBaseline>> = [
    {
      header: "Name",
      cell: (baseline) => (
        <CellLink href={hrefOf(baseline)} className="font-semibold text-primary hover:underline">
          {nameOf(baseline)}
        </CellLink>
      ),
      mobile: "title",
      className: "min-w-[12rem]",
    },
    {
      header: "Status",
      cell: (baseline) => <BaselineStatusBadge baseline={baseline} isActive={baseline.id === active?.id} />,
      mobile: "aside",
    },
    { header: "Kind", cell: (baseline) => BASELINE_TYPE_NAMES[baseline.type], className: "whitespace-nowrap" },
    { header: "Version", cell: (baseline) => baseline.version, align: "right", className: "tabular-nums" },
    {
      header: "Budget (₹)",
      cell: (baseline) => rupees(budgetOf(baseline)),
      align: "right",
      className: FIGURES,
    },
    {
      header: "Planned finish",
      cell: (baseline) => formatDay(baselineWindow(baseline.lines).endDate),
      className: "whitespace-nowrap",
    },
    { header: "In force from", cell: (baseline) => formatDay(baseline.effectiveFrom), className: "whitespace-nowrap" },
    { header: "Approved on", cell: (baseline) => formatDay(baseline.approvedOn), className: "whitespace-nowrap" },
    { header: "Approved by", cell: (baseline) => baseline.approvedByName || "—" },
  ];

  const newButton = rights.create ? (
    <Button type="button" onClick={onNew}>
      <Plus className="mr-2 h-4 w-4" aria-hidden="true" />
      New baseline
    </Button>
  ) : null;

  return (
    <PlanPage
      title="Baseline"
      icon={Layers}
      project={project}
      actions={
        baselines.length ? (
          <>
            {newButton}
            {baselines.length > 1 ? (
              <Button asChild variant="outline">
                <Link href={controlsHref("baseline", mappingId, { compare: "auto" })}>
                  <GitCompareArrows className="mr-2 h-4 w-4" aria-hidden="true" />
                  Compare
                </Link>
              </Button>
            ) : null}
            <PmExportButton
              filename={`${project?.name ?? ""} baselines`}
              sheetName="Baselines"
              disabled={!rows.length}
              build={() => {
                const { columns: sheetColumns, rows: sheetRows } = baselineListSheet(rows);
                return { columns: sheetColumns, rows: sheetRows };
              }}
            />
          </>
        ) : null
      }
    >
      {!baselines.length ? (
        <PmStateCard
          icon={Layers}
          title="No baseline yet"
          text="A baseline is the plan the project is held to: what each part of the work should cost, and when it should be done. Planned value and earned value are both measured against it."
          action={
            newButton ?? (
              <p className="text-sm text-muted-foreground">Somebody with the right to create baselines can start one.</p>
            )
          }
        />
      ) : active ? (
        <InForce active={active} baselines={baselines} today={today} href={hrefOf(active)} />
      ) : (
        <PlanNotes
          title="No plan is in force"
          notes={[
            {
              key: "none",
              tone: "warning",
              title: "Nothing can be measured against a plan yet",
              detail: draft
                ? `Planned and earned value start once a baseline is approved. ${nameOf(draft)} is still a draft.`
                : "Planned and earned value start once a baseline is approved.",
              action: draft ? (
                <Button asChild variant="outline" size="sm" className="min-h-9">
                  <Link href={hrefOf(draft)}>Open the draft</Link>
                </Button>
              ) : undefined,
            },
          ]}
        />
      )}

      {baselines.length ? (
        <section aria-label="All baselines" className="space-y-3">
          <FilterBar
            search={{
              value: filters.search,
              onChange: (search) => setFilters((state) => ({ ...state, search })),
              placeholder: "Search baselines",
            }}
            activeCount={filters.status !== "all" ? 1 : 0}
            onClear={() => setFilters(NO_FILTERS)}
            summary={
              isFiltered
                ? `${rows.length.toLocaleString("en-IN")} of ${baselines.length.toLocaleString("en-IN")} baselines`
                : undefined
            }
          >
            <Select
              value={filters.status}
              onValueChange={(status) =>
                setFilters((state) => ({ ...state, status: status as BaselineFilters["status"] }))
              }
            >
              <SelectTrigger aria-label="Status" className="text-left">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Every status</SelectItem>
                {BASELINE_STATUSES.map((status) => (
                  <SelectItem key={status} value={status}>
                    {status}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FilterBar>
          <PmDataList<ProjectBaseline>
            rows={paging.rows}
            columns={columns}
            cardHref={hrefOf}
            dense
            empty={
              <PmEmptyState
                icon={Layers}
                title="No baseline matches"
                description="Change the search or the status to see the others."
                action={
                  <Button type="button" variant="outline" onClick={() => setFilters(NO_FILTERS)}>
                    Clear
                  </Button>
                }
              />
            }
            foot={
              <PmTableFoot
                left={rows.length === 1 ? "1 baseline" : `${rows.length.toLocaleString("en-IN")} baselines`}
                right={drafts.length ? `${drafts.length.toLocaleString("en-IN")} still ${drafts.length === 1 ? "a draft" : "drafts"}` : undefined}
              />
            }
          />
          <Pager {...paging.pager} />
        </section>
      ) : null}
    </PlanPage>
  );
}

const inDays = (days: number, than: string): string =>
  days === 0
    ? `the same as ${than}`
    : `${Math.abs(days).toLocaleString("en-IN")} ${Math.abs(days) === 1 ? "day" : "days"} ${days > 0 ? "later" : "earlier"} than ${than}`;

/** The plan in force, against what was first agreed and what was bid. */
function InForce({
  active,
  baselines,
  today,
  href,
}: {
  active: ProjectBaseline;
  /** Oldest version first. */
  baselines: readonly ProjectBaseline[];
  today: string;
  href: string;
}) {
  const planned = useMemo(() => computeBaselinePlannedValue(active.lines, today), [active, today]);
  const { endDate } = baselineWindow(active.lines);
  const first = resolveOriginalBaseline(baselines);
  const original = first && first.id !== active.id ? first : null;
  const sinceFirst = useMemo(() => (original ? compareBaselines(original, active) : null), [active, original]);
  // The latest of them: a bid can be revised before it is won.
  const tender = resolveTenderBaseline([...baselines].reverse().filter((baseline) => baseline.status === "Approved"));
  const overFirst = sinceFirst ? sinceFirst.toTotal - sinceFirst.fromTotal : 0;
  const overTender = tender ? planned.bac - budgetOf(tender) : 0;
  const signed = (amount: number) => `${amount > 0 ? "+" : ""}${formatINRCompact(amount)}`;

  return (
    <>
      <PlanStrip label="The plan in force" className="sm:grid-cols-3 2xl:grid-cols-6">
        <PlanStat
          name="Plan in force"
          value={
            <Link href={href} className="hover:underline">
              {nameOf(active)}
            </Link>
          }
          title={nameOf(active)}
          note={active.effectiveFrom ? `from ${formatDay(active.effectiveFrom)}` : undefined}
        />
        <PlanStat
          name="Total budget"
          about="Everything in the plan added up. It is what the whole project should cost."
          value={formatINRCompact(planned.bac)}
          title={formatINR(planned.bac)}
          note={`${active.lines.length.toLocaleString("en-IN")} ${active.lines.length === 1 ? "line" : "lines"}`}
        />
        <PlanStat
          name="Planned by today"
          about="How much of the budget should be done by today if everything went to plan."
          value={`${planned.plannedPct.toFixed(2)}%`}
          note={formatINRCompact(planned.pv)}
        />
        <PlanStat
          name="Planned finish"
          value={endDate ? formatDay(endDate) : undefined}
          note={
            sinceFirst?.finishShiftDays !== undefined
              ? inDays(sinceFirst.finishShiftDays, "the first plan")
              : endDate
                ? "the last line to finish"
                : "no line has a finish"
          }
        />
        <PlanStat
          name="Against the first plan"
          about="How much the budget has moved since the first plan that was approved for this project."
          value={original ? signed(overFirst) : undefined}
          title={original ? formatINR(overFirst) : undefined}
          note={original ? nameOf(original) : "this is the first plan"}
        />
        <PlanStat
          name="Against the tender"
          about="How the budget compares with the price at the time of the bid. It needs a baseline of the kind Tender price."
          value={tender ? signed(overTender) : undefined}
          title={tender ? formatINR(overTender) : undefined}
          note={tender ? nameOf(tender) : "no tender price is kept"}
        />
      </PlanStrip>
      <PlannedCurveCard
        title="The plan in force over time"
        lines={active.lines}
        label={nameOf(active)}
        other={original ? { label: `${nameOf(original)}, the first plan`, lines: original.lines } : null}
        today={today}
      />
    </>
  );
}
