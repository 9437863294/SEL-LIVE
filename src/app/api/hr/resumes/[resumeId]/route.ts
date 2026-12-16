import { NextResponse } from 'next/server';
import {
  AccessDeniedError,
  accessErrorResponse,
  authenticateAccess,
  requireAccess,
} from '@/lib/access-control-server';
import { getFirebaseAdminBucket } from '@/lib/firebase-admin';
import {
  HR_RESUME_ID_PATTERN,
  HR_RESUME_STORAGE_PREFIX,
  HR_RESUME_TYPES,
  safeResumeFileName,
} from '@/lib/hr-resume';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * `GET /api/hr/resumes/[resumeId]` — a stored candidate resume.
 *
 * Open to everyone in the HR module: the same people the `candidates` rule lets read the profile the
 * resume belongs to, interviewers on My Interviews included. Only the caller's own organisation's
 * folder is ever read, so an id from another organisation finds nothing. A PDF opens in the browser;
 * a Word file downloads.
 */
export async function GET(request: Request, { params }: { params: Promise<{ resumeId: string }> }) {
  try {
    const context = await authenticateAccess(request);
    requireAccess(context, 'HR & Recruitment', 'View Module');

    const { resumeId } = await params;
    if (!HR_RESUME_ID_PATTERN.test(resumeId)) throw new AccessDeniedError('Resume not found.', 404);

    const file = getFirebaseAdminBucket().file(`${HR_RESUME_STORAGE_PREFIX}/${context.organizationId}/${resumeId}`);
    let metadata: { contentType?: string; metadata?: Record<string, unknown> };
    let bytes: Buffer;
    try {
      [[metadata], [bytes]] = await Promise.all([file.getMetadata(), file.download()]);
    } catch (error) {
      if ((error as { code?: number }).code === 404) throw new AccessDeniedError('Resume not found.', 404);
      throw error;
    }

    const contentType =
      metadata.contentType && metadata.contentType in HR_RESUME_TYPES ? metadata.contentType : 'application/octet-stream';
    const fileName = safeResumeFileName(String(metadata.metadata?.originalName || 'resume'));
    const asciiName = fileName.replace(/[^\x20-\x7e]/g, '_');
    const disposition = contentType === 'application/pdf' ? 'inline' : 'attachment';

    return new Response(new Uint8Array(bytes), {
      headers: {
        'content-type': contentType,
        'content-disposition': `${disposition}; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
        // Personal data: never kept by a shared PC's cache or a proxy.
        'cache-control': 'private, no-store',
        'x-content-type-options': 'nosniff',
      },
    });
  } catch (error) {
    const { message, status } = accessErrorResponse(error);
    return NextResponse.json({ error: message }, { status });
  }
}
