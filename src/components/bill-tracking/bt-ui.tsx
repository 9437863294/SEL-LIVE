'use client';

/**
 * Shared presentation pieces for Bill Tracking: amounts, status badges, states, the FY picker and
 * export. Built on the app's shared kit (`StatusBadge`, `KpiCard`, `TableCard`) so the module looks
 * like the rest of SEL LIVE.
 */

import Link from 'next/link';
import { AlertTriangle, CalendarRange, ChevronDown, Download, FileSpreadsheet, FileText, Inbox, Loader2, Printer, ShieldAlert } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { KpiCard, type Tone } from '@/components/shared/kpi-card';
import { StatusBadge, type StatusTone } from '@/components/shared/status-badge';
import { InfoTip } from '@/components/shared/info-tip';
import { useToast } from '@/hooks/use-toast';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { formatINR, formatINRCompact } from '@/lib/bill-tracking/money';
import { financialYearOptions, isHeldAsRetention } from '@/lib/bill-tracking/calculations';
import {
  CERTIFICATION_STATE_LABELS,
  PAYMENT_STATUS_LABELS,
  TRANSACTION_TYPE_LABELS,
  type BillPaymentStatus,
  type BillTransactionType,
  type BillWorkflowStatus,
  type CertificationState,
  type KnownWorkflowStatus,
} from '@/lib/bill-tracking/types';
import { exportWorkbook } from '@/lib/report-excel';
import { useBt, useStepLabel } from './bt-client';
import { DEFAULT_COMPANY_PROFILE, type CompanyProfile } from '@/lib/company-profile';
import { useCompanyProfile, useUiText } from '@/hooks/use-company-profile';
import { openPrintWindow } from '@/lib/open-print-window';
import { cn } from '@/lib/utils';

/* ── amounts ─────────────────────────────────────────────────────────────── */

/**
 * An amount. Compact (₹12.43 Cr) where space is tight, with the exact figure on hover; exact
 * (₹1,24,30,000) in tables and on the bill. Negative amounts keep their sign — a credit note is
 * shown as one. `whole` leaves the paise to the hover, for a register whose columns must all fit.
 */
export function Amount({ value, compact = false, whole = false, className, muted = false, signed = false }: { value: number | null | undefined; compact?: boolean; whole?: boolean; className?: string; muted?: boolean; signed?: boolean }) {
  if (value === null || value === undefined || Number.isNaN(value)) return <span className={cn('text-muted-foreground', className)}>—</span>;
  const text = compact ? formatINRCompact(value) : formatINR(whole ? Math.round(value) : value);
  return (
    <span title={formatINR(value, { paise: true })} className={cn('tabular-nums whitespace-nowrap', muted && value === 0 && 'text-muted-foreground', signed && value < 0 && 'text-rose-600', className)}>
      {text}
    </span>
  );
}

export const percentText = (value: number | null | undefined) => (value === null || value === undefined ? '—' : `${value.toFixed(1)}%`);

export const dateText = (key: string | undefined | null) => {
  if (!key) return '—';
  const [year, month, day] = key.slice(0, 10).split('-').map(Number);
  if (!year) return key;
  return new Date(year, month - 1, day).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** A date in a register with many columns: "26-Dec-26", the full date on hover. */
export function ShortDate({ value, className }: { value: string | undefined | null; className?: string }) {
  if (!value) return <span className="text-muted-foreground">—</span>;
  const [year, month, day] = value.slice(0, 10).split('-');
  const name = MONTHS[Number(month) - 1];
  return (
    <span title={dateText(value)} className={cn('whitespace-nowrap tabular-nums', className)}>
      {name ? `${day}-${name}-${year.slice(2)}` : value}
    </span>
  );
}

export const dateTimeText = (iso: string | undefined | null) =>
  iso ? new Date(iso).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';

/* ── badges ──────────────────────────────────────────────────────────────── */

const PAYMENT_TONES: Record<BillPaymentStatus, StatusTone> = {
  not_received: 'danger',
  partially_received: 'warning',
  received: 'success',
  over_received: 'info',
  adjusted: 'neutral',
  cancelled: 'neutral',
};

/** The payment status in words: *Held as retention* for a bill wholly held back (`isHeldAsRetention`). */
export const paymentStatusText = (bill: Parameters<typeof isHeldAsRetention>[0]): string => (isHeldAsRetention(bill) ? 'Held as retention' : PAYMENT_STATUS_LABELS[bill.paymentStatus]);

const SHORT_PAYMENT_LABELS: Record<BillPaymentStatus, string> = {
  not_received: 'Not received',
  partially_received: 'Part received',
  received: 'Received',
  over_received: 'Over received',
  adjusted: 'Adjusted',
  cancelled: 'Cancelled',
};
const SHORT_BADGE = 'px-1.5 text-[11px]';

export function PaymentStatusBadge({ status, overridden, heldAsRetention, short = false }: { status: BillPaymentStatus; overridden?: boolean; /** Nothing to collect and nothing received: the whole value is held as retention. */ heldAsRetention?: boolean; /** Smaller and worded shorter, for a register's column. */ short?: boolean }) {
  if (heldAsRetention) {
    return (
      <StatusBadge tone="info" dot className={short ? SHORT_BADGE : undefined} title="Held as retention. Nothing to collect and nothing received: the whole value is held back, and paid when the client releases it.">
        {short ? 'Held' : 'Held as retention'}
      </StatusBadge>
    );
  }
  return (
    <StatusBadge tone={PAYMENT_TONES[status]} dot className={short ? SHORT_BADGE : undefined} title={overridden ? 'Set by hand. The bill’s activity gives the reason.' : undefined}>
      {short ? SHORT_PAYMENT_LABELS[status] : PAYMENT_STATUS_LABELS[status]}
      {overridden ? ' *' : ''}
    </StatusBadge>
  );
}

/** In place of the outstanding or ageing of a bill the client has not been sent: nothing is owed on it yet. */
export function NotRaisedYet() {
  return (
    <span className="whitespace-nowrap text-xs text-muted-foreground" title="This bill has not been raised to the client, so nothing is owed on it yet.">
      Not raised yet
    </span>
  );
}

const WORKFLOW_TONES: Record<KnownWorkflowStatus, StatusTone> = {
  draft: 'neutral',
  submitted: 'info',
  under_verification: 'info',
  verified: 'progress',
  approved: 'success',
  raised: 'progress',
  certified: 'success',
  payment_followup: 'warning',
  reconciliation: 'info',
  closed: 'success',
  returned: 'danger',
};

const CERTIFICATION_TONES: Record<CertificationState, StatusTone> = {
  not_certified: 'neutral',
  matched: 'success',
  adjustment_pending: 'progress',
};

// What each state means, on hover. Only the invoice value (taxable + GST) is settled by a note; the
// certified deductions apply to the bill itself, so they never leave a bill pending.
const CERTIFICATION_TIPS: Record<CertificationState, string> = {
  not_certified: 'Not certified by the client yet — the bill is paid against its raised deductions until it is.',
  matched: 'The taxable and GST match the raised bill and its notes. The certified deductions apply to the bill directly — no note is needed for them.',
  adjustment_pending: 'The client certified a different taxable or GST — raise a credit / debit note against the bill for it. The certified deductions already apply.',
};

/** Awaiting certification / certified and matched / certified with a note still to raise for the taxable or GST. */
export function CertificationBadge({ state }: { state: CertificationState }) {
  return (
    <StatusBadge tone={CERTIFICATION_TONES[state]} dot title={CERTIFICATION_TIPS[state]}>
      {CERTIFICATION_STATE_LABELS[state]}
    </StatusBadge>
  );
}

/** A step's badge, named as configured; a step added in Settings → Workflow reads as in progress. */
export function WorkflowStatusBadge({ status }: { status: BillWorkflowStatus }) {
  const label = useStepLabel();
  return <StatusBadge tone={(WORKFLOW_TONES as Record<string, StatusTone>)[status] ?? 'info'}>{label(status)}</StatusBadge>;
}

const AGEING_TONES: StatusTone[] = ['success', 'info', 'warning', 'warning', 'danger', 'danger'];

export function AgeingBadge({ label, days, buckets, daysOnly = false }: { label: string; days?: number; buckets: { label: string }[]; /** "140 days" in the bucket's colour, for a register's column. */ daysOnly?: boolean }) {
  if (!label) return <span className="text-muted-foreground">—</span>;
  const index = Math.max(0, buckets.findIndex((bucket) => bucket.label === label));
  if (daysOnly && days !== undefined) {
    return (
      <StatusBadge tone={AGEING_TONES[Math.min(index, AGEING_TONES.length - 1)]} className={SHORT_BADGE} title={`${label} days`}>
        {days} day{days === 1 ? '' : 's'}
      </StatusBadge>
    );
  }
  return (
    <StatusBadge tone={AGEING_TONES[Math.min(index, AGEING_TONES.length - 1)]} title={days !== undefined ? `${days} days` : undefined}>
      {label}
      {days !== undefined ? <span className="ml-1 font-normal opacity-75">· {days}d</span> : null}
    </StatusBadge>
  );
}

export function TransactionTypeBadge({ type }: { type: BillTransactionType }) {
  if (type === 'invoice') return null;
  return <StatusBadge tone={type === 'credit_note' ? 'danger' : type === 'retention_bill' ? 'progress' : 'info'}>{TRANSACTION_TYPE_LABELS[type]}</StatusBadge>;
}

const TRANSACTION_WORDS: Partial<Record<BillTransactionType, { text: string; className: string }>> = {
  credit_note: { text: 'Credit note', className: 'text-rose-700' },
  debit_note: { text: 'Debit note', className: 'text-sky-700' },
  retention_bill: { text: 'Retention', className: 'text-violet-700' },
  advance: { text: 'PI', className: 'text-amber-700' },
  adjustment: { text: 'Adjustment', className: 'text-slate-600' },
};

/** What a row is, in a narrow column of its own: empty for an invoice, which most rows are. */
export function TransactionTypeText({ type }: { type: BillTransactionType }) {
  const words = TRANSACTION_WORDS[type];
  if (!words) return null;
  return (
    <span className={cn('whitespace-nowrap text-[11px] font-medium', words.className)} title={TRANSACTION_TYPE_LABELS[type]}>
      {words.text}
    </span>
  );
}

/** A finance term with its definition on hover. */
export function Term({ children, tip }: { children: React.ReactNode; tip: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="cursor-help underline decoration-dotted decoration-muted-foreground/50 underline-offset-4">{children}</span>
      </TooltipTrigger>
      <TooltipContent className="max-w-xs text-xs">{tip}</TooltipContent>
    </Tooltip>
  );
}

/** The (i) note, shared app-wide; re-exported so the module imports it from its kit. */
export { InfoTip };

/**
 * Long text kept to one line in a table cell — cut with "…" at `className`'s max width — with the
 * whole text in a popup on hover (or keyboard focus).
 */
export function TruncatedText({ text, className }: { text: string | null | undefined; className?: string }) {
  if (!text) return <span className="text-muted-foreground">—</span>;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span tabIndex={0} className={cn('block cursor-default truncate whitespace-nowrap outline-none focus-visible:rounded focus-visible:ring-2 focus-visible:ring-emerald-500/40', className)}>
          {text}
        </span>
      </TooltipTrigger>
      <TooltipContent className="max-w-sm break-words text-xs">{text}</TooltipContent>
    </Tooltip>
  );
}

/**
 * A bill number by its end: the running number is what tells two bills apart, and every number of a
 * series starts the same ("SEL/BILL/2026-27/000011" reads "…/000011"). The whole of it on hover.
 */
export function RunningNumber({ text, className }: { text: string | null | undefined; className?: string }) {
  if (!text) return <span className="text-muted-foreground">—</span>;
  const parts = text.split('/');
  const last = parts[parts.length - 1];
  const end = text.length <= 14 ? text : parts.length > 1 && last.length <= 14 ? `…/${last.length >= 3 ? last : parts.slice(-2).join('/')}` : `…${text.slice(-12)}`;
  return (
    <span title={text} className={cn('whitespace-nowrap', className)}>
      {end}
    </span>
  );
}

/* ── KPI ─────────────────────────────────────────────────────────────────── */

export function MoneyKpi({ label, value, hint, info, icon, tone = 'slate', href, compact = true }: { label: string; value: number | null | undefined; hint?: string; /** What the figure means, behind an (i). */ info?: React.ReactNode; icon?: React.ElementType; tone?: Tone; href?: string; compact?: boolean }) {
  return <KpiCard label={label} value={<Amount value={value} compact={compact} />} hint={hint} info={info} icon={icon} tone={tone} href={href} />;
}

export interface StatItem {
  label: React.ReactNode;
  value: React.ReactNode;
  hint?: React.ReactNode;
  /** Text colour of the value, e.g. `text-emerald-700`. */
  tone?: string;
  /** What the figure counts: the whole tile opens it. */
  href?: string;
  /** What the figure means, behind an (i) beside the label. */
  info?: React.ReactNode;
}

/**
 * A row of headline figures in one frame, split by hairlines — lighter than a row of KPI cards, for
 * the totals above a register or the amounts at the top of a bill.
 *
 * The figures size to their contents: each grows from a base width and a figure that will not fit
 * moves to the next row whole, never cut to "₹37,95,…". Every row fills the frame edge to edge at
 * any width, and the tiles' own borders draw the hairlines wherever the rows break. On a phone two
 * tiles share a row, so a long label goes onto a second line; it is never cut.
 *
 * `title` heads the strip. `grid` lays the tiles in even columns instead (its `grid-cols-*` classes),
 * for a strip whose number of figures is known.
 */
export function StatStrip({ items, className, title, grid }: { items: StatItem[]; className?: string; title?: React.ReactNode; grid?: string }) {
  return (
    // Real borders between the tiles, not a 1px gap over a grey background: at a zoom or display
    // scale other than 100% a 1px gap can round to nothing, leaving tiles with no line between them,
    // whereas a border is always drawn. Each tile draws its left and top edge; the -1px margins tuck
    // the outer ones under the card's own border, wherever the tiles wrap.
    <div className={cn('overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm', className)}>
      {title ? <h2 className="flex flex-wrap items-baseline gap-x-2 px-3.5 pb-2 pt-2.5 text-sm font-semibold text-slate-800">{title}</h2> : null}
      <dl className={cn('-ml-px -mt-px', grid ? cn('grid', grid) : 'flex flex-wrap')}>
      {items.map((item, index) => (
        <div key={index} className={cn('relative flex flex-col border-l border-t border-slate-200 bg-white px-3.5 py-3', grid ? 'min-w-0' : 'grow basis-32', item.href && 'transition-colors hover:bg-emerald-50')}>
          {/* The label centred over its tile; the figure (and its hint) to the right, as amounts sit
              in a table column, so the tiles' digits line up from one to the next. */}
          {/* Room for a label of two lines where it may wrap, so the figures still stand on one line. */}
          <dt className={cn('flex min-h-8 items-center justify-center gap-1 text-center text-[11px] font-medium uppercase leading-4 tracking-wide text-slate-500', !grid && 'sm:min-h-0 sm:whitespace-nowrap')}>
            {item.label}
            {/* Above the tile's link, so the (i) opens its note instead of the page. */}
            {item.info ? <InfoTip className="relative z-10">{item.info}</InfoTip> : null}
          </dt>
          <dd className={cn('mt-1 whitespace-nowrap text-right text-base font-semibold tabular-nums', item.tone ?? 'text-slate-900')}>
            {item.href ? (
              // The link is the figure; its ::after covers the tile, so a click anywhere on it counts.
              <Link href={item.href} className="after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-emerald-500">
                <span className="sr-only">{item.label}: </span>
                {item.value}
              </Link>
            ) : (
              item.value
            )}
          </dd>
          {item.hint ? <dd className="mt-0.5 whitespace-nowrap text-right text-[11px] text-slate-400">{item.hint}</dd> : null}
        </div>
      ))}
      </dl>
    </div>
  );
}

/* ── forms ───────────────────────────────────────────────────────────────── */

/**
 * One card of a form: a numbered (or icon) header strip with the title, a line of help and any
 * actions, then the fields. Every Bill Tracking form is built from these so they read alike.
 */
export function FormSection({
  step,
  icon: Icon,
  title,
  description,
  actions,
  children,
  className,
  bodyClassName,
  collapsible,
}: {
  step?: number;
  icon?: React.ElementType;
  title: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  bodyClassName?: string;
  /**
   * An optional section, folded until opened: the header toggles it, and while folded `summary`
   * says what is set inside — so nothing set there is hidden from view.
   */
  collapsible?: { open: boolean; onOpenChange: (open: boolean) => void; summary?: React.ReactNode };
}) {
  const folded = collapsible ? !collapsible.open : false;
  return (
    <section className={cn('min-w-0 rounded-xl border border-slate-200 bg-white shadow-sm', className)}>
      <header className={cn('flex flex-wrap items-start justify-between gap-x-3 gap-y-2 px-4 py-3', !folded && 'border-b border-slate-100')}>
        <div className="flex min-w-0 flex-1 basis-56 items-start gap-2.5">
          {step !== undefined ? (
            <span className="mt-px flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-emerald-600 text-xs font-semibold text-white" aria-hidden="true">
              {step}
            </span>
          ) : Icon ? (
            <span className="mt-px flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-emerald-50 text-emerald-700" aria-hidden="true">
              <Icon className="h-3.5 w-3.5" />
            </span>
          ) : null}
          <div className="min-w-0">
            {/* What the section is for opens from the (i), so the form reads as its fields. */}
            <h3 className="flex items-center gap-1.5 text-[15px] font-semibold leading-6 text-slate-900">
              {title}
              {description ? <InfoTip label={`About “${typeof title === 'string' ? title : 'this section'}”`}>{description}</InfoTip> : null}
            </h3>
          </div>
        </div>
        {actions || collapsible ? (
          <div className="flex flex-wrap items-center gap-2">
            {actions}
            {collapsible ? (
              <Button type="button" variant="outline" size="sm" className="gap-1.5" aria-expanded={collapsible.open} onClick={() => collapsible.onOpenChange(!collapsible.open)}>
                <ChevronDown className={cn('h-4 w-4 transition-transform', collapsible.open && 'rotate-180')} aria-hidden="true" />
                {collapsible.open ? 'Hide' : 'Add details'}
              </Button>
            ) : null}
          </div>
        ) : null}
        {folded && collapsible?.summary ? <div className="w-full pl-[2.125rem] text-xs text-slate-600">{collapsible.summary}</div> : null}
      </header>
      {folded ? null : <div className={cn('space-y-4 p-4', bodyClassName)}>{children}</div>}
    </section>
  );
}

/**
 * Field widths sized to what goes in them, for fields laid out in a `FIELD_ROW` (a wrapping row).
 * Full width on a phone; from `sm` each takes its own width, so a date is a date's width and a
 * project name gets room, instead of every field stretching to a third of the form.
 */
export const FIELD_WIDTHS = {
  /** Week, rate %, a short code. */
  short: 'w-full sm:w-32',
  /** A date, a switch with a word beside it. */
  date: 'w-full sm:w-44',
  /** An amount. */
  amount: 'w-full sm:w-52',
  /** A dropdown, an invoice or reference number. */
  medium: 'w-full sm:w-60',
  /** A project, client or registration name. */
  wide: 'w-full sm:w-80',
  /** Free text that takes the rest of the row. */
  grow: 'w-full sm:min-w-[16rem] sm:flex-1',
} as const;
export type FieldWidth = keyof typeof FIELD_WIDTHS;

/** The row fields with a `width` sit in: left to right, wrapping, tops aligned. */
export const FIELD_ROW = 'flex flex-wrap items-start gap-x-4 gap-y-4';

/**
 * A labelled field. A label written as "Project *" shows a red required marker instead of the
 * asterisk text. A hint in words opens from an (i) beside the label; a hint that is more than words
 * (a figure, a warning, a button) sits under the control. `width` sizes it inside a `FIELD_ROW`.
 */
export function FormField({ label, hint, info, htmlFor, children, className, width }: { label: React.ReactNode; hint?: React.ReactNode; /** A note behind an (i) beside the label, in place of a hint that stays open. */ info?: React.ReactNode; htmlFor?: string; children: React.ReactNode; className?: string; width?: FieldWidth }) {
  const required = typeof label === 'string' && label.endsWith(' *');
  // A note in words goes behind the (i) rather than sitting open under the field. A hint that is
  // more than words stays in view: the raised figure and its change, a validation message, a button
  // that corrects the value, a second input — things to see change or to act on.
  const note = info ?? (typeof hint === 'string' && hint ? hint : undefined);
  const shownHint = typeof hint === 'string' ? undefined : hint;
  return (
    <div className={cn('min-w-0 space-y-1.5', width && FIELD_WIDTHS[width], className)}>
      <div className="flex min-h-4 items-center gap-1">
        <Label htmlFor={htmlFor} className="flex min-h-4 items-center gap-0.5 text-xs font-medium leading-4 text-slate-700">
          {required ? (label as string).slice(0, -2) : label}
          {required ? (
            <span className="text-rose-600" aria-hidden="true">
              *
            </span>
          ) : null}
        </Label>
        {note ? <InfoTip>{note}</InfoTip> : null}
      </div>
      {children}
      {shownHint ? <div className="text-[11px] leading-snug text-slate-500">{shownHint}</div> : null}
    </div>
  );
}

/** An amount typed in rupees: the ₹ before it, the figure to the right in even-width digits. */
export function RupeeInput({ value, onChange, className, ...props }: { value: string; onChange: (value: string) => void; id?: string; required?: boolean; disabled?: boolean; className?: string; 'aria-label'?: string }) {
  return (
    <div className="relative">
      <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-slate-400" aria-hidden="true">
        ₹
      </span>
      <Input {...props} inputMode="decimal" className={cn('bg-white pl-7 text-right tabular-nums', className)} value={value} onChange={(event) => onChange(event.target.value)} />
    </div>
  );
}

const letPickerScroll = (event: React.SyntheticEvent<HTMLElement>) => {
  if (!event.currentTarget.contains(event.target as Node)) event.stopPropagation();
};

/**
 * Spread on the body of a dialog or drawer that holds searched pickers. An open dialog stops everything
 * outside it from scrolling, and a picker's list opens outside it: without this the list can be typed
 * into but not scrolled. Events from the dialog's own content are left alone.
 */
export const PICKERS_SCROLL = { onWheel: letPickerScroll, onTouchMove: letPickerScroll } as const;

/* ── tabs ────────────────────────────────────────────────────────────────── */

/** A tab strip that scrolls sideways on a phone rather than wrapping into rows. */
export const BT_TABS_LIST = 'flex h-auto w-full justify-start gap-1 overflow-x-auto rounded-xl border border-slate-200 bg-white p-1 shadow-sm';
// The active tab is painted by the app's sliding indicator (ui/tabs.tsx); an active background here
// would cover it and leave its light text on a light fill.
export const BT_TAB = 'shrink-0 gap-1.5';

export function TabCount({ value }: { value: number }) {
  return <span className="rounded-full bg-slate-100 px-1.5 text-[10px] font-semibold leading-4 text-slate-600">{value.toLocaleString('en-IN')}</span>;
}

/* ── states ──────────────────────────────────────────────────────────────── */

export function BtLoading({ label, className }: { label?: string; className?: string }) {
  const t = useUiText();
  return (
    <div className={cn('flex min-h-[30vh] items-center justify-center gap-2 text-sm text-muted-foreground', className)} role="status">
      <Loader2 className="h-5 w-5 animate-spin text-emerald-600" />
      {label ?? t('loading')}
    </div>
  );
}

export function BtError({ message, onRetry }: { message: string | null | undefined; onRetry?: () => void }) {
  if (!message) return null;
  return (
    <div role="alert" className="flex flex-wrap items-start gap-3 rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
      <p className="min-w-0 flex-1">{message}</p>
      {onRetry ? (
        <Button size="sm" variant="outline" onClick={onRetry}>
          Retry
        </Button>
      ) : null}
    </div>
  );
}

export function BtEmpty({ title, description, icon: Icon = Inbox, action }: { title: string; description?: string; icon?: React.ElementType; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-4 py-12 text-center">
      <Icon className="h-9 w-9 text-muted-foreground/60" />
      <p className="font-medium text-slate-700">{title}</p>
      {description ? <p className="max-w-md text-sm text-muted-foreground">{description}</p> : null}
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  );
}

export function BtAccessDenied({ what = 'this page' }: { what?: string }) {
  const t = useUiText();
  return (
    <div className="rounded-xl border border-slate-200 bg-white py-16 text-center shadow-sm">
      <ShieldAlert className="mx-auto h-12 w-12 text-destructive" />
      <p className="mt-3 font-semibold text-slate-800">{t('accessDenied', 'Access denied')}</p>
      <p className="mt-1 text-sm text-muted-foreground">You do not have permission to view {what}. Ask your administrator for the Bill Tracking permission.</p>
    </div>
  );
}

export function Notice({ tone = 'amber', title, children }: { tone?: 'amber' | 'rose' | 'blue' | 'emerald'; title?: string; children: React.ReactNode }) {
  const tones = {
    amber: 'border-amber-200 bg-amber-50 text-amber-900',
    rose: 'border-rose-200 bg-rose-50 text-rose-900',
    blue: 'border-sky-200 bg-sky-50 text-sky-900',
    emerald: 'border-emerald-200 bg-emerald-50 text-emerald-900',
  };
  return (
    <div className={cn('rounded-lg border p-3 text-sm', tones[tone])}>
      {title ? <p className="font-semibold">{title}</p> : null}
      <div className={title ? 'mt-1' : undefined}>{children}</div>
    </div>
  );
}

/* ── FY picker ───────────────────────────────────────────────────────────── */

export function FySelect({ value, onChange, allowAll = true, className }: { value: string; onChange: (value: string) => void; allowAll?: boolean; className?: string }) {
  const options = financialYearOptions();
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger className={cn('h-9 w-full gap-1.5 bg-white text-sm font-medium shadow-sm sm:w-auto sm:min-w-[8.5rem]', className)} aria-label="Financial year">
        <CalendarRange className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate text-left">
          <SelectValue placeholder="FY" />
        </span>
      </SelectTrigger>
      <SelectContent>
        {allowAll ? <SelectItem value="all">All years</SelectItem> : null}
        {options.map((fy) => (
          <SelectItem key={fy} value={fy}>
            FY {fy}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/* ── export ──────────────────────────────────────────────────────────────── */

export interface ExportColumn<T> {
  key: string;
  label: string;
  value: (row: T) => string | number | null | undefined;
  align?: 'left' | 'right';
  /** Amount columns are written as numbers to Excel and formatted ₹ in print. */
  money?: boolean;
}

export interface ExportSpec<T> {
  title: string;
  fileName: string;
  columns: ExportColumn<T>[];
  rows: T[];
  /** The filters in force, printed so the page still makes sense next year. */
  meta?: { label: string; value: string }[];
  totals?: Record<string, number | string>;
  generatedBy?: string;
}

const csvCell = (value: unknown) => {
  // Text that Excel would run as a formula (a remark typed as "=HYPERLINK(…)") is kept as text with a
  // leading apostrophe; numbers — negative amounts included — are written as they are.
  const raw = value === null || value === undefined ? '' : String(value);
  const text = typeof value === 'string' && /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

export function downloadCsv<T>(spec: ExportSpec<T>) {
  const lines = [spec.columns.map((column) => csvCell(column.label)).join(',')];
  for (const row of spec.rows) lines.push(spec.columns.map((column) => csvCell(column.value(row))).join(','));
  if (spec.totals) lines.push(spec.columns.map((column, index) => csvCell(index === 0 ? 'Total' : spec.totals?.[column.key] ?? '')).join(','));
  const blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `${spec.fileName}.csv`;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export async function downloadExcel<T>(spec: ExportSpec<T>) {
  const rows = spec.rows.map((row) => Object.fromEntries(spec.columns.map((column) => [column.key, column.value(row) ?? ''])));
  if (spec.totals) rows.push(Object.fromEntries(spec.columns.map((column, index) => [column.key, index === 0 ? 'Total' : spec.totals?.[column.key] ?? ''])));
  await exportWorkbook(`${spec.fileName}.xlsx`, [
    {
      name: spec.title.slice(0, 31).replace(/[\\/?*[\]:]/g, ' '),
      columns: spec.columns.map((column) => ({ header: column.label, key: column.key, width: Math.min(Math.max(column.label.length + 4, column.money ? 16 : 12), 48) })),
      rows,
    },
  ]);
}

/** Company-branded A4 print: title, filters, as-on date, generated on/by, page numbers, totals. */
export function printReport<T>(spec: ExportSpec<T>, company: CompanyProfile = DEFAULT_COMPANY_PROFILE): boolean {
  const fmt = (column: ExportColumn<T>, value: unknown) => (column.money && typeof value === 'number' ? formatINR(value) : value === null || value === undefined ? '' : String(value));
  return openPrintWindow({
    title: spec.title,
    subtitle: `${company.legalName} · Bill Tracking & Collection Management`,
    meta: spec.meta,
    columns: spec.columns.map((column) => ({ key: column.key, label: column.label, align: column.align ?? (column.money ? 'right' : 'left') })),
    rows: spec.rows.map((row) => Object.fromEntries(spec.columns.map((column) => [column.key, fmt(column, column.value(row))]))),
    totals: spec.totals ? Object.fromEntries(spec.columns.map((column) => [column.key, fmt(column, spec.totals?.[column.key])])) : undefined,
    generatedOn: new Date().toLocaleString('en-IN'),
    generatedBy: spec.generatedBy,
  });
}

/** The square button of a filter bar that has to stay on one line: the icon, its name on hover. */
export const ICON_BUTTON = 'relative h-9 w-9 shrink-0 bg-white p-0';

/** Export and print, for people with Reports · Export; nobody else sees the button. */
export function ExportMenu<T>({ spec, extra, disabled, loadAll, compact = false }: { spec: () => ExportSpec<T> | Promise<ExportSpec<T>>; extra?: { label: string; onSelect: () => void | Promise<void> }[]; disabled?: boolean; loadAll?: boolean; /** Just the icon, for a filter bar. */ compact?: boolean }) {
  const { can } = useBt();
  const { profile } = useCompanyProfile();
  const t = useUiText();
  const { toast } = useToast();
  // Loading every row can fail (a timeout, a lost connection): say so rather than do nothing.
  const failed = (error: unknown) => toast({ title: 'Export failed', description: error instanceof Error ? error.message : 'Try again.', variant: 'destructive' });
  const run = async (kind: 'excel' | 'csv' | 'print') => {
    try {
      const resolved = await spec();
      if (kind === 'excel') await downloadExcel(resolved);
      else if (kind === 'csv') downloadCsv(resolved);
      else if (!printReport(resolved, profile)) toast({ title: 'Nothing opened to print', description: 'Allow pop-ups for this site, then print again.', variant: 'destructive' });
    } catch (error) {
      failed(error);
    }
  };
  if (!can('Reports', 'Export')) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm" disabled={disabled} className={compact ? ICON_BUTTON : 'h-9 gap-1.5'} aria-label={compact ? t('export') : undefined} title={compact ? t('export') : undefined}>
          <Download className="h-4 w-4" />
          {compact ? null : t('export')}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        {loadAll ? <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">All rows matching the current filters</DropdownMenuLabel> : null}
        <DropdownMenuItem onSelect={() => void run('excel')}>
          <FileSpreadsheet className="mr-2 h-4 w-4" /> Excel (.xlsx)
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => void run('csv')}>
          <FileText className="mr-2 h-4 w-4" /> CSV
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => void run('print')}>
          <Printer className="mr-2 h-4 w-4" /> Print / PDF
        </DropdownMenuItem>
        {extra?.length ? <DropdownMenuSeparator /> : null}
        {extra?.map((item) => (
          <DropdownMenuItem key={item.label} onSelect={() => void Promise.resolve().then(item.onSelect).catch(failed)}>
            <FileSpreadsheet className="mr-2 h-4 w-4" /> {item.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** A link styled as a plain cell value — for drill-downs inside tables. */
export function DrillLink({ href, children, className }: { href: string; children: React.ReactNode; className?: string }) {
  return (
    <Link href={href} className={cn('font-medium text-emerald-700 hover:underline', className)}>
      {children}
    </Link>
  );
}

/** Builds a `?a=1&b=2` query from a filter object, skipping empty values. */
export function toQuery(values: Record<string, string | number | boolean | undefined | null | string[]>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined || value === null || value === '' || value === false) continue;
    if (Array.isArray(value)) {
      if (value.length) params.set(key, value.join(','));
    } else params.set(key, String(value === true ? '1' : value));
  }
  const text = params.toString();
  return text ? `?${text}` : '';
}
