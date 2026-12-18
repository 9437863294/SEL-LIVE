import { NextResponse } from 'next/server';
import { FieldValue, type DocumentReference } from 'firebase-admin/firestore';
import {
  AccessDeniedError,
  accessErrorResponse,
  authenticateAccess,
  requireAccess,
} from '@/lib/access-control-server';
import { logServerActivity, requestProvenance } from '@/lib/activity-logger-server';
import { ACTIVITY_MODULES } from '@/lib/activity-modules';
import { getFirebaseAdminBucket, getFirebaseAdminFirestore } from '@/lib/firebase-admin';
import { HR_COLLECTIONS } from '@/lib/hr-requirement';
import {
  DOCUMENT_PORTAL_TOKEN_PATTERN,
  documentBytesMatch,
  documentContentType,
  documentFileLimits,
  documentFileProblem,
  documentPortalState,
  type DocumentFile,
  type DocumentUploadResult,
} from '@/lib/hr-document-portal';
import {
  candidateDocumentContext,
  candidateMayEdit,
  candidatePortalActor,
  cleanDocumentType,
  deleteStoredFiles,
  documentStatusAfterFiles,
  documentStoragePath,
  findCandidateByPortalToken,
  loadCandidate,
  loadCandidateDocuments,
  loadPortalSettings,
  logPortalActivity,
  newDocumentRow,
  newFileId,
  refreshJoiningDocumentStateAdmin,
  safeDocumentFileName,
  type PortalActor,
  type PortalCandidate,
  type PortalDocumentRow,
} from '@/lib/hr-document-portal-server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Most files one request may carry; a document's own limit is checked as well. */
const MAX_FILES_PER_REQUEST = 10;

/**
 * `POST /api/hr/documents/upload` (multipart) — adds one or more files (`file` fields) to a
 * requested document. Two callers:
 *
 * - **the candidate**, by `token` (no account): `documentId` of one of their own documents, or
 *   `documentType` for a document of their own when HR's link allows it; optional `note`;
 * - **HR**, by bearer token with Pre-Joining › Upload: `documentId`, uploading on the candidate's
 *   behalf.
 *
 * Every file is checked by name, size and its actual bytes (a renamed program is refused) before
 * anything is stored; files go to a Storage prefix closed to browsers. The document becomes
 * UPLOADED once it holds its minimum number of files.
 */
export async function POST(request: Request) {
  const db = getFirebaseAdminFirestore();
  const bucket = getFirebaseAdminBucket();
  const stored: string[] = [];
  try {
    const form = await request.formData().catch(() => {
      throw new AccessDeniedError('Send the files as a form upload.', 400);
    });
    const token = String(form.get('token') || '').trim().toLowerCase();
    const documentId = String(form.get('documentId') || '').trim();
    const files = form.getAll('file').filter((entry): entry is File => typeof entry !== 'string');
    if (files.length === 0) throw new AccessDeniedError('Choose a file to upload.', 400);
    if (files.length > MAX_FILES_PER_REQUEST) throw new AccessDeniedError(`Upload at most ${MAX_FILES_PER_REQUEST} files at a time.`, 400);

    /* ── who is uploading ─────────────────────────────────────────────────────────────────────── */
    let candidate: PortalCandidate;
    let actor: PortalActor;
    let via: 'portal' | 'hr';
    let candidateRef: DocumentReference | null = null;
    let userEmail: string | undefined;
    if (token) {
      if (!DOCUMENT_PORTAL_TOKEN_PATTERN.test(token)) throw new AccessDeniedError('This link is not valid.', 404);
      const found = await findCandidateByPortalToken(db, token);
      if (!found) throw new AccessDeniedError('This link is not valid.', 404);
      candidate = found.candidate;
      candidateRef = found.ref;
      actor = candidatePortalActor(candidate);
      via = 'portal';
    } else {
      const context = await authenticateAccess(request);
      requireAccess(context, 'HR & Recruitment', 'View Module');
      requireAccess(context, 'HR & Recruitment.Pre-Joining', 'Upload');
      if (!documentId) throw new AccessDeniedError('Which document?', 400);
      const row = await db.collection(HR_COLLECTIONS.preJoining).doc(documentId).get();
      const data = row.exists ? (row.data() as PortalDocumentRow) : null;
      if (!data || data.isDeleted === true) throw new AccessDeniedError('Document not found.', 404);
      if (data.organizationId && context.organizationId && data.organizationId !== context.organizationId) {
        throw new AccessDeniedError('Document not found.', 404);
      }
      const found = await loadCandidate(db, data.candidateId);
      if (!found) throw new AccessDeniedError('The candidate for this document no longer exists.', 404);
      candidate = found.candidate;
      candidateRef = found.ref;
      actor = { userId: context.userId, userName: context.userName };
      userEmail = context.userEmail ?? undefined;
      via = 'hr';
    }

    const { portal: settings } = await loadPortalSettings(db, candidate.organizationId);
    if (via === 'portal') {
      const state = settings.enabled ? documentPortalState(candidate.documentPortal) : 'closed';
      if (state === 'expired') throw new AccessDeniedError('This link has expired — ask HR for a new one.', 410);
      if (state !== 'open') throw new AccessDeniedError('HR has closed this link.', 410);
    }

    /* ── check every file before storing any ──────────────────────────────────────────────────── */
    const checked: Array<{ file: File; bytes: Uint8Array; contentType: string; fileName: string }> = [];
    for (const file of files) {
      const problem = documentFileProblem({ name: file.name, type: file.type, size: file.size }, settings);
      if (problem) throw new AccessDeniedError(`${safeDocumentFileName(file.name)}: ${problem}`, 422);
      const contentType = documentContentType(file.name, file.type, settings.allowedKinds)!;
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (!documentBytesMatch(contentType, bytes)) {
        throw new AccessDeniedError(
          `${safeDocumentFileName(file.name)} could not be read as the kind of file its name says. Save it again (for example as a PDF) and retry.`,
          422,
        );
      }
      checked.push({ file, bytes, contentType, fileName: safeDocumentFileName(file.name) });
    }

    /* ── which document: an existing one, or a new one the candidate names ───────────────────── */
    const note = String(form.get('note') || '').trim().slice(0, 400);
    const newType = cleanDocumentType(form.get('documentType'));
    let ref: DocumentReference;
    let newRow: Record<string, unknown> | null = null;
    if (documentId) {
      ref = db.collection(HR_COLLECTIONS.preJoining).doc(documentId);
    } else {
      if (via !== 'portal') throw new AccessDeniedError('Which document?', 400);
      if (!newType) throw new AccessDeniedError('Name the document you are adding.', 400);
      if (candidate.documentPortal?.allowAdditions !== true || settings.maxCandidateAdditions <= 0) {
        throw new AccessDeniedError('This link does not take extra documents. Please contact HR.', 403);
      }
      const existing = await loadCandidateDocuments(db, candidate.organizationId, candidate.id);
      const added = existing.filter(row => row.addedBy === 'candidate').length;
      if (added >= settings.maxCandidateAdditions) {
        throw new AccessDeniedError(`You can add up to ${settings.maxCandidateAdditions} documents of your own. Please contact HR for more.`, 422);
      }
      const same = existing.find(row => row.documentType.trim().toLowerCase() === newType.toLowerCase());
      if (same) throw new AccessDeniedError(`“${same.documentType}” is already on your list — upload it there.`, 409);
      const context = await candidateDocumentContext(db, candidate.organizationId, candidate.id);
      ref = db.collection(HR_COLLECTIONS.preJoining).doc();
      newRow = newDocumentRow({
        organizationId: candidate.organizationId,
        candidateId: candidate.id,
        context,
        documentType: newType,
        level: 'optional',
        minFiles: 1,
        maxFiles: Math.min(10, Math.max(1, files.length, 5)),
        addedBy: 'candidate',
        actor,
      });
    }

    /* ── store, then record in one transaction ───────────────────────────────────────────────── */
    const now = new Date().toISOString();
    const entries: DocumentFile[] = [];
    for (const item of checked) {
      const id = newFileId();
      const path = documentStoragePath(candidate.organizationId, candidate.id, id);
      await bucket.file(path).save(Buffer.from(item.bytes), {
        contentType: item.contentType,
        resumable: false,
        metadata: { metadata: { originalName: item.fileName, uploadedBy: actor.userId, uploadedByName: actor.userName } },
      });
      stored.push(path);
      entries.push({
        id,
        fileName: item.fileName,
        filePath: path,
        fileSize: item.bytes.byteLength,
        contentType: item.contentType,
        uploadedAt: now,
        uploadedVia: via,
        uploadedByName: actor.userName,
      });
    }

    const outcome = await db.runTransaction(async transaction => {
      let row: PortalDocumentRow;
      if (newRow) {
        row = { ...(newRow as unknown as PortalDocumentRow), id: ref.id, files: [] };
      } else {
        const snapshot = await transaction.get(ref);
        if (!snapshot.exists) throw new AccessDeniedError('Document not found.', 404);
        row = { ...(snapshot.data() as PortalDocumentRow), id: snapshot.id };
        if (row.isDeleted === true) throw new AccessDeniedError('HR has removed this document from your list.', 404);
        if (row.candidateId !== candidate.id) throw new AccessDeniedError('Document not found.', 404);
        if (via === 'portal' && !candidateMayEdit(row.status)) {
          throw new AccessDeniedError('HR has already accepted this document, so it can no longer be changed.', 409);
        }
      }
      const limits = documentFileLimits(row);
      const existing = Array.isArray(row.files) ? row.files : [];
      if (existing.length + entries.length > limits.max) {
        const room = Math.max(0, limits.max - existing.length);
        throw new AccessDeniedError(
          room === 0
            ? `${row.documentType} already has its ${limits.max} file${limits.max === 1 ? '' : 's'}. Remove one to upload another.`
            : `${row.documentType} takes ${limits.max} file${limits.max === 1 ? '' : 's'} at most; you can add ${room} more.`,
          422,
        );
      }
      const all = [...existing, ...entries];
      const status = documentStatusAfterFiles(row.status, all.length, limits.min);
      const update: Record<string, unknown> = {
        files: all,
        status,
        fileName: all[0].fileName,
        uploadedAt: FieldValue.serverTimestamp(),
        uploadedBy: actor.userId,
        uploadedVia: via,
        uploadedByName: actor.userName,
        updatedAt: FieldValue.serverTimestamp(),
        updatedBy: actor.userId,
        updatedByName: actor.userName,
      };
      if (status === 'UPLOADED' && (row.status === 'REJECTED' || row.status === 'REUPLOAD_REQUIRED')) update.verificationRemarks = '';
      if (note) update.candidateNote = note;
      if (newRow) transaction.set(ref, { ...newRow, ...update });
      else transaction.update(ref, update);
      return { row, fileCount: all.length, status, limits };
    });
    stored.length = 0; // recorded: nothing to clean up from here on

    if (via === 'portal' && candidateRef) {
      await candidateRef.update({ 'documentPortal.lastUploadAt': now }).catch(() => undefined);
    }
    if (outcome.row.joiningRecordId) {
      await refreshJoiningDocumentStateAdmin(db, outcome.row.joiningRecordId).catch(error =>
        console.error('[hr/documents/upload] could not refresh the joining record', error),
      );
    }

    const names = entries.map(entry => entry.fileName).join(', ');
    await logPortalActivity(db, {
      organizationId: candidate.organizationId,
      entityType: 'preJoining',
      entityId: ref.id,
      requirementId: outcome.row.requirementId,
      action: newRow ? 'Document added by candidate' : via === 'portal' ? 'Document uploaded by candidate' : 'Document uploaded',
      summary: `${outcome.row.documentType}: ${entries.length} file${entries.length === 1 ? '' : 's'} (${names})${
        outcome.limits.min > 1 ? ` — ${outcome.fileCount} of ${outcome.limits.min}` : ''
      }`,
      actor,
      newValue: { files: entries.length, status: outcome.status },
      remarks: note,
    });
    await logServerActivity({
      userId: actor.userId,
      userName: actor.userName,
      userEmail,
      module: ACTIVITY_MODULES.HR_RECRUITMENT,
      action: via === 'portal' ? 'Candidate Document Uploaded' : 'Pre-Joining Document Uploaded',
      source: 'api',
      recordRef: `${HR_COLLECTIONS.preJoining}/${ref.id}`,
      details: { documentType: outcome.row.documentType, files: entries.length, candidateId: candidate.id },
      ...requestProvenance(request),
    });

    const result: DocumentUploadResult = {
      ok: true,
      documentId: ref.id,
      files: entries.map(entry => ({ id: entry.id, fileName: entry.fileName, fileSize: entry.fileSize })),
      fileCount: outcome.fileCount,
    };
    return NextResponse.json(result);
  } catch (error) {
    if (stored.length) await deleteStoredFiles(bucket, stored);
    if (error instanceof AccessDeniedError) {
      const { message, status } = accessErrorResponse(error);
      return NextResponse.json({ error: message }, { status });
    }
    const { message, status } = accessErrorResponse(error);
    if (status !== 500) return NextResponse.json({ error: message }, { status });
    console.error('[hr/documents/upload] failed', error);
    return NextResponse.json({ error: 'The upload did not go through. Please try again.' }, { status: 500 });
  }
}
