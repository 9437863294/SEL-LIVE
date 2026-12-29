/**
 * An in-memory stand-in for the slice of the Firebase Admin Firestore API the trip-claims services
 * use: documents, equality / `in` / `array-contains` / `>=` queries, transactions, batches and
 * `FieldValue.arrayUnion`. Enough to run the real server code end to end without touching a database.
 *
 * Transactions buffer their writes and apply them on success, so a rule that throws half-way leaves
 * nothing behind — the property the services rely on. There are no retries or contention, unless
 * the database is made with `{ serialTransactions: true }`: then transactions started together run
 * one after another, which is what the real one's isolation amounts to.
 */

const clone = (value) => (value === undefined ? undefined : structuredClone(value));
let counter = 0;
const autoId = () => `auto${String(++counter).padStart(4, '0')}`;

export const FieldValue = {
  arrayUnion: (...values) => ({ __op: 'arrayUnion', values }),
  serverTimestamp: () => ({ __op: 'serverTimestamp' }),
  increment: (by) => ({ __op: 'increment', by }),
  delete: () => ({ __op: 'delete' }),
};

/** Stored as plain data, as every value here is: read back, it has `ms` and no methods. */
export class Timestamp {
  constructor(ms) {
    this.ms = ms;
  }
  static now() {
    return new Timestamp(Date.now());
  }
  static fromMillis(ms) {
    return new Timestamp(ms);
  }
  static fromDate(date) {
    return new Timestamp(date.getTime());
  }
  toMillis() {
    return this.ms;
  }
}

function assertNoUndefined(value, path) {
  if (value === undefined) throw new Error(`fake-firestore: Cannot use "undefined" as a Firestore value (found in field "${path}")`);
  if (Array.isArray(value)) value.forEach((item, index) => assertNoUndefined(item, `${path}.${index}`));
  else if (value !== null && typeof value === 'object' && !value.__op) for (const [key, item] of Object.entries(value)) assertNoUndefined(item, `${path}.${key}`);
}

const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value) && !value.__op;

function resolveSentinel(current, value) {
  if (value && value.__op === 'arrayUnion') {
    const list = Array.isArray(current) ? [...current] : [];
    for (const item of value.values) if (!list.includes(item)) list.push(item);
    return list;
  }
  if (value && value.__op === 'serverTimestamp') return new Date().toISOString();
  if (value && value.__op === 'increment') return (typeof current === 'number' ? current : 0) + value.by;
  // A new map may carry sentinels of its own. A Date or a Timestamp is a value, not a map.
  return isPlainObject(value) && Object.getPrototypeOf(value) === Object.prototype ? deepMerge(undefined, value) : clone(value);
}

function deepMerge(target, source) {
  const out = { ...(target ?? {}) };
  for (const [key, value] of Object.entries(source)) {
    // An empty map is not "nothing to merge": the real SDK puts it in the field mask, and it
    // replaces whatever map was there.
    const merges = isPlainObject(value) && isPlainObject(out[key]) && Object.keys(value).length > 0;
    out[key] = merges ? deepMerge(out[key], value) : resolveSentinel(out[key], value);
  }
  return out;
}

class Snapshot {
  constructor(ref, data) {
    this.ref = ref;
    this.id = ref.id;
    this.exists = data !== undefined;
    this._data = data;
  }
  data() {
    return clone(this._data);
  }
  /** One field; a dotted one is a path into nested maps. */
  get(field) {
    return this._data === undefined ? undefined : clone(valueAt(this._data, field));
  }
}

class DocRef {
  constructor(db, collection, id) {
    this._db = db;
    this.id = id;
    this.path = `${collection}/${id}`;
  }
  get() {
    return Promise.resolve(new Snapshot(this, clone(this._db._store.get(this.path))));
  }
  set(data, options) {
    this._db._apply({ type: 'set', ref: this, data, options });
    return Promise.resolve();
  }
  /** Async, so that a missing document is a rejection a caller can catch, as in the real SDK. */
  async update(data) {
    this._db._apply({ type: 'update', ref: this, data });
  }
  /** Only if absent, as the real one: code 6 is ALREADY_EXISTS. */
  async create(data) {
    if (this._db._store.has(this.path)) throw Object.assign(new Error(`${this.path} already exists`), { code: 6 });
    this._db._apply({ type: 'set', ref: this, data });
  }
  delete() {
    this._db._apply({ type: 'delete', ref: this });
    return Promise.resolve();
  }
  /** A subcollection, e.g. `settings/appearance/versions`. */
  collection(name) {
    return new CollectionRef(this._db, `${this.path}/${name}`);
  }
}

const MATCHERS = {
  '==': (field, value) => field === value,
  // Like the real one, `!=` never matches a document that lacks the field.
  '!=': (field, value) => field !== undefined && field !== value,
  in: (field, values) => values.includes(field),
  'array-contains': (field, value) => Array.isArray(field) && field.includes(value),
  'array-contains-any': (field, values) => Array.isArray(field) && field.some((entry) => values.includes(entry)),
  '>=': (field, value) => field !== undefined && field !== null && field >= value,
  '>': (field, value) => field !== undefined && field !== null && field > value,
  '<': (field, value) => field !== undefined && field !== null && field < value,
  '<=': (field, value) => field !== undefined && field !== null && field <= value,
};

/** As in the real SDK, a dotted field in a query is a path into nested maps. */
const valueAt = (data, field) => field.split('.').reduce((value, part) => value?.[part], data);

class Query {
  constructor(db, collection, filters = [], max = Infinity, order = null) {
    this._order = order;
    this._db = db;
    this._collection = collection;
    this._filters = filters;
    this._max = max;
  }
  where(field, op, value) {
    if (!MATCHERS[op]) throw new Error(`fake-firestore: operator ${op} is not supported`);
    return new Query(this._db, this._collection, [...this._filters, { field, op, value }], this._max, this._order);
  }
  /** One field, which every document found is expected to hold. */
  orderBy(field, direction = 'asc') {
    return new Query(this._db, this._collection, this._filters, this._max, { field, sign: direction === 'desc' ? -1 : 1 });
  }
  limit(count) {
    return new Query(this._db, this._collection, this._filters, count, this._order);
  }
  /** A field mask in the real SDK; the fake returns whole documents, which is a superset. */
  select() {
    return this;
  }
  get() {
    const prefix = `${this._collection}/`;
    const docs = [];
    for (const [path, data] of this._db._store) {
      if (!path.startsWith(prefix) || path.slice(prefix.length).includes('/')) continue;
      if (!this._order && docs.length >= this._max) break;
      if (this._filters.every(({ field, op, value }) => MATCHERS[op](valueAt(data, field), value))) {
        docs.push(new Snapshot(new DocRef(this._db, this._collection, path.slice(prefix.length)), clone(data)));
      }
    }
    if (this._order) {
      const { field, sign } = this._order;
      docs.sort((a, b) => sign * (valueAt(a._data, field) < valueAt(b._data, field) ? -1 : 1)).splice(this._max);
    }
    return Promise.resolve({ docs, empty: docs.length === 0, size: docs.length });
  }
  count() {
    return {
      get: async () => {
        const { size } = await this.get();
        return { data: () => ({ count: size }) };
      },
    };
  }
}

class CollectionRef extends Query {
  doc(id) {
    return new DocRef(this._db, this._collection, id ?? autoId());
  }
  async add(data) {
    const ref = this.doc();
    await ref.set(data);
    return ref;
  }
}

class Transaction {
  constructor(db) {
    this._db = db;
    this._writes = [];
  }
  get(ref) {
    if (this._writes.length) throw new Error('fake-firestore: transaction reads must come before writes');
    return ref.get();
  }
  getAll(...refs) {
    if (this._writes.length) throw new Error('fake-firestore: transaction reads must come before writes');
    return this._db.getAll(...refs);
  }
  set(ref, data, options) {
    this._writes.push({ type: 'set', ref, data, options });
    return this;
  }
  update(ref, data) {
    this._writes.push({ type: 'update', ref, data });
    return this;
  }
  delete(ref) {
    this._writes.push({ type: 'delete', ref });
    return this;
  }
}

export class FakeFirestore {
  constructor({ serialTransactions = false } = {}) {
    this._store = new Map();
    this._serial = serialTransactions;
    this._queue = Promise.resolve();
  }
  collection(name) {
    return new CollectionRef(this, name);
  }
  /** A document by its whole path: `projects/p1/bills/b1`. */
  doc(path) {
    const at = path.lastIndexOf('/');
    return new DocRef(this, path.slice(0, at), path.slice(at + 1));
  }
  getAll(...refs) {
    return Promise.all(refs.map((ref) => ref.get()));
  }
  runTransaction(fn) {
    if (!this._serial) return this._transact(fn);
    const run = this._queue.then(() => this._transact(fn));
    this._queue = run.catch(() => {});
    return run;
  }
  async _transact(fn) {
    const transaction = new Transaction(this);
    const result = await fn(transaction);
    for (const write of transaction._writes) this._apply(write);
    return result;
  }
  batch() {
    const writes = [];
    return {
      set: (ref, data, options) => writes.push({ type: 'set', ref, data, options }),
      update: (ref, data) => writes.push({ type: 'update', ref, data }),
      delete: (ref) => writes.push({ type: 'delete', ref }),
      commit: async () => writes.forEach((write) => this._apply(write)),
    };
  }
  _apply({ type, ref, data, options }) {
    // Like the real SDK without `ignoreUndefinedProperties` (the app does not set it).
    if (data !== undefined) assertNoUndefined(data, ref.path);
    const current = this._store.get(ref.path);
    if (type === 'delete') this._store.delete(ref.path);
    else if (type === 'set') this._store.set(ref.path, options?.merge ? deepMerge(current, data) : deepMerge(undefined, data));
    else {
      if (current === undefined) throw new Error(`fake-firestore: no document to update at ${ref.path}`);
      const next = clone(current);
      // As in the real SDK, a dotted key in `update` is a path into nested maps.
      for (const [key, value] of Object.entries(data)) {
        const parts = key.split('.');
        let target = next;
        for (const part of parts.slice(0, -1)) target = isPlainObject(target[part]) ? target[part] : (target[part] = {});
        const last = parts[parts.length - 1];
        if (value && value.__op === 'delete') delete target[last];
        else target[last] = resolveSentinel(target[last], value);
      }
      this._store.set(ref.path, next);
    }
  }
  /** Test helper: seed a document. */
  seed(collection, id, data) {
    this._store.set(`${collection}/${id}`, clone(data));
  }
  /** Test helper: read a document's data synchronously. */
  read(collection, id) {
    return clone(this._store.get(`${collection}/${id}`));
  }
}
