/**
 * Daily Progress — which columns each table and report shows (the user, 2026-12-16: "do for the
 * complete module keep for the reports and table which column i want to show or hide in the
 * settings").
 *
 * Every table that can be trimmed is listed here (`DPR_TABLES`) with its columns, under the screen it
 * is on. Daily Progress › Settings › Columns ticks them off per project; what is stored is only what
 * is hidden (`DprSettings.hiddenColumns`: table id → column ids), so a column added later shows until
 * someone hides it. A column marked `locked` — the row's name, a box the site types into — is always
 * shown and cannot be ticked off.
 *
 * The list is kept in four parts, one per group of screens, so each can be edited on its own:
 * `-columns-reports.ts` (Reports), `-columns-site.ts` (Site progress), `-columns-registers.ts` (the
 * dashboard, BOQ register and Projections) and `-columns-recording.ts` (Record progress and Log).
 *
 * A table reads its columns with `dprColumnsShown(settings.hiddenColumns, "<table id>")` and leaves a
 * hidden column's heading, cells and `<col>` out together.
 *
 * Pure — no Firebase, no React — so it is tested with `node --experimental-strip-types --test`.
 */

import { DPR_RECORDING_TABLES } from "./project-management-dpr-columns-recording.ts";
import { DPR_REGISTER_TABLES } from "./project-management-dpr-columns-registers.ts";
import { DPR_REPORT_TABLES } from "./project-management-dpr-columns-reports.ts";
import { DPR_SITE_TABLES } from "./project-management-dpr-columns-site.ts";

export interface DprColumnDef {
  /** Stable: what is stored. Never rename one in use. */
  id: string;
  /** As the column's heading reads. */
  label: string;
  /** Always shown: the row's name, or a box the site types into. */
  locked?: boolean;
}

/** The groups the Settings › Columns tab lists tables under, in its order. */
export const DPR_TABLE_GROUPS = ["Dashboard", "BOQ register", "Projections", "Record progress", "Reports", "Site progress"] as const;
export type DprTableGroup = (typeof DPR_TABLE_GROUPS)[number];

export interface DprTableDef {
  /** Stable: what is stored. Never rename one in use. */
  id: string;
  /** The table's own title, as on its card. */
  label: string;
  group: DprTableGroup;
  /** The screen (and tab) it is on, so it can be found: "Reports › BOQ progress". */
  where: string;
  columns: readonly DprColumnDef[];
}

/** Table id → the column ids hidden on it. */
export type DprHiddenColumns = Readonly<Record<string, readonly string[]>>;

/** Every table whose columns can be shown or hidden, in Settings' order. */
export const DPR_TABLES: readonly DprTableDef[] = [...DPR_REGISTER_TABLES, ...DPR_RECORDING_TABLES, ...DPR_REPORT_TABLES, ...DPR_SITE_TABLES].sort(
  (a, b) => DPR_TABLE_GROUPS.indexOf(a.group) - DPR_TABLE_GROUPS.indexOf(b.group),
);

const tableById = new Map(DPR_TABLES.map((table) => [table.id, table]));

export const dprTableDef = (tableId: string): DprTableDef | undefined => tableById.get(tableId);

/**
 * What is stored, as every reader can rely on it: known tables only, and on each only its columns
 * that can be hidden, once each, in the table's own order. Tables with nothing hidden are left out.
 */
export function sanitizeDprHiddenColumns(raw: unknown): Record<string, string[]> {
  const source = (raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;
  const result: Record<string, string[]> = {};
  for (const [tableId, value] of Object.entries(source)) {
    const table = tableById.get(tableId);
    if (!table || !Array.isArray(value)) continue;
    const wanted = new Set(value.filter((id): id is string => typeof id === "string"));
    const hidden = table.columns.filter((column) => !column.locked && wanted.has(column.id)).map((column) => column.id);
    if (hidden.length > 0) result[tableId] = hidden;
  }
  return result;
}

/**
 * Whether a table shows a column. A locked column, or one the list does not know, always shows — so
 * a table never loses a column by a typo here.
 */
export function dprColumnsShown(hidden: DprHiddenColumns | undefined, tableId: string): (columnId: string) => boolean {
  const off = new Set(hidden?.[tableId] ?? []);
  if (off.size === 0) return () => true;
  const table = tableById.get(tableId);
  const locked = new Set(table?.columns.filter((column) => column.locked).map((column) => column.id) ?? []);
  return (columnId) => locked.has(columnId) || !off.has(columnId);
}

/** How many of a table's columns are hidden, for the Settings list. */
export const dprHiddenCount = (hidden: DprHiddenColumns | undefined, tableId: string): number => hidden?.[tableId]?.length ?? 0;
