"use client";

/**
 * A Project Management sub-module's own sidebar — Indent, RFQ, Purchase Orders, Manufacturing
 * Clearance, Inspections, Survey, MDCC, Dispatch Instructions, GRN — the way Daily Progress, Tower
 * Progress, JMC and MVAC already have theirs.
 *
 * The user's call (2026-12-16): no sidebar for Project Management as a whole; each sub-module gets
 * one listing its own pages instead of a hub of link cards — its dashboard, New, Register, one
 * entry per configured approval stage, Settings. Each sub-module's `layout.tsx` mounts this with
 * its key.
 *
 * Every entry answers to the sub-module's own right, checked on the open project; links carry the
 * project (`?project=`). Pages render inside `PmInModuleShell`, so the PM kit's side rail turns into
 * view chips and its padding is dropped (`pm-shell.tsx`); the older pages' own padded `<main>` is
 * neutralised by `[data-pm-shell]` in `styles/module-shell.css`.
 */

import { useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  ClipboardCheck,
  Compass,
  Factory,
  FilePlus2,
  FileCheck2,
  FileSearch,
  FolderOpen,
  GitMerge,
  LayoutDashboard,
  ListChecks,
  PackageCheck,
  PenLine,
  Settings,
  ShoppingCart,
  Truck,
  FileBarChart2,
  type LucideIcon,
} from "lucide-react";
import { doc, getDoc } from "firebase/firestore";
import { db } from "@/lib/firebase";
import type { WorkflowStep } from "@/lib/types";
import { permissionModules } from "@/lib/permissions";
import { useAuthorization } from "@/hooks/useAuthorization";
import { PmProjectScopeContext } from "@/hooks/pm-project-scope-context";
import {
  ModuleShell,
  type ModuleNavGroup,
  type ModuleNavItem,
  type ModuleNavTone,
} from "@/components/shared/module-shell";
import { PmInModuleShell } from "@/components/project-management/pm-shell";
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
  /** Under the sub-module's own path, e.g. `new`. */
  path: string;
  icon: LucideIcon;
  /** The action on the sub-module's resource that opens it. */
  action: string;
}

interface Submodule {
  title: string;
  icon: LucideIcon;
  tone: ModuleNavTone;
  /** e.g. `indent` → `/project-management/indent`. */
  segment: string;
  /** Resource name under Project Management, e.g. `Indent`. */
  resource: string;
  pages: SubmodulePage[];
  /** The approval workflow whose stages are listed, if the sub-module has one. */
  workflow?: { docId: string; defaults: WorkflowStep[] };
  /** The sub-module's own Settings hub. */
  settings?: boolean;
  /** Pages after the stages (Survey's Reports). */
  trailing?: SubmodulePage[];
}

export const PM_SUBMODULES = {
  indent: {
    title: "Indent",
    icon: ListChecks,
    tone: "orange",
    segment: "indent",
    resource: "Indent",
    pages: [
      { id: "new", label: "New indent", path: "new", icon: FilePlus2, action: "Add" },
      { id: "register", label: "Indent register", path: "register", icon: ListChecks, action: "View" },
    ],
    workflow: { docId: INDENT_WORKFLOW_DOC_ID, defaults: DEFAULT_INDENT_STEPS },
    settings: true,
  },
  rfq: {
    title: "RFQ",
    icon: FileSearch,
    tone: "purple",
    segment: "rfq",
    resource: "RFQ",
    pages: [
      { id: "new", label: "New RFQ", path: "new", icon: FilePlus2, action: "Add" },
      { id: "register", label: "RFQ register", path: "register", icon: FileSearch, action: "View" },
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
      { id: "new", label: "New PO", path: "new", icon: FilePlus2, action: "Add" },
      { id: "register", label: "PO register", path: "register", icon: ShoppingCart, action: "View" },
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
      { id: "new", label: "New MC", path: "new", icon: FilePlus2, action: "Add" },
      { id: "documents", label: "MC documents", path: "documents", icon: FolderOpen, action: "View" },
    ],
    workflow: { docId: MC_CLEARANCE_WORKFLOW_DOC_ID, defaults: DEFAULT_MC_CLEARANCE_STEPS },
    settings: true,
  },
  inspections: {
    title: "Inspections",
    icon: ClipboardCheck,
    tone: "indigo",
    segment: "inspections",
    resource: "Inspections",
    pages: [
      { id: "new", label: "New call", path: "new", icon: FilePlus2, action: "Request" },
      { id: "calls", label: "Inspection calls", path: "calls", icon: ClipboardCheck, action: "View" },
    ],
    workflow: { docId: INSPECTION_RESULT_WORKFLOW_DOC_ID, defaults: DEFAULT_INSPECTION_RESULT_STEPS },
    settings: true,
  },
  survey: {
    title: "Survey",
    icon: Compass,
    tone: "rose",
    segment: "survey",
    resource: "Survey",
    pages: [
      { id: "record", label: "Record survey", path: "record", icon: PenLine, action: "Record" },
      { id: "log", label: "Survey log", path: "log", icon: ListChecks, action: "View" },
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
      { id: "new", label: "New MDCC", path: "new", icon: FilePlus2, action: "Request" },
      { id: "documents", label: "MDCC documents", path: "documents", icon: FolderOpen, action: "View" },
    ],
  },
  "dispatch-instructions": {
    title: "Dispatch Instructions",
    icon: Truck,
    tone: "blue",
    segment: "dispatch-instructions",
    resource: "Dispatch Instructions",
    pages: [
      { id: "new", label: "New instruction", path: "new", icon: FilePlus2, action: "Issue" },
      { id: "documents", label: "DI documents", path: "documents", icon: FolderOpen, action: "View" },
    ],
  },
  grn: {
    title: "GRN",
    icon: PackageCheck,
    tone: "orange",
    segment: "grn",
    resource: "GRN",
    pages: [
      { id: "new", label: "New GRN", path: "new", icon: FilePlus2, action: "Record" },
      { id: "documents", label: "GRN documents", path: "documents", icon: FolderOpen, action: "View" },
    ],
  },
} satisfies Record<string, Submodule>;

export type PmSubmoduleKey = keyof typeof PM_SUBMODULES;

/* ── Approval stages ────────────────────────────────────────────────────────────────────────── */

type StageLink = { id: string; name: string };

/** Workflow doc id → its stages. Read once per session, when the sub-module is first opened. */
const stageCache = new Map<string, StageLink[]>();

const toStages = (steps: unknown): StageLink[] =>
  (Array.isArray(steps) ? (steps as WorkflowStep[]) : [])
    .filter((step) => step && step.name)
    .map((step, index) => ({ id: String(step.id || index + 1), name: String(step.name) }));

function useWorkflowStages(workflow: Submodule["workflow"]): StageLink[] {
  const [, setLoaded] = useState(0);
  useEffect(() => {
    if (!workflow || stageCache.has(workflow.docId)) return;
    let cancelled = false;
    void (async () => {
      try {
        const snapshot = await getDoc(doc(db, "workflows", workflow.docId));
        stageCache.set(workflow.docId, toStages(snapshot.exists() ? snapshot.data()?.steps : workflow.defaults));
      } catch (error) {
        console.error("Could not load the approval stages for the sidebar:", error);
        stageCache.set(workflow.docId, []);
      }
      if (!cancelled) setLoaded((count) => count + 1);
    })();
    return () => {
      cancelled = true;
    };
  }, [workflow]);
  return workflow ? stageCache.get(workflow.docId) ?? [] : [];
}

/* ── The shell ──────────────────────────────────────────────────────────────────────────────── */

export function PmSubmoduleShell({ submodule: key, children }: { submodule: PmSubmoduleKey; children: ReactNode }) {
  const config: Submodule = PM_SUBMODULES[key];
  const scope = useContext(PmProjectScopeContext);
  const { can, isLoading } = useAuthorization();
  const stages = useWorkflowStages(config.workflow);

  const mappingId = scope?.mappingId ?? "";
  const root = `${BASE}/${config.segment}`;
  const resource = `${MODULE}.${config.resource}`;
  const href = (path = "") => {
    const target = path ? `${root}/${path}` : root;
    return mappingId ? `${target}?project=${encodeURIComponent(mappingId)}` : target;
  };

  const groups = useMemo<ModuleNavGroup[]>(() => {
    const page = (entry: SubmodulePage): ModuleNavItem => ({
      id: entry.id,
      label: entry.label,
      href: href(entry.path),
      icon: entry.icon,
      tone: config.tone,
      visible: can(entry.action, resource),
    });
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
    return list;
    // `href` reads only the project and the sub-module, listed here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [can, config, mappingId, resource, stages]);

  // The sub-module opens for anybody holding any right on it; each page still checks its own.
  const actions = (permissionModules[MODULE] as Record<string, readonly string[]>)[config.resource] ?? [];
  const allowed = actions.some((action) => can(action, resource));

  return (
    <div data-pm-shell="">
      <ModuleShell
        title={config.title}
        subtitle={scope?.projectName || "Project Management"}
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
        <PmInModuleShell>{children}</PmInModuleShell>
      </ModuleShell>
    </div>
  );
}
