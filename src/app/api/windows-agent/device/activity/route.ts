import {
  AccessDeniedError,
  accessErrorResponse,
  authenticateAccess,
  requireAccess,
  type AccessRequestContext,
} from '@/lib/access-control-server';
import { hasPermission } from '@/lib/access-control';
import { getFirebaseAdminFirestore } from '@/lib/firebase-admin';
import { WINDOWS_AGENT_COLLECTIONS, type WindowsAuditLog } from '@/lib/windows-agent';
import { reaches, scopeOf, viewerOf } from '@/lib/windows-agent-admin';
import { WINDOWS_AGENT_RESOURCES } from '@/lib/windows-agent-permissions';
import { todayWorkDate } from '@/lib/windows-agent-rules';
import { loadWindowsAgentSettings } from '@/lib/windows-agent-server';

export const runtime = 'nodejs';

/** Firestore takes thirty values in one `in`, which is also as far back as this page looks. */
const DAYS = 30;
const MAX_SESSIONS = 100;
const MAX_HISTORY = 50;

/**
 * GET /api/windows-agent/device/activity?deviceId=…
 *
 * Who signed in on one computer over the last thirty days, and what administrators did to it.
 *
 * Seeing the register does not by itself mean seeing when people worked, so the sign-ins are only
 * those inside the caller's activity scope, and the history needs the audit log's own permission.
 * Either is null — "not yours to see" — where the caller holds nothing for it, which is not the same
 * as an empty list.
 */
export async function GET(request: Request) {
  try {
    const actor = await authenticateAccess(request);
    requireAccess(actor, WINDOWS_AGENT_RESOURCES.devices, 'View');

    const deviceId = (new URL(request.url).searchParams.get('deviceId') || '').trim();
    if (!deviceId || deviceId.includes('/')) throw new AccessDeniedError('A computer is required.', 400);

    const [sessions, history] = await Promise.all([
      recentSessions(deviceId, actor),
      hasPermission(actor.permissions, WINDOWS_AGENT_RESOURCES.audit, 'View') ? recentHistory(deviceId) : null,
    ]);
    return Response.json({ sessions, history }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    const { message, status } = accessErrorResponse(error);
    return Response.json({ error: message }, { status });
  }
}

async function recentSessions(deviceId: string, actor: AccessRequestContext) {
  const { employeeSelfViewEnabled } = await loadWindowsAgentSettings();
  const scope = scopeOf(viewerOf(actor, employeeSelfViewEnabled));
  // Somebody who may see only their own time would be told "nobody signed in" of a busy computer.
  if (scope.kind === 'NONE' || scope.kind === 'SELF') return null;

  const today = Date.parse(`${todayWorkDate()}T00:00:00Z`);
  const days = Array.from({ length: DAYS }, (_, back) => new Date(today - back * 86_400_000).toISOString().slice(0, 10));
  // Named days rather than a range: a range on the date would need a composite index, while two
  // equalities are answered from the single-field ones. Sorted here for the same reason.
  const snapshot = await getFirebaseAdminFirestore()
    .collection(WINDOWS_AGENT_COLLECTIONS.sessions)
    .where('deviceId', '==', deviceId)
    .where('workDate', 'in', days)
    .get();

  return snapshot.docs
    .map((doc) => ({ id: doc.id, data: doc.data() }))
    .filter(({ data }) => reaches(scope, { userId: String(data.userId), departmentId: data.departmentId ?? null }))
    .map(({ id, data }) => ({
      id,
      userId: String(data.userId),
      userName: String(data.userName || 'User'),
      workDate: String(data.workDate),
      loginAt: String(data.loginAt),
      logoutAt: data.logoutAt ?? null,
      logoutEstimated: data.logoutEstimated === true,
      status: data.status,
    }))
    .sort((left, right) => right.loginAt.localeCompare(left.loginAt))
    .slice(0, MAX_SESSIONS);
}

async function recentHistory(deviceId: string): Promise<WindowsAuditLog[]> {
  const entries = getFirebaseAdminFirestore().collection(WINDOWS_AGENT_COLLECTIONS.auditLogs).where('targetId', '==', deviceId);
  const snapshot = await entries
    .orderBy('at', 'desc')
    .limit(MAX_HISTORY)
    .get()
    // The index for this order is in the repository but may not have been created yet.
    .catch(() => entries.limit(2000).get());
  return snapshot.docs
    .map((doc) => {
      const data = doc.data();
      return {
        id: doc.id,
        action: data.action,
        actorId: String(data.actorId || ''),
        actorName: String(data.actorName || ''),
        targetType: String(data.targetType || 'device'),
        targetId: String(data.targetId || deviceId),
        targetLabel: String(data.targetLabel || ''),
        oldValue: data.oldValue ?? null,
        newValue: data.newValue ?? null,
        reason: data.reason ?? null,
        ipAddress: data.ipAddress ?? null,
        userAgent: data.userAgent ?? null,
        at: String(data.at || ''),
      } satisfies WindowsAuditLog;
    })
    .sort((left, right) => right.at.localeCompare(left.at))
    .slice(0, MAX_HISTORY);
}
