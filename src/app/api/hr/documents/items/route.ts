import { NextResponse } from 'next/server';
import { FieldValue } from 'firebase-admin/firestore';
import {
  AccessDeniedError,
  accessErrorResponse,
  authenticateAccess,
  requireAccess,
} from '@/lib/access-control-server';
import { getFirebaseAdminFirestore } from '@/lib/firebase-admin';
import { HR_COLLECTIONS } from '@/lib/hr-requirement';
import {
  DOCUMENT_LEVELS,
  DOCUMENT_LEVEL_LABELS,
  documentFileLimits,
  documentLevelOf,
  isRequiredLevel,
  suggestedFileLimits,
  type DocumentItemRequest,
  type DocumentLevel,
} from '@/lib/hr-document-portal';
import {
  candidateDocumentContext,
  cleanDocumentType,
  cleanDueDate,
  documentStatusAfterFiles,
  loadCandidate,
  loadCandidateDocuments,
  logPortalActivity,
  newDocumentRow,
  refreshJoiningDocumentStateAdmin,
  type PortalDocumentRow,
} from '@/lib/hr-document-portal-server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const isLevel = (value: unknown): value is DocumentLevel => typeof value === 'string' && (DOCUMENT_LEVELS as string[]).includes(value);
const countOf = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : undefined;

/**
 * `POST /api/hr/documents/items` — the candidate's requested documents (src/lib/hr-document-portal.ts):
 * `add` one (name, level, note, due date, how many files), `update` one, or `remove` one (a soft
 * delete with a reason, which HR Settings › Deleted records does not list — the row simply drops off
 * the candidate's list and the joining checklist). Needs Pre-Joining › Upload.
 */
export async function POST(request: Request) {
  let context;
  try {
    context = await authenticateAccess(request);
    requireAccess(context, 'HR & Recruitment', 'View Module');
    requireAccess(context, 'HR & Recruitment.Pre-Joining', 'Upload');
  } catch (error) {
    const { message, status } = accessErrorResponse(error);
    return NextResponse.json({ error: message }, { status });
  }

  try {
    const body = (await request.json().catch(() => null)) as (Partial<DocumentItemRequest> & Record<string, unknown>) | null;
    const action = body?.action;
    const db = getFirebaseAdminFirestore();
    const actor = { userId: context.userId, userName: context.userName };

    /* ── add ──────────────────────────────────────────────────────────────────────────────────── */
    if (action === 'add') {
      const candidateId = typeof body?.candidateId === 'string' ? body.candidateId.trim() : '';
      const documentType = cleanDocumentType(body?.documentType);
      if (!candidateId) throw new AccessDeniedError('Which candidate?', 400);
      if (!documentType) throw new AccessDeniedError('Name the document.', 400);
      const level = isLevel(body?.level) ? body.level : 'mandatory';

      const found = await loadCandidate(db, candidateId);
      if (!found) throw new AccessDeniedError('Candidate not found.', 404);
      const { candidate } = found;
      if (candidate.organizationId && context.organizationId && candidate.organizationId !== context.organizationId) {
        throw new AccessDeniedError('Candidate not found.', 404);
      }
      const organizationId = candidate.organizationId || context.organizationId;
      const existing = await loadCandidateDocuments(db, organizationId, candidate.id);
      const same = existing.find(row => row.documentType.trim().toLowerCase() === documentType.toLowerCase());
      if (same) throw new AccessDeniedError(`“${same.documentType}” is already on this candidate's list.`, 409);

      const suggested = suggestedFileLimits(documentType);
      const limits = documentFileLimits({
        minFiles: countOf(body?.minFiles) ?? suggested.minFiles,
        maxFiles: countOf(body?.maxFiles) ?? suggested.maxFiles,
      });
      const documentContext = await candidateDocumentContext(db, organizationId, candidate.id);
      const ref = db.collection(HR_COLLECTIONS.preJoining).doc();
      const sameLevel = existing.filter(row => documentLevelOf(row) === level);
      await ref.set(
        newDocumentRow({
          organizationId,
          candidateId: candidate.id,
          context: documentContext,
          documentType,
          level,
          note: typeof body?.note === 'string' ? body.note : null,
          dueDate: cleanDueDate(body?.dueDate),
          minFiles: limits.min,
          maxFiles: limits.max,
          addedBy: 'hr',
          actor,
          order: sameLevel.reduce((highest, row) => Math.max(highest, Number(row.order) || 0), 0) + 1,
        }),
      );
      if (documentContext.joiningRecordId) await refreshJoiningDocumentStateAdmin(db, documentContext.joiningRecordId);
      await logPortalActivity(db, {
        organizationId,
        entityType: 'preJoining',
        entityId: ref.id,
        requirementId: documentContext.requirementId,
        action: 'Document requested',
        summary: `${candidate.name || 'Candidate'}: ${documentType} (${DOCUMENT_LEVEL_LABELS[level]}${limits.min > 1 ? `, ${limits.min} files` : ''})`,
        actor,
      });
      return NextResponse.json({ ok: true, documentId: ref.id });
    }

    /* ── update / remove: an existing row ─────────────────────────────────────────────────────── */
    if (action !== 'update' && action !== 'remove') throw new AccessDeniedError('Unknown action.', 400);
    const documentId = typeof body?.documentId === 'string' ? body.documentId.trim() : '';
    if (!documentId) throw new AccessDeniedError('Which document?', 400);
    const ref = db.collection(HR_COLLECTIONS.preJoining).doc(documentId);
    const snapshot = await ref.get();
    const row = snapshot.exists ? ({ ...(snapshot.data() as PortalDocumentRow), id: snapshot.id } as PortalDocumentRow) : null;
    if (!row || row.isDeleted === true) throw new AccessDeniedError('Document not found.', 404);
    if (row.organizationId && context.organizationId && row.organizationId !== context.organizationId) {
      throw new AccessDeniedError('Document not found.', 404);
    }

    if (action === 'remove') {
      const reason = typeof body?.reason === 'string' ? body.reason.trim().slice(0, 500) : '';
      if (row.status === 'VERIFIED' && !reason) {
        throw new AccessDeniedError('This document is verified. Give a reason for removing it.', 422);
      }
      await ref.update({
        isDeleted: true,
        deletedAt: FieldValue.serverTimestamp(),
        deletedBy: actor.userId,
        deletedByName: actor.userName,
        deleteReason: reason,
        updatedAt: FieldValue.serverTimestamp(),
        updatedBy: actor.userId,
        updatedByName: actor.userName,
      });
      if (row.joiningRecordId) await refreshJoiningDocumentStateAdmin(db, row.joiningRecordId);
      await logPortalActivity(db, {
        organizationId: row.organizationId || context.organizationId,
        entityType: 'preJoining',
        entityId: documentId,
        requirementId: row.requirementId,
        action: 'Document request removed',
        summary: `${row.documentType} removed from the list`,
        actor,
        remarks: reason,
      });
      return NextResponse.json({ ok: true, documentId });
    }

    // update
    const update: Record<string, unknown> = {};
    const changes: string[] = [];
    if (body?.documentType !== undefined) {
      const documentType = cleanDocumentType(body.documentType);
      if (!documentType) throw new AccessDeniedError('Name the document.', 400);
      if (documentType !== row.documentType) {
        const existing = await loadCandidateDocuments(db, row.organizationId || context.organizationId, row.candidateId);
        const clash = existing.find(other => other.id !== row.id && other.documentType.trim().toLowerCase() === documentType.toLowerCase());
        if (clash) throw new AccessDeniedError(`“${clash.documentType}” is already on this candidate's list.`, 409);
        update.documentType = documentType;
        changes.push(`renamed to ${documentType}`);
      }
    }
    if (body?.level !== undefined) {
      if (!isLevel(body.level)) throw new AccessDeniedError('Unknown level.', 400);
      update.level = body.level;
      update.mandatory = isRequiredLevel(body.level);
      if (body.level !== documentLevelOf(row)) changes.push(DOCUMENT_LEVEL_LABELS[body.level].toLowerCase());
    }
    if (body?.note !== undefined) update.note = typeof body.note === 'string' ? body.note.trim().slice(0, 400) : '';
    if (body?.dueDate !== undefined) update.dueDate = cleanDueDate(body.dueDate);
    if (body?.order !== undefined) update.order = countOf(body.order) ?? null;

    const wantsCounts = body?.minFiles !== undefined || body?.maxFiles !== undefined;
    if (wantsCounts) {
      const current = documentFileLimits(row);
      const limits = documentFileLimits({ minFiles: countOf(body?.minFiles) ?? current.min, maxFiles: countOf(body?.maxFiles) ?? current.max });
      const held = Array.isArray(row.files) ? row.files.length : 0;
      if (held > limits.max) {
        throw new AccessDeniedError(`This document already holds ${held} files. Remove some before lowering the most to ${limits.max}.`, 422);
      }
      update.minFiles = limits.min;
      update.maxFiles = limits.max;
      const status = documentStatusAfterFiles(row.status, held, limits.min);
      if (status !== row.status) update.status = status;
      if (limits.min !== current.min || limits.max !== current.max) changes.push(`${limits.min}–${limits.max} files`);
    }
    if (Object.keys(update).length === 0) return NextResponse.json({ ok: true, documentId });

    await ref.update({ ...update, updatedAt: FieldValue.serverTimestamp(), updatedBy: actor.userId, updatedByName: actor.userName });
    if (row.joiningRecordId && (update.level !== undefined || update.status !== undefined)) {
      await refreshJoiningDocumentStateAdmin(db, row.joiningRecordId);
    }
    if (changes.length) {
      await logPortalActivity(db, {
        organizationId: row.organizationId || context.organizationId,
        entityType: 'preJoining',
        entityId: documentId,
        requirementId: row.requirementId,
        action: 'Document request changed',
        summary: `${row.documentType}: ${changes.join(', ')}`,
        actor,
      });
    }
    return NextResponse.json({ ok: true, documentId });
  } catch (error) {
    const { message, status } = accessErrorResponse(error);
    if (status === 500) console.error('[hr/documents/items] failed', error);
    return NextResponse.json({ error: status === 500 ? 'The document could not be saved.' : message }, { status });
  }
}
