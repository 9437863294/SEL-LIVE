'use client';

/**
 * The attendance register (§21): one row per person per day, with what was recorded and, where an
 * administrator has put a time right, the corrected time marked as such.
 */

import { useMemo, useState } from 'react';
import { CalendarClock } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { HrAccessDenied, HrDataList, HrLoader, type HrListColumn } from '@/components/hr/hr-ui';
import { Figure, FigureStrip } from '@/components/server-monitoring/figures';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { FilterBar } from '@/components/shared/filter-bar';
import { FormDialog } from '@/components/shared/form-dialog';
import { InfoTip } from '@/components/shared/info-tip';
import { TableCard } from '@/components/shared/table-card';
import { WINDOWS_AGENT_RESOURCES, WINDOWS_AGENT_ROUTES, type AttendanceStatus } from '@/lib/windows-agent';
import { canEditAttendance, canExport, canViewAttendance } from '@/lib/windows-agent-permissions';
import {
  attendanceFigures,
  byDayThenName,
  clockLabel,
  clockOfInstant,
  correctionFromClocks,
  minutesOfWorkDay,
  type ReportDay,
} from '@/lib/windows-agent-reports';
import { correctAttendance } from '@/lib/windows-agent-service';
import { EXCEL_DURATION, EXCEL_TIME, excelDuration, excelTime, exportRegister } from './export';
import { PeriodFilter, usePeriod } from './filters';
import { useWindowsAgent, useWindowsAgentAction } from './hooks';
import { ALL, DEFAULT_PERIOD, DepartmentFilter, ExportButton, ReportFigures, ReportNotices, matches, periodText, usePaged, useReportDays } from './report-parts';
import { AgentHeader, AttendanceStatusBadge, ClockTime, Duration, EmptyRows, MeasurementNotice, PersonCell, TimeMark, Value, dayLabel } from './ui';

const STATUSES: AttendanceStatus[] = ['Present', 'Late', 'Short Duration', 'Incomplete Logout', 'Offline Session', 'In Progress'];

const isNextDay = (row: ReportDay) => (row.lastOutMinutes ?? 0) >= 1440;
const correctionTitle = (row: ReportDay, recorded: string | null) =>
  `Recorded ${clockLabel(minutesOfWorkDay(recorded, row.workDate))}. ${row.correction?.correctedByName ?? ''}: ${row.correction?.note ?? ''}`;

/** `inReports` is the same register opened from the Reports page, whose path it then shows. */
export function AttendanceReport({ inReports = false }: { inReports?: boolean }) {
  const { viewer, loading } = useWindowsAgent();
  const { run } = useWindowsAgentAction();
  const allowed = canViewAttendance(viewer);
  const canCorrect = canEditAttendance(viewer);

  const period = usePeriod(DEFAULT_PERIOD);
  const [search, setSearch] = useState('');
  const [department, setDepartment] = useState(ALL);
  const [status, setStatus] = useState<string>(ALL);
  const [correcting, setCorrecting] = useState<ReportDay | null>(null);
  const [removing, setRemoving] = useState<ReportDay | null>(null);

  const report = useReportDays(period, allowed);
  const rows = useMemo(
    () =>
      report.days
        .filter((row) => (department === ALL || row.department === department) && (status === ALL || row.status === status) && matches(search, row.name, row.department))
        .sort(byDayThenName),
    [report.days, department, status, search],
  );
  const figures = useMemo(() => attendanceFigures(rows), [rows]);
  const { visible, pager } = usePaged(rows, `${period.from}|${period.to}|${department}|${status}|${search}`);

  if (loading) return <HrLoader label="Loading attendance" />;
  if (!allowed) return <HrAccessDenied what="the attendance register" />;

  const columns: HrListColumn<ReportDay>[] = [
    { header: 'Date', mobile: 'detail', className: 'whitespace-nowrap', cell: (row) => dayLabel(row.workDate) },
    { header: 'Employee', mobile: 'title', cell: (row) => <PersonCell name={row.name} href={WINDOWS_AGENT_ROUTES.user(row.userId, row.workDate)} /> },
    { header: 'Department', mobile: 'detail', cell: (row) => row.department },
    {
      header: 'First in',
      mobile: 'detail',
      className: 'whitespace-nowrap',
      cell: (row) => (
        <>
          <ClockTime value={row.firstIn} />
          {row.correction?.firstLoginAt ? <TimeMark kind="corrected" title={correctionTitle(row, row.recordedFirstIn)} /> : null}
        </>
      ),
    },
    {
      header: 'Last out',
      mobile: 'detail',
      className: 'whitespace-nowrap',
      cell: (row) => (
        <>
          <ClockTime value={row.lastOut} />
          {row.lastOut && isNextDay(row) ? <span className="ml-1 text-[11px] text-muted-foreground">next day</span> : null}
          {row.correction?.lastLogoutAt ? <TimeMark kind="corrected" title={correctionTitle(row, row.recordedLastOut)} /> : row.estimated && row.lastOut ? <TimeMark kind="estimated" /> : null}
        </>
      ),
    },
    { header: 'Signed in', align: 'right', mobile: 'detail', className: 'whitespace-nowrap', cell: (row) => <Duration seconds={row.sessionSeconds} /> },
    { header: 'Active', align: 'right', mobile: 'detail', className: 'whitespace-nowrap', cell: (row) => <Duration seconds={row.activeSeconds} /> },
    { header: 'Idle', align: 'right', mobile: 'detail', className: 'hidden whitespace-nowrap 2xl:table-cell', cell: (row) => <Duration seconds={row.idleSeconds} muted /> },
    { header: 'Locked', align: 'right', mobile: 'detail', className: 'hidden whitespace-nowrap 2xl:table-cell', cell: (row) => <Duration seconds={row.lockedSeconds} muted /> },
    { header: 'Late by', align: 'right', mobile: 'detail', className: 'whitespace-nowrap tabular-nums', cell: (row) => <Value>{row.late && row.lateByMinutes ? `${row.lateByMinutes} min` : null}</Value> },
    { header: 'Status', mobile: 'aside', cell: (row) => <AttendanceStatusBadge status={row.status} /> },
    ...(canCorrect
      ? [
          {
            header: 'Correction',
            align: 'right' as const,
            mobile: 'footer' as const,
            cell: (row: ReportDay) => (
              <Button type="button" size="sm" variant="ghost" aria-label={`Correct ${row.name}, ${dayLabel(row.workDate)}`} onClick={() => setCorrecting(row)}>
                {row.correction ? 'Change' : 'Correct'}
              </Button>
            ),
          },
        ]
      : []),
  ];

  const filters = (department !== ALL ? 1 : 0) + (status !== ALL ? 1 : 0) + (period.preset !== DEFAULT_PERIOD ? 1 : 0);

  const exportExcel = () =>
    exportRegister({
      file: `attendance-${period.from}-to-${period.to}`,
      title: 'Attendance',
      columns: [
        { header: 'Date', key: 'date', width: 18 },
        { header: 'Employee', key: 'name', width: 28 },
        { header: 'Department', key: 'department', width: 24 },
        { header: 'First in', key: 'firstIn', width: 20, numFmt: EXCEL_TIME },
        { header: 'Last out', key: 'lastOut', width: 20, numFmt: EXCEL_TIME },
        { header: 'Last out is', key: 'lastOutIs', width: 14 },
        { header: 'Signed in', key: 'session', width: 12, numFmt: EXCEL_DURATION },
        { header: 'Active', key: 'active', width: 12, numFmt: EXCEL_DURATION },
        { header: 'Idle', key: 'idle', width: 12, numFmt: EXCEL_DURATION },
        { header: 'Locked', key: 'locked', width: 12, numFmt: EXCEL_DURATION },
        { header: 'Recorded offline', key: 'offline', width: 16, numFmt: EXCEL_DURATION },
        { header: 'Late by (min)', key: 'late', width: 13 },
        { header: 'Computers', key: 'computers', width: 11 },
        { header: 'Status', key: 'status', width: 18 },
        { header: 'Recorded first in', key: 'recordedIn', width: 20, numFmt: EXCEL_TIME },
        { header: 'Recorded last out', key: 'recordedOut', width: 20, numFmt: EXCEL_TIME },
        { header: 'Correction note', key: 'note', width: 40 },
        { header: 'Corrected by', key: 'correctedBy', width: 24 },
      ],
      rows: rows.map((row) => ({
        date: dayLabel(row.workDate),
        name: row.name,
        department: row.department,
        firstIn: excelTime(row.firstIn),
        lastOut: excelTime(row.lastOut),
        lastOutIs: !row.lastOut ? '' : row.correction?.lastLogoutAt ? 'corrected' : row.estimated ? 'estimated' : 'recorded',
        session: excelDuration(row.sessionSeconds),
        active: excelDuration(row.activeSeconds),
        idle: excelDuration(row.idleSeconds),
        locked: excelDuration(row.lockedSeconds),
        offline: excelDuration(row.offlineSeconds),
        late: row.lateByMinutes,
        computers: row.deviceIds.length,
        status: row.status,
        recordedIn: excelTime(row.recordedFirstIn),
        recordedOut: excelTime(row.recordedLastOut),
        note: row.correction?.note ?? '',
        correctedBy: row.correction?.correctedByName ?? '',
      })),
      covers: {
        Period: periodText(period),
        Department: department === ALL ? 'All' : department,
        Status: status === ALL ? 'All' : status,
        Search: search.trim() || 'None',
      },
      madeBy: viewer.userName,
      note: 'An estimated sign-out is the last time the computer reported. Hours are always as recorded; a correction changes the times and the status only.',
    });

  return (
    <div className="space-y-4">
      <AgentHeader
        title="Attendance"
        icon={CalendarClock}
        crumbs={inReports ? [{ label: 'Reports', href: WINDOWS_AGENT_ROUTES.reports }] : []}
        backFallback={inReports ? WINDOWS_AGENT_ROUTES.reports : WINDOWS_AGENT_ROUTES.dashboard}
        actions={canExport(viewer, WINDOWS_AGENT_RESOURCES.attendance) ? <ExportButton rows={rows.length} onExport={exportExcel} /> : null}
      />
      <ReportNotices report={report} />

      <ReportFigures report={report}>
        <FigureStrip label="Attendance in this period" columns={6}>
          <Figure label="Person-days" value={figures.days} detail={`${figures.people} ${figures.people === 1 ? 'person' : 'people'}`} info="One person on one day. The figures follow the filters, and one day can count as both late and short." />
          <Figure label="On time" value={figures.onTime} tone={figures.onTime ? 'healthy' : 'plain'} />
          <Figure label="Late" value={figures.late} detail="after the workday start and its grace" />
          <Figure label="Short" value={figures.short} detail="under a full day; today not counted" />
          <Figure label="No sign-out" value={figures.noSignOut} detail="sign-out estimated" info="The computer stopped reporting without a sign-out: usually a power cut or a forced shutdown. The time shown is the last one it reported." />
          <Figure label="Corrected" value={figures.corrected} detail="by an administrator" />
        </FigureStrip>
      </ReportFigures>

      <TableCard
        title="Attendance register"
        count={rows.length}
        total={report.days.length}
        noun="day"
        descriptionAs="info"
        description="Built from sign-ins on company computers. It does not replace the HR attendance system: a day worked away from a computer is not here."
        toolbar={
          <FilterBar
            search={{ value: search, onChange: setSearch, placeholder: 'Name or department' }}
            activeCount={filters}
            onClear={() => {
              setSearch('');
              setDepartment(ALL);
              setStatus(ALL);
              period.setPreset(DEFAULT_PERIOD);
            }}
          >
            <PeriodFilter period={period} />
            <DepartmentFilter days={report.days} value={department} onChange={setDepartment} />
            <Select value={status} onValueChange={setStatus}>
              <SelectTrigger aria-label="Status" className="text-left">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>All statuses</SelectItem>
                {STATUSES.map((entry) => (
                  <SelectItem key={entry} value={entry}>
                    {entry}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FilterBar>
        }
        footer={pager}
      >
        {report.loading ? (
          <HrLoader />
        ) : (
          <HrDataList
            rows={visible}
            columns={columns}
            dense
            frameless
            cardHref={(row) => WINDOWS_AGENT_ROUTES.user(row.userId, row.workDate)}
            empty={
              report.error ? (
                <EmptyRows title="Not loaded" />
              ) : report.days.length ? (
                <EmptyRows title="No day matches these filters">Clear a filter or the search to see more.</EmptyRows>
              ) : (
                <EmptyRows title="Nothing recorded in this period">Nobody you can see signed in on a company computer on these days.</EmptyRows>
              )
            }
          />
        )}
      </TableCard>

      <MeasurementNotice />

      {correcting ? (
        <CorrectionDialog
          key={correcting.id}
          row={correcting}
          onClose={() => setCorrecting(null)}
          onRemove={() => {
            setRemoving(correcting);
            setCorrecting(null);
          }}
          onSaved={() => {
            setCorrecting(null);
            report.refresh();
          }}
        />
      ) : null}
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => (open ? undefined : setRemoving(null))}
        destructive
        title="Remove this correction?"
        description={removing ? `${removing.name}, ${dayLabel(removing.workDate)}: the recorded times are used again. The audit log keeps both.` : undefined}
        confirmLabel="Remove correction"
        onConfirm={async () => {
          const row = removing;
          if (!row) return;
          const ok = await run('Correction removed', () =>
            correctAttendance({ userId: row.userId, workDate: row.workDate, firstLoginAt: null, lastLogoutAt: null, note: 'Correction removed', clear: true }),
          );
          // Kept open for another try; the reason is already on screen.
          if (!ok) throw new Error('The correction was not removed.');
          report.refresh();
        }}
      />
    </div>
  );
}

/* ── one day's correction ────────────────────────────────────────────────────────────────────── */

function CorrectionDialog({ row, onClose, onRemove, onSaved }: { row: ReportDay; onClose: () => void; onRemove: () => void; onSaved: () => void }) {
  const { run, pending } = useWindowsAgentAction();
  const [signIn, setSignIn] = useState(() => clockOfInstant(row.correction?.firstLoginAt));
  const [signOut, setSignOut] = useState(() => clockOfInstant(row.correction?.lastLogoutAt));
  const [note, setNote] = useState(row.correction?.note ?? '');

  const draft = correctionFromClocks({ workDate: row.workDate, signIn, signOut, recordedFirstIn: row.recordedFirstIn, recordedLastOut: row.recordedLastOut });
  const recordedOut = minutesOfWorkDay(row.recordedLastOut, row.workDate);

  return (
    <FormDialog
      open
      onOpenChange={(open) => (open ? undefined : onClose())}
      size="md"
      title={`Correct ${row.name}`}
      description={dayLabel(row.workDate)}
      submitting={pending}
      onSubmit={async () => {
        if (draft.problem || !note.trim()) return;
        const ok = await run('Attendance corrected', () =>
          correctAttendance({ userId: row.userId, workDate: row.workDate, firstLoginAt: draft.firstLoginAt, lastLogoutAt: draft.lastLogoutAt, note: note.trim() }),
        );
        if (ok) onSaved();
      }}
      footer={
        <>
          {row.correction ? (
            <Button type="button" variant="ghost" className="text-destructive sm:mr-auto" disabled={pending} onClick={onRemove}>
              Remove correction
            </Button>
          ) : null}
          <Button type="button" variant="outline" disabled={pending} onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={pending || draft.problem !== null || !note.trim()}>
            Save correction
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <div className="flex items-center gap-1.5 h-5">
            <Label htmlFor="wa-correct-in">Sign-in</Label>
            <InfoTip label="About the corrected times">
              India time. Leave a time empty to keep the recorded one. The recorded times and hours are never changed: the register shows the corrected time and marks it.
            </InfoTip>
          </div>
          <Input id="wa-correct-in" type="time" value={signIn} onChange={(event) => setSignIn(event.target.value)} />
          <p className="text-xs text-muted-foreground">Recorded: {clockLabel(minutesOfWorkDay(row.recordedFirstIn, row.workDate))}</p>
        </div>
        <div className="space-y-1.5">
          <div className="flex h-5 items-center">
            <Label htmlFor="wa-correct-out">Sign-out</Label>
          </div>
          <Input id="wa-correct-out" type="time" value={signOut} onChange={(event) => setSignOut(event.target.value)} />
          <p className="text-xs text-muted-foreground">
            Recorded: {clockLabel(recordedOut)}
            {recordedOut !== null && row.estimated ? ', estimated' : ''}
          </p>
        </div>
      </div>
      {draft.nextDay && !draft.problem ? <p className="text-sm font-medium text-sky-700">The sign-out is saved as the next morning.</p> : null}
      {(signIn || signOut) && draft.problem ? (
        <p className="text-sm text-destructive" role="alert">
          {draft.problem}
        </p>
      ) : null}
      <div className="space-y-1.5">
        <Label htmlFor="wa-correct-note">Reason</Label>
        <Textarea id="wa-correct-note" value={note} onChange={(event) => setNote(event.target.value)} rows={3} maxLength={500} required placeholder="Power cut at 1 pm; worked until 6 pm" />
        <p className="text-xs text-muted-foreground">Required. It is shown with the corrected time and kept in the audit log.</p>
      </div>
    </FormDialog>
  );
}
