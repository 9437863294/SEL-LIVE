"use client";

/** Storing a fixed deposit's papers, and recording them on it. */

import { addDoc, collection, Timestamp, updateDoc, doc } from "firebase/firestore";
import { getDownloadURL, ref, uploadBytes } from "firebase/storage";
import { db } from "@/lib/firebase";
import { storage } from "@/lib/firebase-storage";
import {
  FD_COLLECTIONS,
  FD_PERMISSION_MODULE,
  fdStatusLabel,
} from "@/lib/fixed-deposit";
import type { FDActor } from "@/lib/fixed-deposit-service";

export async function uploadFDDocument(
  fdId: string,
  documentType: string,
  file: File,
  actor: FDActor,
) {
  const safeName = file.name.replace(/[^A-Za-z0-9._-]/g, "_");
  const storagePath = `organizations/${actor.organizationId}/fixed-deposits/${fdId}/${documentType}/${Date.now()}-${safeName}`;
  const target = ref(storage, storagePath);
  await uploadBytes(target, file);
  const fileUrl = await getDownloadURL(target);
  const now = Timestamp.now();
  await addDoc(collection(db, FD_COLLECTIONS.documents), {
    organizationId: actor.organizationId,
    module: FD_PERMISSION_MODULE,
    fdId,
    documentType,
    fileName: file.name,
    fileUrl,
    storagePath,
    version: 1,
    status: "ACTIVE",
    uploadedBy: actor.userId,
    uploadedByName: actor.userName,
    uploadedAt: now,
  });
  await addDoc(collection(db, FD_COLLECTIONS.audit), {
    organizationId: actor.organizationId,
    module: FD_PERMISSION_MODULE,
    recordType: "DOCUMENT",
    recordId: fdId,
    fdId,
    action: "DOCUMENT_UPLOADED",
    summary: `${fdStatusLabel(documentType)} added: ${file.name}`,
    userId: actor.userId,
    userName: actor.userName,
    userRole: actor.role || "",
    page: `/fixed-deposit/${fdId}`,
    createdAt: now,
  });
}
export const archiveFDDocument = (id: string, actor: FDActor) =>
  updateDoc(doc(db, FD_COLLECTIONS.documents, id), {
    status: "ARCHIVED",
    archivedBy: actor.userId,
    archivedByName: actor.userName,
    archivedAt: Timestamp.now(),
  });
