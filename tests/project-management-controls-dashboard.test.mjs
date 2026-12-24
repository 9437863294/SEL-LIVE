import assert from 'node:assert/strict';
import test from 'node:test';

const { DEFAULT_CONTROLS_SETTINGS: DEFAULTS, resolveControlsSettings, summariseControls } = await import('../src/lib/project-management-controls.ts');
const {
  AGE_BUCKETS, countTicks, dashboardFigures, exposureByCategory, hasDueDates, milestoneStates, monthLabel, oldestOpenDays, openByAge, raisedAndClosedByMonth, recordsInUse, safetyPicture,
} = await import('../src/lib/project-management-controls-dashboard.ts');

const TODAY = '2026-12-23';
const record = (register, status, values = {}, history = []) => ({ id: Math.random().toString(36), register, number: 'N', status, values, ownerId: null, attachments: [], history, revision: 1 });
const at = (day) => new Date(`${day}T12:00:00`).toISOString();
const entry = (day, text) => ({ at: at(day), byId: 'u', byName: 'A', text });

test('a register switched off is on no chart', () => {
  const settings = resolveControlsSettings({ registers: { risks: { enabled: false } } });
  const rows = [record('risks', 'Open'), record('issues', 'Open')];
  assert.deepEqual(recordsInUse(rows, settings).map((row) => row.register), ['issues']);
  assert.equal(recordsInUse(rows, DEFAULTS).length, 2);
});

test('headline figures: the numbers of the registers in use, always an even count of them', () => {
  const rows = [
    record('risks', 'Open', { probability: 5, impact: 5, costExposure: 250000, dueDate: '2026-12-01' }),
    record('issues', 'Open', { severity: 'High', dueDate: '2026-12-30' }),
    record('issues', 'Closed', { severity: 'Low', dueDate: '2026-01-01' }),
    record('ncr', 'Open', { severity: 'Major', dueDate: '2026-12-02' }),
    record('safety', 'Reported', { eventType: 'Lost time injury', eventDate: '2026-12-13' }),
    record('milestones', 'Achieved', { baselineDate: '2026-01-01', actualDate: '2026-01-05' }),
    record('milestones', 'Planned', { baselineDate: '2027-06-01' }),
  ];
  const figures = (raw, records = rows) => {
    const settings = resolveControlsSettings(raw);
    return dashboardFigures(summariseControls(records, settings, TODAY), settings);
  };
  assert.deepEqual(figures({}).map(({ key, value, tone }) => [key, value, tone]), [
    ['open', 5, undefined], ['overdue', 2, 'danger'], ['soon', 1, 'warning'], ['extreme', 1, 'danger'], ['exposure', 250000, undefined],
    ['majorNcrs', 1, 'warning'], ['sinceLostTime', 10, undefined], ['achieved', 1, undefined],
  ]);

  // A register that no longer asks for a date has nothing overdue, whatever its old records hold.
  const undated = { registers: { ncr: { fieldModes: { dueDate: 'hidden' } } } };
  assert.equal(hasDueDates('ncr', resolveControlsSettings(undated)), false);
  assert.equal(hasDueDates('milestones', resolveControlsSettings({ registers: { milestones: { fieldModes: { baselineDate: 'hidden' } } } })), true);
  assert.equal(figures(undated).find(({ key }) => key === 'overdue').value, 1);

  const quiet = figures({}, []);
  assert.ok(quiet.every(({ tone }) => tone === undefined));
  assert.equal(quiet.find(({ key }) => key === 'sinceLostTime').value, null);

  const keys = ['risks', 'issues', 'ncr', 'safety', 'milestones'];
  for (let choice = 1; choice < 2 ** (keys.length + 2); choice += 1) {
    const registers = Object.fromEntries(
      keys.map((key, index) => [key, {
        enabled: Boolean(choice & (1 << index)),
        fieldModes: { ...(choice & 32 ? { costExposure: 'hidden' } : {}), ...(choice & 64 ? { dueDate: 'hidden' } : {}) },
      }]),
    );
    const shown = figures({ registers });
    assert.ok(shown.length % 2 === 0 && shown.length >= 2 && shown.length <= 8, `${choice}: ${shown.map(({ key }) => key)}`);
    assert.equal(new Set(shown.map(({ key }) => key)).size, shown.length);
  }
});

test('raised and closed by month: twelve months across the new year, each record in the month it happened', () => {
  const rows = [
    record('issues', 'Open', { raisedOn: '2026-12-02' }),
    record('issues', 'Closed', { raisedOn: '2026-10-31' }, [entry('2026-11-02', 'Raised'), entry('2026-12-01', 'Status: Open → Closed')]),
    record('risks', 'Open', {}, [entry('2026-01-15', 'Raised')]),
    record('risks', 'Open', {}, [entry('2025-12-31', 'Raised')]),
    record('risks', 'Open', {}),
  ];
  const months = raisedAndClosedByMonth(rows, TODAY);
  assert.equal(months.length, 12);
  assert.equal(months[0].key, '2026-01');
  assert.equal(months.at(-1).key, '2026-12');
  assert.deepEqual(months.at(-1), { key: '2026-12', raised: 1, closed: 1 });
  assert.deepEqual(months.find((month) => month.key === '2026-10'), { key: '2026-10', raised: 1, closed: 0 });
  assert.equal(months[0].raised, 1);
  assert.equal(months.reduce((sum, month) => sum + month.raised, 0), 3, 'one before the window and one without a date are left out');

  assert.deepEqual(raisedAndClosedByMonth([], '2026-02-10', 4).map((month) => month.key), ['2025-11', '2025-12', '2026-01', '2026-02']);
  assert.equal(monthLabel('2026-01'), 'Jan');
  assert.equal(monthLabel('2025-12', true), 'Dec 2025');
});

test('ageing: open ones only, on the edge of each step', () => {
  const aged = (day, status = 'Open', register = 'ncr') => record(register, status, { raisedOn: day });
  const rows = [
    aged('2026-12-23'), aged('2026-12-16'), aged('2026-12-15'), aged('2026-11-23'), aged('2026-11-22'), aged('2026-09-24'), aged('2026-09-23'), aged('2020-01-01'),
    aged('2026-12-30'), aged('2026-10-01', 'Closed'), aged('2026-12-20', 'Open', 'issues'), record('ncr', 'Open'),
  ];
  assert.deepEqual(openByAge(rows, 'ncr', TODAY), [3, 2, 1, 1, 2]);
  assert.equal(openByAge(rows, 'ncr', TODAY).length, AGE_BUCKETS.length);
  assert.deepEqual(openByAge(rows, 'issues', TODAY), [1, 0, 0, 0, 0]);
  assert.equal(oldestOpenDays(rows, ['issues'], TODAY), 3);
  assert.ok(oldestOpenDays(rows, ['issues', 'ncr'], TODAY) > 2000);
  assert.equal(oldestOpenDays([], ['ncr'], TODAY), null);
});

test('milestones: past its date is overdue whatever the status says, and every one is counted once', () => {
  const rows = [
    record('milestones', 'Achieved', { baselineDate: '2026-01-01', actualDate: '2026-02-01' }),
    record('milestones', 'On Track', { baselineDate: '2026-12-01' }),
    record('milestones', 'On Track', { baselineDate: '2026-12-01', forecastDate: '2027-01-15' }),
    record('milestones', 'At Risk', { baselineDate: '2027-03-01' }),
    record('milestones', 'Planned', { baselineDate: '2027-06-01' }),
    record('issues', 'Open'),
  ];
  const states = milestoneStates(rows, TODAY, 14);
  assert.deepEqual(states, [
    { state: 'Achieved', count: 1 }, { state: 'On Track', count: 1 }, { state: 'Planned', count: 1 }, { state: 'At Risk', count: 1 }, { state: 'Overdue', count: 1 },
  ]);
  assert.equal(states.reduce((sum, { count }) => sum + count, 0), 5);
});

test('safety: days since the last one, and nothing claimed from an empty register', () => {
  const event = (eventType, eventDate, lostDays = null) => record('safety', 'Reported', { eventType, eventDate, lostDays });
  const empty = safetyPicture([], TODAY);
  assert.equal(empty.total, 0);
  assert.equal(empty.daysRecorded, null);
  assert.deepEqual(empty.lostTime, { count: 0, last: null, daysSince: null });
  assert.equal(empty.byType.length, 7);

  const picture = safetyPicture([
    event('Unsafe act', '2026-06-01'), event('First aid', '2026-12-13'), event('Lost time injury', '2026-09-14', 6), event('Lost time injury', '2026-08-01', 2),
    event('Fatality', '2027-01-01'),
  ], TODAY);
  assert.deepEqual(picture.lostTime, { count: 3, last: '2026-09-14', daysSince: 100 });
  assert.deepEqual(picture.injury, { count: 4, last: '2026-12-13', daysSince: 10 });
  assert.equal(picture.lostDays, 8);
  assert.equal(picture.daysRecorded, 205);
  assert.deepEqual(picture.byType.filter(({ count }) => count > 0).map(({ type, count, isInjury }) => [type, count, isInjury]), [
    ['Unsafe act', 1, false], ['First aid', 1, true], ['Lost time injury', 2, true], ['Fatality', 1, true],
  ]);
  // The same answer as the library's own figure.
  const summary = summariseControls([event('Lost time injury', '2026-09-14')], DEFAULTS, TODAY);
  assert.equal(summary.daysSinceLostTime, 100);
});

test('money at risk: open risks only, largest first, a long tail in one row, the total unchanged', () => {
  const risk = (category, costExposure, status = 'Open') => record('risks', status, { category, costExposure });
  assert.deepEqual(exposureByCategory([risk('Design', 5), risk('Design', 10), risk('Weather', 100), risk(null, 1), risk('Safety', 0), risk('Safety', 900, 'Closed')]), [
    { label: 'Weather', amount: 100, risks: 1 }, { label: 'Design', amount: 15, risks: 2 }, { label: 'No category', amount: 1, risks: 1 },
  ]);
  const many = Array.from({ length: 9 }, (_, index) => risk(`Category ${index}`, (index + 1) * 10));
  const rows = exposureByCategory(many, 6);
  assert.equal(rows.length, 6);
  assert.equal(rows.at(-1).label, '4 others');
  assert.equal(rows.reduce((sum, row) => sum + row.amount, 0), 450);
  assert.equal(rows.reduce((sum, row) => sum + row.risks, 0), 9);
  assert.deepEqual(exposureByCategory([]), []);
});

test('gridlines: whole numbers, never more than five, always reaching the tallest bar', () => {
  assert.deepEqual(countTicks(0), [0, 1]);
  assert.deepEqual(countTicks(1), [0, 1]);
  assert.deepEqual(countTicks(3), [0, 1, 2, 3]);
  assert.deepEqual(countTicks(7), [0, 2, 4, 6, 8]);
  for (let max = 0; max <= 2500; max += 1) {
    const ticks = countTicks(max);
    assert.ok(ticks.length >= 2 && ticks.length <= 5, `${max}: ${ticks}`);
    assert.ok(ticks.at(-1) >= max && ticks.every(Number.isInteger), `${max}: ${ticks}`);
    assert.equal(new Set(ticks).size, ticks.length, `${max}: ${ticks}`);
  }
});
