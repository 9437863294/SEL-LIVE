import assert from 'node:assert/strict';
import test from 'node:test';

const { RfqAwardWaitingError, canCloseRfq, closedRfqStatus, endedRfqProblem, itemsWithoutOrder, wentToVendors } =
  await import('../src/lib/project-management-rfq-closing.ts');
const { failureMessage } = await import('../src/lib/project-management-supply-messages.ts');

const open = { rfqItemId: 'open' };
const ordered = { rfqItemId: 'ordered', awardedVendorId: 'v1', poId: 'po1' };

test('an RFQ can be closed while something on it is still to be ordered', () => {
  for (const status of ['Draft', 'Sent', 'Partially Awarded']) {
    assert.ok(canCloseRfq({ status, items: [open, ordered] }), status);
  }
  assert.equal(canCloseRfq({ status: 'Awarded', items: [ordered] }), false);
  // Nothing could ever come of one without items, so it must not stay open for good.
  assert.ok(canCloseRfq({ status: 'Sent', items: [] }));
});

test('one that has ended cannot be ended again', () => {
  for (const status of ['Closed', 'Cancelled']) assert.equal(canCloseRfq({ status, items: [open] }), false, status);
});

test('it is cancelled when nothing was awarded, and closed when some of it was', () => {
  assert.equal(closedRfqStatus([open, open]), 'Cancelled');
  assert.equal(closedRfqStatus([]), 'Cancelled');
  assert.equal(closedRfqStatus([open, ordered]), 'Closed');
  assert.deepEqual(itemsWithoutOrder([open, ordered]), [open]);
});

test('an RFQ ended as a draft never went to its vendors', () => {
  assert.equal(wentToVendors({ status: 'Draft' }), false);
  assert.ok(wentToVendors({ status: 'Sent' }));
  assert.equal(wentToVendors({ status: 'Cancelled', closedFromStatus: 'Draft' }), false);
  assert.ok(wentToVendors({ status: 'Cancelled', closedFromStatus: 'Sent' }));
  // Ended before this was written down: it is taken to have gone out, as it always was.
  assert.ok(wentToVendors({ status: 'Closed' }));
});

test('what is no longer possible is said in a sentence', () => {
  assert.equal(endedRfqProblem('Sent', 'nothing was sent'), '');
  assert.equal(endedRfqProblem(undefined, 'nothing was sent'), '');
  assert.equal(endedRfqProblem('Cancelled', 'nothing was sent'), 'This RFQ was cancelled, so nothing was sent.');
  assert.equal(endedRfqProblem(null, 'nothing was sent'), 'This RFQ no longer exists, so nothing was sent.');
});

test('an award in approval is named with its stage, and the sentence reaches the user', () => {
  const error = new RfqAwardWaitingError([
    { vendorName: 'Apex Steel', currentStepName: 'Award Review' },
    { vendorName: 'Bharat Towers', currentStepName: '' },
  ]);
  assert.equal(
    failureMessage(error, 'fallback'),
    'An award is waiting for approval (Apex Steel at Award Review; Bharat Towers at review), so the RFQ stays open until that is decided.',
  );
  assert.equal(error.awards.length, 2);
});
