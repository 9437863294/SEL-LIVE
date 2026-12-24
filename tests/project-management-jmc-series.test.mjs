import assert from 'node:assert/strict';
import test from 'node:test';

const { BLANK_SERIES, isSeriesEdited, nextSeriesNumber, planSeriesSave } = await import(
  '../src/lib/project-management-jmc-series.ts'
);
const { jmcNumberOf } = await import('../src/lib/project-management-jmc-register.ts');

const series = (startingIndex, rest = {}) => ({ prefix: 'NRL/CIV/', format: '', suffix: '', startingIndex, ...rest });

/** What the editor stored before this file existed, word for word. */
function storedBefore({ before, draft, loadedIndex }) {
  const untouched = before !== null && Number(draft.startingIndex) === loadedIndex;
  const liveIndex = before?.startingIndex;
  const index = Number(untouched && liveIndex !== undefined ? liveIndex : draft.startingIndex);
  return {
    ...(before ?? {}),
    ...draft,
    prefix: draft.prefix ?? '',
    format: draft.format ?? '',
    suffix: draft.suffix ?? '',
    startingIndex: Number.isFinite(index) && index >= 1 ? Math.floor(index) : 1,
  };
}

test('the preview is the number the entry screen gives', () => {
  const full = series(12, { format: '26-27/', suffix: '/A' });
  assert.equal(nextSeriesNumber(full), 'NRL/CIV/26-27/0012/A');
  assert.equal(nextSeriesNumber(full), jmcNumberOf(full));
  assert.equal(nextSeriesNumber(series(12345)), 'NRL/CIV/12345');
  // A counter with no usable number starts at 1 rather than printing "NaN".
  assert.equal(nextSeriesNumber(series(undefined)), 'NRL/CIV/0001');
  assert.equal(nextSeriesNumber(BLANK_SERIES), '0001');
});

test('a next number nobody touched keeps what the series has reached since', () => {
  const plan = planSeriesSave({ live: series(9), typed: series(5, { suffix: '/B' }), readIndex: 5 });
  assert.equal(plan.after.startingIndex, 9);
  assert.equal(plan.after.suffix, '/B');
  assert.equal(plan.movedOn, true);
  assert.equal(plan.repeats, null);
});

test('saving with nothing issued meanwhile says nothing about numbers moving on', () => {
  const plan = planSeriesSave({ live: series(5), typed: series(5, { prefix: 'NEW/' }), readIndex: 5 });
  assert.equal(plan.after.startingIndex, 5);
  assert.equal(plan.movedOn, false);
  assert.equal(plan.repeats, null);
});

test('a lower next number names the numbers it would give out again', () => {
  const plan = planSeriesSave({ live: series(12), typed: series(5), readIndex: 12 });
  assert.equal(plan.after.startingIndex, 5);
  assert.deepEqual(plan.repeats, { live: 12, from: 5, to: 11 });
  // One below: a single number.
  assert.deepEqual(planSeriesSave({ live: series(12), typed: series(11), readIndex: 12 }).repeats, {
    live: 12,
    from: 11,
    to: 11,
  });
  // The page read 5 and somebody typed 7; the series is at 9 by now.
  assert.deepEqual(planSeriesSave({ live: series(9), typed: series(7), readIndex: 5 }).repeats, {
    live: 9,
    from: 7,
    to: 8,
  });
});

test('a higher next number, or the same one typed again, repeats nothing', () => {
  assert.equal(planSeriesSave({ live: series(12), typed: series(40), readIndex: 12 }).repeats, null);
  assert.equal(planSeriesSave({ live: series(12), typed: series(12), readIndex: 5 }).repeats, null);
});

test('a new prefix, format or suffix may start from 1', () => {
  for (const change of [{ prefix: 'NRL/CIV/27/' }, { format: '27-28/' }, { suffix: '/27' }]) {
    const plan = planSeriesSave({ live: series(12), typed: series(1, change), readIndex: 12 });
    assert.equal(plan.after.startingIndex, 1);
    assert.equal(plan.repeats, null);
  }
  // Moving the same letters from the prefix to the format prints the same numbers.
  assert.deepEqual(
    planSeriesSave({ live: series(12), typed: series(1, { prefix: 'NRL/', format: 'CIV/' }), readIndex: 12 }).repeats,
    { live: 12, from: 1, to: 11 },
  );
});

test('a series that was never saved starts where it was typed', () => {
  const plan = planSeriesSave({ live: null, typed: series(30), readIndex: 1 });
  assert.deepEqual(plan.after, series(30));
  assert.equal(plan.movedOn, false);
  assert.equal(plan.repeats, null);
});

test('a counter without a usable number is mended to 1', () => {
  for (const broken of [undefined, null, 'abc', Number.NaN, 0, -4]) {
    const plan = planSeriesSave({ live: series(broken), typed: series(broken), readIndex: Number(broken) });
    assert.equal(plan.after.startingIndex, 1);
    assert.equal(plan.repeats, null);
  }
  assert.equal(planSeriesSave({ live: series(3), typed: series(4.9), readIndex: 3 }).after.startingIndex, 4);
});

test('what is stored is what the editor always stored', () => {
  const lives = [null, series(1), series(12), series('12'), series(undefined), series(7, { note: 'kept', suffix: null })];
  const drafts = [series(1), series(12), series(5), series(40), series('12'), series(2.5), series(undefined, { format: undefined })];
  for (const before of lives) {
    for (const draft of drafts) {
      for (const loadedIndex of [undefined, 1, 5, 12, Number.NaN]) {
        assert.deepEqual(
          planSeriesSave({ live: before, typed: draft, readIndex: loadedIndex }).after,
          storedBefore({ before, draft, loadedIndex }),
        );
      }
    }
  }
});

test('typing back what was there is not a change', () => {
  assert.equal(isSeriesEdited(series(5), series(5)), false);
  assert.equal(isSeriesEdited(series('5'), series(5)), false);
  assert.equal(isSeriesEdited(series(5, { format: undefined }), series(5)), false);
  assert.equal(isSeriesEdited(series(5, { prefix: 'NRL/CIV' }), series(5)), true);
  assert.equal(isSeriesEdited(series(6), series(5)), true);
  assert.equal(isSeriesEdited(series(5, { suffix: '/A' }), series(5)), true);
});
