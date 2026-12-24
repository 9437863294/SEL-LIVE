"use client";

/**
 * Reading and writing Inspection calls.
 *
 * The quantity rules live in `project-management-inspection-quantity.ts`, which is pure and
 * tested. This module is the Firestore half.
 *
 * The one thing worth reading before changing anything here: an inspection's ceiling is the
 * *cleared* quantity, so this loader composes with the MC ledger rather than reading the PO
 * directly. `loadInspectionWorkspace` builds the MC workspace first, takes `approvedQty` per PO
 * line from it, and only then builds the inspection ledgers on top. That is what makes "MC has
 * cleared 40 of the 100 ordered, so 40 is inspectable" fall out of the data instead of being a
 * rule someone has to remember.
 *
 * Concurrency is guarded the same way as MC — one transacted document per PO line — because the
 * client SDK cannot run a query inside a transaction and two people offering the same cleared
 * quantity would otherwise both pass a stale check.
 */

import {
  collection,
  doc,
  getDocs,
  query,
  runTransaction,
  serverTimestamp,
  where,
  writeBatch,
  type DocumentReference,
  type Transaction,
} from "firebase/firestore";
import { db } from "@/lib/firebase";
import {
  decisionWorkflowFrom,
  decisionWorkflowRef,
  isOnRecord,
  openRequestIn,
  settledFields,
  trailEntry,
} from "@/lib/project-management-decision-requests";
import {
  actRefusal,
  isSentBack,
  type RequestVersion,
} from "@/lib/project-management-decision-stages";
import {
  DEFAULT_INSPECTION_RESULT_STEPS,
  INSPECTION_RESULT_APPROVAL_COLLECTION,
  INSPECTION_RESULT_WORKFLOW_DOC_ID,
  RECORDED_ON_REGISTER,
  type InspectionResultApproval,
} from "@/lib/project-management-inspection-workflow";
import { stampMillis } from "@/lib/project-management-mc-register";
import { toNumber } from "@/lib/purchase-orders";
import { INSPECTION_COLLECTION, type PunchItem } from "@/lib/supply-gates";
import type { ActionLog } from "@/lib/types";
import { stableText } from "@/lib/workflow-editor";
import {
  MC_PO_LINE_BALANCE_COLLECTION,
  mcPoLineBalanceId,
  poLineKey,
} from "@/lib/project-management-mc-quantity";
import { loadMcWorkspace } from "@/lib/project-management-mc-service";
import {
  INSPECTION_CALL_COLLECTION,
  INSPECTION_CALL_ITEM_COLLECTION,
  INSPECTION_PO_LINE_BALANCE_COLLECTION,
  buildInspectionLedgers,
  checkBalanceForOffer,
  generateInspectionCallNumber,
  inspectionPoLineBalanceId,
  inspectionPoLineKey,
  isDecidedInspectionItem,
  rebuildInspectionPoLineBalance,
  rejectedQtyOf,
  resultStatusFor,
  settleInspectionCalls,
  type InspectablePoLine,
  type InspectionCall,
  type InspectionCallItem,
  type InspectionCallStatus,
  type InspectionLedger,
  type InspectionPoLineBalance,
  type InspectionRework,
} from "@/lib/project-management-inspection-quantity";

/** Thrown when the atomic re-check refuses an offer. Carries the user-facing message. */
export const INSPECTION_BALANCE_CONFLICT = "INSPECTION_BALANCE_CONFLICT";

export interface InspectionActor {
  id: string;
  name: string;
}

export interface InspectionWorkspace {
  poLines: InspectablePoLine[];
  calls: InspectionCall[];
  items: InspectionCallItem[];
  ledgers: Map<string, InspectionLedger>;
  vendorByPoId: Map<string, { vendorId: string; vendorName: string }>;
  /** BOQ serial numbers, for the gate-record projection which keys on the BOQ item. */
  boqSlNoByBoqItemId: Map<string, string>;
}

/**
 * Marks an `inspections` record as owned by the call projection rather than typed in on the old
 * per-item register.
 *
 * As with MC: the projection may only downgrade what it created. A result recorded directly on
 * the item gate register has no counterpart in the call ledger, so recomputing from the ledger
 * would read it as "never inspected" and silently reopen a gate somebody had closed.
 */
export const INSPECTION_GATE_SOURCE_CALL = "inspectionCall";

const projectPath = (globalProjectId: string, name: string) =>
  collection(db, "projects", globalProjectId, name);

/**
 * Loads the inspectable PO lines, the calls raised so far, and the resulting ledgers.
 *
 * A PO line appears here even when nothing has been cleared for it — with `mcApprovedQty: 0`, so
 * the screen can say "awaiting clearance" rather than silently omitting the line. Omitting it
 * would leave a buyer hunting for an item that is on the PO but not on this list.
 */
export async function loadInspectionWorkspace(
  globalProjectId: string,
  options: { excludeCallId?: string } = {},
): Promise<InspectionWorkspace> {
  const [mc, callSnapshot, itemSnapshot] = await Promise.all([
    loadMcWorkspace(globalProjectId),
    getDocs(projectPath(globalProjectId, INSPECTION_CALL_COLLECTION)),
    getDocs(projectPath(globalProjectId, INSPECTION_CALL_ITEM_COLLECTION)),
  ]);

  const poLines: InspectablePoLine[] = mc.poLines.map((line) => {
    const mcLedger = mc.ledgers.get(poLineKey(line.poId, line.poLineId));
    return {
      poId: line.poId,
      poNumber: line.poNumber,
      poLineId: line.poLineId,
      boqItemId: line.boqItemId,
      itemDescription: line.itemDescription,
      unit: line.unit,
      orderedQty: line.orderedQty,
      // The ceiling. Approved MC quantity only — a submitted-but-undecided clearance is not a
      // licence to manufacture, so it is not a licence to offer for inspection either.
      mcApprovedQty: mcLedger?.approvedQty ?? 0,
      rate: line.rate,
    };
  });

  const stored = callSnapshot.docs.map(
    (entry) => ({ id: entry.id, ...entry.data() }) as InspectionCall,
  );
  const items = itemSnapshot.docs.map(
    (entry) => ({ id: entry.id, ...entry.data() }) as InspectionCallItem,
  );

  return {
    poLines,
    calls: settleInspectionCalls(stored, items),
    items,
    ledgers: buildInspectionLedgers(poLines, items, stored, options),
    vendorByPoId: mc.vendorByPoId,
    boqSlNoByBoqItemId: mc.boqSlNoByBoqItemId,
  };
}

/**
 * Projects the call ledger onto the old per-BOQ-item inspection gate records.
 *
 * The old `inspections` record is what `canIssueMdcc` reads, along with five screens and
 * `boq-traceability`. Without this, recording a result on a call would leave every one of them
 * showing "Not Requested" and MDCC permanently shut.
 *
 * This projection carries more than MC's, because the old record already has somewhere to put it:
 * `qtyOffered`, `qtyAccepted`, `qtyRejected` and `punchItems` all exist on `InspectionRecord`. The
 * punch items matter most — `canIssueMdcc` reads them directly to decide whether a conditional
 * pass may proceed, so a projection that dropped them would let blocked material through.
 *
 * Status mapping, summed across every PO line for the BOQ item:
 *   nothing raised            → leave alone (the register's own "Not Requested")
 *   only undecided offers     → Requested
 *   accepted, punch open      → Passed with Punch Items
 *   accepted, nothing open    → Passed
 *   decided with none accepted→ Failed
 *   every call cancelled      → Not Requested, for a record this projection made
 *
 * One-directional and idempotent, as with `syncMcGateRecords`.
 */
export async function syncInspectionGateRecords(globalProjectId: string): Promise<number> {
  const { poLines, items, calls, boqSlNoByBoqItemId } = await loadInspectionWorkspace(
    globalProjectId,
  );

  /** PO identity per BOQ item, for the gate record's own fields. */
  const lineMeta = new Map<string, { poId: string; poNumber: string; description: string }>();
  const boqItemIdByPoLine = new Map<string, string>();
  for (const line of poLines) {
    if (!line.boqItemId) continue;
    if (!lineMeta.has(line.boqItemId)) {
      lineMeta.set(line.boqItemId, {
        poId: line.poId,
        poNumber: line.poNumber,
        description: line.itemDescription,
      });
    }
    boqItemIdByPoLine.set(inspectionPoLineKey(line.poId, line.poLineId), line.boqItemId);
  }

  const callsById = new Map(calls.map((call) => [call.id, call]));

  type Rolled = {
    offeredQty: number;
    acceptedQty: number;
    rejectedQty: number;
    pendingCount: number;
    decidedCount: number;
    punchItems: PunchItem[];
    /** Of the latest inspection, whichever call it was on. */
    inspectionDate: string;
    inspectorName: string;
  };
  const byBoqItemId = new Map<string, Rolled>();
  /** The BOQ items a live call speaks for, even where its order line is no longer to be found. */
  const liveBoqItemIds = new Set<string>();

  for (const item of items) {
    const call = callsById.get(item.callId);
    // A cancelled call, or a cancelled line, authorises nothing. A call of which only the rest was
    // cancelled reads "Completed" here, and the lines that have their result count.
    if (!call || call.status === "Cancelled" || item.status === "Cancelled") continue;
    // A draft has not been offered to anyone yet.
    if (call.status === "Draft") continue;
    if (item.boqItemId) liveBoqItemIds.add(item.boqItemId);
    const boqItemId = boqItemIdByPoLine.get(inspectionPoLineKey(item.poId, item.poLineId));
    if (!boqItemId) continue;
    liveBoqItemIds.add(boqItemId);

    const rolled =
      byBoqItemId.get(boqItemId) ??
      {
        offeredQty: 0,
        acceptedQty: 0,
        rejectedQty: 0,
        pendingCount: 0,
        decidedCount: 0,
        punchItems: [] as PunchItem[],
        inspectionDate: "",
        inspectorName: "",
      };

    rolled.offeredQty += toNumber(item.offeredQty);
    rolled.acceptedQty += toNumber(item.acceptedQty);
    rolled.rejectedQty += rejectedQtyOf(item);
    if (item.status === "Pending") {
      rolled.pendingCount += 1;
    } else {
      rolled.decidedCount += 1;
      // The calls come in no order, so the date decides which inspection was the last.
      const inspectedOn = item.inspectionDate || call.inspectionDate || "";
      if (inspectedOn && inspectedOn >= rolled.inspectionDate) {
        rolled.inspectionDate = inspectedOn;
        rolled.inspectorName = call.inspectorName ?? "";
      }
    }
    if (item.punchItems?.length) rolled.punchItems.push(...item.punchItems);

    byBoqItemId.set(boqItemId, rolled);
  }

  const existingSnapshot = await getDocs(projectPath(globalProjectId, INSPECTION_COLLECTION));
  const existingById = new Map(
    existingSnapshot.docs.map((entry) => [entry.id, entry.data() as Record<string, unknown>]),
  );

  const batch = writeBatch(db);
  let written = 0;

  for (const [boqItemId, rolled] of byBoqItemId) {
    const meta = lineMeta.get(boqItemId);
    if (!meta) continue;

    const status =
      rolled.decidedCount === 0
        ? "Requested"
        : rolled.acceptedQty > 0
          ? rolled.punchItems.some((punch) => !punch.closed)
            ? "Passed with Punch Items"
            : "Passed"
          : "Failed";

    const existing = existingById.get(boqItemId);
    // Leave a record the old register owns alone — its status was typed in, not derived.
    if (existing && existing.source !== INSPECTION_GATE_SOURCE_CALL) continue;

    const payload: Record<string, unknown> = {
      boqItemId,
      boqSlNo: boqSlNoByBoqItemId.get(boqItemId) ?? "",
      description: meta.description,
      poId: meta.poId,
      poNumber: meta.poNumber,
      status,
      qtyOffered: rolled.offeredQty,
      qtyAccepted: rolled.acceptedQty,
      qtyRejected: rolled.rejectedQty,
      source: INSPECTION_GATE_SOURCE_CALL,
    };
    // Points that belonged to a call cancelled since go with it.
    if (rolled.punchItems.length || (existing?.punchItems as PunchItem[] | undefined)?.length) {
      payload.punchItems = rolled.punchItems;
    }
    if (rolled.inspectionDate) {
      payload.inspectionDate = rolled.inspectionDate;
      payload.inspectorName = rolled.inspectorName;
    }

    // Skip a write that would change nothing, so the count means something.
    if (existing && Object.entries(payload).every(([key, value]) => stableText(existing[key]) === stableText(value))) {
      continue;
    }

    batch.set(
      doc(db, "projects", globalProjectId, INSPECTION_COLLECTION, boqItemId),
      { ...payload, updatedAt: serverTimestamp() },
      { merge: true },
    );
    written += 1;
  }

  // Every call that offered the item was cancelled, so it is back where it was before the first one.
  for (const [boqItemId, existing] of existingById) {
    if (existing.source !== INSPECTION_GATE_SOURCE_CALL || liveBoqItemIds.has(boqItemId)) continue;
    if (existing.status === "Not Requested") continue;
    batch.set(
      doc(db, "projects", globalProjectId, INSPECTION_COLLECTION, boqItemId),
      {
        status: "Not Requested",
        qtyOffered: 0,
        qtyAccepted: 0,
        qtyRejected: 0,
        punchItems: [],
        inspectionDate: "",
        inspectorName: "",
        updatedAt: serverTimestamp(),
      },
      { merge: true },
    );
    written += 1;
  }

  if (written > 0) await batch.commit();
  return written;
}

export interface InspectionDraftLine {
  poId: string;
  poNumber: string;
  poLineId: string;
  boqItemId?: string;
  itemDescription: string;
  unit: string;
  offeredQty: number;
  remarks?: string;
  /** The rejected quantity this offers again, when it does. */
  rework?: InspectionRework;
}

export interface CreateInspectionCallParams {
  globalProjectId: string;
  vendorId: string;
  vendorName: string;
  callDate: string;
  inspectorName?: string;
  agency?: string;
  remarks?: string;
  lines: readonly InspectionDraftLine[];
  /** Cleared quantity per line key, so the transaction can check without re-reading the MC data. */
  clearedQtyByLineKey: ReadonlyMap<string, number>;
  /** Draft holds nothing; Called reserves the offered quantity. */
  submit: boolean;
  /**
   * The draft being finished, as it was opened. It stays the same document: its lines are replaced,
   * and nothing is saved when somebody else has changed, raised or deleted it since.
   */
  draft?: { callId: string; updatedAt?: unknown };
  actor: InspectionActor;
}

const callRefOf = (globalProjectId: string, callId: string) =>
  doc(db, "projects", globalProjectId, INSPECTION_CALL_COLLECTION, callId);
const itemRefOf = (globalProjectId: string, itemId: string) =>
  doc(db, "projects", globalProjectId, INSPECTION_CALL_ITEM_COLLECTION, itemId);
export const resultRequestRef = (globalProjectId: string, requestId: string) =>
  doc(db, "projects", globalProjectId, INSPECTION_RESULT_APPROVAL_COLLECTION, requestId);
const balanceRefOf = (globalProjectId: string, line: { poId: string; poLineId: string }) =>
  doc(
    db,
    "projects",
    globalProjectId,
    INSPECTION_PO_LINE_BALANCE_COLLECTION,
    inspectionPoLineBalanceId(line.poId, line.poLineId),
  );

/** The lines a call has now, to be read again in a transaction, which cannot run this query itself. */
export const callLineRefs = async (globalProjectId: string, callId: string): Promise<DocumentReference[]> =>
  (
    await getDocs(
      query(projectPath(globalProjectId, INSPECTION_CALL_ITEM_COLLECTION), where("callId", "==", callId)),
    )
  ).docs.map((entry) => entry.ref);

/** The lines of a call that have not been cancelled, as they are at this moment. */
export async function readCallLines(
  transaction: Transaction,
  refs: readonly DocumentReference[],
): Promise<InspectionCallItem[]> {
  const snapshots = await Promise.all(refs.map((ref) => transaction.get(ref)));
  return snapshots
    .filter((snapshot) => snapshot.exists())
    .map((snapshot) => ({ id: snapshot.id, ...snapshot.data() }) as InspectionCallItem)
    .filter((item) => item.status !== "Cancelled");
}

/** The approvals that lines are waiting in, as far as they are still open. */
async function openRequestsOf(
  transaction: Transaction,
  globalProjectId: string,
  lines: readonly InspectionCallItem[],
): Promise<Array<InspectionResultApproval & { id: string }>> {
  const ids = [...new Set(lines.flatMap((line) => line.approvalId || []))];
  const snapshots = await Promise.all(ids.map((id) => transaction.get(resultRequestRef(globalProjectId, id))));
  return snapshots.flatMap((snapshot) => {
    const request = openRequestIn<InspectionResultApproval>(snapshot);
    return request ? [{ ...request, id: snapshot.id }] : [];
  });
}

/** The draft as it is now. Fails unless it is still the one that was opened. */
async function readDraft(
  transaction: Transaction,
  globalProjectId: string,
  { callId, updatedAt }: { callId: string; updatedAt?: unknown },
): Promise<InspectionCall> {
  const live = (await transaction.get(callRefOf(globalProjectId, callId))).data() as InspectionCall | undefined;
  if (!live) {
    throw new Error("This draft has been deleted, so there is nothing to finish. Raise a new call instead.");
  }
  if (live.status !== "Draft") {
    throw new Error("This draft has already been raised. Open the register to see it.");
  }
  if (stampMillis(live.updatedAt) !== stampMillis(updatedAt)) {
    throw new Error(
      `${live.updatedByName ? `${live.updatedByName} has` : "Somebody has"} changed this draft since you opened it. Open it again from the register to go on from there.`,
    );
  }
  return live;
}

/**
 * Raises an inspection call or finishes a draft of one, reserving its offered quantity atomically
 * when it is called.
 *
 * All-or-nothing on submit, as with MC: a partially-reserved call is a document the inspector
 * cannot work from.
 */
export async function createInspectionCall({
  globalProjectId,
  vendorId,
  vendorName,
  callDate,
  inspectorName,
  agency,
  remarks,
  lines,
  clearedQtyByLineKey,
  submit,
  draft,
  actor,
}: CreateInspectionCallParams): Promise<{ callId: string; callNumber: string }> {
  const itemCollection = projectPath(globalProjectId, INSPECTION_CALL_ITEM_COLLECTION);
  const callRef = draft
    ? callRefOf(globalProjectId, draft.callId)
    : doc(projectPath(globalProjectId, INSPECTION_CALL_COLLECTION));
  // The number carries the date, so a draft's follows the date until the call is raised.
  const callNumber = generateInspectionCallNumber(callDate, callRef.id);
  // Whoever changes a draft's lines changes the draft with them, which `readDraft` notices.
  const replaced = draft ? await callLineRefs(globalProjectId, draft.callId) : [];
  const itemRefs = lines.map(() => doc(itemCollection));

  const callPayload = (live: InspectionCall | null): Record<string, unknown> => {
    const payload: Record<string, unknown> = {
      callNumber,
      globalProjectId,
      vendorId,
      vendorName,
      callDate,
      status: submit ? "Called" : "Draft",
      updatedAt: serverTimestamp(),
      updatedBy: actor.id,
      updatedByName: actor.name,
    };
    if (!live) {
      payload.revision = 0;
      payload.createdAt = serverTimestamp();
      payload.createdBy = actor.id;
      payload.createdByName = actor.name;
    }
    // Never write undefined — a null reads back as a value and defeats the tolerant readers. What a
    // draft had and no longer has is emptied.
    for (const [key, value] of Object.entries({ inspectorName, agency, remarks })) {
      const text = value?.trim() ?? "";
      if (text || live?.[key as "remarks"]) payload[key] = text;
    }
    if (submit) {
      payload.calledAt = serverTimestamp();
      payload.calledBy = actor.id;
      payload.calledByName = actor.name;
    }
    return payload;
  };
  const itemPayload = (line: InspectionDraftLine): Record<string, unknown> => {
    const payload: Record<string, unknown> = {
      callId: callRef.id,
      poId: line.poId,
      poNumber: line.poNumber,
      poLineId: line.poLineId,
      itemDescription: line.itemDescription,
      unit: line.unit,
      offeredQty: line.offeredQty,
      status: "Pending",
      createdAt: serverTimestamp(),
    };
    if (line.boqItemId) payload.boqItemId = line.boqItemId;
    if (line.remarks?.trim()) payload.remarks = line.remarks.trim();
    if (line.rework) payload.rework = { ...line.rework };
    return payload;
  };

  await runTransaction(db, async (transaction) => {
    // Its lines are there already: a first try was saved, and only the answer to it was lost.
    if (itemRefs.length && (await transaction.get(itemRefs[0])).exists()) return;
    const live = draft ? await readDraft(transaction, globalProjectId, draft) : null;

    const balanceRefs = submit ? lines.map((line) => balanceRefOf(globalProjectId, line)) : [];
    /**
     * MC's own guard document, read here so the *ceiling* is atomic too and not just the
     * consumption.
     *
     * `clearedQtyByLineKey` was computed when the screen loaded. If an MC amendment reduced the
     * approved quantity in the meantime, that figure is stale and too high — so the smaller of
     * the two is used. Both guards are keyed `${poId}__${poLineId}`, which is what makes this a
     * document read rather than a query.
     */
    const mcBalanceRefs = submit
      ? lines.map((line) =>
          doc(
            db,
            "projects",
            globalProjectId,
            MC_PO_LINE_BALANCE_COLLECTION,
            mcPoLineBalanceId(line.poId, line.poLineId),
          ),
        )
      : [];
    const [balanceSnapshots, mcBalanceSnapshots] = await Promise.all([
      Promise.all(balanceRefs.map((ref) => transaction.get(ref))),
      Promise.all(mcBalanceRefs.map((ref) => transaction.get(ref))),
    ]);
    const balances = balanceSnapshots.map((snapshot) =>
      snapshot.exists() ? (snapshot.data() as InspectionPoLineBalance) : null,
    );

    /** The binding ceiling for a line, at commit time. */
    const clearedQtyAt = (index: number, line: InspectionDraftLine): number => {
      const atLoad = clearedQtyByLineKey.get(inspectionPoLineKey(line.poId, line.poLineId)) ?? 0;
      const mcSnapshot = mcBalanceSnapshots[index];
      if (!mcSnapshot.exists()) return atLoad;
      return Math.min(atLoad, toNumber((mcSnapshot.data() as { approvedQty?: unknown }).approvedQty));
    };

    // Check every line before writing anything, so the refusal names the real problem rather
    // than whichever line happened to be reached first.
    balances.forEach((balance, index) => {
      const line = lines[index];
      const check = checkBalanceForOffer(line.offeredQty, clearedQtyAt(index, line), balance);
      if (!check.ok) {
        throw new Error(
          `${INSPECTION_BALANCE_CONFLICT}: ${line.poNumber} · ${line.itemDescription} — ${check.message}`,
        );
      }
    });

    transaction.set(callRef, callPayload(live), { merge: true });
    replaced.forEach((ref) => transaction.delete(ref));
    lines.forEach((line, index) => transaction.set(itemRefs[index], itemPayload(line)));

    balances.forEach((existing, index) => {
      const line = lines[index];
      transaction.set(
        balanceRefs[index],
        {
          poId: line.poId,
          poLineId: line.poLineId,
          poNumber: line.poNumber,
          clearedQty: clearedQtyAt(index, line),
          acceptedQty: existing ? toNumber(existing.acceptedQty) : 0,
          offeredPendingQty:
            (existing ? toNumber(existing.offeredPendingQty) : 0) + line.offeredQty,
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );
    });
  });

  // Raising a call puts the item's gate into "Requested". Only on submit — a draft has been
  // offered to nobody.
  if (submit) await syncInspectionGateRecords(globalProjectId);

  return { callId: callRef.id, callNumber };
}

/** One line's result, as the inspector records it. */
export interface InspectionResultLine {
  itemId: string;
  acceptedQty: number;
  punchItems?: PunchItem[];
  serials?: string[];
  remarks?: string;
}

/** The last approval of a result that went through the stages. */
export interface InspectionStageDecision {
  requestId: string;
  /** The request as the person acting had it on screen. */
  seen: RequestVersion;
  /** The action, as it goes on the request's trail. */
  entry: ActionLog;
  /** What it makes of the request, that line of the trail included. */
  update: Record<string, unknown>;
}

const takenText = (lines: number): string =>
  lines === 1
    ? "One line of this call has got its result, or was cancelled, while this was open. Reload the page to see how the call stands."
    : `${lines} lines of this call have got their result, or were cancelled, while this was open. Reload the page to see how the call stands.`;

/**
 * Records the inspection result for a whole call.
 *
 * The offered quantity stops being reserved and the accepted part becomes accepted; the rejected
 * remainder simply returns to the cleared balance, which is what lets reworked material be
 * re-offered without anyone adjusting a figure by hand.
 *
 * The item status is derived from the accepted quantity by `resultStatusFor`, never passed in, so
 * "Passed" with nothing accepted cannot be recorded.
 *
 * A result in the approval stages is recorded by this same function: `stage` is the approval that
 * settles it. Without it, the lines of an open approval are refused, unless every stage has been
 * taken away since, when nobody else is left to decide them.
 */
export async function recordInspectionResult({
  globalProjectId,
  callId,
  inspectionDate,
  inspectorName,
  results,
  actor,
  stage,
}: {
  globalProjectId: string;
  callId: string;
  inspectionDate: string;
  inspectorName?: string;
  results: readonly InspectionResultLine[];
  actor: InspectionActor;
  stage?: InspectionStageDecision;
}): Promise<void> {
  const callRef = callRefOf(globalProjectId, callId);
  const lineRefs = await callLineRefs(globalProjectId, callId);
  const resultByItemId = new Map(results.map((result) => [result.itemId, result]));
  /** A balance document was gone, so there was nothing to move the quantity on. */
  let isBalanceLost = false;

  await runTransaction(db, async (transaction) => {
    isBalanceLost = false;
    if (stage) {
      const now = (await transaction.get(resultRequestRef(globalProjectId, stage.requestId))).data() as
        | InspectionResultApproval
        | undefined;
      if (isOnRecord(now, stage.entry)) return;
      const refusal = actRefusal(now, stage.seen, actor.id);
      if (refusal) throw new Error(refusal);
    }
    const callDoc = await transaction.get(callRef);
    if (!callDoc.exists()) throw new Error("This inspection call no longer exists.");
    const call = callDoc.data() as InspectionCall;

    // A result may only be recorded while the call is live — otherwise a double submit consumes
    // the reserved quantity twice and the guard drifts from the ledger.
    if (call.status !== "Called" && call.status !== "Partially Inspected") {
      throw new Error(
        `This call is already ${call.status.toLowerCase()}. Refresh before recording a result again.`,
      );
    }

    // Read again here: two people recording different lines at once must each see the other's.
    const own = await readCallLines(transaction, lineRefs);
    const decided = own.filter((item) => resultByItemId.has(item.id) && item.status === "Pending");
    const taken = resultByItemId.size - decided.length;
    if (taken) throw new Error(takenText(taken));

    const requests = await openRequestsOf(transaction, globalProjectId, decided);
    const others = requests.filter((request) => request.id !== stage?.requestId);
    const waiting = others.find((request) => !isSentBack(request));
    if (waiting || (others.length && results.some((result) => toNumber(result.acceptedQty) > 0))) {
      const workflow = await transaction.get(decisionWorkflowRef(INSPECTION_RESULT_WORKFLOW_DOC_ID));
      if (decisionWorkflowFrom(workflow.data(), DEFAULT_INSPECTION_RESULT_STEPS).steps.length) {
        throw new Error(
          waiting
            ? `The result of these lines is in approval, at ${waiting.currentStepName || "one of its stages"}. It is decided there, not on the register.`
            : "The result of these lines came back from its approval. Correct it and send it again.",
        );
      }
    }

    const balanceRefs = decided.map((item) => balanceRefOf(globalProjectId, item));
    const balanceSnapshots = await Promise.all(balanceRefs.map((ref) => transaction.get(ref)));

    decided.forEach((item, index) => {
      const result = resultByItemId.get(item.id)!;
      const offeredQty = toNumber(item.offeredQty);
      const acceptedQty = Math.min(toNumber(result.acceptedQty), offeredQty);
      const punchItems = result.punchItems ?? [];
      const status = resultStatusFor(acceptedQty, punchItems);

      const itemUpdate: Record<string, unknown> = {
        acceptedQty,
        status,
        inspectionDate,
        updatedAt: serverTimestamp(),
        updatedBy: actor.id,
        updatedByName: actor.name,
      };
      if (punchItems.length) itemUpdate.punchItems = punchItems;
      if (result.serials?.length) itemUpdate.serials = result.serials;
      if (result.remarks?.trim()) itemUpdate.remarks = result.remarks.trim();
      if (item.approvalId && item.approvalId !== stage?.requestId) itemUpdate.approvalId = "";
      transaction.set(itemRefOf(globalProjectId, item.id), itemUpdate, { merge: true });

      const snapshot = balanceSnapshots[index];
      if (!snapshot.exists()) {
        isBalanceLost = true;
        return;
      }
      const balance = snapshot.data() as InspectionPoLineBalance;
      transaction.set(
        balanceRefs[index],
        {
          // Floored at zero: a guard that has drifted must not be driven negative by a result.
          offeredPendingQty: Math.max(0, toNumber(balance.offeredPendingQty) - offeredQty),
          acceptedQty: toNumber(balance.acceptedQty) + acceptedQty,
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );
    });

    // The call's own status follows its items: every line decided means Completed, some means
    // Partially Inspected. Computed here from what this write is about to produce.
    const decidedIds = new Set(decided.map((item) => item.id));
    const stillPending = own.filter((item) => item.status === "Pending" && !decidedIds.has(item.id));

    const callUpdate: Record<string, unknown> = {
      status: stillPending.length > 0 ? "Partially Inspected" : "Completed",
      inspectionDate,
      updatedAt: serverTimestamp(),
      updatedBy: actor.id,
      updatedByName: actor.name,
    };
    if (inspectorName?.trim()) callUpdate.inspectorName = inspectorName.trim();
    transaction.set(callRef, callUpdate, { merge: true });

    if (stage) {
      transaction.update(resultRequestRef(globalProjectId, stage.requestId), {
        ...stage.update,
        recordedAt: serverTimestamp(),
      });
    }
    // Recorded past an approval that had come back, or that has no stage left: it is over, and the
    // lines it held besides these wait for their own result.
    for (const request of others) {
      transaction.update(
        resultRequestRef(globalProjectId, request.id),
        settledFields("Withdrawn", trailEntry(RECORDED_ON_REGISTER, actor, "Draft")),
      );
    }
    const closed = new Set(others.map((request) => request.id));
    for (const item of stillPending) {
      if (!item.approvalId || !closed.has(item.approvalId)) continue;
      transaction.set(itemRefOf(globalProjectId, item.id), { approvalId: "" }, { merge: true });
    }
  });

  // Outside the transaction because it reads the whole ledger, which a client transaction cannot
  // query. Idempotent, so a failure here leaves the result intact and is repaired by re-running
  // it — which is what the register's Rebuild balances does.
  if (isBalanceLost) await rebuildInspectionPoLineBalances(globalProjectId);
  await syncInspectionGateRecords(globalProjectId);
}

/**
 * Cancels what is still open on a live call and releases the quantity it was holding.
 *
 * A line with a result keeps it, and what was accepted stays counted: the call then reads
 * "Completed", with who cancelled the rest and why. A result still in approval has not been
 * recorded, so it goes with its lines and the approval is closed.
 */
export async function cancelInspectionCall({
  globalProjectId,
  callId,
  reason = "",
  actor,
}: {
  globalProjectId: string;
  callId: string;
  reason?: string;
  actor: InspectionActor;
}): Promise<{ status: InspectionCallStatus }> {
  const callRef = callRefOf(globalProjectId, callId);
  const lineRefs = await callLineRefs(globalProjectId, callId);
  let isBalanceLost = false;
  let status: InspectionCallStatus = "Cancelled";

  await runTransaction(db, async (transaction) => {
    isBalanceLost = false;
    const callDoc = await transaction.get(callRef);
    if (!callDoc.exists()) throw new Error("This inspection call no longer exists.");
    const call = callDoc.data() as InspectionCall;
    if (call.status === "Cancelled") throw new Error("This call is already cancelled.");
    if (call.status === "Completed") {
      throw new Error("A completed inspection cannot be cancelled. Raise a fresh call instead.");
    }
    if (call.status === "Draft") {
      throw new Error("A draft offers nothing yet, so there is nothing to cancel. Delete it instead.");
    }

    const own = await readCallLines(transaction, lineRefs);
    const pending = own.filter((item) => item.status === "Pending");
    status = own.some(isDecidedInspectionItem) ? "Completed" : "Cancelled";
    const requests = await openRequestsOf(transaction, globalProjectId, pending);
    const balanceRefs = pending.map((item) => balanceRefOf(globalProjectId, item));
    const balanceSnapshots = await Promise.all(balanceRefs.map((ref) => transaction.get(ref)));

    pending.forEach((item, index) => {
      transaction.set(
        itemRefOf(globalProjectId, item.id),
        { status: "Cancelled", updatedAt: serverTimestamp() },
        { merge: true },
      );
      const snapshot = balanceSnapshots[index];
      if (!snapshot.exists()) {
        isBalanceLost = true;
        return;
      }
      const balance = snapshot.data() as InspectionPoLineBalance;
      transaction.set(
        balanceRefs[index],
        {
          offeredPendingQty: Math.max(
            0,
            toNumber(balance.offeredPendingQty) - toNumber(item.offeredQty),
          ),
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );
    });

    transaction.set(
      callRef,
      {
        status,
        cancelledAt: serverTimestamp(),
        cancelledBy: actor.id,
        cancelledByName: actor.name,
        ...(reason.trim() ? { cancelRemarks: reason.trim() } : {}),
        updatedAt: serverTimestamp(),
        updatedBy: actor.id,
        updatedByName: actor.name,
      },
      { merge: true },
    );
    for (const request of requests) {
      transaction.update(
        resultRequestRef(globalProjectId, request.id),
        settledFields("Withdrawn", trailEntry("Cancelled", actor, "Draft", reason)),
      );
    }
  });

  // Cancelling withdraws the offer, so the gate has to fall back to whatever other calls say.
  if (isBalanceLost) await rebuildInspectionPoLineBalances(globalProjectId);
  await syncInspectionGateRecords(globalProjectId);
  return { status };
}

/** Deletes a draft call and its lines. Drafts hold no quantity, so no guard changes. */
export async function deleteInspectionDraft(
  globalProjectId: string,
  callId: string,
): Promise<void> {
  const callRef = callRefOf(globalProjectId, callId);
  const lineRefs = await callLineRefs(globalProjectId, callId);
  await runTransaction(db, async (transaction) => {
    const call = (await transaction.get(callRef)).data() as InspectionCall | undefined;
    if (!call) return;
    if (call.status !== "Draft") {
      throw new Error("Only a draft call can be deleted. Cancel it instead.");
    }
    lineRefs.forEach((ref) => transaction.delete(ref));
    transaction.delete(callRef);
  });
}

/**
 * Recomputes every guard document from the call items.
 *
 * The guard is derived data, so it can always be rebuilt. Exposed because an interrupted
 * transaction would otherwise leave a line permanently under-available with no way back — and
 * because a later MC clearance raises the ceiling, which the stored `clearedQty` only picks up
 * when it is rewritten.
 */
export async function rebuildInspectionPoLineBalances(globalProjectId: string): Promise<number> {
  const { poLines, ledgers } = await loadInspectionWorkspace(globalProjectId);
  const batch = writeBatch(db);
  let written = 0;

  for (const line of poLines) {
    const ledger = ledgers.get(inspectionPoLineKey(line.poId, line.poLineId));
    if (!ledger) continue;
    batch.set(
      doc(
        db,
        "projects",
        globalProjectId,
        INSPECTION_PO_LINE_BALANCE_COLLECTION,
        inspectionPoLineBalanceId(line.poId, line.poLineId),
      ),
      { ...rebuildInspectionPoLineBalance(ledger), updatedAt: serverTimestamp() },
      { merge: true },
    );
    written += 1;
  }

  await batch.commit();
  return written;
}

/** `clearedQty` per line key, as `createInspectionCall` needs it. */
export const clearedQtyByLineKey = (
  poLines: readonly InspectablePoLine[],
): Map<string, number> =>
  new Map(
    poLines.map((line) => [
      inspectionPoLineKey(line.poId, line.poLineId),
      Math.max(0, toNumber(line.mcApprovedQty)),
    ]),
  );

/** Total rejected quantity on a call, for the register and the rework view. */
export const callRejectedQty = (items: readonly InspectionCallItem[]): number =>
  Math.round(items.reduce((sum, item) => sum + rejectedQtyOf(item), 0) * 1000) / 1000;
