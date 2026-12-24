'use client';

/**
 * The JMC serial-number editor, shared by Billing Recon and Project Management.
 *
 * A JMC number is drawn from one counter per (project, Scope 2, Scope 1) — the document id is
 * `jmcSerialConfigId(projectId, scope1, scope2)` (src/lib/jmc-module.ts). Which collection holds
 * that counter depends on who is numbering and whether the project's Billing Recon data has been
 * separated (src/lib/billing-recon/register.ts):
 *   - Billing Recon always numbers from `billingReconSerialConfigs` (its MVAC entries draw from the
 *     same counter ids).
 *   - Project Management and Subcontractors number from `projectJmcSerialCollection(project)` —
 *     the same shared counter until the project is separated, `projectJmcSerialConfigs` after.
 *
 * The host passes both rules in (`serialCollection`, `boqCollection`), so this component holds no
 * opinion about registers. The scope pairs it lists come from the host's BOQ collection, exactly as
 * the original Billing Recon page did. What a save stores is worked out in
 * src/lib/project-management-jmc-series.ts.
 *
 * The three function props are fetch dependencies: pass module-level functions or memoised ones,
 * or every render re-reads Firestore.
 *
 * Styling is the app's shared look only (cards, badges, theme tokens) — nothing here takes a
 * module's colours — so it looks right in whichever module hosts it. The host wraps it in its own
 * page container.
 */

import { useCallback, useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { CheckCircle2, FolderOpen, Hash, Layers, Loader2, Save, type LucideIcon } from 'lucide-react';
import { collection, doc, getDoc, getDocs } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { runTransaction } from '@/lib/firestore-safe-writes';
import type { BoqItem, Project, SerialNumberConfig } from '@/lib/types';
import { jmcSerialConfigId } from '@/lib/jmc-module';
import { fromServer, readableFailure } from '@/lib/project-management-jmc-desk';
import { BLANK_SERIES, isSeriesEdited, nextSeriesNumber, planSeriesSave, type SeriesRepeat } from '@/lib/project-management-jmc-series';
import { useAttemptToast } from '@/components/jmc/use-attempt-toast';
import { PmLoadError } from '@/components/project-management/pm-page-states';
import { useUnsavedGuard } from '@/components/project-management/use-unsaved-guard';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { InfoTip } from '@/components/shared/info-tip';
import { PageHeader, type HeaderCrumb } from '@/components/shared/page-header';
import { SearchInput } from '@/components/shared/filter-bar';
import { StatusBadge } from '@/components/shared/status-badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion';
import { useAuth } from '@/components/auth/AuthProvider';
import { logUserActivity } from '@/lib/activity-logger';
import { cn } from '@/lib/utils';

export interface JmcSerialNumberEditorProps {
  title: string;
  description?: ReactNode;
  icon?: LucideIcon;
  backHref: string;
  backLabel?: string;
  /** The path above the title, where the host shows one. */
  breadcrumbs?: HeaderCrumb[];
  /** Top-level collection the project's JMC counters are read from and saved to. */
  serialCollection: (project: Project) => string;
  /** Subcollection under `projects/{id}` whose Scope 1 / Scope 2 pairs are listed. */
  boqCollection: (project: Project) => string;
  /** Limits which projects are listed (and read). Every project when omitted. */
  projectFilter?: (project: Project) => boolean;
  /** `module` on the activity-log row a save writes. */
  activityModule: string;
  /** False renders every field read-only and hides Save. */
  canEdit: boolean;
  /** Shown under the header once the projects are loaded — e.g. which counter is being edited. */
  notice?: (projects: Project[]) => ReactNode;
  /** Outer wrapper classes; defaults to a plain stacked container (the host supplies the padding). */
  className?: string;
  /** Buttons for the header's action area. */
  headerActions?: ReactNode;
  /** A row of the host's own controls between the notice and the list (e.g. a project filter). */
  toolbar?: ReactNode;
  /** What to say when no project is listed. */
  emptyText?: ReactNode;
}

const DEFAULT_CLASS = 'w-full min-w-0 space-y-4';
const CARD_CLASS = 'rounded-2xl border-border/60 shadow-sm';

const abbreviation = (value: unknown) => String(value ?? '').substring(0, 3).toUpperCase();

/** Scope 2 → sorted Scope 1 values found on a project's BOQ. */
type ProjectScopes = Record<string, string[]>;

/** One series: the counter's id, and what it numbers. */
interface SeriesTarget {
  project: Project;
  slug: string;
  scope1: string;
  scope2: string;
}

function without<T>(record: Record<string, T>, key: string): Record<string, T> {
  const next = { ...record };
  delete next[key];
  return next;
}

function repeatText({ live, from, to }: SeriesRepeat): string {
  const numbers = from === to ? `number ${from} is` : `numbers ${from} to ${to} are`;
  return `The next number of this series is ${live}. If you set it back to ${from}, ${numbers} given out a second time, and there may already be records that carry ${from === to ? 'it' : 'them'}.`;
}

export function JmcSerialNumberEditor({
  title,
  description,
  icon,
  backHref,
  backLabel = 'Back to settings',
  breadcrumbs,
  serialCollection,
  boqCollection,
  projectFilter,
  activityModule,
  canEdit,
  notice,
  className,
  headerActions,
  toolbar,
  emptyText,
}: JmcSerialNumberEditorProps) {
  const { toast, startAttempt, fail } = useAttemptToast();
  const { user } = useAuth();
  const [projects, setProjects] = useState<Project[]>([]);
  const [scopes, setScopes] = useState<Record<string, ProjectScopes>>({});
  /** Each series as it was read; a suggestion for one that was never saved. */
  const [configs, setConfigs] = useState<Record<string, SerialNumberConfig>>({});
  /** What has been typed over it and is not saved. */
  const [drafts, setDrafts] = useState<Record<string, Partial<SerialNumberConfig>>>({});
  /** Which counters exist yet: an entry screen can't number from a series that was never saved. */
  const [saved, setSaved] = useState<Record<string, boolean>>({});
  /** The "next number" box as typed, so it can be cleared and retyped. */
  const [indexText, setIndexText] = useState<Record<string, string>>({});
  const [savingStates, setSavingStates] = useState<Record<string, boolean>>({});
  const [attempt, setAttempt] = useState(0);
  const [loadedFor, setLoadedFor] = useState<{ load: unknown; attempt: number } | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [search, setSearch] = useState('');
  /** The save that waits for an answer, because it would give numbers out a second time. */
  const [question, setQuestion] = useState<{ target: SeriesTarget; repeats: SeriesRepeat } | null>(null);
  const [isAsking, setIsAsking] = useState(false);

  // Reads only; the effect below applies the result, so no state is set synchronously in it.
  const loadData = useCallback(async () => {
    // Without a connection the database answers from its cache with an empty list, which would read
    // as "no projects": the list must have come from the server.
    const projectsSnap = await getDocs(collection(db, 'projects')).then(fromServer);
    const projectsData = projectsSnap.docs
      .map((projectDoc) => ({ id: projectDoc.id, ...projectDoc.data() }) as Project)
      .filter((project) => (projectFilter ? projectFilter(project) : true))
      .sort((a, b) => String(a.projectName ?? '').localeCompare(String(b.projectName ?? ''), 'en', { numeric: true, sensitivity: 'base' }));

    const allConfigs: Record<string, SerialNumberConfig> = {};
    const allSaved: Record<string, boolean> = {};
    const allScopes: Record<string, ProjectScopes> = {};

    await Promise.all(
      projectsData.map(async (project) => {
        const boqSnapshot = await getDocs(collection(db, 'projects', project.id, boqCollection(project))).then(fromServer);
        const projectScopes: Record<string, Set<string>> = {};
        boqSnapshot.docs.forEach((boqDoc) => {
          const data = boqDoc.data() as BoqItem;
          // As text: a number in a Scope column (an Excel import) used to crash the slug builder.
          const scope1 = data['Scope 1'] === null || data['Scope 1'] === undefined ? '' : String(data['Scope 1']);
          const scope2 = data['Scope 2'] === null || data['Scope 2'] === undefined ? '' : String(data['Scope 2']);
          if (scope1 && scope2) {
            if (!projectScopes[scope2]) projectScopes[scope2] = new Set();
            projectScopes[scope2].add(scope1);
          }
        });

        const sorted: ProjectScopes = {};
        for (const scope2 of Object.keys(projectScopes).sort()) {
          sorted[scope2] = Array.from(projectScopes[scope2]).sort();
        }
        allScopes[project.id] = sorted;

        const counterCollection = serialCollection(project);
        await Promise.all(
          Object.entries(sorted).flatMap(([scope2, scope1s]) =>
            scope1s.map(async (scope1) => {
              const slug = jmcSerialConfigId(project.id, scope1, scope2);
              const configSnap = await getDoc(doc(db, counterCollection, slug));
              allSaved[slug] = configSnap.exists();
              allConfigs[slug] = configSnap.exists()
                ? (configSnap.data() as SerialNumberConfig)
                : {
                    ...BLANK_SERIES,
                    prefix: `${abbreviation(project.projectName)}/${abbreviation(scope2)}/${abbreviation(scope1)}/`,
                  };
            }),
          ),
        );
      }),
    );

    return { projectsData, allScopes, allConfigs, allSaved };
  }, [projectFilter, boqCollection, serialCollection]);

  useEffect(() => {
    let cancelled = false;
    loadData()
      .then(({ projectsData, allScopes, allConfigs, allSaved }) => {
        if (cancelled) return;
        setProjects(projectsData);
        setScopes(allScopes);
        setConfigs(allConfigs);
        setSaved(allSaved);
        // Typing outlives a change of the host's filter, unless its series is no longer listed.
        setDrafts((prev) => Object.fromEntries(Object.entries(prev).filter(([slug]) => slug in allConfigs)));
        setIndexText({});
        setLoadFailed(false);
      })
      .catch((error) => {
        console.error('Error fetching JMC serial-number configuration:', error);
        if (!cancelled) setLoadFailed(true);
      })
      .finally(() => {
        // Loading is "not yet loaded for this filter", so a host changing its filter shows the
        // skeleton again instead of the previous list.
        if (!cancelled) setLoadedFor({ load: loadData, attempt });
      });
    return () => {
      cancelled = true;
    };
  }, [loadData, attempt]);

  const isLoading = loadedFor?.load !== loadData || loadedFor.attempt !== attempt;

  const shownSeries = (slug: string): SerialNumberConfig => ({ ...(configs[slug] ?? BLANK_SERIES), ...drafts[slug] });
  const isEdited = (slug: string) => slug in drafts && isSeriesEdited(shownSeries(slug), configs[slug] ?? BLANK_SERIES);
  const isSaving = Object.values(savingStates).some(Boolean);

  useUnsavedGuard(!isSaving && Object.keys(drafts).some(isEdited));

  const handleFieldChange = (slug: string, field: keyof SerialNumberConfig, value: string | number) => {
    setDrafts((prev) => ({ ...prev, [slug]: { ...prev[slug], [field]: value } }));
  };

  const handleIndexChange = (slug: string, text: string) => {
    const digits = text.replace(/\D/g, '');
    setIndexText((prev) => ({ ...prev, [slug]: digits }));
    if (Number(digits) >= 1) handleFieldChange(slug, 'startingIndex', Number(digits));
  };

  /**
   * Stores one series. When that would give numbers out a second time it stores nothing and asks;
   * `acceptedLive` is the next number the person was told about when they said yes.
   */
  const saveSeries = async (target: SeriesTarget, acceptedLive?: number): Promise<'saved' | 'asked' | 'failed'> => {
    const { project, slug, scope1, scope2 } = target;
    if (!user || !canEdit) return 'failed';
    const counterCollection = serialCollection(project);
    const typed = shownSeries(slug);
    const readIndex = Number(configs[slug]?.startingIndex);
    setSavingStates((prev) => ({ ...prev, [slug]: true }));
    startAttempt();
    try {
      const ref = doc(db, counterCollection, slug);
      // Read and written together: giving out a JMC or MVAC number moves the counter on, and that
      // must not fall between the two. It also fails at once when there is no connection.
      const plan = await runTransaction(db, async (transaction) => {
        const snapshot = await transaction.get(ref);
        const live = snapshot.exists() ? (snapshot.data() as SerialNumberConfig) : null;
        const { after, movedOn, repeats } = planSeriesSave({ live, typed, readIndex });
        const unanswered = repeats && repeats.live !== acceptedLive ? repeats : null;
        if (!unanswered) transaction.set(ref, after);
        return { after, movedOn, unanswered };
      });
      if (plan.unanswered) {
        setQuestion({ target, repeats: plan.unanswered });
        setIsAsking(true);
        return 'asked';
      }

      setSaved((prev) => ({ ...prev, [slug]: true }));
      setConfigs((prev) => ({ ...prev, [slug]: plan.after }));
      setDrafts((prev) => without(prev, slug));
      setIndexText((prev) => without(prev, slug));
      void logUserActivity({
        userId: user.id,
        userName: user.name,
        userEmail: user.email,
        module: activityModule,
        action: 'Update JMC Serial No. Config',
        details: { project: project.projectName, scope1, scope2, config: plan.after, collection: counterCollection },
      });
      toast({
        title: `${scope2}, ${scope1}: number series saved`,
        description: plan.movedOn
          ? `Numbers were given out while this page was open, so the next number stays where the series has got to: ${nextSeriesNumber(plan.after)}.`
          : `The next number is ${nextSeriesNumber(plan.after)}.`,
      });
      return 'saved';
    } catch (error) {
      console.error('Failed to save JMC serial-number configuration:', error);
      fail(
        'The number series was not saved',
        `${readableFailure(error, 'Check your connection, then try again.')} What you typed is still here.`,
      );
      return 'failed';
    } finally {
      setSavingStates((prev) => ({ ...prev, [slug]: false }));
    }
  };

  const noticeContent = useMemo(() => (!isLoading && !loadFailed && notice ? notice(projects) : null), [isLoading, loadFailed, notice, projects]);

  /* ── what is shown ────────────────────────────────────────────────────────────────────────── */

  const needle = search.trim().toLowerCase();
  const visibleProjects = useMemo(() => {
    if (!needle) return projects;
    return projects.filter(
      (project) =>
        String(project.projectName ?? '').toLowerCase().includes(needle) ||
        Object.entries(scopes[project.id] ?? {}).some(
          ([scope2, scope1s]) => scope2.toLowerCase().includes(needle) || scope1s.some((s) => s.toLowerCase().includes(needle)),
        ),
    );
  }, [projects, scopes, needle]);

  const countsOf = (projectId: string) => {
    let series = 0;
    let missing = 0;
    for (const [scope2, scope1s] of Object.entries(scopes[projectId] ?? {})) {
      for (const scope1 of scope1s) {
        series += 1;
        if (!saved[jmcSerialConfigId(projectId, scope1, scope2)]) missing += 1;
      }
    }
    return { series, missing };
  };

  const totals = useMemo(() => {
    let series = 0;
    let missing = 0;
    for (const project of projects) {
      for (const [scope2, scope1s] of Object.entries(scopes[project.id] ?? {})) {
        for (const scope1 of scope1s) {
          series += 1;
          if (!saved[jmcSerialConfigId(project.id, scope1, scope2)]) missing += 1;
        }
      }
    }
    return { series, missing };
  }, [projects, scopes, saved]);

  return (
    <div className={className ?? DEFAULT_CLASS}>
      <PageHeader
        title={title}
        description={description}
        icon={icon}
        breadcrumbs={breadcrumbs}
        backHref={backHref}
        backLabel={backLabel}
        actions={headerActions}
      />

      {noticeContent}

      {toolbar}

      {!isLoading && !loadFailed && !canEdit && (
        <p className="rounded-2xl border border-border bg-muted/40 px-4 py-2.5 text-sm text-muted-foreground">You can view these numbers but not change them.</p>
      )}

      {!isLoading && !loadFailed && projects.length > 0 && (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            {projects.length > 1 && (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-2.5 py-1">
                <FolderOpen className="h-3.5 w-3.5" aria-hidden />
                {projects.length} projects
              </span>
            )}
            <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-2.5 py-1">
              <Layers className="h-3.5 w-3.5" aria-hidden />
              {totals.series} series
            </span>
            {totals.missing > 0 ? (
              <StatusBadge tone="warning">{totals.missing} not set up</StatusBadge>
            ) : totals.series > 0 ? (
              <StatusBadge tone="success">All set up</StatusBadge>
            ) : null}
            <InfoTip label="How the numbers are made">
              A number is the prefix, the format, the next number in at least four digits, and the suffix, in that order. Every record that takes a number
              moves the next one on by one. Records of a scope cannot be numbered until its series is set up.
            </InfoTip>
          </div>
          {projects.length > 1 && (
            <SearchInput value={search} onChange={setSearch} placeholder="Project or scope" label="Search projects and scopes" className="sm:w-64" />
          )}
        </div>
      )}

      {isLoading ? (
        <div className="space-y-3" aria-busy>
          <Skeleton className="h-16 w-full rounded-2xl" />
          <Skeleton className="h-16 w-full rounded-2xl" />
          <Skeleton className="h-16 w-full rounded-2xl" />
        </div>
      ) : loadFailed ? (
        <PmLoadError message="The number series could not be read. Check your connection and try again." onRetry={() => setAttempt((count) => count + 1)} />
      ) : projects.length === 0 ? (
        <Card className={CARD_CLASS}>
          <CardContent className="p-6 text-center text-sm text-muted-foreground">{emptyText ?? 'No projects found.'}</CardContent>
        </Card>
      ) : visibleProjects.length === 0 ? (
        <Card className={CARD_CLASS}>
          <CardContent className="p-6 text-center text-sm text-muted-foreground">No project or scope matches “{search.trim()}”.</CardContent>
        </Card>
      ) : (
        <Accordion type="multiple" className="w-full space-y-3" defaultValue={projects.length === 1 ? [projects[0].id] : []}>
          {visibleProjects.map((project) => {
            const projectScopes = scopes[project.id] ?? {};
            const { series, missing } = countsOf(project.id);
            const scopeNames = Object.keys(projectScopes).join(', ');
            return (
              <AccordionItem value={project.id} key={project.id} className="border-none">
                <Card className={cn('min-w-0 overflow-hidden', CARD_CLASS)}>
                  {/* min-w-0: a long project name used to push the badge and the arrow off a phone. */}
                  <AccordionTrigger className="min-w-0 gap-3 px-4 py-3 hover:no-underline">
                    <span className="flex min-w-0 flex-1 items-center gap-3 text-left">
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary ring-1 ring-inset ring-primary/15" aria-hidden>
                        <Hash className="h-4 w-4" />
                      </span>
                      <span className="min-w-0">
                        <span className="line-clamp-2 text-[15px] font-semibold text-foreground" title={project.projectName}>
                          {project.projectName}
                        </span>
                        <span className="block truncate text-xs font-normal text-muted-foreground" title={scopeNames}>
                          {series ? `${series} series: ${scopeNames}` : 'No scopes in the BOQ'}
                        </span>
                      </span>
                    </span>
                    {missing > 0 ? (
                      <StatusBadge tone="warning" className="shrink-0">
                        {missing} not set up
                      </StatusBadge>
                    ) : series > 0 ? (
                      <StatusBadge tone="success" className="shrink-0">
                        Set up
                      </StatusBadge>
                    ) : null}
                  </AccordionTrigger>
                  <AccordionContent className="border-t border-border px-3 pb-4 pt-3 sm:px-4">
                    {Object.keys(projectScopes).length > 0 ? (
                      <div className="space-y-4">
                        {Object.entries(projectScopes).map(([scope2, scope1s]) => (
                          <section key={scope2} className="space-y-2.5">
                            <div className="flex items-baseline justify-between gap-2">
                              <h4 className="min-w-0 truncate text-sm font-semibold text-foreground" title={scope2}>
                                <span className="mr-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Scope 2</span>
                                {scope2}
                              </h4>
                              <span className="shrink-0 text-xs text-muted-foreground">{scope1s.length} series</span>
                            </div>
                            <div className={cn('grid grid-cols-1 gap-3', scope1s.length > 1 && 'xl:grid-cols-2')}>
                              {scope1s.map((scope1) => {
                                const slug = jmcSerialConfigId(project.id, scope1, scope2);
                                return (
                                  <SeriesForm
                                    key={slug}
                                    id={`serial-${slug}`}
                                    scope1={scope1}
                                    series={shownSeries(slug)}
                                    indexText={indexText[slug]}
                                    isSaved={Boolean(saved[slug])}
                                    isEdited={isEdited(slug)}
                                    isSaving={Boolean(savingStates[slug])}
                                    canEdit={canEdit}
                                    onFieldChange={(field, value) => handleFieldChange(slug, field, value)}
                                    onIndexChange={(text) => handleIndexChange(slug, text)}
                                    onIndexBlur={() => setIndexText((prev) => without(prev, slug))}
                                    onSave={() => void saveSeries({ project, slug, scope1, scope2 })}
                                  />
                                );
                              })}
                            </div>
                          </section>
                        ))}
                      </div>
                    ) : (
                      <p className="p-4 text-center text-sm text-muted-foreground">
                        No line of this project&apos;s BOQ has both a Scope 1 and a Scope 2, so there is no series to set up yet.
                      </p>
                    )}
                  </AccordionContent>
                </Card>
              </AccordionItem>
            );
          })}
        </Accordion>
      )}

      <ConfirmDialog
        open={isAsking}
        onOpenChange={setIsAsking}
        title="Give out used numbers again?"
        description={question ? repeatText(question.repeats) : undefined}
        confirmLabel={question ? `Set it back to ${question.repeats.from}` : undefined}
        destructive
        onConfirm={async () => {
          if (!question) return;
          const outcome = await saveSeries(question.target, question.repeats.live);
          // Held open: the save failed, or the series moved on meanwhile and the question changed.
          if (outcome !== 'saved') throw new Error(outcome);
        }}
      />
    </div>
  );
}

/** One series: what its next number will be, the four parts it is made of, and Save. */
function SeriesForm({
  id,
  scope1,
  series,
  indexText,
  isSaved,
  isEdited,
  isSaving,
  canEdit,
  onFieldChange,
  onIndexChange,
  onIndexBlur,
  onSave,
}: {
  id: string;
  scope1: string;
  series: SerialNumberConfig;
  /** The "next number" box while it is being typed in. */
  indexText: string | undefined;
  isSaved: boolean;
  isEdited: boolean;
  isSaving: boolean;
  canEdit: boolean;
  onFieldChange: (field: 'prefix' | 'format' | 'suffix', value: string) => void;
  onIndexChange: (text: string) => void;
  onIndexBlur: () => void;
  onSave: () => void;
}) {
  const isReadOnly = !canEdit || isSaving;
  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!isReadOnly) onSave();
  };

  return (
    <form onSubmit={handleSubmit} noValidate aria-labelledby={`${id}-title`} className="min-w-0 space-y-3 rounded-xl border border-border bg-muted/30 p-3">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <div className="min-w-0">
          <div id={`${id}-title`} className="truncate text-sm font-semibold text-foreground" title={scope1}>
            <span className="mr-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Scope 1</span>
            {scope1}
          </div>
          <div className="mt-0.5 text-xs text-muted-foreground">
            Next number <span className="break-all font-mono font-medium text-foreground">{nextSeriesNumber(series)}</span>
          </div>
        </div>
        <div className="flex items-center gap-2 max-sm:w-full max-sm:justify-between">
          {!isSaved ? (
            <StatusBadge tone="warning">Not set up</StatusBadge>
          ) : isEdited ? (
            <StatusBadge tone="warning">Not saved yet</StatusBadge>
          ) : (
            <StatusBadge tone="success" dot>
              Saved
            </StatusBadge>
          )}
          {canEdit && (
            <Button type="submit" size="sm" variant={isSaved && !isEdited ? 'outline' : 'default'} disabled={isSaving}>
              {isSaving ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden />
              ) : isSaved ? (
                <Save className="mr-2 h-4 w-4" aria-hidden />
              ) : (
                <CheckCircle2 className="mr-2 h-4 w-4" aria-hidden />
              )}
              {isSaved ? 'Save' : 'Set up'}
            </Button>
          )}
        </div>
      </div>
      <div className="grid grid-cols-3 gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,1fr)]">
        <div className="col-span-3 min-w-0 space-y-1 sm:col-span-1">
          <Label htmlFor={`${id}-prefix`} className="text-xs">
            Prefix
          </Label>
          <Input id={`${id}-prefix`} value={series.prefix ?? ''} readOnly={isReadOnly} onChange={(event) => onFieldChange('prefix', event.target.value)} />
        </div>
        <div className="min-w-0 space-y-1">
          <Label htmlFor={`${id}-format`} className="text-xs">
            Format
          </Label>
          <Input id={`${id}-format`} value={series.format ?? ''} readOnly={isReadOnly} onChange={(event) => onFieldChange('format', event.target.value)} />
        </div>
        <div className="min-w-0 space-y-1">
          <Label htmlFor={`${id}-suffix`} className="text-xs">
            Suffix
          </Label>
          <Input id={`${id}-suffix`} value={series.suffix ?? ''} readOnly={isReadOnly} onChange={(event) => onFieldChange('suffix', event.target.value)} />
        </div>
        <div className="min-w-0 space-y-1">
          <Label htmlFor={`${id}-index`} className="text-xs">
            Next number
          </Label>
          {/* Text with a number pad, not a number box: that one also changes when the page is scrolled over it. */}
          <Input
            id={`${id}-index`}
            inputMode="numeric"
            maxLength={9}
            value={indexText ?? String(series.startingIndex ?? 1)}
            readOnly={isReadOnly}
            onChange={(event) => onIndexChange(event.target.value)}
            onBlur={onIndexBlur}
            className="tabular-nums"
          />
        </div>
      </div>
    </form>
  );
}

export default JmcSerialNumberEditor;
