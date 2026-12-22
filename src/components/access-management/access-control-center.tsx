'use client';

/**
 * The Access Control Center — the page shell, the Overview dashboard (§37) and the Users tab (§12).
 *
 * Ten tabs over one loaded directory (`useAccessDirectory`), so switching between Permission Matrix
 * and Audit History costs a render rather than five collection reads. The Assign Access tab is the
 * one everything else feeds into: the role library's "Assign", the template's "Apply to users" and a
 * user profile's "Add access" all hand their selection to it and switch to it.
 *
 * ── Who can open this ───────────────────────────────────────────────────────────────────────────
 *
 * `canOpenAccessManagement` accepts either the new `Settings.Access Management · View` permission or
 * the User Management + Role Management pair that existing administrators already hold. On the day
 * this ships nobody has the new permission — it did not exist when the roles were written — so
 * without the fallback the screen that grants it would itself be unreachable.
 */

import * as React from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  CalendarClock,
  Download,
  History,
  RefreshCw,
  ShieldCheck,
  ShieldMinus,
  ShieldPlus,
  UserPlus,
  Users,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  HrAccessDenied,
  HrDataList,
  HrEmptyState,
  HrLoader,
  type HrListColumn,
} from '@/components/hr/hr-ui';
import { useAuth } from '@/components/auth/AuthProvider';
import { useAuthorization } from '@/hooks/useAuthorization';
import { useAccessDirectory } from '@/hooks/useAccessDirectory';
import { useBackNavigation } from '@/hooks/use-back-navigation';
import { noteAddressChange } from '@/lib/navigation-history';
import { employeeFactsFor } from '@/lib/people-directory';
import { useToast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils';
import { exportRowsToExcel } from '@/lib/report-excel';
import {
  countPermissions,
  detectPrivilegedAccess,
  detectSodConflicts,
  formatGrantDate,
  registryPermissionCount,
} from '@/lib/access-control';
import {
  actorFromUser,
  canAssignAccess,
  canManageRoles,
  canOpenAccessManagement,
  canRevokeAccess,
  revokeAccess,
} from '@/lib/access-control-service';
import { AssignAccess } from './assign-access';
import { RemovalPreviewDialog } from './assignment-preview';
import { RemoveAccessDialog, type RemoveAccessSelection } from './remove-access';
import { RoleLibrary } from './role-library';
import { EffectiveAccessViewer } from './effective-access';
import { PermissionMatrixView } from './permission-matrix';
import { AuditHistory } from './audit-history';
import { TemplatesAndScopes } from './templates-and-scopes';
import { AccessReports, type ReportId } from './access-reports';
import { PermissionTree } from './permission-tree';
import { AccessOverview } from './access-overview';
import {
  EMPTY_USER_FILTER,
  UserFilterBar,
  filterUsers,
  type UserDirectoryContext,
  type UserFilterState,
} from './pickers';
import {
  ACCESS_SCROLL_FRAME_CLASS,
  AccessCard,
  AccessPageShell,
  RiskBadges,
  RoleBadge,
} from './access-ui';
import { PageHeader } from '@/components/shared/page-header';
import { StatusBadge } from '@/components/shared/status-badge';
import { TableCard } from '@/components/shared/table-card';

type TabId =
  | 'overview'
  | 'users'
  | 'roles'
  | 'permissions'
  | 'assign'
  | 'matrix'
  | 'effective'
  | 'templates'
  | 'reports'
  | 'audit';

/**
 * The ten sections, in strip order. One list feeds the desktop strip, the phone select and the
 * `?tab=` deep-link check, so the three cannot disagree about what exists.
 */
const TAB_ITEMS: Array<{ id: TabId; label: string }> = [
  { id: 'overview', label: 'Overview' },
  { id: 'users', label: 'Users' },
  { id: 'roles', label: 'Roles' },
  { id: 'permissions', label: 'Permissions' },
  { id: 'assign', label: 'Assign Access' },
  { id: 'matrix', label: 'Permission Matrix' },
  { id: 'effective', label: 'Effective Access' },
  { id: 'templates', label: 'Templates & Rules' },
  { id: 'reports', label: 'Reports' },
  { id: 'audit', label: 'Audit History' },
];

function isTabId(value: string | undefined): value is TabId {
  return TAB_ITEMS.some((item) => item.id === value);
}

type AccessControlCenterProps = {
  initialAssignTo?: string;
  initialAssignRole?: string;
  initialTab?: string;
};

/**
 * Writes the tab into the address (`?tab=users`), in place, so that coming back to this screen —
 * from a user's access profile, a role, a reload — reopens the tab that was open rather than
 * Overview. The one-off `assignTo` / `assignRole` handovers are dropped on the way: once read they
 * have done their job, and a reload must not hand the same selection over again.
 */
function keepTabInAddress(tab: TabId) {
  const url = new URL(window.location.href);
  url.searchParams.delete('assignTo');
  url.searchParams.delete('assignRole');
  if (tab === 'overview') url.searchParams.delete('tab');
  else url.searchParams.set('tab', tab);
  const next = `${url.pathname}${url.search}${url.hash}`;
  if (next === `${window.location.pathname}${window.location.search}${window.location.hash}`) return;
  window.history.replaceState(null, '', next);
  noteAddressChange();
}

export function AccessControlCenter({ initialAssignTo, initialAssignRole, initialTab }: AccessControlCenterProps) {
  const { user } = useAuth();
  const { can, isLoading: authLoading } = useAuthorization();
  const back = useBackNavigation('/settings');

  const allowed = useMemo(() => canOpenAccessManagement(can), [can]);
  const state = useAccessDirectory(!authLoading && allowed);

  const hasAssignmentHandoff = Boolean(initialAssignTo || initialAssignRole);
  const [tab, setTabState] = useState<TabId>(
    hasAssignmentHandoff ? 'assign' : isTabId(initialTab) ? initialTab : 'overview',
  );
  const setTab = useCallback((next: TabId) => {
    setTabState(next);
    keepTabInAddress(next);
  }, []);
  /**
   * What the Assign Access tab should open with.
   *
   * Bumping `key` remounts the workspace so it picks the seed up; without that a second handover
   * (assign role A, then role B) would leave the first selection in place, because the seed is an
   * initial value rather than a controlled one.
   */
  const [assignSeed, setAssignSeed] = useState<{
    key: number;
    userIds: string[];
    roleIds: string[];
    templateIds: string[];
  }>({
    key: 0,
    userIds: initialAssignTo ? [initialAssignTo] : [],
    roleIds: !initialAssignTo && initialAssignRole ? [initialAssignRole] : [],
    templateIds: [],
  });

  /** Same remount idiom for the two other tabs the Overview deep-links into. */
  const [reportSeed, setReportSeed] = useState<{ key: number; report?: ReportId }>({ key: 0 });
  const [effectiveSeed, setEffectiveSeed] = useState<{ key: number; userId?: string }>({ key: 0 });

  const actor = useMemo(() => actorFromUser(user), [user]);

  /**
   * Two deep links are passed in by the server page and used as initial state rather than kept in
   * sync — the tabs are a working surface after that, and re-seeding either on every render would
   * fight whatever the administrator has since selected.
   *
   *   `?assignTo=<userId>` opens Assign Access with that user already selected — used by the user
   *   profile's "Add access" button.
   *
   *   `?assignRole=<roleId>` opens Assign Access with that role already selected — used by the Role
   *   Builder (now its own page under `/roles/new` and `/roles/[roleId]`) after *creating* a role.
   *   The dialog it replaced handed a new role straight to the assignment step in-process; a separate
   *   page cannot call back into this component, so it says the same thing in the URL instead. Only on
   *   create: saving an existing role changes nothing about who holds it.
   *
   *   `?tab=<TabId>` opens any tab directly — used by the template editor (now its own page under
   *   `/templates/new` and `/templates/[templateId]`) to land back on Templates after Save or Cancel,
   *   rather than always returning to Overview. The tab is kept in the address from then on
   *   (`keepTabInAddress`), so coming back to this screen reopens the tab that was open.
   */
  useEffect(() => {
    if (hasAssignmentHandoff) keepTabInAddress('assign');
  }, [hasAssignmentHandoff]);

  /**
   * The browser's Back and Forward between two addresses of this screen (`?tab=users` behind
   * `?tab=assign`, after a new user was handed over) do not remount it, so the tab follows the
   * address here.
   */
  useEffect(() => {
    const followAddress = () => {
      const requestedTab = new URLSearchParams(window.location.search).get('tab') as TabId | null;
      setTabState(requestedTab && TAB_ITEMS.some((item) => item.id === requestedTab) ? requestedTab : 'overview');
    };
    window.addEventListener('popstate', followAddress);
    return () => window.removeEventListener('popstate', followAddress);
  }, []);

  /**
   * Keep the active tab in view on the strip. Ten tabs overflow anything narrower than ~950px, and
   * a deep link (or an Overview card) landing on Audit History used to leave the strip showing
   * Overview…Assign with the highlighted tab scrolled out of sight.
   */
  const tabStripRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const active = tabStripRef.current?.querySelector<HTMLElement>('[role="tab"][data-state="active"]');
    // `block: 'nearest'` matters more now that the page itself does not scroll: the strip is always
    // in view vertically, so this only ever scrolls the strip sideways.
    active?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [tab]);

  /** Hand a selection to the Assign Access tab and switch to it. */
  const openAssignWith = useCallback(
    (seed: { userIds?: string[]; roleIds?: string[]; templateIds?: string[] }) => {
      setAssignSeed((current) => ({
        key: current.key + 1,
        userIds: seed.userIds ?? [],
        roleIds: seed.roleIds ?? [],
        templateIds: seed.templateIds ?? [],
      }));
      setTab('assign');
    },
    [setTab],
  );

  /** Open the Reports tab on a specific report — the Overview's alerts land on the finding, not the default. */
  const openReportWith = useCallback((report: ReportId) => {
    setReportSeed((current) => ({ key: current.key + 1, report }));
    setTab('reports');
  }, [setTab]);

  /** Open Effective Access with a user already selected. */
  const openEffectiveWith = useCallback((userId: string) => {
    setEffectiveSeed((current) => ({ key: current.key + 1, userId }));
    setTab('effective');
  }, [setTab]);

  if (authLoading || (state.isLoading && !state.isRefreshing && allowed)) {
    return (
      <AccessPageShell>
        <HrLoader label="Loading users, roles and grants…" />
      </AccessPageShell>
    );
  }

  if (!allowed) {
    return (
      <AccessPageShell
        backHref={back.href}
        backLabel={back.label}
        onBackClick={back.onClick}
        aside={<h1 className="text-xl font-semibold text-slate-800">Access Management</h1>}
      >
        <HrAccessDenied what="access management" />
      </AccessPageShell>
    );
  }

  if (!actor) {
    return (
      <AccessPageShell backHref={back.href} backLabel={back.label} onBackClick={back.onClick}>
        <HrAccessDenied what="access management" />
      </AccessPageShell>
    );
  }

  const canAssign = canAssignAccess(can);
  const canRevoke = canRevokeAccess(can);
  const canRoles = canManageRoles(can);

  return (
    <AccessPageShell fill>
      {/* `shrink-0` on the two fixed rows: they are flex children of a height-bounded column, and
          without it the browser shrinks *them* to fit rather than scrolling the frame below. */}
      <div className="shrink-0">
      {/* The back arrow sits beside the title rather than on a row of its own above it: on a phone
          that row held nothing else, and this page does not scroll. */}
      <PageHeader
        className="mb-2 sm:mb-4"
        title="Access Control Center"
        backHref={back.href}
        backLabel={back.label}
        onBackClick={back.onClick}
        badge={
          // Reassurance for somebody arriving on this screen, not something they act on — and on a
          // phone it was a whole row of the little height there is. Desktop only.
          <Badge variant="success" className="hidden gap-1 sm:inline-flex">
            <ShieldCheck className="h-3 w-3" />
            Additive only — existing permissions are never replaced
          </Badge>
        }
        // The page does not scroll, so every row above the frame is a row taken off the list. On a
        // phone that budget is small enough that a two-line subtitle costs a whole role card, so
        // the subtitle is for wider screens only.
        description={
          <span className="hidden sm:inline">
            Users, roles, permissions, departments, designations, projects, reports and approval rights — from one screen.
          </span>
        }
        actions={
          <>
            <Button variant="outline" size="sm" onClick={() => void state.refresh()} disabled={state.isRefreshing}>
              <RefreshCw className={cn('mr-1.5 h-4 w-4', state.isRefreshing && 'animate-spin')} />
              {state.isRefreshing ? 'Refreshing…' : 'Refresh'}
            </Button>
            {canAssign && (
              <Button size="sm" onClick={() => openAssignWith({})}>
                <ShieldPlus className="mr-1.5 h-4 w-4" />
                Assign access
              </Button>
            )}
          </>
        }
      />

      {state.error && (
        <div className="mb-3 rounded-xl border border-destructive/30 bg-destructive/5 px-3 py-2.5 text-sm text-destructive">
          {state.error}
        </div>
      )}
      </div>

      {/* The tabs own the remaining height: the strip is fixed and the active tab's content is the
          only thing that scrolls. See `ACCESS_SCROLL_FRAME_CLASS`. */}
      <Tabs
        value={tab}
        onValueChange={(value) => setTab(value as TabId)}
        className="flex min-h-0 flex-1 flex-col"
      >
        <div className="shrink-0">
          {/* A select on a phone: ten tabs in a horizontal strip show three at a time and hide the
              rest behind a swipe nobody is told about, whereas a select names all ten in one row.
              The strip from `sm` up fills the page width — ten equal tabs (`flex-1`) — and still
              scrolls sideways (`min-w-max`) where a narrow window cannot fit them. Same idiom as
              `ModulePicker`. */}
          <div className="sm:hidden">
            <Select value={tab} onValueChange={(value) => setTab(value as TabId)}>
              <SelectTrigger aria-label="Section" className="bg-white/85 font-medium">
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="max-h-[70dvh]">
                {TAB_ITEMS.map((item) => (
                  <SelectItem key={item.id} value={item.id}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div ref={tabStripRef} className="hidden sm:block">
            <ScrollArea className="w-full pb-1" showHorizontalScrollbar>
              <TabsList className="flex h-auto w-full min-w-max sm:h-10">
                {TAB_ITEMS.map((item) => (
                  <TabsTrigger key={item.id} value={item.id} className="flex-1 text-xs">
                    {item.label}
                  </TabsTrigger>
                ))}
              </TabsList>
            </ScrollArea>
          </div>
        </div>

        <TabsContent value="overview" className={cn('mt-3', ACCESS_SCROLL_FRAME_CLASS)}>
          <AccessOverview
            state={state}
            onNavigate={setTab}
            onAssign={openAssignWith}
            onOpenReport={openReportWith}
            onInspect={openEffectiveWith}
          />
        </TabsContent>

        <TabsContent value="users" className={cn('mt-3', ACCESS_SCROLL_FRAME_CLASS)}>
          <UsersTab
            state={state}
            actor={actor}
            canAssign={canAssign}
            canRevoke={canRevoke}
            onAssign={openAssignWith}
          />
        </TabsContent>

        <TabsContent value="roles" className={cn('mt-3', ACCESS_SCROLL_FRAME_CLASS)}>
          <RoleLibrary
            state={state}
            actor={actor}
            canManage={canRoles}
            onAssignRole={(roleId) => openAssignWith({ roleIds: [roleId] })}
          />
        </TabsContent>

        <TabsContent value="permissions" className={cn('mt-3', ACCESS_SCROLL_FRAME_CLASS)}>
          <PermissionRegistryTab state={state} />
        </TabsContent>

        <TabsContent value="assign" className={cn('mt-3', ACCESS_SCROLL_FRAME_CLASS)}>
          <AssignAccess
            key={assignSeed.key}
            state={state}
            actor={actor}
            canAssign={canAssign}
            initialUserIds={assignSeed.userIds}
            initialRoleIds={assignSeed.roleIds}
            initialTemplateIds={assignSeed.templateIds}
          />
        </TabsContent>

        <TabsContent value="matrix" className={cn('mt-3', ACCESS_SCROLL_FRAME_CLASS)}>
          <PermissionMatrixView state={state} />
        </TabsContent>

        <TabsContent value="effective" className={cn('mt-3', ACCESS_SCROLL_FRAME_CLASS)}>
          <EffectiveAccessViewer key={effectiveSeed.key} state={state} initialUserId={effectiveSeed.userId} />
        </TabsContent>

        <TabsContent value="templates" className={cn('mt-3', ACCESS_SCROLL_FRAME_CLASS)}>
          <TemplatesAndScopes
            state={state}
            actor={actor}
            canManage={canRoles}
            onApplyTemplate={(templateId) => openAssignWith({ templateIds: [templateId] })}
          />
        </TabsContent>

        <TabsContent value="reports" className={cn('mt-3', ACCESS_SCROLL_FRAME_CLASS)}>
          <AccessReports key={reportSeed.key} state={state} initialReport={reportSeed.report} />
        </TabsContent>

        <TabsContent value="audit" className={cn('mt-3', ACCESS_SCROLL_FRAME_CLASS)}>
          <AuditHistory state={state} />
        </TabsContent>
      </Tabs>
    </AccessPageShell>
  );
}

/* ------------------------------------------------------------------------------------------------
 * Users tab (§12, §29)
 * ---------------------------------------------------------------------------------------------- */

/** The Users tab lists everybody by default — inactive accounts holding access are exactly what an
 * administrator reviewing this screen wants to see — so "all statuses" is its resting state. */
const USERS_TAB_FILTER: UserFilterState = { ...EMPTY_USER_FILTER, status: 'all' };

function UsersTab({
  state,
  actor,
  canAssign,
  canRevoke,
  onAssign,
}: {
  state: ReturnType<typeof useAccessDirectory>;
  actor: NonNullable<ReturnType<typeof actorFromUser>>;
  canAssign: boolean;
  canRevoke: boolean;
  onAssign: (seed: { userIds?: string[]; roleIds?: string[]; templateIds?: string[] }) => void;
}) {
  const { toast } = useToast();
  const { directory, accessByUser, departments, projects, designations, employees, employeeIndex } = state;
  const [filter, setFilter] = useState<UserFilterState>(USERS_TAB_FILTER);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [removeOpen, setRemoveOpen] = useState(false);
  const [removalSelection, setRemovalSelection] = useState<RemoveAccessSelection | null>(null);

  const context: UserDirectoryContext = useMemo(
    () => ({
      users: directory.users,
      roles: directory.roles,
      grants: directory.grants,
      accessByUser,
      departments,
      projects,
      designations,
      employees,
      employeeIndex,
    }),
    [directory, accessByUser, departments, projects, designations, employees, employeeIndex],
  );

  const filtered = useMemo(() => filterUsers(context, filter), [context, filter]);

  /**
   * Who a removal applies to: the ticked users, or everyone matching the filter if none are ticked.
   *
   * Same rule the assign button uses, so the two read consistently. Deliberately *not* "all users" —
   * a destructive default of the entire directory is the wrong shape of mistake to make easy.
   */
  const targets = useMemo(
    () => (selectedIds.length ? filtered.filter((user) => selectedIds.includes(user.id)) : filtered),
    [filtered, selectedIds],
  );

  /** A→Z by the User column (name, else email) — the directory's own order is just insertion order. */
  const rows = useMemo(
    () =>
      filtered
        .slice()
        .sort((a, b) =>
          (a.name || a.email || '').localeCompare(b.name || b.email || '', undefined, { sensitivity: 'base' }),
        )
        .map((user) => {
          const access = accessByUser[user.id];
          const grant = directory.grants[user.id];
          const employee = employeeFactsFor(user, employeeIndex);
          return { id: user.id, user, access, grant, employee };
        }),
    [filtered, accessByUser, directory.grants, employeeIndex],
  );

  /**
   * Everyone matching the filter — all of them, not the 250 the register shows — as a workbook.
   * The register's columns plus what an access review asks for next: the exact effective count,
   * the modules and projects reachable, and the risk findings spelled out rather than as badges.
   */
  const exportUsers = async () => {
    if (!rows.length) return;
    try {
      await exportRowsToExcel(
        'User access',
        rows.map(({ user, access, grant, employee }) => ({
          User: user.name || user.email || user.id,
          Email: user.email ?? '',
          'Employee ID': employee?.employeeId ?? '',
          Department: employee?.department ?? '',
          Designation: employee?.designation ?? '',
          Status: user.status ?? 'Active',
          'Base role': user.role ?? '',
          'Additional roles': (grant?.additionalRoles ?? []).map((assignment) => assignment.roleName).join(', '),
          'Temporary active': access?.temporaryActive.length ?? 0,
          Projects:
            (access?.projectIds ?? [])
              .map((id) => projects.find((project) => project.id === id)?.projectName ?? id)
              .join(', ') || 'All',
          'Effective permissions': countPermissions(access?.permissions),
          Modules: (access?.modules ?? []).join(', '),
          'High privilege': access ? detectPrivilegedAccess(access).map((finding) => finding.label).join('; ') : '',
          'SoD conflicts': access ? detectSodConflicts(access).map((conflict) => conflict.label).join('; ') : '',
        })),
        { filename: 'users.xlsx' },
      );
    } catch (error) {
      toast({
        title: 'Export failed',
        description: error instanceof Error ? error.message : 'Unexpected error.',
        variant: 'destructive',
      });
    }
  };

  const columns: Array<HrListColumn<(typeof rows)[number]>> = [
    {
      header: 'User',
      mobile: 'title',
      cell: (row) => (
        <Link href={`/settings/access-management/users/${row.id}`} className="font-medium text-slate-800 hover:underline">
          {row.user.name || row.user.email}
        </Link>
      ),
    },
    {
      header: 'Employee / contact',
      mobile: 'detail',
      cell: (row) => (
        <span className="text-xs text-muted-foreground">
          {[row.employee?.employeeId, row.user.email].filter(Boolean).join(' · ')}
        </span>
      ),
    },
    {
      header: 'Department · designation',
      className: 'hidden lg:table-cell',
      mobile: 'detail',
      cell: (row) => [row.employee?.department, row.employee?.designation].filter(Boolean).join(' · ') || '—',
    },
    {
      header: 'Roles',
      mobile: 'detail',
      cell: (row) => (
        <span className="flex flex-wrap gap-1">
          {row.user.role && <RoleBadge name={row.user.role} kind="base" />}
          {(row.grant?.additionalRoles ?? []).slice(0, 2).map((assignment) => (
            <RoleBadge key={assignment.roleId} name={assignment.roleName} kind="additional" />
          ))}
          {(row.grant?.additionalRoles?.length ?? 0) > 2 && (
            <Badge variant="neutral">+{(row.grant?.additionalRoles?.length ?? 0) - 2}</Badge>
          )}
          {/* Temporary grants in force — the same tone as a temporary RoleBadge. */}
          {(row.access?.temporaryActive.length ?? 0) > 0 && (
            <Badge variant="warning" className="gap-1">
              <CalendarClock className="h-3 w-3" />
              {row.access?.temporaryActive.length}
            </Badge>
          )}
        </span>
      ),
    },
    {
      header: 'Permissions',
      align: 'right',
      mobile: 'aside',
      cell: (row) => (
        <span className="text-sm font-medium text-slate-700">{countPermissions(row.access?.permissions)}</span>
      ),
    },
    {
      header: 'Risk',
      mobile: 'detail',
      cell: (row) =>
        row.access ? (
          <RiskBadges privileges={detectPrivilegedAccess(row.access)} conflicts={detectSodConflicts(row.access)} />
        ) : null,
    },
    {
      header: 'Status',
      mobile: 'aside',
      cell: (row) => (
        <StatusBadge status={row.user.status ?? 'Active'}>
          {row.user.status === 'Inactive' && row.user.deactivation?.until
            ? `Inactive until ${formatGrantDate(row.user.deactivation.until)}`
            : (row.user.status ?? 'Active')}
        </StatusBadge>
      ),
    },
    {
      header: 'Actions',
      align: 'right',
      mobile: 'footer',
      cell: (row) => (
        <Button asChild variant="outline" size="sm" className="h-7 text-xs max-sm:flex-1">
          <Link href={`/settings/access-management/users/${row.id}`}>Access profile</Link>
        </Button>
      ),
    },
  ];

  return (
    <div className="space-y-3">
      {/* The register frame: the filter sits in its toolbar and the "N of M users" count in its
          title, so the readout stays with the filter that produces it, and the list scrolls inside
          the card under a pinned header rather than taking the filter away with it. */}
      <TableCard
        title="Users"
        icon={Users}
        count={filtered.length}
        total={directory.users.length}
        noun="user"
        // Four labelled actions: an even 2 × 2 grid on a phone rather than three ragged rows, with
        // the bulk actions' labels shortened there to fit half the width. The count stays in them —
        // it is how many people the action reaches.
        actionsGrid
        actions={
          <>
            {selectedIds.length > 0 && (
              <Badge variant="neutral" className="col-span-2 justify-self-start sm:col-auto">
                {selectedIds.length} selected
              </Badge>
            )}
            <Button variant="outline" size="sm" disabled={!rows.length} onClick={() => void exportUsers()}>
              <Download className="mr-1.5 h-4 w-4" />
              Export ({rows.length})
            </Button>
            {canAssign && (
              // A link, not a dialog trigger: the form is its own page now, and it comes back here
              // with the new user preselected via `assignTo`.
              <Button asChild variant="outline" size="sm">
                <Link href="/settings/access-management/users/new?returnTo=%2Fsettings%2Faccess-management">
                  <UserPlus className="mr-1.5 h-4 w-4" />
                  Add user
                </Link>
              </Button>
            )}
            {/*
              Revocation sits beside assignment deliberately.

              Granting was bulk and prominent; removing was single-user and reachable only from a
              profile page — so a permission given to forty people could only be taken back forty
              times. An operation whose inverse is forty times harder to find is an operation
              administrators avoid, which is worse for access hygiene than the button being here.
            */}
            {canRevoke && (
              <Button
                variant="outline"
                size="sm"
                className="border-destructive/30 text-destructive hover:bg-destructive/5"
                disabled={!targets.length}
                onClick={() => setRemoveOpen(true)}
              >
                <ShieldMinus className="mr-1.5 h-4 w-4" />
                <span className="sm:hidden">Remove from {targets.length}</span>
                <span className="hidden sm:inline">Remove access from {targets.length}</span>
              </Button>
            )}
            {canAssign && (
              <Button
                size="sm"
                disabled={!filtered.length}
                onClick={() => onAssign({ userIds: filtered.map((user) => user.id) })}
              >
                <ShieldPlus className="mr-1.5 h-4 w-4" />
                <span className="sm:hidden">Assign to {filtered.length}</span>
                <span className="hidden sm:inline">Assign access to {filtered.length} filtered</span>
              </Button>
            )}
          </>
        }
        toolbar={
          <UserFilterBar
            filter={filter}
            onChange={setFilter}
            context={context}
            registry={state.registry}
            defaultFilter={USERS_TAB_FILTER}
          />
        }
        footer={
          rows.length > 250 ? (
            <>
              Showing the first 250 of {rows.length}. Narrow the filter to see the rest — bulk actions
              still apply to all {rows.length}.
            </>
          ) : undefined
        }
      >
        {rows.length === 0 ? (
          <div className="p-3">
            <HrEmptyState icon={Users} title="No users match these filters" description="Try widening the search." />
          </div>
        ) : (
          <div className="p-3 sm:p-0">
            <HrDataList
              rows={rows.slice(0, 250)}
              columns={columns}
              cardHref={(row) => `/settings/access-management/users/${row.id}`}
              frameless
            />
          </div>
        )}
      </TableCard>

      {/* Step 1: what to remove. */}
      <RemoveAccessDialog
        open={removeOpen}
        onOpenChange={setRemoveOpen}
        users={targets}
        grants={directory.grants}
        projectName={(id) => projects.find((project) => project.id === id)?.projectName ?? id}
        onContinue={setRemovalSelection}
      />

      {/* Step 2: what it costs, and the confirmation. The same dialog the profile uses. */}
      <RemovalPreviewDialog
        open={!!removalSelection}
        onOpenChange={(open) => !open && setRemovalSelection(null)}
        users={targets}
        roleIdsToRemove={removalSelection?.roleIds ?? []}
        projectIdsToRemove={removalSelection?.projectIds ?? []}
        directPermissionsToRemove={removalSelection?.directPermissions}
        roles={directory.roles}
        grants={directory.grants}
        scopeGrants={directory.scopeGrants}
        onConfirm={async (reason) => {
          if (!removalSelection) return;
          await revokeAccess({
            users: targets,
            request: {
              roleIds: removalSelection.roleIds,
              projectIds: removalSelection.projectIds,
              directPermissions: removalSelection.directPermissions,
            },
            directory,
            actor,
            reason,
            label: `Remove additional access from ${targets.length} user(s)`,
          });
          setRemovalSelection(null);
          await state.refresh();
          toast({
            title: 'Access removed',
            description: `${targets.length} user(s) updated. Base roles untouched, and anything another source still grants is retained.`,
          });
        }}
      />
    </div>
  );
}

/* ------------------------------------------------------------------------------------------------
 * Permissions registry tab (§32)
 * ---------------------------------------------------------------------------------------------- */

/**
 * The application's own resource registry, browsable.
 *
 * Read-only, and that is the point: the registry is derived from `permissionModules` in code, so a
 * module that adds a page gets it here on deploy with nothing to configure (§41). An editable copy
 * in the database would be a second source of truth that drifts from what the code actually
 * enforces — and a permission that appears in the UI but gates nothing is worse than one that is
 * missing.
 */
function PermissionRegistryTab({ state }: { state: ReturnType<typeof useAccessDirectory> }) {
  const { registry } = state;
  const [selection, setSelection] = useState<Record<string, string[]>>({});

  const moduleCount = useMemo(() => new Set(registry.map((node) => node.module)).size, [registry]);
  const total = useMemo(() => registryPermissionCount(registry), [registry]);

  return (
    <div className="space-y-3">
      <AccessCard>
        <CardHeader className="px-4 py-3">
          <CardTitle className="text-sm">Module, page &amp; action registry</CardTitle>
          <CardDescription className="text-xs">
            {moduleCount} modules · {registry.length} pages · {total} grantable permissions.
            {/* Background, not instructions: on a phone it was two of the card's opening lines. */}
            <span className="hidden sm:inline">
              {' '}
              Derived from the application itself, so a new module appears here as soon as it ships —
              there is nothing to register by hand.
            </span>
          </CardDescription>
        </CardHeader>
        <CardContent className="px-4 pb-4">
          <div className="mb-2.5 rounded-xl border border-sky-200 bg-sky-50/70 px-3 py-2 text-xs text-sky-900">
            <span className="hidden sm:inline">Browse and search the whole registry below. </span>
            Ticking boxes here is a scratchpad for working out a permission set — nothing is saved. Use <span className="font-semibold">Roles</span> to
            build a role or <span className="font-semibold">Assign Access</span> to grant permissions
            directly.
          </div>
          <PermissionTree
            registry={registry}
            value={selection}
            onChange={setSelection}
            heightClassName="sm:h-[28rem]"
          />
        </CardContent>
      </AccessCard>
    </div>
  );
}
