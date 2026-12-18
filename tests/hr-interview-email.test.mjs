import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_INTERVIEW_EMAIL_SETTINGS,
  interviewClock,
  interviewLongDate,
  renderInterviewEmail,
  sanitizeInterviewEmailSettings,
} from '../src/lib/hr-interview-email.ts';

const facts = (over = {}) => ({
  kind: 'invitation',
  candidateName: 'Debaprasad Bhoi',
  designation: 'IT Assistance',
  round: 'HR Round',
  modeLabel: 'Remote · Google Meet',
  panel: ['Priya Nayak'],
  requirementRef: 'HR-REQ-2026-00007',
  interviewRef: 'HR-INT-2026-00003',
  date: '2026-12-20',
  startTime: '12:30',
  endTime: '13:15',
  timeZone: 'Asia/Kolkata',
  meetingUrl: 'https://meet.google.com/vtq-opbb-kpw',
  venue: null,
  mapUrl: null,
  reason: null,
  company: { name: 'Siddhartha Engineering Limited', tagline: 'Electrical Engineers', address: 'Plot No. 1015, Nayapalli\nBhubaneswar - 751012, Odisha', logoUrl: 'https://seltech.store/logo.png' },
  headerImageUrl: null,
  ...over,
});

test('dates and times read the way the design shows them', () => {
  assert.equal(interviewLongDate('2026-12-20'), 'Sunday, 20 December 2026');
  assert.equal(interviewClock('12:30'), '12:30 PM');
  assert.equal(interviewClock('09:05'), '9:05 AM');
  assert.equal(interviewClock('00:15'), '12:15 AM');
});

test('a remote interview: the date block, details and the Google Meet button', () => {
  const email = renderInterviewEmail(facts(), DEFAULT_INTERVIEW_EMAIL_SETTINGS);
  assert.match(email.subject, /Interview invitation — IT Assistance, Siddhartha Engineering Limited — Sunday, 20 December 2026/);
  assert.ok(email.html.includes('INTERVIEW SCHEDULED'));
  assert.ok(email.html.includes('Dear Debaprasad Bhoi,'));
  assert.ok(email.html.includes('<strong>IT Assistance</strong>'), 'the bold markup');
  assert.ok(email.html.includes('DEC 2026') && email.html.includes('>20<') && email.html.includes('SUNDAY'));
  assert.ok(email.html.includes('12:30 PM – 1:15 PM'));
  assert.ok(email.html.includes('India Standard Time (IST) · 45 minutes'));
  assert.ok(email.html.includes('Join with Google Meet'));
  assert.ok(email.html.includes('href="https://meet.google.com/vtq-opbb-kpw"'));
  assert.ok(email.html.includes('HR-INT-2026-00003') && email.html.includes('Priya Nayak'));
  assert.ok(!email.html.includes('sel-interview-header'), 'no banner picture by default');
  assert.ok(!email.html.includes('Interview venue'), 'no venue for a remote candidate');
  assert.ok(email.html.includes('Check your internet connection'), 'remote tips');
});

test('an at-office interview: the venue, the map button and office tips — never a meeting link', () => {
  const email = renderInterviewEmail(
    facts({ modeLabel: 'At office · in person', meetingUrl: null, venue: 'Siddhartha Engineering Limited, Plot No 1015, NH-5', mapUrl: 'https://maps.app.goo.gl/SnmtBCmnHbS6m83M7' }),
    DEFAULT_INTERVIEW_EMAIL_SETTINGS,
  );
  assert.ok(email.html.includes('Interview venue') && email.html.includes('Plot No 1015'));
  assert.ok(email.html.includes('Open in Google Maps') && email.html.includes('href="https://maps.app.goo.gl/SnmtBCmnHbS6m83M7"'));
  assert.ok(!email.html.includes('meet.google.com') && !email.html.includes('Join your virtual interview'));
  assert.ok(email.html.includes('arrive 15 minutes'), 'office tips');
  assert.ok(email.text.includes('Location map: https://maps.app.goo.gl/SnmtBCmnHbS6m83M7'));
});

test('rescheduled and cancelled versions', () => {
  const changed = renderInterviewEmail(facts({ kind: 'changed' }), DEFAULT_INTERVIEW_EMAIL_SETTINGS);
  assert.ok(changed.subject.startsWith('Rescheduled:') && changed.html.includes('INTERVIEW RESCHEDULED'));
  const cancelled = renderInterviewEmail(facts({ kind: 'cancelled', reason: 'Panel unavailable' }), DEFAULT_INTERVIEW_EMAIL_SETTINGS);
  assert.ok(cancelled.subject.startsWith('Cancelled:') && cancelled.html.includes('INTERVIEW CANCELLED'));
  assert.ok(cancelled.html.includes('Reason: Panel unavailable'));
  assert.ok(!cancelled.html.includes('Join with Google Meet'), 'no join button on a cancellation');
});

test('HR text is escaped, the panel can be hidden', () => {
  const settings = sanitizeInterviewEmailSettings({ intro: 'Hi <b>{firstName}</b>', showPanel: false });
  const email = renderInterviewEmail(facts(), settings);
  assert.ok(email.html.includes('Hi &lt;b&gt;Debaprasad&lt;/b&gt;'));
  assert.ok(!email.html.includes('Interview panel'));
});

test('settings are checked: bad links and addresses dropped, lists kept clean', () => {
  const settings = sanitizeInterviewEmailSettings({ headerImageUrl: 'javascript:x', replyTo: 'not-an-email', remoteTips: ['  a  ', '', 3], enabled: 'yes' });
  assert.equal(settings.headerImageUrl, '');
  assert.equal(settings.replyTo, '');
  assert.deepEqual(settings.remoteTips, ['a']);
  assert.equal(settings.enabled, true);
  assert.equal(sanitizeInterviewEmailSettings({ replyTo: 'hr@selindia.net' }).replyTo, 'hr@selindia.net');
});

test('the email fills the reading pane; the logo is attached; no banner picture unless HR sets one', () => {
  const { html } = renderInterviewEmail(facts({ company: { ...facts().company, logoUrl: 'cid:sel-company-logo' } }), DEFAULT_INTERVIEW_EMAIL_SETTINGS);
  assert.ok(!html.includes('max-width:640px'), 'no fixed-width card');
  assert.ok(!html.includes('width="640"'), 'no fixed-width table or picture');
  assert.match(html, /<img src="cid:sel-company-logo"/);
  assert.equal((html.match(/<img /g) || []).length, 1, 'only the logo');
  assert.equal(DEFAULT_INTERVIEW_EMAIL_SETTINGS.headerImageUrl, '');

  const withPicture = renderInterviewEmail(facts({ headerImageUrl: 'cid:sel-interview-header' }), DEFAULT_INTERVIEW_EMAIL_SETTINGS).html;
  assert.match(withPicture, /<img src="cid:sel-interview-header" width="100%"/);
});
