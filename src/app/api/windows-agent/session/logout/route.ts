import {
  AgentRequestError,
  agentErrorResponse,
  authenticateDevice,
  endSession,
  ingestActivityBatch,
  resolveAgentUser,
} from '@/lib/windows-agent-server';
import type { SessionEndReason } from '@/lib/windows-agent-model';

export const runtime = 'nodejs';

const END_REASONS = new Set<SessionEndReason>([
  'USER_SIGNOUT',
  'WINDOWS_LOGOFF',
  'WINDOWS_SHUTDOWN',
  'WINDOWS_RESTART',
  'ADMIN_SIGNOUT',
  'AGENT_STOPPED',
]);

/**
 * POST /api/windows-agent/session/logout
 *
 * §28's orderly close. Takes a final batch of spans alongside the end reason, because the minutes
 * between the last scheduled flush and the shutdown are real work and there is no later
 * opportunity to send them — Windows gives a service only a few seconds' notice, which is enough
 * for one request and not enough for two.
 *
 * The final spans are ingested *before* the session is closed, deliberately. Closing first would
 * set the session's end instant, and every one of those last spans would then be clamped to a
 * window that had already shut — silently discarding exactly the data this route exists to save.
 *
 * If those spans cannot be stored — an expired token, a database that did not answer — the session
 * still closes, and the answer says 503. The agent deletes its copy of the spans when it is told
 * "ok" and keeps them for the next sign-in when it is not, so "ok" has to mean they are stored.
 *
 * `logoutEstimated` stays false here. This is an observed sign-out, and §28 is explicit that an
 * inferred end must be distinguishable from a witnessed one; the reaper is what sets the flag.
 */
export async function POST(request: Request) {
  try {
    const authenticated = await authenticateDevice(request);
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) return Response.json({ error: 'A JSON body is required.' }, { status: 400 });

    const sessionId = String(body.sessionId || '').trim();
    if (!sessionId) return Response.json({ error: 'sessionId is required.' }, { status: 400 });

    const rawReason = String(body.endReason || 'USER_SIGNOUT') as SessionEndReason;
    const endReason = END_REASONS.has(rawReason) ? rawReason : 'USER_SIGNOUT';
    const finalSpans = Array.isArray(body.finalSpans) ? body.finalSpans : [];
    let stored = true;
    if (finalSpans.length) {
      try {
        const user = await resolveAgentUser(String(body.idToken || ''));
        await ingestActivityBatch({
          sessionId,
          device: authenticated.device,
          userId: user.userId,
          rawSpans: finalSpans,
        });
      } catch (error) {
        // Must not prevent the session from closing cleanly — an open session is worse than a late
        // minute, because the reaper will later mark it unclean. A session that is not there, or is
        // another computer's, will never take these spans, so there is nothing to keep them for.
        stored =
          error instanceof AgentRequestError &&
          (error.status === 404 || error.status === 403) &&
          error.code === 'BAD_REQUEST';
        console.error('[windows-agent] Final batch ingest failed:', error);
      }
    }

    const { endedAt } = await endSession({
      sessionId,
      deviceId: authenticated.device.id,
      endReason,
      endedAt: body.endedAt,
    });
    if (!stored) {
      return Response.json(
        { error: 'The session is closed. Its last activity could not be stored; send it again.', sessionClosed: true },
        { status: 503, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    return Response.json({ ok: true, endReason, endedAt }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    const { body, status } = agentErrorResponse(error);
    return Response.json(body, { status });
  }
}
