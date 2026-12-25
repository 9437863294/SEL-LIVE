'use client';

/**
 * Payment Modes & Banks: how the money actually went out. Reads every payment recorded against any
 * obligation (a collection-group query on their `transactions`), by the day it was made, not the
 * day it was due, so it can be put beside a bank statement.
 *
 * A payment recorded by mistake and taken back is marked `reversed`. No money moved, so it is in no
 * total; it is counted, and can be listed on its own.
 */

import { Suspense, useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { AlertTriangle, ExternalLink, Landmark, WalletCards } from 'lucide-react';
import { FilterBar } from '@/components/shared/filter-bar';
import { StatusBadge } from '@/components/shared/status-badge';
import { TableCard } from '@/components/shared/table-card';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableEmpty, TableFooter, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { BANK_ACCOUNT_REQUIRED_MODES, currency, hasPaymentProof, maskAccount, type PaymentObligation } from '@/lib/recurring-payments';
import { formatDay } from '@/lib/recurring-payments-analytics';
import type { ExcelSheet } from '@/lib/report-excel';
import { ReportFrame } from './report-frame';
import { ReportLoading, ReportSummaryTable } from './report-ui';
import { Cut, NameLink, paymentHref, plural } from './reports/cells';
import { countColumn, dayColumn, excelDay, moneyColumn, textColumn } from './reports/excel';
import { ALL, OptionSelect, optionsOf } from './reports/filters';
import { usePaged } from './reports/paged';
import { inRange } from './reports/period';
import { PeriodFilter, useReportPeriod } from './reports/period-filter';
import { usePaymentsMade, type PaymentMade } from './reports/use-report-data';
import { RP_PIN_START, RP_PIN_START_HEAD, RpFilterField, RpFindings, RpMoreFilters, RpStatStrip, type RpFinding } from './rp-ui';
import { useObligations, useToday } from './use-rp-data';

const NO_ACCOUNT = 'none';
const NO_ACCOUNT_LABEL = 'No account recorded';

type Check = 'all' | 'missing' | 'repeated' | 'no-account' | 'no-proof' | 'reversed';
const CHECKS: Array<{ value: Check; label: string }> = [
  { value: 'missing', label: 'No reference' },
  { value: 'repeated', label: 'Repeated reference' },
  { value: 'no-account', label: 'No bank account' },
  { value: 'no-proof', label: 'No proof of payment' },
  { value: 'reversed', label: 'Reversed payments' },
];

const NOT_A_REFERENCE = /^(n\.?\/?a\.?|nil|none|null|-+|\.+|0+)$/i;

/** What identifies the payment at the bank: the cheque's number for a cheque, else the UTR. */
const referenceOf = (item: PaymentMade) => {
  const value = String((item.mode === 'Cheque' ? item.chequeNumber || item.transactionReference : item.transactionReference || item.chequeNumber) || '').trim();
  return NOT_A_REFERENCE.test(value) ? '' : value;
};
/** Two entries of one reference often differ only in spacing or case. */
const sameReference = (reference: string) => reference.replace(/\s+/g, '').toUpperCase();
/** Cash has no reference, and a card or "other" payment may not. */
const needsReference = (item: PaymentMade) => item.mode === 'Cheque' || BANK_ACCOUNT_REQUIRED_MODES.includes(item.mode);
const needsAccount = (item: PaymentMade) => BANK_ACCOUNT_REQUIRED_MODES.includes(item.mode);
const personKey = (item: PaymentMade) => item.paidBy || item.paidByName || '';

interface Row {
  item: PaymentMade;
  payment?: PaymentObligation;
  reference: string;
  missing: boolean;
  repeated: boolean;
  noAccount: boolean;
  proof: 'file' | 'payment' | 'none';
}

function groupPaid(rows: Row[], keyOf: (row: Row) => string, nameOf: (key: string) => string) {
  const groups = new Map<string, { id: string; name: string; count: number; amount: number }>();
  for (const row of rows) {
    const id = keyOf(row);
    const group = groups.get(id) ?? { id, name: nameOf(id), count: 0, amount: 0 };
    group.count += 1;
    group.amount += Number(row.item.amount || 0);
    groups.set(id, group);
  }
  return [...groups.values()].sort((a, b) => b.amount - a.amount);
}

function PaymentModesView() {
  const router = useRouter();
  const params = useSearchParams();
  const obligations = useObligations();
  const made = usePaymentsMade();
  const { today } = useToday();
  const period = useReportPeriod(today, params);
  const [search, setSearch] = useState('');
  const [mode, setMode] = useState(ALL);
  const [account, setAccount] = useState(ALL);
  const [paidBy, setPaidBy] = useState(ALL);
  const [check, setCheck] = useState<Check>(() => {
    const asked = params?.get('check');
    return CHECKS.find((item) => item.value === asked)?.value ?? 'all';
  });
  const { range } = period;
  const paymentDates = useMemo(() => made.rows.map((item) => item.paymentDate), [made.rows]);

  const every = useMemo<Row[]>(() => {
    const byId = new Map(obligations.all.map((payment) => [payment.id, payment]));
    // Counted over everything, not the period: the same UTR used last month is the one to catch.
    const uses = new Map<string, number>();
    for (const item of made.rows) {
      const reference = referenceOf(item);
      if (item.reversed !== true && reference) uses.set(sameReference(reference), (uses.get(sameReference(reference)) ?? 0) + 1);
    }
    return made.rows
      .map((item) => {
        const payment = byId.get(item.paymentId);
        const reference = referenceOf(item);
        const live = item.reversed !== true;
        return {
          item, payment, reference,
          missing: live && !reference && needsReference(item),
          repeated: live && Boolean(reference) && (uses.get(sameReference(reference)) ?? 0) > 1,
          noAccount: live && !item.bankAccount && needsAccount(item),
          proof: item.receiptUrl ? ('file' as const) : payment && hasPaymentProof(payment) ? ('payment' as const) : ('none' as const),
        };
      })
      .sort((a, b) => (b.item.paymentDate || '').localeCompare(a.item.paymentDate || ''));
  }, [made.rows, obligations.all]);

  const people = useMemo(() => {
    const names = new Map(every.filter((row) => personKey(row.item)).map((row) => [personKey(row.item), row.item.paidByName || 'Unknown person']));
    return [...names].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label));
  }, [every]);
  const accounts = useMemo(() => {
    const known = optionsOf(every.map((row) => row.item.bankAccount));
    const masked = known.map((option) => maskAccount(option.value));
    return [
      // Two accounts can end in the same four digits; numbering them keeps the choices apart.
      ...known.map((option, index) => {
        const twin = masked.filter((value) => value === masked[index]).length > 1;
        return { value: option.value, label: twin ? `${masked[index]} (${masked.slice(0, index + 1).filter((value) => value === masked[index]).length})` : masked[index] };
      }),
      { value: NO_ACCOUNT, label: NO_ACCOUNT_LABEL },
    ];
  }, [every]);
  const accountLabel = useMemo(() => new Map(accounts.map((option) => [option.value, option.label])), [accounts]);
  const accountOf = (row: Row) => row.item.bankAccount?.trim() || NO_ACCOUNT;

  const needle = search.trim().toLowerCase();
  const filtered = every.filter((row) =>
    inRange(row.item.paymentDate, range) &&
    (mode === ALL || (row.item.mode || 'Other') === mode) &&
    (account === ALL || accountOf(row) === account) &&
    (paidBy === ALL || personKey(row.item) === paidBy) &&
    (!needle || `${row.payment?.title ?? ''} ${row.payment?.vendorName ?? ''} ${row.reference}`.toLowerCase().includes(needle)));
  const live = filtered.filter((row) => row.item.reversed !== true);
  const reversed = filtered.filter((row) => row.item.reversed === true);
  // The figures cover every payment made for these filters; the check below narrows only the list.
  const listed =
    check === 'reversed' ? reversed
      : check === 'missing' ? live.filter((row) => row.missing)
        : check === 'repeated' ? live.filter((row) => row.repeated).sort((a, b) => sameReference(a.reference).localeCompare(sameReference(b.reference)))
          : check === 'no-account' ? live.filter((row) => row.noAccount)
            : check === 'no-proof' ? live.filter((row) => row.proof === 'none')
              : live;

  const sum = (rows: Row[], amountOf: (item: PaymentMade) => number | undefined) => rows.reduce((total, row) => total + Number(amountOf(row.item) || 0), 0);
  const paid = sum(live, (item) => item.amount);
  const deductions = sum(live, (item) => Number(item.deductionAmount || 0) + Number(item.adjustmentAmount || 0));
  const missing = live.filter((row) => row.missing);
  const repeated = live.filter((row) => row.repeated);
  const noAccount = live.filter((row) => row.noAccount);
  const byMode = groupPaid(live, (row) => row.item.mode || 'Other', (key) => key);
  const byAccount = groupPaid(live, accountOf, (key) => accountLabel.get(key) ?? maskAccount(key));

  /** Payments whose "paid" figure is not the sum of the payments recorded on them, over all time. */
  const mismatched = useMemo(() => {
    if (made.loading || made.error || obligations.loading || obligations.error) return [];
    const recorded = new Map<string, number>();
    for (const item of made.rows) if (item.reversed !== true) recorded.set(item.paymentId, (recorded.get(item.paymentId) ?? 0) + Number(item.amount || 0));
    return obligations.rows
      .map((payment) => ({ payment, shown: Number(payment.paidAmount || 0), recorded: recorded.get(payment.id) ?? 0 }))
      .filter((row) => Math.abs(row.shown - row.recorded) >= 1)
      .sort((a, b) => Math.abs(b.shown - b.recorded) - Math.abs(a.shown - a.recorded));
  }, [made, obligations.loading, obligations.error, obligations.rows]);

  const show = (value: Check) => (
    <Button type="button" variant="outline" size="sm" className="ml-auto h-7 shrink-0 print:hidden" onClick={() => setCheck(value)}>
      Show {value === 'reversed' ? 'them' : 'these'}
    </Button>
  );
  const findings: RpFinding[] = [
    ...(repeated.length ? [{ key: 'repeated', tone: 'danger' as const, title: `${plural(repeated.length, 'payment')} with a repeated reference`, detail: 'The same reference is on another payment. One transfer can cover two bills; otherwise it is a double entry', action: show('repeated') }] : []),
    ...(missing.length ? [{ key: 'missing', tone: 'warning' as const, title: `${plural(missing.length, 'payment')} with no reference`, detail: `${currency(sum(missing, (item) => item.amount))} by bank or cheque that cannot be matched to a statement`, action: show('missing') }] : []),
    ...(noAccount.length ? [{ key: 'no-account', tone: 'warning' as const, title: `${plural(noAccount.length, 'bank payment')} with no account`, detail: 'The account the money left from is not recorded', action: show('no-account') }] : []),
    ...(reversed.length ? [{ key: 'reversed', tone: 'info' as const, title: `${plural(reversed.length, 'reversed payment')} left out`, detail: `${currency(sum(reversed, (item) => item.amount))} recorded by mistake and taken back`, action: show('reversed') }] : []),
  ];

  const resetKey = `${range.from}|${range.to}|${mode}|${account}|${paidBy}|${check}|${needle}`;
  const { visible, pager } = usePaged(listed, resetKey);

  const transactionColumns = [
    dayColumn('Paid on', 'paidOn'), textColumn('Payment', 'title', 34), textColumn('Vendor', 'vendor', 26), textColumn('Category', 'category', 22), textColumn('Mode', 'mode', 14),
    textColumn('Bank account', 'account', 18), textColumn('Reference', 'reference', 24), moneyColumn('Amount', 'amount'), moneyColumn('TDS', 'tds', 12), moneyColumn('GST', 'gst', 12),
    moneyColumn('Deduction', 'deduction', 12), moneyColumn('Adjustment', 'adjustment', 12), textColumn('Recorded by', 'paidBy', 22), textColumn('Proof', 'proof', 16), textColumn('Check', 'check', 22), textColumn('Remarks', 'remarks', 30),
  ];
  const toSheetRow = (row: Row) => ({
    paidOn: excelDay(row.item.paymentDate), title: row.payment?.title || 'Payment not found', vendor: row.payment?.vendorName || '', category: row.payment?.category || '',
    mode: row.item.mode, account: maskAccount(row.item.bankAccount), reference: row.reference, amount: Number(row.item.amount || 0), tds: Number(row.item.tdsAmount || 0),
    gst: Number(row.item.gstAmount || 0), deduction: Number(row.item.deductionAmount || 0), adjustment: Number(row.item.adjustmentAmount || 0), paidBy: row.item.paidByName || '',
    proof: row.proof === 'file' ? 'Attached' : row.proof === 'payment' ? 'On the payment' : 'None',
    check: [row.missing && 'No reference', row.repeated && 'Repeated reference', row.noAccount && 'No bank account'].filter(Boolean).join(', '), remarks: row.item.remarks || '',
  });
  const groupColumns = (header: string) => [textColumn(header, 'name', 24), countColumn('Payments', 'count'), moneyColumn('Amount', 'amount')];
  const sheets = (): ExcelSheet[] => [
    { name: 'Payments made', columns: transactionColumns, rows: (check === 'reversed' ? live : listed).map(toSheetRow) },
    { name: 'By mode', columns: groupColumns('Mode'), rows: byMode },
    { name: 'By bank account', columns: groupColumns('Bank account'), rows: byAccount },
    ...(reversed.length ? [{ name: 'Reversed', columns: transactionColumns, rows: reversed.map(toSheetRow) }] : []),
    ...(mismatched.length ? [{
      name: 'Paid does not match',
      columns: [textColumn('Payment', 'title', 34), textColumn('Vendor', 'vendor', 26), moneyColumn('Shown as paid', 'shown'), moneyColumn('Payments recorded', 'recorded', 18), moneyColumn('Difference', 'difference')],
      rows: mismatched.map((row) => ({ title: row.payment.title, vendor: row.payment.vendorName, shown: row.shown, recorded: row.recorded, difference: row.shown - row.recorded })),
    }] : []),
  ];

  const moreCount = Number(paidBy !== ALL) + Number(check !== 'all');
  return (
    <ReportFrame id="payment-modes" loading={made.loading || obligations.loading} error={made.error || obligations.error} sheets={made.error || obligations.error ? undefined : sheets} period={`Paid in ${range.label}`}>
      <FilterBar
        className="print:hidden"
        search={{ value: search, onChange: setSearch, placeholder: 'Payment, vendor, reference…', className: 'sm:w-56' }}
        activeCount={moreCount + Number(period.changed) + Number(mode !== ALL) + Number(account !== ALL)}
        onClear={() => {
          period.reset();
          setSearch('');
          setMode(ALL);
          setAccount(ALL);
          setPaidBy(ALL);
          setCheck('all');
        }}
      >
        <PeriodFilter value={period.period} onChange={period.setPeriod} dates={paymentDates} today={today} />
        <OptionSelect label="Bank account" value={account} onChange={setAccount} options={accounts} allLabel="All accounts" />
        <RpMoreFilters activeCount={moreCount + Number(mode !== ALL)}>
          <RpFilterField label="Mode" htmlFor="payment-modes-mode">
            <OptionSelect id="payment-modes-mode" label="Mode" value={mode} onChange={setMode} options={optionsOf(every.map((row) => row.item.mode || 'Other'))} allLabel="All modes" />
          </RpFilterField>
          <RpFilterField label="Recorded by" htmlFor="payment-modes-person">
            <OptionSelect id="payment-modes-person" label="Recorded by" value={paidBy} onChange={setPaidBy} options={people} allLabel="Everybody" />
          </RpFilterField>
          <RpFilterField label="Show only" htmlFor="payment-modes-check">
            <OptionSelect id="payment-modes-check" label="Show only" value={check} onChange={(value) => setCheck(value as Check)} options={CHECKS} allLabel="Every payment" />
          </RpFilterField>
        </RpMoreFilters>
      </FilterBar>

      <RpStatStrip
        label="Payments made"
        figures={[
          { label: 'Paid', value: currency(paid), note: plural(live.length, 'payment'), accent: '#2a78d6', info: 'Money sent, by the date it was paid. Reversed payments are not in it.' },
          { label: 'TDS withheld', value: currency(sum(live, (item) => item.tdsAmount)), accent: '#1baf7a', info: 'Tax held back from the vendor, on top of what was paid.' },
          { label: 'GST', value: currency(sum(live, (item) => item.gstAmount)), accent: '#64748b', info: 'GST entered with these payments. It is part of the amounts paid, not extra.' },
          { label: 'Other deductions', value: currency(deductions), accent: '#94a3b8', info: 'Deductions and adjustments recorded with the payments.' },
          { label: 'To check', value: String(new Set([...missing, ...repeated, ...noAccount]).size), note: 'reference or account', accent: '#e11d48', alert: missing.length + repeated.length + noAccount.length > 0, info: 'Payments by bank or cheque with no reference, a reference used twice, or no bank account.' },
        ]}
      />

      {findings.length > 0 && <RpFindings findings={findings} empty="Nothing stands out." />}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <ReportSummaryTable title="By mode" icon={WalletCards} rows={byMode} nameHeader="Mode" />
        <ReportSummaryTable title="By bank account" icon={Landmark} rows={byAccount} nameHeader="Account" description="Account numbers are masked. Cash and card payments usually have no account." />
      </div>

      <TableCard
        title={check === 'all' ? 'Payments made' : CHECKS.find((item) => item.value === check)?.label}
        count={listed.length}
        noun="payment"
        actions={check !== 'all' ? <Button type="button" variant="outline" size="sm" onClick={() => setCheck('all')}>Show every payment</Button> : undefined}
        footer={pager}
      >
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className={RP_PIN_START_HEAD}>Payment</TableHead>
              <TableHead>Paid on</TableHead>
              <TableHead>Vendor</TableHead>
              <TableHead>Mode</TableHead>
              <TableHead>Account</TableHead>
              <TableHead>Reference</TableHead>
              <TableHead className="text-right">Amount</TableHead>
              <TableHead>Proof</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {visible.map((row) => (
              <TableRow key={`${row.item.paymentId}/${row.item.id}`} className={row.payment ? 'cursor-pointer' : undefined} onClick={row.payment ? () => router.push(paymentHref(row.item.paymentId)) : undefined}>
                <TableCell className={RP_PIN_START}>
                  {row.payment ? <NameLink href={paymentHref(row.item.paymentId)} name={row.payment.title} /> : <span className="text-muted-foreground">Payment not found</span>}
                </TableCell>
                <TableCell className="whitespace-nowrap">{formatDay(row.item.paymentDate)}</TableCell>
                <TableCell><Cut text={row.payment?.vendorName} /></TableCell>
                <TableCell className="whitespace-nowrap">{row.item.mode || '—'}</TableCell>
                <TableCell className="whitespace-nowrap">{row.noAccount ? <StatusBadge tone="warning">Missing</StatusBadge> : maskAccount(row.item.bankAccount) || '—'}</TableCell>
                <TableCell>
                  {row.missing ? (
                    <StatusBadge tone="warning">Missing</StatusBadge>
                  ) : row.repeated ? (
                    <span className="flex items-center gap-1 text-rose-700">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-label="Also on another payment" />
                      <Cut text={row.reference} />
                    </span>
                  ) : (
                    <Cut text={row.reference} />
                  )}
                </TableCell>
                <TableCell className="whitespace-nowrap text-right font-medium">{currency(row.item.amount)}</TableCell>
                <TableCell className="whitespace-nowrap">
                  {row.proof === 'file' ? (
                    <a href={row.item.receiptUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline" onClick={(event) => event.stopPropagation()}>
                      Open
                      <ExternalLink className="h-3 w-3" aria-hidden="true" />
                      <span className="sr-only">proof of {row.payment?.title ?? 'payment'} in a new tab</span>
                    </a>
                  ) : row.proof === 'payment' ? (
                    <span title="Attached to the payment, not to this instalment">On payment</span>
                  ) : (
                    <span className="text-muted-foreground">None</span>
                  )}
                </TableCell>
              </TableRow>
            ))}
            {!listed.length && <TableEmpty colSpan={8}>No payments were made for these filters.</TableEmpty>}
          </TableBody>
          {listed.length > 1 && (
            <TableFooter>
              <TableRow>
                <TableCell>Total</TableCell>
                <TableCell colSpan={5} />
                <TableCell className="text-right">{currency(sum(listed, (item) => item.amount))}</TableCell>
                <TableCell />
              </TableRow>
            </TableFooter>
          )}
        </Table>
      </TableCard>

      {mismatched.length > 0 && (
        <TableCard
          title="Paid amounts that do not match"
          count={mismatched.length}
          noun="payment"
          descriptionAs="info"
          description="The amount shown as paid is not the sum of the payments recorded against it. Checked over all time, whatever the filters above."
        >
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className={RP_PIN_START_HEAD}>Payment</TableHead>
                <TableHead>Vendor</TableHead>
                <TableHead>Due</TableHead>
                <TableHead className="text-right">Shown as paid</TableHead>
                <TableHead className="text-right">Payments recorded</TableHead>
                <TableHead className="text-right">Difference</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {mismatched.map((row) => (
                <TableRow key={row.payment.id} className="cursor-pointer" onClick={() => router.push(paymentHref(row.payment.id))}>
                  <TableCell className={RP_PIN_START}><NameLink href={paymentHref(row.payment.id)} name={row.payment.title} /></TableCell>
                  <TableCell><Cut text={row.payment.vendorName} /></TableCell>
                  <TableCell className="whitespace-nowrap">{formatDay(row.payment.dueDate)}</TableCell>
                  <TableCell className="text-right">{currency(row.shown)}</TableCell>
                  <TableCell className="text-right">{currency(row.recorded)}</TableCell>
                  <TableCell className="text-right font-medium">{currency(row.shown - row.recorded)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableCard>
      )}
    </ReportFrame>
  );
}

/** Next needs the boundary around a component that reads the query string, or the build fails. */
export default function PaymentModeReport() {
  return (
    <Suspense fallback={<ReportLoading />}>
      <PaymentModesView />
    </Suspense>
  );
}
