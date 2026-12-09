import assert from 'node:assert/strict';
import test from 'node:test';

const { checkWithPmScope, pmProjectReach, reachesPmProject } = await import(
  '../src/lib/project-management-project-scope.ts'
);
const { resolveEffectiveAccess, hasPermission } = await import('../src/lib/access-control.ts');

/*
 * Real effective access from the real resolver, so the keys under test are the keys the app
 * produces — `Project Management.Tower Progress.P1`, not a shape this file made up.
 */
const roles = [
  { id: 'r-site', name: 'Site Engineer', permissions: { 'Chat System.Conversations': ['View'] } },
  {
    id: 'r-pm',
    name: 'PM Engineer',
    permissions: { 'Project Management': ['View Module'], 'Project Management.BOQ': ['View', 'Edit'] },
  },
  { id: 'r-clients', name: 'Client Desk', permissions: { 'Project Management.Clients': ['View'] } },
];

const accessFor = (role, projectAccess = []) =>
  resolveEffectiveAccess({
    user: { id: `u-${role}`, role, status: 'Active' },
    roles,
    grant: projectAccess.length ? { projectAccess } : null,
  });

/** P1-only: Tower Progress and View Module on project P1, nothing app-wide in PM. */
const siteOnly = accessFor('Site Engineer', [
  {
    projectId: 'P1',
    projectName: 'Project One',
    permissions: {
      'Project Management': ['View Module'],
      'Project Management.Tower Progress': ['View', 'Update Progress'],
    },
  },
]);
const appWide = accessFor('PM Engineer');

const checkerFor = (access) => (action, resource, scope) => hasPermission(access, resource, action, scope);
const reachOf = (access) => pmProjectReach(access.permissions, access.projectIds);

const open = (globalProjectId, mappingId = globalProjectId ? `map-${globalProjectId}` : '') => ({
  mappingId,
  globalProjectId,
});

const can = (access, openProject, action, resource, scope) =>
  checkWithPmScope(checkerFor(access), openProject, reachOf(access), action, resource, scope);

/* ── Reach: which projects belong in the pickers ─────────────────────────────────────────── */

test('a project grant reaches only its project', () => {
  const reach = reachOf(siteOnly);
  assert.deepEqual(reach, { allProjects: false, projectIds: ['P1'] });
  assert.equal(reachesPmProject(reach, 'P1'), true);
  assert.equal(reachesPmProject(reach, 'P2'), false);
  assert.equal(reachesPmProject(reach, ''), false);
});

test('an app-wide Project Management right reaches every project', () => {
  const reach = reachOf(appWide);
  assert.equal(reach.allProjects, true);
  assert.equal(reachesPmProject(reach, 'P2'), true);
});

test('module-wide rights such as Clients do not put every project in the pickers', () => {
  assert.deepEqual(reachOf(accessFor('Client Desk')), { allProjects: false, projectIds: [] });
});

test('rights outside Project Management reach nothing here', () => {
  const stores = accessFor('Site Engineer', [
    { projectId: 'P3', permissions: { 'Store & Stock Management.Projects': ['View BOQ'] } },
  ]);
  assert.deepEqual(reachOf(stores), { allProjects: false, projectIds: [] });
});

/* ── The check itself ─────────────────────────────────────────────────────────────────────── */

test('on the granted project, a project grant counts', () => {
  assert.equal(can(siteOnly, open('P1'), 'View', 'Project Management.Tower Progress'), true);
  assert.equal(can(siteOnly, open('P1'), 'View Module', 'Project Management'), true);
  assert.equal(can(siteOnly, open('P1'), 'Update Progress', 'Project Management.Tower Progress'), true);
});

test('on another project it does not', () => {
  assert.equal(can(siteOnly, open('P2'), 'View', 'Project Management.Tower Progress'), false);
  assert.equal(can(siteOnly, open('P2'), 'View Module', 'Project Management'), false);
});

test('it grants nothing it does not name', () => {
  assert.equal(can(siteOnly, open('P1'), 'Verify Progress', 'Project Management.Tower Progress'), false);
  assert.equal(can(siteOnly, open('P1'), 'View', 'Project Management.BOQ'), false);
});

test('an app-wide grant works on every project, exactly as before', () => {
  for (const project of ['P1', 'P2', 'P99']) {
    assert.equal(can(appWide, open(project), 'Edit', 'Project Management.BOQ'), true, project);
  }
  assert.equal(can(appWide, null, 'Edit', 'Project Management.BOQ'), true, 'outside PM');
});

test('with no project open, a grant on any of the person\'s projects counts', () => {
  assert.equal(can(siteOnly, open(null, ''), 'View', 'Project Management.Tower Progress'), true);
  assert.equal(can(siteOnly, open(null, ''), 'Verify Progress', 'Project Management.Tower Progress'), false);
});

test('while the open project is being looked up, or its mapping is missing, only app-wide counts', () => {
  assert.equal(can(siteOnly, open(null, null), 'View', 'Project Management.Tower Progress'), false);
  assert.equal(can(siteOnly, open(null, 'map-gone'), 'View', 'Project Management.Tower Progress'), false);
  assert.equal(can(appWide, open(null, 'map-gone'), 'View', 'Project Management.BOQ'), true);
});

test('outside a Project Management screen, nothing changes', () => {
  assert.equal(can(siteOnly, null, 'View', 'Project Management.Tower Progress'), false);
});

test('an explicit scope is honoured as given, whatever project is open', () => {
  assert.equal(can(siteOnly, open('P2'), 'View', 'Project Management.Tower Progress', 'P1'), true);
  assert.equal(can(siteOnly, open('P1'), 'View', 'Project Management.Tower Progress', 'P2'), false);
});

test('checks on other modules are passed through untouched', () => {
  const stores = accessFor('Site Engineer', [
    { projectId: 'P3', permissions: { 'Store & Stock Management.Projects': ['View BOQ'] } },
  ]);
  // Not defaulted to the open PM project: Store & Stock checks name their own project.
  assert.equal(can(stores, open('P3'), 'View BOQ', 'Store & Stock Management.Projects'), false);
  assert.equal(can(stores, open('P1'), 'View BOQ', 'Store & Stock Management.Projects', 'P3'), true);
});

test("module-wide rights are never taken from a project grant", () => {
  // Clients, mappings and settings are one record for every project: a grant on P1 must not
  // change them for all.
  const settingsOnP1 = accessFor("Site Engineer", [
    { projectId: "P1", permissions: { "Project Management.Settings": ["View", "Edit"] } },
  ]);
  assert.equal(can(settingsOnP1, open("P1"), "Edit", "Project Management.Settings"), false);
  assert.equal(can(settingsOnP1, open(null, ""), "Edit", "Project Management.Settings"), false);
  // Held app-wide, they work as before.
  assert.equal(can(accessFor("Client Desk"), open("P1"), "View", "Project Management.Clients"), true);
});
