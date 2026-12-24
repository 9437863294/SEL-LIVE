import 'server-only';

import { FieldValue } from 'firebase-admin/firestore';
import { ACTIVITY_MODULES } from '@/lib/activity-modules';
import { getCompanyProfile } from '@/lib/company-profile-server';
import { formatCompanyAddress, type CompanyProfile } from '@/lib/company-profile';
import { loadEmailLogo, mailAttachmentOf, publicEmailBase, type InlineEmailImage } from '@/lib/email-inline-images';
import { recordHrActivity } from '@/lib/hr-activity-server';
import { renderInterviewEmail, sanitizeInterviewEmailSettings } from '@/lib/hr-interview-email';
import {
  asInterviewReminderEmail,
  dueCandidateReminder,
  dueFeedbackReminders,
  feedbackReminderHoursOf,
  feedbackReminderWindowOpen,
  interviewReminderIntro,
  istShortDay,
  istClock,
  interviewStartMs,
  submittedFeedbackByInterview,
  FEEDBACK_REMINDER_STATUSES,
  INTERVIEW_REMINDER_SUBJECT,
  type DueCandidateReminder,
} from '@/lib/hr-interview-planning';
import {
  HR_COLLECTIONS,
  candidateAttendanceOf,
  interviewHasVenue,
  interviewHasVideo,
  interviewMeetingMode,
  interviewMeetingSlot,
  type Candidate,
  type Interview,
} from '@/lib/hr-requirement';
import { sendEmail } from '@/lib/mail';
import { dispatchNotificationServer } from '@/lib/notifications-server';
import { safeMapUrl } from '@/lib/office-hub-guests';
import { loadHrServerSettings, type HrAdminDb, type HrServerSettings } from '@/lib/hr-settings-server';

/**
 * Interview reminders (HR Settings › AI & automation › Interview & selection planning), sent by the
 * daily sweep (/api/hr/sla, Cloud Scheduler at 01:00 IST):
 *
 *   - **Candidate reminders** (`planning.candidateReminders`): the candidate is emailed on each of
 *     `planning.candidateReminderDays` before a scheduled interview — the designed interview email
 *     (src/lib/hr-interview-email.ts) as a reminder, with the venue and map for an office interview and
 *     the meeting link only when the scheduler chose to send it. Never when the scheduler chose
 *     "Don't email". Each one is recorded in `candidateRemindersSent` ("<days>:<date>").
 *   - **Feedback reminders** (`planning.feedbackReminders`, and Notifications › interview feedback
 *     pending): `interviews.feedbackReminderHours` after an interview ends, each panel member with no
 *     feedback submitted gets an in-app notification pointing at My Interviews — once
 *     (`feedbackRemindedIds`).
 *
 * The decisions are in src/lib/hr-interview-planning.ts (tested). Settings are read per organisation.
 * Never throws: a failure on one interview is logged and the rest go on.
 */

const SWEEP_ACTOR = { userId: 'system', userName: 'System — interview reminders' } as const;

type InterviewRow = Interview & { isDeleted?: boolean };

/** "Remote · Google Meet", "At office · in person" — the candidate email's MODE line (as the invitation's). */
function modeLabelFor(interview: Pick<Interview, 'mode' | 'candidateAttendance'>, meetingUrl: string | null): string {
  if (interview.mode === 'Telephonic') return 'Remote · by phone';
  const video = meetingUrl && /meet\.google\.com/i.test(meetingUrl) ? 'Google Meet' : 'video call';
  if (candidateAttendanceOf(interview) === 'remote') return `Remote · ${video}`;
  return interviewMeetingMode(interview.mode) === 'Hybrid' ? 'At office · part of the panel joins online' : 'At office · in person';
}

/**
 * What the candidate is told, the way their invitation decided it: the link only when the scheduler
 * chose "with the link" (an interview scheduled before that question existed: when they join
 * remotely), the venue when they come to the office.
 */
function candidateGets(interview: InterviewRow): { meetingUrl: string | null; venue: string | null; mapUrl: string | null } {
  const remote = candidateAttendanceOf(interview) === 'remote';
  const invite = interview.candidateInvite ?? (remote ? 'link' : 'details');
  const link = (interview.meetingLink || '').trim();
  const meetingUrl = invite === 'link' && interviewHasVideo(interview.mode) && /^https?:\/\/\S+$/i.test(link) ? link : null;
  const place = interviewHasVenue(interview.mode) ? (interview.location || '').trim() : '';
  const venue = place && !(remote && meetingUrl) ? place : null;
  return { meetingUrl, venue, mapUrl: venue ? safeMapUrl(interview.locationMapUrl) : null };
}

interface SweepContext {
  db: HrAdminDb;
  baseUrl: string;
  now: number;
  settingsFor: (organizationId: string) => Promise<HrServerSettings>;
  company: () => Promise<{ profile: CompanyProfile | null; logo: { image: InlineEmailImage | null; src: string } }>;
}

/** Emails one due candidate reminder; true when it went. Records the outcome either way. */
async function sendCandidateReminder(
  context: SweepContext,
  interview: InterviewRow,
  due: DueCandidateReminder,
  settings: HrServerSettings,
): Promise<boolean> {
  const { db } = context;
  const organizationId = interview.organizationId || 'default';
  const candidateSnapshot = interview.candidateId ? await db.collection(HR_COLLECTIONS.candidates).doc(interview.candidateId).get() : null;
  const candidate = candidateSnapshot?.exists ? (candidateSnapshot.data() as Candidate) : null;
  const to = String(candidate?.email || '').trim();
  // No address: nothing to send. Not recorded as sent, and not worth an activity line every day.
  if (!to || !to.includes('@')) return false;

  const slot = interviewMeetingSlot(interview.scheduledAt, interview.durationMinutes);
  if (!slot) return false;
  const emailSettings = sanitizeInterviewEmailSettings(settings.raw.interviews?.email);
  const { profile, logo } = await context.company();
  const gets = candidateGets(interview);
  const rendered = renderInterviewEmail(
    {
      kind: 'invitation',
      candidateName: (candidate?.name || interview.candidateName || 'Candidate').trim(),
      designation: interview.designation || '',
      round: interview.round,
      modeLabel: modeLabelFor(interview, gets.meetingUrl),
      panel: interview.interviewerNames || [],
      requirementRef: interview.requirementNumber || '',
      interviewRef: interview.interviewNumber || '',
      date: slot.date,
      startTime: slot.startTime,
      endTime: slot.endTime,
      timeZone: 'Asia/Kolkata',
      meetingUrl: gets.meetingUrl,
      venue: gets.venue,
      mapUrl: gets.mapUrl,
      reason: null,
      company: {
        name: profile?.legalName || 'HR',
        tagline: profile?.tagline || '',
        address: profile ? formatCompanyAddress(profile) : '',
        logoUrl: logo.src,
      },
      headerImageUrl: emailSettings.headerImageUrl || null,
    },
    { ...emailSettings, subject: INTERVIEW_REMINDER_SUBJECT, intro: interviewReminderIntro(due.daysBefore) },
  );
  const email = asInterviewReminderEmail(rendered);

  const result = (await sendEmail({
    to,
    subject: email.subject,
    html: email.html,
    text: email.text,
    ...(emailSettings.replyTo ? { replyTo: emailSettings.replyTo } : {}),
    ...(logo.image ? { attachments: [mailAttachmentOf(logo.image)] } : {}),
  }).catch(error => ({ success: false, error: error instanceof Error ? error.message : String(error) }))) as { success: boolean; error?: string };

  const when = `${interview.round} on ${slot.date} at ${slot.startTime}`;
  if (!result.success) {
    await recordHrActivity(db, {
      organizationId,
      actor: SWEEP_ACTOR,
      entityType: 'interview',
      entityId: interview.id,
      requirementId: interview.requirementId || null,
      recordRef: interview.interviewNumber || null,
      action: 'Interview reminder failed',
      summary: `The reminder to ${interview.candidateName} for the ${when} could not be emailed`,
      remarks: result.error || 'The email could not be sent.',
    }).catch(() => undefined);
    return false;
  }

  await db.collection(HR_COLLECTIONS.interviews).doc(interview.id).update({ candidateRemindersSent: FieldValue.arrayUnion(due.key) });
  await recordHrActivity(db, {
    organizationId,
    actor: SWEEP_ACTOR,
    entityType: 'interview',
    entityId: interview.id,
    requirementId: interview.requirementId || null,
    recordRef: interview.interviewNumber || null,
    action: 'Interview reminder sent',
    summary: `Reminder emailed to ${interview.candidateName} for the ${when}`,
    newValue: { reminder: due.key, to },
  }).catch(() => undefined);
  return true;
}

/** Notifies the panel members whose feedback is missing; returns how many were notified. */
async function sendFeedbackReminders(context: SweepContext, interview: InterviewRow, settings: HrServerSettings): Promise<number> {
  const { db, now } = context;
  const reminderHours = feedbackReminderHoursOf(settings.raw.interviews?.feedbackReminderHours);
  if (!feedbackReminderWindowOpen(interview, { reminderHours, now })) return 0;

  const feedbackSnapshot = await db.collection(HR_COLLECTIONS.interviewFeedback).where('interviewId', '==', interview.id).get();
  const submitted = submittedFeedbackByInterview(feedbackSnapshot.docs.map(entry => entry.data())).get(interview.id) ?? new Set<string>();
  const due = dueFeedbackReminders(interview, { submittedBy: submitted, reminderHours, now });
  if (!due.length) return 0;

  const start = interviewStartMs(interview.scheduledAt);
  const when = start === null ? interview.scheduledAt : `${istShortDay(start)}, ${istClock(start)}`;
  const delivered = await dispatchNotificationServer(
    { userIds: due },
    {
      type: 'record_assigned',
      module: ACTIVITY_MODULES.HR_RECRUITMENT,
      title: `Feedback pending: ${interview.candidateName}`,
      body: `${interview.round} on ${when}${interview.designation ? ` for ${interview.designation}` : ''} — please submit your interview feedback.`,
      link: '/hr/interviews/my',
      itemId: interview.id,
      itemRef: interview.interviewNumber,
      severity: 'WARNING',
      organizationId: interview.organizationId || 'default',
    },
  );
  // Not delivered (the dispatcher failed): left for the next sweep rather than marked as reminded.
  if (!delivered) return 0;

  await db.collection(HR_COLLECTIONS.interviews).doc(interview.id).update({ feedbackRemindedIds: FieldValue.arrayUnion(...due) });
  const names = due.map(userId => interview.interviewerNames?.[(interview.interviewerIds || []).indexOf(userId)] || 'Interviewer');
  await recordHrActivity(db, {
    organizationId: interview.organizationId || 'default',
    actor: SWEEP_ACTOR,
    entityType: 'interview',
    entityId: interview.id,
    requirementId: interview.requirementId || null,
    recordRef: interview.interviewNumber || null,
    action: 'Feedback reminder sent',
    summary: `${names.join(', ')} reminded to submit feedback on ${interview.candidateName} (${interview.round})`,
    newValue: { reminded: due },
  }).catch(() => undefined);
  return due.length;
}

/**
 * The daily sweep's part (/api/hr/sla): candidate reminders before interviews and feedback reminders
 * to panel members after them. Never throws.
 */
export async function sendDueInterviewReminders(
  db: HrAdminDb,
  input: { baseUrl: string; now?: Date },
): Promise<{ candidateReminders: number; feedbackReminders: number }> {
  let candidateReminders = 0;
  let feedbackReminders = 0;
  const now = (input.now ?? new Date()).getTime();

  const settingsCache = new Map<string, Promise<HrServerSettings>>();
  let companyLoad: ReturnType<SweepContext['company']> | null = null;
  const context: SweepContext = {
    db,
    baseUrl: input.baseUrl,
    now,
    settingsFor: organizationId => {
      let cached = settingsCache.get(organizationId);
      if (!cached) {
        cached = loadHrServerSettings(db, organizationId);
        settingsCache.set(organizationId, cached);
      }
      return cached;
    },
    // Read once, and only when a reminder is actually due.
    company: () => {
      companyLoad ??= (async () => {
        const profile = await getCompanyProfile().catch(() => null);
        const publicBase = publicEmailBase();
        const logo = await loadEmailLogo(profile?.logoUrl, { bases: [publicBase, input.baseUrl], publicBase }).catch(() => ({
          image: null,
          src: `${publicBase}/logo.png`,
        }));
        return { profile, logo };
      })();
      return companyLoad;
    },
  };

  let rows: InterviewRow[] = [];
  try {
    const snapshot = await db.collection(HR_COLLECTIONS.interviews).where('status', 'in', [...FEEDBACK_REMINDER_STATUSES]).get();
    rows = snapshot.docs.map(entry => ({ ...(entry.data() as Omit<InterviewRow, 'id'>), id: entry.id }));
  } catch (error) {
    console.error('[hr interview reminders] interviews could not be read', error);
    return { candidateReminders, feedbackReminders };
  }

  for (const interview of rows) {
    if (interview.isDeleted === true) continue;
    try {
      const settings = await context.settingsFor(interview.organizationId || 'default');
      const planning = settings.planning;

      if (planning.candidateReminders && planning.candidateReminderDays.length) {
        const due = dueCandidateReminder(interview, { reminderDays: planning.candidateReminderDays, now });
        if (due && (await sendCandidateReminder(context, interview, due, settings))) candidateReminders += 1;
      }

      if (planning.feedbackReminders && settings.notifications.interviewFeedbackPending !== false) {
        feedbackReminders += await sendFeedbackReminders(context, interview, settings);
      }
    } catch (error) {
      console.error(`[hr interview reminders] interview ${interview.id} skipped`, error);
    }
  }

  return { candidateReminders, feedbackReminders };
}
