'use client';

/**
 * The custom pivot, lifted out of the reports page so the report centre can offer it alongside the
 * fixed reports in the catalogue.
 *
 * Rows come in already filtered and enriched — the centre owns the scope and date controls, so the
 * pivot no longer fetches, no longer gates on permission, and no longer carries a date picker of
 * its own that could disagree with the one above it. What stayed is the pivot itself: the row and
 * column dimension pickers, the measure, the nested grouping and the saved layout.
 */

import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Settings2, Table as TableIcon } from 'lucide-react';
import { doc, getDoc, setDoc } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { useAuth } from '@/components/auth/AuthProvider';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableEmpty, TableFooter, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { TableCard } from '@/components/shared/table-card';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import type { PivotConfig } from '@/lib/types';
import { formatInr, type EnrichedExpense } from '@/lib/expenses-reports';
import {
  DEFAULT_PIVOT,
  PIVOT_COLUMN_FIELDS,
  PIVOT_MEASURES,
  PIVOT_ROW_FIELDS,
  buildPivot,
  pivotFieldLabel,
  savedPivot,
  type PivotHeading,
  type PivotRow,
} from '@/lib/expenses-pivot';
import { cn } from '@/lib/utils';

const SETTINGS_KEY = 'expenses_reports_pivot';

/**
 * The layout a person last chose, kept on their own settings. The report centre holds it, so its
 * Export button writes the pivot that is on the page.
 */
export function usePivotConfig(enabled: boolean): [PivotConfig, (change: (previous: PivotConfig) => PivotConfig) => void] {
  const { user } = useAuth();
  const userId = user?.id;
  const [config, setConfig] = useState<PivotConfig>(DEFAULT_PIVOT);

  useEffect(() => {
    if (!enabled || !userId) return;
    let cancelled = false;
    getDoc(doc(db, 'userSettings', userId))
      .then(snapshot => {
        const saved = savedPivot(snapshot.data()?.pivotPreferences?.[SETTINGS_KEY]);
        if (saved && !cancelled) setConfig(saved);
      })
      .catch(error => console.warn('The saved pivot layout could not be read:', error));
    return () => {
      cancelled = true;
    };
  }, [enabled, userId]);

  const change = useCallback(
    (next: (previous: PivotConfig) => PivotConfig) => {
      const changed = next(config);
      setConfig(changed);
      if (!userId) return;
      setDoc(doc(db, 'userSettings', userId), { pivotPreferences: { [SETTINGS_KEY]: changed } }, { merge: true })
        .catch(error => console.error('Failed to save pivot config:', error));
    },
    [config, userId],
  );

  return [config, change];
}

export function PivotReport({
  expenses,
  isLoading,
  config: pivotConfig,
  onConfigChange: setPivotConfig,
}: {
  expenses: EnrichedExpense[];
  isLoading?: boolean;
  config: PivotConfig;
  onConfigChange: (change: (previous: PivotConfig) => PivotConfig) => void;
}) {
  const pivot = useMemo(() => buildPivot(expenses, pivotConfig), [expenses, pivotConfig]);

  const handleRowConfigChange = (field: string) => {
    setPivotConfig(prev => ({
      ...prev,
      rows: prev.rows.includes(field) ? prev.rows.filter(r => r !== field) : [...prev.rows, field],
    }));
  };

  const handleColConfigChange = (field: string) => {
    setPivotConfig(prev => ({
      ...prev,
      columns: prev.columns.includes(field) ? prev.columns.filter(c => c !== field) : [...prev.columns, field],
    }));
  };

  // The report centre's one money formatter, so a pivot cell and the fixed report beside it read
  // the same figure the same way.
  const formatValue = (val: number) =>
    pivotConfig.value === 'amount' ? formatInr(val) : val.toLocaleString('en-IN');

  const sideHeading = pivotConfig.rows.map(pivotFieldLabel).join(' / ') || 'Summary';
  const withRowTotal = pivot.columns.length > 1;

  const renderRows = (rows: PivotRow[]): ReactNode[] =>
    rows.flatMap(row => [
      <TableRow
        key={row.id}
        // A top-level group row reads as a group; the tint encodes the hierarchy.
        className={cn(row.level === 0 && 'bg-slate-50 font-medium')}
      >
        <TableCell style={{ paddingLeft: `${row.level * 1.5 + 1}rem` }} className="whitespace-nowrap">
          {row.label}
        </TableCell>
        {pivot.columns.map(column => (
          <TableCell key={column.id} className="text-right tabular-nums">
            {formatValue(row.figures[column.id] ?? 0)}
          </TableCell>
        ))}
        {withRowTotal && <TableCell className="text-right font-medium tabular-nums">{formatValue(row.total)}</TableCell>}
      </TableRow>,
      ...renderRows(row.under),
    ]);

  const renderColumnHeaders = () => {
    if (pivotConfig.columns.length === 0) {
      return (
        <TableRow>
          <TableHead>{sideHeading}</TableHead>
          <TableHead className="text-right">Grand Total</TableHead>
        </TableRow>
      );
    }
    const depth = pivotConfig.columns.length;
    const atDepth = (headings: readonly PivotHeading[], level: number): PivotHeading[] =>
      level === 0 ? [...headings] : headings.flatMap(heading => atDepth(heading.under, level - 1));
    return pivotConfig.columns.map((field, level) => (
      <TableRow key={field}>
        {level === 0 && (
          <TableHead rowSpan={depth} className="align-bottom">
            {sideHeading}
          </TableHead>
        )}
        {atDepth(pivot.headings, level).map(heading => (
          <TableHead key={heading.id} colSpan={heading.span} className="text-center border-l">
            {heading.label}
          </TableHead>
        ))}
        {level === 0 && withRowTotal && (
          <TableHead rowSpan={depth} className="text-right align-bottom border-l">
            Row Total
          </TableHead>
        )}
      </TableRow>
    ));
  };

  return (
    <div className="space-y-4">
      {/* Config Card */}
      <Card className="border-border/60 bg-card/60 backdrop-blur-sm">
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-sm">
            <Settings2 className="h-4 w-4 text-muted-foreground" />
            Report Configuration
          </CardTitle>
          <CardDescription className="text-xs">What runs down the side, across the top and in the cells. The filters above decide which requests are in it.</CardDescription>
        </CardHeader>
        <CardContent className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="space-y-1.5">
            <Label className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">Rows</Label>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" className="w-full justify-between h-9 text-sm">
                  <span>{pivotConfig.rows.length > 0 ? `${pivotConfig.rows.length} selected` : 'Select Rows'}</span>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent className="w-56">
                <DropdownMenuLabel>Group Rows By</DropdownMenuLabel>
                <DropdownMenuSeparator />
                {PIVOT_ROW_FIELDS.map(opt => (
                  <DropdownMenuCheckboxItem
                    key={opt.value}
                    checked={pivotConfig.rows.includes(opt.value)}
                    onCheckedChange={() => handleRowConfigChange(opt.value)}
                    onSelect={e => e.preventDefault()}
                  >
                    {opt.label}
                  </DropdownMenuCheckboxItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>

          <div className="space-y-1.5">
            <Label className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">Columns</Label>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" className="w-full justify-between h-9 text-sm">
                  <span>{pivotConfig.columns.length > 0 ? `${pivotConfig.columns.length} selected` : 'Select Columns'}</span>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent className="w-56">
                <DropdownMenuLabel>Group Columns By</DropdownMenuLabel>
                <DropdownMenuSeparator />
                {PIVOT_COLUMN_FIELDS.map(opt => (
                  <DropdownMenuCheckboxItem
                    key={opt.value}
                    checked={pivotConfig.columns.includes(opt.value)}
                    onCheckedChange={() => handleColConfigChange(opt.value)}
                    onSelect={e => e.preventDefault()}
                  >
                    {opt.label}
                  </DropdownMenuCheckboxItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>

          <div className="space-y-1.5">
            <Label className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">Values (Measure)</Label>
            <Select value={pivotConfig.value} onValueChange={value => setPivotConfig(prev => ({ ...prev, value }))}>
              <SelectTrigger className="h-9 text-sm"><SelectValue /></SelectTrigger>
              <SelectContent>
                {PIVOT_MEASURES.map(opt => <SelectItem key={opt.value} value={opt.value}>{opt.label}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>

          {/* No date picker here — the report centre above owns scope and period for every
              report, and a second one on this card could only ever disagree with it. */}
        </CardContent>
      </Card>

      {/* Pivot Table */}
      {pivotConfig.rows.length === 0 && pivotConfig.columns.length === 0 ? (
        <Card className="border-border/60 bg-card/60 backdrop-blur-sm">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-sm"><TableIcon className="h-4 w-4 text-muted-foreground" />Grand Total</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-3xl font-bold text-primary">{formatValue(pivot.total)}</p>
            <p className="text-xs text-muted-foreground mt-1">Select at least one row or column dimension to see the pivot breakdown above.</p>
          </CardContent>
        </Card>
      ) : (
        <TableCard icon={TableIcon} title="Pivot Summary">
            {isLoading ? (
              <div className="p-6"><Skeleton className="h-80 w-full" /></div>
            ) : (
                <Table>
                  <TableHeader>
                    {renderColumnHeaders()}
                  </TableHeader>
                  <TableBody>
                    {pivot.rows.length > 0 ? (
                      renderRows(pivot.rows)
                    ) : (
                      <TableEmpty colSpan={(pivot.columns.length || 1) + 2}>
                        {expenses.length ? 'Select at least one field for rows.' : 'No requests in this selection.'}
                      </TableEmpty>
                    )}
                  </TableBody>
                  {/* Grand Total Row */}
                  <TableFooter>
                    <TableRow>
                      <TableCell>Grand Total</TableCell>
                      {pivot.columns.map(column => (
                        <TableCell key={column.id} className="text-right tabular-nums">
                          {formatValue(pivot.figures[column.id] ?? 0)}
                        </TableCell>
                      ))}
                      {withRowTotal && <TableCell className="text-right tabular-nums">{formatValue(pivot.total)}</TableCell>}
                    </TableRow>
                  </TableFooter>
                </Table>
            )}
        </TableCard>
      )}
    </div>
  );
}
