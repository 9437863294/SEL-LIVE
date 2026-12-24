/**
 * Runs the app's browser Firestore code (`src/lib/*-service.ts` and the like) in a test, against a
 * database in memory: importing this file puts it in place of `firebase/firestore` and
 * `@/lib/firebase`, and lets `@/…` and extensionless imports find their source file.
 *
 * It keeps the rules of the real SDK that code can get wrong without a word until it is live:
 * - a transaction must do all its reads before its first write, and starts over when something it
 *   read has changed by the time it saves;
 * - one that was saved is run again when its answer is lost (`loseAnswer`);
 * - `undefined` is refused anywhere in a document, and `serverTimestamp()` inside an array;
 * - `update` needs the document to be there.
 *
 *   import { list, read, reset } from './helpers/browser-firestore.mjs';
 *   const { decideMcDocument } = await import('../src/lib/project-management-mc-service.ts');
 */

import { existsSync, statSync } from 'node:fs';
import { registerHooks } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/* ── Modules ────────────────────────────────────────────────────────────────────────────────── */

const SRC = path.resolve(fileURLToPath(new URL('../../src', import.meta.url)));
const STUBS = {
  '@/lib/firebase': 'export const db = { type: "firestore" }; export const storage = {}; export const auth = { currentUser: null };',
  // Opened as its file is read, before anything is stored.
  '@/lib/firebase-storage': 'export const storage = {};',
  'firebase/storage': ['deleteObject', 'getDownloadURL', 'getMetadata', 'ref', 'uploadBytes', 'uploadBytesResumable']
    .map((name) => `export const ${name} = () => { throw new Error("Storage is not part of this test"); };`)
    .join('\n'),
};
const findFile = (base) =>
  [base, `${base}.ts`, `${base}.tsx`, path.join(base, 'index.ts')].find(
    (candidate) => existsSync(candidate) && statSync(candidate).isFile(),
  );

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'firebase/firestore') return { url: import.meta.url, shortCircuit: true };
    if (Object.hasOwn(STUBS, specifier)) return { url: `stub:${specifier}`, shortCircuit: true };
    const isRelative = specifier.startsWith('./') || specifier.startsWith('../');
    const base = specifier.startsWith('@/')
      ? path.join(SRC, specifier.slice(2))
      : isRelative && context.parentURL?.startsWith('file:') && !context.parentURL.includes('node_modules')
        ? path.resolve(path.dirname(fileURLToPath(context.parentURL)), specifier)
        : '';
    const file = base && findFile(base);
    return file ? { url: pathToFileURL(file).href, shortCircuit: true } : nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.startsWith('stub:')) return { format: 'module', source: STUBS[url.slice(5)], shortCircuit: true };
    return nextLoad(url, context);
  },
});

/* ── The database ───────────────────────────────────────────────────────────────────────────── */

/** Document path → { data, version }. */
let documents = new Map();
/** Path prefix → the error reading it gives. */
let faults = new Map();
let beforeCommit = null;
let answersToLose = 0;
let version = 0;
let ids = 0;
let clock = 0;

/** Empties the database, then puts these documents in it: `{ 'projects/p1/boqItems/b1': { … } }`. */
export function reset(seed = {}, now = '2026-12-24T10:00:00+05:30') {
  documents = new Map();
  faults = new Map();
  beforeCommit = null;
  answersToLose = 0;
  clock = new Date(now).getTime();
  for (const [at, data] of Object.entries(seed)) store(at, resolveValue(undefined, data));
}
export const setNow = (now) => {
  clock = new Date(now).getTime();
};
/** Puts one document in the database, over what is at that path, and leaves the rest and the clock alone. */
export const place = (at, data) => store(at, resolveValue(undefined, data));
/** The document at a path, or undefined. */
export const read = (at) => cloneOf(documents.get(at)?.data);
/** The documents of a collection, each with its `id`. */
export const list = (at) =>
  [...documents]
    .filter(([key]) => parentOf(key) === at)
    .map(([key, { data }]) => ({ ...cloneOf(data), id: idOf(key) }));
/** Makes every read under a path fail until the next `reset`. */
export const failReads = (prefix, message = 'unavailable') => {
  faults.set(prefix, Object.assign(new Error(message), { code: message }));
};
export const mendReads = () => faults.clear();
/** Runs once, just before the next transaction saves: what somebody else does at the same moment. */
export const meanwhile = (action) => {
  beforeCommit = action;
};
/**
 * The next transaction is saved but the connection drops before its answer arrives, so it is run once
 * more, as the SDK does by itself.
 */
export const loseAnswer = () => {
  answersToLose = 1;
};

const parentOf = (at) => at.slice(0, at.lastIndexOf('/'));
const idOf = (at) => at.slice(at.lastIndexOf('/') + 1);

function store(at, data) {
  documents.set(at, { data, version: (version += 1) });
}
function checkReadable(at) {
  for (const [prefix, error] of faults) if (at === prefix || at.startsWith(`${prefix}/`)) throw error;
}

/* ── Values ─────────────────────────────────────────────────────────────────────────────────── */

export class Timestamp {
  constructor(seconds, nanoseconds) {
    this.seconds = seconds;
    this.nanoseconds = nanoseconds;
  }
  static fromMillis = (millis) => new Timestamp(Math.floor(millis / 1000), (millis % 1000) * 1e6);
  static fromDate = (date) => Timestamp.fromMillis(date.getTime());
  /** A millisecond later each time, so that what happened first reads as first. */
  static now = () => Timestamp.fromMillis((clock += 1));
  toMillis() {
    return this.seconds * 1000 + this.nanoseconds / 1e6;
  }
  toDate() {
    return new Date(this.toMillis());
  }
}

class Sentinel {
  constructor(kind, values) {
    this.kind = kind;
    this.values = values;
  }
}
export const serverTimestamp = () => new Sentinel('serverTimestamp');
export const deleteField = () => new Sentinel('deleteField');
export const arrayUnion = (...values) => new Sentinel('arrayUnion', values);
export const arrayRemove = (...values) => new Sentinel('arrayRemove', values);

const isMap = (value) =>
  value !== null &&
  typeof value === 'object' &&
  !Array.isArray(value) &&
  !(value instanceof Timestamp) &&
  !(value instanceof Date) &&
  !(value instanceof Sentinel);

function cloneOf(value) {
  if (value instanceof Timestamp) return Timestamp.fromMillis(value.toMillis());
  if (value instanceof Date) return Timestamp.fromDate(value);
  if (Array.isArray(value)) return value.map(cloneOf);
  return isMap(value) ? Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, cloneOf(entry)])) : value;
}

function checkValue(value, field, isInArray = false) {
  if (value === undefined) throw new Error(`Unsupported field value: undefined (found in field ${field})`);
  if (value instanceof Sentinel) {
    if (isInArray) throw new Error(`${value.kind}() is not currently supported inside arrays (found in field ${field})`);
    for (const [index, entry] of (value.values ?? []).entries()) checkValue(entry, `${field}.${index}`, true);
  } else if (Array.isArray(value)) {
    if (value.some(Array.isArray)) throw new Error(`Nested arrays are not supported (found in field ${field})`);
    for (const [index, entry] of value.entries()) checkValue(entry, `${field}.${index}`, true);
  } else if (isMap(value)) {
    for (const [key, entry] of Object.entries(value)) checkValue(entry, field ? `${field}.${key}` : key, isInArray);
  }
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** What a field becomes; undefined when it is taken out. */
function resolveValue(current, value) {
  if (value instanceof Sentinel) {
    if (value.kind === 'serverTimestamp') return Timestamp.fromMillis(clock);
    if (value.kind === 'deleteField') return undefined;
    const kept = Array.isArray(current) ? current : [];
    const values = value.values.map(cloneOf);
    return value.kind === 'arrayRemove'
      ? kept.filter((entry) => !values.some((gone) => same(gone, entry)))
      : [...kept, ...values.filter((entry) => !kept.some((known) => same(known, entry)))];
  }
  return isMap(value) ? mergeInto({}, value) : cloneOf(value);
}

function mergeInto(target, source, isDeep = false) {
  const merged = { ...target };
  for (const [key, value] of Object.entries(source)) {
    const next = isDeep && isMap(value) && isMap(merged[key]) ? mergeInto(merged[key], value, true) : resolveValue(merged[key], value);
    if (next === undefined) delete merged[key];
    else merged[key] = next;
  }
  return merged;
}

/* ── References and queries ─────────────────────────────────────────────────────────────────── */

const joined = (parent, segments) => [parent.path ?? '', ...segments].filter(Boolean).join('/');

export const collection = (parent, ...segments) => ({ type: 'collection', path: joined(parent, segments), wheres: [] });
export function doc(parent, ...segments) {
  const at = parent.type === 'collection' && !segments.length ? `${parent.path}/auto${String((ids += 1)).padStart(4, '0')}` : joined(parent, segments);
  if (at.split('/').length % 2) throw new Error(`Invalid document reference: ${at}`);
  return { type: 'document', path: at, id: idOf(at) };
}
export const where = (field, operator, value) => ({ field, operator, value });
export const query = (source, ...constraints) => ({ ...source, wheres: [...source.wheres, ...constraints] });

const MATCHES = {
  '==': (stored, value) => same(stored, value),
  in: (stored, value) => value.some((entry) => same(stored, entry)),
  'array-contains': (stored, value) => Array.isArray(stored) && stored.some((entry) => same(entry, value)),
};

const snapshotOf = (reference) => {
  const data = documents.get(reference.path)?.data;
  return { id: reference.id, ref: reference, exists: () => data !== undefined, data: () => cloneOf(data) };
};

export async function getDoc(reference) {
  checkReadable(reference.path);
  return snapshotOf(reference);
}
export async function getDocs(source) {
  checkReadable(source.path);
  const docs = [...documents.keys()]
    .filter((at) => parentOf(at) === source.path)
    .sort()
    .map((at) => snapshotOf({ type: 'document', path: at, id: idOf(at) }))
    .filter((entry) => source.wheres.every(({ field, operator, value }) => MATCHES[operator](entry.data()[field], value)));
  return { docs, size: docs.length, empty: !docs.length, forEach: (visit) => docs.forEach(visit) };
}
export { getDoc as getDocFromServer, getDocs as getDocsFromServer };

/* ── Writes ─────────────────────────────────────────────────────────────────────────────────── */

function write({ kind, reference, data, options }) {
  const at = reference.path;
  const current = documents.get(at)?.data;
  if (kind === 'delete') {
    documents.delete(at);
    version += 1;
    return;
  }
  if (kind === 'update') {
    if (!current) throw new Error(`No document to update: ${at}`);
    const next = { ...current };
    for (const [field, value] of Object.entries(data)) {
      const parts = field.split('.');
      const last = parts.pop();
      let place = next;
      for (const part of parts) place = place[part] = { ...(place[part] ?? {}) };
      const resolved = resolveValue(place[last], value);
      if (resolved === undefined) delete place[last];
      else place[last] = resolved;
    }
    store(at, next);
    return;
  }
  store(at, options?.merge ? mergeInto(current ?? {}, data, true) : resolveValue(undefined, data));
}

/** `set`, `update` and `delete` as a batch and a transaction offer them. */
function writer(onWrite) {
  const target = {
    set(reference, data, options) {
      checkValue(data, '');
      onWrite({ kind: 'set', reference, data, options });
      return target;
    },
    update(reference, data) {
      checkValue(data, '');
      onWrite({ kind: 'update', reference, data });
      return target;
    },
    delete(reference) {
      onWrite({ kind: 'delete', reference });
      return target;
    },
  };
  return target;
}

export async function setDoc(reference, data, options) {
  writer(write).set(reference, data, options);
}
export async function updateDoc(reference, data) {
  writer(write).update(reference, data);
}
export async function deleteDoc(reference) {
  write({ kind: 'delete', reference });
}
export async function addDoc(source, data) {
  const reference = doc(source);
  await setDoc(reference, data);
  return reference;
}
export function writeBatch() {
  const writes = [];
  const batch = writer((entry) => writes.push(entry));
  batch.commit = async () => writes.forEach(write);
  return batch;
}

export async function runTransaction(_db, run) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const reads = new Map();
    const writes = [];
    const transaction = writer((entry) => writes.push(entry));
    transaction.get = async (reference) => {
      if (writes.length) throw new Error('Firestore transactions require all reads to be executed before all writes.');
      checkReadable(reference.path);
      reads.set(reference.path, documents.get(reference.path)?.version ?? 0);
      return snapshotOf(reference);
    };
    const result = await run(transaction);
    const other = beforeCommit;
    beforeCommit = null;
    if (other) await other();
    if ([...reads].every(([at, seen]) => (documents.get(at)?.version ?? 0) === seen)) {
      const missing = writes.find((entry) => entry.kind === 'update' && !documents.has(entry.reference.path));
      if (missing) throw new Error(`No document to update: ${missing.reference.path}`);
      writes.forEach(write);
      if (!answersToLose) return result;
      answersToLose -= 1;
    }
  }
  throw new Error('The transaction kept clashing with other writes.');
}
