import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_TOWER_PROGRESS_SETTINGS,
  applyTowerActivityConfig,
  compareTowers,
  defaultTowerActivityConfig,
  emptyTowerActivities,
  parseTowerSequence,
  towerLabel,
  validateTowerDraft,
} from '../src/lib/project-management-tower-progress.ts';
import {
  firstOpenSpan,
  groupTowerStretches,
  lineTowers,
  makeStretchRef,
  planTowerStretch,
  spanActivities,
  spanStatusRuns,
  stretchLabel,
  stretchTargetStatuses,
  validateTowerStretch,
} from '../src/lib/project-management-tower-stretches.ts';
import { recomputeActivityState } from '../src/lib/project-management-tower-reports.ts';

const SETTINGS = { ...DEFAULT_TOWER_PROGRESS_SETTINGS, evidenceEnforcement: 'warn' };
const TODAY = new Date('2026-12-02T00:00:00');

/** A tower at a location, with the given stringing statuses; everything else Not Started. */
const makeTower = (locationNo, towerNo, extra = {}, statuses = {}) => {
  const activities = emptyTowerActivities();
  Object.entries(statuses).forEach(([activity, value]) => {
    activities[activity] = { ...activities[activity], ...(typeof value === 'string' ? { status: value } : value) };
  });
  return {
    id: `id-${towerNo}`,
    locationNo,
    towerNo,
    sequence: parseTowerSequence(towerNo),
    customFields: {},
    activities,
    overallProgressPct: 0,
    ...extra,
  };
};

const line = () => [
  makeTower('3', 'DB-9', { spanToNextM: 300 }),
  makeTower('1', 'DA+3', { spanToNextM: 320 }),
  makeTower('2', 'DC-4', { spanToNextM: 280 }, { stringing: 'Completed' }),
  makeTower('4', 'DA-1'),
  makeTower('5', 'DD-2', { spanToNextM: 410 }),
];

/* ── Location No ────────────────────────────────────────────────────────────────────────────── */

test('the line runs in Location No order, numbered ones first', () => {
  const towers = [
    makeTower('10', 'T-1'),
    makeTower('2A', 'T-2'),
    makeTower(undefined, 'T-03'),
    makeTower('2', 'T-9'),
    makeTower(undefined, 'T-01'),
  ];
  assert.deepEqual([...towers].sort(compareTowers).map((tower) => tower.towerNo), ['T-9', 'T-2', 'T-1', 'T-01', 'T-03']);
  assert.equal(towerLabel(towers[0]), 'Loc 10 · T-1');
  assert.equal(towerLabel(towers[2]), 'T-03');
});

test('a Location No must be unique and short', () => {
  const errors = validateTowerDraft({ towerNo: 'T-5', locationNo: ' 12 ' }, [], undefined, ['11', '12']);
  assert.ok(errors.some((error) => error.field === 'locationNo' && /already used/.test(error.message)));
  const long = validateTowerDraft({ towerNo: 'T-5', locationNo: 'x'.repeat(21) });
  assert.ok(long.some((error) => error.field === 'locationNo'));
  assert.deepEqual(validateTowerDraft({ towerNo: 'T-5', locationNo: '13' }, [], undefined, ['12']), []);
});

/* ── Planning a stretch ─────────────────────────────────────────────────────────────────────── */

test('the stringing activities are the ones counted per span', () => {
  assert.deepEqual(spanActivities().map((definition) => definition.key), ['stringing', 'opgw']);
  assert.deepEqual(stretchTargetStatuses({ recording: 'completeOnly' }), ['Completed']);
  assert.deepEqual(stretchTargetStatuses({ recording: 'startComplete' }), ['In Progress', 'Completed']);
  assert.deepEqual(stretchTargetStatuses({ recording: 'full' }), ['In Progress', 'Completed', 'Hold', 'Blocked']);
});

test('Loc 1 to Loc 5 completed: four spans, one already done, lengths from the register', () => {
  const towers = line();
  const plan = planTowerStretch({
    towers, activity: 'stringing', fromTowerId: 'id-DA+3', toTowerId: 'id-DD-2', toStatus: 'Completed',
  });
  assert.deepEqual(plan.errors, []);
  assert.deepEqual(plan.spans.map((span) => `${span.tower.locationNo}->${span.nextTower.locationNo}`), ['1->2', '2->3', '3->4', '4->5']);
  assert.equal(plan.spans[1].skip, 'Already Completed');
  assert.deepEqual(plan.writes.map((span) => span.tower.locationNo), ['1', '3', '4']);
  assert.equal(plan.knownLengthM, 620);
  assert.equal(plan.unknownLengthSpans, 1, 'Loc 4 has no span length');
  assert.equal(plan.writes[2].quantityM, undefined);

  // The stretch length entered covers the span the register does not know.
  const entered = planTowerStretch({
    towers, activity: 'stringing', fromTowerId: 'id-DA+3', toTowerId: 'id-DD-2', toStatus: 'Completed', enteredLengthM: 1000,
  });
  assert.equal(entered.writes[2].quantityM, 380);
  assert.equal(entered.totalLengthM, 1000);
});

test('a stretch is checked once, not once per span', () => {
  const towers = line();
  const plan = planTowerStretch({
    towers, activity: 'stringing', fromTowerId: 'id-DA+3', toTowerId: 'id-DD-2', toStatus: 'Completed',
  });
  const result = validateTowerStretch(plan, { progressDate: '2026-12-01', remarks: '', reason: '', photoKinds: [] }, SETTINGS, TODAY);
  assert.deepEqual(result.errors, ['1 span has no length in the register — enter the stretch\'s length.']);
  assert.equal(result.warnings.filter((warning) => /out of sequence/.test(warning)).length, 1, 'one folded warning');
  assert.match(result.warnings.find((warning) => /out of sequence/.test(warning)), /3 of these spans/);

  const future = validateTowerStretch(plan, { progressDate: '2026-12-09', remarks: '', reason: '', photoKinds: [] }, SETTINGS, TODAY);
  assert.ok(future.errors.some((error) => /future/.test(error) && /\(3 spans\)/.test(error)));
});

test('the wrong way round, or nothing left to do, is refused', () => {
  const towers = line();
  const backwards = planTowerStretch({
    towers, activity: 'stringing', fromTowerId: 'id-DD-2', toTowerId: 'id-DA+3', toStatus: 'Completed',
  });
  assert.match(backwards.errors[0], /end further along/);
  const done = planTowerStretch({
    towers, activity: 'stringing', fromTowerId: 'id-DC-4', toTowerId: 'id-DB-9', toStatus: 'Completed',
  });
  const result = validateTowerStretch(done, { progressDate: '2026-12-01', remarks: '', reason: '', photoKinds: [] }, SETTINGS, TODAY);
  assert.match(result.errors[0], /nothing to record/);
});

test('in progress carries no metres; hold needs a reason; recording style is respected', () => {
  const towers = line();
  const started = planTowerStretch({
    towers, activity: 'stringing', fromTowerId: 'id-DA+3', toTowerId: 'id-DB-9', toStatus: 'In Progress',
  });
  assert.deepEqual(started.writes.map((span) => span.quantityM), [undefined]);
  assert.equal(started.totalLengthM, 0);

  const hold = planTowerStretch({
    towers, activity: 'stringing', fromTowerId: 'id-DA+3', toTowerId: 'id-DB-9', toStatus: 'Hold',
  });
  const result = validateTowerStretch(hold, { progressDate: '2026-12-01', remarks: '', reason: '', photoKinds: [] }, SETTINGS, TODAY);
  assert.ok(result.errors.some((error) => /Record why/.test(error)));

  // Under "Start and complete" a span on Hold (left from the full flow) cannot be put on Hold again,
  // but Completed is always reachable for a stretch.
  applyTowerActivityConfig(
    defaultTowerActivityConfig().map((activity) => (activity.key === 'stringing' ? { ...activity, recording: 'startComplete' } : activity)),
  );
  try {
    const onHold = [makeTower('1', 'A', { spanToNextM: 100 }, { stringing: 'Hold' }), makeTower('2', 'B')];
    const toComplete = planTowerStretch({ towers: onHold, activity: 'stringing', fromTowerId: 'id-A', toTowerId: 'id-B', toStatus: 'Completed' });
    assert.equal(toComplete.writes.length, 1);
    const toStart = planTowerStretch({ towers: onHold, activity: 'stringing', fromTowerId: 'id-A', toTowerId: 'id-B', toStatus: 'In Progress' });
    assert.equal(toStart.writes.length, 1, 'Hold → In Progress is a fallback step of the style');
  } finally {
    applyTowerActivityConfig(defaultTowerActivityConfig());
  }
});

/* ── Recorded stretches and the line ────────────────────────────────────────────────────────── */

const stretchUpdate = (towerId, extra = {}) => ({
  id: `u-${towerId}`,
  towerId,
  towerNo: towerId.replace('id-', ''),
  activity: 'stringing',
  fromStatus: 'Not Started',
  toStatus: 'Completed',
  progressDate: '2026-12-01',
  photos: [],
  verificationState: 'Pending',
  createdBy: 'u1',
  createdByName: 'Engineer',
  ...extra,
});

test('updates written for a stretch are listed as one stretch', () => {
  const towers = line();
  const ref = makeStretchRef('s1', towers[1], towers[4], 4);
  assert.equal(stretchLabel(ref), 'Loc 1 → Loc 5');
  const updates = [
    stretchUpdate('id-DB-9', { stretch: ref, quantityM: 300, verificationState: 'Approved' }),
    stretchUpdate('id-DA+3', { stretch: ref, quantityM: 320 }),
    stretchUpdate('id-DA-1', { stretch: ref, quantityM: 380 }),
    stretchUpdate('id-DC-4'),
  ];
  const [record, ...rest] = groupTowerStretches(updates, towers);
  assert.equal(rest.length, 0, 'an update without a stretch is not a stretch');
  assert.equal(record.lengthM, 1000);
  assert.deepEqual(record.updates.map((update) => update.towerId), ['id-DA+3', 'id-DB-9', 'id-DA-1']);
  assert.deepEqual(record.verification, { Pending: 2, Approved: 1, Rejected: 0 });
});

test('the line reads as runs: done, under way, still to do', () => {
  const towers = [
    makeTower('1', 'A', { spanToNextM: 100 }, { stringing: { status: 'Completed', quantityM: 110 } }),
    makeTower('2', 'B', { spanToNextM: 100 }, { stringing: 'Approved' }),
    makeTower('3', 'C', { spanToNextM: 100 }, { stringing: 'In Progress' }),
    makeTower('4', 'D', {}, {}),
    makeTower('5', 'E', { spanToNextM: 100 }, { stringing: 'Hold' }),
    makeTower('6', 'F', {}, { stringing: 'Blocked' }),
    makeTower('7', 'G'),
  ];
  const runs = spanStatusRuns(towers, 'stringing');
  assert.deepEqual(
    runs.map((run) => `${run.fromTower.locationNo}-${run.toTower.locationNo}:${run.status}:${run.spans}`),
    ['1-3:Completed:2', '3-4:In Progress:1', '4-5:Not Started:1', '5-7:Blocked:2'],
  );
  assert.equal(runs[0].lengthM, 210, 'a finished span counts its recorded metres');
  assert.equal(runs[2].unknownLengthSpans, 1);
  assert.equal(firstOpenSpan(towers, 'stringing').towerNo, 'C');
  assert.equal(lineTowers(towers).length, 7);
});

test('two updates on one day replay in the order they were entered', () => {
  const at = (seconds) => ({ seconds, nanoseconds: 0 });
  const updates = [
    { ...stretchUpdate('id-A', { fromStatus: 'In Progress', toStatus: 'Completed', verificationState: 'Approved' }), id: 'b', createdAt: at(200) },
    { ...stretchUpdate('id-A', { toStatus: 'In Progress', verificationState: 'Approved' }), id: 'a', createdAt: at(100) },
  ];
  const state = recomputeActivityState('stringing', updates, emptyTowerActivities().stringing);
  assert.equal(state.status, 'Completed');
});
