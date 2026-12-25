/** Collection, storage, screens and requests, against a made-up Google and an in-memory database. */
import assert from 'node:assert/strict';
import test, { beforeEach } from 'node:test';

import { FakeFirestore } from './helpers/fake-firestore.mjs';

process.env.FIREBASE_PROJECT_ID = 'test-project';
delete process.env.K_SERVICE;

const { runMonitoringJob, isMonitoringJob, MONITORING_JOBS } = await import('../src/lib/server-monitoring/server/jobs.ts');
const google = await import('../src/lib/server-monitoring/server/google.ts');
const store = await import('../src/lib/server-monitoring/server/store.ts');
const loader = await import('../src/lib/server-monitoring/server/loader.ts');
const views = await import('../src/lib/server-monitoring/server/views.ts');
const { serveMonitoring, MONITORING_ROUTES } = await import('../src/lib/server-monitoring/server/routes.ts');
const { MONITORING_RESOURCES } = await import('../src/lib/server-monitoring/permissions.ts');
const { METRICS } = await import('../src/lib/server-monitoring/metrics.ts');
const { DAY_MS, HOUR_MS, SLOT_MS, hourKeyOf, floorHour } = await import('../src/lib/server-monitoring/time.ts');
const { GoogleApiError } = google;

const ist = (text) => Date.parse(`${text}+05:30`);
const NOW = ist('2026-12-25T14:10:00');
const ID = 'test-project~run~us-central1~sel-live';
const DATABASE = 'test-project~firestore~nam5~_default_';

const linear = { linearBuckets: { numFiniteBuckets: 100, width: 10, offset: 0 } };
const fraction = { linearBuckets: { numFiniteBuckets: 20, width: 0.05, offset: 0 } };
const dist = (count, mean, options, bucket) => ({ count: String(count), mean, bucketOptions: options, bucketCounts: [...Array(bucket).fill('0'), String(count)] });

/** Google, holding one service and one database since `since`, with 10 requests a minute. */
class FakeGoogle {
  constructor(since = -Infinity) {
    this.since = since;
    this.calls = [];
    this.fail = () => null;
    this.requests = () => 10;
    this.log = [];
    this.logs = { entries: async (project, query) => { this.queries = [...(this.queries ?? []), query]; if (this.logError) throw this.logError; return { entries: this.log.filter((entry) => entry.when(query)).map(({ when, ...entry }) => entry), next: null }; } };
    this.traces = { spans: async () => null };
    this.metrics = { series: (project, spec, from, to) => this.series(project, spec, from, to) };
    this.resources = { service: async () => { this.configReads = (this.configReads ?? 0) + 1; if (this.configError) throw this.configError; return { url: 'https://x.run.app', ready: true, cpu: 1, memoryMiB: 512, minInstances: 1, maxInstances: 5, concurrency: 80, latestRevision: 'sel-live-7', updatedAt: NOW, revisions: [{ name: 'sel-live-7', createdAt: NOW - DAY_MS, ready: true }] }; } };
  }
  async series(project, spec, from, to) {
    this.calls.push({ key: spec.key, from, to });
    const error = this.fail(spec, from, to);
    if (error) throw error;
    if (spec.kind === 'uptime') return [];
    const labels = spec.kind === 'run' ? { 'resource.labels.service_name': 'sel-live', 'resource.labels.location': 'us-central1' } : { 'resource.labels.database_id': '(default)', 'resource.labels.location': 'nam5' };
    const step = spec.period * 1000;
    const points = [];
    for (let end = to; end - step >= Math.max(from, this.since); end -= step) {
      const value = { requests: this.requests(end - step), latency: dist(50, 105, linear, 11), cpu: dist(5, 0.22, fraction, 5), memory: dist(5, 0.42, fraction, 9), instances: 2, reads: 500, writes: 50, sent: 5000, received: 1000 }[spec.key];
      if (value !== undefined) points.push({ end, value });
    }
    return points.length ? [{ labels: { ...labels, ...(spec.by ? { [spec.by]: spec.key === 'requests' ? '2xx' : 'internet' } : {}) }, points }] : [];
  }
}

/** Transactions one after another, as Firestore would settle them. */
class QueuedFirestore extends FakeFirestore {
  constructor() { super(); this.tail = Promise.resolve(); }
  runTransaction(fn) { const run = this.tail.then(() => super.runTransaction(fn)); this.tail = run.catch(() => {}); return run; }
}

let fake;
let db;
const checkpoint = () => db.read('serverMonitoringCheckpoints', 'project~test-project');
const ids = (collection) => [...db._store.keys()].filter((path) => path.startsWith(`${collection}/`));
const ask = (view, text = 'range=today', now = NOW) => { views.forgetViews(); return views[view](new URLSearchParams(text), now); };

beforeEach(() => {
  db = globalThis.__db = new QueuedFirestore();
  globalThis.__logs = [];
  globalThis.__authenticate = undefined;
  process.env.NODE_ENV = 'test';
  fake = new FakeGoogle(NOW - 4 * DAY_MS);
  google.setProviders(fake);
  loader.forgetLive();
  views.forgetViews();
  store.forgetSettled();
});

/* ── collection ── */
test('the first run collects the last day, then goes back to where the history starts', async () => {
  const result = await runMonitoringJob('hourly-summary', NOW);
  assert.equal(result.failed, false);
  const saved = checkpoint();
  assert.equal(saved.forwardTo, ist('2026-12-25T14:00:00'));
  assert.equal(saved.backfillDone, true);
  assert.equal(saved.dataFrom, floorHour(NOW - 4 * DAY_MS));
  assert.equal(saved.lastSuccessAt, NOW);
  const day = db.read('serverMonitoringDaily', `${ID}~2026-12-24`);
  assert.equal(day.hoursMeasured, 24);
  const [record] = await store.readDays([ID], ['2026-12-24']);
  assert.equal(record.total.sums.requests.v, 10 * 60 * 24);
  assert.equal(record.slots.length, 288);
  assert.equal(db.read('serverMonitoringResources', ID).config.maxInstances, 5);
});

test('running again changes no figure and adds no document', async () => {
  await runMonitoringJob('hourly-summary', NOW);
  const before = ids('serverMonitoringHourly').map((path) => [path, db._store.get(path).slots]);
  await runMonitoringJob('hourly-summary', NOW);
  await runMonitoringJob('daily-summary', NOW);
  assert.deepEqual(ids('serverMonitoringHourly').map((path) => [path, db._store.get(path).slots]), before);
});

test('two collectors at once: one works, the other stands back', async () => {
  const results = await Promise.all([runMonitoringJob('hourly-summary', NOW), runMonitoringJob('hourly-summary', NOW), runMonitoringJob('daily-summary', NOW)]);
  assert.equal(results.filter((result) => result.skipped).length, 2);
  assert.equal(results.filter((result) => result.failed).length, 0);
  assert.equal((await runMonitoringJob('hourly-summary', NOW)).skipped, undefined, 'the lease is given back');
});

test('hours missed while the schedule stood still are fetched', async () => {
  await runMonitoringJob('hourly-summary', NOW);
  const later = NOW + 2 * DAY_MS + 3 * HOUR_MS;
  await runMonitoringJob('hourly-summary', later);
  assert.equal(checkpoint().forwardTo, floorHour(later));
  for (let hour = floorHour(NOW); hour < floorHour(later); hour += HOUR_MS) assert.ok(db.read('serverMonitoringHourly', `${ID}~${hourKeyOf(hour)}`), hourKeyOf(hour));
  assert.equal(db.read('serverMonitoringDaily', `${ID}~2026-12-26`).hoursMeasured, 24);
});

test('figures Google received late replace the first ones', async () => {
  fake.requests = (t) => (t >= ist('2026-12-25T13:00:00') ? 1 : 10);
  await runMonitoringJob('hourly-summary', NOW);
  const read = async () => { store.forgetSettled(); const [hour] = await store.readHours([ID], [ist('2026-12-25T13:00:00')]); return hour.slots.reduce((sum, cells) => sum + cells.sums.requests.v, 0); };
  assert.equal(await read(), 60);
  fake.requests = () => 10;
  await runMonitoringJob('hourly-summary', NOW + HOUR_MS);
  assert.equal(await read(), 600);
});

test('a used-up quota stops the checkpoint, keeps the rest and recovers', async () => {
  await runMonitoringJob('hourly-summary', NOW);
  const before = checkpoint().forwardTo;
  fake.fail = (spec) => (spec.key === 'latency' ? new GoogleApiError('quota', 'The Cloud Monitoring API quota is used up for the moment.') : null);
  const result = await runMonitoringJob('hourly-summary', NOW + HOUR_MS);
  assert.equal(result.failed, true);
  assert.equal(checkpoint().forwardTo, before, 'the hour will be asked again');
  assert.match(checkpoint().lastError, /quota/);
  const [kept] = await store.readHours([ID], [ist('2026-12-25T13:00:00')]);
  assert.equal(kept.slots[0].hists.latency.count, 50, 'an earlier response time is not lost');
  const [partial] = await store.readHours([ID], [ist('2026-12-25T14:00:00')]);
  assert.equal(partial.slots[0].sums.requests.v, 50);
  assert.equal(partial.slots[0].hists.latency, undefined, 'not zero: missing');
  fake.fail = () => null;
  await runMonitoringJob('hourly-summary', NOW + HOUR_MS);
  assert.equal(checkpoint().lastError, null);
  assert.equal((await store.readHours([ID], [ist('2026-12-25T14:00:00')]))[0].slots[0].hists.latency.count, 50);
});

test('a metric a project does not have does not hold collection up', async () => {
  fake.fail = (spec) => (spec.key === 'startups' ? new GoogleApiError('unsupported', 'x') : null);
  assert.equal((await runMonitoringJob('hourly-summary', NOW)).failed, false);
});

test('without permission nothing is stored, and Google is not asked sixteen times', async () => {
  fake.fail = () => new GoogleApiError('permission', 'This server\'s identity may not read the Cloud Monitoring API.');
  const result = await runMonitoringJob('hourly-summary', NOW);
  assert.equal(result.failed, true);
  assert.equal(ids('serverMonitoringHourly').length, 0);
  assert.equal(checkpoint().lastSuccessAt, null);
  assert.ok(fake.calls.length < METRICS.length);
});

test('old summaries go, newer ones stay', async () => {
  await runMonitoringJob('hourly-summary', NOW);
  const later = NOW + 102 * DAY_MS;
  const result = await runMonitoringJob('cleanup', later);
  assert.ok(result.hourly > 0);
  assert.equal(result.daily, 0);
  assert.equal(ids('serverMonitoringHourly').every((path) => db._store.get(path).startMs >= later - 101 * DAY_MS), true);
  assert.ok(ids('serverMonitoringDaily').length > 0);
});

test('a configuration that cannot be read keeps the last one and says why', async () => {
  await runMonitoringJob('hourly-summary', NOW);
  fake.configError = new GoogleApiError('permission', 'May not read.');
  assert.equal((await runMonitoringJob('resource-sync', NOW)).failed, true);
  const resource = db.read('serverMonitoringResources', ID);
  assert.equal(resource.configError, 'May not read.');
  assert.equal(resource.config.maxInstances, 5);
});

test('a development server never collects', async () => {
  process.env.NODE_ENV = 'development';
  const result = await runMonitoringJob('hourly-summary', NOW);
  assert.ok(result.skipped);
  assert.equal(db._store.size, 0);
});

/* ── Google ── */
const reply = (status, body = {}, headers = {}) => new Response(JSON.stringify(body), { status, headers });
const call = (answers) => {
  const pauses = [];
  let asked = 0;
  return { pauses, count: () => asked, run: () => google.googleGet('https://monitoring.googleapis.com/x', { getToken: async () => 'secret-token', pause: async (ms) => pauses.push(ms), fetcher: async () => { const answer = answers[Math.min(asked, answers.length - 1)]; asked += 1; if (answer instanceof Error) throw answer; return answer.clone(); } }) };
};

test('passing failures are tried again with growing waits, others are not', async () => {
  const flaky = call([reply(503), reply(429), reply(200, { ok: 1 })]);
  assert.deepEqual(await flaky.run(), { ok: 1 });
  assert.equal(flaky.pauses.length, 2);
  assert.ok(flaky.pauses[0] >= 250 && flaky.pauses[0] < 750 && flaky.pauses[1] >= 500);
  const patient = call([reply(429, {}, { 'retry-after': '7' }), reply(200)]);
  await patient.run();
  assert.equal(patient.pauses[0], 7000);
  const quota = call([reply(429)]);
  await assert.rejects(quota.run(), { kind: 'quota' });
  assert.equal(quota.count(), 4);
  const refused = call([reply(403, { error: { message: 'token secret-token project 123' } })]);
  await assert.rejects(refused.run(), (error) => error.kind === 'permission' && !error.message.includes('secret-token'));
  assert.equal(refused.count(), 1);
  await assert.rejects(call([reply(403, { error: { details: [{ reason: 'SERVICE_DISABLED' }] } })]).run(), { kind: 'disabled' });
  await assert.rejects(call([new Error('socket')]).run(), { kind: 'network' });
});

test('a query names its metric, resource, period and groups', () => {
  const url = new URL(google.timeSeriesUrl('p', METRICS[0], NOW - HOUR_MS, NOW));
  assert.equal(url.searchParams.get('filter'), 'metric.type = "run.googleapis.com/request_count" AND resource.type = "cloud_run_revision"');
  assert.equal(url.searchParams.get('aggregation.alignmentPeriod'), '60s');
  assert.deepEqual(url.searchParams.getAll('aggregation.groupByFields'), ['resource.labels.service_name', 'resource.labels.location', 'metric.labels.response_code_class']);
});

test('CPU and memory limits are read in Google’s notations', () => {
  assert.deepEqual(['1000m', '2', '500m', undefined, 'x'].map(google.parseCpu), [1, 2, 0.5, null, null]);
  assert.deepEqual(['512Mi', '1Gi', '1G', undefined, 'much'].map(google.parseMemory), [512, 1024, 954, null, null]);
});

/* ── screens ── */
test('the dashboard joins stored hours and the running one', async () => {
  await runMonitoringJob('hourly-summary', NOW);
  const view = await ask('dashboard');
  assert.equal(view.meta.service, ID);
  assert.equal(view.meta.live.state, 'ok');
  // 14 whole hours, and five minutes of the running one that Google has settled.
  assert.equal(view.total.requests, 14 * 600 + 50);
  assert.equal(view.rows.length, 15);
  assert.equal(view.rows[14].minutes, 5);
  assert.equal(view.total.reads, (14 * 12 + 1) * 500);
  assert.equal(view.previous.requests, 14 * 600 + 100, 'the same hours of yesterday');
  assert.equal(view.recent.requests, 150);
  assert.ok(view.total.p95 > 100 && view.total.p95 <= 110);
  assert.equal(view.health.state, 'healthy');
  assert.equal(view.hasUptime, false);
  assert.equal(view.total.uptime, null);
  assert.equal(view.meta.completeness, 1);
});

test('a range by days reads the days, and equals the hours', async () => {
  await runMonitoringJob('hourly-summary', NOW);
  const view = await ask('dashboard', 'range=30d');
  assert.equal(view.meta.range.grain, 'day');
  const measured = view.rows.filter((row) => row.requests !== null);
  assert.equal(measured.length, 5);
  assert.equal(measured.reduce((sum, row) => sum + row.requests, 0), view.total.requests);
  assert.equal(view.rows[0].requests, null, 'before the history starts there is no data, not zero');
  assert.equal(view.total.requests, ((NOW - 4 * DAY_MS - floorHour(NOW - 4 * DAY_MS)) / 60_000 === 10 ? 4 * 24 * 60 - 10 + 5 : 0) * 10);
});

test('a period before that was only partly measured is not compared with', async () => {
  await runMonitoringJob('hourly-summary', NOW);
  assert.equal((await ask('dashboard', 'range=yesterday')).previous.requests, 24 * 600);
  const week = await ask('dashboard', 'range=7d');
  assert.ok(week.total.requests > 0);
  assert.equal(week.previous.requests, null);
});

test('with Google out of reach the stored hours still show, and the rest is said', async () => {
  await runMonitoringJob('hourly-summary', NOW);
  loader.forgetLive();
  fake.fail = () => new GoogleApiError('quota', 'The Cloud Monitoring API quota is used up for the moment.');
  const view = await ask('dashboard');
  assert.equal(view.meta.live.state, 'error');
  assert.match(view.meta.live.message, /quota/);
  assert.equal(view.recent, null);
  assert.equal(view.health.state, 'unknown');
  assert.equal(view.total.requests, 14 * 600);
  assert.equal(view.rows[14].requests, null);
});

test('with nothing connected every figure is missing, none is zero', async () => {
  fake.fail = () => new GoogleApiError('notConnected', 'no identity');
  for (const name of ['dashboard', 'peakLoad', 'network']) {
    const view = await ask(name);
    assert.equal(view.meta.live.state, 'off');
    for (const [key, value] of Object.entries(view.total)) if (!['t', 'minutes', 'mixed'].includes(key)) assert.equal(value, null, `${name} ${key}`);
  }
  assert.deepEqual((await ask('infrastructure')).rows, []);
});

test('people asking the same thing at once share one reading of Google', async () => {
  const query = new URLSearchParams('range=1h');
  const [a, b] = await Promise.all([views.dashboard(query, NOW), views.dashboard(query, NOW), views.network(query, NOW), views.peakLoad(query, NOW)]);
  assert.equal(a, b);
  assert.equal(fake.calls.length, METRICS.length);
});

test('load: the peak hour, the limit and the configuration', async () => {
  fake.requests = (t) => (t >= ist('2026-12-25T11:00:00') && t < ist('2026-12-25T12:00:00') ? 100 : 10);
  await runMonitoringJob('hourly-summary', NOW);
  const view = await ask('peakLoad');
  assert.deepEqual(view.busiestHour, { t: ist('2026-12-25T11:00:00'), requests: 6000 });
  assert.equal(view.sustained.requests.value, 500);
  assert.equal(view.longestHigh.period.to - view.longestHigh.period.from, HOUR_MS);
  assert.equal(view.busiestWeekday, null, 'one day is no week');
  assert.equal(view.ceiling.minutes, 0);
});

test('infrastructure lists what was found, with its configuration', async () => {
  await runMonitoringJob('hourly-summary', NOW);
  const view = await ask('infrastructure');
  assert.deepEqual(view.rows.map((row) => row.resource.id), [ID, DATABASE]);
  assert.equal(view.rows[0].resource.config.memoryMiB, 512);
  assert.equal(view.rows[0].total.instances, 2);
  assert.equal(view.rows[1].total.reads, (14 * 12 + 1) * 500);
  assert.equal(view.rows[1].total.requests, null);
  const detail = await ask('resourceDetail', `range=today&resource=${encodeURIComponent(ID)}`);
  assert.equal(detail.rows.length, 15);
  assert.equal(await ask('resourceDetail', 'resource=unknown'), null);
});

/* ── requests ── */
const signIn = (permissions) => { globalThis.__authenticate = async () => ({ userId: 'u1', userName: 'Tester', userEmail: null, access: permissions }); };
const request = (method, section, body) => serveMonitoring(new Request(`https://app/api/server-monitoring/${section}?range=today`, { method, ...(body ? { body: JSON.stringify(body) } : {}) }), { params: Promise.resolve({ section }) });

test('every section refuses somebody without its own right', async () => {
  signIn({});
  for (const name of Object.keys(MONITORING_ROUTES)) {
    const [method, section] = name.split(' ');
    assert.equal((await request(method, section, method === 'PUT' ? {} : undefined)).status, 403, name);
  }
  assert.equal(fake.calls.length, 0, 'Google is not asked for somebody who may not see the answer');
  assert.equal((await request('GET', 'nothing')).status, 404);
});

test('a right opens its own section and no other', async () => {
  signIn({ [MONITORING_RESOURCES.network]: ['View'] });
  const answer = await request('GET', 'network');
  assert.equal(answer.status, 200);
  assert.equal((await request('GET', 'dashboard')).status, 403);
  assert.equal((await request('GET', 'settings')).status, 403);
});

test('settings: viewing is not changing, a change is checked, stored and logged', async () => {
  const { DEFAULT_SETTINGS } = await import('../src/lib/server-monitoring/settings.ts');
  const next = { ...DEFAULT_SETTINGS, minRequests: 80 };
  signIn({ [MONITORING_RESOURCES.settings]: ['View'] });
  assert.equal((await (await request('GET', 'settings')).json()).canManage, false);
  assert.equal((await request('PUT', 'settings', next)).status, 403);
  signIn({ [MONITORING_RESOURCES.settings]: ['Manage'] });
  assert.equal((await request('PUT', 'settings', { ...next, refreshSeconds: 1 })).status, 400);
  assert.equal(globalThis.__logs.length, 0);
  assert.equal((await request('PUT', 'settings', next)).status, 200);
  assert.equal((await store.loadSettings()).minRequests, 80);
  assert.deepEqual(globalThis.__logs[0].details.changes, { minRequests: { from: 50, to: 80 } });
  await request('PUT', 'settings', next);
  assert.equal(globalThis.__logs.length, 1, 'saving the same again is no change');
});

test('the connection check names what is missing and shows no secret', async () => {
  signIn({ [MONITORING_RESOURCES.settings]: ['View'] });
  process.env.CRON_SECRET = 'very-secret-value';
  fake.fail = () => new GoogleApiError('permission', 'May not read.');
  const text = await (await request('GET', 'connection')).text();
  delete process.env.CRON_SECRET;
  assert.ok(!text.includes('very-secret-value'));
  const checks = Object.fromEntries(JSON.parse(text).checks.map((check) => [check.key, check]));
  assert.equal(checks.monitoring.state, 'failed');
  assert.match(checks.monitoring.fix, /roles\/monitoring.viewer/);
  assert.equal(checks.secret.state, 'ok');
});

test('somebody not signed in is refused before anything else', async () => {
  const { AccessDeniedError } = await import('@/lib/access-control-server');
  globalThis.__authenticate = async () => { throw new AccessDeniedError('Sign in.', 401); };
  assert.equal((await request('GET', 'dashboard')).status, 401);
  assert.equal((await request('GET', 'nothing')).status, 401);
});

test('only the listed jobs exist', () => {
  assert.deepEqual(Object.keys(MONITORING_JOBS), ['hourly-summary', 'daily-summary', 'cleanup', 'alerts', 'daily-report', 'resource-sync']);
  for (const name of ['reports', 'constructor', '__proto__', '', 'hourly']) assert.equal(isMonitoringJob(name), false, name);
});

test('the scheduler route is closed without the secret', async () => {
  const { GET } = await import('../src/app/api/server-monitoring/cron/[job]/route.ts');
  const ring = (job, secret) => GET(new Request('https://app/x', { headers: secret ? { authorization: `Bearer ${secret}` } : {} }), { params: Promise.resolve({ job }) });
  delete process.env.CRON_SECRET;
  assert.equal((await ring('hourly-summary', 'anything')).status, 503);
  process.env.CRON_SECRET = 'right';
  assert.equal((await ring('hourly-summary')).status, 401);
  assert.equal((await ring('hourly-summary', 'wrong')).status, 401);
  assert.equal(db._store.size, 0);
  assert.equal((await ring('drop-everything', 'right')).status, 404);
  assert.equal((await ring('cleanup', 'right')).status, 200);
  delete process.env.CRON_SECRET;
});
