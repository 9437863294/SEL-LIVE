import assert from 'node:assert/strict';
import test from 'node:test';

const {
  NO_BREAKDOWN_FILTERS,
  breakdownBranches,
  breakdownCover,
  breakdownExportRows,
  breakdownFigures,
  breakdownScopes,
  breakdownUnits,
  checkSubItemText,
  filterBreakdown,
  newSubItemText,
  openBreakdownNodes,
  readBreakdownLines,
  recordedBoqIds,
  storedSubItemText,
  subItemEffect,
} = await import('../src/lib/project-management-boq-breakdown-register.ts');
const { boqNodeValues, buildBoqBreakdown } = await import('../src/lib/project-management-boq-subitems.ts');

/* ── Fixtures ───────────────────────────────────────────────────────────────────────────────── */

const items = [
  { id: 'cable', data: { 'ERP SL NO': '10', 'BOQ SL No': '3.1', Description: 'Control cable', Unit: 'Mtr', QTY: '1,200', 'Unit Rate': 100, 'Scope 1': 'Main', 'Scope 2': 'Supply' } },
  { id: 'head', data: { 'ERP SL NO': '1', 'BOQ SL No': '2', Description: 'EARTHING', Unit: '', QTY: '' } },
  { id: 'earth', data: { 'ERP SL NO': '2', 'BOQ SL No': '2.1', Description: 'Earthing system', Unit: 'LOT', QTY: 1, 'Unit Rate': 1000000, 'Budget Price': 820000, 'Scope 1': 'Main', 'Scope 2': 'Civil' } },
  { id: 'loose', data: { 'BOQ SL No': '9', Description: 'Added by hand', Unit: 'Nos', QTY: 4 } },
];
const lines = readBreakdownLines(items);

const part = (over) => ({ id: 'pits', boqItemId: 'earth', parentId: 'earth', slNo: '2.1.1', description: 'Earth pits', unit: 'Nos', qty: 12, weightPct: 40, order: 0, ...over });
const subItems = [
  part({}),
  part({ id: 'strip', slNo: '2.1.2', description: 'GI strip', unit: 'Rmt', qty: 340, weightPct: 30, order: 1, remarks: '75x10' }),
  part({ id: 'digging', parentId: 'pits', slNo: '2.1.1.1', description: 'Digging', weightPct: null }),
  part({ id: 'filling', parentId: 'pits', slNo: '2.1.1.2', description: 'Back-filling', weightPct: null, order: 1 }),
];
const tree = buildBoqBreakdown(lines, subItems);
const branches = breakdownBranches(tree);
const values = boqNodeValues(tree, (id) => lines.find((line) => line.id === id).values);
const find = (over) => filterBreakdown(branches, { ...NO_BREAKDOWN_FILTERS, ...over });
const ids = (nodes) => nodes.map((node) => node.id);

/* ── Lines ──────────────────────────────────────────────────────────────────────────────────── */

test('lines come in ERP order, those without a number last, and headings are left out', () => {
  assert.deepEqual(ids(lines), ['earth', 'cable', 'loose']);
});

test('a quantity stored with thousands commas is read as the number it is', () => {
  const cable = lines.find((line) => line.id === 'cable');
  assert.equal(cable.boqQty, 1200);
  assert.deepEqual(cable.values, { contract: 120000, budget: 0 });
});

test('a line without a Scope 2 is listed as unscoped', () => {
  assert.equal(lines.find((line) => line.id === 'loose').scope, 'Unscoped');
});

test('scopes that read the same are one choice', () => {
  assert.deepEqual(breakdownScopes([{ scope: 'Supply' }, { scope: 'civil' }, { scope: 'Civil ' }, { scope: 'SUPPLY' }]), ['civil', 'Supply']);
});

/* ── What holds work ────────────────────────────────────────────────────────────────────────── */

const nothing = { indents: [], purchaseOrders: [], workOrders: [], jmcEntries: [] };

test('indents, orders and work orders hold the lines they name', () => {
  const recorded = recordedBoqIds(lines, {
    ...nothing,
    indents: [{ items: [{ boqItemId: 'earth' }, { boqItemId: '' }, null] }],
    purchaseOrders: [{ items: [{ boqItemId: 'cable' }] }, {}],
    workOrders: [{ items: [{ boqItemId: 'pits' }] }],
  });
  assert.deepEqual([...recorded].sort(), ['cable', 'earth', 'pits']);
});

test('a measurement holds its line by scopes and serial, however it spells them', () => {
  assert.deepEqual([...recordedBoqIds(lines, { ...nothing, jmcEntries: [{ items: [{ scope1: 'main', scope2: 'CIVIL', boqSlNo: '2.1' }] }] })], ['earth']);
  assert.deepEqual([...recordedBoqIds(lines, { ...nothing, jmcEntries: [{ items: [{ 'Scope 1': 'Main', 'Scope 2': 'Civil', 'SL. No.': '2.1' }] }] })], ['earth']);
  assert.deepEqual([...recordedBoqIds(lines, { ...nothing, jmcEntries: [{ items: [{ scope1: 'Other', scope2: 'Civil', boqSlNo: '2.1' }] }] })], []);
});

test('a measurement that fits two lines holds both, and one without a serial holds none', () => {
  const twins = readBreakdownLines([
    { id: 'a', data: { 'BOQ SL No': '5', Unit: 'Nos', QTY: 1, 'Scope 2': 'Civil' } },
    { id: 'b', data: { 'BOQ SL No': '5', Unit: 'Nos', QTY: 2, 'Scope 2': 'Civil' } },
    { id: 'c', data: { Unit: 'Nos', QTY: 2 } },
  ]);
  const recorded = recordedBoqIds(twins, { ...nothing, jmcEntries: [{ items: [{ scope2: 'Civil', boqSlNo: '5' }, { boqSlNo: '' }] }] });
  assert.deepEqual([...recorded].sort(), ['a', 'b']);
});

/* ── The list ───────────────────────────────────────────────────────────────────────────────── */

test('with no filter every line is listed with all its parts', () => {
  assert.deepEqual(find({}).map((group) => ids(group.nodes)), [
    ['earth', 'pits', 'digging', 'filling', 'strip'],
    ['cable'],
    ['loose'],
  ]);
});

test('a match deep in a breakdown brings every level above it', () => {
  assert.deepEqual(find({ search: 'digging' }).map((group) => ids(group.nodes)), [['earth', 'pits', 'digging']]);
});

test('a found line brings its own parts', () => {
  assert.deepEqual(find({ search: 'earth pits' }).map((group) => ids(group.nodes)), [['earth', 'pits', 'digging', 'filling']]);
});

test('the ERP number finds its line', () => {
  assert.deepEqual(find({ search: '10' }).map((group) => group.line.id), ['cable']);
});

test('lines are filtered by scope and by how they are broken down', () => {
  assert.deepEqual(find({ scope: 'SUPPLY' }).map((group) => group.line.id), ['cable']);
  assert.deepEqual(find({ show: 'broken' }).map((group) => group.line.id), ['earth']);
  assert.deepEqual(find({ show: 'whole' }).map((group) => group.line.id), ['cable', 'loose']);
  assert.deepEqual(find({ show: 'uneven' }).map((group) => group.line.id), ['earth']);
});

test('a closed level hides everything under it', () => {
  const [earth] = find({});
  assert.deepEqual(ids(openBreakdownNodes(earth.nodes, new Set())), ['earth', 'pits', 'digging', 'filling', 'strip']);
  assert.deepEqual(ids(openBreakdownNodes(earth.nodes, new Set(['pits']))), ['earth', 'pits', 'strip']);
  assert.deepEqual(ids(openBreakdownNodes(earth.nodes, new Set(['earth']))), ['earth']);
});

test('what the parts cover is the sum of their shares', () => {
  assert.equal(Math.round(breakdownCover(tree, tree.nodes.get('earth')) * 100), 70);
  assert.equal(breakdownCover(tree, tree.nodes.get('pits')), 1, 'blank shares split the whole');
  assert.equal(breakdownCover(tree, tree.nodes.get('cable')), null);
});

test('the figures add the lines, never their parts on top', () => {
  assert.deepEqual(breakdownFigures(find({}), tree, values), {
    lines: 3, broken: 1, subItems: 4, uneven: 1, contract: 1120000, budget: 820000,
  });
  assert.equal(breakdownFigures(find({ search: 'digging' }), tree, values).contract, 1000000);
});

/* ── Typing a sub-item ──────────────────────────────────────────────────────────────────────── */

const place = { boqItemId: 'earth', parentId: 'earth', order: 2 };
const typed = (over) => ({ slNo: '2.1.3', unit: 'Nos', description: 'Testing', qty: '4', weightPct: '', remarks: '', ...over });
const check = (over, options = {}) =>
  checkSubItemText({ text: typed(over), place, breakdown: tree, recordedIds: new Set(), ...options });

test('a new part starts with the next serial and the unit of what it is part of', () => {
  assert.deepEqual(newSubItemText(tree.nodes.get('earth'), tree.childrenOf('earth')), {
    slNo: '2.1.3', unit: 'LOT', description: '', qty: '', weightPct: '', remarks: '',
  });
});

test('a stored part opens as it was typed, a blank share staying blank', () => {
  assert.equal(storedSubItemText(subItems[1]).remarks, '75x10');
  assert.equal(storedSubItemText(subItems[2]).weightPct, '');
  assert.equal(storedSubItemText(part({ qty: 0.5 })).qty, '0.5');
});

test('what is typed becomes the draft that is stored', () => {
  const { draft, problems } = check({ slNo: ' 2.1.3 ', qty: '1,200', weightPct: '30%' });
  assert.deepEqual(problems, {});
  assert.deepEqual(draft, {
    boqItemId: 'earth', parentId: 'earth', slNo: '2.1.3', description: 'Testing', unit: 'Nos', qty: 1200, weightPct: 30, order: 2, remarks: '',
  });
});

test('every refusal of the breakdown rules lands beside its own box', () => {
  assert.deepEqual(Object.keys(check({ slNo: '' }).problems), ['slNo']);
  assert.deepEqual(Object.keys(check({ slNo: '2.1.1' }).problems), ['slNo']);
  assert.deepEqual(Object.keys(check({ description: ' ' }).problems), ['description']);
  assert.deepEqual(Object.keys(check({ unit: '' }).problems), ['unit']);
  assert.deepEqual(Object.keys(check({ qty: '0' }).problems), ['qty']);
  assert.deepEqual(Object.keys(check({ qty: '2.5' }).problems), ['qty'], 'Nos are whole');
  assert.deepEqual(Object.keys(check({ unit: 'Rmt', qty: '2.12345' }).problems), ['qty']);
  assert.deepEqual(Object.keys(check({ weightPct: '0' }).problems), ['weightPct']);
  assert.deepEqual(Object.keys(check({ weightPct: '31' }).problems), ['weightPct'], '40 + 30 + 31 is over 100');
});

test('a changed unit is refused beside the unit once work is recorded', () => {
  const text = { ...storedSubItemText(subItems[1]), unit: 'Kg' };
  const result = checkSubItemText({ text, place, editingId: 'strip', breakdown: tree, recordedIds: new Set(['strip']) });
  assert.deepEqual(Object.keys(result.problems), ['unit']);
});

test('a line that holds work already is refused as a whole, not beside a box', () => {
  const text = typed({ slNo: '3.1.1' });
  const result = checkSubItemText({
    text, place: { boqItemId: 'cable', parentId: 'cable', order: 0 }, breakdown: tree, recordedIds: new Set(['cable']),
  });
  assert.deepEqual(Object.keys(result.problems), ['form']);
});

test('a box that holds no number says so in plain words', () => {
  assert.match(check({ qty: '' }).problems.qty, /Type the quantity/);
  assert.match(check({ qty: '12 nos' }).problems.qty, /Type a number/);
  assert.match(check({ weightPct: 'half' }).problems.weightPct, /Type a number/);
});

test('shares that leave part of the line uncovered are a warning, not a refusal', () => {
  const { problems, warnings } = check({ weightPct: '10' });
  assert.deepEqual(problems, {});
  assert.equal(warnings.length, 1);
});

test('the effect shows what the part takes of its line before it is saved', () => {
  const earth = lines.find((line) => line.id === 'earth');
  const blank = subItemEffect({ draft: check({}).draft, line: earth, subItems });
  assert.equal(Math.round(blank.share * 100), 30, 'a blank share takes what is left');
  assert.equal(Math.round(blank.contract), 300000);
  assert.equal(Math.round(blank.budget), 246000);
  const edited = subItemEffect({
    draft: checkSubItemText({ text: { ...storedSubItemText(subItems[0]), weightPct: '50' }, place: { ...place, order: 0 }, editingId: 'pits', breakdown: tree, recordedIds: new Set() }).draft,
    editingId: 'pits', line: earth, subItems,
  });
  assert.equal(Math.round(edited.contract), 500000);
});

test('the unit box offers each unit once', () => {
  assert.deepEqual(breakdownUnits(lines, subItems), ['LOT', 'Mtr', 'Nos', 'Rmt']);
});

/* ── Excel ──────────────────────────────────────────────────────────────────────────────────── */

test('the Excel file holds every level, with figures as numbers', () => {
  const rows = breakdownExportRows({ groups: find({ show: 'broken' }), breakdown: tree, values, subItems, recordedIds: new Set(['strip']) });
  assert.equal(rows.length, 5);
  assert.deepEqual(rows.map((row) => [row.level, row.serial, row.partOf, row.recorded]), [
    [0, '2.1', '', 'No'],
    [1, '2.1.1', '2.1', 'No'],
    [2, '2.1.1.1', '2.1.1', 'No'],
    [2, '2.1.1.2', '2.1.1', 'No'],
    [1, '2.1.2', '2.1', 'Yes'],
  ]);
  assert.equal(rows[0].share, null);
  assert.equal(Math.round(rows[4].contract), 300000);
  assert.equal(rows[4].remarks, '75x10');
});

test('what holds work is left blank when it could not be read', () => {
  const rows = breakdownExportRows({ groups: find({ show: 'broken' }), breakdown: tree, values, subItems, recordedIds: null });
  assert.equal(rows[0].recorded, '');
});
