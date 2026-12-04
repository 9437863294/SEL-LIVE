"use client";

/**
 * The building blocks of the redesigned Tower Progress screens (dashboard, register, tower, activity,
 * verify), in the same language as the Project Management / Daily Progress mock-ups: a gradient
 * headline band (TowerProgressHero), figure tiles with a tinted corner, and section cards with a
 * gradient icon chip, a bold title and a count pill.
 *
 * The figure tiles, pills and callouts are Daily Progress's own (reports-parts.tsx), so the two
 * modules read as one; only the section card is Tower Progress's, tinted orange instead of violet.
 * Colours are plain hex — no color-mix(), which Chrome 109 (the Windows 7 PCs) drops silently.
 */

import { Children, type ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { InfoTip } from "@/components/shared/info-tip";
import {
  formatCustomFieldValue,
  type TowerCustomFieldDef,
  type TowerCustomFieldValues,
} from "@/lib/project-management-tower-progress";
import {
  DprGradientChip,
  type DprGradient,
} from "@/components/project-management/dpr/reports-parts";

export {
  DprFigureTile as TpFigureTile,
  DprReportCallout as TpCallout,
  DprReportPill as TpPill,
} from "@/components/project-management/dpr/reports-parts";

/** Icon-chip gradients, light step to dark step. */
export const TP_COLOURS = {
  ember: ["#f97316", "#be123c"],
  amber: ["#f59e0b", "#b45309"],
  emerald: ["#10b981", "#047857"],
  rose: ["#f43f5e", "#be123c"],
  sky: ["#0ea5e9", "#0369a1"],
  violet: ["#8b5cf6", "#6d28d9"],
  indigo: ["#6366f1", "#4338ca"],
  teal: ["#14b8a6", "#0f766e"],
  slate: ["#64748b", "#334155"],
} as const satisfies Record<string, DprGradient>;

/**
 * Where each of five tiles sits, so the grid never shows a hole (the dashboard's five figures sat
 * 3 + 2 beside an empty slot — the user, 2026-12-04: "this part not looks good"): 2 + 2 + 1 with the
 * last one across on a phone, 3 + 2 with the second row's two wider on a laptop, all five in a row on
 * a wide screen.
 */
const FIVE_TILE_SPANS = [
  "lg:col-span-2 2xl:col-span-1",
  "lg:col-span-2 2xl:col-span-1",
  "lg:col-span-2 2xl:col-span-1",
  "lg:col-span-3 2xl:col-span-1",
  "col-span-2 lg:col-span-3 2xl:col-span-1",
];

/**
 * A row of figure tiles: two to a row on a phone, three on a laptop, all of them in one row on a
 * wide screen when there are six or fewer. Five are laid out with FIVE_TILE_SPANS.
 */
export function TpFigureRow({ children, count }: { children: ReactNode; count: number }) {
  if (count === 5) {
    return (
      <section className="grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-6 2xl:grid-cols-5">
        {Children.toArray(children).map((child, index) => (
          // A one-cell grid, so the tile inside stretches to its row's height.
          <div key={index} className={cn("grid min-w-0", FIVE_TILE_SPANS[index])}>
            {child}
          </div>
        ))}
      </section>
    );
  }
  return (
    <section
      className={cn(
        "grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-3",
        count >= 6 ? "2xl:grid-cols-6" : count === 4 ? "xl:grid-cols-4" : "",
      )}
    >
      {children}
    </section>
  );
}

/**
 * A section card: an orange-tinted header with its icon chip, title, an optional count pill and (i)
 * tip, and anything at its right (actions, a filter); then the body.
 */
export function TpCard({
  icon,
  colours = TP_COLOURS.ember,
  title,
  pill,
  tip,
  aside,
  children,
  className,
}: {
  icon: LucideIcon;
  colours?: DprGradient;
  title: string;
  pill?: ReactNode;
  tip?: ReactNode;
  aside?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      className={cn(
        "min-w-0 overflow-hidden rounded-2xl border border-border/60 bg-card shadow-sm",
        className,
      )}
    >
      <div className="flex flex-wrap items-center gap-2.5 border-b border-border/60 bg-gradient-to-r from-orange-50 to-transparent px-4 py-3 sm:px-5">
        <DprGradientChip
          icon={icon}
          colours={colours}
          className="h-[30px] w-[30px] rounded-[10px]"
          iconClassName="h-[15px] w-[15px]"
        />
        <div className="flex min-w-0 flex-1 basis-[10rem] items-center gap-2">
          <b className="truncate text-sm leading-tight">{title}</b>
          {pill}
          {tip ? <InfoTip label={`About “${title}”`}>{tip}</InfoTip> : null}
        </div>
        {aside ? (
          <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2 sm:shrink-0">{aside}</div>
        ) : null}
      </div>
      {children}
    </section>
  );
}

/**
 * The same heading as a section card, without the card — for a register, whose rows are cards of
 * their own on a phone (a card inside a card is only a thicker border) and a framed table from `sm`.
 */
export function TpSectionHeading({
  icon,
  colours = TP_COLOURS.ember,
  title,
  pill,
  tip,
  aside,
}: {
  icon: LucideIcon;
  colours?: DprGradient;
  title: string;
  pill?: ReactNode;
  tip?: ReactNode;
  aside?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2.5">
      <DprGradientChip
        icon={icon}
        colours={colours}
        className="h-[30px] w-[30px] rounded-[10px]"
        iconClassName="h-[15px] w-[15px]"
      />
      <div className="flex min-w-0 flex-1 basis-[10rem] items-center gap-2">
        <h2 className="truncate text-base font-extrabold leading-tight tracking-tight">{title}</h2>
        {pill}
        {tip ? <InfoTip label={`About “${title}”`}>{tip}</InfoTip> : null}
      </div>
      {aside ? (
        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2 sm:shrink-0">{aside}</div>
      ) : null}
    </div>
  );
}

/** A small rounded square in an activity's own accent (its Tailwind gradient classes). */
export function ActivityAccentChip({
  accent,
  icon: Icon,
  className,
}: {
  accent: string;
  icon: LucideIcon;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "keep-light flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] bg-gradient-to-br text-white shadow-sm",
        accent,
        className,
      )}
      aria-hidden="true"
    >
      <Icon className="h-4 w-4" />
    </span>
  );
}

/**
 * An activity's progress-field values as small "Label: value" chips (Settings › Activities). Fields
 * with nothing recorded are left out; nothing at all renders nothing.
 */
export function ProgressFieldChips({
  fields,
  values,
  className,
}: {
  fields: readonly TowerCustomFieldDef[];
  values: TowerCustomFieldValues | undefined;
  className?: string;
}) {
  const shown = fields
    .filter((entry) => entry.enabled)
    .map((entry) => ({ entry, text: formatCustomFieldValue(entry, values?.[entry.id]) }))
    .filter((item) => item.text);
  if (!shown.length) return null;
  return (
    <div className={cn("flex flex-wrap gap-1", className)}>
      {shown.map(({ entry, text }) => (
        <span
          key={entry.id}
          className="inline-flex max-w-full items-center gap-1 rounded-md border border-border/60 bg-muted px-1.5 py-0.5 text-[11px]"
        >
          <span className="shrink-0 text-muted-foreground">{entry.label}:</span>
          <span className="truncate font-semibold">{text}</span>
        </span>
      ))}
    </div>
  );
}

/** A translucent chip on the headline band (a tower's details, a sibling activity). */
export function HeroChip({
  children,
  active,
  className,
}: {
  children: ReactNode;
  active?: boolean;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex max-w-full items-center gap-1 truncate rounded-full border px-2.5 py-1 text-[11.5px] font-bold",
        active ? "border-white bg-white text-orange-800" : "border-white/30 bg-white/10 text-white",
        className,
      )}
    >
      {children}
    </span>
  );
}
