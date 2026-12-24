import assert from 'node:assert/strict';
import test from 'node:test';

const {
  emptyIndentRow,
  exceedsAvailable,
  indentAvailability,
  indentLinesToStore,
  indentRowForBoqItem,
  indentRowForLine,
  indentRowProblem,
  indentRowProblems,
  indentedByBoqItem,
  isBlankIndentRow,
  plannedQuantity,
  repeatedFreeRows,
  reservedByBoqItem,
} = await import('../src/lib/project-management-indent-form.ts');

const boqItem = { id: 'B1', 'BOQ SL No': '1.1', Description: 'Angle', Unit: 'MT', QTY: '1,000', 'Budget Price': '70,000' };
const boqRow = (requestedQty) => indentRowForBoqItem(boqItem, { requestedQty });
const freeRow = (patch) => ({ ...emptyIndentRow('free'), ...patch });

test('an untouched line is blank; a started one is not', () => {
  assert.equal(isBlankIndentRow(emptyIndentRow()), true);
  assert.equal(isBlankIndentRow(emptyIndentRow('free')), true);
  assert.equal(isBlankIndentRow(boqRow('')), false);
  assert.equal(isBlankIndentRow(freeRow({ unit: 'Kg' })), false);
});

test('a BOQ line with no quantity is a problem, not a line to drop', () => {
  assert.equal(indentRowProblem(boqRow(''), 50).field, 'qty');
  assert.equal(indentRowProblem(boqRow('0'), 50).field, 'qty');
  assert.equal(indentRowProblem(boqRow('-3'), 50).field, 'qty');
  assert.equal(indentRowProblem(boqRow('50'), 50), null);
});

test('going over what is available says by how much', () => {
  assert.equal(indentRowProblem(boqRow('55'), 50).message, 'Over by 5 MT: only 50 MT can be indented.');
  assert.equal(indentRowProblem(boqRow('5'), 0).message, 'Nothing is left to indent on this BOQ item.');
});

test('a line whose BOQ item has gone says so instead of passing unchecked', () => {
  assert.equal(indentRowProblem(boqRow('5'), null).field, 'item');
});

test('a line opened from the planner starts at the net requirement, never above it', () => {
  assert.equal(plannedQuantity({ ...boqItem, QTY: 100, variationApprovedQty: 10 }, 30), '80');
  assert.equal(plannedQuantity({ ...boqItem, QTY: 100, surveyedQty: 50 }, 12.3456), '37.654');
  assert.equal(plannedQuantity({ ...boqItem, QTY: 100, surveyedQty: 120, variationApprovedQty: 20 }, 0), '120');
  assert.equal(plannedQuantity({ ...boqItem, QTY: 100 }, 100), '');
  assert.equal(plannedQuantity({ ...boqItem, QTY: 0.3 }, 0.1), '0.2');
});

test('the last thousandth of a tolerance is not held against a typed quantity', () => {
  assert.equal(exceedsAvailable(1.155, 1.1 * 1.05 - 1e-12), false);
  assert.equal(exceedsAvailable(1.156, 1.1 * 1.05), true);
});

test('a non-BOQ line needs a description, a unit and a quantity, and no BOQ limit applies', () => {
  assert.equal(indentRowProblem(freeRow({ requestedQty: '2' }), null).field, 'description');
  assert.equal(indentRowProblem(freeRow({ description: 'Gloves', requestedQty: '2' }), null).field, 'unit');
  assert.equal(indentRowProblem(freeRow({ description: 'Gloves', unit: 'Pair' }), null).field, 'qty');
  assert.equal(indentRowProblem(freeRow({ description: 'Gloves', unit: 'Pair', requestedQty: '9999' }), null), null);
  assert.equal(
    indentRowProblem(freeRow({ description: 'Gloves', unit: 'Pair', requestedQty: '1', rateInput: '-1' }), null).field,
    'rate',
  );
});

test('problems come back in line order, and blank lines have none', () => {
  const rows = [emptyIndentRow(), boqRow(''), freeRow({ unit: 'Kg' })];
  const problems = indentRowProblems(rows, () => 10);
  assert.deepEqual(problems.map((problem) => problem.rowId), [rows[1].rowId, rows[2].rowId]);
});

test('only approved and pre-workflow indents take quantity, and a draft does not compete with itself', () => {
  const lines = [{ boqItemId: 'B1', requestedQty: 10 }, { boqItemId: '', nonBoq: true, requestedQty: 3 }];
  const indents = [
    { id: 'a', data: { status: 'Approved', workflowEnrolled: true, items: lines } },
    { id: 'b', data: { status: 'Draft', workflowEnrolled: true, items: lines } },
    { id: 'c', data: { status: 'Draft', items: lines } },
    { id: 'd', data: { status: 'Rejected', items: lines } },
    { id: 'e', data: { status: 'Approved', workflowEnrolled: true } },
  ];
  assert.equal(reservedByBoqItem(indents).get('B1'), 20);
  assert.equal(reservedByBoqItem(indents, 'c').get('B1'), 10);
  assert.equal(indentedByBoqItem(indents).get('B1'), 30);
  assert.equal(reservedByBoqItem(indents).has(''), false);
});

test('availability starts from the survey once there is one, plus tolerance and approved variation', () => {
  assert.equal(indentAvailability({ ...boqItem, QTY: 100 }, 20, 5).available, 85);
  const surveyed = indentAvailability({ ...boqItem, QTY: 100, surveyedQty: 80, variationApprovedQty: 10 }, 20, 5);
  assert.deepEqual([surveyed.available, surveyed.surveyedQty, surveyed.approvedVariationQty], [74, 80, 10]);
  // A survey above the BOQ counts its excess itself, so the variation for that excess adds nothing.
  const above = indentAvailability({ ...boqItem, QTY: 100, surveyedQty: 200, variationApprovedQty: 110 }, 20, 5);
  assert.deepEqual([above.available, above.approvedVariationQty], [200, 10]);
  assert.equal(indentAvailability({ ...boqItem, QTY: 100 }, 500, 5).available, 0);
});

test('a repeated non-BOQ item points at the first one', () => {
  const rows = [freeRow({ description: 'Cutting  wheel', unit: 'Nos' }), boqRow('1'), freeRow({ description: 'cutting wheel', unit: 'nos' })];
  const repeats = repeatedFreeRows(rows);
  assert.equal(repeats.get(rows[2].rowId), 1);
  assert.equal(repeats.size, 1);
});

test('stored lines carry an id each, and an edited line keeps the one it had', () => {
  const stored = indentLinesToStore([boqRow('2'), emptyIndentRow(), freeRow({ description: ' Rope ', unit: ' Mtr ', requestedQty: '5', rateInput: '12.5' })]);
  assert.equal(stored.length, 2);
  assert.equal(stored[0].lineTotal, 140000);
  assert.equal(stored[1].description, 'Rope');
  assert.equal(stored[1].lineTotal, 62.5);
  assert.notEqual(stored[0].lineId, stored[1].lineId);

  const again = indentLinesToStore(stored.map(indentRowForLine));
  assert.deepEqual(again, stored);
});

test('an old line without an id stays without one, so what refers to it by BOQ item still finds it', () => {
  const old = { boqItemId: 'B1', boqSlNo: '1.1', description: 'Angle', unit: 'MT', boqQty: 10, requestedQty: 2, budgetPrice: 5, lineTotal: 10 };
  const [line] = indentLinesToStore([indentRowForLine(old)]);
  assert.equal('lineId' in line, false);
  // Choosing another item makes it a new line.
  const [changed] = indentLinesToStore([indentRowForBoqItem(boqItem, { rowId: 'r', requestedQty: '1' })]);
  assert.match(changed.lineId, /^ln/);
});
