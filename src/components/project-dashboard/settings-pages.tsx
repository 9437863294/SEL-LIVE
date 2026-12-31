'use client';

/**
 * The pages of Project Dashboard › Settings. Interest and Data Control hold the rules of ROI, for
 * every project or for one with rules of its own; Field Control what the ROI page shows. Their pieces
 * are Bank Guarantee's.
 */

import { type ReactNode } from 'react';
import Link from 'next/link';
import { Plus, X } from 'lucide-react';

import { Choice, Line, ListEditor as ColumnEditor } from '@/components/bank-guarantee/settings-control';
import { Block, SettingsFrame, SwitchRow, useSettingsDraft } from '@/components/bank-guarantee/settings-parts';
import { SearchSelect } from '@/components/driver-management/trips/trip-ui';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { ProjectChoice } from '@/lib/project-dashboard/figures';
import type { RoiRules } from '@/lib/project-dashboard/roi';
import { PER_WORDS, ROI_LISTS, pctText, roiChanges, rulesProblem, type RoiChanges, type RoiListKey } from '@/lib/project-dashboard/roi-settings';

import type { RoiSettingsAnswer } from './api';

export interface SettingsPageProps {
  answer: RoiSettingsAnswer;
  projects: readonly ProjectChoice[];
  /** The project whose rules are open; null for every project. */
  target: string | null;
  onTarget: (id: string | null) => void;
  save: (changes: RoiChanges) => Promise<void>;
}

const EVERY = 'every';

/** What both pages of rules share: whose rules they are, and what a change goes into. */
function useRules({ answer, target }: SettingsPageProps) {
  const { draft, dirty, change } = useSettingsDraft(answer.settings, ['rules', 'own', 'onDashboard'] as const);
  const own = target && Object.hasOwn(draft.own, target) ? draft.own[target]! : null;
  const rules = own ?? draft.rules;
  return {
    draft, dirty, change, rules,
    /** A project on the company's rules shows them, with nothing to press. */
    isBorrowed: target !== null && !own,
    set: (changes: Partial<RoiRules>) => change(target ? { own: { ...draft.own, [target]: { ...rules, ...changes } } } : { rules: { ...draft.rules, ...changes } }),
    setOwn: (on: boolean) => {
      if (!target) return;
      const { [target]: _gone, ...others } = draft.own;
      change({ own: on ? { ...others, [target]: draft.rules } : others });
    },
    problem: [draft.rules, ...Object.values(draft.own)].map(rulesProblem).find(Boolean) ?? null,
  };
}

function RulesFrame({ title, page, its, children }: { title: string; page: SettingsPageProps; its: ReturnType<typeof useRules>; children: ReactNode }) {
  const { answer, projects, target, onTarget, save } = page;
  const options = [
    { value: EVERY, label: 'Every project', hint: 'Except those with rules of their own' },
    ...projects.map((project) => ({ value: project.id, label: project.name, hint: Object.hasOwn(its.draft.own, project.id) ? 'Rules of its own' : project.code ?? undefined })),
  ];
  const lead = (
    <Block title="Whose rules">
      <Line label="These rules are for">
        <span className="w-full sm:w-80">
          <label htmlFor="roi-target" className="sr-only">
            Whose rules these are
          </label>
          <SearchSelect id="roi-target" options={options} value={target ?? EVERY} onChange={(id) => onTarget(id === EVERY ? null : id)} emptyText="No project matches." />
        </span>
      </Line>
    </Block>
  );
  return (
    <SettingsFrame title={title} backHref="/project-dashboard/settings" backLabel="Back to Project Dashboard settings" mayEdit={answer.mayEdit} dirty={its.dirty} problem={its.problem} onSave={() => save(roiChanges(answer.settings, { ...answer.settings, ...its.draft }))} lead={lead}>
      {target ? (
        <Block title="Rules of its own">
          <SwitchRow id="roi-own" label="This project has rules of its own" tip="Off: it follows the rules for every project. The rules on both Interest and Data Control go together." checked={!its.isBorrowed} onChange={its.setOwn} />
        </Block>
      ) : null}
      <fieldset disabled={its.isBorrowed} className="min-w-0 space-y-4 disabled:opacity-60">
        {children}
      </fieldset>
    </SettingsFrame>
  );
}

/* ── Interest ────────────────────────────────────────────────────────────────────────────────── */

function Rates({ rules, set }: { rules: RoiRules; set: (changes: Partial<RoiRules>) => void }) {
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
    <div className="space-y-2">
      <ul className="space-y-2" aria-label="Interest rates">
        {rules.rates.map((rate, index) => (
          <li key={index} className="flex flex-wrap items-center gap-2 rounded-md border px-3 py-2 text-sm">
            <span className="shrink-0">From</span>
            {isFirst(index) ? <span className="w-40 font-medium">the beginning</span> : <Input type="month" aria-label={`Rate ${index + 1} starts from`} className="h-9 w-40" value={rate.from} onChange={(event) => put(index, { from: event.target.value })} />}
            <Input type="number" inputMode="decimal" min="0" max="100" step="any" aria-label={`Rate ${index + 1}, % ${PER_WORDS[rules.ratePer]}`} className="h-9 w-28 text-right" value={rate.pct || ''} placeholder="0" onChange={(event) => put(index, { pct: Math.max(0, Number(event.target.value)) })} />
            <span className="text-muted-foreground">% {PER_WORDS[rules.ratePer]}</span>
            <Button type="button" variant="ghost" size="icon" className="ml-auto h-8 w-8" aria-label={`Remove rate ${index + 1}`} onClick={() => set({ rates: rules.rates.filter((_, at) => at !== index) })}>
              <X className="h-4 w-4" />
            </Button>
          </li>
        ))}
      </ul>
      <Button type="button" variant="outline" size="sm" onClick={add}>
        <Plus className="mr-1.5 h-4 w-4" />
        {rules.rates.length ? 'Add a later rate' : 'Add the rate'}
      </Button>
    </div>
  );
}

export function InterestSettings(page: SettingsPageProps) {
  const its = useRules(page);
  const { rules, set } = its;
  return (
    <RulesFrame title="Interest" page={page} its={its}>
      <Block title="Interest on CC money" tip="CC is the bank's Cash Credit. What was paid from it for a project bears interest until the client's payments have paid it back. Data Control says what counts as paid from CC: everything spent, or only payments from a CC account.">
        <SwitchRow id="roi-charge" label="Take the interest off the ROI" checked={rules.charge} onChange={(charge) => set({ charge })} />
      </Block>
      {rules.charge ? (
        <>
          <Block title="Rate">
            <Line label="Use" tip="The bank's rate is the one in Bank Balance › Interest Rate, for each account and each day. Or set one rate here for all of them.">
              <Choice label="Which rate" value={rules.rateFrom} options={[['bank', "The bank's rate"], ['own', 'A rate set here']] as const} onChange={(rateFrom) => set({ rateFrom })} />
            </Line>
            {rules.rateFrom === 'bank' ? (
              page.answer.accounts.length ? (
                <ul className="divide-y rounded-md border text-sm" aria-label="CC accounts and their rates today">
                  {page.answer.accounts.map((account) => (
                    <li key={account.id} className="flex items-center justify-between gap-3 px-3 py-2">
                      <span className="min-w-0 truncate">{account.name}</span>
                      {account.pct === null ? <Link href="/bank-balance/interest-rate" className="shrink-0 font-medium text-amber-700 underline">No rate recorded</Link> : <span className="shrink-0 font-medium tabular-nums">{pctText(account.pct)} a year</span>}
                    </li>
                  ))}
                </ul>
              ) : <p className="text-sm text-muted-foreground">There is no Cash Credit account in Bank Balance.</p>
            ) : (
              <>
                <Line label="The rate is">
                  <Choice label="The rate is per" value={rules.ratePer} options={[['month', '% a month'], ['year', '% a year']] as const} onChange={(ratePer) => set({ ratePer })} />
                </Line>
                <Rates rules={rules} set={set} />
              </>
            )}
          </Block>
          <Block title="How it is counted">
            <Line label="Work out the interest" tip="Day by day, on each day's amount, is how Bank Balance and the bank count it. Week by week (Monday to Sunday) or month by month charges the whole week or month on one amount, the one now running included.">
              <Choice
                label="Work out the interest" value={rules.count === 'days' ? 'day' : rules.every} options={[['day', 'Day by day'], ['week', 'Week by week'], ['month', 'Month by month']] as const}
                onChange={(every) => set(every === 'day' ? { count: 'days' } : { every, count: rules.count === 'days' ? 'highest' : rules.count })}
              />
            </Line>
            {rules.count !== 'days' ? (
              <Line label={`On the ${rules.every}'s`}>
                <Choice label={`On the ${rules.every}'s`} value={rules.count} options={[['opening', 'Opening amount'], ['highest', 'Highest amount']] as const} onChange={(count) => set({ count })} />
              </Line>
            ) : null}
            <Line label="Add the interest to the CC money" tip="A bank debits the interest to the CC account every month, and it then bears interest too. Never: simple interest.">
              <Choice label="Add the interest to the CC money" value={rules.adding} options={[['month', 'Every month'], ['year', 'Every 31 March'], ['never', 'Never']] as const} onChange={(adding) => set({ adding })} />
            </Line>
          </Block>
        </>
      ) : null}
      <Block title="ROI">
        <Line label="ROI on" tip="Received less spent and interest, divided by this. Cash flow is only the cash the project was short of: spent and not yet received, from any account. CC in use is only the bank's part of that.">
          <Choice label="ROI on" value={rules.against} options={[['spent', 'All spending'], ['cost', 'Spending and interest'], ['flow', 'Cash flow'], ['invested', 'CC in use']] as const} onChange={(against) => set({ against })} />
        </Line>
        {rules.against === 'flow' || rules.against === 'invested' ? (
          <Line label={rules.against === 'flow' ? 'Take the cash flow' : 'Take the CC in use'} tip="It goes up and down. At its highest is the most money the project ever needed at the end of a day. On an average day counts every day since the first payment or receipt.">
            <Choice label="Take it" value={rules.flowBy} options={[['highest', 'At its highest'], ['average', 'On an average day']] as const} onChange={(flowBy) => set({ flowBy })} />
          </Line>
        ) : null}
        <Line label="Open the ROI page by" tip="How its charts and rows are grouped to begin with. Anybody can switch it on the page, and that changes no figure.">
          <Choice label="Open the ROI page by" value={rules.showBy} options={[['day', 'Day'], ['week', 'Week'], ['month', 'Month']] as const} onChange={(showBy) => set({ showBy })} />
        </Line>
      </Block>
    </RulesFrame>
  );
}

/* ── Data Control ────────────────────────────────────────────────────────────────────────────── */

export function DataControlSettings(page: SettingsPageProps) {
  const its = useRules(page);
  const { rules, set, draft, change } = its;
  const { accounts } = page.answer;
  const isNarrow = rules.counts === 'cc';
  const isChosen = rules.accounts.length > 0;
  return (
    <RulesFrame title="Data Control" page={page} its={its}>
      <Block title="Money out">
        <Line label="What counts as paid from CC" tip="Everything spent: a payment from a CC account is at that account's rate, and any other at the average rate of the CC accounts. Only payments from a CC account: the rest bears no interest, even where the money was moved from CC to a current account first.">
          <Choice label="What counts as paid from CC" value={rules.counts} options={[['all', 'Everything spent'], ['cc', 'Only payments from a CC account']] as const} onChange={(counts) => set({ counts })} />
        </Line>
        {isNarrow ? (
          <Line label="CC accounts that count">
            <Choice label="CC accounts that count" value={isChosen ? 'chosen' : 'all'} options={[['all', 'Every one'], ['chosen', 'Chosen ones']] as const} onChange={(which) => set({ accounts: which === 'all' ? [] : accounts.map((account) => account.id) })} />
          </Line>
        ) : null}
        {isNarrow && isChosen
          ? accounts.map((account) => {
              const isOn = rules.accounts.includes(account.id);
              // None at all would read as every one.
              return <SwitchRow key={account.id} id={`roi-account-${account.id}`} label={account.name} checked={isOn} onChange={(on) => (on ? set({ accounts: [...rules.accounts, account.id] }) : rules.accounts.length > 1 ? set({ accounts: rules.accounts.filter((id) => id !== account.id) }) : undefined)} />;
            })
          : null}
        {isNarrow ? <SwitchRow id="roi-unknown" label="Count a payment with no bank account on record as paid from CC" tip="For payments marked by hand in Daily Requisition, or made before Bank Balance was in use. At the bank's rate, it takes the average of the CC accounts that count." checked={rules.unknown === 'cc'} onChange={(on) => set({ unknown: on ? 'cc' : 'leave' })} /> : null}
      </Block>
      <Block title="Money in">
        <Line label="What pays the CC money back" tip="The oldest money is paid back first. Money received beyond that goes against what is paid from CC next. A receipt entered as an adjustment moved no money, so it pays nothing back.">
          <Choice label="What pays the CC money back" value={rules.lowers} options={[['all', 'Every client receipt'], ['cc', 'Only receipts into a CC account']] as const} onChange={(lowers) => set({ lowers })} />
        </Line>
      </Block>
      {page.target === null ? (
        <Block title="Project Dashboard">
          <SwitchRow id="roi-dashboard" label="Show the ROI after interest on the Project Dashboard" tip="Off: the dashboard shows received less spent, and says that interest is not in it. The ROI page is not changed." checked={draft.onDashboard} onChange={(onDashboard) => change({ onDashboard })} />
        </Block>
      ) : null}
    </RulesFrame>
  );
}

/* ── Field Control ───────────────────────────────────────────────────────────────────────────── */

export function FieldControlSettings({ answer, save }: SettingsPageProps) {
  const { draft, dirty, change } = useSettingsDraft(answer.settings, ['columns'] as const);
  return (
    <SettingsFrame title="Field Control" backHref="/project-dashboard/settings" backLabel="Back to Project Dashboard settings" mayEdit={answer.mayEdit} dirty={dirty} onSave={() => save(roiChanges(answer.settings, { ...answer.settings, ...draft }))}>
      <ColumnEditor<RoiListKey> lists={ROI_LISTS} noun="field" columns={draft.columns} onChange={(columns) => change({ columns })} />
    </SettingsFrame>
  );
}
