import assert from 'node:assert/strict';
import test from 'node:test';

const {
  drawingBoqItemIds,
  indentedQtyByBoqItem,
  isFullyOrdered,
  poBoqOffers,
  poIndentOffers,
  poRfqOffers,
  quotedItemCounts,
  quotesOnOrder,
  revivePoDraft,
  searchOffers,
} = await import('../src/lib/project-management-po-sources.ts');
const { orderedFromIndents } = await import('../src/lib/project-management-po-form.ts');

const item = (rfqItemId, extra = {}) => ({
  rfqItemId,
  sourceIndentId: 'IND1',
  sourceIndentNumber: 'IND-1',
  boqItemId: 'B1',
  boqSlNo: '1.1',
  description: `Item ${rfqItemId}`,
  unit: 'Nos',
  qty: 10,
  ...extra,
});
const quote = (vendorId, rates, extra = {}) => ({
  id: `q-${vendorId}`,
  vendorId,
  vendorName: vendorId,
  status: 'Received',
  items: Object.entries(rates).map(([rfqItemId, rate]) => ({ rfqItemId, rate, amount: 0 })),
  totalAmount: 0,
  ...extra,
});

const RFQS = [
  {
    id: 'R1',
    rfqNumber: 'RFQ-20261201-A',
    status: 'Sent',
    items: [item('i1'), item('i2', { poId: 'PO1' }), item('i3')],
    quotes: [quote('v1', { i1: 5, i2: 6, i3: 0 }, { validityDate: '2026-12-10' }), quote('v2', { i1: 4 }, { status: 'Pending' })],
  },
  { id: 'R2', rfqNumber: 'RFQ-20261215-B', status: 'Partially Awarded', items: [item('i4')], quotes: [quote('v1', { i4: 9 })] },
  { id: 'R3', rfqNumber: 'RFQ-20261220-C', status: 'Cancelled', items: [item('i5')], quotes: [quote('v1', { i5: 9 })] },
];
const BOQ_QTY = new Map([['B1', 100]]);

test('only what the vendor quoted, no order has, and the RFQ still allows is offered', () => {
  const offers = poRfqOffers(RFQS, 'v1', BOQ_QTY);
  // Newest first; the ordered item, the one without a rate and the cancelled RFQ are out.
  assert.deepEqual(offers.map((entry) => entry.id), ['rfq:R2:i4', 'rfq:R1:i1']);
  assert.deepEqual([offers[1].line.rate, offers[1].boqQty, offers[1].validUntil], ['5', 100, '2026-12-10']);
  assert.deepEqual(poRfqOffers(RFQS, 'v2', BOQ_QTY), []);
  assert.deepEqual(poRfqOffers(RFQS, '', BOQ_QTY), []);
  assert.deepEqual([...quotedItemCounts(RFQS)], [['v1', 2]]);
});

const INDENTS = [
  {
    id: 'IND1',
    indentNumber: 'IND-20261201-A',
    items: [
      { boqItemId: 'B1', boqSlNo: '1.1', description: 'Zebra conductor', unit: 'Km', requestedQty: 100 },
      { lineId: 'ln9', nonBoq: true, description: 'Grease', unit: 'Kg', requestedQty: '5' },
      { nonBoq: true, description: 'Rags', unit: 'Kg', requestedQty: 1 },
    ],
  },
  { id: 'IND2', indentNumber: 'IND-20261210-B', items: [{ boqItemId: 'B1', description: 'Zebra conductor', unit: 'Km', requestedQty: 20 }] },
];

test('indent lines come with what is left of them, and keep an id of their own', () => {
  const taken = orderedFromIndents([
    { status: 'Issued', items: [{ sourceIndentId: 'IND1', boqItemId: 'B1', description: 'Zebra conductor', qty: 130 }] },
  ]);
  const offers = poIndentOffers(INDENTS, taken, BOQ_QTY);
  assert.deepEqual(offers.map((entry) => entry.id), ['indent:IND2:B1', 'indent:IND1:B1', 'indent:IND1:ln9', 'indent:IND1:line2']);
  assert.deepEqual(offers.map((entry) => entry.leftQty), [20, 0, 5, 1]);
  assert.deepEqual([offers[1].orderedQty, offers[2].boqQty], [130, null]);
  assert.deepEqual(offers.map(isFullyOrdered), [false, true, false, false]);
  assert.equal(isFullyOrdered({ orderedQty: 0, leftQty: 0 }), false);
  assert.deepEqual([...indentedQtyByBoqItem(INDENTS)], [['B1', 120]]);
});

test('the BOQ offers its supply items in number order, with what is left', () => {
  const boqItems = [
    { id: 'B10', 'ERP SL NO': '10', 'Scope 2': 'Supply', Description: 'Insulator', QTY: '50', 'Budget Price': 7, 'Unit Rate': 8, MDL: 'Yes' },
    { id: 'B2', 'ERP SL NO': 2, 'Scope 2': ' SUPPLY ', Description: 'Tower', QTY: 5, MDL: 'no' },
    { id: 'B3', 'ERP SL NO': 3, 'Scope 2': 'Erection', Description: 'Stringing', QTY: 5 },
  ];
  const offers = poBoqOffers(boqItems, new Map([['B10', 45.5], ['B2', 9]]), new Map([['B10', 20]]));
  assert.deepEqual(offers.map((entry) => entry.id), ['boq:B2', 'boq:B10']);
  assert.deepEqual(offers.map((entry) => entry.leftQty), [0, 4.5]);
  assert.deepEqual([offers[1].indentedQty, offers[1].budgetPrice, offers[1].unitRate], [20, 7, 8]);
  assert.deepEqual([...drawingBoqItemIds(boqItems)], ['B10']);
  assert.deepEqual(searchOffers(offers, ' insul 10 ').map((entry) => entry.id), ['boq:B10']);
  assert.equal(searchOffers(offers, '  '), offers);
});

test('the quotes behind the order are named once each', () => {
  const lines = poRfqOffers(RFQS, 'v1', BOQ_QTY).map((entry) => entry.line);
  const behind = quotesOnOrder([...lines, lines[0], { source: 'boq', rfqId: '' }], RFQS, 'v1');
  assert.deepEqual(behind.map((entry) => entry.rfqNumber), ['RFQ-20261215-B', 'RFQ-20261201-A']);
  assert.deepEqual(quotesOnOrder(lines, RFQS, 'v2'), []);
});

test('a kept draft leaves out what was ordered since and keeps what was typed', () => {
  const [open] = poRfqOffers(RFQS, 'v1', BOQ_QTY);
  const manual = { ...open.line, id: 'manual:x', source: 'manual' };
  const draft = {
    savedAt: 1,
    header: { vendorId: 'v1', terms: 'Kept' },
    lines: [{ ...open.line, qty: '7', rate: '8', description: 'Old name' }, { ...open.line, id: 'rfq:R1:i2' }, manual],
    reviewIds: [],
  };
  const offered = (vendorId) => new Map(poRfqOffers(RFQS, vendorId, BOQ_QTY).map((entry) => [entry.id, entry.line]));
  const revived = revivePoDraft(draft, new Set(['v1']), offered);
  assert.equal(revived.dropped, 1);
  assert.deepEqual(revived.draft.lines, [{ ...open.line, qty: '7', rate: '8' }, manual]);

  // Without its vendor, nothing quoted by the vendor can stay.
  const gone = revivePoDraft(draft, new Set(), offered);
  assert.deepEqual([gone.dropped, gone.draft.header.vendorId, gone.draft.header.terms], [2, '', 'Kept']);
});
