"use client";

/**
 * Everything the Civil and Erection hubs show, read and worked out once (execution-scope-hub.tsx).
 *
 * The registers are the same for both scopes — the project's BOQ, Daily Progress entries and
 * projections, JMC, and the subcontractors' work orders and bills — and every figure is narrowed to
 * the hub's scope: BOQ lines by `Scope 2`, Daily Progress by its scope, JMC items by their own
 * Scope 2 (project-management-civil-progress.ts), and work orders and bills by the BOQ lines their
 * items name. Erection also reads the tower line (Tower Progress, for those who may open it) and its
 * work-package register; Civil reads neither.
 *
 * A failed read of an Erection-only register leaves that part empty rather than failing the hub.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { collection, doc, getDoc, getDocs } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { useAuthorization } from "@/hooks/useAuthorization";
import { PM_JMC_BASE_PATH } from "@/lib/jmc-module";
import { projectSlugCanonical } from "@/lib/project-slug";
import {
  DPR_BASE_PATH,
  DPR_ENTRY_COLLECTION,
  DPR_PERMISSION_RESOURCE,
  DPR_TARGET_COLLECTION,
  periodRangeFor,
  type DprEntry,
  type DprTarget,
} from "@/lib/project-management-dpr";
import {
  DPR_SETTINGS_COLLECTION,
  DPR_SETTINGS_DOC_ID,
  buildDprPlan,
  defaultDprSettings,
  dprCalendar,
  dprUnitDecimals,
  sanitizeDprSettings,
  type DprSettings,
} from "@/lib/project-management-dpr-plan";
import {
  DPR_SUB_ITEM_COLLECTION,
  buildDprBreakdown,
  type DprSubItem,
} from "@/lib/project-management-dpr-breakdown";
import { DPR_SITE_BASE_PATH, DPR_SITE_PERMISSION_RESOURCE } from "@/lib/project-management-dpr-site";
import {
  JMC_ENTRY_COLLECTION,
  SUBCONTRACTOR_BILL_COLLECTION,
  WORK_ORDER_COLLECTION,
  type MeasurementEntryLike,
  type SubcontractorBillLike,
  type WorkOrderLike,
} from "@/lib/civil-execution";
import {
  buildCivilAttention,
  buildCivilBoqLines,
  buildCivilCertifiedEvents,
  buildCivilHeadline,
  buildCivilProgressCurve,
  buildCivilSubcontractors,
  buildCivilToday,
  buildCivilWorkItems,
  civilSubItemLinks,
  type CivilAttentionItem,
} from "@/lib/project-management-civil-progress";
import {
  TOWER_PROGRESS_PERMISSION_RESOURCE,
  calculateTowerProgressSummary,
  towerProgressHref,
} from "@/lib/project-management-tower-progress";
import { loadTowerLine } from "@/lib/project-management-tower-service";
import {
  WORK_PACKAGE_COLLECTION,
  calculateWorkPackageSummary,
  type ProjectWorkPackage,
  type WorkPackageSummary,
} from "@/lib/project-management-work-packages";
import {
  HUB_RANGES,
  hubTodayIso,
  type ExecutionHubData,
  type ExecutionHubScope,
  type HubLinks,
  type HubProjectMapping,
  type HubRangeKey,
  type HubTowerLine,
} from "./hub-shared";

const MODULE_NAME = "Project Management";
const SUBCONTRACTORS_MODULE = "Subcontractors Management";

type UnknownRecord = Record<string, unknown>;

/** The BOQ line ids a work order's or bill's items name. */
const itemBoqIds = (record: WorkOrderLike | SubcontractorBillLike): string[] => {
  const items = Array.isArray(record.items) ? (record.items as Array<UnknownRecord | null>) : [];
  return items.map((item) => String(item?.boqItemId ?? "").trim()).filter(Boolean);
};

/**
 * Whether a work order or bill belongs to this scope: one of its items is one of the scope's BOQ
 * lines. A record whose items name no line predates the Erection hub, when these registers were the
 * civil lane's, so it stays with Civil.
 */
const recordInScope = (
  record: WorkOrderLike | SubcontractorBillLike,
  lineIds: ReadonlySet<string>,
  scope: ExecutionHubScope,
): boolean => {
  const ids = itemBoqIds(record);
  return ids.length === 0 ? scope === "Civil" : ids.some((id) => lineIds.has(id));
};

/** What an Erection screen needs beyond the BOQ figures; the scope's BOQ page needs neither. */
export interface ExecutionHubDataOptions {
  /** Read the tower line (Erection, Tower Progress View). Default true. */
  towers?: boolean;
  /** Read the work-package register (Erection). Default true. */
  workPackages?: boolean;
}

export function useExecutionHubData(
  scope: ExecutionHubScope,
  mappingId: string,
  options: ExecutionHubDataOptions = {},
): ExecutionHubData {
  const { towers: wantsTowers = true, workPackages: wantsWorkPackages = true } = options;
  const { can, isLoading: isAuthLoading } = useAuthorization();

  const canView = can("View", `${MODULE_NAME}.${scope}`);
  const canViewBoq = can("View", `${MODULE_NAME}.BOQ`);
  const canViewDpr = can("View", DPR_PERMISSION_RESOURCE);
  const canViewSiteProgress = can("View", DPR_SITE_PERMISSION_RESOURCE);
  const canViewJmc = can("View", `${MODULE_NAME}.JMC`);
  const canViewTowerProgress = can("View", TOWER_PROGRESS_PERMISSION_RESOURCE);
  const isErection = scope === "Erection";
  /** Only Erection reads the tower line, and only for those who may open Tower Progress. */
  const readsTowers = isErection && canViewTowerProgress && wantsTowers;
  const readsWorkPackages = isErection && wantsWorkPackages;

  /** The mapping, tagged with the `?project=` it was read for, so a stale one is never shown. */
  const [mappingState, setMappingState] = useState<{
    forId: string;
    mapping: HubProjectMapping | null;
  } | null>(null);
  const [boqItems, setBoqItems] = useState<UnknownRecord[]>([]);
  const [entries, setEntries] = useState<DprEntry[]>([]);
  const [targets, setTargets] = useState<DprTarget[]>([]);
  const [dprSettings, setDprSettings] = useState<DprSettings>(() => defaultDprSettings());
  /** Daily Progress's work breakdown: sub-items whose progress belongs to their BOQ lines. */
  const [dprSubItems, setDprSubItems] = useState<DprSubItem[]>([]);
  const [jmcEntries, setJmcEntries] = useState<MeasurementEntryLike[]>([]);
  const [workOrders, setWorkOrders] = useState<WorkOrderLike[]>([]);
  const [bills, setBills] = useState<SubcontractorBillLike[]>([]);
  const [towerLine, setTowerLine] = useState<HubTowerLine | null>(null);
  const [workPackages, setWorkPackages] = useState<WorkPackageSummary | null>(null);
  const [isFetching, setIsFetching] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [rangeKey, setRangeKey] = useState<HubRangeKey>("16w");

  const mapping = mappingState && mappingState.forId === mappingId ? mappingState.mapping : null;
  const globalProjectId = mapping?.globalProjectId ?? "";

  useEffect(() => {
    if (isAuthLoading || !canView || !mappingId) return;
    let cancelled = false;
    void (async () => {
      let next: HubProjectMapping | null = null;
      try {
        const snapshot = await getDoc(doc(db, "projectManagementProjects", mappingId));
        if (cancelled) return;
        if (snapshot.exists()) {
          const data = snapshot.data() as {
            projectName?: string;
            globalProjectId?: string;
            globalProjectName?: string;
          };
          // The Subcontractors links need the GLOBAL project's name to build their slug. The mapping
          // usually caches it; when it doesn't, read the project document rather than falling back
          // to the mapping's own alias, which would slug to something that resolves to nothing there.
          let globalProjectName = data.globalProjectName ?? "";
          if (!globalProjectName && data.globalProjectId) {
            try {
              const projectSnapshot = await getDoc(doc(db, "projects", data.globalProjectId));
              globalProjectName = String(projectSnapshot.data()?.projectName ?? "");
            } catch (error) {
              // Only the Subcontractors links need it; the hub still opens without them.
              console.error("Failed to read the global project's name:", error);
            }
          }
          next = {
            id: snapshot.id,
            projectName: String(data.projectName ?? ""),
            globalProjectId: String(data.globalProjectId ?? ""),
            globalProjectName,
          };
        }
      } catch (error) {
        console.error("Failed to load project mapping:", error);
      }
      if (!cancelled) setMappingState({ forId: mappingId, mapping: next });
    })();
    return () => {
      cancelled = true;
    };
  }, [isAuthLoading, canView, mappingId]);

  const loadRegisters = useCallback(async () => {
    if (!globalProjectId) return;
    setIsFetching(true);
    setLoadError("");
    try {
      const path = ["projects", globalProjectId] as const;
      const [
        boqSnap,
        entrySnap,
        targetSnap,
        jmcSnap,
        workOrderSnap,
        billSnap,
        dprSettingsSnap,
        subItemSnap,
        nextTowerLine,
        nextWorkPackages,
      ] = await Promise.all([
        getDocs(collection(db, ...path, "boqItems")),
        getDocs(collection(db, ...path, DPR_ENTRY_COLLECTION)),
        getDocs(collection(db, ...path, DPR_TARGET_COLLECTION)),
        getDocs(collection(db, ...path, JMC_ENTRY_COLLECTION)),
        getDocs(collection(db, ...path, WORK_ORDER_COLLECTION)),
        getDocs(collection(db, ...path, SUBCONTRACTOR_BILL_COLLECTION)),
        // Daily Progress's calendar and unit precision, so planned figures here match its own.
        // A failed read falls back to the defaults rather than failing the hub.
        getDoc(doc(db, ...path, DPR_SETTINGS_COLLECTION, DPR_SETTINGS_DOC_ID)).catch((error: unknown) => {
          console.error("Failed to read the DPR settings; using the defaults:", error);
          return null;
        }),
        // Without the breakdown, sub-item progress would simply be missing here, not wrong.
        getDocs(collection(db, ...path, DPR_SUB_ITEM_COLLECTION)).catch((error: unknown) => {
          console.error("Failed to read the DPR work breakdown:", error);
          return null;
        }),
        // The tower line. Its summary is taken as soon as it is read: the summary walks the
        // project's activity list, which loadTowerLine has just made the active one.
        readsTowers
          ? loadTowerLine(globalProjectId)
              .then(({ towers }): HubTowerLine | null =>
                towers.length > 0 ? { summary: calculateTowerProgressSummary(towers), towers } : null,
              )
              .catch((error: unknown) => {
                console.error("Failed to read the tower line:", error);
                return null;
              })
          : Promise.resolve(null),
        readsWorkPackages
          ? getDocs(collection(db, ...path, WORK_PACKAGE_COLLECTION))
              .then((snapshot): WorkPackageSummary =>
                calculateWorkPackageSummary(
                  snapshot.docs
                    .map((entry) => ({ id: entry.id, ...entry.data() }) as ProjectWorkPackage)
                    .filter((workPackage) => workPackage.scope === "Erection"),
                ),
              )
              .catch((error: unknown) => {
                console.error("Failed to read the work-package register:", error);
                return null;
              })
          : Promise.resolve(null),
      ]);
      const records = <T,>(snapshot: typeof boqSnap) =>
        snapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() }) as T);

      setBoqItems(records<UnknownRecord>(boqSnap));
      setEntries(records<DprEntry>(entrySnap));
      setTargets(records<DprTarget>(targetSnap));
      setDprSettings(sanitizeDprSettings(dprSettingsSnap?.exists() ? dprSettingsSnap.data() : null));
      setDprSubItems(
        (subItemSnap?.docs ?? []).map((entry) => ({ id: entry.id, ...entry.data() }) as DprSubItem),
      );
      setJmcEntries(records<MeasurementEntryLike>(jmcSnap));
      setWorkOrders(records<WorkOrderLike>(workOrderSnap));
      setBills(records<SubcontractorBillLike>(billSnap));
      setTowerLine(nextTowerLine);
      setWorkPackages(nextWorkPackages);
    } catch (error) {
      console.error(`Failed to load the ${scope.toLowerCase()} registers:`, error);
      setLoadError(`The ${scope.toLowerCase()} figures could not be loaded. Your registers are unchanged.`);
    } finally {
      setIsFetching(false);
    }
  }, [globalProjectId, scope, readsTowers, readsWorkPackages]);

  useEffect(() => {
    if (!globalProjectId) return;
    // The fetch sets its own loading flag as it starts; that is what this effect is for.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadRegisters();
  }, [globalProjectId, loadRegisters]);

  const reload = useCallback(() => {
    void loadRegisters();
  }, [loadRegisters]);

  const isResolving =
    isAuthLoading || (canView && Boolean(mappingId) && mappingState?.forId !== mappingId);
  const isLoading = isFetching && Boolean(globalProjectId);
  const today = hubTodayIso();

  const lines = useMemo(() => buildCivilBoqLines(boqItems, scope), [boqItems, scope]);
  const certifiedEvents = useMemo(() => buildCivilCertifiedEvents(jmcEntries, scope), [jmcEntries, scope]);

  /**
   * Daily Progress's work breakdown over the scope's lines. Sub-item progress is carried onto its
   * BOQ line, as the share of the line it stands for, so it counts here in the line's unit and value.
   */
  const breakdown = useMemo(
    () =>
      buildDprBreakdown(
        lines.map((line) => ({
          id: line.id,
          scope,
          boqSlNo: line.boqSlNo,
          erpSlNo: line.erpSlNo,
          description: line.description,
          unit: line.unit,
          boqQty: line.boqQty,
          rate: line.rate,
        })),
        dprSubItems,
      ),
    [lines, dprSubItems, scope],
  );
  const subItemLinks = useMemo(() => civilSubItemLinks(breakdown), [breakdown]);

  /**
   * The same planning engine Daily Progress reads: working days only, the projection's spread, and
   * the shorter of two overlapping projections owning the shared days.
   */
  const plan = useMemo(() => {
    // Projections on sub-items are spread at the sub-item's unit, those on lines at the line's.
    const unitById = new Map([...breakdown.nodes.values()].map((node) => [node.id, node.unit]));
    return buildDprPlan(targets, {
      calendar: dprCalendar(dprSettings),
      decimalsFor: (target) => dprUnitDecimals(unitById.get(target.boqItemId) || target.unit, dprSettings),
    });
  }, [targets, breakdown, dprSettings]);

  const headline = useMemo(
    () => buildCivilHeadline({ lines, entries, targets, jmcEntries, today, plan, subItemLinks, scope }),
    [lines, entries, targets, jmcEntries, today, plan, subItemLinks, scope],
  );

  const boqLines = useMemo(
    () =>
      buildCivilWorkItems({
        lines,
        entries,
        targets,
        jmcEntries,
        workOrders,
        today,
        plan,
        subItemLinks,
        scope,
        includeIdle: true,
      }),
    [lines, entries, targets, jmcEntries, workOrders, today, plan, subItemLinks, scope],
  );
  const underWay = useMemo(
    () => boqLines.filter((item) => item.statusLabel !== "Not planned"),
    [boqLines],
  );

  const todaySnapshot = useMemo(() => buildCivilToday(entries, today, true, scope), [entries, today, scope]);

  /** Work orders and bills that name this scope's lines — a subcontractor on both lanes shows in both. */
  const subcontractors = useMemo(() => {
    const lineIds = new Set(lines.map((line) => line.id));
    return buildCivilSubcontractors(
      workOrders.filter((workOrder) => recordInScope(workOrder, lineIds, scope)),
      bills.filter((bill) => recordInScope(bill, lineIds, scope)),
    );
  }, [lines, workOrders, bills, scope]);

  const attention = useMemo(() => {
    const items: CivilAttentionItem[] = buildCivilAttention({
      today: todaySnapshot,
      headline,
      workItems: underWay,
      todayDate: today,
    });
    if (isErection && towerLine) {
      const { blockedTowers, towersWithoutEvidence } = towerLine.summary;
      if (blockedTowers > 0) {
        items.push({
          id: "towers-blocked",
          tone: "bad",
          title: `${blockedTowers} tower${blockedTowers === 1 ? "" : "s"} blocked`,
          detail: "Tower Progress · an activity is marked Blocked",
          badge: String(blockedTowers),
        });
      }
      if (towersWithoutEvidence > 0) {
        items.push({
          id: "towers-evidence",
          tone: "warn",
          title: `${towersWithoutEvidence} tower${towersWithoutEvidence === 1 ? "" : "s"} missing photographs`,
          detail: "Completed activities without their minimum evidence",
          badge: String(towersWithoutEvidence),
        });
      }
    }
    // Stable sort: bad before warn, each keeping the order it was raised in.
    return [...items].sort((a, b) => (a.tone === b.tone ? 0 : a.tone === "bad" ? -1 : 1));
  }, [todaySnapshot, headline, underWay, today, isErection, towerLine]);

  /** The curve's window. "All" runs from the earliest record of this scope on the project. */
  const curveRange = useMemo(() => {
    const weeks = HUB_RANGES.find((range) => range.key === rangeKey)?.weeks ?? 16;
    const thisWeek = periodRangeFor("Week", today);
    if (weeks > 0) {
      const start = new Date(`${thisWeek.startDate}T00:00:00`);
      start.setDate(start.getDate() - (weeks - 1) * 7);
      const month = String(start.getMonth() + 1).padStart(2, "0");
      const day = String(start.getDate()).padStart(2, "0");
      return { startDate: `${start.getFullYear()}-${month}-${day}`, endDate: thisWeek.endDate };
    }
    const dates = [
      ...entries.filter((entry) => entry.scope === scope).map((entry) => entry.date),
      ...targets.filter((target) => target.scope === scope).map((target) => target.startDate),
      ...certifiedEvents.map((event) => event.date),
    ]
      .filter(Boolean)
      .sort();
    return { startDate: dates[0] ?? thisWeek.startDate, endDate: thisWeek.endDate };
  }, [rangeKey, today, entries, targets, certifiedEvents, scope]);

  const curvePoints = useMemo(
    () =>
      buildCivilProgressCurve({
        lines,
        entries,
        targets,
        certifiedEvents,
        periodType: "Week",
        range: curveRange,
        plan,
        subItemLinks,
        scope,
      }),
    [lines, entries, targets, certifiedEvents, curveRange, plan, subItemLinks, scope],
  );

  const curveHasData = curvePoints.some(
    (point) => point.actualValue > 0 || point.plannedValue > 0 || point.certifiedValue > 0,
  );

  /* ── Links, each checked against the screen's own right ─────────────────────────────────── */

  const project = encodeURIComponent(mappingId);

  /**
   * Subcontractors Management rights are scoped per project, and the scope is the GLOBAL project id
   * — the same argument its own sidebar passes. Checking them unscoped here would offer screens the
   * destination then refuses, so nothing is offered until the mapping has resolved.
   */
  const canSub = (resource: string) =>
    Boolean(globalProjectId) && can("View", `${SUBCONTRACTORS_MODULE}.${resource}`, globalProjectId);
  /** Their own pickers build URLs with the canonical slug, so links are built with it too. */
  const subcontractorSlug = projectSlugCanonical(mapping?.globalProjectName);
  const subHref = (suffix: string) =>
    subcontractorSlug
      ? `/subcontractors-management/${subcontractorSlug}${suffix ? `/${suffix}` : ""}`
      : null;
  const canSeeSubcontractors =
    canSub("Manage Subcontractors") || canSub("Work Order") || canSub("Billing") || canSub("Reports");

  const links: HubLinks = {
    scopeBoq: `/project-management/${scope.toLowerCase()}/boq?project=${project}`,
    boq: canViewBoq ? `/project-management/boq/costing?project=${project}&scope2=${scope}` : null,
    dpr: canViewDpr
      ? `${DPR_BASE_PATH}?project=${project}&scope=${scope}`
      : canViewSiteProgress
        ? `${DPR_SITE_BASE_PATH}?project=${project}&scope=${scope}`
        : null,
    jmc: canViewJmc ? `${PM_JMC_BASE_PATH}?project=${project}` : null,
    subcontractors: canSeeSubcontractors ? subHref("") : null,
    towerProgress: isErection && canViewTowerProgress ? towerProgressHref(mappingId) : null,
    workPackages: isErection && canView ? `/project-management/erection/work-packages?project=${project}` : null,
  };

  return {
    scope,
    mappingId,
    isResolving,
    canView,
    mapping,
    isLoading,
    loadError,
    reload,
    today,
    headline,
    boqLines,
    underWay,
    todaySnapshot,
    subcontractors,
    attention,
    curve: {
      rangeKey,
      setRangeKey,
      points: curvePoints,
      hasData: curveHasData,
    },
    towers: isErection ? towerLine : null,
    workPackages: isErection ? workPackages : null,
    links,
  };
}
