'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { collection, doc, onSnapshot, query, serverTimestamp, updateDoc, where, writeBatch } from 'firebase/firestore';
import { AlertTriangle, ArrowDown, ArrowUp, Edit3, FileSpreadsheet, ListPlus, Loader2, Plus, Power, Tags } from 'lucide-react';
import { useAuth } from '@/components/auth/AuthProvider';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { DataList, type ListColumn } from '@/components/shared/data-list';
import { FilterBar } from '@/components/shared/filter-bar';
import { PageHeader } from '@/components/shared/page-header';
import { StatusBadge } from '@/components/shared/status-badge';
import { TableCard } from '@/components/shared/table-card';
import { Button } from '@/components/ui/button';
import { useAuthorization } from '@/hooks/useAuthorization';
import { useToast } from '@/hooks/use-toast';
import { db } from '@/lib/firebase';
import { DEFAULT_PAYMENT_CATEGORIES, RP_COLLECTIONS, currency, obligationAmountOf, recurringDateOnly } from '@/lib/recurring-payments';
import { logRecurringActivity } from '@/lib/recurring-payments-activity';
import { financialYearOf, isVoided } from '@/lib/recurring-payments-analytics';
import { exportWorkbook } from '@/lib/report-excel';
import { CategoryEditor } from './categories/category-editor';
import { NEW_CATEGORY, categoryNameKey, isActiveCategory, missingStandardCategories, moveCategory, nextCategoryOrder, sortCategories, type PaymentCategory } from './categories/category-model';
import { ReportErrorBanner } from './report-ui';
import { RP_PIN_END, RP_PIN_END_HEAD, RP_PIN_START, RP_PIN_START_HEAD, RpEmpty, RpFindings, RpStatStrip, useRpSeries, type RpFinding } from './rp-ui';
import { useMasters, useObligations, useToday } from './use-rp-data';
import { ColumnPicker, QuickViews, useColumnChoice } from './vendors/register-parts';

interface Usage {
  masters: number;
  activeMasters: number;
  /** Payments due in this financial year, cancelled, waived and rejected ones left out. */
  payments: number;
  spend: number;
}
const NO_USE: Usage = { masters: 0, activeMasters: 0, payments: 0, spend: 0 };

interface CategoryRow extends PaymentCategory {
  usage: Usage;
}

type View = 'all' | 'active' | 'unused' | 'inactive';
const VIEWS: Array<{ value: View; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'active', label: 'Active' },
  { value: 'unused', label: 'Not used this year' },
  { value: 'inactive', label: 'Inactive' },
];
const IN_VIEW: Record<View, (row: CategoryRow) => boolean> = {
  all: () => true,
  active: isActiveCategory,
  unused: (row) => isActiveCategory(row) && !row.usage.activeMasters && !row.usage.payments,
  inactive: (row) => !isActiveCategory(row),
};

type OptionalColumn = 'code' | 'frequency' | 'amountType' | 'masters' | 'payments' | 'spend' | 'bill' | 'approval' | 'proof' | 'fields' | 'description';
const OPTIONAL_COLUMNS: Array<{ key: OptionalColumn; label: string }> = [
  { key: 'masters', label: 'Active masters' },
  { key: 'payments', label: 'Payments this year' },
  { key: 'spend', label: 'Spend this year' },
  { key: 'frequency', label: 'Frequency' },
  { key: 'amountType', label: 'Amount type' },
  { key: 'code', label: 'Code' },
  { key: 'fields', label: 'Extra fields' },
  { key: 'bill', label: 'Bill needed' },
  { key: 'approval', label: 'Approval needed' },
  { key: 'proof', label: 'Proof needed' },
  { key: 'description', label: 'Description' },
];
const HIDDEN_AT_FIRST: OptionalColumn[] = ['code', 'fields', 'bill', 'approval', 'proof', 'description'];

const count = (value: number, noun: string, plural = `${noun}s`) => `${value} ${value === 1 ? noun : plural}`;
const yes = (value?: boolean) => (value === false ? 'No' : 'Yes');
const CELL = 'px-2.5';

export default function CategoryManagement() {
  const router = useRouter();
  const params = useSearchParams();
  const { user } = useAuth();
  const { can } = useAuthorization();
  const { toast } = useToast();
  const series = useRpSeries();
  const { today } = useToday();
  const organizationId = user?.organizationId || 'default';
  const obligations = useObligations();
  const masters = useMasters();
  const columnChoice = useColumnChoice<OptionalColumn>('recurring-payments:categories:hidden', HIDDEN_AT_FIRST);
  const [loaded, setLoaded] = useState<{ organizationId: string; rows: PaymentCategory[]; error: boolean } | null>(null);
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<Partial<PaymentCategory> | null>(null);
  const [toggling, setToggling] = useState<CategoryRow | null>(null);
  const [addingStandard, setAddingStandard] = useState(false);
  const [moving, setMoving] = useState(false);
  const canAdd = can('Add', 'Recurring Payments.Categories');
  const canEdit = can('Edit', 'Recurring Payments.Categories');

  useEffect(
    () =>
      onSnapshot(
        query(collection(db, RP_COLLECTIONS.categories), where('organizationId', '==', organizationId)),
        (snapshot) => setLoaded({ organizationId, rows: sortCategories(snapshot.docs.map((item) => ({ id: item.id, ...item.data() }) as PaymentCategory)), error: false }),
        () => setLoaded({ organizationId, rows: [], error: true }),
      ),
    [organizationId],
  );
  const current = loaded?.organizationId === organizationId ? loaded : null;
  const categories = useMemo(() => current?.rows ?? [], [current]);
  const financialYear = financialYearOf(today);

  /** Use of every category name on record, whether or not the list has it. */
  const usage = useMemo(() => {
    const byName = new Map<string, Usage & { name: string }>();
    const of = (name?: string) => {
      const key = categoryNameKey(name);
      if (!key) return null;
      if (!byName.has(key)) byName.set(key, { ...NO_USE, name: name!.trim() });
      return byName.get(key)!;
    };
    for (const master of masters.rows) {
      const entry = of(master.category);
      if (!entry) continue;
      entry.masters += 1;
      if (master.status === 'Active') entry.activeMasters += 1;
    }
    for (const payment of obligations.rows) {
      if (isVoided(payment) || !payment.dueDate || financialYearOf(payment.dueDate) !== financialYear) continue;
      const entry = of(payment.category);
      if (!entry) continue;
      entry.payments += 1;
      entry.spend += obligationAmountOf(payment);
    }
    return byName;
  }, [masters.rows, obligations.rows, financialYear]);

  if (!current) return <div className="flex min-h-[50vh] items-center justify-center"><Loader2 className="h-7 w-7 animate-spin text-muted-foreground" aria-label="Loading categories" /></div>;

  const isReady = !obligations.loading && !obligations.error && !masters.loading && !masters.error;
  const hasFailed = obligations.error || masters.error;
  const asked = params?.get('view');
  const view: View = VIEWS.find((item) => item.value === asked)?.value ?? 'all';
  const setView = (next: View) => router.replace(`/recurring-payments/categories?view=${next}`, { scroll: false });

  const rows: CategoryRow[] = categories.map((category) => ({ ...category, usage: usage.get(categoryNameKey(category.name)) ?? NO_USE }));
  const needle = search.trim().toLowerCase();
  const matching = rows.filter((row) => !needle || `${row.name} ${row.code || ''} ${row.description || ''}`.toLowerCase().includes(needle));
  const visible = matching.filter(IN_VIEW[view]);
  // Places are places in the whole list, so they change only while the whole list is on screen.
  const canReorder = canEdit && view === 'all' && !needle;
  const missingStandard = current.error ? [] : missingStandardCategories(categories, DEFAULT_PAYMENT_CATEGORIES);
  const listed = new Set(categories.map((category) => categoryNameKey(category.name)));
  const unlisted = [...usage.entries()].filter(([key]) => !listed.has(key)).map(([, entry]) => entry).sort((a, b) => b.spend - a.spend || b.masters - a.masters);
  // By name, as that is what use is counted by: two categories with one name share the same use.
  const usedNames = new Map(matching.map((row) => [categoryNameKey(row.name), row.usage]));
  const total = (pick: (use: Usage) => number) => [...usedNames.values()].reduce((sum, use) => sum + pick(use), 0);
  const figure = (value: string | number) => (isReady ? value : hasFailed ? 'Not available' : '…');
  const cell = (value: string | number) => (isReady ? value : '—');

  async function move(category: CategoryRow, direction: -1 | 1) {
    const changes = moveCategory(categories, category.id, direction);
    const neighbour = categories[categories.findIndex((item) => item.id === category.id) + direction];
    if (!changes.length || !neighbour || moving) return;
    setMoving(true);
    try {
      const batch = writeBatch(db);
      changes.forEach((change) => batch.update(doc(db, RP_COLLECTIONS.categories, change.id), { order: change.order }));
      await batch.commit();
      logRecurringActivity(user, 'Reorder Category', { direction: direction < 0 ? 'up' : 'down', swappedWith: neighbour.name }, { recordId: category.id, recordRef: category.name });
    } catch {
      toast({ title: 'The order could not be changed', variant: 'destructive' });
    } finally {
      setMoving(false);
    }
  }

  async function toggle(category: CategoryRow) {
    const activate = !isActiveCategory(category);
    try {
      await updateDoc(doc(db, RP_COLLECTIONS.categories, category.id), { active: activate, updatedAt: serverTimestamp(), updatedBy: user?.id || '' });
      logRecurringActivity(user, activate ? 'Activate Category' : 'Deactivate Category', {}, { recordId: category.id, recordRef: category.name });
      toast({ title: `Category ${activate ? 'activated' : 'deactivated'}` });
    } catch (error) {
      toast({ title: `Category could not be ${activate ? 'activated' : 'deactivated'}`, variant: 'destructive' });
      throw error;
    }
  }

  async function addStandard() {
    if (!user) return;
    try {
      const first = nextCategoryOrder(categories);
      const batch = writeBatch(db);
      missingStandard.forEach((name, index) =>
        batch.set(doc(collection(db, RP_COLLECTIONS.categories)), {
          ...NEW_CATEGORY, name, code: '', icon: '', description: '', organizationId, order: first + index,
          createdAt: serverTimestamp(), createdBy: user.id, updatedAt: serverTimestamp(), updatedBy: user.id,
        }),
      );
      await batch.commit();
      logRecurringActivity(user, 'Add Standard Categories', { count: missingStandard.length, categories: missingStandard });
      toast({ title: `${count(missingStandard.length, 'category', 'categories')} added` });
    } catch (error) {
      toast({ title: 'The standard categories could not be added', variant: 'destructive' });
      throw error;
    }
  }

  async function exportExcel() {
    try {
      const orNot = (value: number) => (isReady ? value : 'Not available');
      await exportWorkbook(`payment-categories-${recurringDateOnly(new Date())}.xlsx`, [{
        name: 'Categories',
        columns: [
          { header: 'Category', key: 'name', width: 30 }, { header: 'Code', key: 'code', width: 12 }, { header: 'Description', key: 'description', width: 40 }, { header: 'Frequency', key: 'frequency', width: 14 },
          { header: 'Amount type', key: 'amountType', width: 14 }, { header: 'Bill needed', key: 'bill', width: 12 }, { header: 'Approval needed', key: 'approval', width: 16 }, { header: 'Proof needed', key: 'proof', width: 14 },
          { header: 'Extra fields', key: 'fields', width: 34 }, { header: 'Active masters', key: 'masters', width: 14 }, { header: `Payments in FY ${financialYear}`, key: 'payments', width: 20 },
          { header: `Spend in FY ${financialYear}`, key: 'spend', width: 20, numFmt: '#,##0.00' }, { header: 'Status', key: 'status', width: 12 },
        ],
        rows: visible.map((row) => ({
          name: row.name, code: row.code || '', description: row.description || '', frequency: row.defaultFrequency || 'Monthly', amountType: row.amountType || 'Variable', bill: yes(row.billRequired),
          approval: yes(row.approvalRequired), proof: yes(row.paymentProofRequired), fields: (row.dynamicFields ?? []).map((item) => item.label).join(', '), masters: orNot(row.usage.activeMasters),
          payments: orNot(row.usage.payments), spend: orNot(row.usage.spend), status: isActiveCategory(row) ? 'Active' : 'Inactive',
        })),
      }]);
    } catch {
      toast({ title: 'The Excel file could not be made', variant: 'destructive' });
    }
  }

  const optional: Record<OptionalColumn, ListColumn<CategoryRow>> = {
    masters: { header: 'Active masters', align: 'right', className: CELL, cell: (row) => cell(row.usage.activeMasters) },
    payments: { header: 'Payments this year', align: 'right', className: CELL, cell: (row) => cell(row.usage.payments) },
    spend: { header: 'Spend this year', align: 'right', className: CELL, cell: (row) => cell(currency(row.usage.spend)) },
    frequency: { header: 'Frequency', className: CELL, cell: (row) => row.defaultFrequency || 'Monthly' },
    amountType: { header: 'Amount type', className: CELL, cell: (row) => row.amountType || 'Variable' },
    code: { header: 'Code', className: CELL, cell: (row) => row.code || '—' },
    fields: { header: 'Extra fields', align: 'right', className: CELL, cell: (row) => row.dynamicFields?.length ?? 0 },
    bill: { header: 'Bill needed', className: CELL, cell: (row) => yes(row.billRequired) },
    approval: { header: 'Approval needed', className: CELL, cell: (row) => yes(row.approvalRequired) },
    proof: { header: 'Proof needed', className: CELL, cell: (row) => yes(row.paymentProofRequired) },
    description: { header: 'Description', className: CELL, cell: (row) => <span className="block max-w-[14rem] truncate" title={row.description}>{row.description || '—'}</span> },
  };
  const columns: Array<ListColumn<CategoryRow>> = [
    { header: 'Category', mobile: 'title', className: `${CELL} ${RP_PIN_START}`, headClassName: RP_PIN_START_HEAD, cell: (row) => <span className="block max-w-[15rem] truncate font-medium" title={row.name}>{row.name}</span> },
    ...OPTIONAL_COLUMNS.filter((column) => columnChoice.isShown(column.key)).map((column) => optional[column.key]),
    { header: 'Status', mobile: 'aside', className: CELL, cell: (row) => <StatusBadge status={isActiveCategory(row) ? 'Active' : 'Inactive'} /> },
    ...(canEdit
      ? [{
          header: 'Actions',
          mobile: 'footer' as const,
          className: `${CELL} ${RP_PIN_END}`,
          headClassName: RP_PIN_END_HEAD,
          cell: (row: CategoryRow) => {
            const place = categories.findIndex((item) => item.id === row.id);
            const hint = canReorder ? '' : ' (show all categories, without a search, to change the order)';
            const action = isActiveCategory(row) ? 'Deactivate' : 'Activate';
            return (
              <div className="flex justify-end gap-0.5">
                <Button type="button" size="icon" variant="ghost" className="h-8 w-8" disabled={!canReorder || moving || place === 0} onClick={() => move(row, -1)} aria-label={`Move ${row.name} up`} title={`Move up${hint}`}><ArrowUp className="h-4 w-4" aria-hidden="true" /></Button>
                <Button type="button" size="icon" variant="ghost" className="h-8 w-8" disabled={!canReorder || moving || place === categories.length - 1} onClick={() => move(row, 1)} aria-label={`Move ${row.name} down`} title={`Move down${hint}`}><ArrowDown className="h-4 w-4" aria-hidden="true" /></Button>
                <Button type="button" size="icon" variant="ghost" className="h-8 w-8" onClick={() => setEditing(categories.find((item) => item.id === row.id) ?? null)} aria-label={`Edit ${row.name}`} title="Edit"><Edit3 className="h-4 w-4" aria-hidden="true" /></Button>
                <Button type="button" size="icon" variant="ghost" className="h-8 w-8" onClick={() => setToggling(row)} aria-label={`${action} ${row.name}`} title={action}><Power className="h-4 w-4" aria-hidden="true" /></Button>
              </div>
            );
          },
        }]
      : []),
  ];

  const findings: RpFinding[] = [];
  if (isReady && !current.error && unlisted.length) {
    findings.push({
      key: 'unlisted',
      tone: 'warning',
      title: `${count(unlisted.length, 'category', 'categories')} in use ${unlisted.length === 1 ? 'is' : 'are'} not on this list`,
      detail: unlisted.map((entry) => `${entry.name} (${count(entry.masters, 'master')}, ${count(entry.payments, 'payment')} this year)`).join(', '),
    });
  }

  const repeated = rows.filter((row, index) => rows.findIndex((other) => categoryNameKey(other.name) === categoryNameKey(row.name)) < index);
  if (repeated.length) {
    findings.push({
      key: 'repeated',
      tone: 'warning',
      title: 'Some categories have the same name',
      detail: `${[...new Set(repeated.map((row) => row.name))].join(', ')}. Masters and payments cannot tell them apart: rename one or deactivate it.`,
    });
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title="Payment categories"
        icon={Tags}
        breadcrumbs={[{ label: 'Recurring Payments', href: '/recurring-payments' }]}
        actions={canAdd ? (
          <>
            {missingStandard.length > 0 && <Button variant="outline" onClick={() => setAddingStandard(true)}><ListPlus className="mr-2 h-4 w-4" aria-hidden="true" />Add the standard categories</Button>}
            <Button onClick={() => setEditing({ ...NEW_CATEGORY })} disabled={current.error}><Plus className="mr-2 h-4 w-4" aria-hidden="true" />Add category</Button>
          </>
        ) : undefined}
      />
      {(current.error || hasFailed) && <ReportErrorBanner message="Some of this page could not be loaded. Check your connection, or that you still have access, and reload the page." />}
      <RpStatStrip
        label="Category figures"
        figures={[
          { label: 'Active categories', value: matching.filter(IN_VIEW.active).length, note: `of ${matching.length}`, accent: series.blue, href: '/recurring-payments/categories?view=active' },
          { label: 'Active masters', value: figure(total((use) => use.activeMasters)), accent: series.muted },
          { label: 'Payments this year', value: figure(total((use) => use.payments)), note: `due in FY ${financialYear}`, accent: series.aqua },
          { label: 'Spend this year', value: figure(currency(total((use) => use.spend))), note: `due in FY ${financialYear}`, accent: series.orange, info: 'Payments due in this financial year: the bill once it is received, the expected amount before that. Cancelled, waived and rejected payments are left out.' },
          { label: 'Not used this year', value: figure(matching.filter(IN_VIEW.unused).length), note: 'active categories', accent: series.muted, href: '/recurring-payments/categories?view=unused', info: 'Active categories with no active master and no payment due in this financial year.' },
        ]}
      />
      <TableCard
        title="Category list"
        count={visible.length}
        total={categories.length}
        // The card adds the "s": categorie + s.
        noun={categories.length === 1 ? 'category' : 'categorie'}
        scroll="natural"
        toolbar={
          <div className="space-y-2.5">
            <QuickViews value={view} onChange={setView} views={VIEWS.map((item) => ({ ...item, count: matching.filter(IN_VIEW[item.value]).length }))} />
            <FilterBar
              search={{ value: search, onChange: setSearch, placeholder: 'Search categories…' }}
              onClear={() => setSearch('')}
              actions={
                <>
                  <ColumnPicker columns={OPTIONAL_COLUMNS} choice={columnChoice} />
                  <Button variant="outline" onClick={exportExcel} disabled={!visible.length}><FileSpreadsheet className="mr-2 h-4 w-4" aria-hidden="true" />Excel</Button>
                </>
              }
            />
          </div>
        }
      >
        <div className="max-sm:p-3">
          <DataList
            rows={visible}
            columns={columns}
            frameless
            empty={<RpEmpty className="m-3">{current.error ? 'The categories could not be loaded.' : categories.length ? 'No categories match here.' : 'No categories yet.'}</RpEmpty>}
          />
        </div>
      </TableCard>
      {findings.length > 0 && <RpFindings findings={findings} empty="Every category in use is on the list." />}

      {editing && <CategoryEditor key={editing.id ?? 'new'} value={editing} categories={categories} onClose={() => setEditing(null)} />}
      <ConfirmDialog
        open={Boolean(toggling)}
        onOpenChange={(open) => !open && setToggling(null)}
        title={toggling ? `${isActiveCategory(toggling) ? 'Deactivate' : 'Activate'} ${toggling.name}?` : ''}
        description={toggling && isActiveCategory(toggling) ? 'Nothing is deleted. Masters and payments under it stay as they are.' : 'It counts as an active category again.'}
        confirmLabel={toggling && !isActiveCategory(toggling) ? 'Activate' : 'Deactivate'}
        onConfirm={() => (toggling ? toggle(toggling) : undefined)}
      >
        {toggling && isActiveCategory(toggling) && isReady && toggling.usage.activeMasters > 0 && (
          <p className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{count(toggling.usage.activeMasters, 'active master uses', 'active masters use')} this category and will go on raising payments under it.</span>
          </p>
        )}
      </ConfirmDialog>
      <ConfirmDialog
        open={addingStandard}
        onOpenChange={setAddingStandard}
        title={`Add ${count(missingStandard.length, 'standard category', 'standard categories')}?`}
        description={`${missingStandard.join(', ')}. Each is added as monthly with a variable amount; edit any that differ.`}
        confirmLabel="Add"
        onConfirm={addStandard}
      />
    </div>
  );
}
