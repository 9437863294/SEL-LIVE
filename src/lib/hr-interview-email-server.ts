import 'server-only';
import type { Firestore } from 'firebase-admin/firestore';
import { getCompanyProfile } from './company-profile-server';
import { formatCompanyAddress } from './company-profile';
import { HR_COLLECTIONS, type Interview } from './hr-requirement';
import { candidateAttendanceOf, interviewMeetingMode } from './hr-policy';
import {
  renderInterviewEmail,
  sanitizeInterviewEmailSettings,
  type InterviewEmailKind,
} from './hr-interview-email';
import { guestGetsLink, meetingPlace, safeMapUrl } from './office-hub-guests';
import { loadInlineEmailImage, publicEmailBase, type InlineEmailImage } from './email-inline-images';
import type { MeetingGuest, OfficeHubMeeting } from './office-hub-model';

/**
 * The designed interview email (src/lib/hr-interview-email.ts) for an HR interview's Office Hub
 * meeting. office-hub-server.ts asks for a renderer when a meeting carries `hrInterviewId`; null
 * means "send Office Hub's plain guest email" (the interview or settings could not be read, or HR
 * switched the designed email off). The date, time, venue and link come from the meeting, so a
 * reschedule shows the new ones; the rest from the interview, HR settings and the company profile.
 */

export interface InterviewGuestEmail {
  subject: string;
  html: string;
  text: string;
  replyTo: string | null;
  /** The logo (and any picture HR set under the headline), attached so they show in every mail app. */
  inlineImages: InlineEmailImage[];
}

export type InterviewGuestRenderer = (guest: Pick<MeetingGuest, 'name' | 'email' | 'withLink'>, kind: InterviewEmailKind, reason: string | null) => InterviewGuestEmail;

const appBaseUrl = () => (process.env.NEXT_PUBLIC_APP_URL || process.env.APP_BASE_URL || 'https://seltech.store').replace(/\/+$/, '');

const LOGO_CID = 'sel-company-logo';
const HEADER_CID = 'sel-interview-header';
const DEFAULT_LOGO_PATH = '/logo.png';

/** "Remote · Google Meet", "At office · in person", … — the interview as this candidate attends it. */
function modeLabelFor(interview: Pick<Interview, 'mode' | 'candidateAttendance'>, meetingUrl: string | null): string {
  if (interview.mode === 'Telephonic') return 'Remote · by phone';
  const remote = candidateAttendanceOf(interview) === 'remote';
  const video = meetingUrl ? (/meet\.google\.com/i.test(meetingUrl) ? 'Google Meet' : 'video call') : 'video call';
  if (remote) return `Remote · ${video}`;
  return interviewMeetingMode(interview.mode) === 'Hybrid' ? 'At office · part of the panel joins online' : 'At office · in person';
}

export async function interviewGuestRenderer(db: Firestore, meeting: OfficeHubMeeting): Promise<InterviewGuestRenderer | null> {
  if (!meeting.hrInterviewId) return null;
  const interviewSnapshot = await db.collection(HR_COLLECTIONS.interviews).doc(meeting.hrInterviewId).get();
  if (!interviewSnapshot.exists) return null;
  const interview = { ...(interviewSnapshot.data() as object), id: interviewSnapshot.id } as Interview;

  const [settingsSnapshot, company] = await Promise.all([
    db.collection(HR_COLLECTIONS.settings).doc(interview.organizationId || 'default').get(),
    getCompanyProfile().catch(() => null),
  ]);
  const rawSettings = (settingsSnapshot.exists ? settingsSnapshot.data() : {}) as { interviews?: { email?: unknown } };
  const settings = sanitizeInterviewEmailSettings(rawSettings.interviews?.email);
  if (!settings.enabled) return null;

  // Pictures go inside the email: a linked one never shows when the email was sent from a
  // developer PC (localhost), and Outlook hides linked pictures until the reader allows them.
  // Fetched from the live site first; a picture that cannot be had is linked from there instead.
  const publicBase = publicEmailBase();
  const bases = [publicBase, appBaseUrl()];
  const linkOf = (source: string) => (source.startsWith('/') && !source.startsWith('//') ? `${publicBase}${source}` : source);
  const companyLogo = (company?.logoUrl || '').trim();
  // No picture under the headline unless HR set one (the tower banner was removed at the user's request).
  const headerSource = (settings.headerImageUrl || '').trim();
  const [logoImage, headerImage] = await Promise.all([
    (async () =>
      (companyLogo ? await loadInlineEmailImage(companyLogo, LOGO_CID, 'company-logo', { bases }) : null) ??
      (await loadInlineEmailImage(DEFAULT_LOGO_PATH, LOGO_CID, 'company-logo', { bases })))(),
    headerSource ? loadInlineEmailImage(headerSource, HEADER_CID, 'interview-header', { bases }) : Promise.resolve(null),
  ]);
  const inlineImages = [logoImage, headerImage].filter((image): image is InlineEmailImage => image !== null);
  const logoUrl = logoImage
    ? `cid:${LOGO_CID}`
    : companyLogo && /^https:\/\//i.test(companyLogo)
      ? companyLogo
      : linkOf(DEFAULT_LOGO_PATH);
  const headerImageUrl = headerImage ? `cid:${HEADER_CID}` : headerSource ? linkOf(headerSource) : null;

  const remoteCandidate = candidateAttendanceOf(interview) === 'remote';
  const place = meeting.mode === 'Online' ? '' : meetingPlace(meeting) || (interview.location || '').trim();

  return (guest, kind, reason) => {
    const meetingUrl = meeting.mode !== 'Offline' && guestGetsLink(guest) ? (meeting.googleMeetUrl || meeting.meetingUrl || '').trim() || null : null;
    // A candidate coming to the office gets the venue; one joining by video does not need it.
    const venue = place && !(remoteCandidate && meetingUrl) ? place : null;
    const rendered = renderInterviewEmail(
      {
        kind,
        candidateName: (guest.name || interview.candidateName || 'Candidate').trim(),
        designation: interview.designation || '',
        round: interview.round,
        modeLabel: modeLabelFor(interview, meetingUrl),
        panel: interview.interviewerNames || [],
        requirementRef: interview.requirementNumber || '',
        interviewRef: interview.interviewNumber || meeting.hrInterviewRef || '',
        date: meeting.date,
        startTime: meeting.startTime,
        endTime: meeting.endTime,
        timeZone: meeting.timeZone,
        meetingUrl,
        venue,
        mapUrl: venue ? safeMapUrl(meeting.mapUrl) || safeMapUrl(interview.locationMapUrl) : null,
        reason,
        company: {
          name: company?.legalName || 'HR',
          tagline: company?.tagline || '',
          address: company ? formatCompanyAddress(company) : '',
          logoUrl,
        },
        headerImageUrl,
      },
      settings,
    );
    return { ...rendered, replyTo: settings.replyTo || null, inlineImages };
  };
}
