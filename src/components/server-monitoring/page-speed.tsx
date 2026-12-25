'use client';

/** Server Monitoring › Page Speed: how fast pages are for the people who open them, measured in their browsers. */

import { Timer } from 'lucide-react';

import { SectionTitle } from '@/components/application-update-status/ui';
import type { ListColumn } from '@/components/shared/data-list';
import { StatusBadge, type StatusTone } from '@/components/shared/status-badge';
import { VITALS, VITAL_LIMITS, VITAL_MEANING, VITAL_NAMES, ratingOf, type Rating, type Vital } from '@/lib/server-monitoring/app/vitals';
import type { SpeedGroup, SpeedRow, SpeedView, VitalFigure } from '@/lib/server-monitoring/app/views';
import { NO_DATA, count, duration, percent } from '@/lib/server-monitoring/format';

import { Address, ListView, Pick } from './app-parts';
import { useViewState } from './api';
import { TrendChart } from './charts';
import { Figure, FigureStrip } from './figures';
import { MonitoringScreen, Notice } from './screen';

const RATING: Record<Rating, { tone: StatusTone; label: string; figure: 'healthy' | 'warning' | 'critical' }> = { good: { tone: 'success', label: 'Good', figure: 'healthy' }, fair: { tone: 'warning', label: 'Needs work', figure: 'warning' }, poor: { tone: 'danger', label: 'Poor', figure: 'critical' } };
const GROUPS: Record<SpeedGroup, string> = { route: 'Page', module: 'Module', device: 'Device', browser: 'Browser', version: 'Version' };
/** Fewer than this say little about a page. */
const ENOUGH = 20;

const write = (vital: Vital, value: number | null | undefined) => (value === null || value === undefined ? NO_DATA : vital === 'CLS' ? value.toFixed(3) : duration(value));
const limit = (vital: Vital, i: 0 | 1) => (vital === 'CLS' ? String(VITAL_LIMITS.CLS[i]) : duration(VITAL_LIMITS[vital][i]));

function Vitals({ figures }: { figures: VitalFigure[] }) {
  return (
    <FigureStrip label="Page speed in the period" columns={5}>
      {figures.map(({ vital, n, p75, good }) => {
        const rating = p75 === null ? null : RATING[ratingOf(vital, p75)];
        return (
          <Figure
            key={vital}
            label={vital}
            value={write(vital, p75)}
            tone={rating?.figure ?? 'plain'}
            says={rating?.label}
            detail={n ? `${percent(good / n, 0)} of ${count(n)} good` : undefined}
            info={`${VITAL_NAMES[vital]}. ${VITAL_MEANING[vital]}${vital === 'INP' ? ' Counted only where somebody clicked, tapped or typed, and not by every browser.' : ''} Three of four visits were this good or better. Good up to ${limit(vital, 0)}, poor above ${limit(vital, 1)}.`}
          />
        );
      })}
    </FigureStrip>
  );
}

function vitalCell(vital: Vital, row: SpeedRow) {
  const figure = row.vitals[vital];
  if (!figure?.n || figure.p75 === null) return NO_DATA;
  const { tone, label } = RATING[ratingOf(vital, figure.p75)];
  return (
    <span title={label}>
      <StatusBadge tone={tone}>
        {write(vital, figure.p75)}
        <span className="sr-only"> ({label})</span>
      </StatusBadge>
    </span>
  );
}
const samples = (row: SpeedRow) => Math.max(0, ...Object.values(row.vitals).map((figure) => figure.n));

function Content({ data }: { data: SpeedView }) {
  const view = useViewState();
  const { meta, group } = data;
  const columns: Array<ListColumn<SpeedRow & { id: string }>> = [
    { header: GROUPS[group], mobile: 'title', cell: (row) => <span className="font-medium"><Address>{row.name}</Address></span> },
    ...(group === 'route' ? [{ header: 'Module', cell: (row: SpeedRow) => row.module ?? 'Several' }] : []),
    { header: 'Samples', align: 'right', mobile: 'aside', cell: (row) => count(samples(row)) },
    ...VITALS.map((vital) => ({ header: vital, align: 'right' as const, cell: (row: SpeedRow) => vitalCell(vital, row) })),
  ];
  const few = data.vitals.every((figure) => figure.n < ENOUGH) && data.vitals.some((figure) => figure.n);
  return (
    <>
      <Vitals figures={data.vitals} />
      <FigureStrip label="How many visits this is about" columns={3}>
        <Figure label="Pages opened" value={count(data.views)} info="In-app navigation counts too: it opens a page without loading one." />
        <Figure label="Page loads measured" value={count(data.measured)} info="Loads that reported at least when their first byte came." />
        <Figure label="Sessions measured" value={percent(data.sampling / 100, 0)} detail="As set now" info="The share of browser sessions that measure page speed. Change it in Settings." />
      </FigureStrip>
      {few ? <Notice tone="amber">Fewer than {ENOUGH} samples of each measure: too few to judge a page by.</Notice> : null}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <TrendChart title="Loading" info="At the 75th percentile of each stretch." range={meta.range} rows={data.points} format={duration} limits={[{ value: VITAL_LIMITS.LCP[0], label: 'LCP good up to here' }]} series={[{ label: 'TTFB', colour: 's1', value: (p) => p.p75.TTFB ?? null }, { label: 'FCP', colour: 's3', value: (p) => p.p75.FCP ?? null }, { label: 'LCP', colour: 's2', value: (p) => p.p75.LCP ?? null }]} />
        <TrendChart title="Reaction (INP)" info="At the 75th percentile of each stretch." range={meta.range} rows={data.points} format={duration} limits={[{ value: VITAL_LIMITS.INP[0], label: 'Good up to here' }]} series={[{ label: 'INP', colour: 's1', value: (p) => p.p75.INP ?? null }]} />
      </div>
      <section className="flex min-w-0 flex-col gap-2">
        <SectionTitle info="Each figure is at the 75th percentile. Green is good, amber needs work, red is poor. Only the address of the page, the kind of device and browser, and the times are sent: nothing of what is on the page.">By {GROUPS[group].toLowerCase()}</SectionTitle>
        <ListView
          key={group}
          rows={data.rows.map((row) => ({ ...row, id: row.name }))}
          columns={columns}
          textOf={(row) => `${row.name} ${row.module ?? ''}`}
          orders={[{ value: 'n', label: 'Most samples', by: samples }, { value: 'LCP', label: 'Slowest LCP', by: (row) => row.vitals.LCP?.p75 ?? 0 }, { value: 'INP', label: 'Slowest INP', by: (row) => row.vitals.INP?.p75 ?? 0 }, { value: 'CLS', label: 'Highest CLS', by: (row) => row.vitals.CLS?.p75 ?? 0 }]}
          search="Search"
          filters={<Pick label="Group by" value={group} onChange={(value) => view.change({ group: value })} options={Object.entries(GROUPS).map(([value, label]) => ({ value, label: `By ${label.toLowerCase()}` }))} />}
          empty="No browser has reported in this period"
        />
      </section>
    </>
  );
}

export default function PageSpeedScreen() {
  const view = useViewState();
  return (
    <MonitoringScreen<SpeedView> section="page-speed" extra={`group=${encodeURIComponent(view.param('group'))}`} title="Page Speed" icon={Timer} crumbs={[{ label: 'Page Speed' }]}>
      {(data) => <Content data={data} />}
    </MonitoringScreen>
  );
}
