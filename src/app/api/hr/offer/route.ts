import { NextResponse, after } from 'next/server';
import { FieldValue } from 'firebase-admin/firestore';
import { getFirebaseAdminFirestore } from '@/lib/firebase-admin';
import {
  DEFAULT_DOCUMENT_CHECKLIST,
  HR_COLLECTIONS,
  LIVE_OFFER_STATUSES,
  evaluateOfferValidity,
  financialYearForHrDate,
  hrDocumentNumber,
  type HrOffer,
  type HrSettings,
} from '@/lib/hr-requirement';
import { getCompanyProfile } from '@/lib/company-profile-server';
import type { RenderedOfferLetter } from '@/lib/hr-offer-letter';
import { loadIssuedOfferLetter } from '@/lib/hr-offer-server';
import { hrCtcBasis, type HrCtcBasis } from '@/lib/hr-ctc';
import { documentPortalSettingsOf, type DocumentChecklistEntry } from '@/lib/hr-document-portal';
import {
  candidateDocumentContext,
  ensureOpenDocumentPortal,
  loadCandidate,
  loadCandidateDocuments,
  publicBaseUrl,
  seedCandidateChecklist,
  sendDocumentPortalEmail,
} from '@/lib/hr-document-portal-server';
import { isEmailAddress } from '@/lib/hr-offer-email';
import { recordHrActivity } from '@/lib/hr-activity-server';

/**
 * The candidate offer portal's server side (spec section 30).
 *
 * Runs on the Admin SDK rather than letting the public page read Firestore directly, for one
 * decisive reason: a security rule that let an unauthenticated client read `offers` by token would
 * expose every offer to anyone able to guess a token, and a rule that let it *write* would expose the
 * acceptance path. Here the token is the only thing the caller may supply, the response carries only
 * the fields the candidate is entitled to see, and the write path is fixed.
 *
 * `GET  /api/hr/offer?token=…`  → the offer as the candidate sees it (and marks it viewed)
 * `POST /api/hr/offer`          → `{ token, decision: 'accept' | 'reject', … }`
 */

/**
 * Never send the candidate the internal record — only what the letter itself contains. `ctcBasis`
 * is HR Settings › CTC basis, so the page leads with the monthly figure when HR works in months.
 */
function candidateView(offer: HrOffer & { id: string }, ctcBasis: HrCtcBasis) {
  return {
    ctcBasis,
    offerNumber: offer.offerNumber,
    candidateName: offer.candidateName,
    designation: offer.designation,
    jobTitle: offer.jobTitle || offer.designation,
    grade: offer.grade,
    departmentName: offer.departmentName || '',
    projectName: offer.projectName || '',
    location: offer.location || '',
    reportingToName: offer.reportingToName || '',
    employmentType: offer.employmentType,
    offeredCtc: offer.offeredCtc,
    ctcBreakup: offer.ctcBreakup || [],
    joiningBonus: offer.joiningBonus || 0,
    probationMonths: offer.probationMonths ?? null,
    employmentConditions: offer.employmentConditions || '',
    specialConditions: offer.specialConditions || '',
    joiningDate: offer.joiningDate,
    validUntil: offer.validUntil || '',
    letterUrl: offer.letterUrl || '',
    status: offer.status,
  };
}

/**
 * The offer letter as the candidate sees it: the one HR saved (every sent offer has one — sending
 * fixes it), else the template's letter for offers sent before letters existed. Rendered here so the
 * page receives text runs, never the template or the internal record.
 */
async function candidateLetter(
  db: ReturnType<typeof getFirebaseAdminFirestore>,
  offer: HrOffer & { id: string },
): Promise<RenderedOfferLetter | null> {
  try {
    return (await loadIssuedOfferLetter(db, offer)).letter;
  } catch (error) {
    // The offer itself still shows; only the letter is missing.
    console.error('[hr/offer] could not render the letter', error);
    return null;
  }
}

/** HR Settings › CTC basis for the offer's organisation; annual when it cannot be read. */
async function offerCtcBasis(db: ReturnType<typeof getFirebaseAdminFirestore>, organizationId: string | undefined): Promise<HrCtcBasis> {
  if (!organizationId) return 'annual';
  try {
    const snapshot = await db.collection(HR_COLLECTIONS.settings).doc(organizationId).get();
    return hrCtcBasis((snapshot.data() as Partial<HrSettings> | undefined)?.compensation?.ctcBasis);
  } catch (error) {
    console.error('[hr/offer] could not read the CTC basis', error);
    return 'annual';
  }
}

async function findByToken(token: string) {
  const db = getFirebaseAdminFirestore();
  const snapshot = await db
    .collection(HR_COLLECTIONS.offers)
    .where('portalToken', '==', token)
    .limit(1)
    .get();
  if (snapshot.empty) return null;
  const doc = snapshot.docs[0];
  return { db, ref: doc.ref, offer: { id: doc.id, ...doc.data() } as HrOffer & { id: string } };
}

export async function GET(request: Request) {
  const token = new URL(request.url).searchParams.get('token')?.trim();
  if (!token) return NextResponse.json({ error: 'Missing token' }, { status: 400 });

  const found = await findByToken(token);
  // Deliberately the same response for "no such token" and "token no longer valid": distinguishing
  // them would let someone enumerate which tokens ever existed.
  if (!found) return NextResponse.json({ error: 'This offer link is not valid.' }, { status: 404 });

  const { ref, offer } = found;
  const expiry = offer.portalTokenExpiresAt?.toDate?.();
  if (expiry && expiry.getTime() < Date.now()) {
    return NextResponse.json({ error: 'This offer link has expired. Please contact HR.' }, { status: 410 });
  }

  const validity = evaluateOfferValidity({ status: offer.status, validUntil: offer.validUntil });

  // First open marks it viewed, which is what puts VIEWED on the recruiter's screen (section 29).
  if (offer.status === 'SENT') {
    await ref.update({ status: 'VIEWED', viewedAt: FieldValue.serverTimestamp() });
  }

  const [letter, company, ctcBasis] = await Promise.all([
    candidateLetter(found.db, offer),
    getCompanyProfile(),
    offerCtcBasis(found.db, offer.organizationId),
  ]);

  return NextResponse.json({
    offer: candidateView(offer, ctcBasis),
    letter,
    company: letter ? company : null,
    canRespond: LIVE_OFFER_STATUSES.includes(offer.status) && offer.status !== 'ACCEPTED' && !validity.expired,
    validity,
  });
}

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as
    | { token?: string; decision?: 'accept' | 'reject'; declaration?: string; reason?: string; signedOfferUrl?: string }
    | null;

  const token = body?.token?.trim();
  if (!token || !body?.decision) return NextResponse.json({ error: 'Missing token or decision' }, { status: 400 });

  const found = await findByToken(token);
  if (!found) return NextResponse.json({ error: 'This offer link is not valid.' }, { status: 404 });

  const { db, ref, offer } = found;
  const expiry = offer.portalTokenExpiresAt?.toDate?.();
  if (expiry && expiry.getTime() < Date.now()) {
    return NextResponse.json({ error: 'This offer link has expired. Please contact HR.' }, { status: 410 });
  }
  if (!LIVE_OFFER_STATUSES.includes(offer.status) || offer.status === 'ACCEPTED') {
    return NextResponse.json({ error: 'This offer has already been responded to.' }, { status: 409 });
  }
  const validity = evaluateOfferValidity({ status: offer.status, validUntil: offer.validUntil });
  if (validity.expired) {
    return NextResponse.json({ error: 'This offer has expired. Please contact HR.' }, { status: 410 });
  }

  const actor = { userId: offer.candidateId, userName: `${offer.candidateName} (candidate portal)` };
  // HR's trail and the central audit trail together; the candidate is named apart from users there.
  const logActivity = (action: string, summary: string) =>
    recordHrActivity(db, {
      organizationId: offer.organizationId,
      entityType: 'offer',
      entityId: offer.id,
      requirementId: offer.requirementId,
      action,
      summary,
      actor,
      candidateId: offer.candidateId,
      recordRef: offer.offerNumber,
      // Not the full address: it carries the candidate's private link token.
      pagePath: '/offer',
    });

  /* ---------- Decline ---------- */
  if (body.decision === 'reject') {
    const reason = body.reason?.trim() || 'Declined by the candidate through the offer portal.';
    await ref.update({
      status: 'REJECTED',
      respondedAt: FieldValue.serverTimestamp(),
      rejectionReason: reason,
      portalToken: '',
    });
    if (offer.applicationId) {
      await db.collection(HR_COLLECTIONS.applications).doc(offer.applicationId).update({
        stage: 'OFFER_REJECTED',
        stageChangedAt: FieldValue.serverTimestamp(),
        exitReason: 'Offer declined',
        exitRemarks: reason,
        exitedAt: FieldValue.serverTimestamp(),
      });
    }
    await logActivity('Offer declined via portal', `${offer.candidateName} declined ${offer.offerNumber}. ${reason}`);
    return NextResponse.json({ ok: true, status: 'REJECTED' });
  }

  /* ---------- Accept ---------- */
  const settingsDoc = await db.collection(HR_COLLECTIONS.settings).doc(offer.organizationId).get();
  const settings = settingsDoc.data() as Partial<HrSettings> | undefined;
  if (settings?.offers?.requireSignedCopy && !body.signedOfferUrl) {
    return NextResponse.json({ error: 'A signed copy of the offer is required.' }, { status: 400 });
  }

  /*
   * Mirrors `acceptOffer` in hr-requirement-service.ts: acceptance is what creates the joining record
   * and the pre-joining checklist (spec section 31), so a candidate accepting online and HR recording
   * a verbal acceptance leave the module in the same state.
   */
  const financialYear = financialYearForHrDate();
  const counterRef = db
    .collection(HR_COLLECTIONS.counters)
    .doc(`${offer.organizationId}__joining__${financialYear}`.replace(/\//g, '_'));

  const joiningRef = db.collection(HR_COLLECTIONS.joiningRecords).doc();
  await db.runTransaction(async transaction => {
    const counter = await transaction.get(counterRef);
    const sequence = Number(counter.data()?.nextSequence || 1);
    const joiningNumber = hrDocumentNumber({ kind: 'joining', financialYear, sequence });

    transaction.set(counterRef, {
      organizationId: offer.organizationId,
      kind: 'joining',
      financialYear,
      nextSequence: sequence + 1,
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });

    transaction.set(joiningRef, {
      organizationId: offer.organizationId,
      joiningNumber,
      requirementId: offer.requirementId,
      requirementNumber: offer.requirementNumber || '',
      applicationId: offer.applicationId,
      candidateId: offer.candidateId,
      candidateName: offer.candidateName,
      offerId: offer.id,
      designation: offer.designation,
      grade: offer.grade,
      departmentId: offer.departmentId || '',
      departmentName: offer.departmentName || '',
      projectId: offer.projectId || '',
      projectName: offer.projectName || '',
      locationId: offer.locationId || '',
      location: offer.location || '',
      reportingToId: offer.reportingToId || '',
      reportingToName: offer.reportingToName || '',
      employmentType: offer.employmentType,
      ctc: offer.offeredCtc,
      plannedJoiningDate: offer.joiningDate,
      status: 'DOCUMENTS_PENDING',
      documentsReady: false,
      documentCompletionPercent: 0,
      remindersSent: [],
      onboarding: {},
      createdAt: FieldValue.serverTimestamp(),
      createdBy: actor.userId,
      createdByName: actor.userName,
      updatedAt: FieldValue.serverTimestamp(),
    });

    transaction.update(ref, {
      status: 'ACCEPTED',
      respondedAt: FieldValue.serverTimestamp(),
      acceptanceDeclaration: body.declaration || 'Accepted through the candidate offer portal.',
      acceptanceIp: request.headers.get('x-forwarded-for') || '',
      signedOfferUrl: body.signedOfferUrl || '',
      portalToken: '',
    });
  });

  /*
   * The pre-joining checklist (src/lib/hr-document-portal-server.ts): the settings' documents the
   * candidate does not have yet, each with its level, note and file counts — and the documents HR
   * asked for before the offer now belong to this offer and joining record, so nothing is asked twice.
   */
  const checklist: DocumentChecklistEntry[] = settings?.documents?.checklist?.length ? settings.documents.checklist : DEFAULT_DOCUMENT_CHECKLIST;
  const seeded = await seedCandidateChecklist(db, {
    organizationId: offer.organizationId,
    candidateId: offer.candidateId,
    checklist,
    employmentType: offer.employmentType,
    context: {
      applicationId: offer.applicationId || null,
      requirementId: offer.requirementId || null,
      offerId: offer.id,
      joiningRecordId: joiningRef.id,
    },
    actor,
  });
  const documentsCreated = seeded.created + seeded.adopted;

  if (offer.applicationId) {
    await db.collection(HR_COLLECTIONS.applications).doc(offer.applicationId).update({
      stage: 'OFFER_ACCEPTED',
      stageChangedAt: FieldValue.serverTimestamp(),
      joiningRecordId: joiningRef.id,
    });
  }

  await logActivity(
    'Offer accepted via portal',
    `${offer.candidateName} accepted ${offer.offerNumber}; joining ${offer.joiningDate}.`,
  );

  // The candidate's document upload link, emailed straight away when HR Settings › Documents says
  // so. After the response: the candidate's acceptance never waits on, or fails because of, an email.
  const portalSettings = documentPortalSettingsOf(settings);
  if (portalSettings.enabled && portalSettings.autoSendOnOfferAccepted) {
    const baseUrl = publicBaseUrl(request);
    after(async () => {
      try {
        const found = await loadCandidate(db, offer.candidateId);
        const to = (found?.candidate.email || offer.candidateEmail || '').trim();
        if (!found || !isEmailAddress(to)) return;
        const { portal } = await ensureOpenDocumentPortal({ candidateRef: found.ref, candidate: found.candidate, settings: portalSettings, actor });
        const [company, context, items] = await Promise.all([
          getCompanyProfile().catch(() => null),
          candidateDocumentContext(db, offer.organizationId, offer.candidateId),
          loadCandidateDocuments(db, offer.organizationId, offer.candidateId),
        ]);
        const outcome = await sendDocumentPortalEmail(db, {
          candidateRef: found.ref,
          candidate: { ...found.candidate, documentPortal: portal },
          portal,
          to,
          settings: portalSettings,
          company,
          baseUrl,
          actor,
          context,
          items,
        });
        if (!outcome.ok) console.error('[hr/offer] the document link email was not delivered:', outcome.error);
      } catch (error) {
        console.error('[hr/offer] the document link could not be sent after acceptance', error);
      }
    });
  }

  return NextResponse.json({ ok: true, status: 'ACCEPTED', documentsCreated });
}
