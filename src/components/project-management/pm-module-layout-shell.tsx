"use client";

/**
 * A Project Management sub-module's own sidebar — Indent, RFQ, Purchase Orders, Manufacturing
 * Clearance, Inspections, Survey, MDCC, Dispatch Instructions, GRN, BOQ and Project Controls — the
 * way Daily Progress, Tower Progress, JMC and MVAC already have theirs. Supply, Civil and Erection
 * have none (the user, 2026-12-24): their dashboards' tiles open the pages.
 *
 * The user's call (2026-12-16): no sidebar for Project Management as a whole; each sub-module gets
 * one listing its own pages instead of a hub of link cards — its dashboard, New, its register (and
 * the register's views, where they are pages of their own), one entry per configured approval
 * stage, the pages it works with, and Settings (one entry: what is a card on the Settings page is
 * not listed here as well). Each sub-module's `layout.tsx` mounts this with its key.
 *
 * Every entry answers to its own right, checked on the open project; links carry the project
 * (`?project=`). Pages render inside `PmInModuleShell`, so the PM kit drops its padding
 * (`pm-shell.tsx`), and a screen's own rail (`PmSidebar`: a register's All / Draft / Approved…, a
 * stage page's stage counts) is handed to this sidebar through `PmRailHostContext` instead of being
 * drawn on the page — see `withRail`. The older pages' own padded `<main>` is neutralised by
 * `[data-pm-shell]` in `styles/module-shell.css`.
 */

import { useContext, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  AlertTriangle,
  ArrowLeft,
  Calculator,
  CalendarClock,
  ClipboardCheck,
  ClipboardList,
  Compass,
  Factory,
  FileBarChart2,
  FileCheck2,
  FilePlus2,
  FileSearch,
  FileText,
  Flag,
  GitMerge,
  GitPullRequestArrow,
  HardHat,
  Layers,
  LayoutDashboard,
  LineChart,
  ListChecks,
  ListPlus,
  ListTree,
  PackageCheck,
  MessageSquareWarning,
  PenLine,
  Settings,
  ShieldAlert,
  ShieldCheck,
  ShoppingCart,
  Truck,
  UploadCloud,
  type LucideIcon,
} from "lucide-react";
import { PmModuleDenied } from "@/components/project-management/pm-module-denied";
import { useStageLinks, type StageWorkflow } from "@/components/project-management/workflow-stage-links";
import { permissionModules } from "@/lib/permissions";
import { useAuthorization } from "@/hooks/useAuthorization";
import { PmProjectScopeContext } from "@/hooks/pm-project-scope-context";
import {
  ModuleShell,
  type ModuleNavGroup,
  type ModuleNavItem,
  type ModuleNavTone,
} from "@/components/shared/module-shell";
import {
  PmInModuleShell,
  PmRailHostContext,
  type PmHostedRail,
} from "@/components/project-management/pm-shell";
import { DEFAULT_INDENT_STEPS, INDENT_WORKFLOW_DOC_ID } from "@/lib/project-management-indent-workflow";
import { DEFAULT_RFQ_AWARD_STEPS, RFQ_AWARD_WORKFLOW_DOC_ID } from "@/lib/project-management-rfq-workflow";
import { DEFAULT_PO_ISSUE_STEPS, PO_ISSUE_WORKFLOW_DOC_ID } from "@/lib/project-management-po-workflow";
import { DEFAULT_MC_CLEARANCE_STEPS, MC_CLEARANCE_WORKFLOW_DOC_ID } from "@/lib/project-management-mc-workflow";
import {
  DEFAULT_INSPECTION_RESULT_STEPS,
  INSPECTION_RESULT_WORKFLOW_DOC_ID,
} from "@/lib/project-management-inspection-workflow";
import { DEFAULT_SURVEY_STEPS, SURVEY_WORKFLOW_DOC_ID } from "@/lib/project-management-survey-workflow";

const MODULE = "Project Management";
const BASE = "/project-management";

/* ── The sub-modules ────────────────────────────────────────────────────────────────────────── */

interface SubmodulePage {
  id: string;
  label: string;
  /** What the phone's bar calls it, where the label would be cut. */
  shortLabel?: string;
  /** Under the sub-module's own path (`new`), or a full path from the site root (`/project-management/jmc`). */
  path: string;
  icon: LucideIcon;
  /** The right that opens it… */
  action: string;
  /** …on this resource (full name); the sub-module's own when left out. */
  resource?: string;
  /** Extra query parameters besides the project. */
  query?: Record<string, string>;
  /** Build the path from the open project's name (Operational BOQ's URL carries it). */
  pathFromProject?: (projectName: string) => string;
}

interface Submodule {
  title: string;
  icon: LucideIcon;
  tone: ModuleNavTone;
  /** e.g. `indent` → `/project-management/indent`. */
  segment: string;
  /** Resource name under Project Management, e.g. `Indent`. */
  resource: string;
  /** Other resources (full names) whose rights also open the sub-module, e.g. Variation Orders. */
  alsoOpenedBy?: string[];
  pages: SubmodulePage[];
  /** The approval workflow whose stages are listed, if the sub-module has one. */
  workflow?: StageWorkflow;
  /** Pages after the stages (Survey's Reports). */
  trailing?: SubmodulePage[];
  /** Pages of other sub-modules this one works with, under "Related". */
  related?: SubmodulePage[];
  /** The sub-module's own Settings hub. */
  settings?: boolean;
}

const slugify = (text: string) =>
  text
    .toLowerCase()
    .replace(/\s+/g, "-")
    .replace(/[^\w-]+/g, "")
    .replace(/--+/g, "-")
    .replace(/^-+|-+$/g, "");

export const PM_SUBMODULES = {
  indent: {
    title: "Indent",
    icon: ListChecks,
    tone: "orange",
    segment: "indent",
    resource: "Indent",
    pages: [
      { id: "new", label: "New indent", shortLabel: "New", path: "new", icon: FilePlus2, action: "Add" },
      { id: "register", label: "Indent register", shortLabel: "Register", path: "register", icon: ListChecks, action: "View" },
    ],
    workflow: { docId: INDENT_WORKFLOW_DOC_ID, defaults: DEFAULT_INDENT_STEPS },
    related: [
      {
        id: "requirement-planner",
        label: "Requirement planner",
        shortLabel: "Planner",
        path: `${BASE}/requirement-planner`,
        icon: CalendarClock,
        action: "View",
        resource: `${MODULE}.Requirement Planner`,
      },
    ],
    settings: true,
  },
  rfq: {
    title: "RFQ",
    icon: FileSearch,
    tone: "purple",
    segment: "rfq",
    resource: "RFQ",
    pages: [
      { id: "new", label: "New RFQ", shortLabel: "New", path: "new", icon: FilePlus2, action: "Add" },
      { id: "register", label: "RFQ register", shortLabel: "Register", path: "register", icon: FileSearch, action: "View" },
    ],
    workflow: { docId: RFQ_AWARD_WORKFLOW_DOC_ID, defaults: DEFAULT_RFQ_AWARD_STEPS },
    settings: true,
  },
  "purchase-orders": {
    title: "Purchase Orders",
    icon: ShoppingCart,
    tone: "green",
    segment: "purchase-orders",
    resource: "Purchase Orders",
    pages: [
      { id: "new", label: "New PO", shortLabel: "New", path: "new", icon: FilePlus2, action: "Add" },
      { id: "register", label: "PO register", shortLabel: "Register", path: "register", icon: ShoppingCart, action: "View" },
    ],
    workflow: { docId: PO_ISSUE_WORKFLOW_DOC_ID, defaults: DEFAULT_PO_ISSUE_STEPS },
    settings: true,
  },
  "manufacturing-clearance": {
    title: "Manufacturing Clearance",
    icon: Factory,
    tone: "emerald",
    segment: "manufacturing-clearance",
    resource: "Manufacturing Clearance",
    pages: [
      { id: "new", label: "New MC", shortLabel: "New", path: "new", icon: FilePlus2, action: "Add" },
      { id: "register", label: "MC register", shortLabel: "Register", path: "documents", icon: Factory, action: "View" },
    ],
    workflow: { docId: MC_CLEARANCE_WORKFLOW_DOC_ID, defaults: DEFAULT_MC_CLEARANCE_STEPS, byChoice: true },
    settings: true,
  },
  inspections: {
    title: "Inspections",
    icon: ClipboardCheck,
    tone: "indigo",
    segment: "inspections",
    resource: "Inspections",
    pages: [
      { id: "new", label: "New call", shortLabel: "New", path: "new", icon: FilePlus2, action: "Request" },
      { id: "register", label: "Inspection register", shortLabel: "Register", path: "calls", icon: ClipboardCheck, action: "View" },
    ],
    workflow: {
      docId: INSPECTION_RESULT_WORKFLOW_DOC_ID,
      defaults: DEFAULT_INSPECTION_RESULT_STEPS,
      byChoice: true,
    },
    related: [
      {
        id: "inspection-reports",
        label: "Inspection reports",
        shortLabel: "Reports",
        path: `${BASE}/documents`,
        icon: FileText,
        action: "View",
        resource: `${MODULE}.Documents`,
        query: { category: "Inspection Report" },
      },
    ],
    settings: true,
  },
  survey: {
    title: "Survey",
    icon: Compass,
    tone: "rose",
    segment: "survey",
    resource: "Survey",
    pages: [
      { id: "record", label: "Record survey", shortLabel: "Record", path: "record", icon: PenLine, action: "Record" },
      { id: "register", label: "Survey register", shortLabel: "Register", path: "log", icon: ListChecks, action: "View" },
    ],
    workflow: { docId: SURVEY_WORKFLOW_DOC_ID, defaults: DEFAULT_SURVEY_STEPS },
    trailing: [{ id: "reports", label: "Reports", path: "reports", icon: FileBarChart2, action: "View Reports" }],
    settings: true,
  },
  mdcc: {
    title: "MDCC",
    icon: FileCheck2,
    tone: "fuchsia",
    segment: "mdcc",
    resource: "MDCC",
    pages: [
      { id: "new", label: "New MDCC", shortLabel: "New", path: "new", icon: FilePlus2, action: "Request" },
      { id: "register", label: "MDCC register", shortLabel: "Register", path: "documents", icon: FileCheck2, action: "View" },
    ],
  },
  "dispatch-instructions": {
    title: "Dispatch Instructions",
    icon: Truck,
    tone: "blue",
    segment: "dispatch-instructions",
    resource: "Dispatch Instructions",
    pages: [
      { id: "new", label: "New instruction", shortLabel: "New", path: "new", icon: FilePlus2, action: "Issue" },
      { id: "register", label: "DI register", shortLabel: "Register", path: "documents", icon: Truck, action: "View" },
    ],
  },
  grn: {
    title: "GRN",
    icon: PackageCheck,
    tone: "orange",
    segment: "grn",
    resource: "GRN",
    pages: [
      { id: "new", label: "New GRN", shortLabel: "New", path: "new", icon: FilePlus2, action: "Record" },
      { id: "register", label: "GRN register", shortLabel: "Register", path: "documents", icon: PackageCheck, action: "View" },
    ],
  },
  boq: {
    title: "BOQ",
    icon: ClipboardList,
    tone: "emerald",
    segment: "boq",
    resource: "BOQ",
    alsoOpenedBy: [`${MODULE}.Variation Orders`],
    pages: [
      { id: "costing", label: "BOQ costing", shortLabel: "Costing", path: "costing", icon: Calculator, action: "View" },
      {
        id: "operational",
        label: "Operational BOQ",
        shortLabel: "Tracking",
        path: "operational",
        icon: Layers,
        action: "View",
        pathFromProject: (projectName) => (projectName ? `operational/${slugify(projectName)}` : "operational"),
      },
      { id: "breakdown", label: "Work breakdown", shortLabel: "WBS", path: "breakdown", icon: ListTree, action: "Break Down" },
      {
        id: "variation-orders",
        label: "Variation orders",
        shortLabel: "Variations",
        path: "variation-orders",
        icon: GitPullRequestArrow,
        action: "View",
        resource: `${MODULE}.Variation Orders`,
      },
      { id: "import", label: "Import BOQ", shortLabel: "Import", path: "import", icon: UploadCloud, action: "Import" },
      { id: "add", label: "Add BOQ items", shortLabel: "Add items", path: "add", icon: ListPlus, action: "Add Manual" },
    ],
  },
  controls: {
    title: "Project Controls",
    icon: ShieldCheck,
    tone: "violet",
    segment: "controls",
    resource: "Project Controls",
    alsoOpenedBy: [`${MODULE}.Baselines`, `${MODULE}.EVM`],
    pages: [
      { id: "risks", label: "Risks", path: "risks", icon: AlertTriangle, action: "View" },
      { id: "issues", label: "Issues", path: "issues", icon: MessageSquareWarning, action: "View" },
      { id: "ncr", label: "Non-conformances", shortLabel: "NCRs", path: "ncr", icon: ShieldAlert, action: "View" },
      { id: "safety", label: "Safety", path: "safety", icon: HardHat, action: "View" },
      { id: "milestones", label: "Milestones", path: "milestones", icon: Flag, action: "View" },
    ],
    trailing: [
      {
        id: "baseline",
        label: "Baseline",
        path: "baseline",
        icon: Layers,
        action: "View",
        resource: `${MODULE}.Baselines`,
      },
      {
        id: "earned-value",
        label: "Earned value",
        shortLabel: "EVM",
        path: "earned-value",
        icon: LineChart,
        action: "View",
        resource: `${MODULE}.EVM`,
      },
    ],
    settings: true,
  },
} satisfies Record<string, Submodule>;

export type PmSubmoduleKey = keyof typeof PM_SUBMODULES;

/* ── The open screen's rail ─────────────────────────────────────────────────────────────────── */

const pathOnly = (link: string) => link.split(/[?#]/)[0] ?? link;

/**
 * Folds the open screen's rail into the sidebar: its views (a register's All / Draft / Approved…,
 * the PO register's calendar and Gantt) under the screen's own entry, with their counts; each
 * link's count on the entry it leads to (a stage's open documents); and a link the sidebar does
 * not have yet under "More", so nothing the page offered is lost.
 */
function withRail(
  groups: ModuleNavGroup[],
  rail: PmHostedRail,
  pathname: string,
  href: (path?: string, query?: Record<string, string>) => string,
): ModuleNavGroup[] {
  const known = new Set<string>();
  const collect = (items: ModuleNavItem[]) =>
    items.forEach((item) => {
      known.add(pathOnly(item.href));
      if (item.children) collect(item.children);
    });
  groups.forEach((group) => collect(group.items));

  const counts = new Map<string, number>();
  for (const link of rail.links) if (link.count !== undefined) counts.set(pathOnly(link.href), link.count);

  const views = (tone?: ModuleNavTone): ModuleNavItem[] =>
    rail.views.map((view, index) => ({
      id: `view-${view.value}`,
      label: view.label,
      // The first view is the screen without `?view=`, the way every register writes it.
      href: href(pathname, index === 0 ? undefined : { view: view.value }),
      icon: view.icon,
      tone,
      badge: view.count ?? null,
      match: (current: string) =>
        current === pathname && (rail.activeValue ? rail.activeValue === view.value : index === 0),
    }));

  let hosted = false;
  const next = groups.map((group) => ({
    ...group,
    items: group.items.map((item) => {
      const path = pathOnly(item.href);
      const badge = counts.has(path) ? counts.get(path) : item.badge;
      if (rail.views.length && !hosted && path === pathname) {
        hosted = true;
        return { ...item, badge, children: views(item.tone) };
      }
      return badge === item.badge ? item : { ...item, badge };
    }),
  }));

  if (rail.views.length && !hosted) next.push({ id: "views", label: rail.title, items: views() });

  const extra = rail.links.filter(
    (link) => !link.disabled && !known.has(pathOnly(link.href)) && pathOnly(link.href) !== pathname,
  );
  if (extra.length) {
    next.push({
      id: "rail-links",
      label: "More",
      items: extra.map((link, index) => ({
        id: `rail-link-${index}`,
        label: link.label,
        href: link.href,
        icon: link.icon,
        badge: link.count ?? null,
      })),
    });
  }
  return next;
}

/* ── The shell ──────────────────────────────────────────────────────────────────────────────── */

export function PmSubmoduleShell({ submodule: key, children }: { submodule: PmSubmoduleKey; children: ReactNode }) {
  const config: Submodule = PM_SUBMODULES[key];
  const scope = useContext(PmProjectScopeContext);
  const pathname = usePathname() ?? "";
  const { can, isLoading } = useAuthorization();
  const stages = useStageLinks(config.workflow, pathname.startsWith(`${BASE}/${config.segment}/stage/`));
  // The open screen's own views and links (its `PmSidebar`), drawn here instead of on the page.
  const [rail, setRail] = useState<PmHostedRail | null>(null);

  const mappingId = scope?.mappingId ?? "";
  const projectName = scope?.projectName ?? "";
  const root = `${BASE}/${config.segment}`;
  const resource = `${MODULE}.${config.resource}`;

  const groups = useMemo<ModuleNavGroup[]>(() => {
    const pathOf = (path: string) => (path.startsWith("/") ? path : path ? `${root}/${path}` : root);
    const href = (path = "", query?: Record<string, string>) => {
      const params = new URLSearchParams();
      if (mappingId) params.set("project", mappingId);
      for (const [name, value] of Object.entries(query ?? {})) params.set(name, value);
      const search = params.toString();
      return search ? `${pathOf(path)}?${search}` : pathOf(path);
    };

    const page = (entry: SubmodulePage): ModuleNavItem => {
      const path = entry.pathFromProject ? entry.pathFromProject(projectName) : entry.path;
      return {
        id: entry.id,
        label: entry.label,
        shortLabel: entry.shortLabel,
        href: href(path, entry.query),
        icon: entry.icon,
        tone: config.tone,
        visible: can(entry.action, entry.resource ?? resource),
        // Operational BOQ's own path carries the project, so match the whole branch.
        ...(entry.pathFromProject ? { match: (current: string) => current.startsWith(pathOf(entry.path)) } : {}),
      };
    };

    const list: ModuleNavGroup[] = [
      {
        id: "home",
        items: [
          { id: "dashboard", label: "Dashboard", href: href(), icon: LayoutDashboard, tone: config.tone, match: "exact" },
        ],
      },
      { id: "work", items: config.pages.map(page) },
    ];
    if (stages.length) {
      list.push({
        id: "stages",
        label: "Approval stages",
        items: stages.map((stage) => ({
          id: `stage-${stage.id}`,
          label: stage.name,
          href: href(`stage/${stage.id}`),
          icon: GitMerge,
          tone: config.tone,
          visible: can("View", resource),
        })),
      });
    }
    if (config.trailing?.length) list.push({ id: "more", items: config.trailing.map(page) });
    if (config.related?.length) list.push({ id: "related", label: "Related", items: config.related.map(page) });
    if (config.settings) {
      list.push({
        id: "setup",
        items: [
          {
            id: "settings",
            label: "Settings",
            href: href("settings"),
            icon: Settings,
            tone: "slate",
            visible: can("View Settings", resource),
          },
        ],
      });
    }
    return rail ? withRail(list, rail, pathname, href) : list;
  }, [can, config, mappingId, pathname, projectName, rail, resource, root, stages]);

  // The sub-module opens for anybody holding any right on it; each page still checks its own.
  const allowed = [resource, ...(config.alsoOpenedBy ?? [])].some((name) => {
    const [, resourceName] = name.split(".");
    const actions = (permissionModules[MODULE] as Record<string, readonly string[]>)[resourceName ?? ""] ?? [];
    return actions.some((action) => can(action, name));
  });

  if (!isLoading && !allowed) return <PmModuleDenied title={config.title} icon={config.icon} />;

  return (
    <div data-pm-shell="">
      <ModuleShell
        title={config.title}
        subtitle={projectName || "Project Management"}
        icon={config.icon}
        groups={groups}
        gate={{
          loading: isLoading,
          allowed,
          deniedMessage: `You do not have permission to open ${config.title}.`,
        }}
        footer={
          <Link
            href={mappingId ? `${BASE}?project=${encodeURIComponent(mappingId)}` : BASE}
            className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Back to Project Management
          </Link>
        }
      >
        <PmRailHostContext.Provider value={setRail}>
          <PmInModuleShell>{children}</PmInModuleShell>
        </PmRailHostContext.Provider>
      </ModuleShell>
    </div>
  );
}
