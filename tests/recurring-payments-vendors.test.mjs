import test from 'node:test';
import assert from 'node:assert/strict';
import {
  codeProblem, duplicateVendorGroups, findVendorMatches, missingVendorDetails, namesAfterRename, panMismatch, vendorNameCore, vendorResolver,
} from '../src/components/recurring-payments/vendors/vendor-rules.ts';
import { cellText, parseCsv, readVendorRows } from '../src/components/recurring-payments/vendors/vendor-import.ts';
import { buildVendorStatement, paymentsNeedingInstalments } from '../src/components/recurring-payments/vendors/vendor-statement.ts';
import {
  categoryProblem, missingStandardCategories, moveCategory, sortCategories, storedFields,
} from '../src/components/recurring-payments/categories/category-model.ts';

const vendor = (over = {}) => ({ id: 'v1', organizationId: 'default', name: 'Sample Estates Private Limited', gstin: '27ABCDE1234F1Z5', status: 'Active', ...over });

test('company words, punctuation and case do not make a different vendor', () => {
  assert.equal(vendorNameCore('M/s. Sample Estates Pvt. Ltd.'), vendorNameCore('SAMPLE  ESTATES Private Limited'));
});

test('duplicates are found by name, GSTIN, PAN and near-same name', () => {
  const reason = (over) => findVendorMatches({ name: 'Other', ...over }, [vendor()])[0]?.reason;
  assert.equal(reason({ name: ' sample estates private limited' }), 'Same name');
  assert.equal(reason({ gstin: '27abcde1234f1z5' }), 'Same GSTIN');
  assert.equal(reason({ gstin: '21ABCDE1234F1Z5' }), 'Same PAN');
  assert.equal(reason({ name: 'Sample Estate Pvt Ltd' }), 'Similar name');
  assert.equal(reason({}), undefined);
  // "Not provided" words match nobody, a record never matches itself, and numbers tell places apart.
  assert.equal(findVendorMatches({ name: 'Other', gstin: 'URP' }, [vendor({ gstin: 'URP' })]).length, 0);
  assert.equal(findVendorMatches(vendor(), [vendor()]).length, 0);
  assert.equal(findVendorMatches({ name: 'Site Store 1' }, [vendor({ name: 'Site Store 2', gstin: '' })]).length, 0);
  assert.equal(duplicateVendorGroups([vendor(), vendor({ id: 'v2', name: 'Unrelated' })]).length, 1);
});

test('tax and bank codes', () => {
  assert.equal(codeProblem('gstin', 'URP'), null);
  assert.equal(codeProblem('ifsc', ''), null);
  assert.ok(codeProblem('pan', 'ABC'));
  assert.equal(panMismatch({ gstin: '27ABCDE1234F1Z5', pan: 'ABCDE1234F' }), null);
  assert.equal(panMismatch({ gstin: '27ABCDE1234F1Z5', pan: 'ZZZZZ1234F' }), 'ABCDE1234F');
  assert.deepEqual(missingVendorDetails(vendor()), ['Bank account', 'IFSC']);
  assert.deepEqual(missingVendorDetails(vendor(), (field) => field === 'gstin'), []);
});

test('a payment belongs to one vendor, found by its earlier names too', () => {
  const renamed = vendor({ name: 'New Name', previousNames: ['Old Name', 'Shared'] });
  const other = vendor({ id: 'v2', name: 'Shared' });
  const resolve = vendorResolver([renamed, other]);
  assert.equal(resolve('old name ')?.id, 'v1');
  assert.equal(resolve('Shared')?.id, 'v2');
  assert.equal(resolve('Nobody'), undefined);
  assert.equal(vendorResolver([vendor({ status: 'Inactive' }), vendor({ id: 'v3' })])('Sample Estates Private Limited')?.id, 'v3');
  assert.deepEqual(namesAfterRename(renamed, 'Old Name'), ['Shared', 'New Name']);
});

test('the import reads headings, refuses bad rows and marks duplicates, in the file too', () => {
  const grid = [
    ['Vendor list'],
    ['Vendor Name', 'GST No', 'Email ID', 'Account No.', 'Colour'],
    ['Fresh Vendor', '', 'a@example.com', 1234567890123456, 'x'],
    ['SAMPLE ESTATES PRIVATE LIMITED', '', '', '', ''],
    ['Fresh Vendor', '', '', '', ''],
    ['', '', 'b@example.com', '', ''],
    [],
    ['Another Firm', '27ABCDE1234', '', '', ''],
    ['Different Name', '21ABCDE1234F1Z5', '', '', ''],
  ];
  const { rows, ignoredHeaders, error } = readVendorRows(grid, [vendor()], (values) => (values.name ? null : 'Vendor name'));
  assert.equal(error, undefined);
  assert.deepEqual(ignoredHeaders, ['Colour']);
  assert.deepEqual(rows.map((row) => [row.rowNo, row.state]), [[3, 'ready'], [4, 'duplicate'], [5, 'duplicate'], [6, 'error'], [8, 'error'], [9, 'possible']]);
  assert.match(rows[0].notes[0], /last digits/);
  assert.match(rows[2].notes[0], /row 3 of this file/);
  assert.match(readVendorRows([['Colour'], ['x']], [], () => null).error, /Vendor name/);
});

test('CSV cells may hold commas, quotes and line breaks', () => {
  assert.deepEqual(parseCsv('\uFEFFName,Address\r\n"A, B","1 ""Main"" Road\nTown"\n'), [['Name', 'Address'], ['A, B', '1 "Main" Road\nTown']]);
  assert.equal(cellText({ richText: [{ text: 'A' }, { text: 'B' }] }), 'AB');
});

const payment = (over = {}) => ({
  id: 'p1', title: 'Rent, Nov', status: 'Closed', dueDate: '2026-11-05', billDate: '2026-11-01', billNumber: 'B1',
  expectedAmount: 1000, billAmount: 1000, paidAmount: 900, settledAmount: 1000, paymentDate: '2026-11-06', ...over,
});
const instalment = (over = {}) => ({ id: 't1', paymentDate: '2026-11-06', amount: 900, tdsAmount: 100, deductionAmount: 0, adjustmentAmount: 0, mode: 'NEFT', transactionReference: 'U1', ...over });
const period = { from: '2026-11-01', to: '2026-11-30' };

test('a statement opens, runs and closes on what is owed', () => {
  const old = payment({ id: 'p0', billDate: '2026-09-01', dueDate: '2026-09-05', settledAmount: 400, paidAmount: 400, paymentDate: '2026-09-06', status: 'Partially Paid' });
  const open = payment({ id: 'p2', billDate: '2026-11-20', dueDate: '2026-11-25', settledAmount: 0, paidAmount: 0, paymentDate: '', status: 'Pending Approval' });
  const waiting = payment({ id: 'p3', billDate: '', billAmount: 0, dueDate: '2026-11-28', settledAmount: 0, paidAmount: 0, paymentDate: '', status: 'Awaiting Bill', expectedAmount: 700 });
  const all = [old, payment(), open, waiting];
  assert.deepEqual(paymentsNeedingInstalments(all, period.from).map((row) => row.id), ['p1']);
  const statement = buildVendorStatement(all, new Map([['p1', [instalment()]]]), period);
  assert.equal(statement.opening, 600);
  assert.deepEqual(statement.lines.map((line) => line.balance), [1600, 600, 1600]);
  assert.equal(statement.closing, 1600);
  assert.deepEqual(statement.totals, { billed: 2000, paid: 900, tds: 100, deductions: 0 });
  assert.deepEqual(statement.unbilled, { count: 1, amount: 700 });
});

test('reversed instalments never settled anything, and money without instalments is still shown', () => {
  const partly = payment({ settledAmount: 500, paidAmount: 500, status: 'Partially Paid' });
  const reversed = buildVendorStatement([partly], new Map([['p1', [instalment({ amount: 500, tdsAmount: 0 }), instalment({ id: 't2', amount: 300, tdsAmount: 0, reversed: true })]]]), period);
  assert.equal(reversed.closing, 500);
  assert.equal(reversed.lines.length, 2);
  const bare = buildVendorStatement([payment()], new Map(), period);
  assert.equal(bare.closing, 0);
  assert.equal(bare.totals.paid, 900);
  assert.equal(bare.totals.deductions, 100);
});

test('a cancelled payment counts only up to what was paid on it', () => {
  const cancelled = payment({ status: 'Cancelled', settledAmount: 0, paidAmount: 0, paymentDate: '' });
  const waived = payment({ id: 'p2', status: 'Waived', settledAmount: 300, paidAmount: 300 });
  const statement = buildVendorStatement([cancelled, waived], new Map([['p2', [instalment({ amount: 300, tdsAmount: 0 })]]]), period);
  assert.equal(statement.closing, 0);
  assert.equal(statement.lines.length, 2);
});

test('categories with one order number can still change places', () => {
  const list = [{ id: 'a', name: 'A', order: 0 }, { id: 'b', name: 'B', order: 0 }, { id: 'c', name: 'C', order: 7 }];
  const apply = (rows, changes) => rows.map((row) => ({ ...row, ...changes.find((change) => change.id === row.id) }));
  const moved = apply(list, moveCategory(list, 'b', -1));
  assert.deepEqual(sortCategories(moved).map((row) => row.id), ['b', 'a', 'c']);
  assert.deepEqual(moveCategory(list, 'a', -1), []);
});

test('category checks', () => {
  const others = [{ id: 'a', name: 'Electricity' }];
  assert.match(categoryProblem({ name: ' electricity ' }, others), /already/);
  assert.equal(categoryProblem({ id: 'a', name: 'Electricity' }, others), null);
  assert.match(categoryProblem({ name: 'Water', dynamicFields: [{ id: '1', label: 'Meter', type: 'Dropdown', required: false, options: ['One', ' '] }] }, others), /two choices/);
  assert.deepEqual(missingStandardCategories(others, ['ELECTRICITY', 'Water']), ['Water']);
  assert.deepEqual(storedFields([{ id: '1', label: ' Meter ', type: 'Text', required: false, options: ['x'] }]), [{ id: '1', label: 'Meter', type: 'Text', required: false }]);
});
