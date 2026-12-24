"use client";

/**
 * What every Project Controls screen shares: each register's icon and words, the badges for a status,
 * a grade and a due date, one way of writing dates and money, a segmented choice, and the page frame
 * with the states it can be in.
 *
 * Violet is the only accent; any other colour here means a status, and always comes with its word.
 */

import { useEffect, useState, type ReactNode } from "react";
import * as RadioGroupPrimitive from "@radix-ui/react-radio-group";
import { AlertTriangle, Flag, HardHat, MessageSquareWarning, ShieldAlert, type LucideIcon } from "lucide-react";
import type { DprGradient } from "@/components/project-management/dpr/reports-parts";
import { PmLoadError, PmSelectProject } from "@/components/project-management/pm-page-states";
import { PmContent, PmShell } from "@/components/project-management/pm-shell";
import type { useControlsData } from "@/components/project-management/controls/use-controls-data";
import { PageHeader } from "@/components/shared/page-header";
import { StatusBadge } from "@/components/shared/status-badge";
import { Skeleton } from "@/components/ui/skeleton";
import { useBackNavigation } from "@/hooks/use-back-navigation";
import { formatINR, formatINRCompact } from "@/lib/bill-tracking/money";
import { formatIsoDate } from "@/lib/iso-date";
import {
  CONTROLS_BASE_PATH,
  CONTROL_REGISTERS,
  controlDueState,
  riskBand,
  todayKey,
  type ControlRecord,
  type ControlRegisterKey,
  type RiskBand,
} from "@/lib/project-management-controls";
import { controlDueWords, controlGradeTone, controlStatusTone } from "@/lib/project-management-controls-register";
import { cn } from "@/lib/utils";

export type ControlsData = ReturnType<typeof useControlsData>;

/* ── Registers ──────────────────────────────────────────────────────────────────────────────── */

/** The icons the module's sidebar uses for the same registers. */
export const REGISTER_ICONS: Readonly<Record<ControlRegisterKey, LucideIcon>> = {
  risks: AlertTriangle,
  issues: MessageSquareWarning,
  ncr: ShieldAlert,
  safety: HardHat,
  milestones: Flag,
};

/** The module's accent, for an icon chip. */
export const CONTROLS_GRADIENT: DprGradient = ["#a78bfa", "#6d28d9"];

/** "risk", "issues", "NCRs" — what a register holds, as said in the middle of a sentence. */
export function recordNoun(register: ControlRegisterKey, count = 1): string {
  const { singular } = CONTROL_REGISTERS[register];
  const word = singular === singular.toUpperCase() ? singular : singular.toLowerCase();
  return count === 1 ? word : `${word}s`;
}

/** "3 issues", "1 NCR". */
export const countRecords = (register: ControlRegisterKey, count: number): string =>
  `${count.toLocaleString("en-IN")} ${recordNoun(register, count)}`;

/** An address inside Project Controls that keeps the open project. */
export function controlsHref(path: string, mappingId: string, query: Record<string, string | null> = {}): string {
  const params = new URLSearchParams();
  if (mappingId) params.set("project", mappingId);
  for (const [key, value] of Object.entries(query)) if (value) params.set(key, value);
  const search = params.toString();
  const base = path ? `${CONTROLS_BASE_PATH}/${path}` : CONTROLS_BASE_PATH;
  return search ? `${base}?${search}` : base;
}

/* ── Dates and money ────────────────────────────────────────────────────────────────────────── */

const MOMENT = new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });

/** "23 Dec 2026, 3:45 pm"; nothing for a moment that cannot be read. */
export function formatMoment(iso: string): string {
  const moment = new Date(iso);
  return Number.isNaN(moment.getTime()) ? "" : MOMENT.format(moment);
}

/** "23 Dec 2026", or "—". */
export const formatDay = (value: unknown): string => formatIsoDate(typeof value === "string" ? value : undefined);

/** Today, moving on when a page left open overnight is looked at again. */
export function useToday(): string {
  const [today, setToday] = useState(() => todayKey());
  useEffect(() => {
    const check = () => setToday(todayKey());
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, []);
  return today;
}

/** Rupees short enough for a tile, whole on hover. */
export function Money({ value, className }: { value: number; className?: string }) {
  return (
    <span className={cn("tabular-nums", className)} title={formatINR(value)}>
      {formatINRCompact(value)}
    </span>
  );
}

/* ── Badges ─────────────────────────────────────────────────────────────────────────────────── */

export function ControlStatusBadge({ status, className }: { status: string; className?: string }) {
  return (
    <StatusBadge tone={controlStatusTone(status)} dot className={className}>
      {status}
    </StatusBadge>
  );
}

/** A priority, a severity or a type of event. */
export function GradeBadge({ grade, className }: { grade: string; className?: string }) {
  return (
    <StatusBadge tone={controlGradeTone(grade)} className={className}>
      {grade}
    </StatusBadge>
  );
}

/** The four bands of the risk matrix: a quiet tint, a strong one where risks sit, and a chip. */
export const BAND_STYLES: Readonly<Record<RiskBand, { quiet: string; strong: string; chip: string; swatch: string }>> = {
  Low: {
    quiet: "bg-emerald-50 text-emerald-700",
    strong: "bg-emerald-200 text-emerald-900",
    chip: "border-emerald-200 bg-emerald-50 text-emerald-800",
    swatch: "bg-emerald-200",
  },
  Medium: {
    quiet: "bg-amber-50 text-amber-700",
    strong: "bg-amber-200 text-amber-900",
    chip: "border-amber-200 bg-amber-50 text-amber-800",
    swatch: "bg-amber-200",
  },
  High: {
    quiet: "bg-orange-50 text-orange-700",
    strong: "bg-orange-200 text-orange-900",
    chip: "border-orange-200 bg-orange-100 text-orange-800",
    swatch: "bg-orange-200",
  },
  Extreme: {
    quiet: "bg-rose-50 text-rose-700",
    strong: "bg-rose-200 text-rose-900",
    chip: "border-rose-200 bg-rose-100 text-rose-800",
    swatch: "bg-rose-200",
  },
};

export function RiskBandChip({ score, withScore = false, className }: { score: number; withScore?: boolean; className?: string }) {
  const band = riskBand(score);
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-semibold",
        BAND_STYLES[band].chip,
        className,
      )}
    >
      {withScore ? <span className="tabular-nums">{score}</span> : null}
      {band}
    </span>
  );
}

/** How a record stands against its date, in words; overdue and due soon carry a tone as well. */
export function DueBadge({
  record,
  today,
  dueSoonDays,
  className,
}: {
  record: Pick<ControlRecord, "register" | "status" | "values">;
  today: string;
  dueSoonDays: number;
  className?: string;
}) {
  const state = controlDueState(record, today, dueSoonDays);
  const words = controlDueWords(record, today, dueSoonDays);
  if (state === "overdue" || state === "soon") {
    return (
      <StatusBadge tone={state === "overdue" ? "danger" : "warning"} className={className}>
        {words}
      </StatusBadge>
    );
  }
  return <span className={cn("whitespace-nowrap text-muted-foreground", className)}>{state === "closed" ? "—" : words}</span>;
}

/* ── A segmented choice ─────────────────────────────────────────────────────────────────────── */

export interface SegmentOption<T extends string> {
  value: T;
  label: ReactNode;
  /** Shown after the label ("Open 12"). */
  count?: number;
  disabled?: boolean;
  /** Said on hover — why a choice is not open to this person. */
  title?: string;
}

/**
 * One choice out of a few, all of them on view: the open / closed / all switch, a status, a rating.
 * A radio group underneath, so the arrow keys move through it and it is one stop for Tab.
 */
export function Segmented<T extends string>({
  id,
  label,
  labelledBy,
  describedBy,
  value,
  options,
  onChange,
  disabled = false,
  invalid = false,
  tone = "solid",
  className,
  itemClassName,
}: {
  id?: string;
  /** Names the group, where no visible label does (`labelledBy`). */
  label?: string;
  labelledBy?: string;
  describedBy?: string;
  /** "" while nothing is chosen. */
  value: T | "";
  options: ReadonlyArray<SegmentOption<T>>;
  onChange: (value: T) => void;
  disabled?: boolean;
  invalid?: boolean;
  /** "soft" where one control follows another down a list, and filled buttons would shout. */
  tone?: "solid" | "soft";
  className?: string;
  itemClassName?: string;
}) {
  const chosen = tone === "soft" ? "bg-violet-100 text-violet-700" : "bg-primary text-primary-foreground shadow-sm";
  return (
    <RadioGroupPrimitive.Root
      id={id}
      aria-label={labelledBy ? undefined : label}
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      aria-invalid={invalid || undefined}
      value={value}
      onValueChange={(next) => onChange(next as T)}
      disabled={disabled}
      orientation="horizontal"
      className={cn(
        "flex flex-wrap gap-1 rounded-xl border bg-muted/50 p-1 outline-none",
        invalid ? "border-rose-500" : "border-border/60",
        className,
      )}
    >
      {options.map((option) => (
        <RadioGroupPrimitive.Item
          key={option.value}
          value={option.value}
          disabled={option.disabled}
          title={option.title}
          className={cn(
            "inline-flex min-h-9 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-3 text-[13px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-45",
            option.value === value ? chosen : "text-muted-foreground hover:text-foreground",
            itemClassName,
          )}
        >
          {option.label}
          {option.count !== undefined ? (
            <span className="text-[11px] font-bold tabular-nums opacity-80">{option.count.toLocaleString("en-IN")}</span>
          ) : null}
        </RadioGroupPrimitive.Item>
      ))}
    </RadioGroupPrimitive.Root>
  );
}

/* ── The page ───────────────────────────────────────────────────────────────────────────────── */

/** A Project Controls page: the module's band with its path, then the content beneath. */
export function ControlsPage({
  title,
  icon,
  project,
  isHome = false,
  actions,
  children,
}: {
  title: string;
  icon: LucideIcon;
  project: ControlsData["project"];
  /** The dashboard itself, whose parent is Project Management. */
  isHome?: boolean;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const mappingId = project?.mappingId ?? "";
  const moduleHref = mappingId ? `/project-management?project=${encodeURIComponent(mappingId)}` : "/project-management";
  const home = controlsHref("", mappingId);
  // To the page this one was opened from; to its parent when that is not known.
  const back = useBackNavigation(isHome ? moduleHref : home, {
    fallbackLabel: isHome ? "Back to Project Management" : "Back to Project Controls",
  });
  return (
    <PmShell>
      <PageHeader
        sticky
        icon={icon}
        title={title}
        breadcrumbs={[
          { label: project?.name || "Project Management", href: moduleHref },
          ...(isHome ? [] : [{ label: "Project Controls", href: home }]),
        ]}
        backHref={back.href}
        backLabel={back.label}
        onBackClick={back.onClick}
        actions={actions}
      />
      <PmContent className="space-y-4">{children}</PmContent>
    </PmShell>
  );
}

/**
 * The page's content, or why it cannot be shown: still loading, no right to it, no project open, or a
 * read that failed. A failed read with older records on screen says so above them.
 */
export function ControlsGate({
  data,
  what,
  loading,
  denied,
  children,
}: {
  data: ControlsData;
  /** Completes "Choose a project to …". */
  what: string;
  /** Shaped like what is coming. */
  loading: ReactNode;
  denied: ReactNode;
  children: ReactNode;
}) {
  if (data.isLoading) return loading;
  if (!data.rights.view) return denied;
  if (!data.project) return <PmSelectProject what={what} />;
  const failed = data.hasFailed ? (
    <PmLoadError
      message={
        data.records.length
          ? "The latest records could not be loaded. What is below may be out of date."
          : "The registers could not be loaded. Check the connection and try again."
      }
      onRetry={data.reload}
      retrying={data.isReloading}
    />
  ) : null;
  if (failed && !data.records.length) return failed;
  return (
    <>
      {failed}
      {children}
    </>
  );
}

/** The figure strip while it loads. */
export function StripSkeleton() {
  return (
    <div className="grid grid-cols-2 gap-px overflow-hidden rounded-2xl border border-border/60 bg-border/60 shadow-sm sm:grid-cols-4 2xl:grid-cols-8">
      {Array.from({ length: 8 }, (_, index) => (
        <div key={index} className="space-y-2 bg-card px-3 py-2.5">
          <Skeleton className="h-2.5 w-16" />
          <Skeleton className="h-5 w-10" />
          <Skeleton className="h-2.5 w-20" />
        </div>
      ))}
    </div>
  );
}
