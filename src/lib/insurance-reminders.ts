import type { InsuranceLicence, InsurancePolicy, ProjectInsurancePolicy } from './types';
import {
  dayKey,
  daysUntil,
  formatDay,
  formatInr,
  isPersonalInForce,
  isProjectTracked,
  personalNextDue,
  personalPolicyState,
  policyCoverType,
  toDate,
} from './insurance.ts';
import { appliedInTime, isLicenceTracked, licenceExpiry } from './insurance-licences.ts';

/**
 * The daily reminders: which premiums, renewals and licences to tell people about today.
 *
 * Who is told and how many days ahead is the module's own setting (Settings › Reminders). Each
 * reminder has a key made of the record, its due date and the milestone, never of the day it was sent,
 * so a job that runs twice sends nothing twice and one that missed a day catches up the next.
 */

export const REMINDER_BOOKS = ['personal', 'project', 'licence'] as const;
export type ReminderBook = (typeof REMINDER_BOOKS)[number];

export const REMINDER_BOOK_LABEL: Record<ReminderBook, string> = {
  personal: 'Personal insurance',
  project: 'Project insurance',
  licence: 'Licences',
};

export interface BookReminders {
  on: boolean;
  /** Days before the due date to remind on, largest first. */
  days: number[];
  /** `users` document ids. */
  userIds: string[];
}

export interface ReminderSettings {
  enabled: boolean;
  /** Raise the workflow tasks that fall due as well, so they do not wait for somebody to open My Tasks. */
  raiseTasks: boolean;
  /** Repeat every this many days once the date has passed; 0 stops at the due date. */
  overdueEvery: number;
  books: Record<ReminderBook, BookReminders>;
}

export const DEFAULT_REMINDER_SETTINGS: ReminderSettings = {
  enabled: true,
  raiseTasks: true,
  overdueEvery: 7,
  books: {
    personal: { on: true, days: [30, 15, 7, 1], userIds: [] },
    project: { on: true, days: [60, 30, 15, 7, 1], userIds: [] },
    licence: { on: true, days: [90, 60, 30, 15, 7, 1], userIds: [] },
  },
};

/** After this many days overdue a record is left to the registers; a reminder a week for years helps nobody. */
export const OVERDUE_LIMIT_DAYS = 90;
export const MAX_REMINDER_DAYS = 365;

/** "60, 30, 7" as typed → whole days, largest first, no repeats; null when something is not a number of days. */
export function parseReminderDays(text: string): number[] | null {
  const parts = text.split(/[\s,;]+/).filter(Boolean);
  const days = parts.map(Number);
  if (days.some((d) => !Number.isInteger(d) || d < 0 || d > MAX_REMINDER_DAYS)) return null;
  return [...new Set(days)].sort((a, b) => b - a);
}

/** The stored document over the defaults; anything unreadable falls back rather than stopping the job. */
export function reminderSettings(stored: unknown): ReminderSettings {
  const s = (stored ?? {}) as Partial<ReminderSettings>;
  const every = Number(s.overdueEvery);
  const books = Object.fromEntries(REMINDER_BOOKS.map((book) => {
    const base = DEFAULT_REMINDER_SETTINGS.books[book];
    const row = (s.books as Partial<Record<ReminderBook, Partial<BookReminders>>> | undefined)?.[book];
    const days = Array.isArray(row?.days) ? parseReminderDays(row.days.join(',')) : null;
    return [book, {
      on: typeof row?.on === 'boolean' ? row.on : base.on,
      days: days ?? base.days,
      userIds: Array.isArray(row?.userIds) ? row.userIds.filter((id): id is string => typeof id === 'string' && !!id) : base.userIds,
    }];
  })) as ReminderSettings['books'];
  return {
    enabled: typeof s.enabled === 'boolean' ? s.enabled : DEFAULT_REMINDER_SETTINGS.enabled,
    raiseTasks: typeof s.raiseTasks === 'boolean' ? s.raiseTasks : DEFAULT_REMINDER_SETTINGS.raiseTasks,
    overdueEvery: s.overdueEvery !== undefined && Number.isInteger(every) && every >= 0 ? every : DEFAULT_REMINDER_SETTINGS.overdueEvery,
    books,
  };
}

export interface InsuranceReminder {
  book: ReminderBook;
  recordId: string;
  key: string;
  title: string;
  body: string;
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  link: string;
  userIds: string[];
}

/**
 * The milestone a due date is at: the nearest reminder day at or after today, or how many repeats
 * overdue it is. Null when there is nothing to say yet, or nothing more to say.
 */
export function reminderMilestone(daysLeft: number, days: number[], overdueEvery: number): string | null {
  if (daysLeft < 0) {
    if (!overdueEvery || -daysLeft > OVERDUE_LIMIT_DAYS) return null;
    return `over${Math.floor((-daysLeft - 1) / overdueEvery)}`;
  }
  const reached = days.filter((d) => d >= daysLeft);
  return reached.length ? `d${Math.min(...reached)}` : null;
}

const when = (days: number) => (days < 0 ? `${-days} day${days === -1 ? '' : 's'} ago` : days === 0 ? 'today' : days === 1 ? 'tomorrow' : `in ${days} days`);

export function dueReminders(
  books: { personal: InsurancePolicy[]; project: ProjectInsurancePolicy[]; licences: InsuranceLicence[] },
  settings: ReminderSettings,
  now: Date,
): InsuranceReminder[] {
  if (!settings.enabled) return [];
  const out: InsuranceReminder[] = [];
  const add = (book: ReminderBook, recordId: string, due: Date | null, link: string, words: (days: number) => { title: string; body: string }) => {
    const rules = settings.books[book];
    if (!due || !rules.on || rules.userIds.length === 0) return;
    const days = daysUntil(due, now);
    const milestone = reminderMilestone(days, rules.days, settings.overdueEvery);
    if (!milestone) return;
    out.push({
      book, recordId, link, userIds: rules.userIds, ...words(days),
      key: `insurance_${book}_${recordId}_${dayKey(due)}_${milestone}`,
      severity: days < 0 ? 'CRITICAL' : days <= 7 ? 'WARNING' : 'INFO',
    });
  };

  for (const p of books.personal) {
    if (!isPersonalInForce(p) || personalPolicyState(p, now) === 'matured') continue;
    const due = personalNextDue(p);
    const renewable = policyCoverType(p) === 'renewal';
    add('personal', p.id, due, `/insurance/personal/${p.id}`, (days) => ({
      title: renewable
        ? `${p.policy_category || 'Policy'} of ${p.insured_person} ${days < 0 ? 'expired' : 'expires'} ${when(days)}`
        : `Premium of ${p.insured_person} ${days < 0 ? 'was due' : 'is due'} ${when(days)}`,
      body: `${p.insurance_company} · ${p.policy_no} · ${formatInr(p.premium)} · ${formatDay(due)}`,
    }));
  }
  for (const p of books.project) {
    if (!isProjectTracked(p)) continue;
    const until = toDate(p.insured_until);
    add('project', p.id, until, `/insurance/project/policy/${p.id}`, (days) => ({
      title: `${p.policy_category} of ${p.assetName} ${days < 0 ? 'expired' : 'expires'} ${when(days)}`,
      body: `${p.insurance_company} · ${p.policy_no} · ${formatInr(p.premium)} · ${formatDay(until)}`,
    }));
  }
  for (const l of books.licences) {
    // Applied for in time: it is with the authority, and there is nobody to chase.
    if (!isLicenceTracked(l) || appliedInTime(l)) continue;
    const until = licenceExpiry(l);
    add('licence', l.id, until, `/insurance/licences/${l.id}`, (days) => ({
      title: `${l.licence_type} for ${l.scope_name} ${days < 0 ? 'expired' : 'expires'} ${when(days)}`,
      body: `${l.licence_no} · ${days < 0 ? 'Apply for the renewal now' : 'Apply for the renewal before it runs out'} · ${formatDay(until)}`,
    }));
  }
  return out;
}
