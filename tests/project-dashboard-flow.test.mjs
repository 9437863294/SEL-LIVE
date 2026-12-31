/** /api/project-dashboard end to end, on an in-memory database: rights, one project at a time, and figures. */

import assert from 'node:assert/strict';
import { before, test } from 'node:test';

import { FakeFirestore } from './helpers/fake-firestore.mjs';

const db = new FakeFirestore();
globalThis.__db = db;

const person = (permissions, over = {}) => ({ userId: 'u1', userName: 'Asha', userEmail: null, role: '', organizationId: 'default', permissions, access: { permissions }, roleNames: [], projectIds: [], departmentIds: [], ...over });
const DIRECTOR = person({
  'Project Dashboard': ['View Module'], 'Project Management': ['View Module'], 'Project Management.Supply': ['View'], 'Project Management.Civil': ['View'], 'Project Management.Erection': ['View'],
  'Project Management.Purchase Orders': ['View'], 'Project Management.Project Controls': ['View'], 'Project Management.DPR': ['View'], 'Subcontractors Management.Work Order': ['View'], 'Subcontractors Management.Billing': ['View', 'View Log'],
  'Bill Tracking': ['View Module'], 'Bill Tracking.All Projects': ['View'], 'Bill Tracking.Dashboard': ['View'], 'Expenses.Expense Requests': ['View All'], 'Daily Requisition.Reports': ['View'], 'Site Account Statement.All Projects': ['View'],
  'Bank Guarantee Management.BG Register': ['View'], 'Letter of Credit Management.LC Register': ['View'], 'Insurance.Project Insurance': ['View'], 'Insurance.Licences': ['View'], 'Vehicle Management.Vehicle Master': ['View'],
  'Vehicle Management.Insurance Management': ['View'], 'Settings.Employee Management': ['View'],
});

let GET;
let who = DIRECTOR;
globalThis.__authenticate = async () => who;
const ask = async (section, project, as = DIRECTOR) => {
  who = as;
  const response = await GET(new Request(`http://x/api/project-dashboard/${section}${project ? `?project=${project}` : ''}`), { params: Promise.resolve({ section }) });
  return { status: response.status, body: await response.json() };
};

before(async () => {
  const put = (path, data) => db.doc(path).set(data);
  const day = (offset) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
  const org = { organizationId: 'default', isDeleted: false };
  await Promise.all([
    put('projects/p1', { projectName: 'BOUDH-PHULBANI', siteCode: 'BP-01', projectSite: 'Boudh', status: 'Active', clientName: 'OPTCL', contractValue: 5000000 }),
    put('projects/p2', { projectName: 'Vijaypura', status: 'Active' }),
    put('projects/p3', { projectName: 'Old line', status: 'Closed' }),
    put('projectManagementProjects/m1', { projectName: 'Boudh 132 kV', globalProjectId: 'p1', globalProjectName: 'BOUDH-PHULBANI', status: 'Active', startDate: '2025-01-01', endDate: day(100) }),
    put('projects/p1/boqItems/c1', { 'Scope 1': 'Main', 'Scope 2': 'Civil', 'BOQ SL No': '1', Unit: 'Cum', QTY: 10, 'Unit Rate': 1000 }),
    put('projects/p1/boqItems/s1', { 'Scope 1': 'Main', 'Scope 2': 'Supply', 'BOQ SL No': '2', Unit: 'Nos', QTY: 10, 'Unit Rate': 100 }),
    put('projects/p2/boqItems/z1', { 'Scope 2': 'Civil', Unit: 'Cum', QTY: 99, 'Unit Rate': 1000 }),
    put('projects/p1/purchaseOrders/po1', { poNumber: 'PO1', status: 'Issued', totalAmount: 600, endDate: day(-3), items: [{ lineId: 'x', boqItemId: 's1', qty: 6, rate: 100, unit: 'Nos' }] }),
    put('projects/p1/workOrders/w1', { workOrderNo: 'WO1', totalAmount: 900, status: 'Active' }),
    put('departments/d1', { name: 'Projects' }),
    put('expenseRequests/e1', { requestNo: 'DEP/1', projectId: 'p1', departmentId: 'd1', amount: 1000, headOfAccount: 'Material', generatedByUserId: 'u9' }),
    put('expenseRequests/e2', { requestNo: 'DEP/2', projectId: 'p2', departmentId: 'd1', amount: 777, generatedByUserId: 'u9' }),
    put('dailyRequisitions/r1', { depNo: 'DEP/1', receptionNo: 'R1', projectId: 'p1', status: 'Paid', netAmount: 980, paidAmount: 980, paidAt: `${day(0)}T06:00:00.000Z` }),
    put('dailyRequisitions/r2', { receptionNo: 'R2', projectId: 'p1', status: 'Paid', netAmount: 20, paidAmount: 20, paidAt: `${day(0)}T06:00:00.000Z` }),
    // Asked for and not received by finance yet: not in Daily Requisition, so not in the figures.
    put('expenseRequests/e3', { requestNo: 'DEP/3', projectId: 'p1', departmentId: 'd1', amount: 5000, headOfAccount: 'Material', generatedByUserId: 'u9' }),
    // Raised for p1 and booked on p2: it is p2's, once.
    put('expenseRequests/e4', { requestNo: 'DEP/4', projectId: 'p1', departmentId: 'd1', amount: 300, headOfAccount: 'Fuel', generatedByUserId: 'u9' }),
    put('dailyRequisitions/r4', { depNo: 'DEP/4', receptionNo: 'R4', projectId: 'p2', status: 'Paid', netAmount: 300, paidAmount: 300, paidAt: `${day(0)}T06:00:00.000Z` }),
    put('dailyRequisitions/r5', { receptionNo: 'R5', projectId: 'p1', status: 'Received for Payment', netAmount: 40 }),
    put('dailyRequisitions/r6', { receptionNo: 'R6', projectId: 'p1', status: 'Cancelled', netAmount: 90 }),
    put('bankGuarantees/g1', { ...org, projectId: 'p1', purpose: 'PERFORMANCE', currentAmount: 400000, status: 'ACTIVE', currentExpiryDate: day(10), currency: 'INR' }),
    put('bankGuarantees/g2', { ...org, projectId: 'p2', purpose: 'PERFORMANCE', currentAmount: 1, status: 'ACTIVE', currentExpiryDate: day(10), currency: 'INR' }),
    put('bankGuarantees/g3', { ...org, organizationId: 'other', projectId: 'p1', currentAmount: 5, status: 'ACTIVE', currency: 'INR' }),
    put('insuredAssets/a1', { name: 'BOUDH-PHULBANI', type: 'Project', projectId: 'p1' }),
    put('project_insurance_policies/i1', { assetId: 'a1', assetName: 'BOUDH-PHULBANI', assetType: 'Project', status: 'Active', insured_until: day(200), sum_insured: 9000000, premium: 45000 }),
    put('vehicleManagementVehicles/v1', { vehicleNumber: 'OD02AB1234', vehicleType: 'Pickup', vehicleStatus: 'Active', assignedProjectId: 'p1' }),
    put('vehicleManagementVehicles/v2', { vehicleNumber: 'OD02AB9999', vehicleType: 'Car', vehicleStatus: 'Active', assignedProjectId: 'p2' }),
    ...[['b1', 'p1', 1180, 1000], ['b2', 'p2', 99999, 99], ['b3', 'p1', 590, 590]].map(([id, projectId, net, received]) => put(`billTrackingBills/${id}`, {
      ...org, projectId, projectNameSnapshot: projectId, clientNameSnapshot: 'OPTCL', financialYear: '2026-27', transactionType: 'invoice', gstInvoiceNumber: id, billSerialNumber: id, billTypeName: 'CIVIL', billCategory: 'civil', billDate: day(-90),
      submissionDate: day(-90), dueDate: day(-30), taxableAmount: net / 1.18, gstAmount: net - net / 1.18, grossAmount: net, totalDeduction: 0, retentionDeducted: 0, netReceivable: net, totalReceived: received, outstandingAmount: net - received,
      paymentStatus: received === net ? 'fully_received' : 'partially_received', workflowStatus: 'submitted', deductions: [], collections: received ? [{ collectionId: `c-${id}`, receiptDate: day(-10), amount: received, status: 'verified' }] : [],
    })),
    put('categories/k1', { type: 'Project Name', name: 'Boudh Phulbani' }),
    put('employees/n1', { employeeId: 'n1', employeeNo: '101', name: 'Ravi', department: 'Civil', categories: { 'Project Name': 'Boudh Phulbani' }, employmentState: 'CURRENT' }),
    put('employees/n2', { employeeId: 'n2', employeeNo: '102', name: 'Mina', department: 'Civil', categories: { 'Project Name': 'Vijaypura' }, employmentState: 'CURRENT' }),
    put('greythrCurrentRoster/n1', { employeeId: 'n1', employeeNo: '101', name: 'Ravi', department: 'Civil' }),
  ]);
  ({ GET } = await import('../src/app/api/project-dashboard/[section]/route.ts'));
});

test('the page takes its own right, app-wide or for one project', async () => {
  assert.equal((await ask('projects', null, person({}))).status, 403);
  const all = await ask('projects');
  assert.deepEqual(all.body.projects.map((entry) => [entry.name, entry.active]), [['BOUDH-PHULBANI', true], ['Vijaypura', true], ['Old line', false]]);
  const one = person({ 'Project Dashboard.p2': ['View Module'] });
  assert.deepEqual((await ask('projects', null, one)).body.projects.map((entry) => entry.id), ['p2']);
  assert.equal((await ask('overview', 'p1', one)).status, 403);
  assert.equal((await ask('overview', 'p2', one)).status, 200);
});

test('a wrong address says so', async () => {
  assert.equal((await ask('salaries', 'p1')).status, 404);
  assert.equal((await ask('overview', null)).status, 400);
  assert.equal((await ask('overview', 'nowhere')).status, 404);
});

test('with only the page’s right every section is closed, naming what it takes, and gives no figure', async () => {
  const bare = person({ 'Project Dashboard': ['View Module'] });
  for (const section of ['billing', 'spend', 'orders', 'guarantees', 'insurance', 'vehicles', 'people']) {
    const { status, body } = await ask(section, 'p1', bare);
    assert.equal(status, 200, section);
    for (const [name, part] of Object.entries(body)) {
      if (typeof part !== 'object') continue;
      // Trips and labour hold nothing here, so there is nothing to be kept from anyone.
      if (part.state === 'shown') assert.ok(['trips', 'site'].includes(name), `${section}.${name} is open`);
      else assert.ok(part.needs.length > 5, `${section}.${name}`);
    }
  }
  const { body } = await ask('overview', 'p1', bare);
  assert.deepEqual([body.contract.state, body.controls.state, body.mappingId], ['closed', 'closed', null]);
  assert.deepEqual((await ask('scopes', 'p1', bare)).body, { scopes: [], closed: ['Supply', 'Civil', 'Erection'], boq: { state: 'closed', needs: 'Project Management › BOQ' } });
});

test('overview: the facts of Project Management', async () => {
  const { body } = await ask('overview', 'p1');
  assert.deepEqual([body.project.code, body.project.site, body.mappingId], ['BP-01', 'Boudh', 'm1']);
  assert.deepEqual([body.contract.figures.client, body.contract.figures.value, body.contract.figures.starts], ['OPTCL', 5000000, '2025-01-01']);
  const other = await ask('overview', 'p2');
  assert.equal(other.body.contract.figures, null, 'a project outside Project Management has no contract facts, and no error');
});

test('scopes: this project’s BOQ only', async () => {
  const { body } = await ask('scopes', 'p1');
  const of = Object.fromEntries(body.scopes.map((scope) => [scope.key, scope]));
  assert.deepEqual([of.civil.total, of.supply.total, of.supply.ordered, of.erection.lines], [10000, 1000, 600, 0]);
  const civilOnly = person({ 'Project Dashboard': ['View Module'], 'Project Management.Civil': ['View'] });
  const narrow = (await ask('scopes', 'p1', civilOnly)).body;
  assert.deepEqual([narrow.scopes.map((scope) => scope.key), narrow.closed], [['civil'], ['Supply', 'Erection']]);
  assert.deepEqual(body.boq, { state: 'shown', figures: { value: 11000, other: 0, unpriced: 0 }, leftOut: 0 }, 'the contract value is the sum of the scopes, not the 5000000 typed on the project');
  assert.equal(narrow.boq.state, 'closed', 'one scope does not open the value of the whole BOQ');
  const boqOnly = person({ 'Project Dashboard': ['View Module'], 'Project Management.BOQ': ['View'] });
  const whole = (await ask('scopes', 'p1', boqOnly)).body;
  assert.deepEqual([whole.scopes, whole.boq.figures.value], [[], 11000]);
});

test('spending: what Daily Requisition paid for this project, and has still to pay', async () => {
  const { spend } = (await ask('spend', 'p1')).body;
  assert.equal(spend.state, 'shown');
  assert.deepEqual([spend.figures.paid, spend.figures.waiting, spend.figures.waitingCount], [1000, 40, 1]);
  assert.deepEqual(spend.figures.heads.map((line) => [line.label, line.amount]), [['Material', 980], ['No head of account', 20]]);
  const other = (await ask('spend', 'p2')).body.spend;
  assert.deepEqual([other.figures.paid, other.figures.heads.map((line) => line.label)], [300, ['Fuel']]);
  const expensesOnly = person({ 'Project Dashboard': ['View Module'], 'Expenses.Expense Requests': ['View All'] });
  assert.deepEqual((await ask('spend', 'p1', expensesOnly)).body.spend, { state: 'closed', needs: 'Daily Requisition › Reports' });
});

test('orders, guarantees, insurance, vehicles', async () => {
  const [orders, guarantees, insurance, vehicles] = await Promise.all([ask('orders', 'p1'), ask('guarantees', 'p1'), ask('insurance', 'p1'), ask('vehicles', 'p1')]);
  assert.deepEqual([orders.body.orders.figures.value, orders.body.orders.figures.late, orders.body.workOrders.figures.value], [600, 1, 900]);
  assert.deepEqual([guarantees.body.guarantees.figures.running, guarantees.body.guarantees.figures.amount, guarantees.body.guarantees.figures.soon], [1, 400000, 1], 'another company’s guarantee is left out');
  assert.deepEqual([insurance.body.policies.figures.inForce, insurance.body.policies.figures.sumInsured], [1, 9000000]);
  assert.deepEqual([vehicles.body.vehicles.figures.total, vehicles.body.vehicles.figures.active, vehicles.body.papers.figures.uninsured], [1, 1, 1]);
});

test('people: counted by the name of the greytHR value until somebody links it', async () => {
  const { body } = await ask('people', 'p1');
  assert.deepEqual([body.match, body.staff.figures.working, body.staff.figures.departments[0].label], ['name', 1, 'Civil']);
  assert.equal((await ask('people', 'p3')).body.match, 'none');
});

test('billing: Bill Tracking’s own dashboard, of this project’s bills in every year', async () => {
  const { status, body } = await ask('billing', 'p1');
  assert.equal(status, 200);
  const { billed, received, outstanding, overdue, months } = body.billing.figures;
  assert.deepEqual([billed, received, outstanding, overdue, months.length], [1770, 1590, 180, 180, 12]);
  assert.deepEqual((await ask('billing', 'p3')).body.billing.figures.billed, 0, 'no bills is nothing billed');
  const otherProject = person({ 'Project Dashboard': ['View Module'], 'Bill Tracking': ['View Module'], 'Bill Tracking.Dashboard': ['View'] }, { projectIds: ['p2'] });
  assert.equal((await ask('billing', 'p1', otherProject)).body.billing.state, 'closed', 'Bill Tracking shows a person only their own projects');
  assert.equal((await ask('billing', 'p2', otherProject)).body.billing.figures.billed, 99999);
});
