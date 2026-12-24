import assert from 'node:assert/strict';
import test from 'node:test';

const {
  EMPTY_PO_HEADER,
  PO_HEADER_FIELDS,
  addToTerms,
  awardRfqItems,
  buildPoItems,
  checkPoHeader,
  checkPoLines,
  firstPoLineError,
  headerOfPo,
  headerOfQuote,
  isBlankPoLine,
  isPoQuoteExpired,
  lineFromBoq,
  lineFromIndent,
  lineFromRfq,
  manualLine,
  orderedFromIndent,
  orderedFromIndents,
  poFormContent,
  poLineAmount,
  poOrderBreakdown,
  poOrderTotal,
  poQuoteFacts,
  poQuoteTerms,
  poTermValue,
  readPoDraft,
  storedPoHeader,
  withoutQuoted,
  withoutTerms,
  writePoDraft,
} = await import('../src/lib/project-management-po-form.ts');

const RFQ = { id: 'R1', rfqNumber: 'RFQ-1' };
const RFQ_ITEM = {
  rfqItemId: 'i1',
  sourceIndentId: 'IND1',
  sourceIndentNumber: 'IND-1',
  boqItemId: 'B1',
  boqSlNo: '1.1',
  description: 'Zebra conductor',
  unit: 'Km',
  qty: 100,
};
const INDENT = { id: 'IND2', indentNumber: 'IND-2' };

const EMPTY = { boqQty: new Map(), orderedQty: new Map(), fromIndents: new Map(), openRfqLines: new Set(['rfq:R1:i1']) };
const notes = (check, tone) => check.notes.filter((note) => !tone || note.tone === tone).map((note) => note.text);

test('a line amount is to the paisa and the order is its lines added up', () => {
  assert.equal(poLineAmount({ qty: '3', rate: '10.015' }), 30.05);
  assert.equal(poLineAmount({ qty: '1,250.5', rate: '2' }), 2501);
  assert.equal(poLineAmount({ qty: 'x', rate: '2' }), 0);
  const lines = [lineFromRfq(RFQ, RFQ_ITEM, 12.75), { ...manualLine('m'), description: 'Tape', qty: '2', rate: '5' }, manualLine('blank')];
  assert.equal(poOrderTotal(lines), 1285);
  assert.deepEqual(poOrderBreakdown(lines), {
    groups: [
      { source: 'rfq', label: 'RFQ quotes', count: 1, amount: 1275 },
      { source: 'manual', label: 'Typed in', count: 1, amount: 10 },
    ],
    count: 2,
    total: 1285,
  });
});

test('a blank typed line is left out, one begun is asked to be finished', () => {
  const begun = { ...manualLine('a'), unit: 'Nos' };
  const lines = [manualLine('b'), begun];
  assert.ok(isBlankPoLine(lines[0]));
  const checks = checkPoLines(lines, EMPTY);
  assert.deepEqual(checks.get('manual:b').errors, {});
  assert.deepEqual(Object.keys(checks.get('manual:a').errors), ['description', 'qty']);
  assert.deepEqual(firstPoLineError(lines, checks), { lineId: 'manual:a', field: 'description' });
  assert.equal(firstPoLineError([manualLine('b')], checkPoLines([manualLine('b')], EMPTY)), null);
});

test('what is left to order follows every line for the item and the other orders', () => {
  const context = { ...EMPTY, boqQty: new Map([['B1', 1000]]), orderedQty: new Map([['B1', 850]]) };
  const fromBoq = { ...lineFromBoq({ id: 'B1', Description: 'Zebra conductor', Unit: 'Km', 'BOQ SL No': '1.1' }), qty: '60', rate: '1' };
  const lines = [lineFromRfq(RFQ, RFQ_ITEM, 12.75), fromBoq];
  const checks = checkPoLines(lines, context);
  for (const line of lines) {
    const check = checks.get(line.id);
    assert.deepEqual([check.boqQty, check.otherQty, check.thisQty, check.leftQty], [1000, 850, 160, -10]);
  }
  assert.match(notes(checks.get(fromBoq.id), 'warning')[0], /^10 Km more than the BOQ has: 1,000 in the BOQ, 850 on other orders, 160 on this one\.$/);
  // Crumbs of 0.1 + 0.2 are not "over".
  const crumbs = checkPoLines([{ ...fromBoq, qty: '0.1' }], { ...EMPTY, boqQty: new Map([['B1', 0.3]]), orderedQty: new Map([['B1', 0.2]]) });
  assert.ok(Object.is(crumbs.get(fromBoq.id).leftQty, 0));
});

test('the same thing twice is pointed out, by BOQ item or by what was typed', () => {
  const lines = [
    lineFromRfq(RFQ, RFQ_ITEM, 12.75),
    { ...lineFromBoq({ id: 'B1' }), qty: '1', rate: '1' },
    { ...manualLine('a'), description: 'Binding  Tape', unit: 'Nos', qty: '1', rate: '1' },
    { ...manualLine('b'), description: 'binding tape', unit: 'nos', qty: '1', rate: '1' },
    { ...manualLine('c'), description: 'binding tape', unit: 'kg', qty: '1', rate: '1' },
  ];
  const checks = checkPoLines(lines, EMPTY);
  assert.ok(notes(checks.get(lines[0].id)).some((text) => text.includes('also on line 2')));
  assert.ok(notes(checks.get('manual:a')).some((text) => text.includes('same as line 4')));
  assert.deepEqual(notes(checks.get('manual:c')), []);
});

test('an RFQ line warns when part of it is ordered, and tells of another rate', () => {
  const line = { ...lineFromRfq(RFQ, RFQ_ITEM, 12.75), qty: '60', rate: '13' };
  const texts = notes(checkPoLines([line], EMPTY).get(line.id));
  assert.match(texts[0], /asks for 100 Km.*the other 40 Km cannot be ordered/);
  assert.equal(texts[1], 'The vendor quoted ₹12.75.');
  const full = lineFromRfq(RFQ, RFQ_ITEM, 12.75);
  assert.deepEqual(notes(checkPoLines([full], EMPTY).get(full.id)), []);
});

test('an RFQ item another order took has to come off', () => {
  const line = lineFromRfq(RFQ, RFQ_ITEM, 12.75);
  const checks = checkPoLines([line], { ...EMPTY, openRfqLines: new Set() });
  assert.match(checks.get(line.id).errors.line, /can no longer be ordered/);
  assert.deepEqual(firstPoLineError([line], checks), { lineId: line.id, field: 'line' });
});

test('no rate is said, not refused', () => {
  const line = { ...lineFromBoq({ id: 'B9', 'Budget Price': '' }), qty: '5' };
  assert.equal(line.rate, '');
  const check = checkPoLines([line], EMPTY).get(line.id);
  assert.deepEqual(check.errors, {});
  assert.deepEqual(notes(check, 'warning'), ['No rate yet, so this line adds nothing to the order value.']);
});

test('an indent line starts from what other orders have left of it', () => {
  const orders = [
    { status: 'Issued', items: [{ sourceIndentId: 'IND2', boqItemId: 'B1', description: 'x', qty: 75, cancelledQty: 15 }] },
    { status: 'Cancelled', items: [{ sourceIndentId: 'IND2', boqItemId: 'B1', description: 'x', qty: 30 }] },
    { status: 'Draft', items: [{ sourceIndentId: 'IND2', boqItemId: '', description: 'Grease', qty: '4' }] },
  ];
  const fromIndents = orderedFromIndents(orders);
  const item = { boqItemId: 'B1', description: 'Zebra', unit: 'Km', requestedQty: 100, budgetPrice: 9 };
  assert.equal(orderedFromIndent(fromIndents, 'IND2', item), 60);
  assert.equal(orderedFromIndent(fromIndents, 'IND2', { description: 'grease' }), 4);
  assert.equal(orderedFromIndent(fromIndents, 'IND9', item), 0);

  const line = lineFromIndent(INDENT, 'ln1', item, 60);
  assert.deepEqual([line.qty, line.rate, line.askedQty], ['40', '9', 100]);
  assert.equal(lineFromIndent(INDENT, 'ln1', item, 100).qty, '100');
  const context = { ...EMPTY, fromIndents };
  assert.deepEqual(notes(checkPoLines([line], context).get(line.id)), ['60 Km of this indent line is already on other orders.']);
  const over = { ...line, qty: '50' };
  assert.match(notes(checkPoLines([over], context).get(line.id), 'warning')[0], /comes to 10 Km more than the indent asks for/);
});

const settingOf = (overrides = {}) => (field) => ({ visible: true, required: false, label: field, ...overrides[field] });
const HEADER = {
  ...EMPTY_PO_HEADER,
  vendorId: 'v1',
  poDate: '2026-12-23',
  startDate: '2026-12-23',
  endDate: '2027-01-31',
};

test('the header asks for what is required and shown, and nothing else', () => {
  const required = { vendorId: { required: true, label: 'Supplier' }, warrantyMonths: { required: true, label: 'Warranty (Months)' } };
  assert.deepEqual(checkPoHeader(HEADER, settingOf(required)), { warrantyMonths: 'Warranty (Months) is required.' });
  // Filled in, it is satisfied: the old check never looked at these four and could not be passed.
  assert.deepEqual(checkPoHeader({ ...HEADER, warrantyMonths: '18' }, settingOf(required)), {});
  assert.deepEqual(checkPoHeader(HEADER, settingOf({ warrantyMonths: { required: true, visible: false } })), {});
  assert.deepEqual(checkPoHeader({ ...HEADER, vendorId: '' }, settingOf(required)).vendorId, 'Supplier is required.');
});

test('dates in the wrong order and impossible percentages are caught', () => {
  assert.equal(
    checkPoHeader({ ...HEADER, endDate: '2026-12-01' }, settingOf({ startDate: { label: 'Start Date' } })).endDate,
    'This is before the start date.',
  );
  assert.equal(checkPoHeader({ ...HEADER, ldCapPct: '110' }, settingOf()).ldCapPct, 'This cannot be above 100%.');
  assert.equal(checkPoHeader({ ...HEADER, warrantyMonths: '-1' }, settingOf()).warrantyMonths, 'This cannot be below zero.');
  assert.deepEqual([poTermValue(''), poTermValue('0'), poTermValue('0.5')], [null, 0, 0.5]);
});

test('a discount is held to what the items come to, and charges and GST to what makes sense', () => {
  const errorsOf = (patch, basic) => checkPoHeader({ ...HEADER, ...patch }, settingOf(), basic);
  assert.deepEqual(errorsOf({ discountAmount: '501' }, 500), { discountAmount: 'This is more than the items come to.' });
  assert.deepEqual(errorsOf({ discountAmount: '500' }, 500), {});
  assert.deepEqual(errorsOf({ discountAmount: '500' }), {});
  assert.deepEqual(errorsOf({ freightAmount: '-1', gstPct: '180' }, 500), {
    freightAmount: 'This cannot be below zero.',
    gstPct: 'This cannot be above 100%.',
  });
});

test('every field of the form is in the registry, stored, and read back as it was typed', async () => {
  const { PM_FORM_REGISTRY } = await import('../src/lib/project-management-field-registry.ts');
  assert.deepEqual(PM_FORM_REGISTRY.poNew.fields.map((field) => field.key).sort(), [...PO_HEADER_FIELDS].sort());
  assert.deepEqual(Object.keys(EMPTY_PO_HEADER).sort(), [...PO_HEADER_FIELDS].sort());
  const typed = { ...HEADER, billToGstin: '21AAAAA0000A1Z5', deliverTo: ' Store, Kesinga ', discountAmount: '1,500.50', gstPct: '18', paymentTerms: '30 days ', deliveryTime: '4 weeks' };
  const stored = storedPoHeader(typed);
  assert.deepEqual(
    [stored.billToGstin, stored.deliverTo, stored.discountAmount, stored.gstPct, stored.freightAmount, stored.paymentTerms],
    ['21AAAAA0000A1Z5', 'Store, Kesinga', 1500.5, 18, null, '30 days'],
  );
  assert.deepEqual(headerOfPo({ ...stored, vendorId: 'v1' }), { ...typed, deliverTo: 'Store, Kesinga', discountAmount: '1500.5', paymentTerms: '30 days' });
  // An order from before these fields has none of them.
  assert.equal(headerOfPo({ vendorId: 'v1' }).gstPct, '');
  assert.deepEqual(headerOfQuote({ freightAmount: 2460.63, gstPct: 18, paymentTerms: 'Advance' }), { freightAmount: '2460.63', gstPct: '18', paymentTerms: 'Advance' });
});

test('the stored lines keep the fields each source has always had', () => {
  const boqQty = new Map([['B1', 1000]]);
  const lines = [
    lineFromRfq(RFQ, RFQ_ITEM, 12.75),
    lineFromIndent(INDENT, 'ln1', { nonBoq: true, description: 'Grease', unit: 'Kg', requestedQty: 5 }),
    { ...lineFromBoq({ id: 'B1', Description: 'Zebra', Unit: 'Km' }), qty: '2', rate: '3' },
    manualLine('blank'),
    { ...manualLine('m'), description: ' Tape ', unit: ' Nos ', qty: '1', rate: '2' },
  ];
  assert.deepEqual(buildPoItems(lines, boqQty), [
    {
      description: 'Zebra conductor',
      unit: 'Km',
      qty: 100,
      rate: 12.75,
      amount: 1275,
      rfqItemId: 'i1',
      sourceRfqId: 'R1',
      sourceRfqNumber: 'RFQ-1',
      sourceIndentId: 'IND1',
      sourceIndentNumber: 'IND-1',
      indentQty: 100,
      boqItemId: 'B1',
      boqQty: 1000,
    },
    {
      description: 'Grease',
      unit: 'Kg',
      qty: 5,
      rate: 0,
      amount: 0,
      sourceIndentId: 'IND2',
      sourceIndentNumber: 'IND-2',
      indentQty: 5,
      boqItemId: '',
    },
    { description: 'Zebra', unit: 'Km', qty: 2, rate: 3, amount: 6, boqItemId: 'B1', boqQty: 1000 },
    { description: 'Tape', unit: 'Nos', qty: 1, rate: 2, amount: 2 },
  ]);
  // Nothing undefined, which Firestore refuses.
  for (const item of buildPoItems(lines, boqQty)) for (const value of Object.values(item)) assert.notEqual(value, undefined);
});

test('an award never takes an item that already has an order', () => {
  const rfq = { status: 'Sent', items: [{ ...RFQ_ITEM }, { ...RFQ_ITEM, rfqItemId: 'i2', poId: 'PO9', awardedVendorId: 'v9' }] };
  const award = (rfqItemId) => ({ rfqItemId, awardedVendorId: 'v1', awardedVendorName: 'Alpha', awardedRate: 1, awardedAmount: 2 });
  assert.deepEqual(awardRfqItems(rfq, [award('i2'), award('gone')], 'PO1').taken, ['i2', 'gone']);
  const done = awardRfqItems(rfq, [award('i1')], 'PO1');
  assert.deepEqual([done.taken.length, done.status, done.items[0].poId, done.items[1].poId], [0, 'Awarded', 'PO1', 'PO9']);
  const partly = awardRfqItems({ status: 'Sent', items: [{ ...RFQ_ITEM }, { ...RFQ_ITEM, rfqItemId: 'i2' }] }, [award('i1')], 'PO1');
  assert.equal(partly.status, 'Partially Awarded');
  assert.equal(awardRfqItems({ status: 'Sent', items: [{ ...RFQ_ITEM }] }, [], 'PO1').status, 'Sent');
});

test('what a vendor quoted besides the rates is repeated, and added to the terms once', () => {
  const quote = { paymentTerms: '30 days', deliveryTime: '', validityDate: '2026-12-01', freightAmount: 1000, discountAmount: 0, gstPct: 18 };
  assert.deepEqual(poQuoteFacts(quote).map((fact) => fact.label), ['Payment', 'Valid until', 'Freight', 'GST']);
  const block = poQuoteTerms('RFQ-1', quote);
  assert.equal(block, 'As quoted for RFQ-1:\nPayment: 30 days\nFreight: ₹1,000.00\nGST: 18%');
  const once = addToTerms('Deliver to site.', block);
  assert.equal(once, `Deliver to site.\n\n${block}`);
  assert.equal(addToTerms(once, block), once);
  assert.equal(withoutTerms(once, block), 'Deliver to site.');
  assert.equal(withoutTerms(`${once}\n\nNo part loads.`, block), 'Deliver to site.\n\nNo part loads.');
  assert.equal(withoutTerms('Payment: 45 days ', block), 'Payment: 45 days ');
  // What the form has a field for goes there, not into the text.
  assert.equal(poQuoteTerms('RFQ-1', quote, (field) => field !== 'gstPct'), 'As quoted for RFQ-1:\nGST: 18%');
  assert.equal(poQuoteTerms('RFQ-1', quote, () => true), '');
  assert.equal(withoutTerms('Payment: 45 days ', ''), 'Payment: 45 days ');
  assert.equal(isPoQuoteExpired(quote, '2026-12-23'), true);
  assert.equal(isPoQuoteExpired(quote, '2026-12-01'), false);
  assert.equal(isPoQuoteExpired({}, '2026-12-23'), false);
});

test('another vendor is not held to what the last one quoted, but to what was typed', () => {
  const header = { ...HEADER, freightAmount: '1000', gstPct: '18', paymentTerms: '45 days', terms: 'FOR site' };
  const emptied = withoutQuoted(header, [{ freightAmount: '1000' }, { freightAmount: '900', gstPct: '18', paymentTerms: '30 days' }]);
  assert.deepEqual(emptied, { ...header, freightAmount: '', gstPct: '' });
  assert.deepEqual(withoutQuoted(header, []), header);
});

test('a kept draft comes back as it was, and anything else is ignored', () => {
  const draft = { savedAt: 5, header: HEADER, lines: [lineFromRfq(RFQ, RFQ_ITEM, 12.75)], reviewIds: ['B1'] };
  assert.deepEqual(readPoDraft(writePoDraft(draft)), draft);
  assert.equal(readPoDraft(null), null);
  assert.equal(readPoDraft('{'), null);
  assert.equal(readPoDraft('{"version":0}'), null);
  assert.deepEqual(readPoDraft('{"version":1,"lines":[null,{"source":"other","id":"x"},{"source":"boq"}],"reviewIds":[1]}').lines, []);
});

test('the form counts as changed only for something typed', () => {
  const untouched = poFormContent(HEADER, [], new Set());
  assert.equal(poFormContent({ ...HEADER, terms: ' ' }, [manualLine('a')], new Set()), untouched);
  assert.notEqual(poFormContent(HEADER, [lineFromRfq(RFQ, RFQ_ITEM, 1)], new Set()), untouched);
});
