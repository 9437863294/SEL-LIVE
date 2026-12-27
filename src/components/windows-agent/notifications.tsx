'use client';

import { useMemo, useState } from 'react';
import { BellRing, CalendarClock, ExternalLink, Send, X } from 'lucide-react';
import { getAuth } from 'firebase/auth';

import { HrAccessDenied, HrDataList, HrLoader, hrDialog, type HrListColumn } from '@/components/hr/hr-ui';
import { Figure, FigureStrip } from '@/components/server-monitoring/figures';
import { ClampedText } from '@/components/shared/clamped-text';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { FilterBar, SearchInput } from '@/components/shared/filter-bar';
import { InfoTip } from '@/components/shared/info-tip';
import { StatusBadge, type StatusTone } from '@/components/shared/status-badge';
import { TableCard } from '@/components/shared/table-card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { hasPermission } from '@/lib/access-control';
import { cn } from '@/lib/utils';
import { WINDOWS_AGENT_RESOURCES, type AgentNotificationPriority, type AgentNotificationType, type NotificationReceiptStatus, type WindowsNotification, type WindowsNotificationReceipt } from '@/lib/windows-agent';
import { canBroadcastNotifications, canSendNotifications, canViewDelivery } from '@/lib/windows-agent-permissions';
import { cancelNotification, fetchNotificationReceipts, fetchNotifications } from '@/lib/windows-agent-service';
import { useTickingNow, useWindowsAgent, useWindowsAgentAction, useWindowsAgentQuery } from './hooks';
import { PersonSelect, personLine } from './person-select';
import { AgentHeader, DateTime, EmptyRows, LimitNotice, LoadFailed, Notice, Value } from './ui';

/**
 * §38's composer and §39's delivery report.
 *
 * The figures are read straight off each notification's `deliveryCounts`, which the receipts keep
 * current, so the register is one read. Who is behind a figure is asked of the server for one alert
 * at a time, when its row is opened.
 */

/** How many alerts the register reads. */
const SHOWN = 200;

const TYPE_LABELS: Record<AgentNotificationType, string> = {
  ANNOUNCEMENT: 'Announcement',
  TASK: 'Task',
  APPROVAL: 'Approval',
  REMINDER: 'Reminder',
  MEETING: 'Meeting',
  HR: 'HR',
  FINANCE: 'Finance',
  PROJECT: 'Project',
  DOCUMENT: 'Document',
  SYSTEM: 'System',
};
const TYPES = Object.keys(TYPE_LABELS) as AgentNotificationType[];

const PRIORITY_LABELS: Record<AgentNotificationPriority, string> = { LOW: 'Low', NORMAL: 'Normal', HIGH: 'High', CRITICAL: 'Critical' };

/** With what cancelling adds to the stored alert. */
type Alert = WindowsNotification;
type Receipt = WindowsNotificationReceipt & { deviceName?: string | null };

type AlertState = 'SCHEDULED' | 'SHOWING' | 'ENDED' | 'CANCELLED';
const STATES: Record<AlertState, { label: string; tone: StatusTone }> = {
  SCHEDULED: { label: 'Scheduled', tone: 'info' },
  SHOWING: { label: 'Being delivered', tone: 'success' },
  ENDED: { label: 'Ended', tone: 'neutral' },
  CANCELLED: { label: 'Cancelled', tone: 'danger' },
};

/** Alerts sent before an end was stored are given up on after a fortnight, so theirs is reckoned. */
const endOf = (alert: Alert): number => Date.parse(alert.expiresAt ?? '') || (Date.parse(alert.createdAtIso) || 0) + 14 * 86_400_000;

function stateOf(alert: Alert, now: Date): AlertState {
  if (alert.cancelledAt) return 'CANCELLED';
  if (Date.parse(alert.startAt) > now.getTime()) return 'SCHEDULED';
  return endOf(alert) <= now.getTime() ? 'ENDED' : 'SHOWING';
}

const count = (value: number) => value.toLocaleString('en-IN');
const share = (part: number, whole: number) => (whole > 0 ? `${Math.round((part / whole) * 100)}% of recipients` : undefined);

/* ── the register ────────────────────────────────────────────────────────────────────────────── */

export function NotificationsPage() {
  const { viewer, loading } = useWindowsAgent();
  const now = useTickingNow(60_000);
  const [composing, setComposing] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [type, setType] = useState<'all' | AgentNotificationType>('all');
  const [state, setState] = useState<'all' | AlertState>('all');

  const allowed = canSendNotifications(viewer) || hasPermission(viewer.permissions, WINDOWS_AGENT_RESOURCES.notifications, 'View');
  const seesPeople = canViewDelivery(viewer);

  const notifications = useWindowsAgentQuery('Loading alerts', () => fetchNotifications(SHOWN), [], { enabled: allowed && !loading });

  const rows = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return ((notifications.data ?? []) as Alert[])
      .filter((row) => type === 'all' || row.type === type)
      .filter((row) => state === 'all' || stateOf(row, now) === state)
      .filter((row) => !needle || [row.title, row.message, row.createdByName].some((text) => (text ?? '').toLowerCase().includes(needle)));
  }, [notifications.data, search, type, state, now]);

  const totals = useMemo(() => {
    const sum = (list: Alert[], pick: (counts: WindowsNotification['deliveryCounts']) => number) => list.reduce((total, row) => total + (row.deliveryCounts ? pick(row.deliveryCounts) || 0 : 0), 0);
    const asking = rows.filter((row) => row.requireAcknowledgement);
    return {
      recipients: sum(rows, (counts) => counts.recipients),
      delivered: sum(rows, (counts) => counts.delivered),
      displayed: sum(rows, (counts) => counts.displayed),
      failed: sum(rows, (counts) => counts.failed),
      asked: sum(asking, (counts) => counts.recipients),
      acknowledged: sum(asking, (counts) => counts.acknowledged),
    };
  }, [rows]);

  if (loading) return <HrLoader label="Loading alerts" />;
  if (!allowed) return <HrAccessDenied what="desktop alerts" />;

  const all = notifications.data ?? [];
  const opened = openId ? (all as Alert[]).find((row) => row.id === openId) : undefined;

  const columns: HrListColumn<Alert>[] = [
    { header: 'Title', mobile: 'title', className: 'min-w-[11rem]', cell: (row) => <span className="font-medium">{row.title}</span> },
    { header: 'Message', className: 'hidden min-w-[14rem] max-w-[22rem] 2xl:table-cell', mobile: 'omit', cell: (row) => <ClampedText text={row.message} lines={2} className="text-sm text-muted-foreground" /> },
    { header: 'Type', mobile: 'detail', cell: (row) => <Badge variant="neutral">{TYPE_LABELS[row.type] ?? row.type}</Badge> },
    {
      header: 'State',
      mobile: 'aside',
      cell: (row) => {
        const meta = STATES[stateOf(row, now)];
        return (
          <StatusBadge tone={meta.tone} className="whitespace-nowrap">
            {meta.label}
          </StatusBadge>
        );
      },
    },
    { header: 'Sent', mobile: 'detail', cell: (row) => <DateTime value={row.createdAtIso} /> },
    { header: 'By', className: 'hidden 2xl:table-cell', mobile: 'detail', cell: (row) => <Value>{row.createdByName}</Value> },
    { header: 'Recipients', align: 'right', mobile: 'detail', cell: (row) => <Count value={row.deliveryCounts?.recipients} /> },
    { header: 'Reached', align: 'right', mobile: 'detail', cell: (row) => <Count value={row.deliveryCounts?.delivered} of={row.deliveryCounts?.recipients} /> },
    { header: 'Shown', align: 'right', mobile: 'detail', cell: (row) => <Count value={row.deliveryCounts?.displayed} of={row.deliveryCounts?.recipients} /> },
    { header: 'Clicked', align: 'right', className: 'hidden lg:table-cell', mobile: 'detail', cell: (row) => <Count value={row.deliveryCounts?.clicked} of={row.deliveryCounts?.recipients} /> },
    {
      header: 'Failed',
      align: 'right',
      mobile: 'detail',
      cell: (row) => <Count value={row.deliveryCounts?.failed} className={(row.deliveryCounts?.failed ?? 0) > 0 ? 'font-semibold text-red-700' : undefined} />,
    },
    {
      header: 'Delivery',
      align: 'right',
      mobile: 'footer',
      cell: (row) => (
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={(event) => {
            event.stopPropagation();
            setOpenId(row.id);
          }}
          aria-label={`Open “${row.title}”`}
        >
          Open
        </Button>
      ),
    },
  ];

  const isFiltered = Boolean(search.trim()) || type !== 'all' || state !== 'all';
  const clear = () => {
    setSearch('');
    setType('all');
    setState('all');
  };

  return (
    <div className="space-y-4">
      <AgentHeader
        title="Desktop alerts"
        icon={BellRing}
        actions={
          canSendNotifications(viewer) ? (
            <Button size="sm" onClick={() => setComposing(true)}>
              <Send className="mr-2 h-4 w-4" aria-hidden />
              Send an alert
            </Button>
          ) : null
        }
      />

      {notifications.error ? (
        <LoadFailed error={notifications.error} onRetry={notifications.refresh} />
      ) : (
        <FigureStrip label="Alerts in this list" columns={5}>
          <Figure label="Sent" value={notifications.loading ? '…' : count(rows.length)} detail={`to ${count(totals.recipients)} recipients in all`} />
          <Figure label="Reached a computer" value={notifications.loading ? '…' : count(totals.delivered)} detail={share(totals.delivered, totals.recipients)} info="The person’s computer has collected the alert. It has not necessarily been on the screen yet." />
          <Figure label="Shown" value={notifications.loading ? '…' : count(totals.displayed)} detail={share(totals.displayed, totals.recipients)} info="Windows put it on the screen. A computer that collects alerts and never shows them has its notifications switched off." />
          <Figure label="Acknowledged" value={notifications.loading ? '…' : totals.asked ? count(totals.acknowledged) : '—'} detail={totals.asked ? `of ${count(totals.asked)} asked to` : 'none asked for it'} info="Counted only for alerts that ask the person to press Acknowledge." />
          <Figure label="Failed" value={notifications.loading ? '…' : count(totals.failed)} tone={totals.failed ? 'warning' : 'plain'} says="could not be shown" />
        </FigureStrip>
      )}

      {notifications.error ? null : (
        <>
          <LimitNotice shown={all.length} limit={SHOWN} what="alerts" />
          <TableCard
            title="Alerts sent"
            count={notifications.loading ? undefined : rows.length}
            total={notifications.loading ? undefined : all.length}
            noun="alert"
            descriptionAs="info"
            description={
              <>
                <strong>Reached</strong> is the computer collecting it, <strong>shown</strong> is Windows putting it on the screen, and <strong>clicked</strong> is the person opening it. Open a row to see who is behind each number.
              </>
            }
            toolbar={
              <FilterBar search={{ value: search, onChange: setSearch, placeholder: 'Search title, message or sender' }} activeCount={(type !== 'all' ? 1 : 0) + (state !== 'all' ? 1 : 0)} onClear={clear}>
                <Select value={type} onValueChange={(value) => setType(value as typeof type)}>
                  <SelectTrigger aria-label="Type" className="text-left">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All types</SelectItem>
                    {TYPES.map((entry) => (
                      <SelectItem key={entry} value={entry}>
                        {TYPE_LABELS[entry]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Select value={state} onValueChange={(value) => setState(value as typeof state)}>
                  <SelectTrigger aria-label="State" className="text-left">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">Any state</SelectItem>
                    {(Object.keys(STATES) as AlertState[]).map((entry) => (
                      <SelectItem key={entry} value={entry}>
                        {STATES[entry].label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </FilterBar>
            }
          >
            {notifications.loading ? (
              <HrLoader />
            ) : (
              <HrDataList
                rows={rows}
                columns={columns}
                dense
                frameless
                onRowClick={(row) => setOpenId(row.id)}
                empty={
                  isFiltered && all.length ? (
                    <EmptyRows
                      title="No alert matches"
                      action={
                        <Button type="button" size="sm" variant="outline" onClick={clear}>
                          Clear the filters
                        </Button>
                      }
                    />
                  ) : (
                    <EmptyRows title="Nothing sent yet">An alert appears on people’s computers within about 90 seconds of being sent.</EmptyRows>
                  )
                }
              />
            )}
          </TableCard>
        </>
      )}

      {opened ? <DeliveryDialog key={opened.id} alert={opened} state={stateOf(opened, now)} seesPeople={seesPeople} onClose={() => setOpenId(null)} onChanged={notifications.refresh} /> : null}
      {composing ? (
        <ComposeDialog
          onClose={() => setComposing(false)}
          onSent={() => {
            setComposing(false);
            notifications.refresh();
          }}
        />
      ) : null}
    </div>
  );
}

function Count({ value, of, className }: { value: number | undefined; of?: number; className?: string }) {
  const shown = value ?? 0;
  return (
    <span className={cn('tabular-nums', shown === 0 && 'text-muted-foreground', className)} title={of ? `${count(shown)} of ${count(of)} (${Math.round((shown / of) * 100)}%)` : undefined}>
      {count(shown)}
    </span>
  );
}

/* ── one alert: who has it ───────────────────────────────────────────────────────────────────── */

const RECEIPT: Record<NotificationReceiptStatus, { label: string; tone: StatusTone }> = {
  CREATED: { label: 'Not reached yet', tone: 'warning' },
  SENT: { label: 'Not reached yet', tone: 'warning' },
  DELIVERED: { label: 'Reached, not shown', tone: 'info' },
  DISPLAYED: { label: 'Shown', tone: 'success' },
  SNOOZED: { label: 'Asked to be reminded', tone: 'info' },
  DISMISSED: { label: 'Closed', tone: 'neutral' },
  CLICKED: { label: 'Clicked', tone: 'success' },
  ACKNOWLEDGED: { label: 'Acknowledged', tone: 'success' },
  EXPIRED: { label: 'Ended unseen', tone: 'neutral' },
  FAILED: { label: 'Could not be shown', tone: 'danger' },
};

type ReceiptFilter = 'all' | 'waiting' | 'unseen' | 'seen' | 'unacknowledged' | 'failed';
const FILTERS: { value: ReceiptFilter; label: string; holds: (row: Receipt) => boolean }[] = [
  { value: 'all', label: 'Everybody', holds: () => true },
  { value: 'waiting', label: 'Not reached yet', holds: (row) => !row.deliveredAt },
  { value: 'unseen', label: 'Reached, not shown', holds: (row) => Boolean(row.deliveredAt) && !row.displayedAt },
  { value: 'seen', label: 'Shown', holds: (row) => Boolean(row.displayedAt) },
  { value: 'unacknowledged', label: 'Not acknowledged', holds: (row) => !row.acknowledgedAt },
  { value: 'failed', label: 'Could not be shown', holds: (row) => row.status === 'FAILED' },
];

function DeliveryDialog({ alert, state, seesPeople, onClose, onChanged }: { alert: Alert; state: AlertState; seesPeople: boolean; onClose: () => void; onChanged: () => void }) {
  const { viewer } = useWindowsAgent();
  const { run } = useWindowsAgentAction();
  const [filter, setFilter] = useState<ReceiptFilter>('all');
  const [search, setSearch] = useState('');
  const [confirming, setConfirming] = useState(false);

  const receipts = useWindowsAgentQuery('Loading who received it', () => fetchNotificationReceipts(alert.id).then((answer) => answer.receipts as Receipt[]), [alert.id], { enabled: seesPeople });

  const all = receipts.data ?? [];
  const holds = FILTERS.find((entry) => entry.value === filter)?.holds ?? (() => true);
  const needle = search.trim().toLowerCase();
  const rows = all.filter(holds).filter((row) => !needle || row.userName.toLowerCase().includes(needle) || (row.deviceName ?? '').toLowerCase().includes(needle));

  const mayCancel = canSendNotifications(viewer) && (!alert.target?.allEmployees || canBroadcastNotifications(viewer)) && (state === 'SCHEDULED' || state === 'SHOWING');

  const columns: HrListColumn<Receipt>[] = [
    { header: 'Person', mobile: 'title', cell: (row) => <span className="font-medium">{row.userName}</span> },
    {
      header: 'Status',
      mobile: 'aside',
      cell: (row) => {
        const meta = RECEIPT[row.status] ?? RECEIPT.CREATED;
        return (
          <StatusBadge tone={meta.tone} className="whitespace-nowrap" title={row.failureReason ?? undefined}>
            {row.status === 'EXPIRED' && state === 'CANCELLED' ? 'Cancelled unseen' : meta.label}
          </StatusBadge>
        );
      },
    },
    { header: 'Computer', mobile: 'detail', cell: (row) => <Value>{row.deviceName}</Value> },
    { header: 'Reached', mobile: 'detail', cell: (row) => <DateTime value={row.deliveredAt} /> },
    { header: 'Shown', mobile: 'detail', cell: (row) => <DateTime value={row.displayedAt} /> },
    { header: 'Clicked', mobile: 'detail', cell: (row) => <DateTime value={row.clickedAt} /> },
    ...(alert.requireAcknowledgement ? [{ header: 'Acknowledged', mobile: 'detail' as const, cell: (row: Receipt) => <DateTime value={row.acknowledgedAt} /> }] : []),
  ];

  return (
    <>
      <Dialog open onOpenChange={(open) => !open && onClose()}>
        <DialogContent className={cn(hrDialog.contentTall, 'gap-4')}>
          <DialogHeader className={hrDialog.header}>
            <DialogTitle className="pr-6">{alert.title}</DialogTitle>
            <DialogDescription>
              {TYPE_LABELS[alert.type] ?? alert.type} · {PRIORITY_LABELS[alert.priority] ?? 'Normal'} priority · sent by {alert.createdByName || 'SEL LIVE'}
            </DialogDescription>
          </DialogHeader>

          <div className={hrDialog.bodyScroll}>
            <p className="whitespace-pre-line rounded-lg border bg-muted/30 p-3 text-sm [overflow-wrap:anywhere]">{alert.message}</p>

            <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-4">
              <Fact label="Sent"><DateTime value={alert.createdAtIso} className="whitespace-normal" /></Fact>
              <Fact label="Shown from"><DateTime value={alert.startAt} className="whitespace-normal" /></Fact>
              <Fact label={state === 'CANCELLED' ? 'Cancelled' : 'Stops being shown'}><DateTime value={state === 'CANCELLED' ? alert.cancelledAt : new Date(endOf(alert))} className="whitespace-normal" /></Fact>
              <Fact label="Opens">
                {alert.deepLink ? (
                  <a href={alert.deepLink} target="_blank" rel="noreferrer" className="text-primary underline-offset-2 [overflow-wrap:anywhere] hover:underline">
                    {alert.deepLink}
                  </a>
                ) : (
                  <Value />
                )}
              </Fact>
            </dl>
            {state === 'CANCELLED' ? <Notice tone="amber">Cancelled{alert.cancelledByName ? ` by ${alert.cancelledByName}` : ''}. It stays on any screen it had already reached.</Notice> : null}

            {!seesPeople ? (
              <Notice tone="blue">Names are shown to people who may see delivery or send alerts.</Notice>
            ) : receipts.error ? (
              <LoadFailed error={receipts.error} onRetry={receipts.refresh} />
            ) : (
              <TableCard
                title="Who it was for"
                count={receipts.loading ? undefined : rows.length}
                total={receipts.loading ? undefined : all.length}
                scroll="natural"
                toolbar={
                  <div className="flex min-w-0 items-center gap-2">
                    <SearchInput value={search} onChange={setSearch} placeholder="Search a name or computer" className="min-w-0 flex-1 sm:max-w-xs" />
                    <Select value={filter} onValueChange={(value) => setFilter(value as ReceiptFilter)}>
                      <SelectTrigger aria-label="Show" className="w-[9.5rem] shrink-0 text-left sm:w-[12rem] [&>span]:truncate">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {FILTERS.filter((entry) => entry.value !== 'unacknowledged' || alert.requireAcknowledgement).map((entry) => (
                          <SelectItem key={entry.value} value={entry.value}>
                            {entry.label} ({count(all.filter(entry.holds).length)})
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                }
              >
                {receipts.loading ? <HrLoader /> : <HrDataList rows={rows} columns={columns} dense frameless empty={<EmptyRows title={all.length ? 'Nobody here' : 'No recipients are on record'} />} />}
              </TableCard>
            )}
          </div>

          <DialogFooter className={hrDialog.footer}>
            {mayCancel ? (
              <Button type="button" variant="outline" className="text-destructive sm:mr-auto" onClick={() => setConfirming(true)}>
                Cancel this alert
              </Button>
            ) : null}
            <Button type="button" variant="outline" onClick={onClose}>
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        destructive
        title="Cancel this alert?"
        description="Computers that have not shown it yet never will. It stays on any screen it has already reached."
        confirmLabel="Cancel the alert"
        cancelLabel="Keep it"
        onConfirm={async () => {
          const worked = await run('Alert cancelled', () => cancelNotification(alert.id));
          // Thrown so the question stays open; the reason is already on screen.
          if (!worked) throw new Error('not cancelled');
          receipts.refresh();
          onChanged();
        }}
      />
    </>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{label}</dt>
      <dd className="mt-0.5">{children}</dd>
    </div>
  );
}

/* ── sending ─────────────────────────────────────────────────────────────────────────────────── */

/** A date-time box holds no zone; the office's is meant, whatever the browser's is. */
const instantOf = (value: string): string | null => {
  const ms = Date.parse(`${value}:00+05:30`);
  return Number.isNaN(ms) ? null : new Date(ms).toISOString();
};
const boxOf = (date: Date): string => new Date(date.getTime() + 330 * 60_000).toISOString().slice(0, 16);

type TargetKind = 'people' | 'departments' | 'all';

function ComposeDialog({ onClose, onSent }: { onClose: () => void; onSent: () => void }) {
  const { viewer, departments, directory } = useWindowsAgent();
  const { run, pending } = useWindowsAgentAction();
  const now = useTickingNow(30_000);

  const [title, setTitle] = useState('');
  const [message, setMessage] = useState('');
  const [type, setType] = useState<AgentNotificationType>('ANNOUNCEMENT');
  const [priority, setPriority] = useState<AgentNotificationPriority>('NORMAL');
  const [page, setPage] = useState('');
  const [requireAck, setRequireAck] = useState(false);
  const [targetKind, setTargetKind] = useState<TargetKind>('people');
  const [userIds, setUserIds] = useState<string[]>([]);
  const [departmentIds, setDepartmentIds] = useState<string[]>([]);
  const [startAt, setStartAt] = useState('');
  const [endAt, setEndAt] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const begun = Boolean(title.trim() || message.trim() || page.trim() || startAt || endAt || userIds.length || departmentIds.length);
  const leave = () => {
    if (pending) return;
    if (begun) setLeaving(true);
    else onClose();
  };

  const chosen = userIds.flatMap((id) => directory.find((person) => person.id === id) ?? []);
  const inDepartments = directory.filter((person) => person.departmentId && departmentIds.includes(person.departmentId)).length;

  /** A page pasted with the site in front of it is the same page. */
  const path = (() => {
    const value = page.trim();
    const origin = typeof window === 'undefined' ? '' : window.location.origin;
    return origin && value.startsWith(`${origin}/`) ? value.slice(origin.length) : value;
  })();
  const pageProblem = !path
    ? null
    : !path.startsWith('/')
      ? 'Use a page of SEL LIVE. Its address starts with a slash, such as /e-approval.'
      : path.startsWith('//') || path.includes('\\') || /\s/.test(path)
        ? 'That is not a page of SEL LIVE.'
        : null;

  const start = startAt ? instantOf(startAt) : null;
  const end = endAt ? instantOf(endAt) : null;
  const planProblem =
    start && Date.parse(start) > now.getTime() + 90 * 86_400_000
      ? 'An alert can be scheduled at most 90 days ahead.'
      : end && Date.parse(end) <= Math.max(now.getTime(), start ? Date.parse(start) : 0)
        ? 'It must stop being shown after it starts.'
        : null;

  const audience =
    targetKind === 'all'
      ? `Everybody: about ${count(directory.length)} people`
      : targetKind === 'people'
        ? userIds.length
          ? `${count(userIds.length)} ${userIds.length === 1 ? 'person' : 'people'}`
          : 'Nobody chosen yet'
        : departmentIds.length
          ? `${count(departmentIds.length)} ${departmentIds.length === 1 ? 'department' : 'departments'}, at least ${count(inDepartments)} people`
          : 'No department chosen yet';

  const hasTarget = targetKind === 'all' || (targetKind === 'people' ? userIds.length > 0 : departmentIds.length > 0);
  const isReady = Boolean(title.trim() && message.trim()) && hasTarget && !pageProblem && !planProblem;
  const isLater = Boolean(start && Date.parse(start) > now.getTime());

  const send = async (): Promise<boolean> => {
    const target = targetKind === 'all' ? { allEmployees: true } : targetKind === 'departments' ? { departmentIds } : { userIds };
    return run(isLater ? 'Alert scheduled' : 'Alert sent', async () => {
      // The route verifies the permission again; this token is how it knows who is asking. Taken
      // fresh rather than cached: a stale one would fail a send that looked fine.
      const token = await getAuth().currentUser?.getIdToken();
      if (!token) throw new Error('Your sign-in has expired. Reload the page and try again.');
      const response = await fetch('/api/windows-agent/notifications/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          title,
          message,
          type,
          priority,
          deepLink: path || null,
          requireAcknowledgement: requireAck,
          target,
          module: 'Windows Agent',
          ...(start ? { startAt: start } : {}),
          ...(end ? { expiresAt: end } : {}),
        }),
      });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.error || `The server returned ${response.status}.`);
      }
    });
  };

  return (
    <>
      <Dialog open onOpenChange={(open) => !open && leave()}>
        <DialogContent className={cn(hrDialog.contentTall, 'gap-4')}>
          <DialogHeader className={hrDialog.header}>
            <DialogTitle>Send a desktop alert</DialogTitle>
            <DialogDescription>It appears on the person’s computer within about 90 seconds.</DialogDescription>
          </DialogHeader>

          <div className={cn(hrDialog.bodyScroll, 'grid grid-cols-1 gap-5 space-y-0 lg:grid-cols-[minmax(0,1fr)_18rem]')}>
            <div className="min-w-0 space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="wa-title">Title</Label>
                <Input id="wa-title" value={title} onChange={(event) => setTitle(event.target.value)} maxLength={120} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="wa-message">Message</Label>
                <Textarea id="wa-message" value={message} onChange={(event) => setMessage(event.target.value)} rows={3} maxLength={1000} />
                {message.length > 800 ? <p className="text-xs text-muted-foreground">{count(1000 - message.length)} characters left</p> : null}
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <span className="flex h-5 items-center">
                    <Label htmlFor="wa-type">Type</Label>
                  </span>
                  <Select value={type} onValueChange={(value) => setType(value as AgentNotificationType)}>
                    <SelectTrigger id="wa-type" className="text-left">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {TYPES.map((entry) => (
                        <SelectItem key={entry} value={entry}>
                          {TYPE_LABELS[entry]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <span className="flex h-5 items-center gap-1.5">
                    <Label htmlFor="wa-priority">Priority</Label>
                    <InfoTip label="About priority">A critical alert stays on the screen until the person acts on it. A computer set to show only high and critical alerts leaves the others in the tray.</InfoTip>
                  </span>
                  <Select value={priority} onValueChange={(value) => setPriority(value as AgentNotificationPriority)}>
                    <SelectTrigger id="wa-priority" className="text-left">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {(Object.keys(PRIORITY_LABELS) as AgentNotificationPriority[]).map((entry) => (
                        <SelectItem key={entry} value={entry}>
                          {PRIORITY_LABELS[entry]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="wa-target">Send to</Label>
                <Select value={targetKind} onValueChange={(value) => setTargetKind(value as TargetKind)}>
                  <SelectTrigger id="wa-target" className="text-left">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="people">Chosen people</SelectItem>
                    <SelectItem value="departments">Departments</SelectItem>
                    {canBroadcastNotifications(viewer) ? <SelectItem value="all">Everybody</SelectItem> : null}
                  </SelectContent>
                </Select>

                {targetKind === 'people' ? (
                  <div className="space-y-2 pt-1">
                    <PersonSelect people={directory.filter((person) => !userIds.includes(person.id))} value="" onChange={(id) => setUserIds((current) => (current.includes(id) ? current : [...current, id]))} placeholder={userIds.length ? 'Add another person' : 'Add a person'} />
                    {chosen.length ? (
                      <ul className="flex max-h-40 flex-wrap gap-1.5 overflow-y-auto" aria-label="Chosen people">
                        {chosen.map((person) => (
                          <li key={person.id} className="flex min-w-0 max-w-full items-center gap-1 rounded-md border bg-muted/40 py-1 pl-2 pr-1 text-xs">
                            <span className="min-w-0 truncate" title={personLine(person)}>
                              {personLine(person)}
                            </span>
                            <button type="button" className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label={`Remove ${person.name}`} onClick={() => setUserIds((current) => current.filter((id) => id !== person.id))}>
                              <X className="h-3.5 w-3.5" aria-hidden />
                            </button>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </div>
                ) : targetKind === 'departments' ? (
                  <div className="grid max-h-44 grid-cols-1 gap-x-3 overflow-y-auto rounded-md border p-2 sm:grid-cols-2" role="group" aria-label="Departments">
                    {departments.length === 0 ? <p className="px-1 py-2 text-sm text-muted-foreground">No departments could be read.</p> : null}
                    {departments.map((department) => (
                      <label key={department.id} className="flex min-w-0 cursor-pointer items-center gap-2 rounded px-1.5 py-1.5 text-sm hover:bg-muted">
                        <Checkbox checked={departmentIds.includes(department.id)} onCheckedChange={(on) => setDepartmentIds((current) => (on === true ? [...current, department.id] : current.filter((id) => id !== department.id)))} />
                        <span className="min-w-0 truncate" title={department.name}>
                          {department.name}
                        </span>
                      </label>
                    ))}
                  </div>
                ) : (
                  <Notice className="mt-1">This appears on every enrolled computer in the company. Once it is on a screen it cannot be taken back.</Notice>
                )}
              </div>

              <div className="space-y-1.5">
                <span className="flex items-center gap-1.5">
                  <Label htmlFor="wa-page">Page to open when clicked</Label>
                  <InfoTip label="About the page">Paste the address of the exact record rather than its list. The person lands on it already signed in. Leave it empty if there is nothing to open.</InfoTip>
                </span>
                <div className="flex min-w-0 gap-2">
                  <Input id="wa-page" value={page} onChange={(event) => setPage(event.target.value)} placeholder="/e-approval/PR-2026-0098" className="min-w-0 flex-1" aria-invalid={Boolean(pageProblem) || undefined} />
                  {path && !pageProblem ? (
                    <Button asChild variant="outline" size="icon" className="shrink-0">
                      <a href={path} target="_blank" rel="noreferrer" aria-label="Open the page to check it" title="Open the page to check it">
                        <ExternalLink className="h-4 w-4" aria-hidden />
                      </a>
                    </Button>
                  ) : null}
                </div>
                {pageProblem ? <p className="text-xs text-destructive">{pageProblem}</p> : null}
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <span className="flex items-center gap-1.5">
                    <Label htmlFor="wa-start">Show from</Label>
                    <InfoTip label="About the start">Leave it empty to send now. Times are India time.</InfoTip>
                  </span>
                  <Input id="wa-start" type="datetime-local" value={startAt} min={boxOf(now)} onChange={(event) => setStartAt(event.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <span className="flex items-center gap-1.5">
                    <Label htmlFor="wa-end">Stop showing at</Label>
                    <InfoTip label="About the end">After this, computers that have not shown it no longer will. Left empty, that is 14 days after it starts.</InfoTip>
                  </span>
                  <Input id="wa-end" type="datetime-local" value={endAt} min={startAt || boxOf(now)} onChange={(event) => setEndAt(event.target.value)} />
                </div>
              </div>
              {planProblem ? <p className="text-xs text-destructive">{planProblem}</p> : null}

              <div className="flex items-center justify-between gap-4 rounded-md border p-3">
                <span className="flex min-w-0 items-center gap-1.5">
                  <Label htmlFor="wa-ack">Ask for an acknowledgement</Label>
                  <InfoTip label="About acknowledgement">The alert stays on the screen until the person presses Acknowledge, and the delivery list shows who has.</InfoTip>
                </span>
                <Switch id="wa-ack" checked={requireAck} onCheckedChange={setRequireAck} />
              </div>
            </div>

            <div className="min-w-0 space-y-3">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">On the computer</p>
              <div className="rounded-lg border bg-card p-3 shadow-md" aria-label="Preview">
                <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                  <BellRing className="h-3.5 w-3.5 text-primary" aria-hidden />
                  SEL LIVE · {TYPE_LABELS[type]}
                  {priority === 'HIGH' || priority === 'CRITICAL' ? <span className="ml-auto font-semibold text-red-700">{PRIORITY_LABELS[priority]}</span> : null}
                </div>
                <p className="mt-1.5 text-sm font-semibold [overflow-wrap:anywhere]">{title.trim() || 'Title'}</p>
                <p className="mt-0.5 line-clamp-4 whitespace-pre-line text-xs text-muted-foreground [overflow-wrap:anywhere]">{message.trim() || 'Message'}</p>
                {requireAck || path ? (
                  <div className="mt-2.5 flex gap-2 text-[11px] font-medium" aria-hidden>
                    {path ? <span className="flex-1 rounded border bg-muted/50 py-1 text-center">Open</span> : null}
                    {requireAck ? <span className="flex-1 rounded border bg-muted/50 py-1 text-center">Acknowledge</span> : null}
                  </div>
                ) : null}
              </div>
              <dl className="space-y-2 text-sm">
                <Fact label="Goes to">{audience}</Fact>
                <Fact label="Shown">{isLater ? <DateTime value={start} className="whitespace-normal" /> : 'As soon as it is sent'}</Fact>
                <Fact label="Until">{end ? <DateTime value={end} className="whitespace-normal" /> : '14 days later'}</Fact>
              </dl>
            </div>
          </div>

          <DialogFooter className={hrDialog.footer}>
            <Button type="button" variant="outline" onClick={leave}>
              Cancel
            </Button>
            <Button
              type="button"
              disabled={pending || !isReady}
              onClick={async () => {
                if (targetKind === 'all') setConfirming(true);
                else if (await send()) onSent();
              }}
            >
              {isLater ? <CalendarClock className="mr-2 h-4 w-4" aria-hidden /> : <Send className="mr-2 h-4 w-4" aria-hidden />}
              {isLater ? 'Schedule' : 'Send'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title="Send this to everybody?"
        description={`“${title.trim()}” goes to about ${count(directory.length)} people. Once it is on a screen it cannot be taken back.`}
        confirmLabel={isLater ? 'Schedule for everybody' : 'Send to everybody'}
        onConfirm={async () => {
          if (!(await send())) throw new Error('not sent');
          onSent();
        }}
      />

      <ConfirmDialog open={leaving} onOpenChange={setLeaving} title="Leave without sending?" description="What you have written will be lost." confirmLabel="Leave" cancelLabel="Keep writing" destructive onConfirm={onClose} />
    </>
  );
}
