/**
 * Interview planning (HR Settings › AI & automation › Interview & selection planning): the decisions
 * behind the schedule form's clash warnings and round plan, the selection gate, and the daily
 * sweep's candidate and feedback reminders.
 *
 * Pure: only type imports, which node's strip-types erases, so `node --test` loads it
 * (tests/hr-interview-planning.test.mjs). The screens, the availability route
 * (/api/hr/interviews/availability), the selection service and the sweep
 * (src/lib/hr-interview-reminders-server.ts) all decide through these functions, so they cannot
 * disagree.
 *
 * ── Times ───────────────────────────────────────────────────────────────────────────────────────
 *
 * An interview's `scheduledAt` is what the schedule form's date-and-time box gave:
 * "YYYY-MM-DDTHH:mm", a wall-clock time with no zone, typed in India. It is read here as India time
 * (IST, UTC+05:30, no daylight saving), so the browser and the server — which runs in UTC — agree on
 * the instant. A value that carries its own zone ("…Z", "…+05:30") is read as written. Office Hub
 * meetings carry their own instants (`startAt` / `endAt`).
 *
 * ── When a round is "done" ──────────────────────────────────────────────────────────────────────
 *
 * A planned round is done once an interview of that round has been held and assessed: its status is
 * Completed, or Feedback pending (at least one panel member has submitted — the summary only moves
 * there after a submission), or a submitted feedback is known for it. A round that is only booked
 * (Scheduled / Rescheduled) is not done, and a cancelled or no-show interview counts for nothing.
 */

import type { InterviewRound } from './hr-policy';
import type { HrInterviewPlanningSettings } from './hr-recruitment-automation';

/* ------------------------------------------------------------------------------------------------
 * Time
 * ---------------------------------------------------------------------------------------------- */

const IST_OFFSET_MS = 330 * 60_000;
const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

/** An interview with no duration recorded lasts this long (the schedule form's default). */
export const DEFAULT_INTERVIEW_MINUTES = 45;

const WALL_CLOCK = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?$/;
const HAS_ZONE = /(?:Z|[+-]\d{2}:?\d{2})$/i;
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** The instant an interview starts, in milliseconds; null when `scheduledAt` cannot be read. */
export function interviewStartMs(scheduledAt: string | null | undefined): number | null {
  const value = typeof scheduledAt === 'string' ? scheduledAt.trim() : '';
  if (!value) return null;
  const wall = WALL_CLOCK.exec(value);
  if (wall) {
    const [year, month, day, hour, minute, second] = wall.slice(1).map(part => Number(part || 0));
    if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59) return null;
    return Date.UTC(year, month - 1, day, hour, minute, second) - IST_OFFSET_MS;
  }
  if (!HAS_ZONE.test(value)) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/** Minutes an interview lasts: what was recorded (at least 5), else the default. */
export function interviewMinutes(durationMinutes: unknown): number {
  const minutes = Math.round(Number(durationMinutes));
  return Number.isFinite(minutes) && minutes > 0 ? Math.max(5, minutes) : DEFAULT_INTERVIEW_MINUTES;
}

/** Start and end of an interview as instants; null when its time cannot be read. */
export function interviewWindowMs(interview: { scheduledAt?: string | null; durationMinutes?: number | null }): { start: number; end: number } | null {
  const start = interviewStartMs(interview.scheduledAt);
  if (start === null) return null;
  return { start, end: start + interviewMinutes(interview.durationMinutes) * 60_000 };
}

/** The calendar date in India at an instant: "YYYY-MM-DD". */
export function istDateOf(instant: number | Date): string {
  const ms = typeof instant === 'number' ? instant : instant.getTime();
  return new Date(ms + IST_OFFSET_MS).toISOString().slice(0, 10);
}

/** Midnight in India at the start of `date`, as an instant; null for a malformed date. */
export function istDayStartMs(date: string): number | null {
  const match = ISO_DATE.exec((date || '').trim());
  if (!match) return null;
  return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) - IST_OFFSET_MS;
}

/** Whole calendar days from `from` to `to` (both "YYYY-MM-DD"); NaN when either is malformed. */
export function calendarDaysBetween(from: string, to: string): number {
  const a = istDayStartMs(from);
  const b = istDayStartMs(to);
  if (a === null || b === null) return Number.NaN;
  return Math.round((b - a) / DAY_MS);
}

/** "10:30 AM" — India time. */
export function istClock(instant: number | string): string {
  const ms = typeof instant === 'number' ? instant : Date.parse(instant);
  if (!Number.isFinite(ms)) return '';
  const shifted = new Date(ms + IST_OFFSET_MS);
  const hours = shifted.getUTCHours();
  const minutes = String(shifted.getUTCMinutes()).padStart(2, '0');
  return `${hours % 12 || 12}:${minutes} ${hours < 12 ? 'AM' : 'PM'}`;
}

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const SHORT_WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** "Thu 24 Dec" — India time. */
export function istShortDay(instant: number | string): string {
  const ms = typeof instant === 'number' ? instant : Date.parse(instant);
  if (!Number.isFinite(ms)) return '';
  const shifted = new Date(ms + IST_OFFSET_MS);
  return `${SHORT_WEEKDAYS[shifted.getUTCDay()]} ${shifted.getUTCDate()} ${SHORT_MONTHS[shifted.getUTCMonth()]}`;
}

/** "A", "A and B", "A, B and C". */
export function joinWords(words: readonly string[]): string {
  const list = words.filter(Boolean);
  if (list.length <= 1) return list[0] || '';
  return `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`;
}

/* ------------------------------------------------------------------------------------------------
 * Who is busy: other interviews and Office Hub meetings
 * ---------------------------------------------------------------------------------------------- */

/** The fields planning reads from an interview. */
export interface PlanningInterview {
  id: string;
  applicationId?: string | null;
  candidateName?: string | null;
  round?: string | null;
  status?: string | null;
  scheduledAt?: string | null;
  durationMinutes?: number | null;
  interviewerIds?: string[] | null;
  isDeleted?: boolean | null;
}

/** The fields planning reads from an Office Hub meeting — never its title, agenda or link. */
export interface PlanningMeeting {
  id: string;
  status?: string | null;
  isDeleted?: boolean | null;
  startAt?: string | null;
  endAt?: string | null;
  participantUserIds?: string[] | null;
  /** Set on the meeting HR raised for an interview; that interview is counted instead. */
  hrInterviewId?: string | null;
}

export type PanelBusyKind = 'interview' | 'meeting';

/** One person's time already taken. Says *when*, and only what an office wall calendar would. */
export interface PanelBusyWindow {
  userId: string;
  kind: PanelBusyKind;
  /** "Interview with <candidate>" for an HR interview; "Busy — meeting" for an Office Hub meeting. */
  label: string;
  /** ISO instants. */
  startAt: string;
  endAt: string;
}

/** Interviews that still hold the panel's time: not cancelled, not completed, not a no-show. */
export const BUSY_INTERVIEW_STATUSES: readonly string[] = ['SCHEDULED', 'RESCHEDULED', 'FEEDBACK_PENDING'];

/** A draft has asked nobody; a cancelled or postponed meeting holds nobody's time. */
const MEETING_NOT_HOLDING = new Set(['Draft', 'Cancelled', 'Postponed']);

export const MEETING_BUSY_LABEL = 'Busy — meeting';

export const interviewBusyLabel = (candidateName: string | null | undefined) =>
  `Interview with ${(candidateName || '').trim() || 'a candidate'}`;

const overlaps = (start: number, end: number, from?: number, to?: number) =>
  (from === undefined || end > from) && (to === undefined || start < to);

/**
 * Each panel member's time held by other HR interviews. `excludeInterviewId` leaves out the interview
 * being rescheduled, which would otherwise clash with itself; `from` / `to` keep only what touches
 * that span.
 */
export function interviewBusyWindows(
  interviews: readonly PlanningInterview[],
  options: { userIds?: readonly string[]; excludeInterviewId?: string | null; from?: number; to?: number } = {},
): PanelBusyWindow[] {
  const wanted = options.userIds ? new Set(options.userIds) : null;
  const windows: PanelBusyWindow[] = [];
  for (const interview of interviews) {
    if (interview.isDeleted === true || interview.id === options.excludeInterviewId) continue;
    if (!BUSY_INTERVIEW_STATUSES.includes(interview.status || '')) continue;
    const span = interviewWindowMs(interview);
    if (!span || !overlaps(span.start, span.end, options.from, options.to)) continue;
    for (const userId of new Set(interview.interviewerIds || [])) {
      if (!userId || (wanted && !wanted.has(userId))) continue;
      windows.push({
        userId,
        kind: 'interview',
        label: interviewBusyLabel(interview.candidateName),
        startAt: new Date(span.start).toISOString(),
        endAt: new Date(span.end).toISOString(),
      });
    }
  }
  return windows;
}

/**
 * Each person's time held by Office Hub meetings they are invited to. An HR interview's own meeting
 * is skipped — the interview is counted by `interviewBusyWindows`, and counting both would show a
 * clash with itself on a reschedule.
 */
export function meetingBusyWindows(
  meetings: readonly PlanningMeeting[],
  options: { userIds?: readonly string[]; from?: number; to?: number } = {},
): PanelBusyWindow[] {
  const wanted = options.userIds ? new Set(options.userIds) : null;
  const windows: PanelBusyWindow[] = [];
  for (const meeting of meetings) {
    if (meeting.isDeleted === true || MEETING_NOT_HOLDING.has(meeting.status || '')) continue;
    if (typeof meeting.hrInterviewId === 'string' && meeting.hrInterviewId) continue;
    const start = Date.parse(meeting.startAt || '');
    const end = Date.parse(meeting.endAt || '');
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;
    if (!overlaps(start, end, options.from, options.to)) continue;
    for (const userId of new Set(meeting.participantUserIds || [])) {
      if (!userId || (wanted && !wanted.has(userId))) continue;
      windows.push({
        userId,
        kind: 'meeting',
        label: MEETING_BUSY_LABEL,
        startAt: new Date(start).toISOString(),
        endAt: new Date(end).toISOString(),
      });
    }
  }
  return windows;
}

export interface PanelClash {
  kind: PanelBusyKind;
  label: string;
  startAt: string;
  endAt: string;
}

/** One panel member's clashes with the proposed time. */
export interface PanelConflict {
  userId: string;
  clashes: PanelClash[];
}

/**
 * Who on the panel is already busy at the proposed time, and with what. Touching is not a clash: an
 * interview from 10:00 to 10:45 and one from 10:45 are fine. In the panel's order; nobody free is
 * listed. Empty when the time cannot be read.
 */
export function panelConflicts(input: {
  scheduledAt: string | null | undefined;
  durationMinutes?: number | null;
  panelIds: readonly string[];
  busy: readonly PanelBusyWindow[];
}): PanelConflict[] {
  const span = interviewWindowMs({ scheduledAt: input.scheduledAt, durationMinutes: input.durationMinutes });
  if (!span) return [];
  const conflicts: PanelConflict[] = [];
  for (const userId of new Set(input.panelIds)) {
    if (!userId) continue;
    const seen = new Set<string>();
    const clashes: PanelClash[] = [];
    for (const window of input.busy) {
      if (window.userId !== userId) continue;
      const start = Date.parse(window.startAt);
      const end = Date.parse(window.endAt);
      if (!(start < span.end && end > span.start)) continue;
      const key = `${window.kind}|${window.label}|${start}|${end}`;
      if (seen.has(key)) continue;
      seen.add(key);
      clashes.push({ kind: window.kind, label: window.label, startAt: window.startAt, endAt: window.endAt });
    }
    if (clashes.length) {
      clashes.sort((a, b) => Date.parse(a.startAt) - Date.parse(b.startAt));
      conflicts.push({ userId, clashes });
    }
  }
  return conflicts;
}

/** "Interview with Asha Rao, 10:30 AM – 11:15 AM" — the day added when it is not the interview's. */
export function describeClash(clash: PanelClash, interviewDate?: string | null): string {
  const start = Date.parse(clash.startAt);
  const day = interviewDate && istDateOf(start) !== interviewDate ? `${istShortDay(start)}, ` : '';
  return `${clash.label}, ${day}${istClock(clash.startAt)} – ${istClock(clash.endAt)}`;
}

/* ------------------------------------------------------------------------------------------------
 * Round plan and the selection gate
 * ---------------------------------------------------------------------------------------------- */

/** Held and assessed (see the header). */
export const HELD_INTERVIEW_STATUSES: readonly string[] = ['COMPLETED', 'FEEDBACK_PENDING'];
/** Booked, not yet held. */
export const BOOKED_INTERVIEW_STATUSES: readonly string[] = ['SCHEDULED', 'RESCHEDULED'];

export type PlannedRoundState = 'done' | 'booked' | 'next' | 'later';

export interface PlannedRoundStep {
  round: InterviewRound;
  state: PlannedRoundState;
}

/** Whether an interview counts as its round held: Completed, Feedback pending, or feedback submitted on it. */
export function interviewRoundHeld(interview: PlanningInterview, submittedFeedbackInterviewIds?: ReadonlySet<string>): boolean {
  if (interview.isDeleted === true) return false;
  if (interview.status === 'CANCELLED' || interview.status === 'NO_SHOW') return false;
  return HELD_INTERVIEW_STATUSES.includes(interview.status || '') || Boolean(submittedFeedbackInterviewIds?.has(interview.id));
}

/**
 * Where an application stands against the round plan, round by round in the plan's order: done,
 * booked (an interview of it is scheduled), the next one to book, and the ones after it.
 */
export function roundPlanProgress(input: {
  applicationId: string;
  interviews: readonly PlanningInterview[];
  roundPlan: readonly InterviewRound[];
  submittedFeedbackInterviewIds?: Iterable<string>;
}): PlannedRoundStep[] {
  const submitted = new Set(input.submittedFeedbackInterviewIds || []);
  const own = input.interviews.filter(interview => interview.applicationId === input.applicationId && interview.isDeleted !== true);
  let nextGiven = false;
  return Array.from(new Set(input.roundPlan)).map(round => {
    const ofRound = own.filter(interview => interview.round === round);
    if (ofRound.some(interview => interviewRoundHeld(interview, submitted))) return { round, state: 'done' as const };
    if (ofRound.some(interview => BOOKED_INTERVIEW_STATUSES.includes(interview.status || ''))) return { round, state: 'booked' as const };
    if (!nextGiven) {
      nextGiven = true;
      return { round, state: 'next' as const };
    }
    return { round, state: 'later' as const };
  });
}

/** The round to preselect when scheduling: the first planned round neither done nor booked. */
export function nextPlannedRound(steps: readonly PlannedRoundStep[]): InterviewRound | null {
  return steps.find(step => step.state === 'next')?.round ?? null;
}

/** Planned rounds not yet done — a booked round is not done. */
export function roundsNotDone(steps: readonly PlannedRoundStep[]): InterviewRound[] {
  return steps.filter(step => step.state !== 'done').map(step => step.round);
}

/** Where the selection rule is changed, named in the messages. */
export const PLANNING_SETTINGS_PLACE = 'HR Settings › AI & automation';

export interface SelectionGateVerdict {
  /** clear: nothing to say; warn: allowed once HR confirms; stop: not allowed. */
  state: 'clear' | 'warn' | 'stop';
  pending: InterviewRound[];
  /** What the form shows (and the service refuses with); null when clear. */
  message: string | null;
}

/**
 * Whether a selection may be proposed with planned rounds not done. Off when the round plan is off,
 * the gate is off, or every planned round is done.
 */
export function selectionGateVerdict(
  planning: Pick<HrInterviewPlanningSettings, 'roundPlanEnabled' | 'roundPlan' | 'selectionGate'>,
  steps: readonly PlannedRoundStep[],
): SelectionGateVerdict {
  const pending = roundsNotDone(steps);
  if (!planning.roundPlanEnabled || planning.selectionGate === 'off' || !planning.roundPlan.length || !pending.length) {
    return { state: 'clear', pending: [], message: null };
  }
  const list = joinWords(pending);
  const verb = pending.length === 1 ? 'is' : 'are';
  if (planning.selectionGate === 'stop') {
    return {
      state: 'stop',
      pending,
      message: `Every planned interview round must be done before a selection: ${list} ${verb} not done yet. To allow it, change the selection rule in ${PLANNING_SETTINGS_PLACE}.`,
    };
  }
  return {
    state: 'warn',
    pending,
    message: `${list} ${verb} not done yet. Confirm to propose the selection anyway.`,
  };
}

/* ------------------------------------------------------------------------------------------------
 * Candidate reminders (the daily sweep, 01:00 IST)
 * ---------------------------------------------------------------------------------------------- */

/** Interviews a candidate is reminded of: booked, not yet held. */
export const REMINDABLE_INTERVIEW_STATUSES: readonly string[] = BOOKED_INTERVIEW_STATUSES;

export interface CandidateReminderInterview extends PlanningInterview {
  candidateInvite?: string | null;
  candidateRemindersSent?: string[] | null;
}

export interface DueCandidateReminder {
  /** "<days before>:<YYYY-MM-DD>" — stored in `candidateRemindersSent` once sent. */
  key: string;
  daysBefore: number;
  /** The interview's date in India. */
  interviewDate: string;
}

export const candidateReminderKey = (daysBefore: number, interviewDate: string) => `${daysBefore}:${interviewDate}`;

/**
 * The reminder due today for an interview, or null.
 *
 * Due on its day only: `reminderDays` counts India calendar days before the interview's date (0 the
 * day itself — the sweep runs at 01:00 IST, so it is waiting in the morning; 1 the day before). A
 * sweep that did not run that day does not send it late, and an interview booked after a reminder's
 * day gets no reminder for it — the invitation has just told them. The key carries the interview's
 * date, so a rescheduled interview is reminded afresh and nothing is sent twice for one date.
 *
 * Not for an interview the scheduler chose not to email the candidate about (`candidateInvite`
 * 'none'), a cancelled, held or deleted one, or one already started. Whether the candidate has an
 * email address is the caller's to check.
 */
export function dueCandidateReminder(
  interview: CandidateReminderInterview,
  options: { reminderDays: readonly number[]; now: Date | number },
): DueCandidateReminder | null {
  if (interview.isDeleted === true || interview.candidateInvite === 'none') return null;
  if (!REMINDABLE_INTERVIEW_STATUSES.includes(interview.status || '')) return null;
  const start = interviewStartMs(interview.scheduledAt);
  const now = typeof options.now === 'number' ? options.now : options.now.getTime();
  if (start === null || start <= now) return null;
  const interviewDate = istDateOf(start);
  const daysBefore = calendarDaysBetween(istDateOf(now), interviewDate);
  if (!Number.isInteger(daysBefore) || daysBefore < 0) return null;
  if (!options.reminderDays.some(day => Number(day) === daysBefore)) return null;
  const key = candidateReminderKey(daysBefore, interviewDate);
  if ((interview.candidateRemindersSent || []).includes(key)) return null;
  return { key, daysBefore, interviewDate };
}

/** "today", "tomorrow", "in 3 days". */
export function reminderDayWords(daysBefore: number): string {
  if (daysBefore <= 0) return 'today';
  if (daysBefore === 1) return 'tomorrow';
  return `in ${daysBefore} days`;
}

/** The reminder's subject line, in the candidate email's tokens (the date is added after it). */
export const INTERVIEW_REMINDER_SUBJECT = 'Interview reminder — {designation}, {company}';

/** The reminder's opening paragraph, in the candidate email's tokens; **bold** marks bold. */
export function interviewReminderIntro(daysBefore: number): string {
  return `A reminder that your interview for the position of **{designation}** at {company} is ${reminderDayWords(daysBefore)}. The details are below; we look forward to speaking with you.`;
}

/**
 * The designed invitation (src/lib/hr-interview-email.ts, rendered as an invitation with the
 * reminder's subject and intro) re-labelled as a reminder: the badge and the line under the headline.
 */
export function asInterviewReminderEmail<T extends { subject: string; html: string; text: string }>(rendered: T): T {
  const relabel = (value: string) =>
    value.replace('INTERVIEW SCHEDULED', 'INTERVIEW REMINDER').replace('Interview invitation · ', 'Interview reminder · ');
  return { ...rendered, html: relabel(rendered.html), text: relabel(rendered.text) };
}

/* ------------------------------------------------------------------------------------------------
 * Feedback reminders (the daily sweep)
 * ---------------------------------------------------------------------------------------------- */

/** Interviews whose panel can still owe feedback. */
export const FEEDBACK_REMINDER_STATUSES: readonly string[] = ['SCHEDULED', 'RESCHEDULED', 'FEEDBACK_PENDING'];

/**
 * Interviews that ended longer ago than this are not chased: switching reminders on must not page
 * the panel about every interview from last year that nobody closed.
 */
export const FEEDBACK_REMINDER_MAX_AGE_DAYS = 14;

export interface FeedbackReminderInterview extends PlanningInterview {
  feedbackRemindedIds?: string[] | null;
}

/** HR Settings › Interviews › "Feedback reminder after (hours)": 0 to 720, else 24. */
export function feedbackReminderHoursOf(value: unknown): number {
  const hours = Number(value);
  return Number.isFinite(hours) && hours >= 0 && hours <= 720 ? hours : 24;
}

/** Whether the interview is in the window when missing feedback is chased (worth reading its feedback). */
export function feedbackReminderWindowOpen(
  interview: FeedbackReminderInterview,
  options: { reminderHours: number; now: Date | number; maxAgeDays?: number },
): boolean {
  if (interview.isDeleted === true || !FEEDBACK_REMINDER_STATUSES.includes(interview.status || '')) return false;
  const span = interviewWindowMs(interview);
  if (!span) return false;
  const now = typeof options.now === 'number' ? options.now : options.now.getTime();
  const maxAge = (options.maxAgeDays ?? FEEDBACK_REMINDER_MAX_AGE_DAYS) * DAY_MS;
  return now >= span.end + feedbackReminderHoursOf(options.reminderHours) * HOUR_MS && now - span.end <= maxAge;
}

/**
 * The panel members to remind about missing feedback: on the panel, nothing submitted, not reminded
 * before (each member once per interview, `feedbackRemindedIds`).
 */
export function dueFeedbackReminders(
  interview: FeedbackReminderInterview,
  options: { submittedBy: Iterable<string>; reminderHours: number; now: Date | number; maxAgeDays?: number },
): string[] {
  if (!feedbackReminderWindowOpen(interview, options)) return [];
  const done = new Set(options.submittedBy);
  const reminded = new Set(interview.feedbackRemindedIds || []);
  return Array.from(new Set(interview.interviewerIds || [])).filter(userId => userId && !done.has(userId) && !reminded.has(userId));
}

/** Who has submitted feedback, by interview. Superseded revisions still count: their author submitted. */
export function submittedFeedbackByInterview(
  feedback: ReadonlyArray<{ interviewId?: string | null; interviewerId?: string | null; submitted?: boolean | null }>,
): Map<string, Set<string>> {
  const byInterview = new Map<string, Set<string>>();
  for (const row of feedback) {
    if (row.submitted !== true || !row.interviewId || !row.interviewerId) continue;
    const set = byInterview.get(row.interviewId) ?? new Set<string>();
    set.add(row.interviewerId);
    byInterview.set(row.interviewId, set);
  }
  return byInterview;
}

/* ------------------------------------------------------------------------------------------------
 * The settings section
 * ---------------------------------------------------------------------------------------------- */

/** Reminder days offered as chips. */
export const CANDIDATE_REMINDER_DAY_CHOICES: readonly number[] = [0, 1, 2, 3, 5, 7];

/** 0 "Morning of the day", 1 "Day before", 2 "2 days before". */
export function candidateReminderDayLabel(days: number): string {
  if (days === 0) return 'Morning of the day';
  if (days === 1) return 'Day before';
  return `${days} days before`;
}

/** The rounds the plan may use: the shipped rounds in their order, then any other round in use. */
export function roundPlanChoices(roundsInUse: readonly string[], allRounds: readonly string[]): InterviewRound[] {
  return Array.from(new Set([...allRounds, ...roundsInUse].filter(round => typeof round === 'string' && round.trim()))) as InterviewRound[];
}

/** The list with one item moved by `delta` places; unchanged when the move would leave the list. */
export function moveInList<T>(list: readonly T[], index: number, delta: number): T[] {
  const target = index + delta;
  if (index < 0 || index >= list.length || target < 0 || target >= list.length) return [...list];
  const next = [...list];
  const [item] = next.splice(index, 1);
  next.splice(target, 0, item);
  return next;
}
