import { NextResponse } from 'next/server';
import {
  AccessDeniedError,
  accessErrorResponse,
  authenticateAccess,
  requireAccess,
  requireAnyAccess,
} from '@/lib/access-control-server';
import { getFirebaseAdminFirestore } from '@/lib/firebase-admin';
import { publicBaseUrl } from '@/lib/hr-document-portal-server';
import { HR_COLLECTIONS, type CandidateApplication } from '@/lib/hr-requirement';
import { autoSendScreeningLink } from '@/lib/hr-screening-server';
import { loadHrServerSettings } from '@/lib/hr-settings-server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Only an application added this recently gets its link this way. */
const AUTO_WINDOW_MS = 15 * 60 * 1000;
const DOC_ID = /^[A-Za-z0-9_-]{1,128}$/;

function millisOf(value: unknown): number {
  if (!value) return 0;
  if (typeof value === 'string') return Date.parse(value) || 0;
  const stamp = value as { toMillis?: () => number; seconds?: number; _seconds?: number };
  if (typeof stamp.toMillis === 'function') return stamp.toMillis();
  if (typeof stamp.seconds === 'number') return stamp.seconds * 1000;
  if (typeof stamp._seconds === 'number') return stamp._seconds * 1000;
  return 0;
}

/**
 * `POST /api/hr/screening/auto` `{ applicationId }` — the screen's call right after HR adds a
 * candidate to a requirement (createApplication): sends the screening link when HR Settings › AI &
 * automation says to send one when an application arrives (`autoSendScreeningLink` checks the
 * switches, the stage and that no link exists yet). Applications from the careers site get theirs
 * from /api/careers/apply instead.
 *
 * Not a way round Pipeline › Screen: only an application added in the last few minutes, and only
 * when it has no link yet.
 */
export async function POST(request: Request) {
  try {
    const context = await authenticateAccess(request);
    requireAccess(context, 'HR & Recruitment', 'View Module');
    requireAnyAccess(context, [
      { resource: 'HR & Recruitment.Pipeline', action: 'Add Candidate' },
      { resource: 'HR & Recruitment.Pipeline', action: 'Screen' },
      { resource: 'HR & Recruitment.Candidates', action: 'Add' },
    ]);

    const body = (await request.json().catch(() => null)) as { applicationId?: unknown } | null;
    const applicationId = typeof body?.applicationId === 'string' ? body.applicationId.trim() : '';
    if (!DOC_ID.test(applicationId)) throw new AccessDeniedError('Which application?', 400);

    const db = getFirebaseAdminFirestore();
    const settings = await loadHrServerSettings(db, context.organizationId);
    if (!settings.screening.enabled || !settings.screening.autoSend) {
      return NextResponse.json({ skipped: true, reason: 'Automatic screening links are switched off in HR Settings › AI & automation.' });
    }

    const snapshot = await db.collection(HR_COLLECTIONS.applications).doc(applicationId).get();
    const application = snapshot.exists ? (snapshot.data() as Partial<CandidateApplication> & { isDeleted?: boolean }) : null;
    if (!application || application.isDeleted === true || (application.organizationId && application.organizationId !== context.organizationId)) {
      throw new AccessDeniedError('Application not found.', 404);
    }
    if (application.screeningInvite?.token) return NextResponse.json({ skipped: true, reason: 'A screening link exists already.' });
    const addedAt = millisOf(application.appliedAt) || millisOf(application.createdAt);
    if (!addedAt || Date.now() - addedAt > AUTO_WINDOW_MS) {
      return NextResponse.json({ skipped: true, reason: 'Only a newly added application gets its link automatically.' });
    }

    // Never throws; a failure is logged and HR can still send the link from the pipeline.
    await autoSendScreeningLink({ organizationId: context.organizationId, applicationId, baseUrl: publicBaseUrl(request) });
    return NextResponse.json({ ok: true });
  } catch (error) {
    const { message, status } = accessErrorResponse(error);
    return NextResponse.json({ error: message }, { status });
  }
}
