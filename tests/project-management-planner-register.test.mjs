import assert from 'node:assert/strict';
import test from 'node:test';

const { filterPlannerRows, isPlannerDate, plannerChoices, plannerExportRows, plannerItems, plannerRows, sortPlannerRows } =
  await import('../src/lib/project-management-planner-register.ts');

const today = new Date(2026, 11, 23);
const boq = (id, data = {}) => ({
  id,
  'BOQ SL No': id,
  Description: `Item ${id}`,
  Unit: 'Nos',
  QTY: '100',
  'Budget Price': 10,
  'Scope 1': 'Line A',
  'Scope 2': 'Supply',
  ...data,
});
const rowsOf = (items, { indented = [], dates = [], lead = 45 } = {}) =>
  plannerRows(plannerItems(items, new Map(indented)), new Map(dates), lead, today);
const ids = (rows) => rows.map((row) => row.id);

test('only what can be supplied is planned, in the order of the BOQ', () => {
  const items = plannerItems(
    [
      boq('10'),
      boq('2', { 'Scope 2': ' supply ' }),
      boq('3', { 'Scope 2': 'Civil' }),
      // A section heading has neither unit nor quantity.
      boq('1', { Unit: '', QTY: '' }),
      // Nor has this one in the BOQ, but its variation order gave it one.
      boq('11', { Unit: '', QTY: '', variationApprovedQty: 6 }),
      boq('4.10'),
      boq('4.2'),
    ],
    new Map(),
  );
  assert.deepEqual(ids(items), ['2', '4.2', '4.10', '10', '11']);
});

test('the requirement is the survey, or else the BOQ, with variation and less what is indented', () => {
  const [plain, surveyed, over] = rowsOf(
    [boq('1'), boq('2', { surveyedQty: 80, variationApprovedQty: 5 }), boq('3')],
    { indented: [['1', 30], ['2', 10], ['3', 120]] },
  );
  assert.deepEqual([plain.netRequirement, plain.value, plain.surveyedQty], [70, 700, null]);
  assert.deepEqual([surveyed.netRequirement, surveyed.boqQty, surveyed.variationQty], [75, 100, 5]);
  assert.deepEqual([over.netRequirement, over.status], [0, 'Fully Indented']);
});

test('the extra approved for what a survey found is not required a second time', () => {
  const [covered, partly] = rowsOf(
    [
      boq('1', { surveyedQty: 120, variationApprovedQty: 20 }),
      boq('2', { surveyedQty: 110, variationApprovedQty: 20 }),
    ],
    { indented: [['1', 20]] },
  );
  assert.deepEqual([covered.netRequirement, covered.variationQty], [100, 0]);
  assert.deepEqual([partly.netRequirement, partly.variationQty], [120, 10]);
});

test('an item without a quantity is not called fully indented', () => {
  const [none, extra, zeroSurvey] = rowsOf([
    boq('1', { QTY: '' }),
    boq('2', { QTY: 0, variationApprovedQty: 4 }),
    boq('3', { surveyedQty: 0 }),
  ]);
  assert.equal(none.status, 'No Quantity');
  assert.deepEqual([extra.status, extra.netRequirement], ['Not Scheduled', 4]);
  assert.equal(zeroSurvey.status, 'No Quantity');
});

test('the date set on screen counts before the stored one', () => {
  const items = [boq('1', { requiredAtSiteDate: '2027-06-01' }), boq('2', { requiredAtSiteDate: '2027-06-01' })];
  const [stored, changed] = rowsOf(items, { dates: [['2', '2027-01-20']] });
  assert.deepEqual([stored.indentBy, stored.status, stored.daysLate], ['2027-04-17', 'Clear', 0]);
  assert.deepEqual([changed.indentBy, changed.status, changed.daysLate], ['2026-12-06', 'Late', 17]);
  const [cleared] = rowsOf(items, { dates: [['1', '']] });
  assert.deepEqual([cleared.requiredDate, cleared.indentBy, cleared.status], ['', null, 'Not Scheduled']);
});

test('half-typed years are not dates', () => {
  assert.deepEqual(
    ['', '2026-12-25', '0002-12-25', '0202-12-25', '2026-13-01', '2026-12', '12026-01-01'].map(isPlannerDate),
    [true, true, false, false, false, false, false],
  );
});

test('the list is searched by every word and filtered by status and scope', () => {
  const rows = rowsOf([
    boq('1', { Description: 'Angle 65x65x6 galvanised' }),
    boq('2', { Description: 'Angle 45x45x5', 'Scope 1': 'Line B', requiredAtSiteDate: '2026-12-31' }),
    boq('3', { Description: 'Insulator', 'Scope 1': '' }),
  ]);
  const all = { search: '', status: '', scope: '', category: '' };
  assert.deepEqual(ids(filterPlannerRows(rows, { ...all, search: 'ANGLE 65' })), ['1']);
  assert.deepEqual(ids(filterPlannerRows(rows, { ...all, status: 'Late' })), ['2']);
  assert.deepEqual(ids(filterPlannerRows(rows, { ...all, status: 'Late' }, new Set(['3']))), ['2', '3']);
  assert.deepEqual(ids(filterPlannerRows(rows, { ...all, status: 'Late', scope: 'Line B' }, new Set(['3']))), ['2']);
  assert.deepEqual(ids(filterPlannerRows(rows, { ...all, scope: 'Line A' })), ['1']);
  assert.deepEqual(ids(filterPlannerRows(rows, all)), ['1', '2', '3']);
  assert.deepEqual(plannerChoices(rows, 'scope'), ['Line A', 'Line B']);
  assert.deepEqual(plannerChoices(rows, 'category'), []);
});

test('sorted by date, what is still needed comes first and what is done last', () => {
  const rows = rowsOf(
    [
      boq('1', { requiredAtSiteDate: '2026-12-01' }),
      boq('2'),
      boq('3', { requiredAtSiteDate: '2027-08-01', 'Budget Price': 1 }),
      boq('4', { requiredAtSiteDate: '2027-02-01', 'Budget Price': 50 }),
    ],
    { indented: [['1', 100]] },
  );
  assert.deepEqual(ids(sortPlannerRows(rows, 'indentBy')), ['4', '3', '2', '1']);
  assert.deepEqual(ids(sortPlannerRows(rows, 'value')), ['4', '2', '3', '1']);
  assert.deepEqual(ids(sortPlannerRows(rows, 'boq')), ['1', '2', '3', '4']);
});

test('the export leaves empty what is not known and writes real dates', () => {
  const [late, open] = plannerExportRows(
    rowsOf([boq('1', { requiredAtSiteDate: '2027-01-20' }), boq('2', { surveyedQty: 0, variationApprovedQty: 1 })]),
  );
  assert.equal(late.requiredDate.toISOString(), '2027-01-20T00:00:00.000Z');
  assert.deepEqual([late.surveyedQty, late.daysLate, late.status], ['', 17, 'Late']);
  // Surveyed at nothing is a finding, not a gap.
  assert.deepEqual([open.surveyedQty, open.requiredDate, open.indentBy, open.daysLate], [0, '', '', '']);
});
