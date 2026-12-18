import { defineHrForm, type HrFormDef } from '../hr-field-control';

/**
 * The forms of `src/components/hr/interview-panel.tsx` (schedule, reschedule, cancel) and
 * `src/components/hr/my-interviews.tsx` (the interviewer's feedback). Keys are the forms' own state
 * keys; the rating criteria use the keys of `INTERVIEW_RATING_CRITERIA` in `hr-policy.ts`.
 *
 * Locked: what the service refuses to save without — the candidate an interview is booked for, its
 * date and time and its panel (`scheduleInterview`), the new time and reason of a reschedule
 * (`rescheduleInterview`), the reason of a cancellation (`cancelInterview`), and the interviewer's
 * recommendation and a revision's reason (`submitInterviewFeedback`).
 */
export const INTERVIEW_SCHEDULE_FORM = defineHrForm({
  key: 'interviewSchedule',
  title: 'Schedule interview',
  where: 'Interviews › Schedule interview',
  fields: [
    { key: 'applicationId', label: 'Candidate', locked: true, note: 'The shortlisted candidate the interview is booked for.' },
    {
      key: 'round',
      label: 'Round',
      noRequired: true,
      note: 'Defaults to HR Round when hidden. Final and Director rounds move the candidate to Final interview.',
    },
    {
      key: 'mode',
      label: 'Mode',
      noRequired: true,
      note: 'At office, Remote or Both. At office asks for the venue, Remote for the video link, Both for the two. Defaults to At office when hidden.',
    },
    { key: 'scheduledAt', label: 'Date & time', locked: true, note: 'The panel is notified of this time.' },
    { key: 'durationMinutes', label: 'Duration (minutes)', note: '45 minutes when hidden or left blank.' },
    { key: 'location', label: 'Venue', note: 'Asked for in-person, walk-in and hybrid interviews. Starts from HR Settings › Interviews › Default venue.' },
    {
      key: 'locationMapUrl',
      label: 'Map link',
      note: 'A Google Maps link to the venue, sent with the address in the candidate’s and the panel’s invitations. Starts from HR Settings › Interviews.',
    },
    {
      key: 'meetingLink',
      label: 'Meeting link',
      note: 'Asked for video and hybrid interviews. Left blank, Office Hub creates a Google Meet link (HR Settings › Interviews), so "required" is not checked then.',
    },
    {
      key: 'addToOfficeHub',
      label: 'Add to Office Hub',
      noRequired: true,
      note: 'Raises an Office Hub meeting for the interview. Shown when HR Settings › Interviews has Office Hub meetings on.',
    },
    { key: 'interviewerIds', label: 'Panel', locked: true, note: 'The interviewers; each gets the feedback form.' },
    {
      key: 'candidateAttendance',
      label: 'Candidate joins',
      noRequired: true,
      note: 'Asked when the mode is Both: whether the candidate comes to the office or joins by the video link. Defaults to HR Settings › Interviews › Office Hub meetings when hidden.',
    },
    {
      key: 'panelAttendance',
      label: 'Who joins from where',
      noRequired: true,
      note: 'Asked when the mode is Both: At office or Remote for each interviewer. Remote interviewers join by the link from Office Hub. Defaults to HR Settings › Interviews › Office Hub meetings when hidden.',
    },
    {
      key: 'candidateInvite',
      label: 'Email the candidate',
      noRequired: true,
      note: 'With the meeting link, without it (date, time and venue only), or not at all. Pre-answered from HR Settings › Interviews › Office Hub meetings; when hidden, that default is used, or no email when the setting asks every time.',
    },
  ],
});

export const INTERVIEW_RESCHEDULE_FORM = defineHrForm({
  key: 'interviewReschedule',
  title: 'Reschedule interview',
  where: 'Interviews › Reschedule',
  fields: [
    { key: 'scheduledAt', label: 'New date & time', locked: true, note: 'Replaces the interview’s time; the old one is kept in its history.' },
    { key: 'reason', label: 'Reason', locked: true, note: 'A reschedule must say why, so the interview history explains itself.' },
  ],
});

export const INTERVIEW_CANCEL_FORM = defineHrForm({
  key: 'interviewCancel',
  title: 'Cancel interview',
  where: 'Interviews › Cancel',
  fields: [{ key: 'reason', label: 'Reason', locked: true, note: 'A cancellation must say why, so the interview history explains itself.' }],
});

export const INTERVIEW_FEEDBACK_FORM = defineHrForm({
  key: 'interviewFeedback',
  title: 'Interview feedback',
  where: 'My Interviews › Give feedback',
  fields: [
    // One row of 1–5 buttons per criterion. A hidden criterion is simply not rated: the average
    // score is the mean of the criteria the interviewer rated.
    { key: 'technicalKnowledge', label: 'Technical knowledge', group: 'Ratings' },
    { key: 'relevantExperience', label: 'Relevant experience', group: 'Ratings' },
    { key: 'problemSolving', label: 'Problem solving', group: 'Ratings' },
    { key: 'communication', label: 'Communication', group: 'Ratings' },
    { key: 'leadership', label: 'Leadership', group: 'Ratings' },
    { key: 'roleSuitability', label: 'Role suitability', group: 'Ratings' },
    { key: 'cultureBehaviour', label: 'Culture / behaviour', group: 'Ratings' },
    { key: 'averageScore', label: 'Average score', group: 'Ratings', noRequired: true, note: 'Worked out from the ratings; hiding it only hides the figure.' },

    { key: 'recommendation', label: 'Recommendation', group: 'Evaluation', locked: true, note: 'Feeds the panel’s recommendation and its dissent flag.' },
    { key: 'strengths', label: 'Strengths', group: 'Evaluation' },
    { key: 'concerns', label: 'Concerns', group: 'Evaluation' },
    {
      key: 'comments',
      label: 'Comments',
      group: 'Evaluation',
      note: 'While Interviews › “Require comments when a candidate is not recommended” is on, comments are shown and required for “Not Recommended” even if hidden or optional here.',
    },

    {
      key: 'revisionReason',
      label: 'Why is this being revised?',
      group: 'Revision',
      locked: true,
      note: 'Asked only when submitted feedback is revised; a revision must say why.',
    },
  ],
});

export type InterviewFeedbackFieldKey = (typeof INTERVIEW_FEEDBACK_FORM.fields)[number]['key'];

export const INTERVIEW_FORMS: HrFormDef[] = [
  INTERVIEW_SCHEDULE_FORM,
  INTERVIEW_RESCHEDULE_FORM,
  INTERVIEW_CANCEL_FORM,
  INTERVIEW_FEEDBACK_FORM,
];
