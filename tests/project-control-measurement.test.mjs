import test from 'node:test';
import assert from 'node:assert/strict';
import {
  measureProgress,
  readMeasuredQuantities,
  readSupplyFacts,
  readTowerFacts,
} from '../src/lib/project-control-measurement.ts';
import {
  computeLineProgress,
  computeSupplyEarnedPct,
} from '../src/lib/project-control-progress.ts';
import {
  ALL_TOWER_ACTIVITIES,
  DEFAULT_PROJECT_CONTROL_SETTINGS,
  DEFAULT_SUPPLY_EARNING_RULE,
  resolveProjectControlSettings,
  validateProjectControlSettings,
} from '../src/lib/project-control-settings.ts';
import { defaultTowerActivityConfig, readTower } from '../src/lib/project-management-tower-progress.ts';

const boqItem = (id, overrides = {}) => ({
  id,
  'BOQ SL No': id,
  'Scope 1': 'Line',
  'Scope 2': 'Supply',
  'Category 1': 'Conductor',
  Unit: 'Nos',
  QTY: 100,
  'Total Budget Price': 1000,
  'Total Amount': 1200,
  ...overrides,
});

const registers = (overrides = {}) => ({
  boqItems: [boqItem('a')],
  purchaseOrders: [],
  drawings: [],
  clearances: [],
  inspections: [],
  mdccRecords: [],
  dispatches: [],
  receipts: [],
  acceptances: [],
  mcHeaders: [],
  mcItems: [],
  mdccDocs: [],
  mdccItems: [],
  jmcEntries: [],
  towerLine: null,
  ...overrides,
});

const order = (qty, overrides = {}, status = 'Issued') => ({
  id: 'po1',
  poNumber: 'PO-1',
  status,
  items: [{ poLineId: 'l1', description: 'Conductor', unit: 'Nos', qty, rate: 1, amount: qty, boqItemId: 'a', ...overrides }],
});

const jmc = (id, certifiedQty, executedQty = certifiedQty, overrides = {}) => ({
  id: `jmc-${id}`,
  jmcNo: `JMC-${id}`,
  status: 'Certified',
  items: [{ 'BOQ SL No': id, 'Scope 1': 'Line', 'Scope 2': 'Civil', executedQty, certifiedQty, ...overrides }],
});

const shares = (input) => readSupplyFacts(input).get('a')?.shares;

/* ── Supply ─────────────────────────────────────────────────────────────────────────────────── */

test('a stage earns for the quantity that has passed it, not for having a record', () => {
  // The gate record reads "Received" after the first one of a hundred.
  const received = shares(
    registers({
      purchaseOrders: [order(100)],
      receipts: [{ id: 'a', status: 'Received Clean', acceptedQty: 1, source: 'supplyDocument' }],
    }),
  );
  assert.equal(received.po, 1);
  assert.equal(received.grn, 0.01);
  assert.equal(received.mvac, 0);
});

test('a line half ordered cannot earn more than half, whatever happens to that half', () => {
  const facts = readSupplyFacts(
    registers({
      purchaseOrders: [order(50)],
      clearances: [{ id: 'a', status: 'Cleared', source: 'mcDocument' }],
      mcHeaders: [{ id: 'mc1', status: 'Approved' }],
      mcItems: [{ id: 'i1', mcId: 'mc1', poId: 'po1', poLineId: 'l1', currentMcQty: 50, status: 'Approved' }],
      inspections: [{ id: 'a', status: 'Passed', qtyAccepted: 50 }],
      mdccDocs: [{ id: 'm1', status: 'Completed' }],
      mdccItems: [{ id: 'mi1', docId: 'm1', stage: 'mdcc', poId: 'po1', poLineId: 'l1', presentedQty: 50, acceptedQty: 50, status: 'Accepted' }],
      dispatches: [{ id: 'a', status: 'Dispatched', dispatchQty: 50 }],
      receipts: [{ id: 'a', status: 'Received Clean', acceptedQty: 50 }],
      acceptances: [{ id: 'a', status: 'Signed', qtyAccepted: 50 }],
    }),
  ).get('a');
  assert.deepEqual(new Set(Object.values(facts.shares)), new Set([0.5]));
  assert.equal(computeSupplyEarnedPct(facts, DEFAULT_SUPPLY_EARNING_RULE), 50);
});

test('approved variations raise what the whole line is', () => {
  const input = registers({
    boqItems: [boqItem('a', { variationApprovedQty: 100 })],
    purchaseOrders: [order(100)],
  });
  assert.equal(shares(input).po, 0.5);
});

test('ordering more than the BOQ asks for earns the line once, not twice', () => {
  assert.equal(shares(registers({ purchaseOrders: [order(300)] })).po, 1);
});

test('a line bought in other units is held against what was ordered', () => {
  // One LS of earthing, ordered as 40 rods: 10 received is a quarter of it, not ten times it.
  const input = registers({
    boqItems: [boqItem('a', { Unit: 'LS', QTY: 1 })],
    purchaseOrders: [order(40, { unit: 'Nos' })],
    receipts: [{ id: 'a', status: 'Received Clean', acceptedQty: 10 }],
  });
  assert.equal(shares(input).po, 1);
  assert.equal(shares(input).grn, 0.25);
});

test('drafts, cancelled orders and cancelled quantity are not ordered', () => {
  assert.equal(readSupplyFacts(registers({ purchaseOrders: [order(100, {}, 'Draft'), order(100, {}, 'Cancelled')] })).size, 0);
  assert.equal(shares(registers({ purchaseOrders: [order(100, { cancelledQty: 75 })] })).po, 0.25);
});

test('a record typed on an old register has no quantity, and covers the line', () => {
  const typed = shares(
    registers({
      clearances: [{ id: 'a', status: 'Cleared' }],
      inspections: [{ id: 'a', status: 'Passed' }],
      mdccRecords: [{ id: 'a', status: 'Issued' }],
      dispatches: [{ id: 'a', status: 'Dispatched' }],
    }),
  );
  assert.deepEqual([typed.mc, typed.inspection, typed.mdcc, typed.di], [1, 1, 1, 1]);
});

test('material received and turned away earns nothing', () => {
  const refused = shares(
    registers({ receipts: [{ id: 'a', status: 'Received with Discrepancy', receivedQty: 100, acceptedQty: 0 }] }),
  );
  assert.equal(refused.grn, 0);
});

test('a gate still open earns nothing', () => {
  const open = shares(
    registers({
      purchaseOrders: [order(100)],
      clearances: [{ id: 'a', status: 'Pending' }],
      inspections: [{ id: 'a', status: 'Requested', qtyAccepted: 0 }],
      mdccRecords: [{ id: 'a', status: 'Requested' }],
      dispatches: [{ id: 'a', status: 'Issued', dispatchQty: 0 }],
      acceptances: [{ id: 'a', status: 'Held', qtyAccepted: 40 }],
    }),
  );
  assert.deepEqual([open.mc, open.manufacturing, open.inspection, open.mdcc, open.di, open.mvac], [0, 0, 0, 0, 0, 0]);
});

test('what has been inspected or received has been made, so a finished line reaches 100%', () => {
  const facts = readSupplyFacts(
    registers({
      purchaseOrders: [order(100)],
      clearances: [{ id: 'a', status: 'Cleared' }],
      inspections: [{ id: 'a', status: 'Passed', qtyAccepted: 100 }],
      mdccRecords: [{ id: 'a', status: 'Issued' }],
      dispatches: [{ id: 'a', status: 'Dispatched', dispatchQty: 100 }],
      receipts: [{ id: 'a', status: 'Received Clean', acceptedQty: 100 }],
      acceptances: [{ id: 'a', status: 'Signed', qtyAccepted: 100 }],
    }),
  ).get('a');
  assert.equal(computeSupplyEarnedPct(facts, DEFAULT_SUPPLY_EARNING_RULE), 100);
});

test('an item bought without inspection is not held back by the inspection it never has', () => {
  const direct = readSupplyFacts(
    registers({
      boqItems: [boqItem('a', { 'Inspection Required': 'No' })],
      purchaseOrders: [order(100)],
      clearances: [{ id: 'a', status: 'Cleared' }],
      dispatches: [{ id: 'a', status: 'Dispatched', dispatchQty: 100 }],
      receipts: [{ id: 'a', status: 'Received Clean', acceptedQty: 100 }],
      acceptances: [{ id: 'a', status: 'Signed', qtyAccepted: 100 }],
    }),
  ).get('a');
  assert.equal(direct.inspectionRequired, false);
  assert.equal(computeSupplyEarnedPct(direct, DEFAULT_SUPPLY_EARNING_RULE), 100);
});

test('a drawing counts only for an item on the drawing list', () => {
  const tracked = readSupplyFacts(
    registers({
      boqItems: [boqItem('a', { MDL: 'Yes' })],
      drawings: [{ id: 'a', boqItemId: 'a', status: 'Approved', revisions: [] }],
    }),
  ).get('a');
  assert.deepEqual([tracked.drawingRequired, tracked.drawingApproved], [true, true]);
  assert.equal(readSupplyFacts(registers({ purchaseOrders: [order(100)] })).get('a').drawingRequired, false);
});

/* ── JMC ────────────────────────────────────────────────────────────────────────────────────── */

test('civil earns certified quantity, and shows what is measured and not certified', () => {
  const progress = measureProgress(
    registers({
      boqItems: [boqItem('c', { 'Scope 2': 'Civil', 'Category 1': 'Foundation' })],
      jmcEntries: [jmc('c', 30, 50), { ...jmc('c', 40), status: 'Rejected' }],
    }),
    DEFAULT_PROJECT_CONTROL_SETTINGS,
    'budget',
  ).progress.get('civil|foundation');
  assert.equal(progress.earned, 0.3);
  assert.equal(progress.verified, 0.3);
  assert.equal(progress.uncertified, 0.2);
  assert.equal(progress.source, 'jmc');
});

test('two lines a JMC cannot tell apart share the quantity instead of both claiming it', () => {
  const twins = [
    boqItem('x', { 'BOQ SL No': '4.1', 'Scope 2': 'Civil', QTY: 60 }),
    boqItem('y', { 'BOQ SL No': '4.1', 'Scope 2': 'Civil', QTY: 40 }),
  ];
  const measured = readMeasuredQuantities({ boqItems: twins, jmcEntries: [jmc('4.1', 50)] });
  assert.deepEqual(measured.get('x'), { certifiedQty: 50, executedQty: 50, approvedQty: 100 });
  assert.deepEqual(measured.get('x'), measured.get('y'));
});

test('erection is measured by JMC as civil is, until somebody links it to Tower Progress', () => {
  const erection = boqItem('e', { 'Scope 2': 'Erection', 'Category 1': 'Stringing', Unit: 'km', QTY: 20 });
  const { progress } = measureProgress(
    registers({ boqItems: [erection], jmcEntries: [jmc('e', 5, 5, { 'Scope 2': 'Erection' })] }),
    DEFAULT_PROJECT_CONTROL_SETTINGS,
    'budget',
  );
  assert.equal(progress.get('erection|stringing').earned, 0.25);
  assert.equal(progress.get('erection|stringing').source, 'jmc');
});

/* ── Tower Progress ─────────────────────────────────────────────────────────────────────────── */

const tower = (towerNo, activities = {}, overrides = {}) => readTower(`t${towerNo}`, { towerNo: String(towerNo), activities, ...overrides });
const activities = defaultTowerActivityConfig();
const erectionKey = activities.find((entry) => entry.measure === 'tower' && /erection/i.test(entry.label)).key;
const spanKey = activities.find((entry) => entry.measure === 'span').key;

test('a tower activity earns full, half or nothing, as Tower Progress credits it', () => {
  const line = {
    activities,
    towers: [
      tower(1, { [erectionKey]: { status: 'Completed', verificationState: 'Approved' } }),
      tower(2, { [erectionKey]: { status: 'In Progress' } }),
      tower(3),
      tower(4, {}, { kind: 'bay' }),
    ],
  };
  const facts = readTowerFacts(erectionKey, line);
  assert.deepEqual(facts.map((fact) => fact.progressPct), [100, 50, 0], 'a bay takes no tower work');
  assert.deepEqual(facts.map((fact) => fact.verifiedProgressPct), [100, 50, 0]);
});

test('work waiting for a checker is earned and shown as unverified', () => {
  const line = {
    activities,
    towers: [
      tower(1, { [erectionKey]: { status: 'Under Verification', verificationState: 'Pending' } }),
      tower(2, { [erectionKey]: { status: 'Completed' } }),
    ],
  };
  const facts = readTowerFacts(erectionKey, line);
  assert.deepEqual(facts.map((fact) => fact.progressPct), [100, 100]);
  assert.deepEqual(facts.map((fact) => fact.verifiedProgressPct), [0, 100]);

  const whole = readTowerFacts(ALL_TOWER_ACTIVITIES, line);
  assert.ok(whole[0].progressPct > 0);
  assert.equal(whole[0].verifiedProgressPct, 0);
  assert.equal(whole[1].verifiedProgressPct, whole[1].progressPct);
});

test('spans weigh by length when every one has a length, and equally when one has not', () => {
  const strung = { [spanKey]: { status: 'Completed' } };
  const measured = [
    tower(1, strung, { spanToNextM: 300, sequence: 1 }),
    tower(2, {}, { spanToNextM: 100, sequence: 2 }),
    tower(3, {}, { sequence: 3 }),
  ];
  const settings = { ...DEFAULT_PROJECT_CONTROL_SETTINGS, towerMeasures: [{ groupKey: 'erection|stringing', activity: spanKey }] };
  const earned = (towers) =>
    measureProgress(
      registers({
        boqItems: [boqItem('e', { 'Scope 2': 'Erection', 'Category 1': 'Stringing' })],
        towerLine: { towers, activities },
      }),
      settings,
      'budget',
    ).progress.get('erection|stringing').earned;
  assert.equal(earned(measured), 0.75);
  assert.equal(earned([measured[0], tower(2, {}, { sequence: 2 }), measured[2]]), 0.5);
});

test('a group linked to an activity the project does not run cannot be measured, and says why', () => {
  const settings = { ...DEFAULT_PROJECT_CONTROL_SETTINGS, towerMeasures: [{ groupKey: 'erection|stringing', activity: 'gone' }] };
  const { progress } = measureProgress(
    registers({
      boqItems: [boqItem('e', { 'Scope 2': 'Erection', 'Category 1': 'Stringing' })],
      towerLine: { towers: [tower(1)], activities },
    }),
    settings,
    'budget',
  );
  const group = progress.get('erection|stringing');
  assert.equal(group.earned, undefined);
  assert.match(group.problem, /Tower Progress/);
});

/* ── Groups ─────────────────────────────────────────────────────────────────────────────────── */

test('lines weigh by value inside their group', () => {
  const { progress } = measureProgress(
    registers({
      boqItems: [
        boqItem('big', { 'Scope 2': 'Civil', 'Total Budget Price': 9000 }),
        boqItem('small', { 'Scope 2': 'Civil', 'Total Budget Price': 1000 }),
      ],
      jmcEntries: [jmc('small', 100)],
    }),
    DEFAULT_PROJECT_CONTROL_SETTINGS,
    'budget',
  );
  assert.equal(progress.get('civil|conductor').earned, 0.1, 'not the 50% a mean of the two would give');
});

test('a group with no price on one basis is weighed by the other, and with none at all by nothing', () => {
  const unpriced = { 'Scope 2': 'Civil', 'Total Budget Price': '', 'Budget Price': '' };
  const input = registers({
    boqItems: [
      boqItem('c', unpriced),
      boqItem('d', { ...unpriced, 'Category 1': 'Roads', 'Total Amount': '', 'Unit Rate': '' }),
    ],
    jmcEntries: [jmc('c', 50), jmc('d', 50)],
  });
  const { progress } = measureProgress(input, DEFAULT_PROJECT_CONTROL_SETTINGS, 'budget');
  assert.equal(progress.get('civil|conductor').earned, 0.5);
  assert.equal(progress.get('civil|roads').earned, undefined);
  assert.match(progress.get('civil|roads').problem, /has a price/);
});

test('a scope no register records is unknown, not zero, until something is recorded for it', () => {
  const testing = boqItem('a', { 'Scope 2': 'Testing', 'Category 1': '' });
  const none = measureProgress(registers({ boqItems: [testing] }), DEFAULT_PROJECT_CONTROL_SETTINGS, 'budget');
  assert.equal(none.progress.get('testing|').earned, undefined);
  assert.match(none.progress.get('testing|').problem, /Testing/);
  const ordered = measureProgress(
    registers({ boqItems: [testing], purchaseOrders: [order(100)] }),
    DEFAULT_PROJECT_CONTROL_SETTINGS,
    'budget',
  );
  assert.ok(ordered.progress.get('testing|').earned > 0);
});

test('a supply group nothing is ordered for has earned nothing, which is known', () => {
  const { progress } = measureProgress(registers(), DEFAULT_PROJECT_CONTROL_SETTINGS, 'budget');
  assert.equal(progress.get('supply|conductor').earned, 0);
});

test('an override changes only the group it names', () => {
  const settings = {
    ...DEFAULT_PROJECT_CONTROL_SETTINGS,
    supplyEarningOverrides: [{ category1: 'Conductor', rule: { ...DEFAULT_SUPPLY_EARNING_RULE, po: 30, manufacturing: 0 } }],
  };
  const { progress } = measureProgress(
    registers({
      boqItems: [boqItem('a'), boqItem('b', { 'Category 1': 'Hardware' })],
      purchaseOrders: [order(100), { ...order(100, { boqItemId: 'b' }), id: 'po2' }],
    }),
    settings,
    'budget',
  );
  // Neither is on the drawing list, so the drawing's 5% is shared among the stages that apply.
  assert.ok(progress.get('supply|conductor').earned > 0.3);
  assert.ok(progress.get('supply|hardware').earned < 0.06);
});

/* ── The library's own extensions ───────────────────────────────────────────────────────────── */

test('a line’s value can be given on the plan’s own basis', () => {
  const progress = computeLineProgress(
    { boqItemId: 'c', boqItem: boqItem('c', { 'Scope 2': 'Civil' }), budgetValue: 800, civil: { certifiedQty: 50, approvedQty: 100 } },
    DEFAULT_PROJECT_CONTROL_SETTINGS,
  );
  assert.equal(progress.budgetValue, 800);
  assert.equal(progress.earnedValue, 400);
});

test('tower links are read once per group and survive a damaged document', () => {
  const settings = resolveProjectControlSettings({
    towerMeasures: [{ groupKey: 'g', activity: 'erection' }, { groupKey: 'g', activity: 'opgw' }, { groupKey: '' }, null],
  });
  assert.deepEqual(settings.towerMeasures, [{ groupKey: 'g', activity: 'erection' }]);
  assert.deepEqual(resolveProjectControlSettings({ towerMeasures: 'x' }).towerMeasures, []);
});

test('probability bands stay between 0 and 100 and never fall as the score rises', () => {
  const check = (probabilityBands) =>
    validateProjectControlSettings({ ...DEFAULT_PROJECT_CONTROL_SETTINGS, probabilityBands }).map((error) => error.field);
  assert.deepEqual(check({ 1: 10, 2: 30, 3: 50, 4: 70, 5: 90 }), []);
  assert.deepEqual(check({ 1: 10, 2: 30, 3: 20, 4: 70, 5: 90 }), ['probabilityBands']);
  assert.deepEqual(check({ 1: 10, 2: 30, 3: 50, 4: 70, 5: 120 }), ['probabilityBands']);
  assert.deepEqual(check({ 1: NaN, 2: 30, 3: 50, 4: 70, 5: 90 }), ['probabilityBands']);
});
