'use client';

import type { FormEvent, ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { Lightbulb } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { InfoTip } from '@/components/shared/info-tip';
import { cn } from '@/lib/utils';
import { HrHeroArt } from './hr-hero';

/**
 * The HR module's dialog design (the user's "SEL Add Candidate" / "Schedule interview" designs, used by
 * every HR dialog): a banner header with the animated skyline, the body as tinted section cards with
 * an optional "at a glance" side column, and a footer pinned to the foot with a status message and the
 * actions. Stays light in dark mode (`keep-light`), like the HR banners.
 *
 * Usage:
 *   <HrThemedDialog open onOpenChange eyebrow title subtitle size="lg" aside={…} message={…} actions={…} onSubmit={…}>
 *     <HrDialogSections columns={2}>
 *       <HrDialogSection tone="violet" icon={User} title="Contact" wide>…fields…</HrDialogSection>
 *     </HrDialogSections>
 *   </HrThemedDialog>
 */

/** [tint, ink] pairs from the designs. */
export const HR_DIALOG_TONES = {
  violet: ['#eee7ff', '#6843b7'],
  blue: ['#e5f0ff', '#3167ae'],
  mint: ['#e0f5ed', '#14785e'],
  amber: ['#fff0da', '#9b641b'],
  rose: ['#fce6ef', '#a43d69'],
  aqua: ['#e1f5f7', '#207787'],
} as const satisfies Record<string, readonly [string, string]>;

export type HrDialogTone = keyof typeof HR_DIALOG_TONES;

/** Input / select-trigger classes matching the designs' fields. */
export const HR_DIALOG_FIELD = 'rounded-[9px] border-[#e0e2eb] bg-[#fafbfe] text-[#25263e]';

/** The primary button colour of the designs. */
export const HR_DIALOG_PRIMARY = 'bg-[#7545d6] text-white hover:bg-[#6538c4] disabled:opacity-45';

const SIZES = {
  /** Confirmations and one-question dialogs. */
  sm: 'max-w-[560px] sm:max-w-[560px]',
  /** Short forms. */
  md: 'max-w-[780px] sm:max-w-[780px]',
  /** Forms with a side column. */
  lg: 'max-w-[1040px] sm:max-w-[1040px]',
  /** Large forms (Add candidate, Schedule interview). */
  xl: 'max-w-[1250px] sm:max-w-[1250px]',
} as const;

export function HrThemedDialog({
  open,
  onOpenChange,
  eyebrow = 'PEOPLE & CULTURE',
  title,
  subtitle,
  size = 'md',
  aside,
  message,
  messageTone = 'muted',
  actions,
  onSubmit,
  preventClose = false,
  children,
  bodyClassName,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  eyebrow?: string;
  title: ReactNode;
  /** Becomes the dialog's accessible description. */
  subtitle?: ReactNode;
  size?: keyof typeof SIZES;
  /** The side column ("at a glance", hints) — from lg up beside the body, below it on smaller screens. */
  aside?: ReactNode;
  /** The footer's live line: what is still missing, or that it is ready. */
  message?: ReactNode;
  messageTone?: 'muted' | 'warn' | 'ok' | 'error';
  /** Footer buttons, right-aligned (Cancel first, primary last). */
  actions?: ReactNode;
  /** When given, the body is a form: Enter submits. */
  onSubmit?: () => void;
  /** Keep the dialog open (e.g. while saving). */
  preventClose?: boolean;
  children: ReactNode;
  bodyClassName?: string;
}) {
  const compact = size === 'sm';
  const handleOpenChange = (next: boolean) => {
    if (!next && preventClose) return;
    onOpenChange(next);
  };
  const body = (
    <>
      <header
        className={cn(
          'relative isolate shrink-0 overflow-hidden px-4 pb-4 pr-12 pt-4 sm:px-7 sm:pr-28',
          compact ? 'sm:pb-5 sm:pt-5' : 'sm:min-h-[132px] sm:pb-6 sm:pt-6 lg:min-h-[150px]',
        )}
        style={{ background: 'linear-gradient(105deg,#e9e0ff 25%,#f5dfee 70%,#ffe2b9)' }}
      >
        <HrHeroArt />
        {eyebrow && <p className="text-[10px] font-bold uppercase tracking-[2px] text-[#6843ac] sm:text-[11px]">{eyebrow}</p>}
        <DialogTitle
          className={cn(
            'mt-1 font-bold leading-tight text-[#25263e]',
            compact ? 'text-[20px] tracking-[-0.4px] sm:text-[24px]' : 'text-[22px] tracking-[-0.5px] sm:text-[30px] sm:tracking-[-1px]',
          )}
        >
          {title}
        </DialogTitle>
        {subtitle ? (
          <DialogDescription className="mt-1 text-[13px] text-[#59536e] sm:text-[14px]">{subtitle}</DialogDescription>
        ) : (
          <DialogDescription className="sr-only">{typeof title === 'string' ? title : 'Dialog'}</DialogDescription>
        )}
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div
          className={cn(
            'grid grid-cols-1 items-start gap-4 px-3 py-3 sm:px-6 sm:py-5',
            aside && !compact && 'lg:grid-cols-[minmax(0,1fr)_300px]',
            bodyClassName,
          )}
        >
          <div className="min-w-0 space-y-3.5">{children}</div>
          {aside && (
            <aside className={cn('grid min-w-0 grid-cols-1 gap-3.5 sm:grid-cols-2', !compact && 'lg:sticky lg:top-0 lg:grid-cols-1')}>{aside}</aside>
          )}
        </div>
      </div>

      {(message || actions) && (
        <footer className="flex shrink-0 flex-wrap items-center gap-2.5 border-t border-[#e7e5ef] bg-white/95 px-3 py-3 sm:flex-nowrap sm:px-6 sm:py-3.5">
          <p
            role="status"
            className={cn(
              'min-w-0 basis-full text-xs sm:mr-auto sm:basis-auto',
              messageTone === 'warn' ? 'text-[#98641e]' : messageTone === 'ok' ? 'text-[#14785e]' : messageTone === 'error' ? 'text-[#b42318]' : 'text-[#777c91]',
            )}
          >
            {message}
          </p>
          <div className="ml-auto flex flex-wrap items-center justify-end gap-2">{actions}</div>
        </footer>
      )}
    </>
  );

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent
        className={cn(
          'keep-light flex max-h-[calc(100dvh-1rem)] w-[calc(100vw-1rem)] flex-col gap-0 overflow-hidden rounded-[20px] border border-white bg-[#f8f8fc] p-0 text-[#25263e] shadow-[0_20px_70px_#28204425] sm:rounded-[24px]',
          SIZES[size],
        )}
        style={{ scrollbarGutter: 'auto' }}
      >
        {onSubmit ? (
          // noValidate: the app validates (field control, its own rules); the browser's number/email
          // checks would block a decimal CTC or an unusual address with a popup instead.
          <form
            noValidate
            className="flex min-h-0 flex-1 flex-col"
            onSubmit={(event: FormEvent) => {
              event.preventDefault();
              onSubmit();
            }}
          >
            {body}
          </form>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col">{body}</div>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** The grid of section cards; `columns={2}` puts cards side by side from md (a `wide` card spans both). */
export function HrDialogSections({ columns = 1, children }: { columns?: 1 | 2; children: ReactNode }) {
  return <div className={cn('grid grid-cols-1 gap-3.5', columns === 2 && 'md:grid-cols-2')}>{children}</div>;
}

/**
 * One section card: a tinted heading (icon tile, title, optional (i) tip) over its fields. Same props
 * as `HrFormSection` (icon, title, hidden, columns) so a form converts by renaming, plus `tone`, `wide`
 * and `step` (a "01 ·" prefix).
 */
export function HrDialogSection({
  tone = 'violet',
  icon: Icon,
  title,
  tip,
  step,
  wide = false,
  hidden = false,
  columns = 2,
  actions,
  children,
  className,
}: {
  tone?: HrDialogTone;
  icon?: LucideIcon;
  title: ReactNode;
  tip?: ReactNode;
  step?: string;
  /** Spans both columns of a two-column `HrDialogSections`. */
  wide?: boolean;
  hidden?: boolean;
  /** Field columns inside the card (from sm up). */
  columns?: 1 | 2 | 3;
  /** Small controls at the heading's right. */
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  if (hidden) return null;
  const [tint, ink] = HR_DIALOG_TONES[tone];
  return (
    <section
      className={cn('min-w-0 overflow-hidden rounded-[15px] border border-[#e7e5ef] bg-white shadow-[0_3px_10px_rgba(48,32,82,0.03)]', wide && 'md:col-span-2', className)}
    >
      <div className="flex items-center gap-2.5 px-4 py-3 font-bold" style={{ background: tint, color: ink }}>
        {Icon && (
          <span className="grid h-[30px] w-[30px] shrink-0 place-items-center rounded-[9px] bg-white/70">
            <Icon className="h-4 w-4" />
          </span>
        )}
        <span className="min-w-0 truncate text-sm">
          {step ? `${step} · ` : ''}
          {title}
        </span>
        {tip && <InfoTip label={typeof title === 'string' ? `About ${title}` : 'About this section'}>{tip}</InfoTip>}
        {actions && <span className="ml-auto flex items-center gap-1.5">{actions}</span>}
      </div>
      <div
        className={cn(
          'grid grid-cols-1 gap-3 p-4',
          columns === 2 && 'sm:grid-cols-2',
          columns === 3 && 'sm:grid-cols-2 lg:grid-cols-3',
        )}
      >
        {children}
      </div>
    </section>
  );
}

/** A side-column card. */
export function HrDialogAsideCard({ title, children, className }: { title?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn('min-w-0 rounded-[15px] border border-[#e7e5ef] bg-white p-4', className)}>
      {title && <h3 className="mb-2.5 text-[15px] font-bold text-[#25263e]">{title}</h3>}
      {children}
    </section>
  );
}

/** A label / value line in an "at a glance" card; "—" when empty. */
export function HrGlanceRow({ label, value }: { label: ReactNode; value?: ReactNode }) {
  const empty = value === undefined || value === null || value === '';
  return (
    <div className="flex justify-between gap-2.5 border-b border-[#eff0f5] py-2.5 text-xs last:border-0">
      <span className="text-[#777c91]">{label}</span>
      <strong className="min-w-0 break-words text-right font-semibold text-[#25263e]">{empty ? '—' : value}</strong>
    </div>
  );
}

/** A progress bar with its line, e.g. "3 of 6 sections started". */
export function HrDialogProgress({ value, max, label }: { value: number; max: number; label?: ReactNode }) {
  const percent = max ? Math.min(100, Math.round((value / max) * 100)) : 0;
  return (
    <div>
      {label && <small className="text-xs text-[#777c91]">{label}</small>}
      <div className="my-2 h-[7px] overflow-hidden rounded-full bg-[#eae6f5]" role="progressbar" aria-valuemin={0} aria-valuemax={max} aria-valuenow={value}>
        <div className="h-full rounded-full bg-[#7850d3] transition-all duration-300" style={{ width: `${percent}%` }} />
      </div>
    </div>
  );
}

/** The person card at the top of a side column: initials tile, name, a line under it. */
export function HrDialogProfile({ name, line, placeholder = 'New candidate' }: { name?: string; line?: ReactNode; placeholder?: string }) {
  const initials = (name || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map(word => word[0]?.toUpperCase() || '')
    .join('');
  return (
    <section className="min-w-0 rounded-[15px] border border-[#e7e5ef] p-5 text-center" style={{ background: 'linear-gradient(145deg,#f2edff,#fff)' }}>
      <div className="mx-auto mb-2.5 grid h-16 w-16 place-items-center rounded-[20px] bg-[#e4d7ff] text-2xl font-bold text-[#6843b7]" aria-hidden="true">
        {initials || '+'}
      </div>
      <h3 className="truncate text-[19px] font-bold text-[#25263e]">{name?.trim() || placeholder}</h3>
      {line && <p className="mt-0.5 truncate text-sm text-[#656980]">{line}</p>}
    </section>
  );
}

/** The amber "before you save" note. */
export function HrDialogHint({ title = 'Before saving', children }: { title?: ReactNode; children: ReactNode }) {
  return (
    <section className="min-w-0 rounded-[15px] border border-[#f4e3c8] bg-[#fff5e5] p-4 text-xs text-[#805b26]">
      <h3 className="mb-1.5 flex items-center gap-1.5 text-[14px] font-bold text-[#94601d]">
        <Lightbulb className="h-4 w-4" /> {title}
      </h3>
      <div className="leading-relaxed">{children}</div>
    </section>
  );
}

/** A choice card (radio-like) as in the designs: selected = lilac with a 2px purple border. */
export function hrChoiceCardClass(selected: boolean) {
  return cn(
    'min-w-0 rounded-xl border bg-white px-3 py-2.5 text-left transition-colors',
    selected ? 'border-2 border-[#8054d8] bg-[#f1ebff] px-[11px] py-[9px]' : 'border-[#e4e4ed] hover:border-[#b9a5ea]',
  );
}
