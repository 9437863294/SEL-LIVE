"use client";

/**
 * The report engine.
 *
 * One route serves every report. The registry in project-management-tower-reports.ts says what a
 * report is and which renderer it uses — and, since activities are configured per project, which
 * activity reports exist — while this page supplies the band, the filter bar, the export and the
 * print link. That is why `/reports/tower-status`, `/reports/foundation` and
 * `/reports/missing-evidence` read as their own URLs while sharing one implementation.
 *
 * Laid out like the Daily Progress reports: a violet band (sky for the map) carrying the report's
 * title, Print / PDF and Excel, and chips for what is in scope; the report itself in one card under
 * its filter bar. What the report answers sits behind the (i) on the band.
 */

import { useMemo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Camera, FileSpreadsheet, ListTree, Loader2, Printer, SearchX } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { exportWorkbook } from "@/lib/report-excel";
import { towerProgressHref } from "@/lib/project-management-tower-progress";
import { filterTowers, towerReportById } from "@/lib/project-management-tower-reports";
import { useTowerProgress } from "@/components/project-management/tower-progress/tower-progress-provider";
import {
  ReportFilterBar,
  useReportFilters,
} from "@/components/project-management/tower-progress/report-filter-bar";
import {
  TowerReportBody,
  reportExcelSheets,
  type ReportContext,
} from "@/components/project-management/tower-progress/report-views";
import {
  HERO_PRIMARY_BUTTON,
  HERO_SECONDARY_BUTTON,
  TowerProgressGuard,
  TowerProgressHero,
  TowerProgressShell,
} from "@/components/project-management/tower-progress/tower-progress-ui";
import {
  BandChip,
  REPORT_GROUP_META,
  reportIcon,
} from "@/components/project-management/tower-progress/reports-parts";
import { DprReportZero } from "@/components/project-management/dpr/reports-parts";
import { InfoTip } from "@/components/shared/info-tip";
import { TableCard } from "@/components/shared/table-card";

export default function TowerReportPage() {
  const { permissions } = useTowerProgress();
  return (
    <TowerProgressGuard requires={permissions.viewReports} requiresLabel="Tower Progress reports">
      <ReportScreen />
    </TowerProgressGuard>
  );
}

function ReportScreen() {
  const params = useParams();
  const reportId = String(params?.reportId ?? "");
  const { mappingId, project, towers, updates, settings, permissions } = useTowerProgress();
  // Read per render: the registry follows the project's activities, refilled when settings load.
  const definition = useMemo(() => towerReportById(reportId), [reportId, settings]); // eslint-disable-line react-hooks/exhaustive-deps
  const filterState = useReportFilters();
  const { toast } = useToast();
  const [isExporting, setIsExporting] = useState(false);
  const reportsHref = towerProgressHref(mappingId, "reports");

  const filtered = useMemo(
    () =>
      definition
        ? filterTowers(towers, filterState.filters, definition.activity)
        : [],
    [towers, filterState.filters, definition],
  );

  const ctx: ReportContext | null = useMemo(
    () =>
      definition
        ? {
            definition,
            include: filterState.include,
            towers: filtered,
            allTowers: towers,
            updates,
            settings,
            filters: filterState.filters,
            dateKey: filterState.dateKey,
            weekStart: filterState.weekStart,
            monthKey: filterState.monthKey,
            mappingId,
            projectName: project?.projectName ?? "",
          }
        : null,
    [
      definition,
      filtered,
      towers,
      updates,
      settings,
      filterState.filters,
      filterState.include,
      filterState.dateKey,
      filterState.weekStart,
      filterState.monthKey,
      mappingId,
      project?.projectName,
    ],
  );

  if (!definition) {
    return (
      <TowerProgressShell>
        <TowerProgressHero
          title="Report not found"
          icon={SearchX}
          band="violet"
          backTo={reportsHref}
          crumbs={[{ label: "Reports", href: reportsHref }]}
        />
        <div className="overflow-hidden rounded-2xl border border-border/60 bg-card shadow-sm">
          <DprReportZero
            icon={SearchX}
            colours={["#8b5cf6", "#6d28d9"]}
            glow={["rgba(139, 92, 246, 0.25)", "rgba(14, 116, 144, 0.2)"]}
            title={`“${reportId}” is not one of this project's reports`}
            text="An activity's reports go when the activity is switched off in Settings. Pick a report from the list."
          />
          <div className="flex justify-center pb-6">
            <Button asChild>
              <Link href={reportsHref}>Back to reports</Link>
            </Button>
          </div>
        </div>
      </TowerProgressShell>
    );
  }

  const handleExport = async () => {
    if (!ctx) return;
    setIsExporting(true);
    try {
      const sheets = reportExcelSheets(ctx);
      if (!sheets.some((sheet) => sheet.rows.length)) {
        toast({ title: "Nothing to export", description: "This report has no rows in scope." });
        return;
      }
      await exportWorkbook(
        `${definition.id}-${project?.projectName ?? "project"}.xlsx`
          .replace(/[^a-z0-9.-]+/gi, "-")
          .toLowerCase(),
        sheets,
      );
    } catch (error) {
      console.error("Failed to export the report:", error);
      toast({ title: "Could not build the workbook", variant: "destructive" });
    } finally {
      setIsExporting(false);
    }
  };

  const printHref = `${towerProgressHref(mappingId, `reports/${definition.id}/print`)}${
    filterState.queryString ? `&${filterState.queryString}` : ""
  }`;
  const isMap = definition.kind === "map";
  const flush = definition.kind === "rows" || definition.kind === "matrix" || definition.kind === "photo-rows";

  return (
    <TowerProgressShell>
      <TowerProgressHero
        title={definition.title}
        icon={reportIcon(definition)}
        band={isMap ? "sky" : "violet"}
        backTo={reportsHref}
        crumbs={[
          { label: "Reports", href: reportsHref },
          ...(project ? [{ label: project.projectName }] : []),
        ]}
        inlineActions
        actions={
          <>
            <Button variant="outline" className={HERO_SECONDARY_BUTTON} asChild>
              <Link href={printHref} target="_blank" aria-label="Print or save as PDF">
                <Printer className="h-4 w-4 sm:mr-2" />
                <span className="hidden sm:inline">Print / PDF</span>
              </Link>
            </Button>
            {permissions.export ? (
              <Button
                className={HERO_PRIMARY_BUTTON}
                onClick={() => void handleExport()}
                disabled={isExporting}
                aria-label="Export to Excel"
              >
                {isExporting ? (
                  <Loader2 className="h-4 w-4 animate-spin sm:mr-2" />
                ) : (
                  <FileSpreadsheet className="h-4 w-4 sm:mr-2" />
                )}
                <span className="hidden sm:inline">Excel</span>
              </Button>
            ) : null}
          </>
        }
      >
        <div className="flex flex-wrap items-center gap-1.5">
          <BandChip icon={ListTree}>
            {filtered.length} of {towers.length} towers
          </BandChip>
          <BandChip icon={REPORT_GROUP_META[definition.group].icon}>{definition.group} report</BandChip>
          {definition.clientFacing ? <BandChip icon={Camera}>Client-facing</BandChip> : null}
          <InfoTip
            label={`About “${definition.title}”`}
            className="h-7 w-7 rounded-full border border-white/25 bg-white/10 text-white hover:bg-white/20 hover:text-white focus-visible:ring-white"
          >
            <p>{definition.description}</p>
            {definition.clientFacing && settings.clientReportsRequireApprovedPhotos ? (
              <p className="mt-2">
                This project holds unverified photographs back from client-facing reports, so a tower
                whose evidence is still in the verification queue shows no photograph here. Print or
                export reproduces exactly what is on screen.
              </p>
            ) : null}
          </InfoTip>
        </div>
      </TowerProgressHero>

      <TableCard
        toolbar={<ReportFilterBar definition={definition} towers={towers} state={filterState} />}
        scroll="natural"
      >
        <div className={flush ? undefined : "p-4 sm:p-6"}>
          {ctx ? <TowerReportBody ctx={ctx} /> : null}
        </div>
      </TableCard>
    </TowerProgressShell>
  );
}
