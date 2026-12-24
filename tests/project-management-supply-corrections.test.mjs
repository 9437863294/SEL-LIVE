import test from 'node:test';
import assert from 'node:assert/strict';
import {
  checkClosing,
  checkValidUntil,
  needsClosingRemark,
  observationsToRecord,
  openObservationOf,
  previousOutcomeOf,
  sameBalance,
  stageDrawingOn,
  supplyBalanceMismatches,
  takeBackProblem,
} from '../src/lib/project-management-supply-corrections.ts';

const ledger = (overrides = {}) => ({
  poId: 'po-1',
  poNumber: 'PO/2',
  poLineId: 'a',
  itemDescription: 'Tower Structure',
  unit: 'MT',
  upstreamQty: 100,
  acceptedQty: 40,
  inFlightQty: 10,
  ...overrides,
});

const item = (overrides = {}) => ({
  id: 'i1',
  docId: 'd1',
  stage: 'mdcc',
  poId: 'po-1',
  poNumber: 'PO/2',
  poLineId: 'a',
  itemDescription: 'Tower Structure',
  unit: 'MT',
  presentedQty: 40,
  acceptedQty: 40,
  status: 'Accepted',
  ...overrides,
});

/* ── Stored balances ── */

test('a stored balance that agrees is not reported, also when it differs only by rounding', () => {
  const stored = new Map([['po-1::a', { acceptedQty: 40.0000004, inFlightQty: '10' }]]);
  assert.deepEqual(supplyBalanceMismatches([ledger()], stored), []);
});

test('a wrong stored balance is reported with what it is and what it should be', () => {
  const stored = new Map([['po-1::a', { acceptedQty: 0, inFlightQty: 50 }]]);
  assert.deepEqual(supplyBalanceMismatches([ledger()], stored), [
    {
      id: 'po-1::a',
      poId: 'po-1',
      poLineId: 'a',
      poNumber: 'PO/2',
      itemDescription: 'Tower Structure',
      unit: 'MT',
      upstreamQty: 100,
      acceptedQty: 40,
      inFlightQty: 10,
      stored: { acceptedQty: 0, inFlightQty: 50 },
    },
  ]);
});

test('no stored balance is right for a line nothing was raised on, and wrong for any other', () => {
  assert.deepEqual(supplyBalanceMismatches([ledger({ acceptedQty: 0, inFlightQty: 0 })], new Map()), []);
  assert.equal(supplyBalanceMismatches([ledger()], new Map())[0].stored, null);
});

test('wrong lines come in purchase order and item order', () => {
  const lines = [
    ledger({ poId: 'x', poNumber: 'PO/10' }),
    ledger({ poLineId: 'b', itemDescription: 'Bolts' }),
    ledger(),
  ];
  assert.deepEqual(
    supplyBalanceMismatches(lines, new Map()).map((line) => `${line.poNumber} ${line.itemDescription}`),
    ['PO/2 Bolts', 'PO/2 Tower Structure', 'PO/10 Tower Structure'],
  );
});

test('two balances are compared by quantity, and nothing stored counts as zero', () => {
  assert.equal(sameBalance(null, { acceptedQty: 0, inFlightQty: 0 }), true);
  assert.equal(sameBalance({ acceptedQty: 1 }, { acceptedQty: 1, inFlightQty: 1 }), false);
});

/* ── Taking an outcome back ── */

const facts = (overrides = {}) => () => ({
  balance: { acceptedQty: 40, inFlightQty: 0 },
  ceilingQty: 100,
  usedNextQty: 0,
  ...overrides,
});

test('an outcome nothing was built on can be taken back', () => {
  assert.equal(takeBackProblem('mdcc', [item()], facts()), undefined);
});

test('an outcome the next stage already works with cannot', () => {
  assert.match(
    takeBackProblem('mdcc', [item()], facts({ usedNextQty: 15 })),
    /PO\/2 · Tower Structure: 15 MT is already on Dispatch Instruction documents\. Take back or cancel those first\./,
  );
  assert.match(takeBackProblem('di', [item()], facts({ usedNextQty: 15 })), /already on GRN documents/);
  assert.match(takeBackProblem('grn', [item()], facts({ usedNextQty: 15 })), /already on MVAC documents/);
  assert.equal(takeBackProblem('mvac', [item()], facts({ usedNextQty: 15 })), undefined);
});

test('what other documents passed on may cover what the next stage uses', () => {
  const balance = { acceptedQty: 70, inFlightQty: 0 };
  assert.equal(takeBackProblem('mdcc', [item()], facts({ balance, usedNextQty: 30 })), undefined);
  assert.match(takeBackProblem('mdcc', [item()], facts({ balance, usedNextQty: 31 })), /31 MT/);
});

test('the mdcc of a line that skips inspection is not what its dispatches draw on', () => {
  assert.equal(stageDrawingOn('mdcc', { directPath: true }), null);
  assert.equal(stageDrawingOn('mdcc'), 'di');
  assert.equal(takeBackProblem('mdcc', [item()], facts({ usedNextQty: 15, directPath: true })), undefined);
  // Its dispatch is still what its receipts draw on.
  assert.match(takeBackProblem('di', [item()], facts({ usedNextQty: 15, directPath: true })), /GRN/);
});

test('the part not accepted has to be free still, for it is held again', () => {
  const partly = item({ acceptedQty: 25 });
  const balance = { acceptedQty: 25, inFlightQty: 10 };
  // 40 handed down, 25 accepted, 10 on another document: 5 of the 15 turned down is left.
  assert.match(
    takeBackProblem('mdcc', [partly], facts({ balance, ceilingQty: 40 })),
    /10 MT of what was not accepted is on another client clearance by now\. Cancel that one first\./,
  );
  assert.equal(takeBackProblem('mdcc', [partly], facts({ balance, ceilingQty: 50 })), undefined);
});

test('a line accepted in full can be taken back whatever the ceiling says by now', () => {
  assert.equal(takeBackProblem('mdcc', [item()], facts({ ceilingQty: 10 })), undefined);
});

test('two outcomes on one line are weighed together', () => {
  const both = [item({ presentedQty: 20, acceptedQty: 20 }), item({ id: 'i2', presentedQty: 20, acceptedQty: 20 })];
  assert.match(takeBackProblem('mdcc', both, facts({ usedNextQty: 1 })), /1 MT is already/);
});

test('a document with no outcome, and a line with no stored balance, say so', () => {
  assert.match(takeBackProblem('mdcc', [item({ status: 'Pending' })], facts()), /No outcome is recorded/);
  assert.match(takeBackProblem('mdcc', [item()], facts({ balance: null })), /stored balance is missing/);
});

test('the earlier outcome is kept with what it had, and nothing it did not have', () => {
  const observations = [{ punchId: 'o', description: 'x', severity: 'Major', closed: true }];
  assert.deepEqual(
    previousOutcomeOf(
      item({ acceptedQty: 35, shortQty: 5, observations, serials: ['S1'], remarks: ' 5 short ' }),
      '2026-06-09',
    ),
    { acceptedQty: 35, shortQty: 5, observations, serials: ['S1'], remarks: '5 short', decidedDate: '2026-06-09' },
  );
  assert.deepEqual(previousOutcomeOf(item({ acceptedQty: 0 }), undefined), { acceptedQty: 0 });
});

/* ── Closing an observation, and a new valid-until date ── */

const closing = (overrides = {}) =>
  checkClosing({
    severity: 'Major',
    date: '2026-06-10',
    remark: 'Plate fitted',
    recordedOn: '2026-06-09',
    today: '2026-06-12',
    ...overrides,
  });

const observation = (overrides = {}) => ({
  punchId: 'obs_i1',
  description: 'Plate missing',
  severity: 'Major',
  closed: false,
  ...overrides,
});

test('an observation typed with an outcome is stored open, and an empty box stores none', () => {
  const typed = { itemId: 'i1', description: ' Plate missing ', severity: 'Major' };
  assert.deepEqual(observationsToRecord(typed), [observation()]);
  assert.deepEqual(observationsToRecord({ ...typed, description: '  ' }), []);
});

test('recording again changes the open observation and keeps the closed one as it was', () => {
  const closed = observation({ closed: true, closedDate: '2026-12-01', closedByName: 'A. Rao' });
  const open = observation({ punchId: 'obs_i1_2', description: 'Paint thin', severity: 'Minor', raisedBy: 'c' });
  const previous = [closed, open];
  assert.equal(openObservationOf(previous), open);
  assert.equal(openObservationOf([closed]), undefined);

  const again = { itemId: 'i1', previous, description: 'Paint thin on two bays', severity: 'Major' };
  assert.deepEqual(observationsToRecord(again), [
    { ...open, description: 'Paint thin on two bays', severity: 'Major' },
    closed,
  ]);
  assert.deepEqual(observationsToRecord({ ...again, description: '' }), [closed]);
});

test('a new observation never takes the number of one that is kept', () => {
  const closed = observation({ closed: true });
  const [added, kept] = observationsToRecord({
    itemId: 'i1',
    previous: [closed],
    description: 'Bolt loose',
    severity: 'Minor',
  });
  assert.equal(added.punchId, 'obs_i1_2');
  assert.equal(kept, closed);
});

test('a closing with a date and what was done is accepted', () => {
  assert.deepEqual(closing(), {});
  assert.deepEqual(closing({ recordedOn: undefined }), {});
});

test('a closing dated in the future, before the outcome, or not at all is refused', () => {
  assert.match(closing({ date: '2026-06-13' }).date, /future/);
  assert.match(closing({ date: '2026-06-08' }).date, /before the observation/);
  assert.match(closing({ date: '' }).date, /Choose the date/);
});

test('critical and major observations need a remark, minor ones do not', () => {
  assert.equal(needsClosingRemark('Critical'), true);
  assert.equal(needsClosingRemark('Minor'), false);
  assert.match(closing({ remark: '  ' }).remark, /what was done/);
  assert.deepEqual(closing({ severity: 'Minor', remark: '' }), {});
});

test('a certificate cannot run out before it was issued', () => {
  assert.equal(checkValidUntil('2026-08-01', '2026-06-01'), undefined);
  assert.equal(checkValidUntil('2026-08-01', undefined), undefined);
  assert.match(checkValidUntil('2026-05-01', '2026-06-01'), /before the MDCC was issued/);
  assert.match(checkValidUntil('', '2026-06-01'), /Choose the date/);
});
