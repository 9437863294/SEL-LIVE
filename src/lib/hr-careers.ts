/**
 * Publishing vacancies (HR Settings › AI & automation › Careers website & job portals): the rules the
 * posting route, the careers pages, the apply route, the job feed and the HR screens share.
 *
 * What "publishing to LinkedIn, Naukri and Indeed" means here. Posting straight into those portals
 * through their APIs needs partner/enterprise API access the company does not have, so nothing in
 * this file pretends to. Instead every channel gets:
 *   - its own tracked apply link (`/careers/<slug>?src=linkedin` …): an application through it lands
 *     on our careers form and is filed against the vacancy with that channel as its source;
 *   - a ready-to-paste posting text in the shape that portal's posting form asks for;
 *   - for LinkedIn, the share link (`linkedin.com/sharing/share-offsite/?url=…`);
 *   - for Indeed and other boards, an XML job feed (`/api/careers/feed`), and schema.org `JobPosting`
 *     JSON-LD on each vacancy page, which Google for Jobs reads.
 *
 * Pure: type imports and the (equally pure) automation and statutory modules only, so `node --test` can load it.
 */

import type { HrRequirement, JobDescription } from './hr-requirement';
import { EMAIL_PATTERN, JOB_CHANNELS, JOB_CHANNEL_LABELS, JOB_CHANNEL_SOURCES, type JobChannelKey, type JobPosting } from './hr-recruitment-automation.ts';
import { GST_STATES } from './statutory.ts';

export { JOB_CHANNELS, JOB_CHANNEL_LABELS, JOB_CHANNEL_SOURCES };
export type { JobChannelKey, JobPosting };

/* ------------------------------------------------------------------------------------------------
 * Dates (India time)
 * ---------------------------------------------------------------------------------------------- */

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** A day in India, YYYY-MM-DD: "closes on" and "posted on" are Indian dates. */
export function indiaDate(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

/** `date` (YYYY-MM-DD) moved by `days`. */
export function addDaysIso(date: string, days: number): string {
  const [year, month, day] = date.split('-').map(Number);
  const moved = new Date(Date.UTC(year, month - 1, day + Math.round(days)));
  return moved.toISOString().slice(0, 10);
}

/** The closing date a new posting starts with: today + the setting's days, or none when it is 0. */
export function defaultClosesOn(defaultOpenDays: number, now: Date = new Date()): string | null {
  const days = Math.round(Number(defaultOpenDays) || 0);
  return days > 0 ? addDaysIso(indiaDate(now), days) : null;
}

/** Whether `value` is a real calendar date written YYYY-MM-DD. */
export function isIsoDate(value: unknown): value is string {
  if (typeof value !== 'string' || !DATE_PATTERN.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

/** What is wrong with a closing date HR picked, or null. Blank keeps the vacancy open until it is closed. */
export function closesOnProblem(value: string | null | undefined, now: Date = new Date()): string | null {
  if (value === null || value === undefined || value === '') return null;
  if (!isIsoDate(value)) return 'Enter the closing date as a date.';
  if (value < indiaDate(now)) return 'The closing date has already passed. Pick today or a later date, or leave it blank.';
  return null;
}

/* ------------------------------------------------------------------------------------------------
 * Channels, links and slugs
 * ---------------------------------------------------------------------------------------------- */

/** The `src` value each channel's tracked link carries. */
export const JOB_CHANNEL_SRC: Record<JobChannelKey, string> = {
  careers: 'careers',
  referral: 'referral',
  linkedin: 'linkedin',
  naukri: 'naukri',
  indeed: 'indeed',
};

const SRC_ALIASES: Record<string, JobChannelKey> = {
  careers: 'careers',
  career: 'careers',
  website: 'careers',
  site: 'careers',
  referral: 'referral',
  refer: 'referral',
  linkedin: 'linkedin',
  li: 'linkedin',
  naukri: 'naukri',
  indeed: 'indeed',
};

/** The channel an apply link's `src` names; anything unknown or missing is the careers website. */
export function channelFromSrc(src: unknown): JobChannelKey {
  const key = typeof src === 'string' ? src.trim().toLowerCase() : '';
  return SRC_ALIASES[key] ?? 'careers';
}

/** How HR uses each channel, for the (i) beside it on the posting panel. */
export const JOB_CHANNEL_HOW_TO: Record<JobChannelKey, string> = {
  careers:
    'The vacancy is listed on the careers page (/careers) as soon as it is published. Share the careers link anywhere; applications arrive in the pipeline as “Career Portal”.',
  referral:
    'Employees see the vacancy on HR › Employee Referrals and can refer someone or copy their own referral link. An application through an employee’s link is filed as “Employee Referral” with the employee’s name.',
  linkedin:
    'Use Share on LinkedIn to post it from your own or the company page, or post a job on LinkedIn with the posting text. Where LinkedIn asks how to receive applicants, choose an external website and paste the LinkedIn link, so applications come here filed as “LinkedIn”. LinkedIn shows the vacancy page’s title and summary as the preview.',
  naukri:
    'Post the job in your Naukri recruiter account and paste the posting text field by field. Where Naukri lets you receive responses on your own website, paste the Naukri link. Applicants who apply inside Naukri stay in Naukri: add them with Add to pipeline.',
  indeed:
    'Once Indeed reads the XML job feed (HR Settings › AI & automation › Careers), this vacancy reaches Indeed by itself: do not post it there by hand as well, or it appears twice. Until then, post the job in your Indeed employer account with the posting text and the Indeed link. Applications through the Indeed link are filed as “Indeed”.',
};

/** Words for a slug: lowercase ASCII letters and digits joined by single hyphens. */
function slugWords(value: string | null | undefined): string {
  return String(value || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export const POSTING_SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** Whether a slug from an address can be looked up at all (it is never trusted further than that). */
export const isPostingSlug = (value: unknown): value is string =>
  typeof value === 'string' && value.length >= 3 && value.length <= 120 && POSTING_SLUG_PATTERN.test(value);

/**
 * The address part of a vacancy: designation, place, and the start of the job description's id —
 * `site-engineer-civil-bhubaneswar-odisha-k3j9x2`. Readable in a link, never colliding in practice;
 * the posting route checks anyway and lengthens the id part if it must.
 */
export function makePostingSlug(input: { designation?: string | null; title?: string | null; location?: string | null; id: string; idLength?: number }): string {
  const trim = (value: string, max: number) => value.slice(0, max).replace(/-+$/g, '');
  const head = trim(slugWords(input.designation || input.title) || 'vacancy', 60);
  const placeWords = slugWords(input.location).split('-').filter(Boolean);
  const place = trim(placeWords.filter(word => !head.split('-').includes(word)).slice(0, 3).join('-'), 30);
  const short = slugWords(input.id).replace(/-/g, '').slice(0, Math.max(4, input.idLength ?? 6)) || 'job';
  return [head, place, short].filter(Boolean).join('-');
}

const cleanBase = (baseUrl: string) => String(baseUrl || '').replace(/\/+$/, '');

/** The careers page. */
export const careersIndexUrl = (baseUrl: string) => `${cleanBase(baseUrl)}/careers`;

/** The XML job feed for Indeed and other boards. */
export const careersFeedUrl = (baseUrl: string) => `${cleanBase(baseUrl)}/api/careers/feed`;

/**
 * A vacancy's apply link for one channel. The careers website's own link carries no `src`; every
 * other channel's does, so its applications are filed under it. `ref` is an employee's referral mark.
 */
export function careersVacancyUrl(baseUrl: string, slug: string, channel?: JobChannelKey | null, ref?: string | null): string {
  const params = new URLSearchParams();
  if (channel && channel !== 'careers') params.set('src', JOB_CHANNEL_SRC[channel]);
  if (ref) params.set('ref', ref);
  const query = params.toString();
  return `${cleanBase(baseUrl)}/careers/${slug}${query ? `?${query}` : ''}`;
}

/** Each channel's tracked link, in the channels' order. */
export function postingLinks(baseUrl: string, slug: string, channels: readonly JobChannelKey[]): Array<{ channel: JobChannelKey; label: string; url: string }> {
  return JOB_CHANNELS.filter(channel => channels.includes(channel)).map(channel => ({
    channel,
    label: JOB_CHANNEL_LABELS[channel],
    url: careersVacancyUrl(baseUrl, slug, channel),
  }));
}

/** LinkedIn's share dialog for a link: the member picks where to post it. */
export const linkedInShareUrl = (url: string) => `https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(url)}`;

/** WhatsApp's "send to…" with a message filled in. */
export const whatsAppShareUrl = (message: string) => `https://wa.me/?text=${encodeURIComponent(message)}`;

/** Channels as stored: known keys only, in the channels' order, each once. */
export function cleanChannels(value: unknown): JobChannelKey[] {
  const list = Array.isArray(value) ? value : [];
  return JOB_CHANNELS.filter(channel => list.includes(channel));
}

/* ------------------------------------------------------------------------------------------------
 * Whether a posting takes applications
 * ---------------------------------------------------------------------------------------------- */

export type PostingState = 'none' | 'live' | 'expired' | 'closed';

/** none: never published; live: taking applications; expired: live but past its closing date; closed: closed by HR. */
export function postingState(posting: Pick<JobPosting, 'status' | 'closesOn'> | null | undefined, now: Date = new Date()): PostingState {
  if (!posting) return 'none';
  if (posting.status !== 'LIVE') return 'closed';
  if (posting.closesOn && isIsoDate(posting.closesOn) && posting.closesOn < indiaDate(now)) return 'expired';
  return 'live';
}

/** A posting that takes applications: LIVE, and its closing date (an Indian date) not passed. */
export const isPostingOpen = (posting: Pick<JobPosting, 'status' | 'closesOn'> | null | undefined, now: Date = new Date()) =>
  postingState(posting, now) === 'live';

/** Applications through a posting, by channel, every channel present (0 when none). */
export function postingCounts(posting: Pick<JobPosting, 'applicationCount' | 'applicationsByChannel'> | null | undefined): {
  total: number;
  byChannel: Record<JobChannelKey, number>;
} {
  const byChannel = Object.fromEntries(
    JOB_CHANNELS.map(channel => [channel, Math.max(0, Math.round(Number(posting?.applicationsByChannel?.[channel]) || 0))]),
  ) as Record<JobChannelKey, number>;
  const sum = JOB_CHANNELS.reduce((total, channel) => total + byChannel[channel], 0);
  return { total: Math.max(sum, Math.round(Number(posting?.applicationCount) || 0)), byChannel };
}

/* ------------------------------------------------------------------------------------------------
 * Publishing, changing, closing and reopening
 * ---------------------------------------------------------------------------------------------- */

export const POSTING_ACTIONS = ['publish', 'update', 'close', 'reopen'] as const;
export type PostingAction = (typeof POSTING_ACTIONS)[number];

export interface PostingChange {
  channels?: JobChannelKey[];
  /** A date, null for "open until closed", undefined to keep (or default). */
  closesOn?: string | null;
  showCtcRange?: boolean;
  ctcRangeText?: string | null;
}

/**
 * The posting after an action, whole (every optional field present, nothing undefined, so it can be
 * written as it is). `inherited` is the live (or last) posting of an earlier version of the same job
 * description: publishing a new version carries its address and counts on, so links already shared
 * on LinkedIn or Naukri keep working.
 */
export function nextPosting(input: {
  action: PostingAction;
  current: JobPosting | null | undefined;
  inherited?: JobPosting | null;
  /** The address for a vacancy published for the first time. */
  slug: string;
  actor: { userId: string; userName: string };
  change: PostingChange;
  defaults: { channels: JobChannelKey[]; closesOn: string | null; showCtcRange: boolean };
  nowIso: string;
}): { posting: JobPosting } | { error: string; status: number } {
  const { action, current, change, actor, nowIso } = input;
  const keepCounts = (base: JobPosting | null | undefined) => ({
    applicationCount: Math.max(0, Math.round(Number(base?.applicationCount) || 0)),
    applicationsByChannel: { ...(base?.applicationsByChannel || {}) },
  });
  const ctcText = (base: JobPosting | null | undefined) =>
    change.ctcRangeText !== undefined ? line(change.ctcRangeText, 120) : line(base?.ctcRangeText, 120);

  if (action === 'publish') {
    if (current?.status === 'LIVE') return { error: 'This vacancy is already published. Use Change to edit it.', status: 409 };
    const base = current ?? input.inherited ?? null;
    return {
      posting: {
        slug: base?.slug || input.slug,
        status: 'LIVE',
        channels: cleanChannels(change.channels ?? input.defaults.channels),
        publishedAt: nowIso,
        publishedBy: actor.userId,
        publishedByName: actor.userName,
        closesOn: change.closesOn !== undefined ? change.closesOn || null : input.defaults.closesOn,
        closedAt: null,
        closedBy: null,
        closedByName: null,
        showCtcRange: change.showCtcRange ?? input.defaults.showCtcRange,
        ctcRangeText: ctcText(base),
        ...keepCounts(base),
      },
    };
  }

  if (!current) return { error: 'This vacancy has not been published.', status: 404 };

  const whole = (posting: JobPosting): JobPosting => ({
    slug: posting.slug,
    status: posting.status,
    channels: cleanChannels(posting.channels),
    publishedAt: posting.publishedAt,
    publishedBy: posting.publishedBy,
    publishedByName: posting.publishedByName,
    closesOn: posting.closesOn || null,
    closedAt: posting.closedAt ?? null,
    closedBy: posting.closedBy ?? null,
    closedByName: posting.closedByName ?? null,
    showCtcRange: Boolean(posting.showCtcRange),
    ctcRangeText: line(posting.ctcRangeText, 120),
    ...keepCounts(posting),
  });

  if (action === 'update') {
    if (current.status !== 'LIVE') return { error: 'This vacancy is closed. Reopen it first.', status: 409 };
    return {
      posting: whole({
        ...current,
        channels: change.channels ?? current.channels,
        closesOn: change.closesOn !== undefined ? change.closesOn || null : current.closesOn,
        showCtcRange: change.showCtcRange ?? current.showCtcRange,
        ctcRangeText: ctcText(current),
      }),
    };
  }

  if (action === 'close') {
    if (current.status !== 'LIVE') return { error: 'This vacancy is already closed.', status: 409 };
    return { posting: whole({ ...current, status: 'CLOSED', closedAt: nowIso, closedBy: actor.userId, closedByName: actor.userName }) };
  }

  // reopen
  if (current.status === 'LIVE') return { error: 'This vacancy is already open.', status: 409 };
  return {
    posting: whole({
      ...current,
      status: 'LIVE',
      channels: change.channels ?? current.channels,
      publishedAt: nowIso,
      publishedBy: actor.userId,
      publishedByName: actor.userName,
      closesOn: change.closesOn !== undefined ? change.closesOn || null : input.defaults.closesOn,
      showCtcRange: change.showCtcRange ?? current.showCtcRange,
      ctcRangeText: ctcText(current),
      closedAt: null,
      closedBy: null,
      closedByName: null,
    }),
  };
}

/** Of several versions' postings, the one that is the vacancy: a LIVE one, else the latest published. */
export function pickVacancyPosting<T extends { posting?: JobPosting | null }>(rows: readonly T[]): T | null {
  const withPosting = rows.filter(row => row.posting && row.posting.slug);
  const live = withPosting.filter(row => row.posting!.status === 'LIVE');
  const pool = live.length ? live : withPosting;
  return [...pool].sort((a, b) => String(b.posting!.publishedAt || '').localeCompare(String(a.posting!.publishedAt || '')))[0] ?? null;
}

/* ------------------------------------------------------------------------------------------------
 * The vacancy as the public sees it
 * ---------------------------------------------------------------------------------------------- */

/** Everything a candidate is shown about a vacancy. Plain data, so a server page can hand it to the browser. */
export interface CareersVacancy {
  slug: string;
  jobDescriptionId: string;
  requirementId: string | null;
  title: string;
  designation: string;
  department: string | null;
  location: string | null;
  employmentType: string | null;
  /** "3–6 years", "5+ years", "Open to freshers" or the JD's own wording. */
  experience: string | null;
  minExperienceYears: number | null;
  maxExperienceYears: number | null;
  qualification: string | null;
  summary: string | null;
  aboutCompany: string | null;
  responsibilities: string[];
  technicalSkills: string[];
  behaviouralSkills: string[];
  preferredSkills: string[];
  certifications: string[];
  industryExperience: string | null;
  otherRequirements: string[];
  reportingTo: string | null;
  travel: string | null;
  /** Only when the posting shows the CTC range and the JD has one. */
  ctcRangeText: string | null;
  /** Positions still to fill, when known. */
  openings: number | null;
  /** ISO time. */
  publishedAt: string;
  closesOn: string | null;
  channels: JobChannelKey[];
}

type JobDescriptionLike = Partial<
  Pick<
    JobDescription,
    | 'id'
    | 'title'
    | 'designation'
    | 'location'
    | 'employmentType'
    | 'experience'
    | 'qualification'
    | 'summary'
    | 'purpose'
    | 'aboutCompany'
    | 'responsibilities'
    | 'technicalSkills'
    | 'behaviouralSkills'
    | 'preferredSkills'
    | 'certifications'
    | 'industryExperience'
    | 'otherRequirements'
    | 'reportingTo'
    | 'travel'
    | 'ctcRangeText'
    | 'requirementId'
  >
>;

type RequirementLike = Partial<
  Pick<
    HrRequirement,
    | 'id'
    | 'designation'
    | 'jobTitle'
    | 'departmentName'
    | 'location'
    | 'employmentType'
    | 'minExperienceYears'
    | 'maxExperienceYears'
    | 'qualification'
    | 'specialization'
    | 'requestedQuantity'
    | 'cancelledPositions'
    | 'joinedCount'
    | 'offerAcceptedCount'
    | 'reportingToName'
    | 'travelRequirement'
  >
>;

const line = (value: unknown, max = 2000): string | null => {
  if (typeof value !== 'string') return null;
  const cleaned = value.replace(/\s+/g, ' ').trim().slice(0, max);
  return cleaned || null;
};

const paragraph = (value: unknown, max = 6000): string | null => {
  if (typeof value !== 'string') return null;
  const cleaned = value
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, max);
  return cleaned || null;
};

const list = (value: unknown, max = 40): string[] =>
  Array.isArray(value)
    ? Array.from(new Set(value.map(item => line(item, 600)).filter((item): item is string => Boolean(item)))).slice(0, max)
    : [];

const years = (value: unknown): number | null => {
  if (value === null || value === undefined || value === '') return null;
  const number = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(number) && number >= 0 && number <= 60 ? Math.round(number * 10) / 10 : null;
};

/** "3–6 years", "5+ years", "Up to 2 years", "Open to freshers". */
export function formatExperienceRange(min: number | null | undefined, max: number | null | undefined): string | null {
  const low = years(min);
  const high = years(max);
  if (low === null && high === null) return null;
  if ((low ?? 0) === 0 && !high) return 'Open to freshers';
  if ((low ?? 0) === 0 && high) return `Up to ${high} year${high === 1 ? '' : 's'}`;
  if (high && high > (low ?? 0)) return `${low}–${high} years`;
  return `${low}+ year${low === 1 ? '' : 's'}`;
}

/**
 * The vacancy from its job description, requirement and posting. The JD's wording wins; the
 * requirement fills what the JD leaves out. The CTC range is kept only when the posting shows it.
 */
export function careersVacancyOf(input: { jobDescription: JobDescriptionLike; requirement?: RequirementLike | null; posting: JobPosting }): CareersVacancy {
  const jd = input.jobDescription;
  const requirement = input.requirement || {};
  const posting = input.posting;
  const designation = line(jd.designation) || line(requirement.designation) || line(jd.title) || 'Open position';
  const title = line(jd.title) || line(requirement.jobTitle) || designation;
  const qualification =
    line(jd.qualification) ||
    (line(requirement.qualification) ? `${requirement.qualification}${requirement.specialization ? ` (${requirement.specialization})` : ''}` : null);
  const requested = Math.max(0, Math.round(Number(requirement.requestedQuantity) || 0));
  const uncovered = requested
    ? Math.max(
        0,
        requested -
          Math.round(Number(requirement.cancelledPositions) || 0) -
          Math.round(Number(requirement.joinedCount) || 0) -
          Math.round(Number(requirement.offerAcceptedCount) || 0),
      )
    : 0;
  return {
    slug: posting.slug,
    jobDescriptionId: String(jd.id || ''),
    requirementId: line(jd.requirementId) || line(requirement.id) || null,
    title,
    designation,
    department: line(requirement.departmentName),
    location: line(jd.location) || line(requirement.location),
    employmentType: line(jd.employmentType) || line(requirement.employmentType),
    experience: line(jd.experience) || formatExperienceRange(requirement.minExperienceYears, requirement.maxExperienceYears),
    minExperienceYears: years(requirement.minExperienceYears),
    maxExperienceYears: years(requirement.maxExperienceYears),
    qualification: line(qualification),
    summary: paragraph(jd.summary) || paragraph(jd.purpose),
    aboutCompany: paragraph(jd.aboutCompany),
    responsibilities: list(jd.responsibilities),
    technicalSkills: list(jd.technicalSkills),
    behaviouralSkills: list(jd.behaviouralSkills),
    preferredSkills: list(jd.preferredSkills),
    certifications: list(jd.certifications),
    industryExperience: paragraph(jd.industryExperience, 1000),
    otherRequirements: list(jd.otherRequirements),
    reportingTo: line(jd.reportingTo) || line(requirement.reportingToName),
    travel: line(jd.travel) || line(requirement.travelRequirement),
    ctcRangeText: posting.showCtcRange ? line(posting.ctcRangeText, 200) || line(jd.ctcRangeText, 200) : null,
    openings: uncovered > 0 ? uncovered : null,
    publishedAt: posting.publishedAt,
    closesOn: posting.closesOn && isIsoDate(posting.closesOn) ? posting.closesOn : null,
    channels: cleanChannels(posting.channels),
  };
}

/** "Bhubaneswar, Odisha" → city Bhubaneswar, state Odisha. One part is the city. */
export function splitLocation(location: string | null | undefined): { city: string | null; state: string | null } {
  const parts = String(location || '')
    .split(/[,/|]/)
    .map(part => part.trim())
    .filter(Boolean);
  if (!parts.length) return { city: null, state: null };
  return { city: parts[0], state: parts.length > 1 ? parts[parts.length - 1] : null };
}

/* ------------------------------------------------------------------------------------------------
 * Posting text, per portal
 * ---------------------------------------------------------------------------------------------- */

const bullets = (items: string[], max = 12) => items.slice(0, max).map(item => `• ${item}`);

/** "#SiteEngineer" from "Site Engineer (Civil)". */
function hashtag(value: string): string {
  const tag = value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map(word => word[0].toUpperCase() + word.slice(1))
    .join('');
  return tag ? `#${tag}` : '';
}

/** The requirements a candidate must meet, one line each. */
function requirementLines(vacancy: CareersVacancy): string[] {
  return [
    vacancy.qualification ? `Qualification: ${vacancy.qualification}` : '',
    vacancy.experience ? `Experience: ${vacancy.experience}` : '',
    vacancy.industryExperience ? `Industry experience: ${vacancy.industryExperience}` : '',
    vacancy.certifications.length ? `Certifications: ${vacancy.certifications.join(', ')}` : '',
    ...vacancy.otherRequirements,
  ].filter(Boolean);
}

const skillsOf = (vacancy: CareersVacancy) => Array.from(new Set([...vacancy.technicalSkills, ...vacancy.preferredSkills]));

/**
 * The text HR pastes into a portal, plain with line breaks:
 * - LinkedIn: a post (or a job's description) ending in the apply link and a few hashtags;
 * - Naukri: the posting form's fields first (title, experience, location, education, key skills),
 *   then the description;
 * - Indeed: a job description in Indeed's usual sections, then "How to apply";
 * - referral: a short message an employee forwards on WhatsApp;
 * - careers: the description with the link.
 */
export function postingText(channel: JobChannelKey, vacancy: CareersVacancy, input: { applyUrl: string; companyName: string }): string {
  const company = line(input.companyName) || 'We';
  const place = vacancy.location ? ` — ${vacancy.location}` : '';
  const skills = skillsOf(vacancy);
  const ctc = vacancy.ctcRangeText;
  const blocks: string[][] = [];

  switch (channel) {
    case 'referral':
      return [
        `${company} is hiring: ${vacancy.title}${vacancy.location ? ` (${vacancy.location})` : ''}.`,
        vacancy.experience ? `Experience: ${vacancy.experience}.` : '',
        `Know someone who fits? They can apply here: ${input.applyUrl}`,
      ]
        .filter(Boolean)
        .join('\n');

    case 'linkedin':
      blocks.push([`We're hiring: ${vacancy.title}${place}`]);
      if (vacancy.summary) blocks.push([vacancy.summary]);
      if (vacancy.responsibilities.length) blocks.push(['What you will do:', ...bullets(vacancy.responsibilities, 6)]);
      {
        const wanted = [...requirementLines(vacancy).slice(0, 4), ...(skills.length ? [`Skills: ${skills.slice(0, 10).join(', ')}`] : [])];
        if (wanted.length) blocks.push(['What we are looking for:', ...bullets(wanted)]);
      }
      if (ctc) blocks.push([`CTC: ${ctc}`]);
      blocks.push([`Apply here: ${input.applyUrl}`]);
      blocks.push([['#hiring', '#careers', hashtag(vacancy.designation)].filter(Boolean).join(' ')]);
      break;

    case 'naukri':
      blocks.push(
        [
          `Job title: ${vacancy.title}`,
          vacancy.employmentType ? `Employment type: ${vacancy.employmentType}` : '',
          vacancy.experience ? `Work experience: ${vacancy.experience}` : '',
          vacancy.location ? `Location(s): ${vacancy.location}` : '',
          vacancy.qualification ? `Education: ${vacancy.qualification}` : '',
          skills.length ? `Key skills: ${skills.join(', ')}` : '',
          vacancy.department ? `Department: ${vacancy.department}` : '',
          ctc ? `Annual CTC: ${ctc}` : '',
          vacancy.openings ? `Vacancies: ${vacancy.openings}` : '',
          `Apply link: ${input.applyUrl}`,
        ].filter(Boolean),
      );
      blocks.push(['Job description:', ...(vacancy.summary ? [vacancy.summary] : [`${company} is looking for a ${vacancy.designation}.`])]);
      if (vacancy.responsibilities.length) blocks.push(['Responsibilities:', ...bullets(vacancy.responsibilities)]);
      if (requirementLines(vacancy).length) blocks.push(['Requirements:', ...bullets(requirementLines(vacancy))]);
      if (vacancy.behaviouralSkills.length) blocks.push(['Behavioural skills:', ...bullets(vacancy.behaviouralSkills)]);
      blocks.push([`To apply, use: ${input.applyUrl}`]);
      break;

    case 'indeed':
    case 'careers':
    default:
      blocks.push(
        [
          vacancy.title,
          [company, vacancy.location, vacancy.employmentType].filter(Boolean).join(' · '),
        ].filter(Boolean),
      );
      if (vacancy.summary) blocks.push(['About the role', vacancy.summary]);
      if (vacancy.responsibilities.length) blocks.push(['Responsibilities', ...bullets(vacancy.responsibilities)]);
      if (requirementLines(vacancy).length) blocks.push(['Requirements', ...bullets(requirementLines(vacancy))]);
      if (skills.length) blocks.push(['Skills', ...bullets(skills, 15)]);
      if (ctc) blocks.push([`Pay: ${ctc}`]);
      if (vacancy.aboutCompany) blocks.push([`About ${company}`, vacancy.aboutCompany]);
      blocks.push(['How to apply', `Apply online: ${input.applyUrl}`]);
  }

  return blocks
    .filter(block => block.length)
    .map(block => block.join('\n'))
    .join('\n\n');
}

/* ------------------------------------------------------------------------------------------------
 * HTML, XML and JSON-LD
 * ---------------------------------------------------------------------------------------------- */

export function escapeHtml(value: string): string {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Characters XML 1.0 cannot hold at all (control characters, lone surrogates). */
const XML_INVALID = /[^\u0009\u000A\u000D\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu;

export const xmlEscape = (value: string) => escapeHtml(String(value).replace(XML_INVALID, ''));

/** Text in a CDATA section; a `]]>` inside is split so it cannot end the section early. */
export const cdata = (value: string) => `<![CDATA[${String(value).replace(XML_INVALID, '').replace(/]]>/g, ']]]]><![CDATA[>')}]]>`;

const paragraphsHtml = (text: string) =>
  text
    .split(/\n{2,}/)
    .map(block => `<p>${escapeHtml(block).replace(/\n/g, '<br>')}</p>`)
    .join('');

const listHtml = (items: string[]) => `<ul>${items.map(item => `<li>${escapeHtml(item)}</li>`).join('')}</ul>`;

/** The vacancy's description as simple HTML, every piece of text escaped (job feed and JSON-LD). */
export function vacancyDescriptionHtml(vacancy: CareersVacancy): string {
  const parts: string[] = [];
  if (vacancy.summary) parts.push(paragraphsHtml(vacancy.summary));
  if (vacancy.responsibilities.length) parts.push(`<h3>Responsibilities</h3>${listHtml(vacancy.responsibilities)}`);
  const requirements = requirementLines(vacancy);
  if (requirements.length) parts.push(`<h3>Requirements</h3>${listHtml(requirements)}`);
  const skills = skillsOf(vacancy);
  if (skills.length) parts.push(`<h3>Skills</h3>${listHtml(skills)}`);
  if (vacancy.behaviouralSkills.length) parts.push(`<h3>Behavioural skills</h3>${listHtml(vacancy.behaviouralSkills)}`);
  const details = [
    vacancy.reportingTo ? `Reporting to: ${vacancy.reportingTo}` : '',
    vacancy.travel ? `Travel: ${vacancy.travel}` : '',
  ].filter(Boolean);
  if (details.length) parts.push(listHtml(details));
  if (vacancy.aboutCompany) parts.push(`<h3>About us</h3>${paragraphsHtml(vacancy.aboutCompany)}`);
  return parts.join('') || `<p>${escapeHtml(vacancy.title)}</p>`;
}

/** schema.org employment types (Google for Jobs). */
export const SCHEMA_EMPLOYMENT_TYPES: Record<string, string> = {
  Permanent: 'FULL_TIME',
  Contract: 'CONTRACTOR',
  'Fixed Term': 'TEMPORARY',
  Trainee: 'INTERN',
  Apprentice: 'INTERN',
  Consultant: 'CONTRACTOR',
  Retainer: 'CONTRACTOR',
  Deputation: 'OTHER',
  Casual: 'TEMPORARY',
};

/** Indeed feed job types. */
const FEED_JOB_TYPES: Record<string, string> = {
  Permanent: 'fulltime',
  Contract: 'contract',
  'Fixed Term': 'temporary',
  Trainee: 'internship',
  Apprentice: 'internship',
  Consultant: 'contract',
  Retainer: 'contract',
  Deputation: 'fulltime',
  Casual: 'temporary',
};

/**
 * A CTC range as written on a JD — "₹6–8 LPA", "6 to 8 lakh per annum", "₹4,50,000 – ₹6,00,000",
 * "Up to 12 LPA", "₹45,000 per month" — as rupees, or null when it cannot be read with confidence.
 */
export function parseCtcRangeText(text: string | null | undefined): { min: number | null; max: number | null; unit: 'YEAR' | 'MONTH' } | null {
  if (!text) return null;
  const lower = String(text).toLowerCase().replace(/,/g, '');
  // A daily, weekly or hourly wage is not a CTC; read as a year's figure it would be badly wrong.
  if (/(?:\bper|\ban?|\/)\s*(?:day|week|hour)\b|\b(?:daily|weekly|hourly)\b/.test(lower)) return null;
  const unit: 'YEAR' | 'MONTH' = /month|\bpm\b|p\.m\.|\/m\b|monthly/.test(lower) ? 'MONTH' : 'YEAR';
  // "₹4L – ₹6L a year" is how the app itself writes a band (src/lib/hr-ctc.ts).
  const multiplier = /crore|\bcr\b|\d\s*cr\b/.test(lower)
    ? 10_000_000
    : /lakh|lac|lpa|\bl\b|\d\s*l\b/.test(lower)
      ? 100_000
      : /thousand|\bk\b|\d\s*k\b/.test(lower)
        ? 1000
        : 1;
  const numbers = (lower.match(/\d+(?:\.\d+)?/g) || []).map(Number).filter(Number.isFinite).slice(0, 2);
  if (!numbers.length) return null;
  const toRupees = (value: number) => (value >= 1000 ? value : value * multiplier);
  if (multiplier === 1 && numbers.every(value => value < 1000)) return null;
  const values = numbers.map(toRupees).map(value => Math.round(value));
  if (values.some(value => value <= 0)) return null;
  const upTo = /up ?to|upto|max|not more than/.test(lower);
  if (values.length === 1) return upTo ? { min: null, max: values[0], unit } : { min: values[0], max: null, unit };
  const [low, high] = values[0] <= values[1] ? values : [values[1], values[0]];
  return { min: low, max: high, unit };
}

export interface CareersCompany {
  name: string;
  website?: string | null;
  logoUrl?: string | null;
  city?: string | null;
  state?: string | null;
  pincode?: string | null;
}

/** What the public careers pages show of the company (from Settings › Company Profile). */
export interface CareersPublicCompany extends CareersCompany {
  shortName: string | null;
  tagline: string | null;
  email: string | null;
  phone: string | null;
  /** Head office, one line. */
  address: string | null;
}

/**
 * schema.org `JobPosting` for a vacancy page (Google for Jobs; Indeed and other boards crawl it too).
 * Every text value is plain data in JSON; the description is HTML with its text escaped.
 */
export function buildJobPostingJsonLd(vacancy: CareersVacancy, input: { url: string; company: CareersCompany }): Record<string, unknown> {
  const { city, state } = splitLocation(vacancy.location);
  const company = input.company;
  const sameCity = Boolean(company.city && city && company.city.toLowerCase() === city.toLowerCase());
  const address: Record<string, unknown> = {
    '@type': 'PostalAddress',
    addressLocality: city || company.city || undefined,
    addressRegion: state || (sameCity || !city ? company.state : undefined) || undefined,
    postalCode: sameCity || !city ? company.pincode || undefined : undefined,
    addressCountry: 'IN',
  };
  const organisation: Record<string, unknown> = { '@type': 'Organization', name: company.name };
  if (company.website) organisation.sameAs = company.website;
  if (company.logoUrl && /^https?:\/\//.test(company.logoUrl)) organisation.logo = company.logoUrl;

  const data: Record<string, unknown> = {
    '@context': 'https://schema.org/',
    '@type': 'JobPosting',
    title: vacancy.title,
    description: vacancyDescriptionHtml(vacancy),
    identifier: { '@type': 'PropertyValue', name: company.name, value: vacancy.slug },
    datePosted: indiaDate(new Date(vacancy.publishedAt || Date.now())),
    hiringOrganization: organisation,
    jobLocation: { '@type': 'Place', address: JSON.parse(JSON.stringify(address)) },
    url: input.url,
    directApply: true,
  };
  if (vacancy.closesOn) data.validThrough = `${vacancy.closesOn}T23:59:59+05:30`;
  const employmentType = vacancy.employmentType ? SCHEMA_EMPLOYMENT_TYPES[vacancy.employmentType] : undefined;
  if (employmentType) data.employmentType = employmentType;
  if (vacancy.minExperienceYears !== null && vacancy.minExperienceYears > 0) {
    data.experienceRequirements = { '@type': 'OccupationalExperienceRequirements', monthsOfExperience: Math.round(vacancy.minExperienceYears * 12) };
  }
  const skills = skillsOf(vacancy);
  if (skills.length) data.skills = skills.join(', ');
  if (vacancy.department) data.occupationalCategory = vacancy.department;
  const salary = parseCtcRangeText(vacancy.ctcRangeText);
  if (salary && (salary.min || salary.max)) {
    const value: Record<string, unknown> = { '@type': 'QuantitativeValue', unitText: salary.unit };
    if (salary.min && salary.max) {
      value.minValue = salary.min;
      value.maxValue = salary.max;
    } else {
      value.value = salary.min ?? salary.max;
    }
    data.baseSalary = { '@type': 'MonetaryAmount', currency: 'INR', value };
  }
  return data;
}

/** JSON for a `<script type="application/ld+json">`: nothing in it can close the script or break the page. */
export function jsonLdScript(data: unknown): string {
  return JSON.stringify(data)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

/**
 * The channels whose open vacancies go in the job feed. Indeed rejects a feed that leaves out jobs
 * the careers page shows, so everything on the careers page is in it, ticked for Indeed or not.
 */
export const JOB_FEED_CHANNELS: readonly JobChannelKey[] = ['careers', 'indeed'];

const stateKey = (value: string) => value.toLowerCase().replace(/&/g, 'and').replace(/[^a-z]/g, '');

/** Indian states and union territories by name, former name and vehicle-registration code. */
const STATE_BY_KEY: ReadonlyMap<string, string> = new Map([
  ...Object.values(GST_STATES)
    .filter(name => !/\(old\)|territory|jurisdiction/i.test(name))
    .map((name): [string, string] => [stateKey(name), name]),
  ...Object.entries({
    orissa: 'Odisha', od: 'Odisha', or: 'Odisha', wb: 'West Bengal', jh: 'Jharkhand', cg: 'Chhattisgarh', chattisgarh: 'Chhattisgarh',
    br: 'Bihar', up: 'Uttar Pradesh', mp: 'Madhya Pradesh', ap: 'Andhra Pradesh', ts: 'Telangana', tg: 'Telangana', tn: 'Tamil Nadu',
    ka: 'Karnataka', kl: 'Kerala', mh: 'Maharashtra', gj: 'Gujarat', rj: 'Rajasthan', pb: 'Punjab', hr: 'Haryana',
    hp: 'Himachal Pradesh', uk: 'Uttarakhand', uttaranchal: 'Uttarakhand', jk: 'Jammu & Kashmir', jandk: 'Jammu & Kashmir',
    as: 'Assam', dl: 'Delhi', nctofdelhi: 'Delhi', pondicherry: 'Puducherry',
  }),
]);

const indianState = (value: string) => STATE_BY_KEY.get(stateKey(value)) || '';

/**
 * A work location, typed freely, as the feed's separate city, state and postal code:
 * "Site office, Angul, Odisha 759122, India" is Angul / Odisha / 759122. A state alone leaves the
 * city blank (a state-wide job) and "Pan India" leaves both blank (country-wide), as Indeed asks.
 * A town without its state takes the company's own when it is the company's city; otherwise the
 * state stays blank rather than guessed.
 */
export function feedLocation(
  location: string | null | undefined,
  company?: Pick<CareersCompany, 'city' | 'state'> | null,
): { city: string; state: string; postalcode: string } {
  let postalcode = '';
  const text = String(location || '').replace(/\b[1-9]\d{5}\b/, pin => {
    postalcode = pin;
    return ' ';
  });
  const segments = text
    .split(',')
    .map(segment =>
      segment
        .split(/[/|()]|\s[-–—]\s/)
        .map(part => part.replace(/^[\s–—-]+|[\s.–—-]+$/g, ''))
        .filter(part => part && !/^(?:(?:pan|all|across|anywhere in)[\s-]*)?india$/i.test(part)),
    )
    .filter(segment => segment.length);

  let at = segments.length - 1;
  while (at >= 0 && !segments[at].some(indianState)) at -= 1;
  if (at >= 0) {
    return {
      city: segments[at].find(part => !indianState(part)) || segments[at - 1]?.[0] || '',
      state: segments[at].map(indianState).find(Boolean) || '',
      postalcode,
    };
  }
  const city = segments[0]?.[0] || '';
  const sameCity = Boolean(city && company?.city && city.toLowerCase() === company.city.trim().toLowerCase());
  return { city, state: /^new delhi$/i.test(city) ? 'Delhi' : (sameCity && company?.state) || '', postalcode };
}

/**
 * The CTC range in the feed's form, "₹600000 - ₹800000 per year". Null when it is not one figure or
 * a range ("Up to 12 LPA", "6 LPA onwards", "As per industry"): Indeed documents no form for those,
 * so the feed puts the company's own words in the description instead of a wrong figure.
 */
export function feedSalary(text: string | null | undefined): string | null {
  const range = parseCtcRangeText(text);
  if (!range?.min) return null;
  const per = range.unit === 'MONTH' ? 'per month' : 'per year';
  if (range.max && range.max !== range.min) return `₹${range.min} - ₹${range.max} ${per}`;
  if (!range.max && /\+|\b(?:from|above|onwards?|min|minimum|at least|starting|starts)\b/i.test(String(text))) return null;
  return `₹${range.min} ${per}`;
}

/** ISO 8601 to the second, in UTC. A missing, unreadable or future time is now: Indeed hides jobs dated ahead. */
function feedInstant(value: string | null | undefined, now: Date): string {
  const at = new Date(value || '');
  return (Number.isNaN(at.getTime()) || at > now ? now : at).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/** One vacancy in the feed, with the link applications should come through (its `?src=indeed` link). */
export interface JobFeedItem {
  vacancy: CareersVacancy;
  url: string;
}

/**
 * The XML job feed in Indeed's format (https://docs.indeed.com/job-sync-xml/xml-feed): `<source>`
 * with one `<job>` per vacancy. Every job carries every element, empty when there is nothing to say,
 * as Indeed asks; text goes in CDATA sections. `referencenumber` is the vacancy's address and
 * `requisitionid` its requirement, so neither changes when the job description gets a new version.
 */
export function buildJobFeedXml(input: {
  publisher: string;
  publisherUrl: string;
  /** The company's Indeed employer account, which Indeed checks the jobs against. */
  indeedAccountEmail?: string | null;
  company?: Pick<CareersCompany, 'city' | 'state'> | null;
  items: JobFeedItem[];
  now?: Date;
}): string {
  const now = input.now ?? new Date();
  const tag = (name: string, value: string | null | undefined) => `    <${name}>${value ? cdata(value) : ''}</${name}>\n`;
  const jobs = input.items
    .map(({ vacancy, url }) => {
      const { city, state, postalcode } = feedLocation(vacancy.location, input.company);
      const salary = feedSalary(vacancy.ctcRangeText);
      const payNote = vacancy.ctcRangeText && !salary ? `<p>CTC: ${escapeHtml(vacancy.ctcRangeText)}</p>` : '';
      return (
        '  <job>\n' +
        tag('title', vacancy.title) +
        tag('date', feedInstant(vacancy.publishedAt, now)) +
        tag('referencenumber', vacancy.slug) +
        tag('requisitionid', vacancy.requirementId || vacancy.jobDescriptionId || vacancy.slug) +
        // Indeed counts its clicks by source=Indeed; our own `src` files the application.
        tag('url', `${url}${url.includes('?') ? '&' : '?'}source=Indeed`) +
        tag('company', input.publisher) +
        tag('sourcename', input.publisher) +
        tag('city', city) +
        tag('state', state) +
        tag('country', 'IN') +
        tag('postalcode', postalcode) +
        tag('email', input.indeedAccountEmail) +
        tag('description', payNote + vacancyDescriptionHtml(vacancy)) +
        tag('salary', salary) +
        tag('education', vacancy.qualification) +
        tag('jobtype', vacancy.employmentType ? FEED_JOB_TYPES[vacancy.employmentType] : null) +
        tag('category', vacancy.department) +
        tag('experience', vacancy.experience) +
        tag('expirationdate', vacancy.closesOn) +
        '  </job>\n'
      );
    })
    .join('');
  return (
    '<?xml version="1.0" encoding="utf-8"?>\n' +
    '<source>\n' +
    `  <publisher>${xmlEscape(input.publisher)}</publisher>\n` +
    `  <publisherurl>${xmlEscape(input.publisherUrl)}</publisherurl>\n` +
    `  <lastBuildDate>${xmlEscape(now.toUTCString())}</lastBuildDate>\n` +
    jobs +
    '</source>\n'
  );
}

/* ------------------------------------------------------------------------------------------------
 * The applicant
 * ---------------------------------------------------------------------------------------------- */

export interface CareersApplicant {
  name: string;
  email: string;
  /** Ten digits for an Indian number; `+<country><number>` for any other. */
  mobile: string;
  currentLocation: string;
  totalExperienceYears: number;
  currentCompany: string;
  currentDesignation: string;
  /** Null when not given. */
  noticePeriodDays: number | null;
  consent: boolean;
}

export type CareersApplicantField = keyof CareersApplicant;

/** The ten digits of an Indian mobile (+91, 91 or 0 in front dropped); `+<digits>` for another country; null if neither. */
export function normaliseMobile(value: unknown): string | null {
  const raw = typeof value === 'string' ? value.trim() : typeof value === 'number' ? String(value) : '';
  if (!raw) return null;
  const digits = raw.replace(/\D/g, '');
  const indian = /^(?:91|0)?([6-9]\d{9})$/.exec(digits);
  if (indian && (!raw.startsWith('+') || digits.startsWith('91'))) return indian[1];
  if (raw.startsWith('+') && !digits.startsWith('91') && digits.length >= 8 && digits.length <= 15) return `+${digits}`;
  return null;
}

const NAME_PATTERN = /^[\p{L}\p{M}][\p{L}\p{M} .'-]*$/u;
const CONTROL = /[\u0000-\u001f\u007f]/g;

const field = (value: unknown, max: number) =>
  typeof value === 'string' ? value.replace(CONTROL, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '';

const truthy = (value: unknown) => value === true || value === 'true' || value === 'on' || value === '1' || value === 'yes';

/**
 * The applicant's details from the form, cleaned, with a message per field that is wrong. Name,
 * email, mobile, current location and total experience are required; consent only when the careers
 * settings ask for it.
 */
export function validateApplicant(
  raw: Record<string, unknown>,
  options: { consentRequired: boolean },
): { applicant: CareersApplicant | null; errors: Partial<Record<CareersApplicantField, string>> } {
  const errors: Partial<Record<CareersApplicantField, string>> = {};

  const name = field(raw.name, 100);
  if (!name) errors.name = 'Enter your full name.';
  else if (name.replace(/[^\p{L}]/gu, '').length < 2 || !NAME_PATTERN.test(name)) errors.name = 'Enter your name in letters only.';

  const email = field(raw.email, 254).toLowerCase();
  if (!email) errors.email = 'Enter your email address.';
  else if (!EMAIL_PATTERN.test(email)) errors.email = 'Enter a valid email address.';

  const mobileRaw = field(raw.mobile, 30);
  const mobile = normaliseMobile(mobileRaw);
  if (!mobileRaw) errors.mobile = 'Enter your mobile number.';
  else if (!mobile) errors.mobile = 'Enter a 10-digit Indian mobile number, or an international number starting with +.';

  const currentLocation = field(raw.currentLocation, 120);
  if (!currentLocation) errors.currentLocation = 'Enter where you live now.';

  const experienceText = field(raw.totalExperienceYears, 10);
  const experience = Number(experienceText);
  if (experienceText === '') errors.totalExperienceYears = 'Enter your total experience in years (0 if you are a fresher).';
  else if (!Number.isFinite(experience) || experience < 0 || experience > 60) errors.totalExperienceYears = 'Enter your experience in years, between 0 and 60.';

  const noticeText = field(raw.noticePeriodDays, 10);
  const notice = Number(noticeText);
  if (noticeText !== '' && (!Number.isInteger(notice) || notice < 0 || notice > 365)) errors.noticePeriodDays = 'Enter your notice period in whole days, between 0 and 365.';

  const consent = truthy(raw.consent);
  if (options.consentRequired && !consent) errors.consent = 'Please tick the box to agree before applying.';

  if (Object.keys(errors).length) return { applicant: null, errors };
  return {
    applicant: {
      name,
      email,
      mobile: mobile as string,
      currentLocation,
      totalExperienceYears: Math.round(experience * 10) / 10,
      currentCompany: field(raw.currentCompany, 150),
      currentDesignation: field(raw.currentDesignation, 150),
      noticePeriodDays: noticeText === '' ? null : notice,
      consent,
    },
    errors,
  };
}

/** A referral mark from a link (`ref`): a user id or an employee code, nothing else. */
export const cleanReferralMark = (value: unknown): string | null =>
  typeof value === 'string' && /^[A-Za-z0-9_-]{2,64}$/.test(value.trim()) ? value.trim() : null;
