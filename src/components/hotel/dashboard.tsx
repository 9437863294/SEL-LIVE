'use client';

import { useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { AlertTriangle, ArrowLeftRight, Boxes, Building2, CalendarClock, CalendarX2, FileText, Hammer, IndianRupee, LayoutDashboard, Package, PackageOpen, PackageX, ShieldAlert, Trash2, Warehouse, Wrench, CheckCircle2, BedDouble, Wallet, type LucideIcon } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

import { Button } from '@/components/ui/button';
import { chartChrome } from '@/components/ui/chart';
import { KpiCard, KpiGrid, type Tone } from '@/components/shared/kpi-card';
import { useHotelQuery } from './api';
import { Empty, LoadError, Loading, number, Panel, shortMoney, money } from './kit';
import { HOME, MiniTable, Page, TextLink } from './page';
import { useHotel } from './provider';

interface Dashboard {
  alertDays: number;
  cards: Record<'hotels' | 'assets' | 'value' | 'working' | 'faulty' | 'underRepair' | 'inStore' | 'awaitingInstallation' | 'awaitingDisposal' | 'missing' | 'openComplaints' | 'overdueRepairs' | 'upcomingMaintenance' | 'overdueMaintenance' | 'warranties' | 'amcs' | 'monthSpend' | 'lowStock' | 'transfers' | 'blockedRooms', number> & { monthBudget: number | null };
  charts: {
    hotelAssets: { id: string; name: string; count: number }[];
    categoryValue: { id: string; name: string; value: number }[];
    expenditure: { month: string; repair: number; maintenance: number; amc: number }[];
    frequency: { month: string; reported: number; closed: number }[];
    condition: { condition: string; count: number }[];
    performance: { id: string; name: string; onTime: number | null; closed: number; open: number; overdue: number }[];
    mostRepaired: { id: string; name: string; count: number; cost: number }[];
    repairVsReplacement: { id: string; name: string; repair: number; replacement: number }[];
  };
  pendingTransferApprovals: number;
}

const monthName = (key: string) => new Date(`${key}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'short', year: '2-digit', timeZone: 'UTC' });
const lastDay = (key: string) => { const [year, month] = key.split('-').map(Number); return new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10); };
const cut = (text: string) => (text.length > 20 ? `${text.slice(0, 19)}…` : text);

export function DashboardScreen() {
  const hotel = useHotel();
  if (!hotel.hotels.length) {
    return <Page title="Dashboard" icon={LayoutDashboard}><Empty>No hotel is set up yet.{hotel.can('properties.create', null) && <> <TextLink href={`${HOME}/properties?new=1`}>Add the first hotel</TextLink></>}</Empty></Page>;
  }
  if (!hotel.can('dashboard.view')) return <MyWork />;
  return <Figures />;
}

/** Technicians and housekeeping have no dashboard of figures: they land on their own work. */
function MyWork() {
  const { at, me, can } = useHotel();
  const repairs = useHotelQuery<{ rows: { id: string; number: string; equipmentName: string; status: string; assignedToId: string | null; createdById: string }[] }>(at('repairs'));
  const tasks = useHotelQuery<{ orders: { status: string; technicianId: string | null }[] }>(at('maintenance'));
  const open = (repairs.data?.rows ?? []).filter((row) => !['closed', 'cancelled', 'beyond_repair'].includes(row.status));
  return (
    <Page title="My work" icon={LayoutDashboard}>
      {repairs.loading ? <Loading /> : (
        <KpiGrid>
          <KpiCard label="Repairs assigned to me" value={open.filter((row) => row.assignedToId === me.id).length} icon={Wrench} tone="orange" href={`${HOME}/repairs?mine=1&open=1`} />
          <KpiCard label="My open complaints" value={open.filter((row) => row.createdById === me.id).length} icon={AlertTriangle} tone="rose" href={`${HOME}/repairs?raised=1&open=1`} />
          <KpiCard label="My maintenance tasks" value={(tasks.data?.orders ?? []).filter((row) => row.technicianId === me.id && ['scheduled', 'in_progress'].includes(row.status)).length} icon={CalendarClock} tone="blue" href={`${HOME}/maintenance?mine=1`} />
          {can('repairs.view') && <KpiCard label="All open complaints" value={open.length} icon={Hammer} tone="amber" href={`${HOME}/repairs?open=1`} />}
        </KpiGrid>
      )}
    </Page>
  );
}

function Figures() {
  const { at, today, hotelId } = useHotel();
  const { data, error, loading, reload } = useHotelQuery<Dashboard>(at('dashboard'));
  const router = useRouter();
  if (loading) return <Page title="Dashboard" icon={LayoutDashboard}><Loading /></Page>;
  if (error || !data) return <Page title="Dashboard" icon={LayoutDashboard}><LoadError message={error ?? 'Could not load.'} retry={reload} /></Page>;
  const { cards, charts, alertDays } = data;
  const scope = hotelId ? `&hotel=${hotelId}` : '';
  const to = (path: string) => `${HOME}${path}`;
  const month = today.slice(0, 7);
  const tiles: [string, ReactNode, LucideIcon, Tone, string, string?][] = [
    ['Hotels', cards.hotels, Building2, 'indigo', '/properties'],
    ['Assets', number(cards.assets), Package, 'teal', '/assets'],
    ['Purchase value', shortMoney(cards.value), IndianRupee, 'blue', '/assets?sort=purchasePrice:desc'],
    ['Working', number(cards.working), CheckCircle2, 'emerald', '/assets?status=working'],
    ['Faulty', number(cards.faulty), AlertTriangle, 'rose', '/assets?status=faulty'],
    ['Under repair', number(cards.underRepair), Wrench, 'amber', '/assets?status=under_repair'],
    ['In store', number(cards.inStore), Warehouse, 'cyan', '/assets?status=in_store'],
    ['Awaiting installation', number(cards.awaitingInstallation), PackageOpen, 'violet', '/assets?status=awaiting_installation'],
    ['Awaiting disposal', number(cards.awaitingDisposal), Trash2, 'slate', '/assets?status=awaiting_disposal'],
    ['Missing', number(cards.missing), PackageX, 'rose', '/assets?status=missing'],
    ['Open complaints', number(cards.openComplaints), Hammer, 'orange', '/repairs?open=1'],
    ['Overdue repairs', number(cards.overdueRepairs), CalendarX2, 'rose', '/repairs?overdue=1'],
    ['Maintenance in 7 days', number(cards.upcomingMaintenance), CalendarClock, 'blue', '/maintenance?due=upcoming'],
    ['Overdue maintenance', number(cards.overdueMaintenance), CalendarX2, 'rose', '/maintenance?due=overdue'],
    [`Warranties, ${alertDays} days`, number(cards.warranties), ShieldAlert, 'amber', `/warranties?within=${alertDays}`],
    [`AMCs, ${alertDays} days`, number(cards.amcs), FileText, 'amber', `/amc?within=${alertDays}`],
    ['Spent this month', shortMoney(cards.monthSpend), Wallet, 'violet', `/reports?report=hotel-expenditure&from=${month}-01&to=${today}`, cards.monthBudget !== null ? `of ${shortMoney(cards.monthBudget)} budget` : undefined],
    ['Low stock', number(cards.lowStock), Boxes, 'orange', '/inventory?low=1'],
    ['Pending transfers', number(cards.transfers), ArrowLeftRight, 'cyan', '/transfers?open=1', data.pendingTransferApprovals ? `${data.pendingTransferApprovals} to approve` : undefined],
    ['Blocked rooms', number(cards.blockedRooms), BedDouble, 'rose', '/rooms?state=blocked'],
  ];
  const go = (path: string) => router.push(to(path));
  return (
    <Page title="Dashboard" icon={LayoutDashboard}>
      <KpiGrid className="mb-4 !grid-cols-3 sm:!grid-cols-5 xl:!grid-cols-7">{tiles.map(([label, value, icon, tone, path, hint]) => <KpiCard key={label} label={label} value={value} icon={icon} tone={tone} hint={hint} href={to(path)} />)}</KpiGrid>
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2 [--h1:#257de0] [--h2:#f47230] [--h3:#00b894] dark:[--h1:#338ced] dark:[--h2:#e76624] dark:[--h3:#00a888]">
        <Chart title="Assets by hotel" rows={charts.hotelAssets} table={[['Hotel', (row) => <TextLink href={to(`/assets?hotel=${row.id}`)}>{row.name}</TextLink>], ['Assets', (row) => number(row.count)]]}>
          <Ranked rows={charts.hotelAssets.slice(0, 10)} value="count" name="Assets" onPick={(row) => go(`/assets?hotel=${row.id}`)} />
        </Chart>
        <Chart title="Asset value by category" rows={charts.categoryValue} table={[['Category', (row) => <TextLink href={to(`/assets?category=${row.id}${scope}`)}>{row.name}</TextLink>], ['Purchase value', (row) => money(row.value)]]}>
          <Ranked rows={charts.categoryValue.slice(0, 10)} value="value" name="Purchase value" format={shortMoney} onPick={(row) => go(`/assets?category=${row.id}${scope}`)} />
        </Chart>
        <Chart title="Monthly maintenance expenditure" rows={charts.expenditure} blank={charts.expenditure.every((row) => !row.repair && !row.maintenance && !row.amc)} table={[['Month', (row) => <TextLink href={to(`/reports?report=hotel-expenditure&from=${row.month}-01&to=${lastDay(row.month)}${scope}`)}>{monthName(row.month)}</TextLink>], ['Repairs', (row) => money(row.repair)], ['Maintenance', (row) => money(row.maintenance)], ['AMC', (row) => money(row.amc)]]}>
          <BarChart data={charts.expenditure} onClick={(state) => { const label = state?.activeLabel; if (label) go(`/reports?report=hotel-expenditure&from=${label}-01&to=${lastDay(String(label))}${scope}`); }} className="cursor-pointer">
            <CartesianGrid vertical={false} stroke={chartChrome.grid} />
            <XAxis dataKey="month" tickFormatter={monthName} stroke={chartChrome.axis} fontSize={11} tickLine={false} />
            <YAxis tickFormatter={shortMoney} width={64} stroke={chartChrome.axis} fontSize={11} tickLine={false} axisLine={false} />
            <Tooltip cursor={chartChrome.cursor} {...chartChrome.tooltip} labelFormatter={(value) => monthName(String(value))} formatter={(value) => money(Number(value))} />
            <Legend wrapperStyle={{ fontSize: 12 }} formatter={(value) => <span className="text-foreground">{value}</span>} />
            <Bar dataKey="repair" name="Repairs" stackId="a" fill="var(--h1)" maxBarSize={24} stroke={chartChrome.surface} strokeWidth={1} />
            <Bar dataKey="maintenance" name="Maintenance" stackId="a" fill="var(--h2)" maxBarSize={24} stroke={chartChrome.surface} strokeWidth={1} />
            <Bar dataKey="amc" name="AMC" stackId="a" fill="var(--h3)" maxBarSize={24} stroke={chartChrome.surface} strokeWidth={1} radius={[4, 4, 0, 0]} />
          </BarChart>
        </Chart>
        <Chart title="Complaints reported and closed" rows={charts.frequency} blank={charts.frequency.every((row) => !row.reported && !row.closed)} table={[['Month', (row) => <TextLink href={to(`/reports?report=repairs&from=${row.month}-01&to=${lastDay(row.month)}${scope}`)}>{monthName(row.month)}</TextLink>], ['Reported', (row) => row.reported], ['Closed', (row) => row.closed]]}>
          <LineChart data={charts.frequency} onClick={(state) => { const label = state?.activeLabel; if (label) go(`/reports?report=repairs&from=${label}-01&to=${lastDay(String(label))}${scope}`); }} className="cursor-pointer">
            <CartesianGrid vertical={false} stroke={chartChrome.grid} />
            <XAxis dataKey="month" tickFormatter={monthName} stroke={chartChrome.axis} fontSize={11} tickLine={false} />
            <YAxis allowDecimals={false} width={32} stroke={chartChrome.axis} fontSize={11} tickLine={false} axisLine={false} />
            <Tooltip {...chartChrome.tooltip} labelFormatter={(value) => monthName(String(value))} />
            <Legend wrapperStyle={{ fontSize: 12 }} formatter={(value) => <span className="text-foreground">{value}</span>} />
            <Line type="linear" dataKey="reported" name="Reported" stroke="var(--h1)" strokeWidth={2} dot={{ r: 4, fill: 'var(--h1)' }} />
            <Line type="linear" dataKey="closed" name="Closed" stroke="var(--h2)" strokeWidth={2} dot={{ r: 4, fill: 'var(--h2)' }} />
          </LineChart>
        </Chart>
        <Chart title="Equipment condition" rows={charts.condition} blank={charts.condition.every((row) => !row.count)} table={[['Condition', (row) => <TextLink href={to(`/assets?condition=${row.condition}${scope}`)}>{row.condition}</TextLink>], ['Assets', (row) => number(row.count)]]}>
          <Ranked rows={charts.condition.map((row) => ({ id: row.condition, name: row.condition, count: row.count }))} value="count" name="Assets" onPick={(row) => go(`/assets?condition=${row.id}${scope}`)} />
        </Chart>
        <Chart title="Repairs finished on time, last 90 days" rows={charts.performance} table={[['Hotel', (row) => <TextLink href={to(`/repairs?hotel=${row.id}`)}>{row.name}</TextLink>], ['On time', (row) => (row.onTime === null ? '—' : `${row.onTime}%`)], ['Closed', (row) => row.closed], ['Open', (row) => row.open], ['Overdue', (row) => row.overdue]]}>
          <Ranked rows={charts.performance.filter((row) => row.onTime !== null).slice(0, 10)} value="onTime" name="On time" format={(value) => `${value}%`} max={100} onPick={(row) => go(`/repairs?hotel=${row.id}`)} />
        </Chart>
        <Chart title="Most repaired equipment" rows={charts.mostRepaired} table={[['Asset', (row) => <TextLink href={to(`/assets/${row.id}`)}>{row.name}</TextLink>], ['Repairs', (row) => row.count], ['Cost', (row) => money(row.cost)]]}>
          <Ranked rows={charts.mostRepaired} value="count" name="Repairs" onPick={(row) => go(`/assets/${row.id}`)} />
        </Chart>
        <Chart title="Repair cost against replacement cost" rows={charts.repairVsReplacement} table={[['Asset', (row) => <TextLink href={to(`/assets/${row.id}`)}>{row.name}</TextLink>], ['Repairs so far', (row) => money(row.repair)], ['Replacement', (row) => money(row.replacement)]]}>
          <BarChart data={charts.repairVsReplacement} layout="vertical" barGap={2}>
            <CartesianGrid horizontal={false} stroke={chartChrome.grid} />
            <XAxis type="number" tickFormatter={shortMoney} stroke={chartChrome.axis} fontSize={11} tickLine={false} axisLine={false} />
            <YAxis type="category" dataKey="name" width={130} tickFormatter={cut} stroke={chartChrome.axis} fontSize={11} tickLine={false} />
            <Tooltip cursor={chartChrome.cursor} {...chartChrome.tooltip} formatter={(value) => money(Number(value))} />
            <Legend wrapperStyle={{ fontSize: 12 }} formatter={(value) => <span className="text-foreground">{value}</span>} />
            {([['repair', 'Repairs so far', 'var(--h1)'], ['replacement', 'Replacement', 'var(--h2)']] as const).map(([key, name, fill]) => <Bar key={key} dataKey={key} name={name} fill={fill} maxBarSize={12} radius={[0, 4, 4, 0]} className="cursor-pointer" onClick={(_, index) => go(`/assets/${charts.repairVsReplacement[index].id}`)} />)}
          </BarChart>
        </Chart>
      </div>
    </Page>
  );
}

/** A chart, or the same figures as a table of links. */
function Chart<T extends object>({ title, rows, table, blank, children }: { title: string; rows: T[]; table: [string, (row: T) => ReactNode][]; blank?: boolean; children: React.ReactElement }) {
  const [asTable, setAsTable] = useState(false);
  const none = !rows.length || blank;
  return (
    <Panel title={title} action={none ? null : <Button variant="ghost" size="sm" onClick={() => setAsTable(!asTable)}>{asTable ? 'Chart' : 'Table'}</Button>}>
      {none ? <p className="py-16 text-center text-sm text-muted-foreground">Nothing recorded yet.</p> : asTable ? <div className="max-h-72 overflow-y-auto"><MiniTable rows={rows} keyOf={(_, index) => String(index)} columns={table.map(([header, cell], index) => ({ header, cell, right: index > 0 }))} /></div> : <div className="h-72"><ResponsiveContainer width="100%" height="100%">{children}</ResponsiveContainer></div>}
    </Panel>
  );
}

/** One measure, one colour, longest first; each bar opens its records. (A recharts chart: it takes its size from the container.) */
function Ranked<T extends { id: string; name: string }>({ rows, value, name, format = (entry: number) => number(entry), max, onPick, ...size }: { rows: T[]; value: keyof T & string; name: string; format?: (value: number) => string; max?: number; onPick: (row: T) => void }) {
  return (
    <BarChart {...size} data={rows} layout="vertical" margin={{ right: 48 }}>
      <XAxis type="number" hide domain={[0, max ?? 'dataMax']} />
      <YAxis type="category" dataKey="name" width={130} tickFormatter={cut} stroke={chartChrome.axis} fontSize={11} tickLine={false} />
      <Tooltip cursor={chartChrome.cursor} {...chartChrome.tooltip} formatter={(entry) => format(Number(entry))} />
      <Bar dataKey={value} name={name} fill="var(--h1)" maxBarSize={20} radius={[0, 4, 4, 0]} className="cursor-pointer" onClick={(_, index) => onPick(rows[index])} label={{ position: 'right', fontSize: 11, fill: 'hsl(var(--foreground))', formatter: (entry: unknown) => format(Number(entry)) }} />
    </BarChart>
  );
}
