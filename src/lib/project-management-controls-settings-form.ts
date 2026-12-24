/**
 * The Project Controls settings while somebody is changing them: categories added, renamed, moved and
 * taken away, what is wrong with them, and what is not saved yet. What the settings are, with their
 * defaults, is in `project-management-controls.ts`.
 *
 * Pure — no Firebase, no React — so it is tested with `node --test`.
 */

import {
  CONTROL_REGISTERS,
  CONTROL_REGISTER_KEYS,
  DEFAULT_CONTROLS_SETTINGS,
  resolveControlsSettings,
  type ControlFieldMode,
  type ControlRecord,
  type ControlRegisterKey,
  type ControlRegisterSettings,
  type ControlsSettings,
} from "./project-management-controls.ts";

/** Longer than any name that still reads well in a filter. */
export const CATEGORY_MAX_LENGTH = 60;
export const DUE_SOON_LIMITS = { min: 1, max: 180 } as const;

export interface CategoryDraft {
  /** Stays with the row while it is renamed and moved. */
  id: string;
  name: string;
  /** The name it is saved under; `null` for one added since. */
  savedAs: string | null;
}

export interface RegisterSettingsDraft {
  enabled: boolean;
  categories: CategoryDraft[];
  fieldModes: Record<string, ControlFieldMode>;
}

export interface ControlsSettingsDraft {
  /** As typed. */
  dueSoonDays: string;
  registers: Record<ControlRegisterKey, RegisterSettingsDraft>;
}

/* ── To the form and back ───────────────────────────────────────────────────────────────────── */

const byRegister = <T>(make: (key: ControlRegisterKey) => T): Record<ControlRegisterKey, T> =>
  Object.fromEntries(CONTROL_REGISTER_KEYS.map((key) => [key, make(key)])) as Record<ControlRegisterKey, T>;

function registerDraft(settings: ControlRegisterSettings, savedNames: readonly string[]): RegisterSettingsDraft {
  return {
    enabled: settings.enabled,
    categories: settings.categories.map((name) => ({ id: `name:${name}`, name, savedAs: savedNames.includes(name) ? name : null })),
    fieldModes: { ...settings.fieldModes },
  };
}

export const draftFromSettings = (settings: ControlsSettings): ControlsSettingsDraft => ({
  dueSoonDays: String(settings.dueSoonDays),
  registers: byRegister((key) => registerDraft(settings.registers[key], settings.registers[key].categories)),
});

/** One register as it was before anybody changed it, ready to be saved over what is stored now. */
export const defaultRegisterDraft = (register: ControlRegisterKey, saved: ControlsSettings): RegisterSettingsDraft =>
  registerDraft(DEFAULT_CONTROLS_SETTINGS.registers[register], saved.registers[register].categories);

export const defaultSettingsDraft = (saved: ControlsSettings): ControlsSettingsDraft => ({
  dueSoonDays: String(DEFAULT_CONTROLS_SETTINGS.dueSoonDays),
  registers: byRegister((key) => defaultRegisterDraft(key, saved)),
});

/** The settings to store. Only for a draft without problems. */
export const settingsFromDraft = (draft: ControlsSettingsDraft): ControlsSettings =>
  resolveControlsSettings({
    dueSoonDays: Number(draft.dueSoonDays),
    registers: byRegister((key) => {
      const { enabled, categories, fieldModes } = draft.registers[key];
      return { enabled, categories: categories.map(({ name }) => tidy(name)), fieldModes };
    }),
  });

/* ── Categories ─────────────────────────────────────────────────────────────────────────────── */

const tidy = (name: string): string => name.trim().replace(/\s+/g, " ");
const sameName = (a: string, b: string): boolean => tidy(a).toLowerCase() === tidy(b).toLowerCase();

/** What is wrong with a name, beside every other on the list; `null` when it may be used. */
export function categoryProblem(name: string, others: readonly CategoryDraft[]): string | null {
  if (!tidy(name)) return "Give it a name, or remove it.";
  const twin = others.find((other) => sameName(other.name, name));
  return twin ? `“${tidy(twin.name)}” is on the list already.` : null;
}

/** Adds a name at the end. One that was taken off since the last save comes back as itself. */
export function addCategory(rows: readonly CategoryDraft[], name: string, savedNames: readonly string[]): CategoryDraft[] {
  const added = tidy(name);
  const isBack = savedNames.includes(added) && !rows.some((row) => row.savedAs === added);
  const last = Math.max(0, ...rows.map((row) => (row.id.startsWith("new:") ? Number(row.id.slice(4)) : 0)));
  return [...rows, { id: `new:${last + 1}`, name: added, savedAs: isBack ? added : null }];
}

/** Moves a row one place up (−1) or down (1); past either end it stays where it is. */
export function moveCategory(rows: readonly CategoryDraft[], id: string, by: -1 | 1): CategoryDraft[] {
  const from = rows.findIndex((row) => row.id === id);
  const to = from + by;
  const next = [...rows];
  if (from < 0 || to < 0 || to >= rows.length) return next;
  [next[from], next[to]] = [next[to]!, next[from]!];
  return next;
}

/** How many records of a register carry each category. */
export function categoryCounts(records: readonly ControlRecord[], register: ControlRegisterKey): Map<string, number> {
  const counts = new Map<string, number>();
  for (const record of records) {
    const name = record.register === register ? String(record.values.category ?? "").trim() : "";
    if (name) counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return counts;
}

/**
 * Names being taken off the list, or renamed, that records still carry. A record keeps the name it
 * was saved with, so the person changing the list should know before saving.
 */
export function namesLeftOnRecords(
  savedNames: readonly string[],
  rows: readonly CategoryDraft[],
  counts: ReadonlyMap<string, number>,
): Array<{ name: string; count: number; renamedTo: string | null }> {
  return savedNames.flatMap((name) => {
    const count = counts.get(name) ?? 0;
    // Still offered under this name, by whichever row.
    if (!count || rows.some((row) => tidy(row.name) === tidy(name))) return [];
    const renamed = rows.find((row) => row.savedAs === name);
    return [{ name, count, renamedTo: renamed ? tidy(renamed.name) || null : null }];
  });
}

/* ── What is wrong ──────────────────────────────────────────────────────────────────────────── */

export interface SettingsProblem {
  /** `null` for the due-soon days. */
  register: ControlRegisterKey | null;
  /** The category's row; `null` when it is the whole list. */
  id: string | null;
  text: string;
}

const isAsSaved = (row: CategoryDraft): boolean => row.savedAs !== null && tidy(row.name) === tidy(row.savedAs);

/** Everything that stops a save, in the order it stands on the page. */
export function settingsProblems(draft: ControlsSettingsDraft): SettingsProblem[] {
  const problems: SettingsProblem[] = [];
  const { min, max } = DUE_SOON_LIMITS;
  const typed = draft.dueSoonDays.trim();
  if (!/^\d+$/.test(typed) || Number(typed) < min || Number(typed) > max) {
    problems.push({ register: null, id: null, text: `Enter a whole number from ${min} to ${max}.` });
  }
  for (const register of CONTROL_REGISTER_KEYS) {
    const { categories } = draft.registers[register];
    if (!categories.length) problems.push({ register, id: null, text: "Keep at least one category." });
    categories.forEach((row, index) => {
      // Of two alike, the one typed over or added is marked, not the one that was there; of two such, the later.
      const text = categoryProblem(
        row.name,
        categories.filter((other, place) => (isAsSaved(other) === isAsSaved(row) ? place < index : isAsSaved(other))),
      );
      if (text) problems.push({ register, id: row.id, text });
    });
  }
  return problems;
}

/* ── What is not saved ──────────────────────────────────────────────────────────────────────── */

const counted = (count: number, one: string, many: string): string => `${count} ${count === 1 ? one : many}`;

/** What has been changed on one register since it was saved, in words; empty when nothing has. */
export function registerChanges(saved: ControlRegisterSettings, draft: RegisterSettingsDraft): string[] {
  const { categories } = draft;
  const kept = categories.filter((row) => row.savedAs !== null);
  const added = categories.length - kept.length;
  const renamed = kept.filter((row) => tidy(row.name) !== tidy(row.savedAs!)).length;
  const removed = saved.categories.length - kept.length;
  const order = saved.categories.filter((name) => kept.some((row) => row.savedAs === name));
  const isReordered = order.some((name, index) => kept[index]!.savedAs !== name);
  const fields = Object.keys(saved.fieldModes).filter((key) => saved.fieldModes[key] !== draft.fieldModes[key]).length;
  return [
    ...(saved.enabled === draft.enabled ? [] : [draft.enabled ? "switched on" : "switched off"]),
    ...(added ? [`${counted(added, "category", "categories")} added`] : []),
    ...(renamed ? [`${counted(renamed, "category", "categories")} renamed`] : []),
    ...(removed ? [`${counted(removed, "category", "categories")} removed`] : []),
    ...(isReordered ? ["categories reordered"] : []),
    ...(fields ? [`${counted(fields, "field", "fields")} changed`] : []),
  ];
}

/** The parts of the page with something unsaved on them, by name: "Due soon", "Risks". */
export function changedParts(saved: ControlsSettings, draft: ControlsSettingsDraft): string[] {
  return [
    ...(draft.dueSoonDays.trim() === String(saved.dueSoonDays) ? [] : ["Due soon"]),
    ...CONTROL_REGISTER_KEYS.filter((key) => registerChanges(saved.registers[key], draft.registers[key]).length > 0).map(
      (key) => CONTROL_REGISTERS[key].label,
    ),
  ];
}

/* ── Defaults ───────────────────────────────────────────────────────────────────────────────── */

export function isRegisterAtDefaults(register: ControlRegisterKey, draft: RegisterSettingsDraft): boolean {
  const standard = DEFAULT_CONTROLS_SETTINGS.registers[register];
  return (
    draft.enabled === standard.enabled &&
    draft.categories.length === standard.categories.length &&
    draft.categories.every((row, index) => tidy(row.name) === standard.categories[index]) &&
    Object.keys(standard.fieldModes).every((key) => draft.fieldModes[key] === standard.fieldModes[key])
  );
}

export const isAtDefaults = (draft: ControlsSettingsDraft): boolean =>
  draft.dueSoonDays.trim() === String(DEFAULT_CONTROLS_SETTINGS.dueSoonDays) &&
  CONTROL_REGISTER_KEYS.every((key) => isRegisterAtDefaults(key, draft.registers[key]));

/* ── Fields ─────────────────────────────────────────────────────────────────────────────────── */

/** How many of a register's fields are required, optional and hidden. */
export function fieldModeCounts(draft: RegisterSettingsDraft): Record<ControlFieldMode, number> {
  const counts: Record<ControlFieldMode, number> = { required: 0, optional: 0, hidden: 0 };
  for (const mode of Object.values(draft.fieldModes)) counts[mode] += 1;
  return counts;
}
