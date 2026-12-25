import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BILL_SCAN_FIELDS, BILL_SCAN_SCHEMA, billBytesMatch, billFileProblem, billScanFound, billScanInstruction, billScanTypeOf,
  couldBeSameParty, fillFromBill, partyOnRecord, sameAccount, sanitizeBillScan,
} from '../src/lib/bill-scan.ts';
import { gstinCheckChar } from '../src/lib/statutory.ts';

const gstin = (first14) => first14 + gstinCheckChar(first14);
const VENDOR = gstin('21AAACB1234C1Z');
const BUYER = gstin('21AABCS5678D1Z');
const answer = (over = {}) => ({
  isBill: true, vendorName: ' Fibre  Sample Broadband ', vendorGstin: VENDOR, buyerGstin: BUYER, billNumber: 'INV/2041', accountNumber: 'ACC 004006', hsnSac: '998422', description: 'Leased line', subHead: '',
  billDate: '2026-12-05', dueDate: '2026-12-20', periodStart: '2026-12-01', periodEnd: '2026-12-31', totalAmount: '35,400.00', taxableAmount: '30000', gstAmount: '5400', arrears: '', gstRate: '18', gstType: 'cgst-sgst', reverseCharge: false, unclear: [], ...over,
});

test('the schema asks for every field and allows no other', () => {
  assert.deepEqual([...BILL_SCAN_SCHEMA.required].sort(), ['isBill', ...BILL_SCAN_FIELDS, 'reverseCharge', 'unclear'].sort());
  assert.deepEqual(Object.keys(BILL_SCAN_SCHEMA.properties).sort(), [...BILL_SCAN_SCHEMA.required].sort());
  assert.equal(BILL_SCAN_SCHEMA.additionalProperties, false);
});

test('a clean answer is kept, tidied and typed', () => {
  const scan = sanitizeBillScan(answer({ vendorGstin: VENDOR.toLowerCase() }));
  assert.equal(scan.vendorName, 'Fibre Sample Broadband');
  assert.equal(scan.vendorGstin, VENDOR);
  assert.equal(scan.totalAmount, 35400);
  assert.equal(scan.gstRate, 18);
  assert.equal(scan.arrears, null);
  assert.equal(billScanFound(scan), 16);
});

test('what does not look right is dropped, never repaired', () => {
  const scan = sanitizeBillScan(answer({
    vendorGstin: VENDOR.slice(0, 14) + (VENDOR[14] === '1' ? '2' : '1'), billDate: '2026-02-30', dueDate: '20/12/2026', periodEnd: '2026-11-30',
    totalAmount: 'about 500', gstRate: '17', gstType: 'vat', arrears: '-20', unclear: ['billNumber', 'billDate', 'nonsense'],
  }));
  assert.equal(scan.vendorGstin, '');
  assert.equal(scan.billDate, '');
  assert.equal(scan.dueDate, '');
  assert.deepEqual([scan.periodStart, scan.periodEnd], ['', ''], 'a period that ends before it starts says nothing');
  assert.equal(scan.totalAmount, null);
  assert.equal(scan.gstRate, null);
  assert.equal(scan.gstType, '');
  assert.equal(scan.arrears, null);
  assert.deepEqual(scan.unclear, ['billNumber'], 'only fields that were filled can be hard to read');
});

test('GST as large as the bill, and one GSTIN on both sides, are misreadings', () => {
  assert.equal(sanitizeBillScan(answer({ gstAmount: '35400' })).gstAmount, null);
  const both = sanitizeBillScan(answer({ buyerGstin: VENDOR }));
  assert.deepEqual([both.vendorGstin, both.buyerGstin], ['', '']);
});

test('something that is not a bill gives nothing, whatever else was answered', () => {
  const scan = sanitizeBillScan(answer({ isBill: false }));
  assert.equal(scan.isBill, false);
  assert.equal(billScanFound(scan), 0);
  assert.equal(billScanFound(sanitizeBillScan(null)), 0);
});

test('a sub-head is taken only from the list that was sent', () => {
  assert.equal(sanitizeBillScan(answer({ subHead: 'electricity' }), ['Electricity', 'Rent']).subHead, 'Electricity');
  assert.equal(sanitizeBillScan(answer({ subHead: 'Power' }), ['Electricity', 'Rent']).subHead, '');
  assert.match(billScanInstruction({ today: '2026-12-26', subHeads: ['Rent', ' Rent ', ''] }), /Sub-heads of account: Rent$/);
});

test('only a real PDF or photo is read', () => {
  assert.equal(billScanTypeOf('bill.PDF', ''), 'application/pdf');
  assert.equal(billScanTypeOf('bill.pdf', 'text/html'), null);
  assert.equal(billFileProblem({ name: 'bill.docx', type: '', size: 10 }), 'Only a PDF or a photo (JPG, PNG or WebP) can be read.');
  assert.match(billFileProblem({ name: 'bill.pdf', type: 'application/pdf', size: 11 * 1024 * 1024 }), /too large/);
  assert.equal(billFileProblem({ name: 'bill.jpg', type: 'image/jpeg', size: 500 }), null);
  assert.equal(billBytesMatch('application/pdf', new TextEncoder().encode('%PDF-1.7')), true);
  assert.equal(billBytesMatch('application/pdf', new TextEncoder().encode('MZ program')), false);
  assert.equal(billBytesMatch('image/webp', new TextEncoder().encode('RIFF0000WEBP')), true);
});

test('names and numbers are compared as registers write them', () => {
  assert.equal(partyOnRecord('M/s. Bharti Airtel Ltd', ['BHARTI AIRTEL LIMITED', 'AIRTEL PAYMENTS']), 'BHARTI AIRTEL LIMITED');
  assert.equal(partyOnRecord('Sample Traders', ['SAMPLE TRADERS PVT LTD', 'SAMPLE TRADERS LLP']), undefined, 'two that fit is no answer');
  assert.equal(couldBeSameParty('Airtel', 'Bharti Airtel Limited'), true);
  assert.equal(couldBeSameParty('TPCODL', 'TP Central Odisha Distribution Limited'), true);
  assert.equal(couldBeSameParty('Bharat Sanchar Nigam Ltd', 'BSNL'), true);
  assert.equal(couldBeSameParty('Eastern Sample Electricity', 'Fibre Sample Broadband'), false, 'one common word is not enough');
  assert.equal(couldBeSameParty('Reliance Jio Infocomm Ltd', 'Jio'), true);
  assert.equal(couldBeSameParty('Sample Telecom', 'Eastern Electricity'), false);
  assert.equal(sameAccount('00-4006', 'ACC004006'), true);
  assert.equal(sameAccount('4006', '5117'), false);
});

test('a bill fills untouched boxes, keeps typing, and never mixes with the last bill', () => {
  const start = { number: '', amount: '100', date: '' };
  const first = fillFromBill({ number: '', amount: '100', date: '2026-01-01' }, start, { number: 'A1', amount: '250', date: '2026-02-02' });
  assert.deepEqual(first, { values: { number: 'A1', amount: '250', date: '2026-01-01' }, filled: ['number', 'amount'], kept: ['date'] });
  const last = { number: 'A1', amount: '250' };
  const second = fillFromBill({ ...first.values, amount: '260' }, start, { amount: '900' }, last);
  assert.deepEqual(second.values, { number: '', amount: '260', date: '2026-01-01' }, 'the first bill’s number goes; the corrected amount stays');
  assert.deepEqual(second.kept, ['amount']);
});
