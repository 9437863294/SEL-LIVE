import test from 'node:test';
import assert from 'node:assert/strict';

import { departmentHours, figuresByDay, programsOf, showsOnLiveBoard, totalsOf } from '../src/lib/windows-agent-figures.ts';

const day = (userId, workDate, more = {}) => ({
  userId,
  workDate,
  sessionSeconds: 10_000,
  activeSeconds: 6_000,
  idleSeconds: 2_000,
  extendedIdleSeconds: 500,
  lockedSeconds: 1_500,
  lateLogin: false,
  hasUncleanSession: false,
  ...more,
});

test('people are counted once, and the average is over the days they signed in', () => {
  const totals = totalsOf([day('a', '2026-12-21'), day('a', '2026-12-22', { lateLogin: true }), day('b', '2026-12-22', { activeSeconds: 0, hasUncleanSession: true })]);
  assert.equal(totals.people, 2);
  assert.equal(totals.personDays, 3);
  assert.equal(totals.activeSeconds, 12_000);
  assert.equal(totals.averageActiveSeconds, 4_000);
  assert.equal(totals.idleSeconds, 7_500);
  assert.equal(totals.late, 1);
  assert.equal(totals.unclean, 1);
  assert.equal(totalsOf([]).averageActiveSeconds, 0);
});

test('a day nobody signed in stays on the chart, and a day outside the period is left out', () => {
  const days = figuresByDay([day('a', '2026-12-21'), day('b', '2026-12-21', { lateLogin: true }), day('a', '2026-12-30')], ['2026-12-20', '2026-12-21']);
  assert.deepEqual(days.map((entry) => entry.day), ['2026-12-20', '2026-12-21']);
  assert.equal(days[0].activeSeconds, 0);
  assert.equal(days[1].activeSeconds, 12_000);
  assert.equal(days[1].idleSeconds, 5_000);
  assert.deepEqual([days[1].onTime, days[1].late], [1, 1]);
});

test('programs carry the catalogue name, helpers with one name are one program, and shares add up', () => {
  const figures = programsOf(
    [{ applicationSummary: { 'tool.exe': 100, 'toolhelper.exe': 50, 'excel.exe': 400 } }, { applicationSummary: { 'tool.exe': 25, 'odd.exe': 5 } }, { applicationSummary: undefined }],
    [
      { id: 'tool.exe', displayName: 'Tool', category: 'WORK' },
      { id: 'toolhelper.exe', displayName: 'Tool', category: 'WORK' },
    ],
    2,
  );
  assert.equal(figures.programs[0].seconds, 400);
  assert.notEqual(figures.programs[0].name, 'excel.exe', 'the built-in catalogue names what the administrator has not');
  assert.deepEqual(figures.programs[1], { name: 'Tool', category: 'WORK', seconds: 175 });
  assert.deepEqual(figures.others, { count: 1, seconds: 5 });
  assert.equal(figures.totalSeconds, 580);
  assert.equal(figures.categories.reduce((all, entry) => all + entry.seconds, 0), 580);
});

test('departments are alphabetical whatever their hours, with the unplaced last', () => {
  const rows = [
    { activeSeconds: 10, department: 'Stores' },
    { activeSeconds: 9_000, department: null },
    { activeSeconds: 500, department: 'Accounts' },
    { activeSeconds: 5, department: 'Stores ' },
  ];
  assert.deepEqual(departmentHours(rows, (row) => row.department), [
    { name: 'Accounts', activeSeconds: 500 },
    { name: 'Stores', activeSeconds: 15 },
    { name: 'No department', activeSeconds: 9_000 },
  ]);
});

test('Live Users alone shows the whole office; a department manager keeps to the department', () => {
  const viewer = (permissions, departmentIds = []) => ({ userId: 'me', userName: 'Me', permissions, departmentIds, teamUserIds: [], selfViewEnabled: true });
  const other = { userId: 'x', departmentId: 'd2' };
  const live = { 'Windows Agent.Live Users': ['View'] };
  assert.equal(showsOnLiveBoard(viewer(live), other), true);
  assert.equal(showsOnLiveBoard(viewer({ ...live, 'Windows Agent.Activity': ['View All'] }), other), true);
  const manager = viewer({ ...live, 'Windows Agent.Activity': ['View Department'] }, ['d1']);
  assert.equal(showsOnLiveBoard(manager, other), false);
  assert.equal(showsOnLiveBoard(manager, { userId: 'y', departmentId: 'd1' }), true);
});

test('a corrected day counts as corrected, and "late by 0 minutes" is on time', async () => {
  const { hasNoSignOut, isLate } = await import('../src/lib/windows-agent-figures.ts');
  const late = { lateLogin: true, lateByMinutes: 20, firstLoginAt: '2026-12-21T04:05:00.000Z', hasUncleanSession: true };
  assert.equal(isLate(late), true);
  assert.equal(isLate({ ...late, lateByMinutes: 0 }), false);
  assert.equal(isLate({ ...late, correction: { firstLoginAt: '2026-12-21T03:30:00.000Z', lastLogoutAt: null } }), false);
  assert.equal(isLate({ ...late, correction: { firstLoginAt: '2026-12-21T03:55:00.000Z', lastLogoutAt: null } }), true, 'earlier, but still after the limit');
  assert.equal(hasNoSignOut(late), true);
  assert.equal(hasNoSignOut({ ...late, correction: { firstLoginAt: null, lastLogoutAt: '2026-12-21T12:30:00.000Z' } }), false);
});
