/**
 * The work directory and the calls report, run through their routes on an in-memory database.
 *
 *   node --import ./tests/helpers/server-module-hooks.mjs --test tests/work-calls-directory.test.mjs
 */

import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { beforeEach, test } from 'node:test';

import { FakeFirestore } from './helpers/fake-firestore.mjs';

// `work-calls-server.ts` reaches the database by a relative import, which the shared hooks do not
// stand in for: without this the test would open the real one. Registered last, so asked first.
const STANDINS = {
  'standin:firebase-admin': 'export const getFirebaseAdminFirestore = () => globalThis.__db;',
  'standin:windows-agent-server': `
    export const clientIpOf = () => null;
    export async function writeAudit(entry) { globalThis.__audits.push(entry); }
    export async function loadWindowsAgentSettings() { return { employeeSelfViewEnabled: globalThis.__selfView }; }
  `,
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    const name = `standin:${specifier.replace(/\.ts$/, '').split('/').pop()}`;
    if (/^(\.|@\/)/.test(specifier) && Object.hasOwn(STANDINS, name)) return { url: name, shortCircuit: true };
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (Object.hasOwn(STANDINS, url)) return { format: 'module', source: STANDINS[url], shortCircuit: true };
    return nextLoad(url, context);
  },
});

const contacts = await import('../src/app/api/work-calls/contacts/route.ts');
const report = await import('../src/app/api/work-calls/report/route.ts');
const { startCall } = await import('../src/lib/work-calls-server.ts');

const DEVICES = 'Windows Agent.Devices';
const ACTIVITY = 'Windows Agent.Activity';
const REPORTS = 'Windows Agent.Reports';

let caller;
const as = (userId, permissions, departmentIds = []) => {
  caller = { userId, userName: userId.toUpperCase(), permissions, access: permissions, departmentIds };
};
globalThis.__authenticate = async () => caller;

beforeEach(() => {
  globalThis.__db = new FakeFirestore();
  globalThis.__audits = [];
  globalThis.__selfView = true;
  as('admin', { [DEVICES]: ['View', 'Edit'] });
});

const read = async (response) => ({ status: response.status, body: await response.json() });
const get = async (query = '') => read(await contacts.GET(new Request(`http://test/api/work-calls/contacts${query}`)));
const post = async (body) =>
  read(await contacts.POST(new Request('http://test/api/work-calls/contacts', { method: 'POST', body: JSON.stringify(body) })));
const calls = async (from, to) => read(await report.GET(new Request(`http://test/api/work-calls/report?from=${from}&to=${to}`)));

/* ── the directory ───────────────────────────────────────────────────────────────────────── */

test('a contact is added whole, and the addition is on the audit trail', async () => {
  const { status, body } = await post({ name: 'R. Das', mobile: '+91 98765 43210', company: 'TPSODL', contactType: 'CLIENT' });
  assert.equal(status, 200);
  const stored = globalThis.__db.read('workContacts', body.contact.id);
  assert.equal(stored.mobileNormalized, '9876543210');
  assert.equal(stored.active, true);
  assert.equal(stored.projectId, null);
  assert.equal(stored.createdBy, 'admin');
  assert.deepEqual(globalThis.__audits.map((entry) => [entry.action, entry.targetId]), [['CONTACT_SAVED', body.contact.id]]);
});

test('an edit changes what it sends and keeps the project, site and employee it does not', async () => {
  globalThis.__db.seed('workContacts', 'c1', {
    name: 'R. Das', mobile: '9876543210', mobileNormalized: '9876543210', company: 'TPSODL', designation: 'Engineer',
    email: null, projectId: 'p7', siteId: 's2', department: null, userId: 'u5', contactType: 'CLIENT', active: true,
    createdAt: '2026-01-01T00:00:00.000Z', createdBy: 'first',
  });
  const { status, body } = await post({ contactId: 'c1', name: 'R. K. Das', mobile: '9876500000', company: '' });
  assert.equal(status, 200);
  const stored = globalThis.__db.read('workContacts', 'c1');
  assert.equal(stored.name, 'R. K. Das');
  assert.equal(stored.mobileNormalized, '9876500000');
  assert.equal(stored.company, null, 'a field sent empty is cleared');
  assert.deepEqual([stored.projectId, stored.siteId, stored.userId, stored.designation], ['p7', 's2', 'u5', 'Engineer']);
  assert.equal(stored.contactType, 'CLIENT', 'a type that was not sent is kept');
  assert.equal(stored.createdBy, 'first');
  assert.equal(body.contact.projectId, 'p7');
});

test('a number already in the directory is refused, however it is typed', async () => {
  await post({ name: 'R. Das', mobile: '9876543210' });
  const again = await post({ name: 'Das sir', mobile: '098765 43210' });
  assert.equal(again.status, 409);
  assert.match(again.body.error, /R\. Das/);
});

test('a removed contact leaves the list, and adding its number again brings the same record back', async () => {
  const added = await post({ name: 'R. Das', mobile: '9876543210', company: 'TPSODL' });
  const id = added.body.contact.id;
  assert.equal((await post({ contactId: id, remove: true })).status, 200);
  assert.equal(globalThis.__db.read('workContacts', id).active, false);
  assert.deepEqual((await get('?all=1')).body.contacts, []);
  assert.deepEqual((await get()).body.contacts, []);
  await assert.rejects(startCall({ contactId: id }, { userId: 'u1', employeeId: null }), /no longer in the directory/);

  const back = await post({ name: 'R. K. Das', mobile: '+91 9876543210' });
  assert.equal(back.status, 200);
  assert.equal(back.body.contact.id, id);
  assert.equal(globalThis.__db.read('workContacts', id).company, 'TPSODL');
  assert.deepEqual((await get('?all=1')).body.contacts.map((contact) => contact.name), ['R. K. Das']);
  assert.deepEqual(globalThis.__audits.map((entry) => entry.action), ['CONTACT_SAVED', 'CONTACT_REMOVED', 'CONTACT_SAVED']);
});

test('the whole directory and every change need Devices Edit; searching it does not', async () => {
  await post({ name: 'R. Das', mobile: '9876543210' });
  as('clerk', { [DEVICES]: ['View'] });
  assert.equal((await get('?all=1')).status, 403);
  assert.equal((await post({ name: 'X', mobile: '9999999999' })).status, 403);
  assert.equal((await post({ contactId: 'any', remove: true })).status, 403);
  assert.equal((await get('?q=43210')).body.contacts.length, 1);
});

test('an edit or a removal of a contact that is not there says so', async () => {
  assert.equal((await post({ contactId: 'gone', name: 'X', mobile: '9999999999' })).status, 404);
  assert.equal((await post({ contactId: 'gone', remove: true })).status, 404);
  assert.equal((await post({ remove: true })).status, 400);
});

/* ── the report ──────────────────────────────────────────────────────────────────────────── */

function seedCalls() {
  const db = globalThis.__db;
  db.seed('departments', 'd1', { name: 'Projects' });
  db.seed('departments', 'd2', { name: 'Accounts' });
  db.seed('users', 'u1', { name: 'Asha' });
  db.seed('users', 'u2', { name: 'Bikash' });
  db.seed('users', 'u3', { name: 'Chitra' });
  db.seed('accessGrants', 'u1', { departmentIds: ['d1'] });
  db.seed('accessGrants', 'u2', { departmentIds: ['d2'] });
  const call = (id, userId, workDate, state, durationSeconds, contactType = 'CLIENT') =>
    db.seed('workCalls', id, { userId, workDate, dialledAt: `${workDate}T06:00:00.000Z`, state, durationSeconds, contactType, contactName: 'X' });
  call('a', 'u1', '2026-12-01', 'COMPLETED', 600);
  call('b', 'u1', '2026-12-02', 'COMPLETED', 300, 'VENDOR');
  call('c', 'u1', '2026-12-02', 'DIALLED', null);
  call('d', 'u1', '2026-12-02', 'CANCELLED', null);
  call('e', 'u2', '2026-12-02', 'NOT_CONFIRMED', null);
  call('f', 'u3', '2026-12-31', 'COMPLETED', 60);
}

test('the report adds up each person: only confirmed calls carry time', async () => {
  seedCalls();
  as('hr', { [REPORTS]: ['View'], [ACTIVITY]: ['View All'] });
  const { status, body } = await calls('2026-12-01', '2026-12-30');
  assert.equal(status, 200);
  assert.equal(body.truncated, false);
  assert.deepEqual(body.rows.map((row) => [row.userName, row.departmentName, row.calls, row.completed, row.notConfirmed, row.totalSeconds]), [
    ['Asha', 'Projects', 4, 2, 1, 900],
    ['Bikash', 'Accounts', 1, 0, 1, 0],
  ]);
  assert.deepEqual(body.rows[0].byType, [{ contactType: 'CLIENT', calls: 1, seconds: 600 }, { contactType: 'VENDOR', calls: 1, seconds: 300 }]);
});

test('a department manager sees their department and themselves; anybody else only themselves', async () => {
  seedCalls();
  as('u2', { [REPORTS]: ['View'], [ACTIVITY]: ['View Department'] }, ['d1']);
  assert.deepEqual((await calls('2026-12-01', '2026-12-31')).body.rows.map((row) => row.userId), ['u1', 'u2']);
  as('u3', { [REPORTS]: ['View'] });
  assert.deepEqual((await calls('2026-12-01', '2026-12-31')).body.rows.map((row) => row.userId), ['u3']);
  globalThis.__selfView = false;
  assert.deepEqual((await calls('2026-12-01', '2026-12-31')).body.rows, []);
});

test('the report needs Reports View and a sensible period', async () => {
  as('u1', { [ACTIVITY]: ['View All'] });
  assert.equal((await calls('2026-12-01', '2026-12-02')).status, 403);
  as('hr', { [REPORTS]: ['View'], [ACTIVITY]: ['View All'] });
  assert.equal((await calls('2026-12-02', '2026-12-01')).status, 400);
  assert.equal((await calls('2026-02-31', '2026-03-01')).status, 400);
  assert.equal((await calls('2026-01-01', '2026-12-31')).status, 400);
});
