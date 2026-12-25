'use client';

/**
 * My requests: what the signed-in person has asked to be paid, and where each has got to. The
 * stage, what is paid and what is still due are read from Daily Requisition as they change.
 *
 * It holds nobody else's requests (the query names the person), so it needs no permission of its
 * own beyond reaching the module. A notice links here with `?q=<request no>`: the page then shows
 * that request alone, whatever its date, until "Show all my requests" is pressed, and says so when
 * the number is not one of theirs.
 */

import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { collection, getDocs, onSnapshot, query, where } from 'firebase/firestore';
import { Copy, Eye, FileSearch, ListFilter, Plus, Receipt, UserRound } from 'lucide-react';
import { db } from '@/lib/firebase';
import { formatInr } from '@/lib/bank-balance-ledger';
import { figureRow, registerFigures, type FigureRow } from '@/lib/expenses-figures';
import { MY_REQUESTS_PATH, copyRequestHref, filterMyRequests, requestedNo, requestsNumbered } from '@/lib/expenses-my-requests';
import type { StageFilter } from '@/lib/expenses-progress';
import { requisitionsByRequestNo } from '@/lib/requisition-progress';
import type { DailyRequisitionEntry, Department, ExpenseRequest, Project } from '@/lib/types';
import { useAuth } from '@/components/auth/AuthProvider';
import {
  ExpenseDetailsDialog,
  RequestNoCell,
  StageCell,
  StageFilterSelect,
  requisitionOf,
} from '@/components/expenses/expense-details-dialog';
import { LoadError } from '@/components/expenses/load-error';
import { DayCell, NameCell, RegisterCell } from '@/components/expenses/register-cells';
import { StatStrip } from '@/components/expenses/stat-strip';
import { useExpensesActor } from '@/components/expenses/use-expenses-actor';
import { useLiveRequisitions } from '@/components/expenses/use-live-requisitions';
import { DataList, type ListColumn } from '@/components/shared/data-list';
import { FilterBar } from '@/components/shared/filter-bar';
import { PageHeader } from '@/components/shared/page-header';
import { TableCard } from '@/components/shared/table-card';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';

type MyRow = FigureRow<ExpenseRequest, DailyRequisitionEntry> & { id: string };

function LoadingPage() {
  return (
    <div className="w-full space-y-4">
      <Skeleton className="h-10 w-64" />
      <Skeleton className="h-16 w-full rounded-xl" />
      <Skeleton className="h-80 w-full rounded-xl" />
    </div>
  );
}

function MyRequests() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user, loading: isAuthLoading } = useAuth();
  const { may, withinViewLimit, mayRaiseAnywhere, isLoading: isActorLoading } = useExpensesActor();
  const userId = user?.id ?? '';

  /** The one request a notice opened the page on, or ''. */
  const focusNo = requestedNo(searchParams?.get('q'));

  const [own, setOwn] = useState<{ key: string; requests: ExpenseRequest[] } | null>(null);
  const [names, setNames] = useState<{ projects: Map<string, string>; departments: Map<string, string> } | null>(null);
  /** The load that failed, or ''. */
  const [failedKey, setFailedKey] = useState('');
  /** Goes up by one each time "Try again" is pressed. */
  const [attempt, setAttempt] = useState(0);
  /**
   * Whose requests, and which attempt at them. Switch User must not show the last person's requests
   * while this one's are on their way, so what was read for another key does not count.
   */
  const loadKey = `${userId}#${attempt}`;
  const requests = own?.key === loadKey ? own.requests : null;
  const failed = failedKey === loadKey;
  const [search, setSearch] = useState('');
  const [stage, setStage] = useState<StageFilter>('all');
  const [details, setDetails] = useState<ExpenseRequest | null>(null);

  const { requisitions, unavailable, loaded: requisitionsLoaded } = useLiveRequisitions(!isAuthLoading && !!userId);

  useEffect(() => {
    if (isAuthLoading || !userId) return;
    return onSnapshot(
      query(collection(db, 'expenseRequests'), where('generatedByUserId', '==', userId)),
      snap => {
        const mine = snap.docs.map(entry => ({ ...(entry.data() as ExpenseRequest), id: entry.id }));
        const raised = (request: ExpenseRequest) => Date.parse(request.createdAt) || 0;
        setOwn({ key: loadKey, requests: mine.sort((a, b) => raised(b) - raised(a)) });
      },
      error => {
        console.error('Could not read your expense requests:', error);
        setFailedKey(loadKey);
      },
    );
  }, [isAuthLoading, userId, loadKey]);

  useEffect(() => {
    if (isAuthLoading || !userId) return;
    let cancelled = false;
    Promise.all([getDocs(collection(db, 'projects')), getDocs(collection(db, 'departments'))])
      .then(([projects, departments]) => {
        if (cancelled) return;
        setNames({
          projects: new Map(projects.docs.map(entry => [entry.id, (entry.data() as Project).projectName])),
          departments: new Map(departments.docs.map(entry => [entry.id, (entry.data() as Department).name])),
        });
      })
      .catch(error => {
        console.error('Could not read projects and departments:', error);
        if (!cancelled) setFailedKey(loadKey);
      });
    return () => {
      cancelled = true;
    };
  }, [isAuthLoading, userId, loadKey]);

  const requisitionByNo = useMemo(() => requisitionsByRequestNo(requisitions), [requisitions]);
  const rows = useMemo<MyRow[]>(
    () =>
      requests && names
        ? requests.map(expense => ({ ...figureRow(expense, requisitionOf(requisitionByNo, expense), names), id: expense.id }))
        : [],
    [requests, names, requisitionByNo],
  );

  const shown = useMemo(() => {
    if (focusNo) {
      const ids = new Set(requestsNumbered(rows.map(row => row.expense), focusNo).map(request => request.id));
      return rows.filter(row => ids.has(row.id));
    }
    return filterMyRequests(rows, { search, stage: unavailable ? 'all' : stage });
  }, [rows, focusNo, search, stage, unavailable]);
  const figures = useMemo(() => registerFigures(shown), [shown]);

  const mayRaiseIn = useCallback(
    (departmentId: string) => withinViewLimit(departmentId) && may('raise-request', { departmentId }).allowed,
    [may, withinViewLimit],
  );

  const showAll = () => router.replace(MY_REQUESTS_PATH, { scroll: false });
  const clearFilters = () => {
    setSearch('');
    setStage('all');
  };

  const columns: Array<ListColumn<MyRow>> = [
    { header: 'Request No', mobile: 'title', className: 'whitespace-nowrap', cell: row => <RequestNoCell expense={row.expense} onOpen={setDetails} /> },
    { header: 'Party', mobile: 'title', cell: row => <NameCell text={row.expense.partyName} className="sm:max-w-[11rem]" /> },
    { header: 'Amount', className: 'whitespace-nowrap text-right', headClassName: 'text-right', cell: row => <RegisterCell column="Amount" entry={row} /> },
    // On its own line of the card: "Paid · cheque dated 05 Jan 2027" beside the number covered it.
    { header: 'Stage', mobile: 'title', cell: row => <StageCell requisition={row.requisition} unavailable={unavailable} /> },
    { header: 'Paid', className: 'whitespace-nowrap text-right', headClassName: 'text-right', cell: row => <RegisterCell column="Paid" entry={row} unavailable={unavailable} /> },
    { header: 'Balance', className: 'whitespace-nowrap text-right', headClassName: 'text-right', cell: row => <RegisterCell column="Balance" entry={row} unavailable={unavailable} /> },
    { header: 'Raised on', className: 'whitespace-nowrap', cell: row => <DayCell value={row.expense.createdAt} /> },
    { header: 'Department', cell: row => <RegisterCell column="Department" entry={row} /> },
    { header: 'Project', cell: row => <NameCell text={row.project} className="sm:max-w-[12rem]" /> },
    { header: 'Reception No', className: 'whitespace-nowrap', cell: row => <RegisterCell column="Reception No" entry={row} /> },
    {
      header: 'Actions',
      mobile: 'footer',
      align: 'right',
      // Pinned to the right edge: the columns pass under it, so it needs a solid background.
      className: 'sticky right-0 z-[1] whitespace-nowrap bg-card shadow-[inset_1px_0_0_hsl(var(--border))]',
      headClassName: 'z-20 bg-slate-100 shadow-[inset_1px_0_0_hsl(var(--border)),inset_0_-1px_0_hsl(var(--border))]',
      cell: row => (
        <div className="flex w-full justify-end gap-1.5">
          <Button type="button" variant="outline" size="sm" className="h-7 gap-1 text-xs" onClick={() => setDetails(row.expense)}>
            <Eye className="h-3 w-3" aria-hidden="true" /> Details
          </Button>
          {mayRaiseIn(row.expense.departmentId) && (
            // A card stretches its buttons but not its links: this one is told to match Details.
            <Button asChild variant="outline" size="sm" className="h-7 gap-1 text-xs max-sm:min-h-11 max-sm:flex-1">
              <Link href={copyRequestHref(row.id)} title="Raise a new request with these details">
                <Copy className="h-3 w-3" aria-hidden="true" /> Copy
              </Link>
            </Button>
          )}
        </div>
      ),
    },
  ];

  const header = (
    <PageHeader
      icon={UserRound}
      title="My requests"
      backHref="/expenses"
      actions={
        mayRaiseAnywhere ? (
          <Button asChild size="sm" className="gap-2">
            <Link href="/expenses/new-request">
              <Plus className="h-3.5 w-3.5" aria-hidden="true" /> New Request
            </Link>
          </Button>
        ) : undefined
      }
    />
  );

  if (failed) {
    return (
      <div className="w-full space-y-4">
        {header}
        <LoadError what="Your requests" onRetry={() => setAttempt(n => n + 1)} />
      </div>
    );
  }
  if (isAuthLoading || isActorLoading || !requests || !names || !requisitionsLoaded) return <LoadingPage />;

  const known = (value: number) => (unavailable ? '—' : formatInr(value, 0));
  const count = (n: number) => `${n} request${n === 1 ? '' : 's'}`;

  return (
    <div className="w-full space-y-4">
      {header}

      {focusNo ? (
        <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border bg-card px-4 py-3 text-sm shadow-sm">
          <ListFilter className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
          <p className="min-w-0 flex-1 basis-[12rem] break-words">
            {shown.length ? (
              <>
                Showing only <b>{focusNo}</b>
              </>
            ) : (
              <>
                <b>{focusNo}</b> is not one of your requests
              </>
            )}
          </p>
          <Button type="button" variant="outline" size="sm" onClick={showAll}>
            Show all my requests
          </Button>
        </div>
      ) : (
        <StatStrip
          label="My requests in figures"
          figures={[
            { label: 'Raised', value: formatInr(figures.raised.amount, 0), note: count(figures.raised.count), accent: '#2563eb' },
            { label: 'Not received', value: known(figures.notReceived.amount), note: unavailable ? undefined : count(figures.notReceived.count), accent: '#64748b' },
            { label: 'Paid', value: known(figures.paid.amount), note: unavailable ? undefined : `${figures.paid.count} paid in full`, accent: '#059669' },
            { label: 'Balance', value: known(figures.unpaid.amount), note: unavailable ? undefined : count(figures.unpaid.count), accent: '#d97706', info: 'Still to pay: the balance of each received request, and the full amount of each one not received yet. Cancelled requests are left out.' },
          ]}
        />
      )}

      {unavailable && (
        <p role="alert" className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
          Stage and payments could not be loaded from Daily Requisition.
        </p>
      )}

      {focusNo && !shown.length ? (
        <Card>
          <CardContent className="flex flex-col items-center gap-1 px-4 py-12 text-center text-muted-foreground">
            <FileSearch className="mb-2 h-10 w-10 opacity-30" aria-hidden="true" />
            <p className="font-medium text-foreground">This request was not raised by you</p>
            <p className="max-w-md text-sm">
              This page holds only what you raised yourself. Check the number, or ask whoever raised {focusNo}.
            </p>
          </CardContent>
        </Card>
      ) : (
        <TableCard
          title="Requests"
          count={shown.length}
          total={focusNo ? undefined : rows.length}
          noun="request"
          scroll="natural"
          toolbar={
            focusNo ? undefined : (
              <FilterBar
                search={{ value: search, onChange: setSearch, placeholder: 'Request no, party, project…' }}
                activeCount={stage !== 'all' ? 1 : 0}
                onClear={clearFilters}
              >
                <StageFilterSelect value={stage} onChange={setStage} disabled={unavailable} />
              </FilterBar>
            )
          }
        >
          <div className="p-3 sm:p-0">
            <DataList
              rows={shown}
              columns={columns}
              dense
              frameless
              maxHeightClassName="sm:max-h-[min(70vh,42rem)] print:max-h-none"
              empty={
                <div className="flex flex-col items-center justify-center px-4 py-12 text-center text-muted-foreground">
                  <Receipt className="mb-3 h-10 w-10 opacity-30" aria-hidden="true" />
                  <p className="font-medium text-foreground">
                    {rows.length ? 'No request of yours matches these filters' : 'You have not raised any requests'}
                  </p>
                  {rows.length > 0 && (
                    <Button type="button" variant="outline" size="sm" className="mt-4" onClick={clearFilters}>
                      Clear filters
                    </Button>
                  )}
                </div>
              }
            />
          </div>
        </TableCard>
      )}

      <ExpenseDetailsDialog
        expense={details}
        projectName={details ? names.projects.get(details.projectId) || 'Unknown Project' : ''}
        requisition={details ? requisitionOf(requisitionByNo, details) : undefined}
        requisitionsUnavailable={unavailable}
        open={!!details}
        onOpenChange={open => { if (!open) setDetails(null); }}
        copyHref={details && mayRaiseIn(details.departmentId) ? copyRequestHref(details.id) : undefined}
      />
    </div>
  );
}

export default function MyRequestsPage() {
  return (
    <Suspense fallback={<LoadingPage />}>
      <MyRequests />
    </Suspense>
  );
}
