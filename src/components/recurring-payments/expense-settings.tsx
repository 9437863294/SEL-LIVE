'use client';

/** Settings › Payment through Expenses: when an approved bill becomes a request there, and what it is booked to. */

import { useMemo } from 'react';
import Link from 'next/link';
import { AlertTriangle, Landmark, Send, Tags } from 'lucide-react';
import { StatusBadge } from '@/components/shared/status-badge';
import { TableCard } from '@/components/shared/table-card';
import { SettingsNotice, SettingsSection, SwitchRow } from '@/components/settings/settings-ui';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableEmpty, TableHead, TableHeader, TableLoading, TableRow } from '@/components/ui/table';
import { useAuthorization } from '@/hooks/useAuthorization';
import { diffFields } from '@/lib/activity-logger';
import { DEFAULT_PAYMENT_CATEGORIES, type RecurringExpenseSettings } from '@/lib/recurring-payments';
import { categoryHeadsOf, chooseHead, headNames, headsInWords, sameName, sendProblems, subHeadNames, type HeadPair } from './masters/expense-booking';
import { DepartmentSelect, NameSelect } from './masters/name-select';
import { useAccountHeads, useBookings } from './masters/use-expense-booking';
import { offeredCategoryNames } from './register/register-model';
import { RP_PIN_END, RP_PIN_END_HEAD, RP_PIN_START, RP_PIN_START_HEAD, RpPanel } from './rp-ui';
import { RpField, RpSettingsPage, SaveActions, UnsavedBadge } from './settings/settings-frame';
import { plural } from './settings/settings-summary';
import { useCategoryRecords } from './settings/use-organization-docs';
import { useSettingsGroup } from './settings/use-settings-group';
import { useGlobalScopes } from './use-global-scopes';
import { useMasters } from './use-rp-data';

const HEADS_IN_EXPENSES = '/expenses/settings/accounts';
const SERIALS_IN_EXPENSES = '/expenses/settings/department-serial-no';

/** A head with no sub-head can book nothing, so it is not stored. */
const isHalf = (pair: HeadPair) => Boolean(pair.headOfAccount) && !pair.subHeadOfAccount;
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** One thing that would stop a bill, and where it is put right. */
interface Problem {
  key: string;
  name: string;
  kind: 'Master' | 'Department';
  missing: string;
  fix: { label: string; href: string } | null;
}

export function ExpenseSettings({ organizationId }: { organizationId: string }) {
  const { can } = useAuthorization();
  const canEdit = can('Edit', 'Recurring Payments.Settings');
  const canEditMasters = can('Edit', 'Recurring Payments.Recurring Masters');
  const canOpenExpenses = can('View', 'Expenses.Settings');
  const { saved, value, update, reset, save, dirty, loading, failed, saving } = useSettingsGroup(organizationId, 'expense');
  const { rows: masters, loading: mastersLoading, error: mastersError } = useMasters();
  const { rows: categoryRecords } = useCategoryRecords();
  const { departments } = useGlobalScopes();
  const lists = useAccountHeads();
  const heads = useMemo(() => headNames(lists), [lists]);

  const active = useMemo(() => masters.filter((master) => master.status === 'Active'), [masters]);
  // Worked out with what is chosen on the page, saved or not, so a choice shows what it puts right.
  const { bookings, facts, problemsOf } = useBookings(active, loading || failed ? null : value, departments);

  /* ── the categories ── */

  const categories = useMemo(() => {
    const byKey = new Map<string, { name: string; masters: number }>();
    const add = (name: string | undefined) => {
      const key = name?.trim().toLowerCase();
      if (key && !byKey.has(key)) byKey.set(key, { name: name!.trim(), masters: 0 });
      return key ? byKey.get(key) : undefined;
    };
    offeredCategoryNames(DEFAULT_PAYMENT_CATEGORIES, categoryRecords).forEach(add);
    value.categoryHeads.forEach((entry) => add(entry.category));
    for (const master of active) {
      const row = add(master.category);
      if (row && !master.headOfAccount?.trim()) row.masters += 1;
    }
    return [...byKey.values()].sort((a, b) => b.masters - a.masters || a.name.localeCompare(b.name));
  }, [active, categoryRecords, value.categoryHeads]);

  const setCategory = (category: string, pair: HeadPair) => {
    const at = value.categoryHeads.findIndex((entry) => sameName(entry.category, category));
    const entry = { category, ...pair };
    if (!pair.headOfAccount) update({ categoryHeads: value.categoryHeads.filter((_, index) => index !== at) });
    else update({ categoryHeads: at < 0 ? [...value.categoryHeads, entry] : value.categoryHeads.map((item, index) => (index === at ? entry : item)) });
  };

  const halfDefault = isHalf(value);
  const halfCategories = value.categoryHeads.filter(isHalf).map((entry) => entry.category);
  const hasDefault = Boolean(value.headOfAccount) && !halfDefault;

  async function submit() {
    const next: RecurringExpenseSettings = { ...value, categoryHeads: value.categoryHeads.filter((entry) => entry.headOfAccount && entry.subHeadOfAccount) };
    // In words, so the audit log says which category went from what to what.
    const named = [...new Set([...saved.categoryHeads, ...next.categoryHeads].map((entry) => entry.category))];
    const inWords = (settings: RecurringExpenseSettings) => ({
      'Send approved bills by themselves': settings.autoSend ? 'On' : 'Off',
      'Default department': facts.names.get(settings.departmentId) ?? settings.departmentId,
      'Default heads': headsInWords(settings),
      ...Object.fromEntries(named.map((category) => [`Heads for ${category}`, headsInWords(categoryHeadsOf(settings, category) ?? { headOfAccount: '', subHeadOfAccount: '' })])),
    });
    await save(next, { title: 'Payment through Expenses saved', section: 'expenses', changes: diffFields(inWords(saved), inWords(next)) });
  }

  /* ── what would stop a bill ── */

  const masterProblems: Problem[] = active.flatMap((master) => {
    const booking = bookings.get(master.id);
    // A department without a number is one thing to put right, whatever number of masters use it.
    const parts = booking ? sendProblems(booking, { names: facts.names, hasSeries: new Map() }) : [];
    if (!parts.length) return [];
    return [{
      key: master.id,
      name: master.title,
      kind: 'Master' as const,
      missing: `${capital(parts.join('; '))}.`,
      fix: canEditMasters ? { label: 'Edit master', href: `/recurring-payments/masters/${master.id}/edit` } : { label: 'Open master', href: `/recurring-payments/masters/${master.id}` },
    }];
  });
  const departmentProblems: Problem[] = [...facts.hasSeries]
    .filter(([id, has]) => !has && facts.names.has(id))
    .flatMap(([id]) => {
      const using = active.filter((master) => bookings.get(master.id)?.departmentId === id).length;
      if (!using && value.departmentId !== id) return [];
      return [{
        key: `department-${id}`,
        name: facts.names.get(id)!,
        kind: 'Department' as const,
        missing: `No serial number in Expenses, so its requests cannot be numbered. ${using ? `${plural(using, 'active master')} booked to it.` : 'No active master is booked to it yet.'}`,
        fix: canOpenExpenses ? { label: 'Set its number', href: SERIALS_IN_EXPENSES } : null,
      }];
    });
  const problems = [...departmentProblems, ...masterProblems.sort((a, b) => a.name.localeCompare(b.name))];
  const stopped = active.filter((master) => problemsOf(master.id).length > 0).length;
  const checkFailed = mastersError || failed;

  return (
    <RpSettingsPage
      title="Payment through Expenses"
      icon={Send}
      loading={loading}
      failed={failed}
      readOnly={!canEdit && 'You can view these settings. Changing them needs Edit on Recurring Payments › Settings.'}
      badge={<UnsavedBadge show={dirty} />}
      actions={canEdit ? <SaveActions dirty={dirty} saving={saving} disabled={failed || halfDefault || halfCategories.length > 0} onSave={() => void submit()} onReset={reset} /> : undefined}
    >
      {lists.error && (
        <SettingsNotice tone="danger" title="The heads of account in Expenses could not be read">
          What is stored still shows below, but nothing else can be chosen. Reload the page to try again.
        </SettingsNotice>
      )}
      {!lists.error && !lists.loading && !heads.length && (
        <SettingsNotice
          tone="warning"
          title="Expenses has no heads of account yet"
          action={canOpenExpenses ? <Button asChild variant="outline" size="sm"><Link href={HEADS_IN_EXPENSES}>Add them</Link></Button> : undefined}
        >
          Every request is booked to a head and a sub-head, so no bill can be sent until they are added.
        </SettingsNotice>
      )}

      <SettingsSection title="Sending" icon={Send}>
        <SwitchRow
          label="Send approved bills by themselves"
          description={
            value.autoSend
              ? 'On. When the last step of a bill is done, its request is raised in Expenses at once. One that cannot be raised waits under Expense Requests with the reason.'
              : 'Off. An approved bill waits under Expense Requests, and nothing is paid until somebody opens that page and sends it.'
          }
          checked={value.autoSend}
          disabled={!canEdit}
          onCheckedChange={(autoSend) => update({ autoSend })}
        />
      </SettingsSection>

      <RpPanel
        title="Used when nothing else says"
        icon={Landmark}
        info={
          <>
            <p>A request takes the first of these that is filled in:</p>
            <ul className="mt-1.5 list-disc space-y-1 pl-4">
              <li>Department: the master’s Expense department, its Department, then the one here.</li>
              <li>Head and sub-head, always as a pair: the master’s own, its category’s below, then the ones here.</li>
              <li>Project: the payment’s, then the master’s. There is no default for it.</li>
            </ul>
            <p className="mt-1.5">What somebody fills in while sending a bill comes before all of them, and so does what its last request said when it is sent again.</p>
          </>
        }
      >
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <RpField label="Department" htmlFor="expense-department">
            <DepartmentSelect id="expense-department" value={value.departmentId} departments={departments} noneLabel="None" disabled={!canEdit} onChange={(departmentId) => update({ departmentId })} />
          </RpField>
          <RpField label="Head of account" htmlFor="expense-head">
            <NameSelect id="expense-head" value={value.headOfAccount} names={heads} noneLabel="None" disabled={!canEdit} onChange={(head) => update(chooseHead(lists, head, value.subHeadOfAccount))} />
          </RpField>
          <RpField label="Sub-head of account" htmlFor="expense-sub-head" error={halfDefault ? 'Choose the sub-head as well, or clear the head.' : null}>
            <NameSelect
              id="expense-sub-head"
              value={value.subHeadOfAccount}
              names={subHeadNames(lists, value.headOfAccount)}
              noneLabel={value.headOfAccount ? 'Choose a sub-head' : 'Choose the head first'}
              disabled={!canEdit || !value.headOfAccount}
              invalid={halfDefault}
              onChange={(subHeadOfAccount) => update({ subHeadOfAccount })}
            />
          </RpField>
        </div>
      </RpPanel>

      <TableCard
        icon={AlertTriangle}
        title="What would stop a bill today"
        count={checkFailed || mastersLoading ? undefined : stopped}
        total={checkFailed || mastersLoading ? undefined : active.length}
        noun="active master"
        descriptionAs="info"
        description="Active masters whose bills could not become a request, and departments that cannot number one. Worked out with the choices on this page, saved or not. A missing head can be put right on the master, for its category below, or with the default above."
      >
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className={RP_PIN_START_HEAD}>Name</TableHead>
              <TableHead>Kind</TableHead>
              <TableHead className="min-w-[16rem]">What is missing</TableHead>
              <TableHead className={RP_PIN_END_HEAD}><span className="sr-only">Put it right</span></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {mastersLoading && !checkFailed && <TableLoading colSpan={4} rows={3} />}
            {problems.map((problem) => (
              <TableRow key={problem.key}>
                <TableCell className={`${RP_PIN_START} max-w-[16rem] truncate font-medium`} title={problem.name}>{problem.name}</TableCell>
                <TableCell>{problem.kind}</TableCell>
                <TableCell>{problem.missing}</TableCell>
                <TableCell className={RP_PIN_END}>
                  {problem.fix ? (
                    <Button asChild variant="outline" size="sm"><Link href={problem.fix.href} aria-label={`${problem.fix.label}: ${problem.name}`}>{problem.fix.label}</Link></Button>
                  ) : (
                    <span className="text-xs text-muted-foreground">Set in Expenses › Settings</span>
                  )}
                </TableCell>
              </TableRow>
            ))}
            {checkFailed ? (
              <TableEmpty colSpan={4}>This could not be checked: {mastersError ? 'the masters' : 'the saved settings'} could not be read.</TableEmpty>
            ) : (
              !mastersLoading && !problems.length && <TableEmpty colSpan={4}>{active.length ? 'Nothing. Every active master has what a request needs.' : 'There is no active master yet.'}</TableEmpty>
            )}
          </TableBody>
        </Table>
      </TableCard>

      <TableCard
        icon={Tags}
        title="Heads for each category"
        scroll="natural"
        descriptionAs="info"
        description="Used for a payment whose master names no head of its own, and for payments added by hand. The last column counts the active masters that rely on the row. The heads themselves are kept in Expenses."
        actions={canOpenExpenses ? <Button asChild variant="outline" size="sm"><Link href={HEADS_IN_EXPENSES}>Heads in Expenses</Link></Button> : undefined}
      >
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className={RP_PIN_START_HEAD}>Category</TableHead>
              <TableHead className="min-w-[14rem]">Head of account</TableHead>
              <TableHead className="min-w-[14rem]">Sub-head of account</TableHead>
              <TableHead className="text-right">Masters relying on it</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {categories.map(({ name, masters: relying }) => {
              const pair = categoryHeadsOf(value, name) ?? { headOfAccount: '', subHeadOfAccount: '' };
              const half = isHalf(pair);
              return (
                <TableRow key={name}>
                  <TableCell className={`${RP_PIN_START} max-w-[14rem] truncate font-medium`} title={name}>{name}</TableCell>
                  <TableCell>
                    <NameSelect
                      label={`${name}: head of account`}
                      value={pair.headOfAccount}
                      names={heads}
                      noneLabel={hasDefault ? `Default: ${value.headOfAccount}` : 'None'}
                      disabled={!canEdit}
                      onChange={(head) => setCategory(name, chooseHead(lists, head, pair.subHeadOfAccount))}
                    />
                  </TableCell>
                  <TableCell>
                    {pair.headOfAccount ? (
                      <NameSelect
                        label={`${name}: sub-head of account`}
                        value={pair.subHeadOfAccount}
                        names={subHeadNames(lists, pair.headOfAccount)}
                        noneLabel="Choose a sub-head"
                        disabled={!canEdit}
                        invalid={half}
                        onChange={(subHeadOfAccount) => setCategory(name, { headOfAccount: pair.headOfAccount, subHeadOfAccount })}
                      />
                    ) : (
                      <span className="px-3 text-muted-foreground">{hasDefault ? value.subHeadOfAccount : '—'}</span>
                    )}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {mastersLoading || mastersError ? '—' : relying && !pair.headOfAccount && !hasDefault ? <StatusBadge tone="warning">{relying}, with no head</StatusBadge> : relying}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </TableCard>
      {halfCategories.length > 0 && (
        <SettingsNotice tone="danger" title={`Choose the sub-head for ${halfCategories.join(', ')}`}>
          A head is stored only together with its sub-head, so Save is off until then.
        </SettingsNotice>
      )}
    </RpSettingsPage>
  );
}
