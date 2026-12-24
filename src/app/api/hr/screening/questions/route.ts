import { NextResponse } from 'next/server';
import {
  AccessDeniedError,
  accessErrorResponse,
  authenticateAccess,
  requireAccess,
  type AccessRequestContext,
} from '@/lib/access-control-server';
import { withUpdateAuditServer } from '@/lib/audit-fields-server';
import { getFirebaseAdminFirestore } from '@/lib/firebase-admin';
import { HR_COLLECTIONS, type HrRequirement } from '@/lib/hr-requirement';
import { cleanScreeningQuestions, screeningQuestionsFor } from '@/lib/hr-screening';
import { recordHrActivity } from '@/lib/hr-activity-server';
import { loadHrServerSettings } from '@/lib/hr-settings-server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const SWITCHED_OFF = 'Screening links are switched off in HR Settings › AI & automation.';

/** Requirements › Edit or Manage Sourcing: either may set the requirement's screening questions. */
function requireQuestionEditor(context: AccessRequestContext) {
  try {
    requireAccess(context, 'HR & Recruitment.Requirements', 'Manage Sourcing');
  } catch {
    requireAccess(context, 'HR & Recruitment.Requirements', 'Edit');
  }
}

async function loadRequirement(context: AccessRequestContext, requirementId: string) {
  if (!requirementId || requirementId.includes('/')) throw new AccessDeniedError('Which requirement?', 400);
  const db = getFirebaseAdminFirestore();
  const ref = db.collection(HR_COLLECTIONS.requirements).doc(requirementId);
  const snapshot = await ref.get();
  const requirement = snapshot.exists ? ({ ...(snapshot.data() as object), id: snapshot.id } as HrRequirement & { isDeleted?: boolean }) : null;
  if (!requirement || requirement.isDeleted === true) throw new AccessDeniedError('Requirement not found.', 404);
  if (requirement.organizationId && context.organizationId && requirement.organizationId !== context.organizationId) {
    throw new AccessDeniedError('Requirement not found.', 404);
  }
  return { db, ref, requirement };
}

/**
 * `GET /api/hr/screening/questions?requirementId=…` — the questions a candidate for this requirement
 * is asked: its own, or HR Settings' default set (`source` says which), and the default set itself.
 */
export async function GET(request: Request) {
  try {
    const context = await authenticateAccess(request);
    requireAccess(context, 'HR & Recruitment', 'View Module');
    requireAccess(context, 'HR & Recruitment.Requirements', 'View');
    const requirementId = new URL(request.url).searchParams.get('requirementId')?.trim() || '';
    const { db, requirement } = await loadRequirement(context, requirementId);
    const settings = await loadHrServerSettings(db, requirement.organizationId || context.organizationId);
    const { questions, source } = screeningQuestionsFor(requirement, settings.screening);
    return NextResponse.json({
      questions,
      source,
      defaults: screeningQuestionsFor(null, settings.screening).questions,
      updatedAt: requirement.screeningQuestionsUpdatedAt ?? null,
      updatedByName: requirement.screeningQuestionsUpdatedByName ?? null,
    });
  } catch (error) {
    const { message, status } = accessErrorResponse(error);
    if (status === 500) console.error('[hr/screening/questions] read failed', error);
    return NextResponse.json({ error: status === 500 ? 'The screening questions could not be read.' : message }, { status });
  }
}

/**
 * `POST /api/hr/screening/questions { requirementId, questions | null }` — the requirement's own
 * questions; null goes back to HR Settings' default set. Links already sent keep the questions they
 * were made with. Needs Requirements › Manage Sourcing or Edit.
 */
export async function POST(request: Request) {
  try {
    const context = await authenticateAccess(request);
    requireAccess(context, 'HR & Recruitment', 'View Module');
    requireQuestionEditor(context);

    const body = (await request.json().catch(() => null)) as { requirementId?: unknown; questions?: unknown } | null;
    const requirementId = typeof body?.requirementId === 'string' ? body.requirementId.trim() : '';
    const { db, ref, requirement } = await loadRequirement(context, requirementId);
    const organizationId = requirement.organizationId || context.organizationId;
    const settings = await loadHrServerSettings(db, organizationId);
    if (!settings.screening.enabled) throw new AccessDeniedError(SWITCHED_OFF, 403);

    let questions: ReturnType<typeof cleanScreeningQuestions> | null = null;
    if (body?.questions !== null) {
      if (!Array.isArray(body?.questions)) throw new AccessDeniedError('Send the questions, or null to use the default set.', 400);
      questions = cleanScreeningQuestions(body.questions);
      if (!questions.length) throw new AccessDeniedError('Add at least one question, or reset to the default set.', 400);
    }

    const actor = { userId: context.userId, userName: context.userName };
    const updatedAt = new Date().toISOString();
    await ref.update({
      screeningQuestions: questions,
      screeningQuestionsUpdatedAt: updatedAt,
      screeningQuestionsUpdatedByName: context.userName,
      ...withUpdateAuditServer(actor),
    });

    const before = Array.isArray(requirement.screeningQuestions) ? requirement.screeningQuestions.length : 0;
    await recordHrActivity(db, {
      organizationId,
      entityType: 'requirement',
      entityId: requirement.id,
      requirementId: requirement.id,
      action: questions ? 'Screening questions saved' : 'Screening questions reset',
      summary: questions
        ? `${requirement.requirementNumber || 'Requirement'}: ${questions.length} screening question${questions.length === 1 ? '' : 's'} of its own${
            questions.some(question => question.origin === 'ai') ? ` (${questions.filter(question => question.origin === 'ai').length} drafted by AI)` : ''
          }`
        : `${requirement.requirementNumber || 'Requirement'}: screening questions back to the default set`,
      oldValue: { questions: before },
      newValue: { questions: questions ? questions.length : 0 },
      actor,
    }).catch(error => console.error('[hr/screening/questions] could not write the activity entry', error));

    const effective = screeningQuestionsFor({ screeningQuestions: questions }, settings.screening);
    return NextResponse.json({
      ok: true,
      questions: effective.questions,
      source: effective.source,
      updatedAt,
      updatedByName: context.userName,
    });
  } catch (error) {
    const { message, status } = accessErrorResponse(error);
    if (status === 500) console.error('[hr/screening/questions] save failed', error);
    return NextResponse.json({ error: status === 500 ? 'The screening questions could not be saved.' : message }, { status });
  }
}
