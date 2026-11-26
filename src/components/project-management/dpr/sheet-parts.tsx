"use client";

/**
 * The DPR sheet's parts, shared by Record progress (`entry-view.tsx`) and Site daily entry
 * (`site-entry-view.tsx`), so the site keeps its diary exactly as the sheet does (the user,
 * 2026-11-26, of the sheet's Manpower, Plant and equipment, Lost time and Weather: "keep all of
 * this things over here").
 *
 * The small parts — tinted cards and tiles, configured-list picks, − / + steppers, the trade and
 * plant colours — and the whole Weather tile, Manpower card, Plant and equipment card, and Lost
 * time, hindrances and remarks card. Props only: each screen keeps its own state as typed text and
 * takes the edits back.
 */

import { useMemo, type ReactNode } from "react";
import {
  AlertCircle,
  AlertTriangle,
  Anchor,
  BrickWall,
  Clock,
  Cloud,
  CloudRain,
  CloudSun,
  Construction,
  Flame,
  Hammer,
  HardHat,
  MessageSquare,
  Minus,
  PaintRoller,
  Plus,
  Sun,
  ThermometerSun,
  Tractor,
  Trash2,
  Truck,
  User,
  Users,
  Wrench,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { dprNumber } from "@/lib/project-management-dpr";
import { DprFieldLabel, formatQty } from "@/components/project-management/dpr/dpr-shell";
import {
  DprGradientChip,
  DprReportPill,
  DprReportZero,
  type DprGradient,
} from "@/components/project-management/dpr/reports-parts";
import { InfoTip } from "@/components/shared/info-tip";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

/* ── Colour ─────────────────────────────────────────────────────────────────────────────────── */

export interface DprTradeColour {
  /** The palette slot: the share bar and legend. */
  light: string;
  /** Darker steps of the same hue for the avatar chip, so its white icon stays readable. */
  card: DprGradient;
}

/**
 * The Reports screen's trade palette (the dataviz reference categorical order), so a trade wears
 * the same colour here as in the manpower report. Slots follow `dprTradeOrder`.
 */
const TRADE_SLOTS: readonly DprTradeColour[] = [
  { light: "#2a78d6", card: ["#2a78d6", "#1c5cab"] },
  { light: "#eb6834", card: ["#d9572a", "#a8401b"] },
  { light: "#1baf7a", card: ["#15936a", "#0d6b4c"] },
  { light: "#eda100", card: ["#b97d00", "#8a5c00"] },
  { light: "#e87ba4", card: ["#c95a85", "#9c3a62"] },
  { light: "#008300", card: ["#0a8a0a", "#006100"] },
  { light: "#6250d6", card: ["#6250d6", "#4535a8"] },
  { light: "#e34948", card: ["#d63c3b", "#a82a29"] },
];
const TRADE_OTHER: DprTradeColour = { light: "#94a3b8", card: ["#64748b", "#475569"] };

/** A colour per trade, by its place in `order` (the register's trade order, then any new trade). */
export function dprTradeColourOf(order: readonly string[]): (trade: string) => DprTradeColour {
  const slot = new Map(order.map((trade, index) => [trade.toLowerCase(), index]));
  return (trade: string) => {
    const index = slot.get(trade.trim().toLowerCase());
    return index === undefined ? TRADE_OTHER : (TRADE_SLOTS[index] ?? TRADE_OTHER);
  };
}

/** A trade's icon, by what it is called (as the manpower report draws it). */
const TRADE_ICONS: Array<[RegExp, LucideIcon]> = [
  [/mason|brick/i, BrickWall],
  [/helper|labou?r|khalasi/i, User],
  [/carpent|shutter/i, Hammer],
  [/bar ?bend|steel|rebar/i, Construction],
  [/fitter|plumb|mechanic/i, Wrench],
  [/rigger/i, Anchor],
  [/weld/i, Flame],
  [/electric/i, Zap],
  [/paint/i, PaintRoller],
  [/operator|driver/i, Tractor],
  [/supervis|foreman|engineer/i, HardHat],
];
export const dprTradeIcon = (trade: string): LucideIcon =>
  TRADE_ICONS.find(([pattern]) => pattern.test(trade))?.[1] ?? Users;

/** Plant takes the amber end of the same palette, offset so it never matches the trade beside it. */
export const DPR_PLANT_COLOURS: readonly DprGradient[] = [
  ["#fcd34d", "#d97706"],
  ["#fdba74", "#ea580c"],
  ["#67e8f9", "#0891b2"],
  ["#c4b5fd", "#7c3aed"],
];

/** A weather option's icon and colours, by what it is called; a generic cloud otherwise. */
export const dprWeatherLook = (option: string): { icon: LucideIcon; colours: DprGradient } => {
  if (/clear|sun|fair|bright/i.test(option)) return { icon: Sun, colours: ["#fcd34d", "#d97706"] };
  if (/rain|drizzle|shower|storm|thunder/i.test(option)) return { icon: CloudRain, colours: ["#93c5fd", "#2563eb"] };
  if (/hot|heat/i.test(option)) return { icon: ThermometerSun, colours: ["#fdba74", "#ea580c"] };
  if (/cloud|overcast/i.test(option)) return { icon: Cloud, colours: ["#cbd5e1", "#64748b"] };
  return { icon: Cloud, colours: ["#7dd3fc", "#0284c7"] };
};

/* ── Small parts ────────────────────────────────────────────────────────────────────────────── */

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

/** A tile: a gradient edge, a labelled icon chip, then its control. */
export function DprSheetTile({
  icon,
  colours,
  label,
  labelId,
  htmlFor,
  info,
  children,
}: {
  icon: LucideIcon;
  colours: DprGradient;
  label: ReactNode;
  labelId?: string;
  htmlFor?: string;
  info?: ReactNode;
  children: ReactNode;
}) {
  const labelClass = "min-w-0 truncate text-[11.5px] font-extrabold text-muted-foreground";
  return (
    <div className="relative min-w-0 overflow-hidden rounded-[18px] border border-border/60 bg-card py-3 pl-4 pr-3.5 shadow-sm">
      <span
        className="pointer-events-none absolute inset-y-0 left-0 w-1"
        style={{ backgroundImage: `linear-gradient(${colours[0]}, ${colours[1]})` }}
        aria-hidden="true"
      />
      <div className="mb-[7px] flex h-6 min-w-0 items-center gap-[7px]">
        <DprGradientChip icon={icon} colours={colours} className="h-[22px] w-[22px] rounded-[7px]" iconClassName="h-3 w-3" />
        {htmlFor ? (
          <Label htmlFor={htmlFor} id={labelId} className={labelClass}>
            {label}
          </Label>
        ) : (
          <span id={labelId} className={labelClass}>
            {label}
          </span>
        )}
        {info}
      </div>
      {children}
    </div>
  );
}

const CARD_TINTS = {
  emerald: "from-emerald-50",
  blue: "from-blue-50",
  amber: "from-amber-50",
  rose: "from-rose-50",
} as const;

/**
 * A card of the sheet: the reports' card, its header tinted in the card's own colour (the mock-up's
 * emerald work, blue manpower, amber plant, rose diary), with an optional InfoTip beside the title.
 */
export function DprSheetCard({
  tint,
  icon,
  colours,
  title,
  subtitle,
  info,
  aside,
  children,
}: {
  tint: keyof typeof CARD_TINTS;
  icon: LucideIcon;
  colours: DprGradient;
  title: string;
  subtitle?: string;
  info?: ReactNode;
  aside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="min-w-0 overflow-hidden rounded-2xl border border-border/60 bg-card shadow-sm">
      <div
        className={cn(
          "flex flex-wrap items-center gap-2.5 border-b border-border/60 bg-gradient-to-r to-transparent px-4 py-3 sm:px-[18px]",
          CARD_TINTS[tint],
        )}
      >
        <DprGradientChip icon={icon} colours={colours} className="h-8 w-8 rounded-[10px]" iconClassName="h-4 w-4" />
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-1.5">
            <b className="truncate text-[14.5px] leading-tight">{title}</b>
            {info}
          </div>
          {subtitle ? (
            <small className="block truncate text-[11.5px] font-semibold text-muted-foreground" title={subtitle}>
              {subtitle}
            </small>
          ) : null}
        </div>
        {aside ? <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2 sm:shrink-0">{aside}</div> : null}
      </div>
      {children}
    </section>
  );
}

const ADD_TONES = {
  emerald: "border-emerald-200 bg-emerald-50 text-emerald-700",
  blue: "border-blue-200 bg-blue-50 text-blue-700",
  amber: "border-amber-200 bg-amber-50 text-amber-800",
} as const;

/** The dashed "Add …" button at the foot of a card. */
export function DprAddButton({
  tone,
  onClick,
  children,
}: {
  tone: keyof typeof ADD_TONES;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "inline-flex h-[38px] items-center gap-1.5 rounded-[11px] border border-dashed px-3.5 text-sm font-extrabold transition hover:brightness-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        ADD_TONES[tone],
      )}
    >
      <Plus className="h-4 w-4" aria-hidden="true" />
      {children}
    </button>
  );
}

/** A number with − and + either side. Typed as text, so the checks still see exactly what was typed. */
export function DprStepper({
  value,
  onChange,
  ariaLabel,
  colour,
  step = 1,
  placeholder = "0",
  inputMode = "numeric",
}: {
  value: string;
  onChange: (next: string) => void;
  ariaLabel: string;
  /** The − and + glyphs' colour: the row's trade or plant colour. */
  colour: string;
  step?: number;
  placeholder?: string;
  inputMode?: "numeric" | "decimal";
}) {
  const bump = (delta: number) => {
    const next = Math.max(0, Math.round((dprNumber(value) + delta) * 100) / 100);
    onChange(String(next));
  };
  const side =
    "flex h-full w-8 shrink-0 items-center justify-center bg-muted/60 transition-colors hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50";
  return (
    <div className="flex h-9 min-w-0 items-center overflow-hidden rounded-xl border border-border/60 bg-background">
      <button type="button" className={side} style={{ color: colour }} aria-label={`Less — ${ariaLabel}`} onClick={() => bump(-step)}>
        <Minus className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
      <input
        type="text"
        inputMode={inputMode}
        placeholder={placeholder}
        aria-label={ariaLabel}
        className="h-full w-full min-w-0 border-0 bg-transparent px-1 text-center text-[15px] font-extrabold tabular-nums outline-none placeholder:font-semibold placeholder:text-muted-foreground focus-visible:bg-muted/30 disabled:cursor-not-allowed disabled:opacity-70"
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
      <button type="button" className={side} style={{ color: colour }} aria-label={`More — ${ariaLabel}`} onClick={() => bump(step)}>
        <Plus className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
    </div>
  );
}

export function DprRemoveButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <Button size="icon" variant="ghost" className="h-8 w-8" aria-label={label} title={label} onClick={onClick}>
      <Trash2 className="h-4 w-4 text-destructive" />
    </Button>
  );
}

/* ── Weather ────────────────────────────────────────────────────────────────────────────────── */

/**
 * The day's weather, chosen from the fixed list (Daily Progress › Settings): four across, a longer
 * list wrapping onto more rows of four. Pressing the chosen one again clears it. A value no longer
 * in the list (on an older record) stays selectable.
 */
export function DprWeatherTile({
  value,
  options,
  editable,
  onChange,
  labelId,
  info,
}: {
  value: string;
  options: readonly string[];
  editable: boolean;
  onChange: (next: string) => void;
  /** Unique on the page: names the group of buttons. */
  labelId: string;
  /** The InfoTip's text. */
  info: ReactNode;
}) {
  const weatherOptions = useMemo(() => {
    const list = [...options];
    if (value && !list.some((option) => option.toLowerCase() === value.toLowerCase())) list.push(value);
    return list;
  }, [options, value]);
  return (
    <DprSheetTile
      icon={CloudSun}
      colours={["#7dd3fc", "#0284c7"]}
      labelId={labelId}
      label={
        <>
          Weather <span className="font-semibold text-muted-foreground/80">(optional)</span>
        </>
      }
      info={<InfoTip label="About “Weather”">{info}</InfoTip>}
    >
      {weatherOptions.length === 0 ? (
        <p className="flex h-[var(--control-h,2.5rem)] items-center text-xs text-muted-foreground">
          No weather options are set up in Daily Progress › Settings.
        </p>
      ) : (
        <div
          role="group"
          aria-labelledby={labelId}
          className="grid gap-[5px]"
          style={{ gridTemplateColumns: `repeat(${Math.min(4, weatherOptions.length)}, minmax(0, 1fr))` }}
        >
          {weatherOptions.map((option) => {
            const look = dprWeatherLook(option);
            const on = value.toLowerCase() === option.toLowerCase();
            return (
              <button
                key={option}
                type="button"
                aria-pressed={on}
                disabled={!editable}
                title={on && editable ? `${option} — press again to clear` : option}
                onClick={() => onChange(on ? "" : option)}
                className={cn(
                  "flex h-[var(--control-h,2.5rem)] min-w-0 items-center justify-center gap-[5px] rounded-[11px] border px-1 text-xs font-extrabold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed",
                  on
                    ? "keep-light border-transparent text-white shadow-sm"
                    : "border-border/60 bg-background text-muted-foreground hover:text-foreground disabled:opacity-60",
                )}
                style={on ? { backgroundImage: `linear-gradient(135deg, ${look.colours[0]}, ${look.colours[1]})` } : undefined}
              >
                <look.icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span className="truncate">{option}</span>
              </button>
            );
          })}
        </div>
      )}
    </DprSheetTile>
  );
}

/* ── Manpower ───────────────────────────────────────────────────────────────────────────────── */

export interface DprManpowerRowState {
  id: string;
  trade: string;
  /** As typed. */
  count: string;
}

/**
 * Headcount by trade: a share bar over the rows, each trade in the colour it wears on the Reports
 * screen (the register's trade order, then any trade new here), a − / + headcount per row.
 */
export function DprManpowerCard({
  rows,
  editable,
  trades,
  tradeOrder,
  onEdit,
  onAdd,
  onRemove,
  info,
  emptyText,
  actions,
}: {
  rows: readonly DprManpowerRowState[];
  editable: boolean;
  /** The configured trades (Daily Progress › Settings › Lists). */
  trades: readonly string[];
  /** The register's trade order (`dprTradeOrder`), so a trade keeps its colour. */
  tradeOrder: readonly string[];
  onEdit: (id: string, patch: Partial<DprManpowerRowState>) => void;
  onAdd: () => void;
  onRemove: (id: string) => void;
  /** The InfoTip's text. */
  info: ReactNode;
  /** The empty card's line, read only. */
  emptyText?: string;
  /** More beside the "on site" pill: a "Same as …" button, say. */
  actions?: ReactNode;
}) {
  const order = useMemo(() => {
    const list = [...tradeOrder];
    const known = new Set(list.map((trade) => trade.toLowerCase()));
    for (const row of rows) {
      const trade = row.trade.trim();
      if (trade && !known.has(trade.toLowerCase())) {
        known.add(trade.toLowerCase());
        list.push(trade);
      }
    }
    return list;
  }, [tradeOrder, rows]);
  const colourOf = useMemo(() => dprTradeColourOf(order), [order]);
  /** Headcount by trade for the share bar: named trades with someone on site, in colour order. */
  const share = useMemo(() => {
    const byTrade = new Map<string, { trade: string; count: number }>();
    for (const row of rows) {
      const trade = row.trade.trim();
      const count = dprNumber(row.count);
      if (!trade || count <= 0) continue;
      const key = trade.toLowerCase();
      const current = byTrade.get(key);
      if (current) current.count += count;
      else byTrade.set(key, { trade, count });
    }
    const position = new Map(order.map((trade, index) => [trade.toLowerCase(), index]));
    return [...byTrade.values()].sort(
      (a, b) => (position.get(a.trade.toLowerCase()) ?? 0) - (position.get(b.trade.toLowerCase()) ?? 0),
    );
  }, [rows, order]);
  const shareTotal = share.reduce((sum, part) => sum + part.count, 0);
  const headcount = rows.reduce((sum, row) => sum + dprNumber(row.count), 0);

  return (
    <DprSheetCard
      tint="blue"
      icon={Users}
      colours={["#93c5fd", "#2563eb"]}
      title="Manpower"
      subtitle="Headcount by trade"
      info={<InfoTip label="About “Manpower”">{info}</InfoTip>}
      aside={
        <>
          {actions}
          <span className="whitespace-nowrap rounded-full bg-blue-100 px-2.5 py-0.5 text-xs font-extrabold tabular-nums text-blue-700">
            {formatQty(headcount)} on site
          </span>
        </>
      }
    >
      {shareTotal > 0 ? (
        <div className="px-4 pt-3.5 sm:px-[18px]">
          <div
            className="flex h-3 overflow-hidden rounded-full bg-muted"
            role="img"
            aria-label={`Headcount by trade: ${share.map((part) => `${part.trade} ${formatQty(part.count)}`).join(", ")}`}
          >
            {share.map((part) => (
              <i
                key={part.trade}
                className="block h-full"
                style={{ width: `${(part.count / shareTotal) * 100}%`, backgroundColor: colourOf(part.trade).light }}
                title={`${part.trade}: ${formatQty(part.count)}`}
              />
            ))}
          </div>
          <div className="flex flex-wrap gap-x-3.5 gap-y-1 pb-3 pt-1.5 text-xs font-bold text-muted-foreground">
            {share.map((part) => (
              <span key={part.trade} className="flex min-w-0 items-center gap-1.5">
                <i
                  className="h-2.5 w-2.5 shrink-0 rounded-[3px]"
                  style={{ backgroundColor: colourOf(part.trade).light }}
                  aria-hidden="true"
                />
                <span className="truncate">
                  {part.trade} {formatQty(part.count)} · {Math.round((part.count / shareTotal) * 100)}%
                </span>
              </span>
            ))}
          </div>
        </div>
      ) : null}
      <fieldset disabled={!editable} className="min-w-0">
        {rows.length === 0 ? (
          <DprReportZero
            icon={Users}
            colours={["#93c5fd", "#2563eb"]}
            glow={["rgba(147, 197, 253, 0.55)", "rgba(196, 181, 253, 0.45)"]}
            title="No manpower recorded"
            text={editable ? "Add the trades on site today." : (emptyText ?? "None was recorded.")}
          />
        ) : (
          <div className={cn("max-h-[40vh] overflow-y-auto", shareTotal > 0 && "border-t border-border/40")}>
            {rows.map((row, index) => {
              const colour = colourOf(row.trade);
              const TradeIcon = dprTradeIcon(row.trade);
              return (
                <div
                  key={row.id}
                  className="grid grid-cols-[minmax(0,1fr)_7.5rem_2rem] items-center gap-2.5 border-b border-border/40 px-4 py-2.5 last:border-b-0 sm:px-[18px]"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span
                      className="keep-light flex h-9 w-9 shrink-0 items-center justify-center rounded-[11px] text-white"
                      style={{ backgroundImage: `linear-gradient(135deg, ${colour.card[0]}, ${colour.card[1]})` }}
                      aria-hidden="true"
                    >
                      <TradeIcon className="h-[17px] w-[17px]" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <DprConfiguredListPick
                        className="h-9 font-semibold"
                        value={row.trade}
                        options={trades}
                        disabled={!editable}
                        placeholder="Choose a trade"
                        ariaLabel={`Trade, row ${index + 1}`}
                        onChange={(trade) => onEdit(row.id, { trade })}
                      />
                    </div>
                  </div>
                  <DprStepper
                    value={row.count}
                    colour={colour.light}
                    ariaLabel={`Headcount, row ${index + 1}`}
                    onChange={(count) => onEdit(row.id, { count })}
                  />
                  {editable ? (
                    <DprRemoveButton label={`Remove trade, row ${index + 1}`} onClick={() => onRemove(row.id)} />
                  ) : (
                    <span aria-hidden="true" />
                  )}
                </div>
              );
            })}
          </div>
        )}
        {editable ? (
          <div className="border-t border-border/60 bg-muted/20 px-4 py-3 sm:px-[18px]">
            <DprAddButton tone="blue" onClick={onAdd}>
              Add trade
            </DprAddButton>
          </div>
        ) : null}
      </fieldset>
    </DprSheetCard>
  );
}

/* ── Plant and equipment ────────────────────────────────────────────────────────────────────── */

export interface DprEquipmentRowState {
  id: string;
  name: string;
  /** As typed; blank counts as one. */
  deployed: string;
  runningHours: string;
  idleHours: string;
}

/** Machines on site and the hours they worked: number deployed, running and idle hours per row. */
export function DprPlantCard({
  rows,
  editable,
  equipmentTypes,
  onEdit,
  onAdd,
  onRemove,
  info,
  emptyText,
  actions,
}: {
  rows: readonly DprEquipmentRowState[];
  editable: boolean;
  /** The configured equipment (Daily Progress › Settings › Lists). */
  equipmentTypes: readonly string[];
  onEdit: (id: string, patch: Partial<DprEquipmentRowState>) => void;
  onAdd: () => void;
  onRemove: (id: string) => void;
  /** The InfoTip's text. */
  info: ReactNode;
  /** The empty card's line, read only. */
  emptyText?: string;
  /** More beside the "recorded" pill. */
  actions?: ReactNode;
}) {
  return (
    <DprSheetCard
      tint="amber"
      icon={Truck}
      colours={["#fcd34d", "#d97706"]}
      title="Plant and equipment"
      subtitle="Machines on site and the hours they worked"
      info={<InfoTip label="About “Plant and equipment”">{info}</InfoTip>}
      aside={
        <>
          {actions}
          <DprReportPill tone="warning">{rows.length} recorded</DprReportPill>
        </>
      }
    >
      <fieldset disabled={!editable} className="min-w-0">
        {rows.length === 0 ? (
          <DprReportZero
            icon={Truck}
            colours={["#fcd34d", "#d97706"]}
            glow={["rgba(253, 230, 138, 0.6)", "rgba(254, 215, 170, 0.5)"]}
            title="No plant recorded"
            text={editable ? "Equipment used today appears here." : (emptyText ?? "None was recorded.")}
          />
        ) : (
          <>
            {/* Column names from sm up; a phone labels each figure under the equipment instead. */}
            <div className="hidden grid-cols-[minmax(0,1fr)_6.5rem_5.5rem_5.5rem_2rem] gap-2 border-b border-border/40 bg-muted/30 px-4 py-2 text-[10.5px] font-extrabold uppercase tracking-wide text-muted-foreground sm:grid sm:px-[18px]">
              <span className="truncate">Equipment</span>
              <span className="truncate text-center">Nos</span>
              <span className="truncate text-right">Running hrs</span>
              <span className="truncate text-right">Idle hrs</span>
              <span />
            </div>
            <div className="max-h-[40vh] overflow-y-auto">
              {rows.map((row, index) => {
                const colours = DPR_PLANT_COLOURS[index % DPR_PLANT_COLOURS.length];
                return (
                  <div
                    key={row.id}
                    className="grid grid-cols-[minmax(0,1fr)_2rem] items-center gap-2 border-b border-border/40 px-4 py-2.5 last:border-b-0 sm:grid-cols-[minmax(0,1fr)_6.5rem_5.5rem_5.5rem_2rem] sm:px-[18px]"
                  >
                    <div className="order-1 flex min-w-0 items-center gap-2.5 sm:order-none">
                      <span
                        className="keep-light flex h-9 w-9 shrink-0 items-center justify-center rounded-[11px] text-white"
                        style={{ backgroundImage: `linear-gradient(135deg, ${colours[0]}, ${colours[1]})` }}
                        aria-hidden="true"
                      >
                        <Truck className="h-[17px] w-[17px]" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <DprConfiguredListPick
                          className="h-9 font-semibold"
                          value={row.name}
                          options={equipmentTypes}
                          disabled={!editable}
                          placeholder="Choose equipment"
                          ariaLabel={`Equipment, row ${index + 1}`}
                          onChange={(name) => onEdit(row.id, { name })}
                        />
                      </div>
                    </div>
                    <div className="order-3 col-span-2 grid grid-cols-[6.5rem_minmax(0,1fr)_minmax(0,1fr)] gap-2 sm:contents">
                      <div className="min-w-0">
                        <span className="mb-1 block text-[10.5px] font-bold text-muted-foreground sm:hidden">Nos</span>
                        <DprStepper
                          value={row.deployed}
                          colour={colours[1]}
                          placeholder="1"
                          ariaLabel={`Number deployed, row ${index + 1}`}
                          onChange={(deployed) => onEdit(row.id, { deployed })}
                        />
                      </div>
                      <div className="min-w-0">
                        <span className="mb-1 block text-[10.5px] font-bold text-muted-foreground sm:hidden">Running hrs</span>
                        <Input
                          type="number"
                          min={0}
                          step="0.5"
                          inputMode="decimal"
                          placeholder="0"
                          aria-label={`Running hours, row ${index + 1}`}
                          className="h-9 w-full min-w-0 rounded-xl text-right font-bold tabular-nums"
                          value={row.runningHours}
                          onChange={(event) => onEdit(row.id, { runningHours: event.target.value })}
                        />
                      </div>
                      <div className="min-w-0">
                        <span className="mb-1 block text-[10.5px] font-bold text-muted-foreground sm:hidden">Idle hrs</span>
                        <Input
                          type="number"
                          min={0}
                          step="0.5"
                          inputMode="decimal"
                          placeholder="0"
                          aria-label={`Idle hours, row ${index + 1}`}
                          className="h-9 w-full min-w-0 rounded-xl text-right font-bold tabular-nums"
                          value={row.idleHours}
                          onChange={(event) => onEdit(row.id, { idleHours: event.target.value })}
                        />
                      </div>
                    </div>
                    <div className="order-2 sm:order-none">
                      {editable ? (
                        <DprRemoveButton label={`Remove equipment, row ${index + 1}`} onClick={() => onRemove(row.id)} />
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}
        {editable ? (
          <div className="border-t border-border/60 bg-muted/20 px-4 py-3 sm:px-[18px]">
            <DprAddButton tone="amber" onClick={onAdd}>
              Add equipment
            </DprAddButton>
          </div>
        ) : null}
      </fieldset>
    </DprSheetCard>
  );
}

/* ── Lost time, hindrances and remarks ──────────────────────────────────────────────────────── */

export interface DprDiaryState {
  lostTimeHours: string;
  lostTimeReason: string;
  hindrances: string;
  remarks: string;
}

/** The site diary for the day: time lost and why, hindrances, remarks — one row on a wide screen. */
export function DprDiaryCard({
  value,
  editable,
  maxLostHours,
  onChange,
  idPrefix,
  info,
}: {
  value: DprDiaryState;
  editable: boolean;
  /** The most time that can be lost: the shift, times the days a sheet covers. */
  maxLostHours: number;
  onChange: (patch: Partial<DprDiaryState>) => void;
  /** Unique on the page: the fields' ids start with it. */
  idPrefix: string;
  /** The InfoTip's text. */
  info: ReactNode;
}) {
  const lostHours = dprNumber(value.lostTimeHours);
  // One segment per hour, up to 24; a longer allowance spreads its hours over the 24.
  const segments = Math.min(24, Math.max(1, Math.ceil(maxLostHours)));
  const filled = maxLostHours > 0 ? (lostHours / maxLostHours) * segments : 0;
  return (
    <DprSheetCard
      tint="rose"
      icon={Clock}
      colours={["#fda4af", "#e11d48"]}
      title="Lost time, hindrances and remarks"
      subtitle="The site diary for the day"
      info={<InfoTip label="About “Lost time, hindrances and remarks”">{info}</InfoTip>}
      aside={<DprReportPill tone="danger">{formatQty(lostHours)} hrs lost</DprReportPill>}
    >
      <fieldset disabled={!editable} className="min-w-0">
        {/* Time lost and its reason, then hindrances and remarks: one row on a wide screen. */}
        <div className="grid grid-cols-1 gap-3.5 p-4 sm:px-[18px] md:grid-cols-2 xl:grid-cols-[12.5rem_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)]">
          <div className="min-w-0 space-y-1.5">
            <DprFieldLabel htmlFor={`${idPrefix}-lost-hours`} accent={{ colour: "#e11d48", icon: Clock }}>
              Time lost <span className="font-semibold text-muted-foreground/80">(hrs, max {formatQty(maxLostHours)})</span>
            </DprFieldLabel>
            <Input
              id={`${idPrefix}-lost-hours`}
              type="number"
              min={0}
              max={maxLostHours}
              step="0.5"
              inputMode="decimal"
              placeholder="0"
              className="rounded-xl font-bold"
              value={value.lostTimeHours}
              onChange={(event) => onChange({ lostTimeHours: event.target.value })}
            />
            {/* Segments filled up to the time lost. */}
            <div className="flex gap-1 pt-0.5" aria-hidden="true">
              {Array.from({ length: segments }, (_, hour) => (
                <i
                  key={hour}
                  className={cn("h-2 flex-1 rounded-[3px]", hour < filled ? "" : "bg-muted")}
                  style={hour < filled ? { backgroundImage: "linear-gradient(90deg, #fb7185, #e11d48)" } : undefined}
                />
              ))}
            </div>
          </div>
          <div className="min-w-0 space-y-1.5">
            <DprFieldLabel htmlFor={`${idPrefix}-lost-reason`} accent={{ colour: "#d97706", icon: AlertCircle }}>
              Reason
            </DprFieldLabel>
            <Input
              id={`${idPrefix}-lost-reason`}
              placeholder="Rain, power failure, material shortage…"
              className="rounded-xl font-semibold"
              value={value.lostTimeReason}
              onChange={(event) => onChange({ lostTimeReason: event.target.value })}
            />
          </div>
          <div className="min-w-0 space-y-1.5">
            <DprFieldLabel htmlFor={`${idPrefix}-hindrances`} accent={{ colour: "#ea580c", icon: AlertTriangle }}>
              Hindrances
            </DprFieldLabel>
            <Textarea
              id={`${idPrefix}-hindrances`}
              rows={3}
              placeholder="Blockers raised today and who they sit with."
              className="rounded-xl font-semibold"
              value={value.hindrances}
              onChange={(event) => onChange({ hindrances: event.target.value })}
            />
            <p className="text-right text-[11px] font-bold tabular-nums text-muted-foreground">
              {value.hindrances.length} char{value.hindrances.length === 1 ? "" : "s"}
            </p>
          </div>
          <div className="min-w-0 space-y-1.5">
            <DprFieldLabel htmlFor={`${idPrefix}-remarks`} accent={{ colour: "#7c3aed", icon: MessageSquare }}>
              Remarks
            </DprFieldLabel>
            <Textarea
              id={`${idPrefix}-remarks`}
              rows={3}
              placeholder="Anything else the day should be remembered by."
              className="rounded-xl font-semibold"
              value={value.remarks}
              onChange={(event) => onChange({ remarks: event.target.value })}
            />
            <p className="text-right text-[11px] font-bold tabular-nums text-muted-foreground">
              {value.remarks.length} char{value.remarks.length === 1 ? "" : "s"}
            </p>
          </div>
        </div>
      </fieldset>
    </DprSheetCard>
  );
}
