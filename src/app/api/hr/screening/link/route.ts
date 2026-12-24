import { NextResponse } from 'next/server';
import { AccessDeniedError, accessErrorResponse, authenticateAccess, requireAccess } from '@/lib/access-control-server';
import { withUpdateAuditServer } from '@/lib/audit-fields-server';
import { getFirebaseAdminFirestore } from '@/lib/firebase-admin';
import { publicBaseUrl } from '@/lib/hr-document-portal-server';
import type { ScreeningInvite } from '@/lib/hr-recruitment-automation';
import { screeningExpiry, screeningInviteState, screeningPageUrl } from '@/lib/hr-screening';
import {
  deliverScreeningLink,
  ensureScreeningInvite,
  loadScreeningApplication,
  loadScreeningCandidate,
  loadScreeningRequirement,
  logScreeningActivity,
  whatsappApiConfigured,
  type ScreeningChannel,
} from '@/lib/hr-screening-server';
import { loadHrServerSettings } from '@/lib/hr-settings-server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type LinkAction = 'create' | 'send' | 'remind' | 'close' | 'reopen' | 'regenerate';
const ACTIONS: readonly LinkAction[] = ['create', 'send', 'remind', 'close', 'reopen', 'regenerate'];
const CHANNELS: readonly ScreeningChannel[] = ['email', 'whatsapp', 'link'];
const SWITCHED_OFF = 'Screening links are switched off in HR Settings › AI & automation.';

/**
 * `GET /api/hr/screening/link` — whether this server can send WhatsApp messages itself (the
 * WhatsApp Business API is set up), for the Send dialog and HR Settings. Never the credentials.
 */
export async function GET(request: Request) {
  try {
    const context = await authenticateAccess(request);
    requireAccess(context, 'HR & Recruitment', 'View Module');
    return NextResponse.json({ whatsappApi: whatsappApiConfigured() });
  } catch (error) {
    const { message, status } = accessErrorResponse(error);
    return NextResponse.json({ error: message }, { status });
  }
}

/**
 * `POST /api/hr/screening/link { applicationId, action, via?, message? }` — the candidate's screening
 * link (src/lib/hr-screening.ts), from Pipeline › Send screening form. Needs Pipeline › Screen.
 *
 * - `create`: the open link, or a new one (questions frozen now); nothing is sent.
 * - `send`: the same, then sent by `via` (email, whatsapp, link = HR shares the address themselves).
 * - `remind`: a reminder on the open link by `via`.
 * - `close` / `reopen` (a fresh expiry when it had run out) / `regenerate` (a new address and the
 *   current questions; the old address stops working).
 *
 * Answers `{ invite, url, whatsappUrl?, emailSent?, emailError?, whatsappSent?, whatsappError?, whatsappApi }`.
 */
export async function POST(request: Request) {
  let context;
  try {
    context = await authenticateAccess(request);
    requireAccess(context, 'HR & Recruitment', 'View Module');
    requireAccess(context, 'HR & Recruitment.Pipeline', 'Screen');
  } catch (error) {
    const { message, status } = accessErrorResponse(error);
    return NextResponse.json({ error: message }, { status });
  }

  try {
    const body = (await request.json().catch(() => null)) as {
      applicationId?: unknown;
      action?: unknown;
      via?: unknown;
      message?: unknown;
    } | null;
    const applicationId = typeof body?.applicationId === 'string' ? body.applicationId.trim() : '';
    const action = body?.action as LinkAction;
    if (!applicationId) throw new AccessDeniedError('Which application?', 400);
    if (!ACTIONS.includes(action)) throw new AccessDeniedError('Unknown action.', 400);
    const rawVia: unknown = body?.via;
    const via = Array.isArray(rawVia) ? CHANNELS.filter(channel => rawVia.includes(channel)) : [];
    const message = typeof body?.message === 'string' ? body.message.trim().slice(0, 4000) : null;

    const db = getFirebaseAdminFirestore();
    const found = await loadScreeningApplication(db, applicationId);
    if (!found) throw new AccessDeniedError('Application not found.', 404);
    const { ref, application } = found;
    if (application.organizationId && context.organizationId && application.organizationId !== context.organizationId) {
      throw new AccessDeniedError('Application not found.', 404);
    }
    const organizationId = application.organizationId || context.organizationId;
    const settings = await loadHrServerSettings(db, organizationId);
    if (!settings.screening.enabled && action !== 'close') throw new AccessDeniedError(SWITCHED_OFF, 403);

    const actor = { userId: context.userId, userName: context.userName };
    const baseUrl = publicBaseUrl(request);
    const current = application.screeningInvite ?? null;
    const state = screeningInviteState(current);
    const reply = (invite: ScreeningInvite | null, extra: object = {}) =>
      NextResponse.json({
        ok: true,
        invite,
        url: invite ? screeningPageUrl(baseUrl, invite.token) : null,
        whatsappApi: whatsappApiConfigured(),
        ...extra,
      });

    if (action === 'close') {
      if (!current) throw new AccessDeniedError('This application has no screening link.', 404);
      if (state === 'submitted') throw new AccessDeniedError('The candidate has already answered; there is nothing to close.', 409);
      const closedAt = new Date().toISOString();
      await ref.update({ 'screeningInvite.status': 'CLOSED', 'screeningInvite.closedAt': closedAt, ...withUpdateAuditServer(actor) });
      await logScreeningActivity(db, {
        application,
        action: 'Screening link closed',
        summary: `${application.candidateName || 'Candidate'}: screening link closed`,
        actor,
      });
      return reply({ ...current, status: 'CLOSED', closedAt });
    }

    if (action === 'reopen') {
      if (!current) throw new AccessDeniedError('This application has no screening link.', 404);
      if (state === 'submitted') throw new AccessDeniedError('The candidate has already answered. Make a new link to ask again.', 409);
      if (state === 'open') return reply(current);
      const status: ScreeningInvite['status'] = current.openedAt ? 'OPENED' : 'SENT';
      const expiresAt =
        state === 'expired' || (current.expiresAt && Date.parse(current.expiresAt) <= Date.now())
          ? screeningExpiry(settings.screening.linkValidityDays)
          : current.expiresAt;
      await ref.update({
        'screeningInvite.status': status,
        'screeningInvite.closedAt': null,
        'screeningInvite.expiresAt': expiresAt,
        ...withUpdateAuditServer(actor),
      });
      await logScreeningActivity(db, {
        application,
        action: 'Screening link reopened',
        summary: `${application.candidateName || 'Candidate'}: screening link reopened${expiresAt ? ` until ${expiresAt.slice(0, 10)}` : ''}`,
        actor,
      });
      return reply({ ...current, status, closedAt: null, expiresAt });
    }

    const [candidateFound, requirement] = await Promise.all([
      loadScreeningCandidate(db, application.candidateId),
      loadScreeningRequirement(db, application.requirementId),
    ]);
    if (!candidateFound) throw new AccessDeniedError('The candidate’s record was not found.', 404);
    const { candidate } = candidateFound;

    if (action === 'remind') {
      if (!current || state !== 'open') throw new AccessDeniedError('There is no open screening link to remind about. Send a new one.', 409);
      if (!via.length) throw new AccessDeniedError('Choose how to send the reminder.', 400);
      const { invite, delivery } = await deliverScreeningLink(db, {
        ref,
        application,
        candidate,
        requirement,
        invite: current,
        settings,
        baseUrl,
        actor,
        via,
        reminder: true,
        message,
        manualWhatsapp: true,
      });
      return reply(invite, delivery);
    }

    // create, send, regenerate
    const { invite: ensured, created } = await ensureScreeningInvite({
      ref,
      application,
      requirement,
      settings,
      actor,
      regenerate: action === 'regenerate',
    });
    if (created) {
      await logScreeningActivity(db, {
        application,
        action: action === 'regenerate' ? 'Screening link replaced' : 'Screening link created',
        summary: `${application.candidateName || 'Candidate'}: screening link ${action === 'regenerate' ? 'replaced' : 'created'} · ${ensured.questions.length} question${
          ensured.questions.length === 1 ? '' : 's'
        }`,
        actor,
        newValue: { expiresAt: ensured.expiresAt, questions: ensured.questions.length },
      });
    }
    if (action !== 'send') return reply(ensured, { created });
    if (!via.length) throw new AccessDeniedError('Choose how to send the link.', 400);

    const { invite, delivery } = await deliverScreeningLink(db, {
      ref,
      application: { ...application, screeningInvite: ensured },
      candidate,
      requirement,
      invite: ensured,
      settings,
      baseUrl,
      actor,
      via,
      message,
      manualWhatsapp: true,
    });
    return reply(invite, { ...delivery, created });
  } catch (error) {
    const { message, status } = accessErrorResponse(error);
    if (status === 500) console.error('[hr/screening/link] failed', error);
    return NextResponse.json({ error: status === 500 ? 'The screening link could not be changed.' : message }, { status });
  }
}
