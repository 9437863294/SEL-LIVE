import assert from 'node:assert/strict';
import test from 'node:test';

import {
  changedRules,
  earnedByThen,
  linesNamed,
  overrideForm,
  overrideRows,
  raiseOverride,
  readOverride,
  readRules,
  readShares,
  ruleProblems,
  rulesForm,
  setTowerMeasure,
  sharesForm,
  sharesProblems,
  supplyCategories,
  supplyScopes,
  totalNote,
  towerActivityChoices,
  towerMeasureRows,
  usualRules,
  wrongChances,
} from '../src/lib/project-control-settings-form.ts';
import { groupBoqItems } from '../src/lib/project-control-boq-groups.ts';
import {
  ALL_TOWER_ACTIVITIES,
  DEFAULT_PROJECT_CONTROL_SETTINGS,
  DEFAULT_SUPPLY_EARNING_RULE,
  resolveProjectControlSettings,
  resolveSupplyEarningRule,
  validateProjectControlSettings,
} from '../src/lib/project-control-settings.ts';

const saved = resolveProjectControlSettings(undefined);
const usual = DEFAULT_SUPPLY_EARNING_RULE;
const onDelivery = { po: 0, drawing: 0, mc: 0, manufacturing: 0, inspection: 0, mdcc: 0, di: 0, grn: 100, mvac: 0 };

const line = (id, scope, category) => ({ id, 'Scope 2': scope, 'Category 1': category, QTY: 1 });
const groups = groupBoqItems([
  line('1', 'Supply', 'Conductor'),
  line('2', 'supply', 'conductor'),
  line('3', 'Supply', 'Tower 2'),
  line('4', 'Supply', 'Tower 10'),
  line('5', 'Testing', 'Tower 2'),
  line('6', 'Civil', 'Foundation'),
  line('7', 'Erection', 'Stringing'),
  line('8', 'Erection', 'Tower erection'),
  line('9', 'Erection', 'Tower erection'),
]);
const activities = [
  { key: 'erection', label: 'Tower erection', enabled: true },
  { key: 'stringing', label: 'Stringing', enabled: true },
  { key: 'opgw', label: 'OPGW', enabled: false },
];

const placesOf = (form, settings = saved) => ruleProblems(form, settings).map((problem) => problem.place);

/* ── Shares ─────────────────────────────────────────────────────────────────────────────────── */

test('shares are read as typed: a blank earns nothing, a word is not a number', () => {
  const rule = readShares({ ...sharesForm(usual), po: '', drawing: '10 %', mc: 'five' });
  assert.equal(rule.po, 0);
  assert.equal(rule.drawing, 10);
  assert.ok(Number.isNaN(rule.mc));
  assert.equal(rule.grn, 20);
});

test('the running total says what is earned once a stage is passed', () => {
  const earned = earnedByThen(usual);
  assert.equal(earned.po, 5);
  assert.equal(earned.manufacturing, 40);
  assert.equal(earned.mvac, 100);
  // A box that cannot be read adds nothing instead of breaking every figure below it.
  assert.equal(earnedByThen({ ...usual, mc: NaN }).mvac, 95);
});

test('a total is spoken of in what is left to give out, without rounding noise', () => {
  assert.equal(totalNote(100), '');
  assert.equal(totalNote(95), '5% still to give out');
  assert.equal(totalNote(100.1), '0.1% too much');
});

test('a share that cannot be read is reported at its box, and the total only once all can', () => {
  assert.deepEqual(Object.keys(sharesProblems({ ...usual, mc: NaN })), ['mc']);
  assert.match(sharesProblems({ ...usual, mvac: 0 }).total, /add up to 90%/);
  assert.deepEqual(sharesProblems(usual), {});
});

/* ── Rules for some items ───────────────────────────────────────────────────────────────────── */

test('scopes and categories come from the supply lines only, once each and in order', () => {
  assert.deepEqual(supplyScopes(groups), ['Supply', 'Testing']);
  assert.deepEqual(supplyCategories(groups, ''), ['Conductor', 'Tower 2', 'Tower 10']);
  assert.deepEqual(supplyCategories(groups, 'testing'), ['Tower 2']);
});

test('the lines a rule names are counted whichever part of the name is left open', () => {
  assert.equal(linesNamed(groups, { scope2: 'Supply', category1: 'Conductor' }), 2);
  assert.equal(linesNamed(groups, { category1: 'tower 2' }), 2);
  assert.equal(linesNamed(groups, {}), 5);
  assert.equal(linesNamed(groups, { scope2: 'Civil' }), 0);
});

test('a rule has to name something, once, and its shares have to make 100', () => {
  const blank = readOverride(overrideForm({ rule: usual }), []);
  assert.match(blank.problems.named, /Choose a scope/);

  const form = { ...overrideForm({ rule: usual }), scope2: 'Supply', category1: 'Conductor' };
  assert.deepEqual(readOverride(form, []), {
    override: { scope2: 'Supply', category1: 'Conductor', rule: usual },
    problems: {},
  });
  assert.match(readOverride(form, [{ scope2: 'SUPPLY', category1: 'conductor ', rule: usual }]).problems.named, /already a rule/);
  // The same category under any scope is another rule.
  assert.equal(readOverride(form, [{ category1: 'Conductor', rule: usual }]).problems.named, undefined);
  assert.match(readOverride({ ...form, shares: { ...form.shares, po: '50' } }, []).problems.total, /145%/);
});

test('a rule is shown with the lines it decides, not all those it names', () => {
  const overrides = [
    { scope2: 'Supply', rule: { ...usual } },
    { scope2: 'Supply', category1: 'Conductor', rule: onDelivery },
    { category1: 'Tower 2', rule: { ...usual } },
    { category1: 'Bolts', rule: { ...usual } },
  ];
  assert.deepEqual(overrideRows(overrides, groups).map((row) => row.lines), [2, 2, 1, 0]);
  // Supply – Tower 2 fits one rule by its scope and another by its category: the one higher up decides.
  const raised = raiseOverride(raiseOverride(overrides, 2), 1);
  assert.deepEqual(raised.map((override) => override.category1 ?? override.scope2), ['Tower 2', 'Supply', 'Conductor', 'Bolts']);
  assert.deepEqual(overrideRows(raised, groups).map((row) => row.lines), [2, 1, 2, 0]);
  // Whatever the table says, the measuring says too.
  assert.equal(
    resolveSupplyEarningRule({ ...saved, supplyEarningOverrides: raised }, { scope2: 'Supply', category1: 'Tower 2' }),
    raised[0].rule,
  );
});

test('without the BOQ a rule still shows, with no count of lines instead of none', () => {
  const [row] = overrideRows([{ scope2: 'Supply', rule: usual }], null);
  assert.equal('lines' in row, false);
  assert.equal(row.problem, undefined);
});

test('raising the first rule changes nothing', () => {
  const overrides = [{ scope2: 'A', rule: usual }, { scope2: 'B', rule: usual }];
  assert.deepEqual(raiseOverride(overrides, 0), overrides);
  assert.deepEqual(raiseOverride(overrides, 1).map((override) => override.scope2), ['B', 'A']);
});

test('whatever the library refuses in a stored rule is on the page as well', () => {
  const stored = [
    { scope2: 'Supply', rule: { ...usual, po: 0 } },
    { scope2: 'supply', rule: usual },
  ];
  const settings = { ...saved, supplyEarningOverrides: stored };
  assert.equal(validateProjectControlSettings(settings).length, 2);
  const problems = ruleProblems(rulesForm(settings), settings);
  assert.deepEqual(problems.map((problem) => problem.place), ['overrides', 'overrides']);
  assert.match(problems[0].message, /for Supply add up to 95%/);
  assert.match(problems[1].message, /more than one rule/);
  const ids = overrideRows(stored, groups).map((row) => row.id);
  assert.equal(new Set(ids).size, 2);
});

/* ── Erection by tower ──────────────────────────────────────────────────────────────────────── */

test('every erection group is listed with what measures it, and links left behind come last', () => {
  const rows = towerMeasureRows(
    groups,
    [
      { groupKey: 'erection|stringing', activity: 'opgw' },
      { groupKey: 'erection|earthing', activity: 'erection' },
      { groupKey: 'erection|tower erection', activity: ALL_TOWER_ACTIVITIES },
    ],
    activities,
  );
  assert.deepEqual(rows.map((row) => [row.id, row.lines, row.activity]), [
    ['erection|stringing', 1, 'opgw'],
    ['erection|tower erection', 2, '*'],
    ['erection|earthing', undefined, 'erection'],
  ]);
  assert.match(rows[0].problem, /no longer uses this activity/);
  assert.equal(rows[1].problem, undefined);
  assert.equal(rows[2].label, 'erection – earthing');
  assert.match(rows[2].problem, /does nothing/);
});

test('a link is not called lost when Tower Progress could not be read', () => {
  const [row] = towerMeasureRows(groups, [{ groupKey: 'erection|stringing', activity: 'opgw' }], null);
  assert.equal(row.problem, undefined);
});

test('the choice offers what Tower Progress uses, and keeps the one already made', () => {
  assert.deepEqual(towerActivityChoices(activities, '').map((choice) => choice.value), ['*', 'erection', 'stringing']);
  assert.deepEqual(towerActivityChoices(activities, 'opgw').at(-1), { value: 'opgw', label: 'OPGW (not in use)' });
  assert.deepEqual(towerActivityChoices(activities, 'gone').at(-1), { value: 'gone', label: 'gone (not in use)' });
  assert.equal(towerActivityChoices(activities, '*').length, 3);
});

test('linking a group replaces the link it had, and unlinking takes it out', () => {
  const one = setTowerMeasure([], 'g', 'erection');
  assert.deepEqual(one, [{ groupKey: 'g', activity: 'erection' }]);
  assert.deepEqual(setTowerMeasure(one, 'g', 'stringing'), [{ groupKey: 'g', activity: 'stringing' }]);
  assert.deepEqual(setTowerMeasure(one, 'g', ''), []);
});

/* ── The page ───────────────────────────────────────────────────────────────────────────────── */

test('the form of any saved settings reads back as the same settings, with nothing to save', () => {
  const settings = resolveProjectControlSettings({
    supplyEarningRule: { po: 7.5, mvac: 7.5 },
    supplyEarningOverrides: [{ scope2: 'Supply', rule: onDelivery }],
    towerMeasures: [{ groupKey: 'b', activity: '*' }, { groupKey: 'a', activity: 'erection' }],
    probabilityBands: { 1: 5 },
    fundingAvailable: 1200,
    closeOnVerifiedProgress: false,
  });
  const form = rulesForm(settings);
  assert.deepEqual(readRules(form, settings), settings);
  assert.deepEqual(changedRules(form, settings), []);
  assert.deepEqual(ruleProblems(form, settings), []);
  // Typed differently, worth the same.
  assert.deepEqual(changedRules({ ...form, spiRedBelow: '.95 ', riskCriticalScore: '15' }, settings), []);
  assert.deepEqual(
    changedRules({ ...form, towerMeasures: [...form.towerMeasures].reverse() }, settings),
    [],
  );
});

test('what has changed is named, also when it cannot be read', () => {
  const form = rulesForm(saved);
  assert.deepEqual(changedRules({ ...form, spiRedBelow: 'x' }, saved), ['warnings']);
  assert.deepEqual(
    changedRules(
      {
        ...form,
        shares: { ...form.shares, po: '10' },
        closeOnVerifiedProgress: false,
        overrides: [{ scope2: 'Supply', rule: usual }],
      },
      saved,
    ),
    ['supply stages', 'saved months', 'rules for some items'],
  );
  assert.deepEqual(changedRules(usualRules(), DEFAULT_PROJECT_CONTROL_SETTINGS), []);
});

test('problems come in the order they are met on the page, each at its own box', () => {
  const form = rulesForm(saved);
  assert.deepEqual(
    placesOf({
      ...form,
      shares: { ...form.shares, mvac: 'x', po: '-1' },
      spiRedBelow: '',
      cpiRedBelow: '3',
      chances: { ...form.chances, 3: '20' },
      riskCriticalScore: '12.5',
      overrides: [{ scope2: 'Supply', rule: { ...usual, po: 6 } }],
    }),
    ['po', 'mvac', 'spiRedBelow', 'cpiRedBelow', 'chances', 'riskCriticalScore', 'overrides'],
  );
  assert.deepEqual(placesOf({ ...form, shares: { ...form.shares, mvac: '9' } }), ['total']);
  assert.deepEqual(placesOf({ ...form, cpiRedBelow: '0' }), ['cpiRedBelow']);
  assert.deepEqual(placesOf({ ...form, spiRedBelow: '1' }), []);
  assert.deepEqual(placesOf({ ...form, spiRedBelow: '1.2' }), ['spiRedBelow'], 'work ahead of the plan would be called behind');
  assert.deepEqual(placesOf({ ...form, riskCriticalScore: '26' }), ['riskCriticalScore']);
});

test('a setting that is not on the page never stops it from being saved', () => {
  const settings = { ...saved, bestCaseCollectionDays: 90, worstCaseCollectionDays: 30 };
  assert.equal(validateProjectControlSettings(settings).length, 1);
  assert.deepEqual(ruleProblems(rulesForm(settings), settings), []);
});

test('the chances to look at are those that are no percentage or fall as the score rises', () => {
  const { chances } = rulesForm(saved);
  assert.deepEqual(wrongChances(chances), []);
  assert.deepEqual(wrongChances({ ...chances, 2: '5' }), [2]);
  assert.deepEqual(wrongChances({ ...chances, 1: '', 5: '101' }), [1, 5]);
  assert.deepEqual(wrongChances({ ...chances, 4: '50' }), []);
});
