'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { BadgeCheck, Check, Loader2, ThumbsDown, TrendingUp, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/hooks/use-toast';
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
  HrControlError,
  actOnCompensationApproval,
  createSelectionProposal,
  ctcBandForGrade,
  type HrActor,
} from '@/lib/hr-requirement-service';
import { COMPENSATION_DECISION_FORM, SELECTION_PROPOSAL_FORM } from '@/lib/hr-fields/selection';
import { HrControlledField, useHrFormFields } from './hr-fields';
import { HrDeleteButton } from './hr-delete-button';
import {
  HrAlertNotice,
  HrDataList,
  HrEmptyState,
  HrField,
  HrLoader,
  SensitiveMoney,
  hrBadgeTone,
  hrDialog,
  type HrListColumn,
} from './hr-ui';
import { useHrCollection, useHrConfig, useHrPermissions } from './use-hr-config';
import { PageHeader } from '@/components/shared/page-header';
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
 * Every CTC figure here routes through `SensitiveMoney`, so a screen that a project HOD can open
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

  const scoped = useMemo(
    () =>
      proposals
        .filter(proposal => (requirementId ? proposal.requirementId === requirementId : true))
        .sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0)),
    [proposals, requirementId],
  );

  /** Candidates who have cleared interviews and have no proposal yet (spec section 27). */
  const readyForSelection = useMemo(() => {
    const withProposal = new Set(proposals.map(proposal => proposal.applicationId));
    return applications
      .filter(application => (requirementId ? application.requirementId === requirementId : true))
      .filter(application => ['SHORTLISTED', 'INTERVIEW_1', 'INTERVIEW_2', 'FINAL_INTERVIEW'].includes(application.stage))
      .filter(application => !withProposal.has(application.id));
  }, [applications, proposals, requirementId]);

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
      cell: row => <SensitiveMoney value={row.currentCtc} canView={permissions.canViewSalary} />,
    },
    {
      header: 'Proposed',
      align: 'right',
      cell: row => <SensitiveMoney value={row.proposedCtc} canView={permissions.canViewSalary} />,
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
        if ((!mine || !approval) && !canCreateOffer && !permissions.can('Delete', 'Selection')) {
          return <span className="text-xs text-muted-foreground">—</span>;
        }
        return (
          <div className="flex gap-1.5">
            {mine && approval ? (
              <>
                <Button size="sm" className="gap-1" onClick={() => setDecideOn({ approval, action: 'Approve' })}>
                  <Check className="h-3.5 w-3.5" /> Approve
                </Button>
                <Button size="sm" variant="outline" className="gap-1 text-rose-700" onClick={() => setDecideOn({ approval, action: 'Reject' })}>
                  <X className="h-3.5 w-3.5" />
                </Button>
              </>
            ) : (
              canCreateOffer && (
                <Button asChild size="sm" variant="outline">
                  <Link href={`/hr/offers?proposal=${row.id}`}>Create offer</Link>
                </Button>
              )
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
        <PageHeader
          title="Selection & Compensation"
          description={`${scoped.length} ${scoped.length === 1 ? 'proposal' : 'proposals'}${
            myApprovals.length ? ` · ${myApprovals.length} awaiting your approval` : ''
          }`}
          actions={
            permissions.can('Add', 'Selection') &&
            readyForSelection.length > 0 && (
              <Button className="gap-2" onClick={() => setProposeFor(readyForSelection[0])}>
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
  const permissions = useHrPermissions();
  const fields = useHrFormFields(settings, SELECTION_PROPOSAL_FORM);
  const [proposedCtc, setProposedCtc] = useState('');
  const [proposedJoiningDate, setProposedJoiningDate] = useState('');
  const [noticePeriodDays, setNoticePeriodDays] = useState('');
  const [relocationRequired, setRelocationRequired] = useState(false);
  const [relocationSupport, setRelocationSupport] = useState('');
  const [specialConditions, setSpecialConditions] = useState('');
  const [saving, setSaving] = useState(false);

  const candidate = candidates.find(row => row.id === application?.candidateId) || null;
  const requirement = requirements.find(row => row.id === application?.requirementId) || null;

  const band = requirement ? ctcBandForGrade(settings, requirement.grade) : { min: 0, max: 0 };
  const bandMin = requirement?.budget?.bandMin ?? band.min;
  const bandMax = requirement?.budget?.bandMax ?? band.max;

  const evaluation = useMemo(
    () =>
      evaluateCtcAgainstBand({
        proposedCtc: Number(proposedCtc) || 0,
        bandMin,
        bandMax,
        tolerancePercent: settings.compensation.tolerancePercent,
      }),
    [proposedCtc, bandMin, bandMax, settings.compensation.tolerancePercent],
  );

  const increase = ctcIncreasePercent(candidate?.currentCtc, Number(proposedCtc) || 0);

  /** Off in HR Settings, an above-band proposal is flagged but approved at the proposed CTC. */
  const compensationApprovalOn = settings.compensation.approvalEnabled !== false;
  const approvalChain = (settings.compensation.approvalStages || [])
    .map(stage => stage.label || HR_APPROVAL_STAGE_LABELS[stage.key] || stage.key)
    .join(' → ');
  const relocation = fields.field('relocationRequired');

  const submit = async () => {
    if (!actor || !application) return;
    const gap = fields.missing({
      proposedJoiningDate,
      noticePeriodDays,
      relocationRequired,
      // Only asked for when relocation is ticked.
      ...(relocationRequired ? { relocationSupport } : {}),
      specialConditions,
    });
    if (gap) {
      toast({ title: 'Could not raise the proposal', description: `${gap} is required.`, variant: 'destructive' });
      return;
    }
    setSaving(true);
    try {
      const result = await createSelectionProposal(
        {
          applicationId: application.id,
          proposedCtc: Number(proposedCtc) || 0,
          proposedJoiningDate,
          noticePeriodDays: Number(noticePeriodDays) || undefined,
          relocationRequired,
          relocationSupport,
          specialConditions,
        },
        actor,
      );
      toast({
        title: 'Candidate selected',
        description: result.requiresCompensationApproval
          ? 'Compensation approval has been raised; the offer stays locked until it clears.'
          : evaluation.requiresApproval && !compensationApprovalOn
            ? 'Flagged as above band and approved at the proposed CTC — you can create the offer now.'
            : 'The proposal is within band — you can create the offer now.',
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

  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent className={hrDialog.contentWide}>
        <DialogHeader className={hrDialog.header}>
          <DialogTitle>Selection proposal — {application.candidateName}</DialogTitle>
          <DialogDescription>
            {application.requirementNumber} · {requirement?.designation} · {requirement?.grade}
          </DialogDescription>
        </DialogHeader>

        <div className={hrDialog.body}>
          <div className="grid grid-cols-2 gap-3 rounded-lg border border-slate-200 bg-slate-50/70 p-3 lg:grid-cols-4">
            <HrField label="Current CTC">
              <SensitiveMoney value={candidate?.currentCtc} canView={permissions.canViewSalary} />
            </HrField>
            <HrField label="Expected CTC">
              <SensitiveMoney value={candidate?.expectedCtc} canView={permissions.canViewSalary} />
            </HrField>
            <HrField label="Budgeted CTC">
              <SensitiveMoney value={requirement?.budget?.expectedCtc} canView={permissions.canViewSalary} />
            </HrField>
            <HrField label="Approved band">
              {permissions.canViewSalary && bandMax > 0 ? `${hrCurrency(bandMin)} – ${hrCurrency(bandMax)}` : '₹ ••••'}
            </HrField>
            <HrField label="Interview score">{application.latestInterviewScore ? `${application.latestInterviewScore}/5` : '—'}</HrField>
            <HrField label="Panel recommendation">{application.panelRecommendation || '—'}</HrField>
            <HrField label="Notice period">
              {candidate?.noticePeriodDays ? `${candidate.noticePeriodDays} days` : '—'}
            </HrField>
            <HrField label="Source">{application.source}</HrField>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <HrControlledField setting={fields.field('proposedCtc')}>
              <Input type="number" inputMode="decimal" value={proposedCtc} onChange={event => setProposedCtc(event.target.value)} />
              {Number(proposedCtc) > 0 && candidate?.currentCtc ? (
                <p className="mt-1 text-[11px] text-muted-foreground">
                  {increase >= 0 ? 'Increase' : 'Decrease'} of {Math.abs(increase)}% over the current CTC.
                </p>
              ) : null}
            </HrControlledField>
            <HrControlledField setting={fields.field('proposedJoiningDate')}>
              <Input type="date" value={proposedJoiningDate} onChange={event => setProposedJoiningDate(event.target.value)} />
            </HrControlledField>
            <HrControlledField
              setting={fields.field('noticePeriodDays')}
              tip="Left blank, the candidate’s notice period on their record is used."
            >
              <Input
                type="number"
                inputMode="decimal"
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
                <Input value={relocationSupport} onChange={event => setRelocationSupport(event.target.value)} />
              </HrControlledField>
            )}
            <HrControlledField setting={fields.field('specialConditions')} className="sm:col-span-2">
              <Textarea rows={2} value={specialConditions} onChange={event => setSpecialConditions(event.target.value)} />
            </HrControlledField>
          </div>

          {Number(proposedCtc) > 0 && bandMax > 0 && (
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

          {application.panelRecommendation === 'Not Recommended' && (
            <HrAlertNotice tone="rose" title="Panel did not recommend">
              The interview panel did not recommend this candidate. Selecting them anyway is possible, but
              the panel&apos;s view stays on the record.
            </HrAlertNotice>
          )}
        </div>

        <DialogFooter className={hrDialog.footer}>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={submit} disabled={saving || !(Number(proposedCtc) > 0)} className="gap-2">
            {saving && <Loader2 className="h-4 w-4 animate-spin" />} Raise proposal
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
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
  const [approvedCtc, setApprovedCtc] = useState('');
  const [remarks, setRemarks] = useState('');
  const [saving, setSaving] = useState(false);

  if (!target) return null;
  const { approval, action } = target;

  // A rejection is recorded with its reason, so on Reject the remarks are shown and required whatever HR set.
  const remarksSetting =
    action === 'Reject' ? { ...fields.field('remarks'), visible: true, required: true } : fields.field('remarks');

  const submit = async () => {
    if (!actor) return;
    if (action === 'Approve') {
      const gap = fields.missing({ approvedCtc, remarks });
      if (gap) {
        toast({ title: 'Could not record the decision', description: `${gap} is required.`, variant: 'destructive' });
        return;
      }
    }
    setSaving(true);
    try {
      const result = await actOnCompensationApproval(approval.id, action, actor, {
        approvedCtc: approvedCtc ? Number(approvedCtc) : undefined,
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
    <Dialog open onOpenChange={onClose}>
      <DialogContent className={hrDialog.content}>
        <DialogHeader className={hrDialog.header}>
          <DialogTitle>
            {action === 'Approve' ? 'Approve compensation' : 'Reject compensation'} — {approval.candidateName}
          </DialogTitle>
          <DialogDescription>
            {approval.currentStageLabel} · proposed{' '}
            {permissions.canViewSalary ? hrCurrency(approval.proposedCtc) : '₹ ••••'}
            {approval.variancePercent ? ` · ${approval.variancePercent}% above band` : ''}
          </DialogDescription>
        </DialogHeader>

        <div className={hrDialog.body}>
          <div className="grid grid-cols-2 gap-3 rounded-lg border border-slate-200 bg-slate-50/70 p-3">
            <HrField label="Proposed">
              <SensitiveMoney value={approval.proposedCtc} canView={permissions.canViewSalary} />
            </HrField>
            <HrField label="Budgeted">
              <SensitiveMoney value={approval.budgetedCtc} canView={permissions.canViewSalary} />
            </HrField>
            <HrField label="Band maximum">
              <SensitiveMoney value={approval.bandMax} canView={permissions.canViewSalary} />
            </HrField>
            <HrField label="Variance">{approval.variancePercent ? `+${approval.variancePercent}%` : '—'}</HrField>
          </div>

          {action === 'Approve' && (
            <HrControlledField
              setting={fields.field('approvedCtc')}
              tip="Leave blank to approve the proposed figure. You may approve a lower amount, but not a higher one."
            >
              <Input
                type="number"
                inputMode="decimal"
                value={approvedCtc}
                onChange={event => setApprovedCtc(event.target.value)}
                placeholder={String(approval.proposedCtc)}
              />
            </HrControlledField>
          )}

          <HrControlledField setting={remarksSetting}>
            <Textarea rows={3} value={remarks} onChange={event => setRemarks(event.target.value)} />
          </HrControlledField>
        </div>

        <DialogFooter className={hrDialog.footer}>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button
            variant={action === 'Reject' ? 'destructive' : 'default'}
            onClick={submit}
            disabled={saving || (action === 'Reject' && !remarks.trim())}
            className="gap-2"
          >
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : action === 'Reject' ? <ThumbsDown className="h-4 w-4" /> : <Check className="h-4 w-4" />}
            {action}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
