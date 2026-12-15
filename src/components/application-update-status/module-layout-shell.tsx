'use client';

/**
 * The sidebar of Application Update Status (/application-update-status), on the app's
 * `ModuleShell`. It opens on a dashboard of figures and charts; the lists have pages of their own.
 *
 * Every entry, and every page, answers only to its own permission (`auditRightsFrom`,
 * `rightForPath`). A page the person may not open keeps the sidebar and says which permission it
 * needs. The server checks again on every request.
 */

import { useMemo, type ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import {
  AlertTriangle,
  Boxes,
  FileX2,
  History,
  LayoutDashboard,
  ScanSearch,
  Search,
  SlidersHorizontal,
  Users,
  Workflow,
} from 'lucide-react';

import { ModuleShell, type ModuleNavGroup, type ModuleNavTab } from '@/components/shared/module-shell';
import { rightForPath, type AuditRights } from '@/lib/audit/audit-permissions';

import { useAuditRights } from './hooks';
import { AUS_ROOT } from './ui';

/** The permission each page needs, in words, for the refusal message. */
const PAGE_PERMISSION: Partial<Record<keyof AuditRights, string>> = {
  dashboard: 'Dashboard › View',
  moduleList: 'Modules › View',
  users: 'Users › View',
  history: 'History › View',
  search: 'Data Search › View',
  viewDeleted: 'Deleted Records › View',
  failed: 'Failed Activities › View',
  coverage: 'Coverage › View',
  settingsView: 'Settings › View',
  any: 'one of the activity screens (Dashboard, Modules, Users, History, Data Search…)',
};

export default function ApplicationUpdateStatusShell({ children }: { children: ReactNode }) {
  const { rights, loading } = useAuditRights();
  const pathname = usePathname() ?? AUS_ROOT;
  const pageRight = rightForPath(pathname);

  const groups = useMemo<ModuleNavGroup[]>(
    () => [
      {
        id: 'overview',
        items: [{ id: 'dashboard', href: AUS_ROOT, label: 'Dashboard', icon: LayoutDashboard, tone: 'violet', match: 'exact', visible: rights.dashboard }],
      },
      {
        id: 'monitor',
        label: 'Monitor',
        items: [
          { id: 'modules', href: `${AUS_ROOT}/modules`, label: 'Modules', icon: Boxes, tone: 'blue', visible: rights.moduleList },
          { id: 'users', href: `${AUS_ROOT}/users`, label: 'Users', icon: Users, tone: 'teal', visible: rights.users },
          { id: 'history', href: `${AUS_ROOT}/history`, label: 'History', icon: History, tone: 'indigo', visible: rights.history },
          { id: 'search', href: `${AUS_ROOT}/search`, label: 'Find Data', icon: Search, tone: 'cyan', visible: rights.search },
        ],
      },
      {
        id: 'review',
        label: 'Review',
        items: [
          { id: 'deleted', href: `${AUS_ROOT}/deleted-records`, label: 'Deleted Records', icon: FileX2, tone: 'rose', visible: rights.viewDeleted },
          { id: 'failed', href: `${AUS_ROOT}/failed`, label: 'Failed Activities', icon: AlertTriangle, tone: 'orange', visible: rights.failed },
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

  const mobileTabs: ModuleNavTab[] = [
    ...(rights.dashboard ? [{ href: AUS_ROOT, label: 'Home', icon: LayoutDashboard, match: (path: string) => path === AUS_ROOT }] : []),
    ...(rights.moduleList ? [{ href: `${AUS_ROOT}/modules`, label: 'Modules', icon: Boxes }] : []),
    ...(rights.search ? [{ href: `${AUS_ROOT}/search`, label: 'Find', icon: Search }] : []),
    ...(rights.history ? [{ href: `${AUS_ROOT}/history`, label: 'History', icon: History }] : []),
  ];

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
        deniedMessage:
          'Application Update Status is open only to people given its permissions. An administrator grants them in Access Management, under "Application Update Status".',
        pageAllowed: Boolean(rights[pageRight]),
        pageDeniedMessage: `This page needs the Application Update Status permission ${PAGE_PERMISSION[pageRight] ?? ''}. Ask an administrator to grant it in Access Management.`,
      }}
    >
      {children}
    </ModuleShell>
  );
}
