import assert from 'node:assert/strict';
import test from 'node:test';

const {
  NO_DOCUMENT_FILTERS,
  activeDocumentFilters,
  buildMcRegister,
  checkDay,
  checkMcForm,
  checkMcLineQty,
  documentOptions,
  excelDay,
  excelStampDay,
  filterMcRegister,
  inLineOrder,
  lastSixMonths,
  leftAfter,
  mcDaysWaiting,
  mcDecisionText,
  mcLineAvailability,
  mcLineStatus,
  mcRegisterExport,
  mcViewCounts,
  parseMcView,
  parseQtyInput,
  progressByUnit,
  readApprovalQueue,
  readMcDashboard,
  sortMcRegister,
  stampMillis,
  sumByUnit,
  unitTotalText,
  waitingText,
} = await import('../src/lib/project-management-mc-register.ts');
const { buildPoLineLedger, poLineKey } = await import('../src/lib/project-management-mc-quantity.ts');

const header = (id, overrides = {}) => ({
  id,
  mcNumber: `MC-20261201-${id.toUpperCase()}`,
  globalProjectId: 'gp',
  vendorId: 'v1',
  vendorName: 'Alpha Steel',
  mcDate: '2026-12-01',
  status: 'Submitted',
  revision: 0,
  createdByName: 'A. Kumar',
  ...overrides,
});

const item = (id, mcId, overrides = {}) => ({
  id,
  mcId,
  poId: 'po1',
  poNumber: 'PO-001',
  poLineId: 'l1',
  itemDescription: 'Tower Structure',
  unit: 'MT',
  currentMcQty: 10,
  status: 'Pending',
  ...overrides,
});

const line = (overrides = {}) => ({
  poId: 'po1',
  poNumber: 'PO-001',
  poLineId: 'l1',
  itemDescription: 'Tower Structure',
  unit: 'MT',
  orderedQty: 100,
  ...overrides,
});

const ledger = (items = [], headers = [], overrides = {}) =>
  buildPoLineLedger(line(overrides), items, new Map(headers.map((entry) => [entry.id, entry])));

test('quantities are added by unit, whatever case the unit was typed in', () => {
  const totals = sumByUnit([
    { unit: 'Nos', qty: 100 },
    { unit: 'nos', qty: 20 },
    { unit: 'MT', qty: 3.5 },
  ]);
  assert.deepEqual(totals, [{ unit: 'Nos', qty: 120 }, { unit: 'MT', qty: 3.5 }]);
  assert.equal(unitTotalText(totals), '120 Nos + 3.5 MT');
  assert.equal(unitTotalText(totals, 1), '120 Nos + 1 more unit');
});

test('no figures reads as a dash, a figure of nothing as zero', () => {
  assert.equal(unitTotalText([]), '—');
  assert.equal(unitTotalText([{ unit: 'MT', qty: 0 }]), '0');
});

test('a typed quantity: commas pass, blanks and words are not zero', () => {
  assert.equal(parseQtyInput('1,250.5'), 1250.5);
  assert.equal(parseQtyInput(' 7. '), 7);
  assert.equal(parseQtyInput('0'), 0);
  assert.equal(parseQtyInput(''), null);
  assert.equal(parseQtyInput(undefined), null);
  assert.equal(parseQtyInput('12 MT'), null);
  assert.equal(parseQtyInput('1e5'), null);
});

test('a form date must be there, be real and have a sensible year', () => {
  assert.match(checkDay('', 'clearance date'), /Choose the clearance date/);
  assert.match(checkDay('2026-02-31'), /not a real date/);
  assert.match(checkDay('0026-12-23'), /year/);
  assert.equal(checkDay('2026-12-23'), undefined);
});

test('the register keeps units apart and names its purchase orders', () => {
  const [record] = buildMcRegister(
    [header('a')],
    [
      item('i1', 'a'),
      item('i2', 'a', { poId: 'po2', poNumber: 'PO-002', itemDescription: 'Bolts', unit: 'Nos', currentMcQty: 500 }),
    ],
  );
  assert.equal(record.itemCount, 2);
  assert.deepEqual(record.poNumbers, ['PO-001', 'PO-002']);
  assert.equal(record.itemLabel, 'Tower Structure and 1 more');
  assert.equal(unitTotalText(record.totals), '10 MT + 500 Nos');
});

test('lines are listed by order and item, with numbers counted as numbers', () => {
  const lines = inLineOrder([
    item('i1', 'a', { poNumber: 'PO-10', itemDescription: 'Bolts' }),
    item('i2', 'a', { poNumber: 'PO-2', itemDescription: 'M20 bolt' }),
    item('i3', 'a', { poNumber: 'PO-2', itemDescription: 'M8 bolt' }),
    item('i4', 'a', { poNumber: undefined, itemDescription: undefined }),
  ]);
  assert.deepEqual(lines.map((entry) => entry.id), ['i4', 'i3', 'i2', 'i1']);
});

test('a withdrawn clearance still says what it had asked for', () => {
  const [record] = buildMcRegister(
    [header('a', { status: 'Cancelled' })],
    [item('i1', 'a', { status: 'Cancelled' })],
  );
  assert.equal(record.itemCount, 1);
  assert.equal(record.poCount, 1);
  assert.equal(unitTotalText(record.totals), '10 MT');
});

test('records that lack a number, date or vendor do not break the register', () => {
  const records = buildMcRegister(
    [header('a', { mcNumber: undefined, mcDate: undefined, vendorName: undefined, vendorId: undefined }), header('b')],
    [],
  );
  assert.equal(records[0].mcNumber, 'No number');
  assert.doesNotThrow(() => sortMcRegister(records, 'newest'));
  assert.equal(sortMcRegister(records, 'vendor')[1].id, 'a');
  assert.equal(filterMcRegister(records, 'all', { ...NO_DOCUMENT_FILTERS, from: '2026-01-01' }).length, 1);
});

test('an address naming an unknown view opens the whole register', () => {
  assert.equal(parseMcView('nonsense'), 'all');
  assert.equal(parseMcView(null), 'all');
  assert.equal(parseMcView('Rejected'), 'Rejected');
});

test('awaiting decision covers partly approved clearances, and the counts agree', () => {
  const records = buildMcRegister(
    [header('a'), header('b', { status: 'Partially Approved' }), header('c', { status: 'Approved' }), header('d', { status: 'Draft' })],
    [],
  );
  assert.equal(filterMcRegister(records, 'Submitted', NO_DOCUMENT_FILTERS).length, 2);
  const counts = mcViewCounts(records);
  assert.deepEqual([counts.all, counts.Submitted, counts.Approved, counts.Draft, counts.Rejected], [4, 2, 1, 1, 0]);
});

test('filters: every word typed, vendor, order, and dates picked in either order', () => {
  const records = buildMcRegister(
    [header('a'), header('b', { vendorId: 'v2', vendorName: 'Beta Cables', mcDate: '2026-12-20' })],
    [item('i1', 'a'), item('i2', 'b', { poId: 'po2', poNumber: 'PO-002', itemDescription: 'ACSR Conductor' })],
  );
  const pick = (filters) =>
    filterMcRegister(records, 'all', { ...NO_DOCUMENT_FILTERS, ...filters }).map((record) => record.id);
  assert.deepEqual(pick({ search: 'conductor beta' }), ['b']);
  assert.deepEqual(pick({ search: 'conductor alpha' }), []);
  assert.deepEqual(pick({ vendor: 'v1' }), ['a']);
  assert.deepEqual(pick({ po: 'po2' }), ['b']);
  assert.deepEqual(pick({ from: '2026-12-31', to: '2026-12-10' }), ['b']);
  assert.equal(activeDocumentFilters({ ...NO_DOCUMENT_FILTERS, from: '2026-12-01', to: '2026-12-02', vendor: 'v1' }), 2);
  assert.deepEqual(documentOptions(records).purchaseOrders.map((option) => option.label), ['PO-001', 'PO-002']);
  assert.deepEqual(sortMcRegister(records, 'newest').map((record) => record.id), ['b', 'a']);
  assert.deepEqual(sortMcRegister(records, 'oldest').map((record) => record.id), ['a', 'b']);
});

test('how long a decision has been waited for', () => {
  const [record] = buildMcRegister([header('a')], []);
  assert.equal(mcDaysWaiting(record, '2026-12-01'), 0);
  assert.equal(mcDaysWaiting(record, '2026-12-05'), 4);
  assert.equal(mcDaysWaiting(record, '2026-11-20'), null);
  assert.equal(mcDaysWaiting({ ...record, status: 'Approved' }, '2026-12-05'), null);
  assert.equal(waitingText(0), 'Raised today');
  assert.equal(waitingText(1), 'Waiting 1 day');
  assert.equal(waitingText(null), '');
});

test('who decided a clearance, with whatever was recorded', () => {
  assert.equal(mcDecisionText(header('a')), '');
  assert.equal(mcDecisionText(header('a', { status: 'Rejected' })), 'Rejected');
  assert.equal(
    mcDecisionText(header('a', { status: 'Cancelled', decidedByName: 'R. Das', decidedAt: new Date(2026, 11, 23, 10) })),
    'Withdrawn by R. Das on 23 Dec 2026',
  );
});

test('a draft line has not been put to anyone', () => {
  assert.equal(mcLineStatus({ status: 'Pending' }, { status: 'Draft' }).text, 'Not submitted');
  assert.equal(mcLineStatus({ status: 'Pending' }, { status: 'Submitted' }).text, 'Awaiting decision');
});

test('why a purchase order line cannot be chosen', () => {
  assert.equal(mcLineAvailability(ledger()).state, 'ready');
  const approved = [item('i1', 'a', { currentMcQty: 100, status: 'Approved' })];
  assert.match(mcLineAvailability(ledger(approved, [header('a', { status: 'Approved' })])).reason, /All 100 MT is already cleared/);
  const held = [item('i1', 'a', { currentMcQty: 100 })];
  const waiting = mcLineAvailability(ledger(held, [header('a')]));
  assert.equal(waiting.state, 'held');
  assert.match(waiting.reason, /100 MT is on clearances still awaiting a decision/);
  assert.match(mcLineAvailability(ledger([], [], { cancelledQty: 100 })).reason, /cancelled on the purchase order/);
});

test('the quantity box says what is wrong in words', () => {
  const free = ledger([item('i1', 'a', { currentMcQty: 40 })], [header('a')]);
  assert.match(checkMcLineQty('', free), /untick this line/);
  assert.equal(checkMcLineQty('ten', free), 'Enter a number.');
  assert.match(checkMcLineQty('0', free), /more than zero/);
  assert.match(checkMcLineQty('1.23456', free), /three decimals/);
  assert.equal(checkMcLineQty('61', free), 'Only 60 MT is left to clear on this line.');
  assert.equal(checkMcLineQty('60', free), undefined);
  assert.equal(leftAfter('45', free.availableQty), 15);
  assert.equal(leftAfter('', free.availableQty), null);
  assert.equal(leftAfter('99', free.availableQty), 0);
});

test('the form lists its problems in the order they are shown', () => {
  const key = poLineKey('po1', 'l1');
  const ledgers = new Map([[key, ledger()]]);
  const fields = (input) =>
    checkMcForm({ vendorId: 'v1', mcDate: '2026-12-23', lines: [{ key, qty: '5' }], ledgers, ...input }).map(
      (problem) => problem.field,
    );
  assert.deepEqual(fields({}), []);
  assert.deepEqual(fields({ vendorId: '', mcDate: '', lines: [] }), ['vendor', 'date', 'lines']);
  assert.deepEqual(fields({ lines: [{ key, qty: '500' }, { key: 'gone', qty: '1' }] }), [`qty-${key}`, 'qty-gone']);
});

test('Excel: one row per line, dates on their own day, a clearance without lines kept', () => {
  assert.equal(excelDay('2026-12-23').toISOString(), '2026-12-23T00:00:00.000Z');
  assert.equal(excelDay('soon'), 'soon');
  assert.equal(excelStampDay(new Date(2026, 11, 23, 23, 30)).toISOString(), '2026-12-23T00:00:00.000Z');
  assert.equal(excelStampDay(undefined), '');
  assert.equal(stampMillis({ seconds: 10 }), 10_000);

  const records = buildMcRegister(
    [header('a', { decisionRemarks: 'Drawing not approved', status: 'Rejected' }), header('b')],
    [item('i1', 'a', { status: 'Rejected' }), item('i2', 'a', { unit: 'Nos', currentMcQty: 3, status: 'Rejected' })],
  );
  const { columns, rows } = mcRegisterExport(records);
  assert.equal(rows.length, 3);
  assert.equal(rows[0].reason, 'Drawing not approved');
  assert.deepEqual([rows[1].qty, rows[1].unit], [3, 'Nos']);
  const keys = new Set(columns.map((column) => column.key));
  for (const row of rows) for (const key of Object.keys(row)) assert.ok(keys.has(key), key);
});

test('the last six months run up to this one, across a new year', () => {
  assert.deepEqual(
    lastSixMonths('2026-02-28').map((month) => month.key),
    ['2025-09', '2025-10', '2025-11', '2025-12', '2026-01', '2026-02'],
  );
  assert.ok(lastSixMonths('2026-02-28').every((month) => month.label && !month.count && !month.value));
});

test('progress is kept by unit, and a line with nothing to do is left out', () => {
  const lines = [
    { unit: 'Nos', total: 40, done: 10, waiting: 0, left: 30, rejected: 0 },
    { unit: 'MT', total: 100, done: 60.5, waiting: 20, left: 19.5, rejected: 2 },
    { unit: 'mt ', total: 10, done: 0, waiting: 0, left: 10, rejected: 0 },
    { unit: 'Km', total: 0, done: 0, waiting: 0, left: 0, rejected: 0 },
  ];
  assert.deepEqual(progressByUnit(lines), [
    { unit: 'MT', lines: 2, total: 110, done: 60.5, waiting: 20, left: 29.5, rejected: 2 },
    { unit: 'Nos', lines: 1, total: 40, done: 10, waiting: 0, left: 30, rejected: 0 },
  ]);
});

test('the dashboard: counts, what each unit has come to, and this month apart from before', () => {
  const headers = [
    header('a', { status: 'Approved', mcDate: '2026-11-05', decidedAt: new Date(2026, 10, 6) }),
    header('b', { status: 'Approved', mcDate: '2026-11-28', decidedAt: new Date(2026, 11, 2) }),
    header('c', { status: 'Submitted', mcDate: '2026-12-11', vendorId: 'v2', vendorName: 'Beta Cables' }),
    header('d', { status: 'Draft', mcDate: '2026-12-20' }),
    header('e', { status: 'Rejected', mcDate: '2026-12-01', decidedAt: new Date(2026, 11, 3) }),
    header('f', { status: 'Cancelled', mcDate: '2026-12-01', decidedAt: new Date(2026, 11, 3) }),
  ];
  const items = [
    item('a1', 'a', { status: 'Approved', currentMcQty: 40 }),
    item('b1', 'b', { status: 'Approved', currentMcQty: 20 }),
    item('b2', 'b', { status: 'Approved', currentMcQty: 5, poLineId: 'l2', unit: 'Nos' }),
    item('c1', 'c', { currentMcQty: 30 }),
    item('d1', 'd', { currentMcQty: 25 }),
    item('e1', 'e', { status: 'Rejected', currentMcQty: 9 }),
    item('f1', 'f', { status: 'Cancelled', currentMcQty: 9 }),
  ];
  const reading = readMcDashboard(
    buildMcRegister(headers, items),
    [
      ledger(items, headers),
      ledger(items, headers, { poLineId: 'l2', unit: 'Nos', orderedQty: 5 }),
      ledger(items, headers, { poLineId: 'l3', unit: 'Km', orderedQty: 7 }),
      ledger(items, headers, { poLineId: 'l4', unit: 'Km', orderedQty: 7, cancelledQty: 7 }),
    ],
    '2026-12-23',
  );
  assert.equal(reading.counts.all, 6);
  assert.equal(reading.counts.Submitted, 1);
  assert.equal(reading.vendors, 2);
  assert.equal(reading.longestWait, 12);
  assert.deepEqual(reading.lines, { total: 3, cleared: 1, partly: 1, untouched: 1 });
  // 60 of the 100 MT cleared and 30 held leave 10, less than the draft of 25 asks for.
  assert.deepEqual(reading.units.find((unit) => unit.unit === 'MT'), {
    unit: 'MT',
    lines: 1,
    total: 100,
    done: 60,
    waiting: 30,
    left: 10,
    rejected: 0,
  });
  assert.equal(reading.overdrafted, 1);
  assert.equal(reading.overcleared, 0);
  assert.deepEqual(reading.thisMonth, {
    raised: 3,
    raisedQty: [{ unit: 'MT', qty: 48 }],
    approved: 1,
    approvedQty: [
      { unit: 'MT', qty: 20 },
      { unit: 'Nos', qty: 5 },
    ],
    rejected: 1,
    withdrawn: 1,
  });
  assert.deepEqual(
    reading.months.slice(-2).map(({ key, count, value }) => ({ key, count, value })),
    [
      { key: '2026-11', count: 2, value: 1 },
      { key: '2026-12', count: 3, value: 2 },
    ],
  );
});

test('the dashboard of a project with nothing in it is all zeros, not NaN', () => {
  const reading = readMcDashboard([], [], '2026-12-23');
  assert.equal(reading.longestWait, null);
  assert.deepEqual(reading.units, []);
  assert.deepEqual(reading.lines, { total: 0, cleared: 0, partly: 0, untouched: 0 });
});

test('a line cleared before its order was reduced is pointed out', () => {
  const headers = [header('a', { status: 'Approved' })];
  const items = [item('a1', 'a', { status: 'Approved', currentMcQty: 80 })];
  const reading = readMcDashboard(
    buildMcRegister(headers, items),
    [ledger(items, headers, { cancelledQty: 50 }), ledger(items, headers, { cancelledQty: 100 })],
    '2026-12-23',
  );
  assert.equal(reading.overcleared, 2);
  assert.equal(reading.lines.total, 1);
});

test('approval requests are counted where they wait, late and lost ones too', () => {
  const now = new Date(2026, 11, 23, 12).getTime();
  const request = (overrides) => ({ status: 'Pending', currentStepIndex: 0, assignees: ['u1'], ...overrides });
  assert.deepEqual(
    readApprovalQueue(
      [
        request({ deadline: new Date(2026, 11, 22) }),
        request({ deadline: new Date(2026, 11, 24), status: 'Needs Correction' }),
        request({ currentStepIndex: 1, assignees: [] }),
        // Its stage was taken off: it waits at the last one there is.
        request({ currentStepIndex: 2, assignees: undefined }),
        // A stage was put in front of the one it is at.
        request({ currentStepIndex: 0, currentStepId: 'b', assignees: ['u1'] }),
        request({ currentStepIndex: -1, status: 'Needs Correction', assignees: ['u2'] }),
      ],
      [{ id: 'a', name: 'Review' }, { id: 'b', name: 'Approval' }],
      now,
    ),
    { open: 5, byStage: [2, 3], sentBack: 1, overdue: 1, unowned: 2, stranded: 0 },
  );
  // No stage is left: nothing lists these any more.
  assert.equal(readApprovalQueue([request({})], [], now).stranded, 1);
});

test('the Excel file says where a clearance waits only while one does', () => {
  const records = buildMcRegister([header('one'), header('two', { status: 'Approved' })], [item('i1', 'one'), item('i2', 'two')]);
  assert.ok(!mcRegisterExport(records).columns.some((column) => column.header === 'Waiting at'));
  const { columns, rows } = mcRegisterExport(records, (record) => (record.id === 'one' ? 'Review: Asha' : ''));
  assert.equal(columns.findIndex((column) => column.header === 'Waiting at'), 3);
  assert.deepEqual(rows.map((row) => [row.number, row.waitingAt]).sort(), [
    ['MC-20261201-ONE', 'Review: Asha'],
    ['MC-20261201-TWO', ''],
  ]);
});
