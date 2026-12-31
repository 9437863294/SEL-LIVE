'use client';

/** "What if": more is spent from Cash Credit for some months. Works on what is typed and saves nothing. */

import { useState } from 'react';

import { Amount, percentText } from '@/components/bill-tracking/bt-ui';
import { ChartPanel } from '@/components/bill-tracking/chart-panel';
import { DprStat, DprStatStrip } from '@/components/project-management/dpr/reports-parts';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ccPlan, type RatePer, type RoiRules } from '@/lib/project-dashboard/roi';
import { PER_WORDS } from '@/lib/project-dashboard/roi-settings';

const DOT = { plain: '#64748b', cost: '#eb6834', gain: '#1baf7a', bad: '#e11d48' } as const;

function NumberField({ id, label, value, onChange, step = 'any' }: { id: string; label: string; value: string; onChange: (value: string) => void; step?: string }) {
  return (
    <div className="min-w-0 space-y-1.5">
      <Label htmlFor={id} className="text-xs font-medium">
        {label}
      </Label>
      <Input id={id} type="number" inputMode="decimal" min="0" step={step} value={value} onChange={(event) => onChange(event.target.value)} />
    </div>
  );
}

export function RoiPlanner({ per, pct, adding, isWide = false }: { per: RatePer; /** The rate charged now, to start with. */ pct: number | null; adding: RoiRules['adding']; /** It has the whole line to itself. */ isWide?: boolean }) {
  const [amount, setAmount] = useState('');
  const [months, setMonths] = useState('12');
  const [rate, setRate] = useState(pct === null ? '' : String(pct));
  const [back, setBack] = useState('');
  const of = (value: string) => Math.max(0, Number(value) || 0);
  const isReady = of(amount) > 0 && of(months) >= 1 && rate !== '';
  const plan = isReady ? ccPlan({ amount: of(amount), months: Math.min(600, Math.floor(of(months))), pct: Math.min(100, of(rate)), per, adding, back: back === '' ? null : of(back) }) : null;
  const blank = <span className="text-sm font-medium text-muted-foreground">—</span>;
  const panel = (
    <ChartPanel title="If more is spent from CC" description="Works out the interest on an amount paid from a CC account and paid back in one sum at the end. Nothing here is saved, and it is in no figure above.">
      <div className="space-y-4">
        <div className={isWide ? 'grid grid-cols-2 gap-3 lg:grid-cols-4' : 'grid grid-cols-2 gap-3'}>
          <NumberField id="roi-plan-amount" label="Amount from CC (₹)" value={amount} onChange={setAmount} />
          <NumberField id="roi-plan-months" label="Months until paid back" value={months} onChange={setMonths} step="1" />
          <NumberField id="roi-plan-rate" label={`Interest % ${PER_WORDS[per]}`} value={rate} onChange={setRate} />
          <NumberField id="roi-plan-back" label="Expected back (₹)" value={back} onChange={setBack} />
        </div>
        <DprStatStrip label="What it comes to" columns={isWide ? 4 : 2}>
          <DprStat accent={DOT.cost} label="Interest" value={plan ? <Amount value={plan.interest} compact /> : blank} />
          <DprStat accent={DOT.plain} label="To get back" value={plan ? <Amount value={plan.toGetBack} compact /> : blank} detail={plan ? 'The amount and its interest' : undefined} />
          <DprStat accent={plan?.gain != null && plan.gain < 0 ? DOT.bad : DOT.gain} label="Gain" value={plan?.gain != null ? <Amount value={plan.gain} compact signed /> : blank} detail={plan && plan.gain === null ? 'Enter what is expected back' : undefined} />
          <DprStat accent={plan?.roiPct != null && plan.roiPct < 0 ? DOT.bad : DOT.gain} label="ROI" value={plan?.roiPct != null ? <span className={plan.roiPct < 0 ? 'text-rose-600' : undefined}>{percentText(plan.roiPct)}</span> : blank} />
        </DprStatStrip>
      </div>
    </ChartPanel>
  );
  return isWide ? <div className="xl:col-span-2">{panel}</div> : panel;
}
