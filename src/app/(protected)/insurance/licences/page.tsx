'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AlertTriangle, Download, FileBadge, Plus } from 'lucide-react';
import { useAuthorization } from '@/hooks/useAuthorization';
import { formatDay, formatInr, relativeDays } from '@/lib/insurance';
import { LICENCE_STATE_LABEL, workersOver, type LicenceState } from '@/lib/insurance-licences';
import { exportRowsToExcel } from '@/lib/report-excel';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { ClampedText } from '@/components/shared/clamped-text';
import { DataList, type ListColumn } from '@/components/shared/data-list';
import { FilterBar } from '@/components/shared/filter-bar';
import { PageHeader } from '@/components/shared/page-header';
import { TableCard } from '@/components/shared/table-card';
import { AccessDenied, EmptyList, FigureStrip, LicenceStateBadge, LoadFailed } from '@/components/insurance/insurance-ui';
import { useLicences, type LicenceRow } from '@/components/insurance/use-licences';
import { cn } from '@/lib/utils';

/** Filter buckets; the retired standings share one so the strip stays readable. */
type Bucket = 'all' | 'expired' | 'renewal-due' | 'applied' | 'active' | 'inactive';

const bucketOf = (s: LicenceState): Exclude<Bucket, 'all'> =>
  s === 'no-expiry' ? 'active' : s === 'surrendered' || s === 'not-required' || s === 'closed' ? 'inactive' : s;

export default function LicencesPage() {
  const router = useRouter();
  const { can } = useAuthorization();
  const canAdd = can('Add', 'Insurance.Licences');
  const { rows, reload, failed, denied, isLoading } = useLicences();
  const [search, setSearch] = useState('');
  const [bucket, setBucket] = useState<Bucket>('all');
  const [type, setType] = useState('all');
  const [scope, setScope] = useState('all');

  const types = useMemo(() => [...new Set(rows.map((l) => l.licence_type).filter(Boolean))].sort(), [rows]);
  const scopes = useMemo(() => [...new Set(rows.map((l) => l.scope_name).filter(Boolean))].sort(), [rows]);
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows
      .filter((l) => bucket === 'all' || bucketOf(l._state) === bucket)
      .filter((l) => type === 'all' || l.licence_type === type)
      .filter((l) => scope === 'all' || l.scope_name === scope)
      .filter((l) => !q || [l.licence_no, l.licence_type, l.scope_name, l.held_by, l.authority, l.principal_employer, l.work_order_no, l.consultant_name]
        .some((v) => (v ?? '').toLowerCase().includes(q)));
  }, [rows, bucket, type, scope, search]);

  if (denied) return <AccessDenied what="view licences" />;
  if (isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-24 w-full rounded-xl" />
        <Skeleton className="h-16 w-full rounded-xl" />
        <Skeleton className="h-64 w-full rounded-xl" />
      </div>
    );
  }
  if (failed) return <LoadFailed what="the licences" onRetry={reload} />;

  const count = (b: Bucket) => rows.filter((l) => bucketOf(l._state) === b).length;
  const exportRegister = () =>
    exportRowsToExcel('Licence Register', filtered.map((l) => ({
      'Licence Type': l.licence_type,
      'Licence No.': l.licence_no,
      'Applies To': l.scope_name,
      'Held By': l.held_by,
      Authority: l.authority,
      State: l.state,
      'Principal Employer': l.principal_employer || '',
      'Work Order No.': l.work_order_no || '',
      Status: LICENCE_STATE_LABEL[l._state],
      'Issue Date': l.issue_date ? formatDay(l.issue_date) : '',
      'Valid From': l.valid_from ? formatDay(l.valid_from) : '',
      'Valid Until': l.no_expiry ? 'No expiry' : formatDay(l._until),
      'Workers Permitted': l.workers_permitted ?? '',
      'Workers Deployed': l.workers_deployed ?? '',
      'Licence Fee': l.licence_fee ?? '',
      'Security Deposit': l.security_deposit ?? '',
      'Deposit Status': l.deposit_status ?? '',
      Consultant: l.consultant_name || '',
      Remarks: l.remarks || '',
    })));

  const columns: ListColumn<LicenceRow>[] = [
    { header: 'Licence Type', mobile: 'title', cell: (l) => <span className="font-medium">{l.licence_type}</span> },
    { header: 'Licence No.', className: 'whitespace-nowrap', cell: (l) => <span className="font-mono">{l.licence_no}</span> },
    { header: 'Applies To', className: 'min-w-[11rem]', cell: (l) => <ClampedText text={l.scope_name} lines={2} /> },
    { header: 'Held By', className: 'hidden 2xl:table-cell', cell: (l) => l.held_by || '—' },
    { header: 'Valid Until', className: 'whitespace-nowrap', cell: (l) => (l.no_expiry ? 'No expiry' : formatDay(l._until)) },
    {
      header: 'Days Left', className: 'whitespace-nowrap',
      cell: (l) => (l._until && bucketOf(l._state) !== 'inactive'
        ? <span className={cn(l._state === 'expired' ? 'text-red-600' : l._state === 'renewal-due' && 'text-amber-700')}>{relativeDays(l._until)}</span> : '—'),
    },
    { header: 'Workers Permitted', align: 'right', className: 'hidden tabular-nums lg:table-cell', cell: (l) => l.workers_permitted ?? '—' },
    {
      header: 'Workers Deployed', align: 'right', className: 'hidden tabular-nums lg:table-cell',
      cell: (l) => (workersOver(l) > 0 ? (
        <span className="inline-flex items-center gap-1 font-medium text-red-600" title={`${workersOver(l)} more than the licence permits`}>
          <AlertTriangle className="h-3.5 w-3.5" aria-hidden /> {l.workers_deployed}
        </span>
      ) : l.workers_deployed ?? '—'),
    },
    { header: 'Fee', align: 'right', className: 'hidden whitespace-nowrap tabular-nums 2xl:table-cell', mobile: 'omit', cell: (l) => (l.licence_fee != null ? formatInr(l.licence_fee) : '—') },
    { header: 'Status', mobile: 'aside', cell: (l) => <LicenceStateBadge state={l._state} /> },
  ];

  return (
    <div className="space-y-4">
      <PageHeader
        icon={FileBadge}
        title="Licences"
        actions={
          <>
            <Button variant="outline" size="sm" className="gap-1.5" onClick={exportRegister} disabled={filtered.length === 0}>
              <Download className="h-3.5 w-3.5" /> Export
            </Button>
            {canAdd && (
              <Link href="/insurance/licences/new">
                <Button size="sm" className="w-full gap-1.5"><Plus className="h-3.5 w-3.5" /> Add Licence</Button>
              </Link>
            )}
          </>
        }
      />
      <FigureStrip
        className="grid-cols-3 sm:grid-cols-6"
        selected={bucket}
        onSelect={setBucket}
        figures={[
          { key: 'all', label: 'Total', value: rows.length, color: 'text-slate-700' },
          { key: 'active', label: 'Active', value: count('active'), color: 'text-emerald-600' },
          { key: 'renewal-due', label: 'Renewal Due', value: count('renewal-due'), color: 'text-amber-600' },
          { key: 'applied', label: 'Applied', value: count('applied'), color: 'text-blue-600' },
          { key: 'expired', label: 'Expired', value: count('expired'), color: 'text-red-600' },
          { key: 'inactive', label: 'Inactive', value: count('inactive'), color: 'text-slate-400' },
        ]}
      />
      <TableCard
        title="Licence Register"
        icon={FileBadge}
        count={filtered.length}
        total={rows.length}
        toolbar={
          <FilterBar
            search={{ value: search, onChange: setSearch, placeholder: 'Search number, type, project, authority…' }}
            activeCount={(bucket !== 'all' ? 1 : 0) + (type !== 'all' ? 1 : 0) + (scope !== 'all' ? 1 : 0)}
            onClear={() => { setSearch(''); setBucket('all'); setType('all'); setScope('all'); }}
          >
            <Select value={bucket} onValueChange={(v) => setBucket(v as Bucket)}>
              <SelectTrigger aria-label="Status"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Statuses</SelectItem>
                <SelectItem value="expired">Expired</SelectItem>
                <SelectItem value="renewal-due">Renewal Due</SelectItem>
                <SelectItem value="applied">Renewal Applied</SelectItem>
                <SelectItem value="active">Active</SelectItem>
                <SelectItem value="inactive">Surrendered / Closed</SelectItem>
              </SelectContent>
            </Select>
            <Select value={type} onValueChange={setType}>
              <SelectTrigger aria-label="Licence type"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Types</SelectItem>
                {types.map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}
              </SelectContent>
            </Select>
            <Select value={scope} onValueChange={setScope}>
              <SelectTrigger aria-label="Project or property"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Projects</SelectItem>
                {scopes.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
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
            onRowClick={(l) => router.push(`/insurance/licences/${l.id}`)}
            empty={
              <EmptyList icon={FileBadge}>
                {rows.length ? 'No licences match your filters.' : (
                  <div className="flex flex-col items-center gap-2">
                    No licences recorded yet.
                    {canAdd && (
                      <Link href="/insurance/licences/new">
                        <Button size="sm" className="gap-1.5"><Plus className="h-3.5 w-3.5" /> Add First Licence</Button>
                      </Link>
                    )}
                  </div>
                )}
              </EmptyList>
            }
          />
        </div>
      </TableCard>
    </div>
  );
}
