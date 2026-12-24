/**
 * Settings › Access: who can do what in Project Management as a list to search, filter, sort and
 * export, and what a change to one person's rights adds and takes away.
 *
 * Nothing here decides a right. The rules are `project-management-access.ts`, and the server applies
 * them again to whatever it is sent.
 *
 * Pure (no Firebase, no React), so the rules run under `node --test`.
 */

import { normalizeUserAccessGrant, type PermissionMap } from "./access-control.ts";
import { compareRows, type SortField, type SortSetting } from "./list-sort.ts";
import { personSearchText } from "./people-directory.ts";
import {
  applyPmAccessEntries,
  countPairs,
  diffPmAccess,
  isAppWideOnly,
  readPmAccessEntries,
  type PmAccessEntry,
  type PmAccessGroup,
} from "./project-management-access.ts";
import type { PmAccessPerson } from "./project-management-access-server.ts";
import { ANY } from "./project-management-projects-register.ts";

/** A person of the access list, with the employee code HR knows them by. */
export type AccessPerson = PmAccessPerson & { employeeNo?: string };

/** Project names by `projects` document id. */
export type ProjectNames = ReadonlyMap<string, string>;

export const ALL_PROJECTS = "All projects";

/** Rights can outlive a project's place in the module; its id would tell nobody anything. */
export const accessProjectName = (names: ProjectNames, id: string): string =>
  names.get(id) ?? "Project not in this module";

const PM_PREFIX = "Project Management.";

/** Every screen by its resource key: what it is called and where it stands in the catalogue. */
function screensOf(catalogue: readonly PmAccessGroup[]) {
  const screens = new Map<string, { label: string; area: string; order: number; actions: readonly string[] }>();
  for (const group of catalogue) {
    for (const { resource, label, actions } of group.resources) {
      screens.set(resource, { label, area: group.title, order: screens.size, actions });
    }
  }
  return {
    has: (resource: string, action: string) => screens.get(resource)?.actions.includes(action) ?? false,
    /** The rights in the order the page shows them, "View" first; ones it does not know come last. */
    inOrder: (resource: string, actions: readonly string[]) => {
      const known = screens.get(resource)?.actions ?? [];
      return [...known.filter((action) => actions.includes(action)), ...actions.filter((action) => !known.includes(action))];
    },
    label: (resource: string) => screens.get(resource)?.label ?? resource.replace(PM_PREFIX, ""),
    area: (resource: string) => screens.get(resource)?.area ?? "No longer used",
    byOrder: (a: string, b: string) =>
      (screens.get(a)?.order ?? screens.size) - (screens.get(b)?.order ?? screens.size) || a.localeCompare(b),
  };
}

/* ── The list ──────────────────────────────────────────────────────────────────────────────── */

export interface AccessRow {
  id: string;
  code: string;
  name: string;
  designation: string;
  department: string;
  email: string;
  status: string;
  /** How many rights Settings › Access gives this person. */
  given: number;
  /** Where those apply; blank when there are none. */
  where: string;
  /** How many rights come from a role, a department or temporary access. */
  inherited: number;
  person: AccessPerson;
}

/** Up to `most` names in full, then how many more there are. A name may hold commas of its own. */
export function namesLine(names: readonly string[], most: number): string {
  if (names.length <= most) return names.join(" · ");
  const kept = Math.max(1, most - 1);
  return `${names.slice(0, kept).join(" · ")} and ${names.length - kept} more`;
}

const sortedNames = (ids: Iterable<string>, names: ProjectNames) =>
  [...new Set(ids)].map((id) => accessProjectName(names, id)).sort((a, b) => a.localeCompare(b));

export function buildAccessRows(people: readonly AccessPerson[], names: ProjectNames): AccessRow[] {
  return people.map((person) => ({
    id: person.userId,
    code: person.employeeNo ?? "",
    name: person.name,
    designation: person.designation,
    department: person.department,
    email: person.email,
    status: person.status,
    given: person.entries.reduce((total, entry) => total + countPairs(entry.permissions), 0),
    where: person.entries.some((entry) => entry.scope === "all")
      ? ALL_PROJECTS
      : namesLine(sortedNames(person.entries.flatMap((entry) => entry.projectIds), names), 3),
    inherited: person.inherited.length,
    person,
  }));
}

export type AccessView = "with" | "without" | "everyone";

export interface AccessFilters {
  search: string;
  /** A project's id, or `ANY`. */
  projectId: string;
  access: AccessView;
  status: string;
}

export const NO_ACCESS_FILTERS: AccessFilters = { search: "", projectId: ANY, access: "with", status: ANY };

export const activeAccessFilters = (filters: AccessFilters): number =>
  (["projectId", "access", "status"] as const).filter((key) => filters[key] !== NO_ACCESS_FILTERS[key]).length;

/** Whether the person can do anything at all in the module — on this project, when one is named. */
export function hasPmAccess(person: PmAccessPerson, projectId: string | null): boolean {
  if (!projectId) return person.entries.length > 0 || person.inherited.length > 0;
  return (
    person.entries.some((entry) => entry.scope === "all" || entry.projectIds.includes(projectId)) ||
    person.inherited.some((right) => !right.projectId || right.projectId === projectId)
  );
}

const wordsOf = (search: string) => search.toLowerCase().split(/\s+/).filter(Boolean);

/** Every word typed must be in the person's code, name, designation, department or email. */
export function isPersonFound(person: AccessPerson, search: string): boolean {
  const haystack = personSearchText(person);
  return wordsOf(search).every((word) => haystack.includes(word));
}

export function filterAccessRows(rows: readonly AccessRow[], filters: AccessFilters): AccessRow[] {
  const projectId = filters.projectId === ANY ? null : filters.projectId;
  return rows.filter(
    (row) =>
      (filters.access === "everyone" || hasPmAccess(row.person, projectId) === (filters.access === "with")) &&
      (filters.status === ANY || row.status === filters.status) &&
      isPersonFound(row.person, filters.search),
  );
}

export const ACCESS_SORT_FIELDS: SortField[] = [
  { key: "name", label: "Name", type: "text" },
  { key: "code", label: "Employee code", type: "text" },
  { key: "designation", label: "Designation", type: "text" },
  { key: "department", label: "Department", type: "text" },
  { key: "given", label: "Rights given here", type: "number" },
  { key: "inherited", label: "Rights from roles", type: "number" },
];
export const DEFAULT_ACCESS_SORT: SortSetting = { field: "name", direction: "asc" };

export function sortAccessRows(rows: readonly AccessRow[], sort: SortSetting): AccessRow[] {
  const field = ACCESS_SORT_FIELDS.find((each) => each.key === sort.field) ?? ACCESS_SORT_FIELDS[0];
  return [...rows].sort(
    (a, b) =>
      compareRows({ ...a }, { ...b }, field, sort.direction) ||
      a.name.localeCompare(b.name, undefined, { sensitivity: "base", numeric: true }),
  );
}

/* ── Rights, line by line ──────────────────────────────────────────────────────────────────── */

export interface AccessNaming {
  catalogue: readonly PmAccessGroup[];
  names: ProjectNames;
}

/** The rights somebody has on one screen, in one place, from one source. */
export interface AccessLine {
  id: string;
  /** Null for all projects. */
  projectId: string | null;
  place: string;
  resource: string;
  screen: string;
  area: string;
  rights: string;
  from: string;
}

function asLines(
  parts: ReadonlyArray<{ projectId: string | null; resource: string; actions: readonly string[]; from: string }>,
  { catalogue, names }: AccessNaming,
): AccessLine[] {
  const screens = screensOf(catalogue);
  return parts
    .map(({ projectId, resource, actions, from }) => ({
      id: JSON.stringify([projectId, resource, from]),
      projectId,
      place: projectId === null ? ALL_PROJECTS : accessProjectName(names, projectId),
      resource,
      screen: screens.label(resource),
      area: screens.area(resource),
      rights: screens.inOrder(resource, actions).join(", "),
      from,
    }))
    .sort(
      (a, b) =>
        Number(a.projectId !== null) - Number(b.projectId !== null) ||
        a.place.localeCompare(b.place) ||
        screens.byOrder(a.resource, b.resource),
    );
}

/** What Settings › Access gives the person. */
export const givenLines = (person: PmAccessPerson, naming: AccessNaming): AccessLine[] =>
  asLines(
    person.entries.flatMap(({ scope, projectIds, permissions }) =>
      (scope === "all" ? [null] : projectIds).flatMap((projectId) =>
        Object.entries(permissions).map(([resource, actions]) => ({
          projectId,
          resource,
          actions,
          from: "Settings › Access",
        })),
      ),
    ),
    naming,
  );

/** What the person has from a role, a department, a project rule or temporary access. */
export function inheritedLines(person: PmAccessPerson, naming: AccessNaming): AccessLine[] {
  const parts = new Map<string, { projectId: string | null; resource: string; actions: string[]; from: string }>();
  for (const { resource, action, projectId = null, sources } of person.inherited) {
    const from = sources.join(", ");
    const key = JSON.stringify([projectId, resource, from]);
    const part = parts.get(key) ?? { projectId, resource, actions: [], from };
    part.actions.push(action);
    parts.set(key, part);
  }
  return asLines([...parts.values()], naming);
}

/**
 * Who can do what, one line per person, place and screen — what an access review is done from. With
 * a project chosen, only the rights that reach that project.
 */
export function accessExport(rows: readonly AccessRow[], { projectId, ...naming }: AccessNaming & { projectId: string }) {
  return {
    columns: [
      { header: "Employee code", key: "code", width: 14 },
      { header: "Name", key: "name", width: 28 },
      { header: "Designation", key: "designation", width: 26 },
      { header: "Department", key: "department", width: 22 },
      { header: "Email", key: "email", width: 30 },
      { header: "Status", key: "status", width: 11 },
      { header: "Project", key: "place", width: 30 },
      { header: "Area", key: "area", width: 26 },
      { header: "Screen", key: "screen", width: 30 },
      { header: "Rights", key: "rights", width: 50 },
      { header: "Given by", key: "from", width: 34 },
    ],
    rows: rows.flatMap((row): Array<Record<string, unknown>> => {
      const { code, name, designation, department, email, status, person } = row;
      const who = { code, name, designation, department, email, status };
      const lines = [...givenLines(person, naming), ...inheritedLines(person, naming)].filter(
        (line) => projectId === ANY || line.projectId === null || line.projectId === projectId,
      );
      if (lines.length === 0) return [{ ...who, rights: "None" }];
      return lines.map(({ place, area, screen, rights, from }) => ({ ...who, place, area, screen, rights, from }));
    }),
  };
}

/* ── One person's entries ──────────────────────────────────────────────────────────────────── */

/** Rights an entry still holds that the module does not have any more. They do nothing. */
export function unusedRights(entry: PmAccessEntry, catalogue: readonly PmAccessGroup[]) {
  const screens = screensOf(catalogue);
  return Object.entries(entry.permissions).flatMap(([resource, actions]) =>
    actions
      .filter((action) => !screens.has(resource, action))
      .map((action) => ({ resource, action, screen: screens.label(resource) })),
  );
}

export function withoutRights(
  permissions: PermissionMap,
  gone: ReadonlyArray<{ resource: string; action: string }>,
): PermissionMap {
  return Object.fromEntries(
    Object.entries(permissions)
      .map(([resource, actions]): [string, string[]] => [
        resource,
        actions.filter((action) => !gone.some((right) => right.resource === resource && right.action === action)),
      ])
      .filter(([, actions]) => actions.length > 0),
  );
}

export interface AccessProblem {
  entryId: string;
  /** The part of the entry it is about. */
  part: "projects" | "rights" | "unused";
  message: string;
}

/** What has to be put right before the entries can be saved, in the order they stand on the page. */
export function accessProblems(
  entries: readonly PmAccessEntry[],
  catalogue: readonly PmAccessGroup[],
): AccessProblem[] {
  return entries.flatMap((entry): AccessProblem[] => {
    const problems: AccessProblem[] = [];
    const add = (part: AccessProblem["part"], message: string) => problems.push({ entryId: entry.id, part, message });
    if (entry.scope === "projects" && entry.projectIds.length === 0) add("projects", "Choose at least one project.");
    if (countPairs(entry.permissions) === 0) add("rights", "Tick at least one right.");
    else if (
      entry.scope === "projects" &&
      Object.entries(entry.permissions).some(([resource, actions]) =>
        actions.some((action) => isAppWideOnly(resource, action)),
      )
    ) {
      add("rights", "Some ticked rights work on all projects only. Take them off here.");
    }
    if (unusedRights(entry, catalogue).length) add("unused", "Remove the rights that are no longer used.");
    return problems;
  });
}

export interface AccessChange {
  /** "All projects", "Barmer Line · Jodhpur Line". */
  where: string;
  screens: Array<{ resource: string; label: string; added: string[]; removed: string[] }>;
}

/** What saving adds and takes away, by place and screen; projects that change alike stand together. */
export function accessChanges(
  before: readonly PmAccessEntry[],
  after: readonly PmAccessEntry[],
  { catalogue, names }: AccessNaming,
): AccessChange[] {
  const screens = screensOf(catalogue);
  const { added, removed } = diffPmAccess(before, after);
  const places = new Map<string, Map<string, { added: string[]; removed: string[] }>>();
  const note = (pairs: readonly string[], side: "added" | "removed") => {
    for (const pair of pairs) {
      const at = pair.lastIndexOf("@");
      const [resource, action] = pair.slice(0, at).split("::");
      const place = places.get(pair.slice(at + 1)) ?? new Map<string, { added: string[]; removed: string[] }>();
      const change = place.get(resource) ?? { added: [], removed: [] };
      change[side].push(action);
      place.set(resource, change);
      places.set(pair.slice(at + 1), place);
    }
  };
  note(added, "added");
  note(removed, "removed");

  const alike = new Map<string, { ids: string[]; screens: AccessChange["screens"] }>();
  for (const [id, changes] of places) {
    const list = [...changes]
      .sort(([a], [b]) => screens.byOrder(a, b))
      .map(([resource, change]) => ({
        resource,
        label: screens.label(resource),
        added: screens.inOrder(resource, change.added),
        removed: screens.inOrder(resource, change.removed),
      }));
    // All projects is a place of its own, however alike the changes are.
    const key = `${id === "*"}${JSON.stringify(list)}`;
    const group = alike.get(key) ?? { ids: [], screens: list };
    group.ids.push(id);
    alike.set(key, group);
  }
  return [...alike.values()]
    .map(({ ids, screens: list }) => ({
      where: ids[0] === "*" ? ALL_PROJECTS : namesLine(sortedNames(ids, names), 6),
      isAll: ids[0] === "*",
      screens: list,
    }))
    .sort((a, b) => Number(b.isAll) - Number(a.isAll) || a.where.localeCompare(b.where))
    .map(({ where, screens: list }) => ({ where, screens: list }));
}

/** The entries as they are read back once they are saved: the server's own two steps. */
export function asSavedEntries(entries: readonly PmAccessEntry[]): PmAccessEntry[] {
  const grant = applyPmAccessEntries(normalizeUserAccessGrant("", null), entries, {
    actor: { userId: "", userName: "" },
    now: "",
  });
  return readPmAccessEntries(grant);
}
