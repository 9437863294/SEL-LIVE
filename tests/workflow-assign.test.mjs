import assert from 'node:assert/strict';
import test from 'node:test';

const { assignmentWords, hasNobodyToAct } = await import('../src/lib/workflow-assign.ts');

const people = [
  { id: 'a', name: 'Person A', status: 'Active' },
  { id: 'b', name: 'Person B' },
  { id: 'gone', name: 'Person Gone', status: 'Inactive' },
  { id: 'mail', email: 'c@example.test' },
];

test('a record has nobody when none is chosen, or all of them have left', () => {
  assert.equal(hasNobodyToAct([], people), true);
  assert.equal(hasNobodyToAct(undefined, people), true);
  assert.equal(hasNobodyToAct(['', null], people), true);
  assert.equal(hasNobodyToAct(['gone'], people), true);
  assert.equal(hasNobodyToAct(['not in the directory'], people), true);
  assert.equal(hasNobodyToAct(['gone', 'a'], people), false);
  assert.equal(hasNobodyToAct(['b'], people), false);
  // A directory that is not read yet proves nothing about a name.
  assert.equal(hasNobodyToAct(['a'], []), false);
  assert.equal(hasNobodyToAct([], []), true);
});

test('the history says who has it, why, and where it was moved from', () => {
  const words = (extra) => assignmentWords({ assignees: ['a'], people, reason: ' On leave ', stageName: 'Check', ...extra });
  assert.equal(words(), 'Given to Person A. Reason: On leave');
  assert.equal(words({ assignees: ['a', 'mail'] }), 'Given to Person A and c@example.test. Reason: On leave');
  assert.equal(words({ assignees: ['x'] }), 'Given to somebody not in the staff list. Reason: On leave');
  assert.equal(
    words({ leftStage: 'Old check' }),
    'Moved to Check from Old check, which is no longer a stage. Given to Person A. Reason: On leave',
  );
  assert.equal(
    words({ leftStage: '' }),
    'Moved to Check from a stage that was removed. Given to Person A. Reason: On leave',
  );
});
