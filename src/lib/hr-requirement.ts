import type { Timestamp } from 'firebase/firestore';
import type { HrFieldOverrides } from './hr-field-control';
import type { HrCtcBasis } from './hr-ctc';
import {
  DEFAULT_APPOINTMENT_LETTER_TEMPLATE,
  DEFAULT_OFFER_LETTER_TEMPLATE,
  type OfferLetterEdition,
  type OfferLetterTemplate,
} from './hr-offer-letter';
import { DEFAULT_APPOINTMENT_EMAIL_SETTINGS, DEFAULT_OFFER_EMAIL_SETTINGS, type HrOfferEmailSettings } from './hr-offer-email';
import { DEFAULT_INTERVIEW_EMAIL_SETTINGS, type HrInterviewEmailSettings } from './hr-interview-email';
import {
  DEFAULT_HR_AI_SETTINGS,
  DEFAULT_HR_CAREERS_SETTINGS,
  DEFAULT_HR_INTERVIEW_PLANNING_SETTINGS,
  DEFAULT_HR_SCREENING_SETTINGS,
  type HrAiSettings,
  type HrCareersSettings,
  type HrInterviewPlanningSettings,
  type HrScreeningSettings,
  type JobChannelKey,
  type JobPosting,
  type ResumeAnalysis,
  type ScreeningAnswers,
  type ScreeningInvite,
  type ScreeningQuestion,
} from './hr-recruitment-automation';
import {
  DEFAULT_DOCUMENT_PORTAL_SETTINGS,
  type CandidateDocumentPortal,
  type DocumentChecklistEntry,
  type HrDocumentPortalSettings,
  type PortalDocumentFields,
} from './hr-document-portal';
import {
  APPROVAL_ACTIONS_REQUIRING_REMARKS,
  DEFAULT_APPROVAL_ACTIONS,
  DEFAULT_ESCALATION_LADDER,
  DEFAULT_SLA_TARGETS,
  type ApprovalAction,
  type ApplicationStage,
  type CompensationApprovalStatus,
  type DocumentVerificationStatus,
  type EmploymentType,
  type EscalationLevel,
  type HrApprovalRule,
  type HrApprovalStage,
  type HrApprovalStageKey,
  type CandidateInviteChoice,
  type CandidateLinkDefault,
  type InterviewAttendance,
  type InterviewMode,
  type InterviewRatings,
  type InterviewRecommendation,
  type InterviewRound,
  type JoiningStatus,
  type OfferStatus,
  type RecruitmentCostHead,
  type RecruitmentSourceKind,
  type RequirementHoldReason,
  type RequirementPriority,
  type RequirementReason,
  type RequirementStatus,
  type RequirementType,
  type ScreeningResult,
  type SlaTargets,
} from './hr-policy';

/**
 * Data model for HR Requirement Management (`docs/hr-requirement-management.md`).
 *
 * The rules — SLA maths, approval-matrix resolution, CTC band checks, duplicate detection, funnel
 * analytics — live in `hr-policy.ts`, which is dependency-free so it runs in the browser, on mobile
 * and in Admin-SDK cron routes, and stays unit-testable. It is re-exported from here so every
 * consumer imports the module from one place, exactly as `tour-travel.ts` re-exports its policy
 * module.
 *
 * The lifecycle this model supports (spec section 1):
 *
 *   Manpower plan → Requirement → Approval → Recruiter → JD → Sourcing → Screening → Interviews
 *     → Selection → Compensation approval → Offer → Pre-joining → Joining → Employee Master
 *
 * Four structural decisions are worth knowing before reading the interfaces:
 *
 *   1. **Candidate and application are separate collections** (spec sections 19 and 21). A candidate
 *      exists once; an application is one candidate against one requirement. Storing applications on
 *      the candidate — or copying candidate details per requirement — is what produces the six
 *      near-identical profiles per person that control rule 63.8 exists to prevent.
 *
 *   2. **Counts on a requirement are denormalised, never authoritative.** `joinedCount`,
 *      `offeredCount` and the rest are maintained by the service for querying and dashboards, but
 *      the truth is the joining records and offers themselves (control rule 63.4). Anything that
 *      must be right — closure, fill status — recomputes from the child collections.
 *
 *   3. **Interview feedback is its own collection and append-only.** A revision is a new document
 *      with `revisionOf` set, so a submitted evaluation can never be quietly rewritten after a
 *      selection goes the other way (control rule 63.6).
 *
 *   4. **Salary fields are separated from the rest of the requirement**, so a screen can render a
 *      requisition in full for a requesting manager without CTC figures (control rule 63.12).
 */

export * from './hr-policy';

export const HR_COLLECTIONS = {
  requirements: 'hrRequirements',
  requirementApprovals: 'hrRequirementApprovals',
  manpowerPlans: 'hrManpowerPlans',
  requirementTemplates: 'hrRequirementTemplates',

  candidates: 'candidates',
  applications: 'candidateApplications',

  interviews: 'interviews',
  interviewFeedback: 'interviewFeedback',

  selectionProposals: 'selectionProposals',
  compensationApprovals: 'compensationApprovals',

  offers: 'offers',
  preJoining: 'preJoining',
  joiningRecords: 'joiningRecords',

  agencies: 'recruitmentAgencies',
  talentPool: 'talentPools',
  jobDescriptions: 'jobDescriptions',
  recruitmentSources: 'recruitmentSources',
  referrals: 'hrReferrals',
  costs: 'hrRecruitmentCosts',

  activities: 'hrActivities',
  escalations: 'hrEscalations',
  settings: 'hrSettings',
  counters: 'hrCounters',
} as const;

/** Every record in the module carries these, so the audit strip renders the same everywhere. */
export interface HrAuditFields {
  createdAt?: Timestamp | null;
  createdBy?: string;
  createdByName?: string;
  updatedAt?: Timestamp | null;
  updatedBy?: string;
  updatedByName?: string;
}

/* ------------------------------------------------------------------------------------------------
 * Manpower planning (spec section 4)
 * ---------------------------------------------------------------------------------------------- */

export interface HrManpowerPlan extends HrAuditFields {
  id: string;
  organizationId: string;
  planNumber?: string;
  financialYear: string;
  /** A plan is either departmental or project-wise; both may be set for a project department. */
  departmentId?: string;
  departmentName?: string;
  projectId?: string;
  projectName?: string;
  designation: string;
  grade?: string;
  /** Sanctioned strength — the ceiling approvals are checked against (spec section 13). */
  approvedStrength: number;
  /** Employees on roll when the plan was last refreshed. */
  existingStrength: number;
  plannedAdditional: number;
  /** Forecast outflow, so a vacancy can be seen before the resignation lands. */
  expectedExits?: number;
  remarks?: string;
  status: 'Draft' | 'Approved' | 'Revised' | 'Closed';
  approvedBy?: string;
  approvedByName?: string;
  approvedAt?: Timestamp | null;
}

/* ------------------------------------------------------------------------------------------------
 * Requirement (spec sections 5–11)
 * ---------------------------------------------------------------------------------------------- */

/** The outgoing employee on a replacement requirement (spec section 6, control rule 63.11). */
export interface ReplacementDetails {
  employeeId: string;
  employeeCode?: string;
  employeeName: string;
  designation?: string;
  /** Read from the employee master; rendered only to holders of the sensitive-data permission. */
  currentCtc?: number;
  reason: RequirementReason;
  lastWorkingDate?: string;
  exitId?: string;
}

/** Skills and experience captured on the requirement, feeding the JD (spec sections 8, 17). */
export interface RequirementSkills {
  primarySkills: string[];
  secondarySkills?: string[];
  mandatorySkills?: string[];
  preferredSkills?: string[];
  industryExperience?: string;
  projectExperience?: string;
  certifications?: string[];
  softwareKnowledge?: string[];
  equipmentExperience?: string[];
  communicationSkills?: string;
  leadershipSkills?: string;
  domain?: string;
}

/** Budget block (spec section 9). Held in its own object so it can be withheld as a unit. */
export interface RequirementBudget {
  budgetedGrade?: string;
  bandMin?: number;
  bandMax?: number;
  expectedCtc?: number;
  maximumApprovedCtc?: number;
  projectBudget?: number;
  costCentre?: string;
  budgetAvailable?: boolean;
  /** Set at submission from `evaluateCtcAgainstBand`, so approvers see what routed the request. */
  ctcAboveBand?: boolean;
  ctcVariancePercent?: number;
}

/** Justification block (spec section 10). Mandatory for headcount-adding types. */
export interface RequirementJustification {
  businessJustification?: string;
  currentWorkload?: string;
  projectRequirement?: string;
  revenueImpact?: string;
  clientRequirement?: string;
  contractualRequirement?: string;
  whyExistingManpowerInsufficient?: string;
  impactIfVacant?: string;
}

export interface HrAttachment {
  id: string;
  name: string;
  url: string;
  kind?: string;
  sizeBytes?: number;
  uploadedBy?: string;
  uploadedByName?: string;
  uploadedAt?: Timestamp | null;
}

export interface HrRequirement extends HrAuditFields {
  id: string;
  organizationId: string;
  /** `HR-REQ-2026-00128`, allocated in a transaction (control rule 63.1). */
  requirementNumber: string;
  requirementDate: string;

  departmentId: string;
  departmentName: string;
  projectId?: string;
  projectName?: string;
  siteId?: string;
  siteName?: string;
  locationId?: string;
  location?: string;

  requestingManagerId: string;
  requestingManagerName: string;
  requirementOwnerId?: string;
  requirementOwnerName?: string;
  departmentHodId?: string;
  projectHeadId?: string;

  requirementType: RequirementType;
  requirementReason?: RequirementReason;
  replacement?: ReplacementDetails | null;

  designation: string;
  jobTitle: string;
  grade: string;
  requestedQuantity: number;
  employmentType: EmploymentType;
  reportingToId?: string;
  reportingToName?: string;
  requiredJoiningDate: string;
  priority: RequirementPriority;
  shift?: string;
  travelRequirement?: string;
  /** Only where a genuine occupational requirement exists (spec section 7). */
  genderRequirement?: 'Any' | 'Male' | 'Female';
  genderRequirementJustification?: string;
  minAge?: number;
  maxAge?: number;
  minExperienceYears: number;
  maxExperienceYears?: number;
  qualification: string;
  specialization?: string;

  skills: RequirementSkills;
  budget: RequirementBudget;
  justification?: RequirementJustification;
  attachments?: HrAttachment[];

  /** Section 11 — an advisory duplicate the requester chose to proceed past, or link to. */
  linkedRequirementIds?: string[];
  duplicateAcknowledged?: boolean;
  /** Section 44 — the requirement this one replaces, keeping manpower history traceable. */
  originalRequirementId?: string;

  status: RequirementStatus;
  /** Which approval stage is waiting, and who may act on it. */
  currentApprovalStage?: HrApprovalStageKey | null;
  currentApprovalStageLabel?: string;
  pendingApproverIds?: string[];
  approvalRuleId?: string | null;
  approvalRuleName?: string;
  approvalStages?: HrApprovalStage[];
  approvalStageIndex?: number;
  fastTrack?: boolean;

  submittedAt?: Timestamp | null;
  approvedAt?: Timestamp | null;
  rejectedAt?: Timestamp | null;
  rejectionReason?: string;

  primaryRecruiterId?: string;
  primaryRecruiterName?: string;
  secondaryRecruiterId?: string;
  secondaryRecruiterName?: string;
  recruiterAssignedAt?: Timestamp | null;
  targetClosureDate?: string;

  /** Sourcing channels selected for this requirement (spec section 18). */
  sourcingChannels?: RecruitmentSourceKind[];
  agencyIds?: string[];
  jobDescriptionId?: string;
  jdPublished?: boolean;

  /**
   * Denormalised counters (see the header note). Maintained by the service for register filtering
   * and dashboard aggregation; recomputed from child collections before any decision that matters.
   */
  applicationCount?: number;
  screeningCount?: number;
  interviewingCount?: number;
  selectedCount?: number;
  offeredCount?: number;
  offerAcceptedCount?: number;
  joinedCount?: number;
  cancelledPositions?: number;

  /** SLA state, refreshed by the escalation cron (spec sections 40, 41). */
  slaTargetDays?: number;
  slaStartedAt?: Timestamp | null;
  slaHeldDays?: number;
  slaConsumedPercent?: number;
  slaState?: 'Not started' | 'On track' | 'Due soon' | 'Overdue';
  escalationsSent?: number[];

  holdReason?: RequirementHoldReason | null;
  holdRemarks?: string;
  heldAt?: Timestamp | null;
  heldBy?: string;

  closureType?: 'Fully Filled' | 'Partially Filled' | 'Cancelled' | 'Expired';
  closureReason?: string;
  closedAt?: Timestamp | null;
  closedBy?: string;
  closedByName?: string;

  cancellationReason?: string;
  cancelledAt?: Timestamp | null;

  notes?: string;

  /**
   * The questions this requirement's screening link asks, instead of HR Settings › Screening's
   * (src/lib/hr-recruitment-automation.ts). Written by /api/hr/screening/questions only.
   */
  screeningQuestions?: ScreeningQuestion[] | null;
  screeningQuestionsUpdatedAt?: string | null;
  screeningQuestionsUpdatedByName?: string | null;
}

/** One decision on one approval stage (spec sections 14, 57). */
export interface HrRequirementApproval extends HrAuditFields {
  id: string;
  organizationId: string;
  requirementId: string;
  requirementNumber?: string;
  stageKey: HrApprovalStageKey;
  stageLabel: string;
  stageIndex: number;
  action: 'Approve' | 'Reject' | 'Send Back' | 'Request Clarification' | 'Forward' | 'Delegate' | 'Approve With Condition';
  approverId: string;
  approverName: string;
  /** Set when the acting user is not the assigned approver — a delegate or a forward. */
  onBehalfOfId?: string;
  onBehalfOfName?: string;
  forwardedToId?: string;
  forwardedToName?: string;
  remarks?: string;
  condition?: string;
  /** Business-hours deadline for the stage, from the app's working-hours configuration. */
  dueAt?: Timestamp | null;
  actedAt?: Timestamp | null;
}

/** Job description, versioned (spec section 17). */
export interface JobDescription extends HrAuditFields {
  id: string;
  organizationId: string;
  title: string;
  designation?: string;
  grade?: string;
  /** Set when this JD belongs to a requirement rather than the reusable master. */
  requirementId?: string;
  isMaster?: boolean;
  version: number;
  supersedesId?: string;
  purpose?: string;
  responsibilities?: string[];
  qualification?: string;
  experience?: string;
  technicalSkills?: string[];
  behaviouralSkills?: string[];
  location?: string;
  reportingTo?: string;
  travel?: string;
  employmentType?: EmploymentType;
  /** Published JDs never carry the band unless the organisation opts in (control rule 63.12). */
  showCtcRange?: boolean;
  ctcRangeText?: string;
  status: 'Draft' | 'Pending Approval' | 'Approved' | 'Published' | 'Archived';
  approvedBy?: string;
  approvedByName?: string;
  approvedAt?: Timestamp | null;

  /** A short opening paragraph about the role. */
  summary?: string;
  /** About the company, as the posting shows it. */
  aboutCompany?: string;
  industryExperience?: string;
  preferredSkills?: string[];
  certifications?: string[];
  /** Anything else the position asks for: site work, travel, licences, languages. */
  otherRequirements?: string[];
  /** Drafted by Claude (and then reviewed by HR). */
  aiDrafted?: boolean;
  /** The vacancy as published (careers site, portals, referral board); written by /api/hr/careers. */
  posting?: JobPosting | null;
}

/** A reusable manpower template for a project type (spec sections 50, 51). */
export interface RequirementTemplate extends HrAuditFields {
  id: string;
  organizationId: string;
  name: string;
  description?: string;
  projectType?: string;
  active?: boolean;
  lines: Array<{
    designation: string;
    grade?: string;
    quantity: number;
    employmentType?: EmploymentType;
    priority?: RequirementPriority;
    minExperienceYears?: number;
    qualification?: string;
  }>;
}

/* ------------------------------------------------------------------------------------------------
 * Candidate and application (spec sections 19–23)
 * ---------------------------------------------------------------------------------------------- */

export interface Candidate extends HrAuditFields {
  id: string;
  organizationId: string;
  candidateNumber: string;
  /** The candidate's document upload link (src/lib/hr-document-portal.ts); written by the server only. */
  documentPortal?: CandidateDocumentPortal | null;
  name: string;
  mobile: string;
  alternateMobile?: string;
  email: string;
  dateOfBirth?: string;
  gender?: string;
  /** Collected late, at pre-joining; used for duplicate detection when present (§20). */
  pan?: string;
  /** Postal address, for the offer letter's To-block. */
  address?: string;

  currentCompany?: string;
  currentDesignation?: string;
  currentLocation?: string;
  locationId?: string;
  preferredLocations?: string[];
  totalExperienceYears?: number;
  relevantExperienceYears?: number;
  currentCtc?: number;
  expectedCtc?: number;
  noticePeriodDays?: number;
  qualification?: string;
  specialization?: string;
  skills?: string[];

  /** A link to a job portal or shared drive. An uploaded resume is `resumeFileId` instead. */
  resumeUrl?: string;
  /** An uploaded resume (src/lib/hr-resume.ts): opened through `/api/hr/resumes/[id]`. */
  resumeFileId?: string;
  resumeFileName?: string;
  resumeFileSize?: number;
  resumeContentType?: string;
  documents?: HrAttachment[];

  source: RecruitmentSourceKind;
  sourceDetail?: string;
  agencyId?: string;
  agencyName?: string;
  referredByEmployeeId?: string;
  referredByEmployeeName?: string;
  /** An internal candidate — an employee applying through IJP (spec section 45). */
  isInternal?: boolean;
  employeeId?: string;

  ownerRecruiterId?: string;
  ownerRecruiterName?: string;

  /** Talent-pool categories this candidate sits in (spec section 48). */
  talentPoolCategories?: string[];
  inTalentPool?: boolean;

  /**
   * Do-not-hire. Deliberately requires a reason and an authoriser: an unexplained blacklist flag on
   * a person's record is both unfair and indefensible if it is ever questioned (spec section 19).
   */
  doNotHire?: boolean;
  doNotHireReason?: string;
  doNotHireBy?: string;
  doNotHireAt?: Timestamp | null;

  applicationCount?: number;
  lastApplicationAt?: Timestamp | null;
  lastRejectionReason?: string;
}

/** Screening record (spec section 23). Embedded on the application; there is one per application. */
export interface ScreeningRecord {
  qualificationMatch?: boolean;
  experienceMatch?: boolean;
  skillMatch?: boolean;
  currentCtc?: number;
  expectedCtc?: number;
  noticePeriodDays?: number;
  locationWilling?: boolean;
  siteWilling?: boolean;
  reasonForChange?: string;
  communicationAssessment?: string;
  interviewAvailability?: string;
  recruiterRecommendation?: string;
  result: ScreeningResult;
  screenedBy: string;
  screenedByName: string;
  screenedAt?: Timestamp | null;
}

export interface CandidateApplication extends HrAuditFields {
  id: string;
  organizationId: string;
  applicationNumber: string;
  requirementId: string;
  requirementNumber: string;
  candidateId: string;
  /** Denormalised for the pipeline board, which reads thousands of cards at once. */
  candidateName: string;
  candidateMobile?: string;
  designation?: string;
  departmentId?: string;
  projectId?: string;

  stage: ApplicationStage;
  /** Every stage the application has reached, so the funnel can be measured (spec section 53). */
  stagesReached?: ApplicationStage[];
  stageChangedAt?: Timestamp | null;
  stageChangedBy?: string;
  previousStage?: ApplicationStage;

  source: RecruitmentSourceKind;
  sourceDetail?: string;
  agencyId?: string;
  recruiterId?: string;
  recruiterName?: string;

  screening?: ScreeningRecord | null;

  interviewCount?: number;
  latestInterviewScore?: number;
  panelRecommendation?: string;

  selectionProposalId?: string;
  offerId?: string;
  joiningRecordId?: string;

  exitReason?: string;
  exitRemarks?: string;
  exitedAt?: Timestamp | null;

  /** Internal-candidate route (spec section 45). */
  isInternal?: boolean;
  currentManagerApproved?: boolean;
  receivingHodApproved?: boolean;

  appliedAt?: Timestamp | null;

  /** The resume read against the requirement by Claude; written by /api/hr/ai/resume-analysis. */
  aiAnalysis?: ResumeAnalysis | null;
  /** Why the last analysis could not run, when it could not. */
  aiAnalysisError?: string | null;
  /** The candidate's screening link; written by /api/hr/screening/*. */
  screeningInvite?: ScreeningInvite | null;
  /** What the candidate answered on it. */
  screeningAnswers?: ScreeningAnswers | null;
  /** The published vacancy the candidate applied through, and the channel. */
  postingId?: string;
  postingChannel?: JobChannelKey;
}

/* ------------------------------------------------------------------------------------------------
 * Interviews (spec sections 24–26)
 * ---------------------------------------------------------------------------------------------- */

export interface Interview extends HrAuditFields {
  id: string;
  organizationId: string;
  interviewNumber: string;
  requirementId: string;
  requirementNumber?: string;
  applicationId: string;
  candidateId: string;
  candidateName: string;
  designation?: string;

  round: InterviewRound;
  roundNumber: number;
  mode: InterviewMode;
  scheduledAt: string;
  durationMinutes?: number;
  /** The venue, for in-person, walk-in and hybrid interviews. */
  location?: string;
  /** A map link to the venue (Google Maps), sent with it in the invitations. */
  locationMapUrl?: string;
  /** The video link: typed, or the Google Meet link Office Hub created. */
  meetingLink?: string;
  /**
   * Where the candidate sits: at the office or remotely. Absent on interviews scheduled before the
   * question existed — read it through `candidateAttendanceOf`.
   */
  candidateAttendance?: InterviewAttendance | null;
  /**
   * Where each panel member sits, by user id — meaningful on a hybrid interview, where one
   * interviewer is at the office and another joins by video. Read it through
   * `interviewerAttendance`, which falls back to what the mode implies.
   */
  panelAttendance?: Record<string, InterviewAttendance> | null;
  /** What the scheduler chose to email the candidate (see `CandidateInviteChoice`). */
  candidateInvite?: CandidateInviteChoice | null;
  /** The Office Hub meeting raised for this interview (src/lib/hr-interview-meeting.ts). */
  officeHubMeetingId?: string | null;
  /** Why the Office Hub meeting could not be created or updated, when it could not. */
  officeHubError?: string | null;

  interviewerIds: string[];
  interviewerNames?: string[];
  /** Panel size the feedback summary counts against, so "3 of 4 submitted" is answerable. */
  expectedFeedbackCount?: number;

  status: 'SCHEDULED' | 'RESCHEDULED' | 'COMPLETED' | 'CANCELLED' | 'NO_SHOW' | 'FEEDBACK_PENDING';
  rescheduledFromAt?: string;
  rescheduleReason?: string;
  cancellationReason?: string;

  averageScore?: number;
  panelRecommendation?: string;
  hasDissent?: boolean;
  completedAt?: Timestamp | null;

  /** Candidate reminders already emailed, as "<days before>:<YYYY-MM-DD>" (the daily sweep). */
  candidateRemindersSent?: string[];
  /** Panel members already reminded for missing feedback. */
  feedbackRemindedIds?: string[];
}

export interface InterviewFeedback extends HrAuditFields {
  id: string;
  organizationId: string;
  interviewId: string;
  applicationId: string;
  requirementId: string;
  candidateId: string;
  interviewerId: string;
  interviewerName: string;
  interviewerDesignation?: string;

  ratings: InterviewRatings;
  score?: number;
  recommendation: InterviewRecommendation;
  strengths?: string;
  concerns?: string;
  /** Mandatory when the recommendation is Not Recommended (spec section 25). */
  comments?: string;

  submitted: boolean;
  submittedAt?: Timestamp | null;
  /** Append-only revisions (control rule 63.6): a correction points at what it supersedes. */
  revisionOf?: string;
  revisionNumber?: number;
  revisionReason?: string;
  revisionAuthorisedBy?: string;
}

/* ------------------------------------------------------------------------------------------------
 * Selection and compensation (spec sections 27, 28)
 * ---------------------------------------------------------------------------------------------- */

export interface SelectionProposal extends HrAuditFields {
  id: string;
  organizationId: string;
  proposalNumber: string;
  requirementId: string;
  requirementNumber?: string;
  applicationId: string;
  candidateId: string;
  candidateName: string;

  designation: string;
  grade: string;
  departmentId?: string;
  departmentName?: string;
  projectId?: string;
  projectName?: string;
  locationId?: string;
  location?: string;
  reportingToId?: string;
  reportingToName?: string;

  currentCtc?: number;
  expectedCtc?: number;
  proposedCtc: number;
  increasePercent?: number;
  budgetedCtc?: number;
  bandMin?: number;
  bandMax?: number;
  ctcVariancePercent?: number;
  ctcAboveBand?: boolean;

  proposedJoiningDate?: string;
  noticePeriodDays?: number;
  relocationRequired?: boolean;
  relocationSupport?: string;
  specialConditions?: string;

  interviewScore?: number;
  panelRecommendation?: string;
  hasDissent?: boolean;

  status: 'DRAFT' | 'PENDING_COMPENSATION_APPROVAL' | 'APPROVED' | 'REJECTED' | 'WITHDRAWN' | 'OFFERED';
  compensationApprovalId?: string;
  compensationApprovalStatus?: CompensationApprovalStatus;
  /** What the approval chain actually cleared; supersedes the band for the offer (rule 63.5). */
  approvedCtc?: number;
  approvedAt?: Timestamp | null;
  rejectionReason?: string;
  /**
   * Set when compensation approval is switched off and HR entered the CTC itself
   * (Selection & Compensation › Enter CTC), instead of an approval chain deciding it.
   */
  compensationEnteredBy?: string;
  compensationEnteredByName?: string;
  compensationEnteredAt?: Timestamp | null;
  compensationRemarks?: string;
}

/**
 * The people an approval chain resolves against, copied from the requirement when the approval is
 * raised. Nulls rather than missing keys, because Firestore refuses `undefined`.
 */
export interface HrApproverContextSnapshot {
  departmentId: string | null;
  projectId: string | null;
  departmentHodId: string | null;
  projectHeadId: string | null;
  requestingManagerId: string | null;
}

export interface CompensationApproval extends HrAuditFields {
  id: string;
  organizationId: string;
  requirementId: string;
  selectionProposalId: string;
  candidateId: string;
  candidateName: string;

  proposedCtc: number;
  budgetedCtc?: number;
  bandMax?: number;
  variancePercent?: number;
  justification?: string;

  stages: HrApprovalStage[];
  stageIndex: number;
  currentStageKey?: HrApprovalStageKey | null;
  currentStageLabel?: string;
  pendingApproverIds?: string[];
  /** The requirement's people, kept so later stages resolve the same way the first did. */
  approverContext?: HrApproverContextSnapshot;
  status: CompensationApprovalStatus;
  approvedCtc?: number;
  decidedAt?: Timestamp | null;
  decisionRemarks?: string;
  /** Why a pending approval was closed without a decision (status WITHDRAWN), and by whom. */
  closedReason?: string;
  closedBy?: string;
  closedByName?: string;
  closedAt?: Timestamp | null;
}

/* ------------------------------------------------------------------------------------------------
 * Offer, pre-joining and joining (spec sections 29–36)
 * ---------------------------------------------------------------------------------------------- */

export interface HrOffer extends HrAuditFields {
  id: string;
  organizationId: string;
  offerNumber: string;
  requirementId: string;
  requirementNumber?: string;
  applicationId: string;
  candidateId: string;
  candidateName: string;
  candidateEmail?: string;
  candidateMobile?: string;
  selectionProposalId?: string;

  designation: string;
  jobTitle?: string;
  grade: string;
  departmentId?: string;
  departmentName?: string;
  projectId?: string;
  projectName?: string;
  locationId?: string;
  location?: string;
  reportingToId?: string;
  reportingToName?: string;
  employmentType: EmploymentType;

  offeredCtc: number;
  ctcBreakup?: Array<{ component: string; annualAmount: number; monthlyAmount?: number }>;
  joiningBonus?: number;
  probationMonths?: number;
  employmentConditions?: string;
  specialConditions?: string;

  joiningDate: string;
  validUntil?: string;

  templateId?: string;
  letterHtml?: string;
  letterUrl?: string;
  /**
   * The offer letter as HR set it (src/lib/hr-offer-letter.ts), with a copy of the template as it was.
   * Saved from the letter page, or on sending; fixed once the offer is sent.
   */
  letter?: OfferLetterEdition & { savedAt?: Timestamp | null; savedBy?: string; savedByName?: string };

  status: OfferStatus;
  /** Approval chain for the letter itself, where the organisation requires one (§29). */
  approvalStages?: HrApprovalStage[];
  approvalStageIndex?: number;
  /** The stage now waiting, when the offer is pending approval. */
  currentApprovalStage?: HrApprovalStageKey | null;
  currentApprovalStageLabel?: string;
  /** The requirement's people, kept so later stages resolve the same way the first did. */
  approverContext?: HrApproverContextSnapshot;
  pendingApproverIds?: string[];
  approvedBy?: string;
  approvedByName?: string;
  approvedAt?: Timestamp | null;

  sentAt?: Timestamp | null;
  sentToEmail?: string;
  /** The offer email (POST /api/hr/offer/email): the last delivery, or why the last attempt failed. */
  emailSentAt?: Timestamp | null;
  emailSentByName?: string;
  emailCount?: number;
  emailError?: string;
  emailFailedAt?: Timestamp | null;
  /** Token behind the candidate's secure link (spec section 30). */
  portalToken?: string;
  portalTokenExpiresAt?: Timestamp | null;
  viewedAt?: Timestamp | null;

  respondedAt?: Timestamp | null;
  acceptanceDeclaration?: string;
  acceptanceIp?: string;
  signedOfferUrl?: string;
  rejectionReason?: string;
  withdrawalReason?: string;
  expiredAt?: Timestamp | null;
}

/** One line of the pre-joining checklist (spec sections 31, 32). */
/**
 * One requested document. Raised by the pre-joining checklist, by HR on the candidate's documents
 * page, or by the candidate on their upload page — at any stage, so `offerId` and
 * `joiningRecordId` are absent on one requested before an offer. The portal fields (level, note,
 * file counts, files) are in `PortalDocumentFields`.
 */
export interface PreJoiningDocument extends HrAuditFields, PortalDocumentFields {
  id: string;
  organizationId: string;
  requirementId: string;
  applicationId: string;
  candidateId: string;
  offerId?: string;
  joiningRecordId?: string;

  documentType: string;
  mandatory: boolean;
  status: DocumentVerificationStatus;
  fileUrl?: string;
  fileName?: string;
  uploadedAt?: Timestamp | null;
  uploadedBy?: string;

  verifiedBy?: string;
  verifiedByName?: string;
  verifiedAt?: Timestamp | null;
  /** HR's note back to the candidate, e.g. "relieving letter unclear" (spec section 32). */
  verificationRemarks?: string;
  waiverReason?: string;
}

export interface JoiningRecord extends HrAuditFields {
  id: string;
  organizationId: string;
  joiningNumber: string;
  requirementId: string;
  requirementNumber?: string;
  applicationId: string;
  candidateId: string;
  candidateName: string;
  offerId?: string;

  designation: string;
  grade: string;
  departmentId?: string;
  departmentName?: string;
  projectId?: string;
  projectName?: string;
  locationId?: string;
  location?: string;
  reportingToId?: string;
  reportingToName?: string;
  employmentType?: EmploymentType;
  ctc?: number;

  plannedJoiningDate: string;
  revisedJoiningDate?: string;
  actualJoiningDate?: string;
  status: JoiningStatus;

  documentsReady?: boolean;
  documentCompletionPercent?: number;
  remindersSent?: number[];

  /** Set when the candidate becomes an employee (spec sections 35, 36). */
  employeeId?: string;
  employeeCode?: string;
  employeeCreatedAt?: Timestamp | null;
  /** The post-joining triggers of section 36, ticked off as each is completed. */
  onboarding?: {
    employeeMasterCreated?: boolean;
    officialEmailRequested?: boolean;
    attendanceEnrolled?: boolean;
    payrollActivated?: boolean;
    reportingHierarchySet?: boolean;
    appLoginCreated?: boolean;
    inductionScheduled?: boolean;
  };

  postponementReason?: string;
  notJoinedReason?: string;
  confirmedBy?: string;
  confirmedByName?: string;
  confirmedAt?: Timestamp | null;

  /** The appointment letter as issued (HR Settings › Appointment letter is its template). */
  appointmentLetter?: OfferLetterEdition & { savedAt?: Timestamp | null; savedBy?: string; savedByName?: string };
  /** The appointment letter's email: where it last went, when, by whom; why the last one failed. */
  appointmentEmailSentTo?: string;
  appointmentEmailSentAt?: Timestamp | null;
  appointmentEmailSentByName?: string;
  appointmentEmailCount?: number;
  appointmentEmailError?: string;
}

/** Joining statuses whose appointment letter can no longer be saved or emailed. */
export const APPOINTMENT_LETTER_CLOSED_STATUSES: ReadonlyArray<JoiningRecord['status']> = ['NOT_JOINED', 'OFFER_CANCELLED'];

/* ------------------------------------------------------------------------------------------------
 * Agencies, referrals, talent pool, costs (spec sections 46–48, 52)
 * ---------------------------------------------------------------------------------------------- */

export interface RecruitmentAgency extends HrAuditFields {
  id: string;
  organizationId: string;
  agencyNumber?: string;
  name: string;
  contactPerson?: string;
  mobile?: string;
  email?: string;
  address?: string;
  gstin?: string;

  agreementRef?: string;
  agreementUrl?: string;
  validFrom?: string;
  validUntil?: string;
  permittedRoles?: string[];
  /** Percentage of annual CTC, or a flat fee — whichever the agreement uses. */
  feeType?: 'Percentage of CTC' | 'Flat Fee';
  feePercent?: number;
  flatFee?: number;
  replacementGuaranteeDays?: number;
  paymentTermsDays?: number;

  status: 'Active' | 'Inactive' | 'Blacklisted';
  /** Denormalised performance, refreshed when an application from this agency moves stage. */
  submittedCount?: number;
  shortlistedCount?: number;
  interviewedCount?: number;
  offeredCount?: number;
  joinedCount?: number;
  invoiceDueAmount?: number;
  notes?: string;
}

export interface EmployeeReferral extends HrAuditFields {
  id: string;
  organizationId: string;
  referralNumber: string;
  requirementId?: string;
  requirementNumber?: string;
  referredByEmployeeId: string;
  referredByEmployeeName: string;
  referredByUserId?: string;

  candidateName: string;
  candidateMobile: string;
  candidateEmail?: string;
  relationship?: string;
  resumeUrl?: string;
  remarks?: string;

  candidateId?: string;
  applicationId?: string;
  status: 'SUBMITTED' | 'ACCEPTED' | 'DUPLICATE' | 'REJECTED' | 'JOINED' | 'REWARD_DUE' | 'REWARD_PAID';
  rewardAmount?: number;
  rewardPaidAt?: Timestamp | null;
}

export interface TalentPoolEntry extends HrAuditFields {
  id: string;
  organizationId: string;
  candidateId: string;
  candidateName: string;
  category: string;
  designation?: string;
  skills?: string[];
  totalExperienceYears?: number;
  locationId?: string;
  location?: string;
  /** Why they are in the pool rather than hired — a rejection reason worth remembering. */
  addedReason?: string;
  sourceRequirementId?: string;
  addedAt?: Timestamp | null;
  active?: boolean;
}

export interface RecruitmentCost extends HrAuditFields {
  id: string;
  organizationId: string;
  requirementId?: string;
  requirementNumber?: string;
  candidateId?: string;
  head: RecruitmentCostHead;
  amount: number;
  incurredOn: string;
  agencyId?: string;
  invoiceRef?: string;
  remarks?: string;
}

/* ------------------------------------------------------------------------------------------------
 * Activity log and escalations (spec sections 41, 57)
 * ---------------------------------------------------------------------------------------------- */

export type HrEntityType =
  | 'requirement'
  | 'manpowerPlan'
  | 'candidate'
  | 'application'
  | 'interview'
  | 'feedback'
  | 'selection'
  | 'compensation'
  | 'offer'
  | 'preJoining'
  | 'joining'
  | 'agency'
  | 'referral'
  | 'jobDescription'
  | 'settings';

export interface HrActivity {
  id: string;
  organizationId: string;
  entityType: HrEntityType;
  entityId: string;
  /** Set on every child record too, so a requirement's activity tab is a single query. */
  requirementId?: string | null;
  action: string;
  summary: string;
  oldValue?: Record<string, unknown> | null;
  newValue?: Record<string, unknown> | null;
  userId: string;
  userName: string;
  remarks?: string;
  createdAt?: Timestamp | null;
}

export interface HrEscalationLog {
  id: string;
  organizationId: string;
  requirementId: string;
  requirementNumber?: string;
  atPercent: number;
  label?: string;
  notified: string[];
  notifiedUserIds?: string[];
  consumedPercent: number;
  createdAt?: Timestamp | null;
}

/* ------------------------------------------------------------------------------------------------
 * Settings (spec section 58)
 * ---------------------------------------------------------------------------------------------- */

/**
 * How interviews become Office Hub meetings: in person (a venue), online (a Google Meet link) or
 * hybrid (both), with the panel as participants and the candidate invited as a guest.
 */
export interface HrInterviewOfficeHubSettings {
  /** Create an Office Hub meeting for each interview (the schedule form can still opt one out). */
  enabled: boolean;
  /** For online and hybrid interviews with no link typed, have Office Hub create a Google Meet link. */
  createMeetLink: boolean;
  /**
   * Email the candidate about the interview by default. Off: the schedule form starts at "Don't
   * email" — the scheduler can still choose to email them.
   */
  inviteCandidate: boolean;
  /** How the form pre-answers "send the meeting link to the candidate?" (see `CandidateLinkDefault`). */
  candidateLinkDefault: CandidateLinkDefault;
  /** Where the candidate sits on a new interview, before the scheduler changes it. */
  defaultCandidateAttendance: InterviewAttendance;
  /** Where each panel member sits on a new hybrid interview, before the scheduler changes it. */
  defaultPanelAttendance: InterviewAttendance;
  /**
   * What the candidate's email calls the interview, instead of the panel's "Interview: <candidate> —
   * <round>". Tokens: {designation} {round} {candidate} {requirement}.
   */
  candidateEmailTitle: string;
  /**
   * Email the invitation (Google Calendar's, or Office Hub's own) to the panel. The candidate's email
   * follows the schedule form's own question, not this switch.
   */
  emailInvitations: boolean;
  /** Who may join the video call: only those invited, or anyone with the link. */
  joinAccess: 'invited' | 'open';
  /** Reminders to the panel, in minutes before the interview. */
  reminderOffsets: number[];
  /** The Office Hub meeting type interviews are filed under. */
  meetingType: string;
  /** Filled in as the venue of a new in-person or hybrid interview. */
  defaultVenue: string;
  /**
   * A Google Maps link to the default venue, filled in beside it on a new interview and sent with the
   * address in the candidate's and the panel's invitations.
   */
  venueMapUrl: string;
}

export const DEFAULT_INTERVIEW_OFFICE_HUB_SETTINGS: HrInterviewOfficeHubSettings = {
  enabled: true,
  createMeetLink: true,
  inviteCandidate: true,
  candidateLinkDefault: 'auto',
  defaultCandidateAttendance: 'office',
  defaultPanelAttendance: 'office',
  candidateEmailTitle: 'Interview for {designation} — {round}',
  emailInvitations: true,
  joinAccess: 'invited',
  reminderOffsets: [1440, 60],
  meetingType: 'Interview',
  defaultVenue: 'Siddhartha Engineering Limited, Plot No 1015, NH-5, Nayapalli, Bhubaneswar, Odisha 751012',
  venueMapUrl: 'https://maps.app.goo.gl/SnmtBCmnHbS6m83M7',
};

export interface HrSettings {
  organizationId: string;
  general: {
    /** Mandatory justification for headcount-adding requirement types (spec section 10). */
    requireJustificationForNewPositions: boolean;
    /** Block a requirement that pushes past sanctioned strength, rather than routing it up. */
    blockAboveSanctionedStrength: boolean;
    warnOnDuplicateRequirement: boolean;
    allowEmergencyRequirements: boolean;
    /**
     * Add candidate › Scan resume: Claude reads an uploaded resume and fills the form for HR to check
     * (src/lib/hr-resume-scan.ts). Also needs the server's Claude API key.
     */
    resumeScanning: boolean;
    /** Requirement auto-expires this many days past its target closure date; 0 disables it. */
    autoExpireAfterDays: number;
    defaultTargetClosureDays: number;
    /**
     * Employee-code format for section 36's code generation — `E10023` by default, matching the
     * codes already in the employee master. HR can still type a code manually at confirmation; this
     * is what gets allocated when they don't.
     */
    employeeCodePrefix: string;
    employeeCodeStart: number;
    employeeCodeWidth: number;
  };
  approvals: {
    /**
     * Requirement approval on or off. Off, a submitted requirement is approved on the spot and goes
     * straight to recruiter assignment; requirements already waiting keep their approvers.
     */
    enabled: boolean;
    /**
     * The approval matrix of sections 12 and 13. Held in the settings document rather than its own
     * collection because it is read on every submission and edited rarely, and one document read
     * beats a query per requirement.
     */
    rules: HrApprovalRule[];
    /** Applied when no rule in the matrix matches — never leave a chain empty (§12). */
    fallbackStages: HrApprovalStage[];
    /** A stage's default turnaround in business hours, for deadline calculation. */
    defaultStageTatHours: number;
    /** What an approver may do besides Approve (spec section 14). */
    actions: ApprovalAction[];
    /** Actions that cannot be recorded without a reason. */
    remarksRequiredFor: ApprovalAction[];
    /** Whether the requesting manager's own stage is skipped when they raised it themselves. */
    skipSelfApproval: boolean;
  };
  sla: {
    targets: SlaTargets;
    /** Section 42 — whether time on hold stops the SLA clock. */
    pauseOnHold: boolean;
    escalationLadder: EscalationLevel[];
    escalationEnabled: boolean;
  };
  compensation: {
    /**
     * Whether CTC is typed and shown as the annual or the monthly figure (see hr-ctc.ts). Stored
     * figures are always annual; this changes only the screens.
     */
    ctcBasis: HrCtcBasis;
    /**
     * Compensation approval on or off. Off, a proposal above the band is still flagged, but it is
     * approved at the proposed CTC and the offer can go out up to that figure.
     */
    approvalEnabled: boolean;
    /** Percentage above the band a recruiter may offer without routing an approval (§9). */
    tolerancePercent: number;
    /** Stages the compensation approval walks when the tolerance is breached (§28). */
    approvalStages: HrApprovalStage[];
    requireApprovalForBelowBand: boolean;
  };
  offers: {
    defaultValidityDays: number;
    requireOfferApproval: boolean;
    approvalStages: HrApprovalStage[];
    /** Candidate-facing portal for acceptance (spec section 30). */
    enableCandidatePortal: boolean;
    portalTokenValidityDays: number;
    requireSignedCopy: boolean;
    /** The offer letter template (HR Settings › Offer letter). */
    letter: OfferLetterTemplate;
    /** The appointment letter template (HR Settings › Appointment letter), issued from Joining. */
    appointmentLetter: OfferLetterTemplate;
    /** The email that takes the offer to the candidate (HR Settings › Offers › Offer email). */
    email: HrOfferEmailSettings;
    /** The email that takes the appointment letter to the candidate (HR Settings › Appointment letter). */
    appointmentEmail: HrOfferEmailSettings;
  };
  documents: {
    /** What every new joiner is asked for; level, note and file counts per document. */
    checklist: DocumentChecklistEntry[];
    /** The candidate upload link (HR Settings › Documents). */
    portal: HrDocumentPortalSettings;
    reminderDays: number[];
    /** Block confirming a joining while a mandatory document is outstanding. */
    blockJoiningOnPendingDocuments: boolean;
  };
  interviews: {
    /** Office Hub meetings for interviews (HR Settings › Interviews). */
    officeHub: HrInterviewOfficeHubSettings;
    /** The candidate's designed interview email (src/lib/hr-interview-email.ts). */
    email: HrInterviewEmailSettings;
    rounds: InterviewRound[];
    /** Whether the author may correct their own submitted feedback (control rule 63.6). */
    allowAuthorFeedbackRevision: boolean;
    requireCommentsOnRejection: boolean;
    feedbackReminderHours: number;
    /** Availability, reminders and the round plan (HR Settings › AI & automation). */
    planning: HrInterviewPlanningSettings;
  };
  /** Claude in recruitment: JD drafting, resume analysis, screening questions (AI & automation). */
  ai: HrAiSettings;
  /** Careers website, job portals and the referral board (AI & automation). */
  careers: HrCareersSettings;
  /** Screening without calling: the candidate's question link (AI & automation). */
  screening: HrScreeningSettings;
  notifications: {
    requirementSubmitted: boolean;
    approvalRequested: boolean;
    requirementApproved: boolean;
    requirementRejected: boolean;
    recruiterAssigned: boolean;
    slaApproaching: boolean;
    requirementOverdue: boolean;
    candidateAssigned: boolean;
    interviewScheduled: boolean;
    interviewFeedbackPending: boolean;
    candidateSelected: boolean;
    compensationApprovalRequired: boolean;
    offerApproved: boolean;
    offerAccepted: boolean;
    offerRejected: boolean;
    documentsPending: boolean;
    joiningApproaching: boolean;
    candidateJoined: boolean;
    candidateNoShow: boolean;
    requirementFulfilled: boolean;
    requirementCancelled: boolean;
  };
  referrals: {
    enabled: boolean;
    rewardAmount: number;
    /** Days the referred candidate must stay before the reward becomes payable. */
    rewardAfterDays: number;
  };
  /**
   * HR-owned masters only.
   *
   * Department, project/site and location are deliberately absent: they come from the app-wide
   * `departments` and `projects` collections that Settings → Manage Department and Manage Project
   * maintain, and every HR screen reads them from there through `useHrConfig`. A second copy kept
   * here would drift from the one Payroll, Attendance and the project modules use, and "which
   * department list is right" is not a question this module should be able to raise. Location follows
   * the selected project for the same reason (spec section 58 — "Project Integration", not "Project
   * Master").
   */
  masters: {
    grades: string[];
    /** Grades treated as senior management by the approval matrix (spec section 13). */
    seniorManagementGrades: string[];
    designations: string[];
    qualifications: string[];
    skills: string[];
    talentPoolCategories: string[];
    ctcBands: Array<{ grade: string; min: number; max: number }>;
  };
  /**
   * Field control: HR's choices for every form's fields (shown, required, label, help), keyed by
   * form then field. Only changes are stored; see `src/lib/hr-field-control.ts`.
   */
  fields: HrFieldOverrides;
}

/** Section 48's pool categories, as shipped. */
export const DEFAULT_TALENT_POOL_CATEGORIES = [
  'Project Manager',
  'Electrical',
  'Civil',
  'Transmission',
  'Substation',
  'Safety',
  'Accounts',
  'HR',
  'Administration',
  'Testing & Commissioning',
  'Design & Engineering',
  'Planning & Billing',
  'Quality (QA/QC)',
  'Procurement & Stores',
  'Survey',
  'Site Supervision',
  'Skilled Workmen',
];

/**
 * The masters as shipped — an EHV transmission and substation EPC organisation's usual lists, so the
 * pickers work before anyone opens HR Settings › Masters. Every list is HR's to change there; a list
 * never saved, or saved empty, falls back to these (`loadHrSettings`).
 *
 * Grades: T trainee · W workmen (W1 skilled, W2 semi-skilled, W3 unskilled) · S staff/supervisory ·
 * E engineers/executives · M management (M1 assistant manager … M7 director).
 */
export const DEFAULT_GRADES = [
  'T1', 'W3', 'W2', 'W1', 'S1', 'S2', 'S3', 'E1', 'E2', 'E3', 'E4', 'M1', 'M2', 'M3', 'M4', 'M5', 'M6', 'M7',
];

/** General manager and above route through the senior-management approval rule. */
export const DEFAULT_SENIOR_MANAGEMENT_GRADES = ['M5', 'M6', 'M7'];

export const DEFAULT_DESIGNATIONS = [
  // Project leadership
  'Project Director', 'Project Manager', 'Deputy Project Manager', 'Construction Manager', 'Site In-charge',
  'Site Supervisor (Project)',
  // Engineering on site
  'Senior Engineer (Electrical)', 'Site Engineer (Electrical)', 'Senior Engineer (Civil)', 'Site Engineer (Civil)',
  'Testing & Commissioning Engineer', 'Protection Engineer', 'SCADA Engineer', 'Graduate Engineer Trainee',
  'Diploma Engineer Trainee',
  // Design, planning and commercial
  'Design Engineer (Electrical)', 'Design Engineer (Civil / Structural)', 'Draughtsman (AutoCAD)', 'Planning Manager',
  'Planning Engineer', 'Billing Engineer', 'Estimation & Tendering Engineer', 'Contracts Manager', 'Commercial Manager',
  // Quality, safety and survey
  'QA/QC Manager', 'QA/QC Engineer', 'HSE Manager', 'Safety Officer', 'Safety Supervisor', 'Surveyor',
  // Supervision and trades
  'Supervisor (Erection)', 'Supervisor (Stringing)', 'Supervisor (Civil)', 'Foreman', 'Line Foreman', 'Electrician',
  'Lineman', 'Fitter', 'Welder', 'Crane Operator', 'Driver', 'Helper',
  // Stores, procurement and support
  'Store In-charge', 'Store Keeper', 'Procurement Manager', 'Purchase Executive', 'Liaison Officer',
  'Accounts Manager', 'Accountant', 'Accounts Executive', 'HR Manager', 'HR Executive', 'Admin Executive',
  'IT Executive', 'Office Assistant', 'Security Guard',
];

export const DEFAULT_QUALIFICATIONS = [
  '10th (Matriculation)', '12th (Intermediate)', 'ITI (Electrician)', 'ITI (Wireman)', 'ITI (Fitter)', 'ITI (Welder)',
  'Diploma in Electrical Engineering', 'Diploma in Civil Engineering', 'Diploma in Mechanical Engineering',
  'B.E. / B.Tech (Electrical)', 'B.E. / B.Tech (Electrical & Electronics)', 'B.E. / B.Tech (Civil)',
  'B.E. / B.Tech (Mechanical)', 'M.E. / M.Tech (Power Systems)', 'M.E. / M.Tech (Structural)', 'B.Sc', 'M.Sc', 'B.Com',
  'M.Com', 'B.A.', 'M.A.', 'BBA', 'BCA', 'MCA', 'MBA (HR)', 'MBA (Finance)', 'MBA (Operations)', 'PG Diploma in HR / MSW',
  'CA', 'CMA', 'NEBOSH / Diploma in Industrial Safety', 'Any Graduate', 'Any Postgraduate',
];

export const DEFAULT_SKILLS = [
  'EHV Transmission Line Construction', 'Tower Erection', 'Conductor Stringing', 'Tower Foundation', 'Route & Check Survey',
  'Tower Spotting (PLS-CADD)', 'Right of Way (RoW) Handling', 'Substation Construction (AIS)', 'GIS Substation',
  'Switchyard Erection', 'Transformer Erection & Testing', 'Testing & Commissioning', 'Protection & Relay Testing',
  'SCADA & Automation', 'Cable Laying & Jointing', 'Earthing Systems', 'Civil Works Supervision', 'Concrete Works',
  'Steel Structure Erection', 'AutoCAD', 'STAAD Pro', 'Primavera P6', 'MS Project', 'Billing & Measurement',
  'Quantity Surveying', 'Estimation & Tendering', 'QA/QC Inspection', 'HSE / Safety Management', 'Work Permit System',
  'Material Management', 'Vendor Management', 'Liaison with Utilities', 'Client Coordination', 'Labour Management',
  'Tally ERP', 'SAP', 'GST Compliance', 'MS Excel', 'Payroll & Statutory Compliance', 'Recruitment', 'Crane Operation',
  'Driving (HMV / LMV)', 'Electrical Wiring', 'Welding', 'Fitting',
];

/** Section 31's checklist, as shipped. Organisations edit it in settings. */
export const DEFAULT_DOCUMENT_CHECKLIST: HrSettings['documents']['checklist'] = [
  { documentType: 'Aadhaar', mandatory: true, level: 'priority', note: 'Front and back', minFiles: 1, maxFiles: 2 },
  { documentType: 'PAN', mandatory: true, level: 'priority', minFiles: 1, maxFiles: 1 },
  { documentType: 'Photograph', mandatory: true, level: 'priority', note: 'Passport size, plain background', minFiles: 1, maxFiles: 1 },
  { documentType: 'Bank Details', mandatory: true, level: 'mandatory', note: 'Cancelled cheque or passbook first page', minFiles: 1, maxFiles: 2 },
  { documentType: 'Education Documents', mandatory: true, level: 'mandatory', note: 'Mark sheets and certificates, highest qualification first', minFiles: 1, maxFiles: 10 },
  { documentType: 'Experience Certificate', mandatory: true, level: 'mandatory', minFiles: 1, maxFiles: 6 },
  { documentType: 'Relieving Letter', mandatory: true, level: 'mandatory', minFiles: 1, maxFiles: 3 },
  { documentType: 'Previous Salary Slips', mandatory: true, level: 'mandatory', note: 'Last three months', minFiles: 3, maxFiles: 6 },
  { documentType: 'UAN', mandatory: false },
  { documentType: 'PF Information', mandatory: false },
  { documentType: 'ESIC Information', mandatory: false },
  { documentType: 'Address Proof', mandatory: true },
  { documentType: 'Medical Fitness', mandatory: false },
  { documentType: 'Background Verification', mandatory: false },
  { documentType: 'Passport / Visa', mandatory: false },
  { documentType: 'Safety Certification', mandatory: false },
];

/**
 * The default approval matrix — section 13's table, expressed as rules.
 *
 * Stages resolve through `Reporting-based` and `Role-based` assignment wherever possible rather than
 * naming users, so a fresh organisation has a working chain before anyone opens the configuration
 * screen. Ordered from most to least specific for readability; `resolveRequirementApprovalChain`
 * scores rather than trusting this order, so inserting a rule cannot silently shadow another.
 */
export const DEFAULT_HR_APPROVAL_RULES: HrApprovalRule[] = [
  {
    id: 'default-senior-management',
    name: 'Senior management hiring',
    order: 10,
    when: { seniorManagement: true },
    stages: [
      { key: 'DEPARTMENT_HOD', assignmentType: 'Reporting-based', reportingSource: 'department-hod', tatHours: 24 },
      { key: 'HR_HEAD', assignmentType: 'Role-based', roles: ['HR Head'], tatHours: 24 },
      { key: 'DIRECTOR_HR', assignmentType: 'Role-based', roles: ['Director HR'], tatHours: 48 },
      { key: 'MD_ED', assignmentType: 'Role-based', roles: ['MD', 'ED', 'Managing Director'], tatHours: 72 },
    ],
  },
  {
    id: 'default-critical-fast-track',
    name: 'Critical hiring fast track',
    order: 20,
    fastTrack: true,
    when: { priorities: ['Critical'] },
    stages: [
      { key: 'DEPARTMENT_HOD', assignmentType: 'Reporting-based', reportingSource: 'department-hod', tatHours: 8 },
      { key: 'HR_HEAD', assignmentType: 'Role-based', roles: ['HR Head'], tatHours: 8 },
    ],
  },
  {
    id: 'default-replacement-with-increase',
    name: 'Replacement with salary increase',
    order: 30,
    when: { requirementTypes: ['Replacement', 'Internal Transfer Replacement'], salaryIncrease: true },
    stages: [
      { key: 'DEPARTMENT_HOD', assignmentType: 'Reporting-based', reportingSource: 'department-hod', tatHours: 24 },
      { key: 'HR_HEAD', assignmentType: 'Role-based', roles: ['HR Head'], tatHours: 24 },
      { key: 'FINANCE', assignmentType: 'Role-based', roles: ['Finance Head', 'Finance'], tatHours: 24 },
      { key: 'DIRECTOR', assignmentType: 'Role-based', roles: ['Director'], tatHours: 48 },
    ],
  },
  {
    id: 'default-replacement',
    name: 'Replacement within approved salary',
    order: 40,
    when: { requirementTypes: ['Replacement', 'Internal Transfer Replacement'] },
    stages: [
      { key: 'DEPARTMENT_HOD', assignmentType: 'Reporting-based', reportingSource: 'department-hod', tatHours: 24 },
      { key: 'HR_HEAD', assignmentType: 'Role-based', roles: ['HR Head'], tatHours: 24 },
    ],
  },
  {
    id: 'default-contract-manpower',
    name: 'Contract manpower',
    order: 50,
    when: { employmentTypes: ['Contract', 'Fixed Term', 'Casual', 'Deputation'] },
    stages: [
      { key: 'DEPARTMENT_HOD', assignmentType: 'Reporting-based', reportingSource: 'department-hod', tatHours: 24 },
      { key: 'HR_HEAD', assignmentType: 'Role-based', roles: ['HR Head'], tatHours: 24 },
      { key: 'PROJECT_COMMERCIAL', assignmentType: 'Role-based', roles: ['Commercial Head', 'Project Head'], tatHours: 24 },
    ],
  },
  {
    id: 'default-above-sanctioned',
    name: 'Above sanctioned manpower',
    order: 60,
    when: { aboveSanctionedStrength: true },
    stages: [
      { key: 'DEPARTMENT_HOD', assignmentType: 'Reporting-based', reportingSource: 'department-hod', tatHours: 24 },
      { key: 'HR_HEAD', assignmentType: 'Role-based', roles: ['HR Head'], tatHours: 24 },
      { key: 'FINANCE', assignmentType: 'Role-based', roles: ['Finance Head', 'Finance'], tatHours: 24 },
      { key: 'DIRECTOR', assignmentType: 'Role-based', roles: ['Director'], tatHours: 48 },
    ],
  },
  {
    id: 'default-project-within-plan',
    name: 'Project manpower within sanctioned plan',
    order: 70,
    when: { requirementTypes: ['Project Requirement'], withinManpowerPlan: true },
    stages: [
      { key: 'PROJECT_HEAD', assignmentType: 'Reporting-based', reportingSource: 'project-head', tatHours: 24 },
      { key: 'HR_HEAD', assignmentType: 'Role-based', roles: ['HR Head'], tatHours: 24 },
    ],
  },
  {
    id: 'default-new-position',
    name: 'New position',
    order: 80,
    when: { requirementTypes: ['New Position', 'Additional Manpower', 'Expansion', 'Management Requirement'] },
    stages: [
      { key: 'DEPARTMENT_HOD', assignmentType: 'Reporting-based', reportingSource: 'department-hod', tatHours: 24 },
      { key: 'HR_HEAD', assignmentType: 'Role-based', roles: ['HR Head'], tatHours: 24 },
      { key: 'FINANCE', assignmentType: 'Role-based', roles: ['Finance Head', 'Finance'], tatHours: 24 },
      { key: 'DIRECTOR', assignmentType: 'Role-based', roles: ['Director'], tatHours: 48 },
    ],
  },
];

/** The chain used when nothing in the matrix matches — HOD then HR, never nothing. */
export const DEFAULT_FALLBACK_APPROVAL_STAGES: HrApprovalStage[] = [
  { key: 'DEPARTMENT_HOD', assignmentType: 'Reporting-based', reportingSource: 'department-hod', tatHours: 24 },
  { key: 'HR_HEAD', assignmentType: 'Role-based', roles: ['HR Head'], tatHours: 24 },
];

/** Section 28's compensation route. */
export const DEFAULT_COMPENSATION_APPROVAL_STAGES: HrApprovalStage[] = [
  { key: 'HR_HEAD', assignmentType: 'Role-based', roles: ['HR Head'], tatHours: 24 },
  { key: 'FINANCE', assignmentType: 'Role-based', roles: ['Finance Head', 'Finance'], tatHours: 24 },
  { key: 'DIRECTOR', assignmentType: 'Role-based', roles: ['Director'], tatHours: 48 },
];

export const DEFAULT_HR_SETTINGS: HrSettings = {
  organizationId: '',
  general: {
    requireJustificationForNewPositions: true,
    blockAboveSanctionedStrength: false,
    warnOnDuplicateRequirement: true,
    allowEmergencyRequirements: true,
    resumeScanning: true,
    autoExpireAfterDays: 0,
    defaultTargetClosureDays: 30,
    employeeCodePrefix: 'E',
    employeeCodeStart: 10001,
    employeeCodeWidth: 5,
  },
  approvals: {
    enabled: true,
    rules: DEFAULT_HR_APPROVAL_RULES,
    fallbackStages: DEFAULT_FALLBACK_APPROVAL_STAGES,
    defaultStageTatHours: 24,
    actions: DEFAULT_APPROVAL_ACTIONS,
    remarksRequiredFor: APPROVAL_ACTIONS_REQUIRING_REMARKS,
    skipSelfApproval: true,
  },
  sla: {
    targets: DEFAULT_SLA_TARGETS,
    pauseOnHold: true,
    escalationLadder: DEFAULT_ESCALATION_LADDER,
    escalationEnabled: true,
  },
  compensation: {
    ctcBasis: 'annual',
    approvalEnabled: true,
    tolerancePercent: 0,
    approvalStages: DEFAULT_COMPENSATION_APPROVAL_STAGES,
    requireApprovalForBelowBand: false,
  },
  offers: {
    defaultValidityDays: 7,
    requireOfferApproval: true,
    approvalStages: [{ key: 'HR_HEAD', assignmentType: 'Role-based', roles: ['HR Head'], tatHours: 24 }],
    enableCandidatePortal: true,
    portalTokenValidityDays: 15,
    requireSignedCopy: false,
    letter: DEFAULT_OFFER_LETTER_TEMPLATE,
    appointmentLetter: DEFAULT_APPOINTMENT_LETTER_TEMPLATE,
    email: DEFAULT_OFFER_EMAIL_SETTINGS,
    appointmentEmail: DEFAULT_APPOINTMENT_EMAIL_SETTINGS,
  },
  documents: {
    checklist: DEFAULT_DOCUMENT_CHECKLIST,
    portal: DEFAULT_DOCUMENT_PORTAL_SETTINGS,
    reminderDays: [7, 3, 1, 0],
    blockJoiningOnPendingDocuments: false,
  },
  interviews: {
    officeHub: DEFAULT_INTERVIEW_OFFICE_HUB_SETTINGS,
    email: DEFAULT_INTERVIEW_EMAIL_SETTINGS,
    rounds: ['HR Round', 'Technical Round', 'Project Head Round', 'Final Round'],
    allowAuthorFeedbackRevision: false,
    requireCommentsOnRejection: true,
    feedbackReminderHours: 24,
    planning: DEFAULT_HR_INTERVIEW_PLANNING_SETTINGS,
  },
  ai: DEFAULT_HR_AI_SETTINGS,
  careers: DEFAULT_HR_CAREERS_SETTINGS,
  screening: DEFAULT_HR_SCREENING_SETTINGS,
  notifications: {
    requirementSubmitted: true,
    approvalRequested: true,
    requirementApproved: true,
    requirementRejected: true,
    recruiterAssigned: true,
    slaApproaching: true,
    requirementOverdue: true,
    candidateAssigned: true,
    interviewScheduled: true,
    interviewFeedbackPending: true,
    candidateSelected: true,
    compensationApprovalRequired: true,
    offerApproved: true,
    offerAccepted: true,
    offerRejected: true,
    documentsPending: true,
    joiningApproaching: true,
    candidateJoined: true,
    candidateNoShow: true,
    requirementFulfilled: true,
    requirementCancelled: true,
  },
  referrals: {
    enabled: true,
    rewardAmount: 0,
    rewardAfterDays: 180,
  },
  masters: {
    grades: DEFAULT_GRADES,
    seniorManagementGrades: DEFAULT_SENIOR_MANAGEMENT_GRADES,
    designations: DEFAULT_DESIGNATIONS,
    qualifications: DEFAULT_QUALIFICATIONS,
    skills: DEFAULT_SKILLS,
    talentPoolCategories: DEFAULT_TALENT_POOL_CATEGORIES,
    ctcBands: [],
  },
  fields: {},
};

/**
 * Section 51's shipped templates. Both are EPC manpower structures rather than examples: creating a
 * project from one of these is how section 50's bulk requirement generation becomes a single click.
 */
export const DEFAULT_REQUIREMENT_TEMPLATES: Array<Omit<RequirementTemplate, 'id' | 'organizationId'>> = [
  {
    name: '132 KV Transmission Project',
    projectType: 'Transmission Line',
    description: 'Standard site team for a 132 KV transmission line package.',
    active: true,
    lines: [
      { designation: 'Project Manager', quantity: 1, priority: 'Critical', minExperienceYears: 10 },
      { designation: 'Site Engineer', quantity: 4, priority: 'High', minExperienceYears: 3 },
      { designation: 'Supervisor', quantity: 6, priority: 'Normal', minExperienceYears: 2 },
      { designation: 'Surveyor', quantity: 1, priority: 'Normal', minExperienceYears: 2 },
      { designation: 'Safety Officer', quantity: 2, priority: 'High', minExperienceYears: 3 },
      { designation: 'Store Keeper', quantity: 1, priority: 'Normal', minExperienceYears: 2 },
      { designation: 'Accountant', quantity: 1, priority: 'Normal', minExperienceYears: 2 },
      { designation: 'Technician', quantity: 4, priority: 'Normal', minExperienceYears: 1 },
      { designation: 'Helper', quantity: 6, priority: 'Low' },
    ],
  },
  {
    name: '220/33 KV GIS Substation',
    projectType: 'Substation',
    description: 'Standard site team for a 220/33 KV GIS substation package.',
    active: true,
    lines: [
      { designation: 'Project Manager', quantity: 1, priority: 'Critical', minExperienceYears: 12 },
      { designation: 'Substation Engineer', quantity: 3, priority: 'High', minExperienceYears: 5 },
      { designation: 'Testing & Commissioning Engineer', quantity: 2, priority: 'Critical', minExperienceYears: 5 },
      { designation: 'Civil Engineer', quantity: 2, priority: 'High', minExperienceYears: 3 },
      { designation: 'Supervisor', quantity: 4, priority: 'Normal', minExperienceYears: 2 },
      { designation: 'Safety Officer', quantity: 1, priority: 'High', minExperienceYears: 3 },
      { designation: 'Store Keeper', quantity: 1, priority: 'Normal' },
      { designation: 'Accountant', quantity: 1, priority: 'Normal' },
      { designation: 'Technician', quantity: 6, priority: 'Normal', minExperienceYears: 1 },
    ],
  },
];
