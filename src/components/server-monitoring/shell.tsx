'use client';

/**
 * The sidebar of Server Monitoring (/server-monitoring), on the app's `ModuleShell`. Every entry and
 * every page answers only to its own permission; a page the person may not open keeps the sidebar and
 * says which permission it needs. The server checks again on every request.
 */

import { useMemo, type ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import { Blocks, Bug, Gauge, LayoutDashboard, Network, Plug, Route, ScrollText, Server, SlidersHorizontal, Timer, Users, Waypoints } from 'lucide-react';

import { ModuleShell, type ModuleNavGroup, type ModuleNavTab } from '@/components/shared/module-shell';
import { MONITORING_MODULE, MONITORING_ROOT, RIGHT_NAMES, rightForPath } from '@/lib/server-monitoring/permissions';

import { useMonitoringRights } from './api';

export default function ServerMonitoringShell({ children }: { children: ReactNode }) {
  const { rights, loading } = useMonitoringRights();
  const pageRight = rightForPath(usePathname() ?? MONITORING_ROOT);

  const groups = useMemo<ModuleNavGroup[]>(
    () => [
      { id: 'overview', items: [{ id: 'dashboard', href: MONITORING_ROOT, label: 'Dashboard', icon: LayoutDashboard, tone: 'violet', match: 'exact', visible: rights.dashboard }] },
      {
        id: 'servers',
        label: 'Servers',
        items: [
          { id: 'infrastructure', href: `${MONITORING_ROOT}/infrastructure`, label: 'Infrastructure', icon: Server, tone: 'blue', visible: rights.infrastructure },
          { id: 'peak-load', href: `${MONITORING_ROOT}/peak-load`, label: 'Load & Peak Times', icon: Gauge, tone: 'orange', visible: rights.peakLoad },
          { id: 'network', href: `${MONITORING_ROOT}/network`, label: 'Network', icon: Network, tone: 'teal', visible: rights.network },
        ],
      },
      {
        id: 'app',
        label: 'Application',
        items: [
          { id: 'performance', href: `${MONITORING_ROOT}/performance`, label: 'Pages & APIs', icon: Route, tone: 'violet', visible: rights.performance },
          { id: 'page-speed', href: `${MONITORING_ROOT}/page-speed`, label: 'Page Speed', icon: Timer, tone: 'green', visible: rights.pageSpeed },
          { id: 'modules', href: `${MONITORING_ROOT}/modules`, label: 'Module Analytics', icon: Blocks, tone: 'blue', visible: rights.modules },
          { id: 'sessions', href: `${MONITORING_ROOT}/sessions`, label: 'User Sessions', icon: Users, tone: 'teal', visible: rights.sessions },
          { id: 'integrations', href: `${MONITORING_ROOT}/integrations`, label: 'External Integrations', icon: Plug, tone: 'orange', visible: rights.integrations },
        ],
      },
      {
        id: 'investigate',
        label: 'Investigate',
        items: [
          { id: 'errors', href: `${MONITORING_ROOT}/errors`, label: 'Errors', icon: Bug, tone: 'rose', visible: rights.errors },
          { id: 'logs', href: `${MONITORING_ROOT}/logs`, label: 'Logs', icon: ScrollText, tone: 'slate', visible: rights.logs },
          { id: 'traces', href: `${MONITORING_ROOT}/traces`, label: 'Traces', icon: Waypoints, tone: 'violet', visible: rights.traces },
        ],
      },
      { id: 'admin', label: 'Administration', items: [{ id: 'settings', href: `${MONITORING_ROOT}/settings`, label: 'Settings', icon: SlidersHorizontal, tone: 'slate', visible: rights.settingsView }] },
    ],
    [rights],
  );
  const mobileTabs: ModuleNavTab[] = [
    ...(rights.dashboard ? [{ href: MONITORING_ROOT, label: 'Home', icon: LayoutDashboard, match: (path: string) => path === MONITORING_ROOT }] : []),
    ...(rights.infrastructure ? [{ href: `${MONITORING_ROOT}/infrastructure`, label: 'Servers', icon: Server }] : []),
    ...(rights.peakLoad ? [{ href: `${MONITORING_ROOT}/peak-load`, label: 'Load', icon: Gauge }] : []),
    ...(rights.network ? [{ href: `${MONITORING_ROOT}/network`, label: 'Network', icon: Network }] : []),
    ...(rights.errors ? [{ href: `${MONITORING_ROOT}/errors`, label: 'Errors', icon: Bug }] : []),
  ];

  return (
    <ModuleShell
      title={MONITORING_MODULE}
      subtitle="Google Cloud"
      icon={Server}
      groups={groups}
      mobileTabs={mobileTabs}
      gate={{
        loading,
        allowed: rights.any,
        deniedMessage: `${MONITORING_MODULE} is open only to people given its permissions. An administrator grants them in Access Management, under "${MONITORING_MODULE}".`,
        pageAllowed: pageRight === null || rights[pageRight],
        pageDeniedMessage: `This page needs the ${MONITORING_MODULE} permission ${pageRight ? RIGHT_NAMES[pageRight] : ''}. Ask an administrator to grant it in Access Management.`,
      }}
    >
      {children}
    </ModuleShell>
  );
}
