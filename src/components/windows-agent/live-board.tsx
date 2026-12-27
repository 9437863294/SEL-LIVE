'use client';

import { useEffect, useMemo, useState } from 'react';
import { Activity } from 'lucide-react';

import { HrAccessDenied, HrDataList, HrLoader, type HrListColumn } from '@/components/hr/hr-ui';
import { Figure, FigureStrip } from '@/components/server-monitoring/figures';
import { FilterBar } from '@/components/shared/filter-bar';
import { StatusBadge } from '@/components/shared/status-badge';
import { TableCard } from '@/components/shared/table-card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  WINDOWS_AGENT_ROUTES,
  canViewActivityOf,
  canViewLiveBoard,
  resolvePresence,
  todayWorkDate,
  type AgentHealthFlag,
  type PresenceState,
  type WindowsDevice,
  type WindowsHeartbeat,
  type WindowsSession,
} from '@/lib/windows-agent';
import { showsOnLiveBoard } from '@/lib/windows-agent-figures';
import { listenToDevices, listenToHeartbeats, listenToOpenSessions } from '@/lib/windows-agent-service';
import { useFleetHealth, useTickingNow, useWindowsAgent } from './hooks';
import { AgentHeader, ClockTime, DateTime, Duration, EmptyRows, HealthBadge, LoadFailed, MeasurementNotice, PersonCell, PresenceBadge, RelativeTime, ScopeNotice, Value, relativeLabel } from './ui';

/**
 * §17's live board: who is signed in, on what, doing what, right now.
 *
 * ── This is the most sensitive screen in the application ───────────────────────────────────────
 *
 * It shows the program every colleague has on screen. The sidebar hides the link without
 * `Live Users` / `View`, and — the check that counts — nothing is subscribed to without it either.
 *
 * ── Three subscriptions, joined here ───────────────────────────────────────────────────────────
 *
 * The heartbeat is the freshest fact and is overwritten in place, the session carries its own
 * totals, and the device carries the administrator's view of the PC. The board says nothing until
 * all three have answered: an open session without its heartbeat would read as somebody offline.
 *
 * ── Presence is worked out, never taken as told ────────────────────────────────────────────────
 *
 * A PC that said "active" and then went quiet is offline. How long quiet has to last follows the
 * heartbeat interval of that PC's own policy.
 */

interface Row {
  id: string;
  userId: string;
  name: string;
  department: string | null;
  computer: string;
  loginAt: string;
  workDate: string;
  presence: PresenceState;
  application: string | null;
  activeSeconds: number;
  idleSeconds: number;
  lateByMinutes: number;
  lastSeen: Date | null;
  health: AgentHealthFlag[];
  /** Null where this viewer may not open the person's day. */
  href: string | null;
}

type StatusFilter = 'all' | 'working' | 'idle' | 'locked' | 'offline' | 'late' | 'problems';

const STATUS: { value: StatusFilter; label: string; holds: (row: Row) => boolean }[] = [
  { value: 'all', label: 'Every status', holds: () => true },
  { value: 'working', label: 'Working', holds: (row) => row.presence === 'ACTIVE' },
  { value: 'idle', label: 'Idle', holds: (row) => row.presence === 'IDLE' || row.presence === 'EXTENDED_IDLE' },
  { value: 'locked', label: 'Locked', holds: (row) => row.presence === 'LOCKED' },
  { value: 'offline', label: 'Offline', holds: (row) => row.presence === 'OFFLINE' },
  { value: 'late', label: 'Late start', holds: (row) => row.lateByMinutes > 0 },
  { value: 'problems', label: 'Agent problems', holds: (row) => row.health.length > 0 },
];
const holds = (status: StatusFilter) => STATUS.find((entry) => entry.value === status)?.holds ?? (() => true);

const NO_DEPARTMENT = 'none';

export default function LiveBoard() {
  const { viewer, scope, directoryById, loading } = useWindowsAgent();
  const now = useTickingNow(10_000);
  const allowed = !loading && canViewLiveBoard(viewer);
  const { intervalFor, healthOf, error: healthError, retry: retryHealth } = useFleetHealth(allowed);

  const [heartbeats, setHeartbeats] = useState<WindowsHeartbeat[] | null>(null);
  const [sessions, setSessions] = useState<WindowsSession[] | null>(null);
  const [devices, setDevices] = useState<WindowsDevice[] | null>(null);
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const [failure, setFailure] = useState<Error | null>(null);
  const [attempt, setAttempt] = useState(0);

  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<StatusFilter>('all');
  const [department, setDepartment] = useState('all');

  useEffect(() => {
    if (!allowed) return;
    const stops = [
      listenToHeartbeats((beats) => {
        setHeartbeats(beats);
        setUpdatedAt(new Date());
      }, setFailure),
      listenToOpenSessions((open) => {
        setSessions(open);
        setUpdatedAt(new Date());
      }, setFailure),
      listenToDevices(setDevices, setFailure),
    ];
    return () => stops.forEach((stop) => stop());
  }, [allowed, attempt]);

  const retry = () => {
    setFailure(null);
    setAttempt((count) => count + 1);
  };

  const all = useMemo<Row[]>(() => {
    if (!heartbeats || !sessions || !devices) return [];
    const beatOf = new Map(heartbeats.map((beat) => [beat.deviceId, beat]));
    const deviceOf = new Map(devices.map((device) => [device.id, device]));

    return sessions
      .map((session) => {
        const beat = beatOf.get(session.deviceId) ?? null;
        const device = deviceOf.get(session.deviceId) ?? null;
        const person = directoryById.get(session.userId);
        const departmentId = session.departmentId ?? person?.departmentId ?? null;
        const subject = { userId: session.userId, departmentId };
        const lastSeen = beat?.receivedAt ? new Date(beat.receivedAt) : null;
        const presence = resolvePresence(lastSeen, beat?.presence ?? null, {
          heartbeatIntervalSeconds: intervalFor({ deviceId: session.deviceId, departmentId: departmentId ?? device?.departmentId, userId: session.userId }),
          now,
        });
        return {
          subject,
          row: {
            id: session.id,
            userId: session.userId,
            name: session.userName || person?.name || 'Unknown',
            department: session.departmentName ?? person?.departmentName ?? null,
            computer: device?.deviceName ?? session.deviceName,
            loginAt: session.loginAt,
            workDate: session.workDate,
            presence,
            application: beat?.applicationName ?? session.currentApplicationName ?? null,
            activeSeconds: session.activeSeconds,
            idleSeconds: session.idleSeconds + session.extendedIdleSeconds,
            lateByMinutes: session.lateLogin ? session.lateByMinutes : 0,
            lastSeen,
            // "Not reporting" is what Offline already says, in the column beside it.
            health: device ? healthOf(device, now).filter((flag) => flag !== 'NO_HEARTBEAT') : [],
            href: canViewActivityOf(viewer, subject) ? WINDOWS_AGENT_ROUTES.user(session.userId, session.workDate) : null,
          },
        };
      })
      .filter(({ subject }) => showsOnLiveBoard(viewer, subject))
      .map(({ row }) => row)
      .sort((left, right) => left.name.localeCompare(right.name));
  }, [heartbeats, sessions, devices, directoryById, viewer, now, intervalFor, healthOf]);

  const departments = useMemo(() => [...new Set(all.map((row) => row.department).filter((name): name is string => Boolean(name)))].sort((a, b) => a.localeCompare(b)), [all]);

  if (loading) return <HrLoader label="Loading the live board" />;
  if (!allowed) return <HrAccessDenied what="the live user board" />;

  const needle = search.trim().toLowerCase();
  const rows = all.filter(
    (row) =>
      holds(status)(row) &&
      (department === 'all' || (department === NO_DEPARTMENT ? !row.department : row.department === department)) &&
      (!needle || [row.name, row.computer, row.application, row.department].some((field) => (field ?? '').toLowerCase().includes(needle))),
  );
  const filters = Number(status !== 'all') + Number(department !== 'all');
  // Over everybody on the board, so a filter below never makes the office look emptier.
  const count = (which: StatusFilter) => all.filter(holds(which)).length;
  const today = todayWorkDate();
  const ready = heartbeats !== null && sessions !== null && devices !== null;

  const columns: HrListColumn<Row>[] = [
    { header: 'Employee', mobile: 'title', cell: (row) => <PersonCell name={row.name} href={row.href ?? undefined} /> },
    { header: 'Status', mobile: 'aside', cell: (row) => <PresenceBadge presence={row.presence} /> },
    { header: 'Department', cell: (row) => <Value>{row.department}</Value> },
    { header: 'Computer', cell: (row) => <Value>{row.computer}</Value> },
    // What a locked or silent PC last had in front is not what is on screen now.
    { header: 'On screen', cell: (row) => <Value>{row.presence === 'OFFLINE' || row.presence === 'LOCKED' ? null : row.application}</Value> },
    { header: 'Signed in', cell: (row) => (row.workDate === today ? <ClockTime value={row.loginAt} /> : <DateTime value={row.loginAt} />) },
    { header: 'Late by', align: 'right', cell: (row) => <Value className="tabular-nums">{row.lateByMinutes > 0 ? `${row.lateByMinutes} min` : null}</Value> },
    { header: 'Active, this session', align: 'right', headClassName: 'whitespace-normal', cell: (row) => <Duration seconds={row.activeSeconds} /> },
    { header: 'Idle, this session', align: 'right', className: 'hidden xl:table-cell', headClassName: 'whitespace-normal', cell: (row) => <Duration seconds={row.idleSeconds} muted /> },
    {
      header: 'Agent',
      cell: (row) =>
        row.health.length ? (
          <span className="flex flex-wrap gap-1">
            {row.health.map((flag) => (
              <HealthBadge key={flag} flag={flag} />
            ))}
          </span>
        ) : (
          <Value />
        ),
    },
    { header: 'Last report', align: 'right', cell: (row) => <RelativeTime value={row.lastSeen} now={now} /> },
  ];

  const updated = updatedAt ? relativeLabel(updatedAt, now) : null;

  return (
    <div className="space-y-4">
      <AgentHeader title="Live users" icon={Activity} />
      <ScopeNotice scope={scope} />
      {healthError ? <LoadFailed error={healthError} onRetry={retryHealth} what="Agent policies and versions, which computers are judged against," /> : null}

      {failure ? (
        <LoadFailed error={failure} onRetry={retry} />
      ) : !ready ? (
        <HrLoader label="Waiting for the computers to answer" />
      ) : (
        <>
          <FigureStrip label="Open sessions now" columns={6}>
            <Figure label="Online" value={all.length - count('offline')} detail={`of ${all.length} open ${all.length === 1 ? 'session' : 'sessions'}`} tone="healthy" />
            <Figure label="Working" value={count('working')} detail="keyboard or mouse in use" />
            <Figure label="Idle" value={count('idle')} detail="no input for a while" />
            <Figure label="Locked" value={count('locked')} detail="screen locked" />
            <Figure label="Offline" value={count('offline')} detail="stopped reporting" info="No report for three intervals in a row. The computer may be off, asleep or without a connection. The session is closed a little later if it stays silent." />
            <Figure label="Agent problems" value={count('problems')} detail="old version, backlog or clock" tone={count('problems') ? 'warning' : 'plain'} />
          </FigureStrip>

          <TableCard
            title="Open sessions"
            count={rows.length}
            total={all.length}
            noun="session"
            descriptionAs="info"
            description="One line for each open sign-in. Active and idle time are those of this session: somebody who signed in twice today has more on their own page."
            actions={
              <span className="flex items-center gap-2 text-xs text-muted-foreground">
                <StatusBadge tone="success" dot>
                  Live
                </StatusBadge>
                {updated ? <span>Updated {updated === 'Now' ? 'just now' : updated}</span> : null}
              </span>
            }
            toolbar={
              <FilterBar
                search={{ value: search, onChange: setSearch, placeholder: 'Name, computer or program' }}
                activeCount={filters}
                onClear={() => {
                  setSearch('');
                  setStatus('all');
                  setDepartment('all');
                }}
              >
                <Select value={status} onValueChange={(value) => setStatus(value as StatusFilter)}>
                  <SelectTrigger aria-label="Status" className="text-left">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {STATUS.map((entry) => (
                      <SelectItem key={entry.value} value={entry.value}>
                        {entry.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {departments.length ? (
                  <Select value={department} onValueChange={setDepartment}>
                    <SelectTrigger aria-label="Department" className="text-left [&>span]:truncate">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">Every department</SelectItem>
                      {departments.map((name) => (
                        <SelectItem key={name} value={name}>
                          {name}
                        </SelectItem>
                      ))}
                      <SelectItem value={NO_DEPARTMENT}>No department</SelectItem>
                    </SelectContent>
                  </Select>
                ) : null}
              </FilterBar>
            }
          >
            <HrDataList
              rows={rows}
              columns={columns}
              dense
              frameless
              // A phone card is one link, so only where every person on the board can be opened.
              cardHref={rows.every((row) => row.href) ? (row) => row.href ?? WINDOWS_AGENT_ROUTES.live : undefined}
              empty={
                all.length ? (
                  <EmptyRows title="No open session matches">Change the search or clear the filters.</EmptyRows>
                ) : (
                  <EmptyRows title="Nobody is signed in">Sessions appear here as people sign in to the agent on their computers.</EmptyRows>
                )
              }
            />
          </TableCard>
        </>
      )}

      <MeasurementNotice />
    </div>
  );
}
