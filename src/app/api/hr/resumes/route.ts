import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import {
  AccessDeniedError,
  accessErrorResponse,
  authenticateAccess,
  requireAccess,
} from '@/lib/access-control-server';
import { logServerActivity, requestProvenance } from '@/lib/activity-logger-server';
import { ACTIVITY_MODULES } from '@/lib/activity-modules';
import { getFirebaseAdminBucket } from '@/lib/firebase-admin';
import {
  HR_RESUME_STORAGE_PREFIX,
  resumeBytesMatch,
  resumeContentType,
  resumeFileProblem,
  safeResumeFileName,
  type UploadedResume,
} from '@/lib/hr-resume';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * `POST /api/hr/resumes` — one candidate resume (multipart, field `file`).
 *
 * Stored before the candidate exists, so the Add candidate dialog can upload as soon as a file is
 * picked and the profile then names it (`resumeFileId` …). Needs the module and Candidates › Upload
 * Resume, the permission the catalogue already defines for this. The bytes are checked against the
 * claimed type, so a renamed executable is refused. See src/lib/hr-resume.ts for why the file is
 * written here and never by the browser.
 */
export async function POST(request: Request) {
  try {
    const context = await authenticateAccess(request);
    requireAccess(context, 'HR & Recruitment', 'View Module');
    requireAccess(context, 'HR & Recruitment.Candidates', 'Upload Resume');

    const form = await request.formData().catch(() => {
      throw new AccessDeniedError('Send the resume as a form upload.', 400);
    });
    const file = form.get('file');
    if (!file || typeof file === 'string') throw new AccessDeniedError('Choose the resume to upload.', 400);

    const problem = resumeFileProblem({ name: file.name, type: file.type, size: file.size });
    if (problem) return NextResponse.json({ error: problem }, { status: 422 });
    const contentType = resumeContentType(file.name, file.type)!;
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (!resumeBytesMatch(contentType, bytes)) {
      return NextResponse.json(
        { error: 'This file is not a readable PDF or Word document. Save it again as a PDF and retry.' },
        { status: 422 },
      );
    }

    const resumeFileId = randomUUID().replace(/-/g, '');
    const resumeFileName = safeResumeFileName(file.name);
    const path = `${HR_RESUME_STORAGE_PREFIX}/${context.organizationId}/${resumeFileId}`;
    await getFirebaseAdminBucket()
      .file(path)
      .save(Buffer.from(bytes), {
        contentType,
        resumable: false,
        metadata: {
          metadata: { originalName: resumeFileName, uploadedBy: context.userId, uploadedByName: context.userName },
        },
      });

    await logServerActivity({
      userId: context.userId,
      userName: context.userName,
      userEmail: context.userEmail ?? undefined,
      module: ACTIVITY_MODULES.HR_RECRUITMENT,
      action: 'Resume Uploaded',
      source: 'api',
      recordRef: path,
      details: { fileName: resumeFileName, size: bytes.byteLength, contentType },
      ...requestProvenance(request),
    });

    const resume: UploadedResume = {
      resumeFileId,
      resumeFileName,
      resumeFileSize: bytes.byteLength,
      resumeContentType: contentType,
    };
    return NextResponse.json({ resume });
  } catch (error) {
    const { message, status } = accessErrorResponse(error);
    return NextResponse.json({ error: message }, { status });
  }
}
