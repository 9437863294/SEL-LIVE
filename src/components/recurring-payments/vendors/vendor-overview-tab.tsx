'use client';

/** A vendor at a glance: spend by month, the masters that bill from it, and its contact, tax and bank details. */

import { useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { AlertTriangle, BarChart3, Landmark, Phone, Receipt, Repeat2 } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { StatusBadge } from '@/components/shared/status-badge';
import { TableCard } from '@/components/shared/table-card';
import { chartChrome } from '@/components/ui/chart';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableEmpty, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { currency, isOpenObligation, maskAccount, obligationAmountOf, outstandingAmountOf, type RecurringPaymentMaster } from '@/lib/recurring-payments';
import { financialYearMonths, financialYearOf, financialYearsOf, isVoided, monthlyCommitment } from '@/lib/recurring-payments-analytics';
import { RpEmpty, RpLegend, RpPanel, RpTooltipBox, rpAxis, rpMoneyTick, useRpSeries } from '../rp-ui';
import type { RPFieldSetting } from '../use-field-control';
import type { ObligationRow } from '../use-rp-data';
import { RowLink } from './register-parts';
import type { RecurringVendor } from './vendor-rules';

interface MonthSpend {
  label: string;
  settled: number;
  owed: number;
  count: number;
}

function SpendTooltip({ active, payload, colors }: { active?: boolean; payload?: Array<{ payload: MonthSpend }>; colors: { settled: string; owed: string } }) {
  const month = payload?.[0]?.payload;
  if (!active || !month) return null;
  return (
    <RpTooltipBox
      title={month.label}
      rows={[
        { label: 'Settled', value: currency(month.settled), color: colors.settled },
        { label: 'Still owed', value: currency(month.owed), color: colors.owed },
        { label: 'Total', value: currency(month.settled + month.owed), strong: true },
        { label: 'Payments', value: String(month.count) },
      ]}
    />
  );
}

function SpendByMonth({ payments, today }: { payments: ObligationRow[]; today: string }) {
  const series = useRpSeries();
  const [year, setYear] = useState(() => financialYearOf(today));
  const years = financialYearsOf(payments, today);
  const counted = payments.filter((payment) => !isVoided(payment) && payment.dueDate && financialYearOf(payment.dueDate) === year);
  const months: MonthSpend[] = financialYearMonths(year).map((month) => {
    const due = counted.filter((payment) => payment.dueDate.startsWith(month.key));
    const owed = due.reduce((sum, payment) => sum + (isOpenObligation(payment) ? outstandingAmountOf(payment) : 0), 0);
    return { label: month.label, owed, settled: due.reduce((sum, payment) => sum + obligationAmountOf(payment), 0) - owed, count: due.length };
  });
  const total = months.reduce((sum, month) => sum + month.settled + month.owed, 0);
  const highest = months.reduce((top, month) => (month.settled + month.owed > top.settled + top.owed ? month : top), months[0]);
  const summary = total
    ? `${currency(total)} over ${counted.length} payment${counted.length === 1 ? '' : 's'} due in FY ${year}. Highest in ${highest.label}, ${currency(highest.settled + highest.owed)}.`
    : '';
  const colors = { settled: series.blue, owed: series.orange };
  return (
    <RpPanel
      title="Spend by month"
      icon={BarChart3}
      info="Payments by the month they are due: the bill once it is received, the expected amount before that. Settled includes TDS and deductions. Cancelled, waived and rejected payments are left out."
      aside={
        <Select value={year} onValueChange={setYear}>
          <SelectTrigger className="h-9 w-36" aria-label="Financial year of the chart"><SelectValue /></SelectTrigger>
          <SelectContent>{years.map((option) => <SelectItem key={option} value={option}>FY {option}</SelectItem>)}</SelectContent>
        </Select>
      }
    >
      {total ? (
        <>
          <div className="mb-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
            <p className="text-sm text-muted-foreground">{summary}</p>
            <RpLegend items={[{ label: 'Settled', color: colors.settled }, { label: 'Still owed', color: colors.owed }]} />
          </div>
          <div className="h-56" role="img" aria-label={`Spend by month. ${summary}`}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={months} margin={{ top: 6, right: 4, left: 0, bottom: 0 }}>
                <CartesianGrid vertical={false} stroke={chartChrome.grid} />
                <XAxis dataKey="label" {...rpAxis} />
                <YAxis {...rpAxis} width={62} tickFormatter={rpMoneyTick} />
                <Tooltip cursor={chartChrome.cursor} content={<SpendTooltip colors={colors} />} />
                <Bar dataKey="settled" name="Settled" stackId="spend" fill={colors.settled} stroke={chartChrome.surface} strokeWidth={1} maxBarSize={30} isAnimationActive={false} />
                <Bar dataKey="owed" name="Still owed" stackId="spend" fill={colors.owed} stroke={chartChrome.surface} strokeWidth={1} maxBarSize={30} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </>
      ) : (
        <RpEmpty>No payments due in FY {year}.</RpEmpty>
      )}
    </RpPanel>
  );
}

function VendorMasters({ masters }: { masters: RecurringPaymentMaster[] }) {
  const router = useRouter();
  const active = masters.filter((master) => master.status === 'Active');
  const monthly = active.reduce((sum, master) => sum + monthlyCommitment(master), 0);
  return (
    <TableCard
      title="Recurring masters"
      icon={Repeat2}
      count={masters.length}
      noun="master"
      scroll="natural"
      footer={active.length ? `About ${currency(monthly)} in an average month from ${active.length} active master${active.length === 1 ? '' : 's'}` : undefined}
    >
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Master</TableHead>
            <TableHead>Category</TableHead>
            <TableHead>Frequency</TableHead>
            <TableHead className="text-right">Expected amount</TableHead>
            <TableHead>Status</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {[...masters].sort((a, b) => Number(b.status === 'Active') - Number(a.status === 'Active') || a.title.localeCompare(b.title)).map((master) => (
            <TableRow key={master.id} className="cursor-pointer" onClick={() => router.push(`/recurring-payments/masters/${master.id}`)}>
              <TableCell><RowLink href={`/recurring-payments/masters/${master.id}`} title={master.title} className="block max-w-[14rem] truncate font-medium hover:underline">{master.title}</RowLink></TableCell>
              <TableCell><span className="block max-w-[10rem] truncate" title={master.category}>{master.category || '—'}</span></TableCell>
              <TableCell className="whitespace-nowrap">{master.frequency}</TableCell>
              <TableCell className="text-right">{currency(master.amount)}</TableCell>
              <TableCell><StatusBadge status={master.status} /></TableCell>
            </TableRow>
          ))}
          {!masters.length && <TableEmpty colSpan={5}>No recurring master bills from this vendor.</TableEmpty>}
        </TableBody>
      </Table>
    </TableCard>
  );
}

function Details({ title, icon, rows }: { title: string; icon: typeof Phone; rows: Array<{ setting: RPFieldSetting; value: ReactNode }> }) {
  const shown = rows.filter((row) => row.setting.visible);
  if (!shown.length) return null;
  return (
    <RpPanel title={title} icon={icon}>
      <dl className="space-y-2 text-sm">
        {shown.map((row) => (
          <div key={row.setting.label} className="grid grid-cols-[8rem_minmax(0,1fr)] gap-2">
            <dt className="text-muted-foreground">{row.setting.label}</dt>
            <dd className="min-w-0 break-words font-medium">{row.value || <span className="font-normal text-muted-foreground">Not recorded</span>}</dd>
          </div>
        ))}
      </dl>
    </RpPanel>
  );
}

export function VendorOverviewTab({ vendor, payments, masters, missing, field, today }: { vendor: RecurringVendor; payments: ObligationRow[]; masters: RecurringPaymentMaster[]; missing: string[]; field: (key: string) => RPFieldSetting; today: string }) {
  return (
    <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-3">
      <div className="min-w-0 space-y-4 lg:col-span-2">
        <SpendByMonth payments={payments} today={today} />
        <VendorMasters masters={masters} />
      </div>
      <div className="min-w-0 space-y-4">
        {missing.length > 0 && (
          <p className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-sm text-amber-900">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            Missing: {missing.join(', ')}
          </p>
        )}
        <Details
          title="Contact"
          icon={Phone}
          rows={[
            { setting: field('contactPerson'), value: vendor.contactPerson },
            { setting: field('mobile'), value: vendor.mobile && <a href={`tel:${vendor.mobile.replace(/[^\d+]/g, '')}`} className="hover:underline">{vendor.mobile}</a> },
            { setting: field('email'), value: vendor.email && <a href={`mailto:${vendor.email}`} className="hover:underline">{vendor.email}</a> },
            { setting: field('address'), value: vendor.address && <span className="whitespace-pre-line">{vendor.address}</span> },
          ]}
        />
        <Details title="Tax" icon={Receipt} rows={[{ setting: field('gstin'), value: vendor.gstin }, { setting: field('pan'), value: vendor.pan }]} />
        <Details
          title="Payment and bank"
          icon={Landmark}
          rows={[
            { setting: field('paymentTerms'), value: vendor.paymentTerms },
            { setting: field('bankName'), value: vendor.bankName },
            { setting: { ...field('maskedAccountNumber'), label: 'Account' }, value: maskAccount(vendor.maskedAccountNumber) },
            { setting: field('ifsc'), value: vendor.ifsc },
          ]}
        />
      </div>
    </div>
  );
}
