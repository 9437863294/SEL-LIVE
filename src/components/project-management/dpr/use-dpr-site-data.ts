"use client";

/**
 * Site progress's own records — the month breakdowns (`dprSitePlans`) and the daily site entries
 * (`dprSiteEntries`) — loaded beside the register `useDprData` gives.
 *
 * The module layout holds one shared copy (`DprSiteDataProvider`), so moving between Site entry,
 * Site targets and Review & push does not read them again. It loads only once a site screen asks
 * for it: the main Daily Progress screens never need these records and should not pay for them.
 */

import {
  createContext,
  createElement,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { collection, getDocs } from "firebase/firestore";
import { db } from "@/lib/firebase";
import {
  DPR_SITE_ENTRY_COLLECTION,
  DPR_SITE_PLAN_COLLECTION,
  sanitizeDprSiteEntry,
  sanitizeDprSitePlan,
  type DprSiteEntry,
  type DprSitePlan,
} from "@/lib/project-management-dpr-site";

export interface DprSiteDataState {
  plans: DprSitePlan[];
  /** Newest first. */
  entries: DprSiteEntry[];
  /** The first load for the project: screens hold their skeleton. */
  isLoading: boolean;
  /** A reload after a write: the records shown stay until the new ones arrive. */
  isRefreshing: boolean;
  loadError: string;
  reload: () => Promise<void>;
}

interface SharedSiteData {
  globalProjectId: string;
  state: DprSiteDataState;
  /** A site screen is showing: load (once) for this project. */
  request: () => void;
}

const DprSiteDataContext = createContext<SharedSiteData | null>(null);

export function DprSiteDataProvider({ globalProjectId, children }: { globalProjectId: string; children: ReactNode }) {
  const [requestedFor, setRequestedFor] = useState("");
  const state = useDprSiteDataSource(requestedFor === globalProjectId ? globalProjectId : "");
  const request = useCallback(() => setRequestedFor(globalProjectId), [globalProjectId]);
  const value = useMemo(() => ({ globalProjectId, state, request }), [globalProjectId, state, request]);
  return createElement(DprSiteDataContext.Provider, { value }, children);
}

/**
 * The site screens' entry point. Inside the module layout it returns the shared copy for the same
 * project; outside one it loads its own. Nothing is read while `enabled` is false.
 */
export function useDprSiteData(globalProjectId: string, enabled: boolean): DprSiteDataState {
  const shared = useContext(DprSiteDataContext);
  const useShared = Boolean(shared && globalProjectId && shared.globalProjectId === globalProjectId);
  const request = shared?.request;
  useEffect(() => {
    if (useShared && enabled && request) request();
  }, [useShared, enabled, request]);
  const own = useDprSiteDataSource(useShared || !enabled ? "" : globalProjectId);
  return useShared && shared ? shared.state : own;
}

function useDprSiteDataSource(globalProjectId: string): DprSiteDataState {
  const [plans, setPlans] = useState<DprSitePlan[]>([]);
  const [entries, setEntries] = useState<DprSiteEntry[]>([]);
  /** The project the records above belong to; set even when a load fails, so no skeleton sticks. */
  const [loadedFor, setLoadedFor] = useState("");
  const [isFetching, setIsFetching] = useState(false);
  const [loadError, setLoadError] = useState("");

  const reload = useCallback(async () => {
    if (!globalProjectId) return;
    setIsFetching(true);
    setLoadError("");
    try {
      const [planSnapshot, entrySnapshot] = await Promise.all([
        getDocs(collection(db, "projects", globalProjectId, DPR_SITE_PLAN_COLLECTION)),
        getDocs(collection(db, "projects", globalProjectId, DPR_SITE_ENTRY_COLLECTION)),
      ]);
      setPlans(planSnapshot.docs.map((planDoc) => sanitizeDprSitePlan({ id: planDoc.id, ...planDoc.data() })));
      setEntries(
        entrySnapshot.docs
          .map((entryDoc) => sanitizeDprSiteEntry({ id: entryDoc.id, ...entryDoc.data() }))
          .sort((a, b) => b.date.localeCompare(a.date) || String(a.scope).localeCompare(String(b.scope))),
      );
    } catch (error) {
      console.error("Failed to load the site progress:", error);
      setLoadError("The site progress could not be loaded.");
    } finally {
      setLoadedFor(globalProjectId);
      setIsFetching(false);
    }
  }, [globalProjectId]);

  useEffect(() => {
    if (!globalProjectId || loadedFor === globalProjectId) return;
    // Fetching when a site screen first asks for this project is what the effect is for; `reload`
    // sets its own loading flag as it starts.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void reload();
  }, [globalProjectId, loadedFor, reload]);

  const current = Boolean(globalProjectId) && loadedFor === globalProjectId;
  return useMemo(
    () => ({
      plans: current ? plans : [],
      entries: current ? entries : [],
      isLoading: Boolean(globalProjectId) && !current,
      isRefreshing: current && isFetching,
      loadError: current ? loadError : "",
      reload,
    }),
    [current, plans, entries, globalProjectId, isFetching, loadError, reload],
  );
}
