'use client';
export const dynamic = 'force-dynamic';

/**
 * Bank Position — every account's closing figure today, from the ledger engine.
 *
 * A current account balance is money held; Cash Credit utilisation is money owed. The old grand
 * total added the two together. Here they stay apart, and the one combined figure is the net
 * position: current account balances plus Cash Credit headroom (limit − utilisation) — the
 * dashboard's "Total Consolidated Balance", from the same functions over the same active accounts.
 */

import { useMemo, useState } from 'react';
import { format } from 'date-fns';
import { Building2, CreditCard, Download, Landmark, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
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
  UTILISATION_TEXT,
  UtilisationBadge,
  accountLabel,
  useBankData,
} from '@/components/bank-balance/page-kit';
import { useAuthorization } from '@/hooks/useAuthorization';
import { useToast } from '@/hooks/use-toast';
import { accountPositions, positionTotals, type AccountPosition } from '@/lib/bank-balance-dashboard';
import { getApplicableCcLimit } from '@/lib/bank-balance-limit';
import { balancesAt, buildLedgers, dayKey, formatDay, formatInr, utilisationLevel } from '@/lib/bank-balance-ledger';
import { exportRowsToExcel } from '@/lib/report-excel';
import type { BankAccount, BankExpense } from '@/lib/types';
import { cn } from '@/lib/utils';

/** The account's position: `figure` is the utilisation of a Cash Credit account and the balance of a current one. */
type PositionRow = AccountPosition<BankAccount> & { id: string };

export default function BankPositionReportPage() {
  const { toast } = useToast();
  const { can, isLoading: authLoading } = useAuthorization();
  const canView = !authLoading && can('View', 'Bank Balance.Reports');
  const { accounts, transactions, isLoading, isRefreshing, failed, refresh, loadedAt } = useBankData({ enabled: canView, transactions: true });
  const [includeInactive, setIncludeInactive] = useState(false);

  const ledgers = useMemo(() => buildLedgers<BankAccount, BankExpense>(accounts, transactions), [accounts, transactions]);

  const rows = useMemo<PositionRow[]>(() => {
    const today = new Date();
    const shown = accounts.filter((account) => includeInactive || account.status === 'Active');
    return accountPositions(shown, balancesAt(ledgers, today), (account) => getApplicableCcLimit(account, today))
      .map((row) => ({ ...row, id: row.account.id }))
      .sort((a, b) => Number(b.cc) - Number(a.cc) || accountLabel(a.account).localeCompare(accountLabel(b.account)));
  }, [accounts, ledgers, includeInactive]);

  const totals = useMemo(() => positionTotals(rows), [rows]);

  if (authLoading || (isLoading && canView)) return <BankPageSkeleton kpis={4} />;
  if (!canView) return <BankAccessDenied title="Bank Position" what="this report" />;
  if (failed) return <BankLoadError title="Bank Position" onRetry={refresh} retrying={isRefreshing} />;

  const exportExcel = async () => {
    const exportRows = rows.map((row) => ({
      Account: accountLabel(row.account),
      Bank: row.account.bankName || '',
      'Account No.': row.account.accountNumber || '',
      Type: row.cc ? 'Cash Credit' : 'Current Account',
      Status: row.account.status || '',
      'Balance / Utilisation': row.figure,
      Limit: row.cc ? row.limit : '',
      Available: row.available,
      'Utilisation %': row.cc && row.limit > 0 ? Number(row.pct.toFixed(1)) : '',
    }));
    try {
      await exportRowsToExcel('Bank Position', exportRows, { filename: `Bank Position ${dayKey(new Date())}.xlsx` });
    } catch (error) {
      console.error('Error exporting the bank position:', error);
      toast({ title: 'Export failed', description: 'The workbook could not be built.', variant: 'destructive' });
    }
  };

  const columns: Array<ListColumn<PositionRow>> = [
    {
      header: 'Account',
      mobile: 'title',
      cell: (row) => (
        <div className="flex min-w-0 items-center gap-2">
          {row.cc ? <CreditCard className="h-4 w-4 shrink-0 text-violet-500" /> : <Building2 className="h-4 w-4 shrink-0 text-sky-500" />}
          <span className="truncate font-medium">{accountLabel(row.account)}</span>
        </div>
      ),
    },
    { header: 'Bank', cell: (row) => row.account.bankName || '—' },
    {
      header: 'Account no.',
      cell: (row) => <span className="whitespace-nowrap font-mono text-xs">{row.account.accountNumber || '—'}</span>,
    },
    {
      header: 'Type',
      mobile: 'aside',
      cell: (row) => (
        <Badge variant={row.cc ? 'progress' : 'info'} className="whitespace-nowrap">
          {row.cc ? 'Cash Credit' : 'Current'}
        </Badge>
      ),
    },
    // Only worth a column while inactive accounts are in the list.
    ...(includeInactive ? [{ header: 'Status', cell: (row: PositionRow) => <StatusBadge status={row.account.status} /> }] : []),
    {
      header: 'Balance',
      align: 'right',
      cell: (row) => (
        <span className={cn('whitespace-nowrap font-medium tabular-nums', !row.cc && row.figure < 0 && 'text-rose-600')}>
          {row.cc ? '—' : formatInr(row.figure)}
        </span>
      ),
    },
    {
      header: 'Utilised',
      align: 'right',
      cell: (row) => <span className="whitespace-nowrap font-medium tabular-nums">{row.cc ? formatInr(row.figure) : '—'}</span>,
    },
    {
      header: 'Limit',
      align: 'right',
      cell: (row) => <span className="whitespace-nowrap tabular-nums">{row.cc ? (row.limit ? formatInr(row.limit) : 'No limit') : '—'}</span>,
    },
    {
      header: 'Available',
      align: 'right',
      cell: (row) => (
        <span className={cn('whitespace-nowrap font-medium tabular-nums', row.available < 0 ? 'text-rose-600' : 'text-emerald-700')}>
          {formatInr(row.available)}
        </span>
      ),
    },
    {
      header: 'Utilisation %',
      align: 'right',
      cell: (row) =>
        row.cc && row.limit > 0 ? (
          <span className={cn('whitespace-nowrap font-semibold tabular-nums', UTILISATION_TEXT[utilisationLevel(row.pct)])}>{row.pct.toFixed(1)}%</span>
        ) : (
          <span className="text-muted-foreground">—</span>
        ),
    },
    {
      header: 'Level',
      cell: (row) => (row.cc ? <UtilisationBadge percent={row.pct} hasLimit={row.limit > 0} /> : <span className="text-muted-foreground">—</span>),
    },
  ];

  return (
    <>
      <BankBalanceBackground tone="indigo" />
      <div className={BANK_PAGE}>
        <BankReportHeader
          title="Bank Position"
          icon={Landmark}
          about="Every account's closing position today. Available on Cash Credit is the limit less the utilisation: an account in credit adds to it, and one over its limit takes away from it. Net position is the current account balances plus Cash Credit headroom, the dashboard's headline figure."
          stats={[
            {
              label: 'Current account balance',
              value: formatInr(totals.currentBalance),
              hint: `${totals.currentCount} current account${totals.currentCount === 1 ? '' : 's'}`,
            },
            {
              label: 'CC utilised',
              value: formatInr(totals.ccDrawn),
              hint:
                totals.ccLimit > 0
                  ? `${totals.drawnPct.toFixed(1)}% of ${formatInr(totals.ccLimit, 0)} limit`
                  : `${totals.ccCount} Cash Credit account${totals.ccCount === 1 ? '' : 's'}`,
              tone: totals.drawnPct >= 90 ? 'text-rose-600' : totals.drawnPct >= 70 ? 'text-amber-600' : undefined,
            },
            {
              label: 'CC headroom',
              value: formatInr(totals.ccHeadroom),
              hint: totals.ccHeadroom < 0 ? 'More is drawn than the limits allow' : 'Limit less utilisation',
              tone: totals.ccHeadroom < 0 ? 'text-rose-600' : 'text-emerald-700',
            },
            {
              label: 'Net position',
              value: formatInr(totals.available),
              hint: `As of ${formatDay(new Date())}${loadedAt ? `, ${format(loadedAt, 'HH:mm')}` : ''}${includeInactive ? ', incl. inactive' : ''}`,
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
          title="Account-wise position"
          description="Cash Credit shows utilisation (drawn against the limit); current accounts show balance. The two are never added together."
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
                <Switch id="position-inactive" checked={includeInactive} onCheckedChange={setIncludeInactive} />
                <Label htmlFor="position-inactive" className="text-sm font-normal">
                  Include inactive
                </Label>
              </div>
            </FilterBar>
          }
          footer={
            rows.length > 0 ? (
              <div className="flex flex-wrap gap-x-5 gap-y-1 tabular-nums">
                <span>CA balance {formatInr(totals.currentBalance)}</span>
                <span>CC utilised {formatInr(totals.ccDrawn)}</span>
                <span>CC headroom {formatInr(totals.ccHeadroom)}</span>
                <span className="font-semibold text-foreground">Net position {formatInr(totals.available)}</span>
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
                  <Building2 className="h-8 w-8 opacity-30" />
                  No bank accounts found.
                </div>
              }
            />
          </div>
        </TableCard>
      </div>
    </>
  );
}
