'use client';

/**
 * A table, chart or record under an answer, sized for the chat: a few columns and the first rows, with
 * a button that opens the whole of it in full screen.
 */

import { useMemo, useState, type ReactNode } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { BarChart3, ChevronRight, Maximize2, Table2 } from 'lucide-react';
import { StatusBadge } from '@/components/shared/status-badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import {
  cellText, chartChoices, chartData, compactColumns, isNumeric, valueText, type AnswerView, type RecordView, type TableView, type ViewColumn, type ViewRow,
} from '@/lib/app-data/views';
import { cn } from '@/lib/utils';

const waiting = <Skeleton className="h-48 w-full" />;
export const LazyAnswerChart = dynamic(() => import('./answer-chart').then((m) => m.AnswerChart), { ssr: false, loading: () => waiting });
const AnswerViewDialog = dynamic(() => import('./answer-view-dialog').then((m) => m.AnswerViewDialog), { ssr: false });

/** One cell as the app writes it elsewhere: the name links to its record, a status is a badge. */
export function ViewCell({ view, row, column, small = false, onOpenRecord }: { view: TableView; row: ViewRow; column: ViewColumn; /** In the chat's narrow table. */ small?: boolean; onOpenRecord: () => void }) {
  const said = cellText(view, row, column);
  if (column.key === view.name && row.href) {
    return (
      <Link href={row.href} onClick={onOpenRecord} className="font-medium text-primary underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        {said}
      </Link>
    );
  }
  if (column.key === 'status' && said !== '—') return <StatusBadge status={said} className={small ? 'px-1.5 py-0 text-[11px]' : undefined}>{said}</StatusBadge>;
  return <>{said}</>;
}

function Frame({ title, detail, actions, children }: { title: string; detail: string; actions: ReactNode; children: ReactNode }) {
  return (
    <section aria-label={title} className="min-w-0 overflow-hidden rounded-xl border border-border bg-card">
      <header className="flex items-center gap-2 border-b border-border py-2 pl-3 pr-1.5">
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-sm font-semibold text-foreground" title={title}>{title}</h3>
          <p className="truncate text-xs text-muted-foreground">{detail}</p>
        </div>
        <div className="flex shrink-0 items-center">{actions}</div>
      </header>
      {children}
    </section>
  );
}

function RecordCard({ view, wide, onOpenRecord }: { view: RecordView; wide: boolean; onOpenRecord: () => void }) {
  return (
    <Frame
      title={view.title}
      detail={view.source}
      actions={
        view.href ? (
          <Button asChild variant="ghost" size="sm" className="h-10">
            <Link href={view.href} onClick={onOpenRecord}>
              Open
              <ChevronRight className="ml-1 h-4 w-4" aria-hidden="true" />
            </Link>
          </Button>
        ) : null
      }
    >
      <dl className={cn('grid grid-cols-1 text-sm', wide && 'sm:grid-cols-2')}>
        {view.fields.map((field) => (
          <div key={field.label} className="flex items-baseline justify-between gap-3 border-b border-border/60 px-3 py-1.5 last:border-b-0">
            <dt className="shrink-0 text-xs text-muted-foreground">{field.label}</dt>
            <dd className={cn('min-w-0 break-words text-right font-medium', isNumeric(field.type) && 'tabular-nums')}>
              {field.label === 'Status' ? <StatusBadge status={valueText(field.value, field.type)}>{valueText(field.value, field.type)}</StatusBadge> : valueText(field.value, field.type)}
            </dd>
          </div>
        ))}
      </dl>
    </Frame>
  );
}

function TableCardView({ view, wide, onOpenRecord }: { view: TableView; wide: boolean; onOpenRecord: () => void }) {
  const choices = useMemo(() => chartChoices(view), [view]);
  const by = choices.by[0];
  const measure = choices.measures[0];
  const canChart = Boolean(by && measure);
  const [as, setAs] = useState<'table' | 'chart'>(canChart ? view.first : 'table');
  const [isOpen, setIsOpen] = useState(false);
  const [everOpened, setEverOpened] = useState(false);

  const columns = compactColumns(view, wide ? 8 : 4);
  const most = wide ? 12 : 6;
  const rows = view.rows.slice(0, most);
  const data = useMemo(() => (by && measure ? chartData(view, by.key, measure, 'month', 8) : null), [view, by, measure]);
  const open = () => { setIsOpen(true); setEverOpened(true); };
  const count = `${view.matched} ${view.grouped ? (view.matched === 1 ? 'group' : 'groups') : view.matched === 1 ? 'record' : 'records'}`;
  const totals = columns.some((column) => view.totals[column.key] !== undefined);

  return (
    <Frame
      title={view.title}
      detail={as === 'chart' && by && measure ? `${measure.label} by ${by.label.toLowerCase()}` : `${count} · ${view.source}`}
      actions={
        <>
          {canChart && (
            <Button variant="ghost" size="icon" className="h-10 w-10" onClick={() => setAs(as === 'chart' ? 'table' : 'chart')} aria-label={as === 'chart' ? 'Show as a table' : 'Show as a chart'} title={as === 'chart' ? 'Table' : 'Chart'}>
              {as === 'chart' ? <Table2 className="h-4 w-4" aria-hidden="true" /> : <BarChart3 className="h-4 w-4" aria-hidden="true" />}
            </Button>
          )}
          <Button variant="ghost" size="icon" className="h-10 w-10" onClick={open} aria-label={`Open ${view.title} in full screen`} title="Full screen">
            <Maximize2 className="h-4 w-4" aria-hidden="true" />
          </Button>
        </>
      }
    >
      {as === 'chart' && data ? (
        <div className="px-2 py-2.5">
          <LazyAnswerChart data={data} title={view.title} />
        </div>
      ) : (
        <Table className="text-xs">
          <TableHeader>
            <TableRow>
              {columns.map((column) => (
                <TableHead key={column.key} className={cn('h-8 px-2 normal-case tracking-normal', isNumeric(column.type) && 'text-right')}>{column.label}</TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row, index) => (
              <TableRow key={row.ref || index}>
                {columns.map((column) => (
                  <TableCell key={column.key} className={cn('px-2 py-1.5 align-top', isNumeric(column.type) ? 'whitespace-nowrap text-right tabular-nums' : column.type === 'date' ? 'whitespace-nowrap' : 'min-w-16 max-w-56 break-words')}>
                    <ViewCell view={view} row={row} column={column} small onOpenRecord={onOpenRecord} />
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
          {totals && view.matched > 1 && (
            <TableFooter>
              <TableRow>
                {columns.map((column, index) => (
                  <TableCell key={column.key} className={cn('whitespace-nowrap px-2 py-1.5', isNumeric(column.type) && 'text-right tabular-nums')}>
                    {index === 0 ? 'Total' : view.totals[column.key] !== undefined ? valueText(view.totals[column.key], column.type) : ''}
                  </TableCell>
                ))}
              </TableRow>
            </TableFooter>
          )}
        </Table>
      )}
      {as === 'table' && (view.matched > rows.length || view.columns.length > columns.length) && (
        <button
          type="button"
          onClick={open}
          className="flex min-h-10 w-full items-center justify-center gap-1.5 border-t border-border px-3 text-xs font-medium text-primary transition-colors hover:bg-primary/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          {view.matched > rows.length ? `See all ${view.matched}` : `See all ${view.columns.length} columns`}
          <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      )}
      {everOpened && <AnswerViewDialog view={view} open={isOpen} onOpenChange={setIsOpen} startAs={as} onOpenRecord={onOpenRecord} />}
    </Frame>
  );
}

export function AnswerViewCard({ view, wide, onOpenRecord }: { view: AnswerView; wide: boolean; onOpenRecord: () => void }) {
  return view.kind === 'record' ? <RecordCard view={view} wide={wide} onOpenRecord={onOpenRecord} /> : <TableCardView view={view} wide={wide} onOpenRecord={onOpenRecord} />;
}
