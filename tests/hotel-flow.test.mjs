/**
 * Hotel Management — the server end to end, against an in-memory Firestore: §27 of the module's
 * specification. The flows build on each other in order. Run: npm run test:hotel
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { FakeFirestore } from './helpers/fake-firestore.mjs';

/** The shared fake, plus what a real transaction does when a document it read changes: start again. */
class ContendedFirestore extends FakeFirestore {
  constructor() { super(); this._versions = new Map(); this.retries = 0; }
  _apply(write) { super._apply(write); this._versions.set(write.ref.path, (this._versions.get(write.ref.path) ?? 0) + 1); }
  async runTransaction(fn) {
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const read = new Map();
      const writes = [];
      const note = (ref) => { if (writes.length) throw new Error('transaction reads must come before writes'); if (!read.has(ref.path)) read.set(ref.path, this._versions.get(ref.path) ?? 0); return ref.get(); };
      const tx = { get: note, getAll: (...refs) => Promise.all(refs.map(note)), set: (ref, data, options) => { writes.push({ type: 'set', ref, data, options }); return tx; }, delete: (ref) => { writes.push({ type: 'delete', ref }); return tx; } };
      const current = () => [...read].every(([path, version]) => (this._versions.get(path) ?? 0) === version);
      // What a transaction read can never change under it: a refusal based on mixed reads is a retry.
      const result = await fn(tx).catch((error) => { if (current()) throw error; return null; });
      if (current()) { writes.forEach((write) => this._apply(write)); return result; }
      this.retries += 1;
    }
    throw new Error('too much contention');
  }
}
globalThis.__db = new ContendedFirestore();
const db = globalThis.__db;

const { resolveHotelRights, HOTEL_ACTIONS: HOTEL_ACTIONS_REF, HOTEL_ACTION_KEYS } = await import('../src/lib/hotel/access.ts');
const store = await import('../src/lib/hotel/server/store.ts');
const { saveProperty, saveTeam, saveLocation, addRooms, listRooms, roomDetail, saveRoomType, saveSettings, setRoomBlock, bootstrap, saveBudget, saveCategory } = await import('../src/lib/hotel/server/masters.ts');
const { createAsset, createAssets, editAsset, assetAction, assetDetail, listAssets, importAssets } = await import('../src/lib/hotel/server/assets.ts');
const { createTransfer, transferAction } = await import('../src/lib/hotel/server/transfers.ts');
const { saveItem, createStockDocument, stockAction, stockSummary, ledger } = await import('../src/lib/hotel/server/stock.ts');
const { createRepair, repairAction, repairDetail, listRepairs } = await import('../src/lib/hotel/server/repairs.ts');
const { saveSchedule, generateTasks, listMaintenance, workOrderAction } = await import('../src/lib/hotel/server/maintenance.ts');
const { saveContract, contractAction, saveClaim } = await import('../src/lib/hotel/server/contracts.ts');
const { startVerification, verificationAction } = await import('../src/lib/hotel/server/verification.ts');
const { createDisposal, disposalAction } = await import('../src/lib/hotel/server/disposal.ts');
const { listApprovals, decide } = await import('../src/lib/hotel/server/approvals.ts');
const { dashboard, runReport, search, savedViews, saveView, removeView } = await import('../src/lib/hotel/server/overview.ts');
const { HOTEL_JOBS, runHotelJob } = await import('../src/lib/hotel/server/jobs.ts');
const { systemContext } = await import('../src/lib/hotel/server/context.ts');
const { findRoute, HOTEL_ROUTES } = await import('../src/lib/hotel/server/routes.ts');
const { REPORTS } = await import('../src/lib/hotel/reports.ts');
const { dateKey } = await import('../src/lib/hotel/types.ts');

for (const id of ['admin', 'gm1', 'gm2', 'store1', 'store2', 'maint1', 'tech1', 'house1', 'out']) db.seed('users', id, { name: id.toUpperCase(), email: `${id}@example.com`, status: 'Active', organizationId: 'org' });
db.seed('vendors', 'v1', { vendorName: 'CoolCare', status: 'Active' });

let clock = Date.parse('2026-12-01T04:00:00.000Z');
let sequence = 0;
const rid = () => `request-${String((sequence += 1)).padStart(5, '0')}`;
const wait = (hours) => { clock += hours * 3_600_000; };
const EVERYTHING = {};
for (const key of HOTEL_ACTION_KEYS) (EVERYTHING[`Hotel Management.${HOTEL_ACTIONS_REF[key][0]}`] ??= []).push(HOTEL_ACTIONS_REF[key][1]);
EVERYTHING['Hotel Management'] = ['View Module'];
EVERYTHING['Hotel Management.Properties'].push('View All Hotels');

/** A request from this person now: rights worked out as the server does. */
async function as(userId) {
  store.forgetEverything();
  clock += 1000;
  const now = new Date(clock).toISOString();
  const [settings, hotels] = [await store.settingsFor('org'), await store.properties('org')];
  return { userId, userName: userId.toUpperCase(), userEmail: null, organizationId: 'org', access: {}, employeeId: null, settings, rights: resolveHotelRights(userId === 'admin' ? EVERYTHING : {}, userId, hotels, settings.roleActions), now, today: dateKey(now) };
}
const rejects = (promise, status, pattern) => assert.rejects(promise, (error) => { assert.equal(error.name, 'HotelRuleError', error.stack); assert.equal(error.status, status, error.message); if (pattern) assert.match(error.message, pattern); return true; });
const notices = async () => { for (let round = 0; round < 3; round += 1) await Promise.all((globalThis.__after ?? []).splice(0).map((task) => task())); return (globalThis.__notices ?? []).splice(0); };
const asset = (id) => db.read('hotelAssets', id);
const balance = (storeId, itemId) => db.read('hotelStockBalances', `${storeId}__${itemId}`);
const approve = async (who, recordId, yes = true, note = null) => { const row = [...db._store].filter(([path]) => path.startsWith('hotelApprovals/')).map(([path, data]) => ({ id: path.split('/')[1], ...data })).find((entry) => entry.recordId === recordId && entry.status === 'pending'); assert.ok(row, 'an approval is waiting'); return decide(await as(who), row.id, yes, note); };

const ids = {};

test('hotels, teams and places', async () => {
  ids.h1 = (await saveProperty(await as('admin'), { name: 'Hotel One', code: 'htl01', clientRequestId: rid() })).property.id;
  ids.h2 = (await saveProperty(await as('admin'), { name: 'Hotel Two', code: 'HTL02', clientRequestId: rid() })).property.id;
  await rejects(saveProperty(await as('admin'), { name: 'Again', code: 'HTL01', clientRequestId: rid() }), 409, /already uses/);
  await rejects(saveProperty(await as('tech1'), { name: 'Mine', code: 'HTL09', clientRequestId: rid() }), 403);
  const member = (userId, role) => ({ userId, role });
  await saveTeam(await as('admin'), ids.h1, { members: [member('gm1', 'Hotel General Manager'), member('store1', 'Storekeeper'), member('maint1', 'Maintenance Manager'), member('tech1', 'Technician'), member('house1', 'Housekeeping Staff')] });
  await saveTeam(await as('admin'), ids.h2, { members: [member('gm2', 'Hotel General Manager'), member('store2', 'Storekeeper')] });
  await rejects(saveTeam(await as('gm1'), ids.h1, { members: [member('out', 'Super Admin')] }), 403, /more at this hotel than you can/);
  const place = async (body) => (await saveLocation(await as('admin'), { clientRequestId: rid(), ...body })).location.id;
  ids.b1 = await place({ hotelId: ids.h1, type: 'building', name: 'Main' });
  ids.f1 = await place({ hotelId: ids.h1, type: 'floor', name: 'First', parentId: ids.b1 });
  ids.s1 = await place({ hotelId: ids.h1, type: 'store', name: 'Central store' });
  ids.s2 = await place({ hotelId: ids.h2, type: 'store', name: 'Store two' });
  await rejects(saveLocation(await as('admin'), { hotelId: ids.h1, type: 'building', name: 'Inside', parentId: ids.f1, clientRequestId: rid() }), 400, /cannot be inside/);
  await rejects(saveLocation(await as('store1'), { hotelId: ids.h1, type: 'floor', name: 'Second', clientRequestId: rid() }), 403);
  assert.deepEqual(await addRooms(await as('admin'), { hotelId: ids.h1, parentId: ids.f1, rooms: '101-105, 105, 110', clientRequestId: rid() }), { added: 6, skipped: 1 });
  ids.r101 = (await store.locations('org')).find((row) => row.name === '101').id;
  ids.r102 = (await store.locations('org')).find((row) => row.name === '102').id;
  ids.b2 = await place({ hotelId: ids.h2, type: 'building', name: 'Tower' });
  ids.f2 = await place({ hotelId: ids.h2, type: 'floor', name: 'Second', parentId: ids.b2 });
  ids.h2room = await place({ hotelId: ids.h2, type: 'room', name: '201', parentId: ids.f2 });
  await rejects(saveLocation(await as('admin'), { hotelId: ids.h2, type: 'floor', name: 'Loose', clientRequestId: rid() }), 400, /Choose the building/);
  for (const parentId of [null, ids.b2]) await rejects(saveLocation(await as('admin'), { hotelId: ids.h2, type: 'room', name: '999', parentId, clientRequestId: rid() }), 400, /Choose the floor/);
  assert.equal((await bootstrap(await as('gm2'))).hotels.length, 1);
  await notices();
});

test('assets: codes, duplicate serial numbers, one record for a repeated request', async () => {
  ids.ac = 'org_seed-ac';
  const request = { hotelId: ids.h1, name: 'Split AC', categoryId: ids.ac, condition: 'Good', serialNumber: 'SN-1', locationId: ids.r101, installationDate: '2026-01-01', purchasePrice: 40000, warrantyExpiry: '2026-12-20', clientRequestId: rid() };
  const [first, again] = await Promise.all([createAsset(await as('admin'), request), createAsset(await as('admin'), request)]);
  assert.equal(first.asset.id, again.asset.id);
  ids.a1 = first.asset.id;
  assert.equal(first.asset.code, 'HTL01-AC-00001');
  assert.equal(asset(ids.a1).status, 'working');
  const twin = await createAsset(await as('admin'), { ...request, serialNumber: 'sn 1', locationId: ids.r102, clientRequestId: rid() });
  ids.a2 = twin.asset.id;
  assert.equal(twin.duplicateSerials, 1);
  assert.equal(asset(ids.a2).serialReview.status, 'pending');
  const chairs = await createAsset(await as('admin'), { hotelId: ids.h1, name: 'Chair', categoryId: 'org_seed-fur', condition: 'New', copies: 3, locationId: ids.r101, purchasePrice: 1000, clientRequestId: rid() });
  assert.equal(chairs.count, 3);
  ids.pillows = (await createAsset(await as('admin'), { hotelId: ids.h1, name: 'Pillow', categoryId: 'org_seed-acc', condition: 'New', quantity: 10, locationId: ids.s1, purchasePrice: 1000, clientRequestId: rid() })).asset.id;
  assert.equal(asset(ids.pillows).status, 'in_store');
  await rejects(createAsset(await as('gm2'), { ...request, clientRequestId: rid() }), 403);
  await rejects(assetDetail(await as('gm2'), ids.a1), 404, /not found/);
  assert.equal((await assetDetail(await as('tech1'), 'htl01-ac-00001')).asset.id, ids.a1);
  assert.equal((await listAssets(await as('gm2'))).rows.length, 0);
  await rejects(listAssets(await as('gm2'), ids.h1), 403);
});

test('editing an asset: a reason for what matters, no stale save, no move without a transfer', async () => {
  const body = { name: 'Split AC', categoryId: ids.ac, condition: 'Good', serialNumber: 'SN-1', locationId: ids.r101, installationDate: '2026-01-01', warrantyExpiry: '2026-12-20', purchasePrice: 45000 };
  await rejects(editAsset(await as('admin'), ids.a1, body), 400, /reason/);
  await rejects(editAsset(await as('admin'), ids.a1, { ...body, reason: 'x', expectedUpdatedAt: 'old' }), 409, /Someone else/);
  await rejects(editAsset(await as('admin'), ids.a1, { ...body, locationId: ids.r102, reason: 'x' }), 400, /raise a transfer/);
  await editAsset(await as('admin'), ids.a1, { ...body, reason: 'Invoice corrected' });
  const trail = (await assetDetail(await as('admin'), ids.a1)).history;
  assert.deepEqual(trail[0].changes.find((change) => change.field === 'purchasePrice'), { field: 'purchasePrice', from: 40000, to: 45000 });
  assert.equal(trail[0].reason, 'Invoice corrected');
  await assetAction(await as('admin'), ids.a2, { action: 'clear_serial', note: 'Maker reuses numbers' });
  assert.equal(asset(ids.a2).serialReview.status, 'cleared');
});

test('import: preview writes nothing; bad rows are named; a repeated commit adds nothing', async () => {
  const rows = [{ 'Asset name': 'TV', Category: 'TV', Location: '103', 'Serial number': 'TV1', 'Purchase date': '05/03/2026' }, { 'Asset name': '', Category: 'Nope', Location: '999' }, { 'Asset name': 'Bed', Category: 'Furniture and fixtures', Quantity: 2 }];
  const count = () => [...db._store.keys()].filter((path) => path.startsWith('hotelAssets/')).length;
  const before = count();
  const preview = await importAssets(await as('admin'), { hotelId: ids.h1, rows });
  assert.deepEqual([preview.ready, preview.failed, count() - before], [1, 2, 0]);
  assert.match(preview.results[2].errors.join(), /one row for each piece/);
  const commit = { hotelId: ids.h1, rows, preview: false, clientRequestId: rid() };
  await rejects(importAssets(await as('admin'), commit), 400, /have errors/);
  assert.equal((await importAssets(await as('admin'), { ...commit, skipFailed: true })).created, 1);
  assert.equal((await importAssets(await as('admin'), { ...commit, skipFailed: true })).created, 0);
  assert.equal(count() - before, 1);
});

test('rooms against their standard', async () => {
  const type = await saveRoomType(await as('admin'), { name: 'Deluxe', template: [{ categoryId: ids.ac, quantity: 1 }, { categoryId: 'org_seed-fur', label: 'Chair', quantity: 4 }], clientRequestId: rid() });
  await saveLocation(await as('admin'), { name: '101', parentId: ids.f1, roomTypeId: type.roomType.id, active: true }, ids.r101);
  const detail = await roomDetail(await as('gm1'), ids.r101);
  assert.deepEqual(detail.comparison.map((line) => line.state), ['ok', 'missing']);
  assert.equal((await listRooms(await as('gm1'))).rows.length, 6);
});

test('many rooms at once, each on its own floor and of its own type', async () => {
  const hotel = { hotelId: ids.h2 };
  const place = async (body) => (await saveLocation(await as('admin'), { ...hotel, clientRequestId: rid(), ...body })).location.id;
  const annexe = await place({ type: 'building', name: 'Annexe' });
  const floor = await place({ type: 'floor', name: 'Third', parentId: annexe });
  const type = (await store.roomTypes('org'))[0].id;
  const lines = [{ rooms: '301', parentId: floor, roomTypeId: type }, { rooms: 'A1-A3', parentId: floor }, { rooms: '301', parentId: floor }, { rooms: '201', parentId: ids.f2 }];
  await rejects(addRooms(await as('store2'), { ...hotel, lines, clientRequestId: rid() }), 403);
  const before = (await store.locations('org')).length;
  await assert.rejects(addRooms(await as('admin'), { ...hotel, lines: [...lines, { rooms: '', parentId: floor }, { rooms: '9-3', parentId: floor }, { rooms: '401', parentId: ids.f1 }, { rooms: '402' }, { rooms: '403', parentId: annexe }], clientRequestId: rid() }), (error) => { assert.deepEqual(Object.keys(error.details.fields).sort(), ['lines.4.rooms', 'lines.5.rooms', 'lines.6.parentId', 'lines.7.parentId', 'lines.8.parentId']); return true; });
  store.forgetEverything();
  assert.equal((await store.locations('org')).length, before, 'a bad row saves nothing');
  assert.deepEqual(await addRooms(await as('admin'), { ...hotel, lines, clientRequestId: rid() }), { added: 4, skipped: 2 });
  store.forgetEverything();
  const room = (await store.locations('org')).find((row) => row.hotelId === ids.h2 && row.name === '301');
  assert.deepEqual([room.parentId, room.roomTypeId], [floor, type]);
  ids.r301 = room.id;
  // The same number in another building is another room; twice in one building is not allowed.
  assert.deepEqual(await addRooms(await as('admin'), { ...hotel, lines: [{ rooms: '301', parentId: ids.f2 }], clientRequestId: rid() }), { added: 1, skipped: 0 });
  await rejects(saveLocation(await as('admin'), { ...hotel, type: 'room', name: '301', parentId: floor, clientRequestId: rid() }), 409, /in this building/);
  await rejects(saveLocation(await as('admin'), { name: 'Third', parentId: ids.b2, active: true }, floor), 409, /already has room 301/);
  // A room from before the rule keeps its place until it is moved.
  db.seed('hotelLocations', 'old-room', { ...room, id: 'old-room', name: 'Old', parentId: null });
  store.forgetEverything();
  await saveLocation(await as('admin'), { name: 'Old suite', parentId: null, active: true }, 'old-room');
  await rejects(saveLocation(await as('admin'), { name: 'Old suite', parentId: annexe, active: true }, 'old-room'), 400, /Choose the floor/);
  db._store.delete('hotelLocations/old-room');
  store.forgetEverything();
});

test('several assets put in a room at once: all or none, each with its code', async () => {
  const count = () => [...db._store.keys()].filter((path) => path.startsWith('hotelAssets/')).length;
  const place = { hotelId: ids.h2, locationId: ids.r301 };
  const line = (name, categoryId, extra) => ({ name, categoryId, condition: 'New', count: 1, ...extra });
  const lines = [line('Split AC', ids.ac, { serialNumber: 'R301-1' }), line('Chair', 'org_seed-fur', { count: '2' }), line('Pillow', 'org_seed-acc', { count: 4 }), line('Table', 'org_seed-fur'), line('Second AC', ids.ac, { serialNumber: 'r301 1' })];
  const before = count();
  await rejects(createAssets(await as('gm1'), { ...place, lines, clientRequestId: rid() }), 403);
  await assert.rejects(createAssets(await as('admin'), { ...place, lines: [...lines, line('', ids.ac), line('Fan', ids.ac, { count: 2, serialNumber: 'X' }), line('Lamp', ids.ac, { count: 0.5 })], clientRequestId: rid() }), (error) => { assert.deepEqual(Object.keys(error.details.fields).sort(), ['lines.5.name', 'lines.6.serialNumber', 'lines.7.count']); return true; });
  await rejects(createAssets(await as('admin'), { ...place, locationId: ids.r101, lines, clientRequestId: rid() }), 400);
  assert.equal(count(), before, 'nothing is half saved');
  const request = { ...place, lines, clientRequestId: rid() };
  assert.deepEqual(await createAssets(await as('admin'), request), { count: 6, duplicateSerials: 1 });
  await createAssets(await as('admin'), request);
  assert.equal(count() - before, 6, 'a repeated request adds nothing');
  const inside = (await roomDetail(await as('gm2'), ids.r301)).assets;
  assert.equal(new Set(inside.map((row) => row.code)).size, 6);
  assert.equal(inside.find((row) => row.name === 'Pillow').quantity, 4);
  // A code without the category in it: all categories then share one run of numbers.
  const { assetCodeFormat } = await store.settingsFor('org');
  await saveSettings(await as('admin'), { settings: { assetCodeFormat: '{HOTEL}-{SEQ:4}' } });
  await createAssets(await as('admin'), { ...place, lines: lines.slice(1, 4), clientRequestId: rid() });
  const plain = (await roomDetail(await as('gm2'), ids.r301)).assets.filter((row) => /^HTL02-\d{4}$/.test(row.code));
  assert.equal(new Set(plain.map((row) => row.code)).size, 4);
  await saveSettings(await as('admin'), { settings: { assetCodeFormat } });
  for (const [path] of [...db._store]) if (path.startsWith('hotelAssets/') && inside.concat(plain).some((row) => path.endsWith(`/${row.id}`))) db._store.delete(path);
  store.forgetEverything();
});

test('stock: a purchase requisition is approved, ordered and received in parts, never twice', async () => {
  ids.gas = (await saveItem(await as('store1'), { name: 'R32 gas', group: 'AC spare parts', unit: 'kg', reorderLevel: 5, minimumLevel: 2, standardRate: 500, clientRequestId: rid() })).item.id;
  ids.fuse = (await saveItem(await as('store1'), { name: 'Fuse', group: 'Electrical materials', unit: 'nos', clientRequestId: rid() })).item.id;
  const pr = (await createStockDocument(await as('store1'), { type: 'purchase_requisition', hotelId: ids.h1, reason: 'Summer', lines: [{ itemId: ids.gas, quantity: 10 }], clientRequestId: rid() })).document;
  assert.equal(pr.status, 'requested');
  assert.equal(pr.value, 5000);
  const receive = async (quantity, over = {}) => createStockDocument(await as('store1'), { type: 'receipt', storeId: ids.s1, sourceDocId: pr.id, vendorId: 'v1', lines: [{ itemId: ids.gas, quantity, rate: 520 }], clientRequestId: rid(), ...over });
  await rejects(receive(4), 409, /requested/);
  await rejects(decide(await as('store1'), db.read('hotelStockDocuments', pr.id).approvalId, true, null), 403);
  await approve('gm1', pr.id);
  await stockAction(await as('store1'), pr.id, { action: 'order', poReference: 'PO-7', clientRequestId: rid() });
  const same = { clientRequestId: rid(), invoiceNumber: 'INV1' };
  await Promise.all([receive(4, same), receive(4, same)]);
  assert.equal(balance(ids.s1, ids.gas).onHand, 4);
  assert.equal(db.read('hotelStockDocuments', pr.id).status, 'partially_received');
  await rejects(receive(7), 409, /only 6 left/);
  await receive(6);
  assert.equal(db.read('hotelStockDocuments', pr.id).status, 'completed');
  assert.deepEqual([balance(ids.s1, ids.gas).received, balance(ids.s1, ids.gas).averageCost], [10, 520]);
});

test('stock: two people issuing the last of it at once — one is refused', async () => {
  const context = [await as('store1'), await as('store1')];
  const issue = (at) => createStockDocument(at, { type: 'issue', storeId: ids.s1, locationId: ids.r101, lines: [{ itemId: ids.gas, quantity: 6 }], clientRequestId: rid() });
  const results = await Promise.allSettled(context.map(issue));
  assert.deepEqual(results.map((result) => result.status).sort(), ['fulfilled', 'rejected']);
  assert.match(results.find((result) => result.status === 'rejected').reason.message, /Not enough stock/);
  assert.ok(db.retries > 0, 'the second transaction started again on the new balance');
  assert.equal(balance(ids.s1, ids.gas).onHand, 4);
  ids.issued = results.find((result) => result.status === 'fulfilled').value.document.id;
});

test('stock: a mistake is reversed, once, and both entries stay in the ledger', async () => {
  await rejects(stockAction(await as('store1'), ids.issued, { action: 'reverse' }), 400);
  await stockAction(await as('store1'), ids.issued, { action: 'reverse', note: 'Wrong room' });
  assert.equal(balance(ids.s1, ids.gas).onHand, 10);
  assert.equal(balance(ids.s1, ids.gas).issued, 0);
  await rejects(stockAction(await as('store1'), ids.issued, { action: 'reverse', note: 'Again' }), 409);
  const rows = (await ledger(await as('store1'), new URLSearchParams({ itemId: ids.gas }))).rows;
  assert.equal(rows.length, 4);
  assert.equal(rows[0].reversalOf, `${ids.issued}_001`);
  assert.equal(rows.reduce((total, row) => total + row.quantity, 0), balance(ids.s1, ids.gas).onHand);
});

test('stock: a rejected adjustment changes nothing; an approved one does', async () => {
  const adjust = async (quantity) => (await createStockDocument(await as('store1'), { type: 'adjustment', storeId: ids.s1, reason: 'Count', lines: [{ itemId: ids.gas, quantity }], clientRequestId: rid() })).document.id;
  const refused = await adjust(-3);
  await rejects(approve('gm1', refused, false), 400, /why/);
  await approve('gm1', refused, false, 'Recount first');
  assert.equal(balance(ids.s1, ids.gas).onHand, 10);
  assert.equal(db.read('hotelStockDocuments', refused).status, 'rejected');
  await approve('gm1', await adjust(-1));
  assert.deepEqual([balance(ids.s1, ids.gas).onHand, balance(ids.s1, ids.gas).adjusted], [9, -1]);
});

test('stock between hotels: gone on dispatch, owned on receipt, in parts, the rest settled', async () => {
  const move = (await createStockDocument(await as('store2'), { type: 'stock_transfer', storeId: ids.s1, toStoreId: ids.s2, reason: 'Short there', lines: [{ itemId: ids.gas, quantity: 4 }], clientRequestId: rid() })).document;
  await rejects(stockAction(await as('store1'), move.id, { action: 'dispatch', clientRequestId: rid() }), 409);
  await approve('gm1', move.id);
  const dispatch = { action: 'dispatch', clientRequestId: rid() };
  await stockAction(await as('store1'), move.id, dispatch);
  await stockAction(await as('store1'), move.id, dispatch);
  assert.equal(balance(ids.s1, ids.gas).onHand, 5);
  assert.equal(balance(ids.s2, ids.gas), undefined);
  await rejects(stockAction(await as('store1'), move.id, { action: 'receive', clientRequestId: rid() }), 403);
  await stockAction(await as('store2'), move.id, { action: 'receive', lines: [{ itemId: ids.gas, quantity: 3 }], clientRequestId: rid() });
  assert.deepEqual([balance(ids.s2, ids.gas).transferIn, balance(ids.s2, ids.gas).averageCost], [3, 520]);
  await rejects(stockAction(await as('gm1'), move.id, { action: 'settle', clientRequestId: rid() }), 400);
  await stockAction(await as('gm1'), move.id, { action: 'settle', note: 'One bottle leaked', clientRequestId: rid() });
  assert.equal(db.read('hotelStockDocuments', move.id).lines[0].shortQuantity, 1);
});

test('stock: a reservation holds the material until it is released', async () => {
  const held = (await createStockDocument(await as('store1'), { type: 'reservation', storeId: ids.s1, reason: 'Room 102', lines: [{ itemId: ids.gas, quantity: 4 }], clientRequestId: rid() })).document.id;
  await rejects(createStockDocument(await as('store1'), { type: 'issue', storeId: ids.s1, locationId: ids.r101, lines: [{ itemId: ids.gas, quantity: 2 }], clientRequestId: rid() }), 409, /1 available/);
  await stockAction(await as('store1'), held, { action: 'release', clientRequestId: rid() });
  assert.deepEqual([balance(ids.s1, ids.gas).reserved, balance(ids.s1, ids.gas).available], [0, 5]);
});

test('asset transfer between hotels: the asset changes hands only on receipt', async () => {
  const open = async (over = {}) => (await createTransfer(await as('store1'), { lines: [{ assetId: ids.a2 }], to: { kind: 'location', locationId: ids.h2room }, reason: 'Needed there', clientRequestId: rid(), ...over })).transfer.id;
  const move = await open();
  await rejects(open(), 409, /already on an open transfer/);
  await approve('gm1', move);
  await transferAction(await as('store1'), move, { action: 'dispatch' });
  assert.deepEqual([asset(ids.a2).hotelId, asset(ids.a2).status], [ids.h1, 'in_transit']);
  await rejects(transferAction(await as('store1'), move, { action: 'receive' }), 403);
  await transferAction(await as('store2'), move, { action: 'receive' });
  assert.deepEqual([asset(ids.a2).hotelId, asset(ids.a2).locationId, asset(ids.a2).status, asset(ids.a2).activeTransferId], [ids.h2, ids.h2room, 'working', null]);
  await rejects(transferAction(await as('store2'), move, { action: 'receive' }), 409);
});

test('asset transfer: rejected, it is free again; a part-quantity arriving short is accounted for', async () => {
  const send = async () => (await createTransfer(await as('store1'), { lines: [{ assetId: ids.pillows, quantity: 5 }], to: { kind: 'location', locationId: ids.h2room }, reason: 'Pillows', clientRequestId: rid() })).transfer.id;
  const refused = await send();
  await approve('gm1', refused, false, 'Keep them');
  assert.equal(asset(ids.pillows).activeTransferId, null);
  const move = await send();
  await approve('gm1', move);
  await transferAction(await as('store1'), move, { action: 'dispatch' });
  await rejects(transferAction(await as('store2'), move, { action: 'receive', lines: [{ assetId: ids.pillows, quantity: 3 }] }), 400, /did not arrive/);
  await transferAction(await as('store2'), move, { action: 'receive', lines: [{ assetId: ids.pillows, quantity: 3 }], note: 'Two short' });
  assert.equal(db.read('hotelTransfers', move).status, 'discrepancy');
  assert.equal(asset(ids.pillows).quantity, 10);
  await transferAction(await as('gm1'), move, { action: 'resolve', note: 'Lost in transit' });
  const records = [ids.pillows, `${move}_split_0`, `${move}_lost_0`].map(asset);
  assert.deepEqual(records.map((row) => [row.quantity, row.hotelId, row.status, row.purchasePrice]), [[5, ids.h1, 'in_store', 500], [3, ids.h2, 'working', 300], [2, ids.h1, 'missing', 200]]);
});

test('repair: a complaint checks cover, warns of a duplicate, blocks the room', async () => {
  await saveContract(await as('maint1'), { hotelId: ids.h1, number: 'AMC-1', vendorId: 'v1', startDate: '2026-01-01', endDate: '2026-12-31', value: 12000, visitsPerYear: 4, categoryIds: [ids.ac], clientRequestId: rid() });
  const request = { assetId: ids.a1, problem: 'Not cooling', priority: 'High', blockRoom: true, clientRequestId: rid() };
  const { repair } = await createRepair(await as('house1'), request);
  ids.fix = repair.id;
  assert.equal((await createRepair(await as('house1'), request)).repair.number, repair.number);
  assert.deepEqual([repair.coverage.warranty.until, repair.coverage.amc.number, repair.locationId], ['2026-12-20', 'AMC-1', ids.r101]);
  assert.equal(asset(ids.a1).status, 'faulty');
  assert.equal(db.read('hotelLocations', ids.r101).blocked.repairId, repair.id);
  await rejects(createRepair(await as('house1'), { ...request, clientRequestId: rid() }), 409, /already has an open complaint/);
  await rejects(setRoomBlock(await as('gm1'), ids.r101, { block: false, reason: 'Guest waiting' }), 409, /verified/);
  await rejects(createRepair(await as('gm2'), { ...request, clientRequestId: rid() }), 403);
  assert.ok((await notices()).some((notice) => notice.title.includes(repair.number) && notice.userIds.includes('maint1')));
});

test('repair: the whole workflow, with approval, parts and verification', async () => {
  const step = async (who, action, body = {}) => (await repairAction(await as(who), ids.fix, { action, ...body })).repair;
  await rejects(step('house1', 'assign', { technicianId: 'tech1' }), 403);
  await step('maint1', 'assign', { technicianId: 'tech1' });
  await rejects(step('tech1', 'submit'), 409, /not possible/);
  wait(1);
  await step('tech1', 'inspect');
  const estimate = { findings: 'Gas leak', rootCause: 'Flare nut', estimatedCost: 9000, parts: [{ itemId: ids.gas, storeId: ids.s1, quantity: 2 }] };
  assert.equal((await step('tech1', 'estimate', estimate)).status, 'awaiting_approval');
  await approve('gm1', ids.fix, false, 'Too much');
  assert.equal(db.read('hotelRepairs', ids.fix).status, 'inspection');
  await step('tech1', 'estimate', estimate);
  await approve('gm1', ids.fix);
  assert.equal(db.read('hotelRepairs', ids.fix).status, 'awaiting_parts');
  await rejects(step('tech1', 'parts', { lines: [{ itemId: ids.gas, storeId: ids.s1, quantity: 2 }], clientRequestId: rid() }), 403);
  await rejects(step('store1', 'parts', { lines: [{ itemId: ids.gas, storeId: ids.s1, quantity: 50 }], clientRequestId: rid() }), 409, /Not enough stock/);
  const parts = { lines: [{ itemId: ids.gas, storeId: ids.s1, quantity: 2 }], clientRequestId: rid() };
  assert.equal((await step('store1', 'parts', parts)).status, 'under_repair');
  await step('store1', 'parts', parts);
  assert.equal(balance(ids.s1, ids.gas).onHand, 3);
  await step('store1', 'return_parts', { lines: [{ itemId: ids.gas, storeId: ids.s1, quantity: 1 }], clientRequestId: rid() });
  assert.deepEqual([balance(ids.s1, ids.gas).onHand, db.read('hotelRepairs', ids.fix).partsCost], [4, 520]);
  wait(2);
  await step('tech1', 'test');
  await step('tech1', 'repaired');
  await step('tech1', 'submit', { labour: 800, tax: 180, serviceTypes: ['Gas refill'], remarks: 'Holding pressure' });
  await rejects(step('tech1', 'verify'), 403);
  const closed = await step('maint1', 'verify', { serviceQuality: 4 });
  assert.equal(closed.totalCost, 1500);
  assert.ok(closed.downtimeMinutes >= 180 && closed.downtimeMinutes < 190, `${closed.downtimeMinutes}`);
  const after = asset(ids.a1);
  assert.deepEqual([after.status, after.repairCount, after.repairCost, after.openRepairIds], ['working', 1, 1500, []]);
  assert.equal(db.read('hotelLocations', ids.r101).blocked, null);
  assert.equal((await repairDetail(await as('tech1'), ids.fix)).repair.events.length, 13);
});

test('repair: reopened, it adds only what is new and counts once', async () => {
  await rejects(repairAction(await as('house1'), ids.fix, { action: 'reopen' }), 400);
  const step = async (who, action, body = {}) => (await repairAction(await as(who), ids.fix, { action, ...body })).repair;
  await step('house1', 'reopen', { note: 'Warm again' });
  assert.equal(asset(ids.a1).status, 'faulty');
  await step('tech1', 'inspect');
  assert.equal((await step('tech1', 'estimate', { findings: 'Second leak', rootCause: 'Joint', estimatedCost: 9000 })).status, 'under_repair');
  await step('tech1', 'test');
  await step('tech1', 'repaired');
  await step('tech1', 'submit', { labour: 1000, tax: 180 });
  await step('maint1', 'verify');
  assert.deepEqual([asset(ids.a1).repairCount, asset(ids.a1).repairCost, asset(ids.a1).status], [1, 1700, 'working']);
  wait(24 * 40);
  await rejects(repairAction(await as('house1'), ids.fix, { action: 'reopen', note: 'Late' }), 409, /30 days/);
});

test('maintenance: tasks appear once, need every step answered, and someone else verifies', async () => {
  const { schedule } = await saveSchedule(await as('maint1'), { hotelId: ids.h1, name: 'AC filter', assetId: ids.a1, frequency: 'Monthly', startDate: '2027-01-15', technicianId: 'tech1', checklist: ['Clean filter', 'Check gas'], clientRequestId: rid() });
  const own = async () => (await listMaintenance(await as('tech1'))).orders.filter((order) => order.scheduleId === schedule.id);
  assert.equal((await own()).length, 1);
  await generateTasks(await systemContext('org', new Date(clock).toISOString()));
  await generateTasks(await systemContext('org', new Date(clock).toISOString()));
  const [task] = await own();
  assert.equal((await own()).length, 1);
  await rejects(workOrderAction(await as('tech1'), task.id, { action: 'complete', note: 'Done', checklist: [{ index: 0, done: true }] }), 400, /Check gas/);
  await workOrderAction(await as('tech1'), task.id, { action: 'complete', note: 'Done', cost: 300, checklist: [{ index: 0, done: true }, { index: 1, note: 'No gauge' }] });
  await rejects(workOrderAction(await as('tech1'), task.id, { action: 'verify' }), 403);
  await workOrderAction(await as('maint1'), task.id, { action: 'verify' });
  assert.deepEqual([asset(ids.a1).lastServiceDate, asset(ids.a1).nextServiceDate], [dateKey(new Date(clock).toISOString()), '2027-02-15']);
  await rejects(saveSchedule(await as('maint1'), { hotelId: ids.h1, name: 'x', frequency: 'Daily', startDate: '2027-01-15', clientRequestId: rid() }), 400, /one asset, or one category/);
});

test('maintenance by operating hours follows the meter', async () => {
  await saveSchedule(await as('maint1'), { hotelId: ids.h1, name: 'By hours', assetId: ids.a1, frequency: 'Operating hours', intervalHours: 100, startDate: '2027-01-01', clientRequestId: rid() });
  const count = async () => (await listMaintenance(await as('maint1'))).orders.filter((order) => order.scheduleName === 'By hours').length;
  const run = async () => { store.forgetEverything(); await generateTasks(await systemContext('org', new Date(clock).toISOString())); };
  assert.equal(await count(), 0);
  await assetAction(await as('maint1'), ids.a1, { action: 'meter', hours: 120 });
  await run(); await run();
  assert.equal(await count(), 1);
  await assetAction(await as('maint1'), ids.a1, { action: 'meter', hours: 230 });
  await run();
  assert.equal(await count(), 2);
  await rejects(assetAction(await as('maint1'), ids.a1, { action: 'meter', hours: 10 }), 400, /lower/);
});

test('warranty claims and AMC visits and renewal', async () => {
  await rejects(saveClaim(await as('maint1'), { assetId: ids.a1, claimDate: '2026-12-25', status: 'Raised', description: 'Compressor', clientRequestId: rid() }), 409, /did not cover/);
  const { claim } = await saveClaim(await as('maint1'), { assetId: ids.a1, claimDate: '2026-12-15', status: 'Raised', description: 'Compressor', clientRequestId: rid() });
  await saveClaim(await as('maint1'), { assetId: ids.a1, claimDate: '2026-12-15', status: 'Settled', description: 'Compressor', outcome: 'Replaced' }, claim.id);
  const contract = (await store.contracts('org'))[0];
  assert.equal(contract.visits.length, 4);
  await contractAction(await as('maint1'), contract.id, { action: 'visit', index: 0, status: 'completed', doneOn: '2026-04-02' });
  await contractAction(await as('maint1'), contract.id, { action: 'renew', startDate: '2027-01-01', endDate: '2027-12-31', value: 13000 });
  const renewed = db.read('hotelContracts', contract.id);
  assert.deepEqual([renewed.renewals.length, renewed.renewals[0].value, renewed.visits.length], [1, 12000, 4]);
});

test('verification: every line answered, corrections only after approval', async () => {
  const { session } = await startVerification(await as('store1'), { hotelId: ids.h1, kind: 'asset', locationId: ids.r101, clientRequestId: rid() });
  await rejects(startVerification(await as('store1'), { hotelId: ids.h1, kind: 'asset', locationId: ids.r101, clientRequestId: rid() }), 409, /already open/);
  await rejects(verificationAction(await as('store1'), session.id, { action: 'submit' }), 400, /not checked/);
  const chairs = session.lines.filter((line) => line.name === 'Chair');
  const others = session.lines.filter((line) => line.name !== 'Chair');
  await verificationAction(await as('store1'), session.id, { action: 'mark', lines: [...others.map((line) => ({ id: line.id, result: 'found' })), { id: chairs[0].id, result: 'missing' }, { id: chairs[1].id, result: 'wrong_location', foundLocationId: ids.r102 }, { id: chairs[2].id, result: 'damaged' }] });
  await verificationAction(await as('store1'), session.id, { action: 'unregistered', description: 'Spare heater' });
  await verificationAction(await as('store1'), session.id, { action: 'submit' });
  assert.equal(asset(chairs[0].id).status, 'working');
  await rejects(decide(await as('store1'), db.read('hotelVerifications', session.id).approvalId, true, null), 403);
  await approve('gm1', session.id);
  await verificationAction(await as('gm1'), session.id, { action: 'apply' });
  assert.deepEqual(chairs.map((line) => [asset(line.id).status, asset(line.id).locationId]), [['missing', ids.r101], ['working', ids.r102], ['faulty', ids.r101]]);
  ids.chair = chairs[2].id;
  const count = (await startVerification(await as('store1'), { hotelId: ids.h1, kind: 'stock', locationId: ids.s1, clientRequestId: rid() })).session;
  await verificationAction(await as('store1'), count.id, { action: 'mark', lines: count.lines.map((line) => ({ id: line.id, found: line.expected - 1 })) });
  await verificationAction(await as('store1'), count.id, { action: 'submit' });
  await approve('gm1', count.id);
  const before = balance(ids.s1, ids.gas).onHand;
  await Promise.all([verificationAction(await as('gm1'), count.id, { action: 'apply' }), verificationAction(await as('gm1'), count.id, { action: 'apply' })]);
  assert.equal(balance(ids.s1, ids.gas).onHand, before - 1);
});

test('disposal: authorised by someone else, carried out, and the record stays', async () => {
  const request = async () => (await createDisposal(await as('maint1'), { assetId: ids.chair, kind: 'Disposal', method: 'Sale', reason: 'Broken', clientRequestId: rid() })).disposal.id;
  const refused = await request();
  await rejects(createTransfer(await as('store1'), { lines: [{ assetId: ids.chair }], to: { kind: 'location', locationId: ids.s1 }, reason: 'x', clientRequestId: rid() }), 409, /disposal/);
  await approve('gm1', refused, false, 'Repair it');
  assert.equal(asset(ids.chair).activeDisposalId, null);
  const sale = await request();
  await rejects(disposalAction(await as('gm1'), sale, { action: 'complete' }), 409);
  await approve('gm1', sale);
  await rejects(disposalAction(await as('gm1'), sale, { action: 'complete' }), 400, /who bought/);
  await disposalAction(await as('gm1'), sale, { action: 'complete', buyer: 'Scrap Co', proceeds: 100 });
  assert.equal(asset(ids.chair).status, 'disposed');
  await rejects(editAsset(await as('admin'), ids.chair, { name: 'Chair', categoryId: 'org_seed-fur', condition: 'New' }), 409);
  await rejects(createRepair(await as('house1'), { assetId: ids.chair, problem: 'x', clientRequestId: rid() }), 409);
});

test('jobs: overdue repairs climb one level at a time; nothing is sent twice', async () => {
  const { repair } = await createRepair(await as('house1'), { assetId: ids.a1, problem: 'Dead', priority: 'Critical', clientRequestId: rid() });
  await repairAction(await as('maint1'), repair.id, { action: 'assign', technicianId: 'tech1' });
  await notices();
  const run = async (job) => { store.forgetEverything(); clock += 1000; const result = await runHotelJob(job, new Date(clock).toISOString()); assert.equal(result.failed, 0, job); return { ...result.totals, notices: await notices() }; };
  wait(5);
  const first = await run('escalate');
  assert.equal(first.escalated, 1);
  assert.equal((await run('escalate')).notices.length, 0);
  wait(24);
  assert.ok((await run('escalate')).notices.some((notice) => notice.userIds.includes('gm1') && notice.severity === 'CRITICAL'));
  assert.equal(db.read('hotelRepairs', repair.id).escalationLevel, 2);
  const alerts = await run('alerts');
  assert.equal(alerts.requisitions, 2, 'both hotels are at their reorder level');
  const draft = [...db._store].find(([path, row]) => path.startsWith('hotelStockDocuments/auto_') && row.hotelId === ids.h1)[1];
  assert.deepEqual([draft.status, draft.automatic, draft.lines[0].itemId], ['draft', true, ids.gas]);
  assert.deepEqual([(await run('alerts')).requisitions, (await run('alerts')).notices.length], [0, 0]);
  assert.ok((await run('reminders')).notices.some((notice) => notice.title === 'Your overdue repairs' && notice.userIds.includes('tech1')));
  assert.equal((await run('reminders')).notices.length, 0);
  assert.ok((await run('daily-summary')).summaries >= 2);
  assert.equal((await run('daily-summary')).notices.length, 0);
  for (const job of ['maintenance', 'weekly-report', 'monthly-report']) await run(job);
  assert.equal(Object.keys(HOTEL_JOBS).length, 7);
  assert.ok([...db._store.keys()].some((path) => path.startsWith('hotelNotificationLog/')));
});

test('automatic assignment and settings, each part saved on its own', async () => {
  await rejects(saveSettings(await as('gm1'), { settings: { reopenDays: 5 } }), 403);
  await saveSettings(await as('admin'), { settings: { assignmentRules: [{ hotelIds: [ids.h1], technicianId: 'tech1' }] } });
  await saveSettings(await as('admin'), { settings: { reopenDays: 5 } });
  const { settings } = await as('admin');
  assert.deepEqual([settings.reopenDays, settings.assignmentRules.length], [5, 1]);
  const { repair } = await createRepair(await as('house1'), { hotelId: ids.h1, equipmentName: 'Lobby door', problem: 'Stuck', clientRequestId: rid() });
  assert.deepEqual([repair.status, repair.assignedToId], ['assigned', 'tech1']);
  assert.equal((await listRepairs(await as('gm2'))).rows.length, 0);
  await rejects(repairDetail(await as('gm2'), repair.id), 404);
  await saveCategory(await as('admin'), { name: 'AC and HVAC', code: 'AC', tracking: 'serialized', customFields: [{ label: 'Tonnage', type: 'number' }] }, ids.ac);
  assert.equal((await store.categories('org')).filter((row) => row.code === 'AC').length, 1);
});

test('dashboard, all reports, search and saved filters stay inside the hotels allowed', async () => {
  await saveBudget(await as('gm1'), ids.h1, { monthlyBudget: 20000 });
  await assetAction(await as('maint1'), ids.a1, { action: 'flag', note: 'Keeps failing' });
  const all = await dashboard(await as('admin'));
  const two = await dashboard(await as('gm2'));
  assert.deepEqual([all.cards.hotels, two.cards.hotels], [2, 1]);
  assert.ok(all.cards.assets > two.cards.assets);
  assert.equal(two.charts.mostRepaired.length, 0);
  assert.equal(all.charts.expenditure.length, 12);
  await rejects(dashboard(await as('gm2'), ids.h1), 403);
  assert.equal((await dashboard(await as('house1'))).cards.hotels, 0);
  const context = await as('gm2');
  for (const report of REPORTS) {
    const mine = await runReport(context, report.id, new URLSearchParams({ from: '2026-01-01', to: '2027-12-31' }));
    assert.ok(!JSON.stringify(mine.rows).includes('Hotel One') || report.id === 'transfers', report.id);
    const full = await runReport(await as('admin'), report.id, new URLSearchParams({ from: '2026-01-01', to: '2027-12-31' }));
    for (const row of full.rows) for (const column of full.columns) assert.ok(row[column.key] === null || ['string', 'number'].includes(typeof row[column.key]), `${report.id}.${column.key}`);
    if (!['dead-stock', 'furniture', 'vendors'].includes(report.id)) assert.ok(full.rows.length, `${report.id} has rows`);
  }
  assert.equal((await search(await as('gm2'), 'HTL01-AC-00001')).assets.length, 0);
  assert.equal((await search(await as('gm1'), 'sn-1')).assets[0].id, ids.a1);
  const { id } = await saveView(await as('gm1'), { page: 'assets', name: 'Faulty', query: 'status=faulty' });
  await rejects(removeView(await as('gm2'), id), 404);
  assert.equal((await savedViews(await as('gm1'))).rows.length, 1);
  assert.ok((await listApprovals(await as('gm2'), 'all')).rows.every((row) => row.hotelId === ids.h2));
  assert.ok((await stockSummary(await as('gm2'))).rows.every((row) => row.hotelId === ids.h2));
});

test('routes: exact paths win, unknown ones are not found', () => {
  assert.equal(findRoute('POST', ['assets', 'import']).handler, HOTEL_ROUTES['POST assets/import']);
  assert.equal(findRoute('GET', ['assets', 'x']).id, 'x');
  assert.equal(findRoute('POST', ['stock', 'documents', 'd1']).id, 'd1');
  assert.equal(findRoute('GET', ['items', 'i1', 'ledger']).id, 'i1');
  assert.equal(findRoute('DELETE', ['assets', 'x']), null);
  assert.equal(findRoute('GET', ['constructor']), null);
});
