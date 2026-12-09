
'use client';

import { useAuth } from '@/components/auth/AuthProvider';
import { useCallback, useContext, useMemo } from 'react';
import {
  canAccessModule as canAccessModuleFor,
  canAccessPage as canAccessPageFor,
  explainPermission as explainPermissionFor,
  getEffectivePermissions as getEffectivePermissionsFor,
  getPermissionSources as getPermissionSourcesFor,
  type PermissionExplanation,
  type PermissionRef,
  type PermissionSource,
} from '@/lib/access-control';
import { candidateResourcesFor } from '@/lib/permission-aliases';
import { PmProjectScopeContext } from '@/hooks/pm-project-scope-context';
import {
  checkWithPmScope,
  pmProjectReach,
  reachesPmProject,
} from '@/lib/project-management-project-scope';

export const useAuthorization = () => {
  const { permissions, effectiveAccess, loading } = useAuth();
  const pmScope = useContext(PmProjectScopeContext);
  const grantedProjectIds = effectiveAccess?.projectIds;
  /** The projects this person can reach in Project Management, for pickers and registers. */
  const pmReach = useMemo(
    () => pmProjectReach(permissions ?? {}, grantedProjectIds ?? []),
    [permissions, grantedProjectIds],
  );

  const checkPermission = useCallback((action: string, resource: string, scope?: string): boolean => {
    if (loading) {
      return false;
    }

    const checkPermissions = (permissionSet: Record<string, any>, resourceParts: string[]): boolean => {
      const currentPart = resourceParts[0];
      const remainingParts = resourceParts.slice(1);
      
      if (!permissionSet || !permissionSet.hasOwnProperty(currentPart)) {
        return false;
      }
      
      const nextPermissionSet = permissionSet[currentPart];

      if (remainingParts.length === 0) {
        // This is the final level, check for the action
        if (Array.isArray(nextPermissionSet)) {
          return nextPermissionSet.includes(action);
        }
        // This handles cases like `can('View', 'Some Module.View Module')` which isn't standard
        // but the original hook was trying to support. A direct check is better.
        if (typeof nextPermissionSet === 'object' && nextPermissionSet !== null && !Array.isArray(nextPermissionSet) && action in nextPermissionSet) {
          return true;
        }
        return false;
      }
      
      // Recurse into the next level
      if (typeof nextPermissionSet === 'object' && nextPermissionSet !== null && !Array.isArray(nextPermissionSet)) {
        return checkPermissions(nextPermissionSet, remainingParts);
      }
      
      return false;
    };

    const candidateResources = candidateResourcesFor(resource);

    // Check for direct scoped permission first, e.g., 'Expenses.Departments.dept_id_123'
    if (scope) {
      for (const candidateResource of candidateResources) {
        const scopedResourceKey = `${candidateResource}.${scope}`;
        if (permissions[scopedResourceKey]?.includes(action)) {
            return true;
        }
      }
    }
    
    // Check for 'View All' which grants 'View' on all scopes.
    if (action === 'View' && scope) {
      const viewAllModule = resource.split('.')[0];
      if (permissions[viewAllModule]?.includes('View All')) {
        return true;
      }
    }

    // New recursive check for nested permissions
    for (const candidateResource of candidateResources) {
      const resourceParts = candidateResource.split('.');
      if (checkPermissions(permissions, resourceParts)) {
        return true;
      }
    }

    // Original direct check for simple top-level permissions
    for (const candidateResource of candidateResources) {
      if (permissions[candidateResource]?.includes(action)) {
        return true;
      }
    }

    return false;
  }, [permissions, loading]);

  /**
   * `checkPermission`, with Project Management's open project as the default scope.
   *
   * On a Project Management screen (inside `PmProjectScopeProvider`) a PM check that names no
   * scope is checked against the open project, so a grant for that project counts. With no
   * project open (the landing page before one is picked) it counts a grant on any project the
   * person holds one for. An app-wide grant satisfies either, exactly as before; outside Project
   * Management nothing changes.
   */
  const can = useCallback(
    (action: string, resource: string, scope?: string): boolean =>
      checkWithPmScope(checkPermission, pmScope, pmReach, action, resource, scope),
    [checkPermission, pmScope, pmReach],
  );

  /**
   * The right held app-wide, never through a project grant — for settings that are one document
   * for every project (the approval workflows), which a grant on one site must not change.
   */
  const canAppWide = useCallback(
    (action: string, resource: string): boolean => checkPermission(action, resource),
    [checkPermission],
  );

  /** `can` on any project at all — for a way in, such as the Home card, before a project is open. */
  const canInAnyPmProject = useCallback(
    (action: string, resource: string): boolean =>
      checkPermission(action, resource) ||
      pmReach.projectIds.some((projectId) => checkPermission(action, resource, projectId)),
    [checkPermission, pmReach],
  );

  /** Whether a project belongs in this person's Project Management pickers and registers. */
  const canReachPmProject = useCallback(
    (globalProjectId: string | null | undefined): boolean =>
      !loading && reachesPmProject(pmReach, globalProjectId),
    [loading, pmReach],
  );

  // Somebody whose PM rights come from project grants waits for the open project to be known, so
  // a screen does not refuse them on the first render and then decide nothing more.
  const isResolvingPmScope = Boolean(pmScope?.isResolving) && pmReach.projectIds.length > 0;

  /* ------------------------------------------------------------------------------------------
   * The §19 vocabulary.
   *
   * `can` stays exactly as it was — several hundred call sites depend on its behaviour, including
   * the alias map for renamed permission nodes that `hasPermission` in access-control.ts does not
   * carry. Everything below is additional, and reads from the same effective permission set that
   * now includes the additive layer.
   *
   * The point of having these at all is the one §20 makes: `if (user.role === "admin")` does not
   * survive a system where a user can hold five roles. `canPerformAction(...)` does.
   * ---------------------------------------------------------------------------------------- */

  /** Holds at least one of these. */
  const hasAnyPermission = useCallback(
    (refs: PermissionRef[]): boolean => refs.some((ref) => can(ref.action, ref.resource, ref.scope)),
    [can],
  );

  /** Holds every one of these. */
  const hasAllPermissions = useCallback(
    (refs: PermissionRef[]): boolean => refs.every((ref) => can(ref.action, ref.resource, ref.scope)),
    [can],
  );

  /** Can open this module at all — including via a page-level grant with no explicit View Module. */
  const canAccessModule = useCallback(
    (moduleName: string): boolean => {
      if (loading) return false;
      return can('View Module', moduleName) || canAccessModuleFor(permissions, moduleName);
    },
    [can, loading, permissions],
  );

  /** Holds any action at all on this page. */
  const canAccessPage = useCallback(
    (resource: string, scope?: string): boolean => {
      if (loading) return false;
      return canAccessPageFor(permissions, resource, scope);
    },
    [loading, permissions],
  );

  /** Reads better than `can` at action call sites, with the arguments the other way round. */
  const canPerformAction = useCallback(
    (resource: string, action: string, scope?: string): boolean => can(action, resource, scope),
    [can],
  );

  const getEffectivePermissions = useCallback(
    () => getEffectivePermissionsFor(permissions),
    [permissions],
  );

  /** Where a permission came from. Empty when the user does not hold it. */
  const getPermissionSources = useCallback(
    (resource: string, action: string): PermissionSource[] =>
      getPermissionSourcesFor(effectiveAccess, resource, action),
    [effectiveAccess],
  );

  /** The sentence behind "Why do I have this?" — see §44. */
  const explainPermission = useCallback(
    (resource: string, action: string): PermissionExplanation =>
      explainPermissionFor(effectiveAccess, resource, action),
    [effectiveAccess],
  );

  /** Handy for debug panels and the access screens; not for permission checks. */
  const roleNames = useMemo(() => effectiveAccess?.effectiveRoleNames ?? [], [effectiveAccess]);

  return {
    can,
    isLoading: loading || isResolvingPmScope,
    canAppWide,
    canInAnyPmProject,
    canReachPmProject,
    pmProjectReach: pmReach,
    hasPermission: canPerformAction,
    hasAnyPermission,
    hasAllPermissions,
    canAccessModule,
    canAccessPage,
    canPerformAction,
    getEffectivePermissions,
    getPermissionSources,
    explainPermission,
    effectiveAccess,
    roleNames,
  };
};
