/**
 * The administrator's Windows Agent routes — changing computers, what happened on one, correcting a
 * day, opening maintenance — as whole requests against an in-memory Firestore.
 *
 * Run: node --import ./tests/helpers/server-module-hooks.mjs --experimental-strip-types --test tests/windows-agent-admin-api.test.mjs
 *
 * `windows-agent-server.ts` is replaced here. It imports `./firebase-admin` by a relative path the
 * shared hooks do not stub, which on a developer's machine is the production database.
 */

import { registerHooks } from 'node:module';
import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import { FakeFirestore } from './helpers/fake-firestore.mjs';

const SERVER = `
  export const clientIpOf = () => null;
  export const loadWindowsAgentSettings = async () => ({ employeeSelfViewEnabled: true, ...globalThis.__settings });
  export const resolveEffectivePolicy = async () => ({ settings: { heartbeatIntervalSeconds: 90 }, sources: {} });
  export const writeAudit = async (entry) => { globalThis.__audits.push(entry); };
  export const closeSessionDocument = async (firestore, id, options) => { globalThis.__closed.push({ id, ...options }); };
`;
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === '@/lib/windows-agent-server') return { url: 'test:agent-server', shortCircuit: true };
    if (/(^|\/)firebase-admin($|\/(app|auth)$)/.test(specifier) && specifier !== '@/lib/firebase-admin') {
      throw new Error(`The real Admin SDK must not load in a test (${specifier} from ${context.parentURL})`);
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    return url === 'test:agent-server' ? { format: 'module', source: SERVER, shortCircuit: true } : nextLoad(url, context);
  },
});

const manage = (await import('../src/app/api/windows-agent/device/manage/route.ts')).POST;
const activity = (await import('../src/app/api/windows-agent/device/activity/route.ts')).GET;
const timeline = (await import('../src/app/api/windows-agent/activity/day/route.ts')).GET;
const correct = (await import('../src/app/api/windows-agent/attendance/correct/route.ts')).POST;
const maintenance = (await import('../src/app/api/windows-agent/security/maintenance/route.ts')).POST;
const securityPolicy = (await import('../src/app/api/windows-agent/security/policy/route.ts')).POST;
const approvers = (await import('../src/app/api/windows-agent/approvers/route.ts')).GET;
const { checkCorrection, statusChange } = await import('../src/lib/windows-agent-admin.ts');
const { todayWorkDate } = await import('../src/lib/windows-agent-rules.ts');

const today = todayWorkDate();
const daysAgo = (days) => new Date(Date.parse(`${today}T00:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10);
/** An office clock time on a day, as the instant it is stored as. */
const at = (day, clock) => new Date(`${day}T${clock}:00+05:30`).toISOString();

let db;
beforeEach(() => {
  db = globalThis.__db = new FakeFirestore();
  globalThis.__audits = [];
  globalThis.__closed = [];
  globalThis.__settings = {};
});

const DEVICES = 'Windows Agent.Devices';
const ACTIVITY = 'Windows Agent.Activity';
const ATTENDANCE = 'Windows Agent.Attendance';
const as = (permissions, extra = {}) => {
  globalThis.__authenticate = async () => ({ userId: 'admin', userName: 'Asha Admin', permissions, departmentIds: [], ...extra });
};
const post = async (route, body) => {
  const response = await route(new Request('http://test.local/', { method: 'POST', body: JSON.stringify(body) }));
  return { status: response.status, body: await response.json() };
};
const get = async (route, query = '') => {
  const response = await route(new Request(`http://test.local/${query}`));
  return { status: response.status, body: await response.json() };
};
const device = (id, fields = {}) => db.seed('windowsDevices', id, { deviceName: `PC ${id}`, status: 'ACTIVE', departmentId: null, departmentName: null, assignedLocation: null, deviceSecretHash: 'secret', ...fields });

/* ── computers ── */

test('approving many computers skips the ones it does not fit, and says why', async () => {
  as({ [DEVICES]: ['Edit'] });
  device('a', { status: 'PENDING' });
  device('b');
  const { status, body } = await post(manage, { deviceIds: ['a', 'b', 'gone', 'a'], action: 'APPROVE' });
  assert.equal(status, 200);
  assert.deepEqual(body.updated, ['a']);
  assert.deepEqual(body.skipped.map((entry) => entry.id), ['b', 'gone']);
  assert.match(body.skipped[0].reason, /not waiting/);
  assert.match(body.skipped[1].reason, /no longer in the register/);
  const saved = db.read('windowsDevices', 'a');
  assert.equal(saved.status, 'ACTIVE');
  assert.equal(saved.statusChangedBy, 'admin');
  assert.equal(saved.deviceSecretHash, 'secret');
  assert.equal(globalThis.__audits.length, 1);
  assert.deepEqual([globalThis.__audits[0].action, globalThis.__audits[0].oldValue, globalThis.__audits[0].newValue], ['DEVICE_APPROVED', 'PENDING', 'ACTIVE']);
});

test('the right for each act is its own', async () => {
  device('a');
  as({ [DEVICES]: ['Edit'] });
  assert.equal((await post(manage, { deviceIds: ['a'], action: 'RETIRE', reason: 'Sold' })).status, 403);
  as({ [DEVICES]: ['Retire'] });
  assert.equal((await post(manage, { deviceIds: ['a'], action: 'UPDATE', changes: { deviceName: 'X' } })).status, 403);
  assert.equal((await post(manage, { deviceIds: ['a'], action: 'RETIRE' })).status, 400, 'a reason is required');
  assert.equal(db.read('windowsDevices', 'a').status, 'ACTIVE');
  assert.equal((await post(manage, { deviceIds: ['a'], action: 'RETIRE', reason: 'Sold' })).status, 200);
  assert.equal(db.read('windowsDevices', 'a').status, 'RETIRED');
  assert.equal(db.read('windowsDevices', 'a').statusReason, 'Sold');
});

test('a request that makes no sense changes nothing', async () => {
  as({ [DEVICES]: ['Edit', 'Retire'] });
  for (const body of [
    { deviceIds: ['a'], action: 'EXPLODE' },
    { deviceIds: [], action: 'APPROVE' },
    { deviceIds: Array.from({ length: 201 }, (_, i) => `d${i}`), action: 'APPROVE' },
    { deviceIds: ['a'], action: 'UPDATE', changes: {} },
    { deviceIds: ['a'], action: 'UPDATE', changes: { deviceName: '   ' } },
    { deviceIds: ['a', 'b'], action: 'UPDATE', changes: { deviceName: 'Same' } },
    { deviceIds: ['a'], action: 'UPDATE', changes: { departmentId: 'nowhere' } },
  ]) assert.equal((await post(manage, body)).status, 400, JSON.stringify(body).slice(0, 80));
  assert.equal(globalThis.__audits.length, 0);
});

test('details are trimmed, and the department carries the register’s own name', async () => {
  as({ [DEVICES]: ['Edit'] });
  db.seed('departments', 'acc', { name: 'Accounts' });
  device('a', { assignedLocation: 'Old room' });
  const { body } = await post(manage, { deviceIds: ['a'], action: 'UPDATE', changes: { deviceName: ' HO-12 ', departmentId: 'acc', departmentName: 'Forged', assignedLocation: '  ' } });
  assert.deepEqual(body, { updated: ['a'], skipped: [] });
  const saved = db.read('windowsDevices', 'a');
  assert.deepEqual([saved.deviceName, saved.departmentId, saved.departmentName, saved.assignedLocation], ['HO-12', 'acc', 'Accounts', null]);
  assert.deepEqual(globalThis.__audits[0].oldValue, { deviceName: 'PC a', departmentId: null, departmentName: null, assignedLocation: 'Old room' });
  const again = await post(manage, { deviceIds: ['a'], action: 'UPDATE', changes: { departmentId: 'acc' } });
  assert.match(again.body.skipped[0].reason, /already has/);
  await post(manage, { deviceIds: ['a'], action: 'UPDATE', changes: { departmentId: null } });
  assert.equal(db.read('windowsDevices', 'a').departmentName, null);
});

test('a block cannot be lifted by going round it', async () => {
  as({ [DEVICES]: ['Edit'] });
  device('a', { status: 'BLOCKED' });
  for (const action of ['RESTORE', 'DISABLE', 'MAINTENANCE']) {
    const { body } = await post(manage, { deviceIds: ['a'], action, reason: 'why' });
    assert.match(body.skipped[0].reason, /blocked/, action);
  }
  as({ [DEVICES]: ['Edit', 'Retire'] });
  assert.match((await post(manage, { deviceIds: ['a'], action: 'RETIRE', reason: 'why' })).body.skipped[0].reason, /blocked/, 'retiring it first is a way round too');
  assert.equal(db.read('windowsDevices', 'a').status, 'BLOCKED');
  as({ [DEVICES]: ['Edit', 'Block'] });
  assert.deepEqual((await post(manage, { deviceIds: ['a'], action: 'RESTORE' })).body.updated, ['a']);
  assert.equal(db.read('windowsDevices', 'a').status, 'ACTIVE');
  const edit = { block: false, retire: false };
  assert.ok('skip' in statusChange('RESTORE', 'RETIRED', edit));
  assert.ok('status' in statusChange('RESTORE', 'RETIRED', { block: false, retire: true }));
  assert.ok('skip' in statusChange('RESTORE', 'PENDING', edit));
  assert.ok('skip' in statusChange('RESTORE', 'ACTIVE', edit));
  assert.ok('skip' in statusChange('MAINTENANCE', 'PENDING', edit));
  assert.equal(statusChange('RESTORE', 'MAINTENANCE', edit).status, 'ACTIVE');
});

test('a computer taken out of service does not keep a session open', async () => {
  as({ [DEVICES]: ['Edit', 'Retire'] });
  device('a');
  const now = new Date();
  const quiet = new Date(now.getTime() - 3 * 3_600_000).toISOString();
  const session = { deviceId: 'a', userId: 'u', status: 'OPEN', loginAt: new Date(now.getTime() - 5 * 3_600_000).toISOString(), lastActivityAt: null };
  db.seed('windowsSessions', 'live', { ...session, lastHeartbeatAt: now.toISOString() });
  db.seed('windowsSessions', 'quiet', { ...session, lastHeartbeatAt: quiet });
  db.seed('windowsSessions', 'other', { ...session, deviceId: 'b', lastHeartbeatAt: quiet });
  db.seed('windowsSessions', 'done', { ...session, status: 'CLOSED', lastHeartbeatAt: quiet });
  await post(manage, { deviceIds: ['a'], action: 'DISABLE', reason: 'Repair' });
  const closed = Object.fromEntries(globalThis.__closed.map((entry) => [entry.id, entry]));
  assert.deepEqual(Object.keys(closed).sort(), ['live', 'quiet']);
  assert.deepEqual([closed.live.endReason, closed.live.estimated], ['DEVICE_BLOCKED', false]);
  assert.deepEqual([closed.quiet.endedAt, closed.quiet.estimated], [quiet, true], 'credited only until it was last heard from');
});

/* ── what happened on one ── */

test('sign-ins on a computer follow the caller’s activity scope', async () => {
  const session = (id, userId, departmentId, day, clock) => db.seed('windowsSessions', id, { deviceId: 'a', userId, userName: userId, departmentId, workDate: day, loginAt: at(day, clock), logoutAt: null, status: 'OPEN', activeSeconds: 99 });
  session('s1', 'ravi', 'acc', daysAgo(2), '09:00');
  session('s2', 'mina', 'civil', daysAgo(1), '09:00');
  session('s3', 'admin', null, today, '00:01');
  session('old', 'ravi', 'acc', daysAgo(31), '09:00');
  db.seed('windowsSessions', 'elsewhere', { deviceId: 'b', userId: 'ravi', departmentId: 'acc', workDate: today, loginAt: at(today, '00:01') });
  const seen = async () => (await get(activity, '?deviceId=a')).body.sessions?.map((row) => row.id) ?? null;

  as({ [DEVICES]: ['View'], [ACTIVITY]: ['View All'] });
  assert.deepEqual(await seen(), ['s3', 's2', 's1'], 'newest first, thirty days');
  as({ [DEVICES]: ['View'], [ACTIVITY]: ['View Department'] }, { departmentIds: ['acc'] });
  assert.deepEqual(await seen(), ['s3', 's1']);
  as({ [DEVICES]: ['View'] });
  assert.equal(await seen(), null, 'only their own is not who used the computer, so nothing is claimed');
  globalThis.__settings = { employeeSelfViewEnabled: false };
  assert.equal(await seen(), null);
  as({ [ACTIVITY]: ['View All'] });
  assert.equal((await get(activity, '?deviceId=a')).status, 403, 'the register’s own permission still comes first');
});

test('a computer’s history needs the audit log’s permission, and leaves activity out of the sign-ins', async () => {
  for (let i = 0; i < 60; i += 1) db.seed('windowsAuditLogs', `e${i}`, { targetId: 'a', action: 'DEVICE_UPDATED', actorName: 'Asha', at: new Date(1_700_000_000_000 + i * 1000).toISOString() });
  db.seed('windowsAuditLogs', 'x', { targetId: 'b', action: 'DEVICE_UPDATED', at: '2026-01-01T00:00:00.000Z' });
  db.seed('windowsSessions', 's', { deviceId: 'a', userId: 'u', workDate: today, loginAt: at(today, '00:01'), activeSeconds: 99, status: 'OPEN' });
  as({ [DEVICES]: ['View'], [ACTIVITY]: ['View All'] });
  const without = (await get(activity, '?deviceId=a')).body;
  assert.equal(without.history, null);
  assert.equal('activeSeconds' in without.sessions[0], false);
  as({ [DEVICES]: ['View'], 'Windows Agent.Audit Logs': ['View'] });
  const { history } = (await get(activity, '?deviceId=a')).body;
  assert.equal(history.length, 50);
  assert.equal(history[0].id, 'e59');
});

/* ── correcting a day ── */

const DAY = daysAgo(3);
const day = (userId, fields = {}) => db.seed('windowsDailyActivity', `${userId}__${DAY}`, { userId, userName: 'Ravi', workDate: DAY, departmentId: 'acc', firstLoginAt: at(DAY, '09:40'), lastLogoutAt: at(DAY, '14:00'), sessionSeconds: 15_600, updatedAt: 'then', ...fields });
const correction = (fields = {}) => ({ userId: 'ravi', workDate: DAY, firstLoginAt: null, lastLogoutAt: at(DAY, '18:05'), note: 'Power cut at two', ...fields });

test('a correction is kept beside the recorded times, and can be taken away', async () => {
  as({ [ATTENDANCE]: ['Edit'], [ACTIVITY]: ['View All'] });
  day('ravi');
  const { status, body } = await post(correct, correction());
  assert.equal(status, 200);
  assert.equal(body.correction.lastLogoutAt, at(DAY, '18:05'));
  assert.equal(body.correction.firstLoginAt, null);
  assert.equal(body.correction.correctedByName, 'Asha Admin');
  const saved = db.read('windowsDailyActivity', `ravi__${DAY}`);
  assert.deepEqual([saved.firstLoginAt, saved.lastLogoutAt, saved.sessionSeconds, saved.updatedAt], [at(DAY, '09:40'), at(DAY, '14:00'), 15_600, 'then']);
  assert.equal(globalThis.__audits[0].action, 'ATTENDANCE_CORRECTED');
  assert.equal(globalThis.__audits[0].oldValue.recorded.lastLogoutAt, at(DAY, '14:00'));

  assert.equal((await post(correct, correction({ clear: true, note: '' }))).body.correction, null);
  assert.equal(db.read('windowsDailyActivity', `ravi__${DAY}`).correction, null);
  assert.equal(globalThis.__audits[1].oldValue.correction.note, 'Power cut at two');
  assert.equal((await post(correct, correction({ clear: true, note: '' }))).status, 409);
});

test('nobody corrects a day outside their reach, or their own', async () => {
  day('ravi');
  day('admin');
  as({ [ACTIVITY]: ['View All'] });
  assert.equal((await post(correct, correction())).status, 403);
  as({ [ATTENDANCE]: ['Edit'], [ACTIVITY]: ['View Department'] }, { departmentIds: ['civil'] });
  const outside = await post(correct, correction());
  const missing = await post(correct, correction({ userId: 'nobody' }));
  assert.equal(outside.status, 404);
  assert.deepEqual(outside.body, missing.body, 'the answer does not give away who was at work');
  as({ [ATTENDANCE]: ['Edit'], [ACTIVITY]: ['View Department'] }, { departmentIds: ['acc'] });
  assert.equal((await post(correct, correction())).status, 200);
  assert.equal((await post(correct, correction({ userId: 'admin' }))).status, 403);
  as({ [ATTENDANCE]: ['Edit'], [ACTIVITY]: ['View All'] });
  assert.equal((await post(correct, correction({ userId: 'admin' }))).status, 200);
});

test('a corrected time belongs to the day and makes sense beside the other one', () => {
  const now = new Date(Date.parse(`${DAY}T00:00:00Z`) + 2 * 86_400_000);
  const recorded = { firstLoginAt: at(DAY, '09:40'), lastLogoutAt: at(DAY, '14:00') };
  const check = (firstLoginAt, lastLogoutAt, moment = now) => checkCorrection({ workDate: DAY, firstLoginAt, lastLogoutAt }, recorded, moment);
  const next = daysAgo(2);
  assert.ok('problem' in check(null, null));
  assert.ok('problem' in check('nine', null));
  assert.match(check(at(DAY, '15:00'), null).problem, /recorded sign-out/);
  assert.match(check(null, at(DAY, '09:00')).problem, /recorded sign-in/);
  assert.match(check(at(DAY, '15:00'), at(DAY, '10:00')).problem, /before the sign-out/);
  assert.match(check(at(next, '00:30'), null).problem, /on the day/);
  assert.match(check(null, at(next, '06:01')).problem, /06:00 AM/);
  assert.equal(check(null, at(next, '06:00')).lastLogoutAt, at(next, '06:00'));
  assert.equal(check(at(DAY, '00:00'), null).firstLoginAt, at(DAY, '00:00'), 'midnight in India, not in UTC');
  assert.match(check(null, at(DAY, '18:00'), new Date(at(DAY, '17:00'))).problem, /not come yet/);
});

test('a correction needs a reason, a day and a person', async () => {
  as({ [ATTENDANCE]: ['Edit'], [ACTIVITY]: ['View All'] });
  day('ravi');
  for (const fields of [{ note: ' x ' }, { note: 'x'.repeat(501) }, { workDate: 'today' }, { userId: '' }, { workDate: '2999-01-01' }]) {
    assert.equal((await post(correct, correction(fields))).status, 400, JSON.stringify(fields).slice(0, 60));
  }
});

/* ── maintenance, controls, approvers ── */

test('maintenance asked for without a length lasts half an hour', async () => {
  as({ [DEVICES]: ['Edit'] });
  device('a');
  const minutes = async (durationMinutes) => {
    const { body } = await post(maintenance, { deviceId: 'a', action: 'GRANT', reason: 'Printer', durationMinutes });
    return (Date.parse(body.maintenance.expiresAt) - Date.parse(body.maintenance.grantedAt)) / 60_000;
  };
  assert.deepEqual([await minutes(undefined), await minutes(0), await minutes(2), await minutes(60), await minutes(9999)], [30, 30, 5, 60, 480]);
});

test('saving security controls without any does not switch every one on', async () => {
  as({ [DEVICES]: ['Edit'] });
  device('a', { securityPolicy: { taskManagerLocked: false } });
  assert.equal((await post(securityPolicy, { deviceId: 'a', reason: 'Oops' })).status, 400);
  assert.deepEqual(db.read('windowsDevices', 'a').securityPolicy, { taskManagerLocked: false });
});

test('an approver’s department comes from their access when their record has none', async () => {
  as({ [DEVICES]: ['View'] });
  db.seed('departments', 'it', { name: 'IT' });
  db.seed('roles', 'r', { name: 'Agent admin', permissions: { [DEVICES]: ['View', 'Edit'] } });
  db.seed('users', 'priya', { name: 'Priya', email: 'p@example.com', role: 'Agent admin', status: 'Active' });
  db.seed('accessGrants', 'priya', { departmentIds: ['it'] });
  const { status, body } = await get(approvers);
  assert.equal(status, 200);
  assert.deepEqual(body.approvers.map((entry) => [entry.name, entry.departmentName]), [['Priya', 'IT']]);
});

/* ── one person's timeline ── */

test('a timeline opens for whoever may see the day, by the department the day was filed under', async () => {
  const wd = daysAgo(1);
  db.seed('windowsDailyActivity', `u1__${wd}`, { userId: 'u1', workDate: wd, departmentId: 'd1' });
  db.seed('windowsActivityEvents', 'late', { userId: 'u1', workDate: wd, startedAt: at(wd, '11:00') });
  db.seed('windowsActivityEvents', 'early', { userId: 'u1', workDate: wd, startedAt: at(wd, '09:00') });
  db.seed('windowsActivityEvents', 'other', { userId: 'u2', workDate: wd, startedAt: at(wd, '09:00') });
  const query = `?userId=u1&workDate=${wd}`;

  as({ [ACTIVITY]: ['View Department'] }, { departmentIds: ['d1'] });
  const seen = await get(timeline, query);
  assert.equal(seen.status, 200);
  assert.deepEqual(seen.body.events.map((event) => event.id), ['early', 'late'], 'only that person, in order');

  as({ [ACTIVITY]: ['View Department'] }, { departmentIds: ['d2'] });
  assert.equal((await get(timeline, query)).status, 403, 'another department');
  as({});
  assert.equal((await get(timeline, query)).status, 403, 'an ordinary employee');
  as({}, { userId: 'u1' });
  assert.equal((await get(timeline, query)).status, 200, 'their own day');
  globalThis.__settings = { employeeSelfViewEnabled: false };
  assert.equal((await get(timeline, query)).status, 403, 'their own day, with self-view switched off');
  assert.equal((await get(timeline, '?userId=u1&workDate=yesterday')).status, 400);
});
