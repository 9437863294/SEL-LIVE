// node --experimental-strip-types --test tests/expense-request-number.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { nextFreeRequestNo } from '../src/lib/expense-request-number.ts';

const config = { prefix: 'SEL/', format: 'FIN/', suffix: '', startingIndex: 5 };
/** Answers as Firestore's `in` does: exact spellings only, at most 30 of them. */
const recorded = (numbers) => async (candidates) => {
  assert.ok(candidates.length <= 30, `${candidates.length} values in one lookup`);
  return numbers.filter((no) => candidates.includes(no));
};

test('a free counter is used as it stands', async () => {
  assert.deepEqual(await nextFreeRequestNo(config, recorded([])), { requestNo: 'SEL/FIN/0005', nextIndex: 6 });
  assert.deepEqual(await nextFreeRequestNo({ prefix: 'A' }, recorded([])), { requestNo: 'A0001', nextIndex: 2 });
});

test('numbers already recorded are stepped over, whatever their case', async () => {
  const taken = ['SEL/FIN/0005', 'sel/fin/0006', 'SEL/FIN/0008'];
  assert.deepEqual(await nextFreeRequestNo(config, recorded(taken)), { requestNo: 'SEL/FIN/0007', nextIndex: 8 });
});

test('a counter far behind an import keeps looking, and lands past it', async () => {
  const taken = Array.from({ length: 137 }, (_, i) => `SEL/FIN/${String(5 + i).padStart(4, '0')}`);
  assert.deepEqual(await nextFreeRequestNo(config, recorded(taken)), { requestNo: 'SEL/FIN/0142', nextIndex: 143 });
  // The last number of a window is the free one: it must not be skipped.
  assert.deepEqual(await nextFreeRequestNo(config, recorded(taken.slice(0, 9))), { requestNo: 'SEL/FIN/0014', nextIndex: 15 });
});

test('it gives up with a reason rather than reading for ever', async () => {
  await assert.rejects(nextFreeRequestNo(config, async (candidates) => candidates), /No free request number/);
});
