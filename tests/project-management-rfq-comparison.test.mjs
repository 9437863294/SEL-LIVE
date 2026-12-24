import assert from 'node:assert/strict';
import test from 'node:test';

const {
  awardGroups,
  awardOutcome,
  checkAward,
  compareQuotes,
  lowestChoices,
  vendorChoices,
} = await import('../src/lib/project-management-rfq-comparison.ts');

const item = (rfqItemId, qty, extra = {}) => ({
  rfqItemId,
  qty,
  unit: 'Nos',
  description: `Item ${rfqItemId}`,
  boqItemId: `boq-${rfqItemId}`,
  boqSlNo: rfqItemId,
  sourceIndentId: 'indent-1',
  sourceIndentNumber: 'IND-1',
  ...extra,
});

const quote = (vendorId, rates, extra = {}) => {
  const items = Object.entries(rates).map(([rfqItemId, rate]) => ({ rfqItemId, rate, amount: 0 }));
  return { id: vendorId, vendorId, vendorName: `Vendor ${vendorId}`, status: 'Received', items, totalAmount: 0, ...extra };
};

const compare = (items, quotes, extra = {}) =>
  compareQuotes({
    rfq: { items, vendorIds: quotes.map((entry) => entry.vendorId), vendorNames: [], ...extra.rfq },
    quotes,
    boqRateOf: extra.boqRateOf ?? (() => 0),
  });

test('an item left blank is a missing quote, never the lowest', () => {
  // A blank rate is stored as 0; taking it for the minimum used to leave nobody marked lowest.
  const result = compare([item('1', 10)], [
    quote('a', { 1: 0 }, { totalAmount: 0 }),
    quote('b', { 1: 12 }, { totalAmount: 120 }),
    quote('c', { 1: 15 }, { totalAmount: 150 }),
  ]);
  assert.deepEqual(result.vendors.map((vendor) => vendor.vendorId), ['b', 'c', 'a']);
  assert.equal(result.lines[0].lowestRate, 12);
  assert.deepEqual(
    result.lines[0].cells.map((cell) => (cell ? [cell.rate, cell.amount, cell.isLowest] : null)),
    [[12, 120, true], [15, 150, false], null],
  );
});

test('lowest overall is between the vendors who priced every item', () => {
  const items = [item('1', 1), item('2', 1)];
  const result = compare(items, [
    quote('part', { 1: 10, 2: 0 }, { totalAmount: 10 }),
    quote('dear', { 1: 60, 2: 60 }, { totalAmount: 120 }),
    quote('low', { 1: 50, 2: 50 }, { totalAmount: 100, freightAmount: 5 }),
  ]);
  assert.equal(result.lowestLandedCost, 105);
  assert.deepEqual(result.vendors.map((vendor) => [vendor.vendorId, vendor.rank, vendor.aboveLowest]), [
    ['low', 1, 0],
    ['dear', 2, 15],
    ['part', 0, null],
  ]);
});

test('equal costs share a rank', () => {
  const result = compare([item('1', 1)], [
    quote('b', { 1: 10 }, { totalAmount: 10 }),
    quote('a', { 1: 10 }, { totalAmount: 10 }),
    quote('c', { 1: 11 }, { totalAmount: 11 }),
  ]);
  assert.deepEqual(result.vendors.map((vendor) => [vendor.vendorId, vendor.rank]), [['a', 1], ['b', 1], ['c', 2]]);
});

test('no complete quote means no lowest overall', () => {
  const result = compare([item('1', 1), item('2', 1)], [quote('a', { 1: 10 }, { totalAmount: 10 })]);
  assert.equal(result.lowestLandedCost, null);
  assert.equal(result.vendors[0].rank, 0);
});

test('a stored landed cost and cash outflow are used as they are', () => {
  const [vendor] = compare([item('1', 1)], [
    quote('a', { 1: 10 }, { totalAmount: 10, landedCost: 14, cashOutflowInclGst: 17, gstPct: 18 }),
  ]).vendors;
  assert.equal(vendor.landedCost, 14);
  assert.equal(vendor.cashOutflow, 17);
});

test('the BOQ value is compared only when the BOQ prices every item', () => {
  const items = [item('1', 2), item('2', 1, { boqItemId: '', nonBoq: true })];
  const quotes = [quote('a', { 1: 60, 2: 500 }, { totalAmount: 620 })];
  const part = compare(items, quotes, { boqRateOf: () => 50 });
  assert.deepEqual(part.boq, { value: 100, pricedItems: 1, isComplete: false });
  assert.equal(part.vendors[0].aboveBoq, null);
  assert.deepEqual(part.lines.map((line) => line.boqRate), [50, null]);

  const whole = compare([items[0]], [quote('a', { 1: 60 }, { totalAmount: 120 })], { boqRateOf: () => 50 });
  assert.equal(whole.vendors[0].aboveBoq, 20);
});

test('vendors still to answer are named from the RFQ', () => {
  const result = compare([item('1', 1)], [
    quote('a', { 1: 10 }, { totalAmount: 10 }),
    { ...quote('b', {}), status: 'Pending', vendorName: '' },
  ], { rfq: { vendorIds: ['a', 'b', 'c'], vendorNames: ['A', 'B Steel', 'C Steel'] } });
  assert.deepEqual(result.awaiting, [
    { vendorId: 'b', vendorName: 'B Steel' },
    { vendorId: 'c', vendorName: 'C Steel' },
  ]);
});

const threeItems = [item('1', 10), item('2', 4), item('3', 1, { poId: 'po-1', awardedVendorId: 'a' })];
const twoQuotes = [
  quote('a', { 1: 5, 2: 9, 3: 1 }, { totalAmount: 87 }),
  quote('b', { 1: 6, 2: 8.335, 3: 2 }, { totalAmount: 95.34 }),
];

test('the quick choices leave out what is already ordered', () => {
  const result = compare(threeItems, twoQuotes);
  assert.deepEqual(lowestChoices(result), { 1: 'a', 2: 'b' });
  assert.deepEqual(vendorChoices(result, 'b'), { 1: 'b', 2: 'b' });
  assert.deepEqual(vendorChoices(result, 'nobody'), {});
});

test('a tie on an item goes to the vendor better placed overall', () => {
  const result = compare([item('1', 1), item('2', 1)], [
    quote('x', { 1: 10, 2: 30 }, { totalAmount: 40 }),
    quote('y', { 1: 10, 2: 20 }, { totalAmount: 30 }),
  ]);
  assert.equal(lowestChoices(result)['1'], 'y');
});

test('choices become one award per vendor, at the quoted rate, to the paisa', () => {
  const groups = awardGroups(threeItems, twoQuotes, { 1: 'a', 2: 'b', 3: 'b', gone: 'a' });
  assert.deepEqual(
    groups.map((group) => [group.vendorId, group.items.map((entry) => [entry.rfqItemId, entry.rate, entry.amount])]),
    [['a', [['1', 5, 50]]], ['b', [['2', 8.335, 33.34]]]],
  );
  assert.deepEqual(awardGroups(threeItems, twoQuotes, { 1: 'unknown' }), []);
});

test('an item is never awarded to a vendor who gave no rate for it', () => {
  const quotes = [quote('a', { 1: 5, 2: 0 }, { totalAmount: 50 })];
  assert.deepEqual(
    awardGroups(threeItems, quotes, { 1: 'a', 2: 'a' }).flatMap((group) => group.items.map((entry) => entry.rfqItemId)),
    ['1'],
  );
});

test("each vendor's group has its share of what that vendor quoted besides the rates", () => {
  const priced = (vendorId, amounts, extra) => ({
    ...quote(vendorId, {}, extra),
    items: Object.entries(amounts).map(([rfqItemId, amount]) => ({ rfqItemId, rate: 1, amount })),
  });
  const items = [item('1', 10), item('2', 4), item('3', 1)];
  const quotes = [
    priced('a', { 1: 300, 2: 100 }, { discountAmount: 40, freightAmount: 10.01, gstPct: 18, paymentTerms: '30 days' }),
    priced('b', { 3: 50 }, { insuranceAmount: 7 }),
  ];
  assert.deepEqual(
    awardGroups(items, quotes, { 1: 'a', 3: 'b' }).map((group) => group.terms),
    [{ discountAmount: 30, freightAmount: 7.51, gstPct: 18, paymentTerms: '30 days' }, { insuranceAmount: 7 }],
  );
  assert.equal(awardGroups(items, quotes, { 1: 'a', 2: 'a' })[0].terms.freightAmount, 10.01);
});

test('an award comes to what was kept with it, whatever the quote says since', () => {
  const quotes = [{ ...quote('a', { 1: 10 }), items: [{ rfqItemId: '1', rate: 10, amount: 100 }], freightAmount: 50 }];
  const award = { vendorId: 'a', items: [{ rfqItemId: '1' }], totalAmount: 100 };
  const outcome = (over, from = quotes) => {
    const { terms, value } = awardOutcome({ ...award, ...over }, from);
    return [terms, value.payable];
  };
  assert.deepEqual(outcome({ quoteTerms: { freightAmount: 20, gstPct: 10 } }), [{ freightAmount: 20, gstPct: 10 }, 132]);
  assert.deepEqual(outcome({ quoteTerms: {} }), [{}, 100]);
  // From before the terms were kept: as the quote is now, if it can be read.
  assert.deepEqual(outcome({}), [{ freightAmount: 50 }, 150]);
  assert.deepEqual(outcome({}, null), [{}, 100]);
});

test('an award is checked item by item against the lowest rate quoted', () => {
  const award = [{ rfqItemId: '1', qty: 10, rate: 6 }, { rfqItemId: '2', qty: 4, rate: 8.335 }];
  const check = checkAward(award, twoQuotes);
  assert.equal(check.itemsAboveLowest, 1);
  assert.equal(check.extraCost, 10);
  assert.equal(check.extraPct.toFixed(1), '12.0');
  assert.deepEqual(check.lowest.get('1'), { rate: 5, vendorNames: ['Vendor a'] });
});

test('with no quotes to compare against, an award is over nothing', () => {
  const check = checkAward([{ rfqItemId: '1', qty: 1, rate: 6 }], []);
  assert.deepEqual([check.extraCost, check.extraPct, check.itemsAboveLowest, check.lowest.size], [0, 0, 0, 0]);
});
