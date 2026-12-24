import test from 'node:test';
import assert from 'node:assert/strict';
import { compareBaselines, readBaseline } from '../src/lib/project-control-baseline.ts';
import { buildEvmFigures } from '../src/lib/project-control-earned-value.ts';
import {
  actualCostSheet,
  baselineListSheet,
  baselineSheets,
  comparisonSheet,
  earnedValueSheets,
  exportFileName,
  savedMonthsSheet,
} from '../src/lib/project-control-export.ts';
import { buildWorkbookBuffer } from '../src/lib/report-excel.ts';

const plan = (id, overrides = {}) =>
  readBaseline(id, {
    label: 'Approved plan B0',
    type: 'B0',
    status: 'Approved',
    approvedOn: '2026-04-02',
    lines: [
      { controlAccountId: 'civil|foundation', scope: 'Civil', category: 'Foundation', lane: 'civil', budgetValue: 750, plannedStartDate: '2026-04-01', plannedEndDate: '2026-05-31', curveShape: 'manual', manualCurve: { '2026-05': 100, '2026-04': 40 } },
      { controlAccountId: 'old', budgetValue: 250, plannedStartDate: '', plannedEndDate: '', curveShape: 'linear' },
    ],
    ...overrides,
  });

test('a file name keeps no character Windows refuses', () => {
  assert.equal(exportFileName('Baseline', 'B0 / 765 kV: "north"', ''), 'Baseline - B0 765 kV north.xlsx');
});

test('a baseline’s sheets carry real dates, shares of the budget and the plan by month', () => {
  const [lines, months] = baselineSheets(plan('b0'));
  assert.equal(lines.rows[0].start.toISOString(), '2026-04-01T00:00:00.000Z');
  assert.equal(lines.rows[0].share, 75);
  assert.equal(lines.rows[0].months, 'Apr 2026 40%, May 2026 100%');
  assert.equal(lines.rows[1].scope, 'old', 'a line without names is still told apart');
  assert.equal(lines.rows[1].start, '');
  assert.equal(months.rows.at(-1).pct, 75, 'the line without dates is in the budget and not in the plan');
  assert.equal(baselineListSheet([plan('b0')]).rows[0].budget, 1000);
});

test('a comparison leaves a side empty where the line is not on it', () => {
  const after = plan('b1', { lines: [] });
  const sheet = comparisonSheet('B0', 'B1', compareBaselines(plan('b0'), after));
  assert.equal(sheet.rows[0].toBudget, '');
  assert.equal(sheet.rows[0].budgetChange, -750);
  assert.equal(sheet.rows[0].change, 'Taken out');
});

test('a figure that cannot be worked out is an empty cell with its reason, never a zero', async () => {
  const position = {
    source: 'today',
    asOfDate: '2026-05-01',
    costPeriod: '2026-05',
    bac: 1000,
    pv: 300,
    ev: 200,
    acReason: 'No actual cost recorded for this project.',
    cost: { byLane: {} },
    lanes: [{ lane: 'civil', bac: 1000, pv: 300, ev: 200, verifiedEv: 200 }],
    startDate: '2026-04-01',
    endDate: '2026-05-31',
  };
  const sheets = earnedValueSheets({
    position,
    figures: buildEvmFigures(position),
    lines: [],
    curve: [{ id: '2026-05-01', time: 0, planned: 300, earned: 200, isToday: true }],
  });
  assert.deepEqual(sheets.map((sheet) => sheet.name), ['Figures', 'By scope', 'Over time']);
  const cpi = sheets[0].rows.find((row) => row.short === 'CPI');
  assert.equal(cpi.value, '');
  assert.equal(cpi.reason, 'No actual cost recorded for this project.');
  assert.equal(sheets[1].rows[0].ac, '');
  assert.equal(sheets[2].rows[0].saved, 'Today');

  // Late in the evening here is already the same day here, whatever day it is in Greenwich.
  const recorded = new Date(2026, 5, 3, 23, 30);
  const costs = actualCostSheet([
    { id: 'x', periodKey: '2026-05', lane: 'civil', amount: 5, note: '', revision: 1, updatedAt: { toDate: () => recorded } },
  ]);
  assert.equal(costs.rows[0].on.toISOString(), '2026-06-03T00:00:00.000Z');
  const months = savedMonthsSheet([
    { id: '2026-05', periodKey: '2026-05', asOfDate: '2026-05-31', baselineId: 'b0', baselineLabel: 'B0', valueBasis: 'budget', bac: 1000, pv: 300, ev: 200, verifiedEv: 180, lanes: [], revision: 1, spi: 0.6 },
  ]);
  assert.equal(months.rows[0].cost, '', 'no cost is not a cost of zero');
  assert.equal(months.rows[0].on, '');
  const file = await buildWorkbookBuffer([...sheets, months, costs, baselineListSheet([plan('b0')]), ...baselineSheets(plan('b0'))]);
  assert.ok(file.byteLength > 5000, 'the workbook opens with every sheet in it');
});
