'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { BadgeCheck, CalendarClock, Check, IndianRupee, Loader2, ThumbsDown, TrendingUp, Wallet, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/hooks/use-toast';
import { ToastAction } from '@/components/ui/toast';
import { InfoTip } from '@/components/shared/info-tip';
import {
  HR_APPROVAL_STAGE_LABELS,
  HR_COLLECTIONS,
  ctcIncreasePercent,
  evaluateCtcAgainstBand,
  hrCurrency,
  type Candidate,
  type CandidateApplication,
  type CompensationApproval,
  type HrRequirement,
  type HrSettings,
  type SelectionProposal,
  hrStatusLabel,
} from '@/lib/hr-requirement';
import {
  COMPENSATION_ENTRY_STATUSES,
  HrControlError,
  actOnCompensationApproval,
  createSelectionProposal,
  ctcBandForGrade,
  enterCompensation,
  type HrActor,
} from '@/lib/hr-requirement-service';
import { COMPENSATION_DECISION_FORM, SELECTION_PROPOSAL_FORM } from '@/lib/hr-fields/selection';
import { cn } from '@/lib/utils';
import {
  ctcFromInputText,
  ctcInputText,
  ctcLabelInBasis,
  ctcPeriodWords,
  ctcRangeText,
  ctcText,
  ctcToAnnual,
  type HrCtcBasis,
} from '@/lib/hr-ctc';
import { useHrCtcBasis } from '@/lib/hr-ctc-basis-store';
import { HrControlledField, useHrFormFields } from './hr-fields';
import {
  HR_DIALOG_FIELD,
  HR_DIALOG_PRIMARY,
  HrDialogAsideCard,
  HrDialogHint,
  HrDialogProfile,
  HrDialogSection,
  HrDialogSections,
  HrGlanceRow,
  HrThemedDialog,
} from './hr-dialog-kit';
import { HrDeleteButton } from './hr-delete-button';
import { HrAdornedInput } from './hr-form-kit';
import {
  HrAlertNotice,
  HrDataList,
  HrEmptyState,
  HrField,
  HrLoader,
  SensitiveCtc,
  hrBadgeTone,
  type HrListColumn,
} from './hr-ui';
import { useHrCollection, useHrConfig, useHrPermissions } from './use-hr-config';
import { HR_PURPLE, HrHeroBanner } from './hr-hero';
import { useSelectionRoundGate } from './selection-round-gate';
import { StatusBadge } from '@/components/shared/status-badge';
import { TableCard } from '@/components/shared/table-card';

/**
 * Selection proposals and compensation approvals — spec sections 27 and 28.
 *
 * The two live on one screen because they are one decision seen from two sides: HR proposes a
 * number, and where that number breaches the grade band the chain has to clear it before an offer
 * can exist (control rule 63.5). Splitting them across screens is how a proposal sits for a week
 * with nobody realising it is waiting on them.
 *
 * Every CTC figure here routes through `SensitiveCtc`, so a screen that a project HOD can open
 * shows them the selection without showing them the salary (control rule 63.12).
 */

export default function SelectionPanel({
  requirementId,
  embedded = false,
}: {
  requirementId?: string;
  embedded?: boolean;
}) {
  const { toast } = useToast();
  const { settings, actor, users, loading: configLoading } = useHrConfig();
  const permissions = useHrPermissions();
  const { rows: proposals, loading } = useHrCollection<SelectionProposal>(HR_COLLECTIONS.selectionProposals);
  const { rows: approvals } = useHrCollection<CompensationApproval>(HR_COLLECTIONS.compensationApprovals);
  const { rows: applications } = useHrCollection<CandidateApplication>(HR_COLLECTIONS.applications);
  const { rows: candidates } = useHrCollection<Candidate>(HR_COLLECTIONS.candidates);
  const { rows: requirements } = useHrCollection<HrRequirement>(HR_COLLECTIONS.requirements);

  const [proposeFor, setProposeFor] = useState<CandidateApplication | null>(null);
  const [decideOn, setDecideOn] = useState<{ approval: CompensationApproval; action: 'Approve' | 'Reject' } | null>(null);
  const [enterCtcFor, setEnterCtcFor] = useState<SelectionProposal | null>(null);

  /** HR Settings › Approvals › Compensation approval. Off, HR enters the CTC itself. */
  const compensationApprovalOn = settings.compensation.approvalEnabled !== false;
  const canEnterCtc = permissions.can('Add', 'Selection') || permissions.can('Edit', 'Selection');

  const scoped = useMemo(
    () =>
      proposals
        .filter(proposal => (requirementId ? proposal.requirementId === requirementId : true))
        .sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0)),
    [proposals, requirementId],
  );

  /**
   * Candidates who have cleared interviews and have no proposal yet (spec section 27) — including
   * anyone moved to Selected or Compensation approval on the board, who still needs a CTC.
   */
  const readyForSelection = useMemo(() => {
    const withProposal = new Set(proposals.map(proposal => proposal.applicationId));
    return applications
      .filter(application => (requirementId ? application.requirementId === requirementId : true))
      .filter(application =>
        ['SHORTLISTED', 'INTERVIEW_1', 'INTERVIEW_2', 'FINAL_INTERVIEW', 'SELECTED', 'COMPENSATION_APPROVAL'].includes(application.stage),
      )
      .filter(application => !withProposal.has(application.id));
  }, [applications, proposals, requirementId]);

  /** Proposals still waiting on an approval raised before compensation approval was switched off. */
  const waitingOnRetiredApproval = useMemo(
    () => (compensationApprovalOn ? [] : scoped.filter(proposal => proposal.status === 'PENDING_COMPENSATION_APPROVAL')),
    [compensationApprovalOn, scoped],
  );

  /** Compensation approvals waiting on the signed-in user. */
  const myApprovals = useMemo(
    () =>
      approvals.filter(
        approval =>
          approval.status === 'PENDING' &&
          (approval.pendingApproverIds || []).includes(actor?.userId || '') &&
          (requirementId ? approval.requirementId === requirementId : true),
      ),
    [approvals, actor, requirementId],
  );

  const columns: Array<HrListColumn<SelectionProposal>> = [
    {
      header: 'Candidate',
      mobile: 'title',
      cell: row => (
        <Link href={`/hr/candidates/${row.candidateId}`} className="font-medium text-slate-800 hover:text-indigo-700 hover:underline">
          {row.candidateName}
        </Link>
      ),
    },
    {
      header: 'Requirement',
      mobile: 'title',
      className: requirementId ? 'hidden' : undefined,
      cell: row => (
        <Link href={`/hr/requirements/${row.requirementId}`} className="text-xs text-muted-foreground hover:underline">
          {row.requirementNumber} · {row.designation}
        </Link>
      ),
    },
    { header: 'Grade', className: 'hidden lg:table-cell', cell: row => row.grade },
    {
      header: 'Current',
      align: 'right',
      className: 'hidden xl:table-cell',
      cell: row => <SensitiveCtc value={row.currentCtc} canView={permissions.canViewSalary} />,
    },
    {
      header: 'Proposed',
      align: 'right',
      cell: row => <SensitiveCtc value={row.proposedCtc} canView={permissions.canViewSalary} />,
    },
    {
      header: 'Increase',
      align: 'right',
      className: 'hidden lg:table-cell',
      cell: row =>
        permissions.canViewSalary && row.increasePercent ? (
          <span className="inline-flex items-center gap-1 tabular-nums">
            <TrendingUp className="h-3 w-3 text-emerald-600" />
            {row.increasePercent}%
          </span>
        ) : (
          '—'
        ),
    },
    {
      header: 'Variance',
      align: 'right',
      cell: row =>
        row.ctcAboveBand ? (
          <StatusBadge tone="warning" className="tabular-nums">+{row.ctcVariancePercent}%</StatusBadge>
        ) : (
          <span className="text-xs text-muted-foreground">In band</span>
        ),
    },
    {
      header: 'Panel',
      className: 'hidden xl:table-cell',
      cell: row => (
        <span className="inline-flex items-center gap-1.5">
          {row.interviewScore ? `${row.interviewScore}/5` : '—'}
          {row.hasDissent && <StatusBadge tone="danger">dissent</StatusBadge>}
        </span>
      ),
    },
    { header: 'Joining', className: 'hidden lg:table-cell', cell: row => row.proposedJoiningDate || '—' },
    {
      header: 'Status',
      mobile: 'aside',
      cell: row => (
        <StatusBadge status={row.status} tone={hrBadgeTone(row.status)}>
          {hrStatusLabel(row.status)}
        </StatusBadge>
      ),
    },
    {
      header: 'Actions',
      mobile: 'footer',
      cell: row => {
        const approval = approvals.find(entry => entry.id === row.compensationApprovalId);
        const mine = approval && approval.status === 'PENDING' && (approval.pendingApproverIds || []).includes(actor?.userId || '');
        const canCreateOffer = row.status === 'APPROVED' && permissions.can('Add', 'Offers');
        // Approval switched off: HR sets the CTC itself, including on proposals still waiting on
        // an approval raised before the switch.
        const entry = !compensationApprovalOn && canEnterCtc && COMPENSATION_ENTRY_STATUSES.includes(row.status);
        if (!entry && (!mine || !approval) && !canCreateOffer && !permissions.can('Delete', 'Selection')) {
          return <span className="text-xs text-muted-foreground">—</span>;
        }
        return (
          <div className="flex flex-wrap gap-1.5">
            {entry ? (
              <Button
                size="sm"
                variant={row.status === 'APPROVED' ? 'outline' : 'default'}
                className="gap-1"
                onClick={() => setEnterCtcFor(row)}
              >
                <IndianRupee className="h-3.5 w-3.5" /> {row.status === 'APPROVED' ? 'Edit CTC' : 'Enter CTC'}
              </Button>
            ) : (
              mine &&
              approval && (
                <>
                  <Button size="sm" className="gap-1" onClick={() => setDecideOn({ approval, action: 'Approve' })}>
                    <Check className="h-3.5 w-3.5" /> Approve
                  </Button>
                  <Button size="sm" variant="outline" className="gap-1 text-rose-700" onClick={() => setDecideOn({ approval, action: 'Reject' })}>
                    <X className="h-3.5 w-3.5" />
                  </Button>
                </>
              )
            )}
            {canCreateOffer && (
              <Button asChild size="sm" variant="outline">
                <Link href={`/hr/offers?proposal=${row.id}`}>Create offer</Link>
              </Button>
            )}
            <HrDeleteButton kind="selection" id={row.id} name={row.proposalNumber} />
          </div>
        );
      },
    },
  ];

  if (loading || configLoading) return <HrLoader label="Loading selections…" />;

  return (
    <div>
      {!embedded && (
        <HrHeroBanner
          eyebrow="PEOPLE & CULTURE · RECRUITMENT"
          title="Selection & Compensation"
          subtitle="Raise selection proposals and clear compensation approvals before an offer."
          actions={
            permissions.can('Add', 'Selection') &&
            readyForSelection.length > 0 && (
              <Button className="gap-2 text-white" style={{ background: HR_PURPLE }} onClick={() => setProposeFor(readyForSelection[0])}>
                <BadgeCheck className="h-4 w-4" /> Select Candidate
              </Button>
            )
          }
        />
      )}

      {myApprovals.length > 0 && (
        <div className="mb-3">
          <HrAlertNotice tone="amber" title="Awaiting your compensation approval">
            {myApprovals.length} {myApprovals.length === 1 ? 'proposal needs' : 'proposals need'} your decision. Each row
            below carries the Approve and Reject actions.
          </HrAlertNotice>
        </div>
      )}

      {waitingOnRetiredApproval.length > 0 && canEnterCtc && (
        <div className="mb-3">
          <HrAlertNotice tone="amber" title="Waiting on an approval that is now switched off">
            {waitingOnRetiredApproval.length === 1
              ? `${waitingOnRetiredApproval[0].candidateName} is still waiting on a compensation approval raised before it was switched off. Use Enter CTC on their row to set the CTC and make them ready for an offer.`
              : `${waitingOnRetiredApproval.length} candidates are still waiting on compensation approvals raised before they were switched off. Use Enter CTC on their rows to set the CTC and make them ready for an offer.`}
          </HrAlertNotice>
        </div>
      )}

      {/* Candidates who cleared interviews but have no proposal — the actual next action here. */}
      {permissions.can('Add', 'Selection') && readyForSelection.length > 0 && (
        <div className="mb-3 rounded-lg border border-emerald-200 bg-emerald-50/60 p-3">
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-emerald-800">Ready for selection</p>
          <div className="flex flex-wrap gap-2">
            {readyForSelection.slice(0, 8).map(application => (
              <Button key={application.id} size="sm" variant="outline" className="gap-1.5 bg-white" onClick={() => setProposeFor(application)}>
                <BadgeCheck className="h-3.5 w-3.5" /> {application.candidateName}
                {application.latestInterviewScore ? (
                  <span className="text-[10px] text-muted-foreground">{application.latestInterviewScore}/5</span>
                ) : null}
              </Button>
            ))}
          </div>
        </div>
      )}

      <TableCard title="Selection proposals" count={scoped.length} noun="proposal">
        <div className="p-3 sm:p-0">
          <HrDataList
            frameless
            rows={scoped}
            columns={columns}
            empty={
              <HrEmptyState
                icon={BadgeCheck}
                title="No selection proposals yet"
                description="Once a candidate clears the interview rounds, raise a selection proposal with the recommended CTC."
              />
            }
          />
        </div>
      </TableCard>

      <ProposalDialog
        application={proposeFor}
        candidates={candidates}
        requirements={requirements}
        settings={settings}
        actor={actor}
        onClose={() => setProposeFor(null)}
      />

      {enterCtcFor && (
        <CompensationEntryDialog
          key={enterCtcFor.id}
          proposal={enterCtcFor}
          settings={settings}
          actor={actor}
          onClose={() => setEnterCtcFor(null)}
        />
      )}

      <CompensationDecisionDialog
        target={decideOn}
        users={users}
        settings={settings}
        actor={actor}
        onClose={() => setDecideOn(null)}
        onDone={message => {
          setDecideOn(null);
          toast({ title: message });
        }}
      />
    </div>
  );
}

/* ------------------------------------------------------------------------------------------------
 * Selection proposal (spec section 27)
 * ---------------------------------------------------------------------------------------------- */

function ProposalDialog({
  application,
  candidates,
  requirements,
  settings,
  actor,
  onClose,
}: {
  application: CandidateApplication | null;
  candidates: Candidate[];
  requirements: HrRequirement[];
  /** Passed down rather than read again: each `useHrConfig` call reloads the reference data. */
  settings: HrSettings;
  actor: HrActor | null;
  onClose: () => void;
}) {
  const { toast } = useToast();
  const router = useRouter();
  const permissions = useHrPermissions();
  const fields = useHrFormFields(settings, SELECTION_PROPOSAL_FORM);
  // Typed in the basis HR Settings › Compensation chose; everything below works on the annual figure.
  const ctcBasis = useHrCtcBasis();
  const [proposedCtc, setProposedCtc] = useState('');
  const [proposedJoiningDate, setProposedJoiningDate] = useState('');
  const [noticePeriodDays, setNoticePeriodDays] = useState('');
  const [relocationRequired, setRelocationRequired] = useState(false);
  const [relocationSupport, setRelocationSupport] = useState('');
  const [specialConditions, setSpecialConditions] = useState('');
  const [saving, setSaving] = useState(false);
  // Planned interview rounds not done: warned (tick to continue) or stopped (selection-round-gate.tsx).
  const roundGate = useSelectionRoundGate(application, settings);

  const candidate = candidates.find(row => row.id === application?.candidateId) || null;
  const requirement = requirements.find(row => row.id === application?.requirementId) || null;

  const band = requirement ? ctcBandForGrade(settings, requirement.grade) : { min: 0, max: 0 };
  const bandMin = requirement?.budget?.bandMin ?? band.min;
  const bandMax = requirement?.budget?.bandMax ?? band.max;
  const proposedAnnual = ctcToAnnual(proposedCtc, ctcBasis);

  const evaluation = useMemo(
    () =>
      evaluateCtcAgainstBand({
        proposedCtc: proposedAnnual,
        bandMin,
        bandMax,
        tolerancePercent: settings.compensation.tolerancePercent,
      }),
    [proposedAnnual, bandMin, bandMax, settings.compensation.tolerancePercent],
  );

  const increase = ctcIncreasePercent(candidate?.currentCtc, proposedAnnual);

  /** Off in HR Settings, an above-band proposal is flagged but approved at the proposed CTC. */
  const compensationApprovalOn = settings.compensation.approvalEnabled !== false;
  const approvalChain = (settings.compensation.approvalStages || [])
    .map(stage => stage.label || HR_APPROVAL_STAGE_LABELS[stage.key] || stage.key)
    .join(' → ');
  const relocation = fields.field('relocationRequired');
  // Approval off, the figure is the final CTC rather than a proposal — said so unless HR renamed it.
  const ctcSetting = fields.field('proposedCtc');
  const ctcField =
    !compensationApprovalOn && ctcSetting.label === ctcLabelInBasis(PROPOSED_CTC_DEFAULT_LABEL, ctcBasis)
      ? { ...ctcSetting, label: ctcLabelInBasis('Annual CTC', ctcBasis) }
      : ctcSetting;

  /** The first required field left empty, checked again on save; shown in the footer as it is filled in. */
  const gap = fields.missing({
    proposedJoiningDate,
    noticePeriodDays,
    relocationRequired,
    // Only asked for when relocation is ticked.
    ...(relocationRequired ? { relocationSupport } : {}),
    specialConditions,
  });
  const ctcMissing = !(proposedAnnual > 0);

  const submit = async () => {
    if (!actor || !application || roundGate.blocked) return;
    if (gap) {
      toast({ title: 'Could not raise the proposal', description: `${gap} is required.`, variant: 'destructive' });
      return;
    }
    setSaving(true);
    try {
      const result = await createSelectionProposal(
        {
          applicationId: application.id,
          proposedCtc: proposedAnnual,
          proposedJoiningDate,
          noticePeriodDays: Number(noticePeriodDays) || undefined,
          relocationRequired,
          relocationSupport,
          specialConditions,
          acknowledgedPendingRounds: roundGate.acknowledged,
        },
        actor,
      );
      const canOffer = !result.requiresCompensationApproval && permissions.can('Add', 'Offers');
      toast({
        title: result.requiresCompensationApproval ? 'Candidate selected' : 'Ready for offer',
        description: result.requiresCompensationApproval
          ? 'Compensation approval has been raised; the offer stays locked until it clears.'
          : !compensationApprovalOn
            ? `${application.candidateName} is selected at ${ctcText(proposedAnnual, ctcBasis)}${
                evaluation.requiresApproval ? ', flagged as above band' : ''
              }.`
            : 'The proposal is within band — you can create the offer now.',
        action: canOffer ? (
          <ToastAction altText="Create offer" onClick={() => router.push(`/hr/offers?proposal=${result.id}`)}>
            Create offer
          </ToastAction>
        ) : undefined,
      });
      setProposedCtc('');
      onClose();
    } catch (error) {
      toast({
        title: 'Could not raise the proposal',
        description: error instanceof HrControlError || error instanceof Error ? error.message : 'Something went wrong.',
        variant: 'destructive',
      });
    } finally {
      setSaving(false);
    }
  };

  if (!application) return null;

  const tolerance = Number(settings.compensation.tolerancePercent) || 0;

  return (
    <HrThemedDialog
      open
      onOpenChange={open => !open && onClose()}
      eyebrow="PEOPLE & CULTURE · RECRUITMENT"
      title={`${compensationApprovalOn ? 'Selection proposal' : 'Select & set CTC'} — ${application.candidateName}`}
      subtitle={
        <>
          {application.requirementNumber} · {requirement?.designation} · {requirement?.grade}
        </>
      }
      size="lg"
      preventClose={saving}
      message={
        ctcMissing
          ? `${ctcField.label} is required.`
          : roundGate.blockedMessage
            ? roundGate.blockedMessage
            : gap
              ? `${gap} is required.`
              : compensationApprovalOn
                ? 'Ready to raise the proposal.'
                : 'Ready: once saved, the candidate is ready for an offer.'
      }
      messageTone={ctcMissing || gap || roundGate.blockedMessage ? 'warn' : 'ok'}
      actions={
        <>
          <Button variant="outline" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={saving || ctcMissing || roundGate.blocked} className={cn('gap-2', HR_DIALOG_PRIMARY)}>
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}
            {compensationApprovalOn ? 'Raise proposal' : 'Save — ready for offer'}
          </Button>
        </>
      }
      aside={
        <>
          <HrDialogProfile
            name={application.candidateName}
            line={[requirement?.designation, requirement?.grade].filter(Boolean).join(' · ')}
          />
          <HrDialogAsideCard title="At a glance">
            <HrGlanceRow label="Current CTC" value={<SensitiveCtc value={candidate?.currentCtc} canView={permissions.canViewSalary} />} />
            <HrGlanceRow label="Expected CTC" value={<SensitiveCtc value={candidate?.expectedCtc} canView={permissions.canViewSalary} />} />
            <HrGlanceRow
              label="Budgeted CTC"
              value={<SensitiveCtc value={requirement?.budget?.expectedCtc} canView={permissions.canViewSalary} />}
            />
            <HrGlanceRow
              label="Approved band"
              value={permissions.canViewSalary && bandMax > 0 ? ctcRangeText(bandMin, bandMax, ctcBasis) : '₹ ••••'}
            />
            <HrGlanceRow label="Interview score" value={application.latestInterviewScore ? `${application.latestInterviewScore}/5` : undefined} />
            <HrGlanceRow label="Panel recommendation" value={application.panelRecommendation} />
            <HrGlanceRow label="Notice period" value={candidate?.noticePeriodDays ? `${candidate.noticePeriodDays} days` : undefined} />
            <HrGlanceRow label="Source" value={application.source} />
          </HrDialogAsideCard>
          <HrDialogHint>
            {compensationApprovalOn
              ? `A CTC ${tolerance > 0 ? `more than ${tolerance}% ` : ''}above the approved band needs compensation approval${
                  approvalChain ? ` (${approvalChain})` : ''
                }; the offer stays locked until it clears.`
              : 'Compensation approval is switched off, so this CTC is final: once saved, the candidate is ready for an offer.'}
          </HrDialogHint>
        </>
      }
    >
      {roundGate.notice}
      {application.panelRecommendation === 'Not Recommended' && (
        <HrAlertNotice tone="rose" title="Panel did not recommend">
          The interview panel did not recommend this candidate. Selecting them anyway is possible, but
          the panel&apos;s view stays on the record.
        </HrAlertNotice>
      )}

      <HrDialogSections>
        <HrDialogSection tone="violet" icon={IndianRupee} title="Compensation" columns={1}>
          <HrControlledField
            setting={ctcField}
            tip={
              compensationApprovalOn
                ? undefined
                : 'Compensation approval is switched off in HR Settings › Approvals, so this CTC is final: once saved, the candidate is ready for an offer.'
            }
          >
            <div className="mt-1.5">
              <HrAdornedInput
                prefix="₹"
                suffix={ctcPeriodWords(ctcBasis)}
                type="number"
                inputMode="decimal"
                className={HR_DIALOG_FIELD}
                value={proposedCtc}
                onChange={event => setProposedCtc(event.target.value)}
              />
            </div>
            <CtcHint annual={proposedAnnual} basis={ctcBasis} currentCtc={candidate?.currentCtc} increase={increase} />
          </HrControlledField>

          {proposedAnnual > 0 && bandMax > 0 && (
            evaluation.requiresApproval && !compensationApprovalOn ? (
              <HrAlertNotice tone="amber" title="Above band">
                The proposed CTC is {evaluation.variancePercent}% above the approved band. The proposal will be
                flagged as above band but approved at the proposed CTC, because compensation approval is
                switched off in HR Settings.
              </HrAlertNotice>
            ) : evaluation.requiresApproval ? (
              <HrAlertNotice tone="rose" title="Compensation approval required">
                {evaluation.message} The offer stays locked until{' '}
                {approvalChain ? `${approvalChain} ${approvalChain.includes('→') ? 'have' : 'has'} cleared it.` : 'compensation approval clears it.'}
              </HrAlertNotice>
            ) : (
              <HrAlertNotice tone="emerald" title="Within band">
                {evaluation.message} No compensation approval is needed.
              </HrAlertNotice>
            )
          )}
        </HrDialogSection>

        <HrDialogSection
          tone="blue"
          icon={CalendarClock}
          title="Joining terms"
          hidden={
            !fields.shows('proposedJoiningDate') &&
            !fields.shows('noticePeriodDays') &&
            !relocation.visible &&
            !relocationRequired &&
            !fields.shows('specialConditions')
          }
        >
          <HrControlledField setting={fields.field('proposedJoiningDate')}>
            <Input type="date" className={FIELD} value={proposedJoiningDate} onChange={event => setProposedJoiningDate(event.target.value)} />
          </HrControlledField>
          <HrControlledField
            setting={fields.field('noticePeriodDays')}
            tip="Left blank, the candidate’s notice period on their record is used."
          >
            <Input
              type="number"
              inputMode="decimal"
              className={FIELD}
              value={noticePeriodDays}
              onChange={event => setNoticePeriodDays(event.target.value)}
              placeholder={candidate?.noticePeriodDays ? String(candidate.noticePeriodDays) : ''}
            />
          </HrControlledField>
          {relocation.visible && (
            <div className="flex items-end">
              <div className="flex items-center gap-1 pb-2">
                <label className="flex items-center gap-2">
                  <Checkbox checked={relocationRequired} onCheckedChange={value => setRelocationRequired(value === true)} />
                  <span className="text-sm">{relocation.label}</span>
                </label>
                {relocation.help ? <InfoTip label={`About “${relocation.label}”`}>{relocation.help}</InfoTip> : null}
              </div>
            </div>
          )}
          {relocationRequired && (
            <HrControlledField setting={fields.field('relocationSupport')} className="sm:col-span-2">
              <Input className={FIELD} value={relocationSupport} onChange={event => setRelocationSupport(event.target.value)} />
            </HrControlledField>
          )}
          <HrControlledField setting={fields.field('specialConditions')} className="sm:col-span-2">
            <Textarea rows={2} className={FIELD} value={specialConditions} onChange={event => setSpecialConditions(event.target.value)} />
          </HrControlledField>
        </HrDialogSection>
      </HrDialogSections>
    </HrThemedDialog>
  );
}

/** Inputs under an `HrControlledField` label: the dialog design's field, set off from the label. */
const FIELD = cn(HR_DIALOG_FIELD, 'mt-1.5');

const PROPOSED_CTC_DEFAULT_LABEL = SELECTION_PROPOSAL_FORM.fields.find(field => field.key === 'proposedCtc')?.label || '';

/** The same CTC in the other basis, and the change over the current CTC, under a CTC input. */
function CtcHint({
  annual,
  basis,
  currentCtc,
  increase,
}: {
  annual: number;
  basis: HrCtcBasis;
  currentCtc?: number;
  increase: number;
}) {
  if (!(annual > 0)) return null;
  return (
    <p className="mt-1 text-[11px] text-muted-foreground tabular-nums">
      {basis === 'monthly' ? `${hrCurrency(annual)} a year` : `${hrCurrency(Math.round(annual / 12))} a month`}
      {currentCtc ? ` · ${increase >= 0 ? 'increase' : 'decrease'} of ${Math.abs(increase)}% over the current CTC` : ''}
    </p>
  );
}

/* ------------------------------------------------------------------------------------------------
 * CTC entered by HR — compensation approval switched off
 * ---------------------------------------------------------------------------------------------- */

function CompensationEntryDialog({
  proposal,
  settings,
  actor,
  onClose,
}: {
  proposal: SelectionProposal;
  settings: HrSettings;
  actor: HrActor | null;
  onClose: () => void;
}) {
  const { toast } = useToast();
  const router = useRouter();
  const permissions = useHrPermissions();
  // Typed in the basis HR Settings › Compensation chose; saved as the annual figure.
  const ctcBasis = useHrCtcBasis();
  const [annualCtc, setAnnualCtc] = useState(() => ctcInputText(proposal.proposedCtc, ctcBasis));
  const [joiningDate, setJoiningDate] = useState(proposal.proposedJoiningDate || '');
  const [remarks, setRemarks] = useState('');
  const [saving, setSaving] = useState(false);

  const annual = ctcFromInputText(annualCtc, ctcBasis, proposal.proposedCtc) || 0;
  const evaluation = evaluateCtcAgainstBand({
    proposedCtc: annual,
    bandMin: proposal.bandMin,
    bandMax: proposal.bandMax,
    tolerancePercent: settings.compensation.tolerancePercent,
  });
  const increase = ctcIncreasePercent(proposal.currentCtc, annual);
  const bandMax = proposal.bandMax || 0;

  const submit = async () => {
    if (!actor) return;
    setSaving(true);
    try {
      const result = await enterCompensation(
        proposal.id,
        { annualCtc: annual, proposedJoiningDate: joiningDate, remarks },
        actor,
      );
      toast({
        title: 'Ready for offer',
        description: `${proposal.candidateName}: CTC set at ${ctcText(annual, ctcBasis)}${
          result.closedApproval ? '; the pending approval was withdrawn' : ''
        }.`,
        action: permissions.can('Add', 'Offers') ? (
          <ToastAction altText="Create offer" onClick={() => router.push(`/hr/offers?proposal=${proposal.id}`)}>
            Create offer
          </ToastAction>
        ) : undefined,
      });
      onClose();
    } catch (error) {
      toast({
        title: 'Could not save the CTC',
        description: error instanceof HrControlError || error instanceof Error ? error.message : 'Something went wrong.',
        variant: 'destructive',
      });
    } finally {
      setSaving(false);
    }
  };

  const ctcMissing = !(annual > 0);

  return (
    <HrThemedDialog
      open
      onOpenChange={open => !open && onClose()}
      eyebrow="PEOPLE & CULTURE · RECRUITMENT"
      title={`Set CTC — ${proposal.candidateName}`}
      subtitle={
        <>
          {proposal.requirementNumber} · {proposal.designation} · {proposal.grade}
        </>
      }
      size="md"
      preventClose={saving}
      message={ctcMissing ? `${ctcLabelInBasis('Annual CTC', ctcBasis)} is required.` : `Ready: once saved, ${proposal.candidateName} is ready for an offer.`}
      messageTone={ctcMissing ? 'warn' : 'ok'}
      actions={
        <>
          <Button variant="outline" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={saving || ctcMissing} className={cn('gap-2', HR_DIALOG_PRIMARY)}>
            {saving && <Loader2 className="h-4 w-4 animate-spin" />} Save — ready for offer
          </Button>
        </>
      }
    >
      {proposal.status === 'PENDING_COMPENSATION_APPROVAL' && (
        <HrAlertNotice tone="amber" title="An approval is still pending">
          This proposal was sent for compensation approval before it was switched off. Saving withdraws that approval and
          sets the CTC below instead.
        </HrAlertNotice>
      )}
      {proposal.status === 'REJECTED' && (
        <HrAlertNotice tone="rose" title="The earlier figure was rejected">
          {proposal.rejectionReason ? `The approvers rejected it: “${proposal.rejectionReason}”. ` : 'The approvers rejected it. '}
          Compensation approval is now switched off, so saving sets the CTC below.
        </HrAlertNotice>
      )}

      <HrDialogSections>
        <HrDialogSection tone="blue" icon={Wallet} title="On record" columns={1}>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <HrField label="Current CTC">
              <SensitiveCtc value={proposal.currentCtc} canView={permissions.canViewSalary} />
            </HrField>
            <HrField label="Expected CTC">
              <SensitiveCtc value={proposal.expectedCtc} canView={permissions.canViewSalary} />
            </HrField>
            <HrField label="Budgeted CTC">
              <SensitiveCtc value={proposal.budgetedCtc} canView={permissions.canViewSalary} />
            </HrField>
            <HrField label="Approved band">
              {permissions.canViewSalary && bandMax > 0 ? ctcRangeText(proposal.bandMin || 0, bandMax, ctcBasis) : '—'}
            </HrField>
          </div>
        </HrDialogSection>

        <HrDialogSection tone="violet" icon={IndianRupee} title="Compensation">
          <div className="min-w-0">
            <label className="mb-1 flex items-center gap-1 text-xs font-medium text-slate-700">
              {ctcLabelInBasis('Annual CTC', ctcBasis)} <span className="text-rose-600">*</span>
              <InfoTip label="About this CTC">
                Compensation approval is switched off in HR Settings › Approvals, so this CTC is final. It is what the offer
                carries, and an offer cannot go above it.
              </InfoTip>
            </label>
            <HrAdornedInput
              prefix="₹"
              suffix={ctcPeriodWords(ctcBasis)}
              type="number"
              inputMode="decimal"
              autoFocus
              className={HR_DIALOG_FIELD}
              value={annualCtc}
              onChange={event => setAnnualCtc(event.target.value)}
            />
            <CtcHint annual={annual} basis={ctcBasis} currentCtc={proposal.currentCtc} increase={increase} />
          </div>
          <div className="min-w-0">
            <label className="mb-1 block text-xs font-medium text-slate-700">Proposed joining date</label>
            <Input type="date" className={HR_DIALOG_FIELD} value={joiningDate} onChange={event => setJoiningDate(event.target.value)} />
          </div>
          <div className="min-w-0 sm:col-span-2">
            <label className="mb-1 block text-xs font-medium text-slate-700">Note (optional)</label>
            <Textarea
              rows={2}
              className={HR_DIALOG_FIELD}
              value={remarks}
              onChange={event => setRemarks(event.target.value)}
              placeholder="For example, matched the candidate’s counter-offer"
            />
          </div>

          {annual > 0 && bandMax > 0 && (
            <div className="sm:col-span-2">
              {evaluation.withinBand ? (
                <HrAlertNotice tone="emerald" title="Within band">{evaluation.message}</HrAlertNotice>
              ) : (
                <HrAlertNotice tone="amber" title={evaluation.severity}>
                  {evaluation.requiresApproval ? `CTC exceeds the approved band by ${evaluation.variancePercent}%.` : evaluation.message} This is recorded
                  on the proposal; no approval is needed while compensation approval is off.
                </HrAlertNotice>
              )}
            </div>
          )}
        </HrDialogSection>
      </HrDialogSections>
    </HrThemedDialog>
  );
}

/* ------------------------------------------------------------------------------------------------
 * Compensation decision (spec section 28)
 * ---------------------------------------------------------------------------------------------- */

function CompensationDecisionDialog({
  target,
  users,
  settings,
  actor,
  onClose,
  onDone,
}: {
  target: { approval: CompensationApproval; action: 'Approve' | 'Reject' } | null;
  users: Array<{ id: string; name: string; role?: string }>;
  settings: HrSettings;
  actor: HrActor | null;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const { toast } = useToast();
  const permissions = useHrPermissions();
  const fields = useHrFormFields(settings, COMPENSATION_DECISION_FORM);
  // An approved figure is typed in the basis HR Settings › Compensation chose.
  const ctcBasis = useHrCtcBasis();
  const [approvedCtc, setApprovedCtc] = useState('');
  const [remarks, setRemarks] = useState('');
  const [saving, setSaving] = useState(false);

  if (!target) return null;
  const { approval, action } = target;

  // A rejection is recorded with its reason, so on Reject the remarks are shown and required whatever HR set.
  const remarksSetting =
    action === 'Reject' ? { ...fields.field('remarks'), visible: true, required: true } : fields.field('remarks');
  /** On Approve, the first required field left empty (checked again on save); a rejection needs its reason. */
  const approveGap = action === 'Approve' ? fields.missing({ approvedCtc, remarks }) : null;
  const reasonMissing = action === 'Reject' && !remarks.trim();

  const submit = async () => {
    if (!actor) return;
    if (approveGap) {
      toast({ title: 'Could not record the decision', description: `${approveGap} is required.`, variant: 'destructive' });
      return;
    }
    setSaving(true);
    try {
      const result = await actOnCompensationApproval(approval.id, action, actor, {
        approvedCtc: ctcFromInputText(approvedCtc, ctcBasis, approval.proposedCtc),
        remarks,
        context: { roleByUserId: Object.fromEntries(users.map(row => [row.id, row.role || ''])) },
      });
      onDone(
        action === 'Reject'
          ? 'Compensation rejected'
          : result.status === 'APPROVED'
            ? 'Compensation approved — the offer can now be created'
            : `Approved; now with ${result.stageLabel}`,
      );
      setApprovedCtc('');
      setRemarks('');
    } catch (error) {
      toast({
        title: 'Could not record the decision',
        description: error instanceof HrControlError || error instanceof Error ? error.message : 'Something went wrong.',
        variant: 'destructive',
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <HrThemedDialog
      open
      onOpenChange={open => !open && onClose()}
      eyebrow="PEOPLE & CULTURE · APPROVALS"
      title={`${action === 'Approve' ? 'Approve compensation' : 'Reject compensation'} — ${approval.candidateName}`}
      subtitle={
        <>
          {approval.currentStageLabel} · proposed{' '}
          {permissions.canViewSalary ? ctcText(approval.proposedCtc, ctcBasis) : '₹ ••••'}
          {approval.variancePercent ? ` · ${approval.variancePercent}% above band` : ''}
        </>
      }
      size="sm"
      preventClose={saving}
      message={reasonMissing ? `${remarksSetting.label} is required.` : approveGap ? `${approveGap} is required.` : undefined}
      messageTone="warn"
      actions={
        <>
          <Button variant="outline" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button
            variant={action === 'Reject' ? 'destructive' : 'default'}
            onClick={submit}
            disabled={saving || reasonMissing}
            className={cn('gap-2', action === 'Approve' && HR_DIALOG_PRIMARY)}
          >
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : action === 'Reject' ? <ThumbsDown className="h-4 w-4" /> : <Check className="h-4 w-4" />}
            {action}
          </Button>
        </>
      }
    >
      <HrDialogSections>
        <HrDialogSection tone="blue" icon={Wallet} title="The figures">
          <HrField label="Proposed">
            <SensitiveCtc value={approval.proposedCtc} canView={permissions.canViewSalary} />
          </HrField>
          <HrField label="Budgeted">
            <SensitiveCtc value={approval.budgetedCtc} canView={permissions.canViewSalary} />
          </HrField>
          <HrField label="Band maximum">
            <SensitiveCtc value={approval.bandMax} canView={permissions.canViewSalary} />
          </HrField>
          <HrField label="Variance">{approval.variancePercent ? `+${approval.variancePercent}%` : '—'}</HrField>
        </HrDialogSection>

        <HrDialogSection
          tone={action === 'Reject' ? 'rose' : 'mint'}
          icon={action === 'Reject' ? ThumbsDown : Check}
          title="Your decision"
          columns={1}
          hidden={!(action === 'Approve' && fields.shows('approvedCtc')) && !remarksSetting.visible}
        >
          {action === 'Approve' && (
            <HrControlledField
              setting={fields.field('approvedCtc')}
              tip="Leave blank to approve the proposed figure. You may approve a lower amount, but not a higher one."
            >
              <Input
                type="number"
                inputMode="decimal"
                className={FIELD}
                value={approvedCtc}
                onChange={event => setApprovedCtc(event.target.value)}
                placeholder={ctcInputText(approval.proposedCtc, ctcBasis)}
              />
            </HrControlledField>
          )}

          <HrControlledField setting={remarksSetting}>
            <Textarea rows={3} className={FIELD} value={remarks} onChange={event => setRemarks(event.target.value)} />
          </HrControlledField>
        </HrDialogSection>
      </HrDialogSections>
    </HrThemedDialog>
  );
}
