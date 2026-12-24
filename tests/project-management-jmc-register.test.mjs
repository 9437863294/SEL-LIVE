import assert from 'node:assert/strict';
import test from 'node:test';

const {
  JMC_OPEN,
  JMC_REJECTED,
  JMC_REMOVED,
  JMC_OVERDUE,
  JMC_UNOWNED,
  JMC_UNCERTIFIED,
  JMC_THROUGH,
  NO_JMC_FILTER,
  billsFromJmc,
  filterJmcLines,
  filterJmcRecords,
  isJmcAt,
  isJmcLeftUncertified,
  isJmcStuck,
  jmcBoqLines,
  jmcByItem,
  jmcByRaiser,
  jmcCategoryChoices,
  jmcCertifiedChanges,
  jmcCertifiedProblem,
  jmcCertifiedWords,
  jmcFiles,
  jmcFormTotals,
  jmcLineCaution,
  jmcLineRefusal,
  jmcLineTotals,
  jmcLinesOf,
  jmcListTotals,
  jmcMoney,
  jmcNumberOf,
  jmcPeriods,
  jmcPrintHref,
  jmcRaisers,
  jmcRecords,
  jmcRowNote,
  jmcRowProblem,
  jmcScopeChoices,
  jmcScopeKey,
  jmcStageDates,
  jmcStageFilter,
  jmcStageRows,
  jmcStageWork,
  jmcStoredItem,
  jmcTrack,
  sameJmcQuantities,
  sortJmcRows,
  withJmcCertified,
} = await import('../src/lib/project-management-jmc-register.ts');
const { actionPast, fromServer, ownLastAction, readStageActions, waitingNames } = await import(
  '../src/lib/project-management-jmc-desk.ts'
);

/* ── Fixtures ───────────────────────────────────────────────────────────────────────────────── */

const steps = [
  { id: 'v', name: 'Verification' },
  { id: 's', name: 'Submission' },
];

const boqItem = (id, overrides = {}) => ({
  id,
  'ERP SL NO': '10',
  'BOQ SL No': '1.1',
  'Scope 1': 'Civil',
  'Scope 2': 'Switchyard',
  Description: 'Earthwork in excavation',
  Unit: 'Cum',
  QTY: '1,000',
  'Unit Rate': '250.50',
  ...overrides,
});

const line = (overrides = {}) => ({
  erpSlNo: '10',
  boqSlNo: '1.1',
  scope1: 'Civil',
  scope2: 'Switchyard',
  description: 'Earthwork in excavation',
  unit: 'Cum',
  rate: 250.5,
  boqQty: 1000,
  executedQty: 100,
  totalAmount: 25050,
  totalCertifiedQty: 0,
  ...overrides,
});

const jmc = (id, overrides = {}) => ({
  id,
  jmcNo: `JMC/${id}`,
  woNo: 'WO/7',
  jmcDate: '2026-11-10',
  createdAt: '2026-11-10T06:00:00.000Z',
  status: 'Pending',
  stage: 'Verification',
  currentStepId: 'v',
  assignees: ['u1'],
  items: [line()],
  history: [
    { action: 'Created', stepName: 'Creation', userId: 'site', userName: 'Site Engineer', timestamp: '2026-11-10T06:00:00.000Z' },
  ],
  ...overrides,
});

const linesOf = (items, entries = []) => jmcBoqLines(items, entries);
const byId = (lines) => new Map(lines.map((entry) => [entry.id, entry]));

/* ── The BOQ ────────────────────────────────────────────────────────────────────────────────── */

test('a BOQ item is read whatever its headings are called', () => {
  const [a] = linesOf([boqItem('a')]);
  assert.equal(a.boqQty, 1000);
  assert.equal(a.rate, 250.5);
  assert.equal(a.unit, 'Cum');

  const [b] = linesOf([
    { id: 'b', 'SL. No.': '2', 'erp sl.no': 'E-2', 'scope1': 'Erection', 'Scope 2': 'Line', 'Item Description': 'Tower', UOM: 'MT', Quantity: 5, 'UNIT PRICE': '9,000' },
  ]);
  assert.deepEqual(
    [b.boqSlNo, b.erpSlNo, b.scope1, b.scope2, b.description, b.unit, b.boqQty, b.rate],
    ['2', 'E-2', 'Erection', 'Line', 'Tower', 'MT', 5, 9000],
  );
});

test('a rate under any other heading is found, and a total rate is not taken for one', () => {
  assert.equal(linesOf([{ id: 'a', 'Total Rate Amount': 900, 'Quoted rate (Rs)': '12.5' }])[0].rate, 12.5);
  assert.equal(linesOf([{ id: 'a', 'Total Rate Amount': 900 }])[0].rate, 0);
});

test('what is certified is counted by item and scope, on every certificate that was not turned down', () => {
  const entries = [
    jmc('1', { items: [line({ certifiedQty: 60 })], status: 'Completed' }),
    jmc('2', { items: [line({ certifiedQty: 40, scope1: ' civil ' })], status: 'Rejected' }),
    jmc('3', { items: [line({ certifiedQty: 500, scope2: 'Line' })] }),
    jmc('4', { items: [{ 'Scope 1': 'Civil', 'Scope 2': 'Switchyard', 'BOQ SL No': '1.1', 'Certified Qty': '10' }] }),
    jmc('5', { items: [line({ certifiedQty: 7 })], status: 'Cancelled' }),
    jmc('6', { items: [line({ certifiedQty: 5, scope1: ' civil ' })] }),
  ];
  const [a] = linesOf([boqItem('a')], entries);
  // As Civil progress counts it: neither the 40 rejected nor the 7 cancelled.
  assert.equal(a.certifiedQty, 75);
  assert.equal(a.balanceQty, 925);
});

test('what is measured and not certified yet is counted apart, without the rejected', () => {
  const entries = [
    jmc('1', { items: [line({ executedQty: 30 })] }),
    jmc('2', { items: [line({ executedQty: 70 })], status: 'Rejected' }),
    jmc('3', { items: [line({ executedQty: 20, certifiedQty: 0 })] }),
  ];
  const [a] = linesOf([boqItem('a')], entries);
  assert.equal(a.pendingQty, 30);
  assert.equal(a.certifiedQty, 0);
});

test('items come in serial number order, 2 before 10', () => {
  const lines = linesOf([
    boqItem('c', { 'ERP SL NO': '10' }),
    boqItem('b', { 'ERP SL NO': '2', 'BOQ SL No': '1.10' }),
    boqItem('a', { 'ERP SL NO': '2', 'BOQ SL No': '1.9' }),
  ]);
  assert.deepEqual(lines.map(({ id }) => id), ['a', 'b', 'c']);
});

test('the scope keeps the spelling the number series was set up with', () => {
  const [a] = linesOf([boqItem('a', { 'Scope 1': 'Civil ' })]);
  assert.equal(a.scope1, 'Civil ');
  assert.equal(jmcScopeKey(a), 'switchyard|civil');
  assert.equal(jmcStoredItem(a, 5).scope1, 'Civil ');
});

test('an item is refused with the reason, and a fully certified one goes on with a warning', () => {
  const [a] = linesOf([boqItem('a', { QTY: 100 })], [jmc('1', { items: [line({ certifiedQty: 100 })] })]);
  assert.equal(jmcLineRefusal(a, new Set()), '');
  assert.match(jmcLineCaution(a), /Fully certified/);
  assert.equal(jmcLineRefusal(a, new Set(['a'])), 'Already on this JMC');
  const [b] = linesOf([boqItem('b', { 'BOQ SL No': ' ' })]);
  assert.match(jmcLineRefusal(b, new Set()), /no BOQ SL No/);
  assert.equal(jmcLineCaution(b), '');
});

test('the picker opens on what can still be measured, and finds words in any order', () => {
  const lines = linesOf(
    [
      boqItem('a', { QTY: 100, 'Category 1': 'Earth' }),
      boqItem('b', { 'BOQ SL No': '1.2', Description: 'Concrete M25', 'Category 1': 'Concrete' }),
      boqItem('c', { 'BOQ SL No': '1.3', 'Scope 1': 'Erection', QTY: '' }),
    ],
    [jmc('1', { items: [line({ certifiedQty: 100 })] })],
  );
  const pick = (filter, onForm = new Set()) =>
    filterJmcLines(lines, { search: '', scope: '', category: '', view: 'available', ...filter }, onForm).map(({ id }) => id);
  assert.deepEqual(pick({}), ['b', 'c']);
  assert.deepEqual(pick({}, new Set(['b'])), ['c']);
  assert.deepEqual(pick({ view: 'unavailable' }), ['a']);
  assert.deepEqual(pick({ view: 'all', search: 'm25 1.2' }), ['b']);
  assert.deepEqual(pick({ scope: jmcScopeKey(lines[2]) }), ['c']);
  assert.deepEqual(pick({ view: 'all', category: 'Earth' }), ['a']);
  assert.deepEqual(jmcCategoryChoices(lines), ['Concrete', 'Earth']);
  assert.deepEqual(jmcScopeChoices(lines).map(({ label }) => label), ['Switchyard, Civil', 'Switchyard, Erection']);
});

/* ── The form ───────────────────────────────────────────────────────────────────────────────── */

test('a line says what is wrong with it', () => {
  const [a] = linesOf([boqItem('a', { QTY: 100 })], [jmc('1', { items: [line({ certifiedQty: 60 })] })]);
  const problem = (qty) => jmcRowProblem({ id: 'a', qty }, a);
  assert.equal(problem('40'), '');
  assert.equal(problem('0'), '');
  assert.match(problem(''), /what was measured/);
  assert.match(problem('12x'), /number/);
  assert.match(problem('-1'), /below zero/);
  assert.equal(problem('41.5'), '1.5 Cum too much: only 40 Cum is left to certify.');
  assert.match(jmcRowProblem({ id: 'z', qty: '1' }, undefined), /no longer in the BOQ/);
});

test('what was certified on a rejected certificate can be measured again', () => {
  const certified = { items: [line({ certifiedQty: 100 })] };
  const of = (status) => linesOf([boqItem('a', { QTY: 100 })], [jmc('1', { ...certified, status })])[0];
  assert.equal(jmcRowProblem({ id: 'a', qty: '1' }, of('Completed')), 'Nothing is left to certify on this item.');
  assert.equal(jmcRowProblem({ id: 'a', qty: '100' }, of('Rejected')), '');
  assert.equal(jmcLineCaution(of('Rejected')), '');
});

test('exactly what is left is accepted, however the decimals add up', () => {
  // 0.3 - 0.1 - 0.1 is 0.09999999999999998 to a computer.
  const [a] = linesOf(
    [boqItem('a', { QTY: 0.3 })],
    [jmc('1', { items: [line({ certifiedQty: 0.1 })] }), jmc('2', { items: [line({ certifiedQty: 0.1 })] })],
  );
  assert.equal(jmcRowProblem({ id: 'a', qty: '0.1' }, a), '');
  assert.notEqual(jmcRowProblem({ id: 'a', qty: '0.101' }, a), '');
});

test('a line within the balance still warns when other certificates hold the rest', () => {
  const [a] = linesOf([boqItem('a', { QTY: 100 })], [jmc('1', { items: [line({ executedQty: 80 })] })]);
  assert.equal(jmcRowNote({ id: 'a', qty: '20' }, a), '');
  assert.equal(
    jmcRowNote({ id: 'a', qty: '30' }, a),
    'Other JMCs hold 80 Cum not certified yet. With this, 10 Cum more than the BOQ.',
  );
});

test('a line with no rate or no BOQ quantity says so once something is measured on it', () => {
  const [noRate] = linesOf([boqItem('a', { 'Unit Rate': '' })]);
  assert.match(jmcRowNote({ id: 'a', qty: '5' }, noRate), /no rate/);
  assert.equal(jmcRowNote({ id: 'a', qty: '0' }, noRate), '');
  const [noQty] = linesOf([boqItem('b', { QTY: '' })]);
  assert.equal(noQty.balanceQty, null);
  assert.equal(jmcRowProblem({ id: 'b', qty: '9999' }, noQty), '');
  assert.match(jmcRowNote({ id: 'b', qty: '5' }, noQty), /no quantity/);
});

test('the totals keep units apart and leave out what is not a quantity', () => {
  const lines = linesOf([
    boqItem('a'),
    boqItem('b', { 'BOQ SL No': '2', Unit: 'cum', 'Unit Rate': 10 }),
    boqItem('c', { 'BOQ SL No': '3', Unit: 'MT', 'Unit Rate': 100 }),
  ]);
  const totals = jmcFormTotals(
    [{ id: 'a', qty: '2' }, { id: 'b', qty: '1.5' }, { id: 'c', qty: '3' }, { id: 'c', qty: '' }, { id: 'x', qty: '9' }],
    byId(lines),
  );
  assert.deepEqual(totals.units, [{ unit: 'Cum', qty: 3.5 }, { unit: 'MT', qty: 3 }]);
  assert.equal(totals.amount, 2 * 250.5 + 15 + 300);
  assert.equal(totals.measured, 3);
});

test('rows are kept in the order they are printed, a vanished item last', () => {
  const lines = linesOf([boqItem('a', { 'ERP SL NO': '2' }), boqItem('b', { 'ERP SL NO': '10' })]);
  const rows = sortJmcRows([{ id: 'gone', qty: '' }, { id: 'b', qty: '1' }, { id: 'a', qty: '2' }], byId(lines));
  assert.deepEqual(rows.map(({ id }) => id), ['a', 'b', 'gone']);
});

test('a stored line holds the names every register reads', () => {
  const [a] = linesOf([boqItem('a')], [jmc('1', { items: [line({ certifiedQty: 60 })] })]);
  assert.deepEqual(jmcStoredItem(a, 12), {
    erpSlNo: '10',
    boqSlNo: '1.1',
    description: 'Earthwork in excavation',
    unit: 'Cum',
    rate: 250.5,
    executedQty: 12,
    totalAmount: 3006,
    boqQty: 1000,
    totalCertifiedQty: 60,
    scope1: 'Civil',
    scope2: 'Switchyard',
  });
});

test('money is written to the paisa, and never as NaN', () => {
  assert.equal(jmcMoney(1234567.5), '₹12,34,567.50');
  assert.equal(jmcMoney(Number.NaN), '₹0.00');
});

test('a number is built from its series, and an empty part is left out', () => {
  assert.equal(jmcNumberOf({ prefix: 'SEL/', format: '26-27/', suffix: '/C', startingIndex: 7 }), 'SEL/26-27/0007/C');
  assert.equal(jmcNumberOf({ startingIndex: 12345 }), '12345');
});

/* ── The register ───────────────────────────────────────────────────────────────────────────── */

const approve = (stepName, timestamp, userId = 'u1') => ({ action: 'Approve', stepName, timestamp, userId, userName: userId });

const register = () =>
  jmcRecords(
    [
      jmc('1', { deadline: '2026-11-12T06:00:00.000Z' }),
      jmc('2', {
        jmcDate: '2026-11-20',
        currentStepId: 's',
        stage: 'Submission',
        status: 'In Progress',
        items: [line({ certifiedQty: 50, scope1: 'Erection' })],
        history: [...jmc('2').history, approve('Verification', '2026-11-12T06:00:00.000Z')],
      }),
      jmc('3', { status: 'Completed', stage: 'Completed', currentStepId: null, items: [line({ certifiedQty: 100 })] }),
      jmc('4', { status: 'Rejected', stage: 'Rejected', currentStepId: null }),
      jmc('5', { currentStepId: 'gone', stage: 'Old stage' }),
    ],
    steps,
  );

test('a record says where the certificate is', () => {
  assert.deepEqual(register().map(({ stage }) => stage), [
    'Verification',
    'Submission',
    'Completed',
    'Rejected',
    'Old stage (no longer a stage)',
  ]);
});

test('a deadline counts only while somebody has the certificate', () => {
  const [open, , through] = jmcRecords(
    [jmc('1', { deadline: '2026-11-12' }), jmc('2'), jmc('3', { status: 'Completed', deadline: '2026-11-12' })],
    steps,
  );
  assert.ok(open.deadline);
  assert.equal(through.deadline, null);
});

test('certificates are filtered by where they are, scope, date and what is on them', () => {
  const records = register();
  const ids = (filter) => filterJmcRecords(records, { ...NO_JMC_FILTER, ...filter }, steps).map(({ id }) => id);
  assert.deepEqual(ids({}), ['1', '2', '3', '4', '5']);
  assert.deepEqual(ids({ where: JMC_OPEN }), ['1', '2', '5']);
  assert.deepEqual(ids({ where: jmcStageFilter('s') }), ['2']);
  assert.deepEqual(ids({ where: JMC_THROUGH }), ['3']);
  assert.deepEqual(ids({ where: JMC_REJECTED }), ['4']);
  assert.deepEqual(ids({ where: JMC_REMOVED }), ['5']);
  assert.deepEqual(ids({ scope: 'switchyard|erection' }), ['2']);
  assert.deepEqual(ids({ from: '2026-11-15' }), ['2']);
  assert.deepEqual(ids({ search: 'excavation jmc/3' }), ['3']);
  assert.equal(isJmcAt(records[0], jmcStageFilter('v'), steps), true);
});

test('certificates are listed by what is wrong with them', () => {
  const late = { deadline: '2026-11-12T06:00:00.000Z' };
  const records = jmcRecords(
    [
      jmc('late', { ...late, assignees: ['u1'] }),
      jmc('nobody', { assignees: [] }),
      // At a stage since removed: it has a list of its own, however late it is.
      jmc('gone', { ...late, currentStepId: 'gone' }),
      jmc('part', { status: 'Completed', items: [line({ certifiedQty: 0 }), line()] }),
      jmc('whole', { ...late, status: 'Completed', items: [line({ certifiedQty: 0 })] }),
      jmc('rejected', { ...late, status: 'Rejected' }),
    ],
    steps,
  );
  const at = (where, now) =>
    filterJmcRecords(records, { ...NO_JMC_FILTER, where }, steps, new Date(now)).map(({ id }) => id);
  assert.deepEqual(at(JMC_OVERDUE, '2026-11-13'), ['late']);
  assert.deepEqual(at(JMC_OVERDUE, '2026-11-11'), []);
  assert.deepEqual(at(JMC_UNOWNED, '2026-11-13'), ['nobody']);
  assert.deepEqual(at(JMC_UNCERTIFIED, '2026-11-13'), ['part']);
});

test('a list adds up without the rejected certificates', () => {
  const totals = jmcListTotals(register());
  assert.equal(totals.count, 5);
  assert.equal(totals.rejected, 1);
  assert.equal(totals.through, 1);
  assert.equal(totals.open, 3);
  assert.equal(totals.value, 4 * 25050);
  assert.equal(totals.certified, 150 * 250.5);
  assert.equal(totals.certifiedPct, 37.5);
  assert.equal(jmcListTotals([]).certifiedPct, null);
});

test('a line certified at nothing is not the same as one nobody has certified', () => {
  const [zero, blank] = jmcLinesOf(jmc('1', { items: [line({ certifiedQty: 0 }), line({ certifiedQty: '' })] }));
  assert.equal(zero.certifiedQty, 0);
  assert.equal(blank.certifiedQty, null);
});

test('a certificate with no lines, or broken ones, reads as empty', () => {
  assert.deepEqual(jmcLinesOf({ id: 'a' }), []);
  assert.deepEqual(jmcLinesOf({ id: 'a', items: [null, 'x'] }), []);
  const [record] = jmcRecords([{ id: 'a', history: [null] }], steps);
  assert.equal(record.value, 0);
  assert.equal(record.certifiedPct, null);
  assert.equal(record.raisedBy, '');
});

test('each stage shows when it was last approved', () => {
  const [, second] = register();
  const [verified, submitted] = jmcStageDates(second.entry, steps);
  assert.equal(verified.toISOString(), '2026-11-12T06:00:00.000Z');
  assert.equal(submitted, null);
});

const track = (record) => jmcTrack(record, steps).map(({ state, at }) => [state, at?.toISOString().slice(0, 10)]);

test('the run of a certificate says what is behind it, where it waits and what is ahead', () => {
  const [first, second] = register();
  assert.deepEqual(track(first), [
    ['now', undefined],
    ['ahead', undefined],
  ]);
  assert.deepEqual(track(second), [
    ['done', '2026-11-12'],
    ['now', undefined],
  ]);
});

test('a stage it passed without an approval on record is not shown as approved', () => {
  const [, , through] = register();
  assert.deepEqual(track(through), [
    ['skipped', undefined],
    ['skipped', undefined],
  ]);
});

test('a rejected certificate stops at the stage that turned it down', () => {
  const rejectedAt = (stepName) =>
    jmcRecords(
      [
        jmc('1', {
          status: 'Rejected',
          stage: 'Rejected',
          currentStepId: null,
          history: [
            approve('Verification', '2026-11-12T06:00:00.000Z'),
            { action: 'Reject', stepName, timestamp: '2026-11-14T06:00:00.000Z' },
          ],
        }),
      ],
      steps,
    )[0];
  assert.deepEqual(track(rejectedAt('Submission')), [
    ['done', '2026-11-12'],
    ['stopped', '2026-11-14'],
  ]);
  // Turned down at a stage since removed: only what was approved is known.
  assert.deepEqual(track(rejectedAt('Old stage')), [
    ['done', '2026-11-12'],
    ['ahead', undefined],
  ]);
});

test('a certificate through every stage with nothing certified on a line is found', () => {
  const at = (status, items) => jmcRecords([jmc('1', { status, currentStepId: null, items })], steps)[0];
  assert.equal(isJmcLeftUncertified(at('Completed', [line({ certifiedQty: 5 }), line()])), true);
  assert.equal(isJmcLeftUncertified(at('Completed', [line({ certifiedQty: 0 })])), false);
  assert.equal(isJmcLeftUncertified(at('Rejected', [line()])), false);
  assert.equal(isJmcLeftUncertified(register()[0]), false);
});

test('the lines of a certificate add up by unit, and what nobody certified is not a zero', () => {
  const [mixed, open] = jmcRecords(
    [
      jmc('1', {
        items: [
          line({ unit: 'Cum', executedQty: 10, certifiedQty: 8, rate: 100, totalAmount: 1000 }),
          line({ unit: 'cum', executedQty: 2.5, certifiedQty: null, rate: 100, totalAmount: 250 }),
          line({ unit: 'Nos', executedQty: 4, certifiedQty: 0, rate: 10, totalAmount: 40 }),
        ],
      }),
      jmc('2', { items: [line({ unit: 'Cum', executedQty: 10 })] }),
    ],
    steps,
  );
  assert.deepEqual(jmcLineTotals(mixed.lines), {
    executed: [
      { unit: 'Cum', qty: 12.5 },
      { unit: 'Nos', qty: 4 },
    ],
    certified: [
      { unit: 'Cum', qty: 8 },
      { unit: 'Nos', qty: 0 },
    ],
    amount: 1290,
    certifiedAmount: 800,
    uncertified: 1,
  });
  assert.deepEqual(jmcLineTotals(open.lines).certified, []);
});

test('the bills made from a certificate are found by the JMC their lines name', () => {
  const bills = [
    { billNo: 'B-1', items: [{ jmcEntryId: 'a' }, { jmcEntryId: 'b' }] },
    { proformaNo: 'P-1', items: [{ jmcEntryId: 'b' }] },
    { items: [null, { jmcEntryId: 'b' }] },
    { billNo: 'B-2', items: 'broken' },
    { billNo: 'B-3' },
  ];
  assert.deepEqual(billsFromJmc(bills, 'b'), ['B-1', 'P-1', 'one without a number']);
  assert.deepEqual(billsFromJmc(bills, 'c'), []);
});

test('the papers come once each, the last approval first, and only real links', () => {
  const file = (name, url) => ({ name, url });
  const entry = jmc('1', {
    history: [
      { action: 'Update Certified Qty', timestamp: '2026-11-14', attachment: file('note.pdf', 'https://x/note') },
      { ...approve('Verification', '2026-11-12'), attachment: file('first.pdf', 'https://x/first') },
      { ...approve('Submission', '2026-11-13'), attachment: file('', 'https://x/second') },
      { ...approve('Submission', '2026-11-15'), attachment: file('bad', 'javascript:alert(1)') },
    ],
    certifiedAttachments: [file('note.pdf', 'https://x/note'), file('sheet.pdf', 'https://x/sheet')],
  });
  assert.deepEqual(jmcFiles(entry), [
    { name: 'Attached file', url: 'https://x/second' },
    { name: 'first.pdf', url: 'https://x/first' },
    { name: 'note.pdf', url: 'https://x/note' },
    { name: 'sheet.pdf', url: 'https://x/sheet' },
  ]);
});

test('the print link follows the project name, and there is none without one', () => {
  assert.equal(
    jmcPrintHref('765kV Line (Pkg 2)', 'abc'),
    '/billing-recon/765kv-line-pkg-2/jmc/abc/print?register=project',
  );
  assert.equal(jmcPrintHref('', 'abc'), '');
  assert.equal(jmcPrintHref(undefined, 'abc'), '');
});

/* ── Reports ────────────────────────────────────────────────────────────────────────────────── */

test('a BOQ item is added up over its certificates, without the rejected', () => {
  const records = jmcRecords(
    [
      jmc('1', { items: [line({ certifiedQty: 90 })] }),
      jmc('2', { createdAt: '2026-11-20T00:00:00.000Z', items: [line({ boqQty: 1200, executedQty: 40, totalAmount: 10020 })] }),
      jmc('3', { status: 'Rejected' }),
    ],
    steps,
  );
  const [item, ...rest] = jmcByItem(records);
  assert.equal(rest.length, 0);
  assert.equal(item.boqQty, 1200);
  assert.equal(item.executedQty, 140);
  assert.equal(item.certifiedQty, 90);
  assert.equal(item.pendingQty, 40);
  assert.equal(item.balanceQty, 1110);
  assert.equal(item.jmcs, 2);
  assert.equal(item.value, 25050 + 10020);
});

test('what is left of an item counts every certificate, whichever are chosen', () => {
  const all = jmcRecords(
    [
      jmc('old', { jmcDate: '2026-10-05', items: [line({ certifiedQty: 90 })] }),
      jmc('new', { jmcDate: '2026-11-20', items: [line({ certifiedQty: 10, executedQty: 12 })] }),
    ],
    steps,
  );
  const [chosen] = jmcByItem(filterJmcRecords(all, { ...NO_JMC_FILTER, from: '2026-11-01' }, steps), all);
  assert.equal(chosen.jmcs, 1);
  assert.equal(chosen.certifiedQty, 10);
  assert.equal(chosen.balanceQty, 900);
  assert.equal(chosen.overQty, 0);
});

test('an item certified beyond the BOQ says by how much, and one with no BOQ quantity does not', () => {
  const records = jmcRecords(
    [
      jmc('1', {
        items: [
          line({ boqQty: 100, certifiedQty: 112.5 }),
          line({ boqSlNo: '1.2', boqQty: 0, certifiedQty: 5 }),
        ],
      }),
    ],
    steps,
  );
  const [over, unchecked] = jmcByItem(records);
  assert.equal(over.balanceQty, 0);
  assert.equal(over.overQty, 12.5);
  assert.equal(unchecked.balanceQty, null);
  assert.equal(unchecked.overQty, 0);
});

test('lines without a serial number are kept apart by their description', () => {
  const records = jmcRecords(
    [jmc('1', { items: [line({ boqSlNo: '', description: 'A' }), line({ boqSlNo: '', description: 'B' })] })],
    steps,
  );
  assert.equal(jmcByItem(records).length, 2);
});

test('work at a stage is counted for the person who did it, once for each certificate', () => {
  const records = jmcRecords(
    [
      jmc('1', {
        status: 'In Progress',
        currentStepId: 's',
        assignees: ['u2', 'u2', 'u3'],
        history: [
          ...jmc('1').history,
          approve('Verification', '2026-11-12T06:00:00.000Z'),
          approve('Verification', '2026-11-14T06:00:00.000Z'),
        ],
      }),
      jmc('2', {
        status: 'Rejected',
        currentStepId: null,
        history: [
          ...jmc('2').history,
          { action: 'Reject', stepName: 'Verification', userId: 'u1', timestamp: '2026-11-11T06:00:00.000Z' },
        ],
      }),
      jmc('3', { assignees: [] }),
    ],
    steps,
  );
  const work = jmcStageWork(records, steps);
  const of = (stage, userId) => work.find((entry) => entry.stage === stage && entry.userId === userId);
  assert.equal(of('Verification', 'u1').sentOn, 1);
  assert.equal(of('Verification', 'u1').rejected, 1);
  // Two, four and one day after it was raised.
  assert.equal(of('Verification', 'u1').averageDays, 2.3);
  assert.equal(of('Verification', '').waiting, 1);
  assert.equal(of('Submission', 'u2').waiting, 1);
  assert.equal(of('Submission', 'u3').waiting, 1);
  assert.equal(of('Submission', 'u2').averageDays, null);
  assert.equal(of('Verification', 'u1').userName, 'u1');
  assert.equal(of('Submission', 'u2').userName, '');
  assert.deepEqual(jmcStageWork(jmcRecords([jmc('1')], []), []), []);
});

test('the people who raised certificates are listed once each', () => {
  assert.deepEqual(jmcRaisers(register()), [{ id: 'site', name: 'Site Engineer' }]);
});

test('each stage says what waits there and what was decided there', () => {
  const [verification, submission] = jmcStageRows(register(), steps, new Date('2026-11-13'));
  assert.deepEqual(verification, {
    id: 'v',
    name: 'Verification',
    waiting: 1,
    waitingValue: 25050,
    overdue: 1,
    approved: 1,
    rejected: 0,
    averageDays: 2,
  });
  assert.equal(submission.waiting, 1);
  assert.equal(submission.overdue, 0);
  assert.equal(submission.approved, 0);
  assert.equal(submission.averageDays, null);

  const turnedDown = jmcRecords(
    [
      jmc('1', {
        status: 'Rejected',
        history: [{ action: 'Reject', stepName: 'Verification', userId: 'u1', timestamp: '2026-11-11T06:00:00.000Z' }],
      }),
    ],
    steps,
  );
  assert.equal(jmcStageRows(turnedDown, steps, new Date('2026-11-13'))[0].rejected, 1);
  assert.deepEqual(jmcStageRows(turnedDown, [], new Date('2026-11-13')), []);
});

test('what each person raised adds up as the log does', () => {
  const by = (id, name, overrides = {}) =>
    jmc(`${id}-${name}`, { history: [{ action: 'Created', userId: id, userName: name }], ...overrides });
  const rows = jmcByRaiser(
    jmcRecords(
      [
        by('b', 'Bikash'),
        by('a', 'Asha', { items: [line({ certifiedQty: 50 })] }),
        by('a', 'Asha', { status: 'Rejected' }),
        jmc('nameless', { history: [] }),
      ],
      steps,
    ),
  );
  assert.deepEqual(
    rows.map(({ name, count, rejected, value, certified }) => [name, count, rejected, value, certified]),
    [
      ['Asha', 2, 1, 25050, 12525],
      ['', 1, 0, 25050, 0],
      ['Bikash', 1, 0, 25050, 0],
    ],
  );
});

test('the periods are those the certificates are dated in, the newest first', () => {
  const dated = (...days) => days.map((day) => ({ date: day ? new Date(`${day}T09:00:00`) : null }));
  const { financialYears, years, months } = jmcPeriods(dated('2026-03-31', '2026-04-01', null, '2024-02-10', '2026-04-20'));
  assert.deepEqual(financialYears, [
    { value: '2026-04-01|2027-03-31', label: '2026-27' },
    { value: '2025-04-01|2026-03-31', label: '2025-26' },
    { value: '2023-04-01|2024-03-31', label: '2023-24' },
  ]);
  assert.deepEqual(years.map(({ label }) => label), ['2026', '2024']);
  assert.deepEqual(months, [
    { value: '2026-04-01|2026-04-30', label: 'April 2026' },
    { value: '2026-03-01|2026-03-31', label: 'March 2026' },
    { value: '2024-02-01|2024-02-29', label: 'February 2024' },
  ]);
});

/* ── The desk ───────────────────────────────────────────────────────────────────────────────── */

test('a stage offers each action once, with the comment it asks for', () => {
  const step = { actions: ['Approve', { name: 'Reject', requiresComment: true }, 'Approve', { name: ' ' }, null, 'Dance'] };
  assert.deepEqual(readStageActions(step, ['Approve', 'Reject']), [
    { name: 'Approve', requiresComment: false },
    { name: 'Reject', requiresComment: true },
  ]);
  assert.deepEqual(readStageActions(step).map(({ name }) => name), ['Approve', 'Reject', 'Dance']);
  assert.deepEqual(readStageActions(undefined), []);
});

test('an action is spoken of in the past', () => {
  assert.equal(actionPast('Verified'), 'verified');
  assert.equal(actionPast('Needs Correction'), 'marked for correction');
  assert.equal(actionPast('Recheck'), 'updated: Recheck');
});

test('the last thing a person did at a stage is found, whatever the order of the history', () => {
  const history = [approve('Verification', '2026-11-14', 'u1'), approve('Verification', '2026-11-12', 'u1'), approve('Submission', '2026-11-20', 'u1')];
  assert.equal(ownLastAction(history, 'Verification', 'u1').at.getDate(), 14);
  assert.equal(ownLastAction(history, 'Verification', 'u2'), null);
  assert.equal(ownLastAction(history, 'Verification', ''), null);
  assert.equal(ownLastAction(undefined, 'Verification', 'u1'), null);
});

test('the people a certificate waits for are named, and the ones no longer listed counted', () => {
  const people = [{ id: 'a', name: 'Asha' }, { id: 'b', email: 'b@example.com' }];
  assert.deepEqual(waitingNames(['a', 'b', 'b', 'c'], people), { names: ['Asha', 'b@example.com'], unknown: 1 });
  assert.deepEqual(waitingNames(null, people), { names: [], unknown: 0 });
});

test('an answer that did not come from the server is refused', () => {
  const answer = { metadata: { fromCache: false }, docs: [] };
  assert.equal(fromServer(answer), answer);
  assert.throws(() => fromServer({ metadata: { fromCache: true } }), /could not be reached/);
});

/* ── Certified quantities, once the run is over ─────────────────────────────────────────────── */

const finishedItems = [
  { boqSlNo: '1.1', scope1: 'Civil', scope2: 'Yard', unit: 'Cum', rate: 10, executedQty: 100, note: 'kept' },
  null,
  { boqSlNo: '1.2', scope1: 'Civil', scope2: 'Yard', unit: 'Cum', rate: 10, executedQty: 50, certifiedQty: 40 },
  { boqSlNo: '', scope1: 'Civil', scope2: 'Yard', unit: 'Nos', rate: 10, executedQty: '7', 'Certified Qty': '5' },
];

test('a certified quantity stays within what was executed, and is not emptied', () => {
  const [open, certified] = jmcLinesOf({ id: 'x', items: finishedItems });
  assert.equal(jmcCertifiedProblem('', open), '');
  assert.equal(jmcCertifiedProblem(' ', certified), 'Enter what was certified, or 0.');
  assert.equal(jmcCertifiedProblem('0', certified), '');
  assert.equal(jmcCertifiedProblem('ten', open), 'Enter a number.');
  assert.equal(jmcCertifiedProblem('-1', open), 'A quantity cannot be below zero.');
  assert.equal(jmcCertifiedProblem('100', open), '');
  assert.equal(jmcCertifiedProblem('1,00.0', open), '');
  assert.equal(jmcCertifiedProblem('100.5', open), 'Only 100 Cum was executed.');
  // An old certificate can hold more than was executed: left alone, it does not stand in the way.
  assert.equal(jmcCertifiedProblem('60', { ...certified, certifiedQty: 60 }), '');
});

test('only what changed is written, on the right item, and the history says what it was', () => {
  const lines = jmcLinesOf({ id: 'x', items: finishedItems });
  const changes = jmcCertifiedChanges(lines, ['90', '40', '6']);
  assert.deepEqual(changes, [
    { index: 0, from: null, to: 90 },
    { index: 2, from: 5, to: 6 },
  ]);
  assert.deepEqual(jmcCertifiedChanges(lines, ['', '40', '5']), []);
  const items = withJmcCertified(finishedItems, changes);
  assert.deepEqual(items[0], { ...finishedItems[0], certifiedQty: 90 });
  assert.equal(items[1], null);
  assert.equal(items[2], finishedItems[2]);
  assert.deepEqual(
    jmcLinesOf({ id: 'x', items }).map(({ certifiedQty }) => certifiedQty),
    [90, 40, 6],
  );
  assert.equal(finishedItems[0].certifiedQty, undefined);
  assert.equal(
    jmcCertifiedWords(lines, changes, ' Signed copy came late '),
    '1.1: 90 Cum, not certified before; Item 3: 6 Nos, was 5. Reason: Signed copy came late',
  );
  assert.equal(sameJmcQuantities(lines, jmcLinesOf({ id: 'x', items: finishedItems })), true);
  assert.equal(sameJmcQuantities(lines, jmcLinesOf({ id: 'x', items })), false);
  assert.equal(sameJmcQuantities(lines, lines.slice(1)), false);
});

test('a JMC is stuck at a stage that is gone, or with nobody who can act', () => {
  const people = [{ id: 'a', status: 'Active' }, { id: 'left', status: 'Inactive' }];
  const [held, empty, leftOnly, removed, done] = jmcRecords(
    [
      { id: '1', status: 'In Progress', currentStepId: 'v', assignees: ['a'], items: [] },
      { id: '2', status: 'In Progress', currentStepId: 'v', assignees: [], items: [] },
      { id: '3', status: 'In Progress', currentStepId: 'v', assignees: ['left'], items: [] },
      { id: '4', status: 'In Progress', currentStepId: 'old', stage: 'Old', assignees: ['a'], items: [] },
      { id: '5', status: 'Completed', assignees: [], items: [] },
    ],
    steps,
  );
  assert.deepEqual(
    [held, empty, leftOnly, removed, done].map((record) => isJmcStuck(record, people)),
    [false, true, true, true, false],
  );
  assert.equal(isJmcAt(leftOnly, JMC_UNOWNED, steps, new Date(), people), true);
  assert.equal(isJmcAt(leftOnly, JMC_UNOWNED, steps), false);
});
