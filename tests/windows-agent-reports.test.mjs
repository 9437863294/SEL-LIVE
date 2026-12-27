import test from 'node:test';
import assert from 'node:assert/strict';

import {
  NO_DEPARTMENT,
  applicationRows,
  attendanceFigures,
  clockLabel,
  clockOfInstant,
  correctionFromClocks,
  departmentNames,
  departmentRows,
  employeeRows,
  latenessOf,
  minutesOfWorkDay,
  toReportDay,
  totalsPerDay,
} from '../src/lib/windows-agent-reports.ts';

/* India is five and a half hours ahead: 09:00 there is 03:30Z. */
const ist = (day, clock) => new Date(`${day}T${clock}:00+05:30`).toISOString();
const TODAY = '2026-12-27';

const row = (overrides = {}) => ({
  id: `${overrides.userId ?? 'u1'}__${overrides.workDate ?? '2026-12-21'}`,
  userId: 'u1',
  userName: 'Asha',
  employeeId: null,
  departmentId: null,
  departmentName: null,
  workDate: '2026-12-21',
  firstLoginAt: ist('2026-12-21', '09:00'),
  lastLogoutAt: ist('2026-12-21', '18:00'),
  sessionCount: 1,
  deviceIds: ['pc1'],
  sessionSeconds: 9 * 3600,
  activeSeconds: 6 * 3600,
  idleSeconds: 3600,
  extendedIdleSeconds: 1800,
  lockedSeconds: 1800,
  offlineSeconds: 0,
  applicationSummary: {},
  categorySummary: {},
  lateLogin: false,
  lateByMinutes: 0,
  hasUncleanSession: false,
  updatedAt: '',
  ...overrides,
});
const day = (overrides = {}, options = {}) =>
  toReportDay(row(overrides), { name: 'Asha', department: 'Accounts', today: TODAY, minimumFullDaySeconds: 8 * 3600, ...options });

test('a time is counted from the start of its work date, on the office clock', () => {
  assert.equal(minutesOfWorkDay(ist('2026-12-21', '09:15'), '2026-12-21'), 555);
  assert.equal(minutesOfWorkDay(ist('2026-12-21', '00:00'), '2026-12-21'), 0, 'midnight is minute 0, not hour 24');
  assert.equal(minutesOfWorkDay(ist('2026-12-22', '00:30'), '2026-12-21'), 1470);
  assert.equal(minutesOfWorkDay(ist('2027-01-01', '00:10'), '2026-12-31'), 1450, 'over the end of a year');
  assert.equal(minutesOfWorkDay(null, '2026-12-21'), null);
  assert.equal(minutesOfWorkDay('nonsense', '2026-12-21'), null);
  assert.equal(clockLabel(555), '09:15 am');
  assert.equal(clockLabel(0), '12:00 am');
  assert.equal(clockLabel(1470), '12:30 am, next day');
  assert.equal(clockLabel(null), '—');
  assert.equal(clockOfInstant(ist('2026-12-21', '18:05')), '18:05');
});

test('an ordinary full day is Present and not short', () => {
  const only = day();
  assert.equal(only.status, 'Present');
  assert.equal(only.short, false);
  assert.equal(only.idleSeconds, 5400, 'both kinds of idle together');
});

test('today is in progress, never short', () => {
  const today = day({ workDate: TODAY, firstLoginAt: ist(TODAY, '09:00'), lastLogoutAt: null, sessionSeconds: 3600 });
  assert.equal(today.status, 'In Progress');
  assert.equal(today.short, false);
});

test('late by nothing is not late', () => {
  assert.deepEqual(latenessOf({ lateLogin: true, lateByMinutes: 0, firstLoginAt: null }), { late: false, minutes: 0 });
  assert.deepEqual(latenessOf({ lateLogin: true, lateByMinutes: 20, firstLoginAt: null }), { late: true, minutes: 20 });
  assert.deepEqual(latenessOf({ lateLogin: true, firstLoginAt: null }), { late: true, minutes: 0 }, 'an old row that does not say by how much');
  assert.equal(day({ lateLogin: true, lateByMinutes: 0 }).status, 'Present');
});

test('a corrected sign-in is measured against the same limit', () => {
  const late = { lateLogin: true, lateByMinutes: 25, firstLoginAt: ist('2026-12-21', '09:40') };
  const at = (clock) => ({ ...late, correction: { firstLoginAt: ist('2026-12-21', clock), lastLogoutAt: null } });
  assert.deepEqual(latenessOf(at('09:15')), { late: false, minutes: 0 }, 'exactly on the limit');
  assert.deepEqual(latenessOf(at('09:20')), { late: true, minutes: 5 });
});

test('a corrected sign-out settles a day without one, and keeps the recorded hours', () => {
  const unclean = { hasUncleanSession: true, lastLogoutAt: ist('2026-12-21', '13:00'), sessionSeconds: 4 * 3600 };
  assert.equal(day(unclean).status, 'Incomplete Logout');
  assert.equal(day(unclean).noSignOut, true);

  const corrected = day({
    ...unclean,
    correction: { firstLoginAt: null, lastLogoutAt: ist('2026-12-21', '18:00'), note: 'Power cut', correctedAt: '', correctedBy: 'a', correctedByName: 'A' },
  });
  assert.equal(corrected.status, 'Present');
  assert.equal(corrected.noSignOut, false);
  assert.equal(corrected.sessionSeconds, 4 * 3600);
  assert.equal(corrected.recordedLastOut, ist('2026-12-21', '13:00'));
  assert.equal(corrected.lastOutMinutes, 1080);
});

test('the headline counts may overlap, and count people once', () => {
  const figures = attendanceFigures([
    day({ lateLogin: true, lateByMinutes: 30, sessionSeconds: 3600 }),
    day({ workDate: '2026-12-22' }),
    day({ userId: 'u2', firstLoginAt: null }),
  ]);
  assert.equal(figures.days, 3);
  assert.equal(figures.people, 2);
  assert.equal(figures.late, 1);
  assert.equal(figures.short, 1);
  assert.equal(figures.onTime, 1, 'a day with no sign-in on record is neither on time nor late');
});

test('a chart has every day of the period, empty ones too', () => {
  const totals = totalsPerDay([day(), day({ userId: 'u2', lateLogin: true, lateByMinutes: 5 })], '2026-12-20', '2026-12-22');
  assert.deepEqual(totals.map((total) => total.day), ['2026-12-20', '2026-12-21', '2026-12-22']);
  assert.deepEqual(totals.map((total) => total.people), [0, 2, 0]);
  assert.equal(totals[1].late, 1);
  assert.equal(totals[1].onTime, 1);
  assert.equal(totals[1].activeSeconds, 12 * 3600);
});

test('one line per person: averages of their own days, by name', () => {
  const rows = employeeRows(
    [
      day({ userId: 'z', workDate: '2026-12-21' }, { name: 'Zoya' }),
      day({ userId: 'a', workDate: '2026-12-21', lastLogoutAt: ist('2026-12-21', '23:30') }, { name: 'Amit' }),
      day({ userId: 'a', workDate: '2026-12-22', firstLoginAt: ist('2026-12-22', '10:00'), lastLogoutAt: ist('2026-12-23', '00:30'), activeSeconds: 0 }, { name: 'Amit' }),
      day({ userId: 'a', workDate: TODAY, firstLoginAt: ist(TODAY, '09:30'), lastLogoutAt: ist(TODAY, '11:00') }, { name: 'Amit', department: 'Projects' }),
    ],
    TODAY,
  );
  assert.deepEqual(rows.map((person) => person.name), ['Amit', 'Zoya'], 'never by hours');
  const amit = rows[0];
  assert.equal(amit.daysPresent, 3);
  assert.equal(clockLabel(amit.averageFirstIn), '09:30 am');
  assert.equal(clockLabel(amit.averageLastOut), '12:00 am, next day', '23:30 and 00:30 average to midnight, not noon; today is left out');
  assert.equal(amit.activePerDaySeconds, 4 * 3600);
  assert.equal(amit.department, 'Projects', 'where they are now');
});

test('departments are listed by name with the unplaced last, and a person counts once in each', () => {
  const days = [
    day({}, { department: null }),
    day({ userId: 'u2' }, { department: 'Projects' }),
    day({ userId: 'u2', workDate: '2026-12-22', deviceIds: ['pc1', 'pc2'] }, { department: 'Projects' }),
    day({ userId: 'u3' }, { department: 'Accounts' }),
  ];
  assert.deepEqual(departmentNames(days), ['Accounts', 'Projects', NO_DEPARTMENT]);
  const rows = departmentRows(days);
  assert.deepEqual(rows.map((entry) => entry.name), ['Accounts', 'Projects', NO_DEPARTMENT]);
  assert.equal(rows[1].people, 1);
  assert.equal(rows[1].personDays, 2);
  assert.equal(rows[1].devices, 2);
  assert.equal(rows[1].activePerDaySeconds, 6 * 3600);
});

test('program shares are of all recorded time, with names from the catalogue', () => {
  const catalogue = new Map([['excel.exe', { displayName: 'Excel (company)', category: 'WORK' }]]);
  const { rows, totalSeconds, categories } = applicationRows(
    [
      { userId: 'u1', applications: { 'excel.exe': 600, 'zz-unknown.exe': 300 } },
      { userId: 'u2', applications: { 'excel.exe': 2100, 'nothing.exe': 0 } },
    ],
    catalogue,
  );
  assert.equal(totalSeconds, 3000);
  assert.deepEqual(rows.map((entry) => entry.processKey), ['excel.exe', 'zz-unknown.exe']);
  assert.equal(rows[0].name, 'Excel (company)');
  assert.equal(rows[0].users, 2);
  assert.equal(rows[0].averagePerUserSeconds, 1350);
  assert.equal(rows[0].share, 90);
  assert.equal(rows[1].category, 'UNCLASSIFIED');
  assert.deepEqual(categories.map((entry) => entry.share), [90, 10]);
});

test('typed clock times become instants of the right day', () => {
  const base = { workDate: '2026-12-21', recordedFirstIn: ist('2026-12-21', '09:00'), recordedLastOut: ist('2026-12-21', '13:00'), now: new Date(ist(TODAY, '12:00')) };

  const both = correctionFromClocks({ ...base, signIn: '08:45', signOut: '18:10' });
  assert.equal(both.problem, null);
  assert.equal(both.firstLoginAt, ist('2026-12-21', '08:45'));
  assert.equal(both.lastLogoutAt, ist('2026-12-21', '18:10'));

  const overnight = correctionFromClocks({ ...base, signIn: '', signOut: '01:20' });
  assert.equal(overnight.nextDay, true);
  assert.equal(overnight.firstLoginAt, null, 'an empty time leaves the recorded one');
  assert.equal(overnight.lastLogoutAt, ist('2026-12-22', '01:20'));

  assert.match(correctionFromClocks({ ...base, signIn: '', signOut: '08:00' }).problem, /after the sign-in/);
  assert.match(correctionFromClocks({ ...base, signIn: '14:00', signOut: '' }).problem, /after the sign-in/, 'against the recorded sign-out');
  assert.match(correctionFromClocks({ ...base, signIn: '', signOut: '' }).problem, /Enter/);
  assert.match(correctionFromClocks({ ...base, workDate: TODAY, recordedFirstIn: ist(TODAY, '09:00'), recordedLastOut: null, signIn: '', signOut: '18:00' }).problem, /not come yet/);
});
