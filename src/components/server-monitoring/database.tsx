'use client';

/** Server Monitoring › Database Usage: what Firestore did, what for, and what it cost. */

import { Database } from 'lucide-react';

import { EmptyState } from '@/components/application-update-status/ui';
import { DataList, type ListColumn } from '@/components/shared/data-list';
import type { CollectionRow, DatabaseView } from '@/lib/server-monitoring/ops/views';
import { NO_DATA, ago, count, duration, moment, percent, stretch } from '@/lib/server-monitoring/format';

import { Block, ListView, Nowrap } from './app-parts';
import { ShareChart, StackedChart, TrendChart } from './charts';
import { against } from './dashboard';
import { Figure, FigureStrip } from './figures';
import { InsightList } from './insights';
import { MonitoringScreen, Notice } from './screen';

const COLLECTIONS: Array<ListColumn<CollectionRow & { id: string }>> = [
  { header: 'Collection', mobile: 'title', cell: (row) => <span className="break-all font-medium">{row.name}</span> },
  { header: 'Documents', align: 'right', mobile: 'aside', cell: (row) => count(row.docs) },
  { header: 'Reads', align: 'right', cell: (row) => count(row.n) },
  { header: 'Documents a read', align: 'right', cell: (row) => count(row.each, 1) },
  { header: 'Repeated', align: 'right', cell: (row) => count(row.repeated) },
  { header: 'Modules', cell: (row) => <span className="whitespace-normal">{row.modules.join(', ') || 'Outside a request'}</span> },
];
type Operation = DatabaseView['operations'][number] & { id: string };
const OPERATIONS: Array<ListColumn<Operation>> = [
  { header: 'Operation', mobile: 'title', cell: (row) => <span className="font-medium">{row.name}</span> },
  { header: 'Calls', align: 'right', mobile: 'aside', cell: (row) => count(row.n) },
  { header: 'Average', align: 'right', cell: (row) => <Nowrap>{duration(row.avg)}</Nowrap> },
  { header: 'P95', align: 'right', cell: (row) => <Nowrap>{duration(row.p95)}</Nowrap> },
  { header: 'Failed', align: 'right', cell: (row) => count(row.failed) },
  { header: 'Declined', align: 'right', cell: (row) => count(row.refused) },
];
type Spike = DatabaseView['spikes'][number] & { id: string };
const SPIKES: Array<ListColumn<Spike>> = [
  { header: 'When', mobile: 'title', cell: (row) => <span className="font-medium">{stretch(row.t, 'hour')}</span> },
  { header: 'Reads', align: 'right', mobile: 'aside', cell: (row) => count(row.value) },
  { header: 'Usual', align: 'right', cell: (row) => count(row.usual) },
  { header: 'Times the usual', align: 'right', cell: (row) => count(row.value / row.usual, 1) },
];

function Content({ data }: { data: DatabaseView }) {
  const { meta, total, previous, rows, previousRows, limit, backups, cost } = data;
  const { range } = meta;
  const denied = data.answers?.filter((item) => /PERMISSION_DENIED/i.test(item.code)).reduce((sum, item) => sum + item.n, 0) ?? null;
  const exhausted = data.answers?.filter((item) => /RESOURCE_EXHAUSTED/i.test(item.code)).reduce((sum, item) => sum + item.n, 0) ?? null;
  const aborted = data.answers?.filter((item) => /ABORTED/i.test(item.code)).reduce((sum, item) => sum + item.n, 0) ?? null;
  const share = limit && limit.today !== null ? limit.today / limit.daily : null;
  return (
    <>
      <FigureStrip label="Measured by Google" titled columns={5}>
        <Figure label="Reads" value={count(total.reads)} detail={against(total.reads, previous.reads)} info="Documents, by every client: browsers, phones and the server. Each is billed." />
        <Figure label="Writes" value={count(total.writes)} detail={against(total.writes, previous.writes)} />
        <Figure label="Deletes" value={count(total.deletes)} detail={against(total.deletes, previous.deletes)} />
        <Figure label="Reads a request" value={total.reads !== null && total.requests ? count(total.reads / total.requests, 1) : NO_DATA} info="All reads, divided by the requests to the server. Browsers read without asking the server, so this is a figure to compare with itself." />
        <Figure label="Most connections" value={count(data.connections)} info="At once. Every browser or phone with the app open holds one." />
        <Figure label="Access refused" value={count(denied)} info="Calls turned down by the security rules, or for want of a permission." />
        <Figure label="Transactions broken off" value={count(aborted)} info="Two wanted to change the same thing. The library tries again by itself." />
        <Figure label="Over quota" value={count(exhausted)} />
        <Figure label="Daily limit used" value={limit ? percent(share, 0) : 'Not set up yet'} detail={limit ? `${count(limit.today)} of ${count(limit.daily)} reads today` : undefined} tone={share !== null && share >= 1 ? 'critical' : share !== null && share >= 0.8 ? 'warning' : 'plain'} info="Against the limit you set in Settings › Cost and service levels." />
        <Figure label="Cost this month" value={cost ? `${count(cost.value, 2)} ${cost.currency}` : NO_DATA} info="As Google reported it so far. Needs the billing export, and the permission for Cloud Billing. The size of the database is not shown: see it in Google Cloud under Firestore › Usage." />
      </FigureStrip>
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <TrendChart title="Reads against the period before" range={range} rows={rows} previousRows={previousRows} format={count} series={[{ label: 'Period before', colour: 'grey', value: (p) => p.reads, previous: true }, { label: 'This period', colour: 's1', value: (p) => p.reads }]} />
        <StackedChart title="Writes and deletes" range={range} rows={rows} format={count} series={[{ label: 'Writes', colour: 's2', value: (p) => p.writes }, { label: 'Deletes', colour: 's3', value: (p) => p.deletes }]} />
        <ShareChart title="How calls were answered" info="By the names Firestore gives its answers." parts={(data.answers ?? []).slice(0, 8).map(({ code, n }) => ({ label: code, value: n, colour: code === 'OK' ? 's1' : 's4' }))} of={(data.answers ?? []).reduce((sum, item) => sum + item.n, 0)} format={count} />
        {data.tracked ? <ShareChart title="Documents read by the server, by collection" parts={data.collections.slice(0, 8).map(({ name, docs }) => ({ label: name, value: docs }))} of={data.collections.reduce((sum, item) => sum + item.docs, 0)} format={count} /> : null}
      </div>
      <Block title="Hours with far more reads than usual" info="Three times the same hour of the 14 days before, or more. The newest 20.">
        <DataList rows={data.spikes.map((spike) => ({ ...spike, id: String(spike.t) }))} columns={SPIKES} dense empty={<EmptyState title={total.reads === null ? 'No data in this period' : 'No such hour in this period'} />} />
      </Block>
      <Block title="Collections read by the server" info="An estimate of the app’s own tracker, which sees what the server asks for. What browsers and phones read directly is not in it. Repeated are reads after the fifth of the same collection within one request.">
        {data.tracked ? (
          <ListView rows={data.collections.map((row) => ({ ...row, id: row.name }))} columns={COLLECTIONS} textOf={(row) => `${row.name} ${row.modules.join(' ')}`} orders={[{ value: 'docs', label: 'Most documents', by: (row) => row.docs }, { value: 'n', label: 'Most reads', by: (row) => row.n }, { value: 'each', label: 'Largest reads', by: (row) => row.each }, { value: 'repeated', label: 'Most repeated', by: (row) => row.repeated }]} search="Search collections" empty="The server read nothing in this period" />
        ) : (
          <EmptyState title="The tracker has not reported in this period">It counts from the first deployment that holds this screen.</EmptyState>
        )}
      </Block>
      <Block title="Calls of the server" info="As the server sees them, the way there and back included. Declined: the database worked, and the answer was no, such as a document that exists already or does not.">
        <DataList rows={data.operations.map((row) => ({ ...row, id: row.name }))} columns={OPERATIONS} dense empty={<EmptyState title="No call was counted in this period" />} />
      </Block>
      {data.advice.length ? (
        <Block title="What could be better" info="By fixed rules, from the figures above. Nothing is changed by itself.">
          <InsightList insights={data.advice} />
        </Block>
      ) : null}
      <Block title="Backups">
        {!backups || backups.at === null ? (
          backups?.error ? <Notice tone="amber">Backups could not be read: {backups.error}</Notice> : <EmptyState title="Backups have not been read yet" />
        ) : (
          <>
            {backups.error ? <Notice tone="amber">Not read since {moment(backups.at)}: {backups.error}</Notice> : null}
            {backups.schedules.length ? null : <Notice tone="red">No backup is scheduled. Data deleted by mistake could not be brought back.</Notice>}
            <FigureStrip label="Backups" columns={3}>
              <Figure label="Schedule" value={backups.schedules.map((plan) => plan.every).join('; ') || 'None'} detail={backups.schedules[0]?.keepDays ? `Kept for ${backups.schedules[0].keepDays} days` : undefined} />
              <Figure label="Newest backup" value={backups.newest ? ago(backups.newest, meta.now) : 'None'} detail={backups.newest ? moment(backups.newest) : undefined} />
              <Figure label="Backups kept" value={count(backups.count)} />
            </FigureStrip>
          </>
        )}
      </Block>
    </>
  );
}

export default function DatabaseScreen() {
  return (
    <MonitoringScreen<DatabaseView> section="database" title="Database Usage" icon={Database} crumbs={[{ label: 'Database Usage' }]} pickService={false}>
      {(data) => <Content data={data} />}
    </MonitoringScreen>
  );
}
