/**
 * AI and automation in recruitment (HR Settings › AI & automation): the switches and options of each
 * feature, and the records the features leave on existing documents.
 *
 * Five features, each switched on and off on its own:
 *
 *   1. Job descriptions drafted by AI from the requirement      settings.ai.jdDrafting       hr-jd*.ts
 *   2. Careers website, job portals and the referral board      settings.careers             hr-careers*.ts
 *   3. Resume analysis against the requirement, with evidence    settings.ai.resumeAnalysis   hr-resume-analysis*.ts
 *   4. Screening without calling: a link the candidate fills     settings.screening           hr-screening*.ts
 *   5. Interview planning: availability, reminders, round plan   settings.interviews.planning hr-interview-planning*.ts
 *
 * **Storage.** No feature adds a Firestore collection. A new collection falls under the rules'
 * transitional catch-all, which lets every signed-in user read and write it until the rules are
 * published (firestore.rules, `match /{collection}/{document=**}`). So each feature writes onto a
 * document that already has rules of its own, and only through an Admin-SDK route:
 *
 *   - a job description and its posting → `jobDescriptions/{id}` (browser read-only already);
 *   - the requirement's screening questions → `hrRequirements/{id}.screeningQuestions`;
 *   - the resume analysis, the screening link and its answers → `candidateApplications/{id}`;
 *   - interview reminders sent → `interviews/{id}.candidateRemindersSent`.
 *
 * Pure: only type imports, which node's strip-types erases, so `node --test` can load it.
 */

import type { InterviewRound, RecruitmentSourceKind } from './hr-policy';

/* ------------------------------------------------------------------------------------------------
 * Small helpers
 * ---------------------------------------------------------------------------------------------- */

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

const bool = (value: unknown, fallback: boolean) => (typeof value === 'boolean' ? value : fallback);

const text = (value: unknown, fallback: string, max = 4000) =>
  typeof value === 'string' ? value.slice(0, max) : fallback;

const whole = (value: unknown, fallback: number, min: number, max: number) => {
  const number = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(number) ? Math.min(max, Math.max(min, Math.round(number))) : fallback;
};

const oneOf = <T extends string>(value: unknown, allowed: readonly T[], fallback: T): T =>
  allowed.includes(value as T) ? (value as T) : fallback;

/** Whole days, each from `min` to `max`, unique and in order. */
const dayList = (value: unknown, fallback: number[], min = 0, max = 60) =>
  Array.isArray(value)
    ? Array.from(new Set(value.map(Number).filter(day => Number.isInteger(day) && day >= min && day <= max))).sort((a, b) => a - b)
    : fallback;

/* ------------------------------------------------------------------------------------------------
 * 1 and 3 — Claude: job descriptions, resume analysis, screening questions
 * ---------------------------------------------------------------------------------------------- */

export interface HrAiSettings {
  /** Requirement › Job description › Draft with AI. */
  jdDrafting: boolean;
  /** A paragraph about the company: the head of every drafted JD, and context for Claude. */
  companyIntro: string;
  /** House style HR wants every drafted JD to follow (tone, length, what to stress). */
  jdStyleNotes: string;
  /** Pipeline › Analyse resume: the resume against the requirement, criterion by criterion. */
  resumeAnalysis: boolean;
  /** Analyse a new application that arrives with a resume, without anyone pressing Analyse. */
  autoAnalyseApplications: boolean;
  /** The score (0–100) from which the analysis reads "Shortlist". Advice only: nothing moves by itself. */
  shortlistScore: number;
  /** Requirement › Screening questions › Draft with AI, from the job description. */
  screeningQuestionDrafting: boolean;
}

export const DEFAULT_HR_AI_SETTINGS: HrAiSettings = {
  jdDrafting: true,
  companyIntro:
    'Siddhartha Engineering Limited is an EPC company in Bhubaneswar, Odisha, building EHV transmission lines and substations across India.',
  jdStyleNotes: '',
  resumeAnalysis: true,
  autoAnalyseApplications: false,
  shortlistScore: 65,
  screeningQuestionDrafting: true,
};

export function sanitizeHrAiSettings(raw: unknown): HrAiSettings {
  const saved = isRecord(raw) ? raw : {};
  const base = DEFAULT_HR_AI_SETTINGS;
  return {
    jdDrafting: bool(saved.jdDrafting, base.jdDrafting),
    companyIntro: text(saved.companyIntro, base.companyIntro, 2000),
    jdStyleNotes: text(saved.jdStyleNotes, base.jdStyleNotes, 2000),
    resumeAnalysis: bool(saved.resumeAnalysis, base.resumeAnalysis),
    autoAnalyseApplications: bool(saved.autoAnalyseApplications, base.autoAnalyseApplications),
    shortlistScore: whole(saved.shortlistScore, base.shortlistScore, 0, 100),
    screeningQuestionDrafting: bool(saved.screeningQuestionDrafting, base.screeningQuestionDrafting),
  };
}

/* ------------------------------------------------------------------------------------------------
 * 2 — Careers website, job portals, referral board
 * ---------------------------------------------------------------------------------------------- */

/** An email address that could be real: something@domain.tld, no spaces. */
export const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** Where a vacancy can be published. */
export const JOB_CHANNELS = ['careers', 'referral', 'linkedin', 'naukri', 'indeed'] as const;
export type JobChannelKey = (typeof JOB_CHANNELS)[number];

export const JOB_CHANNEL_LABELS: Record<JobChannelKey, string> = {
  careers: 'Company careers website',
  referral: 'Employee referral portal',
  linkedin: 'LinkedIn',
  naukri: 'Naukri.com',
  indeed: 'Indeed',
};

/** The source an application through each channel is filed under. */
export const JOB_CHANNEL_SOURCES: Record<JobChannelKey, RecruitmentSourceKind> = {
  careers: 'Career Portal',
  referral: 'Employee Referral',
  linkedin: 'LinkedIn',
  naukri: 'Naukri',
  indeed: 'Indeed',
};

export interface HrCareersSettings {
  /** Publishing at all: the Publish step on an approved job description, and the careers pages. */
  enabled: boolean;
  /** Which channels HR may publish to. */
  channels: Record<JobChannelKey, boolean>;
  /** The careers page's heading and opening paragraph. */
  pageTitle: string;
  pageIntro: string;
  /** Show the CTC range on published vacancies. Off unless the company opts in (control rule 63.12). */
  showCtcRange: boolean;
  /** An applicant must attach a resume. */
  requireResume: boolean;
  /** What the applicant agrees to before applying; blank asks nothing. */
  consentText: string;
  /** The XML job feed job boards such as Indeed read, and schema.org markup on each vacancy page. */
  jobFeed: boolean;
  /** The company's Indeed employer account. Indeed requires it on every job in the feed; blank until HR enters it. */
  indeedAccountEmail: string;
  /** Days a vacancy stays open once published; 0 keeps it open until it is closed. */
  defaultOpenDays: number;
}

export const DEFAULT_HR_CAREERS_SETTINGS: HrCareersSettings = {
  enabled: true,
  channels: { careers: true, referral: true, linkedin: true, naukri: true, indeed: true },
  pageTitle: 'Careers at Siddhartha Engineering',
  pageIntro: 'Build the power lines and substations that light up India. See our open positions and apply online.',
  showCtcRange: false,
  requireResume: true,
  consentText: 'I agree that Siddhartha Engineering Limited may keep my details to consider me for this and future openings.',
  jobFeed: true,
  indeedAccountEmail: '',
  defaultOpenDays: 30,
};

export function sanitizeHrCareersSettings(raw: unknown): HrCareersSettings {
  const saved = isRecord(raw) ? raw : {};
  const base = DEFAULT_HR_CAREERS_SETTINGS;
  const channels = isRecord(saved.channels) ? saved.channels : {};
  const indeedAccountEmail = text(saved.indeedAccountEmail, '', 254).trim();
  return {
    enabled: bool(saved.enabled, base.enabled),
    channels: Object.fromEntries(JOB_CHANNELS.map(key => [key, bool(channels[key], base.channels[key])])) as Record<JobChannelKey, boolean>,
    pageTitle: text(saved.pageTitle, base.pageTitle, 200) || base.pageTitle,
    pageIntro: text(saved.pageIntro, base.pageIntro, 2000),
    showCtcRange: bool(saved.showCtcRange, base.showCtcRange),
    requireResume: bool(saved.requireResume, base.requireResume),
    consentText: text(saved.consentText, base.consentText, 1000),
    jobFeed: bool(saved.jobFeed, base.jobFeed),
    indeedAccountEmail: EMAIL_PATTERN.test(indeedAccountEmail) ? indeedAccountEmail : base.indeedAccountEmail,
    defaultOpenDays: whole(saved.defaultOpenDays, base.defaultOpenDays, 0, 365),
  };
}

/** A vacancy as published, kept on its job description (`jobDescriptions/{id}.posting`). */
export interface JobPosting {
  /** The address part: /careers/<slug>. */
  slug: string;
  status: 'LIVE' | 'CLOSED';
  channels: JobChannelKey[];
  publishedAt: string;
  publishedBy: string;
  publishedByName: string;
  /** YYYY-MM-DD; after it the vacancy stops taking applications. Null keeps it open. */
  closesOn: string | null;
  closedAt?: string | null;
  closedBy?: string | null;
  closedByName?: string | null;
  /** Whether this posting shows the CTC range (the setting at publishing, changeable per posting). */
  showCtcRange?: boolean;
  /** The CTC range it shows, as HR wrote it ("₹6–8 LPA"); read only while `showCtcRange` is on. */
  ctcRangeText?: string | null;
  /** Applications that came in through the posting, by channel. Denormalised; the applications are the truth. */
  applicationCount?: number;
  applicationsByChannel?: Partial<Record<JobChannelKey, number>>;
}

/* ------------------------------------------------------------------------------------------------
 * 4 — Screening without calling
 * ---------------------------------------------------------------------------------------------- */

export const SCREENING_QUESTION_TYPES = ['text', 'longText', 'number', 'amount', 'yesNo', 'choice', 'date'] as const;
export type ScreeningQuestionType = (typeof SCREENING_QUESTION_TYPES)[number];

export const SCREENING_QUESTION_TYPE_LABELS: Record<ScreeningQuestionType, string> = {
  text: 'Short answer',
  longText: 'Paragraph',
  number: 'Number',
  amount: 'Amount (₹)',
  yesNo: 'Yes / No',
  choice: 'Choice',
  date: 'Date',
};

/** Where an answer is copied: the candidate's profile and the application's screening record. */
export const SCREENING_PROFILE_FIELDS = [
  'currentCtc',
  'expectedCtc',
  'noticePeriodDays',
  'joiningDate',
  'totalExperienceYears',
  'relevantExperienceYears',
  'currentLocation',
  'locationWilling',
  'siteWilling',
  'reasonForChange',
  'interviewAvailability',
] as const;
export type ScreeningProfileField = (typeof SCREENING_PROFILE_FIELDS)[number];

export interface ScreeningQuestion {
  id: string;
  text: string;
  type: ScreeningQuestionType;
  required: boolean;
  /** For a choice question. */
  options?: string[];
  /** The profile field the answer fills, if any. */
  mapsTo?: ScreeningProfileField | null;
  /** A line under the question for the candidate. */
  help?: string;
  /** Who wrote it: the shipped set, HR, or Claude (kept by HR). */
  origin?: 'default' | 'hr' | 'ai';
}

/** The questions every candidate is asked unless the requirement has its own. */
export const DEFAULT_SCREENING_QUESTIONS: ScreeningQuestion[] = [
  { id: 'current-ctc', text: 'What is your current CTC?', type: 'amount', required: true, mapsTo: 'currentCtc', origin: 'default' },
  { id: 'expected-ctc', text: 'What CTC do you expect?', type: 'amount', required: true, mapsTo: 'expectedCtc', origin: 'default' },
  { id: 'notice-period', text: 'What is your notice period, in days?', type: 'number', required: true, mapsTo: 'noticePeriodDays', help: 'Enter 0 if you can join immediately.', origin: 'default' },
  { id: 'joining-date', text: 'From which date can you join?', type: 'date', required: false, mapsTo: 'joiningDate', origin: 'default' },
  { id: 'relevant-experience', text: 'How many years of experience do you have in this kind of role?', type: 'number', required: true, mapsTo: 'relevantExperienceYears', origin: 'default' },
  { id: 'current-location', text: 'Where do you live now (town or city)?', type: 'text', required: true, mapsTo: 'currentLocation', origin: 'default' },
  { id: 'relocate', text: 'Are you willing to relocate for this job?', type: 'yesNo', required: true, mapsTo: 'locationWilling', origin: 'default' },
  { id: 'site-work', text: 'Are you willing to work at project sites, including remote locations?', type: 'yesNo', required: true, mapsTo: 'siteWilling', origin: 'default' },
  { id: 'reason-for-change', text: 'Why are you looking for a change?', type: 'longText', required: true, mapsTo: 'reasonForChange', origin: 'default' },
  { id: 'interview-availability', text: 'When are you available for an interview in the next two weeks?', type: 'longText', required: true, mapsTo: 'interviewAvailability', help: 'Days and times that suit you.', origin: 'default' },
];

export interface HrScreeningSettings {
  /** Screening links at all. */
  enabled: boolean;
  /** Send the link by email. */
  email: boolean;
  /** Offer WhatsApp: a ready message HR sends, or the WhatsApp Business API when the server has it. */
  whatsapp: boolean;
  /** Send a link by itself when an application arrives (careers site, Add to pipeline). */
  autoSend: boolean;
  /** Days the link stays open. */
  linkValidityDays: number;
  /** Remind a candidate who has not answered. */
  reminders: boolean;
  /** Days after sending on which a reminder goes, e.g. 2 and 4. */
  reminderAfterDays: number[];
  /** Copy answers onto the candidate's profile: never, only into empty fields, or always. */
  updateProfile: 'never' | 'empty' | 'always';
  /** Move a New application to Screening when the candidate answers. */
  moveToScreening: boolean;
  /** Asked when the requirement has no questions of its own. */
  questions: ScreeningQuestion[];
  /** Email subject and message; tokens {candidate} {designation} {company} {link} {expiry}. */
  emailSubject: string;
  emailMessage: string;
  /** The WhatsApp message, same tokens. */
  whatsappMessage: string;
  /** The opening paragraph of the candidate's page. */
  pageIntro: string;
}

export const DEFAULT_HR_SCREENING_SETTINGS: HrScreeningSettings = {
  enabled: true,
  email: true,
  whatsapp: true,
  autoSend: false,
  linkValidityDays: 7,
  reminders: true,
  reminderAfterDays: [2, 4],
  updateProfile: 'empty',
  moveToScreening: true,
  questions: DEFAULT_SCREENING_QUESTIONS,
  emailSubject: 'A few questions about your application for {designation}',
  emailMessage:
    'Dear {candidate},\n\nThank you for your interest in the {designation} position at {company}. Please answer a few short questions so we can take your application forward. It takes about five minutes.\n\nThe link is open until {expiry}.',
  whatsappMessage:
    'Dear {candidate}, thank you for applying for {designation} at {company}. Please answer a few short questions here: {link} (open until {expiry}).',
  pageIntro: 'Please answer these questions about your application. It takes about five minutes, and you can only submit once.',
};

const QUESTION_ID_PATTERN = /^[a-z0-9-]{1,40}$/;

/** One question as stored: known type, trimmed text, options only on a choice question. */
export function sanitizeScreeningQuestion(raw: unknown, index = 0): ScreeningQuestion | null {
  if (!isRecord(raw)) return null;
  const questionText = text(raw.text, '', 300).trim();
  if (!questionText) return null;
  const type = oneOf(raw.type, SCREENING_QUESTION_TYPES, 'text');
  const options =
    type === 'choice' && Array.isArray(raw.options)
      ? Array.from(new Set(raw.options.map(option => text(option, '', 120).trim()).filter(Boolean))).slice(0, 12)
      : undefined;
  if (type === 'choice' && (!options || options.length < 2)) return null;
  const id = typeof raw.id === 'string' && QUESTION_ID_PATTERN.test(raw.id) ? raw.id : `q-${index + 1}`;
  const mapsTo = SCREENING_PROFILE_FIELDS.includes(raw.mapsTo as ScreeningProfileField) ? (raw.mapsTo as ScreeningProfileField) : null;
  const help = text(raw.help, '', 300).trim();
  return {
    id,
    text: questionText,
    type,
    required: bool(raw.required, false),
    ...(options ? { options } : {}),
    mapsTo,
    ...(help ? { help } : {}),
    origin: oneOf(raw.origin, ['default', 'hr', 'ai'] as const, 'hr'),
  };
}

/** A question list as stored: at most 40, ids unique. */
export function sanitizeScreeningQuestions(raw: unknown, fallback: ScreeningQuestion[] = DEFAULT_SCREENING_QUESTIONS): ScreeningQuestion[] {
  if (!Array.isArray(raw)) return fallback;
  const seen = new Set<string>();
  const questions: ScreeningQuestion[] = [];
  raw.slice(0, 40).forEach((item, index) => {
    const question = sanitizeScreeningQuestion(item, index);
    if (!question) return;
    let id = question.id;
    for (let n = 2; seen.has(id); n += 1) id = `${question.id}-${n}`.slice(0, 40);
    seen.add(id);
    questions.push({ ...question, id });
  });
  return questions;
}

export function sanitizeHrScreeningSettings(raw: unknown): HrScreeningSettings {
  const saved = isRecord(raw) ? raw : {};
  const base = DEFAULT_HR_SCREENING_SETTINGS;
  return {
    enabled: bool(saved.enabled, base.enabled),
    email: bool(saved.email, base.email),
    whatsapp: bool(saved.whatsapp, base.whatsapp),
    autoSend: bool(saved.autoSend, base.autoSend),
    linkValidityDays: whole(saved.linkValidityDays, base.linkValidityDays, 1, 60),
    reminders: bool(saved.reminders, base.reminders),
    reminderAfterDays: dayList(saved.reminderAfterDays, base.reminderAfterDays, 1, 60),
    updateProfile: oneOf(saved.updateProfile, ['never', 'empty', 'always'] as const, base.updateProfile),
    moveToScreening: bool(saved.moveToScreening, base.moveToScreening),
    questions: sanitizeScreeningQuestions(saved.questions, base.questions),
    emailSubject: text(saved.emailSubject, base.emailSubject, 300) || base.emailSubject,
    emailMessage: text(saved.emailMessage, base.emailMessage, 4000) || base.emailMessage,
    whatsappMessage: text(saved.whatsappMessage, base.whatsappMessage, 1000) || base.whatsappMessage,
    pageIntro: text(saved.pageIntro, base.pageIntro, 2000),
  };
}

/** The link a candidate answers on, kept on the application (`candidateApplications/{id}.screeningInvite`). */
export interface ScreeningInvite {
  /** 48 hex characters; the page is /screening/<token>. */
  token: string;
  status: 'SENT' | 'OPENED' | 'SUBMITTED' | 'CLOSED';
  /** The questions as they were when the link was made, so the answers always match them. */
  questions: ScreeningQuestion[];
  createdAt: string;
  createdBy: string;
  createdByName: string;
  /** ISO time; null never expires. */
  expiresAt: string | null;
  /** How it reached the candidate. 'link' is a copied link HR shared some other way. */
  sentVia: Array<'email' | 'whatsapp' | 'link'>;
  lastSentAt: string | null;
  emailError?: string | null;
  remindersSent: number;
  lastReminderAt?: string | null;
  openedAt?: string | null;
  submittedAt?: string | null;
  closedAt?: string | null;
}

export interface ScreeningAnswer {
  questionId: string;
  question: string;
  type: ScreeningQuestionType;
  /** Text as typed; a number for number and amount (annual rupees); a boolean for yes/no. */
  value: string | number | boolean | null;
  mapsTo?: ScreeningProfileField | null;
}

/** What the candidate answered (`candidateApplications/{id}.screeningAnswers`). */
export interface ScreeningAnswers {
  submittedAt: string;
  answers: ScreeningAnswer[];
  /** The answers that fill profile fields, by field. */
  profile: Partial<Record<ScreeningProfileField, string | number | boolean>>;
}

/* ------------------------------------------------------------------------------------------------
 * 3 — Resume analysis (stored on the application)
 * ---------------------------------------------------------------------------------------------- */

export const RESUME_CRITERIA = [
  'education',
  'experience',
  'industryExperience',
  'technicalSkills',
  'projectExperience',
  'certifications',
] as const;
export type ResumeCriterionKey = (typeof RESUME_CRITERIA)[number];

export const RESUME_CRITERION_LABELS: Record<ResumeCriterionKey, string> = {
  education: 'Educational qualifications',
  experience: 'Years of experience',
  industryExperience: 'Relevant industry experience',
  technicalSkills: 'Technical skills and competencies',
  projectExperience: 'Previous project experience',
  certifications: 'Professional certifications',
};

export type ResumeCriterionVerdict = 'meets' | 'partial' | 'missing' | 'unclear';

export interface ResumeCriterionResult {
  key: ResumeCriterionKey;
  /** What the requirement asks for, in a line. */
  required: string;
  /** What the resume shows, in a line or two. */
  found: string;
  verdict: ResumeCriterionVerdict;
  /** Short quotes from the resume that support the finding. */
  evidence: string[];
}

export type ResumeRecommendation = 'Shortlist' | 'Consider' | 'Not suitable';

/** The analysis of one application's resume (`candidateApplications/{id}.aiAnalysis`). */
export interface ResumeAnalysis {
  requirementId: string;
  resumeFileId: string;
  /** 0–100: how well the resume meets the requirement. */
  score: number;
  recommendation: ResumeRecommendation;
  summary: string;
  criteria: ResumeCriterionResult[];
  strengths: string[];
  /** Missing qualifications and skill gaps. */
  gaps: string[];
  /** Points to clear up at screening or interview. */
  questionsToAsk: string[];
  analysedAt: string;
  analysedBy: string;
  analysedByName: string;
  /** 'auto' when it ran by itself on a new application. */
  trigger: 'manual' | 'auto';
  model: string;
}

/* ------------------------------------------------------------------------------------------------
 * 5 — Interview planning
 * ---------------------------------------------------------------------------------------------- */

export interface HrInterviewPlanningSettings {
  /** Warn on the Schedule form when a panel member already has an interview or meeting then. */
  availabilityCheck: boolean;
  /** Show the candidate's stated availability (from screening) on the Schedule form. */
  showCandidateAvailability: boolean;
  /** Email the candidate a reminder before the interview. */
  candidateReminders: boolean;
  /** Days before the interview: 1 is the day before, 0 is the morning of the day. */
  candidateReminderDays: number[];
  /** Remind panel members whose feedback is still missing after the interview. */
  feedbackReminders: boolean;
  /** Plan the rounds every candidate goes through, in order. */
  roundPlanEnabled: boolean;
  roundPlan: InterviewRound[];
  /** A selection proposed before every planned round is done: allowed, warned about, or stopped. */
  selectionGate: 'off' | 'warn' | 'stop';
}

export const DEFAULT_HR_INTERVIEW_PLANNING_SETTINGS: HrInterviewPlanningSettings = {
  availabilityCheck: true,
  showCandidateAvailability: true,
  candidateReminders: true,
  candidateReminderDays: [1],
  feedbackReminders: true,
  roundPlanEnabled: false,
  roundPlan: ['Technical Round', 'HR Round', 'Management Round'],
  selectionGate: 'warn',
};

export function sanitizeHrInterviewPlanningSettings(raw: unknown, knownRounds?: readonly string[]): HrInterviewPlanningSettings {
  const saved = isRecord(raw) ? raw : {};
  const base = DEFAULT_HR_INTERVIEW_PLANNING_SETTINGS;
  const rounds = Array.isArray(saved.roundPlan)
    ? (saved.roundPlan.filter(round => typeof round === 'string' && round.trim() && (!knownRounds || knownRounds.includes(round))) as InterviewRound[])
    : base.roundPlan;
  return {
    availabilityCheck: bool(saved.availabilityCheck, base.availabilityCheck),
    showCandidateAvailability: bool(saved.showCandidateAvailability, base.showCandidateAvailability),
    candidateReminders: bool(saved.candidateReminders, base.candidateReminders),
    candidateReminderDays: dayList(saved.candidateReminderDays, base.candidateReminderDays, 0, 14),
    feedbackReminders: bool(saved.feedbackReminders, base.feedbackReminders),
    roundPlanEnabled: bool(saved.roundPlanEnabled, base.roundPlanEnabled),
    roundPlan: Array.from(new Set(rounds)).slice(0, 10),
    selectionGate: oneOf(saved.selectionGate, ['off', 'warn', 'stop'] as const, base.selectionGate),
  };
}

/* ------------------------------------------------------------------------------------------------
 * Tokens in candidate-facing messages
 * ---------------------------------------------------------------------------------------------- */

/** Fills {candidate} {designation} {company} {link} {expiry} and any other {token} given; unknown tokens stay. */
export function fillAutomationTokens(template: string, values: Record<string, string | number | null | undefined>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) => {
    const value = values[key];
    return value === undefined || value === null ? match : String(value);
  });
}
