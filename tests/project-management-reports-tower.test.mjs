import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateProjectControlTower } from '../src/lib/project-management-dashboard.ts';
import {
  buildTowerReport,
  inWords,
  towerDate,
  towerRegisterNames,
  towerReportRows,
  towerValueText,
} from '../src/lib/project-management-reports-tower.ts';

const EMPTY = {
  boqItems: [], indents: [], rfqs: [], purchaseOrders: [], mdlDrawings: [], manufacturingClearances: [],
  inspections: [], mdccRecords: [], dispatchInstructions: [], grns: [], mvacRecords: [], workOrders: [],
  jmcEntries: [], subcontractorBills: [], workPackages: [],
};
const FULL = {
  ...EMPTY,
  today: new Date(2026, 7, 16),
  leadTimeDays: 30,
  projectEndDate: '2026-08-31',
  boqItems: [
    { id: 'boq-1', QTY: 10, 'Budget Price': 1000, surveyedQty: 10, requiredAtSiteDate: '2026-08-20' },
    { id: 'boq-2', QTY: 5, 'Budget Price': 2000 },
  ],
  indents: [{ id: 'i-1', status: 'Approved', items: [{ boqItemId: 'boq-1', requestedQty: 10 }] }],
  purchaseOrders: [{ id: 'po-1', status: 'Issued', totalAmount: 8000, endDate: '2026-12-31', items: [{ boqItemId: 'boq-1', qty: 10 }] }],
  mdlDrawings: [{ id: 'd-1', status: 'Approved' }, { id: 'd-2', status: 'In Progress', plannedEndDate: '2026-08-01' }],
  inspections: [{ id: 'boq-1', status: 'Requested', requestedDate: '2026-07-01' }],
};
const of = (report, section, key) => report.figures[section].find((figure) => figure.key === key);
/** What the hook does: the registers named are not read, so the sums run without them. */
const without = (...names) =>
  buildTowerReport(
    calculateProjectControlTower({ ...FULL, ...Object.fromEntries(names.map((name) => [name, []])) }),
    names,
  );

test('a complete report gives every figure and names nothing unread', () => {
  const report = buildTowerReport(calculateProjectControlTower(FULL));
  assert.deepEqual(report.unread, []);
  assert.equal(of(report, 'cost', 'boqValue').value, 20000);
  assert.equal(of(report, 'cost', 'committedPct').value, 40);
  assert.equal(of(report, 'cost', 'balance').label, 'Still to commit');
  assert.equal(of(report, 'cost', 'balance').value, 12000);
  assert.equal(of(report, 'engineering', 'drawingsApprovedPct').value, 50);
  assert.equal(of(report, 'engineering', 'drawingsOverdue').tone, 'warning');
  assert.equal(of(report, 'schedule', 'completion').value, 15);
  assert.equal(of(report, 'schedule', 'completion').note, 'Planned for 31 Aug 2026');
  assert.ok(towerReportRows(report).every((row) => row.text !== 'Not loaded'));
});

test('a figure whose register was not read has no value, never 0', () => {
  const report = without('purchaseOrders');
  for (const key of ['poValue', 'committed', 'committedPct', 'balance']) {
    const figure = of(report, 'cost', key);
    assert.equal(figure.value, null, key);
    assert.deepEqual(figure.missing, ['purchaseOrders'], key);
    assert.equal(towerValueText(figure), 'Not loaded', key);
  }
  // What does not depend on it still stands.
  assert.equal(of(report, 'cost', 'boqValue').value, 20000);
  assert.equal(of(report, 'procurement', 'openIndents').value, 1);
  // Overall progress is an average over every scope, so one unread scope makes it unknown.
  assert.equal(of(report, 'schedule', 'overall').value, null);
  assert.equal(report.scopes.find((scope) => scope.scope === 'supply').status, 'Not known');
  assert.equal(report.scopes.find((scope) => scope.scope === 'engineering').value, 50);
});

test('an unread register raises no false alarm, and the list says it is incomplete', () => {
  const keys = (report) => report.attention.map((item) => item.key);
  assert.ok(!keys(without('boqItems')).includes('boq-empty'));
  // Fully indented in FULL: only the missing indents could make this line look late.
  assert.ok(!keys(without('indents')).includes('late-requirements'));
  assert.ok(!keys(without('indents')).includes('quantity-mismatch'));
  assert.deepEqual(without('indents').unreadFor.attention, ['indents']);
  // An alert drawn from a register that was read stays.
  assert.ok(keys(without('indents')).includes('overdue-drawings'));
});

test('an empty project is not an unread one', () => {
  const report = buildTowerReport(calculateProjectControlTower({ ...EMPTY, today: FULL.today }));
  assert.ok(report.attention.some((item) => item.key === 'boq-empty'));
  assert.equal(of(report, 'cost', 'boqValue').value, 0);
  assert.equal(of(report, 'cost', 'committedPct').value, null);
  assert.equal(towerValueText(of(report, 'cost', 'committedPct')), '—');
  assert.equal(of(report, 'engineering', 'drawingsApprovedPct').value, null);
  assert.equal(of(report, 'schedule', 'completion').note, 'No completion date on the project');
});

test('lists that were only partly checked say so in Excel and print', () => {
  const rows = (report, section) => towerReportRows(report).filter((row) => row.section === section);
  const waiting = rows(without('inspections'), 'Waiting too long');
  assert.deepEqual(waiting.map((row) => [row.figure, row.text]), [['Not fully checked', 'Not loaded']]);
  // The drawing list has no waiting state of its own, so not reading it leaves that list complete.
  const complete = rows(without('mdlDrawings'), 'Waiting too long');
  assert.deepEqual(complete.map((row) => row.figure), ['Inspections awaiting visit']);
});

test('values read the way they are written', () => {
  const money = (value) => ({ value, unit: '₹', missing: [] });
  assert.equal(towerValueText(money(14900000)), '₹1,49,00,000');
  assert.equal(towerValueText(money(14900000), { short: true }), '₹1.49 Cr');
  assert.equal(towerValueText(money(-14900000), { short: true }), '-₹1.49 Cr');
  assert.equal(towerValueText(money(850000), { short: true }), '₹8,50,000');
  assert.equal(towerValueText({ value: 62.5, unit: '%', missing: [] }), '62.5%');
  assert.equal(towerValueText({ value: 1, unit: 'days', missing: [] }), '1 day');
  assert.equal(towerDate('2027-03-31'), '31 Mar 2027');
  assert.equal(towerDate(undefined), '');
  assert.equal(inWords(['A', 'B', 'C']), 'A, B and C');
  assert.equal(towerRegisterNames(['inspections', 'grns']), 'Inspections and GRN');
});
