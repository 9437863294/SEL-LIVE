'use client';

/**
 * An answer's table in full screen: every row and column, searched and sorted, or drawn as a chart by
 * whatever the person picks, and taken away as Excel or on paper.
 */

import { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown, BarChart3, Columns3, FileSpreadsheet, Loader2, Printer, Search, Table2 } from 'lucide-react';
import { ClampedText } from '@/components/shared/clamped-text';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableEmpty, TableFooter, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useToast } from '@/hooks/use-toast';
import type { DateStep } from '@/lib/app-data/engine';
import { cellText, chartChoices, chartData, excelSheet, filterRows, isNumeric, sortRows, sumRows, valueText, type TableView, type ViewColumn } from '@/lib/app-data/views';
import { openPrintWindow } from '@/lib/open-print-window';
import { slugify } from '@/lib/print-table-report';
import { cn } from '@/lib/utils';
import { LazyAnswerChart, ViewCell } from './answer-view';

const STEPS: { value: DateStep; label: string }[] = [
  { value: 'day', label: 'Day' }, { value: 'month', label: 'Month' }, { value: 'quarter', label: 'Quarter' }, { value: 'financial_year', label: 'Financial year' },
];
/** Text longer than this is held to two lines, with the whole of it on hover or tap. */
const LONG_TEXT = 60;

function Pick({ id, label, value, onChange, options }: { id: string; label: string; value: string; onChange: (value: string) => void; options: readonly { value: string; label: string }[] }) {
  return (
    <div className="flex min-w-0 items-center gap-2">
      <Label htmlFor={id} className="shrink-0 text-xs text-muted-foreground">{label}</Label>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger id={id} className="h-10 w-44 min-w-0 text-left"><SelectValue /></SelectTrigger>
        <SelectContent>{options.map((option) => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}</SelectContent>
      </Select>
    </div>
  );
}

export function AnswerViewDialog({
  view,
  open,
  onOpenChange,
  startAs,
  onOpenRecord,
}: {
  view: TableView;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  startAs: 'table' | 'chart';
  onOpenRecord: () => void;
}) {
  const { toast } = useToast();
  const choices = useMemo(() => chartChoices(view), [view]);
  const canChart = choices.by.length > 0 && choices.measures.length > 0;
  const [picked, setPicked] = useState<'table' | 'chart' | null>(null);
  const as = canChart ? picked ?? startAs : 'table';
  const [typed, setTyped] = useState('');
  const [sort, setSort] = useState<{ key: string; descending: boolean } | null>(null);
  const [shown, setShown] = useState<string[]>(view.shown);
  const [by, setBy] = useState(choices.by[0]?.key ?? '');
  const [measureKey, setMeasureKey] = useState(choices.measures[0]?.key ?? '');
  const [step, setStep] = useState<DateStep>('month');
  const [isSaving, setIsSaving] = useState(false);

  // The name always stays: it is what a row is, and the link to its record.
  const columns = view.columns.filter((column) => column.key === view.name || shown.includes(column.key));
  const rows = useMemo(() => {
    const found = filterRows(view, view.rows, typed);
    return sort ? sortRows(found, sort.key, sort.descending) : found;
  }, [view, typed, sort]);
  const narrowed = typed.trim() !== '';
  const totals = narrowed ? sumRows(view, rows) : view.totals;
  const cut = view.rows.length < view.matched;
  const byColumn = choices.by.find((column) => column.key === by) ?? choices.by[0];
  const measure = choices.measures.find((column) => column.key === measureKey) ?? choices.measures[0];
  const data = useMemo(() => (as === 'chart' && byColumn && measure ? chartData(view, byColumn.key, measure, step, 20) : null), [as, view, byColumn, measure, step]);
  const said = narrowed ? `${rows.length} of ${view.matched}` : String(view.matched);

  const sortBy = (column: ViewColumn) => setSort((before) => (before?.key === column.key ? { key: column.key, descending: !before.descending } : { key: column.key, descending: isNumeric(column.type) }));
  const openRecord = () => { onOpenChange(false); onOpenRecord(); };

  const excel = async () => {
    setIsSaving(true);
    try {
      const { exportWorkbook } = await import('@/lib/report-excel');
      await exportWorkbook(`${slugify(view.title) || 'answer'}.xlsx`, [excelSheet(view, columns, rows)]);
    } catch {
      toast({ title: 'The Excel file could not be made', description: 'Try again.', variant: 'destructive' });
    }
    setIsSaving(false);
  };
  const print = () => {
    const opened = openPrintWindow({
      title: view.title,
      subtitle: view.source,
      ...(narrowed ? { meta: [{ label: 'Search', value: typed.trim() }] } : {}),
      columns: columns.map((column) => ({ key: column.key, label: column.label, align: isNumeric(column.type) ? 'right' as const : 'left' as const })),
      rows: rows.map((row) => Object.fromEntries(columns.map((column) => [column.key, cellText(view, row, column)]))),
      totals: Object.fromEntries(columns.flatMap((column) => (totals[column.key] === undefined ? [] : [[column.key, valueText(totals[column.key], column.type)]]))),
      ...(cut ? { footNote: `The first ${view.rows.length} of ${view.matched}.` } : {}),
    });
    if (!opened) toast({ title: 'The print window was blocked', description: 'Allow pop-ups for this site and try again.', variant: 'destructive' });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="full" className="h-[95vh] gap-3 p-4 sm:p-6">
        <DialogHeader className="pr-24">
          <DialogTitle className="truncate leading-normal">{view.title}</DialogTitle>
          <DialogDescription>
            {view.source} · {said} {view.grouped ? 'groups' : 'records'}
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap items-center gap-2">
          {canChart && (
            <Tabs value={as} onValueChange={(value) => setPicked(value as 'table' | 'chart')}>
              <TabsList>
                <TabsTrigger value="table"><Table2 className="mr-1.5 h-4 w-4" aria-hidden="true" />Table</TabsTrigger>
                <TabsTrigger value="chart"><BarChart3 className="mr-1.5 h-4 w-4" aria-hidden="true" />Chart</TabsTrigger>
              </TabsList>
            </Tabs>
          )}
          {as === 'table' ? (
            <>
              <div className="relative min-w-40 flex-1 sm:max-w-xs">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                <Input value={typed} onChange={(event) => setTyped(event.target.value)} placeholder="Search in this table" aria-label="Search in this table" className="h-10 pl-9" />
              </div>
              <div className="ml-auto flex items-center gap-2">
                {!view.grouped && (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="outline" className="h-10 px-3" aria-label="Choose columns">
                        <Columns3 className="h-4 w-4 sm:mr-2" aria-hidden="true" />
                        <span className="hidden sm:inline">Columns</span>
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="max-h-80 overflow-y-auto">
                      {view.columns.filter((column) => column.key !== view.name).map((column) => (
                        <DropdownMenuCheckboxItem
                          key={column.key}
                          checked={shown.includes(column.key)}
                          onCheckedChange={(checked) => setShown((before) => (checked ? [...before, column.key] : before.filter((key) => key !== column.key)))}
                          onSelect={(event) => event.preventDefault()}
                        >
                          {column.label}
                        </DropdownMenuCheckboxItem>
                      ))}
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
                <Button variant="outline" className="h-10 px-3" onClick={print} disabled={!rows.length} aria-label="Print">
                  <Printer className="h-4 w-4 sm:mr-2" aria-hidden="true" />
                  <span className="hidden sm:inline">Print</span>
                </Button>
                <Button variant="outline" className="h-10 px-3" onClick={() => void excel()} disabled={!rows.length || isSaving} aria-label="Download as Excel">
                  {isSaving ? <Loader2 className="h-4 w-4 animate-spin sm:mr-2" aria-hidden="true" /> : <FileSpreadsheet className="h-4 w-4 sm:mr-2" aria-hidden="true" />}
                  <span className="hidden sm:inline">Excel</span>
                </Button>
              </div>
            </>
          ) : (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              {choices.measures.length > 1 && measure && <Pick id="answer-measure" label="Show" value={measure.key} onChange={setMeasureKey} options={choices.measures.map((column) => ({ value: column.key, label: column.label }))} />}
              {choices.by.length > 1 && byColumn && <Pick id="answer-by" label="By" value={byColumn.key} onChange={setBy} options={choices.by.map((column) => ({ value: column.key, label: column.label }))} />}
              {!view.grouped && byColumn?.type === 'date' && <Pick id="answer-step" label="Every" value={step} onChange={(value) => setStep(value as DateStep)} options={STEPS} />}
            </div>
          )}
        </div>

        {cut && (
          <p className="text-xs text-muted-foreground">
            The first {view.rows.length} of {view.matched} are here; the total covers them all. Ask a narrower question for the rest.
          </p>
        )}

        {as === 'chart' && data ? (
          <DialogBody>
            <LazyAnswerChart data={data} title={view.title} large />
          </DialogBody>
        ) : (
          <Table stickyHeader containerClassName="min-h-0 flex-1 rounded-lg border border-border">
            <TableHeader>
              <TableRow>
                {columns.map((column) => {
                  const mine = sort?.key === column.key;
                  const Arrow = !mine ? ArrowUpDown : sort.descending ? ArrowDown : ArrowUp;
                  return (
                    <TableHead key={column.key} aria-sort={mine ? (sort.descending ? 'descending' : 'ascending') : 'none'} className={cn(isNumeric(column.type) && 'text-right')}>
                      <button
                        type="button"
                        onClick={() => sortBy(column)}
                        className="inline-flex min-h-8 items-center gap-1 rounded uppercase tracking-wide focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        {column.label}
                        <Arrow className={cn('h-3 w-3', !mine && 'opacity-40')} aria-hidden="true" />
                      </button>
                    </TableHead>
                  );
                })}
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.length === 0 ? (
                <TableEmpty colSpan={columns.length}>Nothing in this table matches “{typed.trim()}”.</TableEmpty>
              ) : (
                rows.map((row, index) => (
                  <TableRow key={row.ref || index}>
                    {columns.map((column) => {
                      const long = column.type === 'text' && column.key !== view.name && column.key !== 'status' && String(row.values[column.key] ?? '').length > LONG_TEXT;
                      return (
                        <TableCell key={column.key} className={cn('align-top', isNumeric(column.type) ? 'whitespace-nowrap text-right tabular-nums' : column.type === 'date' ? 'whitespace-nowrap' : 'min-w-28 max-w-80 break-words')}>
                          {long ? <ClampedText text={String(row.values[column.key])} lines={2} /> : <ViewCell view={view} row={row} column={column} onOpenRecord={openRecord} />}
                        </TableCell>
                      );
                    })}
                  </TableRow>
                ))
              )}
            </TableBody>
            {rows.length > 1 && columns.some((column) => totals[column.key] !== undefined) && (
              <TableFooter className="sticky bottom-0">
                <TableRow>
                  {columns.map((column, index) => (
                    <TableCell key={column.key} className={cn('whitespace-nowrap', isNumeric(column.type) && 'text-right tabular-nums')}>
                      {index === 0 ? `Total of ${said}` : totals[column.key] !== undefined ? valueText(totals[column.key], column.type) : ''}
                    </TableCell>
                  ))}
                </TableRow>
              </TableFooter>
            )}
          </Table>
        )}
      </DialogContent>
    </Dialog>
  );
}
