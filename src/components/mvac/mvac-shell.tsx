"use client";

/**
 * MVAC's page registry and the register the whole module shares.
 *
 * The module gained a sidebar, so the pages are named in one place rather than listed again in
 * every screen's back link — that list is `MVAC_TABS`. The workflow stages are not in it: they
 * are configured per installation, read from `workflows/pm-mvac-workflow`, and the sidebar builds
 * an entry for each.
 *
 * The register (workflow + certificates + their lines) is loaded once by the module layout and
 * shared, so the dashboard's figures and the sidebar's waiting counts cost one read between them
 * instead of one each. The *picker* on the create screen is not loaded here — it needs the whole
 * supply chain, which is a much larger read, and only one screen wants it.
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
import { collection, doc, getDoc, getDocs } from "firebase/firestore";
import {
  BarChart3,
  FilePlus,
  History,
  LayoutDashboard,
  Settings,
  type LucideIcon,
} from "lucide-react";
import { db } from "@/lib/firebase";
import { fromServer, moduleTrail } from "@/lib/project-management-jmc-desk";
import { PM_MVAC_BASE_PATH, PM_MVAC_WORKFLOW_ID, mvacTabHref } from "@/lib/project-management-mvac-module";
import { supplyStage, type SupplyDoc, type SupplyDocItem } from "@/lib/project-management-supply-ledger";
import { buildSupplyRegister, type SupplyRegisterRecord } from "@/lib/project-management-supply-register";
import type { ModuleNavTone } from "@/components/shared/module-shell";
import {
  summariseMvacRegister,
  type MvacDashboardReading,
  type MvacDocLike,
  type MvacItemLike,
} from "@/lib/project-management-mvac-dashboard";
import type { WorkflowStepLike } from "@/lib/workflow-run-position";
import type { WorkflowStep } from "@/lib/types";

export type MvacTabKey = "dashboard" | "new" | "documents" | "reports" | "settings";

export interface MvacTab {
  key: MvacTabKey;
  label: string;
  /** The path under the module, empty for the dashboard. */
  path: string;
  icon: LucideIcon;
  tone: ModuleNavTone;
}

export const MVAC_TABS: readonly MvacTab[] = [
  { key: "dashboard", label: "Dashboard", path: "", icon: LayoutDashboard, tone: "rose" },
  { key: "new", label: "Create MVAC", path: "new", icon: FilePlus, tone: "pink" },
  { key: "documents", label: "MVAC register", path: "documents", icon: History, tone: "amber" },
  { key: "reports", label: "Reports", path: "reports", icon: BarChart3, tone: "cyan" },
  { key: "settings", label: "Settings", path: "settings", icon: Settings, tone: "slate" },
];

export const mvacTabPath = (key: MvacTabKey): string =>
  MVAC_TABS.find((tab) => tab.key === key)?.path ?? "";

export { PM_MVAC_BASE_PATH };

/** The path above the title of an MVAC screen. */
export const mvacTrail = (mappingId: string, projectName: string) =>
  moduleTrail(mappingId, projectName, { label: "MVAC", href: mvacTabHref("", mappingId) });

export interface MvacRegisterState {
  projectName: string;
  /** The configured run, as the sidebar and the stage pages read it. */
  steps: WorkflowStepLike[];
  /** The same steps whole, for the stage pages that need assignees, TAT and actions. */
  workflow: WorkflowStep[];
  docs: MvacDocLike[];
  items: MvacItemLike[];
  reading: MvacDashboardReading;
  /** Nothing to show yet: the first read of this project's register. */
  isLoading: boolean;
  /** A read is running over what is already on screen. */
  isRefreshing: boolean;
  /**
   * The workflow and the certificates have been read at least once. Until then an empty
   * `workflow` means "not known", never "no workflow configured".
   */
  isReady: boolean;
  /** Set with `docs` still filled when only the latest refresh failed. */
  loadError: string;
  reload: () => Promise<void>;
}

const EMPTY_READING: MvacDashboardReading = summariseMvacRegister({
  docs: [],
  items: [],
  steps: [],
  now: new Date(0),
});

const MvacRegisterContext = createContext<MvacRegisterState | null>(null);

/** What the last read brought back, and which project it was for. */
interface LoadedRegister {
  projectId: string;
  workflow: WorkflowStep[];
  docs: MvacDocLike[];
  items: MvacItemLike[];
  /** False when the project's register has never been read, only failed to be. */
  hasData: boolean;
  error: string;
}

const NO_WORKFLOW: WorkflowStep[] = [];
const NO_DOCS: MvacDocLike[] = [];
const NO_ITEMS: MvacItemLike[] = [];

export function MvacRegisterProvider({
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
      const definition = supplyStage("mvac");
      const [workflowSnapshot, docsSnapshot, itemsSnapshot] = await Promise.all([
        getDoc(doc(db, "workflows", PM_MVAC_WORKFLOW_ID)),
        getDocs(collection(db, "projects", globalProjectId, definition.headerCollection)).then(fromServer),
        getDocs(collection(db, "projects", globalProjectId, definition.itemCollection)).then(fromServer),
      ]);

      if (request !== requestRef.current) return;

      const rawSteps = workflowSnapshot.exists()
        ? (workflowSnapshot.data()?.steps as unknown)
        : [];
      setLoaded({
        projectId: globalProjectId,
        workflow: (Array.isArray(rawSteps) ? rawSteps : [])
          .filter((step) => step && (step as { name?: unknown }).name)
          .map((step, index) => ({
            ...(step as WorkflowStep),
            id: String((step as { id?: unknown }).id || index + 1),
            name: String((step as { name?: unknown }).name),
          })),
        docs: docsSnapshot.docs.map((snapshot) => ({
          ...(snapshot.data() as Record<string, unknown>),
          id: snapshot.id,
        })) as MvacDocLike[],
        items: itemsSnapshot.docs.map((snapshot) => ({
          ...(snapshot.data() as Record<string, unknown>),
          id: snapshot.id,
        })) as MvacItemLike[],
        hasData: true,
        error: "",
      });
    } catch (error) {
      console.error("Failed to load the MVAC register:", error);
      if (request !== requestRef.current) return;
      // Shown on the page rather than raised as a toast: the sidebar stays usable, and a module
      // whose register failed to load must not claim it is empty. What was read before stays.
      setLoaded((current) =>
        current && current.projectId === globalProjectId && current.hasData
          ? { ...current, error: "The MVAC register could not be refreshed. What is shown may be out of date." }
          : {
              projectId: globalProjectId,
              workflow: [],
              docs: [],
              items: [],
              hasData: false,
              error: "The MVAC register could not be loaded.",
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

  const value = useMemo<MvacRegisterState>(() => {
    const workflow = current?.workflow ?? NO_WORKFLOW;
    const docs = current?.docs ?? NO_DOCS;
    const items = current?.items ?? NO_ITEMS;
    const steps: WorkflowStepLike[] = workflow.map((step) => ({
      id: String(step.id),
      name: String(step.name),
    }));
    return {
      projectName,
      steps,
      workflow,
      docs,
      items,
      reading: current?.hasData
        ? summariseMvacRegister({ docs, items, steps, now: new Date() })
        : EMPTY_READING,
      isLoading,
      isRefreshing: isReading && !isLoading,
      isReady: Boolean(current?.hasData),
      loadError: current?.error ?? "",
      reload: load,
    };
  }, [projectName, current, isLoading, isReading, load]);

  return <MvacRegisterContext.Provider value={value}>{children}</MvacRegisterContext.Provider>;
}

/** The certificates with their items, their totals by unit and the text they are looked up by. */
export function useMvacRecords(): SupplyRegisterRecord[] {
  const { docs, items } = useMvacRegister();
  return useMemo(
    // The register holds both whole, as they are stored; its own types name only what it reads.
    () => buildSupplyRegister(docs as unknown as SupplyDoc[], items as unknown as SupplyDocItem[]),
    [docs, items],
  );
}

/**
 * The shared register. Returns the empty reading outside the provider, so an MVAC screen rendered
 * on its own (a print route, a test) still renders rather than throwing.
 */
export function useMvacRegister(): MvacRegisterState {
  return (
    useContext(MvacRegisterContext) ?? {
      projectName: "",
      steps: [],
      workflow: [],
      docs: [],
      items: [],
      reading: EMPTY_READING,
      isLoading: false,
      isRefreshing: false,
      isReady: false,
      loadError: "",
      reload: async () => {},
    }
  );
}
