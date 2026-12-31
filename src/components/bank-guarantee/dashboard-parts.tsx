"use client";

/**
 * What the BG dashboard's cards are drawn with. The card's frame, the split bar and the lines for
 * parts with nothing to show are the app's own (Bill Tracking, Project Dashboard).
 */

import Link from "next/link";
import type { ReactNode } from "react";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  CircleAlert,
  Info,
} from "lucide-react";
import { SplitBar, sliceColour } from "@/components/project-dashboard/parts";
import { InfoTip } from "@/components/shared/info-tip";
import {
  foldBGLines,
  type BGAttention,
  type BGLine,
} from "@/lib/bank-guarantee-dashboard";
import { cn } from "@/lib/utils";

/** The one hue of a single measure. */
const BLUE = sliceColour(0);

export const bgs = (count: number) =>
  `${count.toLocaleString("en-IN")} ${count === 1 ? "BG" : "BGs"}`;

/** The figure a card is about, and what it is. */
export const Headline = ({
  figure,
  unit,
  title,
}: {
  figure: ReactNode;
  unit: ReactNode;
  /** The whole amount, on hover. */
  title?: string;
}) => (
  <p className="min-w-0">
    <span
      className="text-xl font-semibold leading-tight tabular-nums"
      title={title}
    >
      {figure}
    </span>{" "}
    <span className="text-sm text-muted-foreground">{unit}</span>
  </p>
);

export interface BGFact {
  label: string;
  value: ReactNode;
  tone?: "danger" | "warning";
  title?: string;
}
/** Up to four short facts along the foot of a card. */
export const Facts = ({ facts }: { facts: BGFact[] }) => (
  <dl
    className={cn(
      "mt-auto grid gap-x-3 gap-y-2 border-t border-slate-100 pt-3",
      facts.length === 4
        ? "grid-cols-2 sm:grid-cols-4"
        : facts.length === 3
          ? "grid-cols-3"
          : "grid-cols-2",
    )}
  >
    {facts.map((fact) => (
      <div key={fact.label} className="min-w-0" title={fact.title}>
        <dt className="text-xs leading-tight text-muted-foreground">
          {fact.label}
        </dt>
        <dd
          className={cn(
            "mt-0.5 text-sm font-semibold tabular-nums",
            fact.tone === "danger" && "text-rose-700",
            fact.tone === "warning" && "text-amber-700",
          )}
        >
          {fact.value}
        </dd>
      </div>
    ))}
  </dl>
);

/** One whole by what it is made of, three named and the rest together. */
export const Split = ({
  lines,
  value,
  size = (line) => line.amount,
}: {
  lines: BGLine[];
  value: (line: BGLine) => ReactNode;
  size?: (line: BGLine) => number;
}) => (
  <SplitBar
    slices={foldBGLines(
      lines.filter((line) => size(line) > 0),
      4,
    ).map((line, index) => ({
      label: line.label,
      size: size(line),
      value: value(line),
      className: sliceColour(index),
    }))}
  />
);

/**
 * A line for each name with its bar under it, so a long project name is read whole. With `onPick` a
 * line narrows the whole dashboard to itself, and pressed again lets go.
 */
export function BarRows({
  lines,
  measure,
  value,
  note,
  colour,
  onPick,
  picked,
}: {
  lines: BGLine[];
  measure: "amount" | "count";
  value: (line: BGLine) => ReactNode;
  note?: (line: BGLine) => ReactNode;
  colour?: (line: BGLine) => string | undefined;
  onPick?: (key: string) => void;
  picked?: string;
}) {
  const most = Math.max(...lines.map((line) => line[measure]), 0);
  return (
    <ul className="space-y-2.5">
      {lines.map((line) => {
        const beside = note?.(line);
        const row = (
          <>
            <span className="flex items-baseline justify-between gap-3 text-xs">
              <span className="min-w-0 truncate" title={line.label}>
                {line.label}
              </span>
              <span className="shrink-0 tabular-nums">
                <span className="font-semibold">{value(line)}</span>
                {beside && (
                  <span className="ml-1.5 text-muted-foreground">{beside}</span>
                )}
              </span>
            </span>
            <span
              className="mt-1 block h-2 overflow-hidden rounded-full bg-slate-100"
              aria-hidden="true"
            >
              <span
                className={cn(
                  "block h-full rounded-full",
                  colour?.(line) ?? BLUE,
                )}
                style={{
                  width: `${most ? Math.max(line[measure] ? 1.5 : 0, (line[measure] / most) * 100) : 0}%`,
                }}
              />
            </span>
          </>
        );
        return (
          <li key={line.key || line.label}>
            {onPick && line.key ? (
              <button
                type="button"
                aria-pressed={picked === line.key}
                title={
                  picked === line.key
                    ? "Show everything again"
                    : `Show only ${line.label}`
                }
                className="-mx-1.5 block w-[calc(100%+0.75rem)] rounded-md px-1.5 py-0.5 text-left hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                onClick={() => onPick(picked === line.key ? "" : line.key)}
              >
                {row}
              </button>
            ) : (
              <div className="py-0.5">{row}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

export interface LimitRow {
  id: string;
  name: string;
  sanctioned: number;
  bg: number;
  lc: number;
  reserved: number;
  available: number;
  over: number;
  validText?: string;
  lapsed: boolean;
}
const USES = [
  ["bg", "BGs"],
  ["lc", "LCs"],
  ["reserved", "Reserved"],
] as const;
/** Each bank's limit as one bar: what is used, and by what; the rest of the bar is free. */
export function LimitRows({
  rows,
  short,
  full,
}: {
  rows: LimitRow[];
  short: (value: number) => string;
  full: (value: number) => string;
}) {
  const uses = USES.filter(([key]) => rows.some((row) => row[key] > 0));
  return (
    <>
      <ul className="space-y-3">
        {rows.map((row) => {
          const whole = Math.max(
            row.sanctioned,
            row.bg + row.lc + row.reserved,
            1,
          );
          return (
            <li key={row.id}>
              <div className="flex items-baseline justify-between gap-3 text-xs">
                <span className="min-w-0 truncate" title={row.name}>
                  {row.name}
                </span>
                <span
                  className="shrink-0 tabular-nums"
                  title={`${full(row.available)} of ${full(row.sanctioned)}`}
                >
                  {row.over > 0 ? (
                    <span className="font-semibold text-rose-700">
                      {short(row.over)} over
                    </span>
                  ) : (
                    <span className="font-semibold">
                      {short(row.available)} free
                    </span>
                  )}
                  <span className="ml-1.5 text-muted-foreground">
                    of {short(row.sanctioned)}
                  </span>
                </span>
              </div>
              <div
                className="mt-1 flex h-2.5 gap-0.5 overflow-hidden rounded-full bg-slate-100"
                aria-hidden="true"
              >
                {uses.map(([key], index) =>
                  row[key] > 0 ? (
                    <span
                      key={key}
                      className={cn("block h-full min-w-1", sliceColour(index))}
                      style={{ width: `${(row[key] / whole) * 100}%` }}
                    />
                  ) : null,
                )}
              </div>
              {row.validText && (
                <p
                  className={cn(
                    "mt-1 text-[11px]",
                    row.lapsed ? "text-rose-700" : "text-muted-foreground",
                  )}
                >
                  {row.validText}
                </p>
              )}
            </li>
          );
        })}
      </ul>
      {uses.length > 0 && (
        <ul className="mt-auto flex flex-wrap gap-x-4 gap-y-1 border-t border-slate-100 pt-3 text-xs">
          {uses.map(([key, label], index) => {
            const total = rows.reduce((sum, row) => sum + row[key], 0);
            return (
              <li key={key} className="flex items-center gap-1.5">
                <span
                  className={cn("h-2 w-2 rounded-full", sliceColour(index))}
                  aria-hidden="true"
                />
                <span className="text-muted-foreground">{label}</span>
                <span
                  className="font-semibold tabular-nums"
                  title={full(total)}
                >
                  {short(total)}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}

const TONE = {
  danger: { icon: CircleAlert, text: "text-rose-600" },
  warning: { icon: AlertTriangle, text: "text-amber-600" },
  info: { icon: Info, text: "text-slate-500" },
} as const;
/** What needs somebody, a line each, with the way to it for those who may open that page. */
export const AttentionList = ({
  title,
  items,
  mayOpen,
}: {
  title: string;
  items: BGAttention[];
  mayOpen: (resource: string) => boolean;
}) => (
  <section
    aria-label={title}
    className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm"
  >
    <header className="flex items-center gap-1.5 border-b border-slate-100 px-4 py-2.5">
      <h2 className="text-sm font-semibold text-slate-800">{title}</h2>
      <InfoTip label={`About “${title}”`}>
        Worked out from the records each time the page opens. Open shows the
        records a line counts.
      </InfoTip>
      {items.length > 0 && (
        <span className="ml-auto text-xs text-muted-foreground">
          {items.length}
        </span>
      )}
    </header>
    {items.length === 0 ? (
      <p className="flex items-center gap-2 px-4 py-2.5 text-[12.5px] text-muted-foreground">
        <CheckCircle2
          className="h-4 w-4 shrink-0 text-emerald-600"
          aria-hidden="true"
        />
        Nothing needs attention.
      </p>
    ) : (
      <ul className="grid grid-cols-1 gap-px bg-slate-100 xl:grid-cols-2">
        {items.map((item, index) => {
          const { icon: Icon, text } = TONE[item.tone];
          return (
            <li
              key={item.key}
              className={cn(
                "flex min-w-0 items-center gap-2.5 bg-white px-4 py-2 text-[12.5px]",
                items.length % 2 === 1 &&
                  index === items.length - 1 &&
                  "xl:col-span-2",
              )}
            >
              <Icon
                className={cn("h-4 w-4 shrink-0", text)}
                aria-hidden="true"
              />
              <span className="min-w-0 flex-1">
                <span className="font-semibold">{item.title}</span>{" "}
                <span className="text-muted-foreground">{item.detail}</span>
              </span>
              {mayOpen(item.resource) && (
                <Link
                  href={item.href}
                  aria-label={`Open: ${item.title}`}
                  className="inline-flex shrink-0 items-center gap-1 font-medium text-emerald-700 hover:underline"
                >
                  Open
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              )}
            </li>
          );
        })}
      </ul>
    )}
  </section>
);
