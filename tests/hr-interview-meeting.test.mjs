import test from 'node:test';
import assert from 'node:assert/strict';
import {
  INTERVIEW_MODES,
  interviewHasVenue,
  interviewHasVideo,
  interviewMeetingMode,
  interviewMeetingSlot,
} from '../src/lib/hr-policy.ts';
import { managesHrInterviewMeeting } from '../src/lib/office-hub-permissions.ts';
import { buildGoogleEventBody } from '../src/lib/office-hub-google.ts';

test('each interview mode maps to an Office Hub meeting mode', () => {
  assert.ok(INTERVIEW_MODES.includes('Hybrid'));
  assert.equal(interviewMeetingMode('In Person'), 'Offline');
  assert.equal(interviewMeetingMode('Walk-in'), 'Offline');
  assert.equal(interviewMeetingMode('Video'), 'Online');
  assert.equal(interviewMeetingMode('Telephonic'), 'Online');
  assert.equal(interviewMeetingMode('Hybrid'), 'Hybrid');
});

test('venue and video by mode — hybrid has both, a phone call neither', () => {
  assert.deepEqual([interviewHasVenue('In Person'), interviewHasVideo('In Person')], [true, false]);
  assert.deepEqual([interviewHasVenue('Video'), interviewHasVideo('Video')], [false, true]);
  assert.deepEqual([interviewHasVenue('Hybrid'), interviewHasVideo('Hybrid')], [true, true]);
  assert.deepEqual([interviewHasVenue('Telephonic'), interviewHasVideo('Telephonic')], [false, false]);
});

test('an interview time becomes a meeting slot', () => {
  assert.deepEqual(interviewMeetingSlot('2026-12-18T10:30', 45), { date: '2026-12-18', startTime: '10:30', endTime: '11:15' });
  assert.deepEqual(interviewMeetingSlot('2026-12-18T10:30', undefined), { date: '2026-12-18', startTime: '10:30', endTime: '11:15' });
  assert.deepEqual(interviewMeetingSlot('2026-12-18 09:05', 90), { date: '2026-12-18', startTime: '09:05', endTime: '10:35' });
  assert.deepEqual(interviewMeetingSlot('2026-12-18T23:30', 60), { date: '2026-12-18', startTime: '23:30', endTime: '23:59' }, 'never rolls into the next day');
  assert.equal(interviewMeetingSlot('', 45), null);
  assert.equal(interviewMeetingSlot('18/12/2026', 45), null);
});

test('those who manage interviews in HR run interview meetings — and only those', () => {
  const scheduler = { 'HR & Recruitment.Interviews': ['View', 'Schedule'] };
  const viewer = { 'HR & Recruitment.Interviews': ['View'] };
  assert.equal(managesHrInterviewMeeting({ hrInterviewId: 'int-1' }, scheduler), true);
  assert.equal(managesHrInterviewMeeting({ hrInterviewId: 'int-1' }, { 'HR & Recruitment.Interviews': ['Cancel'] }), true);
  assert.equal(managesHrInterviewMeeting({ hrInterviewId: 'int-1' }, viewer), false);
  assert.equal(managesHrInterviewMeeting({ hrInterviewId: null }, scheduler), false, 'an ordinary meeting is not HR’s');
  assert.equal(managesHrInterviewMeeting({}, scheduler), false);
});

test('an outside guest on the attendee list reaches the Google Calendar event', () => {
  const { body } = buildGoogleEventBody({
    meeting: {
      id: 'm1',
      title: 'Interview: Sample Candidate — HR Round',
      startAt: '2026-12-18T05:00:00.000Z',
      endAt: '2026-12-18T05:45:00.000Z',
      timeZone: 'Asia/Kolkata',
      mode: 'Online',
      recurrence: null,
      isSeriesParent: true,
    },
    attendees: [
      { email: 'panel@example.com', name: 'Panel Member', attendanceRole: 'Required' },
      { email: 'candidate@example.com', name: 'Sample Candidate', attendanceRole: 'Required' },
    ],
  });
  assert.deepEqual(
    (body.attendees || []).map(entry => entry.email),
    ['panel@example.com', 'candidate@example.com'],
  );
});
