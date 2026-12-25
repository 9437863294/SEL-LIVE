import test from 'node:test';
import assert from 'node:assert/strict';
import {
  HUB_AGEING,
  HUB_BACKLOG_DAYS,
  ageInDays,
  ageingBucketOf,
  changePct,
  hubFigures,
  isCancelled,
  monthToDate,
  readReportRange,
  reportRangeQuery,
} from '../src/lib/daily-requisition-report-hub.ts';

const TODAY = '2026-11-06';
const row = (patch) => ({
  dateKey: '2026-11-02',
  status: 'Pending',
  gross: 100,
  net: 100,
  paid: 0,
  balance: 100,
  igst: 0,
  cgst: 0,
  sgst: 0,
  tds: 0,
  retention: 0,
  other: 0,
  departmentId: 'd1',
  projectId: 'p1',
  party: 'Party A',
  stage: 'work:receiving',
  ...patch,
});
const stages = ['step:v', 'work:receiving', 'work:gst', 'work:payment'];

test('totals in the range leave cancelled out; backlog counts what is open past 180 days', () => {
  const figures = hubFigures(
    [
      row({ stage: 'step:v' }),
      row({ dateKey: '2026-04-01', stage: 'work:gst', balance: 300, net: 300, status: 'Received' }),
      row({ status: 'Paid', paid: 50, balance: 0, net: 50, stage: null }),
      row({ status: 'Cancelled', stage: null }),
      row({ dateKey: '2025-01-01', status: 'Received', stage: 'work:gst', balance: 70, net: 70 }),
    ],
    { todayKey: TODAY, range: { from: '', to: TODAY }, stages },
  );
  assert.deepEqual(figures.totals, { count: 4, net: 520, paid: 50, outstanding: 470, open: 3, overBacklog: 2, overBacklogBalance: 370 });
  assert.equal(HUB_BACKLOG_DAYS, 180);
  assert.equal(figures.thisMonthCount, 2, 'received this month, cancelled left out');
  assert.deepEqual(
    figures.pipeline.map((p) => [p.key, p.count, p.balance]),
    [
      ['step:v', 1, 100],
      ['work:receiving', 0, 0],
      ['work:gst', 2, 370],
      ['work:payment', 0, 0],
    ],
  );
});

test('the range narrows totals and breakdowns, but not the 12 months nor the ageing of what is open now', () => {
  const rows = [row({ dateKey: '2026-11-02' }), row({ dateKey: '2026-08-10', departmentId: 'd2', net: 400, balance: 400 })];
  const figures = hubFigures(rows, { todayKey: TODAY, range: { from: '2026-11-01', to: TODAY }, stages });
  assert.equal(figures.totals.count, 1);
  assert.deepEqual(figures.departments.map((d) => d.key), ['d1']);
  assert.equal(figures.monthly.length, 12);
  assert.equal(figures.monthly[11].key, '2026-11');
  assert.equal(figures.monthly[11].net, 100);
  assert.equal(figures.monthly[8].net, 400, 'August, outside the range, still on the trend');
  assert.deepEqual(figures.ageing.map((b) => b.count), [1, 0, 1, 0]);
});

test('the hub’s range travels to the report it opens, and comes back the same', () => {
  const back = (range) => {
    const params = new URLSearchParams(reportRangeQuery(range));
    return readReportRange((name) => params.get(name));
  };
  assert.deepEqual(back({ from: '2026-04-01', to: '2026-12-24' }), { from: '2026-04-01', to: '2026-12-24' });
  assert.deepEqual(back({ from: '', to: '' }), { from: '', to: '' }, 'all time is said, not left to the report');
  assert.deepEqual(back({ from: '', to: '2026-12-24' }), { from: '', to: '2026-12-24' });
  assert.equal(readReportRange(() => null), null, 'no range in the address: the report opens on its own');
  assert.equal(readReportRange((name) => (name === 'from' ? 'yesterday' : null)), null);
});

test('one ageing: whole days since the reception date, in one bracket list', () => {
  assert.equal(ageInDays('2026-11-02', TODAY), 4);
  assert.equal(ageInDays('2026-12-01', TODAY), 0, 'dated ahead');
  assert.equal(ageInDays('', TODAY), null);
  assert.deepEqual([0, 15, 16, 60, 61, 180, 181, 900].map(ageingBucketOf), [0, 0, 1, 1, 2, 2, 3, 3]);
  assert.equal(HUB_AGEING[HUB_AGEING.length - 1].min, HUB_BACKLOG_DAYS + 1);
  assert.equal(isCancelled(' Cancelled '), true);
  assert.equal(isCancelled(undefined), false);
});

test('a part month is compared with the same days of last month', () => {
  assert.deepEqual(monthToDate('2026-12-24'), {
    current: { from: '2026-12-01', to: '2026-12-24' },
    previous: { from: '2026-11-01', to: '2026-11-24' },
    previousLabel: '1–24 Nov',
  });
  assert.equal(monthToDate('2027-01-01').previous.to, '2026-12-01');
  assert.equal(monthToDate('2027-03-30').previous.to, '2027-02-28', 'a shorter month ends on its own last day');
  assert.equal(monthToDate('2027-02-28').previous.to, '2027-01-31', 'on the last day, the whole of last month');
  assert.equal(changePct(150, 100), 50);
  assert.equal(changePct(150, 0), null);

  const figures = hubFigures(
    [row({ net: 100 }), row({ dateKey: '2026-10-05', net: 80 }), row({ dateKey: '2026-10-20', net: 900 }), row({ dateKey: '2026-11-28', net: 7 }), row({ status: 'Cancelled', net: 999 })],
    { todayKey: TODAY, range: { from: '', to: '' }, stages },
  );
  assert.deepEqual(figures.toDate, { net: 100, previousNet: 80, previousLabel: '1–6 Oct' });
});

test('money and tax add up; groups come largest first', () => {
  const figures = hubFigures(
    [
      row({ gross: 1000, net: 1100, igst: 180, tds: 20, retention: 50, other: 10, party: 'Big', projectId: 'p2', balance: 1100 }),
      row({ gross: 500, net: 545, cgst: 22.5, sgst: 22.5, party: 'Small' }),
      row({ party: '  ' }),
    ],
    { todayKey: TODAY, range: { from: '', to: TODAY }, stages },
  );
  assert.deepEqual(figures.money, { gross: 1600, net: 1745, gst: 225, tds: 20, retention: 50, other: 10 });
  assert.equal(figures.settled.gross, 0, 'none of them is verified yet');
  const settled = hubFigures([row({ status: 'Verified', gross: 1000, net: 1180, igst: 180 }), row({ status: 'Received' })], {
    todayKey: TODAY,
    range: { from: '', to: TODAY },
    stages,
  }).settled;
  assert.deepEqual(settled, { gross: 1000, net: 1180, gst: 180, tds: 0, retention: 0, other: 0 }, 'what the Financial Breakdown covers');
  assert.deepEqual(figures.tax, { igst: 180, cgst: 22.5, sgst: 22.5, tds: 20, bills: 2 });
  assert.deepEqual(figures.parties.map((p) => p.key), ['Big', 'Small', '—']);
  assert.deepEqual(figures.projects.map((p) => p.key), ['p2', 'p1'], 'projects by what is still owed');
});
