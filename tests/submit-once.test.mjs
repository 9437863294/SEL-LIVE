import test from 'node:test';
import assert from 'node:assert/strict';
import { commitOnce, createSubmitGuard } from '../src/lib/submit-once.ts';

test('a second press while saving is ignored, and a failed save can be tried again', () => {
  const guard = createSubmitGuard();
  assert.equal(guard.tryBegin(), true);
  assert.equal(guard.tryBegin(), false);
  guard.release();
  assert.equal(guard.tryBegin(), true);
});

test('once saved and leaving, the form cannot be saved again, even if something releases it late', () => {
  const guard = createSubmitGuard();
  guard.tryBegin();
  guard.finish();
  guard.release();
  assert.equal(guard.tryBegin(), false);
});

test('a save whose answer was lost is recognised instead of repeated', async () => {
  const ledger = new Map();
  let answerLost = true;
  const commit = async () => {
    if (ledger.has('t1')) throw new Error('permission-denied'); // the rules refuse to overwrite an entry
    ledger.set('t1', 500);
    if (answerLost) {
      answerLost = false;
      throw new Error('unavailable');
    }
  };
  const wasSaved = async () => ledger.has('t1');
  assert.equal(await commitOnce(commit, wasSaved), 'already-saved');
  assert.equal(await commitOnce(commit, wasSaved), 'already-saved');
  assert.equal(ledger.size, 1);
});

test('a save that really failed still fails', async () => {
  const fail = async () => {
    throw new Error('offline');
  };
  await assert.rejects(commitOnce(fail, async () => false), /offline/);
  await assert.rejects(commitOnce(fail, fail), /offline/);
  assert.equal(await commitOnce(async () => 1, async () => false), 'saved');
});
