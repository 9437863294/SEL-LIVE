/** Phase 3: alerts, incidents, reports, cost, uptime, jobs and the rest. Against a made-up Google and an in-memory database. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test, { beforeEach } from 'node:test';

import { FakeFirestore } from './helpers/fake-firestore.mjs';

process.env.FIREBASE_PROJECT_ID = 'test-project';
delete process.env.K_SERVICE;
delete process.env.CRON_SECRET;

const L = '../src/lib/server-monitoring/';
const { runMonitoringJob } = await import(`${L}server/jobs.ts`);
const google = await import(`${L}server/google.ts`);
const { serveMonitoring } = await import(`${L}server/routes.ts`);
const { setKnownRoutes } = await import(`${L}server/known-routes.ts`);
const { forgetApp } = await import(`${L}server/app-store.ts`);
const { forgetAppLive } = await import(`${L}server/app-loader.ts`);
const { forgetAppViews } = await import(`${L}server/app-views.ts`);
const { forgetOps } = await import(`${L}server/ops-views.ts`);
const { forgetLive } = await import(`${L}server/loader.ts`);
const { forgetViews } = await import(`${L}server/views.ts`);
const { forgetSettled } = await import(`${L}server/store.ts`);
const { settle, sendWaiting } = await import(`${L}server/alert-engine.ts`);
const { hookProblem, setResolver } = await import(`${L}server/notify.ts`);
const { securityEvent } = await import(`${L}server/ops-sync.ts`);
const { watchReads, startInstrumentation, flush } = await import(`${L}server/instrument.ts`);
const { parseCron, runsBetween, nextRun, firstMissed } = await import(`${L}ops/cron.ts`);
const { judge, DEFAULT_RULES } = await import(`${L}ops/alerts.ts`);
const { readOps, opsProblem, ruleFor, DEFAULT_OPS } = await import(`${L}ops/settings.ts`);
const { outagesOf, objectiveOf } = await import(`${L}ops/uptime.ts`);
const { monthEnd, totalOf, BILLING_TABLE } = await import(`${L}ops/cost.ts`);
const { oddDays, trendOf } = await import(`${L}ops/series.ts`);
const { slips } = await import(`${L}ops/compare.ts`);
const { simulate } = await import(`${L}ops/capacity.ts`);
const { classify } = await import(`${L}ops/security.ts`);
const { duePeriod } = await import(`${L}ops/reports.ts`);
const { readPreferences, WIDGET_KEYS } = await import(`${L}ops/views.ts`);
const { readSettings, DEFAULT_SETTINGS } = await import(`${L}settings.ts`);
const { MONITORING_RESOURCES: R, MONITORING_MODULE } = await import(`${L}permissions.ts`);
const { HOUR_MS, DAY_MS, MINUTE_MS, SLOT_MS } = await import(`${L}time.ts`);

const ist = (text) => Date.parse(`${text}+05:30`);
const NOW = ist('2026-12-25T14:20:00');
const RUN = 'test-project~run~us-central1~sel-live';
const REQUESTS = 'projects/test-project/logs/run.googleapis.com%2Frequests';
const asha = { id: 'u1', name: 'Asha Sample' };
const lin = { linearBuckets: { numFiniteBuckets: 200, width: 0.01, offset: 0 } };
const ms = { linearBuckets: { numFiniteBuckets: 200, width: 100, offset: 0 } };
const dist = (count, mean, options, bucket) => ({ count: String(count), mean, bucketOptions: options, bucketCounts: [...Array(bucket).fill('0'), String(count)] });

class QueuedFirestore extends FakeFirestore {
  constructor() { super(); this.tail = Promise.resolve(); }
  runTransaction(fn) { const run = this.tail.then(() => super.runTransaction(fn)); this.tail = run.catch(() => {}); return run; }
}
/** A steady service: 20 requests a minute, answered in half a second, using a fifth of its CPU. */
class FakeGoogle {
  constructor() {
    this.since = NOW - 20 * DAY_MS;
    this.cpu = () => 0.2; this.latency = () => 500; this.reads = () => 500; this.passed = () => 1;
    this.log = []; this.jobs = []; this.builds = []; this.rows = []; this.queries = []; this.error = null;
    this.config = { url: null, ready: true, cpu: 1, memoryMiB: 512, minInstances: 1, maxInstances: 5, concurrency: 80, latestRevision: 'sel-live-build-2', traffic: { 'sel-live-build-2': 100 }, updatedAt: NOW, revisions: [{ name: 'sel-live-build-2', createdAt: NOW - 2 * DAY_MS, ready: true }, { name: 'sel-live-build-1', createdAt: NOW - 9 * DAY_MS, ready: true }] };
    this.metrics = { series: async (project, spec, from, to) => {
      if (this.error) throw this.error;
      const labels = spec.kind === 'run' ? { 'resource.labels.service_name': 'sel-live', 'resource.labels.location': 'us-central1' } : spec.kind === 'firestore' ? { 'resource.labels.database_id': '(default)', 'resource.labels.location': 'nam5' } : { 'metric.labels.check_id': 'site', 'resource.labels.host': 'seltech.example' };
      const step = spec.period * 1000; const points = [];
      for (let end = to; end - step >= Math.max(from, this.since); end -= step) {
        const t = end - step;
        const value = { requests: 20, latency: dist(100, this.latency(t), ms, Math.floor(this.latency(t) / 100) + 1), cpu: dist(5, this.cpu(t), lin, Math.floor(this.cpu(t) * 100) + 1), memory: dist(5, 0.4, lin, 41), instances: 2, reads: this.reads(t), writes: 50, sent: 5000, received: 1000, uptime: this.passed(t) }[spec.key];
        if (value !== undefined && value !== null) points.push({ end, value });
      }
      return points.length ? [{ labels: { ...labels, ...(spec.by ? { [spec.by]: spec.key === 'requests' ? '2xx' : 'internet' } : {}) }, points }] : [];
    } };
    this.resources = { service: async () => this.config };
    this.traces = { spans: async () => null };
    this.logs = { entries: async (project, { filter }) => {
      const from = /timestamp>="([^"]+)"/.exec(filter)?.[1] ?? ''; const to = /timestamp<"([^"]+)"/.exec(filter)?.[1] ?? '~';
      const audit = filter.includes('cloudaudit'); const requests = filter.includes(`logName="${REQUESTS}"`) && !filter.startsWith('(');
      return { entries: this.log.filter((entry) => entry.timestamp >= from && entry.timestamp < to && (audit ? entry.protoPayload : requests ? entry.httpRequest : entry.jsonPayload)).sort((a, b) => a.timestamp.localeCompare(b.timestamp)), next: null };
    } };
    this.operations = { jobs: async () => this.jobs, builds: async () => this.builds, backups: async () => ({ schedules: [{ every: 'Daily', keepDays: 7 }], newest: NOW - DAY_MS, count: 3 }), query: async (project, sql, values, maxBytes) => { this.queries.push({ sql, values, maxBytes }); if (this.queryError) throw this.queryError; return { rows: this.rows, bytes: 1 }; } };
  }
}
const resource = { type: 'cloud_run_revision', labels: { service_name: 'sel-live', location: 'us-central1', revision_name: 'sel-live-build-2' } };
let serial = 0;
const request = (at, path, status = 200, latency = 0.5, agent = 'Mozilla') => ({ insertId: `r${++serial}`, logName: REQUESTS, timestamp: new Date(at).toISOString(), trace: `projects/test-project/traces/${String(serial).padStart(32, '0')}`, resource, httpRequest: { requestMethod: 'GET', requestUrl: `https://x${path}`, status, latency: `${latency}s`, responseSize: '10', userAgent: agent } });
const audited = (at, methodName, more = {}) => ({ insertId: `a${++serial}`, timestamp: new Date(at).toISOString(), protoPayload: { methodName, serviceName: 'cloudresourcemanager.googleapis.com', resourceName: 'projects/test-project', authenticationInfo: { principalEmail: 'asha@x.co' }, ...more } });

let fake;
let db;
const forget = () => { forgetApp(); forgetAppLive(); forgetAppViews(); forgetOps(); forgetLive(); forgetViews(); forgetSettled(); };
const ALL = { [MONITORING_MODULE]: ['View Module', 'View Sensitive'], ...Object.fromEntries(Object.values(R).map((name) => [name, ['View', 'Manage', 'Export', 'Acknowledge']])) };
const signIn = (access, userId = 'admin') => { globalThis.__authenticate = async () => ({ userId, userName: 'Admin Sample', userEmail: null, access }); };
const at = async (now, work) => { const real = Date.now; Date.now = () => now; try { forget(); return await work(); } finally { Date.now = real; } };
const call = (method, section, query = '', body, now = NOW) => at(now, async () => { const response = await serveMonitoring(new Request(`https://x/api/server-monitoring/${section}?${query}`, { method, ...(body ? { body: JSON.stringify(body) } : {}) }), { params: Promise.resolve({ section }) }); return { status: response.status, body: await response.json() }; });
const get = (section, query, now) => call('GET', section, query, undefined, now);
const run = (job, now = NOW) => at(now, () => runMonitoringJob(job, now));
const set = (ops) => db._store.set('serverMonitoringSettings/main', { ops: { ...DEFAULT_OPS, ...ops, alerts: { ...DEFAULT_OPS.alerts, recipients: [asha], ...(ops.alerts ?? {}) } } });
const alerts = () => [...db._store].filter(([path, data]) => path.startsWith('serverMonitoringAlerts/') && data.openedAt).map(([, data]) => data);

beforeEach(() => {
  db = globalThis.__db = new QueuedFirestore();
  globalThis.__mailFails = false;
  globalThis.__logs = []; globalThis.__notices = []; globalThis.__emails = [];
  fake = new FakeGoogle();
  google.setProviders(fake);
  setKnownRoutes(['/', '/expenses', '/api/hr/sla', '/api/fleet/cron/[job]', '/api/hr/list']);
  setResolver(async () => true);
  db._store.set('users/u1', { name: 'Asha Sample', email: 'asha@x.co', status: 'Active' });
  globalThis.__authenticateUser = async (id) => ({ userId: id, userName: 'Asha Sample', userEmail: 'asha@x.co', access: ALL });
  signIn(ALL);
  forget();
});

/* ── schedules ── */
test('a schedule is read as cron reads it, in India time', () => {
  const day = [ist('2026-12-25T00:00:00'), ist('2026-12-26T00:00:00')];
  assert.equal(runsBetween('*/15 * * * *', 'Asia/Kolkata', ...day).length, 96);
  assert.deepEqual(runsBetween('30 0 * * *', 'Asia/Kolkata', ...day), [ist('2026-12-25T00:30:00')]);
  assert.deepEqual(runsBetween('30 0 * * *', 'Etc/UTC', ...day), [ist('2026-12-25T06:00:00')]);
  assert.equal(nextRun('0 6 1 * *', 'Asia/Kolkata', NOW), ist('2027-01-01T06:00:00'));
  assert.equal(nextRun('0 0 13 * 5', 'Asia/Kolkata', NOW), ist('2027-01-01T00:00:00'), 'a day of the month or a weekday');
  for (const bad of ['', '* * * *', '60 * * * *', 'a * * * *', '5-1 * * * *', '*/0 * * * *']) assert.equal(parseCron(bad), null, bad);
  assert.equal(runsBetween('* * * * *', 'Mars/Base', ...day), null);
});
test('the list of jobs is the one in the scheduler script and the routes', async () => {
  const { build, TARGET } = await import('../scripts/server-monitoring-jobs.mjs');
  assert.equal(readFileSync(TARGET, 'utf8').replaceAll('\r\n', '\n'), build().replaceAll('\r\n', '\n'), 'run: npm run server-monitoring:jobs');
});

/* ── sums ── */
test('odd days, trends and a month to its end', () => {
  const days = Array.from({ length: 20 }, (_, i) => ({ t: i * DAY_MS, value: i === 15 ? 400 : 100 }));
  assert.deepEqual(oddDays(days).map((day) => [day.t / DAY_MS, day.usual]), [[15, 100]]);
  assert.ok(Math.abs(trendOf(days).slope) < 0.01, 'one odd day does not bend the line');
  const trend = trendOf(Array.from({ length: 30 }, (_, i) => ({ t: i * DAY_MS, value: 100 + 2 * i })));
  assert.deepEqual([Math.round(trend.slope * 100) / 100, Math.round(trend.level), trend.fit > 0.99], [2, 158, true]);
  assert.equal(trendOf(days.slice(0, 10)), null, 'ten days are no trend');
  const month = Array.from({ length: 12 }, (_, i) => ({ day: `2026-12-${String(i + 1).padStart(2, '0')}`, services: { 'Cloud Run': 12 }, credits: -2, projects: {} }));
  assert.equal(totalOf(month), 120);
  assert.deepEqual(monthEnd('2026-12', month, '2026-12-12'), { value: 310, from: 7 });
  assert.equal(monthEnd('2026-12', month.slice(0, 3), '2026-12-03'), null);
});
test('an outage is what half the checks missed, without a break', () => {
  const slots = [1, 0.4, 0, 1, 0.8, null, 0, 0].map((passed, i) => ({ t: i * SLOT_MS, passed }));
  assert.deepEqual(outagesOf(slots), [{ from: SLOT_MS, to: 3 * SLOT_MS, worst: 0, open: false }, { from: 6 * SLOT_MS, to: 8 * SLOT_MS, worst: 0, open: true }]);
  const objective = objectiveOf(99.5, 0.99, 10_000);
  assert.deepEqual([Math.round(objective.allowed), Math.round(objective.used), objective.kept], [50, 100, false]);
  assert.equal(objectiveOf(99.5, null, 0).kept, null, 'without checks nothing was kept and nothing missed');
});
test('before and after a deployment: only what can be felt, on enough requests', () => {
  const side = (more) => ({ from: 0, to: 1, requests: 1000, errors: 5, avg: 300, p95: 1000, p99: 2000, cpu: 0.3, memory: 0.5, database: 5000, instances: 2, ...more });
  assert.deepEqual(slips(side(), side()), []);
  assert.deepEqual(slips(side(), side({ p95: 1500, errors: 40 })).map((slip) => slip.what), ['Response time P95', 'Server errors']);
  assert.deepEqual(slips(side({ p95: 50 }), side({ p95: 90 })), [], 'forty milliseconds are nothing');
  assert.deepEqual(slips(side({ requests: 50 }), side({ p95: 9000 })), []);
});
test('more traffic is answered with a range, and never with less than now', () => {
  const load = { rpm: 100, concurrency: 30, instances: 4, cpu: 0.5, memory: 0.5, billedSeconds: 1, cost: 100 };
  const [now, twice] = [0, 1].map((growth) => simulate(load, { growth, maxInstances: 5, concurrency: 80 }));
  assert.deepEqual([now.instances[0], now.enough], [3, 'yes']);
  assert.deepEqual([twice.limitedBy, twice.instances[0], twice.enough], ['cpu', 6, 'no']);
  assert.ok(twice.cost[0] < 200 && twice.cost[1] > 200, 'the cost is not taken to grow in step');
  assert.deepEqual(simulate({ ...load, concurrency: null, cpu: null }, { growth: 1, maxInstances: 5, concurrency: 80 }).instances, null);
});
test('audit entries are told apart by what they did', () => {
  const of = (method, code = 0, added = null, policy = '', service = 's') => classify({ method, service, code, added, policy });
  assert.deepEqual(of('SetIamPolicy', 0, '"allUsers"'), { kind: 'iam', severity: 'critical' });
  assert.equal(of('SetIamPolicy', 0, '"roles/monitoring.viewer"', '"roles/owner"').severity, 'warning', 'who was owner before is no news');
  assert.equal(of('SetIamPolicy', 0, null, '"allUsers"').severity, 'critical');
  assert.equal(of('SetIamPolicy', 0, null, '"allUsers"', 'run.googleapis.com').severity, 'warning', 'a website is open to everybody');
  assert.equal(of('google.iam.admin.v1.SetIAMPolicy').severity, 'warning');
  assert.deepEqual(of('google.iam.admin.v1.CreateServiceAccountKey'), { kind: 'account', severity: 'critical' });
  assert.equal(of('google.cloud.run.v2.Services.UpdateService').kind, 'config');
  assert.equal(of('v1.compute.instances.insert').kind, 'created');
  assert.equal(of('storage.objects.get', 7).kind, 'denied');
  assert.equal(of('storage.buckets.create', 5), null, 'what failed changed nothing');
  assert.equal(of('google.logging.v2.ListLogEntries'), null);
  assert.equal(securityEvent({ insertId: 'x', timestamp: '2026-12-25T00:00:00Z', protoPayload: { methodName: 'SetIamPolicy', resourceName: 'projects/p?key=AIzaSyA1234567890abcdefghijklmnop' } }).resource.includes('AIza'), false);
});
test('a scheduled report covers the whole period before the day it is sent', () => {
  assert.deepEqual(duePeriod('daily', NOW), { from: ist('2026-12-24T00:00:00'), to: ist('2026-12-25T00:00:00'), key: '2026-12-24' });
  assert.equal(duePeriod('weekly', NOW), null);
  assert.equal(duePeriod('weekly', ist('2026-12-28T07:00:00')).from, ist('2026-12-21T00:00:00'));
  assert.deepEqual(duePeriod('monthly', ist('2027-01-01T07:00:00')), { from: ist('2026-12-01T00:00:00'), to: ist('2027-01-01T00:00:00'), key: 'm2026-12' });
});

/* ── settings ── */
test('settings of alerts are made whole, and refused when they would be saved differently', () => {
  assert.deepEqual(readOps({}), DEFAULT_OPS);
  assert.equal(opsProblem(DEFAULT_OPS), null);
  const wrong = (change) => opsProblem({ ...structuredClone(DEFAULT_OPS), ...change });
  assert.match(wrong({ alerts: { ...DEFAULT_OPS.alerts, rules: { ...DEFAULT_RULES, cpu: { ...DEFAULT_RULES.cpu, threshold: 500 } } } }), /High CPU/);
  assert.match(wrong({ cost: { ...DEFAULT_OPS.cost, table: 'a.b.c; DROP TABLE x' } }), /billing table/);
  assert.match(wrong({ alerts: { ...DEFAULT_OPS.alerts, maintenance: [{ id: 'm', from: 2, to: 1, reason: '' }] } }), /Maintenance/);
  assert.match(wrong({ reports: [{ id: 'r', type: 'daily-health', every: 'daily', audience: 'management', recipients: [] }] }), /who receives/);
  assert.ok(BILLING_TABLE.test('my-project.billing.gcp_billing_export_v1_01ABCD_234567_89EF01'));
  assert.ok(!BILLING_TABLE.test('my-project.billing.gcp_billing_export_v1_01ABCD` WHERE 1=1 --'));
  const own = readOps({ alerts: { services: { 'report-worker': { cpu: { threshold: 95 } } } } });
  assert.deepEqual([ruleFor(own, 'cpu', 'report-worker').threshold, ruleFor(own, 'cpu', 'sel-live').threshold], [95, 80]);
});
test('a Dashboard keeps what somebody chose, and shows what is new', () => {
  const chosen = readPreferences({ order: ['cost', 'nonsense', 'cost', 'now'], hidden: ['week', 'x'] });
  assert.deepEqual(chosen.order.slice(0, 2), ['cost', 'now']);
  assert.equal(chosen.order.length, WIDGET_KEYS.length);
  assert.deepEqual(chosen.hidden, ['week']);
});

/* ── when an alert opens and clears ── */
const line = (values, samples = 100) => values.map((value, i) => ({ t: i * SLOT_MS, value, samples }));
test('what must last has to last, and does not clear at the first good moment', () => {
  const rule = { ...DEFAULT_RULES.cpu, threshold: 80, minutes: 10, recoverMinutes: 10, samples: 0 };
  const seen = (values) => ({ type: 'cpu', target: 's', value: null, slots: line(values) });
  assert.equal(judge(seen([50, 85, 90]), rule, false), 'bad');
  assert.equal(judge(seen([50, 50, 90]), rule, false), 'good', 'one slot is a spike');
  assert.equal(judge(seen([90, 90, 75]), rule, true), 'bad', 'just under the limit is not over');
  assert.equal(judge(seen([90, 60, 60]), rule, true), 'good');
  assert.equal(judge(seen([90, null, null]), rule, true), 'good', 'measured as quiet: the samples say so');
  assert.equal(judge({ type: 'cpu', target: 's', value: null, slots: [90, null, null].map((value, t) => ({ t, value })) }, rule, true), 'unknown', 'not measured is neither');
  assert.equal(judge({ type: 'latency', target: 's', value: null, slots: line([9000, 9000], 3) }, DEFAULT_RULES.latency, false), 'unknown', 'too few requests');
  assert.equal(judge({ type: 'integration', target: 's', value: 100, samples: 3 }, DEFAULT_RULES.integration, false), 'unknown');
});
const hot = (value = 95) => ({ type: 'cpu', target: 'sel-live', value: null, slots: line(Array(24).fill(value)) });
const settings = (alertsChange = {}) => readSettings({ ...DEFAULT_SETTINGS, ops: { ...DEFAULT_OPS, alerts: { ...DEFAULT_OPS.alerts, recipients: [asha], ...alertsChange } } });
test('one alert, one message, one recovery', async () => {
  const s = settings({ email: false });
  await Promise.all([settle(hot(), s, [], NOW), settle(hot(), s, [], NOW), settle(hot(), s, [], NOW)]);
  assert.equal(alerts().length, 1, 'three runs at once open one');
  await Promise.all([sendWaiting(s, [], NOW), sendWaiting(s, [], NOW)]);
  await settle(hot(), s, [], NOW + 5 * MINUTE_MS);
  await sendWaiting(s, [], NOW + 5 * MINUTE_MS);
  assert.equal(globalThis.__notices.length, 1, 'nothing more while it stays open');
  await settle(hot(20), s, [], NOW + 30 * MINUTE_MS);
  await settle(hot(20), s, [], NOW + 35 * MINUTE_MS);
  await sendWaiting(s, [], NOW + 35 * MINUTE_MS);
  await sendWaiting(s, [], NOW + 40 * MINUTE_MS);
  assert.deepEqual(globalThis.__notices.map((notice) => notice.title), ['High CPU: sel-live', 'Recovered: High CPU: sel-live']);
  assert.equal(alerts()[0].status, 'cleared');
});
test('an unread value neither opens nor clears', async () => {
  const s = settings();
  await settle(hot(), s, [], NOW);
  await settle({ ...hot(), slots: hot().slots.map(({ t }) => ({ t, value: null })) }, s, [], NOW + HOUR_MS);
  assert.equal(alerts()[0].status, 'open');
});
test('the same alert again soon is kept but not told; maintenance tells nobody', async () => {
  const s = settings({ email: false });
  await settle(hot(), s, [], NOW);
  await settle(hot(20), s, [], NOW + 10 * MINUTE_MS);
  await settle(hot(), s, [], NOW + 20 * MINUTE_MS);
  await sendWaiting(s, [], NOW + 20 * MINUTE_MS);
  assert.equal(alerts().length, 2);
  assert.match(alerts().find((alert) => alert.status === 'open').silent, /short while ago/);
  assert.equal(globalThis.__notices.length, 2, 'the first and its recovery');
  const quiet = settings({ maintenance: [{ id: 'm', from: NOW, to: NOW + DAY_MS, reason: 'Moving' }] });
  await settle({ ...hot(), target: 'other' }, quiet, [], NOW + HOUR_MS);
  await sendWaiting(quiet, [], NOW + HOUR_MS);
  assert.equal(globalThis.__notices.length, 2);
});
test('nobody takes it on: others are told once', async () => {
  const s = settings({ email: false, escalateMinutes: 30, escalateTo: [{ id: 'u2', name: 'B' }] });
  await settle(hot(), s, [], NOW);
  for (const minutes of [10, 31, 60, 90]) { await settle(hot(), s, [], NOW + minutes * MINUTE_MS); await sendWaiting(s, [], NOW + minutes * MINUTE_MS); }
  assert.deepEqual(globalThis.__notices.map((notice) => [notice.title.split(':')[0], notice.userIds[0]]), [['High CPU', 'u1'], ['Escalated', 'u2']]);
});
test('a message that did not go out is tried again, later each time, and not for ever', async () => {
  const hooks = [{ id: 'a', kind: 'slack', name: 'Ops', url: 'https://hooks.slack.com/services/T/B/SECRET' }];
  const s = settings({ inApp: false, email: false });
  const real = globalThis.fetch;
  let asked = 0;
  globalThis.fetch = async () => { asked += 1; return new Response('no', { status: asked < 3 ? 500 : 200 }); };
  try {
    await settle(hot(), s, hooks, NOW);
    for (const minutes of [0, 0.5, 2, 3, 8, 9]) await sendWaiting(s, hooks, NOW + minutes * MINUTE_MS);
    assert.equal(asked, 3);
    const [delivery] = alerts()[0].deliveries;
    assert.deepEqual([delivery.tries, delivery.sentAt !== null], [3, true]);
    assert.ok(!JSON.stringify(alerts()).includes('SECRET'), 'the address is in no alert');
  } finally { globalThis.fetch = real; }
});
test('a channel must lead to a public server', () => {
  assert.equal(hookProblem('slack', 'a', 'https://hooks.slack.com/services/x'), null);
  assert.equal(hookProblem('custom', 'a', 'https://ops.example.com/in'), null);
  for (const url of ['http://ops.example.com', 'https://127.0.0.1/x', 'https://[::1]/', 'https://metadata.google.internal/', 'https://localhost/', 'https://10.0.0.1.nip.io/', 'https://user:pw@ops.example.com/', 'https://ops.example.com:8443/', 'https://2130706433/', 'file:///etc/passwd', 'x']) assert.ok(hookProblem('custom', 'a', url), url);
  assert.match(hookProblem('teams', 'a', 'https://evil.example.com/'), /Microsoft Teams/);
});

test('an alert kept quiet is told once the reason for it is over', async () => {
  const quiet = settings({ email: false, maintenance: [{ id: 'm', from: NOW, to: NOW + HOUR_MS, reason: 'Moving' }] });
  await settle(hot(), quiet, [], NOW);
  await sendWaiting(quiet, [], NOW);
  assert.equal(globalThis.__notices.length, 0);
  await settle(hot(), quiet, [], NOW + HOUR_MS + MINUTE_MS);
  await settle(hot(), quiet, [], NOW + HOUR_MS + 6 * MINUTE_MS);
  await sendWaiting(quiet, [], NOW + HOUR_MS + 6 * MINUTE_MS);
  assert.deepEqual(globalThis.__notices.map((notice) => notice.title), ['High CPU: sel-live']);
  assert.equal(alerts()[0].silent, null);
});
test('whoever was told that nobody took it on is told that it is over, with or without other recipients', async () => {
  const s = settings({ recipients: [], email: false, escalateMinutes: 30, escalateTo: [{ id: 'u2', name: 'B' }] });
  await settle(hot(), s, [], NOW);
  await settle(hot(), s, [], NOW + 31 * MINUTE_MS);
  await sendWaiting(s, [], NOW + 31 * MINUTE_MS);
  await settle(hot(20), s, [], NOW + 60 * MINUTE_MS);
  await sendWaiting(s, [], NOW + 60 * MINUTE_MS);
  assert.deepEqual(globalThis.__notices.map((notice) => [notice.title.split(':')[0], notice.userIds]), [['Escalated', ['u2']], ['Recovered', ['u2']]]);
});
test('an email that was refused is not an email that was sent', async () => {
  const s = settings({ inApp: false });
  globalThis.__mailFails = true;
  await settle(hot(), s, [], NOW);
  assert.deepEqual(await sendWaiting(s, [], NOW), { sent: 0, failed: 1 });
  assert.equal(alerts()[0].deliveries[0].sentAt, null);
  globalThis.__mailFails = false;
  assert.deepEqual(await sendWaiting(s, [], NOW + 2 * MINUTE_MS), { sent: 1, failed: 0 });
});
test('whoever may not open Alerts any more is not told of one', async () => {
  const s = settings({ email: false });
  await settle(hot(), s, [], NOW);
  globalThis.__authenticateUser = async (id) => ({ userId: id, userName: id, access: {} });
  assert.deepEqual(await sendWaiting(s, [], NOW), { sent: 0, failed: 1 });
  assert.equal(globalThis.__notices.length, 0);
});
test('a dead job is late from the first run it missed, however often it is due', () => {
  const dead = (schedule, from) => { const job = { schedule, zone: 'Asia/Kolkata', lastAttempt: from, since: null }; return [20, 60, 600].map((minutes) => { const due = firstMissed(job, from + minutes * MINUTE_MS); return due && Math.round((from + minutes * MINUTE_MS - due) / MINUTE_MS); }); };
  const noon = ist('2026-12-25T12:00:00');
  assert.deepEqual(dead('*/5 * * * *', noon), [15, 55, 595]);
  assert.deepEqual(dead('0 * * * *', noon), [null, 0, 540]);
  assert.equal(firstMissed({ schedule: '0 6 1 * *', zone: 'Asia/Kolkata', lastAttempt: null, since: noon }, noon + DAY_MS), null, 'made today, due next month');
  assert.equal(firstMissed({ schedule: '0 6 1 * *', zone: 'Asia/Kolkata', lastAttempt: null, since: null }, noon), null);
});
test('rules of one service may be set in any order', () => {
  const services = { 'sel-live': { memory: { threshold: 90 }, latency: { threshold: 3000 } } };
  assert.equal(opsProblem({ ...DEFAULT_OPS, alerts: { ...DEFAULT_OPS.alerts, services } }), null);
  assert.match(opsProblem({ ...DEFAULT_OPS, alerts: { ...DEFAULT_OPS.alerts, services: { 'sel-live': { memory: { threshold: 900 } } } } }), /single services/);
});

/* ── the whole run ── */
test('an alert whose subject is gone is closed, and says why', async () => {
  set({ levels: { uptime: 99.5, dailyReads: 100 } });
  const job = { name: 'fleet-idle', schedule: '*/15 * * * *', zone: 'Asia/Kolkata', url: 'https://x/api/fleet/cron/idle', enabled: true, lastAttempt: NOW - 3 * HOUR_MS, next: NOW, code: 0, since: NOW - 9 * DAY_MS };
  fake.jobs = [job];
  await run('hourly-summary');
  const at = NOW - NOW % HOUR_MS + HOUR_MS + 40 * MINUTE_MS;
  await run('alerts', at);
  const open = (type) => alerts().find((alert) => alert.type === type && alert.status !== 'cleared');
  assert.ok(open('jobMissed') && open('readLimit'));
  await run('alerts', at + 15 * MINUTE_MS);
  assert.equal(alerts().filter((alert) => alert.type === 'jobMissed').length, 1, 'still the same one after its next due time');
  fake.jobs = [{ ...job, enabled: false }];
  set({ levels: { uptime: 99.5, dailyReads: 0 } });
  await run('alerts', at + 20 * MINUTE_MS);
  assert.ok(!open('jobMissed') && !open('readLimit'));
  assert.match(alerts().find((alert) => alert.type === 'jobMissed').closed, /no longer watched/);
});
test('a figure Google does not hand out clears nothing', async () => {
  set({});
  await run('hourly-summary');
  await run('resource-sync');
  fake.latency = () => 9000;
  const later = NOW + 40 * MINUTE_MS;
  await run('alerts', later);
  assert.ok(alerts().some((alert) => alert.type === 'latency' && alert.status === 'open'));
  const { series } = fake.metrics;
  fake.metrics.series = async (project, spec, ...rest) => { if (spec.key === 'latency') throw new google.GoogleApiError('server', 'Trouble.'); return series(project, spec, ...rest); };
  await run('alerts', later + 30 * MINUTE_MS);
  assert.equal(alerts().find((alert) => alert.type === 'latency').status, 'open');
});
test('a job that is turned away every time is failing', async () => {
  set({});
  fake.jobs = [{ name: 'fleet-idle', schedule: '*/15 * * * *', zone: 'Asia/Kolkata', url: 'https://x/api/fleet/cron/idle', enabled: true, lastAttempt: NOW - 5 * MINUTE_MS, next: NOW, code: 16, since: null }];
  fake.log = [65, 50, 35, 20].map((minutes) => request(NOW - minutes * MINUTE_MS, '/api/fleet/cron/idle', 401));
  await run('hourly-summary');
  await run('alerts');
  assert.match(alerts().find((alert) => alert.type === 'jobFailed').detail, /secret/);
});
test('Switch User: the one who looked is written down, and not the one looked through', async () => {
  set({});
  globalThis.__authenticate = async () => ({ userId: 'u7', userName: 'Other Person', userEmail: 'other@x.co', access: ALL, viewedBy: { userId: 'admin', userName: 'Admin Sample' } });
  await get('security', 'range=today&reveal=1');
  const [entry] = globalThis.__logs;
  assert.deepEqual([entry.userId, entry.userEmail, entry.details.viewedAs], ['admin', undefined, 'Other Person']);
  const event = [...db._store].find(([path]) => path.startsWith('serverMonitoringSecurity/'))[1];
  assert.equal(event.actor, 'Admin Sample, viewing as Other Person');
});
test('the Dashboard does not say that all is well when nobody is looking', async () => {
  set({});
  await run('hourly-summary');
  assert.deepEqual((await get('overview')).body.alerts, { open: null, critical: null });
  await run('alerts');
  assert.deepEqual((await get('overview')).body.alerts, { open: 0, critical: 0 });
  assert.equal((await get('overview', '', NOW + HOUR_MS)).body.alerts.open, null);
});
test('a period that is over says nothing of now', async () => {
  set({});
  fake.passed = (t) => (t >= ist('2026-12-24T23:00:00') && t < ist('2026-12-25T00:30:00') ? 0 : 1);
  await run('hourly-summary');
  const { body } = await get('uptime', 'range=yesterday');
  assert.equal(body.now, null);
  assert.equal(body.checks[0].outages[0].open, false);
  assert.equal((await get('uptime', 'range=today')).body.now, true);
});
test('a run over a hot service opens an alert, tells, and opens an incident where asked', async () => {
  set({ alerts: { rules: { ...DEFAULT_RULES, cpu: { ...DEFAULT_RULES.cpu, incident: true } } } });
  await run('hourly-summary');
  await run('resource-sync');
  await run('alerts');
  assert.deepEqual(alerts().filter((alert) => alert.type === 'cpu'), []);
  fake.cpu = () => 0.95;
  const later = NOW + 40 * MINUTE_MS;
  await run('alerts', later);
  await run('alerts', later + MINUTE_MS);
  const [alert] = alerts().filter((item) => item.type === 'cpu');
  assert.deepEqual([alert.target, alert.status, Math.round(alert.value)], ['sel-live', 'open', 96]);
  const incidents = [...db._store].filter(([path]) => path.startsWith('serverMonitoringIncidents/'));
  assert.equal(incidents.length, 1);
  assert.deepEqual(incidents[0][1].links.alerts, [alert.id]);
  assert.equal(globalThis.__emails.length, 1);
  fake.cpu = () => 0.2;
  await run('alerts', later + 40 * MINUTE_MS);
  assert.equal(alerts().find((item) => item.type === 'cpu').status, 'cleared');
  assert.equal(incidents[0][1].status, 'new', 'the incident is for people to close');
});
test('a site that is not reachable is an alert and an outage, and requests do not stand in for checks', async () => {
  set({});
  const down = [ist('2026-12-25T13:00:00'), ist('2026-12-25T13:20:00')];
  fake.passed = (t) => (t >= down[0] && t < down[1] ? 0 : 1);
  await run('hourly-summary', down[0] + 15 * MINUTE_MS);
  await run('alerts', down[0] + 16 * MINUTE_MS);
  const [alert] = alerts().filter((item) => item.type === 'availability');
  assert.equal(alert.severity, 'critical');
  await run('hourly-summary');
  const { body } = await get('uptime', 'range=today');
  assert.deepEqual(body.checks[0].outages.map((outage) => [outage.from, outage.to, outage.open]), [[...down, false]]);
  assert.equal(Math.round(body.detect), 16);
  assert.equal(body.resolve, 20);
  fake.passed = () => null;
  assert.equal((await get('uptime', 'range=15m')).body.now, null);
});
test('a job that did not run is missed, one that fails is failing, and calls without the secret are counted apart', async () => {
  set({});
  const path = '/api/fleet/cron/service-due';
  const job = (name, more) => ({ name, schedule: '0 7 * * *', zone: 'Asia/Kolkata', url: `https://x${path}`, enabled: true, lastAttempt: ist('2026-12-25T07:00:01'), next: ist('2026-12-26T07:00:00'), code: 0, ...more });
  fake.jobs = [job('fleet-service-due', {}), job('hr-sla', { schedule: '0 1 * * *', url: 'https://x/api/hr/sla', lastAttempt: ist('2026-12-24T01:00:00') }), job('other-job', { enabled: false })];
  fake.log = [request(ist('2026-12-23T07:00:00'), path, 200, 2), request(ist('2026-12-24T07:00:00'), path, 500, 3), request(ist('2026-12-25T07:00:00'), path, 500, 4), request(ist('2026-12-25T07:00:02'), path, 500, 1), request(ist('2026-12-25T09:00:00'), path, 401)];
  await run('hourly-summary');
  await run('alerts');
  const { rows, open, points } = (await get('jobs', 'range=7d')).body;
  const of = (name) => rows.find((row) => row.name === name);
  assert.deepEqual([of('fleet-service-due').state, of('fleet-service-due').runs, of('fleet-service-due').failed, of('fleet-service-due').denied, of('fleet-service-due').overlaps], ['failing', 4, 3, 1, 1]);
  assert.equal(of('hr-sla').state, 'late');
  assert.equal(of('other-job').state, 'paused');
  assert.equal(of('hotel-alerts').state, 'missing');
  assert.equal(of('hr-sla').protection, 'open');
  assert.equal(open.length, 7);
  assert.equal(points.reduce((sum, point) => sum + point.failed, 0), 3);
  assert.deepEqual(alerts().filter((alert) => /^job/.test(alert.type)).map((alert) => [alert.type, alert.target]).sort(), [['jobFailed', 'fleet-service-due'], ['jobMissed', 'hr-sla']]);
  assert.equal((await get('job', 'range=7d&job=fleet-service-due')).body.history[0].status, 500);
});
test('when Google cannot be read, no alert clears and the silence itself becomes one', async () => {
  set({});
  await run('hourly-summary');
  fake.cpu = () => 0.95;
  await run('alerts', NOW + 40 * MINUTE_MS);
  fake.error = new google.GoogleApiError('permission', 'May not read.');
  const later = NOW + 5 * HOUR_MS;
  await run('hourly-summary', later);
  const result = await run('alerts', later);
  assert.equal(result.failed, false);
  assert.equal(alerts().find((alert) => alert.type === 'cpu').status, 'open');
  assert.ok(alerts().some((alert) => alert.type === 'collection' && alert.status === 'open'));
});

/* ── cost ── */
const table = 'pay-project.billing.gcp_billing_export_v1_01ABCD_234567_89EF01';
const bill = (from, count, cost) => Array.from({ length: count }, (_, i) => { const day = new Date(Date.parse(from) + i * DAY_MS).toISOString().slice(0, 10); return [day, 'test-project', 'Cloud Run', String(typeof cost === 'function' ? cost(day) : cost), '-1', 'INR', `${day}T20:00:00Z`]; });
test('the bill is asked with an end to its cost, kept by month, and compared with the same days', async () => {
  set({ cost: { ...DEFAULT_OPS.cost, table, budget: 2000 } });
  fake.rows = bill('2026-11-01', 54, (day) => (day === '2026-12-22' ? 501 : 101));
  await run('hourly-summary');
  await run('daily-summary');
  const [query] = fake.queries;
  assert.equal(query.maxBytes, 10e9);
  assert.ok(query.sql.includes(`\`${table}\``) && query.sql.includes('@from') && !query.sql.includes(query.values.from));
  const { body } = await get('billing');
  assert.deepEqual([body.thisMonth, body.lastMonth, body.currency], [2800, 3000, 'INR']);
  // Of the 25 days, 23 are whole on either side.
  assert.deepEqual(body.sameDays, { now: 2700, before: 2300 });
  assert.deepEqual(body.odd.map((day) => day.value), [500]);
  assert.equal(body.budget.share, 1.4);
  assert.ok(body.perThousand > 0);
  assert.deepEqual([body.services[0].whole, body.services[0].before], [23 * 101 + 400, 23 * 101]);
  await run('alerts');
  assert.deepEqual(alerts().filter((alert) => alert.type === 'budget').map((alert) => alert.target), ['50% of the budget', '80% of the budget', '100% of the budget']);
  assert.equal((await get('dashboard', 'range=today')).status, 200);
  const spentText = async () => { const list = (await get('alerts')).body.rows.find((row) => row.type === 'budget'); return [list.amounts, (await get('alert', `alert=${encodeURIComponent(list.id)}`)).body.alert.amounts]; };
  assert.ok((await spentText()).every((text) => text.includes('INR')));
  signIn({ [R.alerts]: ['View'] });
  assert.deepEqual(await spentText(), [null, null], 'an alert does not tell what was spent');
  assert.ok(!JSON.stringify([globalThis.__emails, globalThis.__notices]).includes('INR'), 'and no message does');
  signIn({ [R.dashboard]: ['View'] });
  assert.equal((await get('overview')).body.cost, null, 'cost is only for who may see it');
  signIn({ [R.database]: ['View'] });
  assert.equal((await get('database', 'range=today')).body.cost, null);
});
test('a bill that cannot be read keeps the last one and says why', async () => {
  set({ cost: { ...DEFAULT_OPS.cost, table } });
  await run('hourly-summary');
  assert.equal((await get('billing')).body.thisMonth, null, 'no bill is not a bill of nothing');
  fake.rows = bill('2026-12-01', 20, 101);
  await run('daily-summary');
  fake.queryError = new google.GoogleApiError('permission', 'May not read.');
  await run('daily-summary', NOW + DAY_MS);
  const { body } = await get('billing');
  assert.deepEqual([body.thisMonth, body.error], [2000, 'May not read.']);
});

/* ── security ── */
test('security events are kept once, reviewed by people, and name nobody unasked', async () => {
  fake.log = [audited(NOW - HOUR_MS, 'SetIamPolicy', { serviceData: { policyDelta: { bindingDeltas: [{ member: 'allUsers' }] } } }), audited(NOW - 2 * HOUR_MS, 'google.logging.v2.ListLogEntries')];
  set({});
  await run('hourly-summary');
  await run('hourly-summary');
  let { body } = await get('security', 'range=today');
  assert.equal(body.rows.length, 1);
  assert.deepEqual([body.rows[0].severity, body.rows[0].actor], ['critical', '']);
  await run('alerts');
  assert.ok(alerts().some((alert) => alert.type === 'security'));
  assert.equal((await call('PUT', 'security', '', { id: body.rows[0].id, review: 'reviewed', note: 'Known' })).status, 200);
  await run('hourly-summary');
  body = (await get('security', 'range=today&reveal=1')).body;
  assert.deepEqual([body.rows.find((row) => row.kind === 'iam').review, body.rows.find((row) => row.kind === 'iam').actor], ['reviewed', 'asha@x.co']);
  assert.ok((await get('security', 'range=today', NOW + MINUTE_MS)).body.rows.some((row) => row.kind === 'sensitive'), 'the look itself is an event');
  assert.equal((await call('PUT', 'security', '', { id: 'x', review: 'reviewed' })).status, 400);
});

/* ── incidents ── */
test('an incident is followed from the first sign to the lesson', async () => {
  const opened = (await call('PUT', 'incident', '', { title: 'Site slow', priority: 'p2', owner: 'u1', link: { kind: 'traces', value: 'a'.repeat(32) } })).body.incident;
  assert.deepEqual([opened.number, opened.status, opened.owner.name], [1, 'new', 'Asha Sample']);
  assert.equal(globalThis.__notices.length, 1);
  const { id } = opened;
  assert.match((await call('PUT', 'incident', '', { id, status: 'resolved' })).body.error, /how it was resolved/);
  assert.equal((await call('PUT', 'incident', '', { id, status: 'fixing', note: 'Index added, call 98765 43210' })).status, 200);
  assert.equal((await call('PUT', 'incident', '', { id, status: 'resolved', summary: 'Index' })).status, 200);
  const again = (await call('PUT', 'incident', '', { id, status: 'investigating' })).body.incident;
  assert.deepEqual([again.reopened, again.resolvedAt], [1, null]);
  assert.deepEqual(again.timeline.map((entry) => entry.kind), ['created', 'status', 'note', 'change', 'status', 'reopened']);
  assert.ok(!JSON.stringify(again).includes('98765'));
  assert.equal((await call('PUT', 'incident', '', { id, link: { kind: 'traces', value: '<script>' } })).status, 400);
  assert.equal((await call('PUT', 'incident', '', { title: 'Second' })).body.incident.number, 2);
  globalThis.__authenticateUser = async () => ({ userId: 'u9', userName: 'No Right', access: {} });
  assert.match((await call('PUT', 'incident', '', { id, owner: 'u9' })).body.error, /may not open Incidents/);
});
test('an alert is taken on by somebody who may, and rules are set without the general settings', async () => {
  await settle(hot(), settings(), [], NOW);
  const { id } = alerts()[0];
  signIn({ [R.alerts]: ['View'] }, 'v');
  assert.equal((await call('PUT', 'alert', '', { id, acknowledge: true })).status, 403);
  signIn({ [R.alerts]: ['Acknowledge'] }, 'k');
  assert.equal((await call('PUT', 'alert', '', { id, acknowledge: true })).status, 200);
  assert.deepEqual([alerts()[0].status, alerts()[0].acknowledgedBy.id], ['acknowledged', 'k']);
  assert.equal((await call('GET', 'alert-setup')).status, 403);
  signIn({ [R.alerts]: ['Manage'] });
  const setup = (await call('GET', 'alert-setup')).body;
  assert.equal((await call('PUT', 'alert-setup', '', { settings: { ...setup.settings, cooldownMinutes: 5, recipients: [asha] } })).body.settings.cooldownMinutes, 5);
  const added = (await call('PUT', 'alert-setup', '', { hook: { kind: 'slack', name: 'Ops', url: 'https://hooks.slack.com/services/T/B/SECRET' } })).body;
  assert.deepEqual(added.hooks.map((hook) => hook.host), ['hooks.slack.com']);
  assert.ok(!JSON.stringify([added, globalThis.__logs, [...db._store].filter(([path]) => path.startsWith('serverMonitoringSecurity'))]).includes('SECRET'));
  signIn(ALL);
  const general = (await call('GET', 'settings')).body.settings;
  await call('PUT', 'settings', '', { ...general, refreshSeconds: 90, ops: { ...general.ops, alerts: { ...general.ops.alerts, recipients: [], cooldownMinutes: 60 } } });
  assert.equal((await call('GET', 'alert-setup')).body.settings.cooldownMinutes, 5, 'the general form does not undo the rules');
});

/* ── reports ── */
test('a report holds only what its reader may see, and says what is left out', async () => {
  set({});
  fake.log = [request(NOW - 2 * HOUR_MS, '/expenses')];
  await run('hourly-summary');
  const full = (await get('report', 'type=daily-health&range=today')).body;
  assert.equal(full.sections.length, 11);
  assert.ok(full.summary[0].includes('requests'));
  assert.match(full.sections.find((part) => part.part === 'cost').text[0], /not connected/);
  signIn({ [R.reports]: ['View'], [R.dashboard]: ['View'] });
  const less = (await get('report', 'type=daily-health&range=today')).body;
  assert.deepEqual(less.sections.map((part) => part.part), ['health']);
  assert.equal(less.missing.length, 10);
  assert.equal((await get('report-export', 'type=daily-health&range=today')).status, 403);
  assert.equal((await get('report', 'type=nothing')).status, 400);
});
test('every kind of report can be made, on figures and on none', async () => {
  const { REPORT_TYPES } = await import(`${L}ops/reports.ts`);
  const make = async () => { for (const type of Object.keys(REPORT_TYPES)) { const { status, body } = await get('report', `type=${type}&range=today`); assert.equal(status, 200, type); assert.deepEqual(body.missing, [], `${type}: ${body.missing}`); assert.ok(!/NaN|undefined|Infinity/.test(JSON.stringify(body)), type); } };
  await make();
  set({ cost: { ...DEFAULT_OPS.cost, table } });
  fake.rows = bill('2026-11-01', 54, 101);
  fake.log = [request(NOW - 2 * HOUR_MS, '/expenses'), request(NOW - 3 * HOUR_MS, '/api/hr/list', 500)];
  await run('hourly-summary');
  await run('daily-summary');
  await make();
});
test('a scheduled report is sent once to each person, with what that person may see', async () => {
  set({ reports: [{ id: 'r1', type: 'daily-health', every: 'daily', audience: 'management', recipients: [asha, { id: 'u2', name: 'B' }] }, { id: 'r2', type: 'billing', every: 'monthly', audience: 'management', recipients: [asha] }] });
  await run('hourly-summary');
  globalThis.__authenticateUser = async (id) => ({ userId: id, userName: id, userEmail: `${id}@x.co`, access: id === 'u1' ? ALL : {} });
  const morning = ist('2026-12-26T07:00:00');
  await run('daily-report', morning);
  await run('daily-report', morning + 20 * MINUTE_MS);
  assert.equal(globalThis.__emails.length, 1);
  assert.equal(globalThis.__emails[0].to, 'u1@x.co');
  assert.ok(globalThis.__emails[0].attachments[0].content.length > 1000);
});
test('a report that could not go out on its Monday goes out on the Tuesday, once', async () => {
  set({ reports: [{ id: 'r1', type: 'jobs', every: 'weekly', audience: 'management', recipients: [asha] }] });
  await run('hourly-summary');
  const monday = ist('2026-12-28T07:00:00');
  globalThis.__mailFails = true;
  assert.equal((await run('daily-report', monday)).failed, true);
  globalThis.__mailFails = false;
  await run('daily-report', monday + DAY_MS);
  await run('daily-report', monday + 2 * DAY_MS);
  assert.equal(globalThis.__emails.length, 1);
  assert.match(globalThis.__emails[0].subject, /21 Dec 2026 to 27 Dec 2026/);
});
test('on the 1st, the report of the month has the cost of the month, and a new month is not a missing bill', async () => {
  set({ cost: { ...DEFAULT_OPS.cost, table } });
  fake.rows = bill('2026-11-01', 61, 101);
  const first = ist('2027-01-01T07:00:00');
  await run('hourly-summary', first - 6 * HOUR_MS);
  await run('daily-summary', first - 6 * HOUR_MS);
  const { body } = await get('report', 'type=billing&range=prevMonth', first);
  assert.equal(body.sections[0].figures[0].value, '3,100 INR');
  assert.match(body.summary[0], /3,100 INR in the period/);
  assert.equal((await get('overview', '', first)).body.cost.value, null);
});
test('nobody is set to receive reports they may not have', async () => {
  set({});
  globalThis.__authenticateUser = async (id) => ({ userId: id, userName: 'B', access: {} });
  const settingsNow = readSettings(db._store.get('serverMonitoringSettings/main'));
  const answer = await call('PUT', 'settings', '', { ...settingsNow, ops: { ...settingsNow.ops, reports: [{ id: 'r1', type: 'jobs', every: 'weekly', audience: 'management', recipients: [{ id: 'u2', name: 'B' }] }] } });
  assert.equal(answer.status, 400);
  assert.match(answer.body.error, /Reports/);
});

/* ── the rest ── */
test('insights and capacity say nothing of what is not known', async () => {
  set({});
  await run('hourly-summary');
  await run('resource-sync');
  const { insights } = (await get('insights', 'range=7d')).body;
  assert.ok(insights.every((item) => item.observations.length && item.action && item.impact && item.evidence));
  assert.ok(insights.some((item) => item.id === 'gaps') && insights.some((item) => item.id === 'open-jobs'));
  const { load, lines } = (await get('capacity', 'range=90d')).body;
  assert.equal(load.instances, 2);
  assert.ok(lines.find((item) => item.key === 'requests').trend);
  assert.equal(lines.find((item) => item.key === 'cost'), undefined);
  assert.equal(load.cost, null);
});
test('deployments join revisions and builds, and hide who made them', async () => {
  set({});
  fake.builds = [{ id: 'build-3', createdAt: NOW - HOUR_MS, state: 'FAILED', commit: 'abc', message: 'Broken', author: 'Asha', error: 'x', run: { startedAt: 1000, finishedAt: 61_000, status: 'FAILURE' } }, { id: 'build-2', createdAt: NOW - 2 * DAY_MS, state: 'READY', commit: 'def', message: 'Good', author: 'Asha', error: null, run: null }];
  await run('hourly-summary');
  await run('resource-sync');
  const { body } = await get('deployments', 'deployment=sel-live-build-2');
  assert.deepEqual(body.rows.map((row) => [row.id, row.status, row.author]), [['build-3', 'failed', null], ['sel-live-build-2', 'live', null], ['sel-live-build-1', 'ready', null]]);
  assert.equal(body.opened.comparison.before.requests, body.opened.comparison.after.requests);
  await run('alerts');
  assert.ok(alerts().some((alert) => alert.type === 'deployment'));
  assert.equal((await get('deployments', 'reveal=1')).body.rows[0].author, 'Asha');
});
test('the tracker counts what the Firestore library reads, and changes none of its answers', async () => {
  const lines = [];
  startInstrumentation({ write: (text) => lines.push(JSON.parse(text)) });
  class Query { constructor(name) { this._queryOptions = { collectionId: name }; } get(...args) { return Promise.resolve({ size: 7, args }); } }
  class DocumentReference { constructor(name) { this.parent = { id: name }; } get() { return this.gone ? Promise.reject(new Error('gone')) : new Firestore().getAll(this).then(([one]) => one); } }
  class Firestore { getAll(...refs) { return Promise.resolve(refs); } }
  watchReads({ Query, DocumentReference, Firestore, Transaction: undefined });
  assert.deepEqual(await new Query('users').get(1, 2), { size: 7, args: [1, 2] });
  await assert.rejects(Object.assign(new DocumentReference('users'), { gone: true }).get(), /gone/);
  await new DocumentReference('expenses').get();
  const refs = [new DocumentReference('roles'), new DocumentReference('roles'), {}];
  assert.deepEqual(await new Firestore().getAll(...refs), refs);
  await new Promise((done) => setTimeout(done, 5));
  flush(true);
  const { users, roles, expenses } = lines.find((item) => item.selMonitoring === 'calls').collections;
  assert.deepEqual([users.n, users.docs, roles.docs], [1, 7, 2], 'a read that failed is not counted');
  assert.deepEqual([expenses.n, expenses.docs], [1, 1], 'the library asks for one document as for several: it is counted once');
});
