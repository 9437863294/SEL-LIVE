import 'server-only';

/**
 * What the module keeps, one document per resource and hour, and one per resource and day. Ids are
 * worked out from what a document holds, so collecting the same hour twice writes the same document,
 * and a screen can fetch exactly the documents it needs without a query or an index.
 */

import { getFirebaseAdminFirestore } from '@/lib/firebase-admin';

import { decodeCells, encodeCells, type Cells, type Point } from '../aggregate';
import { MONITORING_COLLECTIONS as C } from '../collections';
import type { ResourceKind } from '../metrics';
import type { Slot } from '../peaks';
import { readSettings, type MonitoringSettings } from '../settings';
import { DAY_MS, dayStartMs, hourKeyOf } from '../time';
import type { CollectionRun, Resource } from '../types';
import { ownProjectId } from './google';

export const db = () => getFirebaseAdminFirestore();

const slug = (value: string) => value.replace(/[^A-Za-z0-9.-]+/g, '_');
export const resourceId = (project: string, kind: ResourceKind, region: string, name: string): string => [project, kind, region, name].map(slug).join('~');

export interface HourRecord {
  resource: string;
  kind: ResourceKind;
  hour: number;
  slots: Array<Cells | null>;
}
export interface DayRecord {
  resource: string;
  kind: ResourceKind;
  day: string;
  total: Cells;
  /** One per hour of the day; null where the hour was not measured. */
  hours: Array<Point | null>;
  slots: Slot[];
}

const hourId = (resource: string, hour: number) => `${resource}~${hourKeyOf(hour)}`;
const dayId = (resource: string, day: string) => `${resource}~${day}`;

/** Slots as columns: the times follow from the day, and names are not repeated 288 times. */
const packSlots = (slots: Slot[]) =>
  JSON.stringify({ requests: slots.map((s) => s.requests), s5: slots.map((s) => s.s5), cpu: slots.map((s) => s.cpu), memory: slots.map((s) => s.memory), p95: slots.map((s) => s.p95), instances: slots.map((s) => s.instances), t: slots.map((s) => s.t) });
function unpackSlots(text: unknown): Slot[] {
  if (typeof text !== 'string') return [];
  const columns = JSON.parse(text) as { [K in keyof Slot]: Array<Slot[K]> };
  return columns.t.map((t, i) => ({ t, requests: columns.requests[i], s5: columns.s5[i], cpu: columns.cpu[i], memory: columns.memory[i], p95: columns.p95[i], instances: columns.instances[i] }));
}

/** Documents old enough not to change again, kept in memory for the next screen. */
const settled = new Map<string, HourRecord | DayRecord>();
const SETTLED_MAX = 1000;
const SETTLED_AFTER = 3 * DAY_MS;
export const forgetSettled = (): void => settled.clear();

async function readMany<T extends HourRecord | DayRecord>(collection: string, wanted: Array<{ id: string; at: number }>, read: (data: FirebaseFirestore.DocumentData) => T): Promise<T[]> {
  const out: T[] = [];
  const ask: typeof wanted = [];
  for (const item of wanted) {
    const held = settled.get(item.id);
    if (held) out.push(held as T);
    else ask.push(item);
  }
  for (let i = 0; i < ask.length; i += 300) {
    const part = ask.slice(i, i + 300);
    const documents = await db().getAll(...part.map((item) => db().collection(collection).doc(item.id)));
    documents.forEach((document, index) => {
      if (!document.exists) return;
      const record = read(document.data()!);
      out.push(record);
      if (Date.now() - part[index].at < SETTLED_AFTER) return;
      if (settled.size >= SETTLED_MAX) settled.delete(settled.keys().next().value!);
      settled.set(part[index].id, record);
    });
  }
  return out;
}

export const readHours = (resources: readonly string[], hours: readonly number[]): Promise<HourRecord[]> =>
  readMany(
    C.hourly,
    resources.flatMap((resource) => hours.map((hour) => ({ id: hourId(resource, hour), at: hour }))),
    (data) => ({ resource: data.resource, kind: data.kind, hour: data.startMs, slots: decodeCells(data.slots) }),
  );

export const readDays = (resources: readonly string[], days: readonly string[]): Promise<DayRecord[]> =>
  readMany(
    C.daily,
    resources.flatMap((resource) => days.map((day) => ({ id: dayId(resource, day), at: dayStartMs(day) }))),
    (data) => ({ resource: data.resource, kind: data.kind, day: data.day, total: decodeCells(data.total)[0] ?? { sums: {}, gauges: {}, hists: {} }, hours: JSON.parse(data.hours), slots: unpackSlots(data.slots) }),
  );

async function writeAll(collection: string, documents: Array<{ id: string; data: FirebaseFirestore.DocumentData }>): Promise<void> {
  for (let i = 0; i < documents.length; i += 200) {
    const batch = db().batch();
    for (const { id, data } of documents.slice(i, i + 200)) {
      settled.delete(id);
      batch.set(db().collection(collection).doc(id), data);
    }
    await batch.commit();
  }
}

export const writeHours = (records: readonly HourRecord[], now: number): Promise<void> =>
  writeAll(
    C.hourly,
    records.map(({ resource, kind, hour, slots }) => ({ id: hourId(resource, hour), data: { resource, kind, hour: hourKeyOf(hour), startMs: hour, slots: encodeCells(slots), collectedAt: now } })),
  );
export const writeDays = (records: readonly DayRecord[], now: number): Promise<void> =>
  writeAll(
    C.daily,
    records.map(({ resource, kind, day, total, hours, slots }) => ({
      id: dayId(resource, day),
      data: { resource, kind, day, startMs: dayStartMs(day), total: encodeCells([total]), hours: JSON.stringify(hours), slots: packSlots(slots), hoursMeasured: hours.filter(Boolean).length, collectedAt: now },
    })),
  );

/** Remove what is older than the retention, a bounded number at a time. Returns how many went. */
export async function removeOld(collection: 'hourly' | 'daily' | 'appHourly' | 'appDaily', before: number, limit: number): Promise<number> {
  let removed = 0;
  while (removed < limit) {
    const { docs } = await db().collection(C[collection]).where('startMs', '<', before).limit(Math.min(300, limit - removed)).get();
    if (!docs.length) break;
    const batch = db().batch();
    for (const document of docs) batch.delete(document.ref);
    await batch.commit();
    removed += docs.length;
  }
  return removed;
}

/* ── resources ───────────────────────────────────────────────────────────────────────────────── */

export async function readResources(settings: MonitoringSettings): Promise<Resource[]> {
  const { docs } = await db().collection(C.resources).get();
  const environments = new Map(projectsOf(settings).map((project) => [project.id, project.environment]));
  return docs
    .map((document) => document.data())
    .filter((data) => environments.has(data.project))
    .map((data) => ({
      id: data.id,
      project: data.project,
      environment: environments.get(data.project)!,
      kind: data.kind,
      name: data.name,
      region: data.region,
      firstSeenAt: data.firstSeenAt ?? null,
      lastSeenAt: data.lastSeenAt ?? null,
      syncedAt: data.syncedAt ?? null,
      config: data.config ?? null,
      configError: data.configError ?? null,
    }));
}

/* ── settings ────────────────────────────────────────────────────────────────────────────────── */

const settingsRef = () => db().collection(C.settings).doc('main');
export const loadSettings = async (): Promise<MonitoringSettings> => readSettings((await settingsRef().get()).data());
export const storeSettings = (settings: MonitoringSettings, by: { id: string; name: string }, now: number) =>
  settingsRef().set({ ...settings, updatedAt: now, updatedById: by.id, updatedByName: by.name });

/** The projects watched: the ones listed on Settings, else the app's own. */
export function projectsOf(settings: MonitoringSettings): Array<{ id: string; environment: string }> {
  if (settings.projects.length) return settings.projects;
  const own = ownProjectId();
  return own ? [{ id: own, environment: 'Production' }] : [];
}

/* ── where collection has got to ─────────────────────────────────────────────────────────────── */

export interface Checkpoint {
  /** Every hour before this one was collected. */
  forwardTo: number | null;
  /** The earliest hour asked for, and the earliest that held anything. */
  backfillFrom: number | null;
  dataFrom: number | null;
  backfillDone: boolean;
  /** Days without any data in a row, going back. */
  emptyDays: number;
  /** The first hour browsers or the app's own tracker reported in: the log goes back further than they do. */
  reportsFrom?: number | null;
  /** Stretches with nothing in the log. Nothing happened in them, or nothing was kept: an earlier entry tells. */
  silent?: Array<{ from: number; to: number }>;
  lastSuccessAt: number | null;
  lastAttemptAt: number | null;
  lastError: string | null;
  runs: CollectionRun[];
}
export const NEW_CHECKPOINT: Checkpoint = { forwardTo: null, backfillFrom: null, dataFrom: null, backfillDone: false, emptyDays: 0, lastSuccessAt: null, lastAttemptAt: null, lastError: null, runs: [] };

const checkpointRef = (project: string) => db().collection(C.checkpoints).doc(`project~${slug(project)}`);
export const readCheckpoint = async (project: string): Promise<Checkpoint> => ({ ...NEW_CHECKPOINT, ...((await checkpointRef(project).get()).data() as Partial<Checkpoint> | undefined) });
export const saveCheckpoint = (project: string, checkpoint: Checkpoint) => checkpointRef(project).set({ ...checkpoint });

/* ── one run at a time ───────────────────────────────────────────────────────────────────────── */

export const LEASE_MS = 6 * 60_000;
const leaseRef = (name: string) => db().collection(C.checkpoints).doc(`lease~${name}`);

/** Take the lease, or renew it for the same holder. False: somebody else is running. */
export function takeLease(name: string, holder: string, now: number): Promise<boolean> {
  return db().runTransaction(async (transaction) => {
    const ref = leaseRef(name);
    const held = (await transaction.get(ref)).data();
    if (held && held.holder !== holder && held.until > now) return false;
    transaction.set(ref, { holder, until: now + LEASE_MS });
    return true;
  });
}
export function dropLease(name: string, holder: string): Promise<void> {
  return db().runTransaction(async (transaction) => {
    const ref = leaseRef(name);
    const held = (await transaction.get(ref)).data();
    if (held?.holder === holder) transaction.set(ref, { holder, until: 0 });
  });
}

/** Two uptime checks of one host have the same name: then their own ID stands beside it. */
export const namedApart = <T extends { id: string; name: string }>(resources: readonly T[]): T[] =>
  resources.map((resource) => (resources.some((other) => other.id !== resource.id && other.name === resource.name) ? { ...resource, name: `${resource.name} (${resource.id.split('~').at(-1)})` } : resource));
