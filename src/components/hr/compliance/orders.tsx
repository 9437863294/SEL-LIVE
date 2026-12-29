'use client';

/** The purchase orders packs are made for, and the principal employers they come from. */

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Building2, FileStack, Pencil, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { StatusBadge } from '@/components/shared/status-badge';
import { TableCard } from '@/components/shared/table-card';
import { useBackNavigation } from '@/hooks/use-back-navigation';
import type { Principal } from '@/lib/compliance/types';
import { HR_PURPLE, HrHeroBanner } from '../hr-hero';
import { HrAccessDenied, HrCellLink, HrDataList, HrEmptyState, HrLoader, type HrListColumn } from '../hr-ui';
import { useLoad, type Bootstrap } from './api';
import { BANNER_INK, COMPLIANCE_EYEBROW, day, LoadError } from './kit';
import { NewOrderDialog, PrincipalDialog } from './order-form';

type OrderRow = Bootstrap['orders'][number];
export const setupHref = (orderId: string) => `/hr/compliance/orders/${orderId}`;

export default function ComplianceOrders() {
  const router = useRouter();
  const back = useBackNavigation('/hr/compliance', { fallbackLabel: 'Back to Labour Compliance' });
  const { data, error, reload } = useLoad<Bootstrap>('bootstrap');
  const [adding, setAdding] = useState(false);
  const [principal, setPrincipal] = useState<Principal | 'new' | null>(null);

  if (error) return <LoadError message={error} onRetry={reload} />;
  if (!data) return <HrLoader label="Loading purchase orders…" />;
  if (!data.rights.setup) return <HrAccessDenied what="compliance purchase orders" />;
  const nameOf = (id: string) => data.principals.find((entry) => entry.id === id)?.shortName ?? '—';

  const orders: Array<HrListColumn<OrderRow>> = [
    { header: 'Short name', mobile: 'title', cell: (row) => <HrCellLink href={setupHref(row.id)} className="font-medium text-slate-800 hover:text-indigo-700 hover:underline">{row.shortName}</HrCellLink> },
    { header: 'PO number', cell: (row) => row.poNumber },
    { header: 'Title', className: 'hidden lg:table-cell', cell: (row) => row.title },
    { header: 'Principal employer', cell: (row) => nameOf(row.principalId) },
    { header: 'From', className: 'hidden md:table-cell', cell: (row) => day(row.startDate) },
    { header: 'To', className: 'hidden md:table-cell', cell: (row) => day(row.endDate) },
    { header: 'Status', mobile: 'aside', cell: (row) => <StatusBadge tone={row.status === 'active' ? 'success' : 'neutral'}>{row.status === 'active' ? 'Active' : 'Closed'}</StatusBadge> },
  ];
  const principals: Array<HrListColumn<Principal>> = [
    { header: 'Short name', mobile: 'title', cell: (row) => <span className="font-medium text-slate-800">{row.shortName}</span> },
    { header: 'Full legal name', cell: (row) => row.legalName },
    { header: 'Portal', cell: (row) => row.portalName },
    { header: 'Status', mobile: 'aside', cell: (row) => <StatusBadge tone={row.active ? 'success' : 'neutral'}>{row.active ? 'Active' : 'Inactive'}</StatusBadge> },
    { header: 'Actions', mobile: 'footer', cell: (row) => <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setPrincipal(row)}><Pencil className="h-3.5 w-3.5" /> Edit</Button> },
  ];

  return (
    <div>
      <HrHeroBanner
        eyebrow={COMPLIANCE_EYEBROW}
        title="Purchase Orders"
        subtitle="Each purchase order has its own people, wages, checklist and monthly pack."
        back={back}
        className={BANNER_INK}
        actions={
          <>
            {data.principals.some((entry) => entry.active) && <Button className="gap-2 text-white" style={{ background: HR_PURPLE }} onClick={() => setAdding(true)}><Plus className="h-4 w-4" /> Add purchase order</Button>}
            <Button variant="outline" className="gap-2 bg-white" onClick={() => setPrincipal('new')}><Building2 className="h-4 w-4" /> Add principal employer</Button>
          </>
        }
      />
      <div className="space-y-4">
        <TableCard title="Purchase orders" count={data.orders.length}>
          <div className="p-3 sm:p-0">
            <HrDataList
              frameless rows={data.orders} columns={orders} cardHref={(row) => setupHref(row.id)}
              empty={<HrEmptyState icon={FileStack} title="No purchase orders yet" description={data.principals.length ? 'Add the purchase orders you hold, then the people deployed on each one.' : 'Add the principal employer first, then its purchase orders.'} action={data.principals.some((entry) => entry.active) ? <Button size="sm" className="gap-2" onClick={() => setAdding(true)}><Plus className="h-4 w-4" /> Add purchase order</Button> : undefined} />}
            />
          </div>
        </TableCard>
        <TableCard title="Principal employers" count={data.principals.length}>
          <div className="p-3 sm:p-0">
            <HrDataList frameless rows={data.principals} columns={principals} empty={<HrEmptyState icon={Building2} title="No principal employers yet" description="The company that gives you the purchase order, such as TPSODL." action={<Button size="sm" className="gap-2" onClick={() => setPrincipal('new')}><Plus className="h-4 w-4" /> Add principal employer</Button>} />} />
          </div>
        </TableCard>
      </div>
      {adding && <NewOrderDialog boot={data} onClose={() => setAdding(false)} onSaved={(order) => { setAdding(false); router.push(setupHref(order.id)); }} />}
      {principal && <PrincipalDialog principal={principal === 'new' ? null : principal} onClose={() => setPrincipal(null)} onSaved={() => { setPrincipal(null); void reload(); }} />}
    </div>
  );
}
