'use client';

import { useEffect, useMemo, useState } from 'react';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import {
  CalendarDays,
  Check,
  Copy,
  ExternalLink,
  FileText,
  Globe,
  IndianRupee,
  Linkedin,
  Loader2,
  Megaphone,
  Pencil,
  RotateCcw,
  Users,
  XCircle,
} from 'lucide-react';
import { useAuth } from '@/components/auth/AuthProvider';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { InfoTip } from '@/components/shared/info-tip';
import { StatusBadge } from '@/components/shared/status-badge';
import { useCompanyProfile } from '@/hooks/use-company-profile';
import { useToast } from '@/hooks/use-toast';
import { db } from '@/lib/firebase';
import { hrApi } from '@/lib/hr-api-client';
import {
  JOB_CHANNELS,
  JOB_CHANNEL_HOW_TO,
  JOB_CHANNEL_LABELS,
  careersIndexUrl,
  careersVacancyOf,
  careersVacancyUrl,
  closesOnProblem,
  defaultClosesOn,
  indiaDate,
  linkedInShareUrl,
  pickVacancyPosting,
  postingCounts,
  postingState,
  postingText,
  type JobChannelKey,
  type JobPosting,
  type PostingAction,
} from '@/lib/hr-careers';
import { ctcRangeText as bandText } from '@/lib/hr-ctc';
import { useHrCtcBasis } from '@/lib/hr-ctc-basis-store';
import { DEFAULT_HR_SETTINGS, HR_COLLECTIONS, isRecruitingStatus, type HrRequirement, type HrSettings, type JobDescription } from '@/lib/hr-requirement';
import { loadHrSettings } from '@/lib/hr-requirement-service';
import { cn } from '@/lib/utils';
import { HR_DIALOG_FIELD, HR_DIALOG_PRIMARY, HrDialogSection, HrThemedDialog } from './hr-dialog-kit';
import { HrChipToggle } from './hr-multi-picker';
import { HrAlertNotice, HrSection } from './hr-ui';
import { hrOrganizationId, useHrPermissions } from './use-hr-config';

/**
 * Requirement › Job description › the vacancy: publishing an approved job description to the
 * careers website, the employee referral board, LinkedIn, Naukri and Indeed (src/lib/hr-careers.ts),
 * and following it once it is live — its links per channel, the text to paste into each portal,
 * LinkedIn's share button, applications by channel, change, close and reopen.
 *
 * Nothing is posted into LinkedIn or Naukri by itself (Indeed can read the job feed): their posting APIs need partner
 * access. Each portal gets its own tracked link instead, so whatever HR posts there brings
 * applicants to our form, filed against this requirement with that portal as the source.
 *
 * Hidden while HR Settings › AI & automation › Careers is off. Publishing needs Job Descriptions ›
 * Publish; everyone who can see the requirement sees the vacancy's state and links.
 */

type JdRow = JobDescription & { isDeleted?: boolean };

/** HR settings for the organisation, read once (the panel needs only the careers section). */
function useHrSettingsOf(organizationId: string): HrSettings | null {
  const [settings, setSettings] = useState<HrSettings | null>(null);
  useEffect(() => {
    if (!organizationId) return;
    let live = true;
    loadHrSettings(organizationId)
      .then(value => live && setSettings(value))
      .catch(() => live && setSettings(DEFAULT_HR_SETTINGS));
    return () => {
      live = false;
    };
  }, [organizationId]);
  return settings;
}

/** Every version of the requirement's job description, live: the vacancy may sit on an earlier one. */
function useRequirementVersions(requirementId: string, organizationId: string, fallback: JobDescription | null): JdRow[] {
  const [rows, setRows] = useState<JdRow[] | null>(null);
  useEffect(() => {
    if (!requirementId || !organizationId) return;
    return onSnapshot(
      query(collection(db, HR_COLLECTIONS.jobDescriptions), where('organizationId', '==', organizationId), where('requirementId', '==', requirementId)),
      snapshot => setRows(snapshot.docs.map(entry => ({ id: entry.id, ...entry.data() }) as JdRow).filter(row => row.isDeleted !== true)),
      () => setRows(null),
    );
  }, [requirementId, organizationId]);
  return rows ?? (fallback ? [fallback] : []);
}

/** The address the server builds links with (NEXT_PUBLIC_APP_URL), else this site's. */
const baseUrl = () => process.env.NEXT_PUBLIC_APP_URL || (typeof window === 'undefined' ? '' : window.location.origin);

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

const prettyDate = (value: string | null | undefined) => {
  if (!value) return '';
  const date = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T12:00:00+05:30`) : new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });
};

type DialogState = { mode: 'publish' | 'update' | 'reopen'; jd: JdRow } | { mode: 'close'; jd: JdRow } | { mode: 'text'; channel: JobChannelKey } | null;

export function JobPostingPanel(props: { requirement: HrRequirement; jobDescription: JobDescription | null }) {
  const { requirement, jobDescription } = props;
  const { user } = useAuth();
  const organizationId = hrOrganizationId(user);
  const settings = useHrSettingsOf(organizationId);
  const permissions = useHrPermissions();
  const versions = useRequirementVersions(requirement.id, organizationId, jobDescription);
  const { profile } = useCompanyProfile();
  const { toast } = useToast();
  const [dialog, setDialog] = useState<DialogState>(null);
  const [copied, setCopied] = useState<string | null>(null);

  const holder = useMemo(() => pickVacancyPosting(versions), [versions]);
  const current = versions.find(row => row.id === jobDescription?.id) ?? (jobDescription as JdRow | null);
  const posting = holder?.posting ?? null;
  const state = postingState(posting);
  const counts = postingCounts(posting);
  const vacancy = useMemo(() => (holder && posting ? careersVacancyOf({ jobDescription: holder, requirement, posting }) : null), [holder, posting, requirement]);

  if (!settings || !settings.careers.enabled) return null;
  if (!current && !holder) return null;

  const canPublish = permissions.can('Publish', 'Job Descriptions');
  const recruiting = isRecruitingStatus(requirement.status);
  const approved = Boolean(current && (current.status === 'Approved' || current.status === 'Published'));
  // A newer approved version than the one the vacancy shows: publishing it moves the vacancy across.
  const newer = Boolean(holder && current && current.id !== holder.id && approved && (current.version || 1) > (holder.version || 1));
  const base = baseUrl();
  const company = profile.legalName || 'Our company';

  const copy = async (key: string, text: string, what: string) => {
    if (await copyText(text)) {
      setCopied(key);
      window.setTimeout(() => setCopied(value => (value === key ? null : value)), 1600);
    } else {
      toast({ title: `Could not copy the ${what}`, description: 'Select it and copy it by hand.', variant: 'destructive' });
    }
  };

  /** A Copy button that says Copied for a moment. A render helper, not a component, so it never remounts. */
  const copyButton = (id: string, text: string, what: string) => (
    <Button type="button" size="sm" variant="outline" className="h-8 shrink-0 gap-1.5" onClick={() => void copy(id, text, what)}>
      {copied === id ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
      {copied === id ? 'Copied' : 'Copy'}
    </Button>
  );

  const stateBadge =
    state === 'live' ? (
      <StatusBadge status="Live" tone="success" dot>
        Live
      </StatusBadge>
    ) : state === 'expired' ? (
      <StatusBadge status="Closing date passed" tone="warning" dot>
        Closing date passed
      </StatusBadge>
    ) : state === 'closed' ? (
      <StatusBadge status="Closed" tone="neutral" dot>
        Closed
      </StatusBadge>
    ) : (
      <StatusBadge status="Not published" tone="neutral">
        Not published
      </StatusBadge>
    );

  const actions =
    canPublish && holder ? (
      <>
        {state !== 'closed' ? (
          <>
            <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setDialog({ mode: 'update', jd: holder })}>
              <Pencil className="h-3.5 w-3.5" /> Change
            </Button>
            <Button size="sm" variant="outline" className="gap-1.5 text-rose-700 hover:text-rose-800" onClick={() => setDialog({ mode: 'close', jd: holder })}>
              <XCircle className="h-3.5 w-3.5" /> Close
            </Button>
          </>
        ) : (
          recruiting &&
          (holder.status === 'Published' || holder.status === 'Approved') &&
          !newer && (
            <Button size="sm" className="gap-1.5" onClick={() => setDialog({ mode: 'reopen', jd: holder })}>
              <RotateCcw className="h-3.5 w-3.5" /> Reopen
            </Button>
          )
        )}
      </>
    ) : null;

  return (
    <HrSection
      title="Vacancy on the careers site & job portals"
      tip="Publish the approved job description as a vacancy. Each place it goes to has its own apply link, so every application lands in this requirement's pipeline with its source. LinkedIn and Naukri are not posted to automatically — their posting needs partner access — so paste the posting text there with the link shown for that portal. Indeed reads the job feed once it has been given the feed address; until then, post there by hand too."
      actions={actions}
    >
      {!holder ? (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 flex-wrap items-center gap-2 text-sm text-slate-700">
            {stateBadge}
            <span>
              {!approved
                ? 'Approve the job description to publish it as a vacancy.'
                : !recruiting
                  ? 'The requirement is not open for recruitment, so it cannot be published.'
                  : 'Ready to publish.'}
            </span>
          </div>
          {canPublish && approved && recruiting && current && (
            <Button size="sm" className={cn('gap-1.5', HR_DIALOG_PRIMARY)} onClick={() => setDialog({ mode: 'publish', jd: current })}>
              <Megaphone className="h-3.5 w-3.5" /> Publish vacancy
            </Button>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {/* Status line */}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-slate-600">
            {stateBadge}
            <span>
              Published {prettyDate(posting?.publishedAt)}
              {posting?.publishedByName ? ` by ${posting.publishedByName}` : ''}
            </span>
            <span>{posting?.status === 'CLOSED' ? `Closed ${prettyDate(posting.closedAt)}` : posting?.closesOn ? `Closes ${prettyDate(posting.closesOn)}` : 'Open until closed'}</span>
            <span className="inline-flex items-center gap-1 font-medium text-slate-800">
              <Users className="h-3.5 w-3.5" /> {counts.total} application{counts.total === 1 ? '' : 's'}
            </span>
            {holder.id !== current?.id && <span>Shows version {holder.version || 1}</span>}
          </div>

          {state === 'expired' && (
            <HrAlertNotice tone="amber" title="Closing date passed">
              The vacancy no longer takes applications. Change the closing date to open it again, or close it.
            </HrAlertNotice>
          )}
          {state !== 'closed' && !recruiting && (
            <HrAlertNotice tone="amber" title="Not taking applications">
              The requirement is not open for recruitment, so the vacancy page reads “no longer open”. Close the vacancy if it is not coming back.
            </HrAlertNotice>
          )}
          {newer && current && canPublish && (
            <div className="flex flex-col gap-2 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2.5 text-xs text-indigo-900 sm:flex-row sm:items-center sm:justify-between">
              <span>
                Version {current.version || 1} is approved, but the vacancy still shows version {holder.version || 1}. Publish it to update the vacancy — the links stay the same.
              </span>
              <Button size="sm" className={cn('shrink-0 gap-1.5', HR_DIALOG_PRIMARY)} onClick={() => setDialog({ mode: 'publish', jd: current })}>
                <Megaphone className="h-3.5 w-3.5" /> Publish version {current.version || 1}
              </Button>
            </div>
          )}

          {/* The careers page link */}
          {posting && (
            <div className="flex flex-col gap-2 rounded-lg border border-slate-200 bg-slate-50 p-2.5 sm:flex-row sm:items-center">
              <span className="flex shrink-0 items-center gap-1.5 text-xs font-medium text-slate-700">
                <Globe className="h-3.5 w-3.5" /> Vacancy page
              </span>
              <Input
                readOnly
                value={careersVacancyUrl(base, posting.slug)}
                className="h-8 min-w-0 flex-1 bg-white text-xs"
                onFocus={event => event.target.select()}
                aria-label="Vacancy page link"
              />
              <div className="flex gap-1.5">
                {copyButton('page', careersVacancyUrl(base, posting.slug), 'link')}
                <Button asChild size="sm" variant="outline" className="h-8 gap-1.5">
                  <a href={careersVacancyUrl(base, posting.slug)} target="_blank" rel="noreferrer">
                    <ExternalLink className="h-3.5 w-3.5" /> Open
                  </a>
                </Button>
              </div>
            </div>
          )}

          {/* One card per channel */}
          {posting && vacancy && (
            <div className="grid grid-cols-1 gap-2.5 lg:grid-cols-2">
              {/* Indeed can bring applications to a vacancy not ticked for it, through the job feed. */}
              {JOB_CHANNELS.filter(channel => posting.channels.includes(channel) || counts.byChannel[channel] > 0).map(channel => {
                const url = careersVacancyUrl(base, posting.slug, channel);
                return (
                  <div key={channel} className="min-w-0 rounded-lg border border-slate-200 bg-white p-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <span className="truncate text-sm font-semibold text-slate-800">{JOB_CHANNEL_LABELS[channel]}</span>
                        <InfoTip label={`How to use ${JOB_CHANNEL_LABELS[channel]}`}>{JOB_CHANNEL_HOW_TO[channel]}</InfoTip>
                      </div>
                      <span className="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700">
                        {counts.byChannel[channel]} applied
                      </span>
                    </div>
                    <div className="mt-2 flex items-center gap-1.5">
                      <Input readOnly value={url} className="h-8 min-w-0 flex-1 text-xs" onFocus={event => event.target.select()} aria-label={`${JOB_CHANNEL_LABELS[channel]} link`} />
                      {copyButton(`link-${channel}`, url, 'link')}
                    </div>
                    {channel !== 'careers' && (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        <Button type="button" size="sm" variant="ghost" className="h-8 gap-1.5 text-indigo-700" onClick={() => setDialog({ mode: 'text', channel })}>
                          <FileText className="h-3.5 w-3.5" /> {channel === 'referral' ? 'Message for employees' : 'Posting text'}
                        </Button>
                        {channel === 'linkedin' && state === 'live' && (
                          <Button asChild size="sm" variant="ghost" className="h-8 gap-1.5 text-[#0a66c2]">
                            <a href={linkedInShareUrl(url)} target="_blank" rel="noreferrer">
                              <Linkedin className="h-3.5 w-3.5" /> Share on LinkedIn
                            </a>
                          </Button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
          {posting && posting.channels.includes('careers') && (
            <p className="text-[11px] text-slate-500">
              All open vacancies: <span className="font-medium text-slate-700">{careersIndexUrl(base)}</span>
            </p>
          )}
        </div>
      )}

      {dialog && (dialog.mode === 'publish' || dialog.mode === 'update' || dialog.mode === 'reopen') && (
        <PublishDialog
          mode={dialog.mode}
          jd={dialog.jd}
          requirement={requirement}
          settings={settings}
          posting={dialog.mode === 'publish' ? (holder?.posting ?? null) : (dialog.jd.posting ?? null)}
          canViewSalary={permissions.canViewSalary}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.mode === 'close' && <CloseDialog jd={dialog.jd} requirement={requirement} onClose={() => setDialog(null)} />}
      {dialog?.mode === 'text' && vacancy && posting && (
        <PostingTextDialog
          channel={dialog.channel}
          text={postingText(dialog.channel, vacancy, { applyUrl: careersVacancyUrl(base, posting.slug, dialog.channel), companyName: company })}
          onClose={() => setDialog(null)}
        />
      )}
    </HrSection>
  );
}

/* ── publish, change, reopen ─────────────────────────────────────────────────────────────────── */

const TITLES: Record<'publish' | 'update' | 'reopen', string> = {
  publish: 'Publish vacancy',
  update: 'Change vacancy',
  reopen: 'Reopen vacancy',
};

function PublishDialog({
  mode,
  jd,
  requirement,
  settings,
  posting,
  canViewSalary,
  onClose,
}: {
  mode: 'publish' | 'update' | 'reopen';
  jd: JdRow;
  requirement: HrRequirement;
  settings: HrSettings;
  /** The vacancy as it stands (for publish: an earlier version's, which carries on). */
  posting: JobPosting | null;
  canViewSalary: boolean;
  onClose: () => void;
}) {
  const { toast } = useToast();
  const basis = useHrCtcBasis();
  const careers = settings.careers;
  const offered = JOB_CHANNELS.filter(channel => careers.channels[channel]);
  const band =
    canViewSalary && requirement.budget?.bandMin && requirement.budget?.bandMax ? bandText(requirement.budget.bandMin, requirement.budget.bandMax, basis) : '';
  const fresh = mode !== 'update';
  const [channels, setChannels] = useState<JobChannelKey[]>(() =>
    (posting?.channels?.length ? posting.channels : offered).filter(channel => offered.includes(channel)),
  );
  const [closesOn, setClosesOn] = useState<string>(() => (fresh ? defaultClosesOn(careers.defaultOpenDays) : posting?.closesOn) || '');
  const [showCtc, setShowCtc] = useState<boolean>(() => (posting ? Boolean(posting.showCtcRange) : careers.showCtcRange));
  const [ctcText, setCtcText] = useState<string>(() => posting?.ctcRangeText || jd.ctcRangeText || band);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const dateProblem = closesOnProblem(closesOn || null);
  const blocker = !channels.length
    ? 'Choose at least one place to publish it.'
    : dateProblem
      ? dateProblem
      : showCtc && !ctcText.trim()
        ? 'Enter the CTC range to show, or switch it off.'
        : null;

  const submit = async () => {
    if (blocker || saving) return;
    setSaving(true);
    setError(null);
    try {
      await hrApi('/api/hr/careers/posting', {
        body: {
          jobDescriptionId: jd.id,
          action: mode satisfies PostingAction,
          channels,
          closesOn: closesOn || null,
          showCtcRange: showCtc,
          ctcRangeText: ctcText.trim() || null,
        },
        fallback: 'The vacancy could not be saved.',
      });
      toast({
        title: mode === 'publish' ? 'Vacancy published' : mode === 'reopen' ? 'Vacancy reopened' : 'Vacancy changed',
        description: mode === 'update' ? undefined : 'Copy each portal’s link and posting text from the vacancy panel.',
      });
      onClose();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'The vacancy could not be saved.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <HrThemedDialog
      open
      onOpenChange={next => !next && onClose()}
      eyebrow="PEOPLE & CULTURE · RECRUITMENT"
      title={TITLES[mode]}
      subtitle={`${requirement.designation} · ${requirement.requirementNumber} · job description v${jd.version || 1}`}
      size="md"
      preventClose={saving}
      onSubmit={() => void submit()}
      message={error || blocker || (mode === 'publish' && posting ? 'The vacancy keeps its address, so links already shared keep working.' : 'Applications from every channel are filed against this requirement.')}
      messageTone={error ? 'error' : blocker ? 'warn' : 'muted'}
      actions={
        <>
          <Button type="button" variant="outline" disabled={saving} onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={saving || Boolean(blocker)} className={cn('gap-2', HR_DIALOG_PRIMARY)}>
            {saving && <Loader2 className="h-4 w-4 animate-spin" />} {mode === 'update' ? 'Save' : mode === 'reopen' ? 'Reopen' : 'Publish'}
          </Button>
        </>
      }
    >
      <HrDialogSection
        tone="violet"
        icon={Megaphone}
        title="Where"
        columns={1}
        tip="Each place gets its own apply link. Only the places switched on in HR Settings › AI & automation are offered. LinkedIn and Naukri are not posted to automatically: after publishing, paste the posting text there with that portal's link. While the job feed is on, every vacancy on the careers website is also in the feed Indeed reads, ticked for Indeed or not."
      >
        {offered.length ? (
          <HrChipToggle options={offered.map(value => ({ value, label: JOB_CHANNEL_LABELS[value] }))} value={channels} onChange={setChannels} />
        ) : (
          <p className="text-xs text-amber-800">Every channel is switched off in HR Settings › AI & automation.</p>
        )}
      </HrDialogSection>

      <HrDialogSection tone="mint" icon={CalendarDays} title="Closing date" columns={2} tip="The last day applications are taken (India time). Leave it blank to keep the vacancy open until you close it.">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <Input
              type="date"
              className={cn(HR_DIALOG_FIELD, 'min-w-0 flex-1')}
              min={indiaDate()}
              value={closesOn}
              onChange={event => setClosesOn(event.target.value)}
              aria-label="Closing date"
            />
            {closesOn && (
              <Button type="button" size="sm" variant="ghost" className="shrink-0" onClick={() => setClosesOn('')}>
                Clear
              </Button>
            )}
          </div>
          <p className="mt-1 text-[11px] text-[#777c91]">{closesOn ? `Takes applications until ${prettyDate(closesOn)}.` : 'Open until closed.'}</p>
        </div>
      </HrDialogSection>

      <HrDialogSection
        tone="amber"
        icon={IndianRupee}
        title="CTC range"
        columns={1}
        tip="Off unless the company chooses to show pay (HR Settings › AI & automation › Careers). The text is shown as written, on the vacancy page and in the portal texts."
        actions={<Switch checked={showCtc} onCheckedChange={setShowCtc} aria-label="Show the CTC range" />}
      >
        {showCtc ? (
          <Input className={HR_DIALOG_FIELD} value={ctcText} maxLength={120} placeholder="e.g. ₹6–8 LPA" onChange={event => setCtcText(event.target.value)} aria-label="CTC range to show" />
        ) : (
          <p className="text-xs text-[#777c91]">Not shown to candidates.</p>
        )}
      </HrDialogSection>
    </HrThemedDialog>
  );
}

/* ── close ───────────────────────────────────────────────────────────────────────────────────── */

function CloseDialog({ jd, requirement, onClose }: { jd: JdRow; requirement: HrRequirement; onClose: () => void }) {
  const { toast } = useToast();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    setSaving(true);
    setError(null);
    try {
      await hrApi('/api/hr/careers/posting', { body: { jobDescriptionId: jd.id, action: 'close' }, fallback: 'The vacancy could not be closed.' });
      toast({ title: 'Vacancy closed', description: 'Its page now reads “no longer open”. Remove it from the job portals too.' });
      onClose();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'The vacancy could not be closed.');
    } finally {
      setSaving(false);
    }
  };
  return (
    <HrThemedDialog
      open
      onOpenChange={next => !next && onClose()}
      eyebrow="PEOPLE & CULTURE · RECRUITMENT"
      title="Close vacancy?"
      subtitle={`${requirement.designation} · ${requirement.requirementNumber}`}
      size="sm"
      preventClose={saving}
      onSubmit={() => void submit()}
      message={error || 'Applications already received stay in the pipeline. Postings you made on LinkedIn, Naukri or Indeed must be closed there too.'}
      messageTone={error ? 'error' : 'muted'}
      actions={
        <>
          <Button type="button" variant="outline" disabled={saving} onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={saving} className="gap-2 bg-rose-600 text-white hover:bg-rose-700">
            {saving && <Loader2 className="h-4 w-4 animate-spin" />} Close vacancy
          </Button>
        </>
      }
    >
      <p className="text-sm text-[#59536e]">The vacancy page and every portal link will say the position is no longer open. You can reopen it later.</p>
    </HrThemedDialog>
  );
}

/* ── the text for a portal ───────────────────────────────────────────────────────────────────── */

function PostingTextDialog({ channel, text, onClose }: { channel: JobChannelKey; text: string; onClose: () => void }) {
  const { toast } = useToast();
  const [copied, setCopied] = useState(false);
  const label = JOB_CHANNEL_LABELS[channel];
  return (
    <HrThemedDialog
      open
      onOpenChange={next => !next && onClose()}
      eyebrow="PEOPLE & CULTURE · RECRUITMENT"
      title={channel === 'referral' ? 'Message for employees' : `${label} posting text`}
      subtitle={JOB_CHANNEL_HOW_TO[channel]}
      size="md"
      message="The apply link in the text is this portal's own, so applications through it are filed under it."
      actions={
        <>
          <Button type="button" variant="outline" onClick={onClose}>
            Done
          </Button>
          <Button
            type="button"
            className={cn('gap-2', HR_DIALOG_PRIMARY)}
            onClick={async () => {
              if (await copyText(text)) {
                setCopied(true);
                window.setTimeout(() => setCopied(false), 1600);
              } else toast({ title: 'Could not copy the text', description: 'Select it and copy it by hand.', variant: 'destructive' });
            }}
          >
            {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />} {copied ? 'Copied' : 'Copy text'}
          </Button>
        </>
      }
    >
      <Textarea readOnly value={text} rows={16} className={cn(HR_DIALOG_FIELD, 'font-mono text-xs leading-relaxed')} onFocus={event => event.target.select()} aria-label={`${label} posting text`} />
    </HrThemedDialog>
  );
}
