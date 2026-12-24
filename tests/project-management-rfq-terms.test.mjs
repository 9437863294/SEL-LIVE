import assert from 'node:assert/strict';
import test from 'node:test';

const { compareQuotes } = await import('../src/lib/project-management-rfq-comparison.ts');
const { awardCautions, comparisonTerms, isLowestOverall, rankLabel, rateNote } = await import(
  '../src/lib/project-management-rfq-terms.ts'
);
const { comparisonSheets } = await import('../src/lib/project-management-rfq-workbook.ts');

const item = (rfqItemId, extra = {}) => ({
  rfqItemId,
  qty: 10,
  unit: 'Nos',
  description: `Item ${rfqItemId}`,
  boqItemId: `boq-${rfqItemId}`,
  boqSlNo: `1.${rfqItemId}`,
  ...extra,
});
const quote = (vendorId, rates, extra = {}) => ({
  id: vendorId,
  vendorId,
  vendorName: `Vendor ${vendorId}`,
  status: 'Received',
  items: Object.entries(rates).map(([rfqItemId, rate]) => ({ rfqItemId, rate, amount: 0 })),
  totalAmount: 0,
  ...extra,
});
const compare = (items, quotes, boqRateOf = () => 0, vendorIds = quotes.map((entry) => entry.vendorId)) =>
  compareQuotes({ rfq: { items, vendorIds, vendorNames: vendorIds.map((id) => `Vendor ${id}`) }, quotes, boqRateOf });

const items = [item('1'), item('2')];
const three = compare(
  items,
  [
    quote('part', { 1: 40, 2: 0 }, { totalAmount: 400 }),
    quote('dear', { 1: 60, 2: 60 }, { totalAmount: 1200, freightAmount: 50, gstPct: 18, validityDate: '2026-12-01' }),
    quote('low', { 1: 50, 2: 50 }, { totalAmount: 1000, discountAmount: 100, paymentTerms: ' 30 days ' }),
  ],
  () => 50,
);
const rows = Object.fromEntries(comparisonTerms(three, '2026-12-23').map((row) => [row.key, row.cells]));
const texts = (key) => rows[key].map((cell) => cell.text);

test('vendors are placed only against whole quotes', () => {
  assert.deepEqual(three.vendors.map((vendor) => rankLabel(three, vendor)), ['L1, lowest', 'L2', '1 of 2 items']);
  assert.deepEqual(three.vendors.map((vendor) => isLowestOverall(three, vendor)), [true, false, false]);
});

test('a single whole quote is not called the lowest', () => {
  const alone = compare(items, [quote('a', { 1: 5, 2: 5 }, { totalAmount: 100 }), quote('b', { 1: 5 }, { totalAmount: 50 })]);
  assert.deepEqual(alone.vendors.map((vendor) => rankLabel(alone, vendor)), ['Only full quote', '1 of 2 items']);
  assert.equal(isLowestOverall(alone, alone.vendors[0]), false);
  assert.equal(comparisonTerms(alone, '2026-12-23').some((row) => row.key === 'above'), false);
});

test('a rate says whether it is the lowest or the only one', () => {
  const [first, second] = three.lines;
  // Vendors in order: low, dear, part.
  assert.deepEqual(first.cells.map((cell) => rateNote(three, first, cell)), ['', '', 'Lowest']);
  assert.equal(second.cells[2], null);
  const pair = compare(items, [quote('a', { 1: 5 }), quote('b', { 2: 6 })]);
  assert.equal(rateNote(pair, pair.lines[0], pair.lines[0].cells.find(Boolean)), 'Only quote');
  const single = compare(items, [quote('a', { 1: 5 })]);
  assert.equal(rateNote(single, single.lines[0], single.lines[0].cells[0]), '');
});

test('what a vendor did not say is said to be missing, never zero', () => {
  assert.deepEqual(texts('freight'), ['None added', '₹50', 'None added']);
  assert.deepEqual(texts('gst'), ['Not given', '18%', 'Not given']);
  assert.deepEqual(texts('cash'), ['₹900, no GST given', '₹1,475', '₹400, no GST given']);
  assert.deepEqual(texts('payment'), ['30 days', 'Not given', 'Not given']);
  assert.deepEqual(texts('discount'), ['− ₹100', 'None', 'None']);
  assert.equal(rows.remarks, undefined);
});

test('a part quote shows what it covers and is compared with nothing', () => {
  assert.deepEqual(texts('landed'), ['₹900', '₹1,250', '₹400 for 1 of 2 items']);
  assert.deepEqual(texts('above'), ['Lowest', '₹350 (38.9%)', 'Not compared']);
  assert.deepEqual(texts('boq'), ['₹100 below', '₹250 above', 'Not compared']);
  assert.deepEqual(rows.landed.map((cell) => cell.tone), ['best', undefined, undefined]);
});

test('a quote past its validity says so', () => {
  assert.deepEqual(rows.validity.map((cell) => cell.tone), ['missing', 'warn', 'missing']);
  assert.match(texts('validity')[1], /^01 Dec 2026, expired$/);
});

test('an award is questioned for what it costs more, a changed quote and an expired one', () => {
  const quotes = three.vendors.map((vendor) => vendor.quote);
  const cautions = (vendorId, rates) =>
    awardCautions({
      vendorId,
      items: Object.entries(rates).map(([rfqItemId, rate]) => ({ rfqItemId, rate, qty: 10 })),
      quotes,
      today: '2026-12-23',
    });
  assert.deepEqual(cautions('low', { 2: 50 }), []);
  assert.deepEqual(cautions('low', { 1: 50 }), ['1 item is above the lowest rate quoted: ₹100 (25%) more in all.']);
  const dear = cautions('dear', { 1: 58, 2: 60 });
  assert.equal(dear.length, 3);
  assert.match(dear[0], /^2 items are above the lowest rate quoted: ₹280 /);
  assert.match(dear[1], /1 item now has another rate/);
  assert.match(dear[2], /valid until 01 Dec 2026/);
  assert.deepEqual(cautions('unknown', { 3: 5 }), []);
});

test('without BOQ rates there is no BOQ row', () => {
  const plain = compare(items, [quote('a', { 1: 5, 2: 5 })]);
  assert.equal(comparisonTerms(plain, '2026-12-23').some((row) => row.key === 'boq'), false);
});

test('the Excel file says "Not quoted" and lists who has yet to answer', () => {
  const awaited = compare(
    [item('1', { awardedVendorId: 'a', awardedVendorName: 'Vendor a', awardedRate: 5 }), item('2', { nonBoq: true, boqSlNo: '' })],
    [quote('a', { 1: 5 }, { totalAmount: 50, validityDate: '2026-12-31', gstPct: 18 }), quote('b', { 1: 6, 2: 7 }, { totalAmount: 130 })],
    () => 0,
    ['a', 'b', 'c'],
  );
  const [rates, vendors] = comparisonSheets(awaited);
  assert.deepEqual(rates.rows.map((row) => [row.boqSlNo, row.rate0, row.rate1, row.lowestFrom, row.awardedTo]), [
    ['1.1', 6, 5, 'Vendor a', 'Vendor a'],
    ['Non-BOQ', 7, 'Not quoted', 'Vendor b', ''],
    [undefined, undefined, undefined, undefined, undefined],
  ]);
  assert.deepEqual([rates.rows[2].description, rates.rows[2].amount0, rates.rows[2].amount1], ['Basic total', 130, 50]);
  assert.deepEqual(vendors.rows.map((row) => [row.vendor, row.quote, row.position]), [
    ['Vendor b', 'Received', 'Only full quote'],
    ['Vendor a', 'Received', '1 of 2 items'],
    ['Vendor c', 'Waiting', undefined],
  ]);
  // Every column has a key of its own, or one vendor's figures would land under another's name.
  const keys = rates.columns.map((column) => column.key);
  assert.equal(new Set(keys).size, keys.length);
});
