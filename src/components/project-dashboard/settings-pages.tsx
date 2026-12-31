'use client';

/**
 * The parts of Project Dashboard › Settings. The first three hold the rules of ROI, for every project
 * or for one with rules of its own; Field Control what the ROI page shows. They change one draft,
 * which `settings-hub.tsx` keeps and saves.
 */

import Link from 'next/link';
import { Plus, X } from 'lucide-react';

import { ListEditor as ColumnEditor } from '@/components/bank-guarantee/settings-control';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { RoiRules } from '@/lib/project-dashboard/roi';
import { MAX_TARGET, PER_WORDS, ROI_LISTS, pctText, type RoiListKey, type RoiSettings } from '@/lib/project-dashboard/roi-settings';

import type { RoiSettingsAnswer } from './api';
import { Segmented, SettingCard, SettingRow, SettingSwitch } from './roi-ui';

export interface SectionProps {
  rules: RoiRules;
  set: (changes: Partial<RoiRules>) => void;
  accounts: RoiSettingsAnswer['accounts'];
  /** The rules are those of every project, not of one alone. */
  isEvery: boolean;
  draft: RoiSettings;
  change: (changes: Partial<RoiSettings>) => void;
}

/* ── ROI and target ──────────────────────────────────────────────────────────────────────────── */

export function RoiSection({ rules, set, isEvery, draft, change }: SectionProps) {
  const isFlow = rules.against === 'flow' || rules.against === 'invested';
  return (
    <>
      <SettingCard title="How ROI is measured">
        <SettingRow label="ROI on" tip="Received less spent and interest, divided by this. Cash flow is only the cash the project was short of: spent and not yet received, from any account. CC in use is only the bank's part of that.">
          <Segmented label="ROI on" value={rules.against} options={[['spent', 'All spending'], ['cost', 'Spending and interest'], ['flow', 'Cash flow'], ['invested', 'CC in use']]} onChange={(against) => set({ against })} />
        </SettingRow>
        {isFlow ? (
          <SettingRow label={rules.against === 'flow' ? 'Take the cash flow' : 'Take the CC in use'} tip="It goes up and down. At its highest is the most money the project ever needed at the end of a day. On an average day counts every day since the first payment or receipt.">
            <Segmented label="Take it" value={rules.flowBy} options={[['highest', 'At its highest'], ['average', 'On an average day']]} onChange={(flowBy) => set({ flowBy })} />
          </SettingRow>
        ) : null}
        <SettingRow label="Target ROI" htmlFor="roi-target-pct" tip="The return the company wants from a project. The ROI page then says how far it is from it, and marks it on the chart. Empty: no target.">
          <span className="flex items-center gap-2">
            <Input id="roi-target-pct" type="number" inputMode="decimal" min="0" max={MAX_TARGET} step="any" placeholder="None" className="h-9 w-28 text-right" value={rules.target ?? ''} onChange={(event) => set({ target: event.target.value === '' ? null : Number(event.target.value) })} />
            <span className="text-sm text-muted-foreground">%</span>
          </span>
        </SettingRow>
      </SettingCard>
      <SettingCard title="On the pages">
        <SettingRow label="Open the ROI page by" tip="How its charts and rows are grouped to begin with. Anybody can switch it on the page, and that changes no figure.">
          <Segmented label="Open the ROI page by" value={rules.showBy} options={[['day', 'Day'], ['week', 'Week'], ['month', 'Month']]} onChange={(showBy) => set({ showBy })} />
        </SettingRow>
        {isEvery ? <SettingSwitch id="roi-dashboard" label="Show the ROI after interest on the Project Dashboard" tip="Off: the dashboard shows received less spent, and says that interest is not in it. The ROI page is not changed." checked={draft.onDashboard} onChange={(onDashboard) => change({ onDashboard })} /> : null}
      </SettingCard>
    </>
  );
}

/* ── Interest ────────────────────────────────────────────────────────────────────────────────── */

function Rates({ rules, set }: Pick<SectionProps, 'rules' | 'set'>) {
  const put = (index: number, changes: Partial<RoiRules['rates'][number]>) => set({ rates: rules.rates.map((rate, at) => (at === index ? { ...rate, ...changes } : rate)) });
  const isFirst = (index: number) => rules.rates[index]!.from === '' && rules.rates.findIndex((rate) => rate.from === '') === index;
  const add = () => {
    if (!rules.rates.some((rate) => rate.from === '')) return set({ rates: [{ from: '', pct: 0 }, ...rules.rates] });
    // The month after the last one entered, for the person to change.
    const last = rules.rates.map((rate) => rate.from).sort().at(-1) || new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date()).slice(0, 7);
    const from = new Date(Date.UTC(Number(last.slice(0, 4)), Number(last.slice(5, 7)), 1)).toISOString().slice(0, 7);
    set({ rates: [...rules.rates, { from, pct: rules.rates.at(-1)?.pct ?? 0 }] });
  };
  return (
    <div className="space-y-2 px-4 py-3">
      {rules.rates.length ? (
        <ul className="space-y-2" aria-label="Interest rates">
          {rules.rates.map((rate, index) => (
            <li key={index} className="grid grid-cols-[minmax(0,1fr)_auto_2rem] items-center gap-2 text-sm sm:grid-cols-[3rem_11rem_auto_2rem] sm:justify-start">
              <span className="hidden text-muted-foreground sm:block">From</span>
              {isFirst(index) ? <span className="truncate font-medium sm:px-3">The beginning</span> : <Input type="month" aria-label={`Rate ${index + 1} starts from`} className="h-9 min-w-0" value={rate.from} onChange={(event) => put(index, { from: event.target.value })} />}
              <span className="flex items-center gap-2">
                <Input type="number" inputMode="decimal" min="0" max="100" step="any" aria-label={`Rate ${index + 1}, % ${PER_WORDS[rules.ratePer]}`} className="h-9 w-20 text-right" value={rate.pct || ''} placeholder="0" onChange={(event) => put(index, { pct: Math.max(0, Number(event.target.value)) })} />
                <span className="whitespace-nowrap text-muted-foreground">% {PER_WORDS[rules.ratePer]}</span>
              </span>
              <Button type="button" variant="ghost" size="icon" className="h-8 w-8" aria-label={`Remove rate ${index + 1}`} onClick={() => set({ rates: rules.rates.filter((_, at) => at !== index) })}>
                <X className="h-4 w-4" />
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      <Button type="button" variant="outline" size="sm" onClick={add}>
        <Plus className="mr-1.5 h-4 w-4" />
        {rules.rates.length ? 'Add a later rate' : 'Add the rate'}
      </Button>
    </div>
  );
}

export function InterestSection({ rules, set, accounts }: SectionProps) {
  return (
    <>
      <SettingCard title="Interest on CC money" tip="CC is the bank's Cash Credit. What was paid from it for a project bears interest until the client's payments have paid it back. Data Control says what counts as paid from CC: everything spent, or only payments from a CC account.">
        <SettingSwitch id="roi-charge" label="Take the interest off the ROI" checked={rules.charge} onChange={(charge) => set({ charge })} />
      </SettingCard>
      {rules.charge ? (
        <>
          <SettingCard title="Rate">
            <SettingRow label="Use" tip="The bank's rate is the one in Bank Balance › Interest Rate, for each account and each day. Or set one rate here for all of them.">
              <Segmented label="Which rate" value={rules.rateFrom} options={[['bank', "The bank's rate"], ['own', 'A rate set here']]} onChange={(rateFrom) => set({ rateFrom })} />
            </SettingRow>
            {rules.rateFrom === 'bank' ? (
              accounts.length ? (
                accounts.map((account) => (
                  <div key={account.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
                    <span className="min-w-0 truncate text-muted-foreground" title={account.name}>{account.name}</span>
                    {account.pct === null ? <Link href="/bank-balance/interest-rate" target="_blank" rel="noopener" title="Opens in a new tab" className="shrink-0 font-medium text-amber-700 underline">No rate recorded</Link> : <span className="shrink-0 font-medium tabular-nums">{pctText(account.pct)} a year</span>}
                  </div>
                ))
              ) : <p className="px-4 py-3 text-sm text-muted-foreground">There is no Cash Credit account in Bank Balance.</p>
            ) : (
              <>
                <SettingRow label="The rate is">
                  <Segmented label="The rate is per" value={rules.ratePer} options={[['month', '% a month'], ['year', '% a year']]} onChange={(ratePer) => set({ ratePer })} />
                </SettingRow>
                <Rates rules={rules} set={set} />
              </>
            )}
          </SettingCard>
          <SettingCard title="How it is counted">
            <SettingRow label="Work out the interest" tip="Day by day, on each day's amount, is how Bank Balance and the bank count it. Week by week (Monday to Sunday) or month by month charges the whole week or month on one amount, the one now running included.">
              <Segmented
                label="Work out the interest" value={rules.count === 'days' ? 'day' : rules.every} options={[['day', 'Day by day'], ['week', 'Week by week'], ['month', 'Month by month']]}
                onChange={(every) => set(every === 'day' ? { count: 'days' } : { every, count: rules.count === 'days' ? 'highest' : rules.count })}
              />
            </SettingRow>
            {rules.count !== 'days' ? (
              <SettingRow label={`On the ${rules.every}'s`}>
                <Segmented label={`On the ${rules.every}'s`} value={rules.count} options={[['opening', 'Opening amount'], ['highest', 'Highest amount']]} onChange={(count) => set({ count })} />
              </SettingRow>
            ) : null}
            <SettingRow label="Add the interest to the CC money" tip="A bank debits the interest to the CC account every month, and it then bears interest too. Never: simple interest.">
              <Segmented label="Add the interest to the CC money" value={rules.adding} options={[['month', 'Every month'], ['year', 'Every 31 March'], ['never', 'Never']]} onChange={(adding) => set({ adding })} />
            </SettingRow>
          </SettingCard>
        </>
      ) : null}
    </>
  );
}

/* ── Data Control ────────────────────────────────────────────────────────────────────────────── */

export function DataSection({ rules, set, accounts }: SectionProps) {
  const isNarrow = rules.counts === 'cc';
  const isChosen = rules.accounts.length > 0;
  return (
    <>
      <SettingCard title="Money out">
        <SettingRow label="What counts as paid from CC" tip="Everything spent: a payment from a CC account is at that account's rate, and any other at the average rate of the CC accounts. Only payments from a CC account: the rest bears no interest, even where the money was moved from CC to a current account first.">
          <Segmented label="What counts as paid from CC" value={rules.counts} options={[['all', 'Everything spent'], ['cc', 'Only from a CC account']]} onChange={(counts) => set({ counts })} />
        </SettingRow>
        {isNarrow ? (
          <SettingRow label="CC accounts that count">
            <Segmented label="CC accounts that count" value={isChosen ? 'chosen' : 'all'} options={[['all', 'Every one'], ['chosen', 'Chosen ones']]} onChange={(which) => set({ accounts: which === 'all' ? [] : accounts.map((account) => account.id) })} />
          </SettingRow>
        ) : null}
        {isNarrow && isChosen
          ? accounts.map((account) => {
              const isOn = rules.accounts.includes(account.id);
              // None at all would read as every one, so the last stays on.
              return <SettingSwitch key={account.id} id={`roi-account-${account.id}`} label={account.name} checked={isOn} onChange={(on) => (on ? set({ accounts: [...rules.accounts, account.id] }) : rules.accounts.length > 1 ? set({ accounts: rules.accounts.filter((id) => id !== account.id) }) : undefined)} />;
            })
          : null}
        {isNarrow ? <SettingSwitch id="roi-unknown" label="Count a payment with no bank account on record too" tip="For payments marked by hand in Daily Requisition, or made before Bank Balance was in use. At the bank's rate, it takes the average of the CC accounts that count." checked={rules.unknown === 'cc'} onChange={(on) => set({ unknown: on ? 'cc' : 'leave' })} /> : null}
      </SettingCard>
      <SettingCard title="Money in">
        <SettingRow label="What pays the CC money back" tip="The oldest money is paid back first. Money received beyond that goes against what is paid from CC next. A receipt entered as an adjustment moved no money, so it pays nothing back.">
          <Segmented label="What pays the CC money back" value={rules.lowers} options={[['all', 'Every client receipt'], ['cc', 'Only into a CC account']]} onChange={(lowers) => set({ lowers })} />
        </SettingRow>
      </SettingCard>
    </>
  );
}

/* ── Field Control ───────────────────────────────────────────────────────────────────────────── */

export function FieldSection({ draft, change }: SectionProps) {
  return <ColumnEditor<RoiListKey> lists={ROI_LISTS} noun="field" columns={draft.columns} onChange={(columns) => change({ columns })} />;
}
