import 'server-only';

/**
 * Who is asking, and what they may see — for the Application Update Status routes.
 *
 * The people directory joins the user master (`users`) with the employee master (greytHR roster,
 * then the `employees` mirror, through `people-directory`'s rules), so a person's row can show
 * their employee id, designation and department, and so "View Department" knows who sits where.
 * Read whole, kept for five minutes per server instance: both collections are small and change
 * rarely, and a dashboard makes several requests.
 */

import type { DocumentData } from 'firebase-admin/firestore';

import { canAccessModule, hasPermission } from '@/lib/access-control';
import type { AccessRequestContext } from '@/lib/access-control-server';
import { getFirebaseAdminFirestore } from '@/lib/firebase-admin';
import { buildEmployeeFactsIndex, employeeFactsFor, type EmployeeFacts } from '@/lib/people-directory';
import { permissionModules } from '@/lib/permissions';

import { auditRightsFrom, type AuditViewer } from '../audit-permissions';
import { MASKED, maskSensitiveValues } from '../audit-redact';
import { auditModuleFor, buildAuditModules, type AuditModuleDef } from '../audit-registry';
import type { AuditEvent } from '../audit-types';

/* ── the module registry ─────────────────────────────────────────────────────────────────────── */

let registry: AuditModuleDef[] | null = null;

/** Every registered module, built once per server instance from the code's own lists. */
export function auditModules(): AuditModuleDef[] {
  registry ??= buildAuditModules(Object.keys(permissionModules));
  return registry;
}

/* ── the people directory ────────────────────────────────────────────────────────────────────── */

export interface DirectoryPerson {
  userId: string;
  name: string | null;
  email: string | null;
  employeeId: string | null;
  designation: string | null;
  department: string | null;
  active: boolean;
}

export interface Directory {
  people: Map<string, DirectoryPerson>;
  /** Department name, lowercased → user ids. */
  byDepartment: Map<string, Set<string>>;
  departments: string[];
}

const DIRECTORY_TTL_MS = 5 * 60_000;
let directoryCache: { at: number; value: Promise<Directory> } | null = null;

const str = (value: unknown): string | null => {
  if (value === null || value === undefined) return null;
  const s = String(value).trim();
  return s || null;
};

const departmentKey = (name: string) => name.trim().toLowerCase();

const factsOf = (docs: Array<{ id: string; data: () => DocumentData }>): EmployeeFacts[] =>
  docs.map((doc) => {
    const d = doc.data();
    return {
      id: doc.id,
      employeeId: str(d.employeeId) ?? undefined,
      employeeNo: str(d.employeeNo) ?? undefined,
      email: str(d.email) ?? undefined,
      department: str(d.department) ?? undefined,
      designation: str(d.designation) ?? undefined,
      status: str(d.status) ?? undefined,
    };
  });

async function readDirectory(): Promise<Directory> {
  const db = getFirebaseAdminFirestore();
  const employeeFields = ['employeeId', 'employeeNo', 'email', 'department', 'designation', 'status'];
  const [users, roster, mirror] = await Promise.all([
    db.collection('users').select('name', 'email', 'employeeId', 'employeeNo', 'status').get(),
    db.collection('greythrCurrentRoster').select(...employeeFields).get().catch(() => null),
    db.collection('employees').select(...employeeFields).get().catch(() => null),
  ]);
  const index = buildEmployeeFactsIndex(factsOf(roster?.docs ?? []), factsOf(mirror?.docs ?? []));

  const people = new Map<string, DirectoryPerson>();
  const byDepartment = new Map<string, Set<string>>();
  const departmentNames = new Map<string, string>();
  for (const doc of users.docs) {
    const d = doc.data();
    const facts = employeeFactsFor({ email: str(d.email), employeeId: str(d.employeeId), employeeNo: str(d.employeeNo) }, index);
    const department = str(facts?.department);
    people.set(doc.id, {
      userId: doc.id,
      name: str(d.name),
      email: str(d.email),
      employeeId: str(d.employeeNo) ?? str(facts?.employeeNo) ?? str(d.employeeId),
      designation: str(facts?.designation),
      department,
      active: d.status !== 'Inactive',
    });
    if (department) {
      const key = departmentKey(department);
      if (!byDepartment.has(key)) byDepartment.set(key, new Set());
      byDepartment.get(key)!.add(doc.id);
      if (!departmentNames.has(key)) departmentNames.set(key, department);
    }
  }
  return { people, byDepartment, departments: [...departmentNames.values()].sort((a, b) => a.localeCompare(b)) };
}

export function loadDirectory(): Promise<Directory> {
  const now = Date.now();
  if (directoryCache && now - directoryCache.at < DIRECTORY_TTL_MS) return directoryCache.value;
  const value = readDirectory();
  directoryCache = { at: now, value };
  value.catch(() => {
    if (directoryCache?.value === value) directoryCache = null;
  });
  return value;
}

/** The people in a department, by name; empty for an unknown one. */
export function departmentMembers(directory: Directory, department: string | null | undefined): Set<string> {
  if (!department) return new Set();
  return new Set(directory.byDepartment.get(departmentKey(department)) ?? []);
}

/* ── the viewer ──────────────────────────────────────────────────────────────────────────────── */

export interface AuditViewerContext extends AuditViewer {
  userName: string;
  /** Ids the viewer's own events may be filed under: the users document id and the auth uid. */
  ownIds: ReadonlySet<string>;
  department: string | null;
}

/** The caller's reach, resolved from their effective permissions and the directory. */
export async function auditViewerFor(context: AccessRequestContext): Promise<AuditViewerContext> {
  const rights = auditRightsFrom((action, resource) => hasPermission(context.access, resource, action));
  const modules = auditModules();
  const allowedByModule = new Map<string, boolean>();
  const moduleAllowed = (name: string): boolean => {
    let allowed = allowedByModule.get(name);
    if (allowed === undefined) {
      allowed = canAccessModule(context.access, auditModuleFor(name, modules).permissionModule);
      allowedByModule.set(name, allowed);
    }
    return allowed;
  };

  const ownIds = new Set([context.userId, context.authUid].filter((id): id is string => Boolean(id)));
  let department: string | null = null;
  let departmentUserIds: Set<string> = new Set(ownIds);
  if (rights.department && !rights.all) {
    const directory = await loadDirectory().catch(() => null);
    department = directory?.people.get(context.userId)?.department ?? null;
    if (directory && department) departmentMembers(directory, department).forEach((id) => departmentUserIds.add(id));
  }

  return {
    userId: context.userId,
    userName: context.userName,
    // "Own" covers rows filed under the auth uid too (older accounts found by email): see
    // `visibleToViewer`, which the routes use instead of the plain `eventVisible`.
    ownIds,
    rights,
    moduleAllowed,
    departmentUserIds,
    projectIds: new Set(context.projectIds),
    department,
  };
}

/** `eventVisible`, with "own" matching either of the viewer's ids. */
export function visibleToViewer(viewer: AuditViewerContext, event: Pick<AuditEvent, 'userId' | 'module' | 'projectId'>): boolean {
  const r = viewer.rights;
  if (r.all) return true;
  if (r.own && viewer.ownIds.has(event.userId)) return true;
  if (r.department && viewer.departmentUserIds.has(event.userId)) return true;
  if (r.project && event.projectId && viewer.projectIds.has(event.projectId)) return true;
  if (r.modules && viewer.moduleAllowed(event.module)) return true;
  return false;
}

/* ── what leaves the server ──────────────────────────────────────────────────────────────────── */

const maskIp = (ip: string | null): string | null => {
  if (!ip) return null;
  if (ip.includes('.')) return ip.split('.').slice(0, 2).concat(['x', 'x']).join('.');
  if (ip.includes(':')) return `${ip.split(':').slice(0, 2).join(':')}:…`;
  return MASKED;
};

/**
 * An event as this viewer may see it: personal fields masked without "View Sensitive", and the IP
 * address and session shown in full only to somebody who may see all activity.
 */
export function presentEvent(event: AuditEvent, viewer: AuditViewerContext, sensitiveFields: readonly string[]): AuditEvent {
  let out = event;
  if (!viewer.rights.viewSensitive && sensitiveFields.length) {
    out = { ...out, details: maskSensitiveValues(out.details, sensitiveFields), changes: maskSensitiveValues(out.changes, sensitiveFields) };
  }
  if (!viewer.rights.all) out = { ...out, ipAddress: maskIp(out.ipAddress), sessionId: null };
  return out;
}

/** An event for a list: no details or change values, which only the detail view loads. */
export function listRow(event: AuditEvent): AuditEvent {
  return { ...event, details: {}, changes: {} };
}
