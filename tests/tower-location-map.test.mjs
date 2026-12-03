import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_TOWER_PROGRESS_SETTINGS,
  emptyTowerActivities,
  parseTowerSequence,
} from '../src/lib/project-management-tower-progress.ts';
import { buildTowerRouteMap } from '../src/lib/project-management-tower-map.ts';

const tower = (locationNo, towerNo, extra = {}, statuses = {}) => {
  const activities = emptyTowerActivities();
  Object.entries(statuses).forEach(([key, status]) => {
    activities[key] = { ...activities[key], status };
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

test('the map runs in Location No order and carries each tower\'s stages', () => {
  const towers = [
    tower('3', 'DA-1', { latitude: 20.2, longitude: 85.2 }, { foundation: 'Completed' }),
    tower('1', 'DD-9', { latitude: 20.0, longitude: 85.0 }, { foundation: 'Completed', erection: 'Completed', stringing: 'Completed' }),
    tower('2', 'DB-4', { latitude: 20.1, longitude: 85.1 }, { foundation: 'Completed', erection: 'In Progress' }),
    tower('4', 'DC-2'),
  ];
  const map = buildTowerRouteMap(towers, DEFAULT_TOWER_PROGRESS_SETTINGS);
  assert.deepEqual(map.points.map((point) => point.locationNo), ['1', '2', '3'], 'line order, not tower-number order');
  assert.deepEqual(map.towersWithoutCoordinates, ['Loc 4 · DC-2']);
  assert.equal(map.points[0].stages.erection, 'Completed');
  assert.equal(map.points[1].stages.erection, 'In Progress');
  assert.equal(map.points[2].stages.foundation, 'Completed');
  assert.deepEqual(
    map.segments.map((segment) => `${segment.from.locationNo}-${segment.to.locationNo}:${segment.stringing}`),
    ['1-2:Completed', '2-3:Not Started'],
  );
});

test('a span across a tower without coordinates is drawn without a stringing status', () => {
  const towers = [
    tower('1', 'A', { latitude: 20.0, longitude: 85.0 }, { stringing: 'Completed' }),
    tower('2', 'B', {}, { stringing: 'Completed' }),
    tower('3', 'C', { latitude: 20.2, longitude: 85.2 }),
  ];
  const map = buildTowerRouteMap(towers, DEFAULT_TOWER_PROGRESS_SETTINGS);
  assert.equal(map.segments.length, 1);
  assert.equal(map.segments[0].stringing, undefined, 'two spans, one of them unknown');
});
