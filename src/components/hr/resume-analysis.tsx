'use client';

import { useCallback, useMemo, useState, type ReactNode } from 'react';
import {
  AlertTriangle,
  FileText,
  Gauge,
  ListChecks,
  Loader2,
  MessageCircleQuestion,
  RefreshCw,
  Sparkles,
  ThumbsUp,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { useInsideLink } from '@/components/shared/data-list';
import { InfoTip } from '@/components/shared/info-tip';
import { useToast } from '@/hooks/use-toast';
import { hrApi, useHrAiStatus } from '@/lib/hr-api-client';
import type {
  ResumeAnalysis,
  ResumeCriterionVerdict,
  ResumeRecommendation,
} from '@/lib/hr-recruitment-automation';
import type { Candidate, CandidateApplication } from '@/lib/hr-requirement';
import {
  RESUME_VERDICT_LABELS,
  needsResumeAnalysis,
  resumeAnalysisOutdated,
  resumeCriterionLabel,
} from '@/lib/hr-resume-analysis';
import { cn } from '@/lib/utils';
import { HR_DIALOG_PRIMARY, HrDialogSection, HrDialogSections, HrThemedDialog } from './hr-dialog-kit';
import { openStoredResume } from './resume-file';
import { useHrPermissions } from './use-hr-config';

/**
 * Resume analysis on screen (HR Settings › AI & automation › Resume analysis): the match chip on a
 * pipeline card or list row, the Analyse / View button, the full analysis dialog, and "Analyse all
 * new resumes" for one requirement. The analysis itself runs on the server
 * (`POST /api/hr/ai/resume-analysis`) and arrives with the application documents the screens already
 * listen to, so nothing here reads Firestore.
 *
 * Everything is hidden unless the feature is on and the server has a Claude key (`useHrAiStatus`).
 * Running an analysis needs Pipeline › Screen; seeing one needs only the screen it sits on.
 *
 * A screen calls `useResumeAnalysis()` once, hands the controller to every chip and button, and
 * renders one `ResumeAnalysisDialog` — the chips sit in list cells that DataList renders twice, so
 * they hold no dialog or busy state of their own.
 */

type Tone = { tint: string; ink: string };

const GREEN: Tone = { tint: '#e5f7ee', ink: '#228263' };
const AMBER: Tone = { tint: '#fff3df', ink: '#a86e20' };
const ROSE: Tone = { tint: '#fff2f5', ink: '#a83f62' };
const SLATE: Tone = { tint: '#f1f2f6', ink: '#5d6178' };

const RECOMMENDATION_TONE: Record<ResumeRecommendation, Tone> = {
  Shortlist: GREEN,
  Consider: AMBER,
  'Not suitable': ROSE,
};

const VERDICT_TONE: Record<ResumeCriterionVerdict, Tone> = {
  meets: GREEN,
  partial: AMBER,
  missing: ROSE,
  unclear: SLATE,
};

const toneOf = (recommendation: ResumeRecommendation | undefined) => (recommendation && RECOMMENDATION_TONE[recommendation]) || SLATE;

const whenText = (iso: string | undefined) => {
  if (!iso) return '';
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
};

/* ------------------------------------------------------------------------------------------------
 * The controller: one per screen
 * ---------------------------------------------------------------------------------------------- */

export interface ResumeAnalysisController {
  /** The feature is on and the server can reach Claude. */
  available: boolean;
  /** `available`, and the user holds Pipeline › Screen. */
  canAnalyse: boolean;
  isBusy: (applicationId: string) => boolean;
  /** Runs the analysis; toasts the outcome; with `openAfter`, opens the dialog when it is done. */
  analyse: (applicationId: string, options?: { name?: string; openAfter?: boolean }) => Promise<void>;
  openId: string | null;
  open: (applicationId: string) => void;
  close: () => void;
}

export function useResumeAnalysis(): ResumeAnalysisController {
  const status = useHrAiStatus();
  const permissions = useHrPermissions();
  const { toast } = useToast();
  const [busyIds, setBusyIds] = useState<string[]>([]);
  const [openId, setOpenId] = useState<string | null>(null);

  const available = Boolean(status?.resumeAnalysis);
  const canAnalyse = available && permissions.can('Screen', 'Pipeline');

  const analyse = useCallback(
    async (applicationId: string, options: { name?: string; openAfter?: boolean } = {}) => {
      setBusyIds(current => (current.includes(applicationId) ? current : [...current, applicationId]));
      try {
        const { analysis } = await hrApi<{ analysis: ResumeAnalysis }>('/api/hr/ai/resume-analysis', {
          body: { applicationId },
          fallback: 'The resume could not be analysed.',
        });
        toast({
          title: 'Resume analysed',
          description: `${options.name ? `${options.name}: ` : ''}${analysis.score}/100 · ${analysis.recommendation}`,
        });
        if (options.openAfter) setOpenId(applicationId);
      } catch (error) {
        toast({
          title: 'Could not analyse the resume',
          description: error instanceof Error ? error.message : 'Something went wrong.',
          variant: 'destructive',
        });
      } finally {
        setBusyIds(current => current.filter(id => id !== applicationId));
      }
    },
    [toast],
  );

  return useMemo(
    () => ({
      available,
      canAnalyse,
      isBusy: (applicationId: string) => busyIds.includes(applicationId),
      analyse,
      openId,
      open: (applicationId: string) => setOpenId(applicationId),
      close: () => setOpenId(null),
    }),
    [available, canAnalyse, busyIds, analyse, openId],
  );
}

/* ------------------------------------------------------------------------------------------------
 * Chip, button, list cell
 * ---------------------------------------------------------------------------------------------- */

/**
 * "AI 72 · Shortlist", coloured by the recommendation, with the summary on hover; a click opens the
 * analysis. A failed analysis with nothing to show reads "AI: failed". Nothing when there is neither,
 * or the feature is off. Plain text inside a phone card that is itself a link.
 */
export function AiMatchChip({
  application,
  controller,
  className,
}: {
  application: Pick<CandidateApplication, 'id' | 'aiAnalysis' | 'aiAnalysisError'>;
  controller: ResumeAnalysisController;
  className?: string;
}) {
  const insideLink = useInsideLink();
  if (!controller.available) return null;
  const analysis = application.aiAnalysis;
  if (!analysis && !application.aiAnalysisError) return null;

  const tone = analysis ? toneOf(analysis.recommendation) : ROSE;
  const label = analysis ? `AI ${analysis.score} · ${analysis.recommendation}` : 'AI: failed';
  const tip = analysis ? analysis.summary || `Match score ${analysis.score} out of 100.` : application.aiAnalysisError;
  const chipClass = cn(
    'inline-flex max-w-full items-center gap-1 whitespace-nowrap rounded-md px-[7px] py-[3px] text-[11px] font-semibold tabular-nums',
    className,
  );
  const body = (
    <>
      <Sparkles className="h-3 w-3 shrink-0" aria-hidden="true" />
      <span className="truncate">{label}</span>
    </>
  );

  if (insideLink) {
    return (
      <span className={chipClass} style={{ background: tone.tint, color: tone.ink }}>
        {body}
      </span>
    );
  }
  return (
    <TooltipProvider delayDuration={250}>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            onClick={() => controller.open(application.id)}
            className={cn(chipClass, 'hover:brightness-[.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ac95ef]')}
            style={{ background: tone.tint, color: tone.ink }}
            aria-label={`${label}. Open the resume analysis`}
          >
            {body}
          </button>
        </TooltipTrigger>
        {tip && <TooltipContent className="max-w-[280px] text-xs leading-relaxed">{tip}</TooltipContent>}
      </Tooltip>
    </TooltipProvider>
  );
}

/**
 * "View analysis" when there is one; "Analyse resume" for a Pipeline › Screen holder when the
 * candidate has an uploaded resume; a spinner while it runs; else nothing. `iconOnly` for the tight
 * action row of a pipeline card.
 */
export function ResumeAnalysisButton({
  application,
  candidate,
  controller,
  iconOnly = false,
  className,
}: {
  application: Pick<CandidateApplication, 'id' | 'candidateName' | 'aiAnalysis'>;
  candidate: Pick<Candidate, 'resumeFileId'> | null | undefined;
  controller: ResumeAnalysisController;
  iconOnly?: boolean;
  className?: string;
}) {
  const insideLink = useInsideLink();
  if (!controller.available || insideLink) return null;
  const busy = controller.isBusy(application.id);
  const hasAnalysis = Boolean(application.aiAnalysis);
  const canRun = controller.canAnalyse && Boolean(candidate?.resumeFileId);
  if (!busy && !hasAnalysis && !canRun) return null;

  const label = busy ? 'Analysing the resume…' : hasAnalysis ? 'View resume analysis' : 'Analyse resume';
  const onClick = () => {
    if (busy) return;
    if (hasAnalysis) controller.open(application.id);
    else void controller.analyse(application.id, { name: application.candidateName, openAfter: true });
  };
  const icon = busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />;

  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      onClick={onClick}
      disabled={busy}
      title={label}
      aria-label={label}
      className={cn(
        'h-8 rounded-[9px] border-[#e1dcf3] text-[11px] font-semibold text-[#6943b5] hover:bg-[#f4f0ff]',
        iconOnly ? 'w-8 shrink-0 px-0' : 'gap-1 px-2.5',
        className,
      )}
    >
      {icon}
      {!iconOnly && (busy ? 'Analysing…' : hasAnalysis ? 'View analysis' : 'Analyse')}
    </Button>
  );
}

/** A list cell: the chip when there is an analysis, else the Analyse button, else a dash. */
export function ResumeAnalysisCell({
  application,
  candidate,
  controller,
}: {
  application: Pick<CandidateApplication, 'id' | 'candidateName' | 'aiAnalysis' | 'aiAnalysisError'>;
  candidate: Pick<Candidate, 'resumeFileId'> | null | undefined;
  controller: ResumeAnalysisController;
}) {
  if (application.aiAnalysis) return <AiMatchChip application={application} controller={controller} />;
  if (controller.isBusy(application.id) || (controller.canAnalyse && candidate?.resumeFileId)) {
    return <ResumeAnalysisButton application={application} candidate={candidate} controller={controller} />;
  }
  if (application.aiAnalysisError) return <AiMatchChip application={application} controller={controller} />;
  return <span className="text-[#9a9db0]">—</span>;
}

/* ------------------------------------------------------------------------------------------------
 * The dialog
 * ---------------------------------------------------------------------------------------------- */

function ScoreRing({ score, tone }: { score: number; tone: Tone }) {
  const radius = 30;
  const circumference = 2 * Math.PI * radius;
  const value = Math.min(100, Math.max(0, score));
  return (
    <svg viewBox="0 0 72 72" className="h-[84px] w-[84px] shrink-0" role="img" aria-label={`Match score ${value} out of 100`}>
      <circle cx="36" cy="36" r={radius} fill="none" stroke="#ece9f5" strokeWidth="7" />
      <circle
        cx="36"
        cy="36"
        r={radius}
        fill="none"
        stroke={tone.ink}
        strokeWidth="7"
        strokeLinecap="round"
        strokeDasharray={circumference}
        strokeDashoffset={circumference * (1 - value / 100)}
        transform="rotate(-90 36 36)"
      />
      <text x="36" y="35" textAnchor="middle" fontSize="19" fontWeight="700" fill="#25263e">
        {value}
      </text>
      <text x="36" y="49" textAnchor="middle" fontSize="8.5" fill="#777c91">
        of 100
      </text>
    </svg>
  );
}

function Pill({ tone, children }: { tone: Tone; children: ReactNode }) {
  return (
    <span className="inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-[3px] text-[11px] font-bold" style={{ background: tone.tint, color: tone.ink }}>
      {children}
    </span>
  );
}

function PointList({ items, empty }: { items: string[]; empty: string }) {
  if (!items.length) return <p className="text-xs text-[#777c91]">{empty}</p>;
  return (
    <ul className="list-disc space-y-1.5 pl-4 text-[13px] leading-relaxed text-[#3d3f56]">
      {items.map(item => (
        <li key={item}>{item}</li>
      ))}
    </ul>
  );
}

/**
 * The analysis of the application `controller.openId`: score and recommendation, the summary, the
 * requirement-by-requirement table with the resume's own words, strengths, gaps and the questions to
 * ask; Open resume and Analyse again in the footer. `applications` and `candidates` are the rows the
 * screen already holds, so a new analysis shows the moment it is saved.
 */
export function ResumeAnalysisDialog({
  controller,
  applications,
  candidates,
}: {
  controller: ResumeAnalysisController;
  applications: CandidateApplication[];
  candidates: Candidate[];
}) {
  const { toast } = useToast();
  const [opening, setOpening] = useState(false);
  const application = controller.openId ? applications.find(row => row.id === controller.openId) ?? null : null;
  const candidate = application ? candidates.find(row => row.id === application.candidateId) ?? null : null;
  const open = Boolean(controller.available && application);
  if (!open || !application) return null;

  const analysis = application.aiAnalysis ?? null;
  const busy = controller.isBusy(application.id);
  const tone = toneOf(analysis?.recommendation);
  const outdated = resumeAnalysisOutdated(analysis, candidate);
  const canRun = controller.canAnalyse && Boolean(candidate?.resumeFileId);
  const resumeFileId = candidate?.resumeFileId;

  const openResume = async () => {
    if (!candidate?.resumeFileId) return;
    setOpening(true);
    try {
      await openStoredResume({
        resumeFileId: candidate.resumeFileId,
        resumeFileName: candidate.resumeFileName,
        resumeContentType: candidate.resumeContentType,
      });
    } catch (error) {
      toast({
        title: 'Could not open the resume',
        description: error instanceof Error ? error.message : 'Something went wrong.',
        variant: 'destructive',
      });
    } finally {
      setOpening(false);
    }
  };

  const by = analysis ? (analysis.trigger === 'auto' ? 'automatically' : `by ${analysis.analysedByName || 'HR'}`) : '';
  const message = busy
    ? 'Claude is reading the resume…'
    : application.aiAnalysisError
      ? `Last attempt failed: ${application.aiAnalysisError}`
      : analysis
        ? `Analysed ${whenText(analysis.analysedAt)} ${by}`
        : 'Not analysed yet.';

  return (
    <HrThemedDialog
      open={open}
      onOpenChange={next => {
        if (!next) controller.close();
      }}
      eyebrow="AI RESUME ANALYSIS"
      title={application.candidateName || 'Candidate'}
      subtitle={[application.requirementNumber, application.designation].filter(Boolean).join(' · ') || undefined}
      size="lg"
      message={message}
      messageTone={busy ? 'muted' : application.aiAnalysisError ? 'error' : 'muted'}
      actions={
        <>
          {resumeFileId && (
            <Button type="button" variant="outline" className="gap-1.5 rounded-[10px]" onClick={() => void openResume()} disabled={opening}>
              {opening ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileText className="h-4 w-4" />} Open resume
            </Button>
          )}
          {canRun && (
            <Button
              type="button"
              className={cn('gap-1.5 rounded-[10px]', HR_DIALOG_PRIMARY)}
              disabled={busy}
              onClick={() => void controller.analyse(application.id, { name: application.candidateName })}
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : analysis ? <RefreshCw className="h-4 w-4" /> : <Sparkles className="h-4 w-4" />}
              {analysis ? 'Analyse again' : 'Analyse resume'}
            </Button>
          )}
          <Button type="button" variant="outline" className="rounded-[10px]" onClick={controller.close}>
            Close
          </Button>
        </>
      }
    >
      {!analysis ? (
        <section className="rounded-[15px] border border-[#e7e5ef] bg-white px-5 py-10 text-center">
          {busy ? (
            <Loader2 className="mx-auto h-7 w-7 animate-spin text-[#7348d2]" aria-hidden="true" />
          ) : (
            <Sparkles className="mx-auto h-7 w-7 text-[#b9a5ea]" aria-hidden="true" />
          )}
          <h3 className="mt-2 text-[15px] font-bold text-[#25263e]">{busy ? 'Analysing the resume' : 'No analysis yet'}</h3>
          {!busy && (
            <p className="mx-auto mt-1 max-w-[460px] text-xs text-[#777c91]">
              {!resumeFileId
                ? 'Only an uploaded resume can be analysed. Upload the resume file on the candidate’s profile first.'
                : canRun
                  ? 'Analyse the resume to compare it with this requirement.'
                  : 'Someone with Pipeline › Screen can analyse this resume.'}
            </p>
          )}
        </section>
      ) : (
        <HrDialogSections columns={2}>
          <HrDialogSection
            tone="violet"
            icon={Gauge}
            title="Match"
            wide
            columns={1}
            tip={
              <>
                Claude compared the resume with the requirement and its job description. The recommendation follows the score and the
                shortlist score in HR Settings › AI & automation; it is advice only and moves nothing in the pipeline.
              </>
            }
          >
            <div className="flex min-w-0 flex-col gap-4 sm:flex-row sm:items-center">
              <ScoreRing score={analysis.score} tone={tone} />
              <div className="min-w-0 flex-1 space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Pill tone={tone}>{analysis.recommendation}</Pill>
                  {outdated && <Pill tone={AMBER}>Resume replaced since</Pill>}
                </div>
                {analysis.summary && <p className="text-[13px] leading-relaxed text-[#3d3f56]">{analysis.summary}</p>}
                {outdated && (
                  <p className="text-xs font-medium text-[#98641e]">
                    The candidate has a newer resume than the one analysed.{canRun ? ' Analyse again to compare the new one.' : ''}
                  </p>
                )}
              </div>
            </div>
          </HrDialogSection>

          <HrDialogSection tone="blue" icon={ListChecks} title="Requirement by requirement" wide columns={1}>
            <div className="min-w-0 overflow-x-auto">
              <table className="w-full min-w-[820px] border-collapse text-left text-[12.5px]">
                <thead>
                  <tr className="border-b border-[#eceaf3] text-[11px] font-semibold uppercase tracking-wide text-[#777c91]">
                    <th scope="col" className="w-[150px] py-2 pr-3 font-semibold">Criterion</th>
                    <th scope="col" className="w-[190px] py-2 pr-3 font-semibold">The requirement asks</th>
                    <th scope="col" className="py-2 pr-3 font-semibold">The resume shows</th>
                    <th scope="col" className="w-[105px] py-2 pr-3 font-semibold">Verdict</th>
                    <th scope="col" className="w-[250px] py-2 font-semibold">Evidence from the resume</th>
                  </tr>
                </thead>
                <tbody>
                  {analysis.criteria.map(row => (
                    <tr key={row.key} className="border-b border-[#f1eff6] align-top last:border-0">
                      <th scope="row" className="py-2.5 pr-3 font-semibold text-[#25263e]">{resumeCriterionLabel(row.key)}</th>
                      <td className="py-2.5 pr-3 text-[#3d3f56]">{row.required || '—'}</td>
                      <td className="py-2.5 pr-3 text-[#3d3f56]">{row.found || '—'}</td>
                      <td className="py-2.5 pr-3">
                        <Pill tone={VERDICT_TONE[row.verdict] ?? SLATE}>{RESUME_VERDICT_LABELS[row.verdict] ?? row.verdict}</Pill>
                      </td>
                      <td className="py-2.5">
                        {row.evidence.length ? (
                          <ul className="space-y-1.5">
                            {row.evidence.map(quote => (
                              <li key={quote} className="border-l-2 border-[#d9cff5] pl-2 italic text-[#4b4d63]">
                                “{quote}”
                              </li>
                            ))}
                          </ul>
                        ) : (
                          <span className="text-[#9a9db0]">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </HrDialogSection>

          <HrDialogSection tone="mint" icon={ThumbsUp} title="Strengths" columns={1}>
            <PointList items={analysis.strengths} empty="No clear strengths against this requirement." />
          </HrDialogSection>

          <HrDialogSection tone="rose" icon={AlertTriangle} title="Missing qualifications and skill gaps" columns={1}>
            <PointList items={analysis.gaps} empty="No gaps found against this requirement." />
          </HrDialogSection>

          <HrDialogSection tone="amber" icon={MessageCircleQuestion} title="Questions to ask at screening or interview" wide columns={1}>
            <PointList items={analysis.questionsToAsk} empty="Nothing to clear up." />
          </HrDialogSection>
        </HrDialogSections>
      )}
    </HrThemedDialog>
  );
}

/* ------------------------------------------------------------------------------------------------
 * Analyse all new resumes (one requirement)
 * ---------------------------------------------------------------------------------------------- */

interface PendingResult {
  analysed: number;
  failed: number;
  remaining: number;
  firstError?: string;
}

/**
 * Analyses the requirement's applications that have an uploaded resume and no analysis of it, on the
 * server, one after another; the toast says how many were analysed, failed and are still waiting
 * (the server stops after a few minutes — press again for the rest). Only for Pipeline › Screen
 * holders with the feature on; disabled when nothing is waiting.
 */
export function AnalysePendingResumesButton({
  requirementId,
  applications,
  candidates,
  className,
}: {
  requirementId: string;
  applications: CandidateApplication[];
  candidates: Candidate[];
  className?: string;
}) {
  const status = useHrAiStatus();
  const permissions = useHrPermissions();
  const { toast } = useToast();
  const [running, setRunning] = useState(false);

  const waiting = useMemo(() => {
    const byId = new Map(candidates.map(row => [row.id, row]));
    return applications.filter(row => row.requirementId === requirementId && needsResumeAnalysis(row, byId.get(row.candidateId))).length;
  }, [applications, candidates, requirementId]);

  if (!status?.resumeAnalysis || !permissions.can('Screen', 'Pipeline')) return null;

  const run = async () => {
    setRunning(true);
    try {
      const result = await hrApi<PendingResult>('/api/hr/ai/resume-analysis', {
        body: { requirementId, mode: 'pending' },
        fallback: 'The resumes could not be analysed.',
      });
      if (result.analysed + result.failed === 0 && result.remaining === 0) {
        toast({ title: 'No new resumes to analyse', description: 'Every uploaded resume here has been analysed.' });
        return;
      }
      const parts = [`${result.analysed} analysed`];
      if (result.failed) parts.push(`${result.failed} could not be analysed`);
      if (result.remaining) parts.push(`${result.remaining} still waiting — press again to continue`);
      toast({
        title: result.failed && !result.analysed ? 'Resumes not analysed' : 'Resumes analysed',
        description: `${parts.join(' · ')}.${result.firstError ? ` ${result.firstError}` : ''}`,
        variant: result.failed && !result.analysed ? 'destructive' : undefined,
      });
    } catch (error) {
      toast({
        title: 'Could not analyse the resumes',
        description: error instanceof Error ? error.message : 'Something went wrong.',
        variant: 'destructive',
      });
    } finally {
      setRunning(false);
    }
  };

  return (
    <span className={cn('inline-flex items-center gap-1', className)}>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="gap-1.5"
        disabled={running || waiting === 0}
        onClick={() => void run()}
      >
        {running ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
        {running ? 'Analysing resumes…' : `Analyse all new resumes${waiting ? ` (${waiting})` : ''}`}
      </Button>
      <InfoTip label="About Analyse all new resumes">
        Claude reads every uploaded resume here that has not been analysed (or was replaced since) against this requirement, one
        after another. It can take a few minutes; a long list stops part way — press again for the rest. Resumes kept only as a
        link cannot be read.
      </InfoTip>
    </span>
  );
}
