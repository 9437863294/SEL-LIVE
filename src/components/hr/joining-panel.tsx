'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import {
  CalendarCheck,
  CalendarClock,
  ClipboardList,
  FileSignature,
  FileText,
  Landmark,
  ListChecks,
  Loader2,
  Mail,
  ShieldAlert,
  UserPlus,
  X,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils';
import { InfoTip } from '@/components/shared/info-tip';
import {
  HR_COLLECTIONS,
  dueJoiningReminders,
  summarizeDocumentChecklist,
  type Candidate,
  type HrSettings,
  type JoiningRecord,
  type PreJoiningDocument,
  hrStatusLabel,
} from '@/lib/hr-requirement';
import {
  HrControlError,
  confirmJoining,
  markNotJoined,
  postponeJoining,
  updateOnboardingStep,
  type HrActor,
} from '@/lib/hr-requirement-service';
import { documentLevelOf, isRequiredLevel } from '@/lib/hr-document-portal';
import {
  JOINING_CONFIRM_FORM,
  JOINING_NOT_JOINED_FORM,
  JOINING_POSTPONE_FORM,
  ONBOARDING_FORM,
} from '@/lib/hr-fields/joining';
import { HrControlledField, useHrFormFields } from './hr-fields';
import { AppointmentEmailDialog } from './appointment-email-dialog';
import {
  HrAlertNotice,
  HrDataList,
  HrEmptyState,
  HrField,
  HrLoader,
  HrMeter,
  SensitiveMoney,
  hrBadgeTone,
  type HrListColumn,
} from './hr-ui';
import { ReasonDialog } from './interview-panel';
import { HrDeleteButton } from './hr-delete-button';
import {
  HR_DIALOG_FIELD,
  HR_DIALOG_PRIMARY,
  HrDialogAsideCard,
  HrDialogHint,
  HrDialogProfile,
  HrDialogProgress,
  HrDialogSection,
  HrDialogSections,
  HrGlanceRow,
  HrThemedDialog,
} from './hr-dialog-kit';
import { SendDocumentLinkDialog, documentLinkButtonLabel } from './send-document-link-dialog';
import { useHrCollection, useHrConfig, useHrPermissions } from './use-hr-config';
import { HrHeroBanner } from './hr-hero';
import { FilterBar } from '@/components/shared/filter-bar';
import { StatusBadge } from '@/components/shared/status-badge';
import { TableCard } from '@/components/shared/table-card';

/**
 * Pre-joining and joining — spec sections 31 to 36.
 *
 * One screen for both, because they are one queue seen at two moments: HR chases documents, then
 * confirms the joining, and the second is gated on the first. `mode` decides which the page leads
 * with, so the nav can offer "Pre-Joining" and "Joining" separately without duplicating the logic.
 *
 * Confirming a joining is the module's most consequential action — it creates the employee record
 * (control rule 63.7) — so it is the one dialog here that shows what it is about to do before it
 * does it.
 */

const ONBOARDING_STEPS: Array<{ key: keyof NonNullable<JoiningRecord['onboarding']>; label: string }> = [
  { key: 'employeeMasterCreated', label: 'Employee master created' },
  { key: 'officialEmailRequested', label: 'Official email requested' },
  { key: 'attendanceEnrolled', label: 'Attendance enrolment' },
  { key: 'payrollActivated', label: 'Payroll activation' },
  { key: 'reportingHierarchySet', label: 'Reporting hierarchy' },
  { key: 'appLoginCreated', label: 'App login created' },
  { key: 'inductionScheduled', label: 'Induction scheduled' },
];

export default function JoiningPanel({
  mode = 'joining',
  requirementId,
  embedded = false,
}: {
  mode?: 'joining' | 'pre-joining';
  requirementId?: string;
  embedded?: boolean;
}) {
  const { toast } = useToast();
  const { settings, actor, loading: configLoading } = useHrConfig();
  const permissions = useHrPermissions();
  // The appointment letter carries the CTC: joining staff who act on the record, or salary viewers.
  const canOpenAppointmentLetter =
    permissions.canViewSalary ||
    (['Confirm Joining', 'Postpone', 'Mark Not Joined', 'Manage Onboarding', 'Create Employee'] as const).some(action =>
      permissions.can(action, 'Joining'),
    );
  // Emailing the letter acts on the record, so it needs a joining right (salary viewers may only open it).
  const canEmailAppointmentLetter = (['Confirm Joining', 'Postpone', 'Mark Not Joined', 'Manage Onboarding', 'Create Employee'] as const).some(
    action => permissions.can(action, 'Joining'),
  );
  const postponeFields = useHrFormFields(settings, JOINING_POSTPONE_FORM);
  const notJoinedFields = useHrFormFields(settings, JOINING_NOT_JOINED_FORM);
  const { rows: joinings, loading } = useHrCollection<JoiningRecord>(HR_COLLECTIONS.joiningRecords);
  const { rows: documents } = useHrCollection<PreJoiningDocument>(HR_COLLECTIONS.preJoining);
  const { rows: candidates } = useHrCollection<Candidate>(HR_COLLECTIONS.candidates);

  const defaultStatusFilter = mode === 'pre-joining' ? 'documents' : 'upcoming';
  const [statusFilter, setStatusFilter] = useState(defaultStatusFilter);
  const [onboardingFor, setOnboardingFor] = useState<JoiningRecord | null>(null);
  // The candidate whose document upload link is being emailed from a row.
  const [linkForCandidateId, setLinkForCandidateId] = useState<string | null>(null);
  const [appointmentEmailForId, setAppointmentEmailForId] = useState<string | null>(null);
  const canSendDocumentLink = permissions.can('Send Reminder', 'Pre-Joining');
  const [confirmFor, setConfirmFor] = useState<JoiningRecord | null>(null);
  const [postponeFor, setPostponeFor] = useState<JoiningRecord | null>(null);
  const [notJoinedFor, setNotJoinedFor] = useState<{ record: JoiningRecord; outcome: 'NOT_JOINED' | 'OFFER_CANCELLED' } | null>(null);

  const documentsByJoining = useMemo(() => {
    const map = new Map<string, PreJoiningDocument[]>();
    for (const document of documents) {
      if (!document.joiningRecordId) continue;
      const bucket = map.get(document.joiningRecordId);
      if (bucket) bucket.push(document);
      else map.set(document.joiningRecordId, [document]);
    }
    return map;
  }, [documents]);

  const decorated = useMemo(
    () =>
      joinings
        .filter(record => (requirementId ? record.requirementId === requirementId : true))
        .map(record => {
          const checklist = documentsByJoining.get(record.id) || [];
          const summary = summarizeDocumentChecklist(
            checklist.map(item => ({ status: item.status, mandatory: isRequiredLevel(documentLevelOf(item)) })),
          );
          const joiningDate = record.revisedJoiningDate || record.plannedJoiningDate;
          const remindersDue = dueJoiningReminders({
            joiningDate,
            reminderDays: [7, 3, 1, 0],
            alreadySent: record.remindersSent || [],
          });
          return { ...record, checklist, summary, joiningDate, remindersDue };
        })
        .filter(record => {
          switch (statusFilter) {
            case 'documents':
              return !['JOINED', 'NOT_JOINED', 'OFFER_CANCELLED'].includes(record.status) && !record.summary.readyForJoining;
            case 'upcoming':
              return !['JOINED', 'NOT_JOINED', 'OFFER_CANCELLED'].includes(record.status);
            case 'joined':
              return record.status === 'JOINED';
            case 'not-joined':
              return ['NOT_JOINED', 'OFFER_CANCELLED'].includes(record.status);
            default:
              return true;
          }
        })
        .sort((a, b) => (a.joiningDate || '').localeCompare(b.joiningDate || '')),
    [joinings, documentsByJoining, requirementId, statusFilter],
  );

  const columns: Array<HrListColumn<(typeof decorated)[number]>> = [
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
      header: 'Designation',
      mobile: 'title',
      cell: row => (
        <div className="min-w-0">
          <p className="truncate text-sm">{row.designation}</p>
          <p className="truncate text-xs text-muted-foreground">
            {row.projectName || row.departmentName || '—'}
          </p>
        </div>
      ),
    },
    { header: 'Joining date', cell: row => row.joiningDate || '—' },
    {
      header: 'Documents',
      cell: row => (
        <div className="w-28">
          <HrMeter label={`${row.summary.verified + row.summary.waived}/${row.summary.total}`} percent={row.summary.completionPercent} />
        </div>
      ),
    },
    {
      header: 'CTC',
      align: 'right',
      className: 'hidden xl:table-cell',
      cell: row => <SensitiveMoney value={row.ctc} canView={permissions.canViewSalary} />,
    },
    {
      header: 'Employee code',
      className: 'hidden lg:table-cell',
      cell: row =>
        row.employeeCode ? (
          <Badge variant="outline" className="font-mono">
            {row.employeeCode}
          </Badge>
        ) : (
          <span className="text-xs text-muted-foreground">—</span>
        ),
    },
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
        const deleteButton = <HrDeleteButton kind="joining" id={row.id} name={row.joiningNumber || row.candidateName} />;
        // A separate document from the offer letter, issued on joining (HR Settings › Appointment letter).
        const appointmentButton = canOpenAppointmentLetter ? (
          <>
            <Button asChild size="sm" variant="outline" className="gap-1" title="Appointment letter">
              <Link href={`/hr/joining/${row.id}/print`}>
                <FileSignature className="h-3.5 w-3.5" /> Appointment letter
              </Link>
            </Button>
            {/* Once saved (numbered), the letter can be emailed from here as well as from its page. */}
            {canEmailAppointmentLetter && row.appointmentLetter?.referenceNo ? (
              <Button
                size="sm"
                variant="outline"
                className="gap-1"
                title={row.appointmentEmailSentAt ? 'Email the appointment letter again' : 'Email the appointment letter'}
                onClick={() => setAppointmentEmailForId(row.id)}
              >
                <Mail className="h-3.5 w-3.5" /> {row.appointmentEmailSentAt ? 'Resend letter' : 'Email letter'}
              </Button>
            ) : null}
          </>
        ) : null;
        if (row.status === 'JOINED') {
          return (
            <div className="flex flex-wrap gap-1.5">
              <Button size="sm" variant="outline" onClick={() => setOnboardingFor(row)}>
                Onboarding
              </Button>
              <Button asChild size="sm" variant="ghost" className="gap-1">
                <Link href={`/hr/documents/${row.candidateId}`}>
                  <FileText className="h-3.5 w-3.5" /> Documents
                </Link>
              </Button>
              {appointmentButton}
              {deleteButton}
            </div>
          );
        }
        if (['NOT_JOINED', 'OFFER_CANCELLED'].includes(row.status)) {
          return (
            <div className="flex items-center gap-1.5">
              <span className="text-xs text-muted-foreground">{row.notJoinedReason || '—'}</span>
              {deleteButton}
            </div>
          );
        }
        return (
          <div className="flex flex-wrap gap-1.5">
            <Button asChild size="sm" variant="outline" className="gap-1">
              <Link href={`/hr/documents/${row.candidateId}`} title={`${row.summary.verified + row.summary.waived} of ${row.summary.total} done`}>
                <FileText className="h-3.5 w-3.5" /> Documents
                {row.summary.mandatoryPending > 0 && (
                  <span className="ml-1 rounded-full bg-amber-100 px-1.5 text-[10px] font-semibold text-amber-800">{row.summary.mandatoryPending}</span>
                )}
              </Link>
            </Button>
            {canSendDocumentLink && (
              <Button size="sm" variant="outline" className="gap-1" onClick={() => setLinkForCandidateId(row.candidateId)}>
                <Mail className="h-3.5 w-3.5" /> {documentLinkButtonLabel(candidates.find(candidate => candidate.id === row.candidateId))}
              </Button>
            )}
            {permissions.can('Confirm Joining', 'Joining') && (
              <Button size="sm" className="gap-1" onClick={() => setConfirmFor(row)}>
                <UserPlus className="h-3.5 w-3.5" /> Joined
              </Button>
            )}
            {appointmentButton}
            {permissions.can('Postpone', 'Joining') && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button size="sm" variant="ghost">…</Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onClick={() => setPostponeFor(row)}>
                    <CalendarClock className="mr-2 h-3.5 w-3.5" /> Postpone joining
                  </DropdownMenuItem>
                  <DropdownMenuItem className="text-rose-700" onClick={() => setNotJoinedFor({ record: row, outcome: 'NOT_JOINED' })}>
                    <X className="mr-2 h-3.5 w-3.5" /> Did not join
                  </DropdownMenuItem>
                  <DropdownMenuItem className="text-rose-700" onClick={() => setNotJoinedFor({ record: row, outcome: 'OFFER_CANCELLED' })}>
                    <ShieldAlert className="mr-2 h-3.5 w-3.5" /> Cancel the offer
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            {deleteButton}
          </div>
        );
      },
    },
  ];

  if (loading || configLoading) return <HrLoader label="Loading joinings…" />;

  const thisWeek = decorated.filter(row => {
    if (!row.joiningDate || row.status === 'JOINED') return false;
    const days = Math.floor((new Date(row.joiningDate).getTime() - new Date().getTime()) / 86_400_000);
    return days >= 0 && days <= 7;
  }).length;

  const documentsPending = decorated.filter(row => row.summary.mandatoryPending > 0 && row.status !== 'JOINED').length;

  return (
    <div>
      {!embedded && (
        <HrHeroBanner
          eyebrow="PEOPLE & CULTURE · ONBOARDING"
          title={mode === 'pre-joining' ? 'Pre-Joining' : 'Joining Management'}
          subtitle={
            mode === 'pre-joining'
              ? 'Collect and verify documents before each joining date.'
              : 'Confirm joinings and create the employee record.'
          }
        >
          <p className="text-xs font-medium text-[#6945b0]">
            {`${decorated.length} ${decorated.length === 1 ? 'record' : 'records'}${
              thisWeek ? ` · ${thisWeek} joining this week` : ''
            }${documentsPending ? ` · ${documentsPending} with documents pending` : ''}`}
          </p>
        </HrHeroBanner>
      )}

      <TableCard
        title={mode === 'pre-joining' ? 'Pre-joining' : 'Joinings'}
        count={decorated.length}
        noun="record"
        toolbar={
          <FilterBar
            activeCount={statusFilter !== defaultStatusFilter ? 1 : 0}
            onClear={() => setStatusFilter(defaultStatusFilter)}
          >
            <Select value={statusFilter} onValueChange={setStatusFilter}>
              <SelectTrigger aria-label="Show"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="upcoming">Awaiting joining</SelectItem>
                <SelectItem value="documents">Documents pending</SelectItem>
                <SelectItem value="joined">Joined</SelectItem>
                <SelectItem value="not-joined">Did not join / cancelled</SelectItem>
                <SelectItem value="all">All</SelectItem>
              </SelectContent>
            </Select>
          </FilterBar>
        }
      >
        <div className="p-3 sm:p-0">
          <HrDataList
            frameless
            rows={decorated}
            columns={columns}
            rowClassName={row => (row.summary.mandatoryPending > 0 && row.status !== 'JOINED' ? 'bg-amber-50/40' : undefined)}
            empty={
              <HrEmptyState
                icon={UserPlus}
                title="Nothing here yet"
                description="A joining record is created automatically when a candidate accepts their offer."
              />
            }
          />
        </div>
      </TableCard>

      <OnboardingDialog record={onboardingFor} settings={settings} actor={actor} onClose={() => setOnboardingFor(null)} />

      <SendDocumentLinkDialog
        candidate={(() => {
          if (!linkForCandidateId) return null;
          const found = candidates.find(candidate => candidate.id === linkForCandidateId);
          const joining = joinings.find(record => record.candidateId === linkForCandidateId);
          return found
            ? { id: found.id, name: found.name, email: found.email, documentPortal: found.documentPortal }
            : { id: linkForCandidateId, name: joining?.candidateName || 'The candidate' };
        })()}
        onClose={() => setLinkForCandidateId(null)}
      />

      {(() => {
        const record = appointmentEmailForId ? joinings.find(row => row.id === appointmentEmailForId) : null;
        if (!record) return null;
        const candidate = candidates.find(row => row.id === record.candidateId);
        return <AppointmentEmailDialog joining={record} fallbackEmail={candidate?.email || ''} onClose={() => setAppointmentEmailForId(null)} />;
      })()}

      <ConfirmJoiningDialog
        record={confirmFor}
        candidate={candidates.find(row => row.id === confirmFor?.candidateId) || null}
        settings={settings}
        actor={actor}
        onClose={() => setConfirmFor(null)}
      />

      <ReasonDialog
        open={Boolean(postponeFor)}
        title="Postpone joining"
        description={postponeFor ? `${postponeFor.candidateName} · currently ${postponeFor.revisedJoiningDate || postponeFor.plannedJoiningDate}` : ''}
        withDate
        dateField={postponeFields.field('revisedJoiningDate')}
        reasonField={postponeFields.field('reason')}
        confirmLabel="Postpone"
        onClose={() => setPostponeFor(null)}
        onConfirm={async (reason, dateValue) => {
          if (!actor || !postponeFor) return;
          try {
            await postponeJoining(postponeFor.id, { revisedJoiningDate: dateValue || '', reason }, actor);
            toast({ title: 'Joining postponed', description: 'The reminder schedule restarts from the new date.' });
            setPostponeFor(null);
          } catch (error) {
            toast({
              title: 'Could not postpone',
              description: error instanceof HrControlError || error instanceof Error ? error.message : 'Something went wrong.',
              variant: 'destructive',
            });
          }
        }}
      />

      <ReasonDialog
        open={Boolean(notJoinedFor)}
        title={notJoinedFor?.outcome === 'NOT_JOINED' ? 'Candidate did not join' : 'Cancel the offer'}
        description={notJoinedFor ? notJoinedFor.record.candidateName : ''}
        reasonField={notJoinedFields.field('reason')}
        confirmLabel="Confirm"
        destructive
        onClose={() => setNotJoinedFor(null)}
        onConfirm={async reason => {
          if (!actor || !notJoinedFor) return;
          try {
            await markNotJoined(notJoinedFor.record.id, { reason, outcome: notJoinedFor.outcome }, actor);
            toast({ title: 'Recorded', description: 'The requirement balance has been restored.' });
            setNotJoinedFor(null);
          } catch (error) {
            toast({
              title: 'Could not record',
              description: error instanceof HrControlError || error instanceof Error ? error.message : 'Something went wrong.',
              variant: 'destructive',
            });
          }
        }}
      />
    </div>
  );
}

/* ------------------------------------------------------------------------------------------------
 * Onboarding (spec section 36). Documents live on their own page: /hr/documents/[candidateId].
 * ---------------------------------------------------------------------------------------------- */

function OnboardingDialog({
  record,
  settings,
  actor,
  onClose,
}: {
  record: JoiningRecord | null;
  /** Passed down rather than read again: each `useHrConfig` call reloads the reference data. */
  settings: HrSettings;
  actor: HrActor | null;
  onClose: () => void;
}) {
  const { toast } = useToast();
  const permissions = useHrPermissions();
  const onboardingFields = useHrFormFields(settings, ONBOARDING_FORM);
  const onboardingSteps = ONBOARDING_STEPS.filter(step => onboardingFields.shows(step.key));

  if (!record) return null;

  const stepsDone = onboardingSteps.filter(step => Boolean(record.onboarding?.[step.key])).length;

  return (
    <HrThemedDialog
      open
      onOpenChange={next => {
        if (!next) onClose();
      }}
      eyebrow="PEOPLE & CULTURE · ONBOARDING"
      title={`${record.candidateName} — onboarding`}
      subtitle={`${record.designation} · joined ${record.actualJoiningDate || record.revisedJoiningDate || record.plannedJoiningDate}`}
      size="md"
      message={
        onboardingSteps.length > 0
          ? `${stepsDone} of ${onboardingSteps.length} ${onboardingSteps.length === 1 ? 'step' : 'steps'} done`
          : undefined
      }
      messageTone={onboardingSteps.length > 0 && stepsDone === onboardingSteps.length ? 'ok' : 'muted'}
      actions={
        <>
          <Button type="button" variant="outline" onClick={onClose}>
            Close
          </Button>
          <Button asChild className={cn('gap-1.5', HR_DIALOG_PRIMARY)}>
            <Link href={`/hr/documents/${record.candidateId}`}>
              <FileText className="h-3.5 w-3.5" /> Documents
            </Link>
          </Button>
        </>
      }
    >
      <HrDialogSection tone="mint" icon={ListChecks} title="Onboarding steps">
        {onboardingSteps.length > 0 ? (
          onboardingSteps.map(step => {
            const done = Boolean(record.onboarding?.[step.key]);
            const setting = onboardingFields.field(step.key);
            return (
              <div key={step.key} className="flex min-w-0 items-center gap-1 rounded-[10px] border border-[#e7e5ef] bg-[#fafbfe] px-3 py-2.5">
                <label className="flex min-w-0 flex-1 items-center gap-2">
                  <input
                    type="checkbox"
                    className="h-4 w-4 accent-[#7545d6]"
                    checked={done}
                    disabled={!permissions.can('Manage Onboarding', 'Joining')}
                    onChange={async event => {
                      if (!actor) return;
                      try {
                        await updateOnboardingStep(record.id, step.key, event.target.checked, actor);
                      } catch {
                        toast({ title: 'Could not update the step', variant: 'destructive' });
                      }
                    }}
                  />
                  <span className={`text-sm ${done ? 'text-slate-500 line-through' : 'text-slate-700'}`}>{setting.label}</span>
                </label>
                {setting.help ? <InfoTip label={`About “${setting.label}”`}>{setting.help}</InfoTip> : null}
              </div>
            );
          })
        ) : (
          <p className="py-4 text-center text-sm text-muted-foreground sm:col-span-2">
            Every onboarding step is switched off in HR Settings › Form fields.
          </p>
        )}
      </HrDialogSection>
    </HrThemedDialog>
  );
}

/* ------------------------------------------------------------------------------------------------
 * Confirm joining → create the employee (spec sections 35, 36)
 * ---------------------------------------------------------------------------------------------- */

function ConfirmJoiningDialog({
  record,
  candidate,
  settings,
  actor,
  onClose,
}: {
  record: JoiningRecord | null;
  candidate: Candidate | null;
  settings: HrSettings;
  actor: HrActor | null;
  onClose: () => void;
}) {
  const { toast } = useToast();
  const permissions = useHrPermissions();
  const fields = useHrFormFields(settings, JOINING_CONFIRM_FORM);
  const { rows: documents } = useHrCollection<PreJoiningDocument>(HR_COLLECTIONS.preJoining);
  const [actualJoiningDate, setActualJoiningDate] = useState('');
  const [employeeCode, setEmployeeCode] = useState('');
  const [bankAccount, setBankAccount] = useState('');
  const [ifsc, setIfsc] = useState('');
  const [pan, setPan] = useState('');
  const [uan, setUan] = useState('');
  const [address, setAddress] = useState('');
  const [saving, setSaving] = useState(false);

  const summary = useMemo(
    () =>
      summarizeDocumentChecklist(
        documents
          .filter(document => document.joiningRecordId === record?.id)
          .map(document => ({ status: document.status, mandatory: document.mandatory })),
      ),
    [documents, record],
  );

  if (!record) return null;

  const blocked = settings.documents.blockJoiningOnPendingDocuments && !summary.readyForJoining;
  const extrasShown = (['bankAccount', 'ifsc', 'pan', 'uan', 'address'] as const).some(key => fields.shows(key));

  const submit = async () => {
    if (!actor) return;
    const gap = fields.missing({
      employeeCode,
      bankAccount,
      ifsc,
      // The candidate's own PAN is used when none is typed, so it counts as filled in.
      pan: pan || candidate?.pan || '',
      uan,
      address,
    });
    if (gap) {
      toast({ title: 'Could not confirm the joining', description: `${gap} is required.`, variant: 'destructive' });
      return;
    }
    setSaving(true);
    try {
      const result = await confirmJoining(
        record.id,
        {
          actualJoiningDate: actualJoiningDate || record.revisedJoiningDate || record.plannedJoiningDate,
          employeeCode: employeeCode.trim() || undefined,
          employeeExtras: {
            ...(bankAccount ? { bankAccountNumber: bankAccount } : {}),
            ...(ifsc ? { bankIfsc: ifsc } : {}),
            ...(pan ? { pan } : {}),
            ...(uan ? { uan } : {}),
            ...(address ? { address } : {}),
          },
        },
        actor,
      );
      toast({
        title: 'Employee created',
        description: `${record.candidateName} joined as ${result.employeeCode}. Payroll and attendance can now be activated.`,
      });
      onClose();
    } catch (error) {
      toast({
        title: 'Could not confirm the joining',
        description: error instanceof HrControlError || error instanceof Error ? error.message : 'Something went wrong.',
        variant: 'destructive',
      });
    } finally {
      setSaving(false);
    }
  };

  // The footer's live line: why it cannot go ahead yet, else what it is about to do.
  const gapNow = fields.missing({ employeeCode, bankAccount, ifsc, pan: pan || candidate?.pan || '', uan, address });
  const joiningOn = actualJoiningDate || record.revisedJoiningDate || record.plannedJoiningDate;
  const settled = summary.verified + summary.waived;

  return (
    <HrThemedDialog
      open
      onOpenChange={next => {
        if (!next) onClose();
      }}
      eyebrow="PEOPLE & CULTURE · ONBOARDING"
      title={`Confirm joining — ${record.candidateName}`}
      subtitle="This creates the employee record and allocates the employee code."
      size="lg"
      preventClose={saving}
      message={
        blocked
          ? `Verify or waive the ${summary.mandatoryPending} mandatory ${summary.mandatoryPending === 1 ? 'document' : 'documents'} first.`
          : gapNow
            ? `${gapNow} is required.`
            : employeeCode.trim()
              ? `${record.candidateName} joins on ${joiningOn || '—'} as ${employeeCode.trim()}.`
              : `${record.candidateName} joins on ${joiningOn || '—'}; the next employee code is allocated.`
      }
      messageTone={blocked || gapNow ? 'warn' : 'muted'}
      actions={
        <>
          <Button type="button" variant="outline" disabled={saving} onClick={onClose}>
            Cancel
          </Button>
          <Button type="button" onClick={submit} disabled={saving || blocked} className={cn('gap-2', HR_DIALOG_PRIMARY)}>
            {saving && <Loader2 className="h-4 w-4 animate-spin" />} Confirm &amp; create employee
          </Button>
        </>
      }
      aside={
        <>
          <HrDialogProfile name={record.candidateName} line={record.designation} />
          <HrDialogAsideCard title="At a glance">
            <HrDialogProgress
              value={settled}
              max={summary.total}
              label={summary.total ? `${settled} of ${summary.total} documents verified or waived` : 'No documents on the list'}
            />
            <HrGlanceRow label="Mandatory pending" value={summary.mandatoryPending} />
            <HrGlanceRow label="Joining on" value={joiningOn} />
            <HrGlanceRow label="Employee code" value={employeeCode.trim() || 'Allocated automatically'} />
          </HrDialogAsideCard>
          <HrDialogHint title="Before confirming">
            Check what is carried into the employee master. Payroll and attendance can be activated once the employee exists.
          </HrDialogHint>
        </>
      }
    >
      {blocked ? (
        <HrAlertNotice tone="rose" title="Documents outstanding">
          {summary.mandatoryPending} mandatory {summary.mandatoryPending === 1 ? 'document is' : 'documents are'} not yet
          verified, and this organisation blocks joining until they are. Verify or waive them first.
        </HrAlertNotice>
      ) : (
        !summary.readyForJoining && (
          <HrAlertNotice tone="amber" title="Documents outstanding">
            {summary.mandatoryPending} mandatory {summary.mandatoryPending === 1 ? 'document is' : 'documents are'} still
            pending. You can proceed, but they will remain outstanding against the employee.
          </HrAlertNotice>
        )
      )}

      <HrDialogSections>
        {/* What will be carried into the employee master (spec section 35). */}
        <HrDialogSection tone="aqua" icon={ClipboardList} title="Carried into the employee master" columns={1}>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <HrField label="Name">{record.candidateName}</HrField>
            <HrField label="Designation">{record.designation}</HrField>
            <HrField label="Grade">{record.grade || '—'}</HrField>
            <HrField label="Department">{record.departmentName || '—'}</HrField>
            <HrField label="Project">{record.projectName || '—'}</HrField>
            <HrField label="Location">{record.location || '—'}</HrField>
            <HrField label="Reporting to">{record.reportingToName || '—'}</HrField>
            <HrField label="CTC">
              <SensitiveMoney value={record.ctc} canView={permissions.canViewSalary} />
            </HrField>
            <HrField label="Mobile">{candidate?.mobile || '—'}</HrField>
            <HrField label="Email">{candidate?.email || '—'}</HrField>
            <HrField label="Date of birth">{candidate?.dateOfBirth || '—'}</HrField>
            <HrField label="Requirement">{record.requirementNumber || '—'}</HrField>
          </div>
        </HrDialogSection>

        <HrDialogSection tone="violet" icon={CalendarCheck} title="Joining">
          <HrControlledField setting={fields.field('actualJoiningDate')}>
            <Input
              type="date"
              className={JOINING_FIELD}
              value={actualJoiningDate || record.revisedJoiningDate || record.plannedJoiningDate}
              onChange={event => setActualJoiningDate(event.target.value)}
            />
          </HrControlledField>
          <HrControlledField
            setting={fields.field('employeeCode')}
            tip="Leave blank to allocate the next code automatically."
          >
            <Input
              className={JOINING_FIELD}
              value={employeeCode}
              onChange={event => setEmployeeCode(event.target.value)}
              placeholder={`Auto — ${settings.general.employeeCodePrefix}${settings.general.employeeCodeStart}`}
            />
          </HrControlledField>
        </HrDialogSection>

        {/* The gaps the candidate master cannot fill (spec section 35). */}
        <HrDialogSection tone="mint" icon={Landmark} title="Missing employee information" hidden={!extrasShown}>
          <HrControlledField setting={fields.field('bankAccount')}>
            <Input className={JOINING_FIELD} value={bankAccount} onChange={event => setBankAccount(event.target.value)} />
          </HrControlledField>
          <HrControlledField setting={fields.field('ifsc')}>
            <Input className={JOINING_FIELD} value={ifsc} onChange={event => setIfsc(event.target.value)} />
          </HrControlledField>
          <HrControlledField
            setting={fields.field('pan')}
            tip={candidate?.pan ? 'Left blank, the PAN on the candidate record is used.' : undefined}
          >
            <Input
              className={JOINING_FIELD}
              value={pan}
              onChange={event => setPan(event.target.value.toUpperCase())}
              placeholder={candidate?.pan || 'ABCDE1234F'}
            />
          </HrControlledField>
          <HrControlledField setting={fields.field('uan')}>
            <Input className={JOINING_FIELD} value={uan} onChange={event => setUan(event.target.value)} />
          </HrControlledField>
          <HrControlledField setting={fields.field('address')} className="sm:col-span-2">
            <Textarea rows={2} className={JOINING_FIELD} value={address} onChange={event => setAddress(event.target.value)} />
          </HrControlledField>
        </HrDialogSection>
      </HrDialogSections>
    </HrThemedDialog>
  );
}

/** The joining dialogs' inputs: the HR dialog fields, spaced below their label. */
const JOINING_FIELD = cn(HR_DIALOG_FIELD, 'mt-1.5');
