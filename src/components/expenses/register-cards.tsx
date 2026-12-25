'use client';

/**
 * Both Expenses registers on a phone: a card for each request, its number and stage, the party, the
 * money, the day and the project, then what can be done with it. Pressing the number opens the
 * details, as in the table. A column Settings has hidden is hidden here too; the rest are in the
 * details. A long register comes forty at a time.
 */

import { useState, type ReactNode } from 'react';
import { Eye } from 'lucide-react';
import { RequestNoCell, StageCell } from '@/components/expenses/expense-details-dialog';
import { DayCell, NameCell, RegisterCell } from '@/components/expenses/register-cells';
import { DataList, type ListColumn } from '@/components/shared/data-list';
import { Button } from '@/components/ui/button';
import type { FigureRow } from '@/lib/expenses-figures';
import type { DailyRequisitionEntry, ExpenseRequest } from '@/lib/types';

type Row = FigureRow<ExpenseRequest, DailyRequisitionEntry>;

/** Cards drawn at first, and added by each press of the button under them. */
const PAGE = 40;

export function RegisterCards({
  rows,
  visible,
  unavailable,
  onOpen,
  actions,
  projectNote,
}: {
  rows: readonly Row[];
  /** The register's visible columns. */
  visible: readonly string[];
  /** Daily Requisition could not be read. */
  unavailable: boolean;
  onOpen: (expense: ExpenseRequest) => void;
  /** Buttons beside Details, for a request that has any. */
  actions?: (row: Row) => ReactNode;
  /** A mark after the project's name. */
  projectNote?: (row: Row) => ReactNode;
}) {
  const [limit, setLimit] = useState(PAGE);
  const left = rows.length - limit;

  const figure = (column: string): ListColumn<Row & { id: string }> => ({
    header: column,
    cell: row => <RegisterCell column={column} entry={row} unavailable={unavailable} />,
  });
  const columns: Array<ListColumn<Row & { id: string }> & { column: string }> = [
    { column: 'Request No', header: 'Request No', mobile: 'title', cell: row => <RequestNoCell expense={row.expense} onOpen={onOpen} /> },
    {
      column: 'Name of the party',
      header: 'Party',
      mobile: 'title',
      cell: row => <NameCell text={row.expense.partyName} className="text-[13px] font-medium text-foreground" />,
    },
    { column: 'Stage', header: 'Stage', mobile: 'title', cell: row => <StageCell requisition={row.requisition} unavailable={unavailable} /> },
    { column: 'Amount', ...figure('Amount') },
    { column: 'Paid', ...figure('Paid') },
    { column: 'Balance', ...figure('Balance') },
    { column: 'Timestamp', header: 'Raised on', cell: row => <DayCell value={row.expense.createdAt} /> },
    { column: 'Department', ...figure('Department') },
    {
      column: 'Project Name',
      header: 'Project',
      cell: row => <NameCell text={row.project}>{projectNote?.(row)}</NameCell>,
    },
    {
      column: 'Request No',
      header: 'Actions',
      mobile: 'footer',
      cell: row => (
        <>
          <Button type="button" variant="outline" size="sm" className="gap-1 text-xs" onClick={() => onOpen(row.expense)}>
            <Eye className="h-3 w-3" aria-hidden="true" /> Details
          </Button>
          {actions?.(row)}
        </>
      ),
    },
  ];
  return (
    <>
      <DataList
        cardsOnly
        rows={rows.slice(0, limit).map(row => ({ ...row, id: row.expense.id }))}
        columns={columns.filter(({ column }) => visible.includes(column))}
      />
      {left > 0 && (
        <Button type="button" variant="outline" className="mt-2.5 min-h-11 w-full" onClick={() => setLimit(n => n + PAGE)}>
          Show {Math.min(PAGE, left)} more of the {left} left
        </Button>
      )}
    </>
  );
}
