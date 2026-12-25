import 'server-only';

/** Whether somebody may do what is asked of them, today. */

import { authenticateUserById } from '@/lib/access-control-server';
import { hasPermission } from '@/lib/access-control';

import type { Person } from '../ops/settings';
import { monitoringRightsFrom, type MonitoringRights } from '../permissions';

/** The person, or why not. */
export async function personFor(id: string, right: keyof MonitoringRights, screen: string): Promise<Person | string> {
  const context = await authenticateUserById(id).catch(() => null);
  if (!context) return 'This person cannot be chosen: their account is not active.';
  return monitoringRightsFrom((action, resource) => hasPermission(context.access, resource, action))[right] ? { id: context.userId, name: context.userName } : `${context.userName} may not open ${screen}. Give them the permission first.`;
}
