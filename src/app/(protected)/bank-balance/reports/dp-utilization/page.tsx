'use client';
export const dynamic = 'force-dynamic';

/**
 * DP Utilisation — each Cash Credit account's limit in force today (DP + OD + TOD) against its
 * utilisation from the ledger engine (from the opening date, internal transfers included). A credit
 * balance is nothing drawn, and adds to the headroom; an account over its limit has less than none.
 */

import { useMemo, useState } from 'react';
import { format } from 'date-fns';
import { CreditCard, Download, Gauge, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { TableCard } from '@/components/shared/table-card';
import { FilterBar } from '@/components/shared/filter-bar';
import { DataList, type ListColumn } from '@/components/shared/data-list';
import { StatusBadge } from '@/components/shared/status-badge';
import {
  BANK_PAGE,
  BankAccessDenied,
  BankBalanceBackground,
  BankLoadError,
  BankPageSkeleton,
  BankReportHeader,
  UTILISATION_BAR,
  UTILISATION_TEXT,
  UtilisationBadge,
  accountLabel,
  useBankData,
} from '@/components/bank-balance/page-kit';
import { useAuthorization } from '@/hooks/useAuthorization';
import { useToast } from '@/hooks/use-toast';
import { LimitUtilisationChart } from '@/components/bank-balance/dashboard-charts';
import { accountPositions, positionTotals, type AccountPosition } from '@/lib/bank-balance-dashboard';
import { getApplicableCcLimit, getApplicableCcLimitEntry } from '@/lib/bank-balance-limit';
import { balancesAt, buildLedgers, dayKey, formatDay, formatInr, isCashCredit, utilisationLevel } from '@/lib/bank-balance-ledger';
import { exportRowsToExcel } from '@/lib/report-excel';
import type { BankAccount, BankExpense } from '@/lib/types';
import { cn } from '@/lib/utils';

/** The account's position with the parts of its limit. */
type DpRow = AccountPosition<BankAccount> & { id: string; dp: number; od: number; tod: number; fromDate: string | null };

export default function DpUtilizationPage() {
  const { toast } = useToast();
  const { can, isLoading: authLoading } = useAuthorization();
  const canView = !authLoading && can('View', 'Bank Balance.Reports');
  const { accounts, transactions, isLoading, isRefreshing, failed, refresh, loadedAt } = useBankData({ enabled: canView, transactions: true });
  const [includeInactive, setIncludeInactive] = useState(false);

  const ccAccounts = useMemo(
    () => accounts.filter((account) => isCashCredit(account) && (includeInactive || account.status === 'Active')),
    [accounts, includeInactive],
  );
  const ledgers = useMemo(() => buildLedgers<BankAccount, BankExpense>(ccAccounts, transactions), [ccAccounts, transactions]);

  const rows = useMemo<DpRow[]>(() => {
    const today = new Date();
    // Tightest first, so the account closest to its limit heads the report; among equals, the larger
    // utilisation. Accounts without a limit (0%) fall to the bottom with the idle.
    return accountPositions(ccAccounts, balancesAt(ledgers, today), (account) => getApplicableCcLimit(account, today))
      .map((row) => {
        const entry = getApplicableCcLimitEntry(row.account, today);
        return {
          ...row,
          id: row.account.id,
          dp: entry?.amount || 0,
          od: entry?.odAmount || 0,
          tod: entry?.todAmount || 0,
          fromDate: entry?.fromDate ?? null,
        };
      })
      .sort((a, b) => b.pct - a.pct || b.drawn - a.drawn || accountLabel(a.account).localeCompare(accountLabel(b.account)));
  }, [ccAccounts, ledgers]);

  const totals = useMemo(() => positionTotals(rows), [rows]);
  const critical = rows.filter((row) => row.limit > 0 && utilisationLevel(row.pct) === 'critical').length;
  const withoutLimit = rows.filter((row) => row.limit <= 0).length;

  if (authLoading || (isLoading && canView)) return <BankPageSkeleton kpis={4} />;
  if (!canView) return <BankAccessDenied title="DP Utilisation" what="this report" />;
  if (failed) return <BankLoadError title="DP Utilisation" onRetry={refresh} retrying={isRefreshing} />;

  const exportExcel = async () => {
    const exportRows = rows.map((row) => ({
      Account: accountLabel(row.account),
      Bank: row.account.bankName || '',
      'Account No.': row.account.accountNumber || '',
      Status: row.account.status || '',
      DP: row.dp,
      OD: row.od,
      TOD: row.tod,
      'Total limit': row.limit,
      Utilised: row.drawn,
      Available: row.available,
      'Utilisation %': row.limit > 0 ? Number(row.pct.toFixed(1)) : '',
      'Effective from': row.fromDate ? formatDay(row.fromDate) : '',
    }));
    try {
      await exportRowsToExcel('DP Utilisation', exportRows, { filename: `DP Utilisation ${dayKey(new Date())}.xlsx` });
    } catch (error) {
      console.error('Error exporting DP utilisation:', error);
      toast({ title: 'Export failed', description: 'The workbook could not be built.', variant: 'destructive' });
    }
  };

  const chartRows = rows.map((row) => ({ id: row.id, name: accountLabel(row.account), limit: row.limit, utilised: row.drawn }));

  const columns: Array<ListColumn<DpRow>> = [
    {
      header: 'Account',
      mobile: 'title',
      cell: (row) => (
        <div className="flex min-w-0 items-center gap-2">
          <CreditCard className="h-4 w-4 shrink-0 text-rose-400" />
          <span className="truncate font-medium">{accountLabel(row.account)}</span>
        </div>
      ),
    },
    // Only worth a column while inactive accounts are in the list.
    ...(includeInactive ? [{ header: 'Status', cell: (row: DpRow) => <StatusBadge status={row.account.status} /> }] : []),
    {
      header: 'Level',
      mobile: 'aside',
      cell: (row) => <UtilisationBadge percent={row.pct} hasLimit={row.limit > 0} />,
    },
    {
      header: 'Total limit',
      align: 'right',
      cell: (row) => <span className="whitespace-nowrap font-medium tabular-nums">{row.limit ? formatInr(row.limit) : 'No limit'}</span>,
    },
    {
      header: 'Utilised',
      align: 'right',
      cell: (row) => (
        <span className={cn('whitespace-nowrap font-medium tabular-nums', row.limit > 0 && UTILISATION_TEXT[utilisationLevel(row.pct)])}>
          {formatInr(row.drawn)}
        </span>
      ),
    },
    {
      header: 'Available',
      align: 'right',
      cell: (row) => (
        <span className={cn('whitespace-nowrap tabular-nums', row.available < 0 ? 'text-rose-600' : 'text-emerald-700')}>{formatInr(row.available)}</span>
      ),
    },
    {
      header: 'Usage',
      cell: (row) =>
        row.limit > 0 ? (
          <div className="flex min-w-[8rem] items-center gap-2">
            <div className="h-2 flex-1 overflow-hidden rounded-full bg-muted">
              <div
                className={cn('h-full rounded-full', UTILISATION_BAR[utilisationLevel(row.pct)])}
                style={{ width: `${Math.min(100, row.pct)}%` }}
              />
            </div>
            <span className={cn('w-12 text-right text-xs font-semibold tabular-nums', UTILISATION_TEXT[utilisationLevel(row.pct)])}>
              {row.pct.toFixed(1)}%
            </span>
          </div>
        ) : (
          <span className="text-muted-foreground">—</span>
        ),
    },
    { header: 'DP', align: 'right', cell: (row) => <span className="whitespace-nowrap tabular-nums">{row.dp ? formatInr(row.dp) : '—'}</span> },
    { header: 'OD', align: 'right', cell: (row) => <span className="whitespace-nowrap tabular-nums">{row.od ? formatInr(row.od) : '—'}</span> },
    { header: 'TOD', align: 'right', cell: (row) => <span className="whitespace-nowrap tabular-nums">{row.tod ? formatInr(row.tod) : '—'}</span> },
    {
      header: 'Effective from',
      cell: (row) => <span className="whitespace-nowrap text-muted-foreground">{formatDay(row.fromDate)}</span>,
    },
    { header: 'Bank', cell: (row) => row.account.bankName || '—' },
    {
      header: 'Account no.',
      cell: (row) => <span className="whitespace-nowrap font-mono text-xs">{row.account.accountNumber || '—'}</span>,
    },
  ];

  return (
    <>
      <BankBalanceBackground tone="rose" />
      <div className={BANK_PAGE}>
        <BankReportHeader
          title="DP Utilisation"
          icon={Gauge}
          about="Each Cash Credit account's limit in force today (DP + OD + TOD) against its utilisation. Headroom is the limit less the utilisation: an account in credit adds to it, and one over its limit takes away from it."
          stats={[
            {
              label: 'Total limit',
              value: formatInr(totals.ccLimit),
              hint: withoutLimit
                ? `${withoutLimit} of ${rows.length} account${rows.length === 1 ? '' : 's'} without a limit`
                : `${rows.length} Cash Credit account${rows.length === 1 ? '' : 's'}`,
            },
            {
              label: 'Utilised',
              value: formatInr(totals.ccDrawn),
              hint: totals.ccLimit > 0 ? `${totals.drawnPct.toFixed(1)}% of total limit` : 'No limit set',
              tone: totals.drawnPct >= 90 ? 'text-rose-600' : totals.drawnPct >= 70 ? 'text-amber-600' : undefined,
            },
            {
              label: 'Available headroom',
              value: formatInr(totals.ccHeadroom),
              hint: totals.ccHeadroom < 0 ? 'More is drawn than the limits allow' : 'Limit less utilisation',
              tone: totals.ccHeadroom < 0 ? 'text-rose-600' : 'text-emerald-700',
            },
            {
              label: 'Accounts at 90% or more',
              value: critical,
              hint: `As of ${formatDay(new Date())}${loadedAt ? `, ${format(loadedAt, 'HH:mm')}` : ''}`,
              tone: critical ? 'text-rose-600' : undefined,
            },
          ]}
          actions={
            <Button variant="outline" size="sm" onClick={refresh} disabled={isRefreshing}>
              <RefreshCw className={cn('mr-2 h-4 w-4', isRefreshing && 'animate-spin')} />
              Refresh
            </Button>
          }
        />

        <TableCard
          title="Account-wise DP utilisation"
          description="Limits from the DP log in force today; utilisation from the opening date, internal transfers included."
          descriptionAs="info"
          count={rows.length}
          noun="account"
          scroll="natural"
          actions={
            <Button size="sm" variant="outline" onClick={() => void exportExcel()} disabled={rows.length === 0}>
              <Download className="mr-1.5 h-3.5 w-3.5" />
              Export
            </Button>
          }
          toolbar={
            <FilterBar activeCount={includeInactive ? 1 : 0} onClear={() => setIncludeInactive(false)}>
              <div className="flex h-10 items-center gap-2 rounded-md border px-3">
                <Switch id="dp-inactive" checked={includeInactive} onCheckedChange={setIncludeInactive} />
                <Label htmlFor="dp-inactive" className="text-sm font-normal">
                  Include inactive
                </Label>
              </div>
            </FilterBar>
          }
          footer={
            rows.length > 0 ? (
              <div className="flex flex-wrap gap-x-5 gap-y-1 tabular-nums">
                <span>Limit {formatInr(totals.ccLimit)}</span>
                <span>Utilised {formatInr(totals.ccDrawn)}</span>
                <span>Available {formatInr(totals.ccHeadroom)}</span>
                <span className="font-semibold text-foreground">{totals.drawnPct.toFixed(1)}% overall</span>
              </div>
            ) : undefined
          }
        >
          <div className="p-3 sm:p-0">
            <DataList
              rows={rows}
              columns={columns}
              dense
              frameless
              empty={
                <div className="flex flex-col items-center gap-2 p-10 text-center text-sm text-muted-foreground">
                  <CreditCard className="h-8 w-8 opacity-30" />
                  No Cash Credit accounts found.
                </div>
              }
            />
          </div>
        </TableCard>

        {chartRows.length > 0 && (
          <LimitUtilisationChart
            rows={chartRows}
            description="Each account's limit in force today (DP + OD + TOD), split into used and available."
          />
        )}
      </div>
    </>
  );
}
