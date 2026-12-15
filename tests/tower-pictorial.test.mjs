import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_TOWER_PROGRESS_SETTINGS,
  TOWER_ACTIVITY_LIST,
  applyTowerActivityConfig,
  defaultTowerActivityConfig,
  emptyTowerActivities,
  parseTowerSequence,
} from '../src/lib/project-management-tower-progress.ts';
import {
  buildPictorialLine,
  formatChainage,
  pictorialSnapshotRows,
  planBulkCompletion,
  replayStatuses,
  replayWeeks,
  towerCategoryOf,
} from '../src/lib/project-management-tower-pictorial.ts';

/* ── Fixtures ───────────────────────────────────────────────────────────────────────────────── */

// Foundation and stringing with optional photographs, so a one-click completion can go through;
// erection keeps its required photographs (the project blocks without them).
const config = defaultTowerActivityConfig().map((activity) =>
  activity.key === 'foundation' || activity.key === 'stringing'
    ? { ...activity, form: { ...activity.form, photos: 'optional' } }
    : activity,
);
applyTowerActivityConfig(config);
const activities = [...TOWER_ACTIVITY_LIST];
const definition = (key) => activities.find((entry) => entry.key === key);

const tower = (locationNo, towerType, extra = {}, statuses = {}) => {
  const towerNo = extra.towerNo ?? `T-${locationNo}`;
  const states = emptyTowerActivities();
  Object.entries(statuses).forEach(([key, value]) => {
    const [status, reason] = Array.isArray(value) ? value : [value, undefined];
    states[key] = { ...states[key], status, ...(reason ? { reason } : {}) };
  });
  return {
    id: `id-${locationNo}`,
    locationNo: String(locationNo),
    towerNo,
    towerType,
    sequence: parseTowerSequence(towerNo),
    customFields: {},
    activities: states,
    overallProgressPct: 0,
    ...extra,
  };
};

const update = (towerId, activity, toStatus, progressDate, fromStatus = 'Not Started') => ({
  id: `${towerId}-${activity}-${progressDate}-${toStatus}`,
  towerId,
  towerNo: towerId,
  activity,
  fromStatus,
  toStatus,
  progressDate,
  photos: [],
  verificationState: 'Approved',
});

/* ── Categories ─────────────────────────────────────────────────────────────────────────────── */

test('tower types read as suspension (A/B) or tension (C/D/E), and nothing is guessed', () => {
  assert.equal(towerCategoryOf('DA+0'), 'suspension');
  assert.equal(towerCategoryOf('DB+3'), 'suspension');
  assert.equal(towerCategoryOf('DC+3'), 'tension');
  assert.equal(towerCategoryOf('DD+6'), 'tension');
  assert.equal(towerCategoryOf('D+0'), 'tension', 'a lone D is the type letter');
  assert.equal(towerCategoryOf('SA'), 'suspension');
  assert.equal(towerCategoryOf('Type B'), 'suspension');
  assert.equal(towerCategoryOf('de'), 'tension');
  assert.equal(towerCategoryOf('MA'), null);
  assert.equal(towerCategoryOf(''), null);
  assert.equal(towerCategoryOf(undefined), null);
});

/* ── The line ───────────────────────────────────────────────────────────────────────────────── */

test('sections break at tension towers, the ends always count as tension', () => {
  const towers = [
    tower(1, 'DA+0', { spanToNextM: 300 }),
    tower(2, 'DA+0', { spanToNextM: 300 }),
    tower(3, 'DD+6', { spanToNextM: 400 }),
    tower(4, 'DB+0', { spanToNextM: 200 }),
    tower(5, 'MA'),
  ];
  const line = buildPictorialLine(towers, { activities });
  assert.deepEqual(line.items.map((item) => item.drawAs), ['tension', 'suspension', 'tension', 'suspension', 'tension']);
  assert.equal(line.items[0].category, 'suspension', 'the category stays what the type says');
  assert.equal(line.items[4].category, null);
  assert.deepEqual(
    line.sections.map((section) => [section.index, section.fromIndex, section.toIndex, section.spans]),
    [[1, 0, 2, 2], [2, 2, 4, 2]],
  );
  assert.deepEqual(line.sections[0].towerIds, ['id-1', 'id-2', 'id-3']);
  assert.deepEqual(line.items.map((item) => item.section), [1, 1, 2, 2, 2]);
  assert.equal(line.routeM, 1200);
  assert.equal(line.unknownSpans, 0);
});

test('a line with no inner tension tower is one section; a single tower is one of no spans', () => {
  const plain = buildPictorialLine([tower(1, 'DA'), tower(2, 'DA'), tower(3, 'DA')], { activities });
  assert.equal(plain.sections.length, 1);
  assert.equal(plain.sections[0].spans, 2);
  const single = buildPictorialLine([tower(1, 'DA')], { activities });
  assert.deepEqual(single.sections.map((section) => [section.fromIndex, section.toIndex, section.spans]), [[0, 0, 0]]);
  assert.equal(single.items[0].section, 1);
});

test('strung share is by metres when every span has a length, by span count otherwise', () => {
  const strung = { stringing: 'Completed', opgw: 'Completed' };
  const byMetres = buildPictorialLine(
    [tower(1, 'DD', { spanToNextM: 300 }, strung), tower(2, 'DA', { spanToNextM: 100 }), tower(3, 'DD')],
    { activities },
  );
  assert.equal(byMetres.sections[0].strungPct, 75);
  assert.equal(byMetres.sections[0].knownLengthM, 400);

  const byCount = buildPictorialLine(
    [tower(1, 'DD', { spanToNextM: 300 }, strung), tower(2, 'DA'), tower(3, 'DA', {}, strung), tower(4, 'DD')],
    { activities },
  );
  assert.equal(byCount.sections[0].unknownSpans, 2);
  assert.equal(byCount.sections[0].strungPct, 67, '2 of 3 spans');

  const half = buildPictorialLine(
    [tower(1, 'DD', { spanToNextM: 300 }, { stringing: 'Completed' }), tower(2, 'DD')],
    { activities },
  );
  assert.equal(half.sections[0].strungPct, 0, 'a span counts only when every span activity is done');
});

test('chainage runs along the recorded spans and stops at the first unknown one', () => {
  const line = buildPictorialLine(
    [tower(1, 'DD', { spanToNextM: 340 }), tower(2, 'DA', { spanToNextM: 355 }), tower(3, 'DA'), tower(4, 'DD')],
    { activities },
  );
  assert.deepEqual(line.items.map((item) => item.chainageM), [0, 340, 695, null]);
  assert.equal(line.unknownSpans, 1);
});

test('ready for erection and for stringing follow the activities, and a hold stops both', () => {
  const line = buildPictorialLine(
    [
      tower(1, 'DD', { spanToNextM: 300, contractor: 'Gang A' }, { foundation: 'Completed', erection: 'Completed' }),
      tower(2, 'DA', { spanToNextM: 300, contractor: ' gang a ' }, { foundation: 'Completed', erection: 'Completed' }),
      tower(3, 'DA', { spanToNextM: 300, contractor: 'Gang B' }, { foundation: 'Completed' }),
      tower(4, 'DA', { spanToNextM: 300 }, { foundation: 'Completed', row: ['Hold', 'Forest permit awaited'] }),
      tower(5, 'DD'),
    ],
    { activities },
  );
  const [t1, t2, t3, t4, t5] = line.items;
  assert.equal(t1.readyForStringing, true, 'both ends erected, span not strung');
  assert.equal(t2.readyForStringing, false, 'the next tower is not erected');
  assert.equal(t3.readyForErection, true);
  assert.equal(t4.readyForErection, false, 'on hold');
  assert.deepEqual(t4.holds, [{ activity: 'row', status: 'Hold', reason: 'Forest permit awaited' }]);
  assert.equal(t5.readyForStringing, false, 'the last tower has no span');
  assert.equal(t1.readyForErection, false, 'already erected');
  assert.equal(line.contractors, 2, 'contractors are counted case- and space-insensitively');
});

/* ── Replay ─────────────────────────────────────────────────────────────────────────────────── */

test('replay weeks run Monday to Sunday from the first recorded week to the live one', () => {
  const today = new Date(2026, 11, 4); // Friday 4 Dec 2026
  const weeks = replayWeeks(
    [update('a', 'row', 'Completed', '2026-11-18'), update('a', 'row', 'Completed', 'not-a-date')],
    today,
  );
  assert.deepEqual(
    weeks.map((week) => [week.start, week.end, week.label, week.live]),
    [
      ['2026-11-16', '2026-11-22', '16 Nov', false],
      ['2026-11-23', '2026-11-29', '23 Nov', false],
      ['2026-11-30', '2026-12-06', '30 Nov', true],
    ],
  );
  assert.deepEqual(replayWeeks([], today).map((week) => week.start), ['2026-11-30']);
});

test('replayed statuses are the updates up to the cut-off, from Not Started', () => {
  const towerA = tower(1, 'DD', {}, { foundation: 'Completed', erection: 'Completed' });
  const updates = [
    update('id-1', 'foundation', 'In Progress', '2026-11-10'),
    update('id-1', 'foundation', 'Completed', '2026-11-20', 'In Progress'),
    update('id-1', 'erection', 'Completed', '2026-11-28'),
  ];
  const asOf = replayStatuses(updates, activities, '2026-11-22')(towerA);
  assert.equal(asOf.foundation, 'Completed');
  assert.equal(asOf.erection, 'Not Started', 'erected after the cut-off');
  const earlier = replayStatuses(updates, activities, '2026-11-15')(towerA);
  assert.equal(earlier.foundation, 'In Progress');

  const line = buildPictorialLine([towerA], { activities, statusesOf: replayStatuses(updates, activities, '2026-11-15') });
  assert.equal(line.items[0].statuses.foundation, 'In Progress', 'the line draws the replayed snapshot');
  assert.equal(line.items[0].statuses.erection, 'Not Started');
});

/* ── Bulk ───────────────────────────────────────────────────────────────────────────────────── */

test('a bulk plan sorts the ticked towers into record, done, needs the form and not applicable', () => {
  const foundationType = {
    id: 'f-foundation-type',
    label: 'Foundation type',
    type: 'text',
    options: [],
    required: true,
    enabled: true,
    showInRegister: false,
    activities: ['foundation'],
  };
  const settings = { ...DEFAULT_TOWER_PROGRESS_SETTINGS, activities: config, towerFields: [foundationType] };
  const towers = [
    tower(1, 'DD', { spanToNextM: 320, customFields: { 'f-foundation-type': 'Pile' } }),
    tower(2, 'DA', { customFields: {} }),
    tower(3, 'DA', { spanToNextM: 300, customFields: { 'f-foundation-type': 'Open cast' } }, { foundation: 'Completed' }),
    tower(4, 'DD', { customFields: { 'f-foundation-type': 'Wet' } }),
  ];
  const { items } = buildPictorialLine(towers, { activities });
  const all = new Set(towers.map((entry) => entry.id));

  const foundation = planBulkCompletion({ items, activity: definition('foundation'), selectedIds: all, settings, today: '2026-12-04' });
  assert.deepEqual(foundation.record.map((entry) => entry.tower.id), ['id-1', 'id-4']);
  assert.deepEqual(foundation.alreadyDone.map((entry) => entry.tower.id), ['id-3']);
  assert.deepEqual(foundation.needsForm.map((entry) => [entry.tower.id, entry.reason]), [['id-2', 'Needs Foundation type']]);

  const stringing = planBulkCompletion({ items, activity: definition('stringing'), selectedIds: all, settings, today: '2026-12-04' });
  assert.deepEqual(stringing.record.map((entry) => [entry.tower.id, entry.quantityM]), [['id-1', 320], ['id-3', 300]]);
  assert.deepEqual(stringing.needsForm.map((entry) => [entry.tower.id, entry.reason]), [['id-2', 'Needs the span length']]);
  assert.deepEqual(stringing.notApplicable.map((entry) => entry.id), ['id-4']);

  const erection = planBulkCompletion({ items, activity: definition('erection'), selectedIds: new Set(['id-1']), settings, today: '2026-12-04' });
  assert.equal(erection.record.length, 0);
  assert.match(erection.needsForm[0].reason, /^Needs photographs: /, 'erection keeps its required photographs');
});

/* ── Formats and export ─────────────────────────────────────────────────────────────────────── */

test('chainage reads as km+metres', () => {
  assert.equal(formatChainage(2485), '2+485');
  assert.equal(formatChainage(0), '0+000');
  assert.equal(formatChainage(12050), '12+050');
  assert.equal(formatChainage(null), '—');
});

test('a snapshot row per tower carries its place on the line, each status and its holds', () => {
  const line = buildPictorialLine(
    [
      tower(1, 'DD+6', { spanToNextM: 340 }, { foundation: 'Completed', row: ['Blocked', 'Crop compensation'] }),
      tower(2, 'XYZ'),
    ],
    { activities },
  );
  const rows = pictorialSnapshotRows(line.items, activities);
  assert.equal(rows.length, 2);
  assert.equal(rows[0]['Location No'], '1');
  assert.equal(rows[0].Category, 'Tension');
  assert.equal(rows[0].Chainage, '0+000');
  assert.equal(rows[0]['Span to next (m)'], 340);
  assert.equal(rows[0].Section, 1);
  assert.equal(rows[0][definition('foundation').label], 'Completed');
  assert.equal(rows[0].Holds, `${definition('row').label}: Crop compensation`);
  assert.equal(rows[1].Category, '—');
  assert.equal(rows[1]['Span to next (m)'], '', 'the last tower has no span');
  assert.equal(rows[1].Chainage, '0+340');
});
