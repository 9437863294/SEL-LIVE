import test from 'node:test';
import assert from 'node:assert/strict';
import { buildLedgers } from '../src/lib/bank-balance-ledger.ts';
import { flowBetween } from '../src/lib/bank-balance-dashboard.ts';
import { NO_DEPARTMENT, departmentPayments, paymentsBehind } from '../src/lib/bank-balance-departments.ts';

const at = (day) => new Date(`${day}T10:00:00`);
let n = 0;
const debit = (day, amount, extra = {}) => ({ id: `p${(n += 1)}`, accountId: 'ca', date: at(day), type: 'Debit', amount, ...extra });
const ca = { id: 'ca', accountType: 'Current Account', openingBalance: 0, openingDate: '2026-04-01' };
const cc = { id: 'cc', accountType: 'Cash Credit', openingUtilization: 0, openingDate: '2026-04-01' };
const stores = { departmentId: 'd1', departmentName: 'Stores' };

const txns = [
  debit('2026-10-05', 100, stores),
  debit('2026-12-02', 50, { departmentId: 'd1', departmentName: 'Stores & Purchase' }),
  // An id with no stored name takes today's name.
  debit('2026-12-03', 400, { departmentId: 'd2', accountId: 'cc' }),
  debit('2026-12-04', 25, { departmentId: 'gone' }),
  // Before departments were kept, and a bank charge.
  debit('2026-10-20', 900),
  debit('2026-12-10', 7.5, { entryKind: 'bankCharge', departmentId: '' }),
  // Not spending, not paid yet, already in the opening figure, out of range, money in.
  debit('2026-12-05', 5000, { isContra: true }),
  debit('2026-12-28', 300, stores),
  debit('2026-03-30', 80, stores),
  debit('2026-09-30', 60, stores),
  { ...debit('2026-12-06', 10, stores), type: 'Credit' },
];
const ledgers = [...buildLedgers([ca, cc], txns).values()];
const options = { from: at('2026-10-01'), to: at('2026-12-31'), today: at('2026-12-24'), names: new Map([['d1', 'Old list name'], ['d2', 'Accounts']]) };
const report = departmentPayments(ledgers, options);

test('groups payments by department id and month, "Not recorded" as its own last row', () => {
  assert.deepEqual(report.months, ['2026-10', '2026-11', '2026-12']);
  assert.deepEqual(
    report.rows.map((row) => [row.name, row.months['2026-10'].amount, row.months['2026-11'].amount, row.months['2026-12'].amount, row.total.amount, row.total.count]),
    [
      ['Accounts', 0, 0, 400, 400, 1],
      // Renamed since: one row, under the name on its latest payment.
      ['Stores & Purchase', 100, 0, 50, 150, 2],
      ['Name not available', 0, 0, 25, 25, 1],
      ['Not recorded', 900, 0, 7.5, 907.5, 2],
    ],
  );
});

test('transfers and post-dated cheques are not spending; the total is the ledger’s payments', () => {
  assert.deepEqual(report.total, { amount: 1482.5, count: 6 });
  assert.deepEqual(report.datedAhead, { amount: 300, count: 1 });
  const flow = flowBetween(ledgers, options.from, options.today);
  assert.equal(report.total.amount, flow.payments);
  assert.equal(report.total.count, flow.paymentCount);
  const across = report.rows.reduce((sum, row) => sum + row.total.amount, 0);
  const down = report.months.reduce((sum, month) => sum + report.monthTotals[month].amount, 0);
  assert.deepEqual([across, down], [report.total.amount, report.total.amount]);
});

test('paymentsBehind lists exactly the payments of a figure', () => {
  const sum = (list) => list.reduce((total, p) => total + p.amount, 0);
  for (const row of report.rows) {
    assert.equal(sum(paymentsBehind(report.payments, { departmentId: row.departmentId })), row.total.amount);
    for (const month of report.months) {
      const behind = paymentsBehind(report.payments, { departmentId: row.departmentId, month });
      assert.deepEqual([sum(behind), behind.length], [row.months[month].amount, row.months[month].count]);
    }
  }
  assert.equal(paymentsBehind(report.payments, { departmentId: NO_DEPARTMENT }).length, 2);
  assert.equal(paymentsBehind(report.payments, { month: '2026-12' }).length, 4);
  assert.equal(paymentsBehind(report.payments, {}).length, 6);
});

test('the months start at the first payment of the range, and a gap after it stays', () => {
  const fy = departmentPayments(ledgers.filter((ledger) => ledger.account.id === 'ca'), { ...options, from: at('2026-04-01') });
  assert.deepEqual(fy.months, ['2026-09', '2026-10', '2026-11', '2026-12']);
  assert.deepEqual(fy.range, { first: '2026-04', last: '2026-12' });
  assert.deepEqual(Object.keys(fy.monthTotals), fy.months);
  const none = departmentPayments(ledgers, { ...options, from: at('2026-11-01'), to: at('2026-11-30') });
  assert.deepEqual([none.months, none.range], [[], { first: '2026-11', last: '2026-11' }]);
});

test('a range that starts after today has no months and no payments', () => {
  const later = departmentPayments(ledgers, { from: at('2027-01-01'), to: at('2027-01-31'), today: options.today });
  assert.deepEqual([later.months, later.rows, later.total], [[], [], { amount: 0, count: 0 }]);
  assert.equal(later.range, null);
});
