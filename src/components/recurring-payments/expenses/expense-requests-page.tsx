'use client';

/**
 * Expense Requests: every bill once its own steps are done. To be sent, with Expenses, in Daily
 * Requisition, waiting for its voucher, sent back, or paid. Nothing is paid or marked here; what the
 * other modules did with a request comes back by itself.
 *
 * `?tab=`, `?place=` and `?period=` carry the view, so a figure opens exactly the rows it counted.
 */

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useSearchParams } from 'next/navigation';
import { FileSpreadsheet, Loader2, RefreshCw, Send } from 'lucide-react';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { FilterBar } from '@/components/shared/filter-bar';
import { PageHeader } from '@/components/shared/page-header';
import { Pager } from '@/components/shared/pager';
import { TableCard } from '@/components/shared/table-card';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useToast } from '@/hooks/use-toast';
import type { PaymentObligation } from '@/lib/recurring-payments';
import { inrShort } from '@/lib/recurring-payments-analytics';
import { refreshExpensePayments, unlinkPaymentRequest } from '@/lib/recurring-payments-expense-client';
import { exportWorkbook, type ExcelColumn } from '@/lib/report-excel';
import { requestNoOf, useExpenseAccess } from '../register/expense-links';
import { SLOW_EXPENSES_DAYS } from '../register/expense-place';
import { RpEmpty, RpStatStrip } from '../rp-ui';
import { ACCENT, LoadError } from '../stage/cells';
import { setAddressParams } from '../stage/stage-data';
import { useObligations, useRpSettings, useToday } from '../use-rp-data';
import { useBillSteps, useMaySend } from './expense-data';
import {
  ANY,
  countOf,
  expenseFigures,
  expenseRows,
  isInProgress,
  PLACE_LABELS,
  placeBadgeOf,
  placesOf,
  rowsOfTab,
  rupees,
  sendStateOf,
  shownRows,
  viewFromAddress,
  voucherNumbers,
  type ExpenseFigure,
  type ExpenseRow,
  type ExpenseTab,
} from './expense-rows';
import { ExpenseTable } from './expense-table';
import { LinkRequestDialog, SendToExpensesDialog } from './send-dialogs';

const PAGE_SIZE = 50;
/** Payments read back in one call: under the server's fifty, so a slow connection still answers in time. */
const CHECKED_AT_ONCE = 25;
const PAGE = '/recurring-payments/expense-requests';
const NONE: ReadonlySet<string> = new Set();

const TABS: ReadonlyArray<{ id: ExpenseTab; label: string; title: string; info: string; empty: string }> = [
  { id: 'to-send', label: 'To send', title: 'To send to Expenses', info: '', empty: '' },
  { id: 'progress', label: 'In progress', title: 'In progress', info: `Sent to Expenses and not yet paid in full. Each moves by itself as Daily Requisition and Bank Balance deal with it. “Since” is marked after ${SLOW_EXPENSES_DAYS} days in one place.`, empty: 'No request is on its way.' },
  { id: 'cancelled', label: 'Cancelled', title: 'Cancelled in Daily Requisition', info: 'Nothing is paid on these until somebody corrects and sends them again. The same request is used again, so a bill is never requested twice.', empty: 'No request has been cancelled.' },
  { id: 'paid', label: 'Paid this year', title: 'Paid this year', info: 'Paid since 1 April. Payments recorded here by hand before bills went through Expenses are included; they have no request.', empty: 'Nothing has been paid this year.' },
  { id: 'all', label: 'All', title: 'All approved bills', info: 'Every bill whose steps here are done, whatever its year, latest due first. Payments cancelled or waived here are left out.', empty: 'No bill has been approved yet.' },
];

/** A date Excel sorts and filters as a date. Built in UTC because that is how it is written out. */
const excelDay = (day?: string) => (day ? new Date(`${day.slice(0, 10)}T00:00:00Z`) : '');

const EXCEL_COLUMNS: ExcelColumn[] = [
  { header: 'Payment', key: 'payment', width: 40 },
  { header: 'Vendor', key: 'vendor', width: 32 },
  { header: 'Category', key: 'category', width: 22 },
  { header: 'Project', key: 'project', width: 26 },
  { header: 'Bill no.', key: 'bill', width: 18 },
  { header: 'Amount', key: 'amount', width: 16, numFmt: '#,##0.00' },
  { header: 'Request no.', key: 'request', width: 18 },
  { header: 'Department', key: 'department', width: 22 },
  { header: 'Reception no.', key: 'reception', width: 18 },
  { header: 'Where it is', key: 'place', width: 26 },
  { header: 'Note', key: 'note', width: 48 },
  { header: 'Since', key: 'since', width: 14, numFmt: 'dd-mmm-yyyy' },
  { header: 'Days', key: 'days', width: 8 },
  { header: 'Voucher', key: 'voucher', width: 20 },
  { header: 'Paid', key: 'paid', width: 16, numFmt: '#,##0.00' },
  { header: 'Paid on', key: 'paidOn', width: 14, numFmt: 'dd-mmm-yyyy' },
  { header: 'Still due', key: 'owed', width: 16, numFmt: '#,##0.00' },
  { header: 'Due date', key: 'due', width: 14, numFmt: 'dd-mmm-yyyy' },
];

const valuesOf = (rows: readonly ExpenseRow[], read: (payment: PaymentObligation) => string | undefined) =>
  [...new Set(rows.map((row) => read(row.payment)?.trim()).filter((value): value is string => Boolean(value)))].sort((a, b) => a.localeCompare(b));

export default function ExpenseRequestsPage() {
  const { toast } = useToast();
  const { tab, place, period } = viewFromAddress(useSearchParams());
  const { today, refresh: readClock } = useToday();
  const { rows: payments, loading: paymentsLoading, error } = useObligations();
  const { steps, loading: stepsLoading, error: stepsError } = useBillSteps();
  const { settings, loading: settingsLoading } = useRpSettings();
  const access = useExpenseAccess();
  const maySend = useMaySend();
  const autoSend = settings.expense.autoSend;
  const loading = paymentsLoading || stepsLoading || settingsLoading;

  const [search, setSearch] = useState('');
  const [category, setCategory] = useState(ANY);
  const [project, setProject] = useState(ANY);
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<ReadonlySet<string>>(NONE);
  const [sending, setSending] = useState<PaymentObligation[]>([]);
  const [linking, setLinking] = useState<PaymentObligation | null>(null);
  const [unlinking, setUnlinking] = useState<PaymentObligation | null>(null);
  const [checking, setChecking] = useState(false);
  const [exporting, setExporting] = useState(false);

  // Without the organization's own steps, a bill still at one of them would read as left behind.
  const rows = useMemo(() => expenseRows(stepsError ? payments.filter((payment) => !payment.currentStepId) : payments, steps, today), [payments, steps, stepsError, today]);
  const figures = useMemo(() => expenseFigures(rows, today), [rows, today]);
  const inTab = useMemo(() => rowsOfTab(rows, tab, today), [rows, tab, today]);
  const shown = useMemo(() => shownRows(rows, { tab, place, period, search, category, project }, today), [rows, tab, place, period, search, category, project, today]);

  /* ── reading back how the requests stand ── */

  // A cancelled one is asked about too: Daily Requisition can receive its request again.
  const followed = useMemo(() => rows.filter((row) => isInProgress(row) || (row.place === 'cancelled' && row.payment.expense?.open)).map((row) => row.id), [rows]);
  const readBack = useCallback(async (ids: string[]) => {
    let changed = false;
    let failed = false;
    for (let at = 0; at < ids.length; at += CHECKED_AT_ONCE) {
      const answer = await refreshExpensePayments({ paymentIds: ids.slice(at, at + CHECKED_AT_ONCE) });
      if (answer === null) failed = true;
      else changed = answer || changed;
    }
    return { changed, failed };
  }, []);
  const hasReadBack = useRef(false);
  useEffect(() => {
    if (loading || hasReadBack.current) return;
    hasReadBack.current = true;
    void readBack(followed);
  }, [followed, loading, readBack]);

  async function checkNow() {
    setChecking(true);
    readClock();
    const { changed, failed } = await readBack(followed);
    setChecking(false);
    if (failed) toast({ title: 'Daily Requisition could not be checked', description: 'The list may be out of date. It is checked again by itself every 15 minutes.', variant: 'destructive' });
    else toast({ title: changed ? 'The list is up to date' : 'Nothing new found', description: changed ? undefined : `${countOf(followed.length, 'request')} on the way.` });
  }

  /* ── the list ── */

  const pages = Math.max(1, Math.ceil(shown.length / PAGE_SIZE));
  const shownPage = Math.min(page, pages);
  // Read against the rows on screen, so a payment that was sent or filtered away is never sent unseen.
  const ticked = tab === 'to-send' ? shown.filter((row) => selected.has(row.id)) : [];
  const about = TABS.find((item) => item.id === tab)!;
  const info = tab !== 'to-send' ? about.info : autoSend ? 'Approved bills go to Expenses by themselves, within 15 minutes at most. One that stays here says what it waits for.' : 'Automatic sending is off in Settings, so approved bills wait here until somebody sends them.';
  const empty = tab !== 'to-send' ? about.empty : autoSend ? 'Nothing is waiting. Approved bills go to Expenses by themselves.' : 'Nothing is waiting. Approved bills will wait here until somebody sends them, because automatic sending is off.';
  const activeFilters = [place !== 'any', tab === 'paid' && period === 'month', category !== ANY, project !== ANY].filter(Boolean).length;
  const places = placesOf(tab);

  const resetFilters = () => {
    setSearch('');
    setCategory(ANY);
    setProject(ANY);
    setPage(1);
  };
  const clear = () => {
    resetFilters();
    setAddressParams({ place: null, period: null });
  };
  const openTab = (next: string) => {
    resetFilters();
    setSelected(NONE);
    setAddressParams({ tab: next === 'to-send' ? null : next, place: null, period: null });
  };

  async function exportExcel() {
    setExporting(true);
    try {
      await exportWorkbook(`recurring-expense-requests-${tab}-${today}.xlsx`, [
        {
          name: about.label,
          columns: EXCEL_COLUMNS,
          rows: shown.map((row) => {
            const { payment, place: at } = row;
            return {
              payment: payment.title,
              vendor: payment.vendorName,
              category: payment.category,
              project: payment.projectName || '',
              bill: payment.billNumber || '',
              amount: row.amount,
              request: requestNoOf(payment),
              department: payment.expense?.departmentName || '',
              reception: payment.expense?.receptionNo || '',
              place: placeBadgeOf(payment, steps).label,
              note: at === 'to-send' ? sendStateOf(payment, steps, autoSend).note : payment.expense?.problem || '',
              since: excelDay(row.since),
              days: at === 'paid' ? '' : (row.days ?? ''),
              voucher: voucherNumbers(payment).join(', '),
              paid: row.paid,
              paidOn: excelDay(row.paidOn),
              owed: row.due,
              due: excelDay(payment.dueDate),
            };
          }),
        },
      ]);
    } catch {
      toast({ title: 'The Excel file could not be made', variant: 'destructive' });
    } finally {
      setExporting(false);
    }
  }

  async function unlink(payment: PaymentObligation) {
    const failed = (reason: string) => {
      toast({ title: 'The request was not unlinked', description: reason, variant: 'destructive' });
      // Keeps the question open, as the dialog expects of a refusal.
      return new Error(reason);
    };
    const outcome = await unlinkPaymentRequest(payment.id).catch((problem: unknown) => {
      throw failed(problem instanceof Error ? problem.message : 'Try again.');
    });
    if (!outcome.ok) throw failed(outcome.reason);
    toast({ title: `Request ${outcome.requestNo} unlinked`, description: 'The payment is back under To send.' });
  }

  if (loading) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center" role="status">
        <Loader2 className="h-7 w-7 animate-spin text-muted-foreground" aria-hidden="true" />
        <span className="sr-only">Loading</span>
      </div>
    );
  }

  const figure = (label: string, { count, amount }: ExpenseFigure, accent: string, query: string, about: string) => ({
    label,
    value: <span title={rupees(amount)}>{inrShort(amount)}</span>,
    note: countOf(count),
    accent,
    info: about,
    href: `${PAGE}${query}`,
  });
  const choice = (label: string, value: string, options: ReadonlyArray<{ value: string; label: string }>, onChange: (value: string) => void): ReactNode => (
    <Select value={value} onValueChange={(next) => { onChange(next); setPage(1); }}>
      <SelectTrigger aria-label={label}><SelectValue /></SelectTrigger>
      <SelectContent>{options.map((option) => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}</SelectContent>
    </Select>
  );
  const named = (names: string[]) => names.map((name) => ({ value: name, label: name }));

  return (
    <div className="space-y-4">
      <PageHeader
        icon={Send}
        breadcrumbs={[{ label: 'Recurring Payments', href: '/recurring-payments' }]}
        title="Expense Requests"
        actions={
          <>
            <Button variant="outline" onClick={checkNow} disabled={checking || !followed.length} title="Read back how the requests on their way stand">
              <RefreshCw className={checking ? 'mr-2 h-4 w-4 animate-spin' : 'mr-2 h-4 w-4'} aria-hidden="true" />
              {checking ? 'Checking' : 'Check now'}
            </Button>
            <Button variant="outline" onClick={exportExcel} disabled={exporting || !shown.length}>
              {exporting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> : <FileSpreadsheet className="mr-2 h-4 w-4" aria-hidden="true" />}
              Excel
            </Button>
          </>
        }
      />
      {error && <LoadError>Some payments could not be read, so these lists may be incomplete. Check your connection and reload the page.</LoadError>}
      {stepsError && <LoadError>The workflow could not be read, so payments left at one of its earlier steps are not listed. Reload the page to try again.</LoadError>}

      {/* A figure opens exactly the rows it counted, so a filter set before must not stay on. */}
      <div onClickCapture={(event) => { if ((event.target as HTMLElement).closest('a')) resetFilters(); }}>
        <RpStatStrip
          label="Bills after approval"
          figures={[
            figure('To send', figures.toSend, ACCENT.amber, '', 'Approved and not in Expenses yet: what is still to be paid on each.'),
            figure('With Expenses', figures.expenses, ACCENT.blue, '?tab=progress&place=expenses', 'Requested, and not yet received by Daily Requisition.'),
            figure('In Daily Requisition', figures.requisition, ACCENT.violet, '?tab=progress&place=requisition', 'Received there and being checked, before it is sent for payment.'),
            figure('Awaiting payment', figures.awaiting, ACCENT.rose, '?tab=progress&place=awaiting-payment', 'Checked and waiting for a voucher in Bank Balance. Part paid ones count with what is still due.'),
            figure('Paid this month', figures.paidThisMonth, ACCENT.green, '?tab=paid&period=month', 'What was paid out on bills paid in full this month. TDS and other deductions are not in it.'),
          ]}
        />
      </div>

      <Tabs value={tab} onValueChange={openTab}>
        <TabsList>
          {TABS.map((item) => <TabsTrigger key={item.id} value={item.id}>{item.label} ({rowsOfTab(rows, item.id, today).length})</TabsTrigger>)}
        </TabsList>
      </Tabs>

      <TableCard
        title={about.title}
        description={info}
        descriptionAs="info"
        count={shown.length}
        total={inTab.length}
        noun="payment"
        scroll="natural"
        toolbar={
          <div className="space-y-2">
            <FilterBar
              search={{ value: search, onChange: (text) => { setSearch(text); setPage(1); }, placeholder: 'Search payment, vendor, request…', label: 'Search expense requests' }}
              activeCount={activeFilters}
              onClear={clear}
            >
              {places.length > 0 && choice('Where it is', place, [{ value: 'any', label: 'Wherever it is' }, ...places.map((value) => ({ value, label: PLACE_LABELS[value] }))], (next) => setAddressParams({ place: next === 'any' ? null : next }))}
              {tab === 'paid' && choice('When it was paid', period, [{ value: 'year', label: 'This year' }, { value: 'month', label: 'This month' }], (next) => setAddressParams({ period: next === 'month' ? next : null }))}
              {choice('Category', category, [{ value: ANY, label: 'All categories' }, ...named(valuesOf(inTab, (payment) => payment.category))], setCategory)}
              {choice('Project', project, [{ value: ANY, label: 'All projects' }, ...named(valuesOf(inTab, (payment) => payment.projectName))], setProject)}
            </FilterBar>
            {maySend && ticked.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted px-3 py-2" role="status">
                <p className="mr-auto text-sm">
                  <span className="font-semibold">{countOf(ticked.length)} selected</span>
                  <span className="text-muted-foreground"> · {rupees(ticked.reduce((sum, row) => sum + row.due, 0))}</span>
                </p>
                <Button type="button" size="sm" variant="ghost" onClick={() => setSelected(NONE)}>Clear</Button>
                <Button type="button" size="sm" onClick={() => setSending(ticked.map((row) => row.payment))}>
                  <Send className="mr-2 h-4 w-4" aria-hidden="true" />
                  Send {ticked.length}
                </Button>
              </div>
            )}
          </div>
        }
        footer={shown.length > PAGE_SIZE ? <Pager page={shownPage} pages={pages} total={shown.length} pageSize={PAGE_SIZE} onPage={setPage} /> : undefined}
      >
        {shown.length ? (
          <ExpenseTable
            tab={tab}
            rows={shown.slice((shownPage - 1) * PAGE_SIZE, shownPage * PAGE_SIZE)}
            steps={steps}
            autoSend={autoSend}
            access={access}
            maySend={maySend}
            selected={selected}
            onSelect={setSelected}
            onSend={(payment) => setSending([payment])}
            onLink={setLinking}
            onUnlink={setUnlinking}
          />
        ) : (
          <div className="p-4"><RpEmpty>{inTab.length ? 'Nothing here matches these filters.' : empty}</RpEmpty></div>
        )}
      </TableCard>

      <SendToExpensesDialog open={sending.length > 0} onOpenChange={(open) => { if (!open) setSending([]); }} payments={sending} onDone={() => setSelected(NONE)} />
      <LinkRequestDialog open={linking !== null} onOpenChange={(open) => { if (!open) setLinking(null); }} payment={linking} />
      <ConfirmDialog
        open={unlinking !== null}
        onOpenChange={(open) => { if (!open) setUnlinking(null); }}
        title="Unlink the request?"
        description={unlinking ? `Request ${unlinking.expense?.requestNo} stays in Expenses, but “${unlinking.title}” no longer follows it and goes back to be sent.${autoSend ? ' Automatic sending is on, so a new request may be raised for it within 15 minutes.' : ''}` : ''}
        confirmLabel="Unlink"
        onConfirm={async () => {
          if (unlinking) await unlink(unlinking);
        }}
      />
    </div>
  );
}
