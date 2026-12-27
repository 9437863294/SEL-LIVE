'use client';

/** The register of every computer running the agent (§34). One computer's own page is device-detail.tsx. */

import { useMemo, useState } from 'react';
import { Download, HardDrive, KeyRound } from 'lucide-react';

import { HrAccessDenied, HrDataList, HrLoader, type HrListColumn } from '@/components/hr/hr-ui';
import { Figure, FigureStrip } from '@/components/server-monitoring/figures';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { CellLink } from '@/components/shared/data-list';
import { FilterBar } from '@/components/shared/filter-bar';
import { TableCard } from '@/components/shared/table-card';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { cn } from '@/lib/utils';
import { WINDOWS_AGENT_RESOURCES, WINDOWS_AGENT_ROUTES, todayWorkDate, type WindowsDevice } from '@/lib/windows-agent';
import { canExport, canManageDevices, canManageEnrollmentCodes, canViewDevices } from '@/lib/windows-agent-permissions';
import { fetchDevices, manageDevices } from '@/lib/windows-agent-service';
import { DEVICE_VIEWS, STATUS_WORDS, type DeviceView } from './device-words';
import { EnrolmentCodesDialog } from './enrolment-codes';
import { EXCEL_TIME, excelTime, exportRegister } from './export';
import { securityOf, useFleetHealth, useTickingNow, useWindowsAgent, useWindowsAgentAction, useWindowsAgentQuery } from './hooks';
import { AgentHeader, DeviceStatusBadge, EmptyRows, HEALTH_LABELS, HealthBadge, LoadFailed, Notice, RelativeTime, Value } from './ui';

const VIEW_LABELS: Record<DeviceView, string> = {
  all: 'All in the register',
  pending: 'Waiting for approval',
  problems: 'Agent problems',
  blocked: 'Blocked or disabled',
  security: 'Security checks failing',
  retired: 'Retired',
};

/** Failing checks in words, or why there is nothing to say. */
function securityWords(device: WindowsDevice): string {
  const standing = securityOf(device);
  if (standing === 'unreported') return 'No report';
  if (standing === 'ok') return 'Passing';
  const failing = device.securityPosture?.findings?.length ?? 0;
  return `${failing} failing`;
}

const inView = (device: WindowsDevice & { health: unknown[] }, view: DeviceView): boolean => {
  // A retired PC is history: it is shown when it is asked for, and counted nowhere else.
  if (view === 'retired') return device.status === 'RETIRED';
  if (device.status === 'RETIRED') return false;
  switch (view) {
    case 'pending':
      return device.status === 'PENDING';
    case 'problems':
      return device.health.length > 0;
    case 'blocked':
      return device.status === 'BLOCKED' || device.status === 'DISABLED';
    case 'security':
      return securityOf(device) === 'failing';
    default:
      return true;
  }
};

export function DevicesPage({ initialView = 'all' }: { initialView?: DeviceView }) {
  const { viewer, loading } = useWindowsAgent();
  const { run, pending: working } = useWindowsAgentAction();
  const now = useTickingNow(30_000);

  const [search, setSearch] = useState('');
  const [view, setView] = useState<DeviceView>(initialView);
  const [department, setDepartment] = useState('all');
  const [codesOpen, setCodesOpen] = useState(false);
  const [ticked, setTicked] = useState<string[]>([]);
  const [approving, setApproving] = useState(false);
  const [skipped, setSkipped] = useState<{ name: string; reason: string }[]>([]);

  const allowed = canViewDevices(viewer);
  const canEdit = canManageDevices(viewer);
  const devices = useWindowsAgentQuery('Loading computers', fetchDevices, [], { enabled: allowed && !loading });
  const { healthOf, error: healthError, retry: retryHealth } = useFleetHealth(allowed && !loading);

  const fleet = useMemo(
    () =>
      (devices.data ?? []).map((device) => ({
        ...device,
        // The server turns a blocked or disabled PC away, so its silence is not a fault to look into.
        health: device.status === 'BLOCKED' || device.status === 'DISABLED' ? [] : healthOf(device, now),
      })),
    [devices.data, healthOf, now],
  );

  const counts = useMemo(() => {
    const count = (which: DeviceView) => fleet.filter((device) => inView(device, which)).length;
    return {
      all: count('all'),
      active: fleet.filter((device) => device.status === 'ACTIVE').length,
      pending: count('pending'),
      problems: count('problems'),
      blocked: count('blocked'),
      security: count('security'),
      retired: count('retired'),
    };
  }, [fleet]);

  const departmentsHere = useMemo(
    () => [...new Set(fleet.map((device) => device.departmentName).filter((name): name is string => Boolean(name)))].sort((left, right) => left.localeCompare(right)),
    [fleet],
  );

  const rows = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return fleet
      .filter((device) => inView(device, view))
      .filter((device) => (department === 'all' ? true : department === 'none' ? !device.departmentName : device.departmentName === department))
      .filter(
        (device) =>
          !needle ||
          [device.deviceName, device.facts?.hostname, device.departmentName, device.assignedLocation, device.lastSeenUserName, device.ipAddress, device.facts?.serialNumber].some((field) =>
            String(field ?? '').toLowerCase().includes(needle),
          ),
      );
  }, [fleet, search, view, department]);

  if (loading) return <HrLoader label="Loading computers" />;
  if (!allowed) return <HrAccessDenied what="the device register" />;

  type Row = (typeof rows)[number];

  // Only PCs still waiting: one approved by a colleague meanwhile drops out by itself.
  const waiting = fleet.filter((device) => device.status === 'PENDING');
  const chosen = waiting.filter((device) => ticked.includes(device.id));
  const canTick = canEdit && waiting.length > 0;
  const toggle = (id: string) => setTicked((current) => (current.includes(id) ? current.filter((entry) => entry !== id) : [...current, id]));

  const approve = async () => {
    const nameOf = new Map(chosen.map((device) => [device.id, device.deviceName]));
    let refused: { name: string; reason: string }[] = [];
    const ok = await run(chosen.length === 1 ? 'Computer approved' : 'Computers approved', async () => {
      const answer = await manageDevices({ deviceIds: chosen.map((device) => device.id), action: 'APPROVE' });
      refused = answer.skipped.map((entry) => ({ name: nameOf.get(entry.id) ?? entry.id, reason: entry.reason }));
      if (answer.updated.length === 0) throw new Error(refused[0]?.reason ?? 'No computer was approved.');
    });
    if (!ok) throw new Error('not approved');
    // The approved ones leave the selection with their status; a refused one stays ticked.
    setSkipped(refused);
    devices.refresh();
  };

  const exportRows = () =>
    run('Register exported', () =>
      exportRegister({
        file: `sel-live-computers-${todayWorkDate()}`,
        title: 'Computers',
        madeBy: viewer.userName,
        covers: { Show: VIEW_LABELS[view], Department: department === 'all' ? 'All' : department === 'none' ? 'Not set' : department, Search: search.trim() || 'None' },
        columns: [
          { header: 'Computer', key: 'computer', width: 24 },
          { header: 'Hostname', key: 'hostname', width: 20 },
          { header: 'Department', key: 'department', width: 20 },
          { header: 'Location', key: 'location', width: 24 },
          { header: 'Last user', key: 'user', width: 24 },
          { header: 'Status', key: 'status', width: 18 },
          { header: 'Problems', key: 'problems', width: 28 },
          { header: 'Security checks', key: 'security', width: 16 },
          { header: 'Agent version', key: 'agent', width: 14 },
          { header: 'Update ring', key: 'ring', width: 12 },
          { header: 'Windows', key: 'windows', width: 28 },
          { header: 'Manufacturer', key: 'maker', width: 18 },
          { header: 'Model', key: 'model', width: 22 },
          { header: 'Serial number', key: 'serial', width: 20 },
          { header: 'IP address', key: 'ip', width: 16 },
          { header: 'Enrolled', key: 'enrolled', width: 18, numFmt: EXCEL_TIME },
          { header: 'Last report', key: 'report', width: 18, numFmt: EXCEL_TIME },
        ],
        rows: rows.map((device) => ({
          computer: device.deviceName,
          hostname: device.facts?.hostname ?? '',
          department: device.departmentName ?? '',
          location: device.assignedLocation ?? '',
          user: device.lastSeenUserName ?? '',
          status: STATUS_WORDS[device.status] ?? device.status,
          problems: device.health.map((flag) => HEALTH_LABELS[flag].label).join(', '),
          security: securityWords(device),
          agent: device.agentVersion ?? '',
          ring: device.updateRing ?? '',
          windows: device.facts?.windowsVersion ?? '',
          maker: device.facts?.manufacturer ?? '',
          model: device.facts?.model ?? '',
          serial: device.facts?.serialNumber ?? '',
          ip: device.ipAddress ?? '',
          enrolled: excelTime(device.firstRegisteredAt),
          report: excelTime(device.lastHeartbeatAt),
        })),
      }),
    );

  const columns: HrListColumn<Row>[] = [
    ...(canTick
      ? [
          {
            header: 'Approve',
            className: 'w-20',
            mobile: 'footer' as const,
            cell: (device: Row) =>
              device.status === 'PENDING' ? (
                <label className="flex min-h-9 items-center gap-2 text-sm sm:min-h-0">
                  <Checkbox checked={ticked.includes(device.id)} onCheckedChange={() => toggle(device.id)} aria-label={`Select ${device.deviceName} for approval`} />
                  <span className="sm:hidden">Select for approval</span>
                </label>
              ) : null,
          },
        ]
      : []),
    {
      header: 'Computer',
      mobile: 'title',
      cell: (device) => (
        <CellLink href={WINDOWS_AGENT_ROUTES.device(device.id)} className="font-medium text-foreground hover:underline">
          {device.deviceName}
        </CellLink>
      ),
    },
    { header: 'Hostname', className: 'hidden 2xl:table-cell', cell: (device) => <Value className="font-mono text-xs">{device.facts?.hostname}</Value> },
    { header: 'Department', cell: (device) => <Value>{device.departmentName}</Value> },
    { header: 'Location', cell: (device) => <Value>{device.assignedLocation}</Value> },
    { header: 'Last user', cell: (device) => <Value>{device.lastSeenUserName}</Value> },
    { header: 'Agent', cell: (device) => <Value className="tabular-nums">{device.agentVersion}</Value> },
    { header: 'Status', mobile: 'aside', cell: (device) => <DeviceStatusBadge status={device.status} className="whitespace-nowrap" /> },
    {
      header: 'Problems',
      mobile: 'aside',
      cell: (device) =>
        device.health.length ? (
          <span className="flex flex-wrap items-center justify-end gap-1 sm:justify-start">
            {device.health.map((flag) => (
              <HealthBadge key={flag} flag={flag} />
            ))}
          </span>
        ) : (
          <span className="hidden text-muted-foreground sm:inline">—</span>
        ),
    },
    {
      header: 'Security',
      cell: (device) => <span className={cn('whitespace-nowrap', securityOf(device) === 'failing' ? 'text-amber-700' : 'text-muted-foreground')}>{securityWords(device)}</span>,
    },
    { header: 'Last report', align: 'right', cell: (device) => <RelativeTime value={device.lastHeartbeatAt} now={now} className="whitespace-nowrap" /> },
  ];

  /** A figure that opens the rows it counts. */
  const opens = (which: DeviceView, count: number) =>
    count === 0 ? (
      0
    ) : (
      <button
        type="button"
        onClick={() => {
          setView(which);
          setDepartment('all');
          setSearch('');
        }}
        aria-pressed={view === which}
        aria-label={`Show ${VIEW_LABELS[which].toLowerCase()}: ${count}`}
        className="rounded text-left underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {count}
      </button>
    );

  const filtered = view !== 'all' || department !== 'all' || Boolean(search.trim());
  const clear = () => {
    setSearch('');
    setView('all');
    setDepartment('all');
  };

  return (
    <div className="space-y-4">
      <AgentHeader
        title="Devices"
        icon={HardDrive}
        actions={
          canManageEnrollmentCodes(viewer) ? (
            <Button size="sm" onClick={() => setCodesOpen(true)}>
              <KeyRound className="mr-2 h-4 w-4" aria-hidden />
              Enrolment codes
            </Button>
          ) : null
        }
      />

      {devices.error ? <LoadFailed error={devices.error} onRetry={devices.refresh} /> : null}
      {healthError ? <LoadFailed error={healthError} onRetry={retryHealth} what="Agent policies and versions, which computers are judged against," /> : null}

      {devices.data ? (
        <FigureStrip label="Computers" columns={6}>
          <Figure label="In the register" value={opens('all', counts.all)} detail={`${counts.active} active${counts.retired ? `, ${counts.retired} retired left out` : ''}`} />
          <Figure label="Waiting" value={opens('pending', counts.pending)} tone={counts.pending ? 'warning' : 'plain'} detail="to be approved" />
          <Figure
            label="Agent problems"
            value={opens('problems', counts.problems)}
            tone={counts.problems ? 'warning' : 'healthy'}
            detail="not reporting, old or behind"
            info="Not reporting, an old version, a wrong clock or a large upload backlog. Security checks are counted apart."
          />
          <Figure label="Blocked" value={opens('blocked', counts.blocked)} tone={counts.blocked ? 'warning' : 'plain'} detail="or disabled" />
          <Figure
            label="Security checks"
            value={opens('security', counts.security)}
            tone={counts.security ? 'warning' : 'healthy'}
            detail="with a check failing"
            info="Two of the checks cannot pass on any computer yet: the agent is not code-signed, and no signed app-control policy is deployed."
          />
          <Figure label="Retired" value={opens('retired', counts.retired)} detail="out of service" />
        </FigureStrip>
      ) : null}

      {canTick ? (
        <Notice
          tone="blue"
          title={`${waiting.length} ${waiting.length === 1 ? 'computer is' : 'computers are'} waiting for approval`}
          action={
            <span className="flex flex-wrap items-center gap-2">
              {chosen.length < waiting.length ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setTicked(waiting.map((device) => device.id));
                    setView('pending');
                  }}
                >
                  Select all
                </Button>
              ) : (
                <Button type="button" size="sm" variant="outline" onClick={() => setTicked([])}>
                  Clear selection
                </Button>
              )}
              <Button type="button" size="sm" disabled={!chosen.length || working} onClick={() => setApproving(true)}>
                {chosen.length ? `Approve ${chosen.length}` : 'Approve'}
              </Button>
            </span>
          }
        >
          Nobody can sign in on them until then. Tick the ones you recognise.
        </Notice>
      ) : null}

      {skipped.length ? (
        <Notice
          title={`${skipped.length} ${skipped.length === 1 ? 'computer was' : 'computers were'} not approved`}
          action={
            <Button type="button" size="sm" variant="outline" onClick={() => setSkipped([])}>
              Dismiss
            </Button>
          }
        >
          <ul>
            {skipped.map((entry) => (
              <li key={entry.name}>
                {entry.name}: {entry.reason}
              </li>
            ))}
          </ul>
        </Notice>
      ) : null}

      {devices.loading ? <HrLoader label="Loading computers" /> : null}

      {devices.data ? (
        <TableCard
          title="Computers"
          count={rows.length}
          total={view === 'retired' ? counts.retired : counts.all}
          noun="computer"
          toolbar={
            <FilterBar
              search={{ value: search, onChange: setSearch, placeholder: 'Find a computer, person or location' }}
              activeCount={Number(view !== 'all') + Number(department !== 'all')}
              onClear={clear}
              actions={
                canExport(viewer, WINDOWS_AGENT_RESOURCES.devices) ? (
                  <Button variant="outline" size="sm" onClick={exportRows} disabled={!rows.length || working}>
                    <Download className="mr-2 h-4 w-4" aria-hidden />
                    Export
                  </Button>
                ) : null
              }
            >
              <Select value={view} onValueChange={(value) => setView(value as DeviceView)}>
                <SelectTrigger aria-label="Show" className="text-left">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {DEVICE_VIEWS.map((entry) => (
                    <SelectItem key={entry} value={entry}>
                      {VIEW_LABELS[entry]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select value={department} onValueChange={setDepartment}>
                <SelectTrigger aria-label="Department" className="text-left">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All departments</SelectItem>
                  <SelectItem value="none">No department</SelectItem>
                  {departmentsHere.map((name) => (
                    <SelectItem key={name} value={name}>
                      {name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </FilterBar>
          }
        >
          <HrDataList
            rows={rows}
            columns={columns}
            dense
            frameless
            cardHref={(device) => WINDOWS_AGENT_ROUTES.device(device.id)}
            empty={
              fleet.length === 0 ? (
                <EmptyRows title="No computer is enrolled yet">
                  Create an enrolment code, then run the installer on one computer with ENROLLMENTCODE set to that code.
                </EmptyRows>
              ) : (
                <EmptyRows
                  title="No computer matches"
                  action={
                    filtered ? (
                      <Button type="button" size="sm" variant="outline" onClick={clear}>
                        Show all computers
                      </Button>
                    ) : null
                  }
                />
              )
            }
          />
        </TableCard>
      ) : null}

      <EnrolmentCodesDialog open={codesOpen} onOpenChange={setCodesOpen} />

      <ConfirmDialog
        open={approving}
        onOpenChange={setApproving}
        title={`Approve ${chosen.length} ${chosen.length === 1 ? 'computer' : 'computers'}?`}
        description={`People will be able to sign in on ${chosen.length === 1 ? 'it' : 'them'} from the next report.`}
        confirmLabel="Approve"
        onConfirm={approve}
      >
        <ul className="max-h-48 space-y-1 overflow-y-auto rounded-md border p-3 text-sm">
          {chosen.map((device) => (
            <li key={device.id} className="break-words">
              {device.deviceName}
              {device.facts?.hostname && device.facts.hostname !== device.deviceName ? <span className="text-muted-foreground"> ({device.facts.hostname})</span> : null}
            </li>
          ))}
        </ul>
      </ConfirmDialog>
    </div>
  );
}
