// Manufacturing Clearance end to end, through the functions the screens call, on a database in memory.

import assert from 'node:assert/strict';
import test, { beforeEach } from 'node:test';
import { Timestamp, failReads, list, loseAnswer, meanwhile, mendReads, read, reset, setNow } from './helpers/browser-firestore.mjs';

const service = await import('../src/lib/project-management-mc-service.ts');
const { checkDrawings } = await import('../src/lib/project-management-drawing-records.ts');
const { STANDARD_PM_CHECKS } = await import('../src/lib/project-management-checks.ts');

const P = 'projects/gp';
const raiser = { id: 'u-raiser', name: 'Asha' };
const buyer = { id: 'u-buyer', name: 'Bala' };

/** One order of 100 MT of towers at 500 a tonne and 40 nos of stubs at 20 each. */
const base = () => ({
  [`${P}/purchaseOrders/po1`]: {
    poNumber: 'PO/1',
    status: 'Issued',
    vendorId: 'v1',
    vendorName: 'Apex Steel',
    items: [
      { poLineId: 'a', description: 'Tower Structure', unit: 'MT', qty: 100, rate: 500, amount: 50000, boqItemId: 'b1' },
      { poLineId: 'b', description: 'Stub', unit: 'Nos', qty: 40, rate: 20, amount: 800, boqItemId: 'b2' },
    ],
  },
  [`${P}/boqItems/b1`]: { 'BOQ SL No': '4.1', Description: 'Tower Structure' },
  [`${P}/boqItems/b2`]: { 'BOQ SL No': '4.2', Description: 'Stub' },
});

const LINES = {
  a: { poId: 'po1', poNumber: 'PO/1', poLineId: 'a', boqItemId: 'b1', itemDescription: 'Tower Structure', unit: 'MT' },
  b: { poId: 'po1', poNumber: 'PO/1', poLineId: 'b', boqItemId: 'b2', itemDescription: 'Stub', unit: 'Nos' },
};
const lines = (quantities) =>
  Object.entries(quantities).map(([key, currentMcQty]) => ({ ...LINES[key], currentMcQty }));

const create = async (quantities, { submit = true, mcDate = '2026-12-20', ...rest } = {}) => {
  const { poLines } = await service.loadMcWorkspace('gp');
  return service.createMcDocument({
    globalProjectId: 'gp',
    vendorId: 'v1',
    vendorName: 'Apex Steel',
    mcDate,
    lines: lines(quantities),
    effectiveQtyByLineKey: service.effectiveQtyByLineKey(poLines),
    submit,
    actor: raiser,
    ...rest,
  });
};
const decide = (mcId, decision, remarks) =>
  service.decideMcDocument({ globalProjectId: 'gp', mcId, decision, remarks, actor: buyer });

const header = (mcId) => read(`${P}/mcClearances/${mcId}`);
const itemsOf = (mcId) => list(`${P}/mcClearanceItems`).filter((item) => item.mcId === mcId);
const balance = (key) => {
  const stored = read(`${P}/mcPoLineBalances/po1__${key}`);
  return stored && { approved: stored.approvedQty, held: stored.reservedQty };
};

beforeEach(() => reset(base()));

/* ── Decided on the register ────────────────────────────────────────────────────────────────── */

test('a submitted clearance holds its quantity, and approving it turns the hold into clearance', async () => {
  const { mcId } = await create({ a: 60, b: 10 });
  assert.deepEqual(balance('a'), { approved: 0, held: 60 });
  await decide(mcId, 'Approved');
  assert.deepEqual([balance('a'), balance('b')], [{ approved: 60, held: 0 }, { approved: 10, held: 0 }]);
  assert.equal(header(mcId).status, 'Approved');
  assert.deepEqual(itemsOf(mcId).map((item) => item.status), ['Approved', 'Approved']);
  assert.equal(read(`${P}/manufacturingClearances/b1`).status, 'Cleared');
  await assert.rejects(decide(mcId, 'Rejected'), /already approved/);
});

test('rejecting or withdrawing gives the quantity back', async () => {
  const first = await create({ a: 60 });
  await assert.rejects(create({ a: 50 }), /Maximum clearance quantity available: 40/);
  await decide(first.mcId, 'Rejected', 'Wrong grade');
  assert.deepEqual(balance('a'), { approved: 0, held: 0 });
  assert.equal(header(first.mcId).decisionRemarks, 'Wrong grade');
  assert.equal(read(`${P}/manufacturingClearances/b1`), undefined);
  const second = await create({ a: 100 });
  await decide(second.mcId, 'Cancelled');
  assert.deepEqual(balance('a'), { approved: 0, held: 0 });
  assert.deepEqual(itemsOf(second.mcId).map((item) => item.status), ['Cancelled']);
});

test('cancelling the rest of a partly approved clearance keeps what was cleared', async () => {
  const { mcId } = await create({ a: 60, b: 10 });
  // Line a was approved on its own, by an earlier version of the screens.
  const kept = snapshot();
  const first = itemsOf(mcId).find((item) => item.poLineId === 'a');
  kept[`${P}/mcClearanceItems/${first.id}`].status = 'Approved';
  kept[`${P}/mcClearances/${mcId}`].status = 'Partially Approved';
  Object.assign(kept[`${P}/mcPoLineBalances/po1__a`], { approvedQty: 60, reservedQty: 0 });
  reset(kept);

  await decide(mcId, 'Cancelled', 'Order cut');
  assert.equal(header(mcId).status, 'Approved');
  assert.deepEqual(itemsOf(mcId).map((item) => [item.poLineId, item.status]).sort(), [['a', 'Approved'], ['b', 'Cancelled']]);
  assert.deepEqual([balance('a'), balance('b')], [{ approved: 60, held: 0 }, { approved: 0, held: 0 }]);
  const { ledgers } = await service.loadMcWorkspace('gp');
  assert.deepEqual([ledgers.get('po1::a').approvedQty, ledgers.get('po1::b').availableQty], [60, 40]);
  // What the ledger works out is what the balances hold, so a rebuild changes nothing.
  await service.rebuildMcPoLineBalances('gp');
  assert.deepEqual([balance('a'), balance('b')], [{ approved: 60, held: 0 }, { approved: 0, held: 0 }]);
});

test('a clearance an earlier version stored as cancelled is read as approved, and not rewritten', async () => {
  const { mcId } = await create({ a: 60, b: 10 });
  const kept = snapshot();
  for (const item of itemsOf(mcId)) kept[`${P}/mcClearanceItems/${item.id}`].status = item.poLineId === 'a' ? 'Approved' : 'Cancelled';
  kept[`${P}/mcClearances/${mcId}`].status = 'Cancelled';
  reset(kept);
  const workspace = await service.loadMcWorkspace('gp');
  assert.equal(workspace.headers[0].status, 'Approved');
  assert.equal(workspace.ledgers.get('po1::a').approvedQty, 60);
  assert.equal(header(mcId).status, 'Cancelled');
});

test('a line whose balance document is gone still takes the decision, and gets its balance back', async () => {
  const earlier = await create({ a: 30 });
  await decide(earlier.mcId, 'Approved');
  const { mcId } = await create({ a: 25, b: 5 });
  const gone = Object.fromEntries(
    ['mcClearances', 'mcClearanceItems', 'manufacturingClearances'].flatMap((name) =>
      list(`${P}/${name}`).map(({ id, ...data }) => [`${P}/${name}/${id}`, data]),
    ),
  );
  reset({ ...base(), ...gone, [`${P}/mcPoLineBalances/po1__b`]: { poId: 'po1', poLineId: 'b', approvedQty: 0, reservedQty: 5 } });
  assert.equal(balance('a'), undefined);

  await decide(mcId, 'Approved');
  assert.deepEqual(itemsOf(mcId).map((item) => item.status), ['Approved', 'Approved']);
  assert.deepEqual(balance('a'), { approved: 55, held: 0 });
  assert.deepEqual(balance('b'), { approved: 5, held: 0 });
  const { ledgers } = await service.loadMcWorkspace('gp');
  assert.equal(ledgers.get('po1::a').approvedQty, 55);
  assert.equal(ledgers.get('po1::a').availableQty, 45);
});

test('an item is cleared on the day of the decision here, not on the day in London', async () => {
  const { mcId } = await create({ a: 60 });
  // Two in the morning in India is still the evening before in UTC.
  reset(snapshot(), '2026-12-23T02:00:00');
  await decide(mcId, 'Approved');
  assert.equal(read(`${P}/manufacturingClearances/b1`).clearedDate, '2026-12-23');
});

test('a rebuild weeks later keeps the day of the decision', async () => {
  const { mcId } = await create({ a: 60 });
  await decide(mcId, 'Approved');
  const kept = snapshot();
  delete kept[`${P}/manufacturingClearances/b1`];
  kept[`${P}/mcClearances/${mcId}`].decidedAt = Timestamp.fromDate(new Date('2026-12-21T09:00:00'));
  reset(kept, '2027-01-30T09:00:00');
  assert.equal(await service.syncMcGateRecords('gp'), 1);
  assert.equal(read(`${P}/manufacturingClearances/b1`).clearedDate, '2026-12-21');
  // Run again, there is nothing left to bring up to date.
  assert.equal(await service.syncMcGateRecords('gp'), 0);
});

/* ── Drawings, before a clearance is submitted or approved ──────────────────────────────────── */

const drawingLines = [
  { key: 'a', boqItemId: 'b1', itemDescription: 'Tower Structure' },
  { key: 'b', boqItemId: 'b2', itemDescription: 'Stub' },
];
const drawingsAt = (level, lines = drawingLines) =>
  checkDrawings({
    globalProjectId: 'gp',
    lines,
    loadLevels: async () => ({ ...STANDARD_PM_CHECKS, drawingBeforeClearance: level }),
  });
/** Item b1 is on the Master Drawing List with a drawing in progress; b2 is not on it. */
const withDrawings = () =>
  reset({
    ...base(),
    [`${P}/boqItems/b1`]: { 'BOQ SL No': '4.1', MDL: 'Yes' },
    [`${P}/boqItems/b2`]: { 'BOQ SL No': '4.2', MDL: 'No' },
    [`${P}/mdlDrawings/b1`]: { drawingNo: 'D-101', status: 'In Progress', revisions: [] },
    [`${P}/mdlDrawings/b2`]: { drawingNo: 'D-900', status: 'Rejected', revisions: [] },
  });

test('the drawings are read fresh, only for items on the Master Drawing List', async () => {
  withDrawings();
  const found = await drawingsAt('stop');
  assert.deepEqual(found.concerns, [
    { key: 'a', item: 'Tower Structure', text: 'Drawing D-101 is not approved yet (In Progress).' },
  ]);
  assert.equal(found.isUnread, false);
  assert.deepEqual([...(await service.loadMcWorkspace('gp')).drawingItemIds], ['b1']);
  // Off: nothing is read, so an unreadable list is no trouble either.
  failReads(`${P}/mdlDrawings`);
  assert.deepEqual(await drawingsAt('off'), { level: 'off', concerns: [], isUnread: false });
  mendReads();
});

test('a list that cannot be read is said to be unread, not empty', async () => {
  withDrawings();
  failReads(`${P}/mdlDrawings`);
  assert.deepEqual(await drawingsAt('warn'), { level: 'warn', concerns: [], isUnread: true });
  // Lines without a BOQ item have no drawing to read.
  assert.equal((await drawingsAt('stop', [{ key: 'c', itemDescription: 'Paint' }])).isUnread, false);
  mendReads();
});

test('the level itself: refused when it cannot be read, standard when it may not be read', async () => {
  withDrawings();
  const failing = (code) => () => Promise.reject(Object.assign(new Error('x'), { code }));
  await assert.rejects(
    checkDrawings({ globalProjectId: 'gp', lines: drawingLines, loadLevels: failing('unavailable') }),
    /Checks could not be read, so nothing was saved/,
  );
  const found = await checkDrawings({ globalProjectId: 'gp', lines: drawingLines, loadLevels: failing('permission-denied') });
  assert.equal(found.level, STANDARD_PM_CHECKS.drawingBeforeClearance);
  assert.equal(found.concerns.length, 1);
});

/* ── Decided through the approval stages ────────────────────────────────────────────────────── */

const approval = await import('../src/lib/project-management-mc-approval.ts');
const reviewer = { id: 'u-tech', name: 'Chitra' };
const approver = { id: 'u-head', name: 'Dev' };
const STAGES = [
  { id: '1', name: 'Technical Review', tat: 24, assignmentType: 'User-based', assignedTo: ['u-tech'], actions: ['Approve', 'Reject', 'Needs Correction'], upload: 'Optional' },
  { id: '2', name: 'Clearance Approval', tat: 24, assignmentType: 'User-based', assignedTo: ['u-head'], actions: ['Approve', 'Reject'], upload: 'Optional' },
];
const WORKFLOW = 'workflows/mc-clearance-workflow';
const workflow = (steps = STAGES, decidedThrough = 'stages') => ({ [WORKFLOW]: { steps, decidedThrough } });
const deadline = new Date('2026-12-26T18:00:00');
const resolvers = (people = (step) => step.assignedTo) => ({
  resolveAssignees: async (step) => people(step),
  resolveDeadline: async () => deadline,
});
const request = (mcId) => ({ ...read(`${P}/mcClearanceApprovals/${mcId}`), id: mcId });

const submit = async (quantities, { wasSentBack = false, totalAmount = 30000, ...rest } = {}) =>
  create(quantities, {
    approval: await approval.openMcApproval({ wasSentBack, mappingId: 'map', totalAmount, resolvers: resolvers() }),
    ...rest,
  });
const act = (mcId, action, actor, { comment = '', steps = STAGES, seen = request(mcId), people } = {}) =>
  approval.actOnMcApproval({
    globalProjectId: 'gp',
    request: seen,
    action,
    comment,
    steps,
    actor,
    resolvers: resolvers(people),
  });
const draftOf = (mcId) => ({ mcId, updatedAt: header(mcId).updatedAt });

test('the choice is stored beside the stages, and saving either keeps the other', async () => {
  const requests = await import('../src/lib/project-management-decision-requests.ts');
  const defaults = [{ ...STAGES[0], assignedTo: [] }];
  const choice = () => requests.readDecisionChoice('mc-clearance-workflow', defaults);
  const names = async () => (await choice()).steps.map((step) => step.name);
  // Never saved: the standard stages stand ready, and the register decides.
  assert.equal((await choice()).route, 'register');
  await requests.saveDecisionRoute('mc-clearance-workflow', defaults, 'stages', buyer);
  assert.equal((await choice()).route, 'stages');
  assert.deepEqual(await names(), ['Technical Review']);
  assert.deepEqual([read(WORKFLOW).decidedThroughBy, read(WORKFLOW).decidedThroughByName], ['u-buyer', 'Bala']);
  // As the shared editor saves its stages.
  const { doc, setDoc } = await import('firebase/firestore');
  await setDoc(doc({}, WORKFLOW), { steps: STAGES, updatedBy: 'u-x' }, { merge: true });
  assert.equal((await choice()).route, 'stages');
  await requests.saveDecisionRoute('mc-clearance-workflow', defaults, 'register', buyer);
  assert.deepEqual(await names(), ['Technical Review', 'Clearance Approval']);
  assert.equal((await choice()).route, 'register');
  // Chosen, but with no stage left the register decides all the same.
  reset({ ...base(), ...workflow([]) });
  assert.equal((await choice()).route, 'stages');
  assert.equal((await requests.readDecisionWorkflow('mc-clearance-workflow', defaults)).route, 'register');
  const { mcId } = await submit({ a: 60 });
  assert.equal(header(mcId).decidedThrough, undefined);
});

test('while the register decides, no request is opened and nothing else is stored', async () => {
  reset({ ...base(), ...workflow(STAGES, 'register') });
  const { mcId } = await submit({ a: 60 });
  assert.equal(header(mcId).decidedThrough, undefined);
  assert.deepEqual(list(`${P}/mcClearanceApprovals`), []);
  await decide(mcId, 'Approved');
  assert.deepEqual(balance('a'), { approved: 60, held: 0 });
});

test('submitting opens a request at the first stage, with the quantity held in the same step', async () => {
  reset({ ...base(), ...workflow() });
  const { mcId, mcNumber } = await submit({ a: 60, b: 10 }, { remarks: 'First lot', totalAmount: 30200 });
  const asked = request(mcId);
  assert.deepEqual(balance('a'), { approved: 0, held: 60 });
  assert.equal(header(mcId).decidedThrough, 'stages');
  assert.deepEqual(
    [asked.mcNumber, asked.status, asked.currentStepIndex, asked.currentStepId, asked.currentStepName, asked.assignees],
    [mcNumber, 'Pending', 0, '1', 'Technical Review', ['u-tech']],
  );
  assert.deepEqual(
    [asked.lineCount, asked.totalAmount, asked.description, asked.poNumber, asked.poId, asked.requestedBy, asked.mappingId, asked.projectId],
    [2, 30200, 'Tower Structure and 1 more', 'PO/1', 'po1', 'u-raiser', 'map', 'gp'],
  );
  assert.equal(asked.deadline.toDate().getTime(), deadline.getTime());
  assert.deepEqual(asked.actionLogs.map((log) => [log.action, log.userId, log.stepName, log.comment]), [
    ['Submitted', 'u-raiser', 'Draft', 'First lot'],
  ]);
});

test('with nobody at the first stage nothing is submitted, and the message names the stage', async () => {
  reset({ ...base(), ...workflow([{ ...STAGES[0], assignedTo: [] }, STAGES[1]]) });
  await assert.rejects(submit({ a: 60 }), /Nobody is set to act on it at “Technical Review”, so nothing was submitted/);
  assert.deepEqual(list(`${P}/mcClearances`), []);
  assert.equal(balance('a'), undefined);
});

test('the stages pass it on and the last approval does what the register does', async () => {
  reset({ ...base(), ...workflow() });
  const { mcId } = await submit({ a: 60 });
  await assert.rejects(decide(mcId, 'Approved'), /in approval, at Technical Review/);
  await assert.rejects(decide(mcId, 'Rejected'), /decided there, not on the register/);
  await assert.rejects(act(mcId, 'Approve', approver), /no longer waiting for you/);

  assert.deepEqual((await act(mcId, 'Approve', reviewer)).outcome, { kind: 'next', index: 1 });
  assert.deepEqual([request(mcId).status, request(mcId).currentStepName, request(mcId).assignees], ['In Progress', 'Clearance Approval', ['u-head']]);
  assert.deepEqual(balance('a'), { approved: 0, held: 60 });
  assert.equal(header(mcId).status, 'Submitted');

  const last = await act(mcId, 'Approve', approver, { comment: 'Go ahead' });
  assert.deepEqual(last, { outcome: { kind: 'approved' }, itemsPending: false });
  assert.deepEqual(balance('a'), { approved: 60, held: 0 });
  assert.deepEqual([header(mcId).status, header(mcId).decidedBy, header(mcId).decisionRemarks], ['Approved', 'u-head', 'Go ahead']);
  assert.deepEqual(itemsOf(mcId).map((item) => item.status), ['Approved']);
  assert.equal(read(`${P}/manufacturingClearances/b1`).status, 'Cleared');
  assert.deepEqual([request(mcId).status, request(mcId).assignees, request(mcId).currentStepIndex], ['Approved', [], -1]);
  assert.deepEqual(request(mcId).actionLogs.map((log) => [log.action, log.stepName]), [
    ['Submitted', 'Draft'],
    ['Approve', 'Technical Review'],
    ['Approve', 'Clearance Approval'],
  ]);
});

test('with nobody at the next stage it stays where it is', async () => {
  reset({ ...base(), ...workflow() });
  const { mcId } = await submit({ a: 60 });
  await assert.rejects(act(mcId, 'Approve', reviewer, { people: () => [] }), /“Clearance Approval”, so it stays at this stage/);
  assert.deepEqual([request(mcId).currentStepIndex, request(mcId).assignees, request(mcId).actionLogs.length], [0, ['u-tech'], 1]);
});

test('a refusal at a stage gives the quantity back, and needs its reason', async () => {
  reset({ ...base(), ...workflow() });
  const { mcId } = await submit({ a: 60 });
  await assert.rejects(act(mcId, 'Reject', reviewer, { comment: '  ' }), /Give the reason/);
  await act(mcId, 'Reject', reviewer, { comment: 'Old drawing' });
  assert.deepEqual(balance('a'), { approved: 0, held: 0 });
  assert.deepEqual([header(mcId).status, header(mcId).decisionRemarks, request(mcId).status], ['Rejected', 'Old drawing', 'Rejected']);
});

test('one sent back frees its quantity, is corrected in place and goes through the stages again', async () => {
  reset({ ...base(), ...workflow() });
  const { mcId, mcNumber } = await submit({ a: 60, b: 10 });
  await act(mcId, 'Approve', reviewer);
  await act(mcId, 'Needs Correction', approver, { comment: 'Only 40 tonnes' });
  assert.deepEqual([balance('a'), balance('b')], [{ approved: 0, held: 0 }, { approved: 0, held: 0 }]);
  assert.equal(header(mcId).status, 'Draft');
  assert.equal(header(mcId).decidedBy, undefined);
  assert.deepEqual(itemsOf(mcId).map((item) => item.status), ['Pending', 'Pending']);
  assert.deepEqual(
    [request(mcId).status, request(mcId).currentStepIndex, request(mcId).currentStepName, request(mcId).assignees],
    ['Needs Correction', -1, 'Correction', ['u-raiser']],
  );
  // It was asked for, so it stays on record: withdrawn, not deleted.
  await assert.rejects(service.deleteMcDraft('gp', mcId), /Withdraw it instead/);

  // The choice has been changed back meanwhile. This one goes through its stages all the same.
  reset({ ...snapshot(), ...workflow(STAGES, 'register') }, '2026-12-25T10:00:00+05:30');
  const again = await submit({ a: 40 }, { wasSentBack: true, totalAmount: 20000, draft: draftOf(mcId), mcDate: '2026-12-22' });
  assert.deepEqual(again, { mcId, mcNumber });
  assert.deepEqual(itemsOf(mcId).map((item) => [item.poLineId, item.currentMcQty]), [['a', 40]]);
  assert.deepEqual([balance('a'), balance('b')], [{ approved: 0, held: 40 }, { approved: 0, held: 0 }]);
  assert.deepEqual(
    [request(mcId).status, request(mcId).currentStepName, request(mcId).totalAmount, request(mcId).lineCount],
    ['Pending', 'Technical Review', 20000, 1],
  );
  assert.equal(request(mcId).actionLogs.length, 4);
  assert.equal(list(`${P}/mcClearances`).length, 1);

  await act(mcId, 'Approve', reviewer);
  await act(mcId, 'Approve', approver);
  assert.deepEqual(balance('a'), { approved: 40, held: 0 });
});

test('withdrawing closes the request, at a stage or after a return', async () => {
  reset({ ...base(), ...workflow() });
  const first = await submit({ a: 60 });
  const seen = request(first.mcId);
  await decide(first.mcId, 'Cancelled');
  assert.deepEqual([header(first.mcId).status, request(first.mcId).status, request(first.mcId).assignees], ['Cancelled', 'Withdrawn', []]);
  assert.deepEqual(balance('a'), { approved: 0, held: 0 });
  await assert.rejects(act(first.mcId, 'Approve', reviewer), /not waiting at a stage/);
  await assert.rejects(act(first.mcId, 'Approve', reviewer, { seen }), /taken back by the person who sent it/);

  const second = await submit({ a: 30 });
  await act(second.mcId, 'Needs Correction', reviewer, { comment: 'Wrong vendor' });
  await decide(second.mcId, 'Cancelled');
  assert.deepEqual([header(second.mcId).status, request(second.mcId).status], ['Cancelled', 'Withdrawn']);
  assert.deepEqual(balance('a'), { approved: 0, held: 0 });
  assert.deepEqual(itemsOf(second.mcId).map((item) => item.status), ['Cancelled']);
});

test('changing the choice strands nothing', async () => {
  // Raised while the register decided, and still decided there after the stages are switched on.
  reset({ ...base(), ...workflow(STAGES, 'register') });
  const plain = await submit({ a: 10 });
  reset({ ...snapshot(), ...workflow(STAGES, 'stages') });
  await decide(plain.mcId, 'Approved');
  assert.deepEqual(balance('a'), { approved: 10, held: 0 });

  // In approval, and still decided there after they are switched off.
  const staged = await submit({ a: 20 });
  reset({ ...snapshot(), ...workflow(STAGES, 'register') });
  await assert.rejects(decide(staged.mcId, 'Approved'), /in approval/);
  await act(staged.mcId, 'Approve', reviewer);
  await act(staged.mcId, 'Approve', approver);
  assert.deepEqual(balance('a'), { approved: 30, held: 0 });
});

test('with every stage taken away the register decides, and closes the request', async () => {
  reset({ ...base(), ...workflow() });
  const { mcId } = await submit({ a: 60 });
  const back = await submit({ b: 5 });
  await act(back.mcId, 'Needs Correction', reviewer, { comment: 'Check' });
  reset({ ...snapshot(), ...workflow([]) });
  await assert.rejects(act(mcId, 'Approve', reviewer), /stages were changed/);
  await decide(mcId, 'Approved');
  assert.deepEqual([balance('a'), request(mcId).status, request(mcId).assignees], [{ approved: 60, held: 0 }, 'Approved', []]);

  await submit({ b: 6 }, { wasSentBack: true, draft: draftOf(back.mcId) });
  assert.equal(request(back.mcId).status, 'Withdrawn');
  await decide(back.mcId, 'Approved');
  assert.deepEqual(balance('b'), { approved: 6, held: 0 });
});

test('a stage taken off while something waits there does not hand its people the next stage', async () => {
  reset({ ...base(), ...workflow() });
  const { mcId } = await submit({ a: 60 });
  const left = [STAGES[1]];
  reset({ ...snapshot(), ...workflow(left) });
  const passed = await act(mcId, 'Approve', reviewer, { steps: left });
  assert.deepEqual(passed.outcome, { kind: 'next', index: 0 });
  assert.deepEqual([request(mcId).currentStepId, request(mcId).assignees], ['2', ['u-head']]);
  assert.deepEqual(balance('a'), { approved: 0, held: 60 });
  await act(mcId, 'Approve', approver, { steps: left });
  assert.deepEqual(balance('a'), { approved: 60, held: 0 });
});

test('two people at once: the second is told, and the quantity moves once', async () => {
  reset({ ...base(), ...workflow([{ ...STAGES[1], assignedTo: ['u-head', 'u-tech'] }]) });
  const only = [{ ...STAGES[1], assignedTo: ['u-head', 'u-tech'] }];
  const { mcId } = await submit({ a: 60 });
  const seen = request(mcId);
  meanwhile(() => act(mcId, 'Approve', approver, { steps: only, seen }));
  await assert.rejects(act(mcId, 'Reject', reviewer, { steps: only, seen, comment: 'No' }), /already been approved/);
  assert.deepEqual(balance('a'), { approved: 60, held: 0 });
  assert.equal(request(mcId).actionLogs.length, 2);

  // Withdrawn while an approver has it open.
  const next = await submit({ a: 10 });
  const open = request(next.mcId);
  meanwhile(() => decide(next.mcId, 'Cancelled'));
  await assert.rejects(act(next.mcId, 'Approve', approver, { steps: only, seen: open }), /taken back/);
  assert.deepEqual(balance('a'), { approved: 60, held: 0 });
});

test('an answer lost on the way neither holds nor clears a quantity twice', async () => {
  reset({ ...base(), ...workflow() });
  loseAnswer();
  const { mcId } = await submit({ a: 60 });
  assert.equal(list(`${P}/mcClearances`).length, 1);
  assert.deepEqual(balance('a'), { approved: 0, held: 60 });
  assert.equal(request(mcId).actionLogs.length, 1);
  loseAnswer();
  await act(mcId, 'Approve', reviewer);
  assert.deepEqual([request(mcId).currentStepIndex, request(mcId).actionLogs.length], [1, 2]);
  loseAnswer();
  assert.equal((await act(mcId, 'Approve', approver)).itemsPending, false);
  assert.deepEqual(balance('a'), { approved: 60, held: 0 });
  assert.equal(request(mcId).actionLogs.length, 3);
});

/* ── Finishing a draft ──────────────────────────────────────────────────────────────────────── */

test('a draft is finished in the same document, with its new lines and number', async () => {
  const { mcId, mcNumber } = await create({ a: 60, b: 10 }, { submit: false, remarks: 'Check rate' });
  assert.equal(balance('a'), undefined);
  const saved = await create({ a: 50 }, { submit: false, draft: draftOf(mcId), mcDate: '2026-12-21' });
  assert.equal(saved.mcId, mcId);
  assert.notEqual(saved.mcNumber, mcNumber);
  assert.deepEqual([header(mcId).status, header(mcId).remarks, header(mcId).mcDate], ['Draft', '', '2026-12-21']);
  assert.deepEqual(itemsOf(mcId).map((item) => item.currentMcQty), [50]);
  await create({ a: 45 }, { draft: draftOf(mcId) });
  assert.equal(header(mcId).status, 'Submitted');
  assert.equal(header(mcId).createdBy, 'u-raiser');
  assert.deepEqual(balance('a'), { approved: 0, held: 45 });
  assert.equal(list(`${P}/mcClearanceItems`).length, 1);
});

test('a draft somebody else changed, submitted or deleted meanwhile is left alone', async () => {
  const { mcId } = await create({ a: 60 }, { submit: false });
  const opened = draftOf(mcId);
  setNow('2026-12-24T10:05:00+05:30');
  await create({ a: 55 }, { submit: false, draft: opened, actor: buyer });
  await assert.rejects(create({ a: 10 }, { draft: opened }), /Bala has changed this draft/);
  assert.deepEqual(itemsOf(mcId).map((item) => item.currentMcQty), [55]);
  const now = draftOf(mcId);
  await create({ a: 55 }, { draft: now });
  await assert.rejects(create({ a: 10 }, { draft: now }), /already been submitted/);
  await assert.rejects(service.deleteMcDraft('gp', mcId), /Only a draft/);
  const other = await create({ b: 5 }, { submit: false });
  const gone = draftOf(other.mcId);
  await service.deleteMcDraft('gp', other.mcId);
  assert.deepEqual(itemsOf(other.mcId), []);
  await assert.rejects(create({ b: 5 }, { draft: gone }), /has been deleted/);
});

/** Everything in the project now, to start again from. */
function snapshot() {
  const names = ['purchaseOrders', 'boqItems', 'mcClearances', 'mcClearanceItems', 'mcPoLineBalances', 'manufacturingClearances', 'mcClearanceApprovals'];
  return Object.fromEntries(
    names.flatMap((name) => list(`${P}/${name}`).map(({ id, ...data }) => [`${P}/${name}/${id}`, data])),
  );
}
