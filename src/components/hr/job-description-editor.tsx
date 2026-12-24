'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { Archive, BadgeCheck, Briefcase, Clock, Eye, FileText, Loader2, Lock, MapPin, PenLine, RefreshCw, Save, Send, Sparkles, Undo2, Wand2 } from 'lucide-react';
import { useAuth } from '@/components/auth/AuthProvider';
import { InfoTip } from '@/components/shared/info-tip';
import { StatusBadge } from '@/components/shared/status-badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/hooks/use-toast';
import { db } from '@/lib/firebase';
import { hrApi, useHrAiStatus } from '@/lib/hr-api-client';
import type { HrFormFields } from '@/lib/hr-field-control';
import { JOB_DESCRIPTION_FORM } from '@/lib/hr-fields/requirement-actions';
import {
  JD_CHANGE_REQUEST_MAX,
  JD_EDITABLE_STATUSES,
  JD_FIELDS,
  JD_POSITION_FIELDS,
  JD_POSTABLE_STATUSES,
  applyJdDraft,
  currentJobDescription,
  jdContentOf,
  jdContentToForm,
  jdDraftOverwrites,
  jdExperienceText,
  jdFormToContent,
  jdHasBody,
  jdSeedFromRequirement,
  jdVersions,
  postableJobDescription,
  sameJdContent,
  sanitizeJdContent,
  type JdAction,
  type JdActionRequest,
  type JdActionResponse,
  type JdContent,
  type JdDraftRequest,
  type JdDraftResponse,
  type JdField,
  type JdFormValues,
} from '@/lib/hr-jd';
import {
  EMPLOYMENT_TYPES,
  HR_COLLECTIONS,
  isTerminalRequirementStatus,
  type HrRequirement,
  type JobDescription,
} from '@/lib/hr-requirement';
import { cn } from '@/lib/utils';
import { HrControlledField, useHrFormFields } from './hr-fields';
import { HR_DIALOG_PRIMARY, HrThemedDialog } from './hr-dialog-kit';
import { HrTagInput } from './hr-multi-picker';
import { HrAlertNotice, HrDataList, HrEmptyState, HrLoader, HrSection } from './hr-ui';
import { JobPostingPanel } from './job-posting-panel';
import { hrOrganizationId, useHrConfig, useHrPermissions } from './use-hr-config';

/**
 * Requirement › Job description (src/lib/hr-jd.ts): the requirement's job description, its versions,
 * Draft with AI (HR Settings › AI & automation), approval, and the candidate's view of it — then the
 * vacancy's publishing panel, fed the newest Approved or Published version.
 *
 * Every write goes through `/api/hr/jd` (the rules keep `jobDescriptions` read-only in the browser);
 * the screen reads the versions live and re-opens the editor on whichever is current after a save.
 */

type StoredJd = JobDescription & { isDeleted?: boolean };
type JdFields = HrFormFields<(typeof JOB_DESCRIPTION_FORM.fields)[number]['key']>;

const asDate = (value: unknown): Date | null =>
  value && typeof (value as { toDate?: unknown }).toDate === 'function' ? (value as { toDate: () => Date }).toDate() : null;

const millis = (value: unknown) => asDate(value)?.getTime() ?? 0;

const when = (value: unknown) =>
  asDate(value)?.toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) ?? '—';

const titleOf = (requirement: HrRequirement) => (requirement.jobTitle || requirement.designation || 'Job description').trim();

export function JobDescriptionEditor({ requirement }: { requirement: HrRequirement }) {
  const { user } = useAuth();
  const { settings, loading: configLoading } = useHrConfig();
  const permissions = useHrPermissions();
  const fields = useHrFormFields(settings, JOB_DESCRIPTION_FORM);
  const aiStatus = useHrAiStatus();

  const organizationId = requirement.organizationId || hrOrganizationId(user);
  const listenKey = organizationId ? `${organizationId}|${requirement.id}` : '';
  const [loaded, setLoaded] = useState<{ key: string; rows: StoredJd[]; error: string | null }>({ key: '', rows: [], error: null });
  const [preview, setPreview] = useState<{ heading: string; content: JdContent } | null>(null);

  useEffect(() => {
    if (!organizationId) return;
    const key = `${organizationId}|${requirement.id}`;
    return onSnapshot(
      query(
        collection(db, HR_COLLECTIONS.jobDescriptions),
        where('organizationId', '==', organizationId),
        where('requirementId', '==', requirement.id),
      ),
      snapshot => setLoaded({ key, rows: snapshot.docs.map(entry => ({ id: entry.id, ...entry.data() }) as StoredJd), error: null }),
      error => {
        console.error('[hr] Could not load the job description', error);
        setLoaded({ key, rows: [], error: 'The job description could not be loaded. Reload the page to try again.' });
      },
    );
  }, [organizationId, requirement.id]);

  const rows = listenKey && loaded.key === listenKey ? loaded.rows : null;
  const versions = useMemo(() => jdVersions(rows || []), [rows]);
  const current = useMemo(() => currentJobDescription(rows || []), [rows]);
  const postable = useMemo(() => postableJobDescription(rows || []), [rows]);
  const seed = useMemo(() => jdSeedFromRequirement(requirement, settings.ai.companyIntro), [requirement, settings.ai.companyIntro]);

  const can = (action: string) => permissions.can(action, 'Job Descriptions');
  const canView = ['View', 'Add', 'Edit', 'Approve', 'Publish', 'Archive'].some(can);
  // The server's rule: the first version needs Add, every later save Edit.
  const canWrite = versions.length === 0 ? can('Add') : can('Edit');
  const title = titleOf(requirement);
  const label = (field: JdField) => fields.field(field).label;

  if (configLoading || permissions.isLoading || rows === null) {
    return (
      <HrSection title="Job description">
        <HrLoader label="Loading the job description…" />
      </HrSection>
    );
  }

  if (!canView) {
    return (
      <HrSection title="Job description">
        <HrEmptyState icon={Lock} title="You do not have permission to view job descriptions." />
      </HrSection>
    );
  }

  return (
    <div className="space-y-3">
      {loaded.error && <HrAlertNotice tone="rose">{loaded.error}</HrAlertNotice>}

      {/* A fresh editor whenever the current version changes: a save, an approval, someone else's edit. */}
      <JdWorkbench
        key={current ? `${current.id}|${current.status}|${millis(current.updatedAt)}` : 'new'}
        requirement={requirement}
        current={current}
        nextVersion={versions.reduce((max, row) => Math.max(max, row.version || 0), 0) + 1}
        seed={seed}
        fields={fields}
        skillSuggestions={settings.masters.skills}
        canWrite={canWrite}
        canApprove={can('Approve')}
        canArchive={can('Archive')}
        aiReady={Boolean(aiStatus?.jdDrafting)}
        onPreview={content => setPreview({ heading: 'Preview', content })}
      />

      {versions.length > 0 && (
        <HrSection
          title="Versions"
          tip="An approved version is kept exactly as approved. Editing it starts the next version as a draft; the approved one stays in use until the new one is approved."
        >
          <HrDataList
            frameless
            rows={versions}
            columns={[
              { header: 'Version', mobile: 'title', cell: row => <span className="font-medium text-slate-800">v{row.version || 1}</span> },
              { header: 'Status', mobile: 'aside', cell: row => <StatusBadge status={row.status} /> },
              { header: 'Drafted with AI', cell: row => (row.aiDrafted ? 'Yes' : 'No') },
              { header: 'Saved by', cell: row => row.updatedByName || row.createdByName || '—' },
              { header: 'Saved on', cell: row => when(row.updatedAt || row.createdAt) },
              { header: 'Approved by', cell: row => row.approvedByName || '—' },
              { header: 'Approved on', cell: row => when(row.approvedAt) },
              { header: 'Vacancy', cell: row => (row.posting ? (row.posting.status === 'LIVE' ? 'Live' : 'Closed') : '—') },
              {
                header: '',
                mobile: 'footer',
                align: 'right',
                cell: row => (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="gap-1.5"
                    onClick={() => setPreview({ heading: `Version ${row.version || 1}`, content: jdContentOf(row) })}
                  >
                    <Eye className="h-3.5 w-3.5" /> View
                  </Button>
                ),
              },
            ]}
          />
        </HrSection>
      )}

      <HrThemedDialog
        open={preview !== null}
        onOpenChange={open => {
          if (!open) setPreview(null);
        }}
        eyebrow="PEOPLE & CULTURE · JOB DESCRIPTION"
        title={preview?.heading || 'Preview'}
        subtitle="As a candidate reads it"
        size="lg"
        actions={
          <Button variant="outline" onClick={() => setPreview(null)}>
            Close
          </Button>
        }
      >
        {preview && (
          <div className="rounded-[15px] border border-[#e7e5ef] bg-white p-4 sm:p-6">
            <JobDescriptionPreview title={title} content={preview.content} label={label} />
          </div>
        )}
      </HrThemedDialog>

      <JobPostingPanel requirement={requirement} jobDescription={postable ?? null} />
    </div>
  );
}

/* ------------------------------------------------------------------------------------------------
 * The editor
 * ---------------------------------------------------------------------------------------------- */

type AiDraftState =
  | { phase: 'loading' }
  | {
      phase: 'ready';
      /** The draft as HR now has it: Claude's, plus HR's own edits and every change asked for. */
      form: JdFormValues;
      /** The draft as it first arrived, to tell which position details HR changed in the dialog. */
      base: JdContent;
      /** Earlier drafts, newest last: Undo steps back through them. */
      history: JdFormValues[];
      view: 'preview' | 'edit';
      confirming: boolean;
      /** Claude is applying a change request. */
      revising: boolean;
      reviseError: string | null;
    }
  | { phase: 'error'; message: string };

/** Starting points for a change request; a tap fills the box, HR still sends it. */
const JD_CHANGE_IDEAS = ['Make it shorter', 'Use simpler language', 'More focus on site work', 'Add safety responsibilities'];

function JdWorkbench({
  requirement,
  current,
  nextVersion,
  seed,
  fields,
  skillSuggestions,
  canWrite,
  canApprove,
  canArchive,
  aiReady,
  onPreview,
}: {
  requirement: HrRequirement;
  current: StoredJd | null;
  nextVersion: number;
  seed: JdContent;
  fields: JdFields;
  skillSuggestions: string[];
  canWrite: boolean;
  canApprove: boolean;
  canArchive: boolean;
  aiReady: boolean;
  onPreview: (content: JdContent) => void;
}) {
  const { toast } = useToast();
  const closed = isTerminalRequirementStatus(requirement.status);
  const baseline = useMemo(() => (current ? jdContentOf(current) : seed), [current, seed]);
  const [values, setValues] = useState<JdFormValues>(() => jdContentToForm(current ? jdContentOf(current) : seed));
  const [usedAi, setUsedAi] = useState(false);
  const [busy, setBusy] = useState<JdAction | null>(null);
  // After a write, until the saved version arrives and re-opens the editor.
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<'approve' | 'archive' | null>(null);
  const [ai, setAi] = useState<AiDraftState | null>(null);
  const [aiChange, setAiChange] = useState('');
  const aiTicket = useRef(0);

  const content = useMemo(() => jdFormToContent(values), [values]);
  const dirty = !sameJdContent(content, baseline);
  const editable = canWrite && !closed;
  const locked = !editable || busy !== null || syncing;
  const status = current?.status ?? null;
  const approvedEdit = Boolean(current && JD_POSTABLE_STATUSES.includes(current.status) && dirty);
  const liveVacancy = current?.posting?.status === 'LIVE';
  const set = <K extends keyof JdFormValues>(key: K, value: JdFormValues[K]) => setValues(prev => ({ ...prev, [key]: value }));

  const run = async (action: JdAction, extra: Partial<JdActionRequest>, done: (result: JdActionResponse) => string) => {
    setBusy(action);
    setError(null);
    try {
      const result = await hrApi<JdActionResponse>('/api/hr/jd', {
        body: { action, requirementId: requirement.id, ...extra },
        fallback: 'The job description could not be saved.',
      });
      toast({ title: done(result) });
      if (!result.unchanged) {
        setSyncing(true);
        window.setTimeout(() => setSyncing(false), 8000);
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Something went wrong. Try again.');
    } finally {
      setBusy(null);
    }
  };

  const save = () => {
    const gap = fields.missing(Object.fromEntries(JD_FIELDS.map(field => [field, content[field]])) as Partial<Record<JdField, unknown>>);
    if (gap) return setError(`${gap} is required.`);
    if (!jdHasBody(content)) return setError('Write the job description before saving it.');
    void run('save', { jobDescriptionId: current?.id ?? null, content, aiDrafted: usedAi }, result =>
      result.unchanged
        ? 'Nothing had changed'
        : current && JD_POSTABLE_STATUSES.includes(current.status)
          ? `Version ${result.version} started as a draft`
          : 'Job description saved',
    );
  };

  const draftWithAi = async () => {
    const ticket = ++aiTicket.current;
    // Drafting again keeps the draft HR had: Undo brings it back, and a failure leaves it in place.
    const before = ai?.phase === 'ready' ? ai : null;
    setAi({ phase: 'loading' });
    try {
      const { draft } = await hrApi<JdDraftResponse>('/api/hr/ai/jd', {
        body: { requirementId: requirement.id } satisfies JdDraftRequest,
        fallback: 'The job description could not be drafted.',
      });
      if (aiTicket.current !== ticket) return;
      // The position details shown are the editor's where it has them, as using the draft keeps them.
      const clean = sanitizeJdContent(draft);
      for (const field of JD_POSITION_FIELDS) {
        if (content[field]) clean[field] = content[field];
      }
      setAi({
        phase: 'ready',
        form: jdContentToForm(clean),
        base: clean,
        history: before ? [...before.history, before.form] : [],
        view: before?.view ?? 'preview',
        confirming: false,
        revising: false,
        reviseError: null,
      });
    } catch (failure) {
      if (aiTicket.current !== ticket) return;
      const message = failure instanceof Error ? failure.message : 'The job description could not be drafted.';
      setAi(before ? { ...before, reviseError: message } : { phase: 'error', message });
    }
  };

  /** Claude applies HR's change request to the draft as HR has it now, own edits included. */
  const reviseWithAi = async () => {
    const change = aiChange.trim();
    if (ai?.phase !== 'ready' || ai.revising || !change) return;
    const ticket = ++aiTicket.current;
    const before = ai;
    setAi({ ...before, revising: true, reviseError: null, confirming: false });
    try {
      const { draft } = await hrApi<JdDraftResponse>('/api/hr/ai/jd', {
        body: { requirementId: requirement.id, change, current: jdFormToContent(before.form) } satisfies JdDraftRequest,
        fallback: 'The draft could not be changed.',
      });
      if (aiTicket.current !== ticket) return;
      setAi({ ...before, form: jdContentToForm(sanitizeJdContent(draft)), history: [...before.history, before.form], revising: false, reviseError: null });
      setAiChange('');
    } catch (failure) {
      if (aiTicket.current !== ticket) return;
      setAi({ ...before, revising: false, reviseError: failure instanceof Error ? failure.message : 'The draft could not be changed.' });
    }
  };

  /** HR's own edit in the dialog's Edit view. */
  const setAiField = <K extends keyof JdFormValues>(key: K, value: JdFormValues[K]) =>
    setAi(prev => (prev?.phase === 'ready' && !prev.revising ? { ...prev, form: { ...prev.form, [key]: value }, confirming: false } : prev));

  const undoAi = () =>
    setAi(prev =>
      prev?.phase === 'ready' && prev.history.length && !prev.revising
        ? { ...prev, form: prev.history[prev.history.length - 1], history: prev.history.slice(0, -1), confirming: false, reviseError: null }
        : prev,
    );

  const closeAi = () => {
    aiTicket.current += 1;
    setAi(null);
    setAiChange('');
  };

  const takeDraft = () => {
    if (ai?.phase !== 'ready' || ai.revising) return;
    if (!ai.confirming && jdDraftOverwrites(content, seed)) {
      setAi({ ...ai, confirming: true });
      return;
    }
    const draft = jdFormToContent(ai.form);
    const hidden = (field: JdField) => !fields.shows(field);
    const next = applyJdDraft(content, draft, hidden);
    // A position detail HR changed here, in the dialog, is taken as HR left it.
    for (const field of JD_POSITION_FIELDS) {
      if (!hidden(field) && draft[field] !== ai.base[field]) next[field] = draft[field];
    }
    setValues(jdContentToForm(sanitizeJdContent(next)));
    setUsedAi(true);
    setError(null);
    closeAi();
  };

  const showSubmit = Boolean(current && status === 'Draft' && canWrite && !canApprove && !closed);
  const showApprove = Boolean(current && status && JD_EDITABLE_STATUSES.includes(status) && canApprove && !closed);
  const showArchive = Boolean(current && canArchive);
  const canSave = editable && !busy && !syncing && (current ? dirty : jdHasBody(content));

  return (
    <HrSection
      title="Job description"
      tip="Starts from the requirement — qualification, experience, skills, location — so the published description agrees with what was approved. Draft with AI writes the rest for you to review. An approved version never changes: editing it starts the next version."
      actions={
        <div className="flex flex-wrap items-center justify-end gap-1.5">
          {(current?.aiDrafted || usedAi) && (
            <span className="rounded bg-violet-50 px-1.5 py-px text-[10px] font-medium text-violet-700">Drafted with AI</span>
          )}
          {current ? (
            <>
              <span className="text-xs font-medium tabular-nums text-slate-500">v{current.version || 1}</span>
              <StatusBadge status={current.status} />
            </>
          ) : (
            <span className="text-xs text-slate-500">Not saved yet</span>
          )}
        </div>
      }
    >
      <div className="space-y-3">
        {/* Actions */}
        <div className="flex flex-wrap items-center gap-2">
          {aiReady && editable && (
            <Button variant="outline" size="sm" className="gap-1.5 text-violet-700" disabled={locked || ai?.phase === 'loading'} onClick={draftWithAi}>
              <Sparkles className="h-3.5 w-3.5" /> Draft with AI
            </Button>
          )}
          <Button variant="outline" size="sm" className="gap-1.5" disabled={!jdHasBody(content)} onClick={() => onPreview(content)}>
            <Eye className="h-3.5 w-3.5" /> Preview
          </Button>
          <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
            {showArchive && (
              <Button
                variant="ghost"
                size="sm"
                className="gap-1.5"
                disabled={busy !== null || syncing || liveVacancy}
                title={liveVacancy ? 'Close the vacancy before archiving this version.' : undefined}
                onClick={() => setConfirm('archive')}
              >
                <Archive className="h-3.5 w-3.5" /> Archive
              </Button>
            )}
            {showSubmit && (
              <Button
                variant="outline"
                size="sm"
                className="gap-1.5"
                disabled={busy !== null || syncing || dirty}
                title={dirty ? 'Save your changes first.' : undefined}
                onClick={() => current && void run('submit', { jobDescriptionId: current.id }, () => 'Sent for approval')}
              >
                {busy === 'submit' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />} Send for approval
              </Button>
            )}
            {showApprove && (
              <Button
                variant="outline"
                size="sm"
                className="gap-1.5"
                disabled={busy !== null || syncing || dirty}
                title={dirty ? 'Save your changes first.' : undefined}
                onClick={() => setConfirm('approve')}
              >
                <BadgeCheck className="h-3.5 w-3.5" /> Approve
              </Button>
            )}
            {editable && (
              <Button size="sm" className="gap-1.5" disabled={!canSave} onClick={save}>
                {busy === 'save' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />} Save
              </Button>
            )}
          </div>
        </div>

        {error && <HrAlertNotice tone="rose">{error}</HrAlertNotice>}
        {closed && (
          <HrAlertNotice tone="amber">This requirement is closed, so its job description can no longer change.</HrAlertNotice>
        )}
        {!closed && !canWrite && current && (
          <HrAlertNotice tone="blue">You can read this job description; changing it needs Job Descriptions › Edit.</HrAlertNotice>
        )}
        {approvedEdit && (
          <HrAlertNotice tone="blue">
            Saving starts version {nextVersion} as a draft. Version {current?.version || 1} stays {current?.status.toLowerCase()} until the new one is
            approved.
          </HrAlertNotice>
        )}
        {current && dirty && !approvedEdit && editable && (
          <p className="text-xs text-amber-700" role="status">
            Unsaved changes.
          </p>
        )}

        {!current && !editable ? (
          <HrEmptyState icon={FileText} title="No job description yet." />
        ) : (
          <div className={cn('grid grid-cols-1 gap-4', fields.shows('generated') && 'lg:grid-cols-[minmax(0,1fr)_260px]')}>
            {editable ? (
              <JdForm values={values} set={set} fields={fields} locked={locked} skillSuggestions={skillSuggestions} />
            ) : (
              <div className="min-w-0 rounded-lg border border-slate-200 bg-white p-4">
                <JobDescriptionPreview title={titleOf(requirement)} content={content} label={field => fields.field(field).label} />
              </div>
            )}
            <RequirementFacts requirement={requirement} fields={fields} />
          </div>
        )}
      </div>

      {/* Draft with AI */}
      <HrThemedDialog
        open={ai !== null}
        onOpenChange={open => {
          if (!open) closeAi();
        }}
        eyebrow="PEOPLE & CULTURE · JOB DESCRIPTION"
        title="Draft with AI"
        subtitle={titleOf(requirement)}
        size="lg"
        message={
          ai?.phase === 'loading'
            ? 'Drafting…'
            : ai?.phase === 'error'
              ? 'The draft could not be made.'
              : ai?.phase === 'ready' && ai.revising
                ? 'Changing the draft…'
                : ai?.phase === 'ready' && ai.confirming
                  ? 'The editor already has text. Using this draft replaces what Claude writes there; hidden fields and the position details you changed in the editor stay.'
                  : 'Change it by hand under Edit, or ask AI below. Nothing is saved until you save the job description.'
        }
        messageTone={ai?.phase === 'error' ? 'error' : ai?.phase === 'ready' && ai.confirming ? 'warn' : 'muted'}
        actions={
          <>
            <Button variant="outline" onClick={closeAi}>
              Cancel
            </Button>
            {ai && ai.phase !== 'loading' && (
              <Button variant="outline" className="gap-1.5" disabled={ai.phase === 'ready' && ai.revising} onClick={draftWithAi}>
                <RefreshCw className="h-3.5 w-3.5" /> Draft again
              </Button>
            )}
            {ai?.phase === 'ready' && (
              <Button className={HR_DIALOG_PRIMARY} disabled={ai.revising} onClick={takeDraft}>
                {ai.confirming ? 'Replace the editor’s text' : 'Use this draft'}
              </Button>
            )}
          </>
        }
      >
        {ai?.phase === 'loading' && (
          <div className="flex flex-col items-center gap-3 py-16 text-center text-sm text-[#59536e]">
            <Loader2 className="h-6 w-6 animate-spin text-[#7545d6]" />
            Claude is drafting the job description from the requirement. This can take up to a minute.
          </div>
        )}
        {ai?.phase === 'error' && <HrAlertNotice tone="rose">{ai.message}</HrAlertNotice>}
        {ai?.phase === 'ready' && (
          <div className="space-y-3">
            {/* Preview or edit by hand; Undo steps back through drafts and changes */}
            <div className="flex flex-wrap items-center gap-2">
              <div role="tablist" aria-label="Draft view" className="inline-flex rounded-[11px] border border-[#e7e5ef] bg-[#f5f3fb] p-0.5">
                {(
                  [
                    { view: 'preview', label: 'Preview', icon: Eye },
                    { view: 'edit', label: 'Edit here', icon: PenLine },
                  ] as const
                ).map(tab => (
                  <button
                    key={tab.view}
                    type="button"
                    role="tab"
                    aria-selected={ai.view === tab.view}
                    className={cn(
                      'inline-flex items-center gap-1.5 rounded-[9px] px-3 py-1.5 text-xs font-medium transition-colors',
                      ai.view === tab.view ? 'bg-white text-[#5b33c4] shadow-sm' : 'text-[#59536e] hover:text-[#25263e]',
                    )}
                    onClick={() => setAi({ ...ai, view: tab.view })}
                  >
                    <tab.icon className="h-3.5 w-3.5" /> {tab.label}
                  </button>
                ))}
              </div>
              {ai.history.length > 0 && (
                <Button variant="ghost" size="sm" className="gap-1.5 text-[#59536e]" disabled={ai.revising} onClick={undoAi}>
                  <Undo2 className="h-3.5 w-3.5" /> Undo last change
                </Button>
              )}
            </div>

            <div className="relative" aria-busy={ai.revising}>
              <div
                className={cn(
                  'rounded-[15px] border border-[#e7e5ef] bg-white p-4 transition-opacity sm:p-6',
                  ai.revising && 'pointer-events-none opacity-50',
                )}
              >
                {ai.view === 'edit' ? (
                  <JdForm idPrefix="jd-ai" values={ai.form} set={setAiField} fields={fields} locked={ai.revising} skillSuggestions={skillSuggestions} />
                ) : (
                  <JobDescriptionPreview title={titleOf(requirement)} content={jdFormToContent(ai.form)} label={field => fields.field(field).label} />
                )}
              </div>
              {ai.revising && (
                <div className="absolute inset-x-0 top-10 flex justify-center">
                  <span className="inline-flex items-center gap-2 rounded-full border border-violet-200 bg-white px-4 py-2 text-sm text-[#5b33c4] shadow-sm">
                    <Loader2 className="h-4 w-4 animate-spin" /> Claude is making your change…
                  </span>
                </div>
              )}
            </div>

            {/* Ask AI to change the draft: pinned to the bottom of the dialog so it stays in view while HR reads or edits */}
            <div className="sticky bottom-0 z-10 -mx-1 bg-white px-1 pb-1 pt-2 shadow-[0_-10px_14px_-12px_rgba(37,38,62,0.35)]">
              <div className="rounded-[15px] border border-violet-200 bg-[#f7f3ff] p-3">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                  <div className="flex shrink-0 items-center gap-1.5">
                    <Sparkles className="h-3.5 w-3.5 text-[#7545d6]" />
                    <label htmlFor="jd-ai-change" className="text-sm font-semibold text-[#25263e]">
                      Ask AI to change the draft
                    </label>
                    <InfoTip label="About changing the draft with AI">
                      Say what to add, remove or reword. Claude changes only that and keeps the rest as it is, including your own edits. Each change
                      is one AI request; Undo last change brings the earlier draft back. Ctrl + Enter sends it.
                    </InfoTip>
                  </div>
                  <div className="-mx-3 flex min-w-0 flex-1 gap-1.5 overflow-x-auto px-3 sm:mx-0 sm:flex-wrap sm:justify-end sm:px-0">
                    {JD_CHANGE_IDEAS.map(idea => (
                      <button
                        key={idea}
                        type="button"
                        disabled={ai.revising}
                        className="shrink-0 rounded-full border border-violet-200 bg-white px-2.5 py-1 text-xs text-[#5b33c4] transition-colors hover:bg-violet-100 disabled:opacity-50"
                        onClick={() => setAiChange(idea)}
                      >
                        {idea}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="mt-2 flex flex-col gap-2 sm:flex-row sm:items-end">
                  <Textarea
                    id="jd-ai-change"
                    className="min-h-[60px] min-w-0 flex-1 bg-white"
                    rows={2}
                    maxLength={JD_CHANGE_REQUEST_MAX}
                    disabled={ai.revising}
                    value={aiChange}
                    placeholder="e.g. Add SAP HR as a preferred skill, remove the appraisal duty, keep the summary to two lines"
                    onChange={event => setAiChange(event.target.value)}
                    onKeyDown={event => {
                      if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
                        event.preventDefault();
                        void reviseWithAi();
                      }
                    }}
                  />
                  <Button
                    className={cn(HR_DIALOG_PRIMARY, 'shrink-0 gap-1.5 self-end')}
                    disabled={ai.revising || !aiChange.trim()}
                    onClick={() => void reviseWithAi()}
                  >
                    {ai.revising ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Wand2 className="h-3.5 w-3.5" />} Apply change
                  </Button>
                </div>
                {ai.reviseError && (
                  <p className="mt-2 text-xs text-rose-700" role="alert">
                    {ai.reviseError}
                  </p>
                )}
              </div>
            </div>
          </div>
        )}
      </HrThemedDialog>

      {/* Approve / archive */}
      <HrThemedDialog
        open={confirm !== null}
        onOpenChange={open => {
          if (!open && busy === null) setConfirm(null);
        }}
        eyebrow="PEOPLE & CULTURE · JOB DESCRIPTION"
        title={confirm === 'approve' ? `Approve version ${current?.version || 1}?` : `Archive version ${current?.version || 1}?`}
        size="sm"
        preventClose={busy !== null}
        message={
          confirm === 'approve'
            ? 'Once approved, this version can be posted as a vacancy. Later edits start a new version.'
            : 'The version is kept in the history but is no longer the one HR works on.'
        }
        actions={
          <>
            <Button variant="outline" disabled={busy !== null} onClick={() => setConfirm(null)}>
              Cancel
            </Button>
            <Button
              className={HR_DIALOG_PRIMARY}
              disabled={busy !== null || !current}
              onClick={async () => {
                if (!current || !confirm) return;
                const action = confirm;
                await run(action, { jobDescriptionId: current.id }, result =>
                  action === 'approve' ? `Version ${result.version} approved` : `Version ${result.version} archived`,
                );
                setConfirm(null);
              }}
            >
              {busy ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : null}
              {confirm === 'approve' ? 'Approve' : 'Archive'}
            </Button>
          </>
        }
      >
        <div className="rounded-[15px] border border-[#e7e5ef] bg-white p-4 text-sm text-[#25263e]">
          {titleOf(requirement)} · version {current?.version || 1} · {current?.status}
        </div>
      </HrThemedDialog>
    </HrSection>
  );
}

/** The editor's fields, each as HR set it up in Settings › Form fields. */
function JdForm({
  values,
  set,
  fields,
  locked,
  skillSuggestions,
  idPrefix = 'jd-field',
}: {
  values: JdFormValues;
  set: <K extends keyof JdFormValues>(key: K, value: JdFormValues[K]) => void;
  fields: JdFields;
  locked: boolean;
  skillSuggestions: string[];
  /** Keeps label ids unique when a second copy of the form is open (the Draft with AI dialog). */
  idPrefix?: string;
}) {
  const employmentTypes: string[] = EMPLOYMENT_TYPES.includes(values.employmentType as (typeof EMPLOYMENT_TYPES)[number]) || !values.employmentType
    ? [...EMPLOYMENT_TYPES]
    : [...EMPLOYMENT_TYPES, values.employmentType];
  const group = (name: string, keys: JdField[]) =>
    keys.some(key => fields.shows(key)) ? <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{name}</p> : null;

  return (
    <div className="min-w-0 space-y-3">
      {group('Opening', ['summary', 'aboutCompany', 'purpose'])}
      <HrControlledField setting={fields.field('summary')} htmlFor={`${idPrefix}-summary`}>
        <Textarea id={`${idPrefix}-summary`} className="mt-1" rows={3} disabled={locked} value={values.summary} onChange={event => set('summary', event.target.value)} />
      </HrControlledField>
      <HrControlledField setting={fields.field('aboutCompany')} htmlFor={`${idPrefix}-aboutCompany`} tip="Starts from HR Settings › AI & automation › Job descriptions.">
        <Textarea id={`${idPrefix}-aboutCompany`} className="mt-1" rows={3} disabled={locked} value={values.aboutCompany} onChange={event => set('aboutCompany', event.target.value)} />
      </HrControlledField>
      <HrControlledField setting={fields.field('purpose')} htmlFor={`${idPrefix}-purpose`}>
        <Textarea id={`${idPrefix}-purpose`} className="mt-1" rows={3} disabled={locked} value={values.purpose} onChange={event => set('purpose', event.target.value)} />
      </HrControlledField>

      {group('Role', ['responsibilities'])}
      <HrControlledField setting={fields.field('responsibilities')} htmlFor={`${idPrefix}-responsibilities`} tip="One per line.">
        <Textarea id={`${idPrefix}-responsibilities`}
          className="mt-1"
          rows={8}
          disabled={locked}
          value={values.responsibilities}
          onChange={event => set('responsibilities', event.target.value)}
        />
      </HrControlledField>

      {group('Requirements', ['qualification', 'experience', 'industryExperience'])}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <HrControlledField setting={fields.field('qualification')} htmlFor={`${idPrefix}-qualification`}>
          <Input id={`${idPrefix}-qualification`} className="mt-1" disabled={locked} value={values.qualification} onChange={event => set('qualification', event.target.value)} />
        </HrControlledField>
        <HrControlledField setting={fields.field('experience')} htmlFor={`${idPrefix}-experience`}>
          <Input id={`${idPrefix}-experience`} className="mt-1" disabled={locked} value={values.experience} onChange={event => set('experience', event.target.value)} />
        </HrControlledField>
        <HrControlledField setting={fields.field('industryExperience')} htmlFor={`${idPrefix}-industryExperience`} className="sm:col-span-2">
          <Input id={`${idPrefix}-industryExperience`}
            className="mt-1"
            disabled={locked}
            value={values.industryExperience}
            onChange={event => set('industryExperience', event.target.value)}
          />
        </HrControlledField>
      </div>

      {group('Skills', ['technicalSkills', 'preferredSkills', 'behaviouralSkills', 'certifications', 'otherRequirements'])}
      <HrControlledField setting={fields.field('technicalSkills')}>
        <HrTagInput
          className="mt-1"
          disabled={locked}
          value={values.technicalSkills}
          suggestions={skillSuggestions}
          onChange={value => set('technicalSkills', value)}
        />
      </HrControlledField>
      <HrControlledField setting={fields.field('preferredSkills')}>
        <HrTagInput
          className="mt-1"
          disabled={locked}
          value={values.preferredSkills}
          suggestions={skillSuggestions}
          onChange={value => set('preferredSkills', value)}
        />
      </HrControlledField>
      <HrControlledField setting={fields.field('behaviouralSkills')}>
        <HrTagInput className="mt-1" disabled={locked} value={values.behaviouralSkills} onChange={value => set('behaviouralSkills', value)} />
      </HrControlledField>
      <HrControlledField setting={fields.field('certifications')}>
        <HrTagInput className="mt-1" disabled={locked} value={values.certifications} onChange={value => set('certifications', value)} />
      </HrControlledField>
      <HrControlledField setting={fields.field('otherRequirements')} htmlFor={`${idPrefix}-otherRequirements`} tip="One per line: site work, travel, licences, languages.">
        <Textarea id={`${idPrefix}-otherRequirements`}
          className="mt-1"
          rows={4}
          disabled={locked}
          value={values.otherRequirements}
          onChange={event => set('otherRequirements', event.target.value)}
        />
      </HrControlledField>

      {group('Position', ['location', 'reportingTo', 'travel', 'employmentType'])}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <HrControlledField setting={fields.field('location')} htmlFor={`${idPrefix}-location`}>
          <Input id={`${idPrefix}-location`} className="mt-1" disabled={locked} value={values.location} onChange={event => set('location', event.target.value)} />
        </HrControlledField>
        <HrControlledField setting={fields.field('reportingTo')} htmlFor={`${idPrefix}-reportingTo`} tip="Candidates read this: a role such as “Project Manager” often reads better than a name.">
          <Input id={`${idPrefix}-reportingTo`} className="mt-1" disabled={locked} value={values.reportingTo} onChange={event => set('reportingTo', event.target.value)} />
        </HrControlledField>
        <HrControlledField setting={fields.field('travel')} htmlFor={`${idPrefix}-travel`}>
          <Input id={`${idPrefix}-travel`} className="mt-1" disabled={locked} value={values.travel} onChange={event => set('travel', event.target.value)} />
        </HrControlledField>
        <HrControlledField setting={fields.field('employmentType')}>
          <Select value={values.employmentType} disabled={locked} onValueChange={value => set('employmentType', value)}>
            <SelectTrigger className="mt-1 text-left [&>span]:truncate">
              <SelectValue placeholder="Choose" />
            </SelectTrigger>
            <SelectContent>
              {employmentTypes.map(option => (
                <SelectItem key={option} value={option}>
                  {option}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </HrControlledField>
      </div>
    </div>
  );
}

/** The requirement's own details beside the editor ("From the requirement" in Settings › Form fields). */
function RequirementFacts({ requirement, fields }: { requirement: HrRequirement; fields: JdFields }) {
  const skills = requirement.skills;
  const join = (value: string[] | undefined) => (value || []).filter(Boolean).join(', ');
  const facts: Array<[string, string | undefined]> = [
    ['Designation', requirement.designation],
    ['Job title', requirement.jobTitle],
    ['Grade', requirement.grade],
    ['Department', requirement.departmentName],
    ['Project', requirement.projectName],
    ['Location', requirement.location || requirement.siteName],
    ['Employment type', requirement.employmentType],
    ['Experience', jdExperienceText(requirement.minExperienceYears, requirement.maxExperienceYears)],
    ['Qualification', [requirement.qualification, requirement.specialization].filter(Boolean).join(' — ')],
    ['Mandatory skills', join(skills?.mandatorySkills)],
    ['Primary skills', join(skills?.primarySkills)],
    ['Preferred skills', join(skills?.preferredSkills)],
    ['Certifications', join(skills?.certifications)],
    ['Industry experience', skills?.industryExperience],
    ['Travel', requirement.travelRequirement],
    ['Shift', requirement.shift],
  ];
  const shown = facts.filter(([, value]) => value && String(value).trim());
  return (
    <HrControlledField setting={fields.field('generated')} className="min-w-0 self-start rounded-lg border border-slate-200 bg-slate-50 p-3">
      <dl className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-1">
        {shown.map(([name, value]) => (
          <div key={name} className="min-w-0">
            <dt className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{name}</dt>
            <dd className="break-words text-xs font-medium text-slate-800">{value}</dd>
          </div>
        ))}
      </dl>
    </HrControlledField>
  );
}

/* ------------------------------------------------------------------------------------------------
 * The candidate's view
 * ---------------------------------------------------------------------------------------------- */

const DEFAULT_HEADINGS: Record<JdField, string> = {
  summary: 'Role summary',
  aboutCompany: 'About the company',
  purpose: 'Purpose of the role',
  responsibilities: 'Key responsibilities',
  qualification: 'Qualification',
  experience: 'Experience',
  industryExperience: 'Industry experience',
  technicalSkills: 'Technical skills',
  preferredSkills: 'Preferred skills',
  behaviouralSkills: 'Behavioural skills',
  certifications: 'Certifications',
  otherRequirements: 'Other requirements',
  location: 'Location',
  reportingTo: 'Reports to',
  travel: 'Travel',
  employmentType: 'Employment type',
};

/**
 * A job description as a candidate reads it: read-only, only the parts that have something in them.
 * `label` gives the headings (the field names HR set in Settings › Form fields).
 */
export function JobDescriptionPreview({
  title,
  content,
  label,
}: {
  title: string;
  content: JdContent;
  label?: (field: JdField) => string;
}) {
  const heading = (field: JdField) => label?.(field) || DEFAULT_HEADINGS[field];
  const details: JdField[] = ['qualification', 'experience', 'industryExperience', 'reportingTo', 'travel'];
  const shownDetails = details.filter(field => content[field]);

  return (
    <article className="min-w-0 space-y-4 text-sm leading-relaxed text-slate-700">
      <header className="space-y-1.5">
        <h2 className="text-xl font-bold tracking-tight text-slate-900">{title}</h2>
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500">
          {content.location && (
            <span className="inline-flex items-center gap-1">
              <MapPin className="h-3.5 w-3.5" /> {content.location}
            </span>
          )}
          {content.employmentType && (
            <span className="inline-flex items-center gap-1">
              <Briefcase className="h-3.5 w-3.5" /> {content.employmentType}
            </span>
          )}
          {content.experience && (
            <span className="inline-flex items-center gap-1">
              <Clock className="h-3.5 w-3.5" /> {content.experience}
            </span>
          )}
        </div>
      </header>

      {content.summary && <p className="whitespace-pre-line text-[15px] text-slate-800">{content.summary}</p>}

      <PreviewText heading={heading('aboutCompany')} text={content.aboutCompany} />
      <PreviewText heading={heading('purpose')} text={content.purpose} />
      <PreviewList heading={heading('responsibilities')} items={content.responsibilities} />

      {shownDetails.length > 0 && (
        <section className="space-y-1.5">
          <h3 className="text-sm font-semibold text-slate-900">What we are looking for</h3>
          <dl className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {shownDetails.map(field => (
              <div key={field} className="min-w-0">
                <dt className="text-[11px] font-medium uppercase tracking-wide text-slate-500">{heading(field)}</dt>
                <dd className="break-words text-slate-800">{content[field] as string}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}

      <PreviewChips heading={heading('technicalSkills')} items={content.technicalSkills} />
      <PreviewChips heading={heading('preferredSkills')} items={content.preferredSkills} />
      <PreviewChips heading={heading('behaviouralSkills')} items={content.behaviouralSkills} />
      <PreviewList heading={heading('certifications')} items={content.certifications} />
      <PreviewList heading={heading('otherRequirements')} items={content.otherRequirements} />
    </article>
  );
}

function PreviewText({ heading, text }: { heading: string; text: string }) {
  if (!text) return null;
  return (
    <section className="space-y-1">
      <h3 className="text-sm font-semibold text-slate-900">{heading}</h3>
      <p className="whitespace-pre-line">{text}</p>
    </section>
  );
}

function PreviewList({ heading, items }: { heading: string; items: string[] }) {
  if (!items.length) return null;
  return (
    <section className="space-y-1">
      <h3 className="text-sm font-semibold text-slate-900">{heading}</h3>
      <ul className="list-disc space-y-1 pl-5">
        {items.map(item => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </section>
  );
}

function PreviewChips({ heading, items }: { heading: string; items: string[] }) {
  if (!items.length) return null;
  return (
    <section className="space-y-1.5">
      <h3 className="text-sm font-semibold text-slate-900">{heading}</h3>
      <div className="flex flex-wrap gap-1.5">
        {items.map(item => (
          <span key={item} className="rounded-full border border-indigo-100 bg-indigo-50 px-2.5 py-0.5 text-xs font-medium text-indigo-900">
            {item}
          </span>
        ))}
      </div>
    </section>
  );
}
