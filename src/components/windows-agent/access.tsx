'use client';

import { useMemo, useState } from 'react';
import { KeyRound } from 'lucide-react';

import { HrAccessDenied, HrDataList, HrLoader, type HrListColumn } from '@/components/hr/hr-ui';
import { Figure, FigureStrip } from '@/components/server-monitoring/figures';
import { FilterBar, SearchInput } from '@/components/shared/filter-bar';
import { FormDialog } from '@/components/shared/form-dialog';
import { InfoTip } from '@/components/shared/info-tip';
import { StatusBadge } from '@/components/shared/status-badge';
import { TableCard } from '@/components/shared/table-card';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { canAssignDeviceUsers, canViewDevices, devicesAvailableToUser, type WindowsDevice } from '@/lib/windows-agent';
import { fetchDevices, fetchUserDeviceAccess, setUserDeviceAccess } from '@/lib/windows-agent-service';
import { cn } from '@/lib/utils';
import { useWindowsAgent, useWindowsAgentAction, useWindowsAgentQuery } from './hooks';
import { AgentHeader, EmptyRows, LoadFailed, Notice, Value } from './ui';

/**
 * Computer access, seen from the person's side.
 *
 * The device page answers "who may use this PC". This answers "which PCs may this person use",
 * which is the question an administrator actually asks when somebody joins, changes team or
 * leaves — and it is not the same question viewed from the other end. A device-side list can
 * make a machine personal; only a user-side list can confine a person, because every PC they are
 * not named on is still shared.
 *
 * ── The number in the "Computers" column is derived, not stored ────────────────────────────────
 *
 * It is `devicesAvailableToUser` over the live fleet, so it changes when somebody makes an
 * unrelated machine personal — which is exactly when a stored count would silently go stale and
 * somebody would trust it.
 */

const inService = (device: WindowsDevice) => device.status === 'ACTIVE' || device.status === 'MAINTENANCE';
const NO_DEPARTMENT = 'none';

interface PersonAccess {
  id: string;
  code: string | null;
  name: string;
  designation: string | null;
  department: string | null;
  restricted: boolean;
  allowedDeviceIds: string[];
  reason: string | null;
  available: string[];
}

export function ComputerAccessPage() {
  const { viewer, directory, loading } = useWindowsAgent();
  const [search, setSearch] = useState('');
  const [department, setDepartment] = useState('all');
  const [access, setAccess] = useState('all');
  const [editingId, setEditingId] = useState<string | null>(null);

  const allowed = canViewDevices(viewer);
  const canEdit = canAssignDeviceUsers(viewer);

  const data = useWindowsAgentQuery(
    'Loading computer access',
    async () => {
      const [devices, restrictions] = await Promise.all([fetchDevices(), fetchUserDeviceAccess()]);
      return { devices, restrictions };
    },
    [],
    { enabled: allowed && !loading },
  );

  const fleet = useMemo(() => (data.data?.devices ?? []).filter(inService), [data.data]);

  /** Everybody, before any filter: the open editor reads its person from here. */
  const people = useMemo<PersonAccess[]>(() => {
    const restrictions = new Map((data.data?.restrictions ?? []).map((entry) => [entry.id, entry]));
    return directory.map((person) => {
      const restriction = restrictions.get(person.id) ?? null;
      const allowedDeviceIds = restriction?.allowedDeviceIds ?? [];
      return {
        id: person.id,
        code: person.employeeNo ?? null,
        name: person.name,
        designation: person.designation ?? null,
        department: person.departmentName ?? person.department ?? null,
        restricted: allowedDeviceIds.length > 0,
        allowedDeviceIds,
        reason: restriction?.reason ?? null,
        available: devicesAvailableToUser(fleet, restriction, person.id).map((device) => device.deviceName),
      };
    });
  }, [data.data, directory, fleet]);

  const departments = useMemo(() => [...new Set(people.map((person) => person.department).filter((name): name is string => Boolean(name)))].sort((left, right) => left.localeCompare(right)), [people]);

  const rows = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return people.filter(
      (person) =>
        (access === 'all' || person.restricted === (access === 'restricted')) &&
        (department === 'all' || (person.department ?? NO_DEPARTMENT) === department) &&
        (!needle || [person.code, person.name, person.designation, person.department, person.reason].some((text) => (text ?? '').toLowerCase().includes(needle))),
    );
  }, [people, search, department, access]);

  if (loading) return <HrLoader label="Loading computer access" />;
  if (!allowed) return <HrAccessDenied what="computer access" />;

  const restricted = people.filter((person) => person.restricted);
  const lockedOut = restricted.filter((person) => person.available.length === 0);
  const personal = fleet.filter((device) => (device.assignedUserIds ?? []).length > 0).length;
  const editing = editingId ? people.find((person) => person.id === editingId) ?? null : null;

  const columns: HrListColumn<PersonAccess>[] = [
    { header: 'Code', className: 'w-24', mobile: 'detail', cell: (row) => <Value className="font-mono text-xs">{row.code}</Value> },
    { header: 'Name', mobile: 'title', cell: (row) => <span className="font-medium">{row.name}</span> },
    { header: 'Designation', className: 'hidden md:table-cell', mobile: 'detail', cell: (row) => <Value>{row.designation}</Value> },
    { header: 'Department', className: 'hidden lg:table-cell', mobile: 'detail', cell: (row) => <Value>{row.department}</Value> },
    {
      header: 'Access',
      mobile: 'aside',
      cell: (row) => (
        <StatusBadge status={row.restricted ? 'Restricted' : 'Any computer'} tone={row.restricted ? 'warning' : 'success'}>
          {row.restricted ? 'Restricted' : 'Any computer'}
        </StatusBadge>
      ),
    },
    {
      header: 'Computers',
      align: 'right',
      mobile: 'detail',
      cell: (row) => (
        <span className={cn('whitespace-nowrap tabular-nums', row.available.length === 0 && fleet.length > 0 && 'font-semibold text-red-700')} title={row.available.slice(0, 20).join('\n') || 'None'}>
          {row.available.length} of {fleet.length}
        </span>
      ),
    },
    {
      header: 'Reason',
      className: 'hidden xl:table-cell max-w-[20rem]',
      mobile: 'detail',
      cell: (row) => (
        <span className="block truncate text-muted-foreground" title={row.reason ?? undefined}>
          {row.reason || '—'}
        </span>
      ),
    },
    ...(canEdit
      ? [
          {
            header: 'Actions',
            align: 'right' as const,
            mobile: 'footer' as const,
            cell: (row: PersonAccess) => (
              <Button size="sm" variant="outline" className="h-8" onClick={() => setEditingId(row.id)}>
                {row.restricted ? 'Change' : 'Restrict'}
              </Button>
            ),
          },
        ]
      : []),
  ];

  return (
    <div className="space-y-5">
      <AgentHeader
        title="Computer access"
        icon={KeyRound}
        badge={
          <InfoTip label="How access is decided">
            <p>Two lists decide a sign-in, and both have to allow it.</p>
            <p className="mt-2">
              <strong>This page</strong> says which computers a person may use. Nothing ticked means any.
            </p>
            <p className="mt-2">
              <strong>The computer’s own page</strong> says who may use it. Nobody named means it is shared.
            </p>
            <p className="mt-2">Until something is set, everybody can sign in on every computer.</p>
          </InfoTip>
        }
      />

      {data.error ? <LoadFailed error={data.error} onRetry={data.refresh} /> : null}

      {data.data ? (
        <>
          <FigureStrip label="Computer access" columns={4}>
            <Figure label="People" value={people.length} detail="With an active account" />
            <Figure label="Restricted" value={restricted.length} detail="Named computers only" />
            <Figure label="Computers in service" value={fleet.length} detail="Active or in maintenance" />
            <Figure label="Personal computers" value={personal} detail="Only the people named on them" />
          </FigureStrip>

          {lockedOut.length > 0 ? (
            <Notice title={`${lockedOut.length} ${lockedOut.length === 1 ? 'person cannot' : 'people cannot'} sign in anywhere`}>
              {lockedOut
                .slice(0, 5)
                .map((person) => person.name)
                .join(', ')}
              {lockedOut.length > 5 ? ` and ${lockedOut.length - 5} more` : ''}. Each is limited to computers that are out of service or kept for somebody else.
            </Notice>
          ) : null}
        </>
      ) : null}

      {data.error && !data.data ? null : (
        <TableCard
          title="People"
          count={data.data ? rows.length : undefined}
          total={data.data ? people.length : undefined}
          toolbar={
            <FilterBar
              search={{ value: search, onChange: setSearch, placeholder: 'Search code, name or designation' }}
              activeCount={(department === 'all' ? 0 : 1) + (access === 'all' ? 0 : 1)}
              onClear={() => {
                setSearch('');
                setDepartment('all');
                setAccess('all');
              }}
            >
              <Select value={access} onValueChange={setAccess}>
                <SelectTrigger aria-label="Access" className="text-left">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Restricted or not</SelectItem>
                  <SelectItem value="restricted">Restricted only</SelectItem>
                  <SelectItem value="any">Any computer</SelectItem>
                </SelectContent>
              </Select>
              <Select value={department} onValueChange={setDepartment}>
                <SelectTrigger aria-label="Department" className="text-left [&>span]:truncate">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All departments</SelectItem>
                  {departments.map((name) => (
                    <SelectItem key={name} value={name}>
                      {name}
                    </SelectItem>
                  ))}
                  <SelectItem value={NO_DEPARTMENT}>No department</SelectItem>
                </SelectContent>
              </Select>
            </FilterBar>
          }
        >
          {data.loading ? (
            <HrLoader />
          ) : (
            <HrDataList
              rows={rows}
              columns={columns}
              dense
              frameless
              empty={
                access === 'restricted' && restricted.length === 0 ? (
                  <EmptyRows title="Nobody is restricted">Everybody can sign in on any computer that is not kept for somebody else.</EmptyRows>
                ) : (
                  <EmptyRows title={people.length === 0 ? 'No people found' : 'Nobody matches these filters'} />
                )
              }
            />
          )}
        </TableCard>
      )}

      {editing ? (
        <AccessEditor
          key={editing.id}
          person={editing}
          devices={data.data?.devices ?? []}
          onClose={() => setEditingId(null)}
          onSaved={() => {
            setEditingId(null);
            data.refresh();
          }}
        />
      ) : null}
    </div>
  );
}

const OUT_OF_SERVICE: Partial<Record<WindowsDevice['status'], string>> = {
  PENDING: 'waiting for approval',
  BLOCKED: 'blocked',
  DISABLED: 'switched off in the register',
  RETIRED: 'retired',
};

function AccessEditor({ person, devices, onClose, onSaved }: { person: PersonAccess; devices: WindowsDevice[]; onClose: () => void; onSaved: () => void }) {
  const { actor } = useWindowsAgent();
  const { run, pending } = useWindowsAgentAction();
  const [selected, setSelected] = useState<string[]>(person.allowedDeviceIds);
  const [reason, setReason] = useState(person.reason ?? '');
  const [filter, setFilter] = useState('');

  const byId = useMemo(() => new Map(devices.map((device) => [device.id, device])), [devices]);

  /** What is ticked comes first and stays while a search runs, in service or not. */
  const listed = useMemo(() => {
    const needle = filter.trim().toLowerCase();
    const byName = (left: { name: string }, right: { name: string }) => left.name.localeCompare(right.name);
    const chosen = selected.map((id) => ({ id, name: byId.get(id)?.deviceName ?? 'A computer no longer in the register', device: byId.get(id) ?? null })).sort(byName);
    const rest = devices
      .filter((device) => inService(device) && !selected.includes(device.id))
      .filter((device) => !needle || [device.deviceName, device.departmentName, device.assignedLocation, device.facts?.hostname].some((text) => (text ?? '').toLowerCase().includes(needle)))
      .map((device) => ({ id: device.id, name: device.deviceName, device: device as WindowsDevice | null }))
      .sort(byName);
    return [...chosen, ...rest];
  }, [devices, byId, selected, filter]);

  const restricting = selected.length > 0;
  const usable = selected.filter((id) => {
    const device = byId.get(id);
    return device && inService(device) && ((device.assignedUserIds ?? []).length === 0 || device.assignedUserIds.includes(person.id));
  }).length;
  const changed = selected.length !== person.allowedDeviceIds.length || selected.some((id) => !person.allowedDeviceIds.includes(id)) || reason.trim() !== (person.reason ?? '');

  return (
    <FormDialog
      open
      size="xl"
      onOpenChange={(open) => !open && onClose()}
      title={`Computer access of ${person.name}`}
      description="Tick the computers this person may sign in on. With none ticked, they may use any."
      submitLabel={restricting ? `Allow only ${selected.length === 1 ? 'this one' : `these ${selected.length}`}` : 'Allow any computer'}
      submitting={pending}
      submitDisabled={!changed || (restricting && !reason.trim())}
      onSubmit={async () => {
        const ok = await run(restricting ? `${person.name} is limited to ${selected.length} ${selected.length === 1 ? 'computer' : 'computers'}` : `${person.name} can use any computer`, () =>
          setUserDeviceAccess(actor, person, selected, reason.trim() || null),
        );
        if (ok) onSaved();
      }}
    >
      {restricting && usable === 0 ? (
        <Notice tone="red" title={`${person.name} could not sign in anywhere`}>
          Every computer ticked is out of service or kept for other people.
        </Notice>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <SearchInput value={filter} onChange={setFilter} placeholder="Search computers" className="min-w-[12rem] flex-1 sm:max-w-sm" />
        <span className="text-xs text-muted-foreground">{restricting ? `${selected.length} ticked` : 'None ticked: any computer'}</span>
        {restricting ? (
          <Button type="button" variant="ghost" size="sm" onClick={() => setSelected([])}>
            Untick all
          </Button>
        ) : null}
      </div>

      <div className="max-h-[22rem] divide-y overflow-y-auto overscroll-contain rounded-md border">
        {listed.length === 0 ? (
          <EmptyRows title={filter ? 'No computer matches that' : 'No computers in service'} />
        ) : (
          listed.map(({ id, name, device }) => {
            const keptForOthers = device !== null && (device.assignedUserIds ?? []).length > 0 && !device.assignedUserIds.includes(person.id);
            const out = device === null ? 'It was removed from the register.' : inService(device) ? null : `It is ${OUT_OF_SERVICE[device.status] ?? 'out of service'}, so nobody can sign in on it now.`;
            return (
              <label key={id} className={cn('flex cursor-pointer items-start gap-2.5 px-3 py-2 hover:bg-muted/60', selected.includes(id) && 'bg-primary/5')}>
                <Checkbox
                  className="mt-0.5"
                  checked={selected.includes(id)}
                  onCheckedChange={(value) => setSelected((current) => (value === true ? [...current, id] : current.filter((entry) => entry !== id)))}
                />
                <span className="min-w-0 flex-1 text-sm">
                  <span className="block break-words font-medium">{name}</span>
                  {device ? (
                    <span className="block break-words text-xs text-muted-foreground">{[device.departmentName, device.assignedLocation, device.facts?.hostname].filter(Boolean).join(' · ') || 'No department'}</span>
                  ) : null}
                  {out ? <span className="mt-0.5 block text-xs text-amber-800">{out}</span> : null}
                  {keptForOthers ? (
                    // Both lists must allow a sign-in, so a tick here alone would change nothing.
                    <span className="mt-0.5 block text-xs text-amber-800">It is kept for other people. Add {person.name} on that computer’s page too.</span>
                  ) : null}
                </span>
              </label>
            );
          })
        )}
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="wa-access-reason">{restricting ? 'Reason (required)' : 'Reason'}</Label>
        <Textarea id="wa-access-reason" value={reason} onChange={(event) => setReason(event.target.value)} rows={2} maxLength={500} placeholder="Contractor, site office only" />
        <p className="text-xs text-muted-foreground">Kept in the audit log.</p>
      </div>
    </FormDialog>
  );
}
