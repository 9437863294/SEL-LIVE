'use client';

/**
 * Workflow Completion: the work done at each step in a period: how much, how long it took, and how
 * much of it inside the step's allowed hours, by step and by person, with every action behind it.
 *
 * The period is when the work was done. It used to be the payments' due month, so a December report
 * left out work done in December on January's bills and listed work done long before.
 *
 * The steps are the bill's. Payments used to be recorded and closed by hand at two more; what was done
 * there is still listed, under the steps' old names.
 *
 * Steps are judged by visit (arrival to leaving), people by what each of them did; see
 * `reports/workflow-visits.ts` for what counts as either.
 */

import { Suspense, useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { History, Timer } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useAuth } from '@/components/auth/AuthProvider';
import { FilterBar } from '@/components/shared/filter-bar';
import { StatusBadge, type StatusTone } from '@/components/shared/status-badge';
import { TableCard } from '@/components/shared/table-card';
import { chartChrome } from '@/components/ui/chart';
import { Table, TableBody, TableCell, TableEmpty, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { personOptionLabel } from '@/lib/people-directory';
import { recurringDateOnly } from '@/lib/recurring-payments';
import type { ExcelSheet } from '@/lib/report-excel';
import { ReportFrame } from './report-frame';
import { ReportLoading } from './report-ui';
import { Cut, NameLink, formatStamp, paymentHref, plural } from './reports/cells';
import { countColumn, dayColumn, excelDay, excelStamp, hoursColumn, percentColumn, stampColumn, textColumn } from './reports/excel';
import { ALL, askedFor, OptionSelect, optionsOf, useReportScope } from './reports/filters';
import { usePaged } from './reports/paged';
import { inRange } from './reports/period';
import { PeriodFilter, useReportPeriod } from './reports/period-filter';
import { useWorkingCalendar } from './reports/use-report-data';
import { formatHours, walkWorkflow, type ActionKind, type StepAction, type StepVisit } from './reports/workflow-visits';
import { RP_PIN_START, RP_PIN_START_HEAD, RpEmpty, RpFilterField, RpLegend, RpMoreFilters, RpPanel, RpStatStrip, RpTooltipBox, rpAxis, useRpSeries } from './rp-ui';
import { useObligations, useToday, useWorkflowSteps } from './use-rp-data';

const KIND_TONE: Record<ActionKind, StatusTone> = { done: 'success', returned: 'warning', rejected: 'danger', held: 'neutral' };
const RESULT_OPTIONS = [
  { value: 'late', label: 'Late' },
  { value: 'time', label: 'In time' },
  { value: 'returned', label: 'Sent back' },
  { value: 'rejected', label: 'Rejected' },
  { value: 'held', label: 'Put on hold' },
];

interface Timing {
  average: number | null;
  slowest: number | null;
  inTime: number;
  /** How many could be judged; the rate is over these, not over everything done. */
  judged: number;
  rate: number | null;
}

function timingOf(items: Array<Pick<StepVisit, 'hours' | 'onTime'>>): Timing {
  const hours = items.map((item) => item.hours).filter((value): value is number => value !== null);
  const judged = items.filter((item) => item.onTime !== null);
  const inTime = judged.filter((item) => item.onTime).length;
  return {
    average: hours.length ? hours.reduce((sum, value) => sum + value, 0) / hours.length : null,
    slowest: hours.length ? hours.reduce((most, value) => Math.max(most, value), 0) : null,
    inTime, judged: judged.length,
    rate: judged.length ? (inTime / judged.length) * 100 : null,
  };
}

const formatRate = (rate: number | null) => (rate === null ? '—' : `${rate.toFixed(0)}%`);

interface StepRow extends Timing {
  id: string;
  name: string;
  /** Working hours allowed; `null` for a step no longer in the workflow. */
  allowed: number | null;
  done: number;
  returned: number;
  rejected: number;
  held: number;
  waiting: number;
}

function HoursChart({ rows }: { rows: StepRow[] }) {
  const series = useRpSeries();
  const data = rows.filter((row) => row.average !== null).map((row) => ({ name: row.name, average: row.average, allowed: row.allowed }));
  if (!data.length) return <RpEmpty>No finished steps with a recorded time in this period.</RpEmpty>;
  return (
    <div style={{ height: data.length * 52 + 32 }} role="img" aria-label="Average working hours taken at each step beside the hours allowed; the same figures are in the table above">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} layout="vertical" margin={{ top: 4, right: 12, left: 0, bottom: 0 }} barGap={2} barCategoryGap="26%">
          <CartesianGrid horizontal={false} stroke={chartChrome.grid} />
          <XAxis type="number" {...rpAxis} tickFormatter={(value: number) => `${value} h`} />
          <YAxis type="category" dataKey="name" {...rpAxis} width={118} tickFormatter={(name: string) => (name.length > 18 ? `${name.slice(0, 17)}…` : name)} />
          <Tooltip
            cursor={chartChrome.cursor}
            content={({ active, payload }) => {
              const row = active ? (payload?.[0]?.payload as (typeof data)[number] | undefined) : undefined;
              if (!row) return null;
              return (
                <RpTooltipBox
                  title={row.name}
                  rows={[
                    { label: 'Average taken', value: formatHours(row.average), color: series.blue, strong: true },
                    { label: 'Allowed', value: formatHours(row.allowed), color: series.muted },
                  ]}
                />
              );
            }}
          />
          <Bar dataKey="average" fill={series.blue} radius={[0, 4, 4, 0]} maxBarSize={14} isAnimationActive={false} />
          <Bar dataKey="allowed" fill={series.muted} radius={[0, 4, 4, 0]} maxBarSize={14} isAnimationActive={false} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

function WorkflowCompletionView() {
  const router = useRouter();
  const params = useSearchParams();
  const { users } = useAuth();
  const { rows: payments, loading, error } = useObligations();
  const steps = useWorkflowSteps();
  const calendar = useWorkingCalendar();
  const { today } = useToday();
  const period = useReportPeriod(today, params);
  const scope = useReportScope(payments, params);
  const { matches } = scope;
  const { range } = period;
  const [search, setSearch] = useState('');
  const [step, setStep] = useState(ALL);
  const [person, setPerson] = useState(ALL);
  const [result, setResult] = useState(ALL);
  const [category, setCategory] = useState(() => askedFor(params, 'category'));
  const [owner, setOwner] = useState(ALL);
  const series = useRpSeries();

  const people = useMemo(() => new Map(users.map((user) => [user.id, user])), [users]);
  const walked = useMemo(() => {
    const actions: Array<StepAction & { day: string }> = [];
    const visits: Array<StepVisit & { day: string }> = [];
    if (!calendar) return { actions, visits };
    const dayOf = (ms: number) => (ms ? recurringDateOnly(new Date(ms)) : '');
    for (const payment of payments) {
      const walk = walkWorkflow(payment, steps, calendar);
      walk.actions.forEach((action) => actions.push({ ...action, day: dayOf(action.at) }));
      walk.visits.forEach((visit) => visits.push({ ...visit, day: dayOf(visit.leftAt) }));
    }
    actions.sort((a, b) => b.at - a.at);
    return { actions, visits };
  }, [payments, steps, calendar]);
  const actionDays = useMemo(() => walked.actions.map((action) => action.day), [walked.actions]);

  // Whose name an action goes under: the directory's, so a renamed person is one row. The history's
  // own copy is for somebody whose account is gone.
  const personOf = (action: StepAction) => people.get(action.userId)?.name || action.userName || 'Unknown person';
  const personKey = (action: StepAction) => action.userId || action.userName || 'unknown';

  const inScope = (item: { payment: StepAction['payment']; day: string }) =>
    inRange(item.day, range) && matches(item.payment) &&
    (category === ALL || item.payment.category === category) &&
    (owner === ALL || item.payment.assignedTo === owner);
  const scopedActions = walked.actions.filter(inScope);
  const scopedVisits = walked.visits.filter(inScope);
  const actionsHere = scopedActions.filter((action) => (step === ALL || action.stepId === step) && (person === ALL || personKey(action) === person));
  // Choosing a person asks about their work, so the steps then count their visits: the ones they ended.
  const endedBy = new Set(actionsHere.map((action) => `${action.payment.id}|${action.stepId}|${action.at}`));
  const visitsHere = scopedVisits.filter((visit) => (step === ALL || visit.stepId === step) && (person === ALL || endedBy.has(`${visit.payment.id}|${visit.stepId}|${visit.leftAt}`)));

  const stepIds = [...steps.map((item) => item.id), ...new Set(actionsHere.map((action) => action.stepId).filter((id) => !steps.some((item) => item.id === id)))];
  const byStep = stepIds
    .map<StepRow>((id) => {
      const known = steps.find((item) => item.id === id);
      const visits = visitsHere.filter((visit) => visit.stepId === id);
      const actions = actionsHere.filter((action) => action.stepId === id);
      return {
        id, name: known?.name ?? actions[0]?.stepName ?? 'Unknown step', allowed: known ? Math.max(1, Number(known.tat) || 0) : null,
        done: visits.filter((visit) => visit.outcome === 'done').length,
        returned: visits.filter((visit) => visit.outcome === 'returned').length,
        rejected: visits.filter((visit) => visit.outcome === 'rejected').length,
        held: actions.filter((action) => action.kind === 'held').length,
        // The position now, whatever the period: work not finished has no date to be in it by.
        waiting: !known ? 0 : payments.filter((payment) =>
          payment.workflowStatus === 'In Progress' && payment.currentStepId === id && matches(payment) &&
          (category === ALL || payment.category === category) && (owner === ALL || payment.assignedTo === owner) &&
          (person === ALL || Boolean(payment.assignees?.includes(person)))).length,
        ...timingOf(visits),
      };
    })
    .filter((row) => step === ALL || row.id === step);

  const byPerson = [...new Set(actionsHere.map(personKey))]
    .map((key) => {
      const actions = actionsHere.filter((action) => personKey(action) === key);
      return {
        key, name: personOf(actions[0]), count: actions.length,
        returned: actions.filter((action) => action.kind === 'returned' || action.kind === 'rejected').length,
        held: actions.filter((action) => action.kind === 'held').length,
        ...timingOf(actions.filter((action) => action.kind !== 'held')),
      };
    })
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));

  const needle = search.trim().toLowerCase();
  const listed = actionsHere.filter((action) =>
    (result === ALL || (result === 'late' ? action.onTime === false : result === 'time' ? action.onTime === true : action.kind === result)) &&
    (!needle || `${action.payment.title} ${action.payment.vendorName} ${personOf(action)} ${action.comment}`.toLowerCase().includes(needle)));

  const overall = timingOf(visitsHere);
  const finished = visitsHere.filter((visit) => visit.outcome === 'done').length;
  const sentBack = visitsHere.filter((visit) => visit.outcome === 'returned').length;
  const rejected = visitsHere.filter((visit) => visit.outcome === 'rejected').length;
  const slowest = visitsHere.reduce<StepVisit | null>((most, visit) => ((visit.hours ?? -1) > (most?.hours ?? -1) ? visit : most), null);

  const personOptions = useMemo(() => {
    const names = new Map<string, string>();
    for (const action of walked.actions) {
      const user = people.get(action.userId);
      names.set(action.userId || action.userName || 'unknown', user ? personOptionLabel(user) : action.userName || 'Unknown person');
    }
    return [...names].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label));
  }, [walked.actions, people]);
  const stepOptions = useMemo(() => {
    const past = new Map(walked.actions.filter((action) => !steps.some((item) => item.id === action.stepId)).map((action) => [action.stepId, `${action.stepName} (past step)`]));
    return [...steps.map((item) => ({ value: item.id, label: item.name })), ...[...past].map(([value, label]) => ({ value, label }))];
  }, [walked.actions, steps]);
  const ownerOptions = useMemo(
    () =>
      [...new Set(payments.map((payment) => payment.assignedTo).filter((id): id is string => Boolean(id)))]
        .map((id) => {
          const user = people.get(id);
          return { value: id, label: user ? personOptionLabel(user) : 'Unknown person' };
        })
        .sort((a, b) => a.label.localeCompare(b.label)),
    [payments, people],
  );

  const resetKey = `${range.from}|${range.to}|${step}|${person}|${result}|${category}|${owner}|${scope.project}|${scope.department}|${needle}`;
  const { visible, pager } = usePaged(listed, resetKey);
  const onTimeText = (action: StepAction) => (action.onTime === null ? '—' : action.onTime ? 'Yes' : 'Late');

  const sheets = (): ExcelSheet[] => [
    {
      name: 'By step',
      columns: [
        textColumn('Step', 'name', 24), hoursColumn('Allowed (h)', 'allowed'), countColumn('Done', 'done'), countColumn('Sent back', 'returned'), countColumn('Rejected', 'rejected'), countColumn('Holds', 'held'),
        percentColumn('In time', 'rate'), hoursColumn('Average (h)', 'average'), hoursColumn('Slowest (h)', 'slowest'), countColumn('Waiting now', 'waiting', 14),
      ],
      rows: byStep.map((row) => ({ ...row })),
    },
    {
      name: 'By person',
      columns: [textColumn('Person', 'name', 26), countColumn('Actions', 'count'), percentColumn('In time', 'rate'), hoursColumn('Average (h)', 'average'), hoursColumn('Slowest (h)', 'slowest'), countColumn('Sent back or rejected', 'returned', 22), countColumn('Holds', 'held')],
      rows: byPerson.map((row) => ({ ...row })),
    },
    {
      name: 'Every action',
      columns: [
        stampColumn('When', 'when'), textColumn('Payment', 'title', 34), textColumn('Vendor', 'vendor', 26), dayColumn('Due', 'due'), textColumn('Step', 'step', 22), textColumn('Action', 'action'),
        textColumn('By', 'by', 24), hoursColumn('Hours taken', 'hours'), textColumn('In time', 'onTime', 10), textColumn('Comment', 'comment', 40),
      ],
      rows: listed.map((action) => ({
        when: excelStamp(action.at), title: action.payment.title, vendor: action.payment.vendorName, due: excelDay(action.payment.dueDate), step: action.stepName, action: action.action,
        by: personOf(action), hours: action.hours, onTime: action.onTime === null ? '' : action.onTime ? 'Yes' : 'Late', comment: action.comment,
      })),
    },
  ];

  const moreCount = scope.activeCount + Number(category !== ALL) + Number(owner !== ALL) + Number(result !== ALL);
  return (
    <ReportFrame id="workflow-completion" loading={loading || !calendar} error={error} sheets={error ? undefined : sheets} period={`Work done in ${range.label} · ${scope.label}`}>
      <FilterBar
        className="print:hidden"
        activeCount={moreCount + Number(period.changed) + Number(step !== ALL) + Number(person !== ALL)}
        onClear={() => {
          period.reset();
          scope.reset();
          setSearch('');
          setStep(ALL);
          setPerson(ALL);
          setResult(ALL);
          setCategory(ALL);
          setOwner(ALL);
        }}
      >
        <PeriodFilter value={period.period} onChange={period.setPeriod} dates={actionDays} today={today} />
        <OptionSelect label="Step" value={step} onChange={setStep} options={stepOptions} allLabel="All steps" />
        <OptionSelect label="Done by" value={person} onChange={setPerson} options={personOptions} allLabel="Everybody" />
        <RpMoreFilters activeCount={moreCount}>
          <RpFilterField label="Result (list only)" htmlFor="completion-result">
            <OptionSelect id="completion-result" label="Result" value={result} onChange={setResult} options={RESULT_OPTIONS} allLabel="Every action" />
          </RpFilterField>
          <RpFilterField label="Category" htmlFor="completion-category">
            <OptionSelect id="completion-category" label="Category" value={category} onChange={setCategory} options={optionsOf(payments.map((payment) => payment.category))} allLabel="All categories" />
          </RpFilterField>
          <RpFilterField label="Project" htmlFor="completion-project">
            <OptionSelect id="completion-project" label="Project" value={scope.project} onChange={scope.setProject} options={scope.projectOptions} allLabel="All projects" />
          </RpFilterField>
          <RpFilterField label="Department" htmlFor="completion-department">
            <OptionSelect id="completion-department" label="Department" value={scope.department} onChange={scope.setDepartment} options={scope.departmentOptions} allLabel="All departments" />
          </RpFilterField>
          <RpFilterField label="Payment owner" htmlFor="completion-owner">
            <OptionSelect id="completion-owner" label="Payment owner" value={owner} onChange={setOwner} options={ownerOptions} allLabel="Every owner" />
          </RpFilterField>
        </RpMoreFilters>
      </FilterBar>

      <RpStatStrip
        label="Work done in the period"
        figures={[
          { label: 'Steps finished', value: finished.toLocaleString('en-IN'), note: plural(new Set(visitsHere.map((visit) => visit.payment.id)).size, 'payment'), accent: '#2a78d6', info: 'Times a payment was worked at a step and moved on. A payment sent back and done again counts twice.' },
          { label: 'In time', value: formatRate(overall.rate), note: overall.judged ? `${overall.inTime} of ${overall.judged}` : 'nothing to judge', accent: '#1baf7a', info: 'Finished inside the step’s allowed hours, counted in the company’s working hours from when the payment reached the step. Judged against the hours allowed today.' },
          { label: 'Average', value: formatHours(overall.average), note: 'working hours a step', accent: '#64748b' },
          { label: 'Slowest', value: formatHours(slowest?.hours), note: slowest?.hours ? `${slowest.stepName}: ${slowest.payment.title}` : undefined, accent: '#eb6834' },
          { label: 'Sent back', value: String(sentBack), note: rejected ? `${rejected} rejected` : 'none rejected', accent: '#e11d48' },
        ]}
      />

      <TableCard
        title="By step"
        icon={Timer}
        descriptionAs="info"
        description="Hours are working hours, from the payment reaching the step to leaving it. Holds are counted each time one was set. Waiting now is today’s position and does not follow the period."
        scroll="natural"
      >
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className={RP_PIN_START_HEAD}>Step</TableHead>
              <TableHead className="text-right">Done</TableHead>
              <TableHead className="text-right">In time</TableHead>
              <TableHead className="text-right">Allowed</TableHead>
              <TableHead className="text-right">Average</TableHead>
              <TableHead className="text-right">Slowest</TableHead>
              <TableHead className="text-right">Sent back</TableHead>
              <TableHead className="text-right">Rejected</TableHead>
              <TableHead className="text-right">Holds</TableHead>
              <TableHead className="text-right">Waiting now</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {byStep.map((row) => {
              const over = row.average !== null && row.allowed !== null && row.average > row.allowed;
              return (
                <TableRow key={row.id}>
                  <TableCell className={RP_PIN_START}><Cut text={row.name} className="max-w-[12rem] font-medium" /></TableCell>
                  <TableCell className="text-right">{row.done || '—'}</TableCell>
                  <TableCell className="text-right">{formatRate(row.rate)}</TableCell>
                  <TableCell className="text-right">{formatHours(row.allowed)}</TableCell>
                  <TableCell className={over ? 'text-right font-medium text-rose-700' : 'text-right'}>{formatHours(row.average)}</TableCell>
                  <TableCell className="text-right">{formatHours(row.slowest)}</TableCell>
                  <TableCell className="text-right">{row.returned || '—'}</TableCell>
                  <TableCell className="text-right">{row.rejected || '—'}</TableCell>
                  <TableCell className="text-right">{row.held || '—'}</TableCell>
                  <TableCell className="text-right">{row.waiting || '—'}</TableCell>
                </TableRow>
              );
            })}
            {!byStep.length && <TableEmpty colSpan={10}>No work was done for these filters.</TableEmpty>}
          </TableBody>
        </Table>
      </TableCard>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <RpPanel
          title="Average hours against allowed"
          aside={<RpLegend items={[{ label: 'Average taken', color: series.blue }, { label: 'Allowed', color: series.muted }]} />}
        >
          <HoursChart rows={byStep} />
        </RpPanel>
        <TableCard
          title="By person"
          descriptionAs="info"
          description="Everything each person did at a step. Hours run from when it reached them, so a second approver is not charged with the first one’s time; in time is still against the step’s deadline."
        >
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Person</TableHead>
                <TableHead className="text-right">Actions</TableHead>
                <TableHead className="text-right">In time</TableHead>
                <TableHead className="text-right">Average</TableHead>
                <TableHead className="text-right">Sent back</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {byPerson.map((row) => (
                <TableRow key={row.key}>
                  <TableCell><Cut text={row.name} className="max-w-[11rem] font-medium" /></TableCell>
                  <TableCell className="text-right">{row.count}</TableCell>
                  <TableCell className="text-right">{formatRate(row.rate)}</TableCell>
                  <TableCell className="text-right">{formatHours(row.average)}</TableCell>
                  <TableCell className="text-right">{row.returned || '—'}</TableCell>
                </TableRow>
              ))}
              {!byPerson.length && <TableEmpty colSpan={5}>Nobody worked a step for these filters.</TableEmpty>}
            </TableBody>
          </Table>
        </TableCard>
      </div>

      <TableCard
        title="Every action"
        icon={History}
        count={listed.length}
        noun="action"
        toolbar={<FilterBar search={{ value: search, onChange: setSearch, placeholder: 'Payment, vendor, person, comment…', className: 'sm:w-72' }} onClear={() => setSearch('')} />}
        footer={pager}
      >
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className={RP_PIN_START_HEAD}>Payment</TableHead>
              <TableHead>When</TableHead>
              <TableHead>Step</TableHead>
              <TableHead>Action</TableHead>
              <TableHead>By</TableHead>
              <TableHead className="text-right">Took</TableHead>
              <TableHead>In time</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {visible.map((action, index) => (
              <TableRow key={`${action.payment.id}-${action.stepId}-${action.at}-${index}`} className="cursor-pointer" onClick={() => router.push(paymentHref(action.payment.id))}>
                <TableCell className={RP_PIN_START}><NameLink href={paymentHref(action.payment.id)} name={action.payment.title} /></TableCell>
                <TableCell className="whitespace-nowrap">{formatStamp(action.at)}</TableCell>
                <TableCell><Cut text={action.stepName} /></TableCell>
                <TableCell className="whitespace-nowrap"><StatusBadge tone={KIND_TONE[action.kind]} title={action.comment || undefined}>{action.action}</StatusBadge></TableCell>
                <TableCell><Cut text={personOf(action)} /></TableCell>
                <TableCell className="whitespace-nowrap text-right">{formatHours(action.hours)}</TableCell>
                <TableCell className="whitespace-nowrap">{action.onTime === false ? <StatusBadge tone="danger">Late</StatusBadge> : onTimeText(action)}</TableCell>
              </TableRow>
            ))}
            {!listed.length && <TableEmpty colSpan={7}>No actions for these filters.</TableEmpty>}
          </TableBody>
        </Table>
      </TableCard>
    </ReportFrame>
  );
}

/** Next needs the boundary around a component that reads the query string, or the build fails. */
export default function WorkflowCompletionReport() {
  return (
    <Suspense fallback={<ReportLoading />}>
      <WorkflowCompletionView />
    </Suspense>
  );
}
