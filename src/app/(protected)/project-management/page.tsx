"use client";

/**
 * Project Management hub.
 *
 * A project dashboard rather than a wall of link tiles: the hero answers "where is this project?"
 * before anything asks you to click, the delivery scopes read left to right as the pipeline they
 * are, and the rail carries what is actually wrong and what falls due next.
 *
 * Every figure comes from the control tower (see use-control-tower-summary.ts), which reads the
 * same registers the Reports tower does — there are no placeholder numbers on this screen, and a
 * scope with nothing recorded shows "—" rather than a zero that would read as "no progress made".
 * When a register cannot be read, the figures it feeds say so and the rest still show
 * (`buildTowerReport` decides which). The tower is a wide read, so the structure renders from the
 * mapping alone and the figures land when they arrive.
 */

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Building2,
  CalendarClock,
  ChevronRight,
  ClipboardCheck,
  ClipboardList,
  Compass,
  Factory,
  FileBarChart2,
  FileCheck2,
  FileSearch,
  FileStack,
  FolderKanban,
  FolderOpen,
  HardHat,
  IndianRupee,
  KeyRound,
  ListChecks,
  Package,
  PackageCheck,
  PenTool,
  RadioTower,
  ShoppingCart,
  Truck,
  Settings,
  ShieldCheck,
  TrendingUp,
  type LucideIcon,
} from "lucide-react";
import { collection, getDocs } from "firebase/firestore";
import { db } from "@/lib/firebase";
import {
  resolveLifecycle,
  type PmProjectTeam,
  type ProjectLifecycleState,
  type ProjectScope,
  type ProjectType,
} from "@/lib/project-management-projects";
import {
  type ProjectAttentionTarget,
  type ProjectScopeKey,
  type ProjectScopeStage,
} from "@/lib/project-management-dashboard";
import {
  buildTowerReport,
  towerRegisterNames,
  towerValueText,
  type TowerFigure,
  type TowerFigureSection,
  type TowerRegister,
} from "@/lib/project-management-reports-tower";
import { useControlTowerSummary } from "@/components/project-management/use-control-tower-summary";
import { DPR_BASE_PATH, DPR_PERMISSION_RESOURCE } from "@/lib/project-management-dpr";
import { DPR_SITE_BASE_PATH, DPR_SITE_PERMISSION_RESOURCE } from "@/lib/project-management-dpr-site";
import { directAccessScreens, wayInScreens } from "@/lib/project-management-direct-access";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/shared/page-header";
import { HeroBand } from "@/components/project-management/hero-band";
import { PmAccessDenied, PmLoadError } from "@/components/project-management/pm-page-states";
import { StatusBadge, type StatusTone } from "@/components/shared/status-badge";
import { useAuthorization } from "@/hooks/useAuthorization";
import { cn } from "@/lib/utils";

/** An icon per directly-offered screen; the table itself is in the lib, which holds no JSX. */
const DIRECT_ACCESS_ICONS: Record<string, LucideIcon> = {
  "tower-progress": RadioTower,
  jmc: FileCheck2,
  survey: Compass,
  "requirement-planner": CalendarClock,
  indent: ListChecks,
  rfq: FileSearch,
  "purchase-orders": ShoppingCart,
  drawing: PenTool,
  "manufacturing-clearance": Factory,
  inspections: ClipboardCheck,
  mdcc: FileStack,
  "dispatch-instructions": Truck,
  grn: PackageCheck,
  mvac: ClipboardCheck,
  boq: ClipboardList,
  mdl: FileStack,
  supply: Package,
  civil: Building2,
  erection: HardHat,
  dpr: Activity,
  "site-progress": Activity,
  controls: ShieldCheck,
  documents: FolderOpen,
  reports: FileBarChart2,
  settings: Settings,
};
const MODULE_NAME = "Project Management";
const PROJECTS_COLLECTION = "projectManagementProjects";

type ProjectMapping = {
  id: string;
  projectName: string;
  globalProjectId: string;
  globalProjectName: string;
  globalProjectSite?: string;
  description?: string;
  startDate?: string;
  endDate?: string;
  status: "Active" | "Inactive";
  projectCode?: string;
  projectType?: ProjectType;
  scopes?: ProjectScope[];
  projectManagerName?: string;
  siteInChargeName?: string;
  team?: PmProjectTeam;
  lifecycle?: ProjectLifecycleState;
};

const formatDate = (value?: string) => {
  if (!value) return null;
  const date = new Date(`${value}T00:00:00`);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
};

const formatCount = (value: number) => new Intl.NumberFormat("en-IN").format(value);

const startOfToday = () => {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
};

/** Whole days from today to the completion date. Negative once it has passed. */
const daysRemaining = (endDate?: string): number | null => {
  if (!endDate) return null;
  const end = new Date(`${endDate}T00:00:00`);
  if (Number.isNaN(end.getTime())) return null;
  return Math.round((end.getTime() - startOfToday().getTime()) / 86_400_000);
};

/**
 * Elapsed share of the contract period, for the bar under the schedule figure.
 *
 * Measured to the start of today rather than to the millisecond: a figure that changes between
 * the server render and the client's is a hydration mismatch, and nobody needs this bar to move
 * during the day anyway.
 */
const elapsedSharePct = (startDate?: string, endDate?: string): number | null => {
  if (!startDate || !endDate) return null;
  const start = new Date(`${startDate}T00:00:00`).getTime();
  const end = new Date(`${endDate}T00:00:00`).getTime();
  if (Number.isNaN(start) || Number.isNaN(end) || end <= start) return null;
  return Math.min(Math.max(((startOfToday().getTime() - start) / (end - start)) * 100, 0), 100);
};

/** Per-scope accent, matching the tile colours the module already uses for each of them. */
const scopeAccent: Record<ProjectScopeKey, { gradient: string; icon: typeof FileStack; href: string }> = {
  engineering: { gradient: "from-sky-500 to-blue-600", icon: FileStack, href: "/project-management/mdl" },
  supply: { gradient: "from-cyan-500 to-blue-600", icon: Package, href: "/project-management/supply" },
  civil: { gradient: "from-stone-500 to-stone-700", icon: Building2, href: "/project-management/civil" },
  erection: { gradient: "from-orange-500 to-red-600", icon: HardHat, href: "/project-management/erection" },
};

const scopeTone: Record<ProjectScopeStage["tone"], StatusTone> = {
  ok: "success",
  warn: "warning",
  bad: "danger",
  idle: "neutral",
};

const severityTone: Record<"critical" | "warning" | "info", StatusTone> = {
  critical: "danger",
  warning: "warning",
  info: "info",
};

/** Where each attention target opens, relative to the module base. */
const targetPath: Record<ProjectAttentionTarget, string> = {
  boq: "boq/costing",
  "requirement-planner": "requirement-planner",
  indent: "indent/register",
  rfq: "rfq/register",
  mdl: "mdl",
  "purchase-orders": "purchase-orders",
  inspections: "inspections",
  mdcc: "mdcc/documents",
  "dispatch-instructions": "dispatch-instructions/documents",
  grn: "grn/documents",
  mvac: "mvac/documents",
  projects: "projects",
  civil: "civil",
  jmc: "jmc/log",
};

/** The registers "Coming up" takes its dates from. */
const UPCOMING_REGISTERS: readonly TowerRegister[] = ["purchaseOrders", "mdlDrawings", "workPackages", "boqItems"];

/** How many alerts show before the rest are asked for. */
const ATTENTION_SHOWN = 6;

const isRead = (figure: TowerFigure | undefined): figure is TowerFigure => Boolean(figure) && !figure?.missing.length;

/** A figure in the space of a card: "₹1.49 Cr", "Not loaded", "—". */
const shortValue = (figure: TowerFigure | undefined) => (figure ? towerValueText(figure, { short: true }) : "—");

/** A circular gauge for the overall figure. Plain SVG — one number does not need a chart library. */
function ProgressRing({ value }: { value: number | null }) {
  const radius = 26;
  const circumference = 2 * Math.PI * radius;
  const filled = value === null ? 0 : (Math.min(Math.max(value, 0), 100) / 100) * circumference;
  return (
    <svg viewBox="0 0 64 64" className="h-[72px] w-[72px] shrink-0" role="img" aria-label={value === null ? "No figure" : `${value}% complete`}>
      <circle cx="32" cy="32" r={radius} fill="none" stroke="hsl(var(--muted))" strokeWidth="6" />
      {/* Left out at nothing: the round ends of an empty arc still draw a dot. */}
      {filled > 0 ? (
        <circle
          cx="32"
          cy="32"
          r={radius}
          fill="none"
          stroke="url(#pm-ring)"
          strokeWidth="6"
          strokeLinecap="round"
          strokeDasharray={`${filled} ${circumference}`}
          transform="rotate(-90 32 32)"
        />
      ) : null}
      <defs>
        <linearGradient id="pm-ring" x1="0" x2="1">
          <stop offset="0" stopColor="#14b8a6" />
          <stop offset="0.5" stopColor="#6366f1" />
          <stop offset="1" stopColor="#db2777" />
        </linearGradient>
      </defs>
      <text
        x="32"
        y="36"
        textAnchor="middle"
        className="fill-foreground text-[15px] font-bold"
      >
        {value === null ? "—" : `${Math.round(value)}%`}
      </text>
    </svg>
  );
}

function KpiCard({
  label,
  value,
  detail,
  fillPct,
  gradient,
  isLoading,
  className,
}: {
  label: string;
  value: string;
  detail: string;
  fillPct: number | null;
  gradient: string;
  isLoading: boolean;
  className?: string;
}) {
  return (
    <div className={cn("min-w-0 rounded-2xl border border-border/50 bg-card p-3 sm:p-4", className)}>
      <p className="text-[11.5px] font-bold uppercase tracking-wide text-muted-foreground">{label}</p>
      {isLoading ? (
        <Skeleton className="mt-1 h-7 w-24" />
      ) : (
        <p className="text-xl font-extrabold leading-tight tracking-tight sm:text-[22px]">{value}</p>
      )}
      <p className="mt-0.5 text-[11.5px] font-medium text-muted-foreground">{detail}</p>
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted">
        <div
          className={cn("h-full rounded-full bg-gradient-to-r", gradient)}
          style={{ width: `${Math.min(Math.max(fillPct ?? 0, 0), 100)}%` }}
        />
      </div>
    </div>
  );
}

export default function ProjectManagementPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { can, canReachPmProject, isLoading: isAuthLoading } = useAuthorization();
  const [projects, setProjects] = useState<ProjectMapping[]>([]);
  const [isFetchingProjects, setIsFetchingProjects] = useState(true);
  const [hasProjectsFailed, setHasProjectsFailed] = useState(false);
  const [projectLoads, setProjectLoads] = useState(0);
  const [isShowingAllAttention, setIsShowingAllAttention] = useState(false);

  // Every tile, figure and link answers to its own permission. These used to fall back on BOQ View
  // (and DPR on Civil/Erection), which made BOQ View a master key to the whole module and lit up
  // tiles whose screens then refused the same person.
  const canViewModule = can("View Module", MODULE_NAME);
  const canViewBoq = can("View", `${MODULE_NAME}.BOQ`);
  const canViewMdl = can("View", `${MODULE_NAME}.MDL`);
  const canViewSupply = can("View", `${MODULE_NAME}.Supply`);
  const canViewCivil = can("View", `${MODULE_NAME}.Civil`);
  const canViewErection = can("View", `${MODULE_NAME}.Erection`);
  const canViewDpr = can("View", DPR_PERMISSION_RESOURCE);
  // Site staff with only Site progress still reach Daily Progress: their daily entry.
  const canViewSiteProgress = can("View", DPR_SITE_PERMISSION_RESOURCE);
  const canViewControls =
    can("View", `${MODULE_NAME}.Project Controls`) ||
    can("View", `${MODULE_NAME}.Baselines`) ||
    can("View", `${MODULE_NAME}.EVM`);
  const canViewDocuments = can("View", `${MODULE_NAME}.Documents`);
  const canViewReports = can("View", `${MODULE_NAME}.Reports`);
  const canViewPurchaseOrders = can("View", `${MODULE_NAME}.Purchase Orders`);
  // The Settings hub opens for anybody who may use at least one of its pages.
  const canViewSettings =
    can("View", `${MODULE_NAME}.Settings`) ||
    can("View", `${MODULE_NAME}.Project Mappings`) ||
    can("View", `${MODULE_NAME}.Clients`) ||
    can("View", `${MODULE_NAME}.Access`) ||
    can("Manage", `${MODULE_NAME}.Access`);
  /** Whether each "Needs attention" / "Coming up" row's register may be opened by this person. */
  const targetAllowed: Record<ProjectAttentionTarget, boolean> = {
    boq: canViewBoq,
    "requirement-planner": can("View", `${MODULE_NAME}.Requirement Planner`),
    indent: can("View", `${MODULE_NAME}.Indent`),
    rfq: can("View", `${MODULE_NAME}.RFQ`),
    mdl: canViewMdl,
    "purchase-orders": canViewPurchaseOrders,
    inspections: can("View", `${MODULE_NAME}.Inspections`),
    mdcc: can("View", `${MODULE_NAME}.MDCC`),
    "dispatch-instructions": can("View", `${MODULE_NAME}.Dispatch Instructions`),
    grn: can("View", `${MODULE_NAME}.GRN`),
    mvac: can("View", `${MODULE_NAME}.MVAC`),
    projects: canViewModule,
    civil: canViewCivil,
    jmc: can("View", `${MODULE_NAME}.JMC`),
  };
  /**
   * Screens this person may use that live inside a workspace they cannot open.
   *
   * A hub shows its scope's figures, so it rightly refuses anybody without its own View right
   * — which used to leave, say, a tower-line engineer granted only Tower Progress with no route
   * to it at all. These cards are that route. Somebody who can open the hub sees nothing new:
   * the ordinary way in already exists for them.
   */
  const canView = (resource: string) => can("View", resource);
  const directScreens = directAccessScreens(canView);
  /**
   * The landing screen opens for the module's own viewers, and for anybody whose only Project
   * Management right is a screen inside it — otherwise the door to that screen is behind a
   * door they cannot open. They get the way in and nothing else: no figures, no scopes, no
   * rail, because those are what View Module actually gates.
   *
   * What the way-in-only page offers: the workspaces and tiles this person may open, then the
   * screens stranded inside workspaces they may not. Without the workspaces, somebody with
   * Erection and Tower Progress (or only DPR, BOQ, Reports…) was refused here, because the cards
   * for those render only on the full page.
   */
  const wayIn = canViewModule ? [] : wayInScreens(canView);
  const canOpenLanding = canViewModule || wayIn.length > 0;

  const selectedProjectId = searchParams?.get("project") ?? "";

  useEffect(() => {
    // Nothing to load while auth is resolving, or for someone who cannot see the module; "not
    // loading" is derived from those below rather than written back through setState here.
    if (isAuthLoading || !canOpenLanding) return;

    let stale = false;
    const loadProjects = async () => {
      setIsFetchingProjects(true);
      try {
        const snapshot = await getDocs(collection(db, PROJECTS_COLLECTION));
        const activeProjects = snapshot.docs
          .map((projectDoc) => ({ id: projectDoc.id, ...projectDoc.data() }) as ProjectMapping)
          // Only the projects this person holds a Project Management right on.
          .filter((project) => project.status === "Active" && canReachPmProject(project.globalProjectId))
          .sort((a, b) => a.projectName.localeCompare(b.projectName));
        if (stale) return;
        setProjects(activeProjects);
        setHasProjectsFailed(false);
      } catch (error) {
        console.error("Failed to load Project Management projects:", error);
        // What was loaded before stays; the failure is said on the page, not shown as "no projects".
        if (!stale) setHasProjectsFailed(true);
      } finally {
        if (!stale) setIsFetchingProjects(false);
      }
    };

    void loadProjects();
    return () => {
      stale = true;
    };
  }, [canOpenLanding, canReachPmProject, isAuthLoading, projectLoads]);

  // Only loading when a load is actually going to happen.
  const isLoadingProjects = isFetchingProjects && canOpenLanding;

  const selectedProject = useMemo(
    () => projects.find((project) => project.id === selectedProjectId) ?? null,
    [projects, selectedProjectId],
  );

  const {
    partial,
    failed,
    isLoading: isLoadingSummary,
    error: summaryError,
    reload: reloadSummary,
  } = useControlTowerSummary(selectedProject, canViewModule);
  // With whatever could be read: a figure whose register failed has no value and says so.
  const report = useMemo(() => (partial ? buildTowerReport(partial, failed) : null), [partial, failed]);
  const figure = (section: TowerFigureSection, key: string) =>
    report?.figures[section].find((entry) => entry.key === key);
  const overall = figure("schedule", "overall");
  const boqValue = figure("cost", "boqValue");
  const committed = figure("cost", "committed");
  const committedPct = figure("cost", "committedPct");
  const balance = figure("cost", "balance");
  const isOverBudget = Boolean(partial?.cost.overBudget) && isRead(balance);
  /** What a card says in place of a detail: still coming, or not coming. */
  const pendingDetail = isLoadingSummary ? "Loading" : "Could not be loaded";

  const handleProjectChange = (projectId: string) => {
    router.replace(`/project-management?project=${encodeURIComponent(projectId)}`);
  };

  const withProject = (path: string) =>
    `${path}?project=${encodeURIComponent(selectedProject?.id ?? "")}`;

  const scheduleDays = daysRemaining(selectedProject?.endDate);
  const lifecycle = selectedProject ? resolveLifecycle(selectedProject) : null;

  /** The chips under the project's name on the band. */
  const projectFacts = [
    { label: "Code", value: selectedProject?.projectCode },
    { label: "Site", value: selectedProject?.globalProjectSite },
    { label: "PM", value: selectedProject?.projectManagerName },
  ].filter((fact) => Boolean(fact.value));

  const elapsedPct = elapsedSharePct(selectedProject?.startDate, selectedProject?.endDate);

  const dataCards = [
    {
      show: canViewBoq,
      href: withProject("/project-management/boq"),
      title: "BOQ",
      description: "Costing and operational BOQs, with every gate quantity alongside.",
      icon: ClipboardList,
      gradient: "from-emerald-500 to-green-600",
      stats:
        partial && isRead(boqValue)
          ? [
              { label: "items", value: formatCount(partial.boq.itemCount) },
              { label: "BOQ value", value: shortValue(boqValue) },
              { label: "surveyed", value: `${Math.round(partial.boq.surveyCoveragePct)}%` },
            ]
          : [],
    },
    {
      show: canViewDpr || canViewSiteProgress,
      href: `${canViewDpr ? DPR_BASE_PATH : DPR_SITE_BASE_PATH}?project=${encodeURIComponent(selectedProject?.id ?? "")}`,
      title: "Daily Progress",
      description: "Projected against actual work, day by day, on Civil and Erection BOQ lines.",
      icon: Activity,
      gradient: "from-amber-500 to-orange-600",
      stats: [],
    },
    {
      show: canViewControls,
      href: withProject("/project-management/controls"),
      title: "Project Controls",
      description: "Risks, issues, NCR, safety, milestones, baseline and earned value.",
      icon: ShieldCheck,
      gradient: "from-violet-500 to-purple-700",
      stats: [],
    },
    {
      show: canViewDocuments,
      href: withProject("/project-management/documents"),
      title: "Documents",
      description: "Drawings, certificates and other filed evidence for this project.",
      icon: FolderOpen,
      gradient: "from-fuchsia-500 to-purple-600",
      stats: [],
    },
    {
      show: canViewReports,
      href: withProject("/project-management/reports"),
      title: "Reports",
      description: "Commercial, engineering, procurement and site-control indicators.",
      icon: FileBarChart2,
      gradient: "from-indigo-500 to-blue-700",
      stats: [
        ...(isRead(committed) ? [{ label: "committed", value: shortValue(committed) }] : []),
        ...(isRead(committedPct) && committedPct.value !== null
          ? [{ label: "of BOQ value", value: shortValue(committedPct) }]
          : []),
      ],
    },
  ].filter((card) => card.show);

  // A plain filter over at most four items — cheap enough that memoizing it only gave the React
  // compiler a dependency record to object to.
  const scopeAllowed: Record<ProjectScopeKey, boolean> = {
    engineering: canViewMdl,
    supply: canViewSupply,
    civil: canViewCivil,
    erection: canViewErection,
  };
  const hasScopes = Object.values(scopeAllowed).some(Boolean);
  const visibleScopes = (partial?.scopes ?? [])
    // Numbered before any is left out: Civil is step 3 also for somebody who sees nothing else.
    .map((scope, index) => ({ ...scope, step: index + 1 }))
    .filter((scope) => scopeAllowed[scope.key])
    .map((scope) => {
      const reading = report?.scopes.find((entry) => entry.scope === scope.key);
      /** Said in place of the scope's figures when a register behind them could not be read. */
      return { ...scope, problem: reading?.missing.length ? reading.note : "" };
    });
  // A row about purchase orders is news only to someone who may open them.
  const attentionItems = report?.attention.filter((item) => targetAllowed[item.target]) ?? [];
  const upcomingItems = partial?.upcoming.filter((item) => targetAllowed[item.target]) ?? [];
  const shownAttention = isShowingAllAttention ? attentionItems : attentionItems.slice(0, ATTENTION_SHOWN);
  /** What the two lists could not look at, so a short list is never taken for a clean one. */
  const notChecked = {
    attention: towerRegisterNames(report?.unreadFor.attention ?? []),
    upcoming: towerRegisterNames(UPCOMING_REGISTERS.filter((name) => failed.includes(name))),
  };
  /** Beside one or no other card, Schedule closes the phone's two-column row. */
  const isScheduleWide = canViewBoq === canViewPurchaseOrders;

  /** Said under the title on both versions of the page, so a failed load never reads as "none". */
  const projectNotices = (
    <>
      {hasProjectsFailed ? (
        <PmLoadError
          message="The projects could not be loaded. Check your connection."
          retrying={isLoadingProjects}
          onRetry={() => setProjectLoads((count) => count + 1)}
        />
      ) : null}
      {selectedProjectId && !selectedProject && !isLoadingProjects && !hasProjectsFailed ? (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            The project in this link is not active, or you do not have access to it. Choose another one
            above.
          </span>
        </div>
      ) : null}
    </>
  );

  /** The way in to the screens this person may use; rendered on both versions of the page. */
  const renderWayIn = (screensToOffer: typeof directScreens, subtitle: string) =>
    screensToOffer.length > 0 ? (
          <section>
            <div className="mb-3 flex items-center gap-2.5">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-sky-400 to-blue-600 text-white">
                <KeyRound className="h-4 w-4" />
              </span>
              <div className="min-w-0">
                <h2 className="text-base font-bold">Open directly</h2>
                <p className="text-xs text-muted-foreground">
                  {subtitle}
                </p>
              </div>
              <span className="hidden h-px flex-1 bg-border sm:block" />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 2xl:grid-cols-3">
              {screensToOffer.map((screen) => {
                const Icon = DIRECT_ACCESS_ICONS[screen.key] ?? Package;
                return (
                  <Link
                    key={screen.key}
                    href={selectedProject ? withProject(screen.path) : "#"}
                    aria-disabled={!selectedProject}
                    onClick={(event) => {
                      if (!selectedProject) event.preventDefault();
                    }}
                    className={cn(
                      "group flex items-start gap-3 rounded-2xl border border-border/60 bg-card p-3.5 no-underline transition",
                      selectedProject
                        ? "hover:-translate-y-0.5 hover:shadow-lg"
                        : "cursor-not-allowed opacity-60",
                    )}
                  >
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-sky-400 to-blue-600 text-white shadow-sm">
                      <Icon className="h-4 w-4" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-bold">{screen.title}</p>
                      <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                        {screen.description}
                      </p>
                    </div>
                    <ArrowRight className="mt-1 h-4 w-4 shrink-0 text-muted-foreground transition group-hover:translate-x-0.5" />
                  </Link>
                );
              })}
            </div>
          </section>
    ) : null;

  if (isAuthLoading) {
    return (
      <main className="min-h-[calc(100dvh-4rem)] space-y-5 p-4 sm:p-6">
        <Skeleton className="h-56 w-full rounded-3xl" />
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {[1, 2, 3, 4].map((index) => (
            <Skeleton key={index} className="h-48 rounded-2xl" />
          ))}
        </div>
      </main>
    );
  }

  if (!canOpenLanding) {
    return (
      <main className="min-h-[calc(100dvh-4rem)] p-4 sm:p-6">
        <PageHeader title={MODULE_NAME} icon={FolderKanban} />
        <PmAccessDenied what="open Project Management" />
      </main>
    );
  }

  /*
   * The way-in-only page: for somebody who has a screen inside Project Management but not the
   * module itself. It carries the project picker and their screens — the figures, the scopes and
   * the rail are what View Module gates, and none of them render here.
   */
  if (!canViewModule) {
    return (
      <main className="min-h-[calc(100dvh-4rem)] space-y-5 p-4 sm:p-6">
        <PageHeader title={MODULE_NAME} icon={FolderKanban} />

        <div className="max-w-md">
          {isLoadingProjects ? (
            <Skeleton className="h-11 w-full rounded-xl" />
          ) : (
            <Select value={selectedProjectId} onValueChange={handleProjectChange}>
              <SelectTrigger className="h-11 rounded-xl text-left">
                <div className="flex min-w-0 items-center gap-2">
                  <FolderOpen className="h-4 w-4 shrink-0 text-muted-foreground" />
                  <SelectValue placeholder="Select a project to open it" />
                </div>
              </SelectTrigger>
              <SelectContent>
                {projects.map((project) => (
                  <SelectItem key={project.id} value={project.id}>
                    {project.projectName}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          {!selectedProject && projects.length > 0 ? (
            <p className="mt-2 text-xs text-muted-foreground">
              Choose a project to open your screens on it.
            </p>
          ) : null}
        </div>

        {projectNotices}
        {renderWayIn(wayIn, "Yours to use in this module")}
      </main>
    );
  }

  return (
    <main className="min-h-[calc(100dvh-4rem)] space-y-5 p-4 sm:p-6">
      {/* ── Hero ─────────────────────────────────────────────────────────────────────────── */}
      <HeroBand
        icon={FolderKanban}
        crumbs={[{ label: "Modules", href: "/" }, { label: MODULE_NAME }]}
        title={selectedProject ? selectedProject.projectName : MODULE_NAME}
        badge={lifecycle ? <StatusBadge status={lifecycle} dot /> : undefined}
        meta={
          projectFacts.length > 0 ? (
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
              {projectFacts.map((fact) => (
                <span
                  key={fact.label}
                  className="rounded-full border border-white/25 bg-white/10 px-2 py-0.5 text-[11px] font-medium text-violet-100 sm:px-2.5 sm:text-xs"
                >
                  {fact.label} <b className="text-white">{fact.value}</b>
                </span>
              ))}
            </div>
          ) : undefined
        }
        actionsClassName="pm-band-actions w-full sm:w-80 sm:shrink"
        actions={
          isLoadingProjects ? (
            <Skeleton className="h-11 w-full rounded-xl bg-white/20" />
          ) : (
            <Select value={selectedProjectId} onValueChange={handleProjectChange}>
              <SelectTrigger aria-label="Project" className="h-11 w-full min-w-0 text-left">
                <div className="flex min-w-0 items-center gap-2">
                  <FolderOpen className="h-4 w-4 shrink-0" />
                  <span className="min-w-0 truncate">
                    <SelectValue placeholder="Select a project to open it" />
                  </span>
                </div>
              </SelectTrigger>
              <SelectContent>
                {projects.map((project) => (
                  <SelectItem key={project.id} value={project.id}>
                    {project.projectName}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )
        }
      >
        <div className="text-foreground">
          {/* KPIs — blank until a project is chosen, rather than showing zeroes for nothing. */}
          {selectedProject ? (
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <div className="col-span-2 flex items-center gap-3 rounded-2xl border border-border/50 bg-card p-3 sm:p-4 lg:col-span-1">
                {isLoadingSummary ? (
                  <Skeleton className="h-[72px] w-[72px] shrink-0 rounded-full" />
                ) : (
                  <ProgressRing value={overall?.value ?? null} />
                )}
                <div className="min-w-0">
                  <p className="text-sm font-bold leading-tight">Overall progress</p>
                  <p className="text-[11.5px] leading-snug text-muted-foreground">
                    {overall?.missing.length ? overall.note : "Mean of the scopes that have something recorded"}
                  </p>
                </div>
              </div>
              {/* Commercial figures: the BOQ's value is the BOQ's to show, and what has been
                  committed against it is the purchase orders'. */}
              {canViewBoq ? (
                <KpiCard
                  label="BOQ value"
                  value={shortValue(boqValue)}
                  detail={boqValue?.note ?? pendingDetail}
                  fillPct={isRead(boqValue) && boqValue.value ? 100 : 0}
                  gradient="from-sky-400 to-blue-600"
                  isLoading={isLoadingSummary}
                />
              ) : null}
              {canViewPurchaseOrders ? (
                <KpiCard
                  label="Committed"
                  value={shortValue(committed)}
                  detail={
                    !committed
                      ? pendingDetail
                      : isRead(committed) && isRead(committedPct) && committedPct.value !== null
                        ? `${shortValue(committedPct)} of BOQ value · POs and work orders`
                        : isRead(committed) && committedPct
                          ? committedPct.note
                          : committed.note
                  }
                  fillPct={isRead(committedPct) ? committedPct.value : null}
                  gradient={isOverBudget ? "from-rose-400 to-red-600" : "from-emerald-400 to-teal-600"}
                  isLoading={isLoadingSummary}
                />
              ) : null}
              <KpiCard
                label="Schedule"
                value={
                  scheduleDays === null
                    ? "—"
                    : scheduleDays >= 0
                      ? `${formatCount(scheduleDays)} days`
                      : `${formatCount(Math.abs(scheduleDays))} days over`
                }
                detail={
                  selectedProject.endDate
                    ? `to completion · ${formatDate(selectedProject.endDate)}`
                    : "No completion date recorded"
                }
                fillPct={elapsedPct}
                gradient={
                  scheduleDays !== null && scheduleDays < 0
                    ? "from-rose-400 to-red-600"
                    : "from-amber-400 to-orange-600"
                }
                isLoading={false}
                className={isScheduleWide ? "max-lg:col-span-2" : undefined}
              />
            </div>
          ) : (
            <div className="rounded-2xl border border-dashed border-white/40 bg-white/10 p-5 text-center text-sm text-violet-100">
              No project selected. Progress, commitment and schedule appear here once you choose one.
            </div>
          )}
        </div>
      </HeroBand>

      {projectNotices}
      {summaryError ? (
        <PmLoadError
          message={
            report
              ? `${towerRegisterNames(report.unread)} could not be read. What depends on ${report.unread.length === 1 ? "it" : "them"} is marked below; everything else is up to date.`
              : summaryError
          }
          onRetry={() => void reloadSummary()}
        />
      ) : null}

      <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="min-w-0 space-y-6">
          {/* ── Delivery scopes ──────────────────────────────────────────────────────────── */}
          {hasScopes ? (
            <section>
              <div className="mb-3 flex items-center gap-2.5">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-sky-400 to-blue-600 text-white">
                  <TrendingUp className="h-4 w-4" />
                </span>
                <div className="min-w-0">
                  <h2 className="text-base font-bold">Delivery scopes</h2>
                  <p className="text-xs text-muted-foreground">
                    From drawing to erection, in the order the work happens
                  </p>
                </div>
                <span className="hidden h-px flex-1 bg-border sm:block" />
              </div>

              {!selectedProject ? (
                <Card className="rounded-2xl border-dashed">
                  <CardContent className="p-6 text-center text-sm text-muted-foreground">
                    Select a project to see how its four scopes are tracking.
                  </CardContent>
                </Card>
              ) : isLoadingSummary ? (
                <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 2xl:grid-cols-4">
                  {[1, 2, 3, 4].map((index) => (
                    <Skeleton key={index} className="h-56 rounded-2xl" />
                  ))}
                </div>
              ) : !report ? (
                <Card className="rounded-2xl border-dashed">
                  <CardContent className="p-6 text-center text-sm text-muted-foreground">
                    The scopes could not be loaded, so their progress is not known.
                  </CardContent>
                </Card>
              ) : (
                <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 2xl:grid-cols-4">
                  {visibleScopes.map((scope) => {
                    const accent = scopeAccent[scope.key];
                    const Icon = accent.icon;
                    return (
                      <Link
                        key={scope.key}
                        href={withProject(accent.href)}
                        className="group relative flex flex-col gap-3 overflow-hidden rounded-2xl border border-border/60 bg-card p-4 no-underline transition hover:-translate-y-0.5 hover:shadow-lg"
                      >
                        <span
                          className={cn(
                            "pointer-events-none absolute -right-12 -top-12 h-36 w-36 rounded-full bg-gradient-to-br opacity-10 blur-2xl",
                            accent.gradient,
                          )}
                        />
                        <span className="absolute right-3.5 top-3.5 text-[10.5px] font-extrabold uppercase tracking-widest text-muted-foreground/70">
                          Step {scope.step}
                        </span>

                        <div className="flex items-center gap-3">
                          <span
                            className={cn(
                              "flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br text-white shadow-sm",
                              accent.gradient,
                            )}
                          >
                            <Icon className="h-5 w-5" />
                          </span>
                          <div className="min-w-0 pr-10">
                            <p className="truncate text-sm font-bold leading-tight">{scope.label}</p>
                            <p className="line-clamp-2 text-[11.5px] leading-snug text-muted-foreground" title={scope.basis}>
                              {scope.basis}
                            </p>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-baseline gap-2">
                          <span className="text-2xl font-extrabold tracking-tight tabular-nums">
                            {scope.problem || scope.progressPct === null ? "—" : `${scope.progressPct}%`}
                          </span>
                          <span className="text-[11.5px] font-medium text-muted-foreground">
                            {scope.problem ? "not loaded" : scope.progressPct === null ? "nothing recorded" : "complete"}
                          </span>
                          <StatusBadge
                            status={scope.statusLabel}
                            tone={scope.problem ? "neutral" : scopeTone[scope.tone]}
                            className="ml-auto shrink-0"
                          >
                            {scope.problem ? "Not known" : scope.statusLabel}
                          </StatusBadge>
                        </div>

                        <div className="h-2 overflow-hidden rounded-full bg-muted">
                          <div
                            className={cn("h-full rounded-full bg-gradient-to-r", accent.gradient)}
                            style={{ width: `${scope.problem ? 0 : Math.min(Math.max(scope.progressPct ?? 0, 0), 100)}%` }}
                          />
                        </div>

                        {scope.problem ? (
                          <p className="rounded-lg bg-muted/60 px-2.5 py-2.5 text-xs font-medium text-rose-700">
                            {scope.problem}
                          </p>
                        ) : (
                          <div className="grid grid-cols-2 gap-1.5">
                            {scope.stats.map((stat) => (
                              <div key={stat.label} className="rounded-lg bg-muted/60 px-2.5 py-1.5">
                                <p className="text-[10px] font-bold uppercase tracking-wide text-muted-foreground">
                                  {stat.label}
                                </p>
                                <p className="text-[13px] font-semibold tabular-nums">{stat.value}</p>
                              </div>
                            ))}
                          </div>
                        )}

                        <div className="mt-auto flex items-center justify-between border-t border-dashed border-border pt-2.5 text-xs text-muted-foreground">
                          <span>Open {scope.label.toLowerCase()}</span>
                          <ArrowRight className="h-4 w-4 transition group-hover:translate-x-0.5 group-hover:text-foreground" />
                        </div>
                      </Link>
                    );
                  })}
                </div>
              )}
            </section>
          ) : null}

          {/* ── Project data ─────────────────────────────────────────────────────────────── */}
          {dataCards.length > 0 ? (
            <section>
              <div className="mb-3 flex items-center gap-2.5">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-emerald-400 to-green-600 text-white">
                  <ClipboardList className="h-4 w-4" />
                </span>
                <div className="min-w-0">
                  <h2 className="text-base font-bold">Project data</h2>
                  <p className="text-xs text-muted-foreground">
                    The quantities and paperwork every scope draws on
                  </p>
                </div>
                <span className="hidden h-px flex-1 bg-border sm:block" />
              </div>

              <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 2xl:grid-cols-3">
                {dataCards.map((card) => (
                  <Link
                    key={card.title}
                    href={selectedProject ? card.href : "#"}
                    aria-disabled={!selectedProject}
                    onClick={(event) => {
                      if (!selectedProject) event.preventDefault();
                    }}
                    className={cn(
                      "group relative flex flex-col gap-3 overflow-hidden rounded-2xl border border-border/60 bg-card p-4 no-underline transition",
                      selectedProject
                        ? "hover:-translate-y-0.5 hover:shadow-lg"
                        : "cursor-not-allowed opacity-60",
                    )}
                  >
                    <span
                      className={cn(
                        "pointer-events-none absolute -right-10 -top-10 h-32 w-32 rounded-full bg-gradient-to-br opacity-10 blur-2xl",
                        card.gradient,
                      )}
                    />
                    <div className="flex items-start gap-3">
                      <span
                        className={cn(
                          "flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br text-white shadow-sm",
                          card.gradient,
                        )}
                      >
                        <card.icon className="h-5 w-5" />
                      </span>
                      <div className="min-w-0">
                        <p className="text-sm font-bold">{card.title}</p>
                        <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                          {card.description}
                        </p>
                      </div>
                    </div>
                    {card.stats.length > 0 ? (
                      <div className="flex flex-wrap gap-1.5">
                        {card.stats.map((stat) => (
                          <span
                            key={stat.label}
                            className="rounded-lg bg-muted/60 px-2 py-1 text-[11.5px] font-medium text-muted-foreground"
                          >
                            <b className="text-foreground">{stat.value}</b> {stat.label}
                          </span>
                        ))}
                      </div>
                    ) : null}
                    <div className="mt-auto flex items-center justify-between border-t border-dashed border-border pt-2.5 text-xs text-muted-foreground">
                      <span>{selectedProject ? "Open" : "Select a project first"}</span>
                      <ArrowRight className="h-4 w-4 transition group-hover:translate-x-0.5 group-hover:text-foreground" />
                    </div>
                  </Link>
                ))}
              </div>
            </section>
          ) : null}
          {renderWayIn(directScreens, "Yours to use, inside a workspace you cannot open")}

        </div>

        {/* ── Rail ───────────────────────────────────────────────────────────────────────── */}
        <aside className="space-y-3.5 xl:sticky xl:top-20">
          <Card className="overflow-hidden rounded-2xl border-border/60">
            <CardHeader className="flex-row items-center justify-between space-y-0 p-4 pb-2">
              <CardTitle className="flex items-center gap-2 text-sm font-bold">
                <AlertTriangle className="h-4 w-4 text-amber-500" />
                Needs attention
                {attentionItems.length > 0 ? (
                  <StatusBadge status="count" tone="danger" className="px-2">
                    {attentionItems.length}
                  </StatusBadge>
                ) : null}
              </CardTitle>
            </CardHeader>
            <CardContent className="p-4 pt-0">
              {!selectedProject ? (
                <p className="py-3 text-xs text-muted-foreground">
                  Select a project to see what is waiting on someone.
                </p>
              ) : isLoadingSummary ? (
                <div className="space-y-2 py-1">
                  {[1, 2, 3].map((index) => (
                    <Skeleton key={index} className="h-10 rounded-lg" />
                  ))}
                </div>
              ) : !report ? (
                <p className="py-3 text-xs font-medium text-rose-700">
                  Not checked: the project summary could not be loaded.
                </p>
              ) : (
                <>
                  {notChecked.attention ? (
                    <p className="py-2 text-xs font-medium text-rose-700">Not checked: {notChecked.attention}.</p>
                  ) : null}
                  {attentionItems.length === 0 ? (
                    <p className="py-3 text-xs text-muted-foreground">
                      {notChecked.attention
                        ? "Nothing is flagged in what could be read."
                        : "Nothing is flagged on this project right now."}
                    </p>
                  ) : (
                    <ul className="divide-y divide-dashed divide-border">
                      {shownAttention.map((item) => (
                        <li key={item.key}>
                          <Link
                            href={withProject(`/project-management/${targetPath[item.target]}`)}
                            className="flex items-start gap-2.5 py-2.5 no-underline"
                          >
                            <div className="min-w-0 flex-1">
                              <p className="text-[12.5px] font-semibold leading-snug">{item.title}</p>
                              <p className="text-[11.5px] leading-snug text-muted-foreground">{item.note}</p>
                            </div>
                            <StatusBadge
                              status={item.severity}
                              tone={severityTone[item.severity]}
                              className="shrink-0"
                            >
                              {item.count > 0 ? formatCount(item.count) : item.severity}
                            </StatusBadge>
                          </Link>
                        </li>
                      ))}
                    </ul>
                  )}
                  {attentionItems.length > ATTENTION_SHOWN ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="mt-1 w-full text-xs text-muted-foreground"
                      aria-expanded={isShowingAllAttention}
                      onClick={() => setIsShowingAllAttention((isOpen) => !isOpen)}
                    >
                      {isShowingAllAttention
                        ? "Show fewer"
                        : `Show ${formatCount(attentionItems.length - ATTENTION_SHOWN)} more`}
                    </Button>
                  ) : null}
                </>
              )}
            </CardContent>
          </Card>

          <Card className="overflow-hidden rounded-2xl border-border/60">
            <CardHeader className="p-4 pb-2">
              <CardTitle className="flex items-center gap-2 text-sm font-bold">
                <CalendarClock className="h-4 w-4 text-sky-500" />
                Coming up
              </CardTitle>
            </CardHeader>
            <CardContent className="p-4 pt-0">
              {!selectedProject ? (
                <p className="py-3 text-xs text-muted-foreground">
                  Select a project to see what falls due next.
                </p>
              ) : isLoadingSummary ? (
                <div className="space-y-2 py-1">
                  {[1, 2, 3].map((index) => (
                    <Skeleton key={index} className="h-10 rounded-lg" />
                  ))}
                </div>
              ) : !report ? (
                <p className="py-3 text-xs font-medium text-rose-700">
                  Not checked: the project summary could not be loaded.
                </p>
              ) : upcomingItems.length === 0 && !notChecked.upcoming ? (
                <p className="py-3 text-xs text-muted-foreground">
                  Nothing dated falls due in the next 45 days.
                </p>
              ) : (
                <>
                  {notChecked.upcoming ? (
                    <p className="py-2 text-xs font-medium text-rose-700">Not checked: {notChecked.upcoming}.</p>
                  ) : null}
                  <ul className="divide-y divide-dashed divide-border">
                    {upcomingItems.map((item) => {
                      const date = new Date(`${item.date}T00:00:00`);
                      return (
                        <li key={item.id}>
                          <Link
                            href={withProject(`/project-management/${targetPath[item.target]}`)}
                            className="flex items-center gap-3 py-2.5 no-underline"
                          >
                            <div className="w-11 shrink-0 rounded-lg bg-muted/70 py-1 text-center leading-tight">
                              <p className="text-[15px] font-bold tabular-nums">
                                {String(date.getDate()).padStart(2, "0")}
                              </p>
                              <p className="text-[9.5px] font-extrabold uppercase text-muted-foreground">
                                {date.toLocaleDateString("en-IN", { month: "short" })}
                              </p>
                            </div>
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-[12.5px] font-semibold" title={item.title}>
                                {item.title}
                              </p>
                              <p className="truncate text-[11.5px] text-muted-foreground">
                                {item.detail}
                              </p>
                            </div>
                            <span className="shrink-0 text-[11px] font-semibold text-muted-foreground">
                              {item.daysAway === 0 ? "today" : `${item.daysAway}d`}
                            </span>
                          </Link>
                        </li>
                      );
                    })}
                  </ul>
                </>
              )}
            </CardContent>
          </Card>

          <Link
            href="/project-management/projects"
            className="flex items-center gap-3 rounded-2xl border border-dashed border-border bg-card/50 p-3.5 no-underline transition hover:border-border hover:bg-card"
          >
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-sky-300 to-blue-700 text-white">
              <FolderKanban className="h-4 w-4" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-[13.5px] font-bold">All projects</p>
              <p className="text-xs text-muted-foreground">
                Every project with code, scope, manager and status
              </p>
            </div>
            <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
          </Link>

          {canViewSettings ? (
            <Link
              href="/project-management/settings"
              className="flex items-center gap-3 rounded-2xl border border-dashed border-border bg-card/50 p-3.5 no-underline transition hover:border-border hover:bg-card"
            >
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-slate-400 to-slate-700 text-white">
                <Settings className="h-4 w-4" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-[13.5px] font-bold">Settings</p>
                <p className="text-xs text-muted-foreground">
                  Project mappings and module configuration
                </p>
              </div>
              <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
            </Link>
          ) : null}

          {selectedProject && canViewPurchaseOrders && isOverBudget ? (
            <div className="flex items-start gap-2.5 rounded-2xl border border-destructive/40 bg-destructive/5 p-3.5">
              <IndianRupee className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
              <p className="text-xs text-muted-foreground">
                Commitment is{" "}
                <b className="text-foreground">{shortValue(balance)}</b> over
                the BOQ value of this project.
              </p>
            </div>
          ) : null}
        </aside>
      </div>
    </main>
  );
}
