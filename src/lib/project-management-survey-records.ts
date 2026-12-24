/**
 * What the Survey screens work out from an entry and from a form filled in on site: the quantity and
 * the coordinates as they are typed, the draft kept on the phone, which entry is open for an item,
 * and what the register and the reports add up.
 *
 * Pure — no Firebase, no React — so the rules a surveyor depends on are tested on their own.
 */

import type { SurveyClassification } from "./project-management-survey.ts";
import { isTerminalSurveyStatus, isWithSurveyor, type SurveyEntry } from "./project-management-survey-workflow.ts";
import { isWithinDays, readDate, readDue } from "./project-management-jmc-desk.ts";
import { formatQuantity, toNumber } from "./quantity-format.ts";
import { hasNobodyToAct, type AssignablePerson } from "./workflow-assign.ts";

/** A picture taken on site, kept in Storage. */
export interface SurveyPhoto {
  name: string;
  url: string;
  path: string;
}

/** Where the quantity was measured. */
export interface SurveyLocation {
  latitude: number;
  longitude: number;
  /** How exact the phone said the position was, in metres; null when it was typed. */
  accuracyM: number | null;
  /** When the phone took it, as an ISO moment; null when it was typed. */
  capturedAt: string | null;
}

/** A survey entry with what the older ones lack. */
export type SurveyRecord = SurveyEntry & {
  photos?: SurveyPhoto[];
  location?: SurveyLocation | null;
};

/* ---------------- what is typed ---------------- */

export interface ReadValue {
  value: number | null;
  /** What is wrong with it, or "" when it can be used (or is still empty). */
  problem: string;
}

const PLAIN_NUMBER = /^[+-]?(\d+(\.\d*)?|\.\d+)$/;

/** A measured quantity as typed: grouping commas and spaces are allowed, nothing else is guessed. */
export function readQuantity(text: string): ReadValue {
  const cleaned = text.replace(/[,\s]/g, "");
  if (!cleaned) return { value: null, problem: "" };
  if (!PLAIN_NUMBER.test(cleaned)) {
    return { value: null, problem: "Use digits and one decimal point, for example 1250.5" };
  }
  const value = Number(cleaned);
  if (value < 0) return { value: null, problem: "The quantity cannot be below 0" };
  return { value, problem: "" };
}

const COORDINATE_LIMIT = { latitude: 90, longitude: 180 } as const;

/** One coordinate as typed, in decimal degrees. */
export function readCoordinate(text: string, axis: keyof typeof COORDINATE_LIMIT): ReadValue {
  const cleaned = text.trim().replace(/°$/, "").trim();
  if (!cleaned) return { value: null, problem: "" };
  const example = axis === "latitude" ? "28.613939" : "77.209023";
  if (!PLAIN_NUMBER.test(cleaned)) {
    return { value: null, problem: `Use decimal degrees, for example ${example}` };
  }
  const value = Number(cleaned);
  const limit = COORDINATE_LIMIT[axis];
  if (Math.abs(value) > limit) {
    return { value: null, problem: `Must be between -${limit} and ${limit}` };
  }
  return { value, problem: "" };
}

/** "28.613939, 77.209023", as a map copies it, split into its two parts; null when it is not a pair. */
export function splitCoordinatePair(text: string): [string, string] | null {
  const parts = text.trim().split(/\s*[,;\s]\s*/).filter(Boolean);
  if (parts.length !== 2 || !parts.every((part) => PLAIN_NUMBER.test(part))) return null;
  return [parts[0], parts[1]];
}

/** Something odd about a point that is possible but probably a slip; "" when it looks right. */
export function coordinateDoubt(latitude: number, longitude: number): string {
  const inIndia = latitude >= 6 && latitude <= 38 && longitude >= 68 && longitude <= 98;
  if (inIndia) return "";
  const swapped = longitude >= 6 && longitude <= 38 && latitude >= 68 && latitude <= 98;
  return swapped
    ? "Latitude and longitude look swapped"
    : "This point is outside India. Check both numbers";
}

export interface SurveyFormValues {
  quantity: string;
  remarks: string;
  latitude: string;
  longitude: string;
  accuracyM: number | null;
  capturedAt: string | null;
}

export type SurveyFormField = "quantity" | "latitude" | "longitude";

export interface SurveyFormReading {
  quantity: number | null;
  /** Null when no point was given. */
  location: SurveyLocation | null;
  /** What stops the survey being sent, by field. */
  problems: Partial<Record<SurveyFormField, string>>;
}

/** The whole form read at once, as it is when the surveyor presses Send. */
export function readSurveyForm(values: SurveyFormValues): SurveyFormReading {
  const problems: SurveyFormReading["problems"] = {};

  const quantity = readQuantity(values.quantity);
  if (quantity.problem) problems.quantity = quantity.problem;
  else if (quantity.value === null) problems.quantity = "Enter the quantity measured on site";

  const latitude = readCoordinate(values.latitude, "latitude");
  const longitude = readCoordinate(values.longitude, "longitude");
  if (latitude.problem) problems.latitude = latitude.problem;
  if (longitude.problem) problems.longitude = longitude.problem;
  // One without the other is not a point.
  if (!latitude.problem && !longitude.problem) {
    if (latitude.value === null && longitude.value !== null) problems.latitude = "Enter the latitude too, or clear the longitude";
    if (longitude.value === null && latitude.value !== null) problems.longitude = "Enter the longitude too, or clear the latitude";
  }

  const hasPoint = latitude.value !== null && longitude.value !== null;
  return {
    quantity: quantity.value,
    location: hasPoint
      ? {
          latitude: latitude.value!,
          longitude: longitude.value!,
          accuracyM: values.accuracyM,
          capturedAt: values.capturedAt,
        }
      : null,
    problems,
  };
}

/* ---------------- drafts kept on the phone ---------------- */

/** A survey not sent yet, as the phone keeps it. */
export interface SurveyDraft extends SurveyFormValues {
  /**
   * The id the entry will be created under. It is decided with the draft, so sending again after a
   * dropped connection finds the first copy instead of making a second one.
   */
  entryId: string;
  /** Pictures already uploaded. One still on its way is not in here. */
  photos: SurveyPhoto[];
  savedAt: string;
}

export type SurveyDrafts = Record<string, SurveyDraft>;

const text = (value: unknown): string => (typeof value === "string" ? value : "");

/** Reads stored photos, dropping anything without a link to open. */
export function readPhotos(value: unknown): SurveyPhoto[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((entry) => {
      const photo = (entry ?? {}) as Partial<SurveyPhoto>;
      return { name: text(photo.name) || "Photo", url: text(photo.url), path: text(photo.path) };
    })
    .filter((photo) => /^https?:\/\//.test(photo.url));
}

/** Reads a stored location, or null when there is none that can be used. */
export function readLocation(value: unknown): SurveyLocation | null {
  const point = (value ?? {}) as Partial<SurveyLocation>;
  const { latitude, longitude, accuracyM } = point;
  if (typeof latitude !== "number" || typeof longitude !== "number") return null;
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null;
  return {
    latitude,
    longitude,
    accuracyM: typeof accuracyM === "number" && Number.isFinite(accuracyM) ? accuracyM : null,
    capturedAt: text(point.capturedAt) || null,
  };
}

/** The drafts as the phone stored them, by BOQ item. Anything unreadable is left out. */
export function readDrafts(stored: string | null): SurveyDrafts {
  if (!stored) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(stored);
  } catch {
    return {};
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
  const drafts: SurveyDrafts = {};
  for (const [boqItemId, value] of Object.entries(parsed)) {
    const draft = (value ?? {}) as Partial<SurveyDraft>;
    if (typeof draft.entryId !== "string" || !draft.entryId) continue;
    drafts[boqItemId] = {
      entryId: draft.entryId,
      quantity: text(draft.quantity),
      remarks: text(draft.remarks),
      latitude: text(draft.latitude),
      longitude: text(draft.longitude),
      accuracyM: typeof draft.accuracyM === "number" ? draft.accuracyM : null,
      capturedAt: text(draft.capturedAt) || null,
      photos: readPhotos(draft.photos),
      savedAt: text(draft.savedAt),
    };
  }
  return drafts;
}

/** Whether a draft holds anything worth keeping. */
export function hasDraftContent(draft: SurveyFormValues & { photos: readonly SurveyPhoto[] }): boolean {
  return Boolean(
    draft.quantity.trim() ||
      draft.remarks.trim() ||
      draft.latitude.trim() ||
      draft.longitude.trim() ||
      draft.photos.length,
  );
}

/* ---------------- entries ---------------- */

const stamp = (value: unknown): number => readDate(value)?.getTime() ?? 0;

/** Newest first; an entry whose date has not reached this phone yet counts as just made. */
export function sortNewestFirst<T extends { createdAt?: unknown }>(entries: readonly T[]): T[] {
  const at = (entry: T) => (entry.createdAt ? stamp(entry.createdAt) : Number.MAX_SAFE_INTEGER);
  return [...entries].sort((a, b) => at(b) - at(a));
}

/** The entry still in review for each BOQ item: the newest, should there ever be two. */
export function openEntriesByItem<T extends SurveyEntry>(entries: readonly T[]): Map<string, T> {
  const open = new Map<string, T>();
  for (const entry of entries) {
    if (!entry.boqItemId || isTerminalSurveyStatus(entry.status)) continue;
    const current = open.get(entry.boqItemId);
    if (!current || stamp(entry.createdAt) > stamp(current.createdAt)) open.set(entry.boqItemId, entry);
  }
  return open;
}

/* ---------------- sent back for correction ---------------- */

/** Where an open survey waits, in words; "" once it is finished. */
export function surveyWaitingAt(entry: SurveyEntry): string {
  if (isTerminalSurveyStatus(entry.status)) return "";
  return isWithSurveyor(entry)
    ? `${entry.surveyedByName || "The surveyor"}, to correct it`
    : entry.currentStepName || "";
}

/** What was asked for when it was last sent back; null when nothing says so. */
export function correctionAsked(
  entry: SurveyEntry,
): { comment: string; userName: string; stepName: string; at: Date | null } | null {
  const logs = Array.isArray(entry.actionLogs) ? entry.actionLogs : [];
  for (let index = logs.length - 1; index >= 0; index -= 1) {
    const log = logs[index];
    if (log?.action !== "Needs Correction") continue;
    return {
      comment: text(log.comment).trim(),
      userName: text(log.userName),
      stepName: text(log.stepName),
      at: readDate(log.timestamp),
    };
  }
  return null;
}

/** An entry as the form shows it, to be corrected. */
export function surveyFormOf(entry: SurveyRecord): SurveyFormValues {
  const location = readLocation(entry.location);
  return {
    quantity: String(toNumber(entry.surveyedQty)),
    remarks: text(entry.remarks),
    latitude: location ? String(location.latitude) : "",
    longitude: location ? String(location.longitude) : "",
    accuracyM: location?.accuracyM ?? null,
    capturedAt: location?.capturedAt ?? null,
  };
}

/** The part of a survey its surveyor can correct. */
export interface SurveyMeasured {
  surveyedQty: number;
  remarks: string;
  photos: SurveyPhoto[];
  location: SurveyLocation | null;
}

const pointText = (point: SurveyLocation): string => `${point.latitude}, ${point.longitude}`;

/**
 * What a correction changed, for its line in the history; "" when it changed nothing. The entry keeps
 * only the new values, so what they replace is written out here.
 */
export function correctionWords(before: SurveyRecord, after: SurveyMeasured): string {
  const words: string[] = [];
  const wasQty = toNumber(before.surveyedQty);
  if (wasQty !== after.surveyedQty) {
    words.push(`Quantity ${formatQuantity(after.surveyedQty)} ${before.unit}, was ${formatQuantity(wasQty)}.`);
  }
  const wasRemarks = text(before.remarks).trim();
  if (wasRemarks !== after.remarks) {
    words.push(wasRemarks ? `Remarks changed, were “${wasRemarks}”.` : "Remarks added.");
  }
  const old = new Set(readPhotos(before.photos).map(({ url }) => url));
  const now = new Set(after.photos.map(({ url }) => url));
  const added = [...now].filter((url) => !old.has(url)).length;
  const removed = [...old].filter((url) => !now.has(url)).length;
  const photos = (count: number) => (count === 1 ? "1 photo" : `${count} photos`);
  if (added) words.push(`${photos(added)} added.`);
  if (removed) words.push(`${photos(removed)} taken off.`);
  const point = readLocation(before.location);
  if ((point ? pointText(point) : "") !== (after.location ? pointText(after.location) : "")) {
    words.push(!point ? "Location added." : `Location ${after.location ? "changed" : "taken off"}, was ${pointText(point)}.`);
  }
  return words.join(" ");
}

/**
 * The correction did arrive and only the answer was lost: sending it again must not say that somebody
 * else was first.
 */
export function hasCorrectionArrived(entry: SurveyRecord, after: SurveyMeasured, userId: string): boolean {
  if (isWithSurveyor(entry)) return false;
  const logs = Array.isArray(entry.actionLogs) ? entry.actionLogs : [];
  const last = [...logs].reverse().find((log) => log?.action === SURVEY_CORRECTED);
  return last?.userId === userId && !correctionWords(entry, after);
}

/** How the history names a survey corrected and sent again. */
export const SURVEY_CORRECTED = "Corrected";

/* ---------------- the record list ---------------- */

export const SURVEY_ROW_STATES = [
  { value: "todo", label: "To be surveyed" },
  { value: "draft", label: "Not sent yet" },
  { value: "review", label: "In review" },
  { value: "correction", label: "To be corrected" },
  { value: "certified", label: "Certified" },
] as const;

export type SurveyRowState = (typeof SURVEY_ROW_STATES)[number]["value"];

export interface SurveyRowFacts {
  boqSlNo: string;
  description: string;
  surveyedQty: number | null;
  isInReview: boolean;
  /** Its survey was sent back, and waits to be corrected. */
  needsCorrection: boolean;
  hasDraft: boolean;
  classification: SurveyClassification;
}

export function matchesSurveyRow(
  row: SurveyRowFacts,
  filter: { search: string; classification: SurveyClassification | ""; state: SurveyRowState | "" },
): boolean {
  if (filter.classification && row.classification !== filter.classification) return false;
  if (filter.state === "todo" && (row.surveyedQty !== null || row.isInReview)) return false;
  if (filter.state === "draft" && !row.hasDraft) return false;
  if (filter.state === "review" && !row.isInReview) return false;
  if (filter.state === "correction" && !row.needsCorrection) return false;
  if (filter.state === "certified" && row.surveyedQty === null) return false;
  const term = filter.search.trim().toLowerCase();
  return !term || row.boqSlNo.toLowerCase().includes(term) || row.description.toLowerCase().includes(term);
}

export interface SurveyCoverage {
  items: number;
  certifiedItems: number;
  inReviewItems: number;
  /** Items with neither a certified quantity nor an entry in review. */
  todoItems: number;
  /** BOQ quantity times budget price. */
  totalValue: number;
  certifiedValue: number;
  /** Null when the BOQ carries no budget prices, so there is nothing to take a share of. */
  certifiedPct: number | null;
}

export function readSurveyCoverage(
  rows: ReadonlyArray<{ boqQty: number; budgetPrice: number; surveyedQty: number | null; isInReview: boolean }>,
): SurveyCoverage {
  let certifiedItems = 0;
  let inReviewItems = 0;
  let todoItems = 0;
  let totalValue = 0;
  let certifiedValue = 0;
  for (const row of rows) {
    const value = toNumber(row.boqQty) * toNumber(row.budgetPrice);
    totalValue += value;
    if (row.surveyedQty !== null) {
      certifiedItems += 1;
      certifiedValue += value;
    }
    if (row.isInReview) inReviewItems += 1;
    if (row.surveyedQty === null && !row.isInReview) todoItems += 1;
  }
  return {
    items: rows.length,
    certifiedItems,
    inReviewItems,
    todoItems,
    totalValue,
    certifiedValue,
    certifiedPct: totalValue > 0 ? Math.round((certifiedValue / totalValue) * 100) : null,
  };
}

/* ---------------- the register ---------------- */

/** Open surveys that need somebody. The dashboard counts them and opens the register on them. */
export const SURVEY_LISTS = [
  { key: "overdue", label: "Past the time allowed" },
  { key: "unowned", label: "With nobody to act" },
  { key: "removed", label: "At a stage since removed" },
] as const;

export type SurveyListKey = (typeof SURVEY_LISTS)[number]["key"];

export function isOnSurveyList(
  entry: SurveyEntry,
  list: SurveyListKey,
  stepCount: number,
  now: Date,
  /** The directory: one whose people have all left waits with nobody as well. */
  people: readonly AssignablePerson[] = [],
): boolean {
  if (isTerminalSurveyStatus(entry.status)) return false;
  // At no stage and with no time limit, but not with nobody: whoever recorded it has to correct it.
  if (isWithSurveyor(entry)) return false;
  if (list === "overdue") return readDue(entry.deadline, now).state === "overdue";
  if (list === "unowned") return hasNobodyToAct(entry.assignees, people);
  return !(entry.currentStepIndex >= 0 && entry.currentStepIndex < stepCount);
}

/** Nobody can move it on until it is given to somebody: its stage is gone, or nobody there can act. */
export function isSurveyStuck(entry: SurveyEntry, stepCount: number, people: readonly AssignablePerson[]): boolean {
  if (isTerminalSurveyStatus(entry.status) || isWithSurveyor(entry)) return false;
  return !(entry.currentStepIndex >= 0 && entry.currentStepIndex < stepCount) || hasNobodyToAct(entry.assignees, people);
}

export interface SurveyLogFilter {
  search: string;
  status: string;
  stage: string;
  list: SurveyListKey | "";
  surveyor: string;
  /** `YYYY-MM-DD`, either end may be empty. */
  from: string;
  to: string;
}

export const NO_SURVEY_LOG_FILTER: SurveyLogFilter = {
  search: "",
  status: "",
  stage: "",
  list: "",
  surveyor: "",
  from: "",
  to: "",
};

/** What a link to the register asks to see. An unknown or old one asks for nothing in particular. */
export function surveyFilterFromLink(where: string): SurveyLogFilter {
  if (where === "correction") return { ...NO_SURVEY_LOG_FILTER, status: "Needs Correction" };
  return { ...NO_SURVEY_LOG_FILTER, list: SURVEY_LISTS.find(({ key }) => key === where)?.key ?? "" };
}

/** `stepCount` is left out while the stages are not known, and then no stage counts as removed. */
export function filterSurveyLog<T extends SurveyEntry>(
  entries: readonly T[],
  filter: SurveyLogFilter,
  stepCount = Number.POSITIVE_INFINITY,
  now = new Date(),
  people: readonly AssignablePerson[] = [],
): T[] {
  const term = filter.search.trim().toLowerCase();
  return entries.filter((entry) => {
    if (filter.status && entry.status !== filter.status) return false;
    if (filter.list && !isOnSurveyList(entry, filter.list, stepCount, now, people)) return false;
    if (filter.stage) {
      if (isTerminalSurveyStatus(entry.status) || isWithSurveyor(entry)) return false;
      if (entry.currentStepName !== filter.stage) return false;
    }
    if (filter.surveyor && (entry.surveyedByName || "Not recorded") !== filter.surveyor) return false;
    if (!isWithinDays(entry.createdAt, filter.from, filter.to)) return false;
    if (!term) return true;
    // An imported BOQ line may lack its number or its text.
    return [entry.boqSlNo, entry.description, entry.surveyedByName, entry.remarks].some((value) =>
      String(value ?? "").toLowerCase().includes(term),
    );
  });
}

export interface SurveyLogFigures {
  entries: number;
  inReview: number;
  overdue: number;
  approved: number;
  rejected: number;
}

export function readSurveyLog(entries: readonly SurveyEntry[], now: Date): SurveyLogFigures {
  const open = entries.filter((entry) => !isTerminalSurveyStatus(entry.status));
  return {
    entries: entries.length,
    inReview: open.length,
    overdue: open.filter((entry) => !isWithSurveyor(entry) && readDue(entry.deadline, now).state === "overdue").length,
    approved: entries.filter((entry) => entry.status === "Approved").length,
    rejected: entries.filter((entry) => entry.status === "Rejected").length,
  };
}

/* ---------------- reports ---------------- */

export interface SurveyGroupRow {
  /** The surveyor, stage or result the row is for. */
  id: string;
  name: string;
  entries: number;
  inReview: number;
  approved: number;
  rejected: number;
  /** BOQ quantity times budget price of its entries. */
  value: number;
}

/** Entries added up by whatever `nameOf` puts them under, most entries first. */
export function groupSurveyEntries(
  entries: readonly SurveyEntry[],
  nameOf: (entry: SurveyEntry) => string,
): SurveyGroupRow[] {
  const groups = new Map<string, SurveyGroupRow>();
  for (const entry of entries) {
    const name = nameOf(entry);
    if (!name) continue;
    const row = groups.get(name) ?? { id: name, name, entries: 0, inReview: 0, approved: 0, rejected: 0, value: 0 };
    row.entries += 1;
    if (entry.status === "Approved") row.approved += 1;
    else if (entry.status === "Rejected") row.rejected += 1;
    else row.inReview += 1;
    row.value += toNumber(entry.boqQty) * toNumber(entry.budgetPrice);
    groups.set(name, row);
  }
  return [...groups.values()].sort((a, b) => b.entries - a.entries || a.name.localeCompare(b.name));
}

/* ---------------- the dashboard ---------------- */

export interface SurveyMonth {
  /** "2026-12", so the series sorts without reading the label. */
  key: string;
  label: string;
  /** Surveys recorded that month. */
  count: number;
  /** Surveys certified that month, and their BOQ value. */
  certified: number;
  value: number;
}

export interface SurveyDashboard {
  entries: number;
  /** BOQ items with at least one survey. */
  surveyedItems: number;
  byStatus: Record<SurveyEntry["status"], number>;
  open: number;
  overdue: number;
  /** Open and at a stage: the open ones that are not with their surveyor to correct. */
  atStages: number;
  /** Days the oldest of those has been open; null when there is none. */
  oldestOpenDays: number | null;
  /** Open surveys at each configured stage, in order. */
  byStep: number[];
  /** Open surveys at a stage the workflow no longer has, which nobody can act on. */
  stranded: number;
  /** Open surveys with nobody to act on them. */
  unowned: number;
  /** Items whose latest approved survey stands on the BOQ, against the BOQ quantity it was taken with. */
  approvedItems: number;
  /** Null when nothing has been surveyed, so there is nothing to take a share of. */
  approvedPct: number | null;
  above: number;
  below: number;
  same: number;
  aboveValue: number;
  belowValue: number;
  /** Oldest first, ending with the current month. */
  months: SurveyMonth[];
}

const DAY_MS = 24 * 60 * 60 * 1000;
const monthKey = (date: Date): string => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
const boqValue = (entry: SurveyEntry): number => toNumber(entry.boqQty) * toNumber(entry.budgetPrice);

/** Everything the Survey dashboard shows, read off the register in one pass. */
export function readSurveyDashboard(
  entries: readonly SurveyEntry[],
  stepCount: number,
  now: Date,
  people: readonly AssignablePerson[] = [],
  monthCount = 6,
): SurveyDashboard {
  const byStatus: SurveyDashboard["byStatus"] = {
    Pending: 0,
    "In Progress": 0,
    "Needs Correction": 0,
    Approved: 0,
    Rejected: 0,
  };
  const byStep = Array.from({ length: stepCount }, () => 0);
  const months: SurveyMonth[] = Array.from({ length: monthCount }, (_, index) => {
    const date = new Date(now.getFullYear(), now.getMonth() - (monthCount - 1 - index), 1);
    return { key: monthKey(date), label: date.toLocaleDateString("en-IN", { month: "short" }), count: 0, certified: 0, value: 0 };
  });
  const monthOf = (value: unknown): SurveyMonth | undefined => {
    const date = readDate(value);
    return date ? months.find((month) => month.key === monthKey(date)) : undefined;
  };

  let open = 0;
  let atStages = 0;
  let overdue = 0;
  let stranded = 0;
  let unowned = 0;
  let oldestOpenDays: number | null = null;
  // A survey approved later replaces the one that was on the BOQ item.
  const latestApproved = new Map<string, { entry: SurveyEntry; at: number }>();

  for (const entry of entries) {
    if (entry.status in byStatus) byStatus[entry.status] += 1;
    const recorded = monthOf(entry.createdAt);
    if (recorded) recorded.count += 1;

    if (entry.status === "Approved") {
      const certified = monthOf(entry.appliedAt);
      if (certified) {
        certified.certified += 1;
        certified.value += boqValue(entry);
      }
      const at = stamp(entry.appliedAt) || stamp(entry.createdAt);
      const current = latestApproved.get(entry.boqItemId);
      if (entry.boqItemId && (!current || at > current.at)) latestApproved.set(entry.boqItemId, { entry, at });
    }
    if (isTerminalSurveyStatus(entry.status)) continue;

    open += 1;
    if (isWithSurveyor(entry)) continue;
    atStages += 1;
    if (isOnSurveyList(entry, "removed", stepCount, now)) stranded += 1;
    else byStep[entry.currentStepIndex] += 1;
    if (isOnSurveyList(entry, "unowned", stepCount, now, people)) unowned += 1;
    if (isOnSurveyList(entry, "overdue", stepCount, now)) overdue += 1;
    const raised = readDate(entry.createdAt);
    if (raised) {
      const days = Math.max(0, Math.floor((now.getTime() - raised.getTime()) / DAY_MS));
      if (oldestOpenDays === null || days > oldestOpenDays) oldestOpenDays = days;
    }
  }

  let above = 0;
  let below = 0;
  let same = 0;
  let aboveValue = 0;
  let belowValue = 0;
  for (const { entry } of latestApproved.values()) {
    const difference = toNumber(entry.surveyedQty) - toNumber(entry.boqQty);
    // Quantities carry three decimals across the app; anything finer is the same quantity.
    if (Math.abs(difference) < 0.0005) same += 1;
    else if (difference > 0) {
      above += 1;
      aboveValue += difference * toNumber(entry.budgetPrice);
    } else {
      below += 1;
      belowValue += -difference * toNumber(entry.budgetPrice);
    }
  }
  const surveyedItems = new Set(entries.map((entry) => entry.boqItemId).filter(Boolean)).size;

  return {
    entries: entries.length,
    surveyedItems,
    byStatus,
    open,
    atStages,
    overdue,
    oldestOpenDays,
    byStep,
    stranded,
    unowned,
    approvedItems: latestApproved.size,
    approvedPct: surveyedItems ? Math.round((latestApproved.size / surveyedItems) * 100) : null,
    above,
    below,
    same,
    aboveValue,
    belowValue,
    months,
  };
}

/** Mean days from recording a survey to certifying it, over those that were; null when none was. */
export function averageApprovalDays(entries: readonly SurveyEntry[]): number | null {
  const spans = entries.flatMap((entry) => {
    const from = readDate(entry.createdAt);
    const to = readDate(entry.appliedAt);
    return entry.status === "Approved" && from && to && to >= from ? [(to.getTime() - from.getTime()) / DAY_MS] : [];
  });
  return spans.length ? Math.round((spans.reduce((sum, days) => sum + days, 0) / spans.length) * 10) / 10 : null;
}
