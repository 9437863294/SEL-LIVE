/**
 * What the register of drawing transmittals reads and writes: `drawingTransmittals` under the ERP
 * project. The rules themselves are pure functions in `project-management-mdl-transmittals.ts`.
 *
 * Every write is a transaction over what is stored at that moment. A drawing goes on a transmittal
 * only at the revision its register record is at, an edit never undoes somebody else's, and nobody
 * records an acknowledgement a second time. A transmittal is never deleted: it says what went out.
 */

import {
  collection,
  doc,
  getDocFromServer,
  getDocsFromServer,
  query,
  serverTimestamp,
  where,
  type Transaction,
} from "firebase/firestore";
import { db } from "@/lib/firebase";
import { runTransaction } from "@/lib/firestore-safe-writes";
import { formatMdlDate, MDL_COLLECTION, type MdlDrawing } from "@/lib/mdl";
import type { SavedBy } from "@/lib/project-management-mdl-save";
import type { DrawingProject } from "@/lib/project-management-mdl-service";
import {
  acknowledgementProblems,
  freshLine,
  isSameTransmittal,
  joinReasons,
  newestFirst,
  readTransmittal,
  TRANSMITTAL_COLLECTION,
  transmittalFields,
  transmittalNumber,
  type AcknowledgementValues,
  type DrawingTransmittal,
  type TransmittalDrawing,
  type TransmittalValues,
} from "@/lib/project-management-mdl-transmittals";

const transmittals = (projectId: string) => collection(db, "projects", projectId, TRANSMITTAL_COLLECTION);

/* ── reading ─────────────────────────────────────────────────────────────────── */

/** Every transmittal of a project, newest first. */
export async function loadTransmittals(projectId: string): Promise<DrawingTransmittal[]> {
  const found = await getDocsFromServer(transmittals(projectId));
  return newestFirst(found.docs.map((entry) => readTransmittal(entry.id, entry.data())));
}

/** The transmittals one drawing went out on, newest first. `drawingId` is its id on the register. */
export async function loadTransmittalsOf(projectId: string, drawingId: string): Promise<DrawingTransmittal[]> {
  const found = await getDocsFromServer(query(transmittals(projectId), where("drawingIds", "array-contains", drawingId)));
  return newestFirst(found.docs.map((entry) => readTransmittal(entry.id, entry.data())));
}

/** `null` when there is none under that id. */
export async function loadTransmittal(projectId: string, id: string): Promise<DrawingTransmittal | null> {
  const found = await getDocFromServer(doc(transmittals(projectId), id));
  return found.exists() ? readTransmittal(found.id, found.data()) : null;
}

/* ── writing ─────────────────────────────────────────────────────────────────── */

/** An id for a transmittal that is about to be made. A form keeps its own, so trying again cannot make two. */
export const newTransmittalId = (projectId: string): string => doc(transmittals(projectId)).id;

/** Some chosen drawings have moved on. `drawings` are their items' records as they are stored now. */
export class DrawingsMovedError extends Error {
  readonly drawings: MdlDrawing[];
  constructor(message: string, drawings: MdlDrawing[]) {
    super(message);
    this.drawings = drawings;
  }
}

/** Somebody else was quicker: the transmittal is not what the screen shows any more, so it has to be read again. */
export class TransmittalChangedError extends Error {}

const NOT_ACKNOWLEDGED = {
  status: "Sent" as const,
  acknowledgedOn: "",
  acknowledgedBy: "",
  acknowledgementRemarks: "",
  acknowledgementRecordedBy: "",
  acknowledgementRecordedByName: "",
  acknowledgementRecordedAt: null,
};

const changedBy = (by: SavedBy) => ({ updatedAt: serverTimestamp(), updatedBy: by.id, updatedByName: by.name ?? "" });

const acknowledgedAlready = ({ acknowledgedOn, acknowledgedBy }: DrawingTransmittal): string =>
  `This transmittal was acknowledged on ${formatMdlDate(acknowledgedOn)}${acknowledgedBy ? ` by ${acknowledgedBy}` : ""}.`;

async function readStored(transaction: Transaction, projectId: string, id: string): Promise<DrawingTransmittal | null> {
  const found = await transaction.get(doc(transmittals(projectId), id));
  return found.exists() ? readTransmittal(found.id, found.data()) : null;
}

/**
 * The chosen drawings as they go on record. One that is on the transmittal already stays as it was
 * sent; the others are held against the register as it is now.
 */
async function settleDrawings(
  transaction: Transaction,
  projectId: string,
  chosen: readonly TransmittalDrawing[],
  onRecord: readonly TransmittalDrawing[],
): Promise<TransmittalDrawing[]> {
  const sent = new Map(onRecord.map((line) => [line.drawingId, line]));
  const isKept = (line: TransmittalDrawing) => {
    const was = sent.get(line.drawingId);
    return was !== undefined && was.revision === line.revision && was.fileUrl === line.fileUrl && was.filePath === line.filePath;
  };
  const itemIds = [...new Set(chosen.filter((line) => !isKept(line)).map(({ itemId }) => itemId))];
  const records = new Map<string, MdlDrawing>();
  await Promise.all(
    itemIds.map(async (itemId) => {
      const found = await transaction.get(doc(db, "projects", projectId, MDL_COLLECTION, itemId));
      if (found.exists()) records.set(itemId, { ...found.data(), id: found.id } as MdlDrawing);
    }),
  );
  const reasons: string[] = [];
  const lines = chosen.map((line) => {
    if (isKept(line)) return line;
    const fresh = freshLine(line, records.get(line.itemId));
    if (!fresh.line) reasons.push(fresh.reason);
    return fresh.line ?? line;
  });
  if (reasons.length) {
    throw new DrawingsMovedError(`${joinReasons(reasons)} Look over the drawings, then save again.`, [...records.values()]);
  }
  return lines;
}

export interface SavedTransmittal {
  /** As stored now. */
  transmittal: DrawingTransmittal;
  /** As it was before an edit, for the activity log; `null` for a new one. */
  before: DrawingTransmittal | null;
}

/** Records a transmittal, or an edit of one that nobody has acknowledged yet. Its number never changes. */
export async function saveTransmittal({
  project,
  id,
  opened,
  values,
  by,
}: {
  project: DrawingProject;
  /** From `newTransmittalId`, or the transmittal being edited. */
  id: string;
  /** The transmittal as the form opened on it; `null` for a new one. */
  opened: DrawingTransmittal | null;
  values: TransmittalValues;
  by: SavedBy;
}): Promise<SavedTransmittal> {
  const projectId = project.globalProjectId;
  return runTransaction(db, async (transaction) => {
    const target = doc(transmittals(projectId), id);
    // A new one is there already when an earlier try got through and only its answer was lost.
    const stored = await readStored(transaction, projectId, id);
    if (opened && !stored) {
      throw new TransmittalChangedError("This transmittal is no longer on record, so it cannot be saved.");
    }
    if (stored?.status === "Acknowledged") {
      throw new TransmittalChangedError(
        `${acknowledgedAlready(stored)} Take the acknowledgement back before you change it.`,
      );
    }
    if (opened && stored && !isSameTransmittal(stored, opened)) {
      throw new TransmittalChangedError(
        "Somebody else has changed this transmittal since you opened it. Close it, then open it again.",
      );
    }
    const drawings = await settleDrawings(transaction, projectId, values.drawings, stored?.drawings ?? []);
    const fields = transmittalFields({ ...values, drawings });
    if (stored) {
      transaction.update(target, { ...fields, ...changedBy(by) });
      return { transmittal: { ...stored, ...fields }, before: opened ? stored : null };
    }
    const record = {
      ...fields,
      ...NOT_ACKNOWLEDGED,
      transmittalNo: transmittalNumber(values.transmittalDate, id),
      projectMappingId: project.id,
      projectManagementProjectName: project.projectName ?? "",
      globalProjectId: projectId,
      globalProjectName: project.globalProjectName ?? "",
      createdBy: by.id,
      createdByName: by.name ?? "",
    };
    transaction.set(target, { ...record, createdAt: serverTimestamp(), ...changedBy(by) });
    return { transmittal: { ...readTransmittal(id, record), createdTime: Date.now() }, before: null };
  });
}

/** Records that the other side confirmed it, once. */
export async function acknowledgeTransmittal({
  projectId,
  id,
  values,
  by,
  today,
}: {
  projectId: string;
  id: string;
  values: AcknowledgementValues;
  by: SavedBy;
  /** 'YYYY-MM-DD' on the reader's calendar. */
  today: string;
}): Promise<DrawingTransmittal> {
  return runTransaction(db, async (transaction) => {
    const stored = await readStored(transaction, projectId, id);
    if (!stored) throw new TransmittalChangedError("This transmittal is no longer on record.");
    if (stored.status === "Acknowledged") {
      throw new TransmittalChangedError(`${acknowledgedAlready(stored)} Nothing was changed.`);
    }
    // Its date may have been corrected since the form was opened.
    const [problem] = acknowledgementProblems(values, stored.transmittalDate, today);
    if (problem) throw new TransmittalChangedError(problem.message);
    const fields = {
      status: "Acknowledged" as const,
      acknowledgedOn: values.acknowledgedOn,
      acknowledgedBy: values.acknowledgedBy.trim(),
      acknowledgementRemarks: values.acknowledgementRemarks.trim(),
      acknowledgementRecordedByName: by.name ?? "",
    };
    transaction.update(doc(transmittals(projectId), id), {
      ...fields,
      acknowledgementRecordedBy: by.id,
      acknowledgementRecordedAt: serverTimestamp(),
      ...changedBy(by),
    });
    return { ...stored, ...fields };
  });
}

/** Puts a transmittal back to Sent, for an acknowledgement recorded by mistake. */
export async function takeBackAcknowledgement({
  projectId,
  id,
  by,
}: {
  projectId: string;
  id: string;
  by: SavedBy;
}): Promise<DrawingTransmittal> {
  return runTransaction(db, async (transaction) => {
    const stored = await readStored(transaction, projectId, id);
    if (!stored) throw new TransmittalChangedError("This transmittal is no longer on record.");
    if (stored.status === "Sent") return stored;
    transaction.update(doc(transmittals(projectId), id), { ...NOT_ACKNOWLEDGED, ...changedBy(by) });
    return {
      ...stored,
      status: "Sent",
      acknowledgedOn: "",
      acknowledgedBy: "",
      acknowledgementRemarks: "",
      acknowledgementRecordedByName: "",
    };
  });
}
