/**
 * How the Project Controls registers are worked on screen: the figures above the list, filters and
 * sorting, the days a record was raised and ended, the form's draft and how it survives somebody
 * else's edit, the files a record may hold. What a record is — its fields, statuses and validation —
 * is in `project-management-controls.ts`.
 *
 * Pure — no Firebase, no React — so it is tested with `node --test`.
 */

import { compareRows, type SortField, type SortSetting } from "./list-sort.ts";
import {
  CONTROL_REGISTERS,
  controlDaysBetween,
  controlDueDate,
  controlDueState,
  isControlClosed,
  milestoneSlipDays,
  riskBand,
  riskScore,
  todayKey,
  type ControlAttachment,
  type ControlDueState,
  type ControlField,
  type ControlRecord,
  type ControlRegisterKey,
  type ControlValue,
  type ControlValues,
  type ControlsSettings,
  type RiskBand,
} from "./project-management-controls.ts";
import type { StatusTone } from "./status-tone.ts";

/* ── Words and tones ────────────────────────────────────────────────────────────────────────── */

const STATUS_TONES: Readonly<Record<string, StatusTone>> = {
  Open: "info",
  Reported: "info",
  Planned: "info",
  Mitigating: "progress",
  "In Progress": "progress",
  "Under Correction": "progress",
  Investigating: "progress",
  "On Track": "progress",
  "On Hold": "warning",
  Verification: "warning",
  "Action Pending": "warning",
  "At Risk": "warning",
  Occurred: "danger",
  Closed: "success",
  Achieved: "success",
};

export const controlStatusTone = (status: string): StatusTone => STATUS_TONES[status] ?? "neutral";

/** The bands of `riskBand`, worst first, with the scores each covers. */
export const RISK_BANDS: ReadonlyArray<{ band: RiskBand; scores: string }> = [
  { band: "Extreme", scores: "15–25" },
  { band: "High", scores: "10–14" },
  { band: "Medium", scores: "5–9" },
  { band: "Low", scores: "1–4" },
];

/** What each step of probability and impact means, 1 to 5. */
export const PROBABILITY_WORDS = ["Rare", "Unlikely", "Possible", "Likely", "Almost certain"] as const;
export const IMPACT_WORDS = ["Negligible", "Minor", "Moderate", "Major", "Severe"] as const;

/** How serious a record is, besides its status: a priority, a severity, a type of event, a risk band. */
export interface ControlGrades {
  label: string;
  /** Least serious first. */
  options: readonly string[];
}

const gradeField = (register: ControlRegisterKey): ControlField | undefined =>
  CONTROL_REGISTERS[register].fields.find((field) => field.key === "severity" || field.key === "eventType");

export function controlGrades(register: ControlRegisterKey): ControlGrades | null {
  if (register === "risks") return { label: "Risk level", options: ["Low", "Medium", "High", "Extreme"] };
  const field = gradeField(register);
  return field?.options ? { label: field.label, options: field.options } : null;
}

export function controlGrade(record: Pick<ControlRecord, "register" | "values">): string | null {
  if (record.register === "risks") {
    const score = riskScore(record);
    return score === null ? null : riskBand(score);
  }
  const field = gradeField(record.register);
  const value = field ? record.values[field.key] : null;
  return typeof value === "string" && value ? value : null;
}

const INJURIES = ["First aid", "Medical treatment", "Lost time injury", "Fatality"];
const LOST_TIME = ["Lost time injury", "Fatality"];

/** An event in which somebody was hurt, as against something seen in time. */
export const isInjuryType = (eventType: unknown): boolean => INJURIES.includes(String(eventType));
export const isLostTimeType = (eventType: unknown): boolean => LOST_TIME.includes(String(eventType));

export function controlGradeTone(grade: string): StatusTone {
  if (["Critical", "Extreme", ...LOST_TIME].includes(grade)) return "danger";
  if (["High", "Major", "First aid", "Medical treatment", "Near miss"].includes(grade)) return "warning";
  return "neutral";
}

/* ── Days ───────────────────────────────────────────────────────────────────────────────────── */

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const asDay = (value: ControlValue | undefined): string | null =>
  typeof value === "string" && DAY.test(value) ? value : null;

/** A saved moment as the day it was here (yyyy-mm-dd); `null` for one that cannot be read. */
export function localDay(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const moment = new Date(iso);
  return Number.isNaN(moment.getTime()) ? null : todayKey(moment);
}

/** The day `count` days after another. */
export function dayAfter(day: string, count: number): string {
  const [year, month, date] = day.split("-").map(Number) as [number, number, number];
  return todayKey(new Date(year, month - 1, date + count));
}

/** The day a record was raised: the date given on the form, else the day it was entered. */
export const controlRaisedOn = (record: ControlRecord): string | null =>
  asDay(record.values.raisedOn) ?? asDay(record.values.eventDate) ?? localDay(record.history[0]?.at);

/** "Status: Open → Closed · Changed …" → "Closed"; `null` for an entry that moved no status. */
const statusMovedTo = (text: string): string | null => /^Status: .+ → (.+)$/.exec(String(text).split(" · ")[0]!)?.[1] ?? null;
const statusMovedFrom = (text: string): string | null => /^Status: (.+) → .+$/.exec(String(text).split(" · ")[0]!)?.[1] ?? null;

const closingEntry = (record: ControlRecord) => {
  const { closed } = CONTROL_REGISTERS[record.register];
  return [...record.history].reverse().find((entry) => closed.includes(statusMovedTo(entry.text) ?? ""));
};

/** The day a record was ended; `null` while it is open. One raised already closed ended that day. */
export function controlClosedOn(record: ControlRecord): string | null {
  if (!isControlClosed(record)) return null;
  return asDay(record.values.actualDate) ?? localDay((closingEntry(record) ?? record.history[0])?.at);
}

/** Whole days from being raised to being ended, or to today while open. Never below zero. */
export function controlAgeDays(record: ControlRecord, today: string): number | null {
  const from = controlRaisedOn(record);
  const to = isControlClosed(record) ? controlClosedOn(record) : today;
  return from && to ? Math.max(0, controlDaysBetween(from, to)) : null;
}

const days = (count: number) => `${count} day${count === 1 ? "" : "s"}`;

/** The due date in words, so an overdue record is never told by colour alone. */
export function controlDueWords(
  record: Pick<ControlRecord, "register" | "status" | "values">,
  today: string,
  dueSoonDays: number,
): string {
  const state = controlDueState(record, today, dueSoonDays);
  if (state === "closed") return record.status;
  const due = controlDueDate(record);
  if (!due) return "No date";
  const left = controlDaysBetween(today, due);
  if (left < 0) return `${days(-left)} overdue`;
  return left === 0 ? "Due today" : left === 1 ? "Due tomorrow" : `Due in ${days(left)}`;
}

/** A milestone's movement from its baseline in words. */
export const slipWords = (slip: number): string =>
  slip === 0 ? "On the baseline date" : slip > 0 ? `${days(slip)} late` : `${days(-slip)} early`;

/* ── Responsible person ─────────────────────────────────────────────────────────────────────── */

/** Stands for "nobody named" or "no category" in a filter, where an empty string means "any". */
export const NOT_SET = "__none__";

const ownerName = (record: Pick<ControlRecord, "values">): string => String(record.values.owner ?? "").trim();

/** One person, whichever records they are on: their user id, or the name typed for somebody without one. */
export const controlOwnerKey = (record: Pick<ControlRecord, "ownerId" | "values">): string => {
  if (record.ownerId) return record.ownerId;
  const name = ownerName(record);
  return name ? `name:${name.toLowerCase()}` : NOT_SET;
};

/** Everybody responsible for something in these records, by name. */
export function controlOwners(records: readonly ControlRecord[]): Array<{ key: string; name: string; count: number }> {
  const owners = new Map<string, { key: string; name: string; count: number }>();
  for (const record of records) {
    const key = controlOwnerKey(record);
    if (key === NOT_SET) continue;
    const owner = owners.get(key);
    if (owner) owner.count += 1;
    else owners.set(key, { key, name: ownerName(record) || "Unnamed person", count: 1 });
  }
  return [...owners.values()].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
}

/** The categories to filter by: those in use now, then any an older record still carries. */
export function controlCategories(records: readonly ControlRecord[], configured: readonly string[]): string[] {
  const stored = records.map((record) => String(record.values.category ?? "").trim()).filter(Boolean);
  return [...new Set([...configured, ...stored])];
}

/* ── Filters ────────────────────────────────────────────────────────────────────────────────── */

export type ControlScope = "open" | "closed" | "all";
export type ControlDueFilter = "" | Exclude<ControlDueState, "closed">;

export interface ControlFilters {
  scope: ControlScope;
  search: string;
  /** The rest are "" (or `null`) for "any". */
  status: string;
  category: string;
  owner: string;
  due: ControlDueFilter;
  grade: string;
  /** One cell of the risk matrix. */
  cell: { probability: number; impact: number } | null;
}

export const NO_CONTROL_FILTERS: ControlFilters = {
  scope: "open",
  search: "",
  status: "",
  category: "",
  owner: "",
  due: "",
  grade: "",
  cell: null,
};

/** How many filters are set, besides the search and the open / closed / all view. */
export const countControlFilters = (filters: ControlFilters): number =>
  [filters.status, filters.category, filters.owner, filters.due, filters.grade, filters.cell].filter(Boolean).length;

/** The same filters in another view, without the ones that could match nothing there. */
export function filtersInScope(register: ControlRegisterKey, filters: ControlFilters, scope: ControlScope): ControlFilters {
  const isClosed = CONTROL_REGISTERS[register].closed.includes(filters.status);
  const fits = scope === "all" || isClosed === (scope === "closed");
  return { ...filters, scope, status: fits ? filters.status : "", due: scope === "closed" ? "" : filters.due };
}

export function filterControlRecords(
  records: readonly ControlRecord[],
  filters: ControlFilters,
  today: string,
  dueSoonDays: number,
): ControlRecord[] {
  const words = filters.search.toLowerCase().split(/\s+/).filter(Boolean);
  return records.filter((record) => {
    const closed = isControlClosed(record);
    if (filters.scope !== "all" && closed !== (filters.scope === "closed")) return false;
    if (filters.status && record.status !== filters.status) return false;
    if (filters.category && (String(record.values.category ?? "").trim() || NOT_SET) !== filters.category) return false;
    if (filters.owner && controlOwnerKey(record) !== filters.owner) return false;
    if (filters.due && controlDueState(record, today, dueSoonDays) !== filters.due) return false;
    if (filters.grade && controlGrade(record) !== filters.grade) return false;
    if (
      filters.cell &&
      (record.values.probability !== filters.cell.probability || record.values.impact !== filters.cell.impact)
    ) {
      return false;
    }
    if (!words.length) return true;
    const text = [record.number, record.status, ...Object.values(record.values)].filter(Boolean).join("\n").toLowerCase();
    return words.every((word) => text.includes(word));
  });
}

const DUE_FILTERS: readonly string[] = ["overdue", "soon", "later", "none"];
/** The keys the filters use in the address; the search is not kept there. */
export const CONTROL_FILTER_PARAMS = ["show", "status", "category", "owner", "due", "level", "cell"] as const;

/** Filters from the address, so a dashboard tile opens the list it counted. Anything unknown is ignored. */
export function readControlFilters(params: { get(name: string): string | null }, register: ControlRegisterKey): ControlFilters {
  const { statuses } = CONTROL_REGISTERS[register];
  const text = (name: string) => params.get(name)?.trim() ?? "";
  const show = text("show");
  const status = statuses.includes(text("status")) ? text("status") : "";
  const cell = register === "risks" ? /^([1-5])-([1-5])$/.exec(text("cell")) : null;
  const filters: ControlFilters = {
    ...NO_CONTROL_FILTERS,
    status,
    category: text("category"),
    owner: text("owner"),
    due: DUE_FILTERS.includes(text("due")) ? (text("due") as ControlDueFilter) : "",
    grade: controlGrades(register)?.options.includes(text("level")) ? text("level") : "",
    cell: cell ? { probability: Number(cell[1]), impact: Number(cell[2]) } : null,
  };
  if (show === "closed" || show === "all") return filtersInScope(register, filters, show);
  // A closed status asked for by itself is still shown, not hidden by the usual open view.
  return CONTROL_REGISTERS[register].closed.includes(status) ? { ...filters, scope: "all" } : filters;
}

/** The address keys for a set of filters; `null` takes a key out. */
export function controlFilterQuery(filters: ControlFilters): Record<(typeof CONTROL_FILTER_PARAMS)[number], string | null> {
  return {
    show: filters.scope === "open" ? null : filters.scope,
    status: filters.status || null,
    category: filters.category || null,
    owner: filters.owner || null,
    due: filters.due || null,
    level: filters.grade || null,
    cell: filters.cell ? `${filters.cell.probability}-${filters.cell.impact}` : null,
  };
}

/* ── Sorting ────────────────────────────────────────────────────────────────────────────────── */

const fieldOf = (register: ControlRegisterKey, key: string) =>
  CONTROL_REGISTERS[register].fields.find((entry) => entry.key === key);

/** What a register can be sorted by: only what it holds and the settings show. */
export function controlSortFields(register: ControlRegisterKey, settings: ControlsSettings): SortField[] {
  const definition = CONTROL_REGISTERS[register];
  const modes = settings.registers[register].fieldModes;
  const shown = (key: string) => fieldOf(register, key) !== undefined && modes[key] !== "hidden";
  const raisedKey = ["raisedOn", "eventDate"].find(shown);
  const grades = controlGrades(register);
  const fields: Array<SortField | false> = [
    shown(definition.dueField) && {
      key: "due",
      label: register === "milestones" ? "Expected date" : fieldOf(register, definition.dueField)!.label,
      type: "date",
    },
    register === "risks" && { key: "score", label: "Score", type: "number" },
    register !== "risks" && grades !== null && { key: "grade", label: grades.label, type: "number" },
    shown("costExposure") && { key: "costExposure", label: "Cost exposure", type: "number" },
    register === "milestones" && { key: "slip", label: "Slip", type: "number" },
    register !== "milestones" && { key: "raised", label: raisedKey ? fieldOf(register, raisedKey)!.label : "Raised on", type: "date" },
    { key: "changed", label: "Last changed", type: "date" },
    { key: "number", label: "Number", type: "text" },
    { key: "title", label: "Title", type: "text" },
    shown("owner") && { key: "owner", label: "Responsible person", type: "text" },
  ];
  return fields.filter((entry): entry is SortField => entry !== false);
}

/** What needs attention first: the worst risk, the latest event, otherwise the nearest date. */
export function defaultControlSort(register: ControlRegisterKey, settings: ControlsSettings): SortSetting {
  if (register === "risks") return { field: "score", direction: "desc" };
  if (register === "safety") return { field: "raised", direction: "desc" };
  return controlSortFields(register, settings).some((entry) => entry.key === "due")
    ? { field: "due", direction: "asc" }
    : { field: "raised", direction: "desc" };
}

const NUMBER_FIELD: SortField = { key: "number", label: "Number", type: "text" };
const DUE_FIELD: SortField = { key: "due", label: "Due", type: "date" };

export function sortControlRecords(
  records: readonly ControlRecord[],
  register: ControlRegisterKey,
  sort: SortSetting,
  fields: readonly SortField[],
): ControlRecord[] {
  const options = controlGrades(register)?.options ?? [];
  const by = fields.find((entry) => entry.key === sort.field) ?? NUMBER_FIELD;
  return records
    .map((record) => {
      const grade = controlGrade(record);
      const keys: Record<string, unknown> = {
        number: record.number,
        title: record.values.title,
        owner: record.values.owner,
        due: controlDueDate(record),
        raised: controlRaisedOn(record),
        changed: record.history.at(-1)?.at,
        score: riskScore(record),
        grade: grade === null ? null : options.indexOf(grade),
        costExposure: record.values.costExposure,
        slip: milestoneSlipDays(record),
      };
      return { record, keys };
    })
    .sort(
      (a, b) =>
        compareRows(a.keys, b.keys, by, sort.direction) ||
        compareRows(a.keys, b.keys, DUE_FIELD, "asc") ||
        compareRows(a.keys, b.keys, NUMBER_FIELD, "asc"),
    )
    .map((entry) => entry.record);
}

/* ── Figures ────────────────────────────────────────────────────────────────────────────────── */

export interface ControlFigure {
  key: string;
  label: string;
  /** `null` when there is nothing yet to work it out from. */
  value: number | null;
  kind: "count" | "days" | "money" | "slip";
  detail: string;
  /** Set when the figure wants attention. */
  tone?: "danger" | "warning";
}

const average = (values: readonly number[]): number | null =>
  values.length ? Math.round(values.reduce((total, value) => total + value, 0) / values.length) : null;

/** Σ of a money or quantity field; blanks and anything unreadable count as nothing. */
const total = (records: readonly ControlRecord[], key: string): number =>
  records.reduce((sum, record) => sum + (Number(record.values[key]) || 0), 0);

/** Slip across milestones: what is known of it, the worst still open, and how many came in on time. */
export function milestoneFigures(records: readonly ControlRecord[]) {
  const milestones = records.filter((record) => record.register === "milestones");
  const slips = milestones.map(milestoneSlipDays).filter((slip): slip is number => slip !== null);
  const achieved = milestones.filter(isControlClosed);
  const late = milestones
    .filter((record) => !isControlClosed(record) && (milestoneSlipDays(record) ?? 0) > 0)
    .sort((a, b) => milestoneSlipDays(b)! - milestoneSlipDays(a)!)[0];
  return {
    /** Average days moved from baseline, over the milestones whose dates say so. */
    averageSlip: average(slips),
    measured: slips.length,
    worst: late ? { days: milestoneSlipDays(late)!, number: late.number } : null,
    achieved: achieved.length,
    onTime: achieved.filter((record) => (milestoneSlipDays(record) ?? 1) <= 0).length,
  };
}

/** The figures of one register's strip, always an even number so no strip has a hole in it. */
export function controlFigures(
  register: ControlRegisterKey,
  records: readonly ControlRecord[],
  settings: ControlsSettings,
  today: string,
): ControlFigure[] {
  const definition = CONTROL_REGISTERS[register];
  const modes = settings.registers[register].fieldModes;
  const open = records.filter((record) => !isControlClosed(record));
  const closed = records.filter(isControlClosed);
  const count = (key: string, label: string, rows: readonly unknown[], detail: string, tone?: ControlFigure["tone"]): ControlFigure => ({
    key,
    label,
    value: rows.length,
    kind: "count",
    detail,
    ...(tone && rows.length > 0 ? { tone } : {}),
  });
  const graded = (rows: readonly ControlRecord[], ...grades: string[]) =>
    rows.filter((record) => grades.includes(controlGrade(record) ?? ""));
  const due = (state: ControlDueState) => open.filter((record) => controlDueState(record, today, settings.dueSoonDays) === state);

  const figures: ControlFigure[] = [
    count("open", "Open", open, `of ${records.length} in all`),
    ...(modes[definition.dueField] === "hidden"
      ? []
      : [
          count("overdue", "Overdue", due("overdue"), "past their date", "danger"),
          count("soon", "Due soon", due("soon"), `within ${days(settings.dueSoonDays)}`, "warning"),
        ]),
    count("closed", definition.closed[0]!, closed, records.length ? `${Math.round((closed.length / records.length) * 100)}% of all` : "of 0 in all"),
  ];

  const daysToClose = (): ControlFigure => {
    const ages = closed.map((record) => controlAgeDays(record, today)).filter((age): age is number => age !== null);
    return {
      key: "daysToClose",
      label: "Days to close",
      value: average(ages),
      kind: "days",
      detail: ages.length ? `average of ${ages.length} closed` : "none closed yet",
    };
  };

  if (register === "risks") {
    figures.push(
      count("extreme", "Extreme", graded(open, "Extreme"), "open, score 15 to 25", "danger"),
      count("high", "High", graded(open, "High"), "open, score 10 to 14", "warning"),
    );
    if (modes.costExposure !== "hidden") {
      figures.push(
        { key: "exposure", label: "Cost exposure", value: total(open, "costExposure"), kind: "money", detail: "if every open risk happened" },
        count("occurred", "Occurred", open.filter((record) => record.status === "Occurred"), "happened, still open", "danger"),
      );
    }
  } else if (register === "issues") {
    figures.push(
      count("critical", "Critical", graded(open, "Critical"), "open now", "danger"),
      count("high", "High", graded(open, "High"), "open now", "warning"),
      count("onHold", "On hold", open.filter((record) => record.status === "On Hold"), "waiting on something", "warning"),
      daysToClose(),
    );
  } else if (register === "ncr") {
    figures.push(
      count("critical", "Critical", graded(open, "Critical"), "open now", "danger"),
      count("major", "Major", graded(open, "Major"), "open now", "warning"),
      count("verification", "To verify", open.filter((record) => record.status === "Verification"), "corrected, to be checked", "warning"),
      daysToClose(),
    );
  } else if (register === "safety") {
    const lost = total(records, "lostDays");
    figures.push(
      count("unsafe", "Observations", graded(records, "Unsafe act", "Unsafe condition"), "unsafe acts and conditions"),
      count("nearMiss", "Near misses", graded(records, "Near miss"), "nobody hurt"),
      count("injuries", "First aid, medical", graded(records, "First aid", "Medical treatment"), "hurt, no days lost", "warning"),
      count("lostTime", "Lost time, fatal", graded(records, ...LOST_TIME), lost > 0 ? `${days(lost)} lost` : "no days lost", "danger"),
    );
  } else {
    const { averageSlip, measured, worst, achieved, onTime } = milestoneFigures(records);
    figures.push(
      count("atRisk", "At risk", open.filter((record) => record.status === "At Risk"), "still open", "warning"),
      {
        key: "averageSlip",
        label: "Average slip",
        value: averageSlip,
        kind: "slip",
        detail: measured ? `over ${measured} with a new date` : "no forecast or achieved date yet",
        ...(averageSlip !== null && averageSlip > 0 ? { tone: "warning" as const } : {}),
      },
      {
        key: "worstSlip",
        label: "Running latest",
        value: worst?.days ?? null,
        kind: "slip",
        detail: worst ? worst.number : "none running late",
        ...(worst ? { tone: "danger" as const } : {}),
      },
      { key: "onTime", label: "On time", value: achieved ? onTime : null, kind: "count", detail: achieved ? `of ${achieved} achieved` : "none achieved yet" },
    );
  }
  return figures.length % 2 ? figures.slice(0, -1) : figures;
}

/* ── Risk matrix ────────────────────────────────────────────────────────────────────────────── */

/** Risks per cell, `matrix[probability - 1][impact - 1]`; one without both numbers is in none. */
export function riskMatrix(records: readonly ControlRecord[]): number[][] {
  const matrix = Array.from({ length: 5 }, () => [0, 0, 0, 0, 0]);
  for (const record of records) {
    if (riskScore(record) === null) continue;
    const row = matrix[Number(record.values.probability) - 1];
    const column = Number(record.values.impact) - 1;
    if (row && row[column] !== undefined) row[column] += 1;
  }
  return matrix;
}

/** Risks and what they would cost, band by band, worst first. */
export const riskBandTotals = (records: readonly ControlRecord[]) =>
  RISK_BANDS.map(({ band, scores }) => {
    const inBand = records.filter((record) => record.register === "risks" && controlGrade(record) === band);
    return { band, scores, count: inBand.length, exposure: total(inBand, "costExposure") };
  });

/* ── Opening, closing, reopening ────────────────────────────────────────────────────────────── */

/** The status that ends a record of this register. */
export const closingStatus = (register: ControlRegisterKey): string => CONTROL_REGISTERS[register].closed[0]!;

/** Where a closed record goes when it is reopened: the status it was closed from, else the first. */
export function reopenStatus(record: ControlRecord): string {
  const { statuses, closed } = CONTROL_REGISTERS[record.register];
  const entry = closingEntry(record);
  const from = entry ? statusMovedFrom(entry.text) : null;
  return from && statuses.includes(from) && !closed.includes(from) ? from : statuses[0]!;
}

/* ── The form ───────────────────────────────────────────────────────────────────────────────── */

/** A record while it is being typed: every value as the text in its box. */
export interface ControlDraft {
  status: string;
  values: Record<string, string>;
  ownerId: string | null;
  attachments: ControlAttachment[];
}

const toText = (value: ControlValue | undefined): string => (value === null || value === undefined ? "" : String(value));

export const draftFromRecord = (record: ControlRecord): ControlDraft => ({
  status: record.status,
  values: Object.fromEntries(CONTROL_REGISTERS[record.register].fields.map(({ key }) => [key, toText(record.values[key])])),
  ownerId: record.ownerId,
  attachments: [...record.attachments],
});

/** An empty form, with the day it was found or happened already on today. */
export const blankDraft = (register: ControlRegisterKey, today: string): ControlDraft => ({
  status: CONTROL_REGISTERS[register].statuses[0]!,
  values: Object.fromEntries(
    CONTROL_REGISTERS[register].fields.map(({ key }) => [key, key === "raisedOn" || key === "eventDate" ? today : ""]),
  ),
  ownerId: null,
  attachments: [],
});

/** What the form was opened to do. */
export type ControlFormMode = "add" | "edit" | "close" | "reopen";

/** What the form opens with: the record as it is, already in the status that was asked for. */
export function openingDraft(
  register: ControlRegisterKey,
  mode: ControlFormMode,
  record: ControlRecord | null,
  today: string,
): ControlDraft {
  if (!record) return blankDraft(register, today);
  const draft = draftFromRecord(record);
  const status = mode === "close" ? closingStatus(register) : mode === "reopen" ? reopenStatus(record) : draft.status;
  if (register !== "milestones" || mode === "edit") return { ...draft, status };
  // Achieved today unless it says otherwise; one that is open again has not been achieved.
  return { ...draft, status, values: { ...draft.values, actualDate: mode === "close" ? draft.values.actualDate || today : "" } };
}

/**
 * The form's text as values. A number may be typed with commas, spaces or ₹; anything else is left as
 * the text it is, for `validateControlRecord` to refuse.
 */
export function parseDraftValues(register: ControlRegisterKey, values: Record<string, string>): ControlValues {
  const parsed: ControlValues = {};
  for (const { key, type } of CONTROL_REGISTERS[register].fields) {
    const text = (values[key] ?? "").trim();
    const digits = text.replace(/[,\s₹]/g, "");
    parsed[key] = !text ? null : type === "number" && /^-?\d+(\.\d+)?$/.test(digits) ? Number(digits) : text;
  }
  return parsed;
}

const paths = (files: readonly ControlAttachment[]): string => files.map((file) => file.path).sort().join("\n");

/** Whether a form holds anything its starting point does not. */
export function isDraftChanged(register: ControlRegisterKey, start: ControlDraft, draft: ControlDraft): boolean {
  const before = parseDraftValues(register, start.values);
  const now = parseDraftValues(register, draft.values);
  return (
    start.status !== draft.status ||
    start.ownerId !== draft.ownerId ||
    paths(start.attachments) !== paths(draft.attachments) ||
    Object.keys(now).some((key) => now[key] !== before[key])
  );
}

export interface ControlFormField {
  field: ControlField;
  required: boolean;
  /** Required only because of the closing status chosen. */
  toClose: boolean;
}

/** The fields the form shows for a status, each with whether it must be filled in. */
export function controlFormFields(register: ControlRegisterKey, settings: ControlsSettings, status: string): ControlFormField[] {
  const definition = CONTROL_REGISTERS[register];
  const modes = settings.registers[register].fieldModes;
  const isClosing = definition.closed.includes(status);
  return definition.fields
    .filter(({ key }) => modes[key] !== "hidden")
    .map((entry) => {
      const toClose = isClosing && definition.neededToClose.includes(entry.key);
      return { field: entry, toClose, required: toClose || modes[entry.key] === "required" };
    });
}

/** Things worth a second look that do not stop a save, by field. */
export function controlDraftNotes(register: ControlRegisterKey, status: string, values: ControlValues, today: string): Record<string, string> {
  const { closed, dueField } = CONTROL_REGISTERS[register];
  const notes: Record<string, string> = {};
  for (const key of ["raisedOn", "eventDate", "actualDate"]) {
    const day = asDay(values[key]);
    if (day && day > today) notes[key] = "This date is still to come.";
  }
  if (closed.includes(status)) return notes;
  // Slip is counted to this date once it is filled, whatever the status.
  if (asDay(values.actualDate)) notes.actualDate = "Filled in, but the milestone is not marked Achieved.";
  const due = asDay(values[dueField]);
  const forecast = asDay(values.forecastDate);
  const raised = asDay(values.raisedOn) ?? asDay(values.eventDate);
  if (register === "milestones") {
    const expected = forecast ? "forecastDate" : dueField;
    if ((forecast ?? due ?? today) < today) notes[expected] = "This date has passed, so it will show as overdue.";
    else if (due && forecast) notes.forecastDate = `${slipWords(controlDaysBetween(due, forecast))}${due === forecast ? "" : " against the baseline"}.`;
  } else if (due && raised && due < raised) notes[dueField] = "This is before the day it was raised.";
  else if (due && due < today) notes[dueField] = "This date has passed, so it will show as overdue.";
  return notes;
}

/* ── Somebody else's edit ───────────────────────────────────────────────────────────────────── */

export interface ControlRebase {
  draft: ControlDraft;
  /** What the other person changed, now in the form. */
  taken: string[];
  /** What both changed: the form keeps what was typed here. */
  kept: string[];
}

/**
 * Carries what was typed on an old copy of a record over to the newest one: everything this person
 * changed stays as they left it, everything else becomes what is saved now.
 */
export function rebaseControlDraft(base: ControlRecord, latest: ControlRecord, draft: ControlDraft): ControlRebase {
  const mine = parseDraftValues(base.register, draft.values);
  const next: ControlDraft = { ...draft, values: { ...draft.values } };
  const taken: string[] = [];
  const kept: string[] = [];

  for (const { key, label, type } of CONTROL_REGISTERS[base.register].fields) {
    // A person is a name and an id: one changed without the other is still a change.
    const isPerson = type === "person";
    const before = [base.values[key] ?? null, isPerson ? base.ownerId : null];
    const theirs = [latest.values[key] ?? null, isPerson ? latest.ownerId : null];
    const now = [mine[key] ?? null, isPerson ? draft.ownerId : null];
    const same = (a: unknown[], b: unknown[]) => a[0] === b[0] && a[1] === b[1];
    if (same(before, theirs) || same(now, theirs)) continue;
    if (!same(before, now)) {
      kept.push(label);
      continue;
    }
    next.values[key] = toText(latest.values[key]);
    if (isPerson) next.ownerId = latest.ownerId;
    taken.push(label);
  }

  if (latest.status !== base.status && latest.status !== draft.status) {
    if (draft.status === base.status) {
      next.status = latest.status;
      taken.push("Status");
    } else kept.push("Status");
  }

  const has = (files: readonly ControlAttachment[], file: ControlAttachment) => files.some((entry) => entry.path === file.path);
  if (paths(latest.attachments) !== paths(base.attachments)) taken.push("Photos and files");
  next.attachments = [
    // Theirs, less the ones removed here…
    ...latest.attachments.filter((file) => has(draft.attachments, file) || !has(base.attachments, file)),
    // …and the ones added here.
    ...draft.attachments.filter((file) => !has(base.attachments, file) && !has(latest.attachments, file)),
  ];
  return { draft: next, taken, kept };
}

/* ── Photos and files ───────────────────────────────────────────────────────────────────────── */

export const CONTROL_FILES_MAX = 12;
export const CONTROL_FILE_MAX_BYTES = 15 * 1024 * 1024;
const PHOTO_EXTENSIONS = ["jpg", "jpeg", "png", "webp", "heic", "heif"];
const DOCUMENT_EXTENSIONS = ["pdf", "doc", "docx", "xls", "xlsx", "csv", "txt"];
/** Android hands over some photos and downloads with no extension, only a type. */
const FILE_TYPES = /^(image\/(jpeg|png|webp|hei[cf])|application\/(pdf|msword|vnd\.(ms-excel|openxmlformats-officedocument\.(wordprocessingml\.document|spreadsheetml\.sheet)))|text\/(plain|csv))$/i;
/** For the file box: what it offers first. The rule itself is `controlFileProblem`. */
export const CONTROL_FILE_ACCEPT = [...PHOTO_EXTENSIONS, ...DOCUMENT_EXTENSIONS].map((extension) => `.${extension}`).join(",");

const extensionOf = (name: string): string => (/\.([a-z0-9]+)$/i.exec(name.trim())?.[1] ?? "").toLowerCase();

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 KB";
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${Number((bytes / 1024 / 1024).toFixed(1))} MB`;
}

/** Why a file cannot be added, in words for the person choosing it; `null` when it can. */
export function controlFileProblem(file: { name: string; size: number; type: string }): string | null {
  const extension = extensionOf(file.name);
  if (!PHOTO_EXTENSIONS.includes(extension) && !DOCUMENT_EXTENSIONS.includes(extension) && !FILE_TYPES.test(file.type)) {
    return `“${file.name}” cannot be added. Choose a photo, PDF, Word, Excel or text file.`;
  }
  if (file.size <= 0) return `“${file.name}” is empty. Choose it again, or another file.`;
  if (file.size > CONTROL_FILE_MAX_BYTES) {
    return `“${file.name}” is ${formatFileSize(file.size)}. A file can be up to ${formatFileSize(CONTROL_FILE_MAX_BYTES)}.`;
  }
  return null;
}

/** A name Storage takes, still readable, never so long that the path is refused. */
export function safeFileName(name: string): string {
  const extension = extensionOf(name);
  const stem = (extension ? name.trim().slice(0, -(extension.length + 1)) : name.trim()).replace(/[^A-Za-z0-9._-]+/g, "_").slice(0, 80);
  return `${stem || "file"}${extension ? `.${extension}` : ""}`;
}

export type ControlFileKind = "photo" | "pdf" | "sheet" | "document";

/** What a kept file is. A photo is one every browser can draw, so a HEIC from an iPhone is a document. */
export function controlFileKind(file: Pick<ControlAttachment, "name" | "type">): ControlFileKind {
  const extension = extensionOf(file.name);
  if (/^image\/(jpeg|png|webp|gif)$/i.test(file.type) || ["jpg", "jpeg", "png", "webp", "gif"].includes(extension)) return "photo";
  if (extension === "pdf" || file.type === "application/pdf") return "pdf";
  return ["xls", "xlsx", "csv"].includes(extension) ? "sheet" : "document";
}

/* ── History ────────────────────────────────────────────────────────────────────────────────── */

export interface ControlTimelineEntry {
  at: string;
  by: string;
  /** One line per thing that changed. */
  lines: string[];
  kind: "raised" | "closed" | "reopened" | "status" | "edited";
}

/** A record's history as a timeline, newest first. */
export function controlTimeline(record: Pick<ControlRecord, "register" | "history">): ControlTimelineEntry[] {
  const { closed } = CONTROL_REGISTERS[record.register];
  return record.history
    .map((entry): ControlTimelineEntry => {
      const text = String(entry.text ?? "");
      const [from, to] = [statusMovedFrom(text), statusMovedTo(text)];
      return {
        at: String(entry.at ?? ""),
        by: String(entry.byName ?? "").trim() || "Somebody",
        lines: text.split(" · ").filter(Boolean),
        kind:
          text === "Raised"
            ? "raised"
            : to === null
              ? "edited"
              : closed.includes(to)
                ? "closed"
                : from !== null && closed.includes(from)
                  ? "reopened"
                  : "status",
      };
    })
    .reverse();
}
