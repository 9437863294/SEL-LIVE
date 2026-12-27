import test from 'node:test';
import assert from 'node:assert/strict';

import {
  allocateOldestFirst,
  documentName,
  filedYear,
  groupAmount,
  isFinancialYear,
  missingText,
  parseAmount,
  setOffAgainst,
  settlesWithoutMoney,
  typedAmount,
  usualDeductionTypes,
} from '../src/lib/bill-tracking/form-helpers.ts';
import { DEFAULT_DEDUCTION_TYPES } from '../src/lib/bill-tracking/defaults.ts';

test('an amount is read as people type it', () => {
  assert.equal(parseAmount('5,00,000'), 500000);
  assert.equal(parseAmount('₹ 5,00,000.50'), 500000.5);
  assert.equal(parseAmount('5,00,000/-'), 500000);
  assert.equal(parseAmount('−1,200'), -1200, 'a typographic minus counts');
  assert.equal(parseAmount('-₹1,200'), -1200);
  assert.equal(parseAmount('.5'), 0.5);
  assert.equal(parseAmount('2.'), 2, 'on the way to 2.5');
  for (const text of ['', '   ', '-', 'abc', '12abc', '1.2.3']) assert.equal(parseAmount(text), null, JSON.stringify(text));
  assert.equal(typedAmount('12abc'), 0);
});

test('an amount reads back in lakhs and crores', () => {
  assert.equal(groupAmount('10470000'), '1,04,70,000');
  assert.equal(groupAmount('5,00,000'), '5,00,000');
  assert.equal(groupAmount('-1234.5'), '-1,234.50');
  assert.equal(groupAmount('-0.25'), '-0.25', 'the sign survives a whole part of zero');
  assert.equal(groupAmount('0'), '0');
  assert.equal(groupAmount('007.'), '7');
  assert.equal(groupAmount(''), '');
  assert.equal(groupAmount('12abc'), '12abc', 'what cannot be read stays as typed');
  assert.equal(parseAmount(groupAmount('123456789.75')), 123456789.75);
});

const invoice = { transactionType: 'invoice', isRetentionBill: false, usedTypeIds: [] };
const ids = (types) => types.map((type) => type.id);

const last = [{ deductionTypeId: 'dt-ret-inv', percentage: 7.5 }, { deductionTypeId: 'dt-itds', percentage: 2 }, { deductionTypeId: 'dt-other' }];

test('same as last bill: its percentage heads at its rates, in order, those not on this bill yet', () => {
  const usual = usualDeductionTypes(DEFAULT_DEDUCTION_TYPES, invoice, last);
  assert.deepEqual(usual.map((type) => [type.id, type.defaultPercent]), [['dt-itds', 2], ['dt-ret-inv', 7.5]], 'never both retentions, nor a cess that bill did not bear');
  assert.deepEqual(ids(usualDeductionTypes(DEFAULT_DEDUCTION_TYPES, { ...invoice, usedTypeIds: ['dt-itds'] }, last)), ['dt-ret-inv']);
  assert.deepEqual(usualDeductionTypes(DEFAULT_DEDUCTION_TYPES, invoice, []), [], 'no earlier bill, nothing offered');
  const retired = DEFAULT_DEDUCTION_TYPES.map((type) => ({ ...type, active: type.id !== 'dt-itds' }));
  assert.deepEqual(ids(usualDeductionTypes(retired, invoice, last)), ['dt-ret-inv']);
});

test('same as last bill: no retention on a retention bill, nothing on a credit note', () => {
  assert.deepEqual(ids(usualDeductionTypes(DEFAULT_DEDUCTION_TYPES, { ...invoice, isRetentionBill: true }, last)), ['dt-itds']);
  assert.deepEqual(usualDeductionTypes(DEFAULT_DEDUCTION_TYPES, { ...invoice, transactionType: 'credit_note' }, last), []);
});

test('the document’s name and what the form lacks, in words', () => {
  assert.equal(documentName('invoice', false), 'bill');
  assert.equal(documentName('advance', false), 'bill');
  assert.equal(documentName('invoice', true), 'retention bill', 'its sub category makes it one');
  assert.equal(documentName('credit_note', false), 'credit note');
  assert.equal(documentName('debit_note', false), 'debit note');
  assert.equal(missingText([], []), null);
  assert.equal(missingText(['project', 'sub category'], []), 'Choose the project and sub category.');
  assert.equal(missingText(['project', 'main category', 'sub category'], ['taxable amount']), 'Choose the project, main category and sub category, and enter the taxable amount.');
  assert.equal(missingText([], ['bill date']), 'Enter the bill date.');
});

test('a bill filed under another year stays there until someone moves it', () => {
  assert.ok(isFinancialYear('2026-27'));
  assert.ok(isFinancialYear('2099-00'));
  for (const text of ['2026', '2026-28', '26-27', '2026-27 ']) assert.equal(isFinancialYear(text), false, text);

  // A new bill: the date decides, a typed year is sent.
  assert.deepEqual(filedYear(null, '2026-04-10'), { send: undefined, year: '2026-27', shown: '' });
  assert.deepEqual(filedYear('2025-26', '2026-04-10'), { send: '2025-26', year: '2025-26', shown: '2025-26' });
  assert.deepEqual(filedYear('', '2026-04-10'), { send: undefined, year: '2026-27', shown: '' });

  // One an approver filed elsewhere: kept and shown, not sent.
  const filed = { billDate: '2026-04-10', financialYear: '2025-26' };
  assert.deepEqual(filedYear(null, '2026-04-10', filed), { send: undefined, year: '2025-26', shown: '2025-26' });
  // Cleared: the year of the bill date has to be named, or the server keeps the filed one.
  assert.deepEqual(filedYear('', '2026-04-10', filed), { send: '2026-27', year: '2026-27', shown: '' });
  // A new bill date sets the year afresh.
  assert.deepEqual(filedYear(null, '2026-05-01', filed), { send: undefined, year: '2026-27', shown: '' });
  assert.deepEqual(filedYear(null, '', filed), { send: undefined, year: '', shown: '' });
});

const bill = (id, billDate, outstandingAmount, transactionType = 'invoice') => ({ id, billDate, outstandingAmount, transactionType });
const line = (entry, amount = '0') => ({ bill: entry, amount });
const shares = (lines) => lines.map((entry) => [entry.bill.id, typedAmount(entry.amount)]);

test('a receipt fills the oldest bills first and drops those it does not reach', () => {
  const lines = [line(bill('new', '2026-09-01', 800)), line(bill('old', '2026-07-01', 1000)), line(bill('mid', '2026-08-01', 500))];
  assert.deepEqual(shares(allocateOldestFirst(lines, 1200)), [['old', 1000], ['mid', 200]]);
  // The same input gives the same answer, however often React asks for it.
  assert.deepEqual(shares(allocateOldestFirst(lines, 1200)), [['old', 1000], ['mid', 200]]);
  assert.deepEqual(shares(lines), [['new', 0], ['old', 0], ['mid', 0]], 'the lines given are left alone');
});

test('oldest first keeps the credit notes set off, and shares what they free', () => {
  const lines = [line(bill('a', '2026-07-01', 1000)), line(bill('cn', '2026-07-15', -300, 'credit_note'), '-300'), line(bill('b', '2026-08-01', 500))];
  assert.deepEqual(shares(allocateOldestFirst(lines, 900)), [['a', 1000], ['cn', -300], ['b', 200]]);
});

test('credit notes settle an invoice oldest first, up to what is open on it', () => {
  const notes = [bill('late', '2026-09-01', -600, 'credit_note'), bill('early', '2026-08-01', -700, 'credit_note')];
  assert.deepEqual(setOffAgainst(1000, notes).map((entry) => [entry.bill.id, entry.amount]), [['early', -700], ['late', -300]]);
  assert.deepEqual(setOffAgainst(700, notes).map((entry) => [entry.bill.id, entry.amount]), [['early', -700]], 'a note not needed is left out');
});

test('a receipt of ₹0 settles only when the notes cover the bills exactly', () => {
  assert.equal(settlesWithoutMoney(0, [1000, -700, -300]), true);
  assert.equal(settlesWithoutMoney(0, [0.3, -0.1, -0.2]), true, 'to the paisa');
  assert.equal(settlesWithoutMoney(0, [1000, -999]), false);
  assert.equal(settlesWithoutMoney(5, [1000, -1000]), false);
  assert.equal(settlesWithoutMoney(0, []), false);
});
