/**
 * Copying a Tower Progress setup from one project to another (the user, 2026-12-14: "i should be able
 * to copy all this setup from other project").
 *
 * The setup comes in four parts, each copied whole or not at all, replacing this project's own:
 * the activities (with their photographs, documents, fields, form choices and Hold), the tower
 * fields, the field control, and the general rules. Keys and field ids are copied as they are, so a
 * standard activity stays the same activity and its recorded progress lines up; an activity or a
 * tower field this project had that the other does not leaves its list — what was recorded under it
 * is kept, hidden, as when it is switched off — and the copy says so before it is made.
 *
 * Pure — no Firebase — so it is unit-testable with `node --test`.
 */

import type { TowerProgressSettings } from "./project-management-tower-progress.ts";

export const TOWER_SETTINGS_COPY_PARTS = [
  {
    key: "activities",
    label: "Activities",
    settingsKeys: ["activities"],
  },
  {
    key: "towerFields",
    label: "Tower fields",
    settingsKeys: ["towerFields"],
  },
  {
    key: "fieldControl",
    label: "Field control",
    settingsKeys: ["fieldControl"],
  },
  {
    key: "general",
    label: "General",
    settingsKeys: ["evidenceEnforcement", "requireGps", "delayThresholdDays", "watermarkOrganisation"],
  },
] as const;

export type TowerSettingsCopyPart = (typeof TOWER_SETTINGS_COPY_PARTS)[number]["key"];
export type TowerSettingsCopyKey = (typeof TOWER_SETTINGS_COPY_PARTS)[number]["settingsKeys"][number];

/** A plain, independent copy — nothing of the other project's object is shared with this one's. */
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/**
 * This project's settings with the chosen parts taken from the other project, and the settings keys
 * to write (so a save touches those parts only).
 */
export function copyTowerSettings(
  target: TowerProgressSettings,
  source: TowerProgressSettings,
  parts: readonly TowerSettingsCopyPart[],
): { settings: TowerProgressSettings; keys: TowerSettingsCopyKey[] } {
  const chosen = TOWER_SETTINGS_COPY_PARTS.filter((part) => parts.includes(part.key));
  const keys = chosen.flatMap((part) => [...part.settingsKeys]) as TowerSettingsCopyKey[];
  const settings: TowerProgressSettings = { ...target };
  const write = settings as unknown as Record<string, unknown>;
  const read = source as unknown as Record<string, unknown>;
  for (const key of keys) write[key] = clone(read[key]);
  return { settings, keys };
}

/** What this project's lists lose to a copy: names of its activities and tower fields the other lacks. */
export function towerSettingsCopyLosses(
  target: Pick<TowerProgressSettings, "activities" | "towerFields">,
  source: Pick<TowerProgressSettings, "activities" | "towerFields">,
  parts: readonly TowerSettingsCopyPart[],
): { activities: string[]; towerFields: string[] } {
  const activityKeys = new Set(source.activities.map((activity) => activity.key));
  const fieldIds = new Set(source.towerFields.map((field) => field.id));
  return {
    activities: parts.includes("activities")
      ? target.activities.filter((activity) => !activityKeys.has(activity.key)).map((activity) => activity.label)
      : [],
    towerFields: parts.includes("towerFields")
      ? target.towerFields.filter((field) => !fieldIds.has(field.id)).map((field) => field.label)
      : [],
  };
}
