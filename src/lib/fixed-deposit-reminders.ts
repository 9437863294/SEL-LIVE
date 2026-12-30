/**
 * Which Fixed Deposit reminders are due on a day, from the module's own settings. Pure: the daily job
 * reads the records and sends what this returns.
 *
 * A reminder is keyed by the record, its date and the step it stands for, so a run that is missed is
 * caught up by the next one and a run made twice tells nobody twice.
 */

import { namesNobody, type BGPeople } from "@/lib/bank-guarantee-config";
import { daysBetween } from "@/lib/fixed-deposit";
import type { FDSettings } from "@/lib/fixed-deposit-config";

/** Days are written "2026-12-30". */
export interface ReminderDeposit {
  id: string;
  number: string;
  bank: string;
  principal: string;
  matures: string | null;
  autoRenewal: boolean;
}
export interface ReminderWaiting {
  id: string;
  label: string;
  since: string | null;
  /** The stage it is at: each is timed on its own. */
  step: string;
  link: string;
  /** Who can move it on, told along with whoever the settings name. */
  waitingOn?: BGPeople;
}
export interface FDReminder {
  key: string;
  recordId: string;
  type: "fd_maturity_overdue" | "fd_maturity_alert" | "fd_waiting";
  title: string;
  body: string;
  link: string;
  severity: "INFO" | "WARNING" | "CRITICAL";
  tell: BGPeople;
}

const spell = (days: number) => (days === 1 ? "1 day" : `${days} days`);
/** The nearest step already reached: 25 days left, with steps at 30 and 15, is the 30-day one. */
const reached = (steps: number[], left: number) => {
  const passed = steps.filter((step) => step >= left);
  return passed.length ? Math.min(...passed) : null;
};

export function dueFDReminders(
  records: { deposits: ReminderDeposit[]; waiting: ReminderWaiting[] },
  settings: FDSettings,
  today: string,
): FDReminder[] {
  const { reminders } = settings;
  if (!reminders.enabled) return [];
  const due: FDReminder[] = [];
  for (const fd of records.deposits) {
    if (!fd.matures) continue;
    const left = daysBetween(today, fd.matures);
    const step = left < 0 ? null : reached(reminders.days, left);
    if (left >= 0 && step === null) continue;
    const urgent = left <= reminders.urgentDays;
    const tell = urgent ? reminders.tellUrgent : reminders.tell;
    if (namesNobody(tell)) continue;
    due.push({
      key: `fd_${fd.id}_${fd.matures}_${left < 0 ? (reminders.overdueDaily ? `over_${today}` : "over") : step}`,
      recordId: fd.id,
      type: left < 0 ? "fd_maturity_overdue" : "fd_maturity_alert",
      title:
        left < 0
          ? `FD ${fd.number} matured ${spell(-left)} ago and is not renewed or closed`
          : left === 0
            ? `FD ${fd.number} matures today`
            : `FD ${fd.number} matures in ${spell(left)}`,
      body: `${fd.bank} · ${fd.principal}${fd.autoRenewal ? " · Auto renewal" : ""}`,
      link: `/fixed-deposit/${fd.id}`,
      severity: urgent ? "CRITICAL" : left <= 30 ? "WARNING" : "INFO",
      tell,
    });
  }
  if (reminders.waitingDays > 0)
    for (const item of records.waiting) {
      if (!item.since) continue;
      const waited = daysBetween(item.since, today);
      if (waited < reminders.waitingDays) continue;
      const tell = {
        userIds: [...new Set([...reminders.tellWaiting.userIds, ...(item.waitingOn?.userIds ?? [])])],
        roles: [...new Set([...reminders.tellWaiting.roles, ...(item.waitingOn?.roles ?? [])])],
      };
      if (namesNobody(tell)) continue;
      due.push({
        key: `fd_wait_${item.id}_${item.step}_${item.since}`,
        recordId: item.id,
        type: "fd_waiting",
        title: `Waiting ${spell(waited)}: ${item.label}`,
        body: "Fixed Deposits",
        link: item.link,
        severity: "WARNING",
        tell,
      });
    }
  return due;
}
