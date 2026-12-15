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
 *  2. Progress counts every activity the same (no weights since 2026-12-02, the user: "dont keep %
 *     wise, just keep it simple"): a finished activity earns its full share, a started one half.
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
 * same day, which offers its photo slots. Data recorded against it is left stored and not read.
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
  /**
   * Tower fields only: the activities (keys) whose progress update also asks for this field —
   * prefilled from the tower, and what is entered there saved back to the tower (the user,
   * 2026-12-04: "configured for which field and for which activities"). Left out when none.
   */
  activities?: string[];
  /**
   * Tower fields only: the activities whose page (and activity report) shows this field as a column
   * — Type of Foundation on the Foundation page (the user, 2026-12-04, "keep all of it customizable").
   * Never set, it reads as `activities`, so a field shows on the pages of the updates that fill it in
   * until the project picks otherwise; a list once set — even an empty one — is kept as set.
   */
  activityColumns?: string[];
}

/* ── Activity configuration ─────────────────────────────────────────────────────────────────── */

/** One photograph slot on an activity's progress form. */
export interface TowerPhotoSlot {
  kind: TowerPhotoKind;
  label: string;
  /** Needed before the activity may be marked complete (subject to the project's evidence mode). */
  required: boolean;
}

/** Which files a document slot takes: what the picker offers and what the form lets through. */
export const TOWER_DOCUMENT_ACCEPTS = ["any", "pdf", "images", "office"] as const;
export type TowerDocumentAccept = (typeof TOWER_DOCUMENT_ACCEPTS)[number];

export const TOWER_DOCUMENT_ACCEPT_LABELS: Record<TowerDocumentAccept, string> = {
  any: "Any file",
  pdf: "PDF only",
  images: "Images only",
  office: "PDF & Office",
};

const DOCUMENT_EXTENSIONS: Record<Exclude<TowerDocumentAccept, "any">, readonly string[]> = {
  pdf: ["pdf"],
  images: ["jpg", "jpeg", "png", "webp", "heic", "heif", "gif", "bmp", "tif", "tiff"],
  office: ["pdf", "doc", "docx", "xls", "xlsx", "xlsm", "csv", "ppt", "pptx", "txt", "rtf", "odt", "ods"],
};

/** The picker's `accept` attribute for a slot; undefined lets every file through. */
export function documentAcceptAttribute(accept: TowerDocumentAccept): string | undefined {
  if (accept === "any") return undefined;
  if (accept === "images") return "image/*";
  return DOCUMENT_EXTENSIONS[accept].map((extension) => `.${extension}`).join(",");
}

/** Whether a chosen file suits a slot — by its extension, or its type where a phone gives none. */
export function acceptsDocument(accept: TowerDocumentAccept, file: { name: string; type?: string }): boolean {
  if (accept === "any") return true;
  const type = (file.type ?? "").toLowerCase();
  if (accept === "images" && type.startsWith("image/")) return true;
  if (accept !== "images" && type === "application/pdf") return true;
  const dot = file.name.lastIndexOf(".");
  const extension = dot >= 0 ? file.name.slice(dot + 1).toLowerCase() : "";
  return Boolean(extension) && DOCUMENT_EXTENSIONS[accept].includes(extension);
}

/**
 * One document slot on an activity's progress form (Settings › Activities › Documents): a named
 * place for files — a ROW permission letter, the compensation receipts — that takes several files
 * with each update (the user, 2026-12-05: "upload multiple file against activity … configured here").
 */
export interface TowerDocumentSlot {
  /** Permanent, so the slot can be renamed and the files filed under it stay with it. */
  id: string;
  label: string;
  accept: TowerDocumentAccept;
  /** At least one file — with this update or an earlier one — before the activity can be completed. */
  required: boolean;
}

/**
 * The slot id of a file filed under a name the person uploading typed (an activity's "Other
 * documents", the user's choice 2026-12-05: "payment copy, row certificate, anything"). The typed
 * name is kept as the file's `slotLabel`; configured slots never take this id (theirs start "d-").
 */
export const OTHER_DOCUMENT_SLOT = "other";

/** "1.2 MB", "840 KB": a file's size for a list. */
export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "—";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`;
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
/**
 * The standard parts of a progress form an activity can hide or require, each on its own (the
 * user, 2026-12-02: "this must configure able like what fields i want where"). A part an activity
 * leaves unset follows the project: Location fix → General › Require GPS, Site photographs →
 * General › Evidence rule, Remarks → Field control. Status, progress date, the span length and the
 * Hold/Blocked reason are not optional — the register cannot do without them.
 */
export const TOWER_UPDATE_FORM_PARTS = [
  { key: "gps", label: "Location fix" },
  { key: "photos", label: "Site photographs" },
  { key: "remarks", label: "Remarks" },
] as const;
export type TowerUpdateFormPart = (typeof TOWER_UPDATE_FORM_PARTS)[number]["key"];

export const TOWER_FIELD_USES = ["hidden", "optional", "required"] as const;
export type TowerFieldUse = (typeof TOWER_FIELD_USES)[number];
export const TOWER_FIELD_USE_LABELS: Record<TowerFieldUse, string> = {
  hidden: "Hidden",
  optional: "Optional",
  required: "Required",
};

/** An activity's own choices; a part left out follows the project setting. */
export type TowerActivityFormControl = Partial<Record<TowerUpdateFormPart, TowerFieldUse>>;

const isFieldUse = (value: unknown): value is TowerFieldUse =>
  TOWER_FIELD_USES.includes(value as TowerFieldUse);

function readActivityFormControl(raw: unknown): TowerActivityFormControl {
  const stored = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const form: TowerActivityFormControl = {};
  TOWER_UPDATE_FORM_PARTS.forEach(({ key }) => {
    if (isFieldUse(stored[key])) form[key] = stored[key];
  });
  return form;
}

export interface TowerActivityConfig {
  key: TowerActivity;
  label: string;
  /** Register column heading. */
  shortLabel: string;
  /** Counted once per tower, or once per span between towers (stringing-type work, with metres). */
  measure: "tower" | "span";
  /** Switched off: hidden everywhere and left out of progress; its recorded data is kept. */
  enabled: boolean;
  /** How much of the status flow it uses: completed only, start and complete, or the full set. */
  recording: TowerRecordingMode;
  /**
   * Whether its progress form offers Hold (with a reason), whatever the recording style. Left out:
   * as the style — only Full status has Hold (`activityAllowsHold`).
   */
  allowHold?: boolean;
  /** Which standard parts its progress form shows or requires (unset = the project's setting). */
  form: TowerActivityFormControl;
  accent: TowerActivityAccent;
  photoSlots: TowerPhotoSlot[];
  /** Places for files on its progress form, each taking several (none: the form asks for no files). */
  documentSlots: TowerDocumentSlot[];
  /** Its progress form also takes files under a name the person uploading types. Left out: off. */
  otherDocuments?: boolean;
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
  /** Which statuses its progress form offers (statusesForMode / nextActivityStatuses). */
  recording: TowerRecordingMode;
  /** Whether its form offers Hold — its Hold switch, resolved (`activityAllowsHold`). */
  allowHold: boolean;
  /** Its progress form's own choices — resolve with `activityFormUse`. */
  form: TowerActivityFormControl;
  /** Its progress form's places for files (Settings › Activities › Documents). */
  documentSlots: TowerDocumentSlot[];
  /** Its progress form also takes files under a name the person uploading types. */
  otherDocuments: boolean;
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
    recording: "full",
    form: {},
    accent: "sky",
    photoSlots: [slot("survey-location", true), slot("benchmark", false), slot("other", false)],
    documentSlots: [],
    fields: [],
  },
  {
    key: "row",
    label: "ROW",
    shortLabel: "ROW",
    measure: "tower",
    enabled: true,
    recording: "full",
    form: {},
    accent: "lime",
    photoSlots: [slot("row-cleared", true), slot("row-before", false), slot("other", false)],
    documentSlots: [],
    fields: [],
  },
  {
    key: "foundation",
    label: "Foundation",
    shortLabel: "Foundation",
    measure: "tower",
    enabled: true,
    recording: "full",
    form: {},
    accent: "stone",
    photoSlots: [
      slot("excavation", true),
      slot("reinforcement", true),
      slot("concreting", true),
      slot("foundation-complete", true),
      slot("other", false),
    ],
    documentSlots: [],
    fields: [],
  },
  {
    key: "erection",
    label: "Erection",
    shortLabel: "Erection",
    measure: "tower",
    enabled: true,
    recording: "full",
    form: {},
    accent: "orange",
    photoSlots: [
      slot("erection-progress", true),
      slot("tower-complete", true),
      slot("material-assembly", false),
      slot("structure-assembled", false),
      slot("other", false),
    ],
    documentSlots: [],
    fields: [],
  },
  {
    key: "stringing",
    label: "Conductor-Stringing",
    shortLabel: "Conductor-Stringing",
    measure: "span",
    enabled: true,
    recording: "full",
    form: {},
    accent: "violet",
    photoSlots: [slot("conductor-pulling", true), slot("span-complete", true), slot("other", false)],
    documentSlots: [],
    fields: [],
  },
  {
    key: "opgw",
    label: "OPGW-Stringing",
    shortLabel: "OPGW-Stringing",
    measure: "span",
    enabled: true,
    recording: "full",
    form: {},
    accent: "fuchsia",
    photoSlots: [slot("opgw-installation", true), slot("opgw-complete", true), slot("other", false)],
    documentSlots: [],
    fields: [],
  },
];

/** A fresh copy of the standard list, safe to edit. */
export function defaultTowerActivityConfig(): TowerActivityConfig[] {
  return DEFAULT_TOWER_ACTIVITY_CONFIG.map((activity) => ({
    ...activity,
    photoSlots: activity.photoSlots.map((entry) => ({ ...entry })),
    documentSlots: activity.documentSlots.map((entry) => ({ ...entry })),
    fields: activity.fields.map((field) => ({ ...field, options: [...field.options] })),
  }));
}

/** Builds the runtime definitions from a project's configuration (switched-off ones included, last). */
export function buildActivityDefinitions(
  config: readonly TowerActivityConfig[],
): TowerActivityDefinition[] {
  let previous: TowerActivity | undefined;
  return config.map((activity) => {
    const photosOptional = activity.form?.photos === "optional" || activity.form?.photos === "hidden";
    const definition: TowerActivityDefinition = {
      key: activity.key,
      label: activity.label,
      shortLabel: activity.shortLabel || activity.label,
      measure: activity.measure,
      prerequisite: activity.enabled ? previous : undefined,
      // Photographs made optional or hidden for the activity require nothing — no block, no
      // No Evidence flag — though the slots still name any photograph that is taken.
      requiredPhotoKinds: photosOptional
        ? []
        : activity.photoSlots.filter((entry) => entry.required).map((entry) => entry.kind),
      optionalPhotoKinds: activity.photoSlots
        .filter((entry) => photosOptional || !entry.required)
        .map((entry) => entry.kind),
      accent: TOWER_ACTIVITY_ACCENTS[activity.accent] ?? TOWER_ACTIVITY_ACCENTS.orange,
      fields: activity.fields.filter((field) => field.enabled),
      enabled: activity.enabled,
      recording: activity.recording,
      allowHold: activityAllowsHold(activity),
      form: { ...activity.form },
      documentSlots: (activity.documentSlots ?? []).map((entry) => ({ ...entry })),
      otherDocuments: activity.otherDocuments === true,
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
      recording: "full",
      allowHold: true,
      form: {},
      documentSlots: [],
      otherDocuments: false,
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
  prefix: "c" | "f" | "p" | "d",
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
 * Activity statuses. Blocked and Hold are distinct on purpose: Blocked means an external dependency
 * (ROW, material, crane) is stopping work that has not usefully begun, Hold means work started and
 * was paused. There is no "Ready" (the user, 2026-12-02: "dont keep ready, just keep completed");
 * records saved with it before then read as Not Started, which earned the same nothing.
 */
export const TOWER_ACTIVITY_STATUSES = [
  "Not Started",
  "In Progress",
  "Completed",
  "Under Verification",
  "Approved",
  "Hold",
  "Blocked",
  "Rejected",
] as const;

export type TowerActivityStatus = (typeof TOWER_ACTIVITY_STATUSES)[number];

/** A stored status, tolerantly: the retired "Ready" and anything unknown read as Not Started. */
export function readActivityStatus(value: unknown): TowerActivityStatus {
  return TOWER_ACTIVITY_STATUSES.includes(value as TowerActivityStatus)
    ? (value as TowerActivityStatus)
    : "Not Started";
}

/**
 * How much of a status flow an activity uses, chosen per activity (Settings › Activities): some work
 * is simply done or not, some is worth recording when it starts and when it finishes, and some needs
 * the full set — hold, blocked, verification.
 */
export const TOWER_RECORDING_MODES = ["completeOnly", "startComplete", "full"] as const;
export type TowerRecordingMode = (typeof TOWER_RECORDING_MODES)[number];

export const TOWER_RECORDING_MODE_LABELS: Record<TowerRecordingMode, { label: string; hint: string }> = {
  completeOnly: { label: "Completed only", hint: "One step: mark it completed." },
  startComplete: { label: "Start and complete", hint: "Two steps: when it starts, and when it is completed." },
  full: {
    label: "Full status",
    hint: "In progress, hold, blocked, completed, and the verification statuses.",
  },
};

export const isRecordingMode = (value: unknown): value is TowerRecordingMode =>
  TOWER_RECORDING_MODES.includes(value as TowerRecordingMode);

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
 * The share of an activity a status earns towards a tower's progress. Every activity counts the same
 * (no weights — the user, 2026-12-02: "dont keep % wise, just keep it simple").
 *
 * Finished work earns full credit even while it waits for verification — the tower is built whether
 * or not a signature has landed. Blocked and Rejected earn nothing: a blocked ROW has produced nothing
 * usable, and rejected work has to be redone. Started work (In Progress, or paused on Hold) earns half.
 */
export function activityStatusCredit(status: TowerActivityStatus): number {
  if (isActivityComplete(status)) return 1;
  if (status === "In Progress" || status === "Hold") return 0.5;
  return 0;
}

/**
 * Which status changes each recording style allows. Status moves through explicit actions, never by
 * editing a dropdown to an arbitrary value: under the full flow a Completed activity cannot quietly
 * become Not Started, and an Approved one cannot be edited without being reopened first. The two
 * simple styles let a mistaken "started" or "completed" be taken back, as a recorded update.
 */
const TRANSITIONS: Record<TowerRecordingMode, Partial<Record<TowerActivityStatus, TowerActivityStatus[]>>> = {
  full: {
    "Not Started": ["In Progress", "Hold", "Blocked"],
    "In Progress": ["Completed", "Hold", "Blocked"],
    Completed: ["Under Verification", "Approved", "In Progress"],
    "Under Verification": ["Approved", "Rejected", "Completed"],
    Approved: ["Under Verification"],
    Hold: ["In Progress", "Blocked"],
    Blocked: ["In Progress", "Hold", "Not Started"],
    Rejected: ["In Progress"],
  },
  startComplete: {
    "Not Started": ["In Progress"],
    "In Progress": ["Completed", "Not Started"],
    Completed: ["In Progress"],
  },
  completeOnly: {
    "Not Started": ["Completed"],
    Completed: ["Not Started"],
  },
};

/**
 * Where an activity can go from a status its style does not use — one recorded under the full flow
 * before the project simplified it (on Hold, say, or Approved): straight on to the style's own steps.
 */
const FALLBACK_TRANSITIONS: Record<TowerRecordingMode, TowerActivityStatus[]> = {
  full: ["In Progress", "Completed"],
  startComplete: ["In Progress", "Completed", "Not Started"],
  completeOnly: ["Completed", "Not Started"],
};

/**
 * A simple recording style with Hold added (an activity's Hold switch — the user, 2026-12-05, "hold
 * in activities", asked: "Only a Hold switch"): Hold from where the work is not finished, and from
 * Hold back to work — or, for "Completed only", straight to Completed — or back to Not Started.
 */
const WITH_HOLD: Record<Exclude<TowerRecordingMode, "full">, Partial<Record<TowerActivityStatus, TowerActivityStatus[]>>> = {
  startComplete: {
    "Not Started": ["In Progress", "Hold"],
    "In Progress": ["Completed", "Hold", "Not Started"],
    Completed: ["In Progress"],
    Hold: ["In Progress", "Not Started"],
  },
  completeOnly: {
    "Not Started": ["Completed", "Hold"],
    Completed: ["Not Started"],
    Hold: ["Completed", "Not Started"],
  },
};

/** Whether an activity offers Hold: its own switch, or else its style — only Full status has Hold. */
export function activityAllowsHold(activity: { recording: TowerRecordingMode; allowHold?: boolean }): boolean {
  return activity.allowHold ?? activity.recording === "full";
}

/** A style's transitions with Hold added or taken out, as the activity's Hold switch says. */
function transitionsFor(
  mode: TowerRecordingMode,
  allowHold: boolean,
): Partial<Record<TowerActivityStatus, TowerActivityStatus[]>> {
  if (allowHold) return mode === "full" ? TRANSITIONS.full : WITH_HOLD[mode];
  if (mode !== "full") return TRANSITIONS[mode];
  // Full status without Hold: nothing goes to Hold; one already on it can still move on.
  return Object.fromEntries(
    Object.entries(TRANSITIONS.full).map(([from, to]) => [from, (to ?? []).filter((status) => status !== "Hold")]),
  );
}

/** The statuses a recording style uses — for its form, filters and legend — with Hold as switched. */
export function statusesForMode(mode: TowerRecordingMode, allowHold: boolean = mode === "full"): TowerActivityStatus[] {
  const transitions = transitionsFor(mode, allowHold);
  return TOWER_ACTIVITY_STATUSES.filter(
    (status) => (status in transitions && (status !== "Hold" || allowHold)),
  );
}

/**
 * The statuses worth offering in a filter or legend: those the given activities' recording styles
 * use, plus any a tower actually holds (recorded before an activity was simplified), in the
 * standard order. Defaults to every switched-on activity.
 */
export function statusesInUse(
  towers: readonly Pick<ProjectTower, "activities">[] = [],
  definitions: readonly (Pick<TowerActivityDefinition, "key" | "recording"> & { allowHold?: boolean })[] = TOWER_ACTIVITY_LIST,
): TowerActivityStatus[] {
  const used = new Set<TowerActivityStatus>();
  definitions.forEach((definition) => {
    statusesForMode(definition.recording, activityAllowsHold(definition)).forEach((status) => used.add(status));
    towers.forEach((tower) => {
      const status = tower.activities[definition.key]?.status;
      if (status) used.add(status);
    });
  });
  return TOWER_ACTIVITY_STATUSES.filter((status) => used.has(status));
}

export function nextActivityStatuses(
  from: TowerActivityStatus,
  mode: TowerRecordingMode = "full",
  /** The activity's Hold switch (`activityAllowsHold`); left out, as the style. */
  allowHold: boolean = mode === "full",
): TowerActivityStatus[] {
  const allowed = transitionsFor(mode, allowHold)[from] ?? FALLBACK_TRANSITIONS[mode];
  return allowed.filter((status) => status !== from && (status !== "Hold" || allowHold));
}

export function canTransitionActivity(
  from: TowerActivityStatus,
  to: TowerActivityStatus,
  mode: TowerRecordingMode = "full",
  allowHold: boolean = mode === "full",
): boolean {
  if (from === to) return true;
  return nextActivityStatuses(from, mode, allowHold).includes(to);
}

export const activityStatusStyles: Record<TowerActivityStatus, string> = {
  "Not Started": "bg-slate-100 text-slate-700",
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

/** A file attached to a progress update, under one of its activity's document slots. */
export interface TowerDocument {
  id: string;
  /** The document slot's id. */
  slot: string;
  /** The slot's name when the file was attached, so the file still says what it is if the slot goes. */
  slotLabel: string;
  fileName: string;
  url: string;
  storagePath: string;
  mimeType: string;
  fileSize: number;
}

/**
 * The stretch a span update was recorded as part of (Stringing › Record stretch): one entry of
 * "Loc 1 to Loc 12 completed" writes an update on every span in between, each carrying this, so the
 * stretch can be listed, verified and removed as one (`groupTowerStretches`).
 */
export interface TowerStretchRef {
  id: string;
  fromTowerId: string;
  toTowerId: string;
  fromLocationNo: string;
  toLocationNo: string;
  fromTowerNo: string;
  toTowerNo: string;
  /** Spans the stretch covers — the updates written for it, before any was removed. */
  spans: number;
}

export interface TowerProgressUpdate {
  id: string;
  towerId: string;
  /** Denormalised so the daily/weekly reports and the verification queue need no tower join. */
  towerNo: string;
  /** The tower's Location No when the update was recorded. */
  locationNo?: string;
  /**
   * Span activities: the structure the span runs to (2026-12-15, when a tower could string to several).
   * Left out — every update before then — the tower's main span.
   */
  spanToId?: string;
  /** Set on the updates a stretch entry wrote. */
  stretch?: TowerStretchRef;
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
  /** Files attached under the activity's document slots (none on updates made before they existed). */
  documents: TowerDocument[];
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
  /** Files attached under its document slots, on updates that were not rejected. */
  documentCount?: number;
  /** Document slots holding at least one of those files — what a required slot is checked against. */
  presentDocumentSlots?: string[];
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
  /**
   * The tower's position on the line — "1", "2", "12A" — which the site calls the tower by (the user,
   * 2026-12-02: "Tower Location No … we will use this as our tower mapping"). Unique within a project
   * when given; it orders the line (compareTowers) and names the ends of a stringing stretch.
   */
  locationNo?: string;
  /** Unique within a project. Displayed everywhere, so it is stored exactly as entered. */
  towerNo: string;
  towerType?: string;
  section?: string;
  location?: string;
  latitude?: number;
  longitude?: number;
  contractor?: string;
  /**
   * The length of its main span in metres — what turns "5 spans strung" into "2.8 km". With an own
   * list of spans (`spansTo`), the first one's length.
   */
  spanToNextM?: number;
  /**
   * "bay": a substation bay — where a line ends. Strings finish on it and it takes no tower work (the
   * user, 2026-12-15: "bay are already there we dont need to do with"). Left out: a tower.
   */
  kind?: "bay";
  /**
   * The structures it strings to, each with its span length (2026-12-15: "from a single tower we can
   * take to multiple tower like from the 15 to 16 and 17"). Never set: the next structure on the line,
   * at `spanToNextM` — none from a bay or from the last. The first is its main span, recorded in its own
   * activity state; any others are its branches (`branchActivities`). See `buildTowerSpans`.
   */
  spansTo?: TowerSpanLink[];
  /** The span-activity states of its branch spans, by the structure each runs to. */
  branchActivities?: Record<string, Partial<Record<TowerActivity, TowerActivityState>>>;
  /**
   * The tower's place on the line (after Location No order). The number in its tower number — or,
   * once a whole schedule is imported, its row in that file (the user, 2026-12-14: "it should be as
   * i upload"), with towers added later after the last one (`sequencesForNewTowers`).
   */
  sequence: number;
  /** Values of the project’s own tower fields (Settings › Tower fields), by field id. */
  customFields: TowerCustomFieldValues;
  activities: Record<TowerActivity, TowerActivityState>;
  /** Denormalised roll-up (equal shares), recomputed on every progress write and on load. */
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
  | "locationNo"
  | "towerNo"
  | "towerType"
  | "section"
  | "location"
  | "latitude"
  | "longitude"
  | "contractor"
  | "spanToNextM"
> & {
  customFields?: TowerCustomFieldValues;
  /** Its place on the line; left out, the number in its tower number. */
  sequence?: number;
  kind?: "bay";
  /** Its own list of spans; left out, the next structure on the line (`ProjectTower.spansTo`). */
  spansTo?: TowerSpanLink[];
};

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
      { key: "locationNo", defaultLabel: "Tower Location No", defaultRequired: false },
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

/** The project settings an activity's unset form parts fall back to. */
export type TowerFormDefaults = Pick<TowerProgressSettings, "evidenceEnforcement" | "requireGps"> &
  Partial<Pick<TowerProgressSettings, "fieldControl">>;

/** What the project itself asks of a form part — an activity's "As project" choice. */
export function projectFormUse(part: TowerUpdateFormPart, settings: TowerFormDefaults): TowerFieldUse {
  if (part === "gps") return settings.requireGps ? "required" : "optional";
  if (part === "photos") return settings.evidenceEnforcement === "block" ? "required" : "optional";
  const remarks = towerFieldSetting(settings.fieldControl, "update", "remarks");
  return !remarks.visible ? "hidden" : remarks.required ? "required" : "optional";
}

/**
 * Whether an activity's progress form shows a part, and whether it must be filled: the activity's
 * own choice, else the project's. For photographs, "required" means the slots marked required must
 * be there before completion; the project's `warn` rule reads as optional here, though it still
 * flags the tower until they arrive.
 */
export function activityFormUse(
  activity: TowerActivity | Pick<TowerActivityDefinition, "form">,
  part: TowerUpdateFormPart,
  settings: TowerFormDefaults,
): TowerFieldUse {
  const definition = typeof activity === "string" ? activityDefinition(activity) : activity;
  return definition.form?.[part] ?? projectFormUse(part, settings);
}

/* ── Settings ───────────────────────────────────────────────────────────────────────────────── */

export interface TowerProgressSettings {
  evidenceEnforcement: EvidenceEnforcementMode;
  /** Require a GPS fix alongside the photographs. */
  requireGps: boolean;
  /**
   * Route completions through the verification queue before they count as Approved. Always false
   * since verification was dropped (the user, 2026-12-04: the Verify page "is not required") —
   * every update is recorded as approved. Kept so stored documents and callers still read.
   */
  requireVerification: boolean;
  /** Only verified photographs may appear in client-facing reports. Always false, as above. */
  clientReportsRequireApprovedPhotos: boolean;
  /** Days an activity may sit in a non-complete status before the Delayed report picks it up. */
  delayThresholdDays: number;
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

export const DEFAULT_TOWER_PROGRESS_SETTINGS: TowerProgressSettings = {
  evidenceEnforcement: "block",
  requireGps: false,
  requireVerification: false,
  clientReportsRequireApprovedPhotos: false,
  delayThresholdDays: 7,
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
    const activityKeys = (list: unknown[]) =>
      Array.from(new Set(list.map((key) => plainText(key, 64)).filter((key) => CONFIG_KEY_PATTERN.test(key))));
    const activities = Array.isArray(stored.activities) ? activityKeys(stored.activities) : [];
    // Never set: the pages of the updates that fill the field in. Set: as set, even when empty.
    const activityColumns = Array.isArray(stored.activityColumns)
      ? activityKeys(stored.activityColumns)
      : activities.length
        ? [...activities]
        : undefined;
    result.push({
      id,
      label: plainText(stored.label) || "Untitled field",
      type,
      options,
      ...(unit ? { unit } : {}),
      required: stored.required === true,
      enabled: stored.enabled !== false,
      showInRegister: stored.showInRegister === true,
      ...(activities.length ? { activities } : {}),
      ...(activityColumns ? { activityColumns } : {}),
    });
  }
  return result;
}

/**
 * The tower fields an activity's progress update asks for (Settings › Tower fields › "Ask on
 * progress update of"): switched on and naming the activity, in the settings' order.
 */
export function towerFieldsForActivity(
  fields: readonly TowerCustomFieldDef[],
  activity: string,
): TowerCustomFieldDef[] {
  return fields.filter((field) => field.enabled && (field.activities ?? []).includes(activity));
}

/**
 * The tower fields an activity's page and its activity report show as columns (Settings › Tower
 * fields › "Column on page of"): switched on and naming the activity, in the settings' order.
 */
export function towerFieldsOnActivityPage(
  fields: readonly TowerCustomFieldDef[],
  activity: string,
): TowerCustomFieldDef[] {
  return fields.filter((field) => field.enabled && (field.activityColumns ?? []).includes(activity));
}

/**
 * A tower field filled in during an activity's progress update rather than when the tower is added
 * — a foundation type is known once the foundation is cast, not when the tower schedule is entered
 * (the user, 2026-12-04). Add towers, paste and the import template leave it out, and it is
 * required only on those updates.
 */
export const isActivityTowerField = (field: Pick<TowerCustomFieldDef, "activities">): boolean =>
  (field.activities ?? []).length > 0;

/** The switched-on tower fields asked when a tower is added (Add towers, paste, import template). */
export function towerFieldsAtEntry(fields: readonly TowerCustomFieldDef[]): TowerCustomFieldDef[] {
  return fields.filter((field) => field.enabled && !isActivityTowerField(field));
}

/**
 * The tower fields a tower record (added, edited or imported) is checked against: all of them for
 * what is typed, but an activity's field is never required there — its update requires it.
 */
export function towerFieldsForRecord(fields: readonly TowerCustomFieldDef[]): TowerCustomFieldDef[] {
  return fields.map((field) => (isActivityTowerField(field) && field.required ? { ...field, required: false } : field));
}

/** Tolerant read of an activity's stored document slots: malformed entries dropped, ids deduplicated. */
export function readDocumentSlots(raw: unknown): TowerDocumentSlot[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const slots: TowerDocumentSlot[] = [];
  for (const entry of raw) {
    const stored = (entry ?? {}) as Record<string, unknown>;
    const id = plainText(stored.id, 64);
    if (!CONFIG_KEY_PATTERN.test(id) || id === OTHER_DOCUMENT_SLOT || seen.has(id)) continue;
    seen.add(id);
    slots.push({
      id,
      label: plainText(stored.label) || "Documents",
      accept: TOWER_DOCUMENT_ACCEPTS.includes(stored.accept as TowerDocumentAccept)
        ? (stored.accept as TowerDocumentAccept)
        : "any",
      required: stored.required === true,
    });
  }
  return slots;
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
      recording: isRecordingMode(stored.recording) ? stored.recording : builtIn?.recording ?? "full",
      ...(typeof stored.allowHold === "boolean" ? { allowHold: stored.allowHold } : {}),
      form: readActivityFormControl(stored.form),
      accent: isAccent(stored.accent) ? stored.accent : builtIn?.accent ?? "orange",
      photoSlots: slots,
      documentSlots: readDocumentSlots(stored.documentSlots),
      ...(stored.otherDocuments === true ? { otherDocuments: true } : {}),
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
    // Verification was dropped (2026-12-04): whatever a project once stored, nothing waits for it.
    requireVerification: false,
    clientReportsRequireApprovedPhotos: false,
    delayThresholdDays:
      delay !== undefined && delay > 0
        ? Math.round(delay)
        : DEFAULT_TOWER_PROGRESS_SETTINGS.delayThresholdDays,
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
    const documentNames = new Set<string>();
    for (const entry of activity.documentSlots ?? []) {
      const name = entry.label.trim();
      if (!name) {
        errors.push({ field: activity.key, message: `A document on ${label} has no name.` });
        continue;
      }
      if (documentNames.has(name.toLowerCase())) {
        errors.push({ field: activity.key, message: `${label} has two documents called “${name}”.` });
      }
      documentNames.add(name.toLowerCase());
    }
    validateFieldDefs(activity.fields, label, errors);
  });
  validateFieldDefs(settings.towerFields ?? [], "Tower fields", errors);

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
  return {
    status: "Not Started",
    photoCount: 0,
    approvedPhotoCount: 0,
    presentPhotoKinds: [],
    documentCount: 0,
    presentDocumentSlots: [],
  };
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
  const status = readActivityStatus(stored.status);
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
    documentCount: finiteNumber(stored.documentCount) ?? 0,
    presentDocumentSlots: Array.isArray(stored.presentDocumentSlots)
      ? stored.presentDocumentSlots.filter(
          (entry): entry is string => typeof entry === "string" && CONFIG_KEY_PATTERN.test(entry),
        )
      : [],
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

/** Orders two Location Nos: by number, then by label, so "12" comes before "12A" and "13". */
export function compareLocationNos(a: string, b: string): number {
  const difference = parseTowerSequence(a) - parseTowerSequence(b);
  if (difference) return difference;
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
}

/**
 * The line order. Towers with a Location No come first, in location order; the rest follow by their
 * place on the line (`sequence`: the number in the tower number, or the row of an imported schedule),
 * then by label, so "T-37" and "T-37/A" stay adjacent.
 */
export function compareTowers(
  a: Pick<ProjectTower, "sequence" | "towerNo"> & { locationNo?: string },
  b: Pick<ProjectTower, "sequence" | "towerNo"> & { locationNo?: string },
): number {
  if (a.locationNo && b.locationNo) {
    const byLocation = compareLocationNos(a.locationNo, b.locationNo);
    if (byLocation) return byLocation;
  } else if (a.locationNo || b.locationNo) {
    return a.locationNo ? -1 : 1;
  }
  if (a.sequence !== b.sequence) return a.sequence - b.sequence;
  return a.towerNo.localeCompare(b.towerNo, undefined, { numeric: true, sensitivity: "base" });
}

/* ── Spans: which structure each tower strings to (2026-12-15) ─────────────────────────────── */

/** One of a tower's spans as stored: the structure it runs to, and its length when known. */
export interface TowerSpanLink {
  towerId: string;
  lengthM?: number;
}

/** A bay: where a line ends at a substation; strings finish on it, it takes no tower work. */
export const isBay = (tower: Pick<ProjectTower, "kind">): boolean => tower.kind === "bay";

/** A name that reads as a bay — "BAY-1", "Bay 2" — which an import marks as one. */
export const looksLikeBay = (name: string): boolean => /^\s*bay\b/i.test(name);

/** One span of the line: a tower to the structure it strings to. */
export interface TowerSpan {
  /** `${from}>${to}` — the same span keeps the same id. */
  id: string;
  from: ProjectTower;
  to: ProjectTower;
  lengthM?: number;
  /** The tower's first span, recorded in its own activity state; the others are its branches. */
  main: boolean;
}

/**
 * The structures a tower strings to: its own list (those that still exist), or — never set — the next
 * structure on the line, at its recorded span length. A bay strings to nothing.
 */
export function towerSpanLinks(
  tower: Pick<ProjectTower, "id" | "kind" | "spansTo" | "spanToNextM">,
  nextOnLine: Pick<ProjectTower, "id"> | undefined,
  exists: (towerId: string) => boolean,
): TowerSpanLink[] {
  if (isBay(tower)) return [];
  if (tower.spansTo) return tower.spansTo.filter((link) => link.towerId !== tower.id && exists(link.towerId));
  return nextOnLine ? [{ towerId: nextOnLine.id, ...(tower.spanToNextM ? { lengthM: tower.spanToNextM } : {}) }] : [];
}

/**
 * Every span of the line, by the line order of the tower at its near end, each tower's main span
 * first. On a straight line, one per tower but the last; a tower stringing to two (15 → 16, 15 → 17)
 * has two; a bay none.
 */
export function buildTowerSpans(towers: readonly ProjectTower[]): TowerSpan[] {
  const line = [...towers].sort(compareTowers);
  const byId = new Map(line.map((tower) => [tower.id, tower]));
  return line.flatMap((tower, index) =>
    towerSpanLinks(tower, line[index + 1], (id) => byId.has(id)).map((link, position) => ({
      id: `${tower.id}>${link.towerId}`,
      from: tower,
      to: byId.get(link.towerId) as ProjectTower,
      lengthM: link.lengthM,
      main: position === 0,
    })),
  );
}

/** A span activity's state on one span: the tower's own for its main span, the branch's otherwise. */
export function spanActivityState(
  span: Pick<TowerSpan, "from" | "to" | "main">,
  activity: TowerActivity,
): TowerActivityState {
  return span.main
    ? span.from.activities[activity] ?? emptyActivityState()
    : span.from.branchActivities?.[span.to.id]?.[activity] ?? emptyActivityState();
}

/** How far along a status is, for a forked tower's least advanced span: a block or hold first. */
const STATUS_RANK: Partial<Record<TowerActivityStatus, number>> = {
  Blocked: 0,
  Hold: 1,
  Rejected: 2,
  "Not Started": 3,
  "In Progress": 4,
  "Under Verification": 5,
  Completed: 6,
  Approved: 7,
};

/** The least advanced of several statuses — a tower stringing to two shows its laggard; none: Not Started. */
export function leastAdvancedStatus(statuses: readonly TowerActivityStatus[]): TowerActivityStatus {
  const rank = (status: TowerActivityStatus) => STATUS_RANK[status] ?? 3;
  return statuses.reduce<TowerActivityStatus | undefined>(
    (least, status) => (least === undefined || rank(status) < rank(least) ? status : least),
    undefined,
  ) ?? "Not Started";
}

/** The structures a tower's branch spans run to: its own list after the first. */
export function branchTargetIds(tower: Pick<ProjectTower, "kind" | "spansTo">): string[] {
  return isBay(tower) ? [] : (tower.spansTo ?? []).slice(1).map((link) => link.towerId);
}

/** Whether an update belongs to its tower's main span: it names no branch of it. */
export function isMainSpanUpdate(update: Pick<TowerProgressUpdate, "spanToId">, branchIds: readonly string[]): boolean {
  return !update.spanToId || !branchIds.includes(update.spanToId);
}

/**
 * Whether a project's line runs by tower number: every tower's place is the number in its name, as
 * it is until a whole schedule is imported in an order of its own. True for a project with no towers.
 */
export function lineFollowsTowerNumbers(towers: readonly Pick<ProjectTower, "towerNo" | "sequence">[]): boolean {
  return towers.every((tower) => tower.sequence === parseTowerSequence(tower.towerNo));
}

/**
 * Places for towers being added (Add towers, or a file of extra towers). On a line that runs by tower
 * number, by their numbers, so "T-37A" lands beside T-37 as it always has. On a line in a schedule's
 * own order, after its last tower, in the order given — the file decides, not the number.
 */
export function sequencesForNewTowers(
  existing: readonly Pick<ProjectTower, "towerNo" | "sequence">[],
  towerNos: readonly string[],
): number[] {
  if (lineFollowsTowerNumbers(existing)) return towerNos.map(parseTowerSequence);
  const last = existing.reduce(
    (max, tower) =>
      Number.isFinite(tower.sequence) && tower.sequence < Number.MAX_SAFE_INTEGER ? Math.max(max, tower.sequence) : max,
    0,
  );
  return towerNos.map((_, index) => last + index + 1);
}

/** A tower's own list of spans; undefined when it has none (the next on the line applies). */
function readSpanLinks(raw: unknown): TowerSpanLink[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const seen = new Set<string>();
  const links: TowerSpanLink[] = [];
  for (const entry of raw) {
    const stored = (entry ?? {}) as Record<string, unknown>;
    const towerId = typeof stored.towerId === "string" ? stored.towerId.trim() : "";
    if (!towerId || seen.has(towerId)) continue;
    seen.add(towerId);
    const length = finiteNumber(stored.lengthM);
    links.push(length !== undefined && length > 0 ? { towerId, lengthM: length } : { towerId });
  }
  return links;
}

/** Branch spans' activity states, by the structure each runs to; undefined when there are none. */
function readBranchActivities(raw: unknown): ProjectTower["branchActivities"] {
  if (!raw || typeof raw !== "object") return undefined;
  const result: NonNullable<ProjectTower["branchActivities"]> = {};
  for (const [targetId, states] of Object.entries(raw as Record<string, unknown>)) {
    if (!targetId || !states || typeof states !== "object") continue;
    const byActivity: Partial<Record<TowerActivity, TowerActivityState>> = {};
    for (const [activity, state] of Object.entries(states as Record<string, unknown>)) {
      if (CONFIG_KEY_PATTERN.test(activity)) byActivity[activity] = readActivityState(state);
    }
    if (Object.keys(byActivity).length) result[targetId] = byActivity;
  }
  return Object.keys(result).length ? result : undefined;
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
  const spansTo = readSpanLinks(stored.spansTo);
  const branchActivities = readBranchActivities(stored.branchActivities);
  return {
    id,
    ...(stored.kind === "bay" ? { kind: "bay" as const } : {}),
    ...(spansTo ? { spansTo } : {}),
    ...(branchActivities ? { branchActivities } : {}),
    locationNo: optionalText(stored.locationNo),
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
 * A tower's progress, rounded to a whole percent: each of the project's activities is an equal
 * share, earned in full when complete and half when started (activityStatusCredit). A project that
 * does not run an activity switches it off, which takes it out of the count.
 */
export function computeTowerProgressPct(tower: Pick<ProjectTower, "activities"> & { kind?: "bay" }): number {
  // A bay takes no tower work: it has no progress of its own, and the summary leaves it out.
  if (!TOWER_ACTIVITIES.length || isBay(tower)) return 0;
  const earned = TOWER_ACTIVITIES.reduce(
    (sum, activity) => sum + activityStatusCredit(tower.activities[activity]?.status ?? "Not Started"),
    0,
  );
  return Math.round((earned / TOWER_ACTIVITIES.length) * 100);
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

/** Required document slots an activity still lacks, given the slots that hold a file. */
export function missingRequiredDocumentSlots(
  definition: Pick<TowerActivityDefinition, "documentSlots">,
  presentSlots: readonly string[],
): TowerDocumentSlot[] {
  const present = new Set(presentSlots);
  return (definition.documentSlots ?? []).filter((entry) => entry.required && !present.has(entry.id));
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
  /**
   * Values of the tower fields this activity's update asks for (towerFieldsForActivity), as typed.
   * Left out, the tower's stored values are checked — what a one-click record would leave them at.
   */
  towerFields?: TowerCustomFieldValues;
  /** Document slots given a file with this update (Settings › Activities › Documents); left out, none. */
  documentSlots?: string[];
  /** Span activities: the structure the span runs to — a branch's own state is checked; left out, the main span. */
  spanToId?: string;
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
    tower: Pick<ProjectTower, "activities" | "towerNo"> &
      Partial<Pick<ProjectTower, "customFields" | "kind" | "branchActivities" | "spansTo">>;
    settings: Pick<TowerProgressSettings, "evidenceEnforcement" | "requireGps"> &
      Partial<Pick<TowerProgressSettings, "fieldControl" | "towerFields">>;
    today?: Date;
  },
  /** `anyTransition`: a stretch entry (Stringing), whose planner has already decided which spans
   *  move — a stretch records where the work stands, so a span may go straight to Completed. */
  rules: { anyTransition?: boolean } = {},
): TowerProgressValidation {
  const errors: string[] = [];
  const warnings: string[] = [];
  const { tower, settings } = options;
  const today = options.today ?? new Date();
  const definition = activityDefinition(input.activity);
  // The state this update moves on: a branch span's own, when it names one (2026-12-15).
  const onBranch =
    definition.measure === "span" &&
    input.spanToId !== undefined &&
    branchTargetIds({ kind: tower.kind, spansTo: tower.spansTo }).includes(input.spanToId);
  const current: TowerActivityState | undefined = onBranch
    ? tower.branchActivities?.[input.spanToId as string]?.[input.activity] ?? emptyActivityState()
    : tower.activities[input.activity];

  if (isBay(tower)) {
    errors.push(`${tower.towerNo} is a bay: strings finish on it, and nothing is recorded on it.`);
  }

  if (
    !rules.anyTransition &&
    !canTransitionActivity(input.fromStatus, input.toStatus, definition.recording, definition.allowHold)
  ) {
    errors.push(
      `${definition.label} cannot move from ${input.fromStatus} to ${input.toStatus}. Allowed: ${nextActivityStatuses(input.fromStatus, definition.recording, definition.allowHold).join(", ")}.`,
    );
  }

  const progressDate = parseIsoDate(input.progressDate);
  if (!progressDate) {
    errors.push("A valid progress date is required.");
  } else if (progressDate.getTime() > startOfDay(today).getTime()) {
    errors.push("The progress date cannot be in the future.");
  }

  if (activityStatusNeedsReason(input.toStatus) && !input.reason.trim()) {
    const state = input.toStatus === "Hold" ? "on hold" : input.toStatus.toLowerCase();
    errors.push(`Record why ${definition.label} is ${state} before saving.`);
  }

  if (input.toStatus === "Rejected" && !input.reason.trim()) {
    errors.push("A rejection needs a reason the site can act on.");
  }

  if (definition.measure === "span" && isActivityComplete(input.toStatus)) {
    if (input.quantityM === undefined || !Number.isFinite(input.quantityM) || input.quantityM <= 0) {
      errors.push(`${definition.label} is measured per span — record the length completed in metres.`);
    }
  }

  if (activityFormUse(definition, "gps", settings) === "required" && !input.gps) {
    errors.push(`${definition.label} needs a GPS fix with every progress update.`);
  }

  const remarks = towerFieldSetting(settings.fieldControl, "update", "remarks");
  if (activityFormUse(definition, "remarks", settings) === "required" && !input.remarks.trim()) {
    errors.push(`${remarks.label} is required.`);
  }

  // The activity’s own fields (Settings › Activities).
  for (const issue of validateCustomFieldValues(definition.fields, input.customFields)) {
    errors.push(issue.message);
  }

  // The tower fields this activity's update asks for (Settings › Tower fields). A stretch entry
  // (Stringing) covers many towers at once and does not ask them, so it is not held to them.
  if (!rules.anyTransition) {
    const towerFields = towerFieldsForActivity(settings.towerFields ?? [], input.activity);
    for (const issue of validateCustomFieldValues(towerFields, input.towerFields ?? tower.customFields)) {
      errors.push(issue.message);
    }
  }

  // Documents a slot requires are needed to complete, whatever the project's photograph rule — files
  // already attached on earlier updates count. A stretch entry (Stringing) attaches none and is not
  // held to them, as with the tower fields; the pictorial bulk planner checks them itself.
  if (!rules.anyTransition && isActivityComplete(input.toStatus)) {
    const missingDocuments = missingRequiredDocumentSlots(definition, [
      ...(current?.presentDocumentSlots ?? []),
      ...(input.documentSlots ?? []),
    ]);
    if (missingDocuments.length) {
      errors.push(
        `${definition.label} cannot be completed without its documents. Missing: ${missingDocuments
          .map((entry) => entry.label)
          .join(", ")}.`,
      );
    }
  }

  // Evidence is only checked at the point a completion is claimed; nobody should need four
  // photographs to say work has started.
  let evidenceShortfall = false;
  if (isActivityComplete(input.toStatus)) {
    const existing = current?.presentPhotoKinds ?? [];
    const combined = [...existing, ...input.photoKinds];
    const missing = missingRequiredPhotoKinds(input.activity, combined);
    if (missing.length) {
      const names = missing.map((kind) => photoKindLabel(kind)).join(", ");
      // An activity that requires its photographs blocks whatever the project rule says.
      if (definition.form.photos === "required" || settings.evidenceEnforcement === "block") {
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
  /** Location Nos already used by the project's other towers. */
  existingLocationNos: readonly string[] = [],
): TowerValidationError[] {
  const errors: TowerValidationError[] = [];
  const locationNo = draft.locationNo?.trim() ?? "";
  if (locationNo.length > 20) {
    errors.push({ field: "locationNo", message: "Location No must be 20 characters or fewer." });
  } else if (
    locationNo &&
    existingLocationNos.some((existing) => existing.trim().toLowerCase() === locationNo.toLowerCase())
  ) {
    errors.push({ field: "locationNo", message: `Location No ${locationNo} is already used by another tower.` });
  }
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
    // An activity's tower field is checked for what is typed, but required only on its update.
    for (const issue of validateCustomFieldValues(towerFieldsForRecord(config.towerFields ?? []), draft.customFields)) {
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
 * time. Overall progress is the mean of the towers' own progress, so it moves smoothly as
 * work advances instead of jumping when an activity finishes across the whole line.
 */
export function calculateTowerProgressSummary(
  allStructures: readonly ProjectTower[],
): TowerProgressSummary {
  // Bays take no tower work (2026-12-15); the spans are the line's own (buildTowerSpans), so a
  // tower stringing to two counts both, and the span into a bay counts once.
  const towers = allStructures.filter((tower) => !isBay(tower));
  const spans = buildTowerSpans(allStructures);
  const totalTowers = towers.length;
  const totalSpans = spans.length;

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
    const states =
      definition.measure === "span"
        ? spans.map((span) => spanActivityState(span, definition.key))
        : towers.map((tower) => tower.activities[definition.key] ?? emptyActivityState());
    states.forEach((state) => {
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
    // Counted over the spans themselves, so this can no longer overshoot; kept as a guard.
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
          (sum, tower) => sum + computeTowerProgressPct(tower),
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

/** How a tower is named on screen: "Loc 12 · T-37", or just the tower number without a location. */
export function towerLabel(tower: { locationNo?: string; towerNo: string }): string {
  return tower.locationNo ? `Loc ${tower.locationNo} · ${tower.towerNo}` : tower.towerNo;
}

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
