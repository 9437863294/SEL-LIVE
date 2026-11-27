import assert from 'node:assert/strict';
import test from 'node:test';

const site = await import('../src/lib/project-management-dpr-site.ts');
const { buildDprPlan, dprCalendar, defaultDprSettings, indexDprActuals } = await import(
  '../src/lib/project-management-dpr-plan.ts'
);

// November 2026: the 1st is a Sunday, so Sundays are 1, 8, 15, 22, 29 and Saturdays 7, 14, 21, 28.
const weekly = { frequency: 'weekly', weekdays: [6] };
const daily = { frequency: 'daily', weekdays: [] };
const settings = {
  ...defaultDprSettings(),
  weeklyOff: [0],
  recordingSchedule: { Civil: weekly, Erection: daily, Supply: daily },
};

const items = [
  { id: 'pcc', scope: 'Civil', boqSlNo: '2.2', description: 'PCC M10', unit: 'Cum', boqQty: 1000, rate: 5000 },
  { id: 'exc', scope: 'Civil', boqSlNo: '3.1', description: 'Excavation', unit: 'Cum', boqQty: 2000 },
  { id: 'blk', scope: 'Civil', boqSlNo: '4.1', description: 'Blockwork', unit: 'Cum', boqQty: 100 },
  { id: 'twr', scope: 'Erection', boqSlNo: '7.1', description: 'Tower erection', unit: 'MT', boqQty: 500 },
  { id: 'pit', scope: 'Civil', boqSlNo: '5', description: 'Earth pits', unit: 'Nos', boqQty: 20 },
];
const itemMap = new Map(items.map((item) => [item.id, item]));
const projection = (id, boqItemId, startDate, endDate, plannedQty) => ({
  id,
  scope: itemMap.get(boqItemId).scope,
  boqItemId,
  unit: itemMap.get(boqItemId).unit,
  startDate,
  endDate,
  plannedQty,
  distribution: 'even',
});
const plan = buildDprPlan(
  [
    // A month's projection: 25 working days in November with Sundays off, so 1 a day.
    projection('t1', 'pcc', '2026-11-01', '2026-11-30', 25),
    // Two weekly ones: the month's target is whatever they plan in it.
    projection('t2', 'exc', '2026-11-02', '2026-11-08', 12),
    projection('t3', 'exc', '2026-11-09', '2026-11-15', 6),
    projection('t5', 'blk', '2026-11-16', '2026-11-21', 6),
    projection('t4', 'twr', '2026-11-01', '2026-11-30', 50),
  ],
  { calendar: dprCalendar(settings), decimalsFor: (target) => (target.unit === 'Nos' ? 0 : 3) },
);

const nodes = [
  // Per 1 Cum of PCC: AP-12 takes 0.4 of it, AP-13 0.48; each leg 0.25 of AP-12's. On November's
  // 25 Cum that is AP-12 10, AP-13 12 and 2.5 a leg.
  { id: 'a', parentId: null, description: 'Tower AP-12', qty: 0.4, order: 0 },
  { id: 'b', parentId: null, description: 'Tower AP-13', qty: 0.48, order: 1 },
  { id: 'a1', parentId: 'a', description: 'Leg A', qty: 0.25, order: 0 },
  { id: 'a2', parentId: 'a', description: 'Leg B', qty: 0.25, order: 1 },
];
const perUnitPlan = (month, boqItemId, planNodes) => ({
  id: `${month}~${boqItemId}`,
  month,
  scope: itemMap.get(boqItemId).scope,
  boqItemId,
  nodes: planNodes,
  basis: 'perUnit',
});

const entry = (scope, date, status, lines, extra = {}) => ({
  id: `${scope}-${date}`,
  scope,
  date,
  status,
  lines: lines.map(([boqItemId, nodeId, qty, remarks = '']) => ({
    key: site.dprSiteLineKey(boqItemId, nodeId),
    boqItemId,
    nodeId,
    qty,
    remarks,
  })),
  ...extra,
});

/* ── Months ─────────────────────────────────────────────────────────────────────────────────── */

test('months read, shift and print', () => {
  assert.equal(site.dprMonthOf('2026-11-23'), '2026-11');
  assert.deepEqual(site.dprMonthRange('2026-02'), { startDate: '2026-02-01', endDate: '2026-02-28' });
  assert.deepEqual(site.dprMonthRange('2026-13'), { startDate: '', endDate: '' });
  assert.equal(site.shiftDprMonth('2026-12', 1), '2027-01');
  assert.equal(site.shiftDprMonth('2026-01', -1), '2025-12');
  assert.equal(site.formatDprMonth('2026-11'), 'Nov 2026');
});

/* ── The breakdown ──────────────────────────────────────────────────────────────────────────── */

test('the breakdown numbers itself by position, rolls figures up and drops records it cannot place', () => {
  const tree = site.buildDprSiteTree([
    ...nodes,
    { id: 'x', parentId: 'ghost', description: 'Lost', qty: 1, order: 0 },
    { id: 'l1', parentId: 'l2', description: 'Loop', qty: 1, order: 0 },
    { id: 'l2', parentId: 'l1', description: 'Loop', qty: 1, order: 0 },
  ]);
  assert.deepEqual(
    tree.ordered.map((node) => `${node.slNo} ${node.description} (${node.depth})`),
    ['1 Tower AP-12 (1)', '1.1 Leg A (2)', '1.2 Leg B (2)', '2 Tower AP-13 (1)'],
  );
  assert.deepEqual(tree.leaves.map((node) => node.id), ['a1', 'a2', 'b']);
  assert.deepEqual(tree.orphans.map((node) => node.id).sort(), ['l1', 'l2', 'x']);
  assert.deepEqual(site.dprSiteDescendantIds(tree, 'a'), ['a1', 'a2']);

  const done = { a1: 1, a2: 0.5, b: 3 };
  const rolled = site.dprSiteRollUp(tree, (node) => done[node.id] ?? 0);
  assert.equal(rolled.get('a'), 1.5, 'parts of a tower in its unit add up');
  assert.equal(rolled.get('b'), 3);
  assert.deepEqual(site.dprSiteAllocation(tree), { subItems: 4, leaves: 3 });
});

test('sub-item quantities are per one unit of the parent; the parent follows its children', () => {
  const tree = site.buildDprSiteTree(nodes, 'Cum');
  const leg = tree.nodes.get('a1');
  assert.equal(leg.unit, 'Cum', 'a blank unit is the parent’s');
  assert.equal(leg.perItemUnit, 0.1, '0.25 of AP-12, which is 0.4 of each Cum');
  assert.equal(leg.toItem, 1, 'a part in the item’s unit is worth itself');
  assert.equal(site.dprSiteItemValue(tree, (node) => ({ a1: 1, a2: 0.5, b: 3 })[node.id] ?? 0), 4.5);

  // A 100 m road broken down for 1 m: four layers, each 1 m per metre of road. Earthwork 40 m and
  // GSB 20 m done is 15 m of road — the layers average.
  const road = site.buildDprSiteTree(
    [
      { id: 'e', parentId: null, description: 'Earthwork', qty: 1, order: 0 },
      { id: 'g', parentId: null, description: 'GSB', qty: 1, order: 1 },
      { id: 'w', parentId: null, description: 'WMM', qty: 1, order: 2 },
      { id: 't', parentId: null, description: 'Bituminous', qty: 1, order: 3 },
    ],
    'm',
  );
  assert.deepEqual(road.ordered.map((node) => node.weight), [0.25, 0.25, 0.25, 0.25]);
  assert.equal(site.dprSiteItemValue(road, (node) => ({ e: 40, g: 20 })[node.id] ?? 0), 15);

  // Sub-items in their own units count equally: excavation 0.45 Cum and kerb 2 m per metre.
  // All 45 Cum dug on a 100 m road, no kerb yet, is half the road: 50 m.
  const mixed = site.buildDprSiteTree(
    [
      { id: 'x', parentId: null, description: 'Excavation', qty: 0.45, unit: 'Cum', order: 0 },
      { id: 'k', parentId: null, description: 'Kerb', qty: 2, order: 1 },
    ],
    'm',
  );
  assert.deepEqual(mixed.ordered.map((node) => [node.unit, node.weight]), [['Cum', 0.5], ['m', 0.5]]);
  assert.equal(site.dprSiteItemValue(mixed, (node) => (node.id === 'x' ? 45 : 0)), 50);
});

test('a breakdown saved with the month’s quantities reads per unit, meaning the same', () => {
  const legacy = { id: '2026-11~pcc', month: '2026-11', scope: 'Civil', boqItemId: 'pcc', nodes: [
    { id: 'a', parentId: null, description: 'Tower AP-12', qty: 10, order: 0 },
    { id: 'a1', parentId: 'a', description: 'Leg A', qty: 2.5, order: 0 },
  ] };
  assert.deepEqual(
    site.dprSitePlanNodes(legacy, () => 25).map((node) => [node.id, node.qty]),
    [['a', 0.4], ['a1', 0.25]],
  );
  // Saved per unit: as it is.
  assert.equal(site.dprSitePlanNodes(perUnitPlan('2026-11', 'pcc', nodes), () => 25)[0].qty, 0.4);
});

test('a breakdown saved per unit without the marker is read as it stands', () => {
  // Saved as the marker came in: "a" at 0.0001 and each child at 1 — children above their parent,
  // which month figures never allowed. Read as month figures it showed "a" at 0 and each child at 1.
  const unmarked = {
    id: '2026-11~pcc',
    month: '2026-11',
    scope: 'Civil',
    boqItemId: 'pcc',
    nodes: [
      { id: 'a', parentId: null, description: 'a', qty: 0.0001, order: 0 },
      { id: 'a1', parentId: 'a', description: 'a1', qty: 1, order: 0 },
      { id: 'a2', parentId: 'a', description: 'a2', qty: 1, order: 1 },
    ],
  };
  assert.deepEqual(site.dprSitePlanNodes(unmarked, () => 5000).map((node) => node.qty), [0.0001, 1, 1]);
  // Top-level sub-items adding up to more than the month's target cannot be month figures either.
  const layers = {
    ...unmarked,
    nodes: [
      { id: 'e', parentId: null, description: 'Earthwork', qty: 1, order: 0 },
      { id: 'g', parentId: null, description: 'GSB', qty: 1, order: 1 },
    ],
  };
  assert.deepEqual(site.dprSitePlanNodes(layers, () => 1.5).map((node) => node.qty), [1, 1]);
});

test('a breakdown copied from another month gets fresh ids, with its shape kept', () => {
  let next = 0;
  const copy = site.copyDprSiteNodes(nodes, () => `n${(next += 1)}`);
  assert.equal(copy.length, 4);
  assert.equal(copy.some((node) => ['a', 'b', 'a1', 'a2'].includes(node.id)), false);
  const tree = site.buildDprSiteTree(copy);
  assert.deepEqual(
    tree.ordered.map((node) => `${node.slNo} ${node.description} ${node.qty}`),
    ['1 Tower AP-12 0.4', '1.1 Leg A 0.25', '1.2 Leg B 0.25', '2 Tower AP-13 0.48'],
  );
});

const planCheck = (overrides = {}) =>
  site.checkDprSitePlan({
    nodes,
    target: 25,
    item: itemMap.get('pcc'),
    month: '2026-11',
    settings,
    recorded: new Set(),
    ...overrides,
  });

test('parts in the parent’s unit that do not cover all of it are flagged, at every level', () => {
  const { errors, warnings } = planCheck();
  assert.deepEqual(errors, []);
  assert.deepEqual(warnings, [
    '2.2: its sub-items cover 0.88 of each Cum, so it cannot be completed through them alone.',
    '1 Tower AP-12: its sub-items cover 0.5 of each Cum, so it cannot be completed through them alone.',
  ]);
});

test('quantities are per unit, so sub-items may add up to more than one: a road’s layers', () => {
  const layers = ['Earthwork', 'GSB', 'WMM', 'Bituminous'].map((description, index) => ({
    id: `r${index}`,
    parentId: null,
    description,
    qty: 1,
    order: index,
  }));
  assert.deepEqual(planCheck({ nodes: layers }), { errors: [], warnings: [] });
  const noTarget = planCheck({ target: 0 });
  assert.deepEqual(noTarget.errors, ['2.2 has nothing projected in Nov 2026. Set its projection for the month first.']);
  assert.deepEqual(planCheck({ nodes: [{ id: 'z', parentId: null, description: 'Shuttering', qty: 0, order: 0 }] }).errors, [
    '1: enter its quantity per 1 Cum of 2.2, more than zero.',
  ]);
});

test('a parent left blank in its parent’s unit covers all of it; in another unit it needs a figure', () => {
  // The user's 1.1 (5,000 SQ.MTRS.): "a" left blank with a1–a3 at 1 each under it — 5,000 each.
  const survey = [
    { id: 'a', parentId: null, description: 'a', qty: 0, order: 0 },
    { id: 'a1', parentId: 'a', description: 'a1', qty: 1, order: 0 },
    { id: 'a2', parentId: 'a', description: 'a2', qty: 1, order: 1 },
    { id: 'a3', parentId: 'a', description: 'a3', qty: 1, order: 2 },
  ];
  const tree = site.buildDprSiteTree(survey, 'SQ.MTRS.');
  const a = tree.nodes.get('a');
  assert.deepEqual([a.qty, a.qtyAuto, a.perItemUnit], [1, true, 1]);
  assert.deepEqual(tree.leaves.map((node) => [node.perItemUnit, Math.round(node.weight * 1e4) / 1e4]), [
    [1, 0.3333],
    [1, 0.3333],
    [1, 0.3333],
  ]);
  const surveyItem = { boqSlNo: '1.1', unit: 'SQ.MTRS.' };
  assert.deepEqual(planCheck({ nodes: survey, item: surveyItem, target: 5000 }), { errors: [], warnings: [] });

  // A leaf still needs its figure, and so does a parent in a unit of its own.
  assert.deepEqual(planCheck({ nodes: survey.map((node) => (node.id === 'a3' ? { ...node, qty: 0 } : node)), item: surveyItem, target: 5000 }).errors, [
    '1.3: enter its quantity per 1 SQ.MTRS. of 1 a, more than zero.',
  ]);
  const earthwork = [
    { id: 'e', parentId: null, description: 'Earthwork', qty: 0, unit: 'Cum', order: 0 },
    { id: 'e1', parentId: 'e', description: 'Excavation', qty: 1, order: 0 },
  ];
  assert.deepEqual(planCheck({ nodes: earthwork, item: { boqSlNo: '6.1', unit: 'm' }, target: 100 }).errors, [
    '1: it is in Cum, not m, so enter how much of it 1 m of 6.1 takes.',
  ]);
  // Copied, it stays blank.
  let next = 0;
  assert.equal(site.copyDprSiteNodes(survey, () => `c${(next += 1)}`)[0].qty, 0);
});

test('shares typed are used as they are; blank ones split what is left', () => {
  const round = (value) => Math.round(value * 1e6) / 1e6;
  // A road per 1 m: four layers at 1 m each, bituminous at 40% — the other three share the 60% left.
  const layers = ['Earthwork', 'GSB', 'WMM', 'Bituminous'].map((description, index) => ({
    id: `r${index}`,
    parentId: null,
    description,
    qty: 1,
    order: index,
    share: index === 3 ? 40 : null,
  }));
  const road = site.buildDprSiteTree(layers, 'm');
  assert.deepEqual(road.ordered.map((node) => round(node.weight)), [0.2, 0.2, 0.2, 0.4]);
  assert.deepEqual(road.ordered.map((node) => node.share), [null, null, null, 40]);
  // 50 m of bituminous is 20 m of road; all 100 m of earthwork another 20.
  assert.equal(site.dprSiteItemValue(road, (node) => ({ r0: 100, r3: 50 })[node.id] ?? 0), 40);

  // Blank ones in the parent's unit split it by quantity; with one in another unit, equally.
  const towers = site.buildDprSiteTree(
    [
      { id: 'a', parentId: null, description: 'AP-12', qty: 0.4, order: 0, share: 50 },
      { id: 'b', parentId: null, description: 'AP-13', qty: 0.2, order: 1 },
      { id: 'c', parentId: null, description: 'AP-14', qty: 0.6, order: 2 },
    ],
    'Cum',
  );
  assert.deepEqual(towers.ordered.map((node) => round(node.weight)), [0.5, 0.125, 0.375]);
  const mixed = site.buildDprSiteTree(
    [
      { id: 'x', parentId: null, description: 'Excavation', qty: 0.45, unit: 'Cum', order: 0, share: 30 },
      { id: 'k', parentId: null, description: 'Kerb', qty: 2, order: 1 },
      { id: 'p', parentId: null, description: 'Road marking', qty: 3, unit: 'Sqm', order: 2 },
    ],
    'm',
  );
  assert.deepEqual(mixed.ordered.map((node) => round(node.weight)), [0.3, 0.35, 0.35]);

  // A parent follows its children by their shares: Leg A done (5 of 5) at 30%, Leg B at 1 of 5 at 70%.
  const legs = site.buildDprSiteTree(
    [
      { id: 't', parentId: null, description: 'AP-12', qty: 1, order: 0 },
      { id: 'l1', parentId: 't', description: 'Leg A', qty: 0.5, order: 0, share: 30 },
      { id: 'l2', parentId: 't', description: 'Leg B', qty: 0.5, order: 1, share: 70 },
    ],
    'Cum',
  );
  assert.equal(site.dprSiteRollUp(legs, (node) => ({ l1: 5, l2: 1 })[node.id] ?? 0).get('t'), 4.4);

  // Stored shares are read back; anything that is not a share above 0 is blank.
  const read = site.sanitizeDprSitePlan({
    id: '2026-11~pcc',
    nodes: [
      { id: 'a', qty: 1, share: 40 },
      { id: 'b', qty: 1, share: 'x' },
      { id: 'c', qty: 1, share: 0 },
      { id: 'd', qty: 1 },
    ],
  });
  assert.deepEqual(read.nodes.map((node) => node.share), [40, null, null, null]);
});

test('shares are above 0 and at most 100%, total no more than 100% and leave something for blank ones', () => {
  const withShares = (shares) =>
    planCheck({
      nodes: ['Earthwork', 'GSB', 'WMM'].map((description, index) => ({
        id: `s${index}`,
        parentId: null,
        description,
        qty: 1,
        order: index,
        share: shares[index],
      })),
    });
  const outOfRange = '1: its share of 2.2 must be above 0 and at most 100%, or left blank.';
  assert.deepEqual(withShares([0, null, null]).errors, [outOfRange]);
  assert.deepEqual(withShares([120, null, null]).errors, [outOfRange]);
  assert.deepEqual(withShares([Number.NaN, null, null]).errors, [outOfRange]);
  assert.deepEqual(withShares([33.333, null, null]).errors, ['1: use at most 2 decimals for a share.']);
  assert.deepEqual(withShares([60, 50, null]).errors, ['Shares under 2.2 add up to 110%. They can be at most 100%.']);
  assert.deepEqual(withShares([60, 40, null]).errors, [
    'Shares under 2.2 already make 100%, so 3 would count for nothing. Give it a share, or lower the others.',
  ]);
  assert.deepEqual(withShares([50, 30, 10]), {
    errors: [],
    warnings: ['Shares under 2.2 add up to 90%, so 10% of it is under no sub-item and it cannot be completed through them.'],
  });
  assert.deepEqual(withShares([50, 30, 20]), { errors: [], warnings: [] });
  assert.deepEqual(withShares([33.33, 33.33, 33.34]), { errors: [], warnings: [] });

  // A share typed takes over from quantities: AP-12 and AP-13 covering 0.88 of a Cum are no longer short.
  assert.deepEqual(planCheck({ nodes: nodes.map((node) => (node.id === 'a' ? { ...node, share: 45 } : node)) }).warnings, [
    '1 Tower AP-12: its sub-items cover 0.5 of each Cum, so it cannot be completed through them alone.',
  ]);
});

test('a sub-item that comes to too little on the month’s target to record is flagged', () => {
  // "a" at 0.00001 per SQ.MTRS. on a 5 SQ.MTRS. target: 0.00005 — named once, not again for a1.
  const tiny = planCheck({
    nodes: [
      { id: 'a', parentId: null, description: 'a', qty: 0.00001, order: 0 },
      { id: 'a1', parentId: 'a', description: 'a1', qty: 1, order: 0 },
    ],
    item: { boqSlNo: '1.1', unit: 'SQ.MTRS.' },
    target: 5,
  });
  assert.deepEqual(tiny.errors, []);
  assert.deepEqual(tiny.warnings, [
    '1.1: its sub-items cover 0.00001 of each SQ.MTRS., so it cannot be completed through them alone.',
    '1 a: on the Nov 2026 target of 5 SQ.MTRS. it comes to only 0.00005 SQ.MTRS., too little to record. Check its quantity per unit.',
  ]);
  // In a unit counted whole: a lamp post every 1,000 m of a 100 m road is 0.1 Nos this month.
  const posts = planCheck({
    nodes: [
      { id: 'k', parentId: null, description: 'Kerb', qty: 2, order: 0 },
      { id: 'p', parentId: null, description: 'Lamp posts', qty: 0.001, unit: 'Nos', order: 1 },
    ],
    item: { boqSlNo: '6.1', unit: 'm' },
    target: 100,
  });
  assert.deepEqual(posts.warnings, [
    '2 Lamp posts: on the Nov 2026 target of 100 m it comes to only 0.1 Nos, too little to record. Check its quantity per unit.',
  ]);
});

test('new shares or quantities re-count what was recorded this month, and say so', () => {
  const layers = ['Earthwork', 'GSB'].map((description, index) => ({
    id: `r${index}`,
    parentId: null,
    description,
    qty: 1,
    order: index,
    share: null,
  }));
  const reweighted = planCheck({
    nodes: layers.map((node) => (node.id === 'r0' ? { ...node, share: 70 } : node)),
    stored: layers,
    recorded: new Set(['r0']),
  });
  assert.deepEqual(reweighted.errors, []);
  assert.deepEqual(reweighted.warnings, [
    'Site progress already recorded this month on 1 Earthwork will count differently toward 2.2 under the new quantities and shares. Days already pushed to the DPR sheet stay as they were pushed.',
  ]);
  // Nothing changed for what was recorded: no word.
  assert.deepEqual(planCheck({ nodes: layers, stored: layers, recorded: new Set(['r0']) }).warnings, []);
});

test('each sub-item needs a description and a quantity at its unit, within four levels', () => {
  const pits = site.checkDprSitePlan({
    nodes: [{ id: 'p', parentId: null, description: '', qty: 1.5, order: 0 }],
    target: 4,
    item: itemMap.get('pit'),
    month: '2026-11',
    settings,
    recorded: new Set(),
  });
  // 1.5 per pit is a quantity per unit, not a count: only the missing description stops it.
  assert.deepEqual(pits.errors, ['1: describe the sub-item.']);

  const chain = ['d1', 'd2', 'd3', 'd4', 'd5'].map((id, index, all) => ({
    id,
    parentId: index === 0 ? null : all[index - 1],
    description: `Level ${index + 1}`,
    qty: 1,
    order: 0,
  }));
  const deep = planCheck({ nodes: chain, target: 1 });
  assert.deepEqual(deep.errors, ['1.1.1.1.1: sub-items go at most 4 levels below the BOQ item.']);
});

test('a sub-item the site recorded against can be neither split nor deleted', () => {
  const split = planCheck({
    nodes: [...nodes, { id: 'b1', parentId: 'b', description: 'Chimney', qty: 4, order: 0 }],
    recorded: new Set(['b']),
  });
  assert.equal(
    split.errors.includes(
      '2 Tower AP-13: site progress is already recorded against it this month, so it cannot be split into sub-items. Add the new work beside it instead.',
    ),
    true,
  );
  const deleted = planCheck({
    nodes: nodes.filter((node) => node.id !== 'a2'),
    stored: nodes,
    recorded: new Set(['a2']),
  });
  assert.deepEqual(deleted.errors, ['1.2 Leg B: site progress is recorded against it this month, so it cannot be deleted.']);
  const reunited = planCheck({
    nodes: nodes.map((node) => (node.id === 'a1' ? { ...node, unit: 'MT' } : node)),
    stored: nodes,
    recorded: new Set(['a1']),
  });
  assert.equal(
    reunited.errors.includes('1.1 Leg A: site progress is recorded against it in Cum this month, so its unit cannot change.'),
    true,
  );
});

test('work entered on the item before it was broken down is flagged, not lost', () => {
  const { errors, warnings } = planCheck({ itemDone: 1.5 });
  assert.deepEqual(errors, []);
  assert.equal(
    warnings.at(-1),
    "1.5 Cum was entered on 2.2 itself this month, before it had sub-items. It stays in the item's total but under no sub-item.",
  );
});

/* ── Targets ────────────────────────────────────────────────────────────────────────────────── */

test('the month targets are inherited from the projections, whatever period they were set at', () => {
  const progress = site.indexDprSiteProgress([
    entry('Civil', '2026-11-16', 'Submitted', [['pcc', 'a1', 1]]),
    entry('Civil', '2026-11-17', 'Draft', [['pcc', 'a1', 5]]),
    entry('Civil', '2026-10-31', 'Pushed', [['pcc', '', 9]]),
  ]);
  const targets = site.buildDprSiteTargets({
    items,
    plan,
    plans: [
      perUnitPlan('2026-11', 'pcc', nodes),
      // A breakdown left on an item with no projection this month still shows, to be corrected.
      perUnitPlan('2026-11', 'pit', [{ id: 'p1', parentId: null, description: 'Pit 1', qty: 1, order: 0 }]),
      perUnitPlan('2026-10', 'exc', nodes),
    ],
    month: '2026-11',
    scope: 'Civil',
    progress,
  });
  assert.deepEqual(
    targets.map((target) => [target.item.id, target.target, target.allocation.subItems, target.done, target.inheritedFrom]),
    [
      ['pcc', 25, 4, 1, null],
      // October's breakdown carries over to November: no need to break it down again.
      ['exc', 18, 4, 0, '2026-10'],
      ['blk', 6, 0, 0, null],
      ['pit', 0, 1, 0, null],
    ],
  );
  // Without a breakdown the item itself is the leaf; with one, its leaf sub-items.
  assert.deepEqual(site.dprSiteLeaves(targets[2]).map((leaf) => [leaf.key, leaf.planned]), [['blk', 6]]);
  assert.deepEqual(
    site.dprSiteLeaves(targets[0]).map((leaf) => [leaf.key, leaf.planned]),
    [['pcc~a1', 2.5], ['pcc~a2', 2.5], ['pcc~b', 12]],
  );
  assert.equal(progress.recordedNodes.has('a1'), true, 'a draft line still marks its sub-item as recorded');
});

test('a breakdown carries over to later months until a month has its own — or clears it', () => {
  const plans = [
    { id: '2026-11~pcc', month: '2026-11', scope: 'Civil', boqItemId: 'pcc', nodes },
    { id: '2027-01~pcc', month: '2027-01', scope: 'Civil', boqItemId: 'pcc', nodes: [] },
  ];
  // December has none of its own: November's is in force, same sub-items and ids.
  const december = site.resolveDprSitePlan(plans, 'pcc', '2026-12');
  assert.equal(december.inheritedFrom, '2026-11');
  assert.equal(december.own, null);
  assert.deepEqual(december.plan.nodes.map((node) => node.id), ['a', 'b', 'a1', 'a2']);
  // Its own month: not carried over.
  assert.equal(site.resolveDprSitePlan(plans, 'pcc', '2026-11').inheritedFrom, null);
  // January was cleared: no breakdown, then or after, until the item is broken down again.
  assert.equal(site.resolveDprSitePlan(plans, 'pcc', '2027-01').plan, null);
  assert.equal(site.resolveDprSitePlan(plans, 'pcc', '2027-03').plan, null);
  // Before any breakdown, nothing.
  assert.equal(site.resolveDprSitePlan(plans, 'pcc', '2026-10').plan, null);

  // A sub-item recorded in November is locked in November's breakdown, not in December's.
  const progress = site.indexDprSiteProgress([entry('Civil', '2026-11-16', 'Submitted', [['pcc', 'a1', 1]])]);
  assert.equal(progress.recordedNodesIn(site.dprMonthRange('2026-11')).has('a1'), true);
  assert.equal(progress.recordedNodesIn(site.dprMonthRange('2026-12')).has('a1'), false);
});

/* ── Daily entry ────────────────────────────────────────────────────────────────────────────── */

const leaves = new Map([
  ['pcc~a1', { label: '2.2 › 1.1 Leg A', unit: 'Cum', planned: 2.5, doneBefore: 2 }],
  ['pit', { label: '5', unit: 'Nos', planned: 0, doneBefore: 0 }],
]);
const entryCheck = (overrides = {}) =>
  site.checkDprSiteEntry({
    date: '2026-11-23',
    today: '2026-11-23',
    rows: [],
    remarks: '',
    submit: true,
    settings,
    projectDates: { startDate: '2026-04-01', endDate: '2027-03-31' },
    canRecordAnyDate: false,
    leafOf: (key) => leaves.get(key) ?? null,
    ...overrides,
  });

test('a day with no work needs a word on why to be submitted; a draft does not', () => {
  assert.deepEqual(entryCheck().errors, [
    'Enter the work done on at least one line, or say why there was none: a remark, a hindrance or time lost.',
  ]);
  assert.deepEqual(entryCheck({ remarks: 'Rain all day' }).errors, []);
  assert.deepEqual(entryCheck({ hindrances: 'No drawings for AP-14' }).errors, []);
  assert.deepEqual(entryCheck({ lostTimeHours: '8', lostTimeReason: 'Rain all day' }).errors, []);
  assert.deepEqual(entryCheck({ submit: false }).errors, []);
});

test('plant and time lost follow the DPR sheet’s own rules', () => {
  const plant = (rows) =>
    entryCheck({ remarks: 'x', equipment: rows.map(([name, deployed, runningHours, idleHours]) => ({ name, deployed, runningHours, idleHours })) })
      .errors;
  assert.deepEqual(plant([['JCB', '1', '20', '6']]), [
    'Equipment row 1: running and idle hours cannot add up to more than 24 a day for each unit deployed.',
  ]);
  assert.deepEqual(plant([['JCB', '2', '30', '6']]), [], 'two units may log 48 hours between them');
  assert.deepEqual(plant([['JCB', '', '10', '']]), [], 'a blank number deployed counts as one');
  assert.deepEqual(plant([['', '1', '4', '']]), ['Equipment row 1: name the equipment.']);
  assert.deepEqual(plant([['Mixer', '1.5', '', '']]), ['Equipment row 1: the number deployed must be a whole number.']);
  assert.deepEqual(plant([['Mixer', '1', '-1', '']]), ['Equipment row 1: hours cannot be negative.']);
  assert.deepEqual(plant([['', '', '', '']]), [], 'an untouched row is ignored');
  assert.deepEqual(entryCheck({ remarks: 'x', lostTimeHours: '9', lostTimeReason: 'Rain' }).errors, [
    'Time lost must be between 0 and the 8-hour shift.',
  ]);
  assert.deepEqual(entryCheck({ remarks: 'x', lostTimeHours: '2' }).errors, ['Give the reason for the time lost.']);
  assert.deepEqual(entryCheck({ remarks: 'x', lostTimeHours: '2', lostTimeReason: 'Power cut' }).errors, []);
});

test('the day must have come and be within the backdating limit, unless HO enters it', () => {
  assert.deepEqual(entryCheck({ date: '2026-11-24', remarks: 'x' }).errors, [
    'Work cannot be entered for a day that has not come yet.',
  ]);
  assert.deepEqual(entryCheck({ date: '2026-11-18', remarks: 'x' }).errors, [
    'This day is more than 2 days back. Ask a Head Office reviewer to enter it.',
  ]);
  assert.deepEqual(entryCheck({ date: '2026-11-18', remarks: 'x', canRecordAnyDate: true }).errors, []);
});

test('figures are numbers at the unit precision; passing the month plan is flagged, not refused', () => {
  const bad = entryCheck({
    rows: [
      { key: 'pcc~a1', qty: '-1', remarks: '' },
      { key: 'pit', qty: '1.5', remarks: '' },
      { key: 'gone', qty: '2', remarks: '' },
    ],
  });
  assert.deepEqual(bad.errors, [
    '2.2 › 1.1 Leg A: enter a number, zero or more.',
    '5: Nos is counted in whole numbers.',
    "A line on this entry is no longer in the month's breakdown. Clear its figure.",
  ]);
  const over = entryCheck({ rows: [{ key: 'pcc~a1', qty: '1', remarks: '' }, { key: 'pit', qty: '1', remarks: '' }] });
  assert.deepEqual(over.errors, []);
  assert.deepEqual(over.warnings, [
    '2.2 › 1.1 Leg A: 3 Cum this month would pass its planned 2.5.',
    '5: nothing is planned for it this month.',
  ]);
});

test('manpower rows need a trade and a whole headcount; work submitted needs manpower behind it', () => {
  const rows = [{ key: 'pcc~a1', qty: '0.5', remarks: '' }];
  assert.deepEqual(
    entryCheck({
      rows,
      manpower: [
        { trade: '', count: '4' },
        { trade: 'Mason', count: '2.5' },
        { trade: '', count: '' },
      ],
    }).errors,
    // Row 1's headcount still counts (its missing trade is its own error), so the work has manpower.
    ['Manpower row 1: name the trade.', 'Manpower row 2: headcount must be a whole number above zero.'],
  );
  assert.deepEqual(entryCheck({ rows, manpower: [] }).errors, ['Work is entered, so add the manpower that did it.']);
  assert.deepEqual(entryCheck({ rows, manpower: [{ trade: 'Mason', count: '6' }] }).errors, []);
  // A draft may wait for its manpower; a day with no work needs none.
  assert.deepEqual(entryCheck({ rows, manpower: [], submit: false }).errors, []);
  assert.deepEqual(entryCheck({ remarks: 'Rain all day', manpower: [] }).errors, []);
});

test('only the site can change a draft or a returned entry; HO acts on the rest', () => {
  assert.equal(site.dprSiteEntryEditable(null), true);
  assert.equal(site.dprSiteEntryEditable({ status: 'Returned' }), true);
  assert.equal(site.dprSiteEntryEditable({ status: 'Submitted' }), false);
  assert.equal(site.dprSiteEntryEditable({ status: 'Pushed' }), false);
  const access = { canReview: true, canReopen: false };
  assert.deepEqual(site.dprSiteReviewActions({ status: 'Submitted' }, access), { approve: true, returnToSite: true, reopen: false });
  assert.deepEqual(site.dprSiteReviewActions({ status: 'Approved' }, access), { approve: false, returnToSite: true, reopen: false });
  assert.deepEqual(site.dprSiteReviewActions({ status: 'Pushed' }, access), { approve: false, returnToSite: false, reopen: false });
  assert.deepEqual(site.dprSiteReviewActions({ status: 'Pushed' }, { canReview: true, canReopen: true }).reopen, true);
});

/* ── Windows ────────────────────────────────────────────────────────────────────────────────── */

const crew = (...rows) => ({ manpower: rows.map(([trade, count], index) => ({ id: `m${index}`, trade, count })) });

test('the site log: newest first, counts per day, search, and what the site may do', () => {
  const list = [
    entry('Erection', '2026-11-22', 'Submitted', [['twr', '', 3]]),
    entry('Civil', '2026-11-22', 'Draft', [['pcc', 'a1', 1]]),
    entry('Civil', '2026-11-23', 'Pushed', [['pcc', 'b', 1]]),
  ];
  assert.deepEqual(site.sortDprSiteEntries(list).map((item) => item.id), [
    'Civil-2026-11-23',
    'Civil-2026-11-22',
    'Erection-2026-11-22',
  ]);

  const day = entry('Civil', '2026-11-16', 'Submitted', [['pcc', 'a1', 1, 'Shuttering short'], ['pcc', 'a2', 0], ['exc', '', 2]], {
    ...crew(['Mason', 4], ['Helper', 6]),
    equipment: [
      { id: 'e', name: 'JCB', deployed: 1, runningHours: 6, idleHours: 1 },
      { id: 'f', name: '', deployed: 1 },
    ],
    lostTimeHours: 2,
  });
  assert.deepEqual(site.dprSiteEntryStats(day), {
    items: 2,
    lines: 3,
    worked: 2,
    headcount: 10,
    trades: 2,
    machines: 1,
    runningHours: 6,
    lostHours: 2,
  });
  const describe = (id) => ({ slNo: itemMap.get(id)?.boqSlNo, description: itemMap.get(id)?.description });
  assert.equal(site.dprSiteEntryMatches(day, '16-11-2026', describe), true);
  assert.equal(site.dprSiteEntryMatches(day, 'monday', describe), true);
  assert.equal(site.dprSiteEntryMatches(day, '3.1', describe), true);
  assert.equal(site.dprSiteEntryMatches(day, 'shuttering', describe), true);
  assert.equal(site.dprSiteEntryMatches(day, 'blockwork', describe), false);

  // The site edits its drafts and returned days, and deletes only drafts.
  const can = { canRecord: true };
  assert.deepEqual(site.dprSiteRecordActions({ status: 'Draft' }, can), { edit: { allowed: true }, remove: { allowed: true } });
  assert.deepEqual(site.dprSiteRecordActions({ status: 'Returned' }, can).edit, { allowed: true });
  assert.equal(site.dprSiteRecordActions({ status: 'Returned' }, can).remove.allowed, false);
  assert.equal(
    site.dprSiteRecordActions({ status: 'Pushed' }, can).edit.reason,
    'On the DPR sheet — locked. Only Head Office can reopen it.',
  );
  assert.equal(site.dprSiteRecordActions({ status: 'Draft' }, { canRecord: false }).edit.allowed, false);
});

test('a day’s figures per item are in the item’s unit, by the breakdown in force', () => {
  const plans = [
    perUnitPlan('2026-11', 'pcc', [
      { id: 's', parentId: null, description: 'Shuttering', qty: 1, order: 0 },
      { id: 'c', parentId: null, description: 'Concreting', qty: 1, order: 1 },
    ]),
  ];
  // 2 of shuttering and 1 of concreting, each half of a Cum of PCC: 1.5 Cum; a gone sub-item counts nothing.
  const day = entry('Civil', '2026-11-16', 'Submitted', [['pcc', 's', 2], ['pcc', 'c', 1], ['exc', '', 2], ['pcc', 'gone', 5]]);
  const totals = site.dprSiteEntryItemTotals(day, { plans, plan, unitOf: (id) => itemMap.get(id).unit });
  assert.deepEqual([...totals.entries()], [
    ['pcc', 1.5],
    ['exc', 2],
  ]);
});
const windowEntries = [
  entry('Civil', '2026-11-15', 'Submitted', [['pcc', 'a1', 0.5]], crew(['Mason', 4])),
  entry('Civil', '2026-11-16', 'Submitted', [['pcc', 'a1', 1], ['pcc', 'a2', 0.5, 'Shuttering short']], crew(['Mason', 6], ['Helper', 8])),
  entry('Civil', '2026-11-17', 'Approved', [['pcc', 'a1', 1], ['exc', '', 2]], { remarks: 'Pump broke down at noon', ...crew(['mason', 6]) }),
  entry('Civil', '2026-11-18', 'Draft', [['pcc', 'a1', 5]], crew(['Mason', 10])),
  entry('Civil', '2026-11-21', 'Submitted', [['exc', '', 1]], crew(['Helper', 3])),
  entry('Civil', '2026-11-23', 'Submitted', [['pcc', 'b', 1]], crew(['Mason', 2])),
  entry('Erection', '2026-11-22', 'Submitted', [['twr', '', 3]], crew(['Rigger', 6])),
  entry('Erection', '2026-11-23', 'Submitted', [['twr', '', 2]], crew(['Rigger', 5], ['Fitter', 2])),
];

test('site entries group into the main module’s recording windows', () => {
  const civil = site.buildDprSiteBatches({ entries: windowEntries, scope: 'Civil', settings, alsoDays: ['2026-12-05'] });
  assert.deepEqual(
    civil.map((batch) => [batch.batchDay, batch.window.startDate, batch.entries.map((item) => item.date.slice(8)).join(',')]),
    [
      ['2026-12-05', '2026-11-29', ''],
      // A weekly Saturday sheet covers Sunday to Saturday: Sunday's work is on it too.
      ['2026-11-28', '2026-11-22', '23'],
      ['2026-11-21', '2026-11-15', '15,16,17,18,21'],
    ],
  );
  assert.deepEqual(civil[2].counts, { Draft: 1, Submitted: 3, Approved: 1, Returned: 0, Pushed: 0 });
  assert.equal(civil[2].waiting, 4);

  // A daily scope: each day its own sheet, a Sunday's work on a sheet of its own.
  const erection = site.buildDprSiteBatches({ entries: windowEntries, scope: 'Erection', settings });
  assert.deepEqual(
    erection.map((batch) => [batch.batchDay, batch.onSchedule, batch.window.startDate === batch.window.endDate]),
    [
      ['2026-11-23', true, true],
      ['2026-11-22', false, true],
    ],
  );
});

/* ── Pushing ────────────────────────────────────────────────────────────────────────────────── */

const civilWindow = windowEntries.filter((item) => item.scope === 'Civil' && item.date <= '2026-11-21');
const labels = { 'pcc~a1': '1.1 Leg A', 'pcc~a2': '1.2 Leg B' };
const push = (overrides = {}) => {
  let next = 0;
  return site.buildDprSitePush({
    scope: 'Civil',
    batchDay: '2026-11-21',
    window: { startDate: '2026-11-15', endDate: '2026-11-21' },
    entries: civilWindow,
    items: itemMap,
    plan,
    actuals: indexDprActuals([]),
    settings,
    main: null,
    adjustments: new Map(),
    today: '2026-11-23',
    newLineId: () => `new${(next += 1)}`,
    lineLabel: (key) => labels[key] ?? '',
    ...overrides,
  });
};

test('a push sums the window per BOQ item and starts the sheet a fresh one would be', () => {
  const result = push();
  assert.deepEqual(result.errors, []);
  assert.equal(result.createsSheet, true);
  assert.deepEqual(
    result.lines.map((line) => [line.boqItemId, line.plannedQty, line.actualEntered ? line.actualQty : '', line.remarks]),
    [
      // The site's week, summed: 0.5 + 1.5 + 1 on PCC, the draft's 5 left out.
      ['pcc', 6, 3, '16 Nov · 1.2 Leg B: Shuttering short'],
      ['exc', 0, 3, ''],
      // Planned in the window, nothing reported: on the sheet, blank, for HO to fill or explain.
      ['blk', 6, '', ''],
    ],
  );
  assert.equal(result.remarks, '17 Nov: Pump broke down at noon');
  assert.deepEqual(result.entryIds, ['Civil-2026-11-15', 'Civil-2026-11-16', 'Civil-2026-11-17', 'Civil-2026-11-21']);
  assert.deepEqual(result.trace.lines[0], {
    boqItemId: 'pcc',
    siteQty: 3,
    pushedQty: 3,
    note: '',
    days: [
      { date: '2026-11-15', qty: 0.5 },
      { date: '2026-11-16', qty: 1.5 },
      { date: '2026-11-17', qty: 1 },
    ],
    remarks: '16 Nov · 1.2 Leg B: Shuttering short',
  });
  assert.equal(result.trace.pushCount, 1);
  assert.deepEqual(result.warnings, [
    'No site entry for 19 Nov, 20 Nov.',
    '1 site entry in this window is not submitted (18 Nov draft) and is left out.',
  ]);
});

test('HO may push its own figure for an item, with a reason', () => {
  const unexplained = push({ adjustments: new Map([['pcc', { qty: '2.5', note: '' }]]) });
  assert.deepEqual(unexplained.errors, ["2.2: give a reason for pushing 2.5 Cum in place of the site's 3."]);
  const explained = push({ adjustments: new Map([['pcc', { qty: '2.5', note: 'Leg B measured short' }]]) });
  assert.deepEqual(explained.errors, []);
  assert.equal(explained.lines[0].actualQty, 2.5);
  assert.deepEqual([explained.trace.lines[0].siteQty, explained.trace.lines[0].pushedQty, explained.trace.lines[0].note], [3, 2.5, 'Leg B measured short']);
  // The same figure as the site's is not an adjustment and needs no reason.
  assert.deepEqual(push({ adjustments: new Map([['pcc', { qty: '3', note: '' }]]) }).errors, []);
});

test('a submitted main sheet, or a window whose day has not come, cannot be pushed', () => {
  const locked = push({ main: { id: 'Civil-2026-11-21', scope: 'Civil', date: '2026-11-21', status: 'Submitted', lines: [], manpower: [], equipment: [] } });
  assert.deepEqual(locked.errors, [
    'The Civil sheet for 21 Nov is submitted and locked. Reopen it in Record progress, then push again.',
  ]);
  const early = push({ batchDay: '2026-11-28', window: { startDate: '2026-11-22', endDate: '2026-11-28' }, entries: [] });
  assert.deepEqual(early.errors, [
    "This window's sheet is dated 28 Nov. Push once that day has come.",
    'Nothing to push yet: no site entry in this window has been submitted.',
  ]);
});

test('pushing into a draft keeps its other lines and the remarks HO typed', () => {
  const main = {
    id: 'Civil-2026-11-21',
    scope: 'Civil',
    date: '2026-11-21',
    status: 'Draft',
    lines: [
      { id: 'L1', boqItemId: 'pcc', boqSlNo: '2.2', description: 'PCC M10', unit: 'Cum', plannedQty: 6, actualQty: 9, actualEntered: true, remarks: 'Checked by HO' },
      { id: 'L2', boqItemId: 'blk', boqSlNo: '4.1', description: 'Blockwork', unit: 'Cum', plannedQty: 6, actualQty: 4, actualEntered: true, remarks: '' },
    ],
    manpower: [{ id: 'm', trade: 'Mason', count: 4 }],
    equipment: [],
    remarks: 'HO note',
  };
  const result = push({ main });
  assert.equal(result.createsSheet, false);
  assert.deepEqual(
    result.lines.map((line) => [line.id, line.boqItemId, line.actualQty, line.remarks]),
    [
      ['L1', 'pcc', 3, 'Checked by HO'],
      ['L2', 'blk', 4, ''],
      ['new1', 'exc', 3, ''],
    ],
  );
  assert.equal(result.remarks, 'HO note');
  // The manpower HO typed stays too, and the push says so.
  assert.deepEqual(result.manpower, [{ id: 'm', trade: 'Mason', count: 4 }]);
  assert.equal(result.manpowerFromSite, false);
  assert.equal(result.trace.manpowerKept, true);
  assert.equal(
    result.warnings.includes(
      "The sheet already has manpower that Head Office typed, so the site's is not put on it. Compare the two in Record progress.",
    ),
    true,
  );
});

test('the site’s manpower goes on the sheet: man-days over a week, the headcount on a day', () => {
  const week = push();
  // Mason 4 + 6 + 6 (one day spelt "mason") and Helper 8 + 3; the draft's 10 masons left out.
  assert.deepEqual(week.manpower.map((row) => [row.trade, row.count]), [['Mason', 16], ['Helper', 11]]);
  assert.equal(week.manpowerFromSite, true);
  assert.deepEqual(week.trace.manpower[0], {
    trade: 'Mason',
    days: [
      { date: '2026-11-15', count: 4 },
      { date: '2026-11-16', count: 6 },
      { date: '2026-11-17', count: 6 },
    ],
    pushed: 16,
  });

  const day = push({
    scope: 'Erection',
    batchDay: '2026-11-23',
    window: { startDate: '2026-11-23', endDate: '2026-11-23' },
    entries: windowEntries.filter((item) => item.scope === 'Erection' && item.date === '2026-11-23'),
  });
  assert.deepEqual(day.manpower.map((row) => [row.trade, row.count]), [['Rigger', 5], ['Fitter', 2]]);
});

test('the last push’s manpower is replaced, and cleared when the site’s drops out', () => {
  const lastPush = {
    window: { startDate: '2026-11-15', endDate: '2026-11-21' },
    siteEntryIds: ['Civil-2026-11-16'],
    lines: [],
    manpower: [{ trade: 'Mason', days: [{ date: '2026-11-16', count: 6 }], pushed: 6 }],
    remarks: '',
    pushCount: 1,
  };
  const main = {
    id: 'Civil-2026-11-21',
    scope: 'Civil',
    date: '2026-11-21',
    status: 'Draft',
    lines: [],
    manpower: [{ id: 'old', trade: 'Mason', count: 6 }],
    equipment: [],
    sitePush: lastPush,
  };
  assert.deepEqual(push({ main }).manpower.map((row) => [row.trade, row.count]), [['Mason', 16], ['Helper', 11]]);
  const dropped = push({ main, entries: [entry('Civil', '2026-11-16', 'Returned', [['pcc', 'a1', 1]], crew(['Mason', 6]))] });
  assert.deepEqual(dropped.manpower, []);
  // Work pushed with no manpower from the site at all is worth a word before the sheet is submitted.
  const bare = push({ entries: [entry('Civil', '2026-11-16', 'Submitted', [['pcc', 'a1', 1]])] });
  assert.equal(bare.warnings.includes('The site entered no manpower in this window. Add it on the sheet before submitting it.'), true);
});

test('the site’s plant and diary go on the sheet: hours added up, the weather seen most, reasons by day', () => {
  const diaryWindow = [
    entry('Civil', '2026-11-16', 'Submitted', [['pcc', 'a1', 1]], {
      ...crew(['Mason', 4]),
      equipment: [{ id: 'e', name: 'JCB', deployed: 1, runningHours: 6, idleHours: 1 }],
      weather: 'Rain',
      lostTimeHours: 3,
      lostTimeReason: 'Rain from 2 pm',
      hindrances: 'No drawings for AP-14',
    }),
    entry('Civil', '2026-11-17', 'Approved', [['pcc', 'a1', 1]], {
      ...crew(['Mason', 4]),
      equipment: [
        { id: 'e', name: 'jcb', deployed: 2, runningHours: 12, idleHours: 0 },
        { id: 'f', name: 'Mixer', deployed: 1, runningHours: 4, idleHours: 0 },
      ],
      weather: 'Clear',
    }),
    entry('Civil', '2026-11-19', 'Submitted', [['pcc', 'a1', 1]], {
      ...crew(['Mason', 4]),
      weather: 'Rain',
      lostTimeHours: 2,
      lostTimeReason: 'Power cut',
    }),
    // A draft counts for nothing.
    entry('Civil', '2026-11-20', 'Draft', [['pcc', 'a1', 1]], { weather: 'Hot', lostTimeHours: 8, lostTimeReason: 'x' }),
  ];
  const week = push({ entries: diaryWindow });
  assert.deepEqual(week.errors, []);
  // JCB: 2 units out at most on a day, 18 running and 1 idle hour over the week; the mixer 4.
  assert.deepEqual(
    week.equipment.map((row) => [row.name, row.deployed, row.runningHours, row.idleHours]),
    [
      ['JCB', 2, 18, 1],
      ['Mixer', 1, 4, 0],
    ],
  );
  assert.equal(week.equipmentFromSite, true);
  assert.equal(week.weather, 'Rain', 'seen on two days of three');
  assert.equal(week.lostTimeHours, 5);
  assert.equal(week.lostTimeReason, '16 Nov 3 h: Rain from 2 pm; 19 Nov 2 h: Power cut');
  assert.equal(week.hindrances, '16 Nov: No drawings for AP-14');
  assert.deepEqual(week.trace.equipment[0].days, [
    { date: '2026-11-16', deployed: 1, runningHours: 6, idleHours: 1 },
    { date: '2026-11-17', deployed: 2, runningHours: 12, idleHours: 0 },
  ]);
  assert.deepEqual(week.trace.diary, { ...week.siteDiary, kept: [] });

  // A one-day sheet takes the day's own, without dates.
  const day = push({
    batchDay: '2026-11-16',
    window: { startDate: '2026-11-16', endDate: '2026-11-16' },
    entries: diaryWindow.slice(0, 1),
  });
  assert.deepEqual([day.weather, day.lostTimeHours, day.lostTimeReason, day.hindrances], [
    'Rain',
    3,
    'Rain from 2 pm',
    'No drawings for AP-14',
  ]);
});

test('plant and diary Head Office typed on the sheet are kept; the last push’s are replaced', () => {
  const diaryEntry = entry('Civil', '2026-11-16', 'Submitted', [['pcc', 'a1', 1]], {
    ...crew(['Mason', 4]),
    equipment: [{ id: 'e', name: 'JCB', deployed: 1, runningHours: 6, idleHours: 1 }],
    weather: 'Rain',
    lostTimeHours: 3,
    lostTimeReason: 'Rain from 2 pm',
    hindrances: 'No drawings for AP-14',
  });
  const draft = (extra) => ({
    id: 'Civil-2026-11-21',
    scope: 'Civil',
    date: '2026-11-21',
    status: 'Draft',
    lines: [],
    manpower: [],
    equipment: [],
    ...extra,
  });
  // Typed by Head Office: kept, and said so.
  const typed = push({
    entries: [diaryEntry],
    main: draft({
      equipment: [{ id: 'x', name: 'Crane', deployed: 1, runningHours: 5, idleHours: 0 }],
      weather: 'Cloudy',
      lostTimeHours: 1,
      lostTimeReason: 'Late start',
      hindrances: 'Client inspection',
    }),
  });
  assert.deepEqual(typed.equipment.map((row) => row.name), ['Crane']);
  assert.deepEqual([typed.weather, typed.lostTimeHours, typed.lostTimeReason, typed.hindrances], [
    'Cloudy',
    1,
    'Late start',
    'Client inspection',
  ]);
  assert.deepEqual(typed.siteDiary.kept, ['weather', 'lostTime', 'hindrances']);
  assert.equal(
    typed.warnings.includes(
      "The sheet already has plant that Head Office typed, so the site's is not put on it. Compare the two in Record progress.",
    ),
    true,
  );
  assert.equal(
    typed.warnings.includes(
      "The sheet already has weather, time lost and hindrances that Head Office typed, so the site's are not put on it. Compare them in Record progress.",
    ),
    true,
  );

  // Written by the last push: replaced by the site's now, and cleared where the site has none.
  const first = push({ entries: [diaryEntry] });
  const pushedSheet = draft({
    equipment: first.equipment,
    weather: first.weather,
    lostTimeHours: first.lostTimeHours,
    lostTimeReason: first.lostTimeReason,
    hindrances: first.hindrances,
    sitePush: { ...first.trace, pushedAt: null },
  });
  const changed = { ...diaryEntry, weather: 'Clear', lostTimeHours: 0, lostTimeReason: '', hindrances: '', equipment: [] };
  const again = push({ entries: [changed], main: pushedSheet });
  assert.deepEqual([again.weather, again.lostTimeHours, again.lostTimeReason, again.hindrances], ['Clear', 0, '', '']);
  assert.deepEqual(again.equipment, []);
  assert.deepEqual(again.siteDiary.kept, []);
});

test('a push turns sub-item figures into the item’s unit, by the breakdown in force', () => {
  // PCC broken down per 1 Cum into shuttering and concreting, 1 Cum each: they average.
  const plans = [
    perUnitPlan('2026-11', 'pcc', [
      { id: 's', parentId: null, description: 'Shuttering', qty: 1, order: 0 },
      { id: 'c', parentId: null, description: 'Concreting', qty: 1, order: 1 },
    ]),
  ];
  const result = push({
    plans,
    entries: [entry('Civil', '2026-11-16', 'Submitted', [['pcc', 's', 2], ['pcc', 'c', 1]], crew(['Mason', 4]))],
  });
  const row = result.rows.find((candidate) => candidate.boqItemId === 'pcc');
  assert.equal(row.siteQty, 1.5, '(2 + 1) Cum of stages, each half of a Cum of PCC');
  assert.equal(result.lines.find((line) => line.boqItemId === 'pcc').actualQty, 1.5);

  // With shares typed — shuttering 20%, concreting 80% — the same day is 0.4 + 0.8 Cum of PCC.
  const shared = push({
    plans: [
      perUnitPlan('2026-11', 'pcc', [
        { id: 's', parentId: null, description: 'Shuttering', qty: 1, order: 0, share: 20 },
        { id: 'c', parentId: null, description: 'Concreting', qty: 1, order: 1, share: 80 },
      ]),
    ],
    entries: [entry('Civil', '2026-11-16', 'Submitted', [['pcc', 's', 2], ['pcc', 'c', 1]], crew(['Mason', 4]))],
  });
  assert.equal(shared.rows.find((candidate) => candidate.boqItemId === 'pcc').siteQty, 1.2);
});

test('a line whose site entries were reopened drops back to blank on the next push', () => {
  const main = {
    id: 'Civil-2026-11-21',
    scope: 'Civil',
    date: '2026-11-21',
    status: 'Draft',
    lines: [
      { id: 'L1', boqItemId: 'pcc', boqSlNo: '2.2', description: 'PCC M10', unit: 'Cum', plannedQty: 6, actualQty: 1.5, actualEntered: true, remarks: '' },
      { id: 'L3', boqItemId: 'exc', boqSlNo: '3.1', description: 'Excavation', unit: 'Cum', plannedQty: 0, actualQty: 2, actualEntered: true, remarks: '' },
    ],
    manpower: [],
    equipment: [],
    remarks: '17 Nov: Pump broke down at noon',
    sitePush: {
      window: { startDate: '2026-11-15', endDate: '2026-11-21' },
      siteEntryIds: ['Civil-2026-11-16', 'Civil-2026-11-17'],
      lines: [
        { boqItemId: 'pcc', siteQty: 1.5, pushedQty: 1.5, note: '', days: [], remarks: '' },
        { boqItemId: 'exc', siteQty: 2, pushedQty: 2, note: '', days: [], remarks: '' },
      ],
      remarks: '17 Nov: Pump broke down at noon',
      pushCount: 1,
    },
  };
  const entries = [
    entry('Civil', '2026-11-16', 'Pushed', [['pcc', 'a1', 1.5]]),
    entry('Civil', '2026-11-17', 'Returned', [['exc', '', 2]], { remarks: 'Pump broke down at noon' }),
  ];
  const result = push({ main, entries });
  assert.deepEqual(result.errors, []);
  assert.deepEqual(
    result.lines.map((line) => [line.boqItemId, line.actualEntered, line.actualQty]),
    [
      ['pcc', true, 1.5],
      ['exc', false, 0],
    ],
  );
  // The last push's day remark gives way: the returned day no longer counts.
  assert.equal(result.remarks, '');
  assert.equal(result.trace.pushCount, 2);
  assert.deepEqual(result.entryIds, ['Civil-2026-11-16']);
});
