import assert from 'node:assert/strict';
import test from 'node:test';

const { indentAvailability, indentTolerancePct, reservedByBoqItem } = await import(
  '../src/lib/project-management-indent-form.ts'
);
const { checkIndentItems, doesNotFit, IndentQuantityError, variationRequestHref } = await import(
  '../src/lib/project-management-indent-quantities.ts'
);
const { failureMessage } = await import('../src/lib/project-management-supply-messages.ts');

const boq = {
  B1: { id: 'B1', QTY: 100 },
  B2: { id: 'B2', QTY: '1,000', surveyedQty: 1200, variationApprovedQty: 200 },
};
const line = (boqItemId, requestedQty, more = {}) => ({
  boqItemId,
  boqSlNo: boqItemId === 'B1' ? '1.1' : '1.2',
  description: boqItemId === 'B1' ? 'Angle' : 'Bolts',
  unit: 'MT',
  requestedQty,
  ...more,
});
const approved = (id, ...items) => ({ id, data: { status: 'Approved', workflowEnrolled: true, items } });
/** As the last approval works it out: 5% allowed over, `others` holding what they hold. */
const against = (others, items) => {
  const reserved = reservedByBoqItem(others);
  return checkIndentItems(items, (id) =>
    boq[id] ? indentAvailability(boq[id], reserved.get(id) ?? 0, 5) : undefined,
  );
};

test('an indent that fits what the others leave passes, up to the tolerance', () => {
  const [check] = against([approved('a', line('B1', 80))], [line('B1', 25)]);
  assert.deepEqual([check.allowedQty, check.otherQty, check.thisQty, check.overQty], [105, 80, 25, 0]);
  assert.equal(doesNotFit(check), false);
});

test('one that was fine when it was raised is over once another took the quantity', () => {
  const [check] = against([approved('a', line('B1', 100))], [line('B1', 25)]);
  assert.equal(check.overQty, 20);
  assert.equal(doesNotFit(check), true);
});

test('an item on two lines is held against the limit once, for both together', () => {
  const checks = against([], [line('B1', 60), line('B2', 5), line('B1', 60)]);
  assert.deepEqual(checks.map((check) => [check.boqItemId, check.thisQty]), [['B1', 120], ['B2', 5]]);
  assert.equal(checks[0].overQty, 15);
});

test('a survey above the BOQ and the variation for it count once', () => {
  const [check] = against([], [line('B2', 1261)]);
  assert.equal(check.allowedQty, 1260);
  assert.equal(check.overQty, 1);
});

test('lines outside the BOQ have no limit; an item that left the BOQ does not pass', () => {
  const checks = against([], [{ boqItemId: '', nonBoq: true, requestedQty: 999 }, line('B9', 1)]);
  assert.deepEqual(checks.map((check) => check.boqItemId), ['B9']);
  assert.equal(checks[0].isMissing, true);
  assert.equal(doesNotFit(checks[0]), true);
});

test('quantity held by an indent from before indents had lines is not free', () => {
  const flat = { id: 'old', data: { status: 'Approved', boqItemId: 'B1', requestedQty: '100' } };
  assert.equal(against([flat], [line('B1', 10)])[0].overQty, 5);
});

test('a refusal is a sentence with the figures, and names no more than three items', () => {
  const one = new IndentQuantityError(against([approved('a', line('B1', 100))], [line('B1', 25)]));
  assert.equal(
    failureMessage(one, 'fallback'),
    'The indent was not approved. 1.1 Angle asks for 25 MT, and only 5 MT can still be indented.',
  );
  const none = new IndentQuantityError(against([approved('a', line('B1', 200))], [line('B1', 25)]));
  assert.match(none.message, /nothing can be indented on it any more/);
  const gone = against([], ['C1', 'C2', 'C3', 'C4', 'C5'].map((id) => line(id, 1)));
  assert.match(new IndentQuantityError(gone).message, /no longer in the BOQ; and 2 more items do not fit\.$/);
});

test('a variation is asked for what the item needs in all', () => {
  assert.equal(
    variationRequestHref('/v?project=p1', { boqItemId: 'B 1', otherQty: 0.1, thisQty: 0.2 }),
    '/v?project=p1&boqItemId=B+1&surveyedQty=0.3',
  );
  assert.equal(variationRequestHref('/v?project=p1', { boqItemId: 'B1', otherQty: 5, thisQty: 0 }), '/v?project=p1&boqItemId=B1');
});

test('the tolerance is 5% until settings say otherwise, zero included', () => {
  assert.equal(indentTolerancePct(undefined), 5);
  assert.equal(indentTolerancePct({ variationTolerancePct: 'x' }), 5);
  assert.equal(indentTolerancePct({ variationTolerancePct: 0 }), 0);
});
