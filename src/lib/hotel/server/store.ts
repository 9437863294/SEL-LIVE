import 'server-only';

/**
 * Reading the hotel collections.
 *
 * Registers, dashboards and reports filter, search and total whole collections, which Firestore
 * cannot do across fields without an index per combination. So each server instance keeps a copy of
 * the collections it is asked for and tops it up with only what changed (`updatedAt >=` the newest
 * row it has, less a safety overlap) — a single-field query that needs no composite index. It works
 * because nothing here is ever hard deleted and every write stamps `updatedAt`.
 *
 * The stock ledger and history only ever grow, so they are not kept: they are queried by record or
 * by date. Anything that decides a write is read again inside its transaction, never from here.
 */

import { getFirebaseAdminFirestore } from '@/lib/firebase-admin';
import { HOTEL_COLLECTIONS, VENDORS_COLLECTION, type HotelVendor, type VendorProfile } from '../types';
import { normaliseSettings, SEED_CATEGORIES, type HotelSettings } from '../settings';
import type { AmcContract, AssetCategory, AssetTransfer, DisposalRequest, HotelApproval, HotelAsset, HotelLocation, HotelProperty, HotelRepair, MaintenanceSchedule, RoomBlock, RoomType, StockBalance, StockDocument, StockItem, VerificationSession, WarrantyClaim, WorkOrder } from '../types';

export const db = () => getFirebaseAdminFirestore();
export const col = (name: keyof typeof HOTEL_COLLECTIONS) => db().collection(HOTEL_COLLECTIONS[name]);

const OVERLAP_MS = 2 * 60_000;
const FRESH_MS = 3_000;
const FULL_RELOAD_MS = 6 * 3_600_000;
/** Tasks come daily for every asset; older ones than this stay in the database but off the registers. */
export const WORK_ORDER_WINDOW_DAYS = 400;

interface Row { id: string; organizationId?: string; updatedAt?: string }
interface Copy { rows: Map<string, Row>; newest: string; loadedAt: number; checkedAt: number; stale: boolean; running: Promise<void> | null }
const copies = new Map<string, Copy>();

async function refresh(name: keyof typeof HOTEL_COLLECTIONS, copy: Copy, windowDays?: number): Promise<void> {
  const now = Date.now();
  const full = !copy.loadedAt || now - copy.loadedAt > FULL_RELOAD_MS;
  copy.stale = false;
  let query: FirebaseFirestore.Query = col(name);
  if (!full && copy.newest) query = query.where('updatedAt', '>=', new Date(Date.parse(copy.newest) - OVERLAP_MS).toISOString());
  else if (windowDays) query = query.where('updatedAt', '>=', new Date(now - windowDays * 86_400_000).toISOString());
  const snapshot = await query.get();
  const rows = full ? new Map<string, Row>() : copy.rows;
  for (const doc of snapshot.docs) {
    const row = { ...doc.data(), id: doc.id } as Row;
    rows.set(doc.id, row);
    if (row.updatedAt && row.updatedAt > copy.newest) copy.newest = row.updatedAt;
  }
  copy.rows = rows;
  if (full) copy.loadedAt = now;
  copy.checkedAt = now;
}

async function load<T extends Row>(name: keyof typeof HOTEL_COLLECTIONS, organizationId: string, windowDays?: number): Promise<T[]> {
  let copy = copies.get(name);
  if (!copy) copies.set(name, (copy = { rows: new Map(), newest: '', loadedAt: 0, checkedAt: 0, stale: true, running: null }));
  const current = copy;
  // A write that lands while a refresh is running marks the copy stale again, so go round once more.
  for (let round = 0; round < 3 && (current.running || current.stale || Date.now() - current.checkedAt > FRESH_MS); round += 1) {
    current.running ??= refresh(name, current, windowDays).finally(() => { current.running = null; });
    await current.running;
  }
  return [...current.rows.values()].filter((row) => row.organizationId === organizationId) as T[];
}

/** Call after writing: this instance's next read picks the change up. */
export function touched(...names: (keyof typeof HOTEL_COLLECTIONS)[]): void {
  for (const name of names) {
    const copy = copies.get(name);
    if (copy) copy.stale = true;
  }
}

/** Tests, and a changed vendor or settings document. */
export function forgetEverything(): void {
  copies.clear();
  settingsCache.clear();
  vendorCache = null;
}

export const properties = (org: string) => load<HotelProperty>('properties', org);
export const locations = (org: string) => load<HotelLocation>('locations', org);
export const roomTypes = (org: string) => load<RoomType>('roomTypes', org);
export const roomBlocks = (org: string) => load<RoomBlock>('roomBlocks', org);
export const assets = (org: string) => load<HotelAsset>('assets', org);
export const stockItems = (org: string) => load<StockItem>('items', org);
export const balances = (org: string) => load<StockBalance>('balances', org);
export const stockDocuments = (org: string) => load<StockDocument>('stockDocs', org);
export const transfers = (org: string) => load<AssetTransfer>('transfers', org);
export const repairs = (org: string) => load<HotelRepair>('repairs', org);
export const schedules = (org: string) => load<MaintenanceSchedule>('schedules', org);
export const workOrders = (org: string) => load<WorkOrder>('workOrders', org, WORK_ORDER_WINDOW_DAYS);
export const contracts = (org: string) => load<AmcContract>('contracts', org);
export const warrantyClaims = (org: string) => load<WarrantyClaim>('claims', org);
export const verifications = (org: string) => load<VerificationSession>('verifications', org);
export const disposals = (org: string) => load<DisposalRequest>('disposals', org);
export const approvals = (org: string) => load<HotelApproval>('approvals', org);

/** The company's categories: the built-in ones, each replaced once it has been edited, and its own. */
export async function categories(org: string): Promise<AssetCategory[]> {
  const stored = await load<AssetCategory>('categories', org);
  const ids = new Set(stored.map((entry) => entry.id));
  const blank = { organizationId: org, createdAt: '', createdById: '', createdByName: '', updatedAt: '', updatedById: '', updatedByName: '' };
  // Stored under an organisation-prefixed id, since the built-in ids are the same for everyone.
  return [...SEED_CATEGORIES.filter((seed) => !ids.has(`${org}_${seed.id}`)).map((seed) => ({ ...seed, ...blank, id: `${org}_${seed.id}` })), ...stored].sort((a, b) => a.name.localeCompare(b.name));
}

/* ── settings ── */

const settingsCache = new Map<string, { at: number; value: Promise<HotelSettings> }>();
export function settingsFor(org: string): Promise<HotelSettings> {
  const hit = settingsCache.get(org);
  if (hit && Date.now() - hit.at < 10_000) return hit.value;
  const value = col('settings').doc(org).get().then((snapshot) => normaliseSettings(snapshot.data() ?? {}));
  settingsCache.set(org, { at: Date.now(), value });
  value.catch(() => settingsCache.delete(org));
  return value;
}
export const forgetSettings = (org: string) => void settingsCache.delete(org);

/* ── vendors: Vendor Management's master, with the hotel details beside each ── */

let vendorCache: { at: number; value: Promise<HotelVendor[]> } | null = null;
const text = (value: unknown) => (value === null || value === undefined || value === '' ? null : String(value));

export function vendors(org: string): Promise<HotelVendor[]> {
  if (!vendorCache || Date.now() - vendorCache.at > 60_000) {
    const value = (async () => {
      const [master, profiles] = await Promise.all([db().collection(VENDORS_COLLECTION).get(), col('vendorProfiles').get()]);
      const byId = new Map(profiles.docs.map((doc) => [doc.id, { ...doc.data(), id: doc.id } as VendorProfile]));
      return master.docs.map((doc): HotelVendor => {
        const data = doc.data();
        return { id: doc.id, code: String(data.vendorCode ?? ''), name: String(data.vendorName ?? data.name ?? 'Vendor'), contactPerson: text(data.contactPerson), phone: text(data.phone), email: text(data.email), address: text(data.address), gstin: text(data.gstin), active: data.status !== 'Inactive', profile: byId.get(doc.id) ?? null };
      }).sort((a, b) => a.name.localeCompare(b.name));
    })();
    vendorCache = { at: Date.now(), value };
    value.catch(() => { vendorCache = null; });
  }
  const pending = vendorCache.value;
  // The master is company-wide; another organisation's hotel profile is not this one's.
  return pending.then((rows) => rows.map((row) => (row.profile && row.profile.organizationId !== org ? { ...row, profile: null } : row)));
}
export const forgetVendors = () => { vendorCache = null; };
