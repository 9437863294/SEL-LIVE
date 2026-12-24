/**
 * Actual cost — what a project has spent, month by month and scope by scope.
 *
 * Nothing else in the app adds up to a project's cost, so somebody enters it: one figure per month
 * for supply, civil and erection, with a note of where it came from. One document each, named for
 * its month and scope (`2026-11_civil`), so the same month cannot be entered twice.
 *
 * The rule everything here keeps: **not recorded is not zero.** A month nobody has entered comes
 * back as absent, and what is worked out from it says so, because a cost of nothing would show the
 * project as under budget exactly when nobody has looked.
 *
 * Pure (no Firebase, no React) so the rules are unit-testable with `node --test`.
 */

import {
  formatPeriodKey,
  isPeriodKey,
  periodKeyOf,
  periodKeysBetween,
  shiftPeriod,
} from "./project-control-baseline.ts";
import { EXECUTION_LANES, type ExecutionLane } from "./project-control-progress.ts";

/** `projects/{globalProjectId}/projectActualCosts/{periodKey}_{lane}`. */
export const ACTUAL_COST_COLLECTION = "projectActualCosts";

export const LANE_LABELS: Record<ExecutionLane, string> = {
  supply: "Supply",
  civil: "Civil",
  erection: "Erection",
};

export interface ActualCost {
  id: string;
  /** The month the cost belongs to, `YYYY-MM`. */
  periodKey: string;
  lane: ExecutionLane;
  amount: number;
  note: string;
  /** Goes up with every save, so a save based on an older copy is refused. */
  revision: number;
  updatedAt?: unknown;
  updatedBy?: string;
  updatedByName?: string;
}

export const actualCostId = (periodKey: string, lane: ExecutionLane): string => `${periodKey}_${lane}`;

const round2 = (value: number): number => Math.round(value * 100) / 100;
const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

/** Reads one stored cost, or `null` for a document that does not say what it is a cost of. */
export function readActualCost(id: string, raw: unknown): ActualCost | null {
  const stored = (raw ?? {}) as Record<string, unknown>;
  const lane = EXECUTION_LANES.find((entry) => entry === stored.lane);
  const amount = typeof stored.amount === "number" ? stored.amount : NaN;
  if (!lane || !isPeriodKey(stored.periodKey) || !Number.isFinite(amount)) return null;
  return {
    id,
    periodKey: stored.periodKey,
    lane,
    amount,
    note: text(stored.note),
    revision: typeof stored.revision === "number" ? stored.revision : 0,
    updatedAt: stored.updatedAt,
    updatedBy: text(stored.updatedBy) || undefined,
    updatedByName: text(stored.updatedByName) || undefined,
  };
}

/** Newest month first, then supply, civil, erection. */
export const sortActualCosts = (costs: readonly ActualCost[]): ActualCost[] =>
  [...costs].sort(
    (a, b) =>
      b.periodKey.localeCompare(a.periodKey) ||
      EXECUTION_LANES.indexOf(a.lane) - EXECUTION_LANES.indexOf(b.lane),
  );

/** The costs to list: those whose month, scope, note or person has every word searched for. */
export function costRows(
  costs: readonly ActualCost[],
  filters: { search: string; lane: ExecutionLane | "all" },
): ActualCost[] {
  const words = filters.search.toLowerCase().split(/\s+/).filter(Boolean);
  return sortActualCosts(costs).filter((cost) => {
    if (filters.lane !== "all" && cost.lane !== filters.lane) return false;
    const text = [formatPeriodKey(cost.periodKey), LANE_LABELS[cost.lane], cost.note, cost.updatedByName]
      .join(" ")
      .toLowerCase();
    return words.every((word) => text.includes(word));
  });
}

/* ── Totals ─────────────────────────────────────────────────────────────────────────────────── */

export interface CostToDate {
  /** Absent when nothing has been recorded up to that month. */
  amount?: number;
  /** A scope nobody has entered is absent, not zero. */
  byLane: Partial<Record<ExecutionLane, number>>;
  firstPeriod?: string;
  lastPeriod?: string;
}

/** Everything recorded up to and including a month. */
export function costToDate(costs: readonly ActualCost[], periodKey: string): CostToDate {
  const counted = costs.filter((cost) => cost.periodKey <= periodKey);
  const result: CostToDate = { byLane: {} };
  for (const cost of counted) {
    result.amount = round2((result.amount ?? 0) + cost.amount);
    result.byLane[cost.lane] = round2((result.byLane[cost.lane] ?? 0) + cost.amount);
    if (!result.firstPeriod || cost.periodKey < result.firstPeriod) result.firstPeriod = cost.periodKey;
    if (!result.lastPeriod || cost.periodKey > result.lastPeriod) result.lastPeriod = cost.periodKey;
  }
  return result;
}

/** Months with no cost at all between the first one recorded and the one given, both included. */
export function missingCostPeriods(costs: readonly ActualCost[], upTo: string): string[] {
  const { firstPeriod } = costToDate(costs, upTo);
  if (!firstPeriod) return [];
  const recorded = new Set(costs.map((cost) => cost.periodKey));
  return periodKeysBetween(firstPeriod, upTo).filter((periodKey) => !recorded.has(periodKey));
}

/**
 * The month somebody opening the form is most likely here to enter: the first one missed, else the
 * month that has just ended, else the one running now.
 */
export function suggestCostPeriod(costs: readonly ActualCost[], today: string): string {
  const current = periodKeyOf(today);
  const ended = shiftPeriod(current, -1);
  const [missed] = missingCostPeriods(costs, ended);
  if (missed) return missed;
  return costs.some((cost) => cost.periodKey === ended) ? current : ended;
}

/* ── Entering a month ───────────────────────────────────────────────────────────────────────── */

export interface CostLaneInput {
  amount: string;
  note: string;
}

/** The form as typed: a month and an amount for each scope, blank where nothing is known. */
export interface CostMonthInput {
  periodKey: string;
  lanes: Record<ExecutionLane, CostLaneInput>;
}

export type CostMonthErrors = Partial<Record<"periodKey" | "lanes" | ExecutionLane, string>>;

export interface CostMonthChange {
  lane: ExecutionLane;
  /** `null` takes the recorded cost away. */
  amount: number | null;
  note: string;
}

/** Digits with up to two decimals, and what those look like halfway through being typed: "12." and ".5". */
export const TYPED_NUMBER = /^(\d+\.?\d{0,2}|\.\d{1,2})$/;

/** "₹12,50,000.50" as a number; `null` for blank, `NaN` for what is not one. */
export function parseAmount(value: string): number | null {
  const cleaned = value.replace(/[₹,\s]/g, "");
  if (!cleaned) return null;
  return TYPED_NUMBER.test(cleaned) ? Number(cleaned) : NaN;
}

/** An amount as a form shows it to be edited: grouped the way people read it, and read back by `parseAmount`. */
export const typedAmount = (value: number): string => value.toLocaleString("en-IN", { maximumFractionDigits: 2 });

/** A crore crore: a figure this large is a slip of the keyboard, not a month's cost. */
const MOST = 1e14;

/** The form for a month: what is recorded for it, blank where nothing is. */
export function costMonthInput(costs: readonly ActualCost[], periodKey: string): CostMonthInput {
  const laneInput = (lane: ExecutionLane): CostLaneInput => {
    const cost = costs.find((entry) => entry.periodKey === periodKey && entry.lane === lane);
    return { amount: cost ? typedAmount(cost.amount) : "", note: cost?.note ?? "" };
  };
  return {
    periodKey,
    lanes: { supply: laneInput("supply"), civil: laneInput("civil"), erection: laneInput("erection") },
  };
}

export function validateCostMonth(
  input: CostMonthInput,
  costs: readonly ActualCost[],
  today: string,
): CostMonthErrors {
  const errors: CostMonthErrors = {};
  if (!isPeriodKey(input.periodKey)) errors.periodKey = "Choose the month.";
  // A year still being typed reads as the year 202.
  else if (input.periodKey < "2000-01") errors.periodKey = "Check the year.";
  else if (input.periodKey > periodKeyOf(today)) {
    errors.periodKey = `${formatPeriodKey(input.periodKey)} has not started. Cost is what has already been spent.`;
  }
  for (const lane of EXECUTION_LANES) {
    const amount = parseAmount(input.lanes[lane].amount);
    if (Number.isNaN(amount)) errors[lane] = "Enter an amount in rupees, such as 12,50,000.";
    else if (amount !== null && amount > MOST) errors[lane] = "This is too large to be one month's cost.";
    else if (amount === null && input.lanes[lane].note.trim()) {
      errors[lane] = "Enter the amount this note is about, or clear the note.";
    }
  }
  if (!Object.keys(errors).length && !costMonthChanges(input, costs).length) {
    errors.lanes = costs.some((cost) => cost.periodKey === input.periodKey)
      ? "Nothing here differs from what is already recorded."
      : "Enter the cost of at least one scope.";
  }
  return errors;
}

/** What saving the form would write: the scopes that differ from what is recorded, and no others. */
export function costMonthChanges(input: CostMonthInput, costs: readonly ActualCost[]): CostMonthChange[] {
  return EXECUTION_LANES.flatMap((lane): CostMonthChange[] => {
    const amount = parseAmount(input.lanes[lane].amount);
    const note = input.lanes[lane].note.trim();
    const recorded = costs.find((cost) => cost.periodKey === input.periodKey && cost.lane === lane);
    if (amount === null) return recorded ? [{ lane, amount: null, note: "" }] : [];
    if (recorded && recorded.amount === amount && recorded.note === note) return [];
    return [{ lane, amount, note }];
  });
}
