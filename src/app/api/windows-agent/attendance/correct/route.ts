import {
  AccessDeniedError,
  accessErrorResponse,
  authenticateAccess,
  requireAccess,
} from '@/lib/access-control-server';
import { getFirebaseAdminFirestore } from '@/lib/firebase-admin';
import {
  WINDOWS_AGENT_COLLECTIONS,
  windowsAgentIds,
  type WindowsAttendanceCorrection,
  type WindowsDailyActivity,
} from '@/lib/windows-agent';
import { checkCorrection, reaches, scopeOf, viewerOf } from '@/lib/windows-agent-admin';
import { WINDOWS_AGENT_RESOURCES } from '@/lib/windows-agent-permissions';
import { todayWorkDate } from '@/lib/windows-agent-rules';
import { clientIpOf, loadWindowsAgentSettings, writeAudit } from '@/lib/windows-agent-server';

export const runtime = 'nodejs';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const NOTE_MIN = 3;
const NOTE_MAX = 500;

/**
 * POST /api/windows-agent/attendance/correct
 *
 * Correct the sign-in or sign-out of one recorded day (§21): a power cut, a session on the wrong PC.
 * The correction is stored beside what the machine recorded, never over it, and both go to the audit
 * trail. `clear` takes the correction away again.
 */
export async function POST(request: Request) {
  try {
    const actor = await authenticateAccess(request);
    requireAccess(actor, WINDOWS_AGENT_RESOURCES.attendance, 'Edit');

    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const userId = typeof body.userId === 'string' ? body.userId.trim() : '';
    const workDate = typeof body.workDate === 'string' ? body.workDate.trim() : '';
    const note = typeof body.note === 'string' ? body.note.trim() : '';
    const clear = body.clear === true;
    if (!userId || userId.includes('/') || !DAY.test(workDate)) throw new AccessDeniedError('A person and a day are required.', 400);
    if (workDate > todayWorkDate()) throw new AccessDeniedError('That day has not come yet.', 400);
    if (!clear && note.length < NOTE_MIN) throw new AccessDeniedError('Say why the time is being corrected. It is kept with the record.', 400);
    if (note.length > NOTE_MAX) throw new AccessDeniedError(`Keep the reason under ${NOTE_MAX} characters.`, 400);

    const { employeeSelfViewEnabled } = await loadWindowsAgentSettings();
    const scope = scopeOf(viewerOf(actor, employeeSelfViewEnabled));
    if (userId === actor.userId && scope.kind !== 'ALL') {
      throw new AccessDeniedError('You cannot correct your own attendance. Ask somebody else who may correct it.');
    }

    const firestore = getFirebaseAdminFirestore();
    const reference = firestore
      .collection(WINDOWS_AGENT_COLLECTIONS.dailyActivity)
      .doc(windowsAgentIds.dailyActivity(userId, workDate));
    const now = new Date();

    const saved = await firestore.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(reference);
      const day = snapshot.exists ? (snapshot.data() as Omit<WindowsDailyActivity, 'id'>) : null;
      // One answer for a day outside the caller's reach and for a day with no record, so the
      // difference does not tell them whether somebody else was at work.
      if (!day || !reaches(scope, { userId, departmentId: day.departmentId ?? null })) {
        throw new AccessDeniedError('There is no recorded day here that you may correct.', 404);
      }

      const recorded = { firstLoginAt: day.firstLoginAt ?? null, lastLogoutAt: day.lastLogoutAt ?? null };
      const before = day.correction ?? null;
      let correction: WindowsAttendanceCorrection | null = null;
      if (clear) {
        if (!before) throw new AccessDeniedError('This day has no correction to remove.', 409);
      } else {
        const checked = checkCorrection({ workDate, firstLoginAt: body.firstLoginAt, lastLogoutAt: body.lastLogoutAt }, recorded, now);
        if ('problem' in checked) throw new AccessDeniedError(checked.problem, 400);
        correction = {
          ...checked,
          note,
          correctedAt: now.toISOString(),
          correctedBy: actor.userId,
          correctedByName: actor.userName,
        };
      }
      transaction.update(reference, { correction });
      return { correction, before, recorded, userName: day.userName || userId };
    });

    await writeAudit({
      action: 'ATTENDANCE_CORRECTED',
      actorId: actor.userId,
      actorName: actor.userName,
      targetType: 'attendance',
      targetId: reference.id,
      targetLabel: `${saved.userName} · ${workDate}`,
      oldValue: { recorded: saved.recorded, correction: saved.before },
      newValue: { correction: saved.correction },
      reason: note || null,
      ipAddress: clientIpOf(request),
      userAgent: request.headers.get('user-agent'),
    });

    return Response.json({ correction: saved.correction }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    const { message, status } = accessErrorResponse(error);
    return Response.json({ error: message }, { status });
  }
}
