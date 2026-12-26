/** A signed-in person as the sources ask about them, from the access a server route has resolved. */

import { hasPermission } from '../access-control.ts';
import { candidateResourcesFor } from '../permission-aliases.ts';
import type { DataViewer } from './types.ts';

export interface ViewerAccess {
  userId: string;
  organizationId: string;
  roleNames?: readonly string[];
  projectIds?: readonly string[];
  departmentIds?: readonly string[];
  permissions: Readonly<Record<string, readonly string[]>>;
}

export function dataViewer(access: ViewerAccess): DataViewer {
  const permissions = access.permissions;
  return {
    userId: access.userId,
    organizationId: access.organizationId,
    roleNames: access.roleNames ?? [],
    projectIds: access.projectIds ?? [],
    departmentIds: access.departmentIds ?? [],
    permissions,
    can: (action, resource, scope) =>
      candidateResourcesFor(resource).some((name) => hasPermission(permissions as Record<string, string[]>, name, action, scope)),
    holdsAny: (...resources) => resources.some((resource) => candidateResourcesFor(resource).some((name) => (permissions[name]?.length ?? 0) > 0)),
  };
}
