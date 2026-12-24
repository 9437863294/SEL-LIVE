/**
 * What saving a drawing writes, as pure functions: the form's values, what is wrong with them, how an
 * edit is laid over a record somebody else may have changed meanwhile, and the stored shapes.
 *
 * The rules are the register's own (`mdl.ts`): the first submission date is set once and never moves,
 * approving a drawing settles any request for a replacement, and a sub-drawing keeps whatever the
 * Drawing page recorded on it. The writes themselves are in `project-management-mdl-service.ts`.
 */

import {
  earliestSubmissionDate,
  emptyRevisions,
  formatMdlDate,
  getLatestRevision,
  isMdlApproved,
  isRevisionRejected,
  MDL_REVISION_ROUNDS,
  MDL_STANDARD_ROUNDS,
  type MdlDrawing,
  type MdlOverallStatus,
  type MdlRevision,
  type MdlSubDrawing,
  type MdlVendorCollection,
} from "./mdl.ts";
import type { PmCheckKey, PmCheckLevels } from "./project-management-checks.ts";

export interface DrawingFormValues {
  /** Sub-drawings only. */
  title: string;
  assignedToId: string;
  /** Whether the client's rejection needs a fresh drawing from the vendor. */
  recollectFromVendor: boolean;
  recollectReason: string;
  docNo: string;
  drawingNo: string;
  plannedStartDate: string;
  plannedEndDate: string;
  revisions: MdlRevision[];
  approveDate: string;
  status: MdlOverallStatus;
  remark: string;
}

/** Whoever is saving. */
export interface SavedBy {
  id: string;
  name?: string | null;
}

/**
 * The rounds as the form edits them: every one there can be, in order, each stored one in its own
 * place. A record holding fewer keeps what it has, and a round this screen does not offer stays at
 * the end, so saving never drops a submission.
 */
export function formRounds(stored: readonly MdlRevision[] | undefined): MdlRevision[] {
  const byRound = new Map((stored ?? []).map((revision) => [revision.round as string, revision]));
  const known = emptyRevisions(MDL_REVISION_ROUNDS.length).map((empty) => ({ ...empty, ...byRound.get(empty.round) }));
  const later = (stored ?? []).filter((revision) => !MDL_REVISION_ROUNDS.includes(revision.round));
  return [...known, ...later];
}

const isBlankRound = (revision: MdlRevision): boolean =>
  Object.entries(revision).every(([field, value]) => field === "round" || !value);

/** The rounds as they are stored: R0 to R3, as every record has them, and later ones up to the last one used. */
export function storedRounds(rounds: readonly MdlRevision[]): MdlRevision[] {
  let count = rounds.length;
  while (count > MDL_STANDARD_ROUNDS && isBlankRound(rounds[count - 1])) count -= 1;
  return rounds.slice(0, count);
}

/** The form for a drawing: an item's own record, a sub-drawing, or nothing saved yet. */
export function drawingFormValues(drawing: MdlDrawing | MdlSubDrawing | undefined): DrawingFormValues {
  const sub = drawing as Partial<MdlSubDrawing> | undefined;
  return {
    title: sub?.title ?? "",
    assignedToId: sub?.assignedToId ?? "",
    recollectFromVendor: Boolean(sub?.recollectionRequested),
    recollectReason: sub?.recollectionRequested?.reason ?? "",
    docNo: drawing?.docNo ?? "",
    drawingNo: drawing?.drawingNo ?? "",
    plannedStartDate: drawing?.plannedStartDate ?? "",
    plannedEndDate: drawing?.plannedEndDate ?? "",
    revisions: formRounds(drawing?.revisions),
    approveDate: drawing?.approveDate ?? "",
    status: drawing?.status ?? "Pending",
    remark: drawing?.remark ?? "",
  };
}

/* ── checks ──────────────────────────────────────────────────────────────────── */

export interface FieldMessage {
  /** Which control it belongs beside: a field name, or `file-R1` for a round's drawing. */
  field: string;
  message: string;
}

/** What stops the drawing being saved, in the order the fields appear. */
export function drawingProblems(
  values: DrawingFormValues,
  options: {
    isSub: boolean;
    /** How many rounds are on screen. */
    visibleRounds: number;
    /** Rounds whose file has been picked but not uploaded yet. */
    pickedRounds: ReadonlySet<string>;
  },
): FieldMessage[] {
  const problems: FieldMessage[] = [];
  if (options.isSub && !values.title.trim()) {
    problems.push({ field: "title", message: "Give the sub-drawing a title, such as GA Drawing." });
  }
  // A sub-drawing starts as a line on a checklist and gets its dates later; the item's own record
  // is planned from the start.
  if (!options.isSub && !values.plannedStartDate) {
    problems.push({ field: "plannedStartDate", message: "Set the planned start date." });
  }
  if (!options.isSub && !values.plannedEndDate) {
    problems.push({ field: "plannedEndDate", message: "Set the planned end date." });
  }
  if (values.plannedStartDate && values.plannedEndDate && values.plannedEndDate < values.plannedStartDate) {
    problems.push({ field: "plannedEndDate", message: "The planned end date is before the planned start date." });
  }
  for (const revision of values.revisions.slice(0, options.visibleRounds)) {
    const hasFile = Boolean(revision.fileUrl || revision.filePath) || options.pickedRounds.has(revision.round);
    if ((revision.submissionDate || revision.status) && !hasFile) {
      problems.push({ field: `file-${revision.round}`, message: `Attach the drawing that went to the client as ${revision.round}.` });
    }
  }
  return problems;
}

/**
 * Dates that look like a slip or are missing, and a status that does not agree with the last round.
 * They do not stop the save: the record may be right as it stands.
 */
export function drawingWarnings(
  values: DrawingFormValues,
  today: string,
  /** Rounds whose file has been picked but not uploaded yet. */
  pickedRounds: ReadonlySet<string> = new Set(),
): FieldMessage[] {
  const warnings: FieldMessage[] = [];
  const later = (date: string | undefined) => Boolean(date && date > today);
  let previous: MdlRevision | undefined;
  for (const revision of values.revisions) {
    const isUsed =
      Boolean(revision.fileUrl || revision.filePath || revision.status || revision.comments || revision.commentsDate) ||
      pickedRounds.has(revision.round);
    if (!revision.submissionDate) {
      if (isUsed) {
        warnings.push({
          field: `submissionDate-${revision.round}`,
          message: "Set the day it went to the client. Until then the reports leave this round out.",
        });
      }
    } else if (later(revision.submissionDate)) {
      warnings.push({ field: `submissionDate-${revision.round}`, message: "This date is in the future." });
    } else if (previous?.submissionDate && revision.submissionDate < previous.submissionDate) {
      warnings.push({
        field: `submissionDate-${revision.round}`,
        message: `This is before ${previous.round} was submitted.`,
      });
    }
    if (revision.commentsDate && revision.submissionDate && revision.commentsDate < revision.submissionDate) {
      warnings.push({ field: `commentsDate-${revision.round}`, message: "This is before the round was submitted." });
    } else if (later(revision.commentsDate)) {
      warnings.push({ field: `commentsDate-${revision.round}`, message: "This date is in the future." });
    }
    if (revision.submissionDate) previous = revision;
  }
  const approved = isMdlApproved(values.status);
  if (approved && !values.approveDate) {
    warnings.push({ field: "approveDate", message: "The drawing is approved but has no approval date." });
  } else if (!approved && values.approveDate) {
    warnings.push({ field: "approveDate", message: "There is an approval date, but the status is not approved." });
  } else if (later(values.approveDate)) {
    warnings.push({ field: "approveDate", message: "This date is in the future." });
  }
  const last = getLatestRevision(values.revisions);
  const lastApproved = last?.status === "Approved" || last?.status === "Approved with Comments";
  if (last && (approved ? isRevisionRejected(last) : lastApproved)) {
    warnings.push({ field: "status", message: `${last.round} is ${last.status}, but the overall status is ${values.status}.` });
  } else if (last?.submissionDate && values.status === "Rejected" && !isRevisionRejected(last)) {
    // Submitted again after a rejection: the drawing reads as rejected until this moves on.
    warnings.push({ field: "status", message: `${last.round} is with the client, but the overall status is still Rejected.` });
  }
  return warnings;
}

/* ── approving ───────────────────────────────────────────────────────────────── */

/** What one of the checks in Settings › Checks says about an approval. */
export interface ApprovalConcern {
  check: PmCheckKey;
  /** Warn: the person may go on. Stop: it is not saved. */
  level: "warn" | "stop";
  message: string;
}

interface ApprovalCheck {
  checks: PmCheckLevels;
  /** Whoever is saving. */
  userId: string;
  /** Rounds whose file has been picked but not uploaded yet. */
  pickedRounds?: ReadonlySet<string>;
}

/**
 * What Settings › Checks says about an edit that marks a drawing approved. A drawing that was approved
 * already can be corrected without being asked again.
 */
export function approvalConcerns(
  before: DrawingFormValues,
  after: DrawingFormValues,
  { checks, userId, pickedRounds }: ApprovalCheck,
): ApprovalConcern[] {
  if (!isMdlApproved(after.status) || isMdlApproved(before.status)) return [];
  const wasSubmitted =
    Boolean(pickedRounds?.size) ||
    after.revisions.some((revision) => revision.submissionDate || revision.fileUrl || revision.filePath);
  // Handing the drawing to somebody else in the same save does not make it somebody else's work.
  const isTheirOwn = userId !== "" && (before.assignedToId === userId || after.assignedToId === userId);

  const concerns: ApprovalConcern[] = [];
  const say = (check: PmCheckKey, warning: string, refusal: string) => {
    const level = checks[check];
    if (level !== "off") concerns.push({ check, level, message: level === "stop" ? refusal : warning });
  };
  if (!wasSubmitted) {
    say(
      "submissionBeforeApproval",
      "This drawing was never submitted to the client: no round has a date or a file.",
      "This drawing was never submitted to the client, so it cannot be approved. Fill in the round it went out in first.",
    );
  }
  if (isTheirOwn) {
    say(
      "ownDrawingApproval",
      "This drawing is assigned to you, so you are approving your own work.",
      "This drawing is assigned to you, so somebody else has to approve it.",
    );
  }
  return concerns;
}

/** Stops a save that Settings › Checks does not allow, with the reasons as the error's message. */
export function refuseApproval(before: DrawingFormValues, after: DrawingFormValues, options: ApprovalCheck): void {
  const reasons = approvalConcerns(before, after, options).filter(({ level }) => level === "stop");
  if (reasons.length) throw new Error(reasons.map(({ message }) => message).join(" "));
}

/* ── laying an edit over the stored record ───────────────────────────────────── */

const same = (a: unknown, b: unknown): boolean => (a ?? "") === (b ?? "");

const SIMPLE_FIELDS = [
  "title",
  "assignedToId",
  "docNo",
  "drawingNo",
  "plannedStartDate",
  "plannedEndDate",
  "approveDate",
  "remark",
] as const;

const ROUND_FIELDS = ["submissionDate", "status", "comments", "commentsDate"] as const;

function mergeRound(opened: MdlRevision | undefined, edited: MdlRevision, stored: MdlRevision | undefined): MdlRevision {
  const merged: MdlRevision = { ...(stored ?? edited), round: edited.round };
  const take = <K extends keyof MdlRevision>(key: K) => {
    if (!same(edited[key], opened?.[key])) merged[key] = edited[key];
  };
  ROUND_FIELDS.forEach(take);
  // The file is one thing in three fields: they are taken together or not at all.
  if (!same(edited.fileUrl, opened?.fileUrl) || !same(edited.filePath, opened?.filePath)) {
    merged.fileUrl = edited.fileUrl;
    merged.fileName = edited.fileName;
    merged.filePath = edited.filePath;
  }
  return merged;
}

/**
 * The values to save when the record may have moved on since the dialog opened: whatever this person
 * changed, over whatever is stored now. Two people editing different fields of one drawing both keep
 * their work; on the same field the later save wins, as before.
 */
export function mergeDrawingEdit(
  opened: DrawingFormValues,
  edited: DrawingFormValues,
  stored: DrawingFormValues,
): DrawingFormValues {
  const merged: DrawingFormValues = { ...stored };
  for (const key of SIMPLE_FIELDS) if (!same(edited[key], opened[key])) merged[key] = edited[key];
  if (edited.status !== opened.status) merged.status = edited.status;
  if (edited.recollectFromVendor !== opened.recollectFromVendor || edited.recollectReason !== opened.recollectReason) {
    merged.recollectFromVendor = edited.recollectFromVendor;
    merged.recollectReason = edited.recollectReason;
  }
  const byRound = (rounds: MdlRevision[]) => new Map(rounds.map((revision) => [revision.round as string, revision]));
  const openedRounds = byRound(opened.revisions);
  const storedRounds = byRound(stored.revisions);
  const editedRounds = byRound(edited.revisions);
  merged.revisions = [
    ...edited.revisions.map((revision) =>
      mergeRound(openedRounds.get(revision.round), revision, storedRounds.get(revision.round)),
    ),
    ...stored.revisions.filter((revision) => !editedRounds.has(revision.round)),
  ];
  return merged;
}

/** Whether anything on the form differs from how it opened. */
export function drawingFormChanged(opened: DrawingFormValues, edited: DrawingFormValues): boolean {
  return Object.keys(drawingChanges(opened, edited)).length > 0;
}

/** A file's name for the activity log, told apart from an earlier file that was called the same. */
const newFileName = (was: { fileName?: string } | undefined, now: { fileName?: string; fileUrl?: string } | undefined): string => {
  const name = now?.fileName || now?.fileUrl || "";
  return name && name === was?.fileName ? `${name} (new copy)` : name;
};

/** What changed between two versions of a drawing, for the activity log. */
export function drawingChanges(
  before: DrawingFormValues,
  after: DrawingFormValues,
  nameOf: (userId: string) => string = (userId) => userId,
): Record<string, { from: unknown; to: unknown }> {
  const changes: Record<string, { from: unknown; to: unknown }> = {};
  const note = (field: string, from: unknown, to: unknown) => {
    if (!same(from, to)) changes[field] = { from: from ?? "", to: to ?? "" };
  };
  note("title", before.title, after.title);
  if (before.assignedToId !== after.assignedToId) {
    note("assignedTo", before.assignedToId && nameOf(before.assignedToId), after.assignedToId && nameOf(after.assignedToId));
  }
  note("docNo", before.docNo, after.docNo);
  note("drawingNo", before.drawingNo, after.drawingNo);
  note("plannedStartDate", before.plannedStartDate, after.plannedStartDate);
  note("plannedEndDate", before.plannedEndDate, after.plannedEndDate);
  const earlier = new Map(before.revisions.map((revision) => [revision.round as string, revision]));
  for (const revision of after.revisions) {
    const was = earlier.get(revision.round);
    note(`${revision.round} submitted`, was?.submissionDate, revision.submissionDate);
    note(`${revision.round} status`, was?.status, revision.status);
    note(`${revision.round} comments date`, was?.commentsDate, revision.commentsDate);
    note(`${revision.round} comments`, was?.comments, revision.comments);
    if (!same(was?.fileUrl, revision.fileUrl)) note(`${revision.round} drawing`, was?.fileName, newFileName(was, revision));
  }
  note("approveDate", before.approveDate, after.approveDate);
  note("status", before.status, after.status);
  note("remark", before.remark, after.remark);
  if (before.recollectFromVendor !== after.recollectFromVendor) {
    changes.replacementFromVendor = { from: before.recollectFromVendor, to: after.recollectFromVendor };
  }
  if (after.recollectFromVendor) note("replacementReason", before.recollectReason, after.recollectReason);
  return changes;
}

/* ── stored shapes ───────────────────────────────────────────────────────────── */

/** The fields saving an item's own drawing writes; its sub-drawings are never among them. */
export function ownDrawingFields(stored: Pick<MdlDrawing, "firstSubmittedOn"> | undefined, values: DrawingFormValues) {
  // Set once, from the earliest submission across the rounds, and never moved afterwards — see
  // computeMdlCycleAgeDays in mdl.ts.
  const firstSubmittedOn = stored?.firstSubmittedOn ?? earliestSubmissionDate(values.revisions);
  return {
    docNo: values.docNo.trim(),
    drawingNo: values.drawingNo.trim(),
    plannedStartDate: values.plannedStartDate,
    plannedEndDate: values.plannedEndDate,
    revisions: storedRounds(values.revisions),
    approveDate: values.approveDate,
    status: values.status,
    remark: values.remark.trim(),
    ...(firstSubmittedOn ? { firstSubmittedOn } : {}),
  };
}

/**
 * A sub-drawing as it is stored after an edit. `stored` is the record as it is now (absent for a new
 * one); what the Drawing page keeps on it — the vendor's copies — is carried over untouched.
 */
export function editedSubDrawing({
  id,
  stored,
  values,
  assigneeName,
  by,
  nowIso,
  today,
}: {
  id: string;
  stored: MdlSubDrawing | undefined;
  values: DrawingFormValues;
  /** The assignee's name now; the stored one is kept for somebody no longer in the directory. */
  assigneeName: string | undefined;
  by: SavedBy;
  /** Array elements cannot hold a server timestamp, so these are plain ISO strings. */
  nowIso: string;
  /** The reader's own date, 'YYYY-MM-DD'. */
  today: string;
}): MdlSubDrawing {
  const next: MdlSubDrawing = {
    ...stored,
    id,
    title: values.title.trim(),
    ...ownDrawingFields(stored, values),
    createdAt: stored?.createdAt ?? nowIso,
    createdBy: stored?.createdBy ?? by.id,
    createdByName: stored?.createdByName ?? by.name ?? "",
    updatedAt: nowIso,
    updatedBy: by.id,
    updatedByName: by.name ?? "",
  };

  delete next.assignedToId;
  delete next.assignedToName;
  if (values.assignedToId) {
    next.assignedToId = values.assignedToId;
    next.assignedToName =
      assigneeName ?? (stored?.assignedToId === values.assignedToId ? stored?.assignedToName : undefined) ?? "";
  }

  // Approving a drawing settles the vendor's obligation for good, so it always clears a request for
  // a replacement: an approved drawing must never come back into the collection queue.
  delete next.recollectionRequested;
  if (values.recollectFromVendor && !isMdlApproved(values.status)) {
    const earlier = stored?.recollectionRequested;
    const round = getLatestRevision(values.revisions)?.round;
    next.recollectionRequested = {
      // Kept from the first time it was asked for, so the age of the request does not restart.
      requestedOn: earlier?.requestedOn ?? today,
      ...(values.recollectReason.trim() ? { reason: values.recollectReason.trim() } : {}),
      ...(round ? { afterRound: round } : {}),
      requestedBy: earlier?.requestedBy ?? by.id,
      requestedByName: earlier?.requestedByName ?? by.name ?? "",
    };
  }
  return next;
}

/** What the Drawing page asks when the vendor hands a drawing over. */
export interface CollectionValues {
  receivedOn: string;
  vendorName: string;
  remark: string;
  /** The file just uploaded; absent when only the details changed. */
  file?: { fileUrl: string; fileName: string; filePath: string };
}

/**
 * A sub-drawing after the vendor's copy is recorded. The copy it replaces stays on the record: one
 * the client sent back, or one whose file is being replaced by a newer file.
 */
export function collectedSubDrawing({
  stored,
  values,
  by,
  nowIso,
}: {
  stored: MdlSubDrawing;
  values: CollectionValues;
  by: SavedBy;
  nowIso: string;
}): MdlSubDrawing {
  const held = stored.collection;
  const heldFile = Boolean(held?.fileUrl || held?.filePath);
  const file =
    values.file ?? (heldFile ? { fileUrl: held?.fileUrl, fileName: held?.fileName, filePath: held?.filePath } : undefined);
  const replaces = Boolean(held && (stored.recollectionRequested || (values.file && heldFile)));
  // Correcting the details of a replacement leaves it the replacement it was.
  const afterRound = stored.recollectionRequested ? getLatestRevision(stored.revisions ?? [])?.round : held?.afterRound;
  const collection: MdlVendorCollection = {
    receivedOn: values.receivedOn,
    ...(values.vendorName.trim() ? { vendorName: values.vendorName.trim() } : {}),
    ...(values.remark.trim() ? { remark: values.remark.trim() } : {}),
    ...(file ?? {}),
    receivedBy: by.id,
    receivedByName: by.name ?? "",
    ...(afterRound ? { afterRound } : {}),
  };
  const previous = [...(stored.previousCollections ?? []), ...(replaces && held ? [held] : [])];
  const next: MdlSubDrawing = {
    ...stored,
    collection,
    ...(previous.length ? { previousCollections: previous } : {}),
    // Collecting is real movement, so an untouched sub-drawing stops reading as Pending. Anything
    // further along is left alone.
    status: stored.status === "Pending" ? "In Progress" : stored.status,
    updatedAt: nowIso,
    updatedBy: by.id,
    updatedByName: by.name ?? "",
  };
  // Collecting the replacement is what settles the request for one.
  delete next.recollectionRequested;
  return next;
}

/**
 * The collection form as it opens: the copy held, to correct, or a new one received today. A fresh copy
 * starts anew, as the date and the remark on record are those of the copy that was sent back.
 */
export function collectionFormValues(
  sub: Pick<MdlSubDrawing, "collection" | "recollectionRequested">,
  vendorNames: readonly string[],
  today: string,
): CollectionValues {
  const held = sub.recollectionRequested ? undefined : sub.collection;
  return {
    receivedOn: held?.receivedOn || today,
    vendorName: sub.collection?.vendorName || vendorNames[0] || "",
    remark: held?.remark ?? "",
  };
}

/** The first copy needs its file, and so does a fresh one: the copy already held is what was sent back. */
export const needsVendorFile = (sub: Pick<MdlSubDrawing, "collection" | "recollectionRequested">): boolean =>
  Boolean(sub.recollectionRequested) || !(sub.collection?.fileUrl || sub.collection?.filePath);

/** What stops a collection from being recorded, in the order of the form. */
export function collectionProblems(
  values: Pick<CollectionValues, "receivedOn">,
  { needsFile, hasFile }: { needsFile: boolean; hasFile: boolean },
): FieldMessage[] {
  return [
    ...(values.receivedOn ? [] : [{ field: "receivedOn", message: "Give the date it was received." }]),
    ...(needsFile && !hasFile ? [{ field: "file", message: "Attach the drawing the vendor sent." }] : []),
  ];
}

/** A date that looks like a slip. It does not stop the save: it may be right as it stands. */
export function collectionWarnings(
  values: Pick<CollectionValues, "receivedOn">,
  sub: Pick<MdlSubDrawing, "recollectionRequested">,
  today: string,
): FieldMessage[] {
  const asked = sub.recollectionRequested?.requestedOn;
  if (values.receivedOn > today) return [{ field: "receivedOn", message: "This date is in the future." }];
  if (asked && values.receivedOn && values.receivedOn < asked) {
    return [{ field: "receivedOn", message: `This is before the fresh copy was asked for, on ${formatMdlDate(asked)}.` }];
  }
  return [];
}

/** What a collection changed, for the activity log. */
export function collectionChanges(
  before: MdlSubDrawing | undefined,
  after: MdlSubDrawing,
): Record<string, { from: unknown; to: unknown }> {
  const was = before?.collection;
  const now = after.collection;
  const pairs: [string, unknown, unknown][] = [
    ["receivedFromVendor", was?.receivedOn, now?.receivedOn],
    ["vendor", was?.vendorName, now?.vendorName],
    ["collectionRemark", was?.remark, now?.remark],
    ["status", before?.status, after.status],
  ];
  if (!same(was?.fileUrl, now?.fileUrl)) pairs.push(["vendorDrawing", was?.fileName, newFileName(was, now)]);
  const changes: Record<string, { from: unknown; to: unknown }> = {};
  for (const [field, from, to] of pairs) if (!same(from, to)) changes[field] = { from: from ?? "", to: to ?? "" };
  return changes;
}

/* ── changing several at once ────────────────────────────────────────────────── */

/** What a bulk change sets. Only the parts given are touched. */
export interface BulkDrawingChange {
  plannedStartDate?: string;
  plannedEndDate?: string;
  /** `null` takes the assignee off. */
  assignee?: { id: string; name: string } | null;
}

/** What a bulk change needs to know about a drawing; a row of the register is one. */
export interface BulkTarget {
  /** `null` for an item's own drawing, which nobody can be assigned to. */
  sub: MdlSubDrawing | null;
  plannedStartDate: string;
  plannedEndDate: string;
  assigneeId: string;
}

export interface BulkPlan<T extends BulkTarget> {
  /** Drawings the change will be made to. */
  apply: T[];
  /** Drawings that already read that way. */
  same: T[];
  /** Drawings it cannot be made to, and why. */
  refused: { target: T; reason: string }[];
}

/**
 * Sorts the chosen drawings into those a bulk change would alter, those it would leave as they are and
 * those it must not touch, by the rules a single edit keeps: no end before its start, and both planned
 * dates on an item's own drawing.
 */
export function planBulkChange<T extends BulkTarget>(targets: readonly T[], change: BulkDrawingChange): BulkPlan<T> {
  const plan: BulkPlan<T> = { apply: [], same: [], refused: [] };
  for (const target of targets) {
    const start = change.plannedStartDate || target.plannedStartDate;
    const end = change.plannedEndDate || target.plannedEndDate;
    const assignee = change.assignee === undefined ? target.assigneeId : (change.assignee?.id ?? "");
    const setsDates = Boolean(change.plannedStartDate || change.plannedEndDate);
    if (change.assignee !== undefined && !target.sub) {
      plan.refused.push({ target, reason: "Only sub-drawings can be assigned to somebody" });
    } else if (setsDates && start && end && end < start) {
      plan.refused.push({ target, reason: "The planned end would be before the planned start" });
    } else if (setsDates && !target.sub && !(start && end)) {
      plan.refused.push({ target, reason: "Needs both a planned start and a planned end" });
    } else if (start === target.plannedStartDate && end === target.plannedEndDate && assignee === target.assigneeId) {
      plan.same.push(target);
    } else {
      plan.apply.push(target);
    }
  }
  return plan;
}

/** A sub-drawing with a bulk change applied. */
export function bulkEditedSubDrawing(
  stored: MdlSubDrawing,
  change: BulkDrawingChange,
  by: SavedBy,
  nowIso: string,
): MdlSubDrawing {
  const next: MdlSubDrawing = {
    ...stored,
    ...(change.plannedStartDate ? { plannedStartDate: change.plannedStartDate } : {}),
    ...(change.plannedEndDate ? { plannedEndDate: change.plannedEndDate } : {}),
    updatedAt: nowIso,
    updatedBy: by.id,
    updatedByName: by.name ?? "",
  };
  if (change.assignee !== undefined) {
    delete next.assignedToId;
    delete next.assignedToName;
    if (change.assignee) {
      next.assignedToId = change.assignee.id;
      next.assignedToName = change.assignee.name;
    }
  }
  return next;
}
