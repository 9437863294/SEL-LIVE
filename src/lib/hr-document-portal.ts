/**
 * The candidate document portal: a public link a candidate opens — before an interview, after
 * accepting the offer, any time HR sends it — to upload the documents HR asks for, and to add
 * documents of their own when HR allows it.
 *
 * Shape of the feature
 * - Each requested document is a row in `preJoining` (`PreJoiningDocument` plus `PortalDocumentFields`),
 *   so the joining checklist, readiness and verification keep working on the same records. A row
 *   requested before there is an offer has no `offerId` / `joiningRecordId`; the pre-joining
 *   checklist adopts it when the offer is accepted, rather than asking for the same document twice.
 * - The link lives on the candidate (`Candidate.documentPortal`): one living link per candidate,
 *   regenerated to revoke it, closed when HR is done.
 * - Everything the candidate does goes through token-checked API routes (Admin SDK): the candidate
 *   has no account, and the files go to a Storage prefix closed to browsers
 *   (`DOCUMENT_STORAGE_PREFIX`). HR opens a file through an authenticated route, never a public URL.
 *
 * This module is dependency-free (browser, server and node tests): types, levels, settings,
 * file rules and the public view shape. The server half is `hr-document-portal-server.ts`, the
 * browser calls are `hr-document-portal-client.ts`.
 */

/* ── levels ───────────────────────────────────────────────────────────────────────────────────── */

/**
 * How much HR needs a document: `'priority'` is required and needed first (listed on top, with an
 * optional due date); `'mandatory'` is required before joining; `'optional'` is nice to have.
 * Priority and mandatory both count as `mandatory: true` for joining readiness.
 */
export type DocumentLevel = 'priority' | 'mandatory' | 'optional';

export const DOCUMENT_LEVELS: DocumentLevel[] = ['priority', 'mandatory', 'optional'];

export const DOCUMENT_LEVEL_LABELS: Record<DocumentLevel, string> = {
  priority: 'Priority',
  mandatory: 'Mandatory',
  optional: 'Optional',
};

/** The candidate-facing words for each level. */
export const DOCUMENT_LEVEL_CANDIDATE_LABELS: Record<DocumentLevel, string> = {
  priority: 'Needed first',
  mandatory: 'Required',
  optional: 'Optional',
};

export const isRequiredLevel = (level: DocumentLevel) => level !== 'optional';

/** A document row's level; rows saved before levels existed read from `mandatory`. */
export function documentLevelOf(item: { level?: string | null; mandatory?: boolean | null }): DocumentLevel {
  if (item.level === 'priority' || item.level === 'mandatory' || item.level === 'optional') return item.level;
  return item.mandatory === false ? 'optional' : 'mandatory';
}

/** Who put a document on the list. */
export type DocumentSource = 'checklist' | 'hr' | 'candidate';

/**
 * Fields a document row carries beyond `PreJoiningDocument` (src/lib/hr-requirement.ts). All
 * optional: rows written before the portal have none of them.
 */
export interface PortalDocumentFields {
  level?: DocumentLevel | null;
  /** HR's instruction shown to the candidate, e.g. "Front and back, one PDF". */
  note?: string | null;
  /** YYYY-MM-DD; shown to the candidate, mostly on priority documents. */
  dueDate?: string | null;
  addedBy?: DocumentSource | null;
  addedByName?: string | null;
  /** Position within its level, as HR arranged it. */
  order?: number | null;
  /**
   * How many files this document takes — three months' salary slips is `minFiles: 3`. The
   * document counts as uploaded once it has `minFiles` files; the candidate may add up to
   * `maxFiles`. Absent means one file (rows written before multi-file documents).
   */
  minFiles?: number | null;
  maxFiles?: number | null;
  /** The uploaded files, oldest first (server-written; opened through the file route). */
  files?: DocumentFile[] | null;
  /** The candidate's own comment with an upload. */
  candidateNote?: string | null;
}

/** One uploaded file of a document. */
export interface DocumentFile {
  /** Random id; also the last part of the storage path. */
  id: string;
  fileName: string;
  /** `hr-resumes/documents/{organizationId}/{candidateId}/{id}` */
  filePath: string;
  fileSize: number;
  contentType: string;
  /** ISO instant. */
  uploadedAt: string;
  uploadedVia: 'portal' | 'hr';
  uploadedByName: string;
}

/** Most files one document may hold, whatever the settings say. */
export const MAX_FILES_PER_DOCUMENT = 24;

/** A document's file limits, read safely: at least one file, `max` never below `min`. */
export function documentFileLimits(item: { minFiles?: number | null; maxFiles?: number | null }): { min: number; max: number } {
  const min = Math.min(MAX_FILES_PER_DOCUMENT, Math.max(1, Math.round(Number(item.minFiles) || 1)));
  const max = Math.min(MAX_FILES_PER_DOCUMENT, Math.max(min, Math.round(Number(item.maxFiles) || min)));
  return { min, max };
}

/** "2 of 3 files" — how far a multi-file document is; null for a one-file document. */
export function documentFileProgress(item: { minFiles?: number | null; maxFiles?: number | null; files?: readonly unknown[] | null }): string | null {
  const { min, max } = documentFileLimits(item);
  if (min === 1 && max === 1) return null;
  const count = item.files?.length ?? 0;
  return count >= min ? `${count} file${count === 1 ? '' : 's'}` : `${count} of ${min} files`;
}

/**
 * Default file counts by document name, for checklist entries saved before counts existed and for
 * documents added by name: salary slips ask for three months, and so on. HR changes any of them in
 * Settings › Documents or on the candidate's list.
 */
export function suggestedFileLimits(documentType: string): { minFiles: number; maxFiles: number } {
  const name = (documentType || '').toLowerCase();
  if (/salary slip|pay ?slip/.test(name)) return { minFiles: 3, maxFiles: 6 };
  if (/bank statement/.test(name)) return { minFiles: 1, maxFiles: 6 };
  if (/education|qualification|mark ?sheet|certificate/.test(name)) return { minFiles: 1, maxFiles: 10 };
  if (/experience|relieving/.test(name)) return { minFiles: 1, maxFiles: 6 };
  if (/aadhaar|address proof|passport|visa|driving/.test(name)) return { minFiles: 1, maxFiles: 2 };
  return { minFiles: 1, maxFiles: 3 };
}

/** Sorts rows by level (priority first), then HR's order, then name. */
export function sortDocuments<T extends { level?: string | null; mandatory?: boolean | null; order?: number | null; documentType?: string }>(
  rows: readonly T[],
): T[] {
  const rank = (row: T) => DOCUMENT_LEVELS.indexOf(documentLevelOf(row));
  return [...rows].sort(
    (a, b) =>
      rank(a) - rank(b) ||
      (a.order ?? 9999) - (b.order ?? 9999) ||
      (a.documentType || '').localeCompare(b.documentType || ''),
  );
}

/**
 * One entry of HR Settings › Documents › checklist (`settings.documents.checklist`): the documents
 * every new joiner is asked for. `level`, `note` and the file counts are optional so entries saved
 * before them still read; `checklistEntryOf` fills them in.
 */
export interface DocumentChecklistEntry {
  documentType: string;
  /** Kept in step with `level` (priority and mandatory are both `true`) for older readers. */
  mandatory: boolean;
  /** Employment types it applies to; empty or absent = everyone. */
  appliesTo?: string[];
  level?: DocumentLevel;
  note?: string;
  minFiles?: number;
  maxFiles?: number;
}

/** A checklist entry with every field filled: level from `mandatory`, file counts suggested by name. */
export function checklistEntryOf(entry: DocumentChecklistEntry): Required<Omit<DocumentChecklistEntry, 'appliesTo'>> & { appliesTo: string[] } {
  const level = documentLevelOf(entry);
  const suggested = suggestedFileLimits(entry.documentType);
  const limits = documentFileLimits({ minFiles: entry.minFiles ?? suggested.minFiles, maxFiles: entry.maxFiles ?? suggested.maxFiles });
  return {
    documentType: entry.documentType,
    mandatory: isRequiredLevel(level),
    appliesTo: Array.isArray(entry.appliesTo) ? entry.appliesTo : [],
    level,
    note: entry.note || '',
    minFiles: limits.min,
    maxFiles: limits.max,
  };
}

/* ── the link ─────────────────────────────────────────────────────────────────────────────────── */

/** `Candidate.documentPortal`: the candidate's upload link. Written only by the server. */
export interface CandidateDocumentPortal {
  /** 48 hex characters; the whole secret. */
  token: string;
  status: 'OPEN' | 'CLOSED';
  createdAt: string;
  createdById: string;
  createdByName: string;
  /** ISO instant, or null for a link that does not expire. */
  expiresAt: string | null;
  /** Whether the candidate may add documents HR did not ask for. */
  allowAdditions: boolean;
  /** HR's message on the page and in the email, if any. */
  message?: string | null;
  sentToEmail?: string | null;
  emailSentAt?: string | null;
  emailSentByName?: string | null;
  emailCount?: number;
  emailError?: string | null;
  lastOpenedAt?: string | null;
  openCount?: number;
  lastUploadAt?: string | null;
  /** When the candidate pressed "Submit documents" — telling HR they have sent everything. */
  submittedAt?: string | null;
  submittedCount?: number;
  closedAt?: string | null;
  closedByName?: string | null;
}

export type DocumentPortalState = 'none' | 'open' | 'expired' | 'closed';

export function documentPortalState(portal: CandidateDocumentPortal | null | undefined, now: Date = new Date()): DocumentPortalState {
  if (!portal?.token) return 'none';
  if (portal.status === 'CLOSED') return 'closed';
  if (portal.expiresAt && Date.parse(portal.expiresAt) <= now.getTime()) return 'expired';
  return 'open';
}

/** The public page's path for a token. */
export const DOCUMENT_PORTAL_PATH = '/documents/';

export const documentPortalUrl = (baseUrl: string, token: string) =>
  `${baseUrl.replace(/\/+$/, '')}${DOCUMENT_PORTAL_PATH}${token}`;

export const DOCUMENT_PORTAL_TOKEN_PATTERN = /^[a-f0-9]{48}$/;

/* ── settings (HR Settings › Documents) ───────────────────────────────────────────────────────── */

export type DocumentFileKind = 'pdf' | 'image' | 'word';

export type DocumentPortalWelcomeFrom = 'appointment' | 'offer-accepted' | 'never';

export const DOCUMENT_PORTAL_WELCOME_FROM_LABELS: Record<DocumentPortalWelcomeFrom, string> = {
  appointment: 'Once the appointment letter is issued',
  'offer-accepted': 'Once the offer is accepted',
  never: 'Never — always a plain document request',
};

export const DOCUMENT_FILE_KIND_LABELS: Record<DocumentFileKind, string> = {
  pdf: 'PDF',
  image: 'Photos (JPG, PNG)',
  word: 'Word (DOC, DOCX)',
};

export interface HrDocumentPortalSettings {
  /** Whether HR can send upload links at all. */
  enabled: boolean;
  /** Days a new link stays open; 0 = until HR closes it. */
  linkValidDays: number;
  /** New links let the candidate add documents of their own. */
  allowCandidateAdditions: boolean;
  /** Most documents a candidate may add themselves. */
  maxCandidateAdditions: number;
  /** Largest file accepted, in MB. */
  maxFileMb: number;
  allowedKinds: DocumentFileKind[];
  /** Create and email the link when the candidate accepts the offer. */
  autoSendOnOfferAccepted: boolean;
  /** The paragraph at the top of the candidate's page; `{tokens}` as in the email. */
  pageIntro: string;
  /**
   * From when the page treats the candidate as a new joiner — "Welcome to the team", the joining
   * date, "Your onboarding journey": `'appointment'` once the appointment letter is issued (or they
   * have joined), `'offer-accepted'` once they accept the offer, `'never'`. Before that the page is
   * a plain document request, so nobody is welcomed who has not been appointed.
   */
  welcomeFrom: DocumentPortalWelcomeFrom;
  /** The small line above "Hello {name}" once the candidate is welcomed as a new joiner. */
  welcomeLine: string;
  /** The caption over the animated skyline in the welcome banner. */
  companyHeadline: string;
  /** The headline of the "About" panel beside the documents. */
  aboutHeadline: string;
  /** The "Need assistance?" text under the contact details. */
  supportText: string;
  /** Shown on the page as "Questions? Contact …"; blank uses the company profile's contact. */
  contactName: string;
  contactEmail: string;
  contactPhone: string;
  email: {
    subject: string;
    message: string;
    buttonLabel: string;
    cc: string[];
    replyTo: string;
    /** The small capitals line in the email's blue band; blank hides it. */
    eyebrow: string;
    /** The big line in the blue band: placeholders work; a line break where wanted. */
    headline: string;
  };
}

/**
 * Tokens for the page intro and the email: {candidateName} {firstName} {designation} {company}
 * {joiningDate} {expiresOn} {documentCount} {requiredCount} {link}.
 */
export const DOCUMENT_PORTAL_TOKENS = [
  'candidateName',
  'firstName',
  'designation',
  'company',
  'joiningDate',
  'expiresOn',
  'documentCount',
  'requiredCount',
  'link',
] as const;

export const DEFAULT_DOCUMENT_PORTAL_SETTINGS: HrDocumentPortalSettings = {
  enabled: true,
  linkValidDays: 30,
  allowCandidateAdditions: true,
  maxCandidateAdditions: 10,
  maxFileMb: 10,
  allowedKinds: ['pdf', 'image', 'word'],
  autoSendOnOfferAccepted: true,
  pageIntro:
    'Please upload the documents listed below. Start with the ones marked “Needed first”. You can come back to this page any time before the link expires.',
  welcomeFrom: 'appointment',
  welcomeLine: 'A new chapter starts here',
  companyHeadline: 'Building connections. Powering progress.',
  aboutHeadline: 'Engineering a connected tomorrow.',
  supportText: 'Contact your HR representative if you have questions about the documents or need help uploading.',
  contactName: '',
  contactEmail: '',
  contactPhone: '',
  email: {
    subject: 'Documents required — {designation}, {company}',
    message:
      'Dear {firstName},\n\nPlease upload the documents we need for your {designation} position using the link below. {requiredCount} of the {documentCount} documents are required.\n\nThe link is open until {expiresOn}. You can upload from your phone or computer, and come back to it as often as you need.\n\nRegards,\nHR Department\n{company}',
    buttonLabel: 'Upload your documents',
    cc: [],
    replyTo: '',
    eyebrow: 'PEOPLE & CULTURE · RECRUITMENT',
    headline: 'Please share\nyour documents.',
  },
};

const clampInt = (value: unknown, min: number, max: number, fallback: number) => {
  const number = Math.round(Number(value));
  return Number.isFinite(number) ? Math.min(max, Math.max(min, number)) : fallback;
};
const text = (value: unknown, fallback: string) => (typeof value === 'string' ? value : fallback);

/** Saved settings merged over the defaults, with every value checked. */
export function sanitizeDocumentPortalSettings(raw: unknown): HrDocumentPortalSettings {
  const base = DEFAULT_DOCUMENT_PORTAL_SETTINGS;
  const saved = (raw && typeof raw === 'object' ? raw : {}) as Partial<HrDocumentPortalSettings> & { email?: Partial<HrDocumentPortalSettings['email']> };
  const email = (saved.email && typeof saved.email === 'object' ? saved.email : {}) as Partial<HrDocumentPortalSettings['email']>;
  const kinds = Array.isArray(saved.allowedKinds)
    ? saved.allowedKinds.filter((kind): kind is DocumentFileKind => kind === 'pdf' || kind === 'image' || kind === 'word')
    : base.allowedKinds;
  return {
    enabled: typeof saved.enabled === 'boolean' ? saved.enabled : base.enabled,
    linkValidDays: clampInt(saved.linkValidDays, 0, 365, base.linkValidDays),
    allowCandidateAdditions: typeof saved.allowCandidateAdditions === 'boolean' ? saved.allowCandidateAdditions : base.allowCandidateAdditions,
    maxCandidateAdditions: clampInt(saved.maxCandidateAdditions, 0, 50, base.maxCandidateAdditions),
    maxFileMb: clampInt(saved.maxFileMb, 1, 25, base.maxFileMb),
    allowedKinds: kinds.length ? Array.from(new Set(kinds)) : base.allowedKinds,
    autoSendOnOfferAccepted: typeof saved.autoSendOnOfferAccepted === 'boolean' ? saved.autoSendOnOfferAccepted : base.autoSendOnOfferAccepted,
    pageIntro: text(saved.pageIntro, base.pageIntro),
    welcomeFrom:
      saved.welcomeFrom === 'appointment' || saved.welcomeFrom === 'offer-accepted' || saved.welcomeFrom === 'never'
        ? saved.welcomeFrom
        : base.welcomeFrom,
    welcomeLine: text(saved.welcomeLine, base.welcomeLine),
    companyHeadline: text(saved.companyHeadline, base.companyHeadline),
    aboutHeadline: text(saved.aboutHeadline, base.aboutHeadline),
    supportText: text(saved.supportText, base.supportText),
    contactName: text(saved.contactName, base.contactName).trim(),
    contactEmail: text(saved.contactEmail, base.contactEmail).trim(),
    contactPhone: text(saved.contactPhone, base.contactPhone).trim(),
    email: {
      subject: text(email.subject, base.email.subject),
      message: text(email.message, base.email.message),
      buttonLabel: text(email.buttonLabel, base.email.buttonLabel) || base.email.buttonLabel,
      cc: Array.isArray(email.cc) ? email.cc.filter((entry): entry is string => typeof entry === 'string' && entry.includes('@')).map(entry => entry.trim()) : base.email.cc,
      replyTo: text(email.replyTo, base.email.replyTo).trim(),
      eyebrow: text(email.eyebrow, base.email.eyebrow).slice(0, 80),
      headline: text(email.headline, base.email.headline).slice(0, 200).trim() || base.email.headline,
    },
  };
}

/**
 * The portal settings from HR settings, wherever they sit: `settings.documents.portal`. Read
 * loosely so callers need not care whether the HrSettings type has caught up.
 */
export function documentPortalSettingsOf(settings: unknown): HrDocumentPortalSettings {
  const documents = (settings as { documents?: { portal?: unknown } } | null | undefined)?.documents;
  return sanitizeDocumentPortalSettings(documents?.portal);
}

/** Fills `{token}` placeholders; unknown tokens are left as typed. */
export function fillDocumentTokens(template: string, values: Partial<Record<(typeof DOCUMENT_PORTAL_TOKENS)[number], string | number>>): string {
  return template.replace(/\{(\w+)\}/g, (whole, key: string) => {
    const value = (values as Record<string, string | number | undefined>)[key];
    return value === undefined || value === null ? whole : String(value);
  });
}

/* ── files ────────────────────────────────────────────────────────────────────────────────────── */

/**
 * Where uploaded documents are stored. Under `hr-resumes/`, which storage.rules already closes to
 * every browser (read and write) and keeps out of the signed-in catch-all — so these files are
 * private from the first upload, without waiting for a rules publish.
 * Full path: `hr-resumes/documents/{organizationId}/{candidateId}/{fileId}`.
 */
export const DOCUMENT_STORAGE_PREFIX = 'hr-resumes/documents';

export const DOCUMENT_CONTENT_TYPES: Record<string, { kind: DocumentFileKind; extensions: string[] }> = {
  'application/pdf': { kind: 'pdf', extensions: ['.pdf'] },
  'image/jpeg': { kind: 'image', extensions: ['.jpg', '.jpeg'] },
  'image/png': { kind: 'image', extensions: ['.png'] },
  'image/webp': { kind: 'image', extensions: ['.webp'] },
  'application/msword': { kind: 'word', extensions: ['.doc'] },
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': { kind: 'word', extensions: ['.docx'] },
};

/** The `accept` attribute for a file input allowing these kinds. */
export function documentAcceptAttribute(kinds: readonly DocumentFileKind[]): string {
  const entries = Object.entries(DOCUMENT_CONTENT_TYPES).filter(([, info]) => kinds.includes(info.kind));
  return entries.flatMap(([type, info]) => [type, ...info.extensions]).join(',');
}

/** The content type a file really is by its name and reported type, or null when not accepted. */
export function documentContentType(fileName: string, reportedType: string, kinds: readonly DocumentFileKind[]): string | null {
  const lower = (fileName || '').toLowerCase();
  for (const [type, info] of Object.entries(DOCUMENT_CONTENT_TYPES)) {
    if (!kinds.includes(info.kind)) continue;
    if (reportedType === type || info.extensions.some(extension => lower.endsWith(extension))) return type;
  }
  return null;
}

/** Why a file cannot be accepted, in words for the candidate; null when it can. */
export function documentFileProblem(
  file: { name: string; type: string; size: number },
  settings: Pick<HrDocumentPortalSettings, 'maxFileMb' | 'allowedKinds'>,
): string | null {
  if (!file.size) return 'This file is empty. Choose the document again.';
  if (file.size > settings.maxFileMb * 1024 * 1024) return `This file is larger than ${settings.maxFileMb} MB. Upload a smaller copy or a compressed PDF.`;
  if (!documentContentType(file.name, file.type, settings.allowedKinds)) {
    return `This type of file is not accepted. Upload ${settings.allowedKinds.map(kind => DOCUMENT_FILE_KIND_LABELS[kind]).join(', ')}.`;
  }
  return null;
}

/** Whether the bytes are really the claimed type (magic numbers), so a renamed program is refused. */
export function documentBytesMatch(contentType: string, bytes: Uint8Array): boolean {
  const starts = (...signature: number[]) => signature.every((byte, index) => bytes[index] === byte);
  switch (contentType) {
    case 'application/pdf':
      return starts(0x25, 0x50, 0x44, 0x46); // %PDF
    case 'image/jpeg':
      return starts(0xff, 0xd8, 0xff);
    case 'image/png':
      return starts(0x89, 0x50, 0x4e, 0x47);
    case 'image/webp':
      return starts(0x52, 0x49, 0x46, 0x46) && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50;
    case 'application/msword':
      return starts(0xd0, 0xcf, 0x11, 0xe0);
    case 'application/vnd.openxmlformats-officedocument.wordprocessingml.document':
      return starts(0x50, 0x4b, 0x03, 0x04);
    default:
      return false;
  }
}

export function formatFileSize(bytes: number | null | undefined): string {
  const value = Number(bytes) || 0;
  if (value >= 1024 * 1024) return `${(value / (1024 * 1024)).toFixed(1)} MB`;
  if (value >= 1024) return `${Math.round(value / 1024)} KB`;
  return `${value} B`;
}

/* ── what the candidate's page receives ───────────────────────────────────────────────────────── */

/** One document as the candidate sees it: file names only, never the files, never HR's internal fields. */
export interface DocumentPortalItemView {
  id: string;
  documentType: string;
  level: DocumentLevel;
  note: string | null;
  dueDate: string | null;
  status: 'PENDING' | 'UPLOADED' | 'UNDER_VERIFICATION' | 'VERIFIED' | 'REJECTED' | 'REUPLOAD_REQUIRED' | 'WAIVED';
  /** HR's remark when a re-upload is asked for. */
  remarks: string | null;
  minFiles: number;
  maxFiles: number;
  files: Array<{ id: string; fileName: string; fileSize: number; uploadedAt: string }>;
  addedBy: DocumentSource;
  /** Whether the candidate may add or remove files now: not once verified or waived. */
  canUpload: boolean;
}

/** `GET /api/hr/documents/portal?token=` → the candidate's page. */
export interface DocumentPortalView {
  candidateName: string;
  firstName: string;
  designation: string | null;
  joiningDate: string | null;
  expiresAt: string | null;
  message: string | null;
  /** The settings' page intro with its tokens filled. */
  intro: string;
  allowAdditions: boolean;
  additionsLeft: number;
  maxFileMb: number;
  allowedKinds: DocumentFileKind[];
  contact: { name: string; email: string; phone: string };
  /** HR Settings › Documents › candidate page wording. */
  texts: { welcome: string; headline: string; about: string; support: string };
  /**
   * Whether the page speaks to a new joiner (welcome, joining date, onboarding journey) — only from
   * the stage HR Settings › Documents names. False: a plain document request.
   */
  welcome: boolean;
  /** When the candidate last pressed "Submit documents". */
  submittedAt: string | null;
  items: DocumentPortalItemView[];
}

/** `POST /api/hr/documents/portal { token, action: 'submit' }` — the candidate tells HR they are done. */
export interface DocumentPortalSubmitRequest {
  token: string;
  action: 'submit';
}

/* ── the HR API's requests (src/lib/hr-document-portal-client.ts calls these) ─────────────────── */

/** `POST /api/hr/documents/link` — Pre-Joining › Send Reminder. */
export interface DocumentLinkRequest {
  candidateId: string;
  action: 'create' | 'regenerate' | 'close' | 'reopen' | 'update';
  /** Days from now; 0 = no expiry. Defaults to the settings. */
  validDays?: number;
  allowAdditions?: boolean;
  message?: string | null;
  /** Seed the list with the settings' checklist when the candidate has no documents yet. */
  seedChecklist?: boolean;
}

/** `POST /api/hr/documents/email` — Pre-Joining › Send Reminder. Creates the link first if none is open. */
export interface DocumentEmailRequest {
  candidateId: string;
  /** Overrides the candidate's email for this send. */
  to?: string;
}

/** `POST /api/hr/documents/items` — Pre-Joining › Upload. */
export type DocumentItemRequest =
  | {
      action: 'add';
      candidateId: string;
      documentType: string;
      level: DocumentLevel;
      note?: string | null;
      dueDate?: string | null;
      minFiles?: number;
      maxFiles?: number;
    }
  | {
      action: 'update';
      documentId: string;
      documentType?: string;
      level?: DocumentLevel;
      note?: string | null;
      dueDate?: string | null;
      order?: number | null;
      minFiles?: number;
      maxFiles?: number;
    }
  | { action: 'remove'; documentId: string; reason?: string | null };

/**
 * `POST /api/hr/documents/upload` (multipart). One or more `file` fields (added to the document's
 * files, up to its `maxFiles`), plus either
 * - HR (Authorization bearer, Pre-Joining › Upload): `documentId`; or
 * - the candidate: `token` and `documentId`, or `token` and `documentType` (a document of their
 *   own, when the link allows it), with an optional `note`.
 * The document becomes UPLOADED once it holds `minFiles` files.
 */
export interface DocumentUploadResult {
  ok: true;
  documentId: string;
  files: Array<{ id: string; fileName: string; fileSize: number }>;
  /** Files the document holds now. */
  fileCount: number;
}

/**
 * `POST /api/hr/documents/files` — removes one file of a document: HR (bearer, Pre-Joining ›
 * Upload) any time before it is verified, the candidate (`token`) while they may still upload.
 * A document that drops below `minFiles` goes back to PENDING.
 */
export interface DocumentFileRemoveRequest {
  documentId: string;
  fileId: string;
  token?: string;
}

/** `GET /api/hr/documents/file/[documentId]?file=<fileId>` (bearer, Pre-Joining › View) streams one file. */
export const documentFileRoute = (documentId: string, fileId: string) =>
  `/api/hr/documents/file/${encodeURIComponent(documentId)}?file=${encodeURIComponent(fileId)}`;
