"use client";

/**
 * Page furniture for the Daily Progress screens.
 *
 * The shell parts are Project Management's own (see jmc-page-shell.tsx, where they were first
 * factored out), re-exported here under DPR names so these screens compose from the same
 * furniture instead of a hand-copy that drifts.
 */

import { useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import {
  Activity,
  CalendarDays,
  CalendarRange,
  Check,
  ChevronLeft,
  ChevronRight,
  ChevronsUpDown,
  ClipboardList,
  FileBarChart2,
  HardHat,
  History,
  Layers,
  ListTree,
  RefreshCw,
  Settings2,
  ShieldAlert,
  Split,
  Target,
  type LucideIcon,
} from "lucide-react";
import {
  DPR_BASE_PATH,
  DPR_PERIOD_TYPES,
  DPR_SCOPES,
  daysInRange,
  formatPeriodLabel,
  periodRangeFor,
  type DprDateRange,
  type DprPeriodType,
  type DprScope,
} from "@/lib/project-management-dpr";
import { dprCalendar, isValidRange, type DprSettings } from "@/lib/project-management-dpr-plan";
import { dprFinancialYear, neighbourAnchor, shiftDprRange } from "@/lib/project-management-dpr-reports";
import type { DprBoqItem } from "@/components/project-management/dpr/use-dpr-data";
import { PageHeader } from "@/components/shared/page-header";
import type { ModuleNavTone } from "@/components/shared/module-shell";
import type { StatusTone } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";

/*
 * The Daily Progress screens sit inside the module's `ModuleShell` (dpr/layout.tsx), whose content
 * column is the page's <main> and already pads it. So these wrappers add rhythm only — no <main>,
 * no padding, no full-height minimum — unlike the JMC parts they replaced.
 */
export const DPR_MAIN_CLASS = "min-w-0 space-y-4";

export function DprPageShell({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn(DPR_MAIN_CLASS, className)}>{children}</div>;
}

export function DprLoadingState({ blocks = 1 }: { blocks?: number }) {
  return (
    <div className={DPR_MAIN_CLASS} aria-busy="true">
      <Skeleton className="h-9 w-64" />
      {Array.from({ length: blocks }).map((_, index) => (
        <Skeleton key={index} className="h-80 w-full" />
      ))}
    </div>
  );
}

export function DprAccessDenied({
  description = "You do not have permission to view daily progress.",
}: {
  description?: string;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Access Denied</CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent className="flex justify-center p-8">
        <ShieldAlert className="h-16 w-16 text-destructive" />
      </CardContent>
    </Card>
  );
}

/** Shown when `?project=` is missing or names a mapping that no longer resolves. */
export function DprProjectNotFound({
  description = "Return to Project Management and choose a project first.",
  href = "/project-management",
  label = "Select Project",
}: {
  description?: string;
  href?: string;
  label?: string;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Select a project first</CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent>
        <Button asChild>
          <Link href={href}>{label}</Link>
        </Button>
      </CardContent>
    </Card>
  );
}

/** DPR's accent — the amber the progress tiles carry across the module. */
export const DPR_GRADIENT = "from-amber-500 to-orange-600";

/** Quantities, not money: enough decimals to hold a measured figure, grouped Indian style. */
export const formatQty = (value: number): string =>
  new Intl.NumberFormat("en-IN", { maximumFractionDigits: 3 }).format(
    Math.round(value * 1000) / 1000,
  );

export const formatPct = (value: number | null): string =>
  value === null ? "—" : `${Math.round(value * 10) / 10}%`;

export const formatDisplayDate = (isoDate: string): string => {
  if (!isoDate) return "—";
  const date = new Date(`${isoDate}T00:00:00`);
  return Number.isNaN(date.getTime())
    ? isoDate
    : date.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
};

/** Today in the local ISO form the register stores dates in. */
export const todayIso = (): string => {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
};

/**
 * "Custom" is a picker state, not a stored period type, so it lives only in the UI. So are the long
 * spans the reports offer (`DprPeriodPicker` with `spans`): a financial year (April to March) and
 * all time — from the register's first record to its last, or today if later.
 */
export type DprPeriodChoice = DprPeriodType | "Custom" | "FY" | "All";

/** The choices a projection can be set at: the picker without `spans` offers only these. */
export type DprPlanPeriodChoice = DprPeriodType | "Custom";

/** A selection's choice as a projection period. A long span never reaches the planner; as a guard it reads as custom dates. */
export const dprPlanChoice = (choice: DprPeriodChoice): DprPlanPeriodChoice =>
  choice === "FY" || choice === "All" ? "Custom" : choice;

/** "FY 2026-27" for any date in it. */
export const formatFinancialYear = (isoDate: string): string => {
  const start = Number(dprFinancialYear(isoDate).startDate.slice(0, 4));
  return `FY ${start}-${String((start + 1) % 100).padStart(2, "0")}`;
};

export interface DprPeriodSelection {
  choice: DprPeriodChoice;
  anchorDate: string;
  customStart: string;
  customEnd: string;
}

export const defaultPeriodSelection = (choice: DprPeriodChoice = "Week"): DprPeriodSelection => {
  const today = todayIso();
  const range = choice === "FY" ? dprFinancialYear(today) : periodRangeFor(choice === "Custom" || choice === "All" ? "Week" : choice, today);
  return { choice, anchorDate: today, customStart: range.startDate, customEnd: range.endDate };
};

/**
 * The inclusive range a selection resolves to. All time is `allTime` (the register's span, from
 * `dprAllTimeRange`) where the caller knows it, else the dates it was chosen with.
 */
export const resolvePeriodRange = (selection: DprPeriodSelection, allTime?: DprDateRange | null): DprDateRange => {
  const { choice } = selection;
  if (choice === "All" && allTime) return allTime;
  if (choice === "Custom" || choice === "All") return { startDate: selection.customStart, endDate: selection.customEnd };
  if (choice === "FY") return dprFinancialYear(selection.anchorDate);
  return periodRangeFor(choice, selection.anchorDate);
};

/**
 * The granularity to bucket a trend at. A custom range is read by day when it is short enough to
 * stay legible, and by week beyond that — a 90-day range as 90 bars is unreadable.
 */
export const resolveTrendGranularity = (
  selection: DprPeriodSelection,
  range: DprDateRange,
): DprPeriodType => {
  if (selection.choice === "Day") return "Day";
  if (selection.choice === "Week") return "Day";
  if (selection.choice === "Month") return "Day";
  if (selection.choice === "FY") return "Month";
  const days =
    (new Date(`${range.endDate}T00:00:00`).getTime() -
      new Date(`${range.startDate}T00:00:00`).getTime()) /
      86_400_000 +
    1;
  if (!Number.isFinite(days) || days <= 31) return "Day";
  return days <= 180 ? "Week" : "Month";
};

/**
 * A date range at its shortest readable form: "09–15 Nov 2026", "28 Nov – 04 Dec 2026", or both
 * dates in full across a year end.
 */
export const formatRangeCompact = (startDate: string, endDate: string): string => {
  if (startDate === endDate) return formatPeriodLabel("Day", startDate);
  const start = formatPeriodLabel("Day", startDate);
  const end = formatPeriodLabel("Day", endDate);
  if (startDate.slice(0, 7) === endDate.slice(0, 7)) return `${start.slice(0, 2)}–${end}`;
  if (startDate.slice(0, 4) === endDate.slice(0, 4)) return `${start.slice(0, 6)} – ${end}`;
  return `${start} – ${end}`;
};

/** The accent each filter field wears when the picker is `decorated` (Reports' filter bar). */
export const DPR_FIELD_ACCENTS = {
  scope: { colour: "#7c3aed", icon: Layers },
  period: { colour: "#db2777", icon: RefreshCw },
  date: { colour: "#2563eb", icon: CalendarDays },
  covers: { colour: "#0e7490", icon: CalendarRange },
} as const satisfies Record<string, { colour: string; icon: LucideIcon }>;

/**
 * A field label in a row of fields. Always the same h-6 row, so labels with and without an icon
 * or InfoTip line up; `accent` adds the small coloured icon chip of the decorated filter bar.
 */
export function DprFieldLabel({
  htmlFor,
  accent,
  className,
  children,
}: {
  htmlFor?: string;
  accent?: { colour: string; icon: LucideIcon };
  /** Placement only — `max-sm:sr-only` where a phone row keeps its labels for screen readers. */
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={cn("flex h-6 items-center gap-1.5", className)}>
      {accent ? (
        <span
          className="flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-md text-white"
          style={{ backgroundColor: accent.colour }}
          aria-hidden="true"
        >
          <accent.icon className="h-[11px] w-[11px]" />
        </span>
      ) : null}
      <Label htmlFor={htmlFor} className={accent ? "text-xs font-bold text-muted-foreground" : undefined}>
        {children}
      </Label>
    </div>
  );
}

export function DprPeriodPicker({
  value,
  onChange,
  className,
  settings,
  inline = false,
  decorated = false,
  stepper = false,
  spans = false,
  allTime = null,
  projectSpan = null,
}: {
  value: DprPeriodSelection;
  onChange: (next: DprPeriodSelection) => void;
  className?: string;
  /** With the project's settings, the readout also counts the period's working days. */
  settings?: DprSettings;
  /**
   * Render the fields bare, for a caller's own flex row (`flex flex-wrap items-end gap-3`): they
   * sit on one line beside the caller's fields at their own height, and wrap only when narrow.
   */
  inline?: boolean;
  /** Reports' filter bar: an icon chip on each label, a coloured edge on each box, a tinted readout. */
  decorated?: boolean;
  /** Previous / next period buttons inside the readout. */
  stepper?: boolean;
  /**
   * The reports' long spans besides daily / weekly / monthly / custom: This month, This FY, a
   * financial year to step through, and All time (`allTime`, else the dates last shown).
   */
  spans?: boolean;
  /** The register's whole span, for All time (`dprAllTimeRange`). */
  allTime?: DprDateRange | null;
  /** The project's start to its completion date, for Whole project (custom dates, named). */
  projectSpan?: DprDateRange | null;
}) {
  const range = useMemo(() => resolvePeriodRange(value, allTime), [value, allTime]);
  const valid = isValidRange(range);
  const readout = useMemo(() => {
    if (!valid) return { span: "Pick a valid from and to date", detail: "" };
    const span = formatRangeCompact(range.startDate, range.endDate);
    if (!settings) {
      const named =
        value.choice === "Custom" || value.choice === "All"
          ? span
          : value.choice === "FY"
            ? formatFinancialYear(range.startDate)
            : formatPeriodLabel(value.choice, range.startDate);
      return { span: named, detail: "" };
    }
    const days = daysInRange(range.startDate, range.endDate);
    const working = dprCalendar(settings).workingDays(range.startDate, range.endDate).length;
    return { span, detail: `${days}d · ${working} working` };
  }, [valid, range, settings, value.choice]);
  const label = readout.detail ? `${readout.span} (${readout.detail})` : readout.span;

  const noun =
    value.choice === "Day"
      ? "day"
      : value.choice === "Week"
        ? "week"
        : value.choice === "Month"
          ? "month"
          : value.choice === "FY"
            ? "financial year"
            : "period";
  // All time is the whole register: there is nothing before or after it to step to.
  const canStep = valid && value.choice !== "All";
  const step = (direction: -1 | 1) => {
    if (!canStep) return;
    if (value.choice === "Custom") {
      const next = shiftDprRange(range, direction);
      onChange({ ...value, customStart: next.startDate, customEnd: next.endDate });
    } else {
      onChange({ ...value, anchorDate: neighbourAnchor(range, direction) });
    }
  };

  const today = todayIso();
  const project = spans && projectSpan?.startDate && projectSpan.endDate && isValidRange(projectSpan) ? projectSpan : null;
  /** What the Period box shows: the named spans where the selection is one of them. */
  const choiceKey = (() => {
    if (project && value.choice === "Custom" && value.customStart === project.startDate && value.customEnd === project.endDate) {
      return "Project";
    }
    if (spans && value.choice === "Month" && value.anchorDate.slice(0, 7) === today.slice(0, 7)) return "ThisMonth";
    if (spans && value.choice === "FY" && dprFinancialYear(value.anchorDate).startDate === dprFinancialYear(today).startDate) {
      return "ThisFY";
    }
    return value.choice;
  })();
  const choose = (next: string) => {
    if (next === "ThisMonth") onChange({ ...value, choice: "Month", anchorDate: today });
    else if (next === "ThisFY") onChange({ ...value, choice: "FY", anchorDate: today });
    else if (next === "Project" && project) onChange({ ...value, choice: "Custom", customStart: project.startDate, customEnd: project.endDate });
    else if (next === "All") {
      const span = allTime ?? (valid ? range : null);
      onChange({ ...value, choice: "All", ...(span ? { customStart: span.startDate, customEnd: span.endDate } : {}) });
    } else if (next === "Custom") {
      // Custom dates start from the period on screen.
      onChange({ ...value, choice: "Custom", ...(valid ? { customStart: range.startDate, customEnd: range.endDate } : {}) });
    } else onChange({ ...value, choice: next as DprPeriodChoice });
  };

  // In a row, each field takes its share of the line; the readout gets the widest, so its dates
  // never clip. In the default grid, the readout spans two columns for the same reason.
  // Reports' bar on a phone (`inline` + `decorated`): the labels go to screen readers only — the
  // values say what they are — so the boxes sit close: period and date share a row, the readout
  // takes the next.
  const phoneBare = inline && decorated;
  const field = inline ? cn("min-w-[8rem] flex-1 space-y-1.5", phoneBare && "max-sm:space-y-0") : "space-y-1.5";
  const coversField = inline
    ? cn("min-w-[12.5rem] flex-[2.2] space-y-1.5", phoneBare && "max-sm:space-y-0")
    : cn("min-w-0 space-y-1.5", value.choice === "All" ? "sm:col-span-3" : value.choice !== "Custom" && "sm:col-span-2");
  const edge = (accent: { colour: string }) =>
    decorated ? { borderLeftWidth: 3, borderLeftColor: accent.colour } : undefined;
  // Plain labels unless decorated: the other screens' rows are aligned against plain labels.
  const labelFor = (htmlFor: string | undefined, accent: { colour: string; icon: LucideIcon }, text: ReactNode) =>
    decorated ? (
      <DprFieldLabel htmlFor={htmlFor} accent={accent} className={phoneBare ? "max-sm:sr-only" : undefined}>
        {text}
      </DprFieldLabel>
    ) : (
      <Label htmlFor={htmlFor}>{text}</Label>
    );

  const fields = (
    <>
        <div className={field}>
          {labelFor("dpr-period-type", DPR_FIELD_ACCENTS.period, "Period")}
          <Select value={choiceKey} onValueChange={choose}>
            <SelectTrigger id="dpr-period-type" className="text-left" style={edge(DPR_FIELD_ACCENTS.period)}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {spans ? (
                <>
                  <SelectItem value="ThisMonth">This month</SelectItem>
                  <SelectItem value="ThisFY">This FY</SelectItem>
                  <SelectItem value="All">All time</SelectItem>
                  {project ? <SelectItem value="Project">Whole project</SelectItem> : null}
                  <SelectSeparator />
                </>
              ) : null}
              {DPR_PERIOD_TYPES.map((periodType) => (
                <SelectItem key={periodType} value={periodType}>
                  {periodType === "Day" ? "Daily" : periodType === "Week" ? "Weekly" : "Monthly"}
                </SelectItem>
              ))}
              {spans ? <SelectItem value="FY">Financial year</SelectItem> : null}
              <SelectItem value="Custom">Custom range</SelectItem>
            </SelectContent>
          </Select>
        </div>

        {value.choice === "Custom" ? (
          <>
            <div className={field}>
              {labelFor("dpr-period-from", DPR_FIELD_ACCENTS.date, "From")}
              <Input
                id="dpr-period-from"
                type="date"
                style={edge(DPR_FIELD_ACCENTS.date)}
                value={value.customStart}
                onChange={(event) => onChange({ ...value, customStart: event.target.value })}
              />
            </div>
            <div className={field}>
              {labelFor("dpr-period-to", DPR_FIELD_ACCENTS.date, "To")}
              <Input
                id="dpr-period-to"
                type="date"
                style={edge(DPR_FIELD_ACCENTS.date)}
                value={value.customEnd}
                onChange={(event) => onChange({ ...value, customEnd: event.target.value })}
              />
            </div>
          </>
        ) : value.choice === "All" ? null : (
          <div className={field}>
            {labelFor(
              "dpr-period-anchor",
              DPR_FIELD_ACCENTS.date,
              value.choice === "Day"
                ? "Date"
                : value.choice === "FY"
                  ? inline
                    ? "Date in FY"
                    : "Any date in the financial year"
                  : inline
                    ? `Date in ${value.choice.toLowerCase()}`
                    : `Any date in the ${value.choice.toLowerCase()}`,
            )}
            <Input
              id="dpr-period-anchor"
              type="date"
              style={edge(DPR_FIELD_ACCENTS.date)}
              value={value.anchorDate}
              onChange={(event) => onChange({ ...value, anchorDate: event.target.value })}
            />
          </div>
        )}

        <div className={coversField}>
          {labelFor(undefined, DPR_FIELD_ACCENTS.covers, "Covers")}
          <div
            className={cn(
              "flex h-[var(--control-h,2.5rem)] items-center gap-2 rounded-md border px-3 text-sm font-medium tabular-nums",
              decorated
                ? "border-cyan-100 bg-gradient-to-r from-cyan-50 to-violet-50 pr-1"
                : "border-border/60 bg-muted/40",
            )}
            title={label}
          >
            {decorated ? (
              <>
                <b className="min-w-0 truncate font-extrabold text-cyan-800">{readout.span}</b>
                {readout.detail ? (
                  <span className="shrink-0 whitespace-nowrap rounded-full bg-background px-2 text-[11.5px] font-bold text-violet-700">
                    {readout.detail}
                  </span>
                ) : null}
              </>
            ) : (
              <>
                <CalendarRange className="h-4 w-4 shrink-0 text-muted-foreground" />
                <span className="truncate">{label}</span>
              </>
            )}
            {stepper ? (
              <span className="ml-auto flex shrink-0 items-center gap-1">
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  className="h-7 w-7 rounded-lg"
                  disabled={!canStep}
                  aria-label={`Previous ${noun}`}
                  title={`Previous ${noun}`}
                  onClick={() => step(-1)}
                >
                  <ChevronLeft className="h-4 w-4" />
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  className="h-7 w-7 rounded-lg"
                  disabled={!canStep}
                  aria-label={`Next ${noun}`}
                  title={`Next ${noun}`}
                  onClick={() => step(1)}
                >
                  <ChevronRight className="h-4 w-4" />
                </Button>
              </span>
            ) : null}
          </div>
        </div>
    </>
  );

  if (inline) return fields;
  return (
    <div className={className}>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">{fields}</div>
    </div>
  );
}

/** Civil / Erection / Supply, with an "All" option where a screen reports across them. */
/** A scope's badge colour, the same on every Daily Progress screen. */
export const dprScopeTone = (scope: string): StatusTone =>
  scope === "Civil" ? "info" : scope === "Erection" ? "progress" : "warning";

export function DprScopeTabs({
  value,
  onChange,
  includeAll = false,
  asField = false,
  fill = false,
  className,
}: {
  value: DprScope | "All";
  onChange: (next: DprScope | "All") => void;
  includeAll?: boolean;
  /**
   * Sitting in a row of labelled fields: the strip takes the fields' height (the user's density,
   * `--control-h`) and drops the line-box gap an inline strip leaves below it, so labels and
   * boxes line up across the row.
   */
  asField?: boolean;
  /**
   * On a phone the strip fills its row, the scopes sharing it (the user, 2026-11-27: "keep the
   * scope auto fit"). The caller's wrapper must be full width there too (`max-sm:w-full`).
   */
  fill?: boolean;
  className?: string;
}) {
  const trigger = fill ? "max-sm:flex-1 max-sm:px-2" : undefined;
  return (
    <Tabs
      value={value}
      onValueChange={(next) => onChange(next as DprScope | "All")}
      className={cn(asField && "flex", fill && "max-sm:w-full", className)}
    >
      <TabsList className={cn(asField && "h-[var(--control-h,2.5rem)] p-0.5", fill && "max-sm:w-full")}>
        {includeAll && (
          <TabsTrigger value="All" className={trigger}>
            All scopes
          </TabsTrigger>
        )}
        {DPR_SCOPES.map((scope) => (
          <TabsTrigger key={scope} value={scope} className={trigger}>
            {scope}
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  );
}

/* ── Module navigation ──────────────────────────────────────────────────────────────────────── */

export type DprTabKey =
  | "dashboard"
  | "projections"
  | "record"
  | "breakdown"
  | "log"
  | "reports"
  | "settings"
  | "siteEntry"
  | "siteTargets"
  | "siteReports";

export const DPR_TABS: ReadonlyArray<{
  key: DprTabKey;
  label: string;
  path: string;
  icon: LucideIcon;
  /** The page header's subtitle for this screen. */
  description: string;
  /** The sidebar's name for it, where that differs from the page title. */
  navLabel?: string;
  tone: ModuleNavTone;
}> = [
  {
    key: "dashboard",
    tone: "violet",
    navLabel: "Dashboard",
    label: "Daily progress",
    path: DPR_BASE_PATH,
    icon: Activity,
    description: "Planned against actual, line by line. Units are never added together.",
  },
  {
    key: "projections",
    tone: "indigo",
    label: "Projections",
    path: `${DPR_BASE_PATH}/targets`,
    icon: Target,
    description: "What each BOQ line is planned to achieve, over any period.",
  },
  {
    key: "record",
    tone: "emerald",
    label: "Record progress",
    path: `${DPR_BASE_PATH}/entry`,
    icon: ClipboardList,
    description:
      "One sheet per scope per day: what was planned, what was done, and the site diary behind it.",
  },
  {
    key: "breakdown",
    tone: "teal",
    label: "BOQ register",
    path: `${DPR_BASE_PATH}/boq`,
    icon: ListTree,
    description:
      "This project's Civil, Erection and Supply BOQ lines, with the sub-items each is broken into — down to sub-items of sub-items — so work is planned and recorded at the level it is done.",
  },
  {
    key: "log",
    tone: "sky",
    label: "Log",
    path: `${DPR_BASE_PATH}/log`,
    icon: History,
    description: "Every sheet filed on this project, newest first.",
  },
  {
    key: "reports",
    tone: "amber",
    label: "Reports",
    path: `${DPR_BASE_PATH}/reports`,
    icon: FileBarChart2,
    description:
      "Planned against actual, manpower, plant and delays, for the period and scope you choose.",
  },
  {
    key: "settings",
    tone: "slate",
    label: "Settings",
    path: `${DPR_BASE_PATH}/settings`,
    icon: Settings2,
    description: "Working calendar, limits and lists used by the checks.",
  },
  // Site progress (`project-management-dpr-site.ts`): its own permission, its own sidebar group.
  {
    key: "siteEntry",
    tone: "orange",
    label: "Site daily entry",
    navLabel: "Daily entry",
    path: `${DPR_BASE_PATH}/site`,
    icon: HardHat,
    description: "The site's work, entered every day against its own items and their month's breakdown.",
  },
  {
    key: "siteTargets",
    tone: "lime",
    label: "Site targets",
    navLabel: "Items & targets",
    path: `${DPR_BASE_PATH}/site/targets`,
    icon: Split,
    description:
      "The site's own items, their projections, and each month's breakdown into sub-items for the site to record against.",
  },
  {
    key: "siteReports",
    tone: "rose",
    label: "Site reports",
    navLabel: "Reports",
    path: `${DPR_BASE_PATH}/site/reports`,
    icon: FileBarChart2,
    description:
      "The site's progress item by item, plan against actual, day by day, manpower, plant, delays and recording, for the period and scope you choose.",
  },
];

/** A DPR path with the project carried along, plus any extra query parameters. */
export const dprHref = (
  path: string,
  mappingId: string,
  query: Record<string, string> = {},
): string => {
  const params = new URLSearchParams({ project: mappingId, ...query });
  return `${path}?${params.toString()}`;
};

/**
 * The page header of every Daily Progress screen. The screens themselves are listed in the
 * module's sidebar (dpr/layout.tsx), so the header carries only the title and the way back.
 */
export function DprHeader({
  active,
  mappingId,
  projectName,
  title,
  actions,
}: {
  active: DprTabKey;
  mappingId: string;
  projectName: string;
  /** Defaults to the screen's title. */
  title?: string;
  /** Not shown (the user, 2026-11-27: title, path, icon and back button only — no description). */
  description?: string;
  actions?: ReactNode;
}) {
  const tab = DPR_TABS.find((candidate) => candidate.key === active)!;
  return (
    <PageHeader
      title={title ?? tab.label}
      icon={tab.icon}
      breadcrumbs={[
        { label: "Project Management", href: "/project-management" },
        { label: "Daily Progress", href: dprHref(DPR_BASE_PATH, mappingId) },
        { label: projectName || "Project" },
      ]}
      backHref={dprHref("/project-management", mappingId)}
      backLabel="Project Management"
      actions={actions}
    />
  );
}

/* ── Figures ────────────────────────────────────────────────────────────────────────────────── */

/** A quantity at its unit's precision: whole for Nos, up to three decimals otherwise. */
export const formatQtyAt = (value: number, decimals: number): string =>
  new Intl.NumberFormat("en-IN", { maximumFractionDigits: decimals }).format(
    Math.round(value * 10 ** decimals) / 10 ** decimals,
  );

/**
 * A quantity at exactly `decimals` places — "0.70", "1.00", "1,200.50". Site progress shows its
 * figures so (the user, 2026-11-28: "keep 2 decimals", then "it should show 0.70"). A rounded -0
 * reads 0.00.
 */
export const formatQtyFixed = (value: number, decimals: number): string =>
  new Intl.NumberFormat("en-IN", { minimumFractionDigits: decimals, maximumFractionDigits: decimals }).format(
    Math.round(value * 10 ** decimals) / 10 ** decimals || 0,
  );

/** One headline figure with its label and, optionally, a line on how it was worked out. */
export function DprStatTile({
  value,
  label,
  detail,
  icon: Icon,
  tone,
}: {
  value: ReactNode;
  label: string;
  detail?: ReactNode;
  icon: LucideIcon;
  /** Chip colours, e.g. "bg-sky-500/10 text-sky-600". */
  tone: string;
}) {
  return (
    <Card className="border-border/60">
      <CardContent className="flex items-start gap-2.5 p-3 sm:gap-3 sm:p-4">
        <div
          className={cn(
            "flex h-8 w-8 shrink-0 items-center justify-center rounded-lg sm:h-10 sm:w-10",
            tone,
          )}
        >
          <Icon className="h-4 w-4 sm:h-5 sm:w-5" />
        </div>
        <div className="min-w-0">
          <div className="break-words text-lg font-bold leading-tight tabular-nums sm:text-2xl">
            {value}
          </div>
          <div className="text-xs text-muted-foreground">{label}</div>
          {detail ? <div className="mt-0.5 text-[11px] text-muted-foreground">{detail}</div> : null}
        </div>
      </CardContent>
    </Card>
  );
}

/** Errors that block, then warnings that need a second look. Always visible, never behind a tip. */
export function DprMessages({
  errors,
  warnings,
  errorTitle = "Fix these before saving",
  warningTitle,
  className,
}: {
  errors: readonly string[];
  warnings: readonly string[];
  errorTitle?: string;
  /** Defaults to "Also check" beside errors, else "Check these". */
  warningTitle?: string;
  className?: string;
}) {
  if (errors.length === 0 && warnings.length === 0) return null;
  return (
    <div className={cn("space-y-2", className)}>
      {errors.length > 0 ? (
        <div
          role="alert"
          className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive"
        >
          <p className="font-medium">{errorTitle}</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-5">
            {errors.map((message) => (
              <li key={message}>{message}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {warnings.length > 0 ? (
        <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-800 dark:text-amber-300">
          <p className="font-medium">
            {warningTitle ?? (errors.length > 0 ? "Also check" : "Check these")}
          </p>
          <ul className="mt-1 list-disc space-y-0.5 pl-5">
            {warnings.map((message) => (
              <li key={message}>{message}</li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

/** Compact per-row messages under an input in a table. */
export function DprRowMessages({
  errors,
  warnings,
}: {
  errors: readonly string[];
  warnings: readonly string[];
}) {
  if (errors.length === 0 && warnings.length === 0) return null;
  return (
    <div className="mt-1 space-y-0.5 text-left text-xs">
      {errors.map((message) => (
        <p key={`e-${message}`} className="text-destructive">
          {message}
        </p>
      ))}
      {warnings.map((message) => (
        <p key={`w-${message}`} className="text-amber-700 dark:text-amber-300">
          {message}
        </p>
      ))}
    </div>
  );
}

/**
 * The BOQ line a dialog is about, as a one-row table: SL No, description and unit each in a column
 * of its own, the way every DPR table shows them.
 */
export function DprBoqSummary({
  boqSlNo,
  description,
  unit,
  label = "BOQ line",
  className,
}: {
  boqSlNo?: string;
  description?: string;
  unit?: string;
  /** What the line is: a BOQ line, or one of Site progress's own items. */
  label?: string;
  className?: string;
}) {
  return (
    <div className={cn("overflow-hidden rounded-lg border border-border/60 text-sm", className)}>
      <div className="flex gap-3 bg-muted/40 px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
        <span className="w-16 shrink-0">SL No</span>
        <span className="min-w-0 flex-1">{label}</span>
        <span className="w-20 shrink-0 text-right">Unit</span>
      </div>
      <div className="flex items-start gap-3 px-3 py-2">
        <span className="w-16 shrink-0 truncate font-semibold tabular-nums" title={boqSlNo}>
          {boqSlNo || "—"}
        </span>
        <span className="line-clamp-2 min-w-0 flex-1" title={description}>
          {description || label}
        </span>
        <span className="w-20 shrink-0 truncate text-right text-muted-foreground" title={unit}>
          {unit || "—"}
        </span>
      </div>
    </div>
  );
}

/**
 * A searchable BOQ line picker. A plain Select is unusable over a BOQ of hundreds of lines; this
 * filters on the BOQ number, ERP number and description as you type. `headings` — BOQ rows with
 * no unit, quantity or price, read as captions — follow the lines under "No quantity in the BOQ";
 * picking one calls `onUseHeading` (which makes it a line) before `onChange`.
 */
export function DprBoqPicker({
  items,
  value,
  onChange,
  disabled,
  placeholder = "Choose a BOQ line",
  className,
  ariaLabel,
  compact = false,
  showSlNo = true,
  headings,
  onUseHeading,
}: {
  items: readonly DprBoqItem[];
  /** BOQ rows read as headings that can be picked all the same; listed only with `onUseHeading`. */
  headings?: readonly DprBoqItem[];
  onUseHeading?: (boqItemId: string) => void;
  value: string;
  onChange: (boqItemId: string) => void;
  disabled?: boolean;
  placeholder?: string;
  className?: string;
  ariaLabel?: string;
  /** One line at a table row's height, the description cut short (full text on hover). */
  compact?: boolean;
  /**
   * Show the BOQ SL No in the closed picker. Off where the row already has an SL No column of its
   * own, so the number is never shown twice.
   */
  showSlNo?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const selected = items.find((item) => item.id === value);
  const headingRows = useMemo(() => (onUseHeading ? (headings ?? []) : []), [headings, onUseHeading]);
  const searchText = useMemo(
    () =>
      new Map(
        [...items, ...headingRows].map((item) => [
          item.id,
          `${item.boqSlNo} ${item.erpSlNo ?? ""} ${item.description} ${item.unit} ${item.path ?? ""}`.toLowerCase(),
        ]),
      ),
    [items, headingRows],
  );
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          aria-label={ariaLabel}
          disabled={disabled}
          title={
            selected
              ? `${selected.path ? `${selected.path} › ` : ""}${selected.boqSlNo ? `${selected.boqSlNo} · ` : ""}${selected.description}`
              : undefined
          }
          className={cn(
            compact
              ? "h-8 w-full min-w-0 justify-between gap-2 px-2.5 py-0 text-left font-normal"
              : "h-auto min-h-10 w-full justify-between gap-2 py-1.5 text-left font-normal",
            className,
          )}
        >
          {selected && compact ? (
            <span className="flex min-w-0 flex-1 items-center gap-2 text-sm">
              {showSlNo ? (
                <span className="w-14 shrink-0 truncate font-semibold tabular-nums">
                  {selected.boqSlNo || "—"}
                </span>
              ) : null}
              <span className="min-w-0 flex-1 truncate">{selected.description || "BOQ line"}</span>
            </span>
          ) : selected ? (
            <span className="flex min-w-0 flex-1 items-start gap-2 whitespace-normal text-sm">
              {showSlNo ? (
                <span className="w-14 shrink-0 truncate font-semibold tabular-nums">
                  {selected.boqSlNo || "—"}
                </span>
              ) : null}
              <span className="line-clamp-2 min-w-0 flex-1">{selected.description || "BOQ line"}</span>
            </span>
          ) : (
            <span className="text-muted-foreground">{placeholder}</span>
          )}
          <ChevronsUpDown className="h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[min(32rem,calc(100vw-2rem))] p-0">
        <Command
          filter={(itemId, search) =>
            (searchText.get(itemId) ?? "").includes(search.trim().toLowerCase()) ? 1 : 0
          }
        >
          <CommandInput placeholder="Search by BOQ number or description…" />
          {/* SL No, description and unit as three aligned columns, under their own headings. */}
          <div className="flex items-center gap-2 border-b px-2 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
            <span className="w-4 shrink-0" aria-hidden="true" />
            <span className="w-16 shrink-0">SL No</span>
            <span className="min-w-0 flex-1">Description</span>
            <span className="w-16 shrink-0 text-right">Unit</span>
          </div>
          <CommandList>
            <CommandEmpty>No BOQ line matches.</CommandEmpty>
            <CommandGroup>
              {items.map((item) => (
                <CommandItem
                  key={item.id}
                  value={item.id}
                  onSelect={() => {
                    onChange(item.id);
                    setOpen(false);
                  }}
                  className="items-start gap-2"
                >
                  <Check
                    className={cn(
                      "mt-0.5 h-4 w-4 shrink-0",
                      item.id === value ? "opacity-100" : "opacity-0",
                    )}
                  />
                  <span className="w-16 shrink-0 truncate font-semibold tabular-nums" title={item.boqSlNo}>
                    {item.boqSlNo || "—"}
                  </span>
                  {/* A sub-item sits indented under its parents, with the path on hover. */}
                  <span
                    className="line-clamp-2 min-w-0 flex-1"
                    style={item.depth ? { paddingLeft: `${item.depth * 12}px` } : undefined}
                    title={item.path ? `${item.path} › ${item.description}` : item.description}
                  >
                    {item.depth ? <span className="text-muted-foreground">↳ </span> : null}
                    {item.description || "BOQ line"}
                  </span>
                  <span className="w-16 shrink-0 truncate text-right text-xs text-muted-foreground" title={item.unit}>
                    {item.unit}
                  </span>
                </CommandItem>
              ))}
            </CommandGroup>
            {headingRows.length > 0 ? (
              <CommandGroup heading="No quantity in the BOQ — picking one makes it a line">
                {headingRows.map((item) => (
                  <CommandItem
                    key={item.id}
                    value={item.id}
                    onSelect={() => {
                      onUseHeading?.(item.id);
                      onChange(item.id);
                      setOpen(false);
                    }}
                    className="items-start gap-2"
                  >
                    <Check className="mt-0.5 h-4 w-4 shrink-0 opacity-0" />
                    <span className="w-16 shrink-0 truncate font-semibold tabular-nums" title={item.boqSlNo}>
                      {item.boqSlNo || "—"}
                    </span>
                    <span className="line-clamp-2 min-w-0 flex-1" title={item.description}>
                      {item.description || "BOQ row"}
                    </span>
                    <span className="w-16 shrink-0 truncate text-right text-xs text-muted-foreground">—</span>
                  </CommandItem>
                ))}
              </CommandGroup>
            ) : null}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
