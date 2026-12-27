/** Written by scripts/server-monitoring-jobs.mjs from the scheduler script and the routes. Do not edit. */

export interface KnownJob {
  name: string;
  path: string;
  schedule: string;
}
/** closed: refuses a call without the secret. open: lets everybody in while CRON_SECRET is not set. none: never asks. */
export type Protection = 'closed' | 'open' | 'none';

export const KNOWN_JOBS: readonly KnownJob[] = [
  { name: 'greythr-sync', path: '/api/greythr/sync', schedule: '5 * * * *' },
  { name: 'workflow-escalations', path: '/api/workflow/check-escalations', schedule: '0 * * * *' },
  { name: 'recurring-payments', path: '/api/recurring-payments/generate', schedule: '*/15 * * * *' },
  { name: 'insurance-workflow', path: '/api/vehicle-management/insurance-workflow', schedule: '30 0 * * *' },
  { name: 'fixed-deposit-controls', path: '/api/fixed-deposit/daily-controls', schedule: '45 0 * * *' },
  { name: 'hr-sla', path: '/api/hr/sla', schedule: '0 1 * * *' },
  { name: 'bill-tracking-reminders', path: '/api/bill-tracking/reminders', schedule: '0 8 * * *' },
  { name: 'insurance-reminders', path: '/api/insurance/reminders', schedule: '30 8 * * *' },
  { name: 'mail-hub-worker', path: '/api/mail-hub/worker', schedule: '* * * * *' },
  { name: 'fleet-approvals', path: '/api/fleet/cron/approvals', schedule: '*/5 * * * *' },
  { name: 'fleet-idle', path: '/api/fleet/cron/idle', schedule: '*/15 * * * *' },
  { name: 'fleet-midnight', path: '/api/fleet/cron/midnight', schedule: '58 23 * * *' },
  { name: 'fleet-daily-summary', path: '/api/fleet/cron/daily-summary', schedule: '30 0 * * *' },
  { name: 'fleet-service-due', path: '/api/fleet/cron/service-due', schedule: '0 7 * * *' },
  { name: 'fleet-digest', path: '/api/fleet/cron/digest', schedule: '0 8 * * *' },
  { name: 'fleet-monthly-report', path: '/api/fleet/cron/monthly-report', schedule: '0 6 1 * *' },
  { name: 'hotel-escalate', path: '/api/hotel/cron/escalate', schedule: '*/15 * * * *' },
  { name: 'hotel-maintenance', path: '/api/hotel/cron/maintenance', schedule: '30 1 * * *' },
  { name: 'hotel-alerts', path: '/api/hotel/cron/alerts', schedule: '0 7 * * *' },
  { name: 'hotel-reminders', path: '/api/hotel/cron/reminders', schedule: '0 9 * * *' },
  { name: 'hotel-daily-summary', path: '/api/hotel/cron/daily-summary', schedule: '0 20 * * *' },
  { name: 'hotel-weekly-report', path: '/api/hotel/cron/weekly-report', schedule: '30 7 * * 1' },
  { name: 'hotel-monthly-report', path: '/api/hotel/cron/monthly-report', schedule: '0 6 1 * *' },
  { name: 'server-monitoring-hourly', path: '/api/server-monitoring/cron/hourly-summary', schedule: '10 * * * *' },
  { name: 'server-monitoring-daily', path: '/api/server-monitoring/cron/daily-summary', schedule: '40 0 * * *' },
  { name: 'server-monitoring-resources', path: '/api/server-monitoring/cron/resource-sync', schedule: '25 */6 * * *' },
  { name: 'server-monitoring-cleanup', path: '/api/server-monitoring/cron/cleanup', schedule: '30 2 * * *' },
  { name: 'server-monitoring-alerts', path: '/api/server-monitoring/cron/alerts', schedule: '*/5 * * * *' },
  { name: 'server-monitoring-reports', path: '/api/server-monitoring/cron/daily-report', schedule: '0 7 * * *' },
];
export const JOB_ROUTES: ReadonlyArray<{ path: string; protection: Protection }> = [
  { path: '/api/bill-tracking/reminders', protection: 'closed' },
  { path: '/api/e-approval/escalations', protection: 'open' },
  { path: '/api/fixed-deposit/daily-controls', protection: 'open' },
  { path: '/api/fleet/cron/[job]', protection: 'closed' },
  { path: '/api/greythr/sync', protection: 'open' },
  { path: '/api/hotel/cron/[job]', protection: 'closed' },
  { path: '/api/hr/sla', protection: 'open' },
  { path: '/api/insurance/reminders', protection: 'closed' },
  { path: '/api/mail-hub/worker', protection: 'closed' },
  { path: '/api/office-hub/cron', protection: 'closed' },
  { path: '/api/recurring-payments/generate', protection: 'open' },
  { path: '/api/reporting-copy/tick', protection: 'closed' },
  { path: '/api/server-monitoring/cron/[job]', protection: 'closed' },
  { path: '/api/vehicle-management/insurance-workflow', protection: 'open' },
  { path: '/api/windows-agent/cron', protection: 'closed' },
  { path: '/api/workflow/check-escalations', protection: 'open' },
];
