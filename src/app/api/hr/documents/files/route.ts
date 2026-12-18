import { NextResponse } from 'next/server';
import { FieldValue } from 'firebase-admin/firestore';
import {
  AccessDeniedError,
  accessErrorResponse,
  authenticateAccess,
  requireAccess,
} from '@/lib/access-control-server';
import { getFirebaseAdminBucket, getFirebaseAdminFirestore } from '@/lib/firebase-admin';
import { HR_COLLECTIONS } from '@/lib/hr-requirement';
import { DOCUMENT_PORTAL_TOKEN_PATTERN, documentFileLimits, documentPortalState, type DocumentFileRemoveRequest } from '@/lib/hr-document-portal';
import {
  candidateMayEdit,
  candidatePortalActor,
  deleteStoredFiles,
  documentStatusAfterFiles,
  findCandidateByPortalToken,
  loadPortalSettings,
  logPortalActivity,
  refreshJoiningDocumentStateAdmin,
  type PortalActor,
  type PortalDocumentRow,
} from '@/lib/hr-document-portal-server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * `POST /api/hr/documents/files` — `{ documentId, fileId, token? }`: removes one file of a document.
 *
 * The candidate (by `token`) may remove their files while HR has not yet accepted the document;
 * HR (bearer, Pre-Joining › Upload) may remove any file before the document is verified or waived
 * — a settled document keeps the files it was settled on. A document that drops below its minimum
 * number of files goes back to PENDING.
 */
export async function POST(request: Request) {
  try {
    const body = (await request.json().catch(() => null)) as Partial<DocumentFileRemoveRequest> | null;
    const documentId = typeof body?.documentId === 'string' ? body.documentId.trim() : '';
    const fileId = typeof body?.fileId === 'string' ? body.fileId.trim() : '';
    const token = typeof body?.token === 'string' ? body.token.trim().toLowerCase() : '';
    if (!documentId || !fileId) throw new AccessDeniedError('Which file?', 400);

    const db = getFirebaseAdminFirestore();
    const ref = db.collection(HR_COLLECTIONS.preJoining).doc(documentId);

    let actor: PortalActor;
    let candidateId: string | null = null;
    let organizationId = '';
    if (token) {
      if (!DOCUMENT_PORTAL_TOKEN_PATTERN.test(token)) throw new AccessDeniedError('This link is not valid.', 404);
      const found = await findCandidateByPortalToken(db, token);
      if (!found) throw new AccessDeniedError('This link is not valid.', 404);
      const { portal: settings } = await loadPortalSettings(db, found.candidate.organizationId);
      const state = settings.enabled ? documentPortalState(found.candidate.documentPortal) : 'closed';
      if (state === 'expired') throw new AccessDeniedError('This link has expired — ask HR for a new one.', 410);
      if (state !== 'open') throw new AccessDeniedError('HR has closed this link.', 410);
      actor = candidatePortalActor(found.candidate);
      candidateId = found.candidate.id;
      organizationId = found.candidate.organizationId;
    } else {
      const context = await authenticateAccess(request);
      requireAccess(context, 'HR & Recruitment', 'View Module');
      requireAccess(context, 'HR & Recruitment.Pre-Joining', 'Upload');
      actor = { userId: context.userId, userName: context.userName };
      organizationId = context.organizationId;
    }

    const outcome = await db.runTransaction(async transaction => {
      const snapshot = await transaction.get(ref);
      if (!snapshot.exists) throw new AccessDeniedError('Document not found.', 404);
      const row = { ...(snapshot.data() as PortalDocumentRow), id: snapshot.id };
      if (row.isDeleted === true) throw new AccessDeniedError('Document not found.', 404);
      if (candidateId && row.candidateId !== candidateId) throw new AccessDeniedError('Document not found.', 404);
      if (!candidateId && row.organizationId && organizationId && row.organizationId !== organizationId) {
        throw new AccessDeniedError('Document not found.', 404);
      }
      if (!candidateMayEdit(row.status)) {
        throw new AccessDeniedError(
          candidateId
            ? 'HR has already accepted this document, so it can no longer be changed.'
            : 'A verified or waived document keeps its files. Ask for a re-upload first.',
          409,
        );
      }
      const files = Array.isArray(row.files) ? row.files : [];
      const removed = files.find(file => file.id === fileId);
      if (!removed) throw new AccessDeniedError('That file is no longer there.', 404);
      const remaining = files.filter(file => file.id !== fileId);
      const status = documentStatusAfterFiles(row.status, remaining.length, documentFileLimits(row).min);
      transaction.update(ref, {
        files: remaining,
        status,
        fileName: remaining[0]?.fileName ?? '',
        updatedAt: FieldValue.serverTimestamp(),
        updatedBy: actor.userId,
        updatedByName: actor.userName,
      });
      return { row, removed, fileCount: remaining.length, status };
    });

    await deleteStoredFiles(getFirebaseAdminBucket(), [outcome.removed.filePath]);
    if (outcome.row.joiningRecordId) {
      await refreshJoiningDocumentStateAdmin(db, outcome.row.joiningRecordId).catch(error =>
        console.error('[hr/documents/files] could not refresh the joining record', error),
      );
    }
    await logPortalActivity(db, {
      organizationId: outcome.row.organizationId || organizationId,
      entityType: 'preJoining',
      entityId: documentId,
      requirementId: outcome.row.requirementId,
      action: candidateId ? 'Document file removed by candidate' : 'Document file removed',
      summary: `${outcome.row.documentType}: removed ${outcome.removed.fileName}`,
      actor,
      newValue: { files: outcome.fileCount, status: outcome.status },
    });

    return NextResponse.json({ ok: true, fileCount: outcome.fileCount });
  } catch (error) {
    const { message, status } = accessErrorResponse(error);
    if (status === 500) console.error('[hr/documents/files] failed', error);
    return NextResponse.json({ error: status === 500 ? 'The file could not be removed. Please try again.' : message }, { status });
  }
}
