import assert from 'node:assert/strict';
import test from 'node:test';

const reports = await import('../src/lib/project-management-dpr-site-reports.ts');
const items = await import('../src/lib/project-management-dpr-site-items.ts');
const { buildDprLostTime, buildDprHindrances } = await import('../src/lib/project-management-dpr.ts');

const stored = [
  { id: 'road', scope: 'Civil', slNo: '1', description: 'Approach road', unit: 'Rmt', qty: 100 },
  { id: 'pit', scope: 'Civil', slNo: '2', description: 'Earth pits', unit: 'Nos', qty: 20 },
  { id: 'kerb', scope: 'Civil', slNo: '3', description: 'Kerb', unit: 'Rmt', qty: 0 },
  { id: 'twr', scope: 'Erection', slNo: '1', description: 'Tower erection', unit: 'MT', qty: 50 },
];
const node = (id, parentId, description, qty, extra = {}) => ({ id, parentId, description, qty, unit: '', share: null, order: 0, ...extra });
const tree = items.buildDprSiteBreakdown(stored, [
  {
    itemId: 'road',
    nodes: [
      node('gsb', null, 'GSB layer', 1, { order: 0 }),
      node('wmm', null, 'WMM layer', 1, { order: 1 }),
      node('gsb-a', 'gsb', 'GSB first pass', 1, { order: 0, share: 40 }),
      node('gsb-b', 'gsb', 'GSB second pass', 1, { order: 1 }),
    ],
  },
  { itemId: 'kerb', nodes: [node('stone', null, 'Kerb stone', 2, { unit: 'Nos' })] },
]);
const day = (scope, date, status, lines, extra = {}) => ({
  id: `${scope}-${date}`,
  scope,
  date,
  status,
  lines: lines.map(([id, qty]) => ({ key: id, boqItemId: id, nodeId: '', qty })),
  ...extra,
});
const entries = [
  day('Civil', '2026-10-30', 'Submitted', [['wmm', 5]]),
  day('Civil', '2026-11-19', 'Submitted', [], { lostTimeHours: 2, lostTimeReason: 'Rain', weather: 'Rain', hindrances: 'Cement short' }),
  day('Civil', '2026-11-20', 'Submitted', [['gsb-a', 50], ['wmm', 30], ['pit', 1]], { manpower: [{ id: 'm', trade: 'Mason', count: 4 }, { id: 'h', trade: 'Helper', count: 6 }] }),
  day('Civil', '2026-11-21', 'Draft', [['stone', 10]]),
  day('Civil', '2026-11-24', 'Submitted', [['wmm', 10], ['pit', 2]]),
  day('Erection', '2026-11-24', 'Submitted', [['twr', 3]]),
];
const NOV = { startDate: '2026-11-01', endDate: '2026-11-30' };
const plan = { qtyInRange: (id) => ({ road: 40, pit: 10 })[id] ?? 0 };

test('progress: every item and sub-item over the period — planned by share, done rolled up, to date, against its whole quantity', () => {
  const { rows, summary } = reports.buildDprSiteProgressReport({ tree, items: stored, entries, plan, range: NOV, scope: 'Civil' });
  assert.deepEqual(rows.map((row) => row.node.id), ['road', 'gsb', 'gsb-a', 'gsb-b', 'wmm', 'pit', 'kerb', 'stone']);
  const of = (id) => rows.find((row) => row.node.id === id);

  // A sub-item at 1 Rmt per Rmt of road is planned the road's 40 and owes the road's 100 in all;
  // October's 5 count to date, not in the period; a draft never counts.
  const wmm = of('wmm');
  assert.deepEqual(
    [wmm.plannedQty, wmm.doneQty, wmm.toDateQty, wmm.totalQty, wmm.progressPct, wmm.balanceQty, wmm.workedDays, wmm.lastWorkedDate],
    [40, 40, 45, 100, 45, 55, 2, '2026-11-24'],
  );
  const pit = of('pit');
  assert.deepEqual([pit.plannedQty, pit.doneQty, pit.varianceQty, pit.achievementPct, pit.totalQty, pit.progressPct, pit.balanceQty], [10, 3, -7, 30, 20, 15, 17]);
  // The road follows its sub-items by share, as everywhere else on the site screens.
  const expectedRoad = items.rollUpDprSiteFigures(tree, (id) => ({ 'gsb-a': 50, wmm: 40 })[id] ?? 0).get('road');
  assert.equal(of('road').doneQty, Math.round(expectedRoad * 1e6) / 1e6);
  assert.equal(of('road').workedDays, 2);
  // No quantity given: the item is read as 1 unit, its sub-items by their quantity per unit (Kerb stone 2 Nos per Rmt).
  assert.deepEqual(
    [of('kerb').totalQty, of('kerb').scopeGiven, of('kerb').progressPct, of('kerb').balanceQty, of('stone').totalQty, of('stone').scopeGiven],
    [1, false, 0, 1, 2, false],
  );
  assert.equal(of('road').scopeGiven, true);
  // Nothing planned is no achievement, not 0%.
  assert.deepEqual([of('stone').achievementPct, of('stone').doneQty], [null, 0]);

  assert.equal(summary.items, 3);
  assert.equal(summary.planned, 2);
  assert.equal(summary.worked, 2);
  assert.equal(summary.onPlan + summary.behind, 2);
  assert.ok(summary.behind >= 1);
  assert.equal(summary.unplanned, 0);
  assert.equal(summary.completed, 0);
  assert.equal(summary.daysWorked, 2);

  // Another scope's items and days stay out; all scopes take them in.
  const all = reports.buildDprSiteProgressReport({ tree, items: stored, entries, plan, range: NOV });
  assert.equal(all.rows.find((row) => row.node.id === 'twr').doneQty, 3);
  assert.equal(all.summary.items, 4);
});

test('day by day: what was done on each day recorded, line by line, parents rolled up', () => {
  const { dates, rows } = reports.buildDprSiteDailyRegister({ tree, entries, range: NOV, scope: 'Civil' });
  // The draft day and the day with nothing on it are left out; October is outside the period.
  assert.deepEqual(dates, ['2026-11-20', '2026-11-24']);
  const of = (id) => rows.find((row) => row.node.id === id);
  assert.deepEqual([...of('wmm').byDate], [['2026-11-20', 30], ['2026-11-24', 10]]);
  assert.equal(of('wmm').total, 40);
  assert.deepEqual([...of('pit').byDate], [['2026-11-20', 1], ['2026-11-24', 2]]);
  assert.equal(of('stone').total, 0);
  // A parent's day is its children's that day.
  const road20 = items.rollUpDprSiteFigures(tree, (id) => ({ 'gsb-a': 50, wmm: 30 })[id] ?? 0).get('road');
  assert.equal(of('road').byDate.get('2026-11-20'), Math.round(road20 * 1e6) / 1e6);
});

test('recording: each recording day up to today is submitted, a draft or missing; an entry on another day is extra', () => {
  const expected = { Civil: ['2026-11-19', '2026-11-20', '2026-11-21', '2026-11-22', '2026-11-23', '2026-11-24', '2026-11-25'] };
  const { rows, summary } = reports.buildDprSiteRecordingStatus({
    entries,
    scopes: ['Civil'],
    range: NOV,
    expectedDates: (scope) => expected[scope] ?? [],
    today: '2026-11-24',
  });
  assert.deepEqual(
    rows.map((row) => [row.date, row.state]),
    [
      ['2026-11-24', 'Submitted'],
      ['2026-11-23', 'Missing'],
      ['2026-11-22', 'Missing'],
      ['2026-11-21', 'Draft'],
      ['2026-11-20', 'Submitted'],
      ['2026-11-19', 'Submitted'],
    ],
  );
  assert.deepEqual(summary, { expected: 6, submitted: 3, drafts: 1, missing: 2, extra: 0 });
  const the20th = rows.find((row) => row.date === '2026-11-20');
  assert.deepEqual([the20th.lines, the20th.manpower, the20th.expected], [3, 10, true]);
  // A day that is not a recording day, entered anyway, is counted as extra — never as missing.
  const weekly = reports.buildDprSiteRecordingStatus({
    entries,
    scopes: ['Civil'],
    range: NOV,
    expectedDates: () => ['2026-11-20'],
    today: '2026-11-24',
  });
  assert.deepEqual(weekly.summary, { expected: 1, submitted: 3, drafts: 1, missing: 0, extra: 3 });
});

test("the site's days carry their diary to the shared builders: lost time, weather, hindrances", () => {
  const sheets = items.dprSiteEntriesAsSheets(entries, { tree, unitOf: () => 'Rmt' });
  const lost = buildDprLostTime(sheets, { scope: 'Civil', range: NOV });
  assert.deepEqual(lost.map((row) => [row.date, row.hours, row.reason, row.weather]), [['2026-11-19', 2, 'Rain', 'Rain']]);
  assert.deepEqual(buildDprHindrances(sheets, { scope: 'Civil', range: NOV }).map((row) => row.hindrances), ['Cement short']);
});

test("an item with no quantity given is read as 1 unit, so its sub-items' scopes still show (the user's switchyard)", () => {
  // A. Switchyard Foundation, 1 Lot (no quantity given) → 220KV side 1 Nos per Lot → P1S column 7 per Nos → raft 7 per Nos.
  const yard = items.buildDprSiteBreakdown(
    [{ id: 'yard', scope: 'Civil', slNo: 'A', description: 'Switchyard foundation', unit: 'Lot', qty: 0 }],
    [
      {
        itemId: 'yard',
        nodes: [
          node('kv220', null, '220KV side', 1, { unit: 'Nos', share: 50 }),
          node('p1s', 'kv220', 'P1S column', 7),
          node('raft', 'p1s', 'Raft', 7),
        ],
      },
    ],
  );
  const raftDone = [day('Civil', '2026-11-20', 'Submitted', [['raft', 7]])];
  const { rows, summary } = reports.buildDprSiteProgressReport({
    tree: yard,
    items: [{ id: 'yard', qty: 0 }],
    entries: raftDone,
    plan: { qtyInRange: () => 0 },
    range: NOV,
  });
  const of = (id) => rows.find((row) => row.node.id === id);
  assert.deepEqual(
    ['yard', 'kv220', 'p1s', 'raft'].map((id) => [of(id).totalQty, of(id).scopeGiven]),
    [[1, false], [1, false], [7, false], [49, false]],
  );
  assert.equal(of('raft').toDateQty, 7);
  assert.equal(Math.round(of('raft').progressPct * 100) / 100, 14.29);
  assert.equal(of('raft').balanceQty, 42);
  assert.equal(summary.completed, 0);
});

test("All needed (the user's A = 7 with X and Y): the reports count only units every sub-item has done", () => {
  const a = items.buildDprSiteBreakdown(
    [{ id: 'a', scope: 'Civil', slNo: '1', description: 'A', unit: 'Nos', qty: 7 }],
    [{ itemId: 'a', countBy: 'all', nodes: [node('x', null, 'X', 1, { order: 0 }), node('y', null, 'Y', 1, { order: 1 })] }],
  );
  const days = [
    day('Civil', '2026-10-30', 'Submitted', [['x', 3]]),
    day('Civil', '2026-11-18', 'Submitted', [['x', 2]]),
    day('Civil', '2026-11-20', 'Submitted', [['y', 7]]),
  ];
  const { rows } = reports.buildDprSiteProgressReport({
    tree: a,
    items: [{ id: 'a', qty: 7 }],
    entries: days,
    plan: { qtyInRange: () => 7 },
    range: NOV,
  });
  const of = (id) => rows.find((row) => row.node.id === id);
  // X 5 and Y 7 to date: 5 of A; October's X alone completed none, so all 5 are November's.
  assert.deepEqual([of('a').toDateQty, of('a').doneQty, of('a').balanceQty], [5, 5, 2]);
  assert.equal(Math.round(of('a').progressPct * 100) / 100, 71.43);

  const register = reports.buildDprSiteDailyRegister({ tree: a, entries: days, range: NOV });
  assert.deepEqual(register.dates, ['2026-11-18', '2026-11-20']);
  const aRow = register.rows.find((row) => row.node.id === 'a');
  assert.deepEqual([...aRow.byDate], [['2026-11-20', 5]]);
  assert.equal(aRow.total, 5);
});
