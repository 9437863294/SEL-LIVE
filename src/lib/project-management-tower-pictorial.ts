/**
 * The Pictorial tab's line model — what the dashboard's pictorial views, inspector and bulk mode read.
 *
 * Built for the user's revised mock-up (`transmission_line_tower_progress_pictorial_dashboard (1).html`,
 * 2026-12-04): stringing sections from one tension tower to the next, suspension (A/B) and tension
 * (C/D) towers drawn differently, chainage along the line, "ready for erection" and "ready for
 * stringing" fronts, holds, a timeline replay of the line as it stood at the end of any past week,
 * and bulk "mark done" across many towers.
 *
 * Everything here is derived from the register — towers, their activity states and the progress
 * updates — and nothing is invented: a span with no recorded length has no chainage after it, a tower
 * type that does not read as A–E has no category, and a replayed week is the updates up to that day
 * run through the same `recomputeActivityState` the register itself uses.
 *
 * Pure (no Firebase, no React), so it is unit-tested with `node --experimental-strip-types --test`.
 */

import {
  branchTargetIds,
  buildTowerSpans,
  emptyActivityState,
  isActivityComplete,
  isBay,
  isMainSpanUpdate,
  missingRequiredDocumentSlots,
  missingRequiredPhotoKinds,
  photoKindLabel,
  readActivityStatus,
  spanActivityState,
  towerFieldsForActivity,
  validateCustomFieldValues,
  validateTowerProgressUpdate,
  type ProjectTower,
  type TowerActivity,
  type TowerActivityDefinition,
  type TowerActivityStatus,
  type TowerProgressSettings,
  type TowerProgressUpdate,
  type TowerSpan,
} from "./project-management-tower-progress.ts";
import { recomputeActivityState } from "./project-management-tower-reports.ts";
import { lineTowers } from "./project-management-tower-stretches.ts";

/** A/B types carry the line straight through; C/D/E types are angle and dead-end (tension) towers. */
export type TowerCategory = "suspension" | "tension";

/** One tower on the line, as the pictorial views draw it at the snapshot. */
/** One of a tower's spans as the pictorial views draw it at the snapshot. */
export interface PictorialSpanView {
  span: TowerSpan;
  /** The span activities' statuses on this span at the snapshot. */
  statuses: Record<TowerActivity, TowerActivityStatus>;
  /** Both ends erected (when the project runs erection), some span activity not done, nothing held. */
  ready: boolean;
}

/** Something held on a tower: one of its activities, or one on a branch span of it (`spanTo`). */
export interface PictorialHold {
  activity: TowerActivity;
  status: TowerActivityStatus;
  reason: string;
  /** The structure a held branch span runs to; absent for the tower's own work and its main span. */
  spanTo?: ProjectTower;
}

export interface PictorialTower {
  tower: ProjectTower;
  /** Position on the line (lineTowers order: Location No first). */
  index: number;
  /** It carries no span of its own: a bay, the line's last tower, or the end of a branch. */
  last: boolean;
  /** The structure its main span runs to; undefined when it has none. */
  next?: ProjectTower;
  /** A bay: an end of the line, with no tower work (2026-12-15). */
  bay: boolean;
  /** Every span it strings to, its main span first (one on a straight line; 15 → 16 and 17: two). */
  spans: PictorialSpanView[];
  /** From the tower type (towerCategoryOf); null when the type does not say. */
  category: TowerCategory | null;
  /** How it is drawn and where sections break: the category, with the line's two ends always tension. */
  drawAs: TowerCategory;
  /** Metres from the first tower; null once a span before it has no recorded length. */
  chainageM: number | null;
  /** Every activity's status at the snapshot (the live register, or the replayed week). */
  statuses: Record<TowerActivity, TowerActivityStatus>;
  /** Activities on Hold or Blocked at the snapshot, with the reason recorded for them — a branch
   *  span's too, naming the structure it runs to (`spanTo`). */
  holds: PictorialHold[];
  /** Foundation complete (when the project runs one), erection not complete, nothing on hold. */
  readyForErection: boolean;
  /** Some span of it ready (PictorialSpanView.ready): both ends erected (when the project runs
   *  erection), a span activity on it not complete, neither end on hold. */
  readyForStringing: boolean;
  /** 1-based stringing section the tower's onward span belongs to (the last tower: its own). */
  section: number;
}

/** A stringing section: from one tension tower to the next (the boundary tower is in both). */
export interface PictorialSection {
  /** 1-based. */
  index: number;
  /** Line indexes, inclusive. */
  fromIndex: number;
  toIndex: number;
  /** The towers in it, boundary towers included, in line order. */
  towerIds: string[];
  spans: number;
  /** Σ recorded span lengths in the section. */
  knownLengthM: number;
  /** Spans in the section with no recorded length. */
  unknownSpans: number;
  /** Share strung: span metres (or spans, when no length is recorded) whose every span activity is
   *  complete, as a whole percentage; null when the project runs no span activity. */
  strungPct: number | null;
}

export interface PictorialLine {
  items: PictorialTower[];
  sections: PictorialSection[];
  /** Σ recorded span lengths along the whole line. */
  routeM: number;
  /** Spans with no recorded length. */
  unknownSpans: number;
  /** Distinct, non-blank contractors on the line's towers. */
  contractors: number;
}

/** One week of the timeline replay: Monday to Sunday, local dates. */
export interface ReplayWeek {
  /** yyyy-mm-dd of the Monday. */
  start: string;
  /** yyyy-mm-dd of the Sunday — the snapshot is the line as it stood at the end of this day. */
  end: string;
  /** "24 Nov" — the Monday, for the slider. */
  label: string;
  /** The current week: the live register, not a replay. */
  live: boolean;
}

/**
 * What bulk "mark done" would do for one activity across the selected towers. A span activity is
 * planned on every span of a ticked tower (2026-12-15): a tower stringing to several (15 → 16 and
 * 17) has an entry for each, naming the span in `spanTo`; a tower with one span names none.
 */
export interface BulkCompletionPlan {
  /** Towers (spans) that can be marked Completed at once — nothing more is required of them. */
  record: Array<{
    tower: ProjectTower;
    fromStatus: TowerActivityStatus;
    /** Span activities: the span's recorded length, which a completion carries. */
    quantityM?: number;
    spanTo?: ProjectTower;
  }>;
  /** Already complete — nothing to do. */
  alreadyDone: Array<{ tower: ProjectTower; spanTo?: ProjectTower }>;
  /** Need the progress form (a photograph, GPS, remarks, a field, a span length…), with why. */
  needsForm: Array<{ tower: ProjectTower; reason: string; spanTo?: ProjectTower }>;
  /** A bay (no work at all), or — for a span activity — a tower with no span to record on. */
  notApplicable: ProjectTower[];
}

export type { TowerActivityDefinition, TowerProgressSettings, TowerProgressUpdate };

/* ── Tower categories ───────────────────────────────────────────────────────────────────────── */

/**
 * A/B → suspension, C/D/E → tension, read from the tower type: an optional circuit letter (D or S)
 * and a type letter A–E, standing as a token of their own — "DA+0", "DD+6", "D+0", "SA", "Type B".
 * Anything else ("MA", blank) does not say, and reads as null rather than as a guess.
 */
export function towerCategoryOf(towerType?: string): TowerCategory | null {
  const text = String(towerType ?? "").toUpperCase();
  const match = /(?:^|[^A-Z])[DS]?([A-E])(?=[^A-Z]|$)/.exec(text);
  if (!match) return null;
  return match[1] === "A" || match[1] === "B" ? "suspension" : "tension";
}

/* ── The line ───────────────────────────────────────────────────────────────────────────────── */

/** A recorded span length, or undefined when none (a zero or negative length is no length). */
const spanLength = (tower: ProjectTower): number | undefined => {
  const value = tower.spanToNextM;
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;
};

const isHeld = (status: TowerActivityStatus): boolean => status === "Hold" || status === "Blocked";

/** Each activity's live status off the register (a stored "Ready" reads as Not Started). */
const liveStatuses =
  (activities: readonly TowerActivityDefinition[]) =>
  (tower: ProjectTower): Record<TowerActivity, TowerActivityStatus> =>
    Object.fromEntries(
      activities.map((definition) => [definition.key, readActivityStatus(tower.activities[definition.key]?.status)]),
    ) as Record<TowerActivity, TowerActivityStatus>;

/**
 * The line as the pictorial views draw it: towers in line order with their categories, chainage,
 * snapshot statuses, holds and readiness, cut into stringing sections at every tension tower.
 */
export function buildPictorialLine(
  towers: readonly ProjectTower[],
  options: {
    activities: readonly TowerActivityDefinition[];
    /** The snapshot: a replayed week's statuses; the live register when left out. */
    statusesOf?: (tower: ProjectTower) => Record<TowerActivity, TowerActivityStatus>;
    /** The snapshot of each span's span activities (replaySpanStatuses); the live register when left out. */
    spanStatusesOf?: (span: TowerSpan) => Record<TowerActivity, TowerActivityStatus>;
  },
): PictorialLine {
  const { activities } = options;
  const statusesOf = options.statusesOf ?? liveStatuses(activities);
  const runs = new Set(activities.map((definition) => definition.key));
  const spanKeys = activities.filter((definition) => definition.measure === "span").map((definition) => definition.key);
  const spanStatusesOf =
    options.spanStatusesOf ??
    ((span: TowerSpan) =>
      Object.fromEntries(
        spanKeys.map((key) => [key, readActivityStatus(spanActivityState(span, key).status)]),
      ) as Record<TowerActivity, TowerActivityStatus>);
  const line = lineTowers(towers);
  const lastIndex = line.length - 1;
  // The line's spans (2026-12-15: a tower may string to several, a bay ends the line).
  const allSpans = buildTowerSpans(towers);
  const spansFrom = new Map<string, TowerSpan[]>();
  allSpans.forEach((span) => spansFrom.set(span.from.id, [...(spansFrom.get(span.from.id) ?? []), span]));

  // Chainage along the strings, from the line's first structure: a branch's towers measure from the
  // tower it leaves; a structure no known span reaches has none.
  const chainageOf = new Map<string, number | null>();
  if (line.length) chainageOf.set(line[0].id, 0);
  for (const tower of line) {
    const here = chainageOf.get(tower.id);
    for (const span of spansFrom.get(tower.id) ?? []) {
      if (chainageOf.has(span.to.id)) continue;
      const length = span.lengthM && span.lengthM > 0 ? span.lengthM : undefined;
      chainageOf.set(span.to.id, here === undefined || here === null || length === undefined ? null : here + length);
    }
  }

  // First pass: what each tower is, where it stands, and what is held on it.
  const base = line.map((tower, index) => {
    const category = towerCategoryOf(tower.towerType);
    const drawAs: TowerCategory = index === 0 || index === lastIndex ? "tension" : category ?? "suspension";
    const chainageM = chainageOf.get(tower.id) ?? null;
    const statuses = statusesOf(tower);
    const holds = activities
      .filter((definition) => isHeld(statuses[definition.key] ?? "Not Started"))
      .map((definition) => ({
        activity: definition.key,
        status: statuses[definition.key],
        reason: tower.activities[definition.key]?.reason ?? "",
      }));
    return { tower, index, category, drawAs, chainageM, statuses, holds };
  });

  const complete = (statuses: Record<TowerActivity, TowerActivityStatus>, key: TowerActivity) =>
    isActivityComplete(statuses[key] ?? "Not Started");
  const erected = (entry: (typeof base)[number]) => !runs.has("erection") || complete(entry.statuses, "erection");

  const makeSection = (index: number, fromIndex: number, toIndex: number): PictorialSection => {
    let knownLengthM = 0;
    let unknownSpans = 0;
    let strungSpans = 0;
    let strungM = 0;
    for (let i = fromIndex; i < toIndex; i += 1) {
      const length = spanLength(line[i]);
      if (length === undefined) unknownSpans += 1;
      else knownLengthM += length;
      const strung = spanKeys.length > 0 && spanKeys.every((key) => complete(base[i].statuses, key));
      if (strung) {
        strungSpans += 1;
        strungM += length ?? 0;
      }
    }
    const spans = toIndex - fromIndex;
    let strungPct: number | null = null;
    if (spanKeys.length) {
      if (spans === 0) strungPct = 0;
      else if (unknownSpans === 0 && knownLengthM > 0) strungPct = Math.round((strungM / knownLengthM) * 100);
      else strungPct = Math.round((strungSpans / spans) * 100);
    }
    return {
      index,
      fromIndex,
      toIndex,
      towerIds: line.slice(fromIndex, toIndex + 1).map((tower) => tower.id),
      spans,
      knownLengthM,
      unknownSpans,
      strungPct,
    };
  };

  // Stringing sections: from one tension tower to the next. The line's ends are always tension, so
  // a line of two or more towers has at least two cuts; a single tower is one section of no spans.
  const cuts = base.filter((entry) => entry.drawAs === "tension").map((entry) => entry.index);
  const sections: PictorialSection[] = [];
  if (cuts.length === 1) sections.push(makeSection(1, cuts[0], cuts[0]));
  for (let k = 0; k < cuts.length - 1; k += 1) sections.push(makeSection(k + 1, cuts[k], cuts[k + 1]));

  /** The section a tower's onward span is in; the last tower, the last section. */
  const sectionOf = (index: number): number => {
    const found = sections.find((section) =>
      index === lastIndex ? section.toIndex === lastIndex : section.fromIndex <= index && index < section.toIndex,
    );
    return found?.index ?? 1;
  };

  const baseById = new Map(base.map((entry) => [entry.tower.id, entry]));
  // A bay needs no erection: a span into one is ready once its tower is up.
  const upAt = (entry: (typeof base)[number]) => isBay(entry.tower) || erected(entry);

  const items: PictorialTower[] = base.map((entry) => {
    const spans: PictorialSpanView[] = (spansFrom.get(entry.tower.id) ?? []).map((span) => {
      const statuses = spanStatusesOf(span);
      const far = baseById.get(span.to.id);
      return {
        span,
        statuses,
        ready:
          far !== undefined &&
          spanKeys.length > 0 &&
          upAt(entry) &&
          upAt(far) &&
          spanKeys.some((key) => !complete(statuses, key)) &&
          // Nothing held on the span itself (a branch's holds are not in its tower's statuses)…
          !spanKeys.some((key) => isHeld(statuses[key] ?? "Not Started")) &&
          // …nor on either end.
          entry.holds.length === 0 &&
          far.holds.length === 0,
      };
    });
    const main = spans[0];
    const last = main === undefined;
    const nextEntry = main ? baseById.get(main.span.to.id) : undefined;
    const readyForErection =
      !isBay(entry.tower) &&
      runs.has("erection") &&
      (!runs.has("foundation") || complete(entry.statuses, "foundation")) &&
      !complete(entry.statuses, "erection") &&
      entry.holds.length === 0;
    const readyForStringing = spans.some((view) => view.ready);
    // A branch span's holds are the tower's too (its card turns red, the On hold filter finds it),
    // each naming where the span goes; the main span's are already in the tower's own statuses.
    const branchHolds: PictorialHold[] = spans
      .filter((view) => !view.span.main)
      .flatMap((view) =>
        spanKeys
          .filter((key) => isHeld(view.statuses[key] ?? "Not Started"))
          .map((key) => ({
            activity: key,
            status: view.statuses[key],
            reason: entry.tower.branchActivities?.[view.span.to.id]?.[key]?.reason ?? "",
            spanTo: view.span.to,
          })),
      );
    return {
      tower: entry.tower,
      index: entry.index,
      last,
      next: nextEntry?.tower,
      bay: isBay(entry.tower),
      spans,
      category: entry.category,
      drawAs: entry.drawAs,
      chainageM: entry.chainageM,
      statuses: entry.statuses,
      holds: [...entry.holds, ...branchHolds],
      readyForErection,
      readyForStringing,
      section: sectionOf(entry.index),
    };
  });

  let routeM = 0;
  let unknownSpans = 0;
  allSpans.forEach((span) => {
    if (span.lengthM && span.lengthM > 0) routeM += span.lengthM;
    else unknownSpans += 1;
  });
  const contractors = new Set(
    line.map((tower) => (tower.contractor ?? "").trim().toLowerCase()).filter(Boolean),
  ).size;

  return { items, sections, routeM, unknownSpans, contractors };
}

/* ── Timeline replay ────────────────────────────────────────────────────────────────────────── */

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DATE_KEY = /^(\d{4})-(\d{2})-(\d{2})$/;

const dateKey = (date: Date): string =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;

/** A yyyy-mm-dd as a local date, or null when it is not a real day. */
const parseKey = (value: string | undefined): Date | null => {
  const match = DATE_KEY.exec(String(value ?? ""));
  if (!match) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day ? date : null;
};

const mondayOf = (date: Date): Date =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate() - ((date.getDay() + 6) % 7));

const addDays = (date: Date, days: number): Date =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);

/**
 * Monday-to-Sunday weeks from the week of the earliest recorded progress date to the week holding
 * `today`, oldest first; the last is the live register.
 */
export function replayWeeks(updates: readonly TowerProgressUpdate[], today: Date): ReplayWeek[] {
  const thisMonday = mondayOf(today);
  let earliest: Date | null = null;
  for (const update of updates) {
    const date = parseKey(update.progressDate);
    if (date && (!earliest || date < earliest)) earliest = date;
  }
  let monday = earliest && earliest < thisMonday ? mondayOf(earliest) : thisMonday;
  const weeks: ReplayWeek[] = [];
  while (monday <= thisMonday) {
    weeks.push({
      start: dateKey(monday),
      end: dateKey(addDays(monday, 6)),
      label: `${monday.getDate()} ${MONTHS[monday.getMonth()]}`,
      live: false,
    });
    monday = addDays(monday, 7);
  }
  weeks[weeks.length - 1].live = true;
  return weeks;
}

/**
 * Each tower's statuses as they stood at the end of `asOf` (yyyy-mm-dd): its updates dated up to
 * then, replayed from Not Started by the register's own rule. Updates are grouped once.
 */
export function replayStatuses(
  updates: readonly TowerProgressUpdate[],
  activities: readonly TowerActivityDefinition[],
  asOf: string,
): (tower: ProjectTower) => Record<TowerActivity, TowerActivityStatus> {
  const byTower = new Map<string, TowerProgressUpdate[]>();
  for (const update of updates) {
    if (!parseKey(update.progressDate) || update.progressDate > asOf) continue;
    const list = byTower.get(update.towerId);
    if (list) list.push(update);
    else byTower.set(update.towerId, [update]);
  }
  return (tower) => {
    // The tower's own state: its branch spans' updates are theirs (replaySpanStatuses).
    const branches = branchTargetIds(tower);
    const history = (byTower.get(tower.id) ?? []).filter((update) => isMainSpanUpdate(update, branches));
    return Object.fromEntries(
      activities.map((definition) => [
        definition.key,
        history.length
          ? recomputeActivityState(definition.key, history, emptyActivityState()).status
          : "Not Started",
      ]),
    ) as Record<TowerActivity, TowerActivityStatus>;
  };
}

/** Each span's span-activity statuses at the end of `asOf`, as replayStatuses does for towers. */
export function replaySpanStatuses(
  updates: readonly TowerProgressUpdate[],
  activities: readonly TowerActivityDefinition[],
  asOf: string,
): (span: TowerSpan) => Record<TowerActivity, TowerActivityStatus> {
  const spanKeys = activities.filter((definition) => definition.measure === "span");
  const byTower = new Map<string, TowerProgressUpdate[]>();
  for (const update of updates) {
    if (!parseKey(update.progressDate) || update.progressDate > asOf) continue;
    const list = byTower.get(update.towerId);
    if (list) list.push(update);
    else byTower.set(update.towerId, [update]);
  }
  return (span) => {
    const branches = branchTargetIds(span.from);
    const history = (byTower.get(span.from.id) ?? []).filter((update) =>
      span.main ? isMainSpanUpdate(update, branches) : update.spanToId === span.to.id,
    );
    return Object.fromEntries(
      spanKeys.map((definition) => [
        definition.key,
        history.length ? recomputeActivityState(definition.key, history, emptyActivityState()).status : "Not Started",
      ]),
    ) as Record<TowerActivity, TowerActivityStatus>;
  };
}

/* ── Bulk "mark done" ───────────────────────────────────────────────────────────────────────── */

/** A validator message as a short "Needs …" for the bulk list; anything unrecognised as it is. */
function shortReason(message: string, photos: string): string {
  if (/GPS fix/i.test(message)) return "Needs a GPS fix";
  if (/photographic evidence/i.test(message)) return photos ? `Needs photographs: ${photos}` : "Needs photographs";
  if (/measured per span/i.test(message)) return "Needs the span length";
  const required = /^(.+) is required\.$/.exec(message);
  if (required) return `Needs ${required[1]}`;
  return message;
}

/**
 * What marking one activity done across the ticked towers would do: which can be recorded at once
 * (exactly what a one-click completion would send, dated today), which are done already, which need
 * the progress form and why, and which it does not apply to — a bay, and for a span activity a tower
 * with no span. A span activity is planned span by span, branches included (15 → 17).
 */
export function planBulkCompletion(input: {
  items: readonly PictorialTower[];
  activity: TowerActivityDefinition;
  selectedIds: ReadonlySet<string>;
  settings: TowerProgressSettings;
  today: string;
}): BulkCompletionPlan {
  const { items, activity, selectedIds, settings, today } = input;
  const plan: BulkCompletionPlan = { record: [], alreadyDone: [], needsForm: [], notApplicable: [] };
  const isSpan = activity.measure === "span";
  const todayDate = parseKey(today) ?? new Date();
  const towerFields = towerFieldsForActivity(settings.towerFields ?? [], activity.key);

  for (const item of items) {
    const tower = item.tower;
    if (!selectedIds.has(tower.id)) continue;
    // A bay takes no work at all; a span activity needs a span to record on.
    if (item.bay || (isSpan && item.last)) {
      plan.notApplicable.push(tower);
      continue;
    }
    // A tower activity once; a span activity on each span — 15 → 16, then 15 → 17.
    const forked = item.spans.length > 1;
    const targets: Array<PictorialSpanView | undefined> = isSpan ? item.spans : [undefined];
    for (const view of targets) {
      const where = view && forked ? { spanTo: view.span.to } : {};
      const fromStatus = view
        ? view.statuses[activity.key] ?? "Not Started"
        : item.statuses[activity.key] ?? readActivityStatus(tower.activities[activity.key]?.status);
      if (isActivityComplete(fromStatus)) {
        plan.alreadyDone.push({ tower, ...where });
        continue;
      }

      const quantityM = view?.span.lengthM && view.span.lengthM > 0 ? view.span.lengthM : undefined;
      if (view && quantityM === undefined) {
        plan.needsForm.push({ tower, reason: "Needs the span length", ...where });
        continue;
      }
      const fieldIssue = validateCustomFieldValues(towerFields, tower.customFields)[0];
      if (fieldIssue) {
        plan.needsForm.push({ tower, reason: shortReason(fieldIssue.message, ""), ...where });
        continue;
      }

      // The span's own state — a branch keeps its documents and photographs apart from the main span.
      const state = view ? spanActivityState(view.span, activity.key) : tower.activities[activity.key];
      // Files a document slot requires can only be attached on the form.
      const missingDocuments = missingRequiredDocumentSlots(activity, state?.presentDocumentSlots ?? []);
      if (missingDocuments.length) {
        plan.needsForm.push({
          tower,
          reason: `Needs documents: ${missingDocuments.map((entry) => entry.label).join(", ")}`,
          ...where,
        });
        continue;
      }
      const check = validateTowerProgressUpdate(
        {
          activity: activity.key,
          fromStatus,
          toStatus: "Completed",
          progressDate: today,
          remarks: "",
          reason: "",
          quantityM,
          gps: null,
          photoKinds: [],
          customFields: state?.customFields,
          ...(view ? { spanToId: view.span.to.id } : {}),
        },
        { tower, settings, today: todayDate },
        { anyTransition: true },
      );
      const missingPhotos = missingRequiredPhotoKinds(activity.key, state?.presentPhotoKinds ?? [])
        .map((kind) => photoKindLabel(kind))
        .join(", ");
      if (check.errors.length) {
        plan.needsForm.push({ tower, reason: shortReason(check.errors[0], missingPhotos), ...where });
        continue;
      }
      if (check.evidenceShortfall) {
        plan.needsForm.push({
          tower,
          reason: missingPhotos ? `Needs photographs: ${missingPhotos}` : "Needs photographs",
          ...where,
        });
        continue;
      }
      plan.record.push({ tower, fromStatus, ...(quantityM === undefined ? {} : { quantityM }), ...where });
    }
  }
  return plan;
}

/* ── Formats and export ─────────────────────────────────────────────────────────────────────── */

/** Metres from the first tower as km+metres: 2485 → "2+485"; unknown → "—". */
export function formatChainage(metres: number | null): string {
  if (metres === null || !Number.isFinite(metres)) return "—";
  const whole = Math.max(0, Math.round(metres));
  return `${Math.floor(whole / 1000)}+${String(whole % 1000).padStart(3, "0")}`;
}

const CATEGORY_WORD: Record<TowerCategory, string> = { suspension: "Suspension", tension: "Tension" };

/**
 * One row per tower at the snapshot, for exportRowsToExcel. On a line that forks (2026-12-15), a
 * "Span to" column names the span each row's span activities are on, and a tower stringing to
 * several has a row for each further span right after its own: 15 → 17 under 15. A bay, and a span
 * activity with no span to be on, is left blank.
 */
export function pictorialSnapshotRows(
  items: readonly PictorialTower[],
  activities: readonly TowerActivityDefinition[],
): Array<Record<string, unknown>> {
  const labelOf = (key: TowerActivity) => activities.find((definition) => definition.key === key)?.label ?? key;
  const branching = items.some((item) => item.bay || item.spans.length > 1);
  const holdsText = (holds: readonly PictorialHold[]) =>
    holds.map((hold) => `${labelOf(hold.activity)}: ${hold.reason || hold.status}`).join("; ");
  const lengthOf = (view: PictorialSpanView | undefined) =>
    view?.span.lengthM && view.span.lengthM > 0 ? view.span.lengthM : "";

  return items.flatMap((item) => {
    const main = item.spans[0];
    const row: Record<string, unknown> = {
      "Location No": item.tower.locationNo ?? "",
      "Tower No": item.tower.towerNo,
      Type: item.tower.towerType ?? "",
      Category: item.bay ? "Bay" : item.category ? CATEGORY_WORD[item.category] : "—",
      Chainage: formatChainage(item.chainageM),
      ...(branching
        ? { "Span to": main?.span.to.towerNo ?? "", "Span (m)": lengthOf(main) }
        : { "Span to next (m)": lengthOf(main) }),
      Section: item.section,
    };
    for (const definition of activities) {
      row[definition.label] =
        item.bay || (definition.measure === "span" && !main) ? "" : item.statuses[definition.key] ?? "Not Started";
    }
    row.Holds = holdsText(item.holds.filter((hold) => !hold.spanTo));

    const branches = item.spans.slice(1).map((view) => {
      const branch: Record<string, unknown> = {
        "Location No": item.tower.locationNo ?? "",
        "Tower No": item.tower.towerNo,
        Type: "",
        Category: "",
        Chainage: "",
        "Span to": view.span.to.towerNo,
        "Span (m)": lengthOf(view),
        Section: item.section,
      };
      for (const definition of activities) {
        branch[definition.label] = definition.measure === "span" ? view.statuses[definition.key] ?? "Not Started" : "";
      }
      branch.Holds = holdsText(item.holds.filter((hold) => hold.spanTo?.id === view.span.to.id));
      return branch;
    });
    return [row, ...branches];
  });
}
