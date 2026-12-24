/**
 * Settings › General Settings: the four numbers every project works with, the limits they are held
 * to, and what a save changes.
 *
 * Pure (no Firebase, no React), so the rules run under `node --test`.
 */

import { DEFAULT_STALL_DAYS } from "./project-management-dashboard.ts";
import { DEFAULT_LEAD_TIME_DAYS } from "./project-management-requirement-planner.ts";
import { DEFAULT_PLAUSIBILITY_LIMIT_PCT } from "./project-management-survey.ts";
import { DEFAULT_VARIATION_TOLERANCE_PCT } from "./project-management-variations.ts";

export interface GeneralSettingsValues {
  variationTolerancePct: number;
  plausibilityLimitPct: number;
  leadTimeDays: number;
  stallDays: number;
}
export type GeneralSettingKey = keyof GeneralSettingsValues;

/** What every screen works with until somebody saves a value of their own. */
export const STANDARD_GENERAL_SETTINGS: GeneralSettingsValues = {
  variationTolerancePct: DEFAULT_VARIATION_TOLERANCE_PCT,
  plausibilityLimitPct: DEFAULT_PLAUSIBILITY_LIMIT_PCT,
  leadTimeDays: DEFAULT_LEAD_TIME_DAYS,
  stallDays: DEFAULT_STALL_DAYS,
};

export const GENERAL_SETTING_KEYS = Object.keys(STANDARD_GENERAL_SETTINGS) as GeneralSettingKey[];

/** The smallest and largest value, and how far one press of − or + goes. */
export const GENERAL_LIMITS: Record<GeneralSettingKey, { min: number; max?: number; step: number }> = {
  variationTolerancePct: { min: 0, max: 100, step: 0.5 },
  plausibilityLimitPct: { min: 1, step: 10 },
  leadTimeDays: { min: 0, step: 1 },
  stallDays: { min: 1, step: 1 },
};

/** The stored document as values; a value that was never saved is the standard one. */
export function readGeneralSettings(data: Record<string, unknown> | undefined): GeneralSettingsValues {
  const read = (key: GeneralSettingKey) => {
    const stored = data?.[key];
    return typeof stored === "number" && Number.isFinite(stored) ? stored : STANDARD_GENERAL_SETTINGS[key];
  };
  return {
    variationTolerancePct: read("variationTolerancePct"),
    plausibilityLimitPct: read("plausibilityLimitPct"),
    leadTimeDays: read("leadTimeDays"),
    stallDays: read("stallDays"),
  };
}

export type GeneralSettingsDraft = Record<GeneralSettingKey, string>;

export const generalDraft = (values: GeneralSettingsValues): GeneralSettingsDraft =>
  Object.fromEntries(GENERAL_SETTING_KEYS.map((key) => [key, String(values[key])])) as GeneralSettingsDraft;

/** The number typed, or null when it is not one this setting can have. */
export function parseGeneralSetting(key: GeneralSettingKey, text: string): number | null {
  const trimmed = text.trim();
  const value = Number(trimmed);
  const { min, max = Number.POSITIVE_INFINITY } = GENERAL_LIMITS[key];
  return trimmed !== "" && Number.isFinite(value) && value >= min && value <= max ? value : null;
}

/** One press of − or +, never past the limits. */
export function stepGeneralSetting(key: GeneralSettingKey, from: number, direction: -1 | 1): number {
  const { min, max = Number.POSITIVE_INFINITY, step } = GENERAL_LIMITS[key];
  const next = Math.round((from + direction * step) * 1000) / 1000;
  return Math.min(max, Math.max(min, next));
}

export interface GeneralSettingsCheck {
  /** The settings that differ from what is saved, wrong ones included. */
  changed: GeneralSettingKey[];
  /** Of those, the ones that cannot be saved as typed. */
  wrong: GeneralSettingKey[];
}

/** A value left as it was saved is never wrong, whatever the limits have become since. */
export function checkGeneralDraft(draft: GeneralSettingsDraft, saved: GeneralSettingsValues): GeneralSettingsCheck {
  const isSaved = (key: GeneralSettingKey) =>
    draft[key].trim() !== "" && Number(draft[key].trim()) === saved[key];
  const changed = GENERAL_SETTING_KEYS.filter((key) => !isSaved(key));
  return { changed, wrong: changed.filter((key) => parseGeneralSetting(key, draft[key]) === null) };
}

/** Of the settings somebody is about to save, those another person has changed since they were read. */
export const movedGeneralSettings = (
  changed: readonly GeneralSettingKey[],
  saved: GeneralSettingsValues,
  now: GeneralSettingsValues,
): GeneralSettingKey[] => changed.filter((key) => now[key] !== saved[key]);
