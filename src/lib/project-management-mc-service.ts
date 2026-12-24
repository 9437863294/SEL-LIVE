"use client";

/**
 * Reading and writing Manufacturing Clearance documents.
 *
 * The quantity rules all live in `project-management-mc-quantity.ts`, which is pure and tested.
 * This module is the Firestore half: it loads the PO lines and existing clearances a screen needs,
 * and performs the writes that move quantity between Available, Reserved and Approved.
 *
 * The one thing that cannot be done in the pure lib is the race. Two buyers looking at the same
 * 200 remaining will both raise 150, and a client-side balance check cannot stop them because the
 * client SDK cannot run a *query* inside a transaction. So every write that changes quantity
 * transacts on one guard document per PO line (`mcPoLineBalances`), which makes the check atomic.
 * The MC items stay the ledger of record; the guard is derived and rebuildable.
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
  type Transaction,
} from "firebase/firestore";
import { db } from "@/lib/firebase";
import { todayIso } from "@/lib/iso-date";
import {
  atStageFields,
  decisionWorkflowFrom,
  decisionWorkflowRef,
  isOnRecord,
  openRequestIn,
  settledFields,
  trailEntry,
  type StageTurn,
} from "@/lib/project-management-decision-requests";
import { actRefusal, type RequestVersion } from "@/lib/project-management-decision-stages";
import { isDrawingListed } from "@/lib/project-management-drawing-check";
import type { ActionLog, BoqItem } from "@/lib/types";
import { PO_COLLECTION, resolvePoLineId, toNumber, type PurchaseOrder } from "@/lib/purchase-orders";
import { MC_COLLECTION } from "@/lib/supply-gates";
import {
  MC_HEADER_COLLECTION,
  MC_ITEM_COLLECTION,
  MC_PO_LINE_BALANCE_COLLECTION,
  buildPoLineLedgers,
  checkBalanceForReservation,
  effectivePoQty,
  generateMcNumber,
  isOpenMcItem,
  mcPoLineBalanceId,
  poLineKey,
  rebuildPoLineBalance,
  settleMcHeaders,
  type McHeader,
  type McHeaderStatus,
  type McItem,
  type McPoLine,
  type McPoLineBalance,
  type PoLineLedger,
} from "@/lib/project-management-mc-quantity";
import {
  firstClearedDays,
  itemLabelOf,
  stampMillis,
  type McHeaderRecord,
} from "@/lib/project-management-mc-register";
import {
  DEFAULT_MC_CLEARANCE_STEPS,
  MC_CLEARANCE_APPROVAL_COLLECTION,
  MC_CLEARANCE_WORKFLOW_DOC_ID,
  type McClearanceApproval,
} from "@/lib/project-management-mc-workflow";

/** Thrown when the atomic re-check refuses a submission. Carries the user-facing message. */
export const MC_BALANCE_CONFLICT = "MC_BALANCE_CONFLICT";

export interface McActor {
  id: string;
  name: string;
}

/** Everything the MC screens read in one pass. */
export interface McWorkspace {
  poLines: McPoLine[];
  headers: McHeader[];
  items: McItem[];
  ledgers: Map<string, PoLineLedger>;
  /** Vendor of each PO, for the grouping check and the vendor picker. */
  vendorByPoId: Map<string, { vendorId: string; vendorName: string }>;
  /** BOQ serial numbers, for the gate-record projection which keys on the BOQ item. */
  boqSlNoByBoqItemId: Map<string, string>;
  /** BOQ items on the Master Drawing List, for the check on their drawings. */
  drawingItemIds: ReadonlySet<string>;
}

/**
 * Marks a `manufacturingClearances` record as owned by the MC-document projection rather than
 * typed in on the old per-item register.
 *
 * The projection may only downgrade what it created. A record cleared directly on the item gate
 * register has no counterpart in the quantity ledger, so recomputing from the ledger would read
 * it as "nothing approved" and silently reopen a gate somebody had closed.
 */
export const MC_GATE_SOURCE_DOCUMENT = "mcDocument";

const projectPath = (globalProjectId: string, name: string) =>
  collection(db, "projects", globalProjectId, name);

const getBoqSlNo = (item: BoqItem) => String(item["BOQ SL No"] ?? item["SL. No."] ?? "");

/**
 * Flattens every line of every clearable PO into `McPoLine`s.
 *
 * Only Issued and Received POs are clearable — a Draft PO is not an order yet, and clearing a
 * Cancelled one would authorise manufacturing nobody is going to pay for.
 */
export function buildMcPoLines(
  purchaseOrders: readonly PurchaseOrder[],
  boqSlNoByBoqItemId: ReadonlyMap<string, string> = new Map(),
): McPoLine[] {
  const lines: McPoLine[] = [];
  for (const po of purchaseOrders) {
    if (po.status !== "Issued" && po.status !== "Received") continue;
    (po.items ?? []).forEach((item, index) => {
      const orderedQty = toNumber(item.qty);
      if (orderedQty <= 0) return;
      const rate = toNumber(item.rate) || toNumber(item.amount) / orderedQty;
      lines.push({
        poId: po.id,
        poNumber: po.poNumber,
        poLineId: resolvePoLineId(item, index),
        boqItemId: item.boqItemId,
        itemDescription:
          item.description ||
          (item.boqItemId ? boqSlNoByBoqItemId.get(item.boqItemId) : "") ||
          "Unnamed item",
        unit: item.unit ?? "",
        orderedQty,
        cancelledQty: toNumber(item.cancelledQty),
        rate,
      });
    });
  }
  return lines;
}

/** Loads the PO lines, the clearances raised so far, and the resulting per-line ledgers. */
export async function loadMcWorkspace(
  globalProjectId: string,
  options: { excludeMcId?: string } = {},
): Promise<McWorkspace> {
  const [poSnapshot, boqSnapshot, headerSnapshot, itemSnapshot] = await Promise.all([
    getDocs(projectPath(globalProjectId, PO_COLLECTION)),
    getDocs(projectPath(globalProjectId, "boqItems")),
    getDocs(projectPath(globalProjectId, MC_HEADER_COLLECTION)),
    getDocs(projectPath(globalProjectId, MC_ITEM_COLLECTION)),
  ]);

  const purchaseOrders = poSnapshot.docs.map(
    (entry) => ({ id: entry.id, ...entry.data() }) as PurchaseOrder,
  );
  const boqSlNoByBoqItemId = new Map(
    boqSnapshot.docs.map((entry) => [
      entry.id,
      getBoqSlNo({ id: entry.id, ...entry.data() } as BoqItem),
    ]),
  );

  const poLines = buildMcPoLines(purchaseOrders, boqSlNoByBoqItemId);
  const items = itemSnapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() }) as McItem);
  const stored = headerSnapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() }) as McHeader);

  return {
    poLines,
    headers: settleMcHeaders(stored, items),
    items,
    ledgers: buildPoLineLedgers(poLines, items, stored, options),
    vendorByPoId: new Map(
      purchaseOrders.map((po) => [
        po.id,
        { vendorId: po.vendorId ?? "", vendorName: po.vendorName ?? "" },
      ]),
    ),
    boqSlNoByBoqItemId,
    drawingItemIds: new Set(
      boqSnapshot.docs.filter((entry) => isDrawingListed(entry.data())).map((entry) => entry.id),
    ),
  };
}

/**
 * Projects the quantity ledger onto the old per-BOQ-item gate records.
 *
 * Two MC models coexist: the quantity-driven documents in `mcClearances`, and the original
 * `manufacturingClearances` gate record — one document per BOQ item, status Pending or Cleared —
 * which `canRequestInspection`, `boq-traceability` and six screens still read. Without this
 * projection, approving a clearance would leave every one of them showing "Pending".
 *
 * The mapping is deliberately **permissive**: any approved quantity against any PO line for a
 * BOQ item marks that item Cleared. The old gate is a boolean and cannot express "40 of 100
 * cleared", and its only job is to let inspection be *requested* — the quantity limit is enforced
 * by the inspection ledger, which reads approved quantity directly rather than this status. A
 * stricter "fully cleared" mapping would block inspection of material that is genuinely ready.
 *
 * One-directional: records this projection created are downgraded when their quantity goes away,
 * records typed in on the old register are left alone. Idempotent, so it can be re-run to repair.
 *
 * `workspace` saves the reads when the caller has just made them.
 */
export async function syncMcGateRecords(
  globalProjectId: string,
  workspace?: McWorkspace,
): Promise<number> {
  const { poLines, headers, items, ledgers, boqSlNoByBoqItemId, vendorByPoId } =
    workspace ?? (await loadMcWorkspace(globalProjectId));
  const clearedDays = firstClearedDays(headers, items);

  /** Approved quantity per BOQ item, summed across every PO line that references it. */
  const approvedByBoqItemId = new Map<
    string,
    {
      approvedQty: number;
      poId: string;
      poNumber: string;
      description: string;
      vendorName: string;
      /** The day its first quantity was cleared; empty when that is not on record. */
      clearedOn: string;
    }
  >();

  for (const line of poLines) {
    if (!line.boqItemId) continue;
    const ledger = ledgers.get(poLineKey(line.poId, line.poLineId));
    if (!ledger) continue;
    const entry =
      approvedByBoqItemId.get(line.boqItemId) ??
      {
        approvedQty: 0,
        poId: line.poId,
        poNumber: line.poNumber,
        description: line.itemDescription,
        vendorName: vendorByPoId.get(line.poId)?.vendorName ?? "",
        clearedOn: "",
      };
    entry.approvedQty += ledger.approvedQty;
    const clearedOn = clearedDays.get(poLineKey(line.poId, line.poLineId));
    if (clearedOn && (!entry.clearedOn || clearedOn < entry.clearedOn)) entry.clearedOn = clearedOn;
    approvedByBoqItemId.set(line.boqItemId, entry);
  }

  const existingSnapshot = await getDocs(projectPath(globalProjectId, MC_COLLECTION));
  const existingById = new Map(
    existingSnapshot.docs.map((entry) => [entry.id, entry.data() as Record<string, unknown>]),
  );

  const batch = writeBatch(db);
  let written = 0;

  for (const [boqItemId, entry] of approvedByBoqItemId) {
    const existing = existingById.get(boqItemId);
    const ref = doc(db, "projects", globalProjectId, MC_COLLECTION, boqItemId);

    if (entry.approvedQty > 0) {
      if (existing?.status === "Cleared") continue;
      batch.set(
        ref,
        {
          boqItemId,
          boqSlNo: boqSlNoByBoqItemId.get(boqItemId) ?? "",
          description: entry.description,
          poId: entry.poId,
          poNumber: entry.poNumber,
          vendorName: entry.vendorName,
          status: "Cleared",
          // The day of the decision, not of this run: a rebuild may come weeks after it.
          clearedDate: entry.clearedOn || todayIso(),
          source: MC_GATE_SOURCE_DOCUMENT,
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );
      written += 1;
      continue;
    }

    // Quantity has gone (rejected, withdrawn or amended away). Only reopen a gate this
    // projection closed in the first place.
    if (existing?.status === "Cleared" && existing.source === MC_GATE_SOURCE_DOCUMENT) {
      batch.set(ref, { status: "Pending", updatedAt: serverTimestamp() }, { merge: true });
      written += 1;
    }
  }

  if (written > 0) await batch.commit();
  return written;
}

/** One line the user has asked to clear. */
export interface McDraftLine {
  poId: string;
  poNumber: string;
  poLineId: string;
  boqItemId?: string;
  itemDescription: string;
  unit: string;
  currentMcQty: number;
  remarks?: string;
}

export interface CreateMcParams {
  globalProjectId: string;
  vendorId: string;
  vendorName: string;
  mcDate: string;
  remarks?: string;
  lines: readonly McDraftLine[];
  /** Effective PO quantity per line, so the transaction can check without re-reading every PO. */
  effectiveQtyByLineKey: ReadonlyMap<string, number>;
  /** Draft holds no quantity; Submitted reserves it. */
  submit: boolean;
  /**
   * The draft being finished, as it was opened. It stays the same document: its lines are replaced,
   * and nothing is saved when somebody else has changed, submitted or deleted it since.
   */
  draft?: { mcId: string; updatedAt?: unknown };
  /** The first stage of a clearance that goes through the approval stages; null for the register. */
  approval?: McApprovalOpening | null;
  actor: McActor;
}

/** What a submission takes with it into the approval stages; see `openMcApproval`. */
export interface McApprovalOpening {
  turn: StageTurn;
  mappingId: string;
  /** Quantity at the order's rates. */
  totalAmount: number;
}

const mcHeaderRef = (globalProjectId: string, mcId: string) =>
  doc(db, "projects", globalProjectId, MC_HEADER_COLLECTION, mcId);
/** A clearance's request has the clearance's own id, so there can never be two. */
export const mcRequestRef = (globalProjectId: string, mcId: string) =>
  doc(db, "projects", globalProjectId, MC_CLEARANCE_APPROVAL_COLLECTION, mcId);
const mcBalanceRef = (globalProjectId: string, line: { poId: string; poLineId: string }) =>
  doc(
    db,
    "projects",
    globalProjectId,
    MC_PO_LINE_BALANCE_COLLECTION,
    mcPoLineBalanceId(line.poId, line.poLineId),
  );

/** The draft as it is now. Fails unless it is still the one that was opened. */
async function readDraft(
  transaction: Transaction,
  globalProjectId: string,
  { mcId, updatedAt }: { mcId: string; updatedAt?: unknown },
): Promise<McHeaderRecord> {
  const live = (await transaction.get(mcHeaderRef(globalProjectId, mcId))).data() as
    | McHeaderRecord
    | undefined;
  if (!live) {
    throw new Error("This draft has been deleted, so there is nothing to finish. Raise a new clearance instead.");
  }
  if (live.status !== "Draft") {
    throw new Error("This draft has already been submitted. Open the register to see it.");
  }
  if (stampMillis(live.updatedAt) !== stampMillis(updatedAt)) {
    throw new Error(
      `${live.updatedByName ? `${live.updatedByName} has` : "Somebody has"} changed this draft since you opened it. Open it again from the register to go on from there.`,
    );
  }
  return live;
}

/**
 * Creates an MC or finishes a draft of one, reserving its quantity atomically when it is submitted.
 *
 * A submission re-reads every affected guard document in the transaction and refuses the whole MC if
 * any single line no longer fits. All-or-nothing is deliberate: a partially-reserved MC would be a
 * document the vendor cannot act on. When it goes through the approval stages, its request is opened
 * in the same transaction, so a clearance is never held without anybody being asked to decide it.
 */
export async function createMcDocument({
  globalProjectId,
  vendorId,
  vendorName,
  mcDate,
  remarks,
  lines,
  effectiveQtyByLineKey,
  submit,
  draft,
  approval,
  actor,
}: CreateMcParams): Promise<{ mcId: string; mcNumber: string }> {
  const itemCollection = projectPath(globalProjectId, MC_ITEM_COLLECTION);
  const headerRef = draft
    ? mcHeaderRef(globalProjectId, draft.mcId)
    : doc(projectPath(globalProjectId, MC_HEADER_COLLECTION));
  const requestRef = mcRequestRef(globalProjectId, headerRef.id);
  // Whoever changes a draft's lines changes the draft with them, which `readDraft` notices.
  const replaced = draft
    ? (await getDocs(query(itemCollection, where("mcId", "==", draft.mcId)))).docs.map((entry) => entry.ref)
    : [];
  const itemRefs = lines.map(() => doc(itemCollection));
  const balanceRefs = submit ? lines.map((line) => mcBalanceRef(globalProjectId, line)) : [];
  const note = remarks?.trim() ?? "";
  let mcNumber = "";

  const itemPayload = (line: McDraftLine): Record<string, unknown> => {
    const payload: Record<string, unknown> = {
      mcId: headerRef.id,
      poId: line.poId,
      poNumber: line.poNumber,
      poLineId: line.poLineId,
      itemDescription: line.itemDescription,
      unit: line.unit,
      currentMcQty: line.currentMcQty,
      status: "Pending",
      createdAt: serverTimestamp(),
    };
    // Never write undefined — a null reads back as a value and defeats the tolerant readers.
    if (line.boqItemId) payload.boqItemId = line.boqItemId;
    if (line.remarks?.trim()) payload.remarks = line.remarks.trim();
    return payload;
  };

  await runTransaction(db, async (transaction) => {
    // Its lines are there already: a first try was saved, and only the answer to it was lost.
    if (itemRefs.length && (await transaction.get(itemRefs[0])).exists()) return;
    const live = draft ? await readDraft(transaction, globalProjectId, draft) : null;
    // One that came back for correction already has its request.
    const request =
      submit && live?.decidedThrough === "stages"
        ? openRequestIn<McClearanceApproval>(await transaction.get(requestRef))
        : null;
    const balances = (await Promise.all(balanceRefs.map((ref) => transaction.get(ref)))).map((snapshot) =>
      snapshot.exists() ? (snapshot.data() as McPoLineBalance) : null,
    );

    // Check every line before writing anything, so the refusal names the real problem rather
    // than whichever line happened to be reached first.
    balances.forEach((balance, index) => {
      const line = lines[index];
      const effectiveQty = effectiveQtyByLineKey.get(poLineKey(line.poId, line.poLineId)) ?? 0;
      const check = checkBalanceForReservation(line.currentMcQty, effectiveQty, balance);
      if (!check.ok) {
        throw new Error(
          `${MC_BALANCE_CONFLICT}: ${line.poNumber} · ${line.itemDescription} — ${check.message}`,
        );
      }
    });

    // The number carries the date, so it follows the date until somebody else has seen it.
    mcNumber = live?.mcNumber && live.submittedAt ? live.mcNumber : generateMcNumber(mcDate, headerRef.id);
    transaction.set(
      headerRef,
      {
        mcNumber,
        globalProjectId,
        vendorId,
        vendorName,
        mcDate,
        status: submit ? "Submitted" : "Draft",
        ...(live
          ? {}
          : { revision: 0, createdAt: serverTimestamp(), createdBy: actor.id, createdByName: actor.name }),
        updatedAt: serverTimestamp(),
        updatedBy: actor.id,
        updatedByName: actor.name,
        ...(note ? { remarks: note } : live?.remarks ? { remarks: "" } : {}),
        ...(submit
          ? { submittedAt: serverTimestamp(), submittedBy: actor.id, submittedByName: actor.name }
          : {}),
        ...(approval && submit ? { decidedThrough: "stages" } : {}),
      },
      { merge: true },
    );
    replaced.forEach((ref) => transaction.delete(ref));
    lines.forEach((line, index) => transaction.set(itemRefs[index], itemPayload(line)));
    if (!submit) return;

    lines.forEach((line, index) => {
      const existing = balances[index];
      transaction.set(
        balanceRefs[index],
        {
          poId: line.poId,
          poLineId: line.poLineId,
          poNumber: line.poNumber,
          effectiveQty: effectiveQtyByLineKey.get(poLineKey(line.poId, line.poLineId)) ?? 0,
          approvedQty: existing ? toNumber(existing.approvedQty) : 0,
          reservedQty: (existing ? toNumber(existing.reservedQty) : 0) + line.currentMcQty,
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );
    });

    const submitted = trailEntry("Submitted", actor, "Draft", note);
    if (approval) {
      const poIds = [...new Set(lines.map((line) => line.poId))];
      transaction.set(
        requestRef,
        {
          mcId: headerRef.id,
          mcNumber,
          lineCount: lines.length,
          totalAmount: approval.totalAmount,
          boqItemId: "",
          boqSlNo: "",
          description: itemLabelOf(lines),
          poId: poIds.length === 1 ? poIds[0] : "",
          poNumber: [...new Set(lines.map((line) => line.poNumber))].join(", "),
          vendorName,
          clearedDate: mcDate,
          remarks: note,
          requestedBy: actor.id,
          requestedByName: actor.name,
          ...(request ? {} : { createdAt: serverTimestamp() }),
          projectId: globalProjectId,
          mappingId: approval.mappingId,
          ...atStageFields("Pending", approval.turn, submitted),
        },
        { merge: true },
      );
    } else if (request) {
      // It came back from stages that have all been taken away since: the register decides it now.
      transaction.update(requestRef, settledFields("Withdrawn", submitted));
    }
  });

  return { mcId: headerRef.id, mcNumber };
}

/** An action at an approval stage that decides the clearance, or sends it back. */
export interface McStageDecision {
  /** The request as the person acting had it on screen. */
  seen: RequestVersion;
  /** The action, as it goes on the request's trail. */
  entry: ActionLog;
  /** What it makes of the request, that line of the trail included. */
  update: Record<string, unknown>;
}

/**
 * Records a decision on a whole MC, moving its reserved quantity to approved or releasing it.
 *
 * Approval converts the reservation rather than adding to it, so approving does not consume
 * balance a second time. Rejection and cancellation release it. "Draft" is a clearance sent back by
 * an approval stage: it releases its quantity too, and waits for its submitter to correct it.
 *
 * Only the lines still open are decided. One that was cleared before stays cleared and counted, and
 * the clearance then reads "Approved" even when the rest of it is rejected or cancelled.
 *
 * A clearance in the approval stages is decided there, through this same function: `stage` is the
 * action that settles it. Without it such a clearance can only be withdrawn, unless every stage has
 * been taken away since, when nobody else is left to decide it.
 */
export async function decideMcDocument({
  globalProjectId,
  mcId,
  decision,
  remarks,
  actor,
  stage,
}: {
  globalProjectId: string;
  mcId: string;
  decision: "Approved" | "Rejected" | "Cancelled" | "Draft";
  remarks?: string;
  actor: McActor;
  stage?: McStageDecision;
}): Promise<void> {
  const headerRef = mcHeaderRef(globalProjectId, mcId);
  const requestRef = mcRequestRef(globalProjectId, mcId);
  const itemRef = (itemId: string) => doc(db, "projects", globalProjectId, MC_ITEM_COLLECTION, itemId);
  const itemSnapshot = await getDocs(projectPath(globalProjectId, MC_ITEM_COLLECTION));
  const ownIds = itemSnapshot.docs
    .filter((entry) => (entry.data() as McItem).mcId === mcId && entry.data().status !== "Cancelled")
    .map((entry) => entry.id);
  /** Order lines whose balance document is gone. */
  let lostBalances = new Set<string>();

  await runTransaction(db, async (transaction) => {
    lostBalances = new Set();
    const headerDoc = await transaction.get(headerRef);
    if (!headerDoc.exists()) throw new Error("This manufacturing clearance no longer exists.");
    const header = headerDoc.data() as McHeader;

    const isStaged = header.decidedThrough === "stages";
    const requestDoc = isStaged || stage ? await transaction.get(requestRef) : null;
    const request = requestDoc ? openRequestIn<McClearanceApproval>(requestDoc) : null;
    if (stage) {
      const now = requestDoc?.data() as McClearanceApproval | undefined;
      if (isOnRecord(now, stage.entry)) return;
      const refusal = actRefusal(now, stage.seen, actor.id);
      if (refusal) throw new Error(refusal);
    }

    // One that came back for correction is a draft again. It holds nothing any more, but it was
    // asked for, so it is withdrawn and stays on the register.
    const isWithdrawnDraft = header.status === "Draft" && decision === "Cancelled" && isStaged;
    // A decision may only be taken once — otherwise a double-click approves the same reserved
    // quantity twice and the guard document drifts from the ledger.
    if (header.status !== "Submitted" && header.status !== "Partially Approved" && !isWithdrawnDraft) {
      throw new Error(
        `This clearance is already ${header.status.toLowerCase()}. Refresh before deciding again.`,
      );
    }
    if (request && !stage && decision !== "Cancelled") {
      const workflow = await transaction.get(decisionWorkflowRef(MC_CLEARANCE_WORKFLOW_DOC_ID));
      if (decisionWorkflowFrom(workflow.data(), DEFAULT_MC_CLEARANCE_STEPS).steps.length) {
        throw new Error(
          `This clearance is in approval, at ${request.currentStepName || "one of its stages"}. It is decided there, not on the register.`,
        );
      }
    }
    // Found before the transaction began, read again in it. A draft that is finished gets new ones.
    const lines = await Promise.all(ownIds.map((id) => transaction.get(itemRef(id))));
    if (lines.some((line) => !line.exists())) {
      throw new Error("The lines of this clearance have changed meanwhile. Reload the page, then look again.");
    }
    const own = lines.map((line) => ({ id: line.id, ...line.data() }) as McItem);
    const open = own.filter(isOpenMcItem);
    const keepsCleared = own.some((item) => item.status === "Approved");
    const status: McHeaderStatus = keepsCleared && decision !== "Draft" ? "Approved" : decision;

    const held = isWithdrawnDraft ? [] : open;
    const balanceRefs = held.map((item) => mcBalanceRef(globalProjectId, item));
    const balanceSnapshots = await Promise.all(balanceRefs.map((ref) => transaction.get(ref)));

    // The lines take the decision whether or not their balance is there: one left waiting under a
    // decided clearance would hold its quantity for good. Those of a draft wait as before.
    if (decision !== "Draft") {
      for (const item of open) transaction.set(itemRef(item.id), { status: decision }, { merge: true });
    }

    held.forEach((item, index) => {
      const snapshot = balanceSnapshots[index];
      if (!snapshot.exists()) {
        lostBalances.add(poLineKey(item.poId, item.poLineId));
        return;
      }
      const balance = snapshot.data() as McPoLineBalance;
      const qty = toNumber(item.currentMcQty);
      // Floored at zero: a guard that has drifted must not be driven negative by a decision.
      const reservedQty = Math.max(0, toNumber(balance.reservedQty) - qty);
      const approvedQty =
        decision === "Approved" ? toNumber(balance.approvedQty) + qty : toNumber(balance.approvedQty);
      transaction.set(
        balanceRefs[index],
        { reservedQty, approvedQty, updatedAt: serverTimestamp() },
        { merge: true },
      );
    });

    const headerUpdate: Record<string, unknown> = {
      status,
      updatedAt: serverTimestamp(),
      updatedBy: actor.id,
      updatedByName: actor.name,
    };
    if (decision !== "Draft") {
      headerUpdate.decidedAt = serverTimestamp();
      headerUpdate.decidedBy = actor.id;
      headerUpdate.decidedByName = actor.name;
      if (remarks?.trim()) headerUpdate.decisionRemarks = remarks.trim();
    }
    transaction.set(headerRef, headerUpdate, { merge: true });

    if (stage) {
      transaction.update(requestRef, stage.update);
    } else if (request && decision !== "Draft") {
      const action = { Approved: "Approve", Rejected: "Reject", Cancelled: "Cancelled" }[decision];
      transaction.update(
        requestRef,
        settledFields(
          decision === "Cancelled" ? "Withdrawn" : decision,
          trailEntry(action, actor, decision === "Cancelled" ? "Draft" : "the MC register", remarks),
        ),
      );
    }
  });

  // Outside the transaction because it has to read the whole ledger, which a client transaction
  // cannot query. It is an idempotent projection, so a failure here leaves the decision intact
  // and is repaired by re-running it — which is what the register's Rebuild balances does.
  const workspace = await loadMcWorkspace(globalProjectId);
  if (lostBalances.size) await writeMcBalances(globalProjectId, workspace, lostBalances);
  await syncMcGateRecords(globalProjectId, workspace);
}

/** Deletes a draft MC and its lines. Drafts hold no quantity, so no guard document changes. */
export async function deleteMcDraft(globalProjectId: string, mcId: string): Promise<void> {
  const headerRef = mcHeaderRef(globalProjectId, mcId);
  const itemSnapshot = await getDocs(query(projectPath(globalProjectId, MC_ITEM_COLLECTION), where("mcId", "==", mcId)));
  await runTransaction(db, async (transaction) => {
    const header = (await transaction.get(headerRef)).data() as McHeader | undefined;
    if (!header) return;
    if (header.status !== "Draft") {
      throw new Error("Only a draft clearance can be deleted. Cancel it instead.");
    }
    if (header.decidedThrough === "stages") {
      throw new Error("This clearance came back from its approval, so it stays on the register. Withdraw it instead.");
    }
    itemSnapshot.docs.forEach((entry) => transaction.delete(entry.ref));
    transaction.delete(headerRef);
  });
}

/**
 * Recomputes every guard document from the MC items.
 *
 * The guard is derived data, so it can always be rebuilt. Exposed because an interrupted
 * transaction or a hand-edited record would otherwise leave a line permanently under-available
 * with no way back.
 */
export const rebuildMcPoLineBalances = async (globalProjectId: string): Promise<number> =>
  writeMcBalances(globalProjectId, await loadMcWorkspace(globalProjectId));

/** Writes the guard of every order line as the register has it, or of the lines in `only`. */
async function writeMcBalances(
  globalProjectId: string,
  { poLines, ledgers }: McWorkspace,
  only?: ReadonlySet<string>,
): Promise<number> {
  const batch = writeBatch(db);
  let written = 0;

  for (const line of poLines) {
    const key = poLineKey(line.poId, line.poLineId);
    const ledger = ledgers.get(key);
    if (!ledger || (only && !only.has(key))) continue;
    batch.set(
      doc(
        db,
        "projects",
        globalProjectId,
        MC_PO_LINE_BALANCE_COLLECTION,
        mcPoLineBalanceId(line.poId, line.poLineId),
      ),
      { ...rebuildPoLineBalance(ledger), updatedAt: serverTimestamp() },
      { merge: true },
    );
    written += 1;
  }

  await batch.commit();
  return written;
}

/** `effectiveQty` per line key, as `createMcDocument` needs it. */
export const effectiveQtyByLineKey = (poLines: readonly McPoLine[]): Map<string, number> =>
  new Map(poLines.map((line) => [poLineKey(line.poId, line.poLineId), effectivePoQty(line)]));
