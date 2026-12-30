'use client';

/** One purchase order's pack for one wage month. The PO and month are the page's address, so it can be shared. */

import { useCallback, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { BadgeCheck, CloudDownload, Download, IndianRupee, Loader2, LockOpen, Send, Sparkles, Users, Wallet } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useBackNavigation } from '@/hooks/use-back-navigation';
import { isMonth, monthLabel } from '@/lib/compliance/dates';
import type { PackTab } from '@/lib/compliance/checks';
import { isLocked, packId } from '@/lib/compliance/types';
import { HR_PURPLE, HrHeroBanner } from '../hr-hero';
import { HrAlertNotice, HrEmptyState, HrLoader, Money } from '../hr-ui';
import { apiSend, downloadZip, useLoad, type Bootstrap, type PackView } from './api';
import { packHref } from './dashboard';
import { BANNER_INK, COMPLIANCE_EYEBROW, count, dateTime, day, DueBadge, LoadError, MonthPicker, PackStatusBadge, useAction } from './kit';
import { History } from './order-setup';
import { setupHref } from './orders';
import { PackAttendance } from './pack-attendance';
import { PackIncidents } from './pack-incidents';
import { PackOverview } from './pack-overview';
import { PackPeople } from './pack-people';
import { PackRemittance } from './pack-remittance';
import { ReopenDialog, SubmitDialog, VerifyDialog } from './pack-status-dialogs';

/** What every tab works with: the month, what this person may do, and one way to change it. */
export interface PackProps {
  view: PackView;
  boot: Bootstrap;
  /** The figures can be changed: not submitted, and this person may edit. */
  canEdit: boolean;
  busy: string | null;
  /** Sends one change and shows the month as the server then has it. */
  act: (name: string, body: Record<string, unknown>, done?: string) => Promise<{ result: unknown } | undefined>;
  fields: Record<string, string>;
  /** Everything on the page goes through one queue, so a month cannot be submitted while a file is still going up. */
  run: ReturnType<typeof useAction>['run'];
  reload: () => Promise<void>;
  go: (tab: PackTab) => void;
  /** How many people a tab holds typed but unsaved figures for: the registers are not made without them. */
  report: (part: Unsaved, people: number) => void;
}
type Unsaved = 'attendance' | 'payments';

const TABS = ['overview', 'people', 'attendance', 'incidents', 'remittance', 'history'] as const;
type Tab = (typeof TABS)[number];

export default function CompliancePackPage({ orderId, month }: { orderId: string; month: string }) {
  const router = useRouter();
  const search = useSearchParams();
  const asked = search?.get('tab') as Tab | null;
  const tab: Tab = asked && TABS.includes(asked) ? asked : 'overview';
  const back = useBackNavigation(`/hr/compliance?month=${month}`, { fallbackLabel: 'Back to Labour Compliance' });
  const id = packId(orderId, month);
  const boot = useLoad<Bootstrap>('bootstrap');
  const { data: view, error, reload, setData } = useLoad<PackView>(isMonth(month) ? `packs/${id}` : null);
  const { busy, run, fields } = useAction();
  const [dialog, setDialog] = useState<'submit' | 'verify' | 'reopen' | null>(null);
  /** What greytHR could not give on the last fetch, for the month it was asked about. */
  const [fetchNotes, setFetchNotes] = useState<{ id: string; lines: string[] } | null>(null);

  const [unsaved, setUnsaved] = useState<Record<Unsaved, number>>({ attendance: 0, payments: 0 });
  const report = useCallback((part: Unsaved, people: number) => setUnsaved((now) => (now[part] === people ? now : { ...now, [part]: people })), []);

  const setTab = (next: string) => {
    const params = new URLSearchParams(search?.toString());
    if (next === 'overview') params.delete('tab');
    else params.set('tab', next);
    router.replace(`${packHref(orderId, month)}${params.size ? `?${params}` : ''}`, { scroll: false });
  };
  const go = (target: PackTab) => {
    if (target === 'setup') router.push(setupHref(orderId));
    else if (target === 'settings') router.push('/hr/settings#compliance');
    else setTab(target);
  };

  // On a phone the two share one line.
  const selectors = boot.data && (
    <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto">
      <Select value={orderId} onValueChange={(next) => router.push(packHref(next, month))}>
        <SelectTrigger aria-label="Purchase order" className="w-full bg-white text-left sm:w-[13rem] [&>span]:truncate"><SelectValue placeholder="Purchase order" /></SelectTrigger>
        <SelectContent>{boot.data.orders.map((order) => <SelectItem key={order.id} value={order.id}>{order.shortName}</SelectItem>)}</SelectContent>
      </Select>
      <MonthPicker value={month} onChange={(next) => router.push(packHref(orderId, next))} />
    </div>
  );
  if (error || boot.error || !isMonth(month)) {
    return (
      <div>
        <HrHeroBanner eyebrow={COMPLIANCE_EYEBROW} title="Monthly pack" back={back} actions={isMonth(month) ? selectors : undefined} className={BANNER_INK} />
        {isMonth(month) ? <LoadError message={error ?? boot.error ?? ''} onRetry={() => { void reload(); void boot.reload(); }} /> : <HrEmptyState title="That month is not valid" description="Go back and choose a month." />}
      </div>
    );
  }
  if (!view || !boot.data || view.pack.id !== id) return <HrLoader label={`Loading ${monthLabel(month)}…`} />;

  const { rights } = boot.data;
  const locked = isLocked(view.pack.status);
  const act: PackProps['act'] = async (name, body, done) => {
    const answer = await run(name, () => apiSend<{ result: unknown; view: PackView }>('POST', `packs/${id}`, body), done);
    if (answer) setData(answer.view);
    return answer;
  };
  const refresh = async () => {
    const answer = await run('refresh', () => apiSend<{ result: Refreshed; view: PackView }>('POST', `packs/${id}`, { action: 'refresh' }), ({ result }) => `Fetched attendance of ${count(result.attendance.people, 'person', 'people')} and pay of ${result.pay.people}`);
    if (!answer) return;
    setData(answer.view);
    setFetchNotes({ id, lines: [answer.result.attendance.problem && `Attendance: ${answer.result.attendance.problem}${answer.result.attendance.from === 'stored' ? ' The attendance already in this app was used.' : ''}`, answer.result.pay.problem && `Pay: ${answer.result.pay.problem}`].filter((line): line is string => Boolean(line)) });
  };
  const props: PackProps = { view, boot: boot.data, canEdit: rights.edit && !locked, busy, act, fields, run, reload, go, report };
  const waiting = [unsaved.attendance > 0 && `attendance of ${count(unsaved.attendance, 'person', 'people')}`, unsaved.payments > 0 && `payments of ${count(unsaved.payments, 'person', 'people')}`].filter(Boolean).join(' and ');
  const held = busy !== null || Boolean(waiting);
  const spinner = (name: string, icon: React.ReactNode) => (busy === name ? <Loader2 className="h-4 w-4 animate-spin" /> : icon);
  const anyFile = view.pack.items.some((item) => item.files.length);
  const notes = fetchNotes?.id === id ? fetchNotes.lines : [];

  return (
    <div>
      <HrHeroBanner
        eyebrow={COMPLIANCE_EYEBROW} title={`${view.order.shortName} · ${monthLabel(month)}`} subtitle={view.order.title} back={back} className={BANNER_INK}
        actions={
          <>
            {selectors}
            {/* greytHR has nothing on labour, so a month of labour alone has nothing to fetch. */}
            {props.canEdit && !(view.people.length > 0 && view.people.every((person) => person.labour)) && <Button variant="outline" className="gap-2 bg-white" disabled={busy !== null} onClick={refresh}>{spinner('refresh', <CloudDownload className="h-4 w-4" />)} Fetch from greytHR</Button>}
            {rights.generate && !locked && <Button className="gap-2 text-white" style={{ background: HR_PURPLE }} disabled={held} onClick={() => act('generate', { action: 'generate', items: null }, 'Registers generated')}>{spinner('generate', <Sparkles className="h-4 w-4" />)} Generate all</Button>}
            {rights.download && anyFile && <Button variant="outline" className="gap-2 bg-white" disabled={busy !== null} onClick={() => run('zip', () => downloadZip(id, `${view.order.shortName} ${monthLabel(month)}`))}>{spinner('zip', <Download className="h-4 w-4" />)} Download all</Button>}
            {rights.submit && !locked && <Button variant="outline" className="gap-2 bg-white" disabled={held} onClick={() => setDialog('submit')}><Send className="h-4 w-4" /> Mark submitted</Button>}
            {rights.submit && view.pack.status === 'submitted' && <Button variant="outline" className="gap-2 bg-white" disabled={busy !== null} onClick={() => setDialog('verify')}><BadgeCheck className="h-4 w-4" /> Mark verified</Button>}
            {rights.reopen && locked && <Button variant="outline" className="gap-2 bg-white" disabled={busy !== null} onClick={() => setDialog('reopen')}><LockOpen className="h-4 w-4" /> Reopen</Button>}
          </>
        }
        stats={[
          { label: 'On roll', value: view.totals.head, icon: Users, tone: 'purple' },
          { label: 'Worked', value: view.totals.worked, icon: Users, tone: 'blue' },
          { label: 'Gross wages', value: <Money value={view.totals.gross} exact className="text-sm sm:text-base" />, icon: IndianRupee, tone: 'teal' },
          { label: 'PF deducted', value: <Money value={view.totals.pf} exact className="text-sm sm:text-base" />, icon: Wallet, tone: 'amber' },
          { label: 'ESI deducted', value: <Money value={view.totals.esi} exact className="text-sm sm:text-base" />, icon: Wallet, tone: 'orange' },
          { label: 'Net pay', value: <Money value={view.totals.net} exact className="text-sm sm:text-base" />, icon: IndianRupee, tone: 'green' },
        ]}
      >
        <div className="flex flex-wrap items-center gap-2 text-xs text-[#59536e]">
          <PackStatusBadge status={view.pack.status} />
          <span>{view.pack.submission ? `Submitted ${day(view.pack.submission.date)}${view.pack.submission.reference ? `, reference ${view.pack.submission.reference}` : ''}` : `Due ${day(view.due)}`}</span>
          <DueBadge state={view.dueState} daysLeft={view.daysLeft} />
          {view.fetched.attendance && <span>Attendance fetched {dateTime(view.fetched.attendance.at)}</span>}
        </div>
      </HrHeroBanner>

      {(locked || notes.length > 0 || waiting) && (
        <div className="mb-3 space-y-2">
          {locked && <HrAlertNotice tone="blue" title="Locked">This month has been submitted, so its figures and files cannot change.</HrAlertNotice>}
          {waiting && <HrAlertNotice tone="amber" title="Not saved yet">{waiting[0].toUpperCase() + waiting.slice(1)}. Save before generating or submitting.</HrAlertNotice>}
          {notes.map((line) => <HrAlertNotice key={line} tone="amber" title="greytHR">{line}</HrAlertNotice>)}
        </div>
      )}

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList className="mb-3 w-full justify-start overflow-x-auto">
          <TabsTrigger value="overview">Overview{view.problems.length > 0 && <Badge variant="neutral" className="ml-1.5 tabular-nums">{view.problems.length}</Badge>}</TabsTrigger>
          <TabsTrigger value="people">People{view.people.length > 0 && <Badge variant="neutral" className="ml-1.5 tabular-nums">{view.people.length}</Badge>}</TabsTrigger>
          <TabsTrigger value="attendance">Attendance</TabsTrigger>
          <TabsTrigger value="incidents">Incidents</TabsTrigger>
          <TabsTrigger value="remittance">Remittance and bank</TabsTrigger>
          <TabsTrigger value="history">History</TabsTrigger>
        </TabsList>
        <TabsContent value="overview"><PackOverview {...props} /></TabsContent>
        <TabsContent value="people"><PackPeople {...props} /></TabsContent>
        {/* Stays mounted, so days marked here are kept while looking at another tab. */}
        <TabsContent value="attendance" forceMount className="data-[state=inactive]:hidden"><PackAttendance key={view.pack.id} {...props} /></TabsContent>
        <TabsContent value="incidents"><PackIncidents {...props} /></TabsContent>
        {/* As above, for payments. */}
        <TabsContent value="remittance" forceMount className="data-[state=inactive]:hidden"><PackRemittance {...props} /></TabsContent>
        <TabsContent value="history"><History entries={view.history} empty="Generating, attaching and submitting appear here." /></TabsContent>
      </Tabs>

      {dialog === 'submit' && <SubmitDialog {...props} onClose={() => setDialog(null)} />}
      {dialog === 'verify' && <VerifyDialog {...props} onClose={() => setDialog(null)} />}
      {dialog === 'reopen' && <ReopenDialog {...props} onClose={() => setDialog(null)} />}
    </div>
  );
}

interface Refreshed { attendance: { people: number; from: 'greythr' | 'stored' | null; problem: string | null }; pay: { people: number; problem: string | null } }
