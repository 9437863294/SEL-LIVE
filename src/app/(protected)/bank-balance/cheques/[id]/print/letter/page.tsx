'use client';

/**
 * The covering letter that goes to the bank with a voucher: which account to debit, by which
 * instrument, and the payees with the accounts to pay into. On the company letterhead, for a cheque
 * or DD that pays several payees and for a transfer handed over on paper. The same list downloads as
 * a payment sheet for a bank's bulk upload.
 *
 * The accounts are the ones kept on the voucher when it was issued, never looked up again: the
 * letter says what was approved. A payee whose account was not kept is named above the letter, so
 * it is not sent out incomplete by mistake.
 */

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { doc, getDoc } from 'firebase/firestore';
import { ArrowLeft, Download, Printer } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { LoadFailed, Message } from '@/components/bank-balance/account-picker';
import { BankAccessDenied } from '@/components/bank-balance/page-kit';
import { CompanyFooterLine, CompanyLetterhead } from '@/components/shared/company-letterhead';
import { useToast } from '@/hooks/use-toast';
import { useAuthorization } from '@/hooks/useAuthorization';
import { useCompanyProfile, useUiText } from '@/hooks/use-company-profile';
import { db } from '@/lib/firebase';
import { formatDay, formatInr } from '@/lib/bank-balance-ledger';
import { rupeesInWords } from '@/lib/bank-balance-transfer';
import { modeConfig, type BankPaymentVoucher } from '@/lib/bank-payments';
import { bankAndBranch } from '@/lib/bank-voucher';
import { exportWorkbook } from '@/lib/report-excel';
import { voucherHref } from '@/lib/requisition-progress';
import type { BankAccount } from '@/lib/types';

const PRINT_CSS = `
@media print {
  @page { size: A4 portrait; margin: 14mm; }
  html, body { background: #fff !important; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  aside { display: none !important; }
  div:has(> aside):has(> main) { display: block !important; padding: 0 !important; }
  .bl-sheet thead { display: table-header-group; }
  .bl-sheet tr, .bl-sheet .bl-keep { break-inside: avoid; page-break-inside: avoid; }
}
`;

const CELL = 'border border-slate-400 px-2 py-1.5';

export default function BankLetterPage() {
  const params = useParams<{ id: string }>();
  const id = String(params?.id ?? '');
  const t = useUiText();
  const { toast } = useToast();
  const { profile } = useCompanyProfile();
  const { can, isLoading: authLoading } = useAuthorization();
  const canView = !authLoading && can('View', 'Bank Balance.Expenses');

  const [voucher, setVoucher] = useState<BankPaymentVoucher | null>(null);
  const [account, setAccount] = useState<BankAccount | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'missing' | 'error'>('loading');

  /** Raised by "Try again", to read the voucher once more. */
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (authLoading || !canView || !id) return;
    let cancelled = false;
    const load = async () => {
      try {
        const snap = await getDoc(doc(db, 'bankPayments', id));
        const found = snap.exists() ? ({ id: snap.id, ...snap.data() } as BankPaymentVoucher) : null;
        const accountSnap = found?.accountId ? await getDoc(doc(db, 'bankAccounts', found.accountId)) : null;
        if (cancelled) return;
        setVoucher(found);
        setAccount(accountSnap?.exists() ? ({ id: accountSnap.id, ...accountSnap.data() } as BankAccount) : null);
        setState(found ? 'ready' : 'missing');
      } catch (error) {
        console.error('Error loading the voucher for its bank letter:', error);
        if (!cancelled) setState('error');
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [authLoading, canView, id, attempt]);

  // The browser offers the document title as the PDF's file name.
  useEffect(() => {
    if (!voucher) return;
    const previous = document.title;
    document.title = `Bank letter ${voucher.voucherNo}`;
    return () => {
      document.title = previous;
    };
  }, [voucher]);

  if (authLoading || (canView && id && state === 'loading')) {
    return (
      <div className="mx-auto max-w-[210mm] space-y-3 p-4">
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-[70vh] w-full" />
      </div>
    );
  }
  if (!canView) return <BankAccessDenied title="Bank letter" backHref="/bank-balance/cheques" backLabel="Back to register" what="payment vouchers" />;

  const closed = voucher?.status === 'Cancelled' || voucher?.status === 'Bounced';
  if (state !== 'ready' || !voucher || closed) {
    return (
      <div className="mx-auto max-w-xl space-y-3 p-8">
        {state === 'error' ? (
          <LoadFailed what="This voucher" onRetry={() => {
              setState('loading');
              setAttempt((n) => n + 1);
            }} />
        ) : (
          <p className="text-center text-sm text-muted-foreground">
            {voucher && closed
              ? `Voucher ${voucher.voucherNo} was ${voucher.status.toLowerCase()}, so there is no letter to send to the bank.`
              : 'This payment voucher does not exist or has been removed.'}
          </p>
        )}
        <div className="text-center">
          <Button asChild variant="outline">
            <Link href={voucher ? voucherHref(voucher.id) : '/bank-balance/cheques'}>
              <ArrowLeft className="mr-2 h-4 w-4" />
              Back to register
            </Link>
          </Button>
        </div>
      </div>
    );
  }

  const config = modeConfig(voucher.mode);
  const lines = voucher.lines || [];
  const total = Number(voucher.total) || 0;
  const missing = lines.filter((line) => !line.payTo?.accountNumber || !line.payTo?.ifscCode);
  const ourAccount = account?.accountNumber ? `account no. ${account.accountNumber}` : 'our account';
  const payees = `${lines.length === 1 ? 'the payee' : `the ${lines.length} payees`} listed below`;
  const amountText = `${formatInr(total)} (${rupeesInWords(total)})`;
  const instrument = voucher.instrumentNo ? `${config.instrumentLabel.replace(/ No\.$/, '')} no. ${voucher.instrumentNo}` : voucher.mode;

  /** The list as a workbook. Account numbers stay text, or Excel would drop their leading zeros. */
  const downloadSheet = async () => {
    try {
      await exportWorkbook(`Payment sheet ${voucher.voucherNo.replace(/\//g, '-')}.xlsx`, [
        {
          name: 'Payments',
          columns: [
            { header: 'Beneficiary name', key: 'name', width: 34 },
            { header: 'Account number', key: 'account', width: 24, numFmt: '@' },
            { header: 'IFSC', key: 'ifsc', width: 14 },
            { header: 'Bank and branch', key: 'bank', width: 32 },
            { header: 'Amount', key: 'amount', width: 16, numFmt: '#,##0.00' },
            { header: 'Mode', key: 'mode', width: 14 },
            { header: 'Reference', key: 'ref', width: 22 },
          ],
          rows: lines.map((line) => ({
            name: line.payTo?.accountHolderName || line.partyName,
            account: line.payTo?.accountNumber || '',
            ifsc: line.payTo?.ifscCode || '',
            bank: bankAndBranch(line.payTo),
            amount: Number(line.amount) || 0,
            mode: voucher.mode,
            ref: line.receptionNo || voucher.voucherNo,
          })),
        },
      ]);
    } catch (error) {
      console.error('Error building the payment sheet:', error);
      toast({ title: 'Download failed', description: 'The payment sheet could not be built.', variant: 'destructive' });
    }
  };

  return (
    <>
      <style>{PRINT_CSS}</style>
      <div className="min-h-screen bg-muted/40 px-3 py-4 sm:px-6 print:min-h-0 print:bg-white print:p-0">
        <div className="mx-auto mb-3 max-w-[210mm] print:hidden">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Button asChild variant="ghost" size="sm">
              <Link href={voucherHref(voucher.id)}>
                <ArrowLeft className="mr-1.5 h-4 w-4" />
                Back to register
              </Link>
            </Button>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" onClick={() => void downloadSheet()} disabled={lines.length === 0}>
                <Download className="mr-2 h-4 w-4" />
                Payment sheet (Excel)
              </Button>
              <Button size="sm" onClick={() => window.print()}>
                <Printer className="mr-2 h-4 w-4" />
                {t('print')}
              </Button>
            </div>
          </div>
          {missing.length > 0 && (
            <Message tone="warn">
              {missing.length === lines.length ? 'No payee on this voucher has' : `${missing.length} of ${lines.length} payees ${missing.length === 1 ? 'does not have' : 'do not have'}`} an account number and IFSC recorded
              {missing.length === lines.length ? '' : `: ${missing.map((line) => line.partyName).join(', ')}`}. Write them in before the letter goes to the bank.
            </Message>
          )}
        </div>

        <article className="bl-sheet keep-light mx-auto max-w-[210mm] bg-white p-5 text-[13px] leading-relaxed text-slate-900 shadow-sm ring-1 ring-slate-200 sm:p-10 print:max-w-none print:p-0 print:shadow-none print:ring-0">
          <CompanyLetterhead />

          <div className="mt-6 flex flex-wrap justify-between gap-2">
            <p>
              Ref: <span className="font-mono">{voucher.voucherNo}</span>
            </p>
            <p>Date: {formatDay(voucher.issueDate)}</p>
          </div>

          <address className="mt-5 not-italic">
            <span className="block">To</span>
            <span className="block">The Branch Manager</span>
            <span className="block font-semibold">{account?.bankName || '________________________'}</span>
            {account?.branch && <span className="block">{account.branch} Branch</span>}
          </address>

          <p className="mt-5 font-semibold">
            Subject: Payment of {formatInr(total)} from {ourAccount}
            {config.kind === 'transfer' ? ` by ${voucher.mode}` : ''}
          </p>

          <p className="mt-4">Dear Sir / Madam,</p>
          {config.kind === 'transfer' ? (
            <p className="mt-3">
              Please debit {ourAccount}, held in the name of {profile.legalName}, with {amountText} on {formatDay(voucher.instrumentDate)}, and pay {payees} by {voucher.mode}
              {voucher.instrumentNo ? ` (reference ${voucher.instrumentNo})` : ''}.
            </p>
          ) : (
            <p className="mt-3">
              We enclose {instrument} dated {formatDay(voucher.instrumentDate)} for {amountText}, drawn on {ourAccount} held in the name of {profile.legalName}. Please pay {payees} from it.
            </p>
          )}

          <div className="mt-4 overflow-x-auto print:overflow-visible">
            <table className="w-full min-w-[640px] border-collapse text-[11.5px] leading-snug print:min-w-0">
              <thead>
                <tr className="bg-slate-100 text-left">
                  <th className={`${CELL} font-semibold`}>#</th>
                  <th className={`${CELL} font-semibold`}>Name on the account</th>
                  <th className={`${CELL} font-semibold`}>Account number</th>
                  <th className={`${CELL} font-semibold`}>IFSC</th>
                  <th className={`${CELL} font-semibold`}>Bank and branch</th>
                  <th className={`${CELL} font-semibold`}>Our reference</th>
                  <th className={`${CELL} text-right font-semibold`}>Amount</th>
                </tr>
              </thead>
              <tbody>
                {lines.map((line, index) => (
                  <tr key={line.lineId || index} className="align-top">
                    <td className={CELL}>{index + 1}</td>
                    <td className={`${CELL} break-words font-medium`}>{line.payTo?.accountHolderName || line.partyName || '—'}</td>
                    <td className={`${CELL} break-all font-mono`}>{line.payTo?.accountNumber || ''}</td>
                    <td className={`${CELL} whitespace-nowrap font-mono`}>{line.payTo?.ifscCode || ''}</td>
                    <td className={`${CELL} break-words`}>{bankAndBranch(line.payTo)}</td>
                    <td className={`${CELL} break-words font-mono`}>{line.receptionNo || '—'}</td>
                    <td className={`${CELL} whitespace-nowrap text-right tabular-nums`}>{formatInr(line.amount)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="font-bold">
                  <td colSpan={6} className={`${CELL} text-right`}>
                    Total
                  </td>
                  <td className={`${CELL} whitespace-nowrap text-right tabular-nums`}>{formatInr(total)}</td>
                </tr>
              </tfoot>
            </table>
          </div>

          <div className="bl-keep">
            <p className="mt-4">Please confirm once the payments are made{config.utrPerLine ? ', with the UTR number of each' : ''}.</p>
            <p className="mt-6">Yours faithfully,</p>
            <p className="font-semibold">For {profile.legalName}</p>
            <div className="mt-16 grid max-w-md grid-cols-2 gap-x-10">
              {[1, 2].map((box) => (
                <div key={box} className="border-t border-slate-800 pt-1 font-medium">
                  Authorised signatory
                </div>
              ))}
            </div>
          </div>

          <CompanyFooterLine className="mt-10" />
        </article>
      </div>
    </>
  );
}
