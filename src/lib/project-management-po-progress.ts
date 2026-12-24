/**
 * How far the supply of one purchase order has come: for each of its lines, the quantity that has
 * passed Manufacturing Clearance, Inspection, MDCC, Dispatch, GRN and MVAC.
 *
 * The figures are the balances the supply screens keep for every order line, read as they are —
 * nothing here changes how they are counted. A line that was only ever marked on a stage's old
 * register, which holds one status for the whole item, shows that status instead.
 *
 * Pure (no Firebase, no React) so the reading rules stay unit-testable.
 */

import { INSPECTION_PO_LINE_BALANCE_COLLECTION } from "./project-management-inspection-quantity.ts";
import { MC_PO_LINE_BALANCE_COLLECTION, effectivePoQty } from "./project-management-mc-quantity.ts";
import { SUPPLY_STAGE_DEFINITIONS } from "./project-management-supply-ledger.ts";
import { resolvePoLineId, toNumber, type PurchaseOrder } from "./purchase-orders.ts";
import {
  DI_COLLECTION,
  GRN_COLLECTION,
  INSPECTION_COLLECTION,
  MC_COLLECTION,
  MDCC_COLLECTION,
  MVAC_COLLECTION,
} from "./supply-gates.ts";

export type PoStageKey = "mc" | "inspection" | "mdcc" | "di" | "grn" | "mvac";

export interface PoSupplyStage {
  key: PoStageKey;
  /** What a quantity that has passed is called, as on the stage's own screens. */
  label: string;
  /** The stage itself, for "what comes next". */
  name: string;
  /** Where the stage keeps its balance for each order line, and the field that holds what passed. */
  balances: string;
  passedField: string;
  /** Raised and waiting for a decision. */
  waitingField: string;
  /** The old register: one record per BOQ item, and the statuses in it that mean the item passed. */
  register: string;
  passedStatuses: readonly string[];
}

/** In the order material goes through them. */
export const PO_SUPPLY_STAGES: readonly PoSupplyStage[] = [
  {
    key: "mc",
    label: "Cleared",
    name: "Manufacturing Clearance",
    balances: MC_PO_LINE_BALANCE_COLLECTION,
    passedField: "approvedQty",
    waitingField: "reservedQty",
    register: MC_COLLECTION,
    passedStatuses: ["Cleared"],
  },
  {
    key: "inspection",
    label: "Inspected",
    name: "Inspection",
    balances: INSPECTION_PO_LINE_BALANCE_COLLECTION,
    passedField: "acceptedQty",
    waitingField: "offeredPendingQty",
    register: INSPECTION_COLLECTION,
    passedStatuses: ["Passed", "Passed with Punch Items"],
  },
  {
    key: "mdcc",
    label: "MDCC Cleared",
    name: "MDCC",
    balances: SUPPLY_STAGE_DEFINITIONS.mdcc.balanceCollection,
    passedField: "acceptedQty",
    waitingField: "inFlightQty",
    register: MDCC_COLLECTION,
    passedStatuses: ["Issued"],
  },
  {
    key: "di",
    label: "Dispatched",
    name: "Dispatch Instruction",
    balances: SUPPLY_STAGE_DEFINITIONS.di.balanceCollection,
    passedField: "acceptedQty",
    waitingField: "inFlightQty",
    register: DI_COLLECTION,
    passedStatuses: ["Dispatched"],
  },
  {
    key: "grn",
    label: "Received",
    name: "GRN",
    balances: SUPPLY_STAGE_DEFINITIONS.grn.balanceCollection,
    passedField: "acceptedQty",
    waitingField: "inFlightQty",
    register: GRN_COLLECTION,
    passedStatuses: ["Received Clean"],
  },
  {
    key: "mvac",
    label: "Jointly Accepted",
    name: "MVAC",
    balances: SUPPLY_STAGE_DEFINITIONS.mvac.balanceCollection,
    passedField: "acceptedQty",
    waitingField: "inFlightQty",
    register: MVAC_COLLECTION,
    passedStatuses: ["Signed"],
  },
];

/** Statuses an old register shows before anything has been done there. */
const NOTHING_YET = new Set(["Pending", "Not Requested", "Not Received"]);

/** What the stages hold, by stage: a balance for each order line, an old record for each BOQ item. */
export interface PoSupplyRecords {
  balances: Partial<Record<PoStageKey, ReadonlyArray<Record<string, unknown>>>>;
  register: Partial<Record<PoStageKey, ReadonlyMap<string, Record<string, unknown>>>>;
}

export interface PoStageProgress {
  /** False for Inspection and MDCC when the BOQ item is marked as not needing an inspection. */
  isNeeded: boolean;
  passedQty: number;
  waitingQty: number;
  /** 0 to 1 of the quantity on order. */
  share: number;
  isFull: boolean;
  /** The status typed on the stage's old register, when no quantity was ever recorded there. */
  recorded: string;
}

export interface PoLineProgress {
  lineId: string;
  /** What is on order, less what was cancelled. */
  orderedQty: number;
  amount: number;
  stages: Record<PoStageKey, PoStageProgress>;
  /** The first stage the line has not passed in full; null when it has passed them all. */
  next: PoStageKey | null;
}

/** Quantities carry three decimals, as in the supply ledgers. */
const EPSILON = 0.0005;

function stageProgress(
  stage: PoSupplyStage,
  orderedQty: number,
  isNeeded: boolean,
  balance: Record<string, unknown> | undefined,
  record: Record<string, unknown> | undefined,
): PoStageProgress {
  const nothing: PoStageProgress = {
    isNeeded,
    passedQty: 0,
    waitingQty: 0,
    share: 0,
    isFull: false,
    recorded: "",
  };
  if (!isNeeded) return nothing;

  if (balance) {
    const passedQty = Math.max(0, toNumber(balance[stage.passedField]));
    return {
      ...nothing,
      passedQty,
      waitingQty: Math.max(0, toNumber(balance[stage.waitingField])),
      share: orderedQty > 0 ? Math.min(1, passedQty / orderedQty) : 0,
      isFull: orderedQty > 0 && passedQty + EPSILON >= orderedQty,
    };
  }

  const status = String(record?.status ?? "");
  if (!status || NOTHING_YET.has(status)) return nothing;
  const passed = stage.passedStatuses.includes(status);
  return { ...nothing, recorded: status, share: passed ? 1 : 0, isFull: passed };
}

/**
 * Whether an old register's record speaks for this order. The supply screens keep the same records
 * up to date for the screens that still read them, from the first lot on ("Cleared" once any of the
 * item is); those carry a `source`, and the balance already says how much.
 */
const wasTypedForOrder = (record: Record<string, unknown> | undefined, poId: string): boolean =>
  Boolean(record && !record.source && (!record.poId || record.poId === poId));

/** Each line of the order, in its order. A line cancelled in full is left out: nothing is awaited. */
export function poLineProgress(
  po: Pick<PurchaseOrder, "id" | "items">,
  records: PoSupplyRecords,
  /** BOQ items marked as not needing an inspection. They skip Inspection and MDCC. */
  directItems: ReadonlySet<string>,
): PoLineProgress[] {
  const balanceOf = new Map<string, Record<string, unknown>>();
  for (const stage of PO_SUPPLY_STAGES) {
    for (const balance of records.balances[stage.key] ?? []) {
      if (balance.poId === po.id) balanceOf.set(`${stage.key} ${String(balance.poLineId)}`, balance);
    }
  }

  return (po.items ?? []).flatMap((item, index) => {
    const lineId = resolvePoLineId(item, index);
    const orderedQty = effectivePoQty({
      orderedQty: toNumber(item.qty),
      cancelledQty: toNumber(item.cancelledQty),
    });
    if (orderedQty <= 0) return [];

    const isDirect = Boolean(item.boqItemId && directItems.has(item.boqItemId));
    const stages = {} as Record<PoStageKey, PoStageProgress>;
    for (const stage of PO_SUPPLY_STAGES) {
      const record = item.boqItemId ? records.register[stage.key]?.get(item.boqItemId) : undefined;
      stages[stage.key] = stageProgress(
        stage,
        orderedQty,
        !(isDirect && (stage.key === "inspection" || stage.key === "mdcc")),
        balanceOf.get(`${stage.key} ${lineId}`),
        wasTypedForOrder(record, po.id) ? record : undefined,
      );
    }
    const next = PO_SUPPLY_STAGES.find(({ key }) => stages[key].isNeeded && !stages[key].isFull);
    return [{ lineId, orderedQty, amount: toNumber(item.amount), stages, next: next?.key ?? null }];
  });
}

export interface PoStageTotal {
  key: PoStageKey;
  label: string;
  /** Lines that go through the stage at all. */
  lineCount: number;
  fullCount: number;
  /** Lines with a quantity raised and waiting for a decision. */
  waitingCount: number;
  /** Of the order's value; 100 only when every line has passed in full. */
  percent: number;
}

/**
 * How much of the order has passed each stage, by value: a stage reads 40% when lines worth 40% of
 * the order have passed, so a cheap line with a large quantity does not outweigh the main item.
 */
export function poStageTotals(lines: readonly PoLineProgress[]): PoStageTotal[] {
  // An order whose lines carry no value still has progress: its lines then count alike.
  const hasValue = lines.some((line) => line.amount > 0);
  return PO_SUPPLY_STAGES.map(({ key, label }) => {
    const needed = lines.filter((line) => line.stages[key].isNeeded);
    const weightOf = (line: PoLineProgress) => (hasValue ? Math.max(0, line.amount) : 1);
    const weight = needed.reduce((sum, line) => sum + weightOf(line), 0);
    const passed = needed.reduce((sum, line) => sum + weightOf(line) * line.stages[key].share, 0);
    const fullCount = needed.filter((line) => line.stages[key].isFull).length;

    const exact = weight > 0 ? (passed / weight) * 100 : 0;
    // Neither "0%" with something through, nor "100%" with something missing.
    let percent = Math.min(99, Math.floor(exact + 1e-9));
    if (needed.length > 0 && fullCount === needed.length) percent = 100;
    else if (percent === 0 && needed.some((line) => line.stages[key].share > 0)) percent = 1;

    return {
      key,
      label,
      lineCount: needed.length,
      fullCount,
      waitingCount: needed.filter((line) => line.stages[key].waitingQty > 0).length,
      percent,
    };
  });
}

/** Whether anything at all has been recorded at any stage. */
export const hasSupplyStarted = (lines: readonly PoLineProgress[]): boolean =>
  lines.some((line) =>
    PO_SUPPLY_STAGES.some(({ key }) => {
      const stage = line.stages[key];
      return stage.passedQty > 0 || stage.waitingQty > 0 || Boolean(stage.recorded);
    }),
  );

/** The furthest stage any line of the order has reached; null when nothing has passed one yet. */
export function furthestStage(lines: readonly PoLineProgress[]): PoSupplyStage | null {
  for (let index = PO_SUPPLY_STAGES.length - 1; index >= 0; index -= 1) {
    const stage = PO_SUPPLY_STAGES[index];
    if (lines.some((line) => line.stages[stage.key].share > 0)) return stage;
  }
  return null;
}
