'use client';

/**
 * What waits for the signed-in person in Daily Requisition, one cell a step: how many, how much, how
 * many are past the step's turnaround and how long the oldest has waited, each leading to the step's
 * own page. The dashboard shows it above its figures, and in their place to someone who works a step
 * by assignment and holds no role that opens the dashboard.
 */

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { collection, onSnapshot, query, where, type Query } from 'firebase/firestore';
import { formatDistanceToNowStrict } from 'date-fns';
import { UserRound } from 'lucide-react';

import { inrShort } from '@/components/daily-requisition/dashboard-overview';
import { dailyStepNameProblem, dailyStepSlug } from '@/components/daily-requisition/nav';
import { useNow, useStepDeadlines } from '@/components/daily-requisition/step-deadline';
import { placeSteps, stepNamesUser, waitingForUser, waitingStatusesAt, type WaitingAtStep } from '@/lib/daily-requisition-flow';
import { db } from '@/lib/firebase';
import type { DailyRequisitionEntry, WorkflowStep } from '@/lib/types';
import { cn } from '@/lib/utils';

/**
 * The requisitions that could be waiting for a person who cannot read the whole register: held by
 * them, handed to them, or at a stage that names them. Null until all of it is read.
 */
export function useMyWaitingEntries(steps: WorkflowStep[], userId: string, enabled: boolean): DailyRequisitionEntry[] | null {
  /** What waits at the finance stages that name them; the rules let those people read the register. */
  const namedStatuses = useMemo(() => {
    const placed = placeSteps(steps);
    const named = placed.filter((p) => p.roles.length > 0 && stepNamesUser(p.step, userId));
    return [...new Set(named.flatMap((p) => waitingStatusesAt(placed, p.index)))].sort().join('|');
  }, [steps, userId]);
  const [parts, setParts] = useState<Record<string, DailyRequisitionEntry[]>>({});

  useEffect(() => {
    if (!enabled || !userId) return;
    const register = collection(db, 'dailyRequisitions');
    const sources: Record<string, Query> = {
      held: query(register, where('heldAssignees', 'array-contains', userId)),
      handed: query(register, where('assignedTo', 'array-contains', userId)),
      ...(namedStatuses ? { named: query(register, where('status', 'in', namedStatuses.split('|'))) } : {}),
    };
    const stops = Object.entries(sources).map(([key, source]) =>
      onSnapshot(
        source,
        (snap) => setParts((current) => ({ ...current, [key]: snap.docs.map((d) => ({ ...(d.data() as DailyRequisitionEntry), id: d.id })) })),
        (error) => {
          console.error('Could not read what is waiting for you:', error);
          setParts((current) => ({ ...current, [key]: current[key] ?? [] }));
        },
      ),
    );
    return () => stops.forEach((stop) => stop());
  }, [enabled, userId, namedStatuses]);

  return useMemo(() => {
    const wanted = ['held', 'handed', ...(namedStatuses ? ['named'] : [])];
    if (wanted.some((key) => !parts[key])) return null;
    return [...new Map(wanted.flatMap((key) => parts[key]).map((entry) => [entry.id, entry])).values()];
  }, [parts, namedStatuses]);
}

function WaitingCell({ waiting, tat }: { waiting: WaitingAtStep; tat: number }) {
  const now = useNow();
  const deadlineOf = useStepDeadlines(tat);
  const late = waiting.since.filter((since) => {
    const deadline = deadlineOf(since);
    return deadline !== null && deadline < now;
  }).length;
  const oldest = waiting.since.length > 0 ? Math.min(...waiting.since) : null;
  const body = (
    <>
      <span className="block truncate text-xs font-medium text-muted-foreground" title={waiting.stepName}>
        {waiting.stepName}
      </span>
      <span className="mt-0.5 flex flex-wrap items-baseline gap-x-2">
        <b className="text-xl font-bold leading-tight tabular-nums text-foreground">{waiting.count.toLocaleString('en-IN')}</b>
        <span className="text-sm font-semibold tabular-nums text-muted-foreground">{inrShort(waiting.amount)}</span>
      </span>
      <span className="mt-0.5 block truncate text-xs text-muted-foreground">
        {late > 0 ? <b className="font-semibold text-red-600">{late.toLocaleString('en-IN')} overdue</b> : null}
        {late > 0 && oldest !== null ? ' · ' : null}
        {oldest !== null ? `oldest ${formatDistanceToNowStrict(oldest)}` : null}
      </span>
    </>
  );
  const classes = 'min-w-0 bg-card px-4 py-2.5 sm:px-5';
  // A step whose name clashes with another page has no page of its own to open.
  if (dailyStepNameProblem(waiting.stepName)) return <div className={classes}>{body}</div>;
  return (
    <Link
      href={`/daily-requisition/${dailyStepSlug(waiting.stepName)}`}
      className={cn(classes, 'transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring')}
    >
      {body}
    </Link>
  );
}

export function MyWaiting({
  steps,
  entries,
  userId,
  whenEmpty = null,
}: {
  steps: WorkflowStep[];
  entries: readonly DailyRequisitionEntry[];
  userId: string;
  /** Shown when nothing is waiting; nothing at all by default. */
  whenEmpty?: React.ReactNode;
}) {
  const waiting = useMemo(() => waitingForUser(steps, entries, userId), [steps, entries, userId]);
  if (waiting.length === 0) return <>{whenEmpty}</>;
  return (
    <section className="overflow-hidden rounded-xl border bg-card shadow-sm" aria-label="Waiting for you">
      <h2 className="flex items-center gap-2 border-b px-4 py-2 text-sm font-semibold sm:px-5">
        <UserRound className="h-4 w-4 text-muted-foreground" aria-hidden="true" /> Waiting for you
      </h2>
      <div className="grid grid-cols-1 gap-px bg-border sm:grid-cols-[repeat(auto-fit,minmax(220px,1fr))]">
        {waiting.map((at) => (
          <WaitingCell key={at.stepIndex} waiting={at} tat={Number(steps[at.stepIndex]?.tat) || 0} />
        ))}
      </div>
    </section>
  );
}
