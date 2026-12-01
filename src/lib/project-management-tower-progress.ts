/**
 * Tower Progress — the tower-wise execution core hosted inside Project Management → Erection.
 *
 * A transmission line is not really built "by BOQ line"; it is built tower by tower, through six
 * activities in a fixed order, and the only thing that makes a completion claim trustworthy is a
 * photograph taken at that tower on that date. So the model here is deliberately narrow:
 *
 *     project → tower → activity → progress update → photographs
 *
 * Everything the dashboard, the status matrix and the reporting engine show is derived from those
 * four levels. Nobody assembles a progress report by hand; a report is a projection of this data.
 *
 * Two shape decisions worth knowing before reading further:
 *
 *  1. Each tower document carries a denormalised `activities` map holding the *current* state of all
 *     six activities, including evidence counters. A 186-tower project therefore renders its
 *     dashboard, tower-status matrix and every exception report from one collection read, with no
 *     per-tower fan-out. The append-only `towerProgressUpdates` register remains the source of truth
 *     for history, photographs and the audit trail, and the map is recomputed from it on every write.
 *
 *  2. Progress is a weighted roll-up, not a count of ticked boxes. The default weights below
 *     reproduce the percentages in the module specification exactly (see DEFAULT_ACTIVITY_WEIGHTS)
 *     and are editable per project, because the balance between foundation and stringing genuinely
 *     differs between a 132kV line and a 765kV one.
 *
 * Pure — no Firebase, no React — so every rule in here is unit-testable with `node --test`.
 * The Firestore/Storage write side lives in project-management-tower-service.ts, and the report
 * projections in project-management-tower-reports.ts.
 */

/* ── Collections & permissions ──────────────────────────────────────────────────────────────── */

/** Tower master, under the global project: `projects/{globalProjectId}/towers/{towerId}`. */
export const TOWER_COLLECTION = "towers";

/** Append-only progress/evidence register: `projects/{globalProjectId}/towerProgressUpdates/{id}`. */
export const TOWER_UPDATE_COLLECTION = "towerProgressUpdates";

/** Per-project configuration: `projects/{globalProjectId}/towerProgressSettings/config`. */
export const TOWER_SETTINGS_COLLECTION = "towerProgressSettings";
export const TOWER_SETTINGS_DOC_ID = "config";

export const TOWER_PROGRESS_PERMISSION_RESOURCE = "Project Management.Tower Progress";

/** Where the screens live. Kept here so links cannot drift from the routes. */
export const TOWER_PROGRESS_BASE_PATH = "/project-management/erection/tower-progress";

/** Builds an in-module href that carries the `?project={mappingId}` the whole module runs on. */
export function towerProgressHref(mappingId: string, sub = ""): string {
  const suffix = sub ? `/${sub.replace(/^\/+/, "")}` : "";
  return `${TOWER_PROGRESS_BASE_PATH}${suffix}?project=${encodeURIComponent(mappingId)}`;
}

/* ── Activities ─────────────────────────────────────────────────────────────────────────────── */

/**
 * Activities are configured per project (Tower Progress › Settings › Activities): a project can add
 * its own, rename, reorder, switch any of them off, choose what each one counts (towers or spans),
 * which photographs it needs, and which extra fields its progress form asks for. Order is
 * load-bearing: it drives the register columns, the prerequisite chain (each activity follows the
 * enabled one before it) and the photo timeline.
 *
 * A new project starts with the six standard activities below (the user, 2026-12-01: "Survey, ROW,
 * Foundation, Erection, Conductor-Stringing, OPGW-Stringing"). There used to be a seventh,
 * `structure` (tower assembly), between foundation and erection; it was folded into erection the
 * same day, which took its weight and offers its photo slots. Data recorded against it is left
 * stored and not read, except that a stored structure weight is added to erection's.
 *
 * How the active project's list reaches the rest of the code: `TOWER_ACTIVITIES`,
 * `TOWER_ACTIVITY_LIST` and `TOWER_ACTIVITY_DEFINITIONS` describe *the project currently open*.
 * They start as the standard six and are refilled in place by `applyTowerActivityConfig`, which the
 * workspace loader calls with the project's settings before it reads a single tower. Only one
 * project is open at a time (one Tower Progress layout, one provider), so every screen, report and
 * rule reads the same list without it being threaded through a hundred call sites. Tests call
 * `applyTowerActivityConfig` themselves when they need a different list.
 */

/** An activity's key: a built-in (`survey`, `row`, …) or a project's own (`c-…`). Stable forever —
 *  tower documents and update records are keyed by it, so renaming an activity never touches data. */
export type TowerActivity = string;

/** Keys of the six standard activities, in their standard order. */
export const BUILT_IN_TOWER_ACTIVITIES = [
  "survey",
  "row",
  "foundation",
  "erection",
  "stringing",
  "opgw",
] as const;

/**
 * Photograph slot kinds. A kind is what a completion claim is checked against, so the built-in ones
 * are named after what a site engineer actually photographs. A project can add its own slots to any
 * activity; those kinds are generated keys (`p-…`) with the label the project gave them.
 */
export type TowerPhotoKind = string;

export const TOWER_PHOTO_KINDS = [
  "survey-location",
  "benchmark",
  "row-before",
  "row-cleared",
  "excavation",
  "reinforcement",
  "concreting",
  "foundation-complete",
  "material-assembly",
  "structure-assembled",
  "erection-progress",
  "tower-complete",
  "conductor-pulling",
  "span-complete",
  "opgw-installation",
  "opgw-complete",
  "other",
] as const;

const BUILT_IN_PHOTO_KIND_LABELS: Record<string, string> = {
  "survey-location": "Survey location",
  benchmark: "Benchmark / reference pillar",
  "row-before": "ROW before clearing",
  "row-cleared": "ROW cleared",
  excavation: "Excavation",
  reinforcement: "Reinforcement / stub setting",
  concreting: "Concreting",
  "foundation-complete": "Foundation completed",
  "material-assembly": "Material / ground assembly",
  "structure-assembled": "Assembled structure",
  "erection-progress": "Erection in progress",
  "tower-complete": "Complete tower",
  "conductor-pulling": "Conductor pulling",
  "span-complete": "Completed span",
  "opgw-installation": "OPGW installation",
  "opgw-complete": "OPGW completed",
  other: "Other",
};

/** Label per photograph kind for the open project: the built-ins, renamed or added to by its
 *  activities' slots. Refilled by `applyTowerActivityConfig`; read it through `photoKindLabel`. */
export const TOWER_PHOTO_KIND_LABELS: Record<string, string> = { ...BUILT_IN_PHOTO_KIND_LABELS };

export function photoKindLabel(kind: TowerPhotoKind): string {
  return TOWER_PHOTO_KIND_LABELS[kind] ?? BUILT_IN_PHOTO_KIND_LABELS[kind] ?? "Photograph";
}

/* ── Custom fields ──────────────────────────────────────────────────────────────────────────── */

export const TOWER_CUSTOM_FIELD_TYPES = [
  "text",
  "textarea",
  "number",
  "date",
  "select",
  "checkbox",
] as const;
export type TowerCustomFieldType = (typeof TOWER_CUSTOM_FIELD_TYPES)[number];

export const TOWER_CUSTOM_FIELD_TYPE_LABELS: Record<TowerCustomFieldType, string> = {
  text: "Text",
  textarea: "Long text",
  number: "Number",
  date: "Date",
  select: "Drop-down",
  checkbox: "Yes / No",
};

/** A stored custom-field value. Dates are `YYYY-MM-DD` strings. */
export type TowerCustomFieldValue = string | number | boolean;
export type TowerCustomFieldValues = Record<string, TowerCustomFieldValue>;

/**
 * A field a project adds — on its towers (Settings › Tower fields) or on one activity's progress
 * form (Settings › Activities). Values are stored under `id`, which never changes, so a field can be
 * renamed freely and switching it off hides it without losing what was recorded.
 */
export interface TowerCustomFieldDef {
  id: string;
  label: string;
  type: TowerCustomFieldType;
  /** Choices, for a drop-down. */
  options: string[];
  /** Shown after a number ("m", "cum", "kg"). */
  unit?: string;
  required: boolean;
  /** Switched off: hidden on forms and reports, values kept. */
  enabled: boolean;
  /** Also shown as a column on the register (tower fields) or the activity's report (activity fields). */
  showInRegister: boolean;
}

/* ── Activity configuration ─────────────────────────────────────────────────────────────────── */

/** One photograph slot on an activity's progress form. */
export interface TowerPhotoSlot {
  kind: TowerPhotoKind;
  label: string;
  /** Needed before the activity may be marked complete (subject to the project's evidence mode). */
  required: boolean;
}

/** Colour accents an activity can carry; literal class strings so Tailwind generates them. */
export const TOWER_ACTIVITY_ACCENTS = {
  sky: "from-sky-500 to-cyan-600",
  lime: "from-lime-500 to-green-600",
  stone: "from-stone-500 to-stone-700",
  orange: "from-orange-500 to-red-600",
  violet: "from-violet-500 to-purple-600",
  fuchsia: "from-fuchsia-500 to-pink-600",
  amber: "from-amber-500 to-orange-600",
  teal: "from-teal-500 to-emerald-600",
  blue: "from-blue-500 to-indigo-600",
  rose: "from-rose-500 to-red-600",
} as const;
export type TowerActivityAccent = keyof typeof TOWER_ACTIVITY_ACCENTS;

const isAccent = (value: unknown): value is TowerActivityAccent =>
  typeof value === "string" && Object.prototype.hasOwnProperty.call(TOWER_ACTIVITY_ACCENTS, value);

/** One activity as a project configures it (stored in `towerProgressSettings/config.activities`). */
export interface TowerActivityConfig {
  key: TowerActivity;
  label: string;
  /** Register column heading. */
  shortLabel: string;
  /** Counted once per tower, or once per span between towers (stringing-type work, with metres). */
  measure: "tower" | "span";
  /** Switched off: hidden everywhere and left out of progress; its recorded data is kept. */
  enabled: boolean;
  accent: TowerActivityAccent;
  photoSlots: TowerPhotoSlot[];
  /** Extra fields on this activity's progress form. */
  fields: TowerCustomFieldDef[];
}

export interface TowerActivityDefinition {
  key: TowerActivity;
  /** Report and dashboard heading. */
  label: string;
  /** Status-matrix column heading, where horizontal space is scarce. */
  shortLabel: string;
  /** Whether the activity is counted once per tower or once per span between towers. Span work is
   *  why the dashboard reports "185 spans" on a 186-tower line and why it carries metres. */
  measure: "tower" | "span";
  /** The enabled activity before this one — what must sensibly be complete before it starts. */
  prerequisite?: TowerActivity;
  /** Photographs that must exist before this activity may be marked Completed. */
  requiredPhotoKinds: TowerPhotoKind[];
  /** Photographs the form offers but does not insist on. */
  optionalPhotoKinds: TowerPhotoKind[];
  /** Tailwind classes for the activity's accent, so dashboard and reports stay visually consistent. */
  accent: string;
  /** The progress form's extra fields that are switched on. */
  fields: TowerCustomFieldDef[];
  /** False for an activity the project has switched off (kept so its history still has a name). */
  enabled: boolean;
}

const slot = (kind: string, required: boolean): TowerPhotoSlot => ({
  kind,
  label: BUILT_IN_PHOTO_KIND_LABELS[kind] ?? kind,
  required,
});

/**
 * The six standard activities. Foundation needs four photographs because it is the one activity
 * that becomes invisible once backfilled — excavation, reinforcement/stub and concreting cannot be
 * re-photographed after the fact. Erection offers the assembly photographs (from the old structure
 * activity) without requiring them, so towers erected before the merge are not suddenly short.
 */
export const DEFAULT_TOWER_ACTIVITY_CONFIG: readonly TowerActivityConfig[] = [
  {
    key: "survey",
    label: "Survey",
    shortLabel: "Survey",
    measure: "tower",
    enabled: true,
    accent: "sky",
    photoSlots: [slot("survey-location", true), slot("benchmark", false), slot("other", false)],
    fields: [],
  },
  {
    key: "row",
    label: "ROW",
    shortLabel: "ROW",
    measure: "tower",
    enabled: true,
    accent: "lime",
    photoSlots: [slot("row-cleared", true), slot("row-before", false), slot("other", false)],
    fields: [],
  },
  {
    key: "foundation",
    label: "Foundation",
    shortLabel: "Foundation",
    measure: "tower",
    enabled: true,
    accent: "stone",
    photoSlots: [
      slot("excavation", true),
      slot("reinforcement", true),
      slot("concreting", true),
      slot("foundation-complete", true),
      slot("other", false),
    ],
    fields: [],
  },
  {
    key: "erection",
    label: "Erection",
    shortLabel: "Erection",
    measure: "tower",
    enabled: true,
    accent: "orange",
    photoSlots: [
      slot("erection-progress", true),
      slot("tower-complete", true),
      slot("material-assembly", false),
      slot("structure-assembled", false),
      slot("other", false),
    ],
    fields: [],
  },
  {
    key: "stringing",
    label: "Conductor-Stringing",
    shortLabel: "Conductor-Stringing",
    measure: "span",
    enabled: true,
    accent: "violet",
    photoSlots: [slot("conductor-pulling", true), slot("span-complete", true), slot("other", false)],
    fields: [],
  },
  {
    key: "opgw",
    label: "OPGW-Stringing",
    shortLabel: "OPGW-Stringing",
    measure: "span",
    enabled: true,
    accent: "fuchsia",
    photoSlots: [slot("opgw-installation", true), slot("opgw-complete", true), slot("other", false)],
    fields: [],
  },
];

/** A fresh copy of the standard list, safe to edit. */
export function defaultTowerActivityConfig(): TowerActivityConfig[] {
  return DEFAULT_TOWER_ACTIVITY_CONFIG.map((activity) => ({
    ...activity,
    photoSlots: activity.photoSlots.map((entry) => ({ ...entry })),
    fields: activity.fields.map((field) => ({ ...field, options: [...field.options] })),
  }));
}

/** Builds the runtime definitions from a project's configuration (switched-off ones included, last). */
export function buildActivityDefinitions(
  config: readonly TowerActivityConfig[],
): TowerActivityDefinition[] {
  let previous: TowerActivity | undefined;
  return config.map((activity) => {
    const definition: TowerActivityDefinition = {
      key: activity.key,
      label: activity.label,
      shortLabel: activity.shortLabel || activity.label,
      measure: activity.measure,
      prerequisite: activity.enabled ? previous : undefined,
      requiredPhotoKinds: activity.photoSlots.filter((entry) => entry.required).map((entry) => entry.kind),
      optionalPhotoKinds: activity.photoSlots.filter((entry) => !entry.required).map((entry) => entry.kind),
      accent: TOWER_ACTIVITY_ACCENTS[activity.accent] ?? TOWER_ACTIVITY_ACCENTS.orange,
      fields: activity.fields.filter((field) => field.enabled),
      enabled: activity.enabled,
    };
    if (activity.enabled) previous = activity.key;
    return definition;
  });
}

const INITIAL_DEFINITIONS = buildActivityDefinitions(DEFAULT_TOWER_ACTIVITY_CONFIG);

/** The open project's enabled activities, in order. Refilled in place by `applyTowerActivityConfig`. */
export const TOWER_ACTIVITIES: TowerActivity[] = INITIAL_DEFINITIONS.map((definition) => definition.key);

/** Definitions of the open project's enabled activities, in order. */
export const TOWER_ACTIVITY_LIST: TowerActivityDefinition[] = [...INITIAL_DEFINITIONS];

/** Definition per key — enabled and switched-off activities both, so history keeps its names. */
export const TOWER_ACTIVITY_DEFINITIONS: Record<TowerActivity, TowerActivityDefinition> = Object.fromEntries(
  INITIAL_DEFINITIONS.map((definition) => [definition.key, definition]),
);

/**
 * URL segment per activity, for the per-activity working screens and reports. An activity's segment
 * is its key, which never changes, so a bookmark survives a rename.
 */
export const ACTIVITY_ROUTE_SEGMENTS: Record<TowerActivity, string> = Object.fromEntries(
  INITIAL_DEFINITIONS.map((definition) => [definition.key, definition.key]),
);

/**
 * Makes a project's activity list the active one. Called by the workspace loader before any tower is
 * read; mutates the shared lists in place so every importer sees the change.
 */
export function applyTowerActivityConfig(config: readonly TowerActivityConfig[]): void {
  const definitions = buildActivityDefinitions(config);
  const enabled = definitions.filter((definition) => definition.enabled);

  TOWER_ACTIVITIES.splice(0, TOWER_ACTIVITIES.length, ...enabled.map((definition) => definition.key));
  TOWER_ACTIVITY_LIST.splice(0, TOWER_ACTIVITY_LIST.length, ...enabled);

  for (const key of Object.keys(TOWER_ACTIVITY_DEFINITIONS)) delete TOWER_ACTIVITY_DEFINITIONS[key];
  for (const definition of definitions) TOWER_ACTIVITY_DEFINITIONS[definition.key] = definition;

  for (const key of Object.keys(ACTIVITY_ROUTE_SEGMENTS)) delete ACTIVITY_ROUTE_SEGMENTS[key];
  for (const definition of definitions) ACTIVITY_ROUTE_SEGMENTS[definition.key] = definition.key;

  for (const key of Object.keys(TOWER_PHOTO_KIND_LABELS)) delete TOWER_PHOTO_KIND_LABELS[key];
  Object.assign(TOWER_PHOTO_KIND_LABELS, BUILT_IN_PHOTO_KIND_LABELS);
  for (const activity of config) {
    for (const entry of activity.photoSlots) {
      if (entry.label.trim()) TOWER_PHOTO_KIND_LABELS[entry.kind] = entry.label.trim();
    }
  }
}

/** A definition for any key, falling back to a plain one for a key no longer configured. */
export function activityDefinition(activity: TowerActivity): TowerActivityDefinition {
  return (
    TOWER_ACTIVITY_DEFINITIONS[activity] ?? {
      key: activity,
      label: activity,
      shortLabel: activity,
      measure: "tower",
      requiredPhotoKinds: [],
      optionalPhotoKinds: ["other"],
      accent: TOWER_ACTIVITY_ACCENTS.stone,
      fields: [],
      enabled: false,
    }
  );
}

/** The activity a screen should open on when none is chosen: erection if the project runs it,
 *  otherwise its first activity. */
export function defaultTowerActivity(): TowerActivity {
  return TOWER_ACTIVITIES.includes("erection") ? "erection" : TOWER_ACTIVITIES[0] ?? "erection";
}

/** The retired structure activity's old screen; bookmarks to it land on erection, which absorbed it. */
const RETIRED_ROUTE_SEGMENTS: Record<string, TowerActivity> = {
  "tower-structure": "erection",
};

export function activityFromRouteSegment(segment: string): TowerActivity | undefined {
  const direct = TOWER_ACTIVITIES.find((activity) => ACTIVITY_ROUTE_SEGMENTS[activity] === segment);
  if (direct) return direct;
  const retired = RETIRED_ROUTE_SEGMENTS[segment];
  return retired && TOWER_ACTIVITIES.includes(retired) ? retired : undefined;
}

/** Photograph kinds the update form should offer for an activity, required ones first. */
export function photoKindsForActivity(activity: TowerActivity): TowerPhotoKind[] {
  const definition = activityDefinition(activity);
  return [...definition.requiredPhotoKinds, ...definition.optionalPhotoKinds];
}

/** Whether an activity is one the open project runs. Guards data read back from Firestore. */
export function isTowerActivity(value: unknown): value is TowerActivity {
  return typeof value === "string" && TOWER_ACTIVITIES.includes(value);
}

/** Whether a stored value can be a photograph kind (any non-empty key; labels resolve per project). */
export function isTowerPhotoKind(value: unknown): value is TowerPhotoKind {
  return typeof value === "string" && value.trim().length > 0 && value.length <= 80;
}

/**
 * A new stable key for a project's own activity, field or photo slot: a short slug of its label plus
 * a random tail, with a prefix that keeps it clear of every built-in key and report route.
 */
export function makeTowerConfigKey(
  prefix: "c" | "f" | "p",
  label: string,
  existing: Iterable<string> = [],
): string {
  const taken = new Set(existing);
  const slug =
    label
      .toLowerCase()
      .split("")
      .map((character) => (/[a-z0-9]/.test(character) ? character : "-"))
      .join("")
      .split("-")
      .filter(Boolean)
      .join("-")
      .slice(0, 24) || "item";
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const tail = Math.random().toString(36).slice(2, 6);
    const key = `${prefix}-${slug}-${tail}`;
    if (!taken.has(key)) return key;
  }
  return `${prefix}-${slug}-${Date.now().toString(36)}`;
}

/* ── Statuses ───────────────────────────────────────────────────────────────────────────────── */

/**
 * Nine statuses rather than a done/not-done flag, because "where is this stuck?" is the question
 * management actually asks. Blocked and Hold are distinct on purpose: Blocked means an external
 * dependency (ROW, material, crane) is stopping work that has not usefully begun, Hold means work
 * started and was paused. That distinction is what makes the exception reports actionable — and it
 * is why they earn different progress credit below.
 */
export const TOWER_ACTIVITY_STATUSES = [
  "Not Started",
  "Ready",
  "In Progress",
  "Completed",
  "Under Verification",
  "Approved",
  "Hold",
  "Blocked",
  "Rejected",
] as const;

export type TowerActivityStatus = (typeof TOWER_ACTIVITY_STATUSES)[number];

/** Statuses whose work is physically finished on the ground. */
const COMPLETE_STATUSES: readonly TowerActivityStatus[] = [
  "Completed",
  "Under Verification",
  "Approved",
];

/** Statuses where work has begun but is not finished. */
const IN_FLIGHT_STATUSES: readonly TowerActivityStatus[] = ["In Progress", "Hold"];

/** Statuses that need somebody's attention rather than more time. */
const EXCEPTION_STATUSES: readonly TowerActivityStatus[] = ["Hold", "Blocked", "Rejected"];

/** Statuses that require a written reason before they can be saved. */
const REASON_REQUIRED_STATUSES: readonly TowerActivityStatus[] = ["Hold", "Blocked", "Rejected"];

export function isActivityComplete(status: TowerActivityStatus): boolean {
  return COMPLETE_STATUSES.includes(status);
}

export function isActivityInFlight(status: TowerActivityStatus): boolean {
  return IN_FLIGHT_STATUSES.includes(status);
}

export function isActivityException(status: TowerActivityStatus): boolean {
  return EXCEPTION_STATUSES.includes(status);
}

export function activityStatusNeedsReason(status: TowerActivityStatus): boolean {
  return REASON_REQUIRED_STATUSES.includes(status);
}

/**
 * Fraction of an activity's weight a status earns.
 *
 * Finished work earns full credit even while it waits for verification — the tower is built whether
 * or not a signature has landed, and hiding that would make the dashboard lag reality by days.
 * Blocked and Rejected earn nothing: a blocked ROW has produced nothing usable, and rejected work
 * has to be redone, so crediting either would overstate the line. Hold earns half, because work was
 * genuinely under way when it paused.
 */
export function activityStatusCredit(status: TowerActivityStatus): number {
  if (isActivityComplete(status)) return 1;
  if (status === "In Progress" || status === "Hold") return 0.5;
  return 0;
}

/**
 * Which status changes are allowed. Status moves through explicit actions, never by editing a
 * dropdown to an arbitrary value: a Completed activity cannot quietly become Not Started, and an
 * Approved one cannot be edited at all without being reopened first.
 */
const ALLOWED_ACTIVITY_TRANSITIONS: Record<TowerActivityStatus, TowerActivityStatus[]> = {
  "Not Started": ["Ready", "In Progress", "Hold", "Blocked"],
  Ready: ["In Progress", "Hold", "Blocked", "Not Started"],
  "In Progress": ["Completed", "Hold", "Blocked"],
  Completed: ["Under Verification", "Approved", "In Progress"],
  "Under Verification": ["Approved", "Rejected", "Completed"],
  Approved: ["Under Verification"],
  Hold: ["In Progress", "Ready", "Blocked"],
  Blocked: ["Ready", "In Progress", "Hold"],
  Rejected: ["In Progress"],
};

export function canTransitionActivity(from: TowerActivityStatus, to: TowerActivityStatus): boolean {
  if (from === to) return true;
  return ALLOWED_ACTIVITY_TRANSITIONS[from].includes(to);
}

export function nextActivityStatuses(from: TowerActivityStatus): TowerActivityStatus[] {
  return ALLOWED_ACTIVITY_TRANSITIONS[from];
}

export const activityStatusStyles: Record<TowerActivityStatus, string> = {
  "Not Started": "bg-slate-100 text-slate-700",
  Ready: "bg-sky-100 text-sky-700",
  "In Progress": "bg-blue-100 text-blue-700",
  Completed: "bg-emerald-100 text-emerald-700",
  "Under Verification": "bg-amber-100 text-amber-800",
  Approved: "bg-emerald-200 text-emerald-900",
  Hold: "bg-orange-100 text-orange-700",
  Blocked: "bg-red-100 text-red-700",
  Rejected: "bg-rose-200 text-rose-900",
};

/** Compact status token for the tower-status matrix, where a full badge per cell is unreadable. */
export const activityStatusToken: Record<TowerActivityStatus, string> = {
  "Not Started": "—",
  Ready: "RDY",
  "In Progress": "WIP",
  Completed: "✓",
  "Under Verification": "UV",
  Approved: "✓✓",
  Hold: "HOLD",
  Blocked: "BLK",
  Rejected: "REJ",
};

/* ── Verification ───────────────────────────────────────────────────────────────────────────── */

export const TOWER_VERIFICATION_STATES = ["Pending", "Approved", "Rejected"] as const;
export type TowerVerificationState = (typeof TOWER_VERIFICATION_STATES)[number];

export const verificationStateStyles: Record<TowerVerificationState, string> = {
  Pending: "bg-amber-100 text-amber-800",
  Approved: "bg-emerald-100 text-emerald-700",
  Rejected: "bg-red-100 text-red-700",
};

/* ── Records ────────────────────────────────────────────────────────────────────────────────── */

export interface TowerGpsFix {
  latitude: number;
  longitude: number;
  /** Reported accuracy in metres, when the device supplies one. */
  accuracyM?: number;
  /** ISO timestamp of the fix, which is not always the upload time. */
  capturedAt?: string;
}

export interface TowerPhoto {
  id: string;
  kind: TowerPhotoKind;
  fileName: string;
  url: string;
  storagePath: string;
  mimeType: string;
  fileSize: number;
  gps?: TowerGpsFix | null;
  /** Marks the single photograph this activity contributes to official reports. */
  isReportPhoto?: boolean;
  caption?: string;
}

export interface TowerProgressUpdate {
  id: string;
  towerId: string;
  /** Denormalised so the daily/weekly reports and the verification queue need no tower join. */
  towerNo: string;
  towerType?: string;
  location?: string;
  contractor?: string;
  activity: TowerActivity;
  fromStatus: TowerActivityStatus;
  toStatus: TowerActivityStatus;
  /** The date the work happened, which is not always the date it was entered. */
  progressDate: string;
  remarks?: string;
  /** Reason for a Hold / Blocked / Rejected status. */
  reason?: string;
  /** Length strung or laid, for the two span activities. */
  quantityM?: number;
  gps?: TowerGpsFix | null;
  photos: TowerPhoto[];
  verificationState: TowerVerificationState;
  verifiedById?: string;
  verifiedByName?: string;
  verifiedAt?: string;
  verificationRemarks?: string;
  /** True when the update was saved despite missing evidence, under `warn` enforcement. */
  evidenceShortfall?: boolean;
  /** Values of the activity’s own progress fields (Settings › Activities), by field id. */
  customFields?: TowerCustomFieldValues;
  createdBy: string;
  createdByName: string;
  createdAt?: unknown;
}

export interface TowerActivityState {
  status: TowerActivityStatus;
  plannedStartDate?: string;
  plannedEndDate?: string;
  startedDate?: string;
  completedDate?: string;
  remarks?: string;
  reason?: string;
  /** Cumulative metres for span activities. */
  quantityM?: number;
  /** Evidence counters, denormalised so no report has to fan out over update documents. */
  photoCount: number;
  approvedPhotoCount: number;
  /** Which required kinds have at least one photograph. Lets the missing-evidence report name the
   *  actual gap rather than just flagging a count mismatch. */
  presentPhotoKinds: TowerPhotoKind[];
  reportPhotoUrl?: string;
  reportPhotoDate?: string;
  reportPhotoUpdateId?: string;
  verificationState?: TowerVerificationState;
  /** Date the activity entered its current status — what "pending since / N days" is measured from. */
  statusSince?: string;
  /** Progress date of the most recent update on this activity, not a wall-clock write time. */
  lastUpdatedAt?: string;
  lastUpdatedByName?: string;
  /** The activity’s progress-field values as of its latest update that recorded each one. */
  customFields?: TowerCustomFieldValues;
}

export interface ProjectTower {
  id: string;
  /** Unique within a project. Displayed everywhere, so it is stored exactly as entered. */
  towerNo: string;
  towerType?: string;
  section?: string;
  location?: string;
  latitude?: number;
  longitude?: number;
  contractor?: string;
  /** Span to the next tower in metres — what turns "5 spans strung" into "2.8 km". */
  spanToNextM?: number;
  /** Numeric part of the tower number, for ordering and for drawing the route in sequence. */
  sequence: number;
  /** Values of the project’s own tower fields (Settings › Tower fields), by field id. */
  customFields: TowerCustomFieldValues;
  activities: Record<TowerActivity, TowerActivityState>;
  /** Denormalised weighted roll-up, recomputed on every progress write. */
  overallProgressPct: number;
  createdAt?: unknown;
  createdBy?: string;
  createdByName?: string;
  updatedAt?: unknown;
  updatedBy?: string;
  updatedByName?: string;
}

export type ProjectTowerDraft = Pick<
  ProjectTower,
  | "towerNo"
  | "towerType"
  | "section"
  | "location"
  | "latitude"
  | "longitude"
  | "contractor"
  | "spanToNextM"
> & { customFields?: TowerCustomFieldValues };

/* ── Settings ───────────────────────────────────────────────────────────────────────────────── */

/**
 * Whether a completion claim without its minimum photographs is refused or merely flagged.
 *
 * `block` is the stronger control and the one to aim for. `warn` exists because a site on a 2G link
 * in the middle of a line corridor sometimes genuinely cannot upload four photographs before the
 * crew moves on, and refusing the status update in that situation does not produce evidence — it
 * produces a WhatsApp message and an out-of-date system. Under `warn` the tower is flagged, excluded
 * from client reports, and listed in the No Evidence report until the photographs arrive.
 */
export const EVIDENCE_ENFORCEMENT_MODES = ["block", "warn"] as const;
export type EvidenceEnforcementMode = (typeof EVIDENCE_ENFORCEMENT_MODES)[number];

/* ── Field control ──────────────────────────────────────────────────────────────────────────── */

/**
 * The built-in fields of the two Tower Progress forms, which a project can relabel, hide or make
 * required (Settings › Field control), on the same terms as Project Management's own Field Control:
 * a `locked` field is the record's identity or is checked by a rule of its own (a span completion
 * needs its metres, a Hold needs its reason), so only its label can change.
 */
export type TowerFormKey = "tower" | "update";

export interface TowerFormFieldDef {
  key: string;
  defaultLabel: string;
  defaultRequired: boolean;
  locked?: boolean;
}

export const TOWER_FORM_FIELDS: Record<TowerFormKey, { title: string; fields: TowerFormFieldDef[] }> = {
  tower: {
    title: "Tower",
    fields: [
      { key: "towerNo", defaultLabel: "Tower No", defaultRequired: true, locked: true },
      { key: "towerType", defaultLabel: "Tower Type", defaultRequired: false },
      { key: "section", defaultLabel: "Section", defaultRequired: false },
      { key: "location", defaultLabel: "Location", defaultRequired: false },
      { key: "latitude", defaultLabel: "Latitude", defaultRequired: false },
      { key: "longitude", defaultLabel: "Longitude", defaultRequired: false },
      { key: "contractor", defaultLabel: "Contractor", defaultRequired: false },
      { key: "spanToNextM", defaultLabel: "Span to next tower (m)", defaultRequired: false },
    ],
  },
  update: {
    title: "Progress update",
    fields: [
      { key: "progressDate", defaultLabel: "Progress date", defaultRequired: true, locked: true },
      { key: "status", defaultLabel: "Status", defaultRequired: true, locked: true },
      { key: "quantityM", defaultLabel: "Length completed (m)", defaultRequired: false, locked: true },
      { key: "reason", defaultLabel: "Reason", defaultRequired: false, locked: true },
      { key: "remarks", defaultLabel: "Remarks", defaultRequired: false },
    ],
  },
};

export interface TowerFieldSetting {
  visible: boolean;
  required: boolean;
  label: string;
}

/** Stored overrides per form and field; anything absent falls back to the defaults above. */
export type TowerFieldControl = Record<TowerFormKey, Record<string, Partial<TowerFieldSetting>>>;

/** A field's effective setting. Locked fields keep their visibility and requirement. */
export function towerFieldSetting(
  control: Partial<TowerFieldControl> | undefined,
  form: TowerFormKey,
  key: string,
): TowerFieldSetting {
  const definition = TOWER_FORM_FIELDS[form].fields.find((field) => field.key === key);
  const base: TowerFieldSetting = {
    visible: true,
    required: definition?.defaultRequired ?? false,
    label: definition?.defaultLabel ?? key,
  };
  const override = control?.[form]?.[key];
  if (!override) return base;
  const label = typeof override.label === "string" && override.label.trim() ? override.label.trim() : base.label;
  if (definition?.locked) return { ...base, label };
  const visible = typeof override.visible === "boolean" ? override.visible : base.visible;
  return {
    visible,
    // A hidden field cannot be required: nobody could fill it in.
    required: visible && (typeof override.required === "boolean" ? override.required : base.required),
    label,
  };
}

/* ── Settings ───────────────────────────────────────────────────────────────────────────────── */

export interface TowerProgressSettings {
  evidenceEnforcement: EvidenceEnforcementMode;
  /** Require a GPS fix alongside the photographs. */
  requireGps: boolean;
  /** Route completions through the verification queue before they count as Approved. */
  requireVerification: boolean;
  /** Only verified photographs may appear in client-facing reports. */
  clientReportsRequireApprovedPhotos: boolean;
  /** Days an activity may sit in a non-complete status before the Delayed report picks it up. */
  delayThresholdDays: number;
  /** Per-activity contribution to a tower's overall progress; the enabled ones must total 100. */
  activityWeights: Record<TowerActivity, number>;
  /** Company name burnt into the report photograph caption. */
  watermarkOrganisation: string;
  /** The project's activities, in order, switched-off ones included. */
  activities: TowerActivityConfig[];
  /** The project's own fields on every tower. */
  towerFields: TowerCustomFieldDef[];
  /** Labels, visibility and requirement of the built-in form fields. */
  fieldControl: TowerFieldControl;
  updatedAt?: unknown;
  updatedBy?: string;
  updatedByName?: string;
}

/**
 * Default weights of the standard activities.
 *
 * These are not invented: they are the weights that reproduce the specification's own worked
 * example exactly, with in-progress work credited at half weight —
 *
 *   T-01  all seven complete                                     → 100%
 *   T-02  through erection complete, stringing + OPGW in progress →  85%
 *   T-03  through structure complete, erection in progress        →  65%
 *   T-04  survey complete only                                    →  15%
 *
 * Solving those four cases pinned survey at 15, erection at 10, the ROW→structure band at 45 and the
 * stringing+OPGW band at 30. Since structure was folded into erection (2026-12-01) its 10 sits on
 * erection, so the first, second and fourth cases still hold; the third no longer exists as a state.
 * They are editable per project because the balance shifts with voltage class and terrain; anything
 * summing to 100 is valid. An activity a project adds starts at 0.
 */
export const DEFAULT_ACTIVITY_WEIGHTS: Record<TowerActivity, number> = {
  survey: 15,
  row: 10,
  foundation: 25,
  erection: 20,
  stringing: 20,
  opgw: 10,
};

export const DEFAULT_TOWER_PROGRESS_SETTINGS: TowerProgressSettings = {
  evidenceEnforcement: "block",
  requireGps: false,
  requireVerification: true,
  clientReportsRequireApprovedPhotos: true,
  delayThresholdDays: 7,
  activityWeights: { ...DEFAULT_ACTIVITY_WEIGHTS },
  watermarkOrganisation: "SIDHARTHA ENGINEERING LIMITED",
  activities: defaultTowerActivityConfig(),
  towerFields: [],
  fieldControl: { tower: {}, update: {} },
};

const finiteNumber = (value: unknown): number | undefined => {
  if (value === null || value === undefined || value === "") return undefined;
  const parsed = typeof value === "number" ? value : Number(String(value).replace(/,/g, "").trim());
  return Number.isFinite(parsed) ? parsed : undefined;
};

const plainText = (value: unknown, max = 120): string => String(value ?? "").trim().slice(0, max);

const CONFIG_KEY_PATTERN = /^[a-z0-9-]{1,64}$/;

/** Tolerant read of stored custom-field definitions: malformed entries are dropped, ids deduplicated. */
export function readCustomFieldDefs(raw: unknown): TowerCustomFieldDef[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const result: TowerCustomFieldDef[] = [];
  for (const entry of raw) {
    const stored = (entry ?? {}) as Record<string, unknown>;
    const id = plainText(stored.id, 64);
    if (!CONFIG_KEY_PATTERN.test(id) || seen.has(id)) continue;
    seen.add(id);
    const type = TOWER_CUSTOM_FIELD_TYPES.includes(stored.type as TowerCustomFieldType)
      ? (stored.type as TowerCustomFieldType)
      : "text";
    const options = Array.isArray(stored.options)
      ? Array.from(new Set(stored.options.map((option) => plainText(option, 80)).filter(Boolean)))
      : [];
    const unit = plainText(stored.unit, 16);
    result.push({
      id,
      label: plainText(stored.label) || "Untitled field",
      type,
      options,
      ...(unit ? { unit } : {}),
      required: stored.required === true,
      enabled: stored.enabled !== false,
      showInRegister: stored.showInRegister === true,
    });
  }
  return result;
}

/** Tolerant read of a project's stored activity list. Missing or empty → the standard six. */
export function readActivityConfig(raw: unknown): TowerActivityConfig[] {
  if (!Array.isArray(raw) || raw.length === 0) return defaultTowerActivityConfig();
  const builtIns = new Map(DEFAULT_TOWER_ACTIVITY_CONFIG.map((activity) => [activity.key, activity]));
  const seen = new Set<string>();
  const result: TowerActivityConfig[] = [];
  for (const entry of raw) {
    const stored = (entry ?? {}) as Record<string, unknown>;
    const key = plainText(stored.key, 64);
    // `structure` was retired into erection and must not come back through a stale document.
    if (!CONFIG_KEY_PATTERN.test(key) || key === "structure" || seen.has(key)) continue;
    seen.add(key);
    const builtIn = builtIns.get(key);
    const slots: TowerPhotoSlot[] = [];
    const seenKinds = new Set<string>();
    if (Array.isArray(stored.photoSlots)) {
      for (const rawSlot of stored.photoSlots) {
        const slotEntry = (rawSlot ?? {}) as Record<string, unknown>;
        const kind = plainText(slotEntry.kind, 80);
        if (!isTowerPhotoKind(kind) || seenKinds.has(kind)) continue;
        seenKinds.add(kind);
        slots.push({
          kind,
          label: plainText(slotEntry.label) || BUILT_IN_PHOTO_KIND_LABELS[kind] || "Photograph",
          required: slotEntry.required === true,
        });
      }
    } else if (builtIn) {
      builtIn.photoSlots.forEach((entrySlot) => slots.push({ ...entrySlot }));
    } else {
      slots.push({ kind: "other", label: BUILT_IN_PHOTO_KIND_LABELS.other, required: false });
    }
    const label = plainText(stored.label) || builtIn?.label || "Untitled activity";
    result.push({
      key,
      label,
      shortLabel: plainText(stored.shortLabel, 40) || builtIn?.shortLabel || label,
      measure:
        stored.measure === "span" || stored.measure === "tower"
          ? stored.measure
          : builtIn?.measure ?? "tower",
      enabled: stored.enabled !== false,
      accent: isAccent(stored.accent) ? stored.accent : builtIn?.accent ?? "orange",
      photoSlots: slots,
      fields: readCustomFieldDefs(stored.fields),
    });
  }
  return result.some((activity) => activity.enabled) ? result : defaultTowerActivityConfig();
}

function readFieldControl(raw: unknown): TowerFieldControl {
  const stored = (raw ?? {}) as Record<string, unknown>;
  const readForm = (form: TowerFormKey) => {
    const entries = (stored[form] ?? {}) as Record<string, unknown>;
    const result: Record<string, Partial<TowerFieldSetting>> = {};
    for (const field of TOWER_FORM_FIELDS[form].fields) {
      const entry = entries[field.key] as Record<string, unknown> | undefined;
      if (!entry || typeof entry !== "object") continue;
      const override: Partial<TowerFieldSetting> = {};
      if (typeof entry.visible === "boolean") override.visible = entry.visible;
      if (typeof entry.required === "boolean") override.required = entry.required;
      if (typeof entry.label === "string" && entry.label.trim()) override.label = plainText(entry.label);
      result[field.key] = override;
    }
    return result;
  };
  return { tower: readForm("tower"), update: readForm("update") };
}

/** Tolerant read of a stored settings document, so a project configured before a field existed —
 *  or one with a hand-edited document — still resolves to a complete, usable configuration. */
export function resolveTowerProgressSettings(raw: unknown): TowerProgressSettings {
  const stored = (raw ?? {}) as Partial<TowerProgressSettings> & Record<string, unknown>;
  const activities = readActivityConfig(stored.activities);
  const storedWeights = (stored.activityWeights ?? {}) as Record<string, unknown>;
  const weights: Record<TowerActivity, number> = {};
  activities.forEach((activity) => {
    const weight = finiteNumber(storedWeights[activity.key]);
    weights[activity.key] =
      weight !== undefined && weight >= 0 ? weight : DEFAULT_ACTIVITY_WEIGHTS[activity.key] ?? 0;
  });
  // A project configured while structure was its own activity still carries its weight. Erection
  // absorbed the activity, so it absorbs the weight too and the total stays at 100. Saving the
  // settings deletes the stored key, so this only ever happens once per project.
  // (Only when erection's own weight is stored: the default erection weight already includes it.)
  const legacyStructureWeight = finiteNumber(storedWeights.structure);
  if (
    legacyStructureWeight !== undefined &&
    legacyStructureWeight > 0 &&
    weights.erection !== undefined &&
    finiteNumber(storedWeights.erection) !== undefined
  ) {
    weights.erection += legacyStructureWeight;
  }
  const delay = finiteNumber(stored.delayThresholdDays);
  return {
    evidenceEnforcement: EVIDENCE_ENFORCEMENT_MODES.includes(
      stored.evidenceEnforcement as EvidenceEnforcementMode,
    )
      ? (stored.evidenceEnforcement as EvidenceEnforcementMode)
      : DEFAULT_TOWER_PROGRESS_SETTINGS.evidenceEnforcement,
    requireGps:
      typeof stored.requireGps === "boolean"
        ? stored.requireGps
        : DEFAULT_TOWER_PROGRESS_SETTINGS.requireGps,
    requireVerification:
      typeof stored.requireVerification === "boolean"
        ? stored.requireVerification
        : DEFAULT_TOWER_PROGRESS_SETTINGS.requireVerification,
    clientReportsRequireApprovedPhotos:
      typeof stored.clientReportsRequireApprovedPhotos === "boolean"
        ? stored.clientReportsRequireApprovedPhotos
        : DEFAULT_TOWER_PROGRESS_SETTINGS.clientReportsRequireApprovedPhotos,
    delayThresholdDays:
      delay !== undefined && delay > 0
        ? Math.round(delay)
        : DEFAULT_TOWER_PROGRESS_SETTINGS.delayThresholdDays,
    activityWeights: weights,
    watermarkOrganisation:
      String(stored.watermarkOrganisation ?? "").trim() ||
      DEFAULT_TOWER_PROGRESS_SETTINGS.watermarkOrganisation,
    activities,
    towerFields: readCustomFieldDefs(stored.towerFields),
    fieldControl: readFieldControl(stored.fieldControl),
    updatedAt: stored.updatedAt,
    updatedBy: stored.updatedBy as string | undefined,
    updatedByName: stored.updatedByName as string | undefined,
  };
}

/**
 * The configuration part of the settings as plain data for Firestore: no `undefined` anywhere (the
 * SDK rejects it, nested or not), arrays and maps copied.
 */
export function serialiseTowerConfig(
  settings: Pick<TowerProgressSettings, "activities" | "towerFields" | "fieldControl">,
): Pick<TowerProgressSettings, "activities" | "towerFields" | "fieldControl"> {
  return JSON.parse(
    JSON.stringify({
      activities: settings.activities,
      towerFields: settings.towerFields,
      fieldControl: settings.fieldControl,
    }),
  );
}

export interface SettingsValidationError {
  /** A settings key, an activity key, or a custom field id. */
  field: string;
  message: string;
}

function validateFieldDefs(
  fields: readonly TowerCustomFieldDef[],
  where: string,
  errors: SettingsValidationError[],
) {
  const labels = new Set<string>();
  for (const field of fields) {
    const label = field.label.trim();
    if (!label) {
      errors.push({ field: field.id, message: `A field in ${where} has no name.` });
      continue;
    }
    const folded = label.toLowerCase();
    if (labels.has(folded)) {
      errors.push({ field: field.id, message: `${where} has two fields called “${label}”.` });
    }
    labels.add(folded);
    if (field.type === "select" && field.options.length === 0) {
      errors.push({ field: field.id, message: `“${label}” in ${where} is a drop-down with no choices.` });
    }
  }
}

export function validateTowerProgressSettings(
  settings: TowerProgressSettings,
): SettingsValidationError[] {
  const errors: SettingsValidationError[] = [];
  const activities = settings.activities?.length ? settings.activities : defaultTowerActivityConfig();
  const enabled = activities.filter((activity) => activity.enabled);

  if (!enabled.length) {
    errors.push({ field: "activities", message: "Keep at least one activity switched on." });
  }
  const labels = new Set<string>();
  activities.forEach((activity) => {
    const label = activity.label.trim();
    if (!label) {
      errors.push({ field: activity.key, message: "Every activity needs a name." });
      return;
    }
    if (labels.has(label.toLowerCase())) {
      errors.push({ field: activity.key, message: `Two activities are called “${label}”.` });
    }
    labels.add(label.toLowerCase());
    if (activity.photoSlots.some((entry) => !entry.label.trim())) {
      errors.push({ field: activity.key, message: `A photograph slot on ${label} has no name.` });
    }
    validateFieldDefs(activity.fields, label, errors);
  });
  validateFieldDefs(settings.towerFields ?? [], "Tower fields", errors);

  enabled.forEach((activity) => {
    const weight = settings.activityWeights[activity.key];
    if (!Number.isFinite(weight) || weight < 0) {
      errors.push({ field: activity.key, message: `${activity.label} weight must be zero or more.` });
    }
  });
  const total = enabled.reduce(
    (sum, activity) => sum + (Number(settings.activityWeights[activity.key]) || 0),
    0,
  );
  // Rounded before comparing so 33.33 × 3 does not read as invalid.
  if (enabled.length && Math.round(total * 100) / 100 !== 100) {
    errors.push({
      field: "activityWeights",
      message: `Activity weights must total 100. They currently total ${Math.round(total * 100) / 100}.`,
    });
  }
  if (!Number.isFinite(settings.delayThresholdDays) || settings.delayThresholdDays < 1) {
    errors.push({ field: "delayThresholdDays", message: "The delay threshold must be at least one day." });
  }
  if (!settings.watermarkOrganisation.trim()) {
    errors.push({ field: "watermarkOrganisation", message: "The report watermark needs an organisation name." });
  }
  return errors;
}

/* ── Custom field values ────────────────────────────────────────────────────────────────────── */

/** Tolerant read of stored custom-field values: primitives only, empty strings dropped. */
export function readCustomFieldValues(raw: unknown): TowerCustomFieldValues {
  const stored = (raw ?? {}) as Record<string, unknown>;
  const result: TowerCustomFieldValues = {};
  if (typeof stored !== "object" || Array.isArray(stored)) return result;
  for (const [id, value] of Object.entries(stored)) {
    if (typeof value === "string") {
      if (value.trim()) result[id] = value;
    } else if (typeof value === "number") {
      if (Number.isFinite(value)) result[id] = value;
    } else if (typeof value === "boolean") {
      result[id] = value;
    }
  }
  return result;
}

const isBlankValue = (value: TowerCustomFieldValue | undefined | null): boolean =>
  value === undefined || value === null || (typeof value === "string" && !value.trim());

/**
 * Turns whatever was typed, pasted or imported into a field's stored value — a number for a number
 * field, `YYYY-MM-DD` for a date, the matching choice for a drop-down, true/false for Yes / No.
 * Returns undefined for a blank, and `{ error }` for something that cannot be read as the field's type.
 */
export function parseCustomFieldInput(
  field: Pick<TowerCustomFieldDef, "type" | "options" | "label">,
  input: unknown,
): TowerCustomFieldValue | undefined | { error: string } {
  if (input === undefined || input === null) return undefined;
  if (typeof input === "boolean") {
    return field.type === "checkbox" ? input : input ? "Yes" : "No";
  }
  const text = String(input).trim();
  if (!text) return undefined;
  switch (field.type) {
    case "number": {
      const parsed = finiteNumber(text);
      return parsed === undefined ? { error: `${field.label} must be a number.` } : parsed;
    }
    case "checkbox": {
      const folded = text.toLowerCase();
      if (["yes", "y", "true", "1", "✓"].includes(folded)) return true;
      if (["no", "n", "false", "0"].includes(folded)) return false;
      return { error: `${field.label} must be Yes or No.` };
    }
    case "date": {
      const key = parseFlexibleDateKey(text);
      return key ?? { error: `${field.label} must be a date (DD-MM-YYYY).` };
    }
    case "select": {
      const match = field.options.find((option) => option.toLowerCase() === text.toLowerCase());
      return match ?? { error: `${field.label} must be one of: ${field.options.join(", ")}.` };
    }
    default:
      return text.slice(0, field.type === "textarea" ? 2000 : 300);
  }
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** Reads `2026-08-10`, `10-08-2026`, `10/08/2026`, `10-Aug-2026` or an Excel serial day into a date key. */
export function parseFlexibleDateKey(text: string): string | undefined {
  const value = text.trim();
  const iso = value.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  const dmy = value.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
  const named = value.match(/^(\d{1,2})[-\s]([A-Za-z]{3})[A-Za-z]*[-\s](\d{4})$/);
  let year: number | undefined;
  let month: number | undefined;
  let day: number | undefined;
  if (iso) [year, month, day] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
  else if (dmy) [day, month, year] = [Number(dmy[1]), Number(dmy[2]), Number(dmy[3])];
  else if (named) {
    const index = MONTHS.indexOf(named[2].toLowerCase());
    if (index >= 0) [day, month, year] = [Number(named[1]), index + 1, Number(named[3])];
  } else if (/^\d{5}$/.test(value)) {
    // Excel stores dates as days since 1899-12-30.
    const date = new Date(Date.UTC(1899, 11, 30) + Number(value) * 86_400_000);
    [year, month, day] = [date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate()];
  }
  if (!year || !month || !day || month > 12 || day > 31) return undefined;
  const date = new Date(year, month - 1, day);
  if (date.getMonth() !== month - 1 || date.getDate() !== day) return undefined;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export interface CustomFieldIssue {
  fieldId: string;
  message: string;
}

/** Required and type checks for a set of values against the enabled field definitions. */
export function validateCustomFieldValues(
  fields: readonly TowerCustomFieldDef[],
  values: TowerCustomFieldValues | undefined,
): CustomFieldIssue[] {
  const issues: CustomFieldIssue[] = [];
  for (const field of fields) {
    if (!field.enabled) continue;
    const value = values?.[field.id];
    if (isBlankValue(value)) {
      if (field.required && field.type !== "checkbox") {
        issues.push({ fieldId: field.id, message: `${field.label} is required.` });
      }
      continue;
    }
    const parsed = parseCustomFieldInput(field, value);
    if (parsed && typeof parsed === "object") issues.push({ fieldId: field.id, message: parsed.error });
  }
  return issues;
}

/**
 * The values to store: every enabled field's parsed value, plus whatever is already stored for
 * fields that are switched off or no longer defined (so switching a field off loses nothing).
 */
export function cleanCustomFieldValues(
  fields: readonly TowerCustomFieldDef[],
  values: TowerCustomFieldValues | undefined,
  previous: TowerCustomFieldValues = {},
): TowerCustomFieldValues {
  const enabledIds = new Set(fields.filter((field) => field.enabled).map((field) => field.id));
  const result: TowerCustomFieldValues = {};
  for (const [id, value] of Object.entries(previous)) {
    if (!enabledIds.has(id) && !isBlankValue(value)) result[id] = value;
  }
  for (const field of fields) {
    if (!field.enabled) continue;
    const parsed = parseCustomFieldInput(field, values?.[field.id]);
    if (parsed !== undefined && !(typeof parsed === "object")) result[field.id] = parsed;
  }
  return result;
}

/** A value as text, the way screens, exports and reports show it. */
export function formatCustomFieldValue(
  field: Pick<TowerCustomFieldDef, "type" | "unit">,
  value: TowerCustomFieldValue | undefined,
): string {
  if (isBlankValue(value)) return "";
  if (field.type === "checkbox" || typeof value === "boolean") return value ? "Yes" : "No";
  if (field.type === "date" && typeof value === "string") return formatTowerDate(value);
  if (field.type === "number" && typeof value === "number") {
    const text = value.toLocaleString("en-IN", { maximumFractionDigits: 3 });
    return field.unit ? `${text} ${field.unit}` : text;
  }
  return String(value);
}

/* ── Reading stored towers ──────────────────────────────────────────────────────────────────── */

export function emptyActivityState(): TowerActivityState {
  return { status: "Not Started", photoCount: 0, approvedPhotoCount: 0, presentPhotoKinds: [] };
}

export function emptyTowerActivities(): Record<TowerActivity, TowerActivityState> {
  return TOWER_ACTIVITIES.reduce(
    (map, activity) => {
      map[activity] = emptyActivityState();
      return map;
    },
    {} as Record<TowerActivity, TowerActivityState>,
  );
}

const optionalText = (value: unknown): string | undefined => {
  const text = String(value ?? "").trim();
  return text || undefined;
};

/** Tolerant read of one stored activity state. Anything unrecognised degrades to Not Started rather
 *  than throwing, so one malformed document cannot take down a 186-tower register. */
export function readActivityState(raw: unknown): TowerActivityState {
  const stored = (raw ?? {}) as Record<string, unknown>;
  const status = TOWER_ACTIVITY_STATUSES.includes(stored.status as TowerActivityStatus)
    ? (stored.status as TowerActivityStatus)
    : "Not Started";
  const presentKinds = Array.isArray(stored.presentPhotoKinds)
    ? stored.presentPhotoKinds.filter(isTowerPhotoKind)
    : [];
  return {
    status,
    plannedStartDate: optionalText(stored.plannedStartDate),
    plannedEndDate: optionalText(stored.plannedEndDate),
    startedDate: optionalText(stored.startedDate),
    completedDate: optionalText(stored.completedDate),
    remarks: optionalText(stored.remarks),
    reason: optionalText(stored.reason),
    quantityM: finiteNumber(stored.quantityM),
    photoCount: finiteNumber(stored.photoCount) ?? 0,
    approvedPhotoCount: finiteNumber(stored.approvedPhotoCount) ?? 0,
    presentPhotoKinds: presentKinds,
    reportPhotoUrl: optionalText(stored.reportPhotoUrl),
    reportPhotoDate: optionalText(stored.reportPhotoDate),
    reportPhotoUpdateId: optionalText(stored.reportPhotoUpdateId),
    verificationState: TOWER_VERIFICATION_STATES.includes(
      stored.verificationState as TowerVerificationState,
    )
      ? (stored.verificationState as TowerVerificationState)
      : undefined,
    statusSince: optionalText(stored.statusSince),
    lastUpdatedAt: optionalText(stored.lastUpdatedAt),
    lastUpdatedByName: optionalText(stored.lastUpdatedByName),
    customFields: stored.customFields ? readCustomFieldValues(stored.customFields) : undefined,
  };
}

/**
 * Numeric ordering key for a tower number. "T-37", "T037", "AP-37/A" and "37" all sort as 37, so a
 * project can label its towers however the client's schedule does and still get a route in order.
 * Returns a large sentinel when there is no number at all, keeping such towers at the end rather
 * than silently at the front.
 */
export function parseTowerSequence(towerNo: string): number {
  const match = String(towerNo ?? "").match(/\d+/);
  return match ? Number(match[0]) : Number.MAX_SAFE_INTEGER;
}

/** Sorts by numeric sequence, then by label, so "T-37" and "T-37/A" stay adjacent and in order. */
export function compareTowers(
  a: Pick<ProjectTower, "sequence" | "towerNo">,
  b: Pick<ProjectTower, "sequence" | "towerNo">,
): number {
  if (a.sequence !== b.sequence) return a.sequence - b.sequence;
  return a.towerNo.localeCompare(b.towerNo, undefined, { numeric: true, sensitivity: "base" });
}

/** Tolerant read of a stored tower document. */
export function readTower(id: string, raw: unknown): ProjectTower {
  const stored = (raw ?? {}) as Record<string, unknown>;
  const towerNo = String(stored.towerNo ?? "").trim();
  const storedActivities = (stored.activities ?? {}) as Record<string, unknown>;
  const activities = TOWER_ACTIVITIES.reduce(
    (map, activity) => {
      map[activity] = readActivityState(storedActivities[activity]);
      return map;
    },
    {} as Record<TowerActivity, TowerActivityState>,
  );
  const sequence = finiteNumber(stored.sequence) ?? parseTowerSequence(towerNo);
  return {
    id,
    towerNo,
    towerType: optionalText(stored.towerType),
    section: optionalText(stored.section),
    location: optionalText(stored.location),
    latitude: finiteNumber(stored.latitude),
    longitude: finiteNumber(stored.longitude),
    contractor: optionalText(stored.contractor),
    spanToNextM: finiteNumber(stored.spanToNextM),
    sequence,
    customFields: readCustomFieldValues(stored.customFields),
    activities,
    overallProgressPct: finiteNumber(stored.overallProgressPct) ?? 0,
    createdAt: stored.createdAt,
    createdBy: optionalText(stored.createdBy),
    createdByName: optionalText(stored.createdByName),
    updatedAt: stored.updatedAt,
    updatedBy: optionalText(stored.updatedBy),
    updatedByName: optionalText(stored.updatedByName),
  };
}

/* ── Progress ───────────────────────────────────────────────────────────────────────────────── */

/**
 * A tower's weighted progress, rounded to a whole percent.
 *
 * Weights are normalised by their own total rather than assumed to be 100, so a project that has
 * been misconfigured — or one deliberately zeroing an activity it does not run, such as OPGW on a
 * line without a fibre scope — still reports a sane 0–100 figure.
 */
export function computeTowerProgressPct(
  tower: Pick<ProjectTower, "activities">,
  weights: Record<TowerActivity, number> = DEFAULT_ACTIVITY_WEIGHTS,
): number {
  let earned = 0;
  let available = 0;
  TOWER_ACTIVITIES.forEach((activity) => {
    const weight = Number(weights[activity]) || 0;
    if (weight <= 0) return;
    available += weight;
    earned += weight * activityStatusCredit(tower.activities[activity].status);
  });
  if (available <= 0) return 0;
  return Math.round((earned / available) * 100);
}

/** Days an activity has sat in its current status. Returns undefined when nothing is recorded. */
export function daysInCurrentStatus(
  state: Pick<TowerActivityState, "statusSince">,
  today: Date = new Date(),
): number | undefined {
  if (!state.statusSince) return undefined;
  const since = parseIsoDate(state.statusSince);
  if (!since) return undefined;
  const days = Math.floor((startOfDay(today).getTime() - since.getTime()) / 86_400_000);
  return days < 0 ? 0 : days;
}

/* ── Evidence ───────────────────────────────────────────────────────────────────────────────── */

/** Required photograph kinds an activity is still missing. */
export function missingRequiredPhotoKinds(
  activity: TowerActivity,
  presentKinds: readonly TowerPhotoKind[],
): TowerPhotoKind[] {
  const present = new Set(presentKinds);
  return activityDefinition(activity).requiredPhotoKinds.filter(
    (kind) => !present.has(kind),
  );
}

/** Whether an activity's stored state satisfies its minimum evidence set. */
export function hasCompleteEvidence(
  activity: TowerActivity,
  state: Pick<TowerActivityState, "presentPhotoKinds">,
): boolean {
  return missingRequiredPhotoKinds(activity, state.presentPhotoKinds).length === 0;
}

/**
 * Whether an activity's evidence may be shown to a client.
 *
 * Two gates: the minimum photograph set must be present, and — when the project requires it — the
 * update carrying those photographs must have been verified. A rejected photograph never reaches a
 * client report, which is the entire point of the verification step.
 */
export function isEvidenceClientReady(
  activity: TowerActivity,
  state: Pick<TowerActivityState, "presentPhotoKinds" | "verificationState">,
  settings: Pick<TowerProgressSettings, "clientReportsRequireApprovedPhotos">,
): boolean {
  if (!hasCompleteEvidence(activity, state)) return false;
  if (!settings.clientReportsRequireApprovedPhotos) return true;
  return state.verificationState === "Approved";
}

/* ── Validation ─────────────────────────────────────────────────────────────────────────────── */

export interface TowerProgressUpdateInput {
  activity: TowerActivity;
  fromStatus: TowerActivityStatus;
  toStatus: TowerActivityStatus;
  progressDate: string;
  remarks: string;
  reason: string;
  quantityM?: number;
  gps?: TowerGpsFix | null;
  /** Photograph kinds attached to this update, plus those the activity already holds. */
  photoKinds: TowerPhotoKind[];
  /** Values of the activity’s own progress fields. */
  customFields?: TowerCustomFieldValues;
}

export interface TowerProgressValidation {
  /** Conditions that must be fixed before the update can be saved. */
  errors: string[];
  /** Conditions worth telling the user about that do not stop the save. */
  warnings: string[];
  /** True when Completed was claimed without the full evidence set under `warn` enforcement — the
   *  update saves, and the tower is flagged for the No Evidence report. */
  evidenceShortfall: boolean;
}

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function parseIsoDate(value?: string): Date | null {
  if (!value || !DATE_PATTERN.test(value)) return null;
  const date = new Date(`${value}T00:00:00`);
  return Number.isNaN(date.getTime()) ? null : date;
}

function startOfDay(value: Date): Date {
  return new Date(value.getFullYear(), value.getMonth(), value.getDate());
}

export function toDateKey(value: Date): string {
  const month = String(value.getMonth() + 1).padStart(2, "0");
  const day = String(value.getDate()).padStart(2, "0");
  return `${value.getFullYear()}-${month}-${day}`;
}

/**
 * Every rule a progress update has to clear, in one place, so the update form, the import path and
 * the service layer cannot disagree about what a valid update is.
 *
 * Prerequisites are reported as warnings rather than errors on purpose. Lines really are built out
 * of order — ROW gets cleared ahead of a survey approval, a crane arrives early and a tower goes up
 * before its foundation record was closed out — and refusing those updates would push the site back
 * to recording progress outside the system, which costs far more than an out-of-order timestamp.
 */
export function validateTowerProgressUpdate(
  input: TowerProgressUpdateInput,
  options: {
    tower: Pick<ProjectTower, "activities" | "towerNo">;
    settings: Pick<TowerProgressSettings, "evidenceEnforcement" | "requireGps"> &
      Partial<Pick<TowerProgressSettings, "fieldControl">>;
    today?: Date;
  },
): TowerProgressValidation {
  const errors: string[] = [];
  const warnings: string[] = [];
  const { tower, settings } = options;
  const today = options.today ?? new Date();
  const definition = activityDefinition(input.activity);

  if (!canTransitionActivity(input.fromStatus, input.toStatus)) {
    errors.push(
      `${definition.label} cannot move from ${input.fromStatus} to ${input.toStatus}. Allowed: ${nextActivityStatuses(input.fromStatus).join(", ")}.`,
    );
  }

  const progressDate = parseIsoDate(input.progressDate);
  if (!progressDate) {
    errors.push("A valid progress date is required.");
  } else if (progressDate.getTime() > startOfDay(today).getTime()) {
    errors.push("The progress date cannot be in the future.");
  }

  if (activityStatusNeedsReason(input.toStatus) && !input.reason.trim()) {
    errors.push(`Record why ${definition.label} is ${input.toStatus.toLowerCase()} before saving.`);
  }

  if (input.toStatus === "Rejected" && !input.reason.trim()) {
    errors.push("A rejection needs a reason the site can act on.");
  }

  if (definition.measure === "span" && isActivityComplete(input.toStatus)) {
    if (input.quantityM === undefined || !Number.isFinite(input.quantityM) || input.quantityM <= 0) {
      errors.push(`${definition.label} is measured per span — record the length completed in metres.`);
    }
  }

  if (settings.requireGps && !input.gps) {
    errors.push("This project requires a GPS fix with every progress update.");
  }

  const remarks = towerFieldSetting(settings.fieldControl, "update", "remarks");
  if (remarks.required && !input.remarks.trim()) {
    errors.push(`${remarks.label} is required.`);
  }

  // The activity’s own fields (Settings › Activities).
  for (const issue of validateCustomFieldValues(definition.fields, input.customFields)) {
    errors.push(issue.message);
  }

  // Evidence is only checked at the point a completion is claimed; nobody should need four
  // photographs to say work has started.
  let evidenceShortfall = false;
  if (isActivityComplete(input.toStatus)) {
    const existing = tower.activities[input.activity]?.presentPhotoKinds ?? [];
    const combined = [...existing, ...input.photoKinds];
    const missing = missingRequiredPhotoKinds(input.activity, combined);
    if (missing.length) {
      const names = missing.map((kind) => photoKindLabel(kind)).join(", ");
      if (settings.evidenceEnforcement === "block") {
        errors.push(
          `${definition.label} cannot be completed without photographic evidence. Missing: ${names}.`,
        );
      } else {
        evidenceShortfall = true;
        warnings.push(
          `Saved without the full evidence set. ${tower.towerNo} will appear in the No Evidence report until these are uploaded: ${names}.`,
        );
      }
    }
  }

  // Out-of-order execution: a warning, never a block.
  if (definition.prerequisite && isActivityComplete(input.toStatus)) {
    const previous = tower.activities[definition.prerequisite];
    if (previous && !isActivityComplete(previous.status)) {
      warnings.push(
        `${activityDefinition(definition.prerequisite).label} is still ${previous.status.toLowerCase()} on ${tower.towerNo}. Recording ${definition.label} as complete out of sequence.`,
      );
    }
  }

  return { errors, warnings, evidenceShortfall };
}

export interface TowerValidationError {
  /** A built-in field key (`towerNo`, `latitude`, …) or a custom field id. */
  field: string;
  message: string;
}

/**
 * Tower master rules. The tower number is the only truly mandatory field, because a tower schedule
 * often arrives with numbers and locations first and GPS/type filled in after the survey walk.
 * Coordinates, when given, are checked against real bounds — a transposed lat/long pair is otherwise
 * only noticed when the map report puts the line in the sea.
 */
export function validateTowerDraft(
  draft: ProjectTowerDraft,
  existingTowerNos: readonly string[] = [],
  /** The project’s field control and tower fields; without them only the built-in rules apply. */
  config?: Partial<Pick<TowerProgressSettings, "fieldControl" | "towerFields">>,
): TowerValidationError[] {
  const errors: TowerValidationError[] = [];
  const towerNo = draft.towerNo?.trim() ?? "";
  if (!towerNo) {
    errors.push({ field: "towerNo", message: "Tower number is required." });
  } else if (towerNo.length > 40) {
    errors.push({ field: "towerNo", message: "Tower number must be 40 characters or fewer." });
  } else if (
    existingTowerNos.some((existing) => existing.trim().toLowerCase() === towerNo.toLowerCase())
  ) {
    errors.push({ field: "towerNo", message: `Tower ${towerNo} already exists in this project.` });
  }
  if (draft.latitude !== undefined) {
    if (!Number.isFinite(draft.latitude) || draft.latitude < -90 || draft.latitude > 90) {
      errors.push({ field: "latitude", message: "Latitude must be between -90 and 90." });
    }
  }
  if (draft.longitude !== undefined) {
    if (!Number.isFinite(draft.longitude) || draft.longitude < -180 || draft.longitude > 180) {
      errors.push({ field: "longitude", message: "Longitude must be between -180 and 180." });
    }
  }
  if ((draft.latitude === undefined) !== (draft.longitude === undefined)) {
    errors.push({
      field: draft.latitude === undefined ? "latitude" : "longitude",
      message: "Give both latitude and longitude, or neither.",
    });
  }
  if (draft.spanToNextM !== undefined) {
    if (!Number.isFinite(draft.spanToNextM) || draft.spanToNextM < 0) {
      errors.push({ field: "spanToNextM", message: "Span length cannot be negative." });
    } else if (draft.spanToNextM > 5000) {
      errors.push({ field: "spanToNextM", message: "Span length over 5 km looks like a unit mix-up." });
    }
  }
  if (config) {
    // Fields the project made required (Settings › Field control). Tower No is checked above.
    for (const field of TOWER_FORM_FIELDS.tower.fields) {
      if (field.key === "towerNo") continue;
      const setting = towerFieldSetting(config.fieldControl, "tower", field.key);
      if (!setting.required) continue;
      const value = draft[field.key as keyof ProjectTowerDraft];
      const blank = value === undefined || value === null || (typeof value === "string" && !value.trim());
      if (blank && !errors.some((error) => error.field === field.key)) {
        errors.push({ field: field.key, message: `${setting.label} is required.` });
      }
    }
    for (const issue of validateCustomFieldValues(config.towerFields ?? [], draft.customFields)) {
      errors.push({ field: issue.fieldId, message: issue.message });
    }
  }
  return errors;
}

/* ── Project roll-up ────────────────────────────────────────────────────────────────────────── */

export interface ActivitySummary {
  activity: TowerActivity;
  label: string;
  measure: "tower" | "span";
  /** Denominator: towers for tower activities, spans (towers − 1) for span activities. */
  total: number;
  completed: number;
  inProgress: number;
  pending: number;
  blocked: number;
  hold: number;
  underVerification: number;
  /** Completions still missing their minimum evidence set. */
  missingEvidence: number;
  completionPct: number;
  /** Metres recorded, for span activities. */
  quantityM: number;
}

export interface TowerProgressSummary {
  totalTowers: number;
  totalSpans: number;
  /** Towers with all six activities complete. */
  fullyCompletedTowers: number;
  /** Towers where at least one activity is Blocked. */
  blockedTowers: number;
  towersWithoutEvidence: number;
  overallProgressPct: number;
  activities: ActivitySummary[];
}

/**
 * The dashboard roll-up.
 *
 * Span activities are counted against spans rather than towers: on a 186-tower line there are 185
 * spans to string, and reporting stringing as "92 of 186" would understate it by a whole span every
 * time. Overall progress is the mean of the towers' own weighted progress, so it moves smoothly as
 * work advances instead of jumping when an activity finishes across the whole line.
 */
export function calculateTowerProgressSummary(
  towers: readonly ProjectTower[],
  settings: Pick<TowerProgressSettings, "activityWeights"> = DEFAULT_TOWER_PROGRESS_SETTINGS,
): TowerProgressSummary {
  const totalTowers = towers.length;
  const totalSpans = totalTowers > 0 ? totalTowers - 1 : 0;

  const activities = TOWER_ACTIVITY_LIST.map((definition) => {
    const total = definition.measure === "span" ? totalSpans : totalTowers;
    const summary: ActivitySummary = {
      activity: definition.key,
      label: definition.label,
      measure: definition.measure,
      total,
      completed: 0,
      inProgress: 0,
      pending: 0,
      blocked: 0,
      hold: 0,
      underVerification: 0,
      missingEvidence: 0,
      completionPct: 0,
      quantityM: 0,
    };
    towers.forEach((tower) => {
      const state = tower.activities[definition.key];
      summary.quantityM += state.quantityM ?? 0;
      if (isActivityComplete(state.status)) {
        summary.completed += 1;
        if (state.status === "Under Verification") summary.underVerification += 1;
        if (!hasCompleteEvidence(definition.key, state)) summary.missingEvidence += 1;
      } else if (state.status === "In Progress") {
        summary.inProgress += 1;
      } else {
        summary.pending += 1;
      }
      if (state.status === "Blocked") summary.blocked += 1;
      if (state.status === "Hold") summary.hold += 1;
    });
    // Span activities are recorded on the tower at the near end of the span, so the last tower on
    // the line carries no span of its own and its state must not count against the denominator.
    if (definition.measure === "span" && summary.completed > totalSpans) {
      summary.completed = totalSpans;
    }
    summary.completionPct = total > 0 ? Math.round((summary.completed / total) * 100) : 0;
    return summary;
  });

  const fullyCompletedTowers = towers.filter((tower) =>
    TOWER_ACTIVITIES.every((activity) => isActivityComplete(tower.activities[activity].status)),
  ).length;

  const blockedTowers = towers.filter((tower) =>
    TOWER_ACTIVITIES.some((activity) => tower.activities[activity].status === "Blocked"),
  ).length;

  const towersWithoutEvidence = towers.filter((tower) =>
    TOWER_ACTIVITIES.some(
      (activity) =>
        isActivityComplete(tower.activities[activity].status) &&
        !hasCompleteEvidence(activity, tower.activities[activity]),
    ),
  ).length;

  const overallProgressPct = totalTowers
    ? Math.round(
        towers.reduce(
          (sum, tower) => sum + computeTowerProgressPct(tower, settings.activityWeights),
          0,
        ) / totalTowers,
      )
    : 0;

  return {
    totalTowers,
    totalSpans,
    fullyCompletedTowers,
    blockedTowers,
    towersWithoutEvidence,
    overallProgressPct,
    activities,
  };
}

/* ── Formatting helpers shared by screens and reports ───────────────────────────────────────── */

/** `10-Aug-2026`, the form every progress report in this business uses. */
export function formatTowerDate(value?: string): string {
  const date = parseIsoDate(value);
  if (!date) return value?.trim() || "—";
  return date
    .toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" })
    .replace(/ /g, "-");
}

/** Metres rendered as kilometres to two decimals — how stringing and OPGW are always quoted. */
export function formatKm(metres: number): string {
  return `${(metres / 1000).toFixed(2)} KM`;
}

export function formatGps(gps?: TowerGpsFix | null): string {
  if (!gps) return "—";
  return `${gps.latitude.toFixed(4)}, ${gps.longitude.toFixed(4)}`;
}

/** ISO week number, for the weekly report's "Week 34" heading. */
export function isoWeekNumber(value: Date): number {
  const target = new Date(Date.UTC(value.getFullYear(), value.getMonth(), value.getDate()));
  const dayNumber = target.getUTCDay() || 7;
  target.setUTCDate(target.getUTCDate() + 4 - dayNumber);
  const yearStart = new Date(Date.UTC(target.getUTCFullYear(), 0, 1));
  return Math.ceil(((target.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
}

/** Monday of the week containing `value`, as a date key. Weeks run Monday–Sunday on site. */
export function weekStartKey(value: Date): string {
  const start = startOfDay(value);
  const offset = (start.getDay() + 6) % 7;
  start.setDate(start.getDate() - offset);
  return toDateKey(start);
}

/** Adds days to a date key, staying in local time so no shift crosses a day boundary. */
export function addDaysToKey(key: string, days: number): string {
  const date = parseIsoDate(key);
  if (!date) return key;
  date.setDate(date.getDate() + days);
  return toDateKey(date);
}

export { parseIsoDate, startOfDay };
