'use client';

/** Server Monitoring › Network: the traffic of the instances. */

import { Network } from 'lucide-react';

import { EmptyState, SectionTitle } from '@/components/application-update-status/ui';
import { DataList, type ListColumn } from '@/components/shared/data-list';
import { StatusBadge } from '@/components/shared/status-badge';
import { bytes, stretch } from '@/lib/server-monitoring/format';
import type { NetworkView } from '@/lib/server-monitoring/types';

import { ShareChart, TrendChart } from './charts';
import { against } from './dashboard';
import { Figure, FigureStrip } from './figures';
import { MonitoringScreen } from './screen';

/** Google's names for where traffic goes. */
const KIND: Record<string, string> = { internet: 'Internet', google: 'Google services', private: 'Private network' };
const partsOf = (by: Record<string, number>, known: boolean) => {
  const named = Object.entries(by).map(([kind, value]) => ({ label: KIND[kind] ?? (kind || 'Not named'), value: value as number | null }));
  return named.length || !known ? named.sort((a, b) => b.value! - a.value!) : [{ label: 'All', value: 0 }];
};
const each = (total: number | null, requests: number | null) => (total === null || !requests ? null : total / requests);
const speed = (total: number | null, seconds: number) => (total === null || !seconds ? 'No data' : `${bytes(total / seconds)}/s`);

type SpikeRow = NetworkView['spikes'][number] & { id: string };

function Content({ data }: { data: NetworkView }) {
  const { meta, total, previous, rows, previousRows, seconds } = data;
  const { range } = meta;
  const columns: Array<ListColumn<SpikeRow>> = [
    { header: 'When', mobile: 'title', cell: (row) => <span className="font-medium">{stretch(row.t, 'hour')}</span> },
    { header: 'Direction', mobile: 'aside', cell: (row) => <StatusBadge tone="info">{row.direction === 'sent' ? 'Sent' : 'Received'}</StatusBadge> },
    { header: 'Traffic', align: 'right', cell: (row) => bytes(row.value) },
    { header: 'Usual', align: 'right', cell: (row) => bytes(row.usual) },
    { header: 'Times the usual', align: 'right', cell: (row) => (row.value / row.usual).toFixed(1) },
  ];
  return (
    <>
      <FigureStrip label="Traffic in the period" columns={6}>
        <Figure label="Received" value={bytes(total.received)} detail={against(total.received, previous.received)} info="Bytes that reached the instances: requests, and answers from the database and other services." />
        <Figure label="Sent" value={bytes(total.sent)} detail={against(total.sent, previous.sent)} info="Bytes the instances sent: answers to users, and requests to the database and other services." />
        <Figure label="Receiving" value={speed(total.received, seconds)} detail="On average" />
        <Figure label="Sending" value={speed(total.sent, seconds)} detail="On average" />
        <Figure label="Received per request" value={bytes(each(total.received, total.requests))} detail={against(each(total.received, total.requests), each(previous.received, previous.requests))} info="All bytes received, divided by the requests. It includes what the database answered, so it is more than the size of a request." />
        <Figure label="Sent per request" value={bytes(each(total.sent, total.requests))} detail={against(each(total.sent, total.requests), each(previous.sent, previous.requests))} info="All bytes sent, divided by the requests. It includes what was sent to the database, so it is more than the size of an answer." />
      </FigureStrip>
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <TrendChart title="Received" info="With the period before under it. Google runs the network itself, so there is nothing about cables or switches to show." range={range} rows={rows} previousRows={previousRows} format={bytes} series={[{ label: 'Period before', colour: 'grey', value: (p) => p.received, previous: true }, { label: 'Received', colour: 's1', value: (p) => p.received }]} />
        <TrendChart title="Sent" range={range} rows={rows} previousRows={previousRows} format={bytes} series={[{ label: 'Period before', colour: 'grey', value: (p) => p.sent, previous: true }, { label: 'Sent', colour: 's2', value: (p) => p.sent }]} />
        <ShareChart title="Received from" parts={partsOf(data.receivedBy, total.received !== null)} format={bytes} />
        <ShareChart title="Sent to" parts={partsOf(data.sentBy, total.sent !== null)} format={bytes} />
      </div>
      <section className="flex min-w-0 flex-col gap-2">
        <SectionTitle info="Whole hours with at least three times the usual traffic. Usual is the middle of the same hour on the 14 days before it. The newest 20.">Spikes</SectionTitle>
        <DataList rows={data.spikes.map((spike) => ({ ...spike, id: `${spike.direction}${spike.t}` }))} columns={columns} dense empty={<EmptyState title={total.sent === null && total.received === null ? 'No data in this period' : 'No spike in this period'} />} />
      </section>
    </>
  );
}

export default function NetworkScreen() {
  return (
    <MonitoringScreen<NetworkView> section="network" title="Network" icon={Network} crumbs={[{ label: 'Network' }]}>
      {(data) => <Content data={data} />}
    </MonitoringScreen>
  );
}
