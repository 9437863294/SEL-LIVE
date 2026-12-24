/**
 * Server side of Project Management › Settings › Access.
 *
 * The browser cannot be trusted with someone else's access, so both reading the register and
 * saving a change happen here, through the Admin SDK, after the caller is checked:
 *
 *   - **View** (app-wide) reads who has which Project Management rights, and from where;
 *   - **Manage** (app-wide) replaces one person's Project Management rights — never the
 *     caller's own, never the Access right itself, and never anything outside the module.
 *
 * The rules are in `project-management-access.ts`; this file reads, checks and writes. A save
 * lands where Access Management's own saves land (`accessGrants`, `accessAuditLogs`), and the
 * Firestore rules' copy of the person's permissions is refreshed straight after.
 */

import { getFirebaseAdminFirestore } from './firebase-admin';
import {
  AccessDeniedError,
  loadAccessConfig,
  requireAccess,
  type AccessRequestContext,
} from './access-control-server';
import {
  deactivationHasLapsed,
  normalizeUserAccessGrant,
  resolveEffectiveAccess,
  type PermissionMap,
  type UserAccessGrant,
} from './access-control';
import {
  PM_ACCESS_RESOURCE,
  applyPmAccessEntries,
  diffPmAccess,
  pmOnly,
  readPmAccessEntries,
  validatePmAccessEntries,
  type PmAccessEntry,
} from './project-management-access';
import { isPmResource } from './project-management-project-scope';
import { syncUserPermissions } from './access-permissions-server';

/** A Project Management right someone holds from somewhere this screen does not edit. */
export interface PmInheritedRight {
  resource: string;
  action: string;
  /** `projects` doc id when the right is for one project; absent for every project. */
  projectId?: string;
  /** "Role: Site Engineer", "Department: Civil", … */
  sources: string[];
}

export interface PmAccessPerson {
  userId: string;
  name: string;
  email: string;
  designation: string;
  department: string;
  status: string;
  /** What this screen manages: All projects and chosen-projects entries. */
  entries: PmAccessEntry[];
  /** Rights from roles, departments, temporary access and the rest — shown, not edited here. */
  inherited: PmInheritedRight[];
}

export interface PmAccessRegister {
  people: PmAccessPerson[];
  canManage: boolean;
  /** The caller, whose own access is not editable here. */
  selfId: string;
}

const text = (value: unknown) => (typeof value === 'string' ? value : '');

/** The caller may read the register: Access View or Manage, held app-wide. */
export function requirePmAccessView(context: AccessRequestContext): void {
  try {
    requireAccess(context, PM_ACCESS_RESOURCE, 'View');
  } catch {
    requireAccess(context, PM_ACCESS_RESOURCE, 'Manage');
  }
}

const sourceLabel = (kind: string, label: string) => {
  if (kind === 'Base Role' || kind === 'Additional Role') return `Role: ${label}`;
  if (kind === 'Temporary') return `Temporary: ${label}`;
  if (kind === 'Department' || kind === 'Designation') return `${kind}: ${label}`;
  return label ? `${kind}: ${label}` : kind;
};

/** Rights from anywhere but this screen's own direct and project entries. */
function inheritedRights(
  access: ReturnType<typeof resolveEffectiveAccess>,
  grant: UserAccessGrant,
): PmInheritedRight[] {
  const projectIds = new Set(access.projectIds);
  const managedProjects = new Set(
    grant.projectAccess.filter((entry) => Object.keys(pmOnly(entry.permissions)).length).map((entry) => entry.projectId),
  );
  const out: PmInheritedRight[] = [];
  for (const [key, sources] of Object.entries(access.sources)) {
    const [resourceKey, action] = key.split('::');
    if (!resourceKey || !action || !isPmResource(resourceKey) || resourceKey === PM_ACCESS_RESOURCE) continue;
    const lastDot = resourceKey.lastIndexOf('.');
    const tail = lastDot >= 0 ? resourceKey.slice(lastDot + 1) : '';
    const projectId = projectIds.has(tail) ? tail : undefined;
    const resource = projectId ? resourceKey.slice(0, lastDot) : resourceKey;
    const others = sources.filter((source) => {
      if (source.kind === 'Direct Permission') return false;
      // A project source is this screen's own when the project holds PM rights it set.
      if (source.kind === 'Project' && projectId && managedProjects.has(projectId) && source.refId === projectId) {
        return false;
      }
      return true;
    });
    if (!others.length) continue;
    out.push({
      resource,
      action,
      projectId,
      sources: [...new Set(others.map((source) => sourceLabel(source.kind, source.label)))],
    });
  }
  return out.sort((a, b) => `${a.resource}${a.action}`.localeCompare(`${b.resource}${b.action}`));
}

/** Everybody's Project Management access, for the register and the editor. */
export async function loadPmAccessRegister(context: AccessRequestContext): Promise<PmAccessRegister> {
  requirePmAccessView(context);
  const firestore = getFirebaseAdminFirestore();
  const [{ roles, scopeGrants }, usersSnapshot, grantsSnapshot] = await Promise.all([
    loadAccessConfig(),
    firestore.collection('users').get(),
    firestore.collection('accessGrants').get(),
  ]);
  const grants = new Map(grantsSnapshot.docs.map((entry) => [entry.id, entry.data() as Record<string, unknown>]));

  const people: PmAccessPerson[] = usersSnapshot.docs.map((userDoc) => {
    const data = userDoc.data() || {};
    const grant = normalizeUserAccessGrant(userDoc.id, grants.get(userDoc.id) ?? null);
    const lapsed = deactivationHasLapsed(data);
    const status = lapsed ? 'Active' : text(data.status) || 'Active';
    const access = resolveEffectiveAccess({
      user: { id: userDoc.id, name: text(data.name), email: text(data.email), role: text(data.role), status },
      roles,
      grant,
      scopeGrants,
    });
    return {
      userId: userDoc.id,
      name: text(data.name) || text(data.email) || userDoc.id,
      email: text(data.email),
      designation: text(data.designation),
      department: text(data.department) || text(data.departmentName),
      status,
      entries: readPmAccessEntries(grant),
      inherited: inheritedRights(access, grant),
    };
  });

  let canManage = true;
  try {
    requireAccess(context, PM_ACCESS_RESOURCE, 'Manage');
  } catch {
    canManage = false;
  }

  return {
    people: people.sort((a, b) => a.name.localeCompare(b.name)),
    canManage,
    selfId: context.userId,
  };
}

/** Firestore rejects `undefined` anywhere in a document, nested included. */
const stripUndefined = <T>(value: T): T => {
  if (Array.isArray(value)) return value.map(stripUndefined) as unknown as T;
  if (value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      if (item !== undefined) out[key] = stripUndefined(item);
    }
    return out as T;
  }
  return value;
};

const cleanEntries = (raw: unknown): PmAccessEntry[] => {
  if (!Array.isArray(raw)) throw new AccessDeniedError('entries must be a list.', 400);
  return raw.map((item, index) => {
    const entry = (item ?? {}) as Record<string, unknown>;
    const scope = entry.scope === 'all' ? 'all' : entry.scope === 'projects' ? 'projects' : null;
    if (!scope) throw new AccessDeniedError(`Entry ${index + 1} has no scope.`, 400);
    const projectIds = Array.isArray(entry.projectIds)
      ? [...new Set(entry.projectIds.filter((id): id is string => typeof id === 'string' && id.trim() !== '').map((id) => id.trim()))]
      : [];
    const permissions: PermissionMap = {};
    for (const [resource, actions] of Object.entries((entry.permissions ?? {}) as Record<string, unknown>)) {
      if (!Array.isArray(actions)) continue;
      const kept = actions.filter((action): action is string => typeof action === 'string' && action !== '');
      if (kept.length) permissions[resource] = kept;
    }
    return { id: `entry-${index + 1}`, scope, projectIds: scope === 'all' ? [] : projectIds, permissions };
  });
};

export interface SavePmAccessInput {
  userId: unknown;
  entries: unknown;
  reason?: unknown;
  /**
   * The entries the editor started from. When they are no longer what is stored, the save is
   * refused (409) instead of undoing somebody else's change. Left out, nothing is compared.
   */
  expected?: unknown;
}

export interface SavePmAccessResult {
  added: number;
  removed: number;
}

/** Replace one person's Project Management rights with `entries`. */
export async function savePmAccess(
  context: AccessRequestContext,
  input: SavePmAccessInput,
): Promise<SavePmAccessResult> {
  requireAccess(context, PM_ACCESS_RESOURCE, 'Manage');
  const userId = text(input.userId).trim();
  if (!userId) throw new AccessDeniedError('Choose a person.', 400);
  if (userId === context.userId) {
    throw new AccessDeniedError('You cannot change your own access. Ask another administrator.');
  }

  const entries = cleanEntries(input.entries);
  const errors = validatePmAccessEntries(entries);
  if (errors.length) throw new AccessDeniedError(errors.join(' '), 400);
  const expected = input.expected === undefined ? null : cleanEntries(input.expected);

  const firestore = getFirebaseAdminFirestore();
  const userSnapshot = await firestore.collection('users').doc(userId).get();
  if (!userSnapshot.exists) throw new AccessDeniedError('That person is not registered.', 404);
  const userData = userSnapshot.data() || {};

  // Names are written beside new project entries so Access Management shows them; read from the
  // company project list, which is also what proves each id is a real project.
  const projectIds = [...new Set(entries.flatMap((entry) => entry.projectIds))];
  const projectSnapshots = await Promise.all(projectIds.map((id) => firestore.collection('projects').doc(id).get()));
  const missing = projectIds.filter((_, index) => !projectSnapshots[index]!.exists);
  if (missing.length) throw new AccessDeniedError('One of the chosen projects no longer exists.', 400);
  const projectNames = Object.fromEntries(
    projectSnapshots.map((snapshot) => [snapshot.id, text(snapshot.data()?.projectName) || snapshot.id]),
  );

  const grantRef = firestore.collection('accessGrants').doc(userId);
  const now = new Date().toISOString();
  const outcome = await firestore.runTransaction(async (transaction) => {
    const grantSnapshot = await transaction.get(grantRef);
    const current = normalizeUserAccessGrant(
      userId,
      grantSnapshot.exists ? (grantSnapshot.data() as Record<string, unknown>) : null,
    );
    const before = readPmAccessEntries(current);
    if (expected) {
      const since = diffPmAccess(expected, before);
      if (since.added.length || since.removed.length) {
        throw new AccessDeniedError(
          "This person's access has been changed since you opened it. Nothing was saved: reload the page, then make your changes again.",
          409,
        );
      }
    }
    const diff = diffPmAccess(before, entries);
    if (diff.removed.length && !text(input.reason).trim()) {
      throw new AccessDeniedError('Say why access is being removed.', 400);
    }
    if (!diff.added.length && !diff.removed.length) return { diff, changed: false };

    const next = applyPmAccessEntries(current, entries, {
      actor: { userId: context.userId, userName: context.userName },
      now,
      projectNames,
    });
    transaction.set(
      grantRef,
      stripUndefined({
        userId,
        directPermissions: next.directPermissions,
        projectAccess: next.projectAccess,
        updatedBy: next.updatedBy,
        updatedByName: next.updatedByName,
        updatedAt: next.updatedAt,
        createdBy: next.createdBy,
        createdByName: next.createdByName,
        createdAt: next.createdAt,
      }),
      { merge: true },
    );
    return { diff, changed: true };
  });

  if (!outcome.changed) return { added: 0, removed: 0 };

  // One audit row, in Access Management's own log, so its history shows this change too.
  const targetName = text(userData.name) || text(userData.email) || userId;
  await firestore.collection('accessAuditLogs').doc().set(
    stripUndefined({
      targetUserId: userId,
      targetUserName: targetName,
      action: outcome.diff.removed.length && !outcome.diff.added.length ? 'Revoke Access' : 'Grant Access',
      roleNames: projectIds.map((id) => projectNames[id] ?? id),
      permissionsAdded: outcome.diff.added,
      permissionsRemoved: outcome.diff.removed,
      permissionsSkipped: [],
      sourceKind: 'Direct Permission',
      changedBy: context.userId,
      changedByName: context.userName,
      changedAt: now,
      reason: text(input.reason).trim() || 'Project Management › Settings › Access',
      organizationId: context.organizationId ?? null,
    }),
  );

  // The rules read their own copy of each person's permissions; refresh it now rather than at
  // the person's next sign-in. A failure here is repaired at that sign-in, so it is not fatal.
  await syncUserPermissions([userId]).catch((error) => {
    console.warn('[pm-access] Refreshing rules permissions failed', error);
  });

  return { added: outcome.diff.added.length, removed: outcome.diff.removed.length };
}
