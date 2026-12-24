/**
 * What Project Management's drawing register, its Drawing page and its Documents page read and write.
 *
 * An item's sub-drawings are an array inside its one `mdlDrawings` document. Writing back the array a
 * page loaded some minutes ago would undo whatever anybody saved in between, so every change here is a
 * transaction: it reads the document as it is now, changes the one drawing it is about and leaves the
 * others alone. The stored shapes themselves are pure functions in `project-management-mdl-save.ts`.
 *
 * A file goes up first and the record second. If the record cannot be written the caller still holds
 * the uploaded file and may try again without sending it twice, or drop it with `removeFiles`.
 */

import {
  collection,
  deleteDoc,
  doc,
  getDocFromServer,
  getDocsFromServer,
  query,
  serverTimestamp,
  Timestamp,
  where,
  type Transaction,
} from "firebase/firestore";
import {
  deleteObject,
  getDownloadURL,
  getMetadata,
  ref as storageRef,
  uploadBytesResumable,
  type UploadTaskSnapshot,
} from "firebase/storage";
import { db } from "@/lib/firebase";
import { storage } from "@/lib/firebase-storage";
import { runTransaction, writeBatch } from "@/lib/firestore-safe-writes";
import {
  canEditMdlSubDrawing,
  emptyRevisions,
  getMdlSubDrawings,
  MDL_COLLECTION,
  type MdlBoqItem,
  type MdlDrawing,
  type MdlSubDrawing,
} from "@/lib/mdl";
import type { PmCheckLevels } from "@/lib/project-management-checks";
import { DOCUMENT_COLLECTION, type DocumentCategory, type ProjectManagementDocument } from "@/lib/project-management-documents";
import { boqTargets, indentTargets, type DocumentFormValues, type LinkTarget } from "@/lib/project-management-mdl-documents";
import { storageFileName } from "@/lib/project-management-mdl-files";
import {
  bulkEditedSubDrawing,
  collectedSubDrawing,
  drawingFormValues,
  editedSubDrawing,
  mergeDrawingEdit,
  needsVendorFile,
  ownDrawingFields,
  refuseApproval,
  type BulkDrawingChange,
  type CollectionValues,
  type DrawingFormValues,
  type SavedBy,
} from "@/lib/project-management-mdl-save";
import { PO_COLLECTION, type PurchaseOrder } from "@/lib/purchase-orders";

/* ── reading ─────────────────────────────────────────────────────────────────── */

// Always from the server. Offline, `getDocs` answers from the empty cache without an error, and a
// register nobody could read would look like one with nothing in it.

/** A Project Management project and the ERP project its BOQ, drawings and orders are stored under. */
export interface DrawingProject {
  id: string;
  projectName: string;
  globalProjectId: string;
  globalProjectName: string;
}

export interface DrawingBoqItem extends MdlBoqItem {
  "BOQ SL No"?: string | number;
  "ERP SL NO"?: string | number;
  "Scope 2"?: string;
  "Category 1"?: string;
  MDL?: string;
}

/** A BOQ item on the register with its drawing record, if it has one. */
export interface DrawingRow {
  item: DrawingBoqItem;
  drawing?: MdlDrawing;
}

export interface DrawingRegisterData {
  project: DrawingProject;
  /** The whole BOQ: the items on the register and the ones that could be added to it. */
  boqItems: DrawingBoqItem[];
  /** By BOQ item id. */
  drawings: Record<string, MdlDrawing>;
  purchaseOrders: PurchaseOrder[];
}

/** Whether a BOQ item is on the drawing register. */
export const isOnRegister = (item: Pick<DrawingBoqItem, "MDL">): boolean =>
  String(item.MDL ?? "").trim().toLowerCase() === "yes";

export async function loadDrawingProject(mappingId: string): Promise<DrawingProject> {
  const snapshot = await getDocFromServer(doc(db, "projectManagementProjects", mappingId));
  if (!snapshot.exists()) throw new Error("This project is no longer in Project Management. Choose another project.");
  const project = { ...(snapshot.data() as Omit<DrawingProject, "id">), id: snapshot.id };
  if (!project.globalProjectId) {
    throw new Error("This project is not linked to an ERP project, so it has no BOQ yet. Ask an administrator to link it.");
  }
  return project;
}

export async function loadDrawingRegister(mappingId: string): Promise<DrawingRegisterData> {
  const project = await loadDrawingProject(mappingId);
  const [boq, drawings, orders] = await Promise.all([
    getDocsFromServer(collection(db, "projects", project.globalProjectId, "boqItems")),
    getDocsFromServer(collection(db, "projects", project.globalProjectId, MDL_COLLECTION)),
    getDocsFromServer(collection(db, "projects", project.globalProjectId, PO_COLLECTION)),
  ]);
  return {
    project,
    boqItems: boq.docs
      .map((entry) => ({ ...entry.data(), id: entry.id }) as DrawingBoqItem)
      .sort((a, b) =>
        String(a["BOQ SL No"] ?? "").localeCompare(String(b["BOQ SL No"] ?? ""), undefined, { numeric: true }),
      ),
    drawings: Object.fromEntries(
      drawings.docs.map((entry) => [entry.id, { ...entry.data(), id: entry.id } as MdlDrawing]),
    ),
    purchaseOrders: orders.docs.map((entry) => ({ ...entry.data(), id: entry.id }) as PurchaseOrder),
  };
}

/* ── files ───────────────────────────────────────────────────────────────────── */

export interface UploadedFile {
  fileUrl: string;
  fileName: string;
  filePath: string;
}

export interface UploadOptions {
  /** How much has gone, 0 to 1. */
  onProgress?: (sent: number) => void;
  /** Stops the upload when aborted. */
  signal?: AbortSignal;
}

const cancelled = () => Object.assign(new Error("The upload was cancelled."), { code: "storage/canceled" });

/** Sends one file to Storage. */
export async function uploadFile(path: string, file: File, { onProgress, signal }: UploadOptions = {}): Promise<UploadedFile> {
  if (signal?.aborted) throw cancelled();
  const snapshot = await new Promise<UploadTaskSnapshot>((resolve, reject) => {
    const task = uploadBytesResumable(storageRef(storage, path), file, {
      contentType: file.type || "application/octet-stream",
      // Saved to a computer under its own name rather than the storage path's.
      contentDisposition: `inline; filename*=UTF-8''${encodeURIComponent(file.name).replace(/['()*]/g, (char) => `%${char.charCodeAt(0).toString(16)}`)}`,
    });
    const stop = () => {
      task.cancel();
    };
    signal?.addEventListener("abort", stop, { once: true });
    task.on(
      "state_changed",
      (state) => onProgress?.(state.totalBytes > 0 ? state.bytesTransferred / state.totalBytes : 0),
      (error) => {
        signal?.removeEventListener("abort", stop);
        reject(error);
      },
      () => {
        signal?.removeEventListener("abort", stop);
        resolve(task.snapshot);
      },
    );
  });
  return { fileUrl: await getDownloadURL(snapshot.ref), fileName: file.name, filePath: path };
}

/** Where a round's file, or the vendor's copy, is filed. The time keeps two files of one round apart. */
export const drawingFilePath = (projectId: string, itemId: string, subId: string | null, prefix: string, fileName: string): string =>
  `project-management/mdl/${projectId}/${itemId}${subId ? `/${subId}` : ""}/${prefix}-${Date.now()}-${storageFileName(fileName)}`;

/** Drops files uploaded for a save that never happened. A file that stays behind does no harm. */
export async function removeFiles(paths: readonly string[]): Promise<void> {
  await Promise.allSettled(paths.map((path) => deleteObject(storageRef(storage, path))));
}

export interface StoredFileState {
  /** A link that opens the file now. */
  url: string;
  /** In bytes; absent when the store did not say. */
  size?: number;
}

/** Looks a stored file up. `null` when it is no longer in the file store. */
export async function findStoredFile(file: { url: string; path: string }): Promise<StoredFileState | null> {
  if (!file.path && !file.url) return null;
  let target;
  try {
    target = storageRef(storage, file.path || file.url);
  } catch {
    // A link to somewhere other than this app's store: nothing to look up, so it is used as it is.
    return file.url ? { url: file.url } : null;
  }
  try {
    const [url, metadata] = await Promise.all([getDownloadURL(target), getMetadata(target)]);
    return { url, size: metadata.size };
  } catch (error) {
    if ((error as { code?: string }).code === "storage/object-not-found") return null;
    throw error;
  }
}

/* ── drawings ────────────────────────────────────────────────────────────────── */

const drawingRef = (projectId: string, itemId: string) => doc(db, "projects", projectId, MDL_COLLECTION, itemId);

async function readDrawing(transaction: Transaction, projectId: string, itemId: string): Promise<MdlDrawing | undefined> {
  const snapshot = await transaction.get(drawingRef(projectId, itemId));
  return snapshot.exists() ? ({ ...snapshot.data(), id: snapshot.id } as MdlDrawing) : undefined;
}

/** The BOQ item a drawing belongs to, as its record names it. */
export interface DrawingItemRef {
  id: string;
  slNo: string;
}

/** A new record for an item that has none: a holder for its sub-drawings, or the start of its own. */
const newDrawingRecord = (item: DrawingItemRef, by: SavedBy) => ({
  boqItemId: item.id,
  boqSlNo: item.slNo,
  docNo: "",
  drawingNo: "",
  plannedStartDate: "",
  plannedEndDate: "",
  revisions: emptyRevisions(),
  approveDate: "",
  status: "Pending" as const,
  remark: "",
  subDrawings: [] as MdlSubDrawing[],
  createdAt: serverTimestamp(),
  createdBy: by.id,
  createdByName: by.name ?? "",
  updatedAt: serverTimestamp(),
});

/** The record as the page keeps it after a write: without the server's timestamps. */
const localRecord = (item: DrawingItemRef, by: SavedBy): MdlDrawing => ({
  ...newDrawingRecord(item, by),
  id: item.id,
  createdAt: undefined,
  updatedAt: undefined,
});

const REMOVED = "Somebody else has removed this sub-drawing since you opened it, so it cannot be saved.";
const HANDED_ON = "This sub-drawing has been given to somebody else since you opened it, so it cannot be saved.";

export interface SaveDrawingInput {
  /** The ERP project. */
  projectId: string;
  item: DrawingItemRef;
  /** The sub-drawing being saved; `null` for the item's own drawing. */
  subId: string | null;
  isNew: boolean;
  /** The form as it opened and as it is now, with any uploaded file already in its round. */
  opened: DrawingFormValues;
  edited: DrawingFormValues;
  assigneeName: string | undefined;
  by: SavedBy;
  /**
   * Whether the person has Edit on the register. Without it they change only a sub-drawing that is
   * assigned to them, and it stays assigned to them.
   */
  mayEditRegister: boolean;
  /** Settings › Checks as read just now, for an edit that marks the drawing approved; else `null`. */
  checks: PmCheckLevels | null;
  /** 'YYYY-MM-DD' on the reader's calendar. */
  today: string;
}

export interface SavedDrawing {
  /** The item's record as stored now. */
  drawing: MdlDrawing;
  /** The drawing before and after, for the activity log. */
  before: DrawingFormValues;
  after: DrawingFormValues;
}

/** Saves an item's own drawing or one of its sub-drawings over whatever is stored now. */
export async function saveDrawing(input: SaveDrawingInput): Promise<SavedDrawing> {
  const { projectId, item, subId, by, mayEditRegister, checks } = input;
  /** The edit over the drawing as it is stored now, once it is known to be allowed. */
  const settle = (before: DrawingFormValues, isStored: boolean): DrawingFormValues => {
    const merged = isStored ? mergeDrawingEdit(input.opened, input.edited, before) : input.edited;
    const after = mayEditRegister ? merged : { ...merged, assignedToId: before.assignedToId };
    if (checks) refuseApproval(before, after, { checks, userId: by.id });
    return after;
  };
  return runTransaction(db, async (transaction) => {
    const stored = await readDrawing(transaction, projectId, item.id);
    const record = stored ?? localRecord(item, by);

    if (subId) {
      const subs = getMdlSubDrawings(stored);
      const current = subs.find((sub) => sub.id === subId);
      if (!current && !input.isNew) throw new Error(REMOVED);
      if (current && !canEditMdlSubDrawing(current, by.id, mayEditRegister)) throw new Error(HANDED_ON);
      const before = drawingFormValues(current);
      const after = settle(before, current !== undefined);
      const next = editedSubDrawing({
        id: subId,
        stored: current,
        values: after,
        // The name of the person the form shows, who may not be the one it stays assigned to.
        assigneeName: after.assignedToId === input.edited.assignedToId ? input.assigneeName : undefined,
        by,
        nowIso: new Date().toISOString(),
        today: input.today,
      });
      const subDrawings = current ? subs.map((sub) => (sub.id === subId ? next : sub)) : [...subs, next];
      if (stored) transaction.update(drawingRef(projectId, item.id), { subDrawings, updatedAt: serverTimestamp() });
      else transaction.set(drawingRef(projectId, item.id), { ...newDrawingRecord(item, by), subDrawings });
      return { drawing: { ...record, subDrawings }, before, after };
    }

    const before = drawingFormValues(stored);
    const after = settle(before, stored !== undefined);
    const own = { ...ownDrawingFields(stored, after), boqItemId: item.id, boqSlNo: item.slNo };
    // The sub-drawings are not in `own`, so saving the item can never touch them.
    if (stored) transaction.update(drawingRef(projectId, item.id), { ...own, updatedAt: serverTimestamp() });
    else transaction.set(drawingRef(projectId, item.id), { ...newDrawingRecord(item, by), ...own });
    return { drawing: { ...record, ...own }, before, after };
  });
}

/** Takes one sub-drawing off its item. Returns the item's record as stored now. */
export async function removeSubDrawing(projectId: string, itemId: string, subId: string): Promise<MdlDrawing> {
  return runTransaction(db, async (transaction) => {
    const stored = await readDrawing(transaction, projectId, itemId);
    if (!stored) throw new Error("This item has no drawing record any more. Reload the page.");
    const subDrawings = getMdlSubDrawings(stored).filter((sub) => sub.id !== subId);
    transaction.update(drawingRef(projectId, itemId), { subDrawings, updatedAt: serverTimestamp() });
    return { ...stored, subDrawings };
  });
}

export interface CollectedDrawing {
  /** The item's record as stored now. */
  drawing: MdlDrawing;
  /** The sub-drawing before and after, for the activity log. */
  before: MdlSubDrawing;
  after: MdlSubDrawing;
}

/** Records the vendor's copy of a sub-drawing. */
export async function collectDrawing({
  projectId,
  itemId,
  subId,
  values,
  by,
}: {
  projectId: string;
  itemId: string;
  subId: string;
  values: CollectionValues;
  by: SavedBy;
}): Promise<CollectedDrawing> {
  return runTransaction(db, async (transaction) => {
    const stored = await readDrawing(transaction, projectId, itemId);
    const subs = getMdlSubDrawings(stored);
    const before = subs.find((sub) => sub.id === subId);
    if (!stored || !before) throw new Error(REMOVED);
    // Saving would settle the request, so it takes the fresh copy itself.
    if (needsVendorFile(before) && !values.file) {
      throw new Error("Somebody asked the vendor for a fresh copy while this was open. Attach the new drawing, then save again.");
    }
    const after = collectedSubDrawing({ stored: before, values, by, nowIso: new Date().toISOString() });
    const subDrawings = subs.map((sub) => (sub.id === subId ? after : sub));
    transaction.update(drawingRef(projectId, itemId), { subDrawings, updatedAt: serverTimestamp() });
    return { drawing: { ...stored, subDrawings }, before, after };
  });
}

/* ── several at once ─────────────────────────────────────────────────────────── */

/** The most writes put in one batch; Firestore takes 500. */
const BATCH_SIZE = 400;

/**
 * Puts BOQ items on the drawing register, or takes them off. Each batch goes through whole or not at
 * all; when a later one fails the ids already written are returned, so the caller can say how far it got.
 */
export async function setItemsOnRegister(projectId: string, itemIds: readonly string[], onRegister: boolean): Promise<string[]> {
  const written: string[] = [];
  for (let from = 0; from < itemIds.length; from += BATCH_SIZE) {
    const part = itemIds.slice(from, from + BATCH_SIZE);
    const batch = writeBatch(db);
    for (const id of part) batch.update(doc(db, "projects", projectId, "boqItems", id), { MDL: onRegister ? "Yes" : "No" });
    try {
      await batch.commit();
    } catch (error) {
      if (!written.length) throw error;
      console.error("Only part of the BOQ items were updated:", error);
      return written;
    }
    written.push(...part);
  }
  return written;
}

/** The drawings of one item a bulk change is for: sub-drawing ids, and whether its own drawing too. */
export interface BulkItem {
  item: DrawingItemRef;
  subIds: string[];
  own: boolean;
}

export interface BulkResult {
  /** The records that changed, as stored now. */
  drawings: MdlDrawing[];
  /** How many drawings were changed. */
  changed: number;
  /** Items the change did not reach, and why. */
  failed: { itemId: string; drawings: number; error: unknown }[];
}

/** How many items are written at a time: enough to be quick, few enough for a site's connection. */
const BULK_AT_ONCE = 6;

/** Makes one change to many drawings, item by item. An item that fails does not stop the others. */
export async function changeDrawings({
  projectId,
  items,
  change,
  by,
  onProgress,
}: {
  projectId: string;
  items: readonly BulkItem[];
  change: BulkDrawingChange;
  by: SavedBy;
  onProgress?: (itemsDone: number) => void;
}): Promise<BulkResult> {
  const result: BulkResult = { drawings: [], changed: 0, failed: [] };
  let done = 0;

  const changeItem = async ({ item, subIds, own }: BulkItem) => {
    try {
      const outcome = await runTransaction(db, async (transaction) => {
        const stored = await readDrawing(transaction, projectId, item.id);
        const record = stored ?? localRecord(item, by);
        const nowIso = new Date().toISOString();
        const chosen = new Set(subIds);
        let changed = 0;
        const subDrawings = getMdlSubDrawings(stored).map((sub) => {
          if (!chosen.has(sub.id)) return sub;
          changed += 1;
          return bulkEditedSubDrawing(sub, change, by, nowIso);
        });
        const dates = {
          ...(change.plannedStartDate ? { plannedStartDate: change.plannedStartDate } : {}),
          ...(change.plannedEndDate ? { plannedEndDate: change.plannedEndDate } : {}),
        };
        const ownDates = own && Object.keys(dates).length ? dates : {};
        if (own && Object.keys(ownDates).length) changed += 1;
        if (changed) {
          if (stored) {
            transaction.update(drawingRef(projectId, item.id), { ...ownDates, subDrawings, updatedAt: serverTimestamp() });
          } else {
            transaction.set(drawingRef(projectId, item.id), { ...newDrawingRecord(item, by), ...ownDates });
          }
        }
        return { drawing: { ...record, ...ownDates, subDrawings }, changed };
      });
      if (outcome.changed) result.drawings.push(outcome.drawing);
      result.changed += outcome.changed;
    } catch (error) {
      result.failed.push({ itemId: item.id, drawings: subIds.length + (own ? 1 : 0), error });
    } finally {
      done += 1;
      onProgress?.(done);
    }
  };

  for (let from = 0; from < items.length; from += BULK_AT_ONCE) {
    await Promise.all(items.slice(from, from + BULK_AT_ONCE).map(changeItem));
  }
  return result;
}

/* ── the project's documents ─────────────────────────────────────────────────── */

export interface DocumentLibrary {
  project: DrawingProject;
  /** Newest first. */
  documents: ProjectManagementDocument[];
}

export async function loadDocumentLibrary(mappingId: string): Promise<DocumentLibrary> {
  const [project, snapshot] = await Promise.all([
    loadDrawingProject(mappingId),
    getDocsFromServer(query(collection(db, DOCUMENT_COLLECTION), where("projectMappingId", "==", mappingId))),
  ]);
  const time = (entry: ProjectManagementDocument) => entry.uploadedAt?.toMillis?.() ?? 0;
  return {
    project,
    documents: snapshot.docs
      .map((entry) => ({ ...entry.data(), id: entry.id }) as ProjectManagementDocument)
      .sort((a, b) => time(b) - time(a)),
  };
}

// What a document can be linked to is read when somebody links one, not with the list.

export async function loadBoqTargets(projectId: string): Promise<LinkTarget[]> {
  const items = await getDocsFromServer(collection(db, "projects", projectId, "boqItems"));
  return boqTargets(items.docs.map((entry) => ({ ...entry.data(), id: entry.id })));
}

export async function loadIndentTargets(projectId: string): Promise<LinkTarget[]> {
  const indents = await getDocsFromServer(collection(db, "projects", projectId, "indents"));
  return indentTargets(indents.docs.map((entry) => ({ indentNumber: entry.data().indentNumber, id: entry.id })));
}

/** Where a document's file is kept. `place` tells two files of one name, sent together, apart. */
export const documentFilePath = (projectId: string, category: string, fileName: string, place: number): string => {
  const folder = category.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
  return `project-management/documents/${projectId}/${folder}/${Date.now()}-${place + 1}-${storageFileName(fileName)}`;
};

/** Records uploaded files as documents of the project: all of them, or none when it fails. */
export async function addProjectDocuments({
  project,
  category,
  values,
  files,
  by,
}: {
  project: DrawingProject;
  category: DocumentCategory;
  values: DocumentFormValues;
  files: readonly { file: File; stored: UploadedFile }[];
  by: SavedBy;
}): Promise<ProjectManagementDocument[]> {
  const batch = writeBatch(db);
  const added = files.map(({ file, stored }) => {
    const target = doc(collection(db, DOCUMENT_COLLECTION));
    const record = {
      projectMappingId: project.id,
      projectManagementProjectName: project.projectName,
      globalProjectId: project.globalProjectId,
      globalProjectName: project.globalProjectName,
      category,
      linkedType: values.target ? values.linkedType : ("None" as const),
      linkedId: values.target?.id ?? "",
      linkedLabel: values.target?.label ?? "",
      fileName: stored.fileName,
      fileUrl: stored.fileUrl,
      storagePath: stored.filePath,
      mimeType: file.type || "application/octet-stream",
      fileSize: file.size,
      remarks: values.remarks.trim(),
      uploadedBy: by.id,
      uploadedByName: by.name ?? "",
    };
    batch.set(target, { ...record, uploadedAt: serverTimestamp() });
    return { ...record, id: target.id, uploadedAt: Timestamp.now() };
  });
  await batch.commit();
  return added;
}

/**
 * Deletes a document: its record, then its file. In that order, so a delete that is refused leaves
 * both, and never a row whose file has gone.
 */
export async function deleteProjectDocument(record: Pick<ProjectManagementDocument, "id" | "storagePath">): Promise<void> {
  await deleteDoc(doc(db, DOCUMENT_COLLECTION, record.id));
  if (record.storagePath) await removeFiles([record.storagePath]);
}
