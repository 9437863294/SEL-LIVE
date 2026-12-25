/** Server Monitoring's arithmetic: time, histograms, aggregation, peaks, health, settings, rights. */
import assert from 'node:assert/strict';
import test from 'node:test';

import { addMinutePeaks, addSeries, change, decodeCells, emptyCells, encodeCells, errorRate, fillZeros, keepMissing, mergeCells, overlay, pointOf, rateOf } from '../src/lib/server-monitoring/aggregate.ts';
import { healthOf, loadFlag, scalingEvents } from '../src/lib/server-monitoring/health.ts';
import { fromGoogle, highest, isMixed, mean, mergeHistograms, percentile, upperBound } from '../src/lib/server-monitoring/histogram.ts';
import { METRICS } from '../src/lib/server-monitoring/metrics.ts';
import { atCeiling, businessSplit, busiest, highestIndex, longestHigh, quietWindow, recurringPeaks, spikes, sustainedPeak, weekProfile } from '../src/lib/server-monitoring/peaks.ts';
import { MONITORING_RESOURCES, monitoringRightsFrom, rightForPath } from '../src/lib/server-monitoring/permissions.ts';
import { DEFAULT_SETTINGS, readSettings, settingsProblem } from '../src/lib/server-monitoring/settings.ts';
import { DAY_MS, HOUR_MS, SLOT_MS, dayKeyOf, floorDay, floorHour, hourKeyOf, hourOfDay, hourStartMs, hoursBetween, parseIst, resolveRange, toIstInput, weekdayOf } from '../src/lib/server-monitoring/time.ts';

const ist = (text) => Date.parse(`${text}+05:30`);
const metric = (key) => METRICS.find((spec) => spec.key === key);
const exp = { exponentialBuckets: { numFiniteBuckets: 20, growthFactor: 2, scale: 1 } };

/* ── time ── */
test('IST hours start at half past the UTC hour, and days at 18:30 UTC', () => {
  const t = Date.parse('2026-12-25T18:29:59Z');
  assert.equal(dayKeyOf(t), '2026-12-25');
  assert.equal(dayKeyOf(t + 1000), '2026-12-26');
  assert.equal(hourKeyOf(t), '2026-12-25T23');
  assert.equal(hourKeyOf(t + 1000), '2026-12-26T00');
  assert.equal(new Date(floorHour(Date.parse('2026-12-25T10:29:00Z'))).toISOString(), '2026-12-25T09:30:00.000Z');
  assert.equal(hourStartMs('2026-12-26T00'), Date.parse('2026-12-25T18:30:00Z'));
  assert.equal(floorDay(t), ist('2026-12-25T00:00:00'));
  assert.equal(hourOfDay(t + 1000), 0);
  assert.equal(weekdayOf(ist('2026-12-25T12:00:00')), 4, 'a Friday');
});

test('an IST day always has 24 hours, across a month and a leap day', () => {
  for (const day of ['2026-12-31', '2028-02-29', '2026-03-29']) assert.equal(hoursBetween(ist(`${day}T00:00:00`), ist(`${day}T00:00:00`) + DAY_MS).length, 24);
});

test('part of a day is compared with the same part of the day before', () => {
  const now = ist('2026-12-25T14:20:00');
  const range = resolveRange('today', now);
  assert.equal(range.from, ist('2026-12-25T00:00:00'));
  assert.equal(range.to, now);
  assert.deepEqual(range.previous, { from: ist('2026-12-24T00:00:00'), to: ist('2026-12-24T14:20:00') });
  assert.equal(range.grain, 'hour');
});

test('ranges: seven days, whole months and their predecessors', () => {
  const now = ist('2026-03-31T10:00:00');
  const week = resolveRange('7d', now);
  assert.equal(week.from, ist('2026-03-25T00:00:00'));
  assert.equal(week.previous.to, ist('2026-03-24T10:00:00'));
  const month = resolveRange('month', now);
  assert.equal(month.from, ist('2026-03-01T00:00:00'));
  assert.equal(month.previous.from, ist('2026-02-01T00:00:00'));
  assert.ok(month.previous.to <= month.from, 'a shorter month is not run past its end');
  const before = resolveRange('prevMonth', now);
  assert.deepEqual([before.from, before.to], [ist('2026-02-01T00:00:00'), ist('2026-03-01T00:00:00')]);
  assert.equal(resolveRange('90d', now).grain, 'day');
  assert.equal(resolveRange('1h', now).grain, 'slot');
});

test('a custom range is read as IST, put in order, kept out of the future and within 92 days', () => {
  const now = ist('2026-12-25T14:20:00');
  const range = resolveRange('custom', now, { from: '2026-12-24T09:00', to: '2026-12-23T08:00' });
  assert.deepEqual([range.from, range.to], [ist('2026-12-23T08:00:00'), ist('2026-12-24T09:00:00')]);
  assert.equal(resolveRange('custom', now, { from: '2026-12-25T09:00', to: '2027-01-05T09:00' }).to, now);
  assert.equal(resolveRange('custom', now, { from: '2020-01-01', to: '2026-12-25T10:00' }).from, ist('2026-12-25T10:00:00') - 92 * DAY_MS);
  assert.ok(resolveRange('custom', now, { from: 'nonsense', to: null }).from < now);
  assert.equal(parseIst(toIstInput(now)), now);
  assert.equal(parseIst('2026-13-45T99:99'), null);
});

/* ── histograms ── */
test('bucket bounds follow Google’s definitions', () => {
  assert.equal(upperBound({ t: 'exp', n: 3, growth: 2, scale: 1 }, 0), 1);
  assert.equal(upperBound({ t: 'exp', n: 3, growth: 2, scale: 1 }, 3), 8);
  assert.equal(upperBound({ t: 'exp', n: 3, growth: 2, scale: 1 }, 4), Infinity);
  assert.equal(upperBound({ t: 'lin', n: 4, width: 0.25, offset: 0 }, 2), 0.5);
  assert.equal(upperBound({ t: 'exact', bounds: [1, 5, 9] }, 1), 5);
  assert.equal(upperBound({ t: 'exact', bounds: [1, 5, 9] }, 3), Infinity);
});

test('merged counts give the percentile of all samples, not the mean of percentiles', () => {
  const linear = (counts, count, average) => fromGoogle({ count: String(count), mean: average, bucketOptions: { linearBuckets: { numFiniteBuckets: 100, width: 10, offset: 0 } }, bucketCounts: counts.map(String) });
  // 900 fast requests in one hour, 100 slow ones in the next.
  const fast = linear([0, 900], 900, 5);
  const slow = linear([...Array(91).fill(0), 100], 100, 905);
  const both = mergeHistograms(fast, slow);
  assert.equal(both.count, 1000);
  assert.equal(mean(both), (900 * 5 + 100 * 905) / 1000);
  assert.ok(percentile(both, 0.5) < 10);
  assert.ok(percentile(both, 0.95) >= 900 && percentile(both, 0.95) <= 910);
  const averaged = (percentile(fast, 0.95) + percentile(slow, 0.95)) / 2;
  assert.ok(averaged < 500, 'averaging would have said about half');
});

test('a percentile lies within one bucket of the true one', () => {
  const samples = Array.from({ length: 5000 }, (_, i) => ((i * 7919) % 5000) / 5);
  const bounds = Array.from({ length: 100 }, (_, i) => (i + 1) * 10);
  const counts = Array(101).fill(0);
  for (const value of samples) counts[bounds.findIndex((bound) => value < bound)] += 1;
  const h = fromGoogle({ count: '5000', mean: 499.9, bucketOptions: { explicitBuckets: { bounds } }, bucketCounts: counts.map(String) });
  const sorted = [...samples].sort((a, b) => a - b);
  for (const q of [0.5, 0.95, 0.99]) assert.ok(Math.abs(percentile(h, q) - sorted[Math.floor(q * 5000)]) <= 10, `P${q * 100}`);
});

test('different boundaries are never added together: count and mean stay, percentiles go', () => {
  const a = fromGoogle({ count: '10', mean: 3, bucketOptions: exp, bucketCounts: ['0', '10'] });
  const b = fromGoogle({ count: '30', mean: 7, bucketOptions: { linearBuckets: { numFiniteBuckets: 5, width: 5, offset: 0 } }, bucketCounts: ['0', '30'] });
  const both = mergeHistograms(a, b);
  assert.equal(isMixed(both), true);
  assert.equal(both.count, 40);
  assert.equal(mean(both), 6);
  assert.equal(percentile(both, 0.95), null);
  assert.equal(pointOf(0, { ...emptyCells(), hists: { latency: both } }).mixed, true);
});

test('merging changes neither side, and its order does not matter', () => {
  const a = fromGoogle({ count: '3', mean: 2, bucketOptions: exp, bucketCounts: ['1', '2'] });
  const b = fromGoogle({ count: '4', mean: 6, bucketOptions: exp, bucketCounts: ['0', '0', '0', '4'] });
  const before = JSON.stringify([a, b]);
  assert.deepEqual(mergeHistograms(a, b), mergeHistograms(b, a));
  assert.equal(JSON.stringify([a, b]), before);
});

test('no samples is no percentile; the overflow bucket answers with its lower bound', () => {
  assert.equal(percentile(fromGoogle({ count: '0' }), 0.95), null);
  assert.equal(percentile(null, 0.95), null);
  const over = fromGoogle({ count: '2', mean: 100, bucketOptions: { explicitBuckets: { bounds: [1, 10] } }, bucketCounts: ['0', '0', '2'] });
  assert.equal(percentile(over, 0.95), 10);
  assert.equal(highest(over), null);
});

/* ── aggregation ── */
const HOUR = ist('2026-12-25T10:00:00');
const minute = (i, value) => ({ end: HOUR + (i + 1) * 60_000, value });

test('points fall into the slot they started in, by status class, with the busiest minute', () => {
  const slots = new Map();
  const ok = Array.from({ length: 10 }, (_, i) => minute(i, 10));
  const bad = [minute(3, 50)];
  addSeries(slots, metric('requests'), ok, '2xx');
  addSeries(slots, metric('requests'), bad, '5xx');
  addMinutePeaks(slots, metric('requests'), [ok, bad]);
  assert.deepEqual([...slots.keys()], [HOUR, HOUR + SLOT_MS]);
  const point = pointOf(HOUR, mergeCells(slots.values()), 10);
  assert.equal(point.requests, 150);
  assert.equal(point.s2, 100);
  assert.equal(point.s5, 50);
  assert.equal(point.s4, 0);
  assert.equal(point.peakRpm, 60, 'both classes in the same minute');
  assert.equal(point.peakRpmAt, HOUR + 3 * 60_000);
  assert.equal(rateOf(point), 15);
  assert.equal(errorRate(point), 1 / 3);
});

test('missing is not zero, and zero is not missing', () => {
  const nothing = pointOf(HOUR, emptyCells());
  assert.equal(nothing.requests, null);
  assert.equal(nothing.coldStarts, null);
  assert.equal(errorRate(nothing), null);
  const slots = new Map();
  addSeries(slots, metric('instances'), [minute(0, 1)]);
  fillZeros(slots, 'run', new Set(['sent']));
  const idle = pointOf(HOUR, slots.get(HOUR));
  assert.equal(idle.requests, 0, 'the service was there and had no requests');
  assert.equal(idle.sent, null, 'bytes could not be read');
  assert.equal(idle.p95, null, 'no requests have no response time');
  assert.equal(errorRate(idle), null);
});

test('a metric that failed keeps what was stored before', () => {
  const before = { sums: { requests: { v: 7 } }, gauges: { instances: { max: 2, maxAt: 0, sum: 2, n: 1 } }, hists: {} };
  const next = { sums: { sent: { v: 9 } }, gauges: { instances: { max: 3, maxAt: 0, sum: 3, n: 1 } }, hists: {} };
  const kept = keepMissing(next, before, new Set(['requests']));
  assert.equal(kept.sums.requests.v, 7);
  assert.equal(kept.gauges.instances.max, 3);
});

test('cells survive being stored', () => {
  const slots = new Map();
  addSeries(slots, metric('requests'), [minute(0, 4)], '2xx');
  addSeries(slots, metric('latency'), [{ end: HOUR + SLOT_MS, value: { count: '4', mean: 12, bucketOptions: exp, bucketCounts: ['0', '1', '3'] } }]);
  addSeries(slots, metric('instances'), [minute(0, 2)]);
  const list = [slots.get(HOUR), null];
  const text = encodeCells(list);
  assert.deepEqual(pointOf(0, decodeCells(text)[0]), pointOf(0, list[0]));
  assert.equal(decodeCells(text)[1], null);
  assert.doesNotThrow(() => JSON.parse(text));
});

test('folding hours into a day equals folding its slots at once', () => {
  const slots = new Map();
  for (let i = 0; i < 24; i += 1) addSeries(slots, metric('latency'), [{ end: HOUR + (i + 1) * SLOT_MS, value: { count: String(i + 1), mean: i, bucketOptions: exp, bucketCounts: [...Array(i % 6).fill('0'), String(i + 1)] } }]);
  const list = [...slots.values()];
  const inSteps = mergeCells([mergeCells(list.slice(0, 12)), mergeCells(list.slice(12))]);
  assert.deepEqual(pointOf(0, inSteps), pointOf(0, mergeCells(list)));
});

test('points of different kinds lie over one another', () => {
  const run = { ...pointOf(1, emptyCells(), 60), requests: 5 };
  const database = { ...pointOf(1, emptyCells(), 55), reads: 9 };
  const both = overlay(1, [run, null, database]);
  assert.deepEqual([both.requests, both.reads, both.writes, both.minutes], [5, 9, null, 60]);
});

test('a change needs something to compare with', () => {
  assert.equal(change(150, 100), 0.5);
  assert.equal(change(5, 0), null);
  assert.equal(change(null, 5), null);
  assert.equal(change(0, 5), -1);
});

/* ── peaks ── */
const slot = (i, requests, rest = {}) => ({ t: HOUR + i * SLOT_MS, requests, s5: 0, cpu: null, memory: null, p95: null, instances: null, ...rest });

test('one isolated high sample is not a sustained peak', () => {
  const slots = [10, 10, 500, 10, 10, 10, 200, 210, 220, 10].map((value, i) => slot(i, value));
  const peak = sustainedPeak(slots, 'requests');
  assert.deepEqual([peak.from, peak.to, peak.value], [HOUR + 6 * SLOT_MS, HOUR + 9 * SLOT_MS, 210]);
});

test('a peak is not read across a gap', () => {
  const slots = [slot(0, 10), slot(1, 10), slot(2, 10), slot(3, 900), slot(4, null), slot(5, 900), slot(7, 900)];
  assert.equal(sustainedPeak(slots, 'requests').value, (10 + 10 + 900) / 3);
  assert.equal(sustainedPeak([slot(0, 5), slot(1, 5)], 'requests'), null, 'ten minutes are not fifteen');
  assert.equal(sustainedPeak([0, 0, 0, 0].map((value, i) => slot(i, value)), 'requests'), null, 'no load has no peak');
});

test('the longest high period forgives one low slot, not two, and no gap', () => {
  const run = (values) => longestHigh(values.map((value, i) => slot(i, value)), 'requests', 100);
  assert.equal(run([100, 120, 50, 130, 110, 10, 10]).to - run([100, 120, 50, 130, 110, 10, 10]).from, 5 * SLOT_MS);
  assert.equal(run([100, 120, 130, 50, 50, 100, 100, 100, 100]).from, HOUR + 5 * SLOT_MS);
  assert.equal(run([100, 100, null, 100, 100]), null);
  assert.equal(longestHigh([slot(0, 1)], 'requests', 0), null);
});

const fortnight = (load) => {
  const start = ist('2026-12-07T00:00:00'); // a Monday
  return Array.from({ length: 14 * 24 }, (_, i) => ({ t: start + i * HOUR_MS, requests: load(i % 24, Math.floor(i / 24) % 7) }));
};

test('the usual week: busiest hour, weekday, recurring peaks and the quiet window', () => {
  const hours = fortnight((hour, day) => (day === 6 ? 5 : hour === 11 ? 900 : hour === 15 ? 700 : hour >= 9 && hour < 18 ? 300 + day * 10 : hour === 3 || hour === 4 ? 1 : 20));
  const profile = weekProfile(hours);
  assert.equal(profile.days, 14);
  assert.equal(highestIndex(profile.byHour), 11);
  assert.equal(highestIndex(profile.byWeekday), 5, 'Saturday');
  assert.equal(profile.cells[6][11], 5);
  const recurring = recurringPeaks(hours);
  assert.deepEqual(recurring.slice(0, 2).map((peak) => peak.hour), [11, 15]);
  assert.equal(recurring[0].of, 14);
  assert.deepEqual([quietWindow(profile).hour, quietWindow(profile).length], [3, 2]);
  assert.equal(busiest(hours).requests, 900);
});

test('too few days are no pattern', () => {
  const hours = fortnight((hour) => hour + 1).slice(0, 3 * 24);
  assert.deepEqual(recurringPeaks(hours), []);
  assert.equal(quietWindow(weekProfile(hours)), null);
});

test('a quiet window may cross midnight', () => {
  assert.equal(quietWindow(weekProfile(fortnight((hour) => (hour === 23 || hour === 0 ? 1 : 50)))).hour, 23);
});

test('business hours are IST hours on the chosen days', () => {
  const split = businessSplit(fortnight((hour) => (hour >= 9 && hour < 19 ? 100 : 10)), { start: 9, end: 19, days: [0, 1, 2, 3, 4, 5] });
  assert.equal(split.inside, 100);
  assert.ok(split.outside < 40);
});

test('running at the instance limit is set beside latency and errors', () => {
  const slots = [slot(0, 100, { instances: 5, p95: 900, s5: 10 }), slot(1, 100, { instances: 5, p95: 1100, s5: 10 }), slot(2, 100, { instances: 2, p95: 200 }), slot(3, 100)];
  const ceiling = atCeiling(slots, 5);
  assert.deepEqual(ceiling, { minutes: 10, measured: 15, p95At: 1000, p95Other: 200, errorsAt: 0.1, errorsOther: 0 });
  assert.equal(atCeiling(slots, null), null, 'an unknown limit is not reached');
});

test('a spike stands out from the same hour on other days, not from the night before', () => {
  const usual = (t) => (hourOfDay(t) >= 9 && hourOfDay(t) < 19 ? 100 : 5);
  const from = HOUR + 8 * 24 * HOUR_MS;
  const rows = Array.from({ length: 10 * 24 }, (_, i) => ({ t: HOUR + i * HOUR_MS, value: usual(HOUR + i * HOUR_MS) }));
  assert.deepEqual(spikes(rows, from), [], 'an ordinary morning is no spike');
  const busy = rows.find((row) => row.t >= from && usual(row.t) === 100);
  busy.value = 500;
  rows.find((row) => row.t >= from && usual(row.t) === 5).value = 4;
  assert.deepEqual(spikes(rows, from), [{ t: busy.t, value: 500, usual: 100 }]);
  assert.deepEqual(spikes(rows.filter((row) => row.t >= from - 3 * 24 * HOUR_MS), from), [], 'three days are too few to know what is usual');
});

/* ── health ── */
const point = (rest) => ({ ...pointOf(0, emptyCells(), 15), ...rest });

test('health is the worst known signal, and unknown when nothing is known', () => {
  assert.equal(healthOf(null, 5, DEFAULT_SETTINGS).state, 'unknown');
  assert.equal(healthOf(point({ cpu: 0.2, memory: 0.3 }), 5, DEFAULT_SETTINGS).state, 'healthy');
  assert.equal(healthOf(point({ cpu: 0.75, memory: 0.3 }), 5, DEFAULT_SETTINGS).state, 'warning');
  assert.equal(healthOf(point({ cpu: 0.75, memory: 0.95 }), 5, DEFAULT_SETTINGS).state, 'critical');
  assert.equal(healthOf(point({ instances: 5 }), 5, DEFAULT_SETTINGS).state, 'critical');
  assert.equal(healthOf(point({ instances: 5 }), null, DEFAULT_SETTINGS).state, 'unknown');
});

test('a handful of requests is not judged on errors or response time', () => {
  const few = healthOf(point({ requests: 3, s5: 3, p95: 9000 }), 5, DEFAULT_SETTINGS);
  assert.equal(few.state, 'unknown');
  assert.equal(healthOf(point({ requests: 100, s5: 6, p95: 100 }), 5, DEFAULT_SETTINGS).state, 'critical');
});

test('overloaded, under-used, normal', () => {
  const flag = (cpu, memory, minutes) => loadFlag({ cpu, memory, minutes }, DEFAULT_SETTINGS.thresholds);
  assert.equal(flag(0.9, 0.2, 60), 'overloaded');
  assert.equal(flag(0.1, 0.1, 24 * 60), 'underused');
  assert.equal(flag(0.1, 0.1, 60), 'normal', 'one hour is no evidence');
  assert.equal(flag(null, 0.1, 6000), 'unknown');
});

test('scaling events are counted between neighbouring slots only', () => {
  const slots = [1, 3, 3, 2, null, 5].map((instances, i) => ({ t: i * SLOT_MS, instances }));
  assert.deepEqual(scalingEvents(slots), { ups: 1, downs: 1 });
  assert.equal(scalingEvents([{ t: 0, instances: null }]), null);
});

/* ── settings and rights ── */
test('settings of any age or shape come back whole', () => {
  assert.deepEqual(readSettings(undefined), DEFAULT_SETTINGS);
  const read = readSettings({ thresholds: { cpu: { warn: 95, critical: 50 }, memory: { warn: 60, critical: 80 } }, projects: [{ id: 'module-hub-uc7tw' }, { id: '../etc' }, { id: 'module-hub-uc7tw' }], refreshSeconds: 1, businessHours: { start: 20, end: 8 } });
  assert.deepEqual(read.thresholds.cpu, DEFAULT_SETTINGS.thresholds.cpu);
  assert.deepEqual(read.thresholds.memory, { warn: 60, critical: 80 });
  assert.deepEqual(read.projects, [{ id: 'module-hub-uc7tw', environment: 'Production' }]);
  assert.equal(read.refreshSeconds, 60);
  assert.deepEqual(read.businessHours, DEFAULT_SETTINGS.businessHours);
  assert.deepEqual(readSettings(read), read);
});

test('what cannot be saved is said, not quietly changed', () => {
  assert.equal(settingsProblem(DEFAULT_SETTINGS), null);
  assert.match(settingsProblem({ ...DEFAULT_SETTINGS, thresholds: { ...DEFAULT_SETTINGS.thresholds, cpu: { warn: 90, critical: 80 } } }), /CPU/);
  assert.match(settingsProblem({ ...DEFAULT_SETTINGS, projects: [{ id: 'Bad Project' }] }), /project ID/);
  assert.match(settingsProblem({ ...DEFAULT_SETTINGS, retention: { hourlyDays: 5, dailyDays: 800 } }), /hourly/);
  assert.match(settingsProblem(null), /Nothing/);
});

test('nobody has a right until it is given, and each screen has its own', () => {
  const none = monitoringRightsFrom(() => false);
  assert.ok(Object.values(none).every((value) => value === false));
  const network = monitoringRightsFrom((action, resource) => action === 'View' && resource === MONITORING_RESOURCES.network);
  assert.deepEqual([network.network, network.dashboard, network.infrastructure, network.settingsView, network.any], [true, false, false, false, true]);
  const manager = monitoringRightsFrom((action, resource) => action === 'Manage' && resource === MONITORING_RESOURCES.settings);
  assert.deepEqual([manager.settingsView, manager.settingsManage, manager.dashboard], [true, true, false]);
  assert.equal(rightForPath('/server-monitoring'), 'dashboard');
  assert.equal(rightForPath('/server-monitoring/peak-load'), 'peakLoad');
  assert.equal(rightForPath('/server-monitoring/nothing'), null, 'no such screen');
});

/* ── words ── */
test('a missing figure says so, and zero is written as zero', async () => {
  const f = await import('../src/lib/server-monitoring/format.ts');
  for (const name of ['count', 'rate', 'duration', 'percent', 'bytes', 'span', 'moment']) assert.equal(f[name](null), 'No data', name);
  assert.deepEqual([f.count(0), f.duration(0), f.percent(0), f.bytes(0), f.span(0)], ['0', '0 ms', '0%', '0 B', '0 min']);
  assert.deepEqual([f.count(1234567), f.duration(1234), f.percent(0.0042), f.bytes(1_500_000), f.span(85), f.span(1440)], ['12,34,567', '1.23 s', '0.42%', '1.5 MB', '1 h 25 min', '1 d']);
  assert.deepEqual([f.versus(0.124), f.versus(-0.5), f.versus(null), f.versus(0)], ['+12%', '−50%', '', '0%']);
  assert.equal(f.moment(ist('2026-12-25T14:05:00')), 'Fri, 25 Dec, 2:05 PM');
  assert.equal(f.period(ist('2026-12-25T23:00:00'), ist('2026-12-26T00:00:00')), '25 Dec, 11:00 PM – 12:00 AM');
  assert.equal(f.hoursName(23, 2), '11 PM – 1 AM');
  assert.equal(f.ago(0, 59_000), 'just now');
});

test('settings refuse what would be saved differently from how it was typed', () => {
  const problem = (change) => settingsProblem({ ...structuredClone(DEFAULT_SETTINGS), ...change });
  assert.match(problem({ thresholds: { ...DEFAULT_SETTINGS.thresholds, cpu: { warn: Number.NaN, critical: 90 } } }), /enter both levels/);
  assert.match(problem({ projects: [{ id: 'one-project', environment: 'Production' }, { id: 'one-project', environment: 'Test' }] }), /twice/);
  assert.match(problem({ projects: [{ id: 'one-project', environment: ' ' }] }), /environment/);
  assert.match(problem({ projects: [{ id: '', environment: 'Test' }] }), /Enter the project ID/);
  assert.equal(problem({ projects: [{ id: 'one-project', environment: 'Test' }] }), null);
});

test('an axis has even steps that reach past the highest figure', async () => {
  const { axisTicks } = await import('../src/lib/server-monitoring/format.ts');
  assert.deepEqual(axisTicks(36), [0, 10, 20, 30, 40]);
  assert.deepEqual(axisTicks(1), [0, 0.25, 0.5, 0.75, 1]);
  assert.deepEqual(axisTicks(5, true), [0, 2, 4, 6]);
  assert.deepEqual(axisTicks(1, true), [0, 1]);
  assert.deepEqual(axisTicks(0), [0, 1]);
});
