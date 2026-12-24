/**
 * The New / Edit project form of Settings › Manage Projects: what it holds, what is wrong with it,
 * and the record a save writes.
 *
 * The wizard and the page run the same checks. The wizard shows them beside the fields as they are
 * typed; the page runs them again on a list it has just read, because somebody else may have taken
 * the name or the global project in the meantime.
 *
 * The client and the contract value belong to the company project (`projects`), not to the module's
 * own record: they are read from the one chosen and written back to it.
 *
 * Pure (no Firebase, no React), so the rules run under `node --test`.
 */

import { formatINR, toPaise } from "./bill-tracking/money.ts";
import { amountOf } from "./project-management-projects-register.ts";
import {
  PROJECT_LIFECYCLE_STATES,
  canActivateProject,
  canTransitionLifecycle,
  deriveLegacyStatus,
  nextLifecycleStates,
  resolveLifecycle,
  validatePmProject,
  type PmProject,
  type PmProjectTeam,
  type ProjectLifecycleState,
} from "./project-management-projects.ts";
import type { Project } from "./types.ts";

/** A stored project, as the settings page works with it. */
export type ProjectMapping = PmProject & { globalProjectName: string };

/** What the form reads from the company project, and writes back to it. */
export type CompanyProject = Pick<Project, "clientId" | "clientName" | "contractValue">;

/**
 * The client and the contract value, as chosen or typed. Missing until somebody touches them, so the
 * form always shows what the company project it stands on holds, and a save writes nothing else.
 */
export interface CompanyEdits {
  /** Blank takes the client away. */
  clientId?: string;
  /** Blank takes the value away. */
  contractValue?: string;
}

export type MappingForm = Omit<ProjectMapping, "id" | "globalProjectName" | "globalProjectSite"> & CompanyEdits;

/** A field's Field Control entry. */
export interface ProjectFieldSetting {
  label: string;
  visible: boolean;
  required: boolean;
}

export const emptyMappingForm: MappingForm = {
  projectName: "",
  globalProjectId: "",
  description: "",
  startDate: "",
  endDate: "",
  status: "Active",
  projectCode: "",
  scopes: [],
  projectManagerId: "",
  projectManagerName: "",
  siteInChargeId: "",
  siteInChargeName: "",
  team: {},
  // New projects start Active: a name and a global project are all going live needs, and the rest
  // can follow. Draft or Review on the last step holds a project back.
  lifecycle: "Active",
};

export function mappingToForm(mapping: ProjectMapping): MappingForm {
  return {
    projectName: mapping.projectName ?? "",
    globalProjectId: mapping.globalProjectId ?? "",
    description: mapping.description ?? "",
    startDate: mapping.startDate ?? "",
    endDate: mapping.endDate ?? "",
    status: mapping.status,
    projectCode: mapping.projectCode ?? "",
    projectType: mapping.projectType,
    scopes: mapping.scopes ?? [],
    projectManagerId: mapping.projectManagerId ?? "",
    projectManagerName: mapping.projectManagerName ?? "",
    siteInChargeId: mapping.siteInChargeId ?? "",
    siteInChargeName: mapping.siteInChargeName ?? "",
    team: mapping.team ?? {},
    // Legacy mappings predate the lifecycle field — infer it rather than showing a blank.
    lifecycle: resolveLifecycle(mapping),
  };
}

/** Same words whatever the capitals and the spacing. */
const sameKey = (value: unknown): string =>
  typeof value === "string" ? value.trim().replace(/\s+/g, " ").toLowerCase() : "";

/* ── The client and the contract value ─────────────────────────────────────────────────────── */

/** Stands for a client the company project names without linking it to a record in Settings › Clients. */
export const UNLINKED_CLIENT = "unlinked-client";

const textOf = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

const storedClient = (company: CompanyProject | undefined): string =>
  textOf(company?.clientId) || (textOf(company?.clientName) ? UNLINKED_CLIENT : "");

/** "12,50,00,000", with the paise only when there are any. */
export const amountText = (amount: number | null): string => (amount === null ? "" : formatINR(amount).replace("₹", ""));

/** Both as the form shows them: what was chosen or typed, else what the company project holds. */
export function companyDetails(form: CompanyEdits, company: CompanyProject | undefined): Required<CompanyEdits> {
  return {
    clientId: form.clientId ?? storedClient(company),
    contractValue: form.contractValue ?? amountText(amountOf(company?.contractValue)),
  };
}

/** The form moved to a company project: what was chosen or typed for another one stays behind. */
export const onCompanyProject = (form: MappingForm, globalProjectId: string): MappingForm =>
  globalProjectId === form.globalProjectId
    ? form
    : { ...form, globalProjectId, clientId: undefined, contractValue: undefined };

/** Past ten lakh crore a figure has zeros too many, whatever the contract. */
const TOO_MUCH = 1e13;

/** An amount as people type it: commas, spaces, a rupee sign and a closing "/-" are only how it is written. */
export function readAmount(typed: string): { amount: number | null; problem?: string } {
  const plain = typed
    .trim()
    .replace(/^(?:₹|rs\.?|inr)/i, "")
    .replace(/\/-?$/, "")
    .replace(/[\s,]/g, "");
  if (!plain) return { amount: null };
  const match = /^-?(?:\d+(?:\.(\d*))?|\.(\d+))$/.exec(plain);
  if (!match) return { amount: null, problem: "Enter an amount in rupees, like 12,50,00,000." };
  const amount = Number(plain);
  const decimals = (match[1] ?? match[2] ?? "").replace(/0+$/, "").length;
  if (amount <= 0) return { amount: null, problem: "The amount must be more than zero." };
  if (decimals > 2) return { amount: null, problem: "Give no more than 2 decimals." };
  if (amount >= TOO_MUCH) return { amount: null, problem: "This amount is too large. Check the number of zeros." };
  return { amount };
}

export interface CompanyChanges {
  /** Blank: take the client away. */
  clientId?: string;
  /** Null: take the value away. */
  contractValue?: number | null;
}

/** Only what this person changed. A figure that cannot be read changes nothing, least of all to none. */
export function companyChanges(form: CompanyEdits, company: CompanyProject | undefined): CompanyChanges {
  const changes: CompanyChanges = {};
  if (form.clientId !== undefined && form.clientId !== storedClient(company)) changes.clientId = form.clientId;
  if (form.contractValue !== undefined) {
    const { amount, problem } = readAmount(form.contractValue);
    const stored = amountOf(company?.contractValue);
    const isSame = amount === null || stored === null ? amount === stored : toPaise(amount) === toPaise(stored);
    if (!problem && !isSame) changes.contractValue = amount;
  }
  return changes;
}

/** The changes as the company project's own fields; null marks one to take away. */
export function companyRecord(
  { clientId, contractValue }: CompanyChanges,
  clientName: string,
): Partial<Record<keyof CompanyProject, string | number | null>> {
  return {
    ...(clientId === undefined ? {} : clientId ? { clientId, clientName } : { clientId: null, clientName: null }),
    ...(contractValue === undefined ? {} : { contractValue }),
  };
}

/* ── What is wrong with it ─────────────────────────────────────────────────────────────────── */

export type ProjectFormField =
  | "projectName"
  | "globalProjectId"
  | "clientId"
  | "contractValue"
  | "projectCode"
  | "startDate"
  | "endDate"
  | "description"
  | "lifecycle";

/** The fields in the order the form asks for them — the first problem is the first one met. */
const FIELD_ORDER: readonly ProjectFormField[] = [
  "projectName",
  "globalProjectId",
  "clientId",
  "contractValue",
  "projectCode",
  "startDate",
  "endDate",
  "description",
  "lifecycle",
];

export type ProjectFormProblems = Partial<Record<ProjectFormField, string>>;

/** The statuses this project may be given: where it stands, and where it may go from there. */
export function lifecycleChoices(editing: ProjectMapping | null): ProjectLifecycleState[] {
  // A new project has no status to move from, so it may start at any intake status.
  if (!editing) return ["Draft", "Review", "Active"];
  const from = resolveLifecycle(editing);
  // A status this version does not know has no way on that is written down.
  if (!PROJECT_LIFECYCLE_STATES.includes(from)) return [from];
  return [...new Set([from, ...nextLifecycleStates(from)])];
}

export function projectFormProblems({
  form,
  editing,
  mappings,
  knownGlobalIds,
  company,
  hasClients = false,
  setting,
}: {
  form: MappingForm;
  /** The project being changed; null for a new one. */
  editing: ProjectMapping | null;
  /** Every project of the module, this one included. */
  mappings: readonly ProjectMapping[];
  /** Null when the global projects could not be read. */
  knownGlobalIds: ReadonlySet<string> | null;
  /** The company project chosen; missing when there is none, or none that could be read. */
  company?: CompanyProject;
  /** Whether the clients could be read, so that one can be chosen. */
  hasClients?: boolean;
  setting: (key: string) => ProjectFieldSetting;
}): ProjectFormProblems {
  const problems: ProjectFormProblems = {};
  const isShown = (key: string) => setting(key).visible !== false;
  const others = mappings.filter((mapping) => mapping.id !== editing?.id);

  // The module's own rules: light for a Draft, the same today for anything going Active.
  const rules = form.lifecycle === "Active" ? canActivateProject(form) : validatePmProject(form);
  for (const rule of rules) {
    const field = rule.field as ProjectFormField;
    if (FIELD_ORDER.includes(field) && !problems[field]) problems[field] = rule.message;
  }

  const name = sameKey(form.projectName);
  if (name && others.some((mapping) => sameKey(mapping.projectName) === name)) {
    problems.projectName = `A project named "${form.projectName.trim()}" already exists.`;
  }

  if (form.globalProjectId) {
    const mappedAs = others.find((mapping) => mapping.globalProjectId === form.globalProjectId);
    if (mappedAs) {
      problems.globalProjectId = `Already mapped as "${mappedAs.projectName}". Each global project can only be mapped once.`;
    } else if (
      knownGlobalIds &&
      !knownGlobalIds.has(form.globalProjectId) &&
      // A project whose global project is gone must still be possible to close or rename.
      form.globalProjectId !== editing?.globalProjectId
    ) {
      problems.globalProjectId = "This global project no longer exists. Choose another one.";
    }
  }

  // Neither can be given without a company project to keep it on, so neither is asked for then.
  if (company) {
    const details = companyDetails(form, company);
    const contract = readAmount(details.contractValue);
    // A figure stored elsewhere does not hold up a save that leaves it alone.
    if (isShown("contractValue") && form.contractValue !== undefined && contract.problem) {
      problems.contractValue = contract.problem;
    }
    const isBlank = { clientId: !details.clientId, contractValue: contract.amount === null };
    for (const key of ["clientId", "contractValue"] as const) {
      const { visible, required, label } = setting(key);
      const canGive = key === "contractValue" || hasClients;
      if (visible && required && canGive && isBlank[key]) problems[key] ??= `${label} is required.`;
    }
  }

  // Both dates or neither — unless Field Control hides one of them, when it could never be met.
  if (isShown("startDate") && isShown("endDate") && Boolean(form.startDate) !== Boolean(form.endDate)) {
    problems[form.startDate ? "endDate" : "startDate"] = "Give both the start and the end date, or neither.";
  }

  // Field Control may make the optional fields required.
  for (const key of ["description", "startDate", "endDate"] as const) {
    const { visible, required, label } = setting(key);
    if (visible && required && !String(form[key] ?? "").trim() && !problems[key]) problems[key] = `${label} is required.`;
  }

  // A problem with a date nobody can see here is said beside the one that is shown, and one that
  // cannot be put right on this form at all does not hold up everything else.
  if (problems.endDate && !isShown("endDate")) {
    if (isShown("startDate")) problems.startDate ??= "The start date is after the project's end date.";
    delete problems.endDate;
  }

  if (editing) {
    const to = form.lifecycle ?? "Draft";
    const from = resolveLifecycle(editing);
    if (from !== to && (!PROJECT_LIFECYCLE_STATES.includes(from) || !canTransitionLifecycle(from, to))) {
      problems.lifecycle = `A project cannot move directly from ${from} to ${to}.`;
    }
  }

  return problems;
}

export function firstProjectProblem(problems: ProjectFormProblems): { field: ProjectFormField; message: string } | null {
  for (const field of FIELD_ORDER) {
    const message = problems[field];
    if (message) return { field, message };
  }
  return null;
}

/** Another project with this code. Allowed, but worth saying: the code is what people quote. */
export function projectWithSameCode(
  form: Pick<MappingForm, "projectCode">,
  editing: ProjectMapping | null,
  mappings: readonly ProjectMapping[],
): ProjectMapping | undefined {
  const code = sameKey(form.projectCode);
  return code ? mappings.find((mapping) => mapping.id !== editing?.id && sameKey(mapping.projectCode) === code) : undefined;
}

/* ── What a save writes ────────────────────────────────────────────────────────────────────── */

/** The people of a team in a fixed order, so choosing somebody and taking them off again is no change. */
const teamKey = (team: PmProjectTeam | undefined): string =>
  JSON.stringify(
    Object.entries(team ?? {})
      .map(([role, members]) => [role, [...(members ?? [])].sort()] as const)
      .filter(([, members]) => members.length > 0)
      .sort(([a], [b]) => a.localeCompare(b)),
  );

/** Whether anything typed would be lost. */
export function isProjectFormChanged(form: MappingForm, initial: MappingForm, company?: CompanyProject): boolean {
  if (Object.keys(companyChanges(form, company)).length > 0 || readAmount(form.contractValue ?? "").problem) return true;
  const flat = (value: MappingForm) =>
    JSON.stringify([
      value.projectName.trim(),
      value.globalProjectId,
      value.description?.trim() ?? "",
      value.startDate ?? "",
      value.endDate ?? "",
      value.projectCode?.trim() ?? "",
      value.projectType ?? "",
      [...(value.scopes ?? [])].sort(),
      value.projectManagerId ?? "",
      value.siteInChargeId ?? "",
      teamKey(value.team),
      value.lifecycle ?? "",
    ]);
  return flat(form) !== flat(initial);
}

/**
 * The name to store beside a person's id. The name already stored is kept while the same person is
 * still chosen: somebody whose login has been closed is not in the list of people any more, and
 * looking the name up there would wipe it from the project.
 */
function storedName(
  id: string | undefined,
  names: ReadonlyMap<string, string>,
  before: { id?: string; name?: string },
): string {
  if (!id) return "";
  return names.get(id) || (id === before.id ? (before.name ?? "") : "");
}

/** The project's record, less the timestamps. `projectType` is left out when there is none. */
export function projectRecord({
  form,
  editing,
  globalProject,
  names,
}: {
  form: MappingForm;
  editing: ProjectMapping | null;
  /** The global project chosen; missing when it is gone or was not read, and the copy kept is used. */
  globalProject: { projectName?: string; projectSite?: string } | undefined;
  /** Every login's name by id, closed ones included. */
  names: ReadonlyMap<string, string>;
}): Record<string, unknown> {
  const lifecycle = form.lifecycle ?? "Draft";
  return {
    projectName: form.projectName.trim(),
    globalProjectId: form.globalProjectId,
    globalProjectName: globalProject?.projectName ?? editing?.globalProjectName ?? "",
    globalProjectSite: globalProject ? (globalProject.projectSite ?? "") : (editing?.globalProjectSite ?? ""),
    description: form.description?.trim() ?? "",
    startDate: form.startDate ?? "",
    endDate: form.endDate ?? "",
    // The legacy Active/Inactive flag is derived, never edited directly, so existing screens
    // that filter on `status` stay correct without knowing lifecycle exists.
    status: deriveLegacyStatus(lifecycle),
    lifecycle,
    projectCode: form.projectCode?.trim() ?? "",
    ...(form.projectType ? { projectType: form.projectType } : {}),
    scopes: form.scopes ?? [],
    projectManagerId: form.projectManagerId ?? "",
    projectManagerName: storedName(form.projectManagerId, names, {
      id: editing?.projectManagerId,
      name: editing?.projectManagerName,
    }),
    siteInChargeId: form.siteInChargeId ?? "",
    siteInChargeName: storedName(form.siteInChargeId, names, {
      id: editing?.siteInChargeId,
      name: editing?.siteInChargeName,
    }),
    team: form.team ?? {},
  };
}

/**
 * Only what this save changes, so two people who edit different parts of one project do not undo each
 * other. A field the stored record lacks is written once, as every save has always done.
 */
export function changedProjectFields(record: Record<string, unknown>, stored: ProjectMapping): Record<string, unknown> {
  const before = stored as unknown as Record<string, unknown>;
  return Object.fromEntries(
    Object.entries(record).filter(([key, value]) => JSON.stringify(value) !== JSON.stringify(before[key])),
  );
}

/** Whole days from start to end, both counted. */
export function projectDays(start?: string, end?: string): number | null {
  if (!start || !end || end < start) return null;
  const from = Date.parse(`${start}T00:00:00Z`);
  const to = Date.parse(`${end}T00:00:00Z`);
  if (!Number.isFinite(from) || !Number.isFinite(to)) return null;
  return Math.round((to - from) / 86_400_000) + 1;
}
