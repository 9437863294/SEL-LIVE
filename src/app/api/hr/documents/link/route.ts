import { NextResponse } from 'next/server';
import {
  AccessDeniedError,
  accessErrorResponse,
  authenticateAccess,
  requireAccess,
} from '@/lib/access-control-server';
import { getFirebaseAdminFirestore } from '@/lib/firebase-admin';
import {
  documentPortalState,
  documentPortalUrl,
  type CandidateDocumentPortal,
  type DocumentLinkRequest,
} from '@/lib/hr-document-portal';
import {
  candidateDocumentContext,
  loadCandidate,
  loadCandidateDocuments,
  loadPortalSettings,
  logPortalActivity,
  newDocumentPortal,
  portalExpiry,
  publicBaseUrl,
  seedCandidateChecklist,
  withoutUndefined,
} from '@/lib/hr-document-portal-server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ACTIONS: ReadonlyArray<DocumentLinkRequest['action']> = ['create', 'regenerate', 'close', 'reopen', 'update'];

const ACTION_LABELS: Record<DocumentLinkRequest['action'], string> = {
  create: 'Document link created',
  regenerate: 'Document link replaced',
  close: 'Document link closed',
  reopen: 'Document link reopened',
  update: 'Document link changed',
};

/**
 * `POST /api/hr/documents/link` — the candidate's upload link (src/lib/hr-document-portal.ts):
 * `create` (returns the open one if there is one), `regenerate` (a new address; the old one stops
 * working), `close`, `reopen` (with a fresh expiry when it had run out) and `update` (extra
 * documents allowed, HR's message, validity). With `seedChecklist`, a candidate with no documents
 * yet gets the settings' checklist. Needs Pre-Joining › Send Reminder.
 */
export async function POST(request: Request) {
  let context;
  try {
    context = await authenticateAccess(request);
    requireAccess(context, 'HR & Recruitment', 'View Module');
    requireAccess(context, 'HR & Recruitment.Pre-Joining', 'Send Reminder');
  } catch (error) {
    const { message, status } = accessErrorResponse(error);
    return NextResponse.json({ error: message }, { status });
  }

  try {
    const body = (await request.json().catch(() => null)) as Partial<DocumentLinkRequest> | null;
    const candidateId = typeof body?.candidateId === 'string' ? body.candidateId.trim() : '';
    const action = body?.action;
    if (!candidateId) throw new AccessDeniedError('Which candidate?', 400);
    if (!action || !ACTIONS.includes(action)) throw new AccessDeniedError('Unknown action.', 400);

    const db = getFirebaseAdminFirestore();
    const found = await loadCandidate(db, candidateId);
    if (!found) throw new AccessDeniedError('Candidate not found.', 404);
    const { ref, candidate } = found;
    if (candidate.organizationId && context.organizationId && candidate.organizationId !== context.organizationId) {
      throw new AccessDeniedError('Candidate not found.', 404);
    }
    const organizationId = candidate.organizationId || context.organizationId;
    const { portal: settings, checklist } = await loadPortalSettings(db, organizationId);
    if (!settings.enabled && action !== 'close') {
      throw new AccessDeniedError('Candidate upload links are switched off in HR Settings › Documents.', 409);
    }

    const actor = { userId: context.userId, userName: context.userName };
    const validDays = typeof body?.validDays === 'number' && Number.isFinite(body.validDays) ? Math.max(0, Math.min(365, Math.round(body.validDays))) : undefined;
    const allowAdditions = typeof body?.allowAdditions === 'boolean' ? body.allowAdditions : undefined;
    const message = typeof body?.message === 'string' ? body.message.trim().slice(0, 1000) : body?.message === null ? null : undefined;
    const current = candidate.documentPortal ?? null;
    const state = documentPortalState(current);

    let portal: CandidateDocumentPortal;
    switch (action) {
      case 'create':
        portal =
          current && state === 'open'
            ? current
            : newDocumentPortal({ settings, actor, validDays, allowAdditions, message: message ?? current?.message ?? null });
        break;
      case 'regenerate':
        portal = newDocumentPortal({
          settings,
          actor,
          validDays,
          allowAdditions: allowAdditions ?? current?.allowAdditions,
          message: message !== undefined ? message : current?.message ?? null,
        });
        break;
      case 'close':
        if (!current) throw new AccessDeniedError('This candidate has no upload link.', 404);
        portal = { ...current, status: 'CLOSED', closedAt: new Date().toISOString(), closedByName: context.userName };
        break;
      case 'reopen': {
        if (!current) throw new AccessDeniedError('This candidate has no upload link.', 404);
        const expired = state === 'expired';
        portal = {
          ...current,
          status: 'OPEN',
          closedAt: null,
          closedByName: null,
          expiresAt: validDays !== undefined || expired ? portalExpiry(validDays ?? settings.linkValidDays) : current.expiresAt,
          ...(allowAdditions !== undefined ? { allowAdditions } : {}),
        };
        break;
      }
      default: {
        if (!current) throw new AccessDeniedError('This candidate has no upload link.', 404);
        portal = {
          ...current,
          ...(allowAdditions !== undefined ? { allowAdditions } : {}),
          ...(message !== undefined ? { message } : {}),
          ...(validDays !== undefined ? { expiresAt: portalExpiry(validDays) } : {}),
        };
      }
    }

    const changed = portal !== current;
    if (changed) await ref.update({ documentPortal: withoutUndefined(portal as unknown as Record<string, unknown>) });

    let seeded = 0;
    if (body?.seedChecklist && portal.status === 'OPEN') {
      const existing = await loadCandidateDocuments(db, organizationId, candidate.id);
      if (existing.length === 0) {
        const documentContext = await candidateDocumentContext(db, organizationId, candidate.id);
        const outcome = await seedCandidateChecklist(db, {
          organizationId,
          candidateId: candidate.id,
          checklist,
          employmentType: documentContext.employmentType,
          context: documentContext,
          actor,
        });
        seeded = outcome.created;
      }
    }

    if (changed || seeded) {
      await logPortalActivity(db, {
        organizationId,
        entityType: 'candidate',
        entityId: candidate.id,
        action: changed ? ACTION_LABELS[action] : 'Document checklist added',
        summary: `${candidate.name || 'Candidate'}: ${changed ? ACTION_LABELS[action].toLowerCase() : 'checklist added'}${
          seeded ? ` · ${seeded} document${seeded === 1 ? '' : 's'} requested from the checklist` : ''
        }`,
        actor,
        newValue: { status: portal.status, expiresAt: portal.expiresAt, allowAdditions: portal.allowAdditions },
      });
    }

    return NextResponse.json({ ok: true, portal, url: documentPortalUrl(publicBaseUrl(request), portal.token), seeded });
  } catch (error) {
    const { message, status } = accessErrorResponse(error);
    if (status === 500) console.error('[hr/documents/link] failed', error);
    return NextResponse.json({ error: status === 500 ? 'The upload link could not be changed.' : message }, { status });
  }
}
