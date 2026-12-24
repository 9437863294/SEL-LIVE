import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SUPPLY_GATE_SOURCE_DOCUMENT,
  supplyGateRecordChanges,
} from '../src/lib/project-management-supply-gate-records.ts';

const line = (overrides = {}) => ({
  poId: 'po-1',
  poNumber: 'PO/2026/001',
  poLineId: 'pol-a',
  boqItemId: 'boq-1',
  itemDescription: 'Tower Structure',
  unit: 'MT',
  orderedQty: 100,
  upstreamQty: 100,
  ...overrides,
});

const doc = (overrides = {}) => ({
  id: 'doc-1',
  stage: 'mdcc',
  docNumber: 'MDCC-1',
  globalProjectId: 'p',
  docDate: '2026-06-01',
  status: 'Open',
  revision: 0,
  ...overrides,
});

const item = (overrides = {}) => ({
  id: 'item-1',
  docId: 'doc-1',
  stage: 'mdcc',
  poId: 'po-1',
  poNumber: 'PO/2026/001',
  poLineId: 'pol-a',
  boqItemId: 'boq-1',
  itemDescription: 'Tower Structure',
  unit: 'MT',
  presentedQty: 40,
  status: 'Pending',
  ...overrides,
});

const changesFor = (stage, { lines = [line()], docs = [], items = [], existing = {} } = {}) =>
  supplyGateRecordChanges({
    stage,
    poLines: lines,
    docs: docs.map((entry) => ({ ...entry, stage })),
    items: items.map((entry) => ({ ...entry, stage })),
    boqSlNoByBoqItemId: new Map([['boq-1', '1.1']]),
    existing: new Map(Object.entries(existing)),
  });

/** The record after a change, the way the database would hold it. */
const applied = (stored, change) => {
  const next = { ...stored, ...change.set };
  for (const field of change.remove) delete next[field];
  return next;
};

const accepted = (qty, more = {}) => ({ status: 'Accepted', acceptedQty: qty, ...more });

test('a raised certificate is requested, from the day it was raised', () => {
  const [change] = changesFor('mdcc', { docs: [doc()], items: [item()] });
  assert.equal(change.boqItemId, 'boq-1');
  assert.deepEqual(change.set, {
    boqItemId: 'boq-1',
    boqSlNo: '1.1',
    description: 'Tower Structure',
    poId: 'po-1',
    poNumber: 'PO/2026/001',
    source: SUPPLY_GATE_SOURCE_DOCUMENT,
    status: 'Requested',
    mdccNumber: 'MDCC-1',
    requestedDate: '2026-06-01',
  });
  assert.deepEqual(change.remove, []);
});

test('a cleared certificate is issued, on the day it was decided', () => {
  const [change] = changesFor('mdcc', {
    docs: [doc({ status: 'Completed', decidedDate: '2026-06-09' })],
    items: [item(accepted(40))],
  });
  assert.equal(change.set.status, 'Issued');
  assert.equal(change.set.mdccDate, '2026-06-09');
});

test('cancelling the only certificate on an item takes the record back to pending', () => {
  const [raised] = changesFor('mdcc', { docs: [doc()], items: [item()] });
  const stored = applied({}, raised);
  const [change] = changesFor('mdcc', {
    docs: [doc({ status: 'Cancelled' })],
    items: [item({ status: 'Cancelled' })],
    existing: { 'boq-1': stored },
  });
  assert.deepEqual(applied(stored, change), {
    boqItemId: 'boq-1',
    boqSlNo: '1.1',
    description: 'Tower Structure',
    poId: 'po-1',
    poNumber: 'PO/2026/001',
    source: SUPPLY_GATE_SOURCE_DOCUMENT,
    status: 'Pending',
  });
  // Once it says so there is nothing left to do.
  assert.deepEqual(changesFor('mdcc', { existing: { 'boq-1': applied(stored, change) } }), []);
});

test('a record somebody typed on the old screen is left alone, raised or not', () => {
  const typed = { status: 'Issued', mdccNumber: 'CL/77', mdccDate: '2025-01-01' };
  assert.deepEqual(changesFor('mdcc', { existing: { 'boq-1': typed } }), []);
  assert.deepEqual(
    changesFor('mdcc', { docs: [doc()], items: [item()], existing: { 'boq-1': typed } }),
    [],
  );
});

test('what was accepted stays on the record when the rest of its document is cancelled', () => {
  const lines = [line(), line({ poLineId: 'pol-b', boqItemId: 'boq-2' })];
  // The header an earlier version stored, and the one stored now.
  for (const status of ['Cancelled', 'Completed']) {
    const changes = changesFor('grn', {
      lines,
      docs: [doc({ docNumber: 'GRN-1', status, decidedDate: '2026-06-09' })],
      items: [
        item(accepted(40)),
        item({ id: 'item-2', poLineId: 'pol-b', boqItemId: 'boq-2', status: 'Cancelled' }),
      ],
    });
    assert.deepEqual(changes.map((change) => change.boqItemId), ['boq-1'], status);
    assert.equal(changes[0].set.status, 'Received Clean', status);
    assert.equal(changes[0].set.acceptedQty, 40, status);
  }
});

test('number and dates come from one document, whichever order they are read in', () => {
  const docs = [
    doc({ id: 'old', docNumber: 'MDCC-OLD', docDate: '2026-05-01', decidedDate: '2026-05-10', status: 'Completed' }),
    doc({ id: 'new', docNumber: 'MDCC-NEW', docDate: '2026-06-01', decidedDate: '2026-06-10', status: 'Completed' }),
    doc({ id: 'out', docNumber: 'MDCC-OUT', docDate: '2026-07-01' }),
  ];
  const items = [
    item({ id: '1', docId: 'old', ...accepted(10) }),
    item({ id: '2', docId: 'new', ...accepted(20) }),
    item({ id: '3', docId: 'out', presentedQty: 5 }),
  ];
  for (const order of [items, [...items].reverse()]) {
    const [change] = changesFor('mdcc', { docs, items: order });
    assert.equal(change.set.mdccNumber, 'MDCC-NEW');
    assert.equal(change.set.requestedDate, '2026-06-01');
    assert.equal(change.set.mdccDate, '2026-06-10');
  }
});

test('two certificates with the client are aged from the older one', () => {
  const [change] = changesFor('mdcc', {
    docs: [doc({ id: 'b', docNumber: 'MDCC-B', docDate: '2026-06-20' }), doc({ id: 'a', docNumber: 'MDCC-A', docDate: '2026-06-02' })],
    items: [item({ id: '1', docId: 'b', presentedQty: 5 }), item({ id: '2', docId: 'a', presentedQty: 5 })],
  });
  assert.equal(change.set.requestedDate, '2026-06-02');
  assert.equal(change.set.mdccNumber, 'MDCC-A');
});

test('a certificate or an acceptance turned down in full waits on nobody', () => {
  const refused = {
    docs: [doc({ status: 'Completed', decidedDate: '2026-06-09' })],
    items: [item({ status: 'Rejected', acceptedQty: 0 })],
  };
  assert.equal(changesFor('mdcc', refused)[0].set.status, 'Pending');
  const [mvac] = changesFor('mvac', refused);
  assert.equal(mvac.set.status, 'Pending');
  assert.equal(mvac.set.qtyHeld, 40);
  assert.equal('outcome' in mvac.set, false);
});

test('a dispatch carries its quantity, its dates and the path it was issued under', () => {
  const docs = [doc({ docNumber: 'DI-1', status: 'Completed', decidedDate: '2026-06-04' })];
  const items = [item(accepted(40, { serials: ['S1', 'S2'] }))];
  const [change] = changesFor('di', { lines: [line({ directPath: true })], docs, items });
  assert.equal(change.set.status, 'Dispatched');
  assert.equal(change.set.path, 'direct');
  assert.equal(change.set.issuedOn, '2026-06-01');
  assert.equal(change.set.dispatchedOn, '2026-06-04');
  assert.equal(change.set.dispatchQty, 40);
  assert.deepEqual(change.set.dispatchSerials, ['S1', 'S2']);
  // The BOQ item needs inspection after all: what has been sent was still sent without one.
  assert.deepEqual(changesFor('di', { docs, items, existing: { 'boq-1': change.set } }), []);
});

test('taking a dispatch back removes the date and the serials it had', () => {
  const docs = [doc({ docNumber: 'DI-1', status: 'Completed', decidedDate: '2026-06-04' })];
  const [sent] = changesFor('di', { docs, items: [item(accepted(40, { serials: ['S1'] }))] });
  const [back] = changesFor('di', {
    docs: [doc({ docNumber: 'DI-1' })],
    items: [item()],
    existing: { 'boq-1': sent.set },
  });
  assert.equal(back.set.status, 'Issued');
  assert.equal(back.set.dispatchQty, 0);
  assert.deepEqual(back.remove, ['dispatchedOn', 'dispatchSerials']);
});

test('a receipt keeps its split, and a short one is a discrepancy', () => {
  const [change] = changesFor('grn', {
    docs: [doc({ docNumber: 'GRN-1', status: 'Completed', decidedDate: '2026-06-20' })],
    items: [item(accepted(35, { shortQty: 4, damagedQty: 1 }))],
  });
  assert.equal(change.set.status, 'Received with Discrepancy');
  assert.deepEqual(
    [change.set.receivedQty, change.set.acceptedQty, change.set.rejectedQty, change.set.shortQty, change.set.damagedQty],
    [40, 35, 5, 4, 1],
  );
});

const observation = (overrides = {}) => ({
  punchId: 'o1',
  description: 'Nameplate missing',
  severity: 'Critical',
  closed: false,
  ...overrides,
});

test('an open critical observation holds an acceptance, and closing it signs it', () => {
  const docs = [doc({ docNumber: 'MVAC-1', status: 'Completed', decidedDate: '2026-07-01', counterparty: 'R. Client' })];
  const [held] = changesFor('mvac', { docs, items: [item(accepted(40, { observations: [observation()] }))] });
  assert.equal(held.set.status, 'Held');
  assert.equal(held.set.outcome, 'Held');
  assert.equal(held.set.clientRepName, 'R. Client');

  const closed = observation({ closed: true, closedDate: '2026-07-05', closingRemark: 'Plate fitted' });
  const [signed] = changesFor('mvac', {
    docs,
    items: [item(accepted(40, { observations: [closed] }))],
    existing: { 'boq-1': held.set },
  });
  assert.equal(signed.set.status, 'Signed');
  assert.equal(signed.set.outcome, 'Accepted with Observations');
  assert.deepEqual(signed.set.observations, [closed]);
});

test('closing a minor observation changes no status but still reaches the record', () => {
  const docs = [doc({ docNumber: 'MVAC-1', status: 'Completed', decidedDate: '2026-07-01' })];
  const minor = observation({ severity: 'Minor' });
  const [before] = changesFor('mvac', { docs, items: [item(accepted(40, { observations: [minor] }))] });
  const after = changesFor('mvac', {
    docs,
    items: [item(accepted(40, { observations: [{ ...minor, closed: true }] }))],
    existing: { 'boq-1': before.set },
  });
  assert.equal(after.length, 1);
  assert.equal(after[0].set.observations[0].closed, true);
});

test('a record that is already right is not written again, whatever order its fields come in', () => {
  const docs = [doc({ docNumber: 'MVAC-1', status: 'Completed', decidedDate: '2026-07-01' })];
  const items = [item(accepted(40, { observations: [observation({ severity: 'Minor' })] }))];
  const [change] = changesFor('mvac', { docs, items });
  const { observations, ...rest } = change.set;
  const [{ closed, ...entry }] = observations;
  const stored = { updatedAt: 1, observations: [{ closed, ...entry }], ...rest };
  assert.deepEqual(changesFor('mvac', { docs, items, existing: { 'boq-1': stored } }), []);
});

test('material on an order that is no longer live keeps its record', () => {
  const docs = [doc({ status: 'Completed', decidedDate: '2026-06-09' })];
  const items = [item(accepted(40))];
  const [change] = changesFor('mdcc', { docs, items });
  assert.deepEqual(changesFor('mdcc', { lines: [], docs, items, existing: { 'boq-1': change.set } }), []);
});

test('a draft says nothing: it has not been sent to anyone', () => {
  assert.deepEqual(changesFor('mdcc', { docs: [doc({ status: 'Draft' })], items: [item()] }), []);
});

test('the release for billing on a record is never touched', () => {
  const stored = {
    source: SUPPLY_GATE_SOURCE_DOCUMENT,
    status: 'Signed',
    qtyAccepted: 40,
    signedOn: '2026-07-01',
    billingReleasedOn: '2026-07-02',
  };
  const [change] = changesFor('mvac', { existing: { 'boq-1': stored } });
  assert.deepEqual(applied(stored, change), {
    source: SUPPLY_GATE_SOURCE_DOCUMENT,
    status: 'Pending',
    billingReleasedOn: '2026-07-02',
  });
});
