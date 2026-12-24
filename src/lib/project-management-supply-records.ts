/**
 * One supply document on its own — reading it for its printed copy — and the writes on it that move
 * no quantity: the files kept with it, closing an observation recorded against one of its lines, and
 * the date a certificate is valid until. Everything that does move quantity is in
 * `project-management-supply-service.ts`.
 */

import {
  arrayUnion,
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  where,
} from "firebase/firestore";
import { getDownloadURL, ref, uploadBytesResumable } from "firebase/storage";
import { db } from "@/lib/firebase";
import { storage } from "@/lib/firebase-storage";
import { runTransaction, updateDoc } from "@/lib/firestore-safe-writes";
import { storageFileName } from "@/lib/project-management-mdl-files";
import {
  settleSupplyDocs,
  supplyStage,
  type SupplyDoc,
  type SupplyDocItem,
  type SupplyLedgerStage,
  type SupplyValidityChange,
} from "@/lib/project-management-supply-ledger";
import { sortSupplyItems, type SupplyAttachment } from "@/lib/project-management-supply-register";
import {
  requireConnection,
  syncGatesAfterSave,
  type SupplyActor,
} from "@/lib/project-management-supply-service";

export interface SupplyDocumentCopy {
  doc: SupplyDoc;
  items: SupplyDocItem[];
  /** BOQ item id → its serial number in the contract's BOQ, which is what the client knows it by. */
  boqSlNoByBoqItemId: Map<string, string>;
}

/** One document with its lines, or null when it is no longer there. */
export async function loadSupplyDocument({
  globalProjectId,
  stage,
  docId,
}: {
  globalProjectId: string;
  stage: SupplyLedgerStage;
  docId: string;
}): Promise<SupplyDocumentCopy | null> {
  const { headerCollection, itemCollection } = supplyStage(stage);
  const [header, lines] = await Promise.all([
    getDoc(doc(db, "projects", globalProjectId, headerCollection, docId)),
    getDocs(
      query(collection(db, "projects", globalProjectId, itemCollection), where("docId", "==", docId)),
    ),
  ]);
  if (!header.exists()) return null;
  // Offline, a query answers from the device with an empty list; a sheet with no lines on it is worse
  // than none.
  if (lines.metadata.fromCache) {
    throw new Error("The server could not be reached. Check the internet, then try again.");
  }

  const items = lines.docs.map(
    (entry) => ({ id: entry.id, stage, ...entry.data() }) as SupplyDocItem,
  );
  // Only the BOQ items on this document: the whole BOQ runs to hundreds.
  const boqItemIds = [...new Set(items.map((item) => item.boqItemId ?? "").filter(Boolean))];
  const boqItems = await Promise.all(
    boqItemIds.map((id) => getDoc(doc(db, "projects", globalProjectId, "boqItems", id))),
  );
  const [settled] = settleSupplyDocs([{ id: header.id, stage, ...header.data() } as SupplyDoc], items);
  return {
    doc: settled,
    items: sortSupplyItems(items),
    boqSlNoByBoqItemId: new Map(
      boqItems.map((entry) => [
        entry.id,
        String(entry.data()?.["BOQ SL No"] ?? entry.data()?.["SL. No."] ?? "").trim(),
      ]),
    ),
  };
}

/** Puts one file in Storage. It is on no document yet: the caller stores what this returns. */
export async function uploadSupplyFile({
  globalProjectId,
  stage,
  file,
  actor,
  onProgress,
}: {
  globalProjectId: string;
  stage: SupplyLedgerStage;
  file: File;
  actor: SupplyActor;
  /** 0 to 100. */
  onProgress?: (percent: number) => void;
}): Promise<SupplyAttachment> {
  // Offline, an upload is tried again for ten minutes before it fails.
  requireConnection();
  // Two files may carry the same name; the prefix keeps them apart.
  const unique = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const storagePath = `project-management/supply/${globalProjectId}/${stage}/${unique}-${storageFileName(file.name)}`;
  const type = file.type || "application/octet-stream";
  const task = uploadBytesResumable(ref(storage, storagePath), file, { contentType: type });

  return new Promise((resolve, reject) => {
    task.on(
      "state_changed",
      ({ bytesTransferred, totalBytes }) =>
        onProgress?.(totalBytes > 0 ? Math.round((bytesTransferred / totalBytes) * 100) : 0),
      reject,
      () => {
        getDownloadURL(task.snapshot.ref)
          .then((url) =>
            resolve({
              name: file.name,
              url,
              storagePath,
              size: file.size,
              type,
              uploadedAt: new Date().toISOString(),
              uploadedBy: actor.id,
              uploadedByName: actor.name,
            }),
          )
          .catch(reject);
      },
    );
  });
}

/** Adds files to a document that already exists, whatever its status. */
export async function attachSupplyFiles({
  globalProjectId,
  stage,
  docId,
  attachments,
  actor,
}: {
  globalProjectId: string;
  stage: SupplyLedgerStage;
  docId: string;
  attachments: readonly SupplyAttachment[];
  actor: SupplyActor;
}): Promise<void> {
  requireConnection();
  await updateDoc(doc(db, "projects", globalProjectId, supplyStage(stage).headerCollection, docId), {
    // A union, so files added by two people at once are both kept.
    attachments: arrayUnion(...attachments),
    updatedAt: serverTimestamp(),
    updatedBy: actor.id,
    updatedByName: actor.name,
  });
}

/** Marks one observation closed, keeping who closed it, when, and what was done about it. */
export async function closeSupplyObservation({
  globalProjectId,
  stage,
  itemId,
  punchId,
  closedDate,
  remark,
  actor,
}: {
  globalProjectId: string;
  stage: SupplyLedgerStage;
  itemId: string;
  punchId: string;
  closedDate: string;
  remark?: string;
  actor: SupplyActor;
}): Promise<void> {
  requireConnection();
  const itemRef = doc(db, "projects", globalProjectId, supplyStage(stage).itemCollection, itemId);
  await runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(itemRef);
    const observations = (snapshot.data() as SupplyDocItem | undefined)?.observations ?? [];
    const target = observations.find((entry) => entry.punchId === punchId);
    if (!target) throw new Error("This observation is no longer there. Reload the page and look again.");
    if (target.closed) throw new Error("This observation has already been closed.");
    transaction.update(itemRef, {
      observations: observations.map((entry) =>
        entry.punchId === punchId
          ? {
              ...entry,
              closed: true,
              closedDate,
              closedBy: actor.id,
              closedByName: actor.name,
              ...(remark?.trim() ? { closingRemark: remark.trim() } : {}),
            }
          : entry,
      ),
      updatedAt: serverTimestamp(),
      updatedBy: actor.id,
      updatedByName: actor.name,
    });
  });
  // The BOQ item's own MVAC record carries the observations as well, and an open critical one holds
  // it. The other stages' records say nothing of them.
  if (stage === "mvac") await syncGatesAfterSave(globalProjectId, stage);
}

/** Moves the date an MDCC is valid until, keeping the date it had, who moved it, and why. */
export async function changeMdccValidity({
  globalProjectId,
  docId,
  shownStatus,
  validUntil,
  remark,
  actor,
}: {
  globalProjectId: string;
  docId: string;
  /** The status on the register, which reads an older half-cleared MDCC as completed. */
  shownStatus: SupplyDoc["status"];
  validUntil: string;
  remark: string;
  actor: SupplyActor;
}): Promise<void> {
  requireConnection();
  const headerRef = doc(db, "projects", globalProjectId, supplyStage("mdcc").headerCollection, docId);
  await runTransaction(db, async (transaction) => {
    const header = (await transaction.get(headerRef)).data() as SupplyDoc | undefined;
    if (!header) throw new Error("This MDCC is no longer there. Reload the page and look again.");
    if (header.status === "Draft") throw new Error("This MDCC is still a draft. Edit the draft instead.");
    if (header.status === "Cancelled" && shownStatus !== "Completed") {
      throw new Error("This MDCC has been cancelled in the meantime.");
    }
    const change: SupplyValidityChange = {
      from: String(header.meta?.validUntil ?? ""),
      to: validUntil,
      remark: remark.trim(),
      at: new Date().toISOString(),
      by: actor.id,
      byName: actor.name,
    };
    transaction.update(headerRef, {
      "meta.validUntil": validUntil,
      validityChanges: [...(header.validityChanges ?? []), change],
      updatedAt: serverTimestamp(),
      updatedBy: actor.id,
      updatedByName: actor.name,
    });
  });
}
