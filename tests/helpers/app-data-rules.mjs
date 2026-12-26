// What every source the App Assistant can read has to keep to, whoever wrote it. Call checkSources(LIST) in a test file.
import test from 'node:test';
import assert from 'node:assert/strict';
import { permissionModules } from '../../src/lib/permissions.ts';
import { dataViewer } from '../../src/lib/app-data/viewer.ts';
import { reader } from './app-data-kit.mjs';

const actionsOf = (resource) => {
  let node = permissionModules;
  let rest = resource;
  while (rest) {
    if (!node || typeof node !== 'object' || Array.isArray(node)) return null;
    const key = Object.keys(node).filter((name) => rest === name || rest.startsWith(`${name}.`)).sort((a, b) => b.length - a.length)[0];
    if (!key) return null;
    node = node[key];
    rest = rest.slice(key.length + 1);
  }
  return Array.isArray(node) ? node : Object.keys(node);
};

const PRIVATE = /password|token|secret|otp|aadhaar|pan_?(no|number)|^pan$|gstin|ifsc|account_?(no|number)|card_?(no|number)|salary|ctc|phone|mobile|^email|address|birth|blood|religion|caste/i;

export function checkSources(sources) {
  test('ids are unique, and a name, a brief and the fields fit together', () => {
    assert.equal(new Set(sources.map((source) => source.id)).size, sources.length);
    for (const source of sources) {
      const keys = source.fields.map((field) => field.key);
      assert.match(source.id, /^[a-z][a-z0-9_]*$/, source.id);
      assert.equal(new Set(keys).size, keys.length, `${source.id}: a field twice`);
      assert.ok(keys.includes(source.name), `${source.id}: name "${source.name}" is not a field`);
      for (const key of source.brief) assert.ok(keys.includes(key), `${source.id}: brief "${key}" is not a field`);
      assert.ok(source.brief.length <= 12, `${source.id}: brief is long`);
      assert.ok(Object.hasOwn(permissionModules, source.module), `${source.id}: no module "${source.module}"`);
      assert.ok(source.title && source.about.length > 20, `${source.id}: say what it is`);
    }
  });


  test('no source offers private fields', () => {
    const wrong = sources.flatMap((source) => source.fields.filter((field) => PRIVATE.test(field.key) || /account number|salary|\bCTC\b|phone|password/i.test(field.label)).map((field) => `${source.id}.${field.key}`));
    assert.deepEqual(wrong, []);
  });

  test('no source reads private fields it has no use for', async () => {
    const wrong = [];
    for (const source of sources) {
      const read = reader({});
      await source.load(read, '2026-12-26');
      for (const [collection, fields] of read.asked) for (const field of fields) if (/password|token|secret|otp|aadhaar|\bpan\b|panNo|ifsc|accountNo|accountNumber|cardNo|phone|mobile|salary/i.test(field) || /CTC|Ctc|^ctc/.test(field)) wrong.push(`${source.id}: ${collection}.${field}`);
    }
    assert.deepEqual([...new Set(wrong)], []);
  });

  test('a record with nothing filled in breaks no source', async () => {
    const bare = {
      all: async (name) => [{ id: 'x', path: `${name}/x`, data: {} }],
      recent: async (name) => [{ id: 'x', path: `${name}/x`, data: {} }],
      group: async (name) => [{ id: 'x', path: `projects/x/${name}/x`, data: {} }, { id: 'y', path: `loans/x/${name}/y`, data: {} }],
      one: async (path) => ({ id: path.split('/').at(-1), path, data: {} }),
    };
    const boss = { ...dataViewer({ userId: 'u1', organizationId: 'default', permissions: {} }), can: () => true, holdsAny: () => true };
    const nobody = dataViewer({ userId: 'nobody', organizationId: 'default', permissions: {} });
    for (const source of sources) {
      const rows = await source.load(bare, '2026-12-26').catch((error) => assert.fail(`${source.id}: ${error.stack}`));
      for (const who of [boss, nobody]) {
        const mine = await source.visible(who, bare);
        for (const row of rows) assert.equal(typeof mine(row), 'boolean', `${source.id}: visible must answer yes or no`);
      }
      const keys = new Set(source.fields.map((field) => field.key));
      for (const row of rows) for (const key of Object.keys(row.values)) assert.ok(keys.has(key), `${source.id} gives "${key}", which is not a field`);
    }
  });

  test('every right a source asks about can be granted', async () => {
    const wrong = new Set();
    for (const source of sources) {
      const base = dataViewer({ userId: 'u1', organizationId: 'default', permissions: {} });
      for (const answer of [false, true]) {
        const asked = [];
        const spy = { ...base, can: (action, resource) => { asked.push([action, resource]); return answer; }, holdsAny: (...resources) => { for (const resource of resources) asked.push(['*', resource]); return answer; } };
        source.open(spy);
        const mine = await source.visible(spy, reader({}));
        try { mine({ id: 'x', values: {}, scope: {} }); } catch { /* a row without scope: only the questions matter here */ }
        for (const [action, resource] of asked) {
          const actions = actionsOf(resource);
          if (!actions || (action !== '*' && !actions.includes(action))) wrong.add(`${source.id}: ${resource} › ${action}`);
        }
      }
    }
    assert.deepEqual([...wrong], []);
  });

  test('somebody with no rights sees no row that does not name them', async () => {
    const nobody = dataViewer({ userId: 'nobody', organizationId: 'default', permissions: {} });
    for (const source of sources) {
      if (!source.open(nobody)) continue;
      const mine = await source.visible(nobody, reader({}));
      const row = { id: 'x', values: {}, scope: { organizationId: 'default', projectId: 'p1', departmentId: 'd1', userId: 'other', people: ['other'] } };
      let shown = false;
      try { shown = mine(row); } catch { shown = false; }
      assert.equal(shown, false, `${source.id} shows a stranger's row to somebody with no rights`);
    }
  });
}
