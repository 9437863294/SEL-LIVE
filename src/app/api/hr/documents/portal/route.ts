import { NextResponse } from 'next/server';
import { FieldValue } from 'firebase-admin/firestore';
import { getCompanyProfile } from '@/lib/company-profile-server';
import { getFirebaseAdminFirestore } from '@/lib/firebase-admin';
import { DOCUMENT_PORTAL_TOKEN_PATTERN, documentPortalState } from '@/lib/hr-document-portal';
import {
  buildDocumentPortalView,
  candidateDocumentContext,
  candidatePortalActor,
  findCandidateByPortalToken,
  loadCandidateDocuments,
  loadPortalSettings,
  logPortalActivity,
} from '@/lib/hr-document-portal-server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NOT_VALID = 'This link is not valid. Check that you opened the whole address from the email, or ask HR to send it again.';
const EXPIRED = 'This link has expired — ask HR for a new one.';
const CLOSED = 'HR has closed this link. If you still need to send a document, please contact HR.';

/**
 * `GET /api/hr/documents/portal?token=…` — the candidate's document page (src/lib/hr-document-portal.ts).
 *
 * Public: the token is the only credential, and the answer carries only what the candidate is
 * entitled to see — their name, the position, what is asked for, and the names of the files they
 * sent. Never file paths, emails, HR's internal fields, or anything of another candidate. The
 * company profile comes along for the page's letterhead (it is public on the sign-in page anyway).
 */
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const token = params.get('token')?.trim().toLowerCase() || '';
  // The page reloads itself after each upload; only a real visit counts as "opened".
  const refresh = params.get('refresh') === '1';
  const company = await getCompanyProfile().catch(() => null);
  if (!DOCUMENT_PORTAL_TOKEN_PATTERN.test(token)) {
    return NextResponse.json({ error: NOT_VALID, state: 'invalid', company }, { status: 404 });
  }

  try {
    const db = getFirebaseAdminFirestore();
    const found = await findCandidateByPortalToken(db, token);
    if (!found) return NextResponse.json({ error: NOT_VALID, state: 'invalid', company }, { status: 404 });
    const { ref, candidate } = found;
    const portal = candidate.documentPortal!;

    const { portal: settings } = await loadPortalSettings(db, candidate.organizationId);
    const state = settings.enabled ? documentPortalState(portal) : 'closed';
    if (state === 'expired') return NextResponse.json({ error: EXPIRED, state, company }, { status: 410 });
    if (state !== 'open') return NextResponse.json({ error: CLOSED, state: 'closed', company }, { status: 410 });

    const [context, items] = await Promise.all([
      candidateDocumentContext(db, candidate.organizationId, candidate.id),
      loadCandidateDocuments(db, candidate.organizationId, candidate.id),
    ]);

    // Best effort: HR sees "opened" on the candidate's documents page.
    if (!refresh) ref
      .update({ 'documentPortal.lastOpenedAt': new Date().toISOString(), 'documentPortal.openCount': FieldValue.increment(1) })
      .catch(error => console.error('[hr/documents/portal] could not record the visit', error));

    return NextResponse.json(
      {
        view: buildDocumentPortalView({ candidate, context, portal, settings, company, items }),
        company,
      },
      { headers: { 'cache-control': 'private, no-store' } },
    );
  } catch (error) {
    console.error('[hr/documents/portal] failed', error);
    return NextResponse.json({ error: 'Your documents could not be loaded. Please try again in a minute.', company }, { status: 500 });
  }
}

/**
 * `POST /api/hr/documents/portal { token, action: 'submit' }` — the candidate's "Submit documents":
 * they tell HR they have sent everything. Files are saved as they are picked, so this sends nothing
 * itself; it records when they said so (shown on the candidate's documents page in HR) and leaves an
 * HR activity entry. Token only, like the rest of the page; repeating it just moves the time on.
 */
export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { token?: unknown; action?: unknown } | null;
  const token = typeof body?.token === 'string' ? body.token.trim().toLowerCase() : '';
  if (body?.action !== 'submit') return NextResponse.json({ error: 'Unknown request.' }, { status: 400 });
  if (!DOCUMENT_PORTAL_TOKEN_PATTERN.test(token)) return NextResponse.json({ error: NOT_VALID, state: 'invalid' }, { status: 404 });

  try {
    const db = getFirebaseAdminFirestore();
    const found = await findCandidateByPortalToken(db, token);
    if (!found) return NextResponse.json({ error: NOT_VALID, state: 'invalid' }, { status: 404 });
    const { ref, candidate } = found;
    const { portal: settings } = await loadPortalSettings(db, candidate.organizationId);
    const state = settings.enabled ? documentPortalState(candidate.documentPortal) : 'closed';
    if (state === 'expired') return NextResponse.json({ error: EXPIRED, state }, { status: 410 });
    if (state !== 'open') return NextResponse.json({ error: CLOSED, state: 'closed' }, { status: 410 });

    const items = await loadCandidateDocuments(db, candidate.organizationId, candidate.id);
    const live = items.filter(row => row.isDeleted !== true);
    const sent = live.filter(row => (row.files?.length ?? 0) > 0).length;
    const submittedAt = new Date().toISOString();
    await ref.update({
      'documentPortal.submittedAt': submittedAt,
      'documentPortal.submittedCount': FieldValue.increment(1),
    });
    await logPortalActivity(db, {
      organizationId: candidate.organizationId,
      entityType: 'candidate',
      entityId: candidate.id,
      action: 'Candidate submitted documents',
      summary: `${candidate.name || 'The candidate'} marked their documents as submitted (${sent} of ${live.length} with files)`,
      actor: candidatePortalActor(candidate),
    });
    return NextResponse.json({ ok: true, submittedAt });
  } catch (error) {
    console.error('[hr/documents/portal] submit failed', error);
    return NextResponse.json({ error: 'That did not go through. Please try again in a minute.' }, { status: 500 });
  }
}
