'use client';

import { useMemo, useState } from 'react';
import { collection, getDocs, query, where } from 'firebase/firestore';
import { AlertTriangle, CheckCircle2, Loader2 } from 'lucide-react';
import { db } from '@/lib/firebase';
import { useAuth } from '@/components/auth/AuthProvider';
import { useToast } from '@/hooks/use-toast';
import { buildRecurringCycle, pendingRecurringCycles, recurringObligationId, RP_COLLECTIONS, type RecurringPaymentMaster } from '@/lib/recurring-payments';
import { formatDay } from '@/lib/recurring-payments-analytics';
import { generateMasterCycle, loadManualGenerationContext } from '@/lib/recurring-payments-generation';
import { FormDialog } from '@/components/shared/form-dialog';
import { Button } from '@/components/ui/button';
import { countOf } from './master-utils';

/** The masters a run covers: the same three conditions the nightly run applies. */
const isEligible = (master: RecurringPaymentMaster) => master.status === 'Active' && master.autoGenerationEnabled !== false && Boolean(master.startDate);

interface RunResult {
  generated: number;
  enteredWorkflow: number;
  /** Raised, but the workflow has no first step to put it in. */
  waiting: number;
  /** Raised, but nobody could be assigned — a configuration fault, unlike `waiting`. */
  noAssignee: string[];
  alreadyRaised: number;
  notYetDue: number;
  outsideDates: number;
  failed: Array<{ title: string; reason: string }>;
}

async function generateAll(masters: RecurringPaymentMaster[], organizationId: string, user: { id: string; name?: string }, onProgress: (done: number) => void): Promise<RunResult> {
  // One read pass up front — approval rules, settings, workflow, calendar and every payment id
  // already raised — then each master is checked in memory, so a cycle that already exists costs
  // nothing. The write itself still goes through `generateMasterCycle`, which creates only if
  // absent, so a race with the nightly run can't overwrite anything.
  const [context, existingSnapshot] = await Promise.all([
    loadManualGenerationContext(organizationId, user),
    getDocs(query(collection(db, RP_COLLECTIONS.payments), where('organizationId', '==', organizationId))),
  ]);
  const existingIds = new Set(existingSnapshot.docs.map((item) => item.id));
  const now = new Date();
  const result: RunResult = { generated: 0, enteredWorkflow: 0, waiting: 0, noAssignee: [], alreadyRaised: 0, notYetDue: 0, outsideDates: 0, failed: [] };

  for (const [index, master] of masters.entries()) {
    onProgress(index + 1);
    // Same rule as the daily automation route: every cycle carries its own generation date (expected
    // bill date minus the master's lead time), so this only asks which cycles are already due for
    // creation — catching up on any window that already passed.
    const cycles = pendingRecurringCycles(master, now, context.scheduleOptions);
    if (!cycles.length) {
      // Either the master has no cycle at all right now, or its cycle hasn't reached its lead time.
      if (buildRecurringCycle(master, now, context.scheduleOptions)) result.notYetDue += 1;
      else result.outsideDates += 1;
      continue;
    }
    for (const cycle of cycles) {
      if (existingIds.has(recurringObligationId(organizationId, master.id, cycle.key))) {
        result.alreadyRaised += 1;
        continue;
      }
      try {
        const outcome = await generateMasterCycle(master, cycle, context);
        existingIds.add(outcome.paymentId);
        if (outcome.kind === 'exists') result.alreadyRaised += 1;
        else {
          result.generated += 1;
          if (outcome.activationStage) result.enteredWorkflow += 1;
          else if (outcome.noAssignee) result.noAssignee.push(`${master.title}, ${cycle.label}`);
          else result.waiting += 1;
        }
      } catch (error) {
        // One master's failure must not abandon every master after it.
        result.failed.push({ title: `${master.title}, ${cycle.label}`, reason: error instanceof Error ? error.message : 'Please try again.' });
      }
    }
  }
  return result;
}

/** Raises every payment that is due to be raised: says which first, then what came of it. */
export function GenerateAllDialog({
  open,
  onOpenChange,
  masters,
  generatedIds,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  masters: RecurringPaymentMaster[];
  generatedIds: ReadonlySet<string>;
}) {
  const { user } = useAuth();
  const { toast } = useToast();
  const organizationId = user?.organizationId || 'default';
  const [progress, setProgress] = useState<number | null>(null);
  const [result, setResult] = useState<RunResult | null>(null);
  const running = progress !== null;
  const eligible = useMemo(() => masters.filter(isEligible), [masters]);

  const due = useMemo(() => {
    if (!open) return [];
    const now = new Date();
    return eligible.flatMap((master) =>
      pendingRecurringCycles(master, now)
        .filter((cycle) => !generatedIds.has(recurringObligationId(organizationId, master.id, cycle.key)))
        .map((cycle) => ({ id: `${master.id}-${cycle.key}`, title: master.title, label: cycle.label, dueDate: cycle.dueDate })),
    );
  }, [open, eligible, generatedIds, organizationId]);

  async function run() {
    if (!user) return;
    setProgress(0);
    try {
      setResult(await generateAll(eligible, organizationId, user, setProgress));
    } catch (error) {
      toast({ title: 'No payments were generated', description: error instanceof Error ? error.message : 'Please try again.', variant: 'destructive' });
    } finally {
      setProgress(null);
    }
  }

  const close = (next: boolean) => {
    if (running) return;
    if (!next) setResult(null);
    onOpenChange(next);
  };

  return (
    <FormDialog
      open={open}
      onOpenChange={close}
      title={result ? 'Payments generated' : 'Generate all payments due'}
      size="lg"
      submitting={running}
      footer={
        result ? (
          <Button type="button" onClick={() => close(false)}>Close</Button>
        ) : (
          <>
            <Button type="button" variant="outline" onClick={() => close(false)} disabled={running}>Cancel</Button>
            <Button type="button" onClick={run} disabled={running || !due.length}>
              {running && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
              {running ? `Master ${progress} of ${eligible.length}` : due.length ? `Generate ${countOf(due.length, 'payment')}` : 'Generate'}
            </Button>
          </>
        )
      }
    >
      {result ? (
        <RunSummary result={result} />
      ) : due.length ? (
        <>
          <p className="text-sm">
            {countOf(due.length, 'payment')} will be raised from {countOf(eligible.length, 'active master')} and sent to {due.length === 1 ? 'its' : 'their'} first step. The nightly run does the same.
          </p>
          <ul className="max-h-72 divide-y overflow-y-auto rounded-lg border text-sm">
            {due.map((item) => (
              <li key={item.id} className="flex items-baseline justify-between gap-3 px-3 py-2">
                <span className="min-w-0 truncate" title={`${item.title}, ${item.label}`}>{item.title}, {item.label}</span>
                <span className="shrink-0 text-muted-foreground">Due {formatDay(item.dueDate)}</span>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="text-sm text-muted-foreground">
          {eligible.length ? 'Every payment due by today has already been raised.' : 'No active master has automatic generation switched on.'}
        </p>
      )}
    </FormDialog>
  );
}

function RunSummary({ result }: { result: RunResult }) {
  const lines = [
    [result.enteredWorkflow, 'sent to the first step of the workflow'],
    [result.waiting, 'left as Scheduled, because the workflow has no steps'],
    [result.alreadyRaised, 'already raised before'],
    [result.notYetDue, 'masters not due to raise one yet'],
    [result.outsideDates, 'masters outside their start and end dates'],
  ] as const;
  return (
    <div className="space-y-3 text-sm">
      <p className="flex items-center gap-2 font-medium" role="status">
        <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
        {result.generated ? `${countOf(result.generated, 'payment')} raised` : 'No payment had to be raised'}
      </p>
      <ul className="space-y-1 text-muted-foreground">
        {lines.filter(([count]) => count > 0).map(([count, text]) => (
          <li key={text}><span className="tabular-nums text-foreground">{count}</span> {text}</li>
        ))}
      </ul>
      {result.noAssignee.length > 0 && (
        <Problem title={`${countOf(result.noAssignee.length, 'payment')} raised with nobody to act on ${result.noAssignee.length === 1 ? 'it' : 'them'}. Check the payment owner, or the first step’s people in Settings › Workflow.`} lines={result.noAssignee} />
      )}
      {result.failed.length > 0 && <Problem title={`${result.failed.length} could not be raised`} lines={result.failed.map((item) => `${item.title}: ${item.reason}`)} />}
    </div>
  );
}

function Problem({ title, lines }: { title: string; lines: string[] }) {
  return (
    <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-rose-800" role="alert">
      <p className="flex items-start gap-2 font-medium">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        {title}
      </p>
      <ul className="mt-1 max-h-40 list-disc space-y-0.5 overflow-y-auto pl-10">
        {lines.map((line, index) => <li key={index}>{line}</li>)}
      </ul>
    </div>
  );
}
