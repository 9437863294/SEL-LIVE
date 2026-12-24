import assert from 'node:assert/strict';
import test from 'node:test';

const {
  RFQ_OVERDUE_VIEW,
  awardedValue,
  filterRfqs,
  invitedVendors,
  isAwardInApproval,
  isQuoteOverdue,
  matchesAwardSearch,
  purchaseOrdersOf,
  quoteTimeLeft,
  readAward,
  readQuote,
  readRfq,
  rfqExportRows,
  rfqLineExportRows,
  rivalAwards,
  sortRfqs,
} = await import('../src/lib/project-management-rfq-register.ts');

const today = '2026-12-23';
const rfq = (id, data = {}) =>
  readRfq(id, {
    rfqNumber: `RFQ-${id}`,
    rfqDate: '2026-12-10',
    status: 'Sent',
    vendorIds: ['v1'],
    vendorNames: ['Steel Mart'],
    items: [{ rfqItemId: 'i1', description: 'Angle 65x65', unit: 'Kg', qty: '1,200', boqSlNo: '4.1' }],
    ...data,
  });

const noFilter = { view: 'all', search: '', vendorId: '', dateFrom: '', dateTo: '' };
const ids = (rows) => rows.map((row) => row.id);

test('an RFQ with gaps still reads as a whole record', () => {
  const bare = readRfq('x1', {});
  assert.deepEqual([bare.rfqNumber, bare.status, bare.items, bare.vendorIds, bare.dueDate], ['x1', 'Draft', [], [], '']);
  assert.equal(bare.workflowEnrolled, false);
  assert.equal(rfq('a').items[0].qty, 1200);
});

test('a quote is known by its vendor, and only "Received" counts as in', () => {
  const quote = readQuote('v9', { items: [{ rfqItemId: 'i1', rate: '12.5' }, null], freightAmount: '', gstPct: 18 });
  assert.equal(quote.vendorId, 'v9');
  assert.equal(quote.status, 'Pending');
  assert.deepEqual(quote.items, [{ rfqItemId: 'i1', rate: 12.5, amount: 0 }]);
  assert.equal(quote.freightAmount, undefined);
  assert.equal(quote.gstPct, 18);
});

test('an award request without assignees or total does not stop the stage', () => {
  const award = readAward('r1', { rfqId: 'a', items: [{ rfqItemId: 'i1', qty: 2, rate: 5, amount: 10 }] });
  assert.deepEqual([award.assignees, award.totalAmount, award.status, award.currentStepIndex], [[], 10, 'Pending', -1]);
  assert.equal(award.lowestLandedCost, undefined);
});

test('two requests compete only while both are on their way for the same item', () => {
  const award = (id, status, itemIds, rfqId = 'a') =>
    readAward(id, { rfqId, status, items: itemIds.map((rfqItemId) => ({ rfqItemId, qty: 1, rate: 1, amount: 1 })) });
  const mine = award('mine', 'Pending', ['i1', 'i2']);
  const others = [
    mine,
    award('same', 'In Progress', ['i2']),
    award('other-item', 'Pending', ['i3']),
    award('sent-back', 'Needs Correction', ['i1']),
    award('done', 'Approved', ['i1']),
    award('other-rfq', 'Pending', ['i1'], 'b'),
  ];
  assert.deepEqual(ids(rivalAwards(mine, others)), ['same']);
  assert.deepEqual(others.filter(isAwardInApproval).map((row) => row.id), ['mine', 'same', 'other-item', 'other-rfq']);
});

test('an award request is found by its vendor, requester or items', () => {
  const award = readAward('r1', {
    rfqNumber: 'RFQ-20261210-AB',
    vendorName: 'Steel Mart',
    requestedByName: 'Asha Rao',
    items: [{ rfqItemId: 'i1', description: 'Angle 65x65', boqSlNo: '4.1' }],
  });
  for (const search of ['', 'steel', 'ASHA angle', '4.1', '20261210']) assert.equal(matchesAwardSearch(award, search), true);
  assert.equal(matchesAwardSearch(award, 'steel bolt'), false);
});

test('the time left for quotes is counted in whole days', () => {
  const left = (dueDate, status = 'Sent') => quoteTimeLeft(rfq('a', { dueDate, status }), today);
  assert.deepEqual(left('2026-12-26'), { text: '3 days left', isLate: false });
  assert.deepEqual(left(today), { text: 'Due today', isLate: false });
  assert.deepEqual(left('2026-12-22'), { text: '1 day late', isLate: true });
  assert.equal(left(''), null);
  assert.equal(left('2026-12-26', 'Awarded'), null);
});

test('overdue is only for RFQs still out with vendors', () => {
  assert.equal(isQuoteOverdue(rfq('a', { dueDate: '2026-12-22' }), today), true);
  assert.equal(isQuoteOverdue(rfq('a', { dueDate: today }), today), false);
  assert.equal(isQuoteOverdue(rfq('a', { dueDate: '2026-12-01', status: 'Awarded' }), today), false);
  assert.equal(isQuoteOverdue(rfq('a'), today), false);
});

test('filters combine: view, vendor, dates and every word of the search', () => {
  const rows = [
    rfq('late', { dueDate: '2026-12-20' }),
    rfq('draft', { status: 'Draft', rfqDate: '2026-11-01', vendorIds: ['v2'], vendorNames: ['Bolt Works'] }),
    rfq('undated', { rfqDate: '', remarks: 'urgent for tower 12' }),
  ];
  assert.deepEqual(ids(filterRfqs(rows, noFilter, today)), ['late', 'draft', 'undated']);
  assert.deepEqual(ids(filterRfqs(rows, { ...noFilter, view: RFQ_OVERDUE_VIEW }, today)), ['late']);
  assert.deepEqual(ids(filterRfqs(rows, { ...noFilter, view: 'Draft' }, today)), ['draft']);
  assert.deepEqual(ids(filterRfqs(rows, { ...noFilter, vendorId: 'v2' }, today)), ['draft']);
  assert.deepEqual(ids(filterRfqs(rows, { ...noFilter, dateFrom: '2026-12-01' }, today)), ['late']);
  assert.deepEqual(ids(filterRfqs(rows, { ...noFilter, search: 'TOWER urgent' }, today)), ['undated']);
  assert.deepEqual(ids(filterRfqs(rows, { ...noFilter, search: 'bolt works 4.1' }, today)), ['draft']);
});

test('vendors are listed once each, by name', () => {
  const rows = [rfq('a'), rfq('b', { vendorIds: ['v1', 'v0'], vendorNames: ['Steel Mart', 'Anchor Co'] })];
  assert.deepEqual(invitedVendors(rows), [{ id: 'v0', name: 'Anchor Co' }, { id: 'v1', name: 'Steel Mart' }]);
});

test('sorting by quotes due puts RFQs with no date last', () => {
  const rows = [rfq('none'), rfq('later', { dueDate: '2027-01-05' }), rfq('sooner', { dueDate: '2026-12-25' })];
  assert.deepEqual(ids(sortRfqs(rows, 'due')), ['sooner', 'later', 'none']);
});

const awarded = rfq('w', {
  status: 'Partially Awarded',
  items: [
    { rfqItemId: 'i1', qty: 2, awardedVendorId: 'v1', awardedVendorName: 'Steel Mart', awardedRate: 5, awardedAmount: 10, poId: 'po1' },
    { rfqItemId: 'i2', qty: 1, awardedVendorId: 'v1', awardedVendorName: 'Steel Mart', awardedRate: 7, awardedAmount: 7, poId: 'po1' },
    { rfqItemId: 'i3', qty: 1 },
  ],
});

test('awards add up, and each purchase order is listed once', () => {
  assert.equal(awardedValue(awarded), 17);
  assert.deepEqual(purchaseOrdersOf(awarded), [{ poId: 'po1', vendorName: 'Steel Mart', itemCount: 2, amount: 17 }]);
});

test('the export leaves what is not known empty instead of zero', () => {
  const [row] = rfqExportRows([awarded], new Map());
  assert.equal(row.quoteCount, '');
  assert.equal(row.awardedCount, 2);
  assert.equal(rfqExportRows([awarded], new Map([['w', 0]]))[0].quoteCount, 0);
  assert.deepEqual(rfqLineExportRows([awarded]).map((line) => line.awardedAmount), [10, 7, '']);
});

test('a closed RFQ is found by its reason, and the export says when, by whom and why', () => {
  const closed = rfq('c', {
    status: 'Cancelled',
    closedReason: 'Client supplies the bolts',
    closedByName: 'Asha',
    closedAt: { toMillis: () => new Date(2026, 11, 24, 9, 30).getTime() },
  });
  assert.deepEqual(ids(filterRfqs([rfq('a'), closed], { ...noFilter, search: 'client bolts' }, today)), ['c']);
  const [open, row] = rfqExportRows([rfq('a'), closed], new Map());
  assert.deepEqual([open.closedOn, open.closedBy, open.closedReason], ['', '', '']);
  assert.deepEqual([row.closedBy, row.closedReason], ['Asha', 'Client supplies the bolts']);
  assert.equal(row.closedOn.toISOString().slice(0, 10), '2026-12-24');
  assert.equal(isQuoteOverdue(rfq('late', { status: 'Closed', dueDate: '2026-12-01' }), today), false);
});
