import type { MeetingGuest, OfficeHubMeeting, ParticipantJoinMode } from './office-hub-model';

/**
 * Office Hub — outside guests and where participants sit.
 *
 * Pure, so the browser service, the Admin-SDK server and the tests share one copy of the rules:
 *
 *   • **Who emails a guest.** A guest on the Google Calendar event is emailed by Google — but only
 *     when Google is told to email (`emailInvitations === true`) and only a guest who gets the link
 *     (Google's invitation always carries the Meet link). Every other guest is Office Hub's to email:
 *     a candidate told the venue only, or any guest of a meeting with no event or with email off.
 *   • **What a guest is told.** A `withLink: false` guest never sees the joining link.
 *   • **Where a participant sits** on a hybrid meeting: at the venue or remotely.
 */

/** Whether the guest is sent the joining link (absent means yes, as before the question existed). */
export const guestGetsLink = (guest: Pick<MeetingGuest, 'withLink'> | null | undefined): boolean => guest?.withLink !== false;

/**
 * Outside guests kept only when they have an email, trimmed and de-duplicated by address.
 * `withLink` is written only when it is `false` — never `undefined`, which Firestore rejects.
 */
export function cleanMeetingGuests(guests: readonly (MeetingGuest | null | undefined)[] | null | undefined): MeetingGuest[] {
  const seen = new Set<string>();
  const result: MeetingGuest[] = [];
  for (const guest of guests ?? []) {
    const email = (guest?.email || '').trim();
    if (!email || !email.includes('@') || seen.has(email.toLowerCase())) continue;
    seen.add(email.toLowerCase());
    const clean: MeetingGuest = { name: (guest?.name || '').trim() || email, email };
    if (guest?.withLink === false) clean.withLink = false;
    result.push(clean);
  }
  return result;
}

/** The guests who go on the Google Calendar event: only those who get the link. */
export const guestsForGoogleEvent = (guests: readonly MeetingGuest[] | null | undefined): MeetingGuest[] =>
  (guests ?? []).filter((guest) => Boolean(guest?.email) && guestGetsLink(guest));

/** Whether Google Calendar emails this guest: on the event, and Google told to email. */
export function googleEmailsGuest(
  meeting: Pick<OfficeHubMeeting, 'googleEventId' | 'emailInvitations'>,
  guest: Pick<MeetingGuest, 'withLink'>,
): boolean {
  return Boolean(meeting.googleEventId) && guestGetsLink(guest) && meeting.emailInvitations === true;
}

/** Whether Office Hub emails this guest itself — whenever Google does not. */
export const officeHubEmailsGuest = (
  meeting: Pick<OfficeHubMeeting, 'googleEventId' | 'emailInvitations'>,
  guest: Pick<MeetingGuest, 'withLink'>,
): boolean => !googleEmailsGuest(meeting, guest);

/* ── where participants sit ───────────────────────────────────────────────────────────────────── */

const JOIN_MODES: readonly ParticipantJoinMode[] = ['in-person', 'remote'];

/**
 * Join modes kept only when valid, and — given the participant list — only for participants.
 * Never carries `undefined`.
 */
export function sanitizeParticipantJoinModes(
  raw: Record<string, unknown> | null | undefined,
  participantIds?: readonly string[] | null,
): Record<string, ParticipantJoinMode> {
  const allowed = participantIds ? new Set(participantIds) : null;
  const result: Record<string, ParticipantJoinMode> = {};
  for (const [userId, mode] of Object.entries(raw ?? {})) {
    if (!userId || (allowed && !allowed.has(userId))) continue;
    if (JOIN_MODES.includes(mode as ParticipantJoinMode)) result[userId] = mode as ParticipantJoinMode;
  }
  return result;
}

/** The participants who join remotely, in participant order. */
export function remoteParticipantIdsOf(
  modes: Record<string, ParticipantJoinMode | null | undefined> | null | undefined,
  participantIds: readonly string[],
): string[] {
  return participantIds.filter((userId) => modes?.[userId] === 'remote');
}

/**
 * Where the viewer sits on a meeting, for the screens: `'remote'` / `'in-person'` on a hybrid meeting
 * whose join modes were said, else what the mode implies (null for a hybrid meeting nobody said).
 */
export function viewerJoinMode(
  meeting: Pick<OfficeHubMeeting, 'mode' | 'remoteParticipantIds' | 'participantUserIds'>,
  userId: string | null | undefined,
): ParticipantJoinMode | null {
  if (meeting.mode === 'Online') return 'remote';
  if (meeting.mode === 'Offline') return 'in-person';
  if (!userId || !(meeting.participantUserIds ?? []).includes(userId)) return null;
  const remote = meeting.remoteParticipantIds;
  if (!remote) return null;
  return remote.includes(userId) ? 'remote' : 'in-person';
}

/** A map link as stored: an http(s) address of sensible length, else null (nothing else is linked). */
export function safeMapUrl(value: unknown): string | null {
  const url = typeof value === 'string' ? value.trim() : '';
  return url && url.length <= 500 && /^https?:\/\/\S+$/i.test(url) ? url : null;
}

/** The venue in one line: room, location, address. */
export const meetingPlace = (meeting: Pick<OfficeHubMeeting, 'room' | 'location' | 'address'>): string =>
  [meeting.room, meeting.location, meeting.address].map((part) => (part || '').trim()).filter(Boolean).join(', ');

/* ── the guest's email ────────────────────────────────────────────────────────────────────────── */

export const escapeGuestHtml = (value: string): string =>
  value.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char] as string);

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** "Thursday, 11 Nov 2026" from YYYY-MM-DD, without a time zone shifting the day. */
export function guestDate(iso: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || '');
  if (!match) return iso || '';
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return `${WEEKDAYS[date.getUTCDay()]}, ${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
}

export type GuestEmailKind = 'invitation' | 'changed' | 'cancelled';

export const GUEST_NO_LINK_NOTE = 'The organiser will send you the joining details.';

/**
 * The email an outside guest gets. Unlike a participant's, it carries no link into SEL Live — the
 * guest has no login — but the place and, for a guest who gets it, the joining link, so it is enough
 * on its own. A `withLink: false` guest is never shown the link; with no venue either (an online
 * meeting) they are told the organiser will send the joining details.
 */
export function renderGuestEmail(
  meeting: Pick<
    OfficeHubMeeting,
    'title' | 'guestTitle' | 'date' | 'startTime' | 'endTime' | 'timeZone' | 'mode' | 'googleMeetUrl' | 'meetingUrl' | 'room' | 'location' | 'address' | 'organizerName' | 'mapUrl'
  >,
  guest: Pick<MeetingGuest, 'name' | 'email' | 'withLink'>,
  kind: GuestEmailKind,
  reason: string | null,
): { subject: string; html: string; text: string } {
  const guestName = (guest.name || '').trim() || guest.email || 'Guest';
  const title = (meeting.guestTitle || '').trim() || meeting.title || 'Meeting';
  const when = `${guestDate(meeting.date)}, ${meeting.startTime}–${meeting.endTime} (${meeting.timeZone})`;
  const withLink = guestGetsLink(guest);
  const joinUrl = withLink ? meeting.googleMeetUrl || meeting.meetingUrl || '' : '';
  const place = meetingPlace(meeting);
  const hasVenue = meeting.mode !== 'Online';
  const rows: Array<[string, string]> = [['When', when]];
  const mapUrl = hasVenue ? safeMapUrl(meeting.mapUrl) : null;
  if (hasVenue) rows.push(['Venue', place || 'To be confirmed']);
  if (mapUrl) rows.push(['Location map', mapUrl]);
  if (meeting.mode !== 'Offline' && withLink) rows.push(['Join online', joinUrl || 'The link will follow']);
  rows.push(['Contact', meeting.organizerName || '']);
  const note = !withLink && !hasVenue && kind !== 'cancelled' ? GUEST_NO_LINK_NOTE : '';

  const intro =
    kind === 'cancelled'
      ? `The meeting below, set for ${when}, will no longer take place.`
      : kind === 'changed'
        ? 'The meeting below has moved. The new details are:'
        : 'You are invited to the meeting below.';
  const subject =
    kind === 'cancelled'
      ? `Cancelled: ${title}`
      : kind === 'changed'
        ? `Rescheduled: ${title} — ${guestDate(meeting.date)}`
        : `Invitation: ${title} — ${guestDate(meeting.date)}`;

  const table =
    kind === 'cancelled'
      ? ''
      : `<table style="border-collapse:collapse;margin:12px 0">${rows
          .map(
            ([label, value]) =>
              `<tr><td style="padding:4px 12px 4px 0;color:#6b7280;vertical-align:top">${escapeGuestHtml(label)}</td><td style="padding:4px 0">${
                label === 'Join online' && joinUrl
                  ? `<a href="${escapeGuestHtml(joinUrl)}">${escapeGuestHtml(joinUrl)}</a>`
                  : label === 'Location map' && mapUrl
                    ? `<a href="${escapeGuestHtml(mapUrl)}">Open in Google Maps</a>`
                    : escapeGuestHtml(value)
              }</td></tr>`,
          )
          .join('')}</table>`;
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#111827;line-height:1.5">
<p style="margin:0 0 12px">Dear ${escapeGuestHtml(guestName)},</p>
<p style="margin:0 0 4px"><strong>${escapeGuestHtml(title)}</strong></p>
<p style="margin:0">${escapeGuestHtml(intro)}</p>${table}${note ? `<p style="margin:8px 0 0">${escapeGuestHtml(note)}</p>` : ''}${
    reason ? `<p style="margin:8px 0 0;color:#6b7280">Reason: ${escapeGuestHtml(reason)}</p>` : ''
  }
</div>`;
  const text = [
    `Dear ${guestName},`,
    '',
    title,
    intro,
    ...(kind === 'cancelled' ? [] : rows.map(([label, value]) => `${label}: ${value}`)),
    ...(note ? ['', note] : []),
    ...(reason ? ['', `Reason: ${reason}`] : []),
  ].join('\n');
  return { subject, html, text };
}
