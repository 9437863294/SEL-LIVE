'use client';

import type { ReactNode } from 'react';
import { Loader2, RotateCcw, Save } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { InfoTip } from '@/components/shared/info-tip';
import { useToast } from '@/hooks/use-toast';
import { DEFAULT_SCREENING_QUESTIONS, type HrScreeningSettings } from '@/lib/hr-recruitment-automation';
import { cleanScreeningQuestions } from '@/lib/hr-screening';
import { cn } from '@/lib/utils';
import { HrChipToggle } from './hr-multi-picker';
import { HrSection } from './hr-ui';
import { ScreeningQuestionEditor, screeningQuestionProblem } from './requirement-screening-questions';
import { useWhatsappApiStatus } from './screening-link';
import type { HrSettingsSectionProps } from './settings-section-types';

const SAVE_KEY = 'screening-options';

/** What this section writes. The on/off switches above (enabled, email, WhatsApp, automatic, reminders) save with their own card. */
const OPTION_PATHS = [
  'screening.linkValidityDays',
  'screening.reminderAfterDays',
  'screening.updateProfile',
  'screening.moveToScreening',
  'screening.questions',
  'screening.emailSubject',
  'screening.emailMessage',
  'screening.whatsappMessage',
  'screening.pageIntro',
];

/** The longest texts `sanitizeHrScreeningSettings` keeps (src/lib/hr-recruitment-automation.ts). */
const LIMITS = { emailSubject: 300, emailMessage: 4000, whatsappMessage: 1000, pageIntro: 2000 } as const;

const REMINDER_PRESETS = [1, 2, 3, 4, 5, 7, 10, 14].map(day => ({ value: day, label: day === 1 ? '1 day' : `${day} days` }));

const UPDATE_PROFILE_OPTIONS: Array<{ value: HrScreeningSettings['updateProfile']; label: string }> = [
  { value: 'empty', label: 'Only fill empty fields' },
  { value: 'always', label: 'Always use the latest answer' },
  { value: 'never', label: 'Never — keep the answers on the application only' },
];

const TOKENS = '{candidate} {designation} {company} {link} {expiry}';

/**
 * HR Settings › AI & automation › Screening without calling: how long a link stays open, when
 * reminders go, what the answers change, the default questions and the words of the email, the
 * WhatsApp message and the candidate's page. Saved on its own, so it never rewrites the switches.
 */
export function HrScreeningSettingsSection({ draft, setDraft, canEdit, savingSection, persist }: HrSettingsSectionProps) {
  const { toast } = useToast();
  const whatsappApi = useWhatsappApiStatus();
  const screening = draft.screening;
  const saving = savingSection === SAVE_KEY;
  const questionProblem = screeningQuestionProblem(screening.questions);

  const set = <K extends keyof HrScreeningSettings>(key: K, value: HrScreeningSettings[K]) =>
    setDraft(prev => ({ ...prev, screening: { ...prev.screening, [key]: value } }));

  const save = () => {
    if (questionProblem) {
      toast({ title: 'Check the default questions', description: questionProblem, variant: 'destructive' });
      return;
    }
    const validity = Math.min(60, Math.max(1, Math.round(Number(screening.linkValidityDays) || 7)));
    const patch = {
      linkValidityDays: validity,
      reminderAfterDays: [...screening.reminderAfterDays].sort((a, b) => a - b),
      updateProfile: screening.updateProfile,
      moveToScreening: screening.moveToScreening,
      questions: cleanScreeningQuestions(screening.questions),
      emailSubject: screening.emailSubject.trim().slice(0, LIMITS.emailSubject),
      emailMessage: screening.emailMessage.trim().slice(0, LIMITS.emailMessage),
      whatsappMessage: screening.whatsappMessage.trim().slice(0, LIMITS.whatsappMessage),
      pageIntro: screening.pageIntro.trim().slice(0, LIMITS.pageIntro),
    };
    void persist(SAVE_KEY, { screening: patch }, OPTION_PATHS, 'Screening options');
  };

  const labelRow = (id: string | undefined, label: string, tip: ReactNode) => (
    <div className="flex h-4 items-center gap-1">
      <Label htmlFor={id} className="text-xs">
        {label}
      </Label>
      <InfoTip label={`About “${label}”`}>{tip}</InfoTip>
    </div>
  );

  const textField = (key: keyof typeof LIMITS, label: string, tip: ReactNode, rows: number, dim = false) => (
    <div className={cn('min-w-0', dim && 'opacity-60')}>
      {labelRow(`hr-screening-${key}`, label, tip)}
      {rows === 1 ? (
        <Input
          id={`hr-screening-${key}`}
          className="mt-1"
          maxLength={LIMITS[key]}
          disabled={!canEdit}
          value={screening[key]}
          onChange={event => set(key, event.target.value)}
        />
      ) : (
        <>
          <Textarea
            id={`hr-screening-${key}`}
            className="mt-1"
            rows={rows}
            maxLength={LIMITS[key]}
            disabled={!canEdit}
            value={screening[key]}
            onChange={event => set(key, event.target.value)}
          />
          <p className="mt-1 text-right text-[11px] tabular-nums text-muted-foreground">
            {screening[key].length}/{LIMITS[key]}
          </p>
        </>
      )}
    </div>
  );

  return (
    <HrSection
      title="Screening without calling"
      tip="The candidate gets a link by email or WhatsApp, answers the questions on their phone, and the answers land on the application — no screening call. Pipeline › a card's screening menu sends the link; a requirement's Screening questions tab can replace the default questions below."
      actions={
        canEdit && (
          <Button size="sm" className="gap-1.5" disabled={saving} onClick={save}>
            {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />} Save
          </Button>
        )
      }
    >
      <div className="space-y-5">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="min-w-0">
            {labelRow(
              'hr-screening-validity',
              'Link stays open for',
              'Days from when the link is made. After that the candidate sees “this link has expired” and HR can send a new one. A link already sent keeps its own date.',
            )}
            <div className="mt-1 flex items-center gap-2">
              <Input
                id="hr-screening-validity"
                type="number"
                inputMode="numeric"
                min={1}
                max={60}
                className="w-24"
                disabled={!canEdit}
                value={Number.isFinite(screening.linkValidityDays) ? screening.linkValidityDays : ''}
                onChange={event => set('linkValidityDays', Number(event.target.value))}
              />
              <span className="text-sm text-slate-600">days</span>
            </div>
          </div>

          <div className={cn('min-w-0 sm:col-span-1 lg:col-span-2', !screening.reminders && 'opacity-60')}>
            {labelRow(
              undefined,
              'Remind after',
              screening.reminders
                ? 'Days after the link was last sent on which a candidate who has not answered gets a reminder, by the same way it was sent. Reminders stop once they answer, the link closes or expires, or the application leaves New, Screening or Shortlisted.'
                : 'Reminders are switched off above; these days are kept for when they are switched on.',
            )}
            <HrChipToggle
              className="mt-1"
              disabled={!canEdit}
              options={[
                ...REMINDER_PRESETS,
                // A saved day that is not a preset still shows, so it can be switched off.
                ...screening.reminderAfterDays
                  .filter(day => !REMINDER_PRESETS.some(preset => preset.value === day))
                  .map(day => ({ value: day, label: `${day} days` })),
              ].sort((a, b) => a.value - b.value)}
              value={screening.reminderAfterDays}
              onChange={days => set('reminderAfterDays', days)}
            />
          </div>

          <div className="min-w-0">
            {labelRow(
              undefined,
              'WhatsApp sending',
              'With the WhatsApp Business API set up on the server, links and reminders go by WhatsApp by themselves. Without it, HR gets a ready-made message to send from their own WhatsApp, and reminders go by email only.',
            )}
            <p className="mt-2 text-sm">
              {whatsappApi === null ? (
                <span className="text-muted-foreground">Checking…</span>
              ) : whatsappApi ? (
                <span className="inline-flex items-center rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700">Business API connected</span>
              ) : (
                <span className="inline-flex items-center rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">Ready-made message (no API)</span>
              )}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          <div className="min-w-0">
            {labelRow(
              undefined,
              'Copy answers onto the candidate’s profile',
              'Current and expected CTC, notice period, experience and current location, from questions that fill those fields. “Only fill empty fields” never overwrites what HR or the resume already gave. The full answers always stay on the application.',
            )}
            <Select
              value={screening.updateProfile}
              disabled={!canEdit}
              onValueChange={value => set('updateProfile', value as HrScreeningSettings['updateProfile'])}
            >
              <SelectTrigger className="mt-1 text-left [&>span]:truncate">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {UPDATE_PROFILE_OPTIONS.map(option => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex min-w-0 items-center justify-between gap-4 self-end rounded-lg border border-slate-200 bg-white px-3 py-2.5">
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="text-sm text-slate-800">Move a New application to Screening when the candidate answers</span>
              <InfoTip label="About moving to Screening">
                The recruiter is told either way. Off, the application stays where it is until HR moves it. HR still records the screening result as before; the form starts with the candidate’s answers.
              </InfoTip>
            </div>
            <Switch
              checked={screening.moveToScreening}
              disabled={!canEdit}
              aria-label="Move to Screening when the candidate answers"
              onCheckedChange={value => set('moveToScreening', value)}
            />
          </div>
        </div>

        <div className="min-w-0">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1">
              <span className="text-sm font-semibold text-slate-800">Default questions</span>
              <InfoTip label="About the default questions">
                Asked for every requirement that has no questions of its own (Requirement › Screening questions). A question can fill a profile field, such as expected CTC; amounts are asked {draft.compensation.ctcBasis === 'monthly' ? 'per month' : 'per year'}, as set in CTC rules. A link already sent keeps the questions it was made with.
              </InfoTip>
            </div>
            <span className="text-xs text-muted-foreground">{screening.questions.length} questions</span>
            {canEdit && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="ml-auto h-7 gap-1 px-2 text-xs"
                onClick={() => set('questions', DEFAULT_SCREENING_QUESTIONS.map(question => ({ ...question })))}
              >
                <RotateCcw className="h-3.5 w-3.5" /> Standard questions
              </Button>
            )}
          </div>
          {questionProblem && <p className="mb-2 text-xs text-amber-700">{questionProblem}</p>}
          <ScreeningQuestionEditor value={screening.questions} onChange={questions => set('questions', questions)} disabled={!canEdit} />
        </div>

        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          <div className="min-w-0 space-y-3">
            {textField(
              'emailSubject',
              'Email subject',
              <>Fill-ins: {TOKENS}. A reminder adds “Reminder:” in front.</>,
              1,
              !screening.email,
            )}
            {textField(
              'emailMessage',
              'Email message',
              <>
                The text above the “Answer the questions” button. Fill-ins: {TOKENS}. The button carries the link, so {'{link}'} is not needed here. HR can change it for one candidate when sending.
              </>,
              7,
              !screening.email,
            )}
          </div>
          <div className="min-w-0 space-y-3">
            {textField(
              'whatsappMessage',
              'WhatsApp message',
              <>
                The ready-made message HR sends from their WhatsApp. Fill-ins: {TOKENS}; the link is added at the end when {'{link}'} is left out. The Business API sends its own approved template instead.
              </>,
              4,
              !screening.whatsapp,
            )}
            {textField(
              'pageIntro',
              'Opening words on the candidate’s page',
              'Shown above the questions. Keep it short; the page already names the position and the closing date.',
              4,
            )}
          </div>
        </div>
      </div>
    </HrSection>
  );
}
