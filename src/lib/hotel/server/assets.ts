import 'server-only';

/** The asset register: registering (one, several, from Excel), editing, detail, history and labels. */

import { customFieldDefs, type FormValues } from '../forms';
import { assetAnalytics, bookValue, coverageOf, HotelRuleError, indexLocations, locationPath, partOf, replacementReasons, serialKey, statusAt } from '../domain';
import { formatCode } from '../settings';
import { ASSET_STATUS_LABEL, CONDITIONS, GONE_STATUSES, HOTEL_COLLECTIONS, MANUAL_ASSET_STATUSES, stripUndefined, type AssetCategory, type AssetStatus, type CustomValues, type HistoryEntry, type HotelAsset, type HotelLocation, type HotelProperty, type LedgerEntry } from '../types';
import { IMPORT_COLUMNS } from '../import-columns';
import { history, hotelById, hotelsFor, may, need, needText, readForm, readRecord, requestId, stampEdit, stampNew, str, type Body, type HotelContext } from './context';
import { afterLog } from './notify';
import { assets, categories, col, contracts, db, disposals, locations, properties, repairs, touched, transfers, vendors, warrantyClaims, workOrders } from './store';

type Tx = FirebaseFirestore.Transaction;
const fail = (field: string, message: string, status = 400) => new HotelRuleError(message, status, { fields: { [field]: message } });

const codePattern = (context: HotelContext, hotel: HotelProperty, category: Pick<AssetCategory, 'code'>) => formatCode(context.settings.assetCodeFormat.replace(/\{SEQ(:\d{1,2})?\}/, '#'), { hotel: hotel.code, category: category.code, date: context.today, sequence: 0 });
/** New assets by the counter their codes come from: one transaction may read each counter only once. */
function byCounter<T extends { input: Prepared }>(context: HotelContext, rows: readonly T[]): T[][] {
  const groups = new Map<string, T[]>();
  for (const row of rows) { const key = codePattern(context, row.input.hotel, row.input.category); groups.set(key, [...(groups.get(key) ?? []), row]); }
  return [...groups.values()];
}

/** The next `count` free codes: reads the counter and the codes already taken; `take` claims them. */
export async function nextAssetCodes(tx: Tx, context: HotelContext, hotel: HotelProperty, category: Pick<AssetCategory, 'code'>, count: number): Promise<{ codes: string[]; take: (assetIds: string[]) => void }> {
  const format = context.settings.assetCodeFormat;
  const pattern = codePattern(context, hotel, category);
  const counter = col('counters').doc(`${context.organizationId}_asset_${pattern}`);
  let sequence = Number((await tx.get(counter)).data()?.value ?? 0);
  const claimOf = (code: string) => col('claimsOnce').doc(`${context.organizationId}_assetcode_${code}`);
  const codes: string[] = [];
  for (let guard = 0; codes.length < count && guard < count + 200; guard += 1) {
    sequence += 1;
    const code = formatCode(format, { hotel: hotel.code, category: category.code, date: context.today, sequence });
    // After a change of format an old code may still hold this number: skip it.
    if (!(await tx.get(claimOf(code))).exists) codes.push(code);
  }
  if (codes.length < count) throw new HotelRuleError('Could not find a free asset code. Check the code format in Settings.', 409);
  return {
    codes,
    take: (assetIds) => {
      tx.set(counter, { value: sequence, updatedAt: context.now });
      codes.forEach((code, index) => tx.set(claimOf(code), { recordId: assetIds[index], at: context.now }));
    },
  };
}

interface Prepared { values: FormValues; category: AssetCategory; hotel: HotelProperty; location: HotelLocation | null; quantity: number }

/** Everything a new or edited asset must satisfy beyond its form. */
async function prepare(context: HotelContext, body: Body, hotelId: string, before?: HotelAsset): Promise<Prepared> {
  const org = context.organizationId;
  const [hotel, cats, places] = await Promise.all([hotelById(context, hotelId), categories(org), locations(org)]);
  const category = cats.find((entry) => entry.id === (body.categoryId ?? before?.categoryId));
  if (!category) throw fail('categoryId', 'Choose a category from the list.');
  if (!category.active && !before) throw fail('categoryId', 'That category is no longer used.');
  const custom = (body.custom && typeof body.custom === 'object' ? body.custom : {}) as Body;
  const { validateFields } = await import('../forms');
  const extra = validateFields(customFieldDefs(category.customFields), custom);
  const values = await readForm(context, 'asset', body);
  if (Object.keys(extra.errors).length) throw new HotelRuleError(Object.values(extra.errors).join(' '), 400, { fields: Object.fromEntries(Object.entries(extra.errors).map(([key, message]) => [`custom.${key}`, message])) });
  // Values of fields the category no longer has are kept on the record, not silently dropped.
  values.custom = { ...(before?.custom ?? {}), ...extra.values } as CustomValues;
  const location = values.locationId ? (places.find((place) => place.id === values.locationId) ?? null) : null;
  if (values.locationId && (!location || location.hotelId !== hotelId || (!location.active && location.id !== before?.locationId))) throw fail('locationId', 'Choose a location of this hotel.');
  if (values.vendorId && !(await vendors(org)).some((vendor) => vendor.id === values.vendorId)) throw fail('vendorId', 'Choose a supplier from the list.');
  const quantity = category.tracking === 'quantity' ? Number(values.quantity ?? before?.quantity ?? 1) : 1;
  if (!Number.isInteger(quantity) || quantity < 1) throw fail('quantity', 'Quantity must be a whole number, 1 or more.');
  for (const [from, to, message] of [['warrantyStart', 'warrantyExpiry', 'The warranty cannot end before it starts.'], ['purchaseDate', 'installationDate', 'It cannot be installed before it was bought.']] as const) {
    if (values[from] && values[to] && String(values[from]) > String(values[to])) throw fail(to, message);
  }
  for (const key of ['purchaseDate', 'installationDate']) if (values[key] && String(values[key]) > context.today) throw fail(key, 'The date is in the future.');
  return { values, category, hotel, location, quantity };
}

async function serialMatches(context: HotelContext, key: string | null, selfId?: string): Promise<string[]> {
  if (!key) return [];
  return (await assets(context.organizationId)).filter((asset) => asset.id !== selfId && asset.serialKey === key && !GONE_STATUSES.includes(asset.status)).map((asset) => asset.id);
}

function newAsset(context: HotelContext, id: string, code: string, input: Prepared, matches: string[]): HotelAsset {
  const { values, category, hotel, location, quantity } = input;
  return stripUndefined({
    exactLocation: null, brand: null, model: null, serialNumber: null, unit: null, purchaseDate: null, purchasePrice: null, vendorId: null, poReference: null, invoiceNumber: null, installationDate: null, warrantyProvider: null, warrantyStart: null, warrantyExpiry: null, usefulLifeYears: null, responsibleUserId: null, meterHours: null, subcategory: null, locationId: null, photos: [], documents: [], invoiceFiles: [],
    ...values, ...stampNew(context), id, code,
    condition: (values.condition as HotelAsset['condition']) ?? 'Good',
    tracking: category.tracking, hotelId: hotel.id, quantity,
    serialKey: serialKey(values.serialNumber as string | null),
    serialReview: matches.length ? { matches, status: 'pending' as const, note: null } : null,
    status: statusAt(location, { condition: String(values.condition) }),
    activeTransferId: null, activeDisposalId: null, openRepairIds: [], atVendorId: null, repairCount: 0, repairCost: 0, downtimeMinutes: 0, lastServiceDate: null, nextServiceDate: null, replacementFlag: null, lastVerifiedAt: null,
  }) as unknown as HotelAsset;
}

export async function createAsset(context: HotelContext, body: Body) {
  const hotelId = String(body.hotelId ?? '');
  need(context, 'assets.create', hotelId || null);
  const input = await prepare(context, body, hotelId);
  const key = serialKey(input.values.serialNumber as string | null);
  // Several identical pieces, each with its own code (serial numbers are filled in one by one).
  const copies = input.category.tracking === 'quantity' ? 1 : Math.max(1, Math.min(100, Math.floor(Number(body.copies) || 1)));
  if (copies > 1 && key) throw fail('serialNumber', 'Leave the serial number blank when registering several at once.');
  const matches = await serialMatches(context, key);
  const base = requestId(body);
  const ids = Array.from({ length: copies }, (_, index) => (index ? `${base}_${index}` : base));
  const created = await db().runTransaction(async (tx) => {
    const existing = await tx.get(col('assets').doc(base));
    if (existing.exists) return [{ ...existing.data(), id: base } as HotelAsset];
    const { codes, take } = await nextAssetCodes(tx, context, input.hotel, input.category, copies);
    const rows = ids.map((id, index) => newAsset(context, id, codes[index], input, matches));
    take(ids);
    for (const row of rows) {
      tx.set(col('assets').doc(row.id), row);
      history(tx, context, { type: 'asset', id: row.id, ref: row.code, hotelId, action: 'Registered asset', after: { code: row.code, name: row.name, locationId: row.locationId, status: row.status, purchasePrice: row.purchasePrice } });
    }
    return rows;
  });
  touched('assets');
  afterLog(context, 'Add Hotel Asset', created[0].id, created[0].code, { count: created.length });
  return { asset: created[0], count: created.length, duplicateSerials: matches.length };
}

const MAX_TOGETHER = 100;
/**
 * Several different assets put in one place at once, all or none. Each line is a new asset with
 * `count`: the quantity where the category is tracked by quantity, else that many coded pieces.
 */
export async function createAssets(context: HotelContext, body: Body) {
  const hotelId = String(body.hotelId ?? '');
  need(context, 'assets.create', hotelId || null);
  const lines = Array.isArray(body.lines) ? (body.lines as Body[]) : [];
  if (!lines.length) throw new HotelRuleError('Add at least one asset.');
  if (lines.length > MAX_TOGETHER) throw new HotelRuleError(`Register at most ${MAX_TOGETHER} assets at a time.`);
  const base = requestId(body);
  const errors: Record<string, string> = {};
  const serials = new Map<string, string[]>();
  const rows: { id: string; input: Prepared; matches: string[] }[] = [];
  for (const [position, line] of lines.entries()) {
    try {
      const count = Number(line.count || 1);
      if (!Number.isInteger(count) || count < 1) throw fail('count', 'Enter a whole number, 1 or more.');
      const input = await prepare(context, { ...line, quantity: count, locationId: body.locationId }, hotelId);
      const copies = input.category.tracking === 'quantity' ? 1 : count;
      if (copies > MAX_TOGETHER) throw fail('count', `Register at most ${MAX_TOGETHER} pieces at a time.`);
      const key = serialKey(input.values.serialNumber as string | null);
      if (copies > 1 && key) throw fail('serialNumber', 'A serial number belongs to one piece: use a row for each.');
      const known = key ? [...await serialMatches(context, key), ...(serials.get(key) ?? [])] : [];
      for (let copy = 0; copy < copies; copy += 1) rows.push({ id: `${base}_${position}_${copy}`, input, matches: known });
      if (key) serials.set(key, [...(serials.get(key) ?? []), `${base}_${position}_0`]);
    } catch (error) {
      if (!(error instanceof HotelRuleError)) throw error;
      const fields = (error.details as { fields?: Record<string, string> } | undefined)?.fields ?? { name: error.message };
      for (const [key, message] of Object.entries(fields)) errors[`lines.${position}.${key === 'quantity' ? 'count' : key}`] = message;
    }
  }
  if (Object.keys(errors).length) throw new HotelRuleError([...new Set(Object.values(errors))].join(' '), 400, { fields: errors });
  if (rows.length > MAX_TOGETHER) throw new HotelRuleError(`Register at most ${MAX_TOGETHER} pieces at a time; this is ${rows.length}.`);
  const codes = await db().runTransaction(async (tx) => {
    const first = await tx.get(col('assets').doc(rows[0].id));
    if (first.exists) return null;
    const claims: { group: typeof rows; codes: string[]; take: (assetIds: string[]) => void }[] = [];
    for (const group of byCounter(context, rows)) claims.push({ group, ...(await nextAssetCodes(tx, context, group[0].input.hotel, group[0].input.category, group.length)) });
    for (const { group, codes: free, take } of claims) {
      take(group.map((row) => row.id));
      group.forEach((row, index) => {
        const asset = newAsset(context, row.id, free[index], row.input, row.matches);
        tx.set(col('assets').doc(row.id), asset);
        history(tx, context, { type: 'asset', id: row.id, ref: asset.code, hotelId, action: 'Registered asset', after: { code: asset.code, name: asset.name, locationId: asset.locationId, status: asset.status, purchasePrice: asset.purchasePrice } });
      });
    }
    return claims.flatMap((claim) => claim.codes);
  });
  touched('assets');
  if (codes) afterLog(context, 'Add Hotel Assets', String(body.locationId ?? hotelId), codes.join(', ').slice(0, 200), { count: codes.length });
  return { count: rows.length, duplicateSerials: rows.filter((row) => row.matches.length).length };
}

export async function editAsset(context: HotelContext, assetId: string, body: Body) {
  const current = (await assets(context.organizationId)).find((asset) => asset.id === assetId);
  if (!current) throw new HotelRuleError('That asset was not found.', 404);
  need(context, 'assets.edit', current.hotelId);
  const input = await prepare(context, body, current.hotelId, current);
  if (input.category.tracking !== current.tracking) throw fail('categoryId', 'The new category tracks assets another way. Register the asset again under it instead.');
  const reason = str(body, 'reason');
  const status = body.status ? (String(body.status) as AssetStatus) : null;
  const key = serialKey(input.values.serialNumber as string | null);
  const matches = key && key !== current.serialKey ? await serialMatches(context, key, assetId) : null;
  const saved = await db().runTransaction(async (tx) => {
    const { ref, row } = await readRecord<HotelAsset>(tx, context, 'assets', assetId, 'asset');
    if (GONE_STATUSES.includes(row.status)) throw new HotelRuleError(`This asset is ${ASSET_STATUS_LABEL[row.status].toLowerCase()}; its record is kept as it was.`, 409);
    if (body.expectedUpdatedAt && body.expectedUpdatedAt !== row.updatedAt) throw new HotelRuleError('Someone else changed this asset while you were editing. Reload and try again.', 409);
    const patch: Record<string, unknown> = { ...input.values, quantity: input.quantity, serialKey: key };
    // A move, a price or a quantity on the books is a sensitive change: it needs its reason.
    const sensitive = (['locationId', 'purchasePrice', 'quantity', 'serialNumber'] as const).filter((field) => field in patch && row[field] !== null && JSON.stringify(row[field]) !== JSON.stringify(patch[field] ?? null));
    if (patch.locationId !== undefined && patch.locationId !== row.locationId) {
      if (row.activeTransferId) throw new HotelRuleError('A transfer is open for this asset; its location follows from that.', 409);
      if (row.locationId) throw fail('locationId', 'To move an asset, raise a transfer. That records who sent and received it.');
      if (!status) patch.status = statusAt(input.location, { condition: String(patch.condition) }, row.status);
    }
    if (status && status !== row.status) {
      if (!MANUAL_ASSET_STATUSES.includes(status) || row.openRepairIds.length || row.activeTransferId || row.activeDisposalId) throw new HotelRuleError('The status of this asset follows from an open repair, transfer or disposal.', 409);
      patch.status = status;
      sensitive.push('locationId');
    }
    if (sensitive.length && !reason) throw fail('reason', 'Give the reason for this change.');
    if (matches) patch.serialReview = matches.length ? { matches, status: 'pending', note: null } : null;
    else if (!key) patch.serialReview = null;
    const next = { ...row, ...patch, ...stampEdit(context) } as HotelAsset;
    tx.set(ref, stripUndefined(next));
    history(tx, context, { type: 'asset', id: assetId, ref: row.code, hotelId: row.hotelId, action: 'Edited asset', before: row, after: next, reason });
    return next;
  });
  touched('assets');
  afterLog(context, 'Edit Hotel Asset', assetId, saved.code, { reason });
  return { asset: saved };
}

/** Small, single-purpose changes: a cleared serial number, a meter reading, a flag, a retirement. */
export async function assetAction(context: HotelContext, assetId: string, body: Body) {
  const action = String(body.action ?? '');
  const saved = await db().runTransaction(async (tx) => {
    const { ref, row } = await readRecord<HotelAsset>(tx, context, 'assets', assetId, 'asset');
    const patch: Partial<HotelAsset> = {};
    let label = '';
    if (action === 'clear_serial') {
      need(context, 'assets.edit', row.hotelId);
      if (!row.serialReview) throw new HotelRuleError('There is no serial number to review.', 409);
      patch.serialReview = { ...row.serialReview, status: 'cleared', note: needText(body, 'note', 'What you found') };
      label = 'Reviewed duplicate serial number';
    } else if (action === 'meter') {
      if (!may(context, 'maintenance.perform', row.hotelId)) need(context, 'assets.edit', row.hotelId);
      const hours = Number(body.hours);
      if (body.hours === '' || !Number.isFinite(hours) || hours < 0) throw fail('hours', 'Enter the meter reading.');
      if (row.meterHours !== null && hours < row.meterHours && !str(body, 'note')) throw fail('note', `The last reading was ${row.meterHours}. Say why it is lower.`);
      patch.meterHours = hours;
      label = 'Recorded operating hours';
    } else if (action === 'flag' || action === 'unflag') {
      need(context, 'disposal.create', row.hotelId);
      patch.replacementFlag = action === 'flag' ? { reason: needText(body, 'note', 'The reason'), at: context.now, byName: context.userName } : null;
      label = action === 'flag' ? 'Flagged for replacement assessment' : 'Removed replacement flag';
    } else if (action === 'move') {
      // Correcting where something is inside the same hotel needs no transfer only when it has no place yet.
      throw new HotelRuleError('To move an asset, raise a transfer.');
    } else throw new HotelRuleError('Unknown action.');
    tx.set(ref, { ...patch, ...stampEdit(context) }, { merge: true });
    history(tx, context, { type: 'asset', id: assetId, ref: row.code, hotelId: row.hotelId, action: label, before: row, after: patch, reason: str(body, 'note') });
    return { ...row, ...patch };
  });
  touched('assets');
  return { asset: saved };
}

export async function listAssets(context: HotelContext, hotelId?: string | null) {
  const org = context.organizationId;
  const reach = hotelsFor(context, 'assets.view', hotelId);
  const [rows, hotels, cats, places, rules] = [await assets(org), await properties(org), await categories(org), indexLocations(await locations(org)), context.settings];
  const hotelNames = new Map(hotels.map((hotel) => [hotel.id, hotel.name]));
  const catNames = new Map(cats.map((category) => [category.id, category.name]));
  return {
    rows: rows.filter((asset) => reach.has(asset.hotelId)).map((asset) => ({
      id: asset.id, code: asset.code, name: asset.name, categoryId: asset.categoryId, category: catNames.get(asset.categoryId) ?? '', subcategory: asset.subcategory, hotelId: asset.hotelId, hotel: hotelNames.get(asset.hotelId) ?? '', locationId: asset.locationId, location: locationPath(asset.locationId, places), roomId: partOf(asset.locationId, 'room', places)?.id ?? null, floorId: partOf(asset.locationId, 'floor', places)?.id ?? null,
      brand: asset.brand, model: asset.model, serialNumber: asset.serialNumber, quantity: asset.quantity, unit: asset.unit, purchaseDate: asset.purchaseDate, purchasePrice: asset.purchasePrice, vendorId: asset.vendorId, warrantyExpiry: asset.warrantyExpiry, condition: asset.condition, status: asset.status, responsibleUserId: asset.responsibleUserId, repairCount: asset.repairCount, repairCost: asset.repairCost, nextServiceDate: asset.nextServiceDate,
      busy: asset.activeTransferId ? 'transfer' : asset.activeDisposalId ? 'disposal' : asset.openRepairIds.length ? 'repair' : null,
      attention: [asset.serialReview?.status === 'pending' ? 'Duplicate serial number' : null, asset.replacementFlag || replacementReasons(asset, rules.replacement).length ? 'Assess for replacement' : null].filter(Boolean),
      createdAt: asset.createdAt,
    })).sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
  };
}

export async function assetDetail(context: HotelContext, idOrCode: string) {
  const org = context.organizationId;
  const all = await assets(org);
  const asset = all.find((entry) => entry.id === idOrCode) ?? all.find((entry) => entry.code.toLowerCase() === idOrCode.toLowerCase());
  // The same answer for "no such asset" and "not yours": a scanned label gives nothing away.
  if (!asset || !may(context, 'assets.view', asset.hotelId)) throw new HotelRuleError('That asset was not found, or it is at a hotel you do not have access to.', 404);
  const [cats, places, allRepairs, amcs, moves, orders, claims, disposalRows, trail] = await Promise.all([categories(org), locations(org), repairs(org), contracts(org), transfers(org), workOrders(org), warrantyClaims(org), disposals(org), recordHistory(context, asset.id)]);
  const index = indexLocations(places);
  const category = cats.find((entry) => entry.id === asset.categoryId);
  const own = allRepairs.filter((repair) => repair.assetId === asset.id).sort((a, b) => b.breakdownAt.localeCompare(a.breakdownAt));
  const tasks = orders.filter((order) => order.assetId === asset.id).sort((a, b) => b.dueDate.localeCompare(a.dueDate));
  const services = [
    ...tasks.filter((order) => order.completedAt).map((order) => ({ type: order.serviceType ?? order.scheduleName, date: String(order.completedAt).slice(0, 10), detail: order.result, cost: order.cost, link: null as string | null })),
    ...own.filter((repair) => repair.completedAt).flatMap((repair) => (repair.serviceTypes.length ? repair.serviceTypes : ['Repair']).map((type) => ({ type, date: String(repair.completedAt).slice(0, 10), detail: `${repair.number}: ${repair.problem}`, cost: repair.totalCost, link: `/hotel-management/repairs/${repair.id}` }))),
  ].sort((a, b) => b.date.localeCompare(a.date));
  return {
    asset, category, path: locationPath(asset.locationId, index), coverage: coverageOf(asset, amcs, context.today),
    analytics: assetAnalytics(asset, own, context.settings.replacement.repeatDays), replacementReasons: replacementReasons(asset, context.settings.replacement),
    bookValue: bookValue(asset, category, context.settings.depreciation, context.today),
    repairs: may(context, 'repairs.view', asset.hotelId) ? own : [], services, workOrders: tasks.slice(0, 100),
    transfers: moves.filter((move) => move.lines.some((line) => line.assetId === asset.id)).sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    claims: claims.filter((claim) => claim.assetId === asset.id), disposals: disposalRows.filter((row) => row.assetId === asset.id),
    serialMatches: (asset.serialReview?.matches ?? []).map((id) => all.find((entry) => entry.id === id)).filter((entry) => entry && may(context, 'assets.view', entry.hotelId)).map((entry) => ({ id: entry!.id, code: entry!.code, name: entry!.name })),
    history: trail,
  };
}

/** Everything recorded about one record, newest first. Callers check the right to see it. */
export async function recordHistory(context: HotelContext, recordId: string): Promise<HistoryEntry[]> {
  const snapshot = await db().collection(HOTEL_COLLECTIONS.history).where('recordId', '==', recordId).get();
  return snapshot.docs.map((doc) => ({ ...doc.data(), id: doc.id }) as HistoryEntry).filter((entry) => entry.organizationId === context.organizationId).sort((a, b) => b.at.localeCompare(a.at)).slice(0, 300);
}
export async function historyFor(context: HotelContext, recordId: string) {
  const rows = await recordHistory(context, recordId);
  const visible = rows.filter((entry) => (entry.hotelId ? context.rights.byHotel[entry.hotelId] : may(context, 'settings.view') || (entry.recordType === 'vendor' && may(context, 'vendors.view'))));
  return { rows: visible };
}
export async function itemLedger(context: HotelContext, itemId: string, hotelId?: string | null) {
  const reach = hotelsFor(context, 'stock.view', hotelId);
  const snapshot = await col('ledger').where('itemId', '==', itemId).get();
  return { rows: snapshot.docs.map((doc) => ({ ...doc.data(), id: doc.id }) as LedgerEntry).filter((entry) => entry.organizationId === context.organizationId && reach.has(entry.hotelId)).sort((a, b) => b.at.localeCompare(a.at) || b.id.localeCompare(a.id)).slice(0, 500) };
}

/* ── Excel import ── */

const MAX_IMPORT = 1000;
const isoDate = (value: unknown): string | null => {
  const text = String(value ?? '').trim();
  if (!text) return null;
  const dmy = text.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  return dmy ? `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}` : text.slice(0, 10);
};

export async function importAssets(context: HotelContext, body: Body) {
  const hotelId = String(body.hotelId ?? '');
  need(context, 'assets.create', hotelId || null);
  const org = context.organizationId;
  const hotel = await hotelById(context, hotelId);
  const given = Array.isArray(body.rows) ? (body.rows as Body[]) : [];
  if (!given.length) throw new HotelRuleError('The file has no rows.');
  if (given.length > MAX_IMPORT) throw new HotelRuleError(`Import at most ${MAX_IMPORT} assets at a time.`);
  const [cats, places, vendorRows, existing] = await Promise.all([categories(org), locations(org), vendors(org), assets(org)]);
  const index = indexLocations(places);
  const own = places.filter((place) => place.hotelId === hotelId && place.active);
  const serials = new Map<string, string>();
  for (const asset of existing) if (asset.serialKey && !GONE_STATUSES.includes(asset.status)) serials.set(asset.serialKey, asset.code);
  const legacy = new Set(existing.filter((asset) => asset.hotelId === hotelId && asset.legacyCode).map((asset) => String(asset.legacyCode).toLowerCase()));
  const same = (a: unknown, b: unknown) => String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase();

  const results: { row: number; name: string; errors: string[]; warnings: string[] }[] = [];
  const ready: { row: number; input: Prepared }[] = [];
  const { validateFields, formFields } = await import('../forms');
  for (const [position, raw] of given.entries()) {
    const errors: string[] = [];
    const warnings: string[] = [];
    const at = (column: (typeof IMPORT_COLUMNS)[number]) => raw[column];
    const category = cats.find((entry) => entry.active && (same(entry.name, at('Category')) || same(entry.code, at('Category'))));
    if (!category) errors.push(at('Category') ? `Category “${at('Category')}” is not in the list.` : 'Category is required.');
    let location: HotelLocation | null = null;
    if (String(at('Location') ?? '').trim()) {
      const found = own.filter((place) => same(place.name, at('Location')) || same(place.code, at('Location')) || same(locationPath(place.id, index), at('Location')));
      if (found.length === 1) location = found[0];
      else errors.push(found.length ? `Location “${at('Location')}” matches ${found.length} places. Give the full path, such as Main › First floor › 101.` : `Location “${at('Location')}” is not at this hotel.`);
    }
    const vendor = String(at('Supplier') ?? '').trim() ? vendorRows.find((entry) => same(entry.name, at('Supplier')) || same(entry.code, at('Supplier'))) : null;
    if (vendor === undefined) warnings.push(`Supplier “${at('Supplier')}” is not in the vendor list and will be left blank.`);
    const condition = CONDITIONS.find((entry) => same(entry, at('Condition') || 'Good'));
    if (!condition) errors.push(`Condition must be one of ${CONDITIONS.join(', ')}.`);
    const checked = validateFields(formFields('asset', context.settings.fields), {
      name: at('Asset name'), categoryId: category?.id, subcategory: at('Subcategory'), locationId: location?.id, exactLocation: at('Exact location'), brand: at('Brand'), model: at('Model'), serialNumber: at('Serial number'), quantity: at('Quantity') || 1, unit: at('Unit'), condition, purchaseDate: isoDate(at('Purchase date')), purchasePrice: String(at('Purchase price') ?? '').replace(/[₹,\s]/g, ''), vendorId: vendor?.id, poReference: at('PO number'), invoiceNumber: at('Invoice number'), installationDate: isoDate(at('Installation date')), warrantyStart: isoDate(at('Warranty from')), warrantyExpiry: isoDate(at('Warranty until')), usefulLifeYears: at('Useful life (years)'), legacyCode: at('Old asset code'), remarks: at('Remarks'),
    });
    for (const [key, message] of Object.entries(checked.errors)) if (!['categoryId', 'condition'].includes(key)) errors.push(message);
    const quantity = Number(at('Quantity') || 1);
    if (!Number.isInteger(quantity) || quantity < 1) errors.push('Quantity must be a whole number, 1 or more.');
    else if (category && category.tracking !== 'quantity' && quantity !== 1) errors.push(`${category.name} is tracked one by one: use one row for each piece.`);
    if (checked.values.warrantyStart && checked.values.warrantyExpiry && String(checked.values.warrantyStart) > String(checked.values.warrantyExpiry)) errors.push('The warranty ends before it starts.');
    for (const key of ['purchaseDate', 'installationDate']) if (checked.values[key] && String(checked.values[key]) > context.today) errors.push('A purchase or installation date is in the future.');
    const key = serialKey(checked.values.serialNumber as string | null);
    if (category?.tracking === 'serialized' && !key) warnings.push('No serial number.');
    if (key && serials.has(key)) warnings.push(`Serial number is also on ${serials.get(key)}. It will be flagged for review.`);
    if (key) serials.set(key, `row ${position + 2}`);
    const old = String(checked.values.legacyCode ?? '').toLowerCase();
    if (old && legacy.has(old)) errors.push(`Old asset code ${checked.values.legacyCode} is already registered.`);
    if (old) legacy.add(old);
    results.push({ row: position + 2, name: String(at('Asset name') ?? ''), errors, warnings });
    if (!errors.length && category) ready.push({ row: position + 2, input: { values: { ...checked.values, custom: {} }, category, hotel, location, quantity } });
  }
  const failed = results.filter((entry) => entry.errors.length).length;
  if (body.preview !== false) return { preview: true, total: given.length, ready: ready.length, failed, results };
  if (failed && !body.skipFailed) throw new HotelRuleError(`${failed} row${failed === 1 ? ' has' : 's have'} errors. Correct them, or choose to import only the good rows.`);

  const base = requestId(body);
  let created = 0;
  // Fifty at a time, each batch all or nothing; ids come from the request, so a retry never doubles.
  for (let start = 0; start < ready.length; start += 50) {
    const batch = ready.slice(start, start + 50);
    created += await db().runTransaction(async (tx) => {
      const refs = batch.map((entry) => col('assets').doc(`${base}_r${entry.row}`));
      const present = await tx.getAll(...refs);
      const todo = batch.filter((_, position) => !present[position].exists);
      const claims: { rows: typeof todo; codes: string[]; take: (ids: string[]) => void }[] = [];
      for (const rows of byCounter(context, todo)) claims.push({ rows, ...(await nextAssetCodes(tx, context, hotel, rows[0].input.category, rows.length)) });
      for (const { rows, codes, take } of claims) {
        take(rows.map((entry) => `${base}_r${entry.row}`));
        rows.forEach((entry, position) => {
          const id = `${base}_r${entry.row}`;
          const key = serialKey(entry.input.values.serialNumber as string | null);
          const matches = key ? existing.filter((asset) => asset.serialKey === key && !GONE_STATUSES.includes(asset.status)).map((asset) => asset.id) : [];
          const twins = key ? ready.filter((other) => other.row !== entry.row && serialKey(other.input.values.serialNumber as string | null) === key).map((other) => `${base}_r${other.row}`) : [];
          const asset = newAsset(context, id, codes[position], entry.input, [...matches, ...twins]);
          tx.set(col('assets').doc(id), asset);
          history(tx, context, { type: 'asset', id, ref: asset.code, hotelId, action: 'Imported from Excel', after: { code: asset.code, name: asset.name } });
        });
      }
      return todo.length;
    });
  }
  touched('assets');
  afterLog(context, 'Import Hotel Assets', hotelId, hotel.name, { created, failed });
  return { preview: false, total: given.length, created, failed, results: results.filter((entry) => entry.errors.length) };
}
