import assert from 'node:assert/strict';
import test from 'node:test';

const { canCancelIndent, holdsText, IndentHeldError, indentHolds } = await import(
  '../src/lib/project-management-indent-cancel.ts'
);
const { indentReservesQuantity, INDENT_STATUSES, storedIndentLines } = await import(
  '../src/lib/project-management-indent-workflow.ts'
);
const { failureMessage } = await import('../src/lib/project-management-supply-messages.ts');

const rfq = (id, status, ...items) => ({ id, rfqNumber: `RFQ-${id}`, status, items });
const order = (id, status, ...items) => ({ id, poNumber: `PO-${id}`, status, items });
const line = (sourceIndentId, more = {}) => ({ sourceIndentId, ...more });
const numbers = (holds) => holds.map((hold) => hold.number);

test('every indent can be cancelled until it has ended', () => {
  assert.deepEqual(INDENT_STATUSES.filter(canCancelIndent), ['Draft', 'Submitted', 'Approved']);
});

test('a cancelled indent takes no quantity, also one from before approvals', () => {
  assert.equal(indentReservesQuantity({ status: 'Cancelled', workflowEnrolled: true }), false);
  assert.equal(indentReservesQuantity({ status: 'Cancelled' }), false);
});

test('an RFQ holds the indent until it is closed or cancelled', () => {
  const rfqs = [
    rfq('1', 'Draft', line('A')),
    rfq('2', 'Sent', line('B'), line('A')),
    rfq('3', 'Closed', line('A')),
    rfq('4', 'Cancelled', line('A')),
    rfq('5', 'Sent', line('B')),
  ];
  assert.deepEqual(numbers(indentHolds('A', rfqs, [])), ['RFQ-1', 'RFQ-2']);
  assert.deepEqual(indentHolds('C', rfqs, []), []);
});

test('a purchase order holds it until that order is cancelled, drafts included', () => {
  const orders = [
    order('1', 'Draft', line('A')),
    order('2', 'Issued', line('A')),
    order('3', 'Received', line('A')),
    order('4', 'Cancelled', line('A')),
    order('5', 'Issued', line('B')),
  ];
  assert.deepEqual(numbers(indentHolds('A', [], orders)), ['PO-1', 'PO-2', 'PO-3']);
});

test('a line that went from an RFQ to an order is held by the order', () => {
  const awarded = rfq('1', 'Awarded', line('A', { poId: '7' }));
  assert.deepEqual(numbers(indentHolds('A', [awarded], [order('7', 'Issued', line('A'))])), ['PO-7']);
  // The order's own line does not have to name the indent.
  assert.deepEqual(numbers(indentHolds('A', [awarded], [order('7', 'Issued', line(''))])), ['PO-7']);
  // Once that order is cancelled nothing buys for the indent any more.
  assert.deepEqual(indentHolds('A', [awarded], [order('7', 'Cancelled', line('A'))]), []);
  // The rest of the RFQ still does.
  const partly = rfq('1', 'Partially Awarded', line('A', { poId: '7' }), line('A'));
  assert.deepEqual(numbers(indentHolds('A', [partly], [order('7', 'Cancelled', line('A'))])), ['RFQ-1']);
});

test('records with gaps hold nothing and break nothing', () => {
  assert.deepEqual(indentHolds('A', [{ id: 'x' }, rfq('1', 'Sent', null)], [{ id: 'y', items: 'none' }]), []);
});

test('the refusal names who holds it', () => {
  const holds = indentHolds('A', [rfq('1', 'Sent', line('A'))], [order('2', 'Issued', line('A')), order('3', 'Draft', line('A'))]);
  assert.equal(holdsText(holds), 'RFQ-1, purchase order PO-2 and purchase order PO-3');
  assert.match(failureMessage(new IndentHeldError(holds.slice(0, 1)), 'fallback'), /^This indent is on RFQ-1, so /);
});

test('an indent from before indents had lines is its own line', () => {
  const flat = { boqItemId: 'B1', requestedQty: 4 };
  assert.deepEqual(storedIndentLines(flat), [flat]);
  assert.deepEqual(storedIndentLines({ items: [flat, null] }), [flat]);
  assert.deepEqual(storedIndentLines({ items: [], boqItemId: 'B1' }), []);
  assert.deepEqual(storedIndentLines({}), []);
});
