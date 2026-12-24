import test from 'node:test';
import assert from 'node:assert/strict';
import {
  asInterviewReminderEmail,
  calendarDaysBetween,
  candidateReminderDayLabel,
  describeClash,
  dueCandidateReminder,
  dueFeedbackReminders,
  feedbackReminderHoursOf,
  feedbackReminderWindowOpen,
  interviewBusyWindows,
  interviewReminderIntro,
  interviewStartMs,
  interviewWindowMs,
  istClock,
  istDateOf,
  meetingBusyWindows,
  moveInList,
  nextPlannedRound,
  panelConflicts,
  roundPlanChoices,
  roundPlanProgress,
  roundsNotDone,
  selectionGateVerdict,
  submittedFeedbackByInterview,
  INTERVIEW_REMINDER_SUBJECT,
} from '../src/lib/hr-interview-planning.ts';
import { DEFAULT_HR_INTERVIEW_PLANNING_SETTINGS } from '../src/lib/hr-recruitment-automation.ts';
import { DEFAULT_INTERVIEW_EMAIL_SETTINGS, renderInterviewEmail } from '../src/lib/hr-interview-email.ts';
import { INTERVIEW_ROUNDS } from '../src/lib/hr-policy.ts';

const iso = value => new Date(value).toISOString();

test('a stored interview time is India wall-clock time; a zoned value is read as written', () => {
  assert.equal(iso(interviewStartMs('2026-12-24T10:30')), '2026-12-24T05:00:00.000Z');
  assert.equal(iso(interviewStartMs('2026-12-24 10:30:00')), '2026-12-24T05:00:00.000Z');
  assert.equal(iso(interviewStartMs('2026-12-24T10:30:00.000Z')), '2026-12-24T10:30:00.000Z');
  assert.equal(iso(interviewStartMs('2026-12-24T10:30+05:30')), '2026-12-24T05:00:00.000Z');
  assert.equal(interviewStartMs(''), null);
  assert.equal(interviewStartMs('tomorrow at ten'), null);
  assert.equal(interviewStartMs('2026-13-01T10:00'), null);
  const span = interviewWindowMs({ scheduledAt: '2026-12-24T10:30', durationMinutes: undefined });
  assert.equal((span.end - span.start) / 60000, 45, 'the default 45 minutes');
});

test('India dates and clocks', () => {
  assert.equal(istDateOf(Date.parse('2026-12-23T19:00:00Z')), '2026-12-24', '00:30 IST is the next day');
  assert.equal(istClock('2026-12-24T05:00:00Z'), '10:30 AM');
  assert.equal(istClock('2026-12-24T12:15:00Z'), '5:45 PM');
  assert.equal(calendarDaysBetween('2026-12-31', '2027-01-02'), 2);
});

const interview = (over = {}) => ({
  id: 'i1',
  applicationId: 'a1',
  candidateName: 'Asha Rao',
  round: 'Technical Round',
  status: 'SCHEDULED',
  scheduledAt: '2026-12-24T10:30',
  durationMinutes: 45,
  interviewerIds: ['u1', 'u2'],
  ...over,
});

test('busy windows: live interviews for the asked people, never this interview or a cancelled one', () => {
  const windows = interviewBusyWindows(
    [
      interview(),
      interview({ id: 'i2', status: 'CANCELLED' }),
      interview({ id: 'i3', status: 'COMPLETED' }),
      interview({ id: 'i4', isDeleted: true }),
      interview({ id: 'i5', interviewerIds: ['u3'] }),
    ],
    { userIds: ['u1', 'u3'], excludeInterviewId: 'i5' },
  );
  assert.deepEqual(windows.map(row => [row.userId, row.kind, row.label]), [['u1', 'interview', 'Interview with Asha Rao']]);
  assert.equal(windows[0].startAt, '2026-12-24T05:00:00.000Z');
  assert.equal(windows[0].endAt, '2026-12-24T05:45:00.000Z');
});

test('busy windows from meetings: no title, no drafts or cancelled, no interview meetings', () => {
  const windows = meetingBusyWindows(
    [
      { id: 'm1', status: 'Scheduled', startAt: '2026-12-24T05:15:00Z', endAt: '2026-12-24T06:00:00Z', participantUserIds: ['u2', 'u9'] },
      { id: 'm2', status: 'Draft', startAt: '2026-12-24T05:15:00Z', endAt: '2026-12-24T06:00:00Z', participantUserIds: ['u2'] },
      { id: 'm3', status: 'Cancelled', startAt: '2026-12-24T05:15:00Z', endAt: '2026-12-24T06:00:00Z', participantUserIds: ['u2'] },
      { id: 'm4', status: 'Scheduled', startAt: '2026-12-24T05:15:00Z', endAt: '2026-12-24T06:00:00Z', participantUserIds: ['u2'], hrInterviewId: 'i1' },
      { id: 'm5', status: 'Scheduled', isDeleted: true, startAt: '2026-12-24T05:15:00Z', endAt: '2026-12-24T06:00:00Z', participantUserIds: ['u2'] },
      { id: 'm6', status: 'Scheduled', startAt: '2026-12-26T05:15:00Z', endAt: '2026-12-26T06:00:00Z', participantUserIds: ['u2'] },
    ],
    { userIds: ['u1', 'u2'], from: Date.parse('2026-12-23T18:30:00Z'), to: Date.parse('2026-12-24T18:30:00Z') },
  );
  assert.deepEqual(windows.map(row => [row.userId, row.label]), [['u2', 'Busy — meeting']]);
});

test('clashes per person, touching is not a clash', () => {
  const busy = [
    ...interviewBusyWindows([interview({ id: 'other', candidateName: 'Ravi Das', scheduledAt: '2026-12-24T10:00', durationMinutes: 45 })]),
    ...meetingBusyWindows([{ id: 'm1', status: 'Scheduled', startAt: '2026-12-24T05:30:00Z', endAt: '2026-12-24T06:30:00Z', participantUserIds: ['u2'] }]),
    // Ends exactly when the new interview starts.
    ...meetingBusyWindows([{ id: 'm2', status: 'Scheduled', startAt: '2026-12-24T04:30:00Z', endAt: '2026-12-24T05:15:00Z', participantUserIds: ['u3'] }]),
  ];
  const conflicts = panelConflicts({ scheduledAt: '2026-12-24T10:45', durationMinutes: 30, panelIds: ['u1', 'u2', 'u3'], busy });
  // u1 and u2 sit on "Ravi Das" 10:00–10:45 — touching, so no clash there; u2's meeting 11:00–12:00 overlaps 10:45–11:15.
  assert.deepEqual(conflicts.map(row => row.userId), ['u2']);
  assert.equal(describeClash(conflicts[0].clashes[0], '2026-12-24'), 'Busy — meeting, 11:00 AM – 12:00 PM');

  const overlapping = panelConflicts({ scheduledAt: '2026-12-24T10:30', durationMinutes: 45, panelIds: ['u1', 'u2'], busy });
  assert.deepEqual(overlapping.map(row => [row.userId, row.clashes.length]), [['u1', 1], ['u2', 2]]);
  assert.equal(overlapping[0].clashes[0].label, 'Interview with Ravi Das');
  assert.deepEqual(panelConflicts({ scheduledAt: '', panelIds: ['u1'], busy }), []);
});

test('round plan: done, booked, next, later; the next round is preselected', () => {
  const plan = ['Technical Round', 'HR Round', 'Management Round'];
  const interviews = [
    interview({ id: 'i1', status: 'COMPLETED' }),
    interview({ id: 'i2', round: 'HR Round', status: 'CANCELLED' }),
    interview({ id: 'i9', applicationId: 'other', round: 'HR Round', status: 'COMPLETED' }),
  ];
  const steps = roundPlanProgress({ applicationId: 'a1', interviews, roundPlan: plan });
  assert.deepEqual(steps.map(step => step.state), ['done', 'next', 'later']);
  assert.equal(nextPlannedRound(steps), 'HR Round');

  const booked = roundPlanProgress({ applicationId: 'a1', interviews: [...interviews, interview({ id: 'i3', round: 'HR Round', status: 'RESCHEDULED' })], roundPlan: plan });
  assert.deepEqual(booked.map(step => step.state), ['done', 'booked', 'next']);
  assert.equal(nextPlannedRound(booked), 'Management Round');

  // Feedback submitted on a still-scheduled interview: the round was held.
  const byFeedback = roundPlanProgress({
    applicationId: 'a1',
    interviews: [interview({ id: 'i4', round: 'Technical Round', status: 'SCHEDULED' })],
    roundPlan: plan,
    submittedFeedbackInterviewIds: ['i4'],
  });
  assert.equal(byFeedback[0].state, 'done');
  assert.deepEqual(roundsNotDone(booked), ['HR Round', 'Management Round']);
});

test('selection gate: off, warn and stop — and quiet when every round is done or the plan is off', () => {
  const plan = { ...DEFAULT_HR_INTERVIEW_PLANNING_SETTINGS, roundPlanEnabled: true };
  const steps = roundPlanProgress({ applicationId: 'a1', interviews: [interview({ status: 'COMPLETED' })], roundPlan: plan.roundPlan });

  const warn = selectionGateVerdict({ ...plan, selectionGate: 'warn' }, steps);
  assert.equal(warn.state, 'warn');
  assert.deepEqual(warn.pending, ['HR Round', 'Management Round']);
  assert.match(warn.message, /HR Round and Management Round are not done yet/);

  const stop = selectionGateVerdict({ ...plan, selectionGate: 'stop' }, steps);
  assert.equal(stop.state, 'stop');
  assert.match(stop.message, /HR Settings › AI & automation/);

  assert.equal(selectionGateVerdict({ ...plan, selectionGate: 'off' }, steps).state, 'clear');
  assert.equal(selectionGateVerdict({ ...plan, roundPlanEnabled: false, selectionGate: 'stop' }, steps).state, 'clear');
  const allDone = roundPlanProgress({
    applicationId: 'a1',
    interviews: plan.roundPlan.map((round, index) => interview({ id: `d${index}`, round, status: index === 2 ? 'FEEDBACK_PENDING' : 'COMPLETED' })),
    roundPlan: plan.roundPlan,
  });
  assert.equal(selectionGateVerdict({ ...plan, selectionGate: 'stop' }, allDone).state, 'clear');
});

test('the shipped round plan is technical, HR, management — all real rounds', () => {
  assert.deepEqual(DEFAULT_HR_INTERVIEW_PLANNING_SETTINGS.roundPlan, ['Technical Round', 'HR Round', 'Management Round']);
  for (const round of DEFAULT_HR_INTERVIEW_PLANNING_SETTINGS.roundPlan) assert.ok(INTERVIEW_ROUNDS.includes(round), round);
});

test('candidate reminders: on their India day only, once per interview date, never when told not to email', () => {
  // The sweep runs at 01:00 IST on 23 Dec (19:30 UTC on the 22nd).
  const sweep = Date.parse('2026-12-22T19:30:00Z');
  const due = dueCandidateReminder(interview(), { reminderDays: [1], now: sweep });
  assert.deepEqual(due, { key: '1:2026-12-24', daysBefore: 1, interviewDate: '2026-12-24' });

  assert.equal(dueCandidateReminder(interview({ candidateRemindersSent: ['1:2026-12-24'] }), { reminderDays: [1], now: sweep }), null, 'sent already');
  assert.deepEqual(
    dueCandidateReminder(interview({ candidateRemindersSent: ['1:2026-12-20'] }), { reminderDays: [1], now: sweep })?.key,
    '1:2026-12-24',
    'rescheduled: a fresh reminder for the new date',
  );
  assert.equal(dueCandidateReminder(interview(), { reminderDays: [2], now: sweep }), null, 'not its day');
  assert.equal(dueCandidateReminder(interview({ candidateInvite: 'none' }), { reminderDays: [1], now: sweep }), null);
  assert.equal(dueCandidateReminder(interview({ status: 'CANCELLED' }), { reminderDays: [1], now: sweep }), null);
  assert.equal(dueCandidateReminder(interview({ isDeleted: true }), { reminderDays: [1], now: sweep }), null);

  // Morning of the day: the 01:00 sweep on the 24th.
  const morning = Date.parse('2026-12-23T19:30:00Z');
  assert.equal(dueCandidateReminder(interview(), { reminderDays: [0, 1], now: morning })?.key, '0:2026-12-24');
  // An interview at 00:30 has started by the 01:00 sweep.
  assert.equal(dueCandidateReminder(interview({ scheduledAt: '2026-12-24T00:30' }), { reminderDays: [0], now: morning }), null);
});

test('the reminder email is the designed invitation, relabelled', () => {
  const rendered = renderInterviewEmail(
    {
      kind: 'invitation',
      candidateName: 'Asha Rao',
      designation: 'Site Engineer',
      round: 'HR Round',
      modeLabel: 'At office · in person',
      panel: ['Priya Nayak'],
      requirementRef: 'HR-REQ-2026-00007',
      interviewRef: 'HR-INT-2026-00003',
      date: '2026-12-24',
      startTime: '10:30',
      endTime: '11:15',
      timeZone: 'Asia/Kolkata',
      meetingUrl: null,
      venue: 'Plot 1015, Nayapalli',
      mapUrl: 'https://maps.app.goo.gl/x',
      reason: null,
      company: { name: 'Siddhartha Engineering Limited', tagline: '', address: '', logoUrl: null },
      headerImageUrl: null,
    },
    { ...DEFAULT_INTERVIEW_EMAIL_SETTINGS, subject: INTERVIEW_REMINDER_SUBJECT, intro: interviewReminderIntro(1) },
  );
  const email = asInterviewReminderEmail(rendered);
  assert.match(email.subject, /^Interview reminder — Site Engineer, Siddhartha Engineering Limited — Thursday, 24 December 2026$/);
  assert.ok(email.html.includes('INTERVIEW REMINDER') && !email.html.includes('INTERVIEW SCHEDULED'));
  assert.ok(email.html.includes('Interview reminder · SEL'));
  assert.ok(email.html.includes('<strong>Site Engineer</strong> at Siddhartha Engineering Limited is tomorrow'));
  assert.ok(email.html.includes('Open in Google Maps'), 'the venue and map, as in the invitation');
  assert.ok(email.text.startsWith('INTERVIEW REMINDER'));
});

test('feedback reminders: after the set hours, panel members without feedback, each once', () => {
  const ended = interview({ scheduledAt: '2026-12-20T10:00', durationMinutes: 60, interviewerIds: ['u1', 'u2', 'u3'], feedbackRemindedIds: ['u3'] });
  // Ends 11:00 IST on the 20th (05:30 UTC); 24 hours later is 05:30 UTC on the 21st.
  assert.deepEqual(dueFeedbackReminders(ended, { submittedBy: ['u1'], reminderHours: 24, now: Date.parse('2026-12-21T05:29:00Z') }), []);
  assert.deepEqual(dueFeedbackReminders(ended, { submittedBy: ['u1'], reminderHours: 24, now: Date.parse('2026-12-21T19:30:00Z') }), ['u2']);
  assert.deepEqual(dueFeedbackReminders({ ...ended, status: 'COMPLETED' }, { submittedBy: [], reminderHours: 24, now: Date.parse('2026-12-22T00:00:00Z') }), []);
  assert.deepEqual(dueFeedbackReminders({ ...ended, status: 'CANCELLED' }, { submittedBy: [], reminderHours: 24, now: Date.parse('2026-12-22T00:00:00Z') }), []);
  assert.equal(feedbackReminderWindowOpen(ended, { reminderHours: 24, now: Date.parse('2027-02-01T00:00:00Z') }), false, 'too old to chase');
  assert.equal(feedbackReminderHoursOf('abc'), 24);
  assert.equal(feedbackReminderHoursOf(0), 0);

  const byInterview = submittedFeedbackByInterview([
    { interviewId: 'i1', interviewerId: 'u1', submitted: true },
    { interviewId: 'i1', interviewerId: 'u2', submitted: false },
    { interviewId: 'i2', interviewerId: 'u2', submitted: true },
  ]);
  assert.deepEqual([...byInterview.get('i1')], ['u1']);
  assert.deepEqual([...byInterview.get('i2')], ['u2']);
});

test('settings helpers: reminder-day labels, round choices, reordering', () => {
  assert.equal(candidateReminderDayLabel(0), 'Morning of the day');
  assert.equal(candidateReminderDayLabel(1), 'Day before');
  assert.equal(candidateReminderDayLabel(3), '3 days before');
  assert.deepEqual(roundPlanChoices(['HR Round', 'Panel Round'], ['Technical Round', 'HR Round']), ['Technical Round', 'HR Round', 'Panel Round']);
  assert.deepEqual(moveInList(['a', 'b', 'c'], 2, -1), ['a', 'c', 'b']);
  assert.deepEqual(moveInList(['a', 'b', 'c'], 0, -1), ['a', 'b', 'c']);
});
