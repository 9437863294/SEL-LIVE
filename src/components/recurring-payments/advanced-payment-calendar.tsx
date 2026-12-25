'use client';

/**
 * The payment calendar: a month, a week or an agenda of everything due — the payments already raised
 * and, dashed, the cycles masters will raise later, so next month is not an empty page.
 *
 * `?view=month|week|agenda` and `?date=2027-01-05` open it at a view and a day; the report filters
 * (`category`, `vendor`, `project`, `status`…) work here too.
 */

import { Suspense, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { CalendarDays, CalendarPlus, ChevronLeft, ChevronRight, Download, FileSpreadsheet, Info, Loader2, Printer } from 'lucide-react';
import { useAuth } from '@/components/auth/AuthProvider';
import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useIsMobile } from '@/hooks/use-mobile';
import { useToast } from '@/hooks/use-toast';
import { useAuthorization } from '@/hooks/useAuthorization';
import { currency } from '@/lib/recurring-payments';
import { VOIDED_PAYMENT_STATUSES, addDaysTo, formatDay } from '@/lib/recurring-payments-analytics';
import { exportWorkbook } from '@/lib/report-excel';
import { CalendarLegend, DayList } from './calendar/calendar-parts';
import { DayDialog, EventDialog } from './calendar/calendar-dialogs';
import { calendarSheets, downloadIcs } from './calendar/calendar-export';
import { CALENDAR_VIEWS, daysOf, figuresOf, spanOf, toneOf, weeksOf, type CalendarSpan, type CalendarView } from './calendar/calendar-model';
import { MonthGrid, PhoneMonth, WeekGrid } from './calendar/calendar-views';
import { PeriodNav } from './calendar/period-nav';
import { CalendarPrintSheet } from './calendar/print-sheet';
import { ReportErrorBanner, ReportLoading } from './report-ui';
import { ReportNote } from './route-reports/report-table';
import { itemFromPayment, scopeFromQuery, type DueItem } from './route-reports/due-items';
import { FilterSwitch, ScopeFilterCard, useScopeFilters } from './route-reports/scope-filters';
import { usePlannedItems, usePrinting, useWhoHolds, useWorkingDays } from './route-reports/use-due-data';
import { RpEmpty, RpStatStrip, useRpSeries } from './rp-ui';
import { useObligations, useToday } from './use-rp-data';

/** How far the agenda looks: the month picked above, the days ahead, or every payment there is. */
type AgendaRange = 'month' | 'next30' | 'all';

const AGENDA_PAGE = 50;
/** "All dates" has no end, and neither has a schedule: planned cycles stop a year from today. */
const ALL_DATES_PLANNED_DAYS = 365;

const isDate = (value: string | null): value is string => Boolean(value && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(new Date(`${value}T00:00:00`).getTime()));
const counted = (count: number, noun = 'payment') => `${count} ${noun}${count === 1 ? '' : 's'}`;

function PaymentCalendar({ params }: { params: URLSearchParams }) {
  const { user } = useAuth();
  const { can } = useAuthorization();
  const { toast } = useToast();
  const isMobile = useIsMobile();
  const printing = usePrinting();
  const series = useRpSeries();
  const { today } = useToday();
  const { rows, all, loading, error } = useObligations();
  const calendar = useWorkingDays();
  const who = useWhoHolds();

  // On a phone the agenda comes first; whichever view is then chosen stays.
  const [chosenView, setChosenView] = useState<CalendarView | null>(() => CALENDAR_VIEWS.find((entry) => entry === params.get('view')) ?? null);
  const view = chosenView ?? (isMobile ? 'agenda' : 'month');
  const [date, setDate] = useState(() => {
    const asked = params.get('date');
    return isDate(asked) ? asked : today;
  });
  const [agendaRange, setAgendaRange] = useState<AgendaRange>('month');
  const [withPlanned, setWithPlanned] = useState(() => params.get('planned') !== '0');
  const [startScope] = useState(() => scopeFromQuery(params));
  const [withVoided, setWithVoided] = useState(() => VOIDED_PAYMENT_STATUSES.some((status) => status === startScope.status));
  const [opened, setOpened] = useState<DueItem | null>(null);
  const [openedDay, setOpenedDay] = useState('');
  const [paging, setPaging] = useState({ key: '', page: 1 });
  const [exporting, setExporting] = useState(false);

  const span = useMemo<CalendarSpan>(() => {
    if (view === 'week') return spanOf('week', date);
    if (view === 'agenda' && agendaRange === 'next30') return { from: today, to: addDaysTo(today, 30), title: 'Next 30 days' };
    if (view === 'agenda' && agendaRange === 'all') return { from: '', to: '', title: 'All dates' };
    return spanOf('month', date);
  }, [view, date, agendaRange, today]);

  // Only from today on: a cycle that should have been raised in the past and never was is a gap in
  // the register (the Payment Tracker shows those), not a payment to come.
  const planned = usePlannedItems(all, span.from > today ? span.from : today, span.to || addDaysTo(today, ALL_DATES_PLANNED_DAYS), calendar.isWorkingDay);

  const choices = useMemo(() => {
    const raised = rows.map(itemFromPayment).filter((item) => withVoided || toneOf(item) !== 'voided');
    return withPlanned ? [...raised, ...planned.items] : raised;
  }, [rows, planned.items, withPlanned, withVoided]);
  const scope = useScopeFilters(choices, startScope);
  const { matches } = scope;
  const items = useMemo(
    () => choices.filter((item) => matches(item) && Boolean(item.dueDate) && (!span.from || (item.dueDate >= span.from && item.dueDate <= span.to))),
    [choices, matches, span],
  );
  const days = useMemo(() => daysOf(items), [items]);
  const dayMap = useMemo(() => new Map(days.map((day) => [day.date, day])), [days]);
  const figures = useMemo(() => figuresOf(items), [items]);

  const agendaKey = JSON.stringify([span, scope.filters, withPlanned, withVoided]);
  const agendaPages = useMemo(() => pageDays(days), [days]);
  // A long agenda opens on the page today is on, not on its oldest payments.
  const todaysPage = agendaPages.findIndex((page) => page[page.length - 1].date >= today) + 1 || Math.max(1, agendaPages.length);
  const agendaPage = paging.key === agendaKey ? Math.min(paging.page, Math.max(1, agendaPages.length)) : todaysPage;

  if (loading) return <ReportLoading />;

  const canExport = can('Export', 'Recurring Payments.Reports');
  const isGrid = view !== 'agenda';
  const gridSpan = view === 'week' ? spanOf('week', date) : spanOf('month', date);
  const gridDates = weeksOf(gridSpan).flat().filter((entry): entry is string => Boolean(entry));
  const fileName = `payment-calendar-${span.from || 'all'}${span.to ? `-to-${span.to}` : ''}`;
  const plannedShown = withPlanned && !planned.error;

  async function exportExcel() {
    setExporting(true);
    try {
      await exportWorkbook(`${fileName}.xlsx`, calendarSheets(days, who, calendar));
    } catch {
      toast({ title: 'The Excel file could not be made', variant: 'destructive' });
    } finally {
      setExporting(false);
    }
  }

  const listProps = { today, calendar, ownerOf: who.personName, onOpen: setOpened };
  const gridProps = { span: gridSpan, days: dayMap, today, calendar, onOpen: setOpened };
  const agendaDays = printing ? days : agendaPages[agendaPage - 1] ?? [];

  return (
    <div className="space-y-4">
      <PageHeader
        className="print:hidden"
        icon={CalendarDays}
        breadcrumbs={[{ label: 'Recurring Payments', href: '/recurring-payments' }]}
        title="Payment Calendar"
        actions={
          <>
            {canExport && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" disabled={exporting || !items.length}>
                    {exporting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> : <Download className="mr-2 h-4 w-4" aria-hidden="true" />}
                    Export
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onSelect={exportExcel}><FileSpreadsheet className="mr-2 h-4 w-4" aria-hidden="true" />Excel</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => downloadIcs(`${fileName}.ics`, items)}><CalendarPlus className="mr-2 h-4 w-4" aria-hidden="true" />Calendar file (.ics)</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            <Button variant="outline" onClick={() => window.print()}><Printer className="mr-2 h-4 w-4" aria-hidden="true" />Print</Button>
          </>
        }
      />

      {error && <ReportErrorBanner message="The payments could not be read. Check your connection, or that you still have access, and open the page again." />}

      {isGrid && printing && <CalendarPrintSheet span={gridSpan} days={dayMap} figures={figures} filters={scope.described} calendar={calendar} />}
      {!isGrid && (
        <div className="hidden print:block">
          <p className="text-base font-bold">Payment calendar, {span.title}</p>
          {scope.described.length > 0 && <p className="text-xs">{scope.described.join(' · ')}</p>}
        </div>
      )}

      <div className={isGrid ? 'space-y-4 print:hidden' : 'space-y-4'}>
        <ScopeFilterCard
          scope={scope}
          inline={['category', 'status']}
          after={<FilterSwitch label="Planned" checked={withPlanned} disabled={planned.error} onChange={setWithPlanned} />}
          more={
            <div className="flex items-center sm:col-span-2">
              <FilterSwitch label="Cancelled, waived and rejected" checked={withVoided} onChange={setWithVoided} />
            </div>
          }
          moreCount={withVoided ? 1 : 0}
          onClear={() => setWithVoided(false)}
        />

        {planned.error && <ReportNote icon={Info}>The recurring masters could not be read, so planned cycles are missing here.</ReportNote>}

        <RpStatStrip
          label={`Payments, ${span.title}`}
          figures={[
            { label: 'To pay', value: currency(figures.toPay.amount), note: counted(figures.toPay.count), accent: series.blue, info: 'Still owed on the payments raised and due in the days shown, overdue ones included.' },
            { label: 'Paid', value: currency(figures.paid.amount), note: `On ${counted(figures.paid.count)}`, accent: series.aqua, info: 'Paid so far on the payments due in the days shown, whenever it was paid.' },
            { label: 'Overdue', value: currency(figures.overdue.amount), note: counted(figures.overdue.count), accent: series.orange, alert: figures.overdue.count > 0, info: 'Part of “To pay”: past the due date and the grace period.' },
            { label: 'Planned', value: plannedShown ? currency(figures.planned.amount) : 'Not shown', note: plannedShown ? `${counted(figures.planned.count, 'cycle')} not raised yet` : undefined, accent: series.muted, info: `Cycles that active masters will raise from today on, at the master's amount. Not part of “To pay”.${span.to ? '' : ' Counted a year ahead.'}` },
            { label: 'Busiest day', value: figures.busiest ? formatDay(figures.busiest.date) : 'None', note: figures.busiest ? `${currency(figures.busiest.total)}, ${counted(figures.busiest.items.length)}` : undefined, accent: series.muted, info: 'The day with the largest total due: paid, unpaid and planned together, as in the day totals.' },
          ]}
        />

        <Card className="min-w-0 p-3 sm:p-4 print:border-0 print:p-0 print:shadow-none">
          <Tabs value={view} onValueChange={(value) => setChosenView(value as CalendarView)} className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 print:hidden">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                {(isGrid || agendaRange === 'month') && <PeriodNav unit={view === 'week' ? 'week' : 'month'} date={date} today={today} onChange={setDate} />}
                {!isGrid && (
                  <Select value={agendaRange} onValueChange={(value) => setAgendaRange(value as AgendaRange)}>
                    <SelectTrigger aria-label="Days in the agenda" className="h-9 w-36 text-left"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="month">One month</SelectItem>
                      <SelectItem value="next30">Next 30 days</SelectItem>
                      <SelectItem value="all">All dates</SelectItem>
                    </SelectContent>
                  </Select>
                )}
              </div>
              <TabsList aria-label="Calendar view">
                <TabsTrigger value="month">Month</TabsTrigger>
                <TabsTrigger value="week">Week</TabsTrigger>
                <TabsTrigger value="agenda">Agenda</TabsTrigger>
              </TabsList>
            </div>

            <TabsContent value={view} className="mt-0 space-y-3">
              {view === 'month' && (isMobile ? <PhoneMonth {...gridProps} ownerOf={who.personName} /> : <MonthGrid {...gridProps} onOpenDay={setOpenedDay} />)}
              {view === 'week' && (isMobile ? (days.length ? <DayList days={days} {...listProps} /> : <NothingDue filtered={scope.activeCount > 0} />) : <WeekGrid {...gridProps} />)}
              {view === 'agenda' && (
                <>
                  {days.length ? <DayList days={agendaDays} {...listProps} /> : <NothingDue filtered={scope.activeCount > 0 || Boolean(scope.filters.search)} />}
                  {agendaPages.length > 1 && (
                    <div className="border-t pt-2 print:hidden">
                      <AgendaPager page={agendaPage} pages={agendaPages.length} total={days.length} onPage={(page) => setPaging({ key: agendaKey, page })} />
                    </div>
                  )}
                </>
              )}
            </TabsContent>

            <div className="print:hidden">
              <CalendarLegend items={items} daysOff={isGrid && gridDates.some(calendar.isDayOff)} holidays={gridDates.some((entry) => Boolean(calendar.holidayOn(entry)))} />
            </div>
          </Tabs>
        </Card>
      </div>

      <DayDialog
        day={openedDay && !opened ? dayMap.get(openedDay) ?? null : null}
        {...listProps}
        onClose={() => setOpenedDay('')}
      />
      <EventDialog
        // Read again from the list, so the window follows a payment that changes while it is open.
        item={opened && (items.find((item) => item.id === opened.id) ?? opened)}
        who={who}
        userId={user?.id}
        onClose={() => setOpened(null)}
        canRecord={can('Record Payment', 'Recurring Payments.Payment Processing') || can('Record Payment', 'Recurring Payments.Payments')}
        canOpenMasters={can('View', 'Recurring Payments.Recurring Masters')}
      />
    </div>
  );
}

function NothingDue({ filtered }: { filtered: boolean }) {
  return <RpEmpty>{filtered ? 'Nothing due in these days matches the filters.' : 'Nothing is due in these days.'}</RpEmpty>;
}

/** The agenda in pages of about fifty payments, never cutting a day in two. */
function pageDays(days: ReturnType<typeof daysOf>): Array<ReturnType<typeof daysOf>> {
  const pages: Array<ReturnType<typeof daysOf>> = [];
  let size = AGENDA_PAGE;
  for (const day of days) {
    if (size >= AGENDA_PAGE) {
      pages.push([]);
      size = 0;
    }
    pages[pages.length - 1].push(day);
    size += day.items.length;
  }
  return pages;
}

function AgendaPager({ page, pages, total, onPage }: { page: number; pages: number; total: number; onPage: (page: number) => void }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
      <span>{counted(total, 'day')} with payments, page {page} of {pages}</span>
      <span className="flex items-center gap-2">
        <Button type="button" variant="outline" size="icon" className="h-8 w-8 max-sm:h-10 max-sm:w-10" disabled={page <= 1} onClick={() => onPage(page - 1)} aria-label="Earlier days">
          <ChevronLeft className="h-4 w-4" aria-hidden="true" />
        </Button>
        <Button type="button" variant="outline" size="icon" className="h-8 w-8 max-sm:h-10 max-sm:w-10" disabled={page >= pages} onClick={() => onPage(page + 1)} aria-label="Later days">
          <ChevronRight className="h-4 w-4" aria-hidden="true" />
        </Button>
      </span>
    </div>
  );
}

/** Suspense boundary for the query-string read; keyed, so a link with another date or filter opens fresh. */
export default function AdvancedPaymentCalendar() {
  return (
    <Suspense fallback={<ReportLoading />}>
      <KeyedCalendar />
    </Suspense>
  );
}

function KeyedCalendar() {
  const query = useSearchParams()?.toString() ?? '';
  const params = useMemo(() => new URLSearchParams(query), [query]);
  return <PaymentCalendar key={query} params={params} />;
}
