'use client';

/**
 * Every payment of the organization: quick views, filters, totals, export, and what may be done to
 * one payment or to several at once. Its parts are in `register/`.
 */

import { Suspense, useMemo, useState } from 'react';
import Link from 'next/link';
import { collection, doc, serverTimestamp, writeBatch } from 'firebase/firestore';
import { BellRing, Download, FileSpreadsheet, FileText, Loader2, Plus, ReceiptIndianRupee, Send, UserRoundCog, X } from 'lucide-react';
import { useAuth } from '@/components/auth/AuthProvider';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { ListSortControl } from '@/components/shared/list-sort-control';
import { PageHeader } from '@/components/shared/page-header';
import { Pager } from '@/components/shared/pager';
import { TableCard } from '@/components/shared/table-card';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useAuthorization } from '@/hooks/useAuthorization';
import { useToast } from '@/hooks/use-toast';
import { db } from '@/lib/firebase';
import { currency, isWithExpenses, RP_COLLECTIONS } from '@/lib/recurring-payments';
import { deleteBlock } from '@/lib/recurring-payments-action-rules';
import { logRecurringActivity } from '@/lib/recurring-payments-activity';
import { formatDay, inrShort } from '@/lib/recurring-payments-analytics';
import { syncRecurringPaymentApprovalInBackground } from '@/lib/recurring-payments-e-approval-service';
import type { RpBulkResult } from '@/lib/recurring-payments-actions';
import type { SendOutcome } from '@/lib/recurring-payments-expense-client';
import { useBillSteps, useMaySend } from './expenses/expense-data';
import { SendToExpensesDialog } from './expenses/send-dialogs';
import { ReassignDialog, ReminderDialog } from './payment-action-dialogs';
import { ReportErrorBanner } from './report-ui';
import { RpEmpty, RpStatStrip, useRpSeries } from './rp-ui';
import { useGlobalScopes } from './use-global-scopes';
import { useObligations, useRpSettings, useToday } from './use-rp-data';
import { useRecurringSortControl } from './use-sort-control';
import type { RegisterContext } from './register/columns';
import { useExpenseAccess } from './register/expense-links';
import { asStored, isSendablePlace, placeOf, PLACE_OPTIONS } from './register/expense-place';
import { exportRegisterCsv, exportRegisterExcel } from './register/export';
import type { ChoiceOption } from './register/form-parts';
import {
  EMPTY_FILTERS, filterRows, matchesView, plural, registerTotals, REGISTER_VIEWS, rowOutstanding, statusesOf, UNASSIGNED,
  type RegisterRow, type RegisterState, type RegisterView,
} from './register/register-model';
import { RegisterCards, RegisterTable } from './register/register-table';
import { RowMenu, type RegisterRights } from './register/row-menu';
import { useRegisterColumns, useRegisterState, useSavedViews } from './register/use-register-state';
import { ColumnPicker, RegisterFilterBar, SavedViews, type RegisterChoices } from './register/view-tools';

const PAGE_SIZE = 50;

/** The names a field actually takes in the register, so no choice in a filter comes back empty. */
const namesIn = (rows: RegisterRow[], nameOf: (row: RegisterRow) => string | undefined): ChoiceOption[] =>
  [...new Set(rows.map((row) => nameOf(row)?.trim()).filter((name): name is string => Boolean(name)))].sort((a, b) => a.localeCompare(b)).map((name) => ({ value: name, label: name }));

/** Projects or departments in use, by id where a payment has one: older payments hold the name only. */
function scopesIn(rows: RegisterRow[], of: (row: RegisterRow) => { id?: string; name?: string }, names: ReadonlyMap<string, string>): ChoiceOption[] {
  const byName = new Map<string, string>();
  for (const row of rows) {
    const { id, name } = of(row);
    const label = ((id && names.get(id)) || name || '').trim();
    if (label && (id || !byName.has(label))) byName.set(label, id || label);
  }
  return [...byName].map(([label, value]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label));
}

/** What the rows cover, in words, for the exported totals. */
function describe({ view, filters }: RegisterState, choices: RegisterChoices): string {
  const labelOf = (options: ChoiceOption[], value: string) => options.find((option) => option.value === value)?.label ?? value;
  return [
    view === 'all' ? 'All payments' : `Payments: ${REGISTER_VIEWS.find((item) => item.key === view)?.label.toLowerCase()}`,
    filters.status !== 'all' && `status ${statusesOf(filters.status).join(' or ')}`,
    filters.category !== 'all' && `category ${filters.category}`,
    filters.vendor !== 'all' && `vendor ${filters.vendor}`,
    filters.owner !== 'all' && `owner ${labelOf(choices.owner, filters.owner)}`,
    filters.project !== 'all' && `project ${labelOf(choices.project, filters.project)}`,
    filters.department !== 'all' && `department ${labelOf(choices.department, filters.department)}`,
    filters.from && `due from ${formatDay(filters.from)}`,
    filters.to && `due to ${formatDay(filters.to)}`,
    filters.place !== 'all' && `now ${statusesOf(filters.place).map((place) => PLACE_OPTIONS.find((option) => option.value === place)?.label.toLowerCase() ?? place).join(' or ')}`,
    filters.varianceOnly && 'unusual amounts only',
    filters.missingReceipt && 'paid by hand without a receipt',
    filters.difference && 'paid differs from the bill',
    filters.search.trim() && `search "${filters.search.trim()}"`,
  ].filter(Boolean).join(', ');
}

function Loading() {
  return (
    <div className="flex min-h-[50vh] items-center justify-center" role="status" aria-label="Loading payments">
      <Loader2 className="h-7 w-7 animate-spin text-muted-foreground" aria-hidden="true" />
    </div>
  );
}

function PaymentRegisterView() {
  const { user, users } = useAuth();
  const { can } = useAuthorization();
  const { toast } = useToast();
  const { today } = useToday();
  const series = useRpSeries();
  const { rows: payments, loading, error } = useObligations();
  const { settings } = useRpSettings();
  // Waited for: against the default steps, a bill at one of the organization's own reads as finished.
  const { steps, loading: stepsLoading } = useBillSteps();
  const maySend = useMaySend();
  const access = useExpenseAccess();
  const { projects, departments } = useGlobalScopes();
  const { state, change, changeFilters } = useRegisterState();
  const { columns, choose: chooseColumns } = useRegisterColumns(user?.id || 'me');
  const savedViews = useSavedViews(user?.id || 'me');
  // Opening order from Settings › Field Control › Sort Order; the user can re-sort for themselves.
  const sort = useRecurringSortControl('payments');
  const { sortRows } = sort;

  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  // The rows an open dialog acts on are kept as it closes, so it does not empty on its way out.
  const [action, setAction] = useState<{ kind: 'reassign' | 'remind' | 'send' | null; payments: RegisterRow[] }>({ kind: null, payments: [] });
  const [deleting, setDeleting] = useState<{ open: boolean; row: RegisterRow | null }>({ open: false, row: null });
  const [exporting, setExporting] = useState(false);

  // The organization's own variance threshold; 0 switches the fallback warning off.
  const threshold = Number(settings.controls.varianceWarningPercent || 0);
  const rows = useMemo<RegisterRow[]>(
    () =>
      payments.map((payment) => {
        const expected = payment.expectedAmount || 0;
        const variance = expected ? (((payment.billAmount || expected) - expected) / expected) * 100 : 0;
        return {
          ...payment,
          variancePercent: payment.variancePercent ?? variance,
          varianceWarning: payment.varianceWarning ?? (threshold > 0 && Math.abs(variance) >= threshold),
          place: placeOf(payment, steps),
        };
      }),
    [payments, threshold, steps],
  );

  const scopeNames = useMemo(
    () => ({
      projects: new Map(projects.map((project) => [project.id, project.projectName])),
      departments: new Map(departments.map((department) => [department.id, department.name])),
    }),
    [projects, departments],
  );
  const context = useMemo<RegisterContext>(() => {
    const names = new Map(users.map((person) => [person.id, person.name]));
    return { today, personName: (id) => names.get(id) || 'Former user', steps, access };
  }, [today, users, steps, access]);

  const { view, filters } = state;
  const shown = useMemo(
    () => sortRows(filterRows(rows, filters, scopeNames).filter((row) => matchesView(row, view, today))),
    [rows, filters, scopeNames, view, today, sortRows],
  );
  // What opening each view would show: the filters stay, the status is cleared.
  const counts = useMemo(() => {
    const filtered = filterRows(rows, { ...filters, status: 'all' }, scopeNames);
    return new Map(REGISTER_VIEWS.map(({ key }) => [key, filtered.filter((row) => matchesView(row, key, today)).length]));
  }, [rows, filters, scopeNames, today]);
  const totals = useMemo(() => registerTotals(shown), [shown]);

  const choices = useMemo<RegisterChoices>(() => {
    const owners = [...new Set(rows.map((row) => row.assignedTo).filter((id): id is string => Boolean(id)))];
    return {
      // Only the statuses this view can hold, so the two never contradict each other.
      status: namesIn(rows.filter((row) => matchesView(row, view, today)), (row) => row.status),
      category: namesIn(rows, (row) => row.category),
      vendor: namesIn(rows, (row) => row.vendorName),
      owner: [
        { value: UNASSIGNED, label: 'Unassigned' },
        ...owners.map((id) => ({ value: id, label: context.personName(id) })).sort((a, b) => a.label.localeCompare(b.label)),
      ],
      project: scopesIn(rows, (row) => ({ id: row.projectId, name: row.projectName }), scopeNames.projects),
      department: scopesIn(rows, (row) => ({ id: row.departmentId, name: row.department }), scopeNames.departments),
    };
  }, [rows, view, today, context, scopeNames]);

  const pages = Math.max(1, Math.ceil(shown.length / PAGE_SIZE));
  const page = Math.min(state.page, pages);
  const pageRows = shown.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  // Only rows still in the list: a filter that hides a ticked payment takes it out of the selection.
  const ticked = shown.filter((row) => selected.has(row.id));
  const toSend = ticked.filter((row) => isSendablePlace(row.place));
  // Handing over and reminding are for people here; what Expenses has is left out of both.
  const ours = ticked.filter((row) => !isWithExpenses(row));

  const onPayments = (name: string) => can(name, 'Recurring Payments.Payments');
  const rights: RegisterRights = {
    userId: user?.id || '',
    edit: onPayments('Edit'),
    remove: onPayments('Delete'),
    send: maySend,
    reassign: onPayments('Reassign'),
    remind: onPayments('Send Reminder'),
    viewMaster: can('View', 'Recurring Payments.Recurring Masters'),
  };
  const bulkAssign = onPayments('Bulk Assign');
  const bulkRemind = onPayments('Bulk Reminder');

  const toggle = (id: string) =>
    setSelected((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const togglePage = (select: boolean) =>
    setSelected((current) => {
      const next = new Set(current);
      for (const row of pageRows) if (select) next.add(row.id); else next.delete(row.id);
      return next;
    });
  /** The ones done are unticked; the ones that failed stay ticked, to be tried again. */
  const afterAction = (result: RpBulkResult) =>
    setSelected((current) => new Set([...current].filter((id) => !result.done.includes(id))));

  const afterSending = (outcomes: SendOutcome[]) => {
    const sent = new Set(outcomes.filter((outcome) => outcome.ok).map((outcome) => outcome.paymentId));
    setSelected((current) => new Set([...current].filter((id) => !sent.has(id))));
  };

  function askToDelete(row: RegisterRow) {
    // Refused outright with money on it, or while a request for it is out in Expenses.
    const blocked = deleteBlock(row);
    if (blocked) return toast({ title: 'This payment cannot be deleted', description: blocked, variant: 'destructive' });
    setDeleting({ open: true, row });
  }

  /**
   * Hides a payment without destroying it. It carries transactions, approvals and a history that has
   * to stay reportable, so this sets the soft-delete flag and writes its own audit entry — the same
   * treatment a deleted master gets.
   */
  async function softDelete(payment: RegisterRow) {
    if (!user || !rights.remove) return;
    // The question may have been open while automation raised its request.
    const blocked = deleteBlock(rows.find((row) => row.id === payment.id) ?? payment);
    if (blocked) {
      toast({ title: 'This payment cannot be deleted', description: blocked, variant: 'destructive' });
      return;
    }
    try {
      const batch = writeBatch(db);
      const reference = doc(db, RP_COLLECTIONS.payments, payment.id);
      batch.update(reference, { deleted: true, deletedAt: serverTimestamp(), deletedBy: user.id, updatedAt: serverTimestamp() });
      batch.set(doc(collection(reference, RP_COLLECTIONS.auditLogs)), {
        organizationId: payment.organizationId,
        paymentId: payment.id,
        action: 'Payment deleted',
        summary: `${payment.title} (${payment.status}) hidden from registers and reports`,
        page: '/recurring-payments/payments',
        recordId: payment.id,
        previousValue: { deleted: false, status: payment.rawStatus },
        newValue: { deleted: true },
        userId: user.id,
        userName: user.name,
        createdAt: serverTimestamp(),
      });
      await batch.commit();
    } catch (failure) {
      toast({ title: 'The payment could not be deleted', variant: 'destructive' });
      // Keeps the question open, to try again.
      throw failure;
    }
    logRecurringActivity(user, 'Delete Payment', { status: payment.status, dueDate: payment.dueDate }, { recordId: payment.id, recordRef: payment.title });
    // Withdraws any mirrored E-Approval request, which would otherwise stay open on a dead payment.
    syncRecurringPaymentApprovalInBackground(payment.id, user);
    toast({ title: 'Payment deleted', description: 'It is hidden from lists and reports. Its history is kept.' });
  }

  async function exportExcel(list: RegisterRow[], covers: string) {
    setExporting(true);
    try {
      await exportRegisterExcel(list, context, covers);
    } catch {
      toast({ title: 'The Excel file could not be made', variant: 'destructive' });
    } finally {
      setExporting(false);
    }
  }

  if (loading || stepsLoading) return <Loading />;

  const clear = () => change({ filters: EMPTY_FILTERS });
  const listProps = {
    rows: pageRows,
    context,
    selected,
    onToggle: toggle,
    menu: (row: RegisterRow) => (
      <RowMenu
        row={row}
        rights={rights}
        onSend={() => setAction({ kind: 'send', payments: [asStored(row)] })}
        onReassign={() => setAction({ kind: 'reassign', payments: [row] })}
        onRemind={() => setAction({ kind: 'remind', payments: [row] })}
        onDelete={() => askToDelete(row)}
      />
    ),
  };

  return (
    <div className="space-y-4">
      <PageHeader
        icon={ReceiptIndianRupee}
        breadcrumbs={[{ label: 'Recurring Payments', href: '/recurring-payments' }]}
        title="All payments"
        actions={
          <>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button type="button" variant="outline" disabled={exporting || !shown.length}>
                  {exporting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> : <Download className="mr-2 h-4 w-4" aria-hidden="true" />}
                  Export
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => void exportExcel(shown, describe(state, choices))}>
                  <FileSpreadsheet className="mr-2 h-4 w-4" aria-hidden="true" />
                  {`Excel, ${plural(shown.length, 'payment')}`}
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => exportRegisterCsv(shown, context)}>
                  <FileText className="mr-2 h-4 w-4" aria-hidden="true" />
                  {`CSV, ${plural(shown.length, 'payment')}`}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            {onPayments('Add') && (
              <Button asChild>
                <Link href="/recurring-payments/payments/new">
                  <Plus className="mr-2 h-4 w-4" aria-hidden="true" />
                  New payment
                </Link>
              </Button>
            )}
          </>
        }
      />
      {error && <ReportErrorBanner message="The payments could not be loaded. Check your connection, then refresh the page." />}

      {/* A status belongs to the view it was picked in, so changing the view clears it. */}
      <Tabs value={view} onValueChange={(next) => change({ view: next as RegisterView, filters: { ...filters, status: 'all' } })}>
        <TabsList aria-label="Quick views">
          {REGISTER_VIEWS.map((item) => (
            <TabsTrigger key={item.key} value={item.key} title={item.hint}>
              {item.label}
              <span className="ml-1.5 text-xs tabular-nums opacity-80">{(item.key === view ? shown.length : counts.get(item.key) ?? 0).toLocaleString('en-IN')}</span>
            </TabsTrigger>
          ))}
        </TabsList>
        <TabsContent value={view} className="mt-4 space-y-4">
          <RpStatStrip
            label="Totals of the payments listed"
            figures={[
              { label: 'Bill value', value: currency(totals.value), note: plural(totals.count - totals.voided, 'payment'), accent: series.blue, info: 'The bill where one has come in, the expected amount before. Cancelled, waived and rejected payments are left out of every figure here.' },
              { label: 'Paid', value: currency(totals.paid), note: 'without TDS and deductions', accent: series.aqua },
              { label: 'Outstanding', value: currency(totals.outstanding), note: `${totals.open.toLocaleString('en-IN')} still open`, accent: series.orange },
              { label: 'Overdue', value: currency(totals.overdue), note: plural(totals.overdueCount, 'payment'), accent: '#e11d48', alert: totals.overdueCount > 0 },
              { label: 'Unusual amounts', value: totals.variance.toLocaleString('en-IN'), note: 'bills to check', accent: series.muted, info: 'Bills that differ from the usual amount by more than the limit set under Settings, or go over the most their master allows.' },
            ]}
          />

          <TableCard
            title="Payments"
            count={shown.length}
            total={rows.length}
            noun="payment"
            // The table brings its own scroll frame; the phone's cards scroll with the page.
            scroll="natural"
            actions={
              <>
                <ListSortControl control={sort} />
                <SavedViews
                  current={{ view, filters, columns }}
                  views={savedViews.views}
                  onApply={(saved) => { change({ view: saved.view, filters: saved.filters }); chooseColumns(saved.columns); }}
                  onSave={(name) => savedViews.save({ name, view, filters, columns })}
                  onRemove={savedViews.remove}
                />
                <ColumnPicker columns={columns} onChange={chooseColumns} />
              </>
            }
            toolbar={
              <div className="space-y-3">
                <RegisterFilterBar filters={filters} choices={choices} onChange={changeFilters} onClear={clear} />
                {ticked.length > 0 && (
                  <div role="group" aria-label="Selected payments" className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted px-3 py-2">
                    <p className="mr-auto text-sm font-medium" aria-live="polite">
                      {`${plural(ticked.length, 'payment')} selected, ${inrShort(ticked.reduce((sum, row) => sum + rowOutstanding(row), 0))} outstanding`}
                    </p>
                    {ticked.length < shown.length && (
                      <Button type="button" size="sm" variant="ghost" onClick={() => setSelected(new Set(shown.map((row) => row.id)))}>{`Select all ${shown.length.toLocaleString('en-IN')}`}</Button>
                    )}
                    {ours.length < ticked.length && (bulkAssign || bulkRemind) && (
                      <p className="text-xs text-muted-foreground">{`${(ticked.length - ours.length).toLocaleString('en-IN')} gone to Expenses, not reassigned or reminded`}</p>
                    )}
                    {rights.send && toSend.length > 0 && (
                      <Button type="button" size="sm" onClick={() => setAction({ kind: 'send', payments: toSend.map(asStored) })}>
                        <Send className="mr-1.5 h-4 w-4" aria-hidden="true" />
                        {toSend.length < ticked.length ? `Send ${toSend.length.toLocaleString('en-IN')} to Expenses` : 'Send to Expenses'}
                      </Button>
                    )}
                    {bulkAssign && (
                      <Button type="button" size="sm" variant="outline" disabled={!ours.length} onClick={() => setAction({ kind: 'reassign', payments: ours })}>
                        <UserRoundCog className="mr-1.5 h-4 w-4" aria-hidden="true" />
                        Reassign
                      </Button>
                    )}
                    {bulkRemind && (
                      <Button type="button" size="sm" variant="outline" disabled={!ours.length} onClick={() => setAction({ kind: 'remind', payments: ours })}>
                        <BellRing className="mr-1.5 h-4 w-4" aria-hidden="true" />
                        Send reminder
                      </Button>
                    )}
                    <Button type="button" size="sm" variant="outline" disabled={exporting} onClick={() => void exportExcel(ticked, 'The payments selected')}>
                      <FileSpreadsheet className="mr-1.5 h-4 w-4" aria-hidden="true" />
                      Export
                    </Button>
                    <Button type="button" size="icon" variant="ghost" className="h-9 w-9" aria-label="Clear the selection" onClick={() => setSelected(new Set())}>
                      <X className="h-4 w-4" aria-hidden="true" />
                    </Button>
                  </div>
                )}
              </div>
            }
            footer={shown.length > 0 ? <Pager page={page} pages={pages} total={shown.length} pageSize={PAGE_SIZE} onPage={(next) => change({ page: next })} /> : undefined}
          >
            {shown.length ? (
              <>
                <RegisterCards {...listProps} />
                <RegisterTable {...listProps} columns={columns} sort={sort} totals={totals} onTogglePage={togglePage} />
              </>
            ) : (
              <div className="p-4">
                <RpEmpty className="flex-col gap-3">
                  <span>{error ? 'Nothing could be loaded.' : rows.length ? 'No payment matches this view and these filters.' : 'No payments yet. They appear here as masters generate them, or when you add one.'}</span>
                </RpEmpty>
                {rows.length > 0 && (
                  <div className="mt-3 flex justify-center">
                    <Button type="button" variant="outline" onClick={() => change({ view: 'all', filters: EMPTY_FILTERS })}>Show all payments</Button>
                  </div>
                )}
              </div>
            )}
          </TableCard>
        </TabsContent>
      </Tabs>

      <SendToExpensesDialog
        open={action.kind === 'send'}
        onOpenChange={(open) => { if (!open) setAction((current) => ({ ...current, kind: null })); }}
        payments={action.payments}
        onDone={afterSending}
      />
      <ReassignDialog
        open={action.kind === 'reassign'}
        onOpenChange={(open) => { if (!open) setAction((current) => ({ ...current, kind: null })); }}
        payments={action.payments}
        onDone={afterAction}
      />
      <ReminderDialog
        open={action.kind === 'remind'}
        onOpenChange={(open) => { if (!open) setAction((current) => ({ ...current, kind: null })); }}
        payments={action.payments}
        onDone={afterAction}
      />
      <ConfirmDialog
        open={deleting.open}
        onOpenChange={(open) => setDeleting((current) => ({ ...current, open }))}
        destructive
        title="Delete this payment?"
        description={deleting.row ? `"${deleting.row.title}" will be hidden from lists and reports. Its record and history are kept.` : undefined}
        confirmLabel="Delete payment"
        onConfirm={() => (deleting.row ? softDelete(deleting.row) : undefined)}
      />
    </div>
  );
}

/**
 * Next requires a Suspense boundary around any client component reading the query string, or the
 * production build fails on this route (it only appears to work in dev, where pages render on
 * demand).
 */
export default function RecurringPaymentRegister() {
  return (
    <Suspense fallback={<Loading />}>
      <PaymentRegisterView />
    </Suspense>
  );
}
