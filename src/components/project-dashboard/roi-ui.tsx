'use client';

/** The small pieces of the ROI pages and their settings: a choice of a few, and a setting on its line. */

import { useRef, type KeyboardEvent, type ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, Info } from 'lucide-react';

import { InfoTip } from '@/components/shared/info-tip';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/utils';

/** Something the person should know before reading on. */
export function Note({ tone = 'warning', children }: { tone?: 'warning' | 'plain'; children: ReactNode }) {
  const Icon = tone === 'warning' ? AlertTriangle : Info;
  return (
    <p role="status" className={cn('flex items-start gap-2 rounded-lg border px-3 py-2 text-sm', tone === 'warning' ? 'border-amber-200 bg-amber-50 text-amber-900' : 'border-slate-200 bg-white text-slate-700')}>
      <Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <span className="min-w-0">{children}</span>
    </p>
  );
}

const PHONE_COLUMNS: Record<number, string> = { 2: 'grid-cols-2', 3: 'grid-cols-3', 4: 'grid-cols-2' };

/** One of a few, side by side. On a phone it fills the line and its words wrap, so it is never wider than the screen. */
export function Segmented<T extends string>({ label, value, options, onChange, isInline = false }: { label: string; value: T; options: readonly (readonly [value: T, label: string])[]; onChange: (value: T) => void; /** Its own width on a phone too, for a short one beside something else. */ isInline?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  // The arrow keys move the choice, as in any group of radio buttons; Tab goes past the group.
  const onKeyDown = (event: KeyboardEvent) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const next = (options.findIndex(([option]) => option === value) + step + options.length) % options.length;
    onChange(options[next]![0]);
    box.current?.querySelectorAll('button')[next]?.focus();
  };
  return (
    <div ref={box} role="radiogroup" aria-label={label} onKeyDown={onKeyDown} className={cn('gap-0.5 rounded-lg bg-muted p-0.5', isInline ? 'inline-flex shrink-0' : cn('grid w-full sm:inline-flex sm:w-auto sm:shrink-0', PHONE_COLUMNS[options.length] ?? 'grid-cols-2'))}>
      {options.map(([option, text]) => (
        <button
          key={option} type="button" role="radio" aria-checked={option === value} tabIndex={option === value ? 0 : -1} onClick={() => onChange(option)}
          className={cn('min-h-9 rounded-md px-3 py-1.5 text-xs font-medium leading-tight focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-8 sm:whitespace-nowrap', option === value ? 'bg-card text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground')}
        >
          {text}
        </button>
      ))}
    </div>
  );
}

const FINDING = { danger: { icon: AlertTriangle, tone: 'text-rose-600' }, warning: { icon: AlertTriangle, tone: 'text-amber-600' }, success: { icon: CheckCircle2, tone: 'text-emerald-600' }, info: { icon: Info, tone: 'text-slate-500' } } as const;
/** What stands out, a line each, whole on a phone too. */
export function Findings({ title, info, findings }: { title: string; info: string; findings: readonly { key: string; tone: keyof typeof FINDING; title: string; detail: string }[] }) {
  return (
    <section aria-label={title} className="overflow-hidden rounded-2xl border border-border/60 bg-card shadow-sm">
      <h2 className="flex items-center gap-1.5 border-b border-border/60 px-4 py-2.5 text-sm font-semibold">
        {title}
        <InfoTip label={`About ${title}`}>{info}</InfoTip>
      </h2>
      <ul className="divide-y divide-border/60">
        {findings.map(({ key, tone, title: said, detail }) => {
          const { icon: Icon, tone: colour } = FINDING[tone];
          return (
            <li key={key} className="flex items-start gap-2.5 px-4 py-2 text-[13px] leading-snug">
              <Icon className={cn('mt-0.5 h-4 w-4 shrink-0', colour)} aria-hidden="true" />
              <p className="min-w-0"><span className="font-semibold">{said}.</span> <span className="text-muted-foreground">{detail}</span></p>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/* ── A setting ───────────────────────────────────────────────────────────────────────────────── */

/** Settings that belong together: a title, and a line for each. */
export function SettingCard({ title, tip, action, children }: { title: string; tip?: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section aria-label={title} className="min-w-0 rounded-xl border border-border bg-card shadow-sm">
      <header className="flex min-h-12 items-center justify-between gap-3 border-b border-border px-4 py-2.5">
        <h2 className="flex min-w-0 items-center gap-1.5 text-sm font-semibold">
          {title}
          {tip ? <InfoTip label={`About “${title}”`}>{tip}</InfoTip> : null}
        </h2>
        {action}
      </header>
      <div className="divide-y divide-border/70">{children}</div>
    </section>
  );
}

/** One setting: its name on the left and its control beside it; under it on a phone. */
export function SettingRow({ label, htmlFor, tip, children }: { label: string; htmlFor?: string; tip?: string; children: ReactNode }) {
  const Name = htmlFor ? 'label' : 'span';
  return (
    <div className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
      <span className="flex min-w-0 items-center gap-1.5 text-sm">
        <Name {...(htmlFor ? { htmlFor } : {})}>{label}</Name>
        {tip ? <InfoTip label={`About “${label}”`}>{tip}</InfoTip> : null}
      </span>
      {children}
    </div>
  );
}

/** An on or off setting: the switch stays beside its name on a phone too. */
export function SettingSwitch({ id, label, tip, checked, onChange }: { id: string; label: string; tip?: string; checked: boolean; onChange: (value: boolean) => void }) {
  return (
    <div className="flex min-h-12 items-center justify-between gap-4 px-4 py-3">
      <span className="flex min-w-0 items-center gap-1.5 text-sm">
        <label htmlFor={id}>{label}</label>
        {tip ? <InfoTip label={`About “${label}”`}>{tip}</InfoTip> : null}
      </span>
      <Switch id={id} checked={checked} onCheckedChange={onChange} />
    </div>
  );
}
