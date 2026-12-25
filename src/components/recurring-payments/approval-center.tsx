'use client';

/**
 * Pending Approvals: what waits for my signature, the organization's approvals for those who may see
 * its totals, and what I have decided. "Review" opens the payment at its workflow step, ready to act.
 *
 * `?tab=` and `?show=` carry the view, so a figure in the strip opens exactly the rows it counted.
 */

import { useMemo, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { CheckCircle2, FileSpreadsheet, Loader2, MoreHorizontal, ShieldCheck } from 'lucide-react';
import { DataList, type ListColumn } from '@/components/shared/data-list';
import { FilterBar } from '@/components/shared/filter-bar';
import { PageHeader } from '@/components/shared/page-header';
import { Pager } from '@/components/shared/pager';
import { TableCard } from '@/components/shared/table-card';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useAuthorization } from '@/hooks/useAuthorization';
import { useToast } from '@/hooks/use-toast';
import { currency, obligationAmountOf, type PaymentObligation } from '@/lib/recurring-payments';
import { formatDay, inrShort } from '@/lib/recurring-payments-analytics';
import { exportWorkbook, type ExcelColumn } from '@/lib/report-excel';
import { cn } from '@/lib/utils';
import { RP_PIN_END, RP_PIN_END_HEAD, RP_PIN_START, RP_PIN_START_HEAD, RpEmpty, RpStatStrip } from './rp-ui';
import { ACCENT, FLEX_CELL, LoadError, PageCheckbox, RowCheckbox, TimingBadge, VarianceValue } from './stage/cells';
import { SelectionBar, SelectionDialogs, SelectionNotes, useApprovalSelection, type ApprovalSelection } from './stage/selection-bar';
import { namesText, setAddressParams, useNow, usePeopleNames, useVisiblePayments } from './stage/stage-data';
import {
  approvalLevelOf,
  daysWaiting,
  deadlineOf,
  decisionsOf,
  formatMoment,
  isAwaitingApproval,
  matchesSearch,
  plural,
  sumAmounts,
  timingOf,
  toDate,
  valuesOf,
  waitingSince,
  waitText,
  whereNow,
  type Decision,
} from './stage/stage-format';
import { useToday } from './use-rp-data';

const PAGE_SIZE = 50;
const ALL = 'all';

type TabId = 'mine' | 'organization' | 'approved' | 'refused';

const PENDING_SHOW = [
  { value: ALL, label: 'Every approval' },
  { value: 'variance', label: 'With a variance' },
  { value: 'overdue', label: 'Overdue' },
  { value: 'past-deadline', label: "Past the step's deadline" },
];
const DECISION_SHOW = [
  { value: ALL, label: 'Any time' },
  { value: 'month', label: 'This month' },
];

/** One approval with what the lists say about it worked out. */
interface Approval {
  id: string;
  payment: PaymentObligation;
  mine: boolean;
  level: string;
  /** Mine: who signs besides me. Organization: who it is waiting for. */
  people: string[];
  days: number | null;
}

/** The payment at its step, opened ready to act; the old redirect for one that is at no step. */
const reviewHref = (payment: PaymentObligation) =>
  payment.currentStepId ? `/recurring-payments/stage/${payment.currentStepId}?payment=${payment.id}` : `/recurring-payments/payments/${payment.id}/approve`;
const paymentHref = (payment: PaymentObligation) => `/recurring-payments/payments/${payment.id}`;

/** A date Excel sorts and filters as a date. Built in UTC because that is how it is written out. */
const excelDay = (day?: string) => (day ? new Date(`${day.slice(0, 10)}T00:00:00Z`) : '');
const excelMoment = (value: Date | null) => (value ? new Date(value.getTime() - value.getTimezoneOffset() * 60_000) : '');

export default function ApprovalCenter() {
  const { can } = useAuthorization();
  const { toast } = useToast();
  const params = useSearchParams();
  const { today } = useToday();
  const now = useNow();
  // Keeps to what the person may read: somebody here only through an assignment still sees their work.
  const { payments, loading, error, userId } = useVisiblePayments();
  const seesOrganization = can('View Organization Totals', 'Recurring Payments.Dashboard');
  const canOpenPayment = can('View', 'Recurring Payments.Payments');

  const requested = params?.get('tab');
  const tab: TabId = requested === 'approved' || requested === 'refused' || (requested === 'organization' && seesOrganization) ? requested : 'mine';
  const pendingTab = tab === 'mine' || tab === 'organization';
  const showOptions = pendingTab ? PENDING_SHOW : DECISION_SHOW;
  const show = showOptions.find((option) => option.value === params?.get('show'))?.value ?? ALL;

  const [search, setSearch] = useState('');
  const [category, setCategory] = useState(ALL);
  const [project, setProject] = useState(ALL);
  const [page, setPage] = useState(1);
  const [exporting, setExporting] = useState(false);

  // Longest wait first: the order they should be dealt with in.
  const waiting = useMemo<Approval[]>(
    () =>
      payments
        .filter(isAwaitingApproval)
        .map((payment) => {
          const level = approvalLevelOf(payment);
          const holders = payment.assignees || [];
          const mine = holders.includes(userId);
          return { id: payment.id, payment, mine, level: level.text, people: level.anyOrder ? holders.filter((id) => id !== userId) : level.laterSigners, days: daysWaiting(payment, today) };
        })
        .sort((a, b) => (b.days ?? -1) - (a.days ?? -1) || a.payment.dueDate.localeCompare(b.payment.dueDate)),
    [payments, today, userId],
  );
  const mine = useMemo(() => waiting.filter((row) => row.mine), [waiting]);
  const organization = useMemo(() => waiting.map((row) => ({ ...row, people: row.payment.assignees || [] })), [waiting]);
  const approved = useMemo(() => decisionsOf(payments, (entry) => entry.userId === userId && entry.action === 'Approve'), [payments, userId]);
  const refused = useMemo(() => decisionsOf(payments, (entry) => entry.userId === userId && ['Reject', 'Return for Correction'].includes(entry.action)), [payments, userId]);
  const month = today.slice(0, 7);
  const approvedThisMonth = approved.filter((row) => row.day.startsWith(month));

  const source: Array<Approval | Decision> = tab === 'mine' ? mine : tab === 'organization' ? organization : tab === 'approved' ? approved : refused;
  const inScope = (payment: PaymentObligation) =>
    (category === ALL || payment.category === category) && (project === ALL || payment.projectName === project) && matchesSearch(payment, search);
  const approvals = (tab === 'organization' ? organization : mine).filter(
    ({ payment }) =>
      inScope(payment) &&
      (show !== 'variance' || Boolean(payment.varianceWarning)) &&
      (show !== 'overdue' || Boolean(timingOf(payment, today)?.overdue)) &&
      (show !== 'past-deadline' || Boolean(deadlineOf(payment, now)?.late)),
  );
  const decisions = (tab === 'refused' ? refused : approved).filter((row) => inScope(row.payment) && (show !== 'month' || row.day.startsWith(month)));
  const shownCount = pendingTab ? approvals.length : decisions.length;

  // Only my own approvals can be ticked; approving somebody else's is not possible.
  const selection = useApprovalSelection(approvals.map((row) => row.payment), pendingTab);
  const names = usePeopleNames();

  const pages = Math.max(1, Math.ceil(shownCount / PAGE_SIZE));
  const shownPage = Math.min(page, pages);
  const slice = <T,>(rows: T[]) => rows.slice((shownPage - 1) * PAGE_SIZE, shownPage * PAGE_SIZE);
  const activeFilters = [show, category, project].filter((value) => value !== ALL).length;

  async function exportExcel() {
    setExporting(true);
    try {
      const base = (payment: PaymentObligation) => ({
        payment: payment.title,
        vendor: payment.vendorName,
        category: payment.category,
        project: payment.projectName || '',
        due: excelDay(payment.dueDate),
        amount: obligationAmountOf(payment),
      });
      const baseColumns: ExcelColumn[] = [
        { header: 'Payment', key: 'payment', width: 40 },
        { header: 'Vendor', key: 'vendor', width: 32 },
        { header: 'Category', key: 'category', width: 22 },
        { header: 'Project', key: 'project', width: 26 },
        { header: 'Due date', key: 'due', width: 14, numFmt: 'dd-mmm-yyyy' },
        { header: 'Amount', key: 'amount', width: 16, numFmt: '#,##0.00' },
      ];
      const sheet = pendingTab
        ? {
            name: tab === 'mine' ? 'Waiting for me' : 'Whole organization',
            columns: [
              ...baseColumns,
              { header: 'Variance %', key: 'variance', width: 12, numFmt: '0.0' },
              { header: 'Needs a comment', key: 'flag', width: 17 },
              { header: 'Level', key: 'level', width: 10 },
              { header: tab === 'mine' ? 'Also to sign' : 'Waiting for', key: 'people', width: 32 },
              { header: 'Waiting since', key: 'since', width: 20, numFmt: 'dd-mmm-yyyy hh:mm' },
              { header: 'Days waiting', key: 'days', width: 13 },
              { header: 'Status', key: 'status', width: 18 },
            ],
            rows: approvals.map(({ payment, level, people, days }) => ({
              ...base(payment),
              variance: payment.variancePercent ?? '',
              flag: payment.varianceWarning ? 'Yes' : 'No',
              level,
              people: namesText(people, names),
              since: excelMoment(waitingSince(payment)),
              days: days ?? '',
              status: payment.status,
            })),
          }
        : {
            name: tab === 'approved' ? 'Approved by me' : 'Returned or rejected',
            columns: [
              ...baseColumns,
              { header: 'Decision', key: 'decision', width: 22 },
              { header: 'Step', key: 'step', width: 22 },
              { header: 'Decided on', key: 'on', width: 20, numFmt: 'dd-mmm-yyyy hh:mm' },
              { header: 'Comment', key: 'comment', width: 44 },
              { header: 'Now at', key: 'now', width: 22 },
            ],
            rows: decisions.map(({ payment, entry }) => ({ ...base(payment), decision: entry.action, step: entry.stepName, on: excelMoment(toDate(entry.timestamp)), comment: entry.comment, now: whereNow(payment) })),
          };
      await exportWorkbook(`recurring-payment-approvals-${today}.xlsx`, [sheet]);
    } catch {
      toast({ title: 'The Excel file could not be made', variant: 'destructive' });
    } finally {
      setExporting(false);
    }
  }

  if (loading) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center" role="status">
        <Loader2 className="h-7 w-7 animate-spin text-muted-foreground" aria-hidden="true" />
        <span className="sr-only">Loading</span>
      </div>
    );
  }

  const value = sumAmounts(mine.map((row) => row.payment));
  const oldest = mine[0];
  const categories = valuesOf(source.map((row) => row.payment), (payment) => payment.category);
  const projects = valuesOf(source.map((row) => row.payment), (payment) => payment.projectName);
  const resetFilters = () => {
    setSearch('');
    setCategory(ALL);
    setProject(ALL);
    setPage(1);
  };

  const TAB_INFO: Record<TabId, { title: string; info: string; empty: string }> = {
    mine: { title: 'Waiting for me', info: 'Longest wait first. Review opens the payment with its bill, documents and earlier bills beside the decision. After the last approval the bill goes to Expenses to be paid.', empty: 'Nothing is waiting for your approval.' },
    organization: { title: 'Whole organization', info: 'Every payment waiting for an approval, with who it is waiting for. Longest wait first.', empty: 'No payment is waiting for an approval.' },
    approved: { title: 'Approved by me', info: 'One line for each approval you gave, newest first. “Now at” says how far the payment has got since, in Expenses and Daily Requisition too.', empty: 'You have not approved a payment yet.' },
    refused: { title: 'Returned or rejected by me', info: 'One line for each payment you sent back or rejected, at any step, newest first.', empty: 'You have not returned or rejected a payment.' },
  };

  return (
    <div className="space-y-4">
      <PageHeader
        icon={ShieldCheck}
        breadcrumbs={[{ label: 'Recurring Payments', href: '/recurring-payments' }]}
        title="Pending Approvals"
        actions={
          <Button variant="outline" onClick={exportExcel} disabled={exporting || !shownCount}>
            {exporting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> : <FileSpreadsheet className="mr-2 h-4 w-4" aria-hidden="true" />}
            Excel
          </Button>
        }
      />
      {error && <LoadError>Some payments could not be read, so these lists may be incomplete. Check your connection and reload the page.</LoadError>}
      <SelectionNotes selection={selection} />

      <RpStatStrip
        label="My approvals"
        figures={[
          { label: 'Waiting for me', value: mine.length, note: mine.length === 1 ? 'payment' : 'payments', accent: ACCENT.blue, href: '/recurring-payments/approvals' },
          { label: 'Value', value: <span title={currency(value)}>{inrShort(value)}</span>, note: 'waiting for my approval', accent: ACCENT.green, info: 'The bill amount of each payment waiting for you, or its estimate where no bill is recorded.' },
          { label: 'Oldest wait', value: oldest ? waitText(oldest.days) : 'None', note: oldest?.payment.title, accent: ACCENT.amber, info: 'Counted from the day the payment reached you. Putting it on hold does not restart the count.' },
          { label: 'Approved this month', value: approvedThisMonth.length, note: 'by me', accent: ACCENT.violet, href: '/recurring-payments/approvals?tab=approved&show=month' },
        ]}
      />

      <Tabs value={tab} onValueChange={(next) => { setPage(1); setCategory(ALL); setProject(ALL); setAddressParams({ tab: next === 'mine' ? null : next, show: null }); }}>
        <TabsList>
          <TabsTrigger value="mine">Waiting for me ({mine.length})</TabsTrigger>
          {seesOrganization && <TabsTrigger value="organization">Whole organization ({organization.length})</TabsTrigger>}
          <TabsTrigger value="approved">Approved by me ({approved.length})</TabsTrigger>
          <TabsTrigger value="refused">Returned or rejected by me ({refused.length})</TabsTrigger>
        </TabsList>
      </Tabs>

      <TableCard
        title={TAB_INFO[tab].title}
        description={TAB_INFO[tab].info}
        descriptionAs="info"
        count={shownCount}
        total={source.length}
        noun={pendingTab ? 'payment' : 'decision'}
        scroll="natural"
        toolbar={
          <div className="space-y-2">
            <FilterBar
              search={{ value: search, onChange: (text) => { setSearch(text); setPage(1); }, placeholder: 'Search payment, vendor, bill…', label: 'Search approvals' }}
              activeCount={activeFilters}
              onClear={() => { resetFilters(); setAddressParams({ show: null }); }}
            >
              <Select value={show} onValueChange={(next) => { setPage(1); setAddressParams({ show: next === ALL ? null : next }); }}>
                <SelectTrigger aria-label={pendingTab ? 'Which approvals to show' : 'When it was decided'}><SelectValue /></SelectTrigger>
                <SelectContent>{showOptions.map((option) => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}</SelectContent>
              </Select>
              <Select value={category} onValueChange={(next) => { setCategory(next); setPage(1); }}>
                <SelectTrigger aria-label="Category"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>All categories</SelectItem>
                  {categories.map((name) => <SelectItem key={name} value={name}>{name}</SelectItem>)}
                </SelectContent>
              </Select>
              <Select value={project} onValueChange={(next) => { setProject(next); setPage(1); }}>
                <SelectTrigger aria-label="Project"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>All projects</SelectItem>
                  {projects.map((name) => <SelectItem key={name} value={name}>{name}</SelectItem>)}
                </SelectContent>
              </Select>
            </FilterBar>
            {pendingTab && <SelectionBar selection={selection} />}
          </div>
        }
        footer={shownCount > PAGE_SIZE ? <Pager page={shownPage} pages={pages} total={shownCount} pageSize={PAGE_SIZE} onPage={setPage} /> : undefined}
      >
        {!shownCount ? (
          <div className="p-4">
            <RpEmpty>
              {source.length ? 'Nothing here matches these filters.' : <span className="inline-flex items-center gap-2"><CheckCircle2 className="h-5 w-5 text-emerald-600" aria-hidden="true" />{TAB_INFO[tab].empty}</span>}
            </RpEmpty>
          </div>
        ) : pendingTab ? (
          <ApprovalList rows={slice(approvals)} names={names} organization={tab === 'organization'} today={today} selection={selection} canOpenPayment={canOpenPayment} />
        ) : (
          <DecisionList rows={slice(decisions)} withDecision={tab === 'refused'} canOpenPayment={canOpenPayment} />
        )}
      </TableCard>
      <SelectionDialogs selection={selection} />
    </div>
  );
}

/* ── waiting ────────────────────────────────────────────────────────────────────────────────── */

function PaymentLink({ payment, href }: { payment: PaymentObligation; href: string | null }) {
  if (!href) return <span className="line-clamp-2 whitespace-normal font-medium leading-snug" title={payment.title}>{payment.title}</span>;
  return <Link href={href} className="line-clamp-2 whitespace-normal font-medium leading-snug hover:underline" title={payment.title} onClick={(event) => event.stopPropagation()}>{payment.title}</Link>;
}

function ApprovalList({ rows, names, organization, today, selection, canOpenPayment }: { rows: Approval[]; names: ReadonlyMap<string, string>; organization: boolean; today: string; selection: ApprovalSelection; canOpenPayment: boolean }) {
  const router = useRouter();
  const { ids, setIds, selectable, canDelegate, delegate } = selection;
  const showPeople = organization || rows.some((row) => row.people.length > 0);
  const peopleHeader = organization ? 'Waiting for' : 'Also to sign';
  const hrefOf = ({ mine, payment }: Approval) => (mine ? reviewHref(payment) : canOpenPayment ? paymentHref(payment) : null);
  const peopleText = (row: Approval) => namesText(row.people, names) || (organization ? 'Nobody' : 'Only you');

  const actions = (row: Approval, wide = false): ReactNode => {
    const href = hrefOf(row);
    const label = row.mine ? 'Review' : 'View';
    const menu = canDelegate || (row.mine && canOpenPayment);
    if (!href && !menu) return null;
    return (
      <span className={cn('inline-flex items-center gap-1', wide && 'w-full')}>
        {href && <Button asChild size="sm" variant={row.mine ? 'default' : 'outline'} className={wide ? 'h-11 flex-1' : undefined}><Link href={href} aria-label={`${label} ${row.payment.title}`}>{label}</Link></Button>}
        {menu && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button type="button" size="icon" variant={wide ? 'outline' : 'ghost'} className={wide ? 'h-11 w-11 !flex-none' : 'h-8 w-8'} aria-label={`More actions for ${row.payment.title}`}>
                <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {canOpenPayment && <DropdownMenuItem asChild><Link href={paymentHref(row.payment)}>Open payment page</Link></DropdownMenuItem>}
              {canDelegate && <DropdownMenuItem onSelect={() => delegate(row.payment)}>Delegate to someone else</DropdownMenuItem>}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </span>
    );
  };

  const cards: Array<ListColumn<Approval>> = [
    { header: 'Payment', mobile: 'title', cell: (row) => <PaymentLink payment={row.payment} href={hrefOf(row)} /> },
    { header: 'Timing', mobile: 'aside', cell: ({ payment }) => <TimingBadge payment={payment} today={today} /> },
    { header: 'Vendor', cell: ({ payment }) => payment.vendorName },
    { header: 'Amount', align: 'right', cell: ({ payment }) => <span className="font-semibold tabular-nums">{currency(obligationAmountOf(payment))}</span> },
    { header: 'Waiting', cell: ({ days }) => waitText(days) },
    { header: 'Level', align: 'right', cell: ({ level }) => level },
    { header: 'Variance', cell: ({ payment }) => <VarianceValue payment={payment} /> },
    ...(showPeople ? [{ header: peopleHeader, align: 'right' as const, cell: peopleText }] : []),
    ...(selectable ? [{ header: 'Select', cell: ({ payment, mine }: Approval) => (mine ? <RowCheckbox payment={payment} selected={ids} onChange={setIds} /> : '—') }] : []),
    { header: 'Actions', mobile: 'footer', cell: (row) => actions(row, true) },
  ];

  return (
    <>
      <div className="p-3 sm:hidden"><DataList rows={rows} columns={cards} cardsOnly /></div>
      <div className="hidden sm:block">
        <Table className={showPeople ? 'min-w-[64rem]' : 'min-w-[56rem]'}>
          <TableHeader>
            <TableRow>
              {selectable && <TableHead className="w-10"><PageCheckbox ids={rows.filter((row) => row.mine).map((row) => row.id)} selected={ids} onChange={setIds} /></TableHead>}
              <TableHead className={cn('w-[27%]', RP_PIN_START_HEAD)}>Payment</TableHead>
              <TableHead className="w-[18%]">Vendor</TableHead>
              <TableHead>Due</TableHead>
              <TableHead className="text-right">Amount</TableHead>
              <TableHead className="text-right">Variance</TableHead>
              <TableHead>Waiting</TableHead>
              <TableHead>Level</TableHead>
              {showPeople && <TableHead className="w-[14%]">{peopleHeader}</TableHead>}
              <TableHead className={RP_PIN_END_HEAD}>Action</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => {
              const { payment } = row;
              const href = hrefOf(row);
              const overdue = timingOf(payment, today)?.overdue;
              return (
                <TableRow key={row.id} className={href ? 'cursor-pointer' : undefined} data-state={ids.has(row.id) ? 'selected' : undefined} onClick={href ? () => router.push(href) : undefined}>
                  {selectable && <TableCell onClick={(event) => event.stopPropagation()}>{row.mine && <RowCheckbox payment={payment} selected={ids} onChange={setIds} />}</TableCell>}
                  <TableCell className={cn(FLEX_CELL, RP_PIN_START)}><PaymentLink payment={payment} href={href} /></TableCell>
                  <TableCell className={FLEX_CELL} title={payment.vendorName}>{payment.vendorName}</TableCell>
                  <TableCell className={cn('whitespace-nowrap', overdue && 'font-medium text-rose-700')} title={overdue ? 'Overdue' : undefined}>
                    {formatDay(payment.dueDate)}
                    {overdue && <span className="sr-only"> (overdue)</span>}
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-right tabular-nums">{currency(obligationAmountOf(payment))}</TableCell>
                  <TableCell className="whitespace-nowrap text-right"><VarianceValue payment={payment} /></TableCell>
                  <TableCell className="whitespace-nowrap" title={row.days === null ? undefined : `Since ${formatMoment(waitingSince(payment))}`}>{waitText(row.days)}</TableCell>
                  <TableCell className="whitespace-nowrap tabular-nums">{row.level}</TableCell>
                  {showPeople && <TableCell className={FLEX_CELL} title={peopleText(row)}>{peopleText(row)}</TableCell>}
                  <TableCell className={RP_PIN_END} onClick={(event) => event.stopPropagation()}>{actions(row)}</TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
    </>
  );
}

/* ── decided ────────────────────────────────────────────────────────────────────────────────── */

function DecisionList({ rows, withDecision, canOpenPayment }: { rows: Decision[]; withDecision: boolean; canOpenPayment: boolean }) {
  const router = useRouter();
  const hrefOf = (payment: PaymentObligation) => (canOpenPayment ? paymentHref(payment) : null);
  const cards: Array<ListColumn<Decision>> = [
    { header: 'Payment', mobile: 'title', cell: ({ payment }) => <PaymentLink payment={payment} href={hrefOf(payment)} /> },
    { header: 'Decided on', mobile: 'aside', cell: ({ day }) => <span className="text-xs">{formatDay(day)}</span> },
    { header: 'Vendor', cell: ({ payment }) => payment.vendorName },
    { header: 'Amount', align: 'right', cell: ({ payment }) => <span className="tabular-nums">{currency(obligationAmountOf(payment))}</span> },
    ...(withDecision ? [{ header: 'Decision', cell: ({ entry }: Decision) => entry.action }] : []),
    { header: 'Now at', align: withDecision ? ('right' as const) : undefined, cell: ({ payment }) => whereNow(payment) },
    { header: 'Comment', cell: ({ entry }) => entry.comment || '—' },
  ];
  return (
    <>
      <div className="p-3 sm:hidden"><DataList rows={rows} columns={cards} cardsOnly /></div>
      <div className="hidden sm:block">
        <Table className="min-w-[56rem]">
          <TableHeader>
            <TableRow>
              <TableHead className={cn('w-[24%]', RP_PIN_START_HEAD)}>Payment</TableHead>
              <TableHead className="w-[16%]">Vendor</TableHead>
              <TableHead className="text-right">Amount</TableHead>
              {withDecision && <TableHead>Decision</TableHead>}
              <TableHead>Decided on</TableHead>
              <TableHead className="w-[12%]">Step</TableHead>
              <TableHead className="w-[20%]">Comment</TableHead>
              <TableHead className="w-[13%]">Now at</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map(({ id, payment, entry, day }) => {
              const href = hrefOf(payment);
              return (
                <TableRow key={id} className={href ? 'cursor-pointer' : undefined} onClick={href ? () => router.push(href) : undefined}>
                  <TableCell className={cn(FLEX_CELL, RP_PIN_START)}><PaymentLink payment={payment} href={href} /></TableCell>
                  <TableCell className={FLEX_CELL} title={payment.vendorName}>{payment.vendorName}</TableCell>
                  <TableCell className="whitespace-nowrap text-right tabular-nums">{currency(obligationAmountOf(payment))}</TableCell>
                  {withDecision && <TableCell className="whitespace-nowrap">{entry.action}</TableCell>}
                  <TableCell className="whitespace-nowrap" title={formatMoment(entry.timestamp)}>{formatDay(day)}</TableCell>
                  <TableCell className={FLEX_CELL} title={entry.stepName}>{entry.stepName}</TableCell>
                  <TableCell className={FLEX_CELL} title={entry.comment || undefined}>{entry.comment || '—'}</TableCell>
                  <TableCell className={FLEX_CELL} title={whereNow(payment)}>{whereNow(payment)}</TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
    </>
  );
}
