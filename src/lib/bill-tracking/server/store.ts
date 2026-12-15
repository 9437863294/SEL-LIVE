import 'server-only';

/**
 * Firestore access for Bill Tracking: collection names, configuration, master lookups, scoped
 * loading and the audit trail. Every write path goes through the services that build on this, never
 * straight from a route.
 */

import { FieldValue, type DocumentReference, type Firestore, type Transaction } from 'firebase-admin/firestore';

import { ACTIVITY_MODULES } from '@/lib/activity-modules';
import { buildAuditEventFields, newAuditEventId } from '@/lib/audit/audit-event';
import { resolveRegistrationsDoc } from '@/lib/gst-registrations';

import { DEFAULT_CONFIG, withConfigDefaults } from '../defaults.ts';
import type { RegistrationSetup } from '../gst.ts';
import type { Bill, BillActivity, BillTrackingConfig, ProjectProfile } from '../types';
import { BtError, db, type BtContext } from './context';

export const BT_COLLECTIONS = {
  bills: 'billTrackingBills',
  collections: 'billTrackingCollections',
  retention: 'billTrackingRetention',
  followUps: 'billTrackingFollowUps',
  comments: 'billTrackingComments',
  documents: 'billTrackingDocuments',
  targets: 'billTrackingTargets',
  activity: 'billTrackingActivity',
  importJobs: 'billTrackingImportJobs',
  importRows: 'rows',
  config: 'billTrackingConfig',
  counters: 'billTrackingCounters',
  savedViews: 'billTrackingSavedViews',
} as const;

/** One configuration document per organisation. */
export const configRef = (firestore: Firestore, organizationId: string) => firestore.collection(BT_COLLECTIONS.config).doc(organizationId || 'default');

/**
 * Short-lived per-instance cache for reads every screen repeats: the module settings and the
 * project / client / user / GST-registration lists behind the lookups. Each Firestore round trip is
 * the slow part (not the size of the data), so a page that makes several API calls reads these once.
 * Settings writes clear their entry here at once; anything else edited elsewhere shows within
 * `CACHE_TTL_MS`. Callers get a copy, never the cached object, so nothing can change it.
 */
const CACHE_TTL_MS = 30_000;
const cache = new Map<string, { at: number; value: Promise<unknown> }>();

async function cached<T>(key: string, load: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return structuredClone((await hit.value) as T);
  const value = load();
  cache.set(key, { at: Date.now(), value });
  try {
    return structuredClone(await value);
  } catch (error) {
    // A failed read is not kept: the next request tries again.
    if (cache.get(key)?.value === value) cache.delete(key);
    throw error;
  }
}

/** Forget the cached settings after writing them, so the next read is the saved version. */
export const invalidateConfig = (organizationId: string) => cache.delete(`config:${organizationId || 'default'}`);

export async function loadConfig(organizationId: string): Promise<BillTrackingConfig> {
  return cached(`config:${organizationId || 'default'}`, () => loadConfigFresh(organizationId));
}

/** The configuration as stored now, past the cache — for a write that must not undo another's. */
export async function loadConfigFresh(organizationId: string): Promise<BillTrackingConfig> {
  const snapshot = await configRef(db(), organizationId).get();
  return snapshot.exists ? withConfigDefaults(snapshot.data() as Partial<BillTrackingConfig>) : DEFAULT_CONFIG;
}

export const nowIso = () => new Date().toISOString();

/** Firestore rejects `undefined`; strip it recursively so optional fields simply disappear. */
export function clean<T>(value: T): T {
  if (Array.isArray(value)) return value.map((entry) => clean(entry)) as unknown as T;
  if (value && typeof value === 'object' && !(value instanceof Date) && !(value instanceof FieldValue)) {
    const result: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if (entry !== undefined) result[key] = clean(entry);
    }
    return result as T;
  }
  return value;
}

/* ── masters ─────────────────────────────────────────────────────────────── */

export interface ProjectRecord {
  id: string;
  name: string;
  code?: string;
  status?: string;
  clientId?: string;
  clientName?: string;
  location?: string;
  dgmOffice?: string;
  creditDays?: number;
}

export interface ClientRecord {
  id: string;
  name: string;
  gstin?: string;
  paymentTermsDays?: number;
  status?: string;
}

const toProjectRecord = (id: string, data: Record<string, unknown>, profile: ProjectProfile | undefined): ProjectRecord => ({
  id,
  name: String(data.projectName ?? data.name ?? id),
  code: data.siteCode ? String(data.siteCode) : undefined,
  status: data.status ? String(data.status) : undefined,
  clientId: profile?.clientId ?? (data.clientId ? String(data.clientId) : undefined),
  clientName: profile?.clientName ?? (data.clientName ? String(data.clientName) : undefined),
  location: data.location ? String(data.location) : undefined,
  dgmOffice: profile?.dgmOffice,
  creditDays: profile?.creditDays,
});

/**
 * Projects from the global `projects` master, with this module's profile (DGM office, billing
 * client, credit days) laid over each. Only projects inside the caller's scope are returned.
 */
export async function loadProjects(context: Pick<BtContext, 'scope'>, profiles: readonly ProjectProfile[]): Promise<ProjectRecord[]> {
  const docs = await cached('projects', async () => (await db().collection('projects').get()).docs.map((doc) => ({ id: doc.id, data: doc.data() })));
  const profileOf = new Map(profiles.map((profile) => [profile.projectId, profile]));
  return docs
    .filter((doc) => context.scope === null || context.scope.includes(doc.id))
    .map((doc) => toProjectRecord(doc.id, doc.data, profileOf.get(doc.id)))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export async function loadProject(projectId: string, profiles: readonly ProjectProfile[]): Promise<ProjectRecord> {
  const snapshot = await db().collection('projects').doc(projectId).get();
  if (!snapshot.exists) throw new BtError('That project does not exist in the project master.', 404);
  return toProjectRecord(snapshot.id, snapshot.data() ?? {}, profiles.find((entry) => entry.projectId === snapshot.id));
}

/** The shared `clients` master (Project Management · Clients). */
export async function loadClients(): Promise<ClientRecord[]> {
  return cached('clients', loadClientsFresh);
}

async function loadClientsFresh(): Promise<ClientRecord[]> {
  const snapshot = await db().collection('clients').get();
  return snapshot.docs
    .map((doc) => {
      const data = doc.data();
      return {
        id: doc.id,
        name: String(data.name ?? doc.id),
        gstin: data.gstin ? String(data.gstin) : undefined,
        paymentTermsDays: typeof data.paymentTermsDays === 'number' ? data.paymentTermsDays : undefined,
        status: data.status ? String(data.status) : undefined,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

export async function loadClient(clientId: string | undefined): Promise<ClientRecord | undefined> {
  if (!clientId) return undefined;
  const snapshot = await db().collection('clients').doc(clientId).get();
  if (!snapshot.exists) return undefined;
  const data = snapshot.data() ?? {};
  return { id: snapshot.id, name: String(data.name ?? snapshot.id), gstin: data.gstin, paymentTermsDays: typeof data.paymentTermsDays === 'number' ? data.paymentTermsDays : undefined };
}

export interface UserRecord {
  id: string;
  name: string;
  email?: string;
}

export async function loadUsers(): Promise<UserRecord[]> {
  return cached('users', loadUsersFresh);
}

async function loadUsersFresh(): Promise<UserRecord[]> {
  const snapshot = await db().collection('users').get();
  return snapshot.docs
    .filter((doc) => doc.data().status !== 'Inactive')
    .map((doc) => ({ id: doc.id, name: String(doc.data().name ?? doc.data().email ?? doc.id), email: doc.data().email ? String(doc.data().email) : undefined }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export async function userName(userId: string | undefined): Promise<string | undefined> {
  if (!userId) return undefined;
  const snapshot = await db().collection('users').doc(userId).get();
  return snapshot.exists ? String(snapshot.data()?.name ?? snapshot.data()?.email ?? userId) : undefined;
}

/**
 * SEL's GST registrations and the attribution chain, from the shared settings document Expenses
 * maintains (Expenses → GST registrations). Bill Tracking reads it; it never edits it.
 */
export async function loadGstSetup(): Promise<RegistrationSetup> {
  return cached('gst-setup', async () => {
    const snapshot = await db().collection('expensesSettings').doc('gst-registrations').get();
    const doc = resolveRegistrationsDoc(snapshot.exists ? snapshot.data() : null);
    return { registrations: doc.registrations, attribution: doc.attribution, maps: doc.maps };
  });
}

/* ── scoped loading ──────────────────────────────────────────────────────── */

const chunk = <T>(items: readonly T[], size: number): T[][] => {
  const chunks: T[][] = [];
  for (let index = 0; index < items.length; index += size) chunks.push(items.slice(index, index + size));
  return chunks;
};

/**
 * Every live bill the caller may see, optionally narrowed to one FY. Equality filters only, so no
 * composite index is needed; a project-scoped caller is served by `in` queries of 30 ids each.
 * Report-sized (a year of bills is a few hundred documents) and read on the server — the browser
 * only ever receives the page and the totals.
 */
export async function loadScopedBills(context: Pick<BtContext, 'scope' | 'organizationId'>, financialYear?: string): Promise<Bill[]> {
  if (context.scope && context.scope.length === 0) return [];
  let base = db().collection(BT_COLLECTIONS.bills).where('organizationId', '==', context.organizationId).where('isDeleted', '==', false);
  if (financialYear) base = base.where('financialYear', '==', financialYear);
  const snapshots = context.scope === null ? [await base.get()] : await Promise.all(chunk(context.scope, 30).map((ids) => base.where('projectId', 'in', ids).get()));
  return snapshots.flatMap((snapshot) => snapshot.docs.map((doc) => ({ ...(doc.data() as Bill), id: doc.id })));
}

/**
 * The live bills with these ids in the caller's organisation, any financial year — read for what
 * they decide on the server (a note's invoice, say), not handed to the browser as they are.
 */
export async function loadBillsById(context: Pick<BtContext, 'organizationId'>, ids: readonly string[]): Promise<Bill[]> {
  const firestore = db();
  const unique = [...new Set(ids)];
  const snapshots = (await Promise.all(chunk(unique, 100).map((group) => firestore.getAll(...group.map((id) => firestore.collection(BT_COLLECTIONS.bills).doc(id)))))).flat();
  return snapshots
    .filter((snapshot) => snapshot.exists && snapshot.data()?.organizationId === context.organizationId && !snapshot.data()?.isDeleted)
    .map((snapshot) => ({ ...(snapshot.data() as Bill), id: snapshot.id }));
}

/**
 * Every live credit / debit note in the caller's scope, any financial year — a note raised next
 * year still adjusts this year's invoice, so certification comparisons cannot use the FY slice.
 */
export async function loadScopedNotes(context: Pick<BtContext, 'scope' | 'organizationId'>): Promise<Bill[]> {
  if (context.scope && context.scope.length === 0) return [];
  const snapshot = await db()
    .collection(BT_COLLECTIONS.bills)
    .where('organizationId', '==', context.organizationId)
    .where('isDeleted', '==', false)
    .where('transactionType', 'in', ['credit_note', 'debit_note'])
    .get();
  const scope = context.scope;
  return snapshot.docs.map((doc) => ({ ...(doc.data() as Bill), id: doc.id })).filter((note) => scope === null || scope.includes(note.projectId));
}

export async function loadScopedDocs<T>(collection: string, context: Pick<BtContext, 'scope' | 'organizationId'>, projectField = 'projectId'): Promise<T[]> {
  if (context.scope && context.scope.length === 0) return [];
  const base = db().collection(collection).where('organizationId', '==', context.organizationId);
  const snapshots = context.scope === null ? [await base.get()] : await Promise.all(chunk(context.scope, 30).map((ids) => base.where(projectField, 'in', ids).get()));
  return snapshots.flatMap((snapshot) => snapshot.docs.map((doc) => ({ ...(doc.data() as T), id: doc.id })));
}

/** Loads one bill and enforces scope; deleted bills are returned only when asked for. */
export async function loadBill(context: BtContext, billId: string, options: { includeDeleted?: boolean; allow?: (bill: Bill) => boolean } = {}): Promise<Bill> {
  const snapshot = await db().collection(BT_COLLECTIONS.bills).doc(billId).get();
  if (!snapshot.exists) throw new BtError('Bill not found.', 404);
  const bill = { ...(snapshot.data() as Bill), id: snapshot.id };
  if ((bill as Bill & { organizationId?: string }).organizationId !== context.organizationId) throw new BtError('Bill not found.', 404);
  // `allow`: named on the bill's workflow — that is access to this bill whatever the project grants.
  if (!options.allow?.(bill)) context.requireProject(bill.projectId);
  if (bill.isDeleted && !options.includeDeleted) throw new BtError('This bill has been deleted.', 410);
  return bill;
}

/* ── audit trail ─────────────────────────────────────────────────────────── */

export interface ActivityInput {
  entityType: BillActivity['entityType'];
  entityId: string;
  billId?: string;
  projectId?: string;
  action: string;
  summary: string;
  previous?: Record<string, unknown>;
  next?: Record<string, unknown>;
  reason?: string;
  /**
   * The record's human reference for the app-wide audit log's Record column — a bill's GST invoice
   * or serial number (`billRecordRef`), an import's job number. Not kept in the module's own trail.
   */
  recordRef?: string;
}

/** The app-wide audit log Settings › Audit Logs reads (`logServerActivity` writes it too). */
const AUDIT_LOG_COLLECTION = 'userLogs';

/** A bill's reference as people search for it: its GST invoice number, else its serial number. */
export const billRecordRef = (bill: Pick<Bill, 'gstInvoiceNumber' | 'billSerialNumber'>): string | undefined => bill.gstInvoiceNumber || bill.billSerialNumber || undefined;

const activityDoc = (context: BtContext, { recordRef: _recordRef, ...input }: ActivityInput) =>
  clean({
    ...input,
    organizationId: context.organizationId,
    actorId: context.userId,
    actorName: context.userName,
    at: nowIso(),
    userAgent: context.userAgent,
  });

/** "bill_amount_changed" → "Bill amount changed": an action as Settings › Audit Logs lists it. */
export const auditActionLabel = (action: string): string => {
  const words = action.replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/**
 * The same entry as the app-wide audit log holds it, under "Bill Tracking": the summary and what it
 * was done to in `details`, and the fields it changed as `details.changes` — `{ field: { from, to } }`,
 * the shape the log's Changes column reads.
 */
export function auditLogDoc(context: BtContext, input: ActivityInput) {
  const fields = [...new Set([...Object.keys(input.previous ?? {}), ...Object.keys(input.next ?? {})])];
  const changes = fields.length ? Object.fromEntries(fields.map((field) => [field, { from: input.previous?.[field] ?? null, to: input.next?.[field] ?? null }])) : undefined;
  // The version-2 event shape every logger shares (action type, changed fields, event id…), so
  // Application Update Status counts and shows Bill Tracking's events like any other module's.
  const eventId = newAuditEventId();
  return {
    ...buildAuditEventFields({
      eventId,
      userId: context.userId,
      userName: context.userName || null,
      userEmail: context.userEmail ?? null,
      module: ACTIVITY_MODULES.BILL_TRACKING,
      action: auditActionLabel(input.action),
      details: { summary: input.summary, entityType: input.entityType, billId: input.billId, projectId: input.projectId, reason: input.reason, changes },
      recordId: input.entityId,
      recordRef: input.recordRef ?? null,
      projectId: input.projectId ?? null,
      ipAddress: context.ipAddress ?? null,
      userAgent: context.userAgent ?? null,
      source: 'api',
    }),
    timestamp: FieldValue.serverTimestamp(),
  };
}

/**
 * Appends an audit entry inside a transaction, so the change and its record commit together: to the
 * module's own trail (a bill's history) and to the app-wide audit log.
 */
export function logActivityTx(transaction: Transaction, context: BtContext, input: ActivityInput): void {
  transaction.set(db().collection(BT_COLLECTIONS.activity).doc(), activityDoc(context, input));
  const entry = auditLogDoc(context, input);
  transaction.set(db().collection(AUDIT_LOG_COLLECTION).doc(entry.eventId), entry);
}

/** The same, for a change already committed: both entries in one batch. */
export async function logActivity(context: BtContext, input: ActivityInput): Promise<void> {
  const batch = db().batch();
  batch.set(db().collection(BT_COLLECTIONS.activity).doc(), activityDoc(context, input));
  const entry = auditLogDoc(context, input);
  batch.set(db().collection(AUDIT_LOG_COLLECTION).doc(entry.eventId), entry);
  await batch.commit();
}

export const activityRef = (): DocumentReference => db().collection(BT_COLLECTIONS.activity).doc();

/** JSON with every object's keys sorted: Firestore hands a map back in its own key order. */
const stableJson = (value: unknown): string =>
  JSON.stringify(value, (_key, entry: unknown) =>
    entry && typeof entry === 'object' && !Array.isArray(entry) ? Object.fromEntries(Object.keys(entry).sort().map((key) => [key, (entry as Record<string, unknown>)[key]])) : entry,
  );

/** Field-level diff for the audit trail: only what changed, previous and new side by side. */
export function diffFields(before: Record<string, unknown>, after: Record<string, unknown>, keys: readonly string[]): { previous: Record<string, unknown>; next: Record<string, unknown> } | null {
  const previous: Record<string, unknown> = {};
  const next: Record<string, unknown> = {};
  for (const key of keys) {
    if (stableJson(before[key] ?? null) !== stableJson(after[key] ?? null)) {
      previous[key] = before[key] ?? null;
      next[key] = after[key] ?? null;
    }
  }
  return Object.keys(next).length ? { previous, next } : null;
}
