import test from 'node:test';
import assert from 'node:assert/strict';

import { layoutTimeline, timelineByHour, timelineGaps } from '../src/lib/windows-agent-timeline.ts';

/** A spell between two India clock times on one day. */
const at = (clock) => new Date(`2026-12-24T${clock}:00+05:30`).toISOString();
function spell(from, to, overrides = {}) {
  return {
    startedAt: at(from),
    endedAt: at(to),
    durationSeconds: (Date.parse(at(to)) - Date.parse(at(from))) / 1000,
    classification: 'ACTIVE',
    label: 'Microsoft Excel',
    processKey: 'excel.exe',
    category: 'OFFICE',
    ...overrides,
  };
}
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 0.001, `${actual} is not ${expected}`);

test('a spell after a gap is drawn at the time it happened, not where the last one ended', () => {
  // 09:00–10:00, then nothing until 14:00: on a scale of 09:00 to 15:00 the afternoon starts at 5/6.
  const layout = layoutTimeline([spell('09:00', '10:00'), spell('14:00', '15:00')]);
  near(layout.spells[0].leftPercent, 0);
  near(layout.spells[0].widthPercent, 100 / 6);
  near(layout.spells[1].leftPercent, 500 / 6);
  near(layout.spells[1].widthPercent, 100 / 6);
  assert.equal(layout.gaps.length, 1);
  near(layout.gaps[0].leftPercent, 100 / 6);
  near(layout.gaps[0].widthPercent, 400 / 6);
});

test('the scale runs over whole clock hours in India', () => {
  const layout = layoutTimeline([spell('09:12', '10:40')]);
  assert.equal(new Date(layout.start).toISOString(), at('09:00'));
  assert.equal(new Date(layout.end).toISOString(), at('11:00'));
  assert.deepEqual(layout.hours.map((hour) => new Date(hour.at).toISOString()), [at('09:00'), at('10:00'), at('11:00')]);
});

test('a long day has no more hour labels than were asked for', () => {
  const layout = layoutTimeline([spell('06:00', '07:00'), spell('22:00', '23:00')], { mostLabels: 7 });
  assert.ok(layout.hours.length <= 7);
  near(layout.hours[0].leftPercent, 0);
});

test('two computers at once leave no gap where either was recording', () => {
  const entries = [spell('09:00', '12:00'), spell('10:00', '10:30'), spell('12:00', '13:00')];
  assert.deepEqual(timelineGaps(entries), []);
});

test('a few seconds between windows are not a gap', () => {
  const second = { ...spell('10:00', '11:00'), startedAt: new Date(Date.parse(at('10:00')) + 30_000).toISOString() };
  assert.deepEqual(timelineGaps([spell('09:00', '10:00'), second]), []);
});

test('nothing usable draws nothing', () => {
  assert.equal(layoutTimeline([]), null);
  assert.equal(layoutTimeline([{ ...spell('09:00', '10:00'), endedAt: 'not a time' }]), null);
  assert.equal(layoutTimeline([{ ...spell('09:00', '10:00'), endedAt: at('09:00') }]), null);
});

test('the list groups spells under the clock hour they began in, gaps among them', () => {
  const entries = [
    spell('09:05', '09:20'),
    spell('09:50', '10:30', { classification: 'IDLE', label: 'Idle' }),
    spell('14:00', '14:10', { classification: 'LOCKED', label: 'PC Locked' }),
  ];
  const hours = timelineByHour(entries);
  assert.deepEqual(hours.map((hour) => new Date(hour.at).toISOString()), [at('09:00'), at('10:00'), at('14:00')]);
  assert.deepEqual(hours[0].rows.map((row) => row.kind), ['spell', 'gap', 'spell']);
  assert.equal(hours[0].spells, 2);
  assert.equal(hours[0].activeSeconds, 900);
  assert.deepEqual(hours[1].rows.map((row) => row.kind), ['gap']);
});

test('a filter keeps its own spells and leaves the gaps out', () => {
  const entries = [
    spell('09:00', '09:10'),
    spell('10:00', '10:10', { classification: 'EXTENDED_IDLE', label: 'Extended idle' }),
    spell('11:00', '11:10', { classification: 'IDLE', label: 'Idle' }),
  ];
  const rows = timelineByHour(entries, 'IDLE').flatMap((hour) => hour.rows);
  assert.deepEqual(rows.map((row) => row.entry.label), ['Extended idle', 'Idle']);
  assert.deepEqual(timelineByHour(entries, 'LOCKED'), []);
});
