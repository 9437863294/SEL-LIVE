/**
 * The form the earned value rules are edited with: what was typed, read into the settings that are
 * stored, with what is wrong beside each box — and what every rule reaches in the BOQ, because a rule
 * that reaches nothing looks just like one that works.
 *
 * What may be stored is for `validateProjectControlSettings` to decide; this turns what it finds into
 * words for a box. Settings the page does not show keep the value they have.
 *
 * Pure (no Firebase, no React) so the rules are unit-testable with `node --test`.
 */

import { parsePercent } from "./project-control-baseline-form.ts";
import type { BoqGroup } from "./project-control-boq-groups.ts";
import {
  ALL_TOWER_ACTIVITIES,
  DEFAULT_PROJECT_CONTROL_SETTINGS,
  SUPPLY_EARNING_STAGES,
  earningRuleTotal,
  findSupplyEarningOverride,
  overrideMatches,
  validateProjectControlSettings,
  type ControlSettingsValidationError,
  type ProjectControlSettings,
  type RiskProbabilityBand,
  type SupplyEarningOverride,
  type SupplyEarningRule,
  type SupplyEarningStage,
  type TowerMeasure,
} from "./project-control-settings.ts";
import type { TowerActivityConfig } from "./project-management-tower-progress.ts";

const round2 = (value: number): number => Math.round(value * 100) / 100;

/* ── The shares of one rule ─────────────────────────────────────────────────────────────────── */

/** What was typed for each stage. */
export type SharesForm = Record<SupplyEarningStage, string>;

/** One value for every stage, in stage order. */
const eachStage = <T>(valueOf: (stage: SupplyEarningStage) => T): Record<SupplyEarningStage, T> =>
  Object.fromEntries(SUPPLY_EARNING_STAGES.map((stage) => [stage, valueOf(stage)])) as Record<SupplyEarningStage, T>;

export const sharesForm = (rule: SupplyEarningRule): SharesForm => eachStage((stage) => String(rule[stage]));

/** The shares as typed. A stage left blank earns nothing; one that is not a number is `NaN`. */
export const readShares = (form: SharesForm): SupplyEarningRule => eachStage((stage) => parsePercent(form[stage]) ?? 0);

/** How much of a line is earned once each stage is passed, the stages before it included. */
export function earnedByThen(rule: SupplyEarningRule): Record<SupplyEarningStage, number> {
  let earned = 0;
  return eachStage((stage) => {
    earned = round2(earned + (rule[stage] || 0));
    return earned;
  });
}

/** What still has to change for a total to make 100; empty when it does. */
export function totalNote(total: number): string {
  if (total === 100) return "";
  return total < 100 ? `${round2(100 - total)}% still to give out` : `${round2(total - 100)}% too much`;
}

const NOT_A_SHARE = "Enter a number from 0 to 100.";

/** What is wrong with a total, naming the rule it is of where there are several. */
const totalProblem = (total: number, rule = ""): string | undefined =>
  total === 100
    ? undefined
    : `The shares${rule ? ` for ${rule}` : ""} add up to ${total}%. They have to make 100%.`;

export type SharesProblems = Partial<Record<SupplyEarningStage | "total", string>>;

/** What is wrong with one rule's shares. A total is only spoken of once every share can be read. */
export function sharesProblems(rule: SupplyEarningRule): SharesProblems {
  const unread = SUPPLY_EARNING_STAGES.filter((stage) => Number.isNaN(rule[stage]));
  if (unread.length) return Object.fromEntries(unread.map((stage) => [stage, NOT_A_SHARE]));
  const total = totalProblem(earningRuleTotal(rule));
  return total ? { total } : {};
}

/* ── Rules for some items ───────────────────────────────────────────────────────────────────── */

type Named = Pick<SupplyEarningOverride, "scope2" | "category1">;

const normalise = (value: string | undefined): string => (value ?? "").trim().toLowerCase();

const isSameNamed = (a: Named, b: Named): boolean =>
  normalise(a.scope2) === normalise(b.scope2) && normalise(a.category1) === normalise(b.category1);

/** "Supply – Conductor", or the one of the two it names. */
export const overrideName = ({ scope2, category1 }: Named): string =>
  [scope2, category1].filter(Boolean).join(" – ");

const supplyGroups = (groups: readonly BoqGroup[]): BoqGroup[] => groups.filter((group) => group.lane === "supply");

/** Each name once, however it is capitalised, in alphabetical order. */
function distinctNames(names: readonly string[]): string[] {
  const seen = new Map<string, string>();
  for (const name of names) if (name && !seen.has(normalise(name))) seen.set(normalise(name), name);
  return [...seen.values()].sort((a, b) => a.localeCompare(b, "en", { numeric: true, sensitivity: "base" }));
}

/** The BOQ's scopes that are measured as supply. */
export const supplyScopes = (groups: readonly BoqGroup[]): string[] =>
  distinctNames(supplyGroups(groups).map((group) => group.scope));

/** The categories of those lines; only the ones inside a scope, once one is chosen. */
export const supplyCategories = (groups: readonly BoqGroup[], scope2: string): string[] =>
  distinctNames(
    supplyGroups(groups)
      .filter((group) => overrideMatches({ scope2 }, { scope2: group.scope }))
      .map((group) => group.category),
  );

/** How many supply lines of the BOQ have this scope and this category; either may be left open. */
export const linesNamed = (groups: readonly BoqGroup[], named: Named): number =>
  supplyGroups(groups)
    .filter((group) => overrideMatches(named, { scope2: group.scope, category1: group.category }))
    .reduce((count, group) => count + group.itemIds.length, 0);

export interface OverrideForm {
  /** Empty for any. */
  scope2: string;
  category1: string;
  shares: SharesForm;
}

/** A rule to be edited, or a new one starting from the shares every other line has. */
export const overrideForm = (from: Partial<SupplyEarningOverride> & { rule: SupplyEarningRule }): OverrideForm => ({
  scope2: from.scope2 ?? "",
  category1: from.category1 ?? "",
  shares: sharesForm(from.rule),
});

/** The rule a form makes, and what is wrong with it. `others` are the project's other rules. */
export function readOverride(
  form: OverrideForm,
  others: readonly SupplyEarningOverride[],
): { override: SupplyEarningOverride; problems: SharesProblems & { named?: string } } {
  const override: SupplyEarningOverride = {
    ...(form.scope2 ? { scope2: form.scope2 } : {}),
    ...(form.category1 ? { category1: form.category1 } : {}),
    rule: readShares(form.shares),
  };
  const named =
    !form.scope2 && !form.category1
      ? "Choose a scope, a category or both."
      : others.some((other) => isSameNamed(other, override))
        ? "There is already a rule for these. Edit that one instead."
        : undefined;
  return { override, problems: { ...(named ? { named } : {}), ...sharesProblems(override.rule) } };
}

export interface OverrideRow {
  id: string;
  /** Its place in the list, which decides between two rules a line fits equally well. */
  index: number;
  override: SupplyEarningOverride;
  /** BOQ lines that go by this rule. Absent when the BOQ could not be read. */
  lines?: number;
  problem?: string;
}

/** The rules as a table shows them, with the lines each one really decides. */
export function overrideRows(
  overrides: readonly SupplyEarningOverride[],
  groups: readonly BoqGroup[] | null,
): OverrideRow[] {
  const decided = new Map<SupplyEarningOverride, number>(overrides.map((override) => [override, 0]));
  for (const group of supplyGroups(groups ?? [])) {
    const winner = findSupplyEarningOverride(overrides, { scope2: group.scope, category1: group.category });
    if (winner) decided.set(winner, (decided.get(winner) ?? 0) + group.itemIds.length);
  }
  return overrides.map((override, index) => {
    const isRepeat = overrides.slice(0, index).some((other) => isSameNamed(other, override));
    const name = overrideName(override);
    const problem = isRepeat
      ? `There is more than one rule for ${name}. Only the first is used.`
      : totalProblem(earningRuleTotal(override.rule), name);
    return {
      id: `${normalise(override.scope2)}|${normalise(override.category1)}${isRepeat ? `|${index}` : ""}`,
      index,
      override,
      ...(groups ? { lines: decided.get(override) ?? 0 } : {}),
      ...(problem ? { problem } : {}),
    };
  });
}

/** The rules with one of them a place higher. */
export function raiseOverride(overrides: readonly SupplyEarningOverride[], index: number): SupplyEarningOverride[] {
  const next = [...overrides];
  if (index > 0 && index < next.length) next.splice(index - 1, 0, ...next.splice(index, 1));
  return next;
}

/* ── Erection by Tower Progress ─────────────────────────────────────────────────────────────── */

export interface TowerMeasureRow {
  /** The BOQ group's key. */
  id: string;
  label: string;
  /** Its BOQ lines; absent for a group that is no longer erection in the BOQ. */
  lines?: number;
  /** The activity that measures it; empty for the quantity certified in a JMC. */
  activity: string;
  problem?: string;
}

const isKnownActivity = (activity: string, activities: readonly TowerActivityConfig[]): boolean =>
  activity === ALL_TOWER_ACTIVITIES || activities.some((entry) => entry.key === activity && entry.enabled);

/**
 * Every erection group of the BOQ with what measures it, then the links whose group has gone from
 * the BOQ since: those do nothing, and only somebody who sees them can take them out.
 */
export function towerMeasureRows(
  groups: readonly BoqGroup[],
  measures: readonly TowerMeasure[],
  activities: readonly TowerActivityConfig[] | null,
): TowerMeasureRow[] {
  const erection = groups.filter((group) => group.lane === "erection");
  const activityOf = new Map(measures.map((measure) => [measure.groupKey, measure.activity]));
  const keys = new Set(erection.map((group) => group.key));
  return [
    ...erection.map((group): TowerMeasureRow => {
      const activity = activityOf.get(group.key) ?? "";
      const isLost = activity !== "" && activities !== null && !isKnownActivity(activity, activities);
      return {
        id: group.key,
        label: group.label,
        lines: group.itemIds.length,
        activity,
        ...(isLost
          ? { problem: "Tower Progress no longer uses this activity, so this work earns nothing. Choose another." }
          : {}),
      };
    }),
    ...measures
      .filter((measure) => !keys.has(measure.groupKey))
      .map((measure): TowerMeasureRow => ({
        id: measure.groupKey,
        label: measure.groupKey.split("|").filter(Boolean).join(" – "),
        activity: measure.activity,
        problem: "The BOQ has no erection line under this name any more, so this link does nothing.",
      })),
  ];
}

/** What a group can be measured by in Tower Progress. The one chosen stays in the list when it is switched off. */
export function towerActivityChoices(
  activities: readonly TowerActivityConfig[],
  chosen: string,
): Array<{ value: string; label: string }> {
  const choices = [
    { value: ALL_TOWER_ACTIVITIES, label: "Whole tower, every activity" },
    ...activities.filter((activity) => activity.enabled).map((activity) => ({ value: activity.key, label: activity.label })),
  ];
  if (chosen && !choices.some((choice) => choice.value === chosen)) {
    const known = activities.find((activity) => activity.key === chosen);
    choices.push({ value: chosen, label: `${known?.label ?? chosen} (not in use)` });
  }
  return choices;
}

/** The links with one group measured by another activity; an empty one goes back to the JMC. */
export function setTowerMeasure(
  measures: readonly TowerMeasure[],
  groupKey: string,
  activity: string,
): TowerMeasure[] {
  if (!activity) return measures.filter((measure) => measure.groupKey !== groupKey);
  return measures.some((measure) => measure.groupKey === groupKey)
    ? measures.map((measure) => (measure.groupKey === groupKey ? { groupKey, activity } : measure))
    : [...measures, { groupKey, activity }];
}

/* ── The whole page ─────────────────────────────────────────────────────────────────────────── */

export const RISK_SCORES = [1, 2, 3, 4, 5] as const satisfies readonly RiskProbabilityBand[];

export interface RulesForm {
  shares: SharesForm;
  spiRedBelow: string;
  cpiRedBelow: string;
  closeOnVerifiedProgress: boolean;
  /** The chance each probability score stands for, in percent. */
  chances: Record<RiskProbabilityBand, string>;
  riskCriticalScore: string;
  overrides: readonly SupplyEarningOverride[];
  towerMeasures: readonly TowerMeasure[];
}

const eachScore = <T>(valueOf: (score: RiskProbabilityBand) => T): Record<RiskProbabilityBand, T> => ({
  1: valueOf(1),
  2: valueOf(2),
  3: valueOf(3),
  4: valueOf(4),
  5: valueOf(5),
});

export const rulesForm = (settings: ProjectControlSettings): RulesForm => ({
  shares: sharesForm(settings.supplyEarningRule),
  spiRedBelow: String(settings.spiRedBelow),
  cpiRedBelow: String(settings.cpiRedBelow),
  closeOnVerifiedProgress: settings.closeOnVerifiedProgress,
  chances: eachScore((score) => String(settings.probabilityBands[score])),
  riskCriticalScore: String(settings.riskCriticalScore),
  overrides: settings.supplyEarningOverrides,
  towerMeasures: settings.towerMeasures,
});

/** The rules every project starts with. */
export const usualRules = (): RulesForm => rulesForm(DEFAULT_PROJECT_CONTROL_SETTINGS);

/** A number that has to be there: blank is as wrong as letters are. */
const needed = (value: string): number => parsePercent(value) ?? NaN;

/** The settings a form makes, on top of what is saved. What cannot be read is `NaN`, and refused. */
export const readRules = (form: RulesForm, saved: ProjectControlSettings): ProjectControlSettings => ({
  ...saved,
  supplyEarningRule: readShares(form.shares),
  spiRedBelow: needed(form.spiRedBelow),
  cpiRedBelow: needed(form.cpiRedBelow),
  closeOnVerifiedProgress: form.closeOnVerifiedProgress,
  probabilityBands: eachScore((score) => needed(form.chances[score])),
  riskCriticalScore: /^\d+$/.test(form.riskCriticalScore.trim()) ? Number(form.riskCriticalScore) : NaN,
  supplyEarningOverrides: [...form.overrides],
  towerMeasures: [...form.towerMeasures],
});

/** Where on the page something is put right, from top to bottom. */
const PLACES = [
  ...SUPPLY_EARNING_STAGES,
  "total",
  "spiRedBelow",
  "cpiRedBelow",
  "chances",
  "riskCriticalScore",
  "overrides",
] as const;
export type RulePlace = (typeof PLACES)[number];

export interface RuleProblem {
  place: RulePlace;
  message: string;
}

/** An index of 1 is the plan itself: a limit above it would call work that is ahead of the plan behind it. */
const LIMITS = ["spiRedBelow", "cpiRedBelow"] as const satisfies readonly RulePlace[];
const NOT_A_LIMIT = "Enter a number above 0 and up to 1, such as 0.95.";

/** What the page says of a setting that may not be stored. Nothing for one that is not on the page. */
function problemOf({ field, message }: ControlSettingsValidationError): RuleProblem | null {
  switch (field) {
    case "probabilityBands":
      return { place: "chances", message };
    case "riskCriticalScore":
      return { place: field, message: "Enter a whole number from 1 to 25." };
    default:
      return null;
  }
}

/** Everything that stands in the way of saving, in the order it is met going down the page. */
export function ruleProblems(form: RulesForm, saved: ProjectControlSettings): RuleProblem[] {
  const next = readRules(form, saved);
  const problems = [
    ...(Object.entries(sharesProblems(next.supplyEarningRule)) as Array<[RulePlace, string]>).map(
      ([place, message]) => ({ place, message }),
    ),
    ...overrideRows(next.supplyEarningOverrides, null).flatMap(({ problem }) =>
      problem ? [{ place: "overrides" as const, message: problem }] : [],
    ),
    ...LIMITS.filter((place) => !(next[place] > 0 && next[place] <= 1)).map((place) => ({ place, message: NOT_A_LIMIT })),
    ...validateProjectControlSettings(next).flatMap((error) => problemOf(error) ?? []),
  ];
  return problems.sort((a, b) => PLACES.indexOf(a.place) - PLACES.indexOf(b.place));
}

/** The scores whose chance has to be looked at: not a percentage, or less likely than the score below. */
export function wrongChances(chances: RulesForm["chances"]): RiskProbabilityBand[] {
  return RISK_SCORES.filter((score) => {
    const chance = needed(chances[score]);
    if (!(chance <= 100)) return true;
    return score > 1 && chance < needed(chances[(score - 1) as RiskProbabilityBand]);
  });
}

/* ── What has changed ───────────────────────────────────────────────────────────────────────── */

/** The parts of the page, by the name a person would give them. */
const RULE_PARTS: ReadonlyArray<[name: string, of: (settings: ProjectControlSettings) => unknown]> = [
  ["supply stages", (settings) => settings.supplyEarningRule],
  ["warnings", (settings) => [settings.spiRedBelow, settings.cpiRedBelow]],
  ["saved months", (settings) => settings.closeOnVerifiedProgress],
  ["risks", (settings) => [settings.probabilityBands, settings.riskCriticalScore]],
  ["rules for some items", (settings) => settings.supplyEarningOverrides],
  [
    "erection by tower",
    // The order links were made in means nothing.
    (settings) => [...settings.towerMeasures].sort((a, b) => a.groupKey.localeCompare(b.groupKey)),
  ],
];

/** Which parts of the page differ from what is saved; none when there is nothing to save. */
export function changedRules(form: RulesForm, saved: ProjectControlSettings): string[] {
  const next = readRules(form, saved);
  return RULE_PARTS.filter(([, of]) => JSON.stringify(of(next)) !== JSON.stringify(of(saved))).map(([name]) => name);
}
