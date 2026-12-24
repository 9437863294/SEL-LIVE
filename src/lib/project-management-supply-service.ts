"use client";

/**
 * Reading and writing the downstream supply documents: MDCC, DI, GRN and MVAC.
 *
 * The quantity rules live in `project-management-supply-ledger.ts`, which is pure and tested.
 * This module is the Firestore half, and it does one thing the other services do not: it walks
 * the *whole chain* in a single pass.
 *
 * `loadSupplyChain` builds MC and Inspection first, then MDCC on top of Inspection, DI on top of
 * MDCC, GRN on top of DI and MVAC on top of GRN — each stage's ceiling being the previous stage's
 * accepted quantity. Loading a stage in isolation is not possible without that walk, and doing it
 * per stage would read the same purchase orders four times.
 *
 * Concurrency is guarded as elsewhere: one transacted document per PO line per stage, because the
 * client SDK cannot query inside a transaction. The ceiling is read inside the transaction too,
 * from the upstream stage's guard, so an upstream amendment cannot be outrun by a stale form.
 */

import {
  collection,
  deleteField,
  doc,
  getDocs,
  query,
  serverTimestamp,
  where,
  type DocumentReference,
  type QuerySnapshot,
  type Transaction,
} from "firebase/firestore";
import { db } from "@/lib/firebase";
import { runTransaction, writeBatch } from "@/lib/firestore-safe-writes";
import { toNumber } from "@/lib/purchase-orders";
import {
  DI_COLLECTION,
  GRN_COLLECTION,
  MDCC_COLLECTION,
  MVAC_COLLECTION,
  isInspectionRequired,
  type PunchItem,
} from "@/lib/supply-gates";
import { MC_PO_LINE_BALANCE_COLLECTION, mcPoLineBalanceId } from "@/lib/project-management-mc-quantity";
import { loadInspectionWorkspace } from "@/lib/project-management-inspection-service";
import {
  INSPECTION_CALL_COLLECTION,
  INSPECTION_CALL_ITEM_COLLECTION,
  INSPECTION_PO_LINE_BALANCE_COLLECTION,
  inspectionPoLineKey,
  type InspectionCall,
  type InspectionCallItem,
} from "@/lib/project-management-inspection-quantity";
import {
  previousOutcomeOf,
  sameBalance,
  stageDrawingOn,
  supplyBalanceMismatches,
  takeBackProblem,
  type SupplyBalanceMismatch,
  type TakeBackFacts,
} from "@/lib/project-management-supply-corrections";
import {
  supplyGateRecordChanges,
  type SupplyGateRecordChange,
} from "@/lib/project-management-supply-gate-records";
import {
  SUPPLY_LEDGER_STAGES,
  buildSupplyLedgers,
  canEditSupplyDraft,
  checkSupplyBalance,
  deriveSupplyDocStatus,
  generateSupplyDocNumber,
  isDecidedSupplyItem,
  resolveUpstreamQty,
  settleSupplyDocs,
  supplyItemStatusFor,
  supplyPoLineKey,
  supplyStage,
  supplyUpstreamSource,
  type SupplyDoc,
  type SupplyDocItem,
  type SupplyLedger,
  type SupplyLedgerStage,
  type SupplyPoLine,
  type SupplyPoLineBalance,
  type SupplyStageDefinition,
  type UpstreamSource,
} from "@/lib/project-management-supply-ledger";
import { openInspectionPoints, type OpenPointsByLine } from "@/lib/project-management-supply-points";

export const SUPPLY_BALANCE_CONFLICT = "SUPPLY_BALANCE_CONFLICT";

export interface SupplyActor {
  id: string;
  name: string;
}

export interface SupplyStageState {
  poLines: SupplyPoLine[];
  docs: SupplyDoc[];
  items: SupplyDocItem[];
  ledgers: Map<string, SupplyLedger>;
}

export interface SupplyChain {
  /** Per stage, in chain order. */
  stages: Record<SupplyLedgerStage, SupplyStageState>;
  vendorByPoId: Map<string, { vendorId: string; vendorName: string }>;
  boqSlNoByBoqItemId: Map<string, string>;
  /** PO lines whose BOQ item is explicitly flagged as not requiring inspection. */
  directPathLineKeys: Set<string>;
  /** Critical and major points still open on a line's inspection calls; a line with none is absent. */
  openPointsByLineKey: OpenPointsByLine;
}

const projectPath = (globalProjectId: string, name: string) =>
  collection(db, "projects", globalProjectId, name);

const projectDoc = (globalProjectId: string, name: string, id: string) =>
  doc(db, "projects", globalProjectId, name, id);

const NO_SERVER = "The server could not be reached. Check the internet, then try again.";

/**
 * Refuses an answer that did not come from the server.
 *
 * Offline, the SDK answers a query from its own cache: an empty list, not an error. Taken as it is,
 * that shows a register as if nothing had been raised, rebuilds balances to zero, or completes a
 * document without an outcome on any of its lines.
 */
const requireServerAnswer = (...snapshots: readonly QuerySnapshot[]): void => {
  if (snapshots.some((snapshot) => snapshot.metadata.fromCache)) throw new Error(NO_SERVER);
};

/**
 * Offline, a plain write neither fails nor finishes: it waits for the connection, and the screen
 * waits with it. (A transaction, or a read that has to come from the server, does fail.)
 */
export const requireConnection = (): void => {
  if (typeof navigator !== "undefined" && navigator.onLine === false) throw new Error(NO_SERVER);
};

/** The old per-BOQ-item gate collection for each stage. */
const GATE_COLLECTION: Record<SupplyLedgerStage, string> = {
  mdcc: MDCC_COLLECTION,
  di: DI_COLLECTION,
  grn: GRN_COLLECTION,
  mvac: MVAC_COLLECTION,
};

/**
 * Loads every stage of the chain, each with its ceiling resolved from the stage above.
 *
 * `excludeDocId` applies only to `excludeStage`, so a form editing one MDCC still sees every
 * other stage whole.
 */
export async function loadSupplyChain(
  globalProjectId: string,
  options: { excludeStage?: SupplyLedgerStage; excludeDocId?: string } = {},
): Promise<SupplyChain> {
  const [inspection, ...stageSnapshots] = await Promise.all([
    loadInspectionWorkspace(globalProjectId),
    ...SUPPLY_LEDGER_STAGES.flatMap((stage) => [
      getDocs(projectPath(globalProjectId, supplyStage(stage).headerCollection)),
      getDocs(projectPath(globalProjectId, supplyStage(stage).itemCollection)),
    ]),
    getDocs(projectPath(globalProjectId, "boqItems")),
  ]);
  requireServerAnswer(...stageSnapshots);

  const boqSnapshot = stageSnapshots[stageSnapshots.length - 1];
  /** BOQ items explicitly flagged as not requiring inspection take the direct dispatch path. */
  const directBoqItemIds = new Set(
    boqSnapshot.docs
      .filter(
        (entry) =>
          !isInspectionRequired((entry.data() as Record<string, unknown>)["Inspection Required"]),
      )
      .map((entry) => entry.id),
  );

  const directPathLineKeys = new Set<string>();
  for (const line of inspection.poLines) {
    if (line.boqItemId && directBoqItemIds.has(line.boqItemId)) {
      directPathLineKeys.add(supplyPoLineKey(line.poId, line.poLineId));
    }
  }

  /** Accepted quantity so far per line key, growing as the walk moves downstream. */
  const acceptedByStage = new Map<string, Partial<Record<UpstreamSource, number>>>();
  for (const line of inspection.poLines) {
    const key = supplyPoLineKey(line.poId, line.poLineId);
    const inspectionLedger = inspection.ledgers.get(inspectionPoLineKey(line.poId, line.poLineId));
    acceptedByStage.set(key, {
      // MC's approved quantity is the direct path's ceiling, and Inspection's own ceiling.
      mc: inspectionLedger?.clearedQty ?? 0,
      inspection: inspectionLedger?.acceptedQty ?? 0,
    });
  }

  const stages = {} as Record<SupplyLedgerStage, SupplyStageState>;

  SUPPLY_LEDGER_STAGES.forEach((stage, index) => {
    const docSnapshot = stageSnapshots[index * 2];
    const itemSnapshot = stageSnapshots[index * 2 + 1];
    const items = itemSnapshot.docs.map(
      (entry) => ({ id: entry.id, stage, ...entry.data() }) as SupplyDocItem,
    );
    const docs = settleSupplyDocs(
      docSnapshot.docs.map((entry) => ({ id: entry.id, stage, ...entry.data() }) as SupplyDoc),
      items,
    );

    const poLines: SupplyPoLine[] = inspection.poLines.map((line) => {
      const key = supplyPoLineKey(line.poId, line.poLineId);
      const directPath = directPathLineKeys.has(key);
      return {
        poId: line.poId,
        poNumber: line.poNumber,
        poLineId: line.poLineId,
        boqItemId: line.boqItemId,
        itemDescription: line.itemDescription,
        unit: line.unit,
        orderedQty: line.orderedQty,
        upstreamQty: resolveUpstreamQty(stage, acceptedByStage.get(key) ?? {}, { directPath }),
        directPath,
      };
    });

    const ledgers = buildSupplyLedgers(
      stage,
      poLines,
      items,
      docs,
      options.excludeStage === stage ? { excludeDocId: options.excludeDocId } : {},
    );

    // Feed this stage's accepted quantity forward, so the next stage's ceiling is this one's
    // output rather than the purchase order's.
    for (const [key, ledger] of ledgers) {
      acceptedByStage.set(key, { ...(acceptedByStage.get(key) ?? {}), [stage]: ledger.acceptedQty });
    }

    stages[stage] = { poLines, docs, items, ledgers };
  });

  return {
    stages,
    vendorByPoId: inspection.vendorByPoId,
    boqSlNoByBoqItemId: inspection.boqSlNoByBoqItemId,
    directPathLineKeys,
    openPointsByLineKey: openInspectionPoints(inspection.calls, inspection.items),
  };
}

/** The open inspection points as the server has them now. Throws when it cannot be reached. */
export async function loadOpenInspectionPoints(globalProjectId: string): Promise<OpenPointsByLine> {
  const [calls, items] = await Promise.all([
    getDocs(projectPath(globalProjectId, INSPECTION_CALL_COLLECTION)),
    getDocs(projectPath(globalProjectId, INSPECTION_CALL_ITEM_COLLECTION)),
  ]);
  requireServerAnswer(calls, items);
  return openInspectionPoints(
    calls.docs.map((entry) => ({ id: entry.id, ...entry.data() }) as InspectionCall),
    items.docs.map((entry) => ({ id: entry.id, ...entry.data() }) as InspectionCallItem),
  );
}

/* ── What a save reads again in its own transaction ─────────────────────────────────────────── */

/** The stored balance of the stage above, and the field in it that says what was passed on. */
function balanceAbove(source: UpstreamSource): { collection: string; field: string } {
  // MC's balance calls its output `approvedQty`; every other stage calls it `acceptedQty`.
  if (source === "mc") return { collection: MC_PO_LINE_BALANCE_COLLECTION, field: "approvedQty" };
  if (source === "inspection") {
    return { collection: INSPECTION_PO_LINE_BALANCE_COLLECTION, field: "acceptedQty" };
  }
  return { collection: supplyStage(source).balanceCollection, field: "acceptedQty" };
}

async function readHeader(
  transaction: Transaction,
  globalProjectId: string,
  stage: SupplyLedgerStage,
  docId: string,
): Promise<{ ref: DocumentReference; header: SupplyDoc }> {
  const { headerCollection, docNoun } = supplyStage(stage);
  const ref = projectDoc(globalProjectId, headerCollection, docId);
  const entry = await transaction.get(ref);
  if (!entry.exists()) throw new Error(`This ${docNoun} no longer exists.`);
  return { ref, header: { id: docId, stage, ...entry.data() } as SupplyDoc };
}

/**
 * The lines a document has now, for the transaction that has just read its header.
 *
 * A transaction reads documents by id only, so a query finds the ids. Whatever adds or removes a line
 * writes the header with it, so a change in between makes the transaction start over.
 */
async function readOwnItems(
  transaction: Transaction,
  globalProjectId: string,
  stage: SupplyLedgerStage,
  docId: string,
): Promise<SupplyDocItem[]> {
  const found = await getDocs(
    query(projectPath(globalProjectId, supplyStage(stage).itemCollection), where("docId", "==", docId)),
  );
  requireServerAnswer(found);
  const entries = await Promise.all(found.docs.map((entry) => transaction.get(entry.ref)));
  return entries.flatMap((entry) =>
    entry.exists() ? [{ id: entry.id, stage, ...entry.data() } as SupplyDocItem] : [],
  );
}

/** A purchase order line as a document's transaction finds it. */
interface LineGuard {
  ref: DocumentReference;
  /** Its stored balance at this stage; null when nothing was ever raised on it. */
  balance: SupplyPoLineBalance | null;
  /** The most the line may take in all: the lower of what the screen showed and what is stored. */
  ceilingQty: number;
  /** The line skips inspection, by the BOQ item as it is now; not asked where it makes no difference. */
  directPath?: boolean;
}

/**
 * The balances a document's lines work against.
 *
 * Whether a line skips inspection decides which stage above its ceiling comes from: the manufacturing
 * clearance or the MDCC. So the BOQ item is asked again here, and not the form.
 */
async function readLineGuards(
  transaction: Transaction,
  globalProjectId: string,
  stage: SupplyLedgerStage,
  lines: readonly { poId: string; poLineId: string; boqItemId?: string }[],
  upstreamQtyByLineKey: ReadonlyMap<string, number>,
): Promise<LineGuard[]> {
  const { balanceCollection } = supplyStage(stage);
  const read = (name: string, id: string) => transaction.get(projectDoc(globalProjectId, name, id));

  // A receipt and an acceptance follow what was sent, whichever way it was cleared.
  const asksBoq = stage === "mdcc" || stage === "di";
  const boqItemIds = asksBoq ? [...new Set(lines.flatMap((line) => line.boqItemId || []))] : [];
  const boqItems = await Promise.all(boqItemIds.map((id) => read("boqItems", id)));
  const direct = new Set(
    boqItems
      .filter((entry) => entry.exists() && !isInspectionRequired(entry.data()["Inspection Required"]))
      .map((entry) => entry.id),
  );

  return Promise.all(
    lines.map(async (line): Promise<LineGuard> => {
      const directPath = asksBoq ? Boolean(line.boqItemId && direct.has(line.boqItemId)) : undefined;
      const above = balanceAbove(supplyUpstreamSource(stage, { directPath }));
      const id = mcPoLineBalanceId(line.poId, line.poLineId);
      const [own, passedOn] = await Promise.all([read(balanceCollection, id), read(above.collection, id)]);
      const atLoad = upstreamQtyByLineKey.get(supplyPoLineKey(line.poId, line.poLineId)) ?? 0;
      return {
        ref: own.ref,
        balance: own.exists() ? (own.data() as SupplyPoLineBalance) : null,
        ceilingQty: passedOn.exists() ? Math.min(atLoad, toNumber(passedOn.data()[above.field])) : atLoad,
        directPath,
      };
    }),
  );
}

/**
 * The balances once a document holds its quantities. Every line is checked before anything is
 * written, and one that does not fit refuses the whole document.
 */
function reservedBalances(
  stage: SupplyLedgerStage,
  lines: readonly SupplyDraftLine[],
  guards: readonly LineGuard[],
): Array<{ ref: DocumentReference; balance: SupplyPoLineBalance }> {
  const byKey = new Map<string, { ref: DocumentReference; balance: SupplyPoLineBalance }>();
  lines.forEach((line, index) => {
    const { ref, balance: stored, ceilingQty, directPath } = guards[index];
    const refuse = (reason: string): never => {
      throw new Error(
        `${SUPPLY_BALANCE_CONFLICT}: ${line.poNumber} · ${line.itemDescription} — ${reason}`,
      );
    };
    if (directPath !== undefined && line.directPath !== undefined && line.directPath !== directPath) {
      refuse("Whether this item needs inspection was changed on the BOQ in the meantime. Check its quantity again.");
    }
    const key = supplyPoLineKey(line.poId, line.poLineId);
    // One order line given twice on a document counts twice.
    const balance = byKey.get(key)?.balance ?? stored;
    const check = checkSupplyBalance(stage, line.presentedQty, ceilingQty, balance, { directPath });
    if (!check.ok) refuse(check.message ?? "");
    byKey.set(key, {
      ref,
      balance: {
        poId: line.poId,
        poLineId: line.poLineId,
        poNumber: line.poNumber,
        upstreamQty: ceilingQty,
        acceptedQty: toNumber(balance?.acceptedQty),
        inFlightQty: toNumber(balance?.inFlightQty) + line.presentedQty,
        updatedAt: serverTimestamp(),
      },
    });
  });
  return [...byKey.values()];
}

/** The stored balances of a document's lines, moved line by line and written once. */
async function openBalances(
  transaction: Transaction,
  globalProjectId: string,
  stage: SupplyLedgerStage,
  items: readonly SupplyDocItem[],
) {
  const idOf = (item: SupplyDocItem) => mcPoLineBalanceId(item.poId, item.poLineId);
  const entries = await Promise.all(
    [...new Set(items.map(idOf))].map((id) =>
      transaction.get(projectDoc(globalProjectId, supplyStage(stage).balanceCollection, id)),
    ),
  );
  // A line with no stored balance gets none here: only the whole ledger can say what it should be,
  // which is what "Check balances" does.
  const byId = new Map(
    entries.flatMap((entry) => {
      const stored = entry.data();
      return stored
        ? [
            [
              entry.id,
              {
                ref: entry.ref,
                acceptedQty: toNumber(stored.acceptedQty),
                inFlightQty: toNumber(stored.inFlightQty),
              },
            ] as [string, { ref: typeof entry.ref; acceptedQty: number; inFlightQty: number }],
          ]
        : [];
    }),
  );
  return {
    move(item: SupplyDocItem, { accepted = 0, inFlight = 0 }: { accepted?: number; inFlight?: number }) {
      const balance = byId.get(idOf(item));
      if (!balance) return;
      // Floored at zero: a balance that has drifted must not be driven negative.
      balance.acceptedQty = Math.max(0, balance.acceptedQty + accepted);
      balance.inFlightQty = Math.max(0, balance.inFlightQty + inFlight);
    },
    write() {
      for (const { ref, acceptedQty, inFlightQty } of byId.values()) {
        transaction.set(ref, { acceptedQty, inFlightQty, updatedAt: serverTimestamp() }, { merge: true });
      }
    },
  };
}

const changedBy = (actor: SupplyActor) => ({
  updatedAt: serverTimestamp(),
  updatedBy: actor.id,
  updatedByName: actor.name,
});

export interface SupplyDraftLine {
  /**
   * The item document this line already is, when a draft is being edited.
   *
   * Absent on a new line. Carrying it means an edit updates the line in place rather than
   * deleting and recreating it, so anything that referenced the item id still finds it.
   */
  itemId?: string;
  poId: string;
  poNumber: string;
  poLineId: string;
  boqItemId?: string;
  itemDescription: string;
  unit: string;
  presentedQty: number;
  remarks?: string;
  /**
   * What the form took the line for: one that skips inspection, or one that does not. The save
   * refuses the line when the BOQ says otherwise by then. Not stored.
   */
  directPath?: boolean;
}

/**
 * Raises a document, reserving its presented quantity atomically when it is submitted.
 *
 * The ceiling is re-read inside the transaction from the upstream stage's own guard document,
 * not taken from the form — an upstream amendment between opening the form and submitting it
 * would otherwise let a stale, too-high ceiling through. Both guards are keyed
 * `${poId}__${poLineId}`, which is what makes this a document read rather than a query.
 */
export async function createSupplyDoc({
  globalProjectId,
  stage,
  vendorId,
  vendorName,
  docDate,
  counterparty,
  meta,
  remarks,
  lines,
  upstreamQtyByLineKey,
  submit,
  actor,
  docFields,
}: {
  globalProjectId: string;
  stage: SupplyLedgerStage;
  vendorId?: string;
  vendorName?: string;
  docDate: string;
  counterparty?: string;
  meta?: Record<string, unknown>;
  remarks?: string;
  lines: readonly SupplyDraftLine[];
  upstreamQtyByLineKey: ReadonlyMap<string, number>;
  submit: boolean;
  actor: SupplyActor;
  /**
   * Extra fields written on the header.
   *
   * MVAC travels a configured workflow, so a certificate is raised already sitting at its first
   * step, with that step's assignees and deadline on it. The other three stages pass nothing and
   * are unchanged. Undefined values are dropped, as everywhere else here — a null reads back as a
   * value and defeats the tolerant readers.
   */
  docFields?: Record<string, unknown>;
}): Promise<{ docId: string; docNumber: string }> {
  requireConnection();
  const definition = supplyStage(stage);
  const docRef = doc(projectPath(globalProjectId, definition.headerCollection));
  const docNumber = generateSupplyDocNumber(stage, docDate, docRef.id);

  const docPayload: Record<string, unknown> = {
    stage,
    docNumber,
    globalProjectId,
    docDate,
    status: submit ? "Open" : "Draft",
    revision: 0,
    createdAt: serverTimestamp(),
    createdBy: actor.id,
    createdByName: actor.name,
    updatedAt: serverTimestamp(),
    updatedBy: actor.id,
    updatedByName: actor.name,
  };
  // Never write undefined — a null reads back as a value and defeats the tolerant readers.
  if (vendorId) docPayload.vendorId = vendorId;
  if (vendorName) docPayload.vendorName = vendorName;
  if (counterparty?.trim()) docPayload.counterparty = counterparty.trim();
  if (meta && Object.keys(meta).length) docPayload.meta = meta;
  if (remarks?.trim()) docPayload.remarks = remarks.trim();
  for (const [key, value] of Object.entries(docFields ?? {})) {
    if (value !== undefined) docPayload[key] = value;
  }

  const itemRefs = lines.map(() => doc(projectPath(globalProjectId, definition.itemCollection)));
  const itemPayload = (line: SupplyDraftLine): Record<string, unknown> => {
    const payload: Record<string, unknown> = {
      docId: docRef.id,
      stage,
      poId: line.poId,
      poNumber: line.poNumber,
      poLineId: line.poLineId,
      itemDescription: line.itemDescription,
      unit: line.unit,
      presentedQty: line.presentedQty,
      status: "Pending",
      createdAt: serverTimestamp(),
    };
    if (line.boqItemId) payload.boqItemId = line.boqItemId;
    if (line.remarks?.trim()) payload.remarks = line.remarks.trim();
    return payload;
  };

  if (!submit) {
    const batch = writeBatch(db);
    batch.set(docRef, docPayload);
    lines.forEach((line, index) => batch.set(itemRefs[index], itemPayload(line)));
    await batch.commit();
    return { docId: docRef.id, docNumber };
  }

  await runTransaction(db, async (transaction) => {
    const guards = await readLineGuards(transaction, globalProjectId, stage, lines, upstreamQtyByLineKey);
    const reserved = reservedBalances(stage, lines, guards);
    transaction.set(docRef, docPayload);
    lines.forEach((line, index) => transaction.set(itemRefs[index], itemPayload(line)));
    reserved.forEach(({ ref, balance }) => transaction.set(ref, balance, { merge: true }));
  });

  await syncGatesAfterSave(globalProjectId, stage);
  return { docId: docRef.id, docNumber };
}

/**
 * What a draft's item documents should become.
 *
 * A line that carries an `itemId` is updated where it is; a new line gets a new document; an
 * item whose line has been taken off the form is deleted. Returned as a plan rather than
 * written here, so the caller writes it in the transaction that has read the draft.
 */
function planDraftItems(
  globalProjectId: string,
  definition: SupplyStageDefinition,
  docId: string,
  lines: readonly SupplyDraftLine[],
  existing: readonly SupplyDocItem[],
) {
  const itemsCollection = definition.itemCollection;
  const existingIds = new Set(existing.map((item) => item.id));
  const keptIds = new Set<string>();

  const writes = lines.map((line) => {
    // A line somebody took off the draft in the meantime comes back as a new one.
    const itemId = line.itemId && existingIds.has(line.itemId) ? line.itemId : undefined;
    const ref = itemId
      ? projectDoc(globalProjectId, itemsCollection, itemId)
      : doc(projectPath(globalProjectId, itemsCollection));
    if (itemId) keptIds.add(itemId);

    const payload: Record<string, unknown> = {
      docId,
      stage: definition.stage,
      poId: line.poId,
      poNumber: line.poNumber,
      poLineId: line.poLineId,
      itemDescription: line.itemDescription,
      unit: line.unit,
      presentedQty: line.presentedQty,
      status: "Pending",
    };
    if (line.boqItemId) payload.boqItemId = line.boqItemId;
    if (line.remarks?.trim()) payload.remarks = line.remarks.trim();
    if (!itemId) payload.createdAt = serverTimestamp();
    return { ref, payload };
  });

  const deletes = [...existingIds]
    .filter((id) => !keptIds.has(id))
    .map((id) => projectDoc(globalProjectId, itemsCollection, id));

  return { writes, deletes };
}

/**
 * The header fields an edit may change, with the number kept honest.
 *
 * The document number embeds the date it was raised for (`GRN-20261120-AB12C`), so moving a
 * draft's date without renumbering it would leave a document whose number contradicts its own
 * date field. A draft has never been seen outside this screen — nothing downstream has been told
 * about it — so renumbering it is safe, and the id suffix keeps it unique and traceable.
 */
const draftHeaderFields = (
  stage: SupplyLedgerStage,
  docId: string,
  {
    docDate,
    counterparty,
    meta,
    remarks,
    actor,
  }: {
    docDate: string;
    counterparty?: string;
    meta?: Record<string, unknown>;
    remarks?: string;
    actor: SupplyActor;
  },
) => ({
  docNumber: generateSupplyDocNumber(stage, docDate, docId),
  docDate,
  // Written even when empty, so clearing a field on the form actually clears it on the record.
  counterparty: counterparty?.trim() ?? "",
  meta: meta && Object.keys(meta).length ? meta : {},
  remarks: remarks?.trim() ?? "",
  ...changedBy(actor),
});

/** What the form knows of a draft it changes. */
interface SupplyDraftChange {
  globalProjectId: string;
  stage: SupplyLedgerStage;
  docId: string;
  docDate: string;
  counterparty?: string;
  meta?: Record<string, unknown>;
  remarks?: string;
  lines: readonly SupplyDraftLine[];
  /** The lines the form was opened with. The save reads them again, so they may be left out. */
  existingItemIds?: readonly string[];
  actor: SupplyActor;
  /**
   * Extra header fields. MVAC uses it for the vendor, which follows the lines — a draft whose lines
   * now cross two vendors should say so while it is still a draft — and, when it is raised, for its
   * workflow step, the assignees and the deadline.
   */
  docFields?: Record<string, unknown>;
}

/** The lines of a document that is still a draft; refuses one raised or cancelled in the meantime. */
async function readDraft(
  transaction: Transaction,
  globalProjectId: string,
  stage: SupplyLedgerStage,
  docId: string,
  can: string,
): Promise<{ ref: DocumentReference; items: SupplyDocItem[] }> {
  const { ref, header } = await readHeader(transaction, globalProjectId, stage, docId);
  if (!canEditSupplyDraft(header.status)) {
    throw new Error(
      `${header.docNumber} is ${header.status.toLowerCase()} and can no longer be ${can}.`,
    );
  }
  return { ref, items: await readOwnItems(transaction, globalProjectId, stage, docId) };
}

/**
 * Saves changes to a draft, leaving it a draft.
 *
 * No balance is touched: a draft reserves nothing, which is the whole reason it can be edited at
 * all. Its status and its lines are read in the same transaction, so an edit cannot land on a
 * document somebody raised in another tab while this form was open.
 */
export async function updateSupplyDraft({
  globalProjectId,
  stage,
  docId,
  lines,
  docFields,
  ...change
}: SupplyDraftChange): Promise<{ docNumber: string }> {
  const header = draftHeaderFields(stage, docId, change);
  await runTransaction(db, async (transaction) => {
    const { ref, items } = await readDraft(transaction, globalProjectId, stage, docId, "edited");
    const { writes, deletes } = planDraftItems(globalProjectId, supplyStage(stage), docId, lines, items);
    transaction.set(ref, { ...header, ...(docFields ?? {}) }, { merge: true });
    writes.forEach((write) => transaction.set(write.ref, write.payload, { merge: true }));
    deletes.forEach((gone) => transaction.delete(gone));
  });
  return { docNumber: header.docNumber };
}

/**
 * Raises a draft: its final lines and its reservation, in one transaction.
 *
 * This is `createSupplyDoc`'s submit path over a document that already exists. The ceiling is
 * re-read inside the transaction from the upstream stage's own guard — an upstream amendment, or
 * another document raised while this draft sat around, would otherwise let a stale balance
 * through, and a draft can sit around for weeks.
 */
export async function submitSupplyDraft({
  globalProjectId,
  stage,
  docId,
  lines,
  upstreamQtyByLineKey,
  docFields,
  ...change
}: SupplyDraftChange & {
  upstreamQtyByLineKey: ReadonlyMap<string, number>;
}): Promise<{ docNumber: string }> {
  const header = draftHeaderFields(stage, docId, change);
  await runTransaction(db, async (transaction) => {
    const { ref, items } = await readDraft(transaction, globalProjectId, stage, docId, "raised from here");
    const guards = await readLineGuards(transaction, globalProjectId, stage, lines, upstreamQtyByLineKey);
    const reserved = reservedBalances(stage, lines, guards);
    const { writes, deletes } = planDraftItems(globalProjectId, supplyStage(stage), docId, lines, items);
    transaction.set(ref, { ...header, status: "Open", ...(docFields ?? {}) }, { merge: true });
    writes.forEach((write) => transaction.set(write.ref, write.payload, { merge: true }));
    deletes.forEach((gone) => transaction.delete(gone));
    reserved.forEach((line) => transaction.set(line.ref, line.balance, { merge: true }));
  });

  await syncGatesAfterSave(globalProjectId, stage);
  return { docNumber: header.docNumber };
}

export interface SupplyDecisionLine {
  itemId: string;
  acceptedQty: number;
  observations?: PunchItem[];
  serials?: string[];
  remarks?: string;
  /** GRN only: the discrepancy split, which `computeGrnStatus` turns into a status. */
  shortQty?: number;
  damagedQty?: number;
}

/**
 * Records the outcome for a whole document.
 *
 * The presented quantity stops being in flight and the accepted part becomes accepted; the
 * remainder returns to the ceiling, which is what lets rejected material be re-presented without
 * anyone adjusting a figure by hand. The item status is derived from the accepted quantity by
 * `supplyItemStatusFor`, never passed in, so "Accepted" with nothing accepted cannot be recorded.
 */
export async function recordSupplyDecision({
  globalProjectId,
  stage,
  docId,
  decidedDate,
  counterparty,
  decisions,
  actor,
}: {
  globalProjectId: string;
  stage: SupplyLedgerStage;
  docId: string;
  decidedDate: string;
  counterparty?: string;
  decisions: readonly SupplyDecisionLine[];
  actor: SupplyActor;
}): Promise<void> {
  const { docNoun, itemCollection } = supplyStage(stage);

  await runTransaction(db, async (transaction) => {
    const { ref, header } = await readHeader(transaction, globalProjectId, stage, docId);
    if (header.status !== "Open" && header.status !== "Partially Completed") {
      throw new Error(
        `This ${docNoun} is already ${header.status.toLowerCase()}. Refresh before recording again.`,
      );
    }

    const items = await readOwnItems(transaction, globalProjectId, stage, docId);
    const itemById = new Map(items.map((item) => [item.id, item]));
    const decided = decisions.map((decision) => {
      const item = itemById.get(decision.itemId);
      // Passed over, a line somebody else has dealt with would seem to hold the figures typed here.
      if (item?.status !== "Pending") {
        throw new Error(
          `Somebody else changed the lines of ${header.docNumber} while this was open. Close this and look at the document again.`,
        );
      }
      return { item, decision };
    });
    const balances = await openBalances(
      transaction,
      globalProjectId,
      stage,
      decided.map(({ item }) => item),
    );

    for (const { item, decision } of decided) {
      const presentedQty = toNumber(item.presentedQty);
      const acceptedQty = Math.min(toNumber(decision.acceptedQty), presentedQty);
      const status = supplyItemStatusFor(acceptedQty);

      const itemUpdate: Record<string, unknown> = { acceptedQty, status, ...changedBy(actor) };
      if (decision.observations?.length) itemUpdate.observations = decision.observations;
      if (decision.serials?.length) itemUpdate.serials = decision.serials;
      if (decision.remarks?.trim()) itemUpdate.remarks = decision.remarks.trim();
      if (decision.shortQty != null) itemUpdate.shortQty = toNumber(decision.shortQty);
      if (decision.damagedQty != null) itemUpdate.damagedQty = toNumber(decision.damagedQty);
      transaction.set(projectDoc(globalProjectId, itemCollection, item.id), itemUpdate, { merge: true });

      balances.move(item, { inFlight: -presentedQty, accepted: acceptedQty });
      itemById.set(item.id, { ...item, status });
    }
    balances.write();

    const headerUpdate: Record<string, unknown> = {
      status: deriveSupplyDocStatus([...itemById.values()], header.status),
      decidedDate,
      ...changedBy(actor),
    };
    if (counterparty?.trim()) headerUpdate.counterparty = counterparty.trim();
    transaction.set(ref, headerUpdate, { merge: true });
  });

  await syncGatesAfterSave(globalProjectId, stage);
}

/**
 * Cancels what is still open on a document and releases the quantity it held.
 *
 * Material that was already cleared, sent or received stays so: a line with an outcome keeps it, and
 * the document then reads "Completed", for every line left on it has one. Only a document nothing was
 * recorded on becomes "Cancelled". Returns which of the two it is now.
 */
export async function cancelSupplyDoc({
  globalProjectId,
  stage,
  docId,
  reason,
  actor,
}: {
  globalProjectId: string;
  stage: SupplyLedgerStage;
  docId: string;
  reason?: string;
  actor: SupplyActor;
}): Promise<"Cancelled" | "Completed"> {
  const { docNoun, itemCollection } = supplyStage(stage);

  const status = await runTransaction(db, async (transaction) => {
    const { ref, header } = await readHeader(transaction, globalProjectId, stage, docId);
    if (header.status === "Cancelled") throw new Error("This document is already cancelled.");
    if (header.status === "Completed") {
      throw new Error(
        `Every line of this ${docNoun} has an outcome by now, so nothing on it is left to cancel.`,
      );
    }

    const items = await readOwnItems(transaction, globalProjectId, stage, docId);
    const open = items.filter((item) => item.status === "Pending");
    const balances = await openBalances(transaction, globalProjectId, stage, open);
    for (const item of open) {
      transaction.set(
        projectDoc(globalProjectId, itemCollection, item.id),
        { status: "Cancelled", ...changedBy(actor) },
        { merge: true },
      );
      // A draft never held anything, so it has nothing to give back.
      if (header.status !== "Draft") balances.move(item, { inFlight: -toNumber(item.presentedQty) });
    }
    balances.write();

    const next = items.some(isDecidedSupplyItem) ? ("Completed" as const) : ("Cancelled" as const);
    transaction.set(
      ref,
      {
        status: next,
        cancelledAt: serverTimestamp(),
        cancelledBy: actor.id,
        cancelledByName: actor.name,
        ...(reason?.trim() ? { cancelRemarks: reason.trim() } : {}),
        ...changedBy(actor),
      },
      { merge: true },
    );
    return next;
  });

  await syncGatesAfterSave(globalProjectId, stage);
  return status;
}

/** What the screen knows of the lines of a document whose outcome is to be taken back. */
export const takeBackFacts =
  (chain: SupplyChain, stage: SupplyLedgerStage) =>
  (lineKey: string): TakeBackFacts => {
    const directPath = chain.directPathLineKeys.has(lineKey);
    const own = chain.stages[stage].ledgers.get(lineKey);
    const next = stageDrawingOn(stage, { directPath });
    const below = next ? chain.stages[next].ledgers.get(lineKey) : undefined;
    return {
      balance: own ?? null,
      ceilingQty: own?.upstreamQty ?? 0,
      usedNextQty: below ? below.acceptedQty + below.inFlightQty : 0,
      directPath,
    };
  };

/**
 * Takes the recorded outcome of a document back, so that it can be recorded again or cancelled.
 *
 * Its lines hold their quantity again as before the outcome, and what was recorded stays on each line
 * as `previousOutcome`. Refused while the next stage works with what was passed on, or when the part
 * that was not accepted is on another document by now: `takeBackProblem`, asked of the balances as
 * they are stored at that moment.
 */
export async function takeBackSupplyOutcome({
  globalProjectId,
  stage,
  docId,
  reason,
  chain,
  actor,
}: {
  globalProjectId: string;
  stage: SupplyLedgerStage;
  docId: string;
  reason: string;
  /** What the screen has loaded, for a line whose balance above or below is not stored. */
  chain: SupplyChain;
  actor: SupplyActor;
}): Promise<void> {
  const { itemCollection } = supplyStage(stage);
  const atLoad = takeBackFacts(chain, stage);

  await runTransaction(db, async (transaction) => {
    const { ref, header } = await readHeader(transaction, globalProjectId, stage, docId);
    const items = await readOwnItems(transaction, globalProjectId, stage, docId);
    const decided = items.filter(isDecidedSupplyItem);
    if (header.status === "Draft" || !decided.length) {
      throw new Error(`No outcome is recorded on ${header.docNumber} any more. Look at it again.`);
    }

    const guards = await readLineGuards(
      transaction,
      globalProjectId,
      stage,
      decided,
      upstreamQtyByLineKey(chain.stages[stage]),
    );
    const facts = new Map<string, TakeBackFacts>();
    await Promise.all(
      decided.map(async (item, index) => {
        const key = supplyPoLineKey(item.poId, item.poLineId);
        const { balance, ceilingQty, directPath } = guards[index];
        const next = stageDrawingOn(stage, { directPath });
        const below = next
          ? await transaction.get(
              projectDoc(
                globalProjectId,
                supplyStage(next).balanceCollection,
                mcPoLineBalanceId(item.poId, item.poLineId),
              ),
            )
          : null;
        const used = below?.data();
        facts.set(key, {
          balance,
          ceilingQty,
          directPath,
          usedNextQty: used
            ? toNumber(used.acceptedQty) + toNumber(used.inFlightQty)
            : atLoad(key).usedNextQty,
        });
      }),
    );
    const problem = takeBackProblem(stage, decided, (key) => facts.get(key)!);
    if (problem) throw new Error(problem);

    const balances = await openBalances(transaction, globalProjectId, stage, decided);
    for (const item of decided) {
      transaction.update(projectDoc(globalProjectId, itemCollection, item.id), {
        status: "Pending",
        previousOutcome: previousOutcomeOf(item, header.decidedDate),
        acceptedQty: deleteField(),
        shortQty: deleteField(),
        damagedQty: deleteField(),
        observations: deleteField(),
        serials: deleteField(),
        remarks: deleteField(),
        ...changedBy(actor),
      });
      balances.move(item, {
        accepted: -toNumber(item.acceptedQty),
        inFlight: toNumber(item.presentedQty),
      });
    }
    balances.write();
    transaction.update(ref, {
      status: "Open",
      decidedDate: deleteField(),
      reopenedAt: serverTimestamp(),
      reopenedBy: actor.id,
      reopenedByName: actor.name,
      reopenReason: reason.trim(),
      ...changedBy(actor),
    });
  });

  await syncGatesAfterSave(globalProjectId, stage);
}

/** Deletes a draft document and its lines. Drafts hold no quantity, so no guard changes. */
export async function deleteSupplyDraft(
  globalProjectId: string,
  stage: SupplyLedgerStage,
  docId: string,
): Promise<void> {
  await runTransaction(db, async (transaction) => {
    const headerRef = projectDoc(globalProjectId, supplyStage(stage).headerCollection, docId);
    const header = await transaction.get(headerRef);
    // Somebody else deleted it a moment ago: what was asked for has happened.
    if (!header.exists()) return;
    if ((header.data() as SupplyDoc).status !== "Draft") {
      throw new Error(`Only a draft ${supplyStage(stage).docNoun} can be deleted. Cancel it instead.`);
    }
    const items = await readOwnItems(transaction, globalProjectId, stage, docId);
    items.forEach((item) =>
      transaction.delete(projectDoc(globalProjectId, supplyStage(stage).itemCollection, item.id)),
    );
    transaction.delete(headerRef);
  });
}

/* ── The per-item gate records ──────────────────────────────────────────────────────────────── */

/** What has to change on a stage's old per-BOQ-item records for them to agree with its documents. */
async function gateRecordChanges(
  globalProjectId: string,
  stage: SupplyLedgerStage,
  chain: SupplyChain,
): Promise<SupplyGateRecordChange[]> {
  const existing = await getDocs(projectPath(globalProjectId, GATE_COLLECTION[stage]));
  requireServerAnswer(existing);
  return supplyGateRecordChanges({
    stage,
    ...chain.stages[stage],
    boqSlNoByBoqItemId: chain.boqSlNoByBoqItemId,
    existing: new Map(
      existing.docs.map((entry) => [entry.id, entry.data() as Record<string, unknown>]),
    ),
  });
}

/** Firestore takes a limited number of writes at a time. */
const inParts = <Entry>(entries: readonly Entry[], size: number): Entry[][] =>
  Array.from({ length: Math.ceil(entries.length / size) }, (_, index) =>
    entries.slice(index * size, (index + 1) * size),
  );

/**
 * Projects a stage's ledger onto its old per-BOQ-item gate record, which the BOQ pages, the
 * dashboards and the reports read. What each record should say is `supplyGateRecordChanges`.
 *
 * One-directional and idempotent, as with the MC and Inspection projections. Returns how many
 * records were brought up to date.
 */
export async function syncSupplyGateRecords(
  globalProjectId: string,
  stage: SupplyLedgerStage,
): Promise<number> {
  const chain = await loadSupplyChain(globalProjectId);
  const changes = await gateRecordChanges(globalProjectId, stage, chain);
  for (const part of inParts(changes, 400)) {
    const batch = writeBatch(db);
    for (const { boqItemId, set, remove } of part) {
      batch.set(
        projectDoc(globalProjectId, GATE_COLLECTION[stage], boqItemId),
        {
          ...set,
          ...Object.fromEntries(remove.map((field) => [field, deleteField()])),
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );
    }
    await batch.commit();
  }
  return changes.length;
}

/**
 * The projection, straight after a save.
 *
 * The document is already committed, so a projection that fails must not come back as a failed save:
 * somebody would raise the same quantity a second time. The next save, or "Check balances", writes
 * the same records.
 */
export async function syncGatesAfterSave(
  globalProjectId: string,
  stage: SupplyLedgerStage,
): Promise<void> {
  try {
    await syncSupplyGateRecords(globalProjectId, stage);
  } catch (error) {
    console.error(`The ${stage} gate records could not be updated after a save:`, error);
  }
}

/* ── Checking the stored balances ───────────────────────────────────────────────────────────── */

export interface SupplyBalanceCheck {
  /** Purchase order lines looked at. */
  lineCount: number;
  /** Lines whose stored balance is not what the documents add up to. */
  wrong: SupplyBalanceMismatch[];
  /** BOQ items whose own record of this stage is out of date. */
  outdatedRecords: number;
}

/** Compares a stage's stored balances and gate records with its documents. Writes nothing. */
export async function checkSupplyBalances(
  globalProjectId: string,
  stage: SupplyLedgerStage,
): Promise<SupplyBalanceCheck> {
  // Before the documents: a save in between then shows up when the balances are corrected.
  const stored = await getDocs(projectPath(globalProjectId, supplyStage(stage).balanceCollection));
  requireServerAnswer(stored);
  const chain = await loadSupplyChain(globalProjectId);
  const { ledgers } = chain.stages[stage];
  const byId = new Map(stored.docs.map((entry) => [entry.id, entry.data() as SupplyPoLineBalance]));
  return {
    lineCount: ledgers.size,
    wrong: supplyBalanceMismatches(
      ledgers.values(),
      new Map(
        [...ledgers].flatMap(([key, ledger]) => {
          const balance = byId.get(mcPoLineBalanceId(ledger.poId, ledger.poLineId));
          return balance ? [[key, balance] as const] : [];
        }),
      ),
    ),
    outdatedRecords: (await gateRecordChanges(globalProjectId, stage, chain)).length,
  };
}

/**
 * Writes what the documents add up to over the balances a check found wrong. A balance that moved
 * since the check stops it: a document was saved in between, and the check no longer describes it.
 */
export async function correctSupplyBalances(
  globalProjectId: string,
  stage: SupplyLedgerStage,
  wrong: readonly SupplyBalanceMismatch[],
): Promise<void> {
  const { balanceCollection } = supplyStage(stage);
  for (const part of inParts(wrong, 100)) {
    await runTransaction(db, async (transaction) => {
      const entries = await Promise.all(
        part.map((line) =>
          transaction.get(
            projectDoc(globalProjectId, balanceCollection, mcPoLineBalanceId(line.poId, line.poLineId)),
          ),
        ),
      );
      entries.forEach((entry, index) => {
        const { stored } = part[index];
        if (entry.exists() !== Boolean(stored) || !sameBalance(entry.data(), stored)) {
          throw new Error("A document was saved in the meantime, so the balances have moved. Check them again.");
        }
      });
      part.forEach((line, index) =>
        transaction.set(
          entries[index].ref,
          {
            poId: line.poId,
            poLineId: line.poLineId,
            poNumber: line.poNumber,
            upstreamQty: line.upstreamQty,
            acceptedQty: line.acceptedQty,
            inFlightQty: line.inFlightQty,
            updatedAt: serverTimestamp(),
          },
          { merge: true },
        ),
      );
    });
  }
}

/** `upstreamQty` per line key for a stage, as `createSupplyDoc` needs it. */
export const upstreamQtyByLineKey = (state: SupplyStageState): Map<string, number> =>
  new Map(
    state.poLines.map((line) => [
      supplyPoLineKey(line.poId, line.poLineId),
      Math.max(0, toNumber(line.upstreamQty)),
    ]),
  );
