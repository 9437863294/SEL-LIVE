import test from 'node:test';
import assert from 'node:assert/strict';
import { PROJECT_SOURCES } from '../src/lib/app-data/sources/projects.ts';
import { findRows, groupRows } from '../src/lib/app-data/engine.ts';
import { reader, seen, viewer } from './helpers/app-data-kit.mjs';
import { checkSources } from './helpers/app-data-rules.mjs';

checkSources(PROJECT_SOURCES);

const source = (id) => PROJECT_SOURCES.find((entry) => entry.id === id);
const india = (date) => new Date(`${date}T00:00:00+05:30`);
const values = (rows) => Object.fromEntries(rows.map((row) => [row.id, row.values]));
const ids = (rows) => rows.map((row) => row.id).sort();

/** Two projects under Project Management, and one it does not know. */
const BASE = {
  'users/u1': { name: 'Vikram Sample' },
  'users/u9': { name: 'Asha Sample' },
  'projects/p1': { projectName: 'Line One (company)', projectSite: 'North', siteCode: 'N1', clientName: 'Client Sample', contractValue: 5000000 },
  'projects/p2': { projectName: 'Line Two (company)', clientName: 'Other Client' },
  'projects/p3': { projectName: 'Unmapped' },
  'projectManagementProjects/m1': { projectName: 'Line One', globalProjectId: 'p1', status: 'Active', projectCode: 'L-1', projectManagerName: 'Asha Sample', endDate: '2026-12-20' },
  'projectManagementProjects/m2': { projectName: 'Line Two', globalProjectId: 'p2', status: 'Inactive', lifecycle: 'Completed', endDate: '2026-01-31' },
  'projectManagementProjects/m9': { projectName: 'Not linked', status: 'Active' },
};
const read = (docs) => reader({ ...BASE, ...docs });
/** Somebody with a right on project p1 only. */
const onlyP1 = (resource, actions = ['View']) => viewer({ [`${resource}.p1`]: actions }, { projectIds: ['p1'] });

/** An app-wide right sees every project, a project's right that project, another right nothing. */
async function checkProjectAccess(id, resource, docs, { action = 'View', all, one }) {
  const find = source(id);
  assert.deepEqual(ids(await seen(find, viewer({ [resource]: [action] }), read(docs))), [...all].sort(), `${id}: app-wide`);
  assert.deepEqual(ids(await seen(find, onlyP1(resource, [action]), read(docs))), [...one].sort(), `${id}: one project`);
  assert.equal(await seen(find, viewer({}), read(docs)), null, `${id}: no right`);
  assert.equal(await seen(find, viewer({ 'Project Management': ['View Module'], 'Project Management.BOQ': ['View'] }), read(docs)), null, `${id}: the module and another screen are not enough`);
  // Belonging to a project without the screen's right on it opens nothing.
  assert.equal(await seen(find, viewer({ 'Project Management.p1': ['View Module'] }, { projectIds: ['p1', 'p2'] }), read(docs)), null, `${id}: member only`);
}

/* ── Projects ── */

test('projects: every one for the module, else those with a right on them', async () => {
  const find = source('pm_projects');
  const all = values(await seen(find, viewer({ 'Project Management': ['View Module'] }), read({})));
  assert.deepEqual(Object.keys(all).sort(), ['m1', 'm2'], 'one without a company project is left out');
  assert.equal(all.m1.client, 'Client Sample');
  assert.equal(all.m1.days_left, -6);
  assert.equal(all.m1.past_end, true);
  assert.equal(all.m2.status, 'Completed');
  assert.equal(all.m2.days_left, undefined);
  const own = await seen(find, viewer({ 'Project Management.p1': ['View Module'], 'Project Management.BOQ.p1': ['View'] }, { projectIds: ['p1', 'p2'] }), read({}));
  assert.deepEqual(ids(own), ['m1']);
  assert.equal(await seen(find, viewer({ 'Project Management.Indent': ['View'] }), read({})), null, 'the register asks for View Module');
  assert.equal(await seen(find, viewer({}), read({})), null);
});

/* ── Purchase orders ── */

const ORDERS = {
  'projects/p1/purchaseOrders/o1': {
    poNumber: 'PO-1', poDate: '2026-11-01', vendorName: 'Steel Sample', status: 'Issued', endDate: '2026-12-16', totalAmount: 1000, freightAmount: 100, gstPct: 18, billToGstin: 'SECRET', createdByName: 'Asha Sample',
    items: [{ poLineId: 'a', description: 'Tower steel', unit: 'MT', qty: 10, rate: 80, amount: 800, boqItemId: 'b1' }, { poLineId: 'b', description: 'Bolts', unit: 'Nos', qty: 50, rate: 4, amount: 200, boqItemId: 'b2' }],
  },
  'projects/p1/purchaseOrders/o2': { poNumber: 'PO-2', vendorName: 'Steel Sample', status: 'Draft', totalAmount: 50, items: [] },
  'projects/p2/purchaseOrders/o3': { poNumber: 'PO-3', vendorName: 'Wire Sample', status: 'Received', endDate: '2026-01-01', totalAmount: 70, items: [{ description: 'Wire', unit: 'km', qty: 7, rate: 10, amount: 70 }] },
  'projects/p3/purchaseOrders/o4': { poNumber: 'PO-4', status: 'Issued', items: [] },
  'purchaseOrders/elsewhere': { poNumber: 'PO-5', status: 'Issued', items: [] },
  'projects/p1/boqItems/b1': { 'BOQ SL No': '1.1', Description: 'Tower steel' },
  'projects/p1/boqItems/b2': { 'BOQ SL No': '1.2', Description: 'Bolts', 'Inspection Required': 'No' },
  'projects/p1/grnPoLineBalances/x': { poId: 'o1', poLineId: 'a', acceptedQty: 5 },
  'projects/p1/mcPoLineBalances/x': { poId: 'o1', poLineId: 'a', approvedQty: 10 },
  // The same order id under another project is another order.
  'projects/p2/grnPoLineBalances/x': { poId: 'o1', poLineId: 'a', acceptedQty: 10 },
  'projects/p1/poIssueApprovals/r1': { poId: 'o2', status: 'In Progress', currentStepName: 'Issue Approval', assignees: ['u9'] },
  'projects/p1/poIssueApprovals/r0': { poId: 'o1', status: 'In Progress', currentStepName: 'Old', assignees: ['u9'] },
};

test('purchase orders: value, delivery, approval and what has come', async () => {
  await checkProjectAccess('purchase_orders', 'Project Management.Purchase Orders', ORDERS, { all: ['p1.o1', 'p1.o2', 'p2.o3'], one: ['p1.o1', 'p1.o2'] });
  const rows = await seen(source('purchase_orders'), viewer({ 'Project Management.Purchase Orders': ['View'] }), read(ORDERS));
  const at = values(rows);
  assert.equal(at['p1.o1'].value, 1000);
  assert.equal(at['p1.o1'].payable, 1298);
  assert.equal(at['p1.o1'].days_left, -10);
  assert.equal(at['p1.o1'].received_pct, 40, 'half of the line worth 80%');
  assert.equal(at['p1.o1'].furthest_stage, 'Received');
  assert.equal(at['p1.o1'].step, undefined, 'an issued order waits for nobody');
  assert.equal(at['p1.o2'].step, 'Issue Approval');
  assert.deepEqual(at['p1.o2'].waiting_with, ['Asha Sample']);
  assert.equal(at['p2.o3'].days_left, undefined);
  assert.equal(rows.find((row) => row.id === 'p1.o1').href, '/project-management/purchase-orders/o1?project=m1');
  assert.ok(!JSON.stringify(rows).includes('SECRET'));
});

test('order lines: the quantity past each stage', async () => {
  await checkProjectAccess('order_lines', 'Project Management.Purchase Orders', ORDERS, { all: ['p1.o1.a', 'p1.o1.b', 'p2.o3.idx_0'], one: ['p1.o1.a', 'p1.o1.b'] });
  const at = values(await seen(source('order_lines'), viewer({ 'Project Management.Purchase Orders': ['View'] }), read(ORDERS)));
  assert.equal(at['p1.o1.a'].received, 5);
  assert.equal(at['p1.o1.a'].to_receive, 5);
  assert.equal(at['p1.o1.a'].cleared, 10);
  assert.equal(at['p1.o1.a'].next_stage, 'Inspection');
  assert.equal(at['p1.o1.a'].boq_no, '1.1');
  assert.equal(at['p1.o1.b'].inspected, undefined, 'an item without inspection has no figure there');
});

/* ── Supply documents ── */

const SUPPLY = {
  'projects/p1/indents/i1': { indentNumber: 'IND-1', indentDate: '2026-12-01', requiredDate: '2026-12-31', status: 'Submitted', workflowEnrolled: true, currentStepIndex: 0, currentStepName: 'Site review', assignees: ['u9'], items: [{ description: 'Cement', unit: 'Bag', requestedQty: 100, lineTotal: 40000 }] },
  'projects/p1/rfqs/q1': { rfqNumber: 'RFQ-1', rfqDate: '2026-12-02', dueDate: '2026-12-24', status: 'Sent', vendorNames: ['Steel Sample', 'Wire Sample'], items: [{ rfqItemId: 'x', description: 'Cement', unit: 'Bag', qty: 100, sourceIndentNumber: 'IND-1', awardedVendorId: 'v1', awardedAmount: 390 }] },
  'projects/p1/rfqAwardApprovals/w1': { rfqId: 'q1', vendorName: 'Steel Sample', status: 'Pending', currentStepName: 'Award review', assignees: ['u1'] },
  'projects/p1/rfqs/q1/quotes/v1': { vendorId: 'v1', vendorName: 'Steel Sample', status: 'Received', totalAmount: 400, landedCost: 390, gstPct: 18, items: [{ rfqItemId: 'x', rate: 4, amount: 400 }] },
  'projects/p1/rfqs/q1/quotes/v2': { vendorId: 'v2', vendorName: 'Wire Sample', status: 'Pending', items: [], totalAmount: 0 },
  'quotes/stray': { vendorName: 'Not an RFQ' },
  'projects/p1/mcClearances/c1': { mcNumber: 'MC-1', vendorName: 'Steel Sample', mcDate: '2026-12-03', status: 'Submitted' },
  'projects/p1/mcClearanceItems/ci1': { mcId: 'c1', poNumber: 'PO-1', itemDescription: 'Tower steel', unit: 'MT', currentMcQty: 4, status: 'Pending' },
  'projects/p1/mcClearanceApprovals/c1': { status: 'In Progress', currentStepIndex: 0, currentStepName: 'Technical Review', assignees: ['u9'] },
  'projects/p1/inspectionCalls/k1': { callNumber: 'IC-1', vendorName: 'Steel Sample', callDate: '2026-12-22', status: 'Called' },
  'projects/p1/inspectionCallItems/ki1': { callId: 'k1', poNumber: 'PO-1', itemDescription: 'Tower steel', unit: 'MT', offeredQty: 4, status: 'Pending' },
  'projects/p1/mdccCertificates/d1': { docNumber: 'MDCC-1', vendorName: 'Steel Sample', docDate: '2026-12-01', decidedDate: '2026-12-05', status: 'Completed', meta: { validUntil: '2026-12-30' } },
  'projects/p1/mdccCertificateItems/di1': { docId: 'd1', poId: 'o1', poNumber: 'PO-1', itemDescription: 'Tower steel', unit: 'MT', presentedQty: 4, acceptedQty: 3, status: 'Accepted' },
  'projects/p1/diInstructions/n1': { docNumber: 'DI-1', docDate: '2026-12-10', status: 'Open', meta: { dispatchBy: '2026-12-20', siteContact: 'Ravi 9990001112', deliveryAddress: 'Plot 7' } },
  'projects/p1/diInstructionItems/ni1': { docId: 'n1', poId: 'o1', poNumber: 'PO-1', itemDescription: 'Tower steel', unit: 'MT', presentedQty: 3, status: 'Pending' },
  'projects/p1/grnReceipts/g1': { docNumber: 'GRN-1', docDate: '2026-12-15', decidedDate: '2026-12-16', status: 'Completed', counterparty: 'Asha Sample', meta: { dispatchNumber: 'DI-0', challanNo: 'CH-9' } },
  'projects/p1/grnReceiptItems/gi1': { docId: 'g1', poId: 'o1', poNumber: 'PO-1', itemDescription: 'Tower steel', unit: 'MT', presentedQty: 5, acceptedQty: 4.5, status: 'Accepted' },
  'projects/p1/mvacCertificates/a1': { docNumber: 'MVAC-1', docDate: '2026-12-18', status: 'Open', workflowStatus: 'In Progress', workflowStage: 'Client sign', assignees: ['u1'] },
  'projects/p2/grnReceipts/g2': { docNumber: 'GRN-2', docDate: '2026-12-15', status: 'Open' },
  'projects/p2/indents/i2': { indentNumber: 'IND-2', status: 'Approved', items: [] },
  'projects/p3/indents/i3': { indentNumber: 'IND-3', status: 'Approved', items: [] },
};
const SUPPLY_RIGHTS = {
  'indent.p1.i1': 'Indent', 'rfq.p1.q1': 'RFQ', 'manufacturing-clearance.p1.c1': 'Manufacturing Clearance', 'inspection-call.p1.k1': 'Inspections', 'mdcc.p1.d1': 'MDCC', 'dispatch-instruction.p1.n1': 'Dispatch Instructions', 'grn.p1.g1': 'GRN', 'mvac.p1.a1': 'MVAC',
};

test('supply documents: each kind answers only to its own screen, and only on that project', async () => {
  const find = source('supply_documents');
  for (const [id, right] of Object.entries(SUPPLY_RIGHTS)) {
    assert.deepEqual(ids(await seen(find, onlyP1(`Project Management.${right}`), read(SUPPLY))), [id], right);
  }
  assert.deepEqual(ids(await seen(find, viewer({ 'Project Management.GRN': ['View'] }), read(SUPPLY))), ['grn.p1.g1', 'grn.p2.g2']);
  assert.equal(await seen(find, viewer({ 'Project Management': ['View Module'], 'Project Management.Purchase Orders': ['View'], 'Project Management.Supply': ['View'] }), read(SUPPLY)), null);
  assert.equal(await seen(find, viewer({}), read(SUPPLY)), null);
});

const EVERY_SUPPLY = viewer(Object.fromEntries(Object.values(SUPPLY_RIGHTS).map((right) => [`Project Management.${right}`, ['View']])));

test('supply documents: numbers, quantities, who they wait with and what is due', async () => {
  const rows = await seen(source('supply_documents'), EVERY_SUPPLY, read(SUPPLY));
  const at = values(rows);
  assert.deepEqual(at['indent.p1.i1'].waiting_with, ['Asha Sample']);
  assert.equal(at['indent.p1.i1'].quantity, '100 Bag');
  assert.equal(at['indent.p1.i1'].days_left, 5);
  assert.equal(at['indent.p1.i1'].value, 40000);
  assert.equal(at['rfq.p1.q1'].step, 'Award review');
  assert.equal(at['rfq.p1.q1'].days_left, -2);
  assert.deepEqual(at['rfq.p1.q1'].vendors, ['Steel Sample', 'Wire Sample']);
  assert.deepEqual(at['rfq.p1.q1'].linked_to, ['IND-1']);
  assert.equal(at['manufacturing-clearance.p1.c1'].status, 'Awaiting decision');
  assert.equal(at['manufacturing-clearance.p1.c1'].step, 'Technical Review');
  assert.equal(at['inspection-call.p1.k1'].status, 'Awaiting inspection');
  assert.equal(at['inspection-call.p1.k1'].days_left, -4);
  assert.equal(at['mdcc.p1.d1'].days_left, 4, 'a certificate runs out after it was given');
  assert.equal(at['mdcc.p1.d1'].accepted, '3 MT');
  assert.equal(at['mdcc.p1.d1'].not_accepted, '1 MT');
  assert.equal(at['dispatch-instruction.p1.n1'].days_left, -6);
  assert.deepEqual(at['grn.p1.g1'].linked_to, ['PO-1', 'DI-0']);
  assert.equal(at['grn.p1.g1'].decided_on, '2026-12-16');
  assert.deepEqual(at['mvac.p1.a1'].waiting_with, ['Vikram Sample']);
  assert.ok(!JSON.stringify(rows).includes('9990001112') && !JSON.stringify(rows).includes('Plot 7'), 'the site contact and the address are not read');
  assert.deepEqual(findRows(source('supply_documents'), rows, { text: 'grn-1' }).map((row) => row.id), ['grn.p1.g1']);
  assert.match(rows.find((row) => row.id === 'grn.p1.g1').href, /^\/project-management\/grn\/documents\?project=m1&focus=g1$/);
});

test('quotes: what each vendor offered', async () => {
  await checkProjectAccess('rfq_quotes', 'Project Management.RFQ', { ...SUPPLY, 'projects/p2/rfqs/q9': { rfqNumber: 'RFQ-9', items: [] }, 'projects/p2/rfqs/q9/quotes/v1': { vendorName: 'Steel Sample' } }, { all: ['p1.q1.v1', 'p1.q1.v2', 'p2.q9.v1'], one: ['p1.q1.v1', 'p1.q1.v2'] });
  const at = values(await seen(source('rfq_quotes'), EVERY_SUPPLY, read(SUPPLY)));
  assert.equal(at['p1.q1.v1'].landed_cost, 390);
  assert.equal(at['p1.q1.v1'].awarded, 390);
  assert.equal(at['p1.q1.v2'].status, 'Pending');
  assert.equal(at['p1.q1.v2'].quoted, undefined);
});

/* ── JMC ── */

const JMCS = {
  'workflows/jmc-workflow': { steps: [{ id: 's1', name: 'Site' }, { id: 's2', name: 'Client' }] },
  'projects/p2': { projectName: 'Line Two (company)', billingReconSeparation: { separatedAt: '2026-11-03T10:00:00Z' } },
  'projects/p1/jmcEntries/j1': { jmcNo: 'JMC-1', jmcDate: '2026-12-10', status: 'In Progress', currentStepId: 's2', assignees: ['u9'], deadline: india('2026-12-25'), items: [{ description: 'Foundation', executedQty: 10, certifiedQty: 8, rate: 100 }] },
  'projects/p2/jmcEntries/j2': { jmcNo: 'JMC-2', status: 'Completed', items: [] },
};

test('JMC: Project Management\'s own right, and a mark on those Billing Recon lists too', async () => {
  const right = 'Project Management.JMC';
  await checkProjectAccess('project_jmc', right, JMCS, { action: 'View Log', all: ['p1.j1', 'p2.j2'], one: ['p1.j1'] });
  assert.equal(await seen(source('project_jmc'), viewer({ [right]: ['View'] }), read(JMCS)), null, 'the log asks for View Log');
  const at = values(await seen(source('project_jmc'), viewer({ [right]: ['View Log'] }), read(JMCS)));
  assert.equal(at['p1.j1'].also_in_billing_recon, true);
  assert.equal(at['p2.j2'].also_in_billing_recon, false, 'a separated project has a register of its own');
  assert.equal(at['p1.j1'].step, 'Client');
  assert.deepEqual(at['p1.j1'].waiting_with, ['Asha Sample']);
  assert.equal(at['p1.j1'].certified, 800);
  assert.equal(at['p1.j1'].days_left, -1);
  assert.equal(at['p2.j2'].step, 'Completed');
});

/* ── Towers ── */

const TOWERS = {
  'projects/p1/towers/t1': { towerNo: 'T-1', sequence: 1, contractor: 'Build Sample', activities: { foundation: { status: 'Completed', completedDate: '2026-12-01' }, erection: { status: 'Hold', reason: 'No crane' }, stringing: { status: 'Completed', completedDate: '2026-12-20' }, 'c-paint': { status: 'In Progress' } } },
  'projects/p1/towers/t2': { towerNo: 'T-2', sequence: 2, activities: { foundation: { status: 'In Progress', completedDate: '2026-11-01' } } },
  'projects/p1/towers/t3': { towerNo: 'BAY-1', sequence: 3, kind: 'bay' },
  'projects/p2/towers/t1': { towerNo: 'X-1', sequence: 1, activities: { foundation: { status: 'Approved' } } },
  'projects/p1/towerProgressSettings/config': { activities: [{ key: 'foundation' }, { key: 'erection' }, { key: 'stringing' }, { key: 'c-paint', label: 'Painting' }, { key: 'survey', enabled: false }] },
};

test('towers: status of each activity, read against the project\'s own list', async () => {
  await checkProjectAccess('towers', 'Project Management.Tower Progress', TOWERS, { all: ['p1.t1', 'p1.t2', 'p1.t3', 'p2.t1'], one: ['p1.t1', 'p1.t2', 'p1.t3'] });
  const rows = await seen(source('towers'), viewer({ 'Project Management.Tower Progress': ['View'] }), read(TOWERS));
  const at = values(rows);
  assert.equal(at['p1.t1'].foundation, 'Completed');
  assert.equal(at['p1.t1'].foundation_done, '2026-12-01');
  assert.deepEqual(at['p1.t1'].held_up, ['Erection: Hold, No crane']);
  assert.deepEqual(at['p1.t1'].other_activities, ['Painting: In Progress']);
  assert.equal(at['p1.t1'].progress, 75);
  assert.equal(at['p1.t1'].survey, undefined, 'switched off on this project');
  assert.equal(at['p2.t1'].survey, 'Not Started', 'the standard list on the other');
  assert.equal(at['p1.t2'].foundation_done, undefined, 'not finished, whatever date an earlier update left');
  assert.equal(at['p1.t3'].structure, 'Bay');
  assert.equal(at['p1.t3'].foundation, undefined);
  assert.equal(at['p2.t1'].stringing, undefined, 'the last tower strings to nothing');
  const byFoundation = groupRows(source('towers'), rows.filter((row) => row.id.startsWith('p1.')), 'foundation', null, []);
  assert.deepEqual(byFoundation.find((line) => line.group === 'Completed').count, 1);
});

/* ── Daily progress ── */

const DAYS = {
  'projects/p1/dprEntries/Civil-2026-12-25': {
    scope: 'Civil', date: '2026-12-25', status: 'Submitted', lines: [{ boqSlNo: '2.1', description: 'Excavation', unit: 'Cum', plannedQty: 10, actualQty: 8, location: 'T-1' }, { boqSlNo: '2.2', description: 'Concrete', unit: 'Cum', plannedQty: 5, actualQty: 0, actualEntered: false }],
    manpower: [{ trade: 'Mason', count: 4 }, { trade: 'Helper', count: 6 }], equipment: [{ name: 'JCB', deployed: 1 }], lostTimeHours: 2, lostTimeReason: 'Rain', hindrances: 'Road blocked', preparedByName: 'Asha Sample',
  },
  'projects/p1/dprSiteItems/s1': { scope: 'Civil', slNo: '1', description: 'Road', unit: 'm' },
  'projects/p1/dprSiteItemBreakdowns/s1': { itemId: 's1', scope: 'Civil', nodes: [{ id: 'n1', parentId: null, description: 'Earthwork', qty: 1, unit: 'Cum', order: 0 }] },
  'projects/p1/dprSiteDayEntries/Civil-2026-12-25': { scope: 'Civil', date: '2026-12-25', status: 'Draft', lines: [{ boqItemId: 's1', nodeId: 'n1', qty: 3 }], manpower: [{ trade: 'Helper', count: 2 }] },
  'projects/p2/dprEntries/Civil-2026-12-25': { scope: 'Civil', date: '2026-12-25', status: 'Submitted', lines: [{ description: 'Fencing', unit: 'm', actualQty: 20 }] },
};

test('daily progress: the report and the site\'s log each to its own right', async () => {
  for (const [id, own, other, site] of [
    ['daily_progress', ['dpr.p1.Civil-2026-12-25.0', 'dpr.p1.Civil-2026-12-25.1'], 'dpr.p2.Civil-2026-12-25.0', 'site.p1.Civil-2026-12-25.0'],
    ['daily_reports', ['dpr.p1.Civil-2026-12-25'], 'dpr.p2.Civil-2026-12-25', 'site.p1.Civil-2026-12-25'],
  ]) {
    await checkProjectAccess(id, 'Project Management.DPR', DAYS, { all: [...own, other], one: own });
    await checkProjectAccess(id, 'Project Management.Site Progress', DAYS, { all: [site], one: [site] });
  }
});

test('daily progress: quantities by item, and the day\'s people and hindrances', async () => {
  const who = viewer({ 'Project Management.DPR': ['View'], 'Project Management.Site Progress': ['View'] });
  const lines = values(await seen(source('daily_progress'), who, read(DAYS)));
  assert.equal(lines['dpr.p1.Civil-2026-12-25.0'].done, 8);
  assert.equal(lines['dpr.p1.Civil-2026-12-25.0'].planned, 10);
  assert.equal(lines['dpr.p1.Civil-2026-12-25.1'].done, undefined, 'a box left empty is not a zero');
  assert.equal(lines['site.p1.Civil-2026-12-25.0'].item, 'Road › Earthwork');
  assert.equal(lines['site.p1.Civil-2026-12-25.0'].unit, 'Cum');
  assert.equal(lines['site.p1.Civil-2026-12-25.0'].status, 'Draft');
  const days = values(await seen(source('daily_reports'), who, read(DAYS)));
  assert.equal(days['dpr.p1.Civil-2026-12-25'].people, 10);
  assert.deepEqual(days['dpr.p1.Civil-2026-12-25'].plant, ['JCB: 1']);
  assert.equal(days['dpr.p1.Civil-2026-12-25'].hindrances, 'Road blocked');
});

/* ── Project Controls ── */

const CONTROLS = {
  'projects/p1/controlRecords/r1': { register: 'risks', number: 'RSK-001', status: 'Open', values: { title: 'Forest clearance', probability: 4, impact: 4, dueDate: '2026-12-20', costExposure: 90000, owner: 'Asha Sample', mitigation: 'Follow up weekly' }, history: [{ at: '2026-11-30T20:00:00Z', text: 'Raised' }] },
  'projects/p1/controlRecords/r2': { register: 'ncr', number: 'NCR-001', status: 'Closed', values: { title: 'Honeycombing', severity: 'Major', raisedOn: '2026-12-01', dueDate: '2026-12-10' }, history: [{ at: '2026-12-01T05:00:00Z', text: 'Raised' }, { at: '2026-12-08T05:00:00Z', text: 'Status: Verification → Closed · Changed Root cause' }] },
  'projects/p1/controlRecords/counter': { next: 3 },
  'projects/p2/controlRecords/m1': { register: 'milestones', number: 'MST-001', status: 'At Risk', values: { title: 'Charging', baselineDate: '2026-12-31', forecastDate: '2027-01-10' } },
};

test('controls: risks, NCRs and milestones, judged as their screens judge them', async () => {
  await checkProjectAccess('project_controls', 'Project Management.Project Controls', CONTROLS, { all: ['p1.r1', 'p1.r2', 'p2.m1'], one: ['p1.r1', 'p1.r2'] });
  const who = viewer({ 'Project Management.Project Controls': ['View'] });
  const at = values(await seen(source('project_controls'), who, read(CONTROLS)));
  assert.equal(at['p1.r1'].level, 'Extreme');
  assert.equal(at['p1.r1'].days_left, -6);
  assert.equal(at['p1.r1'].raised_on, '2026-12-01', 'the day it was in India');
  assert.equal(at['p1.r2'].open, false);
  assert.equal(at['p1.r2'].closed_on, '2026-12-08');
  assert.equal(at['p1.r2'].days_left, undefined);
  assert.equal(at['p2.m1'].due_date, '2027-01-10');
  assert.equal(at['p2.m1'].slip_days, 10);
  const off = { ...CONTROLS, 'projectManagementSettings/controls': { registers: { ncr: { enabled: false }, risks: { fieldModes: { costExposure: 'hidden' } } } } };
  const left = values(await seen(source('project_controls'), who, read(off)));
  assert.deepEqual(Object.keys(left).sort(), ['p1.r1', 'p2.m1'], 'a register switched off has no page');
  assert.equal(left['p1.r1'].cost_exposure, undefined, 'nor has a hidden field');
});

/* ── Drawings ── */

const DRAWN = {
  'projects/p1/boqItems/b1': { 'BOQ SL No': '1.1', Description: 'Isolator', MDL: 'Yes' },
  'projects/p1/boqItems/b2': { 'BOQ SL No': '1.2', Description: 'Cement', MDL: 'No' },
  'projects/p2/boqItems/b1': { 'BOQ SL No': '9', Description: 'Breaker', MDL: 'yes' },
  'projects/p1/mdlDrawings/b1': { subDrawings: [{ id: 's1', title: 'GA', drawingNo: 'D-1', status: 'In Progress', plannedEndDate: '2026-12-16', revisions: [{ round: 'R0', submissionDate: '2026-12-06', status: 'Under Review' }], assignedToName: 'Asha Sample' }, { id: 's2', title: 'Wiring', status: 'Pending', revisions: [] }] },
  'projects/p1/purchaseOrders/o1': { status: 'Issued', items: [{ boqItemId: 'b1' }] },
};

test('drawings of Project Management: one row per drawing on the list', async () => {
  await checkProjectAccess('project_drawings', 'Project Management.MDL', DRAWN, { all: ['p1.b1.s1', 'p1.b1.s2', 'p2.b1.own'], one: ['p1.b1.s1', 'p1.b1.s2'] });
  const at = values(await seen(source('project_drawings'), viewer({ 'Project Management.MDL': ['View'] }), read(DRAWN)));
  assert.equal(at['p1.b1.s1'].drawing, 'Isolator › GA');
  assert.equal(at['p1.b1.s1'].stage, 'With Client');
  assert.equal(at['p1.b1.s1'].days_waiting, 20);
  assert.equal(at['p1.b1.s1'].days_left, -10);
  assert.equal(at['p1.b1.s2'].stage, 'Awaiting Vendor');
  assert.equal(at['p2.b1.own'].status, 'Pending');
});

const MASTER = {
  'mdl_projects/A': { name: 'List A', projectId: 'p1' },
  'mdl_projects/B': { name: 'List B', projectId: 'p2' },
  'mdl_projects/C': { name: 'List C' },
  'mdl_items/i1': { projectCode: 'A', description: 'Foundation plan', drawingNo: 'F-1', status: 'Approved', approveDate: '2026-12-01', revisions: [{ round: 'R1', submissionDate: '2026-11-01', status: 'Approved' }], schedule: 'Civil', scope: 'Substation' },
  'mdl_items/i2': { projectCode: 'B', description: 'Layout' },
  'mdl_items/i3': { projectCode: 'C', description: 'Not linked' },
  'mdl_items/i4': { projectCode: 'Z', description: 'No list' },
};

test('Master Drawing List: the lists of granted projects, unless All Projects is held', async () => {
  const find = source('drawings');
  const module = 'Master Drawing List';
  const drawingsRight = { [module]: ['View Module'], [`${module}.Drawings`]: ['View'] };
  assert.deepEqual(ids(await seen(find, viewer({ ...drawingsRight, [`${module}.All Projects`]: ['View'] }), read(MASTER))), ['i1.own', 'i2.own', 'i3.own']);
  const mine = await seen(find, viewer(drawingsRight, { projectIds: ['p1'] }), read(MASTER));
  assert.deepEqual(ids(mine), ['i1.own'], 'an unlinked list is not widened to everybody');
  assert.equal(mine[0].values.approved, true);
  assert.equal(mine[0].values.revision, 'R1');
  assert.equal(mine[0].values.project, 'Line One (company)');
  assert.deepEqual(await seen(find, viewer(drawingsRight), read(MASTER)), [], 'the right without a project shows nothing');
  assert.equal(await seen(find, viewer({ [module]: ['View Module'], [`${module}.All Projects`]: ['View'] }), read(MASTER)), null, 'the module without Drawings');
  assert.equal(await seen(find, viewer({ 'Project Management.MDL': ['View'] }), read(MASTER)), null);
});

/* ── Store & Stock ── */

const STOCK = {
  'inventoryLocations/open': { organizationId: 'default', locationName: 'Main store' },
  'inventoryLocations/shut': { organizationId: 'default', locationName: 'Locked store', allowedUserIds: ['u9'] },
  'inventoryLocations/other': { organizationId: 'other', locationName: 'Their store' },
  'inventoryItems/cement': { organizationId: 'default', itemCode: 'C-1', itemName: 'Cement', unit: 'Bag', reorderLevel: 20, active: true, classification: 'Inventory', costRate: 400 },
  'inventoryItems/rope': { organizationId: 'default', itemCode: 'R-1', itemName: 'Rope', unit: 'm', reorderLevel: 5, classification: 'Inventory' },
  'inventoryItems/old': { organizationId: 'default', itemName: 'Retired', active: false, classification: 'Inventory' },
  'inventoryItems/theirs': { organizationId: 'other', itemName: 'Theirs', classification: 'Inventory' },
  'inventoryBalances/1': { organizationId: 'default', itemId: 'cement', locationId: 'open', onHandQuantity: 12, reservedQuantity: 2, availableQuantity: 10, averageCost: 410, inventoryValue: 4920 },
  'inventoryBalances/2': { organizationId: 'default', itemId: 'cement', locationId: 'shut', onHandQuantity: 900, availableQuantity: 900, averageCost: 410, inventoryValue: 369000 },
  'inventoryBalances/3': { organizationId: 'other', itemId: 'theirs', locationId: 'other', onHandQuantity: 7, availableQuantity: 7, averageCost: 1, inventoryValue: 7 },
  'inventoryBalances/4': { organizationId: 'default', itemId: 'old', locationId: 'open', onHandQuantity: 1, availableQuantity: 1 },
};
const STORE_VIEW = { 'Store & Stock Management.Inventory': ['View Inventory'] };

test('stock: only the stores open to the person, and nothing told about the others', async () => {
  const find = source('stock_items');
  const rows = await seen(find, viewer(STORE_VIEW), read(STOCK));
  const at = values(rows);
  assert.deepEqual(ids(rows), ['cement.open', 'rope']);
  assert.equal(at['cement.open'].available, 10);
  assert.equal(at['cement.open'].item_status, 'Low stock', 'the locked store is not hinted at');
  assert.equal(at.rope.item_status, 'Out of stock');
  assert.ok(!JSON.stringify(rows.map((row) => row.values)).includes('41'), 'no cost here');
  assert.deepEqual(ids(await seen(find, viewer(STORE_VIEW, { userId: 'u9' }), read(STOCK))), ['cement.open', 'cement.shut', 'rope']);
  assert.deepEqual(ids(await seen(find, viewer(STORE_VIEW, { organizationId: 'other' }), read(STOCK))), ['theirs.other']);
  assert.deepEqual(ids(await seen(find, viewer({ 'Store & Stock Management.Projects': ['View Inventory'] }), read(STOCK))), ['cement.open', 'rope'], 'the pages take this right as well');
  assert.equal(await seen(find, viewer({ 'Store & Stock Management': ['View Module'] }), read(STOCK)), null);
  assert.equal(await seen(find, viewer({}), read(STOCK)), null);
});

test('stock value: only with View Cost', async () => {
  const find = source('stock_value');
  const rows = await seen(find, viewer({ 'Store & Stock Management.Inventory': ['View Inventory', 'View Cost'] }), read(STOCK));
  assert.deepEqual(rows.map((row) => [row.id, row.values.value]), [['1', 4920]]);
  assert.equal(await seen(find, viewer(STORE_VIEW), read(STOCK)), null);
  assert.equal(await seen(find, viewer({ 'Store & Stock Management.Inventory': ['View Cost'] }), read(STOCK)), null);
  assert.equal(await seen(find, viewer({ 'Store & Stock Management.Projects': ['View Inventory'] }), read(STOCK)), null);
});

const MOVES = {
  ...STOCK,
  'inventoryDocuments/d1': { organizationId: 'default', documentNumber: 'GIS-2026-00001', documentType: 'Goods Issue', transactionDate: '2026-12-10', status: 'Posted', sourceLocationId: 'open', issuedTo: 'Ravi Sample', lines: [{ itemName: 'Cement', itemCode: 'C-1', quantity: 5, unit: 'Bag', unitCost: 410 }] },
  'inventoryDocuments/d2': { organizationId: 'default', documentNumber: 'STR-2026-00001', documentType: 'Stock Transfer', transactionDate: '2026-12-11', status: 'In Transit', sourceLocationId: 'open', destinationLocationId: 'shut', lines: [{ itemName: 'Cement', quantity: 8, outstandingQuantity: 8, unit: 'Bag' }] },
  'inventoryDocuments/d3': { organizationId: 'default', documentNumber: 'GRN-X', documentType: 'Goods Receipt', destinationLocationId: 'gone', lines: [{ itemName: 'Cement', quantity: 1 }] },
  'inventoryDocuments/d4': { organizationId: 'other', documentNumber: 'GRN-O', documentType: 'Goods Receipt', destinationLocationId: 'other', lines: [{ itemName: 'Theirs', quantity: 1 }] },
  'inventoryLogs/l1': { projectId: 'p1', date: india('2026-12-01'), itemId: 'b1', itemName: 'Conductor', transactionType: 'Goods Receipt', quantity: 100, availableQuantity: 15, unit: 'km', cost: 777, details: { grnNo: 'G-7', supplier: 'Wire Sample', poNumber: 'PO-3' } },
  'inventoryLogs/l2': { projectId: 'p1', date: india('2026-12-05'), itemId: 'b1', itemName: 'Conductor', transactionType: 'Goods Issue', quantity: 85, unit: 'km', details: { issuedTo: 'Crew A' } },
  'inventoryLogs/l3': { projectId: 'p2', date: india('2026-12-05'), itemId: 'b2', itemName: 'Clamps', transactionType: 'Goods Receipt', quantity: 5, availableQuantity: 5, unit: 'Nos' },
  'inventoryLogs/l4': { projectId: 'nowhere', itemId: 'b2', itemName: 'Lost', transactionType: 'Goods Receipt', quantity: 5 },
};

test('stock movements: a transfer needs both its stores, a project\'s book that project', async () => {
  const find = source('stock_movements');
  const rows = await seen(find, viewer(STORE_VIEW), read(MOVES));
  assert.deepEqual(ids(rows), ['d1.0']);
  assert.equal(rows[0].values.issued_to, 'Ravi Sample');
  assert.equal(rows[0].values.from, 'Main store');
  assert.ok(!JSON.stringify(rows[0].values).includes('410'));
  const transfer = values(await seen(find, viewer(STORE_VIEW, { userId: 'u9' }), read(MOVES)));
  assert.equal(transfer['d2.0'].still_to_receive, 8);
  const book = 'Store & Stock Management.Projects';
  assert.deepEqual(ids(await seen(find, onlyP1(book, ['View Transactions']), read(MOVES))), ['l1', 'l2']);
  assert.deepEqual(ids(await seen(find, viewer({ [book]: ['View Transactions'] }), read(MOVES))), ['l1', 'l2', 'l3']);
  assert.equal(await seen(find, viewer({ [book]: ['View BOQ'] }), read(MOVES)), null);
  assert.equal(await seen(find, viewer({}), read(MOVES)), null);
});

test('project store books: what is left of each item', async () => {
  const find = source('project_stock');
  const book = 'Store & Stock Management.Projects';
  const rows = await seen(find, viewer({ [book]: ['View Inventory'] }), read(MOVES));
  assert.deepEqual(ids(rows), ['p1.b1', 'p2.b2']);
  const conductor = rows.find((row) => row.id === 'p1.b1');
  assert.deepEqual([conductor.values.received, conductor.values.issued, conductor.values.on_hand, conductor.values.status], [100, 85, 15, 'Low remaining']);
  assert.equal(conductor.values.last_movement, '2026-12-05');
  assert.equal(conductor.href, '/store-stock-management/line-one-company/inventory');
  assert.ok(!JSON.stringify(rows).includes('777'));
  assert.deepEqual(ids(await seen(find, onlyP1(book, ['View Inventory']), read(MOVES))), ['p1.b1']);
  assert.equal(await seen(find, viewer({ [book]: ['View Transactions'] }), read(MOVES)), null);
  assert.equal(await seen(find, viewer(STORE_VIEW), read(MOVES)), null, 'the inventory stores are another right');
  assert.equal(await seen(find, viewer({}), read(MOVES)), null);
});
