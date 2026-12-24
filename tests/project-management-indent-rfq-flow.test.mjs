// Indents and RFQs from raised to ended, through the functions the screens call, on a database in memory.

import assert from 'node:assert/strict';
import test, { beforeEach } from 'node:test';
import { list, meanwhile, read, reset } from './helpers/browser-firestore.mjs';

const { actOnIndent, cancelIndent, deleteDraftIndent, submitIndentForApproval } = await import(
  '../src/lib/project-management-indent-entries.ts'
);
const { IndentHeldError } = await import('../src/lib/project-management-indent-cancel.ts');
const { IndentQuantityError } = await import('../src/lib/project-management-indent-quantities.ts');
const { closeRfq, createRfq, saveQuote } = await import('../src/lib/project-management-rfq-entries.ts');
const { RfqAwardWaitingError } = await import('../src/lib/project-management-rfq-closing.ts');
const { actOnRfqAward, requestRfqAwardApproval } = await import('../src/lib/project-management-rfq-award-entries.ts');
const { createPurchaseOrderForAward } = await import('../src/lib/project-management-rfq-awards.ts');
const { emailRfq, markRfqSent } = await import('../src/components/rfq/send-rfq.ts');
const { todayIso } = await import('../src/lib/iso-date.ts');

const P = 'projects/gp';
const asha = { id: 'u-asha', name: 'Asha' };
const ravi = { id: 'u-ravi', name: 'Ravi' };
const STEPS = [
  { id: '1', name: 'Site Review', assignedTo: ['u-ravi'] },
  { id: '2', name: 'Head Office Approval', assignedTo: ['u-head'] },
];
const resolvers = { resolveAssignees: async (step) => step.assignedTo, resolveDeadline: async () => null };

const line = (boqItemId, requestedQty) => ({
  lineId: `l-${boqItemId}`,
  boqItemId,
  boqSlNo: boqItemId === 'b1' ? '1.1' : '1.2',
  description: boqItemId === 'b1' ? 'Angle' : 'Bolts',
  unit: 'MT',
  requestedQty,
  lineTotal: 0,
});
/** At the last stage, unless said otherwise. */
const indent = (number, items, over = {}) => ({
  indentNumber: number,
  indentDate: '2026-12-20',
  status: 'Submitted',
  workflowEnrolled: true,
  currentStepIndex: 1,
  currentStepName: 'Head Office Approval',
  assignees: ['u-head'],
  deadline: null,
  actionLogs: [],
  items,
  ...over,
});
const approved = (number, items) => indent(number, items, { status: 'Approved', currentStepIndex: -1, assignees: [] });

const rfqItem = (id, over = {}) => ({
  rfqItemId: id,
  sourceIndentId: 'n1',
  sourceIndentNumber: 'IND-1',
  boqItemId: 'b1',
  description: `Item ${id}`,
  unit: 'MT',
  qty: 10,
  ...over,
});
const ordered = { awardedVendorId: 'v1', awardedVendorName: 'Apex Steel', awardedRate: 5, awardedAmount: 50, poId: 'po1' };
const rfq = (items, over = {}) => ({
  rfqNumber: 'RFQ-1',
  rfqDate: '2026-12-21',
  status: 'Sent',
  workflowEnrolled: true,
  vendorIds: ['v1'],
  vendorNames: ['Apex Steel'],
  items,
  ...over,
});

const seed = (documents) =>
  reset({
    'projectManagementSettings/general': { variationTolerancePct: 5 },
    [`${P}/boqItems/b1`]: { QTY: 100 },
    [`${P}/boqItems/b2`]: { QTY: 50 },
    ...Object.fromEntries(Object.entries(documents).map(([at, data]) => [`${P}/${at}`, data])),
  });

const act = (indentId, action = 'Approve') => {
  const { status, currentStepIndex } = read(`${P}/indents/${indentId}`);
  return actOnIndent({
    projectId: 'gp',
    indentId,
    seen: { status, currentStepIndex },
    action,
    comment: '',
    steps: STEPS,
    actor: ravi,
    ...resolvers,
  });
};
const cancel = (indentId, reason = 'Not needed') => cancelIndent({ projectId: 'gp', indentId, reason, actor: asha });
const close = (reason = 'Bought from stock', stageCount = STEPS.length) =>
  closeRfq({ projectId: 'gp', rfqId: 'r1', reason, stageCount, actor: asha });
const awardItems = (...ids) =>
  ids.map((id) => ({ rfqItemId: id, description: `Item ${id}`, unit: 'MT', qty: 10, rate: 5, amount: 50, boqItemId: 'b1', boqSlNo: '1.1', sourceIndentId: 'n1', sourceIndentNumber: 'IND-1' }));
const requestAward = (...ids) => requestAwardWith(resolvers, ...ids);
const requestAwardWith = (stageResolvers, ...ids) =>
  requestRfqAwardApproval({
    globalProjectId: 'gp',
    mappingId: 'm1',
    rfq: { id: 'r1', rfqNumber: 'RFQ-1', rfqDate: '2026-12-21' },
    vendorId: 'v1',
    vendorName: 'Apex Steel',
    items: awardItems(...ids),
    steps: STEPS,
    requestedBy: asha,
    ...stageResolvers,
  });
const actOnAward = (action, [request] = list(`${P}/rfqAwardApprovals`)) =>
  actOnRfqAward({
    globalProjectId: 'gp',
    projectMappingId: 'm1',
    projectManagementProjectName: 'Line 1',
    globalProjectName: 'Line 1',
    approvalId: request.id,
    seen: request,
    action,
    comment: '',
    steps: STEPS,
    actor: ravi,
    ...resolvers,
  });
const storedRfq = () => read(`${P}/rfqs/r1`);
const awards = () => list(`${P}/rfqAwardApprovals`);

beforeEach(() => {
  globalThis.fetch = () => {
    throw new Error('No email must go out.');
  };
});

/* ── The last approval of an indent ─────────────────────────────────────────────────────────── */

test('the last approval is refused, with the figures, when others have taken the quantity', async () => {
  seed({ 'indents/n1': indent('IND-1', [line('b1', 25)]), 'indents/n2': approved('IND-2', [line('b1', 100)]) });
  await assert.rejects(act('n1'), (error) => {
    assert.ok(error instanceof IndentQuantityError);
    const [check] = error.items;
    assert.deepEqual([check.allowedQty, check.otherQty, check.thisQty, check.overQty], [105, 100, 25, 20]);
    return true;
  });
  assert.equal(read(`${P}/indents/n1`).status, 'Submitted');
  assert.deepEqual(read(`${P}/indents/n1`).actionLogs, []);
});

test('an earlier stage passes: only the last one takes the quantity', async () => {
  seed({
    'indents/n1': indent('IND-1', [line('b1', 25)], { currentStepIndex: 0, currentStepName: 'Site Review', assignees: ['u-ravi'] }),
    'indents/n2': approved('IND-2', [line('b1', 100)]),
  });
  assert.deepEqual(await act('n1'), { status: 'Submitted', reserves: false });
  assert.equal(read(`${P}/indents/n1`).currentStepIndex, 1);
});

test('two indents approved at the same moment cannot both take what is left', async () => {
  seed({ 'indents/n1': indent('IND-1', [line('b1', 60)]), 'indents/n2': indent('IND-2', [line('b1', 60)]) });
  meanwhile(() => act('n2'));
  await assert.rejects(act('n1'), IndentQuantityError);
  assert.deepEqual([read(`${P}/indents/n1`).status, read(`${P}/indents/n2`).status], ['Submitted', 'Approved']);
});

test('an old indent for a single item counts as indented like any other', async () => {
  seed({
    'indents/n1': indent('IND-1', [line('b1', 25)]),
    // From before indents had lines, and from before approvals: it always counted as approved.
    'indents/old': { indentNumber: 'IND-0', status: 'Draft', boqItemId: 'b1', requestedQty: 90, unit: 'MT' },
  });
  await assert.rejects(act('n1'), (error) => error.items[0].otherQty === 90);
});

test('without approval stages, submitting is the last approval', async () => {
  seed({
    'indents/n1': indent('IND-1', [line('b1', 106)], { status: 'Draft', currentStepIndex: -1 }),
    'indents/n2': indent('IND-2', [line('b1', 105)], { status: 'Draft', currentStepIndex: -1 }),
  });
  const submit = (indentId) => submitIndentForApproval({ projectId: 'gp', indentId, steps: [], actor: asha, ...resolvers });
  await assert.rejects(submit('n1'), IndentQuantityError);
  assert.deepEqual(await submit('n2'), { status: 'Approved', reserves: true });
});

/* ── Cancelling an indent ───────────────────────────────────────────────────────────────────── */

test('cancelling ends the approval, keeps the reason and gives the quantity back', async () => {
  seed({
    'indents/n1': indent('IND-1', [line('b1', 25)]),
    'indents/n2': approved('IND-2', [line('b1', 100)]),
    'indents/n3': indent('IND-3', [line('b1', 5)]),
  });
  await assert.rejects(act('n1'), IndentQuantityError);
  await cancel('n2', 'Design changed');
  const gone = read(`${P}/indents/n2`);
  assert.deepEqual(
    [gone.status, gone.cancelledReason, gone.cancelledBy, gone.cancelledByName, Boolean(gone.cancelledAt)],
    ['Cancelled', 'Design changed', 'u-asha', 'Asha', true],
  );
  assert.deepEqual(gone.actionLogs.map(({ action, comment }) => [action, comment]), [['Cancelled', 'Design changed']]);
  assert.equal((await act('n1')).status, 'Approved');

  await cancel('n3');
  const waiting = read(`${P}/indents/n3`);
  assert.deepEqual([waiting.assignees, waiting.currentStepIndex, waiting.deadline], [[], -1, null]);
  assert.equal(waiting.actionLogs[0].stepName, 'Head Office Approval');
});

test('a cancelled indent stays cancelled, whoever still has it open', async () => {
  seed({ 'indents/n1': indent('IND-1', [line('b1', 5)]) });
  meanwhile(() => cancel('n1'));
  await assert.rejects(act('n1'), /already acted on this indent/);
  assert.equal(read(`${P}/indents/n1`).status, 'Cancelled');
  await assert.rejects(cancel('n1'), /already been cancelled/);
});

test('an indent that is being bought for is kept, and says by what', async () => {
  seed({
    'indents/n1': approved('IND-1', [line('b1', 20)]),
    'rfqs/r1': rfq([rfqItem('i1', ordered), rfqItem('i2')], { status: 'Partially Awarded' }),
    'purchaseOrders/po1': { poNumber: 'PO-1', status: 'Issued', items: [{ sourceIndentId: 'n1' }] },
  });
  const held = async () => {
    try {
      await cancel('n1');
      return 'cancelled';
    } catch (error) {
      assert.ok(error instanceof IndentHeldError, String(error));
      return error.holds.map((hold) => hold.number);
    }
  };
  assert.deepEqual(await held(), ['RFQ-1', 'PO-1']);
  await close();
  assert.deepEqual(await held(), ['PO-1']);
  seed({
    'indents/n1': approved('IND-1', [line('b1', 20)]),
    'purchaseOrders/po1': { poNumber: 'PO-1', status: 'Cancelled', items: [{ sourceIndentId: 'n1' }] },
  });
  assert.equal(await held(), 'cancelled');
});

test('a draft on an RFQ is not deleted', async () => {
  seed({
    'indents/n1': indent('IND-1', [line('b1', 20)], { status: 'Draft', currentStepIndex: -1 }),
    'rfqs/r1': rfq([rfqItem('i1')]),
  });
  await assert.rejects(deleteDraftIndent('gp', 'n1'), IndentHeldError);
  await close();
  await deleteDraftIndent('gp', 'n1');
  assert.equal(read(`${P}/indents/n1`), undefined);
});

/* ── RFQs ───────────────────────────────────────────────────────────────────────────────────── */

const raiseRfq = (approvalLevel = 'warn') =>
  createRfq({
    approvalLevel,
    project: { mappingId: 'm1', projectName: 'Line 1', globalProjectId: 'gp', globalProjectName: 'Line 1' },
    input: {
      rfqDate: '2026-12-22',
      dueDate: '',
      remarks: '',
      items: [rfqItem('i1')],
      vendors: [{ id: 'v1', name: 'Apex Steel' }, { id: 'v2', name: 'Bharat Towers' }],
    },
    actor: asha,
  });

test('an RFQ is raised with a quote waiting for each vendor', async () => {
  seed({ 'indents/n1': approved('IND-1', [line('b1', 10)]) });
  const { id } = await raiseRfq();
  assert.equal(read(`${P}/rfqs/${id}`).status, 'Draft');
  assert.deepEqual(list(`${P}/rfqs/${id}/quotes`).map((quote) => [quote.id, quote.status]), [['v1', 'Pending'], ['v2', 'Pending']]);
});

test('none is raised for an indent that was cancelled meanwhile', async () => {
  seed({ 'indents/n1': approved('IND-1', [line('b1', 10)]) });
  meanwhile(() => cancel('n1'));
  await assert.rejects(raiseRfq(), /IND-1 has been cancelled since you opened this form/);
  assert.deepEqual(list(`${P}/rfqs`), []);
});

test('an indent that is not approved is bought from, unless Settings › Checks stops that', async () => {
  seed({ 'indents/n1': indent('IND-1', [line('b1', 10)]) });
  await assert.rejects(raiseRfq('stop'), /^Error: IND-1 is not approved yet, so its items cannot be bought\.$/);
  assert.deepEqual(list(`${P}/rfqs`), []);
  await raiseRfq('warn');
  await raiseRfq('off');
  assert.equal(list(`${P}/rfqs`).length, 2);
});

test('closed with nothing awarded it is cancelled, and nothing more can be done on it', async () => {
  seed({ 'rfqs/r1': rfq([rfqItem('i1'), rfqItem('i2')]) });
  assert.equal(await close('Client supplies it'), 'Cancelled');
  const stored = storedRfq();
  assert.deepEqual(
    [stored.status, stored.closedReason, stored.closedBy, stored.closedByName, stored.closedFromStatus, Boolean(stored.closedAt)],
    ['Cancelled', 'Client supplies it', 'u-asha', 'Asha', 'Sent', true],
  );

  const input = { rates: { i1: 5 }, submittedDate: '2026-12-22', validityDate: '', paymentTerms: '', deliveryTime: '', remarks: '', discountAmount: 0, packingForwardingAmount: 0, freightAmount: 0, insuranceAmount: 0, gstPct: 18 };
  const quote = saveQuote({ projectId: 'gp', rfqId: 'r1', vendor: { id: 'v1', name: 'Apex Steel' }, items: stored.items, input });
  await assert.rejects(quote, /This RFQ was cancelled, so no quote can be entered on it any more/);
  await assert.rejects(requestAward('i1'), /nothing can be awarded from it any more/);
  await assert.rejects(
    createPurchaseOrderForAward({
      globalProjectId: 'gp',
      projectMappingId: 'm1',
      projectManagementProjectName: 'Line 1',
      globalProjectName: 'Line 1',
      rfq: { id: 'r1', rfqNumber: 'RFQ-1', rfqDate: '2026-12-21' },
      group: { vendorId: 'v1', vendorName: 'Apex Steel', items: awardItems('i1') },
      actor: asha,
    }),
    /was cancelled/,
  );
  const vendors = [{ id: 'v1', name: 'Apex Steel', email: 'sales@example.test', contactPerson: '', phone: '' }];
  await assert.rejects(emailRfq({ rfq: { ...stored, id: 'r1' }, projectId: 'gp', projectName: 'Line 1', vendors }), /nothing was sent/);
  await assert.rejects(markRfqSent('gp', 'r1'), /it stays as it is/);
  await assert.rejects(close(), /there is nothing left to close/);
  assert.deepEqual([storedRfq().status, list(`${P}/rfqs/r1/quotes`), awards(), list(`${P}/purchaseOrders`)], ['Cancelled', [], [], []]);
});

test('closed when partly awarded it keeps what was ordered', async () => {
  const items = [rfqItem('i1', ordered), rfqItem('i2')];
  seed({ 'rfqs/r1': rfq(items, { status: 'Partially Awarded' }) });
  assert.equal(await close(), 'Closed');
  assert.deepEqual(storedRfq().items, items);
  assert.equal(storedRfq().closedFromStatus, 'Partially Awarded');
});

test('one whose every item is ordered has nothing left to close', async () => {
  seed({ 'rfqs/r1': rfq([rfqItem('i1', ordered)], { status: 'Awarded' }) });
  await assert.rejects(close(), /Every item of this RFQ is on a purchase order/);
});

test('an award in approval keeps the RFQ open until it is decided', async () => {
  seed({ 'rfqs/r1': rfq([rfqItem('i1'), rfqItem('i2')]) });
  await requestAward('i1');
  await assert.rejects(close(), (error) => {
    assert.ok(error instanceof RfqAwardWaitingError);
    assert.deepEqual(error.awards.map((award) => [award.vendorName, award.currentStepName, award.assignees]), [['Apex Steel', 'Site Review', ['u-ravi']]]);
    return true;
  });
  assert.equal(storedRfq().status, 'Sent');
  await actOnAward('Reject');
  assert.equal(await close(), 'Cancelled');
});

test('a request that was sent back ends with the RFQ', async () => {
  seed({ 'rfqs/r1': rfq([rfqItem('i1')]) });
  await requestAward('i1');
  await actOnAward('Needs Correction');
  await close('Bought from stock');
  const [request] = awards();
  assert.deepEqual([request.status, request.currentStepIndex, request.assignees], ['Rejected', -1, []]);
  const last = request.actionLogs.at(-1);
  assert.deepEqual([last.action, last.comment, last.userName, last.stepName], ['RFQ closed', 'Bought from stock', 'Asha', 'Site Review']);
});

test('an award that nobody can decide on does not keep the RFQ open', async () => {
  // The stage had no approver when the request reached it.
  seed({ 'rfqs/r1': rfq([rfqItem('i1')]) });
  await requestAwardWith({ ...resolvers, resolveAssignees: async () => [] }, 'i1');
  assert.equal(await close(), 'Cancelled');
  assert.equal(awards()[0].status, 'Rejected');
  // Its stage was taken out of the workflow since.
  seed({ 'rfqs/r1': rfq([rfqItem('i1')]) });
  await requestAward('i1');
  await actOnAward('Approve');
  await assert.rejects(close(), RfqAwardWaitingError);
  assert.equal(await close('Bought from stock', 1), 'Cancelled');
  assert.equal(awards()[0].actionLogs.at(-1).stepName, 'Head Office Approval');
});

test('an award asked for while the RFQ is being closed is not written', async () => {
  seed({ 'rfqs/r1': rfq([rfqItem('i1')]) });
  meanwhile(() => close());
  await assert.rejects(requestAward('i1'), /This RFQ was cancelled, so nothing can be awarded from it any more/);
  assert.deepEqual(awards(), []);
});

test('one that slipped in just before the closing can only be rejected', async () => {
  seed({ 'rfqs/r1': rfq([rfqItem('i1')]) });
  meanwhile(() => requestAward('i1'));
  assert.equal(await close(), 'Cancelled');
  await assert.rejects(actOnAward('Approve'), /Reject this request/);
  await assert.rejects(actOnAward('Needs Correction'), /Reject this request/);
  assert.equal((await actOnAward('Reject')).status, 'Rejected');
});

test('an award is not asked for an item that is on an order by now', async () => {
  seed({ 'rfqs/r1': rfq([rfqItem('i1', ordered), rfqItem('i2')], { status: 'Partially Awarded' }) });
  await assert.rejects(requestAward('i1', 'i2'), /on a purchase order by now/);
  assert.equal((await requestAward('i2')).status, 'Pending');
});

test('approved to the last stage, an award still makes its order', async () => {
  seed({ 'rfqs/r1': rfq([rfqItem('i1'), rfqItem('i2')]) });
  await requestAward('i1');
  await actOnAward('Approve');
  const { status, order, orderError } = await actOnAward('Approve');
  assert.deepEqual([status, orderError], ['Approved', '']);
  assert.equal(storedRfq().status, 'Partially Awarded');
  assert.equal(storedRfq().items[0].poId, order.poId);
  assert.deepEqual(awards()[0].poIds, [order.poId]);
});

/* ── The order an award makes ───────────────────────────────────────────────────────────────── */

const orders = () => list(`${P}/purchaseOrders`);
const approveAward = async () => {
  await actOnAward('Approve');
  return actOnAward('Approve');
};

test('the order is dated and numbered on the day it is made, and has the terms that were approved', async () => {
  seed({
    'rfqs/r1': rfq([rfqItem('i1')]),
    // Changed since the award was asked for.
    'rfqs/r1/quotes/v1': { vendorName: 'Apex Steel', status: 'Received', items: [{ rfqItemId: 'i1', rate: 5, amount: 50 }], freightAmount: 99, gstPct: 5 },
  });
  const quoteTerms = { discountAmount: 5, freightAmount: 15, gstPct: 18, paymentTerms: '30 days', deliveryTime: '4 weeks' };
  await requestRfqAwardApproval({
    globalProjectId: 'gp',
    mappingId: 'm1',
    rfq: { id: 'r1', rfqNumber: 'RFQ-1', rfqDate: '2026-12-21' },
    vendorId: 'v1',
    vendorName: 'Apex Steel',
    items: awardItems('i1'),
    quoteTerms,
    steps: STEPS,
    requestedBy: asha,
    ...resolvers,
  });
  assert.deepEqual([awards()[0].quoteTerms, awards()[0].totalAmount], [quoteTerms, 50]);

  const { order } = await approveAward();
  const [stored] = orders();
  const today = todayIso();
  assert.equal(stored.poDate, today);
  assert.equal(stored.poNumber, `PO-${today.replaceAll('-', '')}-${order.poId.slice(0, 5).toUpperCase()}`);
  assert.deepEqual(Object.fromEntries(Object.keys(quoteTerms).map((field) => [field, stored[field]])), quoteTerms);
  assert.deepEqual([stored.totalAmount, stored.status, stored.workflowEnrolled], [50, 'Draft', true]);
});

test('a request from before the terms were kept takes them from the quote', async () => {
  const quote = {
    vendorName: 'Apex Steel',
    status: 'Received',
    items: [{ rfqItemId: 'i1', rate: 5, amount: 50 }, { rfqItemId: 'i2', rate: 15, amount: 150 }],
    freightAmount: 100,
    gstPct: 0,
    paymentTerms: ' Against delivery ',
  };
  const ask = async (documents) => {
    seed({ 'rfqs/r1': rfq([rfqItem('i1'), rfqItem('i2')]), ...documents });
    await requestAward('i1');
    const [{ id, quoteTerms: _kept, ...older }] = awards();
    seed({ 'rfqs/r1': rfq([rfqItem('i1'), rfqItem('i2')]), ...documents, [`rfqAwardApprovals/${id}`]: older });
    const { orderError } = await approveAward();
    assert.equal(orderError, '');
    const [{ freightAmount, gstPct, paymentTerms }] = orders();
    return [freightAmount, gstPct, paymentTerms];
  };
  assert.deepEqual(await ask({ 'rfqs/r1/quotes/v1': quote }), [25, undefined, 'Against delivery']);
  assert.deepEqual(await ask({}), [undefined, undefined, undefined]);
});

test('marking as sent moves a draft on, and nothing else', async () => {
  seed({ 'rfqs/r1': rfq([rfqItem('i1')], { status: 'Draft' }) });
  await markRfqSent('gp', 'r1');
  assert.equal(storedRfq().status, 'Sent');
  seed({ 'rfqs/r1': rfq([rfqItem('i1', ordered), rfqItem('i2')], { status: 'Partially Awarded' }) });
  await markRfqSent('gp', 'r1');
  assert.equal(storedRfq().status, 'Partially Awarded');
});
