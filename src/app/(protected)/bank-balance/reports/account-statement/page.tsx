'use client';
export const dynamic = 'force-dynamic';

/**
 * Account Statement — one account's entries in a date range with a running figure, from the ledger
 * engine: entries dated before the account's opening date are already inside the opening figure and
 * are left out, and internal transfers count toward the balance, marked as transfers.
 *
 * A post-dated cheque's Debit is dated on the cheque date, after today. The default range and every
 * preset end today, so the statement shows what has happened; a custom range that runs past today
 * includes those entries, badged "Post-dated", and says its closing figure is projected.
 *
 * The figures come from `buildStatement`, which the printed copy (`./print`, on the company
 * letterhead) uses too. `?account=&from=&to=` opens it on an account and dates: the way back from print.
 */

import { Fragment, Suspense, useMemo, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import type { DateRange } from 'react-day-picker';
import { endOfDay, startOfDay, subMonths } from 'date-fns';
import { CalendarClock, Download, FileText, Printer, RefreshCw, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { TableCard } from '@/components/shared/table-card';
import { FilterBar } from '@/components/shared/filter-bar';
import { ClampedText } from '@/components/shared/clamped-text';
import { StatusBadge } from '@/components/shared/status-badge';
import {
  BANK_PAGE,
  BankAccessDenied,
  BankBalanceBackground,
  BankDateRangeFilter,
  BankLoadError,
  BankPageSkeleton,
  BankReportHeader,
  accountLabel,
  useBankData,
} from '@/components/bank-balance/page-kit';
import { useAuthorization } from '@/hooks/useAuthorization';
import { useToast } from '@/hooks/use-toast';
import type { DateRangePreset } from '@/lib/date-range-presets';
import { buildLedger, dayKey, formatDay, formatInr, isCashCredit, parseDay } from '@/lib/bank-balance-ledger';
import { buildStatement, projectedNote, type StatementRow } from '@/lib/bank-balance-statement';
import { exportRowsToExcel } from '@/lib/report-excel';
import { modeConfig } from '@/lib/bank-payments';
import { requisitionHref, voucherHref } from '@/lib/requisition-progress';
import type { BankAccount, BankExpense } from '@/lib/types';
import { cn } from '@/lib/utils';

/** What the instrument number is called on the mode it was paid by: "Cheque", "DD", "RTGS ref". */
function instrumentLabel(method: string) {
  if (!method) return 'Chq / Ref';
  const kind = modeConfig(method).kind;
  return kind === 'transfer' ? `${method} ref` : kind === 'draft' ? 'DD' : method;
}

const REF_LINK = 'text-primary underline-offset-2 hover:underline';

/** The entry's references, one labelled line each — voucher, instrument, reception, UTR. */
function ReferenceCell({ row }: { row: StatementRow }) {
  const items: Array<{ key: string; label: string; value: ReactNode }> = [];
  if (row.bankPaymentId || row.voucherNo) {
    const text = row.voucherNo || 'Open';
    items.push({
      key: 'voucher',
      label: 'Voucher',
      value: row.bankPaymentId ? (
        <Link href={voucherHref(row.bankPaymentId)} className={REF_LINK}>
          {text}
        </Link>
      ) : (
        text
      ),
    });
  }
  if (row.instrumentNo) items.push({ key: 'instrument', label: instrumentLabel(row.method), value: row.instrumentNo });
  if (row.requestRef) {
    items.push({
      key: 'request',
      label: row.requisitionId ? 'Reception' : 'Ref',
      value: row.requisitionId ? (
        <Link href={requisitionHref(row.requestRef)} className={REF_LINK}>
          {row.requestRef}
        </Link>
      ) : (
        row.requestRef
      ),
    });
  }
  if (row.utr) items.push({ key: 'utr', label: 'UTR', value: row.utr });
  if (!items.length) return <span className="text-muted-foreground">—</span>;
  return (
    <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 gap-y-0.5">
      {items.map((item) => (
        <Fragment key={item.key}>
          <dt className="whitespace-nowrap text-muted-foreground">{item.label}</dt>
          <dd className="min-w-0 break-all font-mono">{item.value}</dd>
        </Fragment>
      ))}
    </dl>
  );
}

/** The running figure, kept at the right edge while the columns before it scroll. */
const PINNED = 'sticky right-0 border-l';

export default function AccountStatementPage() {
  // `useSearchParams` needs a boundary above it.
  return (
    <Suspense fallback={<BankPageSkeleton kpis={4} />}>
      <AccountStatementReport />
    </Suspense>
  );
}

function AccountStatementReport() {
  const params = useSearchParams();
  const { toast } = useToast();
  const { can, isLoading: authLoading } = useAuthorization();
  const canView = !authLoading && can('View', 'Bank Balance.Reports');
  const { accounts, transactions, isLoading, isRefreshing, failed, refresh } = useBankData({ enabled: canView, transactions: true });

  const [pickedAccountId, setPickedAccountId] = useState(() => params.get('account') ?? '');
  // Ends today, like every preset: post-dated entries show only in a custom range reaching past it.
  const [dateRange, setDateRange] = useState<DateRange | undefined>(() => {
    const from = parseDay(params.get('from'));
    if (from) return { from, to: endOfDay(parseDay(params.get('to')) ?? from) };
    return { from: startOfDay(subMonths(new Date(), 1)), to: endOfDay(new Date()) };
  });
  const [datePreset, setDatePreset] = useState<DateRangePreset>('custom');

  // Active accounts first; the first of them is picked until the user chooses.
  const orderedAccounts = useMemo(
    () => [...accounts.filter((a) => a.status === 'Active'), ...accounts.filter((a) => a.status !== 'Active')],
    [accounts],
  );
  const account = orderedAccounts.find((a) => a.id === pickedAccountId) ?? orderedAccounts[0];

  const ledger = useMemo(
    () => (account ? buildLedger<BankAccount, BankExpense>(account, transactions.filter((t) => t.accountId === account.id)) : null),
    [account, transactions],
  );

  const statement = useMemo(
    () => (ledger && dateRange?.from ? buildStatement(ledger, dateRange.from, dateRange.to ?? dateRange.from) : null),
    [ledger, dateRange],
  );

  if (authLoading || (isLoading && canView)) return <BankPageSkeleton kpis={4} />;
  if (!canView) return <BankAccessDenied title="Account Statement" what="this report" />;
  if (failed) return <BankLoadError title="Account Statement" onRetry={refresh} retrying={isRefreshing} />;

  const cc = account ? isCashCredit(account) : false;
  const figureLabel = cc ? 'Utilisation' : 'Balance';
  const totalDebit = statement?.totals.debit ?? 0;
  const totalCredit = statement?.totals.credit ?? 0;
  const rangeLabel = statement ? `${formatDay(statement.from)} – ${formatDay(statement.to)}` : 'Pick a date range';
  const figureWord = figureLabel.toLowerCase();
  const note = statement ? projectedNote(statement, figureWord) : null;
  const rows = statement?.rows ?? [];
  // A column nothing in the period fills is left off the table.
  const has = {
    note: rows.some((row) => row.postDated),
    voucher: rows.some((row) => row.bankPaymentId || row.voucherNo),
    // How it moved: the payment mode, or Transfer between own accounts, which has none.
    mode: rows.some((row) => row.method || row.isContra),
    instrument: rows.some((row) => row.instrumentNo),
    request: rows.some((row) => row.requestRef),
    utr: rows.some((row) => row.utr),
  };
  const columnsBeforeAmounts = 2 + Object.values(has).filter(Boolean).length;
  const printHref =
    account && statement
      ? `/bank-balance/reports/account-statement/print?account=${encodeURIComponent(account.id)}&from=${dayKey(statement.from)}&to=${dayKey(statement.to)}`
      : null;

  // The statement as a workbook, opening row first, the same columns as the table plus the
  // references split out — what an auditor or the bank asks for.
  const exportExcel = async () => {
    if (!account || !statement) return;
    const blankRefs = { Transfer: '', 'Post-dated': '', 'Voucher No.': '', Instrument: '', 'Reception / Ref': '', UTR: '' };
    const exportRows: Array<Record<string, unknown>> = [
      {
        Date: formatDay(statement.openingDay),
        Description: `Opening ${figureWord}`,
        ...blankRefs,
        Debit: '',
        Credit: '',
        [figureLabel]: statement.opening,
      },
      ...statement.rows.map((row) => ({
        Date: formatDay(row.date),
        Description: row.description,
        Transfer: row.isContra ? 'Yes' : '',
        'Post-dated': row.postDated ? 'Yes' : '',
        'Voucher No.': row.voucherNo || '',
        Instrument: row.instrumentNo || '',
        'Reception / Ref': row.requestRef || '',
        UTR: row.utr || '',
        Debit: row.debit || '',
        Credit: row.credit || '',
        [figureLabel]: row.figure,
      })),
    ];
    try {
      await exportRowsToExcel(`Statement ${accountLabel(account)}`, exportRows, {
        filename: `Statement ${accountLabel(account)} ${dayKey(statement.from)} to ${dayKey(statement.to)}.xlsx`,
      });
    } catch (error) {
      console.error('Error exporting the statement:', error);
      toast({ title: 'Export failed', description: 'The workbook could not be built.', variant: 'destructive' });
    }
  };

  const toolbar = (
    <FilterBar>
      <Select value={account?.id ?? ''} onValueChange={setPickedAccountId}>
        <SelectTrigger className="sm:w-72">
          <SelectValue placeholder="Select account…" />
        </SelectTrigger>
        <SelectContent>
          {orderedAccounts.map((a) => (
            <SelectItem key={a.id} value={a.id}>
              {accountLabel(a)} – {a.bankName} ({isCashCredit(a) ? 'CC' : 'CA'}){a.status !== 'Active' ? ' · inactive' : ''}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <BankDateRangeFilter
        range={dateRange}
        preset={datePreset}
        onChange={(range, preset) => {
          setDateRange(range);
          setDatePreset(preset);
        }}
      />
    </FilterBar>
  );

  return (
    <>
      <BankBalanceBackground tone="amber" />
      <div className={BANK_PAGE}>
        <BankReportHeader
          title="Account Statement"
          icon={FileText}
          about="One account's entries with the running figure after each one. A Cash Credit account shows its utilisation: a debit adds to it, a credit reduces it. Internal transfers count toward the balance and are not in Receipts or Payments."
          stats={[
            {
              label: `Opening ${figureWord}`,
              value: statement ? formatInr(statement.opening) : '—',
              hint: statement
                ? statement.startsAtOpening
                  ? `Opening figure on ${formatDay(statement.openingDay)}`
                  : `${statement.startsAfterToday ? 'Projected, start' : 'Start'} of ${formatDay(statement.from)}`
                : undefined,
            },
            {
              label: 'Receipts',
              value: statement ? formatInr(statement.totals.receipts) : '—',
              hint: statement?.totals.transfersIn ? `and ${formatInr(statement.totals.transfersIn)} transferred in` : 'Credits, transfers excluded',
              tone: 'text-emerald-700',
            },
            {
              label: 'Payments',
              value: statement ? formatInr(statement.totals.payments) : '—',
              hint: statement?.totals.transfersOut ? `and ${formatInr(statement.totals.transfersOut)} transferred out` : 'Debits, transfers excluded',
              tone: 'text-rose-700',
            },
            {
              label: `Closing ${figureWord}`,
              value: statement ? formatInr(statement.closing) : '—',
              hint: statement ? `${statement.runsPastToday ? 'Projected, end' : 'End'} of ${formatDay(statement.to)}` : undefined,
            },
          ]}
          actions={
            <Button variant="outline" size="sm" onClick={refresh} disabled={isRefreshing}>
              <RefreshCw className={cn('mr-2 h-4 w-4', isRefreshing && 'animate-spin')} />
              Refresh
            </Button>
          }
        />

        {note && (
          <p className="flex items-start gap-2 rounded-md bg-sky-50 px-3 py-2 text-sm text-sky-800">
            <CalendarClock className="mt-0.5 h-4 w-4 shrink-0" />
            {note}
          </p>
        )}

        <TableCard
          title={account ? accountLabel(account) : 'Select an account'}
          description={
            account ? (
              <>
                {account.bankName}, {account.accountType}, account {account.accountNumber}. {rangeLabel}.
              </>
            ) : undefined
          }
          descriptionAs="info"
          count={statement?.rows.length ?? 0}
          noun="transaction"
          actions={
            account ? (
              <>
                {printHref && (
                  <Button asChild size="sm" variant="outline">
                    <Link href={printHref}>
                      <Printer className="mr-1.5 h-3.5 w-3.5" />
                      Print
                    </Link>
                  </Button>
                )}
                <Button size="sm" variant="outline" onClick={() => void exportExcel()} disabled={!statement || statement.rows.length === 0}>
                  <Download className="mr-1.5 h-3.5 w-3.5" />
                  Export
                </Button>
                <StatusBadge status={account.status} />
              </>
            ) : undefined
          }
          toolbar={toolbar}
        >
          {/* Phone: one card per entry, opening and closing figures as cards — the table needs 880px. */}
          <div className="space-y-2.5 p-3 sm:hidden">
            {statement && (
              <div className="flex items-baseline justify-between gap-3 rounded-xl border bg-muted/40 p-3.5 text-sm">
                <div className="min-w-0">
                  <p className="font-medium">Opening {figureWord}</p>
                  <p className="text-xs text-muted-foreground">
                    {formatDay(statement.openingDay)}
                    {statement.startsAtOpening ? ' · account opening date' : ''}
                  </p>
                </div>
                <span className="shrink-0 font-semibold tabular-nums">{formatInr(statement.opening)}</span>
              </div>
            )}
            {!statement || statement.rows.length === 0 ? (
              <div className="flex flex-col items-center gap-2 py-10 text-center text-muted-foreground">
                <Search className="h-8 w-8 opacity-30" />
                <p className="text-sm">{statement ? 'No transactions in this period.' : 'Pick an account and a date range.'}</p>
              </div>
            ) : (
              statement.rows.map((row) => (
                <div key={row.id} className="rounded-xl border bg-background/60 p-3.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-medium">{formatDay(row.date)}</p>
                      {(row.isContra || row.postDated) && (
                        <div className="mt-1 flex flex-wrap gap-1">
                          {row.isContra && <Badge variant="progress">Transfer</Badge>}
                          {row.postDated && (
                            <Badge variant="info" title="Dated after today — it has not happened yet">
                              Post-dated
                            </Badge>
                          )}
                        </div>
                      )}
                    </div>
                    <div className="shrink-0 text-right">
                      {row.debit > 0 && <p className="whitespace-nowrap font-semibold tabular-nums text-rose-600">− {formatInr(row.debit)}</p>}
                      {row.credit > 0 && <p className="whitespace-nowrap font-semibold tabular-nums text-emerald-600">+ {formatInr(row.credit)}</p>}
                    </div>
                  </div>
                  <p className="mt-1 break-words text-sm">{row.description || '—'}</p>
                  <div className="mt-2 border-t pt-2 text-xs">
                    <ReferenceCell row={row} />
                  </div>
                  <div className="mt-2 flex items-baseline justify-between gap-3 border-t pt-2 text-xs">
                    <span className="text-muted-foreground">{figureLabel}</span>
                    <span className={cn('font-semibold tabular-nums', row.figure < 0 && 'text-rose-600')}>{formatInr(row.figure)}</span>
                  </div>
                </div>
              ))
            )}
            {statement && statement.rows.length > 0 && (
              <div className="rounded-xl border bg-muted/40 p-3.5 text-sm">
                <div className="flex items-baseline justify-between gap-3">
                  <span className="font-medium">{statement.runsPastToday ? 'Projected closing' : 'Closing'} {figureWord}</span>
                  <span className={cn('font-semibold tabular-nums', statement.closing < 0 && 'text-rose-700')}>{formatInr(statement.closing)}</span>
                </div>
                <div className="mt-1 flex items-baseline justify-between gap-3 text-xs text-muted-foreground">
                  <span>Debits {formatInr(totalDebit)}</span>
                  <span>Credits {formatInr(totalCredit)}</span>
                </div>
              </div>
            )}
          </div>
          <div className="hidden sm:block">
          <Table className="w-full min-w-[960px] [--table-cell-px:0.5rem]">
            <TableHeader>
              <TableRow>
                <TableHead>Date</TableHead>
                <TableHead className="min-w-[12rem]">Description</TableHead>
                {has.note && <TableHead>Note</TableHead>}
                {has.voucher && <TableHead className="whitespace-nowrap">Voucher no.</TableHead>}
                {has.mode && <TableHead>Mode</TableHead>}
                {has.instrument && <TableHead className="whitespace-nowrap">Instrument no.</TableHead>}
                {has.request && <TableHead className="whitespace-nowrap">Reception / Ref</TableHead>}
                {has.utr && <TableHead className="min-w-[6rem]">UTR</TableHead>}
                <TableHead className="text-right">Debit</TableHead>
                <TableHead className="text-right">Credit</TableHead>
                <TableHead className={cn(PINNED, 'bg-card text-right [background-image:linear-gradient(var(--table-header-bg),var(--table-header-bg))]')}>{figureLabel}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {statement && (
                <TableRow className="bg-muted">
                  <TableCell className="whitespace-nowrap font-medium">{formatDay(statement.openingDay)}</TableCell>
                  <TableCell colSpan={columnsBeforeAmounts + 1} className="font-medium">
                    {statement.startsAtOpening ? `Opening ${figureLabel.toLowerCase()} (account opening date)` : `Opening ${figureLabel.toLowerCase()}`}
                  </TableCell>
                  <TableCell className={cn(PINNED, 'whitespace-nowrap bg-muted text-right font-medium tabular-nums')}>{formatInr(statement.opening)}</TableCell>
                </TableRow>
              )}
              {!statement || statement.rows.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={columnsBeforeAmounts + 3} className="h-32 text-center text-muted-foreground">
                    <div className="flex flex-col items-center gap-2">
                      <Search className="h-8 w-8 opacity-30" />
                      <p className="text-sm">{statement ? 'No transactions in this period.' : 'Pick an account and a date range.'}</p>
                    </div>
                  </TableCell>
                </TableRow>
              ) : (
                statement.rows.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell className="whitespace-nowrap">{formatDay(row.date)}</TableCell>
                    <TableCell className="max-w-md">
                      <ClampedText text={row.description} lines={2} />
                    </TableCell>
                    {has.note && (
                      <TableCell>
                        {row.postDated && (
                          <Badge variant="info" className="whitespace-nowrap" title="Dated after today — it has not happened yet">
                            Post-dated
                          </Badge>
                        )}
                      </TableCell>
                    )}
                    {has.voucher && (
                      <TableCell className="whitespace-nowrap font-mono text-xs">
                        {row.bankPaymentId ? (
                          <Link href={voucherHref(row.bankPaymentId)} className={REF_LINK}>
                            {row.voucherNo || 'Open'}
                          </Link>
                        ) : (
                          row.voucherNo || '—'
                        )}
                      </TableCell>
                    )}
                    {has.mode && (
                      <TableCell className="whitespace-nowrap">
                        {row.isContra ? <Badge variant="progress">Transfer</Badge> : row.method || '—'}
                      </TableCell>
                    )}
                    {has.instrument && <TableCell className="break-all font-mono text-xs">{row.instrumentNo || '—'}</TableCell>}
                    {has.request && (
                      <TableCell className="whitespace-nowrap font-mono text-xs">
                        {row.requisitionId && row.requestRef ? (
                          <Link href={requisitionHref(row.requestRef)} className={REF_LINK}>
                            {row.requestRef}
                          </Link>
                        ) : (
                          row.requestRef || '—'
                        )}
                      </TableCell>
                    )}
                    {has.utr && <TableCell className="break-all font-mono text-xs">{row.utr || '—'}</TableCell>}
                    <TableCell className="whitespace-nowrap text-right tabular-nums text-rose-600">{row.debit ? formatInr(row.debit) : '—'}</TableCell>
                    <TableCell className="whitespace-nowrap text-right tabular-nums text-emerald-600">{row.credit ? formatInr(row.credit) : '—'}</TableCell>
                    <TableCell className={cn(PINNED, 'whitespace-nowrap bg-card text-right font-medium tabular-nums', row.figure < 0 && 'text-rose-600')}>
                      {formatInr(row.figure)}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
            {statement && statement.rows.length > 0 && (
              <TableFooter>
                <TableRow>
                  <TableCell colSpan={columnsBeforeAmounts}>
                    Total · {statement.runsPastToday ? 'projected ' : ''}closing {figureWord}
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-right tabular-nums text-rose-700">{formatInr(totalDebit)}</TableCell>
                  <TableCell className="whitespace-nowrap text-right tabular-nums text-emerald-700">{formatInr(totalCredit)}</TableCell>
                  <TableCell className={cn(PINNED, 'whitespace-nowrap bg-slate-50 text-right tabular-nums', statement.closing < 0 && 'text-rose-700')}>
                    {formatInr(statement.closing)}
                  </TableCell>
                </TableRow>
              </TableFooter>
            )}
          </Table>
          </div>
        </TableCard>
      </div>
    </>
  );
}
