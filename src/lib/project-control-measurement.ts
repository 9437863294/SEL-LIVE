/**
 * What the registers say has been done — the facts earned value is worked out from.
 *
 * `project-control-progress.ts` turns facts into percentages; this reads the facts out of the
 * records people already keep, so nobody types a percentage:
 *
 *   supply    purchase orders, drawings, MC, inspections, MDCC, dispatches, GRN and MVAC
 *   civil     quantities certified in a JMC
 *   erection  the same, or Tower Progress for a BOQ group somebody has linked to one of its
 *             activities (`TowerMeasure`)
 *
 * **By quantity, not by record.** Each supply gate keeps one record per BOQ line, and it reads
 * "Received" as soon as anything has been received. Taken as it stands, the first drum of a hundred
 * would earn the weight of all of them, so every stage is credited for the share of the quantity
 * that has passed it. A record typed on one of the old per-item registers may carry no quantity; it
 * was only ever made for a whole line, and counts as one.
 *
 * All of it is as of now. No register can say what had been done on some earlier day, which is why
 * past months come only from what was saved at the time (`EvmSnapshot`).
 *
 * Pure (no Firebase, no React) so every rule is unit-testable with `node --test`.
 */

import { unitKey } from "./boq-breakdown.ts";
import {
  aggregateMeasurementsByBoqKey,
  civilBoqKeyOfBoqItem,
  type MeasurementEntryLike,
} from "./civil-execution.ts";
import { getMdlRollup, isMdlApproved, type MdlDrawing } from "./mdl.ts";
import type { BaselineValueBasis } from "./project-control-baseline.ts";
import { groupBoqItems, type BoqGroup, type BoqRecord } from "./project-control-boq-groups.ts";
import {
  rollUpProgress,
  type LineProgressInput,
  type SupplyGateFacts,
  type TowerProgressFact,
} from "./project-control-progress.ts";
import {
  ALL_TOWER_ACTIVITIES,
  type ProjectControlSettings,
  type SupplyEarningStage,
} from "./project-control-settings.ts";
import { boqLineValues } from "./project-management-boq-subitems.ts";
import {
  buildPoLineLedgers,
  effectivePoQty,
  poLineKey,
  type McHeader,
  type McItem,
  type McPoLine,
} from "./project-management-mc-quantity.ts";
import {
  buildSupplyLedgers,
  supplyPoLineKey,
  type SupplyDoc,
  type SupplyDocItem,
} from "./project-management-supply-ledger.ts";
import {
  activityStatusCredit,
  buildTowerSpans,
  computeTowerProgressPct,
  isBay,
  spanActivityState,
  type ProjectTower,
  type TowerActivityConfig,
  type TowerActivityState,
} from "./project-management-tower-progress.ts";
import { resolvePoLineId, type PurchaseOrder } from "./purchase-orders.ts";
import { toNumber } from "./quantity-format.ts";
import { isInspectionRequired } from "./supply-gates.ts";

/** One of the per-item gate records (`supply-gates.ts`): its id is the BOQ line's. */
export type GateRecord = Record<string, unknown> & { id: string };

export interface TowerLine {
  towers: readonly ProjectTower[];
  activities: readonly TowerActivityConfig[];
}

/** Everything read to say what has been done on a project. */
export interface ProgressRegisters {
  boqItems: readonly BoqRecord[];
  purchaseOrders: readonly PurchaseOrder[];
  drawings: readonly MdlDrawing[];
  clearances: readonly GateRecord[];
  inspections: readonly GateRecord[];
  mdccRecords: readonly GateRecord[];
  dispatches: readonly GateRecord[];
  receipts: readonly GateRecord[];
  acceptances: readonly GateRecord[];
  /** The two gates whose per-item record has no quantity on it, by document. */
  mcHeaders: readonly McHeader[];
  mcItems: readonly McItem[];
  mdccDocs: readonly SupplyDoc[];
  mdccItems: readonly SupplyDocItem[];
  jmcEntries: readonly MeasurementEntryLike[];
  /** Read only when the project measures something by Tower Progress. */
  towerLine: TowerLine | null;
}

/* ── Supply ─────────────────────────────────────────────────────────────────────────────────── */

/** An order that commits to buying: a draft is not one, and a cancelled one no longer is. */
const LIVE_PO_STATUSES: ReadonlySet<string> = new Set(["Issued", "Received"]);

/** Who wrote a gate record: these come from the quantity documents, anything else was typed in. */
const FROM_MC_DOCUMENT = "mcDocument";
const FROM_SUPPLY_DOCUMENT = "supplyDocument";

function orderedLines(purchaseOrders: readonly PurchaseOrder[]): McPoLine[] {
  return purchaseOrders
    .filter((po) => LIVE_PO_STATUSES.has(String(po.status ?? "")))
    .flatMap((po) =>
      (po.items ?? []).map((item, index) => ({
        poId: po.id,
        poNumber: po.poNumber ?? "",
        poLineId: resolvePoLineId(item, index),
        boqItemId: item.boqItemId,
        itemDescription: item.description ?? "",
        unit: item.unit ?? "",
        orderedQty: toNumber(item.qty),
        cancelledQty: toNumber(item.cancelledQty),
      })),
    )
    .filter((line) => Boolean(line.boqItemId) && effectivePoQty(line) > 0);
}

function groupBy<T>(rows: readonly T[], keyOf: (row: T) => string | undefined): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const key = keyOf(row);
    if (!key) continue;
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }
  return groups;
}

const byId = <T extends { id: string }>(records: readonly T[]) =>
  new Map(records.map((record) => [record.id, record]));

/** What a line's scope comes to: its BOQ quantity and any variation approved on top of it. */
const scopeQty = (item: BoqRecord): number =>
  Math.max(0, toNumber(item.QTY) + toNumber(item.variationApprovedQty));

const sum = (values: readonly number[]): number => values.reduce((total, value) => total + value, 0);

/** The facts of every BOQ line that has any, by BOQ line. A line not in the map has nothing recorded. */
export function readSupplyFacts(registers: ProgressRegisters): Map<string, SupplyGateFacts> {
  const poLines = orderedLines(registers.purchaseOrders);
  const linesByItem = groupBy(poLines, (line) => line.boqItemId);
  const mcLedgers = buildPoLineLedgers(poLines, registers.mcItems, registers.mcHeaders);
  const mdccLedgers = buildSupplyLedgers(
    "mdcc",
    // The ceiling is not read here, only what the client has cleared.
    poLines.map((line) => ({ ...line, upstreamQty: effectivePoQty(line) })),
    registers.mdccItems,
    registers.mdccDocs,
  );
  const drawings = byId(registers.drawings);
  const clearances = byId(registers.clearances);
  const inspections = byId(registers.inspections);
  const mdccRecords = byId(registers.mdccRecords);
  const dispatches = byId(registers.dispatches);
  const receipts = byId(registers.receipts);
  const acceptances = byId(registers.acceptances);

  const facts = new Map<string, SupplyGateFacts>();
  for (const item of registers.boqItems) {
    const lines = linesByItem.get(item.id) ?? [];
    const clearance = clearances.get(item.id);
    const inspection = inspections.get(item.id);
    const mdcc = mdccRecords.get(item.id);
    const dispatch = dispatches.get(item.id);
    const receipt = receipts.get(item.id);
    const acceptance = acceptances.get(item.id);
    const drawing = drawings.get(item.id);
    if (!lines.length && !clearance && !inspection && !mdcc && !dispatch && !receipt && !acceptance && !drawing) {
      continue;
    }

    /* "All of it" is the BOQ quantity, so a line half ordered cannot earn more than half. A line
       bought in another unit — an LS of earthing ordered as rods and metres of strip — cannot be
       held against the BOQ quantity; there, all of it is all that was ordered. */
    const boqQty = scopeQty(item);
    const boqUnit = unitKey(item.Unit);
    const orderedQty = sum(lines.map(effectivePoQty));
    const isSameUnit = lines.every((line) => !boqUnit || !unitKey(line.unit) || unitKey(line.unit) === boqUnit);
    const whole = isSameUnit && boqQty > 0 ? boqQty : orderedQty;
    const share = (quantity: number): number => {
      if (!(quantity > 0)) return 0;
      return whole > 0 ? Math.min(1, quantity / whole) : 1;
    };
    /** A gate that has been passed, for the quantity on its record — the whole line when it has none. */
    const passed = (isPassed: boolean, quantity: unknown): number => {
      if (!isPassed) return 0;
      return toNumber(quantity) > 0 ? share(toNumber(quantity)) : 1;
    };

    const inspected = passed(
      inspection?.status === "Passed" || inspection?.status === "Passed with Punch Items",
      inspection?.qtyAccepted,
    );
    const dispatched = passed(dispatch?.status === "Dispatched", dispatch?.dispatchQty);
    const isReceived = receipt?.status === "Received Clean" || receipt?.status === "Received with Discrepancy";
    // Material received and turned away has a quantity accepted of zero, which is not "no quantity".
    const received =
      isReceived && receipt?.acceptedQty != null
        ? share(toNumber(receipt.acceptedQty))
        : passed(isReceived, receipt?.receivedQty);
    const accepted = passed(acceptance?.status === "Signed", acceptance?.qtyAccepted);

    const shares: Partial<Record<SupplyEarningStage, number>> = {
      po: share(orderedQty),
      mc:
        clearance?.status === "Cleared" && clearance.source !== FROM_MC_DOCUMENT
          ? 1
          : share(sum(lines.map((line) => mcLedgers.get(poLineKey(line.poId, line.poLineId))?.approvedQty ?? 0))),
      /* No register records work in the factory. But what has been inspected, dispatched, received or
         accepted has been made, so it is credited then — without this, a line delivered and accepted
         in full would stop short of 100% for ever. */
      manufacturing: Math.max(
        Math.min(1, Math.max(0, toNumber(clearance?.manufacturingProgressPct) / 100)),
        inspected,
        dispatched,
        received,
        accepted,
      ),
      inspection: inspected,
      mdcc:
        mdcc?.status === "Issued" && mdcc.source !== FROM_SUPPLY_DOCUMENT
          ? 1
          : share(sum(lines.map((line) => mdccLedgers.get(supplyPoLineKey(line.poId, line.poLineId))?.acceptedQty ?? 0))),
      di: dispatched,
      grn: received,
      mvac: accepted,
    };
    facts.set(item.id, {
      drawingRequired: String(item.MDL ?? "").trim().toLowerCase() === "yes",
      drawingApproved: isMdlApproved(getMdlRollup(drawing).status),
      inspectionRequired: isInspectionRequired(item["Inspection Required"]),
      shares,
    });
  }
  return facts;
}

/* ── Civil, and erection certified the same way ─────────────────────────────────────────────── */

export interface MeasuredQuantity {
  certifiedQty: number;
  executedQty: number;
  approvedQty: number;
}

/**
 * JMC quantities by BOQ line. A JMC names a line by scope and serial number, not by id, so lines
 * that share both cannot be told apart: they share what was measured, in proportion to quantity.
 */
export function readMeasuredQuantities(
  registers: Pick<ProgressRegisters, "boqItems" | "jmcEntries">,
): Map<string, MeasuredQuantity> {
  const measured = aggregateMeasurementsByBoqKey([...registers.jmcEntries]);
  const quantities = new Map<string, MeasuredQuantity>();
  for (const [key, items] of groupBy(registers.boqItems, civilBoqKeyOfBoqItem)) {
    const total = measured.get(key);
    if (!total) continue;
    const approvedQty = sum(items.map(scopeQty));
    for (const item of items) {
      quantities.set(item.id, { certifiedQty: total.certifiedQty, executedQty: total.executedQty, approvedQty });
    }
  }
  return quantities;
}

/* ── Erection by Tower Progress ─────────────────────────────────────────────────────────────── */

/**
 * Not waiting for a checker, and not sent back by one. Tower Progress stopped asking for
 * verification in December 2026 and approves work as it is recorded, so what waits today is older
 * work nobody decided on. Work in progress is not waiting: it keeps the half credit it has.
 */
const isVerified = (state: TowerActivityState): boolean =>
  state.status !== "Under Verification" &&
  state.verificationState !== "Pending" &&
  state.verificationState !== "Rejected";

/** The same tower with only its verified work left on it. */
const verifiedOnly = (tower: ProjectTower): Pick<ProjectTower, "activities" | "kind"> => ({
  kind: tower.kind,
  activities: Object.fromEntries(
    Object.entries(tower.activities).filter(([, state]) => isVerified(state)),
  ),
});

/**
 * One activity's progress, tower by tower or span by span, exactly as Tower Progress credits it.
 * Spans weigh by their length when every one of them has a length, and equally otherwise: leaving
 * out those without one would drop real work. Empty when the project does not run the activity.
 */
export function readTowerFacts(activityKey: string, line: TowerLine): TowerProgressFact[] {
  const towers = line.towers.filter((tower) => !isBay(tower));
  if (activityKey === ALL_TOWER_ACTIVITIES) {
    return towers.map((tower) => ({
      towerId: tower.id,
      towerNo: tower.towerNo,
      progressPct: computeTowerProgressPct(tower),
      verifiedProgressPct: computeTowerProgressPct(verifiedOnly(tower)),
    }));
  }

  const activity = line.activities.find((entry) => entry.key === activityKey && entry.enabled);
  if (!activity) return [];
  const progressOf = (state: TowerActivityState | undefined) => {
    const progressPct = state ? activityStatusCredit(state.status) * 100 : 0;
    return { progressPct, verifiedProgressPct: state && isVerified(state) ? progressPct : 0 };
  };
  if (activity.measure === "tower") {
    return towers.map((tower) => ({
      towerId: tower.id,
      towerNo: tower.towerNo,
      ...progressOf(tower.activities[activity.key]),
    }));
  }
  const spans = buildTowerSpans(line.towers);
  const hasLengths = spans.every((span) => (span.lengthM ?? 0) > 0);
  return spans.map((span) => ({
    towerId: span.id,
    towerNo: `${span.from.towerNo} to ${span.to.towerNo}`,
    ...progressOf(spanActivityState(span, activity.key)),
    ...(hasLengths ? { boqBasis: "per-span" as const, spanToNextM: span.lengthM } : {}),
  }));
}

/* ── By BOQ group ───────────────────────────────────────────────────────────────────────────── */

export type ProgressSource = "supply" | "jmc" | "towers";

export interface GroupProgress {
  /** How much of the group's value is earned, 0–1. Absent when nothing can say, with the reason. */
  earned?: number;
  /** The part of it no checker still has to decide. */
  verified?: number;
  /** Measured in a JMC and not certified: not in `earned`. */
  uncertified: number;
  source: ProgressSource;
  problem?: string;
}

export interface ProgressMeasurement {
  groups: BoqGroup[];
  /** By `BoqGroup.key`. */
  progress: Map<string, GroupProgress>;
}

/**
 * How far every BOQ group has come. Lines weigh by their value on the baseline's own basis; where
 * the whole group has no price on it, by the other one, because a share needs weights and not money.
 */
export function measureProgress(
  registers: ProgressRegisters,
  settings: Pick<ProjectControlSettings, "supplyEarningRule" | "supplyEarningOverrides" | "towerMeasures">,
  basis: BaselineValueBasis,
): ProgressMeasurement {
  const groups = groupBoqItems(registers.boqItems);
  const items = byId(registers.boqItems);
  const supply = readSupplyFacts(registers);
  const measured = readMeasuredQuantities(registers);
  const activityOf = new Map(settings.towerMeasures.map((measure) => [measure.groupKey, measure.activity]));

  const progress = new Map<string, GroupProgress>();
  const inputs: LineProgressInput[] = [];
  for (const group of groups) {
    const other: BaselineValueBasis = basis === "budget" ? "contract" : "budget";
    const weight = group.value[basis] > 0 ? basis : other;
    const activity = group.lane === "erection" ? activityOf.get(group.key) : undefined;
    const towers = activity && registers.towerLine ? readTowerFacts(activity, registers.towerLine) : undefined;
    const source: ProgressSource = activity ? "towers" : group.lane === "supply" ? "supply" : "jmc";

    const problem =
      group.value[weight] <= 0
        ? "None of its BOQ lines has a price, so there is nothing to weigh their progress by."
        : activity && !towers?.length
          ? "It is measured by Tower Progress, which has no towers or no longer has the activity chosen for it."
          : group.isLaneAssumed && group.scope && !group.itemIds.some((id) => supply.has(id))
            ? `No register records progress for the scope “${group.scope}”.`
            : undefined;
    progress.set(group.key, { source, uncertified: 0, ...(problem ? { problem } : {}) });
    if (problem) continue;

    for (const id of group.itemIds) {
      const item = items.get(id);
      if (!item) continue;
      inputs.push({
        boqItemId: id,
        boqItem: item,
        controlAccountId: group.key,
        lane: group.lane,
        budgetValue: boqLineValues(item)[weight],
        ...(source === "supply" ? { supply: supply.get(id) } : {}),
        ...(source === "jmc" ? { civil: measured.get(id) ?? { certifiedQty: 0, approvedQty: 0 } } : {}),
        ...(source === "towers" ? { towers } : {}),
      });
    }
  }

  for (const [key, account] of rollUpProgress(inputs, settings).byControlAccount) {
    const group = progress.get(key);
    if (!group || !(account.budgetValue > 0)) continue;
    group.earned = account.earnedValue / account.budgetValue;
    group.verified = account.verifiedEarnedValue / account.budgetValue;
    group.uncertified = account.uncertifiedValue / account.budgetValue;
  }
  return { groups, progress };
}
