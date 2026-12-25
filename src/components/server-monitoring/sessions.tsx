'use client';

/** Server Monitoring › User Sessions: how many people use SEL Live, when and from where. Numbers, not names. */

import { useState } from 'react';
import { Users } from 'lucide-react';

import { EmptyState, SectionTitle } from '@/components/application-update-status/ui';
import { DataList, type ListColumn } from '@/components/shared/data-list';
import type { SessionPerson, SessionsView } from '@/lib/server-monitoring/app/views';
import { count, moment, period, span } from '@/lib/server-monitoring/format';

import { Identities } from './app-parts';
import { useMonitoringRights } from './api';
import { ShareChart, TrendChart } from './charts';
import { Figure, FigureStrip } from './figures';
import { MonitoringScreen, Notice } from './screen';

const PEOPLE: Array<ListColumn<SessionPerson>> = [
  { header: 'Person', mobile: 'title', cell: (row) => <span className="font-medium">{row.name || 'No name'}</span> },
  { header: 'Department', cell: (row) => row.department || 'No department' },
  { header: 'Device', cell: (row) => row.device },
  { header: 'Browser', cell: (row) => (row.app ? 'SEL Live app' : row.browser) },
  { header: 'IP address', cell: (row) => row.ip ?? 'Not recorded' },
  { header: 'Signed in', cell: (row) => <span className="whitespace-nowrap">{moment(row.startedAt)}</span> },
  { header: 'Last active', cell: (row) => <span className="whitespace-nowrap">{moment(row.lastActiveAt)}</span> },
];

function Content({ data }: { data: SessionsView }) {
  const { meta, daysKnown } = data;
  const known = (days: number) => (daysKnown < days ? `Only ${count(daysKnown)} ${daysKnown === 1 ? 'day' : 'days'} known` : 'Estimated');
  const hourly = meta.range.grain !== 'day';
  return (
    <>
      {data.widened ? <Notice tone="blue">Sessions are counted by the hour, so all of today is shown.</Notice> : null}
      <FigureStrip label="People and sessions" columns={8}>
        <Figure label="Active now" value={data.now ? count(data.now.sessions) : 'No data'} detail={data.now ? `${count(data.now.people)} people` : undefined} info="Sessions with a sign of life in the last five minutes. One person on two devices has two." />
        <Figure label="People today" value={count(data.daily)} detail="Estimated" info="Counted after each hour ends, so the hour still running is not in it. A person on several devices counts once." />
        <Figure label="People in 7 days" value={count(data.weekly)} detail={data.weekly === null ? undefined : known(7)} />
        <Figure label="People in 30 days" value={count(data.monthly)} detail={data.monthly === null ? undefined : known(30)} />
        <Figure label="Busiest hour" value={data.peak ? count(data.peak.active) : 'No data'} detail={data.peak ? (hourly ? period(data.peak.t, data.peak.t + 3_600_000) : moment(data.peak.t).split(', ').slice(0, 2).join(', ')) : undefined} info="The most sessions active within one hour." />
        <Figure label="Sessions started" value={count(data.started)} info="Successful sign-ins that opened a new session." />
        <Figure label="Failed sign-ins" value={count(data.failedSignIns)} info="Wrong password, wrong code or a refused Google account, as browsers reported them. Whose they were is not kept." />
        <Figure label="Session length" value={span(data.minutes.median)} detail={data.minutes.n ? `Average ${span(data.minutes.average)}` : undefined} info="Half the sessions that were ended lasted longer than this. Sessions nobody signed out of are not counted." />
      </FigureStrip>
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <TrendChart title="Active sessions" info={hourly ? 'Active within each hour.' : 'The busiest hour of each day.'} range={meta.range} rows={data.points} format={count} series={[{ label: 'Active sessions', colour: 's1', value: (p) => p.active }]} />
        <TrendChart title="People" info="Estimated, each counted once in a stretch." range={meta.range} rows={data.points} format={count} series={[{ label: 'People', colour: 's3', value: (p) => p.people }]} />
        <ShareChart title="People by department" parts={data.departments.slice(0, 8).map(({ name, people }) => ({ label: name, value: people }))} of={data.departments.reduce((sum, item) => sum + item.people, 0)} format={count} />
        <ShareChart title="People by module" info="Somebody who used two modules is in both." parts={data.modules.slice(0, 8).map(({ module: name, people }) => ({ label: name, value: people }))} of={null} format={count} />
        <ShareChart title="Browser or app" info="Sessions in the busiest hour of each. The two hours need not be the same." of={null} parts={data.app + data.web ? [{ label: 'Browser', value: data.web }, { label: 'SEL Live app', value: data.app, colour: 's3' }] : []} format={count} />
        <ShareChart title="Devices" info="Sessions in the busiest hour of each. The hours need not be the same." of={null} parts={data.devices.map(({ name, sessions }) => ({ label: name, value: sessions }))} format={count} />
      </div>
      {data.who ? (
        <section className="flex min-w-0 flex-col gap-2">
          <SectionTitle info="Sessions active in the last 30 minutes, with names and IP addresses. Each look is written to the audit trail, so nothing refreshes by itself meanwhile.">Who is active</SectionTitle>
          <DataList rows={data.who} columns={PEOPLE} dense empty={<EmptyState title="Nobody was active in the last 30 minutes" />} />
        </section>
      ) : null}
    </>
  );
}

export default function SessionsScreen() {
  const [reveal, setReveal] = useState(false);
  const { rights } = useMonitoringRights();
  return (
    <MonitoringScreen<SessionsView>
      still={reveal}
      actions={rights.sensitive ? <Identities on={reveal} onChange={setReveal} what="Show who is active, with IP addresses" /> : null}
      section="sessions" extra={reveal ? 'reveal=1' : ''} title="User Sessions" icon={Users} crumbs={[{ label: 'User Sessions' }]} pickService={false}>
      {(data) => <Content data={data} />}
    </MonitoringScreen>
  );
}
