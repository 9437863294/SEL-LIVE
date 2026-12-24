/**
 * Project Controls — the registers a project is run by beside its quantities: risks, issues,
 * non-conformances (NCR), safety events and milestones.
 *
 * All five are one kind of thing — a numbered record with an owner, a date it is due by, a status
 * that ends in "closed", and a history — so they are one collection
 * (`projects/{globalProjectId}/controlRecords`, told apart by `register`) and one set of screens,
 * described by `CONTROL_REGISTERS`. What differs is the fields, the statuses, and what must be true
 * before a record may be closed.
 *
 * Settings (`projectManagementSettings/controls`) decide which registers are in use, each one's
 * categories, and whether each field is required, optional or hidden. Only the fields a register
 * cannot work without are locked (`essential`).
 *
 * Pure — no Firebase, no React — so the rules are tested with `node --test`.
 */

export const CONTROLS_COLLECTION = "controlRecords";
export const CONTROLS_RESOURCE = "Project Management.Project Controls";
export const CONTROLS_BASE_PATH = "/project-management/controls";
export const CONTROLS_SETTINGS_DOC = "controls";

export const CONTROL_REGISTER_KEYS = ["risks", "issues", "ncr", "safety", "milestones"] as const;
export type ControlRegisterKey = (typeof CONTROL_REGISTER_KEYS)[number];

export type ControlFieldType = "text" | "longtext" | "date" | "number" | "select" | "category" | "person";
export type ControlFieldMode = "required" | "optional" | "hidden";

export interface ControlField {
  key: string;
  label: string;
  type: ControlFieldType;
  options?: readonly string[];
  /** The register cannot work without it: always required, not offered in settings. */
  essential?: boolean;
  /** What the field is until the settings say otherwise. */
  mode?: ControlFieldMode;
  /** Shown under (i) beside the label. */
  help?: string;
  min?: number;
  max?: number;
}

export interface ControlRegister {
  key: ControlRegisterKey;
  label: string;
  singular: string;
  /** `RSK` → RSK-001. */
  prefix: string;
  statuses: readonly string[];
  /** The statuses that end a record. */
  closed: readonly string[];
  categories: readonly string[];
  fields: readonly ControlField[];
  /** Fields that must be filled before a record may take a closed status, whatever the settings say. */
  neededToClose: readonly string[];
  /** The field holding the date the record is measured against. */
  dueField: string;
}

const LEVELS = ["Low", "Medium", "High", "Critical"] as const;

const title: ControlField = { key: "title", label: "Title", type: "text", essential: true };
const category: ControlField = { key: "category", label: "Category", type: "category", mode: "required" };
const description: ControlField = { key: "description", label: "Description", type: "longtext" };
const owner: ControlField = { key: "owner", label: "Responsible person", type: "person", mode: "required" };
const location: ControlField = { key: "location", label: "Location", type: "text" };
const contractor: ControlField = { key: "contractor", label: "Contractor or vendor", type: "text" };

export const CONTROL_REGISTERS: Readonly<Record<ControlRegisterKey, ControlRegister>> = {
  risks: {
    key: "risks",
    label: "Risks",
    singular: "Risk",
    prefix: "RSK",
    statuses: ["Open", "Mitigating", "Occurred", "Closed"],
    closed: ["Closed"],
    categories: ["Right of way", "Design", "Procurement", "Construction", "Commercial", "Weather", "Statutory approval", "Safety"],
    neededToClose: ["mitigation"],
    dueField: "dueDate",
    fields: [
      title,
      category,
      description,
      { key: "probability", label: "Probability (1–5)", type: "number", min: 1, max: 5, essential: true, help: "1 is rare, 5 is almost certain." },
      { key: "impact", label: "Impact (1–5)", type: "number", min: 1, max: 5, essential: true, help: "1 is negligible, 5 would stop the project or its margin." },
      { key: "response", label: "Response", type: "select", options: ["Avoid", "Reduce", "Transfer", "Accept"] },
      { key: "mitigation", label: "Mitigation plan", type: "longtext" },
      { key: "costExposure", label: "Cost exposure (₹)", type: "number", min: 0, help: "What it would cost if it happened, before any mitigation." },
      owner,
      { key: "dueDate", label: "Review by", type: "date", mode: "required" },
    ],
  },
  issues: {
    key: "issues",
    label: "Issues",
    singular: "Issue",
    prefix: "ISS",
    statuses: ["Open", "In Progress", "On Hold", "Closed"],
    closed: ["Closed"],
    categories: ["Right of way", "Client", "Design", "Material", "Manpower", "Contractor", "Payment", "Statutory"],
    neededToClose: ["resolution"],
    dueField: "dueDate",
    fields: [
      title,
      category,
      { key: "severity", label: "Priority", type: "select", options: LEVELS, essential: true },
      description,
      location,
      owner,
      { key: "raisedOn", label: "Raised on", type: "date", mode: "required" },
      { key: "dueDate", label: "Resolve by", type: "date", mode: "required" },
      { key: "resolution", label: "Resolution", type: "longtext", help: "Needed before the issue can be closed." },
    ],
  },
  ncr: {
    key: "ncr",
    label: "Non-conformances",
    singular: "NCR",
    prefix: "NCR",
    statuses: ["Open", "Under Correction", "Verification", "Closed"],
    closed: ["Closed"],
    categories: ["Foundation", "Tower erection", "Stringing", "Material", "Workmanship", "Documentation", "Testing"],
    neededToClose: ["rootCause", "correctiveAction"],
    dueField: "dueDate",
    fields: [
      title,
      category,
      { key: "severity", label: "Severity", type: "select", options: ["Minor", "Major", "Critical"], essential: true },
      description,
      location,
      contractor,
      { key: "raisedOn", label: "Found on", type: "date", mode: "required" },
      owner,
      { key: "dueDate", label: "Correct by", type: "date", mode: "required" },
      { key: "rootCause", label: "Root cause", type: "longtext", help: "Needed before the NCR can be closed." },
      { key: "correctiveAction", label: "Corrective action", type: "longtext", help: "Needed before the NCR can be closed." },
      { key: "preventiveAction", label: "Preventive action", type: "longtext" },
    ],
  },
  safety: {
    key: "safety",
    label: "Safety",
    singular: "Safety event",
    prefix: "HSE",
    statuses: ["Reported", "Investigating", "Action Pending", "Closed"],
    closed: ["Closed"],
    categories: ["Work at height", "Lifting", "Electrical", "Excavation", "Vehicle", "Stringing", "Housekeeping", "PPE"],
    neededToClose: ["correctiveAction"],
    dueField: "dueDate",
    fields: [
      title,
      {
        key: "eventType",
        label: "Type",
        type: "select",
        options: ["Unsafe act", "Unsafe condition", "Near miss", "First aid", "Medical treatment", "Lost time injury", "Fatality"],
        essential: true,
      },
      category,
      { key: "eventDate", label: "Happened on", type: "date", essential: true },
      location,
      contractor,
      description,
      { key: "personsInvolved", label: "People involved", type: "number", min: 0 },
      { key: "lostDays", label: "Days lost", type: "number", min: 0 },
      { key: "immediateAction", label: "Immediate action", type: "longtext" },
      { key: "rootCause", label: "Root cause", type: "longtext" },
      { key: "correctiveAction", label: "Corrective action", type: "longtext", help: "Needed before the event can be closed." },
      owner,
      { key: "dueDate", label: "Close out by", type: "date", mode: "required" },
    ],
  },
  milestones: {
    key: "milestones",
    label: "Milestones",
    singular: "Milestone",
    prefix: "MST",
    statuses: ["Planned", "On Track", "At Risk", "Achieved"],
    closed: ["Achieved"],
    categories: ["Contract", "Engineering", "Supply", "Civil", "Erection", "Testing", "Handover"],
    neededToClose: ["actualDate"],
    dueField: "baselineDate",
    fields: [
      title,
      category,
      { key: "baselineDate", label: "Baseline date", type: "date", essential: true, help: "The date first agreed. Slippage is counted from here, so leave it alone once set." },
      { key: "forecastDate", label: "Forecast date", type: "date", help: "When it is now expected. Overdue is judged by this date when it is filled." },
      { key: "actualDate", label: "Achieved on", type: "date", help: "Needed before the milestone can be marked Achieved." },
      owner,
      description,
    ],
  },
};

export const isControlRegisterKey = (value: unknown): value is ControlRegisterKey =>
  CONTROL_REGISTER_KEYS.includes(value as ControlRegisterKey);

/* ── Records ────────────────────────────────────────────────────────────────────────────────── */

export type ControlValue = string | number | null;
export type ControlValues = Record<string, ControlValue>;

export interface ControlHistoryEntry {
  /** ISO time. */
  at: string;
  byId: string;
  byName: string;
  /** "Raised", "Edited", "Status: Open → Closed". */
  text: string;
}

export interface ControlRecord {
  id: string;
  register: ControlRegisterKey;
  number: string;
  status: string;
  values: ControlValues;
  /** The responsible person's user id when picked from the staff; `null` for a typed name. */
  ownerId: string | null;
  attachments: ControlAttachment[];
  history: ControlHistoryEntry[];
  /** Goes up by one on every save; a save based on an older one is refused. */
  revision: number;
}

/** A photograph or document kept with a record. */
export interface ControlAttachment {
  name: string;
  url: string;
  /** Its place in Storage, for removing it. */
  path: string;
  size: number;
  type: string;
}

const HISTORY_LIMIT = 100;

export const formatControlNumber = (register: ControlRegisterKey, sequence: number): string =>
  `${CONTROL_REGISTERS[register].prefix}-${String(sequence).padStart(3, "0")}`;

/** A stored document as a record, or `null` for anything else in the collection (the counters). */
export function readControlRecord(id: string, data: Record<string, unknown>): ControlRecord | null {
  if (!isControlRegisterKey(data.register)) return null;
  const definition = CONTROL_REGISTERS[data.register];
  const stored = (data.values ?? {}) as Record<string, unknown>;
  const values: ControlValues = {};
  for (const field of definition.fields) {
    const value = stored[field.key];
    values[field.key] = typeof value === "string" || typeof value === "number" ? value : null;
  }
  return {
    id,
    register: data.register,
    number: String(data.number ?? ""),
    status: definition.statuses.includes(String(data.status)) ? String(data.status) : definition.statuses[0]!,
    values,
    ownerId: typeof data.ownerId === "string" && data.ownerId ? data.ownerId : null,
    attachments: Array.isArray(data.attachments) ? (data.attachments as ControlAttachment[]) : [],
    history: Array.isArray(data.history) ? (data.history as ControlHistoryEntry[]) : [],
    revision: typeof data.revision === "number" ? data.revision : 0,
  };
}

/** The form's values as they are stored: only the register's own fields, trimmed, blanks as `null`. */
export function cleanControlValues(register: ControlRegisterKey, values: Record<string, unknown>): ControlValues {
  const clean: ControlValues = {};
  for (const field of CONTROL_REGISTERS[register].fields) {
    const value = values[field.key];
    clean[field.key] =
      typeof value === "number" && Number.isFinite(value) ? value : typeof value === "string" && value.trim() ? value.trim() : null;
  }
  return clean;
}

export type ControlRight = "Add" | "Edit" | "Close";

/**
 * The rights a save needs. Ending a record, and reopening one that has ended, is `Close` — the
 * person who raised a non-conformance is not automatically the one who may sign it off.
 */
export function controlSaveRights(
  register: ControlRegisterKey,
  previousStatus: string | null,
  nextStatus: string,
): ControlRight[] {
  const { closed } = CONTROL_REGISTERS[register];
  const rights: ControlRight[] = [previousStatus === null ? "Add" : "Edit"];
  if (closed.includes(nextStatus) !== (previousStatus !== null && closed.includes(previousStatus))) rights.push("Close");
  return rights;
}

export const appendControlHistory = (
  history: readonly ControlHistoryEntry[],
  entry: ControlHistoryEntry,
): ControlHistoryEntry[] => [...history, entry].slice(-HISTORY_LIMIT);

/** What a save changed, in the words of the form. Empty when nothing did. */
export function describeControlChange(
  register: ControlRegisterKey,
  before: Pick<ControlRecord, "status" | "values" | "attachments">,
  after: Pick<ControlRecord, "status" | "values" | "attachments">,
): string {
  const parts: string[] = [];
  if (before.status !== after.status) parts.push(`Status: ${before.status} → ${after.status}`);
  const changed = CONTROL_REGISTERS[register].fields
    .filter((field) => (before.values[field.key] ?? null) !== (after.values[field.key] ?? null))
    .map((field) => field.label);
  if (changed.length) parts.push(`Changed ${changed.join(", ")}`);
  const paths = (attachments: readonly ControlAttachment[]) => attachments.map((file) => file.path);
  const added = paths(after.attachments).filter((path) => !paths(before.attachments).includes(path)).length;
  const removed = paths(before.attachments).filter((path) => !paths(after.attachments).includes(path)).length;
  if (added) parts.push(`Added ${added} file${added === 1 ? "" : "s"}`);
  if (removed) parts.push(`Removed ${removed} file${removed === 1 ? "" : "s"}`);
  return parts.join(" · ");
}

/* ── Settings ───────────────────────────────────────────────────────────────────────────────── */

export interface ControlRegisterSettings {
  enabled: boolean;
  categories: string[];
  fieldModes: Record<string, ControlFieldMode>;
}

export interface ControlsSettings {
  /** Days ahead a record counts as due soon. */
  dueSoonDays: number;
  registers: Record<ControlRegisterKey, ControlRegisterSettings>;
}

export const DEFAULT_DUE_SOON_DAYS = 14;
const FIELD_MODES: readonly ControlFieldMode[] = ["required", "optional", "hidden"];

const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

/** Settings as stored, with every gap filled from the defaults. Never throws on a malformed doc. */
export function resolveControlsSettings(raw: unknown): ControlsSettings {
  const data = asRecord(raw);
  const stored = asRecord(data.registers);
  const registers = {} as Record<ControlRegisterKey, ControlRegisterSettings>;
  for (const key of CONTROL_REGISTER_KEYS) {
    const definition = CONTROL_REGISTERS[key];
    const saved = asRecord(stored[key]);
    const savedModes = asRecord(saved.fieldModes);
    const fieldModes: Record<string, ControlFieldMode> = {};
    for (const field of definition.fields) {
      const mode = savedModes[field.key] as ControlFieldMode;
      fieldModes[field.key] = field.essential
        ? "required"
        : FIELD_MODES.includes(mode)
          ? mode
          : field.mode ?? "optional";
    }
    // A field a record cannot be closed without must stay on the form.
    for (const needed of definition.neededToClose) {
      if (fieldModes[needed] === "hidden") fieldModes[needed] = "optional";
    }
    const categories = Array.isArray(saved.categories)
      ? [...new Set(saved.categories.map((entry) => String(entry).trim()).filter(Boolean))]
      : [];
    registers[key] = {
      enabled: saved.enabled !== false,
      categories: categories.length ? categories : [...definition.categories],
      fieldModes,
    };
  }
  const days = data.dueSoonDays;
  return {
    dueSoonDays: typeof days === "number" && Number.isInteger(days) && days >= 1 && days <= 180 ? days : DEFAULT_DUE_SOON_DAYS,
    registers,
  };
}

export const DEFAULT_CONTROLS_SETTINGS: ControlsSettings = resolveControlsSettings({});

/* ── Rules ──────────────────────────────────────────────────────────────────────────────────── */

export const isControlClosed = (record: Pick<ControlRecord, "register" | "status">): boolean =>
  CONTROL_REGISTERS[record.register].closed.includes(record.status);

const isBlank = (value: ControlValue | undefined) =>
  value === null || value === undefined || (typeof value === "string" && !value.trim());

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Field key → what is wrong with it; `status` for the status itself. Empty when the record may be saved. */
export function validateControlRecord(
  register: ControlRegisterKey,
  draft: Pick<ControlRecord, "status" | "values">,
  settings: ControlsSettings,
): Record<string, string> {
  const definition = CONTROL_REGISTERS[register];
  const modes = settings.registers[register].fieldModes;
  const errors: Record<string, string> = {};
  if (!definition.statuses.includes(draft.status)) errors.status = "Choose a status.";
  for (const field of definition.fields) {
    const value = draft.values[field.key];
    if (isBlank(value)) {
      if (modes[field.key] === "required") errors[field.key] = `${field.label} is needed.`;
      continue;
    }
    if (field.type === "number") {
      if (typeof value !== "number" || !Number.isFinite(value)) errors[field.key] = "Enter a number.";
      else if (field.min !== undefined && value < field.min) errors[field.key] = `Enter ${field.min} or more.`;
      else if (field.max !== undefined && value > field.max) errors[field.key] = `Enter ${field.max} or less.`;
      else if (field.max === 5 && !Number.isInteger(value)) errors[field.key] = "Enter a whole number.";
    }
    if (field.type === "date" && !DATE.test(String(value))) errors[field.key] = "Enter a date.";
  }
  if (definition.closed.includes(draft.status)) {
    for (const key of definition.neededToClose) {
      const field = definition.fields.find((entry) => entry.key === key);
      if (field && isBlank(draft.values[key])) {
        errors[key] = `Needed before this can be ${draft.status === "Achieved" ? "marked achieved" : "closed"}.`;
      }
    }
  }
  return errors;
}

/** Probability × impact, 1–25; `null` for a register without a score or a record missing either. */
export function riskScore(record: Pick<ControlRecord, "register" | "values">): number | null {
  if (record.register !== "risks") return null;
  const { probability, impact } = record.values;
  return typeof probability === "number" && typeof impact === "number" ? probability * impact : null;
}

export type RiskBand = "Low" | "Medium" | "High" | "Extreme";
export const riskBand = (score: number): RiskBand =>
  score >= 15 ? "Extreme" : score >= 10 ? "High" : score >= 5 ? "Medium" : "Low";

/** The date a record is judged by: a milestone's forecast once it has one, else its due date. */
export function controlDueDate(record: Pick<ControlRecord, "register" | "values">): string | null {
  const value =
    (record.register === "milestones" ? record.values.forecastDate : null) ||
    record.values[CONTROL_REGISTERS[record.register].dueField];
  return typeof value === "string" && DATE.test(value) ? value : null;
}

/** Whole days between two yyyy-mm-dd dates; UTC, so a clock change never makes a day 23 hours. */
export const controlDaysBetween = (from: string, to: string): number =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

export const todayKey = (now: Date = new Date()): string =>
  `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;

export type ControlDueState = "overdue" | "soon" | "later" | "none" | "closed";

export function controlDueState(
  record: Pick<ControlRecord, "register" | "status" | "values">,
  today: string,
  dueSoonDays: number,
): ControlDueState {
  if (isControlClosed(record)) return "closed";
  const due = controlDueDate(record);
  if (!due) return "none";
  const days = controlDaysBetween(today, due);
  return days < 0 ? "overdue" : days <= dueSoonDays ? "soon" : "later";
}

/** Days a milestone has moved from its baseline; positive is late. `null` when nothing says so. */
export function milestoneSlipDays(record: Pick<ControlRecord, "register" | "values">): number | null {
  if (record.register !== "milestones") return null;
  const { baselineDate, forecastDate, actualDate } = record.values;
  const now = actualDate || forecastDate;
  return typeof baselineDate === "string" && typeof now === "string" && DATE.test(baselineDate) && DATE.test(now)
    ? controlDaysBetween(baselineDate, now)
    : null;
}

/* ── Dashboard ──────────────────────────────────────────────────────────────────────────────── */

export interface ControlRegisterCount {
  key: ControlRegisterKey;
  label: string;
  total: number;
  open: number;
  overdue: number;
  soon: number;
}

export interface ControlsSummary {
  registers: ControlRegisterCount[];
  open: number;
  overdue: number;
  soon: number;
  /** Open risks scored 15 or more. */
  extremeRisks: number;
  /** Σ cost exposure of open risks. */
  costExposure: number;
  /** Open risks per cell, `matrix[probability - 1][impact - 1]`. */
  matrix: number[][];
  majorNcrs: number;
  /** Lost time injuries and fatalities. */
  lostTimeEvents: number;
  /** Days since the last of those; `null` when there has been none. */
  daysSinceLostTime: number | null;
  /** Unsafe acts, unsafe conditions and near misses. */
  safetyObservations: number;
  milestonesAchieved: number;
  milestonesTotal: number;
  /** The most a milestone still open is running late, in days (0 when none is). */
  worstSlipDays: number;
}

const LOST_TIME = ["Lost time injury", "Fatality"];
const OBSERVATIONS = ["Unsafe act", "Unsafe condition", "Near miss"];

/** Every figure on the dashboard, from the registers in use. */
export function summariseControls(
  records: readonly ControlRecord[],
  settings: ControlsSettings,
  today: string,
): ControlsSummary {
  const inUse = records.filter((record) => settings.registers[record.register].enabled);
  const of = (key: ControlRegisterKey) => inUse.filter((record) => record.register === key);
  const state = (record: ControlRecord) => controlDueState(record, today, settings.dueSoonDays);

  const registers = CONTROL_REGISTER_KEYS.filter((key) => settings.registers[key].enabled).map((key) => {
    const rows = of(key);
    return {
      key,
      label: CONTROL_REGISTERS[key].label,
      total: rows.length,
      open: rows.filter((record) => !isControlClosed(record)).length,
      overdue: rows.filter((record) => state(record) === "overdue").length,
      soon: rows.filter((record) => state(record) === "soon").length,
    };
  });
  const sum = (pick: (entry: ControlRegisterCount) => number) => registers.reduce((total, entry) => total + pick(entry), 0);

  const openRisks = of("risks").filter((record) => !isControlClosed(record));
  const matrix = Array.from({ length: 5 }, () => [0, 0, 0, 0, 0]);
  for (const risk of openRisks) {
    const row = matrix[Number(risk.values.probability) - 1];
    const column = Number(risk.values.impact) - 1;
    if (row && row[column] !== undefined) row[column] += 1;
  }

  const safety = of("safety");
  const lostTime = safety.filter((record) => LOST_TIME.includes(String(record.values.eventType)));
  const lastLostTime = lostTime
    .map((record) => String(record.values.eventDate ?? ""))
    .filter((date) => DATE.test(date) && date <= today)
    .sort()
    .at(-1);
  const milestones = of("milestones");

  return {
    registers,
    open: sum((entry) => entry.open),
    overdue: sum((entry) => entry.overdue),
    soon: sum((entry) => entry.soon),
    extremeRisks: openRisks.filter((record) => (riskScore(record) ?? 0) >= 15).length,
    costExposure: openRisks.reduce((total, record) => total + (Number(record.values.costExposure) || 0), 0),
    matrix,
    majorNcrs: of("ncr").filter((record) => !isControlClosed(record) && record.values.severity !== "Minor").length,
    lostTimeEvents: lostTime.length,
    daysSinceLostTime: lastLostTime ? controlDaysBetween(lastLostTime, today) : null,
    safetyObservations: safety.filter((record) => OBSERVATIONS.includes(String(record.values.eventType))).length,
    milestonesAchieved: milestones.filter(isControlClosed).length,
    milestonesTotal: milestones.length,
    worstSlipDays: Math.max(0, ...milestones.filter((record) => !isControlClosed(record)).map((record) => milestoneSlipDays(record) ?? 0)),
  };
}

/* ── Export ─────────────────────────────────────────────────────────────────────────────────── */

/** A register for `PmExportButton`: number, status, then every field the settings show. */
export function controlsExport(
  register: ControlRegisterKey,
  records: readonly ControlRecord[],
  settings: ControlsSettings,
): { columns: Array<{ header: string; key: string; width: number; numFmt?: string }>; rows: Array<Record<string, unknown>> } {
  const fields = CONTROL_REGISTERS[register].fields.filter(
    (field) => settings.registers[register].fieldModes[field.key] !== "hidden",
  );
  return {
    columns: [
      { header: "No.", key: "_number", width: 12 },
      { header: "Status", key: "_status", width: 16 },
      ...(register === "risks" ? [{ header: "Score", key: "_score", width: 10 }] : []),
      ...fields.map((field) => ({
        header: field.label,
        key: field.key,
        width: field.type === "longtext" || field.key === "title" ? 44 : 20,
        ...(field.type === "date" ? { numFmt: "dd-mmm-yyyy" } : {}),
        ...(field.key === "costExposure" ? { numFmt: "#,##,##0" } : {}),
      })),
    ],
    rows: records.map((record) => ({
      _number: record.number,
      _status: record.status,
      _score: riskScore(record),
      ...Object.fromEntries(
        fields.map((field) => {
          const value = record.values[field.key] ?? null;
          // UTC midnight: the writer stores UTC, so a local date would land on the day before.
          return [field.key, field.type === "date" && typeof value === "string" && DATE.test(value) ? new Date(`${value}T00:00:00Z`) : value];
        }),
      ),
    })),
  };
}
