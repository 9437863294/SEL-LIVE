import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CANDIDATE_INVITE_LABELS,
  INTERVIEW_ATTENDANCE_LABELS,
  candidateAttendanceOf,
  defaultCandidateInvite,
  interviewModeForAttendance,
  interviewerAttendance,
} from '../src/lib/hr-policy.ts';

test('the interview mode follows where everyone sits', () => {
  assert.equal(interviewModeForAttendance('office', ['office', 'office']), 'In Person');
  assert.equal(interviewModeForAttendance('office', []), 'In Person', 'a candidate alone at the office');
  assert.equal(interviewModeForAttendance('remote', ['remote']), 'Video');
  assert.equal(interviewModeForAttendance('remote', []), 'Video');
  assert.equal(interviewModeForAttendance('office', ['office', 'remote']), 'Hybrid', 'one interviewer joins by video');
  assert.equal(interviewModeForAttendance('remote', ['office']), 'Hybrid', 'the candidate joins by video');
});

test('an interviewer’s own answer stands, else the mode decides', () => {
  const hybrid = { mode: 'Hybrid', panelAttendance: { a: 'remote', b: 'office' } };
  assert.equal(interviewerAttendance(hybrid, 'a'), 'remote');
  assert.equal(interviewerAttendance(hybrid, 'b'), 'office');
  assert.equal(interviewerAttendance(hybrid, 'c'), 'office', 'not answered on a hybrid interview: at the office');
  assert.equal(interviewerAttendance({ mode: 'Video' }, 'a'), 'remote');
  assert.equal(interviewerAttendance({ mode: 'Telephonic', panelAttendance: null }, 'a'), 'remote');
  assert.equal(interviewerAttendance({ mode: 'In Person' }, 'a'), 'office');
  assert.equal(interviewerAttendance({ mode: 'Walk-in' }, 'a'), 'office');
  assert.equal(interviewerAttendance({ mode: 'Video', panelAttendance: { a: 'nowhere' } }, 'a'), 'remote', 'an unknown answer is ignored');
});

test('the candidate’s place: their answer, else the mode', () => {
  assert.equal(candidateAttendanceOf({ mode: 'Hybrid', candidateAttendance: 'remote' }), 'remote');
  assert.equal(candidateAttendanceOf({ mode: 'Hybrid', candidateAttendance: 'office' }), 'office');
  assert.equal(candidateAttendanceOf({ mode: 'Hybrid' }), 'office', 'older hybrid interviews: at the office');
  assert.equal(candidateAttendanceOf({ mode: 'Video', candidateAttendance: null }), 'remote');
  assert.equal(candidateAttendanceOf({ mode: 'Telephonic' }), 'remote');
  assert.equal(candidateAttendanceOf({ mode: 'In Person' }), 'office');
});

test('the candidate’s email: every default', () => {
  const base = { candidate: 'remote', hasVideo: true, inviteCandidate: true, linkDefault: 'auto' };
  // Automatic: the link only to a candidate who joins remotely.
  assert.equal(defaultCandidateInvite(base), 'link');
  assert.equal(defaultCandidateInvite({ ...base, candidate: 'office' }), 'details', 'at the office while the panel joins by video');
  // Ask every time: nothing picked.
  assert.equal(defaultCandidateInvite({ ...base, linkDefault: 'ask' }), null);
  assert.equal(defaultCandidateInvite({ ...base, candidate: 'office', linkDefault: 'ask' }), null);
  // Always and never.
  assert.equal(defaultCandidateInvite({ ...base, candidate: 'office', linkDefault: 'always' }), 'link');
  assert.equal(defaultCandidateInvite({ ...base, linkDefault: 'never' }), 'details');
  // No video: no link to send, whatever the default.
  assert.equal(defaultCandidateInvite({ ...base, hasVideo: false }), 'details');
  assert.equal(defaultCandidateInvite({ ...base, hasVideo: false, linkDefault: 'ask' }), 'details');
  assert.equal(defaultCandidateInvite({ ...base, hasVideo: false, linkDefault: 'always' }), 'details');
  // Emailing the candidate switched off by default.
  assert.equal(defaultCandidateInvite({ ...base, inviteCandidate: false }), 'none');
  assert.equal(defaultCandidateInvite({ ...base, inviteCandidate: false, linkDefault: 'always' }), 'none');
});

test('labels for every choice', () => {
  assert.deepEqual(Object.keys(INTERVIEW_ATTENDANCE_LABELS).sort(), ['office', 'remote']);
  assert.deepEqual(Object.keys(CANDIDATE_INVITE_LABELS).sort(), ['details', 'link', 'none']);
});
