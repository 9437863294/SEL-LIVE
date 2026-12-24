import { NextResponse } from 'next/server';
import { FieldValue } from 'firebase-admin/firestore';
import {
  AccessDeniedError,
  accessErrorResponse,
  authenticateAccess,
  requireAccess,
  requireAnyAccess,
  type AccessRequestContext,
} from '@/lib/access-control-server';
import { hasPermission } from '@/lib/access-control';
import { getFirebaseAdminFirestore } from '@/lib/firebase-admin';
import { recordHrActivity, refererPath } from '@/lib/hr-activity-server';
import {
  JD_ACTIONS,
  JD_EDITABLE_STATUSES,
  currentJobDescription,
  jdHasBody,
  jdVersions,
  planJdSave,
  sameJdContent,
  sanitizeJdContent,
  type JdAction,
  type JdActionRequest,
  type JdActionResponse,
  type JdContent,
  type JdStatus,
} from '@/lib/hr-jd';
import {
  EMPLOYMENT_TYPES,
  HR_COLLECTIONS,
  isTerminalRequirementStatus,
  type EmploymentType,
  type HrRequirement,
  type JobDescription,
} from '@/lib/hr-requirement';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const RESOURCE = 'HR & Recruitment.Job Descriptions';

type StoredJd = JobDescription & { isDeleted?: boolean };

const ACTIVITY: Record<'create' | 'update' | 'newVersion' | 'submit' | 'approve' | 'archive', string> = {
  create: 'JD created',
  update: 'JD updated',
  newVersion: 'JD revised',
  submit: 'JD sent for approval',
  approve: 'JD approved',
  archive: 'JD archived',
};

/** What happened, for the activity trail and the answer. */
interface Outcome {
  kind: keyof typeof ACTIVITY | 'unchanged';
  jd: { id: string; version: number; status: JdStatus } | null;
  requirement: HrRequirement;
  oldStatus?: JdStatus;
  aiDrafted?: boolean;
}

const can = (context: AccessRequestContext, action: string) => hasPermission(context.access, RESOURCE, action);

/** The employment type as the model knows it; anything else falls back to the requirement's. */
function employmentTypeOf(value: string, requirement: HrRequirement): EmploymentType | null {
  if ((EMPLOYMENT_TYPES as readonly string[]).includes(value)) return value as EmploymentType;
  return requirement.employmentType || null;
}

/** The content as written to the document: every field, nothing undefined. */
function contentFields(content: JdContent, requirement: HrRequirement) {
  return { ...content, employmentType: employmentTypeOf(content.employmentType, requirement) };
}

/**
 * `POST /api/hr/jd` — a requirement's job description (src/lib/hr-jd.ts), written by the server only
 * (the rules keep `jobDescriptions` read-only in the browser):
 *
 *   - `save` `{ requirementId, jobDescriptionId, content, aiDrafted }` — the first save makes version 1
 *     as a Draft; a Draft or one waiting for approval is saved in place; an Approved or Published one
 *     gets the next version as a Draft (`supersedesId`), so what was approved never changes. The first
 *     save needs Job Descriptions › Add, every later one Edit. `jobDescriptionId` is the version the
 *     screen was editing (null for none); when someone saved another version meanwhile the save is
 *     refused (409) instead of overwriting it.
 *   - `submit` `{ requirementId, jobDescriptionId }` — Draft → Pending Approval (Add or Edit).
 *   - `approve` — Draft or Pending Approval → Approved (Approve).
 *   - `archive` — any version not archived (Archive); refused while its vacancy is live.
 *
 * Keeps `hrRequirements/{id}.jobDescriptionId` on the current version. Never touches `posting`
 * (written by the careers routes).
 */
export async function POST(request: Request) {
  let context: AccessRequestContext;
  try {
    context = await authenticateAccess(request);
    requireAccess(context, 'HR & Recruitment', 'View Module');
  } catch (error) {
    const { message, status } = accessErrorResponse(error);
    return NextResponse.json({ error: message }, { status });
  }

  try {
    const body = (await request.json().catch(() => null)) as Partial<JdActionRequest> | null;
    const action = body?.action as JdAction | undefined;
    if (!action || !(JD_ACTIONS as readonly string[]).includes(action)) throw new AccessDeniedError('Unknown action.', 400);
    const requirementId = typeof body?.requirementId === 'string' ? body.requirementId.trim() : '';
    if (!requirementId) throw new AccessDeniedError('Which requirement?', 400);
    const jobDescriptionId = typeof body?.jobDescriptionId === 'string' && body.jobDescriptionId.trim() ? body.jobDescriptionId.trim() : null;

    // Fail fast on the permission the action needs at the least; `save` settles Add or Edit below.
    if (action === 'save' || action === 'submit') {
      requireAnyAccess(context, [
        { resource: RESOURCE, action: 'Add' },
        { resource: RESOURCE, action: 'Edit' },
      ]);
    } else if (action === 'approve') requireAccess(context, RESOURCE, 'Approve');
    else requireAccess(context, RESOURCE, 'Archive');
    if (action !== 'save' && !jobDescriptionId) throw new AccessDeniedError('Which version of the job description?', 400);

    const content = action === 'save' ? sanitizeJdContent(body?.content) : null;
    if (content && !jdHasBody(content)) throw new AccessDeniedError('Write the job description before saving it.', 400);
    const aiDrafted = body?.aiDrafted === true;

    const db = getFirebaseAdminFirestore();
    const organizationId = context.organizationId || 'default';
    const requirementRef = db.collection(HR_COLLECTIONS.requirements).doc(requirementId);
    const descriptions = db.collection(HR_COLLECTIONS.jobDescriptions);
    const actor = { userId: context.userId, userName: context.userName, userEmail: context.userEmail };
    const stamp = () => ({ updatedAt: FieldValue.serverTimestamp(), updatedBy: actor.userId, updatedByName: actor.userName });

    const outcome = await db.runTransaction<Outcome>(async transaction => {
      const requirementSnap = await transaction.get(requirementRef);
      const requirement = requirementSnap.exists
        ? ({ id: requirementSnap.id, ...requirementSnap.data() } as HrRequirement & { isDeleted?: boolean })
        : null;
      if (!requirement || requirement.isDeleted === true || (requirement.organizationId || 'default') !== organizationId) {
        throw new AccessDeniedError('Requirement not found.', 404);
      }
      if (action !== 'archive' && isTerminalRequirementStatus(requirement.status)) {
        throw new AccessDeniedError('This requirement is closed, so its job description can no longer change.', 409);
      }

      const rowsSnap = await transaction.get(
        descriptions.where('organizationId', '==', requirement.organizationId || organizationId).where('requirementId', '==', requirementId),
      );
      const rows = jdVersions(rowsSnap.docs.map(entry => ({ id: entry.id, ...entry.data() }) as StoredJd));
      const title = (requirement.jobTitle || requirement.designation || 'Job description').trim();
      const position = { title, designation: requirement.designation || '', grade: requirement.grade || '' };

      /** The requirement points at whichever version is current after this write. */
      const pointRequirementAt = (id: string | null) => {
        if ((requirement.jobDescriptionId || null) === id) return;
        transaction.update(requirementRef, { jobDescriptionId: id ?? FieldValue.delete() });
      };

      if (action === 'save' && content) {
        const plan = planJdSave(rows, jobDescriptionId);
        if (plan.kind === 'conflict') {
          throw new AccessDeniedError('Someone saved this job description while you were editing. Reload it and make your changes again.', 409);
        }
        const needed = plan.kind === 'create' && rows.length === 0 ? 'Add' : 'Edit';
        if (!can(context, needed)) throw new AccessDeniedError(`${needed} permission on ${RESOURCE} is required.`);

        if (plan.kind === 'update') {
          const target = plan.target;
          if (sameJdContent(target, content) && target.title === title) {
            return { kind: 'unchanged', jd: { id: target.id, version: target.version || 1, status: target.status }, requirement };
          }
          const marked = target.aiDrafted === true || aiDrafted;
          transaction.update(descriptions.doc(target.id), { ...contentFields(content, requirement), ...position, aiDrafted: marked, ...stamp() });
          pointRequirementAt(target.id);
          return { kind: 'update', jd: { id: target.id, version: target.version || 1, status: target.status }, requirement, aiDrafted: marked };
        }

        if (plan.kind === 'newVersion' && sameJdContent(plan.base, content)) {
          return { kind: 'unchanged', jd: { id: plan.base.id, version: plan.base.version || 1, status: plan.base.status }, requirement };
        }

        const ref = descriptions.doc();
        // A revision of an AI-drafted version still carries Claude's text.
        const marked = aiDrafted || (plan.kind === 'newVersion' && plan.base.aiDrafted === true);
        transaction.set(ref, {
          organizationId: requirement.organizationId || organizationId,
          requirementId,
          isMaster: false,
          version: plan.version,
          ...(plan.supersedesId ? { supersedesId: plan.supersedesId } : {}),
          status: 'Draft',
          ...position,
          ...contentFields(content, requirement),
          showCtcRange: false,
          aiDrafted: marked,
          createdAt: FieldValue.serverTimestamp(),
          createdBy: actor.userId,
          createdByName: actor.userName,
          ...stamp(),
        });
        pointRequirementAt(ref.id);
        return { kind: plan.kind, jd: { id: ref.id, version: plan.version, status: 'Draft' }, requirement, aiDrafted: marked };
      }

      const target = rows.find(row => row.id === jobDescriptionId);
      if (!target) throw new AccessDeniedError('Job description not found.', 404);
      const current = currentJobDescription(rows);

      if (action === 'submit' || action === 'approve') {
        if (target.id !== current?.id) {
          throw new AccessDeniedError('A newer version of this job description exists. Reload it.', 409);
        }
        if (action === 'submit') {
          if (target.status !== 'Draft') throw new AccessDeniedError(`This job description is ${target.status.toLowerCase()}, not a draft.`, 409);
          transaction.update(descriptions.doc(target.id), { status: 'Pending Approval', ...stamp() });
          pointRequirementAt(target.id);
          return { kind: 'submit', jd: { id: target.id, version: target.version || 1, status: 'Pending Approval' }, requirement, oldStatus: target.status };
        }
        if (!JD_EDITABLE_STATUSES.includes(target.status)) {
          throw new AccessDeniedError(`This job description is already ${target.status.toLowerCase()}.`, 409);
        }
        if (!jdHasBody(target)) throw new AccessDeniedError('This job description is empty. Write it before approving it.', 409);
        transaction.update(descriptions.doc(target.id), {
          status: 'Approved',
          approvedBy: actor.userId,
          approvedByName: actor.userName,
          approvedAt: FieldValue.serverTimestamp(),
          ...stamp(),
        });
        pointRequirementAt(target.id);
        return { kind: 'approve', jd: { id: target.id, version: target.version || 1, status: 'Approved' }, requirement, oldStatus: target.status };
      }

      // archive
      if (target.status === 'Archived') throw new AccessDeniedError('This job description is already archived.', 409);
      if (target.posting?.status === 'LIVE') {
        throw new AccessDeniedError('This version is posted as a live vacancy. Close the vacancy before archiving it.', 409);
      }
      transaction.update(descriptions.doc(target.id), { status: 'Archived', ...stamp() });
      const after = currentJobDescription(rows.filter(row => row.id !== target.id));
      pointRequirementAt(after?.id ?? null);
      return { kind: 'archive', jd: { id: target.id, version: target.version || 1, status: 'Archived' }, requirement, oldStatus: target.status };
    });

    const { requirement, jd, kind } = outcome;
    if (kind !== 'unchanged' && jd) {
      const reference = requirement.requirementNumber || 'Requirement';
      const what = `${reference}: job description v${jd.version} for ${requirement.designation || 'the position'}`;
      const summaries: Record<keyof typeof ACTIVITY, string> = {
        create: `${what} created`,
        update: `${what} saved`,
        newVersion: `${what} started from the approved version`,
        submit: `${what} sent for approval`,
        approve: `${what} approved`,
        archive: `${what} archived`,
      };
      // Who did what to which version; the description's text stays out of the trail.
      await recordHrActivity(db, {
        organizationId,
        entityType: 'jobDescription',
        entityId: jd.id,
        requirementId: requirement.id,
        action: ACTIVITY[kind],
        summary: summaries[kind],
        oldValue: outcome.oldStatus ? { status: outcome.oldStatus } : null,
        newValue: {
          requirementNumber: requirement.requirementNumber || null,
          version: jd.version,
          status: jd.status,
          ...(outcome.aiDrafted !== undefined ? { aiDrafted: outcome.aiDrafted } : {}),
        },
        actor,
        pagePath: refererPath(request),
      }).catch(error => console.error('[hr/jd] activity not recorded', error));
    }

    return NextResponse.json({
      ok: true,
      jobDescriptionId: jd?.id ?? null,
      ...(jd ? { version: jd.version, status: jd.status } : {}),
      ...(outcome.kind === 'unchanged' ? { unchanged: true } : {}),
    } satisfies JdActionResponse);
  } catch (error) {
    const { message, status } = accessErrorResponse(error);
    if (status === 500) console.error('[hr/jd] failed', error);
    return NextResponse.json({ error: status === 500 ? 'The job description could not be saved.' : message }, { status });
  }
}
