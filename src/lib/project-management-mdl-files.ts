/**
 * What may be uploaded as a drawing or a project document, how a stored file is described on
 * screen (its type, its size, whether the browser can show it), and what to say when an upload or a
 * save does not go through.
 *
 * Pure — the MDL, Drawing and Documents screens share it, and it is tested without a browser.
 * Storage itself accepts anything from a signed-in user, so these checks are what keeps an empty
 * file, a program or a 2 GB archive out of the register.
 */

import { failureMessage } from "./project-management-supply-messages.ts";

export type UploadKind = "drawing" | "document";

/** The largest single file, in megabytes. A full A0 drawing set in one PDF stays well under it. */
export const UPLOAD_LIMIT_MB: Record<UploadKind, number> = { drawing: 100, document: 200 };

/** Drawings: PDF, CAD and image formats, and a ZIP for a set issued together. */
const DRAWING_TYPES = ["pdf", "dwg", "dxf", "dwf", "dgn", "png", "jpg", "jpeg", "webp", "tif", "tiff", "zip"];

/** Programs and scripts. A project document may be anything else, as it always could. */
const PROGRAM_TYPES = [
  "exe", "msi", "bat", "cmd", "com", "scr", "pif", "ps1", "vbs", "vbe", "js", "jse", "wsf", "hta", "jar", "apk", "sh", "dll", "reg", "lnk",
];

/** "Drawing.PDF" → "pdf"; "" when the name has none. */
export function fileExtension(name: string | null | undefined): string {
  const text = String(name ?? "").trim();
  const dot = text.lastIndexOf(".");
  return dot > 0 && dot < text.length - 1 ? text.slice(dot + 1).toLowerCase() : "";
}

/** The `accept` attribute of a file input; nothing for documents, where any type may be picked. */
export const acceptedTypes = (kind: UploadKind): string | undefined =>
  kind === "drawing" ? DRAWING_TYPES.map((type) => `.${type}`).join(",") : undefined;

/** The one-line hint shown under a file input. */
export const uploadHint = (kind: UploadKind): string =>
  kind === "drawing"
    ? `PDF, DWG, DXF, image or ZIP, up to ${UPLOAD_LIMIT_MB.drawing} MB`
    : `Any file except a program, up to ${UPLOAD_LIMIT_MB.document} MB`;

/** What is wrong with a file somebody picked, in words that say what to do; `null` when it is fine. */
export function uploadProblem(file: { name: string; size: number }, kind: UploadKind): string | null {
  const extension = fileExtension(file.name);
  if (kind === "drawing" && !DRAWING_TYPES.includes(extension)) {
    return `${extension ? `A .${extension} file` : "A file without a type"} is not a drawing. Use a PDF, DWG, DXF, an image or a ZIP.`;
  }
  if (PROGRAM_TYPES.includes(extension)) {
    return `A .${extension} file is a program and cannot be stored here.`;
  }
  if (file.size <= 0) return "This file is empty. Check it opens on your computer, then choose it again.";
  if (file.size > UPLOAD_LIMIT_MB[kind] * 1024 * 1024) {
    return `This file is ${formatFileSize(file.size)}. The limit is ${UPLOAD_LIMIT_MB[kind]} MB: split it or save a smaller copy.`;
  }
  return null;
}

/** The most files sent in one go. */
export const MAX_FILES = 50;

export interface AddedFiles<F> {
  files: F[];
  /** Files that may not be uploaded, each with its reason. */
  refused: { name: string; reason: string }[];
  /** How many were left out because there were too many. */
  left: number;
}

/** Adds the files somebody picked to the ones already chosen: each once, and only what may be uploaded. */
export function addFiles<F extends { name: string; size: number; lastModified?: number }>(
  chosen: readonly F[],
  picked: readonly F[],
  kind: UploadKind,
): AddedFiles<F> {
  const files = [...chosen];
  const refused: AddedFiles<F>["refused"] = [];
  let left = 0;
  for (const file of picked) {
    const reason = uploadProblem(file, kind);
    if (reason) {
      refused.push({ name: file.name, reason });
    } else if (
      files.some(
        (entry) => entry.name === file.name && entry.size === file.size && entry.lastModified === file.lastModified,
      )
    ) {
      continue;
    } else if (files.length < MAX_FILES) {
      files.push(file);
    } else {
      left += 1;
    }
  }
  return { files, refused, left };
}

/** A name safe in a Storage path, cut to a length every tool accepts with its type kept. */
export function storageFileName(name: string): string {
  const safe = name.replace(/[^A-Za-z0-9._-]/g, "_");
  if (safe.length <= 120) return safe;
  const extension = fileExtension(safe).slice(0, 20);
  return extension ? `${safe.slice(0, 119 - extension.length)}.${extension}` : safe.slice(0, 120);
}

/** 1536 → "1.5 KB". A missing or impossible size reads "—", never "NaN". */
export function formatFileSize(bytes: number | null | undefined): string {
  if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes <= 0) return "—";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export type FileFamily = "pdf" | "image" | "cad" | "sheet" | "text" | "archive" | "other";

const FAMILY_TYPES: Record<Exclude<FileFamily, "other">, string[]> = {
  pdf: ["pdf"],
  image: ["png", "jpg", "jpeg", "webp", "gif", "bmp", "tif", "tiff", "heic"],
  cad: ["dwg", "dxf", "dwf", "dgn", "step", "stp"],
  sheet: ["xls", "xlsx", "xlsm", "xlsb", "csv", "ods"],
  text: ["doc", "docx", "odt", "rtf", "txt"],
  archive: ["zip", "rar", "7z"],
};
const FAMILIES = new Map(
  (Object.keys(FAMILY_TYPES) as Exclude<FileFamily, "other">[]).flatMap((family) =>
    FAMILY_TYPES[family].map((type) => [type, family] as const),
  ),
);

export const fileFamily = (name: string | null | undefined): FileFamily => FAMILIES.get(fileExtension(name)) ?? "other";

export const FILE_FAMILY_LABEL: Record<FileFamily, string> = {
  pdf: "PDF",
  image: "Images",
  cad: "CAD drawings",
  sheet: "Spreadsheets",
  text: "Word and text",
  archive: "ZIP archives",
  other: "Other files",
};

/** The type as a column shows it: "PDF", "DWG", "XLSX"; "—" when the name says nothing. */
export const fileTypeLabel = (name: string | null | undefined): string => fileExtension(name).toUpperCase() || "—";

/** Images a browser draws itself. TIFF and HEIC are images it cannot. */
const SHOWN_IMAGES = new Set(["png", "jpg", "jpeg", "webp", "gif", "bmp"]);

/** Whether the file can be shown inside the app, and how. `null` means it has to be downloaded. */
export function previewKind(name: string | null | undefined): "pdf" | "image" | null {
  const extension = fileExtension(name);
  if (extension === "pdf") return "pdf";
  return SHOWN_IMAGES.has(extension) ? "image" : null;
}

/* ── when it does not go through ─────────────────────────────────────────────── */

const STORAGE_ERRORS: Readonly<Record<string, string>> = {
  "storage/canceled": "The upload was cancelled.",
  "storage/unauthorized": "Your account is not allowed to use the file store. Ask an administrator to give you access.",
  "storage/unauthenticated": "You have been signed out. Sign in again, then retry.",
  "storage/retry-limit-exceeded": "The connection is too slow or dropped, so the file did not get through. Check the internet, then try again.",
  "storage/quota-exceeded": "The file store is full. Tell an administrator.",
  "storage/object-not-found": "The file is missing from the file store.",
};

const codeOf = (error: unknown): string => String((error as { code?: unknown } | null | undefined)?.code ?? "");

/** Whether an error is the person's own Cancel, which needs no alarm. */
export const isUploadCancelled = (error: unknown): boolean => codeOf(error) === "storage/canceled";

/** What to tell somebody when an upload or a save failed; `fallback` when the error says nothing useful. */
export const saveFailure = (error: unknown, fallback: string): string =>
  STORAGE_ERRORS[codeOf(error)] ?? failureMessage(error, fallback);
