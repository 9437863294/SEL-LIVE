'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { CalendarClock, CalendarDays, ChevronLeft, ChevronRight, Plus } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { FormDialog } from '@/components/shared/form-dialog';
import { StatusBadge } from '@/components/shared/status-badge';
import { nextOccurrence } from '@/lib/hotel/domain';
import type { FieldDef, FormValues } from '@/lib/hotel/forms';
import { addDays, type AmcContract, type MaintenanceSchedule, type WorkOrder } from '@/lib/hotel/types';
import { cn } from '@/lib/utils';
import { useHotelQuery } from './api';
import { day, Empty, Facts, Files, LoadError, Loading, moment, money, noteField, RecordDialog, RecordHistoryPanel, StateBadge, StepDialog, Strip, Tick, words } from './kit';
import { HOME, LinkButton, Page, TextLink, useOpenId } from './page';
import { placeColumns, placeFilters } from './places';
import { useHotel } from './provider';
import { Register } from './register';

interface Data { schedules: MaintenanceSchedule[]; orders: WorkOrder[] }
const PENDING = ['scheduled', 'in_progress'];

export function MaintenanceScreen() {
  const hotel = useHotel();
  const params = useSearchParams();
  const { data, error, loading, reload } = useHotelQuery<Data>(hotel.at('maintenance'));
  const [dialog, setDialog] = useState<MaintenanceSchedule | 'new' | null>(params?.get('new') === '1' ? 'new' : null);
  const [open, setOpen] = useOpenId();
  const { today, me } = hotel;
  const soon = addDays(today, 7);
  const overdue = (order: WorkOrder) => PENDING.includes(order.status) && order.dueDate < today;
  const order = data?.orders.find((entry) => entry.id === open);
  const target = (plan: MaintenanceSchedule) => (plan.categoryId ? `Every ${hotel.categoryName(plan.categoryId)}` : (data?.orders.find((entry) => entry.scheduleId === plan.id)?.assetName ?? 'One asset'));
  return (
    <Page title="Preventive maintenance" icon={CalendarClock} actions={<><LinkButton variant="outline" icon={CalendarDays} href={`${HOME}/maintenance/calendar`}>Calendar</LinkButton>{hotel.can('maintenance.edit') && <Button onClick={() => setDialog('new')}><Plus className="mr-2 h-4 w-4" aria-hidden="true" />Add schedule</Button>}</>}>
      <Tabs defaultValue={params?.get('tab') === 'schedules' ? 'schedules' : 'tasks'}>
        <TabsList><TabsTrigger value="tasks">Tasks</TabsTrigger><TabsTrigger value="schedules">Schedules</TabsTrigger></TabsList>
        <TabsContent value="tasks">
          <Register<WorkOrder>
            page="maintenance" rows={data?.orders ?? null} loading={loading} error={error} retry={reload} empty="No tasks yet. A schedule raises its tasks a week ahead." exportName="Maintenance tasks" canExport={hotel.can('reports.export')} onOpen={(entry) => setOpen(entry.id)}
            search={(entry) => `${entry.number} ${entry.scheduleName} ${entry.assetCode} ${entry.assetName} ${entry.technicianName ?? ''} ${hotel.place(entry.locationId)}`}
            above={(shown) => <Strip items={[{ label: 'Due in 7 days', value: shown.filter((entry) => PENDING.includes(entry.status) && entry.dueDate >= today && entry.dueDate <= soon).length }, { label: 'Overdue', value: shown.filter(overdue).length, tone: 'danger' }, { label: 'To verify', value: shown.filter((entry) => entry.status === 'completed').length }, { label: 'Verified', value: shown.filter((entry) => entry.status === 'verified').length }]} />}
            filters={[
              { key: 'due', label: 'Due', options: [{ value: 'overdue', label: 'Overdue' }, { value: 'today', label: 'Today' }, { value: 'upcoming', label: 'In 7 days' }], test: (entry, value) => PENDING.includes(entry.status) && (value === 'overdue' ? entry.dueDate < today : value === 'today' ? entry.dueDate === today : entry.dueDate >= today && entry.dueDate <= soon) },
              { key: 'status', label: 'Status', options: ['scheduled', 'in_progress', 'completed', 'verified', 'skipped'].map((status) => ({ value: status, label: words(status) })), test: (entry, value) => entry.status === value },
              ...placeFilters<WorkOrder>(hotel, (entry) => entry.locationId),
              { key: 'mine', label: 'Work', options: [{ value: '1', label: 'Assigned to me' }], test: (entry) => entry.technicianId === me.id },
            ]}
            columns={[
              { key: 'number', header: 'Task', value: (entry) => entry.number, cell: (entry) => <button type="button" className="font-medium text-primary hover:underline" onClick={() => setOpen(entry.id)}>{entry.number}</button> }, { key: 'name', header: 'Schedule', value: (entry) => entry.scheduleName }, { key: 'code', header: 'Asset code', value: (entry) => entry.assetCode }, { key: 'asset', header: 'Asset', value: (entry) => entry.assetName }, ...(hotel.hotelId ? [] : [{ key: 'hotel', header: 'Hotel', value: (entry: WorkOrder) => hotel.hotelName(entry.hotelId) }]), ...placeColumns<WorkOrder>(hotel, (entry) => entry.locationId),
              { key: 'due', header: 'Due', value: (entry) => entry.dueDate, cell: (entry) => <span className={cn(overdue(entry) && 'font-medium text-rose-600')}>{day(entry.dueDate)}</span> }, { key: 'technician', header: 'Technician', value: (entry) => entry.technicianName }, { key: 'cost', header: 'Cost', type: 'money', value: (entry) => entry.cost, extra: true }, { key: 'status', header: 'Status', mobile: 'aside', value: (entry) => words(entry.status), cell: (entry) => <StateBadge state={entry.status} /> },
            ]}
          />
        </TabsContent>
        <TabsContent value="schedules">
          <Register<MaintenanceSchedule>
            page="schedules" rows={data?.schedules ?? null} loading={loading} error={error} retry={reload} empty="No schedules yet." exportName="Maintenance schedules" canExport={hotel.can('reports.export')} onOpen={(plan) => hotel.can('maintenance.edit', plan.hotelId) && setDialog(plan)}
            search={(plan) => `${plan.name} ${target(plan)}`}
            columns={[
              { key: 'name', header: 'Schedule', value: (plan) => plan.name }, { key: 'for', header: 'For', value: target }, ...(hotel.hotelId ? [] : [{ key: 'hotel', header: 'Hotel', value: (plan: MaintenanceSchedule) => hotel.hotelName(plan.hotelId) }]), { key: 'frequency', header: 'Frequency', value: (plan) => (plan.frequency === 'Custom interval' ? `Every ${plan.intervalDays} days` : plan.frequency === 'Operating hours' ? `Every ${plan.intervalHours} hours` : plan.frequency) }, { key: 'next', header: 'Next due', type: 'date', value: (plan) => plan.nextDue }, { key: 'technician', header: 'Technician', value: (plan) => hotel.userName(plan.technicianId) }, { key: 'vendor', header: 'Vendor', value: (plan) => hotel.vendorName(plan.vendorId) }, { key: 'cost', header: 'Expected cost', type: 'money', value: (plan) => plan.estimatedCost }, { key: 'active', header: 'Status', mobile: 'aside', value: (plan) => (plan.active ? 'Active' : 'Paused'), cell: (plan) => <StatusBadge tone={plan.active ? 'success' : 'neutral'}>{plan.active ? 'Active' : 'Paused'}</StatusBadge> },
            ]}
          />
        </TabsContent>
      </Tabs>
      {dialog && <RecordDialog form="schedule" title={dialog === 'new' ? 'Add schedule' : `Edit ${dialog.name}`} path="schedules" record={dialog === 'new' ? null : (dialog as unknown as FormValues)} defaults={{ startDate: today, frequency: 'Monthly', assetId: params?.get('asset') ?? null }} hotelId={dialog === 'new' ? hotel.hotelId : dialog.hotelId} pickHotel onClose={() => setDialog(null)} onSaved={reload} />}
      {open && !loading && (order ? <TaskDialog key={order.updatedAt} order={order} onClose={() => setOpen(null)} reload={reload} /> : data && <FormDialog open onOpenChange={() => setOpen(null)} title="Task"><Empty>That task was not found, or belongs to a hotel that is not shown.</Empty></FormDialog>)}
    </Page>
  );
}

const STEPS = { start: 'Start', complete: 'Complete', verify: 'Verify', send_back: 'Send back', skip: 'Skip', assign: 'Assign' } as const;
type Step = keyof typeof STEPS;

function TaskDialog({ order, onClose, reload }: { order: WorkOrder; onClose: () => void; reload: () => Promise<void> }) {
  const hotel = useHotel();
  const [step, setStep] = useState<Step | null>(null);
  const [ticks, setTicks] = useState(order.checklist.map((line, index) => ({ index, done: line.done, note: line.note ?? '' })));
  const mine = order.technicianId === hotel.me.id;
  const can = (action: Parameters<typeof hotel.can>[0]) => hotel.can(action, order.hotelId);
  const pending = PENDING.includes(order.status);
  const work = mine || can('maintenance.perform');
  const steps: Step[] = [...(pending && can('maintenance.edit') ? (['assign', 'skip'] as const) : []), ...(order.status === 'scheduled' && work ? (['start'] as const) : []), ...(pending && work ? (['complete'] as const) : []), ...(order.status === 'completed' && can('maintenance.verify') ? (['send_back', 'verify'] as const) : [])];
  const FIELDS: Record<Step, FieldDef[]> = { start: [], verify: [], assign: [{ key: 'technicianId', label: 'Technician', type: 'user', required: true }], skip: [noteField()], send_back: [noteField('What still needs doing')], complete: [noteField('What was done and found'), { key: 'cost', label: 'Cost', type: 'money', min: 0 }, { key: 'photos', label: 'Photos', type: 'files', wide: true }] };
  if (step) return (
    <StepDialog title={`${STEPS[step]} ${order.number}`} submitLabel={STEPS[step]} path={`work-orders/${order.id}`} body={() => ({ action: step, ...(step === 'complete' ? { checklist: ticks } : {}) })} fields={FIELDS[step]} defaults={{ technicianId: order.technicianId, photos: [] }} hotelId={order.hotelId} onClose={() => setStep(null)} onDone={reload}>
      {step === 'complete' && ticks.length > 0 && <fieldset className="space-y-3"><legend className="mb-2 text-sm font-medium">Checklist</legend>{ticks.map((tick, index) => <div key={index} className="space-y-1.5"><Tick checked={tick.done} label={order.checklist[index].text} onChange={(done) => setTicks(ticks.map((entry, at) => (at === index ? { ...entry, done } : entry)))} />{!tick.done && <Input aria-label={`Why not: ${order.checklist[index].text}`} placeholder="If not done, say why" value={tick.note} onChange={(event) => setTicks(ticks.map((entry, at) => (at === index ? { ...entry, note: event.target.value } : entry)))} />}</div>)}</fieldset>}
      {(step === 'start' || step === 'verify') && <p className="text-sm">{order.scheduleName}: {order.assetCode} {order.assetName}</p>}
    </StepDialog>
  );
  return (
    <FormDialog open onOpenChange={(open) => !open && onClose()} title={`${order.number} ${order.scheduleName}`} size="lg" sheet footer={<div className="flex flex-wrap justify-end gap-2">{steps.map((key) => <Button key={key} type="button" variant={['complete', 'verify'].includes(key) ? 'default' : 'outline'} onClick={() => setStep(key)}>{STEPS[key]}</Button>)}<Button type="button" variant="outline" onClick={onClose}>Close</Button></div>}>
      <Facts items={[['Status', <StateBadge key="s" state={order.status} />], ['Asset', <TextLink key="a" href={`${HOME}/assets/${order.assetId}`}>{order.assetCode} {order.assetName}</TextLink>], ['Location', hotel.place(order.locationId)], ['Hotel', hotel.hotelName(order.hotelId)], ['Due', day(order.dueDate)], ['Service', order.serviceType], ['Technician', order.technicianName], ['Vendor', hotel.vendorName(order.vendorId)], ['Finished', order.completedAt ? moment(order.completedAt) : null], ['Result', order.result], ['Cost', money(order.cost)], ['Verified', order.verifiedAt ? `${moment(order.verifiedAt)}, ${order.verifiedByName}` : null], ['Skipped because', order.skipReason]]} />
      {order.checklist.length > 0 && <div><p className="mb-1 text-sm font-medium">Checklist</p><ul className="space-y-1 text-sm">{order.checklist.map((line, index) => <li key={index}>{line.done ? '✓' : '○'} {line.text}{line.note ? ` (${line.note})` : ''}</li>)}</ul></div>}
      {order.photos.length > 0 && <Files files={order.photos} />}
      <details><summary className="cursor-pointer text-sm font-medium">History</summary><div className="mt-3"><RecordHistoryPanel recordId={order.id} /></div></details>
    </FormDialog>
  );
}

/* ── calendar ── */

interface Entry { key: string; date: string; label: string; href: string; tone: 'due' | 'late' | 'done' | 'planned' | 'visit' }
const LOOK: Record<Entry['tone'], [string, string]> = { due: ['Due', 'border-l-blue-500'], late: ['Overdue', 'border-l-rose-500'], done: ['Done', 'border-l-emerald-500'], planned: ['Planned', 'border-l-slate-400'], visit: ['AMC visit', 'border-l-violet-500'] };

export function CalendarScreen() {
  const hotel = useHotel();
  const [month, setMonth] = useState(hotel.today.slice(0, 7));
  const { data, error, loading, reload } = useHotelQuery<Data>(hotel.at('maintenance'));
  const contracts = useHotelQuery<{ rows: (AmcContract & { vendor: string })[] }>(hotel.can('contracts.view') ? hotel.at('contracts') : null);
  const [year, number] = month.split('-').map(Number);
  const first = `${month}-01`;
  const last = new Date(Date.UTC(year, number, 0)).toISOString().slice(0, 10);
  const start = addDays(first, -((new Date(`${first}T00:00:00Z`).getUTCDay() + 6) % 7));
  const days = Array.from({ length: Math.ceil((Date.parse(last) - Date.parse(start)) / 86_400_000 + 1) }, (_, index) => addDays(start, index));
  while (days.length % 7) days.push(addDays(days[days.length - 1], 1));
  const end = days[days.length - 1];
  const inView = (date: string | null) => Boolean(date && date >= start && date <= end);
  const entries: Entry[] = [
    ...(data?.orders ?? []).filter((order) => inView(order.dueDate) && order.status !== 'skipped').map((order): Entry => ({ key: order.id, date: order.dueDate, label: `${order.assetCode} ${order.scheduleName}`, href: `${HOME}/maintenance?id=${order.id}`, tone: ['completed', 'verified'].includes(order.status) ? 'done' : order.dueDate < hotel.today ? 'late' : 'due' })),
    // Tasks are raised a week ahead; further on, the schedule itself says when.
    ...(data?.schedules ?? []).filter((plan) => plan.active && plan.nextDue).flatMap((plan) => { const found: Entry[] = []; for (let date = plan.nextDue as string, guard = 0; date <= end && guard < 400; date = nextOccurrence(plan.startDate, plan.frequency, plan.intervalDays, date), guard += 1) if (date >= start) found.push({ key: `${plan.id}${date}`, date, label: plan.name, href: `${HOME}/maintenance?tab=schedules&q=${encodeURIComponent(plan.name)}`, tone: 'planned' }); return found; }),
    ...(contracts.data?.rows ?? []).filter((contract) => contract.active !== false).flatMap((contract) => contract.visits.filter((visit) => visit.status === 'pending' && inView(visit.date)).map((visit, index): Entry => ({ key: `${contract.id}${index}${visit.date}`, date: visit.date, label: `${contract.vendor}, ${contract.number}`, href: `${HOME}/amc?id=${contract.id}`, tone: 'visit' }))),
  ];
  const on = (date: string) => entries.filter((entry) => entry.date === date);
  const move = (by: number) => setMonth(new Date(Date.UTC(year, number - 1 + by, 1)).toISOString().slice(0, 7));
  const item = (entry: Entry) => <li key={entry.key}><Link href={entry.href} title={`${LOOK[entry.tone][0]}: ${entry.label}`} className={cn('block truncate rounded border border-l-4 bg-card px-1.5 py-0.5 text-xs hover:bg-muted', LOOK[entry.tone][1])}>{entry.label}</Link></li>;
  const busy = days.filter((date) => date.startsWith(month) && on(date).length);
  return (
    <Page title="Maintenance calendar" icon={CalendarDays} back={`${HOME}/maintenance`} path={[{ label: 'Preventive maintenance', href: `${HOME}/maintenance` }]}>
      <div className="mb-3 flex flex-wrap items-center gap-2"><Button size="icon" variant="outline" aria-label="Previous month" onClick={() => move(-1)}><ChevronLeft className="h-4 w-4" aria-hidden="true" /></Button><h2 className="min-w-36 text-center text-sm font-semibold" aria-live="polite">{new Date(`${first}T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })}</h2><Button size="icon" variant="outline" aria-label="Next month" onClick={() => move(1)}><ChevronRight className="h-4 w-4" aria-hidden="true" /></Button><Button size="sm" variant="ghost" onClick={() => setMonth(hotel.today.slice(0, 7))}>Today</Button>
        <ul className="ml-auto flex flex-wrap gap-3 text-xs">{Object.values(LOOK).map(([label, edge]) => <li key={label} className={cn('border-l-4 pl-1.5', edge)}>{label}</li>)}</ul></div>
      {loading ? <Loading /> : error ? <LoadError message={error} retry={reload} /> : <>
        <div className="hidden overflow-hidden rounded-lg border md:block">
          <div className="grid grid-cols-7 border-b bg-muted text-xs font-medium">{['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((name) => <div key={name} className="px-2 py-1.5">{name}</div>)}</div>
          <div className="grid grid-cols-7">{days.map((date) => { const list = on(date); return <div key={date} className={cn('min-h-28 min-w-0 border-b border-r p-1.5', !date.startsWith(month) && 'bg-muted/50')}><span className={cn('mb-1 inline-block min-w-5 rounded text-center text-xs', date === hotel.today ? 'bg-primary font-semibold text-primary-foreground' : 'text-muted-foreground')}>{Number(date.slice(8))}</span><ul className="space-y-1">{list.slice(0, 4).map(item)}</ul>{list.length > 4 && <details className="mt-1 text-xs"><summary className="cursor-pointer text-muted-foreground">{list.length - 4} more</summary><ul className="mt-1 space-y-1">{list.slice(4).map(item)}</ul></details>}</div>; })}</div>
        </div>
        <div className="space-y-3 md:hidden">{busy.length ? busy.map((date) => <section key={date}><h3 className="mb-1 text-sm font-medium">{day(date)}</h3><ul className="space-y-1">{on(date).map(item)}</ul></section>) : <Empty>Nothing is due this month.</Empty>}</div>
      </>}
    </Page>
  );
}
