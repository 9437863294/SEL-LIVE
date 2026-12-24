/**
 * Settings › BOQ: the columns of every project's BOQ — as saved, as edited on screen, and as a save
 * writes them.
 *
 * Edits are kept apart from the saved columns. A save lays them over the columns as the server has
 * them at that moment, so it undoes neither what another person changed nor a column an import
 * brought in while the page was open.
 *
 * Pure (no Firebase, no React), so the rules run under `node --test`.
 */

import {
  DEFAULT_BOQ_COLUMNS,
  mergeBoqColumns,
  type BoqColumnConfig,
  type BoqColumnDataType,
} from "./project-management-boq-columns.ts";

/** What can be set on a column. Its key cannot: every BOQ line is stored under it. */
export type BoqColumnSetting = Pick<BoqColumnConfig, "label" | "dataType" | "showInCosting" | "showInOperational">;

const SETTING_NAMES = ["label", "dataType", "showInCosting", "showInOperational"] as const;

/** The two lists a column can be in, by the name their screens carry. */
export const BOQ_COLUMN_LISTS = [
  { name: "showInCosting", list: "BOQ costing" },
  { name: "showInOperational", list: "Operational BOQ" },
] as const;

export const BOQ_COLUMN_KINDS: ReadonlyArray<{ value: BoqColumnDataType; label: string }> = [
  { value: "text", label: "Text" },
  { value: "number", label: "Number" },
  { value: "percentage", label: "Percentage (0–100)" },
  { value: "date", label: "Date" },
  { value: "yesno", label: "Yes/No" },
];

const KIND_WORDS: Record<BoqColumnDataType, string> = {
  text: "holds text",
  number: "holds numbers",
  percentage: "holds percentages",
  date: "holds dates",
  yesno: "holds Yes or No",
};

const STANDARD = new Map(DEFAULT_BOQ_COLUMNS.map((column) => [column.key, column]));

/** A standard column can be switched off, not removed: the app fills or reads it itself. */
export const isStandardBoqColumn = (key: string): boolean => STANDARD.has(key);

export const isSameBoqColumnSetting = (a: BoqColumnSetting, b: BoqColumnSetting): boolean =>
  SETTING_NAMES.every((name) => a[name] === b[name]);

const settingOf = ({ label, dataType, showInCosting, showInOperational }: BoqColumnSetting): BoqColumnSetting => ({
  label,
  dataType,
  showInCosting,
  showInOperational,
});

/* ── What the BOQ lines hold ───────────────────────────────────────────────────────────────── */

/**
 * What an approved survey or variation writes on a BOQ line, beside the headings of the imported
 * file. It can be shown in the lists too, but nobody would know it by its key.
 */
const WRITTEN_BY_THE_APP: ReadonlyMap<string, Pick<BoqColumnConfig, "label" | "dataType">> = new Map([
  ["surveyedQty", { label: "Surveyed quantity", dataType: "number" }],
  ["surveyRemarks", { label: "Survey remarks", dataType: "text" }],
  ["surveyedByName", { label: "Surveyed by", dataType: "text" }],
  ["surveyedAt", { label: "Surveyed on", dataType: "date" }],
  ["variationApprovedQty", { label: "Extra quantity approved", dataType: "number" }],
]);

/** Whether a field of a BOQ line is worth a column. `surveyedBy` is a user's id; the name is beside it. */
export const isBoqColumnField = (key: string): boolean => key !== "surveyedBy";

/** What the settings call a column before it is given a name of its own: its heading in the file. */
export const boqColumnHeading = (key: string): string => WRITTEN_BY_THE_APP.get(key)?.label ?? key;

/** The columns as saved, then one for each other field the BOQ lines hold, in neither list yet. */
export function boqColumnsWithFields(saved: unknown, fields: readonly string[]): BoqColumnConfig[] {
  const known = new Set(mergeBoqColumns(saved).map(({ key }) => key));
  return mergeBoqColumns(saved, [...fields]).map((column) =>
    known.has(column.key) ? column : { ...column, ...WRITTEN_BY_THE_APP.get(column.key) },
  );
}

/* ── Edits ─────────────────────────────────────────────────────────────────────────────────── */

/** What has been changed on screen and not saved. */
export interface BoqColumnEdits {
  /** What was set on a column, by its key. A name is held as typed, blank included. */
  settings: Readonly<Record<string, Partial<BoqColumnSetting>>>;
  added: readonly string[];
  removed: readonly string[];
  /** The keys in the order chosen; null while no column was moved. */
  order: readonly string[] | null;
}

export const NO_BOQ_COLUMN_EDITS: BoqColumnEdits = { settings: {}, added: [], removed: [], order: null };

/**
 * The columns as these edits leave them. A blank name is the column's own; a column that is newer
 * than the chosen order comes after it. A column nothing happened to stays the same object, so a
 * list of them only draws the rows that changed.
 */
export function editedBoqColumns(saved: readonly BoqColumnConfig[], edits: BoqColumnEdits): BoqColumnConfig[] {
  const held = new Set(saved.map(({ key }) => key));
  const removed = new Set(edits.removed);
  const added = edits.added
    .filter((key) => !held.has(key))
    .map((key): BoqColumnConfig => ({
      key,
      label: key,
      dataType: "text",
      showInCosting: false,
      showInOperational: false,
      order: -1,
    }));
  const columns = [...saved, ...added].filter(({ key }) => !removed.has(key));
  if (edits.order) {
    const places = new Map(edits.order.map((key, place) => [key, place]));
    const placeOf = ({ key }: BoqColumnConfig) => places.get(key) ?? places.size;
    columns.sort((a, b) => placeOf(a) - placeOf(b));
  }
  return columns.map((column, order) => {
    const set = edits.settings[column.key];
    if (!set && column.order === order) return column;
    const next = { ...column, ...set, order };
    return { ...next, label: next.label.trim() || boqColumnHeading(column.key) };
  });
}

const keysOf = (columns: readonly BoqColumnConfig[]) => columns.map(({ key }) => key);

/** Whether the order was really changed: moved there and back again, it was not. */
export function isBoqOrderChanged(saved: readonly BoqColumnConfig[], edits: BoqColumnEdits): boolean {
  if (!edits.order) return false;
  const unmoved = keysOf(editedBoqColumns(saved, { ...edits, order: null }));
  return keysOf(editedBoqColumns(saved, edits)).some((key, place) => key !== unmoved[place]);
}

function withOrder(edits: BoqColumnEdits, saved: readonly BoqColumnConfig[], order: readonly string[]): BoqColumnEdits {
  const next = { ...edits, order };
  return isBoqOrderChanged(saved, next) ? next : { ...edits, order: null };
}

export const withBoqColumnSetting = (
  edits: BoqColumnEdits,
  key: string,
  setting: Partial<BoqColumnSetting>,
): BoqColumnEdits => ({
  ...edits,
  settings: { ...edits.settings, [key]: { ...edits.settings[key], ...setting } },
});

/** Takes a column to a place counted from 1; one past either end is the first or the last. */
export function withBoqColumnMoved(
  edits: BoqColumnEdits,
  saved: readonly BoqColumnConfig[],
  key: string,
  place: number,
): BoqColumnEdits {
  const keys = keysOf(editedBoqColumns(saved, edits));
  const from = keys.indexOf(key);
  const to = Math.min(Math.max(place, 1), keys.length) - 1;
  if (from < 0 || from === to) return edits;
  keys.splice(from, 1);
  keys.splice(to, 0, key);
  return withOrder(edits, saved, keys);
}

/** A column that was not in the list, at its end. */
export const withBoqColumnAdded = (
  edits: BoqColumnEdits,
  key: string,
  setting: BoqColumnSetting,
): BoqColumnEdits => ({
  settings: { ...edits.settings, [key]: setting },
  added: [...edits.added, key],
  removed: edits.removed.filter((each) => each !== key),
  order: edits.order ? [...edits.order, key] : null,
});

export const withBoqColumnRemoved = (edits: BoqColumnEdits, key: string): BoqColumnEdits => ({
  settings: Object.fromEntries(Object.entries(edits.settings).filter(([each]) => each !== key)),
  added: edits.added.filter((each) => each !== key),
  removed: [...edits.removed, key],
  order: edits.order?.filter((each) => each !== key) ?? null,
});

/** Every standard column with its own name, kind, lists and place again; the others after them, as they are. */
export function withStandardBoqColumns(edits: BoqColumnEdits, saved: readonly BoqColumnConfig[]): BoqColumnEdits {
  const others = keysOf(editedBoqColumns(saved, edits)).filter((key) => !isStandardBoqColumn(key));
  const settings: Record<string, Partial<BoqColumnSetting>> = Object.fromEntries(
    Object.entries(edits.settings).filter(([key]) => !isStandardBoqColumn(key)),
  );
  for (const column of saved) {
    const standard = STANDARD.get(column.key);
    if (standard && !isSameBoqColumnSetting(column, standard)) settings[column.key] = settingOf(standard);
  }
  return withOrder({ ...edits, settings }, saved, [...STANDARD.keys(), ...others]);
}

/** Whether taking the standard columns back to standard would change nothing. */
export const areBoqColumnsStandard = (columns: readonly BoqColumnConfig[]): boolean =>
  DEFAULT_BOQ_COLUMNS.every((standard, place) => {
    const column = columns[place];
    return column?.key === standard.key && isSameBoqColumnSetting(column, standard);
  });

/* ── What changed ──────────────────────────────────────────────────────────────────────────── */

export interface BoqColumnChange {
  key: string;
  /** Null for a column that was added. */
  before: BoqColumnConfig | null;
  /** Null for a column that was removed. */
  after: BoqColumnConfig | null;
}

/** The columns these edits really change; the order is `isBoqOrderChanged`'s to say. */
export function boqColumnChanges(saved: readonly BoqColumnConfig[], edits: BoqColumnEdits): BoqColumnChange[] {
  const edited = editedBoqColumns(saved, edits);
  const editedByKey = new Map(edited.map((column) => [column.key, column]));
  const held = new Set(keysOf(saved));
  return [
    ...saved.flatMap((before): BoqColumnChange[] => {
      const after = editedByKey.get(before.key) ?? null;
      return after && isSameBoqColumnSetting(before, after) ? [] : [{ key: before.key, before, after }];
    }),
    ...edited
      .filter(({ key }) => !held.has(key))
      .map((after): BoqColumnChange => ({ key: after.key, before: null, after })),
  ];
}

/**
 * These edits without what was set back to the way it is saved. Written as well, that would undo what
 * somebody else has done to the column since.
 */
export function effectiveBoqColumnEdits(saved: readonly BoqColumnConfig[], edits: BoqColumnEdits): BoqColumnEdits {
  const settings: Record<string, Partial<BoqColumnSetting>> = {};
  for (const { key, before, after } of boqColumnChanges(saved, edits)) {
    if (!after) continue;
    settings[key] = Object.fromEntries(
      SETTING_NAMES.filter((name) => after[name] !== before?.[name]).map((name) => [name, after[name]]),
    ) as Partial<BoqColumnSetting>;
  }
  return { ...edits, settings, order: isBoqOrderChanged(saved, edits) ? edits.order : null };
}

/** What a change does, in words: "called “Item”, no longer in Operational BOQ". */
export function describeBoqColumnChange({ key, before, after }: BoqColumnChange): string {
  if (!after) return "removed";
  return [
    before ? "" : "added",
    after.label === (before?.label ?? key) ? "" : `called “${after.label}”`,
    before?.dataType === after.dataType ? "" : KIND_WORDS[after.dataType],
    ...BOQ_COLUMN_LISTS.map(({ name, list }) => {
      if (after[name] === (before?.[name] ?? false)) return "";
      return after[name] ? `shown in ${list}` : `no longer in ${list}`;
    }),
  ]
    .filter(Boolean)
    .join(", ");
}

/** The changes as the activity log keeps them: `Description.label` from what to what. */
export function boqColumnChangesForLog(
  saved: readonly BoqColumnConfig[],
  edits: BoqColumnEdits,
): Record<string, { from: unknown; to: unknown }> {
  const log: Record<string, { from: unknown; to: unknown }> = {};
  for (const { key, before, after } of boqColumnChanges(saved, edits)) {
    for (const name of SETTING_NAMES) {
      const from = before?.[name] ?? null;
      const to = after?.[name] ?? null;
      if (from !== to) log[`${key}.${name}`] = { from, to };
    }
  }
  if (isBoqOrderChanged(saved, edits)) {
    log.order = { from: keysOf(saved).join(", "), to: keysOf(editedBoqColumns(saved, edits)).join(", ") };
  }
  return log;
}

/**
 * Of what these edits touch, what somebody else has changed since it was read — by name, for the
 * message that says so. Two people who set the same thing the same way do not clash.
 */
export function boqColumnClashes(
  read: readonly BoqColumnConfig[],
  now: readonly BoqColumnConfig[],
  edits: BoqColumnEdits,
): string[] {
  const nowByKey = new Map(now.map((column) => [column.key, column]));
  const clashes = boqColumnChanges(read, edits)
    .filter(({ key, before, after }) => {
      const current = nowByKey.get(key);
      if (!current) return Boolean(before && after);
      if (!before) return after !== null && !isSameBoqColumnSetting(current, after);
      return SETTING_NAMES.some(
        (name) =>
          current[name] !== before[name] &&
          current[name] !== after?.[name] &&
          (after === null || after[name] !== before[name]),
      );
    })
    .map(({ before, after }) => `“${(before ?? after)?.label}”`);
  if (isBoqOrderChanged(read, edits)) {
    const inBoth = new Set(keysOf(read).filter((key) => nowByKey.has(key)));
    const nowOrder = keysOf(now).filter((key) => inBoth.has(key));
    const isMoved = keysOf(read)
      .filter((key) => inBoth.has(key))
      .some((key, place) => key !== nowOrder[place]);
    if (isMoved) clashes.push("the order of the columns");
  }
  return clashes;
}

/* ── What cannot be saved ──────────────────────────────────────────────────────────────────── */

const plainName = (name: string) => name.trim().replace(/\s+/g, " ").toLowerCase();

export interface BoqColumnProblems {
  /** What is wrong with a column, by its key. */
  columns: ReadonlyMap<string, string>;
  /** A list that would be left without columns. */
  lists: readonly string[];
}

/** Two columns of one list under one name cannot be told apart, on screen or in its Excel file. */
export function boqColumnProblems(columns: readonly BoqColumnConfig[]): BoqColumnProblems {
  const problems = new Map<string, string>();
  const lists: string[] = [];
  for (const { name: isShown, list } of BOQ_COLUMN_LISTS) {
    const shown = columns.filter((column) => column[isShown]);
    if (!shown.length) lists.push(`${list} needs at least one column.`);
    const counts = new Map<string, number>();
    for (const { label } of shown) counts.set(plainName(label), (counts.get(plainName(label)) ?? 0) + 1);
    for (const { key, label } of shown) {
      if ((counts.get(plainName(label)) ?? 0) > 1 && !problems.has(key)) {
        problems.set(key, `${list} has another column with this name.`);
      }
    }
  }
  return { columns: problems, lists };
}

/** Why a column cannot be added under this heading; empty when it can. */
export function newBoqColumnProblem(key: string, columns: readonly BoqColumnConfig[]): string {
  if (!key.trim()) return "Enter the heading.";
  const same = columns.find((column) => column.key.toLowerCase() === key.trim().toLowerCase());
  if (!same) return "";
  return same.label === same.key
    ? "This column is in the list already."
    : `This column is in the list already, shown as “${same.label}”.`;
}

/* ── Looking through the list ──────────────────────────────────────────────────────────────── */

/** What the list can be narrowed to. */
export const BOQ_COLUMN_VIEWS = [
  { value: "all", label: "All columns" },
  { value: "costing", label: "In BOQ costing" },
  { value: "operational", label: "In Operational BOQ" },
  { value: "neither", label: "In neither list" },
  { value: "changed", label: "Changed from standard" },
  { value: "other", label: "Added or from an import" },
] as const;
export type BoqColumnView = (typeof BOQ_COLUMN_VIEWS)[number]["value"];

/** Every word typed must be in the column's name or its own heading. */
export function isBoqColumnListed(
  column: BoqColumnConfig,
  { search, view }: { search: string; view: BoqColumnView },
): boolean {
  const standard = STANDARD.get(column.key);
  if (view === "costing" && !column.showInCosting) return false;
  if (view === "operational" && !column.showInOperational) return false;
  if (view === "neither" && (column.showInCosting || column.showInOperational)) return false;
  if (view === "changed" && (!standard || isSameBoqColumnSetting(column, standard))) return false;
  if (view === "other" && standard) return false;
  const haystack = `${column.label} ${boqColumnHeading(column.key)} ${column.key}`.toLowerCase();
  return search
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((word) => haystack.includes(word));
}
