import { NextResponse } from 'next/server';
import {
  AccessDeniedError,
  accessErrorResponse,
  authenticateAccess,
  requireAccess,
} from '@/lib/access-control-server';
import { getFirebaseAdminBucket, getFirebaseAdminFirestore } from '@/lib/firebase-admin';
import { HR_COLLECTIONS } from '@/lib/hr-requirement';
import { DOCUMENT_CONTENT_TYPES, DOCUMENT_STORAGE_PREFIX } from '@/lib/hr-document-portal';
import { safeDocumentFileName, type PortalDocumentRow } from '@/lib/hr-document-portal-server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * `GET /api/hr/documents/file/[documentId]?file=<fileId>` — one uploaded file of a candidate's
 * document, for HR (Pre-Joining › View). The files sit under a Storage prefix closed to browsers, so
 * this route is the only way to open one: it checks the caller, that the file belongs to the
 * document, and that the document is in the caller's organisation.
 */
export async function GET(request: Request, { params }: { params: Promise<{ documentId: string }> }) {
  try {
    const context = await authenticateAccess(request);
    requireAccess(context, 'HR & Recruitment', 'View Module');
    requireAccess(context, 'HR & Recruitment.Pre-Joining', 'View');

    const { documentId } = await params;
    const fileId = new URL(request.url).searchParams.get('file')?.trim() || '';
    if (!documentId || !fileId) throw new AccessDeniedError('File not found.', 404);

    const snapshot = await getFirebaseAdminFirestore().collection(HR_COLLECTIONS.preJoining).doc(documentId).get();
    const row = snapshot.exists ? (snapshot.data() as PortalDocumentRow) : null;
    if (!row || row.isDeleted === true) throw new AccessDeniedError('File not found.', 404);
    if (row.organizationId && context.organizationId && row.organizationId !== context.organizationId) {
      throw new AccessDeniedError('File not found.', 404);
    }
    const entry = (Array.isArray(row.files) ? row.files : []).find(file => file.id === fileId);
    // Only paths this feature wrote: a row edited to point elsewhere cannot open another file.
    if (!entry || !entry.filePath.startsWith(`${DOCUMENT_STORAGE_PREFIX}/${row.organizationId || 'default'}/${row.candidateId}/`)) throw new AccessDeniedError('File not found.', 404);

    let bytes: Buffer;
    try {
      [bytes] = await getFirebaseAdminBucket().file(entry.filePath).download();
    } catch (error) {
      if ((error as { code?: number }).code === 404) throw new AccessDeniedError('This file is no longer stored.', 404);
      throw error;
    }

    const contentType = entry.contentType in DOCUMENT_CONTENT_TYPES ? entry.contentType : 'application/octet-stream';
    const fileName = safeDocumentFileName(entry.fileName);
    const asciiName = fileName.replace(/[^\x20-\x7e]/g, '_');
    const viewable = contentType === 'application/pdf' || contentType.startsWith('image/');
    return new Response(new Uint8Array(bytes), {
      headers: {
        'content-type': contentType,
        'content-disposition': `${viewable ? 'inline' : 'attachment'}; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
        // Personal documents: never kept by a shared PC's cache or a proxy.
        'cache-control': 'private, no-store',
        'x-content-type-options': 'nosniff',
      },
    });
  } catch (error) {
    const { message, status } = accessErrorResponse(error);
    return NextResponse.json({ error: message }, { status });
  }
}
