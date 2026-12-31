'use client';

/**
 * Project Dashboard › Settings: one screen. The parts are listed at the side (across the top on a
 * phone) and share one draft, so somebody can go between them and save once. Beside them, what the
 * draft makes of a real project before anything is saved.
 */

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowRight, Database, Loader2, Percent, RotateCcw, Save, SlidersHorizontal, Target, type LucideIcon } from 'lucide-react';

import { BGDenied, BGLoading } from '@/components/bank-guarantee/bg-kit';
import { Amount, BtError } from '@/components/bill-tracking/bt-ui';
import { SearchSelect } from '@/components/driver-management/trips/trip-ui';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { InfoTip } from '@/components/shared/info-tip';
import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { useToast } from '@/hooks/use-toast';
import type { ProjectChoice } from '@/lib/project-dashboard/figures';
import { DEFAULT_ROI_RULES, type RoiRules } from '@/lib/project-dashboard/roi';
import { percentWords } from '@/lib/project-dashboard/roi-figures';
import { roiChanges, rulesOf, rulesProblem, type RoiChanges, type RoiSettings } from '@/lib/project-dashboard/roi-settings';
import { cn } from '@/lib/utils';

import { useProjectChoices, useRoiPreview, useRoiSettings, type RoiSettingsAnswer } from './api';
import { Note } from './roi-ui';
import { DataSection, FieldSection, InterestSection, RoiSection, type SectionProps } from './settings-pages';

type SectionId = 'roi' | 'interest' | 'data-control' | 'field-control';
const SECTIONS: readonly { id: SectionId; title: string; icon: LucideIcon; Body: (props: SectionProps) => React.ReactNode; /** It holds rules, which a project can have of its own. */ hasRules: boolean }[] = [
  { id: 'roi', title: 'ROI & Target', icon: Target, Body: RoiSection, hasRules: true },
  { id: 'interest', title: 'Interest', icon: Percent, Body: InterestSection, hasRules: true },
  { id: 'data-control', title: 'Data Control', icon: Database, Body: DataSection, hasRules: true },
  { id: 'field-control', title: 'Field Control', icon: SlidersHorizontal, Body: FieldSection, hasRules: false },
];
const HOME = '/project-dashboard/settings';
const EVERY = 'every';
const WHEN = new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' });

/* ── What it does to a project ───────────────────────────────────────────────────────────────── */

function Preview({ projects, settings, stored, target }: { projects: readonly ProjectChoice[]; settings: RoiSettings; stored: RoiSettings; target: string | null }) {
  const [picked, setPicked] = useState<string | null>(null);
  // One that follows the rules on the screen, before one that has its own.
  const projectId = target ?? picked ?? (projects.find((project) => !Object.hasOwn(settings.own, project.id)) ?? projects[0])?.id ?? null;
  const isApart = target === null && projectId !== null && Object.hasOwn(settings.own, projectId);
  const rules = projectId ? rulesOf(settings, projectId).rules : DEFAULT_ROI_RULES;
  const isProblem = rulesProblem(rules) !== null;
  const isChanged = projectId !== null && JSON.stringify(rules) !== JSON.stringify(rulesOf(stored, projectId).rules);
  const { data, error, loading } = useRoiPreview(isProblem ? null : projectId, rules);
  if (!projects.length) return null;
  const percent = (value: number | null) => <span className={cn(value !== null && value < 0 && 'text-rose-600')}>{percentWords(value)}</span>;
  const lines = data
    ? [
        { label: rules.charge ? 'ROI after interest' : 'ROI', now: percent(data.now.roiPct), then: percent(data.then.roiPct), isSame: data.now.roiPct === data.then.roiPct },
        { label: 'Interest so far', now: <Amount value={data.now.interest} compact />, then: <Amount value={data.then.interest} compact />, isSame: data.now.interest === data.then.interest },
        { label: 'CC in use now', now: <Amount value={data.now.balance} compact />, then: <Amount value={data.then.balance} compact />, isSame: data.now.balance === data.then.balance },
        { label: 'Left after interest', now: <Amount value={data.now.after} compact signed />, then: <Amount value={data.then.after} compact signed />, isSame: data.now.after === data.then.after },
      ]
    : [];
  return (
    <section aria-label="What it does to a project" aria-busy={loading} className="rounded-xl border border-border bg-card shadow-sm">
      <header className="flex min-h-12 items-center justify-between gap-2 border-b border-border px-4 py-2.5">
        <h2 className="flex items-center gap-1.5 text-sm font-semibold">
          What it does
          <InfoTip label="About this preview">The figures of one real project by the rules as they are saved, and by the rules on this screen. Nothing is saved until you press Save Changes.</InfoTip>
        </h2>
        {loading ? <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-label="Working it out" /> : null}
      </header>
      <div className="space-y-3 p-4">
        {target === null ? (
          <div>
            <label htmlFor="roi-preview-project" className="sr-only">Project to try it on</label>
            <SearchSelect id="roi-preview-project" options={projects.map((project) => ({ value: project.id, label: project.name, hint: project.code ?? undefined }))} value={projectId} onChange={setPicked} emptyText="No project matches." />
          </div>
        ) : null}
        {isProblem ? (
          <p className="text-sm text-muted-foreground">It is worked out once the rules are complete.</p>
        ) : error ? (
          <p role="alert" className="text-sm text-rose-700">{error}</p>
        ) : !data ? (
          <div className="space-y-2" aria-hidden="true">{[0, 1, 2, 3].map((line) => <Skeleton key={line} className="h-9 w-full rounded-md" />)}</div>
        ) : (
          <>
            <dl className={cn('divide-y divide-border/70', loading && 'opacity-60')}>
              {lines.map((line) => (
                <div key={line.label} className="py-2 first:pt-0 last:pb-0">
                  <dt className="text-xs text-muted-foreground">{line.label}</dt>
                  <dd className="mt-0.5 flex flex-wrap items-center gap-x-2 text-sm font-semibold tabular-nums">
                    {!isChanged || line.isSame ? line.now : (
                      <>
                        <span className="font-normal text-muted-foreground line-through decoration-muted-foreground/50"><span className="sr-only">Now </span>{line.now}</span>
                        <ArrowRight className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                        <span><span className="sr-only">With the changes </span>{line.then}</span>
                      </>
                    )}
                  </dd>
                </div>
              ))}
            </dl>
            {isApart ? <p className="text-xs text-muted-foreground">This project has rules of its own, so the rules for every project do not change it.</p> : !isChanged ? <p className="text-xs text-muted-foreground">Change a rule to see here what it does.</p> : null}
          </>
        )}
      </div>
    </section>
  );
}

/* ── The screen ──────────────────────────────────────────────────────────────────────────────── */

function Screen({ answer, projects, section, onSection, target, onTarget, save }: { answer: RoiSettingsAnswer; projects: readonly ProjectChoice[]; section: SectionId; onSection: (id: SectionId) => void; target: string | null; onTarget: (id: string | null) => void; save: (changes: RoiChanges) => Promise<void> }) {
  const { toast } = useToast();
  const router = useRouter();
  const stored = answer.settings;
  const [draft, setDraft] = useState<RoiSettings>(stored);
  const [saving, setSaving] = useState(false);
  /** Where somebody was going when they were asked about their changes. */
  const [leaving, setLeaving] = useState<string | null>(null);
  /** Rules of its own that were switched off here, for when they are switched on again. */
  const [setAside, setSetAside] = useState<Record<string, RoiRules>>({});
  const change = (changes: Partial<RoiSettings>) => setDraft((held) => ({ ...held, ...changes }));

  const changes = useMemo(() => roiChanges(stored, draft), [stored, draft]);
  const isDirty = Object.keys(changes).length > 0;
  const problem = [draft.rules, ...Object.values(draft.own)].map(rulesProblem).find(Boolean) ?? null;
  const { rules, isOwn } = target ? rulesOf(draft, target) : { rules: draft.rules, isOwn: false };
  /** A project on the rules of every project shows them, with nothing to press. */
  const isBorrowed = target !== null && !isOwn;
  const set = (its: Partial<RoiRules>) => change(target ? { own: { ...draft.own, [target]: { ...rules, ...its } } } : { rules: { ...draft.rules, ...its } });
  const setOwn = (on: boolean) => {
    if (!target) return;
    const { [target]: gone, ...others } = draft.own;
    if (gone) setSetAside((held) => ({ ...held, [target]: gone }));
    change({ own: on ? { ...others, [target]: setAside[target] ?? stored.own[target] ?? draft.rules } : others });
  };
  const chosen = SECTIONS.find((one) => one.id === section)!;
  const ownCount = Object.keys(draft.own).length;

  // With changes that are not saved, any link to another page asks first, and so does closing the tab.
  useEffect(() => {
    if (!isDirty) return;
    const onClose = (event: BeforeUnloadEvent) => event.preventDefault();
    const onClick = (event: MouseEvent) => {
      const link = event.target instanceof Element ? event.target.closest('a[href]') : null;
      if (!(link instanceof HTMLAnchorElement) || link.target || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || link.origin !== window.location.origin) return;
      event.preventDefault();
      event.stopPropagation();
      setLeaving(`${link.pathname}${link.search}${link.hash}`);
    };
    window.addEventListener('beforeunload', onClose);
    document.addEventListener('click', onClick, true);
    return () => {
      window.removeEventListener('beforeunload', onClose);
      document.removeEventListener('click', onClick, true);
    };
  }, [isDirty]);

  const submit = async () => {
    setSaving(true);
    try {
      await save(changes);
      toast({ title: 'Settings saved' });
    } catch (error) {
      toast({ title: 'The settings were not saved', description: error instanceof Error ? error.message : 'Try again.', variant: 'destructive' });
      setSaving(false);
    }
  };
  const buttons = (className: string) => (
    <div className={className}>
      <Button type="button" variant="outline" disabled={!isDirty || saving} onClick={() => setDraft(stored)}>Discard</Button>
      <Button type="button" disabled={!isDirty || saving || Boolean(problem)} onClick={() => void submit()}>
        {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> : <Save className="mr-2 h-4 w-4" aria-hidden="true" />}
        Save Changes
      </Button>
    </div>
  );

  return (
    <div className="space-y-4">
      <PageHeader
        title="Project Dashboard Settings"
        backHref="/project-dashboard" backLabel="Back to Project Dashboard"
        meta={answer.changed ? [{ label: 'Last changed', value: `${WHEN.format(new Date(answer.changed.at))}${answer.changed.by ? ` by ${answer.changed.by}` : ''}` }] : undefined}
        actions={answer.mayEdit ? buttons('hidden items-center gap-2 lg:flex') : undefined}
      />
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[12.5rem_minmax(0,1fr)] xl:grid-cols-[12.5rem_minmax(0,46rem)_minmax(17rem,20rem)] xl:gap-6">
        <nav aria-label="Settings" className="min-w-0 lg:sticky lg:top-[calc(var(--app-header-offset,4rem)+1rem)]">
          <ul className="grid grid-cols-4 gap-1 lg:grid-cols-1">
            {SECTIONS.map(({ id, title, icon: Icon }) => (
              <li key={id} className="min-w-0">
                <button
                  type="button" aria-current={id === section ? 'page' : undefined} onClick={() => onSection(id)}
                  className={cn('flex h-full min-h-10 w-full flex-col items-center justify-center gap-1 rounded-lg px-1 py-2 text-center text-[11px] font-medium leading-tight sm:flex-row sm:gap-2 sm:px-3 sm:text-sm lg:justify-start lg:text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', id === section ? 'bg-primary/10 text-primary' : 'text-muted-foreground hover:bg-muted hover:text-foreground')}
                >
                  <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                  {title}
                </button>
              </li>
            ))}
          </ul>
        </nav>

        <div className="min-w-0 space-y-4">
          {!answer.mayEdit ? <Note tone="plain">You can look at these settings. Changing them takes Project Dashboard › Settings › Edit.</Note> : null}
          {problem ? <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm font-medium text-rose-700">{problem}</p> : null}
          {chosen.hasRules ? (
            <div className="flex flex-col gap-3 rounded-xl border border-border bg-card px-4 py-3 shadow-sm sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
              <span className="flex min-w-0 flex-1 flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-3">
                <label htmlFor="roi-target" className="flex shrink-0 items-center gap-1.5 text-sm font-medium">
                  Rules for
                </label>
                <span className="w-full min-w-0 sm:max-w-xs">
                  <SearchSelect
                    id="roi-target" value={target ?? EVERY} onChange={(id) => onTarget(id === EVERY ? null : id)} emptyText="No project matches."
                    options={[
                      { value: EVERY, label: 'Every project', hint: ownCount ? `Except ${ownCount} with rules of ${ownCount === 1 ? 'its' : 'their'} own` : undefined },
                      ...projects.map((project) => ({ value: project.id, label: project.name, hint: Object.hasOwn(draft.own, project.id) ? 'Rules of its own' : project.code ?? undefined })),
                    ]}
                  />
                </span>
              </span>
              {target ? (
                <span className="flex items-center justify-between gap-3 text-sm">
                  <span className="flex items-center gap-1.5">
                    <label htmlFor="roi-own">Rules of its own</label>
                    <InfoTip label="About rules of its own">Off: the project follows the rules for every project. On: ROI &amp; Target, Interest and Data Control are its own, all three together.</InfoTip>
                  </span>
                  <Switch id="roi-own" checked={!isBorrowed} disabled={!answer.mayEdit || saving} onCheckedChange={setOwn} />
                </span>
              ) : null}
            </div>
          ) : null}
          <fieldset disabled={!answer.mayEdit || saving || (chosen.hasRules && isBorrowed)} className="min-w-0 space-y-4 disabled:opacity-60">
            <chosen.Body rules={rules} set={set} accounts={answer.accounts} isEvery={target === null} draft={draft} change={change} />
            {chosen.hasRules ? (
              <Button type="button" variant="ghost" size="sm" className="text-muted-foreground" disabled={JSON.stringify(rules) === JSON.stringify(DEFAULT_ROI_RULES)} onClick={() => set(DEFAULT_ROI_RULES)}>
                <RotateCcw className="mr-1.5 h-4 w-4" aria-hidden="true" />
                Put all rules back to the standard
              </Button>
            ) : null}
          </fieldset>
        </div>

        {chosen.hasRules ? (
          <aside className="min-w-0 lg:col-start-2 xl:sticky xl:top-[calc(var(--app-header-offset,4rem)+1rem)] xl:col-start-3">
            <Preview projects={projects} settings={draft} stored={stored} target={target} />
          </aside>
        ) : null}
      </div>
      {/* On a phone the header is out of sight by the time something is changed. */}
      {answer.mayEdit && isDirty ? buttons('sticky bottom-3 z-20 grid grid-cols-[auto_minmax(0,1fr)] gap-2 rounded-xl border border-border bg-card p-2 shadow-lg lg:hidden') : null}
      <ConfirmDialog
        open={leaving !== null} onOpenChange={(isOpen) => !isOpen && setLeaving(null)} title="Leave without saving?" description="The changes on this screen are not saved yet." confirmLabel="Leave" destructive
        onConfirm={() => {
          if (leaving) router.push(leaving);
        }}
      />
    </div>
  );
}

export default function RoiSettingsHub({ section: opened }: { section?: string }) {
  const { data, error, refused, loading, version, reload, save } = useRoiSettings();
  const projects = useProjectChoices();
  const known = SECTIONS.find((one) => one.id === opened)?.id;
  const [section, setSection] = useState<SectionId>(known ?? 'roi');
  const [target, setTarget] = useState<string | null>(null);
  const go = (id: SectionId) => {
    setSection(id);
    // The address follows without leaving the page, so what is changed and not saved stays.
    window.history.replaceState(null, '', `${HOME}/${id}`);
  };
  return (
    <main className="w-full px-2 py-4 sm:px-3 md:px-4">
      {refused ? <BGDenied what="see the Project Dashboard settings" /> : error ? <BtError message={error} onRetry={reload} /> : loading || !data ? <BGLoading /> : (
        <>
          {opened && !known ? <div className="mb-4"><Note>There is no such settings page. These are the settings there are.</Note></div> : null}
          {projects.error ? <div className="mb-4"><BtError message={`The projects could not be read, so rules can only be set for every project. ${projects.error}`} onRetry={projects.refused ? undefined : projects.reload} /></div> : null}
          {/* Saved, the screen starts again from what is stored. */}
          <Screen key={version} answer={data} projects={projects.data ?? []} section={section} onSection={go} target={target} onTarget={setTarget} save={save} />
        </>
      )}
    </main>
  );
}
