'use client';

import { doc, getDoc } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import {
  interviewHasVenue,
  interviewHasVideo,
  interviewMeetingMode,
  interviewMeetingSlot,
  type HrSettings,
  type Interview,
} from '@/lib/hr-requirement';
import type { OfficeHubPerson } from '@/lib/office-hub-model';

/**
 * An HR interview as an Office Hub meeting.
 *
 * Scheduling an interview raises a meeting in Office Hub — in person with its venue, online with a
 * Google Meet link Office Hub creates, or hybrid with both — with the panel as participants and the
 * candidate as an outside guest, so the panel gets Office Hub's invitation, reminders and calendar,
 * and the candidate gets the invitation and the link by email (Google Calendar's, or Office Hub's own
 * for a meeting with no Google event). Rescheduling and cancelling the interview move and cancel the
 * meeting the same way.
 *
 * Office Hub stays the one place that writes meetings: this module calls its service rather than
 * writing meeting documents itself. It is loaded on demand, so HR's screens do not carry Office Hub
 * until somebody schedules. Nothing here throws: the interview is the record that matters, and a
 * meeting that could not be raised comes back as a warning for the scheduler, never as a failed
 * interview.
 */

export interface InterviewMeetingActor {
  userId: string;
  userName: string;
  userEmail?: string | null;
  organizationId: string;
}

export interface InterviewMeetingOutcome {
  meetingId: string | null;
  /** The interview's link afterwards: the Meet link Office Hub created, else the one typed. */
  meetingLink: string;
  warnings: string[];
  /** Set when the meeting could not be raised or changed. */
  error: string | null;
}

/** The panel as Office Hub people, read from `users` — Office Hub's own directory needs its grants. */
async function panelPeople(userIds: string[]): Promise<OfficeHubPerson[]> {
  const unique = Array.from(new Set(userIds.filter(Boolean)));
  const rows = await Promise.all(
    unique.map(async userId => {
      try {
        const snapshot = await getDoc(doc(db, 'users', userId));
        const data = (snapshot.exists() ? snapshot.data() : {}) as {
          name?: string;
          email?: string;
          designation?: string;
          departmentId?: string;
          department?: string;
          employeeId?: string;
          photoURL?: string;
        };
        return {
          userId,
          name: data.name || data.email || 'Interviewer',
          email: data.email || null,
          designation: data.designation || null,
          departmentId: data.departmentId || null,
          departmentName: data.department || null,
          employeeId: data.employeeId || null,
          photoURL: data.photoURL || null,
        } satisfies OfficeHubPerson;
      } catch {
        return { userId, name: 'Interviewer' } satisfies OfficeHubPerson;
      }
    }),
  );
  return rows;
}

/** Office Hub's words for a refusal, made into the step HR can take. */
function explain(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error || 'Something went wrong.');
  if (/permission|insufficient/i.test(message)) {
    return 'Office Hub refused it. Scheduling interviews needs the updated security rules published, or an Office Hub › Meetings › Create grant.';
  }
  return message;
}

const timeZone = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Kolkata';
  } catch {
    return 'Asia/Kolkata';
  }
};

/** Raises the Office Hub meeting for a newly scheduled interview. */
export async function createInterviewMeeting(
  interview: Pick<
    Interview,
    'id' | 'interviewNumber' | 'candidateName' | 'designation' | 'requirementNumber' | 'round' | 'mode' | 'scheduledAt' | 'durationMinutes' | 'location' | 'meetingLink' | 'interviewerIds'
  >,
  settings: Pick<HrSettings, 'interviews'>,
  actor: InterviewMeetingActor,
  options: { candidateEmail?: string | null } = {},
): Promise<InterviewMeetingOutcome> {
  const config = settings.interviews.officeHub;
  const typedLink = (interview.meetingLink || '').trim();
  const slot = interviewMeetingSlot(interview.scheduledAt, interview.durationMinutes);
  if (!slot) {
    return { meetingId: null, meetingLink: typedLink, warnings: [], error: 'The interview time could not be read, so no Office Hub meeting was raised.' };
  }

  const mode = interviewMeetingMode(interview.mode);
  const video = interviewHasVideo(interview.mode);
  // A typed link is left exactly as typed ("Other"); with none, Office Hub makes a Google Meet.
  const onlinePlatform = mode === 'Offline' ? null : typedLink || !video || !config.createMeetLink ? 'Other' : 'Google Meet';
  const candidateEmail = (options.candidateEmail || '').trim();

  try {
    const [{ createMeeting, getMeeting }, people] = await Promise.all([
      import('@/lib/office-hub-service'),
      panelPeople([actor.userId, ...interview.interviewerIds]),
    ]);

    const result = await createMeeting(
      { userId: actor.userId, userName: actor.userName, userEmail: actor.userEmail ?? null, organizationId: actor.organizationId },
      {
        title: `Interview: ${interview.candidateName} — ${interview.round}`,
        meetingType: config.meetingType || 'Interview',
        description: [
          `Candidate: ${interview.candidateName}`,
          interview.designation ? `Position: ${interview.designation}` : '',
          interview.requirementNumber ? `Requirement: ${interview.requirementNumber}` : '',
          `Round: ${interview.round} · ${interview.mode}`,
          `Interview: ${interview.interviewNumber} (HR & Recruitment)`,
        ]
          .filter(Boolean)
          .join('\n'),
        priority: 'Medium',
        status: 'Scheduled',
        date: slot.date,
        startTime: slot.startTime,
        endTime: slot.endTime,
        timeZone: timeZone(),
        mode,
        onlinePlatform,
        meetingUrl: typedLink || null,
        location: interviewHasVenue(interview.mode) ? (interview.location || '').trim() || null : null,
        organizerId: actor.userId,
        organizerName: actor.userName,
        selection: { userIds: interview.interviewerIds, teamIds: [], departmentIds: [] },
        reminderOffsets: (config.reminderOffsets || []).filter(minutes => Number(minutes) > 0),
        tags: ['HR Interview'],
        emailInvitations: config.emailInvitations,
        joinAccess: mode === 'Offline' ? null : config.joinAccess,
        externalGuests: config.inviteCandidate && candidateEmail ? [{ name: interview.candidateName, email: candidateEmail }] : [],
        hrInterviewId: interview.id,
        hrInterviewRef: interview.interviewNumber,
      },
      { directory: { people, departments: [], projects: [], teams: [] }, settings: null },
    );

    const meeting = await getMeeting(result.meetingId).catch(() => null);
    const meetingLink = (meeting?.googleMeetUrl || meeting?.meetingUrl || typedLink || '').trim();
    const warnings = [...result.warnings];
    if (config.inviteCandidate && !candidateEmail) warnings.push('The candidate has no email address, so they were not invited.');
    return { meetingId: result.meetingId, meetingLink, warnings, error: null };
  } catch (error) {
    return { meetingId: null, meetingLink: typedLink, warnings: [], error: explain(error) };
  }
}

/** Moves the interview's meeting to its new time, and tells the candidate when Google does not. */
export async function rescheduleInterviewMeeting(
  meetingId: string,
  input: { scheduledAt: string; durationMinutes?: number; reason?: string | null },
  actor: InterviewMeetingActor,
): Promise<{ warnings: string[]; error: string | null; meetingLink: string | null }> {
  const slot = interviewMeetingSlot(input.scheduledAt, input.durationMinutes);
  if (!slot) return { warnings: [], error: 'The new time could not be read, so the Office Hub meeting was not moved.', meetingLink: null };
  try {
    const [{ updateMeeting, getMeeting }, { requestMeetingGuestUpdate }] = await Promise.all([
      import('@/lib/office-hub-service'),
      import('@/lib/office-hub-email-client'),
    ]);
    const outcome = await updateMeeting(
      { userId: actor.userId, userName: actor.userName, userEmail: actor.userEmail ?? null, organizationId: actor.organizationId },
      meetingId,
      { date: slot.date, startTime: slot.startTime, endTime: slot.endTime },
      { reason: input.reason ?? null, directory: { people: [], departments: [], projects: [], teams: [] } },
    );
    const guests = await requestMeetingGuestUpdate(meetingId, 'changed', input.reason);
    const meeting = await getMeeting(meetingId).catch(() => null);
    return {
      warnings: [...outcome.warnings, ...guests.warnings],
      error: null,
      meetingLink: meeting ? (meeting.googleMeetUrl || meeting.meetingUrl || '').trim() || null : null,
    };
  } catch (error) {
    return { warnings: [], error: explain(error), meetingLink: null };
  }
}

/** Cancels the interview's meeting; the candidate is told first, while the meeting can still be acted on. */
export async function cancelInterviewMeeting(
  meetingId: string,
  reason: string,
  actor: InterviewMeetingActor,
): Promise<{ warnings: string[]; error: string | null }> {
  try {
    const [{ cancelMeeting }, { requestMeetingGuestUpdate }] = await Promise.all([
      import('@/lib/office-hub-service'),
      import('@/lib/office-hub-email-client'),
    ]);
    const guests = await requestMeetingGuestUpdate(meetingId, 'cancelled', reason);
    const outcome = await cancelMeeting(
      { userId: actor.userId, userName: actor.userName, userEmail: actor.userEmail ?? null, organizationId: actor.organizationId },
      meetingId,
      { reason },
    );
    return { warnings: [...guests.warnings, ...outcome.warnings], error: null };
  } catch (error) {
    return { warnings: [], error: explain(error) };
  }
}
