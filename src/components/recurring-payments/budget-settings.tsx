'use client';

import { Suspense, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { AlertTriangle, Copy, Gauge, Loader2, Plus, Save, Split, Trash2 } from 'lucide-react';
import { useAuth } from '@/components/auth/AuthProvider';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { FormDialog } from '@/components/shared/form-dialog';
import { InfoTip } from '@/components/shared/info-tip';
import { PageHeader } from '@/components/shared/page-header';
import { TableCard } from '@/components/shared/table-card';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useAuthorization } from '@/hooks/useAuthorization';
import { useToast } from '@/hooks/use-toast';
import { currency } from '@/lib/recurring-payments';
import { financialYearOf, percentOf } from '@/lib/recurring-payments-analytics';
import {
  NOT_RECORDED, budgetFromCosts, budgetTotal, costByCategory, splitTotal, yearCostItems, type BudgetLine, type BudgetProjectSplit,
} from '@/lib/recurring-payments-budgets';
import { cn } from '@/lib/utils';
import { ChoiceSelect, YearSelect, type Choice } from './matrix/controls';
import { useCycleOptions, useScopeNames, useYearOptions } from './matrix/hooks';
import { ReportErrorBanner, ReportLoading } from './report-ui';
import { saveBudgetYear, useBudgets, useCategoryNames } from './use-budgets';
import { useMasters, useObligations, useToday } from './use-rp-data';

/** A row while it is edited. An empty amount is "no budget", which is not a budget of 0. */
interface DraftLine {
  amount: string;
  projects: BudgetProjectSplit[];
}
type Draft = Record<string, DraftLine>;

const toDraft = (lines: readonly BudgetLine[]): Draft =>
  Object.fromEntries(lines.map((line) => [line.category, { amount: String(Math.round(line.amount)), projects: line.projects ?? [] }]));

const toLines = (draft: Draft): BudgetLine[] =>
  Object.entries(draft)
    .filter(([, line]) => line.amount !== '')
    .map(([category, line]) => ({ category, amount: Number(line.amount), ...(line.projects.length ? { projects: line.projects } : {}) }));

const previousYearOf = (year: string) => financialYearOf(`${Number(year.slice(0, 4)) - 1}-04-01`);
/** Rupees only: paise are dropped rather than read as two more digits. */
const digitsOf = (text: string) => text.replace(/\..*$/, '').replace(/\D/g, '').replace(/^0+(?=\d)/, '');

/** A rupee amount: plain digits while it is typed, grouped in lakhs when it is not. */
function AmountInput({ value, onChange, label, disabled, className, id }: { value: string; onChange: (digits: string) => void; label?: string; disabled?: boolean; className?: string; id?: string }) {
  const [typing, setTyping] = useState(false);
  return (
    <Input
      id={id}
      inputMode="numeric"
      autoComplete="off"
      aria-label={label}
      placeholder="Not set"
      disabled={disabled}
      value={typing || value === '' ? value : Number(value).toLocaleString('en-IN')}
      onFocus={() => setTyping(true)}
      onBlur={() => setTyping(false)}
      onChange={(event) => onChange(digitsOf(event.target.value))}
      className={cn('text-right tabular-nums', className)}
    />
  );
}

function BudgetSettingsPage() {
  const params = useSearchParams();
  const { user } = useAuth();
  const { can, isLoading } = useAuthorization();
  const { toast } = useToast();
  const { today } = useToday();
  const obligations = useObligations();
  const masters = useMasters();
  const budgets = useBudgets();
  const categoryNames = useCategoryNames();
  const cycleOptions = useCycleOptions();
  const { activeProjects, projectOf } = useScopeNames();
  const canEdit = can('Edit', 'Recurring Payments.Settings');

  const thisYear = financialYearOf(today);
  const [year, setYear] = useState(() => (/^\d{4}-\d{2}$/.test(params?.get('year') || '') ? (params?.get('year') as string) : thisYear));
  /** `null` until something is changed, so the page follows the saved budgets until then. */
  const [draft, setDraft] = useState<Draft | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const [percent, setPercent] = useState('5');
  const [showUnused, setShowUnused] = useState(false);
  const [splitting, setSplitting] = useState<string | null>(null);
  // The question outlives its dialog, so its text does not change while the dialog closes.
  const [question, setQuestion] = useState<{ title: string; description: string; confirmLabel: string; run: () => void } | null>(null);
  const [asking, setAsking] = useState(false);
  const ask = (next: NonNullable<typeof question>) => {
    setQuestion(next);
    setAsking(true);
  };
  const [saving, setSaving] = useState(false);

  const paymentYears = useYearOptions(obligations.rows, today, true);
  const years = useMemo(() => [...new Set([year, ...paymentYears, ...Object.keys(budgets.book.years)])].sort().reverse(), [paymentYears, budgets.book, year]);
  const previousYear = previousYearOf(year);
  // The year before is still running while next year's budget is made: its bills so far are not its cost.
  const previousRunning = previousYear === thisYear;

  const saved = useMemo(() => toDraft(budgets.book.years[year]?.lines ?? []), [budgets.book, year]);
  const previousLines = budgets.book.years[previousYear]?.lines ?? [];
  const shown = draft ?? saved;
  const warningText = warning ?? String(budgets.book.warningPercent);
  const warningPercent = Number(warningText);
  const warningValid = warningPercent >= 1 && warningPercent <= 100;
  const dirty = draft !== null || warning !== null;

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const costs = useMemo(() => {
    const of = (financialYear: string) => yearCostItems({ masters: masters.rows, payments: obligations.rows, allPayments: obligations.all, financialYear, today, options: cycleOptions });
    return { committed: costByCategory(of(year), 'forecast'), previous: costByCategory(of(previousYear), previousRunning ? 'forecast' : 'billed') };
  }, [masters.rows, obligations.rows, obligations.all, year, previousYear, previousRunning, today, cycleOptions]);

  const { used, unused } = useMemo(() => {
    const inUse = new Set([...Object.keys(shown), ...[...costs.committed, ...costs.previous].filter(([, amount]) => amount > 0).map(([name]) => name)]);
    inUse.delete(NOT_RECORDED);
    const byName = (a: string, b: string) => a.localeCompare(b);
    return { used: [...inUse].sort(byName), unused: categoryNames.filter((name) => !inUse.has(name)).sort(byName) };
  }, [shown, costs, categoryNames]);

  const uncategorised = { previous: costs.previous.get(NOT_RECORDED) || 0, committed: costs.committed.get(NOT_RECORDED) || 0 };
  const visible = showUnused ? [...used, ...unused] : used;
  const lines = toLines(shown);
  const sum = (map: ReadonlyMap<string, number>) => [...map.values()].reduce((total, amount) => total + amount, 0);
  const totals = { previous: sum(costs.previous), committed: sum(costs.committed), budget: budgetTotal(lines) };
  const overSplit = Object.values(shown).filter((line) => splitTotal(line) > Number(line.amount || 0)).length;

  const setLine = (category: string, patch: Partial<DraftLine>) =>
    setDraft((current) => {
      const base = current ?? saved;
      return { ...base, [category]: { ...(base[category] ?? { amount: '', projects: [] }), ...patch } };
    });
  const discard = () => {
    setDraft(null);
    setWarning(null);
  };
  const changeYear = (next: string) => {
    const go = () => {
      discard();
      setYear(next);
    };
    if (!dirty) return go();
    ask({ title: 'Leave without saving?', description: `The changes made to FY ${year} have not been saved.`, confirmLabel: 'Discard changes', run: go });
  };
  /** Fills the page from another year; asks first when there is something to lose. */
  const fill = (next: BudgetLine[], from: string) => {
    const run = () => setDraft(toDraft(next));
    if (!lines.length) return run();
    ask({ title: 'Replace the budgets on this page?', description: `The amounts and project splits of FY ${year} are replaced with ${from}. Nothing is stored until you press Save.`, confirmLabel: 'Replace', run });
  };

  async function save() {
    if (!canEdit || !user || !warningValid || overSplit) return;
    setSaving(true);
    try {
      await saveBudgetYear({ organizationId: user.organizationId || 'default', actor: user, financialYear: year, lines, warningPercent });
      discard();
      toast({ title: `Budgets for FY ${year} saved` });
    } catch {
      toast({ title: 'The budgets could not be saved', description: 'Nothing was changed. Check your connection and that you still hold the Settings Edit right.', variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  }

  if (isLoading || budgets.loading || obligations.loading || masters.loading) return <ReportLoading />;

  const header = (
    <PageHeader
      icon={Gauge}
      backHref="/recurring-payments/settings"
      backLabel="Back to settings"
      breadcrumbs={[{ label: 'Recurring Payments', href: '/recurring-payments' }, { label: 'Settings', href: '/recurring-payments/settings' }]}
      title="Budgets"
    />
  );
  if (!canEdit && !can('View', 'Recurring Payments.Settings')) {
    return (
      <div className="space-y-4">
        {header}
        <Card className="px-4 py-16 text-center">
          <AlertTriangle className="mx-auto mb-3 h-8 w-8 text-amber-500" aria-hidden="true" />
          <p className="font-medium text-muted-foreground">You don&apos;t have permission to view budgets.</p>
        </Card>
      </div>
    );
  }

  const previousHead = `FY ${previousYear} ${previousRunning ? 'forecast' : 'cost'}`;
  const percentNumber = Number(percent);
  const percentValid = percent.trim() !== '' && Number.isFinite(percentNumber) && percentNumber >= -100 && percentNumber <= 1000;

  return (
    <div className="space-y-4">
      {header}
      {(budgets.error || obligations.error || masters.error) && <ReportErrorBanner message={budgets.error ? 'The saved budgets could not be loaded, so nothing can be changed here. Check your connection and refresh the page.' : 'Payments or masters could not be loaded, so the cost columns are not complete. Check your connection and refresh the page.'} />}

      <Card className="flex flex-col gap-4 p-4 sm:flex-row sm:flex-wrap sm:items-end">
        <div className="space-y-1">
          <label htmlFor="budget-year" className="block text-xs font-medium text-muted-foreground">Budget for</label>
          <YearSelect id="budget-year" value={year} onChange={changeYear} years={years} className="w-full sm:w-40" />
        </div>
        <div className="space-y-1">
          <span className="flex items-center gap-1.5">
            <label htmlFor="budget-warning" className="text-xs font-medium text-muted-foreground">Warn when used reaches</label>
            <InfoTip label="About the warning level">Budget vs Actual marks a category “Near the limit” once its bills reach this share of its budget. It applies to every year.</InfoTip>
          </span>
          <span className="flex items-center gap-2">
            <Input id="budget-warning" inputMode="numeric" value={warningText} onChange={(event) => setWarning(digitsOf(event.target.value).slice(0, 3))} disabled={!canEdit || budgets.error} aria-invalid={!warningValid} className="w-20 text-right tabular-nums" />
            <span className="text-sm">%</span>
          </span>
        </div>
        {canEdit && !budgets.error && (
          <div className="flex flex-col gap-2 sm:ml-auto sm:flex-row sm:flex-wrap sm:items-end">
            <div className="flex items-end gap-2">
              <div className="space-y-1">
                <label htmlFor="budget-raise" className="block text-xs font-medium text-muted-foreground">Raise by</label>
                <span className="flex items-center gap-2">
                  <Input id="budget-raise" inputMode="decimal" value={percent} onChange={(event) => setPercent(event.target.value.replace(/[^\d.-]/g, ''))} aria-invalid={!percentValid} className="w-20 text-right tabular-nums" />
                  <span className="text-sm">%</span>
                </span>
              </div>
              <Button
                type="button"
                variant="outline"
                disabled={!percentValid || !totals.previous}
                onClick={() => fill(budgetFromCosts(costs.previous, percentNumber), `the ${previousRunning ? 'forecast' : 'cost'} of FY ${previousYear}, changed by ${percentNumber}%`)}
              >
                <Copy className="mr-2 h-4 w-4" aria-hidden="true" />
                Copy {previousHead}
              </Button>
            </div>
            <Button type="button" variant="outline" disabled={!previousLines.length} title={previousLines.length ? undefined : `FY ${previousYear} has no budget`} onClick={() => fill(previousLines, `the budgets of FY ${previousYear}`)}>
              <Copy className="mr-2 h-4 w-4" aria-hidden="true" />
              Copy FY {previousYear} budget
            </Button>
          </div>
        )}
      </Card>

      <TableCard
        title={`Category budgets, FY ${year}`}
        count={visible.length}
        noun="row"
        scroll="natural"
        descriptionAs="info"
        description={
          <>
            A budget covers the payments due in the year. “{previousHead}” is {previousRunning ? 'what that year is expected to cost by its end' : 'the bills of that year'}.
            “Committed” is what this year already costs: every payment on the register, and the cycles running masters still have to raise.
            Leave a budget empty to set none; 0 means nothing may be spent.
          </>
        }
        actions={unused.length > 0 && (
          <Button type="button" variant="outline" size="sm" aria-pressed={showUnused} onClick={() => setShowUnused(!showUnused)}>
            {showUnused ? 'Hide unused categories' : `Show ${unused.length} unused ${unused.length === 1 ? 'category' : 'categories'}`}
          </Button>
        )}
      >
        <Table className="min-w-[52rem]">
          <TableHeader>
            <TableRow>
              <TableHead>Category</TableHead>
              <TableHead className="text-right">{previousHead}</TableHead>
              <TableHead className="text-right">Committed</TableHead>
              <TableHead className="w-44 text-right">Budget</TableHead>
              <TableHead className="text-right">Change on FY {previousYear}</TableHead>
              <TableHead className="w-44">Projects</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {visible.map((category) => {
              const line = shown[category];
              const previous = costs.previous.get(category) || 0;
              const budget = line && line.amount !== '' ? Number(line.amount) : null;
              const change = budget === null ? null : percentOf(budget - previous, previous);
              const tooMuch = line ? splitTotal(line) > Number(line.amount || 0) : false;
              const splits = line?.projects.length ?? 0;
              return (
                <TableRow key={category}>
                  <TableCell className="max-w-[16rem] truncate font-medium" title={category}>{category}</TableCell>
                  <TableCell className="text-right tabular-nums">{previous ? currency(previous) : '—'}</TableCell>
                  <TableCell className="text-right tabular-nums">{costs.committed.get(category) ? currency(costs.committed.get(category) as number) : '—'}</TableCell>
                  <TableCell className="text-right">
                    {canEdit && !budgets.error
                      ? <AmountInput label={`Budget for ${category}, in rupees`} value={line?.amount ?? ''} onChange={(amount) => setLine(category, { amount })} className="ml-auto h-9 w-36" />
                      : <span className="tabular-nums">{budget === null ? 'Not set' : currency(budget)}</span>}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{change === null ? '—' : `${change > 0 ? '+' : change < 0 ? '−' : ''}${Math.abs(change).toFixed(1)}%`}</TableCell>
                  <TableCell>
                    <Button type="button" variant="ghost" size="sm" className={cn('h-8 px-2', tooMuch && 'text-rose-700')} onClick={() => setSplitting(category)} disabled={!splits && (!canEdit || budgets.error)}>
                      {tooMuch ? <AlertTriangle className="mr-1.5 h-4 w-4" aria-hidden="true" /> : <Split className="mr-1.5 h-4 w-4" aria-hidden="true" />}
                      {tooMuch ? 'Adds up to more' : splits ? `${splits} ${splits === 1 ? 'project' : 'projects'}` : 'Split'}
                      <span className="sr-only"> for {category}</span>
                    </Button>
                  </TableCell>
                </TableRow>
              );
            })}
            {(uncategorised.previous > 0 || uncategorised.committed > 0) && (
              <TableRow>
                <TableCell className="font-medium">No category recorded</TableCell>
                <TableCell className="text-right tabular-nums">{uncategorised.previous ? currency(uncategorised.previous) : '—'}</TableCell>
                <TableCell className="text-right tabular-nums">{uncategorised.committed ? currency(uncategorised.committed) : '—'}</TableCell>
                <TableCell colSpan={3} className="text-xs text-muted-foreground">Give these payments a category to budget for them.</TableCell>
              </TableRow>
            )}
            {!visible.length && (
              <TableRow>
                <TableCell colSpan={6} className="h-24 text-center text-muted-foreground">No category has a cost or a budget yet. Show the unused categories to set one.</TableCell>
              </TableRow>
            )}
          </TableBody>
          <TableFooter>
            <TableRow>
              <TableCell>Total</TableCell>
              <TableCell className="text-right tabular-nums">{currency(totals.previous)}</TableCell>
              <TableCell className="text-right tabular-nums">{currency(totals.committed)}</TableCell>
              <TableCell className="text-right tabular-nums">{lines.length ? currency(totals.budget) : 'Not set'}</TableCell>
              <TableCell colSpan={2} />
            </TableRow>
          </TableFooter>
        </Table>
      </TableCard>

      {canEdit && !budgets.error ? (
        <div className="sticky bottom-0 z-20 flex flex-wrap items-center justify-end gap-x-3 gap-y-2 rounded-xl border bg-card px-4 py-3 shadow-lg">
          <p className="mr-auto min-w-0 text-sm" role="status">
            {!warningValid
              ? <span className="text-rose-700">The warning level has to be between 1 and 100%.</span>
              : overSplit
                ? <span className="text-rose-700">{overSplit === 1 ? 'One category’s projects add' : `${overSplit} categories’ projects add`} up to more than the budget.</span>
                : <span className="text-muted-foreground">{dirty ? 'Changes not saved yet.' : `Budget for FY ${year}: ${lines.length ? currency(totals.budget) : 'not set'}.`}</span>}
          </p>
          <Button type="button" variant="outline" onClick={discard} disabled={!dirty || saving}>Cancel</Button>
          <Button type="button" onClick={save} disabled={!dirty || saving || !warningValid || overSplit > 0}>
            {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> : <Save className="mr-2 h-4 w-4" aria-hidden="true" />}
            Save
          </Button>
        </div>
      ) : !canEdit && (
        <p className="text-sm text-muted-foreground">You can view the budgets. Changing them needs the Settings Edit right.</p>
      )}

      {splitting && (
        <SplitDialog
          key={splitting}
          category={splitting}
          line={shown[splitting] ?? { amount: '', projects: [] }}
          projects={activeProjects.map((project) => ({ value: project.id, label: project.projectName }))}
          nameOf={projectOf}
          readOnly={!canEdit || budgets.error}
          onClose={() => setSplitting(null)}
          onApply={(next) => {
            setLine(splitting, next);
            setSplitting(null);
          }}
        />
      )}
      <ConfirmDialog
        open={asking}
        onOpenChange={setAsking}
        title={question?.title}
        description={question?.description}
        confirmLabel={question?.confirmLabel}
        onConfirm={() => question?.run()}
      />
    </div>
  );
}

function SplitDialog({ category, line, projects, nameOf, readOnly, onClose, onApply }: {
  category: string;
  line: DraftLine;
  projects: readonly Choice[];
  nameOf: (record: { projectId?: string; projectName?: string }) => string;
  readOnly: boolean;
  onClose: () => void;
  onApply: (line: DraftLine) => void;
}) {
  const [rows, setRows] = useState(() => line.projects.map((project) => ({ projectId: project.projectId, projectName: project.projectName, amount: String(Math.round(project.amount)) })));
  const total = rows.reduce((sum, row) => sum + Number(row.amount || 0), 0);
  const budget = Number(line.amount || 0);
  const update = (index: number, patch: Partial<(typeof rows)[number]>) => setRows((current) => current.map((row, at) => (at === index ? { ...row, ...patch } : row)));
  const incomplete = rows.some((row) => !row.projectId || row.amount === '');
  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={`${category}: budget by project`}
      submitLabel="Apply"
      submitDisabled={incomplete}
      onSubmit={readOnly ? undefined : () => onApply({
        // A split can start before the category has a budget of its own: it then becomes their sum.
        amount: total > budget ? String(total) : line.amount,
        projects: rows.map((row) => ({ projectId: row.projectId, projectName: nameOf(row), amount: Number(row.amount) })),
      })}
    >
      <div className="space-y-2">
        {rows.map((row, index) => {
          const taken = new Set(rows.filter((_, at) => at !== index).map((other) => other.projectId));
          const choices = projects.filter((project) => !taken.has(project.value));
          // A project closed since the split was made is not in the list any more, but keeps its budget.
          if (row.projectId && !choices.some((choice) => choice.value === row.projectId)) choices.push({ value: row.projectId, label: nameOf(row) || 'Project not found' });
          return (
            <div key={index} className="flex items-center gap-2">
              {readOnly ? (
                <span className="min-w-0 flex-1 truncate text-sm">{nameOf(row) || 'Project not found'}</span>
              ) : (
                <div className="min-w-0 flex-1">
                  <ChoiceSelect label={`Project ${index + 1}`} value={row.projectId} onChange={(projectId) => update(index, { projectId, projectName: projects.find((project) => project.value === projectId)?.label || '' })} choices={choices} />
                </div>
              )}
              {readOnly
                ? <span className="text-sm tabular-nums">{currency(Number(row.amount))}</span>
                : <AmountInput label={`Budget of project ${index + 1}, in rupees`} value={row.amount} onChange={(amount) => update(index, { amount })} className="w-32 shrink-0 sm:w-36" />}
              {!readOnly && (
                <Button type="button" variant="ghost" size="icon" aria-label={`Remove project ${index + 1}`} onClick={() => setRows((current) => current.filter((_, at) => at !== index))}>
                  <Trash2 className="h-4 w-4" />
                </Button>
              )}
            </div>
          );
        })}
        {!rows.length && <p className="rounded-lg border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">Not split. The budget covers every project together.</p>}
      </div>
      {!readOnly && (
        <Button type="button" variant="outline" size="sm" onClick={() => setRows((current) => [...current, { projectId: '', projectName: '', amount: '' }])}>
          <Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />
          Add project
        </Button>
      )}
      <dl className="grid grid-cols-3 gap-2 rounded-lg bg-muted px-3 py-2 text-sm">
        <div><dt className="text-xs text-muted-foreground">Budget</dt><dd className="font-semibold tabular-nums">{line.amount === '' ? 'Not set' : currency(budget)}</dd></div>
        <div><dt className="text-xs text-muted-foreground">Given to projects</dt><dd className="font-semibold tabular-nums">{currency(total)}</dd></div>
        <div><dt className="text-xs text-muted-foreground">Not given</dt><dd className="font-semibold tabular-nums">{currency(Math.max(0, budget - total))}</dd></div>
      </dl>
      {!readOnly && total > budget && <p className="text-sm text-amber-700">The projects add up to more than the budget, so applying raises the category&apos;s budget to {currency(total)}.</p>}
    </FormDialog>
  );
}

/** Next requires a Suspense boundary around a component that reads the query string. */
export default function BudgetSettings() {
  return (
    <Suspense fallback={<ReportLoading />}>
      <BudgetSettingsPage />
    </Suspense>
  );
}
