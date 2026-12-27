/**
 * The workbook import on the server, end to end on an in-memory Firestore: updating existing bills,
 * resuming, abandoning, retrying, linking notes and rolling back.
 *
 * Run: node --experimental-strip-types --import ./tests/helpers/server-module-hooks.mjs --test tests/bill-tracking-import-service.test.mjs
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks, stripTypeScriptTypes } from 'node:module';
import { fileURLToPath } from 'node:url';

import { FakeFirestore, FieldValue } from './helpers/fake-firestore.mjs';
import { LEGACY_EXPORT_HEADERS, legacyExportRows } from '../src/lib/bill-tracking/legacy-export.ts';
import { DEFAULT_CONFIG } from '../src/lib/bill-tracking/defaults.ts';
import { deriveBillTotals } from '../src/lib/bill-tracking/calculations.ts';
import { valueFigures } from '../src/lib/bill-tracking/value-basis.ts';

registerHooks({
  load: (url, context, nextLoad) => {
    // `BtError` declares its fields in its constructor's parameters, which type stripping alone cannot run.
    if (url.endsWith('/bill-tracking/server/context.ts')) return { format: 'module', source: stripTypeScriptTypes(readFileSync(fileURLToPath(url), 'utf8'), { mode: 'transform' }), shortCircuit: true };
    const loaded = nextLoad(url, context);
    // `bills.ts` also asks who holds a role, which the shared stub does not answer.
    if (url === 'stub:@/lib/notifications-server' && !String(loaded.source).includes('resolveRoleRecipientsServer')) return { ...loaded, source: `${loaded.source}\nexport async function resolveRoleRecipientsServer() { return []; }` };
    return loaded;
  },
});

// `clean` asks `value instanceof FieldValue`; the fake's sentinels are plain objects.
Object.defineProperty(FieldValue, Symbol.hasInstance, { value: (value) => Boolean(value?.__op) });

const { abandonImport, processImport, reconcileImport, rollbackImport, startImport } = await import('../src/lib/bill-tracking/server/import-service.ts');

const BILLS = 'billTrackingBills';
const TYPES = DEFAULT_CONFIG.deductionTypes;
const head = (code) => TYPES.find((type) => type.code === code);
const line = (code, amount, extra = {}) => ({ id: `line-${code}`, deductionTypeId: head(code).id, deductionTypeName: head(code).name, kind: head(code).kind, amount, ...extra });

let organisation = 0;
/** A fresh database and organisation (settings are cached per organisation), with everything allowed unless `denied`. */
function setUp({ denied = [] } = {}) {
  const db = new FakeFirestore({ serialTransactions: true });
  globalThis.__db = db;
  const organizationId = `org-${++organisation}`;
  db.seed('projects', 'p1', { projectName: 'Project One' });
  const refused = new Set(denied);
  const can = (resource, action) => !refused.has(`${resource}.${action}`);
  const context = {
    organizationId, userId: 'u1', userName: 'Asha', userEmail: 'asha@example.com', scope: null, today: '2026-12-27', workflowOnly: false,
    can, inScope: () => true, requireProject: () => {},
    require: (resource, action) => { if (!can(resource, action)) throw new Error(`${resource} · ${action} is required.`); },
  };
  return { db, context, organizationId };
}

/** A bill as the server stores it. */
function seedBill({ db, organizationId }, id, values = {}) {
  const source = { taxableAmount: 100000, gstAmount: 18000, deductions: [], collections: [], ...values };
  const { computedPaymentStatus: _computed, lastReceiptDate: _last, ...totals } = deriveBillTotals(source, { tolerance: 1, roundNetToRupee: true });
  const bill = {
    organizationId, financialYear: '2026-27', transactionType: 'invoice', billDate: '2026-05-10', projectId: 'p1', projectNameSnapshot: 'Project One',
    billSerialNumber: id.toUpperCase(), gstInvoiceNumber: `INV/${id.toUpperCase()}`, billTypeId: 'bt-supply', billTypeName: 'SUPPLY', billCategory: 'supply', billCategoryName: 'Supply', isRetentionBill: false,
    workflowStatus: 'payment_followup', source: 'manual', searchTokens: ['as stored'], version: 3, createdAt: '2026-05-10T05:00:00.000Z', createdBy: 'u0', updatedAt: '2026-05-10T05:00:00.000Z', updatedBy: 'u0', isDeleted: false,
    ...source, ...totals,
  };
  db.seed(BILLS, id, bill);
  return { id, ...bill };
}
const bills = (db) => [...db._store.entries()].filter(([path]) => path.startsWith(`${BILLS}/`)).map(([path, data]) => ({ id: path.split('/')[1], ...data }));

const row = (values) => {
  const cells = Array(LEGACY_EXPORT_HEADERS.length).fill(null);
  for (const [heading, value] of Object.entries(values)) {
    assert.ok(LEGACY_EXPORT_HEADERS.includes(heading), heading);
    cells[LEGACY_EXPORT_HEADERS.indexOf(heading)] = value;
  }
  return cells;
};
const invoiceRow = (number, extra = {}) => row({ 'Bill Sl No.': number, 'GST INVOICE No.': `INV/${number}`, Date: '2026-05-10', 'Project Name': 'Project One', 'Type of Bill Status': 'SUPPLY', 'Taxable Amount': 100000, 'GST Amount': 18000, ...extra });
const noteRow = (number, against) => row({ 'Bill Sl No.': number, 'GST INVOICE No.': `CRN/${number}`, Date: '2026-05-20', 'Project Name': 'Project One', Description: `Against Inv No -${against}`, 'Type of Bill Status': 'SUPPLY', 'Taxable Amount': -10000, 'GST Amount': -1800 });

/** The rows below a heading row; sheet row 2 is the first. */
const start = async (context, rows, { headers = LEGACY_EXPORT_HEADERS, rowActions = {} } = {}) => {
  const input = { fileName: 'book.xlsx', checksum: 'a'.repeat(64), sheetName: 'Bill Tracking', headerRow: 1, columnOverrides: {}, grid: [headers, ...rows], projectOverrides: {}, confirmedFuzzy: [], rowActions };
  return (await startImport(context, input, { rememberMappings: false, addUnknownBillTypes: true })).jobId;
};
const update = async (context, rows, options = {}) => {
  const jobId = await start(context, rows, { ...options, rowActions: Object.fromEntries(rows.map((_, index) => [String(index + 2), 'update'])) });
  const result = await processImport(context, jobId, 40);
  assert.equal(result.outcome.updated, rows.length, JSON.stringify(rowOf(jobId, 2)));
  return jobId;
};
const rowOf = (jobId, number) => globalThis.__db.read(`billTrackingImportJobs/${jobId}/rows`, String(number).padStart(5, '0'));

/** What a bill is, without the import trail and the bookkeeping an update always writes. */
const TRAIL = ['version', 'updatedAt', 'updatedBy', 'updatedByName', 'searchTokens', 'importJobId', 'importRowNumber', 'importFingerprint', 'legacyTimestamp', 'legacyStatus', 'importedNetAmount', 'importedTotalDeduction', 'importedReceived', 'typeV2', 'taxableOrAdvance'];
const substance = (bill) => Object.fromEntries(Object.entries(bill).filter(([key]) => !TRAIL.includes(key)).sort(([a], [b]) => a.localeCompare(b)));

/* ── export → update existing ────────────────────────────────────────────── */

const RETENTION_TYPE = DEFAULT_CONFIG.billTypes.find((type) => type.isRetentionBill);
const retentionBill = { taxableAmount: 0, gstAmount: 0, transactionType: 'retention_bill', isRetentionBill: true, billTypeId: RETENTION_TYPE.id, billTypeName: RETENTION_TYPE.name, billCategory: RETENTION_TYPE.categoryId, billCategoryName: undefined };
const withoutUndefined = (value) => JSON.parse(JSON.stringify(value));

test('a bill exported in the legacy format and brought back with "Update existing" is the same bill', async () => {
  const setup = setUp();
  const invoiceLines = [line('ITDS', 2000, { percentage: 2, calculationBase: 100000 }), line('OTHER', 590, { baseAmount: 500, gstRate: 18, gstAmount: 90, cgstAmount: 45, sgstAmount: 45 }), line('RET_INV', 10000, { percentage: 10, invoiceBase: 100000 })];
  const basis = { executedValue: 111111.11, discountPercent: 0, taxableShare: 90, valueShare: 100 };
  const stored = [
    seedBill(setup, 'split', { gstType: 'cgst-sgst', gstPercent: 18, cgstAmount: 9000, sgstAmount: 9000, igstAmount: 0, deductions: invoiceLines, valueBasis: basis, valueBase: valueFigures(basis).valueBase }),
    seedBill(setup, 'claim', withoutUndefined({ ...retentionBill, retentionClaimed: 50000, releasesRetention: { deductionTypeId: head('RET_CPBG').id, rate: 10 }, deductions: [line('ITDS', 1000, { percentage: 2 })] })),
    // Certified for less, with another deduction: the export carries the certified figures, the bill keeps those raised.
    seedBill(setup, 'certified', withoutUndefined({ ...retentionBill, retentionClaimed: 40000, deductions: [line('ITDS', 800)], certification: { retentionClaimed: 30000, deductions: [line('ITDS', 600), line('LCCOMM', 50)], taxableAmount: 0, gstAmount: 0, revision: 1 } })),
    seedBill(setup, 'plain', { financialYear: '2025-26' }),
  ];
  const rows = legacyExportRows(stored, TYPES);
  const cell = (index, heading) => rows[index][LEGACY_EXPORT_HEADERS.indexOf(heading)];
  assert.deepEqual([cell(1, 'RETENTION AGAINST CPBG'), cell(1, 'Income TDS'), cell(1, 'Total Deduction'), cell(1, 'Net Amount')], [-50000, 1000, -49000, 49000], 'the claim, under the head it releases');
  assert.deepEqual([cell(2, 'RETENTION AGAINST INVOICE'), cell(2, 'Total Deduction'), cell(2, 'Net Amount')], [-30000, -29350, 29350], 'the certified claim once certified');
  for (const cells of rows) {
    const value = (heading) => cells[LEGACY_EXPORT_HEADERS.indexOf(heading)] ?? 0;
    assert.equal(value('Net Amount'), value('Taxable Amount') + value('GST Amount') - value('Total Deduction'));
  }

  await update(setup.context, rows);
  for (const before of stored) {
    const { id, ...fields } = before;
    assert.deepEqual(substance(setup.db.read(BILLS, id)), substance(fields), id);
  }
});

test('an old export without the claim, or a sheet without its columns, leaves the claim, the GST and the lines', async () => {
  const setup = setUp();
  seedBill(setup, 'claim', withoutUndefined({ ...retentionBill, retentionClaimed: 50000, deductions: [line('ITDS', 1000)] }));
  seedBill(setup, 'split', { gstType: 'igst', igstAmount: 18000, cgstAmount: 0, sgstAmount: 0, deductions: [line('RET_INV', 10000, { percentage: 10 })] });
  const old = row({ 'Bill Sl No.': 'CLAIM', 'GST INVOICE No.': 'INV/CLAIM', Date: '2026-05-10', 'Project Name': 'Project One', 'Type of Bill Status': RETENTION_TYPE.name, 'Income TDS': 1000, 'Total Deduction': 1000, 'Net Amount': 49000 });
  await update(setup.context, [old]);
  const claim = setup.db.read(BILLS, 'claim');
  assert.deepEqual([claim.retentionClaimed, claim.netReceivable, claim.netMismatch], [50000, 49000, undefined]);

  await update(setup.context, [['SPLIT', 'INV/SPLIT', '2026-05-10', 'Project One', 'SUPPLY', 100000, 'Paid soon']], { headers: ['Bill Sl No.', 'GST INVOICE No.', 'Date', 'Project Name', 'Type of Bill Status', 'Taxable Amount', 'REMARKS'] });
  const split = setup.db.read(BILLS, 'split');
  assert.deepEqual([split.gstAmount, split.gstType, split.igstAmount, split.netReceivable, split.remarks], [18000, 'igst', 18000, 108000, 'Paid soon']);
  assert.equal(split.deductions[0].percentage, 10);
});

test('a head the sheet has no column for survives the round trip through "Other", and a formula with no saved result says nothing', async () => {
  const setup = setUp();
  const own = { id: 'dt-own', code: 'PENALTY', name: 'Penalty', kind: 'other', calculation: 'fixed', percentBase: 'taxable', sequence: 20, active: true };
  setup.db.seed('billTrackingConfig', setup.organizationId, { deductionTypes: [...TYPES, own] });
  const penalty = { id: 'line-own', deductionTypeId: own.id, deductionTypeName: own.name, kind: own.kind, amount: 300 };
  const stored = seedBill(setup, 'a', { deductions: [line('OTHER', 200), penalty] });
  const [cells] = legacyExportRows([stored], [...TYPES, own]);
  assert.equal(cells[LEGACY_EXPORT_HEADERS.indexOf('Other')], 500);
  cells[LEGACY_EXPORT_HEADERS.indexOf('GST Amount')] = { formula: true };
  await update(setup.context, [cells]);
  const bill = setup.db.read(BILLS, 'a');
  assert.deepEqual([bill.deductions, bill.gstAmount, bill.netMismatch], [stored.deductions, 18000, undefined]);
});

test('a certified bill brought back from an export reconciles, its difference explained', async () => {
  const setup = setUp();
  const stored = seedBill(setup, 'a', { deductions: [line('ITDS', 2000)], certification: { deductions: [line('ITDS', 2500)], taxableAmount: 100000, gstAmount: 18000, revision: 1 } });
  const jobId = await update(setup.context, legacyExportRows([stored], TYPES));
  assert.deepEqual(setup.db.read(BILLS, 'a').deductions, stored.deductions);
  const { reconciled, differences } = await reconcileImport(setup.context, jobId);
  assert.equal(reconciled, true);
  assert.match(differences[0].explanation.join(' '), /the client certified/);
});

test('a changed amount replaces its own column’s line only, and a changed taxable keeps the value basis terms', async () => {
  const setup = setUp();
  const basis = { executedValue: 111111.11, discountPercent: 0, taxableShare: 90, valueShare: 100 };
  seedBill(setup, 'a', { deductions: [line('ITDS', 2000, { percentage: 2 }), line('RET_INV', 10000, { percentage: 10 })], valueBasis: basis, valueBase: 111111.11, gstType: 'cgst-sgst', cgstAmount: 9000, sgstAmount: 9000, igstAmount: 0 });
  await update(setup.context, [invoiceRow('A', { 'Taxable Amount': 90000, 'GST Amount': 16200, 'Income TDS': 1800, 'RETENTION AGAINST INVOICE': 10000 })]);
  const bill = setup.db.read(BILLS, 'a');
  assert.deepEqual(bill.deductions.map((entry) => [entry.kind, entry.amount, entry.percentage]), [['retention_invoice', 10000, 10], ['statutory', 1800, undefined]]);
  assert.deepEqual([bill.cgstAmount, bill.sgstAmount], [8100, 8100]);
  assert.deepEqual([bill.valueBasis.executedValue, bill.valueBasis.taxableShare, bill.valueBase], [100000, 90, 100000]);
  assert.equal(bill.netReceivable, 90000 + 16200 - 11800);
});

test('a row billing value under an ordinary sub category takes the claim off a bill imported as a retention bill', async () => {
  const setup = setUp();
  seedBill(setup, 'a', withoutUndefined({ ...retentionBill, retentionClaimed: 50000 }));
  // The duplicate check never offers a bill of another sub category, except by its import fingerprint: matched by hand here.
  const jobId = await start(setup.context, [invoiceRow('A')]);
  const stored = rowOf(jobId, 2);
  setup.db.seed(`billTrackingImportJobs/${jobId}/rows`, '00002', { ...stored, action: 'update', duplicate: { kind: 'possible', existingBillId: 'a' } });
  await processImport(setup.context, jobId, 40);
  const bill = setup.db.read(BILLS, 'a');
  assert.deepEqual([bill.isRetentionBill, bill.retentionClaimed, bill.netReceivable], [false, undefined, 118000]);
});

test('an update that leaves money owed reopens a closed bill and moves its releases, and a rollback puts both back', async () => {
  const setup = setUp();
  const receipt = { collectionId: 'c1', receiptDate: '2026-06-01', amount: 50000, status: 'verified' };
  seedBill(setup, 'a', withoutUndefined({ ...retentionBill, retentionClaimed: 50000, collections: [receipt], workflowStatus: 'closed' }));
  setup.db.seed('billTrackingRetention', 'r1', { organizationId: setup.organizationId, projectId: 'p1', retentionBillId: 'a', collectionId: 'c1', status: 'active', amount: 50000 });
  const sheet = row({ 'Bill Sl No.': 'A', 'GST INVOICE No.': 'INV/A', Date: '2026-05-10', 'Project Name': 'Project One', 'Type of Bill Status': RETENTION_TYPE.name, 'Income TDS': 20000, 'RETENTION AGAINST INVOICE': -120000 });
  const jobId = await update(setup.context, [sheet]);
  const after = setup.db.read(BILLS, 'a');
  assert.deepEqual([after.retentionClaimed, after.netReceivable, after.outstandingAmount, after.paymentStatus], [120000, 100000, 50000, 'partially_received']);
  assert.notEqual(after.workflowStatus, 'closed');
  assert.equal(setup.db.read('billTrackingRetention', 'r1').amount, 60000, 'half of it paid releases half the claim');

  await rollbackImport(setup.context, jobId, 'wrong file');
  const back = setup.db.read(BILLS, 'a');
  assert.deepEqual([back.retentionClaimed, back.outstandingAmount, back.workflowStatus], [50000, 0, 'closed']);
  assert.equal(setup.db.read('billTrackingRetention', 'r1').amount, 50000);
});

/* ── rollback ────────────────────────────────────────────────────────────── */

test('rolling back an update puts every value back, the import’s own marks included', async () => {
  const setup = setUp();
  const basis = { executedValue: 111111.11, discountPercent: 0, taxableShare: 90, valueShare: 100 };
  const before = seedBill(setup, 'a', { deductions: [line('ITDS', 2000, { percentage: 2 })], valueBasis: basis, valueBase: 111111.11, importFingerprint: 'earlier', importJobId: 'earlier-job', importRowNumber: 9, legacyTimestamp: '2025-01-01', gstType: 'none' });
  const jobId = await update(setup.context, [invoiceRow('A', { 'Time Stamp': '2026-02-02', 'Taxable Amount': 90000, 'Income TDS': 100, Description: 'New words' })]);
  const changed = setup.db.read(BILLS, 'a');
  assert.notEqual(changed.importFingerprint, 'earlier');
  assert.ok(changed.searchTokens.includes('new words'));

  assert.deepEqual(await rollbackImport(setup.context, jobId, 'wrong file'), { deleted: 0, restored: 1 });
  const { id: _id, ...expected } = before;
  const drop = ({ version: _v, updatedAt: _at, updatedBy: _by, updatedByName: _name, ...rest }) => rest;
  assert.deepEqual(drop(setup.db.read(BILLS, 'a')), drop(expected));
});

test('rollback is refused while a note or a release made since rests on an imported bill, and takes the import’s own along', async () => {
  const setup = setUp();
  const retentionRow = row({ 'Bill Sl No.': 'R', 'GST INVOICE No.': 'INV/R', Date: '2026-05-10', 'Project Name': 'Project One', 'Type of Bill Status': RETENTION_TYPE.name, 'RETENTION AGAINST INVOICE': -5000, 'Net Amount': 5000, 'Net Amount Received': 5000, 'Date of Receipt of Payment': '2026-06-01' });
  const jobId = await start(setup.context, [invoiceRow('A'), noteRow('1', 'INV/A'), retentionRow]);
  await processImport(setup.context, jobId, 40);
  const invoiceId = `imp-${jobId}-2`;
  assert.equal(setup.db.read(BILLS, `imp-${jobId}-3`).againstBillId, invoiceId);
  assert.equal(setup.db.read('billTrackingRetention', `imp-${jobId}-4-r`).status, 'active');

  seedBill(setup, 'later-note', { transactionType: 'credit_note', taxableAmount: -100, gstAmount: -18, againstBillId: invoiceId });
  setup.db.seed('billTrackingRetention', 'by-hand', { organizationId: setup.organizationId, projectId: 'p1', againstBillId: invoiceId, status: 'active', amount: 10 });
  await assert.rejects(rollbackImport(setup.context, jobId, 'wrong file'), (error) => {
    assert.equal(error.status, 409);
    assert.match(error.message, /row 2 \(INV\/A\): 1 credit\/debit note and 1 retention release/);
    assert.doesNotMatch(error.message, /row 4/);
    return true;
  });
  assert.equal(setup.db.read(BILLS, invoiceId).isDeleted, false, 'nothing was written');

  setup.db.seed(BILLS, 'later-note', { ...setup.db.read(BILLS, 'later-note'), isDeleted: true });
  setup.db.seed('billTrackingRetention', 'by-hand', { ...setup.db.read('billTrackingRetention', 'by-hand'), status: 'cancelled' });
  assert.deepEqual(await rollbackImport(setup.context, jobId, 'wrong file'), { deleted: 3, restored: 0 });
  assert.equal(setup.db.read('billTrackingRetention', `imp-${jobId}-4-r`).status, 'cancelled');
  assert.equal(setup.db.read('billTrackingRetention', `imp-${jobId}-2-r`), undefined, 'no release is made up for a bill that had none');
});

/* ── resume, abandon, retry ──────────────────────────────────────────────── */

test('a resumed import leaves out a bill added since, and still imports the ones the user chose to import', async () => {
  const setup = setUp();
  seedBill(setup, 'known', { billSerialNumber: 'D', gstInvoiceNumber: 'INV/D', taxableAmount: 5000, gstAmount: 900 });
  const jobId = await start(setup.context, [invoiceRow('A'), invoiceRow('B'), invoiceRow('C'), invoiceRow('D'), invoiceRow('D')], { rowActions: { 5: 'import', 6: 'import' } });
  const first = await processImport(setup.context, jobId, 1);
  assert.deepEqual([first.outcome.imported, first.job.rowsPending, first.job.status], [1, 4, 'importing']);

  // Added by someone else while the import stood paused.
  const later = new Date(Date.now() + 1000).toISOString();
  seedBill(setup, 'same', { billSerialNumber: 'B', gstInvoiceNumber: 'INV/B', createdAt: later });
  seedBill(setup, 'close', { billSerialNumber: 'C', gstInvoiceNumber: 'INV/C', taxableAmount: 7000, gstAmount: 1260, createdAt: later });
  const second = await processImport(setup.context, jobId, 40);
  assert.deepEqual(second.outcome, { imported: 2, updated: 0, skipped: 2, failed: 0 });
  assert.deepEqual([second.job.status, second.job.rowsSkipped, second.job.rowsDuplicate], ['completed', 2, 4]);
  assert.deepEqual([rowOf(jobId, 3).duplicate.kind, rowOf(jobId, 3).duplicate.existingBillId], ['exact', 'same']);
  assert.match(rowOf(jobId, 3).skipReason, /INV\/B\) was added to SEL LIVE after this import started/);
  assert.match(rowOf(jobId, 4).skipReason, /INV\/C\) was added or changed after this import started/);
  assert.equal(bills(setup.db).filter((bill) => bill.gstInvoiceNumber === 'INV/B').length, 1);
  assert.equal(bills(setup.db).filter((bill) => bill.gstInvoiceNumber === 'INV/D').length, 3, 'the user chose to import both');
});

test('abandoning ends a paused import, which can then be rolled back', async () => {
  const setup = setUp();
  const jobId = await start(setup.context, [invoiceRow('A'), invoiceRow('B'), invoiceRow('C')]);
  await processImport(setup.context, jobId, 1);
  await assert.rejects(rollbackImport(setup.context, jobId, 'wrong file'), /Finish or abandon/);

  await assert.rejects(abandonImport({ ...setup.context, require: () => { throw new Error('Import · Import is required.'); } }, jobId), /required/);
  const { job, skipped } = await abandonImport(setup.context, jobId);
  assert.deepEqual([skipped, job.status, job.rowsPending, job.rowsSkipped, job.rowsImported], [2, 'partial', 0, 2, 1]);
  assert.match(rowOf(jobId, 3).skipReason, /abandoned/);
  const audit = [...setup.db._store.entries()].filter(([path]) => path.startsWith('billTrackingActivity/')).map(([, entry]) => entry.action);
  assert.ok(audit.includes('import_abandoned'));
  assert.equal((await processImport(setup.context, jobId, 40)).processed, 0, 'another tab finds nothing left');
  await assert.rejects(abandonImport(setup.context, jobId), /already finished/);
  assert.equal(setup.db.read('billTrackingImportJobs', jobId).status, 'partial');
  assert.deepEqual(await rollbackImport(setup.context, jobId, 'wrong file'), { deleted: 1, restored: 0 });
});

test('a retry tries each failed row once, chunk after chunk, and says how each ended', async () => {
  const setup = setUp({ denied: ['Bills.Add'] });
  const jobId = await start(setup.context, ['A', 'B', 'C', 'D', 'E'].map((number) => invoiceRow(number)));
  assert.equal((await processImport(setup.context, jobId, 40)).outcome.failed, 5);

  // Rows 2 to 4 keep failing; before the cursor, chunks of two never got past them.
  const stillDenied = { ...setup.context, require: (resource, action) => { if (action === 'Add' && currentRow <= 4) throw new Error('Bills · Add is required.'); } };
  let currentRow = 0;
  const originalTransaction = setup.db.runTransaction.bind(setup.db);
  setup.db.runTransaction = (fn) => originalTransaction((transaction) => {
    const getAll = transaction.getAll.bind(transaction);
    transaction.getAll = (...refs) => { currentRow = Number(refs[1].id); return getAll(...refs); };
    return fn(transaction);
  });
  const calls = [];
  let after = 0;
  for (;;) {
    const result = await processImport(stillDenied, jobId, 2, true, after);
    calls.push([result.processed, result.outcome.imported, result.outcome.failed, result.lastRow, result.hasMore]);
    after = result.lastRow;
    if (!result.hasMore) break;
  }
  assert.deepEqual(calls, [[2, 0, 2, 3, true], [2, 1, 1, 5, true], [1, 1, 0, 6, false]]);
  assert.equal(setup.db.read('billTrackingImportJobs', jobId).rowsFailed, 3);
});

/* ── notes ───────────────────────────────────────────────────────────────── */

test('notes find their invoice whether it is above them, below them, or in a later chunk', async () => {
  const setup = setUp();
  const jobId = await start(setup.context, [noteRow('1', 'INV/A'), invoiceRow('A'), noteRow('2', 'INV/A'), noteRow('3', 'INV/B'), invoiceRow('B'), noteRow('4', 'INV/NOWHERE')]);
  await processImport(setup.context, jobId, 4);
  assert.equal(setup.db.read(BILLS, `imp-${jobId}-4`).againstBillId, `imp-${jobId}-3`, 'imported in the same chunk');
  assert.equal(setup.db.read(BILLS, `imp-${jobId}-2`).againstBillId, undefined);
  await processImport(setup.context, jobId, 4);
  const first = setup.db.read(BILLS, `imp-${jobId}-2`);
  assert.deepEqual([first.againstBillId, first.againstBillRef, first.againstBillDate], [`imp-${jobId}-3`, 'INV/A', '2026-05-10']);
  assert.equal(setup.db.read(BILLS, `imp-${jobId}-5`).againstBillId, `imp-${jobId}-6`);
  assert.equal(setup.db.read(BILLS, `imp-${jobId}-7`).againstBillId, undefined);
  assert.equal(first.version, rowOf(jobId, 2).importVersion);
  assert.deepEqual(await rollbackImport(setup.context, jobId, 'wrong file'), { deleted: 6, restored: 0 }, 'the link is the import’s own work');
});
