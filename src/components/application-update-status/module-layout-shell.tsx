'use client';

/**
 * The sidebar of Application Update Status (/application-update-status), on the app's
 * `ModuleShell`. It opens on a dashboard of figures and charts; the lists have pages of their own.
 * Who sees which entry follows `auditRightsFrom` — the server checks again on every request.
 */

import { useMemo, type ReactNode } from 'react';
import {
  AlertTriangle,
  Boxes,
  FileX2,
  History,
  LayoutDashboard,
  ScanSearch,
  SlidersHorizontal,
  Users,
  Workflow,
} from 'lucide-react';

import { ModuleShell, type ModuleNavGroup, type ModuleNavTab } from '@/components/shared/module-shell';

import { useAuditRights } from './hooks';
import { AUS_ROOT } from './ui';

export default function ApplicationUpdateStatusShell({ children }: { children: ReactNode }) {
  const { rights, loading } = useAuditRights();

  const groups = useMemo<ModuleNavGroup[]>(
    () => [
      {
        id: 'overview',
        items: [{ id: 'dashboard', href: AUS_ROOT, label: 'Dashboard', icon: LayoutDashboard, tone: 'violet', match: 'exact', visible: rights.any }],
      },
      {
        id: 'monitor',
        label: 'Monitor',
        items: [
          { id: 'modules', href: `${AUS_ROOT}/modules`, label: 'Modules', icon: Boxes, tone: 'blue', visible: rights.any },
          { id: 'users', href: `${AUS_ROOT}/users`, label: 'Users', icon: Users, tone: 'teal', visible: rights.any },
          { id: 'history', href: `${AUS_ROOT}/history`, label: 'History', icon: History, tone: 'indigo', visible: rights.any },
        ],
      },
      {
        id: 'review',
        label: 'Review',
        items: [
          { id: 'deleted', href: `${AUS_ROOT}/deleted-records`, label: 'Deleted Records', icon: FileX2, tone: 'rose', visible: rights.viewDeleted },
          { id: 'failed', href: `${AUS_ROOT}/failed`, label: 'Failed Activities', icon: AlertTriangle, tone: 'orange', visible: rights.any },
        ],
      },
      {
        id: 'admin',
        label: 'Administration',
        items: [
          { id: 'coverage', href: `${AUS_ROOT}/coverage`, label: 'Audit Coverage', icon: ScanSearch, tone: 'slate', visible: rights.coverage },
          { id: 'settings', href: `${AUS_ROOT}/settings`, label: 'Settings', icon: SlidersHorizontal, tone: 'slate', visible: rights.settingsView },
        ],
      },
    ],
    [rights],
  );

  const mobileTabs: ModuleNavTab[] = rights.any
    ? [
        { href: AUS_ROOT, label: 'Home', icon: LayoutDashboard, match: (path) => path === AUS_ROOT },
        { href: `${AUS_ROOT}/modules`, label: 'Modules', icon: Boxes },
        { href: `${AUS_ROOT}/history`, label: 'History', icon: History },
        { href: `${AUS_ROOT}/users`, label: 'Users', icon: Users },
      ]
    : [];

  return (
    <ModuleShell
      title="Application Update Status"
      subtitle="Audit Trail"
      icon={Workflow}
      groups={groups}
      mobileTabs={mobileTabs}
      gate={{
        loading,
        allowed: rights.any || rights.coverage || rights.settingsView,
        deniedMessage: 'You need an Application Update Status permission (or Settings › Audit Logs › View) to open this module.',
      }}
    >
      {children}
    </ModuleShell>
  );
}
