'use client';

/** Server Monitoring › Load & Peak Times: when the load is, how long it lasts, what goes with it. */

import type { ReactNode } from 'react';
import { Gauge } from 'lucide-react';

import { EmptyState, SectionTitle } from '@/components/application-update-status/ui';
import { DataList, type ListColumn } from '@/components/shared/data-list';
import { rateOf } from '@/lib/server-monitoring/aggregate';
import { bytes, count, dayName, duration, hoursName, moment, percent, period, rate, span, weekdayName } from '@/lib/server-monitoring/format';
import { HIGH_SHARE, MIN_PATTERN_DAYS, SUSTAINED_MINUTES, type Period } from '@/lib/server-monitoring/peaks';
import type { PeakLoadView } from '@/lib/server-monitoring/types';

import { LoadHeatmap, StackedChart, TrendChart } from './charts';
import { against } from './dashboard';
import { Figure, FigureStrip } from './figures';
import { MonitoringScreen } from './screen';

interface PeakRow {
  id: string;
  what: string;
  value: string;
  when: string;
  length: string;
}
const sustained = (what: string, peak: Period | null, format: (value: number) => string): PeakRow[] => (peak ? [{ id: what, what, value: format(peak.value), when: period(peak.from, peak.to), length: span((peak.to - peak.from) / 60_000) }] : []);
const hourly = (what: string, high: { t: number; value: number } | null, format: (value: number) => string): PeakRow[] => (high ? [{ id: what, what, value: format(high.value), when: period(high.t, high.t + 3_600_000), length: span(60) }] : []);

const PEAK_COLUMNS: Array<ListColumn<PeakRow>> = [
  { header: 'Peak of', mobile: 'title', cell: (row) => <span className="font-medium">{row.what}</span> },
  { header: 'Value', align: 'right', mobile: 'aside', cell: (row) => <span className="font-semibold tabular-nums">{row.value}</span> },
  { header: 'When', cell: (row) => <span className="whitespace-normal">{row.when}</span> },
  { header: 'Duration', align: 'right', cell: (row) => row.length },
];

/** One finding a line: what it is about, and what was found. */
function Finding({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5 px-4 py-2.5 sm:flex-row sm:gap-4">
      <dt className="shrink-0 text-xs font-semibold text-muted-foreground sm:w-44 sm:pt-0.5">{label}</dt>
      <dd className="min-w-0 text-sm text-foreground">{children}</dd>
    </div>
  );
}

function Content({ data }: { data: PeakLoadView }) {
  const { meta, total, previous, rows, previousRows, config, ceiling, business, profile } = data;
  const { range } = meta;
  const needsDays = `Needs at least ${MIN_PATTERN_DAYS} days of figures.`;
  const peaks: PeakRow[] = [
    ...sustained('Requests', data.sustained.requests, (value) => `${rate(value / 5)} a minute`),
    ...sustained('CPU', data.sustained.cpu, (value) => percent(value, 0)),
    ...sustained('Memory', data.sustained.memory, (value) => percent(value, 0)),
    ...sustained('Response time P95', data.sustained.latency, duration),
    ...hourly('Database reads', data.highs.reads, count),
    ...hourly('Traffic received', data.highs.received, bytes),
    ...hourly('Traffic sent', data.highs.sent, bytes),
  ];
  return (
    <>
      <FigureStrip label="Load in the period" columns={8}>
        <Figure label="Requests" value={count(total.requests)} detail={against(total.requests, previous.requests)} />
        <Figure label="Requests a minute" value={rate(rateOf(total))} detail="On average" />
        <Figure label="Busiest minute" value={count(total.peakRpm)} detail={total.peakRpmAt ? moment(total.peakRpmAt) : undefined} info="The most requests in any single minute. One busy minute is not yet a peak period; those are listed under Peaks." />
        <Figure label="Busiest hour" value={data.busiestHour ? count(data.busiestHour.requests) : 'No data'} detail={data.busiestHour ? moment(data.busiestHour.t) : 'Needs a whole hour'} />
        <Figure label="Busiest day" value={data.busiestDay ? count(data.busiestDay.requests) : 'No data'} detail={data.busiestDay ? dayName(data.busiestDay.t) : undefined} />
        <Figure label="Busiest weekday" value={weekdayName(data.busiestWeekday)} detail={data.busiestWeekday === null ? 'Needs a week of figures' : 'By mean requests an hour'} />
        <Figure label="Most instances" value={count(total.instances)} detail={config?.maxInstances ? `Of ${config.maxInstances} allowed` : undefined} tone={config?.maxInstances && total.instances !== null && total.instances >= config.maxInstances ? 'warning' : 'plain'} />
        <Figure label="Cold starts" value={count(total.coldStarts)} detail={total.coldMs !== null ? `${duration(total.coldMs)} on average` : undefined} />
      </FigureStrip>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <TrendChart title="Load against the period before" info="Requests a minute, on average over each stretch." range={range} rows={rows} previousRows={previousRows} format={rate} series={[{ label: 'Period before', colour: 'grey', value: rateOf, previous: true }, { label: 'This period', colour: 's1', value: rateOf }]} />
        <LoadHeatmap title="Load by weekday and hour" info="Mean requests an hour in the period, in India time." empty="Needs at least one whole hour" profile={profile} />
        <TrendChart title="Response time" info="Set this beside the load chart: slower answers at the same hours suggest the servers are short of something." range={range} rows={rows} format={duration} series={[{ label: 'P50', colour: 's1', value: (p) => p.p50 }, { label: 'P95', colour: 's2', value: (p) => p.p95 }]} />
        <TrendChart title="Instances against the limit" range={range} rows={rows} step format={rate} max={config?.maxInstances ?? undefined} limits={config?.maxInstances ? [{ value: config.maxInstances, label: 'Most allowed' }] : []} series={[{ label: 'Instances', colour: 's1', value: (p) => p.instances }]} />
        <TrendChart title="Requests at once" info="The most one instance handled at the same time, at the 95th percentile." range={range} rows={rows} format={rate} limits={config?.concurrency ? [{ value: config.concurrency, label: 'Allowed per instance' }] : []} series={[{ label: 'Requests at once', colour: 's1', value: (p) => p.concurrency }]} />
        <StackedChart title="Cold starts" range={range} rows={rows} format={count} series={[{ label: 'Cold starts', colour: 's1', value: (p) => p.coldStarts }]} />
      </div>

      <section className="flex min-w-0 flex-col gap-2">
        <SectionTitle info={`Requests, CPU, memory and response time: the highest average held for ${SUSTAINED_MINUTES} minutes in a row with every five minutes of it measured. Database and traffic: the highest hour.`}>Peaks</SectionTitle>
        <DataList rows={peaks} columns={PEAK_COLUMNS} dense empty={<EmptyState title="No peak in this period" />} />
      </section>

      <section className="flex min-w-0 flex-col gap-2">
        <SectionTitle info="Worked out from the figures of the period above. Choose 30 days for the steadiest answer.">What the figures show</SectionTitle>
        <dl className="divide-y rounded-xl border bg-card">
          <Finding label="Recurring peaks">
            {data.recurring.length ? data.recurring.slice(0, 4).map((peak) => `${hoursName(peak.hour)} (${peak.days} of ${peak.of} days)`).join('; ') : !data.enoughDays ? needsDays : 'No hour stands out on most days.'}
          </Finding>
          <Finding label="Longest high load">
            {data.longestHigh ? `${span((data.longestHigh.period.to - data.longestHigh.period.from) / 60_000)}: ${period(data.longestHigh.period.from, data.longestHigh.period.to)}, at ${percent(HIGH_SHARE, 0)} of the peak or more.` : total.requests === null ? 'No data in this period.' : 'None of 15 minutes or longer.'}
          </Finding>
          <Finding label="Quietest time">{data.quiet ? `${hoursName(data.quiet.hour, data.quiet.length)}, with about ${rate(data.quiet.value)} requests an hour. A possible time for maintenance.` : needsDays}</Finding>
          <Finding label="Business hours">
            {business.inside !== null && business.outside !== null ? `${rate(business.inside)} requests an hour inside, ${rate(business.outside)} outside; ${percent(business.share, 0)} of all requests came inside.` : 'Needs figures from inside and outside business hours.'}
          </Finding>
          <Finding label="At the instance limit">
            {!ceiling
              ? 'The limit or the number of instances is not known.'
              : !ceiling.minutes
                ? `Never, in ${span(ceiling.measured)} measured.`
                : ceiling.minutes === ceiling.measured
                  ? `All of the ${span(ceiling.measured)} measured, so there is nothing to compare it with.`
                  : `${span(ceiling.minutes)} of ${span(ceiling.measured)}. This coincides with a P95 of ${duration(ceiling.p95At)}, against ${duration(ceiling.p95Other)} otherwise, and server errors of ${percent(ceiling.errorsAt, 2)}, against ${percent(ceiling.errorsOther, 2)}. It does not show which caused the other.`}
          </Finding>
        </dl>
      </section>
    </>
  );
}

export default function PeakLoadScreen() {
  return (
    <MonitoringScreen<PeakLoadView> section="peak-load" title="Load & Peak Times" icon={Gauge} crumbs={[{ label: 'Load & Peak Times' }]}>
      {(data) => <Content data={data} />}
    </MonitoringScreen>
  );
}
