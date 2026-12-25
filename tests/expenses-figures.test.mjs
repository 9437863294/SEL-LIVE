import assert from 'node:assert/strict';
import test from 'node:test';

import {
  AGE_BANDS,
  ageingFigures,
  figureRow,
  foldHeads,
  monthlyFigures,
  periodStart,
  registerFigures,
  withEveryDepartment,
} from '../src/lib/expenses-figures.ts';
import { MONEY_COLUMNS, excelDate, registerSheet, registerValue, storedDate } from '../src/lib/expenses-register.ts';
import { findDuplicateBills, invoiceKey } from '../src/lib/expenses-duplicate-bill.ts';
import { EXPENSE_REGISTER_COLUMNS, OPTIONAL_COLUMNS, resolveColumnSettings, resolveExpensesSettings } from '../src/lib/expenses-settings.ts';

const NOW = new Date(2026, 11, 24, 10, 0); // Thursday 24 Dec 2026
const names = {
  projects: new Map([['p1', 'Kharagpur 400kV']]),
  departments: new Map([['it', 'Information Technology'], ['fin', 'Finance']]),
};
const at = (month, day) => new Date(2026, month - 1, day, 9, 0).toISOString();
const row = (expense, requisition) =>
  figureRow({ departmentId: 'it', projectId: 'p1', headOfAccount: 'Travel', amount: 1000, createdAt: at(12, 22), ...expense }, requisition, names);

/* ── rows ────────────────────────────────────────────────────────────────── */

test('a renamed department is one department, by its name today', () => {
  const rows = [row({ generatedByDepartment: 'IT' }), row({ generatedByDepartment: 'Information Technology' })];
  const { departments } = registerFigures(rows);
  assert.equal(departments.length, 1);
  assert.equal(departments[0].name, 'Information Technology');
  assert.equal(departments[0].count, 2);
});

test('a department that no longer exists keeps the name recorded on the request', () => {
  assert.equal(row({ departmentId: 'gone', generatedByDepartment: 'Stores' }).department, 'Stores');
  assert.equal(row({ departmentId: 'gone', generatedByDepartment: ' ' }).department, 'Unassigned');
});

/* ── figures ─────────────────────────────────────────────────────────────── */

const mixed = [
  row({ amount: 1000 }), // not received
  row({ amount: '2000.50' }, { status: 'Verified', netAmount: 2360.5 }), // in workflow
  row({ amount: 3000, departmentId: 'fin' }, { status: 'Received for Payment', netAmount: 2900 }),
  row({ amount: 4000, headOfAccount: '' }, { status: 'Partially Paid', netAmount: 4000, paidAmount: 1500 }),
  row({ amount: 5000 }, { status: 'Paid', netAmount: 4900, paidAmount: 4900 }),
  row({ amount: 6000 }, { status: 'Cancelled', netAmount: 6000 }),
];

test('the figures: raised, not received, awaiting payment, paid and still to pay', () => {
  const figures = registerFigures(mixed);
  assert.deepEqual(figures.raised, { count: 6, amount: 21000.5 });
  assert.equal(figures.largest, 6000);
  assert.deepEqual(figures.notReceived, { count: 1, amount: 1000 });
  assert.deepEqual(figures.awaitingPayment, { count: 1, amount: 2900 }, 'what is due, after deductions');
  assert.deepEqual(figures.paid, { count: 1, amount: 6400 }, 'part payments count; only full ones are "paid"');
  assert.deepEqual(figures.unpaid, { count: 4, amount: 8760.5 }, '1000 + 2360.50 + 2900 + 2500');
});

test('department and head totals each add back to what was raised', () => {
  const figures = registerFigures(mixed);
  const sum = list => list.reduce((total, entry) => total + entry.amount, 0);
  assert.equal(sum(figures.departments), figures.raised.amount);
  assert.equal(sum(figures.heads), figures.raised.amount);
  assert.equal(sum(Object.values(figures.stages)), figures.raised.amount);
  assert.equal(figures.departments.reduce((total, entry) => total + entry.due, 0), figures.unpaid.amount);
  assert.ok(figures.heads.some(head => head.name === 'No head of A/c'));
});

test('folding the heads loses no money', () => {
  const heads = Array.from({ length: 9 }, (_, i) => ({ name: `H${i}`, amount: 100 - i }));
  const folded = foldHeads(heads);
  assert.equal(folded.length, 6);
  assert.equal(folded[5].name, '4 other heads');
  assert.equal(folded.reduce((t, h) => t + h.amount, 0), heads.reduce((t, h) => t + h.amount, 0));
  assert.equal(foldHeads(heads.slice(0, 6)).length, 6);
});

test('a department with no requests is still listed, so its register can be opened', () => {
  const listed = withEveryDepartment(registerFigures(mixed).departments, [
    { id: 'it', name: 'Information Technology' },
    { id: 'hr', name: 'Human Resources' },
  ]);
  assert.deepEqual(listed.map(entry => entry.name), ['Information Technology', 'Finance', 'Human Resources']);
  assert.deepEqual(listed[2], { departmentId: 'hr', name: 'Human Resources', count: 0, amount: 0, due: 0 });
});

test('a week starts on Monday and a month on its first day', () => {
  assert.equal(periodStart('week', NOW), new Date(2026, 11, 21).getTime());
  assert.equal(periodStart('week', new Date(2026, 11, 27, 23)), new Date(2026, 11, 21).getTime(), 'Sunday closes the week');
  assert.equal(periodStart('month', NOW), new Date(2026, 11, 1).getTime());
  assert.equal(periodStart('all', NOW), 0);
});

test('months run to this one, the quiet ones included, and paid follows the month raised', () => {
  const months = monthlyFigures(
    [
      row({ createdAt: at(12, 1), amount: 500 }),
      row({ createdAt: at(10, 31), amount: 700 }, { status: 'Paid', netAmount: 690, paidAmount: 690 }),
      row({ createdAt: at(10, 5), amount: 900 }, { status: 'Cancelled', netAmount: 900 }),
      row({ createdAt: new Date(2025, 0, 5).toISOString(), amount: 9999 }),
      row({ createdAt: '' }),
    ],
    NOW,
    12,
  );
  assert.equal(months.length, 12);
  assert.equal(months[0].label, 'Jan 26');
  assert.equal(months[11].label, 'Dec');
  assert.deepEqual(months[11].raised, { count: 1, amount: 500 });
  assert.deepEqual(months[9].raised, { count: 1, amount: 700 });
  assert.equal(months[9].paid, 690);
  assert.deepEqual(months[10].raised, { count: 0, amount: 0 });
});

test('ageing holds every unpaid request once, and what is still to pay on it', () => {
  const rows = [
    row({ createdAt: at(12, 24), amount: 1 }),
    row({ createdAt: at(12, 17), amount: 2 }),
    row({ createdAt: at(12, 16), amount: 4 }),
    row({ createdAt: at(11, 24), amount: 8 }),
    row({ createdAt: at(11, 23), amount: 16 }),
    row({ createdAt: at(1, 1), amount: 32 }, { status: 'Partially Paid', netAmount: 32, paidAmount: 12 }),
    row({ createdAt: 'nonsense', amount: 64 }),
    ...mixed.slice(4),
  ];
  const bands = ageingFigures(rows, NOW);
  assert.deepEqual(bands.map(band => [band.label, band.count, band.amount]), [
    ['0–7 days', 2, 3],
    ['8–15 days', 1, 4],
    ['16–30 days', 1, 8],
    ['31–60 days', 1, 16],
    ['Over 60 days', 1, 20],
    ['No date', 1, 64],
  ]);
  assert.equal(ageingFigures([], NOW).length, AGE_BANDS.length, 'no "No date" band unless something is in it');
});

/* ── the registers' columns ──────────────────────────────────────────────── */

const entry = {
  expense: {
    requestNo: 'SEL/EXP/IT/2026-27/0004',
    createdAt: new Date(2026, 11, 22, 9, 5).toISOString(),
    amount: '1500.50',
    partyName: 'RAMESH TRADERS',
    generatedByUser: 'A. Person',
    statutory: { invoiceNo: 'INV-7', gstAmount: 270, tdsAmount: 0, netPayable: 1770.5 },
  },
  project: 'Kharagpur 400kV',
  department: 'Information Technology',
  requisition: { receptionNo: 'R-9', status: 'Partially Paid', netAmount: 1770.5, paidAmount: 1000, date: '2026-12-23' },
};

test('every register column has a value, and money is a number', () => {
  for (const column of EXPENSE_REGISTER_COLUMNS) {
    assert.doesNotThrow(() => registerValue(column, entry));
    if (MONEY_COLUMNS.includes(column)) assert.equal(typeof registerValue(column, entry), 'number', column);
  }
  assert.equal(registerValue('Paid', entry), 1000);
  assert.equal(registerValue('Balance', entry), 770.5);
  assert.equal(registerValue('TDS', entry), 0, 'a recorded nil is nil, not blank');
  assert.equal(registerValue('Net payable', entry), 1770.5);
  assert.equal(registerValue('Reception No', entry), 'R-9');
});

test('what is not known is blank, never nil', () => {
  const bare = { expense: { amount: 10 }, project: 'X' };
  for (const column of ['Paid', 'GST', 'TDS', 'Net payable', 'Invoice no', 'Raised by']) {
    assert.equal(registerValue(column, bare), null, column);
  }
  for (const column of ['Stage', 'Paid', 'Balance']) assert.equal(registerValue(column, entry, true), null, column);
  assert.equal(registerValue('Stage', bare), 'Not received');
  assert.equal(registerValue('Balance', bare), 10, 'all of it is still to pay, as the figure above the register says');
});

test('a calendar day stays that day, and Excel is given the local clock', () => {
  assert.equal(storedDate('2026-12-23').getDate(), 23);
  assert.equal(storedDate('soon'), null);
  assert.equal(excelDate(new Date(2026, 11, 22, 9, 5)).toISOString(), '2026-12-22T09:05:00.000Z');
});

test('a sheet holds the columns shown, in the order shown', () => {
  const sheet = registerSheet(['Request No', 'Amount', 'Timestamp', 'Balance'], [entry]);
  assert.deepEqual(sheet.columns.map(column => column.header), ['Request No', 'Amount (₹)', 'Timestamp', 'Balance (₹)']);
  assert.equal(sheet.rows[0].Amount, 1500.5);
  assert.ok(sheet.rows[0].Timestamp instanceof Date);
  assert.ok(sheet.columns[1].numFmt);
});

test('Stage, Paid and Balance ship straight after Amount, and the extra columns ship hidden', () => {
  const columns = [...EXPENSE_REGISTER_COLUMNS];
  const amount = columns.indexOf('Amount');
  assert.deepEqual(columns.slice(amount + 1, amount + 4), ['Stage', 'Paid', 'Balance']);
  const { registers } = resolveExpensesSettings(undefined);
  for (const register of [registers.all, registers.department]) {
    for (const key of OPTIONAL_COLUMNS) assert.equal(register.find(column => column.key === key).visible, false, key);
  }
});

test('a saved layout keeps its order, with Paid / Balance as its two columns in the same place', () => {
  const saved = [
    { key: 'Request No', visible: true },
    { key: 'Paid / Balance', visible: false },
    { key: 'Amount', visible: true },
    { key: 'Stage', visible: true },
  ];
  const resolved = resolveColumnSettings(saved);
  assert.deepEqual(resolved.slice(0, 5), [
    { key: 'Request No', visible: true },
    { key: 'Paid', visible: false },
    { key: 'Balance', visible: false },
    { key: 'Amount', visible: true },
    { key: 'Stage', visible: true },
  ]);
  assert.equal(resolved.find(column => column.key === 'GST').visible, false, 'a new optional column is not switched on for anyone');
  assert.equal(resolved.length, EXPENSE_REGISTER_COLUMNS.length);
});

/* ── the same bill twice ─────────────────────────────────────────────────── */

const bills = [
  { id: 'a', requestNo: 'A', partyName: 'Ramesh Traders', createdAt: at(11, 1), statutory: { invoiceNo: 'INV-042/26-27', gstNo: '' } },
  { id: 'b', requestNo: 'B', partyName: 'RAMESH TRADERS HYD', createdAt: at(12, 1), statutory: { invoiceNo: 'inv 042 26 27', gstNo: '36AABCU9603R1ZX' } },
  { id: 'c', requestNo: 'C', partyName: 'Other Co', createdAt: at(12, 2), statutory: { invoiceNo: 'INV-042/26-27' } },
  { id: 'd', requestNo: 'D', partyName: 'Ramesh Traders', createdAt: at(12, 3) },
];

test('the same invoice number from the same party or GSTIN is found, however it was typed', () => {
  assert.equal(invoiceKey(' inv-042/26-27 '), 'INV0422627');
  const found = findDuplicateBills(bills, { partyName: ' ramesh  traders', invoiceNo: 'INV 042/26-27', gstNo: '36aabcu9603r1zx' });
  assert.deepEqual(found.map(match => [match.request.id, match.sameBy]), [['b', 'gstin'], ['a', 'party']], 'newest first');
});

test('another supplier with the same number, the request itself and a cancelled one do not count', () => {
  assert.deepEqual(findDuplicateBills(bills, { partyName: 'Third Co', invoiceNo: 'INV-042/26-27' }), []);
  assert.deepEqual(findDuplicateBills(bills, { id: 'a', partyName: 'Ramesh Traders', invoiceNo: 'INV-042/26-27' }), []);
  assert.deepEqual(findDuplicateBills(bills, { partyName: 'Ramesh Traders', invoiceNo: 'INV-042/26-27' }, request => request.id === 'a'), []);
  assert.deepEqual(findDuplicateBills(bills, { partyName: 'Ramesh Traders', invoiceNo: ' - ' }), [], 'no invoice number, nothing to compare');
});

test('the check ships as a warning, and an unknown value falls back to it', () => {
  assert.equal(resolveExpensesSettings(undefined).data.duplicateBillCheck, 'warn');
  assert.equal(resolveExpensesSettings({ data: { duplicateBillCheck: 'loud' } }).data.duplicateBillCheck, 'warn');
  assert.equal(resolveExpensesSettings({ data: { duplicateBillCheck: 'stop' } }).data.duplicateBillCheck, 'stop');
});
