/**
 * The server side of Project Management › Settings › Access, run against a fake Firestore: who may
 * read and save, and that a save touches only Project Management rights.
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import { registerHooks } from 'node:module';
import { existsSync, statSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const src = path.join(root, 'src');
const fakeFirestoreUrl = pathToFileURL(path.join(root, 'tests', 'helpers', 'fake-firestore.mjs')).href;
const accessControlUrlValue = pathToFileURL(path.join(src, 'lib', 'access-control.ts')).href;

const STUBS = {
  'server-only': 'export {};',
  'firebase-admin/firestore': `export { FieldValue } from ${JSON.stringify(fakeFirestoreUrl)};`,
  firebaseAdmin: `
    export const getFirebaseAdminFirestore = () => globalThis.__db;
    export const getFirebaseAdminAuth = () => ({ verifyIdToken: async () => { throw new Error('not used'); } });
  `,
  // The real one uses a constructor parameter property, which strip-types cannot run. This stand-in
  // keeps its behaviour for what the access server uses: requireAccess is hasPermission, unscoped.
  accessControlServer: `
    import { hasPermission } from ${JSON.stringify(accessControlUrlValue)};
    export class AccessDeniedError extends Error { constructor(message, status = 403) { super(message); this.status = status; this.name = 'AccessDeniedError'; } }
    export function requireAccess(context, resource, action, scope) {
      if (!hasPermission(context.access, resource, action, scope)) throw new AccessDeniedError(action + ' permission on ' + resource + ' is required.');
    }
    export async function loadAccessConfig() {
      const [roles, scopes] = await Promise.all([globalThis.__db.collection('roles').get(), globalThis.__db.collection('accessScopeGrants').get()]);
      return { roles: roles.docs.map((d) => ({ id: d.id, ...d.data() })), scopeGrants: scopes.docs.map((d) => ({ id: d.id, ...d.data() })) };
    }
  `,
  accessPermissionsServer: `
    export async function syncUserPermissions(ids) { (globalThis.__synced ??= []).push(...(ids ?? ['*'])); return {}; }
    export async function syncOwnPermissions() {}
  `,
};
const findFile = (base) =>
  [`${base}.ts`, `${base}.tsx`, path.join(base, 'index.ts')].find((candidate) => existsSync(candidate) && statSync(candidate).isFile()) ??
  null;

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (Object.hasOwn(STUBS, specifier)) return { url: `stub:${specifier}`, shortCircuit: true };
    let file = null;
    if (specifier.startsWith('@/')) file = findFile(path.join(src, specifier.slice(2)));
    else if ((specifier.startsWith('./') || specifier.startsWith('../')) && context.parentURL?.startsWith('file:')) {
      const base = path.resolve(path.dirname(fileURLToPath(context.parentURL)), specifier);
      file = path.extname(specifier) ? base : findFile(base);
    }
    if (file) {
      const name = path.basename(file).replace(/\.tsx?$/, '');
      if (name === 'firebase-admin') return { url: 'stub:firebaseAdmin', shortCircuit: true };
      if (name === 'access-permissions-server') return { url: 'stub:accessPermissionsServer', shortCircuit: true };
      if (name === 'access-control-server') return { url: 'stub:accessControlServer', shortCircuit: true };
      return { url: pathToFileURL(file).href, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.startsWith('stub:')) return { format: 'module', source: STUBS[url.slice(5)], shortCircuit: true };
    return nextLoad(url, context);
  },
});

const { FakeFirestore } = await import(fakeFirestoreUrl);
const { resolveEffectiveAccess } = await import('../src/lib/access-control.ts');
const { loadPmAccessRegister, savePmAccess } = await import('../src/lib/project-management-access-server.ts');

const BOQ = 'Project Management.BOQ';
const roles = [
  { id: 'r-admin', name: 'PM Access Admin', permissions: { 'Project Management.Access': ['View', 'Manage'] } },
  { id: 'r-viewer', name: 'PM Access Viewer', permissions: { 'Project Management.Access': ['View'] } },
  { id: 'r-site', name: 'Site Engineer', permissions: { [`Project Management.Tower Progress`]: ['View'] } },
];

function seed() {
  const db = new FakeFirestore();
  globalThis.__db = db;
  globalThis.__synced = [];
  for (const role of roles) db.seed('roles', role.id, role);
  db.seed('users', 'admin', { name: 'Admin', email: 'a@x', role: 'PM Access Admin', status: 'Active' });
  db.seed('users', 'viewer', { name: 'Viewer', email: 'v@x', role: 'PM Access Viewer', status: 'Active' });
  db.seed('users', 'u1', { name: 'Site Person', email: 'u@x', role: 'Site Engineer', status: 'Active' });
  db.seed('projects', 'P1', { projectName: 'Project One' });
  db.seed('projects', 'P2', { projectName: 'Project Two' });
  // u1 already has a Store & Stock right on P1 from Access Management.
  db.seed('accessGrants', 'u1', {
    userId: 'u1',
    projectAccess: [{ projectId: 'P1', permissions: { 'Store & Stock Management.Projects': ['View BOQ'] } }],
    directPermissions: [{ resource: 'Expenses.Claims', actions: ['View'] }],
  });
  return db;
}

const contextFor = (userId, role, grant = null, projectAccess = []) => {
  const access = resolveEffectiveAccess({
    user: { id: userId, role, status: 'Active' },
    roles,
    grant: grant ?? (projectAccess.length ? { projectAccess } : null),
  });
  return { userId, userName: userId, userEmail: null, role, organizationId: 'default', access, permissions: access.permissions, roleNames: [], projectIds: access.projectIds, departmentIds: [] };
};

const admin = () => contextFor('admin', 'PM Access Admin');
const viewer = () => contextFor('viewer', 'PM Access Viewer');
const entriesP1 = [{ scope: 'projects', projectIds: ['P1'], permissions: { [BOQ]: ['View', 'Edit'] } }];

test('Manage saves chosen-project rights and keeps everything else in the grant', async () => {
  const db = seed();
  const result = await savePmAccess(admin(), { userId: 'u1', entries: entriesP1 });
  assert.deepEqual(result, { added: 2, removed: 0 });

  const grant = db.read('accessGrants', 'u1');
  const p1 = grant.projectAccess.find((entry) => entry.projectId === 'P1');
  assert.deepEqual(p1.permissions, {
    'Store & Stock Management.Projects': ['View BOQ'],
    [BOQ]: ['Edit', 'View'],
  });
  assert.deepEqual(grant.directPermissions, [{ resource: 'Expenses.Claims', actions: ['View'] }]);
  assert.deepEqual(globalThis.__synced, ['u1'], 'rules copy refreshed');

  const audit = [...db._store.entries()].filter(([key]) => key.startsWith('accessAuditLogs/')).map(([, value]) => value);
  assert.equal(audit.length, 1);
  assert.deepEqual(audit[0].permissionsAdded, [`${BOQ}::Edit@P1`, `${BOQ}::View@P1`]);
});

test('removing rights needs a reason', async () => {
  seed();
  await savePmAccess(admin(), { userId: 'u1', entries: entriesP1 });
  await assert.rejects(savePmAccess(admin(), { userId: 'u1', entries: [] }), /why/i);
  const result = await savePmAccess(admin(), { userId: 'u1', entries: [], reason: 'Left the site' });
  assert.deepEqual(result, { added: 0, removed: 2 });
});

/* What is stored when the editor opens, and what somebody else then makes of it. */
const opened = [{ scope: 'projects', projectIds: ['P1', 'P2'], permissions: { [BOQ]: ['View'] } }];
const wanted = [{ scope: 'projects', projectIds: ['P1', 'P2'], permissions: { [BOQ]: ['View', 'Edit'] } }];
const theirs = [{ scope: 'all', permissions: { [BOQ]: ['Export'] } }];
const isMoved = (error) => error.status === 409 && /reload/.test(error.message);
const everythingIn = (db) => JSON.stringify([...db._store.entries()]);

test('a save is refused, and writes nothing, when the access is no longer what the editor opened with', async () => {
  const db = seed();
  await savePmAccess(admin(), { userId: 'u1', entries: opened });
  await savePmAccess(admin(), { userId: 'u1', entries: theirs, reason: 'Moved to the office' });
  const before = everythingIn(db);
  globalThis.__synced = [];

  await assert.rejects(savePmAccess(admin(), { userId: 'u1', entries: wanted, expected: opened }), isMoved);
  // Somebody who had nothing when the editor opened, and has something now.
  await assert.rejects(savePmAccess(admin(), { userId: 'u1', entries: wanted, expected: [] }), isMoved);
  // It is said before anything about the reason for a removal this person never asked for.
  await assert.rejects(savePmAccess(admin(), { userId: 'u1', entries: [], expected: opened }), isMoved);
  assert.equal(everythingIn(db), before);
  assert.deepEqual(globalThis.__synced, []);
});

test('the comparison is made inside the transaction, so a change just before it counts', async () => {
  const db = seed();
  await savePmAccess(admin(), { userId: 'u1', entries: opened });
  const run = db.runTransaction.bind(db);
  db.runTransaction = async (work) => {
    db.runTransaction = run;
    await savePmAccess(admin(), { userId: 'u1', entries: theirs, reason: 'Moved to the office' });
    return run(work);
  };
  await assert.rejects(savePmAccess(admin(), { userId: 'u1', entries: wanted, expected: opened }), isMoved);
  assert.deepEqual(db.read('accessGrants', 'u1').directPermissions.at(-1).actions, ['Export']);
});

test('a save goes through when the access is still what the editor opened with', async () => {
  const db = seed();
  // u1 holds rights outside the module: those are no part of the comparison.
  assert.deepEqual(await savePmAccess(admin(), { userId: 'u1', entries: opened, expected: [] }), { added: 2, removed: 0 });
  // The same rights, grouped and ordered differently.
  const regrouped = [
    { scope: 'projects', projectIds: ['P2'], permissions: { [BOQ]: ['View'] } },
    { scope: 'projects', projectIds: ['P1'], permissions: { [BOQ]: ['View'] } },
  ];
  assert.deepEqual(await savePmAccess(admin(), { userId: 'u1', entries: wanted, expected: regrouped }), { added: 2, removed: 0 });
  // As the register hands them to the editor, which is what it sends back.
  const { people } = await loadPmAccessRegister(admin());
  const { entries } = people.find((person) => person.userId === 'u1');
  assert.deepEqual(await savePmAccess(admin(), { userId: 'u1', entries, expected: entries }), { added: 0, removed: 0 });
  await assert.rejects(savePmAccess(admin(), { userId: 'u1', entries: [], expected: entries }), /why/i);
  assert.deepEqual(
    await savePmAccess(admin(), { userId: 'u1', entries: [], expected: entries, reason: 'Left the site' }),
    { added: 0, removed: 4 },
  );
  assert.deepEqual(db.read('accessGrants', 'u1').projectAccess[0].permissions, {
    'Store & Stock Management.Projects': ['View BOQ'],
  });
});

test('a stored right the module no longer has does not stand in the way of taking it off', async () => {
  const db = seed();
  const retired = [{ scope: 'all', permissions: { [BOQ]: ['View'], 'Project Management.Old Screen': ['View'] } }];
  db.seed('accessGrants', 'u1', {
    userId: 'u1',
    directPermissions: Object.entries(retired[0].permissions).map(([resource, actions]) => ({ resource, actions })),
  });
  const entries = [{ scope: 'all', permissions: { [BOQ]: ['View'] } }];
  assert.deepEqual(
    await savePmAccess(admin(), { userId: 'u1', entries, expected: retired, reason: 'No longer used' }),
    { added: 0, removed: 1 },
  );
});

test('without the entries it opened with, a save replaces whatever is stored', async () => {
  const db = seed();
  await savePmAccess(admin(), { userId: 'u1', entries: theirs });
  assert.deepEqual(await savePmAccess(admin(), { userId: 'u1', entries: opened, reason: 'Back on site' }), { added: 2, removed: 1 });
  assert.equal(db.read('accessGrants', 'u1').directPermissions.length, 1);
});

test('nobody changes their own access', async () => {
  seed();
  await assert.rejects(
    savePmAccess(admin(), { userId: 'admin', entries: entriesP1 }),
    /your own access/,
  );
});

test('View is not enough to save, and a project grant of Manage counts for nothing', async () => {
  seed();
  await assert.rejects(savePmAccess(viewer(), { userId: 'u1', entries: entriesP1 }), /Manage/);
  const projectManager = contextFor('pm', 'Nobody', null, [
    { projectId: 'P1', permissions: { 'Project Management.Access': ['View', 'Manage'] } },
  ]);
  await assert.rejects(savePmAccess(projectManager, { userId: 'u1', entries: entriesP1 }), /Manage/);
  await assert.rejects(loadPmAccessRegister(projectManager), /Access/);
});

test('the request cannot reach outside Project Management or grant Access itself', async () => {
  seed();
  await assert.rejects(
    savePmAccess(admin(), { userId: 'u1', entries: [{ scope: 'all', permissions: { 'Expenses.Claims': ['Approve'] } }] }),
    /not a Project Management right/,
  );
  await assert.rejects(
    savePmAccess(admin(), { userId: 'u1', entries: [{ scope: 'all', permissions: { 'Project Management.Access': ['Manage'] } }] }),
    /Access Management/,
  );
  await assert.rejects(
    savePmAccess(admin(), { userId: 'u1', entries: [{ scope: 'projects', projectIds: ['NOPE'], permissions: { [BOQ]: ['View'] } }] }),
    /no longer exists/,
  );
});

test('the register lists entries and rights from roles, for a viewer', async () => {
  seed();
  await savePmAccess(admin(), { userId: 'u1', entries: entriesP1 });
  const register = await loadPmAccessRegister(viewer());
  assert.equal(register.canManage, false);
  const person = register.people.find((entry) => entry.userId === 'u1');
  assert.deepEqual(
    person.entries.map(({ scope, projectIds, permissions }) => ({ scope, projectIds, permissions })),
    [{ scope: 'projects', projectIds: ['P1'], permissions: { [BOQ]: ['Edit', 'View'] } }],
  );
  assert.deepEqual(
    person.inherited.map(({ resource, action, sources }) => ({ resource, action, sources })),
    [{ resource: 'Project Management.Tower Progress', action: 'View', sources: ['Role: Site Engineer'] }],
  );
});
