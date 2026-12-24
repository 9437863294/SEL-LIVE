/**
 * The Project Controls dashboard's charts, worked out from the registers: raised against closed by
 * month, how long issues and NCRs have stood open, where the milestones are, the safety picture and
 * where the money at risk sits. The headline figures are `summariseControls`; what one register
 * shows above its own list is in `project-management-controls-register.ts`.
 *
 * Pure — no Firebase, no React — so it is tested with `node --test`.
 */

import {
  CONTROL_REGISTERS,
  controlDaysBetween,
  controlDueState,
  isControlClosed,
  type ControlRecord,
  type ControlRegisterKey,
  type ControlsSettings,
  type ControlsSummary,
} from "./project-management-controls.ts";
import {
  controlAgeDays,
  controlClosedOn,
  controlRaisedOn,
  isInjuryType,
  isLostTimeType,
  type ControlFigure,
} from "./project-management-controls-register.ts";

/** Records of the registers the settings have in use; one switched off is on no chart. */
export const recordsInUse = (records: readonly ControlRecord[], settings: ControlsSettings): ControlRecord[] =>
  records.filter((record) => settings.registers[record.register].enabled);

/** Whether a register asks for the date its records are judged by; without it nothing is overdue. */
export const hasDueDates = (register: ControlRegisterKey, settings: ControlsSettings): boolean =>
  settings.registers[register].fieldModes[CONTROL_REGISTERS[register].dueField] !== "hidden";

/* ── Headline ───────────────────────────────────────────────────────────────────────────────── */

/** The figures across every register in use, always an even number so the strip has no hole in it. */
export function dashboardFigures(summary: ControlsSummary, settings: ControlsSettings): ControlFigure[] {
  const isInUse = (key: ControlRegisterKey) => settings.registers[key].enabled;
  const dated = summary.registers.filter(({ key }) => hasDueDates(key, settings));
  const overdue = dated.reduce((sum, entry) => sum + entry.overdue, 0);
  const soon = dated.reduce((sum, entry) => sum + entry.soon, 0);
  const all = summary.registers.reduce((sum, entry) => sum + entry.total, 0);
  const closed = all - summary.open;
  const { dueSoonDays } = settings;
  const count = (key: string, label: string, value: number, detail: string, tone?: ControlFigure["tone"]): ControlFigure => ({
    key,
    label,
    value,
    kind: "count",
    detail,
    ...(tone && value > 0 ? { tone } : {}),
  });

  const headline = [count("open", "Open", summary.open, `of ${all} in all`)];
  if (dated.length) {
    headline.push(
      count("overdue", "Overdue", overdue, "past their date", "danger"),
      count("soon", "Due soon", soon, `within ${dueSoonDays} day${dueSoonDays === 1 ? "" : "s"}`, "warning"),
    );
  }

  const particular: ControlFigure[] = [];
  if (isInUse("risks")) {
    particular.push(count("extreme", "Extreme risks", summary.extremeRisks, "open, score 15 to 25", "danger"));
    if (settings.registers.risks.fieldModes.costExposure !== "hidden") {
      particular.push({ key: "exposure", label: "Cost exposure", value: summary.costExposure, kind: "money", detail: "if every open risk happened" });
    }
  }
  if (isInUse("ncr")) particular.push(count("majorNcrs", "Major NCRs", summary.majorNcrs, "open, major or critical", "warning"));
  if (isInUse("safety")) {
    particular.push({
      key: "sinceLostTime",
      label: "Since lost time",
      value: summary.daysSinceLostTime,
      kind: "days",
      detail: summary.lostTimeEvents ? `${summary.lostTimeEvents} recorded in all` : "no lost time injury recorded",
    });
  }
  if (isInUse("milestones")) {
    particular.push(
      count("achieved", "Milestones achieved", summary.milestonesAchieved, summary.milestonesTotal ? `of ${summary.milestonesTotal}` : "none recorded yet"),
    );
  }

  if ((headline.length + particular.length) % 2) {
    headline.push(count("closed", "Closed", closed, all ? `${Math.round((closed / all) * 100)}% of all` : "of 0 in all"));
  }
  return [...headline, ...particular];
}

/* ── Raised against closed ──────────────────────────────────────────────────────────────────── */

export interface ControlMonth {
  /** yyyy-mm. */
  key: string;
  raised: number;
  closed: number;
}

const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-12" → "Dec", or "Dec 2026" in full. */
export function monthLabel(key: string, full = false): string {
  const [year, month] = key.split("-");
  const name = MONTH_NAMES[Number(month) - 1] ?? key;
  return full ? `${name} ${year}` : name;
}

/** The month `back` months before the one `today` is in. */
function monthBefore(today: string, back: number): string {
  const [year, month] = today.split("-").map(Number) as [number, number];
  const index = year * 12 + (month - 1) - back;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}`;
}

/** How many records were raised and how many ended in each of the last months, oldest first. */
export function raisedAndClosedByMonth(records: readonly ControlRecord[], today: string, months = 12): ControlMonth[] {
  const rows = Array.from({ length: months }, (_, index) => ({ key: monthBefore(today, months - 1 - index), raised: 0, closed: 0 }));
  const byKey = new Map(rows.map((row) => [row.key, row]));
  for (const record of records) {
    const raised = byKey.get(controlRaisedOn(record)?.slice(0, 7) ?? "");
    if (raised) raised.raised += 1;
    const closed = byKey.get(controlClosedOn(record)?.slice(0, 7) ?? "");
    if (closed) closed.closed += 1;
  }
  return rows;
}

/* ── Ageing ─────────────────────────────────────────────────────────────────────────────────── */

/** How long a record has stood open, in the steps a review meeting asks about. */
export const AGE_BUCKETS = [
  { key: "week", label: "0–7 days", upTo: 7 },
  { key: "month", label: "8–30 days", upTo: 30 },
  { key: "two-months", label: "31–60 days", upTo: 60 },
  { key: "three-months", label: "61–90 days", upTo: 90 },
  { key: "older", label: "Over 90 days", upTo: Number.POSITIVE_INFINITY },
] as const;

/** Open records of one register by age, one count per `AGE_BUCKETS`; one without a date is in none. */
export function openByAge(records: readonly ControlRecord[], register: ControlRegisterKey, today: string): number[] {
  const counts = AGE_BUCKETS.map(() => 0);
  for (const record of records) {
    if (record.register !== register || isControlClosed(record)) continue;
    const age = controlAgeDays(record, today);
    if (age !== null) counts[AGE_BUCKETS.findIndex((bucket) => age <= bucket.upTo)]! += 1;
  }
  return counts;
}

/** The longest any open record of these registers has stood; `null` when none is open. */
export function oldestOpenDays(records: readonly ControlRecord[], registers: readonly ControlRegisterKey[], today: string): number | null {
  const ages = records
    .filter((record) => registers.includes(record.register) && !isControlClosed(record))
    .map((record) => controlAgeDays(record, today))
    .filter((age): age is number => age !== null);
  return ages.length ? Math.max(...ages) : null;
}

/* ── Milestones ─────────────────────────────────────────────────────────────────────────────── */

export type MilestoneState = "Achieved" | "On Track" | "Planned" | "At Risk" | "Overdue";

/**
 * Milestones by where they stand. One still open past its expected date is Overdue whatever its
 * status says: a milestone nobody has updated since should not read as on track.
 */
export function milestoneStates(
  records: readonly ControlRecord[],
  today: string,
  dueSoonDays: number,
): Array<{ state: MilestoneState; count: number }> {
  const states: MilestoneState[] = ["Achieved", "On Track", "Planned", "At Risk", "Overdue"];
  const counts = new Map<string, number>(states.map((state) => [state, 0]));
  for (const record of records) {
    if (record.register !== "milestones") continue;
    const state = controlDueState(record, today, dueSoonDays) === "overdue" ? "Overdue" : record.status;
    counts.set(state, (counts.get(state) ?? 0) + 1);
  }
  return states.map((state) => ({ state, count: counts.get(state) ?? 0 }));
}

/* ── Safety ─────────────────────────────────────────────────────────────────────────────────── */

export interface SafetySince {
  count: number;
  /** The day of the last one; `null` when there has been none. */
  last: string | null;
  daysSince: number | null;
}

export interface SafetyPicture {
  total: number;
  /** Every type, least serious first, as the register lists them. */
  byType: Array<{ type: string; count: number; isInjury: boolean }>;
  /** Lost time injuries and fatalities. */
  lostTime: SafetySince;
  /** Anybody hurt at all: first aid and upwards. */
  injury: SafetySince;
  lostDays: number;
  /** Days the register covers, from its first event to today; `null` while it is empty. */
  daysRecorded: number | null;
}

export function safetyPicture(records: readonly ControlRecord[], today: string): SafetyPicture {
  const events = records.filter((record) => record.register === "safety");
  const types = CONTROL_REGISTERS.safety.fields.find((field) => field.key === "eventType")?.options ?? [];
  // An event dated ahead by mistake must not count as the last one, or make the days since negative.
  const days = (rows: readonly ControlRecord[]) =>
    rows.map(controlRaisedOn).filter((day): day is string => day !== null && day <= today).sort();
  const since = (rows: readonly ControlRecord[]): SafetySince => {
    const last = days(rows).at(-1) ?? null;
    return { count: rows.length, last, daysSince: last ? controlDaysBetween(last, today) : null };
  };
  const first = days(events)[0];
  return {
    total: events.length,
    byType: types.map((type) => ({
      type,
      count: events.filter((record) => record.values.eventType === type).length,
      isInjury: isInjuryType(type),
    })),
    lostTime: since(events.filter((record) => isLostTimeType(record.values.eventType))),
    injury: since(events.filter((record) => isInjuryType(record.values.eventType))),
    lostDays: events.reduce((total, record) => total + (Number(record.values.lostDays) || 0), 0),
    daysRecorded: first ? controlDaysBetween(first, today) : null,
  };
}

/* ── Money at risk ──────────────────────────────────────────────────────────────────────────── */

export interface ExposureRow {
  label: string;
  amount: number;
  risks: number;
}

/** What the open risks would cost, by category, largest first; past `limit` the rest are one row. */
export function exposureByCategory(records: readonly ControlRecord[], limit = 6): ExposureRow[] {
  const rows = new Map<string, ExposureRow>();
  for (const record of records) {
    if (record.register !== "risks" || isControlClosed(record)) continue;
    const amount = Number(record.values.costExposure) || 0;
    if (amount <= 0) continue;
    const label = String(record.values.category ?? "").trim() || "No category";
    const row = rows.get(label) ?? { label, amount: 0, risks: 0 };
    row.amount += amount;
    row.risks += 1;
    rows.set(label, row);
  }
  const sorted = [...rows.values()].sort((a, b) => b.amount - a.amount || a.label.localeCompare(b.label));
  if (sorted.length <= limit) return sorted;
  const rest = sorted.slice(limit - 1);
  return [
    ...sorted.slice(0, limit - 1),
    {
      label: `${rest.length} others`,
      amount: rest.reduce((total, row) => total + row.amount, 0),
      risks: rest.reduce((total, row) => total + row.risks, 0),
    },
  ];
}

/* ── Axis ───────────────────────────────────────────────────────────────────────────────────── */

/** Round whole-number gridlines from 0 to at least `max`, at most five of them. */
export function countTicks(max: number): number[] {
  const top = Math.max(1, Math.ceil(max));
  const magnitude = 10 ** Math.floor(Math.log10(top));
  const step = [0.1, 0.2, 0.5, 1, 2, 5].map((factor) => factor * magnitude).find((size) => size >= 1 && top / size <= 4) ?? magnitude * 10;
  return Array.from({ length: Math.ceil(top / step) + 1 }, (_, index) => Math.round(index * step));
}
