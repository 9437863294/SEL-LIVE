'use client';

import { useMemo, useState, type ReactNode } from 'react';
import { AlertTriangle, Ban } from 'lucide-react';
import { Checkbox } from '@/components/ui/checkbox';
import type { CandidateApplication, HrSettings } from '@/lib/hr-requirement';
import { roundPlanProgress, selectionGateVerdict, type SelectionGateVerdict } from '@/lib/hr-interview-planning';
import { RoundPlanStrip, useApplicationInterviews } from './interview-availability';

/**
 * The selection form's round-plan gate (HR Settings › AI & automation › round plan, "selection
 * before every round is done"): warn — say which planned rounds are not done and ask for a tick
 * before the proposal can be raised; stop — refuse; off — nothing. `createSelectionProposal` checks
 * the same rule, so it holds outside this form too.
 */
export interface SelectionRoundGate {
  verdict: SelectionGateVerdict;
  /** The proposal cannot be raised yet: rounds still loading, a stop, or a warning not ticked. */
  blocked: boolean;
  /** The footer's words while blocked; null otherwise. */
  blockedMessage: string | null;
  /** Ticked past a warning: passed to the service, which records it. */
  acknowledged: boolean;
  /** The notice for the top of the form; null when there is nothing to say. */
  notice: ReactNode;
}

const CLEAR: SelectionGateVerdict = { state: 'clear', pending: [], message: null };

export function useSelectionRoundGate(application: CandidateApplication | null, settings: HrSettings): SelectionRoundGate {
  const planning = settings.interviews.planning;
  const enabled = planning.roundPlanEnabled && planning.selectionGate !== 'off' && planning.roundPlan.length > 0 && Boolean(application);
  const applicationId = application?.id || '';
  const interviews = useApplicationInterviews(applicationId, enabled);
  const [ticked, setTicked] = useState<{ applicationId: string; on: boolean }>({ applicationId: '', on: false });

  const steps = useMemo(
    () => (enabled && interviews ? roundPlanProgress({ applicationId, interviews, roundPlan: planning.roundPlan }) : null),
    [enabled, interviews, applicationId, planning.roundPlan],
  );
  const verdict = steps ? selectionGateVerdict(planning, steps) : CLEAR;
  const loading = enabled && !steps;
  const acknowledged = verdict.state === 'warn' && ticked.applicationId === applicationId && ticked.on;

  const blockedMessage = loading
    ? 'Checking the planned interview rounds…'
    : verdict.state === 'stop'
      ? 'A planned interview round is not done yet.'
      : verdict.state === 'warn' && !acknowledged
        ? 'Tick the box about the interview rounds to continue.'
        : null;

  const notice =
    verdict.state === 'clear' ? null : (
      <div
        className={
          verdict.state === 'stop'
            ? 'rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-900'
            : 'rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900'
        }
      >
        <p className="flex items-start gap-1.5 font-semibold">
          {verdict.state === 'stop' ? (
            <Ban className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          ) : (
            <AlertTriangle className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          )}
          <span className="min-w-0">{verdict.message}</span>
        </p>
        <RoundPlanStrip steps={steps} className="mt-2" />
        {verdict.state === 'warn' && (
          <label className="mt-2 flex items-center gap-2 font-medium">
            <Checkbox
              checked={acknowledged}
              onCheckedChange={value => setTicked({ applicationId, on: value === true })}
              aria-label="Propose the selection with planned rounds not done"
            />
            <span>Propose the selection anyway</span>
          </label>
        )}
      </div>
    );

  return { verdict, blocked: Boolean(blockedMessage), blockedMessage, acknowledged, notice };
}
