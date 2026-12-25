import test from 'node:test';
import assert from 'node:assert/strict';
import { buildLedger } from '../src/lib/bank-balance-ledger.ts';
import { buildStatement, projectedNote } from '../src/lib/bank-balance-statement.ts';

const at = (day) => new Date(`${day}T10:00:00`);
let n = 0;
const txn = (day, type, amount, extra = {}) => ({ id: `t${(n += 1)}`, accountId: 'ca', date: at(day), type, amount, ...extra });
const ca = { id: 'ca', accountType: 'Current Account', openingBalance: 1000, openingDate: '2026-04-01' };
const today = at('2026-11-10');

const ledger = buildLedger(ca, [
  txn('2026-03-20', 'Credit', 999),
  txn('2026-10-05', 'Credit', 500, { description: 'RA bill 4' }),
  txn('2026-11-02', 'Debit', 200, { voucherNo: 'BP/2026-27/0007', bankPaymentId: 'v7', paymentRefNo: '000123', paymentMethod: 'Cheque', utrNumber: 'UTR1' }),
  txn('2026-11-04', 'Debit', 100, { isContra: true }),
  txn('2026-11-20', 'Debit', 300),
]);

test('buildStatement opens on the day before’s balance and runs to the closing one', () => {
  const s = buildStatement(ledger, at('2026-11-01'), at('2026-11-10'), today);
  assert.equal(s.opening, 1500);
  assert.equal(s.startsAtOpening, false);
  assert.deepEqual(s.rows.map((row) => row.figure), [1300, 1200]);
  assert.equal(s.closing, 1200);
  assert.deepEqual([s.totals.payments, s.totals.transfersOut, s.totals.debit, s.totals.credit], [200, 100, 300, 0]);
  // Opening + credits − debits is the closing figure, as an auditor checks it.
  assert.equal(s.opening + s.totals.credit - s.totals.debit, s.closing);
  assert.equal(s.rows[1].description, 'Internal transfer');
  assert.equal(s.rows[0].voucherNo, 'BP/2026-27/0007');
  assert.equal(projectedNote(s, 'balance'), null);
});

test('buildStatement from before the opening date opens on the opening figure', () => {
  const s = buildStatement(ledger, at('2026-01-01'), at('2026-10-31'), today);
  assert.equal(s.startsAtOpening, true);
  assert.equal(s.opening, 1000);
  assert.equal(s.openingDay.getMonth(), 3);
  // The entry dated before the opening date is already inside the opening figure.
  assert.deepEqual([s.rows.length, s.closing], [1, 1500]);
});

test('a range past today counts what is post-dated and says the closing figure is projected', () => {
  const s = buildStatement(ledger, at('2026-11-01'), at('2026-11-30'), today);
  assert.deepEqual(s.postDated, { count: 1, amount: 300 });
  assert.equal(s.closing, 900);
  assert.match(projectedNote(s, 'balance'), /1 post-dated entry of ₹300\.00 is included, so the closing balance is projected/);
  assert.match(projectedNote(buildStatement(ledger, at('2026-11-15'), at('2026-11-30'), today), 'balance'), /opening and closing balance are projected/);
});
