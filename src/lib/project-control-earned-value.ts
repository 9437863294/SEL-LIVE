/**
 * Earned value — the plan, the work done and the money spent, held against each other.
 *
 * `project-control-evm.ts` has the arithmetic. This decides what may be put into it, and what must
 * be said when something may not:
 *
 *  - **Earned value is only known for today.** The registers say what has been done, not when it had
 *    been done by, so a past date has earned value only if that month's figures were saved at the
 *    time (`EvmSnapshot`). Otherwise there is a plan for the date and nothing to hold against it.
 *  - **Not recorded is not zero.** A figure that cannot be worked out comes back without a value and
 *    with the reason, for the screen to show in its place.
 *  - **Progress is the BOQ's, money is the baseline's.** A line has earned its approved budget times
 *    the share of its BOQ group that is done, so earned value never passes the budget and does not
 *    move because somebody corrected a price in the BOQ.
 *
 * Pure (no Firebase, no React) so every one of these is unit-testable with `node --test`.
 */

import { formatINRCompact } from "./bill-tracking/money.ts";
import {
  baselineLineLabel,
  baselineWindow,
  computeBaselinePlannedValue,
  formatPeriodKey,
  isDateKey,
  isPeriodKey,
  periodEndDate,
  periodKeyOf,
  plannedCurve,
  shiftPeriod,
  type BaselineLine,
  type BaselineValueBasis,
  type ProjectBaseline,
} from "./project-control-baseline.ts";
import type { BoqGroup } from "./project-control-boq-groups.ts";
import { LANE_LABELS, costToDate, missingCostPeriods, type ActualCost, type CostToDate } from "./project-control-cost.ts";
import { computeEvm, evmIndexHealth, type EvmHealth } from "./project-control-evm.ts";
import type { ProgressMeasurement, ProgressSource } from "./project-control-measurement.ts";
import { EXECUTION_LANES, type ExecutionLane } from "./project-control-progress.ts";
import type { ProjectControlSettings, RiskProbabilityBand } from "./project-control-settings.ts";

/** `projects/{globalProjectId}/projectEvmSnapshots/{periodKey}`: one month's figures, as saved. */
export const EVM_SNAPSHOT_COLLECTION = "projectEvmSnapshots";

const round2 = (value: number): number => Math.round(value * 100) / 100;
const total = (values: readonly number[]): number => round2(values.reduce((sum, value) => sum + value, 0));

/* ── Today's earned value ───────────────────────────────────────────────────────────────────── */

export interface EarnedLine {
  /** The baseline line's control account. */
  id: string;
  label: string;
  scope: string;
  category: string;
  lane: ExecutionLane;
  budgetValue: number;
  plannedPct: number;
  plannedValue: number;
  /** Absent when nothing can say how far the line has come; `problem` says why. */
  earnedPct?: number;
  earnedValue?: number;
  verifiedValue?: number;
  /** Measured in a JMC and not certified: not in `earnedValue`. */
  uncertifiedValue: number;
  source?: ProgressSource;
  problem?: string;
}

/** One scope's part of the figures. `ev` is absent when none of its lines can be measured. */
export interface LaneFigures {
  lane: ExecutionLane;
  bac: number;
  pv: number;
  ev?: number;
  verifiedEv?: number;
}

export interface EarnedValue {
  asOfDate: string;
  bac: number;
  pv: number;
  ev?: number;
  verifiedEv?: number;
  uncertifiedValue: number;
  lanes: LaneFigures[];
  lines: EarnedLine[];
  /** Baseline lines nothing can measure: in the budget, counted as not earned. */
  unmeasured: EarnedLine[];
  /** BOQ groups with a value the baseline has no line for: outside the budget altogether. */
  outside: Array<{ label: string; value: number }>;
  /** BOQ lines without a price beside priced ones: what is done on them moves nothing. */
  unpricedLines: number;
  /** Groups whose scope is none of the three, read as supply because nothing else would be. */
  assumedSupply: string[];
}

/** Adds up what is known; `undefined` when nothing is. */
const totalKnown = (values: ReadonlyArray<number | undefined>): number | undefined => {
  const known = values.filter((value): value is number => value !== undefined);
  return known.length ? total(known) : undefined;
};

/** The baseline held against today's progress. */
export function computeEarnedValue(
  baseline: Pick<ProjectBaseline, "lines" | "valueBasis">,
  measurement: ProgressMeasurement,
  asOfDate: string,
): EarnedValue {
  const planned = computeBaselinePlannedValue(baseline.lines, asOfDate);
  const groups = new Map(measurement.groups.map((group) => [group.key, group]));

  const lines = baseline.lines.map((line, index): EarnedLine => {
    const group = groups.get(line.controlAccountId);
    const progress = measurement.progress.get(line.controlAccountId);
    const earned = progress?.earned;
    const problem = !group
      ? "The BOQ no longer has any line in this group."
      : earned === undefined
        ? (progress?.problem ?? "Nothing records progress for it.")
        : undefined;
    return {
      id: line.controlAccountId,
      label: baselineLineLabel(line),
      scope: line.scope ?? group?.scope ?? "",
      category: line.category ?? group?.category ?? "",
      lane: line.lane ?? group?.lane ?? "supply",
      budgetValue: line.budgetValue,
      plannedPct: planned.lines[index].plannedPct,
      plannedValue: planned.lines[index].plannedValue,
      uncertifiedValue: round2(line.budgetValue * (progress?.uncertified ?? 0)),
      ...(progress ? { source: progress.source } : {}),
      ...(problem
        ? { problem }
        : {
            earnedPct: round2((earned ?? 0) * 100),
            earnedValue: round2(line.budgetValue * (earned ?? 0)),
            verifiedValue: round2(line.budgetValue * (progress?.verified ?? 0)),
          }),
    };
  });

  const inBaseline = new Set(baseline.lines.map((line) => line.controlAccountId));
  const basis: BaselineValueBasis = baseline.valueBasis ?? "budget";
  const measured = measurement.groups.filter(
    (group) => inBaseline.has(group.key) && measurement.progress.get(group.key)?.earned !== undefined,
  );
  return {
    asOfDate,
    bac: planned.bac,
    pv: planned.pv,
    ev: totalKnown(lines.map((line) => line.earnedValue)),
    verifiedEv: totalKnown(lines.map((line) => line.verifiedValue)),
    uncertifiedValue: total(lines.map((line) => line.uncertifiedValue)),
    lanes: EXECUTION_LANES.flatMap((lane): LaneFigures[] => {
      const own = lines.filter((line) => line.lane === lane);
      if (!own.length) return [];
      return [
        {
          lane,
          bac: total(own.map((line) => line.budgetValue)),
          pv: total(own.map((line) => line.plannedValue)),
          ev: totalKnown(own.map((line) => line.earnedValue)),
          verifiedEv: totalKnown(own.map((line) => line.verifiedValue)),
        },
      ];
    }),
    lines,
    unmeasured: lines.filter((line) => line.earnedValue === undefined),
    outside: measurement.groups
      .filter((group) => !inBaseline.has(group.key))
      .map((group: BoqGroup) => ({ label: group.label, value: group.value[basis] }))
      .filter((group) => group.value > 0),
    unpricedLines: measured
      .filter((group) => group.value[basis] > 0)
      .reduce((count, group) => count + group.unpriced[basis], 0),
    assumedSupply: measured.filter((group) => group.isLaneAssumed).map((group) => group.label),
  };
}

/** The part of today's earned value that is recorded as done and that nobody has verified yet. */
export const unverifiedValue = (earned: Pick<EarnedValue, "ev" | "verifiedEv">): number =>
  Math.max(0, round2((earned.ev ?? 0) - (earned.verifiedEv ?? 0)));

/* ── The table of lines ─────────────────────────────────────────────────────────────────────── */

export const EARNED_LINE_SHOWS = {
  all: "Every line",
  behind: "Behind the plan",
  unmeasured: "Cannot be measured",
  waiting: "Waiting for certification",
} as const;
export type EarnedLineShow = keyof typeof EARNED_LINE_SHOWS;

export const EARNED_LINE_SORTS = {
  plan: "Baseline order",
  behind: "Furthest behind",
  budget: "Largest budget",
} as const;
export type EarnedLineSort = keyof typeof EARNED_LINE_SORTS;

export interface EarnedLineFilters {
  search: string;
  lane: ExecutionLane | "all";
  show: EarnedLineShow;
  sort: EarnedLineSort;
}

export const NO_EARNED_LINE_FILTERS: EarnedLineFilters = { search: "", lane: "all", show: "all", sort: "plan" };

export interface EarnedLineRow extends EarnedLine {
  /** Earned less planned value; below zero is behind. Absent for a line nothing can measure. */
  ahead?: number;
}

/** The lines to show. One that cannot be measured comes last when they are sorted by how far behind. */
export function earnedLineRows(lines: readonly EarnedLine[], filters: EarnedLineFilters): EarnedLineRow[] {
  const words = filters.search.toLowerCase().split(/\s+/).filter(Boolean);
  const rows = lines
    .map(
      (line): EarnedLineRow =>
        line.earnedValue === undefined ? line : { ...line, ahead: round2(line.earnedValue - line.plannedValue) },
    )
    .filter((row) => {
      if (filters.lane !== "all" && row.lane !== filters.lane) return false;
      if (filters.show === "behind" && !((row.ahead ?? 0) < 0)) return false;
      if (filters.show === "unmeasured" && row.ahead !== undefined) return false;
      if (filters.show === "waiting" && !(row.uncertifiedValue > 0)) return false;
      const text = `${row.label} ${row.scope} ${row.category}`.toLowerCase();
      return words.every((word) => text.includes(word));
    });
  if (filters.sort === "behind") return rows.sort((a, b) => (a.ahead ?? Infinity) - (b.ahead ?? Infinity));
  if (filters.sort === "budget") return rows.sort((a, b) => b.budgetValue - a.budgetValue);
  return rows;
}

/* ── A month's figures, saved ───────────────────────────────────────────────────────────────── */

export interface EvmSnapshot {
  id: string;
  /** The month the figures stand for. */
  periodKey: string;
  /** The day they were read from the registers. */
  asOfDate: string;
  baselineId: string;
  baselineLabel: string;
  valueBasis: BaselineValueBasis;
  bac: number;
  pv: number;
  ev: number;
  verifiedEv: number;
  lanes: LaneFigures[];
  revision: number;
  savedAt?: unknown;
  savedBy?: string;
  savedByName?: string;
}

/** What is stored for a month. Cost is not: it is recorded by month already, and often later. */
export type EvmSnapshotDraft = Omit<EvmSnapshot, "id" | "revision" | "savedAt" | "savedBy" | "savedByName">;

const amount = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) ? value : undefined;
const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

/** Reads one saved month, or `null` for a document without the figures that make it one. */
export function readEvmSnapshot(id: string, raw: unknown): EvmSnapshot | null {
  const stored = (raw ?? {}) as Record<string, unknown>;
  const { periodKey, asOfDate } = stored;
  const bac = amount(stored.bac);
  const pv = amount(stored.pv);
  const ev = amount(stored.ev);
  if (!isPeriodKey(periodKey) || !isDateKey(asOfDate) || bac === undefined || pv === undefined || ev === undefined) {
    return null;
  }
  const lanes = (Array.isArray(stored.lanes) ? (stored.lanes as unknown[]) : []).flatMap((entry): LaneFigures[] => {
    const item = (entry ?? {}) as Record<string, unknown>;
    const lane = EXECUTION_LANES.find((name) => name === item.lane);
    return lane
      ? [
          {
            lane,
            bac: amount(item.bac) ?? 0,
            pv: amount(item.pv) ?? 0,
            ...(amount(item.ev) === undefined ? {} : { ev: amount(item.ev) }),
            ...(amount(item.verifiedEv) === undefined ? {} : { verifiedEv: amount(item.verifiedEv) }),
          },
        ]
      : [];
  });
  return {
    id,
    periodKey,
    asOfDate,
    baselineId: text(stored.baselineId),
    baselineLabel: text(stored.baselineLabel),
    valueBasis: stored.valueBasis === "contract" ? "contract" : "budget",
    bac,
    pv,
    ev,
    verifiedEv: amount(stored.verifiedEv) ?? ev,
    lanes,
    revision: amount(stored.revision) ?? 0,
    savedAt: stored.savedAt,
    savedBy: text(stored.savedBy) || undefined,
    savedByName: text(stored.savedByName) || undefined,
  };
}

/** Days into the next month during which the month just ended may still be saved. */
export const SNAPSHOT_GRACE_DAYS = 10;

/**
 * Whether today's figures may be saved as a month's. Only for the month running now, or the one just
 * ended while its books are being closed: for any other, the registers would be saying what is done
 * today under the name of a month that knew nothing of it.
 */
export function canSnapshotPeriod(periodKey: string, today: string): boolean {
  const current = periodKeyOf(today);
  return (
    periodKey === current ||
    (periodKey === shiftPeriod(current, -1) && Number(today.slice(8)) <= SNAPSHOT_GRACE_DAYS)
  );
}

/**
 * Whether a month's figures still want saving: nobody has saved them, or they were saved before the
 * month had ended and it has now.
 */
export function needsSnapshot(periodKey: string, snapshots: readonly EvmSnapshot[], today: string): boolean {
  const saved = snapshots.find((snapshot) => snapshot.periodKey === periodKey);
  const end = periodEndDate(periodKey);
  return !saved || (saved.asOfDate < end && today >= end);
}

/** The months that may be saved today, the one most likely wanted first. */
export function snapshotPeriods(snapshots: readonly EvmSnapshot[], today: string): string[] {
  const current = periodKeyOf(today);
  const ended = shiftPeriod(current, -1);
  if (!canSnapshotPeriod(ended, today)) return [current];
  return needsSnapshot(ended, snapshots, today) ? [ended, current] : [current, ended];
}

/** Today's figures as the record of a month; `null` when nothing is measured, so there is nothing to keep. */
export function buildEvmSnapshot(
  periodKey: string,
  baseline: Pick<ProjectBaseline, "id" | "label" | "valueBasis">,
  earned: EarnedValue,
): EvmSnapshotDraft | null {
  if (earned.ev === undefined) return null;
  return {
    periodKey,
    asOfDate: earned.asOfDate,
    baselineId: baseline.id,
    baselineLabel: baseline.label,
    valueBasis: baseline.valueBasis ?? "budget",
    bac: earned.bac,
    pv: earned.pv,
    ev: earned.ev,
    verifiedEv: earned.verifiedEv ?? earned.ev,
    lanes: earned.lanes,
  };
}

/** Saved months in order. */
export const sortEvmSnapshots = (snapshots: readonly EvmSnapshot[]): EvmSnapshot[] =>
  [...snapshots].sort((a, b) => a.periodKey.localeCompare(b.periodKey));

/** The earned value a saved month is reported at: verified work only, unless the project says all. */
export const savedEarnedValue = (
  snapshot: Pick<EvmSnapshot, "ev" | "verifiedEv">,
  verifiedOnly: boolean,
): number => (verifiedOnly ? snapshot.verifiedEv : snapshot.ev);

/* ── Where the project stands on a date ─────────────────────────────────────────────────────── */

/** `today`: measured now. `saved`: a month saved at the time. `plan`: a date with nothing measured. */
export type PositionSource = "today" | "saved" | "plan";

export interface EvmPosition {
  source: PositionSource;
  asOfDate: string;
  /** The last month whose cost counts. */
  costPeriod: string;
  bac: number;
  pv: number;
  ev?: number;
  /** Why there is no earned value. */
  evReason?: string;
  ac?: number;
  acReason?: string;
  cost: CostToDate;
  lanes: LaneFigures[];
  /** The plan's own window, for the forecast finish. */
  startDate: string | null;
  endDate: string | null;
}

function costPosition(costs: readonly ActualCost[], costPeriod: string): Pick<EvmPosition, "cost" | "ac" | "acReason"> {
  const cost = costToDate(costs, costPeriod);
  if (cost.amount !== undefined) return { cost, ac: cost.amount };
  return {
    cost,
    acReason: costs.length
      ? `No actual cost recorded up to ${formatPeriodKey(costPeriod)}.`
      : "No actual cost recorded for this project.",
  };
}

/** Today, from the registers. */
export function positionToday(
  baseline: Pick<ProjectBaseline, "lines">,
  earned: EarnedValue,
  costs: readonly ActualCost[],
): EvmPosition {
  const costPeriod = periodKeyOf(earned.asOfDate);
  return {
    source: "today",
    asOfDate: earned.asOfDate,
    costPeriod,
    bac: earned.bac,
    pv: earned.pv,
    ...(earned.ev === undefined
      ? { evReason: "None of the baseline’s lines can be measured, so nothing can be counted as earned." }
      : { ev: earned.ev }),
    ...costPosition(costs, costPeriod),
    lanes: earned.lanes,
    ...baselineWindow(baseline.lines),
  };
}

/**
 * A saved month, exactly as it was saved: budget and plan are those of the baseline in force then,
 * which is what its earned value was measured against. Cost is what is recorded for it now.
 */
export function positionFromSnapshot(
  snapshot: EvmSnapshot,
  baseline: Pick<ProjectBaseline, "lines"> | null,
  costs: readonly ActualCost[],
  verifiedOnly: boolean,
): EvmPosition {
  return {
    source: "saved",
    asOfDate: snapshot.asOfDate,
    costPeriod: snapshot.periodKey,
    bac: snapshot.bac,
    pv: snapshot.pv,
    ev: savedEarnedValue(snapshot, verifiedOnly),
    ...costPosition(costs, snapshot.periodKey),
    lanes: snapshot.lanes.map((figures) => ({
      ...figures,
      ev: verifiedOnly ? (figures.verifiedEv ?? figures.ev) : figures.ev,
    })),
    ...(baseline ? baselineWindow(baseline.lines) : { startDate: null, endDate: null }),
  };
}

const NOT_YET = "This date has not come yet.";

/** Any other date: what the plan says, and why there is nothing to hold against it. */
export function positionPlanned(
  baseline: Pick<ProjectBaseline, "lines">,
  asOfDate: string,
  today: string,
  costs: readonly ActualCost[],
): EvmPosition {
  const isFuture = asOfDate > today;
  const planned = computeBaselinePlannedValue(baseline.lines, asOfDate);
  const costPeriod = periodKeyOf(asOfDate);
  return {
    source: "plan",
    asOfDate,
    costPeriod,
    bac: planned.bac,
    pv: planned.pv,
    // Short, because every figure made from it says so too. Why it is so is said once on the page.
    evReason: isFuture ? NOT_YET : "Earned value was not saved for this date.",
    ...(isFuture
      ? { cost: { byLane: {} }, acReason: NOT_YET }
      : costPosition(costs, costPeriod)),
    lanes: EXECUTION_LANES.flatMap((lane): LaneFigures[] => {
      const own = baseline.lines.filter((line) => (line.lane ?? "supply") === lane);
      if (!own.length) return [];
      const { bac, pv } = computeBaselinePlannedValue(own, asOfDate);
      return [{ lane, bac, pv }];
    }),
    ...baselineWindow(baseline.lines),
  };
}

/** Today, when the registers could not be read: the plan and the cost still stand, and earned value does not. */
export const positionUnread = (
  baseline: Pick<ProjectBaseline, "lines">,
  today: string,
  costs: readonly ActualCost[],
): EvmPosition => ({
  ...positionPlanned(baseline, today, today, costs),
  evReason: "The registers that record progress could not be read.",
});

/** What a report is asked for: now, a month as it was saved, or what the plan says for a date. */
export type AsOf =
  | { source: "today" }
  | { source: "saved"; snapshot: EvmSnapshot }
  | {
      source: "plan";
      date: string;
      /** The month the date is in was saved, on another day of it. */
      savedPeriod?: string;
    };

/**
 * Reads the date a report is asked for, from its address: a month (`2026-11`) for one that was
 * saved, a day for the plan alone. Anything else, and today itself, is today.
 */
export function readAsOf(value: string, snapshots: readonly EvmSnapshot[], today: string): AsOf {
  if (isPeriodKey(value)) {
    const snapshot = snapshots.find((entry) => entry.periodKey === value);
    if (snapshot) return { source: "saved", snapshot };
    return value === periodKeyOf(today) ? { source: "today" } : { source: "plan", date: periodEndDate(value) };
  }
  if (!isDateKey(value) || value === today) return { source: "today" };
  const period = periodKeyOf(value);
  return {
    source: "plan",
    date: value,
    ...(snapshots.some((entry) => entry.periodKey === period) ? { savedPeriod: period } : {}),
  };
}

/* ── The figures, each with a value or the reason there is none ─────────────────────────────── */

export const EVM_FIGURE_KEYS = [
  "bac",
  "pv",
  "ev",
  "ac",
  "sv",
  "cv",
  "spi",
  "cpi",
  "eac",
  "vac",
  "tcpi",
  "finish",
] as const;
export type EvmFigureKey = (typeof EVM_FIGURE_KEYS)[number];

export interface EvmFigure {
  value?: number;
  /** The forecast finish, in place of `value`. */
  date?: string;
  /** Days later than the plan (earlier, when negative); with `date`. */
  slipDays?: number;
  /** Said in place of the figure. Present exactly when there is neither value nor date. */
  reason?: string;
}

type FigureInput = Pick<EvmPosition, "asOfDate" | "bac" | "pv" | "ev" | "evReason" | "ac" | "acReason"> &
  Partial<Pick<EvmPosition, "startDate" | "endDate">>;

const NO_EV = "There is no earned value for this date.";
const NO_AC = "No actual cost recorded.";

/**
 * Every figure an earned value report shows. `computeEvm` returns a number wherever arithmetic
 * allows one — a cost variance against a cost nobody entered, a target efficiency for work already
 * finished — so each is let through only when what it is made of is known.
 */
export function buildEvmFigures(input: FigureInput): Record<EvmFigureKey, EvmFigure> {
  const { bac, pv, ev, ac } = input;
  const evm = computeEvm({
    bac,
    pv,
    ev: ev ?? 0,
    ac: ac ?? 0,
    plannedStartDate: input.startDate ?? undefined,
    plannedEndDate: input.endDate ?? undefined,
  });
  const evReason = ev === undefined ? (input.evReason ?? NO_EV) : undefined;
  const acReason = ac === undefined ? (input.acReason ?? NO_AC) : undefined;
  const missing = evReason ?? acReason;
  const isDone = ev !== undefined && bac > 0 && ev >= bac;

  const figure = (value: number | undefined, ...reasons: Array<string | undefined>): EvmFigure => {
    const reason = reasons.find(Boolean);
    if (reason) return { reason };
    return value === undefined ? { reason: "There is not enough to work this out." } : { value };
  };

  const noRate = ev === 0 ? "Nothing is earned yet, so there is no rate of spending to forecast from." : undefined;
  const noCost = ac === 0 ? "The cost recorded so far is zero." : undefined;

  const finish = (): EvmFigure => {
    if (evReason) return { reason: evReason };
    if (isDone) return { reason: "All the work is earned." };
    if (ev === 0) return { reason: "Nothing is earned yet, so there is no pace to forecast from." };
    if (pv === 0) return { reason: "Nothing was planned to be done by this date, so there is no pace to compare." };
    if (!evm.forecastCompletionDate) return { reason: "There is no plan with a start and a finish to forecast from." };
    if (evm.forecastCompletionDate <= input.asOfDate) {
      return {
        reason:
          "The planned finish has passed, and at the pace so far the work would already be done. Re-plan what is left in a new baseline.",
      };
    }
    return { date: evm.forecastCompletionDate, slipDays: evm.forecastSlipDays };
  };

  return {
    bac: { value: evm.bac },
    pv: { value: evm.pv },
    ev: figure(evm.ev, evReason),
    ac: figure(evm.ac, acReason),
    sv: figure(evm.sv, evReason),
    cv: figure(evm.cv, missing),
    spi: figure(evm.spi, evReason, pv === 0 ? "Nothing was planned to be done by this date." : undefined),
    cpi: figure(evm.cpi, missing, noCost),
    eac: figure(evm.eac, missing, noCost, noRate),
    vac: figure(evm.vac, missing, noCost, noRate),
    tcpi: figure(
      evm.tcpi,
      missing,
      isDone ? "All the work is earned, so there is nothing left to do." : undefined,
      ac !== undefined && ac >= bac ? "The whole budget is already spent, so no efficiency would bring the work in on budget." : undefined,
    ),
    finish: finish(),
  };
}

/** One scope's figures, on its own budget, plan and cost. */
export function laneEvmFigures(position: EvmPosition, figures: LaneFigures): Record<EvmFigureKey, EvmFigure> {
  const name = LANE_LABELS[figures.lane].toLowerCase();
  return buildEvmFigures({
    asOfDate: position.asOfDate,
    bac: figures.bac,
    pv: figures.pv,
    ev: figures.ev,
    evReason:
      position.evReason ?? `None of the ${name} lines can be measured, so nothing can be counted as earned.`,
    ac: position.cost.byLane[figures.lane],
    acReason: position.acReason ?? `No actual cost recorded for ${name}.`,
  });
}

/** A saved month with what is known about it now. */
export interface SavedMonthRow extends EvmSnapshot {
  /** All cost recorded up to the month; absent when there is none. */
  cost?: number;
  spi?: number;
  cpi?: number;
}

/** The saved months to list, newest first. Each is held against the cost recorded for it by now. */
export const savedMonthRows = (
  snapshots: readonly EvmSnapshot[],
  costs: readonly ActualCost[],
  verifiedOnly: boolean,
): SavedMonthRow[] =>
  sortEvmSnapshots(snapshots)
    .reverse()
    .map((snapshot) => {
      const position = positionFromSnapshot(snapshot, null, costs, verifiedOnly);
      const { spi, cpi } = buildEvmFigures(position);
      return { ...snapshot, cost: position.ac, spi: spi.value, cpi: cpi.value };
    });

export interface EvmFigureNote {
  text: string;
  /** `good`, `watch` and `bad` by the project's own limits; `plain` where a figure is neither. */
  tone: "good" | "watch" | "bad" | "plain";
}

/** How an index is judged. One at or above 1 is never behind, whatever limit a project has stored. */
const healthOf = (index: number | undefined, redBelow: number): EvmHealth =>
  evmIndexHealth(index, Math.min(redBelow, 1));

/** What a figure comes to, in the few words that fit under it. Nothing for one that has no value. */
export function describeEvmFigure(
  key: EvmFigureKey,
  figures: Record<EvmFigureKey, EvmFigure>,
  settings: Pick<ProjectControlSettings, "spiRedBelow" | "cpiRedBelow">,
): EvmFigureNote | null {
  const figure = figures[key];
  const { value } = figure;
  const bac = figures.bac.value ?? 0;
  const toneOf = (index: number | undefined, redBelow: number): EvmFigureNote["tone"] => {
    const health = healthOf(index, redBelow);
    return health === "unknown" ? "plain" : health === "warn" ? "watch" : health;
  };
  const schedule = toneOf(figures.spi.value, settings.spiRedBelow);
  const costs = toneOf(figures.cpi.value, settings.cpiRedBelow);

  if (key === "finish") {
    if (!figure.date) return null;
    const days = figure.slipDays ?? 0;
    if (days === 0) return { text: "on the planned finish", tone: "good" };
    return {
      text: `${Math.abs(days).toLocaleString("en-IN")} ${Math.abs(days) === 1 ? "day" : "days"} ${days > 0 ? "late" : "early"}`,
      tone: days > 0 ? (schedule === "good" ? "watch" : schedule) : "good",
    };
  }
  if (value === undefined) return null;
  switch (key) {
    case "bac":
      return { text: "approved budget", tone: "plain" };
    case "pv":
    case "ev":
    case "ac":
      return bac > 0 ? { text: `${round2((value / bac) * 100)}% of the budget`, tone: "plain" } : null;
    case "sv":
      return { text: value > 0 ? "ahead of the plan" : value < 0 ? "behind the plan" : "on plan", tone: schedule };
    case "cv":
      return { text: value > 0 ? "under budget" : value < 0 ? "over budget" : "on budget", tone: costs };
    case "spi":
      return { text: `₹${value.toFixed(2)} done for ₹1 planned`, tone: schedule };
    case "cpi":
      return { text: `₹${value.toFixed(2)} earned for ₹1 spent`, tone: costs };
    case "eac":
      return bac > 0 ? { text: `${round2((value / bac) * 100)}% of the budget`, tone: costs } : null;
    case "vac":
      return { text: value > 0 ? "expected saving" : value < 0 ? "expected overrun" : "as budgeted", tone: costs };
    case "tcpi":
      return { text: `₹${value.toFixed(2)} to earn for each ₹1 left`, tone: value > 1 ? "watch" : "good" };
  }
}

/* ── The curve ──────────────────────────────────────────────────────────────────────────────── */

export interface EvmCurveRow {
  /** yyyy-mm-dd; one row a date, in order. */
  id: string;
  /** Milliseconds, for a time axis. */
  time: number;
  planned: number;
  /** Known only on a day whose figures were saved, and today. */
  earned?: number;
  /** All cost recorded up to then; only on a month with a cost. */
  cost?: number;
  /** The month the row's saved figures stand for. */
  savedPeriod?: string;
  isToday: boolean;
}

/**
 * Planned, earned and actual cost over time. The plan is drawn for its whole length. Earned value
 * has a point for each month saved and one for today, and none between: joining the points is the
 * chart's business, claiming one was measured would be this function's.
 */
export function buildEvmCurve(input: {
  lines: readonly BaselineLine[];
  snapshots: readonly EvmSnapshot[];
  costs: readonly ActualCost[];
  today: string;
  /** Absent when it cannot be worked out. */
  earnedToday?: number;
  verifiedOnly: boolean;
}): EvmCurveRow[] {
  const { lines, snapshots, costs, today } = input;
  const earned = new Map(
    snapshots.map((snapshot) => [snapshot.asOfDate, { value: savedEarnedValue(snapshot, input.verifiedOnly), period: snapshot.periodKey }]),
  );
  // This month's cost stands at today, not at a month's end that has not come.
  const cost = new Map(
    [...new Set(costs.map((entry) => entry.periodKey))]
      .filter((periodKey) => periodKey <= periodKeyOf(today))
      .sort()
      .map((periodKey) => {
        const end = periodEndDate(periodKey);
        return [end < today ? end : today, costToDate(costs, periodKey).amount] as const;
      }),
  );
  const dates = new Set([...plannedCurve(lines).map((point) => point.date), ...earned.keys(), ...cost.keys(), today]);

  return [...dates].sort().map((date): EvmCurveRow => {
    const saved = earned.get(date);
    const isToday = date === today;
    const earnedValue = isToday ? (input.earnedToday ?? saved?.value) : saved?.value;
    const spent = cost.get(date);
    return {
      id: date,
      time: Date.parse(`${date}T00:00:00Z`),
      planned: computeBaselinePlannedValue(lines, date).pv,
      ...(earnedValue === undefined ? {} : { earned: earnedValue }),
      ...(spent === undefined ? {} : { cost: spent }),
      ...(saved ? { savedPeriod: saved.period } : {}),
      isToday,
    };
  });
}

/* ── What to notice ─────────────────────────────────────────────────────────────────────────── */

export interface EvmNote {
  key: string;
  tone: "danger" | "warning" | "success" | "info";
  title: string;
  detail: string;
}

const nameList = (names: readonly string[], most = 3): string =>
  names.length <= most ? names.join("; ") : `${names.slice(0, most).join("; ")} and ${names.length - most} more`;

/** The verdict in plain words: is the work behind, and is it costing more than it earns. */
export function evmVerdicts(
  figures: Record<EvmFigureKey, EvmFigure>,
  settings: Pick<ProjectControlSettings, "spiRedBelow" | "cpiRedBelow">,
): EvmNote[] {
  const notes: EvmNote[] = [];
  const spi = figures.spi.value;
  const sv = figures.sv.value;
  if (spi !== undefined && sv !== undefined) {
    const health = healthOf(spi, settings.spiRedBelow);
    notes.push(
      health === "good"
        ? {
            key: "schedule",
            tone: "success",
            title: sv > 0 ? "Ahead of the plan" : "On plan",
            detail:
              sv > 0
                ? `Work worth ${formatINRCompact(sv)} more than planned is done.`
                : "As much work is done as was planned by now.",
          }
        : {
            key: "schedule",
            tone: health === "bad" ? "danger" : "warning",
            title: health === "bad" ? "Behind the plan" : "Slightly behind the plan",
            detail: `Work worth ${formatINRCompact(-sv)} that was planned by now is not done.`,
          },
    );
  }
  const cpi = figures.cpi.value;
  const cv = figures.cv.value;
  if (cpi !== undefined && cv !== undefined) {
    const health = healthOf(cpi, settings.cpiRedBelow);
    notes.push(
      health === "good"
        ? {
            key: "cost",
            tone: "success",
            title: cv > 0 ? "Costing less than budgeted" : "On budget",
            detail:
              cv > 0
                ? `The work done has cost ${formatINRCompact(cv)} less than its budget.`
                : "The work done has cost what it was budgeted to.",
          }
        : {
            key: "cost",
            tone: health === "bad" ? "danger" : "warning",
            title: health === "bad" ? "Costing more than budgeted" : "Costing slightly more than budgeted",
            detail: `The work done has cost ${formatINRCompact(-cv)} more than its budget.`,
          },
    );
  }
  return notes;
}

/**
 * Whatever makes the figures less than the whole truth. Each says what is wrong and which way it
 * bends the figures, because a reader who cannot see that will trust them.
 */
export function evmCautions(input: {
  position: EvmPosition;
  /** Today's earned value; for any other date its line-by-line detail is not known. */
  earned: EarnedValue | null;
  costs: readonly ActualCost[];
  valueBasis: BaselineValueBasis;
}): EvmNote[] {
  const { position, earned, costs, valueBasis } = input;
  const notes: EvmNote[] = [];

  // A register nobody fills in reads the same as work nobody has done.
  const idle = earned ? earned.lanes.filter((lane) => lane.ev === 0 && lane.pv > 0) : [];
  if (idle.length) {
    const names = idle.map((lane) => LANE_LABELS[lane.lane].toLowerCase());
    notes.push({
      key: "idle",
      tone: "warning",
      title: `No ${[names.slice(0, -1).join(", "), names.at(-1)].filter(Boolean).join(" or ")} work is recorded as done`,
      detail: "It was planned to have started by now. If it has, earned value is too low until the registers say so.",
    });
  }
  if (earned?.unmeasured.length) {
    const reasons = [...new Set(earned.unmeasured.map((line) => line.problem))];
    notes.push({
      key: "unmeasured",
      tone: "warning",
      title: `${formatINRCompact(total(earned.unmeasured.map((line) => line.budgetValue)))} of the plan cannot be measured`,
      detail: `Counted as not earned: ${nameList(earned.unmeasured.map((line) => line.label))}. ${
        reasons.length === 1 ? reasons[0] : "The reason for each is in the table by line."
      }`,
    });
  }
  if (earned?.outside.length) {
    notes.push({
      key: "outside",
      tone: "warning",
      title: `${formatINRCompact(total(earned.outside.map((group) => group.value)))} of the BOQ is not in this baseline`,
      detail: `Work on it is not counted: ${nameList(earned.outside.map((group) => group.label))}. Re-plan with a new baseline to bring it in.`,
    });
  }

  const { cost } = position;
  if (cost.lastPeriod && position.ev !== undefined) {
    const missing = missingCostPeriods(costs, position.costPeriod);
    // A month's cost is known once it has ended: the month still running is not late.
    const isRunning = position.source === "today" ? periodKeyOf(position.asOfDate) : "";
    const late = missing.filter((periodKey) => periodKey !== isRunning);
    if (late.length) {
      notes.push({
        key: "cost-gaps",
        tone: "warning",
        title: `No cost recorded for ${late.length === 1 ? formatPeriodKey(late[0]) : `${late.length} months`}`,
        detail: `${
          late.length === 1 ? "" : `Missing: ${nameList(late.map(formatPeriodKey), 6)}. `
        }Until it is entered, the project looks cheaper than it is.`,
      });
    }
    const uncosted = position.lanes.filter((lane) => (lane.ev ?? 0) > 0 && cost.byLane[lane.lane] === undefined);
    if (uncosted.length) {
      notes.push({
        key: "cost-lanes",
        tone: "warning",
        title: `No cost recorded for ${uncosted.map((lane) => LANE_LABELS[lane.lane].toLowerCase()).join(" or ")}`,
        detail: `Its work is counted as earned (${formatINRCompact(total(uncosted.map((lane) => lane.ev ?? 0)))}) with no cost against it, so the project looks cheaper than it is.`,
      });
    }
  }
  if (valueBasis === "contract") {
    notes.push({
      key: "basis",
      tone: "info",
      title: "The baseline is priced at contract value",
      detail: "The budget has the margin in it, so the cost figures look better than the work itself is doing.",
    });
  }

  const waiting = earned ? unverifiedValue(earned) : 0;
  if (waiting > 0) {
    notes.push({
      key: "unverified",
      tone: "info",
      title: `${formatINRCompact(waiting)} of the earned value is waiting for verification`,
      detail: "Tower work recorded as done that nobody has verified yet. It is counted, and would come out if it were rejected.",
    });
  }
  if (earned?.unpricedLines) {
    notes.push({
      key: "unpriced",
      tone: "info",
      title: `${earned.unpricedLines.toLocaleString("en-IN")} BOQ ${earned.unpricedLines === 1 ? "line has" : "lines have"} no price`,
      detail: "Work done on them does not move the progress of their group. Give them a price in the BOQ to count it.",
    });
  }
  if (earned?.assumedSupply.length) {
    notes.push({
      key: "assumed",
      tone: "info",
      title: "Some scopes are measured the way supply is",
      detail: `Their Scope 2 is not supply, civil or erection, so progress is read from orders and deliveries: ${nameList(earned.assumedSupply)}.`,
    });
  }
  if (earned && earned.uncertifiedValue > 0) {
    notes.push({
      key: "uncertified",
      tone: "info",
      title: `${formatINRCompact(earned.uncertifiedValue)} of measured work is waiting for certification`,
      detail: "Quantities in a JMC that nobody has certified yet. They are not counted as earned until they are.",
    });
  }
  return notes;
}

/* ── Risk ───────────────────────────────────────────────────────────────────────────────────── */

/** What of a risk its expected cost is worked out from. */
export interface RiskFacts {
  isOpen: boolean;
  probability?: number;
  impact?: number;
  costExposure?: number;
}

export interface RiskAllowance {
  /** Open risks that say what they would cost. */
  counted: number;
  /** Open risks that do not, so the figure leaves them out. */
  unpriced: number;
  /** Σ cost × the chance the project gives that score. */
  expected: number;
  /** Open risks at or above the critical score. */
  critical: number;
}

/** What open risks may be expected to add: each one's cost, taken by how likely it is. */
export function expectedRiskCost(
  risks: readonly RiskFacts[],
  settings: Pick<ProjectControlSettings, "probabilityBands" | "riskCriticalScore">,
): RiskAllowance {
  const open = risks.filter((risk) => risk.isOpen);
  const priced = open.filter((risk) => (risk.costExposure ?? 0) > 0 && risk.probability !== undefined);
  return {
    counted: priced.length,
    unpriced: open.length - priced.length,
    expected: total(
      priced.map(
        (risk) =>
          ((risk.costExposure ?? 0) * (settings.probabilityBands[risk.probability as RiskProbabilityBand] ?? 0)) / 100,
      ),
    ),
    critical: open.filter((risk) => (risk.probability ?? 0) * (risk.impact ?? 0) >= settings.riskCriticalScore).length,
  };
}

const riskCount = (count: number): string => `${count.toLocaleString("en-IN")} open ${count === 1 ? "risk" : "risks"}`;

/** The allowance as a remark beside the forecast, which leaves risk out. Nothing when no open risk has a cost. */
export function riskNote({ counted, unpriced, expected, critical }: RiskAllowance): EvmNote | null {
  if (!counted) return null;
  return {
    key: "risk",
    tone: critical ? "warning" : "info",
    title: `Open risks may add ${formatINRCompact(expected)}`,
    detail: `The cost of ${riskCount(counted)}, each taken by how likely it is. It is not in the forecast cost.${
      critical ? ` ${riskCount(critical)} ${critical === 1 ? "is" : "are"} critical.` : ""
    }${unpriced ? ` ${riskCount(unpriced)} ${unpriced === 1 ? "has" : "have"} no cost entered and ${unpriced === 1 ? "is" : "are"} left out.` : ""}`,
  };
}
