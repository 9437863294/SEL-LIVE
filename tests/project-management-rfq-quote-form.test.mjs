import assert from 'node:assert/strict';
import test from 'node:test';

const { quoteFigures, quoteFormFrom, quoteInputOf, quoteProblems } = await import(
  '../src/lib/project-management-rfq-quote-form.ts'
);

const items = [
  { rfqItemId: '1', qty: 3 },
  { rfqItemId: '2', qty: 2 },
];
const blank = quoteFormFrom(undefined, items, '2026-12-23');

test('a quote comes to its rates, less discount, plus the other charges; GST only adds to the cash', () => {
  const figures = quoteFigures(items, {
    rates: { 1: 10.005 },
    discountAmount: 5,
    packingForwardingAmount: 2,
    freightAmount: 10,
    insuranceAmount: 1,
    gstPct: 18,
  });
  assert.deepEqual(figures.items, [
    { rfqItemId: '1', rate: 10.005, amount: 30.02 },
    { rfqItemId: '2', rate: 0, amount: 0 },
  ]);
  assert.equal(figures.totalAmount, 30.02);
  assert.equal(figures.landedCost.toFixed(2), '38.02');
  assert.equal(figures.cashOutflowInclGst.toFixed(2), '44.86');
});

test('a new quote starts empty and dated today', () => {
  assert.equal(blank.submittedDate, '2026-12-23');
  assert.deepEqual(blank.rates, { 1: '', 2: '' });
  assert.equal(blank.gstPct, '');
  // One still waiting for its vendor is as good as new.
  assert.deepEqual(quoteFormFrom({ status: 'Pending', items: [], submittedDate: '2020-01-01' }, items, '2026-12-23'), blank);
});

test('a recorded quote comes back as it was entered, a missing rate as an empty box', () => {
  const form = quoteFormFrom(
    {
      status: 'Received',
      submittedDate: '',
      paymentTerms: '30 days',
      items: [{ rfqItemId: '1', rate: 12.5 }, { rfqItemId: '2', rate: 0 }],
      discountAmount: 0,
      freightAmount: 400,
      gstPct: 18,
    },
    items,
    '2026-12-23',
  );
  assert.deepEqual(form.rates, { 1: '12.5', 2: '' });
  assert.equal(form.submittedDate, '');
  assert.deepEqual([form.discountAmount, form.freightAmount, form.gstPct], ['', '400', '18']);
  const input = quoteInputOf(form);
  assert.deepEqual(input.rates, { 1: 12.5 });
  assert.deepEqual([input.discountAmount, input.freightAmount, input.gstPct], [0, 400, 18]);
});

test('an empty quote points at the first item', () => {
  assert.deepEqual(quoteProblems(blank, items), [
    { field: '1', message: 'Enter the rate of at least one item.', isMissing: true },
  ]);
});

test('what cannot be right is refused, in the order the form shows it', () => {
  const form = {
    ...blank,
    validityDate: '2026-12-01',
    rates: { 1: '10', 2: '-4' },
    discountAmount: '31',
    freightAmount: '-1',
    gstPct: '180',
  };
  assert.deepEqual(quoteProblems(form, items).map((problem) => problem.field), [
    'validityDate',
    '2',
    'discountAmount',
    'freightAmount',
    'gstPct',
  ]);
  assert.deepEqual(quoteProblems({ ...form, validityDate: '', rates: { 1: '10', 2: '' }, discountAmount: '30', freightAmount: '', gstPct: '18' }, items), []);
});
