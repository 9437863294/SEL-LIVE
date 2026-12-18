/**
 * The email that takes an offer to the candidate: a message from HR (HR Settings › Offers › Offer
 * email), the button to the offer portal where they accept or decline, and the letter itself.
 *
 * Dependency-free apart from the letter engine, so `tests/hr-offer-email.test.mjs` runs it without a
 * bundler and the server route only adds the transport. Everything a record or a template supplies
 * is escaped: the email is built from text runs, never from stored HTML.
 */

import {
  offerLetterTokens,
  renderLetterText,
  type LetterRun,
  type OfferLetterEdition,
  type OfferLetterFacts,
  type RenderedOfferLetter,
} from './hr-offer-letter';
import { emailInitials, hrEmailBadge, hrEmailButton, renderHrEmailFrame, type HrEmailFrameCompany } from './hr-email-frame';

export interface HrOfferEmailSettings {
  /** Email the candidate as the offer is sent. Off, HR emails it from the offer's row when ready. */
  autoSend: boolean;
  /** Tokens as in the letter, e.g. {designation}, {companyName}. */
  subject: string;
  /** The message above the button: tokens, **bold** and *italic*; a blank line between paragraphs. */
  message: string;
  buttonLabel: string;
  /** The letter as a PDF attachment, on its own paper and margins. */
  attachPdf: boolean;
  /** The whole letter under the message as well. Off, it is in the PDF and on the portal. */
  includeLetter: boolean;
  /** Copied on every offer email — HR's own inbox, say. */
  cc: string[];
  /** Where the candidate's replies go; the sending mailbox when blank. */
  replyTo: string;
  /** The small capitals line in the blue band; blank hides it. */
  eyebrow: string;
  /** The big line in the blue band: tokens, **bold**; a line break where wanted. */
  headline: string;
}

export const DEFAULT_OFFER_EMAIL_SETTINGS: HrOfferEmailSettings = {
  autoSend: true,
  subject: 'Offer of employment — {designation} | {companyName}',
  message:
    'Dear {candidateTitle} {candidateName},\n\n' +
    'We are pleased to offer you the position of **{designation}** at {companyName}, joining on **{joiningDate}**.\n\n' +
    'Your offer letter No. {referenceNo} dated {letterDate} is attached. Please read it and use the button to accept or decline the offer by **{validUntil}**.\n\n' +
    'For any question, simply reply to this email.',
  buttonLabel: 'View and respond to your offer',
  attachPdf: true,
  includeLetter: false,
  cc: [],
  replyTo: '',
  eyebrow: 'PEOPLE & CULTURE · RECRUITMENT',
  headline: 'Congratulations,\n{candidateName}!',
};

/**
 * The appointment letter's email (HR Settings › Appointment letter): the same settings as the offer
 * email, other wording. It has no button (there is nothing to accept online) and is never sent on
 * its own: HR emails it from the letter or the joining's row. It is the appointment itself, so it
 * may welcome the candidate — the offer and document emails never do.
 */
export const DEFAULT_APPOINTMENT_EMAIL_SETTINGS: HrOfferEmailSettings = {
  autoSend: false,
  subject: 'Appointment letter — {designation} | {companyName}',
  message:
    'Dear {candidateTitle} {candidateName},\n\n' +
    'We are pleased to confirm your appointment as **{designation}** at {companyName}, with effect from **{joiningDate}**.\n\n' +
    'Your appointment letter No. {referenceNo} dated {letterDate} is attached. Please read it carefully and keep it for your records.\n\n' +
    'For any question, simply reply to this email.',
  buttonLabel: '',
  attachPdf: true,
  includeLetter: false,
  cc: [],
  replyTo: '',
  eyebrow: 'PEOPLE & CULTURE · HUMAN RESOURCES',
  headline: 'Welcome aboard,\n{candidateName}!',
};

const EMAIL_PATTERN = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;

/** One plain email address, or false. */
export const isEmailAddress = (value: unknown): value is string => typeof value === 'string' && EMAIL_PATTERN.test(value.trim());

export function sanitizeOfferEmailSettings(raw: unknown, base: HrOfferEmailSettings = DEFAULT_OFFER_EMAIL_SETTINGS): HrOfferEmailSettings {
  const source = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<keyof HrOfferEmailSettings, unknown>>;
  const text = (value: unknown, fallback: string, max: number) => (typeof value === 'string' ? value.slice(0, max) : fallback);
  return {
    autoSend: typeof source.autoSend === 'boolean' ? source.autoSend : base.autoSend,
    subject: text(source.subject, base.subject, 300) || base.subject,
    message: text(source.message, base.message, 6000),
    buttonLabel: text(source.buttonLabel, base.buttonLabel, 80) || base.buttonLabel,
    // (the appointment email has no button; its buttonLabel stays blank)
    attachPdf: typeof source.attachPdf === 'boolean' ? source.attachPdf : base.attachPdf,
    includeLetter: typeof source.includeLetter === 'boolean' ? source.includeLetter : base.includeLetter,
    cc: Array.isArray(source.cc)
      ? Array.from(new Set(source.cc.filter(isEmailAddress).map(entry => entry.trim().toLowerCase()))).slice(0, 10)
      : base.cc,
    replyTo: isEmailAddress(source.replyTo) ? source.replyTo.trim() : '',
    eyebrow: text(source.eyebrow, base.eyebrow, 80),
    headline: text(source.headline, base.headline, 200).trim() || base.headline,
  };
}

export const sanitizeAppointmentEmailSettings = (raw: unknown): HrOfferEmailSettings =>
  sanitizeOfferEmailSettings(raw, DEFAULT_APPOINTMENT_EMAIL_SETTINGS);

/* ------------------------------------------------------------------------------------------------
 * HTML
 * ---------------------------------------------------------------------------------------------- */

export const escapeHtml = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

/** Runs as inline HTML: bold, italic and raised ordinals; the text escaped. */
export function runsHtml(runs: LetterRun[]): string {
  return runs
    .map(run => {
      let html = escapeHtml(run.text).replace(/\n/g, '<br>');
      if (run.sup) html = `<sup>${html}</sup>`;
      if (run.italic) html = `<em>${html}</em>`;
      if (run.bold) html = `<strong>${html}</strong>`;
      return html;
    })
    .join('');
}

/** Runs as plain text, for the text part of the email. */
const runsText = (runs: LetterRun[]) => runs.map(run => run.text).join('');

/** "Dear  Name" when the title is blank reads badly; template gaps never need two spaces. */
const tidy = (value: string) => value.replace(/[ \t]{2,}/g, ' ').replace(/ ,/g, ',');
const tidyRuns = (runs: LetterRun[]): LetterRun[] => runs.map(run => ({ ...run, text: tidy(run.text) }));

const paragraphs = (text: string) =>
  (text || '')
    .split(/\n\s*\n/)
    .map(part => part.trim())
    .filter(Boolean);

const FONT = 'font-family:Arial,Helvetica,sans-serif;color:#0f172a;';

/** The letter as email HTML: the same blocks as the printed letter, in tables and inline styles. */
export function offerLetterHtml(letter: RenderedOfferLetter, letterheadHtml = ''): string {
  const size = `font-size:${Math.max(12, Math.min(16, letter.page?.fontSizePx || 13))}px;line-height:1.6;`;
  const addressStyle = letter.addressStyle === 'plain' ? '' : letter.addressStyle === 'bold' ? 'font-weight:bold;' : 'font-weight:bold;font-style:italic;';
  const parts: string[] = [];
  if (letterheadHtml) parts.push(`<div style="margin-bottom:12px;">${letterheadHtml}</div>`);
  parts.push(
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="${size}font-weight:bold;"><tr>` +
      `<td style="text-align:left;">${escapeHtml(letter.referenceLabel)} ${runsHtml(letter.reference)}</td>` +
      `<td style="text-align:right;">${escapeHtml(letter.dateLabel)} ${runsHtml(letter.date)}</td>` +
      `</tr></table>`,
  );
  if (letter.toLabel || letter.addressLines.length) {
    parts.push(
      `<div style="${size}margin-top:16px;">` +
        (letter.toLabel ? `<div style="font-weight:bold;">${escapeHtml(letter.toLabel)}</div>` : '') +
        (letter.addressLines.length
          ? `<div style="margin-top:8px;${addressStyle}">${letter.addressLines.map(line => escapeHtml(line)).join('<br>')}</div>`
          : '') +
        `</div>`,
    );
  }
  if (letter.title) {
    parts.push(`<div style="${size}margin-top:16px;text-align:center;font-weight:bold;text-decoration:underline;">${escapeHtml(letter.title)}</div>`);
  }
  if (letter.salutation.length) parts.push(`<p style="${size}margin:16px 0 0;">${runsHtml(letter.salutation)}</p>`);
  if (letter.opening.length) parts.push(`<p style="${size}margin:12px 0 0;text-align:justify;">${runsHtml(letter.opening)}</p>`);
  if (letter.clauses.length) {
    parts.push(
      `<ol style="${size}margin:16px 0 0;padding-left:28px;text-align:justify;">` +
        letter.clauses.map(runs => `<li style="margin-bottom:8px;">${runsHtml(runs)}</li>`).join('') +
        `</ol>`,
    );
  }
  for (const runs of letter.closing) parts.push(`<p style="${size}margin:12px 0 0;text-align:justify;">${runsHtml(runs)}</p>`);
  if (letter.signOff.length) parts.push(`<p style="${size}margin:16px 0 0;">${runsHtml(letter.signOff)}</p>`);
  if (letter.signatoryName || letter.signatoryTitle) {
    parts.push(
      `<div style="${size}margin-top:36px;">` +
        (letter.signatoryName ? `<div style="font-weight:bold;">${escapeHtml(letter.signatoryName)}</div>` : '') +
        (letter.signatoryTitle ? `<div>${escapeHtml(letter.signatoryTitle)}</div>` : '') +
        `</div>`,
    );
  }
  if (letter.acceptance.length) {
    parts.push(`<div style="${size}margin-top:20px;text-align:right;">${letter.acceptance.map(line => escapeHtml(line)).join('<br><br>')}</div>`);
  }
  return `<div style="${FONT}">${parts.join('')}</div>`;
}

/** The letter as plain text, for mail clients that show no HTML. */
export function offerLetterText(letter: RenderedOfferLetter): string {
  const lines: string[] = [
    `${letter.referenceLabel} ${runsText(letter.reference)}    ${letter.dateLabel} ${runsText(letter.date)}`,
    '',
    ...(letter.toLabel ? [letter.toLabel] : []),
    ...letter.addressLines,
    '',
    ...(letter.title ? [letter.title.toUpperCase(), ''] : []),
    ...(letter.salutation.length ? [runsText(letter.salutation), ''] : []),
    ...(letter.opening.length ? [runsText(letter.opening), ''] : []),
    ...letter.clauses.map((runs, index) => `${index + 1}. ${runsText(runs)}`),
    '',
    ...letter.closing.flatMap(runs => [runsText(runs), '']),
    ...(letter.signOff.length ? [runsText(letter.signOff)] : []),
    ...(letter.signatoryName ? [letter.signatoryName] : []),
    ...(letter.signatoryTitle ? [letter.signatoryTitle] : []),
  ];
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** The company as the email's header and footer show it. */
export type OfferEmailCompany = HrEmailFrameCompany;

export interface BuiltOfferEmail {
  subject: string;
  html: string;
  text: string;
}

/**
 * The offer email for one offer. `offerLink` is the portal address, or null when the candidate
 * portal is switched off (the email then says to reply instead). `signature` is plain text, one line
 * each, shown in the footer; `letterheadHtml` is the company's own (already escaped) header.
 *
 * Laid out like the interview email (hr-interview-email.ts): full width of the reading pane, the
 * logo and company name on top, a blue band with the headline, the message, a dark footer.
 */
export function buildOfferEmail(input: {
  settings: HrOfferEmailSettings;
  facts: OfferLetterFacts;
  edition: OfferLetterEdition;
  letter: RenderedOfferLetter;
  offerLink: string | null;
  signature?: string;
  letterheadHtml?: string;
  company?: OfferEmailCompany;
  /** Which letter the email carries; the appointment letter's has no button. Default: offer. */
  kind?: 'offer' | 'appointment';
}): BuiltOfferEmail {
  const { settings, facts, edition, letter, offerLink } = input;
  const values = offerLetterTokens(facts, edition);

  const subject = tidy(runsText(renderLetterText(settings.subject, values)).replace(/\s+/g, ' ')).trim() || `Offer of employment — ${facts.designation}`;
  const message = paragraphs(settings.message).map(part => tidyRuns(renderLetterText(part, values)));

  const company: OfferEmailCompany = input.company ?? { name: facts.companyName || '' };
  const companyName = (company.name || facts.companyName || '').trim();
  const headline = settings.headline
    .split('\n')
    .map(line => runsHtml(tidyRuns(renderLetterText(line, values))))
    .join('<br>');

  const appointment = input.kind === 'appointment';
  const body: string[] = [hrEmailBadge(appointment ? 'APPOINTMENT LETTER' : 'OFFER OF EMPLOYMENT')];
  for (const runs of message) body.push(`<p style="margin:0 0 12px;font-size:14px">${runsHtml(runs)}</p>`);
  if (offerLink && settings.buttonLabel.trim()) body.push(hrEmailButton(offerLink, settings.buttonLabel));
  if (settings.includeLetter) {
    body.push(
      `<div style="margin-top:24px;padding:24px;border:1px solid #e1e7f0;border-radius:12px;background:#ffffff;">${offerLetterHtml(letter, input.letterheadHtml)}</div>`,
    );
  }

  const html = renderHrEmailFrame({
    title: subject,
    company: { ...company, name: companyName },
    eyebrow: settings.eyebrow,
    headlineHtml: headline,
    subLine: `${appointment ? 'Appointment letter' : 'Offer of employment'} · ${emailInitials(companyName)}`,
    bodyHtml: body.join(''),
    footerLines: (input.signature || '').split('\n'),
  });

  const text = [
    ...message.map(runs => runsText(runs)),
    ...(offerLink ? ['', `${settings.buttonLabel}: ${offerLink}`] : []),
    ...(settings.includeLetter ? ['', '—'.repeat(20), '', offerLetterText(letter)] : []),
    ...(input.signature ? ['', input.signature] : []),
  ]
    .join('\n\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return { subject, html, text };
}
