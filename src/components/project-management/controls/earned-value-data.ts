"use client";

/**
 * Earned value's data: the baselines, the costs recorded, the months saved, the project's rules, and
 * every register that says what has been done.
 *
 * All of it is read side by side, a register at a time and never a BOQ line at a time, because
 * Firestore is far away. A register that cannot be read is not an empty one — it would pass for work
 * not done — so when one fails there is no earned value at all, while the plan and the costs still
 * show. Everything comes from the server: offline, the browser would answer "no records".
 *
 * Costs and saved months are written here, in one transaction that refuses a save made over a copy
 * somebody else has since changed.
 */

import { useCallback, useContext, useEffect, useMemo, useState } from "react";
import { collection, doc, getDocFromServer, getDocsFromServer, serverTimestamp } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { runTransaction } from "@/lib/firestore-safe-writes";
import { useAuth } from "@/components/auth/AuthProvider";
import { loadBaselines } from "@/components/project-management/controls/baseline-data";
import { ControlsError } from "@/components/project-management/controls/use-controls-data";
import { useAuthorization } from "@/hooks/useAuthorization";
import { PmProjectScopeContext } from "@/hooks/pm-project-scope-context";
import { logUserActivity } from "@/lib/activity-logger";
import { JMC_ENTRY_COLLECTION, type MeasurementEntryLike } from "@/lib/civil-execution";
import { MDL_COLLECTION, type MdlDrawing } from "@/lib/mdl";
import {
  BASELINE_PERMISSION_RESOURCE,
  formatPeriodKey,
  type ProjectBaseline,
} from "@/lib/project-control-baseline";
import type { BoqRecord } from "@/lib/project-control-boq-groups";
import {
  ACTUAL_COST_COLLECTION,
  LANE_LABELS,
  actualCostId,
  costMonthChanges,
  readActualCost,
  sortActualCosts,
  validateCostMonth,
  type ActualCost,
  type CostMonthInput,
} from "@/lib/project-control-cost";
import {
  EVM_SNAPSHOT_COLLECTION,
  canSnapshotPeriod,
  readEvmSnapshot,
  sortEvmSnapshots,
  type EvmSnapshot,
  type EvmSnapshotDraft,
  type RiskFacts,
} from "@/lib/project-control-earned-value";
import { EVM_PERMISSION_RESOURCE } from "@/lib/project-control-evm";
import type { GateRecord, ProgressRegisters } from "@/lib/project-control-measurement";
import {
  CONTROL_SETTINGS_COLLECTION,
  CONTROL_SETTINGS_DOC_ID,
  resolveProjectControlSettings,
  type ProjectControlSettings,
} from "@/lib/project-control-settings";
import {
  CONTROLS_COLLECTION,
  CONTROLS_RESOURCE,
  isControlClosed,
  readControlRecord,
} from "@/lib/project-management-controls";
import {
  MC_HEADER_COLLECTION,
  MC_ITEM_COLLECTION,
  type McHeader,
  type McItem,
} from "@/lib/project-management-mc-quantity";
import {
  SUPPLY_STAGE_DEFINITIONS,
  type SupplyDoc,
  type SupplyDocItem,
} from "@/lib/project-management-supply-ledger";
import { loadTowerLine } from "@/lib/project-management-tower-service";
import { PO_COLLECTION, type PurchaseOrder } from "@/lib/purchase-orders";
import {
  DI_COLLECTION,
  GRN_COLLECTION,
  INSPECTION_COLLECTION,
  MC_COLLECTION,
  MDCC_COLLECTION,
  MVAC_COLLECTION,
} from "@/lib/supply-gates";

/* ── Reading ────────────────────────────────────────────────────────────────────────────────── */

const under = (projectId: string, name: string) => collection(db, "projects", projectId, name);

/** The records of one register, as stored. */
async function readRegister<T>(projectId: string, name: string): Promise<T[]> {
  const snapshot = await getDocsFromServer(under(projectId, name));
  return snapshot.docs.map((entry) => ({ ...entry.data(), id: entry.id }) as T);
}

/** One project's rules as they are stored, or the usual ones for a project that has none of its own. */
export interface StoredControlSettings {
  settings: ProjectControlSettings;
  /** What a save is checked against; 0 when nothing has ever been saved. */
  revision: number;
  savedAt: unknown;
  savedByName: string;
}

export async function loadControlSettings(projectId: string): Promise<StoredControlSettings> {
  const stored = (await getDocFromServer(doc(under(projectId, CONTROL_SETTINGS_COLLECTION), CONTROL_SETTINGS_DOC_ID))).data();
  return {
    settings: resolveProjectControlSettings(stored),
    revision: typeof stored?.revision === "number" ? stored.revision : 0,
    savedAt: stored?.updatedAt,
    savedByName: typeof stored?.updatedByName === "string" ? stored.updatedByName : "",
  };
}

async function loadCosts(projectId: string): Promise<ActualCost[]> {
  const snapshot = await getDocsFromServer(under(projectId, ACTUAL_COST_COLLECTION));
  return sortActualCosts(snapshot.docs.flatMap((entry) => readActualCost(entry.id, entry.data()) ?? []));
}

async function loadSnapshots(projectId: string): Promise<EvmSnapshot[]> {
  const snapshot = await getDocsFromServer(under(projectId, EVM_SNAPSHOT_COLLECTION));
  return sortEvmSnapshots(snapshot.docs.flatMap((entry) => readEvmSnapshot(entry.id, entry.data()) ?? []));
}

async function loadRegisters(projectId: string, settings: Promise<ProjectControlSettings>): Promise<ProgressRegisters> {
  const { headerCollection, itemCollection } = SUPPLY_STAGE_DEFINITIONS.mdcc;
  const gate = (name: string) => readRegister<GateRecord>(projectId, name);
  const [
    boqItems,
    purchaseOrders,
    drawings,
    clearances,
    inspections,
    mdccRecords,
    dispatches,
    receipts,
    acceptances,
    mcHeaders,
    mcItems,
    mdccDocs,
    mdccItems,
    jmcEntries,
    towerLine,
  ] = await Promise.all([
    readRegister<BoqRecord>(projectId, "boqItems"),
    readRegister<PurchaseOrder>(projectId, PO_COLLECTION),
    readRegister<MdlDrawing>(projectId, MDL_COLLECTION),
    gate(MC_COLLECTION),
    gate(INSPECTION_COLLECTION),
    gate(MDCC_COLLECTION),
    gate(DI_COLLECTION),
    gate(GRN_COLLECTION),
    gate(MVAC_COLLECTION),
    readRegister<McHeader>(projectId, MC_HEADER_COLLECTION),
    readRegister<McItem>(projectId, MC_ITEM_COLLECTION),
    readRegister<SupplyDoc>(projectId, headerCollection),
    // The stage is in the collection's name, not on its records.
    readRegister<SupplyDocItem>(projectId, itemCollection).then((items) =>
      items.map((item) => ({ ...item, stage: "mdcc" as const })),
    ),
    readRegister<MeasurementEntryLike>(projectId, JMC_ENTRY_COLLECTION),
    // Tower Progress is read only when something is measured by it.
    settings.then(async ({ towerMeasures }) => {
      if (!towerMeasures.length) return null;
      const line = await loadTowerLine(projectId);
      return { towers: line.towers, activities: line.settings.activities };
    }),
  ]);
  return {
    boqItems,
    purchaseOrders,
    drawings,
    clearances,
    inspections,
    mdccRecords,
    dispatches,
    receipts,
    acceptances,
    mcHeaders,
    mcItems,
    mdccDocs,
    mdccItems,
    jmcEntries,
    towerLine,
  };
}

const asNumber = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) ? value : undefined;

async function loadRisks(projectId: string): Promise<RiskFacts[]> {
  const snapshot = await getDocsFromServer(under(projectId, CONTROLS_COLLECTION));
  return snapshot.docs.flatMap((entry) => {
    const record = readControlRecord(entry.id, entry.data());
    if (record?.register !== "risks") return [];
    return [
      {
        isOpen: !isControlClosed(record),
        probability: asNumber(record.values.probability),
        impact: asNumber(record.values.impact),
        costExposure: asNumber(record.values.costExposure),
      },
    ];
  });
}

interface Loaded {
  projectId: string;
  /** The day all of this was read: "today" for every figure made from it. */
  readOn: string;
  /** Oldest version first. */
  baselines: ProjectBaseline[];
  settings: ProjectControlSettings;
  /** Newest month first. */
  costs: ActualCost[];
  /** Oldest month first. */
  snapshots: EvmSnapshot[];
  /** `null` when any of them could not be read. */
  registers: ProgressRegisters | null;
  /** `null` when they could not be read, or are not this person's to see. */
  risks: RiskFacts[] | null;
}

async function loadEarnedValue(projectId: string, readOn: string, canSeeRisks: boolean): Promise<Loaded> {
  const settings = loadControlSettings(projectId).then((stored) => stored.settings);
  const orNull = <T>(reading: Promise<T>, what: string): Promise<T | null> =>
    reading.catch((error: unknown) => {
      console.error(`Earned value: ${what} could not be read:`, error);
      return null;
    });
  const [baselines, costs, snapshots, registers, risks, rules] = await Promise.all([
    loadBaselines(projectId),
    loadCosts(projectId),
    loadSnapshots(projectId),
    orNull(loadRegisters(projectId, settings), "a register"),
    canSeeRisks ? orNull(loadRisks(projectId), "the risks") : null,
    settings,
  ]);
  return { projectId, readOn, baselines, settings: rules, costs, snapshots, registers, risks };
}

/* ── The hook ───────────────────────────────────────────────────────────────────────────────── */

/** What one save writes: a month's costs, that month's figures, or both. */
export interface MonthRecord {
  costs?: CostMonthInput;
  snapshot?: EvmSnapshotDraft;
}

const sameCost = (a: ActualCost | null | undefined, b: ActualCost | null | undefined): boolean =>
  (a?.revision ?? 0) === (b?.revision ?? 0) && a?.amount === b?.amount && (a?.note ?? "") === (b?.note ?? "");

const sameMonth = (a: EvmSnapshot | null | undefined, b: EvmSnapshot | null | undefined): boolean =>
  (a?.revision ?? 0) === (b?.revision ?? 0) && a?.ev === b?.ev;

const NO_COSTS: ActualCost[] = [];
const NO_BASELINES: ProjectBaseline[] = [];
const NO_SNAPSHOTS: EvmSnapshot[] = [];

/** `today` moves on when a page left open overnight is looked at again, and everything is read again. */
export function useEarnedValueData(today: string) {
  const { user } = useAuth();
  const { can, isLoading: isAuthLoading } = useAuthorization();
  const scope = useContext(PmProjectScopeContext);
  const projectId = scope?.globalProjectId ?? "";
  const projectName = scope?.projectName ?? "";

  const rights = useMemo(
    () => ({
      view: can("View", EVM_PERMISSION_RESOURCE),
      /** Recording costs, and saving a month's figures. */
      recordCost: can("Record Cost", EVM_PERMISSION_RESOURCE),
      viewBaselines: can("View", BASELINE_PERMISSION_RESOURCE),
      viewRisks: can("View", CONTROLS_RESOURCE),
      viewRules: can("View Settings", CONTROLS_RESOURCE),
    }),
    [can],
  );

  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [failedFor, setFailedFor] = useState<string | null>(null);
  const [isReloading, setIsReloading] = useState(false);
  /** Bumped to read everything again; the effect below does the reading. */
  const [reloads, setReloads] = useState(0);
  const canLoad = !isAuthLoading && rights.view && Boolean(projectId);
  const { viewRisks } = rights;

  useEffect(() => {
    if (!canLoad) return;
    // A slower answer for the project before this one must not replace this one's.
    let stale = false;
    loadEarnedValue(projectId, today, viewRisks)
      .then((next) => {
        if (stale) return;
        setLoaded(next);
        setFailedFor(null);
      })
      .catch((error: unknown) => {
        console.error("Failed to load earned value:", error);
        if (!stale) setFailedFor(projectId);
      })
      .finally(() => {
        if (!stale) setIsReloading(false);
      });
    return () => {
      stale = true;
    };
  }, [canLoad, projectId, reloads, today, viewRisks]);

  const reload = useCallback(() => {
    setIsReloading(true);
    setReloads((count) => count + 1);
  }, []);

  // Another project's figures never show while this one's load.
  const current = loaded?.projectId === projectId ? loaded : null;
  const costs = current?.costs ?? NO_COSTS;
  const snapshots = current?.snapshots ?? NO_SNAPSHOTS;

  const recordMonth = useCallback(
    async ({ costs: input, snapshot: draft }: MonthRecord): Promise<void> => {
      if (!user || !projectId) throw new ControlsError("Sign in and choose a project first.");
      if (!can("Record Cost", EVM_PERMISSION_RESOURCE)) {
        throw new ControlsError("You do not have permission to record cost.");
      }
      const [problem] = input ? Object.values(validateCostMonth(input, costs, today)) : [];
      if (problem) throw new ControlsError(problem);
      if (draft && !canSnapshotPeriod(draft.periodKey, today)) {
        throw new ControlsError(
          `The figures of ${formatPeriodKey(draft.periodKey)} can no longer be saved: the registers only say what is done today.`,
        );
      }

      const changes = input
        ? costMonthChanges(input, costs).map((change) => ({
            ...change,
            periodKey: input.periodKey,
            id: actualCostId(input.periodKey, change.lane),
          }))
        : [];
      const stamp = { updatedAt: serverTimestamp(), updatedBy: user.id, updatedByName: user.name };
      const now = new Date();
      let isOvertaken = false;

      const written = await runTransaction(db, async (transaction) => {
        const costRefs = changes.map((change) => doc(under(projectId, ACTUAL_COST_COLLECTION), change.id));
        const monthRef = draft ? doc(under(projectId, EVM_SNAPSHOT_COLLECTION), draft.periodKey) : null;
        const [costDocs, monthDoc] = await Promise.all([
          Promise.all(costRefs.map((reference) => transaction.get(reference))),
          monthRef ? transaction.get(monthRef) : null,
        ]);

        const stored = costDocs.map((entry) => (entry.exists() ? readActualCost(entry.id, entry.data()) : null));
        const overtaken = changes.find(
          (change, index) => !sameCost(stored[index], costs.find((cost) => cost.id === change.id)),
        );
        if (overtaken) {
          isOvertaken = true;
          throw new ControlsError(
            `Not saved: somebody else has changed the ${LANE_LABELS[overtaken.lane].toLowerCase()} cost of ${formatPeriodKey(overtaken.periodKey)}. Theirs will show here in a moment. Save again to replace it with yours.`,
          );
        }
        const month = monthDoc?.exists() ? readEvmSnapshot(monthDoc.id, monthDoc.data()) : null;
        if (draft && !sameMonth(month, snapshots.find((entry) => entry.periodKey === draft.periodKey))) {
          isOvertaken = true;
          throw new ControlsError(
            `Not saved: somebody else has saved the figures of ${formatPeriodKey(draft.periodKey)}. Theirs will show here in a moment. Save again to replace them.`,
          );
        }

        const saved = changes.map((change, index): ActualCost | null => {
          const { lane, periodKey, amount, note } = change;
          if (amount === null) {
            transaction.delete(costRefs[index]);
            return null;
          }
          const revision = (stored[index]?.revision ?? 0) + 1;
          const fields = { globalProjectId: projectId, periodKey, lane, amount, note, source: "manual", revision, ...stamp };
          if (costDocs[index].exists()) transaction.update(costRefs[index], fields);
          else {
            transaction.set(costRefs[index], {
              ...fields,
              createdAt: serverTimestamp(),
              createdBy: user.id,
              createdByName: user.name,
            });
          }
          return { id: change.id, periodKey, lane, amount, note, revision, updatedAt: now, updatedBy: user.id, updatedByName: user.name };
        });
        if (!draft || !monthRef) return { saved, month: null };
        const revision = (month?.revision ?? 0) + 1;
        transaction.set(monthRef, {
          globalProjectId: projectId,
          ...draft,
          revision,
          savedAt: serverTimestamp(),
          savedBy: user.id,
          savedByName: user.name,
        });
        return {
          saved,
          month: { ...draft, id: draft.periodKey, revision, savedAt: now, savedBy: user.id, savedByName: user.name },
        };
      }).catch((error: unknown) => {
        // Theirs is read behind the form, which shows it beside what was typed.
        if (isOvertaken) reload();
        throw error;
      });

      setLoaded((state) => {
        if (state?.projectId !== projectId) return state;
        const touched = new Set(changes.map((change) => change.id));
        const { month } = written;
        return {
          ...state,
          costs: sortActualCosts([
            ...state.costs.filter((cost) => !touched.has(cost.id)),
            ...written.saved.filter((cost): cost is ActualCost => cost !== null),
          ]),
          snapshots: month
            ? sortEvmSnapshots([...state.snapshots.filter((entry) => entry.periodKey !== month.periodKey), month])
            : state.snapshots,
        };
      });

      const log = (action: string, periodKey: string, collectionName: string, details: Record<string, unknown>) =>
        void logUserActivity({
          userId: user.id,
          userName: user.name,
          userEmail: user.email,
          module: "Project Management",
          action,
          details: { project: projectName, month: formatPeriodKey(periodKey), ...details },
          recordId: periodKey,
          recordRef: formatPeriodKey(periodKey),
          projectId,
          collectionName,
        });
      if (input && changes.length) {
        log(
          "Record Actual Cost",
          input.periodKey,
          ACTUAL_COST_COLLECTION,
          Object.fromEntries(changes.map(({ lane, amount }) => [lane, amount ?? "taken out"])),
        );
      }
      if (draft) {
        log("Save Earned Value Month", draft.periodKey, EVM_SNAPSHOT_COLLECTION, {
          asOf: draft.asOfDate,
          baseline: draft.baselineLabel,
          planned: draft.pv,
          earned: draft.ev,
          verified: draft.verifiedEv,
        });
      }
    },
    [can, costs, projectId, projectName, reload, snapshots, today, user],
  );

  const hasFailed = failedFor === projectId;
  return {
    /** `null` when the URL opens no project. */
    project: projectId ? { mappingId: scope?.mappingId ?? "", globalProjectId: projectId, name: projectName } : null,
    rights,
    /** True until rights, the project and its figures are known. */
    isLoading: isAuthLoading || (scope?.isResolving ?? false) || (canLoad && !current && !hasFailed),
    /** The last load failed; what was loaded before it, if anything, is still here. */
    hasFailed,
    isReloading,
    reload,
    isLoaded: current !== null,
    readOn: current?.readOn ?? today,
    baselines: current?.baselines ?? NO_BASELINES,
    settings: useMemo(() => current?.settings ?? resolveProjectControlSettings(undefined), [current]),
    costs,
    snapshots,
    registers: current?.registers ?? null,
    risks: current?.risks ?? null,
    recordMonth,
  };
}

export type EarnedValueData = ReturnType<typeof useEarnedValueData>;
