/**
 * Project Management › Settings › Access — who can do what in Project Management, and on which
 * projects.
 *
 * Nothing new is stored. A person's Project Management rights live in the access layer
 * (`accessGrants/{userId}`) Access Management already writes, in the two places the resolver
 * reads:
 *
 *   - **All projects** → `directPermissions`, one entry per resource, unscoped;
 *   - **Chosen projects** → `projectAccess[projectId].permissions`, expanded at resolve time into
 *     `${resource}.${projectId}` keys, which Project Management honours since every PM check takes
 *     the open project as its scope (`project-management-project-scope.ts`).
 *
 * The screen shows them as **entries**: one set of rights applied to All projects, or to a list of
 * projects. Different rights on another project are a second entry, so a project sits in at most
 * one entry per person. Entries are read back by grouping the person's projects by identical
 * rights, so whatever Access Management wrote shows up here too.
 *
 * Only Project Management keys are ever touched. Rights for other modules in the same grant —
 * a Store & Stock right on the same project, say — and the project membership itself survive
 * every save. Rights from roles, departments and the rest are shown, never edited: they belong to
 * Access Management.
 *
 * Pure — no Firebase — so it is tested with `node --experimental-strip-types --test`.
 */

import type {
  DirectPermissionGrant,
  PermissionMap,
  ProjectAccessGrant,
  UserAccessGrant,
} from "./access-control.ts";
import { permissionModules } from "./permissions.ts";
import { PM_MODULE, PM_MODULE_WIDE_RESOURCES, isPmResource } from "./project-management-project-scope.ts";

export const PM_ACCESS_RESOURCE = `${PM_MODULE}.Access`;

/** Marks a `projectAccess` entry this screen created, so it may remove it again once empty. */
export const PM_ACCESS_MANAGED_BY = "project-management-access";

/* ── The catalogue ───────────────────────────────────────────────────────────────────────────── */

export interface PmAccessResource {
  /** Full resource key, e.g. `Project Management.BOQ`; the module itself for View Module. */
  resource: string;
  label: string;
  actions: readonly string[];
}

export interface PmAccessGroup {
  key: string;
  title: string;
  resources: PmAccessResource[];
}

/**
 * The screens in the order the work happens. A resource the registry has that is not listed here
 * still appears, under "Other", so a new screen is never invisible on this page.
 */
const GROUP_ORDER: Array<{ key: string; title: string; names: string[] }> = [
  {
    key: "module",
    title: "Getting in",
    names: ["View Module", "Reports", "Documents"],
  },
  {
    key: "planning",
    title: "Planning and design",
    names: ["BOQ", "Variation Orders", "Survey", "Requirement Planner", "MDL", "Drawing"],
  },
  {
    key: "supply",
    title: "Procurement and supply",
    names: [
      "Supply",
      "Indent",
      "RFQ",
      "Purchase Orders",
      "Manufacturing Clearance",
      "Inspections",
      "MDCC",
      "Dispatch Instructions",
      "GRN",
      "MVAC",
    ],
  },
  {
    key: "execution",
    title: "Site execution and progress",
    names: ["Civil", "Erection", "Tower Progress", "JMC", "DPR", "Site Progress"],
  },
  {
    key: "controls",
    title: "Project controls",
    names: ["Project Controls", "Baselines", "EVM"],
  },
  {
    key: "admin",
    title: "Module administration",
    names: ["Project Mappings", "Clients", "Settings"],
  },
];

/** Shown as the screen's own name; the registry's key is kept for storage. */
const LABELS: Record<string, string> = {
  "View Module": "Project Management (landing page)",
  MDL: "MDL (drawing list)",
  DPR: "Daily Progress (DPR)",
  JMC: "JMC",
  "Project Controls": "Risks, issues, NCR, safety and milestones",
  EVM: "Earned value",
};

/**
 * The approval workflows are one document for every project, so changing one needs the right
 * app-wide (`canAppWide` on their settings screens). On a chosen-projects entry it would do
 * nothing, so it is not offered there.
 */
const WORKFLOW_SETTINGS_RESOURCES = new Set(
  ["Indent", "RFQ", "Purchase Orders", "Manufacturing Clearance", "Inspections", "Survey", "MVAC", "JMC", "Project Controls"].map(
    (name) => `${PM_MODULE}.${name}`,
  ),
);

/** Whether this right can be given on chosen projects, or only on All projects. */
export function isAppWideOnly(resource: string, action: string): boolean {
  if (PM_MODULE_WIDE_RESOURCES.has(resource)) return true;
  return action === "Edit Settings" && WORKFLOW_SETTINGS_RESOURCES.has(resource);
}

type Registry = Record<string, Record<string, readonly string[]>>;

/** The Project Management rights this screen offers, grouped. Never includes Access itself. */
export function pmAccessCatalogue(registry: Registry = permissionModules as unknown as Registry): PmAccessGroup[] {
  const block = registry[PM_MODULE] ?? {};
  const byName = new Map<string, PmAccessResource>();
  for (const [name, actions] of Object.entries(block)) {
    if (name === "Access") continue;
    if (name === "View Module") {
      byName.set(name, { resource: PM_MODULE, label: LABELS[name]!, actions: ["View Module"] });
      continue;
    }
    if (!actions.length) continue;
    byName.set(name, { resource: `${PM_MODULE}.${name}`, label: LABELS[name] ?? name, actions });
  }

  const groups: PmAccessGroup[] = [];
  const placed = new Set<string>();
  for (const group of GROUP_ORDER) {
    const resources = group.names
      .map((name) => {
        placed.add(name);
        return byName.get(name);
      })
      .filter((entry): entry is PmAccessResource => Boolean(entry));
    if (resources.length) groups.push({ key: group.key, title: group.title, resources });
  }
  const others = [...byName.entries()].filter(([name]) => !placed.has(name)).map(([, entry]) => entry);
  if (others.length) groups.push({ key: "other", title: "Other", resources: others });
  return groups;
}

/** Every `resource::action` the screen may write, for validation. */
function offeredPairs(registry?: Registry): Set<string> {
  const out = new Set<string>();
  for (const group of pmAccessCatalogue(registry)) {
    for (const entry of group.resources) for (const action of entry.actions) out.add(`${entry.resource}::${action}`);
  }
  return out;
}

/* ── Entries ─────────────────────────────────────────────────────────────────────────────────── */

export interface PmAccessEntry {
  /** Stable within one read; `all` for the All projects entry. */
  id: string;
  scope: "all" | "projects";
  /** `projects` doc ids (a mapping's `globalProjectId`). Empty for `all`. */
  projectIds: string[];
  permissions: PermissionMap;
}

const unique = (values: readonly string[]) => [...new Set(values.filter(Boolean))];

/** Keep only Project Management rights this screen manages (never Access itself), sorted. */
export function pmOnly(map: PermissionMap | null | undefined): PermissionMap {
  const out: PermissionMap = {};
  for (const [resource, actions] of Object.entries(map ?? {})) {
    if (!isPmResource(resource) || resource === PM_ACCESS_RESOURCE) continue;
    const kept = unique(actions ?? []).sort();
    if (kept.length) out[resource] = kept;
  }
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b)));
}

const withoutPm = (map: PermissionMap | null | undefined): PermissionMap => {
  const out: PermissionMap = {};
  for (const [resource, actions] of Object.entries(map ?? {})) {
    if (isPmResource(resource) && resource !== PM_ACCESS_RESOURCE) continue;
    if (actions?.length) out[resource] = [...actions];
  }
  return out;
};

const mapKey = (map: PermissionMap) => JSON.stringify(pmOnly(map));

export const countPairs = (map: PermissionMap) =>
  Object.values(map).reduce((total, actions) => total + actions.length, 0);

/** A permanent direct grant — one this screen owns. Time-boxed ones belong to Access Management. */
const isPermanentDirect = (entry: DirectPermissionGrant) => !entry.expiresAt && !entry.startAt;

/** The person's Project Management entries, as this screen shows them. */
export function readPmAccessEntries(grant: Pick<UserAccessGrant, "directPermissions" | "projectAccess">): PmAccessEntry[] {
  const all: PermissionMap = {};
  for (const entry of grant.directPermissions ?? []) {
    if (!isPermanentDirect(entry)) continue;
    const [resource] = Object.keys(pmOnly({ [entry.resource]: entry.actions }));
    if (!resource) continue;
    all[resource] = unique([...(all[resource] ?? []), ...entry.actions]).sort();
  }

  const groups = new Map<string, { permissions: PermissionMap; projectIds: string[] }>();
  for (const project of grant.projectAccess ?? []) {
    if (!project?.projectId) continue;
    const permissions = pmOnly(project.permissions);
    if (!countPairs(permissions)) continue;
    const key = mapKey(permissions);
    const group = groups.get(key) ?? { permissions, projectIds: [] };
    group.projectIds.push(project.projectId);
    groups.set(key, group);
  }

  const entries: PmAccessEntry[] = [];
  if (countPairs(all)) entries.push({ id: "all", scope: "all", projectIds: [], permissions: pmOnly(all) });
  [...groups.values()]
    .map((group) => ({ ...group, projectIds: unique(group.projectIds).sort() }))
    .sort((a, b) => a.projectIds[0]!.localeCompare(b.projectIds[0]!))
    .forEach((group, index) =>
      entries.push({ id: `projects-${index + 1}`, scope: "projects", projectIds: group.projectIds, permissions: group.permissions }),
    );
  return entries;
}

/** Why a set of entries cannot be saved; empty when it can. */
export function validatePmAccessEntries(entries: readonly PmAccessEntry[], registry?: Registry): string[] {
  const errors: string[] = [];
  const offered = offeredPairs(registry);
  const seenProjects = new Map<string, number>();
  let allCount = 0;

  entries.forEach((entry, index) => {
    const label = entry.scope === "all" ? "All projects" : `Entry ${index + 1}`;
    if (entry.scope === "all") allCount += 1;
    if (entry.scope === "projects" && !unique(entry.projectIds).length) {
      errors.push(`${label}: choose at least one project.`);
    }
    if (!countPairs(entry.permissions)) errors.push(`${label}: tick at least one right.`);
    for (const [resource, actions] of Object.entries(entry.permissions)) {
      for (const action of actions) {
        if (resource === PM_ACCESS_RESOURCE) {
          errors.push(`${label}: Access rights are given in Access Management, not here.`);
        } else if (!offered.has(`${resource}::${action}`)) {
          errors.push(`${label}: "${action}" on ${resource} is not a Project Management right.`);
        } else if (entry.scope === "projects" && isAppWideOnly(resource, action)) {
          errors.push(`${label}: "${action}" on ${resource} applies to every project, so it can only be given on All projects.`);
        }
      }
    }
    if (entry.scope === "projects") {
      for (const projectId of unique(entry.projectIds)) {
        const other = seenProjects.get(projectId);
        if (other !== undefined) errors.push(`A project is in entries ${other + 1} and ${index + 1}; give it one set of rights.`);
        else seenProjects.set(projectId, index);
      }
    }
  });
  if (allCount > 1) errors.push("There can be only one All projects entry.");
  return unique(errors);
}

export interface PmAccessActor {
  userId: string;
  userName: string;
}

/**
 * The person's grant with their Project Management rights replaced by `entries`.
 *
 * Everything else is carried over untouched: rights for other modules (in direct grants and in
 * each project's map), time-boxed direct grants, project memberships and their roles, and the
 * Access right itself. A project entry this screen created is removed again only when it is left
 * holding nothing at all.
 */
export function applyPmAccessEntries(
  current: UserAccessGrant,
  entries: readonly PmAccessEntry[],
  context: { actor: PmAccessActor; now: string; projectNames?: Record<string, string> },
): UserAccessGrant {
  const { actor, now } = context;
  const provenance = { assignedBy: actor.userId, assignedByName: actor.userName, assignedAt: now };

  /* All projects → direct grants */
  const wantedAll = pmOnly(entries.find((entry) => entry.scope === "all")?.permissions);
  const directPermissions: DirectPermissionGrant[] = [];
  const keptDirect = new Map<string, DirectPermissionGrant>();
  for (const entry of current.directPermissions ?? []) {
    const managed = isPermanentDirect(entry) && Object.keys(pmOnly({ [entry.resource]: entry.actions })).length > 0;
    if (!managed) {
      directPermissions.push(entry);
      continue;
    }
    keptDirect.set(entry.resource, entry);
  }
  for (const [resource, actions] of Object.entries(wantedAll)) {
    const existing = keptDirect.get(resource);
    const same =
      existing && JSON.stringify(unique(existing.actions).sort()) === JSON.stringify(unique(actions).sort());
    directPermissions.push(
      same ? existing! : { ...provenance, resource, actions: [...actions], startAt: null, expiresAt: null },
    );
  }

  /* Chosen projects → each project's own map */
  const wantedByProject = new Map<string, PermissionMap>();
  for (const entry of entries) {
    if (entry.scope !== "projects") continue;
    for (const projectId of unique(entry.projectIds)) wantedByProject.set(projectId, pmOnly(entry.permissions));
  }

  const projectAccess: ProjectAccessGrant[] = [];
  const seen = new Set<string>();
  for (const project of current.projectAccess ?? []) {
    if (!project?.projectId) continue;
    seen.add(project.projectId);
    const wanted = wantedByProject.get(project.projectId) ?? {};
    const changed = mapKey(project.permissions ?? {}) !== mapKey(wanted);
    const permissions = { ...withoutPm(project.permissions), ...wanted };
    const next: ProjectAccessGrant = changed
      ? { ...project, permissions, permissionsUpdatedBy: actor.userId, permissionsUpdatedAt: now } as ProjectAccessGrant
      : project;
    const empty = !countPairs(permissions) && !(project.roleIds ?? []).length;
    const ours = (project as { managedBy?: string }).managedBy === PM_ACCESS_MANAGED_BY;
    if (empty && ours) continue;
    projectAccess.push(next);
  }
  for (const [projectId, permissions] of wantedByProject) {
    if (seen.has(projectId)) continue;
    projectAccess.push({
      ...provenance,
      projectId,
      projectName: context.projectNames?.[projectId],
      permissions,
      startAt: null,
      expiresAt: null,
      managedBy: PM_ACCESS_MANAGED_BY,
    } as ProjectAccessGrant);
  }

  return {
    ...current,
    directPermissions,
    projectAccess,
    updatedBy: actor.userId,
    updatedByName: actor.userName,
    updatedAt: now,
    createdBy: current.createdBy ?? actor.userId,
    createdByName: current.createdByName ?? actor.userName,
    createdAt: current.createdAt ?? now,
  };
}

/* ── What changed, for the audit row and the "a reason is needed" rule ───────────────────────── */

/** `resource::action@scope` pairs the entries grant, scope `*` for All projects. */
export function entryPairs(entries: readonly PmAccessEntry[]): Set<string> {
  const out = new Set<string>();
  for (const entry of entries) {
    const scopes = entry.scope === "all" ? ["*"] : unique(entry.projectIds);
    for (const [resource, actions] of Object.entries(pmOnly(entry.permissions))) {
      for (const action of actions) for (const scope of scopes) out.add(`${resource}::${action}@${scope}`);
    }
  }
  return out;
}

export function diffPmAccess(before: readonly PmAccessEntry[], after: readonly PmAccessEntry[]) {
  const a = entryPairs(before);
  const b = entryPairs(after);
  return {
    added: [...b].filter((pair) => !a.has(pair)).sort(),
    removed: [...a].filter((pair) => !b.has(pair)).sort(),
  };
}
