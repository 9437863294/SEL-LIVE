'use client';

import { useState, type MouseEventHandler, type ReactNode } from 'react';
import Link from 'next/link';
import { ArrowLeft, Pause, Play, type LucideIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

/**
 * The HR module's page banner (the user's purple "SEL" design, used on every HR page): a pastel
 * gradient with the page's eyebrow, title and one-line purpose, its actions, and the animated
 * transmission skyline on the right — drawn whole (`meet`), never cropped — with optional figure
 * cards overlapping its foot (`stats`).
 *
 * The banner is the page's only title: pages using it drop the PageHeader strip (the user, 12-18:
 * "keep this one only"). It stays light in dark mode (`keep-light`); only the banner and its cards do,
 * so the page below keeps following the theme.
 */

/** [ink, tint] pairs from the designs, for figure cards and accents. */
export const HR_TONES = {
  purple: ['#7046ce', '#eee7ff'],
  blue: ['#3977c5', '#e5efff'],
  green: ['#12856d', '#def6ec'],
  amber: ['#a66d19', '#fff0d8'],
  rose: ['#bd4669', '#ffe6ee'],
  orange: ['#b76b27', '#ffead9'],
  violet: ['#7852bf', '#f0e8ff'],
  teal: ['#13867d', '#dff6f3'],
  cyan: ['#2688a7', '#e1f5fc'],
  slate: ['#67728a', '#eef1f6'],
} as const satisfies Record<string, readonly [string, string]>;

export type HrTone = keyof typeof HR_TONES;

/** The purple of the HR designs' primary buttons. */
export const HR_PURPLE = '#7046ce';

export interface HrHeroStat {
  label: string;
  value: ReactNode;
  icon: LucideIcon;
  tone: HrTone;
  /** Opens the page the figure belongs to. */
  href?: string;
  /** A short line under the figure. */
  hint?: string;
}

const ART_CSS = `
.sel-hero-cloud{animation:sel-hero-drift 14s ease-in-out infinite alternate}
.sel-hero-cloud-slow{animation:sel-hero-drift 22s ease-in-out infinite alternate-reverse}
.sel-hero-pulse{stroke-dasharray:5 220;animation:sel-hero-flow 6s linear infinite}
.sel-hero-sun{transform-box:fill-box;transform-origin:center;animation:sel-hero-glow 6s ease-in-out infinite alternate}
.sel-hero-paused .sel-hero-cloud,.sel-hero-paused .sel-hero-cloud-slow,.sel-hero-paused .sel-hero-pulse,.sel-hero-paused .sel-hero-sun{animation-play-state:paused}
@keyframes sel-hero-drift{to{transform:translateX(40px)}}
@keyframes sel-hero-flow{to{stroke-dashoffset:-450}}
@keyframes sel-hero-glow{to{opacity:.8;transform:scale(1.06)}}
@media (prefers-reduced-motion:reduce){.sel-hero-cloud,.sel-hero-cloud-slow,.sel-hero-pulse,.sel-hero-sun{animation:none!important}.sel-hero-toggle{display:none!important}}
`;

/** The two lines, run edge to edge between the towers' cross-arms. */
const WIRE_HIGH = 'M0 116Q370 216 731 146M789 146Q965 218 1133 158M1187 158Q1325 225 1459 175M1501 175Q1555 195 1600 160';
const WIRE_LOW = 'M0 154Q360 249 720 175M800 175Q965 252 1123 184M1197 184Q1325 255 1452 196M1508 196Q1560 215 1600 190';

/** One lattice tower, 160 high, base at y=160 — placed with a transform. */
const TOWER_PATH =
  'M-35 160L0 0 35 160M-27 124H27L-18 87H18L-27 124M-18 87L10 49H-10L18 87M-10 49L0 0 10 49M-5 23L-32 35H32L5 23M-11 53L-43 66H43L11 53';

/**
 * The transmission skyline across the whole banner: hills, city blocks, three towers with the lines
 * running edge to edge, the sun and drifting clouds, an energy pulse on the lines. Drawn wide (1600 ×
 * 300, the top 100 open sky so very wide banners lose only sky) and scaled to cover the banner at any width (`slice`, anchored bottom-centre), with a soft
 * fade on the heading's side so the title stays readable — left to right from a tablet up, top to
 * bottom on a phone. Render it as the first child of a `relative isolate overflow-hidden` banner.
 */
export function HrHeroArt({ paused = false, className }: { paused?: boolean; className?: string }) {
  return (
    <div className={cn('pointer-events-none absolute inset-0 -z-10', paused && 'sel-hero-paused', className)} aria-hidden="true">
      <style>{ART_CSS}</style>
      <svg viewBox="0 0 1600 300" preserveAspectRatio="xMidYMax slice" className="h-full w-full">
        <circle className="sel-hero-sun" cx="1385" cy="122" r="70" fill="#fff3cc" opacity=".65" />
        <circle cx="1385" cy="122" r="45" fill="#fff2b5" />
        <g className="sel-hero-cloud" fill="white" opacity=".8">
          <path d="M780 112q0-16 21-16 13-24 33-2 29-6 33 18z" />
          <path d="M1490 150q5-18 27-14 14-24 33-3 26-4 29 17z" />
        </g>
        <g className="sel-hero-cloud-slow" fill="white" opacity=".6">
          <path d="M330 112q0-13 17-13 11-19 27-2 24-4 27 15z" />
          <path d="M1130 100q4-15 23-12 12-20 28-2 22-4 25 14z" />
        </g>
        <path d="M0 236Q210 168 430 216T860 196T1300 176T1600 162V300H0Z" fill="#d3c8ee" />
        <g fill="#a9a1d6" opacity=".9">
          <path d="M560 240v-62h30v62m8 0v-82h28v82m10 0v-48h34v48" />
          <path d="M1010 236v-58h28v58m8 0v-90h32v90m10 0v-52h36v52" />
          <path d="M1270 226v-64h30v64m8 0v-44h34v44" />
          <path d="M1530 220v-70h30v70" />
        </g>
        <path d="M0 260Q260 198 520 244T1040 224T1600 208V300H0Z" fill="#b5abdf" />
        <g fill="none" stroke="#655c9a" strokeWidth="2" strokeLinejoin="round">
          <path transform="translate(760 114) scale(.92)" d={TOWER_PATH} />
          <path transform="translate(1160 128) scale(.85)" d={TOWER_PATH} />
          <path transform="translate(1480 152) scale(.66)" d={TOWER_PATH} />
        </g>
        <g fill="none" stroke="#7770ae" strokeWidth="1.8">
          <path d={WIRE_HIGH} />
          <path d={WIRE_LOW} />
        </g>
        <g fill="none" stroke="#fff8c9" strokeWidth="3" strokeLinecap="round">
          <path className="sel-hero-pulse" d={WIRE_HIGH} />
          <path className="sel-hero-pulse" style={{ animationDelay: '-3s' }} d={WIRE_LOW} />
        </g>
        <path d="M0 286Q300 246 620 278T1250 262T1600 250V300H0Z" fill="#7775b5" />
      </svg>
      {/* The heading's side fades back to the banner's own colour, so the title reads cleanly. */}
      <div className="absolute inset-0 sm:hidden" style={{ background: 'linear-gradient(180deg,rgba(240,232,255,.94) 0%,rgba(240,232,255,.82) 55%,rgba(240,232,255,0) 100%)' }} />
      <div
        className="absolute inset-0 hidden sm:block"
        style={{ background: 'linear-gradient(90deg,rgba(236,227,255,.96) 0%,rgba(238,229,255,.85) 30%,rgba(240,232,255,.35) 50%,rgba(240,232,255,0) 64%)' }}
      />
    </div>
  );
}

const STAT_COLUMNS: Record<number, string> = {
  1: 'grid-cols-1',
  2: 'grid-cols-2',
  3: 'grid-cols-2 md:grid-cols-3',
  4: 'grid-cols-2 lg:grid-cols-4',
  5: 'grid-cols-2 md:grid-cols-3 xl:grid-cols-5',
  6: 'grid-cols-2 md:grid-cols-3 xl:grid-cols-6',
};

/** One figure card, as on the HR dashboard: a tinted icon, the label, the number, an accent bar. */
export function HrHeroStatCard({ stat }: { stat: HrHeroStat }) {
  const [ink, tint] = HR_TONES[stat.tone];
  const body = (
    <>
      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-[12px] sm:h-[42px] sm:w-[42px]" style={{ background: tint, color: ink }}>
        <stat.icon className="h-[18px] w-[18px] sm:h-5 sm:w-5" />
      </span>
      <span className="min-w-0">
        <small className="block truncate text-[11px] leading-tight text-[#666d84] sm:text-xs">{stat.label}</small>
        <strong className="block text-xl font-bold leading-tight tabular-nums sm:text-[25px]" style={{ color: ink }}>
          {stat.value}
        </strong>
        {stat.hint && <small className="block truncate text-[11px] text-[#7d8296]">{stat.hint}</small>}
      </span>
      <span className="absolute bottom-0 left-3.5 h-[3px] w-[30%] rounded-[3px] opacity-50" style={{ background: ink }} aria-hidden="true" />
    </>
  );
  const className =
    'relative flex min-w-0 items-center gap-2.5 overflow-hidden rounded-2xl border border-[#e8e6f0] bg-white p-2.5 shadow-[0_5px_15px_rgba(48,38,94,0.04)] sm:gap-[13px] sm:p-[15px]';
  return stat.href ? (
    <Link href={stat.href} className={cn(className, 'transition-shadow hover:shadow-md focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-[#a99af1]')}>
      {body}
    </Link>
  ) : (
    <div className={className}>{body}</div>
  );
}

export function HrHeroBanner({
  eyebrow = 'PEOPLE & CULTURE',
  title,
  subtitle,
  actions,
  stats,
  back,
  children,
  className,
}: {
  eyebrow?: string;
  title: ReactNode;
  subtitle?: ReactNode;
  /** Buttons in the banner (primary purple: `style={{ background: HR_PURPLE }}`). */
  actions?: ReactNode;
  /** Figure cards overlapping the banner's foot. */
  stats?: HrHeroStat[];
  /** A way back, for pages opened from another (detail pages). */
  back?: { href: string; label?: string; onClick?: MouseEventHandler<HTMLAnchorElement> };
  /** Anything else under the subtitle (chips, a status line). */
  children?: ReactNode;
  className?: string;
}) {
  const [paused, setPaused] = useState(false);
  const hasStats = Boolean(stats && stats.length);
  return (
    <div className={cn('keep-light mb-4', className)}>
      <section
        className={cn(
          'relative isolate overflow-hidden rounded-[22px] px-4 pt-[18px] sm:px-[30px] sm:pt-[26px]',
          'min-h-[200px]',
          hasStats ? 'pb-16 sm:pb-[58px]' : 'pb-12 sm:pb-8',
        )}
        style={{ background: 'linear-gradient(105deg,#e9e0ff 15%,#f5e0ed 62%,#ffdfb8)' }}
      >
        <HrHeroArt paused={paused} />
        <div className="flex items-start gap-3">
          {back && (
            <Button asChild variant="outline" size="icon" className="mt-0.5 h-9 w-9 shrink-0 rounded-xl bg-white/80">
              <Link href={back.href} aria-label={back.label || 'Back'} title={back.label || 'Back'} onClick={back.onClick}>
                <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              </Link>
            </Button>
          )}
          <div className="min-w-0 max-w-full sm:max-w-[60%]">
            {eyebrow && <div className="text-[11px] font-bold uppercase tracking-[1.7px] text-[#6945b0]">{eyebrow}</div>}
            <h1 className="my-1 break-words text-[25px] font-bold leading-tight tracking-[-1px] text-[#252943] sm:text-[32px]">{title}</h1>
            {subtitle && <p className="text-sm text-[#59536e] sm:text-[15px]">{subtitle}</p>}
            {children && <div className="mt-2">{children}</div>}
          </div>
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          {actions}
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="sel-hero-toggle h-9 w-9 bg-white/90"
            aria-pressed={paused}
            aria-label={paused ? 'Play the animation' : 'Pause the animation'}
            onClick={() => setPaused(value => !value)}
          >
            {paused ? <Play className="h-4 w-4" /> : <Pause className="h-4 w-4" />}
          </Button>
        </div>
      </section>
      {hasStats && (
        <section className={cn('relative mx-2 -mt-[25px] grid gap-2 sm:mx-5 sm:-mt-[30px] sm:gap-3', STAT_COLUMNS[Math.min(6, stats!.length)] || STAT_COLUMNS[6])}>
          {stats!.map(stat => (
            <HrHeroStatCard key={stat.label} stat={stat} />
          ))}
        </section>
      )}
    </div>
  );
}
