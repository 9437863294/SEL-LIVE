import { NextResponse } from 'next/server';
import {
  AccessDeniedError,
  accessErrorResponse,
  authenticateAccess,
  requireAccess,
} from '@/lib/access-control-server';
import { getCompanyProfile } from '@/lib/company-profile-server';
import { getFirebaseAdminFirestore } from '@/lib/firebase-admin';
import { isEmailAddress } from '@/lib/hr-offer-email';
import type { DocumentEmailRequest } from '@/lib/hr-document-portal';
import {
  candidateDocumentContext,
  ensureOpenDocumentPortal,
  loadCandidate,
  loadCandidateDocuments,
  loadPortalSettings,
  publicBaseUrl,
  sendDocumentPortalEmail,
} from '@/lib/hr-document-portal-server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * `POST /api/hr/documents/email` — `{ candidateId, to? }`: emails the candidate their upload link —
 * HR's message, the button, and what is still wanted — through the app's mail transport. Creates
 * the link first when none is open. The outcome is written on the link (so the documents page shows
 * "emailed to … on …" or why not) and into the HR activity trail. Needs Pre-Joining › Send Reminder.
 */
export async function POST(request: Request) {
  let context;
  try {
    context = await authenticateAccess(request);
    requireAccess(context, 'HR & Recruitment', 'View Module');
    requireAccess(context, 'HR & Recruitment.Pre-Joining', 'Send Reminder');
  } catch (error) {
    const { message, status } = accessErrorResponse(error);
    return NextResponse.json({ error: message }, { status });
  }

  try {
    const body = (await request.json().catch(() => null)) as Partial<DocumentEmailRequest> | null;
    const candidateId = typeof body?.candidateId === 'string' ? body.candidateId.trim() : '';
    if (!candidateId) throw new AccessDeniedError('Which candidate?', 400);

    const db = getFirebaseAdminFirestore();
    const found = await loadCandidate(db, candidateId);
    if (!found) throw new AccessDeniedError('Candidate not found.', 404);
    const { ref, candidate } = found;
    if (candidate.organizationId && context.organizationId && candidate.organizationId !== context.organizationId) {
      throw new AccessDeniedError('Candidate not found.', 404);
    }
    const organizationId = candidate.organizationId || context.organizationId;

    const requested = typeof body?.to === 'string' ? body.to.trim() : '';
    const to = requested || candidate.email || '';
    if (!to) throw new AccessDeniedError('The candidate has no email address. Add one to their record, or type it in.', 422);
    if (!isEmailAddress(to)) throw new AccessDeniedError(`“${to}” is not an email address.`, 422);

    const { portal: settings } = await loadPortalSettings(db, organizationId);
    if (!settings.enabled) throw new AccessDeniedError('Candidate upload links are switched off in HR Settings › Documents.', 409);

    const actor = { userId: context.userId, userName: context.userName };
    const [{ portal, created }, company, documentContext, items] = await Promise.all([
      ensureOpenDocumentPortal({ candidateRef: ref, candidate, settings, actor }),
      getCompanyProfile().catch(() => null),
      candidateDocumentContext(db, organizationId, candidate.id),
      loadCandidateDocuments(db, organizationId, candidate.id),
    ]);

    const outcome = await sendDocumentPortalEmail(db, {
      candidateRef: ref,
      candidate: { ...candidate, documentPortal: portal },
      portal,
      to,
      settings,
      company,
      baseUrl: publicBaseUrl(request),
      actor,
      context: documentContext,
      items,
    });
    if (!outcome.ok) return NextResponse.json({ error: outcome.error, url: outcome.url }, { status: 502 });

    const wanted = items.filter(item => item.status !== 'VERIFIED' && item.status !== 'WAIVED').length;
    const notes = [
      created ? 'A new upload link was created for this email.' : '',
      items.length === 0
        ? portal.allowAdditions
          ? 'Nothing is on the list yet, so the candidate can only add documents of their own.'
          : 'Nothing is on the list yet. Add the documents you need before the candidate opens the link.'
        : '',
      items.length > 0 && wanted === 0 ? 'Every document is already settled.' : '',
    ].filter(Boolean);
    return NextResponse.json({ ok: true, to: outcome.to, url: outcome.url, note: notes.join(' ') || undefined });
  } catch (error) {
    const { message, status } = accessErrorResponse(error);
    if (status === 500) console.error('[hr/documents/email] failed', error);
    return NextResponse.json({ error: status === 500 ? 'The email could not be sent.' : message }, { status });
  }
}
