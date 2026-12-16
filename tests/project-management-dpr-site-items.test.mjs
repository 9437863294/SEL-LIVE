import assert from 'node:assert/strict';
import test from 'node:test';

const items = await import('../src/lib/project-management-dpr-site-items.ts');
const site = await import('../src/lib/project-management-dpr-site.ts');
const { buildDprPlan, dprCalendar, defaultDprSettings, indexDprActuals } = await import(
  '../src/lib/project-management-dpr-plan.ts'
);

const settings = { ...defaultDprSettings(), weeklyOff: [0] };
const draft = (overrides = {}) => ({
  scope: 'Civil',
  slNo: '1',
  description: 'Approach road',
  unit: 'Rmt',
  qty: 100,
  remarks: '',
  ...overrides,
});
const stored = [
  { id: 'road', scope: 'Civil', slNo: '1', description: 'Approach road', unit: 'Rmt', qty: 100 },
  { id: 'pit', scope: 'Civil', slNo: '2', description: 'Earth pits', unit: 'Nos', qty: 20 },
  { id: 'twr', scope: 'Erection', slNo: '1', description: 'Tower erection', unit: 'MT', qty: 50 },
  { id: 'kerb', scope: 'Civil', slNo: '3', description: 'Kerb', unit: 'Rmt', qty: 0 },
];
const node = (id, parentId, description, qty, extra = {}) => ({ id, parentId, description, qty, unit: '', share: null, order: 0, ...extra });
// The road: two layers of 1 Rmt per Rmt; the GSB layer in two passes, the first typed at 40%.
const breakdowns = [
  {
    id: 'road',
    itemId: 'road',
    scope: 'Civil',
    nodes: [
      node('gsb', null, 'GSB layer', 1, { order: 0 }),
      node('wmm', null, 'WMM layer', 1, { order: 1 }),
      node('gsb-a', 'gsb', 'GSB first pass', 1, { order: 0, share: 40 }),
      node('gsb-b', 'gsb', 'GSB second pass', 1, { order: 1 }),
    ],
  },
  // Kerb has no quantity of its own, yet holds sub-items: 2 Rmt of kerb stone per Rmt.
  { id: 'kerb', itemId: 'kerb', scope: 'Civil', nodes: [node('stone', null, 'Kerb stone', 2, { unit: 'Nos' })] },
];
const tree = items.buildDprSiteBreakdown(stored, breakdowns);
const check = (overrides = {}, input = {}) =>
  items.checkDprSiteItem({ draft: draft(overrides), editing: null, items: stored, settings, ...input });

test('stored items and breakdowns read safely; items sort by scope, then SL No', () => {
  const read = items.sanitizeDprSiteItem({ id: 'x', scope: 'Nowhere', slNo: ' 4 ', description: ' Kerb ', unit: 'm', qty: '-3' });
  assert.deepEqual(
    { scope: read.scope, slNo: read.slNo, description: read.description, unit: read.unit, qty: read.qty },
    { scope: 'Civil', slNo: '4', description: 'Kerb', unit: 'm', qty: 0 },
  );
  const sorted = items.sortDprSiteItems([
    { id: 'a', scope: 'Supply', slNo: '1', description: 'A' },
    { id: 'b', scope: 'Civil', slNo: '10', description: 'B' },
    { id: 'c', scope: 'Civil', slNo: '2', description: 'C' },
    { id: 'd', scope: 'Erection', slNo: '1.10', description: 'D' },
    { id: 'e', scope: 'Erection', slNo: '1.2', description: 'E' },
  ]);
  assert.deepEqual(sorted.map((item) => item.id), ['c', 'b', 'e', 'd', 'a']);
  const breakdown = items.sanitizeDprSiteItemBreakdown({
    id: 'road',
    nodes: [{ id: 'n', parentId: '', description: 'x', qty: '2', share: 0 }, { description: 'no id' }],
  });
  assert.deepEqual(breakdown.nodes, [{ id: 'n', parentId: null, description: 'x', qty: 2, unit: '', share: null, order: 0 }]);
  assert.equal(breakdown.itemId, 'road');
});

test('an item holds sub-items, and they hold their own — numbered under it, with no depth limit', () => {
  assert.deepEqual(tree.ordered.filter((n) => n.boqItemId === 'road').map((n) => [n.slNo, n.depth, n.isLeaf]), [
    ['1', 0, false],
    ['1.1', 1, false],
    ['1.1.1', 2, true],
    ['1.1.2', 2, true],
    ['1.2', 1, true],
  ]);
  // Twelve levels down still counts.
  const chain = Array.from({ length: 12 }, (_, index) => node(`d${index}`, index === 0 ? null : `d${index - 1}`, `Level ${index + 1}`, 1));
  const deep = items.buildDprSiteBreakdown(stored, [{ id: 'pit', itemId: 'pit', scope: 'Civil', nodes: chain }]);
  assert.equal(deep.nodes.get('d11').depth, 12);
  assert.equal(deep.nodes.get('d11').slNo, '2.1.1.1.1.1.1.1.1.1.1.1.1');
  assert.deepEqual(deep.leavesUnder('pit').map((n) => n.id), ['d11']);
  assert.equal(deep.rollUp((id) => (id === 'd11' ? 5 : 0)).get('pit'), 5);
});

test('figures roll up exactly as the per-unit breakdown says, item quantity or not', () => {
  const perUnit = items.dprSiteItemTree(stored[0], breakdowns);
  const done = { 'gsb-a': 50, 'gsb-b': 10, wmm: 30 };
  const rolled = tree.rollUp((id) => done[id] ?? 0);
  assert.equal(rolled.get('road'), site.dprSiteItemValue(perUnit, (leaf) => done[leaf.id] ?? 0));
  // 50 × 40% + 10 × 60% = 26 Rmt of GSB; half of the road's progress: 13 + 15 = 28 Rmt of road.
  assert.equal(rolled.get('gsb'), 26);
  assert.equal(rolled.get('road'), 28);
  // Kerb has no quantity: 10 stones at 2 per Rmt are 5 Rmt of kerb all the same.
  assert.equal(tree.rollUp((id) => (id === 'stone' ? 10 : 0)).get('kerb'), 5);
});

test('an item needs a scope, an SL No unique in it, a description and a unit', () => {
  assert.deepEqual(check({ slNo: '4' }), { errors: [], warnings: [] });
  assert.deepEqual(check({ slNo: '', description: ' ', unit: '' }).errors, [
    'Give the item an SL No.',
    'Describe the item.',
    "Give the item's unit.",
  ]);
  assert.deepEqual(check({ slNo: ' 2 ' }).errors, ['SL No 2 is already used in Civil (Earth pits).']);
  assert.deepEqual(check({ slNo: '2', scope: 'Supply' }).errors, []);
  assert.deepEqual(check({ slNo: '1' }, { editing: stored[0] }).errors, []);
  assert.deepEqual(check({ scope: 'Elsewhere', slNo: '9' }).errors, ["Choose the item's scope."]);
  assert.deepEqual(check({ slNo: '4', qty: -1 }).errors, ['The quantity must be a number, 0 or more.']);
  assert.deepEqual(check({ slNo: '4', unit: 'Nos', qty: 2.5 }).errors, ['Nos is counted in whole numbers.']);
  assert.equal(items.nextDprSiteItemSlNo(stored, 'Civil'), '4');
  assert.equal(items.nextDprSiteItemSlNo(stored, 'Supply'), '1');
});

test('once planned or recorded — on it or under it — an item keeps its scope and unit', () => {
  const use = { projections: 2, recordedDays: 0, projectedQty: 40 };
  assert.deepEqual(check({ scope: 'Supply' }, { editing: stored[0], use }).errors, [
    'It has 2 projections in Civil, so its scope stays Civil.',
  ]);
  assert.deepEqual(check({ unit: 'm' }, { editing: stored[0], use }).errors, ['It has 2 projections in Rmt, so its unit stays Rmt.']);
  assert.deepEqual(check({ unit: 'RMT' }, { editing: stored[0], use }).errors, []);
  assert.deepEqual(check({ scope: 'Supply', unit: 'm', slNo: '9' }, { editing: stored[0] }).errors, []);
  const over = check({}, { editing: stored[0], use: { projections: 1, recordedDays: 0, projectedQty: 120 } });
  assert.deepEqual(over.warnings, ['Its projections plan 120 Rmt, more than the 100 Rmt given for the whole item.']);
});

test('what stands on an item or under it, and whether it can be deleted with its sub-items', () => {
  const uses = items.dprSiteItemUses({
    targets: [{ boqItemId: 'road', plannedQty: 30 }, { boqItemId: 'road', plannedQty: 10.5 }],
    entries: [
      { date: '2026-11-20', lines: [{ boqItemId: 'stone', qty: 4 }] },
      { date: '2026-11-21', lines: [{ boqItemId: 'stone', qty: 0 }] },
    ],
  });
  assert.deepEqual(uses.get('road'), { projections: 2, recordedDays: 0, projectedQty: 40.5 });
  assert.deepEqual(items.dprSiteSubtreeUse(tree, 'kerb', uses), { projections: 0, recordedDays: 2, projectedQty: 0 });
  assert.deepEqual(items.dprSiteItemRemoval(items.dprSiteSubtreeUse(tree, 'road', uses)), {
    allowed: false,
    reason: 'It has 2 projections. Take them off in Projections first.',
  });
  assert.equal(items.dprSiteItemRemoval(items.dprSiteSubtreeUse(tree, 'kerb', uses)).allowed, false);
  assert.deepEqual(items.dprSiteItemRemoval(items.dprSiteSubtreeUse(tree, 'pit', uses)), { allowed: true });
});

test('a name already added is found — exactly, then by part — in the scope', () => {
  assert.deepEqual(items.findDprSiteMatches(tree, { text: '  approach   ROAD ', scope: 'Civil' }).exact.map((n) => n.id), ['road']);
  assert.deepEqual(items.findDprSiteMatches(tree, { text: 'gsb', scope: 'Civil' }).similar.map((n) => n.id), ['gsb', 'gsb-a', 'gsb-b']);
  assert.deepEqual(items.findDprSiteMatches(tree, { text: 'gs', scope: 'Civil' }).similar, []);
  assert.deepEqual(items.findDprSiteMatches(tree, { text: 'approach road', scope: 'Erection' }).exact, []);
});

test('a pasted list adds main items, each checked against the items there and the rows above it', () => {
  const rows = items.readDprSitePastedRows(['4\tSide drain\tRmt\t300', '2\tDuplicate\tNos\t1', '5\tPaving\tSqm\t', '4\tAgain\tRmt\t1'].join('\n'), {
    scope: 'Civil',
    items: stored,
    settings,
  });
  assert.deepEqual(
    rows.map((row) => [row.draft.slNo, row.draft.qty, row.errors]),
    [
      ['4', 300, []],
      ['2', 1, ['SL No 2 is already used in Civil (Earth pits).']],
      ['5', 0, []],
      ['4', 1, ['SL No 4 is already used in Civil (Side drain).']],
    ],
  );
});

test('site days read as sheets per main item, rolled up from its sub-items, for the Projections screens', () => {
  const sheets = items.dprSiteEntriesAsSheets(
    [
      { id: 'Civil-2026-11-20', scope: 'Civil', date: '2026-11-20', status: 'Submitted', lines: [{ key: 'gsb-a', boqItemId: 'gsb-a', nodeId: '', qty: 50 }, { key: 'wmm', boqItemId: 'wmm', nodeId: '', qty: 30 }, { key: 'pit', boqItemId: 'pit', nodeId: '', qty: 1 }] },
      { id: 'Civil-2026-11-21', scope: 'Civil', date: '2026-11-21', status: 'Draft', lines: [{ key: 'stone', boqItemId: 'stone', nodeId: '', qty: 10 }] },
    ],
    { tree, unitOf: (id) => (id === 'pit' ? 'Nos' : 'Rmt') },
  );
  assert.deepEqual(
    sheets.map((sheet) => [sheet.status, sheet.lines.map((row) => [row.boqItemId, row.actualQty, row.unit])]),
    [
      ['Submitted', [['road', 25, 'Rmt'], ['pit', 1, 'Nos']]],
      ['Draft', [['kerb', 5, 'Rmt']]],
    ],
  );
  const actuals = indexDprActuals(sheets);
  assert.equal(actuals.total('road'), 25);
  assert.equal(actuals.hasSheet('Civil', '2026-11-21'), false);
});

test('work entered on an item before it had sub-items stays in its total', () => {
  const sheets = items.dprSiteEntriesAsSheets(
    [{ id: 'Civil-2026-11-19', scope: 'Civil', date: '2026-11-19', status: 'Submitted', lines: [{ key: 'road', boqItemId: 'road', nodeId: '', qty: 7 }, { key: 'wmm', boqItemId: 'wmm', nodeId: '', qty: 10 }] }],
    { tree, unitOf: () => 'Rmt' },
  );
  assert.deepEqual(sheets[0].lines.map((row) => [row.boqItemId, row.actualQty]), [['road', 12]]);
  const rolled = items.rollUpDprSiteFigures(tree, (id) => ({ road: 7, wmm: 10 })[id] ?? 0);
  assert.equal(rolled.get('road'), 12);
  assert.equal(rolled.get('wmm'), 10);
});

test('a day lists each item with its tree: every sub-item its share of the month target, done rolled up', () => {
  const target = (id, boqItemId, plannedQty) => ({
    id, scope: 'Civil', boqItemId, boqSlNo: '', description: '', unit: 'Rmt', periodType: 'Month',
    startDate: '2026-11-01', endDate: '2026-11-30', plannedQty,
  });
  const plan = buildDprPlan([target('t1', 'road', 50), target('t2', 'kerb', 20), target('t3', 'pit', 4)], {
    calendar: dprCalendar(settings),
    decimalsFor: () => 3,
  });
  const entry = (date, lines) => ({ id: `Civil-${date}`, scope: 'Civil', date, status: 'Submitted', lines });
  const progress = site.indexDprSiteProgress([
    entry('2026-11-20', [{ key: 'gsb-a', boqItemId: 'gsb-a', nodeId: '', qty: 25 }, { key: 'pit', boqItemId: 'pit', nodeId: '', qty: 1 }]),
  ]);
  const day = items.buildDprSiteDayItems({
    items: stored.map(items.dprSiteItemLine),
    breakdown: tree,
    plan,
    range: { startDate: '2026-11-01', endDate: '2026-11-30' },
    scope: 'Civil',
    progress,
  });
  assert.deepEqual(day.map((row) => row.item.id), ['road', 'pit', 'kerb']);
  const road = day[0];
  assert.equal(road.target, 50);
  assert.deepEqual(road.nodes.map((n) => n.id), ['gsb', 'gsb-a', 'gsb-b', 'wmm']);
  // 1 Rmt of each per Rmt of road: 50 Rmt of every layer and pass this month.
  assert.deepEqual(road.leaves.map((leaf) => [leaf.key, leaf.planned]), [['gsb-a', 50], ['gsb-b', 50], ['wmm', 50]]);
  assert.equal(road.planned.get('gsb'), 50);
  // 25 of the first pass: 40% × 25% of GSB = 10 Rmt of GSB, half the road's weight: 5 Rmt of road.
  assert.equal(road.done.get('gsb'), 10);
  assert.equal(road.done.get('road'), 5);
  // Kerb, without a quantity: 2 stones per Rmt on 20 Rmt is 40 Nos.
  assert.deepEqual(day[2].leaves.map((leaf) => [leaf.key, leaf.planned]), [['stone', 40]]);
  assert.deepEqual(day[1].leaves.map((leaf) => [leaf.key, leaf.planned]), [['pit', 4]]);
});

test('an item may be linked to a BOQ line: stored safely, named by its SL No, flagged but never refused', () => {
  // No link, or one without a BOQ line id, reads as none; a stored one is kept, trimmed.
  assert.equal(items.sanitizeDprSiteItem({ id: 'x', scope: 'Civil', slNo: '1' }).boqLink, null);
  assert.equal(items.sanitizeDprSiteBoqLink({ boqSlNo: '7.2' }), null);
  assert.deepEqual(
    items.sanitizeDprSiteItem({ id: 'x', boqLink: { boqItemId: 'b7', boqSlNo: ' 7.2 ', description: ' GI strip ', unit: 'Rmt' } }).boqLink,
    { boqItemId: 'b7', boqSlNo: '7.2', description: 'GI strip', unit: 'Rmt' },
  );
  // A link copies what the line says, its ERP SL No standing in when it has no BOQ one.
  const link = items.dprSiteBoqLinkOf({ id: 'b7', boqSlNo: '', erpSlNo: 'E-12', description: 'GI strip 50x6', unit: 'Rmt' });
  assert.deepEqual(link, { boqItemId: 'b7', boqSlNo: 'E-12', description: 'GI strip 50x6', unit: 'Rmt' });
  assert.equal(items.dprSiteBoqLinkLabel(link), 'BOQ E-12');

  const linked = [
    { id: 'road', scope: 'Civil', slNo: '1', boqLink: link },
    { id: 'pit', scope: 'Civil', slNo: '2', boqLink: null },
  ];
  // The same line on another site item, a unit of its own, a line gone from the BOQ: each a word, no more.
  assert.deepEqual(items.dprSiteBoqLinkWarnings({ link: null, unit: 'Rmt', items: linked }), []);
  assert.deepEqual(items.dprSiteBoqLinkWarnings({ link, unit: 'rmt', items: linked, itemId: 'road', boqLineIds: new Set(['b7']) }), []);
  const warnings = items.dprSiteBoqLinkWarnings({ link, unit: 'Nos', items: linked, itemId: 'pit', boqLineIds: new Set(['b1']) });
  assert.equal(warnings.length, 3);
  assert.match(warnings[0], /BOQ E-12 is no longer in the project's BOQ/);
  assert.match(warnings[1], /measured in Rmt and this item in Nos/);
  assert.match(warnings[2], /also linked to Civil 1/);
  // A BOQ not loaded (or empty) says nothing about lines gone.
  assert.deepEqual(items.dprSiteBoqLinkWarnings({ link, unit: 'Rmt', items: [], boqLineIds: new Set() }), []);
  // The link is no part of the item's own checks.
  assert.deepEqual(items.checkDprSiteItem({ draft: draft({ boqLink: link, unit: 'Nos' }), editing: null, items: [], settings }).errors, []);
});

test("an item split 70/30 stands at 0.7 when only the 70% sub-item is done, and shows it — not 1", () => {
  // The user's case (2026-11-28): x, 1 Nos, split into a (70%, with a1) and b (30%, with b1), each 1 per Nos.
  const xTree = items.buildDprSiteBreakdown(
    [{ id: 'x', scope: 'Civil', slNo: '1', description: 'x', unit: 'nos', qty: 1 }],
    [
      {
        itemId: 'x',
        nodes: [
          node('a', null, 'a', 1, { order: 0, share: 70 }),
          node('b', null, 'b', 1, { order: 1, share: 30 }),
          node('a1', 'a', 'a1', 1),
          node('b1', 'b', 'b1', 1),
        ],
      },
    ],
  );
  const rolled = items.rollUpDprSiteFigures(xTree, (id) => ({ a1: 1 })[id] ?? 0);
  assert.equal(Math.round(rolled.get('x') * 1e6) / 1e6, 0.7);
  assert.equal(rolled.get('a'), 1);
  assert.equal(rolled.get('b') ?? 0, 0);
  // A whole-number unit no longer rounds a site figure away: 2 decimals in every unit ("keep 2 decimals").
  assert.equal(site.DPR_SITE_QTY_DECIMALS, 2);
  assert.equal(site.dprSiteQtyDecimals('nos'), 2);
  assert.equal(site.dprSiteQtyDecimals('Cum'), 2);
  // As the screens show it (`formatQtyFixed`): exactly two places — "it should show 0.70".
  const places = site.dprSiteQtyDecimals();
  const show = (value) => new Intl.NumberFormat('en-IN', { minimumFractionDigits: places, maximumFractionDigits: places }).format(value);
  assert.deepEqual([show(0.7), show(0.31), show(1 / 3), show(1)], ['0.70', '0.31', '0.33', '1.00']);
});

test('units come from Settings: offered first, matched in any case, a unit outside the list noted, not refused', async () => {
  const plan = await import('../src/lib/project-management-dpr-plan.ts');
  // Every project starts with a list; one that saved its own keeps it.
  assert.ok(plan.defaultDprSettings().units.includes('Rmt'));
  assert.deepEqual(plan.sanitizeDprSettings({ units: [' Cum ', 'cum', 'Rmt'] }).units, ['Cum', 'Rmt']);
  assert.deepEqual(plan.sanitizeDprSettings({}).units, plan.defaultDprSettings().units);
  // Offered: the list in its order, then units in use that it lacks — each once, whatever the case.
  assert.deepEqual(plan.dprUnitOptions({ units: ['Nos', 'Rmt', 'Cum'] }, ['nos', 'Mtr', 'cu.m', '']), ['Nos', 'Rmt', 'Cum', 'Mtr']);
  // Typed in another case or spacing, a unit takes the list's spelling; another stays as typed.
  assert.equal(plan.dprCanonicalUnit('nos', ['Nos', 'Rmt']), 'Nos');
  assert.equal(plan.dprCanonicalUnit('cu.m', ['Cum']), 'Cum');
  assert.equal(plan.dprCanonicalUnit('Mtr', ['Nos', 'Rmt']), 'Mtr');
  // A unit outside the list is a word, once per unit; an emptied list says nothing.
  assert.deepEqual(items.dprSiteUnitWarnings(['nos', 'Rmt', '', 'Mtr', 'mtr', 'Brass'], { units: ['Nos', 'Rmt'] }), [
    'Mtr and Brass are not in the units list (Daily Progress › Settings › Lists). Pick from the list, or add them there.',
  ]);
  assert.deepEqual(items.dprSiteUnitWarnings(['Mtr'], { units: [] }), []);
});

/* ── All needed (the user, 2026-12-02): an item done only when every sub-item has done its part ── */

const yNode = (id, parentId, description, qty, extra = {}) => ({ id, parentId, description, qty, unit: '', share: null, order: 0, ...extra });
const aItem = { id: 'a', scope: 'Civil', slNo: '1', description: 'A', unit: 'Nos', qty: 7 };
const xy = [yNode('x', null, 'X', 1, { order: 0 }), yNode('y', null, 'Y', 1, { order: 1 })];
const day = (date, lines, status = 'Submitted') => ({
  id: `Civil-${date}`,
  scope: 'Civil',
  date,
  status,
  lines: Object.entries(lines).map(([id, qty]) => ({ key: id, boqItemId: id, nodeId: '', qty })),
});

test('all needed: A = 7, 1 X and 1 Y per unit — X 5 and Y 7, or X 7 and Y 5, make 5 of A; by share they make 6', () => {
  const all = items.buildDprSiteBreakdown([aItem], [{ itemId: 'a', countBy: 'all', nodes: xy }]);
  const byShare = items.buildDprSiteBreakdown([aItem], [{ itemId: 'a', nodes: xy }]);
  assert.deepEqual([...all.allNeeded], ['a']);
  assert.equal(byShare.allNeeded.size, 0);
  const a = (tree, figures) => items.rollUpDprSiteFigures(tree, (id) => figures[id] ?? 0).get('a');
  assert.equal(a(all, { x: 5, y: 7 }), 5);
  assert.equal(a(all, { x: 7, y: 5 }), 5);
  assert.equal(a(all, { x: 7, y: 7 }), 7);
  assert.equal(a(all, { x: 7 }), 0);
  assert.equal(a(byShare, { x: 5, y: 7 }), 6);

  // The same on the sub-items page's own tree (per unit of the item).
  const perUnit = site.buildDprSiteTree(xy, 'Nos', 'all');
  assert.equal(site.dprSiteCountsAll(perUnit), true);
  assert.equal(site.dprSiteItemValue(perUnit, (leaf) => ({ x: 5, y: 7 })[leaf.id]), 5);
  assert.equal(site.dprSiteItemValue(site.buildDprSiteTree(xy, 'Nos'), (leaf) => ({ x: 5, y: 7 })[leaf.id]), 6);
});

test('all needed on a sub-item, at any depth: its least done, then by share above it', () => {
  // B, 10 Nos: P (half of B, all needed: 1 R and 2 S per P) and Q (the other half).
  const nodes = [
    yNode('p', null, 'P', 1, { order: 0, share: 50, countBy: 'all' }),
    yNode('q', null, 'Q', 1, { order: 1, share: 50 }),
    yNode('r', 'p', 'R', 1, { order: 0 }),
    yNode('s', 'p', 'S', 2, { order: 1 }),
  ];
  const tree = items.buildDprSiteBreakdown([{ ...aItem, id: 'b', qty: 10 }], [{ itemId: 'b', nodes }]);
  assert.deepEqual([...tree.allNeeded], ['p']);
  const rolled = items.rollUpDprSiteFigures(tree, (id) => ({ r: 6, s: 8, q: 10 })[id] ?? 0);
  // R 6 of 10, S 8 of 20: 4 P complete; B = half of 4/10 + half of 10/10 = 7.
  assert.deepEqual([rolled.get('p'), rolled.get('b')], [4, 7]);
  const perUnit = site.buildDprSiteTree(nodes, 'Nos');
  const perUnitRolled = site.dprSiteRollUp(perUnit, (node) => ({ r: 6, s: 8, q: 10 })[node.id] ?? 0);
  assert.deepEqual([perUnitRolled.get('p'), site.dprSiteItemValue(perUnit, (node) => ({ r: 6, s: 8, q: 10 })[node.id] ?? 0)], [4, 7]);
});

test('all needed over days: X one day and Y the next complete the units on the second day', () => {
  const tree = items.buildDprSiteBreakdown([aItem], [{ itemId: 'a', countBy: 'all', nodes: xy }]);
  const change = (before, during) => items.rollUpDprSiteChange(tree, (id) => before[id] ?? 0, (id) => during[id] ?? 0).get('a');
  assert.equal(change({}, { x: 5 }), 0);
  assert.equal(change({ x: 5 }, { y: 7 }), 5);
  assert.equal(change({ x: 5, y: 7 }, { x: 2 }), 2);
  // By share a period's figure is the period's own, rolled up.
  const byShare = items.buildDprSiteBreakdown([aItem], [{ itemId: 'a', nodes: xy }]);
  assert.equal(items.rollUpDprSiteChange(byShare, () => 99, (id) => ({ x: 5 })[id] ?? 0).get('a'), 2.5);

  // The site's days as sheets (Projections, trend): 0 on the 18th, 5 on the 20th; a draft never counts.
  const entries = [day('2026-11-20', { y: 7 }), day('2026-11-18', { x: 5 }), day('2026-11-19', { x: 2 }, 'Draft')];
  const sheets = items.dprSiteEntriesAsSheets(entries, { tree, unitOf: () => 'Nos' });
  assert.deepEqual(
    sheets.map((sheet) => [sheet.date, sheet.lines.find((line) => line.boqItemId === 'a')?.actualQty]),
    [['2026-11-20', 5], ['2026-11-18', 0], ['2026-11-19', 0]],
  );

  // The sub-items page's month figure: X before the month, Y in it.
  const perUnit = site.buildDprSiteTree(xy, 'Nos', 'all');
  const month = site.dprSiteDoneChange(perUnit, (node) => ({ x: 5 })[node.id] ?? 0, (node) => ({ y: 7 })[node.id] ?? 0);
  assert.deepEqual([month.item, month.byNode.get('y')], [5, 7]);

  // The daily entry's month: what is done before the month is not this month's.
  const progress = site.indexDprSiteProgress([day('2026-10-30', { x: 5 }), day('2026-11-04', { y: 7 })]);
  const [dayItem] = items.buildDprSiteDayItems({
    items: [aItem],
    breakdown: tree,
    plan: { qtyInRange: () => 7 },
    range: { startDate: '2026-11-01', endDate: '2026-11-30' },
    progress,
  });
  assert.equal(dayItem.done.get('a'), 5);
  assert.deepEqual(items.dprSiteBefore('2026-11-01'), { startDate: '', endDate: '2026-10-31' });
  assert.deepEqual(items.dprSiteBefore(''), { startDate: '', endDate: '0000-00-00' });
});

test('all needed: shares do not apply under it, and switching with work recorded under it is flagged', () => {
  const typedShares = [yNode('x', null, 'X', 1, { share: 150 }), yNode('y', null, 'Y', 1, { share: 20 })];
  const base = { target: 0, item: { boqSlNo: '1', erpSlNo: '', unit: 'Nos' }, month: '2026-11', recorded: new Set() };
  const byShare = site.checkDprSitePlan({ ...base, nodes: typedShares });
  assert.ok(byShare.errors.some((error) => error.includes('at most 100%')));
  const all = site.checkDprSitePlan({ ...base, nodes: typedShares, countBy: 'all' });
  assert.deepEqual(all.errors, []);
  assert.deepEqual(all.warnings, []);

  const switched = site.checkDprSitePlan({ ...base, nodes: xy, stored: xy, countBy: 'all', storedCountBy: 'share', recorded: new Set(['x']) });
  assert.deepEqual(switched.errors, []);
  assert.ok(switched.warnings.some((warning) => warning.startsWith('Item 1 is now counted another way')));
  // Not also the generic "counts differently" for the same change.
  assert.ok(!switched.warnings.some((warning) => warning.includes('will count differently')));
  const unchanged = site.checkDprSitePlan({ ...base, nodes: xy, stored: xy, countBy: 'all', storedCountBy: 'all', recorded: new Set(['x']) });
  assert.deepEqual(unchanged.warnings, []);

  // A sub-item switched, with work under it.
  const p = [yNode('p', null, 'P', 1), yNode('r', 'p', 'R', 1), yNode('s', 'p', 'S', 1)];
  const pAll = p.map((node) => (node.id === 'p' ? { ...node, countBy: 'all' } : node));
  const subSwitched = site.checkDprSitePlan({ ...base, nodes: pAll, stored: p, recorded: new Set(['r']) });
  assert.ok(subSwitched.warnings.some((warning) => warning.startsWith('1 P is now counted another way')));
});

test('all needed is stored on the item\'s sub-items record and on a sub-item; anything else reads as by share', () => {
  const read = items.sanitizeDprSiteItemBreakdown({
    id: 'a',
    countBy: 'all',
    nodes: [{ id: 'p', countBy: 'all' }, { id: 'q', countBy: 'odd' }, { id: 'r', parentId: 'p' }],
  });
  assert.equal(read.countBy, 'all');
  assert.deepEqual(read.nodes.map((node) => node.countBy ?? 'share'), ['all', 'share', 'share']);
  assert.equal(items.sanitizeDprSiteItemBreakdown({ id: 'a', nodes: [] }).countBy, 'share');
  // A leaf is never counted one way or the other.
  const tree = site.buildDprSiteTree([yNode('p', null, 'P', 1, { countBy: 'all' })], 'Nos');
  assert.equal(tree.nodes.get('p').countBy, 'share');
});

// The user, 2026-12-16: Power Transformer Foundation, 2 Nos; sub-items PTR-1 1 Nos and PTR-2 1 Nos —
// both done means the 2 Nos are done.
const ptrItem = { id: 'ptr', scope: 'Civil', slNo: '6', description: 'Power Transformer Foundation', unit: 'Nos', qty: 2 };
const ptrs = [yNode('p1', null, 'PTR-1', 1, { order: 0 }), yNode('p2', null, 'PTR-2', 1, { order: 1 })];

test('parts add up: each sub-item is some of the item\'s units, and their done adds up', () => {
  assert.equal(site.readDprSiteCountBy('parts'), 'parts');
  const tree = site.buildDprSiteTree(ptrs, 'Nos', 'parts');
  // Each part is half the item: per unit and as its weight alike; its own figure is kept.
  assert.deepEqual(tree.roots.map((root) => [root.qty, root.weight, root.partQty, root.unit]), [[0.5, 0.5, 1, 'Nos'], [0.5, 0.5, 1, 'Nos']]);
  const value = (figures) => site.dprSiteItemValue(tree, (leaf) => figures[leaf.id] ?? 0);
  assert.equal(value({ p1: 1, p2: 1 }), 2);
  assert.equal(value({ p1: 1 }), 1);
  assert.equal(value({}), 0);
  // By share, the same two 1s read as 1 of the 2 — what the user saw.
  assert.equal(site.dprSiteItemValue(site.buildDprSiteTree(ptrs, 'Nos'), (leaf) => ({ p1: 1, p2: 1 })[leaf.id]), 1);

  // The register's tree: each part's scope is its own figure, and the item rolls up to their sum.
  const register = items.buildDprSiteBreakdown([ptrItem], [{ itemId: 'ptr', countBy: 'parts', nodes: ptrs }]);
  assert.deepEqual([...register.addsUp], ['ptr']);
  assert.equal(register.allNeeded.size, 0);
  assert.deepEqual(['p1', 'p2'].map((id) => register.nodes.get(id).qty), [1, 1]);
  assert.equal(items.rollUpDprSiteFigures(register, (id) => ({ p1: 1, p2: 1 })[id] ?? 0).get('ptr'), 2);
  assert.equal(items.rollUpDprSiteFigures(register, (id) => ({ p2: 1 })[id] ?? 0).get('ptr'), 1);
  // Over days: the period's own figures add up.
  assert.equal(items.rollUpDprSiteChange(register, (id) => ({ p1: 1 })[id] ?? 0, (id) => ({ p2: 1 })[id] ?? 0).get('ptr'), 1);

  // Unequal parts: 3 of the item's 5 and 2 of them.
  const uneven = site.buildDprSiteTree([yNode('a', null, 'A', 3), yNode('b', null, 'B', 2, { order: 1 })], 'Nos', 'parts');
  assert.equal(site.dprSiteItemValue(uneven, (leaf) => ({ a: 3, b: 1 })[leaf.id] ?? 0), 4);

  // A part is counted in its parent's unit, whatever was typed on it.
  const typedUnit = site.buildDprSiteTree([yNode('a', null, 'A', 1, { unit: 'Cum' })], 'Nos', 'parts');
  assert.equal(typedUnit.roots[0].unit, 'Nos');
});

test('parts add up on a sub-item, at any depth, under an item by share', () => {
  // Foundations, 1 Lot: P "PTR foundations" 2 Nos per Lot, its parts PTR-1 and PTR-2.
  const nodes = [
    yNode('p', null, 'PTR foundations', 2, { unit: 'Nos', countBy: 'parts' }),
    yNode('p1', 'p', 'PTR-1', 1, { order: 0 }),
    yNode('p2', 'p', 'PTR-2', 1, { order: 1 }),
  ];
  const tree = site.buildDprSiteTree(nodes, 'Lot');
  assert.deepEqual(['p1', 'p2'].map((id) => tree.nodes.get(id).perItemUnit), [1, 1]);
  const rolled = site.dprSiteRollUp(tree, (node) => ({ p1: 1, p2: 1 })[node.id] ?? 0);
  assert.equal(rolled.get('p'), 2);
  assert.equal(site.dprSiteItemValue(tree, (node) => ({ p1: 1, p2: 1 })[node.id] ?? 0), 1);
  assert.equal(site.dprSiteItemValue(tree, (node) => ({ p1: 1 })[node.id] ?? 0), 0.5);
});

test('parts add up: the check wants a figure on each part, and the parts to come to the parent', () => {
  const base = { target: 0, item: { boqSlNo: '6', erpSlNo: '', unit: 'Nos' }, month: '2026-12', recorded: new Set(), countBy: 'parts' };
  assert.deepEqual(site.checkDprSitePlan({ ...base, nodes: ptrs, itemQty: 2 }), { errors: [], warnings: [] });
  // Shares typed under it do not apply, so they are not refused.
  const withShares = ptrs.map((node) => ({ ...node, share: 150 }));
  assert.deepEqual(site.checkDprSitePlan({ ...base, nodes: withShares, itemQty: 2 }).errors, []);
  // Not adding up to the item.
  const over = site.checkDprSitePlan({ ...base, nodes: ptrs, itemQty: 3 });
  assert.ok(over.errors.some((error) => error === 'The parts of 6 add up to 2 Nos, but it is 3 Nos. Make them add up to 3.'), over.errors.join(' | '));
  // An item with no quantity reads as 1: it is asked for its quantity.
  const noQty = site.checkDprSitePlan({ ...base, nodes: ptrs, itemQty: 0 });
  assert.ok(noQty.errors.some((error) => error.includes('has no quantity of its own') && error.includes('Give it its quantity, 2.')), noQty.errors.join(' | '));
  // The item's quantity unknown: not measured.
  assert.deepEqual(site.checkDprSitePlan({ ...base, nodes: ptrs }).errors, []);
  // A part with no figure.
  const blank = site.checkDprSitePlan({ ...base, nodes: [yNode('p1', null, 'PTR-1', 0), yNode('p2', null, 'PTR-2', 2, { order: 1 })], itemQty: 2 });
  assert.ok(blank.errors.some((error) => error.startsWith('1: enter how many Nos of 6 it is')), blank.errors.join(' | '));

  // On a sub-item: its parts come to its whole — 2 Nos per Lot on a 3 Lot item is 6 Nos.
  const nested = [
    yNode('p', null, 'PTR foundations', 2, { unit: 'Nos', countBy: 'parts' }),
    yNode('p1', 'p', 'PTR-1', 1, { order: 0 }),
    yNode('p2', 'p', 'PTR-2', 1, { order: 1 }),
  ];
  const nestedBase = { ...base, countBy: 'share', item: { boqSlNo: '6', erpSlNo: '', unit: 'Lot' } };
  assert.deepEqual(site.checkDprSitePlan({ ...nestedBase, nodes: nested, itemQty: 1 }).errors, []);
  assert.ok(site.checkDprSitePlan({ ...nestedBase, nodes: nested, itemQty: 3 }).errors.some((error) => error === 'The parts of 1 PTR foundations add up to 2 Nos, but it is 6 Nos. Make them add up to 6.'));

  // Stored, on the item's record and on a sub-item; a switch to it with work recorded is flagged.
  const read = items.sanitizeDprSiteItemBreakdown({ id: 'ptr', countBy: 'parts', nodes: [{ id: 'p', countBy: 'parts' }, { id: 'p1', parentId: 'p' }] });
  assert.equal(read.countBy, 'parts');
  assert.equal(read.nodes[0].countBy, 'parts');
  const switched = site.checkDprSitePlan({ ...base, nodes: ptrs, stored: ptrs, storedCountBy: 'share', recorded: new Set(['p1']), itemQty: 2 });
  assert.ok(switched.warnings.some((warning) => warning.startsWith('Item 6 is now counted another way')), switched.warnings.join(' | '));
});
