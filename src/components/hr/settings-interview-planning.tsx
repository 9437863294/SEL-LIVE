'use client';

import type { ReactNode } from 'react';
import { ArrowDown, ArrowUp, Loader2, Plus, Save, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { InfoTip } from '@/components/shared/info-tip';
import { cn } from '@/lib/utils';
import { INTERVIEW_ROUNDS, type HrSettings, type InterviewRound } from '@/lib/hr-requirement';
import {
  CANDIDATE_REMINDER_DAY_CHOICES,
  candidateReminderDayLabel,
  feedbackReminderHoursOf,
  moveInList,
  roundPlanChoices,
} from '@/lib/hr-interview-planning';
import { HrChipToggle } from './hr-multi-picker';
import { HrSection } from './hr-ui';
import type { HrSettingsSectionProps } from './settings-section-types';

type Planning = HrSettings['interviews']['planning'];

const SAVE_KEY = 'interview-planning';
const SAVE_PATHS = ['interviews.planning.candidateReminderDays', 'interviews.planning.roundPlan', 'interviews.planning.selectionGate'];

const GATE_CHOICES: Array<{ value: Planning['selectionGate']; title: string; detail: string }> = [
  { value: 'off', title: 'Allow', detail: 'Selection at any time' },
  { value: 'warn', title: 'Warn', detail: 'Say which rounds are not done; HR confirms' },
  { value: 'stop', title: 'Stop', detail: 'Not until every planned round is done' },
];

/**
 * HR Settings › AI & automation › Interview planning: the days the candidate is reminded before an
 * interview, the round plan (ordered) and what happens when a selection is proposed before every
 * planned round is done. The on/off switches are on the card above; this saves only its own keys.
 */
export function HrInterviewPlanningSettingsSection({ draft, setDraft, canEdit, savingSection, persist }: HrSettingsSectionProps) {
  const planning = draft.interviews.planning;
  const set = (patch: Partial<Planning>) =>
    setDraft(prev => ({ ...prev, interviews: { ...prev.interviews, planning: { ...prev.interviews.planning, ...patch } } }));

  const showReminders = planning.candidateReminders;
  const showPlan = planning.roundPlanEnabled;
  if (!showReminders && !showPlan && !planning.feedbackReminders) return null;

  const saving = savingSection === SAVE_KEY;
  const dayChoices = Array.from(new Set([...CANDIDATE_REMINDER_DAY_CHOICES, ...planning.candidateReminderDays])).sort((a, b) => a - b);
  const choices = roundPlanChoices(draft.interviews.rounds || [], INTERVIEW_ROUNDS);
  const notPlanned = choices.filter(round => !planning.roundPlan.includes(round));
  const feedbackHours = feedbackReminderHoursOf(draft.interviews.feedbackReminderHours);

  return (
    <HrSection
      title="Interview planning"
      tip="The details of the interview switches above: when the candidate is reminded, the rounds every candidate goes through, and whether a selection may come before them."
      actions={
        canEdit && (showReminders || showPlan) ? (
          <Button
            size="sm"
            className="gap-1.5"
            disabled={saving}
            onClick={() => persist(SAVE_KEY, { interviews: { planning: draft.interviews.planning } }, SAVE_PATHS, 'Interview planning')}
          >
            {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />} Save
          </Button>
        ) : undefined
      }
    >
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {showReminders && (
          <div className="min-w-0 space-y-2">
            <Heading tip="The candidate is emailed on each day ticked, at about 1 AM India time, so “Morning of the day” is waiting when they wake up. Only for interviews where the scheduler chose to email the candidate: the venue and map for an office interview, and the meeting link only if they were sent it. Needs the candidate’s email address.">
              Remind the candidate
            </Heading>
            <HrChipToggle
              options={dayChoices.map(days => ({ value: days, label: candidateReminderDayLabel(days) }))}
              value={planning.candidateReminderDays}
              onChange={days => set({ candidateReminderDays: [...days].sort((a, b) => a - b) })}
              disabled={!canEdit}
            />
            {planning.candidateReminderDays.length === 0 && (
              <p className="text-[11px] font-medium text-amber-700">No day is ticked, so no reminder goes. Tick one, or switch candidate reminders off above.</p>
            )}
          </div>
        )}

        {planning.feedbackReminders && (
          <div className="min-w-0 space-y-1">
            <Heading tip="Each panel member without submitted feedback gets one in-app reminder, linking to My Interviews. The hours are set under HR Settings › Interviews; the notification itself can be switched off under Notifications.">
              Feedback reminders
            </Heading>
            <p className="text-xs text-slate-600">
              {feedbackHours === 0 ? 'Sent once the interview has ended' : `Sent ${feedbackHours} hour${feedbackHours === 1 ? '' : 's'} after the interview ends`}, once
              to each panel member still owing feedback.
            </p>
          </div>
        )}

        {showPlan && (
          <div className="min-w-0 space-y-2">
            <Heading tip="The rounds every candidate goes through, in this order. The schedule form shows the plan and picks the next round; a round is done once it is Completed or has feedback submitted.">
              Round plan
            </Heading>
            {planning.roundPlan.length === 0 ? (
              <p className="rounded-lg border border-dashed border-amber-300 bg-amber-50 px-3 py-2 text-[11px] font-medium text-amber-800">
                No rounds planned. Add one below, or switch the round plan off above.
              </p>
            ) : (
              <ol className="overflow-hidden rounded-lg border border-slate-200 bg-white">
                {planning.roundPlan.map((round, index) => (
                  <li key={round} className="flex items-center gap-2 border-b border-slate-100 px-2.5 py-1.5 last:border-b-0">
                    <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-indigo-50 text-[11px] font-semibold tabular-nums text-indigo-700">
                      {index + 1}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-sm text-slate-800">{round}</span>
                    {canEdit && (
                      <span className="flex shrink-0 items-center gap-0.5">
                        <IconButton label={`Move ${round} up`} disabled={index === 0} onClick={() => set({ roundPlan: moveInList(planning.roundPlan, index, -1) })}>
                          <ArrowUp className="h-3.5 w-3.5" />
                        </IconButton>
                        <IconButton
                          label={`Move ${round} down`}
                          disabled={index === planning.roundPlan.length - 1}
                          onClick={() => set({ roundPlan: moveInList(planning.roundPlan, index, 1) })}
                        >
                          <ArrowDown className="h-3.5 w-3.5" />
                        </IconButton>
                        <IconButton label={`Remove ${round}`} onClick={() => set({ roundPlan: planning.roundPlan.filter(entry => entry !== round) })}>
                          <X className="h-3.5 w-3.5" />
                        </IconButton>
                      </span>
                    )}
                  </li>
                ))}
              </ol>
            )}
            {canEdit && notPlanned.length > 0 && (
              <div className="flex flex-wrap gap-1.5" aria-label="Add a round">
                {notPlanned.map(round => (
                  <button
                    key={round}
                    type="button"
                    onClick={() => set({ roundPlan: [...planning.roundPlan, round as InterviewRound] })}
                    className="inline-flex items-center gap-1 rounded-full border border-dashed border-slate-300 bg-white px-2.5 py-0.5 text-xs text-slate-600 hover:border-indigo-300 hover:text-indigo-700"
                  >
                    <Plus className="h-3 w-3" aria-hidden="true" /> {round}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {showPlan && (
          <div className="min-w-0 space-y-2">
            <Heading tip="When a selection is proposed for a candidate who has not been through every planned round. Warn shows the rounds not done and asks HR to tick before the proposal is raised; Stop refuses it. A selection made past the warning is noted in the requirement's history.">
              Selection before every round is done
            </Heading>
            <div role="radiogroup" aria-label="Selection before every round is done" className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              {GATE_CHOICES.map(choice => {
                const on = planning.selectionGate === choice.value;
                return (
                  <button
                    key={choice.value}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    disabled={!canEdit}
                    onClick={() => set({ selectionGate: choice.value })}
                    className={cn(
                      'min-w-0 rounded-lg border px-2.5 py-2 text-left transition-colors disabled:cursor-default',
                      on ? 'border-indigo-600 bg-indigo-50' : 'border-slate-200 bg-white hover:border-indigo-300',
                    )}
                  >
                    <span className={cn('block text-sm font-semibold', on ? 'text-indigo-800' : 'text-slate-800')}>{choice.title}</span>
                    <span className="block text-[11px] text-slate-500">{choice.detail}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </HrSection>
  );
}

function Heading({ children, tip }: { children: ReactNode; tip: string }) {
  return (
    <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
      {children}
      <InfoTip label={`About “${typeof children === 'string' ? children : 'this setting'}”`}>{tip}</InfoTip>
    </div>
  );
}

function IconButton({ label, disabled, onClick, children }: { label: string; disabled?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className="grid h-7 w-7 place-items-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-800 disabled:cursor-default disabled:opacity-30 disabled:hover:bg-transparent"
    >
      {children}
    </button>
  );
}
