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

/* ── who sits where, and what the candidate is told (src/lib/hr-interview-meeting.ts) ──────────── */

const {
  interviewCandidateGuests,
  interviewGuestTitle,
  interviewJoinModes,
  interviewMeetingDescription,
  resolveInterviewSeating,
} = await import('../src/lib/hr-interview-meeting.ts');

const config = {
  inviteCandidate: true,
  candidateLinkDefault: 'auto',
  defaultCandidateAttendance: 'office',
  defaultPanelAttendance: 'office',
};

test('a non-hybrid interview seats everyone by its mode, whatever was answered', () => {
  const office = resolveInterviewSeating(
    { mode: 'In Person', interviewerIds: ['a', 'b'], candidateAttendance: 'remote', panelAttendance: { a: 'remote' } },
    config,
  );
  assert.deepEqual(office, { candidateAttendance: 'office', panelAttendance: { a: 'office', b: 'office' }, candidateInvite: 'details' });

  const remote = resolveInterviewSeating({ mode: 'Video', interviewerIds: ['a'], panelAttendance: { a: 'office' } }, config);
  assert.deepEqual(remote, { candidateAttendance: 'remote', panelAttendance: { a: 'remote' }, candidateInvite: 'link' });

  const phone = resolveInterviewSeating({ mode: 'Telephonic', interviewerIds: ['a'] }, config);
  assert.equal(phone.candidateInvite, 'details', 'a phone interview has no link to send');
});

test('a hybrid interview keeps each answer and defaults the rest', () => {
  const seating = resolveInterviewSeating(
    { mode: 'Hybrid', interviewerIds: ['a', 'b', ''], candidateAttendance: 'office', panelAttendance: { a: 'remote', x: 'remote' } },
    config,
  );
  assert.deepEqual(seating.panelAttendance, { a: 'remote', b: 'office' }, 'only the panel, unanswered at the default');
  assert.equal(seating.candidateAttendance, 'office');
  assert.equal(seating.candidateInvite, 'details', 'at the office: no link by default');

  const remoteDefaults = resolveInterviewSeating(
    { mode: 'Hybrid', interviewerIds: ['a'] },
    { ...config, defaultCandidateAttendance: 'remote', defaultPanelAttendance: 'remote' },
  );
  assert.deepEqual(remoteDefaults, { candidateAttendance: 'remote', panelAttendance: { a: 'remote' }, candidateInvite: 'link' });
});

test('the candidate’s email: the answer stands, “ask” unanswered sends nothing, no video means no link', () => {
  assert.equal(resolveInterviewSeating({ mode: 'Hybrid', interviewerIds: ['a'], candidateInvite: 'link' }, config).candidateInvite, 'link');
  assert.equal(resolveInterviewSeating({ mode: 'Video', interviewerIds: ['a'], candidateInvite: 'none' }, config).candidateInvite, 'none');
  assert.equal(
    resolveInterviewSeating({ mode: 'Video', interviewerIds: ['a'] }, { ...config, candidateLinkDefault: 'ask' }).candidateInvite,
    'none',
  );
  assert.equal(resolveInterviewSeating({ mode: 'In Person', interviewerIds: ['a'], candidateInvite: 'link' }, config).candidateInvite, 'details');
  assert.equal(
    resolveInterviewSeating({ mode: 'Video', interviewerIds: ['a'], candidateInvite: 'bogus' }, config).candidateInvite,
    'link',
    'an unknown answer falls back to the default',
  );
});

test('the candidate becomes a guest with the link, without it, or not at all', () => {
  const candidate = { name: 'Sample Candidate', email: ' candidate@example.com ' };
  assert.deepEqual(interviewCandidateGuests('link', candidate), [{ name: 'Sample Candidate', email: 'candidate@example.com' }]);
  assert.deepEqual(interviewCandidateGuests('details', candidate), [{ name: 'Sample Candidate', email: 'candidate@example.com', withLink: false }]);
  assert.deepEqual(interviewCandidateGuests('none', candidate), []);
  assert.deepEqual(interviewCandidateGuests('link', { name: 'No Email', email: '' }), []);
  assert.deepEqual(interviewCandidateGuests('link', { name: '', email: 'x@example.com' }), [{ name: 'x@example.com', email: 'x@example.com' }]);
});

test('each interviewer’s place becomes an Office Hub join mode', () => {
  assert.deepEqual(interviewJoinModes({ mode: 'Hybrid', interviewerIds: ['a', 'b', ''], panelAttendance: { a: 'remote', b: 'office' } }), {
    a: 'remote',
    b: 'in-person',
  });
  assert.deepEqual(interviewJoinModes({ mode: 'Video', interviewerIds: ['a'] }), { a: 'remote' });
  assert.deepEqual(interviewJoinModes({ mode: 'In Person', interviewerIds: ['a'] }), { a: 'in-person' });
});

test('the candidate’s email title fills its template', () => {
  const facts = { designation: 'Site Engineer', round: 'HR Round', candidateName: 'Sample Candidate', requirementNumber: 'REQ-1' };
  assert.equal(interviewGuestTitle('Interview for {designation} — {round}', facts), 'Interview for Site Engineer — HR Round');
  assert.equal(interviewGuestTitle('{round}: {candidate} ({requirement})', facts), 'HR Round: Sample Candidate (REQ-1)');
  assert.equal(interviewGuestTitle('', facts), 'Interview for Site Engineer — HR Round', 'blank falls back');
  assert.equal(interviewGuestTitle(undefined, { round: 'Final Round' }), 'Interview for the position — Final Round');
  assert.equal(interviewGuestTitle('{round} — {requirement}', { round: 'HR Round' }), 'HR Round', 'no separator left hanging');
  assert.equal(interviewGuestTitle('{requirement}', { round: 'HR Round' }), 'Interview for the position — HR Round', 'fills to nothing: falls back');
});

test('the meeting description says where each person sits on a hybrid interview', () => {
  const interview = {
    candidateName: 'Sample Candidate',
    designation: 'Site Engineer',
    requirementNumber: 'REQ-1',
    round: 'Technical Round',
    mode: 'Hybrid',
    interviewNumber: 'INT-7',
    interviewerIds: ['a', 'b'],
    panelAttendance: { a: 'office', b: 'remote' },
  };
  const text = interviewMeetingDescription(interview, { candidateAttendance: 'office', candidateInvite: 'details' }, { a: 'Panel One', b: 'Panel Two' });
  assert.match(text, /Candidate: Sample Candidate \(at office\)/);
  assert.match(text, /Panel: Panel One \(at office\), Panel Two \(remote\)/);
  assert.match(text, /Candidate email: email without the link/);
  assert.match(text, /INT-7/);

  const plain = interviewMeetingDescription({ ...interview, mode: 'Video', panelAttendance: null }, { candidateAttendance: 'remote', candidateInvite: 'link' }, { a: 'Panel One' });
  assert.match(plain, /Panel: Panel One, Interviewer/, 'not hybrid: names only');
  assert.doesNotMatch(plain, /\(remote\)/);
});
