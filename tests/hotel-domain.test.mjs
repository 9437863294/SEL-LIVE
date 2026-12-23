/** Hotel Management — the pure rules and the 26 reports. Run: npm run test:hotel */

import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

import { approvalLevels, applyMovement, bookValue, compareRoom, coverageOf, EMPTY_BALANCE, expiryMilestone, lowStock, nextOccurrence, occurrence, replacementReasons, visitDates } from '../src/lib/hotel/domain.ts';
import { codeFormatError, DEFAULT_HOTEL_SETTINGS, formatCode, normaliseSettings, SEED_CATEGORIES } from '../src/lib/hotel/settings.ts';
import { validateForm } from '../src/lib/hotel/forms.ts';
import { buildReport, maintenanceSpend, monthsBetween, REPORTS, stockPeriod } from '../src/lib/hotel/reports.ts';

const refuses = (fn, pattern) => assert.throws(fn, (error) => { assert.equal(error.name, 'HotelRuleError'); assert.match(error.message, pattern); return true; });

test('stock: in, out, reserve and a moving average; never below zero', () => {
  let balance = applyMovement(EMPTY_BALANCE, { type: 'receipt', quantity: 10, rate: 100 }).next;
  balance = applyMovement(balance, { type: 'receipt', quantity: 10, rate: 200 }).next;
  assert.deepEqual([balance.onHand, balance.averageCost, balance.value], [20, 150, 3000]);
  balance = applyMovement(balance, { type: 'reserve', quantity: 15 }).next;
  assert.deepEqual([balance.onHand, balance.reserved, balance.available], [20, 15, 5]);
  refuses(() => applyMovement(balance, { type: 'issue', quantity: 6 }), /Not enough stock/);
  balance = applyMovement(balance, { type: 'issue', quantity: 6, fromReserved: 6 }).next;
  assert.deepEqual([balance.onHand, balance.reserved, balance.available, balance.issued], [14, 9, 5, 6]);
  refuses(() => applyMovement(balance, { type: 'issue', quantity: 0 }), /above zero/);
  refuses(() => applyMovement(balance, { type: 'issue', quantity: Number.NaN }), /above zero/);
});

test('stock: reversing a receipt takes it back out, and is refused once it is used', () => {
  const received = applyMovement(EMPTY_BALANCE, { type: 'receipt', quantity: 5, rate: 10 }).next;
  const undone = applyMovement(received, { type: 'receipt', quantity: 5, rate: 10, reverse: true }).next;
  assert.deepEqual([undone.onHand, undone.received, undone.value], [0, 0, 0]);
  const used = applyMovement(received, { type: 'issue', quantity: 3 }).next;
  refuses(() => applyMovement(used, { type: 'receipt', quantity: 5, reverse: true }), /Not enough stock/);
});

test('low stock counts all stores of a hotel together', () => {
  const items = [{ id: 'a', reorderLevel: 10, minimumLevel: 5, active: true }, { id: 'b', reorderLevel: 0, minimumLevel: 0, active: true }];
  const balance = (hotelId, itemId, available) => ({ hotelId, itemId, available });
  assert.deepEqual(lowStock(items, [balance('h', 'a', 6), balance('h', 'a', 6)]), []);
  assert.equal(lowStock(items, [balance('h', 'a', 4), balance('h', 'a', 4)])[0].level, 'reorder');
  assert.equal(lowStock(items, [balance('h', 'a', 5)])[0].level, 'minimum');
  assert.equal(lowStock(items, [balance('h', 'a', 0), balance('h', 'b', 0)])[0].level, 'out');
});

test('due dates: month ends come back after a short month; none is skipped', () => {
  assert.deepEqual([0, 1, 2].map((n) => occurrence('2026-01-31', 'Monthly', null, n)), ['2026-01-31', '2026-02-28', '2026-03-31']);
  assert.equal(nextOccurrence('2026-01-31', 'Monthly', null, '2026-02-28'), '2026-03-31');
  assert.equal(nextOccurrence('2026-01-31', 'Monthly', null, '2026-02-27'), '2026-02-28');
  assert.equal(nextOccurrence('2026-01-01', 'Custom interval', 45, '2026-01-01'), '2026-02-15');
  for (const [frequency, interval] of [['Daily', null], ['Weekly', null], ['Quarterly', null], ['Half-yearly', null], ['Annually', null], ['Custom interval', 10]]) {
    let at = '2024-01-31';
    for (let n = 1; n < 30; n += 1) { at = nextOccurrence('2024-01-31', frequency, interval, at); assert.equal(at, occurrence('2024-01-31', frequency, interval, n), `${frequency} ${n}`); }
  }
  const visits = visitDates('2026-04-01', '2027-03-31', 4);
  assert.equal(visits.length, 4);
  assert.equal(visits[3], '2027-03-31');
});

test('expiry milestones: the nearest reached one', () => {
  const days = [90, 60, 30, 15, 7];
  assert.deepEqual(['2027-04-30', '2027-03-20', '2027-01-20', '2026-12-28', '2026-12-22'].map((expiry) => expiryMilestone(expiry, '2026-12-23', days)), [null, 90, 30, 7, null]);
});

test('approval: the most specific rule wins', () => {
  const level = (name) => [{ name, userIds: ['x'], roles: [] }];
  const rule = (over) => ({ id: over.levels[0].name, kind: 'repair', minAmount: 0, hotelIds: [], categoryIds: [], ...over });
  const settings = { approvals: { ...DEFAULT_HOTEL_SETTINGS.approvals, repair: 'rules' }, approvalRules: [rule({ minAmount: 5000, levels: level('5k') }), rule({ minAmount: 50000, levels: level('50k') }), rule({ minAmount: 1000, categoryIds: ['ac'], levels: level('ac') }), rule({ hotelIds: ['h2'], levels: level('h2') })] };
  const at = (request) => approvalLevels(settings, { kind: 'repair', hotelId: 'h1', amount: 0, ...request })?.[0].name ?? null;
  assert.deepEqual([at({ amount: 4999 }), at({ amount: 5000 }), at({ amount: 60000 }), at({ amount: 1500, categoryId: 'ac' }), at({ hotelId: 'h2', amount: 1 })], [null, '5k', '50k', 'ac', 'h2']);
  assert.equal(approvalLevels({ ...settings, approvals: { ...settings.approvals, repair: 'off' } }, { kind: 'repair', hotelId: 'h1', amount: 1e6 }), null);
  assert.equal(approvalLevels({ ...settings, approvals: { ...settings.approvals, disposal: 'always' } }, { kind: 'disposal', hotelId: 'h1', amount: 0 }).length, 1);
});

const asset = (over) => ({ id: 'a', code: 'H-AC-1', name: 'AC', hotelId: 'h', categoryId: 'ac', subcategory: null, quantity: 1, status: 'working', condition: 'Good', locationId: null, purchasePrice: 1000, repairCost: 0, repairCount: 0, downtimeMinutes: 0, openRepairIds: [], custom: {}, warrantyStart: null, warrantyExpiry: null, warrantyProvider: null, purchaseDate: null, installationDate: null, usefulLifeYears: null, replacementFlag: null, ...over });

test('room against its standard: missing, faulty, excess and extra', () => {
  const template = [{ categoryId: 'fur', subcategory: null, label: 'Any furniture', quantity: 1 }, { categoryId: 'fur', subcategory: 'Chair', label: 'Chair', quantity: 2 }, { categoryId: 'ac', subcategory: null, label: 'AC', quantity: 1 }, { categoryId: 'tv', subcategory: null, label: 'TV', quantity: 1 }];
  const rows = compareRoom(template, [asset({ id: '1', categoryId: 'fur', subcategory: 'Chair' }), asset({ id: '2', categoryId: 'fur', subcategory: 'chair' }), asset({ id: '3', categoryId: 'fur', subcategory: 'Bed' }), asset({ id: '4', status: 'faulty' }), asset({ id: '5', categoryId: 'tv', status: 'missing' }), asset({ id: '6', categoryId: 'safe', name: 'Safe' })]);
  assert.deepEqual(rows.map((row) => [row.label, row.present, row.state]), [['Any furniture', 1, 'ok'], ['Chair', 2, 'ok'], ['AC', 1, 'faulty'], ['TV', 0, 'missing'], ['Safe', 1, 'extra']]);
});

test('coverage: warranty and a category AMC, each only inside its dates and hotel', () => {
  const contract = { id: 'c', number: 'AMC1', active: true, hotelId: 'h', startDate: '2026-01-01', endDate: '2026-12-31', assetIds: [], categoryIds: ['ac'], vendorId: 'v' };
  const cover = coverageOf(asset({ warrantyExpiry: '2026-12-23' }), [contract], '2026-12-23');
  assert.equal(cover.warranty.until, '2026-12-23');
  assert.equal(cover.amc.number, 'AMC1');
  assert.deepEqual(coverageOf(asset({ warrantyExpiry: '2026-12-22', hotelId: 'other' }), [contract], '2026-12-23'), { warranty: null, amc: null });
});

test('replacement thresholds and depreciation', () => {
  const limits = DEFAULT_HOTEL_SETTINGS.replacement;
  assert.deepEqual(replacementReasons(asset({ repairCount: 1, repairCost: 499 }), limits), []);
  assert.equal(replacementReasons(asset({ repairCount: 4, repairCost: 500, downtimeMinutes: 240 * 60 }), limits).length, 3);
  const policy = { enabled: true, method: 'straight_line', defaultLifeYears: 10, defaultSalvagePercent: 10 };
  assert.equal(bookValue(asset({ purchaseDate: '2016-01-01' }), undefined, policy, '2026-12-23'), 100);
  assert.equal(bookValue(asset({ purchaseDate: '2026-12-23' }), undefined, policy, '2026-12-23'), 1000);
  assert.equal(bookValue(asset({ purchaseDate: '2026-01-01' }), undefined, { ...policy, enabled: false }, '2026-12-23'), null);
});

test('asset codes and settings', () => {
  assert.equal(formatCode('{HOTEL}-{CAT}-{SEQ:5}', { hotel: 'HTL01', category: 'AC', date: '2026-12-23', sequence: 1 }), 'HTL01-AC-00001');
  assert.match(codeFormatError('{CAT}-{SEQ:5}'), /HOTEL/);
  assert.match(codeFormatError('{HOTEL}'), /SEQ/);
  assert.equal(codeFormatError(DEFAULT_HOTEL_SETTINGS.assetCodeFormat), null);
  assert.deepEqual(normaliseSettings(null), normaliseSettings(DEFAULT_HOTEL_SETTINGS));
  const odd = normaliseSettings({ sla: { Low: { resolutionHours: 'x' } }, roleActions: { Technician: ['nonsense', 'assets.view'] }, assetCodeFormat: 'bad' });
  assert.equal(odd.sla.Low.resolutionHours, 168);
  assert.deepEqual(odd.roleActions.Technician, ['assets.view']);
  assert.equal(new Set(SEED_CATEGORIES.map((category) => category.code)).size, 16);
});

test('forms: locked fields stay required whatever the settings say; hidden ones are left out', () => {
  const control = { repair: { problem: { show: false, required: false }, photos: { show: false }, complaintCategory: { required: true } } };
  const { values, errors } = validateForm('repair', { equipmentName: 'AC', priority: 'High', breakdownAt: 'rubbish', estimatedCost: '-1' }, control);
  assert.deepEqual(Object.keys(errors).sort(), ['breakdownAt', 'complaintCategory', 'estimatedCost', 'problem']);
  assert.ok(!('photos' in values));
});

/* ── reports ── */

const empty = { hotels: [], places: [], categories: [], assets: [], items: [], balances: [], documents: [], ledger: [], transfers: [], repairs: [], schedules: [], orders: [], contracts: [], claims: [], vendors: [], verifications: [], disposals: [], roomBlocks: [], users: new Map(), settings: DEFAULT_HOTEL_SETTINGS, now: '2026-12-23T06:00:00.000Z', today: '2026-12-23' };

test('all 26 reports exist and answer with nothing to report', () => {
  assert.equal(REPORTS.length, 26);
  assert.equal(new Set(REPORTS.map((report) => report.id)).size, 26);
  for (const report of REPORTS) {
    const result = buildReport(report.id, empty, { from: '2026-01-01', to: '2026-12-23' });
    assert.ok(result.columns.length > 3, report.id);
    assert.ok(Array.isArray(result.rows), report.id);
  }
});

test('expenditure: repairs when closed, tasks when done, an AMC spread over its days', () => {
  const data = { repairs: [{ hotelId: 'h', status: 'closed', closedAt: '2026-11-30T20:00:00.000Z', totalCost: 500 }, { hotelId: 'h', status: 'under_repair', closedAt: null, totalCost: 900 }], orders: [{ hotelId: 'h', status: 'verified', completedAt: '2026-12-02T06:00:00.000Z', cost: 200 }, { hotelId: 'h', status: 'in_progress', completedAt: null, cost: 0 }], contracts: [{ hotelId: 'h', startDate: '2026-12-01', endDate: '2027-11-30', value: 36500, renewals: [] }] };
  const spend = maintenanceSpend(data, '2026-12-01', '2026-12-31');
  // 30 Nov 20:00 UTC is already 1 December in India.
  assert.deepEqual(spend.map((row) => [row.kind, row.amount]), [['repair', 500], ['maintenance', 200], ['amc', 3100]]);
  const year = maintenanceSpend({ repairs: [], orders: [], contracts: data.contracts }, '2026-01-01', '2027-12-31');
  assert.equal(Math.round(year.reduce((total, row) => total + row.amount, 0)), 36500);
  assert.deepEqual(monthsBetween('2026-11-15', '2027-02-01'), ['2026-11', '2026-12', '2027-01', '2027-02']);
});

test('stock for a period is worked back from today', () => {
  const balance = { storeId: 's', itemId: 'i', onHand: 7 };
  const entry = (at, type, quantity) => ({ storeId: 's', itemId: 'i', at: `${at}T06:00:00.000Z`, type, quantity });
  const [line] = stockPeriod([balance], [entry('2026-11-05', 'receipt', 10), entry('2026-11-10', 'issue', -4), entry('2026-12-05', 'issue', -2)], '2026-11-01', '2026-11-30');
  assert.deepEqual([line.opening, line.received, line.issued, line.closing], [3, 10, 4, 9]);
});

test('budget against actual, and the replacement list', () => {
  const hotels = [{ id: 'h', name: 'Hotel One', costCenter: 'CC1', monthlyBudget: 1000, budgets: { '2026-12': 400 } }];
  const repairs = [{ hotelId: 'h', status: 'closed', closedAt: '2026-12-10T06:00:00.000Z', totalCost: 500 }];
  const report = buildReport('budget', { ...empty, hotels, repairs }, { from: '2026-11-01', to: '2026-12-23' });
  assert.deepEqual(report.rows.map((row) => [row.budget, row.total, row.variance]), [[1000, 0, 1000], [400, 500, -100]]);
  assert.equal(report.totals.variance, 900);
  const list = buildReport('replacement', { ...empty, hotels, assets: [asset({ repairCount: 5, repairCost: 700 }), asset({ id: 'b' }), asset({ id: 'c', status: 'disposed', repairCount: 9 })] }, { from: '2026-01-01', to: '2026-12-23' });
  assert.equal(list.rows.length, 1);
  assert.equal(list.rows[0].ratio, 70);
});

test('the permission registry matches the module', async () => {
  const { hotelPermissionTree } = await import('../src/lib/hotel/access.ts');
  const { permissionModules } = await import('../src/lib/permissions.ts');
  assert.deepEqual(permissionModules['Hotel Management'], hotelPermissionTree());
});

test('server-only collections are closed in the rules, and files too', async () => {
  const { HOTEL_COLLECTIONS } = await import('../src/lib/hotel/types.ts');
  const rules = readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8');
  for (const name of Object.values(HOTEL_COLLECTIONS)) assert.ok(rules.includes(`'${name}'`), `${name} is not in firestore.rules`);
  assert.match(readFileSync(new URL('../storage.rules', import.meta.url), 'utf8'), /match \/hotel\/\{/);
  assert.ok(existsSync(new URL('../docs/hotel-management.md', import.meta.url)));
});
