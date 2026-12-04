"use client";

/**
 * The compact, tabular look every Tower Progress settings page shares, from the user's mock-up
 * (activity_settings_tabular_layout.html, 2026-12-04: "make the complete setting page like same
 * design"): thin grey-titled cards holding tables, label / value rows with a grey label column, and
 * small segmented controls. The slim warm top bar and the page switcher live in settings-editor.tsx
 * (SettingsPageFrame), which every settings page renders through.
 */

import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** A compact card: a thin grey title bar, then its table or rows. */
export function ConfigCard({
  title,
  badge,
  note,
  tip,
  actions,
  children,
  className,
}: {
  title: string;
  /** Before the title — a number chip, an icon. */
  badge?: ReactNode;
  /** Right of the title bar, small and muted — a count, what the card sets. */
  note?: ReactNode;
  /** An InfoTip beside the title. */
  tip?: ReactNode;
  /** Right of the title bar, after the note — a small button. */
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("flex min-w-0 flex-col overflow-hidden rounded-lg border border-border/60 bg-card shadow-sm", className)}>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b border-border/60 bg-muted/50 px-3 py-1.5">
        <div className="flex min-w-0 items-center gap-2">
          {badge}
          <h2 className="truncate text-[12px] font-bold tracking-tight">{title}</h2>
          {tip}
        </div>
        {note || actions ? (
          <div className="flex flex-wrap items-center gap-2 text-[11px] font-medium text-muted-foreground">
            {note}
            {actions}
          </div>
        ) : null}
      </div>
      {children}
    </section>
  );
}

/** A label / value table (Table A in the mock-up): wrap ConfigRow rows in it. */
export function ConfigTable({ children, minWidth = "min-w-[540px]" }: { children: ReactNode; minWidth?: string }) {
  return (
    <div className="min-w-0 overflow-x-auto">
      <table className={cn("w-full text-[12.5px]", minWidth)}>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

/** One label / value row: the label in the grey column, the controls beside it. */
export function ConfigRow({
  label,
  tip,
  children,
  invalid,
}: {
  label: ReactNode;
  tip?: ReactNode;
  children: ReactNode;
  /** Outline the row: a refused save names it. */
  invalid?: boolean;
}) {
  return (
    <tr className={cn("border-b border-border/60 last:border-0", invalid && "bg-destructive/5")}>
      <th
        scope="row"
        className="w-36 whitespace-nowrap border-r border-border/60 bg-muted/40 px-2.5 py-1.5 text-left align-middle text-[12px] font-semibold sm:w-48"
      >
        <span className="inline-flex items-center gap-1">
          {label}
          {tip}
        </span>
      </th>
      <td className="px-2.5 py-1.5 align-middle">{children}</td>
    </tr>
  );
}

/** Header cells for a column table, in the compact style. */
export const COMPACT_HEAD_ROW =
  "border-b border-border/60 text-left text-[11px] font-bold uppercase tracking-wide text-muted-foreground";
export const COMPACT_HEAD_CELL = "px-2.5 py-1.5";
export const COMPACT_ROW = "border-b border-border/60 last:border-0 hover:bg-muted/30";
export const COMPACT_CELL = "px-2.5 py-1.5 align-middle";

/** A small segmented control. */
export function Segmented<T extends string>({
  label,
  options,
  value,
  onChange,
  disabled,
}: {
  label: string;
  options: Array<{ value: T; label: string }>;
  value: T;
  onChange: (value: T) => void;
  disabled?: boolean;
}) {
  return (
    <div className="inline-flex max-w-full flex-wrap gap-0.5 rounded-md border border-border/60 bg-muted p-0.5" role="radiogroup" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={value === option.value}
          disabled={disabled}
          onClick={() => onChange(option.value)}
          className={cn(
            "rounded px-2.5 py-0.5 text-[11px] font-semibold transition-colors disabled:cursor-not-allowed",
            value === option.value ? "bg-primary text-primary-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
