/**
 * What the inspection screens write besides the quantities themselves, which move in
 * `project-management-inspection-service.ts`: the reports and photographs kept with a call, and
 * closing a punch item.
 *
 * It also answers "was it saved?". Raising, recording and cancelling save first and then bring the
 * project's item statuses up to date, so a connection that drops in between reports an error for
 * something that stands. Each is read back from the server before it is called a failure.
 */

import {
  collection,
  doc,
  getDocFromServer,
  getDocsFromServer,
  query,
  serverTimestamp,
  where,
} from "firebase/firestore";
import { db } from "@/lib/firebase";
import { runTransaction } from "@/lib/firestore-safe-writes";
import {
  INSPECTION_CALL_COLLECTION,
  INSPECTION_CALL_ITEM_COLLECTION,
  settleInspectionCalls,
  type InspectionCall,
  type InspectionCallItem,
  type InspectionCallStatus,
} from "@/lib/project-management-inspection-quantity";
import {
  callFiles,
  findCreatedCall,
  type CallFile,
  type InspectionCallRecord,
} from "@/lib/project-management-inspection-register";
import {
  INSPECTION_BALANCE_CONFLICT,
  INSPECTION_GATE_SOURCE_CALL,
  cancelInspectionCall,
  createInspectionCall,
  recordInspectionResult,
  syncInspectionGateRecords,
  type InspectionActor,
} from "@/lib/project-management-inspection-service";
import { loadBoqSlNos, type SavedOutcome } from "@/lib/project-management-mc-records";
import { inLineOrder, stampMillis } from "@/lib/project-management-mc-register";
import {
  addProjectDocuments,
  deleteProjectDocument,
  documentFilePath,
  removeFiles,
  uploadFile,
  type DrawingProject,
  type UploadOptions,
} from "@/lib/project-management-mdl-service";
import { toNumber } from "@/lib/quantity-format";
import { INSPECTION_COLLECTION, type PunchItem } from "@/lib/supply-gates";

const callRef = (globalProjectId: string, callId: string) =>
  doc(db, "projects", globalProjectId, INSPECTION_CALL_COLLECTION, callId);
const itemRef = (globalProjectId: string, itemId: string) =>
  doc(db, "projects", globalProjectId, INSPECTION_CALL_ITEM_COLLECTION, itemId);

export interface InspectionCallCopy {
  call: InspectionCallRecord;
  /** By purchase order and item. */
  items: InspectionCallItem[];
  /** By BOQ item id. */
  boqSlNos: Map<string, string>;
}

/** One call to put on paper, straight from the server; null when it is no longer there. */
export async function loadInspectionCall(
  globalProjectId: string,
  callId: string,
): Promise<InspectionCallCopy | null> {
  const [callSnapshot, itemSnapshot] = await Promise.all([
    getDocFromServer(callRef(globalProjectId, callId)),
    getDocsFromServer(
      query(
        collection(db, "projects", globalProjectId, INSPECTION_CALL_ITEM_COLLECTION),
        where("callId", "==", callId),
      ),
    ),
  ]);
  if (!callSnapshot.exists()) return null;
  const items = itemSnapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() }) as InspectionCallItem);
  const stored = { id: callSnapshot.id, ...callSnapshot.data() } as InspectionCallRecord;
  return {
    call: settleInspectionCalls([stored], items)[0],
    items: inLineOrder(items),
    boqSlNos: await loadBoqSlNos(globalProjectId, items),
  };
}

/** The calls with these ids, by id, straight from the server. */
export async function readCalls(
  globalProjectId: string,
  callIds: readonly string[],
): Promise<Map<string, InspectionCallRecord>> {
  const snapshots = await Promise.all(
    [...new Set(callIds)].map((callId) => getDocFromServer(callRef(globalProjectId, callId))),
  );
  return new Map(
    snapshots.flatMap((snapshot) =>
      snapshot.exists()
        ? [[snapshot.id, { id: snapshot.id, ...snapshot.data() } as InspectionCallRecord] as const]
        : [],
    ),
  );
}

/* ── Raising, recording and cancelling ──────────────────────────────────────────────────────── */

/** Raises a call, or saves or finishes a draft. `knownCallIds` are the calls that were there before. */
export async function raiseCall(
  input: Parameters<typeof createInspectionCall>[0],
  knownCallIds: ReadonlySet<string>,
): Promise<{ callId: string; callNumber: string } & SavedOutcome> {
  try {
    return { ...(await createInspectionCall(input)), itemsPending: false };
  } catch (error) {
    const isRefused = error instanceof Error && error.message.startsWith(INSPECTION_BALANCE_CONFLICT);
    if (!input.submit || isRefused) throw error;
    const created = await (input.draft
      ? findFinishedDraft(input.globalProjectId, input.draft, input.actor.id)
      : findRaisedCall(input, knownCallIds)
    ).catch(() => null);
    if (!created) throw error;
    console.error("The call was raised, but the item statuses were not updated:", error);
    return { callId: created.id, callNumber: created.callNumber, itemsPending: true };
  }
}

/** A draft stays the same document when it is raised. */
async function findFinishedDraft(
  globalProjectId: string,
  draft: { callId: string; updatedAt?: unknown },
  userId: string,
): Promise<InspectionCall | null> {
  const snapshot = await getDocFromServer(callRef(globalProjectId, draft.callId));
  const call = snapshot.data() as InspectionCall | undefined;
  const isRaised =
    call?.status === "Called" &&
    call.updatedBy === userId &&
    stampMillis(call.updatedAt) !== stampMillis(draft.updatedAt);
  return isRaised ? { ...call, id: snapshot.id } : null;
}

async function findRaisedCall(
  input: Parameters<typeof createInspectionCall>[0],
  knownCallIds: ReadonlySet<string>,
): Promise<InspectionCall | null> {
  const [calls, items] = await Promise.all(
    [INSPECTION_CALL_COLLECTION, INSPECTION_CALL_ITEM_COLLECTION].map((name) =>
      getDocsFromServer(collection(db, "projects", input.globalProjectId, name)),
    ),
  );
  return findCreatedCall(
    knownCallIds,
    {
      calls: calls.docs.map((entry) => ({ id: entry.id, ...entry.data() }) as InspectionCall),
      items: items.docs.map((entry) => ({ id: entry.id, ...entry.data() }) as InspectionCallItem),
    },
    {
      userId: input.actor.id,
      vendorId: input.vendorId,
      callDate: input.callDate,
      lines: input.lines,
    },
  );
}

/**
 * Records the result of the lines given; any other line of the call stays awaiting its own.
 *
 * Refused as a whole when one of them has a result already. The service would otherwise leave that
 * line out without a word, and what was typed for it would be lost.
 */
export async function recordCallResult(
  input: Parameters<typeof recordInspectionResult>[0],
): Promise<SavedOutcome> {
  const readLines = async () =>
    (
      await Promise.all(
        input.results.map((result) => getDocFromServer(itemRef(input.globalProjectId, result.itemId))),
      )
    ).map((snapshot) => snapshot.data() as (InspectionCallItem & { updatedBy?: string }) | undefined);

  const before = await readLines();
  const taken = before.filter((line) => line?.status !== "Pending").length;
  if (taken) {
    throw new Error(
      `${taken === 1 ? "One line" : `${taken} lines`} of this call already ${taken === 1 ? "has" : "have"} a result, recorded while this was open. Close this and open the call again: what you typed for the other lines is kept.`,
    );
  }

  try {
    await recordInspectionResult(input);
    return { itemsPending: false };
  } catch (error) {
    const after = await readLines().catch(() => null);
    const isSaved = after?.every(
      (line, index) =>
        line !== undefined &&
        line.status !== "Pending" &&
        line.updatedBy === input.actor.id &&
        Math.abs(toNumber(line.acceptedQty) - input.results[index].acceptedQty) < 0.0005,
    );
    if (!isSaved) throw error;
    console.error("The result was recorded, but the item statuses were not updated:", error);
    return { itemsPending: true };
  }
}

/**
 * Cancels what is still open on a call and keeps why. `status` is what the call reads afterwards:
 * "Completed" when some of its lines have a result, which they keep.
 */
export async function cancelCall(
  input: Parameters<typeof cancelInspectionCall>[0],
): Promise<SavedOutcome & { status: InspectionCallStatus }> {
  try {
    return { ...(await cancelInspectionCall(input)), itemsPending: false };
  } catch (error) {
    const now = await getDocFromServer(callRef(input.globalProjectId, input.callId)).catch(() => null);
    const call = now?.data() as InspectionCallRecord | undefined;
    if (!call || !stampMillis(call.cancelledAt) || call.cancelledBy !== input.actor.id) throw error;
    console.error("The call was cancelled, but the item statuses were not updated:", error);
    return { status: call.status, itemsPending: true };
  }
}

/* ── Punch items ────────────────────────────────────────────────────────────────────────────── */

/**
 * Marks a punch item closed: on the call's line and, in the same step, on the item's inspection
 * record, which the BOQ trace reads. That record is otherwise rewritten only when a quantity or a
 * status changes, so with a second item still open it would keep this one open too.
 */
export async function closePunchItem({
  globalProjectId,
  itemId,
  punchId,
  closedDate,
  remark,
  actor,
}: {
  globalProjectId: string;
  itemId: string;
  punchId: string;
  closedDate: string;
  /** What was done about it; may be empty. */
  remark: string;
  actor: InspectionActor;
}): Promise<SavedOutcome> {
  const closing = {
    closed: true,
    closedDate,
    closedBy: actor.id,
    closedByName: actor.name,
    ...(remark.trim() ? { closingRemark: remark.trim() } : {}),
  };
  const close = (punchItems: readonly PunchItem[]): PunchItem[] =>
    punchItems.map((punch) => (punch.punchId === punchId ? { ...punch, ...closing } : punch));

  await runTransaction(db, async (transaction) => {
    const line = await transaction.get(itemRef(globalProjectId, itemId));
    const item = line.data() as InspectionCallItem | undefined;
    const punch = item?.punchItems?.find((entry) => entry.punchId === punchId);
    if (!item || !punch) {
      throw new Error("This punch item is no longer on the call. Reload the page, then look again.");
    }
    if (punch.closed) throw new Error("This punch item has already been closed.");

    const recordRef = item.boqItemId
      ? doc(db, "projects", globalProjectId, INSPECTION_COLLECTION, item.boqItemId)
      : null;
    const record = recordRef ? (await transaction.get(recordRef)).data() : undefined;

    transaction.update(itemRef(globalProjectId, itemId), {
      punchItems: close(item.punchItems ?? []),
      updatedAt: serverTimestamp(),
      updatedBy: actor.id,
      updatedByName: actor.name,
    });
    const recorded = record?.punchItems as PunchItem[] | undefined;
    if (
      recordRef &&
      record?.source === INSPECTION_GATE_SOURCE_CALL &&
      Array.isArray(recorded) &&
      recorded.some((entry) => entry.punchId === punchId)
    ) {
      transaction.update(recordRef, { punchItems: close(recorded), updatedAt: serverTimestamp() });
    }
  });

  try {
    // Moves the item from "Passed with Punch Items" to "Passed" once nothing is open.
    await syncInspectionGateRecords(globalProjectId);
    return { itemsPending: false };
  } catch (error) {
    console.error("The punch item was closed, but the item statuses were not updated:", error);
    return { itemsPending: true };
  }
}

/* ── Reports and photographs ────────────────────────────────────────────────────────────────── */

const REPORT_CATEGORY = "Inspection Report";

export interface CallFileTarget {
  project: DrawingProject;
  callId: string;
  callNumber: string;
  actor: InspectionActor;
}

/** Changes the call's list of files as it stands now, not as this page last read it. */
async function changeFiles(
  { project, callId, actor }: CallFileTarget,
  change: (files: CallFile[]) => CallFile[],
): Promise<void> {
  await runTransaction(db, async (transaction) => {
    const ref = callRef(project.globalProjectId, callId);
    const snapshot = await transaction.get(ref);
    if (!snapshot.exists()) throw new Error("This inspection call no longer exists.");
    const call = { id: snapshot.id, ...snapshot.data() } as InspectionCallRecord;
    transaction.update(ref, {
      attachments: change(callFiles(call)),
      updatedAt: serverTimestamp(),
      updatedBy: actor.id,
      updatedByName: actor.name,
    });
  });
}

/**
 * Sends a file, records it in the project's Documents and puts it on the call, in place of
 * `replaces` when that is given. When a later step fails, what the earlier ones stored is taken back.
 */
export async function attachCallFile(
  target: CallFileTarget,
  file: File,
  { replaces, ...upload }: UploadOptions & { replaces?: CallFile } = {},
): Promise<CallFile> {
  const { project, callNumber, actor } = target;
  const uploaded = await uploadFile(
    documentFilePath(project.globalProjectId, REPORT_CATEGORY, file.name, 0),
    file,
    upload,
  );

  let documentId = "";
  try {
    const [added] = await addProjectDocuments({
      project,
      category: REPORT_CATEGORY,
      values: {
        category: REPORT_CATEGORY,
        linkedType: "None",
        target: null,
        remarks: `Inspection call ${callNumber}`,
      },
      files: [{ file, stored: uploaded }],
      by: actor,
    });
    documentId = added.id;
    const entry: CallFile = {
      documentId,
      fileName: uploaded.fileName,
      fileUrl: uploaded.fileUrl,
      storagePath: uploaded.filePath,
      mimeType: file.type || "application/octet-stream",
      fileSize: file.size,
      uploadedBy: actor.id,
      uploadedByName: actor.name,
      uploadedAt: new Date().toISOString(),
    };
    await changeFiles(target, (files) =>
      replaces && files.some((known) => known.documentId === replaces.documentId)
        ? files.map((known) => (known.documentId === replaces.documentId ? entry : known))
        : [...files, entry],
    );
    return entry;
  } catch (error) {
    if (documentId) {
      await deleteProjectDocument({ id: documentId, storagePath: uploaded.filePath }).catch(() => undefined);
    } else {
      await removeFiles([uploaded.filePath]);
    }
    throw error;
  }
}

/** Takes a file off the call. The stored file stays in the project's Documents. */
export const detachCallFile = (target: CallFileTarget, file: CallFile): Promise<void> =>
  changeFiles(target, (files) => files.filter((known) => known.documentId !== file.documentId));

/** Deletes a file that is no longer on a call from the project's Documents. */
export const deleteStoredCallFile = (file: CallFile): Promise<void> =>
  deleteProjectDocument({ id: file.documentId, storagePath: file.storagePath });
