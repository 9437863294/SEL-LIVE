"use client";

/**
 * Loads the registers behind `calculateProjectControlTower` and returns the computed summary.
 *
 * Lifted out of project-control-tower.tsx so the module landing page and the Reports tower read
 * the same fifteen registers through one implementation — two copies of this list would drift the
 * moment a gate is added, and the figures on the two screens would quietly disagree.
 *
 * It is a wide read (one query per register), so callers should render their structure first and
 * let the figures arrive, rather than holding the whole page on a skeleton.
 *
 * One register that cannot be read must not take the other fourteen with it, and must not count as
 * an empty one either: `summary` is there only when everything was read, while `partial` and
 * `failed` let a report show what is known and name what is not. The registers are read from the
 * server, because the browser answers an offline query with "no records" instead of an error.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { collection, doc, getDocFromServer, getDocsFromServer } from "firebase/firestore";
import { db } from "@/lib/firebase";
import {
  calculateProjectControlTower,
  type ProjectControlTowerSummary,
} from "@/lib/project-management-dashboard";
import type { TowerRegister } from "@/lib/project-management-reports-tower";
import {
  JMC_ENTRY_COLLECTION,
  SUBCONTRACTOR_BILL_COLLECTION,
  WORK_ORDER_COLLECTION,
} from "@/lib/civil-execution";
import { WORK_PACKAGE_COLLECTION } from "@/lib/project-management-work-packages";
import { MDL_COLLECTION } from "@/lib/mdl";
import { PO_COLLECTION } from "@/lib/purchase-orders";
import { RFQ_COLLECTION } from "@/lib/rfq";
import {
  DI_COLLECTION,
  GRN_COLLECTION,
  INSPECTION_COLLECTION,
  MC_COLLECTION,
  MDCC_COLLECTION,
  MVAC_COLLECTION,
} from "@/lib/supply-gates";

export interface ControlTowerMapping {
  id: string;
  projectName: string;
  globalProjectId: string;
  endDate?: string;
}

export interface ControlTowerState {
  /** The complete figures: null until they are read, and when any register could not be. */
  summary: ProjectControlTowerSummary | null;
  isLoading: boolean;
  error: string;
  reload: () => Promise<void>;
  /**
   * The figures with whatever was read, the `failed` registers counting as empty. Show them only
   * through `buildTowerReport`, which blanks every figure a failed register touches. Null when
   * nothing at all was read.
   */
  partial: ProjectControlTowerSummary | null;
  failed: readonly TowerRegister[];
  /** When the figures on screen were read. */
  loadedAt: Date | null;
  /** They are being read again, with the last ones still there to look at. */
  isRefreshing: boolean;
}

type RecordRegister = Exclude<TowerRegister, "settings">;

/** Each register under a project, by the name the calculation takes it as. */
const REGISTERS: ReadonlyArray<{ name: RecordRegister; path: string }> = [
  { name: "boqItems", path: "boqItems" },
  { name: "indents", path: "indents" },
  { name: "rfqs", path: RFQ_COLLECTION },
  { name: "purchaseOrders", path: PO_COLLECTION },
  { name: "mdlDrawings", path: MDL_COLLECTION },
  { name: "manufacturingClearances", path: MC_COLLECTION },
  { name: "inspections", path: INSPECTION_COLLECTION },
  { name: "mdccRecords", path: MDCC_COLLECTION },
  { name: "dispatchInstructions", path: DI_COLLECTION },
  { name: "grns", path: GRN_COLLECTION },
  { name: "mvacRecords", path: MVAC_COLLECTION },
  // The project's civil registers (Subcontractors Management work orders and bills, the project JMC
  // register) — read-only join. Billing Recon's MVAC entries are not read.
  { name: "workOrders", path: WORK_ORDER_COLLECTION },
  { name: "jmcEntries", path: JMC_ENTRY_COLLECTION },
  { name: "subcontractorBills", path: SUBCONTRACTOR_BILL_COLLECTION },
  // Erection has no other register to measure progress by.
  { name: "workPackages", path: WORK_PACKAGE_COLLECTION },
];

/** One finished read, and the project it belongs to — so it is never shown under another. */
interface Loaded {
  projectId: string;
  figures: ProjectControlTowerSummary | null;
  failed: TowerRegister[];
  at: Date;
}

const NOTHING_FAILED: readonly TowerRegister[] = [];

export function useControlTowerSummary(
  mapping: ControlTowerMapping | null,
  enabled = true,
): ControlTowerState {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [isFetching, setIsFetching] = useState(false);
  /** Counts the reads, so an answer that a later read has overtaken is dropped. */
  const latest = useRef(0);

  const globalProjectId = mapping?.globalProjectId ?? "";
  const endDate = mapping?.endDate;

  const reload = useCallback(async () => {
    if (!globalProjectId) return;
    latest.current += 1;
    const request = latest.current;
    setIsFetching(true);

    const [registerResults, [settingsResult]] = await Promise.all([
      Promise.allSettled(
        REGISTERS.map(({ path }) => getDocsFromServer(collection(db, "projects", globalProjectId, path))),
      ),
      Promise.allSettled([getDocFromServer(doc(db, "projectManagementSettings", "general"))]),
    ]);
    // Another project was opened, or this one read again, while these were on their way.
    if (request !== latest.current) return;

    const failed: TowerRegister[] = [];
    const records = {} as Record<RecordRegister, Array<Record<string, unknown>>>;
    registerResults.forEach((result, index) => {
      const { name } = REGISTERS[index];
      if (result.status === "fulfilled") {
        records[name] = result.value.docs.map((record) => ({ id: record.id, ...record.data() }));
      } else {
        console.error(`Project Management summary: ${name} could not be read:`, result.reason);
        records[name] = [];
        failed.push(name);
      }
    });
    if (settingsResult.status === "rejected") {
      console.error("Project Management summary: the settings could not be read:", settingsResult.reason);
      failed.push("settings");
    }
    const settings = settingsResult.status === "fulfilled" ? settingsResult.value.data() : undefined;
    const numberSetting = (key: string) =>
      typeof settings?.[key] === "number" ? (settings[key] as number) : undefined;

    let figures: ProjectControlTowerSummary | null = null;
    if (REGISTERS.some(({ name }) => !failed.includes(name))) {
      try {
        figures = calculateProjectControlTower({
          ...records,
          leadTimeDays: numberSetting("leadTimeDays"),
          tolerancePct: numberSetting("variationTolerancePct"),
          stallDays: numberSetting("stallDays"),
          projectEndDate: endDate,
        });
      } catch (error) {
        console.error("Project Management summary: the figures could not be worked out:", error);
        failed.splice(0, failed.length, ...REGISTERS.map(({ name }) => name));
      }
    }
    setLoaded({ projectId: globalProjectId, figures, failed, at: new Date() });
    setIsFetching(false);
  }, [globalProjectId, endDate]);

  useEffect(() => {
    if (!enabled || !globalProjectId) return;
    // The fetch sets its own loading flag as it starts; that is what this effect is for.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void reload();
  }, [enabled, globalProjectId, reload]);

  // Nothing is loading when there is no project to load for, or the caller has it switched off.
  const isActive = enabled && Boolean(globalProjectId);
  // The last project's figures are not this one's.
  const current = loaded && loaded.projectId === globalProjectId ? loaded : null;
  const summary = current && current.failed.length === 0 ? current.figures : null;

  return {
    summary,
    isLoading: isActive && (!current || (isFetching && !summary)),
    error:
      current && !summary && !isFetching
        ? "The live project summary could not be loaded. Your underlying registers are unchanged."
        : "",
    reload,
    partial: current?.figures ?? null,
    failed: current?.failed ?? NOTHING_FAILED,
    loadedAt: current?.at ?? null,
    isRefreshing: isActive && Boolean(current) && isFetching,
  };
}
