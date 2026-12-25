'use client';

/**
 * Automation Health: is the daily run happening, and has it done its job? When it last ran and runs
 * next, billing cycles with no payment, payments nobody is being asked to work on, approved bills
 * that have not gone to Expenses, and masters that are not generating, each with the reason and what
 * puts it right.
 *
 * The checks follow the run's own rules (`reports/automation-checks.ts`), so what the next run will
 * settle by itself is shown as such and is not counted as a problem.
 */

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Bot, CalendarX2, PauseCircle, Send, Settings2, UserRoundX, type LucideIcon } from 'lucide-react';
import { useAuth } from '@/components/auth/AuthProvider';
import { InfoTip } from '@/components/shared/info-tip';
import { StatusBadge } from '@/components/shared/status-badge';
import { TableCard } from '@/components/shared/table-card';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableEmpty, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useAuthorization } from '@/hooks/useAuthorization';
import { currency, nextAutomationRun, obligationAmountOf, visibleObligations, zonedClock, type PaymentObligation, type RecurringPaymentMaster } from '@/lib/recurring-payments';
import type { RpReassignTarget } from '@/lib/recurring-payments-actions';
import { formatDay, monthlyCommitment } from '@/lib/recurring-payments-analytics';
import type { ExcelSheet } from '@/lib/report-excel';
import { makeIsWorkingDay } from '@/lib/working-hours';
import { useBillSteps, useMaySend } from './expenses/expense-data';
import { SendToExpensesDialog } from './expenses/send-dialogs';
import { ReassignDialog } from './payment-action-dialogs';
import { ReportFrame } from './report-frame';
import { failedIn, isScheduledRun, latestDueRun, missingCycles, runStartedAt, stuckPayments, unsentBills, type StuckPayment } from './reports/automation-checks';
import { Cut, NameLink, formatStamp, paymentHref, plural } from './reports/cells';
import { countColumn, dayColumn, excelDay, excelStamp, moneyColumn, stampColumn, textColumn } from './reports/excel';
import { usePaged } from './reports/paged';
import { useAutomationLogs, useWorkingCalendar } from './reports/use-report-data';
import { RP_PIN_END, RP_PIN_END_HEAD, RP_PIN_START, RP_PIN_START_HEAD, RpFindings, RpStatStrip, type RpFinding } from './rp-ui';
import { useMasters, useObligations, useRpSettings } from './use-rp-data';

const RUNS_SHOWN = 20;
/** Shown in place of "nothing is wrong" when a read failed: an empty list proves nothing then. */
const NOT_CHECKED = 'This could not be checked: some of the data did not load.';
const SETTINGS = '/recurring-payments/settings/automation';
const masterHref = (id: string) => `/recurring-payments/masters/${id}`;

/** Why an existing master raises nothing by itself; `null` when it does. */
function whyIdle(master: RecurringPaymentMaster): string | null {
  if (master.status === 'Draft') return 'Still a draft';
  if (master.status !== 'Active') return master.status === 'Paused' ? 'Paused' : 'Inactive';
  return master.autoGenerationEnabled === false ? 'Automatic raising is off' : null;
}

/** `25 Dec, 06:00`, short enough for a figure. */
const shortStamp = (ms: number) => new Date(ms).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

function ReasonCell({ text, needsAction }: { text: string; needsAction: boolean }) {
  return (
    <TableCell>
      <span className="flex items-start gap-2">
        <StatusBadge tone={needsAction ? 'danger' : 'neutral'} className="shrink-0">{needsAction ? 'Fix' : 'Waiting'}</StatusBadge>
        <span className="min-w-[11rem] max-w-[20rem] text-xs leading-5 [overflow-wrap:anywhere]">{text}</span>
      </span>
    </TableCell>
  );
}

const stop = (event: { stopPropagation: () => void }) => event.stopPropagation();

/** Payments held up, each with the reason and what puts it right. */
function HeldTable({ title, icon, info, rows, visible, pager, ownerOf, fix, empty }: {
  title: string;
  icon: LucideIcon;
  info: string;
  rows: StuckPayment[];
  /** The page shown. */
  visible: StuckPayment[];
  pager: ReactNode;
  ownerOf: (payment: PaymentObligation) => string;
  fix: (row: StuckPayment) => ReactNode;
  empty: string;
}) {
  const router = useRouter();
  return (
    <TableCard title={title} icon={icon} count={rows.length} noun="payment" descriptionAs="info" description={info} scroll="natural" footer={pager}>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className={RP_PIN_START_HEAD}>Payment</TableHead>
            <TableHead>Vendor</TableHead>
            <TableHead>Due</TableHead>
            <TableHead>Owner</TableHead>
            <TableHead className="text-right">Amount</TableHead>
            <TableHead>Why</TableHead>
            <TableHead className={RP_PIN_END_HEAD}><span className="sr-only">Fix</span></TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {visible.map((row) => (
            <TableRow key={row.payment.id} className="cursor-pointer" onClick={() => router.push(paymentHref(row.payment.id))}>
              <TableCell className={RP_PIN_START}><NameLink href={paymentHref(row.payment.id)} name={row.payment.title} className="max-w-[12rem]" /></TableCell>
              <TableCell><Cut text={row.payment.vendorName} className="max-w-[8rem]" /></TableCell>
              <TableCell className="whitespace-nowrap">{formatDay(row.payment.dueDate)}</TableCell>
              <TableCell>{ownerOf(row.payment) ? <Cut text={ownerOf(row.payment)} className="max-w-[8rem]" /> : <StatusBadge tone="warning">No owner</StatusBadge>}</TableCell>
              <TableCell className="whitespace-nowrap text-right">{currency(obligationAmountOf(row.payment))}</TableCell>
              <ReasonCell text={row.why} needsAction={row.needsAction} />
              <TableCell className={RP_PIN_END} onClick={stop}>{fix(row)}</TableCell>
            </TableRow>
          ))}
          {!rows.length && <TableEmpty colSpan={7}>{empty}</TableEmpty>}
        </TableBody>
      </Table>
    </TableCard>
  );
}

export default function AutomationHealthReport() {
  const router = useRouter();
  const { users } = useAuth();
  const { can } = useAuthorization();
  const obligations = useObligations();
  const masters = useMasters();
  const { settings, loading: settingsLoading } = useRpSettings();
  const { steps, loading: stepsLoading } = useBillSteps();
  const maySend = useMaySend();
  const logs = useAutomationLogs();
  const calendar = useWorkingCalendar();
  const [sending, setSending] = useState<PaymentObligation | null>(null);
  const [assigning, setAssigning] = useState<{ payment: PaymentObligation; target: RpReassignTarget } | null>(null);
  // Read again every minute, so "next run" does not go stale on a screen left open.
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(timer);
  }, []);

  const schedule = settings.automation;
  const runs = useMemo(() => [...logs.rows].sort((a, b) => runStartedAt(b) - runStartedAt(a)), [logs.rows]);
  const recent = runs.slice(0, RUNS_SHOWN);
  const lastRun = runs[0];
  const lastScheduled = runs.find(isScheduledRun);
  const dateOf = (ms: number) => zonedClock(new Date(ms), schedule.timezone).date;
  const ranToday = Boolean(lastScheduled) && dateOf(runStartedAt(lastScheduled!)) === dateOf(now.getTime());
  const next = nextAutomationRun(schedule, now, ranToday);
  const due = latestDueRun(schedule, now);
  const missed = !logs.error && due !== null && (!lastScheduled || dateOf(runStartedAt(lastScheduled)) < due);
  const failedRuns = recent.filter((run) => failedIn(run) > 0);

  const cycles = useMemo(
    () =>
      // Without the payments every cycle would look missing.
      calendar && !settingsLoading && !obligations.error
        ? missingCycles(masters.rows, obligations.all, { schedule, lastRun, now, isWorkingDay: makeIsWorkingDay(calendar.workingHours, calendar.holidays) })
        : [],
    [calendar, settingsLoading, masters.rows, obligations.all, obligations.error, schedule, lastRun, now],
  );
  // The stored records: the check has to tell a draft past its date from a payment that is overdue.
  const stuck = useMemo(() => stuckPayments(visibleObligations(obligations.all), steps, schedule), [obligations.all, steps, schedule]);
  const { autoSend } = settings.expense;
  const unsent = useMemo(() => unsentBills(visibleObligations(obligations.all), steps, autoSend), [obligations.all, steps, autoSend]);
  const idle = useMemo(
    () =>
      masters.rows
        .map((master) => ({ master, why: whyIdle(master) }))
        .filter((row): row is { master: RecurringPaymentMaster; why: string } => row.why !== null)
        .sort((a, b) => a.why.localeCompare(b.why) || a.master.title.localeCompare(b.master.title)),
    [masters.rows],
  );

  const failed = obligations.error || masters.error || logs.error;

  const cyclesToFix = cycles.filter((cycle) => cycle.needsAction);
  const stuckToFix = stuck.filter((row) => row.needsAction);
  const unsentToFix = unsent.filter((row) => row.needsAction);
  const active = masters.rows.filter((master) => master.status === 'Active').length;
  const cyclePages = usePaged(cycles, 'cycles', 25);
  const stuckPages = usePaged(stuck, 'stuck', 25);
  const unsentPages = usePaged(unsent, 'unsent', 25);
  const idlePages = usePaged(idle, 'idle', 25);

  const people = useMemo(() => new Map(users.map((user) => [user.id, user.name])), [users]);
  const ownerOf = (payment: PaymentObligation) => (payment.assignedTo ? people.get(payment.assignedTo) || 'Unknown person' : '');
  const mayAssign = can('Reassign', 'Recurring Payments.Payments') || can('Bulk Assign', 'Recurring Payments.Payments');
  const maySettings = can('View', 'Recurring Payments.Settings');

  const findings: RpFinding[] = [
    ...(!schedule.enabled ? [{ key: 'off', tone: 'danger' as const, title: 'Automation is switched off', detail: 'No payments are raised, sent to their first step or reminded about until it is on again' }] : []),
    ...(schedule.enabled && !schedule.runDays.length ? [{ key: 'days', tone: 'danger' as const, title: 'No run days are chosen', detail: 'Automation is on, but there is no day for it to run' }] : []),
    ...(missed ? [{
      key: 'missed', tone: 'danger' as const, title: `The run on ${formatDay(due)} did not happen`,
      detail: lastScheduled ? `The last scheduled run was ${formatStamp(runStartedAt(lastScheduled))}. The scheduler may have stopped calling` : 'No scheduled run is recorded at all. The scheduler may not be set up',
    }] : []),
    ...(lastRun && failedIn(lastRun) > 0 ? [{ key: 'failed', tone: 'danger' as const, title: `The last run skipped ${plural(failedIn(lastRun), 'record')} that failed`, detail: lastRun.errorDetails?.split('\n')[0] || 'No reason was recorded' }] : []),
  ];

  const heldSheet = (name: string, rows: StuckPayment[]): ExcelSheet => ({
    name,
    columns: [textColumn('Payment', 'title', 34), textColumn('Vendor', 'vendor', 26), dayColumn('Due', 'due'), textColumn('Owner', 'owner', 24), moneyColumn('Amount', 'amount'), textColumn('Why', 'why', 60), textColumn('Needs action', 'action', 14)],
    rows: rows.map((row) => ({ title: row.payment.title, vendor: row.payment.vendorName, due: excelDay(row.payment.dueDate), owner: ownerOf(row.payment) || 'No owner', amount: obligationAmountOf(row.payment), why: row.why, action: row.needsAction ? 'Yes' : 'No' })),
  });
  const sheets = (): ExcelSheet[] => [
    {
      name: 'Missing cycles',
      columns: [textColumn('Master', 'title', 34), textColumn('Vendor', 'vendor', 26), textColumn('Cycle', 'cycle', 24), dayColumn('Should be raised', 'raise', 16), dayColumn('Due', 'due'), moneyColumn('Amount', 'amount'), textColumn('Why', 'why', 60), textColumn('Needs action', 'action', 14)],
      rows: cycles.map((cycle) => ({ title: cycle.master.title, vendor: cycle.master.vendorName, cycle: cycle.cycleLabel, raise: excelDay(cycle.generationDate), due: excelDay(cycle.dueDate), amount: Number(cycle.master.amount || 0), why: cycle.why, action: cycle.needsAction ? 'Yes' : 'No' })),
    },
    heldSheet('Payments not moving', stuck),
    heldSheet('Bills not sent', unsent),
    {
      name: 'Masters not generating',
      columns: [textColumn('Master', 'title', 34), textColumn('Vendor', 'vendor', 26), textColumn('Category', 'category', 22), textColumn('Why', 'why', 26), textColumn('Frequency', 'frequency', 14), moneyColumn('Amount', 'amount'), moneyColumn('A month', 'monthly')],
      rows: idle.map(({ master, why }) => ({ title: master.title, vendor: master.vendorName, category: master.category, why, frequency: master.frequency, amount: Number(master.amount || 0), monthly: monthlyCommitment(master) })),
    },
    {
      name: 'Runs',
      columns: [stampColumn('Started', 'started'), textColumn('Run', 'kind', 14), countColumn('Masters checked', 'checked', 16), countColumn('Raised', 'generated'), countColumn('Sent to a step', 'triggered', 14), countColumn('No owner', 'noOwner'), countColumn('Reminders', 'reminders'), countColumn('Failed', 'failed'), textColumn('Status', 'status', 20), textColumn('Failures', 'errors', 60)],
      rows: recent.map((run) => ({
        started: excelStamp(runStartedAt(run)), kind: isScheduledRun(run) ? 'Scheduled' : 'By hand', checked: run.result?.checked ?? run.recordsProcessed ?? null, generated: run.result?.generated ?? null,
        triggered: run.result?.workflowTriggered ?? null, noOwner: run.result?.assigneeMissing ?? null, reminders: run.result?.remindersQueued ?? null, failed: failedIn(run), status: run.status || '', errors: run.errorDetails || '',
      })),
    },
  ];

  const fixLink = (href: string, label: string, title: string) => (
    <Button asChild size="sm" variant="ghost" className="h-8 print:hidden">
      <Link href={href} aria-label={`${label}: ${title}`}>{label}</Link>
    </Button>
  );
  const sendButton = (row: StuckPayment) =>
    maySend ? (
      <Button type="button" size="sm" variant="outline" className="h-8 print:hidden" aria-label={`${row.fixLabel}: ${row.payment.title}`} onClick={() => setSending(row.payment)}>
        {row.fixLabel}
      </Button>
    ) : (
      fixLink(row.fixHref, 'Open', row.payment.title)
    );
  const fixButton = (row: StuckPayment) =>
    row.fix !== 'link' && mayAssign ? (
      <Button type="button" size="sm" variant="outline" className="h-8 print:hidden" aria-label={`${row.fixLabel}: ${row.payment.title}`} onClick={() => setAssigning({ payment: row.payment, target: row.fix === 'owner' ? 'owner' : 'step' })}>
        {row.fixLabel}
      </Button>
    ) : (
      fixLink(row.fixHref, row.fix === 'link' ? row.fixLabel : 'Open', row.payment.title)
    );

  return (
    <ReportFrame
      id="automation-health"
      loading={obligations.loading || masters.loading || settingsLoading || logs.loading || stepsLoading || !calendar}
      error={failed}
      sheets={failed ? undefined : sheets}
      period={`As at ${formatStamp(now.getTime())}`}
      actions={
        maySettings ? (
          <Button asChild variant="outline">
            <Link href={SETTINGS}>
              <Settings2 className="mr-2 h-4 w-4" aria-hidden="true" />
              Automation
            </Link>
          </Button>
        ) : undefined
      }
    >
      <RpStatStrip
        label="Automation"
        figures={[
          { label: 'Last run', value: lastRun ? shortStamp(runStartedAt(lastRun)) : 'None', note: lastRun ? `${isScheduledRun(lastRun) ? 'scheduled' : 'by hand'}, ${lastRun.result?.generated ?? 0} raised` : 'none recorded', accent: '#2a78d6', alert: missed },
          { label: 'Next run', value: next ? `${formatDay(next.date).slice(0, 6)}, ${next.time}` : 'Not set', note: next ? next.weekday : schedule.enabled ? 'no run days' : 'switched off', accent: '#1baf7a', alert: !next, info: `By the schedule in Settings › Automation, in ${schedule.timezone} time.` },
          { label: 'Runs with failures', value: String(failedRuns.length), note: recent.length ? `of the last ${recent.length}` : 'no runs yet', accent: '#e11d48', alert: failedRuns.length > 0, info: 'Runs that could not process at least one master or payment. The rest of the run still went ahead.' },
          { label: 'Missing cycles', value: String(cyclesToFix.length), note: cycles.length > cyclesToFix.length ? `${cycles.length - cyclesToFix.length} more next run` : 'to raise', accent: '#eb6834', alert: cyclesToFix.length > 0, info: 'Billing cycles whose payment should exist by now and does not, and which the next run will not raise by itself.' },
          { label: 'Payments not moving', value: String(stuckToFix.length), note: stuck.length > stuckToFix.length ? `${stuck.length - stuckToFix.length} more next run` : 'to fix', accent: '#7c3aed', alert: stuckToFix.length > 0, info: 'Open payments nobody is being asked to work on: no owner, no due date, or nobody at the step.' },
          { label: 'Bills not sent', value: String(unsentToFix.length), note: unsent.length > unsentToFix.length ? `${unsent.length - unsentToFix.length} more go by themselves` : 'to Expenses', accent: '#0891b2', alert: unsentToFix.length > 0, info: 'Approved bills with no live request in Expenses that will not go there by themselves. Nothing is paid on them until they do.' },
          { label: 'Masters generating', value: String(active - idle.filter((row) => row.master.status === 'Active').length), note: `of ${plural(masters.rows.length, 'master')}`, accent: '#64748b' },
        ]}
      />

      <RpFindings findings={findings} title="The daily run" empty={logs.error ? 'The run history did not load.' : `Running as scheduled${lastRun ? `; the last run raised ${plural(lastRun.result?.generated ?? 0, 'payment')} and sent ${plural(lastRun.result?.remindersQueued ?? 0, 'reminder')}` : ''}.`} />

      <TableCard
        title="Missing cycles"
        icon={CalendarX2}
        count={cycles.length}
        noun="cycle"
        descriptionAs="info"
        description="Cycles of active masters from the past year with no payment. A cycle whose payment was raised and later deleted or cancelled is not missing. Open the master and press Generate now to raise one."
        scroll="natural"
        footer={cyclePages.pager}
      >
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className={RP_PIN_START_HEAD}>Master</TableHead>
              <TableHead>Cycle</TableHead>
              <TableHead>Due</TableHead>
              <TableHead className="text-right">Amount</TableHead>
              <TableHead>Why</TableHead>
              <TableHead className={RP_PIN_END_HEAD}><span className="sr-only">Fix</span></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {cyclePages.visible.map((cycle) => (
              <TableRow key={cycle.id} className="cursor-pointer" onClick={() => router.push(masterHref(cycle.master.id))}>
                <TableCell className={RP_PIN_START}><NameLink href={masterHref(cycle.master.id)} name={cycle.master.title} className="max-w-[12rem]" /></TableCell>
                <TableCell className="whitespace-nowrap">{cycle.cycleLabel}</TableCell>
                <TableCell className="whitespace-nowrap">{formatDay(cycle.dueDate)}</TableCell>
                <TableCell className="whitespace-nowrap text-right">{currency(Number(cycle.master.amount || 0))}</TableCell>
                <ReasonCell text={cycle.why} needsAction={cycle.needsAction} />
                <TableCell className={RP_PIN_END} onClick={stop}>
                  {fixLink(cycle.fixHref, cycle.fixLabel, cycle.master.title)}
                </TableCell>
              </TableRow>
            ))}
            {!cycles.length && <TableEmpty colSpan={6}>{obligations.error || masters.error ? NOT_CHECKED : 'Every cycle that should have a payment has one.'}</TableEmpty>}
          </TableBody>
        </Table>
      </TableCard>

      <HeldTable
        title="Payments not moving"
        icon={UserRoundX}
        info="Open payments that are in nobody’s queue: raised but never sent to a first step, or at a step with nobody on it. Drafts are left out, as they wait for whoever is writing them."
        rows={stuck}
        visible={stuckPages.visible}
        pager={stuckPages.pager}
        ownerOf={ownerOf}
        fix={fixButton}
        empty={obligations.error ? NOT_CHECKED : 'Every open payment is with somebody.'}
      />

      <HeldTable
        title="Approved bills not sent"
        icon={Send}
        info="Bills whose own steps are done and that no live request in Expenses carries. The check runs every 15 minutes and sends what it can; the rest wait for what is written beside them."
        rows={unsent}
        visible={unsentPages.visible}
        pager={unsentPages.pager}
        ownerOf={ownerOf}
        fix={sendButton}
        empty={obligations.error ? NOT_CHECKED : 'Every approved bill is with Expenses.'}
      />

      <TableCard
        title="Masters not generating"
        icon={PauseCircle}
        count={idle.length}
        noun="master"
        descriptionAs="info"
        description="Masters the daily run passes over on purpose. A month is what each would cost on average if it were running."
        scroll="natural"
        footer={idlePages.pager}
      >
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className={RP_PIN_START_HEAD}>Master</TableHead>
              <TableHead>Vendor</TableHead>
              <TableHead>Category</TableHead>
              <TableHead>Why</TableHead>
              <TableHead>Frequency</TableHead>
              <TableHead className="text-right">A month</TableHead>
              <TableHead className={RP_PIN_END_HEAD}><span className="sr-only">Fix</span></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {idlePages.visible.map(({ master, why }) => (
              <TableRow key={master.id} className="cursor-pointer" onClick={() => router.push(masterHref(master.id))}>
                <TableCell className={RP_PIN_START}><NameLink href={masterHref(master.id)} name={master.title} /></TableCell>
                <TableCell><Cut text={master.vendorName} /></TableCell>
                <TableCell><Cut text={master.category} /></TableCell>
                <TableCell className="whitespace-nowrap"><StatusBadge tone={why.startsWith('Automatic') ? 'warning' : 'neutral'}>{why}</StatusBadge></TableCell>
                <TableCell className="whitespace-nowrap">{master.frequency || '—'}</TableCell>
                <TableCell className="whitespace-nowrap text-right">{currency(monthlyCommitment(master))}</TableCell>
                <TableCell className={RP_PIN_END} onClick={stop}>
                  {fixLink(masterHref(master.id), 'Open', master.title)}
                </TableCell>
              </TableRow>
            ))}
            {!idle.length && <TableEmpty colSpan={7}>{masters.error ? NOT_CHECKED : 'Every master is active and generating.'}</TableEmpty>}
          </TableBody>
        </Table>
      </TableCard>

      <TableCard title="Recent runs" icon={Bot} count={recent.length} total={runs.length} noun="run" scroll="natural">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Started</TableHead>
              <TableHead>Run</TableHead>
              <TableHead className="text-right">Masters</TableHead>
              <TableHead className="text-right">Raised</TableHead>
              <TableHead className="text-right">Sent to a step</TableHead>
              <TableHead className="text-right">No owner</TableHead>
              <TableHead className="text-right">Reminders</TableHead>
              <TableHead className="text-right">Failed</TableHead>
              <TableHead>Status</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {recent.map((run) => (
              <TableRow key={run.id}>
                <TableCell className="whitespace-nowrap font-medium">{formatStamp(runStartedAt(run))}</TableCell>
                <TableCell className="whitespace-nowrap">{isScheduledRun(run) ? 'Scheduled' : 'By hand'}</TableCell>
                <TableCell className="text-right">{run.result?.checked ?? run.recordsProcessed ?? '—'}</TableCell>
                <TableCell className="text-right">{run.result?.generated ?? '—'}</TableCell>
                <TableCell className="text-right">{run.result?.workflowTriggered ?? '—'}</TableCell>
                <TableCell className={run.result?.assigneeMissing ? 'text-right font-medium text-rose-700' : 'text-right'}>{run.result?.assigneeMissing ?? '—'}</TableCell>
                <TableCell className="text-right">{run.result?.remindersQueued ?? '—'}</TableCell>
                <TableCell className={failedIn(run) ? 'text-right font-medium text-rose-700' : 'text-right'}>{failedIn(run) || '—'}</TableCell>
                <TableCell>
                  <span className="flex items-center gap-1.5">
                    <StatusBadge status={run.status || 'Unknown'} />
                    {run.errorDetails && (
                      <InfoTip label={`What failed in the run of ${formatStamp(runStartedAt(run))}`}>
                        <span className="block max-h-60 overflow-y-auto whitespace-pre-line [overflow-wrap:anywhere]">{run.errorDetails}</span>
                      </InfoTip>
                    )}
                  </span>
                </TableCell>
              </TableRow>
            ))}
            {!recent.length && <TableEmpty colSpan={9}>No runs are recorded yet.</TableEmpty>}
          </TableBody>
        </Table>
      </TableCard>

      <SendToExpensesDialog
        open={sending !== null}
        onOpenChange={(open) => {
          if (!open) setSending(null);
        }}
        payments={sending ? [sending] : []}
      />
      <ReassignDialog
        open={assigning !== null}
        onOpenChange={(open) => {
          if (!open) setAssigning(null);
        }}
        payments={assigning ? [assigning.payment] : []}
        target={assigning?.target}
      />
    </ReportFrame>
  );
}
