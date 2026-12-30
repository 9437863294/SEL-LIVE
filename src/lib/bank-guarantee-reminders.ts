/**
 * Which Bank Guarantee reminders are due on a day, from the module's own settings. Pure: the daily
 * job reads the records and sends what this returns.
 *
 * A reminder is keyed by the record, its date and the step it stands for, so a run that is missed is
 * caught up by the next one and a run made twice tells nobody twice.
 */

import {
  namesNobody,
  type BGPeople,
  type BGSettings,
  type BGWaiting,
} from "@/lib/bank-guarantee-config";

/** Dates as days: "2026-12-30". */
export interface ReminderGuarantee {
  id: string;
  number: string;
  beneficiary: string;
  project: string;
  status: string;
  expiry: string | null;
  claimExpiry: string | null;
}
export interface ReminderWaiting {
  id: string;
  kind: BGWaiting;
  label: string;
  since: string | null;
  /** Which stage it is at: each one is timed, and reminded of, on its own. */
  step?: string;
  link: string;
  /** Who can move it on now; told along with whoever the rule names. */
  waitingOn?: BGPeople;
}
export interface BGReminder {
  key: string;
  recordId: string;
  title: string;
  body: string;
  link: string;
  severity: "INFO" | "WARNING" | "CRITICAL";
  tell: BGPeople;
}

export const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);
const inDays = (days: number) =>
  days === 0 ? "today" : days === 1 ? "tomorrow" : `in ${days} days`;
/** The nearest step already reached: 25 days left, with steps at 30 and 15, is the 30-day one. */
const step = (days: number[], left: number) => {
  const reached = days.filter((entry) => entry >= left);
  return reached.length ? Math.min(...reached) : null;
};

export function dueBGReminders(
  records: { guarantees: ReminderGuarantee[]; waiting: ReminderWaiting[] },
  settings: BGSettings,
  today: string,
): BGReminder[] {
  if (!settings.reminders.enabled) return [];
  const due: BGReminder[] = [];
  const { tell, escalations } = settings.reminders;

  if (!namesNobody(tell))
    for (const bg of records.guarantees) {
      if (["CLOSED", "CANCELLED", "REPLACED"].includes(bg.status)) continue;
      const about = [bg.beneficiary, bg.project].filter(Boolean).join(" · ");
      const push = (
        what: string,
        date: string,
        title: string,
        severity: BGReminder["severity"],
      ) =>
        due.push({
          key: `bg_${bg.id}_${what}_${date}`,
          recordId: bg.id,
          title,
          body: about,
          link: `/bank-guarantee/${bg.id}`,
          severity,
          tell,
        });
      const left = bg.expiry ? daysBetween(today, bg.expiry) : null;
      const claimLeft = bg.claimExpiry
        ? daysBetween(today, bg.claimExpiry)
        : null;
      if (bg.expiry && left !== null && left >= 0) {
        const at = step(settings.expiryAlertDays, left);
        if (at !== null)
          push(
            `expiry${at}`,
            bg.expiry,
            `BG ${bg.number} expires ${inDays(left)}`,
            left <= 7 ? "CRITICAL" : left <= 30 ? "WARNING" : "INFO",
          );
      } else if (bg.claimExpiry && claimLeft !== null && claimLeft >= 0) {
        const at = step(settings.claimAlertDays, claimLeft);
        if (at !== null)
          push(
            `claim${at}`,
            bg.claimExpiry,
            `Claim period of BG ${bg.number} ends ${inDays(claimLeft)}`,
            claimLeft <= 7 ? "CRITICAL" : "WARNING",
          );
      } else if (bg.claimExpiry && claimLeft !== null) {
        push(
          "over",
          bg.claimExpiry,
          `BG ${bg.number} is past its claim period and not closed`,
          "WARNING",
        );
      }
    }

  for (const rule of escalations)
    for (const item of records.waiting) {
      if (item.kind !== rule.waiting || !item.since) continue;
      const waited = daysBetween(item.since, today);
      if (waited < rule.afterDays) continue;
      const who: BGPeople = {
        userIds: [
          ...new Set([...rule.tell.userIds, ...(item.waitingOn?.userIds ?? [])]),
        ],
        roles: [
          ...new Set([...rule.tell.roles, ...(item.waitingOn?.roles ?? [])]),
        ],
      };
      if (namesNobody(who)) continue;
      due.push({
        key: `bg_wait_${item.id}_${item.step ? `${item.step}_` : ""}${item.since}_${rule.afterDays}`,
        recordId: item.id,
        title: `${item.label} has waited ${waited} days`,
        body:
          rule.waiting === "APPROVAL"
            ? "It is still waiting for approval."
            : "It has not been completed.",
        link: item.link,
        severity: "WARNING",
        tell: who,
      });
    }
  return due;
}
