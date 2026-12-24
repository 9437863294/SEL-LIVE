import { NextResponse } from 'next/server';
import {
  AccessDeniedError,
  accessErrorResponse,
  authenticateAccess,
  requireAccess,
  type AccessRequestContext,
} from '@/lib/access-control-server';
import { getFirebaseAdminFirestore } from '@/lib/firebase-admin';
import { recordHrActivity, refererPath } from '@/lib/hr-activity-server';
import {
  JOB_CHANNELS,
  JOB_CHANNEL_LABELS,
  POSTING_ACTIONS,
  closesOnProblem,
  defaultClosesOn,
  makePostingSlug,
  nextPosting,
  pickVacancyPosting,
  type JobChannelKey,
  type PostingAction,
  type PostingChange,
} from '@/lib/hr-careers';
import { HR_COLLECTIONS, isRecruitingStatus, type HrRequirement, type JobDescription } from '@/lib/hr-requirement';
import type { JobPosting } from '@/lib/hr-recruitment-automation';
import { loadHrServerSettings } from '@/lib/hr-settings-server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const RESOURCE = 'HR & Recruitment.Job Descriptions';
const SWITCHED_OFF = 'Publishing vacancies is switched off in HR Settings › AI & automation.';

const ACTIVITY: Record<PostingAction, string> = {
  publish: 'Vacancy published',
  update: 'Vacancy changed',
  close: 'Vacancy closed',
  reopen: 'Vacancy reopened',
};

type JobDescriptionDoc = JobDescription & { isDeleted?: boolean; posting?: JobPosting | null };

/**
 * `POST /api/hr/careers/posting` `{ jobDescriptionId, action, channels?, closesOn?, showCtcRange?, ctcRangeText? }`
 * — a requirement's vacancy on the careers website, the referral board and the job portals
 * (src/lib/hr-careers.ts). Needs Job Descriptions › Publish and HR Settings › AI & automation ›
 * Careers switched on (closing works even when it is off).
 *
 *   - `publish`: an Approved or Published job description of a recruiting requirement goes live on
 *     the chosen channels (each must be on in settings). When an earlier version of it already has
 *     a vacancy, the address and counts move to this version and the earlier one is closed, so the
 *     links already shared keep working.
 *   - `update`: channels, closing date, CTC range of a live vacancy.
 *   - `close` / `reopen`.
 *
 * Writes only `posting` and, on publishing, `status: 'Published'` on the job description.
 */
export async function POST(request: Request) {
  let context: AccessRequestContext;
  try {
    context = await authenticateAccess(request);
    requireAccess(context, 'HR & Recruitment', 'View Module');
    requireAccess(context, RESOURCE, 'Publish');
  } catch (error) {
    const { message, status } = accessErrorResponse(error);
    return NextResponse.json({ error: message }, { status });
  }

  try {
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const jobDescriptionId = typeof body?.jobDescriptionId === 'string' ? body.jobDescriptionId.trim() : '';
    const action = body?.action as PostingAction | undefined;
    if (!jobDescriptionId) throw new AccessDeniedError('Which job description?', 400);
    if (!action || !(POSTING_ACTIONS as readonly string[]).includes(action)) throw new AccessDeniedError('Unknown action.', 400);

    const db = getFirebaseAdminFirestore();
    const organizationId = context.organizationId || 'default';
    const settings = await loadHrServerSettings(db, organizationId);
    const careers = settings.careers;
    if (!careers.enabled && action !== 'close') throw new AccessDeniedError(SWITCHED_OFF, 403);

    // What the caller asked to change, checked against the settings.
    const change: PostingChange = {};
    if (body?.channels !== undefined) {
      if (!Array.isArray(body.channels)) throw new AccessDeniedError('Choose where to publish the vacancy.', 400);
      const asked = body.channels.filter((value): value is JobChannelKey => (JOB_CHANNELS as readonly string[]).includes(String(value)));
      const off = asked.filter(channel => !careers.channels[channel]);
      if (off.length) {
        throw new AccessDeniedError(`${off.map(channel => JOB_CHANNEL_LABELS[channel]).join(', ')} ${off.length === 1 ? 'is' : 'are'} switched off in HR Settings › AI & automation.`, 400);
      }
      change.channels = asked;
    }
    if (body?.closesOn !== undefined) {
      const closesOn = body.closesOn === null || body.closesOn === '' ? null : String(body.closesOn);
      const problem = closesOnProblem(closesOn);
      if (problem) throw new AccessDeniedError(problem, 400);
      change.closesOn = closesOn;
    }
    if (body?.showCtcRange !== undefined) change.showCtcRange = body.showCtcRange === true;
    if (body?.ctcRangeText !== undefined) {
      change.ctcRangeText = typeof body.ctcRangeText === 'string' ? body.ctcRangeText.trim().slice(0, 120) || null : null;
    }

    const descriptions = db.collection(HR_COLLECTIONS.jobDescriptions);
    const jdRef = descriptions.doc(jobDescriptionId);
    const actor = { userId: context.userId, userName: context.userName, userEmail: context.userEmail };

    const outcome = await db.runTransaction(async transaction => {
      const jdSnap = await transaction.get(jdRef);
      const jd = jdSnap.exists ? ({ id: jdSnap.id, ...jdSnap.data() } as JobDescriptionDoc) : null;
      if (!jd || jd.isDeleted === true || (jd.organizationId || 'default') !== organizationId) {
        throw new AccessDeniedError('Job description not found.', 404);
      }
      if (!jd.requirementId) throw new AccessDeniedError("Only a requirement's job description can be published as a vacancy.", 400);

      const [requirementSnap, siblingsSnap] = await Promise.all([
        transaction.get(db.collection(HR_COLLECTIONS.requirements).doc(jd.requirementId)),
        transaction.get(descriptions.where('requirementId', '==', jd.requirementId)),
      ]);
      const requirement = requirementSnap.exists
        ? ({ id: requirementSnap.id, ...requirementSnap.data() } as HrRequirement & { isDeleted?: boolean })
        : null;
      if (!requirement || requirement.isDeleted === true || (requirement.organizationId || 'default') !== organizationId) {
        throw new AccessDeniedError('Requirement not found.', 404);
      }

      const opening = action === 'publish' || action === 'reopen';
      if (opening && jd.status !== 'Approved' && jd.status !== 'Published') {
        throw new AccessDeniedError('Only an approved job description can be published. Approve it first.', 409);
      }
      if (opening && !isRecruitingStatus(requirement.status)) {
        throw new AccessDeniedError(
          `The requirement is ${String(requirement.status).toLowerCase().replace(/_/g, ' ')}, not open for recruitment, so its vacancy cannot be published.`,
          409,
        );
      }

      // Another version of this job description holding the vacancy (publishing moves it here).
      const siblings = siblingsSnap.docs
        .map(entry => ({ id: entry.id, ...entry.data() }) as JobDescriptionDoc)
        .filter(row => row.id !== jd.id && row.isDeleted !== true && (row.organizationId || 'default') === organizationId);
      const previous = action === 'publish' && !jd.posting ? pickVacancyPosting(siblings) : null;

      let slug = jd.posting?.slug || previous?.posting?.slug || '';
      if (!slug) {
        // Readable, and checked: the id part grows until no other job description holds the address.
        for (let idLength = 6; idLength <= 20; idLength += 4) {
          const candidate = makePostingSlug({ designation: requirement.designation || jd.designation, title: jd.title, location: jd.location || requirement.location, id: jd.id, idLength });
          const taken = await transaction.get(descriptions.where('posting.slug', '==', candidate).limit(1));
          if (taken.empty) {
            slug = candidate;
            break;
          }
        }
        if (!slug) throw new AccessDeniedError('A unique address for this vacancy could not be made. Try again.', 409);
      }

      const nowIso = new Date().toISOString();
      const enabledChannels = JOB_CHANNELS.filter(channel => careers.channels[channel]);
      const result = nextPosting({
        action,
        current: jd.posting ?? null,
        inherited: previous?.posting ?? null,
        slug,
        actor,
        change,
        defaults: {
          channels: enabledChannels,
          closesOn: defaultClosesOn(careers.defaultOpenDays),
          showCtcRange: careers.showCtcRange,
        },
        nowIso,
      });
      if ('error' in result) throw new AccessDeniedError(result.error, result.status);
      const posting = result.posting;
      if (posting.status === 'LIVE' && !posting.channels.length) throw new AccessDeniedError('Choose at least one place to publish the vacancy.', 400);
      if (posting.status === 'LIVE' && action !== 'update' && posting.channels.some(channel => !careers.channels[channel])) {
        // Reopening keeps the channels it had; one switched off since then is dropped.
        posting.channels = posting.channels.filter(channel => careers.channels[channel]);
        if (!posting.channels.length) throw new AccessDeniedError('Every place this vacancy was published to is now switched off. Choose where to publish it.', 400);
      }
      if (posting.showCtcRange && !posting.ctcRangeText && !jd.ctcRangeText) {
        throw new AccessDeniedError('Enter the CTC range to show, or switch “Show CTC range” off.', 400);
      }

      transaction.update(jdRef, action === 'publish' ? { posting, status: 'Published' } : { posting });
      if (previous?.posting && previous.posting.status === 'LIVE') {
        transaction.update(descriptions.doc(previous.id), {
          posting: { ...previous.posting, status: 'CLOSED', closedAt: nowIso, closedBy: actor.userId, closedByName: actor.userName },
        });
      }
      return { jd, requirement, posting, previous, oldPosting: jd.posting ?? null };
    });

    const { jd, requirement, posting, previous, oldPosting } = outcome;
    const where = posting.channels.map(channel => JOB_CHANNEL_LABELS[channel]).join(', ');
    const reference = `${requirement.requirementNumber || 'Requirement'} — ${requirement.designation || jd.title || 'vacancy'}`;
    const summaries: Record<PostingAction, string> = {
      publish: `${reference} published to ${where}${posting.closesOn ? ` until ${posting.closesOn}` : ''}${previous ? ` (moved from version ${previous.version || 1})` : ''}`,
      update: `${reference}: vacancy changed — ${where}${posting.closesOn ? `, closes ${posting.closesOn}` : ', open until closed'}`,
      close: `${reference}: vacancy closed`,
      reopen: `${reference} reopened on ${where}${posting.closesOn ? ` until ${posting.closesOn}` : ''}`,
    };
    const facts = (value: JobPosting | null) =>
      value
        ? {
            status: value.status,
            channels: value.channels,
            closesOn: value.closesOn || null,
            showCtcRange: Boolean(value.showCtcRange),
            ctcRangeText: value.showCtcRange ? value.ctcRangeText || null : null,
          }
        : null;
    await recordHrActivity(db, {
      organizationId,
      entityType: 'jobDescription',
      entityId: jd.id,
      requirementId: requirement.id,
      action: ACTIVITY[action],
      summary: summaries[action],
      oldValue: facts(oldPosting),
      newValue: { ...facts(posting), slug: posting.slug, requirementNumber: requirement.requirementNumber || null },
      actor,
      pagePath: refererPath(request),
    }).catch(error => console.error('[hr/careers/posting] activity not recorded', error));

    return NextResponse.json({ ok: true, jobDescriptionId: jd.id, posting });
  } catch (error) {
    const { message, status } = accessErrorResponse(error);
    if (status === 500) console.error('[hr/careers/posting] failed', error);
    return NextResponse.json({ error: status === 500 ? 'The vacancy could not be saved. Try again.' : message }, { status });
  }
}
