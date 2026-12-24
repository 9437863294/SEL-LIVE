import assert from 'node:assert/strict';
import test from 'node:test';

const {
  INDENT_MINE_VIEW,
  excelDate,
  excelDayOf,
  filterIndents,
  indentExportRows,
  indentLineExportRows,
  indentQuantity,
  indentRequesters,
  indentStageLabel,
  normalizeIndent,
  sortIndents,
  timestampMillis,
} = await import('../src/lib/project-management-indent-register.ts');

const line = (patch = {}) => ({
  lineId: 'ln1',
  boqItemId: 'B1',
  boqSlNo: '1.1',
  description: 'Stub setting template',
  unit: 'Nos',
  boqQty: 100,
  requestedQty: 10,
  budgetPrice: 25,
  lineTotal: 250,
  ...patch,
});

const indent = (id, patch = {}) =>
  normalizeIndent(id, {
    indentNumber: `IND-${id}`,
    indentDate: '2026-12-01',
    requiredDate: '',
    remarks: '',
    status: 'Draft',
    items: [line()],
    totalAmount: 250,
    createdBy: 'u1',
    createdByName: 'Asha',
    workflowEnrolled: true,
    ...patch,
  });

const all = { view: 'all', search: '', requester: '', dateFrom: '', dateTo: '' };
const ids = (rows) => rows.map((row) => row.id);

test('an old flat indent becomes one line, priced from its BOQ item', () => {
  const record = normalizeIndent(
    'old',
    { indentNumber: 'IND-OLD', boqItemId: 'B7', boqSlNo: '7', description: 'Cement', unit: 'Bag', boqQty: '1,000', requestedQty: '12.5', status: 'Approved' },
    (boqItemId) => (boqItemId === 'B7' ? 400 : 0),
  );
  assert.equal(record.items.length, 1);
  assert.equal(record.items[0].boqQty, 1000);
  assert.equal(record.items[0].lineTotal, 5000);
  assert.equal(record.totalAmount, 5000);
  assert.equal(record.workflowEnrolled, false);
  assert.equal(indentStageLabel(record), 'Legacy');
});

test('missing fields never reach the screen as undefined or NaN', () => {
  const record = normalizeIndent('x', { items: [{ requestedQty: 'abc' }] });
  assert.equal(record.indentNumber, 'x');
  assert.equal(record.status, 'Draft');
  assert.equal(record.requiredDate, '');
  assert.equal(record.items[0].requestedQty, 0);
  assert.equal(record.totalAmount, 0);
  assert.deepEqual(record.assignees, []);
});

test('quantities in different units are not passed off as one quantity', () => {
  assert.deepEqual(indentQuantity(indent('a')), { qty: 10, unit: 'Nos' });
  assert.deepEqual(
    indentQuantity(indent('b', { items: [line(), line({ unit: 'Kg', requestedQty: 5 })] })),
    { qty: 15, unit: 'Mixed' },
  );
  assert.deepEqual(indentQuantity({ items: [] }), { qty: 0, unit: '—' });
});

test('search looks at every word, across the number, the lines, the remarks and the requester', () => {
  const rows = [
    indent('a', { remarks: 'urgent for tower 14' }),
    indent('b', { items: [line({ nonBoq: true, boqItemId: '', boqSlNo: '', description: 'Cutting wheel' })] }),
  ];
  assert.deepEqual(ids(filterIndents(rows, { ...all, search: 'TOWER urgent' }, '')), ['a']);
  assert.deepEqual(ids(filterIndents(rows, { ...all, search: 'non-boq wheel' }, '')), ['b']);
  assert.deepEqual(ids(filterIndents(rows, { ...all, search: 'asha' }, '')), ['a', 'b']);
  assert.deepEqual(ids(filterIndents(rows, { ...all, search: 'nothing here' }, '')), []);
});

test('the date range is inclusive and leaves out indents with no date', () => {
  const rows = [
    indent('a', { indentDate: '2026-11-30' }),
    indent('b', { indentDate: '2026-12-01' }),
    indent('c', { indentDate: '2026-12-05' }),
    indent('d', { indentDate: '' }),
  ];
  assert.deepEqual(ids(filterIndents(rows, { ...all, dateFrom: '2026-12-01', dateTo: '2026-12-05' }, '')), ['b', 'c']);
  assert.deepEqual(ids(filterIndents(rows, { ...all, dateTo: '2026-11-30' }, '')), ['a']);
});

test('“waiting for me” is only submitted indents assigned to that person', () => {
  const rows = [
    indent('a', { status: 'Submitted', assignees: ['me'], currentStepIndex: 0, currentStepName: 'Review' }),
    indent('b', { status: 'Submitted', assignees: ['someone'] }),
    indent('c', { status: 'Draft', assignees: ['me'] }),
    indent('d', { status: 'Approved', assignees: ['me'] }),
  ];
  assert.deepEqual(ids(filterIndents(rows, { ...all, view: INDENT_MINE_VIEW }, 'me')), ['a']);
  assert.deepEqual(ids(filterIndents(rows, { ...all, view: INDENT_MINE_VIEW }, '')), []);
  assert.deepEqual(ids(filterIndents(rows, { ...all, view: 'Submitted' }, 'me')), ['a', 'b']);
});

test('requesters are listed once each and filter by id', () => {
  const rows = [
    indent('a'),
    indent('b', { createdBy: 'u2', createdByName: 'Bala' }),
    indent('c'),
    indent('d', { createdBy: '', createdByName: 'Old Name' }),
  ];
  assert.deepEqual(indentRequesters(rows), [
    { key: 'u1', name: 'Asha' },
    { key: 'u2', name: 'Bala' },
    { key: 'Old Name', name: 'Old Name' },
  ]);
  assert.deepEqual(ids(filterIndents(rows, { ...all, requester: 'u2' }, '')), ['b']);
  assert.deepEqual(ids(filterIndents(rows, { ...all, requester: 'Old Name' }, '')), ['d']);
});

test('sorting: newest first, soonest required first with undated last, highest value first', () => {
  const at = (ms) => ({ toMillis: () => ms });
  const rows = [
    indent('a', { createdAt: at(1), requiredDate: '', totalAmount: 5 }),
    indent('b', { createdAt: at(3), requiredDate: '2026-12-20', totalAmount: 1 }),
    indent('c', { createdAt: at(2), requiredDate: '2026-12-10', totalAmount: 9 }),
  ];
  assert.deepEqual(ids(sortIndents(rows, 'newest')), ['b', 'c', 'a']);
  assert.deepEqual(ids(sortIndents(rows, 'oldest')), ['a', 'c', 'b']);
  assert.deepEqual(ids(sortIndents(rows, 'required')), ['c', 'b', 'a']);
  assert.deepEqual(ids(sortIndents(rows, 'value')), ['c', 'a', 'b']);
  assert.deepEqual(ids(rows), ['a', 'b', 'c'], 'the list given is not reordered');
});

test('timestamps read from every shape Firestore hands back', () => {
  assert.equal(timestampMillis({ toMillis: () => 5 }), 5);
  assert.equal(timestampMillis({ seconds: 2 }), 2000);
  assert.equal(timestampMillis(new Date('nope')), 0);
  assert.equal(timestampMillis(null), 0);
});

test('an exported date is the day that was typed, not the day before', () => {
  assert.equal(excelDate('2026-12-01').toISOString(), '2026-12-01T00:00:00.000Z');
  assert.equal(excelDate(''), '');
  assert.equal(excelDate('soon'), 'soon');
});

test('a cancelled indent keeps its reason, for the search and for Excel', () => {
  const at = new Date(2026, 11, 24, 23, 50);
  const cancelled = indent('a', { status: 'Cancelled', cancelledReason: 'Not needed after redesign', cancelledByName: 'Ravi', cancelledAt: { seconds: at.getTime() / 1000 } });
  assert.deepEqual(ids(filterIndents([cancelled, indent('b')], { ...all, view: 'Cancelled' }, 'u1')), ['a']);
  assert.deepEqual(ids(filterIndents([cancelled, indent('b')], { ...all, search: 'redesign' }, 'u1')), ['a']);
  const [row, other] = indentExportRows([cancelled, indent('b')]);
  assert.deepEqual([row.reservation, row.cancelledReason, row.cancelledBy], ['None', 'Not needed after redesign', 'Ravi']);
  // The day on the PC's calendar, however late in the evening.
  assert.equal(row.cancelledOn.toISOString().slice(0, 10), '2026-12-24');
  assert.deepEqual([other.cancelledOn, other.cancelledReason], ['', '']);
  assert.equal(excelDayOf(undefined), '');
});

test('the export has one row per indent and one per line, with numbers as numbers', () => {
  const rows = [
    indent('a', { status: 'Approved', items: [line(), line({ nonBoq: true, boqSlNo: '', boqItemId: '' })] }),
  ];
  const [header] = indentExportRows(rows);
  assert.equal(header.itemCount, 2);
  assert.equal(header.totalAmount, 250);
  assert.equal(header.reservation, 'Reserves quantity');
  const lines = indentLineExportRows(rows);
  assert.equal(lines.length, 2);
  assert.equal(lines[0].requestedQty, 10);
  assert.equal(lines[1].boqSlNo, 'Non-BOQ');
  assert.equal(lines[1].boqQty, '');
});
