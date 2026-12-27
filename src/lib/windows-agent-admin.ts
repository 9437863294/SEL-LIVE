/**
 * What an administrator's request is allowed to do: the decisions behind `/api/windows-agent/device/
 * manage`, `/device/activity` and `/attendance/correct`, free of Firestore so they can be tested.
 */

import { isIsoDate } from './office-hub-time.ts';
import {
  resolveActivityScope,
  type ActivityScope,
  type WindowsAgentViewer,
} from './windows-agent-permissions.ts';
import type { DeviceStatus, IsoDate, IsoInstant, WindowsAuditAction } from './windows-agent-model.ts';
import { formatClockInZone, instantOfClock, parseInstant } from './windows-agent-rules.ts';

/* ------------------------------------------------------------------------------------------------
 * Whose activity the caller may see
 * ---------------------------------------------------------------------------------------------- */

/** The viewer the permission rules take, from an authenticated request. */
export function viewerOf(
  context: { userId: string; userName: string; permissions: WindowsAgentViewer['permissions']; departmentIds?: string[] },
  selfViewEnabled: boolean,
): WindowsAgentViewer {
  return {
    userId: context.userId,
    userName: context.userName,
    permissions: context.permissions,
    departmentIds: context.departmentIds ?? [],
    // A team is drawn from the viewer's departments here, which `reaches` tests directly.
    teamUserIds: [],
    selfViewEnabled,
  };
}

/**
 * Whether a scope takes in one recorded day or session.
 *
 * On the department the record was filed under, for a team as for a department: the same test the
 * Firestore rules and the list queries make, so the server never shows a row the screens would not.
 */
export function reaches(scope: ActivityScope, subject: { userId: string; departmentId: string | null }): boolean {
  switch (scope.kind) {
    case 'ALL':
      return true;
    case 'DEPARTMENT':
    case 'TEAM':
      return subject.userId === scope.selfUserId || (subject.departmentId !== null && scope.departmentIds.includes(subject.departmentId));
    case 'SELF':
      return subject.userId === scope.userId;
    default:
      return false;
  }
}

export const scopeOf = resolveActivityScope;

/* ------------------------------------------------------------------------------------------------
 * A computer's place in the register
 * ---------------------------------------------------------------------------------------------- */

export const DEVICE_MANAGE_ACTIONS = ['UPDATE', 'APPROVE', 'RETIRE', 'DISABLE', 'MAINTENANCE', 'RESTORE'] as const;
export type DeviceManageAction = (typeof DEVICE_MANAGE_ACTIONS)[number];
type StatusAction = Exclude<DeviceManageAction, 'UPDATE'>;

export const isDeviceManageAction = (value: unknown): value is DeviceManageAction =>
  (DEVICE_MANAGE_ACTIONS as readonly unknown[]).includes(value);

const NEXT: Record<StatusAction, { status: DeviceStatus; audit: WindowsAuditAction }> = {
  APPROVE: { status: 'ACTIVE', audit: 'DEVICE_APPROVED' },
  RETIRE: { status: 'RETIRED', audit: 'DEVICE_RETIRED' },
  DISABLE: { status: 'DISABLED', audit: 'DEVICE_DISABLED' },
  MAINTENANCE: { status: 'MAINTENANCE', audit: 'DEVICE_MAINTENANCE' },
  RESTORE: { status: 'ACTIVE', audit: 'DEVICE_RESTORED' },
};

/** Taking a PC out of service is a decision somebody will ask about later. */
export const needsReason = (action: DeviceManageAction): boolean => action === 'RETIRE' || action === 'DISABLE';

/**
 * What an action makes of a computer as it stands, or why it does not apply to it.
 *
 * A block is lifted only by somebody who may block. Without that, disabling or putting a blocked PC
 * in maintenance and then restoring it would unblock it with nothing more than Edit. For the same
 * reason a retired PC comes back only by the hand that may retire one.
 */
export function statusChange(
  action: StatusAction,
  current: DeviceStatus,
  rights: { block: boolean; retire: boolean },
): { status: DeviceStatus; audit: WindowsAuditAction } | { skip: string } {
  const next = NEXT[action];
  if (action === 'APPROVE') return current === 'PENDING' ? next : { skip: 'It is not waiting for approval.' };
  // Before retiring too: a blocked PC that was retired and then restored would come back unblocked.
  if (current === 'BLOCKED' && !rights.block) return { skip: 'It is blocked, and only somebody who may block computers can change that.' };
  if (action === 'RETIRE') return current === 'RETIRED' ? { skip: 'It is already retired.' } : next;

  if (current === 'RETIRED') {
    if (action !== 'RESTORE') return { skip: 'It is retired. Put it back in service first.' };
    return rights.retire ? next : { skip: 'It is retired, and only somebody who may retire computers can bring it back.' };
  }

  if (action === 'DISABLE') return current === 'DISABLED' ? { skip: 'It is already disabled.' } : next;
  if (action === 'MAINTENANCE') {
    if (current === 'PENDING') return { skip: 'It is still waiting for approval.' };
    return current === 'MAINTENANCE' ? { skip: 'It is already in maintenance.' } : next;
  }
  if (current === 'PENDING') return { skip: 'It is still waiting for approval. Approve it instead.' };
  return current === 'ACTIVE' ? { skip: 'It is already in service.' } : next;
}

/* ------------------------------------------------------------------------------------------------
 * Correcting a day (§21)
 * ---------------------------------------------------------------------------------------------- */

/** A shift may run past midnight; a sign-out later than this belongs to the next day. */
export const LATEST_SIGN_OUT = '06:00';

const dayAfter = (day: IsoDate): IsoDate => new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

/**
 * Check a correction against the day it is for. Returns the instants to store, or what is wrong.
 *
 * The order test runs on what the day would then read — a corrected time beside the recorded other
 * one — because correcting only the sign-in can put it after the sign-out that stays.
 */
export function checkCorrection(
  input: { workDate: string; firstLoginAt: unknown; lastLogoutAt: unknown },
  recorded: { firstLoginAt: IsoInstant | null; lastLogoutAt: IsoInstant | null },
  now: Date,
): { firstLoginAt: IsoInstant | null; lastLogoutAt: IsoInstant | null } | { problem: string } {
  const given = (value: unknown) => value !== null && value !== undefined && value !== '';
  const firstLogin = given(input.firstLoginAt) ? parseInstant(input.firstLoginAt) : null;
  const lastLogout = given(input.lastLogoutAt) ? parseInstant(input.lastLogoutAt) : null;
  if ((given(input.firstLoginAt) && !firstLogin) || (given(input.lastLogoutAt) && !lastLogout)) return { problem: 'That is not a time.' };
  if (!firstLogin && !lastLogout) return { problem: 'Enter the correct sign-in, the correct sign-out, or both.' };

  if (!isIsoDate(input.workDate)) return { problem: 'That is not a date.' };
  const opens = Date.parse(instantOfClock(input.workDate, '00:00')!);
  const nextOpens = Date.parse(instantOfClock(dayAfter(input.workDate), '00:00')!);
  const latest = Date.parse(instantOfClock(dayAfter(input.workDate), LATEST_SIGN_OUT)!);

  if (firstLogin && (firstLogin.getTime() < opens || firstLogin.getTime() >= nextOpens)) return { problem: 'The sign-in must be on the day being corrected.' };
  if (lastLogout && (lastLogout.getTime() < opens || lastLogout.getTime() > latest)) {
    return { problem: 'The sign-out must be on the day being corrected, or by 06:00 AM the next morning.' };
  }
  if ((firstLogin && firstLogin > now) || (lastLogout && lastLogout > now)) return { problem: 'That time has not come yet.' };

  const start = firstLogin ?? parseInstant(recorded.firstLoginAt);
  const end = lastLogout ?? parseInstant(recorded.lastLogoutAt);
  if (start && end && start >= end) {
    return {
      problem: firstLogin && lastLogout
        ? 'The sign-in must be before the sign-out.'
        : firstLogin
          ? `That is not before the recorded sign-out (${formatClockInZone(end)}). Correct the sign-out as well.`
          : `That is not after the recorded sign-in (${formatClockInZone(start)}). Correct the sign-in as well.`,
    };
  }
  return { firstLoginAt: firstLogin?.toISOString() ?? null, lastLogoutAt: lastLogout?.toISOString() ?? null };
}
