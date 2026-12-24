import test from 'node:test';
import assert from 'node:assert/strict';
import {
  heldByPointsText,
  openInspectionPoints,
  openPointsText,
} from '../src/lib/project-management-supply-points.ts';

const call = (overrides = {}) => ({ id: 'c1', callNumber: 'IC-1', status: 'Completed', ...overrides });
const point = (severity, closed = false) => ({ punchId: Math.random().toString(36), description: 'x', severity, closed });
const item = (overrides = {}) => ({
  callId: 'c1',
  poId: 'po-1',
  poLineId: 'a',
  status: 'Passed with Punch Items',
  punchItems: [point('Critical')],
  ...overrides,
});

test('open critical and major points are counted by order line; minor and closed ones are not', () => {
  const points = openInspectionPoints(
    [call()],
    [item({ punchItems: [point('Critical'), point('Critical', true), point('Major'), point('Major'), point('Minor')] })],
  );
  assert.deepEqual([...points], [['po-1::a', { critical: 1, major: 2, callNumbers: ['IC-1'] }]]);
});

test('a line with nothing open is not in the map at all', () => {
  const points = openInspectionPoints(
    [call()],
    [item({ punchItems: [point('Minor'), point('Major', true)] }), item({ poLineId: 'b', punchItems: undefined })],
  );
  assert.equal(points.size, 0);
});

test('the same item on another order keeps its own count', () => {
  const points = openInspectionPoints([call()], [item(), item({ poId: 'po-2', punchItems: [point('Major')] })]);
  assert.equal(points.get('po-1::a').critical, 1);
  assert.equal(points.get('po-1::a').major, 0);
  assert.equal(points.get('po-2::a').major, 1);
});

test('points from every call that was sent count, also from one that failed', () => {
  const points = openInspectionPoints(
    [call({ id: 'c10', callNumber: 'IC-10' }), call({ id: 'c2', callNumber: 'IC-2', status: 'Partially Inspected' })],
    [item({ callId: 'c10', status: 'Failed' }), item({ callId: 'c2' }), item({ callId: 'c2', punchItems: [point('Major')] })],
  );
  assert.deepEqual(points.get('po-1::a'), { critical: 2, major: 1, callNumbers: ['IC-2', 'IC-10'] });
});

test('a withdrawn call, a draft, a withdrawn line and a line of a missing call count for nothing', () => {
  const points = openInspectionPoints(
    [call({ id: 'gone', status: 'Cancelled' }), call({ id: 'draft', status: 'Draft' }), call()],
    [item({ callId: 'gone', status: 'Pending' }), item({ callId: 'draft' }), item({ status: 'Cancelled' }), item({ callId: 'missing' })],
  );
  assert.equal(points.size, 0);
});

test('a call cancelled after part of it had its result still counts for that part', () => {
  const points = openInspectionPoints(
    [call({ status: 'Cancelled' })],
    [item(), item({ poLineId: 'b', status: 'Cancelled' })],
  );
  assert.deepEqual([...points], [['po-1::a', { critical: 1, major: 0, callNumbers: ['IC-1'] }]]);
});

test('the sentence reads right for one point, for several, and for a call without a number', () => {
  assert.equal(
    openPointsText({ critical: 1, major: 0, callNumbers: ['IC-1'] }),
    '1 critical inspection point is still open on IC-1',
  );
  assert.equal(
    openPointsText({ critical: 2, major: 1, callNumbers: ['IC-1', 'IC-2'] }),
    '2 critical and 1 major inspection points are still open on IC-1, IC-2',
  );
  const [[, unnumbered]] = openInspectionPoints([call({ callNumber: '' })], [item()]);
  assert.match(openPointsText(unnumbered), /on a call with no number$/);
  assert.match(heldByPointsText({ critical: 0, major: 1, callNumbers: ['IC-1'] }), /IC-1\. Close it on the inspection call first\.$/);
  assert.match(heldByPointsText({ critical: 1, major: 1, callNumbers: ['IC-1'] }), /Close them on/);
});
