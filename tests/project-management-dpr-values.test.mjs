import assert from 'node:assert/strict';
import test from 'node:test';

const {
  buildDprRateLookup,
  buildDprValueToDate,
  buildDprValueTrend,
  dprPeriodRowValue,
  dprPeriodValuesByScope,
  summariseDprPeriodValues,
  dprLineValue,
  dprPlannedValue,
  dprRateOf,
  dprSheetValue,
  dprSheetsValue,
  dprUnpricedText,
  dprValuePct,
  formatDprRate,
  formatDprValue,
  formatDprValueCompact,
} = await import('../src/lib/project-management-dpr-values.ts');

const rates = buildDprRateLookup([
  { id: 'pcc', rate: 5000 },
  { id: 'exc', rate: 250.5 },
  { id: 'free', rate: 0 },
  { id: 'none' },
  { id: 'text', rate: '1,200' },
]);

test('only a rate above zero counts as a rate', () => {
  assert.equal(dprRateOf(rates, 'pcc'), 5000);
  assert.equal(dprRateOf(rates, 'free'), null);
  assert.equal(dprRateOf(rates, 'none'), null);
  assert.equal(dprRateOf(rates, 'missing'), null);
  assert.equal(dprRateOf(rates, ''), null);
  // Rates read from a register may be typed text; dprNumber reads "1,200".
  assert.equal(dprRateOf(rates, 'text'), 1200);
});

test('a line is worth quantity × rate, or nothing without a rate', () => {
  assert.equal(dprLineValue(rates, 'pcc', 2.5), 12500);
  assert.equal(dprLineValue(rates, 'exc', '10'), 2505);
  assert.equal(dprLineValue(rates, 'pcc', ''), 0);
  assert.equal(dprLineValue(rates, 'free', 10), null);
});

test('a projection record is valued line by line; unpriced lines are counted, not guessed', () => {
  const total = dprPlannedValue(
    [
      { boqItemId: 'pcc', plannedQty: 30 },
      { boqItemId: 'exc', plannedQty: 100 },
      { boqItemId: 'none', plannedQty: 4 },
    ],
    rates,
  );
  assert.deepEqual(total, { value: 150000 + 25050, priced: 2, unpriced: 1 });
  assert.deepEqual(dprPlannedValue([], rates), { value: 0, priced: 0, unpriced: 0 });
});

test('a sheet is valued from its plan snapshot and its actuals', () => {
  const value = dprSheetValue(
    [
      { boqItemId: 'pcc', plannedQty: 1, actualQty: 1.5 },
      { boqItemId: 'exc', plannedQty: 4, actualQty: 2 },
      // The same line at a second location counts again.
      { boqItemId: 'exc', plannedQty: 0, actualQty: 1 },
      // A draft line with its Actual left empty adds to planned only.
      { boqItemId: 'pcc', plannedQty: 2, actualQty: 0, actualEntered: false },
      { boqItemId: 'none', plannedQty: 3, actualQty: 3 },
    ],
    rates,
  );
  assert.equal(value.planned, 5000 + 1002 + 0 + 10000);
  assert.equal(value.actual, 7500 + 501 + 250.5);
  assert.equal(value.priced, 4);
  assert.equal(value.unpriced, 1);
  assert.deepEqual(dprSheetValue(undefined, rates), { planned: 0, actual: 0, priced: 0, unpriced: 0 });
});

test('sheets add up', () => {
  const total = dprSheetsValue(
    [
      { lines: [{ boqItemId: 'pcc', plannedQty: 1, actualQty: 1 }] },
      { lines: [{ boqItemId: 'none', plannedQty: 1, actualQty: 1 }] },
      { lines: undefined },
    ],
    rates,
  );
  assert.deepEqual(total, { planned: 5000, actual: 5000, priced: 1, unpriced: 1 });
});

test('a share of plan needs something planned', () => {
  assert.equal(dprValuePct(50, 200), 25);
  assert.equal(dprValuePct(50, 0), null);
});

test('values show in whole rupees with Indian grouping, compact on a tile', () => {
  assert.equal(formatDprValue(175050.75), '₹1,75,051');
  assert.equal(formatDprValue(0), '₹0');
  assert.equal(formatDprValue(null), '—');
  assert.equal(formatDprValueCompact(12430000), '₹1.24 Cr');
  assert.equal(formatDprValueCompact(7625000), '₹76.25 L');
  assert.equal(formatDprValueCompact(85430), '₹85,430');
  assert.equal(formatDprValueCompact(null), '—');
  assert.equal(formatDprRate(250.5), '₹250.50');
  assert.equal(formatDprRate(5000), '₹5,000');
  assert.equal(formatDprRate(null), '—');
  assert.equal(formatDprRate(0), '—');
});

test('the unpriced note names how many lines are left out', () => {
  assert.equal(dprUnpricedText(0), '');
  assert.equal(dprUnpricedText(1), '1 line has no rate');
  assert.equal(dprUnpricedText(3), '3 lines have no rate');
});

/* ── Reports ─────────────────────────────────────────────────────────────────────────────────── */

const row = (over = {}) => ({
  id: 'pcc',
  plannedQty: 10,
  actualQty: 8,
  cumulativeQty: 40,
  boqQty: 100,
  balanceQty: 60,
  ...over,
});

test('a report row in money: every figure × the rate, or all null without one', () => {
  assert.deepEqual(dprPeriodRowValue(row(), rates), {
    rate: 5000,
    planned: 50000,
    actual: 40000,
    toDate: 200000,
    boq: 500000,
    balance: 300000,
  });
  const unpriced = dprPeriodRowValue(row({ id: 'none' }), rates);
  assert.equal(unpriced.rate, null);
  assert.equal(unpriced.actual, null);
});

test('the period summary values priced lines and counts the rest', () => {
  const summary = summariseDprPeriodValues(
    [row(), row({ id: 'exc', plannedQty: 100, actualQty: 120, cumulativeQty: 120, boqQty: 400, balanceQty: 280 }), row({ id: 'none' })],
    rates,
  );
  assert.equal(summary.planned, 50000 + 25050);
  assert.equal(summary.actual, 40000 + 30060);
  assert.equal(summary.toDate, 200000 + 30060);
  assert.equal(summary.boq, 500000 + 100200);
  assert.equal(summary.priced, 2);
  assert.equal(summary.unpriced, 1);
  assert.equal(Math.round(summary.achievementPct * 100) / 100, Math.round(((70060 / 75050) * 100) * 100) / 100);
  assert.equal(summariseDprPeriodValues([], rates).achievementPct, null);
  assert.equal(summariseDprPeriodValues([], rates).progressPct, null);
});

test('values by scope follow the fixed scope order and skip scopes with no lines', () => {
  const scopeOf = (id) => ({ pcc: 'Civil', exc: 'Supply', none: 'Supply' })[id];
  const byScope = dprPeriodValuesByScope([row({ id: 'exc' }), row(), row({ id: 'none' })], rates, scopeOf);
  assert.deepEqual(byScope.map((entry) => [entry.scope, entry.lines, entry.priced, entry.unpriced]), [
    ['Civil', 1, 1, 0],
    ['Supply', 2, 1, 1],
  ]);
});

test('the value trend adds planned and submitted value per bucket, with running totals', () => {
  // 10 a day planned on pcc through the week; an unpriced line is counted, not valued.
  const plan = {
    qtyInRange: (id, range) => {
      if (id !== 'pcc' && id !== 'none') return 0;
      const days = (Date.parse(range.endDate) - Date.parse(range.startDate)) / 86400000 + 1;
      return 10 * days;
    },
  };
  const entries = [
    { id: 'Civil-2026-11-16', scope: 'Civil', date: '2026-11-16', status: 'Submitted', lines: [{ boqItemId: 'pcc', actualQty: 12 }] },
    { id: 'Civil-2026-11-17', scope: 'Civil', date: '2026-11-17', status: 'Draft', lines: [{ boqItemId: 'pcc', actualQty: 99 }] },
  ];
  const trend = buildDprValueTrend({
    items: [{ id: 'pcc', scope: 'Civil', rate: 5000 }, { id: 'none', scope: 'Civil' }, { id: 'exc', scope: 'Supply', rate: 250.5 }],
    entries,
    plan,
    range: { startDate: '2026-11-16', endDate: '2026-11-17' },
    periodType: 'Day',
  });
  assert.deepEqual(trend.points.map((point) => [point.bucketStart, point.plannedValue, point.actualValue, point.cumulativeActualValue]), [
    ['2026-11-16', 50000, 60000, 60000],
    ['2026-11-17', 50000, 0, 60000],
  ]);
  assert.equal(trend.plannedValue, 100000);
  assert.equal(trend.actualValue, 60000);
  assert.equal(trend.priced, 1);
  assert.equal(trend.unpriced, 1);
  assert.deepEqual(buildDprValueTrend({ items: [], entries: [], plan, range: { startDate: 'x', endDate: 'y' }, periodType: 'Day' }).points, []);
});

test('value to date stops each scope at its last recording day, and says when scopes differ', async () => {
  const { sanitizeDprSettings } = await import('../src/lib/project-management-dpr-plan.ts');
  // 1 a day on every day; Civil daily, Supply weekly on Saturday (14 Nov). Wednesday 18 Nov.
  const plan = { qtyInRange: (id, range) => (Date.parse(range.endDate) - Date.parse(range.startDate)) / 86400000 + 1 };
  const settings = sanitizeDprSettings({ weeklyOff: [], recordingSchedule: { Supply: { frequency: 'weekly', weekdays: [6] } } });
  const items = [{ id: 'pcc', scope: 'Civil', rate: 100 }, { id: 'steel', scope: 'Supply', rate: 1000 }, { id: 'none', scope: 'Civil' }];
  const entries = [{ id: 'Supply-2026-11-14', scope: 'Supply', date: '2026-11-14', status: 'Submitted', lines: [{ boqItemId: 'steel', actualQty: 14 }] }];
  const range = { startDate: '2026-11-01', endDate: '2026-11-30' };
  const reading = buildDprValueToDate({ items, entries, plan, range, settings, today: '2026-11-18' });
  // Civil to the 18th (18 × 100) + Supply to the 14th (14 × 1000); the unpriced line is left out.
  assert.equal(reading.plannedValue, 1800 + 14000);
  assert.equal(reading.actualValue, 14000);
  assert.equal(reading.mixed, true);
  assert.equal(reading.asOf, '2026-11-18');
  const supplyOnly = buildDprValueToDate({ items, entries, plan, range, scope: 'Supply', settings, today: '2026-11-18' });
  assert.deepEqual(supplyOnly, { asOf: '2026-11-14', mixed: false, plannedValue: 14000, actualValue: 14000 });
});

/* ── The price, and the BOQ register's values (the user, 2026-12-08) ── */

const { readDprBoqRate, sanitizeDprSettings, defaultDprSettings } = await import('../src/lib/project-management-dpr-plan.ts');
const { buildDprNodeValues, sumDprNodeValues } = await import('../src/lib/project-management-dpr-values.ts');
const { buildDprBreakdown } = await import('../src/lib/project-management-dpr-breakdown.ts');

test("the price is the BOQ Unit Rate (BOQ › Costing's) by default, or the Budget Price — never the other in its place", () => {
  assert.equal(defaultDprSettings().rateBasis, 'unitRate');
  assert.equal(sanitizeDprSettings({ rateBasis: 'budgetPrice' }).rateBasis, 'budgetPrice');
  assert.equal(sanitizeDprSettings({ rateBasis: 'other' }).rateBasis, 'unitRate');
  // The line the user saw: a Unit Rate, and a Budget Price stored blank or 0 — once read as no rate.
  const line = { 'Unit Rate': '1,250.50', 'Budget Price': 0 };
  assert.equal(readDprBoqRate(line, 'unitRate'), 1250.5);
  assert.equal(readDprBoqRate({ 'Unit Rate': 480, 'Budget Price': '' }, 'unitRate'), 480);
  assert.equal(readDprBoqRate({ 'Unit Rate': '₹ 2,000' }, 'unitRate'), 2000);
  assert.equal(readDprBoqRate({ Rate: 75 }, 'unitRate'), 75);
  // On Budget Price, only the Budget Price prices a line.
  assert.equal(readDprBoqRate(line, 'budgetPrice'), 0);
  assert.equal(readDprBoqRate({ 'Unit Rate': 100, 'Budget Price': '90' }, 'budgetPrice'), 90);
  assert.equal(readDprBoqRate({ 'Unit Rate': 'n/a' }, 'unitRate'), 0);
});

test('the BOQ register in money: each line its quantities × rate, a broken-down line its sub-items added up, a line with no rate counted', () => {
  const lines = [
    { id: 'exc', boqSlNo: '1', description: 'Excavation', unit: 'Cum', boqQty: 500, rate: 250, scope: 'Civil' },
    { id: 'lot', boqSlNo: '2', description: 'Earthing lot', unit: 'LOT', boqQty: 1, rate: 100000, scope: 'Civil' },
    { id: 'free', boqSlNo: '3', description: 'Unpriced', unit: 'Nos', boqQty: 10, rate: 0, scope: 'Civil' },
  ];
  const subs = [
    { id: 'pit', boqItemId: 'lot', parentId: 'lot', slNo: '2.1', description: 'Pits', unit: 'Nos', qty: 10, weightPct: 60, order: 0 },
    { id: 'strip', boqItemId: 'lot', parentId: 'lot', slNo: '2.2', description: 'Strip', unit: 'Rmt', qty: 200, weightPct: 40, order: 1 },
  ];
  const breakdown = buildDprBreakdown(lines, subs);
  const done = { exc: 40, pit: 5, strip: 50, free: 4 };
  const projected = { exc: 100, pit: 10, strip: 0, free: 10 };
  const values = buildDprNodeValues({ breakdown, done: (id) => done[id] ?? 0, projected: (id) => projected[id] ?? 0 });

  assert.deepEqual(values.get('exc'), { rate: 250, boq: 125000, projected: 25000, done: 10000, balance: 115000, unpriced: 0 });
  // Pits carry 60% of the lot: ₹6,000 each; strip 40% over 200 m: ₹200 a metre.
  const pit = values.get('pit');
  assert.deepEqual([pit.rate, pit.boq, pit.projected, pit.done], [6000, 60000, 60000, 30000]);
  // The lot is its parts added up — 60,000 + 40,000 — whatever units they are in.
  const lot = values.get('lot');
  assert.deepEqual([lot.rate, lot.boq, lot.projected, lot.done, lot.balance], [100000, 100000, 60000, 40000, 60000]);
  // No rate: no value, counted.
  assert.deepEqual(values.get('free'), { rate: null, boq: null, projected: null, done: null, balance: null, unpriced: 1 });

  const total = sumDprNodeValues(breakdown.leaves, values);
  assert.deepEqual(total, { boq: 225000, projected: 85000, done: 50000, balance: 175000, priced: 3, unpriced: 1 });
});

test("a projection record's actual value: work done × the same rates its planned value uses; unpriced lines counted", async () => {
  const { dprDoneValue } = await import('../src/lib/project-management-dpr-values.ts');
  const done = { pcc: 12, exc: 40, none: 3 };
  const total = dprDoneValue(
    [{ boqItemId: 'pcc' }, { boqItemId: 'exc' }, { boqItemId: 'none' }],
    rates,
    (id) => done[id] ?? 0,
  );
  assert.deepEqual(total, { value: 12 * 5000 + 40 * 250.5, priced: 2, unpriced: 1 });
  // Nothing done yet is worth 0, still priced — it is not "no rate".
  assert.deepEqual(dprDoneValue([{ boqItemId: 'pcc' }], rates, () => 0), { value: 0, priced: 1, unpriced: 0 });
});

test('a BOQ row is a heading only with no unit, quantity or price in any column; a 0-quantity line with a unit or rate is a line', async () => {
  const { isDprBoqHeading, dprBoqRowsInUse } = await import('../src/lib/project-management-dpr-plan.ts');
  // Captions.
  assert.equal(isDprBoqHeading({ Description: 'Earthwork in excavation', QTY: '' }), true);
  assert.equal(isDprBoqHeading({ Description: 'Earthwork', QTY: 0, Unit: '  ' }), true);
  assert.equal(isDprBoqHeading({ Description: 'Earthwork', QTY: '0', 'Unit Rate': 0, 'Budget Price': '' }), true);
  // 0 quantity, but a unit — under any of the columns the register reads it from.
  assert.equal(isDprBoqHeading({ Description: 'Extra excavation', QTY: 0, Unit: 'Cum' }), false);
  assert.equal(isDprBoqHeading({ Description: 'Extra excavation', QTY: 0, UNIT: 'Cum' }), false);
  assert.equal(isDprBoqHeading({ Description: 'Extra excavation', QTY: 0, Units: 'Nos' }), false);
  // 0 quantity and no unit, but a price.
  assert.equal(isDprBoqHeading({ Description: 'Dewatering', QTY: 0, 'Unit Rate': '1,500' }), false);
  assert.equal(isDprBoqHeading({ Description: 'Dewatering', 'Budget Price': 900 }), false);
  // A quantity under another column, or typed as text.
  assert.equal(isDprBoqHeading({ Description: 'PCC', Quantity: 12 }), false);
  assert.equal(isDprBoqHeading({ Description: 'PCC', QTY: '1,250.5' }), false);

  // Anything hanging from a row keeps it a line.
  const used = dprBoqRowsInUse({
    targets: [{ boqItemId: 'h1' }, { boqItemId: '' }],
    entries: [{ lines: [{ boqItemId: 'h2' }, { boqItemId: null }] }, { lines: null }, {}],
    subItems: [{ boqItemId: 'h3' }],
  });
  assert.deepEqual([...used].sort(), ['h1', 'h2', 'h3']);
  assert.equal(dprBoqRowsInUse({ targets: [], entries: [] }).size, 0);
});
