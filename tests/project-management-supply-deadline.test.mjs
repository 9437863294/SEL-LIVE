import assert from 'node:assert/strict';
import test from 'node:test';

const { deadlineState, formatMoment } = await import('../src/lib/project-management-supply-deadline.ts');

const now = Date.UTC(2026, 11, 23, 6, 0);
const at = (hours) => ({ toMillis: () => now + hours * 3_600_000 });

test('a deadline reads as time left, then as time overdue', () => {
  assert.deepEqual(deadlineState(at(5), now), { text: 'Due in 5 hours', isOverdue: false, isSoon: true });
  assert.deepEqual(deadlineState(at(50), now), { text: 'Due in 2 days', isOverdue: false, isSoon: false });
  assert.deepEqual(deadlineState(at(-1), now), { text: 'Overdue by 1 hour', isOverdue: true, isSoon: false });
  assert.deepEqual(deadlineState(at(-49), now), { text: 'Overdue by 2 days', isOverdue: true, isSoon: false });
});

test('a few minutes never read as “0 hours”', () => {
  assert.equal(deadlineState(at(0.1), now).text, 'Due in 1 hour');
  assert.equal(deadlineState(at(-0.1), now).text, 'Overdue by 1 hour');
});

test('no deadline is null, and no moment is a dash', () => {
  assert.equal(deadlineState(null, now), null);
  assert.equal(formatMoment(undefined), '—');
  assert.match(formatMoment({ seconds: now / 1000 }), /23 Dec 2026/);
});


test('sorted by deadline, what is due first leads and what has none comes last', async () => {
  const { byDeadline } = await import('../src/lib/project-management-supply-deadline.ts');
  const rows = [{ id: 'none' }, { id: 'late', deadline: at(9) }, { id: 'soon', deadline: at(1) }, { id: 'none2' }];
  assert.deepEqual(rows.sort(byDeadline).map((row) => row.id), ['soon', 'late', 'none', 'none2']);
});
