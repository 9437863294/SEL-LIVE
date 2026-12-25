'use client';

/** Server Monitoring › Uptime & SLA: whether the site could be reached from outside, and what was promised. */

import { Activity } from 'lucide-react';

import { EmptyState } from '@/components/application-update-status/ui';
import { DataList, type ListColumn } from '@/components/shared/data-list';
import { StatusBadge } from '@/components/shared/status-badge';
import { NO_DATA, count, dayName, percent, period, span } from '@/lib/server-monitoring/format';
import type { UptimeCheck, UptimeView } from '@/lib/server-monitoring/ops/views';
import { DAY_MS } from '@/lib/server-monitoring/time';

import { Block, Nowrap } from './app-parts';
import { TrendChart } from './charts';
import { Figure, FigureStrip } from './figures';
import { MonitoringScreen } from './screen';

const COLOURS = ['s1', 's2', 's3', 's4'] as const;

type Row = UptimeCheck & { target: number };
const CHECKS: Array<ListColumn<Row>> = [
  { header: 'Check', mobile: 'title', cell: (row) => <span className="break-all font-medium">{row.name}</span> },
  { header: 'Service level', mobile: 'aside', cell: (row) => <StatusBadge tone={row.objective.kept === null ? 'neutral' : row.objective.kept ? 'success' : 'danger'}>{row.objective.kept === null ? NO_DATA : row.objective.kept ? 'Kept' : 'Missed'}</StatusBadge> },
  { header: 'Reachable', align: 'right', cell: (row) => percent(row.passed, 3) },
  { header: 'Promised', align: 'right', cell: (row) => `${row.target}%` },
  { header: 'May be missed', align: 'right', cell: (row) => span(row.objective.allowed) },
  { header: 'Missed', align: 'right', cell: (row) => (row.passed === null ? NO_DATA : span(row.objective.used)) },
  { header: 'Outages', align: 'right', cell: (row) => (row.passed === null ? NO_DATA : count(row.outages.length)) },
];
interface OutageRow {
  id: string;
  name: string;
  from: number;
  to: number;
  worst: number;
  open: boolean;
}
const OUTAGES: Array<ListColumn<OutageRow>> = [
  { header: 'When', mobile: 'title', cell: (row) => <span className="font-medium">{period(row.from, row.to)}</span> },
  { header: 'Check', cell: (row) => <span className="break-all">{row.name}</span> },
  { header: 'Lasted', align: 'right', mobile: 'aside', cell: (row) => <Nowrap>{span((row.to - row.from) / 60_000)}</Nowrap> },
  { header: 'Still passed', align: 'right', cell: (row) => percent(row.worst, 0) },
  { header: 'Status', cell: (row) => <StatusBadge tone={row.open ? 'danger' : 'neutral'}>{row.open ? 'Going on' : 'Over'}</StatusBadge> },
];

/** A square a day: how much of it the site could be reached. */
function Calendar({ check, target }: { check: UptimeCheck; target: number }) {
  const out = (day: number) => check.outages.some((outage) => outage.from < day + DAY_MS && outage.to > day);
  const look = ({ t, passed }: UptimeCheck['days'][number]) => (passed === null ? { colour: 'border border-dashed border-border bg-transparent', word: '' } : out(t) ? { colour: 'bg-rose-500', word: ', with an outage' } : passed * 100 >= target ? { colour: 'bg-emerald-500', word: ', as promised' } : { colour: 'bg-amber-500', word: ', less than promised' });
  return (
    <div className="rounded-xl border bg-card p-4">
      <p className="mb-2 break-all text-sm font-medium text-foreground">{check.name}</p>
      <ul className="flex flex-wrap gap-1">
        {check.days.map((day) => {
          const text = `${dayName(day.t)}: ${percent(day.passed, 2)}${look(day).word}`;
          return (
            <li key={day.t} title={text} className={`h-6 w-6 rounded-sm ${look(day).colour}`}>
              <span className="sr-only">{text}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function Content({ data }: { data: UptimeView }) {
  const { checks, target, meta } = data;
  if (!checks.length) return <EmptyState title="No uptime check is set up">Google Cloud must ask for the site from outside, or nobody can say whether it was there. That requests were answered does not show it. How to make a check, with an email that does not depend on SEL Live, is in docs/server-monitoring.md.</EmptyState>;
  const outages = checks.flatMap((check) => check.outages.map((outage, i): OutageRow => ({ ...outage, id: `${check.id}-${i}`, name: check.name }))).sort((a, b) => b.from - a.from);
  // Two checks that see the same outage make it one.
  const apart = [...outages].reverse().reduce<Array<{ from: number; to: number }>>((list, { from, to }) => {
    const before = list.at(-1);
    if (before && from <= before.to) before.to = Math.max(before.to, to);
    else list.push({ from, to });
    return list;
  }, []);
  const known = checks.flatMap((check) => (check.passed === null ? [] : [check.passed]));
  return (
    <>
      <FigureStrip label="Availability" columns={5}>
        <Figure label="Now" value={data.now === null ? NO_DATA : <StatusBadge tone={data.now ? 'success' : 'danger'} dot>{data.now ? 'Reachable' : 'Not reachable'}</StatusBadge>} info="By the newest checks. Not said for a period that is over." />
        <Figure label="Reachable" value={known.length ? percent(Math.min(...known), 3) : NO_DATA} detail={known.length > 1 ? 'The lowest of all checks' : undefined} info="The share of checks from outside that passed." />
        <Figure label="Not reachable for" value={known.length ? span(apart.reduce((sum, outage) => sum + (outage.to - outage.from) / 60_000, 0)) : NO_DATA} detail={known.length ? `${count(apart.length)} ${apart.length === 1 ? 'outage' : 'outages'}` : undefined} info="While more than half of the checks failed. Fewer than that is trouble on the way, and not of the site." />
        <Figure label="Mean time to detect" value={span(data.detect)} info="From the first failed check to the alert here. Only outages with an alert count." />
        <Figure label="Mean time to recover" value={span(data.resolve)} info="From the first failed check to the first that passed again." />
      </FigureStrip>
      <Block title="Service level" info="What is promised is set in Settings › Cost and service levels. May be missed is the time the promise leaves; missed is the time already used of it, partly failed checks included.">
        <DataList rows={checks.map((check) => ({ ...check, target }))} columns={CHECKS} dense />
      </Block>
      <TrendChart<UptimeView['rows'][number]> title="Availability" info="The share of checks that passed in each stretch." range={meta.range} rows={data.rows} max={1} format={(value) => percent(value, 2)} series={checks.slice(0, 4).map((check, i) => ({ label: check.name, colour: COLOURS[i], value: (row) => row.values[check.id] ?? null }))} />
      <Block title="Day by day" info="Green: as much as promised, or more. Amber: less. Red: a day with an outage. Dashed: not measured.">
        <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
          {checks.map((check) => (
            <Calendar key={check.id} check={check} target={target} />
          ))}
        </div>
      </Block>
      <Block title="Outages">
        <DataList rows={outages} columns={OUTAGES} dense empty={<EmptyState title={known.length ? 'No outage in this period' : 'No data in this period'} />} />
      </Block>
    </>
  );
}

export default function UptimeScreen() {
  return (
    <MonitoringScreen<UptimeView> section="uptime" title="Uptime & SLA" icon={Activity} crumbs={[{ label: 'Uptime & SLA' }]} pickService={false}>
      {(data) => <Content data={data} />}
    </MonitoringScreen>
  );
}
