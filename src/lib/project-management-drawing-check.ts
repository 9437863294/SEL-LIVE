/**
 * Whether what is about to be cleared for manufacture has its drawings approved: Settings › Checks,
 * "Drawing approved before clearance".
 *
 * An item is looked at when it is on the Master Drawing List ("MDL" is Yes on the BOQ). One that is
 * listed with nothing entered yet is waiting for its drawing, as the list itself shows it. Any other
 * item is never held up.
 *
 * Pure (no Firebase, no React), so the rules run under `node --test`. The reading is done in
 * `project-management-drawing-records.ts`.
 */

import {
  getMdlSubDrawings,
  hasOwnDrawingWork,
  isMdlApproved,
  type MdlDrawing,
  type MdlOverallStatus,
} from "./mdl.ts";
import type { PmCheckLevel } from "./project-management-checks.ts";

const clean = (value: unknown): string => String(value ?? "").trim();

/** Whether a BOQ item is on the Master Drawing List. */
export const isDrawingListed = (boqItem: Record<string, unknown> | undefined): boolean =>
  clean(boqItem?.MDL).toLowerCase() === "yes";

/** What the Master Drawing List has on some BOQ items. */
export interface DrawingRecords {
  /** Ids of the items on the list. */
  listed: ReadonlySet<string>;
  /** Their records by item id; an item is on the list before anything is entered for it. */
  drawings: ReadonlyMap<string, MdlDrawing>;
}

/** A drawing that is not approved yet. */
export interface OpenDrawing {
  /** "D-101 (Foundation layout)"; empty while the list has neither a number nor a title for it. */
  name: string;
  status: MdlOverallStatus;
}

function nameOf({ drawingNo, docNo, title }: { drawingNo?: string; docNo?: string; title?: string }): string {
  const number = clean(drawingNo) || clean(docNo);
  const words = clean(title);
  return number && words ? `${number} (${words})` : number || words;
}

/** The drawings of a BOQ item that are not approved yet; none when the item is not on the list. */
export function openDrawings(
  boqItemId: string | undefined,
  { listed, drawings }: DrawingRecords,
): OpenDrawing[] {
  if (!boqItemId || !listed.has(boqItemId)) return [];
  const record = drawings.get(boqItemId);
  const parts = getMdlSubDrawings(record);
  // An item with several drawings may be no more than their heading.
  const own = !parts.length || hasOwnDrawingWork(record) ? [{ ...record, title: "" }] : [];
  return [...own, ...parts]
    .filter((drawing) => !isMdlApproved(drawing.status))
    .map((drawing) => ({ name: nameOf(drawing), status: drawing.status ?? "Pending" }));
}

/** "D-101 (Foundation layout): In Progress; GA-2: Rejected; and 4 more", short enough for a table. */
export function openDrawingsBrief(open: readonly OpenDrawing[], max = 2): string {
  const parts = open
    .slice(0, max)
    .map(({ name, status }) =>
      name ? `${name}: ${status}` : open.length > 1 ? `one with no number: ${status}` : status,
    );
  const rest = open.length - parts.length;
  return [...parts, ...(rest > 0 ? [`and ${rest} more`] : [])].join("; ");
}

/** The same as a sentence; empty when every drawing is approved. */
export function openDrawingsText(open: readonly OpenDrawing[]): string {
  if (!open.length) return "";
  if (open.length > 1) return `${open.length} drawings are not approved yet: ${openDrawingsBrief(open, 5)}.`;
  const [{ name, status }] = open;
  return `${name ? `Drawing ${name}` : "Its drawing"} is not approved yet (${status}).`;
}

/** A line somebody wants to clear. */
export interface LineToClear {
  key: string;
  boqItemId?: string;
  itemDescription: string;
}

/** A line with a drawing that is not approved yet. */
export interface DrawingConcern {
  key: string;
  item: string;
  text: string;
}

export const drawingConcerns = (
  lines: readonly LineToClear[],
  openOf: (boqItemId: string | undefined) => readonly OpenDrawing[],
): DrawingConcern[] =>
  lines.flatMap(({ key, boqItemId, itemDescription }) => {
    const text = openDrawingsText(openOf(boqItemId));
    return text ? [{ key, item: clean(itemDescription) || "Unnamed item", text }] : [];
  });

/** What was found right before a save. */
export interface DrawingCheck {
  level: PmCheckLevel;
  concerns: DrawingConcern[];
  /** The Master Drawing List could not be read, so nothing is known about the drawings. */
  isUnread: boolean;
}

/** Why the lines cannot be cleared now; empty when they can. Only the level "Stop" holds a save. */
export function drawingRefusal({ level, concerns, isUnread }: DrawingCheck): string {
  if (level !== "stop") return "";
  if (isUnread) {
    return "The Master Drawing List could not be read, and an item can only be cleared once its drawing is approved. Try again.";
  }
  const shown = concerns.slice(0, 3).map(({ item, text }) => `${item}: ${text}`);
  const rest = concerns.length - shown.length;
  return [...shown, ...(rest > 0 ? [`${rest} more ${rest === 1 ? "line waits" : "lines wait"} for a drawing too.`] : [])].join(" ");
}

/**
 * What the person has to be told before going on, as one string to compare with what they were told
 * before; empty when there is nothing to say.
 */
export const drawingWarning = ({ level, concerns, isUnread }: DrawingCheck): string =>
  level === "off" || (!isUnread && !concerns.length)
    ? ""
    : JSON.stringify([isUnread, concerns.map(({ key, text }) => [key, text])]);
