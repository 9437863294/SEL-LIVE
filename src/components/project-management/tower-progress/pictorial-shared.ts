/**
 * The contract the Pictorial tab's pieces share (line-view.tsx puts them together), from the user's
 * revised mock-up (`transmission_line_tower_progress_pictorial_dashboard (1).html`, 2026-12-04).
 *
 * Colours: every activity draws in its own configured colour (Settings › Activities › Colour) —
 * the mock-up's "Configured Activity Colors" — so a foundation footing, the erected steel, the ROW
 * strip and the strung wires read in the colours the project picked. Started work is amber and a
 * hold or block red, whatever the activity; not started is a pale dashed outline.
 *
 * The line model (sections, categories, chainage, readiness, replay, bulk plans) is
 * project-management-tower-pictorial.ts; this file is the drawing side's shared vocabulary.
 */

import type {
  TowerActivity,
  TowerActivityAccent,
  TowerActivityDefinition,
  TowerActivityStatus,
  TowerProgressSettings,
} from "@/lib/project-management-tower-progress";
import { isActivityComplete, leastAdvancedStatus } from "@/lib/project-management-tower-progress";
import type { PictorialTower, ReplayWeek } from "@/lib/project-management-tower-pictorial";

/* ── Colours ────────────────────────────────────────────────────────────────────────────────── */

/** The done colour of each accent a project can pick — the deep end of the swatch's gradient. */
export const ACCENT_HEX: Record<TowerActivityAccent, string> = {
  sky: "#0891b2",
  lime: "#16a34a",
  stone: "#57534e",
  orange: "#dc2626",
  violet: "#7c3aed",
  fuchsia: "#db2777",
  amber: "#b45309",
  teal: "#059669",
  blue: "#4f46e5",
  rose: "#e11d48",
};

/** Started work — any activity. */
export const ACTIVE_HEX = "#f59e0b";
/** On hold or blocked — any activity. */
export const HOLD_HEX = "#dc2626";
/** Not started: pale fill and outline. */
export const TODO_FILL = "#e2e8f0";
export const TODO_STROKE = "#cbd5e1";

/** Each activity's done colour, from the project's settings (unknown accents fall back to slate). */
export function activityColours(settings: Pick<TowerProgressSettings, "activities">): Record<TowerActivity, string> {
  return Object.fromEntries(
    settings.activities.map((activity) => [activity.key, ACCENT_HEX[activity.accent] ?? "#475569"]),
  ) as Record<TowerActivity, string>;
}

/* ── Looks ──────────────────────────────────────────────────────────────────────────────────── */

export type Look = "done" | "active" | "hold" | "todo";

export function lookOf(status: TowerActivityStatus | undefined): Look {
  if (!status) return "todo";
  if (isActivityComplete(status)) return "done";
  if (status === "In Progress") return "active";
  if (status === "Hold" || status === "Blocked" || status === "Rejected") return "hold";
  return "todo";
}

/**
 * A span activity's look on a tower: on its one span, or — a tower stringing to several (15 → 16 and
 * 17) — on its least advanced span, as the register shows it.
 */
export function spanLookOf(item: Pick<PictorialTower, "spans" | "statuses">, activity: TowerActivity): Look {
  if (item.spans.length <= 1) return lookOf(item.statuses[activity]);
  return lookOf(leastAdvancedStatus(item.spans.map((view) => view.statuses[activity] ?? "Not Started")));
}

/**
 * The structures a branch reaches, by the tower it leaves: those whose span in comes from somewhere
 * other than the structure just before them on the line — 17, after Bay-1, reached from 15.
 */
export function branchSources(line: readonly PictorialTower[]): Map<string, PictorialTower> {
  const before = new Map(line.map((item, position) => [item.tower.id, line[position - 1]?.tower.id]));
  const sources = new Map<string, PictorialTower>();
  for (const item of line) {
    for (const view of item.spans) {
      if (before.get(view.span.to.id) !== item.tower.id && !sources.has(view.span.to.id)) {
        sources.set(view.span.to.id, item);
      }
    }
  }
  return sources;
}

/** The fill for a part in a look: the activity's own colour once done. */
export const lookHex = (look: Look, doneHex: string): string =>
  look === "done" ? doneHex : look === "active" ? ACTIVE_HEX : look === "hold" ? HOLD_HEX : TODO_FILL;

export const LOOK_WORD: Record<Look, string> = {
  done: "Done",
  active: "Started",
  hold: "On hold",
  todo: "Pending",
};

/** Three-letter tags, as the mock-up's ROW · FDN · ERC · CND · OPG. */
const TAGS: Record<string, string> = {
  survey: "SVY",
  row: "ROW",
  foundation: "FDN",
  erection: "ERC",
  stringing: "CND",
  opgw: "OPG",
};

/**
 * The tag of an activity the project added: its register heading when that is already a tag ("CS"),
 * the initials of a heading of several words ("Anti Climbing Device" → ACD), else the first three
 * letters of the word ("Earthing" → EAR). Three characters at most, so a tag always fits its chip.
 */
function autoTag(heading: string): string {
  const words = heading.split(/[^A-Za-z0-9]+/).filter(Boolean);
  const joined = words.join("");
  if (!joined) return "?";
  if (joined.length <= 3) return joined.toUpperCase();
  if (words.length > 1) return words.map((word) => word[0]).join("").slice(0, 3).toUpperCase();
  return joined.slice(0, 3).toUpperCase();
}

export const tagOf = (definition: Pick<TowerActivityDefinition, "key" | "shortLabel" | "label">): string =>
  TAGS[definition.key] ?? autoTag(definition.shortLabel.trim() || definition.label);

/**
 * Columns for a row of activity chips under a tower: all in one row up to four, else two rows (or
 * more) of at most four, so a three-letter tag is never cut off on a tower card.
 */
export const chipColumns = (count: number): number =>
  count <= 4 ? Math.max(count, 1) : Math.min(4, Math.ceil(count / 2));

/* ── Keys ───────────────────────────────────────────────────────────────────────────────────── */

export type PictorialViewKey = "schematic" | "matrix" | "corridor" | "map";

/** The mock-up's stage filter: All · Ready for erection · Ready for stringing · On hold / blocked. */
export type StageFilterKey = "all" | "readyErection" | "readyStringing" | "hold";

/** The mock-up's type filter: All types · Suspension (A/B) · Tension (C/D). */
export type TypeFilterKey = "all" | "suspension" | "tension";

/* ── Section props ──────────────────────────────────────────────────────────────────────────── */

/** Shared by the schematic and the matrix. */
export interface PictorialStageProps {
  /** The towers the filters and search leave, in line order. */
  items: PictorialTower[];
  /** The whole line — to know whether the next tower on the line is shown, so its span is drawn. */
  allItems: PictorialTower[];
  activities: TowerActivityDefinition[];
  colours: Record<TowerActivity, string>;
  /** The tower open in the inspector (single mode). */
  selectedId: string | null;
  bulkMode: boolean;
  /** Ticked towers (bulk mode). */
  bulkIds: ReadonlySet<string>;
  /** A click on a tower or its span: select it, or tick / untick it in bulk mode. */
  onTowerClick: (towerId: string) => void;
}

export interface PictorialInspectorProps {
  /** The tower shown, or null (the panel then says to pick one). */
  item: PictorialTower | null;
  allItems: PictorialTower[];
  activities: TowerActivityDefinition[];
  colours: Record<TowerActivity, string>;
  /** Replaying a past week: everything shown, nothing recordable. */
  readOnly: boolean;
  onSelect: (towerId: string) => void;
}

export interface PictorialBulkPanelProps {
  allItems: PictorialTower[];
  activities: TowerActivityDefinition[];
  colours: Record<TowerActivity, string>;
  bulkIds: ReadonlySet<string>;
  readOnly: boolean;
  onRemove: (towerId: string) => void;
  onClear: () => void;
  onExit: () => void;
}

export interface PictorialControlsProps {
  weeks: ReplayWeek[];
  /** Index into `weeks`; the last is live. */
  weekIndex: number;
  onWeekChange: (index: number) => void;
  bulkMode: boolean;
  /** Offered only to those who may record progress. */
  canBulk: boolean;
  onToggleBulk: () => void;
  onExport: () => void;
  isExporting: boolean;
}

export interface PictorialKpisProps {
  items: PictorialTower[];
  activities: TowerActivityDefinition[];
  colours: Record<TowerActivity, string>;
  /** Settings order, 1-based. */
  numberOf: (key: string) => number;
  /** The holds card's action: filter the line to towers on hold. */
  onShowHolds: () => void;
}
