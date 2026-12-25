'use client';

/** Lines of the log as a list; a line opens to the whole entry. Used by Logs and by a trace. */

import Link from 'next/link';
import { useState } from 'react';
import { ChevronDown, ChevronRight, Copy, ExternalLink } from 'lucide-react';

import { EmptyState } from '@/components/application-update-status/ui';
import { DataList, type ListColumn } from '@/components/shared/data-list';
import { StatusBadge, type StatusTone } from '@/components/shared/status-badge';
import { Button } from '@/components/ui/button';
import { useToast } from '@/hooks/use-toast';
import type { LogRow } from '@/lib/server-monitoring/app/views';
import { duration, moment } from '@/lib/server-monitoring/format';
import { MONITORING_ROOT } from '@/lib/server-monitoring/permissions';

import { Address } from './app-parts';
import { useMonitoringRights } from './api';

const TONE: Record<string, StatusTone> = { WARNING: 'warning', ERROR: 'danger', CRITICAL: 'danger', ALERT: 'danger', EMERGENCY: 'danger', NOTICE: 'info', INFO: 'info' };
const NAMES: Record<string, string> = { DEFAULT: 'None', DEBUG: 'Debug', INFO: 'Info', NOTICE: 'Notice', WARNING: 'Warning', ERROR: 'Error', CRITICAL: 'Critical', ALERT: 'Alert', EMERGENCY: 'Emergency' };
/** "25 Dec, 2:05:31 PM": lines of one minute need their seconds. */
const second = (at: number) => moment(at).replace(/^\w+, /, '').replace(/ (AM|PM)$/, `:${String(new Date(at).getUTCSeconds()).padStart(2, '0')} $1`);
export const severityName = (severity: string) => NAMES[severity] ?? severity;

function Entry({ row, inTrace }: { row: LogRow; inTrace: boolean }) {
  const { toast } = useToast();
  const { rights } = useMonitoringRights();
  const text = JSON.stringify(row.detail, null, 2);
  const copy = async (value: string, what: string) => {
    try {
      await navigator.clipboard.writeText(value);
      toast({ title: `${what} copied` });
    } catch {
      toast({ title: 'Could not copy', description: 'The browser did not allow it.', variant: 'destructive' });
    }
  };
  return (
    <div className="flex min-w-0 flex-col gap-2 p-3">
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" onClick={() => void copy(text, 'Entry')}>
          <Copy className="mr-1.5 h-4 w-4" />
          Copy entry
        </Button>
        {row.trace ? (
          <Button size="sm" variant="outline" onClick={() => void copy(row.trace!, 'Trace ID')}>
            <Copy className="mr-1.5 h-4 w-4" />
            Copy trace ID
          </Button>
        ) : null}
        {row.trace && rights.traces && !inTrace ? (
          <Button asChild size="sm" variant="outline">
            <Link href={`${MONITORING_ROOT}/traces?trace=${row.trace}`}>Open trace</Link>
          </Button>
        ) : null}
        {row.link ? (
          <Button asChild size="sm" variant="outline">
            <a href={row.link} target="_blank" rel="noopener noreferrer">
              <ExternalLink className="mr-1.5 h-4 w-4" />
              Google Cloud console
            </a>
          </Button>
        ) : null}
      </div>
      <pre className="max-h-96 overflow-auto whitespace-pre-wrap break-all rounded-lg border bg-muted p-3 text-xs leading-relaxed text-foreground">{text}</pre>
    </div>
  );
}

export function LogList({ rows, empty, inTrace = false }: { rows: readonly LogRow[]; empty: string; inTrace?: boolean }) {
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const toggle = (id: string) =>
    setOpen((held) => {
      const next = new Set(held);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const columns: Array<ListColumn<LogRow>> = [
    {
      header: 'Entry',
      mobile: 'title',
      cell: (row) => (
        <button type="button" aria-expanded={open.has(row.id)} onClick={() => toggle(row.id)} className="flex min-w-0 items-start gap-1.5 text-left hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          {open.has(row.id) ? <ChevronDown className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /> : <ChevronRight className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />}
          <span className="line-clamp-3 min-w-0 break-all">{row.text}</span>
        </button>
      ),
    },
    { header: 'Time', cell: (row) => <span className="whitespace-nowrap tabular-nums">{second(row.at)}</span> },
    { header: 'Severity', mobile: 'aside', cell: (row) => <StatusBadge tone={TONE[row.severity] ?? 'neutral'}>{severityName(row.severity)}</StatusBadge> },
    { header: 'Kind', cell: (row) => row.kind },
    { header: 'Module', className: 'hidden 2xl:table-cell', mobile: 'omit', cell: (row) => row.module ?? 'Not known' },
    { header: 'Route', className: 'hidden 2xl:table-cell', mobile: 'omit', cell: (row) => (row.route ? <Address>{row.route}</Address> : 'None') },
    { header: 'Answer', align: 'right', cell: (row) => row.status ?? 'None' },
    { header: 'Took', align: 'right', cell: (row) => (row.ms === null ? 'None' : <span className="whitespace-nowrap">{duration(row.ms)}</span>) },
  ];
  return <DataList rows={[...rows]} columns={columns} dense expandedIds={open} renderExpanded={(row) => <Entry row={row} inTrace={inTrace} />} empty={<EmptyState title={empty} />} />;
}
