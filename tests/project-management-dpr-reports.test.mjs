import assert from 'node:assert/strict';
import test from 'node:test';

const reports = await import('../src/lib/project-management-dpr-reports.ts');
const plan = await import('../src/lib/project-management-dpr-plan.ts');

const { buildDprManpowerReport, dprTradeOrder, shiftDprRange, neighbourAnchor } = reports;
const calendar = plan.dprCalendar({ weeklyOff: [0], holidays: [] }); // Sundays off

const sheet = (date, scope, manpower, status = 'Submitted') => ({
  id: `${scope}-${date}`,
  scope,
  date,
  status,
  lines: [],
  manpower: manpower.map(([trade, count], index) => ({ id: `m${index}`, trade, count })),
  equipment: [],
});

const WEEK = { startDate: '2026-11-09', endDate: '2026-11-15' }; // Mon–Sun

test('manpower is counted per date: two scopes on one day are one day for a trade', () => {
  const entries = [
    sheet('2026-11-10', 'Civil', [['Helper', 12], ['Mason', 4]]),
    sheet('2026-11-10', 'Erection', [['Helper', 8]]),
    sheet('2026-11-11', 'Civil', [['Helper', 10], ['Mason', 6]]),
  ];
  const report = buildDprManpowerReport(entries, { range: WEEK, calendar, today: '2026-11-15' });
  assert.equal(report.totalManDays, 40);
  const helper = report.rows.find((row) => row.trade === 'Helper');
  assert.deepEqual(
    { manDays: helper.manDays, days: helper.days, peak: helper.peak, avg: helper.avgPerDay },
    { manDays: 30, days: 2, peak: 20, avg: 15 },
  );
  assert.equal(Math.round(helper.sharePct), 75);
  assert.equal(report.largest.trade, 'Helper');
  assert.deepEqual(report.recordedDates, ['2026-11-10', '2026-11-11']);
});

test('a scope filter, drafts and rows without a trade or headcount are left out', () => {
  const entries = [
    sheet('2026-11-10', 'Civil', [['Helper', 12], ['', 5], ['Mason', 0]]),
    sheet('2026-11-10', 'Erection', [['Helper', 8]]),
    sheet('2026-11-12', 'Civil', [['Helper', 99]], 'Draft'),
  ];
  const report = buildDprManpowerReport(entries, { scope: 'Civil', range: WEEK, calendar, today: '2026-11-15' });
  assert.deepEqual(report.rows.map((row) => [row.trade, row.manDays]), [['Helper', 12]]);
  assert.deepEqual(report.recordedDates, ['2026-11-10']);
});

test('working days to date and the days with nothing recorded', () => {
  const entries = [sheet('2026-11-10', 'Civil', [['Helper', 10]])];
  // Thursday 12th: Mon–Thu have passed; Sunday is off.
  const report = buildDprManpowerReport(entries, { range: WEEK, calendar, today: '2026-11-12' });
  assert.equal(report.workingDays, 6);
  assert.equal(report.workingDaysToDate, 4);
  assert.deepEqual(report.missingDates, ['2026-11-09', '2026-11-11', '2026-11-12']);
});

test('an empty period reads as nothing, not as NaN', () => {
  const report = buildDprManpowerReport([], { range: WEEK, calendar, today: '2026-11-15' });
  assert.deepEqual(
    { rows: report.rows, total: report.totalManDays, largest: report.largest },
    { rows: [], total: 0, largest: null },
  );
});

test('trade colours follow the configured list, then the alphabet, across the whole register', () => {
  const entries = [
    sheet('2026-10-01', 'Civil', [['Welder', 1], ['helper', 2]]),
    sheet('2026-11-10', 'Erection', [['Mason', 3], ['Aaa crew', 1]], 'Draft'),
  ];
  assert.deepEqual(dprTradeOrder(entries, ['Mason', 'Helper', 'Carpenter']), ['Mason', 'helper', 'Aaa crew', 'Welder']);
});

test('progress dates: work above zero on counted sheets, up to today, in scope', () => {
  const { dprProgressDates } = reports;
  const day = (date, scope, actuals, status = 'Submitted') => ({
    ...sheet(date, scope, [], status),
    lines: actuals.map((actualQty, index) => ({ id: `l${index}`, boqItemId: `b${index}`, actualQty })),
  });
  const entries = [
    day('2026-11-09', 'Civil', [0, 2]),
    day('2026-11-10', 'Civil', [0]),
    day('2026-11-10', 'Erection', [3]),
    day('2026-11-11', 'Civil', [5], 'Draft'),
    day('2026-11-14', 'Civil', [1]),
  ];
  const options = { range: WEEK, today: '2026-11-12' };
  assert.deepEqual(dprProgressDates(entries, options), ['2026-11-09', '2026-11-10']);
  assert.deepEqual(dprProgressDates(entries, { ...options, scope: 'Civil' }), ['2026-11-09']);
});

test('stepping a period: same length before or after, and a date inside the neighbour', () => {
  assert.deepEqual(shiftDprRange(WEEK, -1), { startDate: '2026-11-02', endDate: '2026-11-08' });
  assert.deepEqual(shiftDprRange({ startDate: '2026-11-10', endDate: '2026-11-12' }, 1), {
    startDate: '2026-11-13',
    endDate: '2026-11-15',
  });
  assert.equal(neighbourAnchor({ startDate: '2026-11-01', endDate: '2026-11-30' }, -1), '2026-10-31');
  assert.equal(neighbourAnchor({ startDate: '2026-11-01', endDate: '2026-11-30' }, 1), '2026-12-01');
});

/* ── The reports added 2026-12-15: day by day, recording, projection records, revisions, forecast ── */

const work = (date, scope, lines, status = 'Submitted', extra = {}) => ({
  id: `${scope}-${date}`,
  scope,
  date,
  status,
  manpower: [],
  equipment: [],
  lines: lines.map(([boqItemId, actualQty]) => ({ id: boqItemId, boqItemId, boqSlNo: '', description: '', unit: '', plannedQty: 0, actualQty })),
  ...extra,
});
const RATES = { exc: 250, pcc: 4800 };
const rateOf = (id) => RATES[id] ?? null;
const DEC = { startDate: '2026-12-01', endDate: '2026-12-31' };

test('day by day: each line on every day worked, two rows of a day one figure, drafts left out, values by day', () => {
  const entries = [
    work('2026-12-02', 'Civil', [['exc', 10], ['pcc', 2], ['strip', 30]]),
    work('2026-12-03', 'Civil', [['exc', 5], ['exc', 7]]),
    work('2026-12-04', 'Civil', [['exc', 99]], 'Draft'),
    work('2026-12-03', 'Erection', [['tower', 1]]),
    work('2026-11-30', 'Civil', [['exc', 4]]),
  ];
  const day = reports.buildDprDailyRegister(entries, { scope: 'Civil', range: DEC, rateOf });
  assert.deepEqual(day.dates, ['2026-12-02', '2026-12-03']);
  assert.deepEqual([...day.rows.get('exc').byDate], [['2026-12-02', 10], ['2026-12-03', 12]]);
  assert.equal(day.rows.get('exc').total, 22);
  assert.equal(day.rows.get('exc').value, 5500);
  assert.equal(day.rows.get('strip').value, null);
  assert.equal(day.unpriced, 1);
  // 2 Dec: 10 × 250 + 2 × 4,800; 3 Dec: 12 × 250. The strip has no rate.
  assert.deepEqual([...day.valueByDate].sort(), [['2026-12-02', 12100], ['2026-12-03', 3000]]);
  assert.equal(day.totalValue, 15100);
  assert.equal(day.rows.has('tower'), false);
});

test('recording: each recording day up to today submitted, a draft or missing; a sheet off the schedule is extra', () => {
  const entries = [
    work('2026-12-01', 'Civil', [['exc', 1]], 'Submitted', { manpower: [{ id: 'm', trade: 'Mason', count: 4 }], lostTimeHours: 2 }),
    work('2026-12-02', 'Civil', [], 'Draft'),
    work('2026-12-06', 'Civil', [['exc', 1]]),
  ];
  const { rows, summary } = reports.buildDprRecordingStatus({
    entries,
    scopes: ['Civil'],
    range: DEC,
    expectedDates: () => ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-07'],
    today: '2026-12-05',
  });
  assert.deepEqual(
    rows.map((row) => [row.date, row.state, row.expected]),
    [
      ['2026-12-06', 'Submitted', false],
      ['2026-12-05', 'Missing', true],
      ['2026-12-04', 'Missing', true],
      ['2026-12-03', 'Missing', true],
      ['2026-12-02', 'Draft', true],
      ['2026-12-01', 'Submitted', true],
    ],
  );
  assert.deepEqual([rows[5].lines, rows[5].manpower, rows[5].lostTimeHours], [1, 4, 2]);
  assert.deepEqual(summary, { expected: 5, submitted: 2, drafts: 1, missing: 3, extra: 1, submittedPct: 20 });
});

test('projection records: each record against the work done in its own period, by value when every line is priced', () => {
  const target = (id, boqItemId, startDate, endDate, plannedQty, extra = {}) => ({
    id, scope: 'Civil', boqItemId, boqSlNo: id, description: '', unit: 'Cum', periodType: 'Week', startDate, endDate,
    plannedQty, baselineQty: plannedQty, revisionNo: 0, revisions: [], distribution: 'even', ...extra,
  });
  const targets = [
    target('a', 'exc', '2026-11-30', '2026-12-06', 40),
    target('b', 'pcc', '2026-11-30', '2026-12-06', 10, { revisionNo: 1 }),
    target('c', 'strip', '2026-12-07', '2026-12-13', 100),
    target('d', 'exc', '2026-10-01', '2026-10-31', 5),
  ];
  const actuals = plan.indexDprActuals([
    work('2026-12-02', 'Civil', [['exc', 40], ['pcc', 5]]),
    work('2026-12-08', 'Civil', [['strip', 25]]),
  ]);
  const { rows, summary } = reports.buildDprProjectionRecordReport({ targets, actuals, rateOf, range: DEC, today: '2026-12-15' });
  assert.deepEqual(rows.map((row) => row.record.key), ['Civil~2026-12-07~2026-12-13', 'Civil~2026-11-30~2026-12-06']);
  const week1 = rows[1];
  // 40 × 250 + 10 × 4,800 = 58,000 planned; 40 × 250 + 5 × 4,800 = 34,000 done.
  assert.deepEqual([week1.lines, week1.worked, week1.met, week1.plannedValue, week1.doneValue, week1.revised], [2, 2, 1, 58000, 34000, 1]);
  assert.equal(Math.round(week1.achievementPct * 100) / 100, 58.62);
  // An unpriced line: the mean of each line's own percentage.
  assert.deepEqual([rows[0].unpriced, rows[0].achievementPct], [1, 25]);
  assert.deepEqual(summary, { records: 2, plannedValue: 58000, doneValue: 34000, met: 0, open: 0, revised: 1, unpriced: 1 });
});

test('projection vs progress: each projection given against the work in its own period, in quantity and money, with the BOQ line', () => {
  const target = (id, boqItemId, startDate, endDate, plannedQty, extra = {}) => ({
    id, scope: 'Civil', boqItemId, boqSlNo: id, description: `Line ${id}`, unit: 'Cum', periodType: 'Week', startDate, endDate,
    plannedQty, baselineQty: plannedQty, revisionNo: 0, revisions: [], distribution: 'even', ...extra,
  });
  const revision = { revisionNo: 1, fromQty: 12, toQty: 10, reason: 'Rain', changedAt: '2026-12-03T10:00:00Z', changedBy: 'u', changedByName: 'U' };
  const targets = [
    target('a', 'exc', '2026-11-30', '2026-12-06', 40),
    target('b', 'pcc', '2026-11-30', '2026-12-06', 10, { baselineQty: 12, revisionNo: 1, revisions: [revision] }),
    target('c', 'strip', '2026-12-07', '2026-12-13', 100),
    target('d', 'exc', '2026-12-14', '2026-12-20', 30),
    target('e', 'pcc', '2026-12-21', '2026-12-27', 6),
    target('f', 'exc', '2026-10-01', '2026-10-31', 5),
    target('g', 'strip', '2026-12-07', '2026-12-13', 20, { scope: 'Erection' }),
  ];
  const actuals = plan.indexDprActuals([
    work('2026-11-20', 'Civil', [['exc', 15]]),
    work('2026-12-01', 'Civil', [['exc', 25], ['pcc', 2]]),
    work('2026-12-02', 'Civil', [['exc', 20], ['pcc', 3]]),
    work('2026-12-15', 'Civil', [['exc', 12]]),
  ]);
  const BOQ = { exc: 500, pcc: 40, strip: 0 };
  const { groups, summary } = reports.buildDprProjectionVsProgress({
    targets, actuals, rateOf, boqQtyOf: (id) => BOQ[id] ?? 0, range: DEC, scope: 'Civil', today: '2026-12-15',
  });
  // October's projection and the Erection one are out; oldest period first.
  assert.deepEqual(groups.map((group) => group.record.key), [
    'Civil~2026-11-30~2026-12-06', 'Civil~2026-12-07~2026-12-13', 'Civil~2026-12-14~2026-12-20', 'Civil~2026-12-21~2026-12-27',
  ]);
  const [exc, pcc] = groups[0].rows;
  // 45 done of 40 in its own week (20 Nov is before it): met, 5 over, nothing left.
  assert.deepEqual(
    [exc.projectedQty, exc.doneQty, exc.varianceQty, exc.balanceQty, exc.result, exc.workedDays, exc.lastWorkedDate],
    [40, 45, 5, 0, 'Met', 2, '2026-12-02'],
  );
  assert.deepEqual([exc.projectedValue, exc.doneValue, exc.varianceValue, exc.balanceValue], [10000, 11250, 1250, 0]);
  // The BOQ line: all 72 counted so far of 500.
  assert.deepEqual([exc.boqQty, exc.toDateQty, Math.round(exc.progressPct * 100) / 100, exc.boqBalanceQty, exc.boqValue, exc.toDateValue], [500, 72, 14.4, 428, 125000, 18000]);
  // Given 12, revised to 10; 5 done: short by 5, worth 24,000.
  assert.deepEqual([pcc.givenQty, pcc.projectedQty, pcc.revisions, pcc.doneQty, pcc.result, pcc.balanceValue], [12, 10, 1, 5, 'Short', 24000]);
  // Group: 10,000 + 48,000 planned; 11,250 + 24,000 done.
  assert.deepEqual([groups[0].projectedValue, groups[0].doneValue, groups[0].met, groups[0].unpriced], [58000, 35250, 1, 0]);
  // An unpriced line ended with nothing done: no values, Not worked.
  const strip = groups[1].rows[0];
  assert.deepEqual([strip.result, strip.rate, strip.projectedValue, strip.progressPct], ['Not worked', null, null, null]);
  // This week is running, next week upcoming.
  assert.deepEqual([groups[2].rows[0].result, groups[2].rows[0].doneQty, groups[3].rows[0].result], ['Running', 12, 'Upcoming']);
  assert.deepEqual(
    [summary.records, summary.lines, summary.met, summary.short, summary.notWorked, summary.running, summary.upcoming, summary.unpriced],
    [4, 5, 1, 1, 1, 1, 1, 1],
  );
  // 58,000 + 7,500 + 28,800 projected; 35,250 + 3,000 done.
  assert.deepEqual([summary.projectedValue, summary.doneValue], [94300, 38250]);
  // Over / short counts only the ended projections: +1,250 and −24,000 (the unpriced one has no value).
  assert.equal(summary.varianceValue, -22750);
  // One line unpriced: the mean of the line percentages (112.5, 50, 0, 40, 0).
  assert.equal(Math.round(summary.achievementPct * 100) / 100, 40.5);
});

test('revisions: every change made in the period, newest first, raised, cut and moved, in money', () => {
  const revision = (revisionNo, fromQty, toQty, changedAt, extra = {}) => ({ revisionNo, fromQty, toQty, reason: 'r', changedAt, changedBy: 'u', changedByName: 'Asha', ...extra });
  const targets = [
    {
      id: 'a', scope: 'Civil', boqItemId: 'exc', boqSlNo: '1', description: 'Excavation', unit: 'Cum', startDate: '2026-11-30', endDate: '2026-12-06',
      revisions: [
        revision(1, 40, 60, '2026-11-20T10:00:00.000Z'),
        revision(2, 60, 50, '2026-12-03T09:00:00.000Z'),
        revision(3, 50, 50, '2026-12-14T08:00:00.000Z', {
          fromPeriod: { periodType: 'Week', startDate: '2026-12-14', endDate: '2026-12-20' },
          toPeriod: { periodType: 'Week', startDate: '2026-11-30', endDate: '2026-12-06' },
        }),
      ],
    },
    { id: 'b', scope: 'Civil', boqItemId: 'strip', boqSlNo: '3', description: 'Strip', unit: 'Rmt', startDate: '2026-12-01', endDate: '2026-12-31', revisions: [revision(1, 10, 20, '2026-12-05T00:00:00.000Z')] },
  ];
  const { rows, summary } = reports.buildDprRevisionLog({ targets, range: DEC, rateOf });
  assert.deepEqual(rows.map((row) => [row.targetId, row.revisionNo]), [['a', 3], ['b', 1], ['a', 2]]);
  assert.deepEqual([rows[0].deltaQty, rows[0].toPeriod.startDate, rows[2].deltaQty, rows[2].deltaValue, rows[1].deltaValue], [0, '2026-11-30', -10, -2500, null]);
  assert.deepEqual(summary, { revisions: 3, lines: 2, raised: 1, cut: 1, moved: 1, netValue: -2500 });
});

test('forecast: the balance at the recent rate on the working calendar — on track, late, stalled, not started, done', () => {
  const sundaysOff = plan.dprCalendar({ weeklyOff: [0], holidays: [] });
  const entries = [
    // exc: 60 in the 12 working days of the last 14 calendar days → 5 a day; 100 left → 20 working days.
    work('2026-12-08', 'Civil', [['exc', 30], ['old', 10]]),
    work('2026-12-10', 'Civil', [['exc', 30]]),
    work('2026-11-01', 'Civil', [['stalled', 5]]),
    work('2026-12-01', 'Civil', [['fast', 120]]),
  ];
  const actuals = plan.indexDprActuals(entries);
  const last = reports.dprLastWorkedDates(entries);
  const items = [
    { id: 'exc', scope: 'Civil', boqQty: 160 },
    { id: 'stalled', scope: 'Civil', boqQty: 50 },
    { id: 'idle', scope: 'Civil', boqQty: 10 },
    { id: 'old', scope: 'Civil', boqQty: 10 },
    { id: 'free', scope: 'Civil', boqQty: 0 },
    { id: 'fast', scope: 'Civil', boqQty: 360 },
  ];
  const dailyPlan = { exc: new Map([['2026-12-20', 10], ['2026-12-31', 5]]) };
  const result = reports.buildDprForecast({
    items,
    actuals,
    lastWorkedOf: (id) => last.get(id) ?? '',
    plan: { daily: (id) => dailyPlan[id] ?? new Map() },
    calendar: sundaysOff,
    today: '2026-12-15',
    windowDays: 14,
    completionDate: '2027-01-10',
  });
  const of = (id) => result.rows.find((row) => row.boqItemId === id);
  const exc = of('exc');
  assert.deepEqual([exc.doneQty, exc.balanceQty, exc.ratePerDay, exc.daysNeeded, exc.openPlanQty, exc.unplannedQty], [60, 100, 5, 20, 15, 85]);
  // 20 working days after Tue 15 Dec, Sundays off: Thu 7 Jan 2027. Planned to finish 31 Dec: 7 days late against the plan.
  assert.deepEqual([exc.forecastFinish, exc.plannedFinish, exc.vsPlanDays, exc.vsCompletionDays, exc.status], ['2027-01-07', '2026-12-31', 7, -3, 'On track']);
  assert.equal(exc.lastWorked, '2026-12-10');
  assert.equal(of('stalled').status, 'Stalled');
  assert.equal(of('idle').status, 'Not started');
  assert.equal(of('old').status, 'Done');
  assert.equal(of('free').status, 'No quantity');
  // fast: worked only on 1 Dec, before the 14-day window (2–15 Dec): no recent rate, so stalled.
  assert.equal(of('fast').ratePerDay, 0);
  assert.equal(of('fast').status, 'Stalled');
  const { summary } = result;
  assert.deepEqual([summary.open, summary.onTrack, summary.late, summary.stalled, summary.notStarted, summary.done, summary.lastFinish], [4, 1, 0, 2, 1, 1, '2027-01-07']);
});

test('forecast: late is past the completion date', () => {
  const allDays = plan.dprCalendar({ weeklyOff: [], holidays: [] });
  const actuals = plan.indexDprActuals([work('2026-12-14', 'Civil', [['exc', 2]])]);
  const { rows, summary } = reports.buildDprForecast({
    items: [{ id: 'exc', scope: 'Civil', boqQty: 100 }],
    actuals,
    lastWorkedOf: () => '2026-12-14',
    plan: { daily: () => new Map() },
    calendar: allDays,
    today: '2026-12-15',
    windowDays: 2,
    completionDate: '2026-12-31',
  });
  // 2 in the last 2 days → 1 a day; 98 left → 22 Mar 2027.
  assert.deepEqual([rows[0].ratePerDay, rows[0].daysNeeded, rows[0].forecastFinish, rows[0].status, rows[0].plannedFinish, rows[0].vsPlanDays], [1, 98, '2027-03-23', 'Late', null, null]);
  assert.equal(summary.late, 1);
});

test('long spans: the financial year a date falls in, and all time from the first record to the last or today', () => {
  assert.deepEqual(reports.dprFinancialYear('2026-12-15'), { startDate: '2026-04-01', endDate: '2027-03-31' });
  assert.deepEqual(reports.dprFinancialYear('2027-03-31'), { startDate: '2026-04-01', endDate: '2027-03-31' });
  assert.deepEqual(reports.dprFinancialYear('2026-04-01'), { startDate: '2026-04-01', endDate: '2027-03-31' });
  assert.deepEqual(reports.dprFinancialYear('2026-03-31'), { startDate: '2025-04-01', endDate: '2026-03-31' });
  // Stepping a year: the day before the start is in the year before.
  assert.deepEqual(reports.dprFinancialYear(reports.neighbourAnchor(reports.dprFinancialYear('2026-12-15'), -1)).startDate, '2025-04-01');
  assert.deepEqual(reports.dprAllTimeRange(['2026-11-03', '', null, 'not a date', '2026-10-20', '2026-12-01'], '2026-12-15'), {
    startDate: '2026-10-20', endDate: '2026-12-15',
  });
  // A projection running past today stretches it.
  assert.deepEqual(reports.dprAllTimeRange(['2026-12-01', '2027-01-31'], '2026-12-15'), { startDate: '2026-12-01', endDate: '2027-01-31' });
  assert.equal(reports.dprAllTimeRange([], '2026-12-15'), null);
});
