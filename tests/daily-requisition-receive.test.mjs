import test from 'node:test';
import assert from 'node:assert/strict';
import {
  compareRequestNos,
  orderForReception,
  planReception,
  receiveProblem,
  receivedFigures,
  requestChanges,
  requestsToReceive,
  unlinkedEntries,
} from '../src/lib/daily-requisition-receive.ts';

test('DEP numbers sort by serial as a number, departments kept together', () => {
  const ordered = orderForReception([
    { requestNo: 'SEL/EXP/FIN/2026-27/0010' },
    { requestNo: 'SEL/EXP/HR/2026-27/0001' },
    { requestNo: 'SEL/EXP/FIN/2026-27/0002' },
    { requestNo: 'SEL/EXP/FIN/2026-27/0001' },
  ]).map((r) => r.requestNo);
  assert.deepEqual(ordered, [
    'SEL/EXP/FIN/2026-27/0001',
    'SEL/EXP/FIN/2026-27/0002',
    'SEL/EXP/FIN/2026-27/0010',
    'SEL/EXP/HR/2026-27/0001',
  ]);
  assert.ok(compareRequestNos('X/9', 'X/10') < 0);
});

test('the lowest DEP serial takes the first reception number, the highest the last', () => {
  const { items, nextIndex } = planReception(
    [{ requestNo: 'D/0005' }, { requestNo: 'D/0001' }, { requestNo: 'D/0003' }],
    { prefix: 'SEL/REC/', format: '2025-26/', suffix: '', startingIndex: 57 },
  );
  assert.deepEqual(
    items.map((i) => [i.request.requestNo, i.receptionNo]),
    [
      ['D/0001', 'SEL/REC/2025-26/0057'],
      ['D/0003', 'SEL/REC/2025-26/0058'],
      ['D/0005', 'SEL/REC/2025-26/0059'],
    ],
  );
  assert.equal(nextIndex, 60);
});

test('nothing picked allocates nothing', () => {
  const { items, nextIndex } = planReception([], { startingIndex: 12 });
  assert.equal(items.length, 0);
  assert.equal(nextIndex, 12);
});

/* ── one request, received once, as it stands ── */

const request = (over = {}) => ({
  requestNo: 'SEL/EXP/FIN/2026-27/0001',
  receptionNo: '',
  partyName: 'Asha Traders',
  projectId: 'p1',
  departmentId: 'd1',
  description: 'Cement',
  amount: 1000,
  ...over,
});

test('gross is the taxable value and net what is payable when GST & TDS were captured', () => {
  assert.deepEqual(receivedFigures(request({ amount: 1180, statutory: { taxableAmount: 1000, netPayable: 1160.004 } })), {
    partyName: 'Asha Traders',
    projectId: 'p1',
    departmentId: 'd1',
    description: 'Cement',
    grossAmount: 1000,
    netAmount: 1160,
  });
  assert.equal(receivedFigures(request()).netAmount, 1000);
});

test('the second person to receive a request is refused, with the number the first one got', () => {
  const seen = request();
  assert.equal(receiveProblem(seen, request()), null);
  assert.deepEqual(receiveProblem(seen, request({ receptionNo: 'SEL/REC/0070' })), { kind: 'received', receptionNo: 'SEL/REC/0070' });
  assert.deepEqual(receiveProblem(seen, null), { kind: 'gone' });
});

test('a request edited while the form was open is not received at the figures the form showed', () => {
  const seen = request();
  assert.deepEqual(receiveProblem(seen, request({ amount: 900, partyName: 'Asha Trading Co' })), {
    kind: 'changed',
    fields: ['party', 'gross amount', 'net amount'],
  });
  // The same money and party, spaced or typed differently, is no change.
  assert.deepEqual(requestChanges(seen, request({ partyName: ' Asha Traders ', amount: '1000' })), []);
  // Only the payable changed: more TDS on the same taxable value.
  assert.deepEqual(
    requestChanges(request({ statutory: { taxableAmount: 1000, netPayable: 990 } }), request({ statutory: { taxableAmount: 1000, netPayable: 900 } })),
    ['net amount'],
  );
});

test('a request whose number is already on the sheet unlinked is left out of what is to receive', () => {
  const requests = [request({ id: 'a' }), request({ id: 'b', requestNo: 'D/2' }), request({ id: 'c', requestNo: 'D/3', receptionNo: 'R/9' })];
  const sheet = [{ depNo: 'D/2', receptionNo: 'R/5', status: 'Received' }, { depNo: 'D/3', receptionNo: 'R/9', status: 'Pending' }];
  assert.deepEqual([...unlinkedEntries(requests, sheet)], [['D/2', 'R/5']]);
  assert.deepEqual(requestsToReceive(requests, sheet).map((r) => r.id), ['a']);
});

test('a cancelled entry frees its request, and a second request of the same number is still offered', () => {
  assert.deepEqual(requestsToReceive([request({ id: 'a', requestNo: 'D/1' })], [{ depNo: 'D/1', receptionNo: 'R/1', status: 'Cancelled' }]).map((r) => r.id), ['a']);
  const twins = [request({ id: 'a', requestNo: 'D/1', receptionNo: 'R/1' }), request({ id: 'b', requestNo: 'D/1' })];
  assert.deepEqual(requestsToReceive(twins, [{ depNo: 'D/1', receptionNo: 'R/1', status: 'Paid' }]).map((r) => r.id), ['b']);
});
