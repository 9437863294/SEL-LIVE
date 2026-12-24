import { NextResponse } from 'next/server';
import { getCompanyProfile } from '@/lib/company-profile-server';
import { getFirebaseAdminFirestore } from '@/lib/firebase-admin';
import { SCREENING_TOKEN_PATTERN, buildScreeningPortalView, screeningInviteState } from '@/lib/hr-screening';
import {
  announceScreeningAnswers,
  findApplicationByScreeningToken,
  loadScreeningCandidate,
  loadScreeningRequirement,
  submitScreeningAnswers,
} from '@/lib/hr-screening-server';
import { loadHrServerSettings } from '@/lib/hr-settings-server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NOT_VALID = 'This link is not valid. Check that you opened the whole address from the message, or ask HR to send it again.';
const EXPIRED = 'This link has expired. If you would still like to answer, please ask HR for a new link.';
const CLOSED = 'HR has closed this link. If you have a question about your application, please contact HR.';
const ANSWERED = 'You have already sent your answers. Thank you — HR will be in touch.';
const NO_STORE = { 'cache-control': 'private, no-store' };

/** Largest request body accepted: the answers are short. */
const MAX_BODY_BYTES = 64 * 1024;

/**
 * `GET /api/hr/screening/portal?token=…` — the candidate's screening page (src/lib/hr-screening.ts).
 *
 * Public: the token is the only credential, and the answer carries only what the page needs — the
 * candidate's first name, the position, the questions and the intro. Never their contact details,
 * HR's notes, where answers go, or anything about another candidate. The company profile comes along
 * for the letterhead (it is public on the sign-in page anyway). The first visit marks the link Opened.
 */
export async function GET(request: Request) {
  const token = new URL(request.url).searchParams.get('token')?.trim().toLowerCase() || '';
  const company = await getCompanyProfile().catch(() => null);
  if (!SCREENING_TOKEN_PATTERN.test(token)) return NextResponse.json({ error: NOT_VALID, state: 'invalid', company }, { status: 404, headers: NO_STORE });

  try {
    const db = getFirebaseAdminFirestore();
    const found = await findApplicationByScreeningToken(db, token);
    if (!found) return NextResponse.json({ error: NOT_VALID, state: 'invalid', company }, { status: 404, headers: NO_STORE });
    const { ref, application } = found;
    const invite = application.screeningInvite!;
    const settings = await loadHrServerSettings(db, application.organizationId);
    const state = screeningInviteState(invite);
    // A switched-off feature closes open links; an answered one still shows its thank-you.
    if (state === 'expired') return NextResponse.json({ error: EXPIRED, state, company }, { status: 410, headers: NO_STORE });
    if (state === 'closed' || (state === 'open' && !settings.screening.enabled)) {
      return NextResponse.json({ error: CLOSED, state: 'closed', company }, { status: 410, headers: NO_STORE });
    }

    const [candidateFound, requirement] = await Promise.all([
      loadScreeningCandidate(db, application.candidateId),
      application.designation ? Promise.resolve(null) : loadScreeningRequirement(db, application.requirementId),
    ]);

    if (state === 'open' && invite.status === 'SENT') {
      // Best effort: HR sees "Opened" on the pipeline card.
      ref
        .update({ 'screeningInvite.status': 'OPENED', 'screeningInvite.openedAt': new Date().toISOString() })
        .catch(error => console.error('[hr/screening/portal] could not record the visit', error));
    }

    const view = buildScreeningPortalView({
      invite,
      candidateName: candidateFound?.candidate.name || application.candidateName,
      designation: application.designation || requirement?.designation || null,
      companyName: company?.legalName,
      pageIntro: settings.screening.pageIntro,
      ctcBasis: settings.ctcBasis,
    });
    return NextResponse.json({ view, company }, { headers: NO_STORE });
  } catch (error) {
    console.error('[hr/screening/portal] failed', error);
    return NextResponse.json({ error: 'The questions could not be loaded. Please try again in a minute.', company }, { status: 500, headers: NO_STORE });
  }
}

/**
 * `POST /api/hr/screening/portal { token, answers: { [questionId]: value } }` — the candidate's one
 * submission. Checked on the server against the link's own questions; refused after expiry, once
 * closed, or once answered. Stores the answers, updates the profile as HR Settings says, moves a New
 * application to Screening when that is on, and tells the recruiter.
 */
export async function POST(request: Request) {
  const length = Number(request.headers.get('content-length') || 0);
  if (length > MAX_BODY_BYTES) return NextResponse.json({ error: 'That is too much text. Please shorten your answers.' }, { status: 413 });
  const body = (await request.json().catch(() => null)) as { token?: unknown; answers?: unknown } | null;
  const token = typeof body?.token === 'string' ? body.token.trim().toLowerCase() : '';
  if (!SCREENING_TOKEN_PATTERN.test(token)) return NextResponse.json({ error: NOT_VALID, state: 'invalid' }, { status: 404 });
  if (!body?.answers || typeof body.answers !== 'object' || Array.isArray(body.answers)) {
    return NextResponse.json({ error: 'Please answer the questions.' }, { status: 400 });
  }

  try {
    const db = getFirebaseAdminFirestore();
    const found = await findApplicationByScreeningToken(db, token);
    if (!found) return NextResponse.json({ error: NOT_VALID, state: 'invalid' }, { status: 404 });

    const outcome = await submitScreeningAnswers(db, { ref: found.ref, token, raw: body.answers });
    if (!outcome.ok) {
      if (outcome.errors) return NextResponse.json({ error: outcome.error, errors: outcome.errors }, { status: outcome.status });
      const message =
        outcome.state === 'submitted' ? ANSWERED : outcome.state === 'expired' ? EXPIRED : outcome.state === 'closed' ? CLOSED : NOT_VALID;
      return NextResponse.json({ error: message, state: outcome.state }, { status: outcome.status });
    }

    await announceScreeningAnswers(db, outcome);
    return NextResponse.json({ ok: true, submittedAt: outcome.submittedAt });
  } catch (error) {
    console.error('[hr/screening/portal] submit failed', error);
    return NextResponse.json({ error: 'Your answers did not go through. Please try again in a minute.' }, { status: 500 });
  }
}
