/**
 * Baselines — the plan a project is measured against.
 *
 * The execution module already records planned dates: a PO has a start and end, a work package
 * has planned and actual dates, a tower activity has a planned window. What none of that gives is
 * a *frozen* plan. Those dates are edited as circumstances change, which is correct for running
 * the work and useless for measuring it — a project whose plan moves with reality is a project
 * that is always exactly on schedule.
 *
 * A baseline is therefore a snapshot: budget value and a planned window per control account, taken
 * once, approved, and thereafter read-only. Progress is compared to it; when the plan genuinely
 * changes, a *new* baseline is taken and the old one is retained as `Superseded`. The original can
 * never be deleted, because "how far have we drifted from what we promised" is a question that
 * outlives every re-plan.
 *
 * The one piece of real arithmetic in here is `computePlannedPct`, which answers "how much of this
 * account *should* be done by now" — the numerator of Planned Value. Asking a planner to draw a
 * curve per account would mean it never gets filled in, so the default is derived from the dates
 * alone and only overridden when somebody cares:
 *
 *   linear   — even spread. Right for supply and for anything rate-driven.
 *   sCurve   — slow start, fast middle, slow finish. Right for construction, and the default
 *              shape a client's own progress curve is drawn as.
 *   manual   — an explicit cumulative percentage per period, for a plan that follows neither.
 *
 * Pure (no Firebase, no React) so the curve and immutability rules are unit-testable with
 * `node --test`.
 */

import type { ExecutionLane } from "./project-control-progress.ts";

export const BASELINE_COLLECTION = "projectBaselines";
export const BASELINE_PERMISSION_RESOURCE = "Project Management.Baselines";

/**
 * `Tender` is what was priced at bid stage — kept because tender-versus-baseline is the first
 * question asked when margin moves. `B0` is the approved execution baseline; `B1`, `B2`… are
 * re-baselines (a recovery plan, an EOT-driven re-plan).
 */
export const BASELINE_TYPES = [
  "Tender",
  "B0",
  "B1",
  "B2",
  "B3",
  "B4",
  "B5",
  "B6",
  "B7",
  "B8",
  "B9",
] as const;
export type BaselineType = (typeof BASELINE_TYPES)[number];

export const BASELINE_STATUSES = ["Draft", "Approved", "Superseded"] as const;
export type BaselineStatus = (typeof BASELINE_STATUSES)[number];

export const CURVE_SHAPES = ["linear", "sCurve", "manual"] as const;
export type CurveShape = (typeof CURVE_SHAPES)[number];

/**
 * Which of the BOQ's two prices the budgets were taken from. `budget` is what the work should
 * cost, so it is what actual cost is compared with. `contract` is what the client pays: usable
 * when a BOQ carries no budget prices, but it has the margin in it, and so has any CPI worked out
 * against it.
 */
export const BASELINE_VALUE_BASES = ["budget", "contract"] as const;
export type BaselineValueBasis = (typeof BASELINE_VALUE_BASES)[number];

export const baselineValueBasisLabels: Record<BaselineValueBasis, string> = {
  budget: "Budget price",
  contract: "Contract value",
};

export interface BaselineLine {
  /**
   * The account the budget belongs to. There is no screen for control accounts, so a line made from
   * the BOQ carries the key of its BOQ group (`boqGroupKey`: scope, then category) — stable across
   * baselines, which is what lets two of them be compared and progress be matched to the plan.
   */
  controlAccountId: string;
  /** Set only when baselining at BOQ-line granularity; usually the account is enough. */
  boqItemId?: string;
  /** The account's share of BAC. Summed across lines, this is the project's budget. */
  budgetValue: number;
  plannedStartDate: string;
  plannedEndDate: string;
  curveShape: CurveShape;
  /** periodKey (`YYYY-MM`) → cumulative planned %, when `curveShape` is `manual`. */
  manualCurve?: Record<string, number>;
  /* What the group was when the line was made: there is no account record to read it from later. */
  label?: string;
  scope?: string;
  category?: string;
  lane?: ExecutionLane;
  /** BOQ lines in the group, and their value then — shown beside a budget typed by hand. */
  itemCount?: number;
  boqValue?: number;
}

export interface ProjectBaseline {
  id: string;
  globalProjectId: string;
  type: BaselineType;
  /** Increments across every baseline for the project, so ordering never depends on `type`. */
  version: number;
  label: string;
  status: BaselineStatus;
  /** yyyy-mm-dd — when this baseline became the one in force. */
  effectiveFrom?: string;
  approvedVia?: string;
  approvedOn?: string;
  approvedBy?: string;
  approvedByName?: string;
  /** yyyy-mm-dd, and the baseline that took over, once `Superseded`. */
  supersededOn?: string;
  supersededByLabel?: string;
  note?: string;
  /** Where the budgets came from. Absent on a baseline older than the choice: budget prices. */
  valueBasis?: BaselineValueBasis;
  /** The baseline this one was copied from. */
  copiedFromId?: string;
  copiedFromLabel?: string;
  /** Goes up with every save, so a save based on an older copy is refused. */
  revision?: number;
  lines: BaselineLine[];
  createdAt?: unknown;
  createdBy?: string;
  createdByName?: string;
  updatedAt?: unknown;
  updatedBy?: string;
  updatedByName?: string;
}

export type ProjectBaselineDraft = Omit<
  ProjectBaseline,
  "id" | "createdAt" | "createdBy" | "createdByName" | "updatedAt" | "updatedBy" | "updatedByName"
>;

export interface BaselineValidationError {
  field: keyof ProjectBaselineDraft | keyof BaselineLine | "lines";
  message: string;
  /** Index into `lines`, when the error is about one line rather than the baseline. */
  lineIndex?: number;
}

/* ── The planned-percentage curve ───────────────────────────────────────────────────────────── */

const parseLocalDate = (value?: string): Date | null => {
  if (!value) return null;
  const date = new Date(`${value}T00:00:00`);
  return Number.isNaN(date.getTime()) ? null : date;
};

const round2 = (value: number): number => Math.round(value * 100) / 100;

const startOfDay = (value: Date) =>
  new Date(value.getFullYear(), value.getMonth(), value.getDate());

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));

/**
 * Smoothstep: `3t² − 2t³`.
 *
 * Chosen over a beta distribution or a hand-tuned lookup because it is exactly 0 at t=0, exactly
 * 1 at t=1, monotonic in between, and has zero slope at both ends — which is what makes it read
 * as an S-curve rather than a diagonal with rounded corners. It also needs no parameters, so
 * there is nothing for a planner to get wrong.
 */
const smoothstep = (t: number) => t * t * (3 - 2 * t);

/** The period key a date falls in. `YYYY-MM`, the grain every Control-layer snapshot uses. */
export const periodKeyOf = (date: string): string => date.slice(0, 7);

const PERIOD_KEY = /^\d{4}-(0[1-9]|1[0-2])$/;
const DATE_KEY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export const isPeriodKey = (value: unknown): value is string =>
  typeof value === "string" && PERIOD_KEY.test(value);

/** A real calendar date as yyyy-mm-dd: "2026-02-31" is not one. */
export function isDateKey(value: unknown): value is string {
  if (typeof value !== "string" || !DATE_KEY.test(value)) return false;
  return Number(value.slice(8)) <= daysInPeriod(periodKeyOf(value));
}

function daysInPeriod(periodKey: string): number {
  return new Date(Number(periodKey.slice(0, 4)), Number(periodKey.slice(5, 7)), 0).getDate();
}

/** The last day of a month, yyyy-mm-dd. */
export const periodEndDate = (periodKey: string): string =>
  `${periodKey}-${String(daysInPeriod(periodKey)).padStart(2, "0")}`;

/** The month `months` after this one (before it, when negative). */
export function shiftPeriod(periodKey: string, months: number): string {
  const count = Number(periodKey.slice(0, 4)) * 12 + Number(periodKey.slice(5, 7)) - 1 + months;
  return `${String(Math.floor(count / 12)).padStart(4, "0")}-${String((count % 12) + 1).padStart(2, "0")}`;
}

/** Every month from one to another, both included; empty when they are not in order. */
export function periodKeysBetween(from: string, to: string): string[] {
  if (!isPeriodKey(from) || !isPeriodKey(to)) return [];
  const keys: string[] = [];
  // Fifty years: a mistyped year must not hang the page.
  for (let key = from; key <= to && keys.length < 600; key = shiftPeriod(key, 1)) keys.push(key);
  return keys;
}

/** "Nov 2026". */
export const formatPeriodKey = (periodKey: string): string =>
  isPeriodKey(periodKey)
    ? `${MONTH_NAMES[Number(periodKey.slice(5, 7)) - 1]} ${periodKey.slice(0, 4)}`
    : periodKey;

/**
 * How much of a line should be complete by `asOfDate`, as a percentage.
 *
 * Guarantees the callers depend on: 0 before the start, exactly 100 on and after the end, and
 * monotonically non-decreasing in between. A line whose dates are missing or reversed returns 0
 * rather than throwing — an unplanned account contributes nothing to PV, which is correct and
 * shows up as a plan gap rather than as silent credit.
 */
export function computePlannedPct(
  line: Pick<BaselineLine, "plannedStartDate" | "plannedEndDate" | "curveShape" | "manualCurve">,
  asOfDate: string,
): number {
  const start = parseLocalDate(line.plannedStartDate);
  const end = parseLocalDate(line.plannedEndDate);
  const asOf = parseLocalDate(asOfDate);
  if (!start || !end || !asOf || end.getTime() < start.getTime()) return 0;

  if (line.curveShape === "manual") return manualCurvePct(line.manualCurve, asOfDate);

  if (asOf.getTime() < start.getTime()) return 0;
  if (asOf.getTime() >= end.getTime()) return 100;

  const totalMs = end.getTime() - start.getTime();
  // A single-day window has no span to interpolate across: it is either due or not.
  if (totalMs <= 0) return 100;
  const t = clamp01((asOf.getTime() - start.getTime()) / totalMs);
  const fraction = line.curveShape === "sCurve" ? smoothstep(t) : t;
  return Math.round(fraction * 10000) / 100;
}

/**
 * Reads a manual curve. The stored value is *cumulative*, so the answer is the latest period at or
 * before the date — and a date past the last stated period holds at that period's value rather
 * than jumping to 100, because a manual curve that stops at 80% is stating a plan that does not
 * finish, and inventing the remaining 20% would hide that.
 */
function manualCurvePct(
  curve: Record<string, number> | undefined,
  asOfDate: string,
): number {
  if (!curve) return 0;
  const target = periodKeyOf(asOfDate);
  let best: number | null = null;
  let bestKey = "";
  for (const [key, value] of Object.entries(curve)) {
    if (key > target) continue;
    if (best === null || key > bestKey) {
      best = Number(value);
      bestKey = key;
    }
  }
  if (best === null || !Number.isFinite(best)) return 0;
  return Math.min(100, Math.max(0, Math.round(best * 100) / 100));
}

/* ── Planned Value ──────────────────────────────────────────────────────────────────────────── */

export interface PlannedValueLine {
  controlAccountId: string;
  boqItemId?: string;
  budgetValue: number;
  plannedPct: number;
  plannedValue: number;
}

export interface PlannedValueResult {
  /** Σ budgetValue — the project's Budget At Completion. */
  bac: number;
  /** Σ budgetValue × plannedPct — Planned Value as of the date. */
  pv: number;
  /** PV as a percentage of BAC, for the headline "we should be N% done". */
  plannedPct: number;
  lines: PlannedValueLine[];
}

/** Planned Value across a baseline, as of a date. The PV half of every EVM figure. */
export function computeBaselinePlannedValue(
  lines: readonly BaselineLine[],
  asOfDate: string,
): PlannedValueResult {
  const detail: PlannedValueLine[] = lines.map((line) => {
    const plannedPct = computePlannedPct(line, asOfDate);
    return {
      controlAccountId: line.controlAccountId,
      boqItemId: line.boqItemId,
      budgetValue: line.budgetValue,
      plannedPct,
      plannedValue: Math.round(line.budgetValue * plannedPct) / 100,
    };
  });

  const bac = detail.reduce((sum, line) => sum + line.budgetValue, 0);
  const pv = Math.round(detail.reduce((sum, line) => sum + line.plannedValue, 0) * 100) / 100;

  return {
    bac: Math.round(bac * 100) / 100,
    pv,
    plannedPct: bac > 0 ? Math.round((pv / bac) * 10000) / 100 : 0,
    lines: detail,
  };
}

/** The baseline's own planned window — the earliest start and latest end across its lines. */
export function baselineWindow(
  lines: readonly BaselineLine[],
): { startDate: string | null; endDate: string | null } {
  let startDate: string | null = null;
  let endDate: string | null = null;
  for (const line of lines) {
    if (line.plannedStartDate && (!startDate || line.plannedStartDate < startDate)) {
      startDate = line.plannedStartDate;
    }
    if (line.plannedEndDate && (!endDate || line.plannedEndDate > endDate)) {
      endDate = line.plannedEndDate;
    }
  }
  return { startDate, endDate };
}

export interface PlannedCurvePoint {
  /** yyyy-mm-dd the figures are as of. */
  date: string;
  plannedValue: number;
  plannedPct: number;
}

/** The plan drawn out: the day it starts, the end of every month, and the day it finishes. */
export function plannedCurve(lines: readonly BaselineLine[]): PlannedCurvePoint[] {
  const { startDate, endDate } = baselineWindow(lines);
  if (!isDateKey(startDate) || !isDateKey(endDate) || endDate < startDate) return [];
  const dates = [
    startDate,
    ...periodKeysBetween(periodKeyOf(startDate), periodKeyOf(endDate))
      .map(periodEndDate)
      .filter((date) => date > startDate && date < endDate),
    ...(endDate > startDate ? [endDate] : []),
  ];
  return dates.map((date) => {
    const { pv, plannedPct } = computeBaselinePlannedValue(lines, date);
    return { date, plannedValue: pv, plannedPct };
  });
}

export interface PlannedCurveRow extends PlannedCurvePoint {
  /** The date again: a table row needs an id. */
  id: string;
  /** Milliseconds, for a time axis. */
  time: number;
  /** The other plan on the same day, when one was given. */
  otherValue?: number;
  otherPct?: number;
}

/** A plan's curve, and another's beside it, each read on every date of either. Empty until a line is dated. */
export function plannedCurveRows(
  lines: readonly BaselineLine[],
  other?: readonly BaselineLine[],
): PlannedCurveRow[] {
  const own = plannedCurve(lines);
  if (!own.length) return [];
  const dates = new Set([...own, ...plannedCurve(other ?? [])].map((point) => point.date));
  return [...dates].sort().map((date): PlannedCurveRow => {
    const { pv, plannedPct } = computeBaselinePlannedValue(lines, date);
    const beside = other ? computeBaselinePlannedValue(other, date) : null;
    return {
      id: date,
      date,
      time: Date.parse(`${date}T00:00:00Z`),
      plannedValue: pv,
      plannedPct,
      ...(beside ? { otherValue: beside.pv, otherPct: beside.plannedPct } : {}),
    };
  });
}

/**
 * Where a time axis is marked: the first of a month, every so many months so that there are never
 * more than `most`, on round ones (January, April, July…). A window with no two of them in it is
 * marked at its ends instead.
 */
export function axisDates(from: string, to: string, most = 8): string[] {
  const starts = periodKeysBetween(periodKeyOf(from), periodKeyOf(to))
    .map((periodKey) => `${periodKey}-01`)
    .filter((date) => date >= from);
  const step = [1, 2, 3, 6, 12, 24, 60].find((months) => starts.length / months <= most) ?? 120;
  const marks = starts.filter(
    (date) => (Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7)) - 1) % step === 0,
  );
  return marks.length > 1 ? marks : [...new Set([from, to])];
}

/* ── Which baseline is in force ─────────────────────────────────────────────────────────────── */

export function sortBaselines(baselines: readonly ProjectBaseline[]): ProjectBaseline[] {
  return [...baselines].sort((a, b) => a.version - b.version);
}

/**
 * The approved baseline currently in force: the highest-version `Approved` one. `Tender` is
 * excluded — it is a pricing record, not an execution plan, and measuring progress against the
 * tender would flatter every project that has since been re-planned.
 */
export function resolveActiveBaseline(
  baselines: readonly ProjectBaseline[],
): ProjectBaseline | null {
  const candidates = baselines.filter(
    (baseline) => baseline.status === "Approved" && baseline.type !== "Tender",
  );
  return sortBaselines(candidates).at(-1) ?? null;
}

/** The tender baseline, for the tender-vs-baseline-vs-forecast comparison in §18. */
export function resolveTenderBaseline(
  baselines: readonly ProjectBaseline[],
): ProjectBaseline | null {
  return baselines.find((baseline) => baseline.type === "Tender") ?? null;
}

/** The first approved execution baseline — the "what we originally promised" reference that
 *  survives every re-baseline. */
export function resolveOriginalBaseline(
  baselines: readonly ProjectBaseline[],
): ProjectBaseline | null {
  const approved = sortBaselines(
    baselines.filter((baseline) => baseline.type !== "Tender" && baseline.status !== "Draft"),
  );
  return approved[0] ?? null;
}

export function nextBaselineVersion(baselines: readonly ProjectBaseline[]): number {
  return baselines.reduce((highest, baseline) => Math.max(highest, baseline.version), -1) + 1;
}

/**
 * The original approved baseline can never be deleted — it is the only record of what was
 * originally committed to, and every drift figure is measured from it. A Draft is freely
 * deletable; a Superseded baseline is retained because a re-baseline's own justification usually
 * lives in the one it replaced.
 */
export function canDeleteBaseline(
  baseline: ProjectBaseline,
  all: readonly ProjectBaseline[],
): boolean {
  if (baseline.status === "Draft") return true;
  const original = resolveOriginalBaseline(all);
  if (original && original.id === baseline.id) return false;
  return baseline.status !== "Approved";
}

/** Approving a baseline supersedes the one it replaces. Returned rather than mutated so the
 *  caller can do both writes in one transaction. A tender replaces nothing: it is a pricing record,
 *  and approving one must not take the plan in force away. */
export function baselinesSupersededBy(
  baseline: ProjectBaseline,
  all: readonly ProjectBaseline[],
): string[] {
  if (baseline.type === "Tender") return [];
  return all
    .filter(
      (candidate) =>
        candidate.id !== baseline.id &&
        candidate.status === "Approved" &&
        candidate.type !== "Tender" &&
        candidate.version < baseline.version,
    )
    .map((candidate) => candidate.id);
}

export interface BaselineApprovalPlan {
  /** The version it is approved as. */
  version: number;
  /** The baselines it takes over from; none for a tender or the first one. */
  supersedes: ProjectBaseline[];
}

/**
 * What approving a draft does. The baseline in force is the approved one with the highest version,
 * so a draft started before the current one was approved takes the next version — approved under its
 * own, it would be in force nowhere.
 */
export function planBaselineApproval(
  baseline: ProjectBaseline,
  all: readonly ProjectBaseline[],
): BaselineApprovalPlan {
  const others = all.filter((candidate) => candidate.id !== baseline.id);
  const overtaken = others.some(
    (candidate) => candidate.status !== "Draft" && candidate.version >= baseline.version,
  );
  const version = overtaken ? nextBaselineVersion([...others, baseline]) : baseline.version;
  const superseded = new Set(baselinesSupersededBy({ ...baseline, version }, all));
  return { version, supersedes: all.filter((candidate) => superseded.has(candidate.id)) };
}

/** The kind a new draft starts as: B0 until there is an execution baseline, then the next one up. */
export function suggestBaselineType(all: readonly ProjectBaseline[]): BaselineType {
  const highest = all.reduce((most, baseline) => Math.max(most, BASELINE_TYPES.indexOf(baseline.type)), 0);
  return BASELINE_TYPES[Math.min(highest + 1, BASELINE_TYPES.length - 1)];
}

/** A copy to re-plan from: same lines, nothing of its approval. */
export function copyBaselineAsDraft(
  source: ProjectBaseline,
  all: readonly ProjectBaseline[],
  draft: { type: BaselineType; label: string },
): ProjectBaselineDraft {
  return {
    globalProjectId: source.globalProjectId,
    type: draft.type,
    version: nextBaselineVersion(all),
    label: draft.label,
    status: "Draft",
    valueBasis: source.valueBasis,
    copiedFromId: source.id,
    copiedFromLabel: source.label,
    lines: source.lines.map((line) => ({
      ...line,
      ...(line.manualCurve ? { manualCurve: { ...line.manualCurve } } : {}),
    })),
  };
}

/* ── Comparing two baselines ────────────────────────────────────────────────────────────────── */

/** The name a line is shown by. */
export const baselineLineLabel = (line: Pick<BaselineLine, "label" | "controlAccountId">): string =>
  line.label || line.controlAccountId;

export type BaselineChange = "same" | "changed" | "added" | "removed";

export interface BaselineCompareRow {
  /** The control account; the same in both baselines. */
  id: string;
  label: string;
  change: BaselineChange;
  from?: BaselineLine;
  to?: BaselineLine;
  /** to − from; a line in only one of them counts whole. */
  budgetChange: number;
  /** Days each end moved, positive is later. Absent unless both have the date. */
  startShiftDays?: number;
  endShiftDays?: number;
}

export interface BaselineComparison {
  rows: BaselineCompareRow[];
  fromTotal: number;
  toTotal: number;
  changedCount: number;
  finishShiftDays?: number;
}

const shiftBetween = (from?: string | null, to?: string | null): number | undefined =>
  isDateKey(from) && isDateKey(to) ? daysBetween(from, to) : undefined;

const sameCurve = (a: BaselineLine, b: BaselineLine): boolean => {
  if (a.curveShape !== b.curveShape) return false;
  if (a.curveShape !== "manual") return true;
  const keys = new Set([...Object.keys(a.manualCurve ?? {}), ...Object.keys(b.manualCurve ?? {})]);
  return [...keys].every((key) => a.manualCurve?.[key] === b.manualCurve?.[key]);
};

/** What changed between two baselines, line by line: those of the newer one first, in its order. */
export function compareBaselines(
  from: Pick<ProjectBaseline, "lines">,
  to: Pick<ProjectBaseline, "lines">,
): BaselineComparison {
  const keyOf = (line: BaselineLine) => `${line.controlAccountId}::${line.boqItemId ?? ""}`;
  const older = new Map(from.lines.map((line) => [keyOf(line), line]));
  const newer = new Set(to.lines.map(keyOf));
  const pairs = [
    ...to.lines.map((line) => ({ id: keyOf(line), from: older.get(keyOf(line)), to: line })),
    ...from.lines
      .filter((line) => !newer.has(keyOf(line)))
      .map((line) => ({ id: keyOf(line), from: line, to: undefined })),
  ];

  const rows = pairs.map((pair): BaselineCompareRow => {
    const { id, from: before, to: after } = pair;
    const budgetChange = round2((after?.budgetValue ?? 0) - (before?.budgetValue ?? 0));
    const startShiftDays = shiftBetween(before?.plannedStartDate, after?.plannedStartDate);
    const endShiftDays = shiftBetween(before?.plannedEndDate, after?.plannedEndDate);
    const isSame =
      before &&
      after &&
      budgetChange === 0 &&
      before.plannedStartDate === after.plannedStartDate &&
      before.plannedEndDate === after.plannedEndDate &&
      sameCurve(before, after);
    return {
      id,
      label: baselineLineLabel((after ?? before) as BaselineLine),
      change: !before ? "added" : !after ? "removed" : isSame ? "same" : "changed",
      from: before,
      to: after,
      budgetChange,
      startShiftDays,
      endShiftDays,
    };
  });

  const total = (lines: readonly BaselineLine[]) =>
    round2(lines.reduce((sum, line) => sum + line.budgetValue, 0));
  return {
    rows,
    fromTotal: total(from.lines),
    toTotal: total(to.lines),
    changedCount: rows.filter((row) => row.change !== "same").length,
    finishShiftDays: shiftBetween(baselineWindow(from.lines).endDate, baselineWindow(to.lines).endDate),
  };
}

/** What is different about a line, in a few words: "Budget, finish". */
export function baselineChangeWords(row: BaselineCompareRow): string {
  const { from, to } = row;
  if (!from) return "Added";
  if (!to) return "Taken out";
  const changed = [
    row.budgetChange !== 0 ? "budget" : "",
    from.plannedStartDate !== to.plannedStartDate ? "start" : "",
    from.plannedEndDate !== to.plannedEndDate ? "finish" : "",
    sameCurve(from, to) ? "" : "spread",
  ].filter(Boolean);
  if (!changed.length) return "Nothing";
  const words = changed.join(", ");
  return words[0].toUpperCase() + words.slice(1);
}

/* ── Schedule exposure (§6) ─────────────────────────────────────────────────────────────────── */

export interface ScheduleExposure {
  originalCompletionDate: string | null;
  approvedCompletionDate: string | null;
  forecastCompletionDate: string | null;
  /** Forecast vs the currently approved date. Positive means late. */
  grossForecastDelayDays: number;
  approvedEotDays: number;
  /** Delay not covered by an approved EOT — the days that carry LD risk. */
  netExposureDays: number;
}

/**
 * §6's table. Deliberately takes the three dates rather than deriving them, because they come from
 * three different owners: the original baseline, the contract (as amended by EOT), and the
 * forecast. Computing them in one place would couple this module to all three.
 */
export function summariseScheduleExposure(input: {
  originalCompletionDate?: string | null;
  approvedCompletionDate?: string | null;
  forecastCompletionDate?: string | null;
  approvedEotDays?: number;
}): ScheduleExposure {
  const original = input.originalCompletionDate ?? null;
  const approved = input.approvedCompletionDate ?? original;
  const forecast = input.forecastCompletionDate ?? null;
  const approvedEotDays = Math.max(0, input.approvedEotDays ?? 0);

  const grossForecastDelayDays =
    approved && forecast ? Math.max(0, daysBetween(approved, forecast)) : 0;

  return {
    originalCompletionDate: original,
    approvedCompletionDate: approved,
    forecastCompletionDate: forecast,
    grossForecastDelayDays,
    approvedEotDays,
    // Gross delay is measured against the *already-extended* date, so the EOT is not netted off
    // twice. What remains is genuinely uncovered.
    netExposureDays: grossForecastDelayDays,
  };
}

function daysBetween(from: string, to: string): number {
  const start = parseLocalDate(from);
  const end = parseLocalDate(to);
  if (!start || !end) return 0;
  return Math.round((startOfDay(end).getTime() - startOfDay(start).getTime()) / 86_400_000);
}

/* ── Validation ─────────────────────────────────────────────────────────────────────────────── */

export function validateBaseline(draft: ProjectBaselineDraft): BaselineValidationError[] {
  const errors: BaselineValidationError[] = [];

  if (!draft.label?.trim()) {
    errors.push({ field: "label", message: "Give this baseline a name, e.g. Approved plan B0." });
  }
  if (!draft.lines.length) {
    errors.push({ field: "lines", message: "A baseline needs at least one line." });
  }

  const seenAccounts = new Set<string>();
  draft.lines.forEach((line, lineIndex) => {
    if (!line.controlAccountId) {
      errors.push({
        field: "controlAccountId",
        message: "Every line must belong to a control account.",
        lineIndex,
      });
    } else {
      // Two lines for one account would double-count its budget into BAC.
      const key = `${line.controlAccountId}::${line.boqItemId ?? ""}`;
      if (seenAccounts.has(key)) {
        errors.push({
          field: "controlAccountId",
          message: "This BOQ group already has a line in this baseline.",
          lineIndex,
        });
      }
      seenAccounts.add(key);
    }

    if (!(line.budgetValue > 0)) {
      errors.push({
        field: "budgetValue",
        message: "Budget value must be greater than zero.",
        lineIndex,
      });
    }
    if (!line.plannedStartDate) {
      errors.push({ field: "plannedStartDate", message: "A planned start is required.", lineIndex });
    }
    if (!line.plannedEndDate) {
      errors.push({ field: "plannedEndDate", message: "A planned end is required.", lineIndex });
    }
    if (
      line.plannedStartDate &&
      line.plannedEndDate &&
      line.plannedEndDate < line.plannedStartDate
    ) {
      errors.push({
        field: "plannedEndDate",
        message: "Planned end cannot be before planned start.",
        lineIndex,
      });
    }

    if (line.curveShape === "manual") {
      const entries = Object.entries(line.manualCurve ?? {});
      if (!entries.length) {
        errors.push({
          field: "manualCurve",
          message: "A month-by-month plan needs a figure for at least one period.",
          lineIndex,
        });
      }
      // Cumulative means non-decreasing. A curve that dips is stating that completed work became
      // uncompleted, which would make PV go backwards.
      const sorted = entries.sort(([a], [b]) => a.localeCompare(b));
      let previous = -Infinity;
      for (const [key, value] of sorted) {
        const pct = Number(value);
        if (!Number.isFinite(pct) || pct < 0 || pct > 100) {
          errors.push({
            field: "manualCurve",
            message: `${formatPeriodKey(key)} must be a cumulative percentage between 0 and 100.`,
            lineIndex,
          });
        } else if (pct < previous) {
          errors.push({
            field: "manualCurve",
            message: `${formatPeriodKey(key)} is lower than the period before it — the curve is cumulative.`,
            lineIndex,
          });
        }
        previous = Math.max(previous, pct);
      }
    }
  });

  return errors;
}

/** The extra bar before a baseline becomes the thing progress is measured against. */
export function canApproveBaseline(draft: ProjectBaselineDraft): BaselineValidationError[] {
  const errors = validateBaseline(draft);
  if (!draft.effectiveFrom) {
    errors.push({
      field: "effectiveFrom",
      message: "Set the date this baseline takes effect before approving it.",
    });
  }
  return errors;
}

/**
 * Everything standing between a draft and its approval on a given day. A baseline is in force from
 * the moment it is approved, so it cannot be approved with a date still to come.
 */
export function baselineApprovalProblems(
  draft: ProjectBaselineDraft,
  today: string,
): BaselineValidationError[] {
  const errors = canApproveBaseline(draft);
  if (draft.effectiveFrom && draft.effectiveFrom > today) {
    errors.push({
      field: "effectiveFrom",
      message: "A baseline is in force as soon as it is approved, so this date cannot be later than today.",
    });
  }
  return errors;
}

/** Months a manual curve can be filled in for: from the line's start to its finish. */
export const manualCurvePeriods = (
  line: Pick<BaselineLine, "plannedStartDate" | "plannedEndDate">,
): string[] =>
  isDateKey(line.plannedStartDate) && isDateKey(line.plannedEndDate)
    ? periodKeysBetween(periodKeyOf(line.plannedStartDate), periodKeyOf(line.plannedEndDate))
    : [];

/** The share of a line its plan ever reaches: a manual curve may stop short of 100%, and says so. */
export const finalPlannedPct = (
  line: Pick<BaselineLine, "plannedStartDate" | "plannedEndDate" | "curveShape" | "manualCurve">,
): number => computePlannedPct(line, line.plannedEndDate);

/* ── Editing a draft ────────────────────────────────────────────────────────────────────────── */

export type BaselineLineChanges = Partial<
  Pick<BaselineLine, "budgetValue" | "plannedStartDate" | "plannedEndDate" | "curveShape" | "manualCurve">
>;

/**
 * A line with a planner's changes. Its month-by-month figures stay only while it is planned that way,
 * and only for months inside its dates: a figure left outside them would still be read as the plan,
 * with nowhere on screen to see or correct it.
 */
export function changeBaselineLine(line: BaselineLine, changes: BaselineLineChanges): BaselineLine {
  const { manualCurve, ...next } = { ...line, ...changes };
  if (next.curveShape !== "manual") return next;
  const months = new Set(manualCurvePeriods(next));
  return {
    ...next,
    manualCurve: Object.fromEntries(
      Object.entries(manualCurve ?? {}).filter(([periodKey]) => months.has(periodKey)),
    ),
  };
}

/** Month-by-month figures to start typing from: where a straight line or an S-curve stands as each month ends. */
export function manualCurveFrom(
  line: Pick<BaselineLine, "plannedStartDate" | "plannedEndDate">,
  shape: Exclude<CurveShape, "manual">,
): Record<string, number> {
  const planned = { ...line, curveShape: shape };
  return Object.fromEntries(
    manualCurvePeriods(line).map((periodKey) => [
      periodKey,
      Math.round(computePlannedPct(planned, periodEndDate(periodKey))),
    ]),
  );
}

export interface BaselineFinding {
  key: "label" | "lines" | "effectiveFrom" | "duplicate" | "budget" | "dates" | "reversed" | "months" | "unfinished";
  /** It has to be put right before the baseline can be approved. */
  blocks: boolean;
  title: string;
  detail: string;
  /** The lines it is about, by control account; empty when it is about the baseline itself. */
  lineIds: string[];
}

function findingKeyOf(error: BaselineValidationError, lines: readonly BaselineLine[]): BaselineFinding["key"] {
  switch (error.field) {
    case "label":
    case "effectiveFrom":
      return error.field;
    case "controlAccountId":
      return "duplicate";
    case "budgetValue":
      return "budget";
    case "manualCurve":
      return "months";
    case "plannedStartDate":
      return "dates";
    case "plannedEndDate":
      return lines[error.lineIndex ?? -1]?.plannedEndDate ? "reversed" : "dates";
    default:
      return "lines";
  }
}

/**
 * What to put right in a draft, one finding for each kind of problem rather than one for each line:
 * a baseline fresh from the BOQ can have forty lines without a date, and that is one thing to do.
 */
export function baselineFindings(draft: ProjectBaselineDraft, today: string): BaselineFinding[] {
  const problems = new Map<BaselineFinding["key"], { message: string; lines: Set<number> }>();
  for (const error of baselineApprovalProblems(draft, today)) {
    const key = findingKeyOf(error, draft.lines);
    const problem = problems.get(key) ?? { message: error.message, lines: new Set<number>() };
    if (error.lineIndex !== undefined) problem.lines.add(error.lineIndex);
    problems.set(key, problem);
  }

  const named = (indexes: readonly number[]): string => {
    const names = indexes.map((index) => baselineLineLabel(draft.lines[index]));
    return names.length <= 3 ? names.join("; ") : `${names.slice(0, 3).join("; ")} and ${names.length - 3} more`;
  };
  const count = (lines: number, one: string, many: string): string =>
    lines === 1 ? `1 line ${one}` : `${lines} lines ${many}`;

  const findings = [...problems].map(([key, { message, lines }]): BaselineFinding => {
    const indexes = [...lines];
    const said: Record<BaselineFinding["key"], [title: string, detail: string]> = {
      label: ["It has no name", message],
      lines: ["It has no lines", message],
      effectiveFrom: ["The date it is in force from", message],
      duplicate: [count(indexes.length, "repeats a BOQ group", "repeat a BOQ group"), `Take out: ${named(indexes)}.`],
      budget: [
        count(indexes.length, "has no budget", "have no budget"),
        `Enter one, or take the line out: ${named(indexes)}.`,
      ],
      dates: [
        count(indexes.length, "has no planned dates", "have no planned dates"),
        `Each line needs a start and a finish: ${named(indexes)}.`,
      ],
      reversed: [count(indexes.length, "finishes before it starts", "finish before they start"), `${named(indexes)}.`],
      months: [
        count(indexes.length, "has a mistake in its monthly plan", "have a mistake in their monthly plan"),
        indexes.length === 1 ? `${named(indexes)}: ${message}` : `${named(indexes)}.`,
      ],
      unfinished: ["", ""],
    };
    return {
      key,
      blocks: true,
      title: said[key][0],
      detail: said[key][1],
      lineIds: indexes.map((index) => draft.lines[index].controlAccountId),
    };
  });

  // Allowed, because a plan may say it does not finish; said, because it is usually a slip.
  const inError = problems.get("months")?.lines;
  const unfinished = draft.lines.flatMap((line, index) =>
    line.curveShape === "manual" && line.plannedEndDate && !inError?.has(index) && finalPlannedPct(line) < 100
      ? [index]
      : [],
  );
  if (unfinished.length) {
    findings.push({
      key: "unfinished",
      blocks: false,
      title: count(unfinished.length, "is never planned to be complete", "are never planned to be complete"),
      detail: `The monthly plan stops short of 100%: ${named(unfinished)}.`,
      lineIds: unfinished.map((index) => draft.lines[index].controlAccountId),
    });
  }
  return findings;
}

/* ── Reading a stored baseline ──────────────────────────────────────────────────────────────── */

const readText = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim() ? value.trim() : undefined;

const readNumber = (value: unknown): number | undefined => {
  const parsed =
    typeof value === "number" ? value : Number(String(value ?? "").replace(/,/g, "").trim() || NaN);
  return Number.isFinite(parsed) ? parsed : undefined;
};

const readOneOf = <T extends string>(options: readonly T[], value: unknown): T | undefined =>
  options.find((option) => option === value);

const LANES: readonly ExecutionLane[] = ["supply", "civil", "erection"];

/** Fields left out rather than set to `undefined`, which Firestore refuses to store. */
const withoutBlanks = <T extends object>(record: T): T =>
  Object.fromEntries(Object.entries(record).filter(([, value]) => value !== undefined)) as T;

function readBaselineLine(raw: unknown): BaselineLine | null {
  const stored = (raw ?? {}) as Record<string, unknown>;
  const controlAccountId = readText(stored.controlAccountId);
  if (!controlAccountId) return null;
  const curve = Object.entries((stored.manualCurve ?? {}) as Record<string, unknown>)
    .map(([key, value]) => [key, readNumber(value)] as const)
    .filter((entry): entry is readonly [string, number] => isPeriodKey(entry[0]) && entry[1] !== undefined);
  return withoutBlanks<BaselineLine>({
    controlAccountId,
    boqItemId: readText(stored.boqItemId),
    budgetValue: readNumber(stored.budgetValue) ?? 0,
    plannedStartDate: isDateKey(stored.plannedStartDate) ? stored.plannedStartDate : "",
    plannedEndDate: isDateKey(stored.plannedEndDate) ? stored.plannedEndDate : "",
    curveShape: readOneOf(CURVE_SHAPES, stored.curveShape) ?? "linear",
    manualCurve: curve.length ? Object.fromEntries(curve) : undefined,
    label: readText(stored.label),
    scope: readText(stored.scope),
    category: readText(stored.category),
    lane: readOneOf(LANES, stored.lane),
    itemCount: readNumber(stored.itemCount),
    boqValue: readNumber(stored.boqValue),
  });
}

/**
 * Reads one stored baseline. A field that is missing or malformed reads as empty, so one bad
 * document cannot take the page down, and a status that is not recognised reads as Superseded:
 * neither in force nor open to editing.
 */
export function readBaseline(id: string, raw: unknown): ProjectBaseline {
  const stored = (raw ?? {}) as Record<string, unknown>;
  const date = (value: unknown) => (isDateKey(value) ? value : undefined);
  return withoutBlanks<ProjectBaseline>({
    id,
    globalProjectId: readText(stored.globalProjectId) ?? "",
    type: readOneOf(BASELINE_TYPES, stored.type) ?? "B0",
    version: readNumber(stored.version) ?? 0,
    label: readText(stored.label) ?? "",
    status: readOneOf(BASELINE_STATUSES, stored.status) ?? "Superseded",
    effectiveFrom: date(stored.effectiveFrom),
    approvedVia: readText(stored.approvedVia),
    approvedOn: date(stored.approvedOn),
    approvedBy: readText(stored.approvedBy),
    approvedByName: readText(stored.approvedByName),
    supersededOn: date(stored.supersededOn),
    supersededByLabel: readText(stored.supersededByLabel),
    note: readText(stored.note),
    valueBasis: readOneOf(BASELINE_VALUE_BASES, stored.valueBasis),
    copiedFromId: readText(stored.copiedFromId),
    copiedFromLabel: readText(stored.copiedFromLabel),
    revision: readNumber(stored.revision) ?? 0,
    lines: (Array.isArray(stored.lines) ? stored.lines : [])
      .map(readBaselineLine)
      .filter((line): line is BaselineLine => line !== null),
    createdAt: stored.createdAt,
    createdBy: readText(stored.createdBy),
    createdByName: readText(stored.createdByName),
    updatedAt: stored.updatedAt,
    updatedBy: readText(stored.updatedBy),
    updatedByName: readText(stored.updatedByName),
  });
}

export const baselineStatusStyles: Record<BaselineStatus, string> = {
  Draft: "bg-muted text-muted-foreground",
  Approved: "bg-emerald-100 text-emerald-700",
  Superseded: "bg-slate-100 text-slate-600",
};

export const curveShapeLabels: Record<CurveShape, string> = {
  linear: "Linear",
  sCurve: "S-curve",
  manual: "Month by month",
};
