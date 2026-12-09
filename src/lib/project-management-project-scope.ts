/**
 * Per-project grants in Project Management.
 *
 * A project grant (Access Management › Project & site access) is stored as
 * `${resource}.${projectId}` keys — `Project Management.Tower Progress.P1` — and a check honours it
 * only when it names the project: `can("View", "Project Management.Tower Progress", "P1")`. Project
 * Management's screens never named one, so a project grant did nothing there.
 *
 * They still don't, one by one. Instead the open project (`?project=` → its mapping →
 * `globalProjectId`) becomes the default scope of every Project Management check made on a PM
 * screen — see `PmProjectScopeProvider` and `useAuthorization`. An app-wide grant still satisfies a
 * scoped check, so nobody who could do something before loses it.
 *
 * This file holds the pure parts — which projects a person can reach at all, for the pickers —
 * so they are tested with `node --experimental-strip-types --test`.
 */

export const PM_MODULE = "Project Management";

/** A Project Management resource (or the module itself), the checks that take the open project. */
export const isPmResource = (resource: string): boolean =>
  resource === PM_MODULE || resource.startsWith(`${PM_MODULE}.`);

/**
 * Rights that are about the module, not about any one project: the client list, the project
 * mappings and the module's settings are one record for every project. They are never taken
 * from a project grant (a grant on one site must not change them for all), and holding them
 * app-wide does not put every project in somebody's pickers either.
 */
export const PM_MODULE_WIDE_RESOURCES: ReadonlySet<string> = new Set([
  `${PM_MODULE}.Clients`,
  `${PM_MODULE}.Project Mappings`,
  `${PM_MODULE}.Settings`,
  `${PM_MODULE}.Access`,
]);

export interface PmProjectReach {
  /** Holds a project-level Project Management right app-wide: every project is theirs. */
  allProjects: boolean;
  /** Projects (`projects` doc ids) where a project grant gives them some Project Management right. */
  projectIds: string[];
}

type PermissionMapLike = Record<string, readonly string[] | undefined>;

/**
 * Which projects this person can reach in Project Management.
 *
 * `grantedProjectIds` is the effective access's `projectIds` — the projects they hold a project
 * grant on — which is what tells a scoped key (`….BOQ.P1`) from an unscoped one.
 */
export function pmProjectReach(
  permissions: PermissionMapLike,
  grantedProjectIds: readonly string[],
): PmProjectReach {
  const granted = new Set(grantedProjectIds.filter(Boolean));
  const reached = new Set<string>();
  let allProjects = false;

  for (const [key, actions] of Object.entries(permissions)) {
    if (!actions?.length || !isPmResource(key)) continue;
    const lastDot = key.lastIndexOf(".");
    const tail = lastDot >= 0 ? key.slice(lastDot + 1) : "";
    if (lastDot >= 0 && granted.has(tail)) {
      reached.add(tail);
      continue;
    }
    if (!PM_MODULE_WIDE_RESOURCES.has(key)) allProjects = true;
  }

  return { allProjects, projectIds: [...reached].sort() };
}

/** Whether a project belongs in this person's Project Management pickers and registers. */
export const reachesPmProject = (reach: PmProjectReach, globalProjectId: string | undefined | null) =>
  reach.allProjects || (Boolean(globalProjectId) && reach.projectIds.includes(globalProjectId!));

/** The open project, as `PmProjectScopeProvider` reports it. */
export interface PmOpenProject {
  /** `?project=` mapping id; `""` when none is open; `null` until the URL has been read. */
  mappingId: string | null;
  /** That mapping's `globalProjectId`; `null` while unknown or when it has none. */
  globalProjectId: string | null;
}

/**
 * A permission check with Project Management's open project as the default scope.
 *
 *   - a check that names its own scope, or is not about Project Management, or is made outside a
 *     Project Management screen (`open` is null), is passed through unchanged;
 *   - a module-wide right (Clients, Project Mappings, Settings) is checked app-wide only;
 *   - with a project open, the check is made on that project — an app-wide grant still passes,
 *     because a scoped check falls back to the unscoped grant;
 *   - with no project open (the landing page before one is picked), a grant on any of the
 *     person's projects counts;
 *   - while the open project is still being looked up, or its mapping is missing, only an
 *     app-wide grant counts.
 */
export function checkWithPmScope(
  check: (action: string, resource: string, scope?: string) => boolean,
  open: PmOpenProject | null,
  reach: PmProjectReach,
  action: string,
  resource: string,
  scope?: string,
): boolean {
  if (scope || !open || !isPmResource(resource)) return check(action, resource, scope);
  if (PM_MODULE_WIDE_RESOURCES.has(resource)) return check(action, resource);
  if (open.globalProjectId) return check(action, resource, open.globalProjectId);
  if (check(action, resource)) return true;
  if (open.mappingId !== "") return false;
  return reach.projectIds.some((projectId) => check(action, resource, projectId));
}
