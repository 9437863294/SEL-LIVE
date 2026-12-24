'use client';

import { useEffect, useMemo, useState, type ElementType, type ReactNode } from 'react';
import Link from 'next/link';
import { doc, getDoc } from 'firebase/firestore';
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  CalendarCheck,
  CalendarClock,
  CalendarPlus,
  CheckCircle2,
  Combine,
  Info,
  Lightbulb,
  Loader2,
  Mail,
  MailCheck,
  MailX,
  MessageSquareText,
  UserCheck,
  Users,
  Video,
  X,
} from 'lucide-react';
import { db } from '@/lib/firebase';
import { Button } from '@/components/ui/button';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils';
import { useAuthorization } from '@/hooks/useAuthorization';
import { InfoTip } from '@/components/shared/info-tip';
import { useUiText } from '@/hooks/use-company-profile';
import type { PersonLike } from '@/lib/people-directory';
import { HrPeoplePicker } from './hr-form-kit';
import {
  CANDIDATE_INVITE_LABELS,
  HR_COLLECTIONS,
  INTERVIEW_ATTENDANCE_LABELS,
  INTERVIEW_MODE_CHOICES,
  INTERVIEW_MODE_LABELS,
  INTERVIEW_ROUNDS,
  candidateAttendanceOf,
  defaultCandidateInvite,
  interviewerAttendance,
  interviewHasVenue,
  interviewHasVideo,
  interviewMeetingMode,
  interviewModeForAttendance,
  PIPELINE_STAGES,
  type CandidateApplication,
  type CandidateInviteChoice,
  type HrRequirement,
  type HrSettings,
  type Interview,
  type InterviewAttendance,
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
  hrPersonParts,
  type HrListColumn,
} from './hr-ui';
import { HrControlledField, HrFieldLabel, useHrFormFields } from './hr-fields';
import { HrDeleteButton } from './hr-delete-button';
import { HR_DIALOG_FIELD, HR_DIALOG_PRIMARY, HrDialogSection, HrThemedDialog } from './hr-dialog-kit';
import { useHrCollection, useHrConfig, useHrPermissions } from './use-hr-config';
import { HR_PURPLE, HrHeroArt, HrHeroBanner } from './hr-hero';
import { CandidateAvailabilityNote, PanelAvailabilityNotice, RoundPlanStrip, useRoundPlanFor } from './interview-availability';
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

/** At office / Remote / Both for the three modes the form offers; older modes in words. */
const modeTitle = (mode: InterviewMode | string) =>
  INTERVIEW_MODE_CHOICES.find(choice => choice.mode === mode)?.title || INTERVIEW_MODE_LABELS[mode as InterviewMode] || mode;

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
    { header: 'Mode', className: 'hidden lg:table-cell', cell: row => modeTitle(row.mode) },
    { header: 'Scheduled', cell: row => formatWhen(row.scheduledAt) },
    {
      header: 'Panel',
      className: 'hidden xl:table-cell',
      cell: row => {
        const ids = row.interviewerIds || [];
        if (!ids.length) return row.interviewerNames?.length ? row.interviewerNames.join(', ') : '0 interviewer(s)';
        // On a hybrid interview, who joins by video; on the others everyone sits in the same place.
        const hybrid = interviewMeetingMode(row.mode) === 'Hybrid';
        return (
          <span>
            {ids.map((id, index) => {
              const remote = hybrid && interviewerAttendance(row, id) === 'remote';
              return (
                <span key={id}>
                  {index > 0 && ', '}
                  <span className="inline-flex items-center gap-0.5">
                    {row.interviewerNames?.[index] || 'Interviewer'}
                    {remote && (
                      <>
                        <Video className="h-3 w-3 text-indigo-600" aria-hidden="true" />
                        <span className="sr-only"> (remote)</span>
                      </>
                    )}
                  </span>
                </span>
              );
            })}
          </span>
        );
      },
    },
    {
      header: 'Candidate invite',
      className: 'hidden lg:table-cell',
      cell: row => {
        if (!row.candidateInvite) return <span className="text-muted-foreground">—</span>;
        // The candidate is emailed through the Office Hub meeting: none raised, nothing went.
        const emailed = row.candidateInvite !== 'none' && Boolean(row.officeHubMeetingId);
        const text = !emailed
          ? 'Not emailed'
          : row.candidateInvite === 'link'
            ? 'Link sent'
            : interviewHasVenue(row.mode)
              ? 'Venue only'
              : 'No link';
        const title =
          !emailed && row.candidateInvite !== 'none'
            ? 'No Office Hub meeting was raised, so nothing was emailed.'
            : CANDIDATE_INVITE_LABELS[row.candidateInvite];
        return (
          <span className={cn('text-xs', emailed ? 'text-slate-700' : 'text-muted-foreground')} title={title}>
            {text}
          </span>
        );
      },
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
        <HrHeroBanner
          eyebrow="PEOPLE & CULTURE · RECRUITMENT"
          title="Interviews"
          subtitle="Schedule interview rounds and follow them through to feedback."
          actions={
            permissions.can('Schedule', 'Interviews') && (
              <Button className="gap-2 text-white" style={{ background: HR_PURPLE }} onClick={() => setScheduleOpen(true)}>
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
  const uiText = useUiText();
  const fields = useHrFormFields(settings, INTERVIEW_SCHEDULE_FORM);
  const officeHub = settings.interviews.officeHub;
  const defaultCandidatePlace: InterviewAttendance = officeHub.defaultCandidateAttendance === 'remote' ? 'remote' : 'office';
  const defaultPanelPlace: InterviewAttendance = officeHub.defaultPanelAttendance === 'remote' ? 'remote' : 'office';
  const [applicationId, setApplicationId] = useState('');
  const [round, setRound] = useState<InterviewRound>('HR Round');
  const [mode, setMode] = useState<InterviewMode>('In Person');
  const [scheduledAt, setScheduledAt] = useState('');
  const [durationMinutes, setDurationMinutes] = useState('45');
  const [location, setLocation] = useState(officeHub.defaultVenue || '');
  const [locationMapUrl, setLocationMapUrl] = useState(officeHub.venueMapUrl || '');
  const [meetingLink, setMeetingLink] = useState('');
  const [addToOfficeHub, setAddToOfficeHub] = useState(officeHub.enabled);
  const [interviewerIds, setInterviewerIds] = useState<string[]>([]);
  /** Where the candidate sits on a Both interview; At office and Remote decide it themselves. */
  const [candidateChoice, setCandidateChoice] = useState<InterviewAttendance>(defaultCandidatePlace);
  /** Each interviewer's own answer on a Both interview; anyone not set sits at the settings' default. */
  const [panelChoice, setPanelChoice] = useState<Record<string, InterviewAttendance>>({});
  /**
   * The scheduler's own answer to "what is the candidate emailed?". Null until they pick, so the
   * pre-answer keeps following the mode and where the candidate sits; once picked, it stays.
   */
  const [pickedInvite, setPickedInvite] = useState<CandidateInviteChoice | null>(null);
  const [contact, setContact] = useState<{ candidateId: string; email: string | null } | null>(null);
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

  const application = eligible.find(row => row.id === applicationId) || null;
  const candidateId = application?.candidateId || '';
  const candidateName = application?.candidateName || 'The candidate';
  // HR Settings › AI & automation › Interview & selection planning (interview-availability.tsx).
  const planning = settings.interviews.planning;
  const roundPlan = useRoundPlanFor(application, planning, setRound);

  // The candidate's email, read once per candidate, so the invitation says where it goes — or that
  // it cannot go anywhere. Applications do not carry it.
  useEffect(() => {
    if (!open || !candidateId) return;
    let live = true;
    getDoc(doc(db, HR_COLLECTIONS.candidates, candidateId))
      .then(snapshot => {
        if (!live) return;
        const email = snapshot.exists() ? String((snapshot.data() as { email?: string }).email || '').trim() : '';
        setContact({ candidateId, email });
      })
      .catch(() => {
        if (live) setContact({ candidateId, email: null });
      });
    return () => {
      live = false;
    };
  }, [open, candidateId]);
  // undefined while it is read; null when it could not be read; '' when the record has none.
  const candidateEmail = contact && contact.candidateId === candidateId ? contact.email : undefined;

  /* Who sits where. At office and Remote put everyone in one place; Both asks each person. */
  const isBoth = mode === 'Hybrid';
  const candidatePlace: InterviewAttendance = isBoth ? candidateChoice : candidateAttendanceOf({ mode });
  const placeOf = (userId: string): InterviewAttendance =>
    isBoth ? panelChoice[userId] || defaultPanelPlace : interviewerAttendance({ mode }, userId);
  // A Both interview where everyone ends up in one place is saved as that place, so no Meet link is
  // made that nobody uses and no venue is asked for that nobody visits.
  const effectiveMode: InterviewMode = isBoth ? interviewModeForAttendance(candidatePlace, interviewerIds.map(placeOf)) : mode;
  const hasVenue = interviewHasVenue(effectiveMode);
  const hasVideo = interviewHasVideo(effectiveMode);
  const officeHubOn = officeHub.enabled && addToOfficeHub;
  // Online or hybrid, going to Office Hub, with Meet links on: a blank link is filled in for them.
  const meetLinkMade = hasVideo && officeHubOn && officeHub.createMeetLink;

  /* What the candidate is emailed — asked whenever the interview goes to Office Hub. */
  const inviteSetting = fields.field('candidateInvite');
  const showInvite = officeHubOn && inviteSetting.visible;
  const inviteDefault = defaultCandidateInvite({
    candidate: candidatePlace,
    hasVideo,
    inviteCandidate: officeHub.inviteCandidate,
    linkDefault: officeHub.candidateLinkDefault || 'auto',
  });
  // With no video link there is no link to send: a "with the link" pick reads as "email them".
  const picked: CandidateInviteChoice | null = pickedInvite === 'link' && !hasVideo ? 'details' : pickedInvite;
  const shownInvite: CandidateInviteChoice | null = picked ?? inviteDefault;
  const inviteUnanswered = showInvite && shownInvite === null;
  const candidateInvite: CandidateInviteChoice = !officeHubOn ? 'none' : showInvite ? (shownInvite ?? 'none') : (inviteDefault ?? 'none');
  const inviteRenamed = inviteSetting.label !== DEFAULT_INVITE_LABEL;
  const inviteQuestion = inviteRenamed
    ? inviteSetting.label
    : hasVideo
      ? 'Send the meeting link to the candidate?'
      : 'Email the candidate the date, time and venue?';
  const inviteOptions: Array<{ value: CandidateInviteChoice; title: string; detail: string; icon: ElementType }> = hasVideo
    ? [
        { value: 'link', title: 'Yes, with the link', detail: hasVenue ? 'Date, time, venue and link' : 'Date, time and the link', icon: MailCheck },
        { value: 'details', title: 'Without the link', detail: hasVenue ? 'Date, time and venue only' : 'Date and time only', icon: Mail },
        { value: 'none', title: "Don't email", detail: 'You tell them yourself', icon: MailX },
      ]
    : [
        { value: 'details', title: 'Yes, email them', detail: 'Date, time and venue', icon: MailCheck },
        { value: 'none', title: "Don't email", detail: 'You tell them yourself', icon: MailX },
      ];

  /* One line that reads the whole arrangement back before it is saved. */
  const nameOf = (userId: string) => users.find(row => row.id === userId)?.name || 'Interviewer';
  const remoteNames = interviewerIds.filter(id => placeOf(id) === 'remote').map(nameOf);
  const officeNames = interviewerIds.filter(id => placeOf(id) === 'office').map(nameOf);
  const linkWhere = officeHubOn ? ' (the link is in Office Hub)' : '';
  const summary: string[] = [];
  if (effectiveMode === 'Hybrid') {
    if (remoteNames.length) summary.push(`${joinNames(remoteNames)} ${remoteNames.length === 1 ? 'joins' : 'join'} remotely${linkWhere}`);
    if (officeNames.length) summary.push(`${joinNames(officeNames)} at office`);
  } else if (interviewerIds.length) {
    summary.push(hasVideo ? `Panel joins remotely${linkWhere}` : effectiveMode === 'Telephonic' ? 'Panel by phone' : 'Panel at office');
  }
  const candidateGets = inviteUnanswered
    ? 'choose what they are emailed'
    : candidateInvite === 'none'
      ? 'not emailed'
      : candidateInvite === 'link'
        ? 'gets the link by email'
        : hasVenue
          ? 'gets the venue only'
          : 'gets the date and time only';
  const candidateLine = `${application ? candidateName : 'Candidate'} ${candidatePlace === 'remote' ? 'joins remotely' : 'at office'} — ${candidateGets}`;
  summary.push(candidateLine);
  if (isBoth && interviewerIds.length && effectiveMode !== 'Hybrid') {
    summary.push(`Everyone is ${hasVideo ? 'remote' : 'at the office'}, so it is saved as ${hasVideo ? 'Remote' : 'At office'}`);
  }

  // The venue and the link are asked by where people sit, so only what is on screen is checked —
  // and not the link when Office Hub is about to make one.
  const gap = fields.missing({
    round,
    mode,
    durationMinutes,
    ...(hasVenue ? { location, locationMapUrl } : {}),
    ...(hasVideo && !meetLinkMade ? { meetingLink } : {}),
  });
  const venueSetting = fields.field('location');
  /** What still stands between the form and Schedule, in the order it is filled in; null when it can be saved. */
  const blocker = !applicationId
    ? 'Select an eligible candidate.'
    : !scheduledAt
      ? 'Choose the interview date and time.'
      : interviewerIds.length === 0
        ? 'Select at least one interviewer.'
        : hasVenue && venueSetting.visible && venueSetting.required && !location.trim()
          ? 'Enter the interview venue.'
          : inviteUnanswered
            ? `${inviteQuestion} Choose an answer.`
            : gap
              ? `${gap} is required.`
              : null;

  /* The side summary: the day, the start and end (with "(next day)" past midnight), and the choices. */
  const minutes = Number(durationMinutes) || 45;
  const parsedStart = scheduledAt ? new Date(scheduledAt) : null;
  const start = parsedStart && !Number.isNaN(parsedStart.getTime()) ? parsedStart : null;
  const end = start ? new Date(start.getTime() + minutes * 60000) : null;
  const clock = (value: Date) => value.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true }).toUpperCase();
  const whenDay = start ? start.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }) : '';
  const whenTime =
    start && end
      ? `${clock(start)} – ${clock(end)} · ${minutes} min${end.toDateString() !== start.toDateString() ? ' (next day)' : ''}`
      : '';
  const inviteSummary = inviteUnanswered
    ? 'Not chosen yet'
    : inviteOptions.find(option => option.value === candidateInvite)?.title || CANDIDATE_INVITE_LABELS[candidateInvite];

  const reset = () => {
    setApplicationId('');
    setInterviewerIds([]);
    setScheduledAt('');
    setPanelChoice({});
    setPickedInvite(null);
    setCandidateChoice(defaultCandidatePlace);
  };

  const submit = async () => {
    if (!actor) return;
    if (inviteUnanswered) {
      toast({ title: 'One question left', description: `${inviteQuestion} Choose an answer.`, variant: 'destructive' });
      return;
    }
    if (gap) {
      toast({ title: 'Fill in the form', description: `${gap} is required.`, variant: 'destructive' });
      return;
    }
    setSaving(true);
    try {
      const panelAttendance: Record<string, InterviewAttendance> = Object.fromEntries(
        interviewerIds.map(id => [id, placeOf(id)] as const),
      );
      const result = await scheduleInterview(
        {
          applicationId,
          round,
          mode: effectiveMode,
          scheduledAt,
          durationMinutes: Number(durationMinutes) || 45,
          location: hasVenue ? location : '',
          locationMapUrl: hasVenue ? locationMapUrl.trim() : '',
          meetingLink: hasVideo ? meetingLink : '',
          interviewerIds,
          interviewerNames: interviewerIds.map(nameOf),
          candidateAttendance: candidatePlace,
          panelAttendance,
          candidateInvite,
          addToOfficeHub: officeHubOn,
        },
        actor,
      );
      const candidateNote = !result.officeHubMeetingId
        ? ''
        : candidateInvite === 'link'
          ? 'The candidate is emailed the link'
          : candidateInvite === 'details'
            ? `The candidate is emailed the date, time${hasVenue ? ' and venue' : ''}`
            : '';
      toast({
        title: 'Interview scheduled',
        description: [
          result.officeHubMeetingId
            ? 'Added to Office Hub: the panel has its invitation and calendar entry'
            : 'The panel has been notified',
          candidateNote,
          ...result.warnings,
        ]
          .filter(Boolean)
          .join('. '),
        variant: result.warnings.length && !result.officeHubMeetingId && officeHubOn ? 'destructive' : undefined,
      });
      reset();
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

  const mapUrlBad = Boolean(locationMapUrl.trim()) && !/^https?:\/\/\S+$/i.test(locationMapUrl.trim());

  return (
    <Dialog open={open} onOpenChange={next => (saving && !next ? undefined : onOpenChange(next))}>
      <DialogContent
        className="keep-light max-h-[calc(100dvh-1rem)] w-[calc(100vw-1rem)] max-w-[1170px] gap-0 rounded-[20px] border border-white bg-[#f7f7fb] p-0 text-[#252943] shadow-[0_20px_70px_#24203a24] sm:max-w-[1170px] sm:rounded-[24px]"
        style={{ scrollbarGutter: 'auto' }}
      >
        <form
          className="flex min-h-0 flex-1 flex-col"
          onSubmit={event => {
            event.preventDefault();
            if (saving || blocker) return;
            void submit();
          }}
        >
          <header
            className="relative isolate shrink-0 overflow-hidden px-4 pb-4 pr-12 pt-4 sm:min-h-[132px] sm:px-[30px] sm:pb-6 sm:pr-28 sm:pt-6 lg:min-h-[150px]"
            style={{ background: SCHEDULE_HERO_BACKGROUND }}
          >
            <HrHeroArt />
            <p className="text-[10px] font-bold tracking-[2px] text-[#7046b0] sm:text-[11px]">PEOPLE &amp; CULTURE · RECRUITMENT</p>
            <DialogTitle className="mt-1 text-[22px] font-bold leading-tight tracking-[-0.5px] text-[#252943] sm:text-[30px] sm:tracking-[-1px]">
              Schedule interview
            </DialogTitle>
            <DialogDescription className="mt-1 text-[13px] text-[#59536e] sm:text-[15px]">
              Connect the right talent with the right opportunity.
            </DialogDescription>
          </header>

          <div className="min-h-0 flex-1 overflow-y-auto">
            <div className="grid grid-cols-1 items-start gap-4 px-3 py-3 sm:px-6 sm:py-[18px] lg:grid-cols-[minmax(0,1fr)_300px]">
              <div className="grid min-w-0 grid-cols-1 gap-3.5">
                <SchedulePanel step="01" title="Candidate" icon={Users} tint="#eee7ff" ink="#6744b3">
                  {eligible.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-[#dcd4ef] bg-[#f8f7fc] p-[18px] text-center">
                      <div className="flex items-center justify-center gap-1 text-sm font-semibold text-[#3b3553]">
                        <span>Nobody is ready for an interview yet</span>
                        <InfoTip label="Who is listed here">
                          A candidate is listed here once they are at Screening or Shortlisted, or already in interviews.
                        </InfoTip>
                      </div>
                      <Button asChild size="sm" variant="outline" className="mt-3 rounded-[9px] bg-white">
                        <Link href="/hr/pipeline">Open the pipeline</Link>
                      </Button>
                    </div>
                  ) : (
                    <>
                      <HrControlledField setting={fields.field('applicationId')}>
                        <Select value={applicationId} onValueChange={setApplicationId}>
                          <SelectTrigger className={cn(SCHEDULE_FIELD, 'text-left [&>span]:truncate')}>
                            <SelectValue placeholder={`Choose one of ${eligible.length} candidate${eligible.length === 1 ? '' : 's'}`} />
                          </SelectTrigger>
                          <SelectContent className="max-h-72">
                            {eligible.map(row => {
                              const requirement = requirements.find(entry => entry.id === row.requirementId);
                              return (
                                <SelectItem key={row.id} value={row.id} textValue={row.candidateName}>
                                  <span className="font-medium">{row.candidateName}</span>
                                  <span className="text-muted-foreground">
                                    {' '}· {requirement?.requirementNumber || row.requirementNumber} · {hrStatusLabel(row.stage)}
                                  </span>
                                </SelectItem>
                              );
                            })}
                          </SelectContent>
                        </Select>
                      </HrControlledField>
                      {isBoth && fields.shows('candidateAttendance') && (
                        <div className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] bg-[#f4f6fb] p-3">
                          <HrFieldLabel
                            setting={fields.field('candidateAttendance')}
                            tip="At office: the candidate comes to the venue. Remote: they join by the video link."
                          />
                          <AttendanceToggle value={candidateChoice} onChange={setCandidateChoice} label="Where the candidate joins" />
                        </div>
                      )}
                    </>
                  )}
                </SchedulePanel>

                <SchedulePanel step="02" title="When & where" icon={CalendarClock} tint="#e3efff" ink="#3566a5" columns={2}>
                  <HrControlledField setting={fields.field('mode')} className="sm:col-span-2">
                    <div role="radiogroup" aria-label="Where the interview is held" className="mt-1.5 grid grid-cols-3 gap-2">
                      {INTERVIEW_MODE_CHOICES.map(choice => {
                        const on = mode === choice.mode;
                        const Icon = SCHEDULE_MODE_ICONS[choice.mode] || CalendarClock;
                        return (
                          <button
                            key={choice.mode}
                            type="button"
                            role="radio"
                            aria-checked={on}
                            onClick={() => setMode(choice.mode)}
                            className={scheduleChoiceCard(on)}
                          >
                            <span
                              className={cn(
                                'mb-1.5 grid h-7 w-7 place-items-center rounded-lg',
                                on ? 'bg-[#8054d8] text-white' : 'bg-[#f1ebff] text-[#6744b3]',
                              )}
                            >
                              <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                            </span>
                            <span className="block truncate text-sm font-semibold text-[#252943]">{choice.title}</span>
                            <span className="block truncate text-[11px] text-[#747b90]">{choice.detail}</span>
                          </button>
                        );
                      })}
                    </div>
                    {!INTERVIEW_MODE_CHOICES.some(choice => choice.mode === mode) && (
                      <p className="mt-1 text-[11px] text-[#747b90]">Now: {INTERVIEW_MODE_LABELS[mode]}</p>
                    )}
                  </HrControlledField>

                  {application && <RoundPlanStrip steps={roundPlan} className="sm:col-span-2" />}
                  <HrControlledField setting={fields.field('round')}>
                    <Select value={round} onValueChange={value => setRound(value as InterviewRound)}>
                      <SelectTrigger className={SCHEDULE_FIELD}><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {INTERVIEW_ROUNDS.map(value => (
                          <SelectItem key={value} value={value}>{value}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </HrControlledField>
                  <HrControlledField setting={fields.field('durationMinutes')}>
                    <Select value={durationMinutes} onValueChange={setDurationMinutes}>
                      <SelectTrigger className={SCHEDULE_FIELD}><SelectValue placeholder="Duration" /></SelectTrigger>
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
                  {planning.showCandidateAvailability && <CandidateAvailabilityNote application={application} className="sm:col-span-2" />}
                  <HrControlledField setting={fields.field('scheduledAt')} htmlFor="hr-schedule-at" className="sm:col-span-2">
                    <Input id="hr-schedule-at" type="datetime-local" className={SCHEDULE_FIELD} value={scheduledAt} onChange={event => setScheduledAt(event.target.value)} />
                  </HrControlledField>
                  {hasVenue && (
                    <HrControlledField setting={venueSetting} className={fields.shows('locationMapUrl') ? undefined : 'sm:col-span-2'}>
                      <Input className={SCHEDULE_FIELD} value={location} onChange={event => setLocation(event.target.value)} placeholder="Office, site or room" />
                    </HrControlledField>
                  )}
                  {hasVenue && fields.shows('locationMapUrl') && (
                    <HrControlledField
                      setting={fields.field('locationMapUrl')}
                      className={venueSetting.visible ? undefined : 'sm:col-span-2'}
                      tip="Sent with the address in the candidate’s and the panel’s invitations, as “Open in Google Maps”."
                    >
                      <Input
                        className={SCHEDULE_FIELD}
                        value={locationMapUrl}
                        onChange={event => setLocationMapUrl(event.target.value)}
                        placeholder="https://maps.app.goo.gl/…"
                        inputMode="url"
                        aria-invalid={mapUrlBad}
                      />
                      {mapUrlBad && <p className="mt-1 text-[11px] text-rose-700">Paste the whole link, starting with https://</p>}
                    </HrControlledField>
                  )}
                  {hasVideo && (
                    <HrControlledField
                      setting={meetLinkMade ? { ...fields.field('meetingLink'), required: false } : fields.field('meetingLink')}
                      className="sm:col-span-2"
                      tip="Leave it blank and Office Hub creates a Google Meet link when the interview is added to Office Hub."
                    >
                      <Input
                        className={SCHEDULE_FIELD}
                        value={meetingLink}
                        onChange={event => setMeetingLink(event.target.value)}
                        placeholder={meetLinkMade ? 'Leave blank — a Google Meet link is created' : 'https://…'}
                      />
                    </HrControlledField>
                  )}
                  {officeHub.enabled && fields.shows('addToOfficeHub') && (
                    <div className="flex items-center justify-between gap-3 rounded-[10px] bg-[#f4f6fb] p-3 sm:col-span-2">
                      <div className="min-w-0">
                        <HrFieldLabel
                          setting={fields.field('addToOfficeHub')}
                          tip="The panel get an Office Hub invitation, reminders and a calendar entry, and see the interview in their Office Hub schedule. Remote interviewers join from there."
                        />
                        <p className="text-[11px] text-[#747b90]">
                          {addToOfficeHub
                            ? effectiveMode === 'Hybrid'
                              ? 'At the office, with a video link for whoever joins remotely'
                              : hasVideo
                                ? 'Online, with a video link'
                                : effectiveMode === 'Telephonic'
                                  ? 'Remote, by phone'
                                  : 'In person, at the venue'
                            : 'Not added to Office Hub — no calendar entry, and the candidate is not emailed'}
                        </p>
                      </div>
                      <Switch checked={addToOfficeHub} onCheckedChange={setAddToOfficeHub} aria-label="Add to Office Hub" />
                    </div>
                  )}
                </SchedulePanel>

                <SchedulePanel step="03" title="Interview panel" icon={UserCheck} tint="#e1f5ed" ink="#18755e">
                  <div className="min-w-0">
                    <div className="mb-1.5 flex flex-wrap items-center gap-2">
                      <HrFieldLabel setting={fields.field('interviewerIds')} />
                      <span className="rounded-[20px] bg-[#e2f5ed] px-2 py-1 text-[11px] font-semibold tabular-nums leading-none text-[#16745d]">
                        {interviewerIds.length} selected
                      </span>
                    </div>
                    <HrPeoplePicker people={users} value={interviewerIds} onChange={setInterviewerIds} emptyText="Choose at least one interviewer." />
                    <PanelAvailabilityNotice
                      enabled={planning.availabilityCheck}
                      scheduledAt={scheduledAt}
                      durationMinutes={minutes}
                      panelIds={interviewerIds}
                      people={users}
                      className="mt-2"
                    />
                  </div>
                  {isBoth && fields.shows('panelAttendance') && (
                    <div className="min-w-0">
                      <HrFieldLabel
                        setting={fields.field('panelAttendance')}
                        className="mb-1.5"
                        tip="Remote interviewers join by the video link from their Office Hub schedule; those at the office use the venue."
                      />
                      {interviewerIds.length === 0 ? (
                        <p className="rounded-xl border border-dashed border-[#dcd4ef] bg-[#f8f7fc] px-3 py-2.5 text-xs text-[#747b90]">
                          Choose the panel, then mark who joins remotely.
                        </p>
                      ) : (
                        <ul className="overflow-hidden rounded-xl border border-[#e6e4ef]">
                          {interviewerIds.map(id => {
                            const person = users.find(row => row.id === id);
                            const parts = person ? hrPersonParts(person) : { code: '', name: 'Former user', detail: '' };
                            const subline = [parts.code, parts.detail].filter(Boolean).join(' · ');
                            return (
                              <li key={id} className="flex flex-wrap items-center gap-2.5 border-b border-[#edf0f5] p-[9px] last:border-b-0">
                                <span
                                  className="grid h-[34px] w-[34px] shrink-0 place-items-center rounded-[11px] bg-[#e9e3fa] text-[11px] font-bold text-[#6744b3]"
                                  aria-hidden="true"
                                >
                                  {scheduleInitials(parts.name)}
                                </span>
                                <span className="min-w-[7rem] flex-1">
                                  <span className="block truncate text-sm font-semibold text-[#252943]">{parts.name}</span>
                                  {subline && <span className="block truncate text-[11px] tabular-nums text-[#747b90]">{subline}</span>}
                                </span>
                                <span className="ml-auto">
                                  <AttendanceToggle
                                    value={placeOf(id)}
                                    onChange={place => setPanelChoice(current => ({ ...current, [id]: place }))}
                                    label={`Where ${parts.name} joins`}
                                  />
                                </span>
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </div>
                  )}
                </SchedulePanel>

                {showInvite && (
                  <SchedulePanel
                    step="04"
                    title="Candidate invitation"
                    icon={Mail}
                    tint="#fff0dc"
                    ink="#98601e"
                    tip="With the link, the candidate can join the video call. Without it they are told the date, time and venue — for a candidate coming to the office while part of the panel joins by video. The pre-answer comes from HR Settings › Interviews › Office Hub meetings."
                  >
                    <div className="min-w-0">
                      <HrFieldLabel setting={{ ...inviteSetting, label: inviteQuestion, required: inviteDefault === null }} />
                      <div
                        role="radiogroup"
                        aria-label={inviteQuestion}
                        className={cn('mt-1.5 grid gap-2', hasVideo ? 'grid-cols-1 sm:grid-cols-3' : 'grid-cols-2')}
                      >
                        {inviteOptions.map(option => {
                          const on = shownInvite === option.value;
                          const Icon = option.icon;
                          return (
                            <button
                              key={option.value}
                              type="button"
                              role="radio"
                              aria-checked={on}
                              onClick={() => setPickedInvite(option.value)}
                              className={scheduleChoiceCard(on)}
                            >
                              <span className="flex min-w-0 items-center gap-1.5 text-sm font-semibold text-[#252943]">
                                <Icon className={cn('h-3.5 w-3.5 shrink-0', on ? 'text-[#8054d8]' : 'text-[#9aa0b4]')} aria-hidden="true" />
                                <span className="truncate">{option.title}</span>
                              </span>
                              <span className="block truncate text-[11px] text-[#747b90]">{option.detail}</span>
                            </button>
                          );
                        })}
                      </div>
                      {inviteUnanswered ? (
                        <p className="mt-2 text-[11px] font-medium text-amber-700">Choose one to schedule the interview.</p>
                      ) : (
                        <p className="mt-2 flex items-start gap-1.5 text-[11px] text-[#747b90]">
                          <Info className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          <span className="min-w-0">{candidateLine}</span>
                        </p>
                      )}
                      {application && shownInvite && shownInvite !== 'none' && candidateEmail && (
                        <p className="mt-1.5 truncate text-[11px] text-[#747b90]">
                          To {candidateName} · {candidateEmail}
                        </p>
                      )}
                      {application && shownInvite && shownInvite !== 'none' && candidateEmail === '' && (
                        <p className="mt-1.5 flex items-start gap-1.5 text-[11px] font-medium text-amber-700">
                          <AlertTriangle className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          <span>
                            No email address is on file for {candidateName}, so they cannot be emailed.{' '}
                            <Link href={`/hr/candidates/${candidateId}`} className="underline">
                              Add it
                            </Link>
                          </span>
                        </p>
                      )}
                      {hasVideo && candidatePlace === 'remote' && shownInvite && shownInvite !== 'link' && (
                        <p className="mt-1.5 flex items-start gap-1.5 text-[11px] font-medium text-amber-700">
                          <AlertTriangle className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          <span>{candidateName} joins remotely but will not be sent the link — share it with them yourself.</span>
                        </p>
                      )}
                    </div>
                  </SchedulePanel>
                )}
              </div>

              <aside className="grid min-w-0 grid-cols-1 items-start gap-3.5 sm:grid-cols-2 lg:sticky lg:top-3 lg:grid-cols-1 lg:self-start">
                <section className="min-w-0 rounded-2xl border border-[#e6e4ef] bg-white p-4 sm:p-[18px]">
                  <h3 className="text-[17px] font-bold text-[#252943]">Interview at a glance</h3>
                  <div className="mt-3 rounded-xl p-[15px]" style={{ background: SCHEDULE_DATE_BACKGROUND }}>
                    <small className="block text-[10px] font-bold tracking-[1.5px] text-[#6744b3]">INTERVIEW SCHEDULE · IST</small>
                    <strong className={cn('mt-1 block text-[22px] font-bold leading-tight', start ? 'text-[#6042aa]' : 'text-[#a99bd4]')}>
                      {start ? whenDay : 'Date not set'}
                    </strong>
                    <span className="mt-0.5 block text-xs font-medium tabular-nums text-[#4f5670]">
                      {start ? whenTime : `Time not set · ${minutes} min`}
                    </span>
                  </div>
                  <dl className="mt-1">
                    <ScheduleGlanceRow label="Candidate">{application ? candidateName : 'Not selected'}</ScheduleGlanceRow>
                    <ScheduleGlanceRow label="Round & mode">{`${round} · ${modeTitle(effectiveMode)}`}</ScheduleGlanceRow>
                    <ScheduleGlanceRow label="Panel members">
                      {interviewerIds.length ? joinNames(interviewerIds.map(nameOf)) : 'None selected'}
                    </ScheduleGlanceRow>
                    <ScheduleGlanceRow label="Office Hub">{officeHubOn ? 'Enabled' : 'Disabled'}</ScheduleGlanceRow>
                    <ScheduleGlanceRow label="Candidate email">{inviteSummary}</ScheduleGlanceRow>
                  </dl>
                </section>
                <div className="flex min-w-0 items-start gap-2.5 rounded-[14px] border border-[#f4e3c8] bg-[#fff3df] p-[15px] text-xs text-[#805b26]">
                  <Lightbulb className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <div className="min-w-0">
                    <strong className="block text-[13px] font-bold">Before scheduling</strong>
                    <p className="mt-0.5 leading-relaxed">
                      Choose an eligible candidate, confirm the date and time, and select at least one interviewer. Candidate-facing
                      invitations must not expose internal Office Hub links.
                    </p>
                  </div>
                </div>
              </aside>
            </div>
          </div>

          <footer className="flex shrink-0 flex-wrap items-center gap-2.5 border-t border-[#e6e4ef] bg-white/95 px-3 py-3 sm:flex-nowrap sm:px-6 sm:py-3.5">
            <p
              aria-live="polite"
              className={cn(
                'flex min-w-0 basis-full items-start gap-1.5 text-xs sm:flex-1 sm:basis-auto',
                blocker ? 'text-[#805b26]' : 'text-[#16745d]',
              )}
            >
              {blocker ? (
                <Info className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              ) : (
                <CheckCircle2 className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              )}
              <span className="min-w-0">{blocker || summary.join(' · ')}</span>
            </p>
            <DialogClose asChild>
              <Button type="button" variant="outline" disabled={saving} className="rounded-[10px]">
                {uiText('cancel')}
              </Button>
            </DialogClose>
            <Button
              type="submit"
              disabled={saving || Boolean(blocker)}
              className="flex-1 gap-2 rounded-[10px] bg-[#7046ce] text-white hover:bg-[#6239c4] sm:flex-none"
            >
              {saving && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
              Schedule interview
              {!saving && <ArrowRight className="h-4 w-4" aria-hidden="true" />}
            </Button>
          </footer>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/* The schedule dialog's look (the user's "Schedule interview" design). */
const SCHEDULE_HERO_BACKGROUND = 'linear-gradient(110deg,#e9e0ff 30%,#f5dfee 68%,#ffe5bd)';
const SCHEDULE_DATE_BACKGROUND = 'linear-gradient(130deg,#ece5ff,#e6f5f6)';
/** Inputs and select boxes: the design's pale fill and soft border. */
const SCHEDULE_FIELD = 'mt-1.5 rounded-[9px] border-[#e0e1eb] bg-[#fafbfe] text-[#252943]';
const SCHEDULE_MODE_ICONS: Partial<Record<InterviewMode, ElementType>> = { 'In Person': Building2, Video, Hybrid: Combine };

/** A mode or invitation card: picked is a pale purple fill inside a 2px purple border. */
function scheduleChoiceCard(on: boolean) {
  return cn(
    'min-w-0 rounded-xl text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8054d8] focus-visible:ring-offset-1',
    on ? 'border-2 border-[#8054d8] bg-[#f1ebff] p-[9px] sm:p-[11px]' : 'border border-[#e4e4ed] bg-white p-2.5 hover:border-[#c8b6f0] sm:p-3',
  );
}

const scheduleInitials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map(part => part[0]?.toUpperCase() || '')
    .join('') || '?';

/** One numbered part of the schedule form: a tinted heading over a white card. */
function SchedulePanel({
  step,
  title,
  icon: Icon,
  tint,
  ink,
  tip,
  columns = 1,
  children,
}: {
  step: string;
  title: string;
  icon: ElementType;
  tint: string;
  ink: string;
  tip?: ReactNode;
  columns?: 1 | 2;
  children: ReactNode;
}) {
  return (
    <section className="min-w-0 overflow-hidden rounded-2xl border border-[#e6e4ef] bg-white">
      <h3 className="flex items-center gap-[9px] px-4 py-3 text-sm font-bold" style={{ background: tint, color: ink }}>
        <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span className="min-w-0 truncate">
          <span className="tabular-nums">{step}</span> · {title}
        </span>
        {tip ? (
          <InfoTip label={`About “${title}”`} className="text-current opacity-75">
            {tip}
          </InfoTip>
        ) : null}
      </h3>
      <div className={cn('grid grid-cols-1 gap-3 p-3 sm:p-4', columns === 2 && 'sm:grid-cols-2')}>{children}</div>
    </section>
  );
}

/** A label and its value in the side summary. */
function ScheduleGlanceRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0 border-b border-[#edf0f5] py-2.5 last:border-b-0">
      <dt className="text-[11px] text-[#747b90]">{label}</dt>
      <dd className="break-words text-sm font-semibold text-[#252943]">{children}</dd>
    </div>
  );
}

/** The field's shipped label: a renamed field shows its own words in place of the contextual question. */
const DEFAULT_INVITE_LABEL =
  INTERVIEW_SCHEDULE_FORM.fields.find(field => field.key === 'candidateInvite')?.label || 'Email the candidate';

/** "Priya", "Priya and Ravi", "Priya, Ravi and Amit". */
function joinNames(names: string[]): string {
  if (names.length <= 1) return names[0] || '';
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/** At office | Remote, as a compact two-way switch that fits beside a name on a phone. */
function AttendanceToggle({
  value,
  onChange,
  label,
}: {
  value: InterviewAttendance;
  onChange: (value: InterviewAttendance) => void;
  label: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex shrink-0 rounded-lg border border-[#e0e1eb] bg-white p-0.5">
      {(['office', 'remote'] as const).map(place => {
        const on = value === place;
        const Icon = place === 'office' ? Building2 : Video;
        return (
          <button
            key={place}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => onChange(place)}
            className={cn(
              'inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium transition-colors',
              on ? 'bg-[#7046ce] text-white shadow-sm' : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900',
            )}
          >
            <Icon className="h-3.5 w-3.5" aria-hidden="true" />
            {INTERVIEW_ATTENDANCE_LABELS[place]}
          </button>
        );
      })}
    </div>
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

  const dateMissing = showDate && dateRequired && !dateValue;
  const reasonMissing = showReason && reasonRequired && !reason.trim();
  // The footer says what is still needed, in the words of the field's own label.
  const dateName = dateField ? dateField.label : withDateTime ? 'New date & time' : 'Date';
  const reasonName = reasonField ? reasonField.label : reasonLabel;
  const sectionTitle = showDate && showReason ? 'When & why' : showDate ? 'When' : reasonName;

  return (
    <HrThemedDialog
      open
      onOpenChange={next => {
        if (!next) onClose();
      }}
      title={title}
      subtitle={description || undefined}
      size="sm"
      preventClose={saving}
      message={dateMissing ? `${dateName} is required.` : reasonMissing ? `${reasonName} is required.` : undefined}
      messageTone="warn"
      actions={
        <>
          <Button type="button" variant="outline" disabled={saving} onClick={onClose}>
            Close
          </Button>
          <Button
            type="button"
            variant={destructive ? 'destructive' : 'default'}
            onClick={submit}
            disabled={saving || reasonMissing || dateMissing}
            className={cn('gap-2', !destructive && HR_DIALOG_PRIMARY)}
          >
            {saving && <Loader2 className="h-4 w-4 animate-spin" />} {confirmLabel}
          </Button>
        </>
      }
    >
      {(showDate || showReason) && (
        <HrDialogSection
          tone={destructive ? 'rose' : 'violet'}
          icon={showDate ? CalendarClock : MessageSquareText}
          title={sectionTitle}
          columns={1}
        >
          {showDate && (
            <div className="min-w-0">
              {dateField ? (
                <HrFieldLabel setting={dateField} />
              ) : (
                <Label className="text-xs">{withDateTime ? 'New date & time *' : 'Date *'}</Label>
              )}
              <Input
                type={withDateTime ? 'datetime-local' : 'date'}
                className={REASON_FIELD}
                value={dateValue}
                onChange={event => setDateValue(event.target.value)}
              />
            </div>
          )}
          {showReason && (
            <div className="min-w-0">
              {reasonField ? (
                <HrFieldLabel setting={reasonField} />
              ) : (
                <Label className="text-xs">
                  {reasonLabel} {optional ? '' : '*'}
                </Label>
              )}
              <Textarea
                rows={3}
                className={REASON_FIELD}
                value={reason}
                onChange={event => setReason(event.target.value)}
                placeholder={placeholder}
              />
            </div>
          )}
        </HrDialogSection>
      )}
    </HrThemedDialog>
  );
}

/** The reason dialog's inputs: the HR dialog fields, spaced below their label like the schedule form's. */
const REASON_FIELD = cn(HR_DIALOG_FIELD, 'mt-1.5');

/** Live pipeline stages, exported for the screens that need to know what "still in play" means. */
export const LIVE_PIPELINE_STAGES = PIPELINE_STAGES;
