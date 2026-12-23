import { NextResponse } from 'next/server';
import {
  AccessDeniedError,
  accessErrorResponse,
  authenticateAccess,
  requireAccess,
} from '@/lib/access-control-server';
import { logServerActivity, requestProvenance } from '@/lib/activity-logger-server';
import { ACTIVITY_MODULES } from '@/lib/activity-modules';
import { getFirebaseAdminBucket, getFirebaseAdminFirestore } from '@/lib/firebase-admin';
import { DEFAULT_HR_SETTINGS, HR_COLLECTIONS, type HrSettings } from '@/lib/hr-requirement';
import { HR_RESUME_ID_PATTERN, HR_RESUME_MAX_BYTES, HR_RESUME_STORAGE_PREFIX, HR_RESUME_TYPES, type HrResumeContentType } from '@/lib/hr-resume';
import { resumeScanFound } from '@/lib/hr-resume-scan';
import { ResumeScanError, resumeScanConfigured, scanResume } from '@/lib/hr-resume-scan-server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// Claude can take most of a minute over a long resume.
export const maxDuration = 300;

/** The organisation's HR settings as the scan needs them: the switch and the masters. */
async function scanSettings(organizationId: string) {
  const snapshot = await getFirebaseAdminFirestore().collection(HR_COLLECTIONS.settings).doc(organizationId).get();
  const saved = (snapshot.exists ? snapshot.data() : {}) as Partial<HrSettings>;
  const masters = { ...DEFAULT_HR_SETTINGS.masters, ...(saved.masters || {}) };
  return {
    enabled: saved.general?.resumeScanning ?? DEFAULT_HR_SETTINGS.general.resumeScanning,
    masters: { designations: masters.designations, qualifications: masters.qualifications, skills: masters.skills },
  };
}

/**
 * `GET /api/hr/resumes/scan` — whether the Add candidate form offers Scan resume: switched on in HR
 * Settings › General and the server holds a Claude API key.
 */
export async function GET(request: Request) {
  try {
    const context = await authenticateAccess(request);
    requireAccess(context, 'HR & Recruitment', 'View Module');
    const { enabled } = await scanSettings(context.organizationId);
    return NextResponse.json({ available: enabled && resumeScanConfigured(), enabled, configured: resumeScanConfigured() });
  } catch (error) {
    const { message, status } = accessErrorResponse(error);
    return NextResponse.json({ error: message }, { status });
  }
}

/**
 * `POST /api/hr/resumes/scan` `{ resumeFileId }` — reads a resume already uploaded through
 * `POST /api/hr/resumes` and returns the form fields it states, for HR to check before adding the
 * candidate. Saves nothing. Needs the module, Candidates › Add and Candidates › Upload Resume.
 */
export async function POST(request: Request) {
  try {
    const context = await authenticateAccess(request);
    requireAccess(context, 'HR & Recruitment', 'View Module');
    requireAccess(context, 'HR & Recruitment.Candidates', 'Add');
    requireAccess(context, 'HR & Recruitment.Candidates', 'Upload Resume');

    const body = (await request.json().catch(() => ({}))) as { resumeFileId?: unknown };
    const resumeFileId = typeof body.resumeFileId === 'string' ? body.resumeFileId : '';
    if (!HR_RESUME_ID_PATTERN.test(resumeFileId)) throw new AccessDeniedError('Upload the resume first, then scan it.', 400);

    const settings = await scanSettings(context.organizationId);
    if (!settings.enabled) {
      throw new AccessDeniedError('Resume scanning is switched off in HR Settings › General.', 403);
    }

    // Only this organisation's own uploads: the path carries the organisation.
    const file = getFirebaseAdminBucket().file(`${HR_RESUME_STORAGE_PREFIX}/${context.organizationId}/${resumeFileId}`);
    let metadata: { contentType?: string; size?: string | number };
    let bytes: Buffer;
    try {
      [[metadata], [bytes]] = await Promise.all([file.getMetadata(), file.download()]);
    } catch (error) {
      if ((error as { code?: number }).code === 404) throw new AccessDeniedError('Resume not found. Upload it again.', 404);
      throw error;
    }
    if (!metadata.contentType || !(metadata.contentType in HR_RESUME_TYPES)) {
      throw new AccessDeniedError('Only PDF and Word resumes can be scanned.', 422);
    }
    if (bytes.byteLength > HR_RESUME_MAX_BYTES) throw new AccessDeniedError('The resume is too large to scan.', 422);

    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
    const fields = await scanResume({
      bytes: new Uint8Array(bytes),
      contentType: metadata.contentType as HrResumeContentType,
      today,
      masters: settings.masters,
    });

    // The trail says a resume was scanned and how much was found; the candidate's details stay out of it.
    await logServerActivity({
      userId: context.userId,
      userName: context.userName,
      userEmail: context.userEmail ?? undefined,
      module: ACTIVITY_MODULES.HR_RECRUITMENT,
      action: 'Resume Scanned',
      source: 'api',
      recordRef: resumeFileId,
      details: { fieldsFound: resumeScanFound(fields), contentType: metadata.contentType },
      ...requestProvenance(request),
    }).catch(() => undefined);

    return NextResponse.json({ fields });
  } catch (error) {
    if (error instanceof ResumeScanError) return NextResponse.json({ error: error.message }, { status: error.status });
    const { message, status } = accessErrorResponse(error);
    return NextResponse.json({ error: message }, { status });
  }
}
