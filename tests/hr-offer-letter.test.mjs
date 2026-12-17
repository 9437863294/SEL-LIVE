import test from 'node:test';
import assert from 'node:assert/strict';
import {
  APPOINTMENT_LETTER_TOKENS,
  DEFAULT_APPOINTMENT_LETTER_TEMPLATE,
  DEFAULT_LETTER_PAGE,
  DEFAULT_OFFER_LETTER_TEMPLATE,
  LETTER_BLANK,
  letterPageCss,
  sanitizeLetterPage,
  defaultCandidateTitle,
  defaultOfferLetterEdition,
  formatLetterDate,
  formatLetterReference,
  indianAmount,
  indianNumberWords,
  letterFinancialYear,
  letterRunsText,
  offerLetterFacts,
  renderLetterText,
  renderOfferLetter,
  sanitizeOfferLetterEdition,
  sanitizeOfferLetterTemplate,
} from '../src/lib/hr-offer-letter.ts';

test('amounts in words, the Indian way', () => {
  assert.equal(indianNumberWords(28_500), 'Twenty-Eight Thousand Five Hundred');
  assert.equal(indianNumberWords(342_000), 'Three Lakh Forty-Two Thousand');
  assert.equal(indianNumberWords(1_250_000), 'Twelve Lakh Fifty Thousand');
  assert.equal(indianNumberWords(10_000_001), 'One Crore One');
  assert.equal(indianNumberWords(101), 'One Hundred One');
  assert.equal(indianNumberWords(0), 'Zero');
});

test('figures grouped the Indian way', () => {
  assert.equal(indianAmount(28_500), '28,500');
  assert.equal(indianAmount(1_250_000), '12,50,000');
  assert.equal(indianAmount(999), '999');
  assert.equal(indianAmount(100_000_000), '10,00,00,000');
});

test('dates print in each style, with a raised ordinal', () => {
  assert.deepEqual(formatLetterDate('2026-11-11', 'ordinal-comma'), [{ text: '11' }, { text: 'th', sup: true }, { text: ' Nov, 2026' }]);
  assert.equal(letterRunsText(formatLetterDate('2026-11-11', 'ordinal-dash')), '11th-Nov-2026');
  assert.equal(letterRunsText(formatLetterDate('2026-11-01', 'ordinal-comma')), '1st Nov, 2026');
  assert.equal(letterRunsText(formatLetterDate('2026-11-22', 'ordinal-comma')), '22nd Nov, 2026');
  assert.equal(letterRunsText(formatLetterDate('2026-11-13', 'ordinal-comma')), '13th Nov, 2026');
  assert.equal(letterRunsText(formatLetterDate('2026-03-05', 'numeric')), '05/03/2026');
  assert.equal(letterRunsText(formatLetterDate('2026-03-05', 'long')), '5 March 2026');
  assert.deepEqual(formatLetterDate('', 'long'), []);
  assert.deepEqual(formatLetterDate('not a date', 'long'), []);
});

test('reference numbers follow the format and the financial year', () => {
  assert.equal(letterFinancialYear('2026-11-11'), '2026-27');
  assert.equal(letterFinancialYear('2027-02-01'), '2026-27');
  assert.equal(letterFinancialYear('2027-04-01'), '2027-28');
  assert.equal(
    formatLetterReference('{companyShort}/{fy}/HR/{seq}', { companyShort: 'SEL', financialYear: '2026-27', sequence: 424, offerNumber: 'X' }),
    'SEL/2026-27/HR/424',
  );
  assert.equal(
    formatLetterReference('OL-{year}-{seq}-{unknown}', { companyShort: 'SEL', financialYear: '2026-27', sequence: 7, offerNumber: 'X' }),
    'OL-2026-7-{unknown}',
  );
});

test('marks and tokens', () => {
  const values = { name: [{ text: 'A*B' }], date: [{ text: '11' }, { text: 'th', sup: true }] };
  assert.deepEqual(renderLetterText('Hi **{name}** on *{date}*.', values), [
    { text: 'Hi ' },
    { text: 'A*B', bold: true },
    { text: ' on ' },
    { text: '11', italic: true },
    { text: 'th', italic: true, sup: true },
    { text: '.' },
  ]);
  assert.deepEqual(renderLetterText('***x***', { }), [{ text: 'x', bold: true, italic: true }]);
  assert.equal(letterRunsText(renderLetterText('Dear {nobody} {name}', values)), 'Dear {nobody} A*B', 'an unknown token stays visible');
});

const offer = {
  offerNumber: 'HR-OFR-2026-00001',
  candidateName: 'Sample Person',
  candidateMobile: '9000000000',
  candidateEmail: 'sample@example.com',
  designation: 'Site Supervisor(Project)',
  departmentName: 'Projects',
  projectName: 'Sample Project',
  location: 'Site Office Sample',
  reportingToName: 'Mr. Sample Manager',
  employmentType: 'Permanent',
  joiningDate: '2026-11-11',
  offeredCtc: 342_000,
};
const company = { legalName: 'Sample Engineering Limited', shortName: 'SEL' };

test('the shipped letter, filled from an offer', () => {
  const edition = defaultOfferLetterEdition(DEFAULT_OFFER_LETTER_TEMPLATE, offer, { gender: 'Male', address: 'Street 1\nTown, State 751012' }, '2026-11-11');
  assert.equal(edition.candidateTitle, 'Mr');
  assert.equal(edition.workLocation, 'Site Office Sample');
  const letter = renderOfferLetter(offerLetterFacts(offer, null, company), { ...edition, referenceNo: 'SEL/2026-27/HR/424' });

  assert.equal(letterRunsText(letter.reference), 'SEL/2026-27/HR/424');
  assert.equal(letterRunsText(letter.date), '11th Nov, 2026');
  assert.deepEqual(letter.addressLines, ['Mr Sample Person', 'Street 1', 'Town, State 751012', 'Mob: - 9000000000', 'Email Id: - sample@example.com']);
  assert.equal(letterRunsText(letter.salutation), 'Dear Mr Sample,');
  assert.ok(letterRunsText(letter.opening).includes('appoint you as “Site Supervisor(Project)” with effect from 11th-Nov-2026, at our Site Office Sample Under'));
  assert.equal(letter.clauses.length, 14);
  assert.equal(
    letterRunsText(letter.clauses[1]),
    'You will be paid CTC @ Rs 28,500/- (Rupees Twenty-Eight Thousand Five Hundred Only) per month and including all allowances, HRA, Conveyance, & PF (company’s share) etc. towards salary as per the Company’s structure.',
  );
  assert.ok(letterRunsText(letter.clauses[11]).startsWith('You will report about all matters to Mr. Sample Manager of our company'));
  assert.equal(letterRunsText(letter.signOff), 'FOR SAMPLE ENGINEERING LIMITED,');
  assert.deepEqual(letter.acceptance, ['Received & Accepted', 'Signature of Employee']);
  assert.equal(letter.closing.length, 3);
});

test('annual CTC, switched-off terms, and blanks for missing facts', () => {
  const template = {
    ...DEFAULT_OFFER_LETTER_TEMPLATE,
    ctcPeriod: 'annual',
    clauses: DEFAULT_OFFER_LETTER_TEMPLATE.clauses.map((entry, index) => ({ ...entry, enabled: index !== 0 })),
  };
  const edition = defaultOfferLetterEdition(template, { ...offer, reportingToName: '' }, null, '2026-11-11');
  const letter = renderOfferLetter(offerLetterFacts({ ...offer, reportingToName: '' }, null, company), edition);
  assert.equal(letter.clauses.length, 13);
  assert.ok(letterRunsText(letter.clauses[0]).includes('Rs 3,42,000/- (Rupees Three Lakh Forty-Two Thousand Only) per annum'));
  assert.ok(letterRunsText(letter.clauses[10]).includes(`report about all matters to ${LETTER_BLANK} of our company`));
  assert.equal(letterRunsText(letter.reference), LETTER_BLANK, 'no reference until the letter is saved');
});

test('stored templates and editions are made whole', () => {
  const partial = sanitizeOfferLetterTemplate({ title: 'Appointment Letter', clauses: [{ text: 'Only term' }], letterDateStyle: 'bogus', referenceStartAt: -4 });
  assert.equal(partial.title, 'Appointment Letter');
  assert.deepEqual(partial.clauses, [{ id: 'clause-1', text: 'Only term', enabled: true }]);
  assert.equal(partial.letterDateStyle, DEFAULT_OFFER_LETTER_TEMPLATE.letterDateStyle);
  assert.equal(partial.referenceStartAt, 1);
  assert.equal(partial.opening, DEFAULT_OFFER_LETTER_TEMPLATE.opening);
  assert.deepEqual(sanitizeOfferLetterTemplate(undefined), DEFAULT_OFFER_LETTER_TEMPLATE);

  assert.equal(sanitizeOfferLetterEdition(undefined), null);
  const edition = sanitizeOfferLetterEdition({ referenceNo: 'SEL/1', template: { title: 'X' } });
  assert.equal(edition.referenceNo, 'SEL/1');
  assert.equal(edition.template.title, 'X');
  assert.equal(edition.template.clauses.length, 14);
});

test('titles from gender', () => {
  assert.equal(defaultCandidateTitle('Female'), 'Ms');
  assert.equal(defaultCandidateTitle('male'), 'Mr');
  assert.equal(defaultCandidateTitle(undefined), '');
  assert.equal(defaultCandidateTitle('Other'), '');
});

test('page setup: paper, margins and text size are kept in range', () => {
  assert.deepEqual(sanitizeLetterPage(undefined), DEFAULT_LETTER_PAGE);
  const page = sanitizeLetterPage({ paperSize: 'Legal', marginTopMm: 45.26, marginLeftMm: -3, marginRightMm: 99, fontSizePx: 40, printLetterhead: false });
  assert.equal(page.paperSize, 'Legal');
  assert.equal(page.marginTopMm, 45.3);
  assert.equal(page.marginLeftMm, 0);
  assert.equal(page.marginRightMm, 60);
  assert.equal(page.marginBottomMm, DEFAULT_LETTER_PAGE.marginBottomMm);
  assert.equal(page.fontSizePx, DEFAULT_LETTER_PAGE.fontSizePx);
  assert.equal(page.printLetterhead, false);
  assert.equal(sanitizeLetterPage({ paperSize: 'A3' }).paperSize, 'A4');
  assert.equal(
    letterPageCss({ ...DEFAULT_LETTER_PAGE, marginTopMm: 20, marginRightMm: 15, marginBottomMm: 12, marginLeftMm: 18 }),
    '@page { size: 210mm 297mm; margin: 20mm 15mm 12mm 18mm; }',
  );
  // A template saved before page setup existed gets the standard page.
  assert.deepEqual(sanitizeOfferLetterTemplate({ title: 'Old' }).page, DEFAULT_LETTER_PAGE);
  assert.equal(renderOfferLetter(offerLetterFacts(offer, null, company), defaultOfferLetterEdition(DEFAULT_OFFER_LETTER_TEMPLATE, offer, null, '2026-11-11')).page.paperSize, 'A4');
});

test('the letter states its own joining date, apart from its date', () => {
  const edition = defaultOfferLetterEdition(DEFAULT_OFFER_LETTER_TEMPLATE, offer, null, '2026-11-11');
  assert.equal(edition.joiningDate, offer.joiningDate, 'starts from the offer');
  const letter = renderOfferLetter(offerLetterFacts(offer, null, company), { ...edition, joiningDate: '2026-12-01' });
  assert.equal(letterRunsText(letter.date), '11th Nov, 2026');
  assert.ok(letterRunsText(letter.opening).includes('with effect from 1st-Dec-2026'));
  const old = sanitizeOfferLetterEdition({ referenceNo: 'SEL/1' });
  assert.equal(old.joiningDate, '', 'an older saved letter falls back to the offer');
  const fallback = renderOfferLetter(offerLetterFacts(offer, null, company), { ...edition, joiningDate: '' });
  assert.ok(letterRunsText(fallback.opening).includes('with effect from 11th-Nov-2026'));
});

test('the appointment letter is its own document', () => {
  assert.equal(DEFAULT_APPOINTMENT_LETTER_TEMPLATE.title, 'Appointment Letter');
  assert.notEqual(DEFAULT_APPOINTMENT_LETTER_TEMPLATE.referenceFormat, DEFAULT_OFFER_LETTER_TEMPLATE.referenceFormat);
  assert.ok(APPOINTMENT_LETTER_TOKENS.some(entry => entry.token === 'employeeCode'));
  assert.equal(sanitizeOfferLetterTemplate(undefined, DEFAULT_APPOINTMENT_LETTER_TEMPLATE).title, 'Appointment Letter');
  const edition = defaultOfferLetterEdition(DEFAULT_APPOINTMENT_LETTER_TEMPLATE, offer, null, '2026-11-20');
  const letter = renderOfferLetter(
    { ...offerLetterFacts(offer, null, company), employeeCode: 'EMP0042', offerReferenceNo: 'SEL/2026-27/HR/424', offerLetterDate: '2026-11-11' },
    edition,
  );
  assert.equal(letter.title, 'Appointment Letter');
  assert.ok(letterRunsText(letter.opening).startsWith('With reference to our Offer Letter No. SEL/2026-27/HR/424 dated 11th Nov, 2026'));
  assert.ok(letter.clauses.some(runs => letterRunsText(runs).includes('Your Employee Code is EMP0042.')));
  assert.equal(letter.clauses.length, DEFAULT_OFFER_LETTER_TEMPLATE.clauses.length + 2);
});
