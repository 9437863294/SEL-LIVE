'use client';

import {
  CANDIDATE_INVITE_LABELS,
  INTERVIEW_ATTENDANCE_LABELS,
  INTERVIEW_MODE_LABELS,
  defaultCandidateInvite,
  interviewHasVenue,
  interviewHasVideo,
  interviewMeetingMode,
  interviewMeetingSlot,
  interviewerAttendance,
  type CandidateInviteChoice,
  type HrInterviewOfficeHubSettings,
  type HrSettings,
  type Interview,
  type InterviewAttendance,
  type InterviewMode,
} from '@/lib/hr-requirement';
import type { MeetingGuest, OfficeHubPerson, ParticipantJoinMode } from '@/lib/office-hub-model';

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
 * writing meeting documents itself. Office Hub's service is imported on demand, so HR's screens do
 * not carry it until somebody schedules. Nothing here throws: the interview is the record that
 * matters, and a meeting that could not be raised comes back as a warning for the scheduler, never
 * as a failed interview.
 *
 * Who sits where: on a hybrid interview the candidate and each panel member are at the office or
 * remote, and the candidate is emailed with the meeting link, without it, or not at all, as the
 * scheduler answered. A candidate told "without the link" goes to Office Hub as a guest with
 * `withLink: false`, which keeps them off the Google Calendar event — Google's invitation would carry
 * the Meet link.
 *
 * The decisions are the pure functions below (tested in tests/hr-interview-meeting.test.mjs);
 * Firebase and Office Hub are imported only when a meeting is actually raised.
 */

const VALID_ATTENDANCE: readonly InterviewAttendance[] = ['office', 'remote'];
const VALID_INVITES: readonly CandidateInviteChoice[] = ['link', 'details', 'none'];

/** Where everyone sits and what the candidate is told, settled for one interview. */
export interface InterviewSeating {
  candidateAttendance: InterviewAttendance;
  /** One entry per interviewer, nobody else. */
  panelAttendance: Record<string, InterviewAttendance>;
  candidateInvite: CandidateInviteChoice;
}

/**
 * Settles where the candidate and each interviewer sit, and what the candidate is emailed, from the
 * schedule form's answers and HR Settings › Interviews › Office Hub meetings.
 *
 * - The mode decides for an interview that is not hybrid: everyone at the office for an in-person
 *   or walk-in interview, everyone remote for a video or phone one — a stray answer cannot put a
 *   "remote" interviewer on an interview that has no link.
 * - On a hybrid interview each answer stands; one not given takes the settings' default.
 * - The candidate's email follows the form's answer, else the settings' default (none when the
 *   default is "ask every time" and nobody answered). There is no link to send without video, so
 *   "with the link" becomes "without".
 */
export function resolveInterviewSeating(
  input: {
    mode: InterviewMode | string;
    interviewerIds: readonly string[];
    candidateAttendance?: InterviewAttendance | null;
    panelAttendance?: Record<string, InterviewAttendance> | null;
    candidateInvite?: CandidateInviteChoice | null;
  },
  config: Pick<HrInterviewOfficeHubSettings, 'inviteCandidate' | 'candidateLinkDefault' | 'defaultCandidateAttendance' | 'defaultPanelAttendance'>,
): InterviewSeating {
  const meetingMode = interviewMeetingMode(input.mode);
  const hybrid = meetingMode === 'Hybrid';
  const fixed: InterviewAttendance | null = hybrid ? null : meetingMode === 'Online' ? 'remote' : 'office';
  const valid = (value: unknown): value is InterviewAttendance => VALID_ATTENDANCE.includes(value as InterviewAttendance);

  const candidateAttendance: InterviewAttendance =
    fixed ?? (valid(input.candidateAttendance) ? input.candidateAttendance : config.defaultCandidateAttendance === 'remote' ? 'remote' : 'office');

  const panelAttendance: Record<string, InterviewAttendance> = {};
  for (const userId of input.interviewerIds) {
    if (!userId) continue;
    const answer = input.panelAttendance?.[userId];
    panelAttendance[userId] =
      fixed ?? (valid(answer) ? answer : config.defaultPanelAttendance === 'remote' ? 'remote' : 'office');
  }

  const hasVideo = interviewHasVideo(input.mode);
  let candidateInvite: CandidateInviteChoice =
    (VALID_INVITES.includes(input.candidateInvite as CandidateInviteChoice) ? input.candidateInvite : null) ??
    defaultCandidateInvite({
      candidate: candidateAttendance,
      hasVideo,
      inviteCandidate: config.inviteCandidate,
      linkDefault: config.candidateLinkDefault,
    }) ??
    'none';
  if (candidateInvite === 'link' && !hasVideo) candidateInvite = 'details';

  return { candidateAttendance, panelAttendance, candidateInvite };
}

/**
 * The candidate as the meeting's outside guest: with the link, told the details only (kept off the
 * Google event), or not on the meeting at all. Nobody without an email address.
 */
export function interviewCandidateGuests(
  choice: CandidateInviteChoice,
  candidate: { name: string; email?: string | null },
): MeetingGuest[] {
  const email = (candidate.email || '').trim();
  if (choice === 'none' || !email) return [];
  const name = (candidate.name || '').trim() || email;
  return choice === 'details' ? [{ name, email, withLink: false }] : [{ name, email }];
}

/** Where each interviewer sits, as Office Hub's join modes. Only the panel; the organizer is left unsaid. */
export function interviewJoinModes(interview: {
  mode: InterviewMode | string;
  interviewerIds: readonly string[];
  panelAttendance?: Record<string, InterviewAttendance> | null;
}): Record<string, ParticipantJoinMode> {
  const modes: Record<string, ParticipantJoinMode> = {};
  for (const userId of interview.interviewerIds) {
    if (!userId) continue;
    modes[userId] = interviewerAttendance(interview, userId) === 'remote' ? 'remote' : 'in-person';
  }
  return modes;
}

/**
 * The title the candidate's email carries, from HR Settings' template. Tokens: {designation}
 * {round} {candidate} {requirement}; a blank template, or one that fills to nothing, falls back to
 * "Interview for <designation> — <round>".
 */
export function interviewGuestTitle(
  template: string | null | undefined,
  facts: { designation?: string | null; round: string; candidateName?: string | null; requirementNumber?: string | null },
): string {
  const values: Record<string, string> = {
    designation: (facts.designation || '').trim() || 'the position',
    round: (facts.round || '').trim(),
    candidate: (facts.candidateName || '').trim(),
    requirement: (facts.requirementNumber || '').trim(),
  };
  const fallback = `Interview for ${values.designation} — ${values.round}`;
  const filled = (template || '')
    .replace(/\{(designation|round|candidate|requirement)\}/g, (_match, key: string) => values[key] ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    // A token that filled to nothing can leave a separator hanging at either end.
    .replace(/^(\s|—|–|-|·|,|:)+/, '')
    .replace(/(\s|—|–|-|·|,|:)+$/, '');
  return filled || fallback;
}

/** The meeting's description: the candidate, the position, the panel and where each sits. */
export function interviewMeetingDescription(
  interview: Pick<Interview, 'candidateName' | 'designation' | 'requirementNumber' | 'round' | 'mode' | 'interviewNumber' | 'interviewerIds'> & {
    panelAttendance?: Record<string, InterviewAttendance> | null;
  },
  seating: Pick<InterviewSeating, 'candidateAttendance' | 'candidateInvite'>,
  panelNames: Record<string, string>,
): string {
  const hybrid = interviewMeetingMode(interview.mode) === 'Hybrid';
  const where = (place: InterviewAttendance) => INTERVIEW_ATTENDANCE_LABELS[place].toLowerCase();
  const panel = interview.interviewerIds
    .filter(Boolean)
    .map(userId => {
      const name = panelNames[userId] || 'Interviewer';
      return hybrid ? `${name} (${where(interviewerAttendance(interview, userId))})` : name;
    });
  const modeLabel = INTERVIEW_MODE_LABELS[interview.mode as InterviewMode] || String(interview.mode);
  return [
    `Candidate: ${interview.candidateName}${hybrid ? ` (${where(seating.candidateAttendance)})` : ''}`,
    interview.designation ? `Position: ${interview.designation}` : '',
    interview.requirementNumber ? `Requirement: ${interview.requirementNumber}` : '',
    `Round: ${interview.round} · ${modeLabel}`,
    panel.length ? `Panel: ${panel.join(', ')}` : '',
    `Candidate email: ${CANDIDATE_INVITE_LABELS[seating.candidateInvite].toLowerCase()}`,
    `Interview: ${interview.interviewNumber} (HR & Recruitment)`,
  ]
    .filter(Boolean)
    .join('\n');
}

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
  const [{ doc, getDoc }, { db }] = await Promise.all([import('firebase/firestore'), import('@/lib/firebase')]);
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
    | 'id'
    | 'interviewNumber'
    | 'candidateName'
    | 'designation'
    | 'requirementNumber'
    | 'round'
    | 'mode'
    | 'scheduledAt'
    | 'durationMinutes'
    | 'location'
    | 'locationMapUrl'
    | 'meetingLink'
    | 'interviewerIds'
    | 'candidateAttendance'
    | 'panelAttendance'
    | 'candidateInvite'
  >,
  settings: Pick<HrSettings, 'interviews'>,
  actor: InterviewMeetingActor,
  options: { candidateEmail?: string | null } = {},
): Promise<InterviewMeetingOutcome> {
  const config = settings.interviews.officeHub;
  // Settled again here so a caller that did not answer gets the same defaults the service applies.
  const seating = resolveInterviewSeating(interview, config);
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

    const panelNames = Object.fromEntries(people.map(person => [person.userId, person.name]));
    const result = await createMeeting(
      { userId: actor.userId, userName: actor.userName, userEmail: actor.userEmail ?? null, organizationId: actor.organizationId },
      {
        title: `Interview: ${interview.candidateName} — ${interview.round}`,
        meetingType: config.meetingType || 'Interview',
        description: interviewMeetingDescription({ ...interview, panelAttendance: seating.panelAttendance }, seating, panelNames),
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
        mapUrl: interviewHasVenue(interview.mode) ? (interview.locationMapUrl || '').trim() || null : null,
        organizerId: actor.userId,
        organizerName: actor.userName,
        selection: { userIds: interview.interviewerIds, teamIds: [], departmentIds: [] },
        reminderOffsets: (config.reminderOffsets || []).filter(minutes => Number(minutes) > 0),
        tags: ['HR Interview'],
        emailInvitations: config.emailInvitations,
        joinAccess: mode === 'Offline' ? null : config.joinAccess,
        externalGuests: interviewCandidateGuests(seating.candidateInvite, { name: interview.candidateName, email: candidateEmail }),
        guestTitle: interviewGuestTitle(config.candidateEmailTitle, {
          designation: interview.designation,
          round: interview.round,
          candidateName: interview.candidateName,
          requirementNumber: interview.requirementNumber,
        }),
        participantJoinModes: interviewJoinModes({ ...interview, panelAttendance: seating.panelAttendance }),
        hrInterviewId: interview.id,
        hrInterviewRef: interview.interviewNumber,
      },
      { directory: { people, departments: [], projects: [], teams: [] }, settings: null },
    );

    const meeting = await getMeeting(result.meetingId).catch(() => null);
    const meetingLink = (meeting?.googleMeetUrl || meeting?.meetingUrl || typedLink || '').trim();
    const warnings = [...result.warnings];
    if (seating.candidateInvite !== 'none' && !candidateEmail) {
      warnings.push('The candidate has no email address, so they were not invited.');
    } else if (seating.candidateInvite === 'link' && !meetingLink) {
      warnings.push('The candidate was emailed without a link — no meeting link was created. Share it once it exists.');
    }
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
