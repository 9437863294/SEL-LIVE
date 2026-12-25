import 'server-only';

/** Hours and days of the app itself: one document per service, part and hour, and per day. */

import { MONITORING_COLLECTIONS as C } from '../collections';
import { PARTS, decodePart, encodePart, mergeParts, type Part, type Parts } from '../app/tally';
import { DAY_MS, HOUR_MS, dayStartMs, hourKeyOf } from '../time';
import { ShortCache } from './cache';
import { NEW_CHECKPOINT, db, type Checkpoint } from './store';

const hourId = (service: string, part: Part, hour: number) => `${service}~${part}~${hourKeyOf(hour)}`;
const dayId = (service: string, part: Part, day: string) => `${service}~${part}~${day}`;

/** Days gone by do not change any more; a screen opened again need not read them again. */
const settled = new ShortCache<Partial<Parts> | null>(30 * 60_000, 600);
const SETTLED_AFTER = 2 * DAY_MS;
export const forgetApp = (): void => settled.clear();

async function readMany(collection: string, wanted: Array<{ id: string; at: number }>): Promise<Array<Partial<Parts> | null>> {
  const now = Date.now();
  const ask = async (ids: string[]): Promise<Array<Partial<Parts> | null>> => {
    const out: Array<Partial<Parts> | null> = [];
    for (let i = 0; i < ids.length; i += 300) {
      const documents = await db().getAll(...ids.slice(i, i + 300).map((id) => db().collection(collection).doc(id)));
      out.push(...documents.map((document) => (document.exists ? decodePart(document.data()!.data) : null)));
    }
    return out;
  };
  const old = wanted.filter((item) => now - item.at > SETTLED_AFTER);
  // Asked for together, handed out one by one: the first to need any of them asks for all that are missing.
  let asked: Promise<Map<string, Partial<Parts> | null>> | null = null;
  const missing: string[] = [];
  const fromAll = (id: string) => {
    missing.push(id);
    asked ??= Promise.resolve().then(async () => new Map((await ask(missing)).map((value, i) => [missing[i], value])));
    return asked.then((found) => found.get(id) ?? null);
  };
  const [held, fresh] = await Promise.all([
    Promise.all(old.map(async (item) => [item.id, await settled.get(`${collection}/${item.id}`, () => fromAll(item.id))] as const)),
    (async () => {
      const recent = wanted.filter((item) => now - item.at <= SETTLED_AFTER).map((item) => item.id);
      return (await ask(recent)).map((value, i) => [recent[i], value] as const);
    })(),
  ]);
  const found = new Map([...held, ...fresh]);
  return wanted.map((item) => found.get(item.id) ?? null);
}

const together = (list: Array<Partial<Parts> | null>, parts: readonly Part[]): Array<Partial<Parts> | null> =>
  Array.from({ length: list.length / parts.length }, (_, i) => {
    const own = list.slice(i * parts.length, (i + 1) * parts.length).filter((item) => item !== null);
    return own.length ? (Object.assign({}, ...own) as Partial<Parts>) : null;
  });

/** For each hour, its parts; null where nothing was collected. */
export const readAppHours = async (service: string, parts: readonly Part[], hours: readonly number[]) =>
  together(await readMany(C.appHourly, hours.flatMap((hour) => parts.map((part) => ({ id: hourId(service, part, hour), at: hour })))), parts);
export const readAppDays = async (service: string, parts: readonly Part[], days: readonly string[]) =>
  together(await readMany(C.appDaily, days.flatMap((day) => parts.map((part) => ({ id: dayId(service, part, day), at: dayStartMs(day) })))), parts);

async function write(collection: string, documents: Array<{ id: string; data: FirebaseFirestore.DocumentData }>): Promise<void> {
  // A document may hold hundreds of kilobytes, and one commit ten megabytes.
  for (let i = 0; i < documents.length; i += 25) {
    const batch = db().batch();
    for (const { id, data } of documents.slice(i, i + 25)) batch.set(db().collection(collection).doc(id), data);
    await batch.commit();
  }
  settled.clear();
}

/** The parts read from the log. Sessions come from elsewhere and are written by themselves. */
export const LOG_PARTS = PARTS.filter((part) => part !== 'sessions');

export const writeAppHours = (service: string, hours: ReadonlyMap<number, Partial<Parts>>, parts: readonly Part[], now: number): Promise<void> =>
  write(
    C.appHourly,
    [...hours].flatMap(([hour, value]) => parts.map((part) => ({ id: hourId(service, part, hour), data: { service, part, hour: hourKeyOf(hour), startMs: hour, data: encodePart(value, part), collectedAt: now } }))),
  );

/** Work a day out from its stored hours. */
export async function rebuildAppDay(service: string, day: string, now: number): Promise<void> {
  const start = dayStartMs(day);
  const hours = Array.from({ length: DAY_MS / HOUR_MS }, (_, i) => start + i * HOUR_MS);
  // One part at a time: a whole day of everything at once is more than a small server should hold.
  for (const part of PARTS) {
    const found = (await readAppHours(service, [part], hours)).filter((item) => item !== null);
    if (found.length) await write(C.appDaily, [{ id: dayId(service, part, day), data: { service, part, day, startMs: start, data: encodePart(mergeParts(found), part), hours: found.length, collectedAt: now } }]);
  }
}

const checkpointRef = (project: string) => db().collection(C.checkpoints).doc(`app~${project}`);
export const readAppCheckpoint = async (project: string): Promise<Checkpoint> => ({ ...NEW_CHECKPOINT, ...((await checkpointRef(project).get()).data() as Partial<Checkpoint> | undefined) });
export const saveAppCheckpoint = (project: string, checkpoint: Checkpoint) => checkpointRef(project).set({ ...checkpoint });
