"use client";

/**
 * Tower Progress write side — the only place Firestore and Storage are touched for this feature.
 *
 * Two invariants this module exists to hold:
 *
 *  1. **A photograph is never orphaned from its claim.** Photographs upload first; only if every
 *     upload succeeds is the progress update written. A failed upload therefore leaves no status
 *     change behind, which is the safe direction to fail in — a missing update gets re-entered,
 *     whereas a completion recorded without its evidence is exactly what this feature exists to
 *     prevent.
 *
 *  2. **The denormalised tower state is always derivable from the update register.** Every write
 *     path — new update, verification decision, deletion — re-reads that tower's updates and
 *     recomputes all six activity states from scratch, then commits the tower document in a
 *     transaction. No incremental counter arithmetic, so a corrected or deleted update leaves no
 *     residue in the counters the dashboard and reports read.
 *
 * Pure rules live in project-management-tower-progress.ts; the report projections in
 * project-management-tower-reports.ts. This file is the plumbing between them and the database.
 */

import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  FieldPath,
  getDoc,
  getDocs,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from "firebase/firestore";
import { deleteObject, getDownloadURL, ref as storageRef, uploadBytes } from "firebase/storage";
import { db } from "@/lib/firebase";
import { storage } from "@/lib/firebase-storage";
import { logUserActivity } from "@/lib/activity-logger";
import { PM_PROJECT_COLLECTION } from "@/lib/project-management-projects";
import {
  TOWER_ACTIVITIES,
  TOWER_ACTIVITY_LIST,
  TOWER_COLLECTION,
  TOWER_SETTINGS_COLLECTION,
  TOWER_SETTINGS_DOC_ID,
  TOWER_UPDATE_COLLECTION,
  applyTowerActivityConfig,
  branchTargetIds,
  compareTowers,
  computeTowerProgressPct,
  emptyActivityState,
  emptyTowerActivities,
  isMainSpanUpdate,
  isTowerActivity,
  isTowerPhotoKind,
  parseTowerSequence,
  readActivityStatus,
  readCustomFieldValues,
  readTower,
  resolveTowerProgressSettings,
  serialiseTowerConfig,
  toDateKey,
  type ProjectTower,
  type ProjectTowerDraft,
  type TowerActivity,
  type TowerActivityState,
  type TowerActivityStatus,
  type TowerCustomFieldValues,
  type TowerDocument,
  type TowerGpsFix,
  type TowerPhoto,
  type TowerPhotoKind,
  type TowerProgressSettings,
  type TowerProgressUpdate,
  type TowerSpanLink,
  type TowerStretchRef,
  type TowerVerificationState,
} from "@/lib/project-management-tower-progress";
import { recomputeActivityState } from "@/lib/project-management-tower-reports";

/** Raised when the tower document changed under an edit. Callers show "refresh and try again". */
export const TOWER_CONCURRENT_UPDATE = "TOWER_CONCURRENT_UPDATE";

/** Raised when a delete would destroy recorded evidence. */
export const TOWER_HAS_HISTORY = "TOWER_HAS_HISTORY";

export interface TowerActor {
  id: string;
  name: string;
  email?: string;
}

export interface TowerProjectContext {
  mappingId: string;
  globalProjectId: string;
  projectName: string;
  globalProjectName: string;
}

/* ── Paths ──────────────────────────────────────────────────────────────────────────────────── */

const towersRef = (globalProjectId: string) =>
  collection(db, "projects", globalProjectId, TOWER_COLLECTION);

const towerRef = (globalProjectId: string, towerId: string) =>
  doc(db, "projects", globalProjectId, TOWER_COLLECTION, towerId);

const updatesRef = (globalProjectId: string) =>
  collection(db, "projects", globalProjectId, TOWER_UPDATE_COLLECTION);

const updateRef = (globalProjectId: string, updateId: string) =>
  doc(db, "projects", globalProjectId, TOWER_UPDATE_COLLECTION, updateId);

const settingsRef = (globalProjectId: string) =>
  doc(db, "projects", globalProjectId, TOWER_SETTINGS_COLLECTION, TOWER_SETTINGS_DOC_ID);

/* ── Reading ────────────────────────────────────────────────────────────────────────────────── */

/** Resolves `?project={mappingId}` into the project context every screen runs against. */
export async function resolveTowerProjectContext(
  mappingId: string,
): Promise<TowerProjectContext | null> {
  if (!mappingId) return null;
  const snapshot = await getDoc(doc(db, PM_PROJECT_COLLECTION, mappingId));
  if (!snapshot.exists()) return null;
  const data = snapshot.data() as Record<string, unknown>;
  const globalProjectId = String(data.globalProjectId ?? "");
  if (!globalProjectId) return null;
  return {
    mappingId,
    globalProjectId,
    projectName: String(data.projectName ?? ""),
    globalProjectName: String(data.globalProjectName ?? data.projectName ?? ""),
  };
}

const readGps = (raw: unknown): TowerGpsFix | null => {
  if (!raw || typeof raw !== "object") return null;
  const stored = raw as Record<string, unknown>;
  const latitude = Number(stored.latitude);
  const longitude = Number(stored.longitude);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  const accuracy = Number(stored.accuracyM);
  return {
    latitude,
    longitude,
    accuracyM: Number.isFinite(accuracy) ? accuracy : undefined,
    capturedAt: stored.capturedAt ? String(stored.capturedAt) : undefined,
  };
};

const readPhotos = (raw: unknown): TowerPhoto[] => {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((entry, index): TowerPhoto | undefined => {
      const stored = (entry ?? {}) as Record<string, unknown>;
      const url = String(stored.url ?? "");
      if (!url) return undefined;
      return {
        id: String(stored.id ?? `photo-${index}`),
        kind: isTowerPhotoKind(stored.kind) ? stored.kind : ("other" as TowerPhotoKind),
        fileName: String(stored.fileName ?? "photo"),
        url,
        storagePath: String(stored.storagePath ?? ""),
        mimeType: String(stored.mimeType ?? "image/jpeg"),
        fileSize: Number(stored.fileSize ?? 0) || 0,
        gps: readGps(stored.gps),
        isReportPhoto: stored.isReportPhoto === true,
        caption: stored.caption ? String(stored.caption) : undefined,
      };
    })
    .filter((photo): photo is TowerPhoto => Boolean(photo));
};

/** Tolerant read of an update's attached documents: entries without a file address are dropped. */
const readDocuments = (raw: unknown): TowerDocument[] => {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((entry, index): TowerDocument | undefined => {
      const stored = (entry ?? {}) as Record<string, unknown>;
      const url = String(stored.url ?? "");
      if (!url) return undefined;
      return {
        id: String(stored.id ?? `document-${index}`),
        slot: String(stored.slot ?? ""),
        slotLabel: String(stored.slotLabel ?? "") || "Document",
        fileName: String(stored.fileName ?? "") || "file",
        url,
        storagePath: String(stored.storagePath ?? ""),
        mimeType: String(stored.mimeType ?? ""),
        fileSize: Number(stored.fileSize ?? 0) || 0,
      };
    })
    .filter((document): document is TowerDocument => Boolean(document));
};

/**
 * Whether a stored update belongs to one of the tracked activities. Updates recorded against the
 * retired structure activity stay in the register untouched but are left out of every read — the
 * fallback in readTowerProgressUpdate would otherwise file them under survey, and a structure
 * completion would then overwrite the tower's survey status on its next recompute.
 */
const isTrackedUpdate = (raw: unknown): boolean =>
  isTowerActivity((raw as Record<string, unknown> | undefined)?.activity);

/** Tolerant read of an update's stretch reference; anything incomplete reads as no stretch. */
const readStretchRef = (raw: unknown): TowerStretchRef | undefined => {
  if (!raw || typeof raw !== "object") return undefined;
  const stored = raw as Record<string, unknown>;
  const text = (value: unknown) => (value === undefined || value === null ? "" : String(value));
  const id = text(stored.id);
  if (!id) return undefined;
  return {
    id,
    fromTowerId: text(stored.fromTowerId),
    toTowerId: text(stored.toTowerId),
    fromLocationNo: text(stored.fromLocationNo),
    toLocationNo: text(stored.toLocationNo),
    fromTowerNo: text(stored.fromTowerNo),
    toTowerNo: text(stored.toTowerNo),
    spans: Number(stored.spans) || 0,
  };
};

/** Tolerant read of a stored progress update. */
export function readTowerProgressUpdate(id: string, raw: unknown): TowerProgressUpdate {
  const stored = (raw ?? {}) as Record<string, unknown>;
  const activity = isTowerActivity(stored.activity) ? stored.activity : "survey";
  const quantity = Number(stored.quantityM);
  return {
    id,
    towerId: String(stored.towerId ?? ""),
    towerNo: String(stored.towerNo ?? ""),
    locationNo: stored.locationNo ? String(stored.locationNo) : undefined,
    stretch: readStretchRef(stored.stretch),
    ...(typeof stored.spanToId === "string" && stored.spanToId ? { spanToId: stored.spanToId } : {}),
    towerType: stored.towerType ? String(stored.towerType) : undefined,
    location: stored.location ? String(stored.location) : undefined,
    contractor: stored.contractor ? String(stored.contractor) : undefined,
    activity,
    fromStatus: readActivityStatus(stored.fromStatus),
    toStatus: readActivityStatus(stored.toStatus),
    progressDate: String(stored.progressDate ?? ""),
    remarks: stored.remarks ? String(stored.remarks) : undefined,
    reason: stored.reason ? String(stored.reason) : undefined,
    quantityM: Number.isFinite(quantity) && quantity > 0 ? quantity : undefined,
    gps: readGps(stored.gps),
    photos: readPhotos(stored.photos),
    documents: readDocuments(stored.documents),
    verificationState: (["Pending", "Approved", "Rejected"] as const).includes(
      stored.verificationState as TowerVerificationState,
    )
      ? (stored.verificationState as TowerVerificationState)
      : "Approved",
    verifiedById: stored.verifiedById ? String(stored.verifiedById) : undefined,
    verifiedByName: stored.verifiedByName ? String(stored.verifiedByName) : undefined,
    verifiedAt: stored.verifiedAt ? String(stored.verifiedAt) : undefined,
    verificationRemarks: stored.verificationRemarks ? String(stored.verificationRemarks) : undefined,
    evidenceShortfall: stored.evidenceShortfall === true,
    customFields: stored.customFields ? readCustomFieldValues(stored.customFields) : undefined,
    createdBy: String(stored.createdBy ?? ""),
    createdByName: String(stored.createdByName ?? ""),
    createdAt: stored.createdAt,
  };
}

export interface TowerProgressWorkspace {
  towers: ProjectTower[];
  updates: TowerProgressUpdate[];
  settings: TowerProgressSettings;
}

/**
 * One read for the whole feature.
 *
 * Three collection reads serve the dashboard, the register, every report and the verification queue,
 * because all of them are projections of the same two arrays. A 186-tower project with a couple of
 * thousand updates is a few hundred kilobytes — cheaper and far simpler than per-screen queries that
 * would each need their own composite index and could each disagree with the others.
 */
export async function loadTowerProgressWorkspace(
  globalProjectId: string,
): Promise<TowerProgressWorkspace> {
  const [towerSnapshot, updateSnapshot, settingsSnapshot] = await Promise.all([
    getDocs(towersRef(globalProjectId)),
    getDocs(updatesRef(globalProjectId)),
    getDoc(settingsRef(globalProjectId)),
  ]);
  const settings = resolveTowerProgressSettings(
    settingsSnapshot.exists() ? settingsSnapshot.data() : undefined,
  );
  // The project’s own activity list becomes the active one before a single tower or update is
  // read: readTower fills a state per activity, and the update filter keeps only its activities.
  applyTowerActivityConfig(settings.activities);
  return {
    // The stored percentage is only refreshed when a tower is written, so it goes stale when the
    // activity list changes. Recomputing it here is cheap and keeps the register, the
    // tower page and the exports in step with the dashboard, which already computes it live.
    towers: towerSnapshot.docs.map((towerDoc) => {
      const tower = readTower(towerDoc.id, towerDoc.data());
      return { ...tower, overallProgressPct: computeTowerProgressPct(tower) };
    }),
    updates: updateSnapshot.docs
      .filter((updateDoc) => isTrackedUpdate(updateDoc.data()))
      .map((updateDoc) => readTowerProgressUpdate(updateDoc.id, updateDoc.data())),
    settings,
  };
}

/**
 * The tower line alone — towers and settings, without the update register — for figures shown
 * outside the module (the Erection hub's tile and tower-line card). Same reading rules as the
 * workspace load: the project's activity list is applied before a tower is read, and each tower's
 * percentage is recomputed. Towers come back in line order (Location No first).
 */
export async function loadTowerLine(
  globalProjectId: string,
): Promise<{ towers: ProjectTower[]; settings: TowerProgressSettings }> {
  const [towerSnapshot, settingsSnapshot] = await Promise.all([
    getDocs(towersRef(globalProjectId)),
    getDoc(settingsRef(globalProjectId)),
  ]);
  const settings = resolveTowerProgressSettings(
    settingsSnapshot.exists() ? settingsSnapshot.data() : undefined,
  );
  applyTowerActivityConfig(settings.activities);
  const towers = towerSnapshot.docs.map((towerDoc) => {
    const tower = readTower(towerDoc.id, towerDoc.data());
    return { ...tower, overallProgressPct: computeTowerProgressPct(tower) };
  });
  return { towers: towers.sort(compareTowers), settings };
}

/* ── Settings ───────────────────────────────────────────────────────────────────────────────── */

/** The settings document's own keys — what a settings page can write. */
export const TOWER_SETTINGS_KEYS = [
  "evidenceEnforcement",
  "requireGps",
  "requireVerification",
  "clientReportsRequireApprovedPhotos",
  "delayThresholdDays",
  "watermarkOrganisation",
  "activities",
  "towerFields",
  "fieldControl",
] as const;
export type TowerSettingsKey = (typeof TOWER_SETTINGS_KEYS)[number];

/**
 * Another project's saved Tower Progress setup, read as this one's is — for copying it (Copy from
 * project). Null when that project has saved none. Does not make its activities the open ones.
 */
export async function loadTowerProgressSettingsOf(globalProjectId: string): Promise<TowerProgressSettings | null> {
  const snapshot = await getDoc(settingsRef(globalProjectId));
  return snapshot.exists() ? resolveTowerProgressSettings(snapshot.data()) : null;
}

export async function saveTowerProgressSettings(
  context: TowerProjectContext,
  settings: TowerProgressSettings,
  actor: TowerActor,
  /** `only`: the keys to write — a settings page writes its own part, so a colleague's change to
   *  another part, saved meanwhile, is not overwritten with what this page loaded. */
  options: { only?: readonly TowerSettingsKey[] } = {},
): Promise<void> {
  await setDoc(
    settingsRef(context.globalProjectId),
    {
      evidenceEnforcement: settings.evidenceEnforcement,
      requireGps: settings.requireGps,
      requireVerification: settings.requireVerification,
      clientReportsRequireApprovedPhotos: settings.clientReportsRequireApprovedPhotos,
      delayThresholdDays: settings.delayThresholdDays,
      watermarkOrganisation: settings.watermarkOrganisation.trim(),
      // Arrays replace what is stored; the field-control map is rewritten whole (see below).
      ...serialiseTowerConfig(settings),
      updatedAt: serverTimestamp(),
      updatedBy: actor.id,
      updatedByName: actor.name,
    },
    // A plain merge keeps map keys it is not given, so a cleared field-control override would
    // survive. Every key written here is replaced whole. (Weights, retired 2026-12-02, are no longer
    // written or read; a project's old activityWeights map is left stored.)
    { mergeFields: [...(options.only ?? TOWER_SETTINGS_KEYS), "updatedAt", "updatedBy", "updatedByName"] },
  );
  void logUserActivity({
    userId: actor.id,
    userName: actor.name,
    userEmail: actor.email,
    module: "Project Management",
    action: "Update Tower Progress Settings",
    details: {
      project: context.projectName,
      evidenceEnforcement: settings.evidenceEnforcement,
      requireVerification: settings.requireVerification,
      delayThresholdDays: settings.delayThresholdDays,
    },
    recordRef: context.projectName,
  });
}

/* ── Tower master ───────────────────────────────────────────────────────────────────────────── */

const towerPayload = (draft: ProjectTowerDraft) => ({
  locationNo: draft.locationNo?.trim() ?? "",
  towerNo: draft.towerNo.trim(),
  towerType: draft.towerType?.trim() ?? "",
  section: draft.section?.trim() ?? "",
  location: draft.location?.trim() ?? "",
  latitude: draft.latitude ?? null,
  longitude: draft.longitude ?? null,
  contractor: draft.contractor?.trim() ?? "",
  // With its own list of spans, the main span's length is the first one's (readers of the single
  // span keep reading it here); without, as entered.
  spanToNextM: draft.spansTo ? draft.spansTo[0]?.lengthM ?? null : draft.spanToNextM ?? null,
  // A bay, or a tower (2026-12-15); and its own list of spans, or null for the next on the line.
  kind: draft.kind === "bay" ? "bay" : "tower",
  spansTo: draft.spansTo
    ? draft.spansTo.map((link) => ({ towerId: link.towerId, ...(link.lengthM ? { lengthM: link.lengthM } : {}) }))
    : null,
  // Its place on the line: given by an import or Add towers, else the number in its tower number.
  sequence:
    draft.sequence !== undefined && Number.isFinite(draft.sequence)
      ? draft.sequence
      : parseTowerSequence(draft.towerNo),
  // Primitives only and no blanks; the caller has already merged in values of switched-off fields
  // (cleanCustomFieldValues), so this map is the tower’s complete set and replaces the stored one.
  customFields: readCustomFieldValues(draft.customFields ?? {}),
});

/** Top-level fields an edit rewrites whole — a merge would keep custom values that were cleared. */
const TOWER_EDIT_FIELDS = [
  "locationNo",
  "towerNo",
  "towerType",
  "section",
  "location",
  "latitude",
  "longitude",
  "contractor",
  "spanToNextM",
  "kind",
  "spansTo",
  "sequence",
  "customFields",
  "updatedAt",
  "updatedBy",
  "updatedByName",
];

/** Creates or edits one tower. Activity state is only initialised on create, so editing a tower's
 *  location or contractor can never reset its recorded progress. */
export async function saveTower(
  context: TowerProjectContext,
  draft: ProjectTowerDraft,
  actor: TowerActor,
  existing?: ProjectTower,
): Promise<string> {
  const reference = existing
    ? towerRef(context.globalProjectId, existing.id)
    : doc(towersRef(context.globalProjectId));

  if (existing) {
    // An edit keeps the tower where it is on the line. Only a place that was the number in its tower
    // number follows a renumbering; a place an imported schedule gave stays put.
    const followsNumber = existing.sequence === parseTowerSequence(existing.towerNo);
    const placed: ProjectTowerDraft = {
      ...draft,
      sequence: draft.sequence ?? (followsNumber ? parseTowerSequence(draft.towerNo) : existing.sequence),
      // A draft that does not say keeps what the tower is and where its strings go.
      kind: "kind" in draft ? draft.kind : existing.kind,
      spansTo: "spansTo" in draft ? draft.spansTo : existing.spansTo,
    };
    await runTransaction(db, async (transaction) => {
      const snapshot = await transaction.get(reference);
      if (!snapshot.exists()) throw new Error(TOWER_CONCURRENT_UPDATE);
      transaction.set(
        reference,
        {
          ...towerPayload(placed),
          updatedAt: serverTimestamp(),
          updatedBy: actor.id,
          updatedByName: actor.name,
        },
        { mergeFields: TOWER_EDIT_FIELDS },
      );
    });
  } else {
    await setDoc(reference, {
      ...towerPayload(draft),
      activities: emptyTowerActivities(),
      overallProgressPct: 0,
      createdAt: serverTimestamp(),
      createdBy: actor.id,
      createdByName: actor.name,
      updatedAt: serverTimestamp(),
      updatedBy: actor.id,
      updatedByName: actor.name,
    });
  }

  void logUserActivity({
    userId: actor.id,
    userName: actor.name,
    userEmail: actor.email,
    module: "Project Management",
    action: `${existing ? "Update" : "Add"} Tower`,
    details: { project: context.projectName, towerNo: draft.towerNo, towerType: draft.towerType },
    recordId: reference.id,
    recordRef: draft.towerNo,
  });
  return reference.id;
}

/** Records planned dates per activity, which is what the Delayed report measures against. */
export async function saveTowerPlannedDates(
  context: TowerProjectContext,
  tower: ProjectTower,
  planned: Partial<Record<TowerActivity, { plannedStartDate?: string; plannedEndDate?: string }>>,
  actor: TowerActor,
): Promise<void> {
  const reference = towerRef(context.globalProjectId, tower.id);
  await runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(reference);
    if (!snapshot.exists()) throw new Error(TOWER_CONCURRENT_UPDATE);
    const current = readTower(snapshot.id, snapshot.data());
    const activities = { ...current.activities };
    TOWER_ACTIVITIES.forEach((activity) => {
      const entry = planned[activity];
      if (!entry) return;
      activities[activity] = {
        ...activities[activity],
        plannedStartDate: entry.plannedStartDate || undefined,
        plannedEndDate: entry.plannedEndDate || undefined,
      };
    });
    transaction.set(
      reference,
      {
        activities: serialiseActivities(activities),
        updatedAt: serverTimestamp(),
        updatedBy: actor.id,
        updatedByName: actor.name,
      },
      { mergeFields: [...activityFieldMask(), "updatedAt", "updatedBy", "updatedByName"] },
    );
  });
  void logUserActivity({
    userId: actor.id,
    userName: actor.name,
    userEmail: actor.email,
    module: "Project Management",
    action: "Update Tower Planned Dates",
    details: { project: context.projectName, towerNo: tower.towerNo },
    recordId: tower.id,
    recordRef: tower.towerNo,
  });
}

/**
 * Removes a tower, but only while it holds no recorded progress.
 *
 * A tower with updates against it owns photographs that are somebody's evidence of work done and
 * paid for. Cascading a delete through those would destroy that silently, so this refuses and tells
 * the caller to remove the progress updates first — an explicit act, one at a time, each logged.
 */
export async function deleteTower(
  context: TowerProjectContext,
  tower: ProjectTower,
  actor: TowerActor,
): Promise<void> {
  const existing = await getDocs(
    query(updatesRef(context.globalProjectId), where("towerId", "==", tower.id)),
  );
  if (!existing.empty) throw new Error(TOWER_HAS_HISTORY);

  await deleteDoc(towerRef(context.globalProjectId, tower.id));
  void logUserActivity({
    userId: actor.id,
    userName: actor.name,
    userEmail: actor.email,
    module: "Project Management",
    action: "Delete Tower",
    details: { project: context.projectName, towerNo: tower.towerNo },
    recordId: tower.id,
    recordRef: tower.towerNo,
  });
}

/** Firestore's batch ceiling. Import chunks below it so a 500-tower schedule still lands in one go. */
const BATCH_LIMIT = 450;

/** Ids for towers about to be created, so an import's strings can name them (planTowerImportTopology). */
export function newTowerIds(context: TowerProjectContext, count: number): string[] {
  return Array.from({ length: count }, () => doc(towersRef(context.globalProjectId)).id);
}

/** A change to where a tower stands on the line: its place, whether it is a bay, where it strings to. */
export interface TowerPlacementChange {
  id: string;
  sequence?: number;
  kind?: "bay";
  /** Its own span list; null goes back to the next structure on the line. */
  spansTo?: TowerSpanLink[] | null;
}

/**
 * Moves towers to new places on the line, makes them bays or changes where they string to — a whole
 * schedule re-imported in its own order (planTowerImportOrder, planTowerImportTopology). Writes those
 * fields and nothing else, so progress and photographs are untouched.
 */
export async function updateTowerPlacement(
  context: TowerProjectContext,
  changes: readonly TowerPlacementChange[],
  actor: TowerActor,
): Promise<number> {
  let written = 0;
  for (let index = 0; index < changes.length; index += BATCH_LIMIT) {
    const chunk = changes.slice(index, index + BATCH_LIMIT);
    const batch = writeBatch(db);
    chunk.forEach((change) => {
      const fields: Record<string, unknown> = {
        updatedAt: serverTimestamp(),
        updatedBy: actor.id,
        updatedByName: actor.name,
      };
      if (change.sequence !== undefined) fields.sequence = change.sequence;
      if (change.kind === "bay") fields.kind = "bay";
      if (change.spansTo === null) fields.spansTo = null;
      else if (change.spansTo) {
        fields.spansTo = change.spansTo.map((link) => ({
          towerId: link.towerId,
          ...(link.lengthM ? { lengthM: link.lengthM } : {}),
        }));
        // The main span's length stays where every reader of a single span looks.
        fields.spanToNextM = change.spansTo[0]?.lengthM ?? null;
      }
      batch.update(towerRef(context.globalProjectId, change.id), fields);
    });
    await batch.commit();
    written += chunk.length;
  }
  if (written) {
    void logUserActivity({
      userId: actor.id,
      userName: actor.name,
      userEmail: actor.email,
      module: "Project Management",
      action: "Place Towers",
      details: { project: context.projectName, towerCount: written },
      recordRef: context.projectName,
    });
  }
  return written;
}

/** Writes an imported schedule. Callers pass only rows the parser accepted. */
export async function importTowers(
  context: TowerProjectContext,
  drafts: readonly ProjectTowerDraft[],
  actor: TowerActor,
  /** "Add Towers" when they come from the Add towers page rather than a file; `ids` made beforehand
   *  (newTowerIds), one per draft, when the drafts' strings name each other. */
  options: { action?: string; ids?: readonly string[] } = {},
): Promise<number> {
  let written = 0;
  for (let index = 0; index < drafts.length; index += BATCH_LIMIT) {
    const chunk = drafts.slice(index, index + BATCH_LIMIT);
    const batch = writeBatch(db);
    chunk.forEach((draft, offset) => {
      const id = options.ids?.[index + offset];
      const reference = id ? towerRef(context.globalProjectId, id) : doc(towersRef(context.globalProjectId));
      batch.set(reference, {
        ...towerPayload(draft),
        activities: emptyTowerActivities(),
        overallProgressPct: 0,
        createdAt: serverTimestamp(),
        createdBy: actor.id,
        createdByName: actor.name,
        updatedAt: serverTimestamp(),
        updatedBy: actor.id,
        updatedByName: actor.name,
      });
    });
    await batch.commit();
    written += chunk.length;
  }
  void logUserActivity({
    userId: actor.id,
    userName: actor.name,
    userEmail: actor.email,
    module: "Project Management",
    action: options.action ?? "Import Towers",
    details: { project: context.projectName, towerCount: written },
    recordRef: context.projectName,
  });
  return written;
}

/* ── Photograph upload ──────────────────────────────────────────────────────────────────────── */

export interface PhotoUploadInput {
  file: File;
  kind: TowerPhotoKind;
  caption?: string;
  gps?: TowerGpsFix | null;
  isReportPhoto?: boolean;
}

const safeFileName = (name: string) => name.replace(/[^A-Za-z0-9._-]/g, "_").slice(-80);

/** Storage layout mirrors the domain — project / tower / activity — so an object's path alone says
 *  what it is evidence of, which matters when auditing storage outside the app. */
const photoStoragePath = (
  globalProjectId: string,
  towerId: string,
  activity: TowerActivity,
  kind: TowerPhotoKind,
  fileName: string,
) =>
  `project-management/tower-progress/${globalProjectId}/${towerId}/${activity}/${Date.now()}-${kind}-${safeFileName(fileName)}`;

async function uploadPhotos(
  globalProjectId: string,
  towerId: string,
  activity: TowerActivity,
  photos: readonly PhotoUploadInput[],
): Promise<TowerPhoto[]> {
  const uploaded: TowerPhoto[] = [];
  try {
    for (const input of photos) {
      const path = photoStoragePath(globalProjectId, towerId, activity, input.kind, input.file.name);
      const target = storageRef(storage, path);
      await uploadBytes(target, input.file, {
        contentType: input.file.type || "image/jpeg",
      });
      uploaded.push({
        id: path,
        kind: input.kind,
        fileName: input.file.name,
        url: await getDownloadURL(target),
        storagePath: path,
        mimeType: input.file.type || "image/jpeg",
        fileSize: input.file.size,
        gps: input.gps ?? null,
        isReportPhoto: input.isReportPhoto === true,
        caption: input.caption?.trim() || undefined,
      });
    }
    return uploaded;
  } catch (error) {
    // Partial uploads are cleaned up so a retry does not leave the bucket holding unreferenced
    // objects nobody can find their way back to.
    await Promise.all(
      uploaded.map((photo) =>
        deleteObject(storageRef(storage, photo.storagePath)).catch(() => undefined),
      ),
    );
    throw error;
  }
}

/** A file chosen on the progress form, with the document slot it goes under. */
export interface DocumentUploadInput {
  file: File;
  slot: string;
  slotLabel: string;
}

/** Beside the activity's photographs, in a folder of their own. */
const documentStoragePath = (
  globalProjectId: string,
  towerId: string,
  activity: TowerActivity,
  slot: string,
  fileName: string,
) =>
  `project-management/tower-progress/${globalProjectId}/${towerId}/${activity}/documents/${Date.now()}-${slot}-${safeFileName(fileName)}`;

/** Uploads an update's documents, as uploaded (no conversion); a failure removes what went up. */
async function uploadDocuments(
  globalProjectId: string,
  towerId: string,
  activity: TowerActivity,
  documents: readonly DocumentUploadInput[],
): Promise<TowerDocument[]> {
  const uploaded: TowerDocument[] = [];
  try {
    for (const input of documents) {
      const path = documentStoragePath(globalProjectId, towerId, activity, input.slot, input.file.name);
      const target = storageRef(storage, path);
      const mimeType = input.file.type || "application/octet-stream";
      await uploadBytes(target, input.file, {
        contentType: mimeType,
        // Opens or downloads under the name it was uploaded with, not the storage path's.
        contentDisposition: `inline; filename*=UTF-8''${encodeURIComponent(input.file.name)}`,
      });
      uploaded.push({
        id: path,
        slot: input.slot,
        slotLabel: input.slotLabel,
        fileName: input.file.name,
        url: await getDownloadURL(target),
        storagePath: path,
        mimeType,
        fileSize: input.file.size,
      });
    }
    return uploaded;
  } catch (error) {
    await Promise.all(
      uploaded.map((document) => deleteObject(storageRef(storage, document.storagePath)).catch(() => undefined)),
    );
    throw error;
  }
}

/* ── Recompute ──────────────────────────────────────────────────────────────────────────────── */

/** Firestore rejects `undefined`, so optional fields are dropped rather than written as null — a
 *  null `completedDate` would read back as a value and defeat the tolerant readers. Each state is
 *  written whole (activityFieldMask), so a dropped field is removed rather than left stale. */
function serialiseActivityState(state: TowerActivityState): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    status: state.status,
    photoCount: state.photoCount,
    approvedPhotoCount: state.approvedPhotoCount,
    presentPhotoKinds: state.presentPhotoKinds,
    documentCount: state.documentCount ?? 0,
    presentDocumentSlots: state.presentDocumentSlots ?? [],
  };
  const optional: Array<[string, unknown]> = [
    ["plannedStartDate", state.plannedStartDate],
    ["plannedEndDate", state.plannedEndDate],
    ["startedDate", state.startedDate],
    ["completedDate", state.completedDate],
    ["remarks", state.remarks],
    ["reason", state.reason],
    ["quantityM", state.quantityM],
    ["reportPhotoUrl", state.reportPhotoUrl],
    ["reportPhotoDate", state.reportPhotoDate],
    ["reportPhotoUpdateId", state.reportPhotoUpdateId],
    ["verificationState", state.verificationState],
    ["statusSince", state.statusSince],
    ["lastUpdatedAt", state.lastUpdatedAt],
    ["lastUpdatedByName", state.lastUpdatedByName],
    ["customFields", state.customFields],
  ];
  optional.forEach(([key, value]) => {
    if (value !== undefined && value !== "") payload[key] = value;
  });
  return payload;
}

/**
 * The field mask for writing activity states: each of the open project’s activities is replaced
 * whole — a plain merge would keep a completion date after the work was reopened, or a progress
 * field since cleared — while states of switched-off (or retired) activities are left untouched.
 */
function activityFieldMask(): FieldPath[] {
  return TOWER_ACTIVITIES.map((activity) => new FieldPath("activities", activity));
}

function serialiseActivities(
  activities: Record<TowerActivity, TowerActivityState>,
): Record<string, unknown> {
  return TOWER_ACTIVITIES.reduce<Record<string, unknown>>((map, activity) => {
    map[activity] = serialiseActivityState(activities[activity]);
    return map;
  }, {});
}

/**
 * Re-derives every activity state on one tower from its update history and commits it.
 *
 * The history is read from the server rather than from whatever the caller had in memory, so two
 * engineers updating the same tower minutes apart both end up with a state that reflects both of
 * their updates instead of the second overwriting the first.
 */
async function recomputeTower(
  globalProjectId: string,
  towerId: string,
  actor: TowerActor,
): Promise<void> {
  const historySnapshot = await getDocs(
    query(updatesRef(globalProjectId), where("towerId", "==", towerId)),
  );
  const history = historySnapshot.docs
    .filter((updateDoc) => isTrackedUpdate(updateDoc.data()))
    .map((updateDoc) => readTowerProgressUpdate(updateDoc.id, updateDoc.data()));

  await runTransaction(db, async (transaction) => {
    const reference = towerRef(globalProjectId, towerId);
    const snapshot = await transaction.get(reference);
    if (!snapshot.exists()) throw new Error(TOWER_CONCURRENT_UPDATE);
    const current = readTower(snapshot.id, snapshot.data());
    // A tower stringing to several (2026-12-15): its main span from the updates that name no branch,
    // each branch span from its own.
    const branchIds = branchTargetIds(current);
    const mainHistory = history.filter((update) => isMainSpanUpdate(update, branchIds));
    const activities = TOWER_ACTIVITIES.reduce(
      (map, activity) => {
        map[activity] = recomputeActivityState(activity, mainHistory, current.activities[activity]);
        return map;
      },
      {} as Record<TowerActivity, TowerActivityState>,
    );
    const spanKeys = TOWER_ACTIVITY_LIST.filter((definition) => definition.measure === "span").map(
      (definition) => definition.key,
    );
    const branchActivities: Record<string, Record<string, unknown>> = {};
    for (const targetId of branchIds) {
      const own = history.filter((update) => update.spanToId === targetId);
      branchActivities[targetId] = Object.fromEntries(
        spanKeys.map((key) => [
          key,
          serialiseActivityState(
            recomputeActivityState(key, own, current.branchActivities?.[targetId]?.[key] ?? emptyActivityState()),
          ),
        ]),
      );
    }
    transaction.set(
      reference,
      {
        activities: serialiseActivities(activities),
        branchActivities,
        overallProgressPct: computeTowerProgressPct({ activities, kind: current.kind }),
        updatedAt: serverTimestamp(),
        updatedBy: actor.id,
        updatedByName: actor.name,
      },
      {
        mergeFields: [
          ...activityFieldMask(),
          "branchActivities",
          "overallProgressPct",
          "updatedAt",
          "updatedBy",
          "updatedByName",
        ],
      },
    );
  });
}

/* ── Progress updates ───────────────────────────────────────────────────────────────────────── */

export interface RecordProgressInput {
  tower: ProjectTower;
  activity: TowerActivity;
  fromStatus: TowerActivityStatus;
  toStatus: TowerActivityStatus;
  progressDate: string;
  remarks: string;
  reason: string;
  quantityM?: number;
  gps?: TowerGpsFix | null;
  photos: PhotoUploadInput[];
  /** Files for the activity's document slots (Settings › Activities › Documents). */
  documents?: DocumentUploadInput[];
  /** True when the update was saved short of its evidence set under `warn` enforcement. */
  evidenceShortfall: boolean;
  /** The activity’s progress-field values, already parsed (cleanCustomFieldValues). */
  customFields?: TowerCustomFieldValues;
  /**
   * The tower fields this activity's update asked for (towerFieldsForActivity): `ids` are the
   * fields shown, `values` their parsed values (cleanCustomFieldValues). A shown field left blank
   * clears it on the tower. Kept on the update too, as what was entered with it.
   */
  towerFields?: { ids: string[]; values: TowerCustomFieldValues };
  /** Span activities: the structure the span runs to (a tower stringing to several, 2026-12-15). */
  spanToId?: string;
}

/** The tower's own fields, as entered with a progress update: only those that changed are written. */
async function saveTowerFieldsFromUpdate(
  globalProjectId: string,
  tower: ProjectTower,
  towerFields: NonNullable<RecordProgressInput["towerFields"]>,
  actor: TowerActor,
): Promise<void> {
  const stored = tower.customFields ?? {};
  const changes: Array<[FieldPath, unknown]> = [];
  for (const id of towerFields.ids) {
    const next = towerFields.values[id];
    if (next === stored[id]) continue;
    if (next === undefined && stored[id] === undefined) continue;
    changes.push([new FieldPath("customFields", id), next === undefined ? deleteField() : next]);
  }
  if (!changes.length) return;
  const [[firstPath, firstValue], ...rest] = changes;
  await updateDoc(
    towerRef(globalProjectId, tower.id),
    firstPath,
    firstValue,
    ...rest.flat(),
    "updatedAt",
    serverTimestamp(),
    "updatedBy",
    actor.id,
    "updatedByName",
    actor.name,
  );
}

/**
 * The one write a site engineer makes: a status change plus its photographs.
 *
 * Order matters. Photographs upload first, then the update document, then the tower recompute. If
 * the upload fails nothing is recorded; if the recompute fails the update still exists and the next
 * write — or a verification decision — reconciles the tower, because recompute is derived rather
 * than incremental.
 */
export async function recordTowerProgressUpdate(
  context: TowerProjectContext,
  input: RecordProgressInput,
  settings: TowerProgressSettings,
  actor: TowerActor,
): Promise<{
  updateId: string;
  verificationState: TowerVerificationState;
  /** False when the update was recorded but its tower fields could not be saved to the tower. */
  towerFieldsSaved: boolean;
}> {
  const photos = input.photos.length
    ? await uploadPhotos(context.globalProjectId, input.tower.id, input.activity, input.photos)
    : [];
  let documents: TowerDocument[] = [];
  if (input.documents?.length) {
    try {
      documents = await uploadDocuments(context.globalProjectId, input.tower.id, input.activity, input.documents);
    } catch (error) {
      // Nothing is recorded, so the photographs already up would be unreachable: take them down.
      await Promise.all(
        photos.map((photo) => deleteObject(storageRef(storage, photo.storagePath)).catch(() => undefined)),
      );
      throw error;
    }
  }

  // With verification switched off, an update is born approved — otherwise every tower would sit
  // permanently short of client-ready evidence on a project that deliberately runs without a gate.
  const verificationState: TowerVerificationState = settings.requireVerification
    ? "Pending"
    : "Approved";

  const reference = doc(updatesRef(context.globalProjectId));
  const payload: Record<string, unknown> = {
    towerId: input.tower.id,
    towerNo: input.tower.towerNo,
    locationNo: input.tower.locationNo ?? "",
    towerType: input.tower.towerType ?? "",
    location: input.tower.location ?? "",
    contractor: input.tower.contractor ?? "",
    activity: input.activity,
    fromStatus: input.fromStatus,
    toStatus: input.toStatus,
    progressDate: input.progressDate,
    remarks: input.remarks.trim(),
    reason: input.reason.trim(),
    photos,
    gps: input.gps ?? null,
    verificationState,
    evidenceShortfall: input.evidenceShortfall,
    createdBy: actor.id,
    createdByName: actor.name,
    createdAt: serverTimestamp(),
  };
  if (input.quantityM !== undefined && Number.isFinite(input.quantityM)) {
    payload.quantityM = input.quantityM;
  }
  if (documents.length) payload.documents = documents;
  if (input.spanToId) payload.spanToId = input.spanToId;
  const customFields = readCustomFieldValues(input.customFields ?? {});
  if (Object.keys(customFields).length) payload.customFields = customFields;
  // The tower fields entered with this update, as a record of what the site set at the time.
  const towerFieldValues = readCustomFieldValues(input.towerFields?.values ?? {});
  if (Object.keys(towerFieldValues).length) payload.towerFields = towerFieldValues;
  if (verificationState === "Approved") {
    payload.verifiedById = actor.id;
    payload.verifiedByName = actor.name;
    payload.verifiedAt = new Date().toISOString();
  }

  try {
    await setDoc(reference, payload);
  } catch (error) {
    await Promise.all(
      [...photos, ...documents].map((file) =>
        deleteObject(storageRef(storage, file.storagePath)).catch(() => undefined),
      ),
    );
    throw error;
  }

  await recomputeTower(context.globalProjectId, input.tower.id, actor);

  // After the update and the tower's state are safe: a refused write here loses nothing recorded.
  let towerFieldsSaved = true;
  if (input.towerFields?.ids.length) {
    try {
      await saveTowerFieldsFromUpdate(context.globalProjectId, input.tower, input.towerFields, actor);
    } catch (error) {
      console.error("Progress recorded, but the tower fields could not be saved:", error);
      towerFieldsSaved = false;
    }
  }

  void logUserActivity({
    userId: actor.id,
    userName: actor.name,
    userEmail: actor.email,
    module: "Project Management",
    action: "Record Tower Progress",
    details: {
      project: context.projectName,
      towerNo: input.tower.towerNo,
      activity: input.activity,
      fromStatus: input.fromStatus,
      toStatus: input.toStatus,
      progressDate: input.progressDate,
      photoCount: photos.length,
      documentCount: documents.length,
      evidenceShortfall: input.evidenceShortfall,
      gps: input.gps ? `${input.gps.latitude},${input.gps.longitude}` : null,
    },
    recordId: reference.id,
    recordRef: `${input.tower.towerNo} · ${input.activity}`,
  });

  return { updateId: reference.id, verificationState, towerFieldsSaved };
}

/**
 * The verification decision (§19).
 *
 * A rejection does not delete the photographs — the record of what was claimed and why it was
 * refused is the point — but the recompute excludes rejected updates from every evidence counter, so
 * a rejected photograph stops satisfying its required slot and the activity reappears in the No
 * Evidence report.
 */
export async function decideTowerProgressUpdate(
  context: TowerProjectContext,
  update: TowerProgressUpdate,
  decision: Exclude<TowerVerificationState, "Pending">,
  remarks: string,
  settings: TowerProgressSettings,
  actor: TowerActor,
): Promise<void> {
  const reference = updateRef(context.globalProjectId, update.id);
  await runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(reference);
    if (!snapshot.exists()) throw new Error(TOWER_CONCURRENT_UPDATE);
    const current = readTowerProgressUpdate(snapshot.id, snapshot.data());
    if (current.verificationState !== update.verificationState) {
      throw new Error(TOWER_CONCURRENT_UPDATE);
    }
    transaction.set(
      reference,
      {
        verificationState: decision,
        verifiedById: actor.id,
        verifiedByName: actor.name,
        verifiedAt: new Date().toISOString(),
        verificationRemarks: remarks.trim(),
      },
      { merge: true },
    );
  });

  await recomputeTower(context.globalProjectId, update.towerId, actor);

  void logUserActivity({
    userId: actor.id,
    userName: actor.name,
    userEmail: actor.email,
    module: "Project Management",
    action: `${decision} Tower Progress`,
    details: {
      project: context.projectName,
      towerNo: update.towerNo,
      activity: update.activity,
      status: update.toStatus,
      remarks: remarks.trim(),
    },
    recordId: update.id,
    recordRef: `${update.towerNo} · ${update.activity}`,
  });
}

/**
 * Verification was dropped (the user, 2026-12-04: the Verify page "is not required"): this approves,
 * in one go, the progress updates that were still waiting for it, then recomputes each tower they
 * touch so its evidence counters and client-ready state catch up. Returns how many it approved.
 */
export async function approveWaitingTowerUpdates(
  context: TowerProjectContext,
  updates: readonly TowerProgressUpdate[],
  actor: TowerActor,
): Promise<number> {
  const waiting = updates.filter((update) => update.verificationState === "Pending");
  if (!waiting.length) return 0;
  const verifiedAt = new Date().toISOString();
  for (let start = 0; start < waiting.length; start += 400) {
    const batch = writeBatch(db);
    waiting.slice(start, start + 400).forEach((update) => {
      batch.set(
        updateRef(context.globalProjectId, update.id),
        {
          verificationState: "Approved",
          verifiedById: actor.id,
          verifiedByName: actor.name,
          verifiedAt,
          verificationRemarks: "Approved when verification was dropped from Tower Progress.",
        },
        { merge: true },
      );
    });
    await batch.commit();
  }
  const towerIds = Array.from(new Set(waiting.map((update) => update.towerId)));
  await runLimited(towerIds, 4, (towerId) => recomputeTower(context.globalProjectId, towerId, actor));

  void logUserActivity({
    userId: actor.id,
    userName: actor.name,
    userEmail: actor.email,
    module: "Project Management",
    action: "Approve Waiting Tower Progress",
    details: { project: context.projectName, approved: waiting.length, towers: towerIds.length },
    recordRef: `${waiting.length} waiting update${waiting.length === 1 ? "" : "s"}`,
  });
  return waiting.length;
}

/** Marks which photograph on an update represents it in official reports (§18). */
export async function setReportPhoto(
  context: TowerProjectContext,
  update: TowerProgressUpdate,
  photoId: string,
  settings: TowerProgressSettings,
  actor: TowerActor,
): Promise<void> {
  const photos = update.photos.map((photo) => ({
    ...photo,
    isReportPhoto: photo.id === photoId,
  }));
  await setDoc(updateRef(context.globalProjectId, update.id), { photos }, { merge: true });
  await recomputeTower(context.globalProjectId, update.towerId, actor);
  void logUserActivity({
    userId: actor.id,
    userName: actor.name,
    userEmail: actor.email,
    module: "Project Management",
    action: "Set Tower Report Photo",
    details: { project: context.projectName, towerNo: update.towerNo, activity: update.activity },
    recordId: update.id,
    recordRef: update.towerNo,
  });
}

/**
 * Removes a progress update and its photographs.
 *
 * Kept deliberately narrow — this is for correcting a mis-keyed entry, not for tidying history. The
 * storage objects go with it, since a photograph whose claim no longer exists is unreachable from
 * the app and would otherwise accumulate forever.
 */
export async function deleteTowerProgressUpdate(
  context: TowerProjectContext,
  update: TowerProgressUpdate,
  settings: TowerProgressSettings,
  actor: TowerActor,
): Promise<void> {
  await deleteDoc(updateRef(context.globalProjectId, update.id));
  // A stretch's photographs are shared by all its spans: they stay while another span holds them.
  const shared = update.stretch
    ? !(await getDocs(
        query(updatesRef(context.globalProjectId), where("stretch.id", "==", update.stretch.id)),
      )).empty
    : false;
  if (!shared) {
    await Promise.all(
      update.photos
        .filter((photo) => photo.storagePath)
        .map((photo) => deleteObject(storageRef(storage, photo.storagePath)).catch(() => undefined)),
    );
  }
  // Its documents are its own (a stretch attaches none), so they always go with it.
  await Promise.all(
    update.documents
      .filter((document) => document.storagePath)
      .map((document) => deleteObject(storageRef(storage, document.storagePath)).catch(() => undefined)),
  );
  await recomputeTower(context.globalProjectId, update.towerId, actor);
  void logUserActivity({
    userId: actor.id,
    userName: actor.name,
    userEmail: actor.email,
    module: "Project Management",
    action: "Delete Tower Progress Update",
    details: {
      project: context.projectName,
      towerNo: update.towerNo,
      activity: update.activity,
      progressDate: update.progressDate,
      photoCount: update.photos.length,
      documentCount: update.documents.length,
    },
    recordId: update.id,
    recordRef: `${update.towerNo} · ${update.activity}`,
  });
}

/* ── Stretches (Stringing) ──────────────────────────────────────────────────────────────────── */

/** Runs `task` over `items`, at most `limit` at a time — enough to be quick, few enough that a
 *  60-span stretch does not open 60 transactions against the same project at once. */
async function runLimited<T>(items: readonly T[], limit: number, task: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const item = items[next];
      next += 1;
      await task(item);
    }
  });
  await Promise.all(workers);
}

export interface RecordStretchInput {
  activity: TowerActivity;
  /** The towers at the two ends of the stretch, and the spans it covers (from planTowerStretch). */
  fromTower: ProjectTower;
  toTower: ProjectTower;
  /** Every span between the ends, written or not — its count goes on the stretch reference. */
  spanCount: number;
  /** `nextTower`: the structure the span runs to — which of the tower's spans it is. */
  spans: ReadonlyArray<{ tower: ProjectTower; nextTower: ProjectTower; fromStatus: TowerActivityStatus; quantityM?: number }>;
  toStatus: TowerActivityStatus;
  progressDate: string;
  remarks: string;
  reason: string;
  gps?: TowerGpsFix | null;
  photos: PhotoUploadInput[];
  /** Towers whose span is saved short of its photographs under the project's `warn` rule. */
  shortfallTowerIds: readonly string[];
  customFields?: TowerCustomFieldValues;
}

/**
 * Records a stretch: one progress update per span, each carrying the stretch, then every tower
 * recomputed from its history as a single update would be.
 *
 * The photographs upload once and are attached to every span's update — one photograph of a strung
 * stretch is evidence for each span in it — so they are only removed from storage when the last
 * update that holds them goes (deleteTowerProgressUpdate / deleteTowerStretch).
 */
export async function recordTowerStretch(
  context: TowerProjectContext,
  input: RecordStretchInput,
  settings: TowerProgressSettings,
  actor: TowerActor,
): Promise<{ stretchId: string; written: number; verificationState: TowerVerificationState }> {
  if (!input.spans.length) return { stretchId: "", written: 0, verificationState: "Approved" };
  const stretchId = doc(updatesRef(context.globalProjectId)).id;
  const photos = input.photos.length
    ? await uploadPhotos(context.globalProjectId, input.spans[0].tower.id, input.activity, input.photos)
    : [];
  const verificationState: TowerVerificationState = settings.requireVerification ? "Pending" : "Approved";
  const stretch: TowerStretchRef = {
    id: stretchId,
    fromTowerId: input.fromTower.id,
    toTowerId: input.toTower.id,
    fromLocationNo: input.fromTower.locationNo ?? "",
    toLocationNo: input.toTower.locationNo ?? "",
    fromTowerNo: input.fromTower.towerNo,
    toTowerNo: input.toTower.towerNo,
    spans: input.spanCount,
  };
  const customFields = readCustomFieldValues(input.customFields ?? {});
  const shortfall = new Set(input.shortfallTowerIds);

  try {
    for (let index = 0; index < input.spans.length; index += BATCH_LIMIT) {
      const batch = writeBatch(db);
      input.spans.slice(index, index + BATCH_LIMIT).forEach((span) => {
        const payload: Record<string, unknown> = {
          towerId: span.tower.id,
          towerNo: span.tower.towerNo,
          locationNo: span.tower.locationNo ?? "",
          towerType: span.tower.towerType ?? "",
          location: span.tower.location ?? "",
          contractor: span.tower.contractor ?? "",
          // Which of the tower's spans (2026-12-15: a tower may string to several).
          spanToId: span.nextTower.id,
          activity: input.activity,
          fromStatus: span.fromStatus,
          toStatus: input.toStatus,
          progressDate: input.progressDate,
          remarks: input.remarks.trim(),
          reason: input.reason.trim(),
          photos,
          gps: input.gps ?? null,
          verificationState,
          evidenceShortfall: shortfall.has(span.tower.id),
          stretch,
          createdBy: actor.id,
          createdByName: actor.name,
          createdAt: serverTimestamp(),
        };
        if (span.quantityM !== undefined && Number.isFinite(span.quantityM) && span.quantityM > 0) {
          payload.quantityM = span.quantityM;
        }
        if (Object.keys(customFields).length) payload.customFields = customFields;
        if (verificationState === "Approved") {
          payload.verifiedById = actor.id;
          payload.verifiedByName = actor.name;
          payload.verifiedAt = new Date().toISOString();
        }
        batch.set(doc(updatesRef(context.globalProjectId)), payload);
      });
      await batch.commit();
    }
  } catch (error) {
    // Nothing written by an earlier chunk is left half-done on purpose: a stretch over 450 spans is
    // rare, and its written spans are complete updates the page lists and can remove as one.
    if (input.spans.length <= BATCH_LIMIT) {
      await Promise.all(
        photos.map((photo) => deleteObject(storageRef(storage, photo.storagePath)).catch(() => undefined)),
      );
    }
    throw error;
  }

  // Once per tower: a tower whose two spans are both in the stretch is rebuilt once.
  const towerIds = Array.from(new Set(input.spans.map((span) => span.tower.id)));
  await runLimited(towerIds, 6, (towerId) => recomputeTower(context.globalProjectId, towerId, actor));

  void logUserActivity({
    userId: actor.id,
    userName: actor.name,
    userEmail: actor.email,
    module: "Project Management",
    action: "Record Stringing Stretch",
    details: {
      project: context.projectName,
      activity: input.activity,
      from: input.fromTower.locationNo || input.fromTower.towerNo,
      to: input.toTower.locationNo || input.toTower.towerNo,
      spans: input.spans.length,
      toStatus: input.toStatus,
      progressDate: input.progressDate,
      photoCount: photos.length,
    },
    recordId: stretchId,
    recordRef: `${input.fromTower.locationNo || input.fromTower.towerNo} → ${input.toTower.locationNo || input.toTower.towerNo} · ${input.activity}`,
  });

  return { stretchId, written: input.spans.length, verificationState };
}

/** Approves or rejects every update of a stretch still awaiting a decision, then recomputes. */
export async function decideTowerStretch(
  context: TowerProjectContext,
  updates: readonly TowerProgressUpdate[],
  decision: Exclude<TowerVerificationState, "Pending">,
  remarks: string,
  actor: TowerActor,
): Promise<number> {
  const pending = updates.filter((update) => update.verificationState === "Pending");
  for (let index = 0; index < pending.length; index += BATCH_LIMIT) {
    const batch = writeBatch(db);
    pending.slice(index, index + BATCH_LIMIT).forEach((update) => {
      batch.set(
        updateRef(context.globalProjectId, update.id),
        {
          verificationState: decision,
          verifiedById: actor.id,
          verifiedByName: actor.name,
          verifiedAt: new Date().toISOString(),
          verificationRemarks: remarks.trim(),
        },
        { merge: true },
      );
    });
    await batch.commit();
  }
  await runLimited(
    Array.from(new Set(pending.map((update) => update.towerId))),
    6,
    (towerId) => recomputeTower(context.globalProjectId, towerId, actor),
  );
  const first = pending[0];
  if (first) {
    void logUserActivity({
      userId: actor.id,
      userName: actor.name,
      userEmail: actor.email,
      module: "Project Management",
      action: `${decision} Stringing Stretch`,
      details: { project: context.projectName, activity: first.activity, spans: pending.length, remarks: remarks.trim() },
      recordId: first.stretch?.id,
      recordRef: first.stretch ? `${first.stretch.fromLocationNo || first.stretch.fromTowerNo} → ${first.stretch.toLocationNo || first.stretch.toTowerNo}` : first.towerNo,
    });
  }
  return pending.length;
}

/** Removes a stretch — every update it wrote, and its photographs — then recomputes the towers. */
export async function deleteTowerStretch(
  context: TowerProjectContext,
  updates: readonly TowerProgressUpdate[],
  actor: TowerActor,
): Promise<void> {
  for (let index = 0; index < updates.length; index += BATCH_LIMIT) {
    const batch = writeBatch(db);
    updates.slice(index, index + BATCH_LIMIT).forEach((update) => batch.delete(updateRef(context.globalProjectId, update.id)));
    await batch.commit();
  }
  const paths = Array.from(
    new Set(updates.flatMap((update) => update.photos.map((photo) => photo.storagePath)).filter(Boolean)),
  );
  await Promise.all(paths.map((path) => deleteObject(storageRef(storage, path)).catch(() => undefined)));
  await runLimited(
    Array.from(new Set(updates.map((update) => update.towerId))),
    6,
    (towerId) => recomputeTower(context.globalProjectId, towerId, actor),
  );
  const first = updates[0];
  if (first) {
    void logUserActivity({
      userId: actor.id,
      userName: actor.name,
      userEmail: actor.email,
      module: "Project Management",
      action: "Delete Stringing Stretch",
      details: { project: context.projectName, activity: first.activity, spans: updates.length, progressDate: first.progressDate },
      recordId: first.stretch?.id,
      recordRef: first.stretch ? `${first.stretch.fromLocationNo || first.stretch.fromTowerNo} → ${first.stretch.toLocationNo || first.stretch.toTowerNo}` : first.towerNo,
    });
  }
}

/* ── Device capture helpers ─────────────────────────────────────────────────────────────────── */

/**
 * Reads a GPS fix from the browser, resolving to null rather than throwing.
 *
 * A refused or unavailable fix must not block a progress update: the project setting decides whether
 * GPS is mandatory, and the caller enforces that. Silently succeeding with no fix, on a project that
 * requires one, would be the worse failure.
 */
export function captureGpsFix(timeoutMs = 12_000): Promise<TowerGpsFix | null> {
  if (typeof navigator === "undefined" || !navigator.geolocation) return Promise.resolve(null);
  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (position) =>
        resolve({
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
          accuracyM: Number.isFinite(position.coords.accuracy)
            ? Math.round(position.coords.accuracy)
            : undefined,
          capturedAt: new Date(position.timestamp).toISOString(),
        }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 60_000 },
    );
  });
}

/** Today as a date key, in the device's local timezone — site dates are always local dates. */
export function todayKey(): string {
  return toDateKey(new Date());
}
