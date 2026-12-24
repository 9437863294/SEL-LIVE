// Inspection calls end to end, through the functions the screens call, on a database in memory.

import assert from 'node:assert/strict';
import test, { beforeEach } from 'node:test';
import { list, loseAnswer, read, reset, place } from './helpers/browser-firestore.mjs';

const service = await import('../src/lib/project-management-inspection-service.ts');
const records = await import('../src/lib/project-management-inspection-records.ts');

const P = 'projects/gp';
const inspector = { id: 'u-inspector', name: 'Asha' };

/** An order of 100 MT of towers, 80 of them cleared for manufacture, and 40 stubs, all cleared. */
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
  [`${P}/mcClearances/mc1`]: { mcNumber: 'MC-1', status: 'Approved', vendorId: 'v1', mcDate: '2026-11-01' },
  [`${P}/mcClearanceItems/mi1`]: { mcId: 'mc1', poId: 'po1', poLineId: 'a', currentMcQty: 80, status: 'Approved' },
  [`${P}/mcClearanceItems/mi2`]: { mcId: 'mc1', poId: 'po1', poLineId: 'b', currentMcQty: 40, status: 'Approved' },
});

const LINES = {
  a: { poId: 'po1', poNumber: 'PO/1', poLineId: 'a', boqItemId: 'b1', itemDescription: 'Tower Structure', unit: 'MT' },
  b: { poId: 'po1', poNumber: 'PO/1', poLineId: 'b', boqItemId: 'b2', itemDescription: 'Stub', unit: 'Nos' },
};

const raise = async (quantities, { submit = true, callDate = '2026-12-10', ...rest } = {}) => {
  const { poLines } = await service.loadInspectionWorkspace('gp');
  return service.createInspectionCall({
    globalProjectId: 'gp',
    vendorId: 'v1',
    vendorName: 'Apex Steel',
    callDate,
    lines: Object.entries(quantities).map(([key, offeredQty]) => ({ ...LINES[key], offeredQty })),
    clearedQtyByLineKey: service.clearedQtyByLineKey(poLines),
    submit,
    actor: inspector,
    ...rest,
  });
};
const itemsOf = (callId) => list(`${P}/inspectionCallItems`).filter((item) => item.callId === callId);
const lineOf = (callId, key) => itemsOf(callId).find((item) => item.poLineId === key);
/** `accepted` by line key; `more` holds punch items and remarks by line key. */
const record = (callId, accepted, { on = '2026-12-12', by = 'Asha', more = {} } = {}) =>
  service.recordInspectionResult({
    globalProjectId: 'gp',
    callId,
    inspectionDate: on,
    inspectorName: by,
    results: Object.entries(accepted).map(([key, acceptedQty]) => ({
      itemId: lineOf(callId, key).id,
      acceptedQty,
      ...more[key],
    })),
    actor: inspector,
  });
const cancel = (callId, reason = '') => service.cancelInspectionCall({ globalProjectId: 'gp', callId, reason, actor: inspector });
const callOf = (callId) => read(`${P}/inspectionCalls/${callId}`);
const record1 = () => read(`${P}/inspections/b1`);
const balance = (key) => {
  const stored = read(`${P}/inspectionPoLineBalances/po1__${key}`);
  return stored && { accepted: stored.acceptedQty, waiting: stored.offeredPendingQty };
};
const punch = (punchId, severity = 'Major') => ({ punchId, description: 'Weld spatter', severity, closed: false });

beforeEach(() => reset(base()));

/* ── What the item's own record says ────────────────────────────────────────────────────────── */

test('an item whose only call was cancelled is not requested any more', async () => {
  const { callId } = await raise({ a: 30 });
  assert.equal(record1().status, 'Requested');
  await cancel(callId);
  assert.deepEqual(
    [record1().status, record1().qtyOffered, record1().qtyAccepted, record1().inspectionDate],
    ['Not Requested', 0, 0, ''],
  );
  // It can be offered again, whole.
  await raise({ a: 80 });
  assert.equal(record1().status, 'Requested');
});

test('cancelling a call that was partly inspected cancels only the rest of it', async () => {
  const { callId } = await raise({ a: 30, b: 10 });
  await record(callId, { a: 28 }, { more: { a: { punchItems: [punch('p1')] } } });
  assert.equal(record1().status, 'Passed with Punch Items');

  assert.deepEqual(await cancel(callId, ' Vendor not ready '), { status: 'Completed' });
  const call = callOf(callId);
  assert.deepEqual([call.status, call.cancelledByName, call.cancelRemarks], ['Completed', 'Asha', 'Vendor not ready']);
  assert.ok(call.cancelledAt);
  assert.deepEqual([lineOf(callId, 'a').status, lineOf(callId, 'b').status], ['Passed with Punch Items', 'Cancelled']);
  // What was accepted goes on counting, everywhere it is counted.
  assert.deepEqual([balance('a'), balance('b')], [{ accepted: 28, waiting: 0 }, { accepted: 0, waiting: 0 }]);
  assert.deepEqual([record1().status, record1().qtyAccepted], ['Passed with Punch Items', 28]);
  assert.equal(read(`${P}/inspections/b2`).status, 'Not Requested');
  const { ledgers } = await service.loadInspectionWorkspace('gp');
  assert.deepEqual([ledgers.get('po1::a').acceptedQty, ledgers.get('po1::b').availableQty], [28, 40]);
  // The ledger and the balances agree, so a rebuild changes nothing.
  await service.rebuildInspectionPoLineBalances('gp');
  assert.deepEqual([balance('a'), balance('b')], [{ accepted: 28, waiting: 0 }, { accepted: 0, waiting: 0 }]);
  await assert.rejects(cancel(callId), /completed inspection cannot be cancelled/);
});

test('a call an earlier version stored as cancelled, results and all, is read as completed and not rewritten', async () => {
  const { callId } = await raise({ a: 30, b: 10 });
  await record(callId, { a: 30 });
  await cancel(callId);
  const kept = everything();
  kept[`${P}/inspectionCalls/${callId}`].status = 'Cancelled';
  // That version took the accepted quantity off the balance and off the item.
  Object.assign(kept[`${P}/inspectionPoLineBalances/po1__a`], { acceptedQty: 0 });
  Object.assign(kept[`${P}/inspections/b1`], { status: 'Not Requested', qtyAccepted: 0 });
  reset(kept);

  const { calls, ledgers } = await service.loadInspectionWorkspace('gp');
  assert.equal(calls[0].status, 'Completed');
  assert.equal(ledgers.get('po1::a').acceptedQty, 30);
  assert.equal((await records.loadInspectionCall('gp', callId)).call.status, 'Completed');
  assert.equal(callOf(callId).status, 'Cancelled');
  // "Rebuild balances" puts both back.
  await service.rebuildInspectionPoLineBalances('gp');
  await service.syncInspectionGateRecords('gp');
  assert.deepEqual([balance('a').accepted, record1().status, record1().qtyAccepted], [30, 'Passed', 30]);
});

test('a draft cannot be cancelled: it holds nothing to give back', async () => {
  await raise({ a: 30 });
  const draft = await raise({ a: 10 }, { submit: false });
  await assert.rejects(cancel(draft.callId), /Delete it instead/);
  assert.deepEqual(balance('a'), { accepted: 0, waiting: 30 });
});

test('a record typed in on the old register, and one whose order line is gone, are left alone', async () => {
  reset({
    ...base(),
    [`${P}/inspections/b2`]: { status: 'Passed', qtyAccepted: 40 },
    [`${P}/inspections/b9`]: { status: 'Passed', source: 'inspectionCall', qtyAccepted: 5 },
    [`${P}/inspectionCalls/old`]: { status: 'Completed', vendorId: 'v1', callDate: '2026-10-01' },
    [`${P}/inspectionCallItems/oldItem`]: { callId: 'old', poId: 'gone', poLineId: 'x', boqItemId: 'b9', offeredQty: 5, acceptedQty: 5, status: 'Passed' },
  });
  await service.syncInspectionGateRecords('gp');
  assert.equal(read(`${P}/inspections/b2`).status, 'Passed');
  assert.equal(read(`${P}/inspections/b9`).status, 'Passed');
});

test('the latest inspection dates and names the item, in whatever order the calls are stored', async () => {
  const later = await raise({ a: 10 }, { callDate: '2026-12-15' });
  const earlier = await raise({ a: 10 }, { callDate: '2026-12-10' });
  await record(later.callId, { a: 10 }, { on: '2026-12-18', by: 'Bala' });
  assert.ok(earlier.callId > later.callId, 'the earlier inspection is read last');
  await record(earlier.callId, { a: 10 }, { on: '2026-12-12', by: 'Asha' });
  assert.deepEqual([record1().inspectionDate, record1().inspectorName], ['2026-12-18', 'Bala']);
  assert.equal(record1().qtyAccepted, 20);
});

test('a waiting line does not carry the date its call was inspected on for another line', async () => {
  const { callId } = await raise({ a: 10, b: 10 });
  await record(callId, { b: 10 });
  assert.equal(record1().status, 'Requested');
  assert.equal(record1().inspectionDate, undefined);
});

test('a record is written again when only its rejected quantity, date or punch items changed', async () => {
  const { callId } = await raise({ a: 30 });
  await record(callId, { a: 20 });
  const stored = record1();
  assert.equal(stored.qtyRejected, 10);
  assert.equal(await service.syncInspectionGateRecords('gp'), 0);
  reset({ ...everything(), [`${P}/inspections/b1`]: { ...stored, qtyRejected: 0, inspectionDate: '2026-01-01' } });
  assert.equal(await service.syncInspectionGateRecords('gp'), 1);
  assert.deepEqual([record1().qtyRejected, record1().inspectionDate], [10, '2026-12-12']);
});

/* ── Balances ───────────────────────────────────────────────────────────────────────────────── */

test('a result gives the rejected quantity back to offer', async () => {
  const { callId } = await raise({ a: 80 });
  await assert.rejects(raise({ a: 1 }), /Maximum quantity available: 0/);
  await record(callId, { a: 70 });
  assert.deepEqual(balance('a'), { accepted: 70, waiting: 0 });
  await assert.rejects(raise({ a: 11 }), /Maximum quantity available: 10/);
  await raise({ a: 10 });
  assert.deepEqual(balance('a'), { accepted: 70, waiting: 10 });
});

test('a balance document that is gone is made again from the register', async () => {
  const { callId } = await raise({ a: 80 });
  const kept = everything();
  delete kept[`${P}/inspectionPoLineBalances/po1__a`];
  reset(kept);
  await record(callId, { a: 70 });
  assert.deepEqual(balance('a'), { accepted: 70, waiting: 0 });
});

test('a line that got its result meanwhile is not recorded again, and the others are not half saved', async () => {
  const { callId } = await raise({ a: 30, b: 10 });
  await record(callId, { a: 30 });
  await assert.rejects(record(callId, { a: 20, b: 10 }), /One line of this call has got its result/);
  assert.deepEqual([lineOf(callId, 'a').acceptedQty, lineOf(callId, 'b').status], [30, 'Pending']);
  assert.deepEqual([balance('a'), balance('b')], [{ accepted: 30, waiting: 0 }, { accepted: 0, waiting: 10 }]);
  await record(callId, { b: 10 });
  assert.equal(callOf(callId).status, 'Completed');
});

/* ── Drafts ─────────────────────────────────────────────────────────────────────────────────── */

test('a draft is finished in the same document, with the lines it has now', async () => {
  const { callId, callNumber } = await raise({ a: 30, b: 5 }, { submit: false, remarks: 'Bring gauges' });
  assert.equal(balance('a'), undefined);
  const { updatedAt } = callOf(callId);
  const raised = await raise({ a: 25 }, { draft: { callId, updatedAt }, callDate: '2026-12-20' });
  assert.equal(raised.callId, callId);
  // The number carries the date, so it follows it until the call is raised.
  assert.notEqual(raised.callNumber, callNumber);
  assert.deepEqual([callOf(callId).status, callOf(callId).remarks, callOf(callId).createdByName], ['Called', '', 'Asha']);
  assert.deepEqual(itemsOf(callId).map((item) => [item.poLineId, item.offeredQty]), [['a', 25]]);
  assert.deepEqual(balance('a'), { accepted: 0, waiting: 25 });
  assert.equal(list(`${P}/inspectionCalls`).length, 1);
  await assert.rejects(raise({ a: 25 }, { draft: { callId, updatedAt } }), /already been raised/);
});

test('a draft somebody else changed is not written over', async () => {
  const { callId } = await raise({ a: 30 }, { submit: false });
  const kept = everything();
  Object.assign(kept[`${P}/inspectionCalls/${callId}`], { updatedAt: { toMillis: () => 5 }, updatedByName: 'Bala' });
  reset(kept);
  await assert.rejects(raise({ a: 25 }, { draft: { callId, updatedAt: { toMillis: () => 1 } } }), /Bala has changed this draft/);
  assert.equal(callOf(callId).status, 'Draft');
});

test('a call whose answer was lost on the way is raised once', async () => {
  loseAnswer();
  const { callId } = await raise({ a: 30 });
  assert.equal(list(`${P}/inspectionCalls`).length, 1);
  assert.deepEqual([itemsOf(callId).length, balance('a').waiting], [1, 30]);
});

/* ── Punch items ────────────────────────────────────────────────────────────────────────────── */

test('closing a punch item keeps who closed it, when, and what was done, on the call and on the item', async () => {
  const { callId } = await raise({ a: 30 });
  await record(callId, { a: 30 }, { more: { a: { punchItems: [punch('p1'), punch('p2', 'Minor')] } } });
  const close = (punchId, remark) =>
    records.closePunchItem({ globalProjectId: 'gp', itemId: lineOf(callId, 'a').id, punchId, closedDate: '2026-12-14', remark, actor: inspector });

  assert.deepEqual(await close('p1', ' Ground and repainted '), { itemsPending: false });
  for (const [first, second] of [lineOf(callId, 'a').punchItems, record1().punchItems]) {
    assert.deepEqual(first, {
      ...punch('p1'),
      closed: true,
      closedDate: '2026-12-14',
      closedBy: 'u-inspector',
      closedByName: 'Asha',
      closingRemark: 'Ground and repainted',
    });
    assert.equal(second.closed, false);
  }
  assert.equal(record1().status, 'Passed with Punch Items');

  await close('p2', '');
  assert.equal(record1().status, 'Passed');
  assert.equal('closingRemark' in lineOf(callId, 'a').punchItems[1], false);
  await assert.rejects(close('p1', 'again'), /already been closed/);
});

/* ── A result decided through the approval stages ──────────────────────────────────────────── */

const approval = await import('../src/lib/project-management-inspection-approval.ts');
const { buildCallRegister, registerResult, lineState } = await import('../src/lib/project-management-inspection-register.ts');
const reviewer = { id: 'u-qa', name: 'Chitra' };
const approver = { id: 'u-head', name: 'Dev' };
const STAGES = [
  { id: '1', name: 'QA Review', tat: 24, assignmentType: 'User-based', assignedTo: ['u-qa'], actions: ['Approve', 'Reject', 'Needs Correction'], upload: 'Optional' },
  { id: '2', name: 'Result Approval', tat: 24, assignmentType: 'User-based', assignedTo: ['u-head'], actions: ['Approve', 'Reject'], upload: 'Optional' },
];
const WORKFLOW = 'workflows/inspection-result-workflow';
const setWorkflow = (steps = STAGES, decidedThrough = 'stages') => place(WORKFLOW, { steps, decidedThrough });
const resolvers = { resolveAssignees: async (step) => step.assignedTo, resolveDeadline: async () => null };
const requests = () => list(`${P}/inspectionResultApprovals`);
const request = (id = requests()[0].id) => ({ ...read(`${P}/inspectionResultApprovals/${id}`), id });

/** What the dialog does: ask where the result goes, then send it or record it. */
const save = async (callId, accepted, { requestId, more = {}, totalAmount = 15000 } = {}) => {
  const results = Object.entries(accepted).map(([key, acceptedQty]) => ({ itemId: lineOf(callId, key).id, acceptedQty, ...more[key] }));
  const opening = await approval.openResultApproval({ wasSentBack: Boolean(requestId), results, mappingId: 'map', totalAmount, resolvers });
  const shared = { globalProjectId: 'gp', callId, inspectionDate: '2026-12-12', inspectorName: 'Asha', results, actor: inspector };
  if (!opening) return service.recordInspectionResult(shared);
  return approval.sendResultForApproval({ ...shared, requestId, approval: opening });
};
const act = (action, actor, { comment = '', steps = STAGES, seen = request() } = {}) =>
  approval.actOnResultApproval({ globalProjectId: 'gp', request: seen, action, comment, steps, actor, resolvers });
const registerOf = async (callId, stageCount = STAGES.length) => {
  const { calls, items, ledgers } = await service.loadInspectionWorkspace('gp');
  const approvals = { requests: requests(), stageCount };
  return buildCallRegister(calls, items, { approvals, ledgers }).find((entry) => entry.id === callId);
};

test('a result goes through each stage, and counts once the last has approved it', async () => {
  const { callId } = await raise({ a: 30, b: 10 });
  setWorkflow();
  await save(callId, { a: 28 }, { more: { a: { remarks: 'Two bent', punchItems: [punch('p1')] } } });

  const sent = request();
  assert.deepEqual(
    [sent.callId, sent.status, sent.currentStepName, sent.assignees, sent.totalAmount, sent.vendorName, sent.requestedByName],
    [callId, 'Pending', 'QA Review', ['u-qa'], 15000, 'Apex Steel', 'Asha'],
  );
  assert.deepEqual(
    sent.results.map(({ itemDescription, unit, offeredQty, acceptedQty, remarks }) => [itemDescription, unit, offeredQty, acceptedQty, remarks]),
    [['Tower Structure', 'MT', 30, 28, 'Two bent']],
  );
  // Nothing has moved: the quantity is still under inspection.
  assert.deepEqual([lineOf(callId, 'a').status, lineOf(callId, 'a').approvalId], ['Pending', sent.id]);
  assert.deepEqual([balance('a'), record1().status], [{ accepted: 0, waiting: 30 }, 'Requested']);
  // And nobody records the line a second time.
  await assert.rejects(record(callId, { a: 30 }), /in approval, at QA Review/);
  await assert.rejects(save(callId, { a: 30 }), /has been sent for approval already/);

  await assert.rejects(act('Approve', approver), /no longer waiting for you/);
  assert.deepEqual((await act('Approve', reviewer)).outcome, { kind: 'next', index: 1 });
  assert.deepEqual([request().currentStepName, request().assignees, balance('a').accepted], ['Result Approval', ['u-head'], 0]);

  assert.deepEqual(await act('Approve', approver), { outcome: { kind: 'approved' }, itemsPending: false });
  const line = lineOf(callId, 'a');
  assert.deepEqual([line.status, line.acceptedQty, line.remarks, line.inspectionDate], ['Passed with Punch Items', 28, 'Two bent', '2026-12-12']);
  assert.deepEqual([balance('a'), callOf(callId).status, callOf(callId).inspectorName], [{ accepted: 28, waiting: 0 }, 'Partially Inspected', 'Asha']);
  assert.deepEqual([record1().status, record1().qtyAccepted, record1().qtyRejected], ['Passed with Punch Items', 28, 2]);
  assert.deepEqual([request().status, request().assignees, Boolean(request().recordedAt)], ['Approved', [], true]);
  assert.deepEqual(request().actionLogs.map((entry) => [entry.action, entry.userName, entry.stepName]), [
    ['Submitted', 'Asha', 'Draft'],
    ['Approve', 'Chitra', 'QA Review'],
    ['Approve', 'Dev', 'Result Approval'],
  ]);
  await assert.rejects(act('Approve', approver, { seen: { ...request(), currentStepIndex: 1, status: 'In Progress' } }), /already been approved/);
});

test('a result that accepts nothing is recorded at once, and so is every result while the register decides', async () => {
  const { callId } = await raise({ a: 30, b: 10 });
  setWorkflow();
  await save(callId, { a: 0 }, { more: { a: { remarks: 'Cracked' } } });
  assert.deepEqual([lineOf(callId, 'a').status, requests().length], ['Failed', 0]);
  setWorkflow(STAGES, 'register');
  await save(callId, { b: 10 });
  assert.deepEqual([lineOf(callId, 'b').status, requests().length], ['Passed', 0]);
});

test('a refused result records nothing, and its lines wait for a new one', async () => {
  const { callId } = await raise({ a: 30 });
  setWorkflow();
  await save(callId, { a: 28 });
  await assert.rejects(act('Reject', reviewer), /Give the reason/);
  assert.deepEqual((await act('Reject', reviewer, { comment: 'No report' })).outcome, { kind: 'rejected' });
  assert.deepEqual([request().status, lineOf(callId, 'a').status, lineOf(callId, 'a').approvalId], ['Rejected', 'Pending', '']);
  assert.deepEqual([balance('a'), record1().status], [{ accepted: 0, waiting: 30 }, 'Requested']);
  await save(callId, { a: 30 });
  assert.deepEqual(requests().map((entry) => entry.status).sort(), ['Pending', 'Rejected']);
});

test('a result sent back is corrected and sent again, in the same request, from the first stage', async () => {
  const { callId } = await raise({ a: 30, b: 10 });
  setWorkflow();
  await save(callId, { a: 28, b: 10 });
  const { id } = request();
  await act('Needs Correction', reviewer, { comment: 'Count again' });
  assert.deepEqual([request().status, request().currentStepIndex, request().assignees], ['Needs Correction', -1, ['u-inspector']]);
  let entry = await registerOf(callId);
  assert.deepEqual([registerResult(entry).text, entry.toRecord.length, entry.returned.length], ['Result sent back', 0, 1]);

  // Whatever the choice is by now: it goes on the way it began. Line b is left for later.
  setWorkflow(STAGES, 'register');
  await assert.rejects(record(callId, { a: 25 }), /came back from its approval/);
  await save(callId, { a: 25 }, { requestId: id });
  assert.equal(requests().length, 1);
  assert.deepEqual([request().currentStepName, request().results.map((line) => line.acceptedQty)], ['QA Review', [25]]);
  assert.deepEqual([lineOf(callId, 'a').approvalId, lineOf(callId, 'b').approvalId], [id, '']);
  entry = await registerOf(callId);
  assert.deepEqual([entry.toRecord.map((item) => item.poLineId), entry.waiting.length], [['b'], 1]);
  await act('Approve', reviewer);
  await act('Approve', approver);
  assert.deepEqual([balance('a'), balance('b')], [{ accepted: 25, waiting: 0 }, { accepted: 0, waiting: 10 }]);
  await assert.rejects(save(callId, { a: 25 }, { requestId: id }), /sent again or closed meanwhile/);
});

test('one sent back whose correction accepts nothing is recorded, and the request is closed', async () => {
  const { callId } = await raise({ a: 30, b: 10 });
  setWorkflow();
  await save(callId, { a: 28, b: 10 });
  const { id } = request();
  await act('Needs Correction', reviewer, { comment: 'All of it is bent' });
  await save(callId, { a: 0 }, { requestId: id });
  assert.deepEqual([lineOf(callId, 'a').status, lineOf(callId, 'a').approvalId, lineOf(callId, 'b').approvalId], ['Failed', '', '']);
  assert.equal(request().status, 'Withdrawn');
});

test('taking a result back stops its approval and keeps what was recorded', async () => {
  const { callId } = await raise({ a: 30 });
  setWorkflow();
  await save(callId, { a: 28 });
  const seen = request();
  await approval.takeBackResult({ globalProjectId: 'gp', requestId: seen.id, actor: inspector });
  assert.deepEqual([request().status, request().assignees, request().results[0].acceptedQty], ['Needs Correction', ['u-inspector'], 28]);
  await assert.rejects(act('Approve', reviewer, { seen }), /Somebody else has acted on this/);
  await assert.rejects(approval.takeBackResult({ globalProjectId: 'gp', requestId: seen.id, actor: inspector }), /no longer in approval/);
});

test('cancelling the call closes the approval of its lines', async () => {
  const { callId } = await raise({ a: 30, b: 10 });
  setWorkflow();
  await save(callId, { a: 28 });
  const seen = request();
  assert.deepEqual(await cancel(callId, 'Order cut'), { status: 'Cancelled' });
  assert.deepEqual([request().status, request().assignees], ['Withdrawn', []]);
  assert.deepEqual([balance('a'), record1().status], [{ accepted: 0, waiting: 0 }, 'Not Requested']);
  await assert.rejects(act('Approve', reviewer, { seen }), /taken back by the person who sent it/);
});

test('with every stage taken away, the register records what was in approval', async () => {
  const { callId } = await raise({ a: 30 });
  setWorkflow();
  await save(callId, { a: 28 });
  setWorkflow([]);
  const entry = await registerOf(callId, 0);
  assert.deepEqual([entry.toRecord.length, entry.waiting.length, entry.isInspected], [1, 0, false]);
  await save(callId, { a: 28 });
  assert.deepEqual([request().status, lineOf(callId, 'a').status, balance('a').accepted], ['Withdrawn', 'Passed', 28]);
});

test('nothing is sent to a stage nobody is set to act at, and two people do not both decide', async () => {
  const { callId } = await raise({ a: 30 });
  setWorkflow([{ ...STAGES[0], assignedTo: [] }, STAGES[1]]);
  await assert.rejects(save(callId, { a: 28 }), /Nobody is set to act on it at “QA Review”, so the result was not sent/);
  assert.deepEqual([requests().length, lineOf(callId, 'a').approvalId], [0, undefined]);

  setWorkflow([{ ...STAGES[0], assignedTo: ['u-qa', 'u-head'] }]);
  await save(callId, { a: 28 });
  const steps = [{ ...STAGES[0], assignedTo: ['u-qa', 'u-head'] }];
  const seen = request();
  await act('Approve', reviewer, { steps, seen });
  await assert.rejects(act('Reject', approver, { steps, seen, comment: 'No' }), /already been approved/);
  assert.deepEqual([balance('a'), callOf(callId).status], [{ accepted: 28, waiting: 0 }, 'Completed']);
});

test('an answer lost on the way sends, passes on and records a result once', async () => {
  const { callId } = await raise({ a: 30 });
  setWorkflow();
  loseAnswer();
  await save(callId, { a: 28 });
  assert.equal(requests().length, 1);
  loseAnswer();
  await act('Approve', reviewer);
  loseAnswer();
  await act('Approve', approver);
  assert.equal(request().actionLogs.length, 3);
  assert.deepEqual(balance('a'), { accepted: 28, waiting: 0 });
});

/* ── Offering rejected quantity again ───────────────────────────────────────────────────────── */

test('rejected quantity is pending until it is offered again, and again if that is rejected too', async () => {
  const first = await raise({ a: 30 });
  await record(first.callId, { a: 24 }, { more: { a: { remarks: 'Bent' } } });
  let entry = await registerOf(first.callId);
  assert.deepEqual(entry.reworkLeft, [{ unit: 'MT', qty: 6 }]);
  assert.equal(lineState(entry, entry.items[0]).next, 'MDCC, and rework the rest');

  const again = async (qty, from, kind = 'Reworked', options) => {
    const { poLines } = await service.loadInspectionWorkspace('gp');
    return service.createInspectionCall({
      globalProjectId: 'gp', vendorId: 'v1', vendorName: 'Apex Steel', callDate: '2026-12-20', submit: true, actor: inspector,
      lines: [{ ...LINES.a, offeredQty: qty, rework: { itemId: lineOf(from.callId, 'a').id, callNumber: from.callNumber, kind } }],
      clearedQtyByLineKey: service.clearedQtyByLineKey(poLines),
      ...options,
    });
  };
  // A draft offers nothing yet.
  await again(4, first, 'Reworked', { submit: false });
  assert.deepEqual((await registerOf(first.callId)).reworkLeft, [{ unit: 'MT', qty: 6 }]);

  const second = await again(4, first);
  assert.deepEqual(lineOf(second.callId, 'a').rework, { itemId: lineOf(first.callId, 'a').id, callNumber: first.callNumber, kind: 'Reworked' });
  assert.deepEqual((await registerOf(first.callId)).reworkLeft, [{ unit: 'MT', qty: 2 }]);
  const third = await again(2, first, 'Replaced');
  entry = await registerOf(first.callId);
  assert.deepEqual([entry.reworkLeft, lineState(entry, entry.items[0]).next], [[], 'Ready for MDCC']);

  // What is rejected again is pending on the call that rejected it, not on the first one.
  await record(second.callId, { a: 1 }, { more: { a: { remarks: 'Still bent' } } });
  assert.deepEqual((await registerOf(first.callId)).reworkLeft, []);
  assert.deepEqual((await registerOf(second.callId)).reworkLeft, [{ unit: 'MT', qty: 3 }]);
  // Cancelling the call that offered it again leaves it pending once more.
  await cancel(third.callId);
  assert.deepEqual((await registerOf(first.callId)).reworkLeft, [{ unit: 'MT', qty: 2 }]);
});

test('nothing is pending that the order line has no balance left to offer', async () => {
  const first = await raise({ a: 80 });
  await record(first.callId, { a: 70 });
  // Offered without saying it is the same material: all that is left of the line is on this call.
  await raise({ a: 10 });
  assert.deepEqual((await registerOf(first.callId)).reworkLeft, []);
});

/** Everything in the project now, to start again from. */
function everything() {
  return Object.fromEntries(
    [
      'purchaseOrders', 'boqItems', 'mcClearances', 'mcClearanceItems', 'mcPoLineBalances',
      'inspectionCalls', 'inspectionCallItems', 'inspectionPoLineBalances', 'inspections', 'inspectionResultApprovals',
    ].flatMap((name) => list(`${P}/${name}`).map(({ id, ...data }) => [`${P}/${name}/${id}`, data])),
  );
}
