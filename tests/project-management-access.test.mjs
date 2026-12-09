import assert from 'node:assert/strict';
import test from 'node:test';

const {
  PM_ACCESS_MANAGED_BY,
  applyPmAccessEntries,
  diffPmAccess,
  isAppWideOnly,
  pmAccessCatalogue,
  readPmAccessEntries,
  validatePmAccessEntries,
} = await import('../src/lib/project-management-access.ts');
const { resolveEffectiveAccess, hasPermission } = await import('../src/lib/access-control.ts');

const actor = { userId: 'admin', userName: 'Admin' };
const now = '2026-12-10T10:00:00.000Z';
const emptyGrant = (extra = {}) => ({
  userId: 'u1',
  additionalRoles: [],
  directPermissions: [],
  departmentIds: [],
  designations: [],
  projectAccess: [],
  temporaryAccess: [],
  ...extra,
});
const apply = (grant, entries) => applyPmAccessEntries(grant, entries, { actor, now });
const resolve = (grant) =>
  resolveEffectiveAccess({ user: { id: 'u1', role: 'Nobody', status: 'Active' }, roles: [], grant });
const can = (grant, resource, action, scope) => hasPermission(resolve(grant), resource, action, scope);

const BOQ = 'Project Management.BOQ';
const TOWERS = 'Project Management.Tower Progress';

/* ── The catalogue ─────────────────────────────────────────────────────────────────────────── */

test('the catalogue offers every Project Management screen but never Access itself', () => {
  const resources = pmAccessCatalogue().flatMap((group) => group.resources.map((entry) => entry.resource));
  assert.ok(resources.includes('Project Management'), 'View Module');
  assert.ok(resources.includes(BOQ));
  assert.ok(resources.includes(TOWERS));
  assert.equal(resources.includes('Project Management.Access'), false);
  assert.equal(new Set(resources).size, resources.length, 'each screen once');
});

test('module-wide and workflow-settings rights are All projects only', () => {
  assert.equal(isAppWideOnly('Project Management.Clients', 'View'), true);
  assert.equal(isAppWideOnly('Project Management.Indent', 'Edit Settings'), true);
  assert.equal(isAppWideOnly('Project Management.Indent', 'Add'), false);
  // Tower Progress settings are the project's own, so a project grant may change them.
  assert.equal(isAppWideOnly(TOWERS, 'Edit Settings'), false);
});

/* ── Saving: what the resolver then answers ───────────────────────────────────────────────── */

test('All projects lands as direct grants and works on every project', () => {
  const grant = apply(emptyGrant(), [{ id: 'all', scope: 'all', projectIds: [], permissions: { [BOQ]: ['View', 'Edit'] } }]);
  assert.equal(can(grant, BOQ, 'Edit', 'P1'), true);
  assert.equal(can(grant, BOQ, 'Edit', 'P9'), true);
  assert.equal(can(grant, BOQ, 'Delete', 'P1'), false);
});

test('chosen projects work there and nowhere else', () => {
  const grant = apply(emptyGrant(), [
    { id: 'e1', scope: 'projects', projectIds: ['P1', 'P2'], permissions: { [TOWERS]: ['View', 'Update Progress'] } },
  ]);
  assert.equal(can(grant, TOWERS, 'Update Progress', 'P1'), true);
  assert.equal(can(grant, TOWERS, 'Update Progress', 'P2'), true);
  assert.equal(can(grant, TOWERS, 'Update Progress', 'P3'), false);
  assert.equal(can(grant, TOWERS, 'View'), false, 'not app-wide');
  assert.equal(grant.projectAccess.every((entry) => entry.managedBy === PM_ACCESS_MANAGED_BY), true);
});

test('different rights on another project are a second entry', () => {
  const grant = apply(emptyGrant(), [
    { id: 'e1', scope: 'projects', projectIds: ['P1'], permissions: { [BOQ]: ['View', 'Edit'] } },
    { id: 'e2', scope: 'projects', projectIds: ['P2'], permissions: { [BOQ]: ['View'] } },
  ]);
  assert.equal(can(grant, BOQ, 'Edit', 'P1'), true);
  assert.equal(can(grant, BOQ, 'Edit', 'P2'), false);
  assert.equal(can(grant, BOQ, 'View', 'P2'), true);
});

/* ── Reading back ─────────────────────────────────────────────────────────────────────────── */

test('entries read back as saved, projects grouped by identical rights', () => {
  const entries = [
    { id: 'all', scope: 'all', projectIds: [], permissions: { 'Project Management': ['View Module'] } },
    { id: 'x', scope: 'projects', projectIds: ['P2', 'P1'], permissions: { [TOWERS]: ['View'] } },
    { id: 'y', scope: 'projects', projectIds: ['P3'], permissions: { [BOQ]: ['View'] } },
  ];
  const read = readPmAccessEntries(apply(emptyGrant(), entries));
  assert.deepEqual(
    read.map(({ scope, projectIds, permissions }) => ({ scope, projectIds, permissions })),
    [
      { scope: 'all', projectIds: [], permissions: { 'Project Management': ['View Module'] } },
      { scope: 'projects', projectIds: ['P1', 'P2'], permissions: { [TOWERS]: ['View'] } },
      { scope: 'projects', projectIds: ['P3'], permissions: { [BOQ]: ['View'] } },
    ],
  );
  assert.deepEqual(diffPmAccess(read, entries), { added: [], removed: [] });
});

/* ── What a save must never touch ─────────────────────────────────────────────────────────── */

test('other modules\' rights, memberships and time-boxed grants survive every save', () => {
  const current = emptyGrant({
    directPermissions: [
      { resource: 'Expenses.Claims', actions: ['View'] },
      { resource: BOQ, actions: ['Delete'], startAt: '2026-12-01T00:00:00Z', expiresAt: '2026-12-31T00:00:00Z' },
      { resource: 'Project Management.Access', actions: ['View'] },
    ],
    projectAccess: [
      // Made by Access Management: membership plus a Store & Stock right and a PM right.
      { projectId: 'P1', roleIds: ['r1'], permissions: { 'Store & Stock Management.Projects': ['View BOQ'], [BOQ]: ['View'] } },
      // Bare membership, no rights.
      { projectId: 'P5' },
    ],
  });
  const next = apply(current, []); // remove every PM right this screen manages

  assert.deepEqual(next.directPermissions.map((entry) => entry.resource).sort(), [
    BOQ, // the time-boxed one
    'Expenses.Claims',
    'Project Management.Access',
  ]);
  const p1 = next.projectAccess.find((entry) => entry.projectId === 'P1');
  assert.deepEqual(p1.permissions, { 'Store & Stock Management.Projects': ['View BOQ'] });
  assert.deepEqual(p1.roleIds, ['r1']);
  assert.ok(next.projectAccess.some((entry) => entry.projectId === 'P5'), 'membership kept');
  assert.equal(readPmAccessEntries(next).length, 0);
});

test('a project this screen added is removed again once it holds nothing', () => {
  const added = apply(emptyGrant(), [{ id: 'e', scope: 'projects', projectIds: ['P7'], permissions: { [BOQ]: ['View'] } }]);
  assert.equal(added.projectAccess.length, 1);
  assert.equal(apply(added, []).projectAccess.length, 0);
});

test('an unchanged right keeps who granted it and when', () => {
  const first = applyPmAccessEntries(emptyGrant(), [{ id: 'all', scope: 'all', projectIds: [], permissions: { [BOQ]: ['View'] } }], {
    actor: { userId: 'first', userName: 'First' },
    now: '2026-12-01T00:00:00.000Z',
  });
  const second = apply(first, [{ id: 'all', scope: 'all', projectIds: [], permissions: { [BOQ]: ['View'] } }]);
  assert.equal(second.directPermissions[0].assignedBy, 'first');
});

/* ── Validation ───────────────────────────────────────────────────────────────────────────── */

test('validation refuses what the screen cannot honour', () => {
  const errorsFor = (entries) => validatePmAccessEntries(entries);
  assert.deepEqual(errorsFor([{ id: 'a', scope: 'all', projectIds: [], permissions: { [BOQ]: ['View'] } }]), []);
  assert.ok(errorsFor([{ id: 'a', scope: 'projects', projectIds: [], permissions: { [BOQ]: ['View'] } }]).length);
  assert.ok(errorsFor([{ id: 'a', scope: 'all', projectIds: [], permissions: {} }]).length);
  assert.ok(errorsFor([{ id: 'a', scope: 'all', projectIds: [], permissions: { 'Expenses.Claims': ['View'] } }]).length);
  assert.ok(errorsFor([{ id: 'a', scope: 'all', projectIds: [], permissions: { [BOQ]: ['Fly'] } }]).length);
  assert.ok(errorsFor([{ id: 'a', scope: 'all', projectIds: [], permissions: { 'Project Management.Access': ['Manage'] } }]).length);
  assert.ok(
    errorsFor([{ id: 'a', scope: 'projects', projectIds: ['P1'], permissions: { 'Project Management.Clients': ['View'] } }]).length,
    'module-wide on a project',
  );
  assert.ok(
    errorsFor([
      { id: 'a', scope: 'projects', projectIds: ['P1'], permissions: { [BOQ]: ['View'] } },
      { id: 'b', scope: 'projects', projectIds: ['P1'], permissions: { [BOQ]: ['Edit'] } },
    ]).length,
    'one project in two entries',
  );
  assert.ok(
    errorsFor([
      { id: 'a', scope: 'all', projectIds: [], permissions: { [BOQ]: ['View'] } },
      { id: 'b', scope: 'all', projectIds: [], permissions: { [BOQ]: ['Edit'] } },
    ]).length,
    'two All entries',
  );
});

test('the diff names each right with its scope', () => {
  const before = [{ id: 'e', scope: 'projects', projectIds: ['P1'], permissions: { [BOQ]: ['View', 'Edit'] } }];
  const after = [{ id: 'e', scope: 'projects', projectIds: ['P1', 'P2'], permissions: { [BOQ]: ['View'] } }];
  assert.deepEqual(diffPmAccess(before, after), {
    added: [`${BOQ}::View@P2`],
    removed: [`${BOQ}::Edit@P1`],
  });
});
