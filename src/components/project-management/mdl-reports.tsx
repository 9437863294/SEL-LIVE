"use client";

/**
 * Design & Engineering › Reports — the Master Drawing List's dashboard over Project Management's MDL
 * register, laid out the way EPC document control reviews a drawing register:
 *
 *   1. Where the drawings stand, and how fast they move: two slim strips of figures.
 *   2. What needs somebody, one line each, opening the register on exactly those drawings.
 *   3. Trends: planned against actual submissions and approvals (S-curve), monthly throughput, the
 *      client's verdict per round, ageing, and progress per Scope 1 and Scope 2.
 *   4. The status summary: every Scope 1, Scope 2 and Category 1, downloadable.
 *
 * Figures count drawings — each sub-drawing, else the BOQ item itself — and come from the module's own
 * functions (`master-drawing-list/analytics.ts`) over the register read as drawing items
 * (`mdl-drawing-items.ts`). Nothing here writes.
 */

import { useMemo, type ReactNode } from "react";
import Link from "next/link";
import { Bar, BarChart, CartesianGrid, Cell, Legend, Line, LineChart, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { MDL_COLOURS, ScopeProgress, StatusSummary } from "@/components/master-drawing-list/progress-summary";
import { DprFindingsList, DprStat, DprStatStrip, type DprFinding } from "@/components/project-management/dpr/reports-parts";
import type { DrawingItemRow, DrawingUnitRow } from "@/components/project-management/mdl-drawing-details";
import type { ListPreset } from "@/components/project-management/mdl-drawing-list";
import { SectionHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { chartChrome } from "@/components/ui/chart";
import { useToast } from "@/hooks/use-toast";
import { dashboardStats, progressOf, progressSheet, progressTree } from "@/lib/master-drawing-list/analytics";
import { COURT_LABEL } from "@/lib/master-drawing-list/drawings";
import { formatMdlDate } from "@/lib/mdl";
import { PM_MDL_LEVELS, pmMdlFileName, toDrawingItems } from "@/lib/mdl-drawing-items";
import { attention, DUE_SOON_DAYS, unitLabel } from "@/lib/project-management-mdl-register";
import type { DrawingProject } from "@/lib/project-management-mdl-service";
import { exportWorkbook } from "@/lib/report-excel";
import { cn } from "@/lib/utils";

const C = MDL_COLOURS;
/** A drawing the client has had for longer than this is worth a call. */
const LONG_WITH_CLIENT = 30;

const number = (value: number) => value.toLocaleString("en-IN");
const plural = (value: number, noun: string) => `${number(value)} ${noun}${value === 1 ? "" : "s"}`;
const daysOf = (value: number | null) => (value === null ? "—" : plural(value, "day"));
const named = (unit: DrawingUnitRow) => (unit.sub && unit.item ? `${unitLabel(unit)}, ${unit.item}` : unitLabel(unit));

/** Whole days on average, of the drawings that have a date to count from. */
function averageWait(units: DrawingUnitRow[]): number | null {
  const days = units.flatMap((unit) => unit.court.days ?? []);
  return days.length ? Math.round(days.reduce((sum, value) => sum + value, 0) / days.length) : null;
}

function ChartCard({
  title,
  about,
  picture,
  className,
  children,
}: {
  title: string;
  about: string;
  /** What a chart shows, in words, for somebody who cannot see it. Left out where the body is text. */
  picture?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section className={cn("min-w-0 rounded-2xl border border-border/60 bg-card p-4 shadow-sm sm:p-5", className)}>
      <SectionHeader title={title} description={about} descriptionAs="info" />
      {picture ? (
        <div role="img" aria-label={picture}>
          {children}
        </div>
      ) : (
        children
      )}
    </section>
  );
}

const NothingToPlot = ({ children }: { children: ReactNode }) => (
  <p className="px-4 py-16 text-center text-sm text-muted-foreground">{children}</p>
);

export default function MdlReports({
  items,
  today,
  project,
  onShow,
  onShowPending,
}: {
  /** Every BOQ item on the register; the page shows something else while there is none. */
  items: DrawingItemRow[];
  /** 'YYYY-MM-DD' on the reader's calendar. */
  today: string;
  project: DrawingProject;
  /** Opens the register on some of its drawings. */
  onShow: (preset: ListPreset) => void;
  onShowPending: () => void;
}) {
  const { toast } = useToast();
  const { stats, tree, total, needs, submitted, plannedByNow } = useMemo(() => {
    const drawings = toDrawingItems(
      items.map((entry) => entry.row),
      project.id,
    );
    const units = items.flatMap((entry) => entry.units);
    return {
      // PM has no contract review periods to measure against, so "overdue at the client / with SEL"
      // are not shown rather than guessed.
      stats: dashboardStats(drawings, today),
      tree: progressTree(drawings, today),
      total: progressOf(drawings, today),
      needs: attention(items, today),
      submitted: units.filter(({ record }) => record?.firstSubmittedOn || record?.revisions?.some((round) => round.submissionDate)).length,
      plannedByNow: units.filter((unit) => unit.plannedStartDate && unit.plannedStartDate <= today).length,
    };
  }, [items, project.id, today]);

  const downloadSummary = async () => {
    try {
      await exportWorkbook(pmMdlFileName(project.projectName, today, "MDL-Summary"), [
        progressSheet(tree, total, { short: project.projectName }, PM_MDL_LEVELS),
      ]);
    } catch (error) {
      console.error("The drawing summary could not be downloaded:", error);
      toast({ variant: "destructive", title: "The file could not be made", description: "Please try again." });
    }
  };

  /* ── figures ── */

  const againstPlan = submitted - plannedByNow;
  const planNote = !plannedByNow
    ? ""
    : againstPlan < 0
      ? ` · ${number(-againstPlan)} behind plan`
      : againstPlan > 0
        ? ` · ${number(againstPlan)} ahead of plan`
        : " · on plan";
  const waitNote = (units: DrawingUnitRow[], nothing: string) => {
    const average = averageWait(units);
    return average === null ? nothing : `${plural(average, "day")} on average`;
  };

  /* ── what needs somebody ── */

  const show = (what: string, preset: ListPreset) => (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="h-9 shrink-0"
      aria-label={`Show the drawings ${what}`}
      onClick={() => onShow(preset)}
    >
      Show
    </Button>
  );
  const byWait = { key: "waiting", descending: true } as const;
  const longest = (unit: DrawingUnitRow) =>
    unit.court.days === null ? named(unit) : `Longest wait ${plural(unit.court.days, "day")}: ${named(unit)}`;
  const { overdue, withClient, withSel, unsent, dueSoon, fromVendor, toSubmit } = needs;
  const findings: DprFinding[] = [];
  if (overdue.length) {
    findings.push({
      key: "overdue",
      tone: "danger",
      title: `${plural(overdue.length, "drawing")} past the planned end`,
      detail: `Latest by ${plural(overdue[0].late ?? 0, "day")}: ${named(overdue[0])}`,
      action: show("past the planned end", { filters: { court: "overdue" }, sort: { key: "plannedEnd", descending: false } }),
    });
  }
  if (withSel.length) {
    findings.push({
      key: "sel",
      tone: "warning",
      title: `${plural(withSel.length, "drawing")} back from the client to revise`,
      detail: longest(withSel[0]),
      action: show("back from the client", { filters: { court: "sel" }, sort: byWait }),
    });
  }
  if (withClient.length) {
    findings.push({
      key: "client",
      tone: (withClient[0].court.days ?? 0) > LONG_WITH_CLIENT ? "warning" : "info",
      title: `${plural(withClient.length, "drawing")} waiting for the client`,
      detail: longest(withClient[0]),
      action: show("waiting for the client", { filters: { court: "client" }, sort: byWait }),
    });
  }
  if (unsent.length) {
    findings.push({
      key: "unsent",
      tone: "warning",
      title: `${plural(unsent.length, "drawing")} not submitted on the planned date`,
      detail: `Planned for ${formatMdlDate(unsent[0].plannedStartDate)}: ${named(unsent[0])}`,
      action: show("not submitted yet, by planned start", {
        filters: { court: "not_started" },
        sort: { key: "plannedStart", descending: false },
      }),
    });
  }
  if (fromVendor.length) {
    findings.push({
      key: "vendor",
      tone: "warning",
      title: `${plural(fromVendor.length, "drawing")} owed by the vendor`,
      detail: "On a purchase order, and not collected yet",
      action: (
        <Button asChild variant="outline" size="sm" className="h-9 shrink-0">
          <Link
            href={`/project-management/drawing?project=${encodeURIComponent(project.id)}`}
            aria-label="Open the drawings owed by the vendor"
          >
            Open
          </Link>
        </Button>
      ),
    });
  }
  if (toSubmit.length) {
    findings.push({
      key: "submit",
      tone: "info",
      title: `${plural(toSubmit.length, "drawing")} in from the vendor`,
      detail: `To check and submit to the client: ${named(toSubmit[0])}`,
      action: show("in from the vendor", { filters: { stage: "Ready for Review" } }),
    });
  }
  if (dueSoon.length) {
    findings.push({
      key: "soon",
      tone: "info",
      title: `${plural(dueSoon.length, "drawing")} due in the next ${DUE_SOON_DAYS} days`,
      detail: `Next on ${formatMdlDate(dueSoon[0].date)}: ${named(dueSoon[0].unit)}`,
      action: (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-9 shrink-0"
          aria-label="Open the pending drawings, by planned end"
          onClick={onShowPending}
        >
          Show
        </Button>
      ),
    });
  }

  /* ── charts ── */

  // Months that have not come yet have no actual figure. As NaN they would be read out in the tooltip.
  const actual = (value: number) => (Number.isNaN(value) ? null : value);
  const curve = stats.sCurve.map((point) => ({
    ...point,
    actualSubmission: actual(point.actualSubmission),
    actualApproval: actual(point.actualApproval),
  }));
  const hasCurve = curve.some((point) => point.plannedSubmission || point.plannedApproval || point.actualSubmission);
  const courts = [
    { name: COURT_LABEL.closed, value: stats.courts.closed, fill: C.approved },
    { name: COURT_LABEL.client, value: stats.courts.client, fill: C.client },
    { name: COURT_LABEL.sel, value: stats.courts.sel, fill: C.sel },
    { name: COURT_LABEL.not_started, value: stats.courts.not_started, fill: C.notStarted },
  ].filter((entry) => entry.value > 0);
  const mostWaiting = Math.max(1, ...stats.ageing.flatMap((band) => [band.client, band.sel]));

  return (
    <div className="space-y-4">
      <DprStatStrip label="Where the drawings stand" columns={8}>
        <DprStat label="Drawings" value={number(stats.units)} detail={`In ${plural(stats.items, "BOQ item")}`} accent={C.submission} />
        <DprStat label="Submitted" value={number(submitted)} detail={`${stats.submittedPct}%${planNote}`} accent={C.submission} />
        <DprStat label={COURT_LABEL.closed} value={number(stats.courts.closed)} detail={`${stats.approvedPct}%`} accent={C.approved} />
        <DprStat
          label={COURT_LABEL.client}
          value={number(stats.courts.client)}
          detail={waitNote(withClient, "None waiting")}
          accent={C.client}
        />
        <DprStat label={COURT_LABEL.sel} value={number(stats.courts.sel)} detail={waitNote(withSel, "None to revise")} accent={C.sel} />
        <DprStat
          label={COURT_LABEL.not_started}
          value={number(stats.courts.not_started)}
          detail={unsent.length ? `${number(unsent.length)} past the planned date` : "None late"}
          accent={C.notStarted}
        />
        <DprStat
          label="Overdue"
          value={number(stats.overdue)}
          detail="Past the planned end"
          accent={C.rejected}
          valueClassName={stats.overdue ? "text-rose-600" : undefined}
        />
        <DprStat
          label="Awaiting vendor"
          value={number(fromVendor.length)}
          detail={`${number(toSubmit.length)} in, to submit`}
          accent={C.resubmit}
        />
      </DprStatStrip>

      <DprStatStrip label="How fast they move" columns={4}>
        <DprStat label="Client turnaround" value={daysOf(stats.avgClientDays)} detail="Average per round" accent={C.client} />
        <DprStat label="SEL resubmission" value={daysOf(stats.avgSelDays)} detail="From comments to the next round" accent={C.sel} />
        <DprStat
          label="First-time approval"
          value={stats.firstTime.pct === null ? "—" : `${stats.firstTime.pct}%`}
          detail={`${number(stats.firstTime.atFirst)} of ${number(stats.firstTime.approved)} at R0`}
          accent={C.approved}
        />
        <DprStat label="Rounds to approval" value={stats.avgRounds ?? "—"} detail="Submissions on average" accent={C.notStarted} />
      </DprStatStrip>

      <DprFindingsList
        title="Needs attention"
        info="Drawings that are late or waiting, and for whom. Show opens the register on them, the one that needs it most first."
        findings={findings}
        empty="Nothing is late, waiting or due soon."
      />

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <ChartCard
          title="Planned vs actual"
          about="Submissions and approvals added up month by month. The planned lines are dashed; a drawing is planned to be submitted on its planned start and approved on its planned end."
          picture="Line chart of planned and actual submissions and approvals, added up by month."
          className="xl:col-span-2"
        >
          {hasCurve ? (
            <div className="h-72">
              <ResponsiveContainer>
                <LineChart data={curve} margin={{ top: 8, right: 12, left: -8, bottom: 0 }}>
                  <CartesianGrid stroke={chartChrome.grid} strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="label" stroke={chartChrome.axis} tick={{ fontSize: 11 }} interval="preserveStartEnd" minTickGap={16} />
                  <YAxis stroke={chartChrome.axis} tick={{ fontSize: 11 }} allowDecimals={false} />
                  <Tooltip {...chartChrome.tooltip} />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Line legendType="plainline" name="Planned submission" dataKey="plannedSubmission" stroke={C.submission} strokeWidth={2} strokeDasharray="5 4" dot={false} />
                  <Line legendType="plainline" name="Submitted" dataKey="actualSubmission" stroke={C.submission} strokeWidth={2.5} dot={false} connectNulls={false} />
                  <Line legendType="plainline" name="Planned approval" dataKey="plannedApproval" stroke={C.approved} strokeWidth={2} strokeDasharray="5 4" dot={false} />
                  <Line legendType="plainline" name="Approved" dataKey="actualApproval" stroke={C.approved} strokeWidth={2.5} dot={false} connectNulls={false} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <NothingToPlot>Set planned dates or record submissions and the curve is drawn here.</NothingToPlot>
          )}
        </ChartCard>
        <ChartCard
          title="Ball in court"
          about="Who has to act next on each drawing."
          picture={`Ring chart: ${courts.map(({ name, value }) => `${name} ${value}`).join(", ")}.`}
        >
          <div className="h-72">
            <ResponsiveContainer>
              <PieChart>
                <Pie data={courts} dataKey="value" nameKey="name" innerRadius={58} outerRadius={92} paddingAngle={2} stroke={chartChrome.surface}>
                  {courts.map((entry) => (
                    <Cell key={entry.name} fill={entry.fill} />
                  ))}
                </Pie>
                <Tooltip {...chartChrome.tooltip} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
              </PieChart>
            </ResponsiveContainer>
          </div>
        </ChartCard>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <ChartCard
          title="Monthly throughput"
          about="Rounds submitted, comments received and approvals, for the last twelve months with any."
          picture="Bar chart of rounds submitted, comments received and approvals by month."
        >
          <div className="h-64">
            <ResponsiveContainer>
              <BarChart data={stats.monthly} margin={{ top: 8, right: 8, left: -12, bottom: 0 }} barGap={2}>
                <CartesianGrid stroke={chartChrome.grid} strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="label" stroke={chartChrome.axis} tick={{ fontSize: 11 }} />
                <YAxis stroke={chartChrome.axis} tick={{ fontSize: 11 }} allowDecimals={false} />
                <Tooltip cursor={chartChrome.cursor} {...chartChrome.tooltip} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Bar name="Submitted" dataKey="submitted" fill={C.submission} radius={[4, 4, 0, 0]} />
                <Bar name="Comments" dataKey="comments" fill={C.sel} radius={[4, 4, 0, 0]} />
                <Bar name="Approved" dataKey="approved" fill={C.approved} radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </ChartCard>
        <ChartCard
          title="Client verdict per round"
          about="How each round came back from the client."
          picture="Stacked bar chart of the client's answer to each revision round."
        >
          {stats.outcomes.length ? (
            <div className="h-64">
              <ResponsiveContainer>
                <BarChart data={stats.outcomes} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
                  <CartesianGrid stroke={chartChrome.grid} strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="round" stroke={chartChrome.axis} tick={{ fontSize: 11 }} />
                  <YAxis stroke={chartChrome.axis} tick={{ fontSize: 11 }} allowDecimals={false} />
                  <Tooltip cursor={chartChrome.cursor} {...chartChrome.tooltip} />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Bar name="Approved" dataKey="approved" stackId="v" fill={C.approved} />
                  <Bar name="Approved with Comments" dataKey="approvedWithComments" stackId="v" fill={C.withComments} />
                  <Bar name="Resubmission Required" dataKey="resubmission" stackId="v" fill={C.resubmit} />
                  <Bar name="Rejected" dataKey="rejected" stackId="v" fill={C.rejected} />
                  <Bar name="Under Review" dataKey="underReview" stackId="v" fill={C.review} radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <NothingToPlot>No round has been submitted yet.</NothingToPlot>
          )}
        </ChartCard>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <ChartCard title="Ageing" about="How long the open drawings have waited, with the client and with SEL.">
          <div className="space-y-2.5">
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground" aria-hidden="true">
              {[
                { name: COURT_LABEL.client, fill: C.client },
                { name: COURT_LABEL.sel, fill: C.sel },
              ].map(({ name, fill }) => (
                <span key={name} className="flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: fill }} /> {name}
                </span>
              ))}
            </div>
            {stats.ageing.map((band) => (
              <div key={band.band} className="grid grid-cols-[4.5rem,1fr] items-center gap-x-3 gap-y-1 text-xs">
                <span className="row-span-2 text-muted-foreground">{band.band}</span>
                {(["client", "sel"] as const).map((side) => (
                  <span key={side} className="flex items-center gap-2" title={`${COURT_LABEL[side]}, ${band.band}: ${band[side]}`}>
                    <span className="sr-only">{COURT_LABEL[side]}</span>
                    <span className="h-2 flex-1 overflow-hidden rounded-r-[4px] bg-muted" aria-hidden="true">
                      <span
                        className="block h-2 rounded-r-[4px]"
                        style={{ width: `${(band[side] / mostWaiting) * 100}%`, backgroundColor: C[side] }}
                      />
                    </span>
                    <span className="w-7 text-right tabular-nums text-foreground">{number(band[side])}</span>
                  </span>
                ))}
              </div>
            ))}
          </div>
        </ChartCard>
        <ChartCard
          title={`Progress by ${PM_MDL_LEVELS.scope} and ${PM_MDL_LEVELS.schedule}`}
          about={`Each ${PM_MDL_LEVELS.scope}, then its ${PM_MDL_LEVELS.schedule} lines: approved, with the client, with SEL and not submitted.`}
        >
          <ScopeProgress tree={tree} />
        </ChartCard>
      </div>

      <StatusSummary tree={tree} total={total} levels={PM_MDL_LEVELS} onDownload={() => void downloadSummary()} />
    </div>
  );
}
