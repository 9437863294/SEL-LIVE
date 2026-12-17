import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_OFFER_EMAIL_SETTINGS,
  buildOfferEmail,
  isEmailAddress,
  runsHtml,
  sanitizeOfferEmailSettings,
} from '../src/lib/hr-offer-email.ts';
import {
  DEFAULT_OFFER_LETTER_TEMPLATE,
  defaultOfferLetterEdition,
  offerLetterFacts,
  renderOfferLetter,
} from '../src/lib/hr-offer-letter.ts';

const offer = {
  offerNumber: 'HR-OFR-2026-00007',
  candidateName: 'Sample <Person>',
  candidateEmail: 'sample@example.com',
  designation: 'Site Engineer',
  location: 'Site Office',
  reportingToName: 'Project Manager',
  joiningDate: '2027-01-05',
  validUntil: '2026-12-24',
  offeredCtc: 420000,
};
const company = { legalName: 'Sample Engineering Limited', shortName: 'SEL' };

function sample(settings = DEFAULT_OFFER_EMAIL_SETTINGS, offerLink = 'https://seltech.store/offer/abc123') {
  const edition = { ...defaultOfferLetterEdition(DEFAULT_OFFER_LETTER_TEMPLATE, offer, null, '2026-12-17'), referenceNo: 'SEL/2026-27/HR/425' };
  const facts = offerLetterFacts(offer, null, company);
  return buildOfferEmail({ settings, facts, edition, letter: renderOfferLetter(facts, edition), offerLink, signature: 'Sample Engineering Limited\nBhubaneswar' });
}

test('subject and message are filled from the offer', () => {
  const email = sample();
  assert.equal(email.subject, 'Offer of employment — Site Engineer | Sample Engineering Limited');
  assert.ok(email.text.startsWith('Dear Sample <Person>,'), 'a blank title leaves no double space');
  assert.ok(email.text.includes('Your offer letter No. SEL/2026-27/HR/425 dated 17th Dec, 2026'));
  assert.ok(email.text.includes('by 24th Dec, 2026'));
});

test('the email carries the link to respond, and the letter', () => {
  const email = sample();
  assert.ok(email.html.includes('href="https://seltech.store/offer/abc123"'));
  assert.ok(email.html.includes('View and respond to your offer'));
  assert.ok(email.html.includes('Offer Letter'), 'the letter is in the email');
  assert.ok(email.text.includes('View and respond to your offer: https://seltech.store/offer/abc123'));
  assert.ok(email.html.includes('<strong>Site Engineer</strong>'));
});

test('record text is escaped, never read as markup', () => {
  const email = sample();
  assert.ok(!email.html.includes('<Person>'));
  assert.ok(email.html.includes('Sample &lt;Person&gt;'));
  assert.equal(runsHtml([{ text: '<b>x</b>', bold: true }]), '<strong>&lt;b&gt;x&lt;/b&gt;</strong>');
});

test('no portal link, no letter: the email says only the message', () => {
  const email = sample({ ...DEFAULT_OFFER_EMAIL_SETTINGS, includeLetter: false }, null);
  assert.ok(!email.html.includes('href='));
  assert.ok(!email.html.includes('Offer Letter'));
});

test('stored settings are made whole and safe', () => {
  assert.deepEqual(sanitizeOfferEmailSettings(undefined), DEFAULT_OFFER_EMAIL_SETTINGS);
  const settings = sanitizeOfferEmailSettings({ autoSend: false, cc: ['HR@Example.com', 'not an email', 'hr@example.com'], replyTo: 'nope', subject: '' });
  assert.equal(settings.autoSend, false);
  assert.deepEqual(settings.cc, ['hr@example.com']);
  assert.equal(settings.replyTo, '');
  assert.equal(settings.subject, DEFAULT_OFFER_EMAIL_SETTINGS.subject);
  assert.equal(isEmailAddress('a@b.co'), true);
  assert.equal(isEmailAddress('a@b'), false);
  assert.equal(isEmailAddress('a b@c.com'), false);
});
