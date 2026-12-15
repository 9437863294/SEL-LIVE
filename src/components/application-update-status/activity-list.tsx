'use client';

/**
 * The history: a filterable, paged list of activity, newest first. Used by the History, Deleted
 * Records and Failed Activities pages, a module's History, Deleted and Failed tabs, and a person's
 * page — each fixing some filters and leaving the rest to the toolbar.
 *
 * The toolbar's filters live in the address (`type`, `types`, `status`, `source`, `q`, `user`,
 * `page`, `department`), so a dashboard tile can link straight to "approvals in the last 7 days".
 */

import { useEffect, useMemo, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Download, Loader2 } from 'lucide-react';

import { DataList, type ListColumn } from '@/components/shared/data-list';
import { CellLink } from '@/components/shared/data-list';
import { FilterBar } from '@/components/shared/filter-bar';
import { TableCard } from '@/components/shared/table-card';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { useToast } from '@/hooks/use-toast';
import { ACTION_TYPE_META } from '@/lib/audit/audit-actions';
import { auditFiltersToParams, type AuditFilters } from '@/lib/audit/audit-query';
import { pageLabel } from '@/lib/audit/audit-route';
import { formatIstDateTime, type Period } from '@/lib/audit/audit-time';
import { ACTION_TYPES, AUDIT_SOURCES, isActionType, type ActionType, type AuditEvent } from '@/lib/audit/audit-types';

import { auditDownload, type ModuleInfo, type PersonInfo } from './api';
import { useAuditRights, useEventPages } from './hooks';
import { ActionTypePill, AUS_ROOT, ErrorNotice, StatusPill, personName } from './ui';

const ALL = '__all';

const SOURCE_LABELS: Record<string, string> = {
  user: 'Browser',
  server: 'Server',
  api: 'API',
  cron: 'Scheduled job',
  webhook: 'Webhook',
  relay: 'Browser (relayed)',
};

export interface ActivityListProps {
  period: Period;
  /** Filters the page fixes; the toolbar does not offer them. */
  fixed?: Partial<Omit<AuditFilters, 'from' | 'to'>>;
  title: string;
  /** Registered modules, to name pages relative to their module. */
  modules?: ModuleInfo[];
  departments?: string[];
  canExport?: boolean;
  /** Offer the type filter. Off where the page fixes the type (Deleted Records). */
  typeFilter?: boolean;
  /** A Reason column — the Deleted Records views. */
  showReason?: boolean;
  /** An Error column — the Failed Activities views. */
  showError?: boolean;
  /** The toolbar's own search box. Off on Find Data, whose search box is the page's. */
  searchBox?: boolean;
  empty?: string;
}

/** Text typed in a search box reaches the address this long after the last key. */
const SEARCH_DELAY_MS = 400;

export function ActivityList({
  period,
  fixed = {},
  title,
  modules = [],
  departments = [],
  canExport,
  typeFilter = true,
  showReason = false,
  showError = false,
  searchBox = true,
  empty = 'No activity matches these filters',
}: ActivityListProps) {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const { toast } = useToast();
  const { rights } = useAuditRights();
  const [exporting, setExporting] = useState(false);

  const fromUrl = useMemo(() => {
    const type = params.get('type');
    const types = (params.get('types') ?? '').split(',').filter(isActionType);
    const status = params.get('status');
    return {
      actionType: isActionType(type) ? type : undefined,
      actionTypes: types.length ? types : undefined,
      status: status === 'failed' || status === 'success' ? status : undefined,
      source: params.get('source') || undefined,
      search: params.get('q') || undefined,
      userId: params.get('user') || undefined,
      pageRoute: params.has('page') ? params.get('page') ?? '' : undefined,
      department: params.get('department') || undefined,
      record: params.get('record') || undefined,
    } satisfies Partial<AuditFilters>;
  }, [params]);

  const filters: AuditFilters = useMemo(
    () => ({ ...fromUrl, ...fixed, from: period.from, to: period.to }),
    // `fixed` is rebuilt by callers on every render; its contents are what matter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [fromUrl, JSON.stringify(fixed), period.from, period.to],
  );

  const list = useEventPages(filters);

  const [search, setSearch] = useState(fromUrl.search ?? '');
  useEffect(() => {
    if ((fromUrl.search ?? '') === search) return;
    const timer = setTimeout(() => setParam('q', search || null), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);

  function setParam(key: string, value: string | null, also?: Record<string, string | null>) {
    const next = new URLSearchParams(params.toString());
    const apply = (k: string, v: string | null) => (v === null || v === '' ? next.delete(k) : next.set(k, v));
    apply(key, value);
    Object.entries(also ?? {}).forEach(([k, v]) => apply(k, v));
    const query = next.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  }

  const typeValue = fromUrl.actionType ?? (fromUrl.actionTypes?.length === 1 ? fromUrl.actionTypes[0] : fromUrl.actionTypes ? 'several' : ALL);
  const activeCount = [fromUrl.actionType || fromUrl.actionTypes, fromUrl.status, fromUrl.source, searchBox && fromUrl.search, fromUrl.department, fromUrl.userId && !fixed.userId, fromUrl.pageRoute !== undefined && fixed.pageRoute === undefined, fromUrl.record].filter(Boolean).length;
  const clear = () => {
    const next = new URLSearchParams(params.toString());
    ['type', 'types', 'status', 'source', ...(searchBox ? ['q'] : []), 'department', 'record', ...(fixed.userId ? [] : ['user']), ...(fixed.pageRoute !== undefined ? [] : ['page'])].forEach((k) => next.delete(k));
    setSearch('');
    const query = next.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  };

  const routeOf = (moduleName: string) => modules.find((m) => m.name === moduleName)?.route ?? null;
  const people = list.people;

  const columns: Array<ListColumn<AuditEvent>> = [
    {
      header: 'Date & time',
      cell: (row) => <span className="whitespace-nowrap tabular-nums">{formatIstDateTime(row.at)}</span>,
      mobile: 'aside',
    },
    {
      header: 'Action',
      cell: (row) => (
        <CellLink href={`${AUS_ROOT}/activity/${encodeURIComponent(row.id)}`} className="font-medium">
          {row.action || '—'}
        </CellLink>
      ),
      mobile: 'title',
    },
    { header: 'Type', cell: (row) => <ActionTypePill type={row.actionType} />, mobile: 'detail' },
    { header: 'Person', cell: (row) => <span className="whitespace-nowrap">{personName(row.userId, people, row.userName)}</span>, mobile: 'detail' },
    { header: 'Employee ID', cell: (row) => people[row.userId]?.employeeId ?? row.employeeId ?? '—', mobile: 'omit', className: 'hidden xl:table-cell' },
    ...(fixed.module ? [] : [{ header: 'Module', cell: (row: AuditEvent) => row.module, mobile: 'detail' as const }]),
    {
      header: 'Page',
      cell: (row) => (row.pageRoute ? <span title={row.pageRoute}>{pageLabel(row.pageRoute, routeOf(row.module))}</span> : <span className="text-muted-foreground">Not recorded</span>),
      mobile: 'omit',
      className: 'hidden lg:table-cell',
    },
    {
      header: 'Record',
      cell: (row) => {
        const key = row.recordId ?? row.recordRef;
        return key ? (
          <CellLink href={`${AUS_ROOT}/records/${encodeURIComponent(key)}`} className="break-all">
            {row.recordRef ?? row.recordId}
          </CellLink>
        ) : (
          <span className="text-muted-foreground">—</span>
        );
      },
      mobile: 'detail',
    },
    ...(showReason
      ? [{ header: 'Reason', cell: (row: AuditEvent) => row.changeReason ?? <span className="text-muted-foreground">Not given</span>, mobile: 'detail' as const }]
      : []),
    ...(showError
      ? [{ header: 'Error', cell: (row: AuditEvent) => <span className="break-words text-red-700">{row.errorMessage ?? 'No message recorded'}</span>, mobile: 'detail' as const }]
      : []),
    { header: 'Fields changed', align: 'right', cell: (row) => (row.changedFields.length ? row.changedFields.length : '—'), mobile: 'omit', className: 'hidden md:table-cell' },
    { header: 'Status', cell: (row) => <StatusPill status={row.status} />, mobile: 'footer' },
  ];

  const onExport = async (format: 'xlsx' | 'csv') => {
    setExporting(true);
    try {
      const query = auditFiltersToParams(filters);
      query.set('format', format);
      const result = await auditDownload('/export', query);
      toast({ title: 'Export ready', description: `${result.rows.toLocaleString('en-IN')} rows${result.truncated ? ' — the newest 10,000 only; export a shorter period for the rest' : ''}.` });
    } catch (error) {
      toast({ title: 'Export failed', description: error instanceof Error ? error.message : 'Please try again.', variant: 'destructive' });
    } finally {
      setExporting(false);
    }
  };

  return (
    <TableCard
      title={title}
      count={list.rows.length}
      noun="activities"
      actions={
        canExport ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="sm" disabled={exporting}>
                {exporting ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Download className="mr-1.5 h-4 w-4" />}
                Export
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => void onExport('xlsx')}>Excel (.xlsx)</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => void onExport('csv')}>CSV</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null
      }
      toolbar={
        <FilterBar
          search={searchBox ? { value: search, onChange: setSearch, placeholder: 'Search action, record, person, value…', label: 'Search activity' } : undefined}
          activeCount={activeCount}
          onClear={clear}
        >
          {typeFilter ? (
            <Select value={typeValue} onValueChange={(value) => setParam('type', value === ALL || value === 'several' ? null : value, { types: null })}>
              <SelectTrigger className="h-9 w-[10rem] text-left" aria-label="Action type">
                <SelectValue placeholder="All types" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>All types</SelectItem>
                {typeValue === 'several' ? <SelectItem value="several">Several types</SelectItem> : null}
                {/* Deletions are a permission of their own; without it they are not listed at all. */}
                {ACTION_TYPES.filter((type) => type !== 'DELETE' || rights.viewDeleted).map((type: ActionType) => (
                  <SelectItem key={type} value={type}>
                    {ACTION_TYPE_META[type].label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : null}
          {fixed.status ? null : (
            <Select value={fromUrl.status ?? ALL} onValueChange={(value) => setParam('status', value === ALL ? null : value)}>
              <SelectTrigger className="h-9 w-[8.5rem] text-left" aria-label="Status">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>Any status</SelectItem>
                <SelectItem value="success">Success</SelectItem>
                {rights.failed ? <SelectItem value="failed">Failed</SelectItem> : null}
              </SelectContent>
            </Select>
          )}
          <Select value={fromUrl.source ?? ALL} onValueChange={(value) => setParam('source', value === ALL ? null : value)}>
            <SelectTrigger className="h-9 w-[9.5rem] text-left" aria-label="Source">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>Any source</SelectItem>
              {AUDIT_SOURCES.map((source) => (
                <SelectItem key={source} value={source}>
                  {SOURCE_LABELS[source] ?? source}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {departments.length && !fixed.userId ? (
            <Select value={fromUrl.department ?? ALL} onValueChange={(value) => setParam('department', value === ALL ? null : value)}>
              <SelectTrigger className="h-9 w-[11rem] text-left" aria-label="Department">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>All departments</SelectItem>
                {departments.map((department) => (
                  <SelectItem key={department} value={department}>
                    <span className="truncate">{department}</span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : null}
        </FilterBar>
      }
      footer={
        <div className="flex flex-wrap items-center gap-3 px-1 py-1 text-xs text-muted-foreground">
          {list.hasMore ? (
            <Button variant="outline" size="sm" onClick={() => void list.loadMore()} disabled={list.loading}>
              {list.loading ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : null}
              Load more
            </Button>
          ) : null}
          {list.partial ? <span>Searched {list.scanned.toLocaleString('en-IN')} events so far for matches — Load more keeps looking.</span> : null}
          {!list.hasMore && list.rows.length > 0 && !list.loading ? <span>That is everything in this period.</span> : null}
        </div>
      }
    >
      {list.error ? <ErrorNotice message={list.error} onRetry={list.reload} /> : null}
      <DataList<AuditEvent>
        rows={list.rows}
        columns={columns}
        dense
        cardHref={(row) => `${AUS_ROOT}/activity/${encodeURIComponent(row.id)}`}
        empty={list.loading ? 'Loading activity…' : empty}
      />
    </TableCard>
  );
}

/** People names for a list's rows, exported for pages that show one person. */
export const nameOf = (userId: string, people: Record<string, PersonInfo>, fallback?: string | null) => personName(userId, people, fallback);
