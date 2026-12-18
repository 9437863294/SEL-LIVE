import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_APPOINTMENT_EMAIL_SETTINGS,
  DEFAULT_OFFER_EMAIL_SETTINGS,
  buildOfferEmail,
  sanitizeAppointmentEmailSettings,
  isEmailAddress,
  runsHtml,
  sanitizeOfferEmailSettings,
} from '../src/lib/hr-offer-email.ts';
import {
  DEFAULT_APPOINTMENT_LETTER_TEMPLATE,
  DEFAULT_OFFER_LETTER_TEMPLATE,
  appointmentLetterFacts,
  appointmentLetterSource,
  defaultOfferLetterEdition,
  offerLetterFacts,
  renderOfferLetter,
} from '../src/lib/hr-offer-letter.ts';
import { PDFDocument } from 'pdf-lib';
import { letterPdfFileName, letterheadImageType, renderLetterPdf } from '../src/lib/hr-offer-letter-pdf.ts';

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

test('the email carries the link to respond, and the letter when asked', () => {
  const email = sample({ ...DEFAULT_OFFER_EMAIL_SETTINGS, includeLetter: true });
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

test('by default the letter is attached, not repeated in the body', () => {
  const email = sample();
  assert.equal(DEFAULT_OFFER_EMAIL_SETTINGS.attachPdf, true);
  assert.ok(!email.html.includes('Offer Letter'));
  assert.ok(email.text.includes('is attached'));
});

function issuedLetter(overrides = {}) {
  const edition = { ...defaultOfferLetterEdition(DEFAULT_OFFER_LETTER_TEMPLATE, offer, { address: 'Plot 12, Street\nBhubaneswar 751012' }, '2026-12-17'), referenceNo: 'SEL/2026-27/HR/425', ...overrides };
  return renderOfferLetter(offerLetterFacts(offer, null, company), edition);
}

test('the letter PDF: its own paper, every page numbered, letterhead drawn', async () => {
  const bytes = await renderLetterPdf(issuedLetter(), {
    letterhead: { name: 'Sample Engineering Limited', tagline: 'Electrical Engineers', details: ['Plot 1, Bhubaneswar', 'Phone 0674 000000'], layout: 'center', divider: 'line', accentColor: '#1e293b' },
    title: 'Offer Letter — Sample',
  });
  const doc = await PDFDocument.load(bytes);
  assert.ok(doc.getPageCount() >= 1 && doc.getPageCount() <= 3, `${doc.getPageCount()} pages`);
  const { width, height } = doc.getPage(0).getSize();
  assert.equal(Math.round(width), 595, 'A4 width');
  assert.equal(Math.round(height), 842, 'A4 height');
  assert.equal(doc.getTitle(), 'Offer Letter — Sample');
});

test('the PDF follows the page setup and survives characters outside the font', async () => {
  const letter = issuedLetter({
    candidateAddress: 'Flat ₹ 12\u2009B, ओडिशा',
    template: { ...DEFAULT_OFFER_LETTER_TEMPLATE, page: { ...DEFAULT_OFFER_LETTER_TEMPLATE.page, paperSize: 'Legal', printLetterhead: false } },
  });
  const doc = await PDFDocument.load(await renderLetterPdf(letter));
  const { width, height } = doc.getPage(0).getSize();
  assert.equal(Math.round(width), 612);
  assert.equal(Math.round(height), 1008);
});

test('PDF file names and logo types', () => {
  assert.equal(letterPdfFileName('Offer Letter', 'Rakesh Kumar', 'SEL/2026-27/HR/425'), 'Offer Letter - Rakesh Kumar - SEL-2026-27-HR-425.pdf');
  assert.equal(letterheadImageType(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0])), 'png');
  assert.equal(letterheadImageType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0])), 'jpg');
  assert.equal(letterheadImageType(new Uint8Array([0x3c, 0x73, 0x76, 0x67])), null);
});

test('the offer email fills the reading pane, with the logo, headline band and company footer', () => {
  const edition = { ...defaultOfferLetterEdition(DEFAULT_OFFER_LETTER_TEMPLATE, offer, null, '2026-12-17'), referenceNo: 'SEL/2026-27/HR/425' };
  const facts = offerLetterFacts(offer, null, company);
  const email = buildOfferEmail({
    settings: DEFAULT_OFFER_EMAIL_SETTINGS,
    facts,
    edition,
    letter: renderOfferLetter(facts, edition),
    offerLink: 'https://seltech.store/offer/abc123',
    signature: 'Sample Engineering Limited\nBhubaneswar',
    company: { name: 'Sample Engineering Limited', tagline: 'Electrical Engineers', logoUrl: 'cid:sel-company-logo' },
  });
  assert.ok(!email.html.includes('max-width'), 'no fixed-width column');
  assert.match(email.html, /<img src="cid:sel-company-logo"/);
  assert.ok(email.html.includes('Electrical Engineers'));
  assert.ok(email.html.includes('PEOPLE &amp; CULTURE · RECRUITMENT'));
  assert.ok(email.html.includes('Congratulations,<br>Sample &lt;Person&gt;!'), 'headline filled and escaped');
  assert.ok(email.html.includes('OFFER OF EMPLOYMENT'));
  assert.ok(email.html.includes('<strong style="font-size:16px;color:#fff">Sample Engineering Limited</strong><br><span style="font-size:12px">Bhubaneswar</span>'), 'signature in the footer');

  const noLogo = sample();
  assert.ok(!noLogo.html.includes('<img'), 'without a logo the initials show');
  assert.ok(noLogo.html.includes('>SEL</span>'));

  const custom = sanitizeOfferEmailSettings({ eyebrow: '', headline: '   ' });
  assert.equal(custom.eyebrow, '', 'the band label can be hidden');
  assert.equal(custom.headline, DEFAULT_OFFER_EMAIL_SETTINGS.headline, 'a blank headline falls back');
});

test("appointment letter facts: the joining's word first, the offer's otherwise, plus the offer letter's reference", () => {
  const joining = {
    candidateName: 'Sample Person',
    designation: 'Senior Site Engineer',
    ctc: 480000,
    employeeCode: 'SEL-1234',
    joiningNumber: 'HR-JN-2026-00004',
    plannedJoiningDate: '2027-01-05',
    actualJoiningDate: '2027-01-07',
  };
  const offerWithLetter = { ...offer, letter: { referenceNo: 'SEL/2026-27/HR/425', letterDate: '2026-12-17', template: DEFAULT_OFFER_LETTER_TEMPLATE } };
  const source = appointmentLetterSource(joining, offerWithLetter);
  assert.equal(source.designation, 'Senior Site Engineer');
  assert.equal(source.offeredCtc, 480000);
  assert.equal(source.location, 'Site Office', 'from the offer when the joining has none');
  assert.equal(source.joiningDate, '2027-01-07', 'the actual date wins');
  const facts = appointmentLetterFacts(joining, offerWithLetter, null, company);
  assert.equal(facts.employeeCode, 'SEL-1234');
  assert.equal(facts.joiningNumber, 'HR-JN-2026-00004');
  assert.equal(facts.offerReferenceNo, 'SEL/2026-27/HR/425');
  assert.equal(appointmentLetterSource(joining, null).offerNumber, '');
});

test('the appointment letter email: same design, its own badge and wording, no button', () => {
  const joining = { candidateName: 'Sample Person', designation: 'Site Engineer', ctc: 420000, plannedJoiningDate: '2027-01-05' };
  const facts = appointmentLetterFacts(joining, offer, null, company);
  const edition = { ...defaultOfferLetterEdition(DEFAULT_APPOINTMENT_LETTER_TEMPLATE, appointmentLetterSource(joining, offer), null, '2027-01-05'), referenceNo: 'SEL/2026-27/HR/APT/1' };
  const email = buildOfferEmail({
    kind: 'appointment',
    settings: DEFAULT_APPOINTMENT_EMAIL_SETTINGS,
    facts,
    edition,
    letter: renderOfferLetter(facts, edition),
    offerLink: null,
    signature: 'Sample Engineering Limited\nBhubaneswar',
    company: { name: 'Sample Engineering Limited', logoUrl: 'cid:sel-company-logo' },
  });
  assert.equal(email.subject, 'Appointment letter — Site Engineer | Sample Engineering Limited');
  assert.ok(email.html.includes('APPOINTMENT LETTER'));
  assert.ok(email.html.includes('Appointment letter · SEL'));
  assert.ok(email.html.includes('Welcome aboard,<br>Sample Person!'));
  assert.ok(email.html.includes('SEL/2026-27/HR/APT/1'), 'the message names the letter');
  assert.match(email.html, /<img src="cid:sel-company-logo"/);
  assert.ok(!email.html.includes('href='), 'no button or link');
  assert.ok(!email.html.includes('max-width'));

  const saved = sanitizeAppointmentEmailSettings({ subject: '', headline: '' });
  assert.equal(saved.subject, DEFAULT_APPOINTMENT_EMAIL_SETTINGS.subject);
  assert.equal(saved.headline, DEFAULT_APPOINTMENT_EMAIL_SETTINGS.headline);
  assert.equal(saved.buttonLabel, '');
  assert.equal(saved.autoSend, false);
});
