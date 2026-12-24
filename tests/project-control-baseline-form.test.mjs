import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BASELINE_TYPE_NAMES,
  NO_LINE_FILTERS,
  applyBulkDates,
  baselineLineRows,
  baselineRows,
  changeLine,
  chooseComparison,
  comparisonRows,
  hasLineFormErrors,
  lineForm,
  lineFormMonths,
  parsePercent,
  readLineForm,
  suggestBaselineLabel,
  validateBaselineLabel,
  validateBulkDates,
} from '../src/lib/project-control-baseline-form.ts';
import { compareBaselines, readBaseline } from '../src/lib/project-control-baseline.ts';

const line = (key, overrides = {}) => ({
  controlAccountId: key,
  label: key,
  lane: 'civil',
  budgetValue: 1000000,
  plannedStartDate: '2026-04-01',
  plannedEndDate: '2026-06-30',
  curveShape: 'linear',
  ...overrides,
});

const bulk = (overrides = {}) => ({ lane: 'all', onlyUndated: false, start: '', end: '', curveShape: '', ...overrides });

test('a line goes into its form and comes back the same', () => {
  const manual = line('a', { curveShape: 'manual', manualCurve: { '2026-04': 25, '2026-06': 100 } });
  const { changes, errors } = readLineForm(lineForm(manual));
  assert.equal(hasLineFormErrors(errors), false);
  const lines = [manual];
  assert.equal(changeLine(lines, 'a', changes), lines, 'nothing changed, so the same list');
});

test('blank boxes are allowed in a draft, unreadable ones are not', () => {
  const blank = readLineForm({ budget: '', start: '', end: '', curveShape: 'linear', months: {} });
  assert.equal(hasLineFormErrors(blank.errors), false);
  assert.equal(blank.changes.budgetValue, 0);
  const wrong = readLineForm({ budget: '12 lakh', start: '2026-02-31', end: '2026-01-01', curveShape: 'linear', months: {} });
  assert.match(wrong.errors.budget, /rupees/);
  assert.match(wrong.errors.start, /real date/);
  assert.equal(wrong.errors.end, undefined, 'a finish cannot be judged against a start that is no date');
  const reversed = readLineForm({ budget: '1,00,000', start: '2026-05-02', end: '2026-05-01', curveShape: 'linear', months: {} });
  assert.match(reversed.errors.end, /before the start/);
  assert.equal(reversed.changes.budgetValue, 100000);
});

test('monthly figures only rise, stay inside the dates and may be left blank', () => {
  const { changes, errors } = readLineForm({
    budget: '100',
    start: '2026-04-10',
    end: '2026-08-10',
    curveShape: 'manual',
    months: { '2026-03': '90', '2026-04': '20%', '2026-05': '', '2026-06': '10', '2026-07': '101', '2026-08': '100' },
  });
  assert.deepEqual(Object.keys(errors.months), ['2026-06', '2026-07']);
  assert.match(errors.months['2026-06'], /Lower than Apr 2026/);
  assert.equal('2026-03' in changes.manualCurve, false);
  assert.equal(changes.manualCurve['2026-04'], 20);
});

test('a year half typed is not a plan of eighteen hundred years', () => {
  const { errors } = readLineForm({ budget: '', start: '0202-04-01', end: '2026-06-30', curveShape: 'manual', months: {} });
  assert.match(errors.start, /year/);
  assert.deepEqual(lineFormMonths({ start: '0202-04-01', end: '2026-06-30' }), []);
  assert.deepEqual(lineFormMonths({ start: '2026-04-10', end: '2026-05-01' }), ['2026-04', '2026-05']);
});

test('percentages are read as people type them', () => {
  assert.equal(parsePercent(' 62.5 % '), 62.5);
  assert.equal(parsePercent('62.'), 62);
  assert.equal(parsePercent('.5'), 0.5);
  assert.equal(parsePercent(''), null);
  assert.ok(Number.isNaN(parsePercent('half')));
  assert.ok(Number.isNaN(parsePercent('-5')));
});

test('changing one line leaves the others as they were', () => {
  const lines = [line('a'), line('b')];
  const next = changeLine(lines, 'b', { budgetValue: 5 });
  assert.equal(next[0], lines[0]);
  assert.equal(next[1].budgetValue, 5);
  assert.equal(changeLine(lines, 'gone', { budgetValue: 5 }), lines);
});

test('dates for many lines reach only the ones asked for', () => {
  const lines = [
    line('s', { lane: 'supply', plannedStartDate: '', plannedEndDate: '' }),
    line('c', { plannedEndDate: '' }),
    line('d'),
  ];
  const undated = applyBulkDates(lines, bulk({ onlyUndated: true, start: '2026-05-01', end: '2026-09-30', curveShape: 'sCurve' }));
  assert.deepEqual(undated.map((entry) => entry.plannedStartDate), ['2026-05-01', '2026-05-01', '2026-04-01']);
  assert.deepEqual(undated.map((entry) => entry.curveShape), ['sCurve', 'sCurve', 'linear']);
  const civil = applyBulkDates(lines, bulk({ lane: 'civil', end: '2026-12-31' }));
  assert.deepEqual(civil.map((entry) => entry.plannedEndDate), ['', '2026-12-31', '2026-12-31']);
  assert.equal(civil[2].plannedStartDate, '2026-04-01', 'a date left blank keeps the line’s own');
});

test('dates for many lines are checked against the dates each already has', () => {
  const lines = [line('a'), line('b', { plannedStartDate: '2026-08-01', plannedEndDate: '2026-12-31' })];
  assert.match(validateBulkDates(bulk({ end: '2026-07-31' }), lines).end, /1 line would finish before it starts/);
  assert.match(validateBulkDates(bulk({ start: '2027-01-01' }), lines).start, /2 lines would finish before they start/);
  assert.match(validateBulkDates(bulk(), lines).start, /Enter a start/);
  assert.match(validateBulkDates(bulk({ onlyUndated: true, start: '2026-05-01' }), lines).lines, /No line/);
  assert.deepEqual(validateBulkDates(bulk({ curveShape: 'sCurve' }), lines), {});
});

test('a baseline needs a name of its own', () => {
  assert.match(validateBaselineLabel('  ', []), /name/);
  assert.match(validateBaselineLabel('approved plan b0', [{ label: 'Approved plan B0' }]), /Another/);
  assert.equal(validateBaselineLabel(suggestBaselineLabel('B2'), [{ label: 'Approved plan B0' }]), undefined);
  assert.match(validateBaselineLabel('x'.repeat(81), []), /80/);
  assert.equal(BASELINE_TYPE_NAMES.B3, 'B3, re-plan 3');
});

const plans = [
  readBaseline('tender', { type: 'Tender', version: 0, status: 'Approved', label: 'Bid', lines: [line('a')] }),
  readBaseline('b0', { type: 'B0', version: 1, status: 'Superseded', label: 'First plan', lines: [line('a'), line('b')] }),
  readBaseline('b1', { type: 'B1', version: 2, status: 'Approved', label: 'Monsoon re-plan', approvedByName: 'A. Rao', lines: [line('a')] }),
  readBaseline('b2', { type: 'B2', version: 3, status: 'Draft', label: 'Recovery', lines: [] }),
];

test('baselines are listed newest first and found by name, kind or who approved them', () => {
  const ids = (filters) => baselineRows(plans, { search: '', status: 'all', ...filters }).map((plan) => plan.id);
  assert.deepEqual(ids({}), ['b2', 'b1', 'b0', 'tender']);
  assert.deepEqual(ids({ search: 'rao monsoon' }), ['b1']);
  assert.deepEqual(ids({ search: 'tender price' }), ['tender']);
  assert.deepEqual(ids({ status: 'Approved' }), ['b1', 'tender']);
});

test('a comparison starts from the plan in force and never sets a baseline beside itself', () => {
  const ids = (from, to, all = plans) => {
    const choice = chooseComparison(all, from, to);
    return choice && [choice.from.id, choice.to.id];
  };
  assert.deepEqual(ids('', ''), ['b1', 'b2'], 'the newest draft against the plan in force');
  assert.deepEqual(ids('', '', plans.slice(0, 3)), ['b0', 'b1'], 'the plan in force against the one before it');
  assert.deepEqual(ids('', '', [plans[0], plans[1]]), ['tender', 'b0']);
  assert.deepEqual(ids('tender', 'b0'), ['tender', 'b0'], 'what was asked for');
  assert.deepEqual(ids('b2', ''), ['b2', 'b1']);
  assert.deepEqual(ids('gone', 'b1'), ['b0', 'b1'], 'one that was deleted is replaced');
  assert.deepEqual(ids('b0', 'b0'), ['b1', 'b0']);
  assert.equal(ids('', '', plans.slice(0, 1)), null);
});

test('a comparison can leave out the lines where nothing changed', () => {
  const comparison = compareBaselines(plans[1], plans[2]);
  assert.deepEqual(comparisonRows(comparison, { search: '', onlyChanged: true }).map((row) => row.label), ['b']);
  assert.deepEqual(comparisonRows(comparison, { search: 'A', onlyChanged: false }).map((row) => row.label), ['a']);
});

test('the table finds lines by any of their words, by scope, and by what is wrong with them', () => {
  const lines = [
    line('a', { label: 'Supply – Conductor', scope: 'Supply', category: 'Conductor', lane: 'supply', budgetValue: 100 }),
    line('b', { label: 'Civil – Foundation', scope: 'Civil', category: 'Foundation', budgetValue: 300, plannedStartDate: '' }),
    line('c', { label: 'Civil – Fencing', scope: 'Civil', category: 'Fencing', budgetValue: 0 }),
  ];
  const findings = [
    { key: 'dates', blocks: true, title: '', detail: '', lineIds: ['b'] },
    { key: 'budget', blocks: true, title: '', detail: '', lineIds: ['c'] },
  ];
  const ids = (filters) => baselineLineRows(lines, findings, { ...NO_LINE_FILTERS, ...filters }).map((row) => row.id);
  assert.deepEqual(ids({}), ['a', 'b', 'c']);
  assert.deepEqual(ids({ search: ' civil  fenc' }), ['c']);
  assert.deepEqual(ids({ lane: 'supply' }), ['a']);
  assert.deepEqual(ids({ show: 'attention' }), ['b', 'c']);
  assert.deepEqual(ids({ show: 'budget' }), ['c']);
  assert.deepEqual(ids({ sort: 'budget' }), ['b', 'a', 'c']);
  assert.deepEqual(ids({ sort: 'start' }).at(-1), 'b', 'an undated line is last, not first');
  assert.deepEqual(baselineLineRows(lines, findings, NO_LINE_FILTERS).map((row) => row.share), [25, 75, 0]);
});
