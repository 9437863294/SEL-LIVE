import test from 'node:test';
import assert from 'node:assert/strict';
import { guardInFlight } from '../src/lib/hr-in-flight.ts';

const deferred = () => {
  let resolve;
  let reject;
  const promise = new Promise((ok, fail) => {
    resolve = ok;
    reject = fail;
  });
  return { promise, resolve, reject };
};

test('a second identical call while the first runs shares it — one record, not two', async () => {
  let runs = 0;
  const gate = deferred();
  const create = guardInFlight('create', async (input, actor) => {
    runs += 1;
    await gate.promise;
    return { id: `rec-${runs}`, input, actor };
  }, new Map());

  const first = create({ designation: 'HR Executive' }, { userId: 'u1' });
  const second = create({ designation: 'HR Executive' }, { userId: 'u1' });
  gate.resolve();
  const [a, b] = await Promise.all([first, second]);
  assert.equal(runs, 1);
  assert.equal(a.id, 'rec-1');
  assert.equal(b.id, 'rec-1');
});

test('different arguments run separately', async () => {
  let runs = 0;
  const create = guardInFlight('create', async input => {
    runs += 1;
    return input.n;
  }, new Map());
  assert.deepEqual(await Promise.all([create({ n: 1 }), create({ n: 2 })]), [1, 2]);
  assert.equal(runs, 2);
});

test('once a run settles, the next identical call runs again', async () => {
  let runs = 0;
  const act = guardInFlight('act', async () => {
    runs += 1;
    return runs;
  }, new Map());
  assert.equal(await act('x'), 1);
  assert.equal(await act('x'), 2);
});

test('a failure is shared by the calls that waited on it, and does not stick', async () => {
  let runs = 0;
  const gate = deferred();
  const act = guardInFlight('act', async () => {
    runs += 1;
    if (runs === 1) {
      await gate.promise;
      throw new Error('Nobody is set to approve');
    }
    return 'ok';
  }, new Map());
  const first = act('r1');
  const second = act('r1');
  gate.resolve();
  await assert.rejects(first, /Nobody is set/);
  await assert.rejects(second, /Nobody is set/);
  assert.equal(await act('r1'), 'ok', 'a retry after the failure runs afresh');
  assert.equal(runs, 2);
});

test('the same arguments for two different steps do not collide', async () => {
  const shared = new Map();
  const gate = deferred();
  const approve = guardInFlight('approve', async () => { await gate.promise; return 'approved'; }, shared);
  const reject = guardInFlight('reject', async () => 'rejected', shared);
  const pending = approve('req-1');
  assert.equal(await reject('req-1'), 'rejected');
  gate.resolve();
  assert.equal(await pending, 'approved');
});
