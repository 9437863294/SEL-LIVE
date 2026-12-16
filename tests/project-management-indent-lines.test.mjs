import assert from 'node:assert/strict';
import test from 'node:test';

const { indentLineKey, newIndentLineId } = await import('../src/lib/project-management-indent-workflow.ts');

test('a line is keyed by its own id when it has one', () => {
  assert.equal(indentLineKey({ lineId: 'ln1', boqItemId: 'B1' }), 'ln1');
  assert.equal(indentLineKey({ lineId: 'ln2', boqItemId: '', nonBoq: true }), 'ln2');
});

test('older lines, which have no id, are keyed by their BOQ item', () => {
  assert.equal(indentLineKey({ boqItemId: 'B1' }), 'B1');
  assert.equal(indentLineKey({}), '');
});

test('two non-BOQ lines in one indent get different keys', () => {
  const a = { lineId: newIndentLineId(), boqItemId: '', nonBoq: true };
  const b = { lineId: newIndentLineId(), boqItemId: '', nonBoq: true };
  assert.notEqual(indentLineKey(a), indentLineKey(b));
});

test('a line id never contains the separator the pickers join on', () => {
  for (let index = 0; index < 200; index += 1) {
    const id = newIndentLineId();
    assert.equal(id.includes('__'), false);
    assert.match(id, /^ln[a-z0-9]+$/);
  }
});
