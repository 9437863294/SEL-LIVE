// Project Management's drawing register as pure functions (src/lib/project-management-mdl-register.ts):
// one row per drawing, its filters and sorting, paging over groups that open and close, and which copy
// of a drawing may be used.
//
// The records below are abstract fixtures, not drawing data.

import assert from 'node:assert/strict';
import test from 'node:test';

const {
  NOBODY,
  NO_REGISTER_FILTERS,
  NO_COPY,
  activeFilterCount,
  attention,
  buildRegister,
  collectionStep,
  copyInUse,
  drawingCopies,
  drawingListSheet,
  groupRegister,
  groupUnits,
  isFiltering,
  isOpenUnit,
  itemMatches,
  ordersByItem,
  pageGroups,
  pendingItems,
  plannedUnits,
  registerOptions,
  sortUnits,
  stageBeside,
  unitLabel,
  unitMatches,
  unitOptions,
  vendorCopyOf,
  vendorDrawings,
} = await import('../src/lib/project-management-mdl-register.ts');

const TODAY = '2026-12-23';

const revision = (round, fields = {}) => ({ round, submissionDate: '', comments: '', commentsDate: '', ...fields });
const rounds = (...set) => ['R0', 'R1', 'R2', 'R3'].map((round, i) => revision(round, set[i] ?? {}));

const sub = (id, fields = {}) => ({
  id,
  title: `sub ${id}`,
  docNo: '',
  drawingNo: '',
  plannedStartDate: '',
  plannedEndDate: '',
  revisions: rounds(),
  approveDate: '',
  status: 'Pending',
  remark: '',
  ...fields,
});

const drawing = (id, fields = {}) => ({ ...sub(id, fields), boqItemId: id, boqSlNo: '' });
const item = (id, fields = {}) => ({ id, Description: `item ${id}`, 'BOQ SL No': id, ...fields });
const filters = (set) => ({ ...NO_REGISTER_FILTERS, ...set });

const ROWS = [
  // No record saved yet, on an order.
  { item: item('1', { 'Scope 1': 'Line', 'Scope 2': 'Supply', 'Category 1': 'Tower' }) },
  // Its own drawing, with the client and late.
  {
    item: item('2', { 'Scope 1': 'Line', 'Scope 2': 'Civil' }),
    drawing: drawing('2', {
      drawingNo: 'DWG-2',
      plannedEndDate: '2026-12-20',
      status: 'In Progress',
      firstSubmittedOn: '2026-12-01',
      revisions: rounds({ submissionDate: '2026-12-01', status: 'Under Review', fileUrl: 'u' }),
    }),
  },
  // A container for two sub-drawings: one approved, one nobody holds.
  {
    item: item('3', { 'Scope 1': 'Substation' }),
    drawing: drawing('3', {
      subDrawings: [
        sub('a', { status: 'Approved', assignedToId: 'u1', assignedToName: 'Asha', approveDate: '2026-12-10' }),
        sub('b', { title: 'Foundation', plannedStartDate: '2026-12-05', plannedEndDate: '2026-12-31' }),
      ],
    }),
  },
];
const ORDERS = new Map([['1', { poNumbers: ['PO-7'], vendorNames: ['Acme'] }]]);
const REGISTER = buildRegister(ROWS, ORDERS, TODAY);

test('an item is on every live order that lists it, once, and never on a cancelled one', () => {
  const orders = ordersByItem([
    { id: 'a', poNumber: 'PO-1', poDate: '2026-05-01', vendorName: 'Acme', status: 'Issued', items: [{ boqItemId: '1' }, { boqItemId: '1' }, {}] },
    { id: 'b', poNumber: 'PO-2', poDate: '2026-07-01', vendorName: 'Acme', status: 'Draft', items: [{ boqItemId: '1' }] },
    { id: 'c', poNumber: 'PO-3', poDate: '2026-09-01', vendorName: 'Zed', status: 'Cancelled', items: [{ boqItemId: '1' }, { boqItemId: '2' }] },
    { id: 'd', poNumber: 'PO-4', poDate: '2026-01-01' },
  ]);
  assert.deepEqual([...orders], [['1', { poNumbers: ['PO-1', 'PO-2'], vendorNames: ['Acme'], latestPoDate: '2026-07-01' }]]);
});

test('each item carries its drawings: its own when it has one, else its sub-drawings', () => {
  assert.deepEqual(REGISTER.map((entry) => entry.units.map((unit) => unit.id)), [['1'], ['2'], ['3:a', '3:b']]);
  assert.equal(REGISTER[0].own.stage, null, 'nothing saved, so no stage');
  assert.equal(REGISTER[1].own.stage, 'With Client');
  assert.equal(REGISTER[1].own.overdue, true);
  assert.deepEqual([REGISTER[1].own.court.court, REGISTER[1].own.court.days, REGISTER[1].own.cycleAge], ['client', 22, 22]);
  assert.equal(REGISTER[2].rollup.status, 'In Progress');
  assert.equal(REGISTER[2].subs[1].stage, 'Planned');
});

test('a stage is shown beside the status only while it says something more', () => {
  assert.equal(stageBeside({ stage: 'Awaiting Vendor', status: 'Pending' }), 'Awaiting Vendor');
  assert.equal(stageBeside({ stage: 'Re-collect from Vendor', status: 'Rejected' }), 'Re-collect from Vendor');
  assert.equal(stageBeside({ stage: 'With Client', status: 'In Progress' }), null, 'the ball in court says it, with the days');
  assert.equal(stageBeside({ stage: 'Approved', status: 'Approved with Comments' }), null);
  assert.equal(stageBeside({ stage: 'Rejected', status: 'Rejected' }), null);
  assert.equal(stageBeside({ stage: null, status: 'Pending' }), null);
});

test('an item that has a drawing of its own beside sub-drawings counts both', () => {
  const [entry] = buildRegister(
    [{ item: item('9'), drawing: drawing('9', { docNo: 'D', subDrawings: [sub('a')] }) }],
    new Map(),
    TODAY,
  );
  assert.deepEqual(entry.units.map((unit) => unit.id), ['9', '9:a']);
});

test('the first submission is the one on record, else the earliest of the rounds, and an item goes by its first drawing', () => {
  const [entry] = buildRegister(
    [
      {
        item: item('8'),
        drawing: drawing('8', {
          subDrawings: [
            // Kept from a round that has been cleared since.
            sub('a', { firstSubmittedOn: '2026-12-03', revisions: rounds({}, { submissionDate: '2026-12-15' }) }),
            // Saved before the date was kept.
            sub('b', { revisions: rounds({ submissionDate: '2026-12-13' }, { submissionDate: '2026-12-20' }) }),
            sub('c'),
          ],
        }),
      },
    ],
    new Map(),
    TODAY,
  );
  assert.deepEqual(
    entry.subs.map((unit) => [unit.firstSubmittedOn, unit.cycleAge]),
    [['2026-12-03', 20], ['2026-12-13', 10], ['', null]],
  );
  assert.deepEqual([entry.firstSubmittedOn, entry.cycleAge], ['2026-12-03', 20]);
});

test('filters: an item shows when any of its drawings is what was asked for, a drawing only for itself', () => {
  const items = (set) => REGISTER.filter((entry) => itemMatches(entry, filters(set))).map((entry) => entry.id);
  const units = (set) => REGISTER.flatMap((entry) => entry.units).filter((unit) => unitMatches(unit, filters(set))).map((unit) => unit.id);

  assert.deepEqual(items({}), ['1', '2', '3']);
  assert.deepEqual(items({ court: 'closed' }), ['3']);
  assert.deepEqual(units({ court: 'closed' }), ['3:a']);
  assert.deepEqual(units({ court: 'overdue' }), ['2']);
  assert.deepEqual(units({ status: 'Pending' }), ['1', '3:b']);
  assert.deepEqual([items({ stage: 'Planned' }), units({ stage: 'Planned' })], [['3'], ['3:b']]);
  assert.deepEqual(items({ scope1: 'Line', scope2: 'Civil' }), ['2']);
  assert.deepEqual(units({ assignee: 'u1' }), ['3:a']);
  assert.deepEqual(units({ assignee: NOBODY }), ['3:b'], 'an item’s own drawing is never "unassigned"');
});

test('filters: by order, by vendor, and by what the copy at hand may be used for', () => {
  const units = (set) => REGISTER.flatMap((entry) => entry.units).filter((unit) => unitMatches(unit, filters(set))).map((unit) => unit.id);
  assert.deepEqual([units({ po: 'PO-7' }), units({ vendor: 'Acme' }), units({ vendor: 'Zed' })], [['1'], ['1'], []]);
  assert.deepEqual([units({ copy: 'latest' }), units({ copy: NO_COPY }), units({ copy: 'approved' })], [['2'], ['1', '3:a', '3:b'], []]);
  assert.deepEqual(REGISTER.filter((entry) => itemMatches(entry, filters({ copy: 'latest' }))).map((entry) => entry.id), ['2']);
  assert.equal(copyInUse(REGISTER[1].own), 'latest');
  assert.equal(activeFilterCount(filters({ po: 'PO-7', copy: 'latest' })), 2);
  assert.deepEqual([registerOptions(REGISTER).pos, registerOptions(REGISTER).vendors], [['PO-7'], ['Acme']]);
});

test('the vendor’s side: what is owed, what is held, and the orders nobody has listed drawings for', () => {
  const held = (receivedOn, fields = {}) => ({ collection: { receivedOn, fileUrl: 'v' }, status: 'In Progress', ...fields });
  const purchaseOrders = [
    { id: 'o', poNumber: 'PO-1', poDate: '2026-05-01', vendorName: 'Acme', status: 'Issued', items: [{ boqItemId: 'old' }] },
    { id: 'n', poNumber: 'PO-2', poDate: '2026-07-01', vendorName: 'Zed', status: 'Issued', items: [{ boqItemId: 'new' }, { boqItemId: 'bare' }] },
  ];
  const entries = buildRegister(
    [
      {
        item: item('new'),
        drawing: drawing('new', {
          subDrawings: [
            sub('owed'),
            sub('held', held('2026-08-02', { collection: { receivedOn: '2026-08-02', fileUrl: 'v', remark: 'sheet 3 to come' } })),
            sub('again', held('2026-08-01', { recollectionRequested: { requestedOn: '2026-12-20', afterRound: 'R0', reason: 'bolts' } })),
          ],
        }),
      },
      {
        item: item('old'),
        drawing: drawing('old', {
          subDrawings: [
            sub('owed longest'),
            sub('sent on', held('2026-09-01', { revisions: rounds({ submissionDate: '2026-09-05' }) })),
            sub('approved, never collected', { status: 'Approved' }),
          ],
        }),
      },
      { item: item('bare') },
      { item: item('not ordered'), drawing: drawing('not ordered', { subDrawings: [sub('planned')] }) },
    ],
    ordersByItem(purchaseOrders),
    TODAY,
  );
  const found = vendorDrawings(entries);
  const names = (list) => list.map((unit) => unit.sub.id);
  assert.deepEqual(names(found.toCollect), ['again', 'owed longest', 'owed']);
  assert.deepEqual(names(found.collected), ['sent on', 'held']);
  assert.deepEqual(names(found.toSubmit), ['held']);
  assert.deepEqual(
    names(found.all),
    ['owed', 'held', 'again', 'owed longest', 'sent on', 'approved, never collected'],
    'and every one of them in one list, also the one approved before its copy was recorded',
  );
  assert.deepEqual(found.unplanned.map(({ id }) => id), ['bare']);
  assert.deepEqual(found.all.map(collectionStep), ['collect', 'update', 'recollect', 'collect', 'update', null]);
  assert.deepEqual(entries.at(-1).units.map(collectionStep), [null], 'nothing is owed before the order');
  assert.deepEqual(
    found.all.map((unit) => vendorCopyOf(unit)?.state),
    [undefined, 'latest', 'rejected', undefined, 'latest', undefined],
  );
  assert.equal(found.toCollect[1].orderedOn, '2026-05-01');

  assert.deepEqual(
    groupUnits(found.toCollect, entries, purchaseOrders).map(({ po, units }) => [po.poNumber, names(units)]),
    [['PO-2', ['again', 'owed']], ['PO-1', ['owed longest']]],
    'under their orders, still in the order they are needed',
  );
  const sheet = drawingListSheet(found.toCollect);
  assert.deepEqual([sheet.rows[0].asked, sheet.rows[0].askedWhy], [new Date('2026-12-20T00:00:00Z'), 'After R0: bolts']);
  assert.ok(!drawingListSheet(found.collected).columns.some(({ key }) => key === 'asked'), 'nobody was asked again, so no such column');
  assert.deepEqual(drawingListSheet(found.collected).rows.map(({ note }) => note), ['', 'sheet 3 to come']);

  assert.deepEqual(names(sortUnits(found.all, 'received', 'desc')).slice(0, 3), ['sent on', 'held', 'again']);
  assert.deepEqual(names(sortUnits(found.toCollect, 'ordered', 'asc')), ['owed longest', 'again', 'owed']);
  const options = unitOptions(found.all);
  assert.deepEqual([options.pos, options.vendors], [['PO-1', 'PO-2'], ['Acme', 'Zed']]);
  assert.deepEqual(options.copies, ['latest', 'rejected', NO_COPY]);
});

test('search finds the order, the vendor and a sub-drawing, in any word order', () => {
  const found = (q) => REGISTER.filter((entry) => itemMatches(entry, filters({ q }))).map((entry) => entry.id);
  assert.deepEqual(found('acme'), ['1']);
  assert.deepEqual(found('po-7 tower'), ['1']);
  assert.deepEqual(found('FOUNDATION 3'), ['3']);
  assert.deepEqual(found('dwg-2'), ['2']);
  assert.deepEqual(found('nothing here'), []);
});

test('the count on the Filters button includes whose turn it is, not the search', () => {
  assert.equal(activeFilterCount(filters({ q: 'x', court: 'sel', status: 'Pending' })), 2);
  assert.equal(isFiltering(filters({ q: '  ' })), false);
  assert.equal(isFiltering(filters({ q: 'x' })), true);
});

test('filter choices come from the register, people by name', () => {
  const options = registerOptions(REGISTER);
  assert.deepEqual(options.stages, ['Planned', 'With Client', 'Approved']);
  assert.deepEqual(options.scope1, ['Line', 'Substation']);
  assert.deepEqual(options.scope2, ['Civil', 'Supply']);
  assert.deepEqual(options.assignees, [{ id: 'u1', name: 'Asha' }]);
  assert.equal(options.hasUnassigned, true);
});

test('sorting: blanks stay last in both directions, ties keep register order', () => {
  const all = REGISTER.flatMap((entry) => entry.units);
  const ids = (key, direction) => sortUnits(all, key, direction).map((unit) => unit.id);
  assert.deepEqual(ids('register', 'asc'), ['1', '2', '3:a', '3:b']);
  assert.deepEqual(ids('register', 'desc'), ['3:b', '3:a', '2', '1']);
  assert.deepEqual(ids('plannedEnd', 'asc'), ['2', '3:b', '1', '3:a']);
  assert.deepEqual(ids('plannedEnd', 'desc'), ['3:b', '2', '1', '3:a']);
  assert.deepEqual(ids('waiting', 'desc')[0], '2');
  assert.deepEqual(ids('status', 'asc'), ['2', '1', '3:b', '3:a']);
});

test('paging counts only the rows of open groups; closed strips stay in their place', () => {
  const groups = [
    { size: 3, open: true },
    { size: 9, open: false },
    { size: 4, open: true },
    { size: 2, open: false },
  ];
  const first = pageGroups(groups, 1, 5);
  assert.deepEqual([first.total, first.pages, first.page], [7, 2, 1]);
  assert.deepEqual(first.slices, [
    { index: 0, start: 0, end: 3, continued: false },
    { index: 1, start: 0, end: 0, continued: false },
    { index: 2, start: 0, end: 2, continued: false },
  ]);
  const second = pageGroups(groups, 2, 5);
  assert.deepEqual(second.slices, [
    { index: 2, start: 2, end: 4, continued: true },
    { index: 3, start: 0, end: 0, continued: false },
  ]);
});

test('paging never leaves a strip off every page, or lands on an empty one', () => {
  const groups = [
    { size: 5, open: true },
    { size: 5, open: true },
    { size: 1, open: false },
  ];
  // The last strip falls exactly on the end of the last page.
  assert.deepEqual(pageGroups(groups, 2, 5).slices.map((slice) => slice.index), [1, 2]);
  assert.equal(pageGroups(groups, 99, 5).page, 2);
  assert.equal(pageGroups(groups, NaN, 5).page, 1);
  const closed = pageGroups([{ size: 400, open: false }, { size: 1, open: false }], 1, 50);
  assert.deepEqual([closed.total, closed.pages, closed.slices.length], [0, 1, 2]);
  assert.deepEqual(pageGroups([], 1, 50), { page: 1, pages: 1, total: 0, slices: [] });

  // Every row of every open group is on exactly one page.
  const many = [7, 1, 23, 50, 3].map((size, i) => ({ size, open: i !== 1 }));
  const seen = many.map(() => 0);
  for (let page = 1; page <= pageGroups(many, 1, 10).pages; page += 1) {
    for (const slice of pageGroups(many, page, 10).slices) seen[slice.index] += slice.end - slice.start;
  }
  assert.deepEqual(seen, [7, 0, 23, 50, 3]);
});

test('copies: the approved round is the one to use, everything before it is not', () => {
  const copies = drawingCopies({
    status: 'Approved',
    revisions: rounds(
      { submissionDate: '2026-10-01', status: 'Resubmission Required', fileUrl: 'r0', fileName: 'r0.pdf' },
      { submissionDate: '2026-11-01', status: 'Approved', fileUrl: 'r1', fileName: 'r1.pdf' },
    ),
    collection: { receivedOn: '2026-09-20', fileUrl: 'v2', fileName: 'v2.pdf' },
    previousCollections: [{ receivedOn: '2026-09-01', fileUrl: 'v1', fileName: 'v1.pdf' }],
  });
  assert.deepEqual(copies.rounds.map((copy) => [copy.round, copy.state]), [['R1', 'approved'], ['R0', 'rejected']]);
  assert.deepEqual(copies.vendor.map((copy) => [copy.number, copy.state]), [[2, 'received'], [1, 'superseded']]);
  assert.deepEqual([copies.current.label, copies.current.state, copies.current.file.name], ['R1', 'approved', 'r1.pdf']);
});

test('copies: the newest submission is not approved until the drawing is', () => {
  const copies = drawingCopies({
    status: 'In Progress',
    revisions: rounds(
      { submissionDate: '2026-10-01', status: 'Under Review', fileUrl: 'r0' },
      { submissionDate: '2026-11-01', status: 'Approved', fileUrl: 'r1' },
    ),
  });
  assert.deepEqual(copies.rounds.map((copy) => copy.state), ['latest', 'superseded']);
  assert.equal(copies.current.state, 'latest');
  assert.equal(copies.current.file.name, 'R1 drawing', 'an unnamed file still has something to click');
});

test('copies: a replacement from the vendor becomes the newest until it is submitted', () => {
  const rejected = {
    status: 'Rejected',
    revisions: rounds({ submissionDate: '2026-10-01', status: 'Rejected', fileUrl: 'r0' }),
    collection: { receivedOn: '2026-09-20', fileUrl: 'v1' },
  };
  assert.equal(drawingCopies(rejected).current.label, 'R0');
  assert.equal(drawingCopies(rejected).vendor[0].state, 'received');
  assert.equal(drawingCopies({ ...rejected, recollectionRequested: { requestedOn: '2026-10-09' } }).vendor[0].state, 'rejected');

  const replaced = drawingCopies({
    ...rejected,
    collection: { receivedOn: '2026-10-20', fileUrl: 'v2', fileName: 'v2.pdf' },
    previousCollections: [rejected.collection],
  });
  assert.deepEqual([replaced.current.label, replaced.current.state, replaced.current.file.name], ['Vendor copy', 'latest', 'v2.pdf']);

  // Asked for and collected while the round it replaces was never marked as sent back.
  const [round] = rounds({ submissionDate: '2026-10-01', status: 'Under Review', fileUrl: 'r0' });
  const asked = drawingCopies({ status: 'In Progress', revisions: [round], collection: { receivedOn: '2026-10-01', fileUrl: 'v2', afterRound: 'R0' } });
  assert.deepEqual([asked.current.label, asked.rounds[0].state], ['Vendor copy', 'superseded'], 'one copy to work from, not two');
});

test('a replacement waits for review beside the first copies, on the lists and in the figures', () => {
  const sentBack = { status: 'Rejected', revisions: rounds({ submissionDate: '2026-10-01', status: 'Rejected', fileUrl: 'r0' }) };
  const entries = buildRegister(
    [
      {
        item: item('1'),
        drawing: drawing('1', {
          subDrawings: [
            sub('first', { status: 'In Progress', collection: { receivedOn: '2026-12-02' } }),
            sub('replaced', { ...sentBack, collection: { receivedOn: '2026-12-01', afterRound: 'R0' } }),
            sub('sent back', { ...sentBack, collection: { receivedOn: '2026-09-20' } }),
          ],
        }),
      },
    ],
    new Map([['1', { poNumbers: ['PO-1'], vendorNames: [] }]]),
    TODAY,
  );
  const ids = (units) => units.map((unit) => unit.sub.id);
  assert.deepEqual(entries[0].units.map((unit) => unit.stage), ['Ready for Review', 'Ready for Review', 'Rejected']);
  assert.deepEqual(ids(vendorDrawings(entries).toSubmit), ['first', 'replaced']);
  assert.deepEqual(ids(attention(entries, TODAY).toSubmit), ['first', 'replaced']);
  assert.equal(stageBeside(entries[0].units[1]), 'Ready for Review', 'told beside the client’s Rejected');
});

test('copies: nothing recorded, or a vendor copy alone', () => {
  assert.deepEqual(drawingCopies(undefined), { rounds: [], vendor: [], current: null });
  assert.equal(drawingCopies({ status: 'Pending', revisions: rounds(), collection: { receivedOn: '2026-12-01', filePath: 'p' } }).current.state, 'latest');
  assert.equal(drawingCopies({ status: 'Approved', revisions: rounds(), collection: { receivedOn: '2026-12-01', filePath: 'p' } }).current.state, 'approved');
});

test('the plan views draw every drawing, and an item’s own dates beside its sub-drawings', () => {
  const planned = buildRegister(
    [
      { item: item('4'), drawing: drawing('4', { plannedEndDate: '2026-12-31', subDrawings: [sub('a')] }) },
      { item: item('5'), drawing: drawing('5', { subDrawings: [sub('b')] }) },
    ],
    new Map(),
    TODAY,
  );
  assert.deepEqual(plannedUnits(planned).map((unit) => unit.id), ['4', '4:a', '5:b']);
  assert.equal(unitLabel(planned[0].subs[0]), 'sub a');
  assert.equal(unitLabel(planned[0].own), 'item 4');
  assert.equal(unitLabel({ sub: {}, title: '', item: 'x' }), 'Untitled drawing');
});

test('days late count from the planned end, and an item is as late as its latest drawing', () => {
  assert.deepEqual(REGISTER.map((entry) => entry.late), [null, 3, null]);
  const [entry] = buildRegister(
    [
      {
        item: item('9'),
        drawing: drawing('9', {
          subDrawings: [
            sub('a', { plannedEndDate: '2026-12-22' }),
            sub('b', { plannedEndDate: '2026-11-23' }),
            sub('c', { plannedEndDate: '2026-01-01', status: 'Approved' }),
            sub('d', { plannedEndDate: TODAY }),
          ],
        }),
      },
    ],
    new Map(),
    TODAY,
  );
  assert.deepEqual([entry.subs.map((unit) => unit.late), entry.late], [[1, 30, null, null], 30]);
});

test('the register groups by order, newest first, then what is not ordered by its scope', () => {
  const orders = [
    { id: 'old', poNumber: 'PO-1', poDate: '2026-05-01', vendorName: 'Acme', status: 'Issued', items: [{ boqItemId: '1' }] },
    { id: 'new', poNumber: 'PO-2', poDate: '2026-07-01', status: 'Issued', items: [{ boqItemId: '3' }, { boqItemId: '1' }] },
    { id: 'off', poNumber: 'PO-3', poDate: '2026-09-01', status: 'Cancelled', items: [{ boqItemId: '2' }] },
  ];
  const groups = groupRegister(REGISTER, orders);
  assert.deepEqual(
    groups.map(({ key, po, scope, items, drawings, approved }) => [key, po?.poNumber ?? null, scope, items.map(({ id }) => id), drawings, approved]),
    [
      ['po:new', 'PO-2', '', ['1', '3'], 3, 1],
      ['po:old', 'PO-1', '', ['1'], 1, 0],
      ['scope:Line', null, 'Line', ['2'], 1, 0],
    ],
  );
  assert.equal(groups[0].items[1], REGISTER[2], 'the same rows, not copies');
  assert.deepEqual(groupRegister([], orders), []);
});

test('the list as a sheet: a row per drawing, dates as dates, and the rounds that were used', () => {
  const units = REGISTER.flatMap((entry) => entry.units);
  const { columns, rows } = drawingListSheet(units);
  assert.equal(rows.length, units.length);
  assert.deepEqual(
    columns.filter(({ key }) => /^R\d/.test(key)).map(({ key }) => key),
    ['R0s', 'R0st', 'R0cd', 'R0c'],
  );
  const known = new Set(columns.map(({ key }) => key));
  for (const row of rows) for (const key of Object.keys(row)) assert.ok(known.has(key), key);
  const [first, late, approved] = rows;
  assert.deepEqual([first.po, first.vendor, first.drawing, first.end, first.late], ['PO-7', 'Acme', '', null, null]);
  assert.deepEqual([late.R0s, late.late, late.copy, late.copyState], [new Date('2026-12-01T00:00:00Z'), 3, 'R0', 'Latest, not approved']);
  assert.deepEqual([approved.item, approved.drawing, approved.assignee, approved.stage], ['item 3', 'sub a', 'Asha', 'Approved']);
  // Something typed that is not a date leaves the cell blank instead of breaking the file.
  const [bad] = drawingListSheet(buildRegister([{ item: item('9'), drawing: drawing('9', { plannedEndDate: 'soon' }) }], new Map(), TODAY)[0].units).rows;
  assert.equal(bad.end, null);
});

test('rounds after R3: the last one is the copy to use, and the sheet has each one used, in order', () => {
  const later = ['R5', 'R0', 'R4'].map((round, i) => revision(round, { submissionDate: `2026-12-0${i + 1}`, fileUrl: round, ...(round === 'R5' ? {} : { status: 'Rejected' }) }));
  const [entry] = buildRegister([{ item: item('9'), drawing: drawing('9', { status: 'In Progress', revisions: later }) }], new Map(), TODAY);
  assert.deepEqual(drawingCopies(entry.own.record).rounds.map((copy) => [copy.round, copy.state]), [['R5', 'latest'], ['R4', 'rejected'], ['R0', 'rejected']]);
  assert.equal(drawingCopies(entry.own.record).current.label, 'R5');
  const { columns, rows } = drawingListSheet(entry.units);
  assert.deepEqual(columns.filter(({ key }) => /^R\ds$/.test(key)).map(({ header }) => header), ['R0 submitted', 'R4 submitted', 'R5 submitted']);
  assert.deepEqual([rows[0].R4st, rows[0].R5s], ['Rejected', new Date('2026-12-01T00:00:00Z')]);
});

test('what needs somebody, the drawing that needs it most first', () => {
  const sent = (submissionDate, commentsDate = '', status = 'Under Review') => ({
    status: 'In Progress',
    revisions: rounds({ submissionDate, commentsDate, status }),
  });
  const entries = buildRegister(
    [
      {
        item: item('1'),
        drawing: drawing('1', {
          subDrawings: [
            sub('late', { plannedEndDate: '2026-12-20' }),
            sub('later', { plannedEndDate: '2026-11-20', ...sent('2026-12-20') }),
            sub('long with client', sent('2026-10-01')),
            sub('back', sent('2026-10-01', '2026-12-01', 'Resubmission Required')),
            sub('not sent', { plannedStartDate: '2026-12-01' }),
            sub('to send', { plannedStartDate: '2027-01-06', plannedEndDate: '2027-02-06' }),
            sub('to be approved', { plannedEndDate: '2026-12-23', ...sent('2026-12-22') }),
            sub('beyond', { plannedStartDate: '2027-01-07' }),
            sub('done', { status: 'Approved', plannedEndDate: '2026-12-24' }),
          ],
        }),
      },
      { item: item('2'), drawing: drawing('2', { subDrawings: [sub('owed'), sub('in', { collection: { receivedOn: '2026-12-02' } })] }) },
    ],
    new Map([['2', { poNumbers: ['PO-1'], vendorNames: [] }]]),
    TODAY,
  );
  const found = attention(entries, TODAY);
  const names = (list) => list.map((unit) => unit.sub.id);
  assert.deepEqual(names(found.overdue), ['later', 'late']);
  assert.deepEqual(names(found.withClient), ['long with client', 'later', 'to be approved']);
  assert.deepEqual(names(found.withSel), ['back']);
  assert.deepEqual(names(found.unsent), ['not sent']);
  assert.deepEqual(
    found.dueSoon.map(({ unit, date }) => [unit.sub.id, date]),
    [['to be approved', '2026-12-23'], ['to send', '2027-01-06']],
  );
  assert.deepEqual([names(found.fromVendor), names(found.toSubmit)], [['owed'], ['in']]);
});

test('outstanding work: ordered or planned and not approved, once each, the latest first', () => {
  const rows = [
    { item: item('untouched') },
    { item: item('ordered') },
    { item: item('done'), drawing: drawing('done', { status: 'Approved' }) },
    { item: item('later'), drawing: drawing('later', { plannedEndDate: '2027-02-01' }) },
    { item: item('soon'), drawing: drawing('soon', { plannedEndDate: '2026-12-30' }) },
    { item: item('late'), drawing: drawing('late', { plannedEndDate: '2026-12-01', subDrawings: [sub('a', { plannedEndDate: '2026-12-01' })] }) },
  ];
  const orders = new Map(['ordered', 'done'].map((id) => [id, { poNumbers: ['PO-1', 'PO-2'], vendorNames: [] }]));
  const pending = pendingItems(buildRegister(rows, orders, TODAY));
  assert.deepEqual(pending.map((entry) => entry.id), ['late', 'soon', 'later', 'ordered']);
  assert.deepEqual(REGISTER[2].units.map(isOpenUnit), [false, true]);
});
