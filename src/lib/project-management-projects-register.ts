/**
 * The project list as rows: what the Projects register and Settings › Manage Projects show, filter,
 * sort and export. A row joins Project Management's own record with the global project it is mapped
 * to, which is where the client, the contract value and the location are kept.
 *
 * The two are read separately and either read can fail, so a row knows whether its global project
 * was found, does not exist any more, or simply was not loaded — a value nobody read must not look
 * like a value nobody entered.
 *
 * Pure (no Firebase, no React), so the rules run under `node --test`.
 */

import { compareRows, type SortField, type SortSetting } from "./list-sort.ts";
import {
  PROJECT_LIFECYCLE_STATES,
  resolveLifecycle,
  type PmProject,
  type ProjectLifecycleState,
} from "./project-management-projects.ts";

/** What a row reads from the global project. */
export interface ProjectRegisterGlobal {
  projectName?: string;
  projectSite?: string;
  siteCode?: string;
  clientName?: string;
  contractValue?: number;
  location?: string;
}

export interface ProjectRow {
  id: string;
  name: string;
  code: string;
  type: string;
  lifecycle: ProjectLifecycleState;
  /** The module's own project lists offer Active projects only, so only those can be opened. */
  opens: boolean;
  scopes: string[];
  manager: string;
  siteInCharge: string;
  description: string;
  /** `yyyy-mm-dd`, or blank. */
  startDate: string;
  endDate: string;
  globalProjectId: string;
  /** `missing`: mapped to a global project that is no longer there. `unread`: they were not loaded. */
  global: "found" | "missing" | "unread";
  globalName: string;
  site: string;
  siteCode: string;
  client: string;
  location: string;
  contractValue: number | null;
}

const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

/** A stored amount, or null when there is none that can be read. */
export const amountOf = (value: unknown): number | null => {
  const number = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  return typeof number === "number" && Number.isFinite(number) ? number : null;
};

/** `globals` is null when the global projects could not be read. */
export function buildProjectRows(
  projects: readonly PmProject[],
  globals: ReadonlyMap<string, ProjectRegisterGlobal> | null,
): ProjectRow[] {
  return projects.map((project) => {
    const global = globals?.get(project.globalProjectId);
    return {
      id: project.id,
      name: text(project.projectName) || "Unnamed project",
      code: text(project.projectCode),
      type: text(project.projectType),
      lifecycle: resolveLifecycle(project),
      opens: project.status === "Active",
      scopes: Array.isArray(project.scopes) ? project.scopes.filter(Boolean) : [],
      manager: text(project.projectManagerName),
      siteInCharge: text(project.siteInChargeName),
      description: text(project.description),
      startDate: text(project.startDate),
      endDate: text(project.endDate),
      globalProjectId: text(project.globalProjectId),
      global: globals === null ? "unread" : global ? "found" : "missing",
      // The record keeps a copy of the name and the site, for when the global project cannot be read.
      globalName: text(global?.projectName) || text(project.globalProjectName),
      site: text(global?.projectSite) || text(project.globalProjectSite),
      siteCode: text(global?.siteCode),
      client: text(global?.clientName),
      location: text(global?.location) || text(global?.projectSite) || text(project.globalProjectSite),
      contractValue: amountOf(global?.contractValue),
    };
  });
}

/* ── Filters ───────────────────────────────────────────────────────────────────────────────── */

export const ANY = "all";
/** Rows with nothing in that column — "which projects have no manager yet?". */
export const BLANK = "none";

export interface ProjectFilters {
  search: string;
  lifecycle: string;
  type: string;
  scope: string;
  client: string;
  manager: string;
}

export const NO_PROJECT_FILTERS: ProjectFilters = {
  search: "",
  lifecycle: ANY,
  type: ANY,
  scope: ANY,
  client: ANY,
  manager: ANY,
};

/** How many filters are set, not counting the search box. */
export const activeProjectFilters = (filters: ProjectFilters): number =>
  [filters.lifecycle, filters.type, filters.scope, filters.client, filters.manager].filter((value) => value !== ANY).length;

const matches = (value: string, wanted: string): boolean =>
  wanted === ANY || (wanted === BLANK ? value === "" : value === wanted);

/** Every word typed must be found somewhere in the row, in any order. */
const matchesSearch = (row: ProjectRow, words: readonly string[]): boolean => {
  if (words.length === 0) return true;
  const haystack = [
    row.name,
    row.code,
    row.type,
    row.manager,
    row.siteInCharge,
    row.client,
    row.location,
    row.site,
    row.siteCode,
    row.globalName,
    row.description,
  ]
    .join(" ")
    .toLowerCase();
  return words.every((word) => haystack.includes(word));
};

export function filterProjectRows(rows: readonly ProjectRow[], filters: ProjectFilters): ProjectRow[] {
  const words = filters.search.toLowerCase().split(/\s+/).filter(Boolean);
  return rows.filter(
    (row) =>
      matches(row.lifecycle, filters.lifecycle) &&
      matches(row.type, filters.type) &&
      matches(row.client, filters.client) &&
      matches(row.manager, filters.manager) &&
      (filters.scope === ANY || (filters.scope === BLANK ? row.scopes.length === 0 : row.scopes.includes(filters.scope))) &&
      matchesSearch(row, words),
  );
}

/** Projects per status, among the rows every *other* filter lets through — what a click would show. */
export function countByLifecycle(rows: readonly ProjectRow[], filters: ProjectFilters): Map<ProjectLifecycleState, number> {
  const counts = new Map<ProjectLifecycleState, number>(PROJECT_LIFECYCLE_STATES.map((state) => [state, 0]));
  for (const row of filterProjectRows(rows, { ...filters, lifecycle: ANY })) {
    counts.set(row.lifecycle, (counts.get(row.lifecycle) ?? 0) + 1);
  }
  return counts;
}

export interface FilterChoices {
  values: string[];
  /** Whether some rows have nothing here, so "none" is worth offering. */
  hasBlank: boolean;
}

export interface ProjectFilterChoices {
  type: FilterChoices;
  scope: FilterChoices;
  client: FilterChoices;
  manager: FilterChoices;
}

const choices = (lists: readonly (readonly string[])[]): FilterChoices => ({
  values: [...new Set(lists.flat())].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base", numeric: true })),
  hasBlank: lists.some((list) => list.length === 0),
});

const one = (value: string): string[] => (value ? [value] : []);

/** What each filter can offer: only values some project really has. */
export const projectFilterChoices = (rows: readonly ProjectRow[]): ProjectFilterChoices => ({
  type: choices(rows.map((row) => one(row.type))),
  scope: choices(rows.map((row) => row.scopes)),
  client: choices(rows.map((row) => one(row.client))),
  manager: choices(rows.map((row) => one(row.manager))),
});

/** A filter with a single possible answer filters nothing. */
export const isWorthOffering = ({ values, hasBlank }: FilterChoices): boolean => values.length + (hasBlank ? 1 : 0) > 1 && values.length > 0;

/* ── Sorting ───────────────────────────────────────────────────────────────────────────────── */

export const PROJECT_SORT_FIELDS: SortField[] = [
  { key: "name", label: "Project", type: "text" },
  { key: "code", label: "Code", type: "text" },
  { key: "client", label: "Client", type: "text" },
  { key: "manager", label: "Project manager", type: "text" },
  { key: "contractValue", label: "Contract value", type: "number" },
  { key: "startDate", label: "Start date", type: "date" },
  { key: "endDate", label: "End date", type: "date" },
];

export const DEFAULT_PROJECT_SORT: SortSetting = { field: "name", direction: "asc" };

export function sortProjectRows(rows: readonly ProjectRow[], sort: SortSetting): ProjectRow[] {
  const field = PROJECT_SORT_FIELDS.find((option) => option.key === sort.field) ?? PROJECT_SORT_FIELDS[0];
  return [...rows].sort(
    (a, b) =>
      compareRows(a as unknown as Record<string, unknown>, b as unknown as Record<string, unknown>, field, sort.direction) ||
      a.name.localeCompare(b.name, undefined, { sensitivity: "base", numeric: true }),
  );
}

/* ── Figures and dates ─────────────────────────────────────────────────────────────────────── */

/** The contract value of these rows, and how many of them have none recorded. */
export function contractTotal(rows: readonly ProjectRow[]): { total: number; without: number } {
  let total = 0;
  let without = 0;
  for (const row of rows) {
    if (row.contractValue === null) without += 1;
    else total += row.contractValue;
  }
  return { total, without };
}

/** "31 Mar 2027"; anything that is not a date is shown as it was stored rather than as "Invalid Date". */
export function projectDate(iso: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!match) return iso;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return date.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}

/** Still running after the day it was to end. `today` is the reader's own date, `yyyy-mm-dd`. */
export const isPastEnd = (row: Pick<ProjectRow, "endDate" | "lifecycle">, today: string): boolean =>
  /^\d{4}-\d{2}-\d{2}/.test(row.endDate) &&
  row.endDate.slice(0, 10) < today &&
  row.lifecycle !== "Completed" &&
  row.lifecycle !== "Closed";

/** Today where the reader is, `yyyy-mm-dd` — never the UTC date, which is yesterday until 5:30 am in India. */
export function localToday(now: Date = new Date()): string {
  return [now.getFullYear(), String(now.getMonth() + 1).padStart(2, "0"), String(now.getDate()).padStart(2, "0")].join("-");
}

/* ── Excel ─────────────────────────────────────────────────────────────────────────────────── */

/**
 * A stored date as Excel wants it. ExcelJS writes the UTC day of a `Date`, so the day is given in
 * UTC: local midnight in India would land in the sheet as the day before.
 */
export function excelDay(iso: string): Date | string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return match ? new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))) : iso;
}

export const EXCEL_DATE = "dd-mmm-yyyy";
export const EXCEL_AMOUNT = "#,##0.00";

export const PROJECT_EXPORT_COLUMNS = [
  { header: "Code", key: "code", width: 18 },
  { header: "Project", key: "name", width: 44 },
  { header: "Status", key: "lifecycle", width: 12 },
  { header: "Type", key: "type", width: 14 },
  { header: "Scope", key: "scopes", width: 26 },
  { header: "Client", key: "client", width: 32 },
  { header: "Location", key: "location", width: 24 },
  { header: "Site code", key: "siteCode", width: 12 },
  { header: "Project manager", key: "manager", width: 24 },
  { header: "Site in-charge", key: "siteInCharge", width: 24 },
  { header: "Contract value (INR)", key: "contractValue", width: 20, numFmt: EXCEL_AMOUNT },
  { header: "Start date", key: "startDate", width: 13, numFmt: EXCEL_DATE },
  { header: "End date", key: "endDate", width: 13, numFmt: EXCEL_DATE },
  { header: "Global project", key: "globalName", width: 40 },
  { header: "Description", key: "description", width: 40 },
];

export function projectExport(rows: readonly ProjectRow[]) {
  return {
    columns: PROJECT_EXPORT_COLUMNS,
    rows: rows.map((row): Record<string, unknown> => {
      // Said in the sheet too, or a client that was not loaded reads as a project without one.
      const fromGlobal = (value: string) => value || (row.global === "unread" ? "Not loaded" : "");
      return {
        code: row.code,
        name: row.name,
        lifecycle: row.lifecycle,
        type: row.type,
        scopes: row.scopes.join(", "),
        client: fromGlobal(row.client),
        location: fromGlobal(row.location),
        siteCode: fromGlobal(row.siteCode),
        manager: row.manager,
        siteInCharge: row.siteInCharge,
        contractValue: row.contractValue ?? (row.global === "unread" ? "Not loaded" : null),
        startDate: excelDay(row.startDate),
        endDate: excelDay(row.endDate),
        globalName: row.globalName,
        description: row.description,
      };
    }),
  };
}
