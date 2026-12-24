import 'server-only';

import type { DocumentReference } from 'firebase-admin/firestore';
import { getFirebaseAdminFirestore } from '@/lib/firebase-admin';
import { SYSTEM_ACTOR } from '@/lib/audit-fields-server';
import { recordHrActivity } from '@/lib/hr-activity-server';
import {
  HR_AI_MODEL,
  HrAiError,
  askClaudeJson,
  hrAiConfigured,
  indiaToday,
  loadStoredResume,
  resumeDocumentBlock,
} from '@/lib/hr-ai-server';
import type { ResumeAnalysis } from '@/lib/hr-recruitment-automation';
import { HR_COLLECTIONS, type Candidate, type CandidateApplication, type HrRequirement, type JobDescription } from '@/lib/hr-requirement';
import {
  RESUME_ANALYSIS_SCHEMA,
  RESUME_ANALYSIS_SYSTEM,
  needsResumeAnalysis,
  pickRequirementJobDescription,
  resumeAnalysisInstruction,
  sanitizeResumeAnalysis,
} from '@/lib/hr-resume-analysis';
import { loadHrServerSettings, type HrAdminDb, type HrServerSettings } from '@/lib/hr-settings-server';

/**
 * Resume analysis against the requirement (HR Settings › AI & automation › Resume analysis): reads
 * the candidate's uploaded resume with Claude, compares it with the requirement and its current job
 * description (src/lib/hr-resume-analysis.ts says how), and stores the result on the application as
 * `aiAnalysis` — or, when it could not run, the reason as `aiAnalysisError`.
 *
 * Only an uploaded resume can be read (`candidates/{id}.resumeFileId`); a resume kept as a link to a
 * job portal or a drive is out of reach of the server. Nothing in the pipeline moves because of an
 * analysis: it is advice for HR.
 */

type AdminDb = HrAdminDb;
type Row<T> = T & { isDeleted?: boolean | null };

export interface ResumeAnalysisActor {
  userId: string;
  userName: string;
  userEmail?: string | null;
}

/** Everything one analysis needs, loaded and checked. */
interface AnalysisContext {
  applicationRef: DocumentReference;
  application: Row<CandidateApplication>;
  candidate: Row<Candidate> | null;
  requirement: Row<HrRequirement>;
}

const isDeleted = (record: { isDeleted?: boolean | null } | null | undefined) => record?.isDeleted === true;

async function loadApplicationContext(db: AdminDb, organizationId: string, applicationId: string): Promise<AnalysisContext> {
  const applicationRef = db.collection(HR_COLLECTIONS.applications).doc(applicationId);
  const snapshot = await applicationRef.get();
  const application = snapshot.exists ? ({ id: snapshot.id, ...snapshot.data() } as Row<CandidateApplication>) : null;
  if (!application || isDeleted(application) || (application.organizationId && application.organizationId !== organizationId)) {
    throw new HrAiError('Application not found.', 404);
  }
  const [candidateSnapshot, requirementSnapshot] = await Promise.all([
    application.candidateId ? db.collection(HR_COLLECTIONS.candidates).doc(application.candidateId).get() : Promise.resolve(null),
    application.requirementId ? db.collection(HR_COLLECTIONS.requirements).doc(application.requirementId).get() : Promise.resolve(null),
  ]);
  const candidate = candidateSnapshot?.exists ? ({ id: candidateSnapshot.id, ...candidateSnapshot.data() } as Row<Candidate>) : null;
  const requirement = requirementSnapshot?.exists ? ({ id: requirementSnapshot.id, ...requirementSnapshot.data() } as Row<HrRequirement>) : null;
  if (!requirement || isDeleted(requirement) || (requirement.organizationId && requirement.organizationId !== organizationId)) {
    throw new HrAiError("This application's requirement was not found.", 404);
  }
  return {
    applicationRef,
    application,
    candidate: candidate && !isDeleted(candidate) && (!candidate.organizationId || candidate.organizationId === organizationId) ? candidate : null,
    requirement,
  };
}

/** The requirement's current job description: its own latest live version, else the one it links to. */
async function loadRequirementJobDescription(db: AdminDb, organizationId: string, requirement: HrRequirement): Promise<JobDescription | null> {
  const snapshot = await db.collection(HR_COLLECTIONS.jobDescriptions).where('requirementId', '==', requirement.id).get();
  const rows = snapshot.docs
    .map(entry => ({ id: entry.id, ...entry.data() }) as Row<JobDescription>)
    .filter(row => !row.organizationId || row.organizationId === organizationId);
  const own = pickRequirementJobDescription(rows, requirement.id);
  if (own || !requirement.jobDescriptionId) return own;

  // A requirement that uses a master job description links to it instead.
  const linked = await db.collection(HR_COLLECTIONS.jobDescriptions).doc(requirement.jobDescriptionId).get();
  if (!linked.exists) return null;
  const row = { id: linked.id, ...linked.data() } as Row<JobDescription>;
  if (isDeleted(row) || row.status === 'Archived' || (row.organizationId && row.organizationId !== organizationId)) return null;
  return row;
}

/** Why a candidate's resume cannot be read, or null when it can. */
export function resumeAnalysisBlocker(candidate: Pick<Candidate, 'resumeFileId' | 'resumeUrl'> | null): string | null {
  if (!candidate) return 'The candidate was not found.';
  if (candidate.resumeFileId) return null;
  if (candidate.resumeUrl) {
    return "This candidate's resume is a link, which cannot be read. Upload the resume file on the candidate's profile, then analyse it.";
  }
  return 'This candidate has no resume. Upload one on the candidate\'s profile, then analyse it.';
}

const failureMessage = (error: unknown) =>
  error instanceof HrAiError ? error.message : 'The resume could not be analysed. Try again in a moment.';

async function analyseLoaded(
  db: AdminDb,
  input: {
    organizationId: string;
    context: AnalysisContext;
    actor: ResumeAnalysisActor;
    trigger: ResumeAnalysis['trigger'];
    settings: HrServerSettings;
    jobDescription: JobDescription | null;
    pagePath?: string | null;
  },
): Promise<ResumeAnalysis> {
  const { context, actor, trigger, organizationId } = input;
  const { application, candidate, requirement, applicationRef } = context;

  try {
    const blocker = resumeAnalysisBlocker(candidate);
    if (blocker) throw new HrAiError(blocker, 422);
    const resumeFileId = candidate!.resumeFileId!;

    const { bytes, contentType } = await loadStoredResume(organizationId, resumeFileId);
    const document = await resumeDocumentBlock(bytes, contentType);
    // A Word resume reaches Claude as its text, so its quotes can be checked against it.
    const source = (document as { source?: { type?: string; data?: unknown } }).source;
    const resumeText = source?.type === 'text' && typeof source.data === 'string' ? source.data : null;

    const content = await askClaudeJson({
      label: 'resume analysis',
      system: RESUME_ANALYSIS_SYSTEM,
      content: [
        document,
        {
          type: 'text',
          text: resumeAnalysisInstruction({ today: indiaToday(), requirement, jobDescription: input.jobDescription }),
        },
      ],
      schema: RESUME_ANALYSIS_SCHEMA,
      sanitize: raw => sanitizeResumeAnalysis(raw, { shortlistScore: input.settings.ai.shortlistScore, resumeText }),
      failure: 'The resume could not be analysed.',
      effort: 'medium',
    });

    const analysis: ResumeAnalysis = {
      ...content,
      requirementId: requirement.id,
      resumeFileId,
      analysedAt: new Date().toISOString(),
      analysedBy: actor.userId,
      analysedByName: actor.userName,
      trigger,
      model: HR_AI_MODEL,
    };
    await applicationRef.update({ aiAnalysis: analysis, aiAnalysisError: null });

    // The trail keeps the result, never the resume's contents.
    await recordHrActivity(db, {
      organizationId,
      actor,
      entityType: 'application',
      entityId: application.id,
      requirementId: requirement.id,
      action: 'Resume analysed',
      summary: `${application.candidateName || 'Candidate'}'s resume analysed against ${requirement.requirementNumber || 'the requirement'}: ${analysis.score}/100, ${analysis.recommendation}${trigger === 'auto' ? ' (automatic)' : ''}`,
      newValue: { score: analysis.score, recommendation: analysis.recommendation, trigger },
      pagePath: input.pagePath ?? null,
    }).catch(error => console.error('[hr resume analysis] activity not recorded', application.id, error instanceof Error ? error.message : error));

    return analysis;
  } catch (error) {
    const message = failureMessage(error);
    if (!(error instanceof HrAiError)) {
      console.error('[hr resume analysis] failed', application.id, error instanceof Error ? error.message : error);
    }
    await applicationRef.update({ aiAnalysisError: message }).catch(() => undefined);
    await recordHrActivity(db, {
      organizationId,
      actor,
      entityType: 'application',
      entityId: application.id,
      requirementId: requirement.id,
      action: 'Resume analysis failed',
      summary: `${application.candidateName || 'Candidate'}'s resume could not be analysed`,
      remarks: message,
      pagePath: input.pagePath ?? null,
    }).catch(() => undefined);
    throw error instanceof HrAiError ? error : new HrAiError(message, 502);
  }
}

/**
 * Analyses one application's resume against its requirement and stores the result on the
 * application (`aiAnalysis`, clearing `aiAnalysisError`). On failure stores the reason as
 * `aiAnalysisError` and throws an `HrAiError` for the route to show. Checks no permission and no
 * switch: the caller does.
 *
 * With `skipWithoutResume`, a candidate with no uploaded resume returns null instead of failing (the
 * automatic run on a new application).
 */
export async function analyseApplication(
  db: AdminDb,
  input: {
    organizationId: string;
    applicationId: string;
    actor: ResumeAnalysisActor;
    trigger: ResumeAnalysis['trigger'];
    settings?: HrServerSettings;
    pagePath?: string | null;
    skipWithoutResume?: boolean;
  },
): Promise<ResumeAnalysis | null> {
  const context = await loadApplicationContext(db, input.organizationId, input.applicationId);
  if (input.skipWithoutResume && !context.candidate?.resumeFileId) return null;
  const [settings, jobDescription] = await Promise.all([
    input.settings ?? loadHrServerSettings(db, input.organizationId),
    loadRequirementJobDescription(db, input.organizationId, context.requirement),
  ]);
  return analyseLoaded(db, { ...input, context, settings, jobDescription });
}

/** The answer of "Analyse all new resumes". */
export interface PendingAnalysisResult {
  analysed: number;
  failed: number;
  /** Applications still waiting: not reached before the time ran out, or after a stop. */
  remaining: number;
  /** The first failure's reason, for the toast. */
  firstError?: string;
}

/** A new analysis is not started after this long, so the last one ends inside the route's time. */
const BATCH_START_LIMIT_MS = 180_000;

/**
 * Analyses, one after another, the requirement's applications that are still being considered, have
 * an uploaded resume and no analysis of it yet (src/lib/hr-resume-analysis.ts `needsResumeAnalysis`).
 * Stops starting new ones after `BATCH_START_LIMIT_MS` (the rest are `remaining`; press again), and at
 * once when Claude is unreachable or busy, since the rest would fail the same way.
 */
export async function analysePendingForRequirement(
  db: AdminDb,
  input: {
    organizationId: string;
    requirementId: string;
    actor: ResumeAnalysisActor;
    settings: HrServerSettings;
    startedAt?: number;
    pagePath?: string | null;
  },
): Promise<PendingAnalysisResult> {
  const startedAt = input.startedAt ?? Date.now();
  const requirementSnapshot = await db.collection(HR_COLLECTIONS.requirements).doc(input.requirementId).get();
  const requirement = requirementSnapshot.exists ? ({ id: requirementSnapshot.id, ...requirementSnapshot.data() } as Row<HrRequirement>) : null;
  if (!requirement || isDeleted(requirement) || (requirement.organizationId && requirement.organizationId !== input.organizationId)) {
    throw new HrAiError('Requirement not found.', 404);
  }

  const applicationSnapshot = await db.collection(HR_COLLECTIONS.applications).where('requirementId', '==', requirement.id).get();
  const applications = applicationSnapshot.docs
    .map(entry => ({ ref: entry.ref, row: { id: entry.id, ...entry.data() } as Row<CandidateApplication> }))
    .filter(({ row }) => !row.organizationId || row.organizationId === input.organizationId);

  const candidateIds = Array.from(new Set(applications.map(({ row }) => row.candidateId).filter(Boolean)));
  const candidates = new Map<string, Row<Candidate>>();
  if (candidateIds.length) {
    const snapshots = await db.getAll(...candidateIds.map(id => db.collection(HR_COLLECTIONS.candidates).doc(id)));
    for (const snapshot of snapshots) {
      if (!snapshot.exists) continue;
      const candidate = { id: snapshot.id, ...snapshot.data() } as Row<Candidate>;
      if (!candidate.organizationId || candidate.organizationId === input.organizationId) candidates.set(candidate.id, candidate);
    }
  }

  // Oldest application first, so a long list is worked through in the order it arrived.
  const millis = (value: unknown) => (value && typeof (value as { toMillis?: () => number }).toMillis === 'function' ? (value as { toMillis: () => number }).toMillis() : 0);
  const pending = applications
    .filter(({ row }) => needsResumeAnalysis(row, candidates.get(row.candidateId)))
    .sort((a, b) => millis(a.row.appliedAt ?? a.row.createdAt) - millis(b.row.appliedAt ?? b.row.createdAt));

  const result: PendingAnalysisResult = { analysed: 0, failed: 0, remaining: pending.length };
  if (!pending.length) return result;

  const jobDescription = await loadRequirementJobDescription(db, input.organizationId, requirement);
  for (const { ref, row } of pending) {
    if (Date.now() - startedAt > BATCH_START_LIMIT_MS) break;
    try {
      await analyseLoaded(db, {
        organizationId: input.organizationId,
        context: { applicationRef: ref, application: row, candidate: candidates.get(row.candidateId) ?? null, requirement },
        actor: input.actor,
        trigger: 'manual',
        settings: input.settings,
        jobDescription,
        pagePath: input.pagePath,
      });
      result.analysed += 1;
      result.remaining -= 1;
    } catch (error) {
      result.failed += 1;
      result.remaining -= 1;
      result.firstError ??= failureMessage(error);
      // Claude unreachable, refused the key or rate-limited: the rest would fail the same way.
      if (error instanceof HrAiError && [429, 502, 503].includes(error.status) && !/cut short|returned/.test(error.message)) break;
    }
  }
  return result;
}

/**
 * Analyses a new application's resume when the settings ask for it (`ai.resumeAnalysis` and
 * `ai.autoAnalyseApplications`) and the server has a Claude key. Never throws: a failure is stored
 * on the application as `aiAnalysisError` and logged, and the caller carries on.
 */
export async function autoAnalyseNewApplication(input: { organizationId: string; applicationId: string }): Promise<void> {
  try {
    if (!hrAiConfigured()) return;
    const db = getFirebaseAdminFirestore();
    const settings = await loadHrServerSettings(db, input.organizationId);
    if (!settings.ai.resumeAnalysis || !settings.ai.autoAnalyseApplications) return;
    await analyseApplication(db, {
      organizationId: input.organizationId,
      applicationId: input.applicationId,
      actor: { userId: SYSTEM_ACTOR.userId, userName: SYSTEM_ACTOR.userName || 'System', userEmail: null },
      trigger: 'auto',
      settings,
      skipWithoutResume: true,
    });
  } catch (error) {
    console.error(
      '[hr resume analysis] automatic analysis failed',
      input.applicationId,
      error instanceof Error ? error.message : 'unknown error',
    );
  }
}
