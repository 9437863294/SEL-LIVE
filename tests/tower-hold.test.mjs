import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_TOWER_PROGRESS_SETTINGS,
  activityAllowsHold,
  activityDefinition,
  applyTowerActivityConfig,
  canTransitionActivity,
  defaultTowerActivityConfig,
  emptyTowerActivities,
  nextActivityStatuses,
  readActivityConfig,
  statusesForMode,
  statusesInUse,
  validateTowerProgressUpdate,
} from '../src/lib/project-management-tower-progress.ts';
import { stretchTargetStatuses } from '../src/lib/project-management-tower-stretches.ts';

after(() => applyTowerActivityConfig(defaultTowerActivityConfig()));

test('Hold follows the recording style until the activity says otherwise', () => {
  assert.equal(activityAllowsHold({ recording: 'full' }), true);
  assert.equal(activityAllowsHold({ recording: 'startComplete' }), false);
  assert.equal(activityAllowsHold({ recording: 'completeOnly' }), false);
  assert.equal(activityAllowsHold({ recording: 'full', allowHold: false }), false);
  assert.equal(activityAllowsHold({ recording: 'completeOnly', allowHold: true }), true);

  assert.deepEqual(statusesForMode('startComplete'), ['Not Started', 'In Progress', 'Completed']);
  assert.deepEqual(statusesForMode('startComplete', true), ['Not Started', 'In Progress', 'Completed', 'Hold']);
  assert.deepEqual(statusesForMode('completeOnly', true), ['Not Started', 'Completed', 'Hold']);
  assert.ok(statusesForMode('full').includes('Hold'));
  assert.ok(!statusesForMode('full', false).includes('Hold'));
  assert.ok(statusesForMode('full', false).includes('Blocked'), 'switching Hold off leaves Blocked alone');
});

test('a simple style with Hold: on hold from unfinished work, and back', () => {
  assert.deepEqual(nextActivityStatuses('Not Started', 'startComplete', true), ['In Progress', 'Hold']);
  assert.deepEqual(nextActivityStatuses('In Progress', 'startComplete', true), ['Completed', 'Hold', 'Not Started']);
  assert.deepEqual(nextActivityStatuses('Hold', 'startComplete', true), ['In Progress', 'Not Started']);
  assert.deepEqual(nextActivityStatuses('Completed', 'startComplete', true), ['In Progress'], 'finished work is not put on hold');

  assert.deepEqual(nextActivityStatuses('Not Started', 'completeOnly', true), ['Completed', 'Hold']);
  assert.deepEqual(nextActivityStatuses('Hold', 'completeOnly', true), ['Completed', 'Not Started']);

  // Without the switch the simple styles are as they were.
  assert.deepEqual(nextActivityStatuses('In Progress', 'startComplete'), ['Completed', 'Not Started']);
  assert.ok(!canTransitionActivity('In Progress', 'Hold', 'startComplete'));
  assert.ok(canTransitionActivity('In Progress', 'Hold', 'startComplete', true));
});

test('Full status with Hold switched off offers no Hold, but a tower on Hold can move on', () => {
  assert.deepEqual(nextActivityStatuses('In Progress', 'full', false), ['Completed', 'Blocked']);
  assert.deepEqual(nextActivityStatuses('Not Started', 'full', false), ['In Progress', 'Blocked']);
  assert.deepEqual(nextActivityStatuses('Hold', 'full', false), ['In Progress', 'Blocked']);
  assert.ok(!nextActivityStatuses('Blocked', 'full', false).includes('Hold'));
  // A simple style without Hold still lets a tower left on Hold (from the full flow) move on.
  assert.deepEqual(nextActivityStatuses('Hold', 'startComplete'), ['In Progress', 'Completed', 'Not Started']);
});

test('the switch is read back only when it was set', () => {
  const [row, survey, erection] = readActivityConfig([
    { key: 'row', label: 'ROW', recording: 'startComplete', allowHold: true },
    { key: 'survey', label: 'Survey', recording: 'full', allowHold: 'no' },
    { key: 'erection', label: 'Erection', recording: 'full', allowHold: false },
  ]);
  assert.equal(row.allowHold, true);
  assert.equal('allowHold' in survey, false);
  assert.equal(erection.allowHold, false);
});

test('the progress form checks Hold against the activity’s switch', () => {
  applyTowerActivityConfig(
    defaultTowerActivityConfig().map((activity) => {
      if (activity.key === 'row') return { ...activity, recording: 'startComplete', allowHold: true };
      if (activity.key === 'survey') return { ...activity, recording: 'startComplete' };
      return activity;
    }),
  );
  assert.equal(activityDefinition('row').allowHold, true);
  assert.equal(activityDefinition('survey').allowHold, false);

  const tower = { towerNo: 'T-1', activities: emptyTowerActivities(), customFields: {} };
  const check = (activity, reason) =>
    validateTowerProgressUpdate(
      { activity, fromStatus: 'In Progress', toStatus: 'Hold', progressDate: '2026-12-04', remarks: '', reason, gps: null, photoKinds: [] },
      { tower, settings: DEFAULT_TOWER_PROGRESS_SETTINGS, today: new Date('2026-12-05T12:00:00') },
    );
  assert.deepEqual(check('row', 'Landowner objection at the stub').errors, []);
  assert.ok(check('row', '').errors.some((message) => /Record why ROW is on hold before saving/.test(message)), 'Hold still needs its reason');
  assert.ok(check('survey', 'x').errors.some((message) => /cannot move from In Progress to Hold/.test(message)));

  assert.ok(statusesInUse([], [activityDefinition('row')]).includes('Hold'));
  assert.ok(!statusesInUse([], [activityDefinition('survey')]).includes('Hold'));
  assert.ok(statusesInUse([], [{ key: 'row', recording: 'completeOnly', allowHold: true }]).includes('Hold'), 'a saved activity, before it is built');
});

test('a stretch can be put on Hold when the activity allows it', () => {
  assert.deepEqual(stretchTargetStatuses({ recording: 'startComplete' }), ['In Progress', 'Completed']);
  assert.deepEqual(stretchTargetStatuses({ recording: 'startComplete', allowHold: true }), ['In Progress', 'Completed', 'Hold']);
  assert.ok(!stretchTargetStatuses({ recording: 'full', allowHold: false }).includes('Hold'));
});
