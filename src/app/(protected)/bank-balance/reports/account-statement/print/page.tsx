'use client';

/**
 * The Account Statement on the company letterhead — opened from the statement with its account and
 * dates in the address (`?account=<id>&from=yyyy-MM-dd&to=yyyy-MM-dd`), and worked out by the same
 * `buildStatement`.
 *
 * A `/print` route: AppShell drops the app header and the Bank Balance shell renders the page alone.
 *
 * The sheet asks for A4 landscape, but the print dialog may override that, so the columns are shares
 * of the page and the type is small enough for portrait too.
 */

import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { ArrowLeft, Printer, RefreshCw } from 'lucide-react';
import { collection, doc, getDoc, getDocs, query, where } from 'firebase/firestore';

import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { BankAccessDenied, accountLabel } from '@/components/bank-balance/page-kit';
import { LetterheadPage, PrintedOnLine } from '@/components/shared/company-letterhead';
import { useAuthorization } from '@/hooks/useAuthorization';
import { useUiText } from '@/hooks/use-company-profile';
import { buildLedger, dayKey, formatDay, formatInr, isCashCredit, parseDay } from '@/lib/bank-balance-ledger';
import { buildStatement, projectedNote } from '@/lib/bank-balance-statement';
import { db } from '@/lib/firebase';
import type { BankAccount, BankExpense } from '@/lib/types';

const STATEMENT_HREF = '/bank-balance/reports/account-statement';

const PRINT_CSS = `
@media print {
  @page { size: A4 landscape; margin: 10mm; }
  html, body { background: #fff !important; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .as-sheet .as-lines thead { display: table-header-group; }
  .as-sheet .as-lines tr { break-inside: avoid; page-break-inside: avoid; }
}
`;

const CELL = 'border border-slate-400 px-1.5 py-1';
const amount = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

type Loaded = { account: BankAccount; transactions: BankExpense[] };
type LoadState = { status: 'loading' | 'missing' | 'error' } | ({ status: 'ready' } & Loaded);

function PrintSkeleton() {
  return (
    <div className="mx-auto max-w-[297mm] space-y-3 p-4">
      <Skeleton className="h-10 w-full" />
      <Skeleton className="h-[70vh] w-full" />
    </div>
  );
}

function StatementPrint() {
  const params = useSearchParams();
  const accountId = params.get('account') ?? '';
  const from = parseDay(params.get('from'));
  const to = parseDay(params.get('to'));
  const fromKey = from ? dayKey(from) : '';
  const toKey = to ? dayKey(to) : fromKey;

  const t = useUiText();
  const { can, isLoading: authLoading } = useAuthorization();
  const canView = !authLoading && can('View', 'Bank Balance.Reports');
  const [state, setState] = useState<LoadState>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const asked = Boolean(accountId && fromKey);

  useEffect(() => {
    if (!canView || !asked) return;
    let cancelled = false;
    Promise.all([
      getDoc(doc(db, 'bankAccounts', accountId)),
      // This account's entries alone: the whole ledger is not needed for one statement.
      getDocs(query(collection(db, 'bankExpenses'), where('accountId', '==', accountId))),
    ])
      .then(([accountSnap, txnSnap]) => {
        if (cancelled) return;
        setState(
          accountSnap.exists()
            ? {
                status: 'ready',
                account: { id: accountSnap.id, ...accountSnap.data() } as BankAccount,
                transactions: txnSnap.docs.map((d) => ({ id: d.id, ...d.data() }) as BankExpense),
              }
            : { status: 'missing' },
        );
      })
      .catch((error) => {
        console.error('Could not load the statement to print:', error);
        if (!cancelled) setState({ status: 'error' });
      });
    return () => {
      cancelled = true;
    };
  }, [canView, asked, accountId, attempt]);

  const retry = useCallback(() => {
    setState({ status: 'loading' });
    setAttempt((n) => n + 1);
  }, []);

  const statement = useMemo(() => {
    const start = parseDay(fromKey);
    const end = parseDay(toKey);
    if (state.status !== 'ready' || !start || !end) return null;
    return buildStatement(buildLedger(state.account, state.transactions), start, end < start ? start : end);
  }, [state, fromKey, toKey]);

  // The browser offers the document title as the PDF's file name.
  const title = state.status === 'ready' ? `Statement ${accountLabel(state.account)} ${fromKey} to ${toKey}` : null;
  useEffect(() => {
    if (!title) return;
    const previous = document.title;
    document.title = title;
    return () => {
      document.title = previous;
    };
  }, [title]);

  if (authLoading || (canView && asked && state.status === 'loading')) return <PrintSkeleton />;
  if (!canView) return <BankAccessDenied title="Account Statement" backHref={STATEMENT_HREF} backLabel="Back to the statement" what="this report" />;

  const backHref = asked ? `${STATEMENT_HREF}?account=${encodeURIComponent(accountId)}&from=${fromKey}&to=${toKey}` : STATEMENT_HREF;
  if (state.status !== 'ready' || !statement) {
    const failed = asked && state.status === 'error';
    return (
      <div className="mx-auto max-w-xl space-y-3 p-8 text-center" role={failed ? 'alert' : undefined}>
        <p className="text-lg font-semibold">{failed ? 'Could not load this statement' : asked ? 'Account not found' : 'Nothing to print'}</p>
        <p className="text-sm text-muted-foreground">
          {failed
            ? 'Check your connection and try again.'
            : asked
              ? 'This bank account does not exist or has been removed.'
              : 'Open the Account Statement, pick an account and dates, then choose Print.'}
        </p>
        <div className="flex flex-wrap justify-center gap-2">
          {failed && (
            <Button variant="outline" onClick={retry}>
              <RefreshCw className="mr-2 h-4 w-4" />
              Try again
            </Button>
          )}
          <Button asChild variant="outline">
            <Link href={backHref}>
              <ArrowLeft className="mr-2 h-4 w-4" />
              Back to the statement
            </Link>
          </Button>
        </div>
      </div>
    );
  }

  const { account } = state;
  const cc = isCashCredit(account);
  const figureLabel = cc ? 'Utilisation' : 'Balance';
  const figureWord = figureLabel.toLowerCase();
  const note = projectedNote(statement, figureWord);

  return (
    <>
      <style>{PRINT_CSS}</style>
      <div className="min-h-screen bg-muted/40 px-3 py-4 sm:px-6 print:min-h-0 print:bg-white print:p-0">
        <div className="mx-auto mb-3 flex max-w-[297mm] flex-wrap items-center justify-between gap-2 print:hidden">
          <Button asChild variant="ghost" size="sm">
            <Link href={backHref}>
              <ArrowLeft className="mr-1.5 h-4 w-4" />
              Back to the statement
            </Link>
          </Button>
          <Button size="sm" onClick={() => window.print()}>
            <Printer className="mr-2 h-4 w-4" />
            {t('print')}
          </Button>
        </div>

        <article className="as-sheet keep-light mx-auto max-w-[297mm] bg-white p-4 text-slate-900 shadow-sm ring-1 ring-slate-200 sm:p-8 print:max-w-none print:p-0 print:shadow-none print:ring-0">
          <LetterheadPage
            title="Account Statement"
            subtitle={`${formatDay(statement.from)} to ${formatDay(statement.to)}`}
            meta={[
              { label: 'Account', value: accountLabel(account) },
              { label: 'Bank', value: [account.bankName, account.branch].filter(Boolean).join(', ') || '—' },
              { label: 'Account No.', value: account.accountNumber || '—' },
              { label: 'IFSC', value: account.ifsc || '—' },
              { label: 'Type', value: account.accountType },
              { label: 'Entries', value: String(statement.rows.length) },
            ]}
          >
            {note && <p className="mt-2 border border-slate-400 px-2 py-1 text-[11px]">{note}</p>}
            <div className="mt-3 overflow-x-auto print:overflow-visible">
              <table className="as-lines w-full min-w-[900px] table-fixed border-collapse text-[9.5px] leading-snug print:min-w-0">
                <colgroup>
                  {['8%', '21%', '10.5%', '7%', '11.5%', '10%', '10.5%', '10.5%', '11%'].map((width, index) => (
                    <col key={index} style={{ width }} />
                  ))}
                </colgroup>
                <thead>
                  <tr className="bg-slate-100 text-left">
                    <th className={CELL}>Date</th>
                    <th className={CELL}>Description</th>
                    <th className={CELL}>Voucher No.</th>
                    <th className={CELL}>Instrument</th>
                    <th className={CELL}>Reception / Ref</th>
                    <th className={CELL}>UTR</th>
                    <th className={`${CELL} text-right`}>Debit (₹)</th>
                    <th className={`${CELL} text-right`}>Credit (₹)</th>
                    <th className={`${CELL} text-right`}>{figureLabel} (₹)</th>
                  </tr>
                </thead>
                <tbody>
                  <tr className="font-semibold">
                    <td className={`${CELL} whitespace-nowrap`}>{formatDay(statement.openingDay)}</td>
                    <td className={CELL} colSpan={7}>
                      Opening {figureWord}
                      {statement.startsAtOpening ? ' (account opening date)' : ''}
                    </td>
                    <td className={`${CELL} whitespace-nowrap text-right tabular-nums`}>{amount.format(statement.opening)}</td>
                  </tr>
                  {statement.rows.map((row) => (
                    <tr key={row.id} className="align-top">
                      <td className={`${CELL} whitespace-nowrap`}>{formatDay(row.date)}</td>
                      <td className={`${CELL} break-words`}>
                        {row.description || '—'}
                        {row.postDated ? ' (post-dated)' : ''}
                      </td>
                      <td className={`${CELL} break-words`}>{row.voucherNo || '—'}</td>
                      <td className={`${CELL} break-all`}>{row.instrumentNo || '—'}</td>
                      <td className={`${CELL} break-words`}>{row.requestRef || '—'}</td>
                      <td className={`${CELL} break-all`}>{row.utr || '—'}</td>
                      <td className={`${CELL} whitespace-nowrap text-right tabular-nums`}>{row.debit ? amount.format(row.debit) : ''}</td>
                      <td className={`${CELL} whitespace-nowrap text-right tabular-nums`}>{row.credit ? amount.format(row.credit) : ''}</td>
                      <td className={`${CELL} whitespace-nowrap text-right tabular-nums`}>{amount.format(row.figure)}</td>
                    </tr>
                  ))}
                  {statement.rows.length === 0 && (
                    <tr>
                      <td colSpan={9} className={`${CELL} py-3 text-center text-slate-500`}>
                        No transactions in this period.
                      </td>
                    </tr>
                  )}
                  {/* In the body, not a tfoot: a tfoot prints on every sheet, and the total belongs on the last. */}
                  <tr className="bg-slate-100 font-semibold">
                    <td className={CELL} colSpan={6}>
                      Total and {statement.runsPastToday ? 'projected ' : ''}closing {figureWord}
                    </td>
                    <td className={`${CELL} whitespace-nowrap text-right tabular-nums`}>{amount.format(statement.totals.debit)}</td>
                    <td className={`${CELL} whitespace-nowrap text-right tabular-nums`}>{amount.format(statement.totals.credit)}</td>
                    <td className={`${CELL} whitespace-nowrap text-right tabular-nums`}>{amount.format(statement.closing)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p className="mt-2 text-[10.5px]">
              Receipts {formatInr(statement.totals.receipts)}, payments {formatInr(statement.totals.payments)}, transfers in{' '}
              {formatInr(statement.totals.transfersIn)}, transfers out {formatInr(statement.totals.transfersOut)}.
              {cc ? ' Utilisation is what is drawn on the Cash Credit limit: a debit adds to it and a credit reduces it.' : ''}
            </p>
            <PrintedOnLine className="mt-1" />
          </LetterheadPage>
        </article>
      </div>
    </>
  );
}

export default function AccountStatementPrintPage() {
  return (
    <Suspense fallback={<PrintSkeleton />}>
      <StatementPrint />
    </Suspense>
  );
}
