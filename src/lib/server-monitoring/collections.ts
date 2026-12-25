/**
 * The module's collections. Only the server reads or writes them: each is in `serverOnly()` of
 * firestore.rules, and in `EXCLUDED_COLLECTIONS` of ../reporting-copy.ts.
 */
export const MONITORING_COLLECTIONS = {
  hourly: 'serverMonitoringHourly',
  daily: 'serverMonitoringDaily',
  checkpoints: 'serverMonitoringCheckpoints',
  resources: 'serverMonitoringResources',
  settings: 'serverMonitoringSettings',
  /** The app itself, by service, part and hour or day. */
  appHourly: 'serverMonitoringAppHourly',
  appDaily: 'serverMonitoringAppDaily',
  errors: 'serverMonitoringErrors',
  searches: 'serverMonitoringSearches',
  alerts: 'serverMonitoringAlerts',
  incidents: 'serverMonitoringIncidents',
  security: 'serverMonitoringSecurity',
  /** Copies of what Google was asked for: schedules, deployments, backups, cost by month; and reports sent. */
  copies: 'serverMonitoringCopies',
  preferences: 'serverMonitoringPreferences',
} as const;
