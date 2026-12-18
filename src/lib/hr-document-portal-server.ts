import { randomBytes } from 'node:crypto';
import { FieldValue, type DocumentReference } from 'firebase-admin/firestore';
import type { getFirebaseAdminBucket, getFirebaseAdminFirestore } from '@/lib/firebase-admin';
import { companyEmailSignature, type CompanyProfile } from '@/lib/company-profile';
import { sendEmail } from '@/lib/mail';
import { loadEmailLogo, mailAttachmentOf, publicEmailBase } from '@/lib/email-inline-images';
import { emailInitials, hrEmailBadge, hrEmailButton, renderHrEmailFrame, type HrEmailFrameCompany } from '@/lib/hr-email-frame';
import { recordHrActivity } from '@/lib/hr-activity-server';
import {
  DEFAULT_DOCUMENT_CHECKLIST,
  HR_COLLECTIONS,
  summarizeDocumentChecklist,
  type Candidate,
  type DocumentVerificationStatus,
  type HrSettings,
  type JoiningRecord,
  type PreJoiningDocument,
} from '@/lib/hr-requirement';
import {
  DEFAULT_DOCUMENT_PORTAL_SETTINGS,
  DOCUMENT_LEVELS,
  DOCUMENT_LEVEL_CANDIDATE_LABELS,
  DOCUMENT_STORAGE_PREFIX,
  checklistEntryOf,
  documentFileLimits,
  documentLevelOf,
  documentPortalSettingsOf,
  documentPortalState,
  documentPortalUrl,
  fillDocumentTokens,
  isRequiredLevel,
  sortDocuments,
  type CandidateDocumentPortal,
  type DocumentChecklistEntry,
  type DocumentFile,
  type DocumentLevel,
  type DocumentPortalItemView,
  type DocumentPortalView,
  type HrDocumentPortalSettings,
} from '@/lib/hr-document-portal';
import { escapeHtml } from '@/lib/hr-offer-email';

/**
 * The candidate document portal on the server (Admin SDK) — the half of
 * src/lib/hr-document-portal.ts that reads and writes. Shared by the `/api/hr/documents/*` routes
 * and the offer portal's acceptance, so a document requested from either place is the same record.
 *
 * The pure parts (status after files, the checklist seeding plan, the candidate's view, the email)
 * are exported on their own so tests/hr-document-portal.test.mjs checks them without a database.
 */

export type AdminDb = ReturnType<typeof getFirebaseAdminFirestore>;
export type AdminBucket = ReturnType<typeof getFirebaseAdminBucket>;

/** A document row as stored, with the soft-delete marker HR's deletes leave. */
export type PortalDocumentRow = PreJoiningDocument & { isDeleted?: boolean | null };

export type PortalCandidate = Candidate & { isDeleted?: boolean | null };

/** Who did it, for audit fields and the activity trail: an HR user, or the candidate on the portal. */
export interface PortalActor {
  userId: string;
  userName: string;
}

export const candidatePortalActor = (candidate: { id: string; name?: string }): PortalActor => ({
  userId: `candidate:${candidate.id}`,
  userName: `${candidate.name || 'Candidate'} (document portal)`,
});

/* ── pure helpers ─────────────────────────────────────────────────────────────────────────────── */

const SETTLED: DocumentVerificationStatus[] = ['VERIFIED', 'WAIVED'];

/** Whether the candidate may still add or remove files: not once HR verified or waived it. */
export const candidateMayEdit = (status: DocumentVerificationStatus | string | undefined) =>
  !SETTLED.includes((status || 'PENDING') as DocumentVerificationStatus);

/**
 * A document's status once it holds `fileCount` files and needs `minFiles`:
 * - verified and waived stay as they are (HR's decision stands);
 * - enough files: PENDING, REJECTED and REUPLOAD_REQUIRED become UPLOADED; UPLOADED and
 *   UNDER_VERIFICATION stay;
 * - too few: UPLOADED and UNDER_VERIFICATION go back to PENDING; a re-upload HR asked for stays
 *   asked for, so its remark keeps showing until the candidate has sent enough.
 */
export function documentStatusAfterFiles(
  status: DocumentVerificationStatus | string | undefined,
  fileCount: number,
  minFiles: number,
): DocumentVerificationStatus {
  const current = (status || 'PENDING') as DocumentVerificationStatus;
  if (SETTLED.includes(current)) return current;
  if (fileCount >= Math.max(1, minFiles)) {
    return current === 'UNDER_VERIFICATION' || current === 'UPLOADED' ? current : 'UPLOADED';
  }
  if (current === 'UPLOADED' || current === 'UNDER_VERIFICATION') return 'PENDING';
  return current;
}

/** "Previous Salary Slips" — trimmed, spaces collapsed, at most 80 characters; empty when blank. */
export function cleanDocumentType(value: unknown): string {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, 80) : '';
}

/** A file name safe to store and to put in a header; never empty. */
export function safeDocumentFileName(fileName: string): string {
  // A whitelist rather than a list of forbidden characters: no character class here may hold a
  // colon, which Tailwind's class scanner reads as an arbitrary CSS property.
  const cleaned = (fileName || '')
    .replace(/[^\p{L}\p{M}\p{N} ._()-]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return (cleaned || 'document').slice(-120);
}

/** YYYY-MM-DD or null. */
export function cleanDueDate(value: unknown): string | null {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value.trim()) ? value.trim() : null;
}

export const newPortalToken = () => randomBytes(24).toString('hex');

/** When a link made now for `validDays` days expires; null for 0 (open until HR closes it). */
export function portalExpiry(validDays: number, now: Date = new Date()): string | null {
  const days = Math.max(0, Math.round(Number(validDays) || 0));
  return days > 0 ? new Date(now.getTime() + days * 86_400_000).toISOString() : null;
}

/** A new open link. Only defined keys, so it can go to Firestore as it is. */
export function newDocumentPortal(input: {
  settings: Pick<HrDocumentPortalSettings, 'linkValidDays' | 'allowCandidateAdditions'>;
  actor: PortalActor;
  validDays?: number;
  allowAdditions?: boolean;
  message?: string | null;
  now?: Date;
}): CandidateDocumentPortal {
  const now = input.now ?? new Date();
  return {
    token: newPortalToken(),
    status: 'OPEN',
    createdAt: now.toISOString(),
    createdById: input.actor.userId,
    createdByName: input.actor.userName,
    expiresAt: portalExpiry(input.validDays ?? input.settings.linkValidDays, now),
    allowAdditions: input.allowAdditions ?? input.settings.allowCandidateAdditions,
    message: (input.message || '').trim() || null,
    emailCount: 0,
    openCount: 0,
  };
}

/** Removes keys whose value is undefined, so an object can be written to Firestore. */
export function withoutUndefined<T extends Record<string, unknown>>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined)) as T;
}

/** The lower-cased name a document is matched by, so "PAN" and " pan " are the same request. */
const typeKey = (value: string | undefined) => (value || '').replace(/\s+/g, ' ').trim().toLowerCase();

/**
 * What seeding the checklist for a candidate would do, without doing it:
 * - `create`: the checklist entries that apply (by employment type, when it is known) and that the
 *   candidate does not already have a live row for, each filled by `checklistEntryOf`;
 * - `adopt`: the candidate's live rows requested before the offer (no `joiningRecordId`), which
 *   now belong to this offer and joining record — so a document asked for before the interview
 *   is not asked for again.
 */
export function planChecklistSeed(input: {
  checklist: readonly DocumentChecklistEntry[];
  employmentType?: string | null;
  existing: ReadonlyArray<{ id: string; documentType?: string; joiningRecordId?: string | null; offerId?: string | null; isDeleted?: boolean | null }>;
  joiningRecordId?: string | null;
  offerId?: string | null;
}): { create: Array<ReturnType<typeof checklistEntryOf> & { order: number }>; adopt: string[] } {
  const live = input.existing.filter(row => row.isDeleted !== true);
  const have = new Set(live.map(row => typeKey(row.documentType)));
  const create: Array<ReturnType<typeof checklistEntryOf> & { order: number }> = [];
  input.checklist.forEach((raw, index) => {
    if (!raw || !cleanDocumentType(raw.documentType)) return;
    const entry = checklistEntryOf({ ...raw, documentType: cleanDocumentType(raw.documentType) });
    if (input.employmentType && entry.appliesTo.length && !entry.appliesTo.includes(input.employmentType)) return;
    const key = typeKey(entry.documentType);
    if (have.has(key)) return;
    have.add(key);
    create.push({ ...entry, order: index });
  });
  const adopt =
    input.joiningRecordId || input.offerId
      ? live.filter(row => (input.joiningRecordId && !row.joiningRecordId) || (input.offerId && !row.offerId)).map(row => row.id)
      : [];
  return { create, adopt };
}

/** One row as the candidate sees it: names and sizes of files, never paths, never HR's fields. */
export function documentPortalItemView(row: PortalDocumentRow): DocumentPortalItemView {
  const limits = documentFileLimits(row);
  const files = Array.isArray(row.files) ? row.files : [];
  return {
    id: row.id,
    documentType: row.documentType,
    level: documentLevelOf(row),
    note: (row.note || '').trim() || null,
    dueDate: cleanDueDate(row.dueDate),
    status: row.status || 'PENDING',
    remarks: row.status === 'REJECTED' || row.status === 'REUPLOAD_REQUIRED' ? (row.verificationRemarks || '').trim() || null : null,
    minFiles: limits.min,
    maxFiles: limits.max,
    files: files.map(file => ({ id: file.id, fileName: file.fileName, fileSize: Number(file.fileSize) || 0, uploadedAt: file.uploadedAt })),
    addedBy: row.addedBy === 'candidate' ? 'candidate' : row.addedBy === 'hr' ? 'hr' : 'checklist',
    canUpload: candidateMayEdit(row.status),
  };
}

/** What a candidate's facts are called in the page intro and the email. */
export interface CandidateDocumentContext {
  applicationId: string | null;
  requirementId: string | null;
  offerId: string | null;
  joiningRecordId: string | null;
  designation: string | null;
  joiningDate: string | null;
  employmentType: string | null;
  /** The candidate accepted the offer (a live joining record or an ACCEPTED offer). */
  offerAccepted: boolean;
  /** The appointment letter is issued on the joining record, or the candidate has joined. */
  appointed: boolean;
}

/** "18 January 2027", in India's calendar. */
export function portalDate(value: string | null | undefined): string {
  if (!value) return '';
  const date = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00+05:30`) : new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' });
}

const firstNameOf = (name: string) => (name || '').trim().split(/\s+/)[0] || 'there';

/** The `{token}` values for the page intro and the email. */
export function documentTokenValues(input: {
  candidate: Pick<Candidate, 'name'>;
  context: Pick<CandidateDocumentContext, 'designation' | 'joiningDate'>;
  portal: Pick<CandidateDocumentPortal, 'expiresAt'> | null;
  company: Pick<CompanyProfile, 'legalName'> | null;
  items: ReadonlyArray<Pick<PortalDocumentRow, 'level' | 'mandatory'>>;
  url?: string;
}): Record<string, string | number> {
  return {
    candidateName: input.candidate.name || 'Candidate',
    firstName: firstNameOf(input.candidate.name),
    designation: input.context.designation || 'new',
    company: input.company?.legalName || 'the company',
    joiningDate: portalDate(input.context.joiningDate) || 'to be confirmed',
    expiresOn: input.portal?.expiresAt ? portalDate(input.portal.expiresAt) : 'HR closes it',
    documentCount: input.items.length,
    requiredCount: input.items.filter(item => isRequiredLevel(documentLevelOf(item))).length,
    link: input.url || '',
  };
}

/** The candidate's page, from what the server has read. */
export function buildDocumentPortalView(input: {
  candidate: Pick<Candidate, 'name'>;
  context: Pick<CandidateDocumentContext, 'designation' | 'joiningDate'> & Partial<Pick<CandidateDocumentContext, 'offerAccepted' | 'appointed'>>;
  portal: CandidateDocumentPortal;
  settings: HrDocumentPortalSettings;
  company: Pick<CompanyProfile, 'legalName' | 'email' | 'phone'> | null;
  items: readonly PortalDocumentRow[];
}): DocumentPortalView {
  const items = sortDocuments(input.items.filter(row => row.isDeleted !== true));
  const added = items.filter(row => row.addedBy === 'candidate').length;
  // Nobody is welcomed as a new joiner before the stage HR chose (by default, the appointment letter).
  const welcome =
    input.settings.welcomeFrom === 'offer-accepted'
      ? input.context.offerAccepted === true
      : input.settings.welcomeFrom === 'appointment'
        ? input.context.appointed === true
        : false;
  return {
    candidateName: input.candidate.name || 'Candidate',
    firstName: firstNameOf(input.candidate.name),
    designation: input.context.designation,
    // A joining date is a promise of a job: shown only once the candidate is welcomed as a joiner.
    joiningDate: welcome ? input.context.joiningDate : null,
    expiresAt: input.portal.expiresAt,
    message: (input.portal.message || '').trim() || null,
    intro: fillDocumentTokens(input.settings.pageIntro, documentTokenValues({ ...input, items })),
    allowAdditions: input.portal.allowAdditions === true && input.settings.maxCandidateAdditions > 0,
    additionsLeft: Math.max(0, input.settings.maxCandidateAdditions - added),
    maxFileMb: input.settings.maxFileMb,
    allowedKinds: input.settings.allowedKinds,
    contact: {
      name: input.settings.contactName || 'HR Department',
      email: input.settings.contactEmail || input.company?.email || '',
      phone: input.settings.contactPhone || input.company?.phone || '',
    },
    texts: {
      welcome: input.settings.welcomeLine,
      headline: input.settings.companyHeadline,
      about: input.settings.aboutHeadline,
      support: input.settings.supportText,
    },
    submittedAt: input.portal.submittedAt || null,
    welcome,
    items: items.map(documentPortalItemView),
  };
}

/** Colours of each level's heading in the email's list. */
const LEVEL_EMAIL_COLOURS: Record<DocumentLevel, string> = { priority: '#a43d69', mandatory: '#1f5fa8', optional: '#596781' };

/**
 * The upload-link email: HR's message, the button, and what is still wanted, by level — in the
 * frame the offer email uses (hr-email-frame.ts): full width, logo on top, blue headline band,
 * the company's signature in the footer.
 */
export function buildDocumentRequestEmail(input: {
  settings: HrDocumentPortalSettings;
  values: Record<string, string | number>;
  url: string;
  items: ReadonlyArray<Pick<PortalDocumentRow, 'documentType' | 'level' | 'mandatory' | 'minFiles' | 'maxFiles' | 'status' | 'isDeleted'>>;
  signature?: string;
  /** The header's logo and name; without one the company placeholder's name and initials show. */
  company?: HrEmailFrameCompany;
}): { subject: string; html: string; text: string } {
  const values = { ...input.values, link: input.url };
  const subject = fillDocumentTokens(input.settings.email.subject, values).replace(/\s+/g, ' ').trim() || 'Documents required';
  const paragraphs = fillDocumentTokens(input.settings.email.message, values)
    .split(/\n\s*\n/)
    .map(part => part.trim())
    .filter(Boolean);
  const wanted = sortDocuments(input.items.filter(item => item.isDeleted !== true && candidateMayEdit(item.status)));
  const groups = DOCUMENT_LEVELS.map(level => ({
    level,
    rows: wanted.filter(item => documentLevelOf(item) === level),
  })).filter(group => group.rows.length > 0);
  const describe = (item: (typeof wanted)[number]) => {
    const { min } = documentFileLimits(item);
    return `${item.documentType}${min > 1 ? ` (${min} files)` : ''}`;
  };

  const companyName = (input.company?.name || String(input.values.company ?? '')).trim();
  const headline = fillDocumentTokens(input.settings.email.headline, values)
    .split('\n')
    .map(line => escapeHtml(line.trim()))
    .filter(Boolean)
    .join('<br>');

  const body: string[] = [hrEmailBadge('DOCUMENTS REQUESTED')];
  for (const part of paragraphs) body.push(`<p style="margin:0 0 12px;font-size:14px">${part.split('\n').map(escapeHtml).join('<br>')}</p>`);
  body.push(hrEmailButton(input.url, input.settings.email.buttonLabel));
  if (groups.length) {
    body.push(
      '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:8px 0 6px;background:#f6f8fc;border:1px solid #e1e7f0;border-radius:12px"><tr><td style="padding:16px 18px">' +
        '<strong style="font-size:15px;color:#23334d">Documents we need</strong>' +
        groups
          .map(
            group =>
              `<p style="margin:12px 0 4px;font-size:12px;font-weight:bold;letter-spacing:1px;color:${LEVEL_EMAIL_COLOURS[group.level]}">${escapeHtml(
                DOCUMENT_LEVEL_CANDIDATE_LABELS[group.level].toUpperCase(),
              )}</p>` +
              group.rows.map(row => `<p style="margin:0 0 4px;font-size:13px">&#10003;&nbsp; ${escapeHtml(describe(row))}</p>`).join(''),
          )
          .join('') +
        '</td></tr></table>',
    );
  }

  const html = renderHrEmailFrame({
    title: subject,
    company: { ...(input.company ?? {}), name: companyName },
    eyebrow: input.settings.email.eyebrow,
    headlineHtml: headline,
    subLine: `Document request · ${emailInitials(companyName)}`,
    bodyHtml: body.join(''),
    footerLines: (input.signature || '').split('\n'),
  });

  const text = [
    ...paragraphs,
    `${input.settings.email.buttonLabel}: ${input.url}`,
    ...groups.map(group => `${DOCUMENT_LEVEL_CANDIDATE_LABELS[group.level]}:\n${group.rows.map(row => `- ${describe(row)}`).join('\n')}`),
    ...(input.signature ? [input.signature] : []),
  ].join('\n\n');

  return { subject, html, text };
}

/** The public address of the app, for the link the email carries. */
export function publicBaseUrl(request: Request): string {
  const configured = process.env.NEXT_PUBLIC_APP_URL || process.env.APP_BASE_URL || '';
  return (configured || new URL(request.url).origin).replace(/\/+$/, '');
}

/* ── reads ────────────────────────────────────────────────────────────────────────────────────── */

/** HR settings as stored, plus the portal settings and checklist read from them. */
export async function loadPortalSettings(db: AdminDb, organizationId: string): Promise<{
  raw: Partial<HrSettings> | null;
  portal: HrDocumentPortalSettings;
  checklist: DocumentChecklistEntry[];
}> {
  const snapshot = await db.collection(HR_COLLECTIONS.settings).doc(organizationId || 'default').get();
  const raw = (snapshot.exists ? snapshot.data() : null) as Partial<HrSettings> | null;
  const saved = raw?.documents?.checklist;
  // Mirrors loadHrSettings: a saved checklist replaces the default one, an empty or absent one does not.
  return {
    raw,
    portal: raw ? documentPortalSettingsOf(raw) : DEFAULT_DOCUMENT_PORTAL_SETTINGS,
    checklist: Array.isArray(saved) && saved.length ? saved : DEFAULT_DOCUMENT_CHECKLIST,
  };
}

export async function findCandidateByPortalToken(db: AdminDb, token: string) {
  const snapshot = await db.collection(HR_COLLECTIONS.candidates).where('documentPortal.token', '==', token).limit(1).get();
  if (snapshot.empty) return null;
  const entry = snapshot.docs[0];
  const candidate = { ...(entry.data() as object), id: entry.id } as PortalCandidate;
  if (candidate.isDeleted === true) return null;
  return { ref: entry.ref, candidate };
}

export async function loadCandidate(db: AdminDb, candidateId: string) {
  const ref = db.collection(HR_COLLECTIONS.candidates).doc(candidateId);
  const snapshot = await ref.get();
  if (!snapshot.exists) return null;
  const candidate = { ...(snapshot.data() as object), id: snapshot.id } as PortalCandidate;
  if (candidate.isDeleted === true) return null;
  return { ref, candidate };
}

/** The candidate's live document rows, sorted for display. */
export async function loadCandidateDocuments(db: AdminDb, organizationId: string, candidateId: string): Promise<PortalDocumentRow[]> {
  const snapshot = await db.collection(HR_COLLECTIONS.preJoining).where('candidateId', '==', candidateId).get();
  const rows = snapshot.docs
    .map(entry => ({ ...(entry.data() as object), id: entry.id }) as PortalDocumentRow)
    .filter(row => row.isDeleted !== true && (!organizationId || !row.organizationId || row.organizationId === organizationId));
  return sortDocuments(rows);
}

const millisOf = (value: unknown): number => {
  const asTimestamp = value as { toMillis?: () => number } | null;
  if (asTimestamp && typeof asTimestamp.toMillis === 'function') return asTimestamp.toMillis();
  const parsed = typeof value === 'string' ? Date.parse(value) : NaN;
  return Number.isFinite(parsed) ? parsed : 0;
};

const FINISHED_STAGES = ['REJECTED', 'WITHDRAWN', 'OFFER_REJECTED', 'NOT_JOINED', 'NO_SHOW', 'ON_HOLD', 'TALENT_POOL', 'NO_RESPONSE', 'BLACKLISTED'];

/**
 * Where the candidate is in hiring, for linking new documents and wording the page: their most
 * relevant application (one with a joining, else an offer, else the latest still in play), its
 * accepted offer and joining record, the position and the joining date.
 */
export async function candidateDocumentContext(db: AdminDb, organizationId: string, candidateId: string): Promise<CandidateDocumentContext> {
  const applicationsSnapshot = await db.collection(HR_COLLECTIONS.applications).where('candidateId', '==', candidateId).get();
  const applications = applicationsSnapshot.docs
    .map(entry => ({ ...(entry.data() as object), id: entry.id }) as Record<string, unknown> & { id: string })
    .filter(row => row.isDeleted !== true && (!organizationId || !row.organizationId || row.organizationId === organizationId));
  const score = (row: Record<string, unknown>) =>
    (row.joiningRecordId ? 4 : 0) + (row.offerId ? 2 : 0) + (FINISHED_STAGES.includes(String(row.stage || '')) ? 0 : 1);
  applications.sort((a, b) => score(b) - score(a) || millisOf(b.updatedAt ?? b.createdAt) - millisOf(a.updatedAt ?? a.createdAt));
  const application = applications[0] ?? null;

  const joiningId = typeof application?.joiningRecordId === 'string' ? application.joiningRecordId : '';
  const offerId = typeof application?.offerId === 'string' ? application.offerId : '';
  const [joiningSnapshot, offerSnapshot] = await Promise.all([
    joiningId ? db.collection(HR_COLLECTIONS.joiningRecords).doc(joiningId).get() : Promise.resolve(null),
    offerId ? db.collection(HR_COLLECTIONS.offers).doc(offerId).get() : Promise.resolve(null),
  ]);
  const joining = joiningSnapshot?.exists ? (joiningSnapshot.data() as JoiningRecord & { isDeleted?: boolean }) : null;
  const offer = offerSnapshot?.exists ? (offerSnapshot.data() as Record<string, unknown>) : null;
  const liveJoining = joining && joining.isDeleted !== true ? joining : null;
  const acceptedOffer = offer && offer.status === 'ACCEPTED' && offer.isDeleted !== true ? offer : null;

  let designation =
    liveJoining?.designation ||
    (typeof offer?.designation === 'string' ? offer.designation : '') ||
    (typeof application?.designation === 'string' ? application.designation : '');
  const requirementId = typeof application?.requirementId === 'string' ? application.requirementId : '';
  if (!designation && requirementId) {
    const requirement = await db.collection(HR_COLLECTIONS.requirements).doc(requirementId).get().catch(() => null);
    const value = requirement?.exists ? (requirement.data() as { designation?: string }).designation : '';
    designation = value || '';
  }

  return {
    applicationId: application?.id ?? null,
    requirementId: requirementId || null,
    offerId: acceptedOffer ? offerId : null,
    joiningRecordId: liveJoining ? joiningId : null,
    designation: designation || null,
    joiningDate:
      liveJoining?.revisedJoiningDate ||
      liveJoining?.plannedJoiningDate ||
      (acceptedOffer && typeof acceptedOffer.joiningDate === 'string' ? acceptedOffer.joiningDate : null) ||
      null,
    employmentType:
      liveJoining?.employmentType || (typeof offer?.employmentType === 'string' ? offer.employmentType : null) || null,
    offerAccepted: Boolean(liveJoining || acceptedOffer),
    appointed: Boolean(liveJoining && (liveJoining.appointmentLetter?.referenceNo || liveJoining.status === 'JOINED')),
  };
}

/* ── writes ───────────────────────────────────────────────────────────────────────────────────── */

/** The ids a new row carries from the candidate's context; only the ones that exist. */
function contextIds(context: Pick<CandidateDocumentContext, 'applicationId' | 'requirementId' | 'offerId' | 'joiningRecordId'>) {
  return {
    requirementId: context.requirementId || '',
    applicationId: context.applicationId || '',
    ...(context.offerId ? { offerId: context.offerId } : {}),
    ...(context.joiningRecordId ? { joiningRecordId: context.joiningRecordId } : {}),
  };
}

/** A new document row, ready to write (no undefined values). */
export function newDocumentRow(input: {
  organizationId: string;
  candidateId: string;
  context: Pick<CandidateDocumentContext, 'applicationId' | 'requirementId' | 'offerId' | 'joiningRecordId'>;
  documentType: string;
  level: DocumentLevel;
  note?: string | null;
  dueDate?: string | null;
  minFiles: number;
  maxFiles: number;
  addedBy: 'checklist' | 'hr' | 'candidate';
  actor: PortalActor;
  order?: number;
  files?: DocumentFile[];
}): Record<string, unknown> {
  const limits = documentFileLimits({ minFiles: input.minFiles, maxFiles: input.maxFiles });
  const files = input.files ?? [];
  return {
    organizationId: input.organizationId,
    candidateId: input.candidateId,
    ...contextIds(input.context),
    documentType: input.documentType,
    level: input.level,
    mandatory: isRequiredLevel(input.level),
    ...(input.note && input.note.trim() ? { note: input.note.trim().slice(0, 400) } : {}),
    ...(input.dueDate ? { dueDate: input.dueDate } : {}),
    minFiles: limits.min,
    maxFiles: limits.max,
    addedBy: input.addedBy,
    addedByName: input.actor.userName,
    order: input.order ?? 999,
    files,
    status: documentStatusAfterFiles('PENDING', files.length, limits.min),
    createdAt: FieldValue.serverTimestamp(),
    createdBy: input.actor.userId,
    createdByName: input.actor.userName,
    updatedAt: FieldValue.serverTimestamp(),
    updatedBy: input.actor.userId,
    updatedByName: input.actor.userName,
  };
}

/**
 * Adds the checklist's documents the candidate does not have yet, and links the rows they already
 * have (asked for before the offer) to the offer and joining record. Shared by the link route's
 * "seed" and by the offer portal's acceptance.
 */
export async function seedCandidateChecklist(
  db: AdminDb,
  input: {
    organizationId: string;
    candidateId: string;
    checklist: readonly DocumentChecklistEntry[];
    employmentType?: string | null;
    context: Pick<CandidateDocumentContext, 'applicationId' | 'requirementId' | 'offerId' | 'joiningRecordId'>;
    actor: PortalActor;
  },
): Promise<{ created: number; adopted: number }> {
  const existing = await loadCandidateDocuments(db, input.organizationId, input.candidateId);
  const plan = planChecklistSeed({
    checklist: input.checklist,
    employmentType: input.employmentType,
    existing,
    joiningRecordId: input.context.joiningRecordId,
    offerId: input.context.offerId,
  });
  if (!plan.create.length && !plan.adopt.length) return { created: 0, adopted: 0 };

  const batch = db.batch();
  for (const entry of plan.create) {
    batch.set(
      db.collection(HR_COLLECTIONS.preJoining).doc(),
      newDocumentRow({
        organizationId: input.organizationId,
        candidateId: input.candidateId,
        context: input.context,
        documentType: entry.documentType,
        level: entry.level,
        note: entry.note,
        minFiles: entry.minFiles,
        maxFiles: entry.maxFiles,
        addedBy: 'checklist',
        actor: input.actor,
        order: entry.order,
      }),
    );
  }
  for (const id of plan.adopt) {
    const row = existing.find(entry => entry.id === id);
    batch.update(db.collection(HR_COLLECTIONS.preJoining).doc(id), {
      ...(input.context.offerId && !row?.offerId ? { offerId: input.context.offerId } : {}),
      ...(input.context.joiningRecordId && !row?.joiningRecordId ? { joiningRecordId: input.context.joiningRecordId } : {}),
      ...(input.context.applicationId && !row?.applicationId ? { applicationId: input.context.applicationId } : {}),
      ...(input.context.requirementId && !row?.requirementId ? { requirementId: input.context.requirementId } : {}),
      updatedAt: FieldValue.serverTimestamp(),
    });
  }
  await batch.commit();
  if (input.context.joiningRecordId) await refreshJoiningDocumentStateAdmin(db, input.context.joiningRecordId);
  return { created: plan.create.length, adopted: plan.adopt.length };
}

/**
 * Recomputes a joining record's document readiness from its rows — the Admin twin of
 * `refreshJoiningDocumentState` in hr-requirement-service.ts, for changes made on the server (the
 * candidate's uploads). Deleted rows do not count; levels decide what is required.
 */
export async function refreshJoiningDocumentStateAdmin(db: AdminDb, joiningRecordId: string): Promise<void> {
  const joiningRef = db.collection(HR_COLLECTIONS.joiningRecords).doc(joiningRecordId);
  const [joiningSnapshot, documentSnapshot] = await Promise.all([
    joiningRef.get(),
    db.collection(HR_COLLECTIONS.preJoining).where('joiningRecordId', '==', joiningRecordId).get(),
  ]);
  if (!joiningSnapshot.exists) return;
  const joining = joiningSnapshot.data() as JoiningRecord;
  const rows = documentSnapshot.docs.map(entry => entry.data() as PortalDocumentRow).filter(row => row.isDeleted !== true);
  const summary = summarizeDocumentChecklist(rows.map(row => ({ status: row.status, mandatory: isRequiredLevel(documentLevelOf(row)) })));
  const movable: JoiningRecord['status'][] = ['DOCUMENTS_PENDING', 'CONFIRMATION_PENDING', 'CONFIRMED'];
  const status: JoiningRecord['status'] = !movable.includes(joining.status)
    ? joining.status
    : summary.readyForJoining
      ? joining.status === 'CONFIRMED'
        ? 'CONFIRMED'
        : 'CONFIRMATION_PENDING'
      : 'DOCUMENTS_PENDING';
  await joiningRef.update({
    documentsReady: summary.readyForJoining,
    documentCompletionPercent: summary.completionPercent,
    status,
  });
}

/**
 * An entry in the HR activity trail and the central audit trail (recordHrActivity). A candidate's
 * own action (actor `candidate:<id>`) is recorded as theirs, apart from SEL users. Never throws.
 */
export async function logPortalActivity(
  db: AdminDb,
  entry: {
    organizationId: string;
    entityType: 'preJoining' | 'candidate';
    entityId: string;
    requirementId?: string | null;
    action: string;
    summary: string;
    actor: PortalActor;
    newValue?: Record<string, unknown> | null;
    remarks?: string;
  },
): Promise<void> {
  const byCandidate = entry.actor.userId.startsWith('candidate:');
  await recordHrActivity(db, {
    organizationId: entry.organizationId,
    entityType: entry.entityType,
    entityId: entry.entityId,
    requirementId: entry.requirementId || null,
    action: entry.action,
    summary: entry.summary,
    newValue: entry.newValue ?? null,
    remarks: entry.remarks,
    actor: entry.actor,
    candidateId: byCandidate ? entry.actor.userId : null,
    // The candidate's page address carries their private token, so only its route is kept.
    pagePath: byCandidate ? '/documents' : null,
  }).catch(error => console.error('[hr/documents] could not write the activity entry', error));
}

/**
 * Makes sure the candidate has an open link: returns the open one, or writes a new one (a closed or
 * expired link is replaced, not revived — the old address stays dead).
 */
export async function ensureOpenDocumentPortal(
  input: {
    candidateRef: DocumentReference;
    candidate: PortalCandidate;
    settings: HrDocumentPortalSettings;
    actor: PortalActor;
  },
): Promise<{ portal: CandidateDocumentPortal; created: boolean }> {
  const current = input.candidate.documentPortal;
  if (current && documentPortalState(current) === 'open') return { portal: current, created: false };
  const portal = newDocumentPortal({ settings: input.settings, actor: input.actor });
  await input.candidateRef.update({ documentPortal: withoutUndefined(portal as unknown as Record<string, unknown>) });
  return { portal, created: true };
}

/**
 * Emails the candidate their link and records the outcome on the link. Never throws: the result
 * says what happened, already written for a person.
 */
export async function sendDocumentPortalEmail(
  db: AdminDb,
  input: {
    candidateRef: DocumentReference;
    candidate: PortalCandidate;
    portal: CandidateDocumentPortal;
    to: string;
    settings: HrDocumentPortalSettings;
    company: CompanyProfile | null;
    baseUrl: string;
    actor: PortalActor;
    context: CandidateDocumentContext;
    items: readonly PortalDocumentRow[];
  },
): Promise<{ ok: true; to: string; url: string } | { ok: false; error: string; url: string }> {
  const url = documentPortalUrl(input.baseUrl, input.portal.token);
  try {
    const values = documentTokenValues({
      candidate: input.candidate,
      context: input.context,
      portal: input.portal,
      company: input.company,
      items: input.items,
      url,
    });
    // The logo travels inside the email (a linked one never shows in Gmail when sent from localhost).
    const logo = await loadEmailLogo(input.company?.logoUrl, { bases: [publicEmailBase(), input.baseUrl] });
    const email = buildDocumentRequestEmail({
      settings: input.settings,
      values,
      url,
      items: input.items,
      signature: input.company ? companyEmailSignature(input.company) : undefined,
      company: { name: input.company?.legalName || String(values.company ?? ''), tagline: input.company?.tagline || '', logoUrl: logo.src },
    });
    const result = (await sendEmail({
      to: input.to,
      ...(logo.image ? { attachments: [mailAttachmentOf(logo.image)] } : {}),
      cc: input.settings.email.cc.filter(address => address.toLowerCase() !== input.to.toLowerCase()),
      replyTo: input.settings.email.replyTo || input.settings.contactEmail || undefined,
      subject: email.subject,
      html: email.html,
      text: email.text,
    })) as { success?: boolean; error?: unknown } | undefined;

    // The shared mailer answers { success, error }; anything else (a stub) counts as sent.
    if (result && result.success === false) {
      const reason = String(result.error || 'the mail server refused it').slice(0, 300);
      await input.candidateRef.update({ 'documentPortal.emailError': reason }).catch(() => undefined);
      await logPortalActivity(db, {
        organizationId: input.candidate.organizationId,
        entityType: 'candidate',
        entityId: input.candidate.id,
        requirementId: input.context.requirementId,
        action: 'Document link email failed',
        summary: `Upload link email to ${input.to} failed: ${reason}`,
        actor: input.actor,
        newValue: { to: input.to },
      });
      return { ok: false, error: `The email was not delivered: ${reason}`, url };
    }

    await input.candidateRef.update({
      'documentPortal.sentToEmail': input.to,
      'documentPortal.emailSentAt': new Date().toISOString(),
      'documentPortal.emailSentByName': input.actor.userName,
      'documentPortal.emailCount': FieldValue.increment(1),
      'documentPortal.emailError': FieldValue.delete(),
    });
    await logPortalActivity(db, {
      organizationId: input.candidate.organizationId,
      entityType: 'candidate',
      entityId: input.candidate.id,
      requirementId: input.context.requirementId,
      action: 'Document link emailed',
      summary: `Upload link emailed to ${input.to}${input.settings.email.cc.length ? ` (cc ${input.settings.email.cc.join(', ')})` : ''}`,
      actor: input.actor,
      newValue: { to: input.to },
    });
    return { ok: true, to: input.to, url };
  } catch (error) {
    console.error('[hr/documents] the link email could not be sent', error);
    return { ok: false, error: 'The email could not be sent.', url };
  }
}

/** Where a document's file is stored. */
export const documentStoragePath = (organizationId: string, candidateId: string, fileId: string) =>
  `${DOCUMENT_STORAGE_PREFIX}/${organizationId || 'default'}/${candidateId}/${fileId}`;

export const newFileId = () => randomBytes(16).toString('hex');

/** Deletes stored objects, ignoring ones already gone. */
export async function deleteStoredFiles(bucket: AdminBucket, paths: readonly string[]): Promise<void> {
  await Promise.all(
    paths.map(path =>
      bucket
        .file(path)
        .delete({ ignoreNotFound: true })
        .catch((error: unknown) => console.error('[hr/documents] could not delete a stored file', path, error)),
    ),
  );
}

