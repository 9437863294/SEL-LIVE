import test from 'node:test';
import assert from 'node:assert/strict';
import {
  actualCostId,
  costMonthChanges,
  costMonthInput,
  costRows,
  costToDate,
  missingCostPeriods,
  parseAmount,
  readActualCost,
  sortActualCosts,
  suggestCostPeriod,
  validateCostMonth,
} from '../src/lib/project-control-cost.ts';
import {
  EVM_FIGURE_KEYS,
  NO_EARNED_LINE_FILTERS,
  buildEvmCurve,
  buildEvmFigures,
  buildEvmSnapshot,
  canSnapshotPeriod,
  computeEarnedValue,
  describeEvmFigure,
  earnedLineRows,
  evmCautions,
  evmVerdicts,
  expectedRiskCost,
  laneEvmFigures,
  needsSnapshot,
  positionFromSnapshot,
  positionPlanned,
  positionToday,
  positionUnread,
  readAsOf,
  readEvmSnapshot,
  riskNote,
  savedMonthRows,
  snapshotPeriods,
} from '../src/lib/project-control-earned-value.ts';
import {
  DEFAULT_PROJECT_CONTROL_SETTINGS,
  validateProjectControlSettings,
} from '../src/lib/project-control-settings.ts';

const TODAY = '2026-07-01';

const cost = (periodKey, lane, amount, overrides = {}) => ({
  id: actualCostId(periodKey, lane),
  periodKey,
  lane,
  amount,
  note: '',
  revision: 1,
  ...overrides,
});

const line = (key, budgetValue, overrides = {}) => ({
  controlAccountId: key,
  label: key,
  lane: 'civil',
  budgetValue,
  plannedStartDate: '2026-04-01',
  plannedEndDate: '2026-09-30',
  curveShape: 'linear',
  ...overrides,
});

const baseline = (lines, overrides = {}) => ({
  id: 'b0',
  label: 'Approved plan B0',
  valueBasis: 'budget',
  lines,
  ...overrides,
});

const group = (key, lane = 'civil', overrides = {}) => ({
  key,
  label: key,
  scope: lane,
  category: key,
  lane,
  isLaneAssumed: false,
  itemIds: ['i'],
  value: { budget: 1000, contract: 1200 },
  unpriced: { budget: 0, contract: 0 },
  startDate: '',
  endDate: '',
  ...overrides,
});

const measurement = (entries) => ({
  groups: entries.map(([entry]) => entry),
  progress: new Map(entries.map(([entry, progress]) => [entry.key, { uncertified: 0, source: 'jmc', ...progress }])),
});

const earnedOf = (lines, entries, date = TODAY) => computeEarnedValue(baseline(lines), measurement(entries), date);

/* ── Cost ───────────────────────────────────────────────────────────────────────────────────── */

test('cost adds up to a month, and a month nobody entered is not a cost of zero', () => {
  const costs = [cost('2026-04', 'civil', 100), cost('2026-05', 'supply', 50.5), cost('2026-07', 'civil', 25)];
  assert.deepEqual(costToDate(costs, '2026-05'), {
    amount: 150.5,
    byLane: { civil: 100, supply: 50.5 },
    firstPeriod: '2026-04',
    lastPeriod: '2026-05',
  });
  assert.equal(costToDate(costs, '2026-03').amount, undefined);
  assert.equal('erection' in costToDate(costs, '2026-07').byLane, false);
  assert.deepEqual(missingCostPeriods(costs, '2026-07'), ['2026-06']);
  assert.deepEqual(missingCostPeriods([], '2026-07'), []);
});

test('a recorded zero is a figure', () => {
  assert.equal(costToDate([cost('2026-04', 'civil', 0)], '2026-04').amount, 0);
});

test('amounts are read as people type them', () => {
  assert.equal(parseAmount(' ₹12,50,000.50 '), 1250000.5);
  assert.equal(parseAmount('0'), 0);
  assert.equal(parseAmount('  '), null);
  assert.ok(Number.isNaN(parseAmount('12 lakh')));
  assert.ok(Number.isNaN(parseAmount('-5')));
  assert.ok(Number.isNaN(parseAmount('1.234')));
  // Halfway through typing 12.50, and .5 as people write it.
  assert.equal(parseAmount('12.'), 12);
  assert.equal(parseAmount('.5'), 0.5);
  assert.ok(Number.isNaN(parseAmount('.')));
});

test('a month is checked before it is saved', () => {
  const blank = costMonthInput([], '2026-06');
  assert.equal(validateCostMonth(blank, [], TODAY).lanes, 'Enter the cost of at least one scope.');
  assert.match(validateCostMonth(costMonthInput([], '2026-08'), [], TODAY).periodKey, /has not started/);
  assert.match(validateCostMonth(costMonthInput([], ''), [], TODAY).periodKey, /Choose the month/);
  assert.match(validateCostMonth(costMonthInput([], '0202-06'), [], TODAY).periodKey, /Check the year/);
  const wrong = { ...blank, lanes: { ...blank.lanes, supply: { amount: 'x', note: '' }, civil: { amount: '', note: 'Why' } } };
  assert.deepEqual(Object.keys(validateCostMonth(wrong, [], TODAY)).sort(), ['civil', 'supply']);
  const good = { ...blank, lanes: { ...blank.lanes, supply: { amount: '5,000', note: ' RA 3 ' } } };
  assert.deepEqual(validateCostMonth(good, [], TODAY), {});
  assert.deepEqual(costMonthChanges(good, []), [{ lane: 'supply', amount: 5000, note: 'RA 3' }]);
});

test('saving a month writes only what differs, and clearing an amount takes it away', () => {
  const costs = [cost('2026-06', 'supply', 5000, { note: 'RA 3' }), cost('2026-06', 'civil', 10)];
  const input = costMonthInput(costs, '2026-06');
  assert.deepEqual(input.lanes.supply, { amount: '5,000', note: 'RA 3' });
  assert.deepEqual(costMonthChanges(input, costs), []);
  assert.match(validateCostMonth(input, costs, TODAY).lanes, /Nothing here differs/);
  input.lanes.civil.amount = '';
  input.lanes.erection.amount = '7';
  assert.deepEqual(costMonthChanges(input, costs), [
    { lane: 'civil', amount: null, note: '' },
    { lane: 'erection', amount: 7, note: '' },
  ]);
});

test('stored costs read back, and a document that is not one is dropped', () => {
  const read = readActualCost('2026-06_civil', { periodKey: '2026-06', lane: 'civil', amount: 10, revision: 2, updatedByName: 'A Kumar' });
  assert.equal(read.amount, 10);
  assert.equal(read.updatedByName, 'A Kumar');
  assert.equal(readActualCost('x', { periodKey: '2026-06', lane: 'other', amount: 10 }), null);
  assert.equal(readActualCost('x', { periodKey: '2026-06', lane: 'civil' }), null);
  assert.deepEqual(
    sortActualCosts([cost('2026-05', 'civil', 1), cost('2026-06', 'erection', 1), cost('2026-06', 'supply', 1)]).map((entry) => entry.id),
    ['2026-06_supply', '2026-06_erection', '2026-05_civil'],
  );
});

/* ── Earned value ───────────────────────────────────────────────────────────────────────────── */

test('a line earns its approved budget times the share of its group that is done', () => {
  const earned = earnedOf([line('a', 1000), line('b', 3000, { lane: 'supply' })], [
    [group('a'), { earned: 0.5, verified: 0.4, uncertified: 0.1 }],
    [group('b', 'supply'), { earned: 0.1, verified: 0.1 }],
  ]);
  assert.equal(earned.bac, 4000);
  assert.equal(earned.ev, 800);
  assert.equal(earned.verifiedEv, 700);
  assert.equal(earned.uncertifiedValue, 100);
  assert.deepEqual(earned.lanes.map((entry) => [entry.lane, entry.bac, entry.ev]), [
    ['supply', 3000, 300],
    ['civil', 1000, 500],
  ]);
  assert.equal(earned.lines[0].earnedPct, 50);
});

test('a line nothing can measure is left out and named, never counted as zero progress', () => {
  const earned = earnedOf([line('a', 1000), line('gone', 500), line('odd', 200)], [
    [group('a'), { earned: 1, verified: 1 }],
    [group('odd'), { problem: 'No register records it.' }],
  ]);
  assert.equal(earned.ev, 1000);
  assert.deepEqual(earned.unmeasured.map((entry) => entry.id), ['gone', 'odd']);
  assert.match(earned.unmeasured[0].problem, /no longer has any line/);
  assert.equal(earned.unmeasured[0].earnedValue, undefined);
});

test('when nothing at all can be measured there is no earned value', () => {
  const earned = earnedOf([line('gone', 500)], []);
  assert.equal(earned.ev, undefined);
  const figures = buildEvmFigures(positionToday(baseline([line('gone', 500)]), earned, []));
  assert.equal(figures.ev.value, undefined);
  assert.match(figures.ev.reason, /can be measured/);
});

test('BOQ work outside the baseline is reported with its worth on the baseline’s basis', () => {
  const earned = earnedOf([line('a', 1000)], [
    [group('a'), { earned: 0 }],
    [group('late', 'civil', { value: { budget: 400, contract: 500 } }), { earned: 0.5 }],
    [group('free', 'civil', { value: { budget: 0, contract: 9 } }), { earned: 0 }],
  ]);
  assert.deepEqual(earned.outside, [{ label: 'late', value: 400 }]);
});

/* ── The figures ────────────────────────────────────────────────────────────────────────────── */

const figuresOf = (overrides = {}) =>
  buildEvmFigures({
    asOfDate: TODAY,
    bac: 1000,
    pv: 500,
    ev: 400,
    ac: 450,
    startDate: '2026-04-01',
    endDate: '2026-09-28',
    ...overrides,
  });

test('every figure is worked out when everything is known', () => {
  const figures = figuresOf();
  assert.equal(figures.sv.value, -100);
  assert.equal(figures.cv.value, -50);
  assert.equal(figures.spi.value, 0.8);
  assert.equal(figures.cpi.value, 0.889);
  assert.equal(figures.eac.value, 1124.86);
  assert.equal(figures.vac.value, -124.86);
  assert.equal(figures.tcpi.value, 1.091);
  assert.equal(figures.finish.date, '2026-11-12', '180 days at 0.8 of the pace is 225');
  assert.equal(figures.finish.slipDays, 45);
});

test('every figure has either a value or a reason, whatever is missing', () => {
  for (const missing of [
    {},
    { ev: undefined },
    { ac: undefined },
    { ev: undefined, ac: undefined },
    { ev: 0 },
    { ac: 0 },
    { pv: 0 },
    { ev: 1000 },
    { ac: 5000 },
    { startDate: null, endDate: null },
    { bac: 0, pv: 0, ev: 0, ac: 0 },
  ]) {
    const figures = figuresOf(missing);
    for (const key of EVM_FIGURE_KEYS) {
      const { value, date, reason } = figures[key];
      const known = value !== undefined || date !== undefined;
      assert.notEqual(known, Boolean(reason), `${key} with ${JSON.stringify(missing)}`);
      if (value !== undefined) assert.ok(Number.isFinite(value), `${key} is a number`);
    }
  }
});

test('without a cost nothing about cost is claimed, and the schedule still is', () => {
  const figures = figuresOf({ ac: undefined, acReason: 'No actual cost recorded for this project.' });
  for (const key of ['ac', 'cv', 'cpi', 'eac', 'vac', 'tcpi']) {
    assert.deepEqual(figures[key], { reason: 'No actual cost recorded for this project.' }, key);
  }
  assert.equal(figures.spi.value, 0.8);
  assert.equal(figures.sv.value, -100);
});

test('work not planned to have started has no schedule index', () => {
  const figures = figuresOf({ pv: 0, ev: 0 });
  assert.match(figures.spi.reason, /Nothing was planned/);
  assert.match(figures.finish.reason, /Nothing is earned/);
});

test('a finished project asks nothing of the work left', () => {
  const figures = figuresOf({ pv: 1000, ev: 1000, ac: 900 });
  assert.match(figures.tcpi.reason, /nothing left to do/);
  assert.match(figures.finish.reason, /All the work is earned/);
  assert.equal(figures.cpi.value, 1.111);
});

test('a spent budget has no efficiency that would save it', () => {
  assert.match(figuresOf({ ac: 1000 }).tcpi.reason, /already spent/);
});

test('a forecast finish already in the past is not shown as a forecast', () => {
  // Two years on, 95% done against a plan long over: planned length ÷ SPI lands before today.
  const figures = figuresOf({ asOfDate: '2028-07-01', pv: 1000, ev: 950 });
  assert.equal(figures.finish.date, undefined);
  assert.match(figures.finish.reason, /Re-plan/);
});

test('the forecast finish says how far it is from the plan', () => {
  const note = (overrides) => describeEvmFigure('finish', figuresOf(overrides), DEFAULT_PROJECT_CONTROL_SETTINGS);
  assert.equal(note().text, '45 days late');
  assert.deepEqual(note({ ev: 625 }), { text: '36 days early', tone: 'good' });
  assert.equal(note({ ev: 500 }).text, 'on the planned finish');
});

/* ── Where the project stands ───────────────────────────────────────────────────────────────── */

const plan = baseline([line('a', 1000, { plannedEndDate: '2026-06-30' }), line('b', 1000, { lane: 'supply', plannedStartDate: '2026-08-01' })]);
const snapshot = (overrides = {}) =>
  readEvmSnapshot('2026-05', {
    periodKey: '2026-05',
    asOfDate: '2026-05-31',
    baselineId: 'b0',
    baselineLabel: 'Approved plan B0',
    valueBasis: 'budget',
    bac: 2000,
    pv: 600,
    ev: 500,
    verifiedEv: 450,
    lanes: [{ lane: 'civil', bac: 1000, pv: 600, ev: 500, verifiedEv: 450 }],
    revision: 1,
    ...overrides,
  });

test('a past date has a plan and a cost, and no earned value nobody saved', () => {
  const position = positionPlanned(plan, '2026-06-30', TODAY, [cost('2026-05', 'civil', 300)]);
  assert.equal(position.source, 'plan');
  assert.equal(position.pv, 1000);
  assert.equal(position.ev, undefined);
  assert.match(position.evReason, /was not saved/);
  assert.equal(position.ac, 300);
  assert.deepEqual(position.lanes.map((entry) => [entry.lane, entry.pv]), [['supply', 0], ['civil', 1000]]);
});

test('a date to come has a plan only', () => {
  const position = positionPlanned(plan, '2026-09-01', TODAY, [cost('2026-05', 'civil', 300)]);
  assert.match(position.evReason, /has not come yet/);
  assert.equal(position.ac, undefined);
  assert.ok(position.pv > 1000);
});

test('a saved month is shown as it was saved, with the cost recorded for it since', () => {
  const costs = [cost('2026-05', 'civil', 480), cost('2026-06', 'civil', 100)];
  const verified = positionFromSnapshot(snapshot(), plan, costs, true);
  assert.equal(verified.ev, 450);
  assert.equal(verified.lanes[0].ev, 450);
  assert.equal(verified.ac, 480, 'June’s cost is not May’s');
  assert.equal(verified.pv, 600);
  assert.equal(positionFromSnapshot(snapshot(), plan, costs, false).ev, 500);
  assert.match(buildEvmFigures(positionFromSnapshot(snapshot(), null, costs, true)).finish.reason, /no plan/);
});

test('saved months are listed newest first, each with the cost recorded for it by now', () => {
  const saved = [snapshot(), snapshot({ periodKey: '2026-04', asOfDate: '2026-04-30' })];
  const [may, april] = savedMonthRows([...saved].reverse(), [cost('2026-05', 'civil', 400)], true);
  assert.equal(may.periodKey, '2026-05');
  assert.equal(may.cost, 400);
  assert.equal(may.cpi, 1.125, 'verified work only: 450 for 400');
  assert.equal(april.periodKey, '2026-04');
  assert.equal(april.cost, undefined, 'the cost of a later month says nothing of this one');
  assert.equal(april.cpi, undefined);
  assert.equal(april.spi, 0.75);
  assert.equal(savedMonthRows(saved, [], false)[0].spi, 0.833, 'all of it: 500 of 600');
});

test('no cost says whether there is none at all or none by then', () => {
  assert.equal(positionPlanned(plan, '2026-05-01', TODAY, []).acReason, 'No actual cost recorded for this project.');
  assert.equal(
    positionPlanned(plan, '2026-05-01', TODAY, [cost('2026-06', 'civil', 1)]).acReason,
    'No actual cost recorded up to May 2026.',
  );
});

test('each scope is judged on its own cost', () => {
  const earned = computeEarnedValue(plan, measurement([[group('a'), { earned: 0.9, verified: 0.9 }], [group('b', 'supply'), { earned: 0.1, verified: 0.1 }]]), TODAY);
  const position = positionToday(plan, earned, [cost('2026-06', 'civil', 600)]);
  const [supply, civil] = position.lanes.map((figures) => laneEvmFigures(position, figures));
  assert.equal(civil.cpi.value, 1.5);
  assert.equal(supply.ac.reason, 'No actual cost recorded for supply.');
  assert.equal(supply.ev.value, 100);
});

/* ── Saved months ───────────────────────────────────────────────────────────────────────────── */

test('only this month, or the one just closed, can be saved from today’s records', () => {
  assert.equal(canSnapshotPeriod('2026-07', '2026-07-31'), true);
  assert.equal(canSnapshotPeriod('2026-06', '2026-07-10'), true);
  assert.equal(canSnapshotPeriod('2026-06', '2026-07-11'), false);
  assert.equal(canSnapshotPeriod('2026-05', '2026-07-01'), false);
  assert.equal(canSnapshotPeriod('2026-08', '2026-07-31'), false);
  assert.equal(canSnapshotPeriod('2025-12', '2026-01-03'), true, 'across a year end');
});

test('a month is saved with the day it was read and the plan it was held against', () => {
  const earned = earnedOf([line('a', 1000)], [[group('a'), { earned: 0.5, verified: 0.4 }]]);
  const draft = buildEvmSnapshot('2026-06', baseline([], { label: 'B0' }), earned);
  assert.equal(draft.asOfDate, TODAY);
  assert.equal(draft.periodKey, '2026-06');
  assert.equal(draft.ev, 500);
  assert.equal(draft.verifiedEv, 400);
  assert.equal(draft.baselineLabel, 'B0');
  assert.equal(buildEvmSnapshot('2026-06', baseline([]), earnedOf([line('gone', 1)], [])), null);
  const read = readEvmSnapshot('2026-06', { ...draft, revision: 1 });
  assert.equal(read.ev, 500);
  assert.deepEqual(read.lanes, earned.lanes);
});

test('a damaged saved month is no month at all', () => {
  assert.equal(readEvmSnapshot('x', undefined), null);
  assert.equal(readEvmSnapshot('x', { periodKey: '2026-05', asOfDate: '2026-05-31', bac: 1, pv: 1 }), null);
});

/* ── The curve ──────────────────────────────────────────────────────────────────────────────── */

test('the curve has earned value only where it was saved, and today', () => {
  const rows = buildEvmCurve({
    lines: [line('a', 1000)],
    snapshots: [snapshot()],
    costs: [cost('2026-05', 'civil', 300), cost('2026-07', 'civil', 50)],
    today: TODAY,
    earnedToday: 700,
    verifiedOnly: true,
  });
  assert.deepEqual(rows.map((row) => row.id), [...rows.map((row) => row.id)].sort());
  assert.deepEqual(rows.filter((row) => row.earned !== undefined).map((row) => [row.id, row.earned]), [
    ['2026-05-31', 450],
    [TODAY, 700],
  ]);
  assert.deepEqual(rows.filter((row) => row.cost !== undefined).map((row) => [row.id, row.cost]), [
    ['2026-05-31', 300],
    [TODAY, 350],
  ], 'this month’s cost stands at today, not at the end of July');
  assert.equal(rows.find((row) => row.isToday).id, TODAY);
  assert.equal(rows.at(-1).planned, 1000);
});

test('when today cannot be measured the curve leaves it out', () => {
  const rows = buildEvmCurve({ lines: [line('a', 1000)], snapshots: [], costs: [], today: TODAY, verifiedOnly: true });
  assert.equal(rows.some((row) => row.earned !== undefined), false);
  assert.equal(rows.some((row) => row.cost !== undefined), false);
});

/* ── What to notice ─────────────────────────────────────────────────────────────────────────── */

test('the verdict is in words, and there is none without an index', () => {
  const settings = DEFAULT_PROJECT_CONTROL_SETTINGS;
  assert.deepEqual(evmVerdicts(figuresOf(), settings).map((note) => [note.title, note.tone]), [
    ['Behind the plan', 'danger'],
    ['Costing more than budgeted', 'danger'],
  ]);
  assert.deepEqual(evmVerdicts(figuresOf({ ev: 490, ac: 495 }), settings).map((note) => note.tone), ['warning', 'warning']);
  assert.deepEqual(evmVerdicts(figuresOf({ ev: 500, ac: 500 }), settings).map((note) => note.title), ['On plan', 'On budget']);
  assert.deepEqual(evmVerdicts(figuresOf({ ev: 600, ac: 500 }), settings).map((note) => note.title), ['Ahead of the plan', 'Costing less than budgeted']);
  assert.deepEqual(
    evmVerdicts(figuresOf({ ev: 600, ac: 500 }), { spiRedBelow: 1.5, cpiRedBelow: 1.5 }).map((note) => note.tone),
    ['success', 'success'],
    'no limit makes work ahead of the plan late',
  );
  assert.deepEqual(evmVerdicts(figuresOf({ ac: undefined }), settings).map((note) => note.key), ['schedule']);
  assert.deepEqual(evmVerdicts(figuresOf({ ev: undefined }), settings), []);
});

const cautionsOf = (earned, costs, basis = 'budget') =>
  evmCautions({ position: positionToday(plan, earned, costs), earned, costs, valueBasis: basis }).map((note) => note.key);

test('whatever bends the figures is said', () => {
  const clean = computeEarnedValue(plan, measurement([[group('a'), { earned: 0.5, verified: 0.5 }], [group('b', 'supply'), { earned: 0, verified: 0 }]]), TODAY);
  assert.deepEqual(cautionsOf(clean, []), [], 'no cost at all is said beside the figure itself');
  assert.deepEqual(cautionsOf(clean, [cost('2026-06', 'civil', 1)]), [], 'July is still running');
  assert.deepEqual(cautionsOf(clean, [cost('2026-04', 'civil', 1)]), ['cost-gaps']);
  assert.deepEqual(cautionsOf(clean, [cost('2026-06', 'supply', 1)]), ['cost-lanes']);
  assert.deepEqual(cautionsOf(clean, [cost('2026-06', 'civil', 1)], 'contract'), ['basis']);

  const doubtful = computeEarnedValue(
    plan,
    measurement([
      [group('a', 'civil', { unpriced: { budget: 2, contract: 0 } }), { earned: 0.5, verified: 0.2, uncertified: 0.1 }],
      [group('b', 'supply', { isLaneAssumed: true }), { earned: 0, verified: 0 }],
      [group('late'), { earned: 0 }],
    ]),
    TODAY,
  );
  assert.deepEqual(cautionsOf(doubtful, []).sort(), ['assumed', 'outside', 'uncertified', 'unpriced', 'unverified']);
});

test('work planned to have started with nothing in its registers is pointed out', () => {
  const lines = [line('a', 1000), line('b', 1000, { lane: 'supply' }), line('c', 1000, { lane: 'erection' })];
  const untouched = lines.map((entry) => [group(entry.controlAccountId, entry.lane), { earned: 0, verified: 0 }]);
  const titleOf = (entries, date = TODAY) => {
    const earned = computeEarnedValue(baseline(lines), measurement(entries), date);
    const position = positionToday(baseline(lines), earned, []);
    return evmCautions({ position, earned, costs: [], valueBasis: 'budget' }).find((note) => note.key === 'idle')?.title;
  };
  assert.equal(titleOf(untouched), 'No supply, civil or erection work is recorded as done');
  assert.equal(titleOf([untouched[0], [group('b', 'supply'), { earned: 0.1, verified: 0.1 }], untouched[2]]), 'No civil or erection work is recorded as done');
  assert.equal(titleOf(untouched, '2026-03-31'), undefined, 'nothing was planned to have started');
});

/* ── Risk ───────────────────────────────────────────────────────────────────────────────────── */

test('open risks add their cost by how likely they are, and unpriced ones are said to be left out', () => {
  const risks = [
    { isOpen: true, probability: 5, impact: 4, costExposure: 1000 },
    { isOpen: true, probability: 1, impact: 5, costExposure: 1000 },
    { isOpen: true, probability: 4, impact: 4 },
    { isOpen: false, probability: 5, impact: 5, costExposure: 99999 },
  ];
  assert.deepEqual(expectedRiskCost(risks, DEFAULT_PROJECT_CONTROL_SETTINGS), { counted: 2, unpriced: 1, expected: 1000, critical: 2 });
  assert.deepEqual(expectedRiskCost([], DEFAULT_PROJECT_CONTROL_SETTINGS), { counted: 0, unpriced: 0, expected: 0, critical: 0 });
});

test('the allowance for risk says what it leaves out, and says nothing without a cost to count', () => {
  assert.equal(riskNote({ counted: 0, unpriced: 3, expected: 0, critical: 1 }), null);
  const note = riskNote({ counted: 2, unpriced: 1, expected: 250000, critical: 0 });
  assert.equal(note.title, 'Open risks may add ₹2.5 L');
  assert.equal(note.tone, 'info');
  assert.match(note.detail, /2 open risks.*1 open risk has no cost entered and is left out/);
  assert.match(riskNote({ counted: 1, unpriced: 0, expected: 10, critical: 1 }).detail, /1 open risk is critical/);
});

test('a report is for today unless its address names a saved month or another day', () => {
  const saved = [readEvmSnapshot('2026-05', { periodKey: '2026-05', asOfDate: '2026-05-31', bac: 1, pv: 1, ev: 1 })];
  assert.deepEqual(readAsOf('', saved, TODAY), { source: 'today' });
  assert.deepEqual(readAsOf('nonsense', saved, TODAY), { source: 'today' });
  assert.deepEqual(readAsOf(TODAY, saved, TODAY), { source: 'today' });
  assert.deepEqual(readAsOf('2026-07', saved, TODAY), { source: 'today' }, 'the month running now is not saved yet');
  assert.equal(readAsOf('2026-05', saved, TODAY).snapshot, saved[0]);
  assert.deepEqual(readAsOf('2026-04', saved, TODAY), { source: 'plan', date: '2026-04-30' });
  assert.deepEqual(readAsOf('2026-05-12', saved, TODAY), { source: 'plan', date: '2026-05-12', savedPeriod: '2026-05' });
  assert.deepEqual(readAsOf('2026-02-31', saved, TODAY), { source: 'today' }, 'no such day');
});

test('a month wants saving until it has been saved after it ended', () => {
  const saved = (asOfDate) => [readEvmSnapshot('2026-06', { periodKey: '2026-06', asOfDate, bac: 1, pv: 1, ev: 1 })];
  assert.equal(needsSnapshot('2026-06', [], '2026-06-12'), true);
  assert.equal(needsSnapshot('2026-06', saved('2026-06-12'), '2026-06-20'), false, 'the month is still running');
  assert.equal(needsSnapshot('2026-06', saved('2026-06-12'), '2026-07-02'), true, 'it was saved half-way through');
  assert.equal(needsSnapshot('2026-06', saved('2026-07-02'), '2026-07-03'), false);
  assert.deepEqual(snapshotPeriods([], '2026-07-02'), ['2026-06', '2026-07']);
  assert.deepEqual(snapshotPeriods(saved('2026-07-01'), '2026-07-02'), ['2026-07', '2026-06']);
  assert.deepEqual(snapshotPeriods([], '2026-07-15'), ['2026-07'], 'June can no longer be told from July');
});

test('the lines can be narrowed to what is behind, what is waiting and what nobody can measure', () => {
  const row = (id, plannedValue, earnedValue, overrides = {}) => ({
    id, label: id, scope: 'Civil', category: id, lane: 'civil', budgetValue: 100, plannedPct: 0, plannedValue, uncertifiedValue: 0,
    ...(earnedValue === undefined ? { problem: 'Nothing.' } : { earnedValue }),
    ...overrides,
  });
  const lines = [row('ahead', 10, 30), row('late', 50, 20, { uncertifiedValue: 5 }), row('unknown', 40), row('worst', 90, 10, { lane: 'supply', budgetValue: 500 })];
  const ids = (filters) => earnedLineRows(lines, { ...NO_EARNED_LINE_FILTERS, ...filters }).map((line) => line.id);
  assert.deepEqual(ids({}), ['ahead', 'late', 'unknown', 'worst']);
  assert.deepEqual(ids({ show: 'behind' }), ['late', 'worst']);
  assert.deepEqual(ids({ show: 'unmeasured' }), ['unknown'], 'not known is not behind');
  assert.deepEqual(ids({ show: 'waiting' }), ['late']);
  assert.deepEqual(ids({ sort: 'behind' }), ['worst', 'late', 'ahead', 'unknown']);
  assert.deepEqual(ids({ sort: 'budget' })[0], 'worst');
  assert.deepEqual(ids({ lane: 'supply' }), ['worst']);
  assert.deepEqual(ids({ search: 'civil lat' }), ['late']);
  assert.equal(earnedLineRows(lines, NO_EARNED_LINE_FILTERS)[1].ahead, -30);
});

test('costs are found by month, scope, note or person', () => {
  const costs = [
    cost('2026-04', 'civil', 1, { note: 'RA bill 3', updatedByName: 'A. Rao' }),
    cost('2026-05', 'supply', 2),
    cost('2026-05', 'civil', 3),
  ];
  const ids = (search, lane = 'all') => costRows(costs, { search, lane }).map((entry) => entry.id);
  assert.deepEqual(ids(''), ['2026-05_supply', '2026-05_civil', '2026-04_civil'], 'newest first');
  assert.deepEqual(ids('may 2026'), ['2026-05_supply', '2026-05_civil']);
  assert.deepEqual(ids('ra bill rao'), ['2026-04_civil']);
  assert.deepEqual(ids('', 'supply'), ['2026-05_supply']);
});

test('the month offered first is the one missed, else the one that has just ended', () => {
  assert.equal(suggestCostPeriod([], '2026-07-09'), '2026-06');
  assert.equal(suggestCostPeriod([cost('2026-04', 'civil', 1), cost('2026-06', 'civil', 1)], '2026-07-09'), '2026-05');
  assert.equal(suggestCostPeriod([cost('2026-06', 'civil', 1)], '2026-07-09'), '2026-07');
  assert.equal(suggestCostPeriod([cost('2026-07', 'civil', 1)], '2026-07-09'), '2026-06');
  assert.equal(suggestCostPeriod([], '2027-01-05'), '2026-12');
});

test('registers that cannot be read leave the plan and the cost, and no earned value', () => {
  const position = positionUnread(baseline([line('a', 1000)]), TODAY, [cost('2026-06', 'civil', 300)]);
  assert.equal(position.ac, 300);
  assert.ok(position.pv > 0);
  assert.equal(position.ev, undefined);
  assert.match(position.evReason, /could not be read/);
});

test('each figure says in a few words what it comes to', () => {
  const figures = buildEvmFigures({
    asOfDate: TODAY,
    bac: 1000,
    pv: 500,
    ev: 400,
    ac: 500,
    startDate: '2026-04-01',
    endDate: '2026-09-30',
  });
  const note = (key) => describeEvmFigure(key, figures, DEFAULT_PROJECT_CONTROL_SETTINGS);
  assert.deepEqual(note('sv'), { text: 'behind the plan', tone: 'bad' });
  assert.deepEqual(note('cv'), { text: 'over budget', tone: 'bad' });
  assert.equal(note('pv').text, '50% of the budget');
  assert.equal(note('spi').text, '₹0.80 done for ₹1 planned');
  assert.match(note('finish').text, /days late$/);
  assert.equal(note('tcpi').tone, 'watch');
});

test('a figure without a value has nothing to describe', () => {
  const figures = buildEvmFigures({ asOfDate: TODAY, bac: 1000, pv: 500 });
  for (const key of EVM_FIGURE_KEYS) {
    const note = describeEvmFigure(key, figures, DEFAULT_PROJECT_CONTROL_SETTINGS);
    assert.equal(note === null, figures[key].value === undefined && figures[key].date === undefined, key);
  }
});

test('two rules for the same lines are refused: the second would never be used', () => {
  const rule = DEFAULT_PROJECT_CONTROL_SETTINGS.supplyEarningRule;
  const messages = validateProjectControlSettings({
    ...DEFAULT_PROJECT_CONTROL_SETTINGS,
    supplyEarningOverrides: [
      { scope2: 'Supply', category1: 'Conductor', rule },
      { scope2: 'supply', category1: 'conductor', rule },
      { category1: 'Conductor', rule },
    ],
  }).map((error) => error.message);
  assert.equal(messages.length, 1);
  assert.match(messages[0], /more than one rule for supply \/ conductor/);
});
