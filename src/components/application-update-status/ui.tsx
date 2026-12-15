'use client';

/**
 * The building blocks of Application Update Status: action pills, the period picker, the headline
 * figures, the module tiles and the before/after change table. Built on the app's own kit
 * (`KpiCard`, `Card`, `Select`) so the module looks like every other.
 */

import Link from 'next/link';
import { useState, type ReactNode } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Boxes,
  CheckCheck,
  Clock,
  FilePlus2,
  FileX2,
  PencilLine,
  RotateCcw,
  Users,
} from 'lucide-react';

import { KpiCard, KpiGrid } from '@/components/shared/kpi-card';
import { InfoTip } from '@/components/shared/info-tip';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { getModuleIconEntry } from '@/components/module-hub/module-icon-registry';
import { moduleIcons } from '@/components/module-hub/module-catalog';
import { ACTION_TONE_CLASSES, ACTION_TYPE_META } from '@/lib/audit/audit-actions';
import { headlineOf } from '@/lib/audit/audit-summary';
import { PERIOD_OPTIONS, dayKeyOf, formatIstDateTime, formatRelative, type Period, type PeriodPreset } from '@/lib/audit/audit-time';
import type { ActionType, AuditStatus, ModuleStat, RangeStats } from '@/lib/audit/audit-types';
import { cn } from '@/lib/utils';

import type { ModuleInfo, PersonInfo } from './api';
import { useAuditRights, withQuery } from './hooks';
import type { AuditRights } from '@/lib/audit/audit-permissions';

export const AUS_ROOT = '/application-update-status';

/* ── pills ───────────────────────────────────────────────────────────────────────────────────── */

export function ActionTypePill({ type, className }: { type: ActionType; className?: string }) {
  const meta = ACTION_TYPE_META[type];
  return (
    <span className={cn('inline-flex items-center whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-semibold leading-tight', ACTION_TONE_CLASSES[meta.tone], className)}>
      {meta.label}
    </span>
  );
}

export function StatusPill({ status }: { status: AuditStatus }) {
  return status === 'failed' ? (
    <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-red-200 bg-red-50 px-2 py-0.5 text-[11px] font-semibold text-red-700">
      <AlertTriangle className="h-3 w-3" aria-hidden="true" />
      Failed
    </span>
  ) : (
    <span className="inline-flex items-center whitespace-nowrap rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700">Success</span>
  );
}

/* ── the period ──────────────────────────────────────────────────────────────────────────────── */

export function PeriodPicker({
  preset,
  period,
  onPreset,
  onCustom,
  className,
}: {
  preset: PeriodPreset;
  period: Period;
  onPreset: (preset: PeriodPreset) => void;
  onCustom: (from: string, to: string) => void;
  className?: string;
}) {
  const [today] = useState(() => dayKeyOf(Date.now()));
  return (
    <div className={cn('flex min-w-0 flex-wrap items-center gap-2', className)}>
      <label className="sr-only" htmlFor="aus-period">
        Activity period
      </label>
      <Select value={preset} onValueChange={(value) => onPreset(value as PeriodPreset)}>
        <SelectTrigger id="aus-period" className="h-9 w-[10.5rem] text-left">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {PERIOD_OPTIONS.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {preset === 'custom' ? (
        <div className="flex min-w-0 items-center gap-1.5">
          <label className="sr-only" htmlFor="aus-from">
            From
          </label>
          <Input id="aus-from" type="date" className="h-9 w-[9.5rem]" value={period.from} max={today} onChange={(e) => e.target.value && onCustom(e.target.value, period.to)} />
          <span className="text-xs text-muted-foreground">to</span>
          <label className="sr-only" htmlFor="aus-to">
            To
          </label>
          <Input id="aus-to" type="date" className="h-9 w-[9.5rem]" value={period.to} max={today} onChange={(e) => e.target.value && onCustom(period.from, e.target.value)} />
        </div>
      ) : null}
    </div>
  );
}

/** "Counting 12 earlier days…" while a long period's first load fills in. */
export function PendingDays({ pending }: { pending: readonly string[] }) {
  if (!pending.length) return null;
  return (
    <p className="flex items-center gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800" role="status">
      <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      Counting {pending.length} earlier day{pending.length === 1 ? '' : 's'} of this period for the first time — the figures will fill in shortly.
    </p>
  );
}

/* ── headline figures ────────────────────────────────────────────────────────────────────────── */

const n = (value: number) => value.toLocaleString('en-IN');

export function ActivityFigures({
  stats,
  loading,
  periodQuery,
  links = true,
  extra,
}: {
  stats: RangeStats | null;
  loading: boolean;
  periodQuery: string;
  /** Tiles open their list page; off where the page itself is that list. */
  links?: boolean;
  /** A query appended to the tiles' links — a module or person the page is narrowed to. */
  extra?: string;
}) {
  const { rights } = useAuditRights();
  if (!stats) {
    return (
      <KpiGrid>
        {Array.from({ length: 10 }).map((_, i) => (
          <Skeleton key={i} className="h-[92px] rounded-xl" />
        ))}
      </KpiGrid>
    );
  }
  const h = headlineOf(stats.totals);
  // A figure links to its page only for someone who may open that page.
  const link = (path: string, right: keyof AuditRights, query?: string) =>
    links && rights[right] ? withQuery(`${AUS_ROOT}${path}`, periodQuery, extra, query) : undefined;
  const last = stats.last;
  return (
    <KpiGrid className={cn(loading && 'opacity-70 transition-opacity')}>
      <KpiCard label="Total activities" value={n(h.total)} icon={Activity} tone="indigo" href={link('/history', 'history')} info="Every recorded action in the period, of every kind — including exports, logins and system jobs." />
      <KpiCard label="Records created" value={n(h.added)} icon={FilePlus2} tone="emerald" href={link('/history', 'history', 'types=CREATE,IMPORT')} info="New records, including rows brought in by an import." />
      <KpiCard label="Records updated" value={n(h.updated)} icon={PencilLine} tone="blue" href={link('/history', 'history', 'types=UPDATE,ATTACHMENT,SUBMIT,RETURN,APPROVE,REJECT,VERIFY,PERMISSION,SYSTEM')} info="Edits, and the workflow moves that change a record: submissions, approvals, rejections, returns, attachments, permission and system updates." />
      <KpiCard label="Records deleted" value={n(h.deleted)} icon={FileX2} tone="rose" href={link('/deleted-records', 'viewDeleted')} info="Records removed. Each row of the Deleted Records page says who removed what, when, and why where a reason was given." />
      <KpiCard label="Records restored" value={n(h.restored)} icon={RotateCcw} tone="teal" href={link('/history', 'history', 'type=RESTORE')} info="Deleted records brought back." />
      <KpiCard label="Approval activities" value={n(h.approvals)} icon={CheckCheck} tone="violet" href={link('/history', 'history', 'types=APPROVE,VERIFY')} info="Approvals and verifications. These are also counted under Records updated." />
      <KpiCard label="Active users" value={n(stats.activeUsers)} icon={Users} tone="cyan" href={link('/users', 'users')} info="People with at least one recorded action in the period." />
      <KpiCard label="Active modules" value={n(stats.activeModules)} icon={Boxes} tone="orange" href={link('/modules', 'moduleList')} info="Modules with at least one recorded action in the period." />
      <KpiCard label="Failed operations" value={n(h.failed)} icon={AlertTriangle} tone={h.failed ? 'rose' : 'slate'} href={link('/failed', 'failed')} info="Actions recorded as failed or refused. Only modules that report their failures to the audit trail appear here; see Coverage." />
      <KpiCard
        label="Last activity"
        value={last ? formatRelative(last.at) : '—'}
        hint={last ? `${formatIstDateTime(last.at)} · ${last.userName ?? 'Unknown'}` : 'Nothing in this period'}
        icon={Clock}
        tone="slate"
        href={last && links ? `${AUS_ROOT}/activity/${encodeURIComponent(last.eventId)}` : undefined}
        info={last ? `${last.action} — ${last.module}` : undefined}
      />
    </KpiGrid>
  );
}

/* ── module tiles ────────────────────────────────────────────────────────────────────────────── */

export function ModuleIcon({ permissionModule, className }: { permissionModule: string; className?: string }) {
  const { Icon, gradient } = getModuleIconEntry(moduleIcons[permissionModule]);
  return (
    <span className={cn('flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br text-white shadow-sm', gradient, className)} aria-hidden="true">
      <Icon className="h-5 w-5" />
    </span>
  );
}

function Figure({ label, value, tone }: { label: string; value: string; tone: 'emerald' | 'blue' | 'rose' }) {
  const toneClass = { emerald: 'text-emerald-700', blue: 'text-blue-700', rose: 'text-rose-700' }[tone];
  return (
    <div className="min-w-0 rounded-lg bg-slate-50 px-2.5 py-1.5">
      <p className="truncate text-[11px] font-medium text-muted-foreground">{label}</p>
      <p className={cn('text-base font-bold tabular-nums', toneClass)}>{value}</p>
    </div>
  );
}

export function ModuleTile({ module, stat, periodQuery, linkable = true }: { module: ModuleInfo; stat: ModuleStat | null; periodQuery: string; linkable?: boolean }) {
  const counts = stat?.counts;
  const h = counts ? headlineOf(counts) : null;
  // A name only the log knows has no registry entry to find it by: it travels with the link.
  const href = withQuery(`${AUS_ROOT}/modules/${module.id}`, periodQuery, module.registered ? null : `name=${encodeURIComponent(module.name)}`);
  const card = (
      <Card className="flex h-full min-w-0 flex-col gap-3 border-border/70 p-4 shadow-sm transition-shadow group-hover:shadow-md">
        <div className="flex min-w-0 items-start gap-3">
          <ModuleIcon permissionModule={module.permissionModule} />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-bold text-foreground" title={module.name}>
              {module.name}
            </p>
            <p className="truncate text-xs text-muted-foreground" title={stat?.last ? formatIstDateTime(stat.last.at) : undefined}>
              {stat?.last ? `Last activity: ${formatRelative(stat.last.at)}` : 'No activity in this period'}
            </p>
          </div>
          {linkable ? (
            <span className="flex shrink-0 items-center gap-1 text-xs font-semibold text-primary">
              Explore
              <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
            </span>
          ) : null}
        </div>
        <div className="grid grid-cols-3 gap-2">
          <Figure label="Added" value={h ? `+${n(h.added)}` : '0'} tone="emerald" />
          <Figure label="Updated" value={h ? n(h.updated) : '0'} tone="blue" />
          <Figure label="Deleted" value={h ? n(h.deleted) : '0'} tone="rose" />
        </div>
        <div className="mt-auto flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
          <span>
            <span className="font-semibold text-foreground tabular-nums">{n(counts?.total ?? 0)}</span> activities
          </span>
          <span>
            <span className="font-semibold text-foreground tabular-nums">{n(stat?.users ?? 0)}</span> users
          </span>
          <span>
            <span className="font-semibold text-foreground tabular-nums">{n(stat?.pages ?? 0)}</span> pages
          </span>
        </div>
        {stat?.last ? (
          <p className="truncate text-[11px] text-muted-foreground" title={`${stat.last.action} — ${stat.last.userName ?? ''}`}>
            Most recent: <span className="font-medium text-foreground">{stat.last.action}</span>
            {stat.last.userName ? ` · ${stat.last.userName}` : ''}
          </p>
        ) : null}
      </Card>
  );
  // Without Modules › View there is no module page to explore: the tile is figures only.
  if (!linkable) return <div className={cn('min-w-0', !stat && 'opacity-75')}>{card}</div>;
  return (
    <Link
      href={href}
      className={cn(
        'group block min-w-0 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        !stat && 'opacity-75',
      )}
      aria-label={`Explore ${module.name}`}
    >
      {card}
    </Link>
  );
}

/** Module tiles, active ones first (by activity), then the quiet ones. */
export function ModuleTiles({
  modules,
  stats,
  periodQuery,
  showQuiet = false,
  loading,
}: {
  modules: ModuleInfo[];
  stats: RangeStats | null;
  periodQuery: string;
  showQuiet?: boolean;
  loading?: boolean;
}) {
  const { rights } = useAuditRights();
  if (!stats) {
    return (
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {Array.from({ length: 6 }).map((_, i) => (
          <Skeleton key={i} className="h-44 rounded-xl" />
        ))}
      </div>
    );
  }
  const byName = new Map(stats.modules.map((m) => [m.module, m]));
  const known = new Map(modules.map((m) => [m.name, m]));
  // Names only the log knows still get a tile, so their activity is never hidden.
  stats.modules.forEach((m) => {
    if (!known.has(m.module)) known.set(m.module, { id: m.moduleId, name: m.module, permissionModule: m.module, route: null, registered: false });
  });
  const active = stats.modules.map((m) => known.get(m.module)!).filter(Boolean);
  const quiet = showQuiet ? [...known.values()].filter((m) => !byName.has(m.name)).sort((a, b) => a.name.localeCompare(b.name)) : [];
  if (!active.length && !quiet.length) {
    return <EmptyState title="No module recorded any activity in this period" />;
  }
  return (
    <div className={cn('grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3', loading && 'opacity-70 transition-opacity')}>
      {[...active, ...quiet].map((module) => (
        <ModuleTile key={module.name} module={module} stat={byName.get(module.name) ?? null} periodQuery={periodQuery} linkable={rights.moduleList} />
      ))}
    </div>
  );
}

/**
 * For someone who may open these screens but holds no Activity reach: everything reads zero, and
 * this says why rather than letting it look like a quiet day.
 */
export function ReachNotice() {
  const { rights, loading } = useAuditRights();
  if (loading || !rights.any || rights.hasReach) return null;
  return (
    <p className="flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800" role="status">
      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      You can open these screens, but no activity is shown: whose activity you may see is granted separately, under Application Update Status › Activity (View Own, View Department, View Project, View Module or View All).
    </p>
  );
}

/* ── states ──────────────────────────────────────────────────────────────────────────────────── */

export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-1 rounded-xl border border-dashed px-4 py-10 text-center">
      <p className="text-sm font-semibold text-foreground">{title}</p>
      {children ? <div className="text-xs text-muted-foreground">{children}</div> : null}
    </div>
  );
}

export function ErrorNotice({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800" role="alert">
      <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
      <span className="min-w-0 flex-1">{message}</span>
      {onRetry ? (
        <button type="button" onClick={onRetry} className="text-xs font-semibold underline underline-offset-2">
          Try again
        </button>
      ) : null}
    </div>
  );
}

/* ── people ──────────────────────────────────────────────────────────────────────────────────── */

export const personName = (userId: string, people: Record<string, PersonInfo>, fallback?: string | null) =>
  people[userId]?.name ?? fallback ?? (userId === 'system' ? 'System' : userId.slice(0, 10));

/* ── changes: see change-table.tsx ──────────────────────────────────────────────────────────── */

export { ChangeTable } from './change-table';

/** A label/value grid for an activity's facts. */
export function FactGrid({ facts }: { facts: Array<[string, ReactNode]> }) {
  return (
    <dl className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
      {facts.map(([label, value]) => (
        <div key={label} className="min-w-0">
          <dt className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{label}</dt>
          <dd className="mt-0.5 break-words text-sm text-foreground">{value ?? '—'}</dd>
        </div>
      ))}
    </dl>
  );
}

/** A section heading with an optional (i). */
export function SectionTitle({ children, info, actions }: { children: ReactNode; info?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <h2 className="min-w-0 text-sm font-extrabold text-foreground">{children}</h2>
      {info ? <InfoTip label="About this section">{info}</InfoTip> : null}
      {actions ? <div className="ml-auto flex items-center gap-2">{actions}</div> : null}
    </div>
  );
}
