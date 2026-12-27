'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { CalendarClock, CheckCircle2, Download, RefreshCw, RotateCw, Send } from 'lucide-react';
import { useAuthorization } from '@/hooks/useAuthorization';
import { daysUntil, formatDay, relativeDays } from '@/lib/insurance';
import { applyBy, canRenewLicence, LICENCE_STATE_LABEL, licenceNeedsAction } from '@/lib/insurance-licences';
import { exportRowsToExcel } from '@/lib/report-excel';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { ClampedText } from '@/components/shared/clamped-text';
import { CellLink, DataList, type ListColumn } from '@/components/shared/data-list';
import { FilterBar } from '@/components/shared/filter-bar';
import { PageHeader } from '@/components/shared/page-header';
import { TableCard } from '@/components/shared/table-card';
import { LicenceApplicationDialog } from '@/components/insurance/LicenceApplicationDialog';
import { LicenceRenewalDialog } from '@/components/insurance/LicenceRenewalDialog';
import { AccessDenied, EmptyList, FigureStrip, LicenceStateBadge, LoadFailed } from '@/components/insurance/insurance-ui';
import { useLicences, type LicenceRow } from '@/components/insurance/use-licences';
import { cn } from '@/lib/utils';

type Show = 'needed' | 'expired' | 'renewal-due' | 'applied' | 'active' | 'all';

/**
 * Licences to renew: expired, inside their renewal window, or applied for and waiting on the
 * authority. A licence still well inside its validity is a filter away.
 */
export default function LicenceRenewalsDuePage() {
  const router = useRouter();
  const { can } = useAuthorization();
  const canRenew = can('Renew', 'Insurance.Licences');
  const { rows: all, reload, failed, denied, isLoading } = useLicences();
  const [search, setSearch] = useState('');
  const [show, setShow] = useState<Show>('needed');
  const [type, setType] = useState('all');
  const [renewing, setRenewing] = useState<LicenceRow | null>(null);
  const [applying, setApplying] = useState<LicenceRow | null>(null);

  const rows = useMemo(() => all.filter((l) => canRenewLicence(l._state) && l._until), [all]);
  const types = useMemo(() => [...new Set(rows.map((l) => l.licence_type))].sort(), [rows]);
  const ofType = useMemo(() => rows.filter((l) => type === 'all' || l.licence_type === type), [rows, type]);
  const count = (s: LicenceRow['_state']) => ofType.filter((l) => l._state === s).length;
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return ofType
      .filter((l) => show === 'all' || (show === 'needed' ? licenceNeedsAction(l._state) || l._state === 'applied' : l._state === show))
      .filter((l) => !q || [l.licence_no, l.licence_type, l.scope_name, l.held_by, l.authority].some((v) => (v ?? '').toLowerCase().includes(q)));
  }, [ofType, show, search]);

  if (denied) return <AccessDenied what="view licence renewals" />;
  if (isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-28 w-full rounded-xl" />
        <Skeleton className="h-64 w-full rounded-xl" />
      </div>
    );
  }
  if (failed) return <LoadFailed what="licence renewals" onRetry={reload} />;

  const exportList = () =>
    exportRowsToExcel('Licence Renewals Due', filtered.map((l) => ({
      'Licence Type': l.licence_type,
      'Licence No.': l.licence_no,
      'Applies To': l.scope_name,
      Authority: l.authority,
      'Valid Until': formatDay(l._until),
      'Days Left': l._until ? daysUntil(l._until) : '',
      'Apply By': formatDay(applyBy(l)),
      'Applied On': l.application?.applied_on ? formatDay(l.application.applied_on) : '',
      'Application No.': l.application?.application_no || '',
      Status: LICENCE_STATE_LABEL[l._state],
      Consultant: l.consultant_name || '',
    })));

  const columns: ListColumn<LicenceRow>[] = [
    // A phone card with buttons is not itself a tap target, so its title is the way to the licence.
    { header: 'Licence Type', mobile: 'title', cell: (l) => <CellLink href={`/insurance/licences/${l.id}`} className="font-medium hover:underline">{l.licence_type}</CellLink> },
    { header: 'Licence No.', className: 'whitespace-nowrap', cell: (l) => <span className="font-mono">{l.licence_no}</span> },
    { header: 'Applies To', className: 'min-w-[10rem]', cell: (l) => <ClampedText text={l.scope_name} lines={2} /> },
    { header: 'Authority', className: 'hidden 2xl:table-cell', cell: (l) => l.authority || '—' },
    { header: 'Valid Until', className: 'whitespace-nowrap', cell: (l) => formatDay(l._until) },
    {
      header: 'Days Left', className: 'whitespace-nowrap',
      cell: (l) => (l._until ? <span className={cn(l._state === 'expired' ? 'text-red-600' : l._state === 'renewal-due' && 'text-amber-700')}>{relativeDays(l._until)}</span> : '—'),
    },
    { header: 'Apply By', className: 'whitespace-nowrap', cell: (l) => formatDay(applyBy(l)) },
    { header: 'Applied On', className: 'hidden whitespace-nowrap 2xl:table-cell', cell: (l) => formatDay(l.application?.applied_on) },
    { header: 'Status', mobile: 'aside', cell: (l) => <LicenceStateBadge state={l._state} /> },
    ...(canRenew ? [{
      header: 'Action', align: 'right' as const, mobile: 'footer' as const,
      cell: (l: LicenceRow) => (
        <div className="flex justify-end gap-1" onClick={(e) => e.stopPropagation()}>
          {!l.application && (
            <Button type="button" size="sm" variant={licenceNeedsAction(l._state) ? 'default' : 'outline'} className="h-7 gap-1 text-xs" onClick={() => setApplying(l)}>
              <Send className="h-3 w-3" /> Applied
            </Button>
          )}
          <Button type="button" size="sm" variant={l.application ? 'default' : 'outline'} className="h-7 gap-1 text-xs" onClick={() => setRenewing(l)}>
            <RotateCw className="h-3 w-3" /> Renewed
          </Button>
        </div>
      ),
    }] : []),
  ];

  return (
    <div className="space-y-4">
      <PageHeader
        icon={CalendarClock}
        title="Licence Renewals Due"
        actions={
          <>
            <Button variant="outline" size="sm" onClick={exportList} disabled={filtered.length === 0} className="gap-1.5">
              <Download className="h-3.5 w-3.5" /> Export
            </Button>
            <Button variant="outline" size="sm" onClick={reload} className="gap-1.5">
              <RefreshCw className="h-3.5 w-3.5" /> Refresh
            </Button>
          </>
        }
      />
      <FigureStrip
        className="grid-cols-3 sm:grid-cols-5"
        selected={show}
        onSelect={(key) => setShow(key === 'all' ? 'needed' : key)}
        figures={[
          { key: 'needed', label: 'To Follow Up', value: count('expired') + count('renewal-due') + count('applied'), color: 'text-slate-700' },
          { key: 'expired', label: 'Expired', value: count('expired'), color: 'text-red-600' },
          { key: 'renewal-due', label: 'Renewal Due', value: count('renewal-due'), color: 'text-amber-600' },
          { key: 'applied', label: 'Applied', value: count('applied'), color: 'text-blue-600' },
          { key: 'active', label: 'Active', value: count('active'), color: 'text-emerald-600' },
        ]}
      />
      <TableCard
        title="Licences to Renew"
        icon={CalendarClock}
        count={filtered.length}
        total={rows.length}
        toolbar={
          <FilterBar
            search={{ value: search, onChange: setSearch, placeholder: 'Search number, type, project, authority…' }}
            activeCount={(show !== 'needed' ? 1 : 0) + (type !== 'all' ? 1 : 0)}
            onClear={() => { setSearch(''); setShow('needed'); setType('all'); }}
          >
            <Select value={show} onValueChange={(v) => setShow(v as Show)}>
              <SelectTrigger aria-label="Status"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="needed">To Follow Up</SelectItem>
                <SelectItem value="expired">Expired</SelectItem>
                <SelectItem value="renewal-due">Renewal Due</SelectItem>
                <SelectItem value="applied">Renewal Applied</SelectItem>
                <SelectItem value="active">Active</SelectItem>
                <SelectItem value="all">All Licences</SelectItem>
              </SelectContent>
            </Select>
            <Select value={type} onValueChange={setType}>
              <SelectTrigger aria-label="Licence type"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Types</SelectItem>
                {types.map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}
              </SelectContent>
            </Select>
          </FilterBar>
        }
      >
        <div className="p-3 sm:p-0">
          <DataList
            rows={filtered}
            columns={columns}
            frameless
            dense
            onRowClick={(l) => router.push(`/insurance/licences/${l.id}`)}
            empty={<EmptyList icon={CheckCircle2}>{show === 'needed' && !search ? 'No licence needs renewing now.' : 'No licences match your filters.'}</EmptyList>}
          />
        </div>
      </TableCard>

      {applying && <LicenceApplicationDialog key={applying.id} licence={applying} onClose={() => setApplying(null)} onSaved={reload} />}
      {renewing && <LicenceRenewalDialog key={renewing.id} licence={renewing} usualMonths={12} onClose={() => setRenewing(null)} onSaved={reload} />}
    </div>
  );
}
