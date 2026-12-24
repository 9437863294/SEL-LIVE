import test from 'node:test';
import assert from 'node:assert/strict';
import {
  axisDates,
  baselineChangeWords,
  baselineApprovalProblems,
  baselineFindings,
  baselinesSupersededBy,
  changeBaselineLine,
  compareBaselines,
  copyBaselineAsDraft,
  finalPlannedPct,
  formatPeriodKey,
  isDateKey,
  isPeriodKey,
  manualCurveFrom,
  manualCurvePeriods,
  periodEndDate,
  periodKeysBetween,
  planBaselineApproval,
  plannedCurve,
  plannedCurveRows,
  readBaseline,
  resolveActiveBaseline,
  shiftPeriod,
  suggestBaselineType,
  validateBaseline,
} from '../src/lib/project-control-baseline.ts';
import {
  baselineLinesFromBoq,
  boqGroupKey,
  groupBoqItems,
  refreshLinesFromBoq,
  suggestValueBasis,
  totalBoqGroups,
} from '../src/lib/project-control-boq-groups.ts';
import { readBoqDimension } from '../src/lib/project-control-wbs.ts';

const line = (overrides = {}) => ({
  controlAccountId: 'civil|foundation',
  label: 'Civil – Foundation',
  budgetValue: 1000000,
  plannedStartDate: '2026-04-01',
  plannedEndDate: '2026-06-30',
  curveShape: 'linear',
  ...overrides,
});

const baseline = (overrides = {}) => ({
  id: 'b0',
  globalProjectId: 'proj-1',
  type: 'B0',
  version: 0,
  label: 'Approved plan B0',
  status: 'Approved',
  effectiveFrom: '2026-04-01',
  revision: 1,
  lines: [line()],
  ...overrides,
});

const item = (id, overrides = {}) => ({
  id,
  Unit: 'Nos',
  QTY: 10,
  'Scope 2': 'Supply',
  'Category 1': 'Conductor',
  'Total Amount': 1200,
  'Total Budget Price': 1000,
  'Start Date': '2026-04-10',
  'End Date': '2026-08-20',
  ...overrides,
});

/* ── Months and dates ───────────────────────────────────────────────────────────────────────── */

test('months step across a year end in both directions', () => {
  assert.equal(shiftPeriod('2026-12', 1), '2027-01');
  assert.equal(shiftPeriod('2026-01', -1), '2025-12');
  assert.equal(shiftPeriod('2026-05', 0), '2026-05');
  assert.deepEqual(periodKeysBetween('2026-11', '2027-02'), ['2026-11', '2026-12', '2027-01', '2027-02']);
  assert.deepEqual(periodKeysBetween('2026-05', '2026-04'), []);
});

test('the end of a month knows how long the month is', () => {
  assert.equal(periodEndDate('2026-02'), '2026-02-28');
  assert.equal(periodEndDate('2028-02'), '2028-02-29');
  assert.equal(periodEndDate('2026-12'), '2026-12-31');
  assert.equal(formatPeriodKey('2026-11'), 'Nov 2026');
});

test('only real dates and months are taken for one', () => {
  assert.equal(isDateKey('2026-02-28'), true);
  assert.equal(isDateKey('2026-02-31'), false);
  assert.equal(isDateKey('2026-13-01'), false);
  assert.equal(isDateKey(''), false);
  assert.equal(isDateKey(undefined), false);
  assert.equal(isPeriodKey('2026-00'), false);
  assert.equal(isPeriodKey('2026-10'), true);
});

/* ── The plan drawn out ─────────────────────────────────────────────────────────────────────── */

test('the planned curve starts at nothing, stops at the budget and steps by month end', () => {
  const curve = plannedCurve([line({ plannedEndDate: '2026-06-30' })]);
  assert.deepEqual(curve.map((point) => point.date), ['2026-04-01', '2026-04-30', '2026-05-31', '2026-06-30']);
  assert.equal(curve[0].plannedValue, 0);
  assert.equal(curve.at(-1).plannedValue, 1000000);
  assert.equal(curve.at(-1).plannedPct, 100);
});

test('a line without dates is a gap in the plan, not a plan of its own', () => {
  const curve = plannedCurve([line(), line({ controlAccountId: 'x', plannedStartDate: '', plannedEndDate: '' })]);
  assert.equal(curve.at(-1).plannedPct, 50);
  assert.deepEqual(plannedCurve([line({ plannedStartDate: '', plannedEndDate: '' })]), []);
  assert.deepEqual(plannedCurve([]), []);
});

test('a manual curve is filled in for the months the line runs, and may stop short', () => {
  const manual = line({ curveShape: 'manual', manualCurve: { '2026-04': 30, '2026-06': 80 } });
  assert.deepEqual(manualCurvePeriods(manual), ['2026-04', '2026-05', '2026-06']);
  assert.equal(finalPlannedPct(manual), 80);
  assert.equal(finalPlannedPct(line()), 100);
  assert.deepEqual(manualCurvePeriods(line({ plannedEndDate: '' })), []);
});

/* ── Approving ──────────────────────────────────────────────────────────────────────────────── */

test('approving a tender takes nothing out of force', () => {
  const tender = baseline({ id: 'tender', type: 'Tender', version: 3, status: 'Draft' });
  const all = [baseline(), tender];
  assert.deepEqual(baselinesSupersededBy(tender, all), []);
  assert.deepEqual(planBaselineApproval(tender, all), { version: 3, supersedes: [] });
});

test('a draft older than the baseline in force still takes over when it is approved', () => {
  // Approved under its own version it would be in force nowhere: the highest version wins.
  const older = baseline({ id: 'b1', type: 'B1', version: 1, status: 'Draft' });
  const current = baseline({ id: 'b2', type: 'B2', version: 2 });
  const all = [baseline({ status: 'Superseded' }), older, current];
  const plan = planBaselineApproval(older, all);
  assert.equal(plan.version, 3);
  assert.deepEqual(plan.supersedes.map((entry) => entry.id), ['b2']);

  const after = all.map((entry) =>
    entry.id === 'b1'
      ? { ...entry, status: 'Approved', version: plan.version }
      : plan.supersedes.some((taken) => taken.id === entry.id)
        ? { ...entry, status: 'Superseded' }
        : entry,
  );
  assert.equal(resolveActiveBaseline(after).id, 'b1');
});

test('the first baseline replaces nothing and keeps its version', () => {
  const draft = baseline({ status: 'Draft' });
  assert.deepEqual(planBaselineApproval(draft, [draft]), { version: 0, supersedes: [] });
});

test('a baseline cannot be approved for a day still to come', () => {
  const draft = baseline({ status: 'Draft', effectiveFrom: '2026-05-02' });
  assert.deepEqual(baselineApprovalProblems(draft, '2026-05-02'), []);
  assert.deepEqual(baselineApprovalProblems(draft, '2026-05-01').map((error) => error.field), ['effectiveFrom']);
});

test('the next kind follows the highest one used, and stops at the last', () => {
  assert.equal(suggestBaselineType([]), 'B0');
  assert.equal(suggestBaselineType([baseline({ type: 'Tender' })]), 'B0');
  assert.equal(suggestBaselineType([baseline(), baseline({ id: 'b1', type: 'B1' })]), 'B2');
  assert.equal(suggestBaselineType([baseline({ type: 'B9' })]), 'B9');
});

test('a copy keeps the plan and none of the approval', () => {
  const source = baseline({
    approvedOn: '2026-04-01',
    approvedByName: 'A Kumar',
    valueBasis: 'contract',
    lines: [line({ curveShape: 'manual', manualCurve: { '2026-04': 100 } })],
  });
  const copy = copyBaselineAsDraft(source, [source], { type: 'B1', label: 'Recovery plan' });
  assert.equal(copy.status, 'Draft');
  assert.equal(copy.version, 1);
  assert.equal(copy.valueBasis, 'contract');
  assert.equal(copy.copiedFromId, 'b0');
  assert.equal('approvedOn' in copy, false);
  assert.equal('effectiveFrom' in copy, false);
  copy.lines[0].manualCurve['2026-04'] = 5;
  assert.equal(source.lines[0].manualCurve['2026-04'], 100, 'editing the copy must not reach the original');
});

/* ── Comparing ──────────────────────────────────────────────────────────────────────────────── */

test('comparing two baselines says what was added, removed, moved and left alone', () => {
  const from = baseline({
    lines: [line(), line({ controlAccountId: 'same', label: 'Same' }), line({ controlAccountId: 'gone', label: 'Gone' })],
  });
  const to = baseline({
    id: 'b1',
    lines: [
      line({ budgetValue: 1500000, plannedStartDate: '2026-04-11', plannedEndDate: '2026-07-30' }),
      line({ controlAccountId: 'same', label: 'Same' }),
      line({ controlAccountId: 'new', label: 'New', budgetValue: 200000 }),
    ],
  });
  const result = compareBaselines(from, to);
  assert.deepEqual(result.rows.map((row) => [row.label, row.change]), [
    ['Civil – Foundation', 'changed'],
    ['Same', 'same'],
    ['New', 'added'],
    ['Gone', 'removed'],
  ]);
  assert.equal(result.rows[0].budgetChange, 500000);
  assert.equal(result.rows[0].startShiftDays, 10);
  assert.equal(result.rows[0].endShiftDays, 30);
  assert.equal(result.rows[2].startShiftDays, undefined, 'a new line has moved from nowhere');
  assert.equal(result.rows[3].budgetChange, -1000000);
  assert.equal(result.fromTotal, 3000000);
  assert.equal(result.toTotal, 2700000);
  assert.equal(result.changedCount, 3);
  assert.equal(result.finishShiftDays, 30);
});

test('a comparison says in words what is different about each line', () => {
  const from = baseline({ lines: [line(), line({ controlAccountId: 'gone' }), line({ controlAccountId: 'same' })] });
  const to = baseline({
    lines: [
      line({ budgetValue: 1500000, plannedEndDate: '2026-07-30', curveShape: 'sCurve' }),
      line({ controlAccountId: 'same' }),
      line({ controlAccountId: 'new' }),
    ],
  });
  assert.deepEqual(compareBaselines(from, to).rows.map(baselineChangeWords), [
    'Budget, finish, spread',
    'Nothing',
    'Added',
    'Taken out',
  ]);
});

test('a line whose curve alone changed has changed', () => {
  const from = baseline({ lines: [line({ curveShape: 'manual', manualCurve: { '2026-04': 40 } })] });
  const to = baseline({ lines: [line({ curveShape: 'manual', manualCurve: { '2026-04': 50 } })] });
  assert.equal(compareBaselines(from, to).rows[0].change, 'changed');
  assert.equal(compareBaselines(from, from).rows[0].change, 'same');
});

/* ── Reading what is stored ─────────────────────────────────────────────────────────────────── */

test('a stored baseline reads back as it was written', () => {
  const { id, ...stored } = baseline({ valueBasis: 'budget' });
  assert.deepEqual(readBaseline(id, stored), baseline({ valueBasis: 'budget' }));
});

test('a damaged document reads as an empty one that is neither in force nor editable', () => {
  const read = readBaseline('odd', { status: 'Whatever', lines: [null, { budgetValue: 'x' }, { controlAccountId: 'a', budgetValue: '1,000', plannedStartDate: '31/12/2026' }] });
  assert.equal(read.status, 'Superseded');
  assert.equal(read.lines.length, 1);
  assert.equal(read.lines[0].budgetValue, 1000);
  assert.equal(read.lines[0].plannedStartDate, '');
  assert.equal(resolveActiveBaseline([read]), null);
  assert.equal(Object.values(read).includes(undefined), false, 'nothing Firestore would refuse');
  assert.deepEqual(readBaseline('none', undefined).lines, []);
});

/* ── From the BOQ ───────────────────────────────────────────────────────────────────────────── */

test('the BOQ is grouped by scope, then category, whatever the spelling', () => {
  const groups = groupBoqItems([
    { id: 'head', Description: 'CIVIL WORKS', Unit: '', QTY: '' },
    item('c1', { 'Scope 2': 'Civil', 'Category 1': 'Foundation' }),
    item('s1'),
    item('s2', { 'Scope 2': ' SUPPLY ', 'Category 1': 'conductor\u200B' }),
    item('e1', { 'Scope 2': 'Erection', 'Category 1': 'Stringing' }),
  ]);
  assert.deepEqual(groups.map((group) => group.label), ['Supply – Conductor', 'Civil – Foundation', 'Erection – Stringing']);
  assert.deepEqual(groups.map((group) => group.lane), ['supply', 'civil', 'erection']);
  assert.deepEqual(groups[0].itemIds, ['s1', 's2']);
  assert.equal(groups[0].value.budget, 2000);
  assert.equal(groups[0].value.contract, 2400);
  assert.equal(boqGroupKey(item('x', { 'Category 1': 'CONDUCTOR' })), groups[0].key);
});

test('zero-width marks in a sheet do not make a second scope', () => {
  assert.equal(readBoqDimension({ 'Scope 2': '\uFEFFCivil\u200B ' }, 'scope2'), 'Civil');
});

test('a group spans its lines’ dates and counts what has no price', () => {
  const [group] = groupBoqItems([
    item('a', { 'Start Date': '2026-06-01', 'End Date': '2026-07-01' }),
    item('b', { 'Start Date': '2026-05-01', 'End Date': 'soon', 'Total Budget Price': '', 'Budget Price': '' }),
    item('c', { 'Start Date': { toDate: () => new Date(2026, 3, 5) }, 'End Date': '' }),
  ]);
  assert.equal(group.startDate, '2026-04-05');
  assert.equal(group.endDate, '2026-07-01');
  assert.equal(group.unpriced.budget, 1);
  assert.equal(group.unpriced.contract, 0);
});

test('a scope that is none of the three is measured as supply, and says so', () => {
  const [testing, blank] = groupBoqItems([
    item('t', { 'Scope 2': 'Testing', 'Category 1': '' }),
    item('n', { 'Scope 2': '', 'Category 1': '' }),
  ]).sort((a, b) => b.label.localeCompare(a.label));
  assert.equal(testing.lane, 'supply');
  assert.equal(testing.isLaneAssumed, true);
  assert.equal(testing.label, 'Testing – No category');
  assert.equal(blank.label, 'No scope – No category');
});

test('budget prices are used when the BOQ has any, else the contract value', () => {
  const priced = groupBoqItems([item('a')]);
  const contractOnly = groupBoqItems([item('a', { 'Total Budget Price': '', 'Budget Price': '' })]);
  assert.equal(suggestValueBasis(priced), 'budget');
  assert.equal(suggestValueBasis(contractOnly), 'contract');
  assert.deepEqual(totalBoqGroups(contractOnly, 'budget'), { value: 0, lineCount: 1, unpricedCount: 1, unpricedGroups: 1 });
});

test('a new baseline has one line per group, ready to approve once it is dated and priced', () => {
  const lines = baselineLinesFromBoq(
    groupBoqItems([item('a'), item('b', { 'Scope 2': 'Civil', 'Category 1': 'Foundation', 'Start Date': '', 'Total Budget Price': 0, 'Budget Price': 0 })]),
    'budget',
  );
  assert.equal(lines[0].budgetValue, 1000);
  assert.equal(lines[0].curveShape, 'linear');
  assert.equal(lines[1].curveShape, 'sCurve');
  const problems = validateBaseline(baseline({ lines }));
  assert.deepEqual(problems.map((problem) => [problem.lineIndex, problem.field]), [
    [1, 'budgetValue'],
    [1, 'plannedStartDate'],
  ]);
});

test('refreshing from the BOQ follows its prices and keeps what a planner entered', () => {
  const before = groupBoqItems([item('a'), item('b', { 'Scope 2': 'Civil', 'Category 1': 'Foundation' })]);
  const [supply, civil] = baselineLinesFromBoq(before, 'budget');
  const draft = [
    { ...supply, plannedStartDate: '2026-05-01', curveShape: 'manual', manualCurve: { '2026-05': 100 } },
    { ...civil, budgetValue: 7777 },
    line({ controlAccountId: 'old', label: 'Old group' }),
  ];
  const now = groupBoqItems([
    item('a', { 'Total Budget Price': 1500 }),
    item('b', { 'Scope 2': 'Civil', 'Category 1': 'Foundation', 'Total Budget Price': 1500 }),
    item('c', { 'Scope 2': 'Erection', 'Category 1': 'Stringing' }),
  ]);
  const result = refreshLinesFromBoq(draft, now, 'budget');
  assert.equal(result.lines[0].budgetValue, 1500);
  assert.equal(result.lines[0].plannedStartDate, '2026-05-01');
  assert.deepEqual(result.lines[0].manualCurve, { '2026-05': 100 });
  assert.equal(result.lines[1].budgetValue, 7777, 'a budget typed by hand is the planner’s');
  assert.equal(result.lines[1].boqValue, 1500);
  assert.equal(result.lines[3].label, 'Erection – Stringing');
  assert.deepEqual([result.added, result.repriced, result.missing], [1, 1, ['Old group']]);
});

test('changing the dates of a month-by-month line drops the figures left outside them', () => {
  const manual = line({ curveShape: 'manual', manualCurve: { '2026-04': 20, '2026-05': 60, '2026-06': 100 } });
  const later = changeBaselineLine(manual, { plannedStartDate: '2026-05-10', plannedEndDate: '2026-07-31' });
  assert.deepEqual(later.manualCurve, { '2026-05': 60, '2026-06': 100 });
  const linear = changeBaselineLine(manual, { curveShape: 'linear' });
  assert.equal('manualCurve' in linear, false);
  assert.deepEqual(manual.manualCurve, { '2026-04': 20, '2026-05': 60, '2026-06': 100 }, 'the line given is untouched');
});

test('a monthly plan can start from a curve, and ends complete', () => {
  const months = manualCurveFrom(line({ plannedEndDate: '2026-06-15' }), 'sCurve');
  assert.deepEqual(Object.keys(months), ['2026-04', '2026-05', '2026-06']);
  assert.equal(months['2026-06'], 100);
  assert.ok(months['2026-04'] < months['2026-05']);
  assert.deepEqual(manualCurveFrom(line({ plannedStartDate: '' }), 'linear'), {});
  assert.deepEqual(
    validateBaseline(baseline({ lines: [line({ curveShape: 'manual', manualCurve: months })] })),
    [],
  );
});

test('forty lines without dates are one thing to put right, not forty', () => {
  const undated = ['a', 'b', 'c', 'd'].map((key) =>
    line({ controlAccountId: key, label: key.toUpperCase(), plannedStartDate: '', plannedEndDate: '' }),
  );
  const findings = baselineFindings(
    baseline({ status: 'Draft', lines: [...undated, line({ controlAccountId: 'e', label: 'E', budgetValue: 0 })] }),
    '2026-07-01',
  );
  assert.deepEqual(findings.map((finding) => [finding.key, finding.title, finding.lineIds.length]), [
    ['dates', '4 lines have no planned dates', 4],
    ['budget', '1 line has no budget', 1],
  ]);
  assert.match(findings[0].detail, /A; B; C and 1 more/);
  assert.ok(findings.every((finding) => finding.blocks));
});

test('a line that finishes before it starts is not taken for one without dates', () => {
  const [finding] = baselineFindings(baseline({ lines: [line({ plannedEndDate: '2026-03-01' })] }), '2026-07-01');
  assert.equal(finding.key, 'reversed');
});

test('a monthly plan that stops short is mentioned and does not block', () => {
  const short = line({ curveShape: 'manual', manualCurve: { '2026-04': 40, '2026-06': 80 } });
  const [finding, ...others] = baselineFindings(baseline({ lines: [short] }), '2026-07-01');
  assert.equal(finding.key, 'unfinished');
  assert.equal(finding.blocks, false);
  assert.equal(others.length, 0);
  const wrong = baselineFindings(
    baseline({ lines: [line({ curveShape: 'manual', manualCurve: { '2026-04': 90, '2026-06': 80 } })] }),
    '2026-07-01',
  );
  assert.deepEqual(wrong.map((entry) => entry.key), ['months'], 'a mistake is said once');
});

test('a baseline ready to approve has nothing to put right', () => {
  assert.deepEqual(baselineFindings(baseline({ status: 'Draft' }), '2026-07-01'), []);
});

test('two plans are read on the same dates, so one can be held against the other', () => {
  const now = [line({ plannedEndDate: '2026-05-31' })];
  const before = [line({ budgetValue: 500000, plannedEndDate: '2026-06-30' })];
  const rows = plannedCurveRows(now, before);
  assert.deepEqual(rows.map((row) => row.date), ['2026-04-01', '2026-04-30', '2026-05-31', '2026-06-30']);
  assert.equal(rows.at(-1).plannedValue, 1000000, 'a finished plan stays at its total');
  assert.equal(rows.at(-1).otherValue, 500000);
  assert.ok(rows.every((row, index) => index === 0 || row.time > rows[index - 1].time));
  assert.equal('otherValue' in plannedCurveRows(now)[0], false);
  assert.deepEqual(plannedCurveRows([line({ plannedStartDate: '' })], before), [], 'nothing dated, nothing to draw');
});

test('a time axis is marked on round months, never too many', () => {
  assert.deepEqual(axisDates('2026-04-01', '2026-06-30'), ['2026-04-01', '2026-05-01', '2026-06-01']);
  const long = axisDates('2024-02-10', '2027-11-30');
  assert.ok(long.length <= 8);
  assert.deepEqual(long.slice(0, 2), ['2024-07-01', '2025-01-01']);
  assert.deepEqual(axisDates('2026-12-05', '2026-12-20'), ['2026-12-05', '2026-12-20']);
  assert.deepEqual(axisDates('2026-12-05', '2026-12-05'), ['2026-12-05']);
});
