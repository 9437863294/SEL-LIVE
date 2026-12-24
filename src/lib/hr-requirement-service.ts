'use client';

import {
  collection,
  deleteField,
  doc,
  getDoc,
  getDocs,
  orderBy,
  query,
  serverTimestamp,
  where,
  type Transaction,
} from 'firebase/firestore';
/*
 * Every write here goes through these rather than `firebase/firestore`'s own: they drop `undefined`
 * values first. The screens build inputs as `projectId: form.projectId || undefined` and the
 * functions below spread those inputs into documents, so a requirement saved without a project, or
 * a candidate added without a date of birth, failed with "Unsupported field value: undefined".
 */
import { addDoc, runTransaction, setDoc, updateDoc, writeBatch } from '@/lib/firestore-safe-writes';
import { auth, db } from '@/lib/firebase';
import { withCreateAudit, withUpdateAudit, type AuditActor } from '@/lib/audit-fields';
import { ACTIVITY_MODULES } from '@/lib/activity-modules';
import { dispatchNotification } from '@/lib/notifications';
import { hrFormFields } from '@/lib/hr-field-control';
import { guardInFlight } from '@/lib/hr-in-flight';
import { ctcText, hrCtcBasis } from '@/lib/hr-ctc';
import { currentHrCtcBasis, publishHrCtcBasis } from '@/lib/hr-ctc-basis-store';
import {
  candidateChangeSummary,
  candidateProfileChanges,
  candidateProfileProblem,
  candidateProfileWrite,
  type CandidateProfilePatch,
} from '@/lib/hr-candidate-edit';
import { sanitizeAppointmentEmailSettings, sanitizeOfferEmailSettings } from '@/lib/hr-offer-email';
import {
  sanitizeHrAiSettings,
  sanitizeHrCareersSettings,
  sanitizeHrInterviewPlanningSettings,
  sanitizeHrScreeningSettings,
} from '@/lib/hr-recruitment-automation';
import { hrApi } from '@/lib/hr-api-client';
import { logUserActivity } from '@/lib/activity-logger';
import { hrActivityAuditFields } from '@/lib/hr-audit';
import {
  HR_DELETABLE,
  deletedWithMarker,
  hrDeleteBlocker,
  isFinishedApplication,
  hrRecordRef,
  hrRestoreBlocker,
  isHrDeleted,
  liveHrRecords,
  type HrDeletableKind,
  type HrDeleteRelated,
} from '@/lib/hr-delete';
import { REQUIREMENT_FORM, type RequirementFieldKey } from '@/lib/hr-fields/requirement';
import {
  DEFAULT_APPOINTMENT_LETTER_TEMPLATE,
  defaultOfferLetterEdition,
  formatLetterReference,
  letterFinancialYear,
  sanitizeOfferLetterEdition,
  sanitizeOfferLetterTemplate,
  todayLetterDate,
  type OfferLetterEdition,
} from '@/lib/hr-offer-letter';
import {
  DEFAULT_APPROVAL_ACTIONS,
  DEFAULT_HR_SETTINGS,
  HR_COLLECTIONS,
  annualManpowerCost,
  approvalActionAllowed,
  approvalActionNeedsRemarks,
  canReleaseOffer,
  canReviseFeedback,
  ctcIncreasePercent,
  deriveRecruitingStatus,
  evaluateCtcAgainstBand,
  evaluateRequirementClosure,
  evaluateRequirementSla,
  hrStatusLabel,
  evaluateStageMove,
  financialYearForHrDate,
  hrCurrency,
  hrDocumentNumber,
  HR_APPROVAL_STAGE_LABELS,
  interviewFeedbackScore,
  isRecruitingStatus,
  isTerminalRequirementStatus,
  LIVE_OFFER_STATUSES,
  PIPELINE_STAGES,
  REPLACEMENT_REQUIREMENT_TYPES,
  requirementStatusForStage,
  resolveDueEscalations,
  resolveRequirementApprovalChain,
  resolveStageApprovers,
  roundMoney,
  stageForScreeningResult,
  summarizeDocumentChecklist,
  summarizePanelFeedback,
  summarizeRequirementFill,
  type ApplicationStage,
  type ApprovalAction,
  type Candidate,
  type CandidateApplication,
  type CompensationApproval,
  type DocumentVerificationStatus,
  type HrApprovalStage,
  type HrApproverContextSnapshot,
  type HrEntityType,
  type HrOffer,
  type HrRequirement,
  type HrSettings,
  type Interview,
  type InterviewFeedback,
  type InterviewRatings,
  type InterviewRecommendation,
  type JoiningRecord,
  type PreJoiningDocument,
  type RequirementApprovalContext,
  type RequirementHoldReason,
  type RequirementPriority,
  type RequirementStatus,
  type ScreeningRecord,
  type ScreeningResult,
  type SelectionProposal,
  type StageApproverContext,
  APPOINTMENT_LETTER_CLOSED_STATUSES,
} from '@/lib/hr-requirement';
import type { CandidateInviteChoice, HrDocKind, InterviewAttendance } from '@/lib/hr-policy';
import { checklistEntryOf, documentLevelOf, documentPortalSettingsOf, isRequiredLevel, sanitizeDocumentPortalSettings } from '@/lib/hr-document-portal';
import { sanitizeInterviewEmailSettings } from '@/lib/hr-interview-email';
import { resolveInterviewSeating } from '@/lib/hr-interview-meeting';
import { roundPlanProgress, selectionGateVerdict } from '@/lib/hr-interview-planning';

/**
 * Write-side service for HR Requirement Management.
 *
 * Every state transition lives here rather than in the component that triggers it, for the same
 * three reasons the travel module gives: the control rules of spec section 63 have to hold whichever
 * screen (or the mobile client, or the SLA cron) initiates the change; requirement and offer numbers
 * must be allocated inside a transaction so two simultaneous submissions cannot share a sequence;
 * and every transition owes an activity entry, which is far easier to guarantee in one module than
 * across a hundred call sites.
 *
 * Uses the Firestore *client* SDK — as `tour-travel-service.ts` and `bank-guarantee-service.ts` do —
 * so these functions run under the signed-in user's security rules. The escalation cron of section
 * 41 needs Admin-SDK equivalents of `evaluateRequirementEscalations` and `expireStaleOffers`.
 */

export interface HrActor extends AuditActor {
  userId: string;
  userName: string;
  organizationId: string;
  organizationName?: string;
}

/** Thrown for a rule violation the user can act on, so callers can show the message verbatim. */
export class HrControlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'HrControlError';
  }
}

const requireActor = (actor: HrActor | null | undefined): HrActor => {
  if (!actor?.userId || !actor.organizationId) {
    throw new HrControlError('You must be signed in to perform this action.');
  }
  return actor;
};

const todayIso = () => new Date().toISOString().slice(0, 10);


/* ------------------------------------------------------------------------------------------------
 * Settings
 * ---------------------------------------------------------------------------------------------- */

/**
 * Loads an organisation's HR settings, deep-merged over the defaults.
 *
 * Merged one level into each section rather than spread wholesale, so a settings document saved
 * before an option existed resolves that option to its default instead of `undefined` — which is
 * what would otherwise turn a missing `sla.pauseOnHold` into a silently un-paused clock.
 */
export async function loadHrSettings(organizationId: string): Promise<HrSettings> {
  const snapshot = await getDoc(doc(db, HR_COLLECTIONS.settings, organizationId));
  const saved = snapshot.exists() ? (snapshot.data() as Partial<HrSettings>) : {};
  const base = DEFAULT_HR_SETTINGS;
  const ctcBasis = hrCtcBasis(saved.compensation?.ctcBasis);
  // Every CTC figure on screen reads this (hr-ctc-basis-store.ts).
  publishHrCtcBasis(ctcBasis);
  return {
    ...base,
    ...saved,
    organizationId,
    general: { ...base.general, ...(saved.general || {}) },
    approvals: { ...base.approvals, ...(saved.approvals || {}), actions: savedApprovalActions(saved.approvals) },
    sla: { ...base.sla, ...(saved.sla || {}) },
    compensation: { ...base.compensation, ...(saved.compensation || {}), ctcBasis },
    offers: {
      ...base.offers,
      ...(saved.offers || {}),
      letter: sanitizeOfferLetterTemplate(saved.offers?.letter),
      appointmentLetter: sanitizeOfferLetterTemplate(saved.offers?.appointmentLetter, DEFAULT_APPOINTMENT_LETTER_TEMPLATE),
      email: sanitizeOfferEmailSettings(saved.offers?.email),
      appointmentEmail: sanitizeAppointmentEmailSettings(saved.offers?.appointmentEmail),
    },
    documents: {
      ...base.documents,
      ...(saved.documents || {}),
      portal: sanitizeDocumentPortalSettings(saved.documents?.portal),
    },
    interviews: {
      ...base.interviews,
      ...(saved.interviews || {}),
      officeHub: interviewOfficeHubOverDefaults(base.interviews.officeHub, saved.interviews?.officeHub),
      email: sanitizeInterviewEmailSettings(saved.interviews?.email),
      planning: sanitizeHrInterviewPlanningSettings(saved.interviews?.planning),
    },
    ai: sanitizeHrAiSettings(saved.ai),
    careers: sanitizeHrCareersSettings(saved.careers),
    screening: sanitizeHrScreeningSettings(saved.screening),
    notifications: { ...base.notifications, ...(saved.notifications || {}) },
    referrals: { ...base.referrals, ...(saved.referrals || {}) },
    masters: mastersOverDefaults(base.masters, saved.masters),
    fields: { ...(saved.fields || {}) },
  };
}

/**
 * HR Settings › Interviews › Office Hub meetings over the shipped values, the choices held to the
 * values the screens offer: a hand-edited or older document with an unknown answer falls back to the
 * default instead of leaving the schedule form with a value none of its options matches.
 */
/** A venue map link as stored on an interview: an http(s) address, else blank. */
function mapUrlOf(value: string | null | undefined): string {
  const url = (value || '').trim();
  return /^https?:\/\/\S+$/i.test(url) ? url : '';
}

function interviewOfficeHubOverDefaults(
  base: HrSettings['interviews']['officeHub'],
  saved: Partial<HrSettings['interviews']['officeHub']> | undefined,
): HrSettings['interviews']['officeHub'] {
  const merged = { ...base, ...(saved || {}) };
  const oneOf = <T extends string>(value: unknown, allowed: readonly T[], fallback: T): T =>
    allowed.includes(value as T) ? (value as T) : fallback;
  merged.candidateLinkDefault = oneOf(merged.candidateLinkDefault, ['auto', 'ask', 'always', 'never'] as const, base.candidateLinkDefault);
  merged.defaultCandidateAttendance = oneOf(merged.defaultCandidateAttendance, ['office', 'remote'] as const, base.defaultCandidateAttendance);
  merged.defaultPanelAttendance = oneOf(merged.defaultPanelAttendance, ['office', 'remote'] as const, base.defaultPanelAttendance);
  merged.joinAccess = oneOf(merged.joinAccess, ['invited', 'open'] as const, base.joinAccess);
  merged.candidateEmailTitle =
    typeof merged.candidateEmailTitle === 'string' && merged.candidateEmailTitle.trim()
      ? merged.candidateEmailTitle
      : base.candidateEmailTitle;
  // A venue and its map left blank fall back to the shipped ones (the head office); a map link that
  // is not an http(s) address is dropped rather than sent.
  merged.defaultVenue = typeof merged.defaultVenue === 'string' && merged.defaultVenue.trim() ? merged.defaultVenue : base.defaultVenue;
  merged.venueMapUrl =
    typeof merged.venueMapUrl === 'string' && merged.venueMapUrl.trim()
      ? /^https?:\/\/\S+$/i.test(merged.venueMapUrl.trim())
        ? merged.venueMapUrl.trim()
        : ''
      : base.venueMapUrl;
  merged.reminderOffsets = Array.isArray(merged.reminderOffsets)
    ? merged.reminderOffsets.map(Number).filter(minutes => Number.isFinite(minutes) && minutes > 0)
    : base.reminderOffsets;
  return merged;
}

/**
 * The masters, each list falling back to the shipped one when it was never saved or saved empty —
 * an empty grade or designation list leaves every picker in the module with nothing to offer. CTC
 * bands have no shipped values (they are the organisation's money), so they are taken as saved.
 */
function mastersOverDefaults(base: HrSettings['masters'], saved: Partial<HrSettings['masters']> | undefined): HrSettings['masters'] {
  const merged = { ...base, ...(saved || {}) };
  const lists = ['grades', 'seniorManagementGrades', 'designations', 'qualifications', 'skills', 'talentPoolCategories'] as const;
  for (const key of lists) {
    const value = saved?.[key];
    merged[key] = Array.isArray(value) && value.length > 0 ? value : base[key];
  }
  merged.ctcBands = Array.isArray(saved?.ctcBands) ? saved.ctcBands : base.ctcBands;
  return merged;
}

/**
 * The approver actions HR allows. A document saved before `actions` existed carried two switches,
 * `allowDelegation` and `allowForward`; a switched-off one is honoured rather than silently undone.
 */
function savedApprovalActions(saved: Partial<HrSettings['approvals']> | undefined): ApprovalAction[] {
  if (Array.isArray(saved?.actions)) return saved.actions;
  const legacy = (saved || {}) as { allowDelegation?: boolean; allowForward?: boolean };
  return DEFAULT_APPROVAL_ACTIONS.filter(action => !(action === 'Delegate' && legacy.allowDelegation === false))
    .filter(action => !(action === 'Forward' && legacy.allowForward === false));
}

/** A settings save: whole sections, or single keys inside one (`{ compensation: { approvalEnabled } }`). */
export type HrSettingsPatch = { [Section in keyof HrSettings]?: HrSettings[Section] extends object ? Partial<HrSettings[Section]> : HrSettings[Section] };

/**
 * Saves part of the HR settings.
 *
 * Each path in `paths` is written whole — `'approvals'` replaces the section, `'compensation.approvalStages'`
 * replaces that one key — and everything not named is left as it is. Whole, not deep-merged: a merge
 * keeps keys the screen has removed, so a field override HR reset, or a stage HR deleted from a
 * map, would come back on the next load. By default every section in the patch is written whole.
 */
export async function saveHrSettings(
  organizationId: string,
  patch: HrSettingsPatch,
  actor: HrActor,
  paths: string[] = Object.keys(patch),
): Promise<void> {
  const acting = requireActor(actor);
  await setDoc(
    doc(db, HR_COLLECTIONS.settings, organizationId),
    { ...patch, organizationId, ...withUpdateAudit(acting) },
    { mergeFields: [...paths, 'organizationId', 'updatedBy', 'updatedByName', 'updatedAt'] },
  );
  await logHrActivity({
    actor: acting,
    entityType: 'settings',
    entityId: organizationId,
    action: 'Settings updated',
    summary: `Updated HR settings: ${Object.keys(patch).join(', ') || 'no sections'}`,
    newValue: patch as Record<string, unknown>,
  });
}

/** The CTC band for a grade, from the grade master (spec section 9). */
export function ctcBandForGrade(settings: HrSettings, grade: string | undefined): { min: number; max: number } {
  const band = (settings.masters.ctcBands || []).find(row => row.grade === grade);
  return { min: Number(band?.min) || 0, max: Number(band?.max) || 0 };
}

export const isSeniorManagementGrade = (settings: HrSettings, grade: string | undefined) =>
  Boolean(grade) && (settings.masters.seniorManagementGrades || []).includes(grade as string);

/* ------------------------------------------------------------------------------------------------
 * Document numbering (control rule 63.1)
 * ---------------------------------------------------------------------------------------------- */

const counterKey = (organizationId: string, kind: HrDocKind, financialYear: string) =>
  `${organizationId}__${kind}__${financialYear}`.replace(/\//g, '_');

interface NumberParams {
  organizationId: string;
  kind: HrDocKind;
  financialYear: string;
}

interface ReservedNumber {
  number: string;
  counterRef: ReturnType<typeof doc>;
  sequence: number;
  params: NumberParams;
}

/**
 * Reads the next sequence for a document kind and formats its number *without* writing anything.
 *
 * Split from the increment because Firestore requires every read in a transaction to precede every
 * write. A caller needing two numbers — accepting an offer allocates a joining record while reading
 * the offer — must reserve both up front and only then start writing.
 */
async function reserveHrNumber(transaction: Transaction, params: NumberParams): Promise<ReservedNumber> {
  const counterRef = doc(db, HR_COLLECTIONS.counters, counterKey(params.organizationId, params.kind, params.financialYear));
  const counter = await transaction.get(counterRef);
  const sequence = Number(counter.data()?.nextSequence || 1);
  return {
    number: hrDocumentNumber({ kind: params.kind, financialYear: params.financialYear, sequence }),
    counterRef,
    sequence,
    params,
  };
}

/** Commits a reserved sequence. Must be called in the transaction's write phase. */
function commitHrNumber(transaction: Transaction, reserved: ReservedNumber) {
  transaction.set(
    reserved.counterRef,
    {
      organizationId: reserved.params.organizationId,
      kind: reserved.params.kind,
      financialYear: reserved.params.financialYear,
      nextSequence: reserved.sequence + 1,
      updatedAt: serverTimestamp(),
    },
    { merge: true },
  );
}

async function nextHrNumber(transaction: Transaction, params: NumberParams): Promise<string> {
  const reserved = await reserveHrNumber(transaction, params);
  commitHrNumber(transaction, reserved);
  return reserved.number;
}

/**
 * Allocates a number outside a transaction, for records where a collision is recoverable and the
 * caller is not already inside one (candidates, referrals, agencies). Requirements, offers and
 * joinings never use this path.
 */
async function allocateHrNumber(organizationId: string, kind: HrDocKind): Promise<string> {
  const financialYear = financialYearForHrDate();
  return runTransaction(db, transaction => nextHrNumber(transaction, { organizationId, kind, financialYear }));
}

/**
 * Allocates the next employee code (spec section 36).
 *
 * Deliberately not part of the `HR-…` document series: employee codes look like `E10023`, they are
 * read aloud, printed on ID cards and typed into attendance machines, and they run for the life of
 * the organisation rather than resetting each financial year. So this uses its own perpetual
 * counter, seeded at the configured start.
 */
async function nextEmployeeCode(
  transaction: Transaction,
  organizationId: string,
  format: { prefix: string; start: number; width: number },
): Promise<string> {
  const counterRef = doc(db, HR_COLLECTIONS.counters, `${organizationId}__employeeCode`);
  const counter = await transaction.get(counterRef);
  const sequence = Number(counter.data()?.nextSequence || format.start || 1);
  transaction.set(
    counterRef,
    { organizationId, kind: 'employeeCode', nextSequence: sequence + 1, updatedAt: serverTimestamp() },
    { merge: true },
  );
  return `${format.prefix || 'E'}${String(sequence).padStart(Math.max(1, format.width || 5), '0')}`;
}

/* ------------------------------------------------------------------------------------------------
 * Activity log (spec section 57, control rule 63.10)
 * ---------------------------------------------------------------------------------------------- */

/**
 * Appends an activity entry. Awaited internally rather than fired and forgotten, because a
 * transition that succeeded while its audit entry failed is worse than a visible error.
 *
 * `requirementId` is stamped on child records too, so a requirement's Activity tab is one query
 * instead of a fan-out across nine collections.
 *
 * Every entry also goes to the central audit trail (`userLogs`: Application Update Status and
 * Settings › Audit Logs) as an "HR & Recruitment" event — see hr-audit.ts. That write never throws
 * and is not awaited: HR's own entry is the one a transition depends on.
 */
export async function logHrActivity(input: {
  actor: HrActor;
  entityType: HrEntityType;
  entityId: string;
  requirementId?: string | null;
  action: string;
  summary: string;
  oldValue?: Record<string, unknown> | null;
  newValue?: Record<string, unknown> | null;
  remarks?: string;
  /** The record's reference for the audit trail when the caller knows it (worked out otherwise). */
  recordRef?: string | null;
}): Promise<void> {
  await addDoc(collection(db, HR_COLLECTIONS.activities), {
    organizationId: input.actor.organizationId,
    entityType: input.entityType,
    entityId: input.entityId,
    requirementId: input.requirementId ?? null,
    action: input.action,
    summary: input.summary,
    oldValue: input.oldValue ?? null,
    newValue: input.newValue ?? null,
    userId: input.actor.userId,
    userName: input.actor.userName,
    remarks: input.remarks || '',
    createdAt: serverTimestamp(),
  });
  void logUserActivity({
    userId: input.actor.userId,
    userName: input.actor.userName,
    userEmail: input.actor.userEmail ?? undefined,
    ...hrActivityAuditFields(input),
  });
}

/* ------------------------------------------------------------------------------------------------
 * Notifications (spec section 49)
 * ---------------------------------------------------------------------------------------------- */

/**
 * Sends one of section 49's notifications, if the organisation has that event switched on.
 *
 * Deliberately never awaited by the transition that triggers it and never allowed to throw:
 * `dispatchNotification` swallows its own errors, and a requirement that was approved but whose
 * notification failed must stay approved. The settings flag is checked here rather than at each call
 * site so that switching an event off in settings actually switches it off everywhere.
 */
async function notifyHr(input: {
  event: keyof HrSettings['notifications'];
  settings: HrSettings;
  recipients: { userIds?: Array<string | undefined>; roles?: string[] };
  title: string;
  body: string;
  link?: string;
  itemId?: string;
  itemRef?: string;
  severity?: 'INFO' | 'WARNING' | 'CRITICAL';
  organizationId: string;
}): Promise<void> {
  if (!input.settings.notifications[input.event]) return;
  const userIds = Array.from(new Set((input.recipients.userIds || []).filter((id): id is string => Boolean(id))));
  if (userIds.length === 0 && !input.recipients.roles?.length) return;

  await dispatchNotification(
    { userIds, roles: input.recipients.roles },
    {
      type: 'record_assigned',
      module: ACTIVITY_MODULES.HR_RECRUITMENT,
      title: input.title,
      body: input.body,
      link: input.link,
      itemId: input.itemId,
      itemRef: input.itemRef,
      severity: input.severity || 'INFO',
      organizationId: input.organizationId,
    },
  );
}

/** Roles that stand in for the HR-side escalation audiences of section 41. */
const ESCALATION_ROLES: Record<string, string[]> = {
  HR_MANAGER: ['HR Manager'],
  HR_HEAD: ['HR Head'],
  DIRECTOR: ['Director', 'Director HR', 'MD', 'ED'],
};

/* ------------------------------------------------------------------------------------------------
 * Loaders
 * ---------------------------------------------------------------------------------------------- */

const docsFor = async <T>(collectionName: string, organizationId: string): Promise<T[]> => {
  const snapshot = await getDocs(query(collection(db, collectionName), where('organizationId', '==', organizationId)));
  return liveHrRecords(snapshot.docs.map(entry => ({ id: entry.id, ...entry.data() }) as unknown as T & { isDeleted?: boolean }));
};

export const loadRequirements = (organizationId: string) => docsFor<HrRequirement>(HR_COLLECTIONS.requirements, organizationId);
export const loadCandidates = (organizationId: string) => docsFor<Candidate>(HR_COLLECTIONS.candidates, organizationId);
export const loadManpowerPlans = (organizationId: string) => docsFor(HR_COLLECTIONS.manpowerPlans, organizationId);

export async function loadRequirement(requirementId: string): Promise<HrRequirement | null> {
  const snapshot = await getDoc(doc(db, HR_COLLECTIONS.requirements, requirementId));
  return snapshot.exists() ? ({ id: snapshot.id, ...snapshot.data() } as HrRequirement) : null;
}

export async function loadApplicationsForRequirement(requirementId: string): Promise<CandidateApplication[]> {
  const snapshot = await getDocs(
    query(collection(db, HR_COLLECTIONS.applications), where('requirementId', '==', requirementId)),
  );
  return liveHrRecords(snapshot.docs.map(entry => ({ id: entry.id, ...entry.data() }) as CandidateApplication & { isDeleted?: boolean }));
}

export async function loadApplicationsForCandidate(candidateId: string): Promise<CandidateApplication[]> {
  const snapshot = await getDocs(
    query(collection(db, HR_COLLECTIONS.applications), where('candidateId', '==', candidateId)),
  );
  return liveHrRecords(snapshot.docs.map(entry => ({ id: entry.id, ...entry.data() }) as CandidateApplication & { isDeleted?: boolean }));
}

export async function loadRequirementActivity(requirementId: string) {
  const snapshot = await getDocs(
    query(
      collection(db, HR_COLLECTIONS.activities),
      where('requirementId', '==', requirementId),
      orderBy('createdAt', 'desc'),
    ),
  );
  return snapshot.docs.map(entry => ({ id: entry.id, ...entry.data() }));
}

/* ------------------------------------------------------------------------------------------------
 * Requirement creation and editing (spec sections 5–11)
 * ---------------------------------------------------------------------------------------------- */

export type RequirementInput = Omit<
  HrRequirement,
  | 'id'
  | 'organizationId'
  | 'requirementNumber'
  | 'status'
  | 'createdAt'
  | 'createdBy'
  | 'createdByName'
  | 'updatedAt'
  | 'updatedBy'
  | 'updatedByName'
>;

/**
 * The requirement's values under the wizard's field keys, for the field-control check.
 *
 * Numeric fields are left out on purpose: the wizard sends a blank number as 0 or nothing, so the
 * service cannot tell "left blank" from "0" — the wizard checks those itself, from what was typed.
 */
function requirementFieldValues(input: RequirementInput): Partial<Record<RequirementFieldKey, unknown>> {
  const replacement = REPLACEMENT_REQUIREMENT_TYPES.includes(input.requirementType);
  const skills = input.skills;
  const why = input.justification;
  return {
    projectId: input.projectId,
    siteName: input.siteName,
    location: input.location,
    requestingManagerId: input.requestingManagerId,
    requirementOwnerId: input.requirementOwnerId,
    ...(replacement
      ? { requirementReason: input.requirementReason, replacementLastWorkingDate: input.replacement?.lastWorkingDate }
      : {}),
    grade: input.grade,
    reportingToId: input.reportingToId,
    requiredJoiningDate: input.requiredJoiningDate,
    shift: input.shift,
    travelRequirement: input.travelRequirement,
    qualification: input.qualification,
    specialization: input.specialization,
    primarySkills: skills?.primarySkills,
    secondarySkills: skills?.secondarySkills,
    mandatorySkills: skills?.mandatorySkills,
    preferredSkills: skills?.preferredSkills,
    domain: skills?.domain,
    industryExperience: skills?.industryExperience,
    projectExperience: skills?.projectExperience,
    certifications: skills?.certifications,
    softwareKnowledge: skills?.softwareKnowledge,
    equipmentExperience: skills?.equipmentExperience,
    costCentre: input.budget?.costCentre,
    businessJustification: why?.businessJustification,
    currentWorkload: why?.currentWorkload,
    projectRequirement: why?.projectRequirement,
    clientRequirement: why?.clientRequirement,
    whyExistingManpowerInsufficient: why?.whyExistingManpowerInsufficient,
    impactIfVacant: why?.impactIfVacant,
    notes: input.notes,
  };
}

/**
 * The checks every requirement save passes. What is mandatory beyond the locked fields is HR's call
 * (Settings › Form fields), read from the same settings the wizard renders from.
 */
function validateRequirementInput(input: RequirementInput, settings: HrSettings) {
  const fields = hrFormFields(settings.fields, REQUIREMENT_FORM);

  if (!input.departmentId) throw new HrControlError('Select the department raising this requirement.');
  if (!input.designation?.trim()) throw new HrControlError('Select the designation.');
  if (!input.requestedQuantity || input.requestedQuantity < 1) {
    throw new HrControlError('Enter how many positions are required.');
  }

  const gap = fields.missing(requirementFieldValues(input));
  if (gap) throw new HrControlError(`${gap} is required.`);

  if (
    input.maxExperienceYears !== undefined &&
    Number(input.maxExperienceYears) > 0 &&
    Number(input.maxExperienceYears) < Number(input.minExperienceYears)
  ) {
    throw new HrControlError('Maximum experience cannot be less than the minimum.');
  }

  // Control rule 63.11 — a replacement must name who is being replaced.
  if (REPLACEMENT_REQUIREMENT_TYPES.includes(input.requirementType) && !input.replacement?.employeeId) {
    throw new HrControlError('Select the employee being replaced.');
  }

  // Spec section 10 — headcount-adding requirements owe a justification, unless HR hid the field.
  if (settings.general.requireJustificationForNewPositions && fields.shows('businessJustification')) {
    const adding = ['New Position', 'Additional Manpower', 'Expansion', 'Management Requirement'];
    if (adding.includes(input.requirementType) && !input.justification?.businessJustification?.trim()) {
      throw new HrControlError('A business justification is required for a new position.');
    }
  }

  if (input.requirementType === 'Emergency Requirement' && !settings.general.allowEmergencyRequirements) {
    throw new HrControlError('Emergency requirements are disabled for this organisation.');
  }

  // Spec section 7 — a gender requirement has to be justified where it is stated at all.
  if (input.genderRequirement && input.genderRequirement !== 'Any' && !input.genderRequirementJustification?.trim()) {
    throw new HrControlError('State the occupational justification for a gender-specific requirement.');
  }
}

/**
 * Creates a requirement in DRAFT with its permanent number (spec section 5).
 *
 * The number is allocated at creation rather than at submission so the requester can quote it while
 * gathering attachments and approvals off-system — an EPC requisition routinely gets discussed
 * before it is submitted, and a draft nobody can refer to gets re-created instead of finished.
 */
async function createRequirementUnguarded(
  input: RequirementInput,
  actor: HrActor,
): Promise<{ id: string; requirementNumber: string }> {
  const acting = requireActor(actor);
  const settings = await loadHrSettings(acting.organizationId);
  validateRequirementInput(input, settings);

  const financialYear = financialYearForHrDate(new Date(input.requirementDate || todayIso()));
  const band = ctcBandForGrade(settings, input.grade);
  const bandCheck = evaluateCtcAgainstBand({
    proposedCtc: Number(input.budget?.expectedCtc) || 0,
    bandMin: input.budget?.bandMin ?? band.min,
    bandMax: input.budget?.bandMax ?? band.max,
    tolerancePercent: settings.compensation.tolerancePercent,
  });

  return runTransaction(db, async transaction => {
    const requirementNumber = await nextHrNumber(transaction, {
      organizationId: acting.organizationId,
      kind: 'requirement',
      financialYear,
    });

    const ref = doc(collection(db, HR_COLLECTIONS.requirements));
    transaction.set(ref, {
      ...input,
      organizationId: acting.organizationId,
      requirementNumber,
      requirementDate: input.requirementDate || todayIso(),
      status: 'DRAFT' satisfies RequirementStatus,
      budget: {
        ...(input.budget || {}),
        bandMin: input.budget?.bandMin ?? band.min,
        bandMax: input.budget?.bandMax ?? band.max,
        ctcAboveBand: !bandCheck.withinBand && bandCheck.varianceAmount > 0,
        ctcVariancePercent: bandCheck.variancePercent,
      },
      applicationCount: 0,
      screeningCount: 0,
      interviewingCount: 0,
      selectedCount: 0,
      offeredCount: 0,
      offerAcceptedCount: 0,
      joinedCount: 0,
      cancelledPositions: 0,
      slaTargetDays: settings.sla.targets[input.priority as RequirementPriority] || settings.sla.targets.Normal,
      slaHeldDays: 0,
      escalationsSent: [],
      ...withCreateAudit(acting),
    });

    return { id: ref.id, requirementNumber };
  }).then(async result => {
    await logHrActivity({
      actor: acting,
      entityType: 'requirement',
      entityId: result.id,
      requirementId: result.id,
      action: 'Requirement created',
      summary: `Created ${result.requirementNumber} — ${input.requestedQuantity} × ${input.designation}`,
      newValue: { designation: input.designation, quantity: input.requestedQuantity, type: input.requirementType },
    });
    return result;
  });
}

/**
 * Edits a requirement.
 *
 * Only a DRAFT or sent-back requisition is freely editable. After approval the approved quantity is
 * frozen (control rule 63.3): scope comes down through cancelling positions or partial closure, so
 * that "what was approved" stays answerable for the rest of the requirement's life.
 */
async function updateRequirementUnguarded(
  requirementId: string,
  patch: Partial<RequirementInput>,
  actor: HrActor,
): Promise<void> {
  const acting = requireActor(actor);
  const existing = await loadRequirement(requirementId);
  if (!existing) throw new HrControlError('Requirement not found.');
  if (isTerminalRequirementStatus(existing.status)) {
    throw new HrControlError('A closed, cancelled or filled requirement cannot be edited.');
  }

  const editableStatuses: RequirementStatus[] = ['DRAFT', 'REJECTED'];
  const freelyEditable = editableStatuses.includes(existing.status);

  if (!freelyEditable) {
    if (patch.requestedQuantity !== undefined && patch.requestedQuantity !== existing.requestedQuantity) {
      throw new HrControlError(
        'The approved number of positions cannot be changed. Cancel positions or close the requirement partially instead.',
      );
    }
    const frozen: Array<keyof RequirementInput> = ['designation', 'grade', 'employmentType', 'departmentId', 'requirementType'];
    for (const field of frozen) {
      if (patch[field] !== undefined && patch[field] !== existing[field]) {
        throw new HrControlError(`${String(field)} cannot be changed after approval. Raise a new requirement instead.`);
      }
    }
  }

  await updateDoc(doc(db, HR_COLLECTIONS.requirements, requirementId), {
    ...patch,
    ...withUpdateAudit(acting),
  });

  await logHrActivity({
    actor: acting,
    entityType: 'requirement',
    entityId: requirementId,
    requirementId,
    action: 'Requirement updated',
    summary: `Updated ${existing.requirementNumber}`,
    newValue: patch as Record<string, unknown>,
  });
}

/* ------------------------------------------------------------------------------------------------
 * Approval workflow (spec sections 12–15)
 * ---------------------------------------------------------------------------------------------- */

export interface ApprovalResolutionContext extends StageApproverContext {
  /** Sanctioned-strength facts from the manpower plan, for the section 13 conditions. */
  withinManpowerPlan?: boolean;
  aboveSanctionedStrength?: boolean;
}

/** Builds the matrix's matching context from a requirement plus the plan position. */
export function approvalContextFor(
  requirement: HrRequirement,
  settings: HrSettings,
  planFacts: { withinManpowerPlan?: boolean; aboveSanctionedStrength?: boolean } = {},
): RequirementApprovalContext {
  return {
    requirementType: requirement.requirementType,
    employmentType: requirement.employmentType,
    priority: requirement.priority,
    grade: requirement.grade,
    departmentId: requirement.departmentId,
    projectId: requirement.projectId,
    positions: requirement.requestedQuantity,
    expectedCtc: requirement.budget?.expectedCtc,
    replacedEmployeeCtc: requirement.replacement?.currentCtc,
    seniorManagement: isSeniorManagementGrade(settings, requirement.grade),
    ctcAboveBand: Boolean(requirement.budget?.ctcAboveBand),
    withinManpowerPlan: planFacts.withinManpowerPlan,
    aboveSanctionedStrength: planFacts.aboveSanctionedStrength,
  };
}

/**
 * Whether a requirement pushes the department/project past its sanctioned strength (section 13).
 *
 * Answered from the manpower plan rather than from a live headcount query, because the plan is what
 * was approved: a department running two people under strength because of an unfilled resignation is
 * still within its sanction, and treating today's headcount as the ceiling would route perfectly
 * ordinary replacements to a Director.
 */
export async function evaluateAgainstManpowerPlan(
  requirement: Pick<HrRequirement, 'organizationId' | 'departmentId' | 'projectId' | 'designation' | 'requestedQuantity'>,
): Promise<{ withinManpowerPlan: boolean; aboveSanctionedStrength: boolean; planId?: string; sanctioned?: number; existing?: number }> {
  const constraints = [
    where('organizationId', '==', requirement.organizationId),
    where('designation', '==', requirement.designation),
  ];
  if (requirement.projectId) constraints.push(where('projectId', '==', requirement.projectId));
  else constraints.push(where('departmentId', '==', requirement.departmentId));

  const snapshot = await getDocs(query(collection(db, HR_COLLECTIONS.manpowerPlans), ...constraints));
  const plans = snapshot.docs
    .map(entry => ({ id: entry.id, ...entry.data() }) as { id: string; approvedStrength?: number; existingStrength?: number; status?: string; isDeleted?: boolean })
    .filter(plan => plan.status !== 'Closed' && !isHrDeleted(plan));

  if (plans.length === 0) {
    // No plan row for this designation: the requirement is by definition not covered by a sanction,
    // which is exactly the "above sanctioned strength" case the matrix should route upwards.
    return { withinManpowerPlan: false, aboveSanctionedStrength: true };
  }

  const plan = plans[0];
  const sanctioned = Number(plan.approvedStrength) || 0;
  const existing = Number(plan.existingStrength) || 0;
  const headroom = sanctioned - existing;
  const within = requirement.requestedQuantity <= headroom;
  return {
    withinManpowerPlan: within,
    aboveSanctionedStrength: !within,
    planId: plan.id,
    sanctioned,
    existing,
  };
}

function stageLabel(stage: HrApprovalStage): string {
  return stage.label || HR_APPROVAL_STAGE_LABELS[stage.key] || stage.key;
}

/**
 * Fills in `roleByUserId` when a chain has a role stage and the caller sent none.
 *
 * Role stages resolve against everyone's role, and only some screens pass that map. Without it a
 * role stage silently resolved to nobody: every compensation approval failed with "no approver is
 * configured", and every offer approval fell through to whoever held Offers › Approve.
 */
async function withRoleDirectory<T extends StageApproverContext>(context: T, stages: HrApprovalStage[]): Promise<T> {
  if (context.roleByUserId && Object.keys(context.roleByUserId).length > 0) return context;
  if (!stages.some(stage => stage.assignmentType === 'Role-based')) return context;
  const snapshot = await getDocs(collection(db, 'users'));
  const roleByUserId: Record<string, string> = {};
  snapshot.forEach(entry => {
    const data = entry.data() as { role?: string; status?: string };
    if (data.status !== 'Inactive' && data.role) roleByUserId[entry.id] = data.role;
  });
  return { ...context, roleByUserId };
}

/** The requirement's people, for stages that go to its manager, department head or project head. */
function approverSnapshotFor(
  requirement: Pick<HrRequirement, 'departmentId' | 'projectId' | 'departmentHodId' | 'projectHeadId' | 'requestingManagerId'> | null,
): HrApproverContextSnapshot {
  return {
    departmentId: requirement?.departmentId || null,
    projectId: requirement?.projectId || null,
    departmentHodId: requirement?.departmentHodId || null,
    projectHeadId: requirement?.projectHeadId || null,
    requestingManagerId: requirement?.requestingManagerId || null,
  };
}

/** A stored snapshot plus whatever the caller knows, as `resolveStageApprovers` reads it. */
function contextFromSnapshot(snapshot: HrApproverContextSnapshot | undefined, extra: StageApproverContext = {}): StageApproverContext {
  return {
    ...extra,
    departmentId: snapshot?.departmentId || extra.departmentId,
    projectId: snapshot?.projectId || extra.projectId,
    departmentHodId: extra.departmentHodId || snapshot?.departmentHodId || undefined,
    projectHeadId: extra.projectHeadId || snapshot?.projectHeadId || undefined,
    requestingManagerId: extra.requestingManagerId || snapshot?.requestingManagerId || undefined,
  };
}

/**
 * The next stage, from `fromIndex`, that has someone to decide it.
 *
 * An optional stage nobody resolves to is skipped. A mandatory one is a configuration gap: with
 * `onGap: 'throw'` it stops the step with a message pointing at the settings (compensation, where
 * money is at stake); with `onGap: 'open'` the stage waits with no named approver, which the offer
 * rules hand to holders of Offers › Approve.
 */
function nextStageWithApprovers(
  stages: HrApprovalStage[],
  fromIndex: number,
  context: StageApproverContext,
  options: { what: string; onGap: 'throw' | 'open' },
): { index: number; stage: HrApprovalStage; approvers: string[] } | null {
  for (let index = fromIndex; index < stages.length; index += 1) {
    const stage = stages[index];
    const approvers = resolveStageApprovers(stage, context);
    if (approvers.length > 0) return { index, stage, approvers };
    if (stage.optional) continue;
    if (options.onGap === 'open') return { index, stage, approvers: [] };
    throw new HrControlError(
      `Nobody is set to approve the “${stageLabel(stage)}” stage of ${options.what}. Set an approver in HR Settings › Approvals.`,
    );
  }
  return null;
}

/** What a requirement gains when its last approval lands: the SLA clock starts (spec section 40). */
function approvalCompletionPatch(requirement: HrRequirement, settings: HrSettings): Record<string, unknown> {
  // The SLA clock starts at approval, not at creation: holding a recruiter to time that ran while
  // Finance deliberated is what discredits SLA reporting.
  const targetDays =
    requirement.slaTargetDays || settings.sla.targets[requirement.priority] || settings.sla.targets.Normal;
  const patch: Record<string, unknown> = {
    approvedAt: serverTimestamp(),
    slaStartedAt: serverTimestamp(),
    slaTargetDays: targetDays,
    slaState: 'On track',
    slaConsumedPercent: 0,
  };
  if (!requirement.targetClosureDate) {
    const target = new Date();
    target.setDate(target.getDate() + targetDays);
    patch.targetClosureDate = target.toISOString().slice(0, 10);
  }
  return patch;
}

/**
 * Advances a requirement to the next unsatisfied approval stage, or to APPROVED.
 *
 * Stages whose only approver is the person who raised the requisition are skipped when
 * `skipSelfApproval` is on — a requesting manager approving their own request is a rubber stamp that
 * makes the trail longer without making it stronger. An optional stage with no resolvable approver is
 * skipped too; a *mandatory* stage with no approver is an error, because silently dropping it would
 * quietly widen everyone's spending authority.
 */
async function advanceApprovalStage(
  requirement: HrRequirement,
  fromIndex: number,
  settings: HrSettings,
  context: ApprovalResolutionContext,
): Promise<{
  status: RequirementStatus;
  stageIndex: number;
  stageKey: HrApprovalStage['key'] | null;
  stageLabelText: string;
  pendingApproverIds: string[];
}> {
  const stages = requirement.approvalStages || [];

  for (let index = fromIndex; index < stages.length; index += 1) {
    const stage = stages[index];
    const approvers = resolveStageApprovers(stage, context).filter(id => {
      if (!settings.approvals.skipSelfApproval) return true;
      return id !== requirement.requestingManagerId;
    });

    if (approvers.length === 0) {
      if (stage.optional) continue;
      const unfiltered = resolveStageApprovers(stage, context);
      if (unfiltered.length === 0) {
        throw new HrControlError(
          `Nobody is set to approve the “${stageLabel(stage)}” stage. Set an approver in HR Settings › Approvals, or mark the stage optional.`,
        );
      }
      // Every resolvable approver was the requester themselves; there is nobody else to ask, so the
      // stage is genuinely satisfied.
      continue;
    }

    return {
      status: requirementStatusForStage(stage.key),
      stageIndex: index,
      stageKey: stage.key,
      stageLabelText: stageLabel(stage),
      pendingApproverIds: approvers,
    };
  }

  return { status: 'APPROVED', stageIndex: stages.length, stageKey: null, stageLabelText: '', pendingApproverIds: [] };
}

/**
 * Submits a requirement for approval (spec sections 12, 13).
 *
 * Resolves the chain at submission and stores it on the requirement, rather than resolving it fresh
 * at each decision. A matrix edited halfway through an approval would otherwise re-route a
 * requisition mid-flight, leaving approvers who had already signed off on a chain that no longer
 * contains them.
 */
async function submitRequirementUnguarded(
  requirementId: string,
  actor: HrActor,
  context: ApprovalResolutionContext = {},
): Promise<{ status: RequirementStatus; pendingApproverIds: string[]; stageLabel: string }> {
  const acting = requireActor(actor);
  const requirement = await loadRequirement(requirementId);
  if (!requirement) throw new HrControlError('Requirement not found.');
  if (!['DRAFT', 'REJECTED'].includes(requirement.status)) {
    throw new HrControlError('Only a draft or returned requirement can be submitted.');
  }

  const settings = await loadHrSettings(acting.organizationId);
  validateRequirementInput(requirement as unknown as RequirementInput, settings);

  const planFacts =
    context.withinManpowerPlan === undefined && context.aboveSanctionedStrength === undefined
      ? await evaluateAgainstManpowerPlan(requirement)
      : { withinManpowerPlan: context.withinManpowerPlan, aboveSanctionedStrength: context.aboveSanctionedStrength };

  if (settings.general.blockAboveSanctionedStrength && planFacts.aboveSanctionedStrength) {
    throw new HrControlError(
      'This requirement exceeds the sanctioned manpower for the designation. Revise the manpower plan first.',
    );
  }

  if (settings.approvals.enabled === false) {
    return approveOnSubmission(requirement, settings, acting);
  }

  const chain = resolveRequirementApprovalChain(
    approvalContextFor(requirement, settings, planFacts),
    settings.approvals.rules || [],
    settings.approvals.fallbackStages,
  );
  if (chain.stages.length === 0) {
    throw new HrControlError('No approval chain is set. Add one in HR Settings › Approvals, or switch requirement approval off.');
  }

  const withChain: HrRequirement = { ...requirement, approvalStages: chain.stages };
  const next = await advanceApprovalStage(
    withChain,
    0,
    settings,
    await withRoleDirectory(
      {
        ...context,
        departmentId: requirement.departmentId,
        projectId: requirement.projectId,
        departmentHodId: context.departmentHodId || requirement.departmentHodId,
        projectHeadId: context.projectHeadId || requirement.projectHeadId,
        requestingManagerId: context.requestingManagerId || requirement.requestingManagerId,
      },
      chain.stages,
    ),
  );

  // Every stage skipped (optional with nobody to ask, or only the requester): approved now, and
  // the SLA starts, exactly as if the last approver had just signed.
  const approvedNow = next.status === 'APPROVED';
  const status: RequirementStatus = approvedNow ? 'RECRUITER_ASSIGNMENT_PENDING' : next.status;

  await updateDoc(doc(db, HR_COLLECTIONS.requirements, requirementId), {
    status,
    ...(approvedNow ? approvalCompletionPatch(requirement, settings) : {}),
    approvalRuleId: chain.ruleId,
    approvalRuleName: chain.ruleName,
    approvalStages: chain.stages,
    approvalStageIndex: next.stageIndex,
    currentApprovalStage: next.stageKey,
    currentApprovalStageLabel: next.stageLabelText,
    pendingApproverIds: next.pendingApproverIds,
    fastTrack: chain.fastTrack,
    submittedAt: serverTimestamp(),
    rejectionReason: '',
    ...withUpdateAudit(acting),
  });

  await logHrActivity({
    actor: acting,
    entityType: 'requirement',
    entityId: requirementId,
    requirementId,
    action: 'Submitted for approval',
    summary: `Submitted ${requirement.requirementNumber} — ${chain.ruleName}${
      chain.matchedOn.length ? ` (${chain.matchedOn.join(', ')})` : ''
    }`,
    newValue: { status, stage: next.stageLabelText, approvers: next.pendingApproverIds },
  });

  if (approvedNow) {
    await notifyHr({
      event: 'requirementApproved',
      settings,
      organizationId: acting.organizationId,
      recipients: { userIds: [requirement.requestingManagerId, requirement.departmentHodId], roles: ['HR Manager', 'HR Head'] },
      title: `Requirement approved: ${requirement.requirementNumber}`,
      body: `${requirement.requestedQuantity} × ${requirement.designation} is approved and needs a recruiter.`,
      link: `/hr/requirements/${requirementId}`,
      itemId: requirementId,
      itemRef: requirement.requirementNumber,
    });
  } else {
    await notifyHr({
      event: 'approvalRequested',
      settings,
      organizationId: acting.organizationId,
      recipients: { userIds: next.pendingApproverIds },
      title: `Approval needed: ${requirement.requirementNumber}`,
      body: `${requirement.requestedQuantity} × ${requirement.designation} for ${requirement.departmentName}${
        requirement.projectName ? ` (${requirement.projectName})` : ''
      }, raised by ${requirement.requestingManagerName}.`,
      link: `/hr/approvals`,
      itemId: requirementId,
      itemRef: requirement.requirementNumber,
      severity: requirement.priority === 'Critical' ? 'CRITICAL' : 'INFO',
    });
  }

  return { status, pendingApproverIds: next.pendingApproverIds, stageLabel: next.stageLabelText };
}

/**
 * Submission with requirement approval switched off (Settings › Approvals): the requirement is
 * approved on the spot and goes to recruiter assignment, with the trail saying why nobody signed it.
 */
async function approveOnSubmission(
  requirement: HrRequirement,
  settings: HrSettings,
  acting: HrActor,
): Promise<{ status: RequirementStatus; pendingApproverIds: string[]; stageLabel: string }> {
  const status: RequirementStatus = 'RECRUITER_ASSIGNMENT_PENDING';
  await updateDoc(doc(db, HR_COLLECTIONS.requirements, requirement.id), {
    status,
    approvalRuleId: null,
    approvalRuleName: 'Approvals switched off',
    approvalStages: [],
    approvalStageIndex: 0,
    currentApprovalStage: null,
    currentApprovalStageLabel: '',
    pendingApproverIds: [],
    fastTrack: false,
    submittedAt: serverTimestamp(),
    rejectionReason: '',
    ...approvalCompletionPatch(requirement, settings),
    ...withUpdateAudit(acting),
  });

  await logHrActivity({
    actor: acting,
    entityType: 'requirement',
    entityId: requirement.id,
    requirementId: requirement.id,
    action: 'Approved on submission',
    summary: `Submitted ${requirement.requirementNumber} — approved at once, because requirement approval is switched off in HR Settings`,
    newValue: { status },
  });

  await notifyHr({
    event: 'requirementApproved',
    settings,
    organizationId: acting.organizationId,
    recipients: { userIds: [requirement.requestingManagerId, requirement.departmentHodId], roles: ['HR Manager', 'HR Head'] },
    title: `Requirement approved: ${requirement.requirementNumber}`,
    body: `${requirement.requestedQuantity} × ${requirement.designation} is approved and needs a recruiter.`,
    link: `/hr/requirements/${requirement.id}`,
    itemId: requirement.id,
    itemRef: requirement.requirementNumber,
  });

  return { status, pendingApproverIds: [], stageLabel: '' };
}

/**
 * Records one approver's decision (spec section 14).
 *
 * Every action writes an approval document before the requirement moves, so the trail survives even
 * if the requirement write fails — an approval that happened but left no record is the one thing an
 * audit cannot recover from.
 *
 * "Send back" returns the requisition to the requester as a draft with its chain cleared, because a
 * requirement whose quantity or CTC changed after the HOD signed off must not keep that signature.
 * "Request clarification" leaves the stage where it is: the approver still has to decide.
 */
async function actOnRequirementUnguarded(
  requirementId: string,
  action: ApprovalAction,
  actor: HrActor,
  options: {
    remarks?: string;
    condition?: string;
    forwardToUserId?: string;
    forwardToUserName?: string;
    context?: ApprovalResolutionContext;
  } = {},
): Promise<{ status: RequirementStatus; stageLabel: string; pendingApproverIds: string[] }> {
  const acting = requireActor(actor);
  const requirement = await loadRequirement(requirementId);
  if (!requirement) throw new HrControlError('Requirement not found.');

  const pending = requirement.pendingApproverIds || [];
  const stages = requirement.approvalStages || [];
  const stageIndex = requirement.approvalStageIndex ?? 0;
  const stage = stages[stageIndex];

  if (!stage) throw new HrControlError('This requirement is not awaiting an approval decision.');

  /*
   * The assignment is the authority. A user who appears in `pendingApproverIds` may act on the
   * stage whether or not their role separately carries an approve permission — the approval matrix
   * placed them there deliberately, and demanding a matching role permission on top is how a
   * correctly configured chain ends up stuck on someone the system refuses to let act.
   */
  if (!pending.includes(acting.userId)) {
    throw new HrControlError('This approval is not assigned to you.');
  }

  const settings = await loadHrSettings(acting.organizationId);

  // Which actions an approver has, and which need a reason, are HR's settings (Settings › Approvals).
  if (!approvalActionAllowed(action, settings.approvals.actions)) {
    throw new HrControlError(`“${action}” is switched off for approvers in HR Settings.`);
  }
  if (approvalActionNeedsRemarks(action, settings.approvals.remarksRequiredFor) && !options.remarks?.trim()) {
    throw new HrControlError('Enter a reason for this action.');
  }
  if (action === 'Approve With Condition' && !options.condition?.trim()) {
    throw new HrControlError('Enter the condition you are approving with.');
  }
  if (action === 'Forward' || action === 'Delegate') {
    if (!options.forwardToUserId) throw new HrControlError('Select the person to forward this to.');
    if (action === 'Forward' && !requirement.approvalStages?.length) {
      throw new HrControlError('This requirement has no approval chain to forward within.');
    }
  }

  await addDoc(collection(db, HR_COLLECTIONS.requirementApprovals), {
    organizationId: acting.organizationId,
    requirementId,
    requirementNumber: requirement.requirementNumber,
    stageKey: stage.key,
    stageLabel: stageLabel(stage),
    stageIndex,
    action,
    approverId: acting.userId,
    approverName: acting.userName,
    forwardedToId: options.forwardToUserId || null,
    forwardedToName: options.forwardToUserName || null,
    remarks: options.remarks || '',
    condition: options.condition || '',
    actedAt: serverTimestamp(),
    ...withCreateAudit(acting),
  });

  const resolutionContext: ApprovalResolutionContext = await withRoleDirectory(
    {
      ...(options.context || {}),
      departmentId: requirement.departmentId,
      projectId: requirement.projectId,
      departmentHodId: options.context?.departmentHodId || requirement.departmentHodId,
      projectHeadId: options.context?.projectHeadId || requirement.projectHeadId,
      requestingManagerId: options.context?.requestingManagerId || requirement.requestingManagerId,
    },
    stages.slice(stageIndex + 1),
  );

  let patch: Record<string, unknown>;
  let outcome: { status: RequirementStatus; stageLabel: string; pendingApproverIds: string[] };

  switch (action) {
    case 'Reject': {
      patch = {
        status: 'REJECTED' satisfies RequirementStatus,
        currentApprovalStage: null,
        currentApprovalStageLabel: '',
        pendingApproverIds: [],
        rejectedAt: serverTimestamp(),
        rejectionReason: options.remarks || '',
      };
      outcome = { status: 'REJECTED', stageLabel: '', pendingApproverIds: [] };
      break;
    }

    case 'Send Back': {
      patch = {
        status: 'DRAFT' satisfies RequirementStatus,
        approvalStageIndex: 0,
        currentApprovalStage: null,
        currentApprovalStageLabel: '',
        pendingApproverIds: [],
        rejectionReason: options.remarks || '',
      };
      outcome = { status: 'DRAFT', stageLabel: '', pendingApproverIds: [] };
      break;
    }

    case 'Request Clarification': {
      // The stage stays put; only the requester is asked for something.
      patch = {};
      outcome = {
        status: requirement.status,
        stageLabel: stageLabel(stage),
        pendingApproverIds: pending,
      };
      break;
    }

    case 'Forward':
    case 'Delegate': {
      const delegate = options.forwardToUserId as string;
      patch = { pendingApproverIds: Array.from(new Set([...pending.filter(id => id !== acting.userId), delegate])) };
      outcome = {
        status: requirement.status,
        stageLabel: stageLabel(stage),
        pendingApproverIds: patch.pendingApproverIds as string[],
      };
      break;
    }

    case 'Approve':
    case 'Approve With Condition':
    default: {
      const next = await advanceApprovalStage(
        { ...requirement, approvalStages: stages },
        stageIndex + 1,
        settings,
        resolutionContext,
      );

      const approved = next.status === 'APPROVED';
      patch = {
        status: approved ? ('RECRUITER_ASSIGNMENT_PENDING' satisfies RequirementStatus) : next.status,
        approvalStageIndex: next.stageIndex,
        currentApprovalStage: next.stageKey,
        currentApprovalStageLabel: next.stageLabelText,
        pendingApproverIds: next.pendingApproverIds,
      };

      if (approved) Object.assign(patch, approvalCompletionPatch(requirement, settings));

      outcome = {
        status: patch.status as RequirementStatus,
        stageLabel: next.stageLabelText,
        pendingApproverIds: next.pendingApproverIds,
      };
      break;
    }
  }

  if (Object.keys(patch).length > 0) {
    await updateDoc(doc(db, HR_COLLECTIONS.requirements, requirementId), { ...patch, ...withUpdateAudit(acting) });
  }

  await logHrActivity({
    actor: acting,
    entityType: 'requirement',
    entityId: requirementId,
    requirementId,
    action,
    summary: `${action} at ${stageLabel(stage)} — ${requirement.requirementNumber}`,
    oldValue: { status: requirement.status, stage: stageLabel(stage) },
    newValue: { status: outcome.status, stage: outcome.stageLabel },
    remarks: options.remarks,
  });

  /*
   * Who hears about a decision depends on the decision. A rejection or a send-back concerns the
   * requester; an approval that moves the chain on concerns the next approver, who otherwise has no
   * way of knowing the requisition has reached them.
   */
  if (outcome.status === 'REJECTED') {
    await notifyHr({
      event: 'requirementRejected',
      settings,
      organizationId: acting.organizationId,
      recipients: { userIds: [requirement.requestingManagerId, requirement.departmentHodId] },
      title: `Requirement rejected: ${requirement.requirementNumber}`,
      body: `${acting.userName} rejected ${requirement.requestedQuantity} × ${requirement.designation}. ${options.remarks || ''}`.trim(),
      link: `/hr/requirements/${requirementId}`,
      itemId: requirementId,
      itemRef: requirement.requirementNumber,
      severity: 'WARNING',
    });
  } else if (outcome.status === 'DRAFT') {
    await notifyHr({
      event: 'requirementRejected',
      settings,
      organizationId: acting.organizationId,
      recipients: { userIds: [requirement.requestingManagerId] },
      title: `Returned for revision: ${requirement.requirementNumber}`,
      body: `${acting.userName} sent it back. ${options.remarks || ''}`.trim(),
      link: `/hr/requirements/${requirementId}/edit`,
      itemId: requirementId,
      itemRef: requirement.requirementNumber,
      severity: 'WARNING',
    });
  } else if (outcome.status === 'RECRUITER_ASSIGNMENT_PENDING') {
    await notifyHr({
      event: 'requirementApproved',
      settings,
      organizationId: acting.organizationId,
      recipients: { userIds: [requirement.requestingManagerId, requirement.departmentHodId], roles: ['HR Manager', 'HR Head'] },
      title: `Requirement approved: ${requirement.requirementNumber}`,
      body: `${requirement.requestedQuantity} × ${requirement.designation} is approved and needs a recruiter.`,
      link: `/hr/requirements/${requirementId}`,
      itemId: requirementId,
      itemRef: requirement.requirementNumber,
    });
  } else if (outcome.pendingApproverIds.length > 0 && action !== 'Request Clarification') {
    await notifyHr({
      event: 'approvalRequested',
      settings,
      organizationId: acting.organizationId,
      recipients: { userIds: outcome.pendingApproverIds },
      title: `Approval needed: ${requirement.requirementNumber}`,
      body: `${requirement.requestedQuantity} × ${requirement.designation} has reached ${outcome.stageLabel}.`,
      link: `/hr/approvals`,
      itemId: requirementId,
      itemRef: requirement.requirementNumber,
    });
  }

  if (action === 'Request Clarification') {
    await notifyHr({
      event: 'approvalRequested',
      settings,
      organizationId: acting.organizationId,
      recipients: { userIds: [requirement.requestingManagerId] },
      title: `Clarification requested: ${requirement.requirementNumber}`,
      body: `${acting.userName} asked: ${options.remarks || 'see the requirement'}`,
      link: `/hr/requirements/${requirementId}`,
      itemId: requirementId,
      itemRef: requirement.requirementNumber,
    });
  }

  return outcome;
}

/** Assigns recruiters and a target closure date (spec section 15). */
async function assignRecruiterUnguarded(
  requirementId: string,
  input: {
    primaryRecruiterId: string;
    primaryRecruiterName: string;
    secondaryRecruiterId?: string;
    secondaryRecruiterName?: string;
    targetClosureDate?: string;
  },
  actor: HrActor,
): Promise<void> {
  const acting = requireActor(actor);
  const requirement = await loadRequirement(requirementId);
  if (!requirement) throw new HrControlError('Requirement not found.');
  if (isTerminalRequirementStatus(requirement.status)) {
    throw new HrControlError('This requirement is closed.');
  }
  if (!input.primaryRecruiterId) throw new HrControlError('Select the primary recruiter.');

  const openStatuses: RequirementStatus[] = ['APPROVED', 'RECRUITER_ASSIGNMENT_PENDING'];
  await updateDoc(doc(db, HR_COLLECTIONS.requirements, requirementId), {
    primaryRecruiterId: input.primaryRecruiterId,
    primaryRecruiterName: input.primaryRecruiterName,
    secondaryRecruiterId: input.secondaryRecruiterId || '',
    secondaryRecruiterName: input.secondaryRecruiterName || '',
    recruiterAssignedAt: serverTimestamp(),
    targetClosureDate: input.targetClosureDate || requirement.targetClosureDate || '',
    // Assignment is what opens a requirement for sourcing; a re-assignment leaves the status alone.
    status: openStatuses.includes(requirement.status) ? ('OPEN' satisfies RequirementStatus) : requirement.status,
    ...withUpdateAudit(acting),
  });

  await logHrActivity({
    actor: acting,
    entityType: 'requirement',
    entityId: requirementId,
    requirementId,
    action: 'Recruiter assigned',
    summary: `Assigned ${input.primaryRecruiterName} to ${requirement.requirementNumber}`,
    newValue: { primaryRecruiterId: input.primaryRecruiterId, targetClosureDate: input.targetClosureDate },
  });

  const settings = await loadHrSettings(acting.organizationId);
  await notifyHr({
    event: 'recruiterAssigned',
    settings,
    organizationId: acting.organizationId,
    recipients: { userIds: [input.primaryRecruiterId, input.secondaryRecruiterId] },
    title: `Assigned to you: ${requirement.requirementNumber}`,
    body: `${requirement.requestedQuantity} × ${requirement.designation} for ${requirement.departmentName}${
      input.targetClosureDate ? `, target ${input.targetClosureDate}` : ''
    }.`,
    link: `/hr/requirements/${requirementId}`,
    itemId: requirementId,
    itemRef: requirement.requirementNumber,
    severity: requirement.priority === 'Critical' ? 'WARNING' : 'INFO',
  });
}

/* ------------------------------------------------------------------------------------------------
 * Hold, cancel, close, reopen (spec sections 38, 42, 43, 44)
 * ---------------------------------------------------------------------------------------------- */

async function holdRequirementUnguarded(
  requirementId: string,
  input: { reason: RequirementHoldReason; remarks?: string },
  actor: HrActor,
): Promise<void> {
  const acting = requireActor(actor);
  const requirement = await loadRequirement(requirementId);
  if (!requirement) throw new HrControlError('Requirement not found.');
  if (!isRecruitingStatus(requirement.status)) {
    throw new HrControlError('Only a requirement under recruitment can be put on hold.');
  }
  if (!input.reason) throw new HrControlError('Select a hold reason.');

  await updateDoc(doc(db, HR_COLLECTIONS.requirements, requirementId), {
    status: 'ON_HOLD' satisfies RequirementStatus,
    holdReason: input.reason,
    holdRemarks: input.remarks || '',
    heldAt: serverTimestamp(),
    heldBy: acting.userId,
    ...withUpdateAudit(acting),
  });

  await logHrActivity({
    actor: acting,
    entityType: 'requirement',
    entityId: requirementId,
    requirementId,
    action: 'Requirement held',
    summary: `${requirement.requirementNumber} placed on hold — ${input.reason}`,
    remarks: input.remarks,
  });
}

/**
 * Resumes a held requirement, adding the held time to `slaHeldDays`.
 *
 * The days are accumulated on release rather than computed on read, because a requirement can be
 * held more than once and only the record of each interval survives — a single `heldAt` cannot tell
 * you about the fortnight it spent on hold two months ago.
 */
async function resumeRequirementUnguarded(requirementId: string, actor: HrActor): Promise<void> {
  const acting = requireActor(actor);
  const requirement = await loadRequirement(requirementId);
  if (!requirement) throw new HrControlError('Requirement not found.');
  if (requirement.status !== 'ON_HOLD') throw new HrControlError('This requirement is not on hold.');

  const heldFrom = requirement.heldAt?.toDate?.();
  const heldDays = heldFrom ? Math.max(0, Math.floor((Date.now() - heldFrom.getTime()) / 86_400_000)) : 0;

  const fill = summarizeRequirementFill({
    requestedQuantity: requirement.requestedQuantity,
    joinedCount: requirement.joinedCount,
    offerAcceptedCount: requirement.offerAcceptedCount,
    offeredCount: requirement.offeredCount,
    inPipelineCount: requirement.applicationCount,
    cancelledPositions: requirement.cancelledPositions,
  });

  await updateDoc(doc(db, HR_COLLECTIONS.requirements, requirementId), {
    status: deriveRecruitingStatus({
      offered: requirement.offeredCount,
      selected: requirement.selectedCount,
      interviewing: requirement.interviewingCount,
      screening: requirement.screeningCount,
      sourced: requirement.applicationCount,
      joined: fill.joined,
      requested: fill.effectiveRequired,
    }),
    holdReason: null,
    holdRemarks: '',
    heldAt: null,
    slaHeldDays: (Number(requirement.slaHeldDays) || 0) + heldDays,
    ...withUpdateAudit(acting),
  });

  await logHrActivity({
    actor: acting,
    entityType: 'requirement',
    entityId: requirementId,
    requirementId,
    action: 'Requirement resumed',
    summary: `${requirement.requirementNumber} resumed after ${heldDays} ${heldDays === 1 ? 'day' : 'days'} on hold`,
  });
}

/**
 * Cancels a requirement or some of its positions (spec section 43).
 *
 * Never deletes: the requisition, its candidates and its approvals all stay, and the affected
 * applications are moved to the talent pool by default rather than rejected — a candidate who did
 * nothing wrong should not carry a rejection because a project slipped.
 */
async function cancelRequirementUnguarded(
  requirementId: string,
  input: {
    reason: string;
    positionsCancelled?: number;
    candidateDisposition?: 'Talent Pool' | 'Rejected' | 'Leave As Is';
  },
  actor: HrActor,
): Promise<{ cancelledPositions: number; applicationsMoved: number }> {
  const acting = requireActor(actor);
  const requirement = await loadRequirement(requirementId);
  if (!requirement) throw new HrControlError('Requirement not found.');
  if (isTerminalRequirementStatus(requirement.status)) {
    throw new HrControlError('This requirement is already closed.');
  }
  if (!input.reason?.trim()) throw new HrControlError('Enter a cancellation reason.');

  const fill = summarizeRequirementFill({
    requestedQuantity: requirement.requestedQuantity,
    joinedCount: requirement.joinedCount,
    cancelledPositions: requirement.cancelledPositions,
  });

  const requested = Math.max(0, Number(input.positionsCancelled) || fill.balance);
  const cancellable = fill.balance;
  if (requested > cancellable) {
    throw new HrControlError(
      `Only ${cancellable} unfilled ${cancellable === 1 ? 'position' : 'positions'} can be cancelled on this requirement.`,
    );
  }

  const partial = requested < cancellable;
  const disposition = input.candidateDisposition || 'Talent Pool';
  let applicationsMoved = 0;

  // Full cancellation releases the pipeline; a partial one leaves it working the remaining seats.
  if (!partial && disposition !== 'Leave As Is') {
    const applications = await loadApplicationsForRequirement(requirementId);
    const live = applications.filter(app => PIPELINE_STAGES.includes(app.stage as never));
    const batch = writeBatch(db);
    for (const application of live) {
      batch.update(doc(db, HR_COLLECTIONS.applications, application.id), {
        stage: disposition === 'Rejected' ? 'REJECTED' : 'TALENT_POOL',
        previousStage: application.stage,
        stageChangedAt: serverTimestamp(),
        stageChangedBy: acting.userId,
        exitReason: 'Requirement cancelled',
        exitRemarks: input.reason,
        exitedAt: serverTimestamp(),
        ...withUpdateAudit(acting),
      });
      applicationsMoved += 1;
    }
    if (applicationsMoved > 0) await batch.commit();
  }

  await updateDoc(doc(db, HR_COLLECTIONS.requirements, requirementId), {
    cancelledPositions: (Number(requirement.cancelledPositions) || 0) + requested,
    ...(partial
      ? {}
      : {
          status: 'CANCELLED' satisfies RequirementStatus,
          cancellationReason: input.reason,
          cancelledAt: serverTimestamp(),
          pendingApproverIds: [],
          currentApprovalStage: null,
        }),
    ...withUpdateAudit(acting),
  });

  await logHrActivity({
    actor: acting,
    entityType: 'requirement',
    entityId: requirementId,
    requirementId,
    action: partial ? 'Positions cancelled' : 'Requirement cancelled',
    summary: partial
      ? `Cancelled ${requested} of ${cancellable} open positions on ${requirement.requirementNumber}`
      : `Cancelled ${requirement.requirementNumber}${applicationsMoved ? `; ${applicationsMoved} candidates released` : ''}`,
    remarks: input.reason,
  });

  await notifyHr({
    event: 'requirementCancelled',
    settings: await loadHrSettings(acting.organizationId),
    organizationId: acting.organizationId,
    recipients: {
      userIds: [requirement.primaryRecruiterId, requirement.requestingManagerId, requirement.departmentHodId],
      roles: ['HR Manager', 'HR Head'],
    },
    title: partial
      ? `Positions cancelled: ${requirement.requirementNumber}`
      : `Requirement cancelled: ${requirement.requirementNumber}`,
    body: partial
      ? `${requested} of ${cancellable} open positions for ${requirement.designation} were cancelled. ${input.reason}`
      : `${requirement.designation} was cancelled. ${input.reason}${
          applicationsMoved ? ` ${applicationsMoved} candidates released to ${disposition.toLowerCase()}.` : ''
        }`,
    link: `/hr/requirements/${requirementId}`,
    itemId: requirementId,
    itemRef: requirement.requirementNumber,
    severity: 'WARNING',
  });

  return { cancelledPositions: requested, applicationsMoved };
}

/** Closes a requirement (spec section 38). */
async function closeRequirementUnguarded(
  requirementId: string,
  input: { closureType: 'Fully Filled' | 'Partially Filled'; reason?: string },
  actor: HrActor,
): Promise<void> {
  const acting = requireActor(actor);
  const requirement = await loadRequirement(requirementId);
  if (!requirement) throw new HrControlError('Requirement not found.');

  const [applications, offers, joinings] = await Promise.all([
    loadApplicationsForRequirement(requirementId),
    getDocs(query(collection(db, HR_COLLECTIONS.offers), where('requirementId', '==', requirementId))),
    getDocs(query(collection(db, HR_COLLECTIONS.joiningRecords), where('requirementId', '==', requirementId))),
  ]);

  const liveOffers = offers.docs
    .map(entry => entry.data() as HrOffer)
    .filter(offer => LIVE_OFFER_STATUSES.includes(offer.status) && offer.status !== 'ACCEPTED').length;
  const joiningRecords = joinings.docs.map(entry => entry.data() as JoiningRecord);
  const upcoming = joiningRecords.filter(row => ['CONFIRMED', 'CONFIRMATION_PENDING', 'DOCUMENTS_PENDING'].includes(row.status)).length;
  const joined = joiningRecords.filter(row => row.status === 'JOINED').length;
  const active = applications.filter(app => PIPELINE_STAGES.includes(app.stage as never) && app.stage !== 'JOINED').length;

  const readiness = evaluateRequirementClosure({
    status: requirement.status,
    requestedQuantity: requirement.requestedQuantity,
    joinedCount: joined,
    liveOfferCount: liveOffers,
    upcomingJoiningCount: upcoming,
    activeCandidateCount: active,
  });

  if (readiness.blockers.length > 0) throw new HrControlError(readiness.blockers[0]);
  if (input.closureType === 'Partially Filled' && !input.reason?.trim()) {
    throw new HrControlError('A reason is required to close a requirement partially.');
  }
  if (input.closureType === 'Fully Filled' && !readiness.canCloseFullyFilled) {
    throw new HrControlError('This requirement is not fully filled. Close it as partially filled instead.');
  }

  await updateDoc(doc(db, HR_COLLECTIONS.requirements, requirementId), {
    status: (input.closureType === 'Fully Filled' ? 'FILLED' : 'CLOSED') satisfies RequirementStatus,
    closureType: input.closureType,
    closureReason: input.reason || '',
    closedAt: serverTimestamp(),
    closedBy: acting.userId,
    closedByName: acting.userName,
    joinedCount: joined,
    pendingApproverIds: [],
    ...withUpdateAudit(acting),
  });

  await logHrActivity({
    actor: acting,
    entityType: 'requirement',
    entityId: requirementId,
    requirementId,
    action: 'Requirement closed',
    summary: `${requirement.requirementNumber} closed as ${input.closureType.toLowerCase()} (${joined}/${requirement.requestedQuantity} joined)`,
    remarks: input.reason,
  });
}

/**
 * Raises a replacement requirement linked to the original (spec section 44).
 *
 * Copies the position, skills and budget rather than the recruitment state, and links both ways, so
 * that a position resigned out of six months after it was filled still traces back to the original
 * sanction instead of appearing as fresh headcount.
 */
async function createReplacementRequirementUnguarded(
  originalRequirementId: string,
  input: {
    quantity: number;
    replacement: NonNullable<HrRequirement['replacement']>;
    requiredJoiningDate: string;
    priority?: RequirementPriority;
  },
  actor: HrActor,
): Promise<{ id: string; requirementNumber: string }> {
  const acting = requireActor(actor);
  const original = await loadRequirement(originalRequirementId);
  if (!original) throw new HrControlError('Original requirement not found.');
  if (!input.replacement?.employeeId) throw new HrControlError('Select the employee being replaced.');

  const created = await createRequirement(
    {
      requirementDate: todayIso(),
      departmentId: original.departmentId,
      departmentName: original.departmentName,
      projectId: original.projectId,
      projectName: original.projectName,
      siteId: original.siteId,
      siteName: original.siteName,
      locationId: original.locationId,
      location: original.location,
      requestingManagerId: acting.userId,
      requestingManagerName: acting.userName,
      departmentHodId: original.departmentHodId,
      projectHeadId: original.projectHeadId,
      requirementType: 'Replacement',
      requirementReason: input.replacement.reason,
      replacement: input.replacement,
      designation: original.designation,
      jobTitle: original.jobTitle,
      grade: original.grade,
      requestedQuantity: Math.max(1, Math.floor(input.quantity) || 1),
      employmentType: original.employmentType,
      reportingToId: original.reportingToId,
      reportingToName: original.reportingToName,
      requiredJoiningDate: input.requiredJoiningDate,
      priority: input.priority || original.priority,
      minExperienceYears: original.minExperienceYears,
      maxExperienceYears: original.maxExperienceYears,
      qualification: original.qualification,
      specialization: original.specialization,
      skills: original.skills,
      budget: { ...original.budget, expectedCtc: input.replacement.currentCtc ?? original.budget?.expectedCtc },
      originalRequirementId,
    } as RequirementInput,
    acting,
  );

  await updateDoc(doc(db, HR_COLLECTIONS.requirements, originalRequirementId), {
    linkedRequirementIds: Array.from(new Set([...(original.linkedRequirementIds || []), created.id])),
    ...withUpdateAudit(acting),
  });

  await logHrActivity({
    actor: acting,
    entityType: 'requirement',
    entityId: created.id,
    requirementId: created.id,
    action: 'Replacement requirement created',
    summary: `${created.requirementNumber} raised against ${original.requirementNumber} for ${input.replacement.employeeName}`,
  });

  return created;
}

/** Generates a set of draft requirements from a manpower template (spec sections 50, 51). */
async function generateRequirementsFromTemplateUnguarded(
  input: {
    templateId: string;
    projectId: string;
    projectName: string;
    departmentId: string;
    departmentName: string;
    locationId?: string;
    location?: string;
    requiredJoiningDate: string;
    requestingManagerId?: string;
    requestingManagerName?: string;
  },
  actor: HrActor,
): Promise<Array<{ id: string; requirementNumber: string; designation: string }>> {
  const acting = requireActor(actor);
  const snapshot = await getDoc(doc(db, HR_COLLECTIONS.requirementTemplates, input.templateId));
  if (!snapshot.exists()) throw new HrControlError('Template not found.');
  const template = snapshot.data() as { name: string; lines?: Array<Record<string, unknown>> };
  const lines = template.lines || [];
  if (lines.length === 0) throw new HrControlError('This template has no manpower lines.');

  const created: Array<{ id: string; requirementNumber: string; designation: string }> = [];
  for (const line of lines) {
    const result = await createRequirement(
      {
        requirementDate: todayIso(),
        departmentId: input.departmentId,
        departmentName: input.departmentName,
        projectId: input.projectId,
        projectName: input.projectName,
        locationId: input.locationId,
        location: input.location,
        requestingManagerId: input.requestingManagerId || acting.userId,
        requestingManagerName: input.requestingManagerName || acting.userName,
        requirementType: 'Project Requirement',
        designation: String(line.designation || ''),
        jobTitle: String(line.designation || ''),
        grade: String(line.grade || 'Staff'),
        requestedQuantity: Math.max(1, Number(line.quantity) || 1),
        employmentType: (line.employmentType as HrRequirement['employmentType']) || 'Permanent',
        requiredJoiningDate: input.requiredJoiningDate,
        priority: (line.priority as RequirementPriority) || 'Normal',
        minExperienceYears: Number(line.minExperienceYears) || 0,
        qualification: String(line.qualification || 'As applicable'),
        skills: { primarySkills: [] },
        budget: {},
      } as RequirementInput,
      acting,
    );
    created.push({ ...result, designation: String(line.designation || '') });
  }

  await logHrActivity({
    actor: acting,
    entityType: 'requirement',
    entityId: input.projectId,
    action: 'Bulk requirements generated',
    summary: `Generated ${created.length} draft requirements for ${input.projectName} from "${template.name}"`,
    newValue: { templateId: input.templateId, count: created.length },
  });

  return created;
}

/* ------------------------------------------------------------------------------------------------
 * Requirement counters and SLA (spec sections 37, 40, 41)
 * ---------------------------------------------------------------------------------------------- */

/**
 * Recomputes a requirement's denormalised counters from its children.
 *
 * Called after every stage move, offer and joining. The stored counters exist so the register can
 * filter and the dashboard can aggregate without reading every application; they are never trusted
 * for a decision — closure, fill status and the SLA all recompute from here first (control rule
 * 63.4).
 */
export async function refreshRequirementCounters(requirementId: string): Promise<HrRequirement | null> {
  const requirement = await loadRequirement(requirementId);
  if (!requirement) return null;

  const [applications, offerSnapshot, joiningSnapshot] = await Promise.all([
    loadApplicationsForRequirement(requirementId),
    getDocs(query(collection(db, HR_COLLECTIONS.offers), where('requirementId', '==', requirementId))),
    getDocs(query(collection(db, HR_COLLECTIONS.joiningRecords), where('requirementId', '==', requirementId))),
  ]);

  const offers = liveHrRecords(offerSnapshot.docs.map(entry => entry.data() as HrOffer & { isDeleted?: boolean }));
  const joinings = liveHrRecords(joiningSnapshot.docs.map(entry => entry.data() as JoiningRecord & { isDeleted?: boolean }));

  const atStage = (stages: ApplicationStage[]) => applications.filter(app => stages.includes(app.stage)).length;
  const joinedCount = joinings.filter(row => row.status === 'JOINED').length;
  const offerAcceptedCount = offers.filter(offer => offer.status === 'ACCEPTED').length;
  const offeredCount = offers.filter(offer => offer.status === 'SENT' || offer.status === 'VIEWED').length;

  const counters = {
    applicationCount: applications.filter(app => PIPELINE_STAGES.includes(app.stage as never)).length,
    screeningCount: atStage(['NEW', 'SCREENING', 'SHORTLISTED']),
    interviewingCount: atStage(['INTERVIEW_1', 'INTERVIEW_2', 'FINAL_INTERVIEW']),
    selectedCount: atStage(['SELECTED', 'COMPENSATION_APPROVAL']),
    offeredCount,
    offerAcceptedCount,
    joinedCount,
  };

  const fill = summarizeRequirementFill({
    requestedQuantity: requirement.requestedQuantity,
    joinedCount,
    offerAcceptedCount,
    offeredCount,
    inPipelineCount: counters.applicationCount,
    cancelledPositions: requirement.cancelledPositions,
  });

  /*
   * Status is only re-derived while the requirement is actually recruiting. A held, cancelled or
   * closed requirement keeps the status a person gave it — recomputing would quietly reopen a
   * requisition somebody deliberately paused.
   */
  const patch: Record<string, unknown> = { ...counters };
  if (isRecruitingStatus(requirement.status)) {
    patch.status = deriveRecruitingStatus({
      offered: counters.offeredCount + offerAcceptedCount,
      selected: counters.selectedCount,
      interviewing: counters.interviewingCount,
      screening: counters.screeningCount,
      sourced: counters.applicationCount,
      joined: fill.joined,
      requested: fill.effectiveRequired,
    });
  }

  await updateDoc(doc(db, HR_COLLECTIONS.requirements, requirementId), patch);
  return { ...requirement, ...patch } as HrRequirement;
}

/**
 * Recomputes SLA state and returns the escalation levels that have newly come due (section 41).
 *
 * The caller sends the notifications and then calls `recordEscalationsSent`, rather than this
 * function notifying directly, because the daily cron and the requirement workspace both call it and
 * only one of them should be capable of raising mail.
 */
export async function evaluateRequirementEscalations(
  requirementId: string,
  settings?: HrSettings,
): Promise<{
  sla: ReturnType<typeof evaluateRequirementSla>;
  due: ReturnType<typeof resolveDueEscalations>;
  requirement: HrRequirement;
} | null> {
  const requirement = await loadRequirement(requirementId);
  if (!requirement) return null;
  const config = settings || (await loadHrSettings(requirement.organizationId));

  const sla = evaluateRequirementSla({
    startedAt: requirement.slaStartedAt?.toDate?.() || null,
    targetDays: requirement.slaTargetDays || config.sla.targets[requirement.priority] || config.sla.targets.Normal,
    heldDays: requirement.slaHeldDays,
    pauseOnHold: config.sla.pauseOnHold,
  });

  const due =
    config.sla.escalationEnabled && !isTerminalRequirementStatus(requirement.status)
      ? resolveDueEscalations(sla.consumedPercent, config.sla.escalationLadder, requirement.escalationsSent || [])
      : [];

  await updateDoc(doc(db, HR_COLLECTIONS.requirements, requirementId), {
    slaConsumedPercent: sla.consumedPercent,
    slaState: sla.state,
  });

  return { sla, due, requirement };
}

/**
 * Notifies an escalation ladder's audiences and records that it fired (spec section 41).
 *
 * Sending and recording live together so the two cannot come apart: a level that was notified but not
 * recorded would fire again on the next cron run, and one recorded but not notified would silence an
 * escalation that everyone believes went out.
 */
export async function recordEscalationsSent(
  requirementId: string,
  levels: Array<{ atPercent: number; label?: string; notify: string[] }>,
  consumedPercent: number,
  actor: HrActor,
): Promise<void> {
  const acting = requireActor(actor);
  if (levels.length === 0) return;
  const requirement = await loadRequirement(requirementId);
  if (!requirement) return;

  const settings = await loadHrSettings(acting.organizationId);
  for (const level of levels) {
    const userIds: Array<string | undefined> = [];
    const roles: string[] = [];
    for (const audience of level.notify) {
      switch (audience) {
        case 'RECRUITER':
          userIds.push(requirement.primaryRecruiterId, requirement.secondaryRecruiterId);
          break;
        case 'DEPARTMENT_HOD':
          userIds.push(requirement.departmentHodId);
          break;
        case 'REQUESTING_MANAGER':
          userIds.push(requirement.requestingManagerId);
          break;
        default:
          roles.push(...(ESCALATION_ROLES[audience] || [audience]));
      }
    }

    await notifyHr({
      event: consumedPercent >= 100 ? 'requirementOverdue' : 'slaApproaching',
      settings,
      organizationId: acting.organizationId,
      recipients: { userIds, roles },
      title:
        consumedPercent >= 100
          ? `Overdue: ${requirement.requirementNumber}`
          : `SLA warning: ${requirement.requirementNumber}`,
      body: `${requirement.requestedQuantity} × ${requirement.designation} — ${Math.round(consumedPercent)}% of the ${
        requirement.slaTargetDays || settings.sla.targets[requirement.priority]
      }-day SLA consumed${level.label ? ` (${level.label})` : ''}.`,
      link: `/hr/requirements/${requirementId}`,
      itemId: requirementId,
      itemRef: requirement.requirementNumber,
      severity: consumedPercent >= 120 ? 'CRITICAL' : 'WARNING',
    });
  }

  const batch = writeBatch(db);
  for (const level of levels) {
    batch.set(doc(collection(db, HR_COLLECTIONS.escalations)), {
      organizationId: acting.organizationId,
      requirementId,
      requirementNumber: requirement.requirementNumber,
      atPercent: level.atPercent,
      label: level.label || '',
      notified: level.notify,
      consumedPercent,
      createdAt: serverTimestamp(),
    });
  }
  batch.update(doc(db, HR_COLLECTIONS.requirements, requirementId), {
    escalationsSent: Array.from(new Set([...(requirement.escalationsSent || []), ...levels.map(level => level.atPercent)])),
  });
  await batch.commit();
}

/* ------------------------------------------------------------------------------------------------
 * Candidates (spec sections 19, 20)
 * ---------------------------------------------------------------------------------------------- */

export type CandidateInput = Omit<
  Candidate,
  'id' | 'organizationId' | 'candidateNumber' | 'createdAt' | 'createdBy' | 'createdByName' | 'updatedAt' | 'updatedBy' | 'updatedByName'
>;

/**
 * Creates a candidate in the master (spec section 19).
 *
 * Duplicate detection is the caller's to run and show (section 20) — the screen has to offer "use
 * the existing profile" before this is reached. What this enforces is narrower and non-negotiable:
 * a candidate needs a name and at least one reachable identifier, or the master fills up with rows
 * nobody can match against or ring.
 */
async function createCandidateUnguarded(input: CandidateInput, actor: HrActor): Promise<{ id: string; candidateNumber: string }> {
  const acting = requireActor(actor);
  if (!input.name?.trim()) throw new HrControlError("Enter the candidate's name.");
  if (!input.mobile?.trim() && !input.email?.trim()) {
    throw new HrControlError('Enter a mobile number or an email address for the candidate.');
  }

  const candidateNumber = await allocateHrNumber(acting.organizationId, 'candidate');
  const ref = await addDoc(collection(db, HR_COLLECTIONS.candidates), {
    ...input,
    organizationId: acting.organizationId,
    candidateNumber,
    applicationCount: 0,
    ...withCreateAudit(acting),
  });

  await logHrActivity({
    actor: acting,
    entityType: 'candidate',
    entityId: ref.id,
    action: 'Candidate added',
    summary: `Added candidate ${input.name} (${candidateNumber}) from ${input.source}`,
  });

  return { id: ref.id, candidateNumber };
}

/**
 * Edits a candidate's profile (Candidates › Edit). Only the profile fields change
 * (CANDIDATE_EDITABLE_FIELDS), only those that really changed are written, and an emptied field is
 * removed. Holds the same floor as adding one: a name, and a mobile or an email.
 *
 * Records made earlier keep the copy they took (a pipeline entry's name and mobile, an offer's
 * email); what is made from now on reads the new profile.
 */
async function updateCandidateUnguarded(candidateId: string, patch: CandidateProfilePatch, actor: HrActor): Promise<void> {
  const acting = requireActor(actor);
  const ref = doc(db, HR_COLLECTIONS.candidates, candidateId);
  const snapshot = await getDoc(ref);
  if (!snapshot.exists()) throw new HrControlError('Candidate not found.');
  const current = snapshot.data() as Candidate & { isDeleted?: boolean };
  if (isHrDeleted(current)) throw new HrControlError('This candidate is deleted. Restore them from HR Settings › Deleted records first.');

  const problem = candidateProfileProblem({ ...current, ...patch });
  if (problem) throw new HrControlError(problem);
  const changes = candidateProfileChanges(current, patch);
  if (!changes.length) return;

  await updateDoc(ref, { ...candidateProfileWrite(patch, changes, deleteField()), ...withUpdateAudit(acting) });

  const { summary, oldValue, newValue } = candidateChangeSummary(current, patch, changes);
  await logHrActivity({
    actor: acting,
    entityType: 'candidate',
    entityId: candidateId,
    action: 'Candidate updated',
    summary,
    oldValue,
    newValue,
    recordRef: current.candidateNumber || null,
  });
}

/**
 * Sets or clears the do-not-hire flag (spec section 19).
 *
 * A reason is mandatory in both directions. An unexplained flag on a person's record is indefensible
 * if it is ever questioned, and an unexplained *removal* is how a flag that mattered disappears.
 */
async function setCandidateDoNotHireUnguarded(
  candidateId: string,
  input: { doNotHire: boolean; reason: string },
  actor: HrActor,
): Promise<void> {
  const acting = requireActor(actor);
  if (!input.reason?.trim()) throw new HrControlError('Enter the reason for this decision.');

  await updateDoc(doc(db, HR_COLLECTIONS.candidates, candidateId), {
    doNotHire: input.doNotHire,
    doNotHireReason: input.reason,
    doNotHireBy: input.doNotHire ? acting.userId : '',
    doNotHireAt: input.doNotHire ? serverTimestamp() : null,
    ...withUpdateAudit(acting),
  });

  await logHrActivity({
    actor: acting,
    entityType: 'candidate',
    entityId: candidateId,
    action: input.doNotHire ? 'Marked do not hire' : 'Cleared do not hire',
    summary: input.doNotHire ? 'Candidate marked do-not-hire' : 'Do-not-hire flag removed',
    remarks: input.reason,
  });
}

/** Adds a candidate to a talent-pool category (spec section 48). */
async function addToTalentPoolUnguarded(
  input: { candidateId: string; candidateName: string; category: string; reason?: string; sourceRequirementId?: string },
  actor: HrActor,
): Promise<string> {
  const acting = requireActor(actor);
  if (!input.category) throw new HrControlError('Select a talent-pool category.');

  const candidateSnapshot = await getDoc(doc(db, HR_COLLECTIONS.candidates, input.candidateId));
  const candidate = candidateSnapshot.exists() ? (candidateSnapshot.data() as Candidate) : null;

  const ref = await addDoc(collection(db, HR_COLLECTIONS.talentPool), {
    organizationId: acting.organizationId,
    candidateId: input.candidateId,
    candidateName: input.candidateName,
    category: input.category,
    designation: candidate?.currentDesignation || '',
    skills: candidate?.skills || [],
    totalExperienceYears: candidate?.totalExperienceYears || 0,
    locationId: candidate?.locationId || '',
    location: candidate?.currentLocation || '',
    addedReason: input.reason || '',
    sourceRequirementId: input.sourceRequirementId || '',
    active: true,
    addedAt: serverTimestamp(),
    ...withCreateAudit(acting),
  });

  await updateDoc(doc(db, HR_COLLECTIONS.candidates, input.candidateId), {
    inTalentPool: true,
    talentPoolCategories: Array.from(new Set([...(candidate?.talentPoolCategories || []), input.category])),
    ...withUpdateAudit(acting),
  });

  return ref.id;
}

/* ------------------------------------------------------------------------------------------------
 * Applications and pipeline (spec sections 21–23)
 * ---------------------------------------------------------------------------------------------- */

/**
 * Attaches a candidate to a requirement (spec section 21).
 *
 * Enforces three things: the requirement must be recruiting (control rule 63.2), a do-not-hire
 * candidate cannot be applied without the flag being cleared first, and the same candidate cannot
 * hold two live applications against one requirement — the second is the accident that makes a
 * pipeline count meaningless.
 */
async function createApplicationUnguarded(
  input: {
    requirementId: string;
    candidateId: string;
    source?: Candidate['source'];
    sourceDetail?: string;
    agencyId?: string;
    recruiterId?: string;
    recruiterName?: string;
    isInternal?: boolean;
  },
  actor: HrActor,
): Promise<{ id: string; applicationNumber: string }> {
  const acting = requireActor(actor);

  const [requirement, candidateSnapshot] = await Promise.all([
    loadRequirement(input.requirementId),
    getDoc(doc(db, HR_COLLECTIONS.candidates, input.candidateId)),
  ]);
  if (!requirement || isHrDeleted(requirement as { isDeleted?: boolean })) throw new HrControlError('Requirement not found.');
  if (!candidateSnapshot.exists() || isHrDeleted(candidateSnapshot.data() as { isDeleted?: boolean })) {
    throw new HrControlError('Candidate not found.');
  }
  const candidate = { id: candidateSnapshot.id, ...candidateSnapshot.data() } as Candidate;

  if (!isRecruitingStatus(requirement.status)) {
    throw new HrControlError(
      `Candidates can only be added to a requirement that is open for recruitment. This one is ${requirement.status.toLowerCase().replace(/_/g, ' ')}.`,
    );
  }
  if (candidate.doNotHire) {
    throw new HrControlError(`${candidate.name} is marked do-not-hire: ${candidate.doNotHireReason || 'no reason recorded'}.`);
  }

  const existing = await getDocs(
    query(
      collection(db, HR_COLLECTIONS.applications),
      where('requirementId', '==', input.requirementId),
      where('candidateId', '==', input.candidateId),
    ),
  );
  const liveDuplicate = existing.docs
    .map(entry => entry.data() as CandidateApplication)
    .find(app => PIPELINE_STAGES.includes(app.stage as never));
  if (liveDuplicate) {
    throw new HrControlError(`${candidate.name} is already in this requirement's pipeline at ${liveDuplicate.stage.replace(/_/g, ' ').toLowerCase()}.`);
  }

  const applicationNumber = await allocateHrNumber(acting.organizationId, 'application');
  const ref = await addDoc(collection(db, HR_COLLECTIONS.applications), {
    organizationId: acting.organizationId,
    applicationNumber,
    requirementId: requirement.id,
    requirementNumber: requirement.requirementNumber,
    candidateId: candidate.id,
    candidateName: candidate.name,
    candidateMobile: candidate.mobile || '',
    designation: requirement.designation,
    departmentId: requirement.departmentId,
    projectId: requirement.projectId || '',
    stage: 'NEW' satisfies ApplicationStage,
    stagesReached: ['NEW'],
    stageChangedAt: serverTimestamp(),
    stageChangedBy: acting.userId,
    source: input.source || candidate.source,
    sourceDetail: input.sourceDetail || candidate.sourceDetail || '',
    agencyId: input.agencyId || candidate.agencyId || '',
    recruiterId: input.recruiterId || requirement.primaryRecruiterId || '',
    recruiterName: input.recruiterName || requirement.primaryRecruiterName || '',
    isInternal: Boolean(input.isInternal || candidate.isInternal),
    interviewCount: 0,
    appliedAt: serverTimestamp(),
    ...withCreateAudit(acting),
  });

  await updateDoc(doc(db, HR_COLLECTIONS.candidates, candidate.id), {
    applicationCount: (Number(candidate.applicationCount) || 0) + 1,
    lastApplicationAt: serverTimestamp(),
  });

  await logHrActivity({
    actor: acting,
    entityType: 'application',
    entityId: ref.id,
    requirementId: requirement.id,
    action: 'Candidate added',
    summary: `${candidate.name} added to ${requirement.requirementNumber} from ${input.source || candidate.source}`,
  });

  const recruiterId = input.recruiterId || requirement.primaryRecruiterId;
  if (recruiterId && recruiterId !== acting.userId) {
    const settings = await loadHrSettings(acting.organizationId);
    await notifyHr({
      event: 'candidateAssigned',
      settings,
      organizationId: acting.organizationId,
      recipients: { userIds: [recruiterId] },
      title: `Candidate added: ${candidate.name}`,
      body: `${candidate.name} is in the pipeline for ${requirement.requirementNumber} — ${requirement.designation}.`,
      link: `/hr/requirements/${requirement.id}`,
      itemId: ref.id,
      itemRef: applicationNumber,
    });
  }

  await refreshRequirementCounters(requirement.id);

  // HR Settings › AI & automation, in the background so they never hold up or fail the add:
  //  - analyse new applications: Claude reads the uploaded resume against the requirement
  //    (/api/hr/ai/resume-analysis; a failure is stored on the application by the route);
  //  - send the screening link when an application arrives (/api/hr/screening/auto).
  void loadHrSettings(acting.organizationId)
    .then(settings => {
      if (candidate.resumeFileId && settings.ai.resumeAnalysis && settings.ai.autoAnalyseApplications) {
        void hrApi('/api/hr/ai/resume-analysis', { body: { applicationId: ref.id, trigger: 'auto' } }).catch(() => undefined);
      }
      if (settings.screening.enabled && settings.screening.autoSend) {
        void hrApi('/api/hr/screening/auto', { body: { applicationId: ref.id } }).catch(() => undefined);
      }
    })
    .catch(() => undefined);

  return { id: ref.id, applicationNumber };
}

/** Moves an application between pipeline stages (spec section 22). */
async function moveApplicationStageUnguarded(
  applicationId: string,
  to: ApplicationStage,
  actor: HrActor,
  options: { reason?: string; remarks?: string } = {},
): Promise<void> {
  const acting = requireActor(actor);
  const snapshot = await getDoc(doc(db, HR_COLLECTIONS.applications, applicationId));
  if (!snapshot.exists()) throw new HrControlError('Application not found.');
  const application = { id: snapshot.id, ...snapshot.data() } as CandidateApplication;

  const [selection, offers] = await Promise.all([
    application.selectionProposalId
      ? getDoc(doc(db, HR_COLLECTIONS.selectionProposals, application.selectionProposalId))
      : Promise.resolve(null),
    getDocs(query(collection(db, HR_COLLECTIONS.offers), where('applicationId', '==', applicationId))),
  ]);

  const proposal = selection?.exists() ? (selection.data() as SelectionProposal) : null;
  const offerAccepted = offers.docs.some(entry => (entry.data() as HrOffer).status === 'ACCEPTED');

  const move = evaluateStageMove({
    from: application.stage,
    to,
    compensationApproved:
      proposal?.compensationApprovalStatus === 'APPROVED' || proposal?.compensationApprovalStatus === 'NOT_REQUIRED',
    offerAccepted,
  });
  if (!move.allowed) throw new HrControlError(move.reason);

  const exiting = !PIPELINE_STAGES.includes(to as never);
  await updateDoc(doc(db, HR_COLLECTIONS.applications, applicationId), {
    stage: to,
    previousStage: application.stage,
    stagesReached: Array.from(new Set([...(application.stagesReached || [application.stage]), to])),
    stageChangedAt: serverTimestamp(),
    stageChangedBy: acting.userId,
    ...(exiting
      ? { exitReason: options.reason || '', exitRemarks: options.remarks || '', exitedAt: serverTimestamp() }
      : {}),
    ...withUpdateAudit(acting),
  });

  await logHrActivity({
    actor: acting,
    entityType: 'application',
    entityId: applicationId,
    requirementId: application.requirementId,
    action: 'Stage changed',
    summary: `${application.candidateName}: ${application.stage.replace(/_/g, ' ').toLowerCase()} → ${to.replace(/_/g, ' ').toLowerCase()}`,
    oldValue: { stage: application.stage },
    newValue: { stage: to },
    remarks: options.remarks || options.reason,
  });

  // A candidate leaving the pipeline for the talent pool should be findable there next time.
  if (to === 'TALENT_POOL') {
    await addToTalentPool(
      {
        candidateId: application.candidateId,
        candidateName: application.candidateName,
        category: application.designation || 'General',
        reason: options.reason || 'Not taken forward on this requirement',
        sourceRequirementId: application.requirementId,
      },
      acting,
    ).catch(() => undefined);
  }

  await refreshRequirementCounters(application.requirementId);
}

/** Records an HR screening decision and moves the application accordingly (spec section 23). */
async function recordScreeningUnguarded(
  applicationId: string,
  input: Omit<ScreeningRecord, 'screenedBy' | 'screenedByName' | 'screenedAt'> & { result: ScreeningResult },
  actor: HrActor,
): Promise<{ stage: ApplicationStage }> {
  const acting = requireActor(actor);
  const snapshot = await getDoc(doc(db, HR_COLLECTIONS.applications, applicationId));
  if (!snapshot.exists()) throw new HrControlError('Application not found.');
  const application = { id: snapshot.id, ...snapshot.data() } as CandidateApplication;

  const stage = stageForScreeningResult(input.result);
  await updateDoc(doc(db, HR_COLLECTIONS.applications, applicationId), {
    screening: {
      ...input,
      screenedBy: acting.userId,
      screenedByName: acting.userName,
      screenedAt: serverTimestamp(),
    },
    stage,
    previousStage: application.stage,
    stagesReached: Array.from(new Set([...(application.stagesReached || [application.stage]), 'SCREENING', stage])),
    stageChangedAt: serverTimestamp(),
    stageChangedBy: acting.userId,
    ...withUpdateAudit(acting),
  });

  await logHrActivity({
    actor: acting,
    entityType: 'application',
    entityId: applicationId,
    requirementId: application.requirementId,
    action: 'Screening recorded',
    summary: `${application.candidateName} screened — ${input.result}`,
    newValue: { result: input.result, recommendation: input.recruiterRecommendation },
  });

  await refreshRequirementCounters(application.requirementId);
  return { stage };
}

/* ------------------------------------------------------------------------------------------------
 * Interviews (spec sections 24–26)
 * ---------------------------------------------------------------------------------------------- */

async function scheduleInterviewUnguarded(
  input: {
    applicationId: string;
    round: Interview['round'];
    roundNumber?: number;
    mode: Interview['mode'];
    scheduledAt: string;
    durationMinutes?: number;
    location?: string;
    /** A map link to the venue (Google Maps). */
    locationMapUrl?: string;
    meetingLink?: string;
    interviewerIds: string[];
    interviewerNames?: string[];
    /** Where the candidate sits; defaults to what the mode implies. */
    candidateAttendance?: InterviewAttendance;
    /** Where each panel member sits, by user id — asked on a hybrid interview. */
    panelAttendance?: Record<string, InterviewAttendance>;
    /** What the candidate is emailed; defaults from HR Settings › Interviews. */
    candidateInvite?: CandidateInviteChoice;
    /** Raise an Office Hub meeting for it; defaults to HR Settings › Interviews. */
    addToOfficeHub?: boolean;
  },
  actor: HrActor,
): Promise<{ id: string; interviewNumber: string; officeHubMeetingId: string | null; warnings: string[] }> {
  const acting = requireActor(actor);
  if (!input.interviewerIds?.length) throw new HrControlError('Select at least one interviewer.');
  if (!input.scheduledAt) throw new HrControlError('Pick the interview date and time.');

  const snapshot = await getDoc(doc(db, HR_COLLECTIONS.applications, input.applicationId));
  if (!snapshot.exists()) throw new HrControlError('Application not found.');
  const application = { id: snapshot.id, ...snapshot.data() } as CandidateApplication;

  const requirement = await loadRequirement(application.requirementId);
  if (requirement && !isRecruitingStatus(requirement.status)) {
    throw new HrControlError('Interviews cannot be scheduled against a requirement that is not recruiting.');
  }

  const settings = await loadHrSettings(acting.organizationId);
  // Who sits where, and what the candidate is emailed: the form's answers over HR Settings' defaults.
  const seating = resolveInterviewSeating(input, settings.interviews.officeHub);

  const interviewNumber = await allocateHrNumber(acting.organizationId, 'interview');
  const roundNumber = input.roundNumber || (Number(application.interviewCount) || 0) + 1;

  const ref = await addDoc(collection(db, HR_COLLECTIONS.interviews), {
    organizationId: acting.organizationId,
    interviewNumber,
    requirementId: application.requirementId,
    requirementNumber: application.requirementNumber,
    applicationId: application.id,
    candidateId: application.candidateId,
    candidateName: application.candidateName,
    designation: application.designation || '',
    round: input.round,
    roundNumber,
    mode: input.mode,
    scheduledAt: input.scheduledAt,
    durationMinutes: input.durationMinutes || 45,
    location: input.location || '',
    locationMapUrl: mapUrlOf(input.locationMapUrl),
    meetingLink: input.meetingLink || '',
    interviewerIds: input.interviewerIds,
    interviewerNames: input.interviewerNames || [],
    candidateAttendance: seating.candidateAttendance,
    panelAttendance: seating.panelAttendance,
    candidateInvite: seating.candidateInvite,
    expectedFeedbackCount: input.interviewerIds.length,
    status: 'SCHEDULED',
    ...withCreateAudit(acting),
  });

  // The interview round the candidate has reached is part of the pipeline, so the board moves too.
  const stage: ApplicationStage =
    input.round === 'Final Round' || input.round === 'Director Round' || input.round === 'Management Round'
      ? 'FINAL_INTERVIEW'
      : roundNumber >= 2
        ? 'INTERVIEW_2'
        : 'INTERVIEW_1';

  await updateDoc(doc(db, HR_COLLECTIONS.applications, application.id), {
    interviewCount: roundNumber,
    stage,
    previousStage: application.stage,
    stagesReached: Array.from(new Set([...(application.stagesReached || [application.stage]), stage])),
    stageChangedAt: serverTimestamp(),
    stageChangedBy: acting.userId,
    ...withUpdateAudit(acting),
  });

  await logHrActivity({
    actor: acting,
    entityType: 'interview',
    entityId: ref.id,
    requirementId: application.requirementId,
    action: 'Interview scheduled',
    summary: `${input.round} for ${application.candidateName} on ${input.scheduledAt}`,
    newValue: {
      interviewers: input.interviewerIds,
      mode: input.mode,
      candidateAttendance: seating.candidateAttendance,
      panelAttendance: seating.panelAttendance,
      candidateInvite: seating.candidateInvite,
    },
  });

  /*
   * The interview's Office Hub meeting: in person, online (with a Meet link) or hybrid, the panel as
   * participants and the candidate as a guest. A meeting that cannot be raised is a warning — the
   * interview above is already scheduled and stays so.
   */
  const warnings: string[] = [];
  let officeHubMeetingId: string | null = null;
  if (input.addToOfficeHub ?? settings.interviews.officeHub.enabled) {
    const candidateSnapshot = await getDoc(doc(db, HR_COLLECTIONS.candidates, application.candidateId)).catch(() => null);
    const candidateEmail = candidateSnapshot?.exists() ? (candidateSnapshot.data() as Candidate).email || '' : '';
    const { createInterviewMeeting } = await import('@/lib/hr-interview-meeting');
    const outcome = await createInterviewMeeting(
      {
        id: ref.id,
        interviewNumber,
        candidateName: application.candidateName,
        designation: application.designation || '',
        requirementNumber: application.requirementNumber,
        round: input.round,
        mode: input.mode,
        scheduledAt: input.scheduledAt,
        durationMinutes: input.durationMinutes || 45,
        location: input.location || '',
        locationMapUrl: mapUrlOf(input.locationMapUrl),
        meetingLink: input.meetingLink || '',
        interviewerIds: input.interviewerIds,
        candidateAttendance: seating.candidateAttendance,
        panelAttendance: seating.panelAttendance,
        candidateInvite: seating.candidateInvite,
      },
      settings,
      acting,
      { candidateEmail },
    );
    officeHubMeetingId = outcome.meetingId;
    warnings.push(...outcome.warnings);
    if (outcome.error) warnings.push(`No Office Hub meeting: ${outcome.error}`);
    await updateDoc(doc(db, HR_COLLECTIONS.interviews, ref.id), {
      officeHubMeetingId: outcome.meetingId,
      officeHubError: outcome.error,
      meetingLink: outcome.meetingLink,
      ...withUpdateAudit(acting),
    }).catch(error => warnings.push(`The interview could not be linked to its Office Hub meeting: ${error instanceof Error ? error.message : error}`));
  }

  // The panel hears from Office Hub when it raised the meeting (with the link and the calendar
  // entry); otherwise from HR — those at the office told the venue, those remote the link.
  if (!officeHubMeetingId) {
    const venue = (input.location || '').trim();
    const link = (input.meetingLink || '').trim();
    for (const place of ['office', 'remote'] as const) {
      const userIds = input.interviewerIds.filter(userId => seating.panelAttendance[userId] === place);
      if (!userIds.length) continue;
      const where =
        place === 'remote'
          ? link
            ? `You join remotely: ${link}`
            : 'You join remotely; the link will follow.'
          : venue
            ? `At office: ${venue}${mapUrlOf(input.locationMapUrl) ? ` (map: ${mapUrlOf(input.locationMapUrl)})` : ''}`
            : 'At office.';
      await notifyHr({
        event: 'interviewScheduled',
        settings,
        organizationId: acting.organizationId,
        recipients: { userIds },
        title: `Interview scheduled: ${application.candidateName}`,
        body: `${input.round} on ${input.scheduledAt} for ${application.designation || 'a role'} — ${application.requirementNumber}. ${where}`,
        link: '/hr/interviews/my',
        itemId: ref.id,
        itemRef: interviewNumber,
      });
    }
  }

  await refreshRequirementCounters(application.requirementId);
  return { id: ref.id, interviewNumber, officeHubMeetingId, warnings };
}

async function rescheduleInterviewUnguarded(
  interviewId: string,
  input: { scheduledAt: string; reason: string },
  actor: HrActor,
): Promise<{ warnings: string[] }> {
  const acting = requireActor(actor);
  if (!input.scheduledAt?.trim()) throw new HrControlError('Enter the new interview date and time.');
  if (!input.reason?.trim()) throw new HrControlError('Enter a reason for rescheduling.');
  const snapshot = await getDoc(doc(db, HR_COLLECTIONS.interviews, interviewId));
  if (!snapshot.exists()) throw new HrControlError('Interview not found.');
  const interview = snapshot.data() as Interview;

  await updateDoc(doc(db, HR_COLLECTIONS.interviews, interviewId), {
    scheduledAt: input.scheduledAt,
    rescheduledFromAt: interview.scheduledAt,
    rescheduleReason: input.reason,
    status: 'RESCHEDULED',
    ...withUpdateAudit(acting),
  });

  await logHrActivity({
    actor: acting,
    entityType: 'interview',
    entityId: interviewId,
    requirementId: interview.requirementId,
    action: 'Interview rescheduled',
    summary: `${interview.round} for ${interview.candidateName} moved to ${input.scheduledAt}`,
    remarks: input.reason,
  });

  // Its Office Hub meeting moves too; the panel and the candidate are told the new time.
  const warnings: string[] = [];
  if (interview.officeHubMeetingId) {
    const { rescheduleInterviewMeeting } = await import('@/lib/hr-interview-meeting');
    const outcome = await rescheduleInterviewMeeting(
      interview.officeHubMeetingId,
      { scheduledAt: input.scheduledAt, durationMinutes: interview.durationMinutes, reason: input.reason },
      acting,
    );
    warnings.push(...outcome.warnings);
    if (outcome.error) warnings.push(`The Office Hub meeting was not moved: ${outcome.error}`);
    await updateDoc(doc(db, HR_COLLECTIONS.interviews, interviewId), {
      officeHubError: outcome.error,
      ...(outcome.meetingLink ? { meetingLink: outcome.meetingLink } : {}),
      ...withUpdateAudit(acting),
    }).catch(() => undefined);
  }
  return { warnings };
}

async function cancelInterviewUnguarded(interviewId: string, reason: string, actor: HrActor): Promise<{ warnings: string[] }> {
  const acting = requireActor(actor);
  if (!reason?.trim()) throw new HrControlError('Enter a reason for cancelling.');
  const snapshot = await getDoc(doc(db, HR_COLLECTIONS.interviews, interviewId));
  if (!snapshot.exists()) throw new HrControlError('Interview not found.');
  const interview = snapshot.data() as Interview;

  await updateDoc(doc(db, HR_COLLECTIONS.interviews, interviewId), {
    status: 'CANCELLED',
    cancellationReason: reason,
    ...withUpdateAudit(acting),
  });

  await logHrActivity({
    actor: acting,
    entityType: 'interview',
    entityId: interviewId,
    requirementId: interview.requirementId,
    action: 'Interview cancelled',
    summary: `${interview.round} for ${interview.candidateName} cancelled`,
    remarks: reason,
  });

  // Its Office Hub meeting is cancelled too, and the calendar invitations withdrawn.
  const warnings: string[] = [];
  if (interview.officeHubMeetingId) {
    const { cancelInterviewMeeting } = await import('@/lib/hr-interview-meeting');
    const outcome = await cancelInterviewMeeting(interview.officeHubMeetingId, reason, acting);
    warnings.push(...outcome.warnings);
    if (outcome.error) warnings.push(`The Office Hub meeting was not cancelled: ${outcome.error}`);
  }
  return { warnings };
}

/**
 * Submits an interviewer's feedback (spec sections 25, 26; control rule 63.6).
 *
 * Append-only. A correction is written as a *new* document pointing at what it supersedes, with its
 * own author, timestamp and stated reason, and only when someone with the authority to allow it says
 * so. The original is never overwritten, so a panel's objection cannot be edited away after a
 * selection decision goes the other way.
 */
async function submitInterviewFeedbackUnguarded(
  input: {
    interviewId: string;
    ratings: InterviewRatings;
    recommendation: InterviewRecommendation;
    strengths?: string;
    concerns?: string;
    comments?: string;
    /** Set when correcting an earlier submission; requires authorisation. */
    revisionOf?: string;
    revisionReason?: string;
  },
  actor: HrActor,
  options: { hasRevisePermission?: boolean } = {},
): Promise<{ id: string; score: number }> {
  const acting = requireActor(actor);
  const snapshot = await getDoc(doc(db, HR_COLLECTIONS.interviews, input.interviewId));
  if (!snapshot.exists()) throw new HrControlError('Interview not found.');
  const interview = { id: snapshot.id, ...snapshot.data() } as Interview;
  const settings = await loadHrSettings(acting.organizationId);

  if (!interview.interviewerIds?.includes(acting.userId) && !options.hasRevisePermission) {
    throw new HrControlError('Only a panel member can submit feedback for this interview.');
  }
  if (!input.recommendation) throw new HrControlError('Select your recommendation.');
  if (
    settings.interviews.requireCommentsOnRejection &&
    input.recommendation === 'Not Recommended' &&
    !input.comments?.trim()
  ) {
    throw new HrControlError('Comments are required when you do not recommend a candidate.');
  }

  const existingSnapshot = await getDocs(
    query(
      collection(db, HR_COLLECTIONS.interviewFeedback),
      where('interviewId', '==', input.interviewId),
      where('interviewerId', '==', acting.userId),
    ),
  );
  const existing = existingSnapshot.docs.map(entry => ({ id: entry.id, ...entry.data() }) as InterviewFeedback);
  const live = existing.filter(row => row.submitted && !existing.some(other => other.revisionOf === row.id));

  if (live.length > 0 && !input.revisionOf) {
    const guard = canReviseFeedback({
      submitted: true,
      isAuthor: true,
      hasRevisePermission: Boolean(options.hasRevisePermission),
      allowAuthorRevision: settings.interviews.allowAuthorFeedbackRevision,
    });
    throw new HrControlError(
      guard.allowed
        ? 'You have already submitted feedback. Submit a revision instead of a second evaluation.'
        : guard.reason,
    );
  }

  if (input.revisionOf) {
    const guard = canReviseFeedback({
      submitted: true,
      isAuthor: live.some(row => row.id === input.revisionOf),
      hasRevisePermission: Boolean(options.hasRevisePermission),
      allowAuthorRevision: settings.interviews.allowAuthorFeedbackRevision,
    });
    if (!guard.allowed) throw new HrControlError(guard.reason);
    if (!input.revisionReason?.trim()) throw new HrControlError('State why the feedback is being revised.');
  }

  const score = interviewFeedbackScore(input.ratings);
  const ref = await addDoc(collection(db, HR_COLLECTIONS.interviewFeedback), {
    organizationId: acting.organizationId,
    interviewId: interview.id,
    applicationId: interview.applicationId,
    requirementId: interview.requirementId,
    candidateId: interview.candidateId,
    interviewerId: acting.userId,
    interviewerName: acting.userName,
    ratings: input.ratings,
    score,
    recommendation: input.recommendation,
    strengths: input.strengths || '',
    concerns: input.concerns || '',
    comments: input.comments || '',
    submitted: true,
    submittedAt: serverTimestamp(),
    revisionOf: input.revisionOf || null,
    revisionNumber: input.revisionOf ? (live.length || 0) + 1 : 1,
    revisionReason: input.revisionReason || '',
    revisionAuthorisedBy: input.revisionOf ? acting.userId : '',
    ...withCreateAudit(acting),
  });

  await recomputeInterviewSummary(interview.id);

  await logHrActivity({
    actor: acting,
    entityType: 'feedback',
    entityId: ref.id,
    requirementId: interview.requirementId,
    action: input.revisionOf ? 'Feedback revised' : 'Feedback submitted',
    summary: `${acting.userName} — ${input.recommendation} for ${interview.candidateName} (${score}/5)`,
    remarks: input.revisionReason,
  });

  return { id: ref.id, score };
}

/**
 * Recomputes an interview's panel summary from its feedback.
 *
 * Superseded revisions are dropped first, so a corrected evaluation counts once rather than twice —
 * otherwise a single revision would drag the panel average halfway back to the original score.
 */
export async function recomputeInterviewSummary(interviewId: string): Promise<void> {
  const [interviewSnapshot, feedbackSnapshot] = await Promise.all([
    getDoc(doc(db, HR_COLLECTIONS.interviews, interviewId)),
    getDocs(query(collection(db, HR_COLLECTIONS.interviewFeedback), where('interviewId', '==', interviewId))),
  ]);
  if (!interviewSnapshot.exists()) return;
  const interview = interviewSnapshot.data() as Interview;

  const all = feedbackSnapshot.docs.map(entry => ({ id: entry.id, ...entry.data() }) as InterviewFeedback);
  const superseded = new Set(all.map(row => row.revisionOf).filter(Boolean) as string[]);
  const effective = all.filter(row => !superseded.has(row.id));

  const summary = summarizePanelFeedback(
    effective.map(row => ({ ratings: row.ratings, recommendation: row.recommendation, submitted: row.submitted })),
    interview.expectedFeedbackCount,
  );

  await updateDoc(doc(db, HR_COLLECTIONS.interviews, interviewId), {
    averageScore: summary.averageScore,
    panelRecommendation: summary.panelRecommendation,
    hasDissent: summary.hasDissent,
    status: summary.pendingCount === 0 ? 'COMPLETED' : 'FEEDBACK_PENDING',
    completedAt: summary.pendingCount === 0 ? serverTimestamp() : null,
  });

  await updateDoc(doc(db, HR_COLLECTIONS.applications, interview.applicationId), {
    latestInterviewScore: summary.averageScore,
    panelRecommendation: summary.panelRecommendation,
  });
}

/* ------------------------------------------------------------------------------------------------
 * Selection and compensation approval (spec sections 27, 28)
 * ---------------------------------------------------------------------------------------------- */

/**
 * HR Settings › AI & automation › round plan: the planned interview rounds not yet done for an
 * application, held to the selection rule (src/lib/hr-interview-planning.ts). Stop throws; warn
 * throws unless the caller confirmed it. Returns the rounds passed over, for the record.
 */
async function plannedRoundsPassedOver(application: CandidateApplication, settings: HrSettings, confirmed: boolean): Promise<string[]> {
  const planning = settings.interviews.planning;
  if (!planning.roundPlanEnabled || planning.selectionGate === 'off' || !planning.roundPlan.length) return [];
  const snapshot = await getDocs(query(collection(db, HR_COLLECTIONS.interviews), where('applicationId', '==', application.id))).catch(error => {
    throw new HrControlError(`The planned interview rounds could not be checked: ${error instanceof Error ? error.message : error}`);
  });
  const interviews = snapshot.docs.map(entry => ({ id: entry.id, ...entry.data() }) as Interview);
  const verdict = selectionGateVerdict(planning, roundPlanProgress({ applicationId: application.id, interviews, roundPlan: planning.roundPlan }));
  if (verdict.state === 'stop' || (verdict.state === 'warn' && !confirmed)) {
    throw new HrControlError(verdict.message || 'A planned interview round is not done yet.');
  }
  return verdict.pending;
}

/**
 * Raises a selection proposal (spec section 27).
 *
 * Decides on the spot whether compensation approval is needed, from the grade band and the
 * configured tolerance, and records the variance that made the decision. A proposal inside the band
 * is marked NOT_REQUIRED rather than left blank, so the offer gate has a definite answer instead of
 * an absent one.
 */
async function createSelectionProposalUnguarded(
  input: {
    applicationId: string;
    proposedCtc: number;
    proposedJoiningDate?: string;
    noticePeriodDays?: number;
    relocationRequired?: boolean;
    relocationSupport?: string;
    specialConditions?: string;
    /** Confirmed on the form: proposing with planned interview rounds not done (the round plan's warning). */
    acknowledgedPendingRounds?: boolean;
  },
  actor: HrActor,
): Promise<{ id: string; proposalNumber: string; requiresCompensationApproval: boolean }> {
  const acting = requireActor(actor);
  const snapshot = await getDoc(doc(db, HR_COLLECTIONS.applications, input.applicationId));
  if (!snapshot.exists()) throw new HrControlError('Application not found.');
  const application = { id: snapshot.id, ...snapshot.data() } as CandidateApplication;

  const [requirement, candidateSnapshot, settings] = await Promise.all([
    loadRequirement(application.requirementId),
    getDoc(doc(db, HR_COLLECTIONS.candidates, application.candidateId)),
    loadHrSettings(acting.organizationId),
  ]);
  if (!requirement) throw new HrControlError('Requirement not found.');
  if (!isRecruitingStatus(requirement.status)) {
    throw new HrControlError('This requirement is not open for selection.');
  }
  const candidate = candidateSnapshot.exists() ? (candidateSnapshot.data() as Candidate) : null;
  if (!input.proposedCtc || input.proposedCtc <= 0) throw new HrControlError('Enter the proposed CTC.');
  const roundsPassedOver = await plannedRoundsPassedOver(application, settings, Boolean(input.acknowledgedPendingRounds));

  const band = ctcBandForGrade(settings, requirement.grade);
  const bandMin = requirement.budget?.bandMin ?? band.min;
  const bandMax = requirement.budget?.bandMax ?? band.max;
  const evaluation = evaluateCtcAgainstBand({
    proposedCtc: input.proposedCtc,
    bandMin,
    bandMax,
    tolerancePercent: settings.compensation.tolerancePercent,
  });
  const outsideBand =
    evaluation.requiresApproval || (settings.compensation.requireApprovalForBelowBand && evaluation.severity === 'Below band');
  // Compensation approval switched off (Settings › Approvals): the variance is still recorded and
  // flagged, but the proposal is approved at the proposed figure.
  const requiresApproval = settings.compensation.approvalEnabled !== false && outsideBand;

  // Checked before anything is written, so a chain nobody can approve stops the selection instead
  // of leaving a proposal waiting on an approval that was never raised.
  if (requiresApproval) {
    const stages = settings.compensation.approvalStages || [];
    if (stages.length === 0) {
      throw new HrControlError('No compensation approval chain is set. Add one in HR Settings › Approvals, or switch compensation approval off.');
    }
    const first = nextStageWithApprovers(
      stages,
      0,
      await withRoleDirectory(contextFromSnapshot(approverSnapshotFor(requirement)), stages),
      { what: 'compensation approval', onGap: 'throw' },
    );
    if (!first) {
      throw new HrControlError('Nobody is set to approve compensation. Set an approver in HR Settings › Approvals.');
    }
  }

  const proposalNumber = await allocateHrNumber(acting.organizationId, 'selection');
  const ref = await addDoc(collection(db, HR_COLLECTIONS.selectionProposals), {
    organizationId: acting.organizationId,
    proposalNumber,
    requirementId: requirement.id,
    requirementNumber: requirement.requirementNumber,
    applicationId: application.id,
    candidateId: application.candidateId,
    candidateName: application.candidateName,
    designation: requirement.designation,
    grade: requirement.grade,
    departmentId: requirement.departmentId,
    departmentName: requirement.departmentName,
    projectId: requirement.projectId || '',
    projectName: requirement.projectName || '',
    locationId: requirement.locationId || '',
    location: requirement.location || '',
    reportingToId: requirement.reportingToId || '',
    reportingToName: requirement.reportingToName || '',
    currentCtc: candidate?.currentCtc || 0,
    expectedCtc: candidate?.expectedCtc || 0,
    proposedCtc: roundMoney(input.proposedCtc),
    increasePercent: ctcIncreasePercent(candidate?.currentCtc, input.proposedCtc),
    budgetedCtc: requirement.budget?.expectedCtc || 0,
    bandMin,
    bandMax,
    ctcVariancePercent: evaluation.variancePercent,
    ctcAboveBand: !evaluation.withinBand && evaluation.varianceAmount > 0,
    proposedJoiningDate: input.proposedJoiningDate || '',
    noticePeriodDays: input.noticePeriodDays ?? candidate?.noticePeriodDays ?? 0,
    relocationRequired: Boolean(input.relocationRequired),
    relocationSupport: input.relocationSupport || '',
    specialConditions: input.specialConditions || '',
    interviewScore: application.latestInterviewScore || 0,
    panelRecommendation: application.panelRecommendation || '',
    status: requiresApproval ? 'PENDING_COMPENSATION_APPROVAL' : 'APPROVED',
    compensationApprovalStatus: requiresApproval ? 'PENDING' : 'NOT_REQUIRED',
    approvedCtc: requiresApproval ? 0 : roundMoney(input.proposedCtc),
    approvedAt: requiresApproval ? null : serverTimestamp(),
    ...withCreateAudit(acting),
  });

  await updateDoc(doc(db, HR_COLLECTIONS.applications, application.id), {
    selectionProposalId: ref.id,
    stage: (requiresApproval ? 'COMPENSATION_APPROVAL' : 'SELECTED') satisfies ApplicationStage,
    previousStage: application.stage,
    stagesReached: Array.from(
      new Set([...(application.stagesReached || [application.stage]), 'SELECTED', ...(requiresApproval ? ['COMPENSATION_APPROVAL'] : [])]),
    ),
    stageChangedAt: serverTimestamp(),
    stageChangedBy: acting.userId,
    ...withUpdateAudit(acting),
  });

  if (requiresApproval) {
    await raiseCompensationApproval(ref.id, acting);
  }

  await logHrActivity({
    actor: acting,
    entityType: 'selection',
    entityId: ref.id,
    requirementId: requirement.id,
    action: 'Candidate selected',
    summary: `${application.candidateName} selected at ${ctcText(input.proposedCtc, currentHrCtcBasis())}${
      requiresApproval
        ? ' — compensation approval required'
        : outsideBand
          ? ` — ${evaluation.severity.toLowerCase()}; compensation approval is switched off`
          : ''
    }`,
    newValue: { proposedCtc: input.proposedCtc, variancePercent: evaluation.variancePercent },
    remarks: roundsPassedOver.length
      ? `Selected before the planned interview rounds were done (${roundsPassedOver.join(', ')}); confirmed by ${acting.userName}.`
      : undefined,
  });

  await notifyHr({
    event: 'candidateSelected',
    settings,
    organizationId: acting.organizationId,
    recipients: { userIds: [requirement.primaryRecruiterId, requirement.requestingManagerId, requirement.departmentHodId] },
    title: `Candidate selected: ${application.candidateName}`,
    body: `Selected for ${requirement.designation} on ${requirement.requirementNumber}.${
      requiresApproval ? ' Compensation approval is required before an offer can be released.' : ''
    }`,
    link: '/hr/selection',
    itemId: ref.id,
    itemRef: proposalNumber,
  });

  await refreshRequirementCounters(requirement.id);
  return { id: ref.id, proposalNumber, requiresCompensationApproval: requiresApproval };
}

/** Proposal statuses whose CTC HR may set by hand while compensation approval is switched off. */
export const COMPENSATION_ENTRY_STATUSES: ReadonlyArray<SelectionProposal['status']> = [
  'DRAFT',
  'PENDING_COMPENSATION_APPROVAL',
  'REJECTED',
  'APPROVED',
];

/**
 * Compensation approval switched off (HR Settings › Approvals): HR enters the final annual CTC
 * itself and the candidate is ready for an offer. An approval raised before the switch went off is
 * closed as withdrawn, so a candidate waiting on it is not left stuck in "Compensation approval".
 */
async function enterCompensationUnguarded(
  selectionProposalId: string,
  input: { annualCtc: number; proposedJoiningDate?: string; remarks?: string },
  actor: HrActor,
): Promise<{ aboveBand: boolean; closedApproval: boolean }> {
  const acting = requireActor(actor);
  const proposalRef = doc(db, HR_COLLECTIONS.selectionProposals, selectionProposalId);
  const snapshot = await getDoc(proposalRef);
  if (!snapshot.exists()) throw new HrControlError('Selection proposal not found.');
  const proposal = { id: snapshot.id, ...snapshot.data() } as SelectionProposal;
  if (isHrDeleted(proposal as { isDeleted?: boolean })) throw new HrControlError('This selection proposal has been deleted.');

  const settings = await loadHrSettings(acting.organizationId);
  if (settings.compensation.approvalEnabled !== false) {
    throw new HrControlError(
      'Compensation approval is switched on, so the approvers decide the CTC. Switch it off in HR Settings › Approvals to enter it here.',
    );
  }
  if (proposal.status === 'OFFERED') {
    throw new HrControlError('An offer has already been made on this proposal. Change the CTC on the offer instead.');
  }
  if (!COMPENSATION_ENTRY_STATUSES.includes(proposal.status)) {
    throw new HrControlError(`A ${hrStatusLabel(proposal.status).toLowerCase()} proposal cannot take a CTC.`);
  }

  const annualCtc = roundMoney(input.annualCtc);
  if (!(annualCtc > 0)) throw new HrControlError('Enter the annual CTC.');

  const evaluation = evaluateCtcAgainstBand({
    proposedCtc: annualCtc,
    bandMin: proposal.bandMin,
    bandMax: proposal.bandMax,
    tolerancePercent: settings.compensation.tolerancePercent,
  });

  // Close the approval this proposal was waiting on, if it still is.
  let closedApproval = false;
  if (proposal.compensationApprovalId) {
    const approvalRef = doc(db, HR_COLLECTIONS.compensationApprovals, proposal.compensationApprovalId);
    const approval = await getDoc(approvalRef);
    if (approval.exists() && (approval.data() as CompensationApproval).status === 'PENDING') {
      await updateDoc(approvalRef, {
        status: 'WITHDRAWN' satisfies CompensationApproval['status'],
        pendingApproverIds: [],
        closedReason: 'Compensation approval was switched off; HR entered the CTC.',
        closedBy: acting.userId,
        closedByName: acting.userName,
        closedAt: serverTimestamp(),
        ...withUpdateAudit(acting),
      });
      closedApproval = true;
    }
  }

  const remarks = input.remarks?.trim() || '';
  await updateDoc(proposalRef, {
    proposedCtc: annualCtc,
    increasePercent: ctcIncreasePercent(proposal.currentCtc, annualCtc),
    ctcVariancePercent: evaluation.variancePercent,
    ctcAboveBand: !evaluation.withinBand && evaluation.varianceAmount > 0,
    ...(input.proposedJoiningDate !== undefined ? { proposedJoiningDate: input.proposedJoiningDate } : {}),
    status: 'APPROVED' satisfies SelectionProposal['status'],
    compensationApprovalStatus: 'NOT_REQUIRED' satisfies CompensationApproval['status'],
    approvedCtc: annualCtc,
    approvedAt: serverTimestamp(),
    rejectionReason: '',
    compensationEnteredBy: acting.userId,
    compensationEnteredByName: acting.userName,
    compensationEnteredAt: serverTimestamp(),
    compensationRemarks: remarks,
    ...withUpdateAudit(acting),
  });

  // Out of "Compensation approval" (or back from a rejection) and ready for the offer.
  const applicationRef = doc(db, HR_COLLECTIONS.applications, proposal.applicationId);
  const applicationSnapshot = await getDoc(applicationRef);
  if (applicationSnapshot.exists()) {
    const application = { id: applicationSnapshot.id, ...applicationSnapshot.data() } as CandidateApplication;
    if (application.stage === 'COMPENSATION_APPROVAL') {
      await updateDoc(applicationRef, {
        stage: 'SELECTED' satisfies ApplicationStage,
        previousStage: application.stage,
        stagesReached: Array.from(new Set([...(application.stagesReached || [application.stage]), 'SELECTED'])),
        stageChangedAt: serverTimestamp(),
        stageChangedBy: acting.userId,
        ...withUpdateAudit(acting),
      });
    }
  }

  await logHrActivity({
    actor: acting,
    entityType: 'selection',
    entityId: proposal.id,
    requirementId: proposal.requirementId,
    action: 'CTC entered',
    summary: `${proposal.candidateName}: CTC set at ${ctcText(annualCtc, currentHrCtcBasis())} by HR (compensation approval switched off)${
      closedApproval ? '; the pending approval was withdrawn' : ''
    }${evaluation.withinBand ? '' : ` — ${evaluation.severity.toLowerCase()}`}`,
    oldValue: { proposedCtc: proposal.proposedCtc, approvedCtc: proposal.approvedCtc || 0, status: proposal.status },
    newValue: { approvedCtc: annualCtc, variancePercent: evaluation.variancePercent },
    remarks: remarks || undefined,
  });

  await refreshRequirementCounters(proposal.requirementId);
  return { aboveBand: !evaluation.withinBand && evaluation.varianceAmount > 0, closedApproval };
}

/** Opens the compensation approval chain for a proposal (spec section 28). */
export async function raiseCompensationApproval(
  selectionProposalId: string,
  actor: HrActor,
  context: StageApproverContext = {},
): Promise<string> {
  const acting = requireActor(actor);
  const snapshot = await getDoc(doc(db, HR_COLLECTIONS.selectionProposals, selectionProposalId));
  if (!snapshot.exists()) throw new HrControlError('Selection proposal not found.');
  const proposal = { id: snapshot.id, ...snapshot.data() } as SelectionProposal;
  const [settings, requirement] = await Promise.all([
    loadHrSettings(acting.organizationId),
    loadRequirement(proposal.requirementId),
  ]);

  const stages = settings.compensation.approvalStages || [];
  if (stages.length === 0) {
    throw new HrControlError('No compensation approval chain is set. Add one in HR Settings › Approvals.');
  }

  const approverContext = approverSnapshotFor(
    requirement || {
      departmentId: proposal.departmentId || '',
      projectId: proposal.projectId,
      departmentHodId: undefined,
      projectHeadId: undefined,
      requestingManagerId: '',
    },
  );
  const resolutionContext = await withRoleDirectory(contextFromSnapshot(approverContext, context), stages);
  const first = nextStageWithApprovers(stages, 0, resolutionContext, { what: 'compensation approval', onGap: 'throw' });
  if (!first) {
    throw new HrControlError('Nobody is set to approve compensation. Set an approver in HR Settings › Approvals.');
  }
  const { index: firstIndex, stage, approvers } = first;

  const ref = await addDoc(collection(db, HR_COLLECTIONS.compensationApprovals), {
    organizationId: acting.organizationId,
    requirementId: proposal.requirementId,
    selectionProposalId: proposal.id,
    candidateId: proposal.candidateId,
    candidateName: proposal.candidateName,
    proposedCtc: proposal.proposedCtc,
    budgetedCtc: proposal.budgetedCtc || 0,
    bandMax: proposal.bandMax || 0,
    variancePercent: proposal.ctcVariancePercent || 0,
    stages,
    stageIndex: firstIndex,
    currentStageKey: stage.key,
    currentStageLabel: stageLabel(stage),
    pendingApproverIds: approvers,
    approverContext,
    status: 'PENDING',
    ...withCreateAudit(acting),
  });

  await updateDoc(doc(db, HR_COLLECTIONS.selectionProposals, proposal.id), {
    compensationApprovalId: ref.id,
    compensationApprovalStatus: 'PENDING',
    status: 'PENDING_COMPENSATION_APPROVAL',
    ...withUpdateAudit(acting),
  });

  await logHrActivity({
    actor: acting,
    entityType: 'compensation',
    entityId: ref.id,
    requirementId: proposal.requirementId,
    action: 'Compensation approval raised',
    summary: `${proposal.candidateName} at ${ctcText(proposal.proposedCtc, currentHrCtcBasis())} — ${proposal.ctcVariancePercent || 0}% above band`,
  });

  await notifyHr({
    event: 'compensationApprovalRequired',
    settings,
    organizationId: acting.organizationId,
    recipients: { userIds: approvers },
    title: `Compensation approval: ${proposal.candidateName}`,
    body: `${proposal.designation} at ${ctcText(proposal.proposedCtc, currentHrCtcBasis())}, ${
      proposal.ctcVariancePercent || 0
    }% above the approved band.`,
    link: '/hr/selection',
    itemId: ref.id,
    itemRef: proposal.proposalNumber,
    severity: 'WARNING',
  });

  return ref.id;
}

/** Records a decision on a compensation approval (spec section 28). */
async function actOnCompensationApprovalUnguarded(
  approvalId: string,
  action: 'Approve' | 'Reject',
  actor: HrActor,
  options: { approvedCtc?: number; remarks?: string; context?: StageApproverContext } = {},
): Promise<{ status: CompensationApproval['status']; stageLabel: string }> {
  const acting = requireActor(actor);
  const snapshot = await getDoc(doc(db, HR_COLLECTIONS.compensationApprovals, approvalId));
  if (!snapshot.exists()) throw new HrControlError('Compensation approval not found.');
  const approval = { id: snapshot.id, ...snapshot.data() } as CompensationApproval;

  if (approval.status !== 'PENDING') throw new HrControlError('This compensation approval has already been decided.');
  if (!(approval.pendingApproverIds || []).includes(acting.userId)) {
    throw new HrControlError('This approval is not assigned to you.');
  }
  if (action === 'Reject' && !options.remarks?.trim()) throw new HrControlError('Enter a reason for rejecting.');

  if (action === 'Reject') {
    await updateDoc(doc(db, HR_COLLECTIONS.compensationApprovals, approvalId), {
      status: 'REJECTED',
      pendingApproverIds: [],
      decidedAt: serverTimestamp(),
      decisionRemarks: options.remarks || '',
      ...withUpdateAudit(acting),
    });
    await updateDoc(doc(db, HR_COLLECTIONS.selectionProposals, approval.selectionProposalId), {
      compensationApprovalStatus: 'REJECTED',
      status: 'REJECTED',
      rejectionReason: options.remarks || '',
      ...withUpdateAudit(acting),
    });
    await logHrActivity({
      actor: acting,
      entityType: 'compensation',
      entityId: approvalId,
      requirementId: approval.requirementId,
      action: 'Compensation rejected',
      summary: `Compensation for ${approval.candidateName} rejected at ${approval.currentStageLabel}`,
      remarks: options.remarks,
    });
    return { status: 'REJECTED', stageLabel: '' };
  }

  /*
   * An approver may approve a *lower* figure than proposed — that is a negotiation outcome, not an
   * override — but never a higher one. Letting a stage raise the number would hand whoever sits
   * earliest in the chain an unbounded authority the matrix never granted.
   */
  const approvedCtc = options.approvedCtc !== undefined ? roundMoney(options.approvedCtc) : approval.proposedCtc;
  if (approvedCtc > approval.proposedCtc) {
    throw new HrControlError('The approved CTC cannot exceed the proposed CTC. Ask HR to revise the proposal.');
  }

  const stages = approval.stages || [];
  // Later stages resolve against the same people the first did; approvals raised before the
  // snapshot was stored fall back to the requirement as it is now.
  const snapshotForStages =
    approval.approverContext || approverSnapshotFor(await loadRequirement(approval.requirementId));
  const resolutionContext = await withRoleDirectory(
    contextFromSnapshot(snapshotForStages, options.context || {}),
    stages.slice((approval.stageIndex ?? 0) + 1),
  );
  const next = nextStageWithApprovers(stages, (approval.stageIndex ?? 0) + 1, resolutionContext, {
    what: 'compensation approval',
    onGap: 'throw',
  });

  if (next) {
    const { index: nextIndex, stage, approvers: nextApprovers } = next;
    await updateDoc(doc(db, HR_COLLECTIONS.compensationApprovals, approvalId), {
      stageIndex: nextIndex,
      currentStageKey: stage.key,
      currentStageLabel: stageLabel(stage),
      pendingApproverIds: nextApprovers,
      approvedCtc,
      ...withUpdateAudit(acting),
    });
    await logHrActivity({
      actor: acting,
      entityType: 'compensation',
      entityId: approvalId,
      requirementId: approval.requirementId,
      action: 'Compensation approved at stage',
      summary: `${approval.currentStageLabel} approved ${ctcText(approvedCtc, currentHrCtcBasis())} for ${approval.candidateName}; now with ${stageLabel(stage)}`,
      remarks: options.remarks,
    });
    await notifyHr({
      event: 'compensationApprovalRequired',
      settings: await loadHrSettings(acting.organizationId),
      organizationId: acting.organizationId,
      recipients: { userIds: nextApprovers },
      title: `Compensation approval: ${approval.candidateName}`,
      body: `${approval.currentStageLabel} has cleared ${ctcText(approvedCtc, currentHrCtcBasis())}; it now needs your decision.`,
      link: '/hr/selection',
      itemId: approvalId,
      severity: 'WARNING',
    });
    return { status: 'PENDING', stageLabel: stageLabel(stage) };
  }

  await updateDoc(doc(db, HR_COLLECTIONS.compensationApprovals, approvalId), {
    status: 'APPROVED',
    approvedCtc,
    pendingApproverIds: [],
    decidedAt: serverTimestamp(),
    decisionRemarks: options.remarks || '',
    ...withUpdateAudit(acting),
  });
  await updateDoc(doc(db, HR_COLLECTIONS.selectionProposals, approval.selectionProposalId), {
    compensationApprovalStatus: 'APPROVED',
    status: 'APPROVED',
    approvedCtc,
    approvedAt: serverTimestamp(),
    ...withUpdateAudit(acting),
  });

  await logHrActivity({
    actor: acting,
    entityType: 'compensation',
    entityId: approvalId,
    requirementId: approval.requirementId,
    action: 'Compensation approved',
    summary: `Compensation for ${approval.candidateName} approved at ${ctcText(approvedCtc, currentHrCtcBasis())}`,
    remarks: options.remarks,
  });

  const requirement = await loadRequirement(approval.requirementId);
  await notifyHr({
    event: 'compensationApprovalRequired',
    settings: await loadHrSettings(acting.organizationId),
    organizationId: acting.organizationId,
    recipients: { userIds: [requirement?.primaryRecruiterId], roles: ['HR Manager'] },
    title: `Compensation approved: ${approval.candidateName}`,
    body: `Approved at ${ctcText(approvedCtc, currentHrCtcBasis())}. The offer can now be created.`,
    link: '/hr/offers',
    itemId: approvalId,
  });

  return { status: 'APPROVED', stageLabel: '' };
}

/* ------------------------------------------------------------------------------------------------
 * Offers (spec sections 29, 30)
 * ---------------------------------------------------------------------------------------------- */

/** A URL-safe token for the candidate's offer link (spec section 30). */
function offerPortalToken(): string {
  const bytes = new Uint8Array(24);
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let index = 0; index < bytes.length; index += 1) bytes[index] = Math.floor(Math.random() * 256);
  }
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * Creates an offer for a selected candidate (control rule 63.5).
 *
 * The CTC gate is checked here as well as in the UI: an offer above the approved compensation is the
 * one mistake in this module that costs real money every month for years, and the screen that
 * disables the button is not the thing that can be relied on.
 */
async function createOfferUnguarded(
  input: {
    selectionProposalId: string;
    offeredCtc: number;
    joiningDate: string;
    validUntil?: string;
    probationMonths?: number;
    joiningBonus?: number;
    ctcBreakup?: HrOffer['ctcBreakup'];
    employmentConditions?: string;
    specialConditions?: string;
    templateId?: string;
    letterHtml?: string;
  },
  actor: HrActor,
): Promise<{ id: string; offerNumber: string; status: HrOffer['status'] }> {
  const acting = requireActor(actor);
  const snapshot = await getDoc(doc(db, HR_COLLECTIONS.selectionProposals, input.selectionProposalId));
  if (!snapshot.exists()) throw new HrControlError('Selection proposal not found.');
  const proposal = { id: snapshot.id, ...snapshot.data() } as SelectionProposal;

  const [requirement, candidateSnapshot, settings] = await Promise.all([
    loadRequirement(proposal.requirementId),
    getDoc(doc(db, HR_COLLECTIONS.candidates, proposal.candidateId)),
    loadHrSettings(acting.organizationId),
  ]);
  if (!requirement) throw new HrControlError('Requirement not found.');
  if (isTerminalRequirementStatus(requirement.status)) {
    throw new HrControlError('This requirement is closed; no further offers can be released.');
  }
  const candidate = candidateSnapshot.exists() ? (candidateSnapshot.data() as Candidate) : null;

  const gate = canReleaseOffer({
    proposedCtc: input.offeredCtc,
    approvedCtc: proposal.approvedCtc,
    bandMax: proposal.bandMax,
    compensationApprovalStatus: proposal.compensationApprovalStatus,
    tolerancePercent: settings.compensation.tolerancePercent,
    compensationApprovalEnabled: settings.compensation.approvalEnabled !== false,
    ctcBasis: currentHrCtcBasis(),
  });
  if (!gate.allowed) throw new HrControlError(gate.reason);
  if (!input.joiningDate) throw new HrControlError('Enter the joining date.');

  const validUntil =
    input.validUntil ||
    (() => {
      const date = new Date();
      date.setDate(date.getDate() + (settings.offers.defaultValidityDays || 7));
      return date.toISOString().slice(0, 10);
    })();

  const financialYear = financialYearForHrDate();
  /*
   * Offer approval walks its stages in order, like the other chains. A stage nobody resolves to
   * waits with no named approver, and the offer rules give it to holders of Offers › Approve — the
   * behaviour offers had before stages could name people, so an incomplete chain never blocks one.
   */
  const configuredStages = settings.offers.approvalStages || [];
  const approverContext = approverSnapshotFor(requirement);
  const firstStage = settings.offers.requireOfferApproval
    ? nextStageWithApprovers(
        configuredStages,
        0,
        await withRoleDirectory(contextFromSnapshot(approverContext), configuredStages),
        { what: 'offer approval', onGap: 'open' },
      )
    : null;
  // Approval on but every stage optional and empty: nothing to wait for.
  const requireApproval = Boolean(firstStage) || (settings.offers.requireOfferApproval && configuredStages.length === 0);
  const approvalStages = requireApproval ? configuredStages : [];
  const pendingApproverIds = firstStage?.approvers || [];

  const created = await runTransaction(db, async transaction => {
    const offerNumber = await nextHrNumber(transaction, { organizationId: acting.organizationId, kind: 'offer', financialYear });
    const ref = doc(collection(db, HR_COLLECTIONS.offers));
    transaction.set(ref, {
      organizationId: acting.organizationId,
      offerNumber,
      requirementId: requirement.id,
      requirementNumber: requirement.requirementNumber,
      applicationId: proposal.applicationId,
      candidateId: proposal.candidateId,
      candidateName: proposal.candidateName,
      candidateEmail: candidate?.email || '',
      candidateMobile: candidate?.mobile || '',
      selectionProposalId: proposal.id,
      designation: proposal.designation,
      jobTitle: requirement.jobTitle,
      grade: proposal.grade,
      departmentId: proposal.departmentId || '',
      departmentName: proposal.departmentName || '',
      projectId: proposal.projectId || '',
      projectName: proposal.projectName || '',
      locationId: proposal.locationId || '',
      location: proposal.location || '',
      reportingToId: proposal.reportingToId || '',
      reportingToName: proposal.reportingToName || '',
      employmentType: requirement.employmentType,
      offeredCtc: roundMoney(input.offeredCtc),
      ctcBreakup: input.ctcBreakup || [],
      joiningBonus: roundMoney(input.joiningBonus || 0),
      probationMonths: input.probationMonths ?? 6,
      employmentConditions: input.employmentConditions || '',
      specialConditions: input.specialConditions || proposal.specialConditions || '',
      joiningDate: input.joiningDate,
      validUntil,
      templateId: input.templateId || '',
      letterHtml: input.letterHtml || '',
      status: (requireApproval ? 'PENDING_APPROVAL' : 'APPROVED') satisfies HrOffer['status'],
      approvalStages,
      approvalStageIndex: firstStage?.index ?? 0,
      currentApprovalStage: firstStage?.stage.key ?? null,
      currentApprovalStageLabel: firstStage ? stageLabel(firstStage.stage) : '',
      approverContext,
      pendingApproverIds,
      ...withCreateAudit(acting),
    });
    return { id: ref.id, offerNumber, status: (requireApproval ? 'PENDING_APPROVAL' : 'APPROVED') as HrOffer['status'] };
  });

  await updateDoc(doc(db, HR_COLLECTIONS.selectionProposals, proposal.id), {
    status: 'OFFERED',
    ...withUpdateAudit(acting),
  });
  await updateDoc(doc(db, HR_COLLECTIONS.applications, proposal.applicationId), {
    offerId: created.id,
    ...withUpdateAudit(acting),
  });

  await logHrActivity({
    actor: acting,
    entityType: 'offer',
    entityId: created.id,
    requirementId: requirement.id,
    action: 'Offer created',
    summary: `${created.offerNumber} for ${proposal.candidateName} at ${ctcText(input.offeredCtc, currentHrCtcBasis())}, joining ${input.joiningDate}`,
  });

  if (firstStage && firstStage.approvers.length > 0) {
    await notifyHr({
      event: 'approvalRequested',
      settings,
      organizationId: acting.organizationId,
      recipients: { userIds: firstStage.approvers },
      title: `Offer approval: ${proposal.candidateName}`,
      body: `${created.offerNumber} for ${proposal.designation} at ${ctcText(input.offeredCtc, currentHrCtcBasis())} needs your approval (${stageLabel(firstStage.stage)}).`,
      link: '/hr/offers',
      itemId: created.id,
      itemRef: created.offerNumber,
    });
  }

  return created;
}

/**
 * Approves the offer's current stage; the offer moves to the next stage, or becomes APPROVED after
 * the last one. Being named on the stage is the authority; a stage that names nobody is open to
 * holders of Offers › Approve (the screen and the rules check that permission).
 */
async function approveOfferUnguarded(
  offerId: string,
  actor: HrActor,
  remarks?: string,
  context: StageApproverContext = {},
): Promise<{ status: HrOffer['status']; stageLabel: string }> {
  const acting = requireActor(actor);
  const snapshot = await getDoc(doc(db, HR_COLLECTIONS.offers, offerId));
  if (!snapshot.exists()) throw new HrControlError('Offer not found.');
  const offer = snapshot.data() as HrOffer;
  if (offer.status !== 'PENDING_APPROVAL') throw new HrControlError('This offer is not awaiting approval.');
  if ((offer.pendingApproverIds || []).length > 0 && !offer.pendingApproverIds!.includes(acting.userId)) {
    throw new HrControlError('This offer approval is not assigned to you.');
  }

  const stages = offer.approvalStages || [];
  const fromIndex = (offer.approvalStageIndex ?? 0) + 1;
  const laterStages = stages.slice(fromIndex);
  const next =
    laterStages.length > 0
      ? nextStageWithApprovers(
          stages,
          fromIndex,
          await withRoleDirectory(
            contextFromSnapshot(offer.approverContext || approverSnapshotFor(await loadRequirement(offer.requirementId)), context),
            laterStages,
          ),
          { what: 'offer approval', onGap: 'open' },
        )
      : null;
  const passedLabel = offer.currentApprovalStageLabel || (stages[offer.approvalStageIndex ?? 0] ? stageLabel(stages[offer.approvalStageIndex ?? 0]) : '');

  if (next) {
    await updateDoc(doc(db, HR_COLLECTIONS.offers, offerId), {
      approvalStageIndex: next.index,
      currentApprovalStage: next.stage.key,
      currentApprovalStageLabel: stageLabel(next.stage),
      pendingApproverIds: next.approvers,
      ...withUpdateAudit(acting),
    });
    await logHrActivity({
      actor: acting,
      entityType: 'offer',
      entityId: offerId,
      requirementId: offer.requirementId,
      action: 'Offer approved at stage',
      summary: `${offer.offerNumber}: ${passedLabel || 'stage'} approved; now with ${stageLabel(next.stage)}`,
      remarks,
    });
    if (next.approvers.length > 0) {
      await notifyHr({
        event: 'approvalRequested',
        settings: await loadHrSettings(acting.organizationId),
        organizationId: acting.organizationId,
        recipients: { userIds: next.approvers },
        title: `Offer approval: ${offer.candidateName}`,
        body: `${offer.offerNumber} for ${offer.designation} has reached ${stageLabel(next.stage)} and needs your approval.`,
        link: '/hr/offers',
        itemId: offerId,
        itemRef: offer.offerNumber,
      });
    }
    return { status: 'PENDING_APPROVAL', stageLabel: stageLabel(next.stage) };
  }

  await updateDoc(doc(db, HR_COLLECTIONS.offers, offerId), {
    status: 'APPROVED' satisfies HrOffer['status'],
    approvedBy: acting.userId,
    approvedByName: acting.userName,
    approvedAt: serverTimestamp(),
    pendingApproverIds: [],
    ...withUpdateAudit(acting),
  });

  await logHrActivity({
    actor: acting,
    entityType: 'offer',
    entityId: offerId,
    requirementId: offer.requirementId,
    action: 'Offer approved',
    summary: `${offer.offerNumber} approved for ${offer.candidateName}`,
    remarks,
  });

  const requirement = await loadRequirement(offer.requirementId);
  await notifyHr({
    event: 'offerApproved',
    settings: await loadHrSettings(acting.organizationId),
    organizationId: acting.organizationId,
    recipients: { userIds: [requirement?.primaryRecruiterId], roles: ['HR Manager'] },
    title: `Offer approved: ${offer.candidateName}`,
    body: `${offer.offerNumber} for ${offer.designation} is approved and can be sent.`,
    link: '/hr/offers',
    itemId: offerId,
    itemRef: offer.offerNumber,
  });

  return { status: 'APPROVED', stageLabel: '' };
}

/** Statuses in which an offer's letter may still be changed: once the candidate has it, it is fixed. */
export const OFFER_LETTER_EDITABLE_STATUSES: HrOffer['status'][] = ['DRAFT', 'PENDING_APPROVAL', 'APPROVED'];

/**
 * Saves an offer's letter. A blank reference number is allocated from the offer-letter series of the
 * letter's financial year — `{org}__offerLetter__{fy}`, starting at the template's start number, so a
 * series kept by hand can carry on — in the same transaction as the save, so two letters saved at
 * once cannot share a number.
 */
async function saveOfferLetterUnguarded(
  offerId: string,
  edition: OfferLetterEdition,
  actor: HrActor,
  options: { companyShort: string },
): Promise<{ referenceNo: string }> {
  const acting = requireActor(actor);
  const clean = sanitizeOfferLetterEdition(edition);
  if (!clean) throw new HrControlError('Nothing to save.');
  if (!clean.letterDate) clean.letterDate = todayLetterDate();
  const offerRef = doc(db, HR_COLLECTIONS.offers, offerId);

  const result = await runTransaction(db, async transaction => {
    const offerSnapshot = await transaction.get(offerRef);
    if (!offerSnapshot.exists()) throw new HrControlError('Offer not found.');
    const offer = offerSnapshot.data() as HrOffer;
    if (!OFFER_LETTER_EDITABLE_STATUSES.includes(offer.status)) {
      throw new HrControlError('This offer has gone to the candidate; its letter can no longer be changed.');
    }

    let reference = clean.referenceNo.trim();
    let counter: { ref: ReturnType<typeof doc>; next: number; financialYear: string } | null = null;
    if (!reference) {
      const financialYear = letterFinancialYear(clean.letterDate);
      const counterRef = doc(db, HR_COLLECTIONS.counters, `${acting.organizationId}__offerLetter__${financialYear}`);
      const stored = await transaction.get(counterRef);
      const sequence = Math.max(Number(stored.data()?.nextSequence) || 1, clean.template.referenceStartAt || 1);
      reference = formatLetterReference(clean.template.referenceFormat, {
        companyShort: options.companyShort,
        financialYear,
        sequence,
        offerNumber: offer.offerNumber,
      });
      counter = { ref: counterRef, next: sequence + 1, financialYear };
    }

    if (counter) {
      transaction.set(
        counter.ref,
        {
          organizationId: acting.organizationId,
          kind: 'offerLetter',
          financialYear: counter.financialYear,
          nextSequence: counter.next,
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );
    }
    // The letter's joining date is the offer's: one date, so the joining screen plans for the day
    // the letter names.
    const joiningDate = /^\d{4}-\d{2}-\d{2}$/.test(clean.joiningDate) ? clean.joiningDate : offer.joiningDate || '';
    transaction.update(offerRef, {
      letter: {
        ...clean,
        joiningDate,
        referenceNo: reference,
        savedAt: serverTimestamp(),
        savedBy: acting.userId,
        savedByName: acting.userName,
      },
      ...(joiningDate && joiningDate !== offer.joiningDate ? { joiningDate } : {}),
      ...withUpdateAudit(acting),
    });
    return { reference, movedFrom: joiningDate && joiningDate !== offer.joiningDate ? offer.joiningDate || '' : null, joiningDate };
  });

  await logHrActivity({
    actor: acting,
    entityType: 'offer',
    entityId: offerId,
    action: 'Offer letter saved',
    summary: `Offer letter ${result.reference} saved${
      result.movedFrom !== null ? `; joining date set to ${result.joiningDate}` : ''
    }`,
    ...(result.movedFrom !== null ? { oldValue: { joiningDate: result.movedFrom }, newValue: { joiningDate: result.joiningDate } } : {}),
  });

  return { referenceNo: result.reference };
}

/** Joining statuses whose appointment letter can no longer be saved (shared with the email route). */
export { APPOINTMENT_LETTER_CLOSED_STATUSES };

/**
 * Saves a joining's appointment letter (HR Settings › Appointment letter is its template). The first
 * save gives it the next number of its own series, apart from the offer letters'. It stays editable
 * after joining — the letter is usually issued on the day — unless the candidate never joined.
 */
async function saveAppointmentLetterUnguarded(
  joiningId: string,
  edition: OfferLetterEdition,
  actor: HrActor,
  options: { companyShort: string },
): Promise<{ referenceNo: string }> {
  const acting = requireActor(actor);
  const clean = sanitizeOfferLetterEdition(edition, DEFAULT_APPOINTMENT_LETTER_TEMPLATE);
  if (!clean) throw new HrControlError('Nothing to save.');
  if (!clean.letterDate) clean.letterDate = todayLetterDate();
  const joiningRef = doc(db, HR_COLLECTIONS.joiningRecords, joiningId);

  const referenceNo = await runTransaction(db, async transaction => {
    const snapshot = await transaction.get(joiningRef);
    if (!snapshot.exists()) throw new HrControlError('Joining record not found.');
    const joining = snapshot.data() as JoiningRecord;
    if (isHrDeleted(joining as { isDeleted?: boolean })) throw new HrControlError('This joining record has been deleted.');
    if (APPOINTMENT_LETTER_CLOSED_STATUSES.includes(joining.status)) {
      throw new HrControlError(`The candidate is marked ${hrStatusLabel(joining.status).toLowerCase()}; no appointment letter can be issued.`);
    }

    let reference = clean.referenceNo.trim();
    if (!reference) {
      const financialYear = letterFinancialYear(clean.letterDate);
      const counterRef = doc(db, HR_COLLECTIONS.counters, `${acting.organizationId}__appointmentLetter__${financialYear}`);
      const stored = await transaction.get(counterRef);
      const sequence = Math.max(Number(stored.data()?.nextSequence) || 1, clean.template.referenceStartAt || 1);
      reference = formatLetterReference(clean.template.referenceFormat, {
        companyShort: options.companyShort,
        financialYear,
        sequence,
        offerNumber: joining.joiningNumber,
      });
      transaction.set(
        counterRef,
        {
          organizationId: acting.organizationId,
          kind: 'appointmentLetter',
          financialYear,
          nextSequence: sequence + 1,
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );
    }

    transaction.update(joiningRef, {
      appointmentLetter: { ...clean, referenceNo: reference, savedAt: serverTimestamp(), savedBy: acting.userId, savedByName: acting.userName },
      ...withUpdateAudit(acting),
    });
    return reference;
  });

  await logHrActivity({
    actor: acting,
    entityType: 'joining',
    entityId: joiningId,
    action: 'Appointment letter saved',
    summary: `Appointment letter ${referenceNo} saved`,
  });

  return { referenceNo };
}

/**
 * Releases the offer to the candidate and moves the pipeline to OFFERED.
 *
 * Mints the portal token here rather than at creation, so a draft offer that is revised or abandoned
 * never leaves a live acceptance link behind it (spec section 30).
 */
async function sendOfferUnguarded(
  offerId: string,
  actor: HrActor,
  /** `companyShort` (Settings › Company Profile) numbers a letter that was never saved. */
  options: { toEmail?: string; letterUrl?: string; companyShort?: string } = {},
): Promise<{ portalToken: string }> {
  const acting = requireActor(actor);
  const snapshot = await getDoc(doc(db, HR_COLLECTIONS.offers, offerId));
  if (!snapshot.exists()) throw new HrControlError('Offer not found.');
  const offer = { id: snapshot.id, ...snapshot.data() } as HrOffer;
  if (offer.status !== 'APPROVED') throw new HrControlError('Only an approved offer can be sent.');

  const settings = await loadHrSettings(acting.organizationId);

  // The letter the candidate receives is fixed at sending: an offer sent without HR opening its
  // letter gets the template's letter now, numbered, so the portal never shows an unnumbered draft.
  if (!offer.letter) {
    const candidateSnapshot = await getDoc(doc(db, HR_COLLECTIONS.candidates, offer.candidateId));
    const candidate = candidateSnapshot.exists() ? (candidateSnapshot.data() as Candidate) : null;
    await saveOfferLetter(
      offerId,
      defaultOfferLetterEdition(settings.offers.letter, offer, candidate, todayLetterDate()),
      acting,
      { companyShort: options.companyShort || '' },
    );
  }

  const token = offerPortalToken();
  const expires = new Date();
  expires.setDate(expires.getDate() + (settings.offers.portalTokenValidityDays || 15));

  await updateDoc(doc(db, HR_COLLECTIONS.offers, offerId), {
    status: 'SENT' satisfies HrOffer['status'],
    sentAt: serverTimestamp(),
    sentToEmail: options.toEmail || offer.candidateEmail || '',
    letterUrl: options.letterUrl || offer.letterUrl || '',
    portalToken: token,
    portalTokenExpiresAt: expires,
    ...withUpdateAudit(acting),
  });

  await updateDoc(doc(db, HR_COLLECTIONS.applications, offer.applicationId), {
    stage: 'OFFERED' satisfies ApplicationStage,
    stageChangedAt: serverTimestamp(),
    stageChangedBy: acting.userId,
    ...withUpdateAudit(acting),
  });

  await logHrActivity({
    actor: acting,
    entityType: 'offer',
    entityId: offerId,
    requirementId: offer.requirementId,
    action: 'Offer sent',
    summary: `${offer.offerNumber} sent to ${offer.candidateName}`,
  });

  await refreshRequirementCounters(offer.requirementId);
  return { portalToken: token };
}

/**
 * Records the candidate's acceptance (spec sections 30, 31).
 *
 * Acceptance is what creates the pre-joining checklist and the joining record, in one call, because
 * an accepted offer with no checklist behind it is how a candidate arrives on their first day with
 * nothing collected. The joining record is the thing that will later create the employee (§35).
 */
async function acceptOfferUnguarded(
  offerId: string,
  input: { declaration?: string; signedOfferUrl?: string; acceptanceIp?: string; joiningDate?: string },
  actor: HrActor,
): Promise<{ joiningRecordId: string; documentsCreated: number; documentLink: { emailedTo: string | null; error: string | null } | null }> {
  const acting = requireActor(actor);
  const snapshot = await getDoc(doc(db, HR_COLLECTIONS.offers, offerId));
  if (!snapshot.exists()) throw new HrControlError('Offer not found.');
  const offer = { id: snapshot.id, ...snapshot.data() } as HrOffer;

  if (!LIVE_OFFER_STATUSES.includes(offer.status)) {
    throw new HrControlError(`An offer in ${offer.status.toLowerCase().replace(/_/g, ' ')} cannot be accepted.`);
  }
  if (offer.status === 'ACCEPTED') throw new HrControlError('This offer has already been accepted.');

  const settings = await loadHrSettings(acting.organizationId);
  if (settings.offers.requireSignedCopy && !input.signedOfferUrl) {
    throw new HrControlError('A signed copy of the offer is required.');
  }

  const joiningDate = input.joiningDate || offer.joiningDate;
  const financialYear = financialYearForHrDate();

  const joiningRecordId = await runTransaction(db, async transaction => {
    const joiningNumber = await nextHrNumber(transaction, { organizationId: acting.organizationId, kind: 'joining', financialYear });
    const ref = doc(collection(db, HR_COLLECTIONS.joiningRecords));
    transaction.set(ref, {
      organizationId: acting.organizationId,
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
      plannedJoiningDate: joiningDate,
      status: 'DOCUMENTS_PENDING' satisfies JoiningRecord['status'],
      documentsReady: false,
      documentCompletionPercent: 0,
      remindersSent: [],
      onboarding: {},
      ...withCreateAudit(acting),
    });
    return ref.id;
  });

  await updateDoc(doc(db, HR_COLLECTIONS.offers, offerId), {
    status: 'ACCEPTED' satisfies HrOffer['status'],
    respondedAt: serverTimestamp(),
    acceptanceDeclaration: input.declaration || '',
    acceptanceIp: input.acceptanceIp || '',
    signedOfferUrl: input.signedOfferUrl || '',
    joiningDate,
    // The link has done its job; leaving it live is an open door to the offer record.
    portalToken: '',
    ...withUpdateAudit(acting),
  });

  await updateDoc(doc(db, HR_COLLECTIONS.applications, offer.applicationId), {
    stage: 'OFFER_ACCEPTED' satisfies ApplicationStage,
    stageChangedAt: serverTimestamp(),
    stageChangedBy: acting.userId,
    joiningRecordId,
    ...withUpdateAudit(acting),
  });

  const documentsCreated = await generatePreJoiningChecklist(
    { offerId: offer.id, joiningRecordId, employmentType: offer.employmentType },
    acting,
  );

  await logHrActivity({
    actor: acting,
    entityType: 'offer',
    entityId: offerId,
    requirementId: offer.requirementId,
    action: 'Offer accepted',
    summary: `${offer.candidateName} accepted ${offer.offerNumber}; joining ${joiningDate}`,
  });

  const requirement = await loadRequirement(offer.requirementId);
  await notifyHr({
    event: 'offerAccepted',
    settings,
    organizationId: acting.organizationId,
    recipients: {
      userIds: [requirement?.primaryRecruiterId, requirement?.requestingManagerId],
      roles: ['HR Manager'],
    },
    title: `Offer accepted: ${offer.candidateName}`,
    body: `Joining ${joiningDate} as ${offer.designation}. ${documentsCreated} pre-joining documents are now due.`,
    link: '/hr/pre-joining',
    itemId: offerId,
    itemRef: offer.offerNumber,
  });

  await refreshRequirementCounters(offer.requirementId);

  // HR Settings › Documents › "Email the link when the candidate accepts the offer". Best effort:
  // the acceptance is recorded whatever happens to the email.
  let documentLink: { emailedTo: string | null; error: string | null } | null = null;
  const portalSettings = documentPortalSettingsOf(settings);
  if (portalSettings.enabled && portalSettings.autoSendOnOfferAccepted) {
    try {
      const { emailDocumentLink } = await import('@/lib/hr-document-portal-client');
      const outcome = await emailDocumentLink({ candidateId: offer.candidateId });
      documentLink = outcome.ok ? { emailedTo: outcome.to, error: null } : { emailedTo: null, error: outcome.error };
    } catch (error) {
      documentLink = { emailedTo: null, error: error instanceof Error ? error.message : 'The upload link could not be emailed.' };
    }
    await logHrActivity({
      actor: acting,
      entityType: 'candidate',
      entityId: offer.candidateId,
      requirementId: offer.requirementId,
      action: documentLink.emailedTo ? 'Document upload link emailed' : 'Document upload link not emailed',
      summary: documentLink.emailedTo
        ? `${offer.candidateName}'s upload link emailed to ${documentLink.emailedTo} on acceptance`
        : `${offer.candidateName}'s upload link was not emailed on acceptance`,
      remarks: documentLink.error || undefined,
    }).catch(() => undefined);
  }

  return { joiningRecordId, documentsCreated, documentLink };
}

async function rejectOfferUnguarded(offerId: string, reason: string, actor: HrActor): Promise<void> {
  const acting = requireActor(actor);
  if (!reason?.trim()) throw new HrControlError('Enter the reason the offer was declined.');
  const snapshot = await getDoc(doc(db, HR_COLLECTIONS.offers, offerId));
  if (!snapshot.exists()) throw new HrControlError('Offer not found.');
  const offer = { id: snapshot.id, ...snapshot.data() } as HrOffer;

  await updateDoc(doc(db, HR_COLLECTIONS.offers, offerId), {
    status: 'REJECTED' satisfies HrOffer['status'],
    respondedAt: serverTimestamp(),
    rejectionReason: reason,
    portalToken: '',
    ...withUpdateAudit(acting),
  });

  await updateDoc(doc(db, HR_COLLECTIONS.applications, offer.applicationId), {
    stage: 'OFFER_REJECTED' satisfies ApplicationStage,
    stageChangedAt: serverTimestamp(),
    stageChangedBy: acting.userId,
    exitReason: 'Offer declined',
    exitRemarks: reason,
    exitedAt: serverTimestamp(),
    ...withUpdateAudit(acting),
  });

  await logHrActivity({
    actor: acting,
    entityType: 'offer',
    entityId: offerId,
    requirementId: offer.requirementId,
    action: 'Offer rejected',
    summary: `${offer.candidateName} declined ${offer.offerNumber}`,
    remarks: reason,
  });

  const requirement = await loadRequirement(offer.requirementId);
  await notifyHr({
    event: 'offerRejected',
    settings: await loadHrSettings(acting.organizationId),
    organizationId: acting.organizationId,
    recipients: {
      userIds: [requirement?.primaryRecruiterId, requirement?.requestingManagerId],
      roles: ['HR Manager', 'HR Head'],
    },
    title: `Offer declined: ${offer.candidateName}`,
    body: `${offer.offerNumber} for ${offer.designation} was declined. Reason: ${reason}`,
    link: `/hr/requirements/${offer.requirementId}`,
    itemId: offerId,
    itemRef: offer.offerNumber,
    severity: 'WARNING',
  });

  await refreshRequirementCounters(offer.requirementId);
}

async function withdrawOfferUnguarded(offerId: string, reason: string, actor: HrActor): Promise<void> {
  const acting = requireActor(actor);
  if (!reason?.trim()) throw new HrControlError('Enter the reason for withdrawing the offer.');
  const snapshot = await getDoc(doc(db, HR_COLLECTIONS.offers, offerId));
  if (!snapshot.exists()) throw new HrControlError('Offer not found.');
  const offer = { id: snapshot.id, ...snapshot.data() } as HrOffer;
  if (offer.status === 'ACCEPTED') {
    throw new HrControlError('An accepted offer cannot be withdrawn here. Cancel the joining instead.');
  }

  await updateDoc(doc(db, HR_COLLECTIONS.offers, offerId), {
    status: 'WITHDRAWN' satisfies HrOffer['status'],
    withdrawalReason: reason,
    portalToken: '',
    ...withUpdateAudit(acting),
  });

  await logHrActivity({
    actor: acting,
    entityType: 'offer',
    entityId: offerId,
    requirementId: offer.requirementId,
    action: 'Offer withdrawn',
    summary: `${offer.offerNumber} withdrawn`,
    remarks: reason,
  });

  await refreshRequirementCounters(offer.requirementId);
}

/* ------------------------------------------------------------------------------------------------
 * Pre-joining (spec sections 31–33)
 * ---------------------------------------------------------------------------------------------- */

/**
 * Creates the checklist for an accepted offer (spec section 31), from HR Settings › Documents: each
 * document with its level, note and file counts (`checklistEntryOf`).
 *
 * A candidate may already have documents — asked for before the offer on their documents page, or
 * uploaded through their link. Those are not asked for twice: a checklist entry whose name the
 * candidate already has is skipped, and the existing rows are adopted into this joining (given its
 * offer and joining record) so its readiness counts them. Returns how many rows were created.
 */
export async function generatePreJoiningChecklist(
  input: { offerId: string; joiningRecordId: string; employmentType?: HrOffer['employmentType'] },
  actor: HrActor,
): Promise<number> {
  const acting = requireActor(actor);
  const [offerSnapshot, settings] = await Promise.all([
    getDoc(doc(db, HR_COLLECTIONS.offers, input.offerId)),
    loadHrSettings(acting.organizationId),
  ]);
  if (!offerSnapshot.exists()) throw new HrControlError('Offer not found.');
  const offer = { id: offerSnapshot.id, ...offerSnapshot.data() } as HrOffer;

  const existingSnapshot = await getDocs(
    query(
      collection(db, HR_COLLECTIONS.preJoining),
      where('organizationId', '==', acting.organizationId),
      where('candidateId', '==', offer.candidateId),
    ),
  ).catch(() => null);
  const existing = (existingSnapshot?.docs || [])
    .map(entry => ({ id: entry.id, ...entry.data() }) as PreJoiningDocument & { isDeleted?: boolean })
    .filter(row => row.isDeleted !== true);
  const alreadyAsked = new Set(existing.map(row => (row.documentType || '').trim().toLowerCase()));

  const employmentType = input.employmentType || offer.employmentType;
  const applicable = (settings.documents.checklist || [])
    .map(checklistEntryOf)
    .filter(item => item.documentType.trim())
    .filter(item => !item.appliesTo.length || item.appliesTo.includes(employmentType))
    .filter(item => !alreadyAsked.has(item.documentType.trim().toLowerCase()));

  if (applicable.length > 0) {
    const batch = writeBatch(db);
    applicable.forEach((item, index) => {
      batch.set(doc(collection(db, HR_COLLECTIONS.preJoining)), {
        organizationId: acting.organizationId,
        requirementId: offer.requirementId,
        applicationId: offer.applicationId,
        candidateId: offer.candidateId,
        offerId: offer.id,
        joiningRecordId: input.joiningRecordId,
        documentType: item.documentType.trim(),
        mandatory: item.mandatory,
        level: item.level,
        ...(item.note.trim() ? { note: item.note.trim() } : {}),
        minFiles: item.minFiles,
        maxFiles: item.maxFiles,
        addedBy: 'checklist',
        addedByName: acting.userName,
        order: index,
        status: 'PENDING' satisfies DocumentVerificationStatus,
        ...withCreateAudit(acting),
      });
    });
    await batch.commit();
  }

  // Link the candidate's earlier rows (asked for before the offer) to this joining. On the server:
  // the preJoining rule keeps offerId and joiningRecordId fixed on a browser write. Best effort —
  // the acceptance stands either way, and the rows stay on the candidate's documents page.
  const orphans = existing.filter(row => !row.offerId || !row.joiningRecordId);
  if (orphans.length > 0) {
    try {
      const user = auth.currentUser;
      const response = user
        ? await fetch('/api/hr/documents/adopt', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await user.getIdToken()}` },
            body: JSON.stringify({ offerId: offer.id, joiningRecordId: input.joiningRecordId }),
          })
        : null;
      if (!response?.ok) console.warn(`[hr] Earlier document rows could not be linked to joining ${input.joiningRecordId}.`);
    } catch (error) {
      console.warn('[hr] Earlier document rows could not be linked to the joining', error);
    }
  }

  return applicable.length;
}

async function recordDocumentUploadUnguarded(
  documentId: string,
  input: { fileUrl: string; fileName?: string },
  actor: HrActor,
): Promise<void> {
  const acting = requireActor(actor);
  if (!input.fileUrl) throw new HrControlError('Upload the document first.');
  const snapshot = await getDoc(doc(db, HR_COLLECTIONS.preJoining, documentId));
  if (!snapshot.exists()) throw new HrControlError('Checklist item not found.');
  const item = snapshot.data() as PreJoiningDocument;

  await updateDoc(doc(db, HR_COLLECTIONS.preJoining, documentId), {
    status: 'UPLOADED' satisfies DocumentVerificationStatus,
    fileUrl: input.fileUrl,
    fileName: input.fileName || '',
    uploadedAt: serverTimestamp(),
    uploadedBy: acting.userId,
    verificationRemarks: '',
    ...withUpdateAudit(acting),
  });

  if (item.joiningRecordId) await refreshJoiningDocumentState(item.joiningRecordId);
}

/** Verifies, rejects or waives a checklist item (spec section 32). */
async function verifyDocumentUnguarded(
  documentId: string,
  input: { status: Extract<DocumentVerificationStatus, 'VERIFIED' | 'REJECTED' | 'REUPLOAD_REQUIRED' | 'WAIVED' | 'UNDER_VERIFICATION'>; remarks?: string },
  actor: HrActor,
): Promise<void> {
  const acting = requireActor(actor);
  const snapshot = await getDoc(doc(db, HR_COLLECTIONS.preJoining, documentId));
  if (!snapshot.exists()) throw new HrControlError('Checklist item not found.');
  const item = snapshot.data() as PreJoiningDocument;

  const needsRemarks: DocumentVerificationStatus[] = ['REJECTED', 'REUPLOAD_REQUIRED', 'WAIVED'];
  if (needsRemarks.includes(input.status) && !input.remarks?.trim()) {
    throw new HrControlError('Enter a remark explaining this decision.');
  }

  await updateDoc(doc(db, HR_COLLECTIONS.preJoining, documentId), {
    status: input.status,
    verifiedBy: acting.userId,
    verifiedByName: acting.userName,
    verifiedAt: serverTimestamp(),
    verificationRemarks: input.remarks || '',
    ...(input.status === 'WAIVED' ? { waiverReason: input.remarks || '' } : {}),
    ...withUpdateAudit(acting),
  });

  if (item.joiningRecordId) await refreshJoiningDocumentState(item.joiningRecordId);

  await logHrActivity({
    actor: acting,
    entityType: 'preJoining',
    entityId: documentId,
    requirementId: item.requirementId,
    action: `Document ${input.status.toLowerCase().replace(/_/g, ' ')}`,
    summary: `${item.documentType} — ${input.status.toLowerCase().replace(/_/g, ' ')}`,
    remarks: input.remarks,
  });
}

/** Recomputes a joining record's document readiness from its checklist. */
export async function refreshJoiningDocumentState(joiningRecordId: string): Promise<void> {
  const [joiningSnapshot, documentSnapshot] = await Promise.all([
    getDoc(doc(db, HR_COLLECTIONS.joiningRecords, joiningRecordId)),
    getDocs(query(collection(db, HR_COLLECTIONS.preJoining), where('joiningRecordId', '==', joiningRecordId))),
  ]);
  if (!joiningSnapshot.exists()) return;
  const joining = joiningSnapshot.data() as JoiningRecord;

  // Removed rows do not count, and the level decides what is required (priority and mandatory) —
  // the same as refreshJoiningDocumentStateAdmin, which runs after a candidate's upload.
  const summary = summarizeDocumentChecklist(
    documentSnapshot.docs
      .map(entry => entry.data() as PreJoiningDocument & { isDeleted?: boolean })
      .filter(data => data.isDeleted !== true)
      .map(data => ({ status: data.status, mandatory: isRequiredLevel(documentLevelOf(data)) })),
  );

  // Only the pre-joining statuses move on document progress; a joined or cancelled record stays put.
  const movableStatuses: JoiningRecord['status'][] = ['DOCUMENTS_PENDING', 'CONFIRMATION_PENDING', 'CONFIRMED'];
  const status: JoiningRecord['status'] = !movableStatuses.includes(joining.status)
    ? joining.status
    : summary.readyForJoining
      ? joining.status === 'CONFIRMED'
        ? 'CONFIRMED'
        : 'CONFIRMATION_PENDING'
      : 'DOCUMENTS_PENDING';

  await updateDoc(doc(db, HR_COLLECTIONS.joiningRecords, joiningRecordId), {
    documentsReady: summary.readyForJoining,
    documentCompletionPercent: summary.completionPercent,
    status,
  });
}

/* ------------------------------------------------------------------------------------------------
 * Joining and employee creation (spec sections 34–37)
 * ---------------------------------------------------------------------------------------------- */

/**
 * Confirms a joining and creates the employee record (spec sections 35, 36).
 *
 * This is the module's most consequential write, so it is the most conservative. In one transaction
 * it allocates the employee code, writes the employee, marks the joining JOINED and increments the
 * requirement's joined count — because a candidate who became an employee while the requirement kept
 * showing a vacancy, or an employee code allocated twice, are both corruptions no report can undo.
 *
 * Control rule 63.7: exactly one candidate becomes exactly one employee here, which is what keeps
 * headcount and the employee master from drifting apart.
 */
async function confirmJoiningUnguarded(
  joiningRecordId: string,
  input: {
    actualJoiningDate: string;
    employeeCode?: string;
    /** Anything the candidate master could not supply — bank, PAN, UAN, address. */
    employeeExtras?: Record<string, unknown>;
  },
  actor: HrActor,
): Promise<{ employeeId: string; employeeCode: string }> {
  const acting = requireActor(actor);
  const [joiningSnapshot, settings] = await Promise.all([
    getDoc(doc(db, HR_COLLECTIONS.joiningRecords, joiningRecordId)),
    loadHrSettings(acting.organizationId),
  ]);
  if (!joiningSnapshot.exists()) throw new HrControlError('Joining record not found.');
  const joining = { id: joiningSnapshot.id, ...joiningSnapshot.data() } as JoiningRecord;

  if (joining.status === 'JOINED') throw new HrControlError('This candidate has already been marked joined.');
  if (['NOT_JOINED', 'OFFER_CANCELLED'].includes(joining.status)) {
    throw new HrControlError('This joining was cancelled and cannot be confirmed.');
  }
  if (!input.actualJoiningDate) throw new HrControlError('Enter the actual joining date.');

  if (settings.documents.blockJoiningOnPendingDocuments && !joining.documentsReady) {
    throw new HrControlError('Mandatory pre-joining documents are still outstanding.');
  }

  const [candidateSnapshot, requirement] = await Promise.all([
    getDoc(doc(db, HR_COLLECTIONS.candidates, joining.candidateId)),
    loadRequirement(joining.requirementId),
  ]);
  const candidate = candidateSnapshot.exists() ? (candidateSnapshot.data() as Candidate) : null;
  if (!requirement) throw new HrControlError('Requirement not found.');

  const result = await runTransaction(db, async transaction => {
    // Reads first: Firestore requires every read in a transaction to precede every write.
    const requirementRef = doc(db, HR_COLLECTIONS.requirements, joining.requirementId);
    const requirementDoc = await transaction.get(requirementRef);
    if (!requirementDoc.exists()) throw new HrControlError('Requirement not found.');

    const employeeCode =
      input.employeeCode?.trim() ||
      (await nextEmployeeCode(transaction, acting.organizationId, {
        prefix: settings.general.employeeCodePrefix,
        start: settings.general.employeeCodeStart,
        width: settings.general.employeeCodeWidth,
      }));

    const employeeRef = doc(collection(db, 'employees'));

    /*
     * Written additively over the existing employee master's shape (employeeNo, name, department,
     * designation, status, dateOfJoin…) so the Employee module's screens keep working unchanged,
     * with the recruitment-specific fields alongside. The extra fields are what Payroll and
     * Attendance will need in section 36; nothing existing is renamed or moved.
     */
    transaction.set(employeeRef, {
      employeeId: employeeCode,
      employeeNo: employeeCode,
      name: joining.candidateName,
      email: candidate?.email || '',
      phone: candidate?.mobile || '',
      department: joining.departmentName || '',
      departmentId: joining.departmentId || '',
      designation: joining.designation,
      grade: joining.grade || '',
      status: 'Active',
      dateOfJoin: input.actualJoiningDate,
      dateOfBirth: candidate?.dateOfBirth || '',
      gender: candidate?.gender || '',
      projectId: joining.projectId || '',
      projectName: joining.projectName || '',
      locationId: joining.locationId || '',
      location: joining.location || '',
      reportingToId: joining.reportingToId || '',
      reportingToName: joining.reportingToName || '',
      employmentType: joining.employmentType || '',
      ctc: joining.ctc || 0,
      pan: candidate?.pan || '',
      organizationId: acting.organizationId,
      // Provenance, so an employee record can always be traced back to how it was hired.
      sourceCandidateId: joining.candidateId,
      sourceRequirementId: joining.requirementId,
      sourceRequirementNumber: joining.requirementNumber || requirement.requirementNumber,
      sourceJoiningRecordId: joining.id,
      ...(input.employeeExtras || {}),
      ...withCreateAudit(acting),
    });

    transaction.update(doc(db, HR_COLLECTIONS.joiningRecords, joiningRecordId), {
      status: 'JOINED' satisfies JoiningRecord['status'],
      actualJoiningDate: input.actualJoiningDate,
      employeeId: employeeRef.id,
      employeeCode,
      employeeCreatedAt: serverTimestamp(),
      onboarding: { ...(joining.onboarding || {}), employeeMasterCreated: true },
      confirmedBy: acting.userId,
      confirmedByName: acting.userName,
      confirmedAt: serverTimestamp(),
      ...withUpdateAudit(acting),
    });

    const previousJoined = Number(requirementDoc.data()?.joinedCount) || 0;
    transaction.update(requirementRef, { joinedCount: previousJoined + 1 });

    return { employeeId: employeeRef.id, employeeCode };
  });

  await updateDoc(doc(db, HR_COLLECTIONS.applications, joining.applicationId), {
    stage: 'JOINED' satisfies ApplicationStage,
    stageChangedAt: serverTimestamp(),
    stageChangedBy: acting.userId,
    ...withUpdateAudit(acting),
  });

  if (candidate) {
    await updateDoc(doc(db, HR_COLLECTIONS.candidates, joining.candidateId), {
      employeeId: result.employeeId,
      inTalentPool: false,
      ...withUpdateAudit(acting),
    });
  }

  await logHrActivity({
    actor: acting,
    entityType: 'joining',
    entityId: joiningRecordId,
    requirementId: joining.requirementId,
    action: 'Candidate joined',
    summary: `${joining.candidateName} joined as ${joining.designation} (${result.employeeCode}) on ${input.actualJoiningDate}`,
    newValue: { employeeId: result.employeeId, employeeCode: result.employeeCode },
  });

  await notifyHr({
    event: 'candidateJoined',
    settings,
    organizationId: acting.organizationId,
    recipients: {
      userIds: [requirement.primaryRecruiterId, requirement.requestingManagerId, requirement.reportingToId],
      roles: ['HR Manager', 'HR Head'],
    },
    title: `${joining.candidateName} has joined`,
    body: `${joining.designation}${joining.projectName ? ` at ${joining.projectName}` : ''}, employee code ${
      result.employeeCode
    }. Payroll, attendance and induction are now due.`,
    link: '/hr/joining',
    itemId: joiningRecordId,
    itemRef: result.employeeCode,
  });

  // Section 49's "requirement fulfilled" event — the last seat filled is worth telling people about.
  const afterJoining = await refreshRequirementCounters(joining.requirementId);
  if (afterJoining) {
    const fill = summarizeRequirementFill({
      requestedQuantity: afterJoining.requestedQuantity,
      joinedCount: afterJoining.joinedCount,
      cancelledPositions: afterJoining.cancelledPositions,
    });
    if (fill.recommendClosure) {
      await notifyHr({
        event: 'requirementFulfilled',
        settings,
        organizationId: acting.organizationId,
        recipients: {
          userIds: [requirement.primaryRecruiterId, requirement.requestingManagerId, requirement.departmentHodId],
          roles: ['HR Head'],
        },
        title: `Requirement fulfilled: ${requirement.requirementNumber}`,
        body: `All ${fill.effectiveRequired} positions for ${requirement.designation} have joined. The requirement can be closed.`,
        link: `/hr/requirements/${joining.requirementId}`,
        itemId: joining.requirementId,
        itemRef: requirement.requirementNumber,
      });
    }
  }

  return result;
}

async function postponeJoiningUnguarded(
  joiningRecordId: string,
  input: { revisedJoiningDate: string; reason: string },
  actor: HrActor,
): Promise<void> {
  const acting = requireActor(actor);
  if (!input.revisedJoiningDate) throw new HrControlError('Enter the revised joining date.');
  if (!input.reason?.trim()) throw new HrControlError('Enter the reason for postponing.');

  const snapshot = await getDoc(doc(db, HR_COLLECTIONS.joiningRecords, joiningRecordId));
  if (!snapshot.exists()) throw new HrControlError('Joining record not found.');
  const joining = snapshot.data() as JoiningRecord;
  if (joining.status === 'JOINED') throw new HrControlError('This candidate has already joined.');

  await updateDoc(doc(db, HR_COLLECTIONS.joiningRecords, joiningRecordId), {
    status: 'POSTPONED' satisfies JoiningRecord['status'],
    revisedJoiningDate: input.revisedJoiningDate,
    postponementReason: input.reason,
    // The reminder ladder has to run again against the new date (spec section 33).
    remindersSent: [],
    ...withUpdateAudit(acting),
  });

  await logHrActivity({
    actor: acting,
    entityType: 'joining',
    entityId: joiningRecordId,
    requirementId: joining.requirementId,
    action: 'Joining postponed',
    summary: `${joining.candidateName} postponed to ${input.revisedJoiningDate}`,
    remarks: input.reason,
  });
}

/** Records a no-show or a cancelled joining (spec section 34). */
async function markNotJoinedUnguarded(
  joiningRecordId: string,
  input: { reason: string; outcome: 'NOT_JOINED' | 'OFFER_CANCELLED' },
  actor: HrActor,
): Promise<void> {
  const acting = requireActor(actor);
  if (!input.reason?.trim()) throw new HrControlError('Enter the reason.');
  const snapshot = await getDoc(doc(db, HR_COLLECTIONS.joiningRecords, joiningRecordId));
  if (!snapshot.exists()) throw new HrControlError('Joining record not found.');
  const joining = snapshot.data() as JoiningRecord;
  if (joining.status === 'JOINED') throw new HrControlError('This candidate has already joined.');

  await updateDoc(doc(db, HR_COLLECTIONS.joiningRecords, joiningRecordId), {
    status: input.outcome,
    notJoinedReason: input.reason,
    ...withUpdateAudit(acting),
  });

  await updateDoc(doc(db, HR_COLLECTIONS.applications, joining.applicationId), {
    stage: (input.outcome === 'NOT_JOINED' ? 'NO_SHOW' : 'WITHDRAWN') satisfies ApplicationStage,
    stageChangedAt: serverTimestamp(),
    stageChangedBy: acting.userId,
    exitReason: input.outcome === 'NOT_JOINED' ? 'Did not join' : 'Offer cancelled',
    exitRemarks: input.reason,
    exitedAt: serverTimestamp(),
    ...withUpdateAudit(acting),
  });

  if (joining.offerId) {
    await updateDoc(doc(db, HR_COLLECTIONS.offers, joining.offerId), {
      status: 'WITHDRAWN' satisfies HrOffer['status'],
      withdrawalReason: input.reason,
      ...withUpdateAudit(acting),
    });
  }

  await logHrActivity({
    actor: acting,
    entityType: 'joining',
    entityId: joiningRecordId,
    requirementId: joining.requirementId,
    action: input.outcome === 'NOT_JOINED' ? 'Candidate did not join' : 'Joining cancelled',
    summary: `${joining.candidateName} — ${input.outcome === 'NOT_JOINED' ? 'no show' : 'offer cancelled'}`,
    remarks: input.reason,
  });

  const requirement = await loadRequirement(joining.requirementId);
  await notifyHr({
    event: 'candidateNoShow',
    settings: await loadHrSettings(acting.organizationId),
    organizationId: acting.organizationId,
    recipients: {
      userIds: [requirement?.primaryRecruiterId, requirement?.requestingManagerId, requirement?.departmentHodId],
      roles: ['HR Manager', 'HR Head'],
    },
    title:
      input.outcome === 'NOT_JOINED'
        ? `Did not join: ${joining.candidateName}`
        : `Joining cancelled: ${joining.candidateName}`,
    body: `${joining.designation}${joining.projectName ? ` at ${joining.projectName}` : ''} — ${input.reason}. The position is open again.`,
    link: `/hr/requirements/${joining.requirementId}`,
    itemId: joiningRecordId,
    severity: 'WARNING',
  });

  await refreshRequirementCounters(joining.requirementId);
}

/** Ticks off one of section 36's post-joining triggers. */
export async function updateOnboardingStep(
  joiningRecordId: string,
  step: keyof NonNullable<JoiningRecord['onboarding']>,
  done: boolean,
  actor: HrActor,
): Promise<void> {
  const acting = requireActor(actor);
  const snapshot = await getDoc(doc(db, HR_COLLECTIONS.joiningRecords, joiningRecordId));
  if (!snapshot.exists()) throw new HrControlError('Joining record not found.');
  const joining = snapshot.data() as JoiningRecord;

  await updateDoc(doc(db, HR_COLLECTIONS.joiningRecords, joiningRecordId), {
    onboarding: { ...(joining.onboarding || {}), [step]: done },
    ...withUpdateAudit(acting),
  });
  await logHrActivity({
    actor: acting,
    entityType: 'joining',
    entityId: joiningRecordId,
    requirementId: joining.requirementId ?? null,
    action: 'Onboarding step updated',
    summary: `${joining.joiningNumber || joining.candidateName}: ${String(step)} ${done ? 'done' : 'not done'}`,
    oldValue: { [step]: Boolean(joining.onboarding?.[step]) },
    newValue: { [step]: done },
    recordRef: joining.joiningNumber || null,
  });
}

/* ------------------------------------------------------------------------------------------------
 * Referrals, agencies and costs (spec sections 46, 47, 52)
 * ---------------------------------------------------------------------------------------------- */

async function submitReferralUnguarded(
  input: {
    requirementId?: string;
    requirementNumber?: string;
    referredByEmployeeId: string;
    referredByEmployeeName: string;
    candidateName: string;
    candidateMobile: string;
    candidateEmail?: string;
    relationship?: string;
    resumeUrl?: string;
    remarks?: string;
  },
  actor: HrActor,
): Promise<{ id: string; referralNumber: string }> {
  const acting = requireActor(actor);
  const settings = await loadHrSettings(acting.organizationId);
  if (!settings.referrals.enabled) throw new HrControlError('Employee referrals are disabled for this organisation.');
  if (!input.candidateName?.trim()) throw new HrControlError("Enter the candidate's name.");
  if (!input.candidateMobile?.trim()) throw new HrControlError("Enter the candidate's mobile number.");

  const referralNumber = await allocateHrNumber(acting.organizationId, 'referral');
  const ref = await addDoc(collection(db, HR_COLLECTIONS.referrals), {
    ...input,
    organizationId: acting.organizationId,
    referralNumber,
    referredByUserId: acting.userId,
    status: 'SUBMITTED',
    ...withCreateAudit(acting),
  });

  await logHrActivity({
    actor: acting,
    entityType: 'referral',
    entityId: ref.id,
    requirementId: input.requirementId || null,
    action: 'Referral submitted',
    summary: `${input.referredByEmployeeName} referred ${input.candidateName}`,
  });

  return { id: ref.id, referralNumber };
}

async function recordRecruitmentCostUnguarded(
  input: {
    requirementId?: string;
    requirementNumber?: string;
    candidateId?: string;
    head: import('@/lib/hr-policy').RecruitmentCostHead;
    amount: number;
    incurredOn: string;
    agencyId?: string;
    invoiceRef?: string;
    remarks?: string;
  },
  actor: HrActor,
): Promise<string> {
  const acting = requireActor(actor);
  if (!input.amount || input.amount <= 0) throw new HrControlError('Enter the amount.');
  if (!input.head) throw new HrControlError('Select the cost head.');

  const ref = await addDoc(collection(db, HR_COLLECTIONS.costs), {
    ...input,
    amount: roundMoney(input.amount),
    organizationId: acting.organizationId,
    incurredOn: input.incurredOn || todayIso(),
    ...withCreateAudit(acting),
  });

  await logHrActivity({
    actor: acting,
    entityType: 'requirement',
    entityId: input.requirementId || ref.id,
    requirementId: input.requirementId || null,
    action: 'Recruitment cost recorded',
    summary: `${input.head} — ${hrCurrency(input.amount)}`,
  });

  return ref.id;
}

/**
 * Refreshes an agency's performance counters from the applications it submitted (spec section 47).
 *
 * Recomputed rather than incremented, because an application can move backwards and an agency's
 * "shortlisted" figure that only ever goes up is the kind of number that quietly stops matching the
 * pipeline it claims to summarise.
 */
export async function refreshAgencyPerformance(agencyId: string): Promise<void> {
  const snapshot = await getDocs(query(collection(db, HR_COLLECTIONS.applications), where('agencyId', '==', agencyId)));
  const applications = snapshot.docs.map(entry => entry.data() as CandidateApplication);

  const reached = (stage: ApplicationStage) =>
    applications.filter(app => {
      if ((app.stagesReached || []).includes(stage)) return true;
      const currentIndex = PIPELINE_STAGES.indexOf(app.stage as never);
      return currentIndex >= 0 && currentIndex >= PIPELINE_STAGES.indexOf(stage as never);
    }).length;

  await updateDoc(doc(db, HR_COLLECTIONS.agencies, agencyId), {
    submittedCount: applications.length,
    shortlistedCount: reached('SHORTLISTED'),
    interviewedCount: reached('INTERVIEW_1'),
    offeredCount: reached('OFFERED'),
    joinedCount: reached('JOINED'),
  });
}

/**
 * Expires offers past their validity date (spec section 29).
 *
 * Written for the daily cron. Only untouched offers expire — a viewed offer the candidate is still
 * considering expires too, but an accepted one never does.
 */
export async function expireStaleOffers(organizationId: string, actor: HrActor): Promise<number> {
  const acting = requireActor(actor);
  const snapshot = await getDocs(
    query(
      collection(db, HR_COLLECTIONS.offers),
      where('organizationId', '==', organizationId),
      where('status', 'in', ['SENT', 'VIEWED']),
    ),
  );

  const today = todayIso();
  const stale = snapshot.docs
    .map(entry => ({ id: entry.id, ...entry.data() }) as HrOffer)
    .filter(offer => offer.validUntil && offer.validUntil < today);
  if (stale.length === 0) return 0;

  const batch = writeBatch(db);
  for (const offer of stale) {
    batch.update(doc(db, HR_COLLECTIONS.offers, offer.id), {
      status: 'EXPIRED' satisfies HrOffer['status'],
      expiredAt: serverTimestamp(),
      portalToken: '',
    });
  }
  await batch.commit();

  for (const offer of stale) {
    await logHrActivity({
      actor: acting,
      entityType: 'offer',
      entityId: offer.id,
      requirementId: offer.requirementId,
      action: 'Offer expired',
      summary: `${offer.offerNumber} expired on ${offer.validUntil}`,
    });
    await refreshRequirementCounters(offer.requirementId);
  }

  return stale.length;
}

/* ------------------------------------------------------------------------------------------------
 * Manpower plan maintenance (spec section 4)
 * ---------------------------------------------------------------------------------------------- */

async function upsertManpowerPlanUnguarded(
  input: {
    id?: string;
    financialYear: string;
    departmentId?: string;
    departmentName?: string;
    projectId?: string;
    projectName?: string;
    designation: string;
    grade?: string;
    approvedStrength: number;
    existingStrength: number;
    plannedAdditional?: number;
    expectedExits?: number;
    remarks?: string;
    status?: 'Draft' | 'Approved' | 'Revised' | 'Closed';
  },
  actor: HrActor,
): Promise<string> {
  const acting = requireActor(actor);
  if (!input.designation?.trim()) throw new HrControlError('Select the designation.');
  if (!input.departmentId && !input.projectId) {
    throw new HrControlError('A plan line needs either a department or a project.');
  }
  if (Number(input.approvedStrength) < 0) throw new HrControlError('Approved strength cannot be negative.');

  const payload = {
    ...input,
    organizationId: acting.organizationId,
    approvedStrength: Math.max(0, Math.floor(Number(input.approvedStrength) || 0)),
    existingStrength: Math.max(0, Math.floor(Number(input.existingStrength) || 0)),
    plannedAdditional: Math.max(0, Math.floor(Number(input.plannedAdditional) || 0)),
    expectedExits: Math.max(0, Math.floor(Number(input.expectedExits) || 0)),
    status: input.status || 'Draft',
  };

  if (input.id) {
    await updateDoc(doc(db, HR_COLLECTIONS.manpowerPlans, input.id), { ...payload, ...withUpdateAudit(acting) });
    await logHrActivity({
      actor: acting,
      entityType: 'manpowerPlan',
      entityId: input.id,
      action: 'Manpower plan updated',
      summary: `${input.designation}: sanctioned ${payload.approvedStrength}, on roll ${payload.existingStrength}`,
    });
    return input.id;
  }

  const ref = await addDoc(collection(db, HR_COLLECTIONS.manpowerPlans), { ...payload, ...withCreateAudit(acting) });
  await logHrActivity({
    actor: acting,
    entityType: 'manpowerPlan',
    entityId: ref.id,
    action: 'Manpower plan line added',
    summary: `${input.designation}: sanctioned ${payload.approvedStrength}, on roll ${payload.existingStrength}`,
  });
  return ref.id;
}

/** The annual manpower cost of a requirement, for the approval screen (spec section 14). */
export const requirementAnnualCost = (requirement: Pick<HrRequirement, 'budget' | 'requestedQuantity'>) =>
  annualManpowerCost({ expectedCtc: requirement.budget?.expectedCtc, quantity: requirement.requestedQuantity });

/* ------------------------------------------------------------------------------------------------
 * Delete and restore (src/lib/hr-delete.ts)
 * ---------------------------------------------------------------------------------------------- */

/** The activity trail's entity for a deleted record (a talent-pool entry is the candidate's, a cost the requirement's). */
function deletedEntityType(kind: HrDeletableKind): HrEntityType {
  if (kind === 'talentPool') return 'candidate';
  if (kind === 'cost') return 'requirement';
  return kind;
}

/**
 * What goes with a deleted requirement or candidate: finished pipeline entries (rejected, withdrawn…)
 * and, for a candidate, their talent-pool entries — records nobody could reach once the parent is
 * gone. Each is marked `deletedWith` so restoring the parent brings exactly these back.
 */
async function deleteWith(kind: HrDeletableKind, id: string, deletion: Record<string, unknown>): Promise<void> {
  if (kind !== 'requirement' && kind !== 'candidate') return;
  const marker = { ...deletion, deletedWith: deletedWithMarker(kind, id) };
  const field = kind === 'requirement' ? 'requirementId' : 'candidateId';
  const applications = await getDocs(query(collection(db, HR_COLLECTIONS.applications), where(field, '==', id)));
  const writes = applications.docs
    .filter(entry => !isHrDeleted(entry.data() as { isDeleted?: boolean }) && isFinishedApplication(entry.data() as { stage?: string }))
    .map(entry => updateDoc(entry.ref, marker));
  if (kind === 'candidate') {
    const pool = await getDocs(query(collection(db, HR_COLLECTIONS.talentPool), where('candidateId', '==', id)));
    writes.push(...pool.docs.filter(entry => !isHrDeleted(entry.data() as { isDeleted?: boolean })).map(entry => updateDoc(entry.ref, marker)));
  }
  await Promise.all(writes);
}

/** Brings back what was deleted with a requirement or candidate (and only that). */
async function restoreWith(kind: HrDeletableKind, id: string, restoration: Record<string, unknown>): Promise<void> {
  if (kind !== 'requirement' && kind !== 'candidate') return;
  const marker = deletedWithMarker(kind, id);
  const collections = kind === 'candidate' ? [HR_COLLECTIONS.applications, HR_COLLECTIONS.talentPool] : [HR_COLLECTIONS.applications];
  const snapshots = await Promise.all(collections.map(name => getDocs(query(collection(db, name), where('deletedWith', '==', marker)))));
  await Promise.all(snapshots.flatMap(snapshot => snapshot.docs.map(entry => updateDoc(entry.ref, restoration))));
}

/** The candidate's "in the talent pool" badge, kept in step with their live pool entries. */
async function syncTalentPoolFlag(candidateId: string, acting: HrActor): Promise<void> {
  const pool = await getDocs(query(collection(db, HR_COLLECTIONS.talentPool), where('candidateId', '==', candidateId)));
  const live = pool.docs.map(entry => entry.data() as { category?: string; isDeleted?: boolean }).filter(row => !isHrDeleted(row));
  await updateDoc(doc(db, HR_COLLECTIONS.candidates, candidateId), {
    inTalentPool: live.length > 0,
    talentPoolCategories: Array.from(new Set(live.map(row => row.category).filter((category): category is string => Boolean(category)))),
    ...withUpdateAudit(acting),
  }).catch(() => undefined);
}

/** What depends on a record, for `hrDeleteBlocker`. */
async function deleteRelated(kind: HrDeletableKind, id: string): Promise<HrDeleteRelated> {
  const rows = async (collectionName: string, field: string) =>
    (await getDocs(query(collection(db, collectionName), where(field, '==', id)))).docs.map(entry => entry.data() as Record<string, unknown>);
  switch (kind) {
    case 'requirement':
      return { applications: await rows(HR_COLLECTIONS.applications, 'requirementId') };
    case 'candidate':
      return { applications: await rows(HR_COLLECTIONS.applications, 'candidateId') };
    case 'application': {
      const [interviews, selections, offers, joinings] = await Promise.all([
        rows(HR_COLLECTIONS.interviews, 'applicationId'),
        rows(HR_COLLECTIONS.selectionProposals, 'applicationId'),
        rows(HR_COLLECTIONS.offers, 'applicationId'),
        rows(HR_COLLECTIONS.joiningRecords, 'applicationId'),
      ]);
      return { interviews, selections, offers, joinings };
    }
    case 'selection':
      return { offers: await rows(HR_COLLECTIONS.offers, 'selectionProposalId') };
    case 'offer':
      return { joinings: await rows(HR_COLLECTIONS.joiningRecords, 'offerId') };
    default:
      return {};
  }
}

/**
 * Deletes an HR record — softly: it is marked deleted with who, when and why, disappears from every
 * list, and can be restored from HR Settings › Deleted records. Refused while something still
 * depends on it (`hrDeleteBlocker` says what to do first). The page's Delete permission is checked
 * by the screens and by firestore.rules.
 */
async function deleteHrRecordUnguarded(kind: HrDeletableKind, id: string, actor: HrActor, reason?: string): Promise<void> {
  const acting = requireActor(actor);
  const spec = HR_DELETABLE[kind];
  const ref = doc(db, spec.collection, id);
  const snapshot = await getDoc(ref);
  if (!snapshot.exists()) throw new HrControlError(`${spec.label} not found.`);
  const record = snapshot.data() as Record<string, unknown> & { isDeleted?: boolean; requirementId?: string; status?: string };
  if (isHrDeleted(record)) return;

  const blocker = hrDeleteBlocker(kind, record, await deleteRelated(kind, id));
  if (blocker) throw new HrControlError(blocker);

  const deletion = {
    isDeleted: true,
    deletedAt: serverTimestamp(),
    deletedBy: acting.userId,
    deletedByName: acting.userName,
    deleteReason: (reason || '').trim(),
    ...withUpdateAudit(acting),
  };
  await updateDoc(ref, deletion);
  await deleteWith(kind, id, deletion);
  if (kind === 'talentPool' && typeof record.candidateId === 'string') await syncTalentPoolFlag(record.candidateId, acting);

  await logHrActivity({
    actor: acting,
    entityType: deletedEntityType(kind),
    entityId: id,
    requirementId: typeof record.requirementId === 'string' ? record.requirementId : kind === 'requirement' ? id : undefined,
    action: 'Deleted',
    summary: `${spec.label} ${hrRecordRef(kind, record)} deleted`,
    remarks: reason,
  });

  // A pipeline entry, offer or joining record counted towards its requirement's figures.
  if (['application', 'offer', 'joining'].includes(kind) && typeof record.requirementId === 'string') {
    await refreshRequirementCounters(record.requirementId).catch(() => null);
  }
}

/** Brings a deleted record back, once anything it belongs to is back too. */
async function restoreHrRecordUnguarded(kind: HrDeletableKind, id: string, actor: HrActor): Promise<void> {
  const acting = requireActor(actor);
  const spec = HR_DELETABLE[kind];
  const ref = doc(db, spec.collection, id);
  const snapshot = await getDoc(ref);
  if (!snapshot.exists()) throw new HrControlError(`${spec.label} not found.`);
  const record = snapshot.data() as Record<string, unknown> & { requirementId?: string; candidateId?: string; applicationId?: string; isDeleted?: boolean };
  if (!isHrDeleted(record)) return;

  const parent = async (collectionName: string, parentId: unknown) =>
    typeof parentId === 'string' && parentId
      ? ((await getDoc(doc(db, collectionName, parentId))).data() as { isDeleted?: boolean } | undefined) ?? null
      : null;
  const blocker = hrRestoreBlocker(kind, {
    requirement: kind === 'application' ? await parent(HR_COLLECTIONS.requirements, record.requirementId) : null,
    candidate: kind === 'application' ? await parent(HR_COLLECTIONS.candidates, record.candidateId) : null,
    application: ['interview', 'selection', 'offer', 'joining'].includes(kind) ? await parent(HR_COLLECTIONS.applications, record.applicationId) : null,
  });
  if (blocker) throw new HrControlError(blocker);

  const restoration = {
    isDeleted: false,
    deletedAt: null,
    deletedBy: null,
    deletedByName: null,
    deleteReason: '',
    deletedWith: null,
    ...withUpdateAudit(acting),
  };
  await updateDoc(ref, restoration);
  await restoreWith(kind, id, restoration);
  if (kind === 'talentPool' && typeof record.candidateId === 'string') await syncTalentPoolFlag(record.candidateId, acting);

  await logHrActivity({
    actor: acting,
    entityType: deletedEntityType(kind),
    entityId: id,
    requirementId: typeof record.requirementId === 'string' ? record.requirementId : kind === 'requirement' ? id : undefined,
    action: 'Restored',
    summary: `${spec.label} ${hrRecordRef(kind, record)} restored`,
  });

  if (['application', 'offer', 'joining'].includes(kind) && typeof record.requirementId === 'string') {
    await refreshRequirementCounters(record.requirementId).catch(() => null);
  }
}

/* ------------------------------------------------------------------------------------------------
 * The guarded entry points (see `guardInFlight`): what the screens call.
 * ---------------------------------------------------------------------------------------------- */

export const createRequirement = guardInFlight('createRequirement', createRequirementUnguarded);
export const updateRequirement = guardInFlight('updateRequirement', updateRequirementUnguarded);
export const submitRequirement = guardInFlight('submitRequirement', submitRequirementUnguarded);
export const actOnRequirement = guardInFlight('actOnRequirement', actOnRequirementUnguarded);
export const assignRecruiter = guardInFlight('assignRecruiter', assignRecruiterUnguarded);
export const holdRequirement = guardInFlight('holdRequirement', holdRequirementUnguarded);
export const resumeRequirement = guardInFlight('resumeRequirement', resumeRequirementUnguarded);
export const cancelRequirement = guardInFlight('cancelRequirement', cancelRequirementUnguarded);
export const closeRequirement = guardInFlight('closeRequirement', closeRequirementUnguarded);
export const createReplacementRequirement = guardInFlight('createReplacementRequirement', createReplacementRequirementUnguarded);
export const generateRequirementsFromTemplate = guardInFlight('generateRequirementsFromTemplate', generateRequirementsFromTemplateUnguarded);
export const createCandidate = guardInFlight('createCandidate', createCandidateUnguarded);
export const updateCandidate = guardInFlight('updateCandidate', updateCandidateUnguarded);
export const setCandidateDoNotHire = guardInFlight('setCandidateDoNotHire', setCandidateDoNotHireUnguarded);
export const addToTalentPool = guardInFlight('addToTalentPool', addToTalentPoolUnguarded);
export const createApplication = guardInFlight('createApplication', createApplicationUnguarded);
export const moveApplicationStage = guardInFlight('moveApplicationStage', moveApplicationStageUnguarded);
export const recordScreening = guardInFlight('recordScreening', recordScreeningUnguarded);
export const scheduleInterview = guardInFlight('scheduleInterview', scheduleInterviewUnguarded);
export const rescheduleInterview = guardInFlight('rescheduleInterview', rescheduleInterviewUnguarded);
export const cancelInterview = guardInFlight('cancelInterview', cancelInterviewUnguarded);
export const submitInterviewFeedback = guardInFlight('submitInterviewFeedback', submitInterviewFeedbackUnguarded);
export const createSelectionProposal = guardInFlight('createSelectionProposal', createSelectionProposalUnguarded);
export const saveAppointmentLetter = guardInFlight('saveAppointmentLetter', saveAppointmentLetterUnguarded);
export const enterCompensation = guardInFlight('enterCompensation', enterCompensationUnguarded);
export const actOnCompensationApproval = guardInFlight('actOnCompensationApproval', actOnCompensationApprovalUnguarded);
export const createOffer = guardInFlight('createOffer', createOfferUnguarded);
export const approveOffer = guardInFlight('approveOffer', approveOfferUnguarded);
export const sendOffer = guardInFlight('sendOffer', sendOfferUnguarded);
export const acceptOffer = guardInFlight('acceptOffer', acceptOfferUnguarded);
export const rejectOffer = guardInFlight('rejectOffer', rejectOfferUnguarded);
export const withdrawOffer = guardInFlight('withdrawOffer', withdrawOfferUnguarded);
export const saveOfferLetter = guardInFlight('saveOfferLetter', saveOfferLetterUnguarded);
export const recordDocumentUpload = guardInFlight('recordDocumentUpload', recordDocumentUploadUnguarded);
export const verifyDocument = guardInFlight('verifyDocument', verifyDocumentUnguarded);
export const confirmJoining = guardInFlight('confirmJoining', confirmJoiningUnguarded);
export const postponeJoining = guardInFlight('postponeJoining', postponeJoiningUnguarded);
export const markNotJoined = guardInFlight('markNotJoined', markNotJoinedUnguarded);
export const submitReferral = guardInFlight('submitReferral', submitReferralUnguarded);
export const recordRecruitmentCost = guardInFlight('recordRecruitmentCost', recordRecruitmentCostUnguarded);
export const upsertManpowerPlan = guardInFlight('upsertManpowerPlan', upsertManpowerPlanUnguarded);
export const deleteHrRecord = guardInFlight('deleteHrRecord', deleteHrRecordUnguarded);
export const restoreHrRecord = guardInFlight('restoreHrRecord', restoreHrRecordUnguarded);
