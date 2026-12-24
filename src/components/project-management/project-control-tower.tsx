"use client";

/**
 * Project Management › Reports: one project on one page, for the people who manage it.
 *
 * Read from the top it answers, in order: are we on time, how far is each scope, what needs a
 * decision, what has been committed — then the stages behind those answers. The screen, the Excel
 * file and the printed page are all drawn from `buildTowerReport`, so they always agree, and a figure
 * whose register could not be read says "Not loaded" instead of 0.
 */

import { useMemo, type ReactNode } from "react";
import Link from "next/link";
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronRight,
  Info,
  Printer,
  RefreshCw,
} from "lucide-react";
import type {
  ProjectAttentionSeverity,
  ProjectAttentionTarget,
  ProjectScopeKey,
} from "@/lib/project-management-dashboard";
import {
  TOWER_SECTION_TITLES,
  buildTowerReport,
  towerRegisterNames,
  towerReportRows,
  towerTime,
  towerValueText,
  type TowerAlert,
  type TowerFigure,
  type TowerRegister,
  type TowerScope,
} from "@/lib/project-management-reports-tower";
import { openPrintWindow } from "@/lib/open-print-window";
import { useAuth } from "@/components/auth/AuthProvider";
import { useAuthorization } from "@/hooks/useAuthorization";
import { useCompanyProfile } from "@/hooks/use-company-profile";
import { useToast } from "@/hooks/use-toast";
import { DprStat, DprStatStrip } from "@/components/project-management/dpr/reports-parts";
import { PmExportButton } from "@/components/project-management/pm-export-button";
import { PmLoadError } from "@/components/project-management/pm-page-states";
import { useControlTowerSummary } from "@/components/project-management/use-control-tower-summary";
import { InfoTip } from "@/components/shared/info-tip";
import { SectionHeader } from "@/components/shared/page-header";
import { StatusBadge, type StatusTone } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

type ProjectControlTowerProps = {
  mapping: {
    id: string;
    projectName: string;
    globalProjectId: string;
    projectCode?: string;
    endDate?: string;
  };
};

const MODULE_NAME = "Project Management";
const CARD = "rounded-2xl border border-border/60 bg-card shadow-sm";

/** Where each finding is put right. */
const TARGET_PATH: Record<ProjectAttentionTarget, string> = {
  boq: "boq/costing",
  "requirement-planner": "requirement-planner",
  indent: "indent/register",
  rfq: "rfq/register",
  mdl: "mdl",
  "purchase-orders": "purchase-orders",
  inspections: "inspections",
  // These four gates have no per-item register screen; their document register is the working
  // surface.
  mdcc: "mdcc/documents",
  "dispatch-instructions": "dispatch-instructions/documents",
  grn: "grn/documents",
  mvac: "mvac/documents",
  projects: "projects",
  civil: "civil",
  jmc: "jmc/log",
};
const SCOPE_PATH: Record<ProjectScopeKey, string> = {
  engineering: "mdl",
  supply: "supply",
  civil: "civil",
  erection: "erection",
};

/** The dot beside a figure: the module's violet, or the status the figure is in. */
const DOT = { plain: "#7c3aed", warning: "#d97706", danger: "#e11d48", unknown: "#94a3b8" } as const;

const SCOPE_TONE: Record<TowerScope["statusTone"], StatusTone> = {
  ok: "success",
  warn: "warning",
  bad: "danger",
  idle: "neutral",
  unknown: "neutral",
};

const SEVERITY = {
  critical: { icon: AlertCircle, className: "text-rose-600", word: "Urgent" },
  warning: { icon: AlertTriangle, className: "text-amber-600", word: "Attend to" },
  info: { icon: Info, className: "text-slate-500", word: "Note" },
} as const satisfies Record<ProjectAttentionSeverity, unknown>;

function FigureStrip({
  label,
  figures,
  columns,
}: {
  label: string;
  figures: readonly TowerFigure[];
  columns: 3 | 4 | 6 | 8;
}) {
  return (
    <DprStatStrip label={label} columns={columns}>
      {figures.map((figure) => {
        const isMissing = figure.missing.length > 0;
        return (
          <DprStat
            key={figure.key}
            label={figure.label}
            accent={isMissing ? DOT.unknown : DOT[figure.tone ?? "plain"]}
            value={<span title={towerValueText(figure)}>{towerValueText(figure, { short: true })}</span>}
            valueClassName={cn(
              isMissing && "text-sm font-semibold leading-6 text-muted-foreground",
              figure.tone === "danger" && "text-rose-600",
              figure.tone === "warning" && "text-amber-700",
            )}
            // Wrapped, not cut: a phone has no hover to show the rest of a note.
            detail={<span className="whitespace-normal">{figure.note}</span>}
          />
        );
      })}
    </DprStatStrip>
  );
}

function FigureSection({
  title,
  info,
  action,
  children,
}: {
  title: string;
  info: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section aria-label={title}>
      <SectionHeader title={title} description={info} descriptionAs="info" actions={action} className="mb-2" />
      {children}
    </section>
  );
}

function ScopeProgress({
  scopes,
  hrefFor,
}: {
  scopes: readonly TowerScope[];
  hrefFor: (scope: ProjectScopeKey) => string | undefined;
}) {
  return (
    <section aria-label={TOWER_SECTION_TITLES.scopes} className={cn(CARD, "p-4 sm:p-5")}>
      <SectionHeader
        title={TOWER_SECTION_TITLES.scopes}
        description="Each scope is measured by what it records: drawings approved, ordered lines received at site, certified value of the work orders, and the progress of the erection work packages. The four percentages are not the same kind of figure."
        descriptionAs="info"
        className="mb-1"
      />
      <ul className="divide-y divide-border/60">
        {scopes.map((scope) => {
          const href = hrefFor(scope.scope);
          return (
            <li
              key={scope.key}
              className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1.5 py-2.5 last:pb-0 lg:grid-cols-[11rem_minmax(8rem,1fr)_5rem_minmax(0,14rem)_10.5rem]"
            >
              {href ? (
                <Link
                  href={href}
                  className="group inline-flex min-h-9 min-w-0 items-center gap-1 text-sm font-semibold hover:text-primary hover:underline"
                >
                  {scope.label}
                  <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground group-hover:text-primary" aria-hidden="true" />
                </Link>
              ) : (
                <span className="inline-flex min-h-9 min-w-0 items-center text-sm font-semibold">{scope.label}</span>
              )}
              <span
                className={cn(
                  "text-right tabular-nums lg:order-3",
                  scope.value === null ? "text-xs font-medium text-muted-foreground" : "text-base font-bold",
                )}
              >
                {towerValueText(scope)}
              </span>
              <div className="col-span-2 min-w-0 lg:order-2 lg:col-span-1">
                {scope.value === null ? (
                  // No bar: an empty one would read as "started, and nothing done".
                  <span className="text-xs text-muted-foreground">
                    {scope.missing.length > 0 ? scope.note : "Nothing recorded yet"}
                  </span>
                ) : (
                  <Progress
                    value={Math.min(100, Math.max(0, scope.value))}
                    className="h-2"
                    aria-label={`${scope.label}: ${scope.basis}`}
                  />
                )}
              </div>
              <span className="min-w-0 truncate text-xs tabular-nums text-muted-foreground lg:order-4" title={scope.counts || undefined}>
                {scope.counts}
              </span>
              <span className="flex justify-end lg:order-5">
                <StatusBadge tone={SCOPE_TONE[scope.statusTone]}>{scope.status}</StatusBadge>
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function AlertList({
  title,
  info,
  items,
  unread,
  empty,
  hrefFor,
}: {
  title: string;
  info: string;
  items: readonly TowerAlert[];
  /** Registers this list is drawn from that could not be read. */
  unread: readonly TowerRegister[];
  empty: string;
  hrefFor: (target: ProjectAttentionTarget) => string | undefined;
}) {
  const rowClass = "flex items-start gap-2.5 px-4 py-2.5 sm:px-5";
  return (
    <section aria-label={title} className={cn(CARD, "overflow-hidden")}>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 px-4 py-3 sm:px-5">
        <h2 className="text-[15px] font-semibold leading-snug tracking-tight sm:text-base">{title}</h2>
        <InfoTip label={`About “${title}”`}>{info}</InfoTip>
        {items.length > 0 ? (
          <span className="ml-auto text-xs text-muted-foreground">
            {items.length} item{items.length === 1 ? "" : "s"}
          </span>
        ) : null}
      </div>
      {unread.length > 0 ? (
        <p className="flex items-start gap-2 border-t border-amber-200 bg-amber-50 px-4 py-2 text-[13px] text-amber-900 sm:px-5">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
          Not fully checked: {towerRegisterNames(unread)} could not be read, so something may be missing here.
        </p>
      ) : null}
      {items.length === 0 ? (
        unread.length > 0 ? null : (
          <p className="flex items-center gap-2 border-t border-border/60 px-4 py-3 text-sm text-muted-foreground sm:px-5">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
            {empty}
          </p>
        )
      ) : (
        <ul className="divide-y divide-border/60 border-t border-border/60">
          {items.map((item) => {
            const { icon: Icon, className, word } = SEVERITY[item.severity];
            const href = hrefFor(item.target);
            const row = (
              <>
                <Icon className={cn("mt-0.5 h-4 w-4 shrink-0", className)} aria-hidden="true" />
                <span className="sr-only">{word}:</span>
                <span className="min-w-6 shrink-0 text-right text-sm font-bold tabular-nums">
                  {item.count.toLocaleString("en-IN")}
                </span>
                <span className="min-w-0 flex-1 md:flex md:items-baseline md:gap-3">
                  <span className="block text-sm font-semibold md:shrink-0">{item.title}</span>
                  <span className="block text-[13px] text-muted-foreground md:min-w-0 md:truncate" title={item.note}>
                    {item.note}
                  </span>
                </span>
                {href ? <ChevronRight className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" /> : null}
              </>
            );
            return (
              <li key={item.key}>
                {href ? (
                  <Link
                    href={href}
                    className={cn(
                      rowClass,
                      "no-underline transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                    )}
                  >
                    {row}
                  </Link>
                ) : (
                  <div className={rowClass}>{row}</div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function ReportSkeleton() {
  return (
    <div role="status" aria-label="Loading the report" className="space-y-5">
      <Skeleton className="h-10 w-full rounded-xl" />
      <Skeleton className="h-28 rounded-2xl sm:h-[4.5rem]" />
      <Skeleton className="h-56 rounded-2xl" />
      {[1, 2, 3].map((item) => (
        <div key={item} className="space-y-2">
          <Skeleton className="h-5 w-40" />
          <Skeleton className="h-28 rounded-2xl sm:h-[4.5rem]" />
        </div>
      ))}
    </div>
  );
}

const EXPORT_COLUMNS = [
  { header: "Part", key: "section", width: 24 },
  { header: "Figure", key: "figure", width: 38 },
  { header: "Amount (₹)", key: "amount", width: 18, numFmt: "#,##0" },
  { header: "Number", key: "number", width: 12 },
  { header: "Unit", key: "unit", width: 8 },
  { header: "What it is", key: "note", width: 80 },
];

const isoToday = () => {
  const now = new Date();
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((part) => String(part).padStart(2, "0")).join("-");
};

export default function ProjectControlTower({ mapping }: ProjectControlTowerProps) {
  const { can } = useAuthorization();
  const { user } = useAuth();
  const { toast } = useToast();
  const { profile } = useCompanyProfile();
  // The register reads live in a shared hook so this screen and the module landing page cannot
  // drift apart on what the same project is worth (see use-control-tower-summary.ts).
  const { partial, failed, loadedAt, isLoading, isRefreshing, reload } = useControlTowerSummary(mapping);
  const report = useMemo(() => (partial ? buildTowerReport(partial, failed) : null), [partial, failed]);

  if (!report || !loadedAt) {
    return isLoading ? (
      <ReportSkeleton />
    ) : (
      <PmLoadError
        message="The report could not be loaded. Check your connection and try again. Nothing in the registers has changed."
        onRetry={() => void reload()}
      />
    );
  }

  const projectQuery = `?project=${encodeURIComponent(mapping.id)}`;
  /** A finding is a link only for somebody who may open the register it is about. */
  const canOpenTarget: Record<ProjectAttentionTarget, boolean> = {
    boq: can("View", `${MODULE_NAME}.BOQ`),
    "requirement-planner": can("View", `${MODULE_NAME}.Requirement Planner`),
    indent: can("View", `${MODULE_NAME}.Indent`),
    rfq: can("View", `${MODULE_NAME}.RFQ`),
    mdl: can("View", `${MODULE_NAME}.MDL`),
    "purchase-orders": can("View", `${MODULE_NAME}.Purchase Orders`),
    inspections: can("View", `${MODULE_NAME}.Inspections`),
    mdcc: can("View", `${MODULE_NAME}.MDCC`),
    "dispatch-instructions": can("View", `${MODULE_NAME}.Dispatch Instructions`),
    grn: can("View", `${MODULE_NAME}.GRN`),
    mvac: can("View", `${MODULE_NAME}.MVAC`),
    projects: can("View Module", MODULE_NAME),
    civil: can("View", `${MODULE_NAME}.Civil`),
    jmc: can("View", `${MODULE_NAME}.JMC`),
  };
  const canOpenScope: Record<ProjectScopeKey, boolean> = {
    engineering: canOpenTarget.mdl,
    supply: can("View", `${MODULE_NAME}.Supply`),
    civil: canOpenTarget.civil,
    erection: can("View", `${MODULE_NAME}.Erection`),
  };
  const targetHref = (target: ProjectAttentionTarget) =>
    canOpenTarget[target] ? `/project-management/${TARGET_PATH[target]}${projectQuery}` : undefined;
  const scopeHref = (scope: ProjectScopeKey) =>
    canOpenScope[scope] ? `/project-management/${SCOPE_PATH[scope]}${projectQuery}` : undefined;

  const { figures, attention, stalled, scopes, unread, unreadFor } = report;
  const asOf = towerTime(loadedAt);
  const unreadRegisters = unread.filter((name) => name !== "settings");
  const problem = [
    unreadRegisters.length > 0
      ? `Could not read ${towerRegisterNames(unreadRegisters)}. Every figure that needs ${unreadRegisters.length === 1 ? "it" : "them"} says “Not loaded”.`
      : "",
    unread.includes("settings")
      ? "The General settings could not be read, so late requirements and waiting records are judged by the standard limits."
      : "",
  ]
    .filter(Boolean)
    .join(" ");

  const committedShare = figures.cost.find((figure) => figure.key === "committedPct");
  const attentionFigure: TowerFigure = {
    key: "attention",
    label: TOWER_SECTION_TITLES.attention,
    value: attention.length,
    unit: "",
    note: unreadFor.attention.length > 0 ? "Not fully checked" : attention.length > 0 ? "Listed below" : "Nothing found",
    missing: [],
    ...(attention.length > 0
      ? { tone: attention.some((item) => item.severity === "critical") ? "danger" : "warning" }
      : {}),
  };
  const headline = [...figures.schedule, ...(committedShare ? [committedShare] : []), attentionFigure];
  const hasNoCivilWork = figures.civil.every((figure) => figure.value === 0);
  const hasQuantityFindings = figures.quantity.some((figure) => Boolean(figure.tone));

  const buildExport = () => ({
    columns: EXPORT_COLUMNS,
    rows: [
      { section: "Report", figure: "Project", note: mapping.projectName },
      { section: "Report", figure: "As of", note: asOf },
      ...(unread.length > 0
        ? [{ section: "Report", figure: "Could not be read", note: towerRegisterNames(unread) }]
        : []),
      ...towerReportRows(report).map((row) => ({
        section: row.section,
        figure: row.figure,
        amount: row.unit === "₹" ? row.value : null,
        number: row.unit === "₹" ? null : row.value,
        unit: row.unit === "₹" ? "" : row.unit,
        note: row.note,
      })),
    ],
  });

  const handlePrint = () => {
    const rows = towerReportRows(report);
    const opened = openPrintWindow({
      title: "Project Management Report",
      subtitle: `${profile.legalName} · ${mapping.projectName}`,
      meta: [
        ...(mapping.projectCode ? [{ label: "Project code", value: mapping.projectCode }] : []),
        { label: "As of", value: asOf },
        ...(unread.length > 0 ? [{ label: "Could not be read", value: towerRegisterNames(unread) }] : []),
      ],
      columns: [
        { key: "section", label: "Part" },
        { key: "figure", label: "Figure" },
        { key: "value", label: "Value", align: "right" },
        { key: "note", label: "What it is" },
      ],
      // A part's name heads its first row only, so the printed page reads in blocks.
      rows: rows.map((row, index) => ({
        section: rows[index - 1]?.section === row.section ? "" : row.section,
        figure: row.figure,
        value: row.text,
        note: row.note,
      })),
      generatedOn: towerTime(new Date()),
      generatedBy: user?.name,
    });
    if (!opened) {
      toast({
        title: "The print window was blocked",
        description: "Allow pop-ups for this site, then try again.",
        variant: "destructive",
      });
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        <p className="w-full min-w-0 text-sm text-muted-foreground sm:mr-auto sm:w-auto" role="status">
          {isRefreshing ? (
            "Reading the registers again…"
          ) : (
            <>
              As of <span className="font-semibold text-foreground">{asOf}</span>
            </>
          )}
        </p>
        <Button type="button" variant="outline" disabled={isRefreshing} onClick={() => void reload()}>
          <RefreshCw className={cn("mr-2 h-4 w-4", isRefreshing && "animate-spin")} aria-hidden="true" />
          Refresh
        </Button>
        <Button type="button" variant="outline" onClick={handlePrint}>
          <Printer className="mr-2 h-4 w-4" aria-hidden="true" />
          Print
        </Button>
        <PmExportButton
          filename={`Project report ${mapping.projectName} ${isoToday()}`}
          sheetName="Project report"
          build={buildExport}
        />
      </div>

      {problem ? <PmLoadError message={problem} onRetry={() => void reload()} retrying={isRefreshing} /> : null}

      <FigureStrip label="At a glance" figures={headline} columns={4} />

      <ScopeProgress scopes={scopes} hrefFor={scopeHref} />

      <AlertList
        title={TOWER_SECTION_TITLES.attention}
        info="Problems found in the registers that can delay delivery, dispatch, acceptance or billing. The number is how many records each one covers."
        items={attention}
        unread={unreadFor.attention}
        empty="Nothing in the registers needs attention. Keep up the routine reviews and site checks."
        hrefFor={targetHref}
      />

      <FigureSection
        title={TOWER_SECTION_TITLES.cost}
        info="What the project has promised to spend, on purchase orders and subcontract work orders, against what the BOQ says the work is worth."
      >
        <FigureStrip label="Cost figures" figures={figures.cost} columns={6} />
      </FigureSection>

      <FigureSection
        title={TOWER_SECTION_TITLES.engineering}
        info="Drawings on the project's Master Drawing List and how many the client has approved."
      >
        <FigureStrip label="Design and engineering figures" figures={figures.engineering} columns={4} />
      </FigureSection>

      <FigureSection
        title={TOWER_SECTION_TITLES.procurement}
        info="From the BOQ to the purchase order: lines surveyed, then indents, RFQs and orders still open."
      >
        <FigureStrip label="Procurement figures" figures={figures.procurement} columns={6} />
      </FigureSection>

      <FigureSection
        title={TOWER_SECTION_TITLES.supply}
        info="How many BOQ lines have cleared each stage, from the order to the release for billing. Each line is counted once at a stage."
      >
        <FigureStrip label="Supply pipeline figures" figures={figures.supply} columns={8} />
      </FigureSection>

      <FigureSection
        title={TOWER_SECTION_TITLES.civil}
        info="Work given to subcontractors, what the joint measurements say was done, and what the subcontractors have billed. Read from the project's JMC and Subcontractors registers."
      >
        {hasNoCivilWork ? (
          <p className={cn(CARD, "px-4 py-3 text-sm text-muted-foreground sm:px-5")}>
            No work orders, joint measurements or subcontractor bills on this project yet.
          </p>
        ) : (
          <FigureStrip label="Civil figures" figures={figures.civil} columns={6} />
        )}
      </FigureSection>

      <AlertList
        title={TOWER_SECTION_TITLES.stalled}
        info="Records that have sat in a waiting state longer than the limit in Settings › General, and who has to act."
        items={stalled}
        unread={unreadFor.stalled}
        empty="No record has waited longer than the limit."
        hrefFor={targetHref}
      />

      <FigureSection
        title={TOWER_SECTION_TITLES.quantity}
        info="Every BOQ line is followed from stage to stage. A later stage recording more than the one before it means two registers disagree about the same material."
        action={
          hasQuantityFindings && canOpenTarget.boq ? (
            <Button size="sm" variant="outline" asChild>
              <Link href={`/project-management/${TARGET_PATH.boq}${projectQuery}`}>
                Review in BOQ costing
                <ArrowRight className="ml-2 h-4 w-4" aria-hidden="true" />
              </Link>
            </Button>
          ) : undefined
        }
      >
        <FigureStrip label="Quantity check figures" figures={figures.quantity} columns={3} />
      </FigureSection>
    </div>
  );
}
