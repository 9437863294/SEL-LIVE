/** Stored constants of a device, and of what was done to it, in the words the screens use. */

import type { AgentUpdateRing, DeviceStatus, WindowsAuditLog } from '@/lib/windows-agent';

/** The register's Show filter, and its `?show=` in the address. Here because the page that reads it runs on the server. */
export const DEVICE_VIEWS = ['all', 'pending', 'problems', 'blocked', 'security', 'retired'] as const;
export type DeviceView = (typeof DEVICE_VIEWS)[number];

export const STATUS_WORDS: Record<DeviceStatus, string> = {
  PENDING: 'Awaiting approval',
  ACTIVE: 'Active',
  BLOCKED: 'Blocked',
  DISABLED: 'Disabled',
  MAINTENANCE: 'Maintenance',
  RETIRED: 'Retired',
};

export const RING_WORDS: Record<AgentUpdateRing, string> = {
  PILOT: 'Pilot, first to get new builds',
  EARLY: 'Early',
  BROAD: 'Broad, the default',
  HELD: 'Held, no automatic updates',
};

const ACTION_WORDS: Record<string, string> = {
  DEVICE_REGISTERED: 'Enrolled',
  DEVICE_APPROVED: 'Approved',
  DEVICE_BLOCKED: 'Blocked',
  DEVICE_UNBLOCKED: 'Unblocked',
  DEVICE_RETIRED: 'Retired',
  DEVICE_RENAMED: 'Renamed',
  DEVICE_UPDATED: 'Details changed',
  DEVICE_DISABLED: 'Disabled',
  DEVICE_MAINTENANCE: 'Put in maintenance',
  DEVICE_RESTORED: 'Put back in service',
  DEVICE_RING_CHANGED: 'Update ring changed',
  DEVICE_SECRET_ROTATED: 'Enrolled again',
  ASSIGNMENT_ADDED: 'Allowed people changed',
  ASSIGNMENT_REVOKED: 'Restriction removed',
  FORCE_REAUTH: 'Asked to sign in again',
  FORCE_SIGNOUT: 'Signed the user out',
  AGENT_UPDATE_TRIGGERED: 'Update ring changed',
  MAINTENANCE_ACCESS_GRANTED: 'Maintenance access opened',
  MAINTENANCE_ACCESS_REVOKED: 'Maintenance access ended',
  MAINTENANCE_ACCESS_EXPIRED: 'Maintenance access ran out',
  DEVICE_SECURITY_TAMPER_DETECTED: 'Security check failed',
  DEVICE_SECURITY_RESTORED: 'Security checks passing again',
  DEVICE_SECURITY_POLICY_UPDATED: 'Security controls changed',
  AGENT_EXIT_APPROVED: 'Closing the agent approved',
  AGENT_UNINSTALL_APPROVED: 'Removing the agent approved',
  AGENT_SERVICE_STOP_APPROVED: 'Stopping the service approved',
};

export const actionWords = (action: string): string => {
  const known = ACTION_WORDS[action];
  if (known) return known;
  const words = action.replace(/_/g, ' ').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

const FIELD_WORDS: Record<string, string> = { deviceName: 'Name', departmentName: 'Department', assignedLocation: 'Location' };
const plain = (value: unknown): string | null => {
  if (value === null || value === undefined || value === '') return 'none';
  if (typeof value === 'string') return (STATUS_WORDS as Record<string, string>)[value] ?? value;
  return typeof value === 'number' ? String(value) : null;
};
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** What an entry changed, where it can be said in a line; null where the action says it all. */
export function changeWords(entry: Pick<WindowsAuditLog, 'action' | 'oldValue' | 'newValue'>): string | null {
  const { action, oldValue, newValue } = entry;
  if (Array.isArray(newValue)) return newValue.length ? `${newValue.length} ${newValue.length === 1 ? 'person' : 'people'} allowed` : 'Anybody may sign in';
  if (action === 'DEVICE_UPDATED' && isRecord(newValue)) {
    const before = isRecord(oldValue) ? oldValue : {};
    const parts = Object.entries(FIELD_WORDS)
      .filter(([key]) => key in newValue && newValue[key] !== before[key])
      .map(([key, word]) => `${word}: ${plain(newValue[key])}`);
    return parts.length ? parts.join(', ') : null;
  }
  // A forced sign-out stores the instant it was asked for, which the entry's own time already says.
  if (action === 'FORCE_REAUTH' || action === 'FORCE_SIGNOUT') return null;
  if (isRecord(oldValue) || isRecord(newValue) || (oldValue === null && newValue === null)) return null;
  const [before, after] = [plain(oldValue), plain(newValue)];
  return before && after && before !== after ? `${before} → ${after}` : null;
}
