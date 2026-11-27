"use client";

/**
 * The day sheet's shared layout. Site daily entry (`site-entry-view.tsx`), Record progress
 * (`entry-view.tsx`) and the Log (`log-view.tsx`) read alike — the user built the site page from an
 * HTML mock-up (2026-11-26), then asked for Record progress to take the same layout (2026-11-27:
 * "take this layout and make it in [Record progress]"), then the Log ("make this layout same"):
 *
 *  - a compact command header — back, the project and the day's standing, scope pills, a day
 *    stepper, the schedule's badges — with the last 14 days under it (`DprCommandHeader`,
 *    `DprScopePills`, `DprDateStepper`, `DprDayHeader`, `DprDayStrip`, `DPR_SHEET_DAY_DOT`);
 *  - four figures (`DprKpiCard`);
 *  - the work card, its filter and actions in the header (`DprWorkCard`, `DprRowFilter`,
 *    `DprFoldAllButton`), the table's BOQ tag and the tinted day column (`DPR_TABLE_HEAD`…);
 *  - three compact cards: manpower, plant & equipment, weather & site diary;
 *  - a slim status bar pinned to the bottom (`DprStatusBar`).
 *
 * Change the look here, once. Also the configured-list pick and the weather icons both screens use.
 * Props only: each screen keeps its own state as typed text and takes the edits back.
 */

import type { MouseEvent, ReactNode } from "react";
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Cloud,
  CloudRain,
  Search,
  Sun,
  ThermometerSun,
  X,
  type LucideIcon,
} from "lucide-react";
import { DPR_SCOPES, parseIsoDate, type DprScope } from "@/lib/project-management-dpr";
import { dprShortDate } from "@/lib/project-management-dpr-plan";
import { formatDisplayDate, formatQtyAt } from "@/components/project-management/dpr/dpr-shell";
import type { DprGradient } from "@/components/project-management/dpr/reports-parts";
import { InfoTip } from "@/components/shared/info-tip";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";

/* ── Weather and configured lists ───────────────────────────────────────────────────────────── */

/** A weather option's icon and colours, by what it is called; a generic cloud otherwise. */
export const dprWeatherLook = (option: string): { icon: LucideIcon; colours: DprGradient } => {
  if (/clear|sun|fair|bright/i.test(option)) return { icon: Sun, colours: ["#fcd34d", "#d97706"] };
  if (/rain|drizzle|shower|storm|thunder/i.test(option)) return { icon: CloudRain, colours: ["#93c5fd", "#2563eb"] };
  if (/hot|heat/i.test(option)) return { icon: ThermometerSun, colours: ["#fdba74", "#ea580c"] };
  if (/cloud|overcast/i.test(option)) return { icon: Cloud, colours: ["#cbd5e1", "#64748b"] };
  return { icon: Cloud, colours: ["#7dd3fc", "#0284c7"] };
};

/**
 * A dropdown over one of the project's configured lists (Daily Progress › Settings › Lists).
 *
 * A value already on a filed sheet stays selectable even after it leaves the list, so an old
 * sheet still reads as it was filed. A project that emptied the list types the value instead.
 */
export function DprConfiguredListPick({
  value,
  options,
  onChange,
  disabled,
  placeholder,
  ariaLabel,
  fallbackListId,
  className = "h-8",
}: {
  value: string;
  options: readonly string[];
  onChange: (next: string) => void;
  disabled: boolean;
  placeholder: string;
  ariaLabel: string;
  /** A <datalist> of earlier values, suggested while the configured list is still empty. */
  fallbackListId?: string;
  /** The box's height (and anything else) — a table row's h-8 unless a card row wants more. */
  className?: string;
}) {
  const choices = value && !options.includes(value) ? [value, ...options] : [...options];
  if (options.length === 0) {
    return (
      <Input
        className={cn("w-full min-w-0", className)}
        list={fallbackListId}
        placeholder={placeholder}
        aria-label={ariaLabel}
        disabled={disabled}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    );
  }
  return (
    // "" keeps the Select controlled and shows the placeholder (Radix 2.x).
    <Select value={value} disabled={disabled} onValueChange={onChange}>
      <SelectTrigger className={cn("w-full min-w-0 text-left", className)} aria-label={ariaLabel}>
        <span className="min-w-0 flex-1 truncate">
          <SelectValue placeholder={placeholder} />
        </span>
      </SelectTrigger>
      <SelectContent>
        {choices.map((option) => (
          <SelectItem key={option} value={option}>
            {option}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/* ── Small helpers ──────────────────────────────────────────────────────────────────────────── */

export const DPR_WEEKDAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

/** "Thu, 26 Nov". */
export const dprWeekdayDate = (iso: string): string => {
  const parsed = parseIsoDate(iso);
  return parsed ? `${DPR_WEEKDAY_SHORT[parsed.getDay()]}, ${dprShortDate(iso)}` : iso;
};

/** A typed figure as a number; blank or not a number reads as 0. */
const typedNumber = (text: string | undefined): number => {
  const value = Number(String(text ?? "").replace(/,/g, "").trim());
  return Number.isFinite(value) ? value : 0;
};

/** A headcount as typed, when it is a whole number above zero; else null. */
export const dprWholeHeadcount = (text: string): number | null => {
  const value = Number(String(text ?? "").trim());
  return String(text ?? "").trim() !== "" && Number.isInteger(value) && value > 0 ? value : null;
};

/**
 * True for a click on a row itself — the same test Bill Tracking's and Daily Requisition's tables
 * use. React bubbles clicks from portals through the row, so only clicks inside its own DOM count;
 * never ones on its controls (an arrow, ✕, a link, a box), nor a drag that selected text.
 */
export function dprIsRowOwnClick(event: MouseEvent<HTMLElement>): boolean {
  const target = event.target as HTMLElement;
  if (!event.currentTarget.contains(target)) return false;
  if (target.closest('a, button, input, label, select, textarea, [role="checkbox"], [role="menuitem"]')) return false;
  return !window.getSelection()?.toString();
}

/* ── The command header and the last 14 days ────────────────────────────────────────────────── */

/** The header's pill: where the day stands. */
export interface DprDayPill {
  text: string;
  className: string;
  title?: string;
}

/**
 * The compact command header's frame: back, the project and its standing, the title on the left;
 * the page's controls in the middle; badges and actions on the right — and whatever sits under it
 * (the last 14 days). Sticky under the app's bar from lg up; on a phone it scrolls away.
 */
export function DprCommandHeader({
  onBack,
  backLabel,
  projectName,
  pill,
  title,
  controls,
  badges,
  children,
}: {
  onBack?: () => void;
  backLabel?: string;
  projectName: string;
  pill?: DprDayPill | null;
  title: string;
  /** Scope pills, a day stepper… */
  controls?: ReactNode;
  /** The right side: badges and the page's own links or actions. */
  badges?: ReactNode;
  /** Under the header's row: the last 14 days. */
  children?: ReactNode;
}) {
  return (
    <header className="z-20 overflow-hidden rounded-xl border border-border/60 bg-card shadow-sm lg:sticky lg:top-[calc(var(--app-header-offset,4rem)+0.5rem)]">
      <div className="flex flex-wrap items-center justify-between gap-3 px-3 py-2.5 sm:px-4">
        <div className="flex min-w-0 items-center gap-3">
          {onBack ? (
            <>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 shrink-0 rounded-lg px-2.5 text-xs font-medium"
                onClick={onBack}
              >
                <ArrowLeft className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                {backLabel}
              </Button>
              <span className="hidden h-5 w-px bg-border sm:block" aria-hidden="true" />
            </>
          ) : null}
          <div className="min-w-0">
            <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
              <span className="truncate text-[11px] font-semibold uppercase tracking-wider text-indigo-600">
                {projectName}
              </span>
              {pill ? (
                <span
                  className={cn("whitespace-nowrap rounded-full px-2 py-0.5 text-[10px] font-semibold", pill.className)}
                  title={pill.title}
                >
                  {pill.text}
                </span>
              ) : null}
            </div>
            <h1 className="text-sm font-bold">{title}</h1>
          </div>
        </div>
        {controls ? <div className="flex flex-wrap items-center gap-2">{controls}</div> : null}
        {badges ? <div className="flex flex-wrap items-center gap-2">{badges}</div> : null}
      </div>
      {children}
    </header>
  );
}

/** Scope pills, one pressed. A list or a log may lead with "All". */
export function DprScopePills<S extends string>({
  value,
  options,
  onChange,
  labelOf = (option) => option,
}: {
  value: S;
  options: readonly S[];
  onChange: (next: S) => void;
  labelOf?: (option: S) => string;
}) {
  return (
    <div className="inline-flex rounded-lg border border-border/60 bg-muted p-0.5 text-xs font-medium" role="group" aria-label="Scope">
      {options.map((option) => (
        <button
          key={option}
          type="button"
          aria-pressed={option === value}
          onClick={() => onChange(option)}
          className={cn(
            "whitespace-nowrap rounded-md px-3 py-1 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            option === value ? "bg-card font-semibold text-indigo-700 shadow-sm" : "text-muted-foreground hover:text-foreground",
          )}
        >
          {labelOf(option)}
        </button>
      ))}
    </div>
  );
}

/** ‹ a date box ›, and a quick way back to the day that matters ("Today", "Latest") while another is open. */
export function DprDateStepper({
  date,
  onDate,
  max,
  dateId,
  previous,
  next,
  previousLabel = "Previous day",
  nextLabel = "Next day",
  jump,
}: {
  date: string;
  onDate: (next: string) => void;
  /** The latest day the date box offers. */
  max: string;
  dateId: string;
  /** The day the ‹ arrow opens, or null to leave it off. */
  previous: string | null;
  /** The day the › arrow opens, or null to leave it off. */
  next: string | null;
  previousLabel?: string;
  nextLabel?: string;
  jump?: { label: string; date: string; title?: string } | null;
}) {
  return (
    <>
      <div className="inline-flex items-center rounded-lg border border-border/60 bg-card text-xs">
        <button
          type="button"
          className="rounded-l-lg px-2.5 py-1.5 text-muted-foreground hover:bg-muted/50 disabled:opacity-40"
          aria-label={previousLabel}
          title={previous ? `${previousLabel}: ${formatDisplayDate(previous)}` : previousLabel}
          disabled={!previous}
          onClick={() => previous && onDate(previous)}
        >
          <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
        <input
          id={dateId}
          type="date"
          aria-label="Day"
          className="h-7 border-x border-border/60 bg-transparent px-2 font-semibold tabular-nums outline-none"
          value={date}
          max={max}
          onChange={(event) => onDate(event.target.value)}
        />
        <button
          type="button"
          className="rounded-r-lg px-2.5 py-1.5 text-muted-foreground hover:bg-muted/50 disabled:opacity-40"
          aria-label={nextLabel}
          title={next ? `${nextLabel}: ${formatDisplayDate(next)}` : nextLabel}
          disabled={!next}
          onClick={() => next && onDate(next)}
        >
          <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>
      {jump && jump.date !== date ? (
        <button
          type="button"
          className="rounded text-xs font-semibold text-indigo-700 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          title={jump.title}
          onClick={() => onDate(jump.date)}
        >
          {jump.label}
        </button>
      ) : null}
    </>
  );
}

/** The header of a day's sheet: the frame, with scope pills and a day stepper as its controls. */
export function DprDayHeader({
  onBack,
  backLabel,
  projectName,
  pill,
  title,
  scope,
  onScope,
  date,
  onDate,
  max,
  dateId,
  previous,
  next,
  previousLabel,
  nextLabel,
  jump,
  badges,
  children,
}: {
  onBack?: () => void;
  backLabel?: string;
  projectName: string;
  pill: DprDayPill;
  title: string;
  scope: DprScope;
  onScope: (next: DprScope) => void;
  date: string;
  onDate: (next: string) => void;
  /** The latest day the date box offers. */
  max: string;
  dateId: string;
  /** The day the ‹ arrow opens, or null to leave it off. */
  previous: string | null;
  /** The day the › arrow opens, or null to leave it off. */
  next: string | null;
  previousLabel?: string;
  nextLabel?: string;
  /** A quick way to the day that matters ("Today", "Latest"), shown while another day is open. */
  jump?: { label: string; date: string; title?: string } | null;
  /** Right of the stepper: the schedule's badges and the page's own link. */
  badges?: ReactNode;
  /** Under the header's row: the last 14 days. */
  children?: ReactNode;
}) {
  return (
    <DprCommandHeader
      onBack={onBack}
      backLabel={backLabel}
      projectName={projectName}
      pill={pill}
      title={title}
      controls={
        <>
          <DprScopePills value={scope} options={DPR_SCOPES} onChange={onScope} />
          <DprDateStepper
            date={date}
            onDate={onDate}
            max={max}
            dateId={dateId}
            previous={previous}
            next={next}
            previousLabel={previousLabel}
            nextLabel={nextLabel}
            jump={jump}
          />
        </>
      }
      badges={badges}
    >
      {children}
    </DprCommandHeader>
  );
}

/** A badge in the header: the schedule, the days a sheet covers, whether the day is a recording day. */
export function DprHeaderBadge({
  tone = "sky",
  title,
  children,
}: {
  tone?: "sky" | "slate" | "amber" | "emerald";
  title?: string;
  children: ReactNode;
}) {
  const tones = {
    sky: "border-sky-200 bg-sky-50 text-sky-800",
    slate: "border-slate-200 bg-slate-50 text-slate-700",
    amber: "border-amber-200 bg-amber-50 text-amber-800",
    emerald: "border-emerald-200 bg-emerald-50 text-emerald-800",
  } as const;
  return (
    <span
      className={cn("inline-flex items-center gap-1 whitespace-nowrap rounded-md border px-2.5 py-1 text-[11px] font-medium", tones[tone])}
      title={title}
    >
      {children}
    </span>
  );
}

/**
 * A day's DPR sheet on a strip: submitted, a draft, none on a recording day (missing), another
 * working day with none expected, or a day off. Record progress and the Log draw them alike.
 */
export type DprSheetDayState = "submitted" | "draft" | "missing" | "notDue" | "off";

export const DPR_SHEET_DAY_DOT: Record<DprSheetDayState, string> = {
  submitted: "bg-emerald-500",
  draft: "bg-amber-400",
  missing: "bg-rose-400",
  notDue: "border border-slate-300 bg-transparent",
  off: "bg-slate-300",
};

/** One day on the strip: its date, its dot's colour, and its standing in words. */
export interface DprStripDay {
  day: string;
  dot: string;
  statusText: string;
}

/** The last 14 days at a glance: each day's dot says where it stands; select one to open it. */
export function DprDayStrip({
  days,
  selected,
  onSelect,
  legend,
}: {
  days: readonly DprStripDay[];
  selected: string;
  onSelect: (day: string) => void;
  legend: ReadonlyArray<{ dot: string; label: string }>;
}) {
  return (
    <div className="border-t border-border/60 bg-muted/30 px-3 py-1.5 sm:px-4">
      <div className="flex min-w-0 items-center gap-2 overflow-x-auto">
        <span className="shrink-0 text-[11px] font-semibold text-muted-foreground">Last 14 days:</span>
        <div className="flex items-center gap-1">
          {days.map(({ day, dot, statusText }) => {
            const parsed = parseIsoDate(day);
            const isSelected = day === selected;
            return (
              <button
                key={day}
                type="button"
                aria-pressed={isSelected}
                aria-label={`${formatDisplayDate(day)}: ${statusText}`}
                title={`${formatDisplayDate(day)} · ${statusText}`}
                onClick={() => onSelect(day)}
                className={cn(
                  "flex min-w-[44px] shrink-0 flex-col items-center rounded-lg border px-2 py-1 text-[10px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  isSelected
                    ? "keep-light border-indigo-600 bg-indigo-600 font-bold text-white shadow-sm"
                    : "border-border/60 bg-card hover:border-foreground/30",
                )}
              >
                <span className="uppercase opacity-75">{parsed ? DPR_WEEKDAY_SHORT[parsed.getDay()] : ""}</span>
                <span className="text-xs font-bold tabular-nums">{parsed ? parsed.getDate() : ""}</span>
                <span className={cn("mt-0.5 h-1.5 w-1.5 rounded-full", isSelected ? "bg-white" : dot)} aria-hidden="true" />
              </button>
            );
          })}
        </div>
        <div className="ml-auto hidden shrink-0 items-center gap-3 pl-2 text-[11px] text-muted-foreground md:flex">
          {legend.map(({ dot, label }) => (
            <span key={label} className="flex items-center gap-1">
              <i className={cn("h-2 w-2 rounded-full", dot)} aria-hidden="true" />
              {label}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

/* ── The figures, the work card, the status bar ─────────────────────────────────────────────── */

/** One of the four figures over the day. */
export function DprKpiCard({
  label,
  value,
  detail,
  valueClassName,
  info,
  children,
}: {
  label: string;
  value: string;
  detail?: string;
  valueClassName?: string;
  info?: string;
  children?: ReactNode;
}) {
  return (
    <div className="min-w-0 rounded-xl border border-border/60 bg-card p-3 shadow-sm">
      <div className="flex min-w-0 items-center gap-1">
        <span className="truncate text-[11px] font-medium text-muted-foreground" title={label}>
          {label}
        </span>
        {info ? <InfoTip label={`About ${label.toLowerCase()}`}>{info}</InfoTip> : null}
      </div>
      <div className={cn("mt-0.5 truncate text-lg font-bold tabular-nums", valueClassName)}>{value}</div>
      {detail ? (
        <div className="truncate text-[11px] text-muted-foreground" title={detail}>
          {detail}
        </div>
      ) : null}
      {children}
    </div>
  );
}

/** A thin bar under a figure: how much of it is done (0–100). */
export function DprKpiBar({ pct }: { pct: number }) {
  return (
    <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-muted">
      <div className="h-full rounded-full bg-emerald-500" style={{ width: `${Math.max(0, Math.min(100, pct))}%` }} />
    </div>
  );
}

/** The work card: its title with help and a line under it, the filter and actions on the right. */
export function DprWorkCard({
  title,
  info,
  subtitle,
  toolbar,
  children,
}: {
  title: string;
  info: ReactNode;
  subtitle?: ReactNode;
  toolbar?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="min-w-0 overflow-hidden rounded-xl border border-border/60 bg-card shadow-sm">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 border-b border-border/60 bg-muted/30 px-4 py-2.5">
        <div className="min-w-0">
          <div className="flex min-w-0 items-center gap-1.5">
            <h2 className="truncate text-sm font-bold">{title}</h2>
            {info}
          </div>
          {subtitle ? <p className="text-xs text-muted-foreground">{subtitle}</p> : null}
        </div>
        {toolbar ? <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">{toolbar}</div> : null}
      </div>
      {children}
    </section>
  );
}

/** The work card's filter box. */
export function DprRowFilter({
  value,
  onChange,
  ariaLabel,
  placeholder,
}: {
  value: string;
  onChange: (next: string) => void;
  ariaLabel: string;
  placeholder: string;
}) {
  return (
    <div className="relative w-full sm:w-48">
      <Search
        className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
        aria-hidden="true"
      />
      <Input
        aria-label={ariaLabel}
        placeholder={placeholder}
        className="h-8 rounded-lg pl-7 text-xs"
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  );
}

/** Expand all / Collapse all, over every row that folds. */
export function DprFoldAllButton({
  anyFolded,
  onClick,
  noun = "item",
}: {
  anyFolded: boolean;
  onClick: () => void;
  /** What folds: "item", "BOQ line". */
  noun?: string;
}) {
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="h-8 rounded-lg px-2.5 text-xs font-semibold"
      onClick={onClick}
      title={anyFolded ? `Open every ${noun}'s sub-items` : `Fold every ${noun} down to its own row`}
    >
      {anyFolded ? (
        <ChevronsUpDown className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
      ) : (
        <ChevronsDownUp className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
      )}
      {anyFolded ? "Expand all" : "Collapse all"}
    </Button>
  );
}

/** The work table's header cells, and its day column — tinted, as the mock-up marks it. */
export const DPR_TABLE_HEAD = "text-[11px] uppercase tracking-wider";
export const DPR_TODAY_HEAD = "bg-indigo-50/60 text-indigo-900";
export const DPR_TODAY_CELL = "bg-indigo-50/40";

/** The tag on a BOQ line's own row. */
export function DprBoqTag() {
  return <span className="shrink-0 rounded bg-indigo-100 px-1.5 py-0.5 text-[10px] font-bold text-indigo-800">BOQ</span>;
}

/** The day's standing and its actions, pinned to the bottom. The phone tab bar steps aside for it. */
export function DprStatusBar({
  status,
  dirty,
  children,
}: {
  status: ReactNode;
  /** Changes typed and not saved yet. */
  dirty: boolean;
  children?: ReactNode;
}) {
  return (
    <div
      data-floating-nav="hide"
      className="sticky bottom-3 z-10 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border/60 bg-card/95 px-4 py-2.5 shadow-lg backdrop-blur"
    >
      <div className="min-w-0 flex-1 basis-[16rem] text-xs text-muted-foreground">
        <span className="font-semibold text-foreground">Status:</span> {status}
        {dirty ? (
          <span className="ml-1.5 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
            Unsaved changes
          </span>
        ) : null}
      </div>
      {children ? <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">{children}</div> : null}
    </div>
  );
}

/* ── The compact cards: manpower, plant & equipment, weather & site diary ───────────────────── */

/** A compact card: a small title with its help, a line under it, its actions on the right. */
export function DprCompactCard({
  title,
  subtitle,
  info,
  action,
  children,
}: {
  title: string;
  subtitle?: string;
  info: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="min-w-0 rounded-xl border border-border/60 bg-card p-3.5 shadow-sm">
      <div className="mb-2.5 flex min-w-0 flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex min-w-0 items-center gap-1">
            <h3 className="truncate text-xs font-bold">{title}</h3>
            <InfoTip label={`About ${title.toLowerCase()}`}>{info}</InfoTip>
          </div>
          {subtitle ? <p className="truncate text-[11px] text-muted-foreground">{subtitle}</p> : null}
        </div>
        {action ? <div className="flex flex-wrap items-center gap-1.5">{action}</div> : null}
      </div>
      {children}
    </section>
  );
}

export const DPR_SMALL_BUTTON =
  "rounded-md border border-border/60 bg-muted/40 px-2.5 py-1 text-[11px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/** ✕ on a row: takes the row off. */
export function DprRowRemoveButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      className="shrink-0 rounded p-1 text-muted-foreground hover:text-rose-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <X className="h-3.5 w-3.5" aria-hidden="true" />
    </button>
  );
}

/** "Same as 25 Nov": the last day's rows, copied as new ones to adjust. */
export function DprCopyButton({ copyFrom }: { copyFrom: { date: string; onCopy: () => void } }) {
  return (
    <button
      type="button"
      onClick={copyFrom.onCopy}
      className={cn(DPR_SMALL_BUTTON, "text-muted-foreground hover:text-foreground")}
      title={`Copy what was entered on ${formatDisplayDate(copyFrom.date)}`}
    >
      Same as {dprShortDate(copyFrom.date)}
    </button>
  );
}

/** One manpower row as typed: a trade and its headcount (text, so an empty box stays empty). */
export interface DprCrewRowState {
  id: string;
  trade: string;
  count: string;
}

/** Who was on site, by trade: a trade from the configured list and its headcount per row. */
export function DprCompactManpowerCard({
  rows,
  editable,
  trades,
  onEdit,
  onAdd,
  onRemove,
  copyFrom = null,
  title = "Manpower on site",
  subtitle = (total) => (total > 0 ? `Headcount by trade · ${total} on site` : "Headcount by trade"),
  info,
  emptyText,
}: {
  rows: readonly DprCrewRowState[];
  editable: boolean;
  trades: readonly string[];
  onEdit: (id: string, patch: Partial<DprCrewRowState>) => void;
  onAdd: () => void;
  onRemove: (id: string) => void;
  copyFrom?: { date: string; onCopy: () => void } | null;
  title?: string;
  /** The line under the title, given the total. */
  subtitle?: (total: number) => string;
  info: string;
  /** With no rows: what to do (editable), or that none was entered (read only). */
  emptyText: { editable: string; readOnly: string };
}) {
  const total = rows.reduce((sum, row) => sum + (dprWholeHeadcount(row.count) ?? 0), 0);
  return (
    <DprCompactCard
      title={title}
      subtitle={subtitle(total)}
      info={info}
      action={
        editable ? (
          <>
            {copyFrom ? <DprCopyButton copyFrom={copyFrom} /> : null}
            <button type="button" onClick={onAdd} className={cn(DPR_SMALL_BUTTON, "text-indigo-700 hover:bg-indigo-50")}>
              + Add trade
            </button>
          </>
        ) : null
      }
    >
      <fieldset disabled={!editable} className="min-w-0 space-y-1.5 text-xs">
        {rows.length === 0 ? (
          <p className="rounded-lg border border-dashed border-border/80 px-2.5 py-3 text-center text-[11px] text-muted-foreground">
            {editable ? emptyText.editable : emptyText.readOnly}
          </p>
        ) : (
          rows.map((row, index) => (
            <div key={row.id} className="flex min-w-0 items-center gap-1.5 rounded-lg border border-border/40 bg-muted/30 px-2 py-1.5">
              <div className="min-w-0 flex-1">
                <DprConfiguredListPick
                  className="h-7 bg-card text-xs font-medium"
                  value={row.trade}
                  options={trades}
                  disabled={!editable}
                  placeholder="Choose a trade"
                  ariaLabel={`Trade, row ${index + 1}`}
                  onChange={(trade) => onEdit(row.id, { trade })}
                />
              </div>
              <Input
                inputMode="numeric"
                aria-label={`Headcount, row ${index + 1}`}
                placeholder="0"
                className="h-7 w-16 shrink-0 rounded-md bg-card px-2 text-right text-xs font-semibold tabular-nums"
                value={row.count}
                onChange={(event) => onEdit(row.id, { count: event.target.value })}
              />
              {editable ? <DprRowRemoveButton label={`Remove trade, row ${index + 1}`} onClick={() => onRemove(row.id)} /> : null}
            </div>
          ))
        )}
        {rows.length > 0 ? (
          <div className="flex items-center justify-between px-2 pt-0.5 text-[11px] font-semibold text-muted-foreground">
            <span>Total</span>
            <span className="tabular-nums text-foreground">{total}</span>
          </div>
        ) : null}
      </fieldset>
    </DprCompactCard>
  );
}

/** One plant row as typed: a blank number deployed counts as one. */
export interface DprPlantRowState {
  id: string;
  name: string;
  deployed: string;
  runningHours: string;
  idleHours: string;
}

/** Plant on site: a machine from the configured list, units deployed, running and idle hours per row. */
export function DprCompactPlantCard({
  rows,
  editable,
  equipmentTypes,
  onEdit,
  onAdd,
  onRemove,
  copyFrom = null,
  info,
  emptyText,
}: {
  rows: readonly DprPlantRowState[];
  editable: boolean;
  equipmentTypes: readonly string[];
  onEdit: (id: string, patch: Partial<DprPlantRowState>) => void;
  onAdd: () => void;
  onRemove: (id: string) => void;
  copyFrom?: { date: string; onCopy: () => void } | null;
  info: string;
  emptyText: { editable: string; readOnly: string };
}) {
  const running = rows.reduce((sum, row) => sum + Math.max(0, typedNumber(row.runningHours)), 0);
  const named = rows.filter((row) => row.name.trim()).length;
  const grid = "grid grid-cols-[minmax(0,1fr)_2.75rem_3.5rem_3.5rem_1.5rem] items-center gap-1.5";
  return (
    <DprCompactCard
      title="Plant & equipment"
      subtitle={
        named > 0
          ? `Machines & running hours · ${named} machine${named === 1 ? "" : "s"}, ${formatQtyAt(running, 2)} h`
          : "Machines & running hours"
      }
      info={info}
      action={
        editable ? (
          <>
            {copyFrom ? <DprCopyButton copyFrom={copyFrom} /> : null}
            <button type="button" onClick={onAdd} className={cn(DPR_SMALL_BUTTON, "text-amber-700 hover:bg-amber-50")}>
              + Add machine
            </button>
          </>
        ) : null
      }
    >
      <fieldset disabled={!editable} className="min-w-0 space-y-1.5 text-xs">
        {rows.length === 0 ? (
          <p className="rounded-lg border border-dashed border-border/80 px-2.5 py-3 text-center text-[11px] text-muted-foreground">
            {editable ? emptyText.editable : emptyText.readOnly}
          </p>
        ) : (
          <>
            <div className={cn(grid, "px-2 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground")}>
              <span>Machine</span>
              <span className="text-right">Nos</span>
              <span className="text-right">Run h</span>
              <span className="text-right">Idle h</span>
              <span />
            </div>
            {rows.map((row, index) => (
              <div key={row.id} className={cn(grid, "rounded-lg border border-border/40 bg-muted/30 px-2 py-1.5")}>
                <div className="min-w-0">
                  <DprConfiguredListPick
                    className="h-7 bg-card text-xs font-medium"
                    value={row.name}
                    options={equipmentTypes}
                    disabled={!editable}
                    placeholder="Choose a machine"
                    ariaLabel={`Equipment, row ${index + 1}`}
                    onChange={(name) => onEdit(row.id, { name })}
                  />
                </div>
                <Input
                  inputMode="numeric"
                  aria-label={`Number deployed, row ${index + 1}`}
                  placeholder="1"
                  className="h-7 min-w-0 rounded-md bg-card px-1.5 text-right text-xs font-semibold tabular-nums"
                  value={row.deployed}
                  onChange={(event) => onEdit(row.id, { deployed: event.target.value })}
                />
                <Input
                  inputMode="decimal"
                  aria-label={`Running hours, row ${index + 1}`}
                  placeholder="0"
                  className="h-7 min-w-0 rounded-md bg-card px-1.5 text-right text-xs font-semibold tabular-nums"
                  value={row.runningHours}
                  onChange={(event) => onEdit(row.id, { runningHours: event.target.value })}
                />
                <Input
                  inputMode="decimal"
                  aria-label={`Idle hours, row ${index + 1}`}
                  placeholder="0"
                  className="h-7 min-w-0 rounded-md bg-card px-1.5 text-right text-xs font-semibold tabular-nums"
                  value={row.idleHours}
                  onChange={(event) => onEdit(row.id, { idleHours: event.target.value })}
                />
                {editable ? <DprRowRemoveButton label={`Remove equipment, row ${index + 1}`} onClick={() => onRemove(row.id)} /> : <span />}
              </div>
            ))}
          </>
        )}
      </fieldset>
    </DprCompactCard>
  );
}

/** The day's diary as typed: the weather, time lost and why, hindrances, and the day's remark. */
export interface DprDiaryText {
  weather: string;
  lostTimeHours: string;
  lostTimeReason: string;
  hindrances: string;
  remarks: string;
}

/** The weather (chosen from the fixed list), time lost and why, hindrances and the day's remark. */
export function DprCompactDiaryCard({
  value,
  editable,
  weatherOptions,
  maxLostHours,
  idPrefix,
  info,
  remarksPlaceholder,
  onChange,
}: {
  value: DprDiaryText;
  editable: boolean;
  weatherOptions: readonly string[];
  /** The most time the day (or the days a sheet covers) can lose. */
  maxLostHours: number;
  /** Prefix of the boxes' ids: `{prefix}-lost`, `-reason`, `-hindrances`, `-remarks`. */
  idPrefix: string;
  info: string;
  remarksPlaceholder: string;
  onChange: (patch: Partial<DprDiaryText>) => void;
}) {
  const options = [...weatherOptions];
  if (value.weather && !options.some((option) => option.toLowerCase() === value.weather.toLowerCase())) {
    options.push(value.weather);
  }
  return (
    <DprCompactCard
      title="Weather & site diary"
      info={info}
      action={
        <div className="flex flex-wrap gap-1 text-[11px]" role="group" aria-label="Weather">
          {options.map((option) => {
            const look = dprWeatherLook(option);
            const on = value.weather.toLowerCase() === option.toLowerCase();
            return (
              <button
                key={option}
                type="button"
                aria-pressed={on}
                disabled={!editable}
                onClick={() => onChange({ weather: on ? "" : option })}
                title={on && editable ? `${option} — press again to clear` : option}
                className={cn(
                  "inline-flex items-center gap-1 rounded border px-2 py-0.5 font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed",
                  on
                    ? "border-indigo-300 bg-indigo-50 text-indigo-700"
                    : "border-border/60 text-muted-foreground hover:text-foreground disabled:opacity-60",
                )}
              >
                <look.icon className="h-3 w-3 shrink-0" aria-hidden="true" />
                {option}
              </button>
            );
          })}
        </div>
      }
    >
      <fieldset disabled={!editable} className="grid min-w-0 grid-cols-3 gap-2 text-xs">
        <div className="min-w-0">
          <label htmlFor={`${idPrefix}-lost`} className="text-[10px] font-medium text-muted-foreground">
            Lost hrs <span className="text-muted-foreground/70">(max {formatQtyAt(maxLostHours, 2)})</span>
          </label>
          <Input
            id={`${idPrefix}-lost`}
            inputMode="decimal"
            placeholder="0"
            className="mt-0.5 h-7 rounded-md px-2 text-xs tabular-nums"
            value={value.lostTimeHours}
            onChange={(event) => onChange({ lostTimeHours: event.target.value })}
          />
        </div>
        <div className="col-span-2 min-w-0">
          <label htmlFor={`${idPrefix}-reason`} className="text-[10px] font-medium text-muted-foreground">
            Reason for time lost
          </label>
          <Input
            id={`${idPrefix}-reason`}
            placeholder="Rain, power failure, material shortage…"
            className="mt-0.5 h-7 rounded-md px-2 text-xs"
            value={value.lostTimeReason}
            onChange={(event) => onChange({ lostTimeReason: event.target.value })}
          />
        </div>
        <div className="col-span-3 min-w-0">
          <label htmlFor={`${idPrefix}-hindrances`} className="text-[10px] font-medium text-muted-foreground">
            Hindrances / blockers
          </label>
          <Input
            id={`${idPrefix}-hindrances`}
            placeholder="Material, access, drawings awaited…"
            className="mt-0.5 h-7 rounded-md px-2 text-xs"
            value={value.hindrances}
            onChange={(event) => onChange({ hindrances: event.target.value })}
          />
        </div>
        <div className="col-span-3 min-w-0">
          <label htmlFor={`${idPrefix}-remarks`} className="text-[10px] font-medium text-muted-foreground">
            Remark for the day
          </label>
          <Input
            id={`${idPrefix}-remarks`}
            placeholder={remarksPlaceholder}
            className="mt-0.5 h-7 rounded-md px-2 text-xs"
            value={value.remarks}
            onChange={(event) => onChange({ remarks: event.target.value })}
          />
        </div>
      </fieldset>
    </DprCompactCard>
  );
}
