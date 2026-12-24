"use client";

/**
 * JMC's page registry and the register the whole module shares.
 *
 * The module gained a sidebar, so the pages have to be named in one place rather than listed again
 * in every screen's back link — that list is `JMC_TABS`. The workflow stages are not in it: they
 * are configured per installation, read from `workflows/jmc-workflow`, and the sidebar builds an
 * entry for each.
 *
 * The register (workflow + entries) is loaded once by the module layout and shared, so the
 * dashboard's figures and the sidebar's waiting count cost one read between them instead of one
 * each, and moving between pages does not re-read the register.
 */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { collection, doc, getDoc, getDocs, orderBy, query } from "firebase/firestore";
import {
  BarChart3,
  FilePlus,
  History,
  LayoutDashboard,
  Settings,
  type LucideIcon,
} from "lucide-react";
import { db } from "@/lib/firebase";
import { PM_JMC_BASE_PATH } from "@/lib/jmc-module";
import type { ModuleNavTone } from "@/components/shared/module-shell";
import {
  summariseJmcRegister,
  type JmcDashboardReading,
  type JmcRegisterEntry,
  type JmcWorkflowStepLike,
} from "@/lib/project-management-jmc-dashboard";
import { fromServer } from "@/lib/project-management-jmc-desk";
import type { Project, WorkflowStep } from "@/lib/types";

export type JmcTabKey = "dashboard" | "entry" | "log" | "reports" | "settings";

export interface JmcTab {
  key: JmcTabKey;
  label: string;
  /** The path under the module, empty for the dashboard. */
  path: string;
  icon: LucideIcon;
  tone: ModuleNavTone;
}

export const JMC_TABS: readonly JmcTab[] = [
  { key: "dashboard", label: "Dashboard", path: "", icon: LayoutDashboard, tone: "emerald" },
  { key: "entry", label: "Create JMC", path: "entry", icon: FilePlus, tone: "green" },
  { key: "log", label: "JMC log", path: "log", icon: History, tone: "amber" },
  { key: "reports", label: "Reports", path: "reports", icon: BarChart3, tone: "pink" },
  { key: "settings", label: "Settings", path: "settings", icon: Settings, tone: "slate" },
];

/** A link to a JMC page, carrying the project on. Without one, the page itself asks for a project. */
export const jmcTabHref = (path: string, mappingId: string): string => {
  const base = path ? `${PM_JMC_BASE_PATH}/${path}` : PM_JMC_BASE_PATH;
  return mappingId ? `${base}?project=${encodeURIComponent(mappingId)}` : base;
};

/** A stage page's path, from its configured step id. */
export const jmcStagePath = (stepId: string): string => `stage/${stepId}`;

export interface JmcRegisterState {
  projectName: string;
  /**
   * The project itself (`projects/{id}`), as last read: its order number, and the name the shared
   * print page finds it by, which is not always the name it has in Project Management.
   */
  project: Project | null;
  steps: JmcWorkflowStepLike[];
  /** The same steps whole, for the screens that need the people, hours, actions and instructions. */
  workflow: WorkflowStep[];
  entries: JmcRegisterEntry[];
  reading: JmcDashboardReading;
  /** Nothing to show yet: the first read of this project's register. */
  isLoading: boolean;
  /** A read is running over what is already on screen. */
  isRefreshing: boolean;
  /**
   * The workflow and the certificates have been read at least once. Until then an empty `workflow`
   * means "not known", never "no workflow configured".
   */
  isReady: boolean;
  /** Set with `entries` still filled when only the latest refresh failed. */
  loadError: string;
  reload: () => Promise<void>;
}

const EMPTY_READING: JmcDashboardReading = summariseJmcRegister({
  entries: [],
  steps: [],
  now: new Date(0),
});

const JmcRegisterContext = createContext<JmcRegisterState | null>(null);

/** What the last read brought back, and which project it was for. */
interface LoadedRegister {
  projectId: string;
  project: Project | null;
  workflow: WorkflowStep[];
  entries: JmcRegisterEntry[];
  /** False when the project's register has never been read, only failed to be. */
  hasData: boolean;
  error: string;
}

const NO_WORKFLOW: WorkflowStep[] = [];
const NO_ENTRIES: JmcRegisterEntry[] = [];

export function JmcRegisterProvider({
  globalProjectId,
  isResolving = false,
  canRead,
  projectName,
  children,
}: {
  /** The mapped `projects/{id}`; empty until the mapping document has been read. */
  globalProjectId: string;
  /** The mapping document is still being read, so an empty register is not yet an answer. */
  isResolving?: boolean;
  canRead: boolean;
  projectName: string;
  children: ReactNode;
}) {
  const [loaded, setLoaded] = useState<LoadedRegister | null>(null);
  const [isReading, setIsReading] = useState(false);
  // Counts the reads, so the answer for a project that has since been left is dropped.
  const requestRef = useRef(0);

  const load = useCallback(async () => {
    const request = ++requestRef.current;
    if (!canRead || !globalProjectId) {
      setIsReading(false);
      return;
    }
    setIsReading(true);
    try {
      const [projectSnapshot, workflowSnapshot, entriesSnapshot] = await Promise.all([
        getDoc(doc(db, "projects", globalProjectId)),
        getDoc(doc(db, "workflows", "jmc-workflow")),
        getDocs(
          query(collection(db, "projects", globalProjectId, "jmcEntries"), orderBy("createdAt", "desc")),
        ).then(fromServer),
      ]);

      if (request !== requestRef.current) return;

      const rawSteps = workflowSnapshot.exists()
        ? (workflowSnapshot.data()?.steps as unknown)
        : [];
      setLoaded({
        projectId: globalProjectId,
        project: projectSnapshot.exists()
          ? ({ ...projectSnapshot.data(), id: projectSnapshot.id } as Project)
          : null,
        workflow: (Array.isArray(rawSteps) ? rawSteps : [])
          .filter((step) => step && (step as { name?: unknown }).name)
          .map((step, index) => ({
            ...(step as WorkflowStep),
            id: String((step as { id?: unknown }).id || index + 1),
            name: String((step as { name?: unknown }).name),
          })),
        entries: entriesSnapshot.docs.map((snapshot) => ({
          ...(snapshot.data() as Record<string, unknown>),
          id: snapshot.id,
        })) as JmcRegisterEntry[],
        hasData: true,
        error: "",
      });
    } catch (error) {
      console.error("Failed to load the JMC register:", error);
      if (request !== requestRef.current) return;
      // Shown on the page rather than raised as a toast: the sidebar stays usable, and a module
      // whose register failed to load must not claim it is empty. What was read before stays.
      setLoaded((current) =>
        current && current.projectId === globalProjectId && current.hasData
          ? { ...current, error: "The JMC register could not be refreshed. What is shown may be out of date." }
          : {
              projectId: globalProjectId,
              project: null,
              workflow: [],
              entries: [],
              hasData: false,
              error: "The JMC register could not be loaded.",
            },
      );
    } finally {
      if (request === requestRef.current) setIsReading(false);
    }
  }, [canRead, globalProjectId]);

  useEffect(() => {
    // `load` sets its own loading flag as it starts, which the rule reads as a setState in this
    // effect. Reading the register when the project resolves is precisely what an effect is for —
    // synchronising React with an external system.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  const hasProject = canRead && Boolean(globalProjectId);
  const current = hasProject && loaded?.projectId === globalProjectId ? loaded : null;
  const isLoading = isResolving || (hasProject && !current);

  const value = useMemo<JmcRegisterState>(() => {
    const workflow = current?.workflow ?? NO_WORKFLOW;
    const entries = current?.entries ?? NO_ENTRIES;
    const steps: JmcWorkflowStepLike[] = workflow.map((step) => ({ id: step.id, name: step.name }));
    return {
      projectName,
      project: current?.project ?? null,
      steps,
      workflow,
      entries,
      reading: current?.hasData
        ? summariseJmcRegister({ entries, steps, now: new Date() })
        : EMPTY_READING,
      isLoading,
      isRefreshing: isReading && !isLoading,
      isReady: Boolean(current?.hasData),
      loadError: current?.error ?? "",
      reload: load,
    };
  }, [projectName, current, isLoading, isReading, load]);

  return <JmcRegisterContext.Provider value={value}>{children}</JmcRegisterContext.Provider>;
}

/**
 * The shared register. Returns the empty reading outside the provider, so a JMC screen rendered on
 * its own (a print route, a test) still renders rather than throwing.
 */
export function useJmcRegister(): JmcRegisterState {
  return (
    useContext(JmcRegisterContext) ?? {
      projectName: "",
      project: null,
      steps: [],
      workflow: [],
      entries: [],
      reading: EMPTY_READING,
      isLoading: false,
      isRefreshing: false,
      isReady: false,
      loadError: "",
      reload: async () => {},
    }
  );
}
