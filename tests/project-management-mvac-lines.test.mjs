import assert from 'node:assert/strict';
import test from 'node:test';

const { acceptedEarlier, filterMvacLines, mvacFormTotals, mvacLineRefusal, mvacLines, mvacRowProblem, mvacSheet } =
  await import('../src/lib/project-management-mvac-lines.ts');
const { buildSupplyLedgers } = await import('../src/lib/project-management-supply-ledger.ts');
const { supplyTotalText } = await import('../src/lib/project-management-supply-register.ts');

/* Four ordered items: a cable with some left, clamps all on a certificate that is still open, a
   panel wholly accepted, and a pole that has not reached the site. */
const poLine = (poId, poLineId, itemDescription, unit, upstreamQty) => ({
  poId,
  poLineId,
  poNumber: poId.toUpperCase(),
  itemDescription,
  unit,
  orderedQty: 100,
  upstreamQty,
});
const poLines = [
  poLine('po1', 'l1', 'Cable 2 sqmm', 'Mtr', 50),
  poLine('po1', 'l2', 'Clamp', 'Nos', 8),
  poLine('po2', 'l1', 'Panel', 'Nos', 2),
  poLine('po2', 'l2', 'Cable 10 sqmm', 'Mtr', 0),
];
const docs = [
  { id: 'open', status: 'Open' },
  { id: 'signed', status: 'Completed' },
];
const onMvac = (docId, poId, poLineId, presentedQty, rest = {}) => ({
  id: `${docId}-${poLineId}`,
  docId,
  stage: 'mvac',
  poId,
  poLineId,
  presentedQty,
  status: 'Pending',
  ...rest,
});
const items = [
  onMvac('open', 'po1', 'l1', 20),
  onMvac('open', 'po1', 'l2', 8),
  onMvac('signed', 'po2', 'l1', 2, { acceptedQty: 2, status: 'Accepted' }),
];
const lines = mvacLines({
  mvac: { poLines, ledgers: buildSupplyLedgers('mvac', poLines, items, docs) },
  grn: {
    docs: [{ id: 'g1', docNumber: 'GRN-0042', docDate: '2026-12-01', status: 'Completed' }],
    items: [{ docId: 'g1', poId: 'po1', poLineId: 'l1', acceptedQty: 50 }],
  },
  vendorByPoId: new Map([
    ['po1', { vendorId: 'v1', vendorName: 'Havells' }],
    ['po2', { vendorId: 'v2', vendorName: 'Siemens' }],
  ]),
  boqSlNoByBoqItemId: new Map(),
});
const named = (name) => lines.find((line) => line.ledger.itemDescription === name);
const names = (list) => list.map((line) => line.ledger.itemDescription);
const nothing = new Set();
const everything = { search: '', vendorKey: '', view: 'all' };

test('every ordered item is listed by name, numbers in order, with its GRNs', () => {
  assert.deepEqual(names(lines), ['Cable 2 sqmm', 'Cable 10 sqmm', 'Clamp', 'Panel']);
  assert.deepEqual(named('Cable 2 sqmm').grns.map((grn) => grn.grnNumber), ['GRN-0042']);
  assert.deepEqual(named('Clamp').grns, []);
  assert.equal(named('Cable 2 sqmm').ledger.availableQty, 30);
});

test('an item that cannot be chosen says why', () => {
  assert.equal(mvacLineRefusal(named('Cable 2 sqmm'), nothing), '');
  assert.equal(
    mvacLineRefusal(named('Cable 2 sqmm'), new Set([named('Cable 2 sqmm').id])),
    'Already on this certificate.',
  );
  assert.match(mvacLineRefusal(named('Clamp'), nothing), /8 Nos is on documents still awaiting/);
  assert.match(mvacLineRefusal(named('Panel'), nothing), /already accepted/);
  assert.match(mvacLineRefusal(named('Cable 10 sqmm'), nothing), /accepted on a GRN yet/);
});

test('the picker opens on what can be chosen, and the rest is one filter away', () => {
  assert.deepEqual(names(filterMvacLines(lines, { ...everything, view: 'available' }, nothing)), ['Cable 2 sqmm']);
  assert.deepEqual(names(filterMvacLines(lines, { ...everything, view: 'unavailable' }, nothing)), [
    'Cable 10 sqmm',
    'Clamp',
    'Panel',
  ]);
  // Once it is on the form it can no longer be ticked, so it moves to the other list.
  const taken = new Set([named('Cable 2 sqmm').id]);
  assert.deepEqual(filterMvacLines(lines, { ...everything, view: 'available' }, taken), []);
  assert.equal(filterMvacLines(lines, { ...everything, view: 'unavailable' }, taken).length, 4);
});

test('the search takes the words in any order, over the item, order, vendor and GRN', () => {
  const found = (search) => names(filterMvacLines(lines, { ...everything, search }, nothing));
  assert.deepEqual(found('  sqmm CABLE 10 '), ['Cable 10 sqmm']);
  assert.deepEqual(found('po2'), ['Cable 10 sqmm', 'Panel']);
  assert.deepEqual(found('havells'), ['Cable 2 sqmm', 'Clamp']);
  assert.deepEqual(found('grn-0042'), ['Cable 2 sqmm']);
  assert.deepEqual(names(filterMvacLines(lines, { ...everything, vendorKey: named('Panel').vendorKey }, nothing)), [
    'Cable 10 sqmm',
    'Panel',
  ]);
});

test('each item on the form is judged on its own quantity', () => {
  const cable = named('Cable 2 sqmm');
  const problem = (qty) => mvacRowProblem({ id: cable.id, qty }, cable);
  assert.equal(problem('30'), '');
  assert.equal(problem('1,0'), '');
  assert.equal(problem('0.5'), '');
  assert.match(problem('  '), /Enter the quantity, or take this item off/);
  assert.match(problem('ten'), /Enter a number/);
  assert.match(problem('0'), /more than zero/);
  assert.match(problem('-4'), /more than zero/);
  assert.match(problem('31'), /Only 30 Mtr is left/);
  // A draft whose balance somebody else has taken since, and one whose order was withdrawn.
  assert.match(mvacRowProblem({ id: 'x', qty: '1' }, named('Clamp')), /awaiting a decision/);
  assert.match(mvacRowProblem({ id: 'x', qty: '1' }, undefined), /no longer on an issued order/);
});

test('the total is one figure for each unit, and never a sum across them', () => {
  const lineById = new Map(lines.map((line) => [line.id, line]));
  const rows = [
    { id: named('Cable 2 sqmm').id, qty: '10.5' },
    { id: named('Cable 10 sqmm').id, qty: '4' },
    { id: named('Clamp').id, qty: '3' },
    { id: named('Panel').id, qty: 'x' },
  ];
  assert.equal(supplyTotalText(mvacFormTotals(rows, lineById), 'presentedQty'), '14.5 Mtr + 3 Nos');
  assert.equal(supplyTotalText(mvacFormTotals([], lineById), 'presentedQty'), '—');
});

test('what was accepted earlier counts only certificates before this one, and only what they accepted', () => {
  const at = (seconds) => ({ seconds });
  const all = [
    { id: 'jan', docDate: '2026-01-10', createdAt: at(10), status: 'Completed' },
    { id: 'same-day-before', docDate: '2026-02-05', createdAt: at(20), status: 'Partially Completed' },
    { id: 'this', docDate: '2026-02-05', createdAt: at(30), status: 'Completed' },
    { id: 'same-day-after', docDate: '2026-02-05', createdAt: at(40), status: 'Completed' },
    { id: 'later', docDate: '2026-03-01', createdAt: at(5), status: 'Completed' },
    { id: 'void', docDate: '2026-01-01', createdAt: at(1), status: 'Cancelled' },
    { id: 'draft', docDate: '2026-01-01', createdAt: at(1), status: 'Draft' },
  ];
  const own = (docId, acceptedQty, status = 'Accepted') => ({ docId, poId: 'po1', poLineId: 'l1', acceptedQty, status });
  const lines = [
    own('jan', 1.1),
    own('same-day-before', 2.2),
    own('same-day-before', 50, 'Pending'),
    own('this', 100),
    own('same-day-after', 1000),
    own('later', 1000),
    own('void', 1000),
    own('draft', 1000),
  ];
  assert.deepEqual([...acceptedEarlier(all[2], all, lines)], [['po1::l1', 3.3]]);
  assert.equal(acceptedEarlier(all[0], all, lines).size, 0);
});

test('the printed sheet leaves open what is not recorded, and totals by unit', () => {
  const item = (poLineId, unit, presentedQty, acceptedQty, status = 'Accepted') => ({
    poId: 'po1',
    poLineId,
    unit,
    presentedQty,
    acceptedQty,
    status,
  });
  const earlier = new Map([
    ['po1::l1', 0.1],
    ['po1::l3', 40],
  ]);
  const { rows, totals } = mvacSheet(
    [
      item('l1', 'Mtr', 0.4, 0.2),
      item('l2', 'mtr', 10, 0, 'Rejected'),
      item('l3', 'Nos', 5, 5),
      item('l4', 'Nos', 3, undefined, 'Pending'),
    ],
    earlier,
  );
  assert.deepEqual(
    rows.map(({ earlier: before, submitted, accepted, toDate }) => [before, submitted, accepted, toDate]),
    [
      [0.1, 0.4, 0.2, 0.3],
      [0, 10, 0, 0],
      [40, 5, 5, 45],
      [0, 3, null, null],
    ],
  );
  assert.deepEqual(totals, [
    { unit: 'Mtr', earlier: 0.1, submitted: 10.4, accepted: 0.2, toDate: 0.3 },
    { unit: 'Nos', earlier: 40, submitted: 8, accepted: null, toDate: null },
  ]);
});
