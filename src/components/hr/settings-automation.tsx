'use client';

import type { ReactNode } from 'react';
import { Bot, BriefcaseBusiness, CalendarClock, ClipboardList, FileSearch, FileText, Loader2, Save, ScanText } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { InfoTip } from '@/components/shared/info-tip';
import { useHrAiStatus } from '@/lib/hr-api-client';
import { JOB_CHANNELS, JOB_CHANNEL_LABELS, type JobChannelKey } from '@/lib/hr-recruitment-automation';
import type { HrSettings } from '@/lib/hr-requirement';
import type { HrSettingsPatch } from '@/lib/hr-requirement-service';
import { cn } from '@/lib/utils';
import { HrChipToggle } from './hr-multi-picker';
import { HrSection } from './hr-ui';
import { HrCareersSettingsSection } from './settings-careers';
import { HrInterviewPlanningSettingsSection } from './settings-interview-planning';
import { HrJdSettingsSection } from './settings-jd';
import { HrScreeningSettingsSection } from './settings-screening';
import type { HrSettingsSectionProps } from './settings-section-types';

/**
 * HR Settings › AI & automation: every recruitment feature's on/off switch in one place
 * (src/lib/hr-recruitment-automation.ts), then each feature's own options below.
 *
 * The switches save together, as dotted paths, so saving them never rewrites a feature's options —
 * those have their own Save in their own section.
 */

const SAVE_KEY = 'automation';

/** The keys the switches card writes, each written whole. */
const SWITCH_PATHS = [
  'general.resumeScanning',
  'ai.jdDrafting',
  'ai.resumeAnalysis',
  'ai.autoAnalyseApplications',
  'ai.shortlistScore',
  'ai.screeningQuestionDrafting',
  'careers.enabled',
  'careers.channels',
  'screening.enabled',
  'screening.email',
  'screening.whatsapp',
  'screening.autoSend',
  'screening.reminders',
  'interviews.planning.availabilityCheck',
  'interviews.planning.showCandidateAvailability',
  'interviews.planning.candidateReminders',
  'interviews.planning.feedbackReminders',
  'interviews.planning.roundPlanEnabled',
];

function switchesPatch(draft: HrSettings): HrSettingsPatch {
  return {
    general: { resumeScanning: draft.general.resumeScanning },
    ai: {
      jdDrafting: draft.ai.jdDrafting,
      resumeAnalysis: draft.ai.resumeAnalysis,
      autoAnalyseApplications: draft.ai.autoAnalyseApplications,
      shortlistScore: draft.ai.shortlistScore,
      screeningQuestionDrafting: draft.ai.screeningQuestionDrafting,
    },
    careers: { enabled: draft.careers.enabled, channels: draft.careers.channels },
    screening: {
      enabled: draft.screening.enabled,
      email: draft.screening.email,
      whatsapp: draft.screening.whatsapp,
      autoSend: draft.screening.autoSend,
      reminders: draft.screening.reminders,
    },
    interviews: { planning: draft.interviews.planning },
  } as HrSettingsPatch;
}

export function HrAutomationSettings(props: HrSettingsSectionProps) {
  const { draft, setDraft, canEdit, savingSection, persist } = props;
  const status = useHrAiStatus();
  const claudeReady = status?.configured ?? null;

  const setAi = <K extends keyof HrSettings['ai']>(key: K, value: HrSettings['ai'][K]) =>
    setDraft(prev => ({ ...prev, ai: { ...prev.ai, [key]: value } }));
  const setCareers = <K extends keyof HrSettings['careers']>(key: K, value: HrSettings['careers'][K]) =>
    setDraft(prev => ({ ...prev, careers: { ...prev.careers, [key]: value } }));
  const setScreening = <K extends keyof HrSettings['screening']>(key: K, value: HrSettings['screening'][K]) =>
    setDraft(prev => ({ ...prev, screening: { ...prev.screening, [key]: value } }));
  const setPlanning = <K extends keyof HrSettings['interviews']['planning']>(key: K, value: HrSettings['interviews']['planning'][K]) =>
    setDraft(prev => ({ ...prev, interviews: { ...prev.interviews, planning: { ...prev.interviews.planning, [key]: value } } }));

  const channelsOn = JOB_CHANNELS.filter(key => draft.careers.channels[key]);
  const setChannels = (value: JobChannelKey[]) =>
    setCareers('channels', Object.fromEntries(JOB_CHANNELS.map(key => [key, value.includes(key)])) as Record<JobChannelKey, boolean>);

  const saving = savingSection === SAVE_KEY;

  return (
    <div className="space-y-3">
      <HrSection
        title="AI & automation"
        tip="Switch each recruitment feature on or off. A feature switched off disappears from the screens; what it already saved stays. Features marked “Uses Claude” also need the server's Claude API key."
        actions={
          <>
            <ClaudeStatus ready={claudeReady} />
            {canEdit && (
              <Button
                size="sm"
                className="gap-1.5"
                disabled={saving}
                onClick={() => persist(SAVE_KEY, switchesPatch(draft), SWITCH_PATHS, 'AI & automation')}
              >
                {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />} Save
              </Button>
            )}
          </>
        }
      >
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          <FeatureCard
            icon={FileText}
            title="Job descriptions drafted by AI"
            tip="On the requirement's Job description tab, Draft with AI writes the responsibilities, skills, qualifications and experience from the requirement. HR reviews and edits it before saving."
            usesClaude
            on={draft.ai.jdDrafting}
            onChange={value => setAi('jdDrafting', value)}
            canEdit={canEdit}
          />

          <FeatureCard
            icon={BriefcaseBusiness}
            title="Careers website & job portals"
            tip="Publish an approved job description to the company careers page, the employee referral board and the job portals. Each portal gets its own apply link, so every application is filed against the vacancy with its source."
            on={draft.careers.enabled}
            onChange={value => setCareers('enabled', value)}
            canEdit={canEdit}
          >
            <SubLabel tip="Only the channels ticked here are offered when a vacancy is published.">Channels</SubLabel>
            <HrChipToggle
              options={JOB_CHANNELS.map(key => ({ value: key, label: JOB_CHANNEL_LABELS[key] }))}
              value={channelsOn}
              onChange={setChannels}
              disabled={!canEdit}
            />
          </FeatureCard>

          <FeatureCard
            icon={FileSearch}
            title="Resume analysis against the requirement"
            tip="Claude reads the resume against the requirement: education, experience, industry, technical skills, projects and certifications, with quotes from the resume and the gaps. It advises; HR decides."
            usesClaude
            on={draft.ai.resumeAnalysis}
            onChange={value => setAi('resumeAnalysis', value)}
            canEdit={canEdit}
          >
            <SubSwitch
              label="Analyse new applications by themselves"
              tip="Every application that arrives with a resume (careers site, Add to pipeline) is analysed without anyone pressing Analyse. Each analysis is a paid Claude call."
              checked={draft.ai.autoAnalyseApplications}
              onChange={value => setAi('autoAnalyseApplications', value)}
              canEdit={canEdit}
            />
            <div className="flex items-center justify-between gap-3 rounded-md bg-slate-50 px-2.5 py-2">
              <span className="flex items-center gap-1.5 text-xs font-medium text-slate-700">
                Score that reads “Shortlist”
                <InfoTip label="About the shortlist score">From this score (0–100) the analysis recommends shortlisting. Nothing moves by itself.</InfoTip>
              </span>
              <Input
                type="number"
                inputMode="numeric"
                min={0}
                max={100}
                className="h-8 w-20 text-right"
                aria-label="Score that reads Shortlist"
                disabled={!canEdit}
                value={draft.ai.shortlistScore}
                onChange={event => setAi('shortlistScore', Math.max(0, Math.min(100, Math.round(Number(event.target.value) || 0))))}
              />
            </div>
          </FeatureCard>

          <FeatureCard
            icon={ClipboardList}
            title="Screening without calling"
            tip="Send the candidate a link to a short form: salary, notice period, experience, relocation and site work, reason for change, interview availability and the role's own questions. Answers land on the application."
            on={draft.screening.enabled}
            onChange={value => setScreening('enabled', value)}
            canEdit={canEdit}
          >
            <SubSwitch label="Send by email" checked={draft.screening.email} onChange={value => setScreening('email', value)} canEdit={canEdit} />
            <SubSwitch
              label="Offer WhatsApp"
              tip="HR gets a ready WhatsApp message with the link. Sending by itself needs the WhatsApp Business API set up on the server."
              checked={draft.screening.whatsapp}
              onChange={value => setScreening('whatsapp', value)}
              canEdit={canEdit}
            />
            <SubSwitch
              label="Send the link when an application arrives"
              tip="Off: HR sends each link from the pipeline."
              checked={draft.screening.autoSend}
              onChange={value => setScreening('autoSend', value)}
              canEdit={canEdit}
            />
            <SubSwitch
              label="Remind candidates who have not answered"
              checked={draft.screening.reminders}
              onChange={value => setScreening('reminders', value)}
              canEdit={canEdit}
            />
            <SubSwitch
              label="Draft the role's questions with AI"
              tip="On a requirement, Claude suggests screening questions from its job description. HR keeps, edits or drops each one."
              usesClaude
              checked={draft.ai.screeningQuestionDrafting}
              onChange={value => setAi('screeningQuestionDrafting', value)}
              canEdit={canEdit}
            />
          </FeatureCard>

          <FeatureCard
            icon={CalendarClock}
            title="Interview & selection planning"
            tip="Help scheduling and following up interviews. Scheduling, panels, invitations, feedback and rounds work whether these are on or off."
            canEdit={canEdit}
            className="lg:col-span-2"
          >
            <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
              <SubSwitch
                label="Check panel availability when scheduling"
                tip="Warns when a panel member already has an interview or an Office Hub meeting at that time."
                checked={draft.interviews.planning.availabilityCheck}
                onChange={value => setPlanning('availabilityCheck', value)}
                canEdit={canEdit}
              />
              <SubSwitch
                label="Show the candidate's availability"
                tip="The availability the candidate gave on the screening form, shown on the Schedule form."
                checked={draft.interviews.planning.showCandidateAvailability}
                onChange={value => setPlanning('showCandidateAvailability', value)}
                canEdit={canEdit}
              />
              <SubSwitch
                label="Remind the candidate before the interview"
                checked={draft.interviews.planning.candidateReminders}
                onChange={value => setPlanning('candidateReminders', value)}
                canEdit={canEdit}
              />
              <SubSwitch
                label="Remind panel members to submit feedback"
                checked={draft.interviews.planning.feedbackReminders}
                onChange={value => setPlanning('feedbackReminders', value)}
                canEdit={canEdit}
              />
              <SubSwitch
                label="Plan the interview rounds"
                tip="Every candidate goes through the planned rounds in order (for example Technical, HR, Management). The rounds and what happens when a selection is proposed early are set below."
                checked={draft.interviews.planning.roundPlanEnabled}
                onChange={value => setPlanning('roundPlanEnabled', value)}
                canEdit={canEdit}
              />
            </div>
          </FeatureCard>

          <FeatureCard
            icon={ScanText}
            title="Resume scanning"
            tip="Add candidate › Scan resume: Claude reads an uploaded resume and fills the form; HR checks it before adding. Nothing is saved by the scan."
            usesClaude
            on={draft.general.resumeScanning}
            onChange={value => setDraft(prev => ({ ...prev, general: { ...prev.general, resumeScanning: value } }))}
            canEdit={canEdit}
          />
        </div>
      </HrSection>

      {draft.ai.jdDrafting && <HrJdSettingsSection {...props} />}
      {draft.careers.enabled && <HrCareersSettingsSection {...props} />}
      {draft.screening.enabled && <HrScreeningSettingsSection {...props} />}
      <HrInterviewPlanningSettingsSection {...props} />
    </div>
  );
}

function ClaudeStatus({ ready }: { ready: boolean | null }) {
  if (ready === null) return null;
  return (
    <span
      className={cn(
        'hidden items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium sm:inline-flex',
        ready ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700',
      )}
    >
      <Bot className="h-3 w-3" />
      {ready ? 'Claude connected' : 'Claude key missing on this server'}
    </span>
  );
}

function FeatureCard({
  icon: Icon,
  title,
  tip,
  usesClaude = false,
  on,
  onChange,
  canEdit,
  className,
  children,
}: {
  icon: LucideIcon;
  title: string;
  tip: string;
  usesClaude?: boolean;
  /** Absent for a card that only groups switches. */
  on?: boolean;
  onChange?: (value: boolean) => void;
  canEdit: boolean;
  className?: string;
  children?: ReactNode;
}) {
  const open = on === undefined || on;
  return (
    <div className={cn('rounded-xl border bg-white p-3', open ? 'border-indigo-100' : 'border-slate-200', className)}>
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-2.5">
          <span className={cn('mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg', open ? 'bg-indigo-50 text-indigo-600' : 'bg-slate-100 text-slate-400')}>
            <Icon className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-sm font-semibold text-slate-800">{title}</span>
              <InfoTip label={`About “${title}”`}>{tip}</InfoTip>
            </div>
            {usesClaude && <span className="mt-0.5 inline-block rounded bg-violet-50 px-1.5 py-px text-[10px] font-medium text-violet-700">Uses Claude</span>}
          </div>
        </div>
        {on !== undefined && onChange && <Switch checked={on} disabled={!canEdit} onCheckedChange={onChange} aria-label={title} />}
      </div>
      {open && children ? <div className="mt-3 space-y-2 border-t border-slate-100 pt-3">{children}</div> : null}
    </div>
  );
}

function SubLabel({ children, tip }: { children: ReactNode; tip?: string }) {
  return (
    <div className="flex items-center gap-1.5 text-xs font-medium text-slate-700">
      {children}
      {tip && <InfoTip label="More information">{tip}</InfoTip>}
    </div>
  );
}

function SubSwitch({
  label,
  tip,
  usesClaude = false,
  checked,
  onChange,
  canEdit,
}: {
  label: string;
  tip?: string;
  usesClaude?: boolean;
  checked: boolean;
  onChange: (value: boolean) => void;
  canEdit: boolean;
}) {
  return (
    <label className="flex items-center justify-between gap-3 rounded-md bg-slate-50 px-2.5 py-2">
      <span className="flex min-w-0 flex-wrap items-center gap-1.5 text-xs font-medium text-slate-700">
        {label}
        {usesClaude && <span className="rounded bg-violet-50 px-1.5 py-px text-[10px] font-medium text-violet-700">Uses Claude</span>}
        {tip && <InfoTip label={`About “${label}”`}>{tip}</InfoTip>}
      </span>
      <Switch checked={checked} disabled={!canEdit} onCheckedChange={onChange} aria-label={label} />
    </label>
  );
}
