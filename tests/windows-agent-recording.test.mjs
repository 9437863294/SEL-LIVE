/**
 * How the server records a working day: sessions opened, carried over, closed and reopened, and
 * what an upload adds to them. The real server code on a database in memory.
 *
 * Run: node --experimental-strip-types --import ./tests/helpers/windows-agent-hooks.mjs --test tests/windows-agent-recording.test.mjs
 */

import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

import { FakeFirestore } from './helpers/fake-firestore.mjs';

const server = await import('../src/lib/windows-agent-server.ts');
const { splitSpansByWorkDate, isAttendedSpan, endOfWorkDate, withIdleRuns } = await import('../src/lib/windows-agent-rules.ts');
const logout = await import('../src/app/api/windows-agent/session/logout/route.ts');
const batchRoute = await import('../src/app/api/windows-agent/activity/batch/route.ts');
const resolveLogin = await import('../src/app/api/windows-agent/resolve-login/route.ts');

const DAY = '2026-12-21';
const NEXT = '2026-12-22';
const at = (clock, day = DAY) => new Date(`${day}T${clock}${clock.length === 5 ? ':00' : ''}+05:30`);
const isoAt = (clock, day = DAY) => at(clock, day).toISOString();

const SECRET = 'a-device-secret';
const secretHash = await server.hashDeviceSecret(SECRET);

/* The server remembers policies and departments for a while; each test starts after that. */
const realNow = Date.now;
let ahead = 0;
Date.now = () => realNow() + ahead;

let db;
beforeEach(() => {
  ahead += 11 * 60_000;
  db = new FakeFirestore({ serialTransactions: true });
  globalThis.__db = db;
  for (const id of ['pc1', 'pc2']) {
    db.seed('windowsDevices', id, {
      deviceName: id.toUpperCase(), status: 'ACTIVE', facts: { hostname: id }, deviceSecretHash: secretHash, secretVersion: 1,
      departmentId: null, departmentName: null, assignedUserIds: [], agentVersion: '1.4.0', updateRing: 'BROAD',
      lastLoginAt: null, lastLogoutAt: null, lastHeartbeatAt: null,
    });
  }
  for (const id of ['asha', 'binod']) db.seed('users', id, { name: id, email: `${id}@test`, status: 'Active' });
});

const read = {
  session: (id) => db.read('windowsSessions', id),
  day: (user = 'asha', day = DAY) => db.read('windowsDailyActivity', `${user}__${day}`),
  device: (id = 'pc1') => ({ id, ...db.read('windowsDevices', id) }),
  sessions: () => [...db._store].filter(([path]) => path.startsWith('windowsSessions/')).map(([path, data]) => ({ id: path.split('/')[1], ...data })),
  events: () => [...db._store.keys()].filter((path) => path.startsWith('windowsActivityEvents/')).length,
};
const person = async (id) => server.resolveAgentUser(id);
const signIn = async (user, pc, now) =>
  server.openOrResumeSession({ user: await person(user), device: read.device(pc), agentVersion: '1.4.0', ipAddress: null, offlineLogin: false, now });

let serial = 0;
/** `span('09:00', '09:10')` at work in Excel; `idle` seconds, or a lock. */
const span = (from, to, extra = {}) => ({
  spanId: extra.spanId ?? `s${(serial += 1)}`,
  eventType: extra.eventType ?? 'APP_ACTIVE',
  processName: extra.process ?? 'excel.exe',
  applicationName: null,
  startedAt: from instanceof Date ? from.toISOString() : isoAt(from),
  endedAt: to instanceof Date ? to.toISOString() : isoAt(to),
  idleSeconds: extra.idle ?? 0,
  recordedOffline: false,
});
const send = (sessionId, spans, now, { user = 'asha', pc = 'pc1' } = {}) =>
  server.ingestActivityBatch({ sessionId, device: read.device(pc), userId: user, rawSpans: spans, now });
const beat = async (sessionId, now, { user = 'asha', pc = 'pc1', ...input } = {}) =>
  server.recordHeartbeat({
    device: read.device(pc), user: await person(user), ipAddress: null, now,
    input: { sessionId, sentAt: now.toISOString(), presence: 'ACTIVE', processName: 'excel.exe', applicationName: null, agentVersion: '1.4.0', queuedSpanCount: 0, idleSeconds: 0, ...input },
  });
const end = (sessionId, now, options = {}) =>
  server.endSession({ sessionId, deviceId: options.pc ?? 'pc1', endReason: options.reason ?? 'USER_SIGNOUT', endedAt: options.endedAt ?? now.toISOString(), now });

/** The day's logged-in time is its sessions' own, whatever happened to them; and no bucket is below zero. */
const checkDay = (user = 'asha', day = DAY) => {
  const sum = (field) => read.sessions().filter((s) => s.userId === user && s.workDate === day).reduce((total, s) => total + s[field], 0);
  const record = read.day(user, day);
  assert.equal(record.sessionSeconds, sum('totalSeconds'), 'logged-in time is the sum of the sessions');
  for (const bucket of ['activeSeconds', 'idleSeconds', 'extendedIdleSeconds', 'lockedSeconds', 'offlineSeconds']) {
    assert.equal(record[bucket] ?? 0, sum(bucket), `${bucket} is the sum of the sessions`);
    assert.ok((record[bucket] ?? 0) >= 0, `${bucket} is not negative`);
  }
  for (const s of [...read.sessions().filter((s) => s.userId === user && s.workDate === day), { ...record, totalSeconds: record.sessionSeconds, id: 'the day' }]) {
    const inside = (s.activeSeconds ?? 0) + (s.idleSeconds ?? 0) + (s.extendedIdleSeconds ?? 0) + (s.lockedSeconds ?? 0);
    assert.ok(s.totalSeconds >= inside, `${s.id}: ${s.totalSeconds}s logged in holds ${inside}s`);
  }
};

/* ── The rules ───────────────────────────────────────────────────────────────────────────────── */

test('a work date ends at midnight in India', () => {
  assert.equal(endOfWorkDate(DAY).toISOString(), '2026-12-21T18:30:00.000Z');
  assert.equal(endOfWorkDate('2026-12-31').toISOString(), '2026-12-31T18:30:00.000Z');
});

test('a span over midnight is cut in two, its idle time in proportion', () => {
  const whole = { spanId: 'x', eventType: 'APP_ACTIVE', startedAt: at('23:55'), endedAt: at('00:05', NEXT), durationSeconds: 600, idleSeconds: 200 };
  const parts = splitSpansByWorkDate([whole]);
  assert.deepEqual([...parts.keys()], [DAY, NEXT]);
  assert.equal(parts.get(DAY)[0].durationSeconds, 300);
  assert.equal(parts.get(DAY)[0].idleSeconds, 100);
  assert.equal(parts.get(NEXT)[0].idleSeconds, 100);
});

test('a lock, and a window that took the focus by itself, are nobody at the computer', () => {
  assert.equal(isAttendedSpan({ eventType: 'LOCK', durationSeconds: 600, idleSeconds: 0 }), false);
  assert.equal(isAttendedSpan({ eventType: 'APP_ACTIVE', durationSeconds: 600, idleSeconds: 595 }), false);
  assert.equal(isAttendedSpan({ eventType: 'APP_ACTIVE', durationSeconds: 600, idleSeconds: 500 }), true);
  assert.equal(isAttendedSpan({ eventType: 'APP_ACTIVE', durationSeconds: 5, idleSeconds: 0 }), true);
});

test('an idle stretch is counted across spans, and work in between starts it again', () => {
  const idle = (from, to) => ({ eventType: 'APP_ACTIVE', startedAt: at(from), endedAt: at(to), durationSeconds: 600, idleSeconds: 600 });
  const { spans, run } = withIdleRuns([idle('10:00', '10:10'), idle('10:10', '10:20')], { seconds: 300, endedAt: isoAt('10:00') });
  assert.deepEqual(spans.map((s) => s.idleRunSeconds), [900, 1500]);
  assert.equal(run.seconds, 1500);
  const broken = withIdleRuns([{ ...idle('10:20', '10:30'), idleSeconds: 60 }, idle('10:30', '10:40')], run);
  assert.equal(broken.spans[1].idleRunSeconds, 600);
});

/* ── (1) application totals ──────────────────────────────────────────────────────────────────── */

test('a batch of nothing but a locked screen leaves the application totals alone', async () => {
  const { sessionId } = await signIn('asha', 'pc1', at('09:00'));
  await send(sessionId, [span('09:00', '09:10')], at('09:10'));
  assert.deepEqual(read.day().applicationSummary, { 'excel.exe': 600 });
  await send(sessionId, [span('09:10', '09:20', { eventType: 'LOCK' })], at('09:20'));
  assert.deepEqual(read.day().applicationSummary, { 'excel.exe': 600 });
  assert.deepEqual(read.day().categorySummary, { OFFICE: 600 });
  assert.equal(read.day().lockedSeconds, 600);
  checkDay();
});

test('two applications of one category are both counted in it', async () => {
  const { sessionId } = await signIn('asha', 'pc1', at('09:00'));
  await send(sessionId, [span('09:00', '09:05'), span('09:05', '09:10', { process: 'winword.exe' })], at('09:10'));
  assert.equal(read.day().categorySummary.OFFICE, 600);
});

/* ── (2) late ────────────────────────────────────────────────────────────────────────────────── */

test('signing in again after lunch is not arriving late, on the day or on the session', async () => {
  const first = await signIn('asha', 'pc1', at('09:00'));
  await end(first.sessionId, at('13:00'));
  const second = await signIn('asha', 'pc1', at('14:00'));
  assert.equal(second.lateLogin, false);
  assert.equal(second.lateByMinutes, 0);
  assert.equal(read.session(second.sessionId).lateLogin, false);
  assert.equal(read.session(second.sessionId).lateByMinutes, 0);
  assert.equal(read.day().lateLogin, false);
  assert.equal(read.day().firstLoginAt, isoAt('09:00'));
  assert.equal(read.day().sessionCount, 2);
});

test('a late first sign-in stays late, by its own minutes', async () => {
  const first = await signIn('asha', 'pc1', at('10:00'));
  assert.equal(first.lateLogin, true);
  assert.equal(read.session(first.sessionId).lateByMinutes, 45);
  await end(first.sessionId, at('11:00'));
  const second = await signIn('asha', 'pc2', at('15:00'));
  assert.equal(second.lateLogin, false);
  assert.equal(read.session(second.sessionId).lateLogin, false);
  assert.equal(read.day().lateLogin, true);
  assert.equal(read.day().lateByMinutes, 45);
});

/* ── (3) and (6) reaped, reopened, closed once ───────────────────────────────────────────────── */

test('a session reaped over a network outage is reopened by a beat, and nothing sent after is lost', async () => {
  const { sessionId } = await signIn('asha', 'pc1', at('09:00'));
  await send(sessionId, [span('09:00', '09:10')], at('09:10'));
  await beat(sessionId, at('09:10'));
  assert.equal(await server.reapAbandonedSessions({ now: at('09:40') }), 1);
  assert.equal(read.session(sessionId).status, 'UNCLEAN_END');
  assert.equal(read.day().hasUncleanSession, true);
  checkDay();

  const outcome = await beat(sessionId, at('09:45'));
  assert.deepEqual(outcome.directives, []);
  const session = read.session(sessionId);
  assert.equal(session.status, 'OPEN');
  assert.equal(session.logoutAt, null);
  assert.equal(read.day().hasUncleanSession, false);
  assert.equal(read.day().lastLogoutAt, null);
  assert.equal(read.device().lastLogoutAt, null);

  const sent = await send(sessionId, [span('09:10', '09:20'), span('09:20', '09:30')], at('09:46'));
  assert.equal(sent.accepted, 2);
  assert.equal(read.session(sessionId).activeSeconds, 1800);
  assert.equal(read.session(sessionId).totalSeconds, 46 * 60);
  checkDay();
  await end(sessionId, at('10:00'));
  assert.equal(read.session(sessionId).status, 'CLOSED');
  assert.equal(read.day().sessionSeconds, 3600);
  checkDay();
});

test('an upload arriving before the beat reopens it just the same', async () => {
  const { sessionId } = await signIn('asha', 'pc1', at('09:00'));
  await beat(sessionId, at('09:10'));
  await server.reapAbandonedSessions({ now: at('09:40') });
  const sent = await send(sessionId, [span('09:10', '09:20')], at('09:45'));
  assert.equal(sent.accepted, 1);
  assert.equal(read.session(sessionId).status, 'OPEN');
  assert.equal(read.day().hasUncleanSession, false);
  checkDay();
});

test('a session the person has signed in after is not reopened, and takes nothing past that sign-in', async () => {
  const first = await signIn('asha', 'pc1', at('09:00'));
  await beat(first.sessionId, at('09:10'));
  await server.reapAbandonedSessions({ now: at('09:40') });
  const second = await signIn('asha', 'pc2', at('10:00'));

  const sent = await send(first.sessionId, [span('09:10', '09:20'), span('10:30', '10:40')], at('11:00'));
  assert.equal(sent.accepted, 1);
  assert.equal(read.session(first.sessionId).status, 'UNCLEAN_END');
  assert.equal(read.session(first.sessionId).logoutAt, isoAt('09:20'));
  const { directives } = await beat(first.sessionId, at('11:00'));
  assert.equal(directives[0].kind, 'SIGN_OUT');
  assert.equal(directives[0].issuedAt, isoAt('10:00'));
  assert.equal(read.session(first.sessionId).status, 'UNCLEAN_END');
  assert.equal(read.session(second.sessionId).status, 'OPEN');
  checkDay();
});

test('a beat reads the session only when the PC has signed out, or signed in on an earlier day', async () => {
  const { sessionId } = await signIn('asha', 'pc1', at('09:00'));
  let looked = 0;
  const collection = db.collection.bind(db);
  db.collection = (name) => {
    const found = collection(name);
    if (name !== 'windowsSessions') return found;
    const doc = found.doc.bind(found);
    found.doc = (id) => { const ref = doc(id); const get = ref.get.bind(ref); ref.get = () => { looked += 1; return get(); }; return ref; };
    return found;
  };
  await beat(sessionId, at('09:02'));
  assert.equal(looked, 0);
  assert.equal(read.session(sessionId).lastHeartbeatAt, isoAt('09:02'));
  await beat(sessionId, at('00:10', NEXT));
  assert.ok(looked > 0);
});

test('the same spans sent twice at once are counted once', async () => {
  const { sessionId } = await signIn('asha', 'pc1', at('09:00'));
  const spans = [span('09:00', '09:10'), span('09:10', '09:20')];
  const answers = await Promise.all([send(sessionId, spans, at('09:20')), send(sessionId, spans, at('09:20'))]);
  assert.deepEqual(answers.map((a) => a.accepted).sort(), [0, 2]);
  assert.equal(read.session(sessionId).activeSeconds, 1200);
  assert.equal(read.events(), 2);
  checkDay();
});

test('a sign-out, an upload and the reaper together close the day once', async () => {
  const { sessionId } = await signIn('asha', 'pc1', at('09:00'));
  await Promise.all([
    end(sessionId, at('10:00')),
    send(sessionId, [span('09:00', '09:10')], at('10:00')),
    server.reapAbandonedSessions({ now: at('10:00') }),
    end(sessionId, at('10:00')),
  ]);
  assert.equal(read.day().sessionCount, 1);
  assert.ok(read.day().sessionSeconds <= 3600);
  checkDay();
});

/* ── (4) and (10) signed in elsewhere ────────────────────────────────────────────────────────── */

test('the PC left behind is asked to sign in again, from the moment the other sign-in happened', async () => {
  const first = await signIn('asha', 'pc1', at('09:00'));
  await beat(first.sessionId, at('11:59'));
  await signIn('asha', 'pc2', at('12:00'));
  assert.equal(read.session(first.sessionId).status, 'CLOSED');
  assert.equal(read.session(first.sessionId).logoutAt, isoAt('12:00'));
  assert.equal(read.session(first.sessionId).endReason, 'SESSION_SUPERSEDED');

  assert.deepEqual((await beat(first.sessionId, at('12:00:10'))).directives, [], 'not while a beat may still be in flight');
  const { directives } = await beat(first.sessionId, at('12:02'));
  assert.equal(directives.length, 1);
  assert.equal(directives[0].kind, 'SIGN_OUT');
  assert.equal(directives[0].issuedAt, isoAt('12:00'));
  assert.match(directives[0].reason, /another computer/);

  const back = await signIn('asha', 'pc1', at('12:05'));
  assert.deepEqual((await beat(back.sessionId, at('12:10'))).directives, []);
  checkDay();
});

test('a PC that died at one was not in use until the sign-in at five', async () => {
  const first = await signIn('asha', 'pc1', at('09:00'));
  await beat(first.sessionId, at('13:00'));
  await signIn('asha', 'pc2', at('17:00'));
  const session = read.session(first.sessionId);
  assert.equal(session.logoutAt, isoAt('13:00'));
  assert.equal(session.logoutEstimated, true);
  assert.equal(session.totalSeconds, 4 * 3600);

  // It was working offline until four, and says so when it comes back.
  const sent = await send(first.sessionId, [span('15:50', '16:00'), span('17:10', '17:20')], at('17:30'));
  assert.equal(sent.accepted, 1);
  assert.equal(read.session(first.sessionId).logoutAt, isoAt('16:00'));
  checkDay();
});

/* ── (5) signing out ─────────────────────────────────────────────────────────────────────────── */

const call = (route, body, pc = 'pc1') =>
  route.POST(new Request('https://test/', { method: 'POST', headers: { 'x-sel-device-id': pc, 'x-sel-device-secret': SECRET, 'content-type': 'application/json' }, body: JSON.stringify(body) }));

test('a PC can end its own session and no other', async () => {
  const { sessionId } = await signIn('asha', 'pc1', new Date(realNow() - 60_000));
  const answer = await call(logout, { sessionId, endReason: 'USER_SIGNOUT' }, 'pc2');
  assert.equal(answer.status, 403);
  assert.equal(read.session(sessionId).status, 'OPEN');
});

test('the PC’s clock cannot sign anybody out in 2030, before they arrived, or at no time at all', async () => {
  const cases = [['2030-01-01T00:00:00Z', '10:00'], ['2020-01-01T00:00:00Z', '09:00'], ['x', '10:00'], [undefined, '10:00']];
  for (const [said, expected] of cases) {
    db._store.forEach((_, path) => { if (/^windows(Sessions|DailyActivity)/.test(path)) db._store.delete(path); });
    const { sessionId } = await signIn('asha', 'pc1', at('09:00'));
    await server.endSession({ sessionId, deviceId: 'pc1', endReason: 'USER_SIGNOUT', endedAt: said, now: at('10:00') });
    assert.equal(read.session(sessionId).logoutAt, isoAt(expected), String(said));
    checkDay();
  }
});

test('a sign-out whose last spans could not be stored closes, and says so with a 503', async () => {
  const start = new Date(realNow() - 20 * 60_000);
  const { sessionId } = await signIn('asha', 'pc1', start);
  const spans = [span(start, new Date(start.getTime() + 600_000))];
  const refused = await call(logout, { sessionId, idToken: 'bad', endReason: 'USER_SIGNOUT', finalSpans: spans });
  assert.equal(refused.status, 503);
  assert.equal(read.session(sessionId).status, 'CLOSED');
  assert.equal(read.events(), 0);

  // Kept by the agent, they go up at the next sign-in and still belong to the session that ended.
  const late = await call(batchRoute, { sessionId, idToken: 'asha', spans });
  assert.equal((await late.json()).accepted, 1);
  assert.equal(read.session(sessionId).activeSeconds, 600);
  assert.equal(read.session(sessionId).status, 'CLOSED');
});

test('an ordinary sign-out stores its last spans and answers ok', async () => {
  const start = new Date(realNow() - 20 * 60_000);
  const { sessionId } = await signIn('asha', 'pc1', start);
  const answer = await call(logout, { sessionId, idToken: 'asha', endReason: 'WINDOWS_SHUTDOWN', finalSpans: [span(start, new Date(start.getTime() + 600_000))] });
  assert.equal(answer.status, 200);
  assert.equal((await answer.json()).ok, true);
  assert.equal(read.session(sessionId).endReason, 'WINDOWS_SHUTDOWN');
  assert.equal(read.session(sessionId).activeSeconds, 600);
});

/* ── (7) a shared PC ─────────────────────────────────────────────────────────────────────────── */

test('what one person left queued goes up under the next sign-in, to the person whose it is', async () => {
  const hers = await signIn('asha', 'pc1', at('09:00'));
  await end(hers.sessionId, at('10:00'));
  await signIn('binod', 'pc1', at('10:05'));
  const sent = await send(hers.sessionId, [span('09:00', '09:10')], at('10:10'), { user: 'binod' });
  assert.equal(sent.accepted, 1);
  assert.equal(read.day('asha').activeSeconds, 600);
  assert.equal(read.day('binod').activeSeconds ?? 0, 0);
  await assert.rejects(send(hers.sessionId, [span('09:10', '09:20')], at('10:10'), { pc: 'pc2' }), /another computer/);
});

test('their own policy decides what is kept of it', async () => {
  db.seed('windowsAgentPolicies', 'p', { scopeKind: 'USER', scopeId: 'binod', scopeLabel: 'binod', enabled: true, settings: { windowTitleTrackingEnabled: true } });
  const hers = await signIn('asha', 'pc1', at('09:00'));
  await end(hers.sessionId, at('10:00'));
  await send(hers.sessionId, [{ ...span('09:00', '09:10', { spanId: 'titled' }), windowTitle: 'Budget' }], at('10:10'), { user: 'binod' });
  assert.equal(db.read('windowsActivityEvents', `${hers.sessionId}__titled`).windowTitle, null);
});

/* ── (8) midnight ────────────────────────────────────────────────────────────────────────────── */

const lockedNight = async (sessionId) => {
  await send(sessionId, [span('17:50', '18:00')], at('18:00'));
  await send(sessionId, [span('18:00', '18:10', { eventType: 'LOCK' }), span('18:10', '18:20', { idle: 598 })], at('18:20'));
  await send(sessionId, [span('23:50', at('00:00', NEXT), { eventType: 'LOCK' })], at('00:00:30', NEXT));
  await beat(sessionId, at('23:59'));
};

test('a PC locked and left on overnight ends its day when somebody was last at it', async () => {
  const { sessionId } = await signIn('asha', 'pc1', at('09:00'));
  await lockedNight(sessionId);
  assert.ok(read.session(sessionId).totalSeconds <= 15 * 3600, 'never past midnight');
  const night = await send(sessionId, [span(at('00:00', NEXT), at('00:10', NEXT), { eventType: 'LOCK' }), span(at('03:00', NEXT), at('03:00:03', NEXT), { idle: 3 })], at('03:05', NEXT));
  assert.equal(night.accepted, 0);
  assert.equal(night.rejected.length, 2);
  assert.equal(read.sessions().length, 1);

  assert.equal(await server.reapAbandonedSessions({ now: at('00:10', NEXT) }), 0, 'a little time, in case somebody is working late');
  assert.equal(await server.reapAbandonedSessions({ now: at('00:45', NEXT) }), 1);
  const session = read.session(sessionId);
  assert.equal(session.logoutAt, isoAt('18:00'));
  assert.equal(session.logoutEstimated, true);
  assert.equal(session.totalSeconds, 9 * 3600);
  assert.equal(session.activeSeconds, 600);
  assert.equal(session.lockedSeconds, 0);
  assert.equal(session.idleSeconds + session.extendedIdleSeconds, 0);
  assert.deepEqual(read.day().applicationSummary, { 'excel.exe': 602 });
  checkDay();

  assert.deepEqual((await beat(sessionId, at('07:00', NEXT))).directives, [], 'a PC nobody is at is not signed out');
});

test('signing in the next morning ends yesterday the same way, and starts today', async () => {
  const { sessionId } = await signIn('asha', 'pc1', at('09:00'));
  await lockedNight(sessionId);
  await beat(sessionId, at('08:59', NEXT));
  assert.equal(read.session(sessionId).lastHeartbeatAt, isoAt('23:59'), 'beating is not working');
  const today = await signIn('asha', 'pc1', at('09:00', NEXT));
  assert.notEqual(today.sessionId, sessionId);
  assert.equal(read.session(sessionId).logoutAt, isoAt('18:00'));
  assert.equal(read.day('asha', NEXT).firstLoginAt, isoAt('09:00', NEXT));
  checkDay();
  checkDay('asha', NEXT);
});

test('working through midnight ends one day at midnight and begins the next there', async () => {
  const { sessionId } = await signIn('asha', 'pc1', at('22:00'));
  await send(sessionId, [span('23:45', '23:55')], at('23:55'));
  const over = await send(sessionId, [span('23:55', at('00:05', NEXT), { spanId: 'over' })], at('00:05', NEXT));
  assert.equal(over.accepted, 2, 'one half on each day');
  const first = read.session(sessionId);
  assert.equal(first.status, 'CLOSED');
  assert.equal(first.endReason, 'DAY_ENDED');
  assert.equal(first.logoutEstimated, false);
  assert.equal(first.totalSeconds, 2 * 3600);
  const next = read.session(`${sessionId}~${NEXT}`);
  assert.equal(next.status, 'OPEN');
  assert.equal(next.loginAt, isoAt('00:00', NEXT));
  assert.equal(next.activeSeconds, 300);
  assert.equal(next.lateLogin, false);
  checkDay();
  checkDay('asha', NEXT);

  const again = await send(sessionId, [span('23:55', at('00:05', NEXT), { spanId: 'over' })], at('00:06', NEXT));
  assert.equal(again.accepted, 0);
  assert.equal(again.duplicates.length, 2);

  // The agent still knows only the old id.
  await beat(sessionId, at('00:08', NEXT));
  assert.equal(read.session(`${sessionId}~${NEXT}`).lastHeartbeatAt, isoAt('00:08', NEXT));
  await end(sessionId, at('02:00', NEXT));
  assert.equal(read.session(`${sessionId}~${NEXT}`).logoutAt, isoAt('02:00', NEXT));
  assert.equal(read.session(sessionId).logoutAt, isoAt('00:00', NEXT));
  checkDay('asha', NEXT);
});

test('a morning begun without a new sign-in is late or not by the first thing done', async () => {
  const { sessionId } = await signIn('asha', 'pc1', at('09:00'));
  await lockedNight(sessionId);
  await send(sessionId, [span(at('10:00', NEXT), at('10:10', NEXT))], at('10:10', NEXT));
  const next = read.session(`${sessionId}~${NEXT}`);
  assert.equal(next.loginAt, isoAt('10:00', NEXT));
  assert.equal(next.lateByMinutes, 45);
  assert.equal(read.day('asha', NEXT).lateByMinutes, 45);
  assert.equal(read.session(sessionId).logoutAt, isoAt('18:00'));

  // Already in today, on another PC: then this one is not her arriving.
  const other = await signIn('binod', 'pc1', at('09:00'));
  await send(other.sessionId, [span('17:50', '18:00')], at('18:00'), { user: 'binod' });
  await beat(other.sessionId, at('23:59'), { user: 'binod' });
  db.seed('windowsDailyActivity', `binod__${NEXT}`, { userId: 'binod', workDate: NEXT, firstLoginAt: isoAt('08:55', NEXT), lateLogin: false, lateByMinutes: 0, sessionCount: 1, deviceIds: ['pc2'] });
  await send(other.sessionId, [span(at('11:00', NEXT), at('11:10', NEXT))], at('11:10', NEXT), { user: 'binod' });
  const carried = read.session(`${other.sessionId}~${NEXT}`);
  assert.equal(carried.lateLogin, false);
  assert.equal(carried.lateByMinutes, 0);
  assert.equal(read.day('binod', NEXT).lateLogin, false);
  assert.equal(read.day('binod', NEXT).firstLoginAt, isoAt('08:55', NEXT));
});

test('signing out in the morning, having done nothing since, ends yesterday when it ended', async () => {
  const { sessionId } = await signIn('asha', 'pc1', at('09:00'));
  await lockedNight(sessionId);
  await end(sessionId, at('08:55', NEXT));
  assert.equal(read.session(sessionId).logoutAt, isoAt('18:00'));
  assert.equal(read.session(sessionId).status, 'UNCLEAN_END');
  assert.equal(read.sessions().length, 1);
  assert.equal(read.day('asha', NEXT), undefined);
  checkDay();
});

test('a session from before the tail was kept ends at midnight, never the next morning', async () => {
  db.seed('windowsSessions', 'old', { userId: 'asha', userName: 'asha', deviceId: 'pc1', deviceName: 'PC1', workDate: DAY, loginAt: isoAt('09:00'), logoutAt: null, status: 'OPEN', lastHeartbeatAt: isoAt('08:00', NEXT), lastActivityAt: isoAt('07:59', NEXT), totalSeconds: 23 * 3600, activeSeconds: 0, idleSeconds: 0, extendedIdleSeconds: 0, lockedSeconds: 0, offlineSeconds: 0 });
  db.seed('windowsDailyActivity', `asha__${DAY}`, { userId: 'asha', workDate: DAY, sessionSeconds: 23 * 3600 });
  await server.reapAbandonedSessions({ now: at('08:01', NEXT) });
  assert.equal(read.session('old').logoutAt, isoAt('00:00', NEXT));
  assert.equal(read.day().sessionSeconds, 15 * 3600);
});

/* ── Left on for days: other sign-ins, sign-outs, and what is known about them ──────────────── */

/** Monday at PC1, left signed in; the reaper has closed Monday. */
const leftFromYesterday = async () => {
  const { sessionId } = await signIn('asha', 'pc1', at('09:00'));
  await lockedNight(sessionId);
  await server.reapAbandonedSessions({ now: at('00:45', NEXT) });
  assert.equal(read.session(sessionId).status, 'UNCLEAN_END');
  return sessionId;
};
const today = (sessionId) => read.session(`${sessionId}~${NEXT}`);

test('a PC left on since yesterday does not start a second day beside the sign-in elsewhere', async () => {
  const sessionId = await leftFromYesterday();
  const other = await signIn('asha', 'pc2', at('09:00', NEXT));
  const touched = await send(sessionId, [span(at('14:00', NEXT), at('14:10', NEXT))], at('14:10', NEXT));
  assert.equal(touched.accepted, 0);
  assert.equal(touched.rejected.length, 1);
  assert.equal(today(sessionId), undefined);
  assert.equal(read.session(sessionId).supersededAt, isoAt('09:00', NEXT));
  const { directives } = await beat(sessionId, at('14:11', NEXT));
  assert.equal(directives[0].kind, 'SIGN_OUT');
  assert.equal(directives[0].issuedAt, isoAt('09:00', NEXT));
  await end(other.sessionId, at('18:00', NEXT), { pc: 'pc2' });
  assert.equal(read.day('asha', NEXT).sessionSeconds, 9 * 3600);
  checkDay();
  checkDay('asha', NEXT);
});

test('yesterday still open when somebody signs in elsewhere is closed once, and not carried on', async () => {
  const { sessionId } = await signIn('asha', 'pc1', at('09:00'));
  await lockedNight(sessionId);
  await signIn('asha', 'pc2', at('09:00', NEXT));
  assert.equal(read.session(sessionId).logoutAt, isoAt('18:00'));
  await send(sessionId, [span(at('09:30', NEXT), at('09:40', NEXT))], at('09:40', NEXT));
  assert.equal(today(sessionId), undefined);
  checkDay();
});

test('a day carried on after the other sign-in ended starts there, and is over when the next begins', async () => {
  const sessionId = await leftFromYesterday();
  const other = await signIn('asha', 'pc2', at('09:00', NEXT));
  await end(other.sessionId, at('12:00', NEXT), { pc: 'pc2' });
  const sent = await send(sessionId, [span(at('11:00', NEXT), at('11:10', NEXT)), span(at('14:00', NEXT), at('14:10', NEXT))], at('14:10', NEXT));
  assert.equal(sent.accepted, 1);
  assert.equal(today(sessionId).loginAt, isoAt('14:00', NEXT));
  assert.equal(today(sessionId).status, 'OPEN');
  checkDay('asha', NEXT);

  await signIn('asha', 'pc2', at('15:00', NEXT));
  assert.equal(today(sessionId).supersededAt, isoAt('15:00', NEXT));
  assert.equal(read.session(sessionId).supersededAt, isoAt('15:00', NEXT), 'so that no later day carries it on either');
  checkDay('asha', NEXT);
});

test('work found in the queue from before the sign-in elsewhere is kept, and ends by then', async () => {
  const sessionId = await leftFromYesterday();
  const other = await signIn('asha', 'pc2', at('10:00', NEXT));
  assert.equal(read.session(other.sessionId).lateLogin, true);
  const sent = await send(sessionId, [span(at('08:50', NEXT), at('09:00', NEXT)), span(at('10:30', NEXT), at('10:40', NEXT))], at('11:00', NEXT));
  assert.equal(sent.accepted, 1);
  const kept = today(sessionId);
  assert.equal(kept.status, 'UNCLEAN_END');
  assert.equal(kept.logoutAt, isoAt('09:00', NEXT));
  assert.equal(kept.supersededAt, isoAt('10:00', NEXT));
  assert.equal(kept.totalSeconds, 600);
  assert.equal(read.day('asha', NEXT).firstLoginAt, isoAt('08:50', NEXT));
  assert.equal(read.day('asha', NEXT).lateLogin, false);
  assert.equal(read.session(other.sessionId).lateLogin, false, 'the first sign-in turned out to be the earlier one');
  checkDay('asha', NEXT);
});

test('signed out in the morning before anything was uploaded: the queue does not sign them back in', async () => {
  const sessionId = await leftFromYesterday();
  await end(sessionId, at('09:00', NEXT));
  assert.equal(read.session(sessionId).signedOutAt, isoAt('09:00', NEXT));
  await signIn('asha', 'pc1', at('09:05', NEXT));
  const sent = await send(sessionId, [span(at('08:50', NEXT), at('08:58', NEXT)), span(at('09:01', NEXT), at('09:03', NEXT))], at('09:06', NEXT));
  assert.equal(sent.accepted, 1);
  const kept = today(sessionId);
  assert.equal(kept.status, 'CLOSED');
  assert.equal(kept.logoutAt, isoAt('09:00', NEXT));
  assert.equal(kept.logoutEstimated, false);
  assert.equal(kept.endReason, 'USER_SIGNOUT');
  assert.equal(kept.totalSeconds, 600);
  assert.equal(kept.lastHeartbeatAt, isoAt('08:58', NEXT));
  assert.equal(read.sessions().filter((s) => s.status === 'OPEN').length, 1);
  checkDay('asha', NEXT);

  // And with yesterday still open at the sign-out, not yet reaped.
  const his = await signIn('binod', 'pc2', at('09:00'));
  await send(his.sessionId, [span('17:50', '18:00')], at('18:00'), { user: 'binod', pc: 'pc2' });
  await beat(his.sessionId, at('23:59'), { user: 'binod', pc: 'pc2' });
  await end(his.sessionId, at('09:00', NEXT), { pc: 'pc2' });
  await send(his.sessionId, [span(at('09:10', NEXT), at('09:20', NEXT))], at('09:21', NEXT), { user: 'binod', pc: 'pc2' });
  assert.equal(today(his.sessionId), undefined);
  assert.equal(read.session(his.sessionId).status, 'UNCLEAN_END');
  checkDay('binod');
});

test('a day carried on from an old queue was last heard from when its last span ended', async () => {
  const sessionId = await leftFromYesterday();
  await send(sessionId, [span(at('09:00', NEXT), at('09:10', NEXT))], at('13:00', NEXT));
  assert.equal(today(sessionId).lastHeartbeatAt, isoAt('09:10', NEXT));
  await server.reapAbandonedSessions({ now: at('13:01', NEXT) });
  assert.equal(today(sessionId).logoutAt, isoAt('09:10', NEXT));
  assert.equal(read.day('asha', NEXT).sessionSeconds, 600);
  checkDay('asha', NEXT);
});

test('where applications are not tracked, a day is not cut back to the last lock', async () => {
  db.seed('windowsAgentPolicies', 'p', { scopeKind: 'COMPANY', scopeId: null, scopeLabel: 'Company', enabled: true, settings: { applicationTrackingEnabled: false } });
  const night = async (user, pc) => {
    const { sessionId } = await signIn(user, pc, at('09:00'));
    await send(sessionId, [span('13:00', '13:30', { eventType: 'LOCK' })], at('13:30'), { user, pc });
    await beat(sessionId, at('23:58'), { user, pc });
    return sessionId;
  };
  const reaped = await night('asha', 'pc1');
  assert.equal(await server.reapAbandonedSessions({ now: at('00:45', NEXT) }), 1);
  assert.equal(read.session(reaped).logoutAt, isoAt('23:58'));
  assert.equal(read.session(reaped).lockedSeconds, 1800);
  checkDay();

  const signedOut = await night('binod', 'pc2');
  await end(signedOut, at('08:00', NEXT), { pc: 'pc2' });
  assert.equal(read.session(signedOut).logoutAt, isoAt('23:58'));
  checkDay('binod');
});

test('the reaper goes by the computer’s department too, and by what an older session can tell it', async () => {
  db.seed('accessGrants', 'asha', { departmentIds: ['office'] });
  db.seed('departments', 'office', { name: 'Office' });
  db.seed('windowsDevices', 'pc1', { ...db.read('windowsDevices', 'pc1'), departmentId: 'site' });
  db.seed('windowsAgentPolicies', 'p', { scopeKind: 'DEPARTMENT', scopeId: 'site', scopeLabel: 'Site', enabled: true, settings: { heartbeatIntervalSeconds: 900 } });
  const { sessionId } = await signIn('asha', 'pc1', at('09:00'));
  assert.equal(await server.reapAbandonedSessions({ now: at('09:30') }), 0);

  const older = read.session(sessionId);
  delete older.deviceDepartmentId;
  db.seed('windowsSessions', sessionId, older);
  assert.equal(await server.reapAbandonedSessions({ now: at('09:30') }), 0);
  db.seed('windowsSessions', 'lost', { ...older, deviceId: 'gone' });
  assert.equal(await server.reapAbandonedSessions({ now: at('09:30') }), 1, 'a session whose computer is gone is still reaped');
});

/** Count reads of single session documents while something runs. */
const sessionReads = async (work) => {
  let looked = 0;
  const collection = db.collection.bind(db);
  db.collection = (name) => {
    const found = collection(name);
    if (name !== 'windowsSessions') return found;
    const doc = found.doc.bind(found);
    found.doc = (id) => { const ref = doc(id); const get = ref.get.bind(ref); ref.get = () => { looked += 1; return get(); }; return ref; };
    return found;
  };
  await work();
  db.collection = collection;
  return looked;
};

test('once a day is carried on, a beat costs no reads, until something ends it', async () => {
  const sessionId = await leftFromYesterday();
  await send(sessionId, [span(at('09:00', NEXT), at('09:10', NEXT))], at('09:10', NEXT));
  assert.equal(await sessionReads(() => beat(sessionId, at('09:12', NEXT))), 0);
  assert.equal(today(sessionId).lastHeartbeatAt, isoAt('09:12', NEXT));

  // Opened by a server that did not record it: found once, then remembered.
  db.seed('windowsDevices', 'pc1', { ...db.read('windowsDevices', 'pc1'), sessionDay: null });
  assert.ok(await sessionReads(() => beat(sessionId, at('09:14', NEXT))) > 0);
  assert.equal(await sessionReads(() => beat(sessionId, at('09:16', NEXT))), 0);

  const remembered = read.device().sessionDay;
  await signIn('asha', 'pc2', at('10:00', NEXT));
  // A beat that had found it open writes that down after it was closed.
  db.seed('windowsDevices', 'pc1', { ...db.read('windowsDevices', 'pc1'), sessionDay: remembered });
  const { directives } = await beat(sessionId, at('10:02', NEXT));
  assert.equal(directives[0]?.kind, 'SIGN_OUT');
  assert.equal(directives[0].issuedAt, isoAt('10:00', NEXT));

  // Quiet for a while and back: looked up, revived, and free again.
  const back = await signIn('asha', 'pc1', at('10:05', NEXT));
  await server.reapAbandonedSessions({ now: at('11:00', NEXT) });
  assert.equal(read.session(back.sessionId).status, 'UNCLEAN_END');
});

/* ── What a day may add up to ────────────────────────────────────────────────────────────────── */

test('logged-in time is never less than what happened in it', async () => {
  // A sign-out stamped before the work it carries: the PC's clock was put back.
  const first = await signIn('asha', 'pc1', at('09:00'));
  await send(first.sessionId, [span('09:00', '09:10')], at('09:10'));
  await end(first.sessionId, at('09:30'), { endedAt: '2020-01-01T00:00:00Z' });
  assert.equal(read.session(first.sessionId).totalSeconds, 600);
  checkDay();

  // Spans that do not begin and end on whole seconds, each rounded up.
  const second = await signIn('asha', 'pc1', at('10:00'));
  const t0 = at('10:00').getTime();
  await send(second.sessionId, Array.from({ length: 100 }, (_, i) => span(new Date(t0 + i * 1500), new Date(t0 + (i + 1) * 1500))), new Date(t0 + 150_000));
  checkDay();
  await end(second.sessionId, new Date(t0 + 150_000));
  checkDay();
});

test('a day whose record had fallen behind its sessions does not go below zero', async () => {
  const { sessionId } = await signIn('asha', 'pc1', at('09:00'));
  await lockedNight(sessionId);
  db.seed('windowsDailyActivity', `asha__${DAY}`, { ...read.day(), sessionSeconds: 60, lockedSeconds: 5, idleSeconds: 0, applicationSummary: { 'excel.exe': 10 } });
  await server.reapAbandonedSessions({ now: at('00:45', NEXT) });
  const day = read.day();
  for (const field of ['sessionSeconds', 'activeSeconds', 'idleSeconds', 'extendedIdleSeconds', 'lockedSeconds']) assert.ok(day[field] >= 0, field);
  assert.ok(day.applicationSummary['excel.exe'] >= 0);
});

/* ── (9) the reaper's patience ───────────────────────────────────────────────────────────────── */

test('a site on a fifteen-minute heartbeat is not reaped against the company’s ninety seconds', async () => {
  db.seed('windowsAgentPolicies', 'p', { scopeKind: 'DEVICE', scopeId: 'pc2', scopeLabel: 'site', enabled: true, settings: { heartbeatIntervalSeconds: 900 } });
  const office = await signIn('asha', 'pc1', at('09:00'));
  const site = await signIn('binod', 'pc2', at('09:00'));
  assert.equal(await server.reapAbandonedSessions({ now: at('09:30') }), 1);
  assert.equal(read.session(office.sessionId).status, 'UNCLEAN_END');
  assert.equal(read.session(site.sessionId).status, 'OPEN');
});

/* ── (11) one session a sign-in ──────────────────────────────────────────────────────────────── */

test('two sign-ins at once leave one session open', async () => {
  const [a, b] = await Promise.all([signIn('asha', 'pc1', at('09:00')), signIn('asha', 'pc1', at('09:00'))]);
  assert.equal(a.sessionId, b.sessionId);
  assert.deepEqual([a.resumed, b.resumed].sort(), [false, true]);
  assert.equal(read.day().sessionCount, 1);

  await Promise.all([signIn('binod', 'pc1', at('09:00')), signIn('binod', 'pc2', at('09:00'))]);
  assert.equal(read.sessions().filter((s) => s.userId === 'binod' && s.status === 'OPEN').length, 1);
});

/* ── (12) extended idle ──────────────────────────────────────────────────────────────────────── */

test('an hour away is extended idle once it passes the threshold, across uploads', async () => {
  const { sessionId } = await signIn('asha', 'pc1', at('09:00'));
  await send(sessionId, [span('09:00', '09:10', { idle: 600 })], at('09:10'));
  await send(sessionId, [span('09:10', '09:20', { idle: 600, spanId: 'second' })], at('09:20'));
  assert.equal(read.session(sessionId).idleSeconds, 600);
  assert.equal(read.session(sessionId).extendedIdleSeconds, 600);
  assert.equal(db.read('windowsActivityEvents', `${sessionId}__second`).classification, 'EXTENDED_IDLE');
  await send(sessionId, [span('09:20', '09:30'), span('09:30', '09:40', { idle: 600 })], at('09:40'));
  assert.equal(read.session(sessionId).idleSeconds, 1200);
  checkDay();
});

/* ── (13) retention ──────────────────────────────────────────────────────────────────────────── */

const seedOld = (count) => { for (let i = 0; i < count; i += 1) db.seed('windowsActivityEvents', `old${i}`, { workDate: '2026-01-01' }); };

test('old activity is deleted until none is left, not a thousand a night', async () => {
  seedOld(1500);
  db.seed('windowsActivityEvents', 'recent', { workDate: DAY });
  const result = await server.purgeExpiredActivity({ now: at('20:00') });
  assert.deepEqual([result.deleted, result.complete], [1500, true]);
  assert.equal(read.events(), 1);
  seedOld(900);
  const capped = await server.purgeExpiredActivity({ now: at('20:00'), limit: 500 });
  assert.deepEqual([capped.deleted, capped.complete], [500, false]);
  assert.deepEqual((await server.purgeExpiredActivity({ now: at('20:00'), budgetMs: -1 })), { deleted: 0, cutoff: capped.cutoff, complete: false });
});

test('nothing is deleted when the retention setting cannot be read', async () => {
  seedOld(5);
  const collection = db.collection.bind(db);
  db.collection = (name) => {
    const found = collection(name);
    if (name === 'windowsAgentPolicies') found.get = () => Promise.reject(new Error('unavailable'));
    return found;
  };
  await assert.rejects(server.purgeExpiredActivity({ now: at('20:00') }), /unavailable/);
  assert.equal(read.events(), 5);
});

/* ── (14) departments ────────────────────────────────────────────────────────────────────────── */

test('a person’s department comes from their access grant when the account has none', async () => {
  db.seed('accessGrants', 'asha', { departmentIds: ['d1', 'd2'] });
  db.seed('departments', 'd1', { name: 'Accounts' });
  const user = await person('asha');
  assert.deepEqual([user.departmentId, user.departmentName], ['d1', 'Accounts']);
  const { sessionId } = await signIn('asha', 'pc1', at('09:00'));
  assert.equal(read.session(sessionId).departmentName, 'Accounts');
  assert.equal(read.day().departmentId, 'd1');

  const collection = db.collection.bind(db);
  db.collection = (name) => {
    const found = collection(name);
    if (name === 'accessGrants') found.doc = () => ({ get: () => Promise.reject(new Error('refused')) });
    return found;
  };
  const other = await person('binod');
  assert.deepEqual([other.departmentId, other.userId], [null, 'binod']);
});

/* ── (15) and (16) ───────────────────────────────────────────────────────────────────────────── */

test('the device record shows the backlog and the clock error', async () => {
  const { sessionId } = await signIn('asha', 'pc1', at('09:00'));
  await beat(sessionId, at('09:10'), { queuedSpanCount: 640, sentAt: isoAt('09:05') });
  assert.equal(read.device().queuedSpanCount, 640);
  assert.equal(read.device().clockSkewSeconds, 300);
});

test('a PC waiting for approval cannot look employees up', async () => {
  db.seed('users', 'cara', { name: 'cara', email: 'cara@test', employeeNo: 'E9', status: 'Active' });
  const known = await call(resolveLogin, { identifier: 'E9' });
  assert.equal((await known.json()).email, 'cara@test');
  db.seed('windowsDevices', 'pc3', { ...db.read('windowsDevices', 'pc1'), status: 'PENDING' });
  const waiting = await call(resolveLogin, { identifier: 'E9' }, 'pc3');
  assert.equal(waiting.status, 403);
  const body = await waiting.json();
  assert.equal(body.code, 'DEVICE_NOT_APPROVED');
  assert.match(body.error, /waiting for administrator approval/);
});
