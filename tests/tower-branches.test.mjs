import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_TOWER_PROGRESS_SETTINGS,
  buildTowerSpans,
  calculateTowerProgressSummary,
  computeTowerProgressPct,
  emptyActivityState,
  emptyTowerActivities,
  isMainSpanUpdate,
  applyTowerActivityConfig,
  defaultTowerActivityConfig,
  leastAdvancedStatus,
  branchTargetIds,
  looksLikeBay,
  readTower,
  spanActivityState,
  validateTowerProgressUpdate,
} from '../src/lib/project-management-tower-progress.ts';
import { parseTowerImportRows, planTowerImportOrder, planTowerImportTopology } from '../src/lib/project-management-tower-import.ts';
import { planTowerStretch, spanPath, spanStatusRuns } from '../src/lib/project-management-tower-stretches.ts';
import { buildPictorialLine, pictorialSnapshotRows, planBulkCompletion, replaySpanStatuses } from '../src/lib/project-management-tower-pictorial.ts';
import { buildActivityRegisterRows } from '../src/lib/project-management-tower-reports.ts';
import { TOWER_ACTIVITY_LIST } from '../src/lib/project-management-tower-progress.ts';

/* ── The user's line (2026-12-15) ────────────────────────────────────────────────────────────── */
//
//            Bay-1     Bay-2
//              ↑         ↑
//              16        17
//                \      /
//                  15
//                  |
//                  14 — 13 — 12

const tower = (towerNo, sequence, extra = {}, states = {}) => {
  const activities = emptyTowerActivities();
  Object.entries(states).forEach(([key, value]) => {
    activities[key] = { ...activities[key], ...(typeof value === 'string' ? { status: value } : value) };
  });
  return { id: `id-${towerNo}`, towerNo, sequence, customFields: {}, activities, overallProgressPct: 0, ...extra };
};

const LINE = () => [
  tower('12', 1, { spanToNextM: 300 }),
  tower('13', 2, { spanToNextM: 310 }),
  tower('14', 3, { spanToNextM: 320 }),
  tower('15', 4, { spansTo: [{ towerId: 'id-16', lengthM: 78 }, { towerId: 'id-17', lengthM: 90 }] }),
  tower('16', 5, { spanToNextM: 11 }),
  tower('BAY-1', 6, { kind: 'bay', spanToNextM: 61 }),
  tower('17', 7, { spanToNextM: 62 }),
  tower('BAY-2', 8, { kind: 'bay', spanToNextM: 88 }),
];

const spanNames = (spans) => spans.map((span) => `${span.from.towerNo}>${span.to.towerNo}${span.main ? '' : '*'}`);

test('the line’s spans follow each tower’s strings: a fork has two, a bay none', () => {
  const spans = buildTowerSpans(LINE());
  assert.deepEqual(spanNames(spans), ['12>13', '13>14', '14>15', '15>16', '15>17*', '16>BAY-1', '17>BAY-2']);
  assert.equal(spans.find((span) => span.to.towerNo === '17').lengthM, 90);
  assert.equal(spans.find((span) => span.to.towerNo === 'BAY-1').lengthM, 11, 'the default span carries its tower’s length');
  assert.ok(looksLikeBay('BAY-1') && looksLikeBay('bay 2') && !looksLikeBay('Bayan-3'));
});

test('a straight line without bays or lists is as it always was', () => {
  const spans = buildTowerSpans([tower('T-1', 1, { spanToNextM: 100 }), tower('T-2', 2), tower('T-3', 3)]);
  assert.deepEqual(spanNames(spans), ['T-1>T-2', 'T-2>T-3']);
});

test('the summary counts work towers without bays, and every span with its own state', () => {
  const towers = LINE();
  towers[3].activities.stringing = { ...emptyActivityState(), status: 'Completed', quantityM: 78 };
  towers[3].branchActivities = { 'id-17': { stringing: { ...emptyActivityState(), status: 'In Progress' } } };
  const summary = calculateTowerProgressSummary(towers, DEFAULT_TOWER_PROGRESS_SETTINGS);
  assert.equal(summary.totalTowers, 6, 'two bays left out');
  assert.equal(summary.totalSpans, 7);
  const stringing = summary.activities.find((entry) => entry.activity === 'stringing');
  assert.equal(stringing.total, 7);
  assert.equal(stringing.completed, 1);
  assert.equal(stringing.inProgress, 1, 'the branch 15 → 17 counts on its own');
  assert.equal(computeTowerProgressPct(towers[5]), 0, 'a bay has no progress of its own');
});

test('a branch span reads its own state; updates belong to it only when they name it', () => {
  const towers = LINE();
  towers[3].branchActivities = { 'id-17': { stringing: { ...emptyActivityState(), status: 'Completed' } } };
  const [main, branch] = buildTowerSpans(towers).filter((span) => span.from.towerNo === '15');
  assert.equal(spanActivityState(main, 'stringing').status, 'Not Started');
  assert.equal(spanActivityState(branch, 'stringing').status, 'Completed');
  assert.deepEqual(branchTargetIds(towers[3]), ['id-17']);
  assert.equal(isMainSpanUpdate({}, ['id-17']), true, 'an update from before branches is the main span’s');
  assert.equal(isMainSpanUpdate({ spanToId: 'id-16' }, ['id-17']), true);
  assert.equal(isMainSpanUpdate({ spanToId: 'id-17' }, ['id-17']), false);
});

test('a stored tower reads its bay mark, its strings and its branches’ states tolerantly', () => {
  const read = readTower('id-15', {
    towerNo: '15',
    kind: 'tower',
    spansTo: [{ towerId: 'id-16', lengthM: '78' }, { towerId: 'id-16' }, { towerId: '' }, { towerId: 'id-17', lengthM: -3 }],
    branchActivities: { 'id-17': { stringing: { status: 'Completed' }, 'Bad Key': {} } },
  });
  assert.equal(read.kind, undefined);
  assert.deepEqual(read.spansTo, [{ towerId: 'id-16', lengthM: 78 }, { towerId: 'id-17' }]);
  assert.equal(read.branchActivities['id-17'].stringing.status, 'Completed');
  assert.equal(readTower('b', { towerNo: 'BAY-1', kind: 'bay' }).kind, 'bay');
});

test('nothing is recorded on a bay, and a branch is checked against its own state', () => {
  const towers = LINE();
  const today = new Date('2026-12-15T12:00:00');
  const bay = validateTowerProgressUpdate(
    { activity: 'survey', fromStatus: 'Not Started', toStatus: 'Completed', progressDate: '2026-12-15', remarks: '', reason: '', gps: null, photoKinds: [] },
    { tower: towers[5], settings: DEFAULT_TOWER_PROGRESS_SETTINGS, today },
  );
  assert.ok(bay.errors.some((message) => /BAY-1 is a bay/.test(message)));

  // 15's main span has its photographs; its branch to 17 has none, so completing the branch is short.
  towers[3].activities.stringing = { ...emptyActivityState(), status: 'In Progress', presentPhotoKinds: ['conductor-pulling', 'span-complete'] };
  const check = (spanToId) =>
    validateTowerProgressUpdate(
      { activity: 'stringing', fromStatus: 'In Progress', toStatus: 'Completed', progressDate: '2026-12-15', remarks: '', reason: '', quantityM: 90, gps: null, photoKinds: [], spanToId },
      { tower: towers[3], settings: DEFAULT_TOWER_PROGRESS_SETTINGS, today },
    );
  assert.equal(check('id-16').errors.some((message) => /photographic evidence/.test(message)), false);
  assert.equal(check('id-17').errors.some((message) => /photographic evidence/.test(message)), true);
});

test('a stretch follows the strings, branch included', () => {
  const towers = LINE();
  assert.deepEqual(spanNames(spanPath(towers, 'id-14', 'id-BAY-2')), ['14>15', '15>17*', '17>BAY-2']);
  assert.equal(spanPath(towers, 'id-16', 'id-17'), null, '16 does not string to 17');
  assert.equal(spanPath(towers, 'id-15', 'id-12'), null, 'not backwards');

  const plan = planTowerStretch({ towers, activity: 'stringing', fromTowerId: 'id-14', toTowerId: 'id-BAY-2', toStatus: 'Completed' });
  assert.deepEqual(plan.errors, []);
  assert.deepEqual(plan.writes.map((span) => `${span.tower.towerNo}>${span.nextTower.towerNo}:${span.quantityM}`), ['14>15:320', '15>17:90', '17>BAY-2:62']);
  assert.equal(plan.writes[1].main, false);

  // One run per unbroken chain: 12 → … → 16 → BAY-1, then the branch 15 → 17 → BAY-2 on its own.
  const runs = spanStatusRuns(towers, 'stringing');
  assert.deepEqual(
    runs.map((run) => `${run.fromTower.towerNo}>${run.toTower.towerNo}:${run.spans}`),
    ['12>BAY-1:5', '15>BAY-2:2'],
  );
});

test('the pictorial line knows each tower’s spans and measures branches from where they leave', () => {
  const towers = LINE();
  const { items, routeM } = buildPictorialLine(towers, { activities: [...TOWER_ACTIVITY_LIST] });
  const byNo = Object.fromEntries(items.map((item) => [item.tower.towerNo, item]));
  assert.equal(byNo['15'].spans.length, 2);
  assert.equal(byNo['15'].next.towerNo, '16');
  assert.equal(byNo['16'].next.towerNo, 'BAY-1');
  assert.equal(byNo['BAY-1'].last, true);
  assert.equal(byNo['BAY-1'].bay, true);
  assert.equal(byNo['17'].chainageM, 300 + 310 + 320 + 90, '17 is measured along 15 → 17');
  assert.equal(byNo['BAY-2'].chainageM, 300 + 310 + 320 + 90 + 62);
  assert.equal(routeM, 300 + 310 + 320 + 78 + 90 + 11 + 62);

  const replay = replaySpanStatuses(
    [
      { towerId: 'id-15', activity: 'stringing', fromStatus: 'Not Started', toStatus: 'Completed', progressDate: '2026-12-01', spanToId: 'id-17', photos: [], documents: [], verificationState: 'Approved' },
    ],
    [...TOWER_ACTIVITY_LIST],
    '2026-12-10',
  );
  const [main, branch] = byNo['15'].spans.map((view) => view.span);
  assert.equal(replay(main).stringing, 'Not Started');
  assert.equal(replay(branch).stringing, 'Completed');
});

test('a branch span’s hold and readiness are its tower’s, and the snapshot has a row for it', () => {
  const towers = LINE();
  for (const index of [3, 4, 6]) {
    towers[index].activities.foundation = { ...emptyActivityState(), status: 'Completed' };
    towers[index].activities.erection = { ...emptyActivityState(), status: 'Completed' };
  }
  towers[3].activities.stringing = { ...emptyActivityState(), status: 'Completed' };
  towers[3].activities.opgw = { ...emptyActivityState(), status: 'Completed' };
  const activities = [...TOWER_ACTIVITY_LIST];
  const at = (line) => Object.fromEntries(buildPictorialLine(line, { activities }).items.map((item) => [item.tower.towerNo, item]));

  // 15 → 16 strung; 15 → 17 not started, 17 erected: the branch makes 15 ready for stringing.
  assert.equal(at(towers)['15'].readyForStringing, true);
  assert.equal(at(towers)['15'].spans[0].ready, false, 'its main span is done');

  // 15 → 17 held: a hold of 15's, naming 17 — and no longer ready.
  towers[3].branchActivities = {
    'id-17': { stringing: { ...emptyActivityState(), status: 'Hold', reason: 'Landowner objection' } },
  };
  const byNo = at(towers);
  assert.deepEqual(
    byNo['15'].holds.map((hold) => [hold.activity, hold.status, hold.reason, hold.spanTo?.towerNo]),
    [['stringing', 'Hold', 'Landowner objection', '17']],
  );
  assert.equal(byNo['15'].readyForStringing, false);

  const label = (key) => activities.find((definition) => definition.key === key).label;
  const rows = pictorialSnapshotRows(buildPictorialLine(towers, { activities }).items, activities);
  assert.deepEqual(
    rows.map((row) => `${row['Tower No']}>${row['Span to']}`),
    ['12>13', '13>14', '14>15', '15>16', '15>17', '16>BAY-1', 'BAY-1>', '17>BAY-2', 'BAY-2>'],
  );
  const [own, branch, bay] = [rows[3], rows[4], rows[6]];
  assert.deepEqual(Object.keys(branch), Object.keys(own), 'every row has the same columns');
  assert.equal(own[label('stringing')], 'Completed');
  assert.equal(own.Holds, '', 'the branch’s hold is on its own row');
  assert.equal(branch[label('stringing')], 'Hold');
  assert.equal(branch[label('erection')], '', 'tower work is on the tower’s row');
  assert.equal(branch['Span (m)'], 90);
  assert.match(branch.Holds, /Landowner objection/);
  assert.equal(bay.Category, 'Bay');
  assert.equal(bay[label('foundation')], '', 'a bay has no work');

  const straight = pictorialSnapshotRows(
    buildPictorialLine([tower('T-1', 1, { spanToNextM: 100 }), tower('T-2', 2)], { activities }).items,
    activities,
  );
  assert.equal(straight[0]['Span to next (m)'], 100, 'a straight line keeps its columns');
  assert.equal('Span to' in straight[0], false);
  assert.equal(straight[1][label('stringing')], '', 'the last tower has no span to be on');
});

test('bulk "mark done" plans a span activity on every span, branches included', () => {
  // Foundation and stringing with optional photographs, so a one-click completion can go through.
  const config = defaultTowerActivityConfig().map((activity) =>
    activity.key === 'foundation' || activity.key === 'stringing'
      ? { ...activity, form: { ...activity.form, photos: 'optional' } }
      : activity,
  );
  applyTowerActivityConfig(config);
  try {
    bulkPlanChecks({ ...DEFAULT_TOWER_PROGRESS_SETTINGS, activities: config });
  } finally {
    applyTowerActivityConfig(defaultTowerActivityConfig());
  }
});

function bulkPlanChecks(settings) {
  const towers = LINE();
  towers[3].activities.stringing = { ...emptyActivityState(), status: 'Completed' }; // 15 → 16 strung
  const activities = [...TOWER_ACTIVITY_LIST];
  const { items } = buildPictorialLine(towers, { activities });
  const definition = (key) => activities.find((entry) => entry.key === key);
  const ticked = new Set(['id-15', 'id-16', 'id-BAY-1', 'id-17']);
  const name = (entry) => (entry.spanTo ? `${entry.tower.towerNo}>${entry.spanTo.towerNo}` : entry.tower.towerNo);
  const plan = (key) =>
    planBulkCompletion({ items, activity: definition(key), selectedIds: ticked, settings, today: '2026-12-15' });

  const stringing = plan('stringing');
  assert.deepEqual(
    stringing.record.map((entry) => [name(entry), entry.quantityM]),
    [['15>17', 90], ['16', 11], ['17', 62]],
    'the branch is recorded with its own length; a tower with one span names none',
  );
  assert.deepEqual(stringing.alreadyDone.map(name), ['15>16']);
  assert.deepEqual(stringing.notApplicable.map((tower) => tower.towerNo), ['BAY-1']);

  // A branch without a length goes to the form, naming the span.
  towers[3].spansTo = [{ towerId: 'id-16', lengthM: 78 }, { towerId: 'id-17' }];
  const unmeasured = planBulkCompletion({
    items: buildPictorialLine(towers, { activities }).items,
    activity: definition('stringing'),
    selectedIds: new Set(['id-15']),
    settings,
    today: '2026-12-15',
  });
  assert.deepEqual(unmeasured.needsForm.map((entry) => [name(entry), entry.reason]), [['15>17', 'Needs the span length']]);

  const foundation = plan('foundation');
  assert.deepEqual(foundation.record.map(name), ['15', '16', '17'], 'a tower activity: once per tower');
  assert.deepEqual(foundation.notApplicable.map((tower) => tower.towerNo), ['BAY-1']);
}

test('a forked tower shows its least advanced span', () => {
  assert.equal(leastAdvancedStatus(['Completed', 'In Progress', 'Hold']), 'Hold');
  assert.equal(leastAdvancedStatus(['Completed', 'Not Started']), 'Not Started');
  assert.equal(leastAdvancedStatus(['Approved']), 'Approved');
  assert.equal(leastAdvancedStatus([]), 'Not Started');
});

test('a span activity’s report lists each span; a tower activity’s leaves the bays out', () => {
  const towers = LINE();
  const stringing = buildActivityRegisterRows(towers, [], 'stringing', DEFAULT_TOWER_PROGRESS_SETTINGS);
  assert.deepEqual(stringing.map((row) => `${row.towerNo}>${row.spanToNo}`), [
    '12>13', '13>14', '14>15', '15>16', '15>17', '16>BAY-1', '17>BAY-2',
  ]);
  assert.equal(new Set(stringing.map((row) => row.rowId)).size, stringing.length, 'each row its own id');
  // Filtered to 15 alone, its two spans still run where the line says.
  const filtered = buildActivityRegisterRows([towers[3]], [], 'stringing', DEFAULT_TOWER_PROGRESS_SETTINGS, undefined, towers);
  assert.deepEqual(filtered.map((row) => row.spanToNo), ['16', '17']);
  const survey = buildActivityRegisterRows(towers, [], 'survey', DEFAULT_TOWER_PROGRESS_SETTINGS);
  assert.equal(survey.length, 6, 'no bays');
});

/* ── The import ─────────────────────────────────────────────────────────────────────────────── */

const FILE = [
  ['Tower Location No', 'Tower Type', 'Span To Next (m)'],
  ['12', 'OC+0', '300'],
  ['13', 'OC+0', '310'],
  ['14', 'OC+0', '320'],
  ['15', 'OC+0', '78'],
  ['16', 'OC+0', '11'],
  ['BAY-1', 'CKT-1', ''],
  ['15', 'OC+0', '90'],
  ['17', 'OC+0', '62'],
  ['BAY-2', 'CKT-2', ''],
];

test('the file draws the strings: the second “15” branches from 15, a bay ends its branch', () => {
  const result = parseTowerImportRows(FILE);
  assert.deepEqual(result.issues, []);
  assert.deepEqual(result.towers.map((entry) => `${entry.towerNo}${entry.kind === 'bay' ? ' (bay)' : ''}`), [
    '12', '13', '14', '15', '16', 'BAY-1 (bay)', '17', 'BAY-2 (bay)',
  ]);
  assert.deepEqual(result.links, [
    { from: '12', to: '13', lengthM: 300 },
    { from: '13', to: '14', lengthM: 310 },
    { from: '14', to: '15', lengthM: 320 },
    { from: '15', to: '16', lengthM: 78 },
    { from: '16', to: 'BAY-1', lengthM: 11 },
    { from: '15', to: '17', lengthM: 90 },
    { from: '17', to: 'BAY-2', lengthM: 62 },
  ]);

  const ids = result.towers.map((entry) => `id-${entry.towerNo}`);
  const order = planTowerImportOrder(result, []);
  const topology = planTowerImportTopology(result, [], { ids, order });
  // Only 15 needs a list of its own; everything else strings to the next on the line.
  assert.deepEqual(
    topology.spansTo.map((links, index) => (links ? `${result.towers[index].towerNo}: ${links.map((link) => `${link.towerId}/${link.lengthM ?? '-'}`).join(', ')}` : null)).filter(Boolean),
    ['15: id-16/78, id-17/90'],
  );

  // Written as planned, the line is the user's drawing.
  const written = result.towers.map((entry, index) =>
    tower(entry.towerNo, order.sequences[index], { id: ids[index], ...entry, ...(topology.spansTo[index] ? { spansTo: topology.spansTo[index] } : {}) }),
  );
  assert.deepEqual(spanNames(buildTowerSpans(written)), ['12>13', '13>14', '14>15', '15>16', '15>17*', '16>BAY-1', '17>BAY-2']);
});

test('re-importing it over towers already there makes the bays and the fork', () => {
  // As the first import left them: one straight run by number, bays as towers.
  const existing = ['12', '13', '14', '15', '16', 'BAY-1', '17', 'BAY-2'].map((towerNo, index) =>
    tower(towerNo, index + 1, { spanToNextM: 50 }),
  );
  const result = parseTowerImportRows(FILE, existing.map((entry) => entry.towerNo));
  assert.equal(result.towers.length, 0);
  const order = planTowerImportOrder(result, existing);
  const topology = planTowerImportTopology(result, existing, { ids: [], order });
  const changes = Object.fromEntries(topology.updates.map((update) => [update.towerNo, update]));
  assert.equal(changes['BAY-1'].kind, 'bay');
  assert.equal(changes['BAY-2'].kind, 'bay');
  assert.deepEqual(changes['15'].spansTo, [{ towerId: 'id-16', lengthM: 78 }, { towerId: 'id-17', lengthM: 90 }]);
  assert.equal(changes['13'], undefined, 'a tower already stringing where the file says is left alone');
});
