'use client';

import { History } from 'lucide-react';
import { ModuleAuditLog, type AuditLogEntry } from '@/components/shared/module-audit-log';
import { useAuthorization } from '@/hooks/useAuthorization';
import { ACTIVITY_MODULES } from '@/lib/activity-modules';
import { RpSettingsPage } from './settings/settings-frame';

/**
 * Where an audit row's record opens. The module's actions name what they touched ("Archive Master",
 * "Update Vendor", "Workflow: Approve"), and `recordId` is that record's id; settings-level rows
 * (approval rules, categories, budgets, workflow, automation runs) have no page of their own.
 */
function recordHrefFor(log: AuditLogEntry): string | null {
  const id = log.recordId;
  if (!id) return null;
  const action = log.action || '';
  if (/Master/.test(action)) return `/recurring-payments/masters/${encodeURIComponent(id)}`;
  if (/Vendor/.test(action)) return `/recurring-payments/vendors/${encodeURIComponent(id)}`;
  if (/Rule|Category|Budget|Settings|Workflow$|Automation/.test(action)) return null;
  return `/recurring-payments/payments/${encodeURIComponent(id)}`;
}

/**
 * The module's own view of the app-wide audit trail (`userLogs`), the same rows Settings › Audit
 * Logs shows, narrowed to Recurring Payments — so a module administrator can review it without
 * the system-wide Audit Logs permission.
 */
export default function RecurringPaymentsAuditLogPage() {
  const { can } = useAuthorization();
  // Settings › Audit Logs already sees every module's trail, so it sees this one too.
  const isGlobalAuditor = can('View', 'Settings.Audit Logs');
  const canView = isGlobalAuditor || can('View', 'Recurring Payments.Settings');
  const canExport = isGlobalAuditor || can('Edit', 'Recurring Payments.Settings');
  return (
    <RpSettingsPage title="Audit log" icon={History} allowed={canView}>
      <ModuleAuditLog module={ACTIVITY_MODULES.RECURRING_PAYMENTS} recordHref={recordHrefFor} canExport={canExport} />
    </RpSettingsPage>
  );
}
