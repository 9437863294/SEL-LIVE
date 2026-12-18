/**
 * The offer letter and the appointment letter: an editable template each (HR Settings › Offer letter
 * and › Appointment letter), the facts of one offer or joining, and the letter they make. Both are
 * the same kind of document, so one engine draws them; each template carries its own page setup.
 *
 * Dependency-free, like `hr-policy.ts`, because the same letter is drawn in three places — the HR
 * print page, the settings preview and the candidate's portal (rendered on the server) — and must
 * read the same in all three. `tests/hr-offer-letter.test.mjs` runs it without a bundler.
 *
 * Template text is plain text with three marks:
 *   {token}      a fact of the offer, e.g. {designation}, {joiningDate}, {ctcAmount}
 *   **bold**     and   *italic*
 * A blank line separates paragraphs where a block allows several. Token values are never read as
 * marks, so a name with an asterisk in it prints as written. The letter is rendered as runs of text
 * (never as HTML), so nothing typed into a template or a record can inject markup.
 */

/* ------------------------------------------------------------------------------------------------
 * Template
 * ---------------------------------------------------------------------------------------------- */

export type LetterDateStyle = 'ordinal-comma' | 'ordinal-dash' | 'day-month-year' | 'long' | 'numeric';
export type LetterCtcPeriod = 'monthly' | 'annual';
export type LetterAddressStyle = 'bold-italic' | 'bold' | 'plain';

export const LETTER_DATE_STYLE_LABELS: Record<LetterDateStyle, string> = {
  'ordinal-comma': '11th Nov, 2026',
  'ordinal-dash': '11th-Nov-2026',
  'day-month-year': '11 Nov 2026',
  long: '11 November 2026',
  numeric: '11/11/2026',
};

export type LetterPaperSize = 'A4' | 'Letter' | 'Legal';

export const LETTER_PAPER_SIZES: Record<LetterPaperSize, { label: string; widthMm: number; heightMm: number }> = {
  A4: { label: 'A4 — 210 × 297 mm', widthMm: 210, heightMm: 297 },
  Letter: { label: 'Letter — 8.5 × 11 in', widthMm: 215.9, heightMm: 279.4 },
  Legal: { label: 'Legal — 8.5 × 14 in', widthMm: 215.9, heightMm: 355.6 },
};

/** How the letter sits on paper. */
export interface LetterPageSetup {
  paperSize: LetterPaperSize;
  marginTopMm: number;
  marginRightMm: number;
  marginBottomMm: number;
  marginLeftMm: number;
  /** Body text size, in px on screen (the same in print). */
  fontSizePx: number;
  /** Off for pre-printed letterhead paper: the company letterhead is left out; set the top margin to clear it. */
  printLetterhead: boolean;
}

export const LETTER_MARGIN_LIMIT_MM = 60;
export const LETTER_FONT_SIZES = [11, 12, 13, 14, 15, 16] as const;

export const DEFAULT_LETTER_PAGE: LetterPageSetup = {
  paperSize: 'A4',
  marginTopMm: 12,
  marginRightMm: 15,
  marginBottomMm: 12,
  marginLeftMm: 15,
  fontSizePx: 13,
  printLetterhead: true,
};

export function sanitizeLetterPage(raw: unknown, base: LetterPageSetup = DEFAULT_LETTER_PAGE): LetterPageSetup {
  const source = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<keyof LetterPageSetup, unknown>>;
  const margin = (value: unknown, fallback: number) => {
    const number = Number(value);
    return value !== undefined && value !== null && value !== '' && Number.isFinite(number)
      ? Math.min(LETTER_MARGIN_LIMIT_MM, Math.max(0, Math.round(number * 10) / 10))
      : fallback;
  };
  const size = Number(source.fontSizePx);
  return {
    paperSize: (Object.keys(LETTER_PAPER_SIZES) as LetterPaperSize[]).includes(source.paperSize as LetterPaperSize)
      ? (source.paperSize as LetterPaperSize)
      : base.paperSize,
    marginTopMm: margin(source.marginTopMm, base.marginTopMm),
    marginRightMm: margin(source.marginRightMm, base.marginRightMm),
    marginBottomMm: margin(source.marginBottomMm, base.marginBottomMm),
    marginLeftMm: margin(source.marginLeftMm, base.marginLeftMm),
    fontSizePx: Number.isFinite(size) && size >= 10 && size <= 18 ? Math.round(size) : base.fontSizePx,
    printLetterhead: typeof source.printLetterhead === 'boolean' ? source.printLetterhead : base.printLetterhead,
  };
}

/** The print rule for a page setup: paper size and margins. */
export function letterPageCss(page: LetterPageSetup): string {
  const paper = LETTER_PAPER_SIZES[page.paperSize] || LETTER_PAPER_SIZES.A4;
  return `@page { size: ${paper.widthMm}mm ${paper.heightMm}mm; margin: ${page.marginTopMm}mm ${page.marginRightMm}mm ${page.marginBottomMm}mm ${page.marginLeftMm}mm; }`;
}

export interface OfferLetterClause {
  id: string;
  text: string;
  enabled: boolean;
}

export interface OfferLetterTemplate {
  /** e.g. `{companyShort}/{fy}/HR/{seq}` → SEL/2026-27/HR/424. Tokens: {companyShort} {fy} {year} {seq} {offerNumber}. */
  referenceFormat: string;
  /** Where a financial year's series starts — set it to carry on from a register kept by hand. */
  referenceStartAt: number;
  referenceLabel: string;
  dateLabel: string;
  letterDateStyle: LetterDateStyle;
  joiningDateStyle: LetterDateStyle;
  toLabel: string;
  addressStyle: LetterAddressStyle;
  showMobile: boolean;
  mobileLabel: string;
  showEmail: boolean;
  emailLabel: string;
  title: string;
  salutation: string;
  opening: string;
  clauses: OfferLetterClause[];
  /** Paragraphs after the clauses, separated by a blank line. */
  closing: string;
  signOff: string;
  signatoryName: string;
  signatoryTitle: string;
  /** Lines of the candidate's acceptance block, one per line; blank for none. */
  acceptance: string;
  /** Whether {ctcAmount} / {ctcInWords} / {ctcPeriod} speak of the monthly or the annual CTC. */
  ctcPeriod: LetterCtcPeriod;
  /** Paper size, margins, text size and whether the letterhead prints. */
  page: LetterPageSetup;
}

/** The facts a letter can name, with what each means — the settings screen lists these. */
export const OFFER_LETTER_TOKENS: Array<{ token: string; meaning: string }> = [
  { token: 'referenceNo', meaning: 'The letter’s reference number' },
  { token: 'letterDate', meaning: 'The letter’s date' },
  { token: 'candidateTitle', meaning: 'Mr / Ms / Dr…, as set on the letter' },
  { token: 'candidateName', meaning: 'Full name' },
  { token: 'firstName', meaning: 'First name' },
  { token: 'designation', meaning: 'Designation offered' },
  { token: 'jobTitle', meaning: 'Job title' },
  { token: 'grade', meaning: 'Grade' },
  { token: 'department', meaning: 'Department' },
  { token: 'project', meaning: 'Project' },
  { token: 'workLocation', meaning: 'Place of posting, as set on the letter' },
  { token: 'reportingTo', meaning: 'Reporting person, as set on the letter' },
  { token: 'joiningDate', meaning: 'Date of joining' },
  { token: 'validUntil', meaning: 'Offer valid until' },
  { token: 'ctcAmount', meaning: 'CTC in figures, monthly or annual as chosen' },
  { token: 'ctcInWords', meaning: 'The same CTC in words' },
  { token: 'ctcPeriod', meaning: '“per month” or “per annum”' },
  { token: 'monthlyCtc', meaning: 'Monthly CTC in figures' },
  { token: 'monthlyCtcInWords', meaning: 'Monthly CTC in words' },
  { token: 'annualCtc', meaning: 'Annual CTC in figures' },
  { token: 'annualCtcInWords', meaning: 'Annual CTC in words' },
  { token: 'joiningBonus', meaning: 'Joining bonus in figures' },
  { token: 'probationMonths', meaning: 'Probation in months' },
  { token: 'employmentType', meaning: 'Permanent, Contract…' },
  { token: 'companyName', meaning: 'Company name (Settings › Company Profile)' },
  { token: 'companyNameUpper', meaning: 'Company name in capitals' },
  { token: 'companyShort', meaning: 'Company short name' },
  { token: 'offerNumber', meaning: 'The offer’s HR number' },
];

/** The appointment letter names everything an offer letter can, and the joining's own facts. */
export const APPOINTMENT_LETTER_TOKENS: Array<{ token: string; meaning: string }> = [
  ...OFFER_LETTER_TOKENS.map(entry =>
    entry.token === 'joiningDate'
      ? { token: 'joiningDate', meaning: 'Date of joining — the actual date once joining is confirmed' }
      : entry,
  ),
  { token: 'employeeCode', meaning: 'Employee code, once the employee is created' },
  { token: 'offerReferenceNo', meaning: 'The offer letter’s reference number' },
  { token: 'offerLetterDate', meaning: 'The offer letter’s date' },
  { token: 'joiningNumber', meaning: 'The joining’s HR number' },
];

const clause = (id: string, text: string): OfferLetterClause => ({ id, text, enabled: true });

/** As shipped: the company's own offer letter, word for word, with the facts as tokens. */
export const DEFAULT_OFFER_LETTER_TEMPLATE: OfferLetterTemplate = {
  referenceFormat: '{companyShort}/{fy}/HR/{seq}',
  referenceStartAt: 1,
  referenceLabel: 'No:',
  dateLabel: 'DT:-',
  letterDateStyle: 'ordinal-comma',
  joiningDateStyle: 'ordinal-dash',
  toLabel: 'To',
  addressStyle: 'bold-italic',
  showMobile: true,
  mobileLabel: 'Mob: -',
  showEmail: true,
  emailLabel: 'Email Id: -',
  title: 'Offer Letter',
  salutation: 'Dear {candidateTitle} ***{firstName}***,',
  opening:
    'This has reference to your representation and subsequent interview discussions you had with us for employment in our company. ' +
    'We are glad to inform you that, the Management has been pleased to appoint you as **“{designation}”** with effect from ' +
    '**{joiningDate}**, at our **{workLocation}** Under the following terms and conditions until further orders: -',
  clauses: [
    clause('transfer', 'You may be transferred as and when required depending upon the requirement of the Company, either in the same or any equivalent or in higher position.'),
    clause('ctc', 'You will be paid CTC @ Rs {ctcAmount}/- (Rupees {ctcInWords} Only) {ctcPeriod} and including all allowances, HRA, Conveyance, & PF (company’s share) etc. towards salary as per the Company’s structure.'),
    clause('conduct', 'If your conduct and/ or performance is un-satisfactory or if you are found otherwise unsuitable, then the service is likely to be terminated by the management at its discretion at any time.'),
    clause('increment', 'Your increment and future prospects in the company will be entirely based on the performance during the period of service in terms of efficiency, hard work, punctuality, sincerity, good conduct, company’s performance and such other relevant factors to be adjudged by the management from time to time.'),
    clause('travel', 'You may be required to undertake travelling to company’s work sites as and when required. In such case, it will be governed by the company rules as applicable and in force from time to time.'),
    clause('exclusive', 'During the period of employment, you have to carry out all instructions diligently and faithfully from time to time and spend your whole time and attention for the interest of the company exclusively, and shall not engage yourself directly or indirectly in any business or capacity either full time or part time. You have to keep confidentiality of all the official transactions and secrets of the company.'),
    clause('hours', 'You will observe working hours and holiday as applicable according the rules and regulation of the company and further will devote your time and attention for the Company’s work.'),
    clause('property', 'You will be responsible for the safe keeping of the company’s property, which may be in your use/ custody/ care or charge and return the same in good condition and order. Further, for the loss and damage of any such property under your possession, the company will have a right to assess such loss on its own basis and in such case the decision of the company shall be final and binding, further recovery if any, shall be made accordingly.'),
    clause('dismissal', 'The Company reserves the right to dismiss summarily without any compensation whatsoever, if it is found that any dishonesty/negligence in your duty and conduct, which shall be considered detrimental to the company’s interest and also absence from duty for more than 5 days consecutively without proper official leave approval /information.'),
    clause('termination', 'Further, if the Company feels that, your service is unsuitable, it reserves the right to terminate the service without assigning any reason, whatsoever. Such termination shall be without any compensation.'),
    clause('rules', 'Your services will be governed by the service conditions, rules and regulations of the Company and any such modifications, as may be made from time to time.'),
    clause('reporting', 'You will report about all matters to **{reportingTo}** of our company and shall perform **{designation}** duties as assigned from time to time.'),
    clause('annual-increment', 'However further increment/enhancement will be considered at the time of Annual salary increment of staff subject to completion of one year service.'),
    clause('notice', 'You shall give thirty (30) days’ notice before quitting the job failing which salary of thirty (30) days or equivalent amount due from company shall be adjusted in lieu thereof.'),
  ],
  closing:
    'We welcome you to our Company and trust your association with us will be for a longer period.\n\n' +
    'Please convey your acceptance of your employment on the above terms and conditions by signing the duplicate of this letter.\n\n' +
    'Wishing you the best of future in our company.',
  signOff: 'FOR {companyNameUpper},',
  signatoryName: '',
  signatoryTitle: 'Authorized Signatory',
  acceptance: 'Received & Accepted\nSignature of Employee',
  ctcPeriod: 'monthly',
  page: DEFAULT_LETTER_PAGE,
};

/**
 * As shipped: an appointment letter in the same house style, issued on joining. It refers back to
 * the offer letter, and carries the offer letter's terms plus probation. HR rewrites it freely in
 * HR Settings › Appointment letter.
 */
export const DEFAULT_APPOINTMENT_LETTER_TEMPLATE: OfferLetterTemplate = {
  ...DEFAULT_OFFER_LETTER_TEMPLATE,
  referenceFormat: '{companyShort}/{fy}/HR/APT/{seq}',
  title: 'Appointment Letter',
  opening:
    'With reference to our Offer Letter No. **{offerReferenceNo}** dated **{offerLetterDate}** and your acceptance of the same, ' +
    'the Management is pleased to appoint you as **“{designation}”** in our company with effect from **{joiningDate}**, ' +
    'at our **{workLocation}**, on the following terms and conditions until further orders: -',
  clauses: [
    clause('probation', 'You will be on probation for a period of **{probationMonths}** months from the date of joining. On satisfactory completion of the probation your services will be confirmed in writing; until then they may be terminated without notice.'),
    clause('employee-code', 'Your Employee Code is **{employeeCode}**. Please quote it in all your correspondence with the company.'),
    ...DEFAULT_OFFER_LETTER_TEMPLATE.clauses,
  ],
  closing:
    'We welcome you to our Company and trust your association with us will be for a longer period.\n\n' +
    'Please sign and return the duplicate copy of this letter as a token of your acceptance of the above terms and conditions.',
};

const DATE_STYLES = Object.keys(LETTER_DATE_STYLE_LABELS) as LetterDateStyle[];

/** A stored template, possibly partial or from an older version, made whole and safe. */
export function sanitizeOfferLetterTemplate(raw: unknown, base: OfferLetterTemplate = DEFAULT_OFFER_LETTER_TEMPLATE): OfferLetterTemplate {
  const source = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<keyof OfferLetterTemplate, unknown>>;
  const text = (value: unknown, fallback: string, max = 6000) => (typeof value === 'string' ? value.slice(0, max) : fallback);
  const flag = (value: unknown, fallback: boolean) => (typeof value === 'boolean' ? value : fallback);
  const pick = <T extends string>(value: unknown, allowed: readonly T[], fallback: T): T =>
    allowed.includes(value as T) ? (value as T) : fallback;

  const clauses = Array.isArray(source.clauses)
    ? source.clauses
        .filter((entry): entry is Record<string, unknown> => Boolean(entry) && typeof entry === 'object')
        .map((entry, index) => ({
          id: typeof entry.id === 'string' && entry.id ? entry.id.slice(0, 60) : `clause-${index + 1}`,
          text: text(entry.text, ''),
          enabled: flag(entry.enabled, true),
        }))
        .slice(0, 80)
    : base.clauses;

  const start = Number(source.referenceStartAt);
  return {
    referenceFormat: text(source.referenceFormat, base.referenceFormat, 120) || base.referenceFormat,
    referenceStartAt: Number.isFinite(start) && start >= 1 ? Math.floor(start) : base.referenceStartAt,
    referenceLabel: text(source.referenceLabel, base.referenceLabel, 40),
    dateLabel: text(source.dateLabel, base.dateLabel, 40),
    letterDateStyle: pick(source.letterDateStyle, DATE_STYLES, base.letterDateStyle),
    joiningDateStyle: pick(source.joiningDateStyle, DATE_STYLES, base.joiningDateStyle),
    toLabel: text(source.toLabel, base.toLabel, 40),
    addressStyle: pick(source.addressStyle, ['bold-italic', 'bold', 'plain'] as const, base.addressStyle),
    showMobile: flag(source.showMobile, base.showMobile),
    mobileLabel: text(source.mobileLabel, base.mobileLabel, 40),
    showEmail: flag(source.showEmail, base.showEmail),
    emailLabel: text(source.emailLabel, base.emailLabel, 40),
    title: text(source.title, base.title, 120),
    salutation: text(source.salutation, base.salutation, 400),
    opening: text(source.opening, base.opening),
    clauses,
    closing: text(source.closing, base.closing),
    signOff: text(source.signOff, base.signOff, 200),
    signatoryName: text(source.signatoryName, base.signatoryName, 200),
    signatoryTitle: text(source.signatoryTitle, base.signatoryTitle, 200),
    acceptance: text(source.acceptance, base.acceptance, 400),
    ctcPeriod: pick(source.ctcPeriod, ['monthly', 'annual'] as const, base.ctcPeriod),
    page: sanitizeLetterPage(source.page, base.page),
  };
}

/* ------------------------------------------------------------------------------------------------
 * One offer's letter
 * ---------------------------------------------------------------------------------------------- */

/**
 * What HR sets on one offer's letter. Saved on the offer, with a copy of the template as it was, so
 * a letter already issued never changes when the settings do.
 */
export interface OfferLetterEdition {
  referenceNo: string;
  /** YYYY-MM-DD. */
  letterDate: string;
  /**
   * YYYY-MM-DD — the date of joining the letter states, which is not the letter's own date. Starts
   * from the offer's (or the joining's) date; saving an offer letter also moves the offer's date.
   */
  joiningDate: string;
  candidateTitle: string;
  candidateAddress: string;
  workLocation: string;
  reportingTo: string;
  template: OfferLetterTemplate;
}

/** The facts of the offer a letter is made from. */
export interface OfferLetterFacts {
  offerNumber: string;
  candidateName: string;
  candidateMobile: string;
  candidateEmail: string;
  designation: string;
  jobTitle: string;
  grade: string;
  department: string;
  project: string;
  employmentType: string;
  /** YYYY-MM-DD. */
  joiningDate: string;
  /** YYYY-MM-DD. */
  validUntil: string;
  annualCtc: number;
  joiningBonus: number;
  probationMonths: number | null;
  companyName: string;
  companyShort: string;
  /** Appointment letters: the employee code, the offer letter's reference and date (YYYY-MM-DD), the joining's number. */
  employeeCode?: string;
  offerReferenceNo?: string;
  offerLetterDate?: string;
  joiningNumber?: string;
}

/** The parts of an offer record a letter reads (structural, so this file imports nothing). */
export interface OfferLetterSource {
  offerNumber: string;
  candidateName: string;
  candidateEmail?: string;
  candidateMobile?: string;
  designation: string;
  jobTitle?: string;
  grade?: string;
  departmentName?: string;
  projectName?: string;
  location?: string;
  reportingToName?: string;
  employmentType?: string;
  joiningDate?: string;
  validUntil?: string;
  offeredCtc?: number;
  joiningBonus?: number;
  probationMonths?: number | null;
}

/** The parts of a candidate a letter reads. */
export interface OfferLetterCandidate {
  gender?: string;
  address?: string;
  mobile?: string;
  email?: string;
}

export function offerLetterFacts(
  offer: OfferLetterSource,
  candidate: OfferLetterCandidate | null | undefined,
  company: { legalName: string; shortName: string },
): OfferLetterFacts {
  return {
    offerNumber: offer.offerNumber || '',
    candidateName: offer.candidateName || '',
    candidateMobile: offer.candidateMobile || candidate?.mobile || '',
    candidateEmail: offer.candidateEmail || candidate?.email || '',
    designation: offer.designation || '',
    jobTitle: offer.jobTitle || offer.designation || '',
    grade: offer.grade || '',
    department: offer.departmentName || '',
    project: offer.projectName || '',
    employmentType: offer.employmentType || '',
    joiningDate: offer.joiningDate || '',
    validUntil: offer.validUntil || '',
    annualCtc: Number(offer.offeredCtc) || 0,
    joiningBonus: Number(offer.joiningBonus) || 0,
    probationMonths: offer.probationMonths ?? null,
    companyName: company.legalName || '',
    companyShort: company.shortName || '',
  };
}

/** What an appointment letter reads from the joining record (shaped like JoiningRecord). */
export interface AppointmentLetterJoining {
  candidateName: string;
  designation?: string;
  grade?: string;
  departmentName?: string;
  projectName?: string;
  location?: string;
  reportingToName?: string;
  employmentType?: string;
  ctc?: number;
  employeeCode?: string;
  joiningNumber?: string;
  actualJoiningDate?: string;
  revisedJoiningDate?: string;
  plannedJoiningDate?: string;
}

/** What an appointment letter reads from the offer behind the joining (shaped like HrOffer). */
export interface AppointmentLetterOffer {
  offerNumber?: string;
  candidateEmail?: string;
  candidateMobile?: string;
  designation?: string;
  jobTitle?: string;
  grade?: string;
  departmentName?: string;
  projectName?: string;
  location?: string;
  reportingToName?: string;
  employmentType?: string;
  validUntil?: string;
  offeredCtc?: number;
  joiningBonus?: number;
  probationMonths?: number | null;
  /** The offer letter as issued, for its reference and date. */
  letter?: unknown;
}

/** The date the candidate joins, as the joining record knows it: actual, else revised, else planned. */
export const appointmentJoiningDate = (joining: Pick<AppointmentLetterJoining, 'actualJoiningDate' | 'revisedJoiningDate' | 'plannedJoiningDate'>) =>
  joining.actualJoiningDate || joining.revisedJoiningDate || joining.plannedJoiningDate || '';

/**
 * The appointment letter's source: the joining's facts first (they are the later word), the
 * offer's where the joining has none. Used by the letter page and by the server that emails it,
 * so both state the same letter.
 */
export function appointmentLetterSource(joining: AppointmentLetterJoining, offer: AppointmentLetterOffer | null | undefined): OfferLetterSource {
  return {
    offerNumber: offer?.offerNumber || '',
    candidateName: joining.candidateName,
    candidateEmail: offer?.candidateEmail,
    candidateMobile: offer?.candidateMobile,
    designation: joining.designation || offer?.designation || '',
    jobTitle: offer?.jobTitle,
    grade: joining.grade || offer?.grade,
    departmentName: joining.departmentName || offer?.departmentName,
    projectName: joining.projectName || offer?.projectName,
    location: joining.location || offer?.location,
    reportingToName: joining.reportingToName || offer?.reportingToName,
    employmentType: joining.employmentType || offer?.employmentType,
    joiningDate: appointmentJoiningDate(joining),
    validUntil: offer?.validUntil,
    offeredCtc: joining.ctc || offer?.offeredCtc,
    joiningBonus: offer?.joiningBonus,
    probationMonths: offer?.probationMonths ?? null,
  };
}

/** The appointment letter's facts beyond the offer's: the employee code, the offer letter's reference and date, the joining's number. */
export function appointmentLetterFacts(
  joining: AppointmentLetterJoining,
  offer: AppointmentLetterOffer | null | undefined,
  candidate: OfferLetterCandidate | null | undefined,
  company: { legalName: string; shortName: string },
): OfferLetterFacts {
  const offerLetter = sanitizeOfferLetterEdition(offer?.letter);
  return {
    ...offerLetterFacts(appointmentLetterSource(joining, offer), candidate, company),
    employeeCode: joining.employeeCode || '',
    offerReferenceNo: offerLetter?.referenceNo || '',
    offerLetterDate: offerLetter?.letterDate || '',
    joiningNumber: joining.joiningNumber || '',
  };
}

/**
 * The letter an offer gets before HR touches it: today's date, no reference yet (one is allocated
 * when it is saved), the candidate's title and address, the offer's place of posting and reporting
 * person, and the template as it stands.
 */
export function defaultOfferLetterEdition(
  template: OfferLetterTemplate,
  offer: OfferLetterSource,
  candidate: OfferLetterCandidate | null | undefined,
  letterDate: string,
): OfferLetterEdition {
  return {
    referenceNo: '',
    letterDate,
    joiningDate: offer.joiningDate || '',
    candidateTitle: defaultCandidateTitle(candidate?.gender),
    candidateAddress: candidate?.address || '',
    workLocation: offer.location || offer.projectName || '',
    reportingTo: offer.reportingToName || '',
    template: sanitizeOfferLetterTemplate(template),
  };
}

/** A saved edition made whole (older or partial records), or null when there is none. */
export function sanitizeOfferLetterEdition(raw: unknown, base: OfferLetterTemplate = DEFAULT_OFFER_LETTER_TEMPLATE): OfferLetterEdition | null {
  if (!raw || typeof raw !== 'object') return null;
  const source = raw as Partial<Record<keyof OfferLetterEdition, unknown>>;
  const text = (value: unknown, max = 2000) => (typeof value === 'string' ? value.slice(0, max) : '');
  return {
    referenceNo: text(source.referenceNo, 120),
    letterDate: text(source.letterDate, 10),
    joiningDate: text(source.joiningDate, 10),
    candidateTitle: text(source.candidateTitle, 20),
    candidateAddress: text(source.candidateAddress),
    workLocation: text(source.workLocation, 300),
    reportingTo: text(source.reportingTo, 300),
    template: sanitizeOfferLetterTemplate(source.template, base),
  };
}

/** Today as YYYY-MM-DD in local time — what a new letter is dated. */
export function todayLetterDate(now: Date = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

/** Mr for a man, Ms for a woman, nothing otherwise — HR can change it on the letter. */
export function defaultCandidateTitle(gender: string | undefined | null): string {
  const value = (gender || '').trim().toLowerCase();
  if (value === 'male' || value === 'm') return 'Mr';
  if (value === 'female' || value === 'f') return 'Ms';
  return '';
}

/* ------------------------------------------------------------------------------------------------
 * Numbers, words and dates
 * ---------------------------------------------------------------------------------------------- */

const ONES = [
  '', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen',
  'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen',
];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

function belowHundred(n: number): string {
  if (n < 20) return ONES[n];
  const ones = n % 10;
  return ones ? `${TENS[Math.floor(n / 10)]}-${ONES[ones]}` : TENS[Math.floor(n / 10)];
}

function belowThousand(n: number): string {
  const hundreds = Math.floor(n / 100);
  const rest = n % 100;
  return [hundreds ? `${ONES[hundreds]} Hundred` : '', rest ? belowHundred(rest) : ''].filter(Boolean).join(' ');
}

/** Whole rupees in words, the Indian way: 28500 → "Twenty-Eight Thousand Five Hundred"; 1250000 → "Twelve Lakh Fifty Thousand". */
export function indianNumberWords(value: number): string {
  let n = Math.floor(Math.abs(Number(value) || 0));
  if (n === 0) return 'Zero';
  const crore = Math.floor(n / 10_000_000);
  n %= 10_000_000;
  const lakh = Math.floor(n / 100_000);
  n %= 100_000;
  const thousand = Math.floor(n / 1000);
  n %= 1000;
  return [
    crore ? `${crore >= 1000 ? indianNumberWords(crore) : belowThousand(crore)} Crore` : '',
    lakh ? `${belowHundred(lakh)} Lakh` : '',
    thousand ? `${belowHundred(thousand)} Thousand` : '',
    n ? belowThousand(n) : '',
  ]
    .filter(Boolean)
    .join(' ');
}

/** 28500 → "28,500" (Indian grouping, whole rupees). */
export function indianAmount(value: number): string {
  const rounded = Math.round(Number(value) || 0);
  const negative = rounded < 0;
  const digits = String(Math.abs(rounded));
  // Last three digits, then pairs: 12,50,000.
  const last = digits.slice(-3);
  const rest = digits.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',');
  return `${negative ? '-' : ''}${rest ? `${rest},` : ''}${last}`;
}

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function ordinalSuffix(day: number): string {
  if (day % 100 >= 11 && day % 100 <= 13) return 'th';
  return ({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[day % 10] || 'th';
}

export interface LetterRun {
  text: string;
  bold?: boolean;
  italic?: boolean;
  sup?: boolean;
}

/** A YYYY-MM-DD date as the letter prints it; no runs for a missing or malformed date. */
export function formatLetterDate(iso: string | undefined | null, style: LetterDateStyle): LetterRun[] {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec((iso || '').trim());
  if (!match) return [];
  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);
  if (month < 0 || month > 11 || day < 1 || day > 31) return [];
  switch (style) {
    case 'ordinal-comma':
      return [{ text: String(day) }, { text: ordinalSuffix(day), sup: true }, { text: ` ${MONTHS_SHORT[month]}, ${year}` }];
    case 'ordinal-dash':
      return [{ text: String(day) }, { text: ordinalSuffix(day), sup: true }, { text: `-${MONTHS_SHORT[month]}-${year}` }];
    case 'long':
      return [{ text: `${day} ${MONTHS_LONG[month]} ${year}` }];
    case 'numeric':
      return [{ text: `${String(day).padStart(2, '0')}/${String(month + 1).padStart(2, '0')}/${year}` }];
    default:
      return [{ text: `${day} ${MONTHS_SHORT[month]} ${year}` }];
  }
}

/** The financial year (April–March) of a YYYY-MM-DD date, as 2026-27. */
export function letterFinancialYear(iso: string): string {
  const match = /^(\d{4})-(\d{2})/.exec(iso || '');
  const now = new Date();
  const year = match ? Number(match[1]) : now.getFullYear();
  const month = match ? Number(match[2]) - 1 : now.getMonth();
  const start = month >= 3 ? year : year - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}

/** A reference number from the template's format: SEL/2026-27/HR/424. */
export function formatLetterReference(
  format: string,
  values: { companyShort: string; financialYear: string; sequence: number; offerNumber: string },
): string {
  const startYear = values.financialYear.split('-')[0] || '';
  return (format || DEFAULT_OFFER_LETTER_TEMPLATE.referenceFormat).replace(/\{(\w+)\}/g, (whole, token: string) => {
    switch (token) {
      case 'companyShort':
        return values.companyShort;
      case 'fy':
        return values.financialYear;
      case 'year':
        return startYear;
      case 'seq':
        return String(values.sequence);
      case 'offerNumber':
        return values.offerNumber;
      default:
        return whole;
    }
  });
}

/* ------------------------------------------------------------------------------------------------
 * Rendering
 * ---------------------------------------------------------------------------------------------- */

/** What prints for a fact the letter names but the offer does not have: a line to fill in by hand. */
export const LETTER_BLANK = '__________';

type TokenValues = Record<string, LetterRun[]>;

/**
 * Template text → runs. `**` toggles bold and `*` italic (so `***x***` is both); `{token}` takes the
 * token's runs in the current style. An unknown token is left as typed, so a misspelling shows on
 * the preview instead of vanishing.
 */
export function renderLetterText(text: string, values: TokenValues): LetterRun[] {
  const runs: LetterRun[] = [];
  let bold = false;
  let italic = false;
  let buffer = '';

  const push = (run: LetterRun) => {
    if (!run.text) return;
    const last = runs[runs.length - 1];
    if (last && !run.sup && !last.sup && Boolean(last.bold) === Boolean(run.bold) && Boolean(last.italic) === Boolean(run.italic)) {
      last.text += run.text;
    } else {
      runs.push(run);
    }
  };
  const style = (run: LetterRun): LetterRun => {
    const next: LetterRun = { text: run.text };
    if (bold || run.bold) next.bold = true;
    if (italic || run.italic) next.italic = true;
    if (run.sup) next.sup = true;
    return next;
  };
  const flush = () => {
    if (buffer) push(style({ text: buffer }));
    buffer = '';
  };

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === '*') {
      flush();
      if (text[index + 1] === '*') {
        bold = !bold;
        index += 1;
      } else {
        italic = !italic;
      }
      continue;
    }
    if (char === '{') {
      const close = text.indexOf('}', index);
      const name = close > index ? text.slice(index + 1, close) : '';
      if (/^\w+$/.test(name)) {
        flush();
        const value = values[name];
        if (value) value.forEach(run => push(style(run)));
        else push(style({ text: `{${name}}` }));
        index = close;
        continue;
      }
    }
    buffer += char;
  }
  flush();
  return runs;
}

export interface RenderedOfferLetter {
  referenceLabel: string;
  reference: LetterRun[];
  dateLabel: string;
  date: LetterRun[];
  toLabel: string;
  addressStyle: LetterAddressStyle;
  /** Name, address lines, then mobile and email when shown. */
  addressLines: string[];
  title: string;
  salutation: LetterRun[];
  opening: LetterRun[];
  clauses: LetterRun[][];
  closing: LetterRun[][];
  signOff: LetterRun[];
  signatoryName: string;
  signatoryTitle: string;
  acceptance: string[];
  page: LetterPageSetup;
}

const plain = (value: string | number | null | undefined): LetterRun[] => {
  const text = value === null || value === undefined ? '' : String(value).trim();
  return [{ text: text || LETTER_BLANK }];
};

/** The tokens' values for one offer and one edition of its letter. */
export function offerLetterTokens(facts: OfferLetterFacts, edition: OfferLetterEdition): TokenValues {
  const template = edition.template;
  const annual = Math.max(0, Math.round(Number(facts.annualCtc) || 0));
  const monthly = Math.round(annual / 12);
  const amount = template.ctcPeriod === 'annual' ? annual : monthly;
  const firstName = (facts.candidateName || '').trim().split(/\s+/)[0] || '';
  const date = (iso: string, style: LetterDateStyle) => {
    const runs = formatLetterDate(iso, style);
    return runs.length ? runs : plain('');
  };

  return {
    referenceNo: plain(edition.referenceNo),
    letterDate: date(edition.letterDate, template.letterDateStyle),
    candidateTitle: [{ text: (edition.candidateTitle || '').trim() }],
    candidateName: plain(facts.candidateName),
    firstName: plain(firstName),
    designation: plain(facts.designation),
    jobTitle: plain(facts.jobTitle || facts.designation),
    grade: plain(facts.grade),
    department: plain(facts.department),
    project: plain(facts.project),
    workLocation: plain(edition.workLocation),
    reportingTo: plain(edition.reportingTo),
    // The letter's own joining date when HR set one, else the offer's or joining's.
    joiningDate: date(edition.joiningDate || facts.joiningDate, template.joiningDateStyle),
    validUntil: date(facts.validUntil, template.letterDateStyle),
    ctcAmount: plain(amount ? indianAmount(amount) : ''),
    ctcInWords: plain(amount ? indianNumberWords(amount) : ''),
    ctcPeriod: [{ text: template.ctcPeriod === 'annual' ? 'per annum' : 'per month' }],
    monthlyCtc: plain(monthly ? indianAmount(monthly) : ''),
    monthlyCtcInWords: plain(monthly ? indianNumberWords(monthly) : ''),
    annualCtc: plain(annual ? indianAmount(annual) : ''),
    annualCtcInWords: plain(annual ? indianNumberWords(annual) : ''),
    joiningBonus: plain(facts.joiningBonus ? indianAmount(facts.joiningBonus) : ''),
    probationMonths: plain(facts.probationMonths ?? ''),
    employmentType: plain(facts.employmentType),
    companyName: plain(facts.companyName),
    companyNameUpper: plain((facts.companyName || '').toUpperCase()),
    companyShort: plain(facts.companyShort),
    offerNumber: plain(facts.offerNumber),
    employeeCode: plain(facts.employeeCode),
    offerReferenceNo: plain(facts.offerReferenceNo),
    offerLetterDate: date(facts.offerLetterDate || '', template.letterDateStyle),
    joiningNumber: plain(facts.joiningNumber),
  };
}

const paragraphs = (text: string) =>
  (text || '')
    .split(/\n\s*\n/)
    .map(part => part.trim())
    .filter(Boolean);

/** The whole letter for one offer: what the print page, the preview and the portal all draw. */
export function renderOfferLetter(facts: OfferLetterFacts, edition: OfferLetterEdition): RenderedOfferLetter {
  const template = edition.template;
  const values = offerLetterTokens(facts, edition);
  const nameLine = [edition.candidateTitle, facts.candidateName].map(part => (part || '').trim()).filter(Boolean).join(' ');
  const addressLines = [
    nameLine,
    ...(edition.candidateAddress || '')
      .split(/\r?\n/)
      .map(line => line.trim())
      .filter(Boolean),
    ...(template.showMobile && facts.candidateMobile ? [`${template.mobileLabel} ${facts.candidateMobile}`.trim()] : []),
    ...(template.showEmail && facts.candidateEmail ? [`${template.emailLabel} ${facts.candidateEmail}`.trim()] : []),
  ].filter(Boolean);

  return {
    referenceLabel: template.referenceLabel,
    reference: values.referenceNo,
    dateLabel: template.dateLabel,
    date: values.letterDate,
    toLabel: template.toLabel,
    addressStyle: template.addressStyle,
    addressLines,
    title: template.title,
    salutation: renderLetterText(template.salutation, values),
    opening: renderLetterText(template.opening, values),
    clauses: template.clauses.filter(entry => entry.enabled && entry.text.trim()).map(entry => renderLetterText(entry.text.trim(), values)),
    closing: paragraphs(template.closing).map(part => renderLetterText(part, values)),
    signOff: renderLetterText(template.signOff, values),
    signatoryName: template.signatoryName.trim(),
    signatoryTitle: template.signatoryTitle.trim(),
    acceptance: (template.acceptance || '')
      .split(/\r?\n/)
      .map(line => line.trim())
      .filter(Boolean),
    page: sanitizeLetterPage(template.page),
  };
}

/** Plain text of some runs — for search, titles and tests. */
export const letterRunsText = (runs: LetterRun[]) => runs.map(run => run.text).join('');
