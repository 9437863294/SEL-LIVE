// node --experimental-strip-types --import ./tests/helpers/server-module-hooks.mjs --test tests/requisition-lookup.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { FakeFirestore } from './helpers/fake-firestore.mjs';
import { findRequisitions } from '../src/app/api/bank-balance/requisition-lookup/find.ts';
import { carriesRef, orderMatches, refKey, refSpellings, toLookupMatch } from '../src/lib/requisition-lookup-core.ts';

const seeded = () => {
  const db = new FakeFirestore();
  db.seed('dailyRequisitions', 'paid', {
    receptionNo: 'SEL/REC/0001', depNo: 'FIN/0001', partyName: 'ACME', status: 'Paid', netAmount: 500, paidAmount: 500,
    payments: [{ voucherNo: 'BP/1' }, { voucherNo: 'BP/1' }], description: 'secret', bankDetails: { accountNumber: '123456789' },
  });
  db.seed('dailyRequisitions', 'verify', { receptionNo: ' Sel/Rec/0002 ', depNo: 'FIN/0002', partyName: 'BETA', status: 'Received', netAmount: 900 });
  db.seed('dailyRequisitions', 'cancelled', { receptionNo: 'SEL/REC/0003', depNo: 'FIN/0004', status: 'Cancelled', netAmount: 10 });
  db.seed('dailyRequisitions', 'again', { receptionNo: 'SEL/REC/0004', depNo: 'fin/0004', status: 'Pending', netAmount: 10 });
  return db;
};

test('found by Reception No. or DEP No., whatever its case or padding', async () => {
  const results = await findRequisitions(seeded(), ['sel/rec/0001', 'FIN/0001', 'SEL/REC/0002', 'fin/0002']);
  assert.deepEqual(results.map((r) => r.matches.map((m) => m.id)), [['paid'], ['paid'], ['verify'], ['verify']]);
  assert.equal(results[0].ref, 'sel/rec/0001');
});

test('a number that is no requisition comes back with no matches', async () => {
  const [result] = await findRequisitions(seeded(), ['ELECTRICITY DEC']);
  assert.deepEqual(result, { ref: 'ELECTRICITY DEC', matches: [] });
});

test('part of a number is not a match', async () => {
  const [result] = await findRequisitions(seeded(), ['SEL/REC/000']);
  assert.deepEqual(result.matches, []);
});

test('a live requisition is found behind a cancelled one with the same DEP No., and comes first', async () => {
  const [result] = await findRequisitions(seeded(), ['FIN/0004']);
  assert.deepEqual(result.matches.map((m) => m.id), ['again', 'cancelled']);
});

test('only the agreed fields are returned', async () => {
  const [{ matches: [match] }] = await findRequisitions(seeded(), ['SEL/REC/0001']);
  assert.deepEqual(match, {
    id: 'paid', receptionNo: 'SEL/REC/0001', depNo: 'FIN/0001', partyName: 'ACME', status: 'Paid', stageLabel: 'Paid',
    net: 500, paid: 500, balance: 0, voucherNos: ['BP/1'],
  });
});

test('keys, spellings and order', () => {
  assert.equal(refKey('  sel / rec  1 '), 'SEL / REC 1');
  assert.deepEqual(refSpellings(' Ab/1 '), ['Ab/1', 'AB/1', 'ab/1']);
  assert.equal(carriesRef({ receptionNo: '', depNo: undefined }, ''), false);
  assert.equal(toLookupMatch({ id: 'x' }).status, 'Pending');
  const m = (id, status, paid) => ({ ...toLookupMatch({ id, status, receptionNo: id }), paid });
  assert.deepEqual(orderMatches([m('c', 'Cancelled', 0), m('b', 'Pending', 0), m('a', 'Partially Paid', 5)]).map((x) => x.id), ['a', 'b', 'c']);
});
