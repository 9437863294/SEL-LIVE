'use client';

/** The scheduler's record: the next run, the last ones, and a run by hand. */

import { useEffect, useMemo, useState } from 'react';
import { collection, getDocs, onSnapshot, query, where } from 'firebase/firestore';
import { History, Loader2, Play } from 'lucide-react';
import { useAuth } from '@/components/auth/AuthProvider';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { FormDialog } from '@/components/shared/form-dialog';
import { StatusBadge } from '@/components/shared/status-badge';
import { TableCard } from '@/components/shared/table-card';
import { SettingsNotice } from '@/components/settings/settings-ui';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableEmpty, TableHead, TableHeader, TableLoading, TableRow } from '@/components/ui/table';
import { useAuthorization } from '@/hooks/useAuthorization';
import { useToast } from '@/hooks/use-toast';
import { auth, db } from '@/lib/firebase';
import {
  isAwaitingFirstStep,
  loadWorkingCalendar,
  nextAutomationRun,
  parseRunTime,
  pendingRecurringCycles,
  recurringObligationId,
  RP_COLLECTIONS,
  zonedClock,
  type PaymentObligation,
  type RecurringPaymentMaster,
  type RecurringPaymentSettings,
} from '@/lib/recurring-payments';
import { formatDay } from '@/lib/recurring-payments-analytics';
import { isAutoSendable } from '@/lib/recurring-payments-expense';
import { makeIsWorkingDay } from '@/lib/working-hours';
import { RpStatStrip, useRpSeries, type RpFigure } from './rp-ui';
import { plural } from './settings/settings-summary';

/** The job name the scheduled run logs itself under (`api/recurring-payments/generate`). */
const SCHEDULED_JOB = 'Scheduled automation run';
const SHOWN = 20;
/** How late today's run may be before the page says so: the scheduler ticks every 15 minutes, and may skip one. */
const LATE_AFTER_MINUTES = 60;

interface RunLog {
  id: string;
  jobName?: string;
  startedAt?: unknown;
  createdAt?: unknown;
  recordsProcessed?: number;
  failureCount?: number;
  status?: string;
  errorDetails?: string;
  result?: { generated?: number; workflowTriggered?: number; remindersQueued?: number; assigneeMissing?: number; failed?: number };
}

interface RunResult {
  generated?: number;
  workflowTriggered?: number;
  remindersQueued?: number;
  assigneeMissing?: number;
  failed?: number;
  /** Requests raised in Expenses, approved bills that could not be, and payments whose standing there changed. */
  expenseRequestsRaised?: number;
  expenseRequestsHeld?: number;
  paymentsUpdated?: number;
  error?: string;
}

interface RunPreview {
  toRaise: number;
  toStart: number;
  /** Approved bills with no request in Expenses yet. */
  toSend: number;
}

function millisOf(value: unknown): number {
  const timestamp = value as { toDate?: () => Date; seconds?: number } | null | undefined;
  if (timestamp?.toDate) return timestamp.toDate().getTime();
  return Number(timestamp?.seconds || 0) * 1000;
}
const startedAt = (log: RunLog) => millisOf(log.startedAt || log.createdAt);
const formatTime = (millis: number) =>
  millis ? new Date(millis).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : 'Not recorded';

/**
 * The organization's runs, newest first; null until they load.
 *
 * Older scheduled runs swept every organization in one pass and were logged against 'all', so both
 * are read. Two queries, not one `in`: where the security rules scope reads to the caller's own
 * organization, an `in` spanning 'all' fails as a whole and takes the organization's history with
 * it. Sorted after the fetch: a server-side limit without an order took an arbitrary slice, and an
 * order would need a composite index deployed.
 */
function useRunLogs(organizationId: string) {
  const [own, setOwn] = useState<{ organizationId: string; rows: RunLog[]; failed: boolean } | null>(null);
  const [shared, setShared] = useState<RunLog[]>([]);
  useEffect(() => {
    const subscribe = (scope: string, apply: (rows: RunLog[], failed: boolean) => void) =>
      onSnapshot(
        query(collection(db, RP_COLLECTIONS.automationLogs), where('organizationId', '==', scope)),
        (snapshot) => apply(snapshot.docs.map((item) => ({ id: item.id, ...item.data() }) as RunLog), false),
        () => apply([], true),
      );
    const stopOwn = subscribe(organizationId, (rows, failed) => setOwn({ organizationId, rows, failed }));
    const stopShared = subscribe('all', (rows) => setShared(rows));
    return () => {
      stopOwn();
      stopShared();
    };
  }, [organizationId]);
  const current = own?.organizationId === organizationId ? own : null;
  const logs = useMemo(() => (current ? [...current.rows, ...shared].sort((a, b) => startedAt(b) - startedAt(a)) : null), [current, shared]);
  return { logs, failed: current?.failed ?? false };
}

/** What a run would raise and start now, counted the way the run itself counts. */
async function previewRun(organizationId: string): Promise<RunPreview> {
  const mine = where('organizationId', '==', organizationId);
  const [masterSnap, paymentSnap, calendar] = await Promise.all([
    getDocs(query(collection(db, RP_COLLECTIONS.masters), mine)),
    getDocs(query(collection(db, RP_COLLECTIONS.payments), mine)),
    loadWorkingCalendar(),
  ]);
  const isWorkingDay = makeIsWorkingDay(calendar.workingHours, calendar.holidays);
  const existing = new Set(paymentSnap.docs.map((item) => item.id));
  let toRaise = 0;
  for (const item of masterSnap.docs) {
    const master = { id: item.id, ...item.data() } as RecurringPaymentMaster;
    if (master.deleted || master.status !== 'Active' || master.autoGenerationEnabled === false || !master.startDate) continue;
    toRaise += pendingRecurringCycles(master, new Date(), { isWorkingDay })
      .filter((cycle) => !existing.has(recurringObligationId(organizationId, item.id, cycle.key))).length;
  }
  const payments = paymentSnap.docs.map((item) => item.data() as PaymentObligation);
  const toSend = payments.filter(isAutoSendable).length;
  const toStart = payments.filter(isAwaitingFirstStep).length;
  return { toRaise, toStart, toSend };
}

export default function AutomationOperations({ automation, sendsBills }: { automation: RecurringPaymentSettings['automation']; /** Approved bills go to Expenses by themselves. */ sendsBills: boolean }) {
  const { user } = useAuth();
  const { can } = useAuthorization();
  const { toast } = useToast();
  const series = useRpSeries();
  const organizationId = user?.organizationId || 'default';
  const canRun = can('Manage Automation', 'Recurring Payments.Settings') || can('Edit', 'Recurring Payments.Settings');
  const { logs, failed: logsFailed } = useRunLogs(organizationId);
  const [confirming, setConfirming] = useState(false);
  const [preview, setPreview] = useState<RunPreview | 'loading' | 'failed'>('loading');
  const [problemsOf, setProblemsOf] = useState<RunLog | null>(null);

  const now = new Date();
  const clock = zonedClock(now, automation.timezone);
  const ranToday = (logs ?? []).some((log) => log.jobName === SCHEDULED_JOB && startedAt(log) > 0 && zonedClock(new Date(startedAt(log)), automation.timezone).date === clock.date);
  const next = nextAutomationRun(automation, now, ranToday);
  const runAt = parseRunTime(automation.runTime);
  const isLate = Boolean(
    logs && !logsFailed && automation.enabled && automation.runDays.includes(clock.weekday) && !ranToday && runAt !== null && clock.minutes > runAt + LATE_AFTER_MINUTES,
  );
  const last = logs?.[0];

  const figures: RpFigure[] = [
    { label: 'Next automatic run', accent: series.blue, value: !logs ? '…' : next ? `${formatDay(next.date)}, ${next.time}` : 'None', note: next ? next.weekday : automation.enabled ? 'No run day is chosen' : 'Automatic runs are off' },
    { label: 'Last run', accent: series.muted, value: !logs ? '…' : last ? formatTime(startedAt(last)) : 'None yet', note: last ? (last.jobName === SCHEDULED_JOB ? 'Automatic' : 'By hand') : undefined },
    { label: 'Payments raised', accent: series.aqua, value: last?.result?.generated ?? '—', note: 'In the last run' },
    { label: 'Problems', accent: series.orange, value: last ? last.failureCount ?? 0 : '—', note: 'In the last run', alert: Number(last?.failureCount) > 0, info: 'Records that could not be worked, and payments with nobody to give the first step to.' },
  ];

  function askToRun() {
    setPreview('loading');
    setConfirming(true);
    previewRun(organizationId).then(setPreview, () => setPreview('failed'));
  }

  async function run() {
    if (!canRun) return;
    try {
      const token = await auth.currentUser?.getIdToken();
      if (!token) throw new Error('Please sign in again.');
      const response = await fetch('/api/recurring-payments/generate', { method: 'POST', headers: { Authorization: `Bearer ${token}` } });
      const result = (await response.json().catch(() => ({}))) as RunResult;
      if (!response.ok) throw new Error(result.error || 'The server could not finish the run. The run history shows what it managed.');
      toast({
        title: 'Run finished',
        description:
          `${plural(result.generated ?? 0, 'payment')} raised, ${result.workflowTriggered ?? 0} started, ${plural(result.remindersQueued ?? 0, 'reminder')}.`
          + ` ${plural(result.expenseRequestsRaised ?? 0, 'bill')} sent to Expenses, ${plural(result.paymentsUpdated ?? 0, 'payment')} brought up to date from there.`
          + (result.expenseRequestsHeld ? ` ${plural(result.expenseRequestsHeld, 'approved bill')} could not be sent; Expense Requests says why.` : '')
          + (result.assigneeMissing ? ` ${plural(result.assigneeMissing, 'payment')} could not start: nobody is assigned.` : '')
          + (result.failed ? ` ${plural(result.failed, 'record')} failed; the run history says why.` : ''),
        variant: result.assigneeMissing || result.failed || result.expenseRequestsHeld ? 'destructive' : undefined,
      });
    } catch (error) {
      toast({ title: 'The run failed', description: error instanceof Error ? error.message : 'Please try again.', variant: 'destructive' });
    }
  }

  return (
    <>
      <RpStatStrip label="Automatic runs" figures={figures} />
      {isLate && (
        <SettingsNotice tone="warning" title="Today’s automatic run has not happened">
          It was due at {automation.runTime}. The scheduler may be delayed, or may have stopped. Run now does the same work.
        </SettingsNotice>
      )}
      <TableCard
        icon={History}
        title="Run history"
        description={`The last ${SHOWN} runs, automatic and by hand.`}
        descriptionAs="info"
        scroll="natural"
        actions={
          canRun ? (
            <Button variant="outline" onClick={askToRun}>
              <Play className="mr-2 h-4 w-4" aria-hidden="true" /> Run now
            </Button>
          ) : undefined
        }
      >
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Started</TableHead>
              <TableHead>Run</TableHead>
              <TableHead className="text-right">Masters checked</TableHead>
              <TableHead className="text-right">Payments raised</TableHead>
              <TableHead className="text-right">Workflows started</TableHead>
              <TableHead className="text-right">Reminders</TableHead>
              <TableHead className="text-right">Problems</TableHead>
              <TableHead>Result</TableHead>
              <TableHead><span className="sr-only">Details</span></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {!logs && <TableLoading colSpan={9} rows={4} />}
            {logs?.slice(0, SHOWN).map((log) => (
              <TableRow key={log.id}>
                <TableCell className="whitespace-nowrap">{formatTime(startedAt(log))}</TableCell>
                <TableCell>{log.jobName === SCHEDULED_JOB ? 'Automatic' : log.jobName === 'Manual organization automation run' ? 'By hand' : log.jobName || 'Not recorded'}</TableCell>
                <TableCell className="text-right tabular-nums">{log.recordsProcessed ?? 0}</TableCell>
                <TableCell className="text-right tabular-nums">{log.result?.generated ?? '—'}</TableCell>
                <TableCell className="text-right tabular-nums">{log.result?.workflowTriggered ?? '—'}</TableCell>
                <TableCell className="text-right tabular-nums">{log.result?.remindersQueued ?? '—'}</TableCell>
                <TableCell className="text-right tabular-nums">{log.failureCount ?? 0}</TableCell>
                <TableCell><StatusBadge status={log.status || 'Unknown'} /></TableCell>
                <TableCell className="text-right">
                  {(log.errorDetails || Number(log.result?.assigneeMissing) > 0) && (
                    <Button variant="ghost" size="sm" onClick={() => setProblemsOf(log)}>What went wrong</Button>
                  )}
                </TableCell>
              </TableRow>
            ))}
            {logs && !logs.length && <TableEmpty colSpan={9}>{logsFailed ? 'The run history could not be loaded.' : 'No run has been recorded yet.'}</TableEmpty>}
          </TableBody>
        </Table>
      </TableCard>

      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title="Run the automation now?"
        description="It does today’s automatic work for the whole organisation at once. Nothing is raised or sent twice."
        confirmLabel="Run now"
        onConfirm={run}
      >
        <ul className="list-disc space-y-1 pl-5 text-sm" aria-live="polite">
          {preview === 'loading' && (
            <li className="flex list-none items-center gap-2 text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Counting what is due…</li>
          )}
          {!automation.enabled ? (
            <li>No payment is raised, because automatic runs are off. Use Generate all on the masters page for that.</li>
          ) : preview === 'failed' ? (
            <li>Raises every payment whose time has come. How many could not be counted.</li>
          ) : preview !== 'loading' ? (
            <li>Raises {plural(preview.toRaise, 'payment')} whose time has come.</li>
          ) : null}
          {preview !== 'loading' && preview !== 'failed' && (
            <li>
              {preview.toStart ? `Starts the workflow of ${plural(preview.toStart, 'payment')} still waiting at Scheduled, where somebody is assigned.` : 'No other payment is waiting to start its workflow.'}
            </li>
          )}
          <li>Tells the people on the first step about each payment that starts.</li>
          <li>
            {!sendsBills
              ? 'No approved bill is sent to Expenses, because Payment through Expenses is set to wait for somebody.'
              : preview === 'loading' || preview === 'failed'
                ? 'Sends every approved bill that has no request in Expenses yet.'
                : preview.toSend
                  ? `Sends ${plural(preview.toSend, 'approved bill')} to Expenses, where nothing is missing.`
                  : 'No approved bill is waiting to be sent to Expenses.'}
          </li>
          <li>Reads back from Expenses what has been paid, part paid or cancelled.</li>
          <li>Sends today’s reminders to owners who have not had one today.</li>
        </ul>
      </ConfirmDialog>

      {problemsOf && (
        <FormDialog open onOpenChange={(open) => !open && setProblemsOf(null)} size="lg" title={`Problems in the run of ${formatTime(startedAt(problemsOf))}`} cancelLabel="Close">
          {Number(problemsOf.result?.assigneeMissing) > 0 && (
            <p className="text-sm">
              {plural(problemsOf.result!.assigneeMissing!, 'payment')} could not start: no owner on the master, and nobody on the first step. The Automation Health report lists them.
            </p>
          )}
          {problemsOf.errorDetails && <pre className="max-h-80 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-muted p-3 text-xs">{problemsOf.errorDetails}</pre>}
        </FormDialog>
      )}
    </>
  );
}
