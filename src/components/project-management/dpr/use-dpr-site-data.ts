"use client";

/**
 * Site progress's own records — its items (`dprSiteItems`), each item's sub-items to any depth (one
 * record per item, `dprSiteItemBreakdowns`), its projections (`dprSiteTargets`) and the daily site
 * entries (`dprSiteDayEntries`) — loaded beside
 * the project and settings `useDprData` gives. Nothing here comes from, or goes to, the main
 * register (the user, 2026-11-27: "this is for the site only").
 *
 * The module layout holds one shared copy (`DprSiteDataProvider`), so moving between Site entry and
 * Site targets does not read them again. It loads only once a site screen asks for it: the main
 * Daily Progress screens never need these records and should not pay for them.
 */

import {
  createContext,
  createElement,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { collection, getDocs } from "firebase/firestore";
import { db } from "@/lib/firebase";
import type { DprTarget } from "@/lib/project-management-dpr";
import {
  DPR_SITE_ENTRY_COLLECTION,
  sanitizeDprSiteEntry,
  type DprSiteEntry,
} from "@/lib/project-management-dpr-site";
import {
  DPR_SITE_BREAKDOWN_COLLECTION,
  DPR_SITE_ITEM_COLLECTION,
  DPR_SITE_TARGET_COLLECTION,
  sanitizeDprSiteItem,
  sanitizeDprSiteItemBreakdown,
  type DprSiteItem,
  type DprSiteItemBreakdown,
} from "@/lib/project-management-dpr-site-items";

export interface DprSiteDataState {
  /** The site's own main items. */
  items: DprSiteItem[];
  /** Each item's sub-items (per unit of their parent), one record per item that has any. */
  breakdowns: DprSiteItemBreakdown[];
  /** The site's own projections, on its main items. */
  targets: DprTarget[];
  /** Newest first. */
  entries: DprSiteEntry[];
  /** The first load for the project: screens hold their skeleton. */
  isLoading: boolean;
  /** A reload after a write: the records shown stay until the new ones arrive. */
  isRefreshing: boolean;
  /**
   * When the records shown were read (ms since the epoch); 0 before the first read. The shared copy
   * is read once and kept while the person moves between site screens, so a screen that only reads
   * (Reports) uses this to read again when it is stale — work submitted from another phone or PC
   * reaches it no other way.
   */
  loadedAt: number;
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

/** How old the shared copy may be before a reading screen reads it again (`useDprSiteRefreshWhenStale`). */
export const DPR_SITE_STALE_MS = 30_000;

/**
 * For a screen that only reads the site's records (Reports): read the shared copy again when it is
 * older than `staleMs` — on opening, and on coming back to the browser tab — keeping what is shown
 * until the new records arrive. A copy read just now, or being read, is left alone. Not for a screen
 * with typing on it: a read under someone's fingers would replace what the form was seeded from.
 */
export function useDprSiteRefreshWhenStale(
  site: Pick<DprSiteDataState, "reload" | "loadedAt" | "isLoading" | "isRefreshing">,
  staleMs = DPR_SITE_STALE_MS,
): void {
  const { reload, loadedAt, isLoading, isRefreshing } = site;
  const hasRead = loadedAt > 0;
  const latest = useRef({ loadedAt, busy: isLoading || isRefreshing });
  /** A read this hook started and still running: set at once, so a second event in the same moment (focus and visibility together, or an effect run twice) does not read again. */
  const inFlight = useRef(false);
  useEffect(() => {
    latest.current = { loadedAt, busy: isLoading || isRefreshing };
  }, [loadedAt, isLoading, isRefreshing]);
  const refreshIfStale = useCallback(() => {
    const { loadedAt: readAt, busy } = latest.current;
    if (inFlight.current || busy || !readAt || Date.now() - readAt < staleMs) return;
    inFlight.current = true;
    void reload().finally(() => {
      inFlight.current = false;
    });
  }, [reload, staleMs]);
  useEffect(() => {
    refreshIfStale();
    const onVisible = () => {
      if (document.visibilityState === "visible") refreshIfStale();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
    };
    // On opening, and again once the first read lands (a copy read just now is not stale).
  }, [refreshIfStale, hasRead]);
}

function useDprSiteDataSource(globalProjectId: string): DprSiteDataState {
  const [items, setItems] = useState<DprSiteItem[]>([]);
  const [breakdowns, setBreakdowns] = useState<DprSiteItemBreakdown[]>([]);
  const [targets, setTargets] = useState<DprTarget[]>([]);
  const [entries, setEntries] = useState<DprSiteEntry[]>([]);
  /** The project the records above belong to; set even when a load fails, so no skeleton sticks. */
  const [loadedFor, setLoadedFor] = useState("");
  const [isFetching, setIsFetching] = useState(false);
  const [loadedAt, setLoadedAt] = useState(0);
  const [loadError, setLoadError] = useState("");

  const reload = useCallback(async () => {
    if (!globalProjectId) return;
    setIsFetching(true);
    setLoadError("");
    try {
      const [itemSnapshot, breakdownSnapshot, targetSnapshot, entrySnapshot] = await Promise.all([
        getDocs(collection(db, "projects", globalProjectId, DPR_SITE_ITEM_COLLECTION)),
        getDocs(collection(db, "projects", globalProjectId, DPR_SITE_BREAKDOWN_COLLECTION)),
        getDocs(collection(db, "projects", globalProjectId, DPR_SITE_TARGET_COLLECTION)),
        getDocs(collection(db, "projects", globalProjectId, DPR_SITE_ENTRY_COLLECTION)),
      ]);
      // The month breakdowns (`dprSitePlans`) were retired on 2026-11-27 for a breakdown kept on the
      // item itself; whatever is stored there stays where it is, unread.
      setItems(itemSnapshot.docs.map((itemDoc) => sanitizeDprSiteItem({ id: itemDoc.id, ...itemDoc.data() })));
      setBreakdowns(
        breakdownSnapshot.docs.map((breakdownDoc) =>
          sanitizeDprSiteItemBreakdown({ id: breakdownDoc.id, ...breakdownDoc.data() }),
        ),
      );
      setTargets(
        targetSnapshot.docs.map((targetDoc) => ({ id: targetDoc.id, ...targetDoc.data() }) as DprTarget),
      );
      setEntries(
        entrySnapshot.docs
          .map((entryDoc) => sanitizeDprSiteEntry({ id: entryDoc.id, ...entryDoc.data() }))
          .sort((a, b) => b.date.localeCompare(a.date) || String(a.scope).localeCompare(String(b.scope))),
      );
      setLoadedAt(Date.now());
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
      items: current ? items : [],
      breakdowns: current ? breakdowns : [],
      targets: current ? targets : [],
      entries: current ? entries : [],
      isLoading: Boolean(globalProjectId) && !current,
      isRefreshing: current && isFetching,
      loadedAt: current ? loadedAt : 0,
      loadError: current ? loadError : "",
      reload,
    }),
    [current, items, breakdowns, targets, entries, globalProjectId, isFetching, loadedAt, loadError, reload],
  );
}
