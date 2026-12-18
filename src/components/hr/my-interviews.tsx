'use client';

import { useMemo, useState } from 'react';
import { CalendarCheck, History, Loader2, Lock, MapPin, MessageSquareText, Phone, ShieldCheck, Star, ThumbsUp, Video } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import Link from 'next/link';
import { useToast } from '@/hooks/use-toast';
import { useAuthorization } from '@/hooks/useAuthorization';
import { cn } from '@/lib/utils';
import {
  HR_COLLECTIONS,
  INTERVIEW_MODE_CHOICES,
  INTERVIEW_MODE_LABELS,
  INTERVIEW_RATING_CRITERIA,
  candidateAttendanceOf,
  interviewerAttendance,
  interviewMeetingMode,
  INTERVIEW_RECOMMENDATIONS,
  interviewFeedbackScore,
  type Candidate,
  type HrSettings,
  type Interview,
  type InterviewFeedback,
  type InterviewRatings,
  type InterviewRecommendation,
  hrStatusLabel,
} from '@/lib/hr-requirement';
import { HrControlError, submitInterviewFeedback, type HrActor } from '@/lib/hr-requirement-service';
import { isHrFieldEmpty } from '@/lib/hr-field-control';
import { INTERVIEW_FEEDBACK_FORM, type InterviewFeedbackFieldKey } from '@/lib/hr-fields/interview';
import { HrAlertNotice, HrEmptyState, HrField, HrLoader, HrSection, hrBadgeTone } from './hr-ui';
import { HrFieldLabel, useHrFormFields } from './hr-fields';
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
import { useHrCollection, useHrConfig, useHrPermissions } from './use-hr-config';
import { ResumeLink } from './resume-file';
import { HrHeroBanner } from './hr-hero';
import { InfoTip } from '@/components/shared/info-tip';
import { StatusBadge } from '@/components/shared/status-badge';

/**
 * The interviewer's own screen, spec sections 25 and 26.
 *
 * Deliberately separate from the recruiter's interview list, and deliberately narrower. An
 * interviewer sees what they need to conduct the interview — the role, the candidate's experience
 * and skills, their resume — and nothing about salary, other panellists' scores, or what the
 * recruiter thinks. Showing an interviewer the rest is how a panel converges on the recruiter's
 * opinion instead of forming its own.
 *
 * Submitted feedback is append-only (control rule 63.6): the form closes after submission and only
 * an authorised reviser can add a correction, which is stored as a new revision beside the original.
 */

const formatWhen = (value: string | undefined) => {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
};

export default function MyInterviews() {
  const { actor, settings, loading: configLoading } = useHrConfig();
  const { can } = useAuthorization();
  // The Office Hub link only for those Office Hub will let in.
  const canOpenOfficeHub = can('View Module', 'Office Hub') || can('View', 'Office Hub.Meetings') || can('View All', 'Office Hub.Meetings');
  const { rows: interviews, loading } = useHrCollection<Interview>(HR_COLLECTIONS.interviews);
  const { rows: feedback } = useHrCollection<InterviewFeedback>(HR_COLLECTIONS.interviewFeedback);
  const { rows: candidates } = useHrCollection<Candidate>(HR_COLLECTIONS.candidates);
  const [feedbackFor, setFeedbackFor] = useState<Interview | null>(null);

  const mine = useMemo(() => {
    if (!actor) return [];
    return interviews
      .filter(interview => (interview.interviewerIds || []).includes(actor.userId))
      .filter(interview => interview.status !== 'CANCELLED')
      .sort((a, b) => (b.scheduledAt || '').localeCompare(a.scheduledAt || ''));
  }, [interviews, actor]);

  /** My submitted feedback per interview, with superseded revisions dropped. */
  const myFeedbackByInterview = useMemo(() => {
    if (!actor) return new Map<string, InterviewFeedback>();
    const mineOnly = feedback.filter(row => row.interviewerId === actor.userId);
    const superseded = new Set(mineOnly.map(row => row.revisionOf).filter(Boolean) as string[]);
    const map = new Map<string, InterviewFeedback>();
    for (const row of mineOnly) {
      if (superseded.has(row.id)) continue;
      map.set(row.interviewId, row);
    }
    return map;
  }, [feedback, actor]);

  const pending = mine.filter(interview => !myFeedbackByInterview.has(interview.id));
  const done = mine.filter(interview => myFeedbackByInterview.has(interview.id));

  if (loading || configLoading) return <HrLoader label="Loading your interviews…" />;

  const renderCard = (interview: Interview) => {
    const submitted = myFeedbackByInterview.get(interview.id);
    const candidate = candidates.find(row => row.id === interview.candidateId);
    const live = ['SCHEDULED', 'RESCHEDULED'].includes(interview.status);
    // Where *I* sit: my own answer on a hybrid interview, else what the mode implies.
    const remote = actor ? interviewerAttendance(interview, actor.userId) === 'remote' : false;
    const byPhone = interview.mode === 'Telephonic';
    const hybrid = interviewMeetingMode(interview.mode) === 'Hybrid';
    // Joining is the thing to do for a remote interviewer; at the office it is only a fallback.
    const joinFirst = live && remote && Boolean(interview.meetingLink);
    const venue = (interview.location || '').trim();
    const modeTitle =
      INTERVIEW_MODE_CHOICES.find(choice => choice.mode === interview.mode)?.title || INTERVIEW_MODE_LABELS[interview.mode] || interview.mode;

    return (
      <Card key={interview.id} className="border-white/60 bg-white/80 shadow-sm backdrop-blur-sm">
        <CardContent className="p-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <p className="truncate text-sm font-semibold text-slate-800">{interview.candidateName}</p>
                <StatusBadge status={interview.status} tone={hrBadgeTone(interview.status)}>
                  {hrStatusLabel(interview.status)}
                </StatusBadge>
                {submitted && (
                  <StatusBadge tone="success">
                    <ShieldCheck className="h-3 w-3" /> Feedback submitted
                  </StatusBadge>
                )}
              </div>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {interview.designation || 'Role not stated'} · {interview.requirementNumber} · {interview.round}
              </p>
              <p className="mt-1 text-xs font-medium text-slate-700">{formatWhen(interview.scheduledAt)}</p>
              <div
                className={cn(
                  'mt-1.5 inline-flex max-w-full items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium',
                  remote ? 'bg-indigo-50 text-indigo-800' : 'bg-emerald-50 text-emerald-800',
                )}
              >
                {byPhone ? (
                  <Phone className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                ) : remote ? (
                  <Video className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                ) : (
                  <MapPin className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                )}
                <span className="truncate">
                  {byPhone
                    ? 'By phone'
                    : remote
                      ? interview.meetingLink
                        ? 'You join remotely'
                        : 'You join remotely — the link will follow'
                      : `At office — ${venue || 'venue to be confirmed'}`}
                </span>
                {!remote && !byPhone && interview.locationMapUrl && (
                  <a
                    href={interview.locationMapUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="shrink-0 font-medium text-indigo-700 hover:underline"
                  >
                    Map
                  </a>
                )}
              </div>
            </div>

            <div className="flex shrink-0 flex-wrap gap-2">
              {interview.meetingLink && live && (
                <Button asChild size="sm" variant={joinFirst ? 'default' : 'outline'} className="gap-1.5">
                  <a href={interview.meetingLink} target="_blank" rel="noreferrer">
                    <Video className="h-3.5 w-3.5" /> Join
                  </a>
                </Button>
              )}
              {interview.officeHubMeetingId && canOpenOfficeHub && (
                <Button asChild size="sm" variant={joinFirst ? 'outline' : 'ghost'} className="gap-1.5" title="Open the Office Hub meeting">
                  <Link href={`/office-hub/meetings/${interview.officeHubMeetingId}`}>
                    <CalendarCheck className="h-3.5 w-3.5" /> Office Hub
                  </Link>
                </Button>
              )}
              <Button
                size="sm"
                variant={submitted || joinFirst ? 'outline' : 'default'}
                className="gap-1.5"
                onClick={() => setFeedbackFor(interview)}
              >
                {submitted ? (
                  <>
                    <Lock className="h-3.5 w-3.5" /> View feedback
                  </>
                ) : (
                  <>
                    <Star className="h-3.5 w-3.5" /> Give feedback
                  </>
                )}
              </Button>
            </div>
          </div>

          {/* The restricted candidate view of section 25 — no CTC, no panel scores. */}
          <div className="mt-3 grid grid-cols-2 gap-3 border-t border-slate-100 pt-3 lg:grid-cols-4">
            <HrField label="Experience">
              {candidate?.totalExperienceYears ? `${candidate.totalExperienceYears} yrs` : '—'}
            </HrField>
            <HrField label="Current company">{candidate?.currentCompany || '—'}</HrField>
            <HrField label="Qualification">{candidate?.qualification || '—'}</HrField>
            <HrField label="Mode">
              {modeTitle}
              {hybrid ? ` · candidate ${candidateAttendanceOf(interview) === 'remote' ? 'remote' : 'at office'}` : ''}
            </HrField>
            {candidate?.skills?.length ? (
              <div className="col-span-2 lg:col-span-4">
                <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Skills</p>
                <div className="mt-1 flex flex-wrap gap-1">
                  {candidate.skills.slice(0, 12).map(skill => (
                    <Badge key={skill} variant="neutral">{skill}</Badge>
                  ))}
                </div>
              </div>
            ) : null}
            {(candidate?.resumeFileId || candidate?.resumeUrl) && (
              <div className="col-span-2 lg:col-span-4">
                <ResumeLink candidate={candidate} className="text-xs font-medium text-indigo-700 underline">
                  Open resume
                </ResumeLink>
              </div>
            )}
          </div>
        </CardContent>
      </Card>
    );
  };

  return (
    <div>
      <HrHeroBanner
        eyebrow="PEOPLE & CULTURE · RECRUITMENT"
        title="My Interviews"
        subtitle={`Panels you sit on: ${pending.length} awaiting your feedback · ${done.length} completed`}
      />

      {mine.length === 0 ? (
        <HrEmptyState
          icon={CalendarCheck}
          title="No interviews assigned to you"
          description="When HR schedules you onto a panel, the interview and its feedback form appear here."
        />
      ) : (
        <div className="space-y-4">
          {pending.length > 0 && (
            <HrSection title="Awaiting your feedback" description="Feedback cannot be changed once submitted.">
              <div className="space-y-3">{pending.map(renderCard)}</div>
            </HrSection>
          )}
          {done.length > 0 && (
            <HrSection title="Completed">
              <div className="space-y-3">{done.map(renderCard)}</div>
            </HrSection>
          )}
        </div>
      )}

      <FeedbackDialog
        interview={feedbackFor}
        existing={feedbackFor ? myFeedbackByInterview.get(feedbackFor.id) || null : null}
        actor={actor}
        settings={settings}
        onClose={() => setFeedbackFor(null)}
      />
    </div>
  );
}

/* ------------------------------------------------------------------------------------------------
 * Feedback form (spec sections 25, 26)
 * ---------------------------------------------------------------------------------------------- */

function FeedbackDialog({
  interview,
  existing,
  actor,
  settings,
  onClose,
}: {
  interview: Interview | null;
  existing: InterviewFeedback | null;
  actor: HrActor | null;
  settings: HrSettings;
  onClose: () => void;
}) {
  const { toast } = useToast();
  const fields = useHrFormFields(settings, INTERVIEW_FEEDBACK_FORM);
  const permissions = useHrPermissions();
  const [ratings, setRatings] = useState<InterviewRatings>({});
  const [recommendation, setRecommendation] = useState<InterviewRecommendation | ''>('');
  const [strengths, setStrengths] = useState('');
  const [concerns, setConcerns] = useState('');
  const [comments, setComments] = useState('');
  const [revising, setRevising] = useState(false);
  const [revisionReason, setRevisionReason] = useState('');
  const [saving, setSaving] = useState(false);

  const canRevise = permissions.can('Revise Feedback', 'My Interviews') || settings.interviews.allowAuthorFeedbackRevision;
  const readOnly = Boolean(existing) && !revising;

  const activeRatings = readOnly ? existing?.ratings || {} : ratings;
  const activeRecommendation = readOnly ? existing?.recommendation : recommendation;
  const score = interviewFeedbackScore(activeRatings);

  /**
   * A field shows when HR shows it — and, on submitted feedback, whenever it holds an answer, so
   * hiding a field later never hides what a panel member recorded.
   */
  const showsField = (key: InterviewFeedbackFieldKey, recorded: unknown) =>
    fields.shows(key) || (readOnly && !isHrFieldEmpty(recorded));
  const shownCriteria = INTERVIEW_RATING_CRITERIA.filter(criterion => showsField(criterion, activeRatings[criterion]));

  // The Interviews setting keeps its own rule on top of field control: "Not Recommended" needs comments.
  const rejectionNeedsComments =
    activeRecommendation === 'Not Recommended' && settings.interviews.requireCommentsOnRejection;
  const commentsSetting = fields.field('comments');
  const commentsField = rejectionNeedsComments ? { ...commentsSetting, visible: true, required: true } : commentsSetting;

  const startRevision = () => {
    setRatings(existing?.ratings || {});
    setRecommendation(existing?.recommendation || '');
    setStrengths(existing?.strengths || '');
    setConcerns(existing?.concerns || '');
    setComments(existing?.comments || '');
    setRevising(true);
  };

  const submit = async () => {
    if (!actor || !interview) return;
    if (!recommendation) {
      toast({ title: 'Select your recommendation', variant: 'destructive' });
      return;
    }
    const gap = fields.missing({
      technicalKnowledge: ratings.technicalKnowledge,
      relevantExperience: ratings.relevantExperience,
      problemSolving: ratings.problemSolving,
      communication: ratings.communication,
      leadership: ratings.leadership,
      roleSuitability: ratings.roleSuitability,
      cultureBehaviour: ratings.cultureBehaviour,
      strengths,
      concerns,
      comments,
    });
    if (gap) {
      toast({ title: 'Fill in the form', description: `${gap} is required.`, variant: 'destructive' });
      return;
    }
    setSaving(true);
    try {
      await submitInterviewFeedback(
        {
          interviewId: interview.id,
          ratings,
          recommendation,
          strengths,
          concerns,
          comments,
          revisionOf: revising && existing ? existing.id : undefined,
          revisionReason: revising ? revisionReason : undefined,
        },
        actor,
        { hasRevisePermission: permissions.can('Revise Feedback', 'My Interviews') },
      );
      toast({
        title: revising ? 'Revision recorded' : 'Feedback submitted',
        description: 'Your evaluation is timestamped and cannot be edited.',
      });
      setRatings({});
      setRecommendation('');
      setStrengths('');
      setConcerns('');
      setComments('');
      setRevising(false);
      setRevisionReason('');
      onClose();
    } catch (error) {
      toast({
        title: 'Could not submit feedback',
        description: error instanceof HrControlError || error instanceof Error ? error.message : 'Something went wrong.',
        variant: 'destructive',
      });
    } finally {
      setSaving(false);
    }
  };

  if (!interview) return null;

  const showsStrengths = showsField('strengths', existing?.strengths);
  const showsConcerns = showsField('concerns', existing?.concerns);
  const showsComments = commentsField.visible || (readOnly && !isHrFieldEmpty(existing?.comments));
  const ratedCount = shownCriteria.filter(criterion => Number(activeRatings[criterion]) > 0).length;

  // The footer's live line: what still stands between the panel member and submitting.
  const gapNow = readOnly
    ? null
    : revising && !revisionReason.trim()
      ? `${fields.field('revisionReason').label} is required.`
      : !recommendation
        ? 'Select your recommendation.'
        : (() => {
            const gap = fields.missing({
              technicalKnowledge: ratings.technicalKnowledge,
              relevantExperience: ratings.relevantExperience,
              problemSolving: ratings.problemSolving,
              communication: ratings.communication,
              leadership: ratings.leadership,
              roleSuitability: ratings.roleSuitability,
              cultureBehaviour: ratings.cultureBehaviour,
              strengths,
              concerns,
              comments,
            });
            if (gap) return `${gap} is required.`;
            if (rejectionNeedsComments && !comments.trim()) return `${commentsField.label} is required when you do not recommend the candidate.`;
            return null;
          })();

  return (
    <HrThemedDialog
      open
      onOpenChange={next => {
        if (!next) onClose();
      }}
      eyebrow="PEOPLE & CULTURE · RECRUITMENT"
      title={`${interview.candidateName} — ${interview.round}`}
      subtitle={`${interview.designation || 'Role not stated'} · ${interview.requirementNumber}`}
      size="lg"
      preventClose={saving}
      message={
        readOnly
          ? canRevise
            ? 'Submitted. A revision is stored beside the original.'
            : 'Submitted feedback is locked.'
          : gapNow || `Ready to ${revising ? 'submit the revision' : 'submit'}.`
      }
      messageTone={readOnly ? 'muted' : gapNow ? 'warn' : 'ok'}
      actions={
        <>
          <Button type="button" variant="outline" disabled={saving} onClick={onClose}>
            Close
          </Button>
          {readOnly ? (
            canRevise ? (
              <Button type="button" variant="outline" onClick={startRevision}>
                Submit a revision
              </Button>
            ) : (
              <Button type="button" disabled className={cn('gap-2', HR_DIALOG_PRIMARY)}>
                <Lock className="h-4 w-4" /> Locked
              </Button>
            )
          ) : (
            <Button
              type="button"
              onClick={submit}
              disabled={saving || !recommendation || (revising && !revisionReason.trim())}
              className={cn('gap-2', HR_DIALOG_PRIMARY)}
            >
              {saving && <Loader2 className="h-4 w-4 animate-spin" />} {revising ? 'Submit revision' : 'Submit feedback'}
            </Button>
          )}
        </>
      }
      aside={
        <>
          <HrDialogProfile name={interview.candidateName} line={interview.designation || 'Role not stated'} placeholder="Candidate" />
          <HrDialogAsideCard title="At a glance">
            {shownCriteria.length > 0 && (
              <HrDialogProgress value={ratedCount} max={shownCriteria.length} label={`${ratedCount} of ${shownCriteria.length} rated`} />
            )}
            <HrGlanceRow label="Round" value={interview.round} />
            <HrGlanceRow label="Scheduled" value={interview.scheduledAt ? formatWhen(interview.scheduledAt) : undefined} />
            <HrGlanceRow label="Requirement" value={interview.requirementNumber} />
            <HrGlanceRow label="Recommendation" value={activeRecommendation || undefined} />
          </HrDialogAsideCard>
          {!readOnly && (
            <HrDialogHint title="Before submitting">
              Your evaluation is timestamped and cannot be edited once submitted. A correction is stored as a new revision beside the
              original.
            </HrDialogHint>
          )}
        </>
      }
    >
      {readOnly && (
        <HrAlertNotice tone="blue" title="Submitted">
          Recorded {existing?.submittedAt?.toDate?.().toLocaleString('en-IN') || 'earlier'}
          {existing?.revisionNumber && existing.revisionNumber > 1 ? ` · revision ${existing.revisionNumber}` : ''}. Submitted
          feedback cannot be edited.
        </HrAlertNotice>
      )}

      <HrDialogSections>
        {revising && (
          <HrDialogSection tone="amber" icon={History} title="Revision" columns={1}>
            <div className="min-w-0">
              <HrFieldLabel
                setting={fields.field('revisionReason')}
                tip="The original evaluation is kept; this is stored beside it as a new revision."
              />
              <Textarea rows={2} className={FEEDBACK_FIELD} value={revisionReason} onChange={event => setRevisionReason(event.target.value)} />
            </div>
          </HrDialogSection>
        )}

        <HrDialogSection
          tone="violet"
          icon={Star}
          title="Ratings"
          columns={1}
          hidden={shownCriteria.length === 0 && !fields.shows('averageScore')}
        >
          {/* 1–5 rating rows. Buttons rather than a slider: a panel member on a phone between two
              interviews should be able to tap seven scores without dragging anything. */}
          {shownCriteria.length > 0 && (
            <div className="space-y-2">
              {shownCriteria.map(criterion => {
                const setting = fields.field(criterion);
                return (
                  <div key={criterion} className="flex items-center justify-between gap-3">
                    <div className="flex min-w-0 flex-1 items-center gap-1">
                      <p className="min-w-0 truncate text-sm text-slate-700">
                        {setting.label}
                        {setting.required && <span className="text-rose-600"> *</span>}
                      </p>
                      {setting.help ? <InfoTip label={`About “${setting.label}”`}>{setting.help}</InfoTip> : null}
                    </div>
                    <div className="flex shrink-0 gap-1">
                      {[1, 2, 3, 4, 5].map(value => {
                        const selected = Number(activeRatings[criterion]) === value;
                        return (
                          <button
                            key={value}
                            type="button"
                            disabled={readOnly}
                            onClick={() => setRatings(current => ({ ...current, [criterion]: value }))}
                            className={cn(
                              'h-8 w-8 rounded-[9px] border text-xs font-semibold transition-colors',
                              selected
                                ? 'border-[#7545d6] bg-[#7545d6] text-white'
                                : 'border-[#e0e2eb] bg-[#fafbfe] text-slate-600 hover:border-[#b9a5ea]',
                              readOnly && 'cursor-default opacity-80',
                            )}
                          >
                            {value}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {fields.shows('averageScore') && (
            <div className="flex items-center justify-between rounded-[10px] bg-[#f4f1fd] px-3 py-2">
              <span className="flex min-w-0 items-center gap-1">
                <span className="text-xs font-medium text-slate-600">{fields.field('averageScore').label}</span>
                {fields.field('averageScore').help ? (
                  <InfoTip label={`About “${fields.field('averageScore').label}”`}>{fields.field('averageScore').help}</InfoTip>
                ) : null}
              </span>
              <span className="text-sm font-semibold tabular-nums text-[#6843b7]">{score || '—'}/5</span>
            </div>
          )}
        </HrDialogSection>

        <HrDialogSection tone="blue" icon={ThumbsUp} title="Recommendation" columns={1}>
          <div className="min-w-0">
            <HrFieldLabel setting={fields.field('recommendation')} />
            <Select
              value={activeRecommendation || ''}
              onValueChange={value => setRecommendation(value as InterviewRecommendation)}
              disabled={readOnly}
            >
              <SelectTrigger className={cn(FEEDBACK_FIELD, 'text-left')}><SelectValue placeholder="Select" /></SelectTrigger>
              <SelectContent>
                {INTERVIEW_RECOMMENDATIONS.map(value => (
                  <SelectItem key={value} value={value}>{value}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </HrDialogSection>

        <HrDialogSection
          tone="mint"
          icon={MessageSquareText}
          title="Notes"
          columns={1}
          hidden={!showsStrengths && !showsConcerns && !showsComments}
        >
          {showsStrengths && (
            <div className="min-w-0">
              <HrFieldLabel setting={fields.field('strengths')} />
              <Textarea rows={2} className={FEEDBACK_FIELD} value={readOnly ? existing?.strengths || '' : strengths} onChange={event => setStrengths(event.target.value)} disabled={readOnly} />
            </div>
          )}
          {showsConcerns && (
            <div className="min-w-0">
              <HrFieldLabel setting={fields.field('concerns')} />
              <Textarea rows={2} className={FEEDBACK_FIELD} value={readOnly ? existing?.concerns || '' : concerns} onChange={event => setConcerns(event.target.value)} disabled={readOnly} />
            </div>
          )}
          {showsComments && (
            <div className="min-w-0">
              <HrFieldLabel setting={commentsField} />
              <Textarea
                rows={3}
                className={FEEDBACK_FIELD}
                value={readOnly ? existing?.comments || '' : comments}
                onChange={event => setComments(event.target.value)}
                disabled={readOnly}
                placeholder={rejectionNeedsComments && !readOnly ? 'Required when you do not recommend a candidate' : undefined}
              />
            </div>
          )}
        </HrDialogSection>
      </HrDialogSections>
    </HrThemedDialog>
  );
}

/** The feedback form's inputs: the HR dialog fields, spaced below their label. */
const FEEDBACK_FIELD = cn(HR_DIALOG_FIELD, 'mt-1.5');
