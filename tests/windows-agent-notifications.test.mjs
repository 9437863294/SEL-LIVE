/**
 * Desktop alerts end to end on the server, without a database: who gets one, what a PC is given to
 * show, what the delivery figures count, and how an alert ends.
 *
 * Run: node --import ./tests/helpers/server-module-hooks.mjs --test tests/windows-agent-notifications.test.mjs
 *
 * The module imports `./firebase-admin` and `./windows-agent-server` relatively, which the shared
 * hooks would load for real. They are replaced here before anything is imported, so no test can
 * reach the live database.
 */

import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { beforeEach, test } from 'node:test';

import { FakeFirestore } from './helpers/fake-firestore.mjs';

const STUBS = {
  'wa:admin': `export const getFirebaseAdminFirestore = () => globalThis.__db; export const getFirebaseAdminAuth = () => { throw new Error('no auth in tests'); };`,
  'wa:server': `
    export class AgentRequestError extends Error { constructor(message, status = 400) { super(message); this.status = status; } }
    export async function writeAudit(entry) { (globalThis.__audits ??= []).push(entry); }
  `,
  'wa:firestore': `export const FieldValue = { serverTimestamp: () => ({ __op: 'serverTimestamp' }), increment: (by) => ({ __op: 'waIncrement', by }) };`,
  'wa:access': `
    export class AccessDeniedError extends Error { constructor(message, status = 403) { super(message); this.status = status; } }
    export const accessErrorResponse = (error) => ({ message: error?.message ?? 'error', status: error?.status ?? 500 });
    export const authenticateAccess = async () => globalThis.__caller;
    const holds = (context, resource, action) => Boolean(context.permissions[resource]?.includes(action));
    export function requireAccess(context, resource, action) { if (!holds(context, resource, action)) throw new AccessDeniedError(action + ' is required.'); }
    export function requireAnyAccess(context, refs) { if (!refs.some((ref) => holds(context, ref.resource, ref.action))) throw new AccessDeniedError('not allowed'); }
  `,
};
const STUB_OF = [
  [/^(\.|@\/lib)\/firebase-admin$/, 'wa:admin'],
  [/^(\.|@\/lib)\/windows-agent-server$/, 'wa:server'],
  [/^firebase-admin\/firestore$/, 'wa:firestore'],
  [/^@\/lib\/access-control-server$/, 'wa:access'],
];
registerHooks({
  resolve(specifier, context, nextResolve) {
    const stub = STUB_OF.find(([pattern]) => pattern.test(specifier));
    return stub ? { url: stub[1], shortCircuit: true } : nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    return Object.hasOwn(STUBS, url) ? { format: 'module', source: STUBS[url], shortCircuit: true } : nextLoad(url, context);
  },
});

/** The shared stand-in, with the counter it lacks. Its snapshots get their `get(field)` below. */
class Db extends FakeFirestore {
  _apply(write) {
    const current = this._store.get(write.ref.path);
    const at = (field) => field.split('.').reduce((value, part) => value?.[part], current) ?? 0;
    const data = write.data && Object.fromEntries(Object.entries(write.data).map(([key, value]) => [key, value?.__op === 'waIncrement' ? at(key) + value.by : value]));
    super._apply({ ...write, data });
  }
}

const RESOURCE = 'Windows Agent.Notifications';
const ACTOR = { userId: 'admin', userName: 'Admin' };
const T0 = Date.now();
const later = (minutes) => new Date(T0 + minutes * 60_000);

let lib;
beforeEach(async () => {
  globalThis.__db = new Db();
  globalThis.__audits = [];
  const probe = await globalThis.__db.collection('x').doc('y').get();
  Object.getPrototypeOf(probe).get ??= function get(field) {
    return field.split('.').reduce((value, part) => value?.[part], this._data);
  };
  lib ??= await import('../src/lib/windows-agent-notifications.ts');
  const db = globalThis.__db;
  db.seed('users', 'u1', { name: 'Asha', email: 'asha@x.in', status: 'Active', departmentId: 'civil' });
  db.seed('users', 'u2', { name: 'Bimal', email: 'bimal@x.in', status: 'Active' });
  db.seed('users', 'u3', { name: 'Chitra', email: 'chitra@x.in', status: 'Active', employeeId: '313' });
  db.seed('users', 'u4', { name: 'Dev', email: 'dev@x.in', status: 'Active' });
  db.seed('users', 'gone', { name: 'Gone', email: 'gone@x.in', status: 'Inactive', departmentId: 'civil' });
  db.seed('departments', 'civil', { name: 'Civil' });
  db.seed('accessGrants', 'u2', { departmentIds: ['civil'] });
  db.seed('employees', '313', { department: 'Civil', employeeNo: 'E1' });
});

const raise = (over = {}) =>
  lib.raiseAgentNotification({ type: 'ANNOUNCEMENT', title: 'Hello', message: 'World', target: { userIds: ['u1'] }, module: 'Test', actor: ACTOR, ...over });
const receipt = (id, user = 'u1') => globalThis.__db.read('windowsNotificationReceipts', `${id}__${user}`);
const alertOf = (id) => globalThis.__db.read('windowsNotifications', id);
const report = (notificationId, status, over = {}) => lib.recordNotificationReceipt({ notificationId, userId: 'u1', deviceId: 'pc1', status, ...over });
const pendingIds = async (now, userId = 'u1') => (await lib.fetchPendingNotifications({ userId, now })).map((entry) => entry.id);

test('a department is found in the account, the access grant and the HR record', async () => {
  const { recipients, notificationId } = await raise({ target: { departmentIds: ['civil'] } });
  assert.equal(recipients, 3);
  assert.deepEqual([...alertOf(notificationId).recipientUserIds].sort(), ['u1', 'u2', 'u3']);
});

test('a recipient list that cannot be read stops the send', async () => {
  const db = globalThis.__db;
  const collection = db.collection.bind(db);
  db.collection = (name) => (name === 'accessGrants' ? { where: () => ({ get: async () => { throw new Error('unavailable'); } }) } : collection(name));
  await assert.rejects(raise({ target: { userIds: ['u4'], departmentIds: ['civil'] } }), (error) => error.status === 503);
  assert.ok(![...db._store.keys()].some((key) => key.startsWith('windowsNotifications/')));
});

test('a button without snooze minutes is stored without them', async () => {
  const { notificationId } = await raise({ actions: [{ label: 'Open', action: 'OPEN' }, { label: 'Later', action: 'SNOOZE', snoozeMinutes: 9999 }, { label: 'Bad', action: 'FORMAT' }] });
  assert.deepEqual(alertOf(notificationId).actions, [{ label: 'Open', action: 'OPEN', deepLink: null }, { label: 'Later', action: 'SNOOZE', deepLink: null, snoozeMinutes: 1440 }]);
});

test('an alert ends fourteen days after it starts unless told otherwise', async () => {
  const start = later(60).toISOString();
  const { notificationId } = await raise({ startAt: start });
  assert.equal(Date.parse(alertOf(notificationId).expiresAt) - Date.parse(start), 14 * 86_400_000);
});

test('what makes no sense is refused in words', async () => {
  const refused = (over, pattern) => assert.rejects(raise(over), (error) => error.status === 400 && pattern.test(error.message));
  await refused({ type: 'PARTY' }, /kind of alert/);
  await refused({ priority: 'URGENT' }, /priority/);
  await refused({ startAt: 'soon' }, /not a date/);
  await refused({ startAt: later(60).toISOString(), expiresAt: later(30).toISOString() }, /stop being shown/);
  await refused({ expiresAt: later(-30).toISOString() }, /stop being shown/);
  await refused({ deepLink: 'https://evil.example' }, /path inside/);
  await refused({ target: { userIds: ['gone'] } }, /No active person/);
  assert.throws(() => lib.readTarget({}), /who the alert is for/);
  assert.deepEqual(lib.readTarget({ allEmployees: true, userIds: ['u1'] }), { allEmployees: true });
});

test('scheduled and finished alerts do not crowd out the one that is due', async () => {
  for (let index = 0; index < 40; index += 1) await raise({ title: `Later ${index}`, startAt: later(120).toISOString() });
  const { notificationId } = await raise({ title: 'Now' });
  assert.deepEqual(await pendingIds(later(1)), [notificationId]);
  assert.equal((await pendingIds(later(121))).length, 25);
});

test('old receipts without an end of their own are closed when a PC asks', async () => {
  const db = globalThis.__db;
  db.seed('windowsNotifications', 'old', { title: 'Old', deliveryCounts: { expired: 0 } });
  db.seed('windowsNotificationReceipts', 'old__u1', { notificationId: 'old', userId: 'u1', status: 'CREATED', createdAt: later(-15 * 1440).toISOString() });
  assert.deepEqual(await pendingIds(later(0)), []);
  assert.equal(receipt('old').status, 'EXPIRED');
  assert.equal(alertOf('old').deliveryCounts.expired, 1);
});

test('a snoozed alert is shown once more, and counted once', async () => {
  const { notificationId } = await raise();
  await report(notificationId, 'DISPLAYED', { now: later(1) });
  await report(notificationId, 'SNOOZED', { now: later(2), snoozeMinutes: 10 });
  // The first showing, reported late, does not end the snooze.
  assert.equal((await report(notificationId, 'DISPLAYED', { now: later(3) })).applied, false);
  assert.deepEqual(await pendingIds(later(5)), []);
  assert.deepEqual(await pendingIds(later(13)), [notificationId]);
  assert.equal((await report(notificationId, 'DISPLAYED', { now: later(13) })).applied, true);
  assert.deepEqual(await pendingIds(later(14)), []);
  assert.equal(alertOf(notificationId).deliveryCounts.displayed, 1);
});

test('a click proves the alert arrived and was shown, whatever order the reports come in', async () => {
  const { notificationId } = await raise();
  await report(notificationId, 'CLICKED');
  await report(notificationId, 'CLICKED');
  await report(notificationId, 'DISPLAYED');
  const { delivered, displayed, clicked } = alertOf(notificationId).deliveryCounts;
  assert.deepEqual({ delivered, displayed, clicked }, { delivered: 1, displayed: 1, clicked: 1 });
  assert.equal(receipt(notificationId).status, 'CLICKED');
});

test('the expiry job gets past the first page and does not read an alert twice', async () => {
  const ids = [];
  for (let index = 0; index < 7; index += 1) ids.push((await raise({ title: `A${index}`, expiresAt: later(10).toISOString() })).notificationId);
  await report(ids[0], 'ACKNOWLEDGED');
  assert.equal(await lib.expireStaleNotifications({ now: later(11), limit: 2 }), 6);
  assert.ok(ids.every((id) => alertOf(id).sweepAt === null));
  assert.equal(receipt(ids[0]).status, 'ACKNOWLEDGED');
  assert.equal(alertOf(ids[6]).deliveryCounts.expired, 1);
  assert.equal(await lib.expireStaleNotifications({ now: later(12), limit: 2 }), 0);
});

/* ── the routes ─────────────────────────────────────────────────────────────────────────────── */

const caller = (...actions) => { globalThis.__caller = { ...ACTOR, permissions: { [RESOURCE]: actions } }; };
const post = async (name, body) => {
  const { POST } = await import(`../src/app/api/windows-agent/notifications/${name}/route.ts`);
  const response = await POST(new Request('http://x/', { method: 'POST', body: JSON.stringify(body) }));
  return { status: response.status, body: await response.json() };
};
const receiptsOf = async (id) => {
  const { GET } = await import('../src/app/api/windows-agent/notifications/receipts/route.ts');
  const response = await GET(new Request(`http://x/?id=${id}`));
  return { status: response.status, body: await response.json() };
};

test('cancelling stops the alert where it has not been shown and leaves the rest', async () => {
  const { notificationId } = await raise({ target: { userIds: ['u1', 'u2'] } });
  await report(notificationId, 'DISPLAYED');
  caller('View');
  assert.equal((await post('cancel', { notificationId })).status, 403);
  caller('Send');
  assert.deepEqual((await post('cancel', { notificationId })).body, { cancelled: 1 });
  assert.equal(receipt(notificationId, 'u1').status, 'DISPLAYED');
  assert.equal(receipt(notificationId, 'u2').status, 'EXPIRED');
  assert.equal(alertOf(notificationId).cancelledByName, 'Admin');
  assert.deepEqual(await pendingIds(later(1), 'u2'), []);
  assert.equal(globalThis.__audits.at(-1).action, 'NOTIFICATION_CANCELLED');
  assert.equal((await post('cancel', { notificationId })).status, 409);
  assert.equal((await post('cancel', { notificationId: 'none' })).status, 404);
});

test('an alert to everybody needs the broadcast right, to send and to cancel', async () => {
  const everybody = { title: 'All', message: 'Hands', target: { allEmployees: true } };
  caller('Send');
  assert.equal((await post('send', everybody)).status, 403);
  caller('Send', 'Send Broadcast');
  const sent = await post('send', everybody);
  assert.equal(sent.body.recipients, 4);
  caller('Send');
  assert.equal((await post('cancel', { notificationId: sent.body.notificationId })).status, 403);
});

test('a send that matches nobody says so instead of "something went wrong"', async () => {
  caller('Send');
  const answer = await post('send', { title: 'A', message: 'B', target: { departmentIds: ['nowhere'] } });
  assert.equal(answer.status, 400);
  assert.match(answer.body.error, /No active person/);
});

test('names behind the figures need View Delivery or Send', async () => {
  const { notificationId } = await raise({ target: { userIds: ['u2', 'u1'] } });
  globalThis.__db.seed('windowsDevices', 'pc1', { deviceName: 'SEL-HO-1' });
  await report(notificationId, 'DISPLAYED');
  caller('View');
  assert.equal((await receiptsOf(notificationId)).status, 403);
  caller('View Delivery');
  const { receipts } = (await receiptsOf(notificationId)).body;
  assert.deepEqual(receipts.map((row) => [row.userName, row.status, row.deviceName]), [['Asha', 'DISPLAYED', 'SEL-HO-1'], ['Bimal', 'CREATED', null]]);
});
