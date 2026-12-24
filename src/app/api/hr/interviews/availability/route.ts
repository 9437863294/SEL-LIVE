import { NextResponse } from 'next/server';
import { AccessDeniedError, accessErrorResponse, authenticateAccess, requireAccess } from '@/lib/access-control-server';
import { getFirebaseAdminFirestore } from '@/lib/firebase-admin';
import { HR_COLLECTIONS } from '@/lib/hr-requirement';
import { loadHrServerSettings } from '@/lib/hr-settings-server';
import {
  BUSY_INTERVIEW_STATUSES,
  interviewBusyWindows,
  istDateOf,
  meetingBusyWindows,
  type PanelBusyWindow,
  type PlanningInterview,
  type PlanningMeeting,
} from '@/lib/hr-interview-planning';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Office Hub's meetings collection (OFFICE_HUB_COLLECTIONS.meetings). */
const MEETINGS = 'officeHubMeetings';
const MEETING_FIELDS = ['status', 'isDeleted', 'startAt', 'endAt', 'participantUserIds', 'hrInterviewId', 'organizationId'];
const INTERVIEW_FIELDS = ['organizationId', 'applicationId', 'candidateName', 'round', 'status', 'scheduledAt', 'durationMinutes', 'interviewerIds', 'isDeleted'];
const MAX_PEOPLE = 25;
const MAX_SPAN_MS = 3 * 86_400_000;
const ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;

/** "YYYY-MM-DD" a day either side, for meetings stored under another zone's date. */
const shiftDate = (date: string, days: number) => {
  const [year, month, day] = date.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
};

/**
 * `GET /api/hr/interviews/availability?start=<ISO>&end=<ISO>&userIds=<id,id>&excludeInterviewId=<id>`
 * — when each person is already taken between `start` and `end`: other HR interviews ("Interview
 * with <candidate>") and Office Hub meetings ("Busy — meeting"), as `{ busy: PanelBusyWindow[] }`.
 *
 * A route rather than a browser query because most HR schedulers may only read the Office Hub
 * meetings they are invited to, so the browser would show everyone else as free. Only *when* is
 * returned for a meeting — never its title, agenda, organiser or link.
 *
 * Needs Interviews › Schedule (or Reschedule), and HR Settings › AI & automation › "Check panel
 * availability" on.
 */
export async function GET(request: Request) {
  try {
    const context = await authenticateAccess(request);
    requireAccess(context, 'HR & Recruitment', 'View Module');
    const schedules = ['Schedule', 'Reschedule'].some(action => {
      try {
        requireAccess(context, 'HR & Recruitment.Interviews', action);
        return true;
      } catch {
        return false;
      }
    });
    if (!schedules) throw new AccessDeniedError('Checking the panel’s availability needs Interviews › Schedule.', 403);

    const url = new URL(request.url);
    const from = Date.parse(url.searchParams.get('start') || '');
    const to = Date.parse(url.searchParams.get('end') || '');
    if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) {
      throw new AccessDeniedError('A start and an end time are required.', 400);
    }
    if (to - from > MAX_SPAN_MS) throw new AccessDeniedError('Ask for three days at most.', 400);
    const userIds = Array.from(
      new Set((url.searchParams.get('userIds') || '').split(',').map(id => id.trim()).filter(id => ID_PATTERN.test(id))),
    ).slice(0, MAX_PEOPLE);
    const excludeInterviewId = (url.searchParams.get('excludeInterviewId') || '').trim() || null;
    if (!userIds.length) return NextResponse.json({ busy: [] });

    const db = getFirebaseAdminFirestore();
    const settings = await loadHrServerSettings(db, context.organizationId);
    if (!settings.planning.availabilityCheck) {
      throw new AccessDeniedError('The availability check is switched off in HR Settings › AI & automation.', 403);
    }

    const organizationId = context.organizationId || 'default';
    const sameOrganization = (value: unknown) => !value || value === organizationId;
    const fromDate = shiftDate(istDateOf(from), -1);
    const toDate = shiftDate(istDateOf(to), 1);

    // Live interviews are few; filtered to the organisation here rather than with a second index.
    const [interviewSnapshot, meetingSnapshot] = await Promise.all([
      db.collection(HR_COLLECTIONS.interviews).where('status', 'in', [...BUSY_INTERVIEW_STATUSES]).select(...INTERVIEW_FIELDS).get(),
      db.collection(MEETINGS).where('date', '>=', fromDate).where('date', '<=', toDate).select(...MEETING_FIELDS).limit(1500).get(),
    ]);

    const interviews = interviewSnapshot.docs
      .map(doc => ({ id: doc.id, ...(doc.data() as Omit<PlanningInterview, 'id'> & { organizationId?: string }) }))
      .filter(row => sameOrganization(row.organizationId));
    const meetings = meetingSnapshot.docs
      .map(doc => ({ id: doc.id, ...(doc.data() as Omit<PlanningMeeting, 'id'> & { organizationId?: string | null }) }))
      .filter(row => sameOrganization(row.organizationId));

    const busy: PanelBusyWindow[] = [
      ...interviewBusyWindows(interviews, { userIds, excludeInterviewId, from, to }),
      ...meetingBusyWindows(meetings, { userIds, from, to }),
    ].sort((a, b) => a.startAt.localeCompare(b.startAt));

    return NextResponse.json({ busy });
  } catch (error) {
    const { message, status } = accessErrorResponse(error);
    if (!(error instanceof AccessDeniedError) && status === 500) {
      console.error('[hr interviews] availability read failed', error);
    }
    return NextResponse.json({ error: message }, { status });
  }
}
