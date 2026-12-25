'use client';

/** Server Monitoring › Cloud Billing: what Google reported, kept apart from what is guessed. */

import Link from 'next/link';
import { Wallet } from 'lucide-react';

import { EmptyState } from '@/components/application-update-status/ui';
import { DataList, type ListColumn } from '@/components/shared/data-list';
import { NO_DATA, ago, count, dayName, moment, percent } from '@/lib/server-monitoring/format';
import type { CostView } from '@/lib/server-monitoring/ops/views';
import { MONITORING_ROOT } from '@/lib/server-monitoring/permissions';
import { DAY_MS, type TimeRange } from '@/lib/server-monitoring/time';

import { Block, LINK, moved } from './app-parts';
import { useMonitoringRights } from './api';
import { ShareChart, StackedChart, TrendChart } from './charts';
import { Figure, FigureStrip, type FigureTone } from './figures';
import { PlainScreen } from './plain';
import { Notice } from './screen';

export const money = (value: number | null | undefined, currency: string): string => (value === null || value === undefined ? NO_DATA : `${count(value, Math.abs(value) < 100 ? 2 : 0)} ${currency}`);
/** A range for charts that show whole days. */
export const daysRange = (days: ReadonlyArray<{ t: number }>, now: number): TimeRange => {
  const from = days[0]?.t ?? now - DAY_MS;
  const to = Math.max(from + DAY_MS, (days.at(-1)?.t ?? now) + DAY_MS);
  return { preset: 'custom', from, to, grain: 'day', previous: { from: from - (to - from), to: from } };
};

type Service = CostView['services'][number] & { id: string };

function Content({ data }: { data: CostView }) {
  const { rights } = useMonitoringRights();
  const { currency, budget } = data;
  const write = (value: number | null) => money(value, currency);
  if (!data.configured) {
    return (
      <EmptyState title="Cloud Billing is not connected">
        <span className="flex flex-col items-center gap-2">
          <span>Google hands out spending only through its billing export to BigQuery. Once the export is on, its table is entered in Settings. Google fills it from that day on, not for the months before.</span>
          {rights.settingsView ? (
            <Link href={`${MONITORING_ROOT}/settings`} className={LINK}>
              Open Settings
            </Link>
          ) : (
            <span>Ask an administrator to connect it.</span>
          )}
        </span>
      </EmptyState>
    );
  }
  if (data.readAt === null) return <EmptyState title={data.error ? 'The billing export could not be read' : 'The billing export has not been read yet'}>{data.error ?? 'It is read once a day, with the daily collection.'}</EmptyState>;
  const { sameDays } = data;
  const reached = budget ? [...budget.marks].reverse().find((mark) => budget.share * 100 >= mark) : undefined;
  const tone: FigureTone = !budget || reached === undefined ? 'plain' : reached >= 100 ? 'critical' : 'warning';
  const range = daysRange(data.days, data.now);
  const columns: Array<ListColumn<Service>> = [
    { header: 'Service', mobile: 'title', cell: (row) => <span className="font-medium">{row.name}</span> },
    { header: 'This month', align: 'right', mobile: 'aside', cell: (row) => write(row.value) },
    { header: 'Last month, same days', align: 'right', cell: (row) => write(row.before) },
    { header: 'Change', align: 'right', cell: (row) => (row.before === null ? NO_DATA : moved(row.whole, row.before)) },
  ];
  const projects: Array<ListColumn<CostView['projects'][number] & { id: string }>> = [
    { header: 'Project', mobile: 'title', cell: (row) => <span className="break-all font-medium">{row.name}</span> },
    { header: 'Environment', cell: (row) => row.environment },
    { header: 'This month', align: 'right', mobile: 'aside', cell: (row) => write(row.value) },
  ];
  return (
    <>
      <p className="text-xs text-muted-foreground">
        Newest entry of the export: {moment(data.exportedAt)}. Read {ago(data.readAt, data.now)}. Amounts in {currency}.
      </p>
      {data.error ? <Notice tone="amber">The last reading failed: {data.error}</Notice> : null}
      {data.exportedAt !== null && data.now - data.exportedAt > 2 * DAY_MS ? <Notice tone="amber">Google has added nothing to the export for {ago(data.exportedAt, data.now).replace(' ago', '')}. The newest days are missing.</Notice> : null}
      <FigureStrip label="Cost" columns={4}>
        <Figure label="This month so far" value={write(data.thisMonth)} detail={sameDays ? `${moved(sameDays.now, sameDays.before)} against the same days of last month` : undefined} info="As Google reported it, with credits taken off. Google adds to a day for up to two days after it, so the comparison leaves out today and yesterday." />
        <Figure label="Month end, estimated" value={write(data.estimate?.value ?? null)} detail={data.estimate ? `From the last ${count(data.estimate.from)} whole days` : 'Three whole days are needed'} info="A guess of this module: the other days of the month at the average of the last whole ones. It is not a figure of Google’s." />
        <Figure label="Last month" value={write(data.lastMonth)} />
        <Figure label="Today so far" value={write(data.today)} info="Usually far from complete: Google reports with a delay of hours." />
        <Figure label="Credits this month" value={write(data.credits)} info="Credits and discounts of Google, already taken off the figures here." />
        <Figure label="Budget used" value={budget ? percent(budget.share, 0) : 'Not set up yet'} detail={budget ? `Of ${write(budget.amount)}` : undefined} tone={tone} says={reached === undefined ? undefined : `Past ${reached}%`} info="Against the monthly budget in Settings. Reaching it stops nothing: only an alert is sent." />
        <Figure label="Cost of 1,000 requests" value={write(data.perThousand)} info="Everything spent, divided by the requests of the same days." />
        <Figure label="Monitoring itself, at most" value={write(data.monitoring)} info="All that the project spent on Cloud Monitoring, Logging, Trace, Scheduler and BigQuery this month. Others use them too, so this module cannot have cost more." />
      </FigureStrip>
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <StackedChart<CostView['days'][number]> title="Cost by day" info="After credits. The newest two days still grow." range={range} rows={data.days} format={write} series={[{ label: 'Cost', colour: 's1', value: (row) => row.value }]} />
        <TrendChart<CostView['days'][number]> title="Cost of 1,000 requests, by day" info="Goes up when the same traffic costs more." range={range} rows={data.days} format={write} series={[{ label: 'For 1,000 requests', colour: 's2', value: (row) => (row.requests ? (row.value / row.requests) * 1000 : null) }]} />
        <ShareChart title="This month, by service" info="Before credits." parts={data.services.filter((row) => row.value > 0).slice(0, 8).map((row) => ({ label: row.name, value: row.value }))} of={data.services.reduce((sum, row) => sum + Math.max(0, row.value), 0)} format={write} />
        <ShareChart title="By month" parts={data.months.map((row) => ({ label: new Date(`${row.month}-01T00:00:00Z`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' }), value: row.value }))} of={null} format={write} />
      </div>
      {data.odd.length ? (
        <Block title="Days that cost far more than usual" info="Half as much again as the 14 days before, or more.">
          <DataList rows={data.odd.map((row) => ({ ...row, id: String(row.t) }))} columns={[{ header: 'Day', mobile: 'title', cell: (row) => <span className="font-medium">{dayName(row.t)}</span> }, { header: 'Cost', align: 'right', mobile: 'aside', cell: (row) => write(row.value) }, { header: 'Usual', align: 'right', cell: (row) => write(row.usual) }, { header: 'Times the usual', align: 'right', cell: (row) => count(row.value / row.usual, 1) }]} dense />
        </Block>
      ) : null}
      <Block title="Services" info="Before credits, because Google gives some credits for the whole bill. The change compares only days Google has reported whole: today and yesterday are left out of both months.">
        <DataList rows={data.services.map((row) => ({ ...row, id: row.name }))} columns={columns} dense empty={<EmptyState title="Nothing was charged this month" />} />
      </Block>
      {data.projects.length > 1 ? (
        <Block title="Projects and environments">
          <DataList rows={data.projects.map((row) => ({ ...row, id: row.name }))} columns={projects} dense />
        </Block>
      ) : null}
    </>
  );
}

export default function BillingScreen() {
  return (
    <PlainScreen<CostView> path="billing" title="Cloud Billing" icon={Wallet} crumbs={[{ label: 'Cloud Billing' }]}>
      {(data) => <Content data={data} />}
    </PlainScreen>
  );
}
