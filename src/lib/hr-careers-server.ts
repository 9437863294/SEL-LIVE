import 'server-only';

import { getCompanyProfile } from '@/lib/company-profile-server';
import { formatCompanyAddress } from '@/lib/company-profile';
import {
  DEFAULT_HR_SETTINGS,
  HR_COLLECTIONS,
  isRecruitingStatus,
  type HrRequirement,
  type HrSettings,
  type JobDescription,
} from '@/lib/hr-requirement';
import {
  careersVacancyOf,
  isPostingOpen,
  isPostingSlug,
  pickVacancyPosting,
  type CareersPublicCompany,
  type CareersVacancy,
  type JobChannelKey,
} from '@/lib/hr-careers';
import type { HrCareersSettings, JobPosting } from '@/lib/hr-recruitment-automation';
import { loadHrServerSettings, type HrAdminDb, type HrServerSettings } from '@/lib/hr-settings-server';

/**
 * The careers pages, the job feed and the apply route read vacancies here (Admin SDK). See
 * src/lib/hr-careers.ts for what publishing does and does not do.
 *
 * A vacancy is shown only while all of these hold: careers publishing is on in HR Settings, its
 * job description is Published and not deleted, its posting is LIVE and not past its closing date
 * (India time), and its requirement is still recruiting. Anything else reads "no longer open".
 */

type JobDescriptionDoc = JobDescription & { isDeleted?: boolean; posting?: JobPosting | null };
type RequirementDoc = HrRequirement & { isDeleted?: boolean };

export interface CareersRecord {
  organizationId: string;
  jobDescription: JobDescriptionDoc;
  requirement: RequirementDoc | null;
  posting: JobPosting;
  vacancy: CareersVacancy;
}

/** What the public pages show of the company: name, logo, contacts, head office. */
export async function loadCareersCompany(): Promise<CareersPublicCompany> {
  const profile = await getCompanyProfile();
  return {
    name: profile.legalName || 'Our company',
    shortName: profile.shortName || null,
    tagline: profile.tagline || null,
    logoUrl: profile.logoUrl || null,
    // Company Profile often holds "www.example.com"; feeds and markup need a full address.
    website: profile.website ? (/^https?:\/\//i.test(profile.website.trim()) ? profile.website.trim() : `https://${profile.website.trim()}`) : null,
    email: profile.email || null,
    phone: profile.phone || null,
    city: profile.city || null,
    state: profile.state || null,
    pincode: profile.pincode || null,
    address: formatCompanyAddress(profile, { singleLine: true }) || null,
  };
}

/** The address the public sees this app at: the configured one, else the request's own. */
export function careersBaseUrl(headers: Pick<Headers, 'get'>): string {
  const configured = process.env.NEXT_PUBLIC_APP_URL || process.env.APP_BASE_URL || '';
  if (configured) return configured.replace(/\/+$/, '');
  const host = headers.get('x-forwarded-host') || headers.get('host') || 'localhost:3000';
  const proto = (headers.get('x-forwarded-proto') || (host.startsWith('localhost') || host.startsWith('127.') ? 'http' : 'https')).split(',')[0].trim();
  return `${proto}://${host}`.replace(/\/+$/, '');
}

const isLiveDoc = (jd: JobDescriptionDoc) =>
  jd.isDeleted !== true && jd.status === 'Published' && Boolean(jd.posting?.slug) && jd.posting?.status === 'LIVE';

/** Every job description with a LIVE posting, across organisations (one equality query, no composite index). */
async function loadLiveJobDescriptions(db: HrAdminDb): Promise<JobDescriptionDoc[]> {
  const snapshot = await db.collection(HR_COLLECTIONS.jobDescriptions).where('posting.status', '==', 'LIVE').get();
  return snapshot.docs.map(entry => ({ id: entry.id, ...entry.data() }) as JobDescriptionDoc).filter(isLiveDoc);
}

/**
 * The organisation the careers page and the feed speak for: `CAREERS_ORGANIZATION_ID` when set,
 * else the one with the most live vacancies, else 'default' (what every user without an
 * organisation belongs to).
 */
export function careersOrganizationOf(live: Array<{ organizationId?: string }>): string {
  const configured = (process.env.CAREERS_ORGANIZATION_ID || '').trim();
  if (configured) return configured;
  const counts = new Map<string, number>();
  for (const jd of live) {
    const id = jd.organizationId || 'default';
    counts.set(id, (counts.get(id) || 0) + 1);
  }
  let best = 'default';
  let bestCount = 0;
  for (const [id, count] of counts) {
    if (count > bestCount) {
      best = id;
      bestCount = count;
    }
  }
  return best;
}

async function loadRequirements(db: HrAdminDb, ids: string[]): Promise<Map<string, RequirementDoc>> {
  const unique = Array.from(new Set(ids.filter(Boolean)));
  const found = new Map<string, RequirementDoc>();
  if (!unique.length) return found;
  const snapshots = await db.getAll(...unique.map(id => db.collection(HR_COLLECTIONS.requirements).doc(id)));
  for (const snapshot of snapshots) {
    if (snapshot.exists) found.set(snapshot.id, { id: snapshot.id, ...snapshot.data() } as RequirementDoc);
  }
  return found;
}

const recruiting = (requirement: RequirementDoc | null | undefined) =>
  Boolean(requirement) && requirement!.isDeleted !== true && isRecruitingStatus(requirement!.status);

function recordOf(jd: JobDescriptionDoc, requirement: RequirementDoc | null): CareersRecord {
  const posting = jd.posting as JobPosting;
  return {
    organizationId: jd.organizationId || 'default',
    jobDescription: jd,
    requirement,
    posting,
    vacancy: careersVacancyOf({ jobDescription: jd, requirement, posting }),
  };
}

export interface CareersIndex {
  organizationId: string;
  settings: HrCareersSettings;
  /** Every open vacancy of the organisation, newest first. */
  records: CareersRecord[];
}

/**
 * The open vacancies of the careers organisation, newest first. With `channels`, only those
 * published to any of them (the careers page lists `careers`, the feed `JOB_FEED_CHANNELS`).
 */
export async function loadOpenVacancies(db: HrAdminDb, options: { channels?: readonly JobChannelKey[]; now?: Date } = {}): Promise<CareersIndex> {
  const live = await loadLiveJobDescriptions(db);
  const organizationId = careersOrganizationOf(live);
  const serverSettings = await loadHrServerSettings(db, organizationId);
  const settings = serverSettings.careers;
  if (!settings.enabled) return { organizationId, settings, records: [] };

  const mine = live.filter(jd => (jd.organizationId || 'default') === organizationId && isPostingOpen(jd.posting, options.now));
  const requirements = await loadRequirements(db, mine.map(jd => jd.requirementId || ''));
  const records = mine
    .map(jd => recordOf(jd, requirements.get(jd.requirementId || '') ?? null))
    .filter(record => recruiting(record.requirement))
    .filter(record => !options.channels || options.channels.some(channel => record.posting.channels.includes(channel)))
    .sort((a, b) => String(b.posting.publishedAt || '').localeCompare(String(a.posting.publishedAt || '')));
  return { organizationId, settings, records };
}

export interface CareersLookup {
  /** open: taking applications; closed: known but not open; unknown: no such vacancy. */
  state: 'open' | 'closed' | 'unknown';
  record: CareersRecord | null;
  settings: HrServerSettings | null;
}

/** A vacancy by its address, with whether it takes applications now. */
export async function findVacancyBySlug(db: HrAdminDb, slug: string, now?: Date): Promise<CareersLookup> {
  if (!isPostingSlug(slug)) return { state: 'unknown', record: null, settings: null };
  // A newer version of the job description carries the address on, so several versions can hold it:
  // the live one is the vacancy, else the one published last.
  const snapshot = await db.collection(HR_COLLECTIONS.jobDescriptions).where('posting.slug', '==', slug).limit(20).get();
  const jd = pickVacancyPosting(
    snapshot.docs.map(entry => ({ id: entry.id, ...entry.data() }) as JobDescriptionDoc).filter(entry => entry.isDeleted !== true),
  );
  if (!jd) return { state: 'unknown', record: null, settings: null };

  const organizationId = jd.organizationId || 'default';
  const [settings, requirements] = await Promise.all([loadHrServerSettings(db, organizationId), loadRequirements(db, [jd.requirementId || ''])]);
  const requirement = requirements.get(jd.requirementId || '') ?? null;
  const record = recordOf(jd, requirement);
  const open = settings.careers.enabled && isLiveDoc(jd) && isPostingOpen(jd.posting, now) && recruiting(requirement);
  return { state: open ? 'open' : 'closed', record, settings };
}

/** HR Settings' referral programme switch, merged over its default the way the screens do. */
export const referralSettingsOf = (settings: HrServerSettings): HrSettings['referrals'] => ({
  ...DEFAULT_HR_SETTINGS.referrals,
  ...((settings.raw.referrals as Partial<HrSettings['referrals']> | undefined) || {}),
});

/* ------------------------------------------------------------------------------------------------
 * Applying
 * ---------------------------------------------------------------------------------------------- */

/** The person behind a referral link: a user of the app (by id) or an employee (by code). */
export interface CareersReferrer {
  /** What referrals and candidates store as `referredByEmployeeId`. */
  employeeId: string;
  name: string;
  /** The app user, when the mark was a user id. */
  userId: string | null;
}

/**
 * Who `ref` names: a user of this organisation (by user id), else an active employee (by employee
 * number or greytHR id). Null when nobody matches; the application still goes in, without a referrer.
 */
export async function resolveReferrer(db: HrAdminDb, organizationId: string, mark: string | null): Promise<CareersReferrer | null> {
  if (!mark) return null;
  try {
    const user = await db.collection('users').doc(mark).get();
    if (user.exists) {
      const data = user.data() as { name?: string; email?: string; organizationId?: string; status?: string; employeeId?: string };
      if ((data.organizationId || 'default') === organizationId && data.status !== 'Inactive' && (data.name || data.email)) {
        return { employeeId: String(data.employeeId || mark), name: String(data.name || data.email), userId: mark };
      }
    }
    for (const field of ['employeeNo', 'employeeId'] as const) {
      const found = await db.collection('employees').where(field, '==', mark).limit(1).get();
      const employee = found.docs[0];
      if (employee) {
        const data = employee.data() as { name?: string; status?: string };
        if (data.status !== 'Inactive' && data.name) return { employeeId: employee.id, name: String(data.name), userId: null };
      }
    }
  } catch (error) {
    console.error('[careers] could not look up the referrer', error);
  }
  return null;
}

type CandidateDoc = { id: string; organizationId?: string; isDeleted?: boolean; email?: string; mobile?: string; [key: string]: unknown };

/**
 * The organisation's candidate with this email or mobile (deleted ones skipped). An email match wins
 * over a mobile match: two people can share a family phone, rarely an inbox.
 */
export async function findExistingCandidate(db: HrAdminDb, organizationId: string, applicant: { email: string; mobile: string }): Promise<CandidateDoc | null> {
  const collection = db.collection(HR_COLLECTIONS.candidates);
  const mobiles = applicant.mobile.startsWith('+') ? [applicant.mobile] : [applicant.mobile, `+91${applicant.mobile}`, `+91 ${applicant.mobile}`, `0${applicant.mobile}`];
  // One field per query (single-field indexes only); the organisation is checked here.
  const emailQuery = collection.where('email', '==', applicant.email).limit(20).get();
  const mobileQuery = collection.where('mobile', 'in', mobiles).limit(20).get();
  const [byEmail, byMobile] = await Promise.all([emailQuery, mobileQuery]);
  const live = (docs: FirebaseFirestore.QueryDocumentSnapshot[]) =>
    docs
      .map(entry => ({ id: entry.id, ...entry.data() }) as CandidateDoc)
      .filter(candidate => candidate.isDeleted !== true && (candidate.organizationId || 'default') === organizationId);
  return live(byEmail.docs)[0] ?? live(byMobile.docs)[0] ?? null;
}

/* ------------------------------------------------------------------------------------------------
 * A simple per-address throttle for the public form
 * ---------------------------------------------------------------------------------------------- */

const attempts = new Map<string, number[]>();

/**
 * Whether one more attempt from `key` is allowed: at most `limit` in `windowMs`. Per server
 * instance and in memory — enough to blunt a script hammering the form, not a security boundary.
 */
export function allowAttempt(key: string, limit = 6, windowMs = 10 * 60_000, now = Date.now()): boolean {
  if (attempts.size > 5000) {
    for (const [entry, times] of attempts) if (!times.some(time => now - time < windowMs)) attempts.delete(entry);
  }
  const recent = (attempts.get(key) || []).filter(time => now - time < windowMs);
  if (recent.length >= limit) {
    attempts.set(key, recent);
    return false;
  }
  recent.push(now);
  attempts.set(key, recent);
  return true;
}

/** The caller's address, as the load balancer passes it on. */
export function clientAddress(request: Request): string {
  const forwarded = request.headers.get('x-forwarded-for');
  return (forwarded ? forwarded.split(',')[0] : request.headers.get('x-real-ip') || 'unknown').trim() || 'unknown';
}
