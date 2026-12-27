import { accessErrorResponse, authenticateAccess, requireAnyAccess } from '@/lib/access-control-server';
import { WINDOWS_AGENT_RESOURCES } from '@/lib/windows-agent-permissions';
import { listNotificationReceipts } from '@/lib/windows-agent-notifications';

export const runtime = 'nodejs';

/**
 * GET /api/windows-agent/notifications/receipts?id=…
 *
 * Who one alert was for, and how far it got with each person. A route because no browser may list
 * receipts: they are what the delivery figures are counted from. The totals need only `View`; the
 * names behind them need `View Delivery`, or `Send` — whoever sent it has to be able to follow it up.
 */
export async function GET(request: Request) {
  try {
    const context = await authenticateAccess(request);
    requireAnyAccess(context, [
      { resource: WINDOWS_AGENT_RESOURCES.notifications, action: 'View Delivery' },
      { resource: WINDOWS_AGENT_RESOURCES.notifications, action: 'Send' },
    ]);

    const id = new URL(request.url).searchParams.get('id')?.trim() ?? '';
    if (!id || id.includes('/')) return Response.json({ error: 'An alert is required.' }, { status: 400 });

    const receipts = await listNotificationReceipts(id);
    return Response.json({ receipts }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    const { message, status } = accessErrorResponse(error);
    return Response.json({ error: message }, { status });
  }
}
