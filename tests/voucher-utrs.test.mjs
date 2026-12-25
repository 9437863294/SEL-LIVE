// node --experimental-strip-types --import ./tests/helpers/server-module-hooks.mjs --test tests/voucher-utrs.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { FakeFirestore } from './helpers/fake-firestore.mjs';
import { saveVoucherUtrs } from '../src/app/api/bank-balance/voucher-utrs/save.ts';

const actor = { userId: 'u1', userName: 'Cashier' };
const line = (id, extra = {}) => ({ lineId: id, partyName: id.toUpperCase(), description: 'Bill', amount: 100, expenseId: `d-${id}`, utrNumber: '', ...extra });
const seeded = (extra = {}) => {
  const db = new FakeFirestore();
  db.seed('bankPayments', 'v1', { voucherNo: 'BP/2026-27/0007', mode: 'NEFT', status: 'Cleared', accountId: 'a1', instrumentDate: '2026-12-20', total: 200, lines: [line('one'), line('two', { utrNumber: 'OLD1' })], ...extra });
  db.seed('bankExpenses', 'd-one', { bankPaymentId: 'v1', amount: 100, accountId: 'a1', utrNumber: '' });
  db.seed('bankExpenses', 'd-two', { bankPaymentId: 'v1', amount: 100, accountId: 'a1', utrNumber: 'OLD1' });
  return db;
};
const logs = (db) => [...db._store.keys()].filter((key) => key.startsWith('userLogs/')).map((key) => db._store.get(key));

test('writes the voucher line, its bank entry and one activity record, and nothing but the UTR', async () => {
  const db = seeded();
  const before = db.read('bankPayments', 'v1');
  const result = await saveVoucherUtrs(db, actor, 'v1', [{ lineId: 'one', utrNumber: ' sbin 526 001 ', amount: 9999 }, { lineId: 'two', utrNumber: 'OLD1' }]);
  assert.deepEqual(result, { voucherNo: 'BP/2026-27/0007', saved: 1 });
  const after = db.read('bankPayments', 'v1');
  assert.equal(after.lines[0].utrNumber, 'SBIN526001');
  assert.deepEqual({ ...after, lines: [{ ...after.lines[0], utrNumber: '' }, after.lines[1]] }, before);
  assert.deepEqual(db.read('bankExpenses', 'd-one'), { bankPaymentId: 'v1', amount: 100, accountId: 'a1', utrNumber: 'SBIN526001' });
  assert.equal(db.read('bankExpenses', 'd-two').utrNumber, 'OLD1');
  const [log, ...more] = logs(db);
  assert.equal(more.length, 0);
  assert.equal(log.recordId, 'v1');
  assert.deepEqual(log.details.changes, { utrNumber: { from: 'ONE: none', to: 'ONE: SBIN526001' } });
});

test('a missing or foreign bank entry stops the whole save', async () => {
  for (const change of [(db) => db._store.delete('bankExpenses/d-one'), (db) => db.seed('bankExpenses', 'd-one', { bankPaymentId: 'other' })]) {
    const db = seeded();
    change(db);
    await assert.rejects(saveVoucherUtrs(db, actor, 'v1', [{ lineId: 'two', utrNumber: 'NEW22' }, { lineId: 'one', utrNumber: 'NEW11' }]), /ONE is missing/);
    assert.equal(db.read('bankPayments', 'v1').lines[1].utrNumber, 'OLD1');
    assert.equal(logs(db).length, 0);
  }
});

test('refused for a cancelled voucher, a cheque, and a voucher that is gone', async () => {
  const wanted = [{ lineId: 'one', utrNumber: 'NEW11' }];
  await assert.rejects(saveVoucherUtrs(seeded({ status: 'Cancelled' }), actor, 'v1', wanted), /cancelled/);
  await assert.rejects(saveVoucherUtrs(seeded({ mode: 'Cheque' }), actor, 'v1', wanted), /no UTR number/);
  await assert.rejects(saveVoucherUtrs(seeded(), actor, 'v9', wanted), /no longer exists/);
});
