'use client';

/**
 * One workflow step's page: the signed-in person's own queue at the step, the dialog the work is
 * done in, and what they have already done here.
 *
 * The parts are in `stage/`: `step-action.ts` decides and writes, `step-action-dialog.tsx` and
 * `step-action-fields.tsx` are the form, `step-queue.tsx` the lists.
 *
 * The address carries the view: `?show=` picks the rows a figure counted, `?tab=done` the finished
 * list, and `?payment=<id>&action=<name>` opens a payment ready to work.
 */

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { AlertTriangle, CheckCircle2, ClipboardCheck, Loader2 } from 'lucide-react';
import { useAuth } from '@/components/auth/AuthProvider';
import { FilterBar } from '@/components/shared/filter-bar';
import { InfoTip } from '@/components/shared/info-tip';
import { ListSortControl } from '@/components/shared/list-sort-control';
import { PageHeader } from '@/components/shared/page-header';
import { Pager } from '@/components/shared/pager';
import { TableCard } from '@/components/shared/table-card';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ToastAction } from '@/components/ui/toast';
import { useAuthorization } from '@/hooks/useAuthorization';
import { useToast } from '@/hooks/use-toast';
import { currency, isOpenObligation, outstandingAmountOf, type PaymentObligation } from '@/lib/recurring-payments';
import { inrShort } from '@/lib/recurring-payments-analytics';
import { RpEmpty, RpFilterField, RpMoreFilters, RpStatStrip } from './rp-ui';
import { ACCENT, LoadError } from './stage/cells';
import { EXPENSE_REQUESTS_HREF, handOffText } from './stage/expense-hand-off';
import { SelectionBar, SelectionDialogs, SelectionNotes, useApprovalSelection } from './stage/selection-bar';
import { setAddressParams, useNow, useStepWorkflow, useVisiblePayments } from './stage/stage-data';
import { deadlineOf, decisionsOf, doneWords, matchesSearch, plural, stageText, sumAmounts, timingOf, valuesOf } from './stage/stage-format';
import { primaryActionOf, readStepForm, runStepAction, stepActionProblem, VERIFICATION_CHECK_KEYS, type StepActionContext, type StepProblem } from './stage/step-action';
import { StepActionDialog, StepDoneDialog } from './stage/step-action-dialog';
import { HELD_STATUSES, StepDoneList, StepQueueList } from './stage/step-queue';
import { useFieldControl } from './use-field-control';
import { useRpSettings, useToday } from './use-rp-data';
import { useRecurringSortControl } from './use-sort-control';

const PAGE_SIZE = 50;
const ALL = 'all';

const SHOW_OPTIONS = [
  { value: ALL, label: 'All waiting for me' },
  { value: 'overdue', label: 'Overdue only' },
  { value: 'due-soon', label: 'Due in 3 days' },
  { value: 'past-deadline', label: "Past the step's deadline" },
  { value: 'held', label: 'Held or disputed' },
];

interface Selection {
  id: string;
  action: string | null;
}

export default function ProfessionalRecurringWorkflowStage({ stageId }: { stageId: string }) {
  const { user } = useAuth();
  const { can } = useAuthorization();
  const { toast } = useToast();
  const router = useRouter();
  const params = useSearchParams();
  const { today } = useToday();
  const now = useNow();

  const { payments, loading: paymentsLoading, error: paymentsError, moduleWide, organizationId, userId } = useVisiblePayments();
  const { workflow, workingHours, holidays, loading: workflowLoading, error: workflowError } = useStepWorkflow();
  const { settings, loading: settingsLoading } = useRpSettings();

  const { field: submitBillField } = useFieldControl('submitBill');
  const { field: verifyField } = useFieldControl('verifyBill');
  const { field: commonField } = useFieldControl('workflowCommon');
  const checklist = VERIFICATION_CHECK_KEYS.map((key) => ({ key, ...verifyField(key) })).filter((item) => item.visible);

  // The step's configured actions are offered as they are, with no role permission asked on top.
  // Every surface that can run one is already limited to the payment's own assignees, and the write
  // checks the list again — so being named on the step is the authority to work it. Filtering by
  // role as well only blocked the person the workflow had named.
  const stage = useMemo(() => workflow?.find((item) => item.id === stageId) ?? null, [stageId, workflow]);
  const stepNumber = (workflow?.findIndex((item) => item.id === stageId) ?? -1) + 1;

  const [search, setSearch] = useState('');
  const [category, setCategory] = useState(ALL);
  const [project, setProject] = useState(ALL);
  const [page, setPage] = useState(1);
  const [donePage, setDonePage] = useState(1);
  const show = SHOW_OPTIONS.some((option) => option.value === params?.get('show')) ? String(params?.get('show')) : ALL;
  const tab = params?.get('tab') === 'done' ? 'done' : 'waiting';

  // The queue's opening order comes from Settings › Field Control › Sort Order.
  const sortControl = useRecurringSortControl('workflowTasks');
  const sortTaskRows = sortControl.sortRows;
  const pending = useMemo(
    () => sortTaskRows(payments.filter((payment) => payment.currentStepId === stageId && (payment.assignees || []).includes(userId) && !['Completed', 'Rejected'].includes(payment.workflowStatus || ''))),
    [payments, sortTaskRows, stageId, userId],
  );

  // A payment already settled has no due date left to miss, so only open ones are timed — the Timing
  // column applies the same rule. "Due in 3 days" is upcoming only: anything past its due date is in
  // grace or overdue.
  const groups = useMemo(() => {
    const timed = pending.map((payment) => ({ payment, timing: timingOf(payment, today) }));
    return {
      all: pending,
      overdue: timed.filter(({ timing }) => timing?.overdue).map(({ payment }) => payment),
      'due-soon': timed.filter(({ timing }) => timing && timing.daysUntilDue >= 0 && timing.daysUntilDue <= 3).map(({ payment }) => payment),
      'past-deadline': pending.filter((payment) => deadlineOf(payment, now)?.late),
      held: pending.filter((payment) => HELD_STATUSES.includes(payment.status)),
    } as Record<string, PaymentObligation[]>;
  }, [now, pending, today]);

  const queue = useMemo(
    () => groups[show].filter((payment) => (category === ALL || payment.category === category) && (project === ALL || payment.projectName === project) && matchesSearch(payment, search)),
    [category, groups, project, search, show],
  );
  const done = useMemo(() => decisionsOf(payments, (entry) => entry.stepId === stageId && entry.userId === userId), [payments, stageId, userId]);
  const doneRows = useMemo(() => done.filter(({ payment }) => matchesSearch(payment, search)), [done, search]);

  const isApprovalStep = Boolean(stage?.name.toLowerCase().includes('approval') && stage.actions.includes('Approve'));
  const selection = useApprovalSelection(queue, isApprovalStep);

  // The open payment is held by id and read from the live list, so an open dialog shows what is owed
  // now rather than when it was opened. Until somebody opens or closes one here, the address decides;
  // `link` ties a choice to the address it was made under, so a later link is still followed.
  const linkedId = params?.get('payment') ?? null;
  const [chosen, setChosen] = useState<{ link: string | null; value: Selection | null } | null>(null);
  const open: Selection | null = chosen && chosen.link === linkedId ? chosen.value : linkedId ? { id: linkedId, action: params?.get('action') ?? null } : null;
  // The payment as it was when Confirm was pressed, kept while its action is being written: the live
  // record moves on a moment before the work is finished, and the form would change under the reader.
  const [saving, setSaving] = useState<PaymentObligation | null>(null);
  const working = saving !== null;
  const live = useMemo(() => payments.find((payment) => payment.id === open?.id) ?? null, [open?.id, payments]);
  const selected = saving ?? live;
  const canAct = Boolean(selected && (working || pending.some((payment) => payment.id === selected.id)));
  const action = stage && open ? (open.action && stage.actions.includes(open.action) ? open.action : primaryActionOf(stage)) : null;

  const [problem, setProblem] = useState<StepProblem | null>(null);
  const [finished, setFinished] = useState<{ title: string; outcome: string; toExpenses: boolean; nextIds: string[] } | null>(null);
  const canOpenPayment = can('View', 'Recurring Payments.Payments');
  const next = finished?.nextIds.map((id) => pending.find((payment) => payment.id === id)).find(Boolean) ?? null;

  function openPayment(payment: PaymentObligation, nextAction: string | null) {
    setProblem(null);
    setFinished(null);
    setChosen({ link: linkedId, value: { id: payment.id, action: nextAction } });
  }
  function closePayment() {
    setProblem(null);
    setChosen({ link: linkedId, value: null });
    if (linkedId) setAddressParams({ payment: null, action: null });
  }

  async function submit(form: FormData) {
    if (working || !selected || !stage || !workflow || !action || !user) return;
    const context: StepActionContext = { stage, action, payment: selected, user, organizationId, workflow, settings, workingHours, holidays, payments, moduleWide, submitBillField, checklist };
    const values = readStepForm(form, selected);
    const found = stepActionProblem(context, values);
    setProblem(found);
    if (found) return;
    // Who comes next is settled now, while this payment still has its place in the list: the ones
    // after it, then those before, then whatever the filters are hiding.
    const at = queue.findIndex((payment) => payment.id === selected.id);
    const nextIds = [...queue.slice(at + 1), ...queue.slice(0, Math.max(0, at)), ...pending].map((payment) => payment.id).filter((id) => id !== selected.id);
    setSaving(selected);
    try {
      const result = await runStepAction(context, values);
      const title = doneWords(action);
      const { handOff } = result;
      const outcome =
        handOff !== undefined
          ? handOffText(handOff, selected.expense?.requestNo)
          : result.remains
            ? 'The payment stays in your queue for the next action.'
            : `Moved to ${stageText(result.destination)}.`;
      const toExpenses = handOff !== undefined && canOpenPayment;
      toast({
        title,
        description: outcome,
        action: toExpenses ? <ToastAction altText="Open Expense Requests" onClick={() => router.push(EXPENSE_REQUESTS_HREF)}>Expense Requests</ToastAction> : undefined,
      });
      closePayment();
      setFinished({ title: `${title}: ${selected.title}`, outcome, toExpenses, nextIds });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not update the payment.';
      setProblem({ title: 'Not saved', description: message });
      toast({ title: 'Workflow action failed', description: message, variant: 'destructive' });
    } finally {
      setSaving(null);
    }
  }

  if (workflowError && !workflow) return <LoadError>The workflow could not be read, so nothing can be worked here. Check your connection and reload the page.</LoadError>;
  if (paymentsLoading || workflowLoading || settingsLoading) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center" role="status">
        <Loader2 className="h-7 w-7 animate-spin text-muted-foreground" aria-hidden="true" />
        <span className="sr-only">Loading</span>
      </div>
    );
  }
  if (!stage || !workflow) {
    return (
      <Card>
        <CardContent className="py-16 text-center">
          <AlertTriangle className="mx-auto mb-3 h-9 w-9 text-amber-500" aria-hidden="true" />
          <p className="font-semibold">This workflow step no longer exists</p>
          <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">
            Open a step from the menu instead. If this one recorded payments: approved bills are now paid through Expenses and listed under Expense Requests.
          </p>
          {canOpenPayment && <Button asChild variant="outline" className="mt-4"><Link href={EXPENSE_REQUESTS_HREF}>Expense Requests</Link></Button>}
        </CardContent>
      </Card>
    );
  }

  const owed = pending.filter(isOpenObligation).reduce((sum, payment) => sum + outstandingAmountOf(payment), 0);
  const value = sumAmounts(pending);
  const href = (filter?: string) => `/recurring-payments/stage/${stage.id}${filter ? `?show=${filter}` : ''}`;
  const activeFilters = [show, category, project].filter((filter) => filter !== ALL).length;
  const categories = valuesOf(pending, (payment) => payment.category);
  const projects = valuesOf(pending, (payment) => payment.projectName);
  const pages = Math.max(1, Math.ceil(queue.length / PAGE_SIZE));
  const shownPage = Math.min(page, pages);
  const donePages = Math.max(1, Math.ceil(doneRows.length / PAGE_SIZE));
  const shownDonePage = Math.min(donePage, donePages);
  const searchBox = { value: search, onChange: (text: string) => { setSearch(text); setPage(1); setDonePage(1); }, placeholder: 'Search payment, vendor, bill…', label: 'Search payments' };

  return (
    <div className="space-y-4">
      <PageHeader
        icon={ClipboardCheck}
        breadcrumbs={[{ label: 'Recurring Payments', href: '/recurring-payments' }, { label: `Workflow step ${stepNumber} of ${workflow.length}` }]}
        title={stage.name}
        badge={
          <InfoTip label={`About ${stage.name}`}>
            {stage.description} Time allowed at this step: {plural(Math.max(1, Number(stage.tat) || 1), 'working hour')}.
          </InfoTip>
        }
      />
      {paymentsError && <LoadError>Some payments could not be read, so this list may be incomplete. Check your connection and reload the page.</LoadError>}
      <SelectionNotes selection={selection} />

      {linkedId && open && !selected && (
        <p role="status" className="rounded-xl border bg-card p-3 text-sm">The payment you were sent to is not waiting for you at this step any more.</p>
      )}

      <RpStatStrip
        label={`My queue at ${stage.name}`}
        figures={[
          { label: 'Waiting for me', value: pending.length, note: pending.length === 1 ? 'payment' : 'payments', accent: ACCENT.blue, href: href() },
          { label: 'Due in 3 days', value: groups['due-soon'].length, note: 'today included', accent: ACCENT.amber, href: href('due-soon') },
          { label: 'Overdue', value: groups.overdue.length, note: 'past due and grace', accent: ACCENT.rose, alert: groups.overdue.length > 0, href: href('overdue') },
          { label: 'Past step deadline', value: groups['past-deadline'].length, note: 'held here too long', accent: ACCENT.violet, alert: groups['past-deadline'].length > 0, href: href('past-deadline'), info: "Payments that have been at this step longer than the time it allows, counted in working hours. This is the step's deadline, not the bill's due date." },
          { label: 'Value waiting', value: <span title={currency(value)}>{inrShort(value)}</span>, note: Math.abs(owed - value) < 1 ? 'bills and estimates' : `${inrShort(owed)} still owed`, accent: ACCENT.green, info: 'The bill amount of every payment waiting for you here, or its estimate until a bill is recorded.' },
        ]}
      />

      <Tabs value={tab} onValueChange={(nextTab) => setAddressParams({ tab: nextTab === 'done' ? 'done' : null })}>
        <TabsList>
          <TabsTrigger value="waiting">Waiting for me ({pending.length})</TabsTrigger>
          <TabsTrigger value="done">My completed ({done.length})</TabsTrigger>
        </TabsList>

        <TabsContent value="waiting">
          <TableCard
            title="Waiting for me"
            count={queue.length}
            total={pending.length}
            noun="payment"
            scroll="natural"
            toolbar={
              <div className="space-y-2">
                <FilterBar
                  search={searchBox}
                  activeCount={activeFilters}
                  onClear={() => { setSearch(''); setCategory(ALL); setProject(ALL); setPage(1); setAddressParams({ show: null }); }}
                  actions={<ListSortControl control={sortControl} />}
                >
                  <Select value={show} onValueChange={(filter) => { setPage(1); setAddressParams({ show: filter === ALL ? null : filter }); }}>
                    <SelectTrigger aria-label="Which payments to show"><SelectValue /></SelectTrigger>
                    <SelectContent>{SHOW_OPTIONS.map((option) => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}</SelectContent>
                  </Select>
                  <RpMoreFilters activeCount={[category, project].filter((filter) => filter !== ALL).length}>
                    <RpFilterField label="Category" htmlFor="rp-step-category">
                      <Select value={category} onValueChange={(filter) => { setCategory(filter); setPage(1); }}>
                        <SelectTrigger id="rp-step-category"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value={ALL}>All categories</SelectItem>
                          {categories.map((name) => <SelectItem key={name} value={name}>{name}</SelectItem>)}
                        </SelectContent>
                      </Select>
                    </RpFilterField>
                    <RpFilterField label="Project" htmlFor="rp-step-project">
                      <Select value={project} onValueChange={(filter) => { setProject(filter); setPage(1); }}>
                        <SelectTrigger id="rp-step-project"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value={ALL}>All projects</SelectItem>
                          {projects.map((name) => <SelectItem key={name} value={name}>{name}</SelectItem>)}
                        </SelectContent>
                      </Select>
                    </RpFilterField>
                  </RpMoreFilters>
                </FilterBar>
                <SelectionBar selection={selection} />
              </div>
            }
            footer={queue.length > PAGE_SIZE ? <Pager page={shownPage} pages={pages} total={queue.length} pageSize={PAGE_SIZE} onPage={setPage} /> : undefined}
          >
            {queue.length ? (
              <StepQueueList rows={queue.slice((shownPage - 1) * PAGE_SIZE, shownPage * PAGE_SIZE)} stage={stage} today={today} now={now} selection={selection} onOpen={openPayment} />
            ) : (
              <div className="p-4">
                <RpEmpty>
                  {pending.length ? 'No payment waiting for you matches these filters.' : <span className="inline-flex items-center gap-2"><CheckCircle2 className="h-5 w-5 text-emerald-600" aria-hidden="true" />Nothing is waiting for you at this step.</span>}
                </RpEmpty>
              </div>
            )}
          </TableCard>
        </TabsContent>

        <TabsContent value="done">
          <TableCard
            title="My completed"
            description="Every action you have taken at this step, newest first. A payment that came back to you is listed once for each time."
            descriptionAs="info"
            count={doneRows.length}
            total={done.length}
            noun="action"
            scroll="natural"
            toolbar={<FilterBar search={searchBox} onClear={() => setSearch('')} />}
            footer={doneRows.length > PAGE_SIZE ? <Pager page={shownDonePage} pages={donePages} total={doneRows.length} pageSize={PAGE_SIZE} onPage={setDonePage} /> : undefined}
          >
            {doneRows.length ? (
              <StepDoneList rows={doneRows.slice((shownDonePage - 1) * PAGE_SIZE, shownDonePage * PAGE_SIZE)} onOpen={(payment) => openPayment(payment, null)} />
            ) : (
              <div className="p-4"><RpEmpty>{done.length ? 'Nothing matches this search.' : 'You have not completed anything at this step yet.'}</RpEmpty></div>
            )}
          </TableCard>
        </TabsContent>
      </Tabs>

      {selected && (
        <StepActionDialog
          payment={selected}
          stage={stage}
          workflow={workflow}
          action={action}
          canAct={canAct}
          canOpenPayment={canOpenPayment}
          userId={userId}
          today={today}
          settings={settings}
          fields={{ submitBill: submitBillField, common: commonField }}
          checklist={checklist}
          payments={payments}
          moduleWide={moduleWide}
          working={working}
          problem={problem}
          onAction={(nextAction) => openPayment(selected, nextAction)}
          onClose={closePayment}
          onSubmit={submit}
        />
      )}
      {finished && next && !selected && (
        <StepDoneDialog title={finished.title} outcome={finished.outcome} toExpenses={finished.toExpenses} next={next} remaining={pending.length} onNext={() => openPayment(next, null)} onClose={() => setFinished(null)} />
      )}
      <SelectionDialogs selection={selection} />
    </div>
  );
}
