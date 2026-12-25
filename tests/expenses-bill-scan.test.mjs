import test from 'node:test';
import assert from 'node:assert/strict';
import { fillFromBill, NO_BILL, sanitizeBillScan } from '../src/lib/bill-scan.ts';
import { EXPENSE_SCAN_FIELDS, EXPENSE_SCAN_LABELS, EXPENSE_SCAN_START, expenseFromScan, gstSplitOf, withoutDoubleGst } from '../src/lib/expenses-bill-scan.ts';
import { computeStatutory, EMPTY_STATUTORY, gstinCheckChar, statutoryErrors } from '../src/lib/statutory.ts';

const gstin = (first14) => first14 + gstinCheckChar(first14);
const VENDOR = gstin('19AAACB1234C1Z');
const ODISHA = gstin('21AABCS5678D1Z');
const scan = (over = {}) => sanitizeBillScan({
  isBill: true, vendorName: 'Sample Cement Works Pvt. Ltd.', vendorGstin: VENDOR, buyerGstin: ODISHA, billNumber: 'SCW/118', billDate: '2026-12-05', description: 'Cement supply for tower foundations', totalAmount: '118000', taxableAmount: '100000', gstAmount: '18000', gstRate: '18', gstType: 'igst', reverseCharge: false, hsnSac: '2523', unclear: [], ...over,
}, ['Cement']);
const context = { captureGst: true, restrictParty: false, recordedParties: ['SAMPLE CEMENT WORKS PRIVATE LIMITED'], partiesByGstin: [], registrations: [{ id: 'od', gstin: ODISHA, stateCode: '21', active: true }] };

test('every box has a start and a name', () => {
  assert.deepEqual(Object.keys(EXPENSE_SCAN_START), [...EXPENSE_SCAN_FIELDS]);
  assert.deepEqual(Object.keys(EXPENSE_SCAN_LABELS).sort(), [...EXPENSE_SCAN_FIELDS].sort());
});

test('a GST bill goes in as its value before GST, and the form accepts it', () => {
  const { read, warnings } = expenseFromScan(scan({ subHead: 'Cement', dueDate: '2027-01-04' }), context);
  assert.equal(read.amount, '100000');
  assert.equal(read.partyName, 'SAMPLE CEMENT WORKS PRIVATE LIMITED', 'the spelling already on record');
  assert.equal(read.gstRegistrationId, 'od');
  assert.equal(read.subHeadOfAccount, 'Cement');
  assert.equal(read.description, 'CEMENT SUPPLY FOR TOWER FOUNDATIONS');
  assert.equal(read.remarks, 'PAY BY 04 JAN 2027');
  assert.deepEqual(warnings, []);
  const { values } = fillFromBill(EXPENSE_SCAN_START, EXPENSE_SCAN_START, read);
  const statutory = { ...EMPTY_STATUTORY, gstType: values.gstType, gstRate: Number(values.gstRate), gstNo: values.gstNo, invoiceNo: values.invoiceNo, invoiceDate: values.invoiceDate, hsnSac: values.hsnSac };
  assert.deepEqual(statutoryErrors(Number(values.amount), statutory, '21'), {});
  assert.equal(computeStatutory(Number(values.amount), statutory).net, 118000);
});

test('the rate is worked out only from figures that agree with one', () => {
  const figures = (totalAmount, taxableAmount, gstAmount, gstRate = null, reverseCharge = false) => ({ totalAmount, taxableAmount, gstAmount, gstRate, reverseCharge });
  assert.deepEqual(gstSplitOf(figures(35400, null, 5400)), { taxable: 30000, rate: 18 });
  assert.equal(gstSplitOf(figures(120000, 100000, 15000)), null, 'two rates on one bill');
  assert.equal(gstSplitOf(figures(118000, 100000, 18000, 12)), null, 'a rate the figures do not bear out');
  assert.deepEqual(gstSplitOf(figures(10000, null, null, 5, true)), { taxable: 10000, rate: 5 });
  assert.equal(gstSplitOf(figures(10000, 200, 36, 18)), null, 'one taxed line of a mostly untaxed bill is not the bill');
  assert.deepEqual(gstSplitOf({ ...figures(119500, null, 18000, 18), arrears: 1500 }), { taxable: 100000, rate: 18 }, 'old dues carry no GST');
});

test('a bill with several rates, and one whose GST is not captured, go in whole', () => {
  const mixed = expenseFromScan(scan({ totalAmount: '120000', gstAmount: '15000', taxableAmount: '105000', gstRate: '' }), context);
  assert.equal(mixed.read.amount, '120000');
  assert.equal(mixed.read.gstType, undefined);
  assert.match(mixed.warnings[0], /do not come to one GST rate/);
  const uncaptured = expenseFromScan(scan(), { ...context, captureGst: false });
  assert.equal(uncaptured.read.amount, '118000');
  assert.deepEqual(uncaptured.warnings, []);
});

test('a plain bill carries its number, period and account in the description', () => {
  const { read } = expenseFromScan(scan({ gstAmount: '', gstRate: '', gstType: 'none', taxableAmount: '', totalAmount: '20308', description: 'Electricity charges', accountNumber: '4004', periodStart: '2026-11-01', periodEnd: '2026-11-30' }), context);
  assert.equal(read.amount, '20308');
  assert.equal(read.description, 'ELECTRICITY CHARGES, 01 NOV 2026 TO 30 NOV 2026, A/C 4004, BILL NO. SCW/118 DATED 05 DEC 2026');
});

test('a party is known by its GSTIN first; with parties restricted a new one is not named', () => {
  assert.equal(expenseFromScan(scan(), { ...context, partiesByGstin: [{ gstNo: VENDOR.toLowerCase(), partyName: 'SCW Kolkata' }] }).read.partyName, 'SCW KOLKATA');
  const unknown = { ...context, recordedParties: [] };
  assert.equal(expenseFromScan(scan(), unknown).read.partyName, 'SAMPLE CEMENT WORKS PVT. LTD.');
  const restricted = expenseFromScan(scan(), { ...unknown, restrictParty: true });
  assert.equal(restricted.read.partyName, undefined);
  assert.match(restricted.warnings[0], /not a party on record/);
});

test('old dues, other charges and a bill to another company are pointed out', () => {
  const { read, warnings } = expenseFromScan(scan({ totalAmount: '119500', arrears: '1500', buyerGstin: gstin('27AABCS5678D1Z') }), context);
  assert.equal(read.amount, '100000');
  assert.equal(warnings.length, 2);
  assert.match(warnings[0], /not one of the company’s registrations/);
  assert.match(warnings[1], /also asks for ₹1,500 from earlier bills\. It is not in the amount/);
  const charges = expenseFromScan(scan({ totalAmount: '120000' }), context);
  assert.equal(charges.read.amount, '120000', 'what is owed is entered, even where the GST cannot be split');
  assert.equal(charges.read.gstType, undefined);
});

test('GST is never added to an amount that has it already', () => {
  const bill = expenseFromScan(scan(), context);
  const typed = withoutDoubleGst(bill, { ...EXPENSE_SCAN_START, amount: '118000' }, {});
  for (const key of ['gstType', 'gstRate', 'invoiceNo', 'gstNo', 'hsnSac', 'reverseCharge', 'gstRegistrationId']) assert.equal(typed.read[key], undefined, key);
  assert.match(typed.warnings[0], /₹1,00,000 before GST\. You typed ₹1,18,000, so its GST was not filled/);
  assert.equal(withoutDoubleGst(bill, { ...EXPENSE_SCAN_START, amount: '100000' }, {}).read.gstRate, '18', 'the value before GST, typed, agrees with the bill');
  assert.equal(withoutDoubleGst(bill, { ...EXPENSE_SCAN_START, amount: '500' }, { amount: '500' }).read.gstRate, '18', 'the last bill’s amount is not the person’s');
  const plain = expenseFromScan(scan({ gstAmount: '', gstRate: '', taxableAmount: '', gstType: 'none', totalAmount: '20308' }), context);
  const switchedOn = withoutDoubleGst(plain, { ...EXPENSE_SCAN_START, gstType: 'igst', gstRate: '18' }, {});
  assert.equal(switchedOn.read.amount, undefined);
  assert.match(switchedOn.warnings[0], /switched on/);
});

test('no bill at all fills nothing and takes the last one out', () => {
  assert.deepEqual(expenseFromScan(NO_BILL, context), { read: {}, warnings: [] });
  const first = fillFromBill(EXPENSE_SCAN_START, EXPENSE_SCAN_START, expenseFromScan(scan(), context).read);
  assert.deepEqual(fillFromBill(first.values, EXPENSE_SCAN_START, {}, first.values).values, EXPENSE_SCAN_START);
});
