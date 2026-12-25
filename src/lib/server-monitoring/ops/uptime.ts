/** Outages, and what was promised against what was kept. Only uptime checks count, never requests that happened to be answered. */

import { SLOT_MS } from '../time.ts';

export interface UptimeSlot {
  t: number;
  /** Share of the checks that passed; null where none ran. */
  passed: number | null;
}
export interface Outage {
  from: number;
  to: number;
  /** The worst share that passed in it. */
  worst: number;
  /** Still going on at the end of what is known. */
  open: boolean;
}
/** Google checks from several places: when half of them get through, the site is up and a place has trouble. */
export const DOWN_BELOW = 0.5;

export function outagesOf(slots: readonly UptimeSlot[]): Outage[] {
  const out: Outage[] = [];
  let current: Outage | null = null;
  for (const { t, passed } of slots) {
    if (passed !== null && passed < DOWN_BELOW) {
      if (current && current.to === t) {
        current.to = t + SLOT_MS;
        current.worst = Math.min(current.worst, passed);
      } else out.push((current = { from: t, to: t + SLOT_MS, worst: passed, open: false }));
    } else if (passed !== null) current = null;
  }
  const last = slots.findLast((slot) => slot.passed !== null);
  if (current && last && current.to === last.t + SLOT_MS) current.open = true;
  return out;
}

export interface Objective {
  /** Per cent asked for and reached. */
  target: number;
  reached: number | null;
  /** Minutes that may be missed in the period, and that were. */
  allowed: number;
  used: number;
  kept: boolean | null;
}
export function objectiveOf(target: number, passed: number | null, minutes: number): Objective {
  const allowed = minutes * (1 - target / 100);
  const reached = passed === null ? null : passed * 100;
  return { target, reached, allowed, used: passed === null ? 0 : minutes * (1 - passed), kept: reached === null ? null : reached >= target };
}
