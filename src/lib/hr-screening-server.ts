import 'server-only';

import { randomBytes } from 'node:crypto';
import { FieldValue, type DocumentReference } from 'firebase-admin/firestore';
import { ACTIVITY_MODULES } from '@/lib/activity-modules';
import { withUpdateAuditServer } from '@/lib/audit-fields-server';
import { companyEmailSignature, type CompanyProfile } from '@/lib/company-profile';
import { getCompanyProfile } from '@/lib/company-profile-server';
import { loadEmailLogo, mailAttachmentOf, publicEmailBase } from '@/lib/email-inline-images';
import { getFirebaseAdminFirestore } from '@/lib/firebase-admin';
import { recordHrActivity } from '@/lib/hr-activity-server';
import type { ScreeningInvite, ScreeningQuestion } from '@/lib/hr-recruitment-automation';
import { HR_COLLECTIONS, type ApplicationStage, type Candidate, type CandidateApplication, type HrRequirement } from '@/lib/hr-requirement';
import {
  buildScreeningAnswers,
  buildScreeningEmail,
  checkScreeningAnswers,
  screeningExpiry,
  screeningInviteState,
  screeningPageUrl,
  screeningProfilePatch,
  screeningQuestionsFor,
  screeningReminderDue,
  screeningTokenValues,
  screeningWhatsappText,
  whatsappChatUrl,
  whatsappNumber,
} from '@/lib/hr-screening';
import { loadHrServerSettings, type HrAdminDb, type HrServerSettings } from '@/lib/hr-settings-server';
import { sendEmail } from '@/lib/mail';
import { dispatchNotificationServer } from '@/lib/notifications-server';

/**
 * Screening without calling, on the server (Admin SDK): the half of src/lib/hr-screening.ts that
 * reads and writes. The link lives on the application (`candidateApplications/{id}.screeningInvite`)
 * and the answers beside it (`.screeningAnswers`); nothing here adds a collection.
 *
 * Used by /api/hr/screening/{link,portal}, by the careers site and Add to pipeline
 * (`autoSendScreeningLink`) and by the daily sweep /api/hr/sla (`sendDueScreeningReminders`).
 *
 * WhatsApp: with WHATSAPP_CLOUD_TOKEN, WHATSAPP_PHONE_NUMBER_ID and WHATSAPP_SCREENING_TEMPLATE set,
 * links and reminders go through the WhatsApp Business Cloud API as an approved template message
 * (body parameters: candidate name, designation, link). Without them HR gets a click-to-chat link
 * and sends the message from their own WhatsApp. The token is never logged or returned.
 */

export type ScreeningApplication = CandidateApplication & { isDeleted?: boolean | null };
export type ScreeningCandidate = Candidate & { isDeleted?: boolean | null };
export type ScreeningChannel = 'email' | 'whatsapp' | 'link';

export interface ScreeningActor {
  userId: string;
  userName: string;
}

/** Links and reminders the server sends by itself. */
export const SCREENING_SYSTEM_ACTOR: ScreeningActor = { userId: 'system:hr-screening', userName: 'Automatic screening' };

/** The candidate answering on their page: recorded as theirs, apart from SEL users. */
export const screeningPortalActor = (candidate: { id: string; name?: string | null }): ScreeningActor => ({
  userId: `candidate:${candidate.id}`,
  userName: `${candidate.name || 'Candidate'} (screening form)`,
});

/** Stages in which a candidate is still reminded to answer. */
const REMINDER_STAGES: ApplicationStage[] = ['NEW', 'SCREENING', 'SHORTLISTED'];

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const validScreeningEmail = (value: unknown): value is string => typeof value === 'string' && EMAIL_PATTERN.test(value.trim());

/** A plain object Firestore takes: undefined dropped at every depth (only for plain data, no sentinels). */
const plain = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/* ── WhatsApp Business Cloud API ──────────────────────────────────────────────────────────────── */

/** The Graph API version the messages endpoint is called on (v27.0 is current as of Nov 2026). */
export const WHATSAPP_GRAPH_VERSION = 'v27.0';

/** Whether the server can send WhatsApp messages itself: the token, the number id and the template are all set. */
export function whatsappApiConfigured(): boolean {
  return Boolean(
    process.env.WHATSAPP_CLOUD_TOKEN?.trim() && process.env.WHATSAPP_PHONE_NUMBER_ID?.trim() && process.env.WHATSAPP_SCREENING_TEMPLATE?.trim(),
  );
}

/** A template's body parameter: no new lines or tabs, no long runs of spaces (WhatsApp refuses them). */
const templateText = (value: string) => value.replace(/\s+/g, ' ').trim().slice(0, 900) || '-';

/**
 * Sends the approved screening template to `to` (digits with country code). The template's body has
 * three parameters, in order: the candidate's name, the designation, the link. Never throws.
 */
async function sendWhatsAppTemplate(to: string, parameters: [string, string, string]): Promise<{ ok: true } | { ok: false; error: string }> {
  const token = process.env.WHATSAPP_CLOUD_TOKEN?.trim();
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID?.trim();
  const template = process.env.WHATSAPP_SCREENING_TEMPLATE?.trim();
  if (!token || !phoneNumberId || !template) return { ok: false, error: 'WhatsApp is not set up on this server.' };
  try {
    const response = await fetch(`https://graph.facebook.com/${WHATSAPP_GRAPH_VERSION}/${encodeURIComponent(phoneNumberId)}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to,
        type: 'template',
        template: {
          name: template,
          language: { code: process.env.WHATSAPP_TEMPLATE_LANGUAGE?.trim() || 'en' },
          components: [{ type: 'body', parameters: parameters.map(text => ({ type: 'text', text: templateText(text) })) }],
        },
      }),
      signal: AbortSignal.timeout(20_000),
    });
    if (response.ok) return { ok: true };
    const data = (await response.json().catch(() => ({}))) as { error?: { message?: unknown; code?: unknown } };
    const reason = typeof data.error?.message === 'string' ? data.error.message.slice(0, 200) : `status ${response.status}`;
    console.error('[hr screening] WhatsApp refused the message', response.status, data.error?.code ?? '');
    return { ok: false, error: `WhatsApp refused it: ${reason}` };
  } catch (error) {
    console.error('[hr screening] WhatsApp could not be reached', error instanceof Error ? error.message : error);
    return { ok: false, error: 'WhatsApp could not be reached.' };
  }
}

/* ── reads ────────────────────────────────────────────────────────────────────────────────────── */

export async function loadScreeningApplication(db: HrAdminDb, applicationId: string) {
  if (!applicationId || applicationId.includes('/')) return null;
  const ref = db.collection(HR_COLLECTIONS.applications).doc(applicationId);
  const snapshot = await ref.get();
  if (!snapshot.exists) return null;
  const application = { ...(snapshot.data() as object), id: snapshot.id } as ScreeningApplication;
  if (application.isDeleted === true) return null;
  return { ref, application };
}

export async function findApplicationByScreeningToken(db: HrAdminDb, token: string) {
  const snapshot = await db.collection(HR_COLLECTIONS.applications).where('screeningInvite.token', '==', token).limit(1).get();
  if (snapshot.empty) return null;
  const entry = snapshot.docs[0];
  const application = { ...(entry.data() as object), id: entry.id } as ScreeningApplication;
  if (application.isDeleted === true || application.screeningInvite?.token !== token) return null;
  return { ref: entry.ref, application };
}

export async function loadScreeningCandidate(db: HrAdminDb, candidateId: string | undefined) {
  if (!candidateId || candidateId.includes('/')) return null;
  const ref = db.collection(HR_COLLECTIONS.candidates).doc(candidateId);
  const snapshot = await ref.get();
  if (!snapshot.exists) return null;
  const candidate = { ...(snapshot.data() as object), id: snapshot.id } as ScreeningCandidate;
  if (candidate.isDeleted === true) return null;
  return { ref, candidate };
}

export async function loadScreeningRequirement(db: HrAdminDb, requirementId: string | undefined): Promise<HrRequirement | null> {
  if (!requirementId || requirementId.includes('/')) return null;
  const snapshot = await db.collection(HR_COLLECTIONS.requirements).doc(requirementId).get();
  if (!snapshot.exists) return null;
  const requirement = { ...(snapshot.data() as object), id: snapshot.id } as HrRequirement & { isDeleted?: boolean };
  return requirement.isDeleted === true ? null : requirement;
}

/* ── the link ─────────────────────────────────────────────────────────────────────────────────── */

/** A new link with its questions frozen as they are now. Only defined values, ready for Firestore. */
export function newScreeningInvite(input: {
  questions: ScreeningQuestion[];
  actor: ScreeningActor;
  validityDays: number;
  now?: Date;
}): ScreeningInvite {
  const now = input.now ?? new Date();
  return plain({
    token: randomBytes(24).toString('hex'),
    status: 'SENT',
    questions: input.questions,
    createdAt: now.toISOString(),
    createdBy: input.actor.userId,
    createdByName: input.actor.userName,
    expiresAt: screeningExpiry(input.validityDays, now),
    sentVia: [],
    lastSentAt: null,
    emailError: null,
    remindersSent: 0,
    lastReminderAt: null,
    openedAt: null,
    submittedAt: null,
    closedAt: null,
  } satisfies ScreeningInvite);
}

/** One entry in HR's trail and the audit trail, on the application. Never throws. */
export async function logScreeningActivity(
  db: HrAdminDb,
  entry: {
    application: Pick<ScreeningApplication, 'id' | 'organizationId' | 'requirementId'>;
    action: string;
    summary: string;
    actor: ScreeningActor;
    newValue?: Record<string, unknown> | null;
  },
): Promise<void> {
  const byCandidate = entry.actor.userId.startsWith('candidate:');
  await recordHrActivity(db, {
    organizationId: entry.application.organizationId || 'default',
    entityType: 'application',
    entityId: entry.application.id,
    requirementId: entry.application.requirementId || null,
    action: entry.action,
    summary: entry.summary,
    newValue: entry.newValue ?? null,
    actor: entry.actor,
    candidateId: byCandidate ? entry.actor.userId : null,
    // The candidate's address carries their private token, so only the route is kept.
    pagePath: byCandidate ? '/screening' : null,
  }).catch(error => console.error('[hr screening] could not write the activity entry', error));
}

/**
 * The application's open link, or a new one written now (a closed, expired or answered link is
 * replaced, not revived; `regenerate` always makes a new one). The questions are frozen at creation:
 * the requirement's own, else HR Settings'.
 */
export async function ensureScreeningInvite(input: {
  ref: DocumentReference;
  application: ScreeningApplication;
  requirement: HrRequirement | null;
  settings: HrServerSettings;
  actor: ScreeningActor;
  regenerate?: boolean;
}): Promise<{ invite: ScreeningInvite; created: boolean }> {
  const current = input.application.screeningInvite ?? null;
  if (!input.regenerate && current && screeningInviteState(current) === 'open') return { invite: current, created: false };
  const invite = newScreeningInvite({
    questions: screeningQuestionsFor(input.requirement, input.settings.screening).questions,
    actor: input.actor,
    validityDays: input.settings.screening.linkValidityDays,
  });
  await input.ref.update({ screeningInvite: invite, ...withUpdateAuditServer(input.actor) });
  return { invite, created: true };
}

export interface ScreeningDelivery {
  emailSent: boolean;
  emailTo?: string;
  emailError?: string;
  whatsappSent: boolean;
  whatsappError?: string;
  /** Click-to-chat with the message filled in, for HR to send from their own WhatsApp. */
  whatsappUrl?: string;
  /** Whether the link counted as sent (lastSentAt moved, or a reminder recorded). */
  delivered: boolean;
}

/**
 * Sends the link — or a reminder — by the channels asked for, and records on the link what went:
 * `sentVia`, `lastSentAt` (a reminder: `remindersSent`, `lastReminderAt`), `emailError`. Never throws:
 * each channel's failure comes back worded for a person.
 *
 * 'whatsapp' goes through the WhatsApp API when the server has it; otherwise, when `manualWhatsapp`
 * (HR pressed Send in the dialog), HR gets the click-to-chat link and the link counts as sent by
 * WhatsApp. 'link' is a link HR copied and shared some other way.
 */
export async function deliverScreeningLink(
  db: HrAdminDb,
  input: {
    ref: DocumentReference;
    application: ScreeningApplication;
    candidate: ScreeningCandidate;
    requirement: HrRequirement | null;
    invite: ScreeningInvite;
    settings: HrServerSettings;
    baseUrl: string;
    actor: ScreeningActor;
    via: ScreeningChannel[];
    reminder?: boolean;
    /** HR's own wording for the email, instead of HR Settings'. */
    message?: string | null;
    manualWhatsapp?: boolean;
    now?: Date;
  },
): Promise<{ invite: ScreeningInvite; delivery: ScreeningDelivery }> {
  const now = input.now ?? new Date();
  const delivery: ScreeningDelivery = { emailSent: false, whatsappSent: false, delivered: false };
  const screening = input.settings.screening;
  const company = await getCompanyProfile().catch(() => null);
  const url = screeningPageUrl(input.baseUrl, input.invite.token);
  const designation = input.application.designation || input.requirement?.designation || '';
  const values = screeningTokenValues({
    candidateName: input.candidate.name || input.application.candidateName,
    designation,
    companyName: company?.legalName,
    url,
    expiresAt: input.invite.expiresAt,
  });
  const went = new Set<ScreeningChannel>();

  if (input.via.includes('email') && screening.email) {
    const to = (input.candidate.email || '').trim();
    if (!validScreeningEmail(to)) {
      delivery.emailError = 'There is no valid email address on the candidate’s record.';
    } else {
      const outcome = await sendScreeningEmail({
        to,
        subject: screening.emailSubject,
        message: (input.message || '').trim() || screening.emailMessage,
        values,
        url,
        questionCount: input.invite.questions?.length ?? 0,
        reminder: input.reminder === true,
        company,
        baseUrl: input.baseUrl,
      });
      if (outcome.ok) {
        delivery.emailSent = true;
        delivery.emailTo = to;
        went.add('email');
      } else delivery.emailError = outcome.error;
    }
  }

  if (input.via.includes('whatsapp') && screening.whatsapp) {
    const text = screeningWhatsappText(
      input.reminder ? `Reminder: ${screening.whatsappMessage}` : screening.whatsappMessage,
      values,
    );
    delivery.whatsappUrl = whatsappChatUrl(input.candidate.mobile || input.application.candidateMobile, text);
    const number = whatsappNumber(input.candidate.mobile || input.application.candidateMobile);
    if (whatsappApiConfigured()) {
      if (!number) delivery.whatsappError = 'The candidate’s mobile number cannot receive WhatsApp messages.';
      else {
        const outcome = await sendWhatsAppTemplate(number, [values.candidate, values.designation, url]);
        if (outcome.ok) {
          delivery.whatsappSent = true;
          went.add('whatsapp');
        } else delivery.whatsappError = outcome.error;
      }
    }
    // HR sends it from their own WhatsApp (no API, or the API failed and they use the link instead).
    if (!delivery.whatsappSent && input.manualWhatsapp) went.add('whatsapp');
  }

  if (input.via.includes('link')) went.add('link');

  delivery.delivered = went.size > 0;
  const stamp = now.toISOString();
  const update: Record<string, unknown> = {};
  if (input.via.includes('email') && screening.email) update['screeningInvite.emailError'] = delivery.emailSent ? null : delivery.emailError || null;
  if (delivery.delivered) {
    update['screeningInvite.sentVia'] = Array.from(new Set([...(input.invite.sentVia || []), ...went]));
    if (input.reminder) {
      update['screeningInvite.remindersSent'] = FieldValue.increment(1);
      update['screeningInvite.lastReminderAt'] = stamp;
    } else update['screeningInvite.lastSentAt'] = stamp;
  }
  if (Object.keys(update).length) await input.ref.update(update);

  const invite: ScreeningInvite = {
    ...input.invite,
    ...(update['screeningInvite.emailError'] !== undefined ? { emailError: (update['screeningInvite.emailError'] as string | null) ?? null } : {}),
    ...(delivery.delivered
      ? {
          sentVia: update['screeningInvite.sentVia'] as ScreeningInvite['sentVia'],
          ...(input.reminder
            ? { remindersSent: (input.invite.remindersSent || 0) + 1, lastReminderAt: stamp }
            : { lastSentAt: stamp }),
        }
      : {}),
  };

  const channels = [
    delivery.emailSent ? `email to ${delivery.emailTo}` : '',
    delivery.whatsappSent ? 'WhatsApp' : went.has('whatsapp') ? 'WhatsApp (sent by HR)' : '',
    went.has('link') ? 'a shared link' : '',
  ].filter(Boolean);
  const failures = [delivery.emailError ? `email failed: ${delivery.emailError}` : '', delivery.whatsappError ? `WhatsApp failed: ${delivery.whatsappError}` : '']
    .filter(Boolean)
    .join('; ');
  if (channels.length || failures) {
    const what = input.reminder ? 'Screening reminder' : 'Screening link';
    await logScreeningActivity(db, {
      application: input.application,
      action: channels.length ? `${what} sent` : `${what} failed`,
      summary: `${input.application.candidateName || 'Candidate'}: ${what.toLowerCase()} ${channels.length ? `sent by ${channels.join(' and ')}` : 'not sent'}${failures ? ` (${failures})` : ''}`,
      actor: input.actor,
      newValue: { via: [...went], expiresAt: input.invite.expiresAt },
    });
  }
  return { invite, delivery };
}

/** The designed email (full width, logo, "Answer the questions"). Never throws. */
async function sendScreeningEmail(input: {
  to: string;
  subject: string;
  message: string;
  values: Record<string, string>;
  url: string;
  questionCount: number;
  reminder: boolean;
  company: CompanyProfile | null;
  baseUrl: string;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    // The logo travels inside the email (a linked one never shows in Gmail when sent from localhost).
    const logo = await loadEmailLogo(input.company?.logoUrl, { bases: [publicEmailBase(), input.baseUrl] });
    const email = buildScreeningEmail({
      subject: input.subject,
      message: input.message,
      values: input.values,
      url: input.url,
      questionCount: input.questionCount,
      reminder: input.reminder,
      company: { name: input.company?.legalName || input.values.company || '', tagline: input.company?.tagline || '', logoUrl: logo.src },
      signature: input.company ? companyEmailSignature(input.company) : undefined,
    });
    const result = (await sendEmail({
      to: input.to,
      ...(logo.image ? { attachments: [mailAttachmentOf(logo.image)] } : {}),
      ...(input.company?.email ? { replyTo: input.company.email } : {}),
      subject: email.subject,
      html: email.html,
      text: email.text,
    })) as { success?: boolean; error?: unknown } | undefined;
    // The shared mailer answers { success, error }; anything else (a stub) counts as sent.
    if (result && result.success === false) return { ok: false, error: String(result.error || 'the mail server refused it').slice(0, 300) };
    return { ok: true };
  } catch (error) {
    console.error('[hr screening] the email could not be sent', error);
    return { ok: false, error: 'The email could not be sent.' };
  }
}

/* ── the candidate's answers ──────────────────────────────────────────────────────────────────── */

export type ScreeningSubmitOutcome =
  | { ok: true; submittedAt: string; application: ScreeningApplication; candidate: ScreeningCandidate | null; movedToScreening: boolean; profileFields: string[] }
  | { ok: false; status: number; error: string; state?: 'invalid' | 'expired' | 'closed' | 'submitted'; errors?: Record<string, string> };

/**
 * Stores the candidate's answers, once: checked against the link's frozen questions, the link set to
 * SUBMITTED, the profile updated as HR Settings says, and a New application moved to Screening when
 * that is on. In one transaction, so a double submit stores one set.
 */
export async function submitScreeningAnswers(
  db: HrAdminDb,
  input: { ref: DocumentReference; token: string; raw: unknown; now?: Date },
): Promise<ScreeningSubmitOutcome> {
  const now = input.now ?? new Date();
  return db.runTransaction(async transaction => {
    const snapshot = await transaction.get(input.ref);
    if (!snapshot.exists) return { ok: false, status: 404, error: 'invalid', state: 'invalid' } as const;
    const application = { ...(snapshot.data() as object), id: snapshot.id } as ScreeningApplication;
    const invite = application.screeningInvite;
    if (application.isDeleted === true || !invite || invite.token !== input.token) return { ok: false, status: 404, error: 'invalid', state: 'invalid' } as const;

    const settings = await loadHrServerSettings(db, application.organizationId);
    const state = settings.screening.enabled ? screeningInviteState(invite, now) : 'closed';
    if (state === 'submitted') return { ok: false, status: 409, error: 'submitted', state: 'submitted' } as const;
    if (state === 'expired') return { ok: false, status: 410, error: 'expired', state: 'expired' } as const;
    if (state !== 'open') return { ok: false, status: 410, error: 'closed', state: 'closed' } as const;

    const check = checkScreeningAnswers(invite.questions || [], input.raw, { ctcBasis: settings.ctcBasis });
    if (Object.keys(check.errors).length) {
      return { ok: false, status: 422, error: 'Some answers need another look.', errors: check.errors } as const;
    }

    const candidateRef = application.candidateId ? db.collection(HR_COLLECTIONS.candidates).doc(application.candidateId) : null;
    const candidateSnapshot = candidateRef ? await transaction.get(candidateRef) : null;
    const candidate =
      candidateSnapshot?.exists && (candidateSnapshot.data() as { isDeleted?: boolean }).isDeleted !== true
        ? ({ ...(candidateSnapshot.data() as object), id: candidateSnapshot.id } as ScreeningCandidate)
        : null;

    const submittedAt = now.toISOString();
    const answers = plain(buildScreeningAnswers(check.answers, submittedAt));
    const actor = screeningPortalActor({ id: application.candidateId || application.id, name: candidate?.name || application.candidateName });
    const move = settings.screening.moveToScreening && application.stage === 'NEW';

    transaction.update(input.ref, {
      screeningAnswers: answers,
      'screeningInvite.status': 'SUBMITTED',
      'screeningInvite.submittedAt': submittedAt,
      ...(move
        ? {
            stage: 'SCREENING',
            previousStage: 'NEW',
            stagesReached: Array.from(new Set([...(application.stagesReached || ['NEW']), 'SCREENING'])),
            stageChangedAt: FieldValue.serverTimestamp(),
            stageChangedBy: actor.userId,
          }
        : {}),
      ...withUpdateAuditServer(actor),
    });

    const patch = candidate ? screeningProfilePatch(candidate, answers.profile, settings.screening.updateProfile) : {};
    if (candidateRef && Object.keys(patch).length) transaction.update(candidateRef, { ...patch, ...withUpdateAuditServer(actor) });

    return {
      ok: true,
      submittedAt,
      application: { ...application, screeningAnswers: answers },
      candidate,
      movedToScreening: move,
      profileFields: Object.keys(patch),
    } as const;
  });
}

/** After a submission: HR's trail, and an in-app note to the requirement's recruiters. Never throws. */
export async function announceScreeningAnswers(
  db: HrAdminDb,
  input: { application: ScreeningApplication; candidate: ScreeningCandidate | null; movedToScreening: boolean; profileFields: string[] },
): Promise<void> {
  const { application } = input;
  const name = input.candidate?.name || application.candidateName || 'The candidate';
  const actor = screeningPortalActor({ id: application.candidateId || application.id, name });
  await logScreeningActivity(db, {
    application,
    action: 'Screening answers received',
    summary: `${name} answered the screening questions${input.movedToScreening ? ' · moved to Screening' : ''}${
      input.profileFields.length ? ` · profile updated (${input.profileFields.join(', ')})` : ''
    }`,
    actor,
    newValue: { answers: application.screeningAnswers?.answers.length ?? 0, movedToScreening: input.movedToScreening },
  });
  try {
    const requirement = await loadScreeningRequirement(db, application.requirementId);
    const recipients = Array.from(
      new Set([requirement?.primaryRecruiterId, requirement?.secondaryRecruiterId, application.recruiterId].filter((id): id is string => Boolean(id))),
    );
    if (!recipients.length) return;
    await dispatchNotificationServer(
      { userIds: recipients },
      {
        type: 'hr_screening_answered',
        title: 'Screening answers received',
        body: `${name} answered the screening questions for ${application.designation || requirement?.designation || 'the position'}${
          application.requirementNumber ? ` (${application.requirementNumber})` : ''
        }.`,
        module: ACTIVITY_MODULES.HR_RECRUITMENT,
        severity: 'INFO',
        itemId: application.id,
        ...(application.applicationNumber ? { itemRef: application.applicationNumber } : {}),
        link: application.requirementId ? `/hr/requirements/${application.requirementId}` : '/hr/pipeline',
        ...(application.organizationId ? { organizationId: application.organizationId } : {}),
      },
    );
  } catch (error) {
    console.error('[hr screening] could not notify the recruiter', error);
  }
}

/* ── automatic sending and reminders ──────────────────────────────────────────────────────────── */

/**
 * Sends a screening link to a new application's candidate when `screening.enabled` and
 * `screening.autoSend` are on. Never throws: a failure is logged and the caller carries on.
 *
 * Only by channels the server can use by itself: email, and WhatsApp through the API. An application
 * that already has a link, or a candidate who can be reached by neither, is left for HR.
 */
export async function autoSendScreeningLink(input: { organizationId: string; applicationId: string; baseUrl: string }): Promise<void> {
  try {
    const db = getFirebaseAdminFirestore();
    const settings = await loadHrServerSettings(db, input.organizationId);
    if (!settings.screening.enabled || !settings.screening.autoSend) return;
    const found = await loadScreeningApplication(db, input.applicationId);
    if (!found) return;
    const { ref, application } = found;
    if (application.organizationId && input.organizationId && application.organizationId !== input.organizationId) return;
    if (application.screeningInvite?.token) return;
    if (application.stage !== 'NEW' && application.stage !== 'SCREENING') return;
    const candidateFound = await loadScreeningCandidate(db, application.candidateId);
    if (!candidateFound) return;
    const { candidate } = candidateFound;

    const via: ScreeningChannel[] = [];
    if (settings.screening.email && validScreeningEmail(candidate.email)) via.push('email');
    if (settings.screening.whatsapp && whatsappApiConfigured() && whatsappNumber(candidate.mobile || application.candidateMobile)) via.push('whatsapp');
    if (!via.length) return;

    const requirement = await loadScreeningRequirement(db, application.requirementId);
    const { invite } = await ensureScreeningInvite({ ref, application, requirement, settings, actor: SCREENING_SYSTEM_ACTOR });
    await deliverScreeningLink(db, {
      ref,
      application: { ...application, screeningInvite: invite },
      candidate,
      requirement,
      invite,
      settings,
      baseUrl: input.baseUrl,
      actor: SCREENING_SYSTEM_ACTOR,
      via,
    });
  } catch (error) {
    console.error('[hr screening] the automatic screening link failed', input.applicationId, error);
  }
}

/**
 * The daily sweep's part (/api/hr/sla): reminders for links not yet answered, on the days HR
 * Settings › Screening sets, by email (and WhatsApp when the API is set up). Never throws.
 */
export async function sendDueScreeningReminders(db: HrAdminDb, input: { baseUrl: string; now?: Date }): Promise<{ sent: number }> {
  const now = input.now ?? new Date();
  let sent = 0;
  try {
    const snapshot = await db.collection(HR_COLLECTIONS.applications).where('screeningInvite.status', 'in', ['SENT', 'OPENED']).get();
    const settingsByOrganization = new Map<string, Promise<HrServerSettings>>();
    const requirements = new Map<string, Promise<HrRequirement | null>>();

    for (const entry of snapshot.docs) {
      try {
        const application = { ...(entry.data() as object), id: entry.id } as ScreeningApplication;
        if (application.isDeleted === true || !REMINDER_STAGES.includes(application.stage)) continue;
        const organizationId = application.organizationId || 'default';
        if (!settingsByOrganization.has(organizationId)) settingsByOrganization.set(organizationId, loadHrServerSettings(db, organizationId));
        const settings = await settingsByOrganization.get(organizationId)!;
        if (!settings.screening.enabled || !settings.screening.reminders) continue;
        const invite = application.screeningInvite;
        if (!invite || !screeningReminderDue(invite, settings.screening, now)) continue;

        const candidateFound = await loadScreeningCandidate(db, application.candidateId);
        if (!candidateFound) continue;
        const { candidate } = candidateFound;
        const via: ScreeningChannel[] = [];
        if (settings.screening.email && validScreeningEmail(candidate.email)) via.push('email');
        if (settings.screening.whatsapp && whatsappApiConfigured() && whatsappNumber(candidate.mobile || application.candidateMobile)) via.push('whatsapp');
        if (!via.length) continue;

        const requirementId = application.requirementId || '';
        if (!requirements.has(requirementId)) requirements.set(requirementId, loadScreeningRequirement(db, requirementId).catch(() => null));
        const { delivery } = await deliverScreeningLink(db, {
          ref: entry.ref,
          application,
          candidate,
          requirement: await requirements.get(requirementId)!,
          invite,
          settings,
          baseUrl: input.baseUrl,
          actor: SCREENING_SYSTEM_ACTOR,
          via,
          reminder: true,
          now,
        });
        if (delivery.delivered) sent += 1;
      } catch (error) {
        console.error('[hr screening] a reminder failed', entry.id, error);
      }
    }
  } catch (error) {
    console.error('[hr screening] the reminder sweep failed', error);
  }
  return { sent };
}
