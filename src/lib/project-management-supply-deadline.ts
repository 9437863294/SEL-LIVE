/**
 * By when an approval is due, in words: "Due in 5 hours", "Overdue by 2 days".
 *
 * Pure: the moment to measure from is passed in, which also keeps it out of a component's render.
 */

import { timestampMillis } from "./project-management-indent-register.ts";

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

export interface DeadlineState {
  text: string;
  isOverdue: boolean;
  /** Due within a day. */
  isSoon: boolean;
}

const span = (milliseconds: number): string => {
  if (milliseconds >= DAY) {
    const days = Math.floor(milliseconds / DAY);
    return `${days} day${days === 1 ? "" : "s"}`;
  }
  const hours = Math.max(1, Math.round(milliseconds / HOUR));
  return `${hours} hour${hours === 1 ? "" : "s"}`;
};

/** Null when the record has no deadline (working hours were not configured when it was routed). */
export function deadlineState(deadline: unknown, now: number): DeadlineState | null {
  const due = timestampMillis(deadline);
  if (!due) return null;
  if (due < now) return { text: `Overdue by ${span(now - due)}`, isOverdue: true, isSoon: false };
  return { text: `Due in ${span(due - now)}`, isOverdue: false, isSoon: due - now < DAY };
}

/** "23 Dec 2026, 4:05 pm" in the reader's own time; "—" when there is none. */
export function formatMoment(value: unknown): string {
  const milliseconds = timestampMillis(value);
  if (!milliseconds) return "—";
  return new Date(milliseconds).toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

/** "Cancelled by Asha Rao on 24 Dec 2026, 10:05 am", with whatever part is on record. */
export const endedLine = (status: string, byName: string | undefined, at: unknown): string =>
  [status, byName ? ` by ${byName}` : "", timestampMillis(at) ? ` on ${formatMoment(at)}` : ""].join("");

/** For sorting: what is due first comes first, and what has no deadline last. */
export const byDeadline = (left: { deadline?: unknown }, right: { deadline?: unknown }): number =>
  (timestampMillis(left.deadline) || Infinity) - (timestampMillis(right.deadline) || Infinity) || 0;
