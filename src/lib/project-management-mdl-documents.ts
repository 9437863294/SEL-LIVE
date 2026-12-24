/**
 * The project's document library as pure functions: the filters and the sorting over its files, what
 * a document can be linked to, what has to be filled in to add some, and the list as a workbook.
 *
 * A category is the folder a document is filed under, so the page shows it as a view and it is not
 * one of the filters here. Nothing in this file reads or writes.
 */

import type { DocumentCategory, DocumentLinkType, ProjectManagementDocument } from "./project-management-documents.ts";
import {
  FILE_FAMILY_LABEL,
  fileExtension,
  fileFamily,
  type FileFamily,
} from "./project-management-mdl-files.ts";
import { collator, hasWords, sheetDate, sortedBy } from "./project-management-mdl-register.ts";
import type { FieldMessage } from "./project-management-mdl-save.ts";
import type { ExcelColumn } from "./report-excel.ts";

const text = (value: unknown): string => String(value ?? "").trim();

/* ── a document's own facts ──────────────────────────────────────────────────── */

const addedAt = ({ uploadedAt }: Pick<ProjectManagementDocument, "uploadedAt">): Date | null => {
  const date = uploadedAt?.toDate?.();
  return date && !Number.isNaN(date.getTime()) ? date : null;
};

/** The day it was added as 'YYYY-MM-DD' on the reader's calendar; "" when its record does not say. */
export function uploadedOn(entry: Pick<ProjectManagementDocument, "uploadedAt">): string {
  const date = addedAt(entry);
  const two = (value: number) => String(value).padStart(2, "0");
  return date ? `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}` : "";
}

export const linkTypeOf = (entry: Pick<ProjectManagementDocument, "linkedType">): DocumentLinkType => entry.linkedType || "None";

export const LINK_LABEL: Record<DocumentLinkType, string> = {
  None: "Not linked",
  "BOQ Item": "BOQ item",
  Indent: "Indent",
};

/* ── filters ─────────────────────────────────────────────────────────────────── */

/** "" means any. */
export interface DocumentFilters {
  q: string;
  family: FileFamily | "";
  linkedType: DocumentLinkType | "";
  /** A user id. */
  uploadedBy: string;
}

export const NO_DOCUMENT_FILTERS: DocumentFilters = { q: "", family: "", linkedType: "", uploadedBy: "" };

export const documentMatches = (entry: ProjectManagementDocument, filters: DocumentFilters): boolean =>
  (!filters.family || fileFamily(entry.fileName) === filters.family) &&
  (!filters.linkedType || linkTypeOf(entry) === filters.linkedType) &&
  (!filters.uploadedBy || entry.uploadedBy === filters.uploadedBy) &&
  hasWords([entry.fileName, entry.category, entry.linkedLabel, entry.remarks, entry.uploadedByName].join(" "), filters.q);

export interface DocumentOptions {
  families: FileFamily[];
  linkedTypes: DocumentLinkType[];
  uploaders: { id: string; name: string }[];
}

/** What each filter can be set to, from the documents themselves. Give them newest first. */
export function documentOptions(documents: readonly ProjectManagementDocument[]): DocumentOptions {
  const families = new Set(documents.map((entry) => fileFamily(entry.fileName)));
  const linkedTypes = new Set(documents.map(linkTypeOf));
  const people = new Map<string, string>();
  for (const { uploadedBy, uploadedByName } of documents) {
    if (uploadedBy && !people.get(uploadedBy)) people.set(uploadedBy, text(uploadedByName));
  }
  return {
    families: (Object.keys(FILE_FAMILY_LABEL) as FileFamily[]).filter((family) => families.has(family)),
    linkedTypes: (Object.keys(LINK_LABEL) as DocumentLinkType[]).filter((type) => linkedTypes.has(type)),
    uploaders: [...people]
      .map(([id, name]) => ({ id, name: name || "Name not recorded" }))
      .sort((a, b) => collator.compare(a.name, b.name)),
  };
}

/* ── sorting ─────────────────────────────────────────────────────────────────── */

/** `newest` is the library's own order. */
export type DocumentSortKey = "newest" | "uploaded" | "name" | "category" | "type" | "size" | "link" | "uploader";

export const DOCUMENT_SORTS: { key: Exclude<DocumentSortKey, "newest">; label: string }[] = [
  { key: "uploaded", label: "Uploaded on" },
  { key: "name", label: "File name" },
  { key: "category", label: "Category" },
  { key: "type", label: "Type" },
  { key: "size", label: "Size" },
  { key: "link", label: "Linked to" },
  { key: "uploader", label: "Uploaded by" },
];

const SORT_VALUE: Record<
  Exclude<DocumentSortKey, "newest">,
  (entry: ProjectManagementDocument) => string | number | null
> = {
  uploaded: (entry) => addedAt(entry)?.getTime() ?? null,
  name: (entry) => entry.fileName || null,
  category: (entry) => entry.category || null,
  type: (entry) => fileExtension(entry.fileName) || null,
  size: (entry) => (entry.fileSize > 0 ? entry.fileSize : null),
  link: (entry) => entry.linkedLabel || null,
  uploader: (entry) => entry.uploadedByName || null,
};

/** Documents given newest first, in the order asked for. */
export const sortDocuments = (
  documents: readonly ProjectManagementDocument[],
  key: DocumentSortKey,
  direction: "asc" | "desc",
): ProjectManagementDocument[] => (key === "newest" ? [...documents] : sortedBy(documents, SORT_VALUE[key], direction));

/* ── what a document can be linked to ────────────────────────────────────────── */

export interface LinkTarget {
  id: string;
  /** What the document's record keeps, so a list can name the item or indent without reading it. */
  label: string;
  /** What a search looks in. */
  words: string;
}

/** The project's BOQ as things to link to, in the order of its serial numbers. */
export const boqTargets = (items: readonly { id: string; [field: string]: unknown }[]): LinkTarget[] =>
  items
    .map((item) => {
      const slNo = text(item["BOQ SL No"] ?? item["SL. No."]);
      const description = text(item.Description);
      return {
        slNo,
        target: {
          id: item.id,
          label: [slNo, description].filter(Boolean).join(" — ") || "Untitled item",
          words: [slNo, item["ERP SL NO"], description, item["Scope 1"], item["Scope 2"]].map(text).join(" "),
        },
      };
    })
    .sort((a, b) => collator.compare(a.slNo, b.slNo))
    .map(({ target }) => target);

/** The project's indents as things to link to, the latest number first. */
export const indentTargets = (indents: readonly { id: string; indentNumber?: unknown }[]): LinkTarget[] =>
  indents
    .map((indent) => {
      const label = text(indent.indentNumber) || indent.id;
      return { id: indent.id, label, words: label };
    })
    .sort((a, b) => collator.compare(b.label, a.label));

/* ── adding documents ────────────────────────────────────────────────────────── */

export interface DocumentFormValues {
  /** "" until one is chosen. */
  category: DocumentCategory | "";
  linkedType: DocumentLinkType;
  /** The item or indent chosen; `null` until one is, and while the document is linked to nothing. */
  target: Pick<LinkTarget, "id" | "label"> | null;
  remarks: string;
}

/** What stops documents from being added, in the order of the form. */
export function documentProblems(values: DocumentFormValues, fileCount: number): FieldMessage[] {
  const problems: FieldMessage[] = [];
  if (!fileCount) problems.push({ field: "files", message: "Choose at least one file." });
  if (!values.category) problems.push({ field: "category", message: "Choose the category to file it under." });
  if (values.linkedType !== "None" && !values.target) {
    problems.push({
      field: "target",
      message: values.linkedType === "Indent" ? "Choose the indent it belongs to." : "Choose the BOQ item it belongs to.",
    });
  }
  return problems;
}

/** File names as they are compared, so "GA Drawing.PDF" and "ga drawing.pdf" are one name. */
export const nameKey = (fileName: string): string => text(fileName).toLowerCase();

/* ── the list as a workbook ──────────────────────────────────────────────────── */

/** One row a document. The link to the file is left out: whoever has it can open the file without signing in. */
export function documentSheet(documents: readonly ProjectManagementDocument[]): {
  columns: ExcelColumn[];
  rows: Record<string, unknown>[];
} {
  return {
    columns: [
      { header: "File", key: "file", width: 46 },
      { header: "Category", key: "category", width: 20 },
      { header: "Type", key: "type", width: 9 },
      { header: "Size (KB)", key: "size", width: 12, numFmt: "#,##0" },
      { header: "Linked to", key: "linkedTo", width: 12 },
      { header: "Item or indent", key: "link", width: 50 },
      { header: "Remarks", key: "remarks", width: 40 },
      { header: "Uploaded by", key: "by", width: 26 },
      { header: "Uploaded on", key: "on", width: 13, numFmt: "dd.mm.yyyy" },
    ],
    rows: documents.map((entry) => {
      const type = linkTypeOf(entry);
      return {
        file: entry.fileName,
        category: entry.category,
        type: fileExtension(entry.fileName).toUpperCase(),
        size: entry.fileSize > 0 ? Math.max(1, Math.round(entry.fileSize / 1024)) : null,
        linkedTo: type === "None" ? "" : LINK_LABEL[type],
        link: entry.linkedLabel ?? "",
        remarks: entry.remarks ?? "",
        by: entry.uploadedByName ?? "",
        on: sheetDate(uploadedOn(entry)),
      };
    }),
  };
}
