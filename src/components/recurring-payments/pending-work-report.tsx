'use client';

/**
 * Pending Work: every payment sitting at a workflow step right now, by step and by person: how
 * long it has waited, and whether it is past the step's deadline. Workflow Completion looks back at
 * what was done; Automation Health covers payments that never reached a step.
 *
 * The wait runs from when the payment arrived at the step. `stepEnteredAt` alone is not that: every
 * action rewrites it, so putting a payment on hold set its wait back to zero.
 */

import { Suspense, useEffect, useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { BellRing, UserRoundCog } from 'lucide-react';
import { useAuth } from '@/components/auth/AuthProvider';
import { FilterBar } from '@/components/shared/filter-bar';
import { StatusBadge } from '@/components/shared/status-badge';
import { TableCard } from '@/components/shared/table-card';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Table, TableBody, TableCell, TableEmpty, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useAuthorization } from '@/hooks/useAuthorization';
import { personOptionLabel } from '@/lib/people-directory';
import { currency, isOpenObligation, obligationAmountOf, outstandingAmountOf, type PaymentObligation } from '@/lib/recurring-payments';
import { formatDay } from '@/lib/recurring-payments-analytics';
import type { ExcelSheet } from '@/lib/report-excel';
import { ReassignDialog, ReminderDialog } from './payment-action-dialogs';
import { ReportFrame } from './report-frame';
import { ReportLoading } from './report-ui';
import { Cut, NameLink, formatStamp, paymentHref, plural } from './reports/cells';
import { countColumn, dayColumn, excelDay, excelStamp, moneyColumn, stampColumn, textColumn } from './reports/excel';
import { ALL, askedFor, OptionSelect, optionsOf, useReportScope } from './reports/filters';
import { usePaged } from './reports/paged';
import { formatWait, millisOf, walkWorkflow } from './reports/workflow-visits';
import { RP_PIN_START_HEAD, RP_PIN_START, RpFilterField, RpMoreFilters, RpStatStrip } from './rp-ui';
import { useObligations, useWorkflowSteps, type ObligationRow } from './use-rp-data';

/** The filter value for payments with no assignee. */
const NOBODY = 'nobody';
/** Only the arrival time is read from the history here, and that needs no working hours. */
const NO_CALENDAR = { workingHours: null, holidays: [] };

interface PendingRow {
  payment: ObligationRow;
  stepId: string;
  stepName: string;
  assignees: string[];
  assigneeNames: string[];
  /** 0 when not recorded. */
  arrivedAt: number;
  deadline: number;
  waited: number | null;
  /** Past the deadline by this much; 0 when it is not. */
  lateBy: number;
  onHold: boolean;
}

interface Summary {
  key: string;
  name: string;
  count: number;
  amount: number;
  late: number;
  averageWait: number | null;
}

function summarise(key: string, name: string, rows: PendingRow[]): Summary {
  // Averaged over the payments whose arrival is recorded; one without it is not "0 hours".
  const waits = rows.map((row) => row.waited).filter((wait): wait is number => wait !== null);
  return {
    key, name, count: rows.length,
    amount: rows.reduce((sum, row) => sum + obligationAmountOf(row.payment), 0),
    late: rows.filter((row) => row.lateBy > 0).length,
    averageWait: waits.length ? waits.reduce((sum, wait) => sum + wait, 0) / waits.length : null,
  };
}

function SummaryCard({ title, info, header, rows, active, onPick }: { title: string; info: string; header: string; rows: Summary[]; active: string; onPick: (key: string) => void }) {
  return (
    <TableCard title={title} descriptionAs="info" description={info} scroll="natural">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{header}</TableHead>
            <TableHead className="text-right">Waiting</TableHead>
            <TableHead className="text-right">Late</TableHead>
            <TableHead className="text-right">Average wait</TableHead>
            <TableHead className="text-right">Amount</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <TableRow key={row.key} data-state={active === row.key ? 'selected' : undefined}>
              <TableCell>
                <button
                  type="button"
                  aria-pressed={active === row.key}
                  title={active === row.key ? 'Show everybody and every step again' : `Show only ${row.name}`}
                  className="block max-w-[11rem] truncate text-left font-medium hover:underline"
                  onClick={() => onPick(active === row.key ? ALL : row.key)}
                >
                  {row.name}
                </button>
              </TableCell>
              <TableCell className="text-right">{row.count}</TableCell>
              <TableCell className={row.late ? 'text-right font-medium text-rose-700' : 'text-right'}>{row.late || '—'}</TableCell>
              <TableCell className="whitespace-nowrap text-right">{row.averageWait === null ? '—' : formatWait(row.averageWait)}</TableCell>
              <TableCell className="text-right">{currency(row.amount)}</TableCell>
            </TableRow>
          ))}
          {!rows.length && <TableEmpty colSpan={5}>Nothing is waiting.</TableEmpty>}
        </TableBody>
      </Table>
    </TableCard>
  );
}

function PendingWorkView() {
  const router = useRouter();
  const params = useSearchParams();
  const { users } = useAuth();
  const { can } = useAuthorization();
  const { rows: payments, all, loading, error } = useObligations();
  const steps = useWorkflowSteps();
  const scope = useReportScope(payments, params);
  const { matches } = scope;
  const [search, setSearch] = useState('');
  const [step, setStep] = useState(() => askedFor(params, 'step'));
  const [person, setPerson] = useState(() => askedFor(params, 'person'));
  const [state, setState] = useState(() => (params?.get('late') === '1' ? 'late' : ALL));
  const [category, setCategory] = useState(() => askedFor(params, 'category'));
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [dialog, setDialog] = useState<'remind' | 'reassign' | null>(null);

  // The clock is state so that waits keep climbing on a screen left open; a bare re-render left
  // the memo below holding the time it was first worked out at.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);

  const people = useMemo(() => new Map(users.map((user) => [user.id, user])), [users]);
  const pending = useMemo<PendingRow[]>(() => {
    const stepById = new Map(steps.map((item) => [item.id, item]));
    return payments
      .filter((payment) => payment.workflowStatus === 'In Progress' && payment.currentStepId)
      .map((payment) => {
        const current = stepById.get(payment.currentStepId!);
        const arrivedAt = walkWorkflow(payment, steps, NO_CALENDAR).arrivedAt || millisOf(payment.stepEnteredAt);
        // Worked out from the company's working hours when the payment arrived, and the one its own
        // page and the dashboard go by. A payment stored without one is not called late.
        const deadline = millisOf(payment.workflowDeadline);
        return {
          payment, stepId: payment.currentStepId!, stepName: current?.name || payment.stage || 'Unknown step',
          assignees: payment.assignees || [],
          // Somebody whose account is gone is still not "nobody": the payment has to be handed over.
          assigneeNames: (payment.assignees || []).map((id) => people.get(id)?.name || 'Unknown person'),
          arrivedAt, deadline,
          waited: arrivedAt ? Math.max(0, now - arrivedAt) : null,
          lateBy: deadline ? Math.max(0, now - deadline) : 0,
          onHold: ['On Hold', 'Disputed', 'Payment Failed'].includes(payment.rawStatus),
        };
      });
  }, [payments, steps, people, now]);

  const needle = search.trim().toLowerCase();
  const base = pending.filter((row) =>
    matches(row.payment) &&
    (category === ALL || row.payment.category === category) &&
    (state === ALL || (state === 'late' ? row.lateBy > 0 : state === 'hold' ? row.onHold : !row.onHold && row.lateBy === 0)) &&
    (!needle || `${row.payment.title} ${row.payment.vendorName} ${row.assigneeNames.join(' ')}`.toLowerCase().includes(needle)));
  const isWith = (row: PendingRow, who: string) => who === ALL || (who === NOBODY ? row.assignees.length === 0 : row.assignees.includes(who));
  const isAt = (row: PendingRow, at: string) => at === ALL || row.stepId === at;
  // Each summary ignores its own filter, so the other steps and people stay there to pick from.
  const forSteps = base.filter((row) => isWith(row, person));
  const forPeople = base.filter((row) => isAt(row, step));
  const rows = base.filter((row) => isWith(row, person) && isAt(row, step)).sort((a, b) => b.lateBy - a.lateBy || (b.waited ?? 0) - (a.waited ?? 0));

  const stepOrder = [...steps.map((item) => item.id), ...new Set(pending.map((row) => row.stepId).filter((id) => !steps.some((item) => item.id === id)))];
  const byStep = stepOrder
    .map((id) => ({ id, rows: forSteps.filter((row) => row.stepId === id) }))
    .filter((group) => group.rows.length)
    .map((group) => summarise(group.id, group.rows[0].stepName, group.rows));
  const personIds = [...new Set(forPeople.flatMap((row) => (row.assignees.length ? row.assignees : [NOBODY])))];
  const byPerson = personIds
    .map((id) => summarise(id, id === NOBODY ? 'Nobody' : people.get(id)?.name || 'Unknown person', forPeople.filter((row) => isWith(row, id))))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));

  const personOptions = useMemo(() => {
    const ids = [...new Set(pending.flatMap((row) => row.assignees))];
    const known = ids.map((id) => {
      const user = people.get(id);
      return { value: id, label: user ? personOptionLabel(user) : 'Unknown person' };
    });
    return [...known.sort((a, b) => a.label.localeCompare(b.label)), ...(pending.some((row) => !row.assignees.length) ? [{ value: NOBODY, label: 'Nobody' }] : [])];
  }, [pending, people]);
  const stepOptions = stepOrder.map((id) => ({ value: id, label: steps.find((item) => item.id === id)?.name ?? pending.find((row) => row.stepId === id)?.stepName ?? 'Unknown step' }));

  const overall = summarise('all', 'All', rows);
  const longest = rows.reduce((most, row) => Math.max(most, row.waited ?? 0), 0);
  const toPay = rows.reduce((sum, row) => sum + (isOpenObligation(row.payment) ? outstandingAmountOf(row.payment) : 0), 0);
  const unassigned = rows.filter((row) => !row.assignees.length).length;

  const resetKey = `${step}|${person}|${state}|${category}|${scope.project}|${scope.department}|${needle}`;
  const { visible, pager } = usePaged(rows, resetKey);

  const canRemind = can('Bulk Reminder', 'Recurring Payments.Payments');
  const canReassign = can('Bulk Assign', 'Recurring Payments.Payments') || can('Reassign', 'Recurring Payments.Payments');
  const canTick = canRemind || canReassign;
  // Only what is on the list can be acted on: a tick under a filter that now hides it does nothing.
  const chosen = canTick ? rows.filter((row) => ticked.has(row.payment.id)) : [];
  const chosenIds = new Set(chosen.map((row) => row.payment.id));
  // The dialogs get the stored records, not the rows whose status reads "Overdue".
  const chosenPayments: PaymentObligation[] = chosen.length ? all.filter((payment) => chosenIds.has(payment.id)) : [];
  const allTicked = visible.length > 0 && visible.every((row) => ticked.has(row.payment.id));
  const tick = (ids: string[], on: boolean) =>
    setTicked((current) => {
      const next = new Set(current);
      ids.forEach((id) => (on ? next.add(id) : next.delete(id)));
      return next;
    });
  const closeDialog = (open: boolean) => {
    if (!open) setDialog(null);
  };

  const summaryColumns = (header: string) => [textColumn(header, 'name', 26), countColumn('Waiting', 'count'), countColumn('Late', 'late'), textColumn('Average wait', 'wait', 16), moneyColumn('Amount', 'amount')];
  const summaryRows = (list: Summary[]) => list.map((row) => ({ ...row, wait: row.averageWait === null ? 'Not recorded' : formatWait(row.averageWait) }));
  const sheets = (): ExcelSheet[] => [
    {
      name: 'Pending work',
      columns: [
        textColumn('Payment', 'title', 34), textColumn('Vendor', 'vendor', 26), textColumn('Category', 'category', 22), textColumn('Project', 'project', 22), textColumn('Department', 'department'),
        textColumn('Step', 'step', 22), textColumn('With', 'with', 26), dayColumn('Due', 'due'), stampColumn('Waiting since', 'since'), textColumn('Waited', 'waited', 14),
        stampColumn('Deadline', 'deadline'), textColumn('Late by', 'late', 14), moneyColumn('Amount', 'amount'), moneyColumn('Still to pay', 'owed'), textColumn('Status', 'status', 18),
      ],
      rows: rows.map((row) => ({
        title: row.payment.title, vendor: row.payment.vendorName, category: row.payment.category, project: row.payment.projectName || '', department: row.payment.department || '',
        step: row.stepName, with: row.assigneeNames.join(', ') || 'Nobody', due: excelDay(row.payment.dueDate), since: excelStamp(row.arrivedAt),
        waited: row.waited === null ? 'Not recorded' : formatWait(row.waited), deadline: excelStamp(row.deadline), late: row.lateBy ? formatWait(row.lateBy) : '',
        amount: obligationAmountOf(row.payment), owed: isOpenObligation(row.payment) ? outstandingAmountOf(row.payment) : 0, status: row.payment.status,
      })),
    },
    { name: 'By step', columns: summaryColumns('Step'), rows: summaryRows(byStep) },
    { name: 'By person', columns: summaryColumns('Person'), rows: summaryRows(byPerson) },
  ];

  const moreCount = scope.activeCount + Number(category !== ALL);
  return (
    <ReportFrame id="pending-work" loading={loading} error={error} sheets={error ? undefined : sheets} period={`As at ${formatStamp(now)} · ${scope.label}`}>
      <FilterBar
        className="print:hidden"
        search={{ value: search, onChange: setSearch, placeholder: 'Payment, vendor, person…', className: 'sm:w-52' }}
        activeCount={moreCount + Number(step !== ALL) + Number(person !== ALL) + Number(state !== ALL)}
        onClear={() => {
          scope.reset();
          setSearch('');
          setStep(ALL);
          setPerson(ALL);
          setState(ALL);
          setCategory(ALL);
        }}
      >
        <OptionSelect label="Step" value={step} onChange={setStep} options={stepOptions} allLabel="All steps" />
        <OptionSelect label="With" value={person} onChange={setPerson} options={personOptions} allLabel="Everybody" />
        <OptionSelect label="State" value={state} onChange={setState} options={[{ value: 'late', label: 'Late' }, { value: 'hold', label: 'On hold' }, { value: 'time', label: 'In time' }]} allLabel="Late or not" />
        <RpMoreFilters activeCount={moreCount}>
          <RpFilterField label="Category" htmlFor="pending-work-category">
            <OptionSelect id="pending-work-category" label="Category" value={category} onChange={setCategory} options={optionsOf(pending.map((row) => row.payment.category))} allLabel="All categories" />
          </RpFilterField>
          <RpFilterField label="Project" htmlFor="pending-work-project">
            <OptionSelect id="pending-work-project" label="Project" value={scope.project} onChange={scope.setProject} options={scope.projectOptions} allLabel="All projects" />
          </RpFilterField>
          <RpFilterField label="Department" htmlFor="pending-work-department">
            <OptionSelect id="pending-work-department" label="Department" value={scope.department} onChange={scope.setDepartment} options={scope.departmentOptions} allLabel="All departments" />
          </RpFilterField>
        </RpMoreFilters>
      </FilterBar>

      <RpStatStrip
        label="Pending work"
        figures={[
          { label: 'Waiting', value: String(overall.count), note: plural(overall.count, 'payment'), accent: '#2a78d6' },
          { label: 'Late', value: String(overall.late), note: 'past the step’s deadline', accent: '#e11d48', alert: overall.late > 0, info: 'Past the deadline set when the payment reached its step, counted in the company’s working hours.' },
          { label: 'Average wait', value: overall.averageWait === null ? '—' : formatWait(overall.averageWait), note: longest ? `longest ${formatWait(longest)}` : undefined, accent: '#64748b', info: 'Time on the clock since the payment reached its step, nights and holidays included.' },
          { label: 'Amount', value: currency(overall.amount), note: `${currency(toPay)} still to pay`, accent: '#eb6834', info: 'The bill once received, the estimate before. A payment waiting for its receipt is counted here, though nothing is left to pay on it.' },
          { label: 'With nobody', value: String(unassigned), note: 'at a step, not assigned', accent: '#94a3b8', alert: unassigned > 0 },
        ]}
      />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <SummaryCard title="By step" header="Step" rows={byStep} active={step} onPick={setStep} info="Choose a step to list only what is waiting there." />
        <SummaryCard title="By person" header="Person" rows={byPerson} active={person} onPick={setPerson} info="A payment given to two people counts for both, so this can add up to more than the total. Choose a person to list only theirs." />
      </div>

      <TableCard
        title="Payments waiting"
        count={rows.length}
        total={pending.length}
        noun="payment"
        descriptionAs="info"
        description="The latest first, then the longest waiting."
        actions={
          canTick ? (
            <>
              {chosen.length > 0 && <span className="text-xs text-muted-foreground">{chosen.length} ticked</span>}
              {canReassign && (
                <Button type="button" variant="outline" size="sm" disabled={!chosen.length} onClick={() => setDialog('reassign')}>
                  <UserRoundCog className="mr-1.5 h-4 w-4" aria-hidden="true" />
                  Reassign
                </Button>
              )}
              {canRemind && (
                <Button type="button" size="sm" disabled={!chosen.length} onClick={() => setDialog('remind')}>
                  <BellRing className="mr-1.5 h-4 w-4" aria-hidden="true" />
                  Send reminder
                </Button>
              )}
            </>
          ) : undefined
        }
        footer={pager}
      >
        <Table>
          <TableHeader>
            <TableRow>
              {canTick && (
                <TableHead className="w-9 print:hidden">
                  <Checkbox aria-label="Tick every payment on this page" checked={allTicked} onCheckedChange={(on) => tick(visible.map((row) => row.payment.id), on === true)} />
                </TableHead>
              )}
              <TableHead className={canTick ? undefined : RP_PIN_START_HEAD}>Payment</TableHead>
              <TableHead>Vendor</TableHead>
              <TableHead>Step</TableHead>
              <TableHead>With</TableHead>
              <TableHead>Due</TableHead>
              <TableHead className="text-right">Amount</TableHead>
              <TableHead className="text-right">Waited</TableHead>
              <TableHead className="text-right">Late by</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {visible.map((row) => (
              <TableRow key={row.payment.id} className="cursor-pointer" data-state={chosenIds.has(row.payment.id) ? 'selected' : undefined} onClick={() => router.push(paymentHref(row.payment.id))}>
                {canTick && (
                  <TableCell className="w-9 print:hidden" onClick={(event) => event.stopPropagation()}>
                    <Checkbox aria-label={`Tick ${row.payment.title}`} checked={ticked.has(row.payment.id)} onCheckedChange={(on) => tick([row.payment.id], on === true)} />
                  </TableCell>
                )}
                <TableCell className={canTick ? undefined : RP_PIN_START}><NameLink href={paymentHref(row.payment.id)} name={row.payment.title} className="max-w-[12rem]" /></TableCell>
                <TableCell><Cut text={row.payment.vendorName} className="max-w-[8rem]" /></TableCell>
                <TableCell><Cut text={row.stepName} className="max-w-[8.5rem]" /></TableCell>
                <TableCell>{row.assigneeNames.length ? <Cut text={row.assigneeNames.join(', ')} className="max-w-[8rem]" /> : <StatusBadge tone="warning">Nobody</StatusBadge>}</TableCell>
                <TableCell className={row.payment.status === 'Overdue' ? 'whitespace-nowrap font-medium text-rose-700' : 'whitespace-nowrap'}>{formatDay(row.payment.dueDate)}</TableCell>
                <TableCell className="whitespace-nowrap text-right">{currency(obligationAmountOf(row.payment))}</TableCell>
                <TableCell className="whitespace-nowrap text-right" title={row.arrivedAt ? `Since ${formatStamp(row.arrivedAt)}` : undefined}>{row.waited === null ? '—' : formatWait(row.waited)}</TableCell>
                <TableCell className="whitespace-nowrap text-right" title={row.deadline ? `Deadline ${formatStamp(row.deadline)}` : undefined}>
                  {row.lateBy ? <StatusBadge tone="danger">{formatWait(row.lateBy)}</StatusBadge> : row.onHold ? <StatusBadge tone="neutral">On hold</StatusBadge> : '—'}
                </TableCell>
              </TableRow>
            ))}
            {!rows.length && <TableEmpty colSpan={canTick ? 9 : 8}>Nothing is waiting for these filters.</TableEmpty>}
          </TableBody>
        </Table>
      </TableCard>

      <ReminderDialog open={dialog === 'remind'} onOpenChange={closeDialog} payments={chosenPayments} onDone={() => setTicked(new Set())} />
      <ReassignDialog open={dialog === 'reassign'} onOpenChange={closeDialog} payments={chosenPayments} target="step" onDone={() => setTicked(new Set())} />
    </ReportFrame>
  );
}

/** Next needs the boundary around a component that reads the query string, or the build fails. */
export default function PendingWorkReport() {
  return (
    <Suspense fallback={<ReportLoading />}>
      <PendingWorkView />
    </Suspense>
  );
}
