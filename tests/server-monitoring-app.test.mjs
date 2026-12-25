/** Phase 2: the app itself, from its log. Against a made-up Google and an in-memory database. */
import assert from 'node:assert/strict';
import http from 'node:http';
import test, { beforeEach } from 'node:test';

import { FakeFirestore } from './helpers/fake-firestore.mjs';

process.env.FIREBASE_PROJECT_ID = 'test-project';
delete process.env.K_SERVICE;

const L = '../src/lib/server-monitoring/';
const { runMonitoringJob } = await import(`${L}server/jobs.ts`);
const google = await import(`${L}server/google.ts`);
const { setKnownRoutes } = await import(`${L}server/known-routes.ts`);
const { serveMonitoring } = await import(`${L}server/routes.ts`);
const { readApp } = await import(`${L}server/app-collector.ts`);
const { forgetApp } = await import(`${L}server/app-store.ts`);
const { forgetAppLive } = await import(`${L}server/app-loader.ts`);
const { forgetAppViews } = await import(`${L}server/app-views.ts`);
const { forgetLogs, covered } = await import(`${L}server/log-views.ts`);
const { receiveVitals, forgetCallers, PER_INSTANCE } = await import(`${L}server/vitals.ts`);
const { createMatcher, kindOf, routeOf, routeOfFile } = await import(`${L}app/route-match.ts`);
const { moduleOf, pathsOf } = await import(`${L}app/modules.ts`);
const { redactText, redactValue, normalMessage, fingerprintOf, shortHash } = await import(`${L}app/redact.ts`);
const { readBeacon, ratingOf } = await import(`${L}app/vitals.ts`);
const tally = await import(`${L}app/tally.ts`);
const { readSearch, filterOf, windowOf, quoted, EMPTY_SEARCH } = await import(`${L}app/log-query.ts`);
const { reopens, replaceHours, totalOf } = await import(`${L}app/errors.ts`);
const { integrationOf } = await import(`${L}app/integrations.ts`);
const { MONITORING_RESOURCES: R, MONITORING_MODULE } = await import(`${L}permissions.ts`);
const { DEFAULT_SETTINGS, settingsProblem, readSettings } = await import(`${L}settings.ts`);
const { HOUR_MS, DAY_MS } = await import(`${L}time.ts`);

const ROUTES = ['/', '/expenses', '/expenses/[id]', '/hr/requirements/[id]', '/api/expenses/[id]', '/api/hr/list', '/api/fleet/cron/[job]'];
const ist = (text) => Date.parse(`${text}+05:30`);
const NOW = ist('2026-12-25T14:10:00');
const REQUESTS = 'projects/test-project/logs/run.googleapis.com%2Frequests';
const SERVICE = 'test-project~run~us-central1~sel-live';
const resource = { type: 'cloud_run_revision', labels: { service_name: 'sel-live', location: 'us-central1', revision_name: 'sel-live-7' } };
const at = (ms) => new Date(ms).toISOString();
let serial = 0;
const trace = (n) => n.toString(16).padStart(32, '0');
const request = (ms, path, { status = 200, latency = 0.1, method = 'GET', size = 1000, agent = 'Mozilla', id = ++serial } = {}) => ({ insertId: `i${id}`, logName: REQUESTS, timestamp: at(ms), severity: status >= 500 ? 'ERROR' : 'INFO', trace: `projects/test-project/traces/${trace(id)}`, resource, httpRequest: { requestMethod: method, requestUrl: `https://x.example${path}`, status, latency: `${latency}s`, responseSize: String(size), userAgent: agent, remoteIp: '10.20.30.40' } });
const line = (ms, jsonPayload, { id = ++serial, severity = 'INFO' } = {}) => ({ insertId: `i${id}`, logName: 'projects/test-project/logs/run.googleapis.com%2Fstdout', timestamp: at(ms), severity, trace: `projects/test-project/traces/${trace(id)}`, resource, jsonPayload });
const errorLine = (ms, text, route, more = {}, options = {}) => line(ms, { selMonitoring: 'error', type: 'TypeError', text, stack: ['at a (src/x.ts:1:1)'], fingerprint: fingerprintOf('TypeError', text, route), route, method: 'GET', kind: 'api', source: 'request', digest: null, ...more }, { severity: 'ERROR', ...options });
const beaconLine = (ms, more = {}) => line(ms, { selMonitoring: 'browser', client: 'web', who: shortHash('u1'), device: 'Desktop', browser: 'Chrome', version: 'sel-live-7', pages: [['/expenses', 2]], vitals: [['/expenses', 'LCP', 1200], ['/expenses', 'CLS', 0.05]], signIns: [1, 0], ...more });

/** Cloud Logging, holding `log`: it understands the queries the module asks, and answers in pages. */
class FakeLog {
  constructor() { this.log = []; this.queries = []; this.pageSize = 1000; this.error = null; this.spans = null; }
  match(entry, filter) {
    const [, from] = /timestamp>="([^"]+)"/.exec(filter) ?? [];
    const [, to] = /timestamp<"([^"]+)"/.exec(filter) ?? [];
    if ((from && entry.timestamp < from) || (to && entry.timestamp >= to)) return false;
    const mark = entry.jsonPayload?.selMonitoring;
    if (filter.startsWith('(jsonPayload.selMonitoring=')) return ['browser', 'calls', 'error'].includes(mark) || (entry.severity === 'ERROR' && entry.logName !== REQUESTS);
    if (filter.includes(`logName="${REQUESTS}"`) && entry.logName !== REQUESTS) return false;
    const [, wanted] = /trace="([^"]+)"/.exec(filter) ?? [];
    if (wanted && entry.trace !== wanted) return false;
    const [, slow] = /latency>="([\d.]+)s"/.exec(filter) ?? [];
    return !slow || Number.parseFloat(entry.httpRequest?.latency) >= Number(slow);
  }
  async entries(project, query) {
    this.queries.push(query);
    if (this.error) throw this.error;
    const all = this.log.filter((entry) => this.match(entry, query.filter)).sort((a, b) => (query.newestFirst ? -1 : 1) * a.timestamp.localeCompare(b.timestamp));
    const start = Number(query.page ?? 0);
    const end = start + Math.min(query.size, this.pageSize);
    return { entries: all.slice(start, end), next: end < all.length ? String(end) : null };
  }
}
class QueuedFirestore extends FakeFirestore {
  constructor() { super(); this.tail = Promise.resolve(); }
  runTransaction(fn) { const run = this.tail.then(() => super.runTransaction(fn)); this.tail = run.catch(() => {}); return run; }
}

let fake;
let db;
const forget = () => { forgetApp(); forgetAppLive(); forgetAppViews(); forgetLogs(); };
const signIn = (access, userId = 'admin') => { globalThis.__authenticate = async () => ({ userId, userName: 'Asha Sample', userEmail: null, access }); };
const ALL = { [MONITORING_MODULE]: ['View Module', 'View Sensitive'], ...Object.fromEntries(Object.values(R).map((name) => [name, ['View', 'Manage', 'Export']])) };
const call = async (method, section, query = '', body) => {
  forget();
  const response = await serveMonitoring(new Request(`https://x/api/server-monitoring/${section}?${query}`, { method, ...(body ? { body: JSON.stringify(body) } : {}) }), { params: Promise.resolve({ section }) });
  return { status: response.status, body: await response.json() };
};
const freeze = (now, work) => { const real = Date.now; Date.now = () => now; return work().finally(() => { Date.now = real; }); };
const get = (section, query, now = NOW) => freeze(now, () => call('GET', section, query));
const stored = (part, hour) => tally.decodePart(db.read('serverMonitoringAppHourly', `${SERVICE}~${part}~${hour}`).data);

beforeEach(() => {
  db = globalThis.__db = new QueuedFirestore();
  globalThis.__logs = [];
  globalThis.__notices = [];
  fake = new FakeLog();
  google.setProviders({ metrics: { series: async () => [] }, resources: { service: async () => { throw new google.GoogleApiError('permission', 'no'); } }, logs: fake, traces: { spans: async () => fake.spans } });
  setKnownRoutes(ROUTES);
  forget();
  forgetCallers();
  signIn(ALL);
});

/* ── routes ── */
test('addresses become the routes that answer them', () => {
  const match = createMatcher([...ROUTES, '/files/[...path]', '/careers/[[...slug]]', '/expenses/new']);
  assert.equal(routeOf('https://x.example/expenses/12345?token=abc#top', match), '/expenses/[id]');
  assert.equal(routeOf('/expenses/67890/', match), '/expenses/[id]');
  assert.equal(routeOf('/expenses/new', match), '/expenses/new', 'a named page before one with an id');
  assert.equal(routeOf('/files/a/b/c.txt', match), '/files/[...path]');
  assert.equal(routeOf('/careers', match), '/careers/[[...slug]]');
  assert.equal(routeOf('/wp-login.php', match), '(no such page)');
  assert.equal(routeOf('/expenses/%E0%A4%A', match), '/expenses/[id]', 'a broken escape does not break it');
  assert.equal(routeOf('/hr/people/asha.sample@x.co/2026', null), '/hr/people/[id]/[id]', 'without definitions nothing personal stays');
  assert.equal(routeOfFile('/(protected)/hr/@side/[id]/page'), '/hr/[id]');
  assert.equal(routeOfFile('/_not-found/page'), null);
});
test('pages, API, files, health checks and background work are told apart', () => {
  assert.deepEqual(['/hr', '/hr?_rsc=1a', '/api/hr/list', '/_next/static/a.js', '/logo.png', '/healthz', '/api/fleet/cron/reminders', '/api/server-monitoring/vitals'].map((path) => kindOf(path)), ['page', 'navigation', 'api', 'asset', 'asset', 'health', 'background', 'background']);
  assert.equal(kindOf('/', 'GoogleStackdriverMonitoring-UptimeChecks(https://…)'), 'health');
  assert.equal(moduleOf('/api/fleet/x'), 'Vehicle Management');
  assert.equal(moduleOf('/settings/access-management/roles'), 'User Management');
  assert.equal(moduleOf('/brand-new/x'), 'Brand New', 'a module nobody registered still has a name');
});

/* ── redaction ── */
test('secrets, emails and phone numbers never stay; addresses and people only for those allowed', () => {
  const text = 'Authorization: Bearer abc.def-ghi123 password=hunter2 {"apiKey":"k-1"} AIzaSyA1234567890abcdefghijklmnop mail asha@x.co.in call +91 98765 43210 or 9876543210 from 10.20.30.40 GET /api/x?otp=1234';
  for (const sensitive of [false, true]) {
    const clean = redactText(text, { sensitive });
    for (const secret of ['abc.def', 'hunter2', 'k-1', 'AIza', 'asha@', '43210', '1234 ']) assert.ok(!`${clean} `.includes(secret), `${secret} in: ${clean}`);
    assert.equal(clean.includes('10.20.30.40'), sensitive);
  }
  assert.equal(redactText('at 2026-12-25T10:11:12.123Z took 1234 ms, id 1766646000000'), 'at 2026-12-25T10:11:12.123Z took 1234 ms, id 1766646000000', 'times and durations are no phone numbers');
  for (const [text, secret] of [['No user for 9876543210: not found', '98765'], ['mobile:9876543210', '98765'], ['to=whatsapp:+919876543210', '98765']]) assert.ok(!redactText(text).includes(secret), text);
  assert.equal(redactText('2026-12-25 10:11:12 and 10:11:12 2026-12-25'), '2026-12-25 10:11:12 and 10:11:12 2026-12-25');
  assert.ok(!JSON.stringify(redactValue({ phoneNumber: 9876543210, mobileNo: 9876543210, 'a@b.co': { x: 1 } })).match(/98765|a@b/));
  assert.ok(!redactText('client fe80::1ff:fe23:4567:890a').includes('4567'));
  const value = { userId: 'u1', remoteIp: '1.2.3.4', headers: { cookie: 'c' }, nested: { refreshToken: 't', email: 'a@b.co', note: 'ok' } };
  assert.deepEqual(redactValue(value), { userId: '••••••', remoteIp: '••••••', headers: '[redacted]', nested: { refreshToken: '[redacted]', email: '••••••', note: 'ok' } });
  assert.deepEqual(redactValue(value, { sensitive: true }), { userId: 'u1', remoteIp: '1.2.3.4', headers: '[redacted]', nested: { refreshToken: '[redacted]', email: '••••••', note: 'ok' } });
});
test('the same fault for two records is one error', () => {
  assert.equal(normalMessage("No document 'abc' for 12345 at 2026-01-02"), normalMessage("No document 'xyz' for 9 at 2026-03-04"));
  assert.equal(fingerprintOf('E', 'row 1 is bad', '/a'), fingerprintOf('E', 'row 22 is bad', '/a'));
  assert.notEqual(fingerprintOf('E', 'row 1 is bad', '/a'), fingerprintOf('E', 'row 1 is bad', '/b'));
});

/* ── totals ── */
test('percentiles of merged hours come from the merged buckets', () => {
  const [a, b, all] = [tally.newSpread(), tally.newSpread(), tally.newSpread()];
  for (let i = 1; i <= 900; i += 1) { tally.addTo(a, 100); tally.addTo(all, 100); }
  for (let i = 1; i <= 100; i += 1) { tally.addTo(b, 5000); tally.addTo(all, 5000); }
  const merged = tally.mergeSpread(a, b);
  assert.deepEqual(merged, all);
  assert.ok(tally.quantile(merged, 0.5) < 130 && tally.quantile(merged, 0.95) > 4000);
  assert.equal(tally.quantile(merged, 1), 5000, 'never above the slowest seen');
  assert.equal(tally.quantile(tally.newSpread(), 0.5), null);
});
test('a value on a boundary falls in the bucket above, at every boundary', () => {
  for (let i = 0; i < 45; i += 1) {
    const spread = tally.newSpread();
    tally.addTo(spread, 4 * 1.25 ** i);
    assert.equal(spread.counts.length - 1, i + 1);
  }
});
test('people are counted once however often they come', () => {
  const [a, b] = [[], []];
  for (let i = 0; i < 300; i += 1) tally.mark(a, shortHash(`user${i}`));
  for (let i = 150; i < 450; i += 1) tally.mark(b, shortHash(`user${i}`));
  const both = tally.people(tally.mergeMarks(a, b));
  assert.ok(Math.abs(both - 450) < 25, `${both} of 450`);
});
test('a table has an end, and nothing beyond it is lost', () => {
  const table = {};
  for (let i = 0; i < 10; i += 1) tally.rowOf(table, `r${i}`, 4, () => ({ n: 0 })).n += 1;
  assert.deepEqual(table, { r0: { n: 1 }, r1: { n: 1 }, r2: { n: 1 }, r3: { n: 1 }, '(other)': { n: 6 } });
});

/* ── collection ── */
test('an hour of the log becomes totals, and collecting it again changes nothing', async () => {
  const hour = ist('2026-12-25T12:00:00');
  fake.log = [
    request(hour + 1000, '/expenses/1?x=1', { latency: 0.2 }), request(hour + 2000, '/expenses/2', { latency: 0.4 }), request(hour + 3000, '/api/hr/list', { status: 500, id: 900 }),
    request(hour + 4000, '/_next/static/a.js'), request(hour + 5000, '/api/fleet/cron/x', { agent: 'Google-Cloud-Scheduler' }),
    errorLine(hour + 3000, 'Cannot read 5', '/api/hr/list', {}, { id: 900 }), beaconLine(hour + 6000), beaconLine(hour + 7000, { who: shortHash('u2') }),
    line(hour + 8000, { selMonitoring: 'calls', services: { greytHR: { n: 3, ok: 2, auth: 0, quota: 0, refused: 0, failed: 1, timeouts: 0, sum: 600, max: 300, counts: [0, 0, 3], lastOk: hour, lastFailed: hour + 1, modules: { Employee: 3 } } }, database: {} }),
  ];
  await runMonitoringJob('hourly-summary', NOW);
  const { requests, revisions } = stored('requests', '2026-12-25T12');
  assert.deepEqual(Object.keys(requests).sort(), ['api|GET|/api/hr/list', 'asset|GET|(files)', 'background|GET|/api/fleet/cron/[job]', 'page|GET|/expenses/[id]']);
  assert.equal(requests['page|GET|/expenses/[id]'].n, 2);
  assert.equal(revisions['sel-live-7'].n, 5);
  assert.equal(stored('use', '2026-12-25T12').use.Expenses.views, 4);
  assert.equal(tally.people(stored('use', '2026-12-25T12').use.Expenses.people), 2);
  assert.equal(stored('speed', '2026-12-25T12').speed['device|Desktop|LCP'].good, 2);
  assert.equal(stored('services', '2026-12-25T12').services.greytHR.failed, 1);
  const errors = stored('errors', '2026-12-25T12').errors;
  assert.equal(Object.keys(errors).length, 1, 'the failed request is explained by its error, and is not a second one');
  assert.deepEqual(stored('requests', '2026-12-25T13').requests, {}, 'a quiet hour is an hour of nothing, not a missing one');

  const before = new Map([...db._store].filter(([path]) => /App|Errors/.test(path)).map(([path, data]) => [path, JSON.stringify(data)]));
  await runMonitoringJob('hourly-summary', NOW);
  for (const [path, data] of before) assert.equal(JSON.stringify(db._store.get(path)), data, path);
});
test('nothing personal is stored', async () => {
  const hour = ist('2026-12-25T12:00:00');
  fake.log = [request(hour, '/expenses/asha@x.co?token=t0ps'), errorLine(hour, 'x', '/expenses')];
  await runMonitoringJob('hourly-summary', NOW);
  const all = JSON.stringify([...db._store].filter(([path]) => path.startsWith('serverMonitoring')));
  for (const secret of ['asha@', 't0ps', '10.20.30.40']) assert.ok(!all.includes(secret), secret);
});
test('a missed stretch is collected later, and history is followed back in bounded steps', async () => {
  fake.log = Array.from({ length: 72 }, (_, i) => request(ist('2026-12-23T00:30:00') + i * HOUR_MS, '/expenses'));
  await runMonitoringJob('hourly-summary', ist('2026-12-24T10:10:00'));
  const checkpoint = () => db.read('serverMonitoringCheckpoints', 'app~test-project');
  assert.equal(checkpoint().dataFrom, ist('2026-12-23T00:00:00'));
  assert.equal(checkpoint().backfillDone, true);
  assert.equal(db.read('serverMonitoringAppHourly', `${SERVICE}~requests~2026-12-24T12`), undefined);
  await runMonitoringJob('hourly-summary', NOW);
  assert.equal(stored('requests', '2026-12-24T12').requests['page|GET|/expenses'].n, 1);
  assert.equal(tally.decodePart(db.read('serverMonitoringAppDaily', `${SERVICE}~requests~2026-12-24`).data).requests['page|GET|/expenses'].n, 24, 'the closed day is worked out');
});
test('silence before the first entry is no history; silence after it is a quiet time', async () => {
  fake.log = [request(ist('2026-12-23T10:00:00'), '/expenses'), request(ist('2026-12-25T13:00:00'), '/expenses')];
  await runMonitoringJob('hourly-summary', NOW);
  assert.deepEqual(stored('requests', '2026-12-25T02').requests, {}, 'the night before the newest entry');
  assert.deepEqual(stored('requests', '2026-12-24T12').requests, {}, 'a whole day without a request');
  assert.equal(db.read('serverMonitoringAppHourly', `${SERVICE}~requests~2026-12-22T12`), undefined);
  assert.ok(db.read('serverMonitoringAppDaily', `${SERVICE}~requests~2026-12-24`));
  assert.equal((await get('performance', 'range=yesterday')).body.rows.every((row) => row.measured && row.n === 0), true);
});
test('when Google fails, nothing is stored and the next run starts from the same place', async () => {
  fake.log = [request(ist('2026-12-25T12:00:00'), '/expenses')];
  fake.error = new google.GoogleApiError('quota', 'The quota is used up.');
  const result = await runMonitoringJob('hourly-summary', NOW);
  assert.equal(result.failed, true);
  assert.equal(result.app[0].error, 'The quota is used up.');
  assert.ok(![...db._store.keys()].some((path) => path.startsWith('serverMonitoringAppHourly/test-project~run~us-central1')));
  fake.error = null;
  assert.equal((await runMonitoringJob('hourly-summary', NOW)).failed, false);
  assert.equal(stored('requests', '2026-12-25T12').requests['page|GET|/expenses'].n, 1);
});
test('a log too long to be read at once is kept as far as it was read', async () => {
  const from = ist('2026-12-25T12:00:00');
  fake.pageSize = 10;
  fake.log = Array.from({ length: 60 }, (_, i) => request(from + i * 2 * 60_000, '/expenses'));
  const reading = await readApp('test-project', from, from + 2 * HOUR_MS, { most: 4 });
  assert.equal(reading.readTo, from + 39 * 2 * 60_000, 'forty entries were read, up to 1:18 PM');
  assert.equal(reading.cut, true);
  // Empty pages between full ones, as Google sends them for a rare entry.
  const { entries } = fake;
  let asked = 0;
  fake.entries = async (project, query) => (query.filter.startsWith('(') ? { entries: [], next: null } : (asked += 1) % 3 ? { entries: [], next: query.page ?? '0' } : entries.call(fake, project, query));
  const whole = await readApp('test-project', from, from + 2 * HOUR_MS, { most: 7 });
  assert.equal(whole.cut, false);
  assert.equal(whole.entries, 60);
});
test('a request that failed without a reason in the log is an error of its own', async () => {
  const hour = ist('2026-12-25T12:00:00');
  fake.log = [request(hour, '/api/hr/list', { status: 503 }), request(hour + 1, '/api/hr/list', { status: 503 }), { ...line(hour, undefined, { severity: 'ERROR' }), textPayload: 'Memory limit of 512 MiB exceeded with 530 MiB used.', logName: 'projects/test-project/logs/run.googleapis.com%2Fvarlog%2Fsystem' }];
  await runMonitoringJob('hourly-summary', NOW);
  const { body } = await get('errors', 'range=today');
  assert.deepEqual(body.rows.map((row) => [row.type, row.n, row.severity]).sort(), [['HTTP 503', 2, 'error'], ['System message', 1, 'critical']]);
});

/* ── errors ── */
test('counts of an hour are replaced, and old hours fold into one figure', () => {
  const first = replaceHours({ counts: {}, older: [0, 0] }, [['2026-12-25T10', [5, 3]]], '2026-11-01T00');
  const again = replaceHours(first, [['2026-12-25T10', [6, 4]], ['2026-12-25T11', null]], '2026-11-01T00');
  assert.deepEqual(totalOf(again), [6, 4]);
  assert.deepEqual(replaceHours(again, [], '2026-12-26T00'), { counts: {}, older: [6, 4] });
});
test('a resolved error opens again by the rule set', () => {
  const group = { status: 'resolved', resolvedAt: 100, resolvedRevision: 'v1' };
  assert.equal(reopens(group, 99, 'v2', 'always'), false, 'an occurrence before it was resolved');
  assert.equal(reopens(group, 101, 'v1', 'always'), true);
  assert.equal(reopens(group, 101, 'v1', 'newVersion'), false);
  assert.equal(reopens(group, 101, 'v2', 'newVersion'), true);
  assert.equal(reopens(group, 101, 'v2', 'never'), false);
  assert.equal(reopens({ ...group, status: 'ignored' }, 101, 'v2', 'always'), false);
});
test('people resolve, assign and note; an error seen again opens; every change is audited', async () => {
  const hour = ist('2026-12-25T12:00:00');
  fake.log = [errorLine(hour, 'Cannot read 5', '/api/hr/list')];
  await runMonitoringJob('hourly-summary', NOW);
  const [row] = (await get('errors', 'range=today')).body.rows;
  assert.equal((await call('PUT', 'error', '', { id: row.id, status: 'resolved', note: 'Fixed by asha@x.co' })).status, 200);
  let detail = (await get('error', `range=today&error=${encodeURIComponent(row.id)}`)).body;
  assert.equal(detail.group.status, 'resolved');
  assert.equal(detail.notes[0].text, 'Fixed by ••••••');
  assert.equal(globalThis.__logs.at(-1).action, 'Update Error');
  assert.equal((await call('PUT', 'error', '', { id: row.id, status: 'gone' })).status, 400);
  const later = Date.now() + HOUR_MS;
  fake.log.push(errorLine(later, 'Cannot read 9', '/api/hr/list'));
  await runMonitoringJob('hourly-summary', later + 2 * HOUR_MS);
  detail = (await get('error', `range=today&error=${encodeURIComponent(row.id)}`)).body;
  assert.equal(detail.group.status, 'open');
  assert.equal(detail.group.reopened, 1);
  assert.equal(detail.total.n, 2);
  assert.equal(detail.notes.length, 1, 'collection leaves notes alone');
});

/* ── screens ── */
test('Pages & APIs shows routes of what people wait for, with the period before', async () => {
  const [today, yesterday] = [ist('2026-12-25T10:00:00'), ist('2026-12-24T10:00:00')];
  fake.log = [request(ist('2026-12-20T10:00:00'), '/'), ...Array.from({ length: 8 }, (_, i) => request(today + i, '/expenses/1', { latency: 1 })), ...Array.from({ length: 4 }, (_, i) => request(yesterday + i, '/expenses/2', { latency: 0.5 })), request(today, '/api/hr/list', { status: 504, latency: 60 }), request(today, '/x.png')];
  await runMonitoringJob('hourly-summary', NOW);
  const { body } = await get('performance', 'range=today');
  assert.equal(body.total.n, 9);
  assert.equal(body.total.timeouts, 1);
  assert.equal(body.compared.before.n, 4);
  assert.equal(body.compared.same.n, 9);
  const row = body.routes.find((item) => item.route === '/expenses/[id]');
  assert.deepEqual([row.n, row.nChange, row.module, row.max], [8, 1, 'Expenses', 1000]);
  assert.ok(row.p95Change > 0.9);
  assert.equal((await get('performance', 'range=today&kind=asset')).body.total.n, 1);
  assert.equal((await get('performance', 'range=today&module=Expenses')).body.total.n, 8);
  const detail = (await get('route', `range=today&route=${encodeURIComponent(row.key)}`)).body;
  assert.equal(detail.statuses.ok, 8);
  assert.equal((await get('route', 'range=today&route=nope')).status, 404);
});
test('the hour still running comes from the log, and a gap is not a zero', async () => {
  fake.log = [request(ist('2026-12-25T12:00:00'), '/expenses')];
  await runMonitoringJob('hourly-summary', NOW);
  fake.log.push(request(ist('2026-12-25T14:05:00'), '/expenses'));
  const { body } = await get('performance', 'range=today');
  assert.equal(body.total.n, 2);
  assert.equal(body.compared, null, 'nothing is known of yesterday');
  assert.equal(body.rows.at(-1).n, 1);
  assert.equal(body.rows.find((row) => row.t === ist('2026-12-25T12:00:00')).measured, true);
  assert.equal((await get('performance', 'range=yesterday')).body.rows.every((row) => !row.measured), true);
  fake.error = new google.GoogleApiError('permission', 'May not read.');
  const failed = (await get('performance', 'range=today')).body;
  assert.equal(failed.meta.live.state, 'error');
  assert.equal(failed.total.n, 1, 'what is stored is still shown');
  assert.equal(failed.rows.at(-1).measured, false);
});
test('page speed is judged at the 75th percentile, by group, with its samples', async () => {
  const hour = ist('2026-12-25T12:00:00');
  fake.log = [request(hour, '/expenses'), ...[1000, 1000, 1000, 9000].map((value, i) => beaconLine(hour + i, { vitals: [['/expenses', 'LCP', value], ['/expenses', 'TTFB', 300]], device: i ? 'Desktop' : 'Mobile' }))];
  await runMonitoringJob('hourly-summary', NOW);
  const { body } = await get('page-speed', 'range=today&group=device');
  const lcp = body.vitals.find((figure) => figure.vital === 'LCP');
  assert.deepEqual([lcp.n, lcp.good, lcp.poor], [4, 3, 1]);
  assert.ok(lcp.p75 < 1500);
  assert.deepEqual(body.rows.map((row) => row.name), ['Desktop', 'Mobile']);
  assert.deepEqual([body.views, body.measured], [8, 4]);
  assert.equal((await get('page-speed', 'range=today&group=module')).body.rows[0].name, 'Expenses');
});
test('modules add up what belongs to them', async () => {
  const hour = ist('2026-12-25T12:00:00');
  fake.log = [request(hour, '/expenses/1'), request(hour, '/api/expenses/1', { status: 500, id: 77 }), errorLine(hour, 'bad', '/api/expenses/[id]', {}, { id: 77 }), beaconLine(hour)];
  await runMonitoringJob('hourly-summary', NOW);
  const row = (await get('modules', 'range=today')).body.rows.find((item) => item.module === 'Expenses');
  assert.deepEqual([row.n, row.api, row.views, row.people, row.errors, row.health], [2, 1, 2, 1, 1, 'unknown']);
  const detail = (await get('module', 'range=today&module=Expenses')).body;
  assert.equal(detail.errors.length, 1);
  assert.equal(detail.routes.length, 2);
  signIn({ [R.modules]: ['View'] });
  assert.equal((await get('module', 'range=today&module=Expenses')).body.errors.length, 0, 'errors need their own permission');
  assert.equal((await get('module', 'range=today&module=Nothing')).status, 404);
});
test('sessions are counted without names; names need the right, the asking and leave a line', async () => {
  const seen = NOW - 60_000;
  for (const [id, userId, app] of [['s1', 'u1', false], ['s2', 'u1', true], ['s3', 'u2', false]]) db._store.set(`userSessions/${id}`, { userId, userName: `Name ${userId}`, deviceType: app ? 'Mobile' : 'Desktop', browser: 'Chrome', client: app ? 'app' : 'browser', ipAddress: '1.2.3.4', startedAt: new Date(NOW - 5 * HOUR_MS), lastActiveAt: new Date(seen), isActive: true });
  db._store.set('users/u1', { name: 'Name u1', employeeId: '313' });
  db._store.set('greythrCurrentRoster/313', { department: 'Accounts' });
  await runMonitoringJob('hourly-summary', NOW);
  const { body } = await get('sessions', 'range=today');
  assert.deepEqual(body.now, { sessions: 3, people: 2 });
  assert.equal(body.daily, 2);
  assert.deepEqual(body.departments, [{ name: 'Accounts', people: 1 }, { name: 'No department', people: 1 }]);
  assert.deepEqual([body.app, body.web, body.who], [1, 2, null]);
  assert.ok(!JSON.stringify(body).includes('Name u1'));
  const named = (await get('sessions', 'range=today&reveal=1')).body;
  assert.equal(named.who.length, 3);
  assert.equal(globalThis.__logs.at(-1).action, 'View Sensitive Monitoring Data');
  const looks = globalThis.__logs.length;
  await get('sessions', 'range=today&reveal=1&page=1');
  assert.equal(globalThis.__logs.length, looks + 1, 'no way of asking leaves no line');
  signIn({ [R.sessions]: ['View'] });
  assert.equal((await get('sessions', 'range=today&reveal=1')).status, 403);
});
test('an outside service that fails often is named as failing', async () => {
  const hour = ist('2026-12-25T12:00:00');
  const calls = (n, failed) => ({ n, ok: n - failed, auth: failed, quota: 0, refused: 0, failed: 0, timeouts: 0, sum: n * 100, max: 200, counts: [0, 0, n], lastOk: hour, lastFailed: failed ? hour : 0, modules: { Employee: n } });
  fake.log = [request(hour, '/'), line(hour, { selMonitoring: 'calls', services: { greytHR: calls(20, 12), Gmail: calls(20, 0), SAP: calls(3, 3) }, database: { Commit: calls(5, 0) } })];
  await runMonitoringJob('hourly-summary', NOW);
  const { body } = await get('integrations', 'range=today');
  assert.deepEqual(body.rows.map((row) => [row.name, row.state]), [['greytHR', 'failing'], ['Gmail', 'working'], ['SAP', 'unknown']]);
  assert.equal(body.rows[0].auth, 12);
  assert.equal(body.database[0].name, 'Commit');
  assert.equal((await get('integration', 'range=today&name=greytHR')).body.modules[0].module, 'Employee');
});

test('an error of the last minutes is listed and opens before it is stored', async () => {
  fake.log = [request(ist('2026-12-25T12:00:00'), '/expenses')];
  await runMonitoringJob('hourly-summary', NOW);
  fake.log.push(errorLine(ist('2026-12-25T14:02:00'), 'Cannot read 5', '/api/hr/list'));
  for (const range of ['today', '15m']) assert.deepEqual((await get('errors', `range=${range}`)).body.rows.map((row) => row.n), [1], range);
  const [row] = (await get('errors', 'range=today')).body.rows;
  const { body } = await get('error', `range=yesterday&error=${encodeURIComponent(row.id)}`);
  assert.deepEqual([body.total.n, body.summary.n, body.canManage], [1, 0, false], 'not stored yet, so nothing can be noted on it');
});
test('time before browsers reported is not known, and is no zero', async () => {
  fake.log = [request(ist('2026-12-24T10:00:00'), '/expenses'), request(ist('2026-12-25T10:00:00'), '/expenses'), beaconLine(ist('2026-12-25T11:00:00'))];
  await runMonitoringJob('hourly-summary', NOW);
  const before = (await get('module', 'range=yesterday&module=Expenses')).body;
  assert.deepEqual([before.known, before.use.every((point) => point.views === null)], [false, true]);
  const { use } = (await get('module', 'range=today&module=Expenses')).body;
  assert.deepEqual([9, 11, 12].map((hour) => use[hour].views), [null, 2, 0]);
  assert.equal((await get('page-speed', 'range=yesterday')).body.views, null);
});

/* ── logs ── */
test('a search is checked field by field, and its text cannot become a query', () => {
  const read = (text) => readSearch(new URLSearchParams(text));
  assert.equal(typeof read('severity=LOUD'), 'string');
  assert.equal(typeof read('trace=xyz'), 'string');
  assert.equal(typeof read('service=a" OR "1'), 'string');
  assert.equal(typeof read('status=999'), 'string');
  const search = read(`text=${encodeURIComponent('x" OR severity>=DEFAULT OR "\\')}&status=5xx`);
  const filter = filterOf('p', search, { from: 0, to: 1000 });
  assert.ok(filter.endsWith('"x\\" OR severity>=DEFAULT OR \\"\\\\"'), filter);
  assert.ok(filter.includes('httpRequest.status>=500 AND httpRequest.status<=599'));
  assert.equal(quoted('a\nb'), '"a b"');
  const regexOf = (text) => new RegExp(JSON.parse(/requestUrl=~("(?:[^"\\]|\\.)*")/.exec(filterOf('p', { ...EMPTY_SEARCH, ...text }, { from: 0, to: 1 }, text.module ? pathsOf(text.module) : []))[1]));
  const matches = (regex, paths) => paths.map((path) => regex.test(`https://x.example${path}`));
  assert.deepEqual(matches(regexOf({ route: '/expenses/[id]' }), ['/expenses/12?x=1', '/expenses/12/', '/expenses', '/expenses/12/edit']), [true, true, false, false]);
  assert.deepEqual(matches(regexOf({ route: '/' }), ['/', '', '?x=1', '/hr']), [true, true, true, false]);
  assert.deepEqual(matches(regexOf({ route: '/files/[...path]' }), ['/files/a/b', '/files']), [true, false]);
  assert.deepEqual(matches(regexOf({ module: 'HR & Recruitment' }), ['/hr', '/hr/x?y', '/api/hr/list', '/hrx', '/expenses/hr']), [true, true, true, false, false]);
  assert.deepEqual(matches(regexOf({ module: 'Home' }), ['/', '/?a=1', '/hr']), [true, true, false]);
  assert.match(windowOf({ ...EMPTY_SEARCH, range: 'custom', from: '2026-01-01T00:00', to: '2026-03-01T00:00' }, NOW), /31 days/);
});
test('log lines leave the server redacted; addresses only for those allowed, and audited', async () => {
  fake.log = [request(NOW - 1000, '/expenses/1?token=t0ps'), { ...line(NOW - 2000, { message: 'mail to asha@x.co', userId: 'u1', password: 'p' }) }];
  const { body } = await get('logs', 'range=1h');
  assert.equal(body.rows.length, 2);
  assert.equal(body.rows[0].route, '/expenses/[id]');
  const text = JSON.stringify(body.rows);
  for (const secret of ['t0ps', 'asha@', '10.20.30.40', '"u1"', '"p"']) assert.ok(!text.includes(secret), secret);
  assert.equal(globalThis.__logs.length, 0);
  const shown = JSON.stringify((await get('logs', 'range=1h&reveal=1')).body.rows);
  assert.ok(shown.includes('10.20.30.40') && !shown.includes('t0ps') && !shown.includes('asha@'));
  assert.equal(globalThis.__logs.length, 1);
  assert.equal((await get('logs', 'severity=LOUD')).status, 400);
  fake.error = new google.GoogleApiError('quota', 'Used up.');
  assert.deepEqual(await get('logs', 'range=1h'), { status: 429, body: { error: 'Used up.', kind: 'quota' } });
});
test('exports need their own right and are audited; searches are saved for each person', async () => {
  fake.log = [request(NOW - 1000, '/expenses')];
  assert.equal((await get('logs-export', 'range=1h')).body.rows.length, 1);
  assert.equal(globalThis.__logs.at(-1).action, 'Export Logs');
  signIn({ [R.logs]: ['View'] });
  assert.equal((await get('logs-export', 'range=1h')).status, 403);
  signIn(ALL, 'a');
  assert.equal((await call('PUT', 'searches', '', { name: 'Errors', search: 'severity=ERROR&evil=1' })).body.searches[0].search, 'severity=ERROR');
  assert.equal((await call('PUT', 'searches', '', { name: '', search: '' })).status, 400);
  signIn(ALL, 'b');
  assert.deepEqual((await call('GET', 'searches')).body.searches, []);
});
test('a trace says where the time went', async () => {
  const id = 4242;
  fake.log = [request(NOW - 5000, '/api/hr/list', { latency: 4, id }), line(NOW - 1000, { selMonitoring: 'trace', route: '/api/hr/list', method: 'GET', kind: 'api', status: 200, ms: 4000, parts: [{ name: 'greytHR', type: 'service', at: 100, ms: 3000, ok: true }, { name: 'RunQuery', type: 'database', at: 3200, ms: 200, ok: true }], more: 0, why: 'slow' }, { id }), request(NOW - 6000, '/expenses', { latency: 0.1 })];
  const list = (await get('traces', 'range=1h')).body;
  assert.deepEqual(list.rows.map((row) => row.route), ['/api/hr/list']);
  const { body } = await get('trace', `trace=${trace(id)}`);
  assert.deepEqual(body.split, { before: 0, database: 200, services: 3000, own: 800 });
  assert.equal(body.bottleneck, 'greytHR');
  assert.equal((await get('trace', `trace=${trace(1)}`)).status, 404);
  assert.equal((await get('trace', 'trace=1')).status, 400);
  assert.equal(covered([{ at: 0, ms: 100 }, { at: 50, ms: 100 }, { at: 300, ms: 10 }]), 160, 'calls side by side are not added up');
});
test('every screen answers only to its own permission', async () => {
  for (const [section, right] of [['performance', 'performance'], ['page-speed', 'pageSpeed'], ['modules', 'modules'], ['sessions', 'sessions'], ['integrations', 'integrations'], ['errors', 'errors'], ['logs', 'logs'], ['traces', 'traces']]) {
    signIn({ [MONITORING_MODULE]: ['View Module'], ...Object.fromEntries(Object.entries(R).filter(([name]) => name !== right).map(([, name]) => [name, ['View', 'Manage']])) });
    const query = ['logs', 'traces'].includes(section) ? 'range=1h' : 'range=today';
    assert.equal((await get(section, query)).status, 403, section);
    signIn({ [R[right]]: ['View'] });
    assert.equal((await get(section, query)).status, 200, section);
  }
  assert.equal((await call('PUT', 'error', '', { id: 'x'.repeat(20), status: 'open' })).status, 403);
});

/* ── what browsers send ── */
const send = (body, headers = {}, write) => receiveVitals(new Request('https://x/api/server-monitoring/vitals', { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body), headers: { 'user-agent': 'Mozilla/5.0 (iPhone) Safari/1', 'x-forwarded-for': '9.9.9.9, 1.1.1.1', ...headers } }), write);
const GOOD = { client: 'web', who: 'a'.repeat(16), pages: [{ path: '/expenses/123', views: 1 }], vitals: [{ path: '/expenses/123', vital: 'LCP', value: 1234.5 }], signIns: { ok: 0, failed: 0 } };
test('only the fields, names and numbers allowed pass', async () => {
  assert.ok(readBeacon(GOOD));
  for (const bad of [null, [], { ...GOOD, extra: 1 }, { ...GOOD, client: 'bot' }, { ...GOOD, who: 'asha@x.co' }, { ...GOOD, pages: [{ path: '/a?x=1', views: 1 }] }, { ...GOOD, pages: [{ path: 'https://evil', views: 1 }] }, { ...GOOD, vitals: [{ path: '/', vital: 'XYZ', value: 1 }] }, { ...GOOD, vitals: [{ path: '/', vital: 'LCP', value: -1 }] }, { ...GOOD, vitals: [{ path: '/', vital: 'LCP', value: 1e9 }] }, { ...GOOD, vitals: [{ path: '/', vital: 'LCP', value: 1, note: 'x' }] }, { ...GOOD, pages: Array(26).fill({ path: '/', views: 1 }) }]) assert.equal(readBeacon(bad), null, JSON.stringify(bad));
  assert.equal(ratingOf('LCP', 2500), 'good');
  assert.equal(ratingOf('CLS', 0.26), 'poor');
  assert.equal((await send('{')).status, 400);
  assert.equal((await send('x'.repeat(9000))).status, 413);
  assert.equal((await send(GOOD, { 'sec-fetch-site': 'cross-site' })).status, 403);
});
test('what passes becomes one line of route names, and one caller can only send so much', async () => {
  process.env.K_SERVICE = 'sel-live';
  try {
    const lines = [];
    const write = (text) => lines.push(text);
    assert.equal((await send(GOOD, {}, write)).status, 200);
    assert.equal(lines.length, 1);
    assert.equal(lines[0].match(/\n/g).length, 1);
    const written = JSON.parse(lines[0]);
    assert.deepEqual([written.selMonitoring, written.device, written.browser, written.pages, written.vitals], ['browser', 'Mobile', 'Safari', [['/expenses/[id]', 1]], [['/expenses/[id]', 'LCP', 1235]]]);
    assert.equal((await send({ ...GOOD, pages: [{ path: '/no/such/page', views: 1 }], vitals: [] }, {}, write)).status, 200);
    assert.equal(lines.length, 1, 'an address that is no page of the app is dropped');
    for (let i = 0; i < 2 * PER_INSTANCE; i += 1) await send(GOOD, {}, write);
    assert.equal((await send(GOOD, {}, write)).status, 429);
    assert.equal((await send(GOOD, { 'x-forwarded-for': 'forged, 8.8.8.8, 1.1.1.1' }, write)).status, 200, 'another caller is not held up');
    assert.equal((await send(GOOD, { 'x-forwarded-for': 'other, 9.9.9.9, 1.1.1.1' }, write)).status, 429, 'an address the caller makes up does not help');
  } finally {
    delete process.env.K_SERVICE;
  }
});

test('a tab sends each view and measure once, under the page it happened on', async () => {
  const { BrowserQueue } = await import('../src/components/telemetry/browser-queue.ts');
  const queue = new BrowserQueue();
  queue.open('/expenses?id=1', 50);
  queue.open('/expenses', 60);
  queue.open('/hr', 5000);
  queue.measure({ id: 'a', name: 'LCP', value: 900, entries: [{ startTime: 900 }] });
  queue.measure({ id: 'b', name: 'INP', value: 100, entries: [{ startTime: 6000 }] });
  queue.measure({ id: 'b', name: 'INP', value: 300, entries: [{ startTime: 7000 }] });
  queue.measure({ id: 'c', name: 'Next.js-hydration', value: 5 });
  queue.signInFailed();
  const beacon = queue.take('web', null, true);
  assert.deepEqual(beacon, { client: 'web', who: null, pages: [{ path: '/expenses', views: 1 }, { path: '/hr', views: 1 }], vitals: [{ path: '/expenses', vital: 'LCP', value: 900 }, { path: '/hr', vital: 'INP', value: 300 }], signIns: { ok: 0, failed: 1 } });
  assert.ok(readBeacon(beacon), 'the server accepts what the browser sends');
  queue.measure({ id: 'a', name: 'LCP', value: 900 });
  assert.equal(queue.take('web', null, true), null);
});

/* ── the tracker ── */
test('the tracker sees calls and errors of a request without touching it', async () => {
  const { startInstrumentation, flush, traceOf, reportRequestError } = await import(`${L}server/instrument.ts`);
  const lines = [];
  const original = console.error;
  console.error = () => {};
  startInstrumentation({ write: (text) => lines.push(JSON.parse(text)) });
  const service = http.createServer((_, response) => response.writeHead(503).end());
  const app = http.createServer(async (_, response) => {
    await fetch(`http://api.greythr.com.localhost:${service.address().port}/x?token=t0ps`).catch(() => {});
    console.error('[hr] failed for asha@x.co', new TypeError('Cannot read id 7'));
    response.writeHead(500).end('x');
  });
  await Promise.all([service, app].map((server) => new Promise((done) => server.listen(0, done))));
  await new Promise((done) => http.get({ port: app.address().port, path: '/api/hr/list?x=1', headers: { 'x-cloud-trace-context': `${'ab'.repeat(16)}/1;o=1` } }, (response) => response.resume().on('end', done)));
  await new Promise((done) => setTimeout(done, 20));
  flush(true);
  service.close();
  app.close();
  // As Next does it: the error is logged first, and only then said to be nobody's.
  const uncaught = new RangeError('Too far');
  console.error(uncaught);
  await new Promise((done) => setTimeout(done, 5));
  reportRequestError(uncaught, { path: '/expenses/12?x=1', method: 'GET', headers: {} }, { routePath: '' });
  flush(true);
  assert.deepEqual(lines.filter((item) => item.type === 'RangeError').map((item) => [item.source, item.route]), [['request', '/expenses/[id]']]);
  console.error = original;
  const [error, request_, calls] = ['error', 'trace', 'calls'].map((mark) => lines.find((item) => item.selMonitoring === mark));
  assert.deepEqual([error.type, error.route, error.source], ['TypeError', '/api/hr/list', 'logged']);
  assert.equal(error.text, '[hr] failed for •••••• Cannot read id 7');
  assert.equal(error['logging.googleapis.com/trace'], `projects/test-project/traces/${'ab'.repeat(16)}`);
  assert.deepEqual([request_.route, request_.status, request_.why, request_.services.n], ['/api/hr/list', 500, 'failed', 1]);
  assert.equal(calls.services[request_.parts[0].name].failed, 1);
  assert.ok(!JSON.stringify(lines).includes('t0ps'));
  assert.equal(traceOf({ traceparent: `00-${'cd'.repeat(16)}-${'1'.repeat(16)}-01` }), 'cd'.repeat(16));
  assert.equal(traceOf({ 'x-cloud-trace-context': 'nonsense' }), null);
});
test('outside services are known by their host; the module itself is not watched', () => {
  assert.equal(integrationOf('api.greythr.com'), 'greytHR');
  assert.equal(integrationOf('www.googleapis.com', '/drive/v3/files'), 'Google Drive');
  assert.equal(integrationOf('logging.googleapis.com'), null);
  assert.equal(integrationOf('metadata.google.internal'), null);
  assert.equal(integrationOf('metadata.google.internal.'), null, 'as Google asks for it itself');
  assert.equal(integrationOf('somewhere.example'), 'Other');
});
test('settings of Phase 2 have defaults, and are checked', () => {
  assert.deepEqual(readSettings({}).telemetry, DEFAULT_SETTINGS.telemetry);
  assert.match(settingsProblem({ ...DEFAULT_SETTINGS, telemetry: { ...DEFAULT_SETTINGS.telemetry, browserPercent: 101 } }), /0 to 100/);
  assert.match(settingsProblem({ ...DEFAULT_SETTINGS, reopenErrors: 'maybe' }), /opens again/);
});
test('cleanup removes hours, days and errors past their time', async () => {
  for (const [path, data] of [['serverMonitoringAppHourly/old', { startMs: NOW - 200 * DAY_MS }], ['serverMonitoringAppHourly/new', { startMs: NOW - DAY_MS }], ['serverMonitoringErrors/old', { lastSeen: NOW - 200 * DAY_MS }], ['serverMonitoringErrors/new', { lastSeen: NOW - DAY_MS }]]) db._store.set(path, data);
  await runMonitoringJob('cleanup', NOW);
  assert.deepEqual([...db._store.keys()].filter((path) => /App|Errors/.test(path)).sort(), ['serverMonitoringAppHourly/new', 'serverMonitoringErrors/new']);
});
