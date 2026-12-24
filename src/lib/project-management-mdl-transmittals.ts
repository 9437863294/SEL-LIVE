/**
 * Drawing transmittals as pure functions: the project's register of which drawings and documents went
 * out, to whom, at which revision, and who confirmed that they arrived.
 *
 * A transmittal says what was sent on a day, so its lines are copies: when the register moves on to
 * R2, the transmittal that took R1 to the client still says R1. Nothing in this file reads or writes.
 */

import { getMdlSubDrawings, holdsVendorReplacement, isMdlApproved, type MdlDrawing, type MdlOverallStatus } from "./mdl.ts";
import type { ProjectManagementDocument } from "./project-management-documents.ts";
import {
  collator,
  drawingCopies,
  hasWords,
  sheetDate,
  sortedBy,
  type CopyState,
  type RegisterItem,
  type RegisterUnit,
  type StoredFile,
} from "./project-management-mdl-register.ts";
import type { FieldMessage } from "./project-management-mdl-save.ts";
import { dayNumber } from "./project-management-mdl-timeline.ts";
import type { ExcelColumn } from "./report-excel.ts";

/** Under `projects/{globalProjectId}`. Reading needs MDL › View, making and acknowledging MDL › Edit. */
export const TRANSMITTAL_COLLECTION = "drawingTransmittals";

export const TRANSMITTAL_PURPOSES = ["For approval", "For information", "For construction", "As built"] as const;
export type TransmittalPurpose = (typeof TRANSMITTAL_PURPOSES)[number];

export const RECIPIENT_TYPES = ["Client", "Vendor", "Other"] as const;
export type RecipientType = (typeof RECIPIENT_TYPES)[number];

export const SENT_VIA = ["E-mail", "Courier", "By hand", "Post", "Online portal", "Other"] as const;
export type SentVia = (typeof SENT_VIA)[number];

export const TRANSMITTAL_STATUSES = ["Sent", "Acknowledged"] as const;
export type TransmittalStatus = (typeof TRANSMITTAL_STATUSES)[number];

/* ── the record ──────────────────────────────────────────────────────────────── */

/** One drawing as it went out. Every field is text; "" where there is nothing. */
export interface TransmittalDrawing {
  /** The drawing's id on the register: the BOQ item's, or `item:sub` for a sub-drawing. */
  drawingId: string;
  itemId: string;
  /** "" for the item's own drawing. */
  subId: string;
  slNo: string;
  item: string;
  /** "" for the item's own drawing, which has only the item's name. */
  title: string;
  docNo: string;
  drawingNo: string;
  /** "R1", or "Vendor copy" for one that has not been submitted to the client. */
  revision: string;
  fileName: string;
  fileUrl: string;
  filePath: string;
}

/** One file of the project's document library as it went out. */
export interface TransmittalDocument {
  documentId: string;
  category: string;
  fileName: string;
  fileUrl: string;
  filePath: string;
}

/** What somebody fills in. "" means not chosen yet. */
export interface TransmittalValues {
  /** 'YYYY-MM-DD'. */
  transmittalDate: string;
  purpose: TransmittalPurpose | "";
  recipientType: RecipientType | "";
  recipientName: string;
  recipientEmail: string;
  sentVia: SentVia | "";
  remarks: string;
  drawings: TransmittalDrawing[];
  documents: TransmittalDocument[];
}

export interface DrawingTransmittal extends TransmittalValues {
  id: string;
  transmittalNo: string;
  status: TransmittalStatus;
  /** 'YYYY-MM-DD'; "" until it is acknowledged, as the three after it. */
  acknowledgedOn: string;
  /** Whoever confirmed it on the other side, as they were named. */
  acknowledgedBy: string;
  acknowledgementRemarks: string;
  /** Whoever recorded that here. */
  acknowledgementRecordedByName: string;
  createdByName: string;
  /** When it was recorded, in milliseconds; 0 when its record does not say. */
  createdTime: number;
}

const text = (value: unknown): string => (typeof value === "string" || typeof value === "number" ? String(value).trim() : "");
const list = (value: unknown): Record<string, unknown>[] =>
  Array.isArray(value) ? value.filter((entry) => typeof entry === "object" && entry !== null) : [];

const drawingOf = (line: Record<string, unknown>): TransmittalDrawing => ({
  drawingId: text(line.drawingId),
  itemId: text(line.itemId),
  subId: text(line.subId),
  slNo: text(line.slNo),
  item: text(line.item),
  title: text(line.title),
  docNo: text(line.docNo),
  drawingNo: text(line.drawingNo),
  revision: text(line.revision),
  fileName: text(line.fileName),
  fileUrl: text(line.fileUrl),
  filePath: text(line.filePath),
});

const documentOf = (line: Record<string, unknown>): TransmittalDocument => ({
  documentId: text(line.documentId),
  category: text(line.category),
  fileName: text(line.fileName),
  fileUrl: text(line.fileUrl),
  filePath: text(line.filePath),
});

/** A stored record with every field there, whatever it lacks. */
export function readTransmittal(id: string, data: Record<string, unknown>): DrawingTransmittal {
  const created = data.createdAt as { toMillis?: () => number } | null | undefined;
  return {
    id,
    transmittalNo: text(data.transmittalNo),
    transmittalDate: text(data.transmittalDate),
    purpose: text(data.purpose) as TransmittalPurpose | "",
    recipientType: text(data.recipientType) as RecipientType | "",
    recipientName: text(data.recipientName),
    recipientEmail: text(data.recipientEmail),
    sentVia: text(data.sentVia) as SentVia | "",
    remarks: text(data.remarks),
    drawings: list(data.drawings).map(drawingOf),
    documents: list(data.documents).map(documentOf),
    status: data.status === "Acknowledged" ? "Acknowledged" : "Sent",
    acknowledgedOn: text(data.acknowledgedOn),
    acknowledgedBy: text(data.acknowledgedBy),
    acknowledgementRemarks: text(data.acknowledgementRemarks),
    acknowledgementRecordedByName: text(data.acknowledgementRecordedByName),
    createdByName: text(data.createdByName),
    createdTime: created?.toMillis?.() ?? 0,
  };
}

/** Made from the day and the record's own id, as an RFQ's number is, so two people never get the same one. */
export const transmittalNumber = (date: string, id: string): string =>
  `TRM-${date.replace(/-/g, "")}-${id.slice(0, 5).toUpperCase()}`;

/** What a line is called: the drawing's title, or the item's name for its own drawing. */
export const lineLabel = (line: Pick<TransmittalDrawing, "title" | "item">): string =>
  line.title || line.item || "Untitled drawing";

/* ── what can be sent ────────────────────────────────────────────────────────── */

export interface CopyToSend {
  revision: string;
  state: CopyState;
  /** `null` when the round has no file on the register. */
  file: StoredFile | null;
}

/**
 * What goes out when a drawing is sent now: its newest round, or the vendor's copy while that is
 * newer than any round. `null` while there is neither.
 */
export function copyToSend(record: RegisterUnit["record"]): CopyToSend | null {
  const { rounds, vendor } = drawingCopies(record);
  // A superseded copy at the top would be one of the earlier ones, with nothing held now.
  const held = vendor[0]?.state === "superseded" ? undefined : vendor[0];
  const round = rounds.find((copy) => copy.file || copy.revision.submissionDate);
  if (round && !(held && record && holdsVendorReplacement(record))) {
    return { revision: round.round, state: round.state, file: round.file };
  }
  if (!held) return null;
  return { revision: held.number > 1 ? `Vendor copy ${held.number}` : "Vendor copy", state: held.state, file: held.file };
}

/** A BOQ description can run to pages, and a transmittal of many drawings has to fit in one record. */
const ITEM_LENGTH = 500;
const cut = (value: string): string => (value.length > ITEM_LENGTH ? `${value.slice(0, ITEM_LENGTH - 1).trimEnd()}…` : value);

type Place = Pick<TransmittalDrawing, "drawingId" | "itemId" | "subId" | "slNo" | "item">;

function lineFrom(place: Place, record: RegisterUnit["record"], title: string): TransmittalDrawing | null {
  const copy = copyToSend(record);
  if (!copy) return null;
  return {
    drawingId: place.drawingId,
    itemId: place.itemId,
    subId: place.subId,
    slNo: place.slNo,
    item: cut(place.item),
    title: text(title),
    docNo: text(record?.docNo),
    drawingNo: text(record?.drawingNo),
    revision: copy.revision,
    fileName: copy.file?.name ?? "",
    fileUrl: copy.file?.url ?? "",
    filePath: copy.file?.path ?? "",
  };
}

/** A drawing of the register that can go out, at the revision it is at now. */
export interface SendableDrawing {
  /** The drawing's id on the register. */
  id: string;
  line: TransmittalDrawing;
  state: CopyState;
  status: MdlOverallStatus;
  /** What a search looks in. */
  words: string;
}

/** The register's drawings that can be sent, in its order, and how many have nothing to send yet. */
export function sendableDrawings(items: readonly RegisterItem[]): { drawings: SendableDrawing[]; notYet: number } {
  const drawings: SendableDrawing[] = [];
  let notYet = 0;
  for (const unit of items.flatMap((entry) => entry.units)) {
    const place = {
      drawingId: unit.id,
      itemId: unit.row.item.id,
      subId: unit.sub?.id ?? "",
      slNo: unit.slNo,
      item: unit.item,
    };
    const copy = copyToSend(unit.record);
    const line = lineFrom(place, unit.record, unit.title);
    if (!copy || !line) {
      notYet += 1;
      continue;
    }
    drawings.push({
      id: unit.id,
      line,
      state: copy.state,
      status: unit.status,
      words: [
        unit.slNo,
        unit.item,
        unit.title,
        unit.docNo,
        unit.drawingNo,
        copy.revision,
        unit.scope1,
        unit.scope2,
        unit.category,
        ...unit.poNumbers,
        ...unit.vendorNames,
      ].join(" "),
    });
  }
  return { drawings, notYet };
}

/** What a document of the library is on a transmittal. */
export const documentLine = (entry: ProjectManagementDocument): TransmittalDocument => ({
  documentId: entry.id,
  category: text(entry.category),
  fileName: text(entry.fileName),
  fileUrl: text(entry.fileUrl),
  filePath: text(entry.storagePath),
});

const isSameCopy = (a: TransmittalDrawing, b: TransmittalDrawing): boolean =>
  a.revision === b.revision && a.fileUrl === b.fileUrl && a.filePath === b.filePath;

export interface FreshLine {
  /** As the register has it now; `null` when it cannot go out as it was chosen. */
  line: TransmittalDrawing | null;
  /** Why not. */
  reason: string;
}

/**
 * A chosen drawing against its record as it is stored now, so a transmittal never says a revision the
 * register has already left behind. Its numbers and title are taken as they are now.
 */
export function freshLine(chosen: TransmittalDrawing, record: MdlDrawing | undefined): FreshLine {
  const name = `“${lineLabel(chosen)}”`;
  const sub = chosen.subId ? getMdlSubDrawings(record).find(({ id }) => id === chosen.subId) : undefined;
  if (!record || (chosen.subId && !sub)) return { line: null, reason: `${name} is no longer on the register.` };
  const now = lineFrom(chosen, sub ?? record, sub?.title ?? "");
  if (!now) return { line: null, reason: `${name} has no revision on the register any more.` };
  if (isSameCopy(now, chosen)) return { line: now, reason: "" };
  return {
    line: null,
    reason:
      now.revision === chosen.revision
        ? `${name} has a new file for ${now.revision}.`
        : `${name} is at ${now.revision} now, not ${chosen.revision}.`,
  };
}

/** Three reasons at most, and how many more there are. */
export const joinReasons = (reasons: readonly string[]): string =>
  [...reasons.slice(0, 3), ...(reasons.length > 3 ? [`${reasons.length - 3} more have changed too.`] : [])].join(" ");

/* ── the form ────────────────────────────────────────────────────────────────── */

/** The most drawings, and the most documents, on one transmittal: well inside what one record can hold. */
export const MAX_LINES = 300;

export const newTransmittalValues = (today: string): TransmittalValues => ({
  transmittalDate: today,
  purpose: "",
  recipientType: "",
  recipientName: "",
  recipientEmail: "",
  sentVia: "",
  remarks: "",
  drawings: [],
  documents: [],
});

/** The form for a transmittal that is on record. */
export const transmittalValues = (stored: DrawingTransmittal): TransmittalValues => ({
  transmittalDate: stored.transmittalDate,
  purpose: stored.purpose,
  recipientType: stored.recipientType,
  recipientName: stored.recipientName,
  recipientEmail: stored.recipientEmail,
  sentVia: stored.sentVia,
  remarks: stored.remarks,
  drawings: stored.drawings,
  documents: stored.documents,
});

const isEmail = (value: string): boolean => /^[^\s@]+@[^\s@]+\.[^\s@.]+$/.test(value);

/** The addresses typed, which may be several with commas, semicolons or spaces between them. */
export const emailsIn = (value: string): string[] => value.split(/[\s,;]+/).filter(Boolean);

/** What stops a transmittal being saved, in the order the fields appear. */
export function transmittalProblems(values: TransmittalValues): FieldMessage[] {
  const problems: FieldMessage[] = [];
  if (!values.transmittalDate) problems.push({ field: "transmittalDate", message: "Set the day it was sent." });
  if (!values.purpose) problems.push({ field: "purpose", message: "Choose what it was sent for." });
  if (!values.recipientType) problems.push({ field: "recipientType", message: "Choose who it went to." });
  if (!text(values.recipientName)) problems.push({ field: "recipientName", message: "Enter the company or the person." });
  const wrong = emailsIn(values.recipientEmail).find((address) => !isEmail(address));
  if (wrong) problems.push({ field: "recipientEmail", message: `“${wrong}” is not a complete e-mail address.` });
  if (!values.sentVia) problems.push({ field: "sentVia", message: "Choose how it was sent." });
  if (!values.drawings.length) {
    problems.push({ field: "drawings", message: "Choose at least one drawing." });
  } else if (values.drawings.length > MAX_LINES) {
    problems.push({
      field: "drawings",
      message: `One transmittal holds ${MAX_LINES} drawings. Send the rest on a second one.`,
    });
  }
  if (values.documents.length > MAX_LINES) {
    problems.push({
      field: "documents",
      message: `One transmittal holds ${MAX_LINES} documents. Send the rest on a second one.`,
    });
  }
  return problems;
}

const drawingsWord = (count: number): string => `${count.toLocaleString("en-IN")} ${count === 1 ? "drawing" : "drawings"}`;

/** Worth a second look before it is saved, though it may be right. */
export function transmittalWarnings(
  values: TransmittalValues,
  today: string,
  /** The register's drawings, by id. */
  register: ReadonlyMap<string, SendableDrawing>,
): FieldMessage[] {
  const warnings: FieldMessage[] = [];
  if (values.transmittalDate && values.transmittalDate > today) {
    warnings.push({ field: "transmittalDate", message: "This date is in the future." });
  }
  // A drawing kept from an earlier save may be at a revision the register has left behind since.
  const current = values.drawings.flatMap((line) => {
    const now = register.get(line.drawingId);
    return now && isSameCopy(now.line, line) ? [now] : [];
  });
  const notApproved = current.filter(({ status }) => !isMdlApproved(status)).length;
  if (notApproved && (values.purpose === "For construction" || values.purpose === "As built")) {
    warnings.push({
      field: "purpose",
      message: `${drawingsWord(notApproved)} chosen below ${notApproved === 1 ? "is" : "are"} not approved yet.`,
    });
  }
  const sentBack = current.filter(({ state, status }) => state === "rejected" && !isMdlApproved(status)).length;
  if (sentBack) {
    warnings.push({
      field: "drawings",
      message: `${drawingsWord(sentBack)} ${sentBack === 1 ? "is" : "are"} at a revision that was sent back.`,
    });
  }
  const noFile = values.drawings.filter((line) => !line.fileUrl && !line.filePath).length;
  if (noFile) {
    warnings.push({
      field: "drawings",
      message: `${drawingsWord(noFile)} ${noFile === 1 ? "has" : "have"} no file on the register, so only the number and the revision are recorded.`,
    });
  }
  return warnings;
}

/** What is stored for a form: its text trimmed, and the drawings' ids to find it by. */
export const transmittalFields = (values: TransmittalValues) => ({
  transmittalDate: values.transmittalDate,
  purpose: values.purpose,
  recipientType: values.recipientType,
  recipientName: text(values.recipientName),
  recipientEmail: emailsIn(values.recipientEmail).join(", "),
  sentVia: values.sentVia,
  remarks: text(values.remarks),
  drawings: values.drawings.map((line) => drawingOf({ ...line })),
  drawingIds: [...new Set(values.drawings.map(({ drawingId }) => drawingId))],
  documents: values.documents.map((line) => documentOf({ ...line })),
});

/** Names for the activity log, which has no room for three hundred of them. */
const named = (names: readonly string[]): string =>
  [...names.slice(0, 30), ...(names.length > 30 ? [`and ${names.length - 30} more`] : [])].join(", ");
const drawingNames = (lines: readonly TransmittalDrawing[]): string =>
  named(lines.map((line) => `${line.drawingNo || line.docNo || lineLabel(line)} (${line.revision})`));
const documentNames = (lines: readonly TransmittalDocument[]): string => named(lines.map(({ fileName }) => fileName));

/** What an edit changed, for the activity log. */
export function transmittalChanges(
  before: TransmittalValues,
  after: TransmittalValues,
): Record<string, { from: unknown; to: unknown }> {
  const was = transmittalFields(before);
  const now = transmittalFields(after);
  const changes: Record<string, { from: unknown; to: unknown }> = {};
  const note = (field: string, from: string, to: string) => {
    if (from !== to) changes[field] = { from, to };
  };
  note("transmittalDate", was.transmittalDate, now.transmittalDate);
  note("purpose", was.purpose, now.purpose);
  note("recipientType", was.recipientType, now.recipientType);
  note("recipientName", was.recipientName, now.recipientName);
  note("recipientEmail", was.recipientEmail, now.recipientEmail);
  note("sentVia", was.sentVia, now.sentVia);
  note("remarks", was.remarks, now.remarks);
  if (JSON.stringify(was.drawings) !== JSON.stringify(now.drawings)) {
    changes.drawings = { from: drawingNames(was.drawings), to: drawingNames(now.drawings) };
  }
  if (JSON.stringify(was.documents) !== JSON.stringify(now.documents)) {
    changes.documents = { from: documentNames(was.documents), to: documentNames(now.documents) };
  }
  return changes;
}

/** Whether two versions of a transmittal say the same. */
export const isSameTransmittal = (a: TransmittalValues, b: TransmittalValues): boolean =>
  Object.keys(transmittalChanges(a, b)).length === 0;

/** The people and companies written to before, newest first, each with the last address used for it. */
export function earlierRecipients(
  transmittals: readonly DrawingTransmittal[],
): { type: RecipientType | ""; name: string; email: string }[] {
  const found = new Map<string, { type: RecipientType | ""; name: string; email: string }>();
  for (const { recipientType, recipientName, recipientEmail } of transmittals) {
    const key = recipientName.toLowerCase();
    if (!key) continue;
    const known = found.get(key);
    if (!known) found.set(key, { type: recipientType, name: recipientName, email: recipientEmail });
    else if (!known.email) known.email = recipientEmail;
  }
  return [...found.values()];
}

/* ── the acknowledgement ─────────────────────────────────────────────────────── */

export interface AcknowledgementValues {
  /** 'YYYY-MM-DD'. */
  acknowledgedOn: string;
  acknowledgedBy: string;
  acknowledgementRemarks: string;
}

export function acknowledgementProblems(
  values: AcknowledgementValues,
  transmittalDate: string,
  today: string,
): FieldMessage[] {
  const problems: FieldMessage[] = [];
  if (!values.acknowledgedOn) {
    problems.push({ field: "acknowledgedOn", message: "Set the day they confirmed it." });
  } else if (values.acknowledgedOn < transmittalDate) {
    problems.push({ field: "acknowledgedOn", message: "This is before the day it was sent." });
  } else if (values.acknowledgedOn > today) {
    problems.push({ field: "acknowledgedOn", message: "This day has not come yet." });
  }
  if (!text(values.acknowledgedBy)) {
    problems.push({ field: "acknowledgedBy", message: "Enter who confirmed that it arrived." });
  }
  return problems;
}

/** How many days nobody has confirmed it; `null` once somebody has. */
export function daysWaiting(transmittal: Pick<DrawingTransmittal, "status" | "transmittalDate">, today: string): number | null {
  const sent = dayNumber(transmittal.transmittalDate);
  const now = dayNumber(today);
  if (transmittal.status !== "Sent" || sent === null || now === null) return null;
  return Math.max(0, now - sent);
}

/* ── the list ────────────────────────────────────────────────────────────────── */

/** "" means any. */
export interface TransmittalFilters {
  q: string;
  status: TransmittalStatus | "";
  purpose: string;
  recipientType: string;
  /** The recipient's name. */
  recipient: string;
}

export const NO_TRANSMITTAL_FILTERS: TransmittalFilters = { q: "", status: "", purpose: "", recipientType: "", recipient: "" };

const wordsOf = (entry: DrawingTransmittal): string =>
  [
    entry.transmittalNo,
    entry.purpose,
    entry.recipientType,
    entry.recipientName,
    entry.recipientEmail,
    entry.sentVia,
    entry.remarks,
    entry.acknowledgedBy,
    entry.acknowledgementRemarks,
    entry.createdByName,
    ...entry.drawings.flatMap((line) => [line.slNo, line.item, line.title, line.docNo, line.drawingNo, line.revision]),
    ...entry.documents.map(({ fileName }) => fileName),
  ].join(" ");

export const transmittalMatches = (entry: DrawingTransmittal, filters: TransmittalFilters): boolean =>
  (!filters.status || entry.status === filters.status) &&
  (!filters.purpose || entry.purpose === filters.purpose) &&
  (!filters.recipientType || entry.recipientType === filters.recipientType) &&
  (!filters.recipient || entry.recipientName === filters.recipient) &&
  hasWords(wordsOf(entry), filters.q);

export interface TransmittalOptions {
  statuses: TransmittalStatus[];
  purposes: string[];
  recipientTypes: string[];
  recipients: string[];
}

/** What each filter can be set to, from the transmittals themselves. */
export function transmittalOptions(transmittals: readonly DrawingTransmittal[]): TransmittalOptions {
  const used = (known: readonly string[], valueOf: (entry: DrawingTransmittal) => string) => {
    const values = new Set(transmittals.map(valueOf).filter(Boolean));
    return [...known.filter((value) => values.delete(value)), ...[...values].sort(collator.compare)];
  };
  return {
    statuses: used(TRANSMITTAL_STATUSES, ({ status }) => status) as TransmittalStatus[],
    purposes: used(TRANSMITTAL_PURPOSES, ({ purpose }) => purpose),
    recipientTypes: used(RECIPIENT_TYPES, ({ recipientType }) => recipientType),
    recipients: used([], ({ recipientName }) => recipientName),
  };
}

/** Newest first: by the day they went out, then by when they were recorded. */
export const newestFirst = (transmittals: readonly DrawingTransmittal[]): DrawingTransmittal[] =>
  [...transmittals].sort(
    (a, b) =>
      b.transmittalDate.localeCompare(a.transmittalDate) ||
      b.createdTime - a.createdTime ||
      collator.compare(a.transmittalNo, b.transmittalNo),
  );

/** `newest` is the register's own order. */
export type TransmittalSortKey =
  | "newest"
  | "date"
  | "recipient"
  | "type"
  | "purpose"
  | "drawings"
  | "documents"
  | "via"
  | "status"
  | "waiting"
  | "acknowledged"
  | "maker";

export const TRANSMITTAL_SORTS: { key: Exclude<TransmittalSortKey, "newest">; label: string }[] = [
  { key: "date", label: "Date" },
  { key: "recipient", label: "Sent to" },
  { key: "type", label: "Recipient type" },
  { key: "purpose", label: "Purpose" },
  { key: "drawings", label: "Drawings" },
  { key: "documents", label: "Documents" },
  { key: "via", label: "Sent via" },
  { key: "status", label: "Status" },
  { key: "waiting", label: "Days waiting" },
  { key: "acknowledged", label: "Acknowledged on" },
  { key: "maker", label: "Recorded by" },
];

/** Transmittals given newest first, in the order asked for. */
export function sortTransmittals(
  transmittals: readonly DrawingTransmittal[],
  key: TransmittalSortKey,
  direction: "asc" | "desc",
  today: string,
): DrawingTransmittal[] {
  const valueOf: Record<Exclude<TransmittalSortKey, "newest">, (entry: DrawingTransmittal) => string | number | null> = {
    date: (entry) => entry.transmittalDate || null,
    recipient: (entry) => entry.recipientName || null,
    type: (entry) => entry.recipientType || null,
    purpose: (entry) => entry.purpose || null,
    drawings: (entry) => entry.drawings.length,
    documents: (entry) => entry.documents.length,
    via: (entry) => entry.sentVia || null,
    status: (entry) => TRANSMITTAL_STATUSES.indexOf(entry.status),
    waiting: (entry) => daysWaiting(entry, today),
    acknowledged: (entry) => entry.acknowledgedOn || null,
    maker: (entry) => entry.createdByName || null,
  };
  return key === "newest" ? [...transmittals] : sortedBy(transmittals, valueOf[key], direction);
}

/* ── the list as a workbook ──────────────────────────────────────────────────── */

/** A row for every drawing and document that went out, so Excel can answer "when did they get R1 of this". */
export function transmittalSheet(
  transmittals: readonly DrawingTransmittal[],
  today: string,
): { columns: ExcelColumn[]; rows: Record<string, unknown>[] } {
  const date = { width: 15, numFmt: "dd.mm.yyyy" };
  const columns: ExcelColumn[] = [
    { header: "Transmittal No.", key: "no", width: 22 },
    { header: "Date", key: "date", ...date },
    { header: "Sent to", key: "recipient", width: 32 },
    { header: "Recipient type", key: "type", width: 15 },
    { header: "E-mail", key: "email", width: 30 },
    { header: "Purpose", key: "purpose", width: 18 },
    { header: "Sent via", key: "via", width: 14 },
    { header: "Status", key: "status", width: 15 },
    { header: "Days waiting", key: "waiting", width: 13, numFmt: "0" },
    { header: "Acknowledged on", key: "acknowledgedOn", ...date, width: 17 },
    { header: "Acknowledged by", key: "acknowledgedBy", width: 24 },
    { header: "What was sent", key: "kind", width: 14 },
    { header: "BOQ SL No", key: "slNo", width: 11 },
    { header: "Item", key: "item", width: 50 },
    { header: "Drawing", key: "title", width: 34 },
    { header: "Doc No.", key: "docNo", width: 20 },
    { header: "Drawing No.", key: "drawingNo", width: 26 },
    { header: "Revision", key: "revision", width: 13 },
    { header: "File", key: "file", width: 36 },
    { header: "Remarks", key: "remarks", width: 40 },
    { header: "Recorded by", key: "maker", width: 24 },
  ];
  const rows = transmittals.flatMap((entry) => {
    const shared = {
      no: entry.transmittalNo,
      date: sheetDate(entry.transmittalDate),
      recipient: entry.recipientName,
      type: entry.recipientType,
      email: entry.recipientEmail,
      purpose: entry.purpose,
      via: entry.sentVia,
      status: entry.status,
      waiting: daysWaiting(entry, today),
      acknowledgedOn: sheetDate(entry.acknowledgedOn),
      acknowledgedBy: entry.acknowledgedBy,
      remarks: entry.remarks,
      maker: entry.createdByName,
    };
    return [
      ...entry.drawings.map((line) => ({
        ...shared,
        kind: "Drawing",
        slNo: line.slNo,
        item: line.item,
        title: line.title,
        docNo: line.docNo,
        drawingNo: line.drawingNo,
        revision: line.revision,
        file: line.fileName,
      })),
      ...entry.documents.map((line) => ({ ...shared, kind: line.category || "Document", file: line.fileName })),
    ];
  });
  return { columns, rows };
}
