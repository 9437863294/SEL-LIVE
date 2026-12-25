/**
 * Who may open which screen of Server Monitoring.
 *
 * Every screen answers only to its own permission (catalogue entry "Server Monitoring" in
 * `../permissions.ts`). Nobody holds any of them until an administrator ticks them in Access
 * Management. The server decides with these same functions on every request; the browser uses them
 * only to decide what to draw.
 *
 * Screens arrive in phases, and a permission is registered with the screen it opens.
 */

export const MONITORING_MODULE = 'Server Monitoring';
export const MONITORING_ROOT = '/server-monitoring';

export const MONITORING_RESOURCES = {
  dashboard: `${MONITORING_MODULE}.Dashboard`,
  infrastructure: `${MONITORING_MODULE}.Infrastructure`,
  peakLoad: `${MONITORING_MODULE}.Load & Peak Times`,
  network: `${MONITORING_MODULE}.Network`,
  performance: `${MONITORING_MODULE}.Pages & APIs`,
  pageSpeed: `${MONITORING_MODULE}.Page Speed`,
  modules: `${MONITORING_MODULE}.Module Analytics`,
  sessions: `${MONITORING_MODULE}.User Sessions`,
  integrations: `${MONITORING_MODULE}.External Integrations`,
  errors: `${MONITORING_MODULE}.Errors`,
  logs: `${MONITORING_MODULE}.Logs`,
  traces: `${MONITORING_MODULE}.Traces`,
  database: `${MONITORING_MODULE}.Database Usage`,
  jobs: `${MONITORING_MODULE}.Scheduled Jobs`,
  deployments: `${MONITORING_MODULE}.Deployments`,
  uptime: `${MONITORING_MODULE}.Uptime & SLA`,
  billing: `${MONITORING_MODULE}.Cloud Billing`,
  security: `${MONITORING_MODULE}.Security & Audit`,
  alerts: `${MONITORING_MODULE}.Alerts`,
  incidents: `${MONITORING_MODULE}.Incidents`,
  insights: `${MONITORING_MODULE}.System Insights`,
  capacity: `${MONITORING_MODULE}.Capacity Planning`,
  reports: `${MONITORING_MODULE}.Reports`,
  settings: `${MONITORING_MODULE}.Settings`,
} as const;

export interface MonitoringRights {
  dashboard: boolean;
  infrastructure: boolean;
  peakLoad: boolean;
  network: boolean;
  performance: boolean;
  pageSpeed: boolean;
  modules: boolean;
  sessions: boolean;
  integrations: boolean;
  errors: boolean;
  /** Status, assignee and notes. */
  errorsManage: boolean;
  logs: boolean;
  logsExport: boolean;
  traces: boolean;
  database: boolean;
  jobs: boolean;
  deployments: boolean;
  uptime: boolean;
  billing: boolean;
  security: boolean;
  insights: boolean;
  capacity: boolean;
  reports: boolean;
  reportsExport: boolean;
  alerts: boolean;
  /** Take an alert on. */
  alertsAcknowledge: boolean;
  /** Rules, recipients, channels and maintenance. */
  alertsManage: boolean;
  incidents: boolean;
  incidentsManage: boolean;
  /** Has a screen on which a person is chosen: looks people up by name. */
  choosePeople: boolean;
  /** IP addresses and who somebody is. Opens no screen by itself. */
  sensitive: boolean;
  settingsView: boolean;
  settingsManage: boolean;
  /** Opens at least one screen. */
  any: boolean;
}

export type MonitoringRight = keyof MonitoringRights;
export type PermissionCheck = (action: string, resource: string) => boolean;

export function monitoringRightsFrom(can: PermissionCheck): MonitoringRights {
  const dashboard = can('View', MONITORING_RESOURCES.dashboard);
  const infrastructure = can('View', MONITORING_RESOURCES.infrastructure);
  const peakLoad = can('View', MONITORING_RESOURCES.peakLoad);
  const network = can('View', MONITORING_RESOURCES.network);
  const view = (name: keyof typeof MONITORING_RESOURCES) => can('View', MONITORING_RESOURCES[name]);
  const app = { performance: view('performance'), pageSpeed: view('pageSpeed'), modules: view('modules'), sessions: view('sessions'), integrations: view('integrations'), logs: view('logs'), traces: view('traces'), database: view('database'), jobs: view('jobs'), deployments: view('deployments'), uptime: view('uptime'), billing: view('billing'), security: view('security'), insights: view('insights'), capacity: view('capacity'), reports: view('reports') };
  const alertsManage = can('Manage', MONITORING_RESOURCES.alerts);
  const alertsAcknowledge = alertsManage || can('Acknowledge', MONITORING_RESOURCES.alerts);
  const alerts = alertsAcknowledge || view('alerts');
  const incidentsManage = can('Manage', MONITORING_RESOURCES.incidents);
  const incidents = incidentsManage || view('incidents');
  const errorsManage = can('Manage', MONITORING_RESOURCES.errors);
  const errors = errorsManage || view('errors');
  const settingsManage = can('Manage', MONITORING_RESOURCES.settings);
  const settingsView = settingsManage || can('View', MONITORING_RESOURCES.settings);
  return {
    dashboard,
    infrastructure,
    peakLoad,
    network,
    ...app,
    errors,
    errorsManage,
    alerts,
    alertsAcknowledge,
    alertsManage,
    incidents,
    incidentsManage,
    reportsExport: app.reports && can('Export', MONITORING_RESOURCES.reports),
    logsExport: app.logs && can('Export', MONITORING_RESOURCES.logs),
    choosePeople: errorsManage || alertsAcknowledge || incidentsManage || settingsManage,
    sensitive: can('View Sensitive', MONITORING_MODULE),
    settingsView,
    settingsManage,
    any: dashboard || infrastructure || peakLoad || network || settingsView || errors || alerts || incidents || Object.values(app).some(Boolean),
  };
}

/** What a refusal names, per right. */
export const RIGHT_NAMES: Record<MonitoringRight, string> = {
  dashboard: 'Dashboard › View',
  infrastructure: 'Infrastructure › View',
  peakLoad: 'Load & Peak Times › View',
  network: 'Network › View',
  performance: 'Pages & APIs › View',
  pageSpeed: 'Page Speed › View',
  modules: 'Module Analytics › View',
  sessions: 'User Sessions › View',
  integrations: 'External Integrations › View',
  errors: 'Errors › View',
  errorsManage: 'Errors › Manage',
  logs: 'Logs › View',
  logsExport: 'Logs › Export',
  traces: 'Traces › View',
  database: 'Database Usage › View',
  jobs: 'Scheduled Jobs › View',
  deployments: 'Deployments › View',
  uptime: 'Uptime & SLA › View',
  billing: 'Cloud Billing › View',
  security: 'Security & Audit › View',
  alerts: 'Alerts › View',
  incidents: 'Incidents › View',
  insights: 'System Insights › View',
  capacity: 'Capacity Planning › View',
  reports: 'Reports › View',
  reportsExport: 'Reports › Export',
  alertsAcknowledge: 'Alerts › Acknowledge',
  alertsManage: 'Alerts › Manage',
  incidentsManage: 'Incidents › Manage',
  sensitive: 'View Sensitive',
  choosePeople: 'a right to manage something',
  settingsView: 'Settings › View',
  settingsManage: 'Settings › Manage',
  any: 'one of the Server Monitoring screens',
};

/** The right that opens a path of the module; null for a path that is no screen of it. */
export function rightForPath(path: string): MonitoringRight | null {
  const rest = path.startsWith(MONITORING_ROOT) ? path.slice(MONITORING_ROOT.length) : path;
  switch (rest.split('/')[1] ?? '') {
    case '':
      return 'dashboard';
    case 'infrastructure':
      return 'infrastructure';
    case 'peak-load':
      return 'peakLoad';
    case 'network':
      return 'network';
    case 'performance':
      return 'performance';
    case 'page-speed':
      return 'pageSpeed';
    case 'modules':
      return 'modules';
    case 'sessions':
      return 'sessions';
    case 'integrations':
      return 'integrations';
    case 'errors':
      return 'errors';
    case 'logs':
      return 'logs';
    case 'traces':
      return 'traces';
    case 'database':
      return 'database';
    case 'jobs':
      return 'jobs';
    case 'deployments':
      return 'deployments';
    case 'uptime':
      return 'uptime';
    case 'billing':
      return 'billing';
    case 'security':
      return 'security';
    case 'alerts':
      return rest.split('/')[2] === 'rules' ? 'alertsManage' : 'alerts';
    case 'incidents':
      return 'incidents';
    case 'insights':
      return 'insights';
    case 'capacity':
      return 'capacity';
    case 'reports':
      return rest.split('/')[2] === 'print' ? 'reportsExport' : 'reports';
    case 'noc':
      return 'dashboard';
    case 'settings':
      return 'settingsView';
    default:
      return null;
  }
}
