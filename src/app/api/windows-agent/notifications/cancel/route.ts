import { accessErrorResponse, authenticateAccess, requireAccess } from '@/lib/access-control-server';
import { getFirebaseAdminFirestore } from '@/lib/firebase-admin';
import { WINDOWS_AGENT_COLLECTIONS } from '@/lib/windows-agent';
import { WINDOWS_AGENT_RESOURCES } from '@/lib/windows-agent-permissions';
import { cancelAgentNotification } from '@/lib/windows-agent-notifications';
import { AgentRequestError } from '@/lib/windows-agent-server';

export const runtime = 'nodejs';

/**
 * POST /api/windows-agent/notifications/cancel
 *
 * Stops an alert reaching the computers that have not shown it. The right to withdraw is the right
 * to send: `Send`, and `Send Broadcast` where it went to everybody.
 */
export async function POST(request: Request) {
  try {
    const context = await authenticateAccess(request);
    requireAccess(context, WINDOWS_AGENT_RESOURCES.notifications, 'Send');

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const notificationId = typeof body?.notificationId === 'string' ? body.notificationId.trim() : '';
    if (!notificationId || notificationId.includes('/')) return Response.json({ error: 'An alert is required.' }, { status: 400 });

    const alert = await getFirebaseAdminFirestore().collection(WINDOWS_AGENT_COLLECTIONS.notifications).doc(notificationId).get();
    const target = alert.exists ? (alert.data()?.target as { allEmployees?: boolean } | undefined) : undefined;
    if (target?.allEmployees) requireAccess(context, WINDOWS_AGENT_RESOURCES.notifications, 'Send Broadcast');

    const result = await cancelAgentNotification({ notificationId, actor: { userId: context.userId, userName: context.userName } });
    return Response.json(result, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    if (error instanceof AgentRequestError) return Response.json({ error: error.message }, { status: error.status });
    const { message, status } = accessErrorResponse(error);
    return Response.json({ error: message }, { status });
  }
}
