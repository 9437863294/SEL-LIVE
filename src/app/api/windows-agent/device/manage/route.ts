import { FieldValue } from 'firebase-admin/firestore';

import {
  AccessDeniedError,
  accessErrorResponse,
  authenticateAccess,
  requireAccess,
  type AccessRequestContext,
} from '@/lib/access-control-server';
import { hasPermission } from '@/lib/access-control';
import { getFirebaseAdminFirestore } from '@/lib/firebase-admin';
import { WINDOWS_AGENT_COLLECTIONS, type WindowsAuditAction, type WindowsDevice } from '@/lib/windows-agent';
import {
  isDeviceManageAction,
  needsReason,
  statusChange,
  type DeviceManageAction,
} from '@/lib/windows-agent-admin';
import { WINDOWS_AGENT_RESOURCES } from '@/lib/windows-agent-permissions';
import { estimateUncleanEnd, isSessionAbandoned } from '@/lib/windows-agent-rules';
import { clientIpOf, closeSessionDocument, resolveEffectivePolicy, writeAudit } from '@/lib/windows-agent-server';

export const runtime = 'nodejs';

const MAX_DEVICES = 200;
/** Computers changed side by side. Each is a transaction of its own. */
const AT_ONCE = 10;

interface Details {
  deviceName?: string;
  departmentId?: string | null;
  departmentName?: string | null;
  assignedLocation?: string | null;
}
type Outcome = { skip: string } | { audit: WindowsAuditAction; label: string; before: unknown; after: unknown };

/**
 * POST /api/windows-agent/device/manage
 *
 * One change to one computer or to many: its name, department and location, or whether it is in
 * service. The Firestore rules let a browser approve and block and nothing else, so the rest is
 * written here. A computer the change does not apply to is skipped with the reason in words, so one
 * odd machine does not undo the approval of forty.
 */
export async function POST(request: Request) {
  try {
    const actor = await authenticateAccess(request);
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;

    const action = String(body.action || '').toUpperCase();
    if (!isDeviceManageAction(action)) throw new AccessDeniedError('That is not something that can be done to a computer.', 400);
    requireAccess(actor, WINDOWS_AGENT_RESOURCES.devices, action === 'RETIRE' ? 'Retire' : 'Edit');

    const deviceIds = [...new Set((Array.isArray(body.deviceIds) ? body.deviceIds : [])
      .filter((id): id is string => typeof id === 'string')
      .map((id) => id.trim())
      .filter((id) => id.length > 0 && !id.includes('/')))];
    if (!deviceIds.length) throw new AccessDeniedError('Choose at least one computer.', 400);
    if (deviceIds.length > MAX_DEVICES) throw new AccessDeniedError(`Choose at most ${MAX_DEVICES} computers at a time.`, 400);

    const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 500) || null : null;
    if (needsReason(action) && !reason) throw new AccessDeniedError('Give a reason. It is kept in the audit log.', 400);

    const details = action === 'UPDATE' ? await readDetails(body.changes, deviceIds.length) : {};

    const updated: string[] = [];
    const skipped: { id: string; reason: string }[] = [];
    for (let index = 0; index < deviceIds.length; index += AT_ONCE) {
      const group = deviceIds.slice(index, index + AT_ONCE);
      const outcomes = await Promise.all(
        group.map((id) =>
          changeOne({ id, action, details, reason, actor }).catch((error): Outcome => {
            console.error('[windows-agent] Device change failed:', id, error);
            return { skip: 'It could not be saved. Try again.' };
          }),
        ),
      );
      for (const [position, outcome] of outcomes.entries()) {
        const id = group[position];
        if ('skip' in outcome) {
          skipped.push({ id, reason: outcome.skip });
          continue;
        }
        updated.push(id);
        await writeAudit({
          action: outcome.audit,
          actorId: actor.userId,
          actorName: actor.userName,
          targetType: 'device',
          targetId: id,
          targetLabel: outcome.label,
          oldValue: outcome.before,
          newValue: outcome.after,
          reason,
          ipAddress: clientIpOf(request),
          userAgent: request.headers.get('user-agent'),
        });
      }
    }

    return Response.json({ updated, skipped }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    const { message, status } = accessErrorResponse(error);
    return Response.json({ error: message }, { status });
  }
}

/** The details asked for, checked. The department's name is the register's own, never the caller's. */
async function readDetails(raw: unknown, computers: number): Promise<Details> {
  const changes = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const details: Details = {};

  if (changes.deviceName !== undefined) {
    const deviceName = typeof changes.deviceName === 'string' ? changes.deviceName.trim().slice(0, 80) : '';
    if (!deviceName) throw new AccessDeniedError('A computer needs a name.', 400);
    if (computers > 1) throw new AccessDeniedError('A name belongs to one computer. Rename them one at a time.', 400);
    details.deviceName = deviceName;
  }
  if (changes.departmentId !== undefined) {
    const departmentId = typeof changes.departmentId === 'string' ? changes.departmentId.trim() : '';
    if (!departmentId) {
      details.departmentId = null;
      details.departmentName = null;
    } else {
      const department = departmentId.includes('/')
        ? null
        : await getFirebaseAdminFirestore().collection('departments').doc(departmentId).get();
      if (!department?.exists) throw new AccessDeniedError('That department no longer exists.', 400);
      details.departmentId = departmentId;
      details.departmentName = String(department.data()?.name || departmentId);
    }
  }
  if (changes.assignedLocation !== undefined) {
    details.assignedLocation = (typeof changes.assignedLocation === 'string' ? changes.assignedLocation.trim().slice(0, 120) : '') || null;
  }
  if (!Object.keys(details).length) throw new AccessDeniedError('There is nothing to change.', 400);
  return details;
}

async function changeOne(options: {
  id: string;
  action: DeviceManageAction;
  details: Details;
  reason: string | null;
  actor: AccessRequestContext;
}): Promise<Outcome> {
  const { id, action, details, reason, actor } = options;
  const firestore = getFirebaseAdminFirestore();
  const reference = firestore.collection(WINDOWS_AGENT_COLLECTIONS.devices).doc(id);

  // Read and written together, so a computer blocked a moment ago is not put back by a stale screen.
  const outcome = await firestore.runTransaction(async (transaction): Promise<Outcome> => {
    const snapshot = await transaction.get(reference);
    if (!snapshot.exists) return { skip: 'It is no longer in the register.' };
    const device = snapshot.data() as Omit<WindowsDevice, 'id'>;
    const label = device.deviceName || id;
    const stamps = { updatedAt: FieldValue.serverTimestamp(), updatedBy: actor.userId, updatedByName: actor.userName };

    if (action === 'UPDATE') {
      const before: Record<string, unknown> = {};
      const after: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(details)) {
        const current = (device as unknown as Record<string, unknown>)[key] ?? null;
        if (current === value) continue;
        before[key] = current;
        after[key] = value;
      }
      if (!Object.keys(after).length) return { skip: 'It already has these details.' };
      transaction.update(reference, { ...after, ...stamps });
      return { audit: 'DEVICE_UPDATED', label: details.deviceName ?? label, before, after };
    }

    const change = statusChange(action, device.status, {
      block: hasPermission(actor.permissions, WINDOWS_AGENT_RESOURCES.devices, 'Block'),
      retire: hasPermission(actor.permissions, WINDOWS_AGENT_RESOURCES.devices, 'Retire'),
    });
    if ('skip' in change) return change;
    transaction.update(reference, {
      status: change.status,
      statusReason: reason,
      statusChangedAt: new Date().toISOString(),
      statusChangedBy: actor.userId,
      ...stamps,
    });
    return { audit: change.audit, label, before: device.status, after: change.status };
  });

  if (!('skip' in outcome) && (action === 'RETIRE' || action === 'DISABLE')) await closeOpenSessions(id);
  return outcome;
}

/**
 * End the sessions of a computer taken out of service.
 *
 * Its agent is refused from now on and will never sign out, so the session would stay open until the
 * sweep found it. One that had already gone quiet ends when it was last heard from, as an estimate:
 * crediting it up to this moment would record hours nobody was there.
 */
async function closeOpenSessions(deviceId: string): Promise<void> {
  const firestore = getFirebaseAdminFirestore();
  try {
    const open = await firestore
      .collection(WINDOWS_AGENT_COLLECTIONS.sessions)
      .where('deviceId', '==', deviceId)
      .where('status', '==', 'OPEN')
      .get();
    for (const doc of open.docs) {
      const data = doc.data();
      const session = {
        loginAt: String(data.loginAt),
        lastHeartbeatAt: data.lastHeartbeatAt ?? null,
        lastActivityAt: data.lastActivityAt ?? null,
      };
      const policy = await resolveEffectivePolicy({
        userId: data.userId ?? null,
        deviceId,
        departmentIds: data.departmentId ? [data.departmentId] : [],
      });
      const now = new Date();
      const quiet = isSessionAbandoned(session, { heartbeatIntervalSeconds: policy.settings.heartbeatIntervalSeconds, now });
      await closeSessionDocument(
        firestore,
        doc.id,
        quiet ? estimateUncleanEnd(session) : { endReason: 'DEVICE_BLOCKED', endedAt: now.toISOString(), estimated: false },
      );
    }
  } catch (error) {
    // The status is already saved, and the sweep closes whatever is left here.
    console.error('[windows-agent] Sessions of a computer taken out of service were not closed:', deviceId, error);
  }
}
