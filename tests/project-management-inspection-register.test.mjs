import assert from 'node:assert/strict';
import test from 'node:test';

const {
  buildCallRegister,
  callDue,
  callFiles,
  callLineAvailability,
  callRegisterExport,
  callResult,
  callViewCounts,
  checkCallForm,
  checkCallLineQty,
  checkResult,
  filterCallRegister,
  findCreatedCall,
  isLineStarted,
  lineNext,
  lineResult,
  lineState,
  nextPunchId,
  outstandingRework,
  parseCallView,
  parseResultDraft,
  punchText,
  readCallDashboard,
  refusalOfLine,
  registerResult,
  resultBalance,
  resultDraftOf,
  resultPayload,
  serialiseResultDraft,
  sortCallRegister,
  withAccepted,
  withRejected,
} = await import('../src/lib/project-management-inspection-register.ts');
const { NO_DOCUMENT_FILTERS, unitTotalText } = await import('../src/lib/project-management-mc-register.ts');
const { buildInspectionLedger, inspectionPoLineKey } = await import(
  '../src/lib/project-management-inspection-quantity.ts'
);

const TODAY = '2026-12-23';

const call = (id, overrides = {}) => ({
  id,
  callNumber: `IC-20261220-${id.toUpperCase()}`,
  globalProjectId: 'gp',
  vendorId: 'v1',
  vendorName: 'Alpha Steel',
  callDate: '2026-12-20',
  status: 'Called',
  revision: 0,
  createdBy: 'u1',
  ...overrides,
});

const item = (id, callId, overrides = {}) => ({
  id,
  callId,
  poId: 'po1',
  poNumber: 'PO-001',
  poLineId: 'l1',
  itemDescription: 'Tower Structure',
  unit: 'MT',
  offeredQty: 10,
  status: 'Pending',
  ...overrides,
});

const punch = (overrides = {}) => ({
  punchId: 'p1',
  description: 'Weld spatter',
  severity: 'Major',
  closed: false,
  ...overrides,
});

const line = (overrides = {}) => ({ accepted: '', rejected: '', remarks: '', punch: [], ...overrides });
const draft = (lines, overrides = {}) => ({ inspectionDate: TODAY, inspectorName: '', lines, ...overrides });
const fields = (check) => check.problems.map((problem) => problem.field);

test('due and overdue are said in words, and only while a call is live', () => {
  assert.equal(callDue(call('a'), TODAY).text, 'Overdue by 3 days');
  assert.equal(callDue(call('a', { callDate: '2026-12-22' }), TODAY).text, 'Overdue by 1 day');
  assert.equal(callDue(call('a', { callDate: TODAY }), TODAY).text, 'Due today');
  assert.equal(callDue(call('a', { callDate: '2026-12-24' }), TODAY).text, 'Due tomorrow');
  assert.equal(callDue(call('a', { callDate: '2027-01-02' }), TODAY).text, 'Due in 10 days');
  assert.equal(callDue(call('a', { callDate: '' }), TODAY).kind, 'none');
  assert.equal(callDue(call('a', { status: 'Completed' }), TODAY).kind, 'closed');
  assert.equal(callDue(call('a', { status: 'Draft' }), TODAY).kind, 'closed');
});

test('a call says how it went', () => {
  const passed = item('i1', 'a', { status: 'Passed', acceptedQty: 10 });
  const part = item('i2', 'a', { status: 'Passed', acceptedQty: 8 });
  const failed = item('i3', 'a', { status: 'Failed', acceptedQty: 0 });
  const held = item('i4', 'a', { status: 'Passed with Punch Items', acceptedQty: 10, punchItems: [punch()] });
  const text = (items) => callResult(call('a'), items)?.text;
  assert.equal(text([item('i0', 'a')]), 'Awaiting result');
  assert.equal(text([passed, item('i0', 'a')]), '1 of 2 lines recorded');
  assert.equal(text([passed]), 'Accepted');
  assert.equal(text([passed, part]), 'Part accepted');
  assert.equal(text([passed, failed]), 'Part accepted');
  assert.equal(text([failed]), 'Rejected');
  assert.equal(text([held]), 'Accepted, punch open');
  assert.equal(callResult(call('a', { status: 'Draft' }), [passed]), null);
  assert.equal(lineResult(held, call('a')).text, 'Accepted, punch open');
  assert.equal(
    lineResult({ ...held, punchItems: [punch({ closed: true })] }, call('a')).text,
    'Accepted',
  );
  assert.equal(lineResult(item('i0', 'a'), call('a', { status: 'Draft' })).text, 'Not offered yet');
});

test('a line says what happens next', () => {
  const next = (overrides, status = 'Completed') => lineNext(item('i1', 'a', overrides), call('a', { status }));
  assert.equal(next({}, 'Called'), 'Record the result');
  assert.equal(next({ status: 'Passed', acceptedQty: 10 }), 'Ready for MDCC');
  assert.equal(next({ status: 'Passed', acceptedQty: 8 }), 'MDCC, and rework the rest');
  assert.equal(next({ status: 'Failed', acceptedQty: 0 }), 'Rework, then offer again');
  const held = { status: 'Passed with Punch Items', acceptedQty: 10 };
  assert.equal(next({ ...held, punchItems: [punch()] }), 'Close the punch item before MDCC');
  // A Minor item goes to site with the material.
  assert.equal(next({ ...held, punchItems: [punch({ severity: 'Minor' })] }), 'Ready for MDCC');
  assert.equal(next({ status: 'Cancelled' }), '');
});

test('a punch item reads as a sentence', () => {
  assert.equal(punchText(punch()), 'Major: Weld spatter (open)');
  assert.equal(punchText(punch({ targetDate: '2027-01-12' })), 'Major: Weld spatter (open, close by 12 Jan 2027)');
  assert.equal(punchText(punch({ closed: true, closedDate: '2026-12-23' })), 'Major: Weld spatter (closed 23 Dec 2026)');
});

test('the register: undecided is a dash, nothing accepted is a zero', () => {
  const [waiting, rejected] = buildCallRegister(
    [call('a'), call('b', { status: 'Completed' })],
    [item('i1', 'a'), item('i2', 'b', { status: 'Failed', acceptedQty: 0 })],
  );
  assert.equal(unitTotalText(waiting.accepted), '—');
  assert.equal(unitTotalText(rejected.accepted), '0');
  assert.equal(unitTotalText(rejected.rejected), '10 MT');
});

test('a cancelled call still says what had been offered', () => {
  const [record] = buildCallRegister([call('a', { status: 'Cancelled' })], [item('i1', 'a', { status: 'Cancelled' })]);
  assert.equal(record.itemCount, 1);
  assert.equal(unitTotalText(record.offered), '10 MT');
});

test('views: overdue, rework and open punch items, with their counts', () => {
  const records = buildCallRegister(
    [
      call('late'),
      call('soon', { callDate: '2026-12-30' }),
      call('part', { status: 'Partially Inspected', callDate: '2026-12-25' }),
      call('done', { status: 'Completed' }),
      call('gone', { status: 'Cancelled' }),
    ],
    [
      item('i1', 'late'),
      item('i2', 'done', { status: 'Passed with Punch Items', acceptedQty: 7, punchItems: [punch({ severity: 'Minor' })] }),
    ],
  );
  const pick = (view) => filterCallRegister(records, view, NO_DOCUMENT_FILTERS, TODAY).map((record) => record.id);
  assert.deepEqual(pick('Called'), ['late', 'soon', 'part']);
  assert.deepEqual(pick('overdue'), ['late']);
  assert.deepEqual(pick('rework'), ['done']);
  assert.deepEqual(pick('punch'), ['done']);
  const counts = callViewCounts(records, TODAY);
  assert.deepEqual([counts.all, counts.Called, counts.overdue, counts.punch, counts.Cancelled], [5, 3, 1, 1, 1]);
  assert.equal(parseCallView('undefined'), 'all');
  assert.equal(sortCallRegister(records, 'newest')[0].id, 'soon');
});

/** A result on its way through the stages, for these lines. */
const request = (id, itemIds, overrides = {}) => ({
  id,
  callId: 'a',
  status: 'Pending',
  currentStepIndex: 0,
  currentStepName: 'QA Review',
  assignees: ['u2'],
  actionLogs: [],
  inspectionDate: '2026-12-21',
  inspectorName: 'Asha',
  results: itemIds.map((itemId) => ({ itemId, offeredQty: 10, acceptedQty: 8, remarks: 'Two bent', punchItems: [punch()] })),
  ...overrides,
});

test('a result in approval has had its inspection: nothing is late, and nobody records it again', () => {
  const calls = [call('a')];
  const items = [item('i1', 'a', { approvalId: 'r1' }), item('i2', 'a', { approvalId: 'r1' })];
  const approvals = { requests: [request('r1', ['i1', 'i2'])], stageCount: 2 };
  const [record] = buildCallRegister(calls, items, { approvals });
  assert.deepEqual([record.isInspected, record.toRecord.length, record.waiting.length], [true, 0, 1]);
  assert.equal(callDue(record, TODAY).text, '');
  assert.equal(registerResult(record).text, 'Result in approval');
  assert.deepEqual(lineState(record, record.items[0]), {
    result: { text: 'In approval', tone: 'progress' },
    next: 'Approval at QA Review',
  });
  const pick = (view) => filterCallRegister([record], view, NO_DOCUMENT_FILTERS, TODAY).length;
  assert.deepEqual([pick('approval'), pick('Called'), pick('overdue')], [1, 0, 0]);

  const { columns, rows } = callRegisterExport([record], TODAY, (sent) => `${sent.currentStepName}: Chitra`);
  assert.deepEqual([rows[0].status, rows[0].waiting, rows[0].accepted], ['Result in approval', 'QA Review: Chitra', '']);
  assert.ok(columns.some((column) => column.header === 'Waiting at'));

  // Approvals that could not be read: it says so, and does not offer what may already be recorded.
  const [unread] = buildCallRegister(calls, items);
  assert.deepEqual([unread.toRecord.length, lineState(unread, unread.items[0]).result.text], [0, 'In approval']);
});

test('a call with one line in approval still waits for the inspection of the others', () => {
  const [record] = buildCallRegister(
    [call('a')],
    [item('i1', 'a', { approvalId: 'r1' }), item('i2', 'a')],
    { approvals: { requests: [request('r1', ['i1'])], stageCount: 2 } },
  );
  assert.deepEqual([record.isInspected, record.toRecord.map((line) => line.id)], [false, ['i2']]);
  assert.equal(callDue(record, TODAY).text, 'Overdue by 3 days');
  assert.equal(lineState(record, record.items[1]).next, 'Record the result');
});

test('the last refusal of a line is known until its result is sent again', () => {
  const refused = (id, seconds, remark) =>
    request(id, ['i1'], { status: 'Rejected', actionLogs: [{ action: 'Reject', comment: remark, timestamp: { seconds, nanoseconds: 0 } }] });
  const requests = [refused('r1', 100, 'No report'), refused('r2', 200, 'Wrong date')];
  assert.equal(refusalOfLine(item('i1', 'a', { approvalId: '' }), requests).comment, 'Wrong date');
  assert.equal(refusalOfLine(item('i1', 'a', { approvalId: 'r3' }), requests), undefined);
  assert.equal(refusalOfLine(item('i2', 'a'), requests), undefined);
});

test('a result that came back opens with everything that was typed', () => {
  const draftBack = resultDraftOf(request('r1', ['i1']));
  assert.deepEqual([draftBack.inspectionDate, draftBack.inspectorName], ['2026-12-21', 'Asha']);
  assert.deepEqual(draftBack.lines.i1, {
    accepted: '8',
    rejected: '2',
    remarks: 'Two bent',
    punch: [{ punchId: 'p1', description: 'Weld spatter', severity: 'Major', targetDate: '' }],
  });
});

test('a line cancelled on a call with results is listed, and counts in no figure', () => {
  const [record] = buildCallRegister(
    [call('a', { status: 'Completed' })],
    [item('i1', 'a', { status: 'Passed', acceptedQty: 10 }), item('i2', 'a', { status: 'Cancelled', itemDescription: 'Bolts' })],
  );
  assert.deepEqual([record.items.length, record.dropped.length, unitTotalText(record.offered)], [1, 1, '10 MT']);
  const { rows } = callRegisterExport([record], TODAY);
  assert.deepEqual(rows.map((row) => [row.item, row.result]), [['Tower Structure', 'Accepted'], ['Bolts', 'Cancelled']]);
});

test('rejected quantity: taken off by what is offered again, for as long as that stands', () => {
  const rejected = item('i1', 'a', { status: 'Failed', acceptedQty: 0 });
  const again = (overrides) =>
    item('i2', 'b', { offeredQty: 6, rework: { itemId: 'i1', callNumber: 'IC-1', kind: 'Reworked' }, ...overrides });
  const left = (status, overrides = {}) =>
    outstandingRework([call('a', { status: 'Completed' }), call('b', { status })], [rejected, again(overrides)]).get('i1');
  assert.equal(left('Called'), 4);
  assert.equal(left('Draft'), 10);
  assert.equal(left('Cancelled', { status: 'Cancelled' }), 10);
  // An older call stored as cancelled, whose line has its result: that quantity was offered.
  assert.equal(left('Cancelled', { status: 'Passed', acceptedQty: 6 }), 4);

  const [done, second] = buildCallRegister(
    [call('a', { status: 'Completed' }), call('b')],
    [rejected, again({ offeredQty: 10 })],
  );
  const pick = filterCallRegister([done, second], 'rework', NO_DOCUMENT_FILTERS, TODAY);
  assert.equal(pick.length, 0);
  const { rows } = callRegisterExport([second], TODAY);
  assert.equal(rows[0].rework, 'Reworked after IC-1');
});

const ledger = (cleared, items = [], calls = []) =>
  buildInspectionLedger(
    { poId: 'po1', poNumber: 'PO-001', poLineId: 'l1', itemDescription: 'Tower Structure', unit: 'MT', orderedQty: 100, mcApprovedQty: cleared },
    items,
    new Map(calls.map((entry) => [entry.id, entry])),
  );

test('why a line cannot be offered', () => {
  assert.equal(callLineAvailability(ledger(40)).state, 'ready');
  assert.equal(callLineAvailability(ledger(0)).label, 'Not cleared yet');
  assert.match(callLineAvailability(ledger(10, [item('i1', 'a')], [call('a')])).reason, /10 MT is on calls still awaiting a result/);
  assert.match(
    callLineAvailability(ledger(10, [item('i1', 'a', { status: 'Passed', acceptedQty: 10 })], [call('a', { status: 'Completed' })])).reason,
    /already passed inspection/,
  );
});

test('an offered quantity is checked against what is cleared', () => {
  assert.equal(checkCallLineQty('41', ledger(40)), 'Only 40 MT is left to offer on this line.');
  assert.equal(checkCallLineQty('40', ledger(40)), undefined);
  assert.match(checkCallLineQty('1', ledger(0)), /No manufacturing clearance/);
  const key = inspectionPoLineKey('po1', 'l1');
  const problems = checkCallForm({
    vendorId: '',
    callDate: '2026-13-01',
    lines: [{ key, qty: '' }],
    ledgers: new Map([[key, ledger(40)]]),
  });
  assert.deepEqual(problems.map((problem) => problem.field), ['vendor', 'date', `qty-${key}`]);
});

test('a call that was saved before the connection dropped is found again', () => {
  const wanted = {
    userId: 'u1',
    vendorId: 'v1',
    callDate: '2026-12-20',
    lines: [{ poId: 'po1', poLineId: 'l1', offeredQty: 10 }],
  };
  const after = { calls: [call('old'), call('new')], items: [item('i1', 'old'), item('i2', 'new')] };
  assert.equal(findCreatedCall(new Set(['old']), after, wanted).id, 'new');
  assert.equal(findCreatedCall(new Set(['old', 'new']), after, wanted), null);
  assert.equal(findCreatedCall(new Set(['old']), after, { ...wanted, userId: 'u2' }), null);
  assert.equal(
    findCreatedCall(new Set(['old']), after, { ...wanted, lines: [{ poId: 'po1', poLineId: 'l1', offeredQty: 9 }] }),
    null,
  );
});

test('typing one of accepted and rejected fills in the other', () => {
  assert.deepEqual(withAccepted(line(), 10, '8'), line({ accepted: '8', rejected: '2' }));
  assert.deepEqual(withRejected(line(), 10, '2.5'), line({ accepted: '7.5', rejected: '2.5' }));
  assert.deepEqual(withAccepted(line(), 10, ''), line());
  assert.deepEqual(withAccepted(line(), 10, '12'), line({ accepted: '12', rejected: '0' }));
  assert.equal(withAccepted(line(), 0.3, '0.1').rejected, '0.2');
});

test('the balance against what was offered, as it is typed', () => {
  const offered = { id: 'i1', offeredQty: 10, unit: 'MT' };
  assert.deepEqual(resultBalance(line(), offered), { state: 'open', text: '10 MT still to account for' });
  assert.equal(resultBalance(line({ accepted: '8', rejected: '2' }), offered).text, '8 accepted + 2 rejected = 10 MT offered');
  assert.equal(resultBalance(line({ accepted: '12', rejected: '0' }), offered).text, '2 MT more than the 10 offered');
  assert.equal(resultBalance(line({ accepted: '8' }), offered).state, 'short');
});

test('a result: a blank line is left for later, a started one must be complete', () => {
  const items = [item('i1', 'a'), item('i2', 'a')];
  const clean = checkResult(draft({ i1: line({ accepted: '10', rejected: '0' }) }), items, TODAY);
  assert.deepEqual([clean.problems, clean.recording, clean.later], [[], ['i1'], ['i2']]);
  assert.deepEqual(fields(checkResult(draft({}), items, TODAY)), ['lines']);
  assert.deepEqual(fields(checkResult(draft({ i1: line({ remarks: 'Rust' }) }), items, TODAY)), ['accepted-i1']);
});

test('a result: rejection needs a reason, and nothing passes more than was offered', () => {
  const items = [item('i1', 'a')];
  const check = (value) => checkResult(draft({ i1: line(value) }), items, TODAY);
  assert.deepEqual(fields(check({ accepted: '8', rejected: '2' })), ['reason-i1']);
  assert.match(check({ accepted: '8', rejected: '2' }).problems[0].message, /Say why 2 MT is rejected/);
  assert.deepEqual(fields(check({ accepted: '8', rejected: '2', remarks: 'Undersize' })), []);
  assert.deepEqual(fields(check({ accepted: '12', rejected: '0' })), ['accepted-i1']);
  assert.deepEqual(fields(check({ accepted: '-1', rejected: '' })), ['accepted-i1']);
  assert.deepEqual(fields(check({ accepted: '8', rejected: '1', remarks: 'x' })), ['rejected-i1']);
});

test('a result: the date is real and not in the future', () => {
  const items = [item('i1', 'a')];
  const lines = { i1: line({ accepted: '10', rejected: '0' }) };
  assert.deepEqual(fields(checkResult(draft(lines, { inspectionDate: '' }), items, TODAY)), ['date']);
  assert.match(checkResult(draft(lines, { inspectionDate: '2026-12-24' }), items, TODAY).problems[0].message, /future/);
});

test('punch items need words, and something accepted to hold', () => {
  const items = [item('i1', 'a')];
  const typed = (value, entry) =>
    fields(checkResult(draft({ i1: line({ ...value, punch: [{ punchId: 'p1', description: '', severity: 'Minor', targetDate: '', ...entry }] }) }), items, TODAY));
  assert.deepEqual(typed({ accepted: '10', rejected: '0' }, {}), ['punch-p1']);
  assert.deepEqual(typed({ accepted: '10', rejected: '0' }, { description: 'Touch up paint', targetDate: '2026-02-31' }), ['target-p1']);
  assert.deepEqual(typed({ accepted: '0', rejected: '10', remarks: 'Cracked' }, { description: 'Crack' }), ['punch-p1']);
  assert.equal(nextPunchId('i1', []), 'punch_i1');
  assert.equal(nextPunchId('i1', [{ punchId: 'punch_i1' }, { punchId: 'punch_i1_2' }]), 'punch_i1_3');
});

test('what is sent holds no undefined, which the database refuses', () => {
  const [result] = resultPayload(
    draft({
      i1: line({
        accepted: '1,000',
        rejected: '0',
        punch: [{ punchId: 'p1', description: ' Paint ', severity: 'Minor', targetDate: '' }],
      }),
    }),
    ['i1'],
  );
  assert.equal(result.acceptedQty, 1000);
  assert.deepEqual(result.punchItems, [{ punchId: 'p1', description: 'Paint', severity: 'Minor', closed: false }]);
});

test('a kept result comes back, and a damaged one is ignored', () => {
  const kept = draft({ i1: line({ accepted: '8', rejected: '2', remarks: 'Bent' }), i2: line() });
  const stored = serialiseResultDraft(kept, 123);
  const read = parseResultDraft(stored, ['i1', 'i2']);
  assert.equal(read.savedAt, 123);
  assert.deepEqual(read.draft.lines, { i1: line({ accepted: '8', rejected: '2', remarks: 'Bent' }) });
  // Somebody else recorded the line meanwhile, so it is no longer asked for.
  assert.equal(parseResultDraft(stored, ['i2']), null);
  assert.equal(parseResultDraft('{"version":1,"draft":', ['i1']), null);
  assert.equal(parseResultDraft('null', ['i1']), null);
  assert.equal(parseResultDraft('{"version":1,"draft":{"lines":{"i1":{"accepted":5,"punch":[null,{"severity":"Odd","punchId":"p"}]}}}}', ['i1']).draft.lines.i1.punch[0].severity, 'Minor');
  assert.equal(isLineStarted(line({ accepted: '  ' })), false);
});

test('files: a call from before files existed has none', () => {
  assert.deepEqual(callFiles(call('a')), []);
  assert.equal(callFiles(call('a', { attachments: [null, { documentId: 'd1' }] })).length, 1);
});

test('Excel: one row per line, and an undecided quantity is blank rather than zero', () => {
  const records = buildCallRegister(
    [call('a'), call('b', { status: 'Completed', inspectionDate: '2026-12-21' })],
    [item('i1', 'a'), item('i2', 'b', { status: 'Passed', acceptedQty: 8, remarks: 'Two bent' })],
  );
  const { columns, rows } = callRegisterExport(records, TODAY);
  assert.deepEqual([rows[0].accepted, rows[0].rejected, rows[0].due], ['', '', 'Overdue by 3 days']);
  assert.deepEqual([rows[1].accepted, rows[1].rejected, rows[1].result], [8, 2, 'Part accepted']);
  const keys = new Set(columns.map((column) => column.key));
  for (const row of rows) for (const key of Object.keys(row)) assert.ok(keys.has(key), key);
});

test('the dashboard: calls, lines and quantities, with units kept apart', () => {
  const calls = [
    call('a', { status: 'Completed', callDate: '2026-11-10', inspectionDate: '2026-12-02' }),
    call('b', { status: 'Partially Inspected', callDate: '2026-12-10', inspectionDate: '2026-12-12' }),
    call('c', { status: 'Called', callDate: TODAY, vendorId: 'v2', vendorName: 'Beta Cables' }),
    call('d', { status: 'Draft', callDate: TODAY }),
    call('e', { status: 'Cancelled', callDate: '2026-12-01', inspectionDate: '2026-12-02' }),
  ];
  const items = [
    item('a1', 'a', { status: 'Passed', offeredQty: 40, acceptedQty: 40 }),
    item('a2', 'a', {
      status: 'Passed with Punch Items',
      offeredQty: 20,
      acceptedQty: 15,
      punchItems: [punch({ targetDate: '2026-12-22' }), punch({ punchId: 'p2', closed: true, targetDate: '2026-12-01' })],
    }),
    item('b1', 'b', { status: 'Failed', offeredQty: 6, acceptedQty: 0, poLineId: 'l2', unit: 'Nos' }),
    item('b2', 'b', { offeredQty: 4, poLineId: 'l2', unit: 'Nos' }),
    item('c1', 'c', { offeredQty: 10 }),
    item('d1', 'd', { offeredQty: 99 }),
    item('e1', 'e', { status: 'Cancelled', offeredQty: 99 }),
  ];
  const byId = new Map(calls.map((entry) => [entry.id, entry]));
  const ledgerOf = (overrides) =>
    buildInspectionLedger(
      {
        poId: 'po1',
        poNumber: 'PO-001',
        poLineId: 'l1',
        itemDescription: 'Tower Structure',
        unit: 'MT',
        orderedQty: 200,
        mcApprovedQty: 100,
        ...overrides,
      },
      items,
      byId,
    );
  const reading = readCallDashboard(
    buildCallRegister(calls, items),
    [
      ledgerOf({}),
      ledgerOf({ poLineId: 'l2', unit: 'Nos', mcApprovedQty: 10 }),
      ledgerOf({ poLineId: 'l3', unit: 'Km', mcApprovedQty: 0 }),
    ],
    TODAY,
  );
  assert.equal(reading.counts.all, 5);
  assert.equal(reading.counts.overdue, 1);
  assert.equal(reading.vendors, 2);
  assert.equal(reading.partlyInspected, 1);
  assert.equal(reading.dueToday, 1);
  assert.equal(reading.openPunchItems, 1);
  assert.equal(reading.latePunchItems, 1);
  assert.equal(reading.heldLines, 1);
  assert.deepEqual(reading.lines, { inspected: 3, accepted: 1, partly: 1, rejected: 1 });
  assert.deepEqual(reading.units, [
    { unit: 'MT', lines: 1, total: 100, done: 55, waiting: 10, left: 35, rejected: 5 },
    { unit: 'Nos', lines: 1, total: 10, done: 0, waiting: 4, left: 6, rejected: 6 },
  ]);
  assert.deepEqual(reading.thisMonth, {
    raised: 2,
    offered: [
      { unit: 'Nos', qty: 10 },
      { unit: 'MT', qty: 10 },
    ],
    inspected: 2,
    accepted: [
      { unit: 'MT', qty: 55 },
      { unit: 'Nos', qty: 0 },
    ],
  });
  assert.deepEqual(
    reading.months.slice(-2).map(({ key, count, value }) => ({ key, count, value })),
    [
      { key: '2026-11', count: 1, value: 0 },
      { key: '2026-12', count: 2, value: 3 },
    ],
  );
});
