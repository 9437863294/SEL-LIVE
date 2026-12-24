// A purchase order from draft to issued, cancelled or deleted, through the functions the screens call,
// on a database in memory.

import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test, { beforeEach } from 'node:test';
import { list, meanwhile, read, reset } from './helpers/browser-firestore.mjs';

const helper = JSON.stringify(new URL('./helpers/browser-firestore.mjs', import.meta.url).href);
const STUBS = {
  // The database in memory, with the search by document id that the supply records are read with.
  'firebase/firestore': `
    import { getDocs } from ${helper};
    export * from ${helper};
    export const documentId = () => '__name__';
    export async function getDocsFromServer(source) {
      const ids = source.wheres.filter((entry) => entry.field === '__name__').map((entry) => entry.value);
      const { docs } = await getDocs({ ...source, wheres: source.wheres.filter((entry) => entry.field !== '__name__') });
      return { docs: docs.filter((entry) => ids.every((wanted) => wanted.includes(entry.id))) };
    }`,
  '@/lib/firebase-storage': 'export const storage = {};',
  '@/lib/activity-logger': `
    export const logUserActivity = async (entry) => { globalThis.__logs.push(entry); };
    export const diffFields = (before, after) =>
      Object.keys(after).filter((key) => JSON.stringify(before[key]) !== JSON.stringify(after[key]));`,
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (Object.hasOwn(STUBS, specifier)) return { url: `po-stub:${specifier}`, shortCircuit: true };
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.startsWith('po-stub:')) return { format: 'module', source: STUBS[url.slice(8)], shortCircuit: true };
    if (url.endsWith('/src/lib/firebase.ts')) throw new Error('A test must never open the real database.');
    return nextLoad(url, context);
  },
});

const { requestPoIssueApproval, actOnPoIssue } = await import('../src/lib/project-management-po-entries.ts');
const { cancelPo, deleteDraftPo } = await import('../src/lib/project-management-po-actions.ts');
const { updatePurchaseOrder } = await import('../src/lib/project-management-po-update.ts');
const { createPurchaseOrder } = await import('../src/lib/project-management-po-create.ts');
const { linesOfPo } = await import('../src/lib/project-management-po-edit.ts');
const { buildPoItems, headerOfPo, lineFromIndent, lineFromRfq, manualLine, storedPoHeader } = await import('../src/lib/project-management-po-form.ts');

const P = 'projects/gp';
const buyer = { id: 'u-buyer', name: 'Bala', email: 'bala@example.test' };
const reviewer = { id: 'u-reviewer', name: 'Ravi' };
const STEPS = [
  { id: '1', name: 'Commercial Review', assignedTo: ['u-reviewer'] },
  { id: '2', name: 'Issue Approval', assignedTo: ['u-head'] },
];
const resolvers = { resolveAssignees: async (step) => step.assignedTo, resolveDeadline: async () => null };

const awarded = (poId, over = {}) => ({
  awardedVendorId: 'v1',
  awardedVendorName: 'Apex Steel',
  awardedRate: 500,
  awardedAmount: 50000,
  poId,
  ...over,
});

/** A draft of 100 MT of towers and 40 stubs from one RFQ, whose third item nobody has ordered. */
const base = () => ({
  [`${P}/purchaseOrders/po1`]: {
    poNumber: 'PO-1',
    poDate: '2026-12-20',
    status: 'Draft',
    vendorId: 'v1',
    vendorName: 'Apex Steel',
    totalAmount: 50800,
    updatedAt: 1,
    items: [
      { poLineId: 'a', description: 'Tower', unit: 'MT', qty: 100, rate: 500, amount: 50000, boqItemId: 'b1', rfqItemId: 'i1', sourceRfqId: 'r1', sourceRfqNumber: 'RFQ-1' },
      { poLineId: 'b', description: 'Stub', unit: 'Nos', qty: 40, rate: 20, amount: 800, boqItemId: 'b2', rfqItemId: 'i2', sourceRfqId: 'r1', sourceRfqNumber: 'RFQ-1' },
    ],
    sourceRfqIds: ['r1'],
    sourceRfqNumbers: ['RFQ-1'],
  },
  [`${P}/rfqs/r1`]: {
    rfqNumber: 'RFQ-1',
    status: 'Partially Awarded',
    items: [
      { rfqItemId: 'i1', description: 'Tower', qty: 100, ...awarded('po1') },
      { rfqItemId: 'i2', description: 'Stub', qty: 40, ...awarded('po1', { awardedRate: 20, awardedAmount: 800 }) },
      { rfqItemId: 'i3', description: 'Bolt', qty: 10 },
    ],
  },
});

const order = () => ({ ...read(`${P}/purchaseOrders/po1`), id: 'po1' });
const rfq = () => read(`${P}/rfqs/r1`);
const requests = () => list(`${P}/poIssueApprovals`);
const target = () => ({ globalProjectId: 'gp', projectName: 'Line 1', po: order(), user: buyer });

const send = (po = order(), over = {}) =>
  requestPoIssueApproval({
    globalProjectId: 'gp',
    mappingId: 'm1',
    po,
    exceptions: [],
    steps: STEPS,
    requestedBy: buyer,
    ...resolvers,
    ...over,
  });
const act = (action, seen = requests()[0], actor = reviewer) =>
  actOnPoIssue({
    globalProjectId: 'gp',
    approvalId: seen.id,
    seen,
    action,
    comment: `${action}!`,
    steps: STEPS,
    actor,
    ...resolvers,
  });

/** What another person's write does to an order: its last change moves. */
const change = async (patch) => {
  const { updateDoc, doc, serverTimestamp } = await import('./helpers/browser-firestore.mjs');
  await updateDoc(doc({ path: '' }, `${P}/purchaseOrders/po1`), { ...patch, updatedAt: serverTimestamp() });
};

beforeEach(() => {
  reset(base());
  globalThis.__logs = [];
});

/* ── Sending ────────────────────────────────────────────────────────────────────────────────── */

test('sending an order opens one request, which the order names', async () => {
  const { id, status, issued } = await send();
  assert.deepEqual([status, issued], ['Pending', false]);
  const [request, ...others] = requests();
  assert.equal(others.length, 0);
  assert.equal(request.id, id);
  assert.deepEqual([request.currentStepName, request.assignees, request.totalAmount, request.itemCount], ['Commercial Review', ['u-reviewer'], 50800, 2]);
  assert.equal(order().issueRequestId, id);
  assert.equal(order().status, 'Draft');
});

test('an order is not sent twice, not even by two people at once', async () => {
  const seen = order();
  await send(seen);
  await assert.rejects(() => send(seen), /already sent for approval and is at Commercial Review/);

  reset(base());
  const both = order();
  meanwhile(async () => {
    await send(both);
  });
  await assert.rejects(() => send(both), /already sent for approval/);
  assert.equal(requests().length, 1);
});

test('a request from before orders named theirs still stands in the way', async () => {
  reset({
    ...base(),
    [`${P}/poIssueApprovals/old`]: { poId: 'po1', status: 'In Progress', currentStepIndex: 1, currentStepName: 'Issue Approval' },
  });
  await assert.rejects(() => send(), /is at Issue Approval/);
  assert.equal(requests().length, 1);
});

test('an order somebody changed meanwhile is not sent with the figures of before', async () => {
  const seen = order();
  await change({ totalAmount: 99 });
  await assert.rejects(() => send(seen), /Somebody else changed this order/);
  assert.deepEqual(requests(), []);
  await change({ status: 'Cancelled' });
  await assert.rejects(() => send(), /Only a draft/);
});

test('without stages the order is issued in the same write', async () => {
  const { status, issued } = await send(order(), {
    steps: [],
    exceptions: [{ kind: 'flow-down', label: 'Warranty' }],
    overrideReason: 'Agreed by phone',
  });
  assert.deepEqual([status, issued], ['Approved', true]);
  assert.equal(order().status, 'Issued');
  assert.equal(order().flowDownOverrideReason, 'Agreed by phone');
  assert.equal(order().commitmentOverrideReason, undefined);
  assert.equal(order().issueOverrideByName, 'Bala');
});

test('one that was sent back starts again at the first stage and keeps its history', async () => {
  const { id } = await send(order(), { exceptions: [{ kind: 'flow-down', label: 'Warranty' }], overrideReason: 'Agreed' });
  await act('Approve');
  assert.equal(requests()[0].currentStepIndex, 1);
  await act('Needs Correction');
  assert.equal(requests()[0].status, 'Needs Correction');

  await change({ totalAmount: 40000 });
  const again = await send();
  assert.equal(again.id, id);
  const [request, ...others] = requests();
  assert.equal(others.length, 0);
  assert.deepEqual([request.status, request.currentStepIndex, request.totalAmount], ['Pending', 0, 40000]);
  assert.deepEqual(request.exceptions, []);
  assert.equal('overrideReason' in request, false);
  assert.deepEqual(request.actionLogs.map((log) => log.action), ['Approve', 'Needs Correction', 'Sent again']);
  assert.equal(request.requestedByName, 'Bala');
});

test('the request says what the vendor is paid, for as long as the order says more than its basic value', async () => {
  await change({ freightAmount: 1000, gstPct: 18 });
  await send();
  assert.deepEqual([requests()[0].totalAmount, requests()[0].payableAmount, requests()[0].gstPct], [50800, 61124, 18]);
  await act('Needs Correction');
  await change({ freightAmount: 0, gstPct: null });
  await send();
  assert.deepEqual(['payableAmount' in requests()[0], 'gstPct' in requests()[0]], [false, false]);
});

/* ── Deciding ───────────────────────────────────────────────────────────────────────────────── */

test('the last stage issues the order, and what it accepts is in the name of whoever approved', async () => {
  await send(order(), { exceptions: [{ kind: 'commitment', label: '1.1' }], overrideReason: 'Price rise' });
  await act('Approve');
  assert.equal(order().status, 'Draft');
  const { issued } = await act('Approve', requests()[0], { id: 'u-head', name: 'Hema' });
  assert.equal(issued, true);
  assert.equal(order().status, 'Issued');
  assert.equal(order().commitmentOverrideReason, 'Price rise');
  assert.equal(order().issueOverrideByName, 'Hema');
});

test('a reviewer decides on what was on the screen, not on what came after', async () => {
  await send();
  const seen = requests()[0];
  await act('Needs Correction', seen);
  await change({ totalAmount: 90000 });
  await send();
  // Pending at the first stage as before, but for another value.
  assert.equal(requests()[0].status, seen.status);
  assert.equal(requests()[0].currentStepIndex, seen.currentStepIndex);
  await assert.rejects(() => act('Approve', seen), /Somebody else acted on this request first/);
  await act('Approve');
  assert.equal(requests()[0].currentStepIndex, 1);
});

/* ── Changing a draft ───────────────────────────────────────────────────────────────────────── */

const APEX = { id: 'v1', vendorName: 'Apex Steel' };
let tries = 0;
/** Opens the order as the edit page does and saves what `change` makes of its lines. */
const edit = (change = (lines) => lines, over = {}, { editId = `try${(tries += 1)}`, triedIds = [] } = {}) => {
  const po = over.po ?? order();
  const lines = change(linesOfPo(po, { rfqs: [{ ...rfq(), id: 'r1', quotes: [] }], indents: [] }));
  return updatePurchaseOrder({
    editId,
    triedIds,
    user: buyer,
    edit: { globalProjectId: 'gp', projectName: 'Line 1', po, vendor: APEX, header: {}, lines, boqQty: new Map(), reviewBoqItemIds: [], ...over },
  });
};
/** Saves a new order as the form does. */
const create = (poId, lines, header = {}) =>
  createPurchaseOrder({
    poId,
    triedIds: [],
    user: buyer,
    order: {
      mappingId: 'm1',
      projectManagementProjectName: 'Line 1',
      globalProjectId: 'gp',
      projectName: 'Line 1',
      vendor: { ...APEX, vendorCode: 'A1' },
      header: storedPoHeader({ ...headerOfPo({ poDate: '2026-12-24' }), ...header }),
      items: buildPoItems(lines, new Map()),
      reviewBoqItemIds: [],
    },
  });
const setQty = (poLineId, qty) => (lines) => lines.map((line) => (line.poLineId === poLineId ? { ...line, qty } : line));

test('changing a draft stores its lines, its header and its value, and keeps its number', async () => {
  await edit(setQty('a', '80'), { header: { terms: 'FOR site', endDate: '2027-03-31' } });
  const po = order();
  assert.deepEqual([po.items[0].poLineId, po.items[0].qty, po.items[0].amount, po.totalAmount], ['a', 80, 40000, 40800]);
  assert.deepEqual([po.poNumber, po.status, po.terms, po.endDate, po.vendorId], ['PO-1', 'Draft', 'FOR site', '2027-03-31', 'v1']);
  // The RFQ keeps what it awarded, so the line can go back up to it.
  assert.deepEqual([rfq().items[0].awardedAmount, rfq().status], [50000, 'Partially Awarded']);
  const [entry] = globalThis.__logs;
  assert.equal(entry.action, 'Edit PO');
  assert.deepEqual(entry.details.changes['Item 1, Tower'], { from: '100 MT at ₹500.00', to: '80 MT at ₹500.00' });
});

test('an RFQ item that is taken off is free again, and one that is added is taken, in the same write', async () => {
  const bolt = lineFromRfq({ id: 'r1', rfqNumber: 'RFQ-1' }, { rfqItemId: 'i3', description: 'Bolt', unit: 'Nos', qty: 10 }, 5);
  await edit(([tower]) => [tower, bolt]);
  assert.deepEqual(rfq().items.map((item) => [item.rfqItemId, item.poId, item.awardedAmount]), [
    ['i1', 'po1', 50000],
    ['i2', undefined, undefined],
    ['i3', 'po1', 50],
  ]);
  assert.equal(rfq().status, 'Partially Awarded');
  assert.deepEqual([order().items.length, order().totalAmount, order().sourceRfqIds], [2, 50050, ['r1']]);

  // Without any line of the RFQ left, the order no longer names it.
  await edit(() => [{ ...manualLine('x'), description: 'Crane', qty: '1', rate: '9' }], { vendor: { id: 'v2', vendorName: 'Bharat', vendorCode: 'B2' } });
  assert.deepEqual([rfq().status, rfq().items.some((item) => item.poId)], ['Sent', false]);
  assert.deepEqual([order().sourceRfqIds, order().vendorId, order().vendorName, order().vendorCode], [[], 'v2', 'Bharat', 'B2']);
});

test('an RFQ item somebody ordered first is not taken, and nothing else is stored either', async () => {
  const bolt = lineFromRfq({ id: 'r1', rfqNumber: 'RFQ-1' }, { rfqItemId: 'i3', description: 'Bolt', unit: 'Nos', qty: 10 }, 5);
  const before = order();
  meanwhile(async () => {
    const { updateDoc, doc } = await import('./helpers/browser-firestore.mjs');
    const items = rfq().items.map((item) => (item.rfqItemId === 'i3' ? { ...item, ...awarded('po9') } : item));
    await updateDoc(doc({ path: '' }, `${P}/rfqs/r1`), { items });
  });
  await assert.rejects(() => edit(([tower]) => [tower, bolt]), (error) => error.lineIds?.[0] === 'rfq:r1:i3');
  assert.deepEqual(order(), before);
  assert.equal(rfq().items[1].poId, 'po1');
});

test('two people do not overwrite each other, and an order with a reviewer is left alone', async () => {
  const opened = order();
  await change({ endDate: '2027-01-31' });
  await assert.rejects(() => edit(setQty('a', '80'), { po: opened }), /Somebody else changed this order/);
  await send();
  await assert.rejects(() => edit(setQty('a', '80')), /sent for approval meanwhile/);
  await act('Reject');
  await edit(setQty('a', '80'));
  assert.equal(order().items[0].qty, 80);
  await change({ status: 'Issued' });
  await assert.rejects(() => edit(setQty('a', '70')), /issued now, so it can no longer be changed/);
});

test('a save whose answer was lost is not made twice', async () => {
  const opened = order();
  await edit(setQty('a', '80'), { po: opened }, { editId: 'first' });
  const stored = order();
  await edit(setQty('a', '80'), { po: opened }, { editId: 'first', triedIds: ['first'] });
  assert.deepEqual(order(), stored);
  await assert.rejects(
    () => edit(setQty('a', '70'), { po: opened }, { editId: 'second', triedIds: ['first'] }),
    /An earlier try did save this order/,
  );
});

test('an order that was sent back and changed is approved only after it is sent again', async () => {
  await send();
  await act('Needs Correction');
  await edit(setQty('a', '80'));
  assert.ok(requests()[0].orderChangedAt);
  await assert.rejects(() => act('Approve'), /approved once it is sent for approval again/);
  await send();
  const [request] = requests();
  assert.deepEqual([request.status, request.currentStepIndex, request.totalAmount, 'orderChangedAt' in request], ['Pending', 0, 40800, false]);
  await act('Approve');
  assert.equal(requests()[0].currentStepIndex, 1);
});

test('one that was sent back and left as it was can still be approved, as before', async () => {
  await send();
  await act('Needs Correction');
  await act('Approve');
  assert.equal(requests()[0].currentStepIndex, 1);
});

const conductor = { ...lineFromIndent({ id: 'n1', indentNumber: 'IND-1' }, 'ln1', { boqItemId: 'b4', description: 'Conductor', unit: 'KM', requestedQty: 50 }), qty: '30' };

test('what others took of an indent since the page was opened counts', async () => {
  const other = { status: 'Draft', items: [{ boqItemId: 'b4', description: 'Conductor', qty: 25, sourceIndentId: 'n1' }] };
  reset({ ...base(), [`${P}/purchaseOrders/po2`]: other, [`${P}/indents/n1`]: { status: 'Approved' } });
  await assert.rejects(() => edit((lines) => [...lines, conductor]), (error) => /on other orders meanwhile/.test(error.message) && error.lineIds[0] === 'indent:n1:ln1');
  await edit((lines) => [...lines, { ...conductor, qty: '25' }]);
  assert.equal(order().items[2].qty, 25);
  // Its own 25 do not count against it.
  await edit(setQty(order().items[2].poLineId, '20'));
  assert.equal(order().items[2].qty, 20);
});

test('nothing is ordered from an indent that was cancelled meanwhile', async () => {
  const isEnded = (error) => /IND-1 has been cancelled since you opened this form/.test(error.message) && error.indentIds[0] === 'n1';
  reset({ ...base(), [`${P}/indents/n1`]: { status: 'Cancelled' } });
  await assert.rejects(() => create('new1', [conductor]), isEnded);
  assert.equal(read(`${P}/purchaseOrders/new1`), undefined);
  await assert.rejects(() => edit((lines) => [...lines, conductor]), isEnded);

  // An order that has it already can still be changed, and an item of an RFQ goes by the RFQ.
  reset({ ...base(), [`${P}/indents/n1`]: { status: 'Approved' } });
  await edit((lines) => [...lines, conductor]);
  reset({ ...base(), [`${P}/purchaseOrders/po1`]: order(), [`${P}/indents/n1`]: { status: 'Cancelled' } });
  await edit(setQty(order().items[2].poLineId, '20'));
  assert.equal(order().items[2].qty, 20);
  const bolt = lineFromRfq({ id: 'r1', rfqNumber: 'RFQ-1' }, { rfqItemId: 'i3', description: 'Bolt', unit: 'Nos', qty: 10, sourceIndentId: 'n1' }, 5);
  await create('new2', [bolt]);
  assert.equal(rfq().items[2].poId, 'new2');
});

test('nothing is ordered from an indent that was sent back for correction meanwhile', async () => {
  const isUnapproved = (error) => error.message === 'IND-1 is not approved yet, so its items cannot be bought.' && error.indentIds[0] === 'n1';
  reset({ ...base(), [`${P}/indents/n1`]: { status: 'Needs Correction', workflowEnrolled: true } });
  await assert.rejects(() => create('new1', [conductor]), isUnapproved);
  await assert.rejects(() => edit((lines) => [...lines, conductor]), isUnapproved);
  assert.equal(read(`${P}/purchaseOrders/new1`), undefined);

  // One from before approvals existed counts as approved, whatever its status.
  reset({ ...base(), [`${P}/indents/n1`]: { status: 'Submitted' } });
  await create('new1', [conductor]);
  assert.equal(read(`${P}/purchaseOrders/new1`).items[0].qty, 30);
});

test('drawings to be reviewed again are sent back to Pending with the order in their remark', async () => {
  const { MDL_COLLECTION } = await import('../src/lib/mdl.ts');
  reset({ ...base(), [`${P}/${MDL_COLLECTION}/b1`]: { status: 'Approved', remark: 'Rev 2' } });
  await edit(setQty('a', '80'), { reviewBoqItemIds: ['b1'], header: { poDate: '2026-12-24' } });
  const drawing = read(`${P}/${MDL_COLLECTION}/b1`);
  assert.deepEqual([drawing.status, drawing.remark], ['Pending', 'Rev 2\n\nRe-review requested via PO PO-1 (2026-12-24).']);
});

/* ── Cancelling and deleting ────────────────────────────────────────────────────────────────── */

test('cancelling a draft closes its request and lets its RFQ items be ordered again', async () => {
  await send();
  const parts = await cancelPo(target(), ' Vendor withdrew ');
  assert.deepEqual(parts, [{ rfqId: 'r1', rfqNumber: 'RFQ-1', freed: ['Tower', 'Stub'], kept: [] }]);
  assert.deepEqual([order().status, order().cancelledReason], ['Cancelled', 'Vendor withdrew']);

  const [request] = requests();
  assert.deepEqual([request.status, request.assignees, request.closedWithOrder], ['Rejected', [], 'cancelled']);
  assert.deepEqual(request.actionLogs.map((log) => [log.action, log.comment]), [['Order cancelled', 'Vendor withdrew']]);

  assert.equal(rfq().status, 'Sent');
  assert.deepEqual(rfq().items.map((item) => [item.rfqItemId, item.poId, item.awardedVendorId]), [
    ['i1', undefined, undefined],
    ['i2', undefined, undefined],
    ['i3', undefined, undefined],
  ]);
  assert.deepEqual(globalThis.__logs[0].details.freedRfqItems, ['RFQ-1: 2']);
});

test('items something was cleared for, or is waiting to be, stay with a cancelled order', async () => {
  reset({
    ...base(),
    [`${P}/purchaseOrders/po1`]: { ...base()[`${P}/purchaseOrders/po1`], status: 'Issued' },
    [`${P}/mcPoLineBalances/po1__a`]: { poId: 'po1', poLineId: 'a', approvedQty: 5, reservedQty: 0 },
  });
  const [part] = await cancelPo(target(), '');
  assert.deepEqual([part.freed, part.kept], [['Stub'], ['Tower']]);
  assert.equal(rfq().status, 'Partially Awarded');
  assert.deepEqual(rfq().items.map((item) => item.poId), ['po1', undefined, undefined]);
  assert.equal('cancelledReason' in order(), false);
});

test('a clearance raised at the same moment keeps its item with the order', async () => {
  reset({
    ...base(),
    [`${P}/purchaseOrders/po1`]: { ...base()[`${P}/purchaseOrders/po1`], status: 'Issued' },
  });
  meanwhile(async () => {
    const { setDoc, doc } = await import('./helpers/browser-firestore.mjs');
    await setDoc(doc({ path: '' }, `${P}/mcPoLineBalances/po1__b`), { poId: 'po1', poLineId: 'b', approvedQty: 0, reservedQty: 3 });
  });
  const [part] = await cancelPo(target(), '');
  assert.deepEqual([part.freed, part.kept], [['Tower'], ['Stub']]);
});

test('a status typed on an old register counts too', async () => {
  reset({
    ...base(),
    [`${P}/purchaseOrders/po1`]: { ...base()[`${P}/purchaseOrders/po1`], status: 'Issued' },
    [`${P}/grns/b2`]: { boqItemId: 'b2', status: 'Received Clean' },
  });
  const [part] = await cancelPo(target(), '');
  assert.deepEqual([part.freed, part.kept], [['Tower'], ['Stub']]);
});

test('deleting a draft leaves nothing pointing to it', async () => {
  await send();
  await act('Needs Correction');
  await deleteDraftPo(target());
  assert.equal(read(`${P}/purchaseOrders/po1`), undefined);
  assert.equal(requests()[0].closedWithOrder, 'deleted');
  assert.equal(rfq().items.some((item) => item.poId), false);
  assert.equal(rfq().status, 'Sent');
  await assert.rejects(() => deleteDraftPo({ ...target(), po: { id: 'po1', status: 'Draft', items: [] } }), /no longer exists/);
});

test('an order that was issued meanwhile is not cancelled as if it were a draft', async () => {
  const seen = target();
  await change({ status: 'Issued' });
  await assert.rejects(() => cancelPo(seen, ''), /it is issued now/);
  await assert.rejects(() => deleteDraftPo(seen), /it is issued now/);
  assert.equal(rfq().items[0].poId, 'po1');
});
