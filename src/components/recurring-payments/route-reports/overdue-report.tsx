'use client';

/**
 * Overdue Payments: how late, how much, where it is stuck and with whom — oldest first. The ageing
 * strip filters the list, and ticked rows can be reminded together.
 */

import { useMemo, useState } from 'react';
import { BellRing, Info } from 'lucide-react';
import { InfoTip } from '@/components/shared/info-tip';
import { StatusBadge } from '@/components/shared/status-badge';
import { Button } from '@/components/ui/button';
import { useAuthorization } from '@/hooks/useAuthorization';
import { currency } from '@/lib/recurring-payments';
import { AGEING_BUCKETS, addDaysTo, ageingOf, daysOverdue, formatDay } from '@/lib/recurring-payments-analytics';
import { cn } from '@/lib/utils';
import { ReminderDialog } from '../payment-action-dialogs';
import { ReportFrame } from '../report-frame';
import { RpBarList, RpPanel } from '../rp-ui';
import { useObligations, useToday } from '../use-rp-data';
import { ALL, itemFromPayment, scopeFromQuery, sumOwed, type DueItem } from './due-items';
import { dueItemColumns, itemHref } from './item-columns';
import { EXCEL_DATE, ReportNote, ReportTable, excelDay, sheetOf, useReportColumns, type ReportColumn } from './report-table';
import { DateRangeFields, ScopeFilterCard, useScopeFilters } from './scope-filters';
import { useWhoHolds } from './use-due-data';

type BucketKey = (typeof AGEING_BUCKETS)[number]['key'];

const counted = (count: number) => `${count} payment${count === 1 ? '' : 's'}`;

/** One step of the ageing strip: a button, pressed when the list is held to it. */
function AgeingButton({ label, count, amount, share, pressed, onPress }: { label: string; count: number; amount: number; share: number; pressed: boolean; onPress: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onPress}
      className={cn(
        'relative min-w-0 bg-[hsl(var(--card))] px-3 py-2 text-left outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:px-3.5',
        pressed && 'ring-2 ring-inset ring-primary',
      )}
    >
      <span className="block truncate text-[10.5px] font-bold uppercase tracking-wide text-muted-foreground">{label}{pressed ? ' · shown' : ''}</span>
      <span className="mt-0.5 block text-lg font-extrabold leading-tight tabular-nums">{currency(amount)}</span>
      <span className="block truncate text-[11px] text-muted-foreground">{counted(count)}</span>
      <span aria-hidden="true" className="mt-1.5 block h-1 overflow-hidden rounded-full bg-muted">
        <span className="block h-full rounded-full bg-rose-500" style={{ width: `${Math.round(share * 100)}%` }} />
      </span>
    </button>
  );
}

export default function OverdueReport({ params }: { params: URLSearchParams }) {
  const { can } = useAuthorization();
  const { today } = useToday();
  const { rows, all, loading, error } = useObligations();
  const who = useWhoHolds();
  const canRemind = can('Bulk Reminder', 'Recurring Payments.Payments');
  const [bucket, setBucket] = useState<BucketKey | 'all'>(() => AGEING_BUCKETS.find((entry) => entry.key === params.get('bucket'))?.key ?? 'all');
  const [dates, setDates] = useState(() => {
    // Every date here is in the past, so `days=N` can only mean the last N days.
    const days = Math.floor(Number(params.get('days') || 0));
    return { from: (params.get('from') || '').trim() || (days > 0 ? addDaysTo(today, -days) : ''), to: (params.get('to') || '').trim() };
  });
  const [startScope] = useState(() => {
    const scope = scopeFromQuery(params);
    // Every row here is Overdue; the picker filters on the status the payment stands at.
    return scope.status === 'Overdue' ? { ...scope, status: ALL } : scope;
  });
  const [ticked, setTicked] = useState<Set<string>>(() => new Set());
  const [reminding, setReminding] = useState(false);

  // `status` is the stored one: "Overdue" on every line would say nothing about where it stands.
  const overdue = useMemo(
    () => rows.filter((row) => row.status === 'Overdue').map((row) => ({ ...itemFromPayment(row), status: row.rawStatus })),
    [rows],
  );
  const scope = useScopeFilters(overdue, startScope);
  const { matches } = scope;
  const matching = useMemo(
    () =>
      overdue
        .filter((item) => matches(item) && (!dates.from || item.dueDate >= dates.from) && (!dates.to || item.dueDate <= dates.to))
        .sort((a, b) => daysLate(b, today) - daysLate(a, today) || a.dueDate.localeCompare(b.dueDate) || b.owed - a.owed),
    [overdue, matches, dates, today],
  );
  const ageing = useMemo(() => ageingOf(matching.flatMap((item) => (item.payment ? [item.payment] : [])), today), [matching, today]);
  const total = sumOwed(matching);
  const items = useMemo(() => {
    const picked = AGEING_BUCKETS.find((entry) => entry.key === bucket);
    return picked ? matching.filter((item) => daysLate(item, today) >= picked.min && daysLate(item, today) <= picked.max) : matching;
  }, [matching, bucket, today]);
  const groups = useMemo(() => [{ key: 'all', label: '', rows: items }], [items]);

  const byStep = useMemo(() => barsOf(items, (item) => who.groupOf(item.payment)), [items, who]);
  const byVendor = useMemo(() => barsOf(items, (item) => item.vendorName), [items]);

  const columnSet = useMemo(() => dueItemColumns({ today, who, canOpenMasters: false }), [today, who]);
  const columns = useMemo<ReportColumn<DueItem>[]>(
    () => [
      columnSet.payment,
      columnSet.due,
      { key: 'late', label: 'Days late', numeric: true, cell: (item) => daysLate(item, today), excel: (item) => daysLate(item, today), excelWidth: 10 },
      columnSet.vendor,
      columnSet.owed,
      columnSet.step,
      columnSet.holder,
      { ...columnSet.status, optional: true, cell: (item) => <StatusBadge status={item.status} /> },
      { key: 'grace', label: 'Grace ended', optional: true, cell: (item) => formatDay(item.payment?.overdueDate || item.dueDate), excel: (item) => excelDay(item.payment?.overdueDate || item.dueDate), excelFormat: EXCEL_DATE, excelWidth: 14 },
      columnSet.category, columnSet.project, columnSet.department, columnSet.branch, columnSet.owner,
      columnSet.basis, columnSet.expected, columnSet.bill, columnSet.paid, columnSet.billNumber, columnSet.requestNo, columnSet.source, columnSet.reference,
    ],
    [columnSet, today],
  );
  const { shown, picker } = useReportColumns('overdue', columns);

  // Only what is still in the list counts as ticked: a filter or a payment made meanwhile drops it.
  const selected = useMemo(() => new Set(items.filter((item) => ticked.has(item.id)).map((item) => item.id)), [items, ticked]);
  // The records as stored, without "Overdue" laid over their status.
  const toRemind = useMemo(() => all.filter((payment) => selected.has(payment.id)), [all, selected]);
  const press = (key: BucketKey | 'all') => setBucket((current) => (current === key ? 'all' : key));

  const bucketLabel = AGEING_BUCKETS.find((entry) => entry.key === bucket)?.label;
  const period = [
    `As on ${formatDay(today)}`,
    bucketLabel ? `${bucketLabel} late` : '',
    dates.from || dates.to ? `Due ${dates.from ? `from ${formatDay(dates.from)}` : ''}${dates.to ? ` up to ${formatDay(dates.to)}` : ''}` : '',
    ...scope.described,
  ].filter(Boolean).join(' · ');

  return (
    <ReportFrame
      id="overdue"
      loading={loading}
      error={error}
      period={period}
      sheets={() => [
        sheetOf('Overdue payments', columns, items),
        {
          name: 'Ageing',
          columns: [
            { header: 'Days late', key: 'label', width: 18 },
            { header: 'Payments', key: 'count', width: 12 },
            { header: 'Overdue amount', key: 'amount', width: 18, numFmt: '#,##0.00' },
          ],
          rows: [...ageing.map(({ label, count, amount }) => ({ label, count, amount })), { label: 'Total', count: matching.length, amount: total }],
        },
      ]}
    >
      <ScopeFilterCard
        scope={scope}
        more={<DateRangeFields fromLabel="Due from" toLabel="Due up to" from={dates.from} to={dates.to} onChange={setDates} />}
        moreCount={(dates.from ? 1 : 0) + (dates.to ? 1 : 0)}
        extraCount={bucket === 'all' ? 0 : 1}
        onClear={() => {
          setDates({ from: '', to: '' });
          setBucket('all');
        }}
      />

      <section aria-label="How late">
        <div className="mb-1.5 flex items-center gap-1.5 text-sm font-semibold">
          How late
          <InfoTip label="About the ageing">
            Days are counted from the end of the grace period, which is when a payment starts to read as overdue. Amounts are what is still owed. Press one to see only those payments; press it again for all.
          </InfoTip>
        </div>
        <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-border bg-border shadow-sm sm:grid-cols-3 xl:grid-cols-6">
          <AgeingButton label="All overdue" count={matching.length} amount={total} share={total ? 1 : 0} pressed={bucket === 'all'} onPress={() => setBucket('all')} />
          {ageing.map((entry) => (
            <AgeingButton key={entry.key} label={entry.label} count={entry.count} amount={entry.amount} share={total ? entry.amount / total : 0} pressed={bucket === entry.key} onPress={() => press(entry.key)} />
          ))}
        </div>
      </section>

      {items.length > 0 && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <RpPanel title="Where they are stuck" info="The step of its bill each payment stands at now, or how far it has got towards being paid. “Not started” means its workflow has not begun, so nobody is working on it.">
            <RpBarList rows={byStep} total={sumOwed(items)} />
          </RpPanel>
          <RpPanel title="Vendors waiting" info="The vendors owed the most on the payments listed below.">
            <RpBarList rows={byVendor.slice(0, 5)} total={sumOwed(items)} />
          </RpPanel>
        </div>
      )}

      <ReportTable
        title="Oldest first"
        groups={groups}
        columns={shown}
        rowKey={(item) => item.id}
        rowHref={(item) => itemHref(item, false)}
        rowLabel={(item) => item.title}
        selection={canRemind ? { selected, onChange: setTicked } : undefined}
        actions={
          <>
            {canRemind && items.length > 0 && selected.size > 0 && selected.size < items.length && (
              <Button type="button" variant="ghost" size="sm" onClick={() => setTicked(new Set(items.map((item) => item.id)))}>Tick all {items.length}</Button>
            )}
            {canRemind && (
              <Button type="button" size="sm" disabled={!selected.size} onClick={() => setReminding(true)}>
                <BellRing className="mr-1.5 h-4 w-4" aria-hidden="true" />
                Send reminder{selected.size ? ` (${selected.size})` : ''}
              </Button>
            )}
            {picker}
          </>
        }
        resetKey={JSON.stringify([bucket, dates, scope.filters])}
        empty={overdue.length ? 'No overdue payment matches these filters.' : 'Nothing is overdue.'}
        notes={bucketLabel ? <ReportNote icon={Info}>Showing {bucketLabel} late only: {items.length} of {counted(matching.length)}.</ReportNote> : undefined}
      />

      {canRemind && (
        <ReminderDialog
          open={reminding}
          onOpenChange={setReminding}
          payments={toRemind}
          onDone={(result) => setTicked((current) => new Set([...current].filter((id) => !result.done.includes(id))))}
        />
      )}
    </ReportFrame>
  );
}

function daysLate(item: DueItem, today: string): number {
  return item.payment ? daysOverdue(item.payment, today) : 0;
}

function barsOf(items: readonly DueItem[], nameOf: (item: DueItem) => string) {
  const groups = new Map<string, DueItem[]>();
  for (const item of items) {
    const name = nameOf(item).trim() || 'Not recorded';
    groups.set(name, [...(groups.get(name) ?? []), item]);
  }
  return [...groups].map(([name, list]) => ({ name, value: sumOwed(list), note: counted(list.length) })).sort((a, b) => b.value - a.value);
}
