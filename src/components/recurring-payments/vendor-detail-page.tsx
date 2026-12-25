'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { collection, doc, serverTimestamp, writeBatch } from 'firebase/firestore';
import { AlertTriangle, Edit3, Loader2, Power, Users } from 'lucide-react';
import { useAuth } from '@/components/auth/AuthProvider';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { PageHeader } from '@/components/shared/page-header';
import { StatusBadge } from '@/components/shared/status-badge';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useAuthorization } from '@/hooks/useAuthorization';
import { useToast } from '@/hooks/use-toast';
import { db } from '@/lib/firebase';
import { RP_COLLECTIONS, currency, isOpenObligation, outstandingAmountOf } from '@/lib/recurring-payments';
import { logRecurringActivity } from '@/lib/recurring-payments-activity';
import { daysPaidLate, financialYearOf, isVoided } from '@/lib/recurring-payments-analytics';
import { cn } from '@/lib/utils';
import { ReportErrorBanner } from './report-ui';
import { RpEmpty, RpStatStrip, useRpSeries } from './rp-ui';
import { useFieldControl } from './use-field-control';
import { useMasters, useObligations, useToday } from './use-rp-data';
import { paidInYear, useVendors } from './vendors/vendor-data';
import { VendorHistoryTab } from './vendors/vendor-history-tab';
import { VendorOverviewTab } from './vendors/vendor-overview-tab';
import { PAYMENTS_SHOWN, VendorPaymentsTab } from './vendors/vendor-payments-tab';
import { missingVendorDetails, vendorNameKey, vendorResolver } from './vendors/vendor-rules';
import { VendorStatementTab } from './vendors/vendor-statement-tab';

const TABS = [
  { value: 'overview', label: 'Overview' },
  { value: 'payments', label: 'Payments' },
  { value: 'statement', label: 'Statement' },
  { value: 'history', label: 'History' },
] as const;

const count = (value: number, noun: string) => `${value} ${noun}${value === 1 ? '' : 's'}`;

export default function VendorDetailPage({ vendorId }: { vendorId: string }) {
  const router = useRouter();
  const params = useSearchParams();
  const { user } = useAuth();
  const { can } = useAuthorization();
  const { toast } = useToast();
  const { today } = useToday();
  const { field } = useFieldControl('vendor');
  const series = useRpSeries();
  const vendors = useVendors();
  const obligations = useObligations();
  const masters = useMasters();
  const [confirming, setConfirming] = useState(false);

  const vendor = vendors.rows.find((item) => item.id === vendorId);
  const header = { icon: Users, backHref: '/recurring-payments/vendors', backLabel: 'Back to vendors', breadcrumbs: [{ label: 'Recurring Payments', href: '/recurring-payments' }, { label: 'Vendors', href: '/recurring-payments/vendors' }] };

  if (vendors.loading) return <div className="flex min-h-[45vh] items-center justify-center"><Loader2 className="h-7 w-7 animate-spin text-muted-foreground" aria-label="Loading the vendor" /></div>;
  if (!vendor) {
    return (
      <div className="space-y-4">
        <PageHeader {...header} title="Vendor" />
        {vendors.error ? <ReportErrorBanner message="The vendor could not be loaded. Check your connection, or that you still have access, and reload the page." /> : <RpEmpty>This vendor was not found.</RpEmpty>}
      </div>
    );
  }

  // The tab and the payment filters live in the address: the figures link to them, and Back keeps them.
  const base = `/recurring-payments/vendors/${vendorId}`;
  const tab = TABS.find((item) => item.value === params?.get('tab'))?.value ?? 'overview';
  const shown = PAYMENTS_SHOWN.find((item) => item.value === params?.get('show'))?.value ?? 'all';
  const askedYear = params?.get('year') ?? '';
  const year = /^\d{4}-\d{2}$/.test(askedYear) ? askedYear : '';
  const setQuery = (patch: Record<string, string>) => {
    const query = new URLSearchParams(params?.toString() ?? '');
    Object.entries(patch).forEach(([key, value]) => (value ? query.set(key, value) : query.delete(key)));
    router.replace(`${base}?${query.toString()}`, { scroll: false });
  };

  const resolve = vendorResolver(vendors.rows);
  const payments = obligations.rows.filter((payment) => resolve(payment.vendorName)?.id === vendorId);
  const vendorMasters = masters.rows.filter((master) => resolve(master.vendorName)?.id === vendorId);
  const activeMasters = vendorMasters.filter((master) => master.status === 'Active').length;
  /** Set when another vendor with this name takes the payments, as names are all there is to match by. */
  const namesake = resolve(vendor.name);
  const isActive = vendor.status !== 'Inactive';

  const financialYear = financialYearOf(today);
  const open = payments.filter((payment) => isOpenObligation(payment));
  const overdue = payments.filter((payment) => payment.status === 'Overdue');
  const owed = (rows: typeof payments) => rows.reduce((sum, payment) => sum + outstandingAmountOf(payment), 0);
  const punctuality = payments.filter((payment) => !isOpenObligation(payment)).map(daysPaidLate).filter((days): days is number => days !== null);
  const onTime = punctuality.filter((days) => days <= 0).length;
  const billed = payments.filter((payment) => !isVoided(payment) && Number(payment.billAmount) > 0);
  const paidThisYear = payments.filter((payment) => paidInYear(payment, financialYear) > 0);
  const isReady = !obligations.loading && !obligations.error;
  const figure = (value: string) => (isReady ? value : obligations.error ? 'Not available' : '…');

  async function toggleStatus() {
    if (!vendor || !user) return;
    const status = isActive ? 'Inactive' : 'Active';
    try {
      const reference = doc(db, RP_COLLECTIONS.vendors, vendor.id);
      const batch = writeBatch(db);
      batch.update(reference, { status, updatedAt: serverTimestamp(), updatedBy: user.id });
      batch.set(doc(collection(reference, RP_COLLECTIONS.auditLogs)), {
        organizationId: vendor.organizationId,
        vendorId: vendor.id,
        action: status === 'Active' ? 'Vendor activated' : 'Vendor deactivated',
        summary: `Status changed from ${vendor.status || 'Active'} to ${status}`,
        page: base,
        recordId: vendor.id,
        bankChanged: false,
        userId: user.id,
        userName: user.name || '',
        createdAt: serverTimestamp(),
      });
      await batch.commit();
      logRecurringActivity(user, status === 'Active' ? 'Activate Vendor' : 'Deactivate Vendor', {}, { recordId: vendor.id, recordRef: vendor.name });
      toast({ title: `Vendor ${status === 'Active' ? 'activated' : 'deactivated'}` });
    } catch (error) {
      toast({ title: `Vendor could not be ${status === 'Active' ? 'activated' : 'deactivated'}`, variant: 'destructive' });
      throw error;
    }
  }

  return (
    <div className="space-y-4">
      {/* Printing the statement prints the statement alone; it brings its own letterhead. */}
      <div className={cn('space-y-4', tab === 'statement' && 'print:hidden')}>
        <PageHeader
          {...header}
          title={vendor.name}
          badge={<StatusBadge status={vendor.status || 'Active'} />}
          meta={[
            ...(vendor.code ? [{ label: 'Code', value: vendor.code }] : []),
            ...(vendor.category ? [{ label: 'Category', value: vendor.category }] : []),
            ...(vendor.previousNames?.length ? [{ label: 'Earlier name', value: vendor.previousNames.join(', ') }] : []),
          ]}
          actions={can('Edit', 'Recurring Payments.Vendors') ? (
            <>
              <Button variant="outline" onClick={() => setConfirming(true)}><Power className="mr-2 h-4 w-4" aria-hidden="true" />{isActive ? 'Deactivate' : 'Activate'}</Button>
              <Button asChild><Link href={`${base}/edit`}><Edit3 className="mr-2 h-4 w-4" aria-hidden="true" />Edit</Link></Button>
            </>
          ) : undefined}
        />
        {(obligations.error || masters.error) && <ReportErrorBanner message="This vendor's payments or masters could not be loaded. Check your connection, or that you still have access, and reload the page." />}
        {namesake && namesake.id !== vendorId && vendorNameKey(namesake.name) === vendorNameKey(vendor.name) && (
          <p className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-sm text-amber-900">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Another vendor has the same name, so the payments in this name are shown under <Link href={`/recurring-payments/vendors/${namesake.id}`} className="font-medium underline">that record</Link>. Rename or deactivate one of the two.</span>
          </p>
        )}
        <RpStatStrip
          label="Vendor figures"
          figures={[
            { label: 'Paid this year', value: figure(currency(paidThisYear.reduce((sum, payment) => sum + paidInYear(payment, financialYear), 0))), note: `FY ${financialYear}, ${count(paidThisYear.length, 'payment')}`, accent: series.aqua, info: 'Amounts paid since 1 April, by the date of each payment’s latest instalment. TDS is not included.' },
            { label: 'Outstanding', value: figure(currency(owed(open))), note: count(open.length, 'open payment'), accent: series.orange, href: `${base}?tab=payments&show=open`, info: 'Still to be paid on open payments: the bill once it is received, the expected amount before that.' },
            { label: 'Overdue', value: figure(currency(owed(overdue))), note: count(overdue.length, 'payment'), accent: '#e11d48', alert: isReady && overdue.length > 0, href: `${base}?tab=payments&show=overdue` },
            { label: 'Paid on time', value: figure(punctuality.length ? `${Math.round((onTime / punctuality.length) * 100)}%` : 'Nothing paid yet'), note: punctuality.length ? `${onTime} of ${count(punctuality.length, 'payment')}` : undefined, accent: series.blue, info: 'Payments settled by the end of their grace period, among all those with a payment date.' },
            { label: 'Average bill', value: figure(billed.length ? currency(billed.reduce((sum, payment) => sum + Number(payment.billAmount), 0) / billed.length) : 'No bills yet'), note: billed.length ? count(billed.length, 'bill') : undefined, accent: series.muted },
          ]}
        />
      </div>
      <Tabs value={tab} onValueChange={(value) => setQuery({ tab: value })}>
        <TabsList className="flex h-auto print:hidden">
          {TABS.map((item) => <TabsTrigger key={item.value} value={item.value}>{item.label}</TabsTrigger>)}
        </TabsList>
        <TabsContent value="overview" className="mt-4">
          <VendorOverviewTab vendor={vendor} payments={payments} masters={vendorMasters} missing={missingVendorDetails(vendor, (key) => field(key).visible)} field={field} today={today} />
        </TabsContent>
        <TabsContent value="payments" className="mt-4">
          <VendorPaymentsTab vendorName={vendor.name} payments={payments} today={today} shown={shown} year={year} onChange={setQuery} />
        </TabsContent>
        <TabsContent value="statement" className="mt-4">
          {isReady ? <VendorStatementTab vendor={vendor} payments={payments} today={today} /> : <RpEmpty>{obligations.error ? 'The statement is not available.' : 'Loading payments…'}</RpEmpty>}
        </TabsContent>
        <TabsContent value="history" className="mt-4">
          <VendorHistoryTab vendorId={vendorId} />
        </TabsContent>
      </Tabs>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={isActive ? `Deactivate ${vendor.name}?` : `Activate ${vendor.name}?`}
        description={isActive ? 'Its payments and history are kept, and it can be activated again.' : 'It counts as an active vendor again.'}
        confirmLabel={isActive ? 'Deactivate' : 'Activate'}
        onConfirm={toggleStatus}
      >
        {isActive && activeMasters > 0 && (
          <p className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{count(activeMasters, 'active master')} still {activeMasters === 1 ? 'bills' : 'bill'} from this vendor and will go on raising payments. Pause {activeMasters === 1 ? 'it' : 'them'} too if the vendor is no longer used.</span>
          </p>
        )}
      </ConfirmDialog>
    </div>
  );
}
