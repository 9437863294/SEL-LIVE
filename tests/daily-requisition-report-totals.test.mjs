import test from 'node:test';
import assert from 'node:assert/strict';
import { addTo, emptyTotals, groupTotals, totalsOf } from '../src/lib/daily-requisition-report-totals.ts';
import { hubFigures } from '../src/lib/daily-requisition-report-hub.ts';
import { balanceOf, paidOf } from '../src/lib/requisition-progress.ts';

const ENTRIES = [
  { status: 'Pending', grossAmount: 100, netAmount: 110, departmentId: 'd1' },
  { status: 'Partially Paid', grossAmount: 200, netAmount: 200, paidAmount: 50, departmentId: 'd1' },
  { status: 'Paid', grossAmount: 300, netAmount: 300, departmentId: 'd2' },
  // Cancelled, then received again as the Pending one above.
  { status: 'Cancelled', grossAmount: 100, netAmount: 110, departmentId: 'd1' },
  { status: 'Cancelled', grossAmount: 900, netAmount: 900, departmentId: 'd3' },
];

test('a cancelled requisition is in no total, so net is what is paid plus what is due', () => {
  const totals = totalsOf(ENTRIES);
  assert.deepEqual(totals, { count: 3, gross: 600, net: 610, paid: 350, outstanding: 260, partPaid: 1 });
  assert.equal(totals.net, totals.paid + totals.outstanding);
});

test('groups leave cancelled out too, and a department with only cancelled ones is not listed', () => {
  const groups = groupTotals(ENTRIES, (e) => e.departmentId, (key) => key.toUpperCase());
  assert.deepEqual(groups.map((g) => [g.name, g.count, g.net]), [['D1', 2, 310], ['D2', 1, 300]]);
  const totals = totalsOf(ENTRIES);
  assert.equal(groups.reduce((sum, g) => sum + g.net, 0), totals.net, 'the groups add up to the total');
});

test('a report’s total is the Reports hub’s total', () => {
  const totals = totalsOf(ENTRIES);
  const hub = hubFigures(
    ENTRIES.map((e) => ({
      dateKey: '2026-11-02', status: e.status, gross: e.grossAmount, net: e.netAmount, paid: paidOf(e), balance: balanceOf(e),
      igst: 0, cgst: 0, sgst: 0, tds: 0, retention: 0, other: 0, departmentId: e.departmentId, projectId: '', party: '', stage: null,
    })),
    { todayKey: '2026-11-06', range: { from: '', to: '' }, stages: [] },
  ).totals;
  assert.deepEqual([hub.count, hub.net, hub.paid, hub.outstanding], [totals.count, totals.net, totals.paid, totals.outstanding]);
});

test('addTo still counts a cancelled one, for a row about that status', () => {
  assert.equal(addTo(emptyTotals(), ENTRIES[3]).net, 110);
});
