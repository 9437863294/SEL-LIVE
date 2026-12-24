// Settings › Checks, "Indent approved before it is bought".

import assert from 'node:assert/strict';
import test from 'node:test';

const { checkIndentApproval, namesInWords } = await import('../src/lib/project-management-indent-approval.ts');
const { submitIndentState } = await import('../src/lib/project-management-indent-workflow.ts');

const indent = (indentNumber, status, workflowEnrolled = true) => ({ indentNumber, status, workflowEnrolled });
const mixed = [indent('IND-1', 'Draft'), indent('IND-2', 'Approved'), indent('IND-3', 'Submitted')];

test('off says nothing, whatever the indents are', () => {
  assert.deepEqual(checkIndentApproval('off', mixed), {
    unapproved: ['IND-1', 'IND-3'],
    message: '',
    isStopped: false,
  });
});

test('warn names every indent that is not approved, and stops nobody', () => {
  const { message, isStopped } = checkIndentApproval('warn', mixed);
  assert.match(message, /^IND-1 and IND-3 are not approved yet\./);
  assert.equal(isStopped, false);
});

test('stop holds the save, and says for which indent', () => {
  assert.deepEqual(checkIndentApproval('stop', [indent('IND-1', 'Submitted')]), {
    unapproved: ['IND-1'],
    message: 'IND-1 is not approved yet, so its items cannot be bought.',
    isStopped: true,
  });
});

test('approved indents pass at every level, and so do those from before approvals', () => {
  const settled = [indent('IND-2', 'Approved'), indent('IND-0', 'Submitted', false)];
  for (const level of ['off', 'warn', 'stop']) {
    assert.deepEqual(checkIndentApproval(level, settled), { unapproved: [], message: '', isStopped: false });
  }
});

test('without approval stages an indent is approved once it is submitted', () => {
  const { status } = submitIndentState([]);
  assert.equal(checkIndentApproval('stop', [indent('IND-1', status)]).isStopped, false);
});

test('an indent with several items bought is named once', () => {
  assert.deepEqual(checkIndentApproval('warn', [mixed[0], mixed[0]]).unapproved, ['IND-1']);
});

test('names read as a sentence', () => {
  assert.deepEqual([[], ['A'], ['A', 'B'], ['A', 'B', 'C']].map(namesInWords), ['', 'A', 'A and B', 'A, B and C']);
});
