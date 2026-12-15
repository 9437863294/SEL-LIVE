/**
 * Who may see which activity in the Application Update Status module.
 *
 * The catalogue entry is "Application Update Status" in `permissions.ts`. Five reaches, which add
 * up — somebody with "View Department" and "View Module" sees both sets:
 *
 *   View Own         their own events
 *   View Department  events by people in their department (from the employee master)
 *   View Project     events tagged with a project they hold a grant on
 *   View Module      events in the modules they may open
 *   View All         everything
 *
 * plus "View Sensitive" (unmasked personal fields), "Deleted Records › View", "Activity › Export",
 * "Coverage › View" and "Settings › View/Edit".
 *
 * **Nobody loses anything on day one, and nobody gains a new reach.** Settings › Audit Logs › View
 * has always opened the whole `userLogs` collection in Settings, so it counts as "View All" here,
 * with export, deleted records and coverage — exactly what that page already shows. Every other
 * right is nobody's until an administrator ticks it.
 *
 * The same functions decide on the server (the only place data is filtered) and in the browser
 * (which only uses them to decide what to draw).
 */

import type { AuditEvent, SummaryCell } from './audit-types.ts';

export const AUDIT_MODULE = 'Application Update Status';

export const AUDIT_RESOURCES = {
  activity: `${AUDIT_MODULE}.Activity`,
  changeDetails: `${AUDIT_MODULE}.Change Details`,
  deleted: `${AUDIT_MODULE}.Deleted Records`,
  coverage: `${AUDIT_MODULE}.Coverage`,
  settings: `${AUDIT_MODULE}.Settings`,
} as const;

/** The pre-existing right that already opens the whole log in Settings › Audit Logs. */
export const LEGACY_AUDIT_RESOURCE = 'Settings.Audit Logs';

export interface AuditRights {
  all: boolean;
  own: boolean;
  department: boolean;
  project: boolean;
  modules: boolean;
  /** Holds at least one reach: the home tab and the module are shown. */
  any: boolean;
  viewSensitive: boolean;
  viewDeleted: boolean;
  export: boolean;
  coverage: boolean;
  settingsView: boolean;
  settingsEdit: boolean;
}

export type PermissionCheck = (action: string, resource: string) => boolean;

export function auditRightsFrom(can: PermissionCheck): AuditRights {
  const legacy = can('View', LEGACY_AUDIT_RESOURCE);
  const all = legacy || can('View All', AUDIT_RESOURCES.activity);
  const own = can('View Own', AUDIT_RESOURCES.activity);
  const department = can('View Department', AUDIT_RESOURCES.activity);
  const project = can('View Project', AUDIT_RESOURCES.activity);
  const modules = can('View Module', AUDIT_RESOURCES.activity);
  const any = all || own || department || project || modules;
  const settingsEdit = can('Edit', AUDIT_RESOURCES.settings);
  return {
    all,
    own,
    department,
    project,
    modules,
    any,
    viewSensitive: can('View Sensitive', AUDIT_RESOURCES.changeDetails),
    viewDeleted: any && (legacy || can('View', AUDIT_RESOURCES.deleted)),
    export: any && (legacy || can('Export', AUDIT_RESOURCES.activity)),
    coverage: legacy || can('View', AUDIT_RESOURCES.coverage),
    settingsView: settingsEdit || can('View', AUDIT_RESOURCES.settings),
    settingsEdit,
  };
}

/** The viewer as the filters need them. */
export interface AuditViewer {
  userId: string;
  rights: AuditRights;
  /** Whether the viewer may open a module (canonical name). Used for "View Module". */
  moduleAllowed: (moduleName: string) => boolean;
  /** People in the viewer's department, the viewer included. Used for "View Department". */
  departmentUserIds: ReadonlySet<string>;
  /** Projects the viewer holds a grant on. Used for "View Project". */
  projectIds: ReadonlySet<string>;
}

const visible = (viewer: AuditViewer, userId: string, module: string, projectId: string | null): boolean => {
  const r = viewer.rights;
  if (r.all) return true;
  if (r.own && userId === viewer.userId) return true;
  if (r.department && viewer.departmentUserIds.has(userId)) return true;
  if (r.project && projectId && viewer.projectIds.has(projectId)) return true;
  if (r.modules && viewer.moduleAllowed(module)) return true;
  return false;
};

export const eventVisible = (viewer: AuditViewer, event: Pick<AuditEvent, 'userId' | 'module' | 'projectId'>): boolean =>
  visible(viewer, event.userId, event.module, event.projectId);

export const cellVisible = (viewer: AuditViewer, cell: SummaryCell): boolean => visible(viewer, cell.u, cell.m, cell.j || null);

/**
 * When the viewer's whole reach is their own events, every query can be narrowed to them up front
 * rather than filtered after reading.
 */
export const onlyOwn = (rights: AuditRights): boolean =>
  rights.own && !rights.all && !rights.department && !rights.project && !rights.modules;

/** A short description of the viewer's reach, for the screens' (i) tips. */
export function describeReach(rights: AuditRights): string {
  if (rights.all) return 'all activity';
  const parts: string[] = [];
  if (rights.modules) parts.push('the modules you can open');
  if (rights.department) parts.push('your department');
  if (rights.project) parts.push('your projects');
  if (rights.own) parts.push('your own activity');
  return parts.length ? parts.join(', ') : 'nothing';
}
