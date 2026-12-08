import assert from 'node:assert/strict';
import test from 'node:test';

const { PM_DIRECT_ACCESS_SCREENS, directAccessScreens } = await import(
  '../src/lib/project-management-direct-access.ts'
);

/** A permission check over a fixed set of granted resources. */
const granted = (...resources) => (resource) => resources.includes(resource);

const keys = (list) => list.map((screen) => screen.key);

test('a screen is offered when its host is closed and the person may use it', () => {
  const screens = directAccessScreens(granted('Project Management.Tower Progress'));
  assert.deepEqual(keys(screens), ['tower-progress']);
});

test('nothing is offered to somebody who may open the host', () => {
  // The ordinary route exists, so the landing screen stays as it was.
  const screens = directAccessScreens(
    granted('Project Management.Tower Progress', 'Project Management.Erection'),
  );
  assert.deepEqual(screens, []);
});

test('nothing is offered for a screen the person may not use either', () => {
  assert.deepEqual(directAccessScreens(granted('Project Management.Erection')), []);
  assert.deepEqual(directAccessScreens(() => false), []);
});

test('a screen with two hosts is offered only when both are closed', () => {
  const jmcOnly = directAccessScreens(granted('Project Management.JMC'));
  assert.deepEqual(keys(jmcOnly), ['jmc']);

  // Either hub is a way in, so one open host is enough to leave it off.
  assert.deepEqual(
    directAccessScreens(granted('Project Management.JMC', 'Project Management.Civil')),
    [],
  );
  assert.deepEqual(
    directAccessScreens(granted('Project Management.JMC', 'Project Management.Erection')),
    [],
  );
});

test('the supply gates are offered to a store keeper who cannot open Supply', () => {
  const screens = directAccessScreens(
    granted('Project Management.GRN', 'Project Management.MVAC'),
  );
  assert.deepEqual(keys(screens), ['grn', 'mvac']);
});

test('one open host closes every screen it hosts, and no other', () => {
  const screens = directAccessScreens(
    granted(
      'Project Management.GRN',
      'Project Management.Supply',
      'Project Management.Tower Progress',
    ),
  );
  assert.deepEqual(keys(screens), ['tower-progress'], 'Supply is open; Erection is not');
});

test('the order is the order the work happens, not the order of the grants', () => {
  const screens = directAccessScreens(
    granted('Project Management.MVAC', 'Project Management.Indent', 'Project Management.JMC'),
  );
  assert.deepEqual(keys(screens), ['jmc', 'indent', 'mvac']);
});

/* ── The table itself ───────────────────────────────────────────────────────────────────────── */

test('every screen has a distinct key, a route and at least one host', () => {
  const seen = new Set();
  for (const screen of PM_DIRECT_ACCESS_SCREENS) {
    assert.ok(screen.key, 'a screen needs a key');
    assert.equal(seen.has(screen.key), false, `duplicate key ${screen.key}`);
    seen.add(screen.key);

    assert.match(screen.path, /^\/project-management\//, `${screen.key} must be a PM route`);
    assert.doesNotMatch(screen.path, /\?/, `${screen.key} carries no query string`);
    assert.match(screen.resource, /^Project Management\./, `${screen.key} needs its own resource`);
    assert.ok(screen.hosts.length > 0, `${screen.key} needs a host`);
    assert.equal(
      screen.hosts.includes(screen.resource),
      false,
      `${screen.key} cannot host itself`,
    );
    assert.ok(screen.title && screen.description, `${screen.key} needs a title and a line`);
  }
});

test('a screen the landing already has a tile for is not listed twice', () => {
  // BOQ, MDL, Daily Progress, Documents and Reports each have a tile of their own.
  for (const resource of [
    'Project Management.BOQ',
    'Project Management.MDL',
    'Project Management.Documents',
    'Project Management.Reports',
  ]) {
    assert.equal(
      PM_DIRECT_ACCESS_SCREENS.some((screen) => screen.resource === resource),
      false,
      `${resource} already has its own tile`,
    );
  }
});
