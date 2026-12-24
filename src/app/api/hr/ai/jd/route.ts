import { NextResponse } from 'next/server';
import {
  AccessDeniedError,
  accessErrorResponse,
  authenticateAccess,
  requireAccess,
  requireAnyAccess,
} from '@/lib/access-control-server';
import { getFirebaseAdminFirestore } from '@/lib/firebase-admin';
import { recordHrActivity, refererPath } from '@/lib/hr-activity-server';
import { HrAiError, askClaudeJson } from '@/lib/hr-ai-server';
import {
  JD_DRAFT_FIELDS,
  JD_DRAFT_SCHEMA,
  JD_DRAFT_SYSTEM,
  JD_POSITION_FIELDS,
  cleanJdChangeRequest,
  jdContentFromDraft,
  jdDraftInstruction,
  jdHasBody,
  jdSeedFromRequirement,
  sanitizeJdContent,
  sanitizeJdDraft,
  type JdDraftResponse,
} from '@/lib/hr-jd';
import { HR_COLLECTIONS, isTerminalRequirementStatus, type HrRequirement } from '@/lib/hr-requirement';
import { loadHrServerSettings } from '@/lib/hr-settings-server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// Claude can take most of a minute over a full job description.
export const maxDuration = 300;

/**
 * `POST /api/hr/ai/jd` `{ requirementId }` — Claude drafts the requirement's job description for HR
 * to review (src/lib/hr-jd.ts). Returns `{ draft }`: Claude's prose with the position's facts (the
 * company paragraph from HR Settings › AI & automation; location, reporting, travel and employment
 * type from the requirement). Saves nothing; the Job description tab saves through `/api/hr/jd`.
 *
 * `{ requirementId, change, current }` revises instead: Claude applies HR's change request to the
 * draft HR is looking at (edits included) and keeps the rest. The position's facts then stay as HR
 * left them in that draft, falling back to the requirement's where HR emptied one.
 *
 * Needs the module, Job Descriptions › Add or Edit, and the "Job descriptions drafted by AI" switch.
 */
export async function POST(request: Request) {
  try {
    const context = await authenticateAccess(request);
    requireAccess(context, 'HR & Recruitment', 'View Module');
    requireAnyAccess(context, [
      { resource: 'HR & Recruitment.Job Descriptions', action: 'Add' },
      { resource: 'HR & Recruitment.Job Descriptions', action: 'Edit' },
    ]);

    const body = (await request.json().catch(() => ({}))) as { requirementId?: unknown; change?: unknown; current?: unknown };
    const requirementId = typeof body.requirementId === 'string' ? body.requirementId.trim() : '';
    if (!requirementId) throw new AccessDeniedError('Which requirement?', 400);
    const change = cleanJdChangeRequest(body.change);
    const current = change ? sanitizeJdContent(body.current) : null;
    if (current && !jdHasBody(current)) throw new AccessDeniedError('There is no draft to change yet. Draft it first.', 400);

    const db = getFirebaseAdminFirestore();
    const organizationId = context.organizationId || 'default';
    const settings = await loadHrServerSettings(db, organizationId);
    if (!settings.ai.jdDrafting) {
      throw new AccessDeniedError('Drafting job descriptions with AI is switched off in HR Settings › AI & automation.', 403);
    }

    const snapshot = await db.collection(HR_COLLECTIONS.requirements).doc(requirementId).get();
    const requirement = snapshot.exists ? ({ id: snapshot.id, ...snapshot.data() } as HrRequirement & { isDeleted?: boolean }) : null;
    if (!requirement || requirement.isDeleted === true || (requirement.organizationId || 'default') !== organizationId) {
      throw new AccessDeniedError('Requirement not found.', 404);
    }
    if (isTerminalRequirementStatus(requirement.status)) {
      throw new AccessDeniedError('This requirement is closed, so its job description can no longer change.', 409);
    }

    const draft = await askClaudeJson({
      label: 'jd draft',
      system: JD_DRAFT_SYSTEM,
      content: [
        {
          type: 'text',
          text: jdDraftInstruction({
            requirement,
            companyIntro: settings.ai.companyIntro,
            styleNotes: settings.ai.jdStyleNotes,
            skills: settings.masters.skills,
            revision: current ? { current: sanitizeJdDraft(current), request: change } : undefined,
          }),
        },
      ],
      schema: JD_DRAFT_SCHEMA,
      sanitize: sanitizeJdDraft,
      failure: current ? 'The draft could not be changed.' : 'The job description could not be drafted.',
      effort: 'medium',
    });
    if (!jdHasBody(draft)) throw new HrAiError('The job description could not be drafted. Claude returned an empty draft; try again.', 502);

    // The facts come from the requirement and the settings (or, when revising, as HR left them in the
    // draft), never from Claude.
    const seed = jdSeedFromRequirement(requirement, settings.ai.companyIntro);
    const facts = Object.fromEntries(JD_POSITION_FIELDS.map(field => [field, current?.[field] || seed[field]])) as Pick<
      typeof seed,
      (typeof JD_POSITION_FIELDS)[number]
    >;
    const full = jdContentFromDraft(draft, facts);

    // The trail says a draft was made and how full it was; the prose stays out of it.
    await recordHrActivity(db, {
      organizationId,
      entityType: 'requirement',
      entityId: requirement.id,
      requirementId: requirement.id,
      action: current ? 'JD draft changed with AI' : 'JD drafted with AI',
      summary: current
        ? `${requirement.requirementNumber || 'Requirement'}: AI draft of the job description for ${requirement.designation || 'the position'} changed as asked`
        : `${requirement.requirementNumber || 'Requirement'}: job description for ${requirement.designation || 'the position'} drafted with AI`,
      newValue: {
        requirementNumber: requirement.requirementNumber || null,
        fieldsFilled: JD_DRAFT_FIELDS.filter(field => (Array.isArray(draft[field]) ? draft[field].length > 0 : draft[field] !== '')).length,
        responsibilities: draft.responsibilities.length,
        // What HR asked for (its own words, not the description's prose).
        ...(current ? { changeRequest: change.slice(0, 300) } : {}),
      },
      actor: { userId: context.userId, userName: context.userName, userEmail: context.userEmail },
      pagePath: refererPath(request),
    }).catch(error => console.error('[hr/ai/jd] activity not recorded', error));

    return NextResponse.json({ draft: full } satisfies JdDraftResponse);
  } catch (error) {
    if (error instanceof HrAiError) return NextResponse.json({ error: error.message }, { status: error.status });
    const { message, status } = accessErrorResponse(error);
    if (status === 500) console.error('[hr/ai/jd] failed', error);
    return NextResponse.json({ error: status === 500 ? 'The job description could not be drafted.' : message }, { status });
  }
}
