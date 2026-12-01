"use client";

/**
 * The reports hub (§21), on the Daily Progress reports' layout: a violet band carrying Generate
 * report, a search over the reports and one chip per group; four headline figures; then a card per
 * group — Executive reports answer "where are we", Activity reports "how is one activity doing",
 * Photo reports are what goes to a client, and Exception reports are what somebody has to act on
 * today.
 *
 * The list is the open project's own (`towerReports()`): an activity report for each of its
 * activities and a Pending report for each activity that follows another, so a project that adds or
 * switches off an activity sees its reports follow. Exception cards carry their live count
 * (`towerReportCount`), worked out the same way whatever the activities are called.
 */

import { useMemo, useState } from "react";
import {
  AlertTriangle,
  BarChart3,
  FileOutput,
  ImageOff,
  ListTree,
  Search,
  TrendingUp,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { towerProgressHref } from "@/lib/project-management-tower-progress";
import {
  TOWER_REPORT_GROUPS,
  towerReportCount,
  towerReports,
  type TowerReportGroup,
} from "@/lib/project-management-tower-reports";
import { useTowerProgress } from "@/components/project-management/tower-progress/tower-progress-provider";
import { GenerateReportDialog } from "@/components/project-management/tower-progress/generate-report-dialog";
import {
  HERO_PRIMARY_BUTTON,
  HERO_SEARCH_INPUT,
  TowerProgressGuard,
  TowerProgressHero,
  TowerProgressShell,
} from "@/components/project-management/tower-progress/tower-progress-ui";
import {
  REPORT_GROUP_META,
  ReportCardLink,
} from "@/components/project-management/tower-progress/reports-parts";
import {
  DprFigureRow,
  DprFigureTile,
  DprReportCard,
  DprReportPill,
} from "@/components/project-management/dpr/reports-parts";
import { InfoTip } from "@/components/shared/info-tip";

export default function ReportsHubPage() {
  const { permissions } = useTowerProgress();
  return (
    <TowerProgressGuard requires={permissions.viewReports} requiresLabel="Tower Progress reports">
      <ReportsHub />
    </TowerProgressGuard>
  );
}

type GroupFilter = TowerReportGroup | "All";

function ReportsHub() {
  const { mappingId, towers, updates, settings, summary } = useTowerProgress();
  const [isGenerateOpen, setIsGenerateOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [groupFilter, setGroupFilter] = useState<GroupFilter>("All");

  // The project's reports; `settings` is the dependency that changes when its activity list does.
  const reports = useMemo(() => towerReports(), [settings]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Live counts on the exception cards, so the hub says where the work is rather than just listing
   *  report names. A zero is worth showing too — it is the answer. */
  const counts = useMemo(() => {
    const today = new Date();
    return new Map(
      reports.map((report) => [report.id, towerReportCount(report, towers, settings, today)] as const),
    );
  }, [reports, towers, settings]);

  const query = search.trim().toLowerCase();
  const visible = reports.filter(
    (report) =>
      (groupFilter === "All" || report.group === groupFilter) &&
      (!query ||
        report.title.toLowerCase().includes(query) ||
        report.description.toLowerCase().includes(query)),
  );

  const delayed = counts.get("delayed") ?? 0;
  const missingEvidence = counts.get("missing-evidence") ?? 0;
  const pendingVerification = updates.filter((update) => update.verificationState === "Pending").length;

  return (
    <TowerProgressShell>
      <TowerProgressHero
        title="Reports"
        icon={BarChart3}
        band="violet"
        actions={
          <Button className={HERO_PRIMARY_BUTTON} onClick={() => setIsGenerateOpen(true)}>
            <FileOutput className="mr-2 h-4 w-4" />
            Generate report
          </Button>
        }
      >
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-3">
          <div className="relative min-w-0 sm:w-72">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-white/80"
              aria-hidden="true"
            />
            <Input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Find a report"
              aria-label="Find a report"
              className={HERO_SEARCH_INPUT}
            />
          </div>
          {/* One row of chips that scrolls sideways on a phone; wraps from sm. */}
          <div
            className="no-scrollbar -mx-3 flex gap-1.5 overflow-x-auto px-3 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0"
            role="group"
            aria-label="Report groups"
          >
            {(["All", ...TOWER_REPORT_GROUPS] as GroupFilter[]).map((group) => {
              const selected = group === groupFilter;
              const count =
                group === "All" ? reports.length : reports.filter((report) => report.group === group).length;
              return (
                <button
                  key={group}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => setGroupFilter(group)}
                  className={cn(
                    "flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[11px] border px-2.5 py-1 text-[13px] font-bold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white sm:rounded-[13px] sm:px-3 sm:py-1.5",
                    selected
                      ? "border-white bg-white text-slate-900 shadow-lg"
                      : "border-white/25 bg-white/10 text-white hover:bg-white/20",
                  )}
                >
                  {group}
                  <span className={cn("tabular-nums", selected ? "text-slate-500" : "text-white/70")}>{count}</span>
                </button>
              );
            })}
          </div>
        </div>
      </TowerProgressHero>

      <DprFigureRow>
        <DprFigureTile
          icon={ListTree}
          colours={["#f97316", "#c2410c"]}
          label="Towers"
          value={summary.totalTowers}
          detail={`${summary.totalSpans} spans`}
        />
        <DprFigureTile
          icon={TrendingUp}
          colours={["#8b5cf6", "#6d28d9"]}
          label="Overall progress"
          value={`${summary.overallProgressPct}%`}
          detail={`${summary.fullyCompletedTowers} towers fully complete`}
        />
        <DprFigureTile
          icon={AlertTriangle}
          colours={["#f59e0b", "#b45309"]}
          label="Delayed"
          value={delayed}
          detail={`Past plan or stalled ${settings.delayThresholdDays}+ days`}
          alert={delayed > 0 ? "warning" : undefined}
        />
        <DprFigureTile
          icon={ImageOff}
          colours={["#f43f5e", "#be123c"]}
          label="No photo evidence"
          value={missingEvidence}
          detail={pendingVerification ? `${pendingVerification} updates awaiting verification` : "Completions short of photographs"}
          alert={missingEvidence > 0 ? "danger" : undefined}
        />
      </DprFigureRow>

      {TOWER_REPORT_GROUPS.map((group) => {
        const groupReports = visible.filter((report) => report.group === group);
        if (!groupReports.length) return null;
        const meta = REPORT_GROUP_META[group];
        return (
          <DprReportCard
            key={group}
            icon={meta.icon}
            colours={meta.colours}
            title={`${meta.label} reports`}
            subtitle={meta.blurb}
            aside={
              <>
                {group === "Photo" ? (
                  <InfoTip label="About photo reports">
                    Photographs carry the project watermark, and{" "}
                    {settings.clientReportsRequireApprovedPhotos ? "only verified" : "all recorded"} photographs
                    appear in client-facing reports. Every report can be filtered by section, tower type,
                    contractor, status and tower range, then printed to PDF or exported to Excel.
                  </InfoTip>
                ) : null}
                <DprReportPill tone="neutral">
                  {groupReports.length} report{groupReports.length === 1 ? "" : "s"}
                </DprReportPill>
              </>
            }
          >
            <div className="grid grid-cols-1 gap-2.5 p-3 sm:grid-cols-2 sm:p-4 xl:grid-cols-3">
              {groupReports.map((report) => (
                <ReportCardLink
                  key={report.id}
                  report={report}
                  href={towerProgressHref(mappingId, `reports/${report.id}`)}
                  count={counts.get(report.id)}
                />
              ))}
            </div>
          </DprReportCard>
        );
      })}

      {!visible.length ? (
        <p className="rounded-2xl border border-dashed p-8 text-center text-sm text-muted-foreground">
          No report matches “{search.trim()}”.
        </p>
      ) : null}

      <GenerateReportDialog open={isGenerateOpen} onOpenChange={setIsGenerateOpen} />
    </TowerProgressShell>
  );
}
