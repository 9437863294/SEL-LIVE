'use client';

import { useMemo, useState, type CSSProperties } from 'react';
import Link from 'next/link';
import {
  Archive,
  ArrowDownWideNarrow,
  ArrowUpRight,
  Briefcase,
  CalendarClock,
  Check,
  ChevronDown,
  ChevronUp,
  Download,
  Flag,
  FolderKanban,
  IndianRupee,
  LayoutGrid,
  List,
  ListChecks,
  Loader2,
  Lock,
  LogOut,
  Megaphone,
  MessageSquareText,
  PauseCircle,
  Phone,
  PhoneOff,
  Plus,
  RotateCcw,
  Search,
  ThumbsDown,
  UserCheck,
  UserPlus,
  UserX,
  Users,
  XCircle,
  type LucideIcon,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils';
import {
  HR_COLLECTIONS,
  INTERVIEW_PIPELINE_STAGES,
  PIPELINE_EXITS,
  PIPELINE_STAGES,
  RECRUITMENT_SOURCES,
  SCREENING_RESULTS,
  boardPipelineStages,
  evaluateStageMove,
  hrStatusLabel,
  isPipelineExit,
  type ApplicationStage,
  type Candidate,
  type CandidateApplication,
  type HrRequirement,
  type HrSettings,
  type PipelineStage,
  type RecruitmentSourceKind,
  type ScreeningResult,
} from '@/lib/hr-requirement';
import {
  HrControlError,
  createApplication,
  moveApplicationStage,
  recordScreening,
  type HrActor,
} from '@/lib/hr-requirement-service';
import { PIPELINE_ADD_CANDIDATE_FORM, PIPELINE_EXIT_FORM, PIPELINE_SCREENING_FORM } from '@/lib/hr-fields/pipeline';
import { exportRowsToExcel } from '@/lib/report-excel';
import { HrDataList, HrEmptyState, HrLoader, hrBadgeTone, type HrListColumn } from './hr-ui';
import { ctcFromInputText, ctcInputText, ctcPeriodWords } from '@/lib/hr-ctc';
import { useHrCtcBasis } from '@/lib/hr-ctc-basis-store';
import { HrAdornedInput } from './hr-form-kit';
import { HrControlledField, HrFieldLabel, useHrFormFields } from './hr-fields';
import {
  HR_DIALOG_FIELD,
  HR_DIALOG_PRIMARY,
  HrDialogAsideCard,
  HrDialogHint,
  HrDialogProfile,
  HrDialogSection,
  HrGlanceRow,
  HrThemedDialog,
  type HrDialogTone,
} from './hr-dialog-kit';
import { HrDeleteButton } from './hr-delete-button';
import { useHrCollection, useHrConfig, useHrPermissions } from './use-hr-config';
import { AiMatchChip, ResumeAnalysisButton, ResumeAnalysisDialog, useResumeAnalysis } from './resume-analysis';
import { ScreeningAnswersHint, screeningFormStart, useScreeningDialogs } from './screening-link';
import { HrHeroArt } from './hr-hero';
import { InfoTip } from '@/components/shared/info-tip';
import { StatusBadge } from '@/components/shared/status-badge';

/** How each way off the board reads in the stage menu and the exited list. */
const EXIT_ICONS: Partial<Record<string, LucideIcon>> = {
  REJECTED: XCircle,
  WITHDRAWN: LogOut,
  NO_RESPONSE: PhoneOff,
  ON_HOLD: PauseCircle,
  OFFER_REJECTED: ThumbsDown,
  NO_SHOW: UserX,
  TALENT_POOL: Archive,
};

/**
 * The recruitment pipeline of spec section 22.
 *
 * One implementation serves both the standalone board and the Candidates/Pipeline tabs of the
 * requirement workspace (section 16) — pass a `requirementId` to scope it. Building the workspace
 * its own board is how the two would end up disagreeing about which stage moves are legal.
 *
 * Cards move by drag on a desktop and by an explicit menu everywhere: HTML5 drag events never fire
 * on touch, so a drag-only board is a board a recruiter cannot use from a site visit. Both paths go
 * through `moveApplicationStage`, so the gates of control rule 63.5 hold either way.
 */

/** A stage's colours: the lane and strip background, the lane border, and the ink for text and dots. */
interface StageTone {
  tint: string;
  edge: string;
  ink: string;
}

// The stage palette of the user's "Recruitment Pipeline" design, which draws New to Selected.
const TONE_NEW: StageTone = { tint: '#f0edff', edge: '#ded5fa', ink: '#7150bc' };
const TONE_SCREENING: StageTone = { tint: '#eef1ff', edge: '#d9def7', ink: '#5969bd' };
const TONE_SHORTLISTED: StageTone = { tint: '#fff3df', edge: '#f3dfb5', ink: '#a86e20' };
const TONE_INTERVIEW_1: StageTone = { tint: '#eaf5ff', edge: '#cde5f8', ink: '#347bb3' };
const TONE_INTERVIEW_2: StageTone = { tint: '#e7f7fa', edge: '#c8e9ef', ink: '#23859a' };
const TONE_FINAL: StageTone = { tint: '#fcebf5', edge: '#f2d4e6', ink: '#aa5688' };
const TONE_SELECTED: StageTone = { tint: '#e5f7ee', edge: '#c5e8d5', ink: '#228263' };
/** The exits, in the design's rose. */
const TONE_EXIT: StageTone = { tint: '#fff2f5', edge: '#f6d6e0', ink: '#a83f62' };

/**
 * The stages after Selected borrow the entry nearest the tone they had before — compensation
 * approval amber, offered violet, offer accepted indigo, pre-joining teal, joined green — so no two
 * neighbouring lanes share a colour.
 */
const STAGE_TONE: Record<PipelineStage, StageTone> = {
  NEW: TONE_NEW,
  SCREENING: TONE_SCREENING,
  SHORTLISTED: TONE_SHORTLISTED,
  INTERVIEW_1: TONE_INTERVIEW_1,
  INTERVIEW_2: TONE_INTERVIEW_2,
  FINAL_INTERVIEW: TONE_FINAL,
  SELECTED: TONE_SELECTED,
  COMPENSATION_APPROVAL: TONE_SHORTLISTED,
  OFFERED: TONE_NEW,
  OFFER_ACCEPTED: TONE_SCREENING,
  PRE_JOINING: TONE_INTERVIEW_2,
  JOINED: TONE_SELECTED,
};

const toneOf = (stage: ApplicationStage): StageTone =>
  isPipelineExit(stage) ? TONE_EXIT : STAGE_TONE[stage as PipelineStage] ?? TONE_NEW;

const PURPLE = '#7348d2';

/** Every stage in board order, then the exits — the export's sort order. */
const STAGE_ORDER: ApplicationStage[] = [...PIPELINE_STAGES, ...PIPELINE_EXITS];

/** The journey strip scrolls the board to a lane by this id. */
const laneId = (stage: PipelineStage) => `sel-pipe-lane-${stage}`;

const initialsOf = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map(word => word[0]?.toUpperCase() || '')
    .join('') || '?';


type PipelineView = 'board' | 'list';

export default function PipelineBoard({
  requirementId,
  embedded = false,
}: {
  requirementId?: string;
  embedded?: boolean;
}) {
  const { toast } = useToast();
  const { actor, settings, loading: configLoading } = useHrConfig();
  const permissions = useHrPermissions();
  const { rows: applications, loading } = useHrCollection<CandidateApplication>(HR_COLLECTIONS.applications);
  const { rows: requirements } = useHrCollection<HrRequirement>(HR_COLLECTIONS.requirements);
  const { rows: candidates } = useHrCollection<Candidate>(HR_COLLECTIONS.candidates);
  // AI resume analysis (resume-analysis.tsx): one controller and one dialog for every card and row.
  const resumeAnalysis = useResumeAnalysis();
  const candidateById = useMemo(() => new Map(candidates.map(row => [row.id, row])), [candidates]);
  const [bestMatchFirst, setBestMatchFirst] = useState(false);

  const [selectedRequirement, setSelectedRequirement] = useState<string>(requirementId || 'all');
  const [search, setSearch] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [dragOverStage, setDragOverStage] = useState<PipelineStage | null>(null);
  const [view, setView] = useState<PipelineView>('board');
  const [exitsOpen, setExitsOpen] = useState(true);

  const [addOpen, setAddOpen] = useState(false);
  const [screeningFor, setScreeningFor] = useState<CandidateApplication | null>(null);
  const [exitFor, setExitFor] = useState<{ application: CandidateApplication; stage: ApplicationStage } | null>(null);
  // Screening without calling (screening-link.tsx): the card's menu and chip, and their dialogs once.
  const screeningLinks = useScreeningDialogs({ applications, candidates, requirements, settings, onRecordScreening: setScreeningFor });

  const scopedRequirementId = requirementId || (selectedRequirement === 'all' ? '' : selectedRequirement);

  const visible = useMemo(() => {
    const term = search.trim().toLowerCase();
    return applications
      .filter(application => (scopedRequirementId ? application.requirementId === scopedRequirementId : true))
      .filter(application =>
        term
          ? [application.candidateName, application.candidateMobile, application.requirementNumber, application.designation]
              .filter(Boolean)
              .join(' ')
              .toLowerCase()
              .includes(term)
          : true,
      );
  }, [applications, scopedRequirementId, search]);

  const byStage = useMemo(() => {
    const map = new Map<ApplicationStage, CandidateApplication[]>();
    [...PIPELINE_STAGES, ...PIPELINE_EXITS].forEach(stage => map.set(stage, []));
    for (const application of visible) {
      const bucket = map.get(application.stage);
      if (bucket) bucket.push(application);
      else map.set(application.stage, [application]);
    }
    // Best AI match first (resume-analysis.tsx): highest score at the top of each lane, unanalysed last.
    if (bestMatchFirst && resumeAnalysis.available) {
      const score = (row: CandidateApplication) => row.aiAnalysis?.score ?? -1;
      map.forEach(rows => rows.sort((a, b) => score(b) - score(a)));
    }
    return map;
  }, [visible, bestMatchFirst, resumeAnalysis.available]);

  const exitCounts = PIPELINE_EXITS.map(stage => ({ stage, count: byStage.get(stage)?.length || 0 })).filter(row => row.count > 0);

  const canMove = permissions.can('Move Stage', 'Pipeline');

  // Compensation approval off (HR Settings › Approvals): nobody is sent to that column, so it goes
  // — unless a candidate still sits there from before the switch.
  const compensationApprovalOn = settings.compensation.approvalEnabled !== false;
  const stages = boardPipelineStages({
    compensationApprovalEnabled: compensationApprovalOn,
    occupied: stage => (byStage.get(stage)?.length || 0) > 0,
  });

  const performMove = async (application: CandidateApplication, to: ApplicationStage, reason?: string, remarks?: string) => {
    if (!actor) return;
    setBusyId(application.id);
    try {
      await moveApplicationStage(application.id, to, actor, { reason, remarks });
      toast({ title: 'Stage updated', description: `${application.candidateName} moved to ${hrStatusLabel(to)}.` });
    } catch (error) {
      toast({
        title: 'Could not move the candidate',
        description: error instanceof HrControlError || error instanceof Error ? error.message : 'Something went wrong.',
        variant: 'destructive',
      });
    } finally {
      setBusyId(null);
    }
  };

  const requestMove = (application: CandidateApplication, to: ApplicationStage) => {
    if (!canMove) {
      toast({ title: 'Not permitted', description: 'You cannot move candidates between stages.', variant: 'destructive' });
      return;
    }
    // Screening and the exits both need something written down, so they open a dialog instead of
    // moving silently — an exit with no reason is a pipeline nobody can learn from (section 53).
    if (to === 'SCREENING' && application.stage === 'NEW') {
      setScreeningFor(application);
      return;
    }
    if (isPipelineExit(to)) {
      setExitFor({ application, stage: to });
      return;
    }
    const check = evaluateStageMove({ from: application.stage, to, compensationApprovalEnabled: compensationApprovalOn });
    if (!check.allowed) {
      toast({ title: 'Not allowed', description: check.reason, variant: 'destructive' });
      return;
    }
    void performMove(application, to);
  };

  if (loading || configLoading) return <HrLoader label="Loading pipeline…" />;

  const canAdd = permissions.can('Add Candidate', 'Pipeline');
  const countOf = (stage: ApplicationStage) => byStage.get(stage)?.length || 0;
  // What the board shows, lane by lane: the list view reads the same rows in the same order.
  const activeRows = stages.flatMap(stage => byStage.get(stage) || []);
  const exitTotal = exitCounts.reduce((sum, row) => sum + row.count, 0);
  const filtersOn = search.trim() !== '' || (!requirementId && selectedRequirement !== 'all');

  const stats = [
    { label: 'Active candidates', value: activeRows.length, icon: Users, tone: STAGE_TONE.NEW },
    {
      label: 'In interviews',
      value: INTERVIEW_PIPELINE_STAGES.reduce((sum, stage) => sum + countOf(stage), 0),
      icon: CalendarClock,
      tone: STAGE_TONE.INTERVIEW_1,
    },
    { label: 'Selected', value: countOf('SELECTED'), icon: UserCheck, tone: STAGE_TONE.SELECTED },
    { label: 'Offer rejected', value: countOf('OFFER_REJECTED'), icon: ThumbsDown, tone: STAGE_TONE.FINAL_INTERVIEW },
  ];

  const resetFilters = () => {
    setSearch('');
    setSelectedRequirement(requirementId || 'all');
  };

  const scrollToLane = (stage: PipelineStage) => {
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    document.getElementById(laneId(stage))?.scrollIntoView({ behavior: still ? 'auto' : 'smooth', inline: 'start', block: 'nearest' });
  };

  // From the list, a stage in the strip opens the board at that lane.
  const jumpToStage = (stage: PipelineStage) => {
    if (view === 'board') {
      scrollToLane(stage);
      return;
    }
    setView('board');
    window.requestAnimationFrame(() => scrollToLane(stage));
  };

  const exportPipeline = async () => {
    const rank = (stage: ApplicationStage) => {
      const index = STAGE_ORDER.indexOf(stage);
      return index === -1 ? STAGE_ORDER.length : index;
    };
    try {
      await exportRowsToExcel(
        'Recruitment Pipeline',
        [...visible]
          .sort((a, b) => rank(a.stage) - rank(b.stage))
          .map(row => ({
            'Application No': row.applicationNumber || '',
            Candidate: row.candidateName,
            Mobile: row.candidateMobile || '',
            Requirement: row.requirementNumber || '',
            Designation: row.designation || '',
            Stage: hrStatusLabel(row.stage),
            Source: row.source || '',
            Recruiter: row.recruiterName || '',
            'Interview Score': row.latestInterviewScore || '',
            Internal: row.isInternal ? 'Yes' : 'No',
            'Exit Reason': row.exitReason || '',
          })),
      );
    } catch (error) {
      toast({
        title: 'Could not export the pipeline',
        description: error instanceof Error ? error.message : 'Something went wrong.',
        variant: 'destructive',
      });
    }
  };

  const addButton = (
    <Button className="gap-2 rounded-[10px] bg-[#7348d2] font-semibold text-white hover:bg-[#6239c4]" onClick={() => setAddOpen(true)}>
      <Plus className="h-4 w-4" /> Add candidate
    </Button>
  );

  const exportButton = (
    <Button
      variant="outline"
      className="gap-2 rounded-[10px] border-[#e1e2ec] bg-white font-semibold text-[#45465e]"
      disabled={visible.length === 0}
      onClick={() => void exportPipeline()}
    >
      <Download className="h-4 w-4" /> Export pipeline
    </Button>
  );

  // Move stage (or Open, for someone who cannot move candidates), Analyse, Screening and remove. One
  // spec serves the board cards and the list rows; a card stretches the first button, as in the
  // design, and keeps its delete button in the card's top row (cardDelete) so the footer fits a lane.
  const cardDelete = (application: CandidateApplication) => (
    <HrDeleteButton kind="application" id={application.id} name={application.candidateName} className="-my-1 h-6 w-6 rounded-[7px]" />
  );
  const actionsFor = (application: CandidateApplication, stretch: boolean) => {
    if (busyId === application.id) {
      return (
        <span className={cn('flex h-8 items-center justify-center', stretch ? 'flex-1' : 'w-8')} role="status" aria-label="Moving the candidate">
          <Loader2 className="h-4 w-4 animate-spin" style={{ color: PURPLE }} />
        </span>
      );
    }
    const buttonClass = cn('h-8 gap-1 rounded-[9px] px-2.5 text-[11px] font-semibold text-[#45465e]', stretch && 'min-w-0 flex-1');
    return (
      <>
        {canMove ? (
          <StageMoveMenu application={application} stages={stages} compensationApprovalOn={compensationApprovalOn} onMove={requestMove}>
            <Button type="button" variant="outline" size="sm" className={cn(buttonClass, 'justify-between')}>
              Move stage <ChevronDown className="h-3.5 w-3.5" />
            </Button>
          </StageMoveMenu>
        ) : (
          <Button asChild variant="outline" size="sm" className={buttonClass}>
            <Link href={`/hr/candidates/${application.candidateId}`}>
              Open <ArrowUpRight className="h-3.5 w-3.5" />
            </Link>
          </Button>
        )}
        <ResumeAnalysisButton iconOnly application={application} candidate={candidateById.get(application.candidateId)} controller={resumeAnalysis} />
        {screeningLinks.menu(application)}
        {!stretch && <HrDeleteButton kind="application" id={application.id} name={application.candidateName} className="h-8 w-8 rounded-[9px]" />}
      </>
    );
  };

  const avatar = (application: CandidateApplication) => (
    <span
      className="grid h-[34px] w-[34px] shrink-0 place-items-center rounded-[10px] bg-[#eae2ff] text-xs font-bold text-[#6943b5]"
      aria-hidden="true"
    >
      {initialsOf(application.candidateName || '')}
    </span>
  );

  const nameLink = (application: CandidateApplication) => (
    <Link
      href={`/hr/candidates/${application.candidateId}`}
      className="block truncate text-[13px] font-bold text-[#242a42] hover:text-[#7348d2] hover:underline"
    >
      {application.candidateName}
    </Link>
  );

  const sourceTag = (application: CandidateApplication) =>
    application.source ? (
      <span className="inline-block whitespace-nowrap rounded-md bg-[#edf3ff] px-[7px] py-[3px] text-[11px] text-[#4365a3]">{application.source}</span>
    ) : (
      '—'
    );

  const stagePill = (stage: ApplicationStage) => {
    const tone = toneOf(stage);
    return (
      <span
        className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-[9px] py-[3px] text-[11px] font-semibold"
        style={{ background: tone.tint, color: tone.ink }}
      >
        <span className="h-1.5 w-1.5 rounded-full" style={{ background: tone.ink }} aria-hidden="true" />
        {hrStatusLabel(stage)}
      </span>
    );
  };

  const board = (
    <div
      className="grid auto-cols-[240px] grid-flow-col gap-[11px] overflow-x-auto overscroll-x-contain pb-[13px] sm:auto-cols-[minmax(228px,1fr)]"
      style={{ scrollbarColor: '#c3b6e8 #f4f2fa' }}
    >
      {stages.map(stage => {
        const rows = byStage.get(stage) || [];
        const tone = STAGE_TONE[stage];
        return (
          <div
            key={stage}
            id={laneId(stage)}
            onDragOver={event => {
              if (!canMove) return;
              event.preventDefault();
              setDragOverStage(stage);
            }}
            onDragLeave={() => setDragOverStage(current => (current === stage ? null : current))}
            onDrop={event => {
              event.preventDefault();
              setDragOverStage(null);
              const applicationId = event.dataTransfer.getData('text/plain');
              const application = visible.find(row => row.id === applicationId);
              if (application && application.stage !== stage) requestMove(application, stage);
            }}
            className="min-h-[280px] rounded-[14px] border p-2.5 transition-shadow duration-200 motion-reduce:transition-none sm:min-h-[330px]"
            style={{
              background: tone.tint,
              borderColor: tone.edge,
              boxShadow: dragOverStage === stage ? `inset 0 0 0 2px ${tone.ink}` : undefined,
            }}
          >
            <div className="mb-3 flex items-center gap-[7px] text-xs font-bold" style={{ color: tone.ink }}>
              <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: tone.ink }} aria-hidden="true" />
              <span className="min-w-0 truncate">{hrStatusLabel(stage)}</span>
              <span className="ml-auto min-w-[24px] shrink-0 rounded-[20px] bg-white px-1.5 py-0.5 text-center tabular-nums">{rows.length}</span>
            </div>

            <div className="space-y-2">
              {rows.map(application => {
                const subline = scopedRequirementId ? application.designation : application.requirementNumber;
                return (
                  <article
                    key={application.id}
                    draggable={canMove}
                    onDragStart={event => event.dataTransfer.setData('text/plain', application.id)}
                    onDragEnd={() => setDragOverStage(null)}
                    className={cn(
                      'rounded-xl border border-[#e6e5ef] bg-white p-3 shadow-[0_3px_8px_rgba(52,52,102,0.03)]',
                      canMove && 'cursor-grab active:cursor-grabbing',
                    )}
                  >
                    <div className="flex items-center gap-[9px]">
                      {avatar(application)}
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1">
                          <div className="min-w-0 flex-1">{nameLink(application)}</div>
                          {cardDelete(application)}
                        </div>
                        {subline && <span className="block truncate text-xs text-[#777d91]">{subline}</span>}
                      </div>
                    </div>

                    <div className="my-3 grid gap-1.5">
                      {application.candidateMobile && (
                        <span className="flex min-w-0 items-center gap-1.5 text-xs text-[#777d91]">
                          <Phone className="h-3 w-3 shrink-0" aria-hidden="true" />
                          <span className="truncate">{application.candidateMobile}</span>
                        </span>
                      )}
                      <div className="flex flex-wrap gap-1">
                        {application.source && sourceTag(application)}
                        {application.latestInterviewScore ? (
                          <span className="inline-block rounded-md bg-[#f4f2fa] px-[7px] py-[3px] text-[11px] tabular-nums text-[#5a4d8c]">
                            {application.latestInterviewScore}/5
                          </span>
                        ) : null}
                        {application.isInternal && (
                          <span className="inline-block rounded-md bg-[#e5f7ee] px-[7px] py-[3px] text-[11px] text-[#228263]">Internal</span>
                        )}
                        <AiMatchChip application={application} controller={resumeAnalysis} />
                        {screeningLinks.chip(application)}
                      </div>
                    </div>

                    <div className="flex items-center gap-[5px] border-t border-[#efedf5] pt-2.5">{actionsFor(application, true)}</div>
                  </article>
                );
              })}

              {rows.length === 0 && (
                <div className="rounded-[10px] border border-dashed px-[5px] py-6 text-center text-xs text-[#777d91]" style={{ borderColor: tone.edge }}>
                  <Plus className="mx-auto mb-1 h-5 w-5" style={{ color: tone.ink, opacity: 0.55 }} aria-hidden="true" />
                  No candidates{canMove ? ' · Move a candidate here' : ''}
                </div>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );

  const candidateColumn: HrListColumn<CandidateApplication> = {
    header: 'Candidate',
    mobile: 'title',
    cell: row => (
      <div className="flex min-w-0 items-center gap-[9px]">
        {avatar(row)}
        <div className="min-w-0">{nameLink(row)}</div>
      </div>
    ),
  };
  const requirementColumn: HrListColumn<CandidateApplication> = {
    header: 'Requirement',
    cell: row => (
      <div className="min-w-0">
        <span className="block truncate font-semibold">{row.requirementNumber || '—'}</span>
        <span className="block truncate text-[11.5px] text-[#777d91]">{row.designation || ''}</span>
      </div>
    ),
  };
  const listColumns: Array<HrListColumn<CandidateApplication>> = [
    candidateColumn,
    // Scoped to one requirement, every row would repeat it.
    ...(scopedRequirementId ? [] : [requirementColumn]),
    { header: 'Mobile', className: 'hidden md:table-cell', cell: row => row.candidateMobile || '—' },
    { header: 'Source', className: 'hidden lg:table-cell', cell: sourceTag },
    { header: 'Stage', mobile: 'aside', cell: row => stagePill(row.stage) },
    ...(resumeAnalysis.available
      ? [
          {
            header: 'AI match',
            className: 'hidden md:table-cell',
            // The chip alone: Analyse / View sits with the row's actions.
            cell: (row: CandidateApplication) =>
              row.aiAnalysis || row.aiAnalysisError ? <AiMatchChip application={row} controller={resumeAnalysis} /> : '—',
          },
        ]
      : []),
    {
      header: 'Actions',
      mobile: 'footer',
      cell: row => <div className="flex items-center gap-[5px]">{actionsFor(row, false)}</div>,
    },
  ];

  const list = (
    <div className="sm:overflow-hidden sm:rounded-[14px] sm:border sm:border-[#ececf3]">
      <HrDataList
        frameless
        rows={activeRows}
        columns={listColumns}
        empty={<p className="rounded-[10px] border border-dashed border-[#e0e2ed] px-4 py-8 text-center text-xs text-[#777d91]">No active candidates</p>}
      />
    </div>
  );

  return (
    <div className="keep-light">
      {!embedded && (
        <>

          {/* Banner */}
          <section
            className="relative isolate overflow-hidden rounded-[22px] px-[18px] pb-[50px] pt-5 sm:px-[30px] sm:pb-12 sm:pt-6"
            style={{ background: 'linear-gradient(105deg,#e8e1ff,#f5dce9 75%,#ffe4bd)' }}
          >
            <HrHeroArt />
            <div className="text-[11px] font-bold tracking-[1.5px] text-[#6c49b6]">PEOPLE &amp; CULTURE · TALENT ACQUISITION</div>
            <h1 className="my-[3px] text-[27px] font-bold tracking-[-1.2px] text-[#242a42] sm:text-[34px]">Recruitment Pipeline</h1>
            <p className="max-w-[70%] text-[#59536e] sm:max-w-none">Track every candidate, from first application to selection.</p>
            <div className="mt-[15px] flex flex-wrap gap-2">
              {canAdd && addButton}
              {exportButton}
            </div>
          </section>

          {/* Figures, overlapping the banner */}
          <section className="relative mx-2 -mt-[25px] mb-4 grid grid-cols-2 gap-2 sm:mx-5 sm:mb-[22px] sm:gap-3 lg:grid-cols-4">
            {stats.map(stat => (
              <article
                key={stat.label}
                className="flex min-w-0 items-center gap-2 rounded-2xl border border-[#e8e5f2] bg-white p-2.5 shadow-[0_5px_18px_rgba(56,52,91,0.035)] sm:gap-3 sm:p-[15px]"
              >
                <span
                  className="grid h-[34px] w-[34px] shrink-0 place-items-center rounded-[11px] sm:h-11 sm:w-11 sm:rounded-[13px]"
                  style={{ background: stat.tone.tint, color: stat.tone.ink }}
                >
                  <stat.icon className="h-4 w-4 sm:h-[22px] sm:w-[22px]" />
                </span>
                <div className="min-w-0">
                  <small className="block truncate text-xs text-[#72778b]">{stat.label}</small>
                  <strong className="block text-[21px] font-bold leading-tight tabular-nums sm:text-[25px]" style={{ color: stat.tone.ink }}>
                    {stat.value}
                  </strong>
                </div>
              </article>
            ))}
          </section>
        </>
      )}

      {/* Hiring workspace */}
      <section className="rounded-[19px] border border-[#e4e4ef] bg-white p-3 shadow-[0_3px_15px_rgba(52,52,102,0.025)] sm:p-[18px]">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2.5">
          <div className="min-w-0">
            <h2 className="text-lg font-bold text-[#242a42]">Hiring workspace</h2>
            <span className="text-xs text-[#777d91]">
              {activeRows.length} active candidate{activeRows.length === 1 ? '' : 's'} · {stages.length} visible hiring stage
              {stages.length === 1 ? '' : 's'}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {embedded && canAdd && addButton}
            {embedded && exportButton}
            <div className="flex gap-[3px] rounded-[11px] bg-[#f4f2fa] p-[3px]" role="group" aria-label="Show the pipeline as">
              {(['board', 'list'] as const).map(mode => (
                <button
                  key={mode}
                  type="button"
                  aria-pressed={view === mode}
                  onClick={() => setView(mode)}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-[9px] px-3 py-[7px] text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ac95ef]',
                    view === mode ? 'bg-white text-[#7046c7] shadow-[0_1px_5px_rgba(52,52,102,0.08)]' : 'text-[#45465e] hover:text-[#7046c7]',
                  )}
                >
                  {mode === 'board' ? <LayoutGrid className="h-3.5 w-3.5" /> : <List className="h-3.5 w-3.5" />}
                  {mode === 'board' ? 'Board' : 'List'}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="mb-4 flex flex-wrap items-center gap-2.5">
          <div className="relative w-full sm:w-auto sm:min-w-[180px] sm:flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#777d91]" />
            <Input
              type="search"
              value={search}
              onChange={event => setSearch(event.target.value)}
              placeholder="Search candidate, mobile or requirement…"
              aria-label="Search the pipeline"
              className="h-10 rounded-[10px] border-[#e0e2ed] bg-[#fafafd] pl-9 text-[#45465e]"
            />
          </div>
          {!requirementId && (
            <Select value={selectedRequirement} onValueChange={setSelectedRequirement}>
              <SelectTrigger
                aria-label="Requirement"
                className="h-10 min-w-0 flex-1 rounded-[10px] border-[#e0e2ed] bg-[#fafafd] text-left text-[#45465e] sm:w-[260px] sm:flex-none [&>span]:truncate"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="max-h-72">
                <SelectItem value="all">All requirements</SelectItem>
                {requirements.map(requirement => (
                  <SelectItem key={requirement.id} value={requirement.id}>
                    {requirement.requirementNumber} · {requirement.designation}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          {resumeAnalysis.available && (
            <Button
              type="button"
              variant="outline"
              aria-pressed={bestMatchFirst}
              title="Best AI match first"
              aria-label="Best AI match first"
              onClick={() => setBestMatchFirst(on => !on)}
              className={cn(
                'h-10 shrink-0 gap-1.5 rounded-[10px] border-[#e1e2ec] px-3 font-semibold text-[#45465e]',
                bestMatchFirst && 'border-[#b9a5ea] bg-[#f1ebff] text-[#6943b5]',
              )}
            >
              <ArrowDownWideNarrow className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Best match first</span>
            </Button>
          )}
          <Button
            type="button"
            variant="outline"
            className="h-10 shrink-0 gap-1.5 rounded-[10px] border-[#e1e2ec] font-semibold text-[#45465e]"
            disabled={!filtersOn}
            onClick={resetFilters}
          >
            <RotateCcw className="h-3.5 w-3.5" /> Reset filters
          </Button>
        </div>

        {visible.length === 0 ? (
          <HrEmptyState
            icon={FolderKanban}
            title="No candidates in this pipeline yet"
            description="Add a candidate from the database, or source one against this requirement."
            action={
              canAdd ? (
                <Button size="sm" className="gap-2 bg-[#7348d2] text-white hover:bg-[#6239c4]" onClick={() => setAddOpen(true)}>
                  <UserPlus className="h-4 w-4" /> Add Candidate
                </Button>
              ) : undefined
            }
          />
        ) : (
          <>
            {/* The journey: a count per stage; a click brings that lane into view. */}
            <nav className="mb-[18px] flex gap-[5px] overflow-x-auto pb-1" aria-label="Hiring stages">
              {stages.map(stage => {
                const tone = STAGE_TONE[stage];
                return (
                  <button
                    key={stage}
                    type="button"
                    onClick={() => jumpToStage(stage)}
                    title={`${hrStatusLabel(stage)}: show on the board`}
                    className="min-w-[95px] flex-1 rounded-[10px] px-1 py-2 text-center text-[11px] font-semibold hover:brightness-[.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ac95ef] focus-visible:ring-offset-2 sm:min-w-[84px]"
                    style={{ background: tone.tint, color: tone.ink }}
                  >
                    <b className="block text-[17px] leading-tight tabular-nums">{countOf(stage)}</b>
                    <span className="block truncate">{hrStatusLabel(stage)}</span>
                  </button>
                );
              })}
            </nav>

            {view === 'board' ? board : list}

            {view === 'board' && canMove && (
              <div className="mt-3.5 text-xs text-[#777d91]">Drag a candidate between stages, or use Move stage.</div>
            )}
          </>
        )}
      </section>

      {/* The side exits of section 22, summarised under the board rather than as seven more columns. */}
      {exitCounts.length > 0 && (
        <section className="mt-4 rounded-[19px] border border-[#e4e4ef] bg-white p-3 shadow-[0_3px_15px_rgba(52,52,102,0.025)] sm:p-[18px]">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="min-w-0">
              <h2 className="text-lg font-bold text-[#242a42]">Exited candidates</h2>
              <span className="text-xs text-[#777d91]">
                {exitTotal} closed recruitment journey{exitTotal === 1 ? '' : 's'}
              </span>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-9 gap-1.5 rounded-[10px] border-[#e1e2ec] font-semibold text-[#45465e]"
              aria-expanded={exitsOpen}
              aria-controls="sel-pipe-exits"
              onClick={() => setExitsOpen(open => !open)}
            >
              {exitsOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
              {exitsOpen ? 'Collapse' : 'Expand'}
            </Button>
          </div>
          <div id="sel-pipe-exits" className={cn('grid-cols-1 gap-x-2.5 sm:grid-cols-2 xl:grid-cols-3', exitsOpen ? 'grid' : 'hidden')}>
            {exitCounts.map(row => {
              const Icon = EXIT_ICONS[row.stage] ?? XCircle;
              return (
                <div
                  key={row.stage}
                  className="mt-2.5 flex min-w-0 items-center gap-2.5 rounded-[10px] p-3"
                  style={{ background: TONE_EXIT.tint, color: TONE_EXIT.ink }}
                >
                  <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span className="min-w-0 flex-1 truncate font-semibold">{hrStatusLabel(row.stage)}</span>
                  <span className="min-w-[24px] shrink-0 rounded-[20px] bg-white px-2 py-0.5 text-center text-xs font-bold tabular-nums">{row.count}</span>
                </div>
              );
            })}
          </div>
        </section>
      )}

      <AddCandidateDialog
        open={addOpen}
        onOpenChange={setAddOpen}
        requirementId={scopedRequirementId}
        requirements={requirements}
        candidates={candidates}
        existingApplications={applications}
        actor={actor}
        settings={settings}
      />

      <ScreeningDialog
        key={screeningFor?.id ?? 'none'}
        application={screeningFor}
        onClose={() => setScreeningFor(null)}
        candidate={candidates.find(row => row.id === screeningFor?.candidateId) || null}
        actor={actor}
        settings={settings}
      />

      <ExitDialog
        target={exitFor}
        settings={settings}
        onClose={() => setExitFor(null)}
        onConfirm={async (application, stage, reason, remarks) => {
          setExitFor(null);
          await performMove(application, stage, reason, remarks);
        }}
      />

      <ResumeAnalysisDialog controller={resumeAnalysis} applications={applications} candidates={candidates} />
      {screeningLinks.dialogs}
    </div>
  );
}

/* ------------------------------------------------------------------------------------------------
 * The Move to stage menu, shared by the board cards and the list rows
 * ---------------------------------------------------------------------------------------------- */

function StageMoveMenu({
  application,
  stages,
  compensationApprovalOn,
  onMove,
  children,
}: {
  application: CandidateApplication;
  stages: PipelineStage[];
  compensationApprovalOn: boolean;
  onMove: (application: CandidateApplication, to: ApplicationStage) => void;
  /** The trigger: one button, passed to the menu trigger as its child. */
  children: React.ReactNode;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{children}</DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64 p-1.5">
        <div className="px-2 pb-2 pt-1">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Move to stage</p>
          <p className="mt-0.5 truncate text-xs text-slate-700">
            {application.candidateName} is at <span className="font-semibold">{hrStatusLabel(application.stage)}</span>
          </p>
        </div>
        <div className="max-h-[45vh] overflow-y-auto">
          {stages.map((target, index) => {
            const current = target === application.stage;
            const check = current
              ? null
              : evaluateStageMove({ from: application.stage, to: target, compensationApprovalEnabled: compensationApprovalOn });
            const blocked = Boolean(check && !check.allowed);
            return (
              <DropdownMenuItem
                key={target}
                disabled={current || blocked}
                onClick={() => onMove(application, target)}
                className={cn('items-start gap-2.5 py-1.5 text-xs', current && 'data-[disabled]:opacity-100')}
              >
                <span
                  className={cn(
                    'mt-px flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold tabular-nums',
                    current ? 'bg-indigo-600 text-white' : blocked ? 'bg-slate-100 text-slate-400' : 'bg-indigo-50 text-indigo-700',
                  )}
                >
                  {current ? <Check className="h-3 w-3" /> : index + 1}
                </span>
                <span className="min-w-0 flex-1">
                  <span className={cn('block truncate', current && 'font-semibold text-indigo-700')}>{hrStatusLabel(target)}</span>
                  {blocked && check?.reason && <span className="block truncate text-[10px] text-muted-foreground">{check.reason}</span>}
                </span>
                {current ? (
                  <span className="mt-0.5 text-[10px] font-medium text-indigo-700">Now</span>
                ) : blocked ? (
                  <Lock className="mt-0.5 h-3 w-3 shrink-0 text-slate-400" />
                ) : null}
              </DropdownMenuItem>
            );
          })}
        </div>
        <DropdownMenuSeparator />
        <p className="px-2 pb-1 pt-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Take off the board</p>
        {PIPELINE_EXITS.map(target => {
          const Icon = EXIT_ICONS[target] ?? XCircle;
          const negative = target === 'REJECTED' || target === 'NO_SHOW' || target === 'OFFER_REJECTED';
          return (
            <DropdownMenuItem
              key={target}
              onClick={() => onMove(application, target)}
              className={cn('gap-2.5 py-1.5 text-xs', negative && 'text-rose-700 focus:text-rose-800')}
            >
              <Icon className="h-3.5 w-3.5 shrink-0" />
              {hrStatusLabel(target)}
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/* ------------------------------------------------------------------------------------------------
 * Add candidate to a requirement (spec section 21)
 * ---------------------------------------------------------------------------------------------- */

function AddCandidateDialog({
  open,
  onOpenChange,
  requirementId,
  requirements,
  candidates,
  existingApplications,
  actor,
  settings,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  requirementId: string;
  requirements: HrRequirement[];
  candidates: Candidate[];
  existingApplications: CandidateApplication[];
  actor: HrActor | null;
  settings: HrSettings;
}) {
  const { toast } = useToast();
  const fields = useHrFormFields(settings, PIPELINE_ADD_CANDIDATE_FORM);
  const [targetRequirement, setTargetRequirement] = useState(requirementId);
  const [candidateId, setCandidateId] = useState('');
  const [source, setSource] = useState<RecruitmentSourceKind | ''>('');
  const [search, setSearch] = useState('');
  const [saving, setSaving] = useState(false);

  const effectiveRequirement = requirementId || targetRequirement;
  const candidate = candidates.find(row => row.id === candidateId) || null;
  const chosenRequirement = requirements.find(row => row.id === effectiveRequirement) || null;
  const gap = fields.missing({ source });
  /** What still stands between the form and saving, in the order it is filled in; null when it can be saved. */
  const blocker = !effectiveRequirement
    ? 'Select a requirement.'
    : !candidateId
      ? 'Select a candidate.'
      : gap
        ? `${gap} is required.`
        : null;

  /** Candidates already in this requirement's live pipeline are hidden — control rule 63.8. */
  const available = useMemo(() => {
    const already = new Set(
      existingApplications
        .filter(application => application.requirementId === effectiveRequirement && PIPELINE_STAGES.includes(application.stage as never))
        .map(application => application.candidateId),
    );
    const term = search.trim().toLowerCase();
    return candidates
      .filter(row => !already.has(row.id) && !row.doNotHire)
      .filter(row =>
        term ? [row.name, row.mobile, row.email, row.currentCompany].filter(Boolean).join(' ').toLowerCase().includes(term) : true,
      )
      .slice(0, 50);
  }, [candidates, existingApplications, effectiveRequirement, search]);

  const submit = async () => {
    if (!actor) return;
    if (!effectiveRequirement) {
      toast({ title: 'Select a requirement', variant: 'destructive' });
      return;
    }
    if (!candidateId) {
      toast({ title: 'Select a candidate', variant: 'destructive' });
      return;
    }
    if (gap) {
      toast({ title: 'Fill in the form', description: `${gap} is required.`, variant: 'destructive' });
      return;
    }
    setSaving(true);
    try {
      await createApplication(
        { requirementId: effectiveRequirement, candidateId, source: (source || undefined) as RecruitmentSourceKind | undefined },
        actor,
      );
      toast({ title: 'Candidate added', description: `${candidate?.name} is now in the pipeline.` });
      setCandidateId('');
      setSource('');
      onOpenChange(false);
    } catch (error) {
      toast({
        title: 'Could not add the candidate',
        description: error instanceof HrControlError || error instanceof Error ? error.message : 'Something went wrong.',
        variant: 'destructive',
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <HrThemedDialog
      open={open}
      onOpenChange={onOpenChange}
      eyebrow="PEOPLE & CULTURE · RECRUITMENT"
      title="Add candidate to pipeline"
      subtitle="A candidate exists once in the master and applies to as many requirements as needed."
      size="md"
      preventClose={saving}
      message={blocker || `${candidate?.name || 'The candidate'} will be added to ${chosenRequirement?.requirementNumber || 'the requirement'}.`}
      messageTone={blocker ? 'warn' : 'muted'}
      actions={
        <>
          <Button type="button" variant="outline" disabled={saving} onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="button" onClick={submit} disabled={saving} className={cn('gap-2', HR_DIALOG_PRIMARY)}>
            {saving && <Loader2 className="h-4 w-4 animate-spin" />} Add to pipeline
          </Button>
        </>
      }
    >
      <HrDialogSection tone="blue" icon={Briefcase} title="Requirement" columns={1} hidden={Boolean(requirementId)}>
        <div className="min-w-0">
          <HrFieldLabel setting={fields.field('requirementId')} />
          <Select value={targetRequirement} onValueChange={setTargetRequirement}>
            <SelectTrigger className={cn(HR_DIALOG_FIELD, 'text-left [&>span]:truncate')}>
              <SelectValue placeholder="Select requirement" />
            </SelectTrigger>
            <SelectContent className="max-h-64">
              {requirements.map(requirement => (
                <SelectItem key={requirement.id} value={requirement.id}>
                  {requirement.requirementNumber} · {requirement.designation}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </HrDialogSection>

      <HrDialogSection tone="violet" icon={Users} title="Candidate">
        <div className="min-w-0">
          <Label className="text-xs">Search candidates</Label>
          <Input
            className={HR_DIALOG_FIELD}
            value={search}
            onChange={event => setSearch(event.target.value)}
            placeholder="Name, mobile, email, company"
          />
        </div>

        <div className="min-w-0">
          <HrFieldLabel setting={fields.field('candidateId')} />
          <Select value={candidateId} onValueChange={setCandidateId}>
            <SelectTrigger className={cn(HR_DIALOG_FIELD, 'text-left [&>span]:truncate')}>
              <SelectValue placeholder={available.length ? 'Select candidate' : 'No matching candidates'} />
            </SelectTrigger>
            <SelectContent className="max-h-64">
              {available.map(row => (
                <SelectItem key={row.id} value={row.id}>
                  {row.name} · {row.mobile || row.email} {row.currentDesignation ? `· ${row.currentDesignation}` : ''}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="mt-1 text-[11px] text-[#777c91]">
            Not in the list?{' '}
            <Link href="/hr/candidates" className="font-medium text-[#6843b7] underline">
              Add them to the candidate database
            </Link>{' '}
            first.
          </p>
        </div>
      </HrDialogSection>

      <HrDialogSection tone="mint" icon={Megaphone} title="Source" columns={1} hidden={!fields.shows('source')}>
        <HrControlledField setting={fields.field('source')}>
          <Select value={source || 'inherit'} onValueChange={value => setSource(value === 'inherit' ? '' : (value as RecruitmentSourceKind))}>
            <SelectTrigger className={cn(HR_DIALOG_FIELD, 'text-left [&>span]:truncate')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="inherit">Use the candidate&apos;s source{candidate ? ` (${candidate.source})` : ''}</SelectItem>
              {RECRUITMENT_SOURCES.map(value => (
                <SelectItem key={value} value={value}>{value}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </HrControlledField>
      </HrDialogSection>
    </HrThemedDialog>
  );
}

/* ------------------------------------------------------------------------------------------------
 * HR screening (spec section 23)
 * ---------------------------------------------------------------------------------------------- */

const SCREENING_CHECKS = ['qualificationMatch', 'experienceMatch', 'skillMatch', 'locationWilling', 'siteWilling'] as const;

function ScreeningDialog({
  application,
  candidate,
  onClose,
  actor,
  settings,
}: {
  application: CandidateApplication | null;
  candidate: Candidate | null;
  onClose: () => void;
  actor: HrActor | null;
  settings: HrSettings;
}) {
  const { toast } = useToast();
  const fields = useHrFormFields(settings, PIPELINE_SCREENING_FORM);
  const permissions = useHrPermissions();
  // CTC typed in the basis HR Settings › Compensation chose; recorded as the annual figure.
  const ctcBasis = useHrCtcBasis();
  const [saving, setSaving] = useState(false);
  // Starts from the candidate's screening answers when they sent some (fields HR has not typed yet).
  const [form, setForm] = useState(() => ({
    qualificationMatch: true,
    experienceMatch: true,
    skillMatch: true,
    currentCtc: '',
    expectedCtc: '',
    noticePeriodDays: '',
    locationWilling: true,
    siteWilling: true,
    reasonForChange: '',
    communicationAssessment: '',
    interviewAvailability: '',
    recruiterRecommendation: '',
    result: 'Shortlist' as ScreeningResult,
    ...screeningFormStart(application?.screeningAnswers, ctcBasis),
  }));

  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) => setForm(prev => ({ ...prev, [key]: value }));
  const shownChecks = SCREENING_CHECKS.filter(key => fields.shows(key));

  /** A figure left blank takes the candidate's recorded one when saved, so that counts as filled in. */
  const withFallback = (typed: string, recorded: number | undefined) => typed.trim() || (recorded ? String(recorded) : '');

  /** The first required field still empty, shown in the footer and checked again on save. */
  const gap = fields.missing({
    qualificationMatch: form.qualificationMatch,
    experienceMatch: form.experienceMatch,
    skillMatch: form.skillMatch,
    locationWilling: form.locationWilling,
    siteWilling: form.siteWilling,
    currentCtc: withFallback(form.currentCtc, candidate?.currentCtc),
    expectedCtc: withFallback(form.expectedCtc, candidate?.expectedCtc),
    noticePeriodDays: withFallback(form.noticePeriodDays, candidate?.noticePeriodDays),
    interviewAvailability: form.interviewAvailability,
    reasonForChange: form.reasonForChange,
    communicationAssessment: form.communicationAssessment,
    recruiterRecommendation: form.recruiterRecommendation,
  });
  const figureKeys = ['currentCtc', 'expectedCtc', 'noticePeriodDays'] as const;
  const showsFigures = figureKeys.some(key => fields.shows(key));
  const showsPay = showsFigures || fields.shows('interviewAvailability');
  const showsAssessment = (['reasonForChange', 'communicationAssessment', 'recruiterRecommendation'] as const).some(key => fields.shows(key));
  const resultLabel = fields.field('result').label;

  const submit = async () => {
    if (!actor || !application) return;
    if (gap) {
      toast({ title: 'Fill in the form', description: `${gap} is required.`, variant: 'destructive' });
      return;
    }
    setSaving(true);
    try {
      await recordScreening(
        application.id,
        {
          qualificationMatch: form.qualificationMatch,
          experienceMatch: form.experienceMatch,
          skillMatch: form.skillMatch,
          currentCtc: ctcFromInputText(form.currentCtc, ctcBasis) || candidate?.currentCtc || 0,
          expectedCtc: ctcFromInputText(form.expectedCtc, ctcBasis) || candidate?.expectedCtc || 0,
          noticePeriodDays: Number(form.noticePeriodDays) || candidate?.noticePeriodDays || 0,
          locationWilling: form.locationWilling,
          siteWilling: form.siteWilling,
          reasonForChange: form.reasonForChange,
          communicationAssessment: form.communicationAssessment,
          interviewAvailability: form.interviewAvailability,
          recruiterRecommendation: form.recruiterRecommendation,
          result: form.result,
        },
        actor,
      );
      toast({ title: 'Screening recorded', description: `${application.candidateName} — ${form.result}.` });
      onClose();
    } catch (error) {
      toast({
        title: 'Could not save the screening',
        description: error instanceof HrControlError || error instanceof Error ? error.message : 'Something went wrong.',
        variant: 'destructive',
      });
    } finally {
      setSaving(false);
    }
  };

  if (!application) return null;
  if (!permissions.can('Screen', 'Pipeline')) {
    return (
      <HrThemedDialog
        open
        onOpenChange={onClose}
        eyebrow="PEOPLE & CULTURE · RECRUITMENT"
        title="Screening"
        subtitle="You do not have permission to screen candidates."
        size="sm"
        actions={
          <Button type="button" variant="outline" onClick={onClose}>
            Close
          </Button>
        }
      >
        <HrDialogSection tone="rose" icon={Lock} title="Permission needed" columns={1}>
          <p className="text-sm text-[#59536e]">
            Screening {application.candidateName} needs the Screen permission on the Pipeline.
          </p>
        </HrDialogSection>
      </HrThemedDialog>
    );
  }

  const checksMet = shownChecks.filter(key => form[key]).length;

  return (
    <HrThemedDialog
      open
      onOpenChange={onClose}
      eyebrow="PEOPLE & CULTURE · RECRUITMENT"
      title={`Screen ${application.candidateName}`}
      subtitle={`${application.requirementNumber} · ${application.designation}`}
      size="lg"
      preventClose={saving}
      onSubmit={() => {
        if (saving) return;
        void submit();
      }}
      message={gap ? `${gap} is required.` : `Ready to save · ${resultLabel}: ${form.result}`}
      messageTone={gap ? 'warn' : 'muted'}
      actions={
        <>
          <Button type="button" variant="outline" disabled={saving} onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={saving} className={cn('gap-2', HR_DIALOG_PRIMARY)}>
            {saving && <Loader2 className="h-4 w-4 animate-spin" />} Save screening
          </Button>
        </>
      }
      aside={
        <>
          <HrDialogProfile name={application.candidateName} line={application.designation} placeholder="Candidate" />
          <HrDialogAsideCard title="At a glance">
            <HrGlanceRow label="Requirement" value={application.requirementNumber} />
            {shownChecks.length > 0 && <HrGlanceRow label="Checks met" value={`${checksMet} of ${shownChecks.length}`} />}
            <HrGlanceRow label={resultLabel} value={form.result} />
          </HrDialogAsideCard>
          {showsFigures && (
            <HrDialogHint title="Left a figure blank?">
              A blank CTC or notice period takes the figure already recorded on the candidate&apos;s profile when the
              screening is saved.
            </HrDialogHint>
          )}
          {application.screeningAnswers && <ScreeningAnswersHint submittedAt={application.screeningAnswers.submittedAt} />}
        </>
      }
    >
      <HrDialogSection tone="mint" icon={ListChecks} title="Fit checks" hidden={shownChecks.length === 0}>
        {shownChecks.map(key => {
          const setting = fields.field(key);
          return (
            <div key={key} className="flex min-w-0 items-center gap-1 rounded-[10px] border border-[#e4e4ed] bg-[#fafbfe] px-3 py-2">
              <label className="flex min-w-0 items-center gap-2">
                <Checkbox checked={form[key]} onCheckedChange={value => set(key, value === true)} />
                <span className="text-sm">{setting.label}</span>
              </label>
              {setting.help ? <InfoTip label={`About “${setting.label}”`}>{setting.help}</InfoTip> : null}
            </div>
          );
        })}
      </HrDialogSection>

      <HrDialogSection
        tone="amber"
        icon={showsFigures ? IndianRupee : CalendarClock}
        title={showsFigures ? 'Pay & availability' : 'Availability'}
        hidden={!showsPay}
      >
        <HrControlledField setting={fields.field('currentCtc')}>
          <HrAdornedInput
            prefix="₹"
            suffix={ctcPeriodWords(ctcBasis)}
            type="number"
            inputMode="decimal"
            className={HR_DIALOG_FIELD}
            value={form.currentCtc}
            onChange={event => set('currentCtc', event.target.value)}
            placeholder={ctcInputText(candidate?.currentCtc, ctcBasis)}
          />
        </HrControlledField>
        <HrControlledField setting={fields.field('expectedCtc')}>
          <HrAdornedInput
            prefix="₹"
            suffix={ctcPeriodWords(ctcBasis)}
            type="number"
            inputMode="decimal"
            className={HR_DIALOG_FIELD}
            value={form.expectedCtc}
            onChange={event => set('expectedCtc', event.target.value)}
            placeholder={ctcInputText(candidate?.expectedCtc, ctcBasis)}
          />
        </HrControlledField>
        <HrControlledField setting={fields.field('noticePeriodDays')}>
          <Input
            type="number"
            inputMode="decimal"
            className={HR_DIALOG_FIELD}
            value={form.noticePeriodDays}
            onChange={event => set('noticePeriodDays', event.target.value)}
            placeholder={candidate?.noticePeriodDays ? String(candidate.noticePeriodDays) : ''}
          />
        </HrControlledField>
        <HrControlledField setting={fields.field('interviewAvailability')}>
          <Input
            className={HR_DIALOG_FIELD}
            value={form.interviewAvailability}
            onChange={event => set('interviewAvailability', event.target.value)}
            placeholder="e.g. weekdays after 6pm"
          />
        </HrControlledField>
      </HrDialogSection>

      <HrDialogSection tone="blue" icon={MessageSquareText} title="Assessment" columns={1} hidden={!showsAssessment}>
        <HrControlledField setting={fields.field('reasonForChange')}>
          <Textarea rows={2} className={HR_DIALOG_FIELD} value={form.reasonForChange} onChange={event => set('reasonForChange', event.target.value)} />
        </HrControlledField>
        <HrControlledField setting={fields.field('communicationAssessment')}>
          <Input className={HR_DIALOG_FIELD} value={form.communicationAssessment} onChange={event => set('communicationAssessment', event.target.value)} />
        </HrControlledField>
        <HrControlledField setting={fields.field('recruiterRecommendation')}>
          <Textarea rows={2} className={HR_DIALOG_FIELD} value={form.recruiterRecommendation} onChange={event => set('recruiterRecommendation', event.target.value)} />
        </HrControlledField>
      </HrDialogSection>

      <HrDialogSection tone="violet" icon={Flag} title={resultLabel} columns={1}>
        <HrControlledField setting={fields.field('result')}>
          <Select value={form.result} onValueChange={value => set('result', value as ScreeningResult)}>
            <SelectTrigger className={cn(HR_DIALOG_FIELD, 'text-left [&>span]:truncate')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {SCREENING_RESULTS.map(value => (
                <SelectItem key={value} value={value}>{value}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </HrControlledField>
      </HrDialogSection>
    </HrThemedDialog>
  );
}

/* ------------------------------------------------------------------------------------------------
 * Pipeline exit (spec section 22)
 * ---------------------------------------------------------------------------------------------- */

function ExitDialog({
  target,
  settings,
  onClose,
  onConfirm,
}: {
  target: { application: CandidateApplication; stage: ApplicationStage } | null;
  settings: HrSettings;
  onClose: () => void;
  onConfirm: (application: CandidateApplication, stage: ApplicationStage, reason: string, remarks: string) => Promise<void>;
}) {
  const { toast } = useToast();
  const fields = useHrFormFields(settings, PIPELINE_EXIT_FORM);
  const [reason, setReason] = useState('');
  const [remarks, setRemarks] = useState('');
  const [saving, setSaving] = useState(false);

  if (!target) return null;

  const gap = fields.missing({ reason, remarks });
  const asksDetails = fields.shows('reason') || fields.shows('remarks');
  const toPool = target.stage === 'TALENT_POOL';
  const rejecting = target.stage === 'REJECTED';
  const negative = rejecting || target.stage === 'NO_SHOW' || target.stage === 'OFFER_REJECTED';
  const tone: HrDialogTone = negative ? 'rose' : toPool ? 'aqua' : 'amber';
  const ExitIcon = EXIT_ICONS[target.stage] ?? XCircle;

  const submit = async () => {
    if (gap) {
      toast({ title: 'Fill in the form', description: `${gap} is required.`, variant: 'destructive' });
      return;
    }
    setSaving(true);
    await onConfirm(target.application, target.stage, reason, remarks);
    setSaving(false);
    setReason('');
    setRemarks('');
  };

  return (
    <HrThemedDialog
      open
      onOpenChange={onClose}
      eyebrow="PEOPLE & CULTURE · RECRUITMENT"
      title={hrStatusLabel(target.stage)}
      subtitle={`${target.application.candidateName} will leave the pipeline for ${target.application.requirementNumber}.`}
      size="sm"
      preventClose={saving}
      onSubmit={() => {
        if (saving) return;
        void submit();
      }}
      message={gap ? `${gap} is required.` : undefined}
      messageTone="warn"
      actions={
        <>
          <Button type="button" variant="outline" disabled={saving} onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="submit"
            variant={rejecting ? 'destructive' : 'default'}
            disabled={saving}
            className={cn('gap-2', !rejecting && HR_DIALOG_PRIMARY)}
          >
            {saving && <Loader2 className="h-4 w-4 animate-spin" />} Confirm
          </Button>
        </>
      }
    >
      {(asksDetails || toPool) && (
        <HrDialogSection tone={tone} icon={ExitIcon} title={asksDetails ? 'Reason' : 'Talent pool'} columns={1}>
          <HrControlledField setting={fields.field('reason')}>
            <Input className={HR_DIALOG_FIELD} value={reason} onChange={event => setReason(event.target.value)} placeholder="e.g. Experience mismatch" />
          </HrControlledField>
          <HrControlledField setting={fields.field('remarks')}>
            <Textarea rows={3} className={HR_DIALOG_FIELD} value={remarks} onChange={event => setRemarks(event.target.value)} />
          </HrControlledField>
          {toPool && (
            <p className="text-xs text-[#777c91]">
              The candidate will also be added to the talent pool, so a future requirement for this
              designation surfaces them automatically.
            </p>
          )}
        </HrDialogSection>
      )}
    </HrThemedDialog>
  );
}

/** A compact stage badge, for the candidate detail and register screens. */
export function ApplicationStageBadge({ stage }: { stage: ApplicationStage }) {
  return (
    <StatusBadge status={stage} tone={hrBadgeTone(stage)}>
      {hrStatusLabel(stage)}
    </StatusBadge>
  );
}
