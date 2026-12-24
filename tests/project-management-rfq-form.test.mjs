import assert from 'node:assert/strict';
import test from 'node:test';

const {
  chosenSources,
  endedIndentsProblem,
  filterSources,
  filterVendors,
  firstFew,
  firstFewLines,
  onlyApproved,
  rfqItemsFrom,
  rfqSources,
  sourcesOf,
} = await import('../src/lib/project-management-rfq-form.ts');
const { normalizeIndent } = await import('../src/lib/project-management-indent-register.ts');
const { readRfq } = await import('../src/lib/project-management-rfq-register.ts');

const line = (lineId, extra = {}) => ({
  lineId,
  boqItemId: `boq-${lineId}`,
  boqSlNo: `4.${lineId}`,
  description: `Angle ${lineId}`,
  unit: 'Kg',
  requestedQty: 10,
  ...extra,
});
const indent = (id, data = {}) =>
  normalizeIndent(id, {
    indentNumber: `IND-${id}`,
    indentDate: '2026-12-10',
    status: 'Approved',
    workflowEnrolled: true,
    items: [line('1'), line('2')],
    ...data,
  });
const rfq = (id, items, status = 'Sent') => readRfq(id, { rfqNumber: `RFQ-${id}`, status, items });

const keys = (sources) => sources.flatMap((source) => source.lines.map((entry) => entry.key));
const none = new Set();

test('only indents that can still be bought from are offered, newest first', () => {
  const sources = rfqSources(
    [
      indent('old', { indentDate: '2026-11-01' }),
      indent('new'),
      indent('refused', { status: 'Rejected' }),
      indent('empty', { items: [] }),
      indent('draft', { status: 'Draft', indentDate: '2026-12-20' }),
      indent('legacy', { status: 'Submitted', workflowEnrolled: false, indentDate: '2026-01-01' }),
    ],
    [],
  );
  assert.deepEqual(sources.map((source) => source.id), ['draft', 'new', 'old', 'legacy']);
  assert.deepEqual(sources.map((source) => source.isApproved), [false, true, true, true]);
});

test('the indent the form was opened for leads the list', () => {
  const sources = rfqSources([indent('new'), indent('old', { indentDate: '2026-11-01' })], [], 'old');
  assert.deepEqual(sources.map((source) => source.id), ['old', 'new']);
});

test('a line says which RFQs ask for it already, however they named it', () => {
  const [source] = rfqSources(
    [
      indent('a', {
        items: [line('1'), line('2'), { lineId: 'x', nonBoq: true, description: 'Tool Kit', unit: 'Set', requestedQty: 1 }, line('4')],
      }),
    ],
    [
      rfq('by-line', [{ sourceIndentId: 'a', sourceLineId: '1', boqItemId: 'boq-1' }]),
      rfq('by-boq', [{ sourceIndentId: 'a', boqItemId: 'boq-2' }, { sourceIndentId: 'a', boqItemId: 'boq-1' }]),
      rfq('by-text', [{ sourceIndentId: 'a', nonBoq: true, description: 'tool kit ', unit: 'set' }]),
      rfq('cancelled', [{ sourceIndentId: 'a', boqItemId: 'boq-4' }], 'Cancelled'),
      rfq('other-indent', [{ sourceIndentId: 'b', boqItemId: 'boq-4' }]),
    ],
  );
  assert.deepEqual(
    source.lines.map((entry) => entry.onRfqs),
    [['RFQ-by-line', 'RFQ-by-boq'], ['RFQ-by-boq'], ['RFQ-by-text'], []],
  );
});

test('a closed RFQ keeps what was ordered from it and frees the rest', () => {
  const [source] = rfqSources(
    [indent('a')],
    [
      rfq(
        'closed',
        [
          { sourceIndentId: 'a', sourceLineId: '1', awardedVendorId: 'v1', poId: 'po1' },
          { sourceIndentId: 'a', sourceLineId: '2' },
        ],
        'Closed',
      ),
    ],
  );
  assert.deepEqual(source.lines.map((entry) => entry.onRfqs), [['RFQ-closed'], []]);
});

test('an indent that ended while the form was open is named', () => {
  const standing = (indentNumber, status, exists = true) => ({ indentNumber, status, exists });
  assert.equal(endedIndentsProblem([standing('IND-1', 'Approved'), standing('IND-2', 'Draft')]), '');
  assert.equal(
    endedIndentsProblem([standing('IND-1', 'Approved'), standing('IND-2', 'Cancelled')]),
    'IND-2 has been cancelled since you opened this form. Take its items out, then save again.',
  );
  assert.equal(
    endedIndentsProblem([standing('IND-1', 'Rejected'), standing('IND-2', undefined, false), standing('IND-3', 'Rejected')]),
    'IND-1, IND-2 and IND-3 have been rejected or deleted since you opened this form. Take their items out, then save again.',
  );
});

test('filters work on lines, and an indent with none left goes', () => {
  const sources = rfqSources(
    [indent('a'), indent('b', { status: 'Draft', items: [line('9', { description: 'Bolt M16' })] })],
    [rfq('1', [{ sourceIndentId: 'a', sourceLineId: '1' }])],
  );
  const filter = (more) => keys(filterSources(sources, { search: '', shows: 'all', chosen: none, ...more }));
  assert.equal(filter({}).length, 3);
  assert.deepEqual(filter({ shows: 'approved' }), ['a__1', 'a__2']);
  assert.deepEqual(filter({ shows: 'new' }).sort(), ['a__2', 'b__9']);
  assert.deepEqual(filter({ shows: 'chosen', chosen: new Set(['b__9']) }), ['b__9']);
  assert.deepEqual(filter({ search: 'ind-a angle 2' }), ['a__2']);
  assert.deepEqual(filter({ search: 'nothing' }), []);
});

test('the choice says what is unapproved and what is asked for already', () => {
  const sources = rfqSources(
    [indent('a'), indent('b', { status: 'Submitted' })],
    [rfq('1', [{ sourceIndentId: 'a', sourceLineId: '1' }])],
  );
  assert.deepEqual(chosenSources(sources, new Set(['a__1', 'a__2', 'b__1'])), {
    itemCount: 3,
    indentCount: 2,
    unapproved: 1,
    repeated: 1,
    onRfqs: ['RFQ-1'],
  });
  assert.equal(chosenSources(sources, none).itemCount, 0);
});

test('only the lines of approved indents are left where approval has to come first', () => {
  const sources = rfqSources([indent('a'), indent('b', { status: 'Submitted' }), indent('c', { status: 'Draft' })], []);
  const chosen = new Set(['a__1', 'b__1']);
  assert.deepEqual(sourcesOf(sources, chosen).map((source) => source.id).sort(), ['a', 'b']);
  assert.deepEqual([...onlyApproved(sources, chosen)], ['a__1']);
});

test('chosen lines become RFQ items with nothing undefined in them', () => {
  const sources = rfqSources(
    [
      indent('a', {
        items: [
          line('1', { requestedQty: '1,200' }),
          { boqItemId: 'old', boqSlNo: '7', description: 'No line id', unit: 'Nos', requestedQty: 4 },
          { lineId: 'x', nonBoq: true, description: 'Tool kit', unit: 'Set', requestedQty: 1 },
        ],
      }),
    ],
    [],
  );
  let next = 0;
  const items = rfqItemsFrom(sources, new Set(['a__1', 'a__old', 'a__x']), () => `id${(next += 1)}`);
  assert.deepEqual(items, [
    {
      rfqItemId: 'id1',
      sourceIndentId: 'a',
      sourceIndentNumber: 'IND-a',
      sourceLineId: '1',
      boqItemId: 'boq-1',
      boqSlNo: '4.1',
      description: 'Angle 1',
      unit: 'Kg',
      qty: 1200,
    },
    {
      rfqItemId: 'id2',
      sourceIndentId: 'a',
      sourceIndentNumber: 'IND-a',
      boqItemId: 'old',
      boqSlNo: '7',
      description: 'No line id',
      unit: 'Nos',
      qty: 4,
    },
    {
      rfqItemId: 'id3',
      sourceIndentId: 'a',
      sourceIndentNumber: 'IND-a',
      sourceLineId: 'x',
      boqItemId: '',
      nonBoq: true,
      boqSlNo: '',
      description: 'Tool kit',
      unit: 'Set',
      qty: 1,
    },
  ]);
});

test('vendors are found by name, category, email or contact', () => {
  const vendors = [
    { id: '1', vendorName: 'Steel Mart', category: 'Material Supplier', email: 'a@steel.in', contactPerson: 'Asha' },
    { id: '2', vendorName: 'Fast Freight', category: 'Transporter', email: '', contactPerson: '' },
  ];
  const ids = (search, category = '') => filterVendors(vendors, { search, category }).map((vendor) => vendor.id);
  assert.deepEqual(ids(''), ['1', '2']);
  assert.deepEqual(ids('asha steel'), ['1']);
  assert.deepEqual(ids('', 'Transporter'), ['2']);
  assert.deepEqual(ids('steel', 'Transporter'), []);
});

test('a long list of RFQ numbers is cut to the first few and a count', () => {
  assert.equal(firstFew(['A'], 2), 'A');
  assert.equal(firstFew(['A', 'B', 'C'], 2), 'A, B, C');
  assert.equal(firstFew(['A', 'B', 'C', 'D'], 2), 'A, B and 2 more');
  assert.deepEqual(firstFewLines(['A', 'B', 'C'], 2), ['A', 'B', 'C']);
  assert.deepEqual(firstFewLines(['A', 'B', 'C', 'D'], 2), ['A', 'B', 'and 2 more']);
});
