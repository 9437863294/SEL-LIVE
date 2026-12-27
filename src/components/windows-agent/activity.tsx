'use client';

import { useCallback, useMemo, useState } from 'react';
import Link from 'next/link';
import { Download, History, MonitorSmartphone, UserRound, Users } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { HrAccessDenied, HrBarList, HrDataList, HrLoader, type HrListColumn } from '@/components/hr/hr-ui';
import { Figure, FigureStrip } from '@/components/server-monitoring/figures';
import { FilterBar } from '@/components/shared/filter-bar';
import { InfoTip } from '@/components/shared/info-tip';
import { TableCard } from '@/components/shared/table-card';
import { hasPermission } from '@/lib/access-control';
import { noteAddressChange } from '@/lib/navigation-history';
import {
  WINDOWS_AGENT_RESOURCES,
  WINDOWS_AGENT_ROUTES,
  buildApplicationBreakdown,
  buildDetailBreakdown,
  buildTimeline,
  formatSeconds,
  resolveAgentPolicy,
  resolveApplicationName,
  todayWorkDate,
  type AppCategory,
  type DetailBreakdownRow,
  type SessionEndReason,
  type WindowsDailyActivity,
  type WindowsSession,
} from '@/lib/windows-agent';
import { hasNoSignOut, isLate } from '@/lib/windows-agent-figures';
import { canExport, canManagePolicies, canViewActivityOf, canViewOwnActivity, type ActivityScope } from '@/lib/windows-agent-permissions';
import { fetchDailyActivity, fetchDayActivity, fetchPolicies, fetchSessions } from '@/lib/windows-agent-service';
import { DailyHoursChart } from './charts';
import { DayTimeline } from './day-timeline';
import { EXCEL_DURATION, EXCEL_TIME, excelDuration, excelTime, exportRegister } from './export';
import { DayPicker, PeriodFilter, addDays, dayFrom, daysBetween, usePeriod } from './filters';
import { useWindowsAgent, useWindowsAgentAction, useWindowsAgentQuery } from './hooks';
import {
  ActivityBar,
  AgentHeader,
  ClockTime,
  Duration,
  EmptyRows,
  LimitNotice,
  LoadFailed,
  MeasurementNotice,
  Notice,
  PersonCell,
  ScopeNotice,
  SessionStatusBadge,
  TimeMark,
  Value,
  dayLabel,
  dayTimes,
} from './ui';

const PEOPLE_LIMIT = 1000;
const SESSION_LIMIT = 500;
const SPAN_LIMIT = 3000;

/* ── shared by the screens below ─────────────────────────────────────────────────────────────── */

/**
 * The day on screen, kept in the address as `?date=` — so a reload, a shared link and the back
 * arrow of a page opened from here all return to the same day. The entry is replaced rather than
 * added, or Back would step through every date somebody had looked at.
 */
function useDayInAddress(initialDate: string | undefined): [string, (day: string) => void] {
  const [workDate, setWorkDate] = useState(() => dayFrom(initialDate));
  const change = useCallback((day: string) => {
    setWorkDate(day);
    const url = new URL(window.location.href);
    if (day === todayWorkDate()) url.searchParams.delete('date');
    else url.searchParams.set('date', day);
    window.history.replaceState(null, '', `${url.pathname}${url.search}`);
    noteAddressChange();
  }, []);
  return [workDate, change];
}

type DayRow = Pick<WindowsDailyActivity, 'firstLoginAt' | 'lastLogoutAt' | 'hasUncleanSession' | 'correction'>;

const correctionTitle = (row: DayRow): string | undefined =>
  row.correction ? `Corrected by ${row.correction.correctedByName}: ${row.correction.note}` : undefined;

function FirstIn({ row }: { row: DayRow }) {
  return (
    <span className="whitespace-nowrap">
      <ClockTime value={dayTimes(row).firstLoginAt} />
      {row.correction?.firstLoginAt ? <TimeMark kind="corrected" title={correctionTitle(row)} /> : null}
    </span>
  );
}

function LastOut({ row }: { row: DayRow }) {
  const { lastLogoutAt, estimated } = dayTimes(row);
  return (
    <span className="whitespace-nowrap">
      <ClockTime value={lastLogoutAt} />
      {row.correction?.lastLogoutAt ? <TimeMark kind="corrected" title={correctionTitle(row)} /> : lastLogoutAt && estimated ? <TimeMark kind="estimated" /> : null}
    </span>
  );
}

function SignedOut({ session }: { session: Pick<WindowsSession, 'logoutAt' | 'logoutEstimated'> }) {
  if (!session.logoutAt) return <span className="text-muted-foreground">Still open</span>;
  return (
    <span className="whitespace-nowrap">
      <ClockTime value={session.logoutAt} />
      {session.logoutEstimated ? <TimeMark kind="estimated" /> : null}
    </span>
  );
}

const END_REASONS: Record<SessionEndReason, string> = {
  USER_SIGNOUT: 'Signed out',
  WINDOWS_LOGOFF: 'Logged off Windows',
  WINDOWS_SHUTDOWN: 'Computer shut down',
  WINDOWS_RESTART: 'Computer restarted',
  ADMIN_SIGNOUT: 'Signed out by an administrator',
  DEVICE_BLOCKED: 'Computer blocked',
  SESSION_SUPERSEDED: 'Signed in on another computer',
  HEARTBEAT_TIMEOUT: 'Computer stopped reporting',
  AGENT_STOPPED: 'Agent was closed',
  DAY_ENDED: 'Worked past midnight',
};
const endedBy = (session: Pick<WindowsSession, 'endReason'>): string | null => (session.endReason ? END_REASONS[session.endReason] ?? session.endReason : null);

const share = (part: number, whole: number): string => (whole > 0 ? `${Math.round((part / whole) * 100)}% of signed-in time` : 'No time signed in');

/* ════════════════════════════════════════════════════════════════════════════════════════════
 * One person's day (§18) — also §37's self-view, which is the same screen pointed at yourself
 * ════════════════════════════════════════════════════════════════════════════════════════════ */

/**
 * One person's rows, by whichever question the rules can answer.
 *
 * Asked for by name first. A department manager may be refused that — the rules place a named
 * person by a department most accounts do not carry — while the same rows asked for by department
 * are allowed, because each row carries the department it was recorded under.
 */
async function rowsOfPerson<T extends { userId: string }>(options: { userId: string; scope: ActivityScope; byName: () => Promise<T[]>; byDepartment: () => Promise<T[]> }): Promise<T[]> {
  try {
    return await options.byName();
  } catch (refused) {
    if (options.scope.kind !== 'DEPARTMENT' && options.scope.kind !== 'TEAM') throw refused;
    // A department read that is refused throws by itself, so nobody here means nobody was in.
    const rows = await options.byDepartment();
    return rows.filter((row) => row.userId === options.userId);
  }
}

export function EmployeeActivity({ userId, selfView = false, initialDate }: { userId: string; selfView?: boolean; initialDate?: string }) {
  const { viewer, scope, directoryById, loading } = useWindowsAgent();
  const [workDate, setWorkDate] = useDayInAddress(initialDate);
  const weekStart = addDays(workDate, -6);

  const person = directoryById.get(userId);
  const allowed = selfView
    ? userId === viewer.userId && canViewOwnActivity(viewer)
    : canViewActivityOf(viewer, { userId, departmentId: person?.departmentId ?? null });
  const managesPolicies = canManagePolicies(viewer);

  // The week's daily totals and the day's sessions: enough for everything but the timeline.
  const day = useWindowsAgentQuery(
    'Loading the day',
    async () => {
      const own: ActivityScope = { kind: 'SELF', userId };
      const [week, sessions] = await Promise.all([
        rowsOfPerson({
          userId,
          scope,
          byName: () => fetchDailyActivity({ scope: own, fromDate: weekStart, toDate: workDate, userId }),
          byDepartment: () => fetchDailyActivity({ scope, fromDate: weekStart, toDate: workDate, max: 2000 }),
        }),
        rowsOfPerson({
          userId,
          scope,
          byName: () => fetchSessions({ scope: own, fromDate: workDate, toDate: workDate, userId }),
          byDepartment: () => fetchSessions({ scope, fromDate: workDate, toDate: workDate }),
        }),
      ]);
      return { week, sessions: sessions.slice().sort((left, right) => left.loginAt.localeCompare(right.loginAt)) };
    },
    [userId, workDate, scope.kind],
    { enabled: allowed && !loading },
  );

  // Apart from the totals, because it can be refused by itself: it must not take the day with it.
  const spans = useWindowsAgentQuery('Loading the timeline', () => fetchDayActivity(userId, workDate, SPAN_LIMIT), [userId, workDate], {
    enabled: allowed && !loading,
  });

  // Only whoever sets the policies is told that a recording is switched off; to anybody else an
  // empty card about websites says something is being kept about them that is not.
  const policies = useWindowsAgentQuery('Loading policies', fetchPolicies, [], { enabled: allowed && !loading && managesPolicies });

  const summary = useMemo(() => {
    const events = spans.data ?? [];
    const rollup = (day.data?.week ?? []).find((row) => row.workDate === workDate) ?? null;

    const usage = new Map<string, { name: string; category: AppCategory; seconds: number; active: number }>();
    for (const event of events) {
      if (event.eventType !== 'APP_ACTIVE' || !event.processName) continue;
      const current = usage.get(event.processName) ?? { name: event.applicationName || event.processName, category: event.category, seconds: 0, active: 0 };
      current.seconds += event.durationSeconds;
      current.active += event.activeSeconds;
      usage.set(event.processName, current);
    }
    // Older than the timeline is kept, or refused: the day's own totals still name the programs.
    if (!usage.size) {
      for (const [processKey, seconds] of Object.entries(rollup?.applicationSummary ?? {})) {
        usage.set(processKey, { name: resolveApplicationName(processKey, null), category: 'UNCLASSIFIED', seconds: Number(seconds) || 0, active: Number(seconds) || 0 });
      }
    }

    const byDay = new Map((day.data?.week ?? []).map((row) => [row.workDate, row]));
    return {
      rollup,
      applications: buildApplicationBreakdown(
        [...usage.entries()].map(([processKey, entry]) => ({ processKey, applicationName: entry.name, category: entry.category, totalSeconds: entry.seconds, activeSeconds: entry.active })),
        { topN: 8 },
      ).rows.filter((row) => row.activeSeconds > 0),
      websites: buildDetailBreakdown(events, { detail: 'browserDomain' }).rows,
      documents: buildDetailBreakdown(events, { detail: 'documentName' }).rows,
      timeline: buildTimeline(events),
      week: daysBetween(weekStart, workDate).map((date) => {
        const row = byDay.get(date);
        return { day: date, activeSeconds: row?.activeSeconds ?? 0, idleSeconds: (row?.idleSeconds ?? 0) + (row?.extendedIdleSeconds ?? 0), lockedSeconds: row?.lockedSeconds ?? 0 };
      }),
    };
  }, [day.data, spans.data, workDate, weekStart]);

  const departmentId = person?.departmentId ?? null;
  const recording = useMemo(() => {
    if (!policies.data) return null;
    return resolveAgentPolicy(policies.data, { userId, deviceId: null, departmentIds: departmentId ? [departmentId] : [] }).settings;
  }, [policies.data, userId, departmentId]);

  if (loading) return <HrLoader label="Loading activity" />;
  if (!allowed) {
    return <HrAccessDenied what={selfView ? 'your own activity (it is switched off for everybody here)' : 'this person’s activity'} />;
  }

  const { rollup } = summary;
  const sessions = day.data?.sessions ?? [];
  const recorded = Boolean(rollup) || sessions.length > 0 || summary.timeline.length > 0;
  const who = [person?.employeeNo, person?.designation, person?.departmentName].filter(Boolean).join(' · ');

  return (
    <div className="min-w-0 space-y-4">
      <AgentHeader
        title={selfView ? 'My activity' : person?.name ?? sessions[0]?.userName ?? rollup?.userName ?? 'Employee'}
        icon={UserRound}
        crumbs={selfView ? [] : [{ label: 'Employee activity', href: WINDOWS_AGENT_ROUTES.users }]}
        backFallback={selfView ? WINDOWS_AGENT_ROUTES.dashboard : WINDOWS_AGENT_ROUTES.users}
        // For somebody with no wider access this is the module's first page, with nothing behind it.
        landing={selfView && !hasPermission(viewer.permissions, WINDOWS_AGENT_RESOURCES.dashboard, 'View')}
        badge={!selfView && who ? <span className="text-xs text-muted-foreground">{who}</span> : null}
        actions={<DayPicker value={workDate} onChange={setWorkDate} />}
      />

      {day.error ? (
        <LoadFailed error={day.error} onRetry={day.refresh} />
      ) : day.loading ? (
        <HrLoader />
      ) : (
        <>
          {rollup || sessions.length ? <DayFigures rollup={rollup} sessions={sessions} today={workDate === todayWorkDate()} /> : null}

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div className="flex min-w-0 flex-col gap-2">
              <DailyHoursChart
                title="Last 7 days"
                info="Time signed in on company computers, day by day, ending on the day shown on this page. Choose a day below the chart to open it."
                days={summary.week}
              />
              <nav aria-label="Open a day" className="grid grid-cols-7 gap-1">
                {summary.week.map(({ day: date, activeSeconds }) => (
                  <Button
                    key={date}
                    type="button"
                    size="sm"
                    variant={date === workDate ? 'default' : 'outline'}
                    aria-current={date === workDate ? 'date' : undefined}
                    title={`${dayLabel(date)}, ${formatSeconds(activeSeconds)} active`}
                    className="min-w-0 px-0 text-xs tabular-nums"
                    onClick={() => setWorkDate(date)}
                  >
                    {dayLabel(date).slice(0, 3)} {Number(date.slice(8))}
                  </Button>
                ))}
              </nav>
            </div>

            <Card className="min-w-0">
              <SectionTop title="Applications" info="Time with the program in front and the keyboard or mouse in use. A program open behind another window is not counted." />
              <CardContent>
                <HrBarList
                  rows={summary.applications.map((row) => ({ label: row.applicationName, value: row.activeSeconds, hint: `${row.percentOfActive}% of active time` }))}
                  valueLabel={(value) => formatSeconds(value)}
                  tone="indigo"
                  emptyLabel={spans.loading ? 'Loading…' : 'No application time recorded.'}
                />
              </CardContent>
            </Card>
          </div>

          {recorded || spans.error || spans.loading ? (
            <Card className="min-w-0">
              <SectionTop
                title="Timeline"
                info="Consecutive stretches in the same program are joined. A hatched stretch is time the agent recorded nothing: the computer was off, asleep, or nobody was signed in. The detailed timeline is deleted once it is older than the company keeps it for; the totals above stay."
              />
              <CardContent className="space-y-3">
                {spans.error ? (
                  <LoadFailed error={spans.error} onRetry={spans.refresh} />
                ) : spans.loading ? (
                  <HrLoader />
                ) : summary.timeline.length ? (
                  <>
                    {(spans.data?.length ?? 0) >= SPAN_LIMIT ? <Notice title="The end of this day is not shown">It holds more than {SPAN_LIMIT.toLocaleString('en-IN')} entries, and the timeline stops there. The totals above are complete.</Notice> : null}
                    <DayTimeline key={workDate} entries={summary.timeline} />
                  </>
                ) : (
                  <EmptyRows title="No timeline for this day">The day’s totals are kept, but its hour-by-hour detail is not here. It is deleted once it is older than the company keeps it for.</EmptyRows>
                )}
              </CardContent>
            </Card>
          ) : (
            <Card className="min-w-0">
              <CardContent className="p-0">
                <EmptyRows title={`Nothing recorded on ${dayLabel(workDate)}`}>
                  {workDate === todayWorkDate() ? 'Nobody has signed in to the agent yet today.' : 'A day off, or a day worked away from a company computer.'}
                </EmptyRows>
              </CardContent>
            </Card>
          )}

          {recording || summary.websites.length || summary.documents.length ? (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <DetailCard
                title="Websites"
                info="Time on each site and how many separate visits made it up. The site’s name only: never the page, a search or anything on it."
                rows={summary.websites}
                tone="emerald"
                hint={(row) => `${row.percentOfActive}% of browsing, ${row.visits} ${row.visits === 1 ? 'visit' : 'visits'}`}
                recording={recording ? recording.browserDomainTrackingEnabled !== false && recording.applicationTrackingEnabled !== false : null}
                what="websites"
              />
              <DetailCard
                title="Documents"
                info="Which file was open in Excel, Word, AutoCAD or a PDF reader. Its name only: never what is in it."
                rows={summary.documents}
                tone="amber"
                hint={(row) => `${row.applicationName ?? 'Document'}, opened ${row.visits} ${row.visits === 1 ? 'time' : 'times'}`}
                recording={recording ? recording.documentNameTrackingEnabled !== false && recording.applicationTrackingEnabled !== false : null}
                what="document names"
              />
            </div>
          ) : null}

          {sessions.length ? (
            <TableCard title="Sessions" icon={MonitorSmartphone} description="Each sign-in on each computer that day." descriptionAs="info" count={sessions.length} noun="session" scroll="natural">
              <HrDataList
                rows={sessions}
                dense
                frameless
                columns={[
                  { header: 'Computer', mobile: 'title', cell: (row) => row.deviceName },
                  { header: 'In', mobile: 'detail', cell: (row) => <ClockTime value={row.loginAt} /> },
                  { header: 'Out', mobile: 'detail', cell: (row) => <SignedOut session={row} /> },
                  { header: 'Signed in', align: 'right', mobile: 'detail', cell: (row) => <Duration seconds={row.totalSeconds} /> },
                  { header: 'Active', align: 'right', mobile: 'detail', cell: (row) => <Duration seconds={row.activeSeconds} /> },
                  { header: 'Status', align: 'right', mobile: 'aside', cell: (row) => <SessionStatusBadge status={row.status} /> },
                ]}
              />
            </TableCard>
          ) : null}
        </>
      )}

      <MeasurementNotice />
    </div>
  );
}

function SectionTop({ title, info }: { title: string; info: string }) {
  return (
    <CardHeader className="pb-3">
      <div className="flex items-center gap-1.5">
        <CardTitle className="text-base">{title}</CardTitle>
        <InfoTip label={`About “${title}”`}>{info}</InfoTip>
      </div>
    </CardHeader>
  );
}

function DayFigures({ rollup, sessions, today }: { rollup: WindowsDailyActivity | null; sessions: WindowsSession[]; today: boolean }) {
  const totals = rollup ?? { sessionSeconds: 0, activeSeconds: 0, idleSeconds: 0, extendedIdleSeconds: 0, lockedSeconds: 0, offlineSeconds: 0, sessionCount: sessions.length };
  const times: DayRow = rollup ?? { firstLoginAt: sessions[0]?.loginAt ?? null, lastLogoutAt: null, hasUncleanSession: false, correction: null };
  // A session left open on an earlier day is a computer that never said goodbye, not somebody at a desk.
  const signedIn = today && sessions.some((session) => session.status === 'OPEN');
  const { lastLogoutAt, estimated } = dayTimes(times);
  const idle = totals.idleSeconds + totals.extendedIdleSeconds;
  const corrected = times.correction ?? null;

  return (
    <FigureStrip label="The day in figures" columns={6}>
      <Figure
        label="First sign-in"
        value={<FirstIn row={times} />}
        tone={rollup && isLate(rollup) && !corrected?.firstLoginAt ? 'warning' : 'plain'}
        detail={corrected?.firstLoginAt ? `Corrected by ${corrected.correctedByName}` : rollup && isLate(rollup) ? `${rollup.lateByMinutes} min after the expected start` : undefined}
      />
      <Figure
        label="Last sign-out"
        value={signedIn ? 'Still signed in' : <LastOut row={times} />}
        detail={signedIn ? undefined : corrected?.lastLogoutAt ? `Corrected by ${corrected.correctedByName}` : !lastLogoutAt ? 'No sign-out recorded' : estimated ? 'Ended without a sign-out' : undefined}
      />
      <Figure label="Active" value={formatSeconds(totals.activeSeconds)} tone="healthy" detail={share(totals.activeSeconds, totals.sessionSeconds)} info="Time with the keyboard or mouse in use." />
      <Figure label="Idle" value={formatSeconds(idle)} detail={totals.extendedIdleSeconds > 0 ? `${formatSeconds(totals.extendedIdleSeconds)} of it in long breaks` : share(idle, totals.sessionSeconds)} info="Signed in and unlocked, without keyboard or mouse. A meeting, a call and reading on paper all count as idle." />
      <Figure label="Locked" value={formatSeconds(totals.lockedSeconds)} detail={share(totals.lockedSeconds, totals.sessionSeconds)} />
      <Figure
        label="Signed in"
        value={formatSeconds(totals.sessionSeconds)}
        detail={totals.offlineSeconds > 0 ? `${formatSeconds(totals.offlineSeconds)} recorded offline` : `${totals.sessionCount} ${totals.sessionCount === 1 ? 'session' : 'sessions'}`}
      />
    </FigureStrip>
  );
}

/** Drawn when there is something in it, or for whoever could switch the recording on. */
function DetailCard({ title, info, rows, tone, hint, recording, what }: { title: string; info: string; rows: DetailBreakdownRow[]; tone: 'emerald' | 'amber'; hint: (row: DetailBreakdownRow) => string; /** Whether it is recorded for this person; null when the viewer does not set policies. */ recording: boolean | null; what: string }) {
  if (!rows.length && recording === null) return null;
  return (
    <Card className="min-w-0">
      <SectionTop title={title} info={info} />
      <CardContent>
        {rows.length ? (
          <HrBarList rows={rows.map((row) => ({ label: row.label, value: row.activeSeconds, hint: hint(row) }))} valueLabel={(value) => formatSeconds(value)} tone={tone} />
        ) : recording ? (
          <EmptyRows title={`No ${what} recorded this day`} />
        ) : (
          <EmptyRows
            title={`Recording ${what} is switched off`}
            action={
              <Button asChild size="sm" variant="outline">
                <Link href={WINDOWS_AGENT_ROUTES.policies}>Open policies</Link>
              </Button>
            }
          >
            Only people who manage policies see this card while it is empty.
          </EmptyRows>
        )}
      </CardContent>
    </Card>
  );
}

/* ════════════════════════════════════════════════════════════════════════════════════════════
 * Directory of people with activity (§33's "Employee Activity")
 * ════════════════════════════════════════════════════════════════════════════════════════════ */

const EVERY = 'all';
const NO_DEPARTMENT = 'No department';

export function EmployeeActivityDirectory({ initialDate }: { initialDate?: string }) {
  const { viewer, scope, directoryById, loading } = useWindowsAgent();
  const { run, pending } = useWindowsAgentAction();
  const [workDate, setWorkDate] = useDayInAddress(initialDate);
  const [search, setSearch] = useState('');
  const [department, setDepartment] = useState(EVERY);

  const allowed = scope.kind !== 'NONE';
  const days = useWindowsAgentQuery('Loading activity', () => fetchDailyActivity({ scope, fromDate: workDate, toDate: workDate, max: PEOPLE_LIMIT }), [scope.kind, workDate], {
    enabled: allowed && !loading,
  });

  const people = useMemo(
    () =>
      (days.data ?? [])
        .map((row) => {
          const person = directoryById.get(row.userId);
          return { ...row, displayName: row.userName || person?.name || row.userId, employeeNo: person?.employeeNo ?? null, department: row.departmentName ?? person?.departmentName ?? null };
        })
        .sort((left, right) => left.displayName.localeCompare(right.displayName)),
    [days.data, directoryById],
  );
  const departments = useMemo(() => [...new Set(people.map((row) => row.department ?? NO_DEPARTMENT))].sort((left, right) => left.localeCompare(right)), [people]);
  // A department nobody worked in on the new date is no longer among the choices.
  const chosenDepartment = departments.includes(department) ? department : EVERY;

  const rows = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return people.filter(
      (row) =>
        (chosenDepartment === EVERY || (row.department ?? NO_DEPARTMENT) === chosenDepartment) &&
        (!needle || [row.displayName, row.employeeNo, row.department].some((field) => (field ?? '').toLowerCase().includes(needle))),
    );
  }, [people, search, chosenDepartment]);

  const totals = useMemo(
    () =>
      rows.reduce(
        (sum, row) => ({
          signedIn: sum.signedIn + (row.sessionSeconds || 0),
          active: sum.active + (row.activeSeconds || 0),
          idle: sum.idle + (row.idleSeconds || 0) + (row.extendedIdleSeconds || 0),
          locked: sum.locked + (row.lockedSeconds || 0),
          late: sum.late + (isLate(row) ? 1 : 0),
          unclean: sum.unclean + (hasNoSignOut(row) ? 1 : 0),
        }),
        { signedIn: 0, active: 0, idle: 0, locked: 0, late: 0, unclean: 0 },
      ),
    [rows],
  );

  if (loading) return <HrLoader label="Loading activity" />;
  if (!allowed) return <HrAccessDenied what="other people’s activity" />;

  type Row = (typeof rows)[number];
  const hrefOf = (row: Row) => WINDOWS_AGENT_ROUTES.user(row.userId, workDate === todayWorkDate() ? undefined : workDate);

  const columns: HrListColumn<Row>[] = [
    { header: 'Employee', mobile: 'title', cell: (row) => <PersonCell name={row.displayName} href={hrefOf(row)} /> },
    { header: 'Department', mobile: 'detail', cell: (row) => <Value>{row.department}</Value> },
    { header: 'First in', mobile: 'detail', cell: (row) => <FirstIn row={row} /> },
    { header: 'Last out', mobile: 'detail', cell: (row) => <LastOut row={row} /> },
    { header: 'Signed in', align: 'right', mobile: 'detail', cell: (row) => <Duration seconds={row.sessionSeconds} /> },
    { header: 'Active', align: 'right', mobile: 'detail', cell: (row) => <Duration seconds={row.activeSeconds} /> },
    { header: 'Idle', align: 'right', className: 'hidden lg:table-cell', mobile: 'detail', cell: (row) => <Duration seconds={row.idleSeconds + row.extendedIdleSeconds} muted /> },
    { header: 'Locked', align: 'right', className: 'hidden lg:table-cell', mobile: 'detail', cell: (row) => <Duration seconds={row.lockedSeconds} muted /> },
    {
      header: 'Split',
      className: 'hidden w-36 xl:table-cell',
      mobile: 'omit',
      cell: (row) => <ActivityBar activeSeconds={row.activeSeconds} idleSeconds={row.idleSeconds} extendedIdleSeconds={row.extendedIdleSeconds} lockedSeconds={row.lockedSeconds} />,
    },
  ];

  const exportRows = () =>
    run('Excel file saved', () =>
      exportRegister({
        file: `sel-live-employee-activity-${workDate}`,
        title: 'Employee activity',
        columns: [
          { header: 'Date', key: 'date', width: 14 },
          { header: 'Code', key: 'code', width: 12 },
          { header: 'Employee', key: 'employee', width: 28 },
          { header: 'Department', key: 'department', width: 24 },
          { header: 'First in', key: 'in', width: 20, numFmt: EXCEL_TIME },
          { header: 'Last out', key: 'out', width: 20, numFmt: EXCEL_TIME },
          { header: 'Times are', key: 'times', width: 14 },
          { header: 'Signed in', key: 'signedIn', width: 12, numFmt: EXCEL_DURATION },
          { header: 'Active', key: 'active', width: 12, numFmt: EXCEL_DURATION },
          { header: 'Idle', key: 'idle', width: 12, numFmt: EXCEL_DURATION },
          { header: 'Locked', key: 'locked', width: 12, numFmt: EXCEL_DURATION },
          { header: 'Recorded offline', key: 'offline', width: 16, numFmt: EXCEL_DURATION },
        ],
        rows: rows.map((row) => {
          const times = dayTimes(row);
          return {
            date: row.workDate,
            code: row.employeeNo ?? '',
            employee: row.displayName,
            department: row.department ?? '',
            in: excelTime(times.firstLoginAt),
            out: excelTime(times.lastLogoutAt),
            times: row.correction ? 'Corrected' : times.estimated ? 'Estimated out' : 'Recorded',
            signedIn: excelDuration(row.sessionSeconds),
            active: excelDuration(row.activeSeconds),
            idle: excelDuration(row.idleSeconds + row.extendedIdleSeconds),
            locked: excelDuration(row.lockedSeconds),
            offline: excelDuration(row.offlineSeconds),
          };
        }),
        covers: { Date: dayLabel(workDate), Department: chosenDepartment === EVERY ? 'All' : chosenDepartment, Search: search.trim() || 'None' },
        madeBy: viewer.userName,
      }),
    );

  return (
    <div className="min-w-0 space-y-4">
      <AgentHeader title="Employee activity" icon={Users} actions={<DayPicker value={workDate} onChange={setWorkDate} />} />

      <ScopeNotice scope={scope} />
      <LimitNotice shown={days.data?.length ?? 0} limit={PEOPLE_LIMIT} what="people" />

      {days.error ? (
        <LoadFailed error={days.error} onRetry={days.refresh} />
      ) : (
        <>
          {rows.length ? (
            <FigureStrip label="These people in figures" columns={6}>
              <Figure label="People" value={rows.length} detail="With a record that day" />
              <Figure label="Signed in" value={formatSeconds(totals.signedIn)} detail={`${formatSeconds(totals.signedIn / rows.length)} each on average`} />
              <Figure label="Active" value={formatSeconds(totals.active)} tone="healthy" detail={share(totals.active, totals.signedIn)} />
              <Figure label="Idle" value={formatSeconds(totals.idle)} detail={share(totals.idle, totals.signedIn)} />
              <Figure label="Locked" value={formatSeconds(totals.locked)} detail={share(totals.locked, totals.signedIn)} />
              <Figure label="Late starts" value={totals.late} detail={totals.unclean ? `${totals.unclean} ended without a sign-out` : 'Everybody signed out properly'} />
            </FigureStrip>
          ) : null}

          <TableCard
            title={dayLabel(workDate)}
            icon={Users}
            description="One row for each person who signed in to the agent that day, by name. Open a row for the hour-by-hour timeline."
            descriptionAs="info"
            count={days.loading ? undefined : rows.length}
            total={days.loading ? undefined : people.length}
            toolbar={
              <FilterBar
                search={{ value: search, onChange: setSearch, placeholder: 'Name, code or department' }}
                activeCount={chosenDepartment === EVERY ? 0 : 1}
                onClear={() => {
                  setSearch('');
                  setDepartment(EVERY);
                }}
                actions={
                  canExport(viewer, WINDOWS_AGENT_RESOURCES.activity) ? (
                    <Button variant="outline" size="sm" onClick={exportRows} disabled={!rows.length || pending}>
                      <Download className="mr-2 h-4 w-4" aria-hidden />
                      Export
                    </Button>
                  ) : null
                }
              >
                <Select value={chosenDepartment} onValueChange={setDepartment}>
                  <SelectTrigger aria-label="Department" className="text-left [&>span]:truncate">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={EVERY}>All departments</SelectItem>
                    {departments.map((name) => (
                      <SelectItem key={name} value={name}>
                        {name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </FilterBar>
            }
          >
            {days.loading ? (
              <HrLoader />
            ) : (
              <HrDataList
                rows={rows}
                columns={columns}
                dense
                frameless
                cardHref={hrefOf}
                empty={
                  people.length ? (
                    <EmptyRows title="Nobody matches these filters">Clear the search or choose another department.</EmptyRows>
                  ) : (
                    <EmptyRows title={`Nothing recorded on ${dayLabel(workDate)}`}>Nobody you may see signed in to the agent that day. Choose another date, or check on the Devices page that computers are reporting.</EmptyRows>
                  )
                }
              />
            )}
          </TableCard>
        </>
      )}

      <MeasurementNotice />
    </div>
  );
}

/* ════════════════════════════════════════════════════════════════════════════════════════════
 * Session register
 * ════════════════════════════════════════════════════════════════════════════════════════════ */

const SESSION_STATES: { value: WindowsSession['status']; label: string }[] = [
  { value: 'OPEN', label: 'Still open' },
  { value: 'CLOSED', label: 'Signed out' },
  { value: 'UNCLEAN_END', label: 'Ended without a sign-out' },
];

export function SessionsRegister() {
  const { viewer, scope, directoryById, loading } = useWindowsAgent();
  const { run, pending } = useWindowsAgentAction();
  const period = usePeriod('today');
  const [search, setSearch] = useState('');
  const [state, setState] = useState<string>(EVERY);

  const allowed = scope.kind !== 'NONE';
  const sessions = useWindowsAgentQuery('Loading sessions', () => fetchSessions({ scope, fromDate: period.from, toDate: period.to, max: SESSION_LIMIT }), [scope.kind, period.from, period.to], {
    enabled: allowed && !loading,
  });

  const all = useMemo(
    () =>
      (sessions.data ?? [])
        .map((row) => ({ ...row, department: row.departmentName ?? directoryById.get(row.userId)?.departmentName ?? null }))
        .sort((left, right) => right.loginAt.localeCompare(left.loginAt)),
    [sessions.data, directoryById],
  );
  const rows = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return all.filter(
      (row) => (state === EVERY || row.status === state) && (!needle || [row.userName, row.employeeNo, row.deviceName].some((field) => (field ?? '').toLowerCase().includes(needle))),
    );
  }, [all, search, state]);

  if (loading) return <HrLoader label="Loading sessions" />;
  if (!allowed) return <HrAccessDenied what="the session register" />;

  type Row = (typeof rows)[number];
  const hrefOf = (row: Row) => WINDOWS_AGENT_ROUTES.user(row.userId, row.workDate);

  const columns: HrListColumn<Row>[] = [
    { header: 'Employee', mobile: 'title', cell: (row) => <PersonCell name={row.userName} href={hrefOf(row)} /> },
    { header: 'Department', className: 'hidden lg:table-cell', mobile: 'detail', cell: (row) => <Value>{row.department}</Value> },
    { header: 'Date', mobile: 'detail', cell: (row) => <span className="whitespace-nowrap">{dayLabel(row.workDate)}</span> },
    { header: 'Computer', mobile: 'detail', cell: (row) => row.deviceName },
    { header: 'In', mobile: 'detail', cell: (row) => <ClockTime value={row.loginAt} className="whitespace-nowrap" /> },
    { header: 'Out', mobile: 'detail', cell: (row) => <SignedOut session={row} /> },
    { header: 'Signed in', align: 'right', mobile: 'detail', cell: (row) => <Duration seconds={row.totalSeconds} /> },
    { header: 'Active', align: 'right', mobile: 'detail', cell: (row) => <Duration seconds={row.activeSeconds} /> },
    { header: 'How it ended', className: 'hidden xl:table-cell', mobile: 'detail', cell: (row) => <Value>{endedBy(row)}</Value> },
    { header: 'Status', align: 'right', mobile: 'aside', cell: (row) => <SessionStatusBadge status={row.status} /> },
  ];

  const exportRows = () =>
    run('Excel file saved', () =>
      exportRegister({
        file: `sel-live-sessions-${period.from}-to-${period.to}`,
        title: 'Sessions',
        columns: [
          { header: 'Date', key: 'date', width: 14 },
          { header: 'Code', key: 'code', width: 12 },
          { header: 'Employee', key: 'employee', width: 28 },
          { header: 'Department', key: 'department', width: 24 },
          { header: 'Computer', key: 'computer', width: 22 },
          { header: 'In', key: 'in', width: 20, numFmt: EXCEL_TIME },
          { header: 'Out', key: 'out', width: 20, numFmt: EXCEL_TIME },
          { header: 'Out is estimated', key: 'estimated', width: 16 },
          { header: 'Signed in', key: 'signedIn', width: 12, numFmt: EXCEL_DURATION },
          { header: 'Active', key: 'active', width: 12, numFmt: EXCEL_DURATION },
          { header: 'How it ended', key: 'ended', width: 30 },
        ],
        rows: rows.map((row) => ({
          date: row.workDate,
          code: row.employeeNo ?? '',
          employee: row.userName,
          department: row.department ?? '',
          computer: row.deviceName,
          in: excelTime(row.loginAt),
          out: excelTime(row.logoutAt),
          estimated: row.logoutEstimated ? 'Yes' : '',
          signedIn: excelDuration(row.totalSeconds),
          active: excelDuration(row.activeSeconds),
          ended: endedBy(row) ?? 'Still open',
        })),
        covers: {
          Period: `${dayLabel(period.from)} to ${dayLabel(period.to)}`,
          Status: SESSION_STATES.find((entry) => entry.value === state)?.label ?? 'All',
          Search: search.trim() || 'None',
        },
        madeBy: viewer.userName,
        note: 'An estimated out time is the last time the computer reported before it went quiet.',
      }),
    );

  return (
    <div className="min-w-0 space-y-4">
      <AgentHeader title="Sessions" icon={History} />

      <ScopeNotice scope={scope} />
      <LimitNotice shown={sessions.data?.length ?? 0} limit={SESSION_LIMIT} what="sessions" />

      {sessions.error ? <LoadFailed error={sessions.error} onRetry={sessions.refresh} /> : null}

      <TableCard
        title="Session register"
        icon={History}
        description="Every sign-in to the agent and how it ended, newest first. A session ends without a sign-out when the computer lost power, was forced off or stopped reporting; its out time is then an estimate."
        descriptionAs="info"
        count={sessions.loading || sessions.error ? undefined : rows.length}
        total={sessions.loading || sessions.error ? undefined : all.length}
        noun="session"
        toolbar={
          <FilterBar
            search={{ value: search, onChange: setSearch, placeholder: 'Person or computer' }}
            activeCount={(state === EVERY ? 0 : 1) + (period.preset === 'today' ? 0 : 1)}
            onClear={() => {
              setSearch('');
              setState(EVERY);
              period.setPreset('today');
            }}
            actions={
              canExport(viewer, WINDOWS_AGENT_RESOURCES.sessions) ? (
                <Button variant="outline" size="sm" onClick={exportRows} disabled={!rows.length || pending}>
                  <Download className="mr-2 h-4 w-4" aria-hidden />
                  Export
                </Button>
              ) : null
            }
          >
            <PeriodFilter period={period} />
            <Select value={state} onValueChange={setState}>
              <SelectTrigger aria-label="Status" className="text-left [&>span]:truncate">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={EVERY}>Every status</SelectItem>
                {SESSION_STATES.map((entry) => (
                  <SelectItem key={entry.value} value={entry.value}>
                    {entry.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FilterBar>
        }
      >
        {sessions.error ? (
          <EmptyRows title="No sessions to show">The list could not be loaded.</EmptyRows>
        ) : sessions.loading ? (
          <HrLoader />
        ) : (
          <HrDataList
            rows={rows}
            columns={columns}
            dense
            frameless
            cardHref={hrefOf}
            empty={all.length ? <EmptyRows title="No session matches these filters">Clear the search or choose another status.</EmptyRows> : <EmptyRows title="No sessions in this period">Nobody you may see signed in to the agent on these dates.</EmptyRows>}
          />
        )}
      </TableCard>

      <MeasurementNotice />
    </div>
  );
}
