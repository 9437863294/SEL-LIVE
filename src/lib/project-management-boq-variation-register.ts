/**
 * The variation orders register: what is listed, in what order, and what approving one would do.
 *
 * A request names the quantity the line needs in all, and approving it brings the line to exactly
 * that: what is added to its `variationApprovedQty` is what was asked for, less the BOQ quantity as
 * it is now and whatever was approved before. Counted from the BOQ alone, approving 120 and later
 * 150 on a line of 100 allowed 170. The effect is on screen before anybody decides.
 *
 * Pure — no Firebase, no React — so it is tested with `node --experimental-strip-types --test`.
 */

import { boqIsoDate, boqNumber } from "./project-management-boq-register.ts";
import { formatQuantity } from "./quantity-format.ts";
import type { ExcelColumn } from "./report-excel.ts";
import {
  approvedBeyondSurvey,
  computeAvailableQty,
  computeVariancePct,
  type BoqVariation,
  type VariationStatus,
} from "./project-management-variations.ts";

/* ── The line a request is for ──────────────────────────────────────────────────────────────── */

export interface VariationLine {
  quantity: number;
  /** Null until the line is surveyed; then it stands in for the BOQ quantity. */
  surveyedQty: number | null;
  /** Extra quantity approved on it so far. */
  approvedQty: number;
  unit: string;
  rate: number | null;
}

export const readVariationLine = (item: Readonly<Record<string, unknown>>): VariationLine => ({
  quantity: boqNumber(item.QTY) ?? 0,
  surveyedQty: typeof item.surveyedQty === "number" ? item.surveyedQty : null,
  approvedQty: typeof item.variationApprovedQty === "number" ? item.variationApprovedQty : 0,
  unit: String(item.Unit ?? "").trim(),
  rate: boqNumber(item["Unit Rate"]),
});

/* ── What approving does ────────────────────────────────────────────────────────────────────── */

type Quantities = Pick<BoqVariation, "requestedQty" | "boqQty">;

/** 100.1 + 20.2 is 120.30000000000001 to a computer. */
const tidy = (value: number): number => Math.round(value * 1e6) / 1e6;

/**
 * What was asked for above the BOQ quantity of the day, as the register lists it. Null when either
 * was not stored as a number. What approving adds is `variationEffect`, which knows the line.
 */
export function variationExtra({ requestedQty, boqQty }: Quantities): number | null {
  if (!Number.isFinite(requestedQty) || !Number.isFinite(boqQty)) return null;
  return tidy(Math.max(0, requestedQty - boqQty));
}

/** The quantity a line stands approved for: the BOQ's, and every extra approved so far. */
export const approvedInAll = (line: VariationLine): number => tidy(line.quantity + line.approvedQty);

export interface VariationEffect {
  /** What approving adds to the line: the quantity asked for, less what is approved in all already. */
  extra: number;
  approvedBefore: number;
  approvedAfter: number;
  /** What the line may be indented for in all, tolerance included. */
  allowedBefore: number;
  allowedAfter: number;
  /** How much of the extra a survey has counted already, so that it raises nothing. */
  inSurvey: number;
  /** What the line would be allowed in all, the tolerance aside. */
  allowedPlain: number;
  /** The extra at the line's own rate; null when it has none. */
  value: number | null;
  /** The BOQ quantity now, when it is no longer the one the request was measured against. */
  boqQtyNow: number | null;
}

/** Null when the quantity asked for was not stored as a number, so there is nothing to work from. */
export function variationEffect(request: Quantities, line: VariationLine, tolerancePct: number): VariationEffect | null {
  if (!Number.isFinite(request.requestedQty)) return null;
  const extra = tidy(Math.max(0, request.requestedQty - approvedInAll(line)));
  const approvedAfter = tidy(line.approvedQty + extra);
  const base = line.surveyedQty ?? line.quantity;
  const onTopBefore = approvedBeyondSurvey(line.quantity, line.surveyedQty, line.approvedQty);
  const onTopAfter = approvedBeyondSurvey(line.quantity, line.surveyedQty, approvedAfter);
  return {
    extra,
    approvedBefore: line.approvedQty,
    approvedAfter,
    allowedBefore: tidy(computeAvailableQty(base, tolerancePct, onTopBefore, 0)),
    allowedAfter: tidy(computeAvailableQty(base, tolerancePct, onTopAfter, 0)),
    inSurvey: tidy(extra - (onTopAfter - onTopBefore)),
    allowedPlain: tidy(base + onTopAfter),
    value: line.rate === null ? null : Math.round(extra * line.rate * 100) / 100,
    boqQtyNow:
      Number.isFinite(request.boqQty) && tidy(line.quantity - request.boqQty) !== 0 ? line.quantity : null,
  };
}

/* ── Asking for one ─────────────────────────────────────────────────────────────────────────── */

export interface VariationDraft {
  mappingId: string;
  boqItemId: string;
  quantity: string;
  reason: string;
}

export type VariationDraftProblems = Partial<Record<keyof VariationDraft, string>>;

export function validateVariationDraft(draft: VariationDraft): VariationDraftProblems {
  const problems: VariationDraftProblems = {};
  if (!draft.mappingId) problems.mappingId = "Choose the project.";
  if (!draft.boqItemId) problems.boqItemId = "Choose the BOQ line.";
  const quantity = boqNumber(draft.quantity);
  if (!draft.quantity.trim()) problems.quantity = "Enter the quantity needed.";
  else if (quantity === null) problems.quantity = "Enter a number, like 1250.5.";
  else if (quantity <= 0) problems.quantity = "Enter a quantity above zero.";
  if (!draft.reason.trim()) problems.reason = "Say why the quantity goes beyond the BOQ.";
  return problems;
}

/** The figures a request is stored with. */
export const variationRequestFigures = (requestedQty: number, line: VariationLine) => ({
  boqQty: line.quantity,
  requestedQty,
  variancePct: computeVariancePct(requestedQty, line.quantity),
});

/* ── The register ───────────────────────────────────────────────────────────────────────────── */

const millisOf = (value: BoqVariation["requestedOn"]): number => value?.toMillis?.() ?? 0;

/** Waiting ones first, as the work to do; then the newest. */
export const sortVariations = (variations: readonly BoqVariation[]): BoqVariation[] =>
  [...variations].sort(
    (a, b) =>
      Number(a.status !== "Pending") - Number(b.status !== "Pending") ||
      millisOf(b.requestedOn) - millisOf(a.requestedOn),
  );

export interface VariationFilters {
  search: string;
  status: "all" | VariationStatus;
  /** The company project's id, or "all". */
  project: string;
}

export const NO_VARIATION_FILTERS: VariationFilters = { search: "", status: "all", project: "all" };

/** The filters a register opens with: the open project's requests, or every project's when none is open. */
export const variationFiltersFor = (openProjectId: string | null | undefined): VariationFilters =>
  openProjectId ? { ...NO_VARIATION_FILTERS, project: openProjectId } : NO_VARIATION_FILTERS;

/** Requests waiting for a decision that the chosen project leaves out, so nobody overlooks them. */
export const pendingElsewhere = (variations: readonly BoqVariation[], project: string): number =>
  project === "all"
    ? 0
    : variations.filter((entry) => entry.status === "Pending" && entry.globalProjectId !== project).length;

export function filterVariations(variations: readonly BoqVariation[], filters: VariationFilters): BoqVariation[] {
  const words = filters.search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return variations.filter((variation) => {
    if (filters.status !== "all" && variation.status !== filters.status) return false;
    if (filters.project !== "all" && variation.globalProjectId !== filters.project) return false;
    if (!words.length) return true;
    const text = [
      variation.projectManagementProjectName,
      variation.boqSlNo,
      variation.description,
      variation.reason,
      variation.requestedByName,
      variation.decidedByName,
      variation.decisionNote,
    ]
      .join(" ")
      .toLowerCase();
    return words.every((word) => text.includes(word));
  });
}

export function variationCounts(variations: readonly BoqVariation[]): Record<VariationStatus, number> {
  const counts: Record<VariationStatus, number> = { Pending: 0, Approved: 0, Rejected: 0 };
  for (const { status } of variations) if (status in counts) counts[status] += 1;
  return counts;
}

/** Projects that have requests, by name, for the filter; the open one is among them even without any. */
export const variationProjects = (
  variations: readonly BoqVariation[],
  open?: { id: string; name: string } | null,
): Array<{ id: string; name: string }> =>
  [
    ...new Map([
      ...(open ? [[open.id, open.name || "This project"] as const] : []),
      ...variations.map((entry) => [entry.globalProjectId, entry.projectManagementProjectName || "No name"] as const),
    ]),
  ]
    .map(([id, name]) => ({ id, name }))
    .sort((a, b) => a.name.localeCompare(b.name));

const dateOf = (value: BoqVariation["requestedOn"]): Date | null => value?.toDate?.() ?? null;

/** "05 Dec 2026", or nothing for a date not recorded. */
export const formatVariationDate = (value: BoqVariation["requestedOn"]): string =>
  dateOf(value)?.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) ?? "";

/**
 * The same day for Excel. The workbook writer reads UTC, where the first hours of a day in India
 * still belong to the day before, so the day goes in at midnight UTC.
 */
const excelDay = (value: BoqVariation["requestedOn"]): Date | null => {
  const day = boqIsoDate(dateOf(value));
  return day ? new Date(`${day}T00:00:00Z`) : null;
};

/** A stored quantity, or a dash for one that never was a number. */
export const formatVariationQuantity = (value: number | null): string =>
  value !== null && Number.isFinite(value) ? formatQuantity(value) : "–";

const numberOrBlank = (value: number | null): number | null => (value !== null && Number.isFinite(value) ? value : null);

export const VARIATION_EXPORT_COLUMNS: ExcelColumn[] = [
  { header: "Project", key: "project", width: 34 },
  { header: "BOQ SL No", key: "serial", width: 14 },
  { header: "Description", key: "description", width: 60 },
  { header: "BOQ quantity", key: "boqQty", width: 16, numFmt: "#,##0.###" },
  { header: "Asked for", key: "requestedQty", width: 16, numFmt: "#,##0.###" },
  { header: "Above BOQ", key: "extra", width: 16, numFmt: "#,##0.###" },
  { header: "Variance %", key: "variance", width: 12, numFmt: "0.0" },
  { header: "Reason", key: "reason", width: 50 },
  { header: "Asked by", key: "requestedBy", width: 24 },
  { header: "Asked on", key: "requestedOn", width: 14, numFmt: "dd-mmm-yyyy" },
  { header: "Status", key: "status", width: 12 },
  { header: "Decided by", key: "decidedBy", width: 24 },
  { header: "Decided on", key: "decidedOn", width: 14, numFmt: "dd-mmm-yyyy" },
  { header: "Note", key: "note", width: 40 },
];

export const variationExportRow = (variation: BoqVariation): Record<string, unknown> => ({
  project: variation.projectManagementProjectName,
  serial: variation.boqSlNo,
  description: variation.description,
  boqQty: numberOrBlank(variation.boqQty),
  requestedQty: numberOrBlank(variation.requestedQty),
  extra: variationExtra(variation),
  variance: numberOrBlank(variation.variancePct),
  reason: variation.reason,
  requestedBy: variation.requestedByName,
  requestedOn: excelDay(variation.requestedOn),
  status: variation.status,
  decidedBy: variation.decidedByName ?? "",
  decidedOn: excelDay(variation.decidedOn),
  note: variation.decisionNote ?? "",
});
