'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { CalendarCheck, CalendarClock, CalendarPlus, Loader2, UserCheck, Users, Video, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils';
import { useAuthorization } from '@/hooks/useAuthorization';
import { FormDialog } from '@/components/shared/form-dialog';
import type { PersonLike } from '@/lib/people-directory';
import { HrFormSection, HrPeoplePicker } from './hr-form-kit';
import {
  HR_COLLECTIONS,
  INTERVIEW_MODE_CHOICES,
  INTERVIEW_MODE_LABELS,
  INTERVIEW_ROUNDS,
  interviewHasVenue,
  interviewHasVideo,
  PIPELINE_STAGES,
  type CandidateApplication,
  type HrRequirement,
  type HrSettings,
  type Interview,
  type InterviewMode,
  type InterviewRound,
  hrStatusLabel,
} from '@/lib/hr-requirement';
import {
  HrControlError,
  cancelInterview,
  rescheduleInterview,
  scheduleInterview,
  type HrActor,
} from '@/lib/hr-requirement-service';
import type { HrFieldSetting } from '@/lib/hr-field-control';
import { INTERVIEW_CANCEL_FORM, INTERVIEW_RESCHEDULE_FORM, INTERVIEW_SCHEDULE_FORM } from '@/lib/hr-fields/interview';
import {
  HrDataList,
  HrEmptyState,
  HrLoader,
  hrBadgeTone,
  hrDialog,
  type HrListColumn,
} from './hr-ui';
import { HrControlledField, HrFieldLabel, useHrFormFields } from './hr-fields';
import { HrDeleteButton } from './hr-delete-button';
import { useHrCollection, useHrConfig, useHrPermissions } from './use-hr-config';
import { PageHeader } from '@/components/shared/page-header';
import { FilterBar } from '@/components/shared/filter-bar';
import { StatusBadge } from '@/components/shared/status-badge';
import { TableCard } from '@/components/shared/table-card';

/**
 * Interview management, spec section 24.
 *
 * Scoped by `requirementId` for the workspace's Interviews tab and unscoped for the standalone
 * screen, the same arrangement the pipeline board uses. Interviewer *feedback* is deliberately not
 * here — it lives on the interviewer's own screen (`my-interviews.tsx`), because section 25 gives
 * interviewers a restricted view of the candidate and section 26 forbids the recruiter from editing
 * what they submit.
 */

const formatWhen = (value: string | undefined) => {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
};

export default function InterviewPanel({
  requirementId,
  embedded = false,
}: {
  requirementId?: string;
  embedded?: boolean;
}) {
  const { toast } = useToast();
  const { users, actor, settings, loading: configLoading } = useHrConfig();
  const permissions = useHrPermissions();
  const { can } = useAuthorization();
  // The Office Hub link only for those Office Hub will let in.
  const canOpenOfficeHub = can('View Module', 'Office Hub') || can('View', 'Office Hub.Meetings') || can('View All', 'Office Hub.Meetings');
  const rescheduleFields = useHrFormFields(settings, INTERVIEW_RESCHEDULE_FORM);
  const cancelFields = useHrFormFields(settings, INTERVIEW_CANCEL_FORM);
  const { rows: interviews, loading } = useHrCollection<Interview>(HR_COLLECTIONS.interviews);
  const { rows: applications } = useHrCollection<CandidateApplication>(HR_COLLECTIONS.applications);
  const { rows: requirements } = useHrCollection<HrRequirement>(HR_COLLECTIONS.requirements);

  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [rescheduleFor, setRescheduleFor] = useState<Interview | null>(null);
  const [cancelFor, setCancelFor] = useState<Interview | null>(null);
  const [statusFilter, setStatusFilter] = useState('upcoming');

  const visible = useMemo(() => {
    const now = new Date().getTime();
    return interviews
      .filter(interview => (requirementId ? interview.requirementId === requirementId : true))
      .filter(interview => {
        const when = new Date(interview.scheduledAt || '').getTime();
        switch (statusFilter) {
          case 'upcoming':
            return ['SCHEDULED', 'RESCHEDULED'].includes(interview.status) && (Number.isNaN(when) || when >= now - 86_400_000);
          case 'feedback-pending':
            return interview.status === 'FEEDBACK_PENDING' || (interview.status === 'COMPLETED' && (interview.averageScore || 0) === 0);
          case 'completed':
            return interview.status === 'COMPLETED';
          case 'cancelled':
            return ['CANCELLED', 'NO_SHOW'].includes(interview.status);
          default:
            return true;
        }
      })
      .sort((a, b) => (b.scheduledAt || '').localeCompare(a.scheduledAt || ''));
  }, [interviews, requirementId, statusFilter]);

  const columns: Array<HrListColumn<Interview>> = [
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
    { header: 'Round', cell: row => `${row.round}${row.roundNumber ? ` (${row.roundNumber})` : ''}` },
    { header: 'Mode', className: 'hidden lg:table-cell', cell: row => row.mode },
    { header: 'Scheduled', cell: row => formatWhen(row.scheduledAt) },
    {
      header: 'Panel',
      className: 'hidden xl:table-cell',
      cell: row => (row.interviewerNames?.length ? row.interviewerNames.join(', ') : `${row.interviewerIds?.length || 0} interviewer(s)`),
    },
    {
      header: 'Score',
      align: 'right',
      cell: row =>
        row.averageScore ? (
          <span className="tabular-nums font-medium">{row.averageScore}/5</span>
        ) : (
          <span className="text-muted-foreground">—</span>
        ),
    },
    {
      header: 'Panel view',
      className: 'hidden lg:table-cell',
      cell: row =>
        row.panelRecommendation ? (
          <span className="inline-flex items-center gap-1.5">
            {row.panelRecommendation}
            {row.hasDissent && <StatusBadge tone="danger">dissent</StatusBadge>}
          </span>
        ) : (
          <span className="text-muted-foreground">—</span>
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
        const live = ['SCHEDULED', 'RESCHEDULED'].includes(row.status);
        if (!live) {
          // Delete is the only action left once an interview is over; without it, a dash.
          if (!permissions.can('Delete', 'Interviews')) return <span className="text-xs text-muted-foreground">—</span>;
          return (
            <div className="flex gap-1.5">
              <HrDeleteButton kind="interview" id={row.id} name={row.interviewNumber} />
            </div>
          );
        }
        return (
          <div className="flex gap-1.5">
            {row.meetingLink && (
              <Button asChild size="sm" variant="outline" className="gap-1">
                <a href={row.meetingLink} target="_blank" rel="noreferrer">
                  <Video className="h-3.5 w-3.5" /> Join
                </a>
              </Button>
            )}
            {row.officeHubMeetingId && canOpenOfficeHub && (
              <Button asChild size="sm" variant="ghost" className="gap-1" title="Open the Office Hub meeting">
                <Link href={`/office-hub/meetings/${row.officeHubMeetingId}`}>
                  <CalendarCheck className="h-3.5 w-3.5" /> Office Hub
                </Link>
              </Button>
            )}
            {!row.officeHubMeetingId && row.officeHubError && (
              <span className="self-center text-[11px] font-medium text-amber-700" title={row.officeHubError}>
                No Office Hub meeting
              </span>
            )}
            {permissions.can('Reschedule', 'Interviews') && (
              <Button size="sm" variant="outline" onClick={() => setRescheduleFor(row)}>
                Reschedule
              </Button>
            )}
            {permissions.can('Cancel', 'Interviews') && (
              <Button size="sm" variant="ghost" className="text-rose-700" onClick={() => setCancelFor(row)}>
                <X className="h-3.5 w-3.5" />
              </Button>
            )}
            <HrDeleteButton kind="interview" id={row.id} name={row.interviewNumber} />
          </div>
        );
      },
    },
  ];

  if (loading || configLoading) return <HrLoader label="Loading interviews…" />;

  return (
    <div>
      {!embedded && (
        <PageHeader
          title="Interviews"
          description={`${visible.length} ${visible.length === 1 ? 'interview' : 'interviews'}`}
          actions={
            permissions.can('Schedule', 'Interviews') && (
              <Button className="gap-2" onClick={() => setScheduleOpen(true)}>
                <CalendarPlus className="h-4 w-4" /> Schedule Interview
              </Button>
            )
          }
        />
      )}

      <TableCard
        title="Interviews"
        count={visible.length}
        noun="interview"
        toolbar={
          <FilterBar
            activeCount={statusFilter !== 'upcoming' ? 1 : 0}
            onClear={() => setStatusFilter('upcoming')}
            actions={
              embedded && permissions.can('Schedule', 'Interviews') ? (
                <Button className="gap-2" onClick={() => setScheduleOpen(true)}>
                  <CalendarPlus className="h-4 w-4" /> Schedule
                </Button>
              ) : undefined
            }
          >
            <Select value={statusFilter} onValueChange={setStatusFilter}>
              <SelectTrigger aria-label="Show"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="upcoming">Upcoming</SelectItem>
                <SelectItem value="feedback-pending">Feedback pending</SelectItem>
                <SelectItem value="completed">Completed</SelectItem>
                <SelectItem value="cancelled">Cancelled / no show</SelectItem>
                <SelectItem value="all">All</SelectItem>
              </SelectContent>
            </Select>
          </FilterBar>
        }
      >
        <div className="p-3 sm:p-0">
          <HrDataList
            frameless
            rows={visible}
            columns={columns}
            empty={
              <HrEmptyState
                icon={CalendarCheck}
                title="No interviews to show"
                description="Shortlisted candidates can be scheduled for an interview round."
                action={
                  permissions.can('Schedule', 'Interviews') ? (
                    <Button size="sm" className="gap-2" onClick={() => setScheduleOpen(true)}>
                      <CalendarPlus className="h-4 w-4" /> Schedule Interview
                    </Button>
                  ) : undefined
                }
              />
            }
          />
        </div>
      </TableCard>

      <ScheduleDialog
        open={scheduleOpen}
        onOpenChange={setScheduleOpen}
        requirementId={requirementId}
        applications={applications}
        requirements={requirements}
        users={users}
        actor={actor}
        settings={settings}
      />

      {/* Reschedule and cancel both demand a reason, so the interview history explains itself. */}
      <ReasonDialog
        open={Boolean(rescheduleFor)}
        title="Reschedule interview"
        description={rescheduleFor ? `${rescheduleFor.round} for ${rescheduleFor.candidateName}` : ''}
        withDateTime
        dateField={rescheduleFields.field('scheduledAt')}
        reasonField={rescheduleFields.field('reason')}
        confirmLabel="Reschedule"
        onClose={() => setRescheduleFor(null)}
        onConfirm={async (reason, scheduledAt) => {
          if (!actor || !rescheduleFor) return;
          try {
            const { warnings } = await rescheduleInterview(rescheduleFor.id, { scheduledAt: scheduledAt || '', reason }, actor);
            toast({
              title: 'Interview rescheduled',
              description: warnings.length ? warnings.join(' ') : rescheduleFor.officeHubMeetingId ? 'Its Office Hub meeting moved too.' : undefined,
            });
            setRescheduleFor(null);
          } catch (error) {
            toast({
              title: 'Could not reschedule',
              description: error instanceof HrControlError || error instanceof Error ? error.message : 'Something went wrong.',
              variant: 'destructive',
            });
          }
        }}
      />

      <ReasonDialog
        open={Boolean(cancelFor)}
        title="Cancel interview"
        description={cancelFor ? `${cancelFor.round} for ${cancelFor.candidateName}` : ''}
        confirmLabel="Cancel interview"
        destructive
        reasonField={cancelFields.field('reason')}
        onClose={() => setCancelFor(null)}
        onConfirm={async reason => {
          if (!actor || !cancelFor) return;
          try {
            const { warnings } = await cancelInterview(cancelFor.id, reason, actor);
            toast({
              title: 'Interview cancelled',
              description: warnings.length ? warnings.join(' ') : cancelFor.officeHubMeetingId ? 'Its Office Hub meeting was cancelled too.' : undefined,
            });
            setCancelFor(null);
          } catch (error) {
            toast({
              title: 'Could not cancel',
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
 * Schedule an interview (spec section 24)
 * ---------------------------------------------------------------------------------------------- */

export function ScheduleDialog({
  open,
  onOpenChange,
  requirementId,
  applications,
  requirements,
  users,
  actor,
  settings,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  requirementId?: string;
  applications: CandidateApplication[];
  requirements: HrRequirement[];
  users: Array<PersonLike & { id: string; name: string }>;
  actor: HrActor | null;
  settings: HrSettings;
}) {
  const { toast } = useToast();
  const fields = useHrFormFields(settings, INTERVIEW_SCHEDULE_FORM);
  const [applicationId, setApplicationId] = useState('');
  const [round, setRound] = useState<InterviewRound>('HR Round');
  const [mode, setMode] = useState<InterviewMode>('In Person');
  const [scheduledAt, setScheduledAt] = useState('');
  const [durationMinutes, setDurationMinutes] = useState('45');
  const officeHub = settings.interviews.officeHub;
  const [location, setLocation] = useState(officeHub.defaultVenue || '');
  const [meetingLink, setMeetingLink] = useState('');
  const [addToOfficeHub, setAddToOfficeHub] = useState(officeHub.enabled);
  const [interviewerIds, setInterviewerIds] = useState<string[]>([]);
  const hasVenue = interviewHasVenue(mode);
  const hasVideo = interviewHasVideo(mode);
  // Online or hybrid, going to Office Hub, with Meet links on: a blank link is filled in for them.
  const meetLinkMade = hasVideo && officeHub.enabled && addToOfficeHub && officeHub.createMeetLink;
  const [saving, setSaving] = useState(false);

  /**
   * Only candidates who are actually interviewable are listed: someone still at NEW has not been
   * screened, and someone already at OFFERED does not need another round. Offering the whole
   * pipeline here is how an interview gets booked against a candidate who has already joined.
   */
  const eligible = useMemo(() => {
    const interviewable: Array<CandidateApplication['stage']> = [
      'SCREENING', 'SHORTLISTED', 'INTERVIEW_1', 'INTERVIEW_2', 'FINAL_INTERVIEW',
    ];
    return applications
      .filter(application => (requirementId ? application.requirementId === requirementId : true))
      .filter(application => interviewable.includes(application.stage))
      .sort((a, b) => (a.candidateName || '').localeCompare(b.candidateName || ''));
  }, [applications, requirementId]);

  const submit = async () => {
    if (!actor) return;
    // The venue and the link are asked by mode, so only what is on screen is checked — and not the
    // link when Office Hub is about to make one.
    const gap = fields.missing({
      round,
      mode,
      durationMinutes,
      ...(hasVenue ? { location } : {}),
      ...(hasVideo && !meetLinkMade ? { meetingLink } : {}),
    });
    if (gap) {
      toast({ title: 'Fill in the form', description: `${gap} is required.`, variant: 'destructive' });
      return;
    }
    setSaving(true);
    try {
      const result = await scheduleInterview(
        {
          applicationId,
          round,
          mode,
          scheduledAt,
          durationMinutes: Number(durationMinutes) || 45,
          location: hasVenue ? location : '',
          meetingLink: hasVideo ? meetingLink : '',
          interviewerIds,
          interviewerNames: interviewerIds.map(id => users.find(row => row.id === id)?.name || 'Interviewer'),
          addToOfficeHub: officeHub.enabled && addToOfficeHub,
        },
        actor,
      );
      toast({
        title: 'Interview scheduled',
        description: [
          result.officeHubMeetingId
            ? 'Added to Office Hub: the panel has its invitation and calendar entry'
            : 'The panel has been notified',
          ...result.warnings,
        ].join('. '),
        variant: result.warnings.length && !result.officeHubMeetingId && addToOfficeHub ? 'destructive' : undefined,
      });
      setApplicationId('');
      setInterviewerIds([]);
      setScheduledAt('');
      onOpenChange(false);
    } catch (error) {
      toast({
        title: 'Could not schedule',
        description: error instanceof HrControlError || error instanceof Error ? error.message : 'Something went wrong.',
        variant: 'destructive',
      });
    } finally {
      setSaving(false);
    }
  };

  const durationOptions = Array.from(new Set(['15', '30', '45', '60', '90', '120', durationMinutes].filter(Boolean))).sort(
    (a, b) => Number(a) - Number(b),
  );

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      size="lg"
      title="Schedule interview"
      description="Who is interviewed, when and where, and who sits on the panel."
      onSubmit={() => submit()}
      submitting={saving}
      submitDisabled={!applicationId || interviewerIds.length === 0 || !scheduledAt}
      submitLabel="Schedule interview"
      bodyClassName="space-y-3"
    >
      <HrFormSection icon={Users} title="Candidate" columns={1}>
        {eligible.length === 0 ? (
          <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50 px-3 py-4 text-center">
            <p className="text-sm font-medium text-slate-700">Nobody is ready for an interview yet</p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              A candidate is listed here once they are at Screening or Shortlisted, or already in interviews.
            </p>
            <Button asChild size="sm" variant="outline" className="mt-2">
              <Link href="/hr/pipeline">Open the pipeline</Link>
            </Button>
          </div>
        ) : (
          <HrControlledField setting={fields.field('applicationId')}>
            <Select value={applicationId} onValueChange={setApplicationId}>
              <SelectTrigger className="text-left [&>span]:truncate">
                <SelectValue placeholder={`Choose one of ${eligible.length} candidate${eligible.length === 1 ? '' : 's'}`} />
              </SelectTrigger>
              <SelectContent className="max-h-72">
                {eligible.map(application => {
                  const requirement = requirements.find(row => row.id === application.requirementId);
                  return (
                    <SelectItem key={application.id} value={application.id} textValue={application.candidateName}>
                      <span className="font-medium">{application.candidateName}</span>
                      <span className="text-muted-foreground">
                        {' '}· {requirement?.requirementNumber || application.requirementNumber} · {hrStatusLabel(application.stage)}
                      </span>
                    </SelectItem>
                  );
                })}
              </SelectContent>
            </Select>
          </HrControlledField>
        )}
      </HrFormSection>

      <HrFormSection icon={CalendarClock} title="When & where">
        <HrControlledField setting={fields.field('mode')} className="sm:col-span-2">
          <div role="radiogroup" aria-label="Where the interview is held" className="mt-1 grid grid-cols-3 gap-2">
            {INTERVIEW_MODE_CHOICES.map(choice => {
              const on = mode === choice.mode;
              return (
                <button
                  key={choice.mode}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => setMode(choice.mode)}
                  className={cn(
                    'min-w-0 rounded-lg border px-2.5 py-2 text-left transition-colors',
                    on ? 'border-indigo-600 bg-indigo-50 ring-1 ring-indigo-600' : 'border-slate-200 bg-white hover:border-indigo-300',
                  )}
                >
                  <span className="block truncate text-sm font-semibold text-slate-800">{choice.title}</span>
                  <span className="block truncate text-[11px] text-muted-foreground">{choice.detail}</span>
                </button>
              );
            })}
          </div>
          {!INTERVIEW_MODE_CHOICES.some(choice => choice.mode === mode) && (
            <p className="mt-1 text-[11px] text-muted-foreground">Now: {INTERVIEW_MODE_LABELS[mode]}</p>
          )}
        </HrControlledField>

        <HrControlledField setting={fields.field('round')}>
          <Select value={round} onValueChange={value => setRound(value as InterviewRound)}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              {INTERVIEW_ROUNDS.map(value => (
                <SelectItem key={value} value={value}>{value}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </HrControlledField>
        <HrControlledField setting={fields.field('durationMinutes')}>
          <Select value={durationMinutes} onValueChange={setDurationMinutes}>
            <SelectTrigger><SelectValue placeholder="Duration" /></SelectTrigger>
            <SelectContent>
              {durationOptions.map(value => (
                <SelectItem key={value} value={value}>
                  {Number(value) >= 60 && Number(value) % 60 === 0
                    ? `${Number(value) / 60} hour${Number(value) === 60 ? '' : 's'}`
                    : `${value} minutes`}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </HrControlledField>
        <HrControlledField setting={fields.field('scheduledAt')} className="sm:col-span-2">
          <Input type="datetime-local" value={scheduledAt} onChange={event => setScheduledAt(event.target.value)} />
        </HrControlledField>
        {hasVenue && (
          <HrControlledField setting={fields.field('location')} className="sm:col-span-2">
            <Input value={location} onChange={event => setLocation(event.target.value)} placeholder="Office, site or room" />
          </HrControlledField>
        )}
        {hasVideo && (
          <HrControlledField
            setting={meetLinkMade ? { ...fields.field('meetingLink'), required: false } : fields.field('meetingLink')}
            className="sm:col-span-2"
            tip="Leave it blank and Office Hub creates a Google Meet link when the interview is added to Office Hub."
          >
            <Input
              value={meetingLink}
              onChange={event => setMeetingLink(event.target.value)}
              placeholder={meetLinkMade ? 'Leave blank — a Google Meet link is created' : 'https://…'}
            />
          </HrControlledField>
        )}
        {officeHub.enabled && fields.shows('addToOfficeHub') && (
          <div className="flex items-center justify-between gap-3 rounded-lg bg-slate-50 px-3 py-2.5 sm:col-span-2">
            <div className="min-w-0">
              <HrFieldLabel
                setting={fields.field('addToOfficeHub')}
                tip="The panel get an Office Hub invitation, reminders and a calendar entry; the candidate is invited by email when HR Settings › Interviews says so."
              />
              <p className="text-[11px] text-muted-foreground">
                {addToOfficeHub
                  ? hasVenue && hasVideo
                    ? 'At the office, with a video link for whoever joins remotely'
                    : hasVideo
                      ? 'Online, with a video link'
                      : mode === 'Telephonic'
                        ? 'Remote, by phone'
                        : 'In person, at the venue'
                  : 'Not added to Office Hub'}
              </p>
            </div>
            <Switch checked={addToOfficeHub} onCheckedChange={setAddToOfficeHub} aria-label="Add to Office Hub" />
          </div>
        )}
      </HrFormSection>

      <HrFormSection icon={UserCheck} title={`Panel${interviewerIds.length ? ` · ${interviewerIds.length} chosen` : ''}`} columns={1}>
        <div className="min-w-0">
          <HrFieldLabel setting={fields.field('interviewerIds')} className="mb-1" />
          <HrPeoplePicker people={users} value={interviewerIds} onChange={setInterviewerIds} emptyText="Choose at least one interviewer." />
        </div>
      </HrFormSection>
    </FormDialog>
  );
}

/**
 * A reason-capture dialog, shared by the actions in this module that must not happen silently.
 *
 * Exported because the workspace's hold, cancel and closure actions need exactly the same thing,
 * and four near-identical dialogs is four places for the "reason is mandatory" rule to be forgotten.
 *
 * Field control: pass `reasonField` / `dateField` (from `useHrFormFields(...).field(key)`) and that
 * field's label, (i) help, visibility and "required" follow Settings › Form fields instead of
 * `reasonLabel` / `optional`. Without them the dialog behaves as it always has.
 */
export function ReasonDialog({
  open,
  title,
  description,
  confirmLabel = 'Confirm',
  destructive = false,
  withDateTime = false,
  withDate = false,
  reasonLabel = 'Reason',
  placeholder,
  optional = false,
  reasonField,
  dateField,
  onClose,
  onConfirm,
}: {
  open: boolean;
  title: string;
  description?: string;
  confirmLabel?: string;
  destructive?: boolean;
  withDateTime?: boolean;
  withDate?: boolean;
  reasonLabel?: string;
  placeholder?: string;
  optional?: boolean;
  /** HR's setting for the reason box; overrides `reasonLabel` and `optional`. */
  reasonField?: HrFieldSetting;
  /** HR's setting for the date box shown by `withDateTime` / `withDate`. */
  dateField?: HrFieldSetting;
  onClose: () => void;
  onConfirm: (reason: string, dateValue?: string) => Promise<void> | void;
}) {
  const [reason, setReason] = useState('');
  const [dateValue, setDateValue] = useState('');
  const [saving, setSaving] = useState(false);

  if (!open) return null;

  const showDate = (withDateTime || withDate) && (dateField ? dateField.visible : true);
  const dateRequired = dateField ? dateField.required : true;
  const showReason = reasonField ? reasonField.visible : true;
  const reasonRequired = reasonField ? reasonField.required : !optional;

  const submit = async () => {
    setSaving(true);
    try {
      await onConfirm(reason, dateValue);
      setReason('');
      setDateValue('');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent className={hrDialog.content}>
        <DialogHeader className={hrDialog.header}>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>

        {(showDate || showReason) && (
          <div className={hrDialog.body}>
            {showDate && (
              <div>
                {dateField ? (
                  <HrFieldLabel setting={dateField} />
                ) : (
                  <Label className="text-xs">{withDateTime ? 'New date & time *' : 'Date *'}</Label>
                )}
                <Input
                  type={withDateTime ? 'datetime-local' : 'date'}
                  value={dateValue}
                  onChange={event => setDateValue(event.target.value)}
                />
              </div>
            )}
            {showReason && (
              <div>
                {reasonField ? (
                  <HrFieldLabel setting={reasonField} />
                ) : (
                  <Label className="text-xs">
                    {reasonLabel} {optional ? '' : '*'}
                  </Label>
                )}
                <Textarea rows={3} value={reason} onChange={event => setReason(event.target.value)} placeholder={placeholder} />
              </div>
            )}
          </div>
        )}

        <DialogFooter className={hrDialog.footer}>
          <Button variant="outline" onClick={onClose}>Close</Button>
          <Button
            variant={destructive ? 'destructive' : 'default'}
            onClick={submit}
            disabled={saving || (showReason && reasonRequired && !reason.trim()) || (showDate && dateRequired && !dateValue)}
            className="gap-2"
          >
            {saving && <Loader2 className="h-4 w-4 animate-spin" />} {confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Live pipeline stages, exported for the screens that need to know what "still in play" means. */
export const LIVE_PIPELINE_STAGES = PIPELINE_STAGES;
