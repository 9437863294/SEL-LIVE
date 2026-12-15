/**
 * Stringing by stretch — "Loc 1 to Loc 12 is completed" — for the activities counted per span
 * (Conductor-Stringing, OPGW-Stringing, or any the project adds with "Per span").
 *
 * The user (2026-12-02): "while we add the string part we will put which location no to which
 * location is completed, create different [page] where we can manage this". A span is the stretch of
 * line between a tower and the next one in line order (compareTowers: Location No first), and it is
 * recorded on the tower at its near end — the convention the register, the roll-up and every report
 * already follow. A stretch entry therefore writes one ordinary progress update per span it covers,
 * each carrying the stretch (TowerStretchRef), so nothing downstream needs to know stretches exist,
 * and the Stringing page can still list, verify and remove a stretch as one.
 *
 * Pure: no Firestore. The writes are in project-management-tower-service.ts.
 */

import {
  TOWER_ACTIVITY_LIST,
  activityAllowsHold,
  activityDefinition,
  buildTowerSpans,
  canTransitionActivity,
  compareTowers,
  isActivityComplete,
  spanActivityState,
  statusesForMode,
  towerLabel,
  validateTowerProgressUpdate,
  type ProjectTower,
  type TowerSpan,
  type TowerActivity,
  type TowerActivityDefinition,
  type TowerActivityStatus,
  type TowerCustomFieldValues,
  type TowerGpsFix,
  type TowerProgressSettings,
  type TowerProgressUpdate,
  type TowerStretchRef,
  type TowerVerificationState,
} from "./project-management-tower-progress.ts";

/** The activities a stretch can be recorded for: those counted per span, in the project's order. */
export function spanActivities(): TowerActivityDefinition[] {
  return TOWER_ACTIVITY_LIST.filter((definition) => definition.measure === "span");
}

/** The towers in line order — the order spans run in. */
export function lineTowers(towers: readonly ProjectTower[]): ProjectTower[] {
  return [...towers].sort(compareTowers);
}

/** How a stretch end is named: "Loc 12", or the tower number when the tower has no Location No. */
export function stretchEndLabel(tower: { locationNo?: string; towerNo: string }): string {
  return tower.locationNo ? `Loc ${tower.locationNo}` : tower.towerNo;
}

/** "Loc 1 → Loc 12" for a stretch reference. */
export function stretchLabel(ref: Pick<TowerStretchRef, "fromLocationNo" | "toLocationNo" | "fromTowerNo" | "toTowerNo">): string {
  const from = ref.fromLocationNo ? `Loc ${ref.fromLocationNo}` : ref.fromTowerNo;
  const to = ref.toLocationNo ? `Loc ${ref.toLocationNo}` : ref.toTowerNo;
  return `${from} → ${to}`;
}

/**
 * The statuses a stretch can be set to under an activity's recording style: its own steps, less Not
 * Started (taking work back is done span by span, on the tower) and less the verification statuses
 * (those are the verifier's).
 */
export function stretchTargetStatuses(
  definition: Pick<TowerActivityDefinition, "recording"> & { allowHold?: boolean },
): TowerActivityStatus[] {
  return statusesForMode(definition.recording, activityAllowsHold(definition)).filter(
    (status) =>
      status !== "Not Started" &&
      status !== "Under Verification" &&
      status !== "Approved" &&
      status !== "Rejected",
  );
}

/* ── Planning ───────────────────────────────────────────────────────────────────────────────── */

export interface StretchSpanPlan {
  /** The tower at the span's near end — where the span is recorded. */
  tower: ProjectTower;
  /** The structure at the span's far end — the one it strings to. */
  nextTower: ProjectTower;
  /** The tower's main span (its own state), or one of its branches. */
  main: boolean;
  fromStatus: TowerActivityStatus;
  /** The span's length from the register, when known. */
  spanM?: number;
  /** Metres recorded with the update: the span length, or a share of the stretch length entered. */
  quantityM?: number;
  /** Why the span is left as it is; absent when an update will be written. */
  skip?: string;
}

export interface StretchPlan {
  activity: TowerActivity;
  toStatus: TowerActivityStatus;
  /** Every span between the two ends, in line order. */
  spans: StretchSpanPlan[];
  /** The spans an update will be written for. */
  writes: StretchSpanPlan[];
  /** Metres of the written spans whose length the register knows. */
  knownLengthM: number;
  /** Written spans without a length in the register. */
  unknownLengthSpans: number;
  /** Metres recorded across the written spans. */
  totalLengthM: number;
  /** Problems with the ends themselves (none chosen, wrong way round). */
  errors: string[];
}

const roundM = (metres: number) => Math.round(metres * 100) / 100;

/**
 * The spans from one structure to another along the strings (2026-12-15: the line may branch —
 * 15 → 16 → Bay-1 and 15 → 17 → Bay-2), or null when no strings lead from the first to the second.
 * On a branching line the way between two structures is one: there is no choosing.
 */
export function spanPath(towers: readonly ProjectTower[], fromTowerId: string, toTowerId: string): TowerSpan[] | null {
  if (fromTowerId === toTowerId) return null;
  const outward = new Map<string, TowerSpan[]>();
  for (const span of buildTowerSpans(towers)) {
    const list = outward.get(span.from.id);
    if (list) list.push(span);
    else outward.set(span.from.id, [span]);
  }
  const reachedBy = new Map<string, TowerSpan>();
  const queue = [fromTowerId];
  const seen = new Set(queue);
  while (queue.length && !reachedBy.has(toTowerId)) {
    const at = queue.shift() as string;
    for (const span of outward.get(at) ?? []) {
      if (seen.has(span.to.id)) continue;
      seen.add(span.to.id);
      reachedBy.set(span.to.id, span);
      queue.push(span.to.id);
    }
  }
  if (!reachedBy.has(toTowerId)) return null;
  const path: TowerSpan[] = [];
  for (let at = toTowerId; at !== fromTowerId; ) {
    const span = reachedBy.get(at) as TowerSpan;
    path.unshift(span);
    at = span.from.id;
  }
  return path;
}

/**
 * Works out what recording a stretch would do, span by span.
 *
 * A stretch records where the work stands now, so a span can go straight from Not Started to
 * Completed — the dialog's one-step-at-a-time rule is for correcting a single tower, and a stretch
 * strung end to end has no "in progress" day worth inventing. Spans already finished are left as
 * they are (a stretch never reopens work); any other move the recording style does not allow is
 * left too, with the reason. Only a completion carries metres: the roll-up adds every update's
 * metres, so an In Progress span carrying its length would count it twice.
 */
export function planTowerStretch(input: {
  towers: readonly ProjectTower[];
  activity: TowerActivity;
  fromTowerId: string;
  toTowerId: string;
  toStatus: TowerActivityStatus;
  /** The stretch's length as entered, used for spans the register has no length for. */
  enteredLengthM?: number;
}): StretchPlan {
  const definition = activityDefinition(input.activity);
  const exists = (id: string) => input.towers.some((tower) => tower.id === id);
  const empty: StretchPlan = {
    activity: input.activity,
    toStatus: input.toStatus,
    spans: [],
    writes: [],
    knownLengthM: 0,
    unknownLengthSpans: 0,
    totalLengthM: 0,
    errors: [],
  };
  if (!exists(input.fromTowerId) || !exists(input.toTowerId)) {
    return { ...empty, errors: ["Choose where the stretch starts and ends."] };
  }
  // Along the strings, branches included (spanPath), rather than down the register's order.
  const path = spanPath(input.towers, input.fromTowerId, input.toTowerId);
  if (!path) {
    return { ...empty, errors: ["The stretch must end further along the line than it starts."] };
  }

  const completing = isActivityComplete(input.toStatus);
  const spans: StretchSpanPlan[] = [];
  for (const span of path) {
    const tower = span.from;
    const fromStatus = spanActivityState(span, input.activity).status ?? "Not Started";
    const spanM = span.lengthM && span.lengthM > 0 ? span.lengthM : undefined;
    let skip: string | undefined;
    if (fromStatus === input.toStatus) {
      skip = `Already ${fromStatus}`;
    } else if (isActivityComplete(fromStatus)) {
      skip = `Already ${fromStatus.toLowerCase()}`;
    } else if (
      !completing &&
      !canTransitionActivity(fromStatus, input.toStatus, definition.recording, activityAllowsHold(definition))
    ) {
      skip = `${fromStatus} cannot move to ${input.toStatus}`;
    }
    spans.push({ tower, nextTower: span.to, main: span.main, fromStatus, spanM, skip });
  }

  const writes = spans.filter((span) => !span.skip);
  const known = writes.filter((span) => span.spanM !== undefined);
  const knownLengthM = roundM(known.reduce((sum, span) => sum + (span.spanM ?? 0), 0));
  const unknownLengthSpans = writes.length - known.length;
  if (completing) {
    // Spans with a length keep it; the rest share whatever of the entered length is left.
    const remainder =
      input.enteredLengthM !== undefined && unknownLengthSpans > 0
        ? Math.max(0, input.enteredLengthM - knownLengthM) / unknownLengthSpans
        : 0;
    writes.forEach((span) => {
      span.quantityM = span.spanM ?? (remainder > 0 ? roundM(remainder) : undefined);
    });
  }
  const totalLengthM = roundM(writes.reduce((sum, span) => sum + (span.quantityM ?? 0), 0));
  return {
    activity: input.activity,
    toStatus: input.toStatus,
    spans,
    writes,
    knownLengthM,
    unknownLengthSpans,
    totalLengthM,
    errors: [],
  };
}

/* ── Checking ───────────────────────────────────────────────────────────────────────────────── */

export interface StretchDetails {
  progressDate: string;
  remarks: string;
  reason: string;
  gps?: TowerGpsFix | null;
  /** Kinds of the photographs attached to the stretch — they count for every span in it. */
  photoKinds: string[];
  customFields?: TowerCustomFieldValues;
}

export interface StretchValidation {
  errors: string[];
  warnings: string[];
  /** Spans saved short of their photographs under the project's `warn` rule, by tower id. */
  shortfallTowerIds: string[];
}

/**
 * Runs every span through the same rules as a single update (validateTowerProgressUpdate) — date,
 * reason, metres, GPS, remarks, the activity's own fields, photographs — and folds the answers into
 * one list, each message once, with the number of spans it applies to where that helps.
 */
export function validateTowerStretch(
  plan: StretchPlan,
  details: StretchDetails,
  settings: Pick<TowerProgressSettings, "evidenceEnforcement" | "requireGps"> &
    Partial<Pick<TowerProgressSettings, "fieldControl">>,
  today: Date = new Date(),
): StretchValidation {
  const errors = [...plan.errors];
  const warnings: string[] = [];
  const shortfallTowerIds: string[] = [];
  if (plan.errors.length) return { errors, warnings, shortfallTowerIds };
  if (!plan.writes.length) {
    errors.push("Every span in this stretch is already where it would be set — nothing to record.");
    return { errors, warnings, shortfallTowerIds };
  }
  if (isActivityComplete(plan.toStatus) && plan.unknownLengthSpans > 0 && plan.totalLengthM <= plan.knownLengthM) {
    errors.push(
      `${plan.unknownLengthSpans} span${plan.unknownLengthSpans === 1 ? " has" : "s have"} no length in the register — enter the stretch's length.`,
    );
  }

  const errorCounts = new Map<string, number>();
  const warningCounts = new Map<string, number>();
  plan.writes.forEach((span) => {
    const result = validateTowerProgressUpdate(
      {
        activity: plan.activity,
        fromStatus: span.fromStatus,
        toStatus: plan.toStatus,
        progressDate: details.progressDate,
        remarks: details.remarks,
        reason: details.reason,
        // A missing length is reported once, above, rather than once per span.
        quantityM: isActivityComplete(plan.toStatus) ? span.quantityM ?? 1 : undefined,
        gps: details.gps ?? null,
        photoKinds: details.photoKinds,
        customFields: details.customFields,
        spanToId: span.nextTower.id,
      },
      { tower: span.tower, settings, today },
      { anyTransition: true },
    );
    result.errors.forEach((message) => errorCounts.set(message, (errorCounts.get(message) ?? 0) + 1));
    result.warnings.forEach((message) => {
      // Per-tower wording ("… on T-12 …") would repeat for every span; the out-of-sequence warning
      // is folded into one line below.
      const key = /out of sequence/.test(message) ? "sequence" : message;
      warningCounts.set(key, (warningCounts.get(key) ?? 0) + 1);
    });
    if (result.evidenceShortfall) shortfallTowerIds.push(span.tower.id);
  });
  errorCounts.forEach((count, message) => {
    errors.push(count > 1 && plan.writes.length > 1 ? `${message} (${count} spans)` : message);
  });
  warningCounts.forEach((count, key) => {
    if (key === "sequence") {
      const previous = activityDefinition(plan.activity).prerequisite;
      const label = previous ? activityDefinition(previous).label : "The previous activity";
      warnings.push(`${label} is not complete at ${count} of these span${count === 1 ? "" : "s"} — recording out of sequence.`);
    } else if (/No Evidence report/.test(key)) {
      warnings.push(
        `Saved without the full photograph set: ${count} span${count === 1 ? "" : "s"} will show in the No Evidence report until the photographs are added.`,
      );
    } else {
      warnings.push(key);
    }
  });
  return { errors, warnings, shortfallTowerIds };
}

/* ── Recorded stretches ─────────────────────────────────────────────────────────────────────── */

export interface TowerStretchRecord {
  id: string;
  activity: TowerActivity;
  ref: TowerStretchRef;
  /** The updates still on record for it, in line order of their towers. */
  updates: TowerProgressUpdate[];
  toStatus: TowerActivityStatus;
  progressDate: string;
  lengthM: number;
  remarks?: string;
  reason?: string;
  verification: Record<TowerVerificationState, number>;
  createdByName: string;
}

/** Firestore Timestamps, and anything else with seconds or a millisecond reading, as milliseconds. */
function createdMillis(value: unknown): number {
  if (!value || typeof value !== "object") return 0;
  const stored = value as { toMillis?: () => number; seconds?: number };
  if (typeof stored.toMillis === "function") return stored.toMillis();
  return typeof stored.seconds === "number" ? stored.seconds * 1000 : 0;
}

/**
 * The stretches on record, newest first: updates grouped by the stretch they were written for. A
 * stretch whose updates were all removed is gone; one with some removed shows what is left.
 */
export function groupTowerStretches(
  updates: readonly TowerProgressUpdate[],
  towers: readonly ProjectTower[] = [],
): TowerStretchRecord[] {
  const order = new Map(lineTowers(towers).map((tower, index) => [tower.id, index]));
  const groups = new Map<string, TowerProgressUpdate[]>();
  updates.forEach((update) => {
    if (!update.stretch) return;
    const list = groups.get(update.stretch.id) ?? [];
    list.push(update);
    groups.set(update.stretch.id, list);
  });
  const records: TowerStretchRecord[] = [];
  groups.forEach((list, id) => {
    const sorted = [...list].sort(
      (a, b) => (order.get(a.towerId) ?? Number.MAX_SAFE_INTEGER) - (order.get(b.towerId) ?? Number.MAX_SAFE_INTEGER),
    );
    const first = sorted[0];
    const verification: Record<TowerVerificationState, number> = { Pending: 0, Approved: 0, Rejected: 0 };
    sorted.forEach((update) => {
      verification[update.verificationState] += 1;
    });
    records.push({
      id,
      activity: first.activity,
      ref: first.stretch as TowerStretchRef,
      updates: sorted,
      toStatus: first.toStatus,
      progressDate: first.progressDate,
      lengthM: roundM(sorted.reduce((sum, update) => sum + (update.quantityM ?? 0), 0)),
      remarks: first.remarks,
      reason: first.reason,
      verification,
      createdByName: first.createdByName,
    });
  });
  return records.sort(
    (a, b) =>
      b.progressDate.localeCompare(a.progressDate) ||
      createdMillis(b.updates[0]?.createdAt) - createdMillis(a.updates[0]?.createdAt),
  );
}

/* ── The line, span by span ─────────────────────────────────────────────────────────────────── */

export interface SpanStatusRun {
  status: TowerActivityStatus;
  /** Line positions of the first and last span in the run (span i runs from tower i to i + 1). */
  firstSpan: number;
  lastSpan: number;
  fromTower: ProjectTower;
  toTower: ProjectTower;
  spans: number;
  /** Metres: recorded metres for finished spans, register lengths for the rest. */
  lengthM: number;
  /** Spans in the run without a register length (their metres are not in lengthM). */
  unknownLengthSpans: number;
}

/** Collapses a status into the three the line strip draws: done, under way, still to do. */
export function spanStatusGroup(status: TowerActivityStatus): "done" | "active" | "todo" | "stopped" {
  if (isActivityComplete(status)) return "done";
  if (status === "In Progress") return "active";
  if (status === "Hold" || status === "Blocked" || status === "Rejected") return "stopped";
  return "todo";
}

/**
 * The line's spans for one activity as runs of the same standing — "Loc 1 → Loc 12 done, Loc 12 →
 * Loc 15 under way, Loc 15 → Loc 40 still to do" — which is how a stringing gang reads its line.
 */
export function spanStatusRuns(towers: readonly ProjectTower[], activity: TowerActivity): SpanStatusRun[] {
  // The line's own spans, walked chain by chain — 12 → … → 16 → Bay-1, then the branch 15 → 17 →
  // Bay-2 — so a run carries on only where the next span starts at the structure the last one ended on.
  const all = buildTowerSpans(towers);
  const outward = new Map<string, TowerSpan[]>();
  all.forEach((span) => outward.set(span.from.id, [...(outward.get(span.from.id) ?? []), span]));
  const visited = new Set<string>();
  const spans: TowerSpan[] = [];
  for (const start of all) {
    let span: TowerSpan | undefined = start;
    while (span && !visited.has(span.id)) {
      visited.add(span.id);
      spans.push(span);
      span = (outward.get(span.to.id) ?? []).find((next) => !visited.has(next.id));
    }
  }
  const runs: SpanStatusRun[] = [];
  spans.forEach((span, index) => {
    const tower = span.from;
    const state = spanActivityState(span, activity);
    const status = state?.status ?? "Not Started";
    const metres = isActivityComplete(status) && state?.quantityM ? state.quantityM : span.lengthM;
    const last = runs[runs.length - 1];
    if (
      last &&
      spanStatusGroup(last.status) === spanStatusGroup(status) &&
      last.lastSpan === index - 1 &&
      last.toTower.id === span.from.id
    ) {
      last.lastSpan = index;
      last.toTower = span.to;
      last.spans += 1;
      last.lengthM = roundM(last.lengthM + (metres ?? 0));
      if (!metres) last.unknownLengthSpans += 1;
      // A run mixing statuses of one group (Hold and Blocked) reads as the more serious one.
      if (status === "Blocked" || (status === "Rejected" && last.status === "Hold")) last.status = status;
    } else {
      runs.push({
        status,
        firstSpan: index,
        lastSpan: index,
        fromTower: tower,
        toTower: span.to,
        spans: 1,
        lengthM: roundM(metres ?? 0),
        unknownLengthSpans: metres ? 0 : 1,
      });
    }
  });
  return runs;
}

/** The first span of the line that is not finished — where a gang's next stretch most likely starts. */
export function firstOpenSpan(towers: readonly ProjectTower[], activity: TowerActivity): ProjectTower | undefined {
  return buildTowerSpans(towers).find(
    (span) => !isActivityComplete(spanActivityState(span, activity).status ?? "Not Started"),
  )?.from;
}

/** A stretch's reference, from its two end towers and the number of spans it covers. */
export function makeStretchRef(id: string, from: ProjectTower, to: ProjectTower, spans: number): TowerStretchRef {
  return {
    id,
    fromTowerId: from.id,
    toTowerId: to.id,
    fromLocationNo: from.locationNo ?? "",
    toLocationNo: to.locationNo ?? "",
    fromTowerNo: from.towerNo,
    toTowerNo: to.towerNo,
    spans,
  };
}

export { towerLabel };
