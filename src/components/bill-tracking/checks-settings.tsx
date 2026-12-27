'use client';

/**
 * Settings → Checks: one row per check, set to Off, Warn or Stop, with a line that says what happens at
 * the level chosen. Drawn like Project Management's (`checks-settings-view.tsx`), so the two modules'
 * checks are read and set the same way; here they are saved with the rest of the settings.
 *
 * Props only: the page holds the levels and saves them.
 */

import { InfoTip } from '@/components/shared/info-tip';
import { SectionHeader } from '@/components/shared/page-header';
import { BT_CHECK_GROUPS, BT_CHECK_LEVELS, BT_CHECK_LEVEL_LABELS, STANDARD_BT_CHECKS, type BtCheckKey, type BtCheckLevel, type BtCheckLevels, type BtCheckText } from '@/lib/bill-tracking/checks';
import { cn } from '@/lib/utils';

const CHOSEN: Record<BtCheckLevel, string> = {
  off: 'bg-card text-foreground shadow-sm',
  warn: 'bg-amber-100 text-amber-800 shadow-sm',
  stop: 'bg-rose-100 text-rose-800 shadow-sm',
};

export function ChecksSettings({ levels, saved, disabled, onChange }: { levels: BtCheckLevels; /** The levels in force until this page is saved. */ saved: BtCheckLevels; disabled?: boolean; onChange: (key: BtCheckKey, level: BtCheckLevel) => void }) {
  // The long group stands on the left; the short ones share the right, so the columns end together.
  const [first, ...rest] = BT_CHECK_GROUPS;
  const group = ({ title, checks }: (typeof BT_CHECK_GROUPS)[number]) => (
    <section key={title} aria-label={title} className="min-w-0 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <SectionHeader title={title} as="h3" />
      <div className="mt-1 divide-y divide-slate-100">
        {checks.map((check) => (
          <CheckRow key={check.key} check={check} level={levels[check.key]} before={levels[check.key] === saved[check.key] ? null : saved[check.key]} disabled={disabled} onChange={(level) => onChange(check.key, level)} />
        ))}
      </div>
    </section>
  );
  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-2 xl:items-start">
      {group(first)}
      <div className="min-w-0 space-y-4">{rest.map(group)}</div>
    </div>
  );
}

function CheckRow({ check, level, before, disabled, onChange }: { check: BtCheckText; level: BtCheckLevel; /** The saved level, once this one differs from it. */ before: BtCheckLevel | null; disabled?: boolean; onChange: (level: BtCheckLevel) => void }) {
  const { key, title, info, effect } = check;
  return (
    <fieldset disabled={disabled} aria-describedby={`check-${key}-effect`} className="flex min-w-0 flex-col gap-2.5 py-4 last:pb-0 sm:flex-row sm:items-start sm:justify-between sm:gap-5">
      <legend className="sr-only">{title}</legend>
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-x-1.5">
          <span className="py-1 text-sm font-semibold text-slate-900" aria-hidden="true">
            {title}
          </span>
          <InfoTip label={`About ${title.toLowerCase()}`}>
            {info}
            <span className="mt-2 block">The standard is {BT_CHECK_LEVEL_LABELS[STANDARD_BT_CHECKS[key]]}.</span>
          </InfoTip>
          {before !== null ? <span className="ml-1.5 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">was {BT_CHECK_LEVEL_LABELS[before]}</span> : null}
        </div>
        <p id={`check-${key}-effect`} className="text-xs text-slate-600" aria-live="polite">
          {effect[level]}
        </p>
      </div>
      <div className="grid w-full shrink-0 grid-cols-3 gap-1 rounded-xl border border-slate-200 bg-slate-50 p-1 sm:w-56">
        {BT_CHECK_LEVELS.map((each) => (
          <label
            key={each}
            className={cn('flex min-h-9 items-center justify-center rounded-lg px-2 text-sm font-medium focus-within:ring-2 focus-within:ring-ring', disabled ? 'cursor-default' : 'cursor-pointer', level === each ? CHOSEN[each] : 'text-muted-foreground')}
          >
            <input type="radio" name={`check-${key}`} value={each} checked={level === each} onChange={() => onChange(each)} className="sr-only" />
            {BT_CHECK_LEVEL_LABELS[each]}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
