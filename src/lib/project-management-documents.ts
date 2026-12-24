"use client";

import type { Timestamp } from "firebase/firestore";

/**
 * The document vault — the blueprint's D3 principle ("documents are first-class objects, not
 * loose attachments"). A single flat collection rather than nesting under BOQ items/indents/etc.
 * so one query can build a per-project vault view; `linkedType`/`linkedId`/`linkedLabel` are what
 * tie a file back to a specific BOQ item or indent when the uploader chooses to link it.
 */
export const DOCUMENT_COLLECTION = "projectManagementDocuments";
export const DOCUMENT_PERMISSION_RESOURCE = "Project Management.Documents";

export const DOCUMENT_CATEGORIES = [
  "Drawing",
  "QC Certificate",
  "Inspection Report",
  "Dispatch Document",
  "Approval",
  "Other",
] as const;

export type DocumentCategory = (typeof DOCUMENT_CATEGORIES)[number];

export const DOCUMENT_LINK_TYPES = ["None", "BOQ Item", "Indent"] as const;

export type DocumentLinkType = (typeof DOCUMENT_LINK_TYPES)[number];

export interface ProjectManagementDocument {
  id: string;
  projectMappingId: string;
  projectManagementProjectName: string;
  globalProjectId: string;
  globalProjectName: string;
  category: DocumentCategory;
  linkedType: DocumentLinkType;
  linkedId: string;
  linkedLabel: string;
  fileName: string;
  fileUrl: string;
  storagePath: string;
  mimeType: string;
  fileSize: number;
  remarks?: string;
  uploadedBy: string;
  uploadedByName: string;
  uploadedAt?: Timestamp;
}
