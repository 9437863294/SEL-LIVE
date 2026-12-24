import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AI_SCREENING_QUESTION_TYPES,
  SCREENING_QUESTION_DRAFT_SCHEMA,
  SCREENING_TOKEN_PATTERN,
  buildScreeningAnswers,
  buildScreeningEmail,
  buildScreeningPortalView,
  checkScreeningAnswers,
  cleanScreeningQuestions,
  fitScreeningQuestions,
  newScreeningQuestionId,
  sanitizeScreeningQuestionDraft,
  screeningAnswerText,
  screeningDialogPrefill,
  screeningInviteState,
  screeningPageUrl,
  screeningProfilePatch,
  screeningQuestionDraftInstruction,
  screeningQuestionsFor,
  screeningRecordPrefill,
  screeningReminderDue,
  screeningStatusLabel,
  screeningTokenValues,
  screeningWhatsappText,
  whatsappChatUrl,
  whatsappNumber,
} from '../src/lib/hr-screening.ts';
import { DEFAULT_HR_SCREENING_SETTINGS, DEFAULT_SCREENING_QUESTIONS } from '../src/lib/hr-recruitment-automation.ts';

const TOKEN = 'a'.repeat(48);
const invite = (over = {}) => ({
  token: TOKEN,
  status: 'SENT',
  questions: DEFAULT_SCREENING_QUESTIONS,
  createdAt: '2026-12-20T05:00:00.000Z',
  createdBy: 'u1',
  createdByName: 'HR',
  expiresAt: '2026-12-27T05:00:00.000Z',
  sentVia: ['email'],
  lastSentAt: '2026-12-20T05:00:00.000Z',
  remindersSent: 0,
  ...over,
});

test('the token is 48 hex characters and the page is /screening/<token>', () => {
  assert.ok(SCREENING_TOKEN_PATTERN.test(TOKEN));
  assert.ok(!SCREENING_TOKEN_PATTERN.test('A'.repeat(48)));
  assert.ok(!SCREENING_TOKEN_PATTERN.test('a'.repeat(47)));
  assert.equal(screeningPageUrl('https://seltech.store/', TOKEN), `https://seltech.store/screening/${TOKEN}`);
});

test('the link state follows its status and expiry', () => {
  const now = new Date('2026-12-22T00:00:00Z');
  assert.equal(screeningInviteState(null, now), 'none');
  assert.equal(screeningInviteState(invite(), now), 'open');
  assert.equal(screeningInviteState(invite({ status: 'OPENED' }), now), 'open');
  assert.equal(screeningInviteState(invite({ expiresAt: '2026-12-21T00:00:00Z' }), now), 'expired');
  // Answered and closed stay so after the expiry.
  assert.equal(screeningInviteState(invite({ status: 'SUBMITTED', expiresAt: '2026-12-21T00:00:00Z' }), now), 'submitted');
  assert.equal(screeningInviteState(invite({ status: 'CLOSED' }), now), 'closed');
  assert.equal(screeningStatusLabel(invite({ status: 'OPENED' }), now), 'Opened');
  assert.equal(screeningStatusLabel(invite({ lastSentAt: null }), now), 'Link ready');
  assert.equal(screeningStatusLabel(invite(), now), 'Sent');
});

test('the requirement\'s own questions win; else the settings\', else the shipped set', () => {
  const own = [{ id: 'hv', text: 'Have you erected 400 kV towers?', type: 'yesNo', required: true }];
  assert.equal(screeningQuestionsFor({ screeningQuestions: own }, DEFAULT_HR_SCREENING_SETTINGS).source, 'requirement');
  assert.equal(screeningQuestionsFor({ screeningQuestions: own }, DEFAULT_HR_SCREENING_SETTINGS).questions[0].id, 'hv');
  assert.equal(screeningQuestionsFor({ screeningQuestions: [] }, DEFAULT_HR_SCREENING_SETTINGS).source, 'settings');
  assert.equal(screeningQuestionsFor({ screeningQuestions: null }, { questions: [] }).questions.length, DEFAULT_SCREENING_QUESTIONS.length);
});

test('a mapping the type cannot hold, or a field filled twice, is dropped', () => {
  const fitted = fitScreeningQuestions([
    { id: 'a', text: 'CTC?', type: 'text', required: true, mapsTo: 'currentCtc' },
    { id: 'b', text: 'Notice?', type: 'number', required: true, mapsTo: 'noticePeriodDays' },
    { id: 'c', text: 'Notice again?', type: 'number', required: true, mapsTo: 'noticePeriodDays' },
  ]);
  assert.deepEqual(fitted.map(q => q.mapsTo), [null, 'noticePeriodDays', null]);
  const cleaned = cleanScreeningQuestions([{ text: 'Pick', type: 'choice', options: ['A'] }, { text: '  Q  ', type: 'text', help: '' }]);
  assert.equal(cleaned.length, 1);
  assert.ok(!('help' in cleaned[0]) && !('options' in cleaned[0]), 'no undefined keys reach Firestore');
  assert.equal(newScreeningQuestionId([{ id: 'q-2' }, { id: 'q-3' }]), 'q-4');
  assert.equal(newScreeningQuestionId([{ id: 'ai-1' }], 'ai'), 'ai-2');
});

const QUESTIONS = [
  { id: 'cur', text: 'Current CTC', type: 'amount', required: true, mapsTo: 'currentCtc' },
  { id: 'notice', text: 'Notice', type: 'number', required: true, mapsTo: 'noticePeriodDays' },
  { id: 'exp', text: 'Experience', type: 'number', required: false, mapsTo: 'relevantExperienceYears' },
  { id: 'loc', text: 'Where', type: 'text', required: true, mapsTo: 'currentLocation' },
  { id: 'site', text: 'Site?', type: 'yesNo', required: true, mapsTo: 'siteWilling' },
  { id: 'kv', text: 'Voltage', type: 'choice', required: true, options: ['132 kV', '220 kV', '400 kV'], mapsTo: null },
  { id: 'join', text: 'Join on', type: 'date', required: false, mapsTo: 'joiningDate' },
  { id: 'why', text: 'Why', type: 'longText', required: false, mapsTo: 'reasonForChange' },
];

test('answers are checked as the server must: types, limits, required', () => {
  const ok = checkScreeningAnswers(
    QUESTIONS,
    { cur: '6,00,000', notice: '30', exp: '4.25', loc: '  Bhubaneswar  ', site: 'yes', kv: '400 KV', join: '2027-01-15', why: '' },
    { ctcBasis: 'annual' },
  );
  assert.deepEqual(ok.errors, {});
  const byId = Object.fromEntries(ok.answers.map(answer => [answer.questionId, answer.value]));
  assert.equal(byId.cur, 600000);
  assert.equal(byId.notice, 30);
  assert.equal(byId.exp, 4.3);
  assert.equal(byId.loc, 'Bhubaneswar');
  assert.equal(byId.site, true);
  assert.equal(byId.kv, '400 kV');
  assert.equal(byId.why, null);
  assert.ok(ok.answers.every(answer => answer.mapsTo !== undefined));

  const bad = checkScreeningAnswers(
    QUESTIONS,
    { cur: 'lots', notice: '-1', exp: '99', loc: 'x'.repeat(301), site: 'maybe', kv: '765 kV', join: '2027-02-30' },
    { ctcBasis: 'annual' },
  );
  assert.deepEqual(Object.keys(bad.errors).sort(), ['cur', 'exp', 'join', 'kv', 'loc', 'notice', 'site']);
  assert.equal(checkScreeningAnswers(QUESTIONS, {}, { ctcBasis: 'annual' }).errors.cur, 'Please answer this question.');
  assert.ok(checkScreeningAnswers(QUESTIONS, { notice: '400' }, { ctcBasis: 'annual' }).errors.notice.includes('365'));
});

test('an amount typed per month is stored as the annual figure', () => {
  const monthly = checkScreeningAnswers(QUESTIONS.slice(0, 1), { cur: '50000' }, { ctcBasis: 'monthly' });
  assert.equal(monthly.answers[0].value, 600000);
  assert.ok(checkScreeningAnswers(QUESTIONS.slice(0, 1), { cur: '9000000' }, { ctcBasis: 'monthly' }).errors.cur);
  assert.equal(screeningAnswerText({ type: 'amount', value: 600000 }, 'monthly'), '₹50,000 a month');
  assert.equal(screeningAnswerText({ type: 'yesNo', value: false }), 'No');
  assert.equal(screeningAnswerText({ type: 'text', value: null }), '—');
});

test('the stored answers carry the profile fields; the patch follows never/empty/always', () => {
  const { answers } = checkScreeningAnswers(
    QUESTIONS,
    { cur: '600000', notice: '45', exp: '5', loc: 'Cuttack', site: 'no', kv: '220 kV', join: '2027-01-15', why: 'Growth' },
    { ctcBasis: 'annual' },
  );
  const stored = buildScreeningAnswers(answers, '2026-12-22T10:00:00.000Z');
  assert.deepEqual(stored.profile, {
    currentCtc: 600000,
    noticePeriodDays: 45,
    relevantExperienceYears: 5,
    currentLocation: 'Cuttack',
    siteWilling: false,
    joiningDate: '2027-01-15',
    reasonForChange: 'Growth',
  });
  const candidate = { currentCtc: 550000, noticePeriodDays: 0, currentLocation: '' };
  assert.deepEqual(screeningProfilePatch(candidate, stored.profile, 'never'), {});
  assert.deepEqual(screeningProfilePatch(candidate, stored.profile, 'empty'), { noticePeriodDays: 45, relevantExperienceYears: 5, currentLocation: 'Cuttack' });
  assert.deepEqual(screeningProfilePatch(candidate, stored.profile, 'always'), {
    currentCtc: 600000,
    noticePeriodDays: 45,
    relevantExperienceYears: 5,
    currentLocation: 'Cuttack',
  });
  // Willingness, reason and joining date never reach the profile.
  assert.ok(!('siteWilling' in screeningProfilePatch({}, stored.profile, 'always')));

  assert.deepEqual(screeningRecordPrefill(stored), {
    currentCtc: 600000,
    noticePeriodDays: 45,
    siteWilling: false,
    reasonForChange: 'Growth',
  });
  assert.deepEqual(screeningDialogPrefill(stored, 'monthly'), {
    currentCtc: '50000',
    noticePeriodDays: '45',
    siteWilling: false,
    reasonForChange: 'Growth',
  });
});

test('reminders go on their days after sending, once per due day, never when answered or expired', () => {
  const settings = { reminders: true, reminderAfterDays: [2, 4] };
  // Sent on 20 Dec at 10:30 IST.
  const sent = invite({ lastSentAt: '2026-12-20T05:00:00.000Z', expiresAt: '2026-12-30T05:00:00.000Z' });
  assert.equal(screeningReminderDue(sent, settings, new Date('2026-12-20T19:30:00Z')), false, 'the 01:00 sweep on 21 Dec: day 1');
  assert.equal(screeningReminderDue(sent, settings, new Date('2026-12-21T17:30:00Z')), false, 'still 21 Dec in India');
  assert.equal(screeningReminderDue(sent, settings, new Date('2026-12-21T19:30:00Z')), true, 'the 01:00 sweep on 22 Dec: day 2');
  assert.equal(screeningReminderDue(sent, settings, new Date('2026-12-21T18:30:00Z')), true, '22 Dec 00:00 IST');
  const reminded = { ...sent, lastReminderAt: '2026-12-21T19:30:00Z' };
  assert.equal(screeningReminderDue(reminded, settings, new Date('2026-12-22T19:30:00Z')), false, 'nothing due on day 3');
  assert.equal(screeningReminderDue(reminded, settings, new Date('2026-12-23T19:30:00Z')), true, 'day 4');
  // A sweep that missed day 2 sends only one, for day 4.
  const late = { ...sent, lastReminderAt: '2026-12-23T19:31:00Z' };
  assert.equal(screeningReminderDue(late, settings, new Date('2026-12-23T20:00:00Z')), false);
  assert.equal(screeningReminderDue({ ...sent, status: 'SUBMITTED' }, settings, new Date('2026-12-23T19:30:00Z')), false);
  assert.equal(screeningReminderDue({ ...sent, expiresAt: '2026-12-22T00:00:00Z' }, settings, new Date('2026-12-23T19:30:00Z')), false);
  assert.equal(screeningReminderDue({ ...sent, lastSentAt: null }, settings, new Date('2026-12-23T19:30:00Z')), false);
  assert.equal(screeningReminderDue(sent, { ...settings, reminders: false }, new Date('2026-12-23T19:30:00Z')), false);
});

test('WhatsApp numbers: Indian mobiles get 91, international ones stay as given', () => {
  assert.equal(whatsappNumber('98765 43210'), '919876543210');
  assert.equal(whatsappNumber('09876543210'), '919876543210');
  assert.equal(whatsappNumber('+91-98765-43210'), '919876543210');
  assert.equal(whatsappNumber('+1 415 555 0100'), '14155550100');
  assert.equal(whatsappNumber('00971501234567'), '971501234567');
  assert.equal(whatsappNumber('022 2345 6789'), null, 'a landline');
  assert.equal(whatsappNumber('0674 230123'), null);
  assert.equal(whatsappNumber(''), null);
  assert.equal(whatsappChatUrl('9876543210', 'Hi & bye'), 'https://wa.me/919876543210?text=Hi%20%26%20bye');
  assert.equal(whatsappChatUrl(null, 'Hi'), 'https://wa.me/?text=Hi');
});

test('messages fill the tokens; the WhatsApp text always carries the link', () => {
  const values = screeningTokenValues({
    candidateName: ' Asha  Rao ',
    designation: 'Site Engineer',
    companyName: 'Siddhartha Engineering Limited',
    url: `https://x.test/screening/${TOKEN}`,
    expiresAt: '2026-12-27T05:00:00.000Z',
  });
  assert.equal(values.candidate, 'Asha Rao');
  assert.equal(values.expiry, '27 December 2026');
  assert.equal(screeningWhatsappText('Dear {candidate}, see {link}', values), `Dear Asha Rao, see https://x.test/screening/${TOKEN}`);
  assert.ok(screeningWhatsappText('Dear {candidate}', values).endsWith(`\nhttps://x.test/screening/${TOKEN}`));

  const email = buildScreeningEmail({
    subject: DEFAULT_HR_SCREENING_SETTINGS.emailSubject,
    message: DEFAULT_HR_SCREENING_SETTINGS.emailMessage,
    values,
    url: values.link,
    questionCount: 10,
    company: { name: 'Siddhartha Engineering Limited', logoUrl: 'cid:sel-company-logo' },
    signature: 'Siddhartha Engineering Limited\nBhubaneswar',
  });
  assert.equal(email.subject, 'A few questions about your application for Site Engineer');
  assert.ok(email.html.includes('Answer the questions'));
  assert.ok(email.html.includes('cid:sel-company-logo'));
  assert.ok(email.html.includes('10 questions'));
  assert.ok(!/welcome|joining formalities|onboard/i.test(email.html), 'neutral wording');
  const reminder = buildScreeningEmail({ subject: '{designation}', message: 'Hi', values, url: values.link, questionCount: 1, reminder: true, company: { name: 'SEL' } });
  assert.equal(reminder.subject, 'Reminder: Site Engineer');
  assert.ok(reminder.text.startsWith('A gentle reminder'));
});

test('the candidate\'s page shows the questions without where answers go, and nothing once answered', () => {
  const view = buildScreeningPortalView({
    invite: invite({ status: 'OPENED' }),
    candidateName: 'Asha Rao',
    designation: 'Site Engineer',
    companyName: 'SEL',
    pageIntro: 'Hello {firstName}, about {designation}.',
    ctcBasis: 'monthly',
    now: new Date('2026-12-22T00:00:00Z'),
  });
  assert.equal(view.firstName, 'Asha');
  assert.equal(view.intro, 'Hello Asha, about Site Engineer.');
  assert.equal(view.amountPeriod, 'per month');
  assert.equal(view.questions.length, DEFAULT_SCREENING_QUESTIONS.length);
  assert.ok(view.questions.every(question => !('mapsTo' in question)));
  const done = buildScreeningPortalView({
    invite: invite({ status: 'SUBMITTED', submittedAt: '2026-12-21T00:00:00Z' }),
    candidateName: 'Asha Rao',
    designation: null,
    companyName: 'SEL',
    pageIntro: '',
    ctcBasis: 'annual',
  });
  assert.equal(done.state, 'submitted');
  assert.deepEqual(done.questions, []);
});

test('Claude\'s draft: a strict schema, a prompt with the role, and protected or standard questions dropped', () => {
  const item = SCREENING_QUESTION_DRAFT_SCHEMA.properties.questions.items;
  assert.deepEqual([...item.required].sort(), Object.keys(item.properties).sort());
  assert.equal(item.additionalProperties, false);
  assert.deepEqual(item.properties.type.enum, [...AI_SCREENING_QUESTION_TYPES]);
  assert.ok(!AI_SCREENING_QUESTION_TYPES.includes('amount'));

  const prompt = screeningQuestionDraftInstruction({
    requirement: { designation: 'Erection Supervisor', minExperienceYears: 5, maxExperienceYears: 8, skills: { primarySkills: ['Tower erection', 'Stringing'] } },
    jobDescription: { responsibilities: ['Supervise 400 kV tower erection'] },
    existing: [{ text: 'What is your current CTC?' }],
    today: '2026-12-24',
  });
  assert.ok(prompt.includes('Erection Supervisor') && prompt.includes('5–8 years') && prompt.includes('Tower erection'));
  assert.ok(prompt.includes('<job_description>') && prompt.includes('- What is your current CTC?'));

  const suggestions = sanitizeScreeningQuestionDraft({
    questions: [
      { text: 'Have you supervised 400 kV tower erection?', type: 'yesNo', required: true, options: [], help: '', reason: 'Core of the role' },
      { text: 'What is your age?', type: 'number', required: true, options: [], help: '', reason: '' },
      { text: 'What salary do you expect?', type: 'number', required: true, options: [], help: '', reason: '' },
      { text: 'Highest voltage you have strung?', type: 'choice', required: true, options: ['132 kV', '220 kV', '400 kV'], help: '', reason: '' },
      { text: 'Have you worked on photovoltaic plants or reactive power compensation?', type: 'yesNo', required: false, options: [], help: '', reason: '' },
      { text: 'Expected pay', type: 'amount', required: true, options: [], help: '', reason: '' },
      { text: 'Have you supervised 400 kV tower erection?', type: 'yesNo', required: true, options: [], help: '', reason: 'dup' },
    ],
  });
  assert.deepEqual(
    suggestions.map(s => s.question.text),
    [
      'Have you supervised 400 kV tower erection?',
      'Highest voltage you have strung?',
      'Have you worked on photovoltaic plants or reactive power compensation?',
    ],
  );
  assert.ok(suggestions.every(s => s.question.origin === 'ai' && s.question.mapsTo === null));
  assert.equal(suggestions[0].reason, 'Core of the role');
  assert.deepEqual(sanitizeScreeningQuestionDraft(null), []);
});
