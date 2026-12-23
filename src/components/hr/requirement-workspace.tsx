'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Activity,
  AlertTriangle,
  BadgeCheck,
  Ban,
  CalendarCheck,
  CheckCircle2,
  CircleDollarSign,
  ClipboardCheck,
  Clock,
  FileSignature,
  FileText,
  FolderKanban,
  Hourglass,
  Loader2,
  Lock,
  MessageSquare,
  Pause,
  Pencil,
  Play,
  Plus,
  Send,
  Sparkles,
  Target,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/hooks/use-toast';
import {
  HR_APPROVAL_STAGE_LABELS,
  HR_COLLECTIONS,
  RECRUITMENT_COST_HEADS,
  REQUIREMENT_HOLD_REASONS,
  dayDifference,
  evaluateRequirementClosure,
  evaluateRequirementSla,
  hrCurrency,
  hrStatusLabel,
  isRecruitingStatus,
  isTerminalRequirementStatus,
  matchTalentPool,
  summarizeRecruitmentCost,
  summarizeRequirementFill,
  type Candidate,
  type CandidateApplication,
  type HrActivity,
  type HrOffer,
  type HrRequirement,
  type HrRequirementApproval,
  type JoiningRecord,
  type RecruitmentCost,
  type RecruitmentCostHead,
  type RequirementHoldReason,
  type TalentPoolEntry,
} from '@/lib/hr-requirement';
import {
  HrControlError,
  assignRecruiter,
  cancelRequirement,
  closeRequirement,
  createApplication,
  holdRequirement,
  logHrActivity,
  recordRecruitmentCost,
  resumeRequirement,
  submitRequirement,
  updateRequirement,
} from '@/lib/hr-requirement-service';
import {
  ASSIGN_RECRUITER_FORM,
  JOB_DESCRIPTION_FORM,
  RECRUITMENT_COST_FORM,
  REQUIREMENT_CANCEL_FORM,
  REQUIREMENT_CLOSE_FORM,
  REQUIREMENT_HOLD_FORM,
} from '@/lib/hr-fields/requirement-actions';
import { ctcLabelInBasis, ctcRangeText } from '@/lib/hr-ctc';
import { useHrCtcBasis } from '@/lib/hr-ctc-basis-store';
import { HrControlledField, useHrFormFields } from './hr-fields';
import { HrDeleteButton } from './hr-delete-button';
import { HR_DIALOG_FIELD, HR_DIALOG_PRIMARY, HrDialogSection, HrThemedDialog } from './hr-dialog-kit';
import { HR_PURPLE, HrHeroBanner } from './hr-hero';
import {
  HrCellLink,
  HrAlertNotice,
  HrDataList,
  HrEmptyState,
  HrField,
  HrFillBar,
  HrKpiCard,
  HrLoader,
  HrSection,
  Money,
  SensitiveCtc,
  SensitiveMoney,
  hrBadgeTone,
  hrPriorityBadgeTone,
  hrSlaLabel,
} from './hr-ui';
import { StatusBadge } from '@/components/shared/status-badge';
import { TableCard } from '@/components/shared/table-card';
import InterviewPanel, { ReasonDialog } from './interview-panel';
import JoiningPanel from './joining-panel';
import OfferPanel from './offer-panel';
import PipelineBoard from './pipeline-board';
import SelectionPanel from './selection-panel';
import { useHrCollection, useHrConfig, useHrPermissions } from './use-hr-config';

/**
 * The Requirement Workspace of spec section 16 — the control centre for one requirement.
 *
 * Every tab here reuses the standalone screen for the same thing, scoped by `requirementId`, rather
 * than reimplementing it: the Pipeline tab *is* the pipeline board, the Offers tab *is* the offer
 * panel. That is the only way the gates on stage moves and offer release can be guaranteed to behave
 * identically whether a recruiter works from the workspace or from the module's own screens.
 *
 * The header is deliberately dense. A recruiter opening a requisition needs to know, without
 * scrolling, how many seats remain, how old it is against its SLA, and who owns it — which is the
 * information the spec puts in its own header sketch.
 */

export default function RequirementWorkspace({ requirementId }: { requirementId: string }) {
  const { toast } = useToast();
  const router = useRouter();
  const { settings, users, actor, departments, projects, loading: configLoading } = useHrConfig();
  const permissions = useHrPermissions();
  const ctcBasis = useHrCtcBasis();

  const { rows: requirements, loading } = useHrCollection<HrRequirement>(HR_COLLECTIONS.requirements);
  const { rows: applications } = useHrCollection<CandidateApplication>(HR_COLLECTIONS.applications);
  const { rows: offers } = useHrCollection<HrOffer>(HR_COLLECTIONS.offers);
  const { rows: joinings } = useHrCollection<JoiningRecord>(HR_COLLECTIONS.joiningRecords);
  const { rows: approvals } = useHrCollection<HrRequirementApproval>(HR_COLLECTIONS.requirementApprovals);
  const { rows: activities } = useHrCollection<HrActivity>(HR_COLLECTIONS.activities);
  const { rows: costs } = useHrCollection<RecruitmentCost>(HR_COLLECTIONS.costs);
  const { rows: talentPool } = useHrCollection<TalentPoolEntry>(HR_COLLECTIONS.talentPool);
  const { rows: candidates } = useHrCollection<Candidate>(HR_COLLECTIONS.candidates);

  const [assignOpen, setAssignOpen] = useState(false);
  const [holdOpen, setHoldOpen] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [closeOpen, setCloseOpen] = useState(false);
  const [costOpen, setCostOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [comment, setComment] = useState('');

  const requirement = requirements.find(row => row.id === requirementId) || null;

  /**
   * The notes editor holds a draft only once the user has typed something; until then it shows what
   * is saved. Derived rather than synced from an effect — copying the saved value into state on every
   * snapshot would either fight the user's typing or need an effect that sets state during render.
   */
  const [notesDraft, setNotesDraft] = useState<string | null>(null);
  const notes = notesDraft ?? requirement?.notes ?? '';
  const setNotes = (value: string) => setNotesDraft(value);

  const scoped = useMemo(
    () => ({
      applications: applications.filter(row => row.requirementId === requirementId),
      offers: offers.filter(row => row.requirementId === requirementId),
      joinings: joinings.filter(row => row.requirementId === requirementId),
      approvals: approvals
        .filter(row => row.requirementId === requirementId)
        .sort((a, b) => (a.actedAt?.toMillis?.() || 0) - (b.actedAt?.toMillis?.() || 0)),
      activities: activities
        .filter(row => row.requirementId === requirementId)
        .sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0)),
      costs: costs.filter(row => row.requirementId === requirementId),
    }),
    [applications, offers, joinings, approvals, activities, costs, requirementId],
  );

  const fill = useMemo(
    () =>
      requirement
        ? summarizeRequirementFill({
            requestedQuantity: requirement.requestedQuantity,
            joinedCount: scoped.joinings.filter(row => row.status === 'JOINED').length,
            offerAcceptedCount: scoped.offers.filter(row => row.status === 'ACCEPTED').length,
            offeredCount: scoped.offers.filter(row => ['SENT', 'VIEWED'].includes(row.status)).length,
            inPipelineCount: requirement.applicationCount,
            cancelledPositions: requirement.cancelledPositions,
          })
        : null,
    [requirement, scoped],
  );

  const sla = useMemo(
    () =>
      requirement
        ? evaluateRequirementSla({
            startedAt: requirement.slaStartedAt?.toDate?.() || null,
            targetDays: requirement.slaTargetDays || settings.sla.targets[requirement.priority] || settings.sla.targets.Normal,
            heldDays: requirement.slaHeldDays,
            pauseOnHold: settings.sla.pauseOnHold,
          })
        : null,
    [requirement, settings],
  );

  const costSummary = useMemo(
    () => summarizeRecruitmentCost(scoped.costs, fill?.joined || 0),
    [scoped.costs, fill],
  );

  /** Talent-pool suggestions (spec section 48). */
  const suggestions = useMemo(() => {
    if (!requirement) return [];
    const alreadyApplied = new Set(scoped.applications.map(row => row.candidateId));
    const pool = talentPool
      .filter(entry => entry.active !== false && !alreadyApplied.has(entry.candidateId))
      .map(entry => ({
        ...entry,
        designation: entry.designation,
        skills: entry.skills,
        totalExperienceYears: entry.totalExperienceYears,
        locationId: entry.locationId,
        location: entry.location,
      }));
    return matchTalentPool(
      {
        designation: requirement.designation,
        mandatorySkills: requirement.skills?.mandatorySkills?.length ? requirement.skills.mandatorySkills : requirement.skills?.primarySkills,
        preferredSkills: requirement.skills?.preferredSkills,
        minExperienceYears: requirement.minExperienceYears,
        maxExperienceYears: requirement.maxExperienceYears,
        locationId: requirement.locationId,
        location: requirement.location,
      },
      pool,
      { limit: 8 },
    );
  }, [requirement, talentPool, scoped.applications]);

  const closure = useMemo(
    () =>
      requirement
        ? evaluateRequirementClosure({
            status: requirement.status,
            requestedQuantity: requirement.requestedQuantity,
            joinedCount: scoped.joinings.filter(row => row.status === 'JOINED').length,
            liveOfferCount: scoped.offers.filter(row => ['SENT', 'VIEWED'].includes(row.status)).length,
            upcomingJoiningCount: scoped.joinings.filter(row =>
              ['CONFIRMED', 'CONFIRMATION_PENDING', 'DOCUMENTS_PENDING'].includes(row.status),
            ).length,
            activeCandidateCount: scoped.applications.filter(row =>
              !['JOINED', 'REJECTED', 'WITHDRAWN', 'NO_RESPONSE', 'OFFER_REJECTED', 'NO_SHOW', 'TALENT_POOL'].includes(row.stage),
            ).length,
          })
        : null,
    [requirement, scoped],
  );

  if (loading || configLoading) return <HrLoader label="Loading requirement…" />;

  if (!requirement || !fill || !sla || !closure) {
    return (
      <HrEmptyState
        icon={AlertTriangle}
        title="Requirement not found"
        description="It may have been deleted, or belong to another organisation."
        action={
          <Button asChild size="sm" variant="outline">
            <Link href="/hr/requirements">Back to the register</Link>
          </Button>
        }
      />
    );
  }

  const ageDays = requirement.createdAt?.toDate?.()
    ? Math.max(0, dayDifference(requirement.createdAt.toDate(), new Date()))
    : 0;

  const run = async <T,>(
    work: () => Promise<T>,
    success: string | ((result: T) => { title: string; description?: string }),
  ) => {
    setBusy(true);
    try {
      const result = await work();
      toast(typeof success === 'string' ? { title: success } : success(result));
    } catch (error) {
      toast({
        title: 'Action failed',
        description: error instanceof HrControlError || error instanceof Error ? error.message : 'Something went wrong.',
        variant: 'destructive',
      });
    } finally {
      setBusy(false);
    }
  };

  const addFromTalentPool = async (candidateId: string, candidateName: string) => {
    if (!actor) return;
    await run(
      () => createApplication({ requirementId, candidateId, source: 'Talent Pool' }, actor),
      `${candidateName} added to the pipeline`,
    );
  };

  const saveNotes = async () => {
    if (!actor) return;
    await run(() => updateRequirement(requirementId, { notes } as never, actor), 'Notes saved');
  };

  const postComment = async () => {
    if (!actor || !comment.trim()) return;
    await run(
      () =>
        logHrActivity({
          actor,
          entityType: 'requirement',
          entityId: requirementId,
          requirementId,
          action: 'Comment',
          summary: comment.trim(),
        }),
      'Comment posted',
    );
    setComment('');
  };

  const canAct = !isTerminalRequirementStatus(requirement.status);

  return (
    <div>
      {/* ── Header (spec section 16) ── */}
      <HrHeroBanner
        eyebrow="PEOPLE & CULTURE · REQUIREMENT WORKSPACE"
        title={requirement.requirementNumber}
        subtitle={
          <span className="font-medium">
            {requirement.requestedQuantity} × {requirement.designation}
            {requirement.grade ? ` · ${requirement.grade}` : ''}
          </span>
        }
        back={{ href: '/hr/requirements', label: 'Back to the register' }}
        /* Fill counters — the spec's own header figures. */
        stats={[
          { label: 'Required', value: fill.effectiveRequired, icon: Users, tone: 'blue' },
          { label: 'Joined', value: fill.joined, icon: UserCheck, tone: 'green' },
          { label: 'Offer accepted', value: fill.offerAccepted, icon: BadgeCheck, tone: 'violet' },
          { label: 'Offered', value: fill.offered, icon: FileSignature, tone: 'orange' },
          {
            label: 'In pipeline',
            value: scoped.applications.filter(row => !['JOINED', 'REJECTED', 'WITHDRAWN', 'NO_RESPONSE', 'OFFER_REJECTED', 'NO_SHOW', 'TALENT_POOL'].includes(row.stage)).length,
            icon: FolderKanban,
            tone: 'purple',
          },
          { label: 'Balance', value: fill.balance, icon: Target, tone: fill.balance > 0 ? 'rose' : 'teal' },
        ]}
        /* Actions, in the order a requirement actually moves. */
        actions={
            <>
              {['DRAFT', 'REJECTED'].includes(requirement.status) && (
                <>
                  {permissions.can('Edit', 'Requirements') && (
                    <Button asChild variant="outline" size="sm" className="gap-2 bg-white">
                      <Link href={`/hr/requirements/${requirementId}/edit`}>
                        <Pencil className="h-3.5 w-3.5" /> Edit
                      </Link>
                    </Button>
                  )}
                  {permissions.can('Submit', 'Requirements') && (
                    <Button
                      size="sm"
                      className="gap-2 text-white"
                      style={{ background: HR_PURPLE }}
                      disabled={busy}
                      onClick={() =>
                        run(
                          () =>
                            submitRequirement(requirementId, actor!, {
                              departmentHodId: requirement.departmentHodId,
                              projectHeadId: requirement.projectHeadId,
                              requestingManagerId: requirement.requestingManagerId,
                              roleByUserId: Object.fromEntries(users.map(row => [row.id, row.role || ''])),
                            }),
                          // With approvals switched off the service approves on the spot.
                          result =>
                            result.status === 'RECRUITER_ASSIGNMENT_PENDING'
                              ? {
                                  title: 'Submitted and approved',
                                  description: 'Approvals are switched off in HR Settings, so it can go straight to a recruiter.',
                                }
                              : { title: 'Submitted for approval' },
                        )
                      }
                    >
                      {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />} Submit
                    </Button>
                  )}
                </>
              )}

              {['APPROVED', 'RECRUITER_ASSIGNMENT_PENDING'].includes(requirement.status) &&
                permissions.can('Assign Recruiter', 'Requirements') && (
                  <Button size="sm" className="gap-2 text-white" style={{ background: HR_PURPLE }} onClick={() => setAssignOpen(true)}>
                    <UserPlus className="h-3.5 w-3.5" /> Assign recruiter
                  </Button>
                )}

              {isRecruitingStatus(requirement.status) && permissions.can('Assign Recruiter', 'Requirements') && (
                <Button size="sm" variant="outline" className="gap-2 bg-white" onClick={() => setAssignOpen(true)}>
                  <UserPlus className="h-3.5 w-3.5" /> Reassign
                </Button>
              )}

              {isRecruitingStatus(requirement.status) && permissions.can('Hold', 'Requirements') && (
                <Button size="sm" variant="outline" className="gap-2 bg-white" onClick={() => setHoldOpen(true)}>
                  <Pause className="h-3.5 w-3.5" /> Hold
                </Button>
              )}

              {requirement.status === 'ON_HOLD' && permissions.can('Resume', 'Requirements') && (
                <Button
                  size="sm"
                  className="gap-2 text-white"
                  style={{ background: HR_PURPLE }}
                  disabled={busy}
                  onClick={() => run(() => resumeRequirement(requirementId, actor!), 'Requirement resumed')}
                >
                  <Play className="h-3.5 w-3.5" /> Resume
                </Button>
              )}

              {canAct && permissions.can('Close', 'Requirements') && (
                <Button size="sm" variant="outline" className="gap-2 bg-white" onClick={() => setCloseOpen(true)}>
                  <CheckCircle2 className="h-3.5 w-3.5" /> Close
                </Button>
              )}

              {canAct && permissions.can('Cancel', 'Requirements') && (
                <Button size="sm" variant="outline" className="gap-2 bg-white text-rose-700" onClick={() => setCancelOpen(true)}>
                  <Ban className="h-3.5 w-3.5" /> Cancel
                </Button>
              )}

              <HrDeleteButton
                kind="requirement"
                id={requirementId}
                name={requirement.requirementNumber}
                variant="text"
                className="bg-white"
                onDeleted={() => router.push('/hr/requirements')}
              />
            </>
        }
      >
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <StatusBadge status={requirement.status} tone={hrBadgeTone(requirement.status)}>
              {hrStatusLabel(requirement.status)}
            </StatusBadge>
            <StatusBadge status={requirement.priority} tone={hrPriorityBadgeTone(requirement.priority)}>
              {requirement.priority}
            </StatusBadge>
            {requirement.fastTrack && <StatusBadge tone="danger">Fast track</StatusBadge>}
          </div>
          <div className="min-w-0 space-y-1 text-xs text-[#59536e]">
            <p>
              {requirement.departmentName}
              {requirement.projectName ? ` · ${requirement.projectName}` : ''}
              {requirement.location ? ` · ${requirement.location}` : ''}
            </p>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <span>Raised {requirement.requirementDate}</span>
              <span>Age {ageDays}d</span>
              {requirement.targetClosureDate && <span>Target {requirement.targetClosureDate}</span>}
              <span>
                Recruiter{' '}
                {requirement.primaryRecruiterName || <span className="font-medium text-amber-700">unassigned</span>}
              </span>
              <StatusBadge status={sla.state}>{hrSlaLabel(sla.state, sla.consumedPercent, sla.overdueDays)}</StatusBadge>
            </div>
          </div>
        </div>
      </HrHeroBanner>

      <div className="mb-4 space-y-3">
        <HrFillBar required={fill.effectiveRequired} joined={fill.joined} accepted={fill.offerAccepted} />

        {requirement.status === 'ON_HOLD' && (
          <HrAlertNotice tone="amber" title="On hold">
            {requirement.holdReason}
            {requirement.holdRemarks ? ` — ${requirement.holdRemarks}` : ''}
            {settings.sla.pauseOnHold ? ' The SLA clock is paused.' : ' The SLA clock keeps running.'}
          </HrAlertNotice>
        )}

        {requirement.status === 'REJECTED' && requirement.rejectionReason && (
          <HrAlertNotice tone="rose" title="Returned">
            {requirement.rejectionReason}
          </HrAlertNotice>
        )}

        {fill.recommendClosure && canAct && (
          <HrAlertNotice tone="emerald" title="Requirement fulfilled">
            All {fill.effectiveRequired} positions have joined. Close this requirement?
            {permissions.can('Close', 'Requirements') && (
              <Button size="sm" variant="outline" className="ml-2 h-6 bg-white" onClick={() => setCloseOpen(true)}>
                Close now
              </Button>
            )}
          </HrAlertNotice>
        )}
      </div>

      {/* ── Tabs (spec section 16) ── */}
      <Tabs defaultValue="overview">
        <TabsList className="mb-3 w-full justify-start overflow-x-auto">
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="jd">Job description</TabsTrigger>
          <TabsTrigger value="candidates">
            Candidates
            {scoped.applications.length > 0 && (
              <Badge variant="neutral" className="ml-1.5 tabular-nums">{scoped.applications.length}</Badge>
            )}
          </TabsTrigger>
          <TabsTrigger value="pipeline">Pipeline</TabsTrigger>
          <TabsTrigger value="interviews">Interviews</TabsTrigger>
          <TabsTrigger value="selection">Selection</TabsTrigger>
          <TabsTrigger value="offers">
            Offers
            {scoped.offers.length > 0 && <Badge variant="neutral" className="ml-1.5 tabular-nums">{scoped.offers.length}</Badge>}
          </TabsTrigger>
          <TabsTrigger value="joining">Joining</TabsTrigger>
          <TabsTrigger value="documents">Documents</TabsTrigger>
          <TabsTrigger value="communication">Communication</TabsTrigger>
          <TabsTrigger value="approvals">
            Approvals
            {scoped.approvals.length > 0 && <Badge variant="neutral" className="ml-1.5 tabular-nums">{scoped.approvals.length}</Badge>}
          </TabsTrigger>
          <TabsTrigger value="activity">Activity log</TabsTrigger>
          <TabsTrigger value="cost">Cost</TabsTrigger>
          <TabsTrigger value="notes">Notes</TabsTrigger>
        </TabsList>

        {/* Overview */}
        <TabsContent value="overview" className="space-y-4">
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <HrSection title="Requirement" description="Spec sections 5 to 7.">
              <div className="grid grid-cols-2 gap-3">
                <HrField label="Type">{requirement.requirementType}</HrField>
                <HrField label="Reason">{requirement.requirementReason || '—'}</HrField>
                <HrField label="Employment type">{requirement.employmentType}</HrField>
                <HrField label="Grade">{requirement.grade}</HrField>
                <HrField label="Job title">{requirement.jobTitle}</HrField>
                <HrField label="Reporting to">{requirement.reportingToName || '—'}</HrField>
                <HrField label="Required joining">{requirement.requiredJoiningDate}</HrField>
                <HrField label="Experience">
                  {requirement.minExperienceYears}
                  {requirement.maxExperienceYears ? `–${requirement.maxExperienceYears}` : '+'} years
                </HrField>
                <HrField label="Qualification">{requirement.qualification}</HrField>
                <HrField label="Specialisation">{requirement.specialization || '—'}</HrField>
                <HrField label="Shift">{requirement.shift || '—'}</HrField>
                <HrField label="Travel">{requirement.travelRequirement || '—'}</HrField>
                <HrField label="Requested by">{requirement.requestingManagerName}</HrField>
                <HrField label="Requirement owner">{requirement.requirementOwnerName || '—'}</HrField>
              </div>

              {requirement.replacement && (
                <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50/70 p-3">
                  <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-600">Replacement of</p>
                  <div className="grid grid-cols-2 gap-3">
                    <HrField label="Employee">
                      {requirement.replacement.employeeName}
                      {requirement.replacement.employeeCode ? ` (${requirement.replacement.employeeCode})` : ''}
                    </HrField>
                    <HrField label="Designation">{requirement.replacement.designation || '—'}</HrField>
                    <HrField label="Reason">{requirement.replacement.reason}</HrField>
                    <HrField label="Last working date">{requirement.replacement.lastWorkingDate || '—'}</HrField>
                    <HrField label="Current CTC">
                      <SensitiveMoney value={requirement.replacement.currentCtc} canView={permissions.canViewSalary} />
                    </HrField>
                  </div>
                </div>
              )}
            </HrSection>

            <div className="space-y-4">
              <HrSection title="Budget" description="Spec section 9.">
                <div className="grid grid-cols-2 gap-3">
                  <HrField label="Expected CTC">
                    <SensitiveCtc value={requirement.budget?.expectedCtc} canView={permissions.canViewSalary} />
                  </HrField>
                  <HrField label="Approved band">
                    {permissions.canViewSalary && requirement.budget?.bandMax
                      ? ctcRangeText(requirement.budget.bandMin, requirement.budget.bandMax, ctcBasis)
                      : '₹ ••••'}
                  </HrField>
                  <HrField label={ctcLabelInBasis('Annual manpower cost', ctcBasis)}>
                    <SensitiveCtc
                      value={(requirement.budget?.expectedCtc || 0) * requirement.requestedQuantity}
                      canView={permissions.canViewSalary}
                    />
                  </HrField>
                  <HrField label="Cost centre">{requirement.budget?.costCentre || '—'}</HrField>
                  <HrField label="Budget available">{requirement.budget?.budgetAvailable === false ? 'No' : 'Yes'}</HrField>
                  <HrField label="Variance">
                    {requirement.budget?.ctcAboveBand ? `+${requirement.budget.ctcVariancePercent}% above band` : 'Within band'}
                  </HrField>
                </div>
              </HrSection>

              <HrSection title="Skills" description="Spec section 8.">
                <div className="space-y-2">
                  {([
                    ['Primary', requirement.skills?.primarySkills],
                    ['Mandatory', requirement.skills?.mandatorySkills],
                    ['Preferred', requirement.skills?.preferredSkills],
                    ['Secondary', requirement.skills?.secondarySkills],
                  ] as const).map(([label, list]) =>
                    list?.length ? (
                      <div key={label}>
                        <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
                        <div className="mt-1 flex flex-wrap gap-1">
                          {list.map(skill => (
                            <Badge key={skill} variant="neutral">{skill}</Badge>
                          ))}
                        </div>
                      </div>
                    ) : null,
                  )}
                  {requirement.skills?.domain && <HrField label="Domain">{requirement.skills.domain}</HrField>}
                  {requirement.skills?.projectExperience && (
                    <HrField label="Project experience">{requirement.skills.projectExperience}</HrField>
                  )}
                </div>
              </HrSection>
            </div>
          </div>

          {requirement.justification && Object.values(requirement.justification).some(Boolean) && (
            <HrSection title="Justification" description="Spec section 10.">
              <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                <HrField label="Business justification">{requirement.justification.businessJustification || '—'}</HrField>
                <HrField label="Current workload">{requirement.justification.currentWorkload || '—'}</HrField>
                <HrField label="Project requirement">{requirement.justification.projectRequirement || '—'}</HrField>
                <HrField label="Client requirement">{requirement.justification.clientRequirement || '—'}</HrField>
                <HrField label="Why existing manpower cannot absorb it">
                  {requirement.justification.whyExistingManpowerInsufficient || '—'}
                </HrField>
                <HrField label="Impact if vacant">{requirement.justification.impactIfVacant || '—'}</HrField>
              </div>
            </HrSection>
          )}

          {/* Talent-pool suggestions (spec section 48). */}
          {suggestions.length > 0 && isRecruitingStatus(requirement.status) && (
            <HrSection
              title="Talent pool matches"
              description={`${suggestions.length} previously shortlisted ${suggestions.length === 1 ? 'candidate matches' : 'candidates match'} this requirement.`}
            >
              <div className="space-y-2">
                {suggestions.map(match => (
                  <div key={match.candidate.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white p-2.5">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <p className="truncate text-sm font-medium text-slate-800">{match.candidate.candidateName}</p>
                        <Badge variant="neutral" className="shrink-0 tabular-nums">{match.score}% match</Badge>
                      </div>
                      <p className="truncate text-[11px] text-muted-foreground">
                        {match.reasons.join(' · ') || 'Matched on the talent pool category'}
                      </p>
                    </div>
                    {permissions.can('Add Candidate', 'Pipeline') && (
                      <Button
                        size="sm"
                        variant="outline"
                        className="gap-1.5"
                        disabled={busy}
                        onClick={() => addFromTalentPool(match.candidate.candidateId, match.candidate.candidateName)}
                      >
                        <Plus className="h-3.5 w-3.5" /> Add
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            </HrSection>
          )}

          {requirement.originalRequirementId && (
            <HrAlertNotice tone="blue" title="Linked requirement">
              This requirement replaces{' '}
              <Link href={`/hr/requirements/${requirement.originalRequirementId}`} className="font-semibold underline">
                an earlier requisition
              </Link>
              , so the manpower history of the position stays traceable.
            </HrAlertNotice>
          )}
        </TabsContent>

        {/* Job description */}
        <TabsContent value="jd">
          <JobDescriptionTab requirement={requirement} />
        </TabsContent>

        {/* Candidates — the list view of the same applications the board shows. */}
        <TabsContent value="candidates">
          <TableCard title="Candidates" description={`${scoped.applications.length} applications against this requirement.`}>
            <div className="p-3 sm:p-0">
            <HrDataList
              frameless
              rows={scoped.applications}
              columns={[
                {
                  header: 'Candidate',
                  mobile: 'title',
                  cell: row => (
                    <HrCellLink href={`/hr/candidates/${row.candidateId}`} className="font-medium text-slate-800 hover:text-indigo-700 hover:underline">
                      {row.candidateName}
                    </HrCellLink>
                  ),
                },
                { header: 'Mobile', className: 'hidden lg:table-cell', cell: row => row.candidateMobile || '—' },
                { header: 'Source', cell: row => row.source },
                { header: 'Recruiter', className: 'hidden xl:table-cell', cell: row => row.recruiterName || '—' },
                {
                  header: 'Interview',
                  align: 'right',
                  cell: row => (row.latestInterviewScore ? `${row.latestInterviewScore}/5` : '—'),
                },
                {
                  header: 'Stage',
                  mobile: 'aside',
                  cell: row => (
                    <StatusBadge status={row.stage} tone={hrBadgeTone(row.stage)}>
                      {hrStatusLabel(row.stage)}
                    </StatusBadge>
                  ),
                },
                // Only for those who may delete: a footer column makes every phone card a plain
                // card (the name cell stays a link), and an empty one would draw a bare divider.
                ...(permissions.can('Delete', 'Pipeline')
                  ? [
                      {
                        header: 'Actions',
                        mobile: 'footer' as const,
                        className: 'w-10',
                        cell: (row: CandidateApplication) => (
                          <HrDeleteButton kind="application" id={row.id} name={row.candidateName} />
                        ),
                      },
                    ]
                  : []),
              ]}
              cardHref={row => `/hr/candidates/${row.candidateId}`}
              empty={
                <HrEmptyState
                  icon={Users}
                  title="No candidates yet"
                  description="Add candidates from the database, or from the talent-pool matches on the Overview tab."
                />
              }
            />
            </div>
          </TableCard>
        </TabsContent>

        <TabsContent value="pipeline">
          <PipelineBoard requirementId={requirementId} embedded />
        </TabsContent>

        <TabsContent value="interviews">
          <InterviewPanel requirementId={requirementId} embedded />
        </TabsContent>

        <TabsContent value="selection">
          <SelectionPanel requirementId={requirementId} embedded />
        </TabsContent>

        <TabsContent value="offers">
          <OfferPanel requirementId={requirementId} embedded />
        </TabsContent>

        <TabsContent value="joining">
          <JoiningPanel requirementId={requirementId} embedded />
        </TabsContent>

        {/* Documents — the requirement's own attachments (spec section 10). */}
        <TabsContent value="documents">
          <HrSection
            title="Documents"
            description="Client contract, BOQ, organisation chart, approval note, resignation letter."
          >
            {requirement.attachments?.length ? (
              <div className="space-y-2">
                {requirement.attachments.map(attachment => (
                  <div key={attachment.id} className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white p-2.5">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-slate-800">{attachment.name}</p>
                      <p className="truncate text-[11px] text-muted-foreground">
                        {attachment.kind || 'Document'}
                        {attachment.uploadedByName ? ` · ${attachment.uploadedByName}` : ''}
                      </p>
                    </div>
                    <Button asChild size="sm" variant="outline">
                      <a href={attachment.url} target="_blank" rel="noreferrer">Open</a>
                    </Button>
                  </div>
                ))}
              </div>
            ) : (
              <HrEmptyState icon={FileText} title="No documents attached" description="Attach the supporting papers for this requisition." />
            )}
          </HrSection>
        </TabsContent>

        {/* Communication — a comment thread on the requirement. */}
        <TabsContent value="communication">
          <HrSection title="Communication" description="Notes exchanged between the requester, HR and approvers.">
            <div className="mb-3 flex gap-2">
              <Textarea
                rows={2}
                value={comment}
                onChange={event => setComment(event.target.value)}
                placeholder="Add a comment for everyone working this requirement…"
              />
              <Button onClick={postComment} disabled={busy || !comment.trim()} className="shrink-0 gap-1.5 self-end">
                <MessageSquare className="h-4 w-4" /> Post
              </Button>
            </div>
            <div className="space-y-2">
              {scoped.activities.filter(row => row.action === 'Comment').map(row => (
                <div key={row.id} className="rounded-lg border border-slate-200 bg-white p-2.5">
                  <p className="text-sm text-slate-800">{row.summary}</p>
                  <p className="mt-1 text-[11px] text-muted-foreground">
                    {row.userName} · {row.createdAt?.toDate?.().toLocaleString('en-IN') || 'just now'}
                  </p>
                </div>
              ))}
              {scoped.activities.filter(row => row.action === 'Comment').length === 0 && (
                <p className="py-6 text-center text-sm text-muted-foreground">No comments yet.</p>
              )}
            </div>
          </HrSection>
        </TabsContent>

        {/* Approvals (spec sections 14, 57) */}
        <TabsContent value="approvals">
          <HrSection title="Approval trail" description="Spec section 14 — every decision, with its remarks.">
            {requirement.approvalStages?.length ? (
              <div className="mb-4 space-y-1.5">
                {requirement.approvalStages.map((stage, index) => {
                  const decision = scoped.approvals.find(row => row.stageIndex === index);
                  const current = (requirement.approvalStageIndex ?? -1) === index && !isTerminalRequirementStatus(requirement.status);
                  return (
                    <div
                      key={`${stage.key}-${index}`}
                      className={`flex items-center gap-2 rounded-lg border px-2.5 py-2 ${
                        decision?.action === 'Approve' || decision?.action === 'Approve With Condition'
                          ? 'border-emerald-200 bg-emerald-50/60'
                          : decision?.action === 'Reject'
                            ? 'border-rose-200 bg-rose-50/60'
                            : current
                              ? 'border-amber-200 bg-amber-50/60'
                              : 'border-slate-200 bg-white'
                      }`}
                    >
                      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-white text-[11px] font-semibold text-slate-600">
                        {index + 1}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium text-slate-800">
                          {stage.label || HR_APPROVAL_STAGE_LABELS[stage.key] || stage.key.replace(/_/g, ' ')}
                        </p>
                        <p className="truncate text-[11px] text-muted-foreground">
                          {decision
                            ? `${decision.action} by ${decision.approverName}${
                                decision.actedAt?.toDate?.() ? ` · ${decision.actedAt.toDate().toLocaleString('en-IN')}` : ''
                              }`
                            : current
                              ? `Awaiting ${(requirement.pendingApproverIds || [])
                                  .map(id => users.find(row => row.id === id)?.name || 'approver')
                                  .join(', ')}`
                              : 'Pending'}
                        </p>
                        {decision?.remarks && <p className="mt-0.5 text-[11px] text-slate-600">“{decision.remarks}”</p>}
                        {decision?.condition && (
                          <p className="mt-0.5 text-[11px] font-medium text-amber-700">Condition: {decision.condition}</p>
                        )}
                      </div>
                      {current && <Clock className="h-4 w-4 shrink-0 text-amber-600" />}
                    </div>
                  );
                })}
              </div>
            ) : (
              /* No chain: not submitted yet, or approved on submission while approvals were off. */
              <p className="py-4 text-center text-sm text-muted-foreground">
                {requirement.approvalRuleName === 'Approvals switched off'
                  ? 'Approved on submission — approvals were switched off.'
                  : !['DRAFT', 'REJECTED'].includes(requirement.status)
                    ? 'No approval chain was recorded for this requirement.'
                    : settings.approvals.enabled === false
                      ? 'Approvals are switched off in HR Settings, so it is approved as soon as it is submitted.'
                      : 'No approval chain yet — it is resolved when the requirement is submitted.'}
              </p>
            )}

            {requirement.approvalRuleName && Boolean(requirement.approvalStages?.length) && (
              <p className="text-xs text-muted-foreground">
                Routed by <span className="font-medium text-slate-700">{requirement.approvalRuleName}</span>.
              </p>
            )}
          </HrSection>
        </TabsContent>

        {/* Activity log (spec section 57) */}
        <TabsContent value="activity">
          <HrSection title="Activity log" description="Spec section 57 — not deletable by normal users.">
            <div className="space-y-1.5">
              {scoped.activities.map(row => (
                <div key={row.id} className="flex gap-2.5 rounded-lg border border-slate-100 bg-white px-2.5 py-2">
                  <Activity className="mt-0.5 h-3.5 w-3.5 shrink-0 text-indigo-500" />
                  <div className="min-w-0">
                    <p className="text-sm text-slate-800">{row.summary}</p>
                    <p className="text-[11px] text-muted-foreground">
                      {row.action} · {row.userName} ·{' '}
                      {row.createdAt?.toDate?.().toLocaleString('en-IN') || '—'}
                    </p>
                    {row.remarks && <p className="mt-0.5 text-[11px] text-slate-600">“{row.remarks}”</p>}
                  </div>
                </div>
              ))}
              {scoped.activities.length === 0 && (
                <p className="py-6 text-center text-sm text-muted-foreground">No activity recorded yet.</p>
              )}
            </div>
          </HrSection>
        </TabsContent>

        {/* Cost (spec section 52) */}
        <TabsContent value="cost">
          <HrSection
            title="Recruitment cost"
            description="Spec section 52."
            actions={
              permissions.can('Add', 'Recruitment Cost') && (
                <Button size="sm" className="gap-1.5" onClick={() => setCostOpen(true)}>
                  <Plus className="h-3.5 w-3.5" /> Add cost
                </Button>
              )
            }
          >
            <div className="mb-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
              <HrKpiCard label="Total hiring cost" value={<Money value={costSummary.total} />} icon={CircleDollarSign} tone="orange" />
              <HrKpiCard label="Positions joined" value={costSummary.joined} icon={BadgeCheck} tone="emerald" />
              <HrKpiCard label="Cost per hire" value={<Money value={costSummary.costPerHire} />} icon={CircleDollarSign} tone="violet" />
            </div>

            <HrDataList
              rows={scoped.costs}
              columns={[
                { header: 'Head', mobile: 'title', cell: row => row.head },
                { header: 'Date', cell: row => row.incurredOn },
                { header: 'Invoice', className: 'hidden lg:table-cell', cell: row => row.invoiceRef || '—' },
                { header: 'Remarks', className: 'hidden xl:table-cell', cell: row => row.remarks || '—' },
                { header: 'Amount', align: 'right', cell: row => <Money value={row.amount} exact /> },
                ...(permissions.can('Delete', 'Recruitment Cost')
                  ? [
                      {
                        header: 'Actions',
                        mobile: 'footer' as const,
                        className: 'w-10',
                        cell: (row: RecruitmentCost) => (
                          <HrDeleteButton
                            kind="cost"
                            id={row.id}
                            name={`${row.head} · ${hrCurrency(row.amount)}`}
                          />
                        ),
                      },
                    ]
                  : []),
              ]}
              empty={<HrEmptyState icon={CircleDollarSign} title="No costs recorded" description="Agency fees, portal spend, travel and medical costs go here." />}
            />
          </HrSection>
        </TabsContent>

        {/* Notes */}
        <TabsContent value="notes">
          <HrSection
            title="Notes"
            description="Working notes for whoever picks this requirement up next."
            actions={
              permissions.can('Edit', 'Requirements') && (
                <Button size="sm" onClick={saveNotes} disabled={busy}>
                  {busy ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : null} Save
                </Button>
              )
            }
          >
            <Textarea
              rows={8}
              value={notes}
              onChange={event => setNotes(event.target.value)}
              disabled={!permissions.can('Edit', 'Requirements')}
            />
          </HrSection>
        </TabsContent>
      </Tabs>

      {/* ── Dialogs ── */}
      <AssignRecruiterDialog
        open={assignOpen}
        requirement={requirement}
        users={users}
        onClose={() => setAssignOpen(false)}
      />

      <HoldDialog open={holdOpen} requirementId={requirementId} onClose={() => setHoldOpen(false)} />

      <CloseDialog
        open={closeOpen}
        requirement={requirement}
        closure={closure}
        onClose={() => setCloseOpen(false)}
      />

      <CancelDialog
        open={cancelOpen}
        requirement={requirement}
        balance={fill.balance}
        onClose={() => setCancelOpen(false)}
      />

      <CostDialog open={costOpen} requirement={requirement} onClose={() => setCostOpen(false)} />
    </div>
  );
}

/* ------------------------------------------------------------------------------------------------
 * Job description (spec section 17)
 * ---------------------------------------------------------------------------------------------- */

function JobDescriptionTab({ requirement }: { requirement: HrRequirement }) {
  const { toast } = useToast();
  const { settings, actor } = useHrConfig();
  const permissions = useHrPermissions();
  const fields = useHrFormFields(settings, JOB_DESCRIPTION_FORM);
  const [purpose, setPurpose] = useState('');
  const [responsibilities, setResponsibilities] = useState('');
  const [busy, setBusy] = useState(false);

  /**
   * Seeded from the requirement rather than started blank (spec section 17): everything a JD needs
   * except the prose is already on the requisition, and retyping it is how the published JD ends up
   * disagreeing with the approved requirement.
   */
  const generated = useMemo(
    () =>
      [
        `Job title: ${requirement.jobTitle || requirement.designation}`,
        `Location: ${requirement.location || requirement.projectName || '—'}`,
        `Employment type: ${requirement.employmentType}`,
        `Reporting to: ${requirement.reportingToName || '—'}`,
        `Experience: ${requirement.minExperienceYears}${requirement.maxExperienceYears ? `–${requirement.maxExperienceYears}` : '+'} years`,
        `Qualification: ${requirement.qualification}${requirement.specialization ? ` (${requirement.specialization})` : ''}`,
        requirement.skills?.domain ? `Domain: ${requirement.skills.domain}` : '',
        requirement.skills?.primarySkills?.length ? `Technical skills: ${requirement.skills.primarySkills.join(', ')}` : '',
        requirement.skills?.mandatorySkills?.length ? `Mandatory: ${requirement.skills.mandatorySkills.join(', ')}` : '',
        requirement.travelRequirement ? `Travel: ${requirement.travelRequirement}` : '',
      ]
        .filter(Boolean)
        .join('\n'),
    [requirement],
  );

  const save = async () => {
    if (!actor) return;
    const gap = fields.missing({ purpose, responsibilities });
    if (gap) {
      toast({ title: 'Could not save the job description', description: `${gap} is required.`, variant: 'destructive' });
      return;
    }
    setBusy(true);
    try {
      await logHrActivity({
        actor,
        entityType: 'jobDescription',
        entityId: requirement.id,
        requirementId: requirement.id,
        action: 'JD updated',
        summary: `Job description drafted for ${requirement.designation}`,
        newValue: { purpose, responsibilities },
      });
      toast({ title: 'Job description saved to the requirement activity' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <HrSection
      title="Job description"
      description="Spec section 17 — seeded from the requirement so the published JD cannot drift from what was approved."
      actions={
        permissions.can('Edit', 'Job Descriptions') && (
          <Button size="sm" onClick={save} disabled={busy}>
            {busy && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />} Save draft
          </Button>
        )
      }
    >
      <div className="space-y-3">
        <HrControlledField setting={fields.field('generated')}>
          <pre className="mt-1 whitespace-pre-wrap rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
            {generated}
          </pre>
        </HrControlledField>
        <HrControlledField setting={fields.field('purpose')}>
          <Textarea rows={3} value={purpose} onChange={event => setPurpose(event.target.value)} />
        </HrControlledField>
        <HrControlledField setting={fields.field('responsibilities')} tip="One per line.">
          <Textarea rows={6} value={responsibilities} onChange={event => setResponsibilities(event.target.value)} />
        </HrControlledField>
      </div>
    </HrSection>
  );
}

/* ------------------------------------------------------------------------------------------------
 * Workspace dialogs
 * ---------------------------------------------------------------------------------------------- */

function AssignRecruiterDialog({
  open,
  requirement,
  users,
  onClose,
}: {
  open: boolean;
  requirement: HrRequirement;
  users: Array<{ id: string; name: string }>;
  onClose: () => void;
}) {
  const { toast } = useToast();
  const { settings, actor } = useHrConfig();
  const fields = useHrFormFields(settings, ASSIGN_RECRUITER_FORM);
  const [primary, setPrimary] = useState(requirement.primaryRecruiterId || '');
  const [secondary, setSecondary] = useState(requirement.secondaryRecruiterId || '');
  const [targetDate, setTargetDate] = useState(requirement.targetClosureDate || '');
  const [saving, setSaving] = useState(false);

  // Default the target date to today plus the priority's SLA, which is what the recruiter will be
  // measured against anyway (spec sections 15, 40).
  useEffect(() => {
    if (open && !targetDate) {
      const days = requirement.slaTargetDays || settings.sla.targets[requirement.priority] || settings.sla.targets.Normal;
      const date = new Date();
      date.setDate(date.getDate() + days);
      setTargetDate(date.toISOString().slice(0, 10));
    }
  }, [open, targetDate, requirement, settings]);

  if (!open) return null;

  const submit = async () => {
    if (!actor) return;
    const gap = fields.missing({ secondaryRecruiterId: secondary, targetClosureDate: targetDate });
    if (gap) {
      toast({ title: 'Could not assign', description: `${gap} is required.`, variant: 'destructive' });
      return;
    }
    setSaving(true);
    try {
      await assignRecruiter(
        requirement.id,
        {
          primaryRecruiterId: primary,
          primaryRecruiterName: users.find(row => row.id === primary)?.name || 'Recruiter',
          secondaryRecruiterId: secondary || undefined,
          secondaryRecruiterName: users.find(row => row.id === secondary)?.name,
          targetClosureDate: targetDate,
        },
        actor,
      );
      toast({ title: 'Recruiter assigned', description: 'The requirement is now open for sourcing.' });
      onClose();
    } catch (error) {
      toast({
        title: 'Could not assign',
        description: error instanceof HrControlError || error instanceof Error ? error.message : 'Something went wrong.',
        variant: 'destructive',
      });
    } finally {
      setSaving(false);
    }
  };

  const blocked = saving || !primary;
  const gap = fields.missing({ secondaryRecruiterId: secondary, targetClosureDate: targetDate });
  const notReady = !primary ? `${fields.field('primaryRecruiterId').label} is required.` : gap ? `${gap} is required.` : null;

  return (
    <HrThemedDialog
      open
      onOpenChange={onClose}
      eyebrow="PEOPLE & CULTURE · RECRUITMENT"
      title="Assign recruiter"
      subtitle={`${requirement.requirementNumber} · ${requirement.designation}`}
      size="md"
      preventClose={saving}
      onSubmit={() => {
        if (!blocked) void submit();
      }}
      message={notReady || 'Assigning opens the requirement for sourcing.'}
      messageTone={notReady ? 'warn' : 'muted'}
      actions={
        <>
          <Button type="button" variant="outline" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button type="submit" disabled={blocked} className={`gap-2 ${HR_DIALOG_PRIMARY}`}>
            {saving && <Loader2 className="h-4 w-4 animate-spin" />} Assign
          </Button>
        </>
      }
    >
      <HrDialogSection tone="violet" icon={UserCheck} title="Recruiters">
        <HrControlledField setting={fields.field('primaryRecruiterId')}>
          <Select value={primary} onValueChange={setPrimary}>
            <SelectTrigger className={HR_DIALOG_FIELD}><SelectValue placeholder="Select recruiter" /></SelectTrigger>
            <SelectContent className="max-h-64">
              {users.map(row => (
                <SelectItem key={row.id} value={row.id}>{row.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </HrControlledField>
        <HrControlledField setting={fields.field('secondaryRecruiterId')}>
          <Select value={secondary || 'none'} onValueChange={value => setSecondary(value === 'none' ? '' : value)}>
            <SelectTrigger className={HR_DIALOG_FIELD}><SelectValue /></SelectTrigger>
            <SelectContent className="max-h-64">
              <SelectItem value="none">None</SelectItem>
              {users.map(row => (
                <SelectItem key={row.id} value={row.id}>{row.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </HrControlledField>
      </HrDialogSection>

      <HrDialogSection tone="blue" icon={CalendarCheck} title="Target closure" hidden={!fields.shows('targetClosureDate')}>
        <HrControlledField setting={fields.field('targetClosureDate')}>
          <Input type="date" className={HR_DIALOG_FIELD} value={targetDate} onChange={event => setTargetDate(event.target.value)} />
        </HrControlledField>
      </HrDialogSection>
    </HrThemedDialog>
  );
}

function HoldDialog({ open, requirementId, onClose }: { open: boolean; requirementId: string; onClose: () => void }) {
  const { toast } = useToast();
  const { settings, actor } = useHrConfig();
  const fields = useHrFormFields(settings, REQUIREMENT_HOLD_FORM);
  const [reason, setReason] = useState<RequirementHoldReason | ''>('');
  const [remarks, setRemarks] = useState('');
  const [saving, setSaving] = useState(false);

  if (!open) return null;

  const submit = async () => {
    if (!actor || !reason) return;
    const gap = fields.missing({ remarks });
    if (gap) {
      toast({ title: 'Could not hold', description: `${gap} is required.`, variant: 'destructive' });
      return;
    }
    setSaving(true);
    try {
      await holdRequirement(requirementId, { reason, remarks }, actor);
      toast({
        title: 'Requirement on hold',
        description: settings.sla.pauseOnHold ? 'The SLA clock is paused.' : 'The SLA clock keeps running.',
      });
      onClose();
    } catch (error) {
      toast({
        title: 'Could not hold',
        description: error instanceof HrControlError || error instanceof Error ? error.message : 'Something went wrong.',
        variant: 'destructive',
      });
    } finally {
      setSaving(false);
    }
  };

  const blocked = saving || !reason;
  const gap = fields.missing({ remarks });
  const notReady = !reason ? `${fields.field('reason').label} is required.` : gap ? `${gap} is required.` : null;

  return (
    <HrThemedDialog
      open
      onOpenChange={onClose}
      eyebrow="PEOPLE & CULTURE · RECRUITMENT"
      title="Put the requirement on hold"
      subtitle="Spec section 42 — recruitment pauses, nothing is lost."
      size="sm"
      preventClose={saving}
      onSubmit={() => {
        if (!blocked) void submit();
      }}
      message={
        notReady || (settings.sla.pauseOnHold ? 'The SLA clock pauses while it is on hold.' : 'The SLA clock keeps running while it is on hold.')
      }
      messageTone={notReady ? 'warn' : 'muted'}
      actions={
        <>
          <Button type="button" variant="outline" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button type="submit" disabled={blocked} className={`gap-2 ${HR_DIALOG_PRIMARY}`}>
            {saving && <Loader2 className="h-4 w-4 animate-spin" />} Hold
          </Button>
        </>
      }
    >
      <HrDialogSection tone="amber" icon={Hourglass} title="Hold" columns={1}>
        <HrControlledField setting={fields.field('reason')}>
          <Select value={reason} onValueChange={value => setReason(value as RequirementHoldReason)}>
            <SelectTrigger className={HR_DIALOG_FIELD}><SelectValue placeholder="Select a reason" /></SelectTrigger>
            <SelectContent>
              {REQUIREMENT_HOLD_REASONS.map(value => (
                <SelectItem key={value} value={value}>{value}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </HrControlledField>
        <HrControlledField setting={fields.field('remarks')}>
          <Textarea rows={3} className={HR_DIALOG_FIELD} value={remarks} onChange={event => setRemarks(event.target.value)} />
        </HrControlledField>
      </HrDialogSection>
    </HrThemedDialog>
  );
}

function CloseDialog({
  open,
  requirement,
  closure,
  onClose,
}: {
  open: boolean;
  requirement: HrRequirement;
  closure: ReturnType<typeof evaluateRequirementClosure>;
  onClose: () => void;
}) {
  const { toast } = useToast();
  const { settings, actor } = useHrConfig();
  const fields = useHrFormFields(settings, REQUIREMENT_CLOSE_FORM);
  const [closureType, setClosureType] = useState<'Fully Filled' | 'Partially Filled'>(
    closure.canCloseFullyFilled ? 'Fully Filled' : 'Partially Filled',
  );
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);

  if (!open) return null;

  // A partial closure always asks for its reason (the service refuses one without); HR's choice for
  // the field applies to fully filled closures.
  const partial = closureType === 'Partially Filled';
  const reasonSetting = partial ? { ...fields.field('reason'), visible: true, required: true } : fields.field('reason');

  const submit = async () => {
    if (!actor) return;
    const gap = fields.missing({ closureType, reason });
    if (gap) {
      toast({ title: 'Could not close', description: `${gap} is required.`, variant: 'destructive' });
      return;
    }
    setSaving(true);
    try {
      await closeRequirement(requirement.id, { closureType, reason }, actor);
      toast({ title: 'Requirement closed' });
      onClose();
    } catch (error) {
      toast({
        title: 'Could not close',
        description: error instanceof HrControlError || error instanceof Error ? error.message : 'Something went wrong.',
        variant: 'destructive',
      });
    } finally {
      setSaving(false);
    }
  };

  const blocked = saving || closure.blockers.length > 0 || (partial && !reason.trim());
  const gap = fields.missing({ closureType, reason });
  const notReady =
    closure.blockers.length > 0
      ? 'Clear what is stopping the closure first.'
      : partial && !reason.trim()
        ? 'A partial closure needs a reason.'
        : gap
          ? `${gap} is required.`
          : null;

  return (
    <HrThemedDialog
      open
      onOpenChange={onClose}
      eyebrow="PEOPLE & CULTURE · RECRUITMENT"
      title={`Close ${requirement.requirementNumber}`}
      subtitle="Spec section 38 — checked against live offers and upcoming joinings."
      size="sm"
      preventClose={saving}
      onSubmit={() => {
        if (!blocked) void submit();
      }}
      message={notReady || (partial ? 'Closes with some positions unfilled.' : 'Closes the requirement as fully filled.')}
      messageTone={notReady ? 'warn' : 'muted'}
      actions={
        <>
          <Button type="button" variant="outline" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button type="submit" disabled={blocked} className={`gap-2 ${HR_DIALOG_PRIMARY}`}>
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Lock className="h-4 w-4" />} Close
          </Button>
        </>
      }
    >
      {closure.blockers.length > 0 && (
        <HrAlertNotice tone="rose" title="Cannot close yet">
          <ul className="list-disc pl-4">
            {closure.blockers.map(blocker => (
              <li key={blocker}>{blocker}</li>
            ))}
          </ul>
        </HrAlertNotice>
      )}
      {closure.warnings.length > 0 && (
        <HrAlertNotice tone="amber" title="Before you close">
          <ul className="list-disc pl-4">
            {closure.warnings.map(warning => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        </HrAlertNotice>
      )}

      <HrDialogSection tone="violet" icon={Lock} title="Closure" columns={1}>
        <HrControlledField setting={fields.field('closureType')}>
          <Select value={closureType} onValueChange={value => setClosureType(value as typeof closureType)}>
            <SelectTrigger className={HR_DIALOG_FIELD}><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="Fully Filled" disabled={!closure.canCloseFullyFilled}>
                Close fully filled
              </SelectItem>
              <SelectItem value="Partially Filled">Close partially filled</SelectItem>
            </SelectContent>
          </Select>
        </HrControlledField>

        <HrControlledField setting={reasonSetting}>
          <Textarea
            rows={3}
            className={HR_DIALOG_FIELD}
            value={reason}
            onChange={event => setReason(event.target.value)}
            placeholder={partial ? 'Mandatory for a partial closure' : reasonSetting.required ? undefined : 'Optional'}
          />
        </HrControlledField>
      </HrDialogSection>
    </HrThemedDialog>
  );
}

function CancelDialog({
  open,
  requirement,
  balance,
  onClose,
}: {
  open: boolean;
  requirement: HrRequirement;
  balance: number;
  onClose: () => void;
}) {
  const { toast } = useToast();
  const { settings, actor } = useHrConfig();
  const fields = useHrFormFields(settings, REQUIREMENT_CANCEL_FORM);
  const [positions, setPositions] = useState(String(balance));
  const [disposition, setDisposition] = useState<'Talent Pool' | 'Rejected' | 'Leave As Is'>('Talent Pool');
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);

  if (!open) return null;

  // Hidden, the count is not asked and every unfilled position is cancelled.
  const askPositions = fields.shows('positionsCancelled');
  const cancelCount = askPositions ? Number(positions) || balance : balance;
  const partial = cancelCount < balance;

  const submit = async () => {
    if (!actor) return;
    const gap = fields.missing({ positionsCancelled: positions, candidateDisposition: disposition });
    if (gap) {
      toast({ title: 'Could not cancel', description: `${gap} is required.`, variant: 'destructive' });
      return;
    }
    setSaving(true);
    try {
      const result = await cancelRequirement(
        requirement.id,
        { reason, positionsCancelled: cancelCount, candidateDisposition: disposition },
        actor,
      );
      toast({
        title: partial ? 'Positions cancelled' : 'Requirement cancelled',
        description: result.applicationsMoved
          ? `${result.applicationsMoved} candidates released to ${disposition.toLowerCase()}.`
          : undefined,
      });
      onClose();
    } catch (error) {
      toast({
        title: 'Could not cancel',
        description: error instanceof HrControlError || error instanceof Error ? error.message : 'Something went wrong.',
        variant: 'destructive',
      });
    } finally {
      setSaving(false);
    }
  };

  const blocked = saving || !reason.trim();
  const gap = fields.missing({ positionsCancelled: positions, candidateDisposition: disposition });
  const notReady = !reason.trim() ? `${fields.field('reason').label} is required.` : gap ? `${gap} is required.` : null;

  return (
    <HrThemedDialog
      open
      onOpenChange={onClose}
      eyebrow="PEOPLE & CULTURE · RECRUITMENT"
      title={`Cancel ${requirement.requirementNumber}`}
      subtitle="Spec section 43 — nothing is deleted; candidates and approvals stay on the record."
      size="sm"
      preventClose={saving}
      onSubmit={() => {
        if (!blocked) void submit();
      }}
      message={
        notReady ||
        (partial
          ? `Cancels ${cancelCount} of ${balance} unfilled positions.`
          : `Cancels every unfilled position (${balance}).`)
      }
      messageTone={notReady ? 'warn' : 'muted'}
      actions={
        <>
          <Button type="button" variant="outline" onClick={onClose} disabled={saving}>Keep it open</Button>
          <Button type="submit" variant="destructive" disabled={blocked} className="gap-2">
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
            {partial ? 'Cancel positions' : 'Cancel requirement'}
          </Button>
        </>
      }
    >
      <HrDialogSection tone="rose" icon={Ban} title="Cancellation" columns={1}>
        <HrControlledField setting={fields.field('positionsCancelled')}>
          <Input
            type="number"
            inputMode="decimal"
            min={1}
            max={balance}
            className={HR_DIALOG_FIELD}
            value={positions}
            onChange={event => setPositions(event.target.value)}
          />
          <p className="mt-1 text-[11px] text-muted-foreground">
            {balance} unfilled {balance === 1 ? 'position' : 'positions'} can be cancelled.
            {partial && ' Cancelling some leaves the requirement open for the rest.'}
          </p>
        </HrControlledField>

        {!partial && (
          <HrControlledField
            setting={fields.field('candidateDisposition')}
            tip="The talent pool is the fairer default — the candidate did nothing wrong."
          >
            <Select value={disposition} onValueChange={value => setDisposition(value as typeof disposition)}>
              <SelectTrigger className={HR_DIALOG_FIELD}><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="Talent Pool">Move to the talent pool</SelectItem>
                <SelectItem value="Rejected">Mark as rejected</SelectItem>
                <SelectItem value="Leave As Is">Leave them as they are</SelectItem>
              </SelectContent>
            </Select>
          </HrControlledField>
        )}

        <HrControlledField setting={fields.field('reason')}>
          <Textarea rows={3} className={HR_DIALOG_FIELD} value={reason} onChange={event => setReason(event.target.value)} />
        </HrControlledField>
      </HrDialogSection>
    </HrThemedDialog>
  );
}

function CostDialog({ open, requirement, onClose }: { open: boolean; requirement: HrRequirement; onClose: () => void }) {
  const { toast } = useToast();
  const { settings, actor } = useHrConfig();
  const fields = useHrFormFields(settings, RECRUITMENT_COST_FORM);
  const [head, setHead] = useState<RecruitmentCostHead>('Agency Fee');
  const [amount, setAmount] = useState('');
  const [incurredOn, setIncurredOn] = useState(new Date().toISOString().slice(0, 10));
  const [invoiceRef, setInvoiceRef] = useState('');
  const [remarks, setRemarks] = useState('');
  const [saving, setSaving] = useState(false);

  if (!open) return null;

  const submit = async () => {
    if (!actor) return;
    const gap = fields.missing({ head, incurredOn, invoiceRef, remarks });
    if (gap) {
      toast({ title: 'Could not record the cost', description: `${gap} is required.`, variant: 'destructive' });
      return;
    }
    setSaving(true);
    try {
      await recordRecruitmentCost(
        {
          requirementId: requirement.id,
          requirementNumber: requirement.requirementNumber,
          head,
          amount: Number(amount) || 0,
          incurredOn,
          invoiceRef,
          remarks,
        },
        actor,
      );
      toast({ title: 'Cost recorded' });
      setAmount('');
      setInvoiceRef('');
      setRemarks('');
      onClose();
    } catch (error) {
      toast({
        title: 'Could not record the cost',
        description: error instanceof HrControlError || error instanceof Error ? error.message : 'Something went wrong.',
        variant: 'destructive',
      });
    } finally {
      setSaving(false);
    }
  };

  const blocked = saving || !(Number(amount) > 0);
  const gap = fields.missing({ head, incurredOn, invoiceRef, remarks });
  const notReady = !(Number(amount) > 0) ? `Enter the ${fields.field('amount').label.toLowerCase()}.` : gap ? `${gap} is required.` : null;

  return (
    <HrThemedDialog
      open
      onOpenChange={onClose}
      eyebrow="PEOPLE & CULTURE · RECRUITMENT"
      title="Add recruitment cost"
      subtitle={requirement.requirementNumber}
      size="md"
      preventClose={saving}
      onSubmit={() => {
        if (!blocked) void submit();
      }}
      message={notReady || "Adds to this requirement's recruitment cost."}
      messageTone={notReady ? 'warn' : 'muted'}
      actions={
        <>
          <Button type="button" variant="outline" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button type="submit" disabled={blocked} className={`gap-2 ${HR_DIALOG_PRIMARY}`}>
            {saving && <Loader2 className="h-4 w-4 animate-spin" />} Add
          </Button>
        </>
      }
    >
      <HrDialogSection tone="mint" icon={CircleDollarSign} title="Cost">
        <HrControlledField setting={fields.field('head')}>
          <Select value={head} onValueChange={value => setHead(value as RecruitmentCostHead)}>
            <SelectTrigger className={HR_DIALOG_FIELD}><SelectValue /></SelectTrigger>
            <SelectContent>
              {RECRUITMENT_COST_HEADS.map(value => (
                <SelectItem key={value} value={value}>{value}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </HrControlledField>
        <HrControlledField setting={fields.field('amount')}>
          <Input type="number" inputMode="decimal" className={HR_DIALOG_FIELD} value={amount} onChange={event => setAmount(event.target.value)} />
        </HrControlledField>
        <HrControlledField setting={fields.field('incurredOn')}>
          <Input type="date" className={HR_DIALOG_FIELD} value={incurredOn} onChange={event => setIncurredOn(event.target.value)} />
        </HrControlledField>
        <HrControlledField setting={fields.field('invoiceRef')}>
          <Input className={HR_DIALOG_FIELD} value={invoiceRef} onChange={event => setInvoiceRef(event.target.value)} />
        </HrControlledField>
      </HrDialogSection>

      <HrDialogSection tone="blue" icon={MessageSquare} title="Remarks" columns={1} hidden={!fields.shows('remarks')}>
        <HrControlledField setting={fields.field('remarks')}>
          <Textarea rows={2} className={HR_DIALOG_FIELD} value={remarks} onChange={event => setRemarks(event.target.value)} />
        </HrControlledField>
      </HrDialogSection>
    </HrThemedDialog>
  );
}
