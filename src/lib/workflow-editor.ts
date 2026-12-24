/**
 * The rules behind the approval-workflow editor (`components/workflow/workflow-configuration-editor`).
 *
 * A stage is stored as a `WorkflowStep`, and `getAssigneeForStep` (`workflow-utils.ts`) reads it when
 * a document reaches the stage. These functions change a stage without losing what the editor does
 * not show, say in words who a stage goes to, and find what would leave a document stuck in it.
 *
 * Pure (no Firebase, no React), so the rules stay unit-testable.
 */

import type { ActionConfig, AmountBasedCondition, AssignedTo, WorkflowStep } from "@/lib/types";

export type AssignmentWay = WorkflowStep["assignmentType"];
type StoredAction = string | ActionConfig;

/** A project the per-project list offers. `id` is the global project id the engine looks up. */
export interface StageProject {
  id: string;
  name: string;
}

/* ── Reading a workflow document ───────────────────────────────────────────────────────────── */

/**
 * The stages a `workflows/{id}` document holds. One never saved shows its defaults; one saved
 * without stages has none.
 */
export function readStages(stored: { steps?: unknown } | undefined, defaults: readonly WorkflowStep[]): WorkflowStep[] {
  const raw = stored ? (stored.steps ?? []) : defaults;
  return (Array.isArray(raw) ? (raw as WorkflowStep[]) : [])
    .filter((step) => step && step.name !== undefined)
    .map((step, index) => ({ ...step, id: String(step.id || index + 1) }));
}

/** The same text for the same value, whatever order its keys were written in. */
export function stableText(value: unknown): string {
  return JSON.stringify(value, (_key, entry: unknown) =>
    entry && typeof entry === "object" && !Array.isArray(entry)
      ? Object.fromEntries(Object.entries(entry).sort(([a], [b]) => (a < b ? -1 : 1)))
      : entry,
  );
}

export const sameStages = (a: readonly WorkflowStep[], b: readonly WorkflowStep[]): boolean =>
  stableText(a) === stableText(b);

/** Ready to store: Firestore refuses `undefined` anywhere in a document. */
export const toStoredStages = (steps: readonly WorkflowStep[]): WorkflowStep[] =>
  JSON.parse(JSON.stringify(steps)) as WorkflowStep[];

/**
 * An id none of these has. A document remembers the stage it is at by the stage's id, so the id of a
 * stage that was taken off is not given to a new one.
 */
export function freshId(taken: readonly string[], now: number): string {
  let id = now;
  while (taken.includes(String(id))) id += 1;
  return String(id);
}

/** A new stage at the end: a name to fill in, a day to act, and the two answers every stage has. */
export const newStage = (id: string): WorkflowStep => ({
  id,
  name: "",
  tat: 24,
  assignmentType: "User-based",
  assignedTo: [],
  actions: ["Approve", "Reject"],
  upload: "Optional",
  description: "",
});

/* ── What a stage may do ───────────────────────────────────────────────────────────────────── */

const actionName = (action: StoredAction): string => (typeof action === "string" ? action : action.name);
const storedActions = (step: WorkflowStep): StoredAction[] => (step.actions ?? []) as StoredAction[];
const withActions = (step: WorkflowStep, actions: StoredAction[]): WorkflowStep => ({ ...step, actions }) as WorkflowStep;

export const stageActionNames = (step: WorkflowStep): string[] => storedActions(step).map(actionName);

/** Whether somebody must write a comment to take this action. */
export const needsComment = (step: WorkflowStep, name: string): boolean =>
  storedActions(step).some((action) => typeof action !== "string" && action.name === name && action.requiresComment === true);

/**
 * Ticks an action on or off. What was set on the other actions stays, and they keep the order the
 * workflow lists them in, so the buttons of every stage stand the same way round.
 */
export function withAction(step: WorkflowStep, name: string, isOn: boolean, order: readonly string[]): WorkflowStep {
  const actions = storedActions(step);
  if (!isOn) return withActions(step, actions.filter((action) => actionName(action) !== name));
  if (actions.some((action) => actionName(action) === name)) return step;
  const rank = (action: StoredAction) => {
    const at = order.indexOf(actionName(action));
    return at < 0 ? order.length : at;
  };
  const next = [...actions, name].map((action, index) => ({ action, index }));
  next.sort((a, b) => rank(a.action) - rank(b.action) || a.index - b.index);
  return withActions(step, next.map(({ action }) => action));
}

/** Makes a comment compulsory for one action, or optional again. */
export function withCommentRule(step: WorkflowStep, name: string, isRequired: boolean): WorkflowStep {
  return withActions(
    step,
    storedActions(step).map((action) => {
      if (actionName(action) !== name) return action;
      const config: ActionConfig = typeof action === "string" ? { name: action } : { ...action };
      if (isRequired) return { ...config, requiresComment: true };
      delete config.requiresComment;
      // Back to the plain name most stages are stored with, when nothing else was set on it.
      return Object.keys(config).length === 1 ? name : config;
    }),
  );
}

/* ── Who a stage goes to: people ───────────────────────────────────────────────────────────── */

export const stagePeople = (step: WorkflowStep): string[] =>
  step.assignmentType === "User-based" && Array.isArray(step.assignedTo) ? (step.assignedTo as string[]) : [];

/** Sets the first or the second approver of a stage that names its people. */
export function withPerson(step: WorkflowStep, slot: 0 | 1, id: string): WorkflowStep {
  const [first = "", second = ""] = stagePeople(step);
  const next = slot === 0 ? [id, second] : [first, id];
  // Nobody at all is an empty list, as in a stage nobody was ever put on.
  return { ...step, assignedTo: next[1] ? next : next[0] ? [next[0]] : [] } as WorkflowStep;
}

/* ── By project ────────────────────────────────────────────────────────────────────────────── */

export const stageProjects = (step: WorkflowStep): Record<string, AssignedTo> =>
  step.assignmentType === "Project-based" && step.assignedTo && !Array.isArray(step.assignedTo)
    ? (step.assignedTo as Record<string, AssignedTo>)
    : {};

/** Sets one project's first or second approver. A project left with nobody is taken off the list. */
export function withProjectPerson(
  step: WorkflowStep,
  projectId: string,
  slot: "primary" | "alternative",
  id: string,
): WorkflowStep {
  const people = { ...stageProjects(step) };
  const entry: AssignedTo = { ...(people[projectId] ?? { primary: "" }), [slot]: id };
  if (!entry.alternative) delete entry.alternative;
  if (!entry.primary && !entry.alternative) delete people[projectId];
  else people[projectId] = entry;
  return { ...step, assignedTo: people } as WorkflowStep;
}

const hasSomebody = (entry: AssignedTo | undefined): boolean => Boolean(entry?.primary || entry?.alternative);

export const projectsWithNobody = (step: WorkflowStep, projects: readonly StageProject[]): StageProject[] => {
  const people = stageProjects(step);
  return projects.filter((project) => !hasSomebody(people[project.id]));
};

/** Gives every project that has nobody the same first approver. */
export const fillProjects = (step: WorkflowStep, projects: readonly StageProject[], id: string): WorkflowStep =>
  projectsWithNobody(step, projects).reduce<WorkflowStep>(
    (next, project) => withProjectPerson(next, project.id, "primary", id),
    step,
  );

/* ── By value ──────────────────────────────────────────────────────────────────────────────── */

export interface ValueBand {
  id: string;
  /** The highest value it takes, itself included; `null` for the last band, which has no limit. */
  upTo: number | null;
  first: string;
  second: string;
}

export function valueBands(step: WorkflowStep): ValueBand[] {
  if (step.assignmentType !== "Amount-based" || !Array.isArray(step.assignedTo)) return [];
  return (step.assignedTo as AmountBasedCondition[]).map((condition, index) => ({
    id: String(condition.id || index + 1),
    upTo:
      condition.type === "Above" ? null : condition.type === "Between" ? (condition.amount2 ?? null) : condition.amount1,
    first: condition.userId ?? "",
    second: condition.alternativeUserId ?? "",
  }));
}

/**
 * The engine takes the first condition a value fits, and "Between" includes both of its ends. So a
 * value of exactly a limit belongs to the band beneath it, and none falls between two bands.
 */
export function withValueBands(step: WorkflowStep, bands: readonly ValueBand[]): WorkflowStep {
  const conditions = bands.map((band, index): AmountBasedCondition => {
    const from = index === 0 ? 0 : (bands[index - 1]?.upTo ?? 0);
    const people = { userId: band.first, ...(band.second ? { alternativeUserId: band.second } : {}) };
    return band.upTo === null
      ? // On its own it takes every value, nought too.
        { id: band.id, type: "Above", amount1: index === 0 ? -1 : from, ...people }
      : { id: band.id, type: "Between", amount1: from, amount2: band.upTo, ...people };
  });
  return { ...step, assignedTo: conditions } as WorkflowStep;
}

/** Another limit, above the ones there are. The band without a limit stays last. */
export function addValueBand(bands: readonly ValueBand[], id: string): ValueBand[] {
  const added: ValueBand = { id, upTo: 0, first: "", second: "" };
  return [...bands.slice(0, -1), added, ...bands.slice(-1)];
}

/** Takes a band away; the last one left always has no limit, so every value has somebody. */
export function removeValueBand(bands: readonly ValueBand[], id: string): ValueBand[] {
  const left = bands.filter((band) => band.id !== id);
  return left.map((band, index) => (index === left.length - 1 ? { ...band, upTo: null } : band));
}

/** True where a band's limit is not above the one before it, or not filled in. */
export const isLimitWrong = (bands: readonly ValueBand[], index: number): boolean => {
  const upTo = bands[index]?.upTo ?? null;
  if (upTo === null) return false;
  const before = index === 0 ? 0 : (bands[index - 1]?.upTo ?? 0);
  return !Number.isFinite(upTo) || upTo <= before;
};

/* ── Changing the way ──────────────────────────────────────────────────────────────────────── */

/**
 * Another way of choosing the approvers. Each is stored in a shape of its own, so nothing carries
 * over but the people named for every project, who become the approvers of every value.
 */
export function withAssignmentWay(step: WorkflowStep, way: AssignmentWay): WorkflowStep {
  if (step.assignmentType === way) return step;
  const [first = "", second = ""] = stagePeople(step);
  const changed = { ...step, assignmentType: way, assignedTo: way === "User-based" ? [] : {} } as WorkflowStep;
  return way === "Amount-based" ? withValueBands(changed, [{ id: "1", upTo: null, first, second }]) : changed;
}

/* ── What would leave a document stuck ─────────────────────────────────────────────────────── */

/** How a way that is not on offer is named in the warning about it. */
const WAY_WORDS: Readonly<Record<AssignmentWay, string>> = {
  "User-based": "by name",
  "Project-based": "by project",
  "Department-based": "by department",
  "Role-based": "by role",
  "Amount-based": "by value",
};

export interface GapContext {
  /** The ways that work for this kind of record. A stage stored with another one asks nobody. */
  ways: readonly AssignmentWay[];
  projects: readonly StageProject[];
  /** False for somebody who has left or whose login was closed: they can approve nothing. */
  isActive: (userId: string) => boolean;
}

const isAsked = (ids: readonly (string | undefined)[], isActive: GapContext["isActive"]): boolean =>
  ids.some((id) => Boolean(id) && isActive(id as string));

/** Who is missing on a stage, in words; `null` when everything that reaches it has somebody to act. */
export function approverGap(step: WorkflowStep, { ways, projects, isActive }: GapContext): string | null {
  if (!ways.includes(step.assignmentType)) {
    return `Its approvers are chosen ${WAY_WORDS[step.assignmentType] ?? "in a way"}, which does not work for these records, so nobody is ever asked. Choose another way.`;
  }
  if (step.assignmentType === "User-based") {
    const people = stagePeople(step).filter(Boolean);
    if (!people.length) return "Nobody is set to act at this stage.";
    return isAsked(people, isActive) ? null : "Nobody set here can sign in any more.";
  }
  if (step.assignmentType === "Project-based") {
    const people = stageProjects(step);
    const missing = projects.filter((project) => !isAsked([people[project.id]?.primary, people[project.id]?.alternative], isActive));
    if (!projects.length || !missing.length) return null;
    if (missing.length === projects.length) return "Nobody is set to act at this stage, for any project.";
    return missing.length === 1
      ? `Nobody is set to act here for ${missing[0]?.name}.`
      : `Nobody is set to act here for ${missing.length} of ${projects.length} projects.`;
  }
  const bands = valueBands(step);
  const missing = bands.filter((band) => !isAsked([band.first, band.second], isActive));
  if (missing.length === bands.length) return "Nobody is set to act at this stage.";
  if (!missing.length) return null;
  return missing.length === 1 ? "Nobody is set to act for one of the values." : `Nobody is set to act for ${missing.length} of the values.`;
}

export type StageField = "name" | "tat" | "actions" | "limits";
export interface StageProblem {
  field: StageField;
  text: string;
}

/** What has to be put right on a stage before the workflow can be saved. */
export function stageProblems(step: WorkflowStep, steps: readonly WorkflowStep[], advancing: readonly string[]): StageProblem[] {
  const problems: StageProblem[] = [];
  const name = String(step.name ?? "").trim();
  if (!name) problems.push({ field: "name", text: "Give the stage a name." });
  else if (steps.some((other) => other !== step && String(other.name ?? "").trim().toLowerCase() === name.toLowerCase())) {
    problems.push({ field: "name", text: "Another stage has this name." });
  }
  if (!Number.isFinite(step.tat) || step.tat < 1) problems.push({ field: "tat", text: "Enter 1 hour or more." });
  const names = stageActionNames(step);
  if (!names.some((action) => advancing.includes(action))) {
    problems.push({
      field: "actions",
      text: `Tick ${advancing.join(" or ")}: without it nothing could move past this stage.`,
    });
  }
  const bands = valueBands(step);
  if (bands.some((_, index) => isLimitWrong(bands, index))) {
    problems.push({ field: "limits", text: "Each limit has to be a value higher than the one before it." });
  }
  return problems;
}

/* ── What changed ──────────────────────────────────────────────────────────────────────────── */

const counted = (count: number, words: string): string => `${count} ${count === 1 ? "stage" : "stages"} ${words}`;

/** The unsaved changes in a few words: "1 stage added, 2 stages changed". */
export function changeWords(saved: readonly WorkflowStep[], current: readonly WorkflowStep[]): string {
  const before = new Map(saved.map((step) => [step.id, step]));
  const added = current.filter((step) => !before.has(step.id)).length;
  const kept = current.filter((step) => before.has(step.id));
  const removed = saved.length - kept.length;
  const changed = kept.filter((step) => stableText(step) !== stableText(before.get(step.id))).length;
  const keptIds = new Set(kept.map((step) => step.id));
  const order = saved.filter((step) => keptIds.has(step.id)).map((step) => step.id);
  const isMoved = kept.some((step, index) => step.id !== order[index]);
  return [
    added ? counted(added, "added") : "",
    removed ? counted(removed, "removed") : "",
    changed ? counted(changed, "changed") : "",
    isMoved ? "order changed" : "",
  ]
    .filter(Boolean)
    .join(", ");
}

/**
 * Whether something already in approval would find itself at another stage: it keeps its place in the
 * order, not the stage it was at. A stage added at the end moves nothing.
 */
export const movesWhatIsWaiting = (saved: readonly WorkflowStep[], current: readonly WorkflowStep[]): boolean =>
  saved.some((step, index) => current[index]?.id !== step.id);
