import assert from 'node:assert/strict';
import test from 'node:test';

const { failureMessage } = await import('../src/lib/project-management-supply-messages.ts');

test('a sentence written for people is shown as it is', () => {
  assert.equal(failureMessage(new Error('This indent has already been submitted.'), 'x'), 'This indent has already been submitted.');
});

test('a Firestore code becomes what happened and what to do', () => {
  const denied = Object.assign(new Error('Missing or insufficient permissions.'), { code: 'permission-denied', name: 'FirebaseError' });
  assert.match(failureMessage(denied, 'x'), /not allowed/);
  assert.match(failureMessage({ code: 'firestore/unavailable' }, 'x'), /Check the internet/);
});

test('anything else falls back to the caller’s words, never a raw code', () => {
  assert.equal(failureMessage({ code: 'internal', message: 'INTERNAL ASSERTION FAILED' }, 'Please try again.'), 'Please try again.');
  assert.equal(failureMessage(new TypeError('Failed to fetch'), 'Please try again.'), 'Please try again.');
  const masked = Object.assign(new Error('An error occurred in the Server Components render.'), { digest: '123' });
  assert.equal(failureMessage(masked, 'Please try again.'), 'Please try again.');
  assert.equal(failureMessage(undefined, 'Please try again.'), 'Please try again.');
  assert.equal(failureMessage(new Error('  '), 'Please try again.'), 'Please try again.');
});
