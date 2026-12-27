'use client';

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Gauge, MonitorSmartphone, RefreshCw } from 'lucide-react';

import { HrEmptyState, HrLoader } from '@/components/hr/hr-ui';
import { DprFindingsList, type DprFinding } from '@/components/project-management/dpr/reports-parts';
import { ShareChart } from '@/components/server-monitoring/charts';
import { Figure, FigureStrip } from '@/components/server-monitoring/figures';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { hasPermission } from '@/lib/access-control';
import { cn } from '@/lib/utils';
import { WINDOWS_AGENT_RESOURCES, WINDOWS_AGENT_ROUTES, formatSeconds, todayWorkDate, type WindowsSession } from '@/lib/windows-agent';
import { departmentHours, figuresByDay, programsOf, showsOnLiveBoard, totalsOf } from '@/lib/windows-agent-figures';
import { canViewLiveBoard, canViewOwnActivity } from '@/lib/windows-agent-permissions';
import { fetchAppCatalog, fetchDailyActivity, fetchDevices, listenToOpenSessions } from '@/lib/windows-agent-service';
import { DailyHoursChart, DailyPeopleChart } from './charts';
import { PeriodFilter, daysBetween, usePeriod } from './filters';
import { securityOf, useFleetHealth, useTickingNow, useWindowsAgent, useWindowsAgentQuery } from './hooks';
import { AgentHeader, HEALTH_LABELS, LimitNotice, LoadFailed, MeasurementNotice, Notice, ScopeNotice, categoryLabel } from './ui';

/**
 * The module's first page: figures and charts over a period (§48), read from the daily rollups —
 * one small document per person per day, never the raw record of windows (§32).
 *
 * No leaderboard and no ranking of people or departments. §19 asks for measurements rather than
 * judgements, and a list of people sorted by hours is a ranking whether or not it is called one.
 * Programs are ranked, because that is a fact about software; departments are alphabetical.
 *
 * Each part of the page answers for its own read: when one fails, that part says so and the rest
 * stands. A failed read must never look like an office where nobody worked.
 */
export default function WindowsAgentDashboard() {
  const { viewer, loading } = useWindowsAgent();
  const router = useRouter();

  const allowed = hasPermission(viewer.permissions, WINDOWS_AGENT_RESOURCES.dashboard, 'View');
  // The module's tile opens this address for everybody. An employee without the grant still has
  // pages of their own here, so they are taken to them instead of being told they are refused.
  const elsewhere = canViewOwnActivity(viewer) ? WINDOWS_AGENT_ROUTES.myActivity : WINDOWS_AGENT_ROUTES.monitoringPolicy;
  const leaving = !loading && !allowed;
  useEffect(() => {
    if (leaving) router.replace(elsewhere);
  }, [leaving, elsewhere, router]);

  if (loading || leaving) return <HrLoader label="Opening Windows Agent" />;
  return <Dashboard />;
}

/** One document per person per day: a month of a hundred people fits. */
const MAX_DAYS = 4000;
/** A PC that is merely switched off for the night or the weekend is not worth a line. */
const SILENT_DAYS = 3;

const plural = (count: number, one: string, many = `${one}s`) => `${count.toLocaleString('en-IN')} ${count === 1 ? one : many}`;
const duration = (value: number | null) => formatSeconds(value);

function Dashboard() {
  const { viewer, scope, directoryById } = useWindowsAgent();
  const period = usePeriod('7d');
  const today = todayWorkDate();

  const canSeeDevices = hasPermission(viewer.permissions, WINDOWS_AGENT_RESOURCES.devices, 'View');
  const canSeePrograms = hasPermission(viewer.permissions, WINDOWS_AGENT_RESOURCES.applications, 'View');

  const activity = useWindowsAgentQuery(
    'Loading activity',
    () => fetchDailyActivity({ scope, fromDate: period.from, toDate: period.to, max: MAX_DAYS }),
    [scope.kind, period.from, period.to],
  );
  const catalogue = useWindowsAgentQuery('Loading program names', fetchAppCatalog, []);
  const devices = useWindowsAgentQuery('Loading devices', fetchDevices, [], { enabled: canSeeDevices });

  const refresh = () => {
    activity.refresh();
    catalogue.refresh();
    if (canSeeDevices) devices.refresh();
  };
  const busy = activity.loading || activity.refreshing || devices.refreshing;

  return (
    <div className="space-y-4">
      <AgentHeader
        landing
        title="Windows Agent"
        icon={Gauge}
        actions={
          <div className="flex min-w-0 flex-wrap items-center gap-2 max-sm:w-full [&>button[role=combobox]]:h-9 [&>button[role=combobox]]:w-auto [&>button[role=combobox]]:min-w-[10rem] max-sm:[&>button[role=combobox]]:flex-1">
            <PeriodFilter period={period} />
            <Button type="button" variant="outline" size="icon" className="h-9 w-9 shrink-0" aria-label="Refresh" title="Refresh" onClick={refresh} disabled={busy}>
              <RefreshCw className={cn('h-4 w-4', busy && 'animate-spin')} aria-hidden />
            </Button>
          </div>
        }
      />

      <ScopeNotice scope={scope} />
      {scope.kind === 'SELF' || scope.kind === 'NONE' ? (
        <Notice tone="blue" title={scope.kind === 'SELF' ? 'Only your own activity is counted here' : 'No activity is counted here'}>
          Whose activity you may see is granted separately, under Windows Agent, Activity, in Settings, Access Management.
        </Notice>
      ) : null}

      {activity.error ? (
        <LoadFailed error={activity.error} onRetry={activity.refresh} />
      ) : activity.loading || !activity.data ? (
        <Waiting />
      ) : activity.data.length === 0 ? (
        <HrEmptyState
          icon={MonitorSmartphone}
          title={period.from === period.to && period.from === today ? 'No activity recorded yet today' : 'No activity recorded in this period'}
          description={
            devices.data?.length === 0
              ? 'No computer has enrolled yet. Create an enrolment code under Devices, then run the installer on a first computer.'
              : 'Nobody signed in to the agent, or the computers have not reached the server.'
          }
        />
      ) : (
        <Activity
          rows={activity.data}
          from={period.from}
          to={period.to}
          today={today}
          catalogue={catalogue.data ?? []}
          departmentOf={(row) => row.departmentName ?? directoryById.get(row.userId)?.departmentName}
        />
      )}
      {/* Programs still have their built-in names without it, so this is said rather than hiding the charts. */}
      {catalogue.error ? <LoadFailed error={catalogue.error} onRetry={catalogue.refresh} /> : null}

      {canSeeDevices && devices.error ? <LoadFailed error={devices.error} onRetry={devices.refresh} /> : null}
      <WorthChecking
        devices={canSeeDevices ? devices.data : []}
        unreviewed={canSeePrograms ? (catalogue.data ?? []).filter((entry) => entry.autoDiscovered).length : 0}
        unclean={(activity.data ?? []).filter((row) => row.hasUncleanSession).length}
        linkSessions={scope.kind !== 'SELF' && scope.kind !== 'NONE'}
        waiting={activity.loading || catalogue.loading || devices.loading}
        failed={Boolean(activity.error || catalogue.error || devices.error)}
      />

      <MeasurementNotice />
    </div>
  );
}

function Waiting() {
  return (
    <div className="flex flex-col gap-4" aria-busy="true" aria-label="Loading">
      <Skeleton className="h-16 rounded-xl" />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Skeleton className="h-64 rounded-xl" />
        <Skeleton className="h-64 rounded-xl" />
      </div>
    </div>
  );
}

/* ── activity ────────────────────────────────────────────────────────────────────────────────── */

type ActivityRow = Awaited<ReturnType<typeof fetchDailyActivity>>[number];

function Activity({ rows, from, to, today, catalogue, departmentOf }: { rows: ActivityRow[]; from: string; to: string; today: string; catalogue: Awaited<ReturnType<typeof fetchAppCatalog>>; departmentOf: (row: ActivityRow) => string | null | undefined }) {
  const totals = useMemo(() => totalsOf(rows), [rows]);
  const days = useMemo(() => figuresByDay(rows, daysBetween(from, to)), [rows, from, to]);
  const programs = useMemo(() => programsOf(rows, catalogue), [rows, catalogue]);
  const departments = departmentHours(rows, departmentOf);
  const signedInNow = useSignedInNow();

  const oneDay = from === to;
  const inToday = rows.filter((row) => row.workDate === today).length;

  return (
    <>
      <LimitNotice shown={rows.length} limit={MAX_DAYS} what="days of activity" />

      <FigureStrip label="Activity in this period" columns={signedInNow === undefined ? 5 : 6}>
        <Figure label="People signed in" value={totals.people.toLocaleString('en-IN')} detail={!oneDay && to >= today ? `${inToday.toLocaleString('en-IN')} today` : 'in this period'} />
        <Figure label="Active" value={formatSeconds(totals.activeSeconds)} detail={`of ${formatSeconds(totals.sessionSeconds)} signed in`} info="Time with the keyboard or mouse in use. The rest of the time signed in is idle or locked." />
        <Figure label="Average active" value={formatSeconds(totals.averageActiveSeconds)} detail="per person, per day" info="Taken over the days people signed in, so a person on leave does not lower it." />
        <Figure label="Late starts" value={totals.late.toLocaleString('en-IN')} detail={`of ${plural(totals.personDays, 'day')} worked`} info="First sign-ins after the workday start and its grace, both set in Policies." />
        <Figure label="No sign-out" value={totals.unclean.toLocaleString('en-IN')} detail="end time estimated" info="Days with a session that ended without a sign-out, usually a power cut or a forced restart. Its end is taken from the computer’s last report." />
        {signedInNow === undefined ? null : <Figure label="Signed in now" value={signedInNow === null ? 'No data' : signedInNow.toLocaleString('en-IN')} detail="with an open session" />}
      </FigureStrip>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        {oneDay ? (
          <ShareChart
            title="How the day divided"
            info="Active, idle and locked time add up to the time people were signed in."
            parts={[
              { label: 'Active', value: totals.activeSeconds, colour: 's3' },
              { label: 'Idle', value: totals.idleSeconds, colour: 's4' },
              { label: 'Locked', value: totals.lockedSeconds, colour: 'grey' },
            ]}
            format={duration}
          />
        ) : (
          <>
            <DailyHoursChart title="Hours by day" info="Everybody’s hours together. Active, idle and locked time add up to the time people were signed in." days={days} />
            <DailyPeopleChart title="People by day" info="How many people signed in each day, and how many of them after the workday start and its grace." days={days} />
          </>
        )}

        <ShareChart
          title="Programs"
          info="Time in front, idle time included. A program open behind another window is not counted. Programs are ranked; people never are."
          parts={[
            ...programs.programs.map((program) => ({ label: program.name, value: program.seconds })),
            ...(programs.others.count ? [{ label: plural(programs.others.count, 'other program'), value: programs.others.seconds, colour: 'grey' as const }] : []),
          ]}
          of={programs.totalSeconds}
          format={duration}
          empty="No program time recorded"
        />
        <ShareChart
          title="Kinds of program"
          info="The same time by category, as the Applications page classifies each program now. A category describes the software, not the person using it."
          parts={programs.categories.map((entry) => ({ label: categoryLabel(entry.category), value: entry.seconds, colour: entry.category === 'UNCLASSIFIED' ? ('grey' as const) : ('s1' as const) }))}
          of={programs.totalSeconds}
          format={duration}
          empty="No program time recorded"
        />
        {departments.length > 1 ? (
          // The fifth chart of a longer period takes the row, rather than leave a hole beside it.
          <div className={cn('min-w-0', !oneDay && 'xl:col-span-2')}>
            <ShareChart
              title="Active hours by department"
              info="Alphabetical on purpose. Site teams and estimators spend their days very differently, so these hours do not compare one department with another."
              parts={departments.map((department) => ({ label: department.name, value: department.activeSeconds, colour: 's3' as const }))}
              of={null}
              format={duration}
            />
          </div>
        ) : null}
      </div>
    </>
  );
}

/** People with an open session: undefined without the Live Users grant, null until known. */
function useSignedInNow(): number | null | undefined {
  const { viewer, directoryById } = useWindowsAgent();
  const allowed = canViewLiveBoard(viewer);
  const [open, setOpen] = useState<WindowsSession[] | null>(null);

  useEffect(() => {
    if (!allowed) return;
    // A refusal leaves the figure at "No data"; the live board is where it is explained.
    return listenToOpenSessions(setOpen, () => setOpen(null));
  }, [allowed]);

  if (!allowed) return undefined;
  if (open === null) return null;
  const visible = open.filter((session) => showsOnLiveBoard(viewer, { userId: session.userId, departmentId: session.departmentId ?? directoryById.get(session.userId)?.departmentId ?? null }));
  return new Set(visible.map((session) => session.userId)).size;
}

/* ── worth checking ──────────────────────────────────────────────────────────────────────────── */

const openLink = (href: string, label: string): ReactNode => (
  <Button asChild variant="outline" size="sm" className="ml-auto h-7 shrink-0 px-2.5 text-xs">
    <Link href={href} aria-label={label}>
      Open
    </Link>
  </Button>
);

/** What an administrator may have to act on, one line each, with a way to the list behind it. */
function WorthChecking({ devices, unreviewed, unclean, linkSessions, waiting, failed }: { devices: Awaited<ReturnType<typeof fetchDevices>> | undefined; unreviewed: number; unclean: number; linkSessions: boolean; waiting: boolean; failed: boolean }) {
  const { healthOf, error: healthError, retry: retryHealth } = useFleetHealth(Boolean(devices?.length));
  const now = useTickingNow(60_000);

  if (waiting) return <Skeleton className="h-20 rounded-2xl" />;
  // Without these, no old version could be found and slow-reporting computers would look faulty.
  if (healthError) return <LoadFailed error={healthError} onRetry={retryHealth} what="Agent policies and versions, which computers are judged against," />;
  // The failure is said above; what the other reads found is still worth its line.
  devices ??= [];

  const show = (which: string) => `${WINDOWS_AGENT_ROUTES.devices}?show=${which}`;
  const pending = devices.filter((device) => device.status === 'PENDING').length;
  const blocked = devices.filter((device) => device.status === 'BLOCKED').length;
  const inService = devices.filter((device) => device.status === 'ACTIVE' || device.status === 'MAINTENANCE');
  const silentSince = now.getTime() - SILENT_DAYS * 86_400_000;
  const silent = inService.filter((device) => !device.lastHeartbeatAt || Date.parse(device.lastHeartbeatAt) < silentSince).length;
  const faults = inService.map((device) => healthOf(device, now).filter((flag) => flag !== 'NO_HEARTBEAT' && flag !== 'NEVER_REPORTED')).filter((flags) => flags.length > 0);
  const faultKinds = [...new Set(faults.flat())].map((flag) => `${faults.filter((flags) => flags.includes(flag)).length} ${HEALTH_LABELS[flag].label.toLowerCase()}`);
  const failingSecurity = inService.filter((device) => securityOf(device) === 'failing').length;

  const findings: DprFinding[] = [
    ...(pending ? [{ key: 'pending', tone: 'warning' as const, title: `${plural(pending, 'computer')} waiting for approval`, detail: 'Nobody can sign in to the agent on them until they are approved.', action: openLink(show('pending'), 'Open the computers waiting for approval') }] : []),
    ...(silent ? [{ key: 'silent', tone: 'warning' as const, title: `${plural(silent, 'computer')} silent for ${SILENT_DAYS} days or more`, detail: 'Switched off, away from the network, or the agent has stopped. The list also holds computers that are only off right now.', action: openLink(show('problems'), 'Open the computers with agent problems') }] : []),
    ...(faults.length ? [{ key: 'faults', tone: 'warning' as const, title: `${plural(faults.length, 'computer')} with an agent fault`, detail: `${faultKinds.join(', ')}.`, action: openLink(show('problems'), 'Open the computers with agent problems') }] : []),
    ...(blocked ? [{ key: 'blocked', tone: 'info' as const, title: `${plural(blocked, 'computer')} blocked`, detail: 'An administrator stopped the agent there. Nothing is recorded until it is unblocked.', action: openLink(show('blocked'), 'Open the blocked computers') }] : []),
    ...(unreviewed ? [{ key: 'programs', tone: 'info' as const, title: `${plural(unreviewed, 'program')} not reviewed yet`, detail: 'Found on people’s computers. Give each one a category so its time is not left as unclassified.', action: openLink(`${WINDOWS_AGENT_ROUTES.applications}?show=review`, 'Open the programs to review') }] : []),
    ...(unclean ? [{ key: 'unclean', tone: 'info' as const, title: `${plural(unclean, 'day')} without a sign-out`, detail: 'The end time is estimated from the computer’s last report. Usually a power cut or a forced restart.', action: linkSessions ? openLink(WINDOWS_AGENT_ROUTES.sessions, 'Open the session register') : undefined }] : []),
    // Never a warning: no agent build is signed yet, so every computer in the office reports this.
    ...(failingSecurity ? [{ key: 'security', tone: 'info' as const, title: `${failingSecurity} of ${plural(inService.length, 'computer')} report a security check to look at`, detail: 'Agent builds are not signed yet, so every computer reports at least that one. Nobody is stopped from signing in unless that is switched on for the computer.', action: openLink(show('security'), 'Open the computers with security checks to look at') }] : []),
  ];

  // "Nothing stands out" may only be said when everything it speaks for was read.
  if (!findings.length && failed) return null;
  return <DprFindingsList findings={findings} empty="No computer, program or session needs attention." info="Computers and programs as they are now; days without a sign-out are those of the period above." />;
}
