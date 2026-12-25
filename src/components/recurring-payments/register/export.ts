import { exportWorkbook, type ExcelColumn, type ExcelSheet } from '@/lib/report-excel';
import { downloadCsv, recurringDateOnly } from '@/lib/recurring-payments';
import { sourceOf, type RegisterContext } from './columns';
import { requestNoOf } from './expense-links';
import { standingText, voucherNumbers } from './expense-place';
import { holdersOf, registerTotals, rowOutstanding, timingOf, type RegisterRow } from './register-model';

/** Every field of the register, whichever columns are on screen. */
interface ExportColumn {
  header: string;
  width?: number;
  kind?: 'date' | 'money' | 'percent';
  value: (row: RegisterRow, context: RegisterContext) => string | number;
}

const COLUMNS: ExportColumn[] = [
  { header: 'Payment', width: 38, value: (row) => row.title },
  { header: 'Vendor', width: 34, value: (row) => row.vendorName },
  { header: 'Category', width: 22, value: (row) => row.category },
  { header: 'Project', width: 28, value: (row) => row.projectName || '' },
  { header: 'Department', width: 22, value: (row) => row.department || '' },
  { header: 'Branch', width: 18, value: (row) => row.branchName || '' },
  { header: 'Period from', kind: 'date', value: (row) => row.billingPeriodStart || '' },
  { header: 'Period to', kind: 'date', value: (row) => row.billingPeriodEnd || '' },
  { header: 'Due date', kind: 'date', value: (row) => row.dueDate || '' },
  { header: 'Status', width: 20, value: (row) => row.status },
  { header: 'Timing', width: 20, value: (row, { today }) => timingOf(row, today).text },
  { header: 'Stage', width: 24, value: (row, { steps }) => standingText(row, row.place, steps) },
  { header: 'With', width: 26, value: (row, { personName }) => holdersOf(row, personName) },
  { header: 'Owner', width: 24, value: (row, { personName }) => (row.assignedTo ? personName(row.assignedTo) : 'Unassigned') },
  { header: 'Bill number', width: 18, value: (row) => row.billNumber || '' },
  { header: 'Bill date', kind: 'date', value: (row) => row.billDate || row.billReceivedDate || '' },
  { header: 'Expected amount', kind: 'money', value: (row) => Number(row.expectedAmount || 0) },
  // Blank until a bill has come in: a 0 would read as a bill for nothing.
  { header: 'Bill amount', kind: 'money', value: (row) => (row.billAmount ? Number(row.billAmount) : '') },
  { header: 'Variance %', kind: 'percent', value: (row) => (row.billAmount ? Math.round(Number(row.variancePercent || 0) * 10) / 10 : '') },
  { header: 'Paid', kind: 'money', value: (row) => Number(row.paidAmount || 0) },
  { header: 'Outstanding', kind: 'money', value: rowOutstanding },
  { header: 'Request no.', width: 20, value: requestNoOf },
  { header: 'Reception no.', width: 18, value: (row) => row.expense?.receptionNo || '' },
  { header: 'Voucher', width: 20, value: (row) => voucherNumbers(row).join(', ') || (row.expense?.manualPaid ? 'Marked paid by hand' : '') },
  { header: 'Payment date', kind: 'date', value: (row) => row.paymentDate || '' },
  { header: 'Transaction reference', width: 24, value: (row) => row.transactionReference || '' },
  { header: 'Source', width: 12, value: sourceOf },
  { header: 'Payment ID', width: 30, value: (row) => row.id },
];

const MONEY = '#,##0.00';
const money = (header: string, key: string): ExcelColumn => ({ header, key, width: 16, numFmt: MONEY });

/** Excel's own date, at UTC midnight because that is how the workbook writer reads a Date. */
function excelDate(value: string) {
  const [year, month, day] = value.slice(0, 10).split('-').map(Number);
  return year && month && day ? new Date(Date.UTC(year, month - 1, day)) : value;
}

function groupSheet(rows: RegisterRow[], covers: string): ExcelSheet {
  const line = (group: string, name: string, members: RegisterRow[]) => {
    const totals = registerTotals(members);
    return { group, name, count: totals.count, expected: totals.expected, value: totals.value, paid: totals.paid, outstanding: totals.outstanding, overdue: totals.overdue };
  };
  const by = (group: string, nameOf: (row: RegisterRow) => string) => {
    const members = new Map<string, RegisterRow[]>();
    for (const row of rows) {
      const name = nameOf(row)?.trim() || 'Not recorded';
      const list = members.get(name);
      if (list) list.push(row);
      else members.set(name, [row]);
    }
    return [...members].map(([name, list]) => line(group, name, list)).sort((a, b) => b.value - a.value || a.name.localeCompare(b.name));
  };
  return {
    name: 'Totals',
    columns: [
      { header: 'Group', key: 'group', width: 14 },
      { header: 'Name', key: 'name', width: 44 },
      { header: 'Payments', key: 'count', width: 11 },
      money('Expected', 'expected'),
      money('Bill value', 'value'),
      money('Paid', 'paid'),
      money('Outstanding', 'outstanding'),
      money('Overdue', 'overdue'),
    ],
    rows: [
      line('All', covers, rows),
      ...by('Status', (row) => row.status),
      ...by('Category', (row) => row.category),
      ...by('Vendor', (row) => row.vendorName),
      { group: 'Note', name: 'Bill value is the bill, or the expected amount until one comes in. Cancelled, waived and rejected payments are counted but add no amount.' },
    ],
  };
}

const fileName = (extension: string) => `recurring-payments-${recurringDateOnly(new Date())}.${extension}`;

/** Exactly the rows given, with their totals on a second sheet. `covers` says which rows they are. */
export function exportRegisterExcel(rows: RegisterRow[], context: RegisterContext, covers: string) {
  return exportWorkbook(fileName('xlsx'), [
    {
      name: 'Payments',
      columns: COLUMNS.map((column) => ({
        header: column.header,
        key: column.header,
        width: column.width ?? 15,
        ...(column.kind === 'date' ? { numFmt: 'dd-mmm-yyyy' } : column.kind === 'money' ? { numFmt: MONEY } : column.kind === 'percent' ? { numFmt: '0.0' } : {}),
      })),
      rows: rows.map((row) =>
        Object.fromEntries(COLUMNS.map((column) => {
          const value = column.value(row, context);
          return [column.header, column.kind === 'date' && typeof value === 'string' && value ? excelDate(value) : value];
        })),
      ),
    },
    groupSheet(rows, covers),
  ]);
}

export function exportRegisterCsv(rows: RegisterRow[], context: RegisterContext) {
  downloadCsv(fileName('csv'), COLUMNS.map((column) => column.header), rows.map((row) => COLUMNS.map((column) => column.value(row, context))));
}
