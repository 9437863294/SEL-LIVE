/**
 * Candidate resumes: the rules the upload route and the Add candidate dialog share.
 *
 * A resume is written by the Admin SDK under `hr-resumes/{organizationId}/{resumeId}`, a prefix
 * storage.rules closes to browsers, and read back only through `GET /api/hr/resumes/[resumeId]`,
 * which checks the caller is in the HR module — the same people the `candidates` rule lets read the
 * profile. A resume carries a home address, a phone number and a salary history, so it must not be
 * readable by any signed-in user who guesses a path, which is what the storage catch-all would allow.
 *
 * The candidate document names the file (`resumeFileId`, `resumeFileName`, …); `resumeUrl` stays for
 * a link to a job portal or a shared drive.
 *
 * Imports nothing, so it runs in the browser, on the server and under `node --test`.
 */

export const HR_RESUME_STORAGE_PREFIX = 'hr-resumes';

export const HR_RESUME_MAX_BYTES = 5 * 1024 * 1024;

export const HR_RESUME_TYPES = {
  'application/pdf': 'pdf',
  'application/msword': 'doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
} as const;

export type HrResumeContentType = keyof typeof HR_RESUME_TYPES;

/** For the file picker's `accept`: extensions too, because Windows often reports `.doc` as ''. */
export const HR_RESUME_ACCEPT = ['.pdf', '.doc', '.docx', ...Object.keys(HR_RESUME_TYPES)].join(',');

/** Ids are Firestore auto-ids; anything else is refused before it reaches a storage path. */
export const HR_RESUME_ID_PATTERN = /^[A-Za-z0-9]{16,40}$/;

export interface UploadedResume {
  resumeFileId: string;
  resumeFileName: string;
  resumeFileSize: number;
  resumeContentType: HrResumeContentType;
}

/** The content type for a file, trusting the extension when the browser reports none. */
export function resumeContentType(fileName: string, reportedType: string): HrResumeContentType | null {
  if (reportedType in HR_RESUME_TYPES) return reportedType as HrResumeContentType;
  const extension = fileName.toLowerCase().split('.').pop() || '';
  const match = Object.entries(HR_RESUME_TYPES).find(([, ext]) => ext === extension);
  return match ? (match[0] as HrResumeContentType) : null;
}

/** The first problem with a picked file, or null. Shown to the recruiter verbatim. */
export function resumeFileProblem(file: { name: string; type: string; size: number }): string | null {
  if (!resumeContentType(file.name, file.type)) return 'Upload the resume as a PDF or Word file (.pdf, .doc, .docx).';
  if (file.size <= 0) return 'That file is empty.';
  if (file.size > HR_RESUME_MAX_BYTES) return 'The resume is too large — it should be under 5 MB.';
  return null;
}

/**
 * Whether the bytes are what the type claims: a PDF starts `%PDF`, a .docx is a ZIP (`PK\x03\x04`),
 * an old .doc is an OLE compound file (`D0 CF 11 E0`). Stops an executable renamed to `cv.pdf`.
 */
export function resumeBytesMatch(contentType: HrResumeContentType, bytes: Uint8Array): boolean {
  const starts = (...signature: number[]) => signature.every((byte, index) => bytes[index] === byte);
  if (contentType === 'application/pdf') return starts(0x25, 0x50, 0x44, 0x46);
  if (contentType === 'application/msword') return starts(0xd0, 0xcf, 0x11, 0xe0);
  return starts(0x50, 0x4b, 0x03, 0x04);
}

/** A file name safe for a `Content-Disposition` header and a download, keeping its extension. */
export function safeResumeFileName(fileName: string): string {
  // A whitelist (letters, digits, space, dot, underscore, brackets, hyphen) rather than a list of
  // forbidden characters: no character class here may hold a colon, which Tailwind's class scanner
  // reads as an arbitrary CSS property and turns into invalid CSS for every page.
  const cleaned = fileName
    .replace(/[^\p{L}\p{N} ._()-]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return (cleaned || 'resume').slice(-120);
}

export function formatResumeSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
