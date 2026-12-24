'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { collection, getDocs, query, where } from 'firebase/firestore';
import { AlertTriangle, CalendarCheck, CheckCircle2, Circle, CircleDot, Clock, Loader2 } from 'lucide-react';
import { db } from '@/lib/firebase';
import { cn } from '@/lib/utils';
import { InfoTip } from '@/components/shared/info-tip';
import { hrApi } from '@/lib/hr-api-client';
import { HR_COLLECTIONS, type CandidateApplication, type HrSettings, type InterviewRound } from '@/lib/hr-requirement';
import {
  describeClash,
  interviewStartMs,
  istDateOf,
  istDayStartMs,
  nextPlannedRound,
  panelConflicts,
  roundPlanProgress,
  type PanelBusyWindow,
  type PlannedRoundStep,
  type PlanningInterview,
} from '@/lib/hr-interview-planning';

/**
 * The schedule form's planning aids (HR Settings › AI & automation › Interview & selection
 * planning), kept out of interview-panel.tsx: the panel's clashes with other interviews and Office
 * Hub meetings, the candidate's stated availability from screening, and the round plan as a step
 * strip with the next round preselected. Each is a warning or a hint — none blocks scheduling.
 */

/* ------------------------------------------------------------------------------------------------
 * The application's interviews (round plan, selection gate)
 * ---------------------------------------------------------------------------------------------- */

/**
 * One application's interviews, read once when asked for (deleted ones dropped). `null` while they
 * load or when not enabled; an unreadable list reads as none.
 */
export function useApplicationInterviews(applicationId: string | null | undefined, enabled: boolean): PlanningInterview[] | null {
  const [state, setState] = useState<{ applicationId: string; interviews: PlanningInterview[] } | null>(null);
  const id = applicationId || '';
  const on = enabled && Boolean(id);

  useEffect(() => {
    if (!on) return;
    let live = true;
    getDocs(query(collection(db, HR_COLLECTIONS.interviews), where('applicationId', '==', id)))
      .then(snapshot => {
        if (!live) return;
        const interviews = snapshot.docs
          .map(entry => ({ id: entry.id, ...entry.data() }) as PlanningInterview)
          .filter(row => row.isDeleted !== true);
        setState({ applicationId: id, interviews });
      })
      .catch(() => {
        if (live) setState({ applicationId: id, interviews: [] });
      });
    return () => {
      live = false;
      // Forgotten once the application changes, so choosing it again reads its interviews afresh
      // (one may have been scheduled meanwhile) instead of preselecting from the old list.
      setState(current => (current?.applicationId === id ? null : current));
    };
  }, [on, id]);

  return on && state?.applicationId === id ? state.interviews : null;
}

/**
 * The application against the round plan, and the next round preselected once per application
 * through `onNext` (the scheduler can still pick another). Null when the round plan is off.
 */
export function useRoundPlanFor(
  application: Pick<CandidateApplication, 'id'> | null,
  planning: HrSettings['interviews']['planning'],
  onNext: (round: InterviewRound) => void,
): PlannedRoundStep[] | null {
  const applicationId = application?.id || '';
  const enabled = planning.roundPlanEnabled && planning.roundPlan.length > 0;
  const interviews = useApplicationInterviews(applicationId, enabled);
  const steps = useMemo(
    () => (enabled && interviews ? roundPlanProgress({ applicationId, interviews, roundPlan: planning.roundPlan }) : null),
    [enabled, interviews, applicationId, planning.roundPlan],
  );

  const preselectedFor = useRef('');
  const next = steps ? nextPlannedRound(steps) : null;
  useEffect(() => {
    if (!applicationId) {
      preselectedFor.current = '';
      return;
    }
    if (!steps || preselectedFor.current === applicationId) return;
    preselectedFor.current = applicationId;
    if (next) onNext(next);
  }, [applicationId, steps, next, onNext]);

  return steps;
}

const STEP_LOOK: Record<PlannedRoundStep['state'], { icon: typeof Circle; className: string; note: string }> = {
  done: { icon: CheckCircle2, className: 'border-emerald-200 bg-emerald-50 text-emerald-800', note: 'done' },
  booked: { icon: CalendarCheck, className: 'border-sky-200 bg-sky-50 text-sky-800', note: 'booked' },
  next: { icon: CircleDot, className: 'border-violet-300 bg-violet-50 text-violet-800', note: 'next' },
  later: { icon: Circle, className: 'border-slate-200 bg-white text-slate-500', note: 'later' },
};

/** The round plan as a strip of steps: done, booked, next, later. */
export function RoundPlanStrip({ steps, className }: { steps: PlannedRoundStep[] | null; className?: string }) {
  if (!steps || !steps.length) return null;
  return (
    <div className={cn('min-w-0', className)}>
      <div className="mb-1 flex items-center gap-1 text-[11px] font-semibold text-slate-600">
        Round plan
        <InfoTip label="About the round plan">
          The rounds every candidate goes through, in order (HR Settings › AI &amp; automation). The next round is picked for you;
          you can still choose another.
        </InfoTip>
      </div>
      <ol className="flex flex-wrap items-center gap-1.5" aria-label="Round plan">
        {steps.map((step, index) => {
          const look = STEP_LOOK[step.state];
          const Icon = look.icon;
          return (
            <li
              key={step.round}
              className={cn('inline-flex min-w-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium', look.className)}
            >
              <Icon className="h-3 w-3 shrink-0" aria-hidden="true" />
              <span className="tabular-nums">{index + 1}.</span>
              <span className="truncate">{step.round}</span>
              <span className="opacity-75">· {look.note}</span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/* ------------------------------------------------------------------------------------------------
 * The candidate's stated availability (screening)
 * ---------------------------------------------------------------------------------------------- */

/** What the candidate said about interview availability on the screening form, with the question asked. */
function statedAvailability(application: CandidateApplication): { text: string; question: string; submittedAt: string } | null {
  const answers = application.screeningAnswers;
  if (!answers) return null;
  const answer =
    answers.answers?.find(row => row.mapsTo === 'interviewAvailability') ||
    answers.answers?.find(row => row.questionId === 'interview-availability');
  const fromProfile = answers.profile?.interviewAvailability;
  const raw = fromProfile !== undefined && fromProfile !== null && String(fromProfile).trim() ? fromProfile : answer?.value;
  const text = raw === undefined || raw === null ? '' : typeof raw === 'boolean' ? (raw ? 'Yes' : 'No') : String(raw).trim();
  if (!text) return null;
  return { text, question: answer?.question || '', submittedAt: answers.submittedAt || '' };
}

/** The candidate's own words on when they can attend, above the date field. Nothing when they gave none. */
export function CandidateAvailabilityNote({ application, className }: { application: CandidateApplication | null; className?: string }) {
  if (!application) return null;
  const stated = statedAvailability(application);
  if (!stated) {
    const waiting = application.screeningInvite && application.screeningInvite.status !== 'SUBMITTED' && application.screeningInvite.status !== 'CLOSED';
    if (!waiting) return null;
    return (
      <p className={cn('flex items-center gap-1.5 text-[11px] text-slate-500', className)}>
        <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        {application.candidateName || 'The candidate'} has not answered the screening form yet, so their availability is not known.
      </p>
    );
  }
  const answered = stated.submittedAt ? new Date(stated.submittedAt) : null;
  const answeredOn = answered && !Number.isNaN(answered.getTime()) ? answered.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
  return (
    <div className={cn('min-w-0 rounded-[10px] border border-sky-200 bg-sky-50 px-3 py-2', className)}>
      <div className="flex items-center gap-1 text-[11px] font-semibold text-sky-800">
        <CalendarCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        Candidate’s availability
        <InfoTip label="Where this comes from">
          {`What ${application.candidateName || 'the candidate'} answered on the screening form${answeredOn ? ` on ${answeredOn}` : ''}`}
          {stated.question ? `, asked “${stated.question}”` : ''}.
        </InfoTip>
      </div>
      <p className="mt-0.5 whitespace-pre-line break-words text-xs text-slate-800">{stated.text}</p>
    </div>
  );
}

/* ------------------------------------------------------------------------------------------------
 * The panel's clashes
 * ---------------------------------------------------------------------------------------------- */

type BusyState = { key: string; busy: PanelBusyWindow[]; error: string | null } | null;

/** The panel's taken time around the interview's day, from /api/hr/interviews/availability. */
function usePanelBusy(enabled: boolean, date: string | null, panelIds: readonly string[]) {
  const ids = useMemo(() => Array.from(new Set(panelIds.filter(Boolean))).sort(), [panelIds]);
  const key = enabled && date && ids.length ? `${date}|${ids.join(',')}` : '';
  const [state, setState] = useState<BusyState>(null);

  useEffect(() => {
    if (!key || !date) return;
    const dayStart = istDayStartMs(date);
    if (dayStart === null) return;
    let live = true;
    // The day and the next, so an evening interview running past midnight is still checked.
    const params = new URLSearchParams({
      start: new Date(dayStart).toISOString(),
      end: new Date(dayStart + 2 * 86_400_000).toISOString(),
      userIds: ids.join(','),
    });
    const timer = setTimeout(() => {
      hrApi<{ busy?: PanelBusyWindow[] }>(`/api/hr/interviews/availability?${params.toString()}`, {
        fallback: 'The calendars could not be read.',
      })
        .then(result => {
          if (live) setState({ key, busy: Array.isArray(result.busy) ? result.busy : [], error: null });
        })
        .catch(error => {
          if (live) setState({ key, busy: [], error: error instanceof Error ? error.message : 'The calendars could not be read.' });
        });
    }, 350);
    return () => {
      live = false;
      clearTimeout(timer);
      // Read afresh next time: an interview may have been booked for these people meanwhile.
      setState(current => (current?.key === key ? null : current));
    };
  }, [key, date, ids]);

  const current = key && state?.key === key ? state : null;
  return { loading: Boolean(key) && !current, busy: current?.busy ?? [], error: current?.error ?? null };
}

/**
 * Who on the panel already has an interview or an Office Hub meeting at the chosen time — amber,
 * one line a person; a warning only, never a block. Nothing until a time and a panel are chosen.
 */
export function PanelAvailabilityNotice({
  enabled,
  scheduledAt,
  durationMinutes,
  panelIds,
  people,
  className,
}: {
  enabled: boolean;
  scheduledAt: string;
  durationMinutes: number;
  panelIds: string[];
  people: Array<{ id: string; name?: string | null }>;
  className?: string;
}) {
  const start = enabled ? interviewStartMs(scheduledAt) : null;
  const date = start === null ? null : istDateOf(start);
  const { loading, busy, error } = usePanelBusy(enabled && start !== null, date, panelIds);
  const conflicts = useMemo(
    () => (start === null ? [] : panelConflicts({ scheduledAt, durationMinutes, panelIds, busy })),
    [start, scheduledAt, durationMinutes, panelIds, busy],
  );

  if (!enabled || start === null || panelIds.length === 0) return null;

  if (loading) {
    return (
      <p className={cn('flex items-center gap-1.5 text-[11px] text-slate-500', className)} aria-live="polite">
        <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" />
        Checking the panel’s calendars…
      </p>
    );
  }
  if (error) {
    return (
      <p className={cn('flex items-start gap-1.5 text-[11px] text-slate-500', className)} aria-live="polite">
        <AlertTriangle className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span className="min-w-0">Availability not checked: {error}</span>
      </p>
    );
  }
  if (!conflicts.length) {
    return (
      <p className={cn('flex items-center gap-1.5 text-[11px] font-medium text-emerald-700', className)} aria-live="polite">
        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        {panelIds.length === 1 ? 'Free then' : 'Everyone on the panel is free then'} — no other interview or Office Hub meeting.
      </p>
    );
  }

  const nameOf = (userId: string) => people.find(person => person.id === userId)?.name || 'Interviewer';
  return (
    <div className={cn('min-w-0 rounded-[10px] border border-amber-200 bg-amber-50 px-3 py-2 text-amber-900', className)} aria-live="polite">
      <p className="flex items-center gap-1.5 text-[11px] font-semibold">
        <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        {conflicts.length === 1 ? 'Already busy at that time' : `${conflicts.length} of the panel are already busy at that time`}
        <InfoTip label="About the availability check" className="text-amber-700">
          From other HR interviews and the Office Hub meetings they are invited to. Meeting titles are not shown. You can still
          schedule — move the time or change the panel if the clash is real.
        </InfoTip>
      </p>
      <ul className="mt-1 space-y-0.5 text-[11px]">
        {conflicts.map(conflict => (
          <li key={conflict.userId} className="min-w-0 break-words">
            <span className="font-semibold">{nameOf(conflict.userId)}</span>
            {' — '}
            {conflict.clashes.map(clash => describeClash(clash, date)).join('; ')}
          </li>
        ))}
      </ul>
    </div>
  );
}
