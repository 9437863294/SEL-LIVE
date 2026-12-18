import { NextResponse } from 'next/server';
import {
  AccessDeniedError,
  accessErrorResponse,
  authenticateAccess,
  requireAccess,
  requireAnyAccess,
} from '@/lib/access-control-server';
import { getFirebaseAdminFirestore } from '@/lib/firebase-admin';
import { HR_COLLECTIONS, type HrOffer, type JoiningRecord } from '@/lib/hr-requirement';
import { seedCandidateChecklist } from '@/lib/hr-document-portal-server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * `POST /api/hr/documents/adopt { offerId, joiningRecordId }` — links the documents a candidate was
 * asked for before the offer (no `offerId` / `joiningRecordId` yet) to the joining their accepted
 * offer just created, so the joining checklist counts what they already sent.
 *
 * On the server because the `preJoining` rule keeps those two fields fixed on a browser write. Called
 * by `generatePreJoiningChecklist` when HR records an acceptance; the candidate's own acceptance
 * (`/api/hr/offer`) does the same in-process. Creates nothing — the checklist rows are written by the
 * caller — so it is safe to repeat. Needs Offers › Record Response or Pre-Joining › Upload.
 */
export async function POST(request: Request) {
  try {
    const context = await authenticateAccess(request);
    requireAccess(context, 'HR & Recruitment', 'View Module');
    requireAnyAccess(context, [
      { resource: 'HR & Recruitment.Offers', action: 'Record Response' },
      { resource: 'HR & Recruitment.Pre-Joining', action: 'Upload' },
    ]);

    const body = (await request.json().catch(() => null)) as { offerId?: unknown; joiningRecordId?: unknown } | null;
    const offerId = typeof body?.offerId === 'string' ? body.offerId.trim() : '';
    const joiningRecordId = typeof body?.joiningRecordId === 'string' ? body.joiningRecordId.trim() : '';
    if (!offerId || !joiningRecordId) throw new AccessDeniedError('Which offer and joining?', 400);

    const db = getFirebaseAdminFirestore();
    const [offerSnapshot, joiningSnapshot] = await Promise.all([
      db.collection(HR_COLLECTIONS.offers).doc(offerId).get(),
      db.collection(HR_COLLECTIONS.joiningRecords).doc(joiningRecordId).get(),
    ]);
    if (!offerSnapshot.exists || !joiningSnapshot.exists) throw new AccessDeniedError('Offer or joining not found.', 404);
    const offer = { ...(offerSnapshot.data() as object), id: offerSnapshot.id } as HrOffer;
    const joining = joiningSnapshot.data() as JoiningRecord & { offerId?: string };
    if (context.organizationId && offer.organizationId && offer.organizationId !== context.organizationId) {
      throw new AccessDeniedError('Offer not found.', 404);
    }
    if (joining.offerId && joining.offerId !== offer.id) throw new AccessDeniedError('That joining belongs to another offer.', 409);

    const outcome = await seedCandidateChecklist(db, {
      organizationId: offer.organizationId,
      candidateId: offer.candidateId,
      checklist: [],
      employmentType: offer.employmentType,
      context: {
        offerId: offer.id,
        joiningRecordId,
        applicationId: offer.applicationId,
        requirementId: offer.requirementId,
      },
      actor: { userId: context.userId, userName: context.userName },
    });
    return NextResponse.json({ ok: true, adopted: outcome.adopted });
  } catch (error) {
    const { message, status } = accessErrorResponse(error);
    return NextResponse.json({ error: message }, { status });
  }
}
