/**
 * Who may open which screen of Application Update Status, and whose activity they see there.
 *
 * Every screen answers only to its own permission (catalogue entry "Application Update Status" in
 * `permissions.ts`). Nobody holds any of them until an administrator ticks them in Access
 * Management; no other permission — Settings › Audit Logs included — opens this module.
 *
 *   Screens            Dashboard › View        the home page tab and the module's dashboard
 *                      Modules › View          module tiles and each module's tabs
 *                      Users › View            people and each person's page
 *                      History › View, Export  the activity list, and downloading it
 *                      Data Search › View      finding a record or a value
 *                      Deleted Records › View  deletions (and what was recorded about them)
 *                      Failed Activities › View
 *                      Coverage › View         how much of the app reaches the audit trail
 *                      Settings › View, Edit
 *
 *   Whose activity     Activity › View Own        the viewer's own
 *   (these add up)              View Department the viewer's department
 *                               View Project    projects they hold a grant on
 *                               View Module     the modules they may open
 *                               View All        everyone's
 *
 *   Change Details › View Sensitive   personal fields unmasked
 *
 * A screen with no "Activity" reach opens but shows nothing; the screens say so.
 *
 * The same functions decide on the server (the only place data is filtered) and in the browser
 * (which only uses them to decide what to draw).
 */

import type { AuditEvent, SummaryCell } from './audit-types.ts';

export const AUDIT_MODULE = 'Application Update Status';

export const AUDIT_RESOURCES = {
  dashboard: `${AUDIT_MODULE}.Dashboard`,
  modules: `${AUDIT_MODULE}.Modules`,
  users: `${AUDIT_MODULE}.Users`,
  history: `${AUDIT_MODULE}.History`,
  search: `${AUDIT_MODULE}.Data Search`,
  deleted: `${AUDIT_MODULE}.Deleted Records`,
  failed: `${AUDIT_MODULE}.Failed Activities`,
  coverage: `${AUDIT_MODULE}.Coverage`,
  settings: `${AUDIT_MODULE}.Settings`,
  activity: `${AUDIT_MODULE}.Activity`,
  changeDetails: `${AUDIT_MODULE}.Change Details`,
} as const;

export interface AuditRights {
  /* whose activity */
  all: boolean;
  own: boolean;
  department: boolean;
  project: boolean;
  /** "View Module": activity in the modules the viewer may open. */
  modules: boolean;
  /** Holds at least one of the five reaches above. */
  hasReach: boolean;
  /* which screens */
  dashboard: boolean;
  moduleList: boolean;
  users: boolean;
  history: boolean;
  search: boolean;
  viewDeleted: boolean;
  failed: boolean;
  coverage: boolean;
  settingsView: boolean;
  settingsEdit: boolean;
  /** Opens at least one activity screen (dashboard to failed); record and activity details follow. */
  any: boolean;
  export: boolean;
  viewSensitive: boolean;
}

export type PermissionCheck = (action: string, resource: string) => boolean;

export function auditRightsFrom(can: PermissionCheck): AuditRights {
  const all = can('View All', AUDIT_RESOURCES.activity);
  const own = can('View Own', AUDIT_RESOURCES.activity);
  const department = can('View Department', AUDIT_RESOURCES.activity);
  const project = can('View Project', AUDIT_RESOURCES.activity);
  const modules = can('View Module', AUDIT_RESOURCES.activity);

  const dashboard = can('View', AUDIT_RESOURCES.dashboard);
  const moduleList = can('View', AUDIT_RESOURCES.modules);
  const users = can('View', AUDIT_RESOURCES.users);
  const history = can('View', AUDIT_RESOURCES.history);
  const search = can('View', AUDIT_RESOURCES.search);
  const viewDeleted = can('View', AUDIT_RESOURCES.deleted);
  const failed = can('View', AUDIT_RESOURCES.failed);
  const settingsEdit = can('Edit', AUDIT_RESOURCES.settings);

  return {
    all,
    own,
    department,
    project,
    modules,
    hasReach: all || own || department || project || modules,
    dashboard,
    moduleList,
    users,
    history,
    search,
    viewDeleted,
    failed,
    coverage: can('View', AUDIT_RESOURCES.coverage),
    settingsView: settingsEdit || can('View', AUDIT_RESOURCES.settings),
    settingsEdit,
    any: dashboard || moduleList || users || history || search || viewDeleted || failed,
    export: history && can('Export', AUDIT_RESOURCES.history),
    viewSensitive: can('View Sensitive', AUDIT_RESOURCES.changeDetails),
  };
}

/** The screen a path of the module belongs to, and the right that opens it. */
export function rightForPath(path: string): keyof AuditRights {
  const rest = path.replace(/^\/application-update-status/, '').replace(/\/+$/, '');
  const first = rest.split('/')[1] ?? '';
  switch (first) {
    case '':
      return 'dashboard';
    case 'modules':
      if (/^\/modules\/[^/]+\/deleted-records/.test(rest)) return 'viewDeleted';
      if (/^\/modules\/[^/]+\/failed/.test(rest)) return 'failed';
      return 'moduleList';
    case 'users':
      return 'users';
    case 'history':
      return 'history';
    case 'search':
      return 'search';
    case 'deleted-records':
      return 'viewDeleted';
    case 'failed':
      return 'failed';
    case 'coverage':
      return 'coverage';
    case 'settings':
      return 'settingsView';
    // Record and activity details are where every list leads: any activity screen opens them.
    default:
      return 'any';
  }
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
  if (rights.all) return 'everyone’s activity';
  const parts: string[] = [];
  if (rights.modules) parts.push('activity in the modules you can open');
  if (rights.department) parts.push('your department’s activity');
  if (rights.project) parts.push('your projects’ activity');
  if (rights.own) parts.push('your own activity');
  return parts.length ? parts.join(', ') : 'no activity';
}
