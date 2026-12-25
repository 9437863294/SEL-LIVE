'use client';

/**
 * The vendor's statement of account for a period: what it billed, what was paid, and the running
 * balance, on the company letterhead when printed. How each line is counted is in `vendor-statement.ts`.
 */

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { collection, getDocs } from 'firebase/firestore';
import { FileSpreadsheet, Loader2, Printer, ScrollText } from 'lucide-react';
import { CompanyFooterLine, CompanyLetterhead, PrintedOnLine } from '@/components/shared/company-letterhead';
import { TableCard } from '@/components/shared/table-card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableEmpty, TableFooter, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useToast } from '@/hooks/use-toast';
import { db } from '@/lib/firebase';
import { RP_COLLECTIONS, currency, type PaymentObligation } from '@/lib/recurring-payments';
import { financialYearOf, financialYearRange, financialYearsOf, formatDay } from '@/lib/recurring-payments-analytics';
import { exportWorkbook } from '@/lib/report-excel';
import { ReportErrorBanner } from '../report-ui';
import { RpStatStrip, useRpSeries } from '../rp-ui';
import type { ObligationRow } from '../use-rp-data';
import { buildVendorStatement, paymentsNeedingInstalments, type StatementTransaction } from './vendor-statement';
import type { RecurringVendor } from './vendor-rules';

const OTHER_DATES = 'other';

/** To the paisa: a ledger rounded to rupees stops adding up. A minus is an advance. */
const exact = (value: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2 }).format(value || 0);
const orDash = (value: number) => (value ? exact(value) : '—');

/** Names one version of a payment's instalments, so an edited payment is read again. */
const versionOf = (payment: PaymentObligation) => [payment.id, payment.settledAmount ?? payment.paidAmount ?? 0, payment.paymentDate ?? '', payment.updatedAt?.seconds ?? 0].join('|');

/** The instalments of the given payments, each payment's read once. */
function useInstalments(payments: PaymentObligation[]) {
  const [read, setRead] = useState<ReadonlyMap<string, StatementTransaction[]>>(new Map());
  const [failure, setFailure] = useState('');
  const [attempt, setAttempt] = useState(0);
  const missing = JSON.stringify(payments.filter((payment) => !read.has(versionOf(payment))).map((payment) => [versionOf(payment), payment.id]));
  useEffect(() => {
    const wanted = JSON.parse(missing) as Array<[string, string]>;
    if (!wanted.length) return;
    let live = true;
    Promise.all(
      wanted.map(async ([version, id]) => {
        const snapshot = await getDocs(collection(db, RP_COLLECTIONS.payments, id, RP_COLLECTIONS.transactions));
        return [version, snapshot.docs.map((item) => ({ id: item.id, ...item.data() }) as StatementTransaction)] as const;
      }),
    )
      .then((entries) => { if (live) setRead((current) => new Map([...current, ...entries])); })
      .catch(() => { if (live) setFailure(missing); });
    return () => { live = false; };
  }, [missing, attempt]);
  const pending = missing !== '[]';
  const failed = pending && failure === missing;
  return {
    byPayment: new Map(payments.flatMap((payment) => (read.has(versionOf(payment)) ? [[payment.id, read.get(versionOf(payment))!] as const] : []))),
    loading: pending && !failed,
    failed,
    retry: () => { setFailure(''); setAttempt((count) => count + 1); },
  };
}

export function VendorStatementTab({ vendor, payments, today }: { vendor: RecurringVendor; payments: ObligationRow[]; today: string }) {
  const { toast } = useToast();
  const series = useRpSeries();
  const thisYear = financialYearOf(today);
  const [choice, setChoice] = useState(thisYear);
  const [dates, setDates] = useState(() => ({ from: financialYearRange(thisYear).from, to: today }));
  const [exporting, setExporting] = useState(false);
  const isValid = Boolean(dates.from && dates.to && dates.from <= dates.to);

  const needed = isValid ? paymentsNeedingInstalments(payments, dates.from) : [];
  const instalments = useInstalments(needed);
  const statement = buildVendorStatement(payments, instalments.byPayment, isValid ? dates : { from: '9999-12-31', to: '9999-12-31' });
  const { opening, closing, lines, totals, unbilled } = statement;
  const isReady = isValid && !instalments.loading && !instalments.failed;
  const hasDeductions = lines.some((line) => line.deductions !== 0);
  const hasAdvance = opening < 0 || closing < 0 || lines.some((line) => line.balance < 0);
  const period = isValid ? `${formatDay(dates.from)} to ${formatDay(dates.to)}` : '';
  const columnCount = hasDeductions ? 8 : 7;

  function chooseYear(value: string) {
    setChoice(value);
    if (value === OTHER_DATES) return;
    const range = financialYearRange(value);
    // The year in progress runs to today: nothing after it has happened.
    setDates({ from: range.from, to: value === thisYear ? today : range.to });
  }
  const setDate = (key: 'from' | 'to', value: string) => { setChoice(OTHER_DATES); setDates((current) => ({ ...current, [key]: value })); };

  async function exportExcel() {
    setExporting(true);
    try {
      const blank = { date: '', particulars: '', reference: '', billed: '', paid: '', tds: '', deductions: '', balance: '' };
      await exportWorkbook(`vendor-statement-${dates.from}-to-${dates.to}.xlsx`, [{
        name: 'Statement',
        columns: [
          { header: 'Date', key: 'date', width: 14 }, { header: 'Particulars', key: 'particulars', width: 58 }, { header: 'Reference', key: 'reference', width: 22 },
          ...(['billed', 'paid', 'tds', 'deductions', 'balance'] as const).map((key) => ({ header: { billed: 'Billed', paid: 'Paid', tds: 'TDS', deductions: 'Other deductions', balance: 'Balance' }[key], key, width: 16, numFmt: '#,##0.00' })),
        ],
        rows: [
          { ...blank, date: dates.from, particulars: 'Opening balance', balance: opening },
          ...lines.map((line) => ({ date: line.date, particulars: line.particulars, reference: line.reference, billed: line.billed || '', paid: line.paid || '', tds: line.tds || '', deductions: line.deductions || '', balance: line.balance })),
          { ...blank, date: dates.to, particulars: 'Closing balance', ...totals, balance: closing },
          blank,
          { ...blank, particulars: `Vendor: ${vendor.name}` },
          { ...blank, particulars: `Period: ${period}` },
          ...(unbilled.count ? [{ ...blank, particulars: `Not billed yet and not in the balance: ${unbilled.count}, expected ${currency(unbilled.amount)}` }] : []),
        ],
      }]);
    } catch {
      toast({ title: 'The Excel file could not be made', variant: 'destructive' });
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className="rp-print-document space-y-4 print:[&_button]:hidden">
      <div className="hidden print:block">
        <CompanyLetterhead
          title="Vendor statement"
          subtitle={vendor.name}
          meta={[
            { label: 'Period', value: period },
            { label: 'Vendor code', value: vendor.code || '—' },
            { label: 'GSTIN', value: vendor.gstin || '—' },
            { label: 'PAN', value: vendor.pan || '—' },
          ]}
        />
      </div>
      {isReady && (
        <RpStatStrip
          className="print:hidden"
          label="Statement figures"
          figures={[
            { label: 'Opening balance', value: currency(opening), note: formatDay(dates.from), accent: series.muted },
            { label: 'Billed', value: currency(totals.billed), accent: series.orange },
            { label: 'Paid', value: currency(totals.paid), accent: series.blue },
            { label: 'TDS and deductions', value: currency(totals.tds + totals.deductions), accent: series.aqua },
            { label: 'Closing balance', value: currency(closing), note: formatDay(dates.to), accent: series.muted },
          ]}
        />
      )}
      {instalments.failed && (
        <div className="flex flex-wrap items-center gap-2 print:hidden">
          <div className="min-w-0 flex-1"><ReportErrorBanner message="The payments made to this vendor could not be read, so the statement is not shown." /></div>
          <Button type="button" variant="outline" onClick={instalments.retry}>Try again</Button>
        </div>
      )}
      <TableCard
        title={period || 'Statement'}
        icon={ScrollText}
        description="Bills on their bill date, and each payment on the day it was made. A payment still waiting for its bill is not a debt yet and is left out. Reversed transactions are left out."
        descriptionAs="info"
        scroll="natural"
        toolbar={
          <div className="flex flex-wrap items-end gap-2.5">
            <div className="w-full space-y-1 sm:w-40">
              <Label htmlFor="statement-year" className="text-xs">Period</Label>
              <Select value={choice} onValueChange={chooseYear}>
                <SelectTrigger id="statement-year"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {financialYearsOf(payments, today).map((year) => <SelectItem key={year} value={year}>FY {year}</SelectItem>)}
                  <SelectItem value={OTHER_DATES}>Other dates</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="min-w-0 flex-1 space-y-1 sm:w-40 sm:flex-none">
              <Label htmlFor="statement-from" className="text-xs">From</Label>
              <Input id="statement-from" type="date" value={dates.from} max={dates.to || undefined} onChange={(event) => setDate('from', event.target.value)} />
            </div>
            <div className="min-w-0 flex-1 space-y-1 sm:w-40 sm:flex-none">
              <Label htmlFor="statement-to" className="text-xs">To</Label>
              <Input id="statement-to" type="date" value={dates.to} min={dates.from || undefined} onChange={(event) => setDate('to', event.target.value)} />
            </div>
            <div className="flex gap-2 sm:ml-auto">
              <Button type="button" variant="outline" onClick={exportExcel} disabled={!isReady || exporting}>
                {exporting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> : <FileSpreadsheet className="mr-2 h-4 w-4" aria-hidden="true" />}
                Excel
              </Button>
              <Button type="button" variant="outline" onClick={() => window.print()} disabled={!isReady}>
                <Printer className="mr-2 h-4 w-4" aria-hidden="true" />
                Print
              </Button>
            </div>
          </div>
        }
        footer={isReady && (unbilled.count > 0 || hasAdvance) ? (
          <div className="space-y-1 text-sm">
            {unbilled.count > 0 && <p>{unbilled.count} payment{unbilled.count === 1 ? '' : 's'} due in this period {unbilled.count === 1 ? 'has' : 'have'} no bill yet ({currency(unbilled.amount)} expected). Not in the balance.</p>}
            {hasAdvance && <p>A minus balance is an advance paid to the vendor.</p>}
          </div>
        ) : undefined}
      >
        {!isReady ? (
          <p className="flex min-h-40 items-center justify-center gap-2 px-4 text-sm text-muted-foreground">
            {!isValid ? 'Choose a From date that is not after the To date.' : instalments.failed ? 'Not available.' : <><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />Reading payments…</>}
          </p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Date</TableHead>
                <TableHead>Particulars</TableHead>
                <TableHead>Reference</TableHead>
                <TableHead className="text-right">Billed</TableHead>
                <TableHead className="text-right">Paid</TableHead>
                <TableHead className="text-right">TDS</TableHead>
                {hasDeductions && <TableHead className="text-right">Other deductions</TableHead>}
                <TableHead className="text-right">Balance</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              <TableRow className="font-medium">
                <TableCell className="whitespace-nowrap">{formatDay(dates.from)}</TableCell>
                <TableCell colSpan={columnCount - 2}>Opening balance</TableCell>
                <TableCell className="text-right">{exact(opening)}</TableCell>
              </TableRow>
              {lines.map((line) => (
                <TableRow key={line.id}>
                  <TableCell className="whitespace-nowrap">{formatDay(line.date)}</TableCell>
                  <TableCell>
                    <Link href={`/recurring-payments/payments/${line.paymentId}`} title={line.particulars} className="block max-w-[21rem] truncate hover:underline print:max-w-none print:whitespace-normal">{line.particulars}</Link>
                  </TableCell>
                  <TableCell><span className="block max-w-[9rem] truncate print:max-w-none print:whitespace-normal" title={line.reference}>{line.reference || '—'}</span></TableCell>
                  <TableCell className="text-right">{orDash(line.billed)}</TableCell>
                  <TableCell className="text-right">{orDash(line.paid)}</TableCell>
                  <TableCell className="text-right">{orDash(line.tds)}</TableCell>
                  {hasDeductions && <TableCell className="text-right">{orDash(line.deductions)}</TableCell>}
                  <TableCell className="text-right font-medium">{exact(line.balance)}</TableCell>
                </TableRow>
              ))}
              {!lines.length && <TableEmpty colSpan={columnCount}>No bills or payments in this period.</TableEmpty>}
            </TableBody>
            {/* On paper, once after the last line: a browser repeats a tfoot on every sheet. */}
            <TableFooter className="print:table-row-group">
              <TableRow>
                <TableCell className="whitespace-nowrap">{formatDay(dates.to)}</TableCell>
                <TableCell colSpan={2}>Closing balance</TableCell>
                <TableCell className="text-right">{exact(totals.billed)}</TableCell>
                <TableCell className="text-right">{exact(totals.paid)}</TableCell>
                <TableCell className="text-right">{exact(totals.tds)}</TableCell>
                {hasDeductions && <TableCell className="text-right">{exact(totals.deductions)}</TableCell>}
                <TableCell className="text-right">{exact(closing)}</TableCell>
              </TableRow>
            </TableFooter>
          </Table>
        )}
      </TableCard>
      <div className="hidden print:block">
        <PrintedOnLine />
        <CompanyFooterLine className="mt-2" />
      </div>
    </div>
  );
}
