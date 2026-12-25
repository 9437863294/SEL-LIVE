import type { ExcelSheet } from '@/lib/report-excel';
import { currency } from '@/lib/recurring-payments';
import { masterHref, paymentHref, type DueItem } from '../route-reports/due-items';
import type { WhoHolds, WorkingDays } from '../route-reports/use-due-data';
import { toneOf, type CalendarDay } from './calendar-model';
import { buildIcs, type IcsDayEvent } from './ics';

/** What the calendar shows, as an Excel workbook and as a file other calendars can open. */

const excelDay = (date: string) => new Date(`${date}T00:00:00Z`);
const DATE = 'dd-mmm-yyyy';
const MONEY = '#,##0.00';

export function calendarSheets(days: readonly CalendarDay[], who: WhoHolds, calendar: WorkingDays): ExcelSheet[] {
  return [
    {
      name: 'Payments',
      columns: [
        { header: 'Due date', key: 'due', width: 14, numFmt: DATE },
        { header: 'Payment', key: 'title', width: 38 },
        { header: 'Vendor', key: 'vendor', width: 30 },
        { header: 'Category', key: 'category', width: 22 },
        { header: 'Amount', key: 'amount', width: 16, numFmt: MONEY },
        { header: 'Paid', key: 'paid', width: 16, numFmt: MONEY },
        { header: 'Still owed', key: 'owed', width: 16, numFmt: MONEY },
        { header: 'Status', key: 'status', width: 20 },
        { header: 'Amount is', key: 'basis', width: 12 },
        { header: 'Where it is', key: 'step', width: 24 },
        { header: 'With', key: 'holder', width: 26 },
        { header: 'Owner', key: 'owner', width: 22 },
        { header: 'Project', key: 'project', width: 30 },
        { header: 'Department', key: 'department', width: 24 },
        { header: 'Branch', key: 'branch', width: 18 },
        { header: 'Bill no.', key: 'billNumber', width: 16 },
      ],
      rows: days.flatMap((day) =>
        day.items.map((item) => ({
          due: excelDay(item.dueDate),
          title: item.title,
          vendor: item.vendorName,
          category: item.category,
          amount: item.amount,
          paid: item.payment ? Number(item.payment.paidAmount || 0) : null,
          owed: item.owed,
          status: item.planned ? 'Planned, not raised yet' : item.status,
          basis: item.basis,
          step: who.stepOf(item.payment),
          holder: who.holderText(item.payment),
          owner: who.personName(item.assignedTo),
          project: item.projectName || '',
          department: item.department || '',
          branch: item.branchName || '',
          billNumber: item.billNumber || '',
        })),
      ),
    },
    {
      name: 'Day totals',
      columns: [
        { header: 'Date', key: 'date', width: 14, numFmt: DATE },
        { header: 'Payments', key: 'count', width: 11 },
        { header: 'Total due', key: 'total', width: 18, numFmt: MONEY },
        { header: 'Still owed', key: 'owed', width: 18, numFmt: MONEY },
        { header: 'Holiday', key: 'holiday', width: 26 },
      ],
      rows: days.map((day) => ({
        date: excelDay(day.date),
        count: day.items.length,
        total: day.total,
        owed: day.items.reduce((sum, item) => sum + item.owed, 0),
        holiday: calendar.holidayOn(day.date) || (calendar.isDayOff(day.date) ? 'Day off' : ''),
      })),
    },
  ];
}

function icsEvent(item: DueItem, origin: string): IcsDayEvent {
  return {
    // A planned cycle gets its payment's own id once raised, so it is a different event then.
    uid: `${item.id.replace(/[^a-zA-Z0-9_-]/g, '_')}@recurring-payments`,
    date: item.dueDate,
    summary: `${currency(item.amount)} ${item.title}${item.planned ? ' (planned)' : ''}`,
    description: [
      `Vendor: ${item.vendorName || 'Not recorded'}`,
      `Category: ${item.category || 'Not recorded'}`,
      `Status: ${item.planned ? 'Planned, not raised yet' : item.status}`,
      ...(item.owed > 0 && item.owed !== item.amount ? [`Still owed: ${currency(item.owed)}`] : []),
      ...(item.projectName ? [`Project: ${item.projectName}`] : []),
    ].join('\n'),
    category: item.category || undefined,
    url: `${origin}${item.payment ? paymentHref(item.payment.id) : item.cycle ? masterHref(item.cycle.masterId) : '/recurring-payments/calendar'}`,
    tentative: item.planned,
    cancelled: toneOf(item) === 'voided',
  };
}

export function downloadIcs(filename: string, items: readonly DueItem[]) {
  const text = buildIcs('Recurring payments', items.filter((item) => item.dueDate).map((item) => icsEvent(item, window.location.origin)), new Date());
  const anchor = document.createElement('a');
  anchor.href = URL.createObjectURL(new Blob([text], { type: 'text/calendar;charset=utf-8' }));
  anchor.download = filename;
  anchor.click();
  // Revoked at once, some browsers have not started reading it yet.
  setTimeout(() => URL.revokeObjectURL(anchor.href), 1000);
}
