import { NextResponse } from 'next/server';
import {
  AccessDeniedError,
  accessErrorResponse,
  authenticateAccess,
  requireAccess,
  requireAnyAccess,
} from '@/lib/access-control-server';
import { getFirebaseAdminFirestore } from '@/lib/firebase-admin';
import { refererPath } from '@/lib/hr-activity-server';
import { HrAiError, hrAiConfigured } from '@/lib/hr-ai-server';
import { HR_COLLECTIONS, type CandidateApplication } from '@/lib/hr-requirement';
import { analyseApplication, analysePendingForRequirement } from '@/lib/hr-resume-analysis-server';
import { loadHrServerSettings } from '@/lib/hr-settings-server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// One resume takes Claude up to a minute; "Analyse all new resumes" works through several.
export const maxDuration = 300;

/** A Firestore document id as the screens send it. */
const DOC_ID = /^[A-Za-z0-9_-]{1,128}$/;

/** How long after an application is added the browser's automatic call is accepted. */
const AUTO_WINDOW_MS = 15 * 60 * 1000;

const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');

const millisOf = (value: unknown) =>
  value && typeof (value as { toMillis?: () => number }).toMillis === 'function' ? (value as { toMillis: () => number }).toMillis() : 0;

/**
 * `POST /api/hr/ai/resume-analysis` — the resume read against the requirement by Claude
 * (src/lib/hr-resume-analysis*.ts), stored on the application as `aiAnalysis`.
 *
 *   `{ applicationId }`                       analyse one application (again).
 *   `{ requirementId, mode: 'pending' }`      analyse the requirement's applications that have an
 *                                             uploaded resume and no analysis of it; answers
 *                                             `{ analysed, failed, remaining }`.
 *   `{ applicationId, trigger: 'auto' }`      the screen's call right after HR adds a candidate:
 *                                             runs only with automatic analysis on, only for an
 *                                             application added in the last few minutes that has
 *                                             no analysis yet; a candidate without an uploaded
 *                                             resume is skipped quietly.
 *
 * Needs the module and Pipeline › Screen (the automatic call: whoever may add the candidate), HR
 * Settings › AI & automation › Resume analysis switched on, and the server's Claude key.
 */
export async function POST(request: Request) {
  const startedAt = Date.now();
  try {
    const context = await authenticateAccess(request);
    requireAccess(context, 'HR & Recruitment', 'View Module');

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const applicationId = text(body?.applicationId);
    const requirementId = text(body?.requirementId);
    const auto = body?.trigger === 'auto';
    const pending = body?.mode === 'pending';

    if (auto) {
      requireAnyAccess(context, [
        { resource: 'HR & Recruitment.Pipeline', action: 'Add Candidate' },
        { resource: 'HR & Recruitment.Pipeline', action: 'Screen' },
        { resource: 'HR & Recruitment.Candidates', action: 'Add' },
      ]);
    } else {
      requireAccess(context, 'HR & Recruitment.Pipeline', 'Screen');
    }

    const db = getFirebaseAdminFirestore();
    const settings = await loadHrServerSettings(db, context.organizationId);
    if (!settings.ai.resumeAnalysis) {
      throw new AccessDeniedError('Resume analysis is switched off in HR Settings › AI & automation.', 403);
    }
    if (auto && !settings.ai.autoAnalyseApplications) {
      return NextResponse.json({ skipped: true, reason: 'Automatic resume analysis is switched off in HR Settings › AI & automation.' });
    }
    if (!hrAiConfigured()) throw new HrAiError('AI is not set up on this server yet (the Claude API key is missing).', 503);

    const actor = { userId: context.userId, userName: context.userName, userEmail: context.userEmail };
    const pagePath = refererPath(request);

    if (pending && !auto) {
      if (!DOC_ID.test(requirementId)) throw new AccessDeniedError('Which requirement?', 400);
      const result = await analysePendingForRequirement(db, {
        organizationId: context.organizationId,
        requirementId,
        actor,
        settings,
        startedAt,
        pagePath,
      });
      return NextResponse.json(result);
    }

    if (!DOC_ID.test(applicationId)) throw new AccessDeniedError('Which application?', 400);

    if (auto) {
      // The automatic call is not a way round Pipeline › Screen: only a just-added application that
      // has never been analysed.
      const snapshot = await db.collection(HR_COLLECTIONS.applications).doc(applicationId).get();
      const application = snapshot.exists ? (snapshot.data() as Partial<CandidateApplication> & { isDeleted?: boolean }) : null;
      if (!application || application.isDeleted === true || (application.organizationId && application.organizationId !== context.organizationId)) {
        throw new AccessDeniedError('Application not found.', 404);
      }
      if (application.aiAnalysis) return NextResponse.json({ skipped: true, reason: 'Already analysed.' });
      const addedAt = millisOf(application.appliedAt) || millisOf(application.createdAt);
      if (!addedAt || Date.now() - addedAt > AUTO_WINDOW_MS) {
        return NextResponse.json({ skipped: true, reason: 'Only a newly added application is analysed automatically.' });
      }
    }

    const analysis = await analyseApplication(db, {
      organizationId: context.organizationId,
      applicationId,
      actor,
      trigger: auto ? 'auto' : 'manual',
      settings,
      pagePath,
      skipWithoutResume: auto,
    });
    return NextResponse.json(analysis ? { analysis } : { skipped: true, reason: 'The candidate has no uploaded resume.' });
  } catch (error) {
    if (error instanceof HrAiError) return NextResponse.json({ error: error.message }, { status: error.status });
    const { message, status } = accessErrorResponse(error);
    return NextResponse.json({ error: message }, { status });
  }
}
