'use client';

/** Server Monitoring › Alerts: what is wrong now, who has taken it on, and who was told. */

import { useState } from 'react';
import Link from 'next/link';
import { BellRing, Check, SlidersHorizontal, UserPlus } from 'lucide-react';

import { EmptyState, FactGrid, SectionTitle } from '@/components/application-update-status/ui';
import { CellLink, DataList, type ListColumn } from '@/components/shared/data-list';
import { StatusBadge, type StatusTone } from '@/components/shared/status-badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { useToast } from '@/hooks/use-toast';
import { ago, count, moment, span } from '@/lib/server-monitoring/format';
import { ALERT_EVENTS, ALERT_KINDS, ALERT_SEVERITIES, ALERT_STATUSES, ALERT_TYPES, DELIVERY_TRIES, figureText, kindOf, type AlertSeverity, type AlertStatus, type Delivery } from '@/lib/server-monitoring/ops/alerts';
import type { AlertDetailView, AlertRow, AlertsView } from '@/lib/server-monitoring/ops/views';
import { MONITORING_ROOT } from '@/lib/server-monitoring/permissions';

import { Block, LINK, ListView, Nowrap, Pick } from './app-parts';
import { monitoringPut, useMonitoringRights, useViewState } from './api';
import { Figure, FigureStrip } from './figures';
import { OpenIncident } from './incident-link';
import { PersonDialog } from './people';
import { PlainScreen } from './plain';
import { Notice } from './screen';

export const ALERTS = `${MONITORING_ROOT}/alerts`;
export const ALERT_TONE: Record<AlertSeverity, StatusTone> = { critical: 'danger', warning: 'warning', info: 'info' };
const STATUS_TONE: Record<AlertStatus, StatusTone> = { open: 'danger', acknowledged: 'warning', cleared: 'success' };
const lasted = (row: Pick<AlertRow, 'openedAt' | 'clearedAt'>, now: number) => span(((row.clearedAt ?? now) - row.openedAt) / 60_000);

function List({ data }: { data: AlertsView }) {
  const view = useViewState();
  // The address without a status shows what is going on; "all" has to be asked for.
  const status = view.param('status') || 'active';
  const [severity, type] = [view.param('severity'), view.param('type')];
  const href = (id: string) => view.href(ALERTS, { alert: id });
  const rows = data.rows.filter((row) => (status === 'all' || (status === 'active' ? row.status !== 'cleared' : row.status === status)) && (!severity || row.severity === severity) && (!type || row.type === type));
  const columns: Array<ListColumn<AlertRow>> = [
    { header: 'Alert', mobile: 'title', cell: (row) => <CellLink href={href(row.id)} className={LINK}>{ALERT_KINDS[row.type].label}</CellLink> },
    { header: 'Severity', mobile: 'aside', cell: (row) => <StatusBadge tone={ALERT_TONE[row.severity]}>{ALERT_SEVERITIES[row.severity]}</StatusBadge> },
    { header: 'About', cell: (row) => <span className="break-all">{row.target}</span> },
    { header: 'Now', align: 'right', cell: (row) => <Nowrap>{figureText(row.type, row.value) || 'No figure'}</Nowrap> },
    { header: 'Status', cell: (row) => <StatusBadge tone={STATUS_TONE[row.status]}>{ALERT_STATUSES[row.status]}</StatusBadge> },
    { header: 'Opened', cell: (row) => <Nowrap>{moment(row.openedAt)}</Nowrap> },
    { header: 'Lasts', align: 'right', cell: (row) => <Nowrap>{lasted(row, data.now)}</Nowrap> },
    { header: 'Owner', cell: (row) => row.owner?.name ?? 'Nobody' },
    { header: 'Told', align: 'right', className: 'hidden 2xl:table-cell', mobile: 'omit', cell: (row) => (row.silent ? 'Kept quiet' : count(row.told)) },
  ];
  return (
    <>
      {data.maintenance ? <Notice tone="blue">Maintenance until {moment(data.maintenance.to)}{data.maintenance.reason ? `: ${data.maintenance.reason}` : ''}. Alerts are kept, and nobody is told.</Notice> : null}
      {data.ranAt === null ? <Notice tone="amber">Alerts are not running yet: the scheduled job has never run.</Notice> : data.now - data.ranAt > 20 * 60_000 ? <Notice tone="red">Alerts were last looked at {ago(data.ranAt, data.now)}. The scheduled job is not running, so nothing new would be noticed.</Notice> : null}
      {data.recipients + data.channels === 0 ? <Notice tone="amber">Nobody is told of an alert yet. Choose people and channels under Rules and channels.</Notice> : null}
      <FigureStrip label="Alerts" columns={4}>
        <Figure label="Going on" value={data.ranAt === null ? 'No data' : count(data.open)} />
        <Figure label="Critical" value={data.ranAt === null ? 'No data' : count(data.critical)} tone={data.critical ? 'critical' : 'plain'} says="Look first" />
        <Figure label="Not acknowledged" value={data.ranAt === null ? 'No data' : count(data.unacknowledged)} tone={data.unacknowledged ? 'warning' : 'plain'} says="Take on" />
        <Figure label="Last looked at" value={data.ranAt === null ? 'Never' : ago(data.ranAt, data.now)} info="Every five minutes, by the scheduled job." />
      </FigureStrip>
      <Block title="Alerts" info="The newest 300. An alert opens once, stays until the figures are clearly better, and then clears by itself.">
        <ListView
          rows={rows}
          columns={columns}
          textOf={(row) => `${ALERT_KINDS[row.type].label} ${row.target} ${row.detail}`}
          search="Search alerts"
          activeCount={[severity, type, status === 'active' ? '' : status].filter(Boolean).length}
          onClear={() => view.change({ status: null, severity: null, type: null })}
          filters={
            <>
              <Pick label="Status" value={status} onChange={(value) => view.change({ status: value === 'active' ? null : value })} options={[{ value: 'active', label: 'Going on' }, ...Object.entries(ALERT_STATUSES).map(([value, label]) => ({ value, label })), { value: 'all', label: 'All alerts' }]} />
              <Pick label="Severity" all="Any severity" value={severity} onChange={(value) => view.change({ severity: value })} options={Object.entries(ALERT_SEVERITIES).map(([value, label]) => ({ value, label }))} />
              <Pick label="Kind" all="Any kind" value={type} onChange={(value) => view.change({ type: value })} options={ALERT_TYPES.map((value) => ({ value, label: ALERT_KINDS[value].label }))} />
            </>
          }
          empty={data.ranAt === null ? 'Nothing has been looked at yet' : 'Nothing is wrong'}
          cardHref={(row) => href(row.id)}
        />
      </Block>
    </>
  );
}

type Sent = Delivery & { id: string };
function Detail({ data, reload }: { data: AlertDetailView; reload: () => void }) {
  const { rights } = useMonitoringRights();
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const { alert, rule, now } = data;
  const kind = kindOf(alert.type);
  const save = async (change: { acknowledge?: boolean; owner?: string | null }, done: string) => {
    setBusy(true);
    try {
      await monitoringPut('alert', { id: alert.id, ...change });
      toast({ title: done });
      setChoosing(false);
      reload();
    } catch (error) {
      toast({ title: 'Could not save', description: error instanceof Error ? error.message : 'Please try again.', variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };
  const state = (sent: Delivery): { label: string; tone: StatusTone } => (sent.sentAt !== null ? { label: 'Sent', tone: 'success' } : sent.tries >= DELIVERY_TRIES ? { label: 'Given up', tone: 'danger' } : sent.tries ? { label: 'Will be tried again', tone: 'warning' } : { label: 'Waiting', tone: 'neutral' });
  const columns: Array<ListColumn<Sent>> = [
    { header: 'Told about', mobile: 'title', cell: (row) => <span className="font-medium">{ALERT_EVENTS[row.event]}</span> },
    { header: 'By', cell: (row) => data.channels[row.channel] ?? 'A channel since removed' },
    { header: 'Result', mobile: 'aside', cell: (row) => <StatusBadge tone={state(row).tone}>{state(row).label}</StatusBadge> },
    { header: 'Sent', cell: (row) => (row.sentAt === null ? 'Not yet' : moment(row.sentAt)) },
    { header: 'Tries', align: 'right', cell: (row) => count(row.tries) },
    { header: 'Problem', cell: (row) => <span className="whitespace-normal break-words">{row.sentAt === null && row.error ? row.error : 'None'}</span> },
  ];
  const own = rights.alertsAcknowledge && alert.status !== 'cleared';
  return (
    <>
      <Card className="min-w-0">
        <CardContent className="flex flex-col gap-4 p-4 sm:p-5">
          <SectionTitle actions={<StatusBadge tone={STATUS_TONE[alert.status]}>{ALERT_STATUSES[alert.status]}</StatusBadge>}>{alert.target}</SectionTitle>
          {alert.detail || alert.amounts ? <p className="break-words text-sm text-foreground">{[alert.detail, alert.amounts].filter(Boolean).join(' ')}</p> : null}
          <FactGrid
            facts={[
              ['Severity', ALERT_SEVERITIES[alert.severity]],
              ...(kind.limits ? ([[alert.status === 'cleared' ? 'At the end' : 'Now', figureText(alert.type, alert.value) || 'No data'], ['At its worst', figureText(alert.type, alert.worst) || 'No data'], ['An alert from', figureText(alert.type, alert.threshold)]] as Array<[string, string]>) : []),
              ...(kind.sustained ? ([['For at least', span(rule.minutes)]] as Array<[string, string]>) : []),
              ['Opened', moment(alert.openedAt)],
              [alert.status === 'cleared' ? 'Lasted' : 'Has lasted', lasted(alert, now)],
              ['Cleared', alert.clearedAt === null ? 'Not yet' : moment(alert.clearedAt)],
              ...(alert.closed ? ([['Closed without being over', alert.closed]] as Array<[string, string]>) : []),
              ['Acknowledged', alert.acknowledgedAt === null ? 'Not yet' : `${moment(alert.acknowledgedAt)}, by ${alert.acknowledgedBy?.name ?? 'somebody'}`],
              ['Owner', alert.owner?.name ?? 'Nobody'],
              ['Escalated', alert.escalatedAt === null ? 'No' : moment(alert.escalatedAt)],
              ...(alert.silent ? ([['Nobody was told', alert.silent]] as Array<[string, string]>) : []),
              ...(data.incidents.length ? ([['Incidents', <span key="incidents" className="flex flex-col">{data.incidents.map((item) => <Link key={item.id} className={LINK} href={`${MONITORING_ROOT}/incidents?incident=${encodeURIComponent(item.id)}`}>INC-{item.number} {item.title}</Link>)}</span>]] as Array<[string, React.ReactNode]>) : []),
            ]}
          />
          <div className="flex flex-wrap gap-2">
            {own && alert.status === 'open' ? (
              <Button size="sm" disabled={busy} onClick={() => void save({ acknowledge: true }, 'Acknowledged')}>
                <Check className="mr-1.5 h-4 w-4" />
                Acknowledge
              </Button>
            ) : null}
            {own ? (
              <Button size="sm" variant="outline" disabled={busy} onClick={() => setChoosing(true)}>
                <UserPlus className="mr-1.5 h-4 w-4" />
                {alert.owner ? 'Give to someone else' : 'Give to someone'}
              </Button>
            ) : null}
            {data.incidents.length ? null : <OpenIncident title={`${kind.label}: ${alert.target}`} link={{ kind: 'alerts', value: alert.id }} startedAt={alert.openedAt} />}
          </div>
        </CardContent>
      </Card>
      <Block title="Who was told" info="Each is told once when it opens, once if it is escalated, and once when it is over. What cannot be sent is tried up to five times.">
        <DataList rows={[...alert.deliveries].reverse().map((sent) => ({ ...sent, id: sent.key }))} columns={columns} dense empty={<EmptyState title={alert.silent ? 'Nobody, on purpose' : 'Nobody was set to be told'} />} />
      </Block>
      {choosing ? <PersonDialog title="Give the alert to" open busy={busy} onOpenChange={setChoosing} onPick={({ id }) => void save({ owner: id }, 'Given')} /> : null}
    </>
  );
}

export default function AlertsScreen() {
  const view = useViewState();
  const { rights } = useMonitoringRights();
  const id = view.param('alert');
  if (id) {
    return (
      <PlainScreen<AlertDetailView> key={id} path={`alert?alert=${encodeURIComponent(id)}`} title={(data) => (data ? ALERT_KINDS[data.alert.type].label : 'Alert')} icon={BellRing} crumbs={[{ label: 'Alerts', href: view.without('alert') }]} backFallback={view.without('alert')} every={60}>
        {(data, reload) => <Detail data={data} reload={reload} />}
      </PlainScreen>
    );
  }
  return (
    <PlainScreen<AlertsView>
      key="list"
      path="alerts"
      title="Alerts"
      icon={BellRing}
      crumbs={[{ label: 'Alerts' }]}
      every={60}
      actions={
        rights.alertsManage ? (
          <Button asChild size="sm" variant="outline" className="h-9">
            <Link href={`${ALERTS}/rules`}>
              <SlidersHorizontal className="mr-1.5 h-4 w-4" />
              Rules and channels
            </Link>
          </Button>
        ) : null
      }
    >
      {(data) => <List data={data} />}
    </PlainScreen>
  );
}
