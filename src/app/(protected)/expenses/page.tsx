'use client';

/**
 * Expenses opens here: what has been raised, how much of it finance has not received, what is
 * waiting to be paid, what is paid and what is still due, for the departments the person may view.
 * The Departments chart is the way into each department's register.
 *
 * The figures are src/lib/expenses-figures.ts, which the consolidated register (/expenses/all)
 * reads too, so the two agree to the rupee over the same period.
 */

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { format } from 'date-fns';
import { IndianRupee, Plus, ShieldAlert, Wallet } from 'lucide-react';
import { ByHeadCard, Segmented, cx } from '@/components/expenses/consolidated-insights';
import { AgeingCard, DepartmentsCard, MonthsCard, StagesCard, dash } from '@/components/expenses/dashboard-cards';
import { LoadError } from '@/components/expenses/load-error';
import { StatStrip, type StatFigure } from '@/components/expenses/stat-strip';
import { useExpensesActor } from '@/components/expenses/use-expenses-actor';
import { useLiveRequisitions } from '@/components/expenses/use-live-requisitions';
import { useVisibleExpenses } from '@/components/expenses/use-visible-expenses';
import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { Card, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuthorization } from '@/hooks/useAuthorization';
import { formatInr } from '@/lib/bank-balance-ledger';
import {
  ageingFigures,
  figureRow,
  foldHeads,
  monthlyFigures,
  periodStart,
  registerFigures,
  withEveryDepartment,
  type FigurePeriod,
} from '@/lib/expenses-figures';
import { requisitionOf } from '@/lib/expenses-progress';
import { requisitionsByRequestNo } from '@/lib/requisition-progress';

const requests = (count: number) => `${count} request${count === 1 ? '' : 's'}`;

export default function ExpensesPage() {
  const { can, isLoading: isAuthLoading } = useAuthorization();
  const { may, canViewDepartment, withinViewLimit, seesEveryDepartment, isLoading: isActorLoading } = useExpensesActor();
  const canViewModule = can('View Module', 'Expenses');

  const [now] = useState(() => new Date());
  const [period, setPeriod] = useState<FigurePeriod>('all');

  // Waits for User Roles as well, so a department-limited user never glimpses every department first.
  const ready = !isAuthLoading && !isActorLoading && canViewModule;
  const { expenses, departments, projects, isLoading, failed, retry } = useVisibleExpenses({
    enabled: ready,
    seesEveryDepartment,
    canViewDepartment,
  });
  const { requisitions, unavailable, loaded: requisitionsLoaded } = useLiveRequisitions(ready);

  const rows = useMemo(() => {
    const byRequestNo = requisitionsByRequestNo(requisitions);
    const names = {
      projects: new Map(projects.map(project => [project.id, project.projectName])),
      departments: new Map(departments.map(department => [department.id, department.name])),
    };
    return expenses.map(expense => figureRow(expense, requisitionOf(byRequestNo, expense), names));
  }, [expenses, requisitions, projects, departments]);

  const from = periodStart(period, now);
  const inPeriod = useMemo(() => (from ? rows.filter(row => row.createdMs >= from) : rows), [rows, from]);
  const figures = useMemo(() => registerFigures(inPeriod), [inPeriod]);
  const months = useMemo(() => monthlyFigures(rows, now), [rows, now]);
  const bands = useMemo(() => ageingFigures(inPeriod, now), [inPeriod, now]);

  /** Every active department the person may view, whether or not it raised anything, so each register can be opened. */
  const departmentItems = useMemo(() => {
    // A deleted department's requests still count; its line opens the register of the one now under
    // that name, if there is one.
    const openable = new Set(departments.map(department => department.id));
    const idByName = new Map(departments.map(department => [department.name, department.id]));
    return withEveryDepartment(
      figures.departments.map(entry =>
        openable.has(entry.departmentId) ? entry : { ...entry, departmentId: idByName.get(entry.name) ?? '' },
      ),
      departments.filter(department => department.status === 'Active'),
    );
  }, [figures, departments]);

  const canCreateAnywhere = useMemo(
    () => departments.some(department => withinViewLimit(department.id) && may('raise-request', { departmentId: department.id }).allowed),
    [departments, withinViewLimit, may],
  );

  if (isAuthLoading || isActorLoading || isLoading || (ready && !failed && !requisitionsLoaded)) {
    return (
      <div className="w-full space-y-4">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-16 w-full rounded-xl" />
        <div className="grid grid-cols-1 gap-3.5 xl:grid-cols-2">
          <Skeleton className="h-72 w-full rounded-[18px]" />
          <Skeleton className="h-72 w-full rounded-[18px]" />
        </div>
      </div>
    );
  }

  if (!canViewModule) {
    return (
      <div className="w-full">
        <PageHeader icon={IndianRupee} title="Expenses" backHref="/" />
        <Card className="border-destructive/30">
          <CardHeader className="text-center pb-2">
            <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-full bg-destructive/10">
              <ShieldAlert className="h-7 w-7 text-destructive" />
            </div>
            <CardTitle>Access Denied</CardTitle>
            <CardDescription>You do not have permission to access this module.</CardDescription>
          </CardHeader>
        </Card>
      </div>
    );
  }

  const showPeriod = !failed && departmentItems.length > 0;
  const header = (
    <PageHeader
      icon={IndianRupee}
      title="Expenses"
      backHref="/"
      className="mb-0 sm:mb-0"
      actions={(showPeriod || canCreateAnywhere) && (
        // One row of its own: the header shares a phone's width out evenly, which is less than the
        // three periods need. New Request takes what is left, or the next line.
        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto sm:justify-end">
          {showPeriod && (
            <Segmented
              oneLine
              label="Period"
              value={period}
              onChange={setPeriod}
              options={[
                { value: 'week', label: 'This week' },
                { value: 'month', label: format(now, 'MMMM') },
                { value: 'all', label: 'All' },
              ]}
            />
          )}
          {canCreateAnywhere && (
            <Button asChild size="sm" className="flex-1 gap-2 sm:flex-none">
              <Link href="/expenses/new-request">
                <Plus className="h-3.5 w-3.5" aria-hidden="true" /> New Request
              </Link>
            </Button>
          )}
        </div>
      )}
    />
  );

  if (failed) {
    return (
      <div className={cx.scope}>
        {header}
        <LoadError what="Expense requests" onRetry={retry} />
      </div>
    );
  }

  if (!departmentItems.length) {
    return (
      <div className={cx.scope}>
        {header}
        <Card className="border-dashed">
          <CardHeader className="items-center py-12 text-center">
            <Wallet className="mb-2 h-10 w-10 text-muted-foreground/40" aria-hidden="true" />
            <CardTitle className="text-base">No departments to show</CardTitle>
            <CardDescription>You do not have permission to view any active department. An administrator can give it to you.</CardDescription>
          </CardHeader>
        </Card>
      </div>
    );
  }

  const known = (value: number) => (unavailable ? '—' : formatInr(value, 0));
  const strip: StatFigure[] = [
    { label: 'Raised', value: formatInr(figures.raised.amount, 0), note: requests(figures.raised.count), accent: '#2563eb' },
    {
      label: 'Not received',
      value: known(figures.notReceived.amount),
      note: unavailable ? undefined : requests(figures.notReceived.count),
      accent: '#64748b',
      info: 'Raised, but not yet received by finance in Daily Requisition.',
    },
    {
      label: 'Awaiting payment',
      value: known(figures.awaitingPayment.amount),
      note: unavailable ? undefined : requests(figures.awaitingPayment.count),
      accent: '#7c3aed',
      info: 'Cleared by finance and waiting for Bank Balance to pay.',
    },
    {
      label: 'Paid',
      value: known(figures.paid.amount),
      note: unavailable ? undefined : `${figures.paid.count} paid in full`,
      accent: '#059669',
      info: 'Everything paid so far, part payments included.',
    },
    {
      label: 'Balance',
      value: known(figures.unpaid.amount),
      note: unavailable ? undefined : requests(figures.unpaid.count),
      accent: '#d97706',
      info: 'Still to pay: the balance of each received request, and the full amount of each one not received yet. Cancelled requests are left out.',
    },
  ];

  return (
    <div className={cx.scope}>
      {header}

      {unavailable && (
        <p role="alert" className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
          Stage and payments could not be loaded from Daily Requisition, so only what was raised is shown.
        </p>
      )}

      <StatStrip label="Expenses in figures" figures={strip} />

      <div className={dash.wide}>
        <DepartmentsCard items={departmentItems} dueKnown={!unavailable} />
        <MonthsCard months={months} paidKnown={!unavailable} />
      </div>

      <div className={unavailable ? undefined : dash.three}>
        {!unavailable && <StagesCard stages={figures.stages} />}
        {!unavailable && <AgeingCard bands={bands} />}
        <ByHeadCard items={foldHeads(figures.heads)} />
      </div>
    </div>
  );
}
