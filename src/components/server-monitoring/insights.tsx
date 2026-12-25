'use client';

/** Server Monitoring › System Insights: what the collected figures say needs looking at. */

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Lightbulb } from 'lucide-react';

import { EmptyState } from '@/components/application-update-status/ui';
import { StatusBadge, type StatusTone } from '@/components/shared/status-badge';
import { count } from '@/lib/server-monitoring/format';
import { BASES, EVIDENCE, type Insight, type Weight } from '@/lib/server-monitoring/ops/insights';
import type { InsightsView } from '@/lib/server-monitoring/ops/views';
import { MONITORING_ROOT, rightForPath } from '@/lib/server-monitoring/permissions';

import { Block, LINK, Pick } from './app-parts';
import { useMonitoringRights, useViewState } from './api';
import { Figure, FigureStrip } from './figures';
import { MonitoringScreen } from './screen';

const WEIGHT: Record<Weight, { label: string; tone: StatusTone }> = { high: { label: 'High', tone: 'danger' }, medium: { label: 'Medium', tone: 'warning' }, low: { label: 'Low', tone: 'info' } };

const Line = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <div className="flex min-w-0 flex-col gap-0.5 sm:flex-row sm:gap-3">
    <dt className="shrink-0 text-xs font-semibold text-muted-foreground sm:w-36 sm:pt-0.5">{label}</dt>
    <dd className="min-w-0 break-words text-sm text-foreground">{children}</dd>
  </div>
);

/** `query` carries the period and the service of the findings to the screen that shows more of them. */
export function InsightList({ insights, query }: { insights: readonly Insight[]; query?: string }) {
  const { rights } = useMonitoringRights();
  const here = usePathname();
  return (
    <ul className="flex flex-col gap-3">
      {insights.map((item) => {
        const path = `${MONITORING_ROOT}/${item.link}`;
        const right = rightForPath(path);
        return (
          <li key={item.id} className="rounded-xl border bg-card p-4">
            <div className="mb-3 flex min-w-0 flex-wrap items-start gap-2">
              <h3 className="min-w-0 flex-1 basis-60 break-words text-sm font-semibold text-foreground">{item.issue}</h3>
              <StatusBadge tone={WEIGHT[item.weight].tone}>{WEIGHT[item.weight].label}</StatusBadge>
            </div>
            <dl className="flex flex-col gap-2">
              <Line label="What was seen">{item.observations.join(' ')}</Line>
              <Line label="Where">{item.service}</Line>
              {item.period ? <Line label="Period">{item.period}</Line> : null}
              <Line label="What it can mean">{item.impact}</Line>
              <Line label="What to do">{item.action}</Line>
              <Line label="Evidence">
                {EVIDENCE[item.evidence]}. {BASES[item.basis]}.
              </Line>
            </dl>
            {right && rights[right] && path !== here ? (
              <Link href={query ? `${path}?${query}` : path} className={`mt-3 inline-block text-sm ${LINK}`}>
                Look at the figures
              </Link>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

function Content({ data }: { data: InsightsView }) {
  const view = useViewState();
  const weight = view.param('weight');
  const of = (wanted: Weight) => data.insights.filter((item) => item.weight === wanted).length;
  const shown = weight ? data.insights.filter((item) => item.weight === weight) : data.insights;
  return (
    <>
      <FigureStrip label="Findings" columns={4}>
        <Figure label="High" value={count(of('high'))} tone={of('high') ? 'critical' : 'plain'} says="Look first" />
        <Figure label="Medium" value={count(of('medium'))} />
        <Figure label="Low" value={count(of('low'))} />
        <Figure label="Days looked at" value={count(data.days)} info="Whole days with figures. The more there are, the stronger the evidence." />
      </FigureStrip>
      <Block title="Findings" info="Found by fixed rules in the collected figures, over a week or more. No outside AI is asked, and nothing leaves SEL Live. “Measured” is a fact; “Possible explanation” is what it often means, and has to be looked into. Nothing is changed by itself." actions={<Pick label="Importance" all="All findings" value={weight} onChange={(value) => view.change({ weight: value })} options={(['high', 'medium', 'low'] as const).map((value) => ({ value, label: WEIGHT[value].label }))} />}>
        {shown.length ? <InsightList insights={shown} query={new URLSearchParams({ range: data.meta.range.preset, ...(data.meta.service ? { service: data.meta.service } : {}) }).toString()} /> : <EmptyState title={data.insights.length ? 'No finding of this importance' : data.days ? 'Nothing needs attention' : 'No figures to look at yet'} />}
      </Block>
    </>
  );
}

export default function InsightsScreen() {
  return (
    <MonitoringScreen<InsightsView> section="insights" periods={['7d', '30d', '90d', 'prevMonth']} title="System Insights" icon={Lightbulb} crumbs={[{ label: 'System Insights' }]}>
      {(data) => <Content data={data} />}
    </MonitoringScreen>
  );
}
