import 'server-only';

import { FieldValue } from 'firebase-admin/firestore';
import type { getFirebaseAdminFirestore } from '@/lib/firebase-admin';
import { logServerActivity } from '@/lib/activity-logger-server';
import { hrActivityAuditFields, hrCandidateAuditUserId, type HrActivityForAudit } from '@/lib/hr-audit';
import { HR_COLLECTIONS } from '@/lib/hr-requirement';

type AdminDb = ReturnType<typeof getFirebaseAdminFirestore>;

/**
 * One HR activity written on the server (Admin SDK): HR's own trail (`hrActivities`) and the
 * central audit trail (`userLogs`) together — the server-side twin of `logHrActivity`. Routes call
 * this instead of adding to `hrActivities` themselves, so nothing HR does on the server is missing
 * from Application Update Status or Settings › Audit Logs.
 *
 * `candidateId` marks an action the candidate took through a portal (no SEL login): HR's trail keeps
 * the name it always showed, the audit trail records the actor as `candidate:<id>`.
 */
export async function recordHrActivity(
  db: AdminDb,
  input: HrActivityForAudit & {
    organizationId: string;
    actor: { userId: string; userName: string; userEmail?: string | null };
    candidateId?: string | null;
    /** The page the request came from, when known (a Referer header). */
    pagePath?: string | null;
  },
): Promise<void> {
  // doc().set() rather than add(): the same write, and the one the test database supports.
  await db.collection(HR_COLLECTIONS.activities).doc().set({
    organizationId: input.organizationId,
    entityType: input.entityType,
    entityId: input.entityId,
    requirementId: input.requirementId ?? null,
    action: input.action,
    summary: input.summary,
    oldValue: input.oldValue ?? null,
    newValue: input.newValue ?? null,
    userId: input.actor.userId,
    userName: input.actor.userName,
    remarks: input.remarks || '',
    createdAt: FieldValue.serverTimestamp(),
  });
  // Never throws (logServerActivity records its own failures in Application Update Status › Failed).
  await logServerActivity({
    userId: input.candidateId ? hrCandidateAuditUserId(input.candidateId) : input.actor.userId,
    userName: input.actor.userName,
    userEmail: input.actor.userEmail ?? undefined,
    source: 'api',
    pagePath: input.pagePath ?? null,
    ...hrActivityAuditFields(input),
  });
}

/** The page a request came from, for the audit event: the Referer's path, when it is this app's. */
export function refererPath(request: Request): string | null {
  const referer = request.headers.get('referer');
  if (!referer) return null;
  try {
    const url = new URL(referer);
    return url.host === new URL(request.url).host ? url.pathname : null;
  } catch {
    return null;
  }
}
