"use client";

/**
 * Supply hub.
 *
 * The scope read as the pipeline it is: what the BOQ says this project will buy, how much of that
 * value has reached each gate, and the four phases it passes through on the way. The screens are
 * the same ones this page always linked to — they now sit inside the phase they belong to, with
 * the figures that say whether that phase is moving.
 *
 * Every number is real. The funnel is measured against **BOQ value**, not ordered value: the hub's
 * question is "how much of what we promised to buy have we bought and received", which the
 * order-book conversion in the Reports funnel cannot answer because it starts at the PO.
 *
 * A figure whose register could not be read shows "—" and says so, and the others stay: one register
 * failing does not blank the page, and nothing that is not known is shown as zero.
 */

import { useMemo } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  AlertTriangle,
  BadgeCheck,
  BarChart3,
  CalendarClock,
  ChevronRight,
  ClipboardCheck,
  ClipboardList,
  Compass,
  Factory,
  FileCheck2,
  FileSearch,
  ListChecks,
  Package,
  PackageCheck,
  PenTool,
  ShoppingCart,
  Truck,
} from "lucide-react";
import { formatINR, formatINRCompact } from "@/lib/bill-tracking/money";
import { plural } from "@/lib/project-management-mc-register";
import {
  buildSupplyDemand,
  buildSupplyExceptions,
  buildSupplyFunnel,
  buildSupplyHeadline,
  buildSupplyPipeline,
  buildSupplyVendorScores,
  trustedSupplyExceptions,
  type SupplyChainLine,
} from "@/lib/project-management-supply-analytics";
import {
  unreadRegisterNames,
  type SupplyFigure,
  type SupplyRecord,
} from "@/lib/project-management-supply-chain-lines";
import { loadSupplyOverview } from "@/lib/project-management-supply-lines";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { HERO_SECONDARY_BUTTON, HeroBand } from "@/components/project-management/hero-band";
import { PmLoadError } from "@/components/project-management/pm-page-states";
import {
  SupplyAsOf,
  supplyGate,
  useSupplyProject,
  useSupplyRead,
} from "@/components/project-management/supply-document-shared";
import { useBackNavigation } from "@/hooks/use-back-navigation";
import { StatusBadge, type StatusTone } from "@/components/shared/status-badge";
import { useAuthorization } from "@/hooks/useAuthorization";
import { cn } from "@/lib/utils";

const MODULE_NAME = "Project Management";
const PERMISSION_RESOURCE = `${MODULE_NAME}.Supply`;

/** The hub shows demand as well as orders, so it reads the indents too. */
const readFigures = ({ globalProjectId }: { globalProjectId: string }) =>
  loadSupplyOverview(globalProjectId, { withIndents: true });

const NO_LINES: SupplyChainLine[] = [];
const NO_RECORDS: SupplyRecord[] = [];
const NOTHING_UNREAD: ReadonlySet<SupplyFigure> = new Set();
const COULD_NOT_BE_READ = "Could not be read";

/** Short enough for a third of a phone's width; the full name is the tooltip. */
const FLOW_LABELS: Record<SupplyFigure, string> = {
  boq: "BOQ",
  indent: "Indented",
  ordered: "PO placed",
  mc: "MC cleared",
  inspection: "Inspected",
  mdcc: "MDCC",
  di: "Dispatched",
  grn: "Received",
  mvac: "MVAC",
};

/** The whole amount, or "₹1.49 Cr" from a crore on. */
const formatCurrency = (value: number) =>
  Math.abs(value) >= 10_000_000 ? formatINRCompact(value) : formatINR(Math.round(value));

const formatCount = (value: number) => new Intl.NumberFormat("en-IN").format(value);

const formatPct = (value: number | null) => (value === null ? "—" : `${Math.round(value)}%`);

/** Per-stage accent for the funnel, cooling from demand through to acceptance. */
const stageAccent: Record<SupplyFigure, string> = {
  boq: "from-blue-300 to-blue-600",
  indent: "from-indigo-300 to-indigo-600",
  ordered: "from-violet-300 to-violet-600",
  mc: "from-green-300 to-green-600",
  inspection: "from-teal-300 to-teal-600",
  mdcc: "from-sky-300 to-sky-600",
  di: "from-cyan-300 to-cyan-600",
  grn: "from-orange-300 to-orange-600",
  mvac: "from-pink-300 to-pink-600",
};

export default function SupplyPage() {
  const searchParams = useSearchParams();
  const mappingId = searchParams?.get("project") ?? "";
  const back = useBackNavigation(
    `/project-management?project=${encodeURIComponent(mappingId)}`,
    { fallbackLabel: "Back to Project Management" },
  );
  const { can, isLoading: isAuthLoading } = useAuthorization();

  // Every tile answers to its own screen's permission. They used to fall back on BOQ View (and PO
  // on RFQ, Requirement Planner on Indent), which offered screens that then refused the same person.
  const canViewBoq = can("View", `${MODULE_NAME}.BOQ`);
  const canView = can("View", PERMISSION_RESOURCE);
  const canViewIndent = can("View", `${MODULE_NAME}.Indent`);
  const canViewRfq = can("View", `${MODULE_NAME}.RFQ`);
  const canViewPurchaseOrders = can("View", `${MODULE_NAME}.Purchase Orders`);
  const canViewSurvey = can("View", `${MODULE_NAME}.Survey`);
  const canViewRequirementPlanner = can("View", `${MODULE_NAME}.Requirement Planner`);
  const canViewDrawing = can("View", `${MODULE_NAME}.Drawing`);
  const canViewManufacturingClearance = can("View", `${MODULE_NAME}.Manufacturing Clearance`);
  const canViewInspections = can("View", `${MODULE_NAME}.Inspections`);
  const canViewMdcc = can("View", `${MODULE_NAME}.MDCC`);
  const canViewDi = can("View", `${MODULE_NAME}.Dispatch Instructions`);
  const canViewGrn = can("View", `${MODULE_NAME}.GRN`);
  const canViewMvac = can("View", `${MODULE_NAME}.MVAC`);

  const project = useSupplyProject(mappingId);
  const figures = useSupplyRead(project, !isAuthLoading && canView, readFigures);
  const lines = figures.data?.lines ?? NO_LINES;
  const boqItems = figures.data?.boqItems ?? NO_RECORDS;
  const indents = figures.data?.indents ?? NO_RECORDS;
  const unread = figures.data?.unread ?? NOTHING_UNREAD;
  const isLoading = isAuthLoading || project.isResolving || figures.isLoading;
  /** Nothing is known until the registers have been read, and then all but those that were not. */
  const isKnown = (key: SupplyFigure) => Boolean(figures.data) && !unread.has(key);

  const demand = useMemo(() => buildSupplyDemand(boqItems, indents), [boqItems, indents]);
  const funnel = useMemo(() => buildSupplyFunnel(lines), [lines]);
  const pipeline = useMemo(() => buildSupplyPipeline({ demand, funnel }), [demand, funnel]);
  const headline = useMemo(() => buildSupplyHeadline(lines), [lines]);
  const exceptions = useMemo(
    () => trustedSupplyExceptions(buildSupplyExceptions(lines), unread),
    [lines, unread],
  );
  const vendors = useMemo(() => buildSupplyVendorScores(lines), [lines]);

  const stageByKey = useMemo(
    () => new Map(pipeline.map((stage) => [stage.key, stage])),
    [pipeline],
  );
  const stagePct = (key: SupplyFigure) =>
    isKnown(key) ? (stageByKey.get(key)?.pctOfBoq ?? null) : null;
  /** What a screen's tile says about its stage: nothing while there is nothing to say. */
  const chipsOf = (key: SupplyFigure, count: number, noun: string, value: number) =>
    unread.has(key) ? [COULD_NOT_BE_READ] : count > 0 ? [plural(count, noun), formatCurrency(value)] : [];
  const stageChips = (key: SupplyFigure) =>
    chipsOf(key, stageByKey.get(key)?.lineCount ?? 0, "line", stageByKey.get(key)?.value ?? 0);

  const orderCount = useMemo(() => new Set(lines.map((line) => line.poId)).size, [lines]);
  const overdueLineCount = useMemo(
    () => vendors.reduce((sum, vendor) => sum + vendor.overdueLineCount, 0),
    [vendors],
  );

  const withProject = (path: string) => `${path}?project=${encodeURIComponent(mappingId)}`;

  const phases = [
    {
      key: "plan",
      title: "Plan & specify",
      description: "What to buy, how much, and when",
      gradient: "from-blue-300 to-blue-600",
      /** The phase ends when demand has been raised against the BOQ. */
      pct: stagePct("indent"),
      pctBasis: "of BOQ value indented",
      items: [
        {
          show: canViewBoq,
          href: `/project-management/boq/costing?project=${encodeURIComponent(mappingId)}&scope2=Supply`,
          title: "BOQ",
          description: "Scope 2 = Supply, with every gate quantity alongside.",
          icon: ClipboardList,
          gradient: "from-blue-400 to-sky-600",
          chips: chipsOf("boq", demand.boqLineCount, "item", demand.boqValue),
        },
        {
          show: canViewSurvey,
          href: withProject("/project-management/survey"),
          title: "Survey",
          description: "Verify BOQ quantities at site before anything is ordered.",
          icon: Compass,
          gradient: "from-rose-400 to-rose-600",
          chips: [],
        },
        {
          show: canViewRequirementPlanner,
          href: withProject("/project-management/requirement-planner"),
          title: "Requirement Planner",
          description: "What must be indented today, and what is already late.",
          icon: CalendarClock,
          gradient: "from-amber-300 to-amber-600",
          chips: [],
        },
      ],
    },
    {
      key: "procure",
      title: "Procure",
      description: "From demand to a signed order",
      gradient: "from-violet-300 to-violet-600",
      pct: stagePct("ordered"),
      pctBasis: "of BOQ value ordered",
      items: [
        {
          show: canViewIndent,
          href: withProject("/project-management/indent"),
          title: "Indent",
          description: "Raise demand against BOQ items.",
          icon: ListChecks,
          gradient: "from-orange-300 to-orange-600",
          chips: chipsOf("indent", demand.indentedLineCount, "line", demand.indentedValue),
        },
        {
          show: canViewRfq,
          href: withProject("/project-management/rfq"),
          title: "RFQ",
          description: "Request and compare vendor quotations.",
          icon: FileSearch,
          gradient: "from-violet-400 to-purple-600",
          chips: [],
        },
        {
          show: canViewPurchaseOrders,
          href: withProject("/project-management/purchase-orders"),
          title: "Purchase Orders",
          description: "Commit quantity and rate to a vendor.",
          icon: ShoppingCart,
          gradient: "from-emerald-400 to-emerald-700",
          chips: chipsOf("ordered", headline.vendorCount, "vendor", headline.orderedValue),
        },
        // Drawing sits after the order, not before it: the vendor submits against a signed PO and
        // manufacture waits on the approval, so it belongs to Procure rather than Plan & specify.
        {
          show: canViewDrawing,
          href: withProject("/project-management/drawing"),
          title: "Drawing",
          description: "Submissions, revisions and approvals before manufacture.",
          icon: PenTool,
          gradient: "from-slate-400 to-slate-700",
          chips: [],
        },
      ],
    },
    {
      key: "make",
      title: "Manufacture & inspect",
      description: "Vendor production and quality",
      gradient: "from-green-300 to-green-600",
      pct: stagePct("inspection"),
      pctBasis: "of BOQ value inspected",
      items: [
        {
          show: canViewManufacturingClearance,
          href: withProject("/project-management/manufacturing-clearance"),
          title: "Manufacturing Clearance",
          description: "Clear a vendor to begin production.",
          icon: Factory,
          gradient: "from-green-400 to-green-700",
          chips: stageChips("mc"),
        },
        {
          show: canViewInspections,
          href: withProject("/project-management/inspections"),
          title: "Inspections",
          description: "Offer cleared quantity and record what passed.",
          icon: ClipboardCheck,
          gradient: "from-indigo-400 to-indigo-700",
          chips: stageChips("inspection"),
        },
      ],
    },
    {
      key: "deliver",
      title: "Dispatch & accept",
      description: "From factory gate to billing",
      gradient: "from-pink-300 to-pink-600",
      pct: stagePct("mvac"),
      pctBasis: "of BOQ value client-accepted",
      items: [
        {
          show: canViewMdcc,
          href: withProject("/project-management/mdcc"),
          title: "MDCC",
          description: "The client's clearance to dispatch.",
          icon: BadgeCheck,
          gradient: "from-fuchsia-400 to-fuchsia-700",
          chips: stageChips("mdcc"),
        },
        {
          show: canViewDi,
          href: withProject("/project-management/dispatch-instructions"),
          title: "Dispatch Instructions",
          description: "SEL's numbered instruction authorising vendor dispatch.",
          icon: Truck,
          gradient: "from-blue-400 to-blue-700",
          chips: stageChips("di"),
        },
        {
          show: canViewGrn,
          href: withProject("/project-management/grn"),
          title: "GRN",
          description: "Record material receipt at site.",
          icon: PackageCheck,
          gradient: "from-orange-400 to-orange-700",
          chips: stageChips("grn"),
        },
        {
          show: canViewMvac,
          // MVAC is a module of its own now, with a sidebar and a dashboard; the card opens that
          // rather than dropping straight into its register.
          href: withProject("/project-management/mvac"),
          title: "MVAC",
          description: "Joint acceptance with the client — the billing trigger.",
          icon: FileCheck2,
          gradient: "from-teal-400 to-teal-700",
          chips: stageChips("mvac"),
        },
      ],
    },
  ]
    .map((phase) => ({ ...phase, items: phase.items.filter((item) => item.show) }))
    .filter((phase) => phase.items.length > 0);

  const kpis: Array<{ label: string; needs: SupplyFigure; value: string; detail: string; hot?: boolean }> = [
    {
      label: "Supply value",
      needs: "boq",
      value: formatCurrency(demand.boqValue),
      detail: plural(demand.boqLineCount, "BOQ item"),
    },
    {
      label: "Accepted (MVAC)",
      needs: "mvac",
      value: formatPct(stagePct("mvac")),
      detail: `${formatCurrency(headline.deliveredValue)} billable`,
    },
    {
      label: "POs placed",
      needs: "ordered",
      value: formatCount(orderCount),
      detail: `${plural(headline.lineCount, "line")}, ${plural(headline.vendorCount, "vendor")}`,
    },
    {
      label: "Late lines",
      // Late means nothing has been received, and only the GRNs can say that.
      needs: "grn",
      value: formatCount(overdueLineCount),
      detail: "past PO completion date",
      hot: overdueLineCount > 0,
    },
  ];

  // No access, no project, or one that could not be opened. While that is being worked out the page
  // already stands, with its figures still loading.
  const gate = supplyGate({
    isAuthLoading,
    canView,
    project,
    permission: "view Supply",
    purpose: "see its supply figures",
    skeleton: null,
  });
  const header = {
    back,
    icon: Package,
    crumbs: [
      { label: "Project Management", href: "/project-management" },
      { label: project.projectName || "Project", href: withProject("/project-management") },
    ],
    title: "Supply",
    // The reports open on Purchase Orders › View, so nobody else is sent to them.
    actions:
      !gate && canViewPurchaseOrders ? (
        <Button asChild className={HERO_SECONDARY_BUTTON}>
          <Link href={withProject("/project-management/supply/reports")}>
            <BarChart3 className="mr-2 h-4 w-4" aria-hidden="true" />
            Reports
          </Link>
        </Button>
      ) : undefined,
  };

  if (gate) {
    return (
      <main className="min-h-[calc(100dvh-4rem)] space-y-5 p-4 sm:p-6">
        <HeroBand {...header} />
        {gate}
      </main>
    );
  }

  return (
    <main className="min-h-[calc(100dvh-4rem)] space-y-5 p-4 sm:p-6">
      {/* ── Hero ─────────────────────────────────────────────────────────────────────────── */}
      <HeroBand {...header} inlineActions>
        <div className="space-y-3 text-foreground">
            <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
              {kpis.map((kpi) => (
                <div
                  key={kpi.label}
                  className="min-w-0 rounded-2xl border border-border/50 bg-card px-3.5 py-2.5"
                >
                  <p className="text-[11.5px] font-bold text-muted-foreground">{kpi.label}</p>
                  {isLoading ? (
                    <>
                      <Skeleton className="my-1 h-[17px] w-20" />
                      <Skeleton className="my-0.5 h-[13px] w-24" />
                    </>
                  ) : (
                    <>
                      <p
                        className={cn(
                          "text-xl font-extrabold leading-tight tracking-tight",
                          kpi.hot && isKnown(kpi.needs) && "text-destructive",
                        )}
                      >
                        {isKnown(kpi.needs) ? kpi.value : "—"}
                      </p>
                      <p className="text-[11.5px] font-medium text-muted-foreground">
                        {isKnown(kpi.needs) ? kpi.detail : COULD_NOT_BE_READ}
                      </p>
                    </>
                  )}
                </div>
              ))}
            </div>

          {/* ── Quantity flow ──────────────────────────────────────────────────────────── */}
          <div className="rounded-2xl border border-border/50 bg-card p-3.5 sm:p-4">
            <div className="mb-2.5 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <p className="text-xs font-extrabold text-muted-foreground">Quantity flow</p>
              <p className="text-[11.5px] text-muted-foreground max-sm:order-last max-sm:basis-full">
                · share of BOQ value that has passed each gate
              </p>
              <SupplyAsOf at={figures.loadedAt} className="ml-auto text-[11.5px]" />
            </div>
            {isLoading ? (
              <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-5 xl:grid-cols-9">
                {Array.from({ length: 9 }).map((_, index) => (
                  <Skeleton key={index} className="h-14 rounded-lg" />
                ))}
              </div>
            ) : (
              <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-5 xl:grid-cols-9">
                {pipeline.map((stage) => (
                  <div key={stage.key} className="min-w-0">
                    <p
                      className="truncate text-[11px] font-bold text-muted-foreground"
                      title={stage.label}
                    >
                      {FLOW_LABELS[stage.key]}
                    </p>
                    <div
                      title={
                        isKnown(stage.key)
                          ? `${formatCurrency(stage.value)} · ${plural(stage.lineCount, "line")}`
                          : COULD_NOT_BE_READ
                      }
                    >
                      <p className="text-sm font-extrabold tabular-nums text-foreground">
                        {formatPct(stagePct(stage.key))}
                      </p>
                      <div className="mt-1 h-2 overflow-hidden rounded-full bg-muted">
                        <div
                          className={cn("h-full rounded-full bg-gradient-to-r", stageAccent[stage.key])}
                          style={{
                            width: `${Math.min(Math.max(stagePct(stage.key) ?? 0, 0), 100)}%`,
                          }}
                        />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </HeroBand>

      {figures.failed || unread.size > 0 ? (
        <PmLoadError
          message={
            !figures.data
              ? "The supply figures could not be loaded. The screens below still open."
              : figures.failed
                ? "The figures could not be updated, so what you see may be out of date."
                : `${unreadRegisterNames(unread)} could not be read, so the figures that need them show “—”.`
          }
          onRetry={figures.reload}
          retrying={figures.isRefreshing}
        />
      ) : null}

      <div className="space-y-5">
        {/* ── Phases ─────────────────────────────────────────────────────────────────────── */}
        <div className="grid min-w-0 grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
          {isAuthLoading
            ? [1, 2, 3, 4].map((index) => <Skeleton key={index} className="h-72 rounded-2xl" />)
            : null}
          {!isAuthLoading && phases.length === 0 ? (
            <Card className="border-border/60 p-6 text-center text-sm text-muted-foreground sm:col-span-2 xl:col-span-4">
              None of the supply screens is open to you yet. Ask an administrator for access to the ones you
              need.
            </Card>
          ) : null}
          {phases.map((phase, phaseIndex) => (
            <Card key={phase.key} className="flex flex-col border-border/60 p-3">
              <header className="mb-2.5 flex items-center gap-2.5 border-b border-dashed border-border px-1 pb-2.5">
                <span
                  className={cn(
                    "flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br text-[12.5px] font-extrabold text-white",
                    phase.gradient,
                  )}
                >
                  {phaseIndex + 1}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-bold leading-tight">{phase.title}</p>
                  <p className="truncate text-[11.5px] text-muted-foreground">{phase.description}</p>
                </div>
                <span
                  className="shrink-0 text-base font-extrabold tabular-nums"
                  title={phase.pctBasis}
                >
                  {formatPct(phase.pct)}
                  <span className="sr-only"> {phase.pctBasis}</span>
                </span>
              </header>
              <div className="mx-1 mb-2.5 h-1.5 overflow-hidden rounded-full bg-muted">
                <div
                  className={cn("h-full rounded-full bg-gradient-to-r", phase.gradient)}
                  style={{ width: `${Math.min(Math.max(phase.pct ?? 0, 0), 100)}%` }}
                />
              </div>

              <div className="space-y-0.5">
                {phase.items.map((item) => (
                  <Link
                    key={item.title}
                    href={item.href}
                    className="group flex items-start gap-2.5 rounded-xl border border-transparent p-2.5 no-underline transition hover:border-border hover:bg-muted/40"
                  >
                    <span
                      className={cn(
                        "flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-gradient-to-br text-white shadow-sm",
                        item.gradient,
                      )}
                    >
                      <item.icon className="h-[17px] w-[17px]" aria-hidden="true" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-[13.5px] font-bold leading-tight">{item.title}</p>
                      <p className="mt-0.5 text-[11.5px] leading-snug text-muted-foreground">
                        {item.description}
                      </p>
                      {item.chips.length > 0 ? (
                        <div className="mt-1.5 flex flex-wrap gap-1.5">
                          {item.chips.map((chip) => (
                            <span
                              key={chip}
                              className="rounded-md bg-muted px-1.5 py-0.5 text-[11.5px] font-bold text-muted-foreground"
                            >
                              {chip}
                            </span>
                          ))}
                        </div>
                      ) : null}
                    </div>
                    <ChevronRight
                      className="mt-1.5 h-4 w-4 shrink-0 text-muted-foreground/50 transition group-hover:translate-x-0.5 group-hover:text-foreground"
                      aria-hidden="true"
                    />
                  </Link>
                ))}
              </div>
            </Card>
          ))}
        </div>

        {/* ── What needs attention, and the vendors ── */}
        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,20rem),1fr))] gap-3.5">
          <Card className="overflow-hidden border-border/60">
            <CardHeader className="flex-row items-center justify-between space-y-0 p-4 pb-2">
              <CardTitle className="flex items-center gap-2 text-sm font-bold">
                <AlertTriangle className="h-4 w-4 text-amber-500" aria-hidden="true" />
                Needs attention
                {!isLoading && exceptions.length > 0 ? (
                  <StatusBadge status="count" tone="danger" className="px-2">
                    {exceptions.length}
                  </StatusBadge>
                ) : null}
              </CardTitle>
              {/* The reports open on Purchase Orders › View, so nobody else is sent to them. */}
              {canViewPurchaseOrders ? (
                <Link
                  href={`${withProject("/project-management/supply/reports")}&view=exceptions`}
                  aria-label="All that needs attention"
                  className="-my-2.5 -mr-2 rounded-md px-2 py-2.5 text-xs font-bold text-primary no-underline"
                >
                  All
                </Link>
              ) : null}
            </CardHeader>
            <CardContent className="p-4 pt-0">
              {isLoading ? (
                <div className="space-y-2 py-1">
                  {[1, 2, 3].map((index) => (
                    <Skeleton key={index} className="h-10 rounded-lg" />
                  ))}
                </div>
              ) : exceptions.length === 0 ? (
                <p className="py-3 text-xs text-muted-foreground">
                  {!isKnown("ordered")
                    ? "This could not be checked."
                    : unread.size > 0
                      ? "Nothing is flagged in what could be read."
                      : "Nothing is flagged across the supply chain right now."}
                </p>
              ) : (
                <ul className="divide-y divide-dashed divide-border">
                  {exceptions.slice(0, 6).map((exception) => (
                    <li key={exception.id} className="flex items-start gap-2.5 py-2.5">
                      <div className="min-w-0 flex-1">
                        <p className="text-[12.5px] font-semibold leading-snug">
                          {exception.title}
                        </p>
                        <p className="text-[11.5px] leading-snug text-muted-foreground">
                          {exception.detail}
                        </p>
                      </div>
                      <StatusBadge
                        status={exception.severity}
                        tone={
                          (exception.severity === "critical" ? "danger" : "warning") as StatusTone
                        }
                        className="shrink-0"
                      >
                        {exception.value > 0
                          ? formatCurrency(exception.value)
                          : plural(exception.lineCount, "line")}
                      </StatusBadge>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>

          <Card className="overflow-hidden border-border/60">
            <CardHeader className="flex-row items-center justify-between space-y-0 p-4 pb-2">
              <CardTitle className="text-sm font-bold">Vendor delivery</CardTitle>
              {canViewPurchaseOrders ? (
                <Link
                  href={`${withProject("/project-management/supply/reports")}&view=vendors`}
                  aria-label="Vendor report"
                  className="-my-2.5 -mr-2 rounded-md px-2 py-2.5 text-xs font-bold text-primary no-underline"
                >
                  Reports
                </Link>
              ) : null}
            </CardHeader>
            <CardContent className="p-4 pt-0">
              {isLoading ? (
                <div className="space-y-2 py-1">
                  {[1, 2, 3].map((index) => (
                    <Skeleton key={index} className="h-10 rounded-lg" />
                  ))}
                </div>
              ) : vendors.length === 0 ? (
                <p className="py-3 text-xs text-muted-foreground">
                  {isKnown("ordered")
                    ? "No purchase order has been placed on this project yet."
                    : "The purchase orders could not be read."}
                </p>
              ) : (
                <ul className="space-y-2.5">
                  {vendors.slice(0, 5).map((vendor) => (
                    <li key={vendor.vendorId || vendor.vendorName}>
                      <div className="flex items-baseline justify-between gap-2">
                        <p className="truncate text-[12.5px] font-bold" title={vendor.vendorName}>
                          {vendor.vendorName}
                        </p>
                        <span
                          className="shrink-0 text-[12.5px] font-extrabold tabular-nums"
                          title="of the ordered value, accepted by the client"
                        >
                          {formatPct(isKnown("mvac") ? vendor.deliveredPct : null)}
                          <span className="sr-only"> of the ordered value, accepted by the client</span>
                        </span>
                      </div>
                      <p className="truncate text-[11.5px] text-muted-foreground">
                        {plural(vendor.lineCount, "line")} · {formatCurrency(vendor.orderedValue)}
                        {vendor.overdueLineCount > 0 && isKnown("grn")
                          ? ` · ${formatCount(vendor.overdueLineCount)} late`
                          : ""}
                      </p>
                      <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-muted">
                        <div
                          className={cn(
                            "h-full rounded-full bg-gradient-to-r",
                            vendor.deliveredPct < 70
                              ? "from-orange-300 to-orange-600"
                              : "from-green-300 to-green-600",
                          )}
                          style={{
                            width: `${isKnown("mvac") ? Math.min(Math.max(vendor.deliveredPct, 0), 100) : 0}%`,
                          }}
                        />
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>

        </div>
      </div>
    </main>
  );
}
