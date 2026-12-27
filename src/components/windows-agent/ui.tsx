'use client';

import type { ReactNode } from 'react';
import { AlertTriangle, type LucideIcon } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { CellLink } from '@/components/shared/data-list';
import { PageHeader, type HeaderCrumb } from '@/components/shared/page-header';
import { StatusBadge, type StatusTone } from '@/components/shared/status-badge';
import { useBackNavigation } from '@/hooks/use-back-navigation';
import { cn } from '@/lib/utils';
import {
  WINDOWS_AGENT_ROUTES,
  formatSeconds,
  type AgentHealthFlag,
  type AppCategory,
  type AttendanceStatus,
  type DeviceStatus,
  type PresenceState,
  type SessionStatus,
  type WindowsDailyActivity,
} from '@/lib/windows-agent';
import { explainFailure } from './hooks';

/**
 * The module's shared visual vocabulary.
 *
 * Every badge here encodes a fact — a state the machine reported, a status an administrator set.
 * There is deliberately no component that renders a score, a rating or a traffic light over
 * somebody's hours: §19 and §22 both rule that out, and the way to keep a rule like that is to
 * not build the component that would break it.
 *
 * Colour follows the meaning rather than the mood. Idle is amber because it is worth noticing,
 * not because it is bad; an employee reading a report of their own day should not find the design
 * arguing with them.
 */

const PRESENCE_META: Record<PresenceState, { label: string; tone: StatusTone }> = {
  ACTIVE: { label: 'Active', tone: 'success' },
  IDLE: { label: 'Idle', tone: 'warning' },
  EXTENDED_IDLE: { label: 'Idle (extended)', tone: 'warning' },
  LOCKED: { label: 'Locked', tone: 'neutral' },
  OFFLINE: { label: 'Offline', tone: 'neutral' },
};

export function PresenceBadge({ presence, className }: { presence: PresenceState; className?: string }) {
  const meta = PRESENCE_META[presence] ?? PRESENCE_META.OFFLINE;
  return (
    <StatusBadge status={presence} tone={meta.tone} dot className={className}>
      {meta.label}
    </StatusBadge>
  );
}

const DEVICE_STATUS_META: Record<DeviceStatus, { label: string; tone: StatusTone }> = {
  PENDING: { label: 'Awaiting approval', tone: 'warning' },
  ACTIVE: { label: 'Active', tone: 'success' },
  BLOCKED: { label: 'Blocked', tone: 'danger' },
  DISABLED: { label: 'Disabled', tone: 'neutral' },
  MAINTENANCE: { label: 'Maintenance', tone: 'info' },
  RETIRED: { label: 'Retired', tone: 'neutral' },
};

export function DeviceStatusBadge({ status, className }: { status: DeviceStatus; className?: string }) {
  const meta = DEVICE_STATUS_META[status] ?? DEVICE_STATUS_META.DISABLED;
  return (
    <StatusBadge status={status} tone={meta.tone} className={className}>
      {meta.label}
    </StatusBadge>
  );
}

const SESSION_STATUS_META: Record<SessionStatus, { label: string; tone: StatusTone }> = {
  OPEN: { label: 'Open', tone: 'success' },
  CLOSED: { label: 'Closed', tone: 'neutral' },
  // Amber rather than red: an unclean end is usually a power cut, not a person's fault, and
  // colouring it as an error invites somebody to be asked to explain a thunderstorm.
  UNCLEAN_END: { label: 'Ended uncleanly', tone: 'warning' },
};

export function SessionStatusBadge({ status, className }: { status: SessionStatus; className?: string }) {
  const meta = SESSION_STATUS_META[status] ?? SESSION_STATUS_META.CLOSED;
  return (
    <StatusBadge status={status} tone={meta.tone} className={className}>
      {meta.label}
    </StatusBadge>
  );
}

const ATTENDANCE_TONE: Record<AttendanceStatus, StatusTone> = {
  Present: 'success',
  Late: 'warning',
  'Short Duration': 'info',
  'Incomplete Logout': 'warning',
  'Offline Session': 'progress',
  'In Progress': 'info',
};

export function AttendanceStatusBadge({ status, className }: { status: AttendanceStatus; className?: string }) {
  return (
    <StatusBadge status={status} tone={ATTENDANCE_TONE[status]} className={className}>
      {status}
    </StatusBadge>
  );
}

const CATEGORY_LABELS: Record<AppCategory, string> = {
  ERP: 'ERP',
  OFFICE: 'Office',
  COMMUNICATION: 'Communication',
  DEVELOPMENT: 'Development',
  REFERENCE: 'Reference',
  WORK: 'Work tools',
  SYSTEM: 'System',
  UNCLASSIFIED: 'Unclassified',
};

/** A category is a tag, not a state: one neutral chip for all of them. */
export function CategoryBadge({ category, className }: { category: AppCategory; className?: string }) {
  return (
    <Badge variant="neutral" className={className}>
      {CATEGORY_LABELS[category] ?? category}
    </Badge>
  );
}

export const categoryLabel = (category: AppCategory): string => CATEGORY_LABELS[category] ?? category;

/**
 * A duration, with the raw seconds always available on hover.
 *
 * §19 asks for measurements rather than judgements, and §20 asks reports to "still expose raw
 * time". A formatted total is easier to read and harder to check; keeping the exact figure one
 * hover away means nobody has to take the rounding on trust when a number is being questioned.
 */
export function Duration({
  seconds,
  className,
  muted,
}: {
  seconds: number | null | undefined;
  className?: string;
  muted?: boolean;
}) {
  const value = Math.max(0, Math.round(Number(seconds) || 0));
  return (
    <span
      className={cn('whitespace-nowrap tabular-nums', muted && value === 0 && 'text-muted-foreground', className)}
      title={value.toLocaleString() + ' seconds'}
    >
      {formatSeconds(value)}
    </span>
  );
}

/**
 * A stacked bar of a day's buckets — active, idle, extended idle, locked.
 *
 * Proportional to the session, so the four segments always fill the bar exactly. That is not a
 * cosmetic choice: the buckets are built to partition the session (see `foldSpan`), and a bar
 * that failed to fill would mean the arithmetic was wrong, which makes this a visible check on it.
 */
export function ActivityBar({
  activeSeconds,
  idleSeconds,
  extendedIdleSeconds,
  lockedSeconds,
  className,
}: {
  activeSeconds: number;
  idleSeconds: number;
  extendedIdleSeconds: number;
  lockedSeconds: number;
  className?: string;
}) {
  const total = Math.max(1, activeSeconds + idleSeconds + extendedIdleSeconds + lockedSeconds);
  const segments = [
    { seconds: activeSeconds, className: 'bg-emerald-500', label: 'Active' },
    { seconds: idleSeconds, className: 'bg-amber-400', label: 'Idle' },
    { seconds: extendedIdleSeconds, className: 'bg-orange-400', label: 'Extended idle' },
    { seconds: lockedSeconds, className: 'bg-slate-300', label: 'Locked' },
  ].filter((segment) => segment.seconds > 0);

  return (
    <div className={cn('flex h-2 w-full overflow-hidden rounded-full bg-muted', className)}>
      {segments.map((segment) => (
        <div
          key={segment.label}
          className={segment.className}
          style={{ width: `${(segment.seconds / total) * 100}%` }}
          title={`${segment.label}: ${formatSeconds(segment.seconds)}`}
        />
      ))}
    </div>
  );
}

/**
 * A person's name, linking to their day. The name alone: a register gives the department a column
 * of its own. Inside a phone card that is already a link it becomes plain text.
 */
export function PersonCell({ name, href }: { name: string; href?: string }) {
  if (!href) return <span className="font-medium text-foreground">{name}</span>;
  return (
    <CellLink href={href} className="font-medium text-foreground hover:underline">
      {name}
    </CellLink>
  );
}

/** A plain value, or a dash where there is none. */
export function Value({ children, className }: { children?: ReactNode; className?: string }) {
  const none = children === null || children === undefined || children === '';
  return <span className={cn(none && 'text-muted-foreground', className)}>{none ? '—' : children}</span>;
}

/**
 * A clock time in the office timezone.
 *
 * Every time in this module is rendered through here rather than through `toLocaleTimeString`,
 * because a manager in a different timezone reading a site office's attendance must see the
 * site's clock. Rendering in the browser's zone would show somebody arriving at 03:32.
 */
export function ClockTime({ value, className }: { value: string | Date | null | undefined; className?: string }) {
  if (!value) return <span className={cn('text-muted-foreground', className)}>—</span>;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return <span className={cn('text-muted-foreground', className)}>—</span>;
  return (
    <span className={cn('whitespace-nowrap tabular-nums', className)}>
      {new Intl.DateTimeFormat('en-GB', {
        hour: '2-digit',
        minute: '2-digit',
        hour12: true,
        timeZone: 'Asia/Kolkata',
      }).format(date)}
    </span>
  );
}

/**
 * "40 seconds ago" as a plain string, for the places that need the words rather than the element.
 *
 * Exported so a KPI card's hint and the table cell beside it cannot describe the same instant
 * differently — which is what happens the moment somebody writes a second version of this
 * ladder inline.
 */
export function relativeLabel(value: string | Date | null | undefined, now: Date): string {
  if (!value) return 'Never';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  const seconds = Math.max(0, Math.round((now.getTime() - date.getTime()) / 1000));
  return seconds < 45 ? 'Now'
    : seconds < 90 ? 'a minute ago'
    : seconds < 3600 ? `${Math.round(seconds / 60)} min ago`
    : seconds < 86_400 ? `${Math.round(seconds / 3600)} h ago`
    : `${Math.round(seconds / 86_400)} d ago`;
}

/** "40 seconds ago" / "Now", against a shared ticking clock. */
export function RelativeTime({
  value,
  now,
  className,
}: {
  value: string | Date | null | undefined;
  now: Date;
  className?: string;
}) {
  if (!value) return <span className={cn('text-muted-foreground', className)}>Never</span>;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return <span className={cn('text-muted-foreground', className)}>—</span>;

  const seconds = Math.max(0, Math.round((now.getTime() - date.getTime()) / 1000));
  const text = relativeLabel(date, now);

  return (
    <span className={cn('whitespace-nowrap tabular-nums', seconds > 600 && 'text-muted-foreground', className)} title={date.toISOString()}>
      {text}
    </span>
  );
}

/**
 * The note that appears on every screen showing somebody else's activity.
 *
 * §19 and §22 ask for measurements rather than performance judgements, and the most effective
 * place to say so is on the reports themselves — a policy document nobody opens does not stop a
 * manager reading "6h active" as a grade. Small, permanent, and not dismissible.
 */
export function MeasurementNotice({ className }: { className?: string }) {
  return (
    <p className={cn('text-xs text-muted-foreground', className)}>
      These figures measure computer use, not contribution. Time away from a keyboard covers
      meetings, site visits, phone calls and thinking. Read them alongside what the person is
      actually working on.
    </p>
  );
}

/* ── dates ───────────────────────────────────────────────────────────────────────────────────── */

const DATE_TIME = new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' });
const DAY_LABEL = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });

/** The date and the time, for anything that did not necessarily happen today. */
export function DateTime({ value, className }: { value: string | Date | null | undefined; className?: string }) {
  const date = value instanceof Date ? value : value ? new Date(value) : null;
  if (!date || Number.isNaN(date.getTime())) return <span className={cn('text-muted-foreground', className)}>—</span>;
  return <span className={cn('whitespace-nowrap tabular-nums', className)}>{DATE_TIME.format(date)}</span>;
}

/** "Sun, 27 Dec 2026" for a work date, which is a day and not an instant. */
export function dayLabel(workDate: string): string {
  const date = new Date(`${workDate}T00:00:00Z`);
  return Number.isNaN(date.getTime()) ? workDate : DAY_LABEL.format(date);
}

/* ── the page ────────────────────────────────────────────────────────────────────────────────── */

const MODULE_CRUMB: HeaderCrumb = { label: 'Windows Agent', href: WINDOWS_AGENT_ROUTES.dashboard };

/** Back, icon, path and title. `landing` leaves the back arrow off the module's first page. */
export function AgentHeader({ title, icon, crumbs = [], backFallback = WINDOWS_AGENT_ROUTES.dashboard, landing = false, badge, actions }: { title: string; icon: LucideIcon; crumbs?: HeaderCrumb[]; backFallback?: string; landing?: boolean; badge?: ReactNode; actions?: ReactNode }) {
  const back = useBackNavigation(backFallback);
  return (
    <PageHeader
      icon={icon}
      title={title}
      breadcrumbs={landing ? undefined : [MODULE_CRUMB, ...crumbs]}
      {...(landing ? {} : { backHref: back.href, backLabel: back.label, onBackClick: back.onClick })}
      badge={badge}
      actions={actions}
    />
  );
}

/* ── states ──────────────────────────────────────────────────────────────────────────────────── */

const NOTICE = {
  red: 'border-red-200 bg-red-50 text-red-800',
  amber: 'border-amber-200 bg-amber-50 text-amber-900',
  blue: 'border-blue-200 bg-blue-50 text-blue-900',
} as const;

/** Something to know before reading on. Explanations go behind an InfoTip instead. */
export function Notice({ tone = 'amber', title, action, children, className }: { tone?: keyof typeof NOTICE; title?: string; action?: ReactNode; children?: ReactNode; className?: string }) {
  return (
    <div className={cn('flex flex-wrap items-start gap-x-3 gap-y-2 rounded-lg border px-3 py-2.5 text-sm', NOTICE[tone], className)} role={tone === 'red' ? 'alert' : 'status'}>
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
      <div className="min-w-0 flex-1 basis-[14rem]">
        {title ? <p className="font-semibold">{title}</p> : null}
        {children ? <div className={cn('text-[13px] leading-relaxed', title && 'mt-0.5')}>{children}</div> : null}
      </div>
      {action}
    </div>
  );
}

/** A read that failed, which must never look like a day on which nothing happened. */
export function LoadFailed({ error, onRetry, what = 'This', className }: { error: Error; onRetry: () => void; /** What is missing, as the start of a sentence. */ what?: string; className?: string }) {
  return (
    <Notice
      tone="red"
      title={`${what} could not be loaded`}
      className={className}
      action={
        <Button type="button" size="sm" variant="outline" onClick={onRetry}>
          Try again
        </Button>
      }
    >
      {explainFailure(error)}
    </Notice>
  );
}

/** An empty list inside a card: no second box around it. */
export function EmptyRows({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-1 px-4 py-10 text-center">
      <p className="text-sm font-semibold text-foreground">{title}</p>
      {children ? <div className="max-w-md text-xs leading-relaxed text-muted-foreground">{children}</div> : null}
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  );
}

/** Said whenever a list came back full: what is missing is the oldest, and an export lacks it too. */
export function LimitNotice({ shown, limit, what = 'rows' }: { shown: number; limit: number; what?: string }) {
  if (shown < limit) return null;
  return (
    <Notice title={`Only the newest ${limit.toLocaleString('en-IN')} ${what} are shown`}>
      Choose a shorter period to see everything. Totals and exports on this page leave the older ones out too.
    </Notice>
  );
}

/** View Department and View Team show nobody until a department is attached to the person. */
export function ScopeNotice({ scope }: { scope: { kind: string; departmentIds?: string[] } }) {
  if ((scope.kind !== 'DEPARTMENT' && scope.kind !== 'TEAM') || (scope.departmentIds?.length ?? 0) > 0) return null;
  return (
    <Notice title="Only your own activity is shown">
      Your access covers a department, but no department is attached to your account. An administrator can add one in Settings, Access Management.
    </Notice>
  );
}

/* ── agent health in words ───────────────────────────────────────────────────────────────────── */

export const HEALTH_LABELS: Record<AgentHealthFlag, { label: string; help: string }> = {
  NO_HEARTBEAT: { label: 'Not reporting', help: 'It has missed three reports in a row. The computer may be off.' },
  OUTDATED_VERSION: { label: 'Old version', help: 'A newer build has been released to its update ring.' },
  SYNC_BACKLOG: { label: 'Upload backlog', help: 'About a working day of activity is waiting on the computer.' },
  CLOCK_SKEW: { label: 'Wrong clock', help: 'Its clock differs from the server by two minutes or more, so its times cannot be trusted.' },
  SECURITY_BASELINE: { label: 'Security checks', help: 'One or more security checks fail.' },
  DEVICE_BLOCKED: { label: 'Blocked', help: 'An administrator has stopped it from signing in.' },
  NEVER_REPORTED: { label: 'Never reported', help: 'It was enrolled, but the agent has never reached the server.' },
};

export function HealthBadge({ flag }: { flag: AgentHealthFlag }) {
  const meta = HEALTH_LABELS[flag];
  return (
    <StatusBadge status={flag} tone="warning" title={meta.help}>
      {meta.label}
    </StatusBadge>
  );
}

/* ── a day's times, with an administrator's correction ───────────────────────────────────────── */

/** The times a register shows: the corrected ones where there are any, else what was recorded. */
export function dayTimes(row: Pick<WindowsDailyActivity, 'firstLoginAt' | 'lastLogoutAt' | 'hasUncleanSession' | 'correction'>): { firstLoginAt: string | null; lastLogoutAt: string | null; estimated: boolean } {
  return {
    firstLoginAt: row.correction?.firstLoginAt ?? row.firstLoginAt,
    lastLogoutAt: row.correction?.lastLogoutAt ?? row.lastLogoutAt,
    // Somebody has said when they left, so it is no longer an estimate.
    estimated: row.hasUncleanSession && !row.correction?.lastLogoutAt,
  };
}

/** A small word after a time that is not simply what the computer recorded. */
export function TimeMark({ kind, title }: { kind: 'estimated' | 'corrected'; title?: string }) {
  return (
    <span className={cn('ml-1 text-[11px] font-medium', kind === 'estimated' ? 'text-amber-700' : 'text-sky-700')} title={title ?? (kind === 'estimated' ? 'The session ended without a sign-out, so this is the last time the computer reported' : undefined)}>
      {kind === 'estimated' ? 'est.' : 'corrected'}
    </span>
  );
}
