"use client";

/**
 * The pieces every report on the Reports screen is built from, after the user's mock-ups
 * (`sel-dpr-reports-manpower-colour`, `sel-dpr-reports-colour`): a gradient icon chip, a figure
 * tile with a tinted corner, a card with its gradient header, a callout in four tones, a pill, and
 * the empty state with its soft glow.
 *
 * Colours are plain hex / rgba — no color-mix(), which Chrome 109 (the Windows 7 PCs) drops
 * silently. Light utility tints (amber-50, rose-50…) are remapped for dark mode by dark-compat.css.
 */

import type { CSSProperties, ReactNode } from "react";
import { AlertCircle, AlertTriangle, CheckCircle2, Check, Info, type LucideIcon } from "lucide-react";
import { InfoTip } from "@/components/shared/info-tip";
import { cn } from "@/lib/utils";

export type DprGradient = readonly [string, string];

/** A rounded square filled with a light-to-dark gradient, an icon in white on it. */
export function DprGradientChip({
  icon: Icon,
  colours,
  className,
  iconClassName,
}: {
  icon: LucideIcon;
  colours: DprGradient;
  className?: string;
  iconClassName?: string;
}) {
  return (
    <span
      className={cn("flex shrink-0 items-center justify-center text-white", className)}
      style={{ backgroundImage: `linear-gradient(140deg, ${colours[0]}, ${colours[1]})` }}
      aria-hidden="true"
    >
      <Icon className={iconClassName} />
    </span>
  );
}

/** A tinted card corner, as the mock-up's tiles have. */
const corner = (rgb: string): CSSProperties => ({
  backgroundImage: `radial-gradient(200px 110px at 100% 0%, rgba(${rgb}, 0.16), transparent 70%)`,
});

/** "#7c3aed" → "124, 58, 237". */
const rgbOf = (hex: string): string => {
  const value = hex.replace("#", "");
  const full = value.length === 3 ? value.replace(/./g, (c) => c + c) : value;
  const n = Number.parseInt(full, 16);
  return `${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}`;
};

const ALERT_TILE = {
  warning: { box: "border-amber-200 bg-gradient-to-br from-amber-50 to-transparent", value: "text-amber-700", icon: "text-amber-600" },
  danger: { box: "border-rose-200 bg-gradient-to-br from-rose-50 to-transparent", value: "text-rose-600", icon: "text-rose-600" },
} as const;

/** One headline figure: icon chip, label, value, and a line on what it is. */
export function DprFigureTile({
  icon,
  colours,
  label,
  value,
  detail,
  alert,
  valueClassName,
}: {
  icon: LucideIcon;
  colours: DprGradient;
  label: string;
  value: ReactNode;
  detail: ReactNode;
  /** Draws the tile in a status tone, with an icon beside the detail so it is never colour alone. */
  alert?: "warning" | "danger";
  valueClassName?: string;
}) {
  const tone = alert ? ALERT_TILE[alert] : null;
  return (
    // On a phone, two to a row and light (the user, 2026-11-27: "heavy size cards and letters"): no
    // icon chip, a smaller figure, and the line under it on up to two lines.
    <div
      className={cn(
        "flex min-w-0 items-center gap-3 rounded-xl border bg-card p-2.5 shadow-sm sm:rounded-2xl sm:p-4",
        tone ? tone.box : "border-border/60",
      )}
      style={tone ? undefined : corner(rgbOf(colours[1]))}
    >
      <DprGradientChip
        icon={icon}
        colours={colours}
        className="hidden h-[46px] w-[46px] rounded-[15px] shadow-md sm:flex"
        iconClassName="h-[21px] w-[21px]"
      />
      <div className="min-w-0">
        <small className="block truncate text-[10px] font-bold uppercase tracking-wide text-muted-foreground sm:text-[11.5px]">
          {label}
        </small>
        <b
          className={cn(
            "block truncate text-lg font-extrabold leading-tight tracking-tight sm:text-[28px]",
            tone?.value,
            valueClassName,
          )}
        >
          {value}
        </b>
        <span className="line-clamp-2 text-[10.5px] font-semibold leading-snug text-muted-foreground sm:line-clamp-none sm:block sm:truncate sm:text-xs">
          {tone ? (
            <AlertTriangle className={cn("mr-1 inline h-3 w-3 align-[-1px]", tone.icon)} aria-label="Needs attention" />
          ) : null}
          {detail}
        </span>
      </div>
    </div>
  );
}

/** The row of figure tiles: four across on a wide screen, two on a tablet and on a phone. */
/**
 * Figures in one slim strip — a dot and a label, the figure, a line under it — in place of a row of
 * large tiles (the user, 2026-12-15, of those tiles: "this taking so much space design accordingly").
 * Two to a row on a phone, four from sm (two figures stay two; three stack on a phone, three across
 * from sm), and eight in one row from 2xl.
 */
export function DprStatStrip({ label, columns = 4, children }: { label: string; columns?: 2 | 3 | 4 | 6 | 8; children: ReactNode }) {
  return (
    <section
      aria-label={label}
      className={cn(
        "grid gap-px overflow-hidden rounded-2xl border border-border/60 bg-border/60 shadow-sm",
        // Three stack on a phone, rather than leave a hole beside the third.
        columns === 3 ? "grid-cols-1 sm:grid-cols-3" : "grid-cols-2",
        (columns === 4 || columns === 8) && "sm:grid-cols-4",
        columns === 6 && "sm:grid-cols-3 2xl:grid-cols-6",
        columns === 8 && "2xl:grid-cols-8",
      )}
    >
      {children}
    </section>
  );
}

/** One figure of a `DprStatStrip`. A detail given as text is shown whole on hover. */
export function DprStat({
  label,
  value,
  detail,
  accent,
  valueClassName,
}: {
  label: string;
  value: ReactNode;
  detail?: ReactNode;
  /** The dot's colour — decorative; the label says what the figure is. */
  accent: string;
  valueClassName?: string;
}) {
  return (
    <div className="min-w-0 bg-card px-3 py-2 sm:px-3.5">
      <div className="flex min-w-0 items-center gap-1.5 text-[10.5px] font-bold uppercase tracking-wide text-muted-foreground">
        <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: accent }} aria-hidden="true" />
        <span className="truncate" title={label}>
          {label}
        </span>
      </div>
      <div className={cn("mt-0.5 truncate text-lg font-extrabold leading-tight tabular-nums", valueClassName)}>{value}</div>
      {detail !== undefined ? (
        <div className="truncate text-[11px] text-muted-foreground" title={typeof detail === "string" ? detail : undefined}>
          {detail}
        </div>
      ) : null}
    </div>
  );
}

export function DprFigureRow({ children, columns = 4 }: { children: ReactNode; columns?: 2 | 4 }) {
  return (
    <section
      className={cn(
        "grid grid-cols-2 gap-2 sm:gap-3",
        columns === 4 ? "xl:grid-cols-4" : "",
      )}
    >
      {children}
    </section>
  );
}

/** A report card: a gradient-tinted header (chip, title, subtitle, and anything at its right), then the body. */
export function DprReportCard({
  icon,
  colours,
  title,
  subtitle,
  aside,
  children,
  className,
}: {
  icon: LucideIcon;
  colours: DprGradient;
  title: string;
  subtitle?: string;
  aside?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("min-w-0 overflow-hidden rounded-2xl border border-border/60 bg-card shadow-sm", className)}>
      <div className="flex flex-wrap items-center gap-2.5 border-b border-border/60 bg-gradient-to-r from-violet-50 to-transparent px-4 py-3 sm:px-5">
        <DprGradientChip icon={icon} colours={colours} className="h-[30px] w-[30px] rounded-[10px]" iconClassName="h-[15px] w-[15px]" />
        {/* `basis-[10rem]`: the title keeps its line — a wide aside (a chart's legend) wraps under
            it on a phone instead of squeezing it to a word a line; a small pill still fits beside. */}
        <div className="min-w-0 flex-1 basis-[10rem]">
          <b className="block text-sm leading-tight">{title}</b>
          {subtitle ? (
            <small className="block truncate text-[11.5px] text-muted-foreground" title={subtitle}>
              {subtitle}
            </small>
          ) : null}
        </div>
        {/* On a phone the aside wraps under the title and keeps within the card; from sm up it
            holds its own width at the right. */}
        {aside ? <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2 sm:shrink-0">{aside}</div> : null}
      </div>
      {children}
    </section>
  );
}

const CALLOUT = {
  danger: { box: "border-rose-200 bg-gradient-to-r from-rose-50 to-transparent", chip: "bg-rose-600", title: "text-rose-900", icon: AlertCircle },
  warning: { box: "border-amber-200 bg-gradient-to-r from-amber-50 to-transparent", chip: "bg-amber-600", title: "text-amber-900", icon: AlertTriangle },
  success: { box: "border-emerald-200 bg-gradient-to-r from-emerald-50 to-transparent", chip: "bg-emerald-600", title: "text-emerald-900", icon: CheckCircle2 },
  info: { box: "border-slate-200 bg-slate-50", chip: "bg-slate-500", title: "text-slate-700", icon: Info },
} as const;

export type DprCalloutTone = keyof typeof CALLOUT;

/** A finding of a "Worth checking" list. */
export interface DprFinding {
  key: string;
  tone: DprCalloutTone;
  title: string;
  detail: string;
  /** Short text before the title — the SL No a finding is about ("5", "R1"). */
  mark?: string;
  /** A small button at the end of the line ("Show these 3 lines"). */
  action?: ReactNode;
}

const FINDING_TEXT: Record<DprCalloutTone, string> = {
  danger: "text-rose-600",
  warning: "text-amber-600",
  success: "text-emerald-600",
  info: "text-slate-500",
};

/**
 * "Worth checking" as a slim list — one line per finding: its icon, its title, what it means (whole
 * on hover) and an optional action — in place of a grid of large callouts (the user, 2026-12-15:
 * "this taking so much space design accordingly"). With nothing to report, one line says so.
 */
export function DprFindingsList({
  findings,
  empty,
  title = "Worth checking",
  info,
  total,
}: {
  findings: readonly DprFinding[];
  /** What a clean result means, said on one line. */
  empty: string;
  title?: string;
  /** What the findings are drawn from, behind an (i) beside the title. */
  info?: ReactNode;
  /** How many there are in all, when only the first of them are given. */
  total?: number;
}) {
  return (
    <section aria-label={title} className="overflow-hidden rounded-2xl border border-border/60 bg-card shadow-sm">
      <div className="flex items-center gap-2 border-b border-border/60 bg-gradient-to-r from-amber-50 to-transparent px-4 py-2">
        <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
        <span className="text-sm font-bold">{title}</span>
        {info ? <InfoTip label={`About ${title.toLowerCase()}`}>{info}</InfoTip> : null}
        <span className="text-xs text-muted-foreground">
          {findings.length === 0
            ? "nothing stands out"
            : total !== undefined && total > findings.length
              ? `${findings.length} of ${total} findings`
              : `${findings.length} finding${findings.length === 1 ? "" : "s"}`}
        </span>
      </div>
      {findings.length === 0 ? (
        <p className="flex items-center gap-2 px-4 py-2.5 text-[12.5px] text-muted-foreground">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
          {empty}
        </p>
      ) : (
        <ul className="divide-y divide-border/60">
          {findings.map((finding) => {
            const Icon = CALLOUT[finding.tone].icon;
            return (
              <li key={finding.key} className="flex flex-wrap items-center gap-x-2.5 gap-y-1 px-4 py-2 text-[12.5px] md:flex-nowrap">
                <Icon className={cn("h-4 w-4 shrink-0", FINDING_TEXT[finding.tone])} aria-hidden="true" />
                {finding.mark ? (
                  <span className="max-w-[5rem] shrink-0 truncate rounded-md bg-muted px-1.5 py-px text-[11px] font-extrabold tabular-nums">
                    {finding.mark}
                  </span>
                ) : null}
                <span className="min-w-0 font-semibold md:max-w-[45%] md:shrink-0 md:truncate" title={finding.title}>
                  {finding.title}
                </span>
                <span className="min-w-0 basis-full truncate text-muted-foreground md:basis-auto md:flex-1" title={finding.detail}>
                  {finding.detail}
                </span>
                {finding.action ?? null}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

/** A finding worth reading: a toned icon chip, a bold line, what it means, and an optional action. */
export function DprReportCallout({
  tone,
  title,
  children,
  action,
  mark,
}: {
  tone: DprCalloutTone;
  title: ReactNode;
  children?: ReactNode;
  action?: ReactNode;
  /** Short text in the chip instead of the tone's icon — the SL No a finding is about ("5", "R1"). */
  mark?: string;
}) {
  const style = CALLOUT[tone];
  return (
    <div className={cn("flex items-start gap-2.5 rounded-2xl border px-3 py-2.5 text-[12.5px]", style.box)}>
      <span
        className={cn(
          "flex h-[26px] min-w-[26px] max-w-[4.5rem] shrink-0 items-center justify-center rounded-lg px-1 text-white",
          style.chip,
        )}
        aria-hidden="true"
        title={mark}
      >
        {mark ? (
          <span className="truncate text-[11px] font-extrabold tabular-nums">{mark}</span>
        ) : (
          <style.icon className="h-[15px] w-[15px]" />
        )}
      </span>
      <div className="min-w-0 flex-1">
        <b className={cn("block", style.title)}>{title}</b>
        {children ? <span className="text-muted-foreground">{children}</span> : null}
        {action ? <div className="mt-1.5">{action}</div> : null}
      </div>
    </div>
  );
}

/**
 * A BOQ line's SL No as a small gradient pill. The colour is decorative and follows the line (a
 * hash of `seed`, its id), never its row — so a line keeps its colour when a table is sorted or
 * filtered. Mid-to-dark steps, so the white text stays readable at 11.5px.
 */
const SL_GRADIENTS = [
  ["#8b5cf6", "#6d28d9"],
  ["#3b82f6", "#1d4ed8"],
  ["#10b981", "#047857"],
  ["#f97316", "#c2410c"],
  ["#ec4899", "#be185d"],
  ["#06b6d4", "#0e7490"],
] as const;

export function dprSlGradient(seed: string): DprGradient {
  let hash = 0;
  for (let index = 0; index < seed.length; index += 1) hash = (hash * 31 + seed.charCodeAt(index)) | 0;
  return SL_GRADIENTS[Math.abs(hash) % SL_GRADIENTS.length];
}

/**
 * The width (px) of a table's SL No column that shows every SL No in full — a sub-item's
 * "27.1.1.2" as well as "5": the cell's and the pill's padding plus about 7.2px a character at the
 * pill's size; never narrower than the usual 72px, never wider than 168px (past that the pill
 * truncates, with the whole number on hover). Set it as the column's `style={{ width }}`.
 */
export function dprSlNoColumnWidth(slNos: Iterable<string | null | undefined>, minimum = 72): number {
  let longest = 0;
  for (const slNo of slNos) longest = Math.max(longest, String(slNo ?? "").trim().length);
  return Math.min(168, Math.max(minimum, 48 + Math.ceil(longest * 7.2)));
}

export function DprSlNoPill({ slNo, seed, className }: { slNo: string; seed: string; className?: string }) {
  const [from, to] = dprSlGradient(seed);
  return (
    <span
      className={cn(
        "keep-light inline-block min-w-[38px] max-w-full truncate rounded-lg px-2 py-0.5 text-center align-middle text-[11.5px] font-extrabold tabular-nums text-white",
        className,
      )}
      style={{ backgroundImage: `linear-gradient(140deg, ${from}, ${to})` }}
      title={slNo}
    >
      {slNo || "—"}
    </span>
  );
}

const PILL = {
  warning: "bg-amber-100 text-amber-800",
  danger: "bg-rose-100 text-rose-700",
  success: "bg-emerald-100 text-emerald-700",
  neutral: "bg-muted text-muted-foreground",
} as const;

/** A small count beside a card's title: "0 recorded", "3 hrs". */
export function DprReportPill({ tone, children }: { tone: keyof typeof PILL; children: ReactNode }) {
  return (
    <span className={cn("whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-extrabold tabular-nums", PILL[tone])}>
      {children}
    </span>
  );
}

/**
 * A report with nothing in it yet: a large chip over a soft two-colour glow, what would show here,
 * and optionally an "All clear" mark or the steps that fill it.
 */
export function DprReportZero({
  icon,
  colours,
  glow,
  title,
  text,
  clear,
  steps,
}: {
  icon: LucideIcon;
  colours: DprGradient;
  /** Two light tints for the glow behind the chip, as rgba. */
  glow: readonly [string, string];
  title: string;
  text?: string;
  /** An emerald "All clear"-style mark under the title, for a report where nothing is good news. */
  clear?: string;
  steps?: ReadonlyArray<{ text: string; colours: readonly [string, string, string] }>;
}) {
  return (
    <div>
      {/* Lighter on a phone: less air, a smaller chip. */}
      <div className="relative overflow-hidden px-4 pb-6 pt-7 text-center text-muted-foreground sm:px-5 sm:pb-10 sm:pt-11">
        <div
          className="pointer-events-none absolute inset-x-[-10%] top-[-40%] h-[120%] opacity-50"
          style={{
            backgroundImage: `radial-gradient(closest-side, ${glow[0]}, transparent), radial-gradient(closest-side at 70% 60%, ${glow[1]}, transparent)`,
          }}
          aria-hidden="true"
        />
        <div className="relative">
          <DprGradientChip
            icon={icon}
            colours={colours}
            className="mx-auto mb-2.5 h-12 w-12 rounded-2xl shadow-lg sm:mb-3 sm:h-[66px] sm:w-[66px] sm:rounded-[20px]"
            iconClassName="h-6 w-6 sm:h-7 sm:w-7"
          />
          <b className="mb-1 block text-[15px] text-foreground sm:text-base">{title}</b>
          {text ? <p className="mx-auto max-w-[360px] text-[12.5px] sm:text-[13px]">{text}</p> : null}
          {clear ? (
            <span className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-emerald-100 px-3 py-1 text-xs font-extrabold text-emerald-700">
              <Check className="h-3.5 w-3.5" aria-hidden="true" />
              {clear}
            </span>
          ) : null}
        </div>
      </div>
      {steps?.length ? (
        <ol className="grid grid-cols-1 gap-2 px-4 pb-4 sm:gap-3 sm:px-5 sm:pb-5 md:grid-cols-3">
          {steps.map((step, index) => (
            <li
              key={step.text}
              className="flex items-center gap-2.5 rounded-[14px] border px-3 py-2.5 text-[12.5px] font-semibold text-muted-foreground sm:px-3.5 sm:py-3"
              style={{ backgroundImage: `linear-gradient(135deg, ${step.colours[0]}, transparent)`, borderColor: step.colours[1] }}
            >
              <i
                className="flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-[9px] font-extrabold not-italic text-white"
                style={{ backgroundColor: step.colours[2] }}
              >
                {index + 1}
              </i>
              {step.text}
            </li>
          ))}
        </ol>
      ) : null}
    </div>
  );
}
