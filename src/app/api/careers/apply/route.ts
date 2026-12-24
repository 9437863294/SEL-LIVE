import { randomUUID } from 'node:crypto';
import { after, NextResponse } from 'next/server';
import { FieldValue } from 'firebase-admin/firestore';
import { ACTIVITY_MODULES } from '@/lib/activity-modules';
import { withCreateAuditServer, withUpdateAuditServer } from '@/lib/audit-fields-server';
import { getFirebaseAdminBucket, getFirebaseAdminFirestore } from '@/lib/firebase-admin';
import { recordHrActivity } from '@/lib/hr-activity-server';
import {
  JOB_CHANNEL_LABELS,
  JOB_CHANNEL_SOURCES,
  channelFromSrc,
  cleanReferralMark,
  indiaDate,
  isPostingSlug,
  validateApplicant,
  type CareersApplicant,
} from '@/lib/hr-careers';
import {
  allowAttempt,
  clientAddress,
  findExistingCandidate,
  findVacancyBySlug,
  referralSettingsOf,
  resolveReferrer,
  type CareersReferrer,
} from '@/lib/hr-careers-server';
import { publicBaseUrl } from '@/lib/hr-document-portal-server';
import {
  HR_COLLECTIONS,
  deriveRecruitingStatus,
  financialYearForHrDate,
  hrDocumentNumber,
  isRecruitingStatus,
  summarizeRequirementFill,
  type HrDocKind,
  type HrRequirement,
} from '@/lib/hr-requirement';
import {
  HR_RESUME_STORAGE_PREFIX,
  resumeBytesMatch,
  resumeContentType,
  resumeFileProblem,
  safeResumeFileName,
  type HrResumeContentType,
} from '@/lib/hr-resume';
import { autoAnalyseNewApplication } from '@/lib/hr-resume-analysis-server';
import { autoSendScreeningLink } from '@/lib/hr-screening-server';
import { dispatchNotificationServer } from '@/lib/notifications-server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// The resume analysis and the screening link run after the answer is sent, within this limit.
export const maxDuration = 300;

const CLOSED = 'This position is no longer open for applications.';
const DUPLICATE = 'We already have your application for this position. HR will contact you if your profile matches.';
const BUSY = 'Too many attempts from this connection. Please wait a few minutes and try again.';
const FAILED = 'Your application could not be sent. Please try again in a minute.';
/** A resume is at most 5 MB; the rest of the form is small. */
const MAX_BODY_BYTES = 7 * 1024 * 1024;

const json = (body: Record<string, unknown>, status = 200) =>
  NextResponse.json(body, { status, headers: { 'cache-control': 'private, no-store' } });

/** `HR-CAN` / `HR-APP` / `HR-REF` counters, keyed exactly as the browser service keys them. */
const counterKey = (organizationId: string, kind: HrDocKind, financialYear: string) =>
  `${organizationId}__${kind}__${financialYear}`.replace(/\//g, '_');

/** The financial year of today in India (the browser service reads the user's local date, which is India's). */
function indiaFinancialYear(): string {
  const [year, month, day] = indiaDate().split('-').map(Number);
  return financialYearForHrDate(new Date(year, month - 1, day));
}

/**
 * `POST /api/careers/apply` (multipart, public) — an application from a vacancy page
 * (`/careers/<slug>`, src/lib/hr-careers.ts). Fields: slug, src, ref, name, email, mobile,
 * currentLocation, totalExperienceYears, currentCompany, currentDesignation, noticePeriodDays,
 * consent, resume (file), and `website`, a honeypot a person never fills.
 *
 * Finds the candidate by email or mobile (filling only their empty fields; a new resume replaces the
 * old one) or adds them, numbers the candidate and the application in one transaction with the
 * browser service's counters, files the application at New against the vacancy's requirement with
 * the channel's source, and counts it on the requirement, the candidate and the posting. A second
 * application to the same requirement is refused politely. A referral link (`ref`) names the
 * employee and, when the referral programme is on, adds a referral record they can follow.
 *
 * After answering: the requirement's recruiter is told, and the resume analysis and screening link
 * run if HR Settings turn them on (`after`, both never throw).
 */
export async function POST(request: Request) {
  // A person correcting the form a few times stays well inside this; a script does not.
  if (!allowAttempt(`apply:${clientAddress(request)}`, 12)) return json({ error: BUSY }, 429);
  const length = Number(request.headers.get('content-length') || 0);
  if (length > MAX_BODY_BYTES) return json({ error: 'The resume is too large — it should be under 5 MB.' }, 413);

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return json({ error: 'Send the application from the form on the vacancy page.' }, 400);
  }
  const text = (name: string) => {
    const value = form.get(name);
    return typeof value === 'string' ? value : '';
  };

  // A bot fills every field it sees; a person never sees this one. Answer as if it worked.
  if (text('website').trim()) return json({ ok: true, applicationNumber: null });

  const slug = text('slug').trim().toLowerCase();
  if (!isPostingSlug(slug)) return json({ error: CLOSED, closed: true }, 410);

  let uploadedPath: string | null = null;
  try {
    const db = getFirebaseAdminFirestore();
    const lookup = await findVacancyBySlug(db, slug);
    if (lookup.state !== 'open' || !lookup.record || !lookup.settings) return json({ error: CLOSED, closed: true }, 410);
    const { record, settings } = lookup;
    const careers = settings.careers;
    const organizationId = record.organizationId;
    const requirement = record.requirement as HrRequirement;
    const jd = record.jobDescription;

    // The applicant.
    const consentText = careers.consentText.trim();
    const { applicant, errors } = validateApplicant(
      {
        name: text('name'),
        email: text('email'),
        mobile: text('mobile'),
        currentLocation: text('currentLocation'),
        totalExperienceYears: text('totalExperienceYears'),
        currentCompany: text('currentCompany'),
        currentDesignation: text('currentDesignation'),
        noticePeriodDays: text('noticePeriodDays'),
        consent: text('consent'),
      },
      { consentRequired: Boolean(consentText) },
    );

    // The resume.
    const file = form.get('resume');
    let resume: { bytes: Uint8Array; contentType: HrResumeContentType; fileName: string } | null = null;
    let resumeError: string | null = null;
    if (file && typeof file !== 'string' && file.size > 0) {
      resumeError = resumeFileProblem({ name: file.name, type: file.type, size: file.size });
      if (!resumeError) {
        const contentType = resumeContentType(file.name, file.type)!;
        const bytes = new Uint8Array(await file.arrayBuffer());
        if (resumeBytesMatch(contentType, bytes)) resume = { bytes, contentType, fileName: safeResumeFileName(file.name) };
        else resumeError = 'This file is not a readable PDF or Word document. Save it again as a PDF and try again.';
      }
    } else if (careers.requireResume) {
      resumeError = 'Attach your resume (PDF or Word, up to 5 MB).';
    }

    if (!applicant || resumeError) {
      const fields: Record<string, string> = { ...errors, ...(resumeError ? { resume: resumeError } : {}) };
      return json({ error: 'Please check the highlighted fields.', fields }, 422);
    }

    // Where it came from.
    const channel = channelFromSrc(text('src'));
    const referrer = await resolveReferrer(db, organizationId, cleanReferralMark(text('ref')));
    const source = JOB_CHANNEL_SOURCES[referrer ? 'referral' : channel];
    const postingChannel = referrer ? 'referral' : channel;
    const sourceDetail = referrer
      ? `Referred by ${referrer.name} (careers page)`
      : `${JOB_CHANNEL_LABELS[channel]} — vacancy ${slug}`;

    // The candidate, if we know them already, and whether they applied for this before.
    const existing = await findExistingCandidate(db, organizationId, applicant);
    if (existing) {
      const earlier = await db.collection(HR_COLLECTIONS.applications).where('candidateId', '==', existing.id).get();
      const already = earlier.docs.some(entry => {
        const data = entry.data() as { requirementId?: string; isDeleted?: boolean };
        return data.requirementId === requirement.id && data.isDeleted !== true;
      });
      if (already) return json({ error: DUPLICATE, duplicate: true }, 409);
    }

    const candidateRef = existing ? db.collection(HR_COLLECTIONS.candidates).doc(existing.id) : db.collection(HR_COLLECTIONS.candidates).doc();
    const actor = { userId: `candidate:${candidateRef.id}`, userName: `${applicant.name} (careers page)` };

    // A candidate HR marked do-not-hire is not put back in a pipeline by applying; HR sees the attempt.
    if (existing && (existing as { doNotHire?: boolean }).doNotHire === true) {
      await recordHrActivity(db, {
        organizationId,
        entityType: 'candidate',
        entityId: existing.id,
        requirementId: requirement.id,
        action: 'Careers application not filed',
        summary: `${applicant.name} applied for ${requirement.designation} (${requirement.requirementNumber}) through ${JOB_CHANNEL_LABELS[postingChannel]}; not added to the pipeline because the candidate is marked do-not-hire.`,
        actor,
        candidateId: existing.id,
      }).catch(error => console.error('[careers/apply] activity not recorded', error));
      return json({ ok: true, applicationNumber: null, firstName: applicant.name.split(' ')[0] });
    }

    // Store the resume first, exactly as POST /api/hr/resumes does, so /api/hr/resumes/[id] opens it.
    let stored: { resumeFileId: string; resumeFileName: string; resumeFileSize: number; resumeContentType: HrResumeContentType } | null = null;
    if (resume) {
      const resumeFileId = randomUUID().replace(/-/g, '');
      uploadedPath = `${HR_RESUME_STORAGE_PREFIX}/${organizationId}/${resumeFileId}`;
      await getFirebaseAdminBucket()
        .file(uploadedPath)
        .save(Buffer.from(resume.bytes), {
          contentType: resume.contentType,
          resumable: false,
          metadata: { metadata: { originalName: resume.fileName, uploadedBy: actor.userId, uploadedByName: actor.userName } },
        });
      stored = { resumeFileId, resumeFileName: resume.fileName, resumeFileSize: resume.bytes.byteLength, resumeContentType: resume.contentType };
    }

    const referrals = referralSettingsOf(settings);
    const makeReferral = Boolean(referrer && referrals.enabled);
    const applicationRef = db.collection(HR_COLLECTIONS.applications).doc();
    const referralRef = makeReferral ? db.collection(HR_COLLECTIONS.referrals).doc() : null;
    const requirementRef = db.collection(HR_COLLECTIONS.requirements).doc(requirement.id);
    const jdRef = db.collection(HR_COLLECTIONS.jobDescriptions).doc(jd.id);
    const financialYear = indiaFinancialYear();
    const kinds: HrDocKind[] = [...(existing ? [] : (['candidate'] as HrDocKind[])), 'application', ...(makeReferral ? (['referral'] as HrDocKind[]) : [])];
    const counters = db.collection(HR_COLLECTIONS.counters);

    const outcome = await db.runTransaction(async transaction => {
      // Every read first (Firestore's rule for transactions).
      const counterRefs = kinds.map(kind => counters.doc(counterKey(organizationId, kind, financialYear)));
      const reads = await transaction.getAll(...counterRefs, requirementRef, ...(existing ? [candidateRef] : []));
      const counterSnaps = reads.slice(0, kinds.length);
      const requirementSnap = reads[kinds.length];
      const candidateSnap = existing ? reads[kinds.length + 1] : null;
      if (existing) {
        const duplicate = await transaction.get(db.collection(HR_COLLECTIONS.applications).where('candidateId', '==', existing.id));
        if (duplicate.docs.some(entry => entry.data().requirementId === requirement.id && entry.data().isDeleted !== true)) return { duplicate: true as const };
      }
      const current = { id: requirementSnap.id, ...requirementSnap.data() } as HrRequirement & { isDeleted?: boolean };
      if (!requirementSnap.exists || current.isDeleted === true || !isRecruitingStatus(current.status)) return { closed: true as const };

      const numbers = {} as Partial<Record<HrDocKind, string>>;
      kinds.forEach((kind, index) => {
        const sequence = Number(counterSnaps[index].data()?.nextSequence || 1);
        numbers[kind] = hrDocumentNumber({ kind, financialYear, sequence });
        transaction.set(
          counterRefs[index],
          { organizationId, kind, financialYear, nextSequence: sequence + 1, updatedAt: FieldValue.serverTimestamp() },
          { merge: true },
        );
      });

      const candidateNumber = existing ? String(candidateSnap?.data()?.candidateNumber || '') : (numbers.candidate as string);
      writeCandidate(transaction, {
        ref: candidateRef,
        current: candidateSnap?.exists ? (candidateSnap.data() as Record<string, unknown>) : null,
        applicant,
        stored,
        organizationId,
        candidateNumber,
        source,
        sourceDetail,
        referrer,
        requirement: current,
        actor,
      });

      const applicationNumber = numbers.application as string;
      transaction.set(applicationRef, {
        organizationId,
        applicationNumber,
        requirementId: current.id,
        requirementNumber: current.requirementNumber || '',
        candidateId: candidateRef.id,
        candidateName: applicant.name,
        candidateMobile: applicant.mobile,
        designation: current.designation || '',
        departmentId: current.departmentId || '',
        projectId: current.projectId || '',
        stage: 'NEW',
        stagesReached: ['NEW'],
        stageChangedAt: FieldValue.serverTimestamp(),
        stageChangedBy: actor.userId,
        source,
        sourceDetail,
        agencyId: '',
        recruiterId: current.primaryRecruiterId || '',
        recruiterName: current.primaryRecruiterName || '',
        isInternal: false,
        interviewCount: 0,
        appliedAt: FieldValue.serverTimestamp(),
        postingId: jd.id,
        postingChannel,
        ...(referrer ? { referredByEmployeeId: referrer.employeeId, referredByEmployeeName: referrer.name } : {}),
        ...(consentText ? { applicantConsent: { text: consentText, givenAt: new Date().toISOString() } } : {}),
        ...withCreateAuditServer(actor),
      });

      // The requirement's counters move as refreshRequirementCounters would for one more New application.
      const applicationCount = (Number(current.applicationCount) || 0) + 1;
      const screeningCount = (Number(current.screeningCount) || 0) + 1;
      const fill = summarizeRequirementFill({
        requestedQuantity: current.requestedQuantity,
        joinedCount: current.joinedCount,
        offerAcceptedCount: current.offerAcceptedCount,
        offeredCount: current.offeredCount,
        inPipelineCount: applicationCount,
        cancelledPositions: current.cancelledPositions,
      });
      transaction.update(requirementRef, {
        applicationCount,
        screeningCount,
        status: deriveRecruitingStatus({
          offered: (Number(current.offeredCount) || 0) + (Number(current.offerAcceptedCount) || 0),
          selected: current.selectedCount,
          interviewing: current.interviewingCount,
          screening: screeningCount,
          sourced: applicationCount,
          joined: fill.joined,
          requested: fill.effectiveRequired,
        }),
      });

      transaction.update(jdRef, {
        'posting.applicationCount': FieldValue.increment(1),
        [`posting.applicationsByChannel.${postingChannel}`]: FieldValue.increment(1),
      });

      if (referralRef && referrer) {
        transaction.set(referralRef, {
          organizationId,
          referralNumber: numbers.referral as string,
          requirementId: current.id,
          requirementNumber: current.requirementNumber || '',
          referredByEmployeeId: referrer.employeeId,
          referredByEmployeeName: referrer.name,
          ...(referrer.userId ? { referredByUserId: referrer.userId } : {}),
          candidateName: applicant.name,
          candidateMobile: applicant.mobile,
          candidateEmail: applicant.email,
          relationship: '',
          resumeUrl: '',
          remarks: `Applied through ${referrer.name}'s referral link on the careers page (${applicationNumber}).`,
          candidateId: candidateRef.id,
          applicationId: applicationRef.id,
          status: 'ACCEPTED',
          ...withCreateAuditServer(actor),
        });
      }

      return { applicationNumber, candidateNumber, referralNumber: numbers.referral ?? null, requirement: current };
    });

    if ('duplicate' in outcome) {
      await removeUpload(uploadedPath);
      return json({ error: DUPLICATE, duplicate: true }, 409);
    }
    if ('closed' in outcome) {
      await removeUpload(uploadedPath);
      return json({ error: CLOSED, closed: true }, 410);
    }
    uploadedPath = null;

    const { applicationNumber, candidateNumber, referralNumber, requirement: filed } = outcome;
    const via = `${JOB_CHANNEL_LABELS[postingChannel]}${referrer ? `, referred by ${referrer.name}` : ''}`;
    const activities = [
      ...(existing
        ? []
        : [
            {
              entityType: 'candidate' as const,
              entityId: candidateRef.id,
              action: 'Candidate added',
              summary: `Added candidate ${applicant.name} (${candidateNumber}) from ${source} — applied on the careers page`,
              recordRef: candidateNumber,
            },
          ]),
      {
        entityType: 'application' as const,
        entityId: applicationRef.id,
        action: 'Application received',
        summary: `${applicant.name} applied for ${filed.designation} (${filed.requirementNumber}) through ${via}`,
        recordRef: applicationNumber,
        newValue: { applicationNumber, source, channel: postingChannel, postingId: jd.id, ...(stored ? { resumeFileName: stored.resumeFileName } : {}) },
      },
      ...(referralNumber && referrer && referralRef
        ? [
            {
              entityType: 'referral' as const,
              entityId: referralRef.id,
              action: 'Referral submitted',
              summary: `${referrer.name} referred ${applicant.name} through their referral link`,
              recordRef: referralNumber,
            },
          ]
        : []),
    ];
    for (const activity of activities) {
      await recordHrActivity(db, { organizationId, requirementId: filed.id, actor, candidateId: candidateRef.id, ...activity }).catch(error =>
        console.error('[careers/apply] activity not recorded', error),
      );
    }

    const baseUrl = publicBaseUrl(request);
    const recruiterId = filed.primaryRecruiterId;
    after(async () => {
      try {
        if (recruiterId && settings.notifications.candidateAssigned) {
          await dispatchNotificationServer(
            { userIds: [recruiterId] },
            {
              type: 'record_assigned',
              module: ACTIVITY_MODULES.HR_RECRUITMENT,
              title: `New application: ${applicant.name}`,
              body: `${applicant.name} applied for ${filed.designation} (${filed.requirementNumber}) through ${via}.`,
              link: `/hr/requirements/${filed.id}`,
              itemId: applicationRef.id,
              itemRef: applicationNumber,
              severity: 'INFO',
              organizationId,
            },
          );
        }
      } catch (error) {
        console.error('[careers/apply] recruiter not notified', error);
      }
      await autoAnalyseNewApplication({ organizationId, applicationId: applicationRef.id }).catch(() => undefined);
      await autoSendScreeningLink({ organizationId, applicationId: applicationRef.id, baseUrl }).catch(() => undefined);
    });

    return json({ ok: true, applicationNumber, firstName: applicant.name.split(' ')[0] });
  } catch (error) {
    console.error('[careers/apply] failed', error);
    await removeUpload(uploadedPath);
    return json({ error: FAILED }, 500);
  }
}

/** A resume stored for an application that then did not go in. */
async function removeUpload(path: string | null) {
  if (!path) return;
  await getFirebaseAdminBucket()
    .file(path)
    .delete()
    .catch(error => console.error('[careers/apply] could not remove an unused resume', error));
}

/**
 * The candidate's record: a new one whole, or an existing one with only its empty fields filled
 * (what HR already holds is never overwritten by what a form says). A resume sent with the
 * application replaces the profile's resume: it is the candidate's latest.
 */
function writeCandidate(
  transaction: FirebaseFirestore.Transaction,
  input: {
    ref: FirebaseFirestore.DocumentReference;
    current: Record<string, unknown> | null;
    applicant: CareersApplicant;
    stored: { resumeFileId: string; resumeFileName: string; resumeFileSize: number; resumeContentType: HrResumeContentType } | null;
    organizationId: string;
    candidateNumber: string;
    source: string;
    sourceDetail: string;
    referrer: CareersReferrer | null;
    requirement: HrRequirement;
    actor: { userId: string; userName: string };
  },
) {
  const { applicant, current, stored, referrer, requirement } = input;
  const profile: Record<string, string | number> = {
    name: applicant.name,
    email: applicant.email,
    mobile: applicant.mobile,
    currentLocation: applicant.currentLocation,
    totalExperienceYears: applicant.totalExperienceYears,
    ...(applicant.currentCompany ? { currentCompany: applicant.currentCompany } : {}),
    ...(applicant.currentDesignation ? { currentDesignation: applicant.currentDesignation } : {}),
    ...(applicant.noticePeriodDays !== null ? { noticePeriodDays: applicant.noticePeriodDays } : {}),
    ...(referrer ? { referredByEmployeeId: referrer.employeeId, referredByEmployeeName: referrer.name } : {}),
  };

  if (!current) {
    transaction.set(input.ref, {
      ...profile,
      ...(stored || {}),
      organizationId: input.organizationId,
      candidateNumber: input.candidateNumber,
      source: input.source,
      sourceDetail: input.sourceDetail,
      ...(requirement.primaryRecruiterId
        ? { ownerRecruiterId: requirement.primaryRecruiterId, ownerRecruiterName: requirement.primaryRecruiterName || '' }
        : {}),
      isInternal: false,
      applicationCount: 1,
      lastApplicationAt: FieldValue.serverTimestamp(),
      ...withCreateAuditServer(input.actor),
    });
    return;
  }

  const empty = (value: unknown) => value === undefined || value === null || (typeof value === 'string' && !value.trim());
  const patch: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(profile)) {
    if (key === 'name') continue;
    if (empty(current[key])) patch[key] = value;
  }
  if (stored) Object.assign(patch, stored);
  transaction.update(input.ref, {
    ...patch,
    applicationCount: FieldValue.increment(1),
    lastApplicationAt: FieldValue.serverTimestamp(),
    ...withUpdateAuditServer(input.actor),
  });
}
