/**
 * The contract the Civil and Erection hubs are built on (execution-scope-hub.tsx).
 *
 * Both hubs are one page with a scope: hero, register tiles, planned-vs-actual curve (Erection adds
 * its tower line) and a rail — figures and charts only. No item lists and no row of action buttons
 * (the user, 2026-12-03: "dont keep such things in the dashboard"): the scope's BOQ lines have their
 * own page (scope-boq-page.tsx, /project-management/{civil|erection}/boq), opened from the BOQ tile.
 * Each section lives in its own file in this folder; this file holds what they share — the
 * per-scope look, the number formats, and the props each section takes — so the sections agree
 * without importing one another.
 *
 * Figures come from project-management-civil-progress.ts, which reads either scope: value is the
 * only common denominator (a BOQ mixes Cum, MT, Nos and lump sums), so every headline percentage is
 * a share of the scope's BOQ value and quantities stay per line.
 */

import { Building2, HardHat, type LucideIcon } from "lucide-react";
import type { StatusTone } from "@/components/shared/status-badge";
import type {
  CivilAttentionItem,
  CivilHeadline,
  CivilProgressPoint,
  CivilStatusTone,
  CivilSubcontractorSummary,
  CivilTodaySnapshot,
  CivilWorkItem,
  ExecutionHubScope,
} from "@/lib/project-management-civil-progress";
import type { ProjectTower, TowerProgressSummary } from "@/lib/project-management-tower-progress";
import type { WorkPackageSummary } from "@/lib/project-management-work-packages";

export type { ExecutionHubScope };

/* ── Look ───────────────────────────────────────────────────────────────────────────────────── */

export interface ExecutionHubTheme {
  /** The page title and the word used in sentences ("Nothing is flagged on erection"). */
  title: string;
  icon: LucideIcon;
  /** The icon chip in the hero. */
  iconGradient: string;
  /** The hero title's text gradient (used with bg-clip-text). */
  titleGradient: string;
  /** The three soft blobs behind the hero, left to right. */
  blobs: readonly [string, string, string];
  /** Hex stops for the physical-progress ring (SVG gradient, so not classes). */
  ring: readonly [string, string, string];
  /** Progress-bar fill on each BOQ line. */
  bar: string;
}

export const EXECUTION_HUB_THEMES: Record<ExecutionHubScope, ExecutionHubTheme> = {
  Civil: {
    title: "Civil",
    icon: Building2,
    iconGradient: "from-stone-400 to-stone-700",
    titleGradient: "from-stone-600 via-orange-600 to-green-600",
    blobs: ["bg-orange-200/50", "bg-stone-300/50", "bg-green-200/50"],
    ring: ["#a8a29e", "#ea580c", "#16a34a"],
    bar: "from-stone-400 to-stone-600",
  },
  Erection: {
    title: "Erection",
    icon: HardHat,
    iconGradient: "from-orange-500 to-red-600",
    titleGradient: "from-orange-600 via-red-600 to-violet-600",
    blobs: ["bg-orange-200/50", "bg-red-200/50", "bg-violet-200/50"],
    ring: ["#f97316", "#dc2626", "#7c3aed"],
    bar: "from-orange-400 to-red-500",
  },
};

/** Chart series colours — the same in both scopes, so "actual" always reads the same. */
export const HUB_SERIES_COLORS = {
  planned: "#94a3b8",
  actual: "#ea580c",
  certified: "#16a34a",
} as const;

/* ── Formats ────────────────────────────────────────────────────────────────────────────────── */

/** Rupees; a crore and above in compact form (₹1.44 Cr) so the hero tiles never wrap. */
export const formatHubCurrency = (value: number) =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: value >= 10_000_000 ? 2 : 0,
    notation: value >= 10_000_000 ? "compact" : "standard",
  }).format(value);

export const formatHubQty = (value: number) =>
  new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 }).format(value);

/** A share, or "—" when there is nothing to take a share of (never a false 0%). */
export const formatHubPct = (value: number | null) => (value === null ? "—" : `${Math.round(value)}%`);

/** yyyy-mm-dd → "03 Dec". */
export const formatHubDate = (isoDate: string) => {
  if (!isoDate) return "—";
  const date = new Date(`${isoDate}T00:00:00`);
  return Number.isNaN(date.getTime())
    ? isoDate
    : date.toLocaleDateString("en-IN", { day: "2-digit", month: "short" });
};

/** Today as yyyy-mm-dd, local time. */
export const hubTodayIso = () => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
};

export const HUB_TONE_BADGE: Record<CivilStatusTone, StatusTone> = {
  ok: "success",
  warn: "warning",
  bad: "danger",
  idle: "neutral",
};

/** How far back the S-curve looks. "All" starts at the earliest record there is. */
export const HUB_RANGES = [
  { key: "8w", label: "8 weeks", weeks: 8 },
  { key: "16w", label: "16 weeks", weeks: 16 },
  { key: "all", label: "All", weeks: 0 },
] as const;

export type HubRangeKey = (typeof HUB_RANGES)[number]["key"];

/* ── Links ──────────────────────────────────────────────────────────────────────────────────── */

/**
 * Where the hub's tiles and links lead, already checked against the viewer's rights: null means
 * the viewer cannot open that screen, so its tile or link is not offered.
 */
export interface HubLinks {
  /** The scope's own BOQ page — every line with its progress (anyone who can open the hub). */
  scopeBoq: string;
  /** BOQ costing, filtered to this scope (BOQ View). */
  boq: string | null;
  /** Daily Progress filtered to this scope, or Site progress for site-only staff. */
  dpr: string | null;
  /** The JMC register (JMC View). */
  jmc: string | null;
  /** Subcontractors Management for this project (any of its rights, project-scoped). */
  subcontractors: string | null;
  /** Tower Progress (Erection only; Tower Progress View). */
  towerProgress: string | null;
  /** The scope's work-package register (Erection only; the scope's own View). */
  workPackages: string | null;
}

/* ── Data ───────────────────────────────────────────────────────────────────────────────────── */

export interface HubProjectMapping {
  id: string;
  projectName: string;
  globalProjectId: string;
  globalProjectName: string;
}

/** The tower line, for the Erection hub. */
export interface HubTowerLine {
  summary: TowerProgressSummary;
  /** Every tower, in line order (compareTowers: Location No first). */
  towers: ProjectTower[];
}

/** Everything the hub shows, from useExecutionHubData(scope, mappingId). */
export interface ExecutionHubData {
  scope: ExecutionHubScope;
  mappingId: string;
  /** Rights or the project mapping still resolving — show the page skeleton. */
  isResolving: boolean;
  /** The scope's own View right (`Project Management.Civil` / `.Erection`). */
  canView: boolean;
  /** null once resolved means no project chosen, or the mapping does not exist. */
  mapping: HubProjectMapping | null;
  /** The registers are loading (first load or a refresh). */
  isLoading: boolean;
  /** A message when the registers could not be read; "" otherwise. */
  loadError: string;
  /** Read the registers again. */
  reload: () => void;
  /** yyyy-mm-dd. */
  today: string;
  headline: CivilHeadline;
  /** Every BOQ line of the scope, under way or not (buildCivilWorkItems with includeIdle). */
  boqLines: CivilWorkItem[];
  /** The lines planned, worked or certified — worst shortfall first. */
  underWay: CivilWorkItem[];
  todaySnapshot: CivilTodaySnapshot | null;
  subcontractors: CivilSubcontractorSummary[];
  /** What is wrong right now, worst first (Erection adds the tower line's own flags). */
  attention: CivilAttentionItem[];
  curve: {
    rangeKey: HubRangeKey;
    setRangeKey: (key: HubRangeKey) => void;
    points: CivilProgressPoint[];
    /** Anything at all to plot in the window. */
    hasData: boolean;
  };
  /** Erection, with Tower Progress View and at least one tower; null otherwise. */
  towers: HubTowerLine | null;
  /** Erection: the work-package register's summary; null for Civil or when it could not be read. */
  workPackages: WorkPackageSummary | null;
  links: HubLinks;
}

/* ── Section props ──────────────────────────────────────────────────────────────────────────── */

export interface HubHeroProps {
  scope: ExecutionHubScope;
  mappingId: string;
  projectName: string;
  headline: CivilHeadline;
  isLoading: boolean;
}

/** One register tile: what the screen is, three figures, and a one-line footer. */
export interface HubTile {
  key: string;
  href: string;
  title: string;
  description: string;
  icon: LucideIcon;
  /** Icon chip and glow gradient. */
  gradient: string;
  stats: Array<{ label: string; value: string; hot?: boolean }>;
  footer: string;
}

export interface HubRegisterTilesProps {
  data: ExecutionHubData;
}

export interface HubProgressCurveProps {
  scope: ExecutionHubScope;
  points: CivilProgressPoint[];
  hasData: boolean;
  isLoading: boolean;
  rangeKey: HubRangeKey;
  onRangeChange: (key: HubRangeKey) => void;
}

export interface HubTowerLineCardProps {
  line: HubTowerLine;
  /** Tower Progress, or null when the viewer cannot open it. */
  href: string | null;
  isLoading: boolean;
}

export interface HubBoqLinesProps {
  scope: ExecutionHubScope;
  boqLines: CivilWorkItem[];
  underWay: CivilWorkItem[];
  isLoading: boolean;
  /** BOQ costing for the scope, or null without BOQ View. */
  fullBoqHref: string | null;
}

export interface HubRailProps {
  scope: ExecutionHubScope;
  isLoading: boolean;
  todaySnapshot: CivilTodaySnapshot | null;
  attention: CivilAttentionItem[];
  subcontractors: CivilSubcontractorSummary[];
  /** Subcontractors Management, or null when the viewer has none of its rights. */
  subcontractorsHref: string | null;
}
