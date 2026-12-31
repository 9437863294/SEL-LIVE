/** The Project Dashboard's rules: what belongs to a project, what is added up, and what is said first. */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { attentionLines, dayText, moneyMonths } from '../src/lib/project-dashboard/attention.ts';
import {
  controlFigures, creditFigures, foldLines, guaranteeFigures, licenceFigures, orderFigures, paperFigures, policyFigures, siteLabourFigures, spendFigures, staffFigures, tripFigures, vehicleFigures,
} from '../src/lib/project-dashboard/figures.ts';
import { cardRows, cardsBeside } from '../src/lib/project-dashboard/layout.ts';
import { belongsTo, divisionOf } from '../src/lib/project-dashboard/links.ts';
import { headsOfAccount, projectReader } from '../src/lib/project-dashboard/project-reader.ts';
import { boqWorth, executionStatus, scopesTotal, supplyStatus } from '../src/lib/project-dashboard/scopes.ts';
import { reader } from './helpers/app-data-kit.mjs';

const TODAY = '2026-12-29';
const row = (values, id = 'r') => ({ id, values, scope: {} });
const project = (over = {}) => ({
  id: 'p1', name: 'BOUDH-PHULBANI', names: ['BOUDH-PHULBANI', 'Boudh line'], knownIds: new Set(['p1', 'p2']),
  division: { category: 'Project Division', ids: ['cat1'], names: ['Boudh'], confirmed: true }, ...over,
});

test('a row belongs by id; its name decides only when the id is missing or unknown', () => {
  const p = project();
  assert.equal(belongsTo(p, 'p1', 'Something else'), true);
  assert.equal(belongsTo(p, 'p2', 'BOUDH-PHULBANI'), false, 'another project’s id wins over the name');
  assert.equal(belongsTo(p, '', 'boudh  phulbani'), true);
  assert.equal(belongsTo(p, 'old-list-7', 'Boudh Line'), true);
  assert.equal(belongsTo(p, null, ''), false);
  assert.equal(belongsTo(p, null, 'Boudh'), false, 'part of a name is not the name');
});

test('greytHR values: a link wins, a matching name is used only when nothing is linked', () => {
  const options = [
    { id: 'a', name: 'Boudh Phulbani', linkedProjectIds: [] },
    { id: 'b', name: 'Site 7', linkedProjectIds: ['p1'] },
    { id: 'c', name: 'BP-01', linkedProjectIds: ['p2'] },
  ];
  assert.deepEqual(divisionOf({ id: 'p1', names: ['BOUDH-PHULBANI'], code: 'BP-01' }, options, 'X'), { category: 'X', ids: ['b'], names: ['Site 7'], confirmed: true });
  const byName = divisionOf({ id: 'p9', names: ['BOUDH-PHULBANI'], code: 'BP-01' }, options, 'X');
  assert.deepEqual([byName.ids, byName.confirmed], [['a'], false], 'a value linked to another project is never taken by name');
  assert.deepEqual(divisionOf({ id: 'p8', names: ['Nowhere'] }, options, 'X').names, []);
});

/** `where` and `under` over the same made-up documents as the reader. */
const queries = (docs, id) => {
  const entries = Object.entries(docs).map(([path, data]) => ({ path, id: path.split('/').at(-1), data }));
  const at = (data, field) => field.split('.').reduce((value, key) => value?.[key], data);
  const asked = [];
  return {
    asked,
    where: async (collection, _fields, field, op, value) => {
      asked.push([collection, field, op, value]);
      if (op === 'in' && (value.length === 0 || value.length > 30)) throw new Error('Firestore refuses this "in"');
      return entries.filter((doc) => doc.path.startsWith(`${collection}/`) && doc.path.split('/').length === 2 && (op === 'in' ? value.includes(at(doc.data, field)) : at(doc.data, field) === value));
    },
    under: async (name) => entries.filter((doc) => doc.path.startsWith(`projects/${id}/${name}/`)),
  };
};
const ids = (docs) => docs.map((doc) => doc.id).sort();

test('the project reader gives one project’s part of each register', async () => {
  const docs = {
    'bankGuarantees/g1': { projectId: 'p1', projectName: 'x' },
    'bankGuarantees/g2': { projectId: 'p2', projectName: 'BOUDH-PHULBANI' },
    'bankGuarantees/g3': { projectId: '', projectName: 'Boudh Phulbani' },
    'insuredAssets/a1': { name: 'CAR policy asset', type: 'Project', projectId: 'p1' },
    'insuredAssets/a2': { name: 'BOUDH-PHULBANI', type: 'Property' },
    'project_insurance_policies/i1': { assetId: 'a1', assetName: 'CAR policy asset', assetType: 'Project' },
    'project_insurance_policies/i2': { assetId: 'a2', assetName: 'BOUDH-PHULBANI', assetType: 'Property' },
    'project_insurance_policies/i3': { assetId: 'gone', assetName: 'Boudh-Phulbani', assetType: 'Project' },
    'insuranceLicences/l1': { scope_type: 'Project', scope_id: 'p1' },
    'insuranceLicences/l2': { scope_type: 'Company', scope_name: 'BOUDH-PHULBANI' },
    'vehicleManagementVehicles/v1': { assignedProjectId: 'p1' },
    'vehicleManagementVehicles/v2': { assignedProjectId: 'p2' },
    'vehicleManagementPuc/c1': { vehicleId: 'v1' },
    'vehicleManagementPuc/c2': { vehicleId: 'v2' },
    'vehicleManagementTrips/t1': { projectId: 'cat1' },
    'vehicleManagementTrips/t2': { projectId: 'p1' },
    'vehicleManagementTrips/t3': { projectId: 'cat2' },
    'siteAccountProjects/s1': { centralProjectId: 'p1' },
    'siteAccountPayments/m1': { projectId: 's1' },
    'siteAccountPayments/m2': { projectId: 's2' },
    'expenseRequests/e1': { requestNo: 'DEP/1', projectId: 'p1' },
    'expenseRequests/e2': { requestNo: 'DEP/2', projectId: 'p1' },
    'expenseRequests/e3': { requestNo: 'DEP/3', projectId: 'p2' },
    'dailyRequisitions/r1': { depNo: 'DEP/1', projectId: 'p1' },
    'dailyRequisitions/r2': { depNo: 'DEP/2' },
    'dailyRequisitions/r3': { depNo: 'DEP/3', projectId: 'p2' },
    'dailyRequisitions/r4': { projectId: 'p1' },
    'expenseRequests/e5': { requestNo: 'DEP/5', projectId: 'p1' },
    'dailyRequisitions/r5': { depNo: 'DEP/5', projectId: 'p2' },
    'employees/n1': { employeeNo: '1', categories: { 'Project Division': 'Boudh' } },
    'employees/n2': { employeeNo: '2', categories: { 'Project Division': 'Vijaypura' }, projectDivision: 'Boudh' },
    'employees/n3': { employeeNo: '3', projectDivision: 'Boudh' },
    'greythrCurrentRoster/n1': { employeeId: 'n1', employeeNo: '1' },
    'greythrCurrentRoster/n9': { employeeId: 'n9', employeeNo: '9' },
    'projects/p1/boqItems/b1': {},
    'projects/p2/boqItems/b2': {},
    'departments/d1': { name: 'Projects' },
  };
  const read = projectReader(project(), reader(docs), queries(docs, 'p1'));
  assert.deepEqual(ids(await read.all('bankGuarantees', ['amount'])), ['g1', 'g3']);
  assert.deepEqual(ids(await read.all('project_insurance_policies', [])), ['i1', 'i3']);
  assert.deepEqual(ids(await read.all('insuranceLicences', [])), ['l1']);
  assert.deepEqual(ids(await read.all('vehicleManagementPuc', [])), ['c1']);
  assert.deepEqual(ids(await read.all('vehicleManagementTrips', [])), ['t1', 't2'], 'a fleet trip names a greytHR value');
  assert.deepEqual(ids(await read.all('siteAccountPayments', [])), ['m1']);
  assert.deepEqual(ids(await read.all('dailyRequisitions', [])), ['r1', 'r2', 'r4'], 'one received without its project is found by its request number, and one booked on another project is not ours');
  assert.deepEqual(ids(await read.all('employees', [])), ['n1', 'n3'], 'the category map outranks the older field');
  assert.deepEqual(ids(await read.all('greythrCurrentRoster', [])), ['n1']);
  assert.deepEqual(ids(await read.group('boqItems', [])), ['b1']);
  assert.deepEqual(ids(await read.all('departments', ['name'])), ['d1'], 'what is not about projects passes through');
});

test('long lists of numbers are asked for thirty at a time, and none is not asked at all', async () => {
  const docs = Object.fromEntries(Array.from({ length: 65 }, (_, n) => [`expenseRequests/e${n}`, { requestNo: `DEP/${n}`, projectId: 'p1' }]));
  const ask = queries(docs, 'p1');
  const read = projectReader(project({ division: { category: 'Project Division', ids: [], names: [], confirmed: false } }), reader(docs), ask);
  await read.all('dailyRequisitions', []);
  assert.deepEqual(ask.asked.filter(([, , op]) => op === 'in').map(([, , , values]) => values.length), [30, 30, 5]);
  assert.deepEqual(await read.all('employees', []), []);
  assert.deepEqual(await read.all('siteAccountPayments', []), []);
});

test('spending is Daily Requisition’s: paid and still to pay, a cancelled one in neither', () => {
  const figures = spendFigures(
    [
      row({ expense_no: 'DEP/1', status: 'Part paid', paid: 600, balance: 400, open: true, paid_on: '2026-12-05' }), row({ status: 'Paid', paid: 250, balance: 0, open: false, paid_on: '2026-11-30' }),
      row({ expense_no: 'DEP/9', status: 'Awaiting payment', paid: 0, balance: 70, open: true }), row({ expense_no: 'DEP/3', status: 'Cancelled', paid: 5, balance: 0, open: false, paid_on: '2026-12-01' }),
    ],
    new Map([['DEP/1', 'Material'], ['DEP/9', 'Labour']]),
    TODAY,
  );
  assert.deepEqual([figures.paid, figures.paidThisMonth, figures.waiting, figures.waitingCount], [850, 600, 470, 2]);
  assert.deepEqual(figures.heads.map((line) => [line.label, line.amount]), [['Material', 600], ['No head of account', 250]]);
  assert.deepEqual(figures.months, [{ month: '2026-11', paid: 250 }, { month: '2026-12', paid: 600 }]);
});

test('the head of account comes from the request, whatever project that was raised for', async () => {
  const docs = {
    'expenseRequests/e1': { requestNo: 'DEP/1', projectId: 'p1', headOfAccount: 'Material' },
    'expenseRequests/e2': { requestNo: 'DEP/2', projectId: 'p2', headOfAccount: 'Labour' },
    'expenseRequests/e3': { requestNo: 'DEP/3', projectId: 'p2', headOfAccount: 'Fuel' },
  };
  const ask = queries(docs, 'p1');
  assert.deepEqual([...(await headsOfAccount(project(), ask, ['DEP/1', 'DEP/2', 'DEP/2']))], [['DEP/1', 'Material'], ['DEP/2', 'Labour']]);
  assert.deepEqual(ask.asked.filter(([, , op]) => op === 'in').map(([, , , values]) => values), [['DEP/2']], 'only the ones not already read are asked for');
});

test('cards fill their rows: no row of the dashboard ends in a hole', () => {
  assert.deepEqual([0, 1, 4, 5, 6, 7, 8].map((count) => cardRows(count, 4)), [[], [1], [4], [3, 2], [3, 3], [4, 3], [4, 4]]);
  assert.deepEqual([4, 7, 8].map((count) => cardRows(count, 3)), [[2, 2], [3, 2, 2], [3, 3, 2]]);
  assert.deepEqual(cardsBeside(5, 3), [3, 3, 3, 2, 2]);
  for (let count = 1; count <= 8; count += 1) for (const most of [2, 3, 4]) assert.equal(cardsBeside(count, most).length, count);
});

test('folding keeps the total', () => {
  const lines = [5, 4, 3, 2, 1].map((amount) => ({ label: `L${amount}`, count: 1, amount }));
  assert.deepEqual(foldLines(lines, 3).map((line) => [line.label, line.amount, line.count]), [['L5', 5, 1], ['L4', 4, 1], ['Everything else', 6, 3]]);
  assert.equal(foldLines(lines, 5).length, 5);
});

test('guarantees: running ones only, by purpose, with what expires next', () => {
  const figures = guaranteeFigures([
    row({ kind: 'Issued', running: true, purpose: 'Performance', amount: 100, margin: 10, fd_margin: 10, expiry: '2027-01-10', days_left: 12 }),
    row({ kind: 'Issued', running: true, purpose: 'Advance', amount: 300, expiry: '2026-12-01', days_left: -28 }),
    row({ kind: 'Issued', running: false, purpose: 'Performance', amount: 999 }),
    row({ kind: 'Request', status: 'Draft', amount: 40 }),
    row({ kind: 'Request', status: 'Rejected', amount: 70 }),
  ]);
  assert.deepEqual([figures.running, figures.amount, figures.expired, figures.soon, figures.requests, figures.requested], [2, 400, 1, 1, 1, 40]);
  assert.deepEqual(figures.next, { date: '2027-01-10', days: 12, what: 'Performance' }, 'one already past is not next');
  assert.deepEqual(figures.purposes.map((line) => line.label), ['Advance', 'Performance']);
});

test('cover, licences, orders, vehicles, papers, trips and people', () => {
  const policies = policyFigures([row({ status: 'Active', sum_insured: 500, premium: 5, insured_until: '2027-06-01', days_left: 154 }), row({ status: 'Expiring', sum_insured: 100, premium: 1, insured_until: '2027-01-05', days_left: 7 }), row({ status: 'Expired', sum_insured: 900, premium: 9, days_left: -3 })]);
  assert.deepEqual([policies.inForce, policies.sumInsured, policies.expired, policies.soon, policies.next.date], [2, 600, 1, 1, '2027-01-05']);
  const licences = licenceFigures([row({ status: 'Renewal Due', needs_renewal: true, valid_until: '2027-01-20', days_left: 22 }), row({ status: 'Expired', needs_renewal: true }), row({ status: 'Closed' })]);
  assert.deepEqual([licences.inForce, licences.expired, licences.toRenew], [1, 1, 2]);
  const orders = orderFigures([row({ status: 'Issued', value: 1000, received_pct: 25, days_left: -2 }), row({ status: 'Received', value: 500, received_pct: 100 }), row({ status: 'Draft', value: 9 }), row({ status: 'Cancelled', value: 9 })]);
  assert.deepEqual(orders, { count: 2, value: 1500, received: 750, late: 1, drafts: 1 });
  const vehicles = vehicleFigures([row({ status: 'Active', type: 'Car', running: 'On Trip' }), row({ status: 'Under Maintenance', type: 'Car' }), row({ status: 'Sold', type: 'Truck' }), row({ status: 'Inactive', type: 'Bike' })]);
  assert.deepEqual([vehicles.total, vehicles.active, vehicles.maintenance, vehicles.onTrip, vehicles.types[0]], [3, 1, 1, 1, { label: 'Car', count: 2, amount: 0 }]);
  const papers = paperFigures([row({ kind: 'Insurance', status: 'Valid' }), row({ kind: 'Insurance', status: 'Missing' }), row({ kind: 'PUC', status: 'Expired' }), row({ kind: 'PUC', status: 'Renewed' }), row({ kind: 'Permit', status: 'Due soon' })]);
  assert.deepEqual(papers, { expired: 1, soon: 1, missing: 1, insured: 1, uninsured: 1 });
  assert.deepEqual([paperFigures([row({ kind: 'PUC', status: 'Valid' })], false).insured, paperFigures([], false).uninsured], [null, null], 'not allowed to see the insurance is not "none insured"');
  const credits = creditFigures([row({ kind: 'Issued', status: 'Opened', amount: 100, outstanding: 60, days_left: -2 }), row({ kind: 'Issued', status: 'Opened', amount: 50, outstanding: 50, days_left: 9, payment_due: '2027-01-07', vendor: 'Tata' }), row({ kind: 'Issued', status: 'Closed', amount: 9 }), row({ kind: 'Request', status: 'Draft', amount: 9 })]);
  assert.deepEqual([credits.running, credits.outstanding, credits.overdue, credits.overdueAmount, credits.next.what], [2, 110, 1, 60, 'Tata']);
  const trips = tripFigures([row({ date: '2026-12-02', status: 'Completed', km: 40, cost: 400 }), row({ date: '2026-12-29', status: 'Running' }), row({ date: '2026-12-03', status: 'Cancelled', km: 9 }), row({ date: '2026-11-30', status: 'Completed', km: 70 })], TODAY);
  assert.deepEqual(trips, { now: 1, month: 2, km: 40, cost: 400 });
  assert.equal(staffFigures([row({ standing: 'Working', department: 'Civil' }), row({ standing: 'Left', department: 'Civil' })]).working, 1);
});

test('people on site: the last day with a count, one register, its scopes together', () => {
  assert.deepEqual(siteLabourFigures([
    row({ register: 'Daily Progress', date: '2026-12-27', people: 90 }), row({ register: 'Daily Progress', date: '2026-12-28', people: 20 }), row({ register: 'Daily Progress', date: '2026-12-28', people: 15 }),
    row({ register: 'Site Progress', date: '2026-12-28', people: 33 }), row({ register: 'Daily Progress', date: '2026-12-29' }),
  ]), { date: '2026-12-28', people: 35 });
  assert.equal(siteLabourFigures([]), null);
});

test('project controls: open and overdue by kind, milestones apart', () => {
  const figures = controlFigures([row({ kind: 'Risk', open: true, days_left: -1 }), row({ kind: 'Risk', open: false }), row({ kind: 'NCR', open: true, days_left: 3 }), row({ kind: 'Milestone', open: true, title: 'Charging', due_date: '2027-02-01', days_left: 34 }), row({ kind: 'Milestone', open: true, days_left: -5 })]);
  assert.deepEqual(figures.kinds, [{ kind: 'Risk', open: 1, overdue: 1 }, { kind: 'NCR', open: 1, overdue: 0 }]);
  assert.deepEqual([figures.nextMilestone.what, figures.lateMilestones], ['Charging', 1]);
});

const line = (id, scope, qty, rate) => ({ id, 'Scope 1': 'Main', 'Scope 2': scope, 'BOQ SL No': id, Description: id, Unit: 'Nos', QTY: qty, 'Unit Rate': rate });

test('civil and erection: worth, done, certified and left', () => {
  const registers = {
    boqItems: [line('c1', 'Civil', 10, 1000), line('e1', 'Erection', 5, 200), line('s1', 'Supply', 1, 1)],
    entries: [{ id: 'd1', scope: 'Civil', date: '2026-12-01', status: 'Submitted', lines: [{ boqItemId: 'c1', actualQty: 4 }] }],
    targets: [], subItems: [], dprSettings: null,
    jmcEntries: [{ id: 'j1', status: 'Completed', jmcDate: '2026-12-10', items: [{ 'Scope 1': 'Main', 'Scope 2': 'Erection', scope1: 'Main', scope2: 'Erection', boqSlNo: 'e1', rate: 200, certifiedQty: 3, executedQty: 3 }] }],
  };
  const civil = executionStatus('Civil', registers, TODAY);
  assert.deepEqual([civil.lines, civil.total, civil.done, civil.left, civil.donePct, civil.agreed, civil.aheadPoints], [1, 10000, 4000, 6000, 40, 0, null]);
  const erection = executionStatus('Erection', registers, TODAY);
  assert.deepEqual([erection.total, erection.done, erection.agreed, erection.donePct], [1000, 600, 600, 60], 'what is certified is done, even with no daily report');
  assert.deepEqual(scopesTotal([civil, erection]), { total: 11000, done: 4600, left: 6400, donePct: 41.8 });
});

test('contract value: every BOQ line, headings and unpriced lines apart', () => {
  const heading = { id: 'h', 'Scope 2': 'Civil', Description: 'Foundations', 'Total Amount': 999999 };
  const { 'Unit Rate': _rate, ...unpriced } = line('c2', 'Civil', 4, 0);
  assert.deepEqual(boqWorth([line('s1', 'Supply', 10, 100), line('c1', 'Civil', 10, 1000), line('e1', 'Erection', 5, 200), line('t1', 'Testing', 1, 50), heading, unpriced]), { value: 12050, other: 50, unpriced: 1 });
  assert.deepEqual(boqWorth([]), { value: 0, other: 0, unpriced: 0 });
});

test('supply without an order is all still to do; without a BOQ there is nothing to measure', () => {
  const supply = supplyStatus({ boqItems: [line('s1', 'Supply', 10, 100)], purchaseOrders: [] });
  assert.deepEqual([supply.total, supply.ordered, supply.done, supply.left, supply.donePct], [1000, 0, 0, 1000, 0]);
  const none = supplyStatus({ boqItems: [], purchaseOrders: [] });
  assert.deepEqual([none.lines, none.total, none.donePct], [0, 0, null]);
  const ordered = supplyStatus({
    boqItems: [line('s1', 'Supply', 10, 100)],
    purchaseOrders: [{ id: 'po1', status: 'Issued', poNumber: 'PO1', items: [{ lineId: 'x', boqItemId: 's1', qty: 6, rate: 100, unit: 'Nos' }] }, { id: 'po2', status: 'Draft', items: [{ lineId: 'y', boqItemId: 's1', qty: 4, rate: 100 }] }],
  });
  assert.deepEqual([ordered.ordered, ordered.orderedPct], [600, 60], 'a draft is not an order');
});

const part = (figures) => ({ state: 'shown', figures, leftOut: 0 });

test('attention: nothing known says nothing; the urgent come first', () => {
  assert.deepEqual(attentionLines({}), []);
  assert.deepEqual(attentionLines({ guarantees: { guarantees: { state: 'closed', needs: 'x' }, credits: { state: 'closed', needs: 'x' } } }), []);
  const lines = attentionLines({
    overview: { project: { id: 'p1' }, contract: part({ ends: '2026-12-19', daysLeft: -10 }), controls: part({ kinds: [], nextMilestone: null, lateMilestones: 0 }), mappingId: 'm1' },
    guarantees: { guarantees: part({ expired: 0, soon: 1, next: { date: '2027-01-10', days: 12, what: 'Performance' } }), credits: part({ overdue: 0 }) },
    vehicles: { papers: part({ expired: 2, soon: 0, missing: 1, insured: 1, uninsured: 2 }) },
    scopes: { scopes: [{ key: 'civil', aheadPoints: -7.5, donePct: 40 }, { key: 'erection', aheadPoints: -2, donePct: 10 }], closed: [] },
  });
  assert.deepEqual(lines.map((entry) => entry.key), ['end', 'uninsured', 'bg-soon', 'papers', 'behind-civil']);
  assert.equal(lines[0].title, 'End date passed 10 days ago');
  assert.equal(lines[2].detail, 'Next: Performance, 10 Jan 2027.');
  assert.match(lines[3].title, /^1 vehicle paper/, 'the insurance is not counted twice');
  assert.equal(lines[4].href, '/project-management/civil?project=m1');
  const owed = { overview: { project: { id: 'p1' }, mappingId: null }, billing: { billing: part({ overdue: 5, retentionOverdue: 6, unraised: { count: 0, net: 0 } }) } };
  assert.deepEqual(attentionLines(owed, { bills: true, retention: false }).map((entry) => Boolean(entry.href)), [true, false], 'a link only to a page this person may open');
});

test('twelve months to today; a side not known is null and not zero', () => {
  const months = moneyMonths(null, [{ month: '2026-12', paid: 9 }, { month: '2025-12', paid: 7 }], TODAY);
  assert.deepEqual([months.length, months[0].month, months[11]], [12, '2026-01', { month: '2026-12', billed: null, received: null, spent: 9 }]);
  assert.equal(moneyMonths([], null, '2026-03-05')[0].month, '2025-04');
  assert.equal(dayText('2027-01-05'), '05 Jan 2027');
  assert.equal(dayText(null), '');
});
