import { NextResponse } from 'next/server';
import {
  AccessDeniedError,
  accessErrorResponse,
  authenticateAccess,
  requireAccess,
  type AccessRequestContext,
} from '@/lib/access-control-server';
import { getFirebaseAdminFirestore } from '@/lib/firebase-admin';
import { HrAiError, askClaudeJson, indiaToday } from '@/lib/hr-ai-server';
import { recordHrActivity } from '@/lib/hr-activity-server';
import { HR_COLLECTIONS, type HrRequirement, type JobDescription } from '@/lib/hr-requirement';
import {
  SCREENING_QUESTION_DRAFT_SCHEMA,
  SCREENING_QUESTION_DRAFT_SYSTEM,
  sanitizeScreeningQuestionDraft,
  screeningQuestionDraftInstruction,
  screeningQuestionsFor,
} from '@/lib/hr-screening';
import { loadHrServerSettings, type HrAdminDb } from '@/lib/hr-settings-server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const SWITCHED_OFF = 'Drafting screening questions with AI is switched off in HR Settings › AI & automation.';

function requireQuestionEditor(context: AccessRequestContext) {
  try {
    requireAccess(context, 'HR & Recruitment.Requirements', 'Manage Sourcing');
  } catch {
    requireAccess(context, 'HR & Recruitment.Requirements', 'Edit');
  }
}

/** The requirement's job description: the newest one not archived (by version), else the one it points to. */
async function loadJobDescription(db: HrAdminDb, requirement: HrRequirement): Promise<JobDescription | null> {
  const snapshot = await db.collection(HR_COLLECTIONS.jobDescriptions).where('requirementId', '==', requirement.id).get();
  const rows = snapshot.docs
    .map(entry => ({ ...(entry.data() as object), id: entry.id }) as JobDescription & { isDeleted?: boolean })
    .filter(row => row.isDeleted !== true && row.status !== 'Archived')
    .sort((a, b) => (Number(b.version) || 0) - (Number(a.version) || 0));
  if (rows[0]) return rows[0];
  if (!requirement.jobDescriptionId || requirement.jobDescriptionId.includes('/')) return null;
  const linked = await db.collection(HR_COLLECTIONS.jobDescriptions).doc(requirement.jobDescriptionId).get();
  return linked.exists ? ({ ...(linked.data() as object), id: linked.id } as JobDescription) : null;
}

/**
 * `POST /api/hr/ai/screening-questions { requirementId }` — Claude suggests position-specific
 * screening questions from the requirement and its job description, for HR to keep or drop on
 * Requirement › Screening questions. Saves nothing: what HR keeps is saved through
 * /api/hr/screening/questions. Needs Requirements › Manage Sourcing or Edit, and the switch
 * HR Settings › AI & automation › "Draft the role's questions with AI".
 */
export async function POST(request: Request) {
  try {
    const context = await authenticateAccess(request);
    requireAccess(context, 'HR & Recruitment', 'View Module');
    requireQuestionEditor(context);

    const body = (await request.json().catch(() => null)) as { requirementId?: unknown } | null;
    const requirementId = typeof body?.requirementId === 'string' ? body.requirementId.trim() : '';
    if (!requirementId || requirementId.includes('/')) throw new AccessDeniedError('Which requirement?', 400);

    const db = getFirebaseAdminFirestore();
    const snapshot = await db.collection(HR_COLLECTIONS.requirements).doc(requirementId).get();
    const requirement = snapshot.exists ? ({ ...(snapshot.data() as object), id: snapshot.id } as HrRequirement & { isDeleted?: boolean }) : null;
    if (!requirement || requirement.isDeleted === true) throw new AccessDeniedError('Requirement not found.', 404);
    if (requirement.organizationId && context.organizationId && requirement.organizationId !== context.organizationId) {
      throw new AccessDeniedError('Requirement not found.', 404);
    }
    const organizationId = requirement.organizationId || context.organizationId;
    const settings = await loadHrServerSettings(db, organizationId);
    if (!settings.screening.enabled || !settings.ai.screeningQuestionDrafting) throw new AccessDeniedError(SWITCHED_OFF, 403);

    const jobDescription = await loadJobDescription(db, requirement).catch(() => null);
    const { questions: existing } = screeningQuestionsFor(requirement, settings.screening);
    const suggestions = await askClaudeJson({
      label: 'screening questions',
      system: SCREENING_QUESTION_DRAFT_SYSTEM,
      content: [
        {
          type: 'text',
          text: screeningQuestionDraftInstruction({
            requirement,
            jobDescription,
            existing,
            companyIntro: settings.ai.companyIntro,
            today: indiaToday(),
          }),
        },
      ],
      schema: SCREENING_QUESTION_DRAFT_SCHEMA as unknown as Record<string, unknown>,
      sanitize: sanitizeScreeningQuestionDraft,
      failure: 'The screening questions could not be drafted.',
      effort: 'medium',
      maxTokens: 8000,
    });
    if (!suggestions.length) throw new HrAiError('Claude suggested no usable questions for this requirement. Add more detail to the requirement or its job description and try again.');

    await recordHrActivity(db, {
      organizationId,
      entityType: 'requirement',
      entityId: requirement.id,
      requirementId: requirement.id,
      action: 'Screening questions drafted by AI',
      summary: `${requirement.requirementNumber || 'Requirement'}: Claude suggested ${suggestions.length} screening question${suggestions.length === 1 ? '' : 's'} for review`,
      newValue: { suggestions: suggestions.length, jobDescription: jobDescription?.id ?? null },
      actor: { userId: context.userId, userName: context.userName },
    }).catch(error => console.error('[hr/ai/screening-questions] could not write the activity entry', error));

    return NextResponse.json({ suggestions, jobDescriptionUsed: Boolean(jobDescription) });
  } catch (error) {
    if (error instanceof HrAiError) return NextResponse.json({ error: error.message }, { status: error.status });
    const { message, status } = accessErrorResponse(error);
    if (status === 500) console.error('[hr/ai/screening-questions] failed', error);
    return NextResponse.json({ error: status === 500 ? 'The screening questions could not be drafted.' : message }, { status });
  }
}
