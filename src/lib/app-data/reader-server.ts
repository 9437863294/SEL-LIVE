import 'server-only';

import type { DocumentSnapshot, Query } from 'firebase-admin/firestore';
import { getFirebaseAdminFirestore } from '@/lib/firebase-admin';
import type { RawDoc, Reader } from './types';

/**
 * Reads whole collections for the sources, a few fields at a time, and keeps each for a minute: one
 * question often reads the same collection several times, and so does the next person's. What is kept
 * is unfiltered; who may see which row is decided afterwards, per person, by the source.
 *
 * The server has little memory, so both a collection and everything kept together have a ceiling.
 */

const KEEP_MS = 60_000;
/** The most rows read from one collection. Beyond it the answer says some may be missing. */
const ROWS_MAX = 15_000;
/** The most rows kept between questions, over all collections. */
const KEPT_ROWS_MAX = 30_000;

interface Kept {
  at: number;
  rows: number;
  docs: Promise<RawDoc[]>;
}

const kept = new Map<string, Kept>();
/** Collections found longer than `ROWS_MAX`, by name. */
const cutShort = new Set<string>();

/** Timestamps as `Date`, however deep; references and other SDK objects are of no use here. */
function plain(value: unknown): unknown {
  if (value === null || typeof value !== 'object') return value;
  if (value instanceof Date) return value;
  if (typeof (value as { toDate?: unknown }).toDate === 'function') return (value as { toDate: () => Date }).toDate();
  if (Array.isArray(value)) return value.map(plain);
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return null;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, plain(item)]));
}

const raw = (doc: DocumentSnapshot): RawDoc => ({ id: doc.id, path: doc.ref.path, data: plain(doc.data() ?? {}) as Record<string, unknown> });

function makeRoom(now: number): void {
  for (const [key, entry] of kept) if (now - entry.at > KEEP_MS) kept.delete(key);
  let rows = [...kept.values()].reduce((sum, entry) => sum + entry.rows, 0);
  for (const [key, entry] of kept) {
    if (rows <= KEPT_ROWS_MAX) break;
    kept.delete(key);
    rows -= entry.rows;
  }
}

/** One query's documents, kept for a minute under `key`. Also what the Project Dashboard asks for one project's rows with. */
export function readAll(key: string, name: string, query: Query, fields: readonly string[]): Promise<RawDoc[]> {
  const now = Date.now();
  const found = kept.get(key);
  if (found && now - found.at <= KEEP_MS) return found.docs;
  const entry: Kept = { at: now, rows: 0, docs: Promise.resolve([]) };
  entry.docs = query
    .select(...fields)
    .limit(ROWS_MAX + 1)
    .get()
    .then((snapshot) => {
      if (snapshot.size > ROWS_MAX) cutShort.add(name);
      else cutShort.delete(name);
      entry.rows = Math.min(snapshot.size, ROWS_MAX);
      const docs = snapshot.docs.slice(0, ROWS_MAX).map(raw);
      makeRoom(Date.now());
      return docs;
    })
    .catch((error) => {
      kept.delete(key);
      throw error;
    });
  kept.set(key, entry);
  return entry.docs;
}

/** A reader for one question. `cut()` says whether anything it read was longer than it reads. */
export function serverReader(): Reader & { cut: () => boolean } {
  const db = getFirebaseAdminFirestore();
  const names = new Set<string>();
  const keyOf = (kind: string, name: string, fields: readonly string[]) => `${kind}:${name}:${[...fields].sort().join(',')}`;
  return {
    all(collection, fields) {
      names.add(collection);
      return readAll(keyOf('all', collection, fields), collection, db.collection(collection), fields);
    },
    recent(collection, fields, dateField, from) {
      names.add(collection);
      return readAll(keyOf(`recent:${dateField}:${from}`, collection, fields), collection, db.collection(collection).where(dateField, '>=', from), fields);
    },
    group(name, fields) {
      names.add(name);
      return readAll(keyOf('group', name, fields), name, db.collectionGroup(name), fields);
    },
    async one(path) {
      const doc = await db.doc(path).get();
      return doc.exists ? raw(doc) : null;
    },
    cut: () => [...names].some((name) => cutShort.has(name)),
  };
}
