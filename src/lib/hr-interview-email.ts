/**
 * The candidate's interview email — the designed invitation from the user's "SEL Interview Email"
 * template: the company header, a dark band with the headline over the transmission-tower picture,
 * an "Interview scheduled" badge, a calendar-style date, the interview details, then either "Join
 * your virtual interview" (a Google Meet button) or the venue with "Open in Google Maps", tips for
 * the day, and a dark footer with the head office.
 *
 * Sent by Office Hub to an HR interview's outside guest (src/lib/hr-interview-email-server.ts plugs
 * it into office-hub-server.ts) in place of Office Hub's plain guest email, for the invitation, a
 * reschedule and a cancellation. Every text is HR's (HR Settings › Interviews › Candidate's email).
 *
 * Dependency-free (server and node tests). Email-client safe: tables, inline styles, absolute image
 * URLs, no scripts, no SVG, no web fonts.
 */

export interface HrInterviewEmailSettings {
  /** Send this designed email to the candidate; off sends Office Hub's plain one. */
  enabled: boolean;
  /** Placeholders: see INTERVIEW_EMAIL_TOKENS. */
  subject: string;
  /** The large line in the dark band; a line break starts a new line. */
  headline: string;
  /** The small line above the headline. */
  eyebrow: string;
  /** The opening paragraph; **bold** marks bold text. */
  intro: string;
  /** "Before your interview" for a candidate joining by video. */
  remoteTips: string[];
  /** "Before your interview" for a candidate coming to the office. */
  officeTips: string[];
  closing: string;
  /** Sign-off; one line per line. */
  signature: string;
  footerTagline: string;
  footerNote: string;
  /** List the panel's names in the details. */
  showPanel: boolean;
  /** The banner picture; blank uses the one shipped with the app (/email/sel-interview-header.png). */
  headerImageUrl: string;
  /** Where the candidate's replies go; blank replies to the sending mailbox. */
  replyTo: string;
}

/** {candidateName} {firstName} {designation} {company} {round} {date} {time} */
export const INTERVIEW_EMAIL_TOKENS = ['candidateName', 'firstName', 'designation', 'company', 'round', 'date', 'time'] as const;

export const DEFAULT_INTERVIEW_EMAIL_SETTINGS: HrInterviewEmailSettings = {
  enabled: true,
  subject: 'Interview invitation — {designation}, {company}',
  headline: 'Your next opportunity\nstarts here.',
  eyebrow: 'PEOPLE & CULTURE · RECRUITMENT',
  intro:
    'We are pleased to invite you to an interview for the position of **{designation}** at {company}. We look forward to speaking with you and learning more about your experience.',
  remoteTips: [
    'Check your internet connection, camera and microphone.',
    'Keep your updated CV ready for reference.',
    'Confirm your availability using the calendar invitation.',
  ],
  officeTips: [
    'Please arrive 15 minutes before the scheduled time.',
    'Bring a printed copy of your CV and a photo ID.',
    'Carry your educational and experience certificates.',
  ],
  closing: 'If you need to reschedule or have any questions, please reply to this email.',
  signature: 'Warm regards,\nHR & Recruitment Team\n{company}',
  footerTagline: 'Building connections. Powering progress.',
  footerNote: 'This invitation is intended for the named recipient. Please do not share the meeting link publicly.',
  showPanel: true,
  headerImageUrl: '',
  replyTo: '',
};

const text = (value: unknown, fallback: string) => (typeof value === 'string' ? value : fallback);
const lines = (value: unknown, fallback: string[]) =>
  Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string' && entry.trim() !== '').map(entry => entry.trim()) : fallback;

/** Saved settings over the defaults, every value checked. */
export function sanitizeInterviewEmailSettings(raw: unknown): HrInterviewEmailSettings {
  const base = DEFAULT_INTERVIEW_EMAIL_SETTINGS;
  const saved = (raw && typeof raw === 'object' ? raw : {}) as Partial<HrInterviewEmailSettings>;
  const image = text(saved.headerImageUrl, '').trim();
  const replyTo = text(saved.replyTo, '').trim();
  return {
    enabled: typeof saved.enabled === 'boolean' ? saved.enabled : base.enabled,
    subject: text(saved.subject, base.subject).trim() || base.subject,
    headline: text(saved.headline, base.headline),
    eyebrow: text(saved.eyebrow, base.eyebrow),
    intro: text(saved.intro, base.intro),
    remoteTips: lines(saved.remoteTips, base.remoteTips),
    officeTips: lines(saved.officeTips, base.officeTips),
    closing: text(saved.closing, base.closing),
    signature: text(saved.signature, base.signature),
    footerTagline: text(saved.footerTagline, base.footerTagline),
    footerNote: text(saved.footerNote, base.footerNote),
    showPanel: typeof saved.showPanel === 'boolean' ? saved.showPanel : base.showPanel,
    headerImageUrl: /^https?:\/\/\S+$/i.test(image) ? image : '',
    replyTo: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(replyTo) ? replyTo : '',
  };
}

/** The picture shipped with the app, under /public. */
export const INTERVIEW_EMAIL_HEADER_PATH = '/email/sel-interview-header.png';

export type InterviewEmailKind = 'invitation' | 'changed' | 'cancelled';

/** Everything the email says, worked out by the caller (the server, or the settings preview). */
export interface InterviewEmailFacts {
  kind: InterviewEmailKind;
  candidateName: string;
  designation: string;
  round: string;
  /** e.g. "Remote · Google Meet", "At office · in person". */
  modeLabel: string;
  panel: string[];
  requirementRef: string;
  interviewRef: string;
  /** YYYY-MM-DD, HH:mm, HH:mm in `timeZone`. */
  date: string;
  startTime: string;
  endTime: string;
  timeZone: string;
  /** The video link, when this candidate is sent it. */
  meetingUrl: string | null;
  /** The venue, when this candidate comes to the office. */
  venue: string | null;
  mapUrl: string | null;
  reason: string | null;
  company: {
    name: string;
    tagline: string;
    /** Head office, one line per line. */
    address: string;
    /** Absolute URL of the logo; null shows the company's initials. */
    logoUrl: string | null;
  };
  /** Absolute URL of the banner picture. */
  headerImageUrl: string;
}

/* ── formatting ───────────────────────────────────────────────────────────────────────────────── */

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function parts(iso: string): { year: number; month: number; day: number; weekday: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || '');
  if (!match) return null;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return { year: date.getUTCFullYear(), month: date.getUTCMonth(), day: date.getUTCDate(), weekday: date.getUTCDay() };
}

/** "Sunday, 20 December 2026". */
export function interviewLongDate(iso: string): string {
  const p = parts(iso);
  return p ? `${WEEKDAYS[p.weekday]}, ${p.day} ${MONTHS[p.month]} ${p.year}` : iso;
}

/** "12:30 PM" from "12:30". */
export function interviewClock(time: string): string {
  const match = /^(\d{1,2}):(\d{2})/.exec(time || '');
  if (!match) return time;
  const hours = Number(match[1]);
  return `${hours % 12 || 12}:${match[2]} ${hours < 12 ? 'AM' : 'PM'}`;
}

function minutesBetween(start: string, end: string): number {
  const toMinutes = (value: string) => {
    const match = /^(\d{1,2}):(\d{2})/.exec(value || '');
    return match ? Number(match[1]) * 60 + Number(match[2]) : NaN;
  };
  const span = toMinutes(end) - toMinutes(start);
  return Number.isFinite(span) && span > 0 ? span : 0;
}

function durationLabel(minutes: number): string {
  if (!minutes) return '';
  if (minutes % 60 === 0) return `${minutes / 60} hour${minutes === 60 ? '' : 's'}`;
  return minutes > 60 ? `${Math.floor(minutes / 60)} h ${minutes % 60} min` : `${minutes} minutes`;
}

function zoneLabel(zone: string): string {
  return zone === 'Asia/Kolkata' || zone === 'Asia/Calcutta' ? 'India Standard Time (IST)' : zone;
}

export const escapeEmailHtml = (value: string): string =>
  value.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char] as string);

/** Escapes, then turns **bold** into <strong> and line breaks into <br>. */
function rich(value: string): string {
  return escapeEmailHtml(value)
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/\n/g, '<br>');
}

const plain = (value: string) => value.replace(/\*\*(.+?)\*\*/g, '$1');

export function fillInterviewTokens(template: string, values: Partial<Record<(typeof INTERVIEW_EMAIL_TOKENS)[number], string>>): string {
  return template.replace(/\{(\w+)\}/g, (whole, key: string) => {
    const value = (values as Record<string, string | undefined>)[key];
    return value === undefined ? whole : value;
  });
}

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(word => /^[A-Za-z]/.test(word))
    .slice(0, 3)
    .map(word => word[0].toUpperCase())
    .join('') || 'HR';

/* ── the email ────────────────────────────────────────────────────────────────────────────────── */

export function renderInterviewEmail(facts: InterviewEmailFacts, settings: HrInterviewEmailSettings): { subject: string; html: string; text: string } {
  const p = parts(facts.date);
  const longDate = interviewLongDate(facts.date);
  const timeRange = `${interviewClock(facts.startTime)} – ${interviewClock(facts.endTime)}`;
  const duration = durationLabel(minutesBetween(facts.startTime, facts.endTime));
  const firstName = facts.candidateName.trim().split(/\s+/)[0] || facts.candidateName;
  const values = {
    candidateName: facts.candidateName,
    firstName,
    designation: facts.designation || 'the position',
    company: facts.company.name,
    round: facts.round,
    date: longDate,
    time: timeRange,
  };
  const fill = (template: string) => fillInterviewTokens(template, values);
  const cancelled = facts.kind === 'cancelled';
  const isMeet = Boolean(facts.meetingUrl && /meet\.google\.com/i.test(facts.meetingUrl));

  const baseSubject = fill(settings.subject).replace(/\s+/g, ' ').trim();
  const subject = cancelled
    ? `Cancelled: interview for ${values.designation} — ${longDate}`
    : facts.kind === 'changed'
      ? `Rescheduled: ${baseSubject} — ${longDate}`
      : `${baseSubject} — ${longDate}`;

  const badge = cancelled
    ? { label: 'INTERVIEW CANCELLED', color: '#b42318', background: '#fdecea' }
    : facts.kind === 'changed'
      ? { label: 'INTERVIEW RESCHEDULED', color: '#9a6206', background: '#fff3d6' }
      : { label: 'INTERVIEW SCHEDULED', color: '#087d70', background: '#e1f5ef' };

  const intro = cancelled
    ? `We regret to let you know that your interview for the position of **${values.designation}**, set for ${longDate} at ${interviewClock(facts.startTime)}, will no longer take place.`
    : facts.kind === 'changed'
      ? `Your interview for the position of **${values.designation}** at ${facts.company.name} has been rescheduled. The new date and details are below.`
      : fill(settings.intro);

  const tips = cancelled ? [] : facts.venue ? [...settings.officeTips, ...(facts.meetingUrl ? settings.remoteTips.slice(0, 1) : [])] : facts.meetingUrl ? settings.remoteTips : [];

  /* — pieces — */
  const logo = facts.company.logoUrl
    ? `<img src="${escapeEmailHtml(facts.company.logoUrl)}" height="44" alt="${escapeEmailHtml(facts.company.name)}" style="display:block;height:44px;width:auto;border:0">`
    : `<span style="display:inline-block;border:2px solid #c52c40;color:#c52c40;font-weight:bold;font-size:25px;padding:0 7px;border-radius:6px">${escapeEmailHtml(initials(facts.company.name))}</span>`;

  const detailRow = (label: string, value: string, bold = false, last = false) =>
    `<tr><td style="padding:13px;${last ? '' : 'border-bottom:1px solid #e8edf4;'}color:#596781">${escapeEmailHtml(label)}</td><td style="padding:13px;${last ? '' : 'border-bottom:1px solid #e8edf4;'}${bold ? 'font-weight:bold;' : ''}">${escapeEmailHtml(value)}</td></tr>`;
  const detailRows = [
    settings.showPanel && facts.panel.length ? ['Interview panel', facts.panel.join(', '), true] : null,
    facts.requirementRef ? ['Requirement ID', facts.requirementRef, false] : null,
    facts.interviewRef ? ['Interview ID', facts.interviewRef, false] : null,
  ].filter((row): row is [string, string, boolean] => row !== null);

  const dateBlock = p
    ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#eef3ff;border:1px solid #dce5f5;border-radius:12px"><tr><td width="85" align="center" style="padding:18px 8px;background:#e0e7fa;border-radius:12px 0 0 12px"><div style="font-size:11px;font-weight:bold;color:#495db0">${MONTHS[p.month].slice(0, 3).toUpperCase()} ${p.year}</div><div style="font-size:36px;line-height:1.2;font-weight:bold;color:#253b7b;${cancelled ? 'text-decoration:line-through;' : ''}">${p.day}</div><div style="font-size:11px;color:#495db0">${WEEKDAYS[p.weekday].toUpperCase()}</div></td><td style="padding:16px"><strong style="font-size:17px;${cancelled ? 'text-decoration:line-through;' : ''}">${escapeEmailHtml(longDate)}</strong><br><span style="font-size:15px;color:#384e80">${escapeEmailHtml(timeRange)}</span><br><span style="font-size:12px;color:#596781">${escapeEmailHtml([zoneLabel(facts.timeZone), duration].filter(Boolean).join(' · '))}</span></td></tr></table>`
    : '';

  const details = cancelled
    ? ''
    : `<h3 style="font-size:15px;margin:24px 0 10px">Interview details</h3><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="font-size:13px;border:1px solid #e1e7f0;border-radius:12px"><tr><td width="43%" bgcolor="#f3effe" style="padding:13px;color:#59459a">INTERVIEW ROUND<br><strong style="font-size:15px;color:#293450">${escapeEmailHtml(facts.round)}</strong></td><td bgcolor="#e9f6f2" style="padding:13px;color:#14786b">MODE<br><strong style="font-size:15px;color:#293450">${escapeEmailHtml(facts.modeLabel)}</strong></td></tr>${detailRows
        .map(([label, value, bold], index) => detailRow(label, value, bold, index === detailRows.length - 1))
        .join('')}</table>`;

  const button = (href: string, label: string, colour: string) =>
    `<table role="presentation" cellspacing="0" cellpadding="0" align="center"><tr><td bgcolor="${colour}" style="border-radius:8px;mso-padding-alt:13px 24px"><a href="${escapeEmailHtml(href)}" style="display:inline-block;color:#fff;text-decoration:none;font-size:15px;font-weight:bold;padding:13px 24px">${label}</a></td></tr></table>`;

  const joinBlock =
    !cancelled && facts.meetingUrl
      ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin-top:23px;background:#edf8f3;border-radius:12px"><tr><td align="center" style="padding:23px 16px"><strong style="font-size:18px;color:#174d43">Join your virtual interview</strong><p style="font-size:13px;color:#526b65;margin:6px 0 16px">Please join 5 minutes before the scheduled time.</p>${button(
          facts.meetingUrl,
          `${isMeet ? 'Join with Google Meet' : 'Join the interview'} &nbsp; &#8599;`,
          '#087b69',
        )}<p style="font-size:11px;margin:12px 0 0;color:#526b65;word-break:break-all"><a href="${escapeEmailHtml(facts.meetingUrl)}" style="color:#17695e">${escapeEmailHtml(facts.meetingUrl)}</a></p></td></tr></table>`
      : '';

  const venueBlock =
    !cancelled && facts.venue
      ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin-top:23px;background:#eef3fb;border:1px solid #dce5f5;border-radius:12px"><tr><td align="center" style="padding:23px 16px"><strong style="font-size:18px;color:#1f3b66">Interview venue</strong><p style="font-size:14px;color:#384e80;margin:8px 0 16px">${rich(facts.venue)}</p>${
          facts.mapUrl ? button(facts.mapUrl, 'Open in Google Maps &nbsp; &#8599;', '#1f5fa8') : ''
        }<p style="font-size:12px;margin:12px 0 0;color:#596781">At reception, please ask for the HR department.</p></td></tr></table>`
      : '';

  const tipsBlock = tips.length
    ? `<h3 style="font-size:15px;margin:23px 0 8px">Before your interview</h3>${tips
        .map((tip, index) => `<p style="font-size:13px;margin:0 0 ${index === tips.length - 1 ? 18 : 6}px">&#10003; ${escapeEmailHtml(tip)}</p>`)
        .join('')}`
    : '';

  const reasonBlock = cancelled && facts.reason ? `<p style="font-size:13px;margin:16px 0 0;color:#596781">Reason: ${escapeEmailHtml(facts.reason)}</p>` : '';

  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeEmailHtml(subject)}</title></head><body style="margin:0;background:#edf1f7;font-family:Arial,sans-serif;color:#23334d;line-height:1.6"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#edf1f7"><tr><td align="center" style="padding:24px 10px"><!--[if mso]><table role="presentation" width="640"><tr><td><![endif]--><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:640px;background:#fff;border-radius:18px;overflow:hidden">
<tr><td style="padding:23px 28px"><table role="presentation" cellspacing="0" cellpadding="0"><tr><td style="vertical-align:middle">${logo}</td><td style="padding-left:13px;vertical-align:middle"><strong style="font-size:16px">${escapeEmailHtml(facts.company.name)}</strong>${
    facts.company.tagline ? `<br><span style="font-size:11px;color:#52647a">${escapeEmailHtml(facts.company.tagline)}</span>` : ''
  }</td></tr></table></td></tr>
<tr><td bgcolor="#153b60" style="padding:28px 28px 8px;color:#fff">${
    settings.eyebrow ? `<span style="font-size:11px;letter-spacing:2px;color:#9de5da;font-weight:bold">${escapeEmailHtml(settings.eyebrow)}</span>` : ''
  }<h1 style="font-size:30px;line-height:1.2;margin:10px 0;color:#fff">${rich(fill(settings.headline))}</h1><p style="margin:0;color:#d5e6f1;font-size:14px">Interview ${cancelled ? 'cancelled' : facts.kind === 'changed' ? 'rescheduled' : 'invitation'} · ${escapeEmailHtml(initials(facts.company.name))}</p></td></tr>
<tr><td bgcolor="#153b60"><img src="${escapeEmailHtml(facts.headerImageUrl)}" width="640" alt="Illustration of electrical transmission towers across a skyline" style="display:block;width:100%;max-width:640px;height:auto;border:0"></td></tr>
<tr><td style="padding:26px 28px"><span style="color:${badge.color};background:${badge.background};padding:5px 10px;border-radius:20px;font-size:11px;font-weight:bold">${badge.label}</span><h2 style="font-size:23px;margin:15px 0 8px">Dear ${escapeEmailHtml(facts.candidateName)},</h2><p style="font-size:14px;margin:0 0 22px">${rich(intro)}</p>${dateBlock}${reasonBlock}${details}${joinBlock}${venueBlock}${tipsBlock}${
    settings.closing ? `<p style="font-size:13px;border-top:1px solid #e5eaf1;padding-top:18px;margin-top:${tips.length ? 0 : 22}px">${rich(fill(settings.closing))}</p>` : ''
  }<p style="font-size:14px;margin-bottom:0">${rich(fill(settings.signature)).replace(/<br>(.*?)(<br>|$)/, '<br><strong>$1</strong>$2')}</p></td></tr>
<tr><td bgcolor="#153b60" style="padding:22px 28px;color:#d7e8f0">${
    settings.footerTagline ? `<strong style="font-size:17px;color:#fff">${escapeEmailHtml(fill(settings.footerTagline))}</strong>` : ''
  }${facts.company.address ? `<p style="font-size:12px;margin:8px 0">Head Office: ${rich(facts.company.address)}</p>` : ''}${
    settings.footerNote ? `<p style="font-size:11px;margin:12px 0 0;color:#b9d0df">${escapeEmailHtml(fill(settings.footerNote))}</p>` : ''
  }</td></tr>
</table><!--[if mso]></td></tr></table><![endif]--></td></tr></table></body></html>`;

  const textLines = [
    `${badge.label}`,
    '',
    `Dear ${facts.candidateName},`,
    '',
    plain(intro),
    '',
    `When: ${longDate}, ${timeRange} (${zoneLabel(facts.timeZone)}${duration ? `, ${duration}` : ''})`,
    ...(cancelled
      ? facts.reason
        ? [`Reason: ${facts.reason}`]
        : []
      : [
          `Round: ${facts.round}`,
          `Mode: ${facts.modeLabel}`,
          ...(settings.showPanel && facts.panel.length ? [`Interview panel: ${facts.panel.join(', ')}`] : []),
          ...(facts.requirementRef ? [`Requirement ID: ${facts.requirementRef}`] : []),
          ...(facts.interviewRef ? [`Interview ID: ${facts.interviewRef}`] : []),
          ...(facts.meetingUrl ? ['', `Join your virtual interview: ${facts.meetingUrl}`] : []),
          ...(facts.venue ? ['', `Venue: ${facts.venue}`, ...(facts.mapUrl ? [`Location map: ${facts.mapUrl}`] : [])] : []),
          ...(tips.length ? ['', 'Before your interview:', ...tips.map(tip => `- ${tip}`)] : []),
        ]),
    '',
    plain(fill(settings.closing)),
    '',
    plain(fill(settings.signature)),
  ];
  return { subject, html, text: textLines.join('\n').replace(/\n{3,}/g, '\n\n').trim() };
}
