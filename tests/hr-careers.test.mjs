import test from 'node:test';
import assert from 'node:assert/strict';
import {
  JOB_CHANNEL_SOURCES,
  addDaysIso,
  buildJobFeedXml,
  buildJobPostingJsonLd,
  careersVacancyOf,
  careersVacancyUrl,
  cdata,
  channelFromSrc,
  cleanChannels,
  cleanReferralMark,
  closesOnProblem,
  defaultClosesOn,
  feedLocation,
  feedSalary,
  formatExperienceRange,
  indiaDate,
  isPostingOpen,
  isPostingSlug,
  jsonLdScript,
  linkedInShareUrl,
  makePostingSlug,
  normaliseMobile,
  parseCtcRangeText,
  postingCounts,
  postingLinks,
  postingState,
  postingText,
  splitLocation,
  validateApplicant,
  vacancyDescriptionHtml,
} from '../src/lib/hr-careers.ts';

const posting = {
  slug: 'site-engineer-civil-bhubaneswar-abc123',
  status: 'LIVE',
  channels: ['careers', 'linkedin', 'naukri', 'indeed', 'referral'],
  publishedAt: '2026-12-20T05:00:00.000Z',
  publishedBy: 'u1',
  publishedByName: 'HR',
  closesOn: '2027-01-19',
  showCtcRange: true,
};

const jd = {
  id: 'AbC123xyzQwerty',
  title: 'Site Engineer (Civil)',
  designation: 'Site Engineer',
  location: 'Bhubaneswar, Odisha',
  employmentType: 'Permanent',
  qualification: 'B.Tech Civil',
  summary: 'Lead civil works at 400 kV substation sites.',
  responsibilities: ['Supervise foundations', 'Check bar bending schedules', 'Supervise foundations'],
  technicalSkills: ['AutoCAD', 'Quantity survey'],
  preferredSkills: ['Primavera'],
  certifications: ['Safety'],
  ctcRangeText: '₹6–8 LPA',
  requirementId: 'req1',
};

const requirement = {
  id: 'req1',
  designation: 'Site Engineer',
  departmentName: 'Civil',
  minExperienceYears: 3,
  maxExperienceYears: 6,
  requestedQuantity: 3,
  joinedCount: 1,
  offerAcceptedCount: 0,
};

const vacancy = careersVacancyOf({ jobDescription: jd, requirement, posting });

test('slugs are lowercase, hyphenated, carry the place and a short id, and pass the slug check', () => {
  const slug = makePostingSlug({ designation: 'Sr. Engineer – Électrical & Testing', location: 'Bhubaneswar, Odisha', id: 'AbC123xyz' });
  assert.equal(slug, 'sr-engineer-electrical-testing-bhubaneswar-odisha-abc123');
  assert.ok(isPostingSlug(slug));
  // The place is not repeated when the designation already says it.
  assert.equal(makePostingSlug({ designation: 'Odisha Site Lead', location: 'Odisha', id: 'Z9' }), 'odisha-site-lead-z9');
  assert.equal(makePostingSlug({ designation: '', title: null, location: null, id: '' }), 'vacancy-job');
  assert.equal(makePostingSlug({ designation: 'Engineer', id: 'abcdefghij', idLength: 8 }), 'engineer-abcdefgh');
  assert.ok(!isPostingSlug('../etc'));
  assert.ok(!isPostingSlug('Has-Capitals'));
});

test('src maps to a channel and the channel to its source; unknown is the careers website', () => {
  assert.equal(channelFromSrc('LinkedIn'), 'linkedin');
  assert.equal(channelFromSrc(' naukri '), 'naukri');
  assert.equal(channelFromSrc('referral'), 'referral');
  assert.equal(channelFromSrc('somewhere'), 'careers');
  assert.equal(channelFromSrc(undefined), 'careers');
  assert.equal(JOB_CHANNEL_SOURCES[channelFromSrc('indeed')], 'Indeed');
  assert.equal(JOB_CHANNEL_SOURCES[channelFromSrc('')], 'Career Portal');
  assert.deepEqual(cleanChannels(['indeed', 'x', 'careers', 'indeed']), ['careers', 'indeed']);
});

test('tracked links: no src for the careers site, src per channel, ref for a referral', () => {
  const base = 'https://seltech.store/';
  assert.equal(careersVacancyUrl(base, 'a-b'), 'https://seltech.store/careers/a-b');
  assert.equal(careersVacancyUrl(base, 'a-b', 'careers'), 'https://seltech.store/careers/a-b');
  assert.equal(careersVacancyUrl(base, 'a-b', 'linkedin'), 'https://seltech.store/careers/a-b?src=linkedin');
  assert.equal(careersVacancyUrl(base, 'a-b', 'referral', 'U 1'), 'https://seltech.store/careers/a-b?src=referral&ref=U+1');
  const links = postingLinks(base, 'a-b', ['indeed', 'careers']);
  assert.deepEqual(links.map(link => link.channel), ['careers', 'indeed']);
  assert.equal(
    linkedInShareUrl('https://seltech.store/careers/a-b?src=linkedin'),
    'https://www.linkedin.com/sharing/share-offsite/?url=https%3A%2F%2Fseltech.store%2Fcareers%2Fa-b%3Fsrc%3Dlinkedin',
  );
});

test('a posting is open while LIVE and its closing date (India time) has not passed', () => {
  // 18:40 UTC on 19 Jan is already 20 Jan in India.
  const lateUtc = new Date('2027-01-19T18:40:00Z');
  assert.equal(indiaDate(lateUtc), '2027-01-20');
  assert.equal(isPostingOpen(posting, new Date('2027-01-19T10:00:00Z')), true);
  assert.equal(isPostingOpen(posting, lateUtc), false);
  assert.equal(postingState(posting, lateUtc), 'expired');
  assert.equal(postingState({ ...posting, closesOn: null }, lateUtc), 'live');
  assert.equal(postingState({ ...posting, status: 'CLOSED' }), 'closed');
  assert.equal(postingState(null), 'none');
});

test('closing dates: defaults from the setting, blank stays open, the past is refused', () => {
  const now = new Date('2026-12-24T06:00:00Z');
  assert.equal(defaultClosesOn(30, now), '2027-01-23');
  assert.equal(defaultClosesOn(0, now), null);
  assert.equal(addDaysIso('2027-02-27', 2), '2027-03-01');
  assert.equal(closesOnProblem('', now), null);
  assert.equal(closesOnProblem(null, now), null);
  assert.equal(closesOnProblem('2026-12-24', now), null);
  assert.match(closesOnProblem('2026-12-23', now), /passed/);
  assert.match(closesOnProblem('2026-02-30', now), /date/);
});

test('the vacancy takes the JD first, the requirement for the rest, and hides the CTC unless shown', () => {
  assert.equal(vacancy.title, 'Site Engineer (Civil)');
  assert.equal(vacancy.department, 'Civil');
  assert.equal(vacancy.experience, '3–6 years');
  assert.equal(vacancy.openings, 2);
  assert.deepEqual(vacancy.responsibilities, ['Supervise foundations', 'Check bar bending schedules']);
  assert.equal(vacancy.ctcRangeText, '₹6–8 LPA');
  const hidden = careersVacancyOf({ jobDescription: jd, requirement, posting: { ...posting, showCtcRange: false } });
  assert.equal(hidden.ctcRangeText, null);
  assert.equal(formatExperienceRange(0, null), 'Open to freshers');
  assert.equal(formatExperienceRange(0, 2), 'Up to 2 years');
  assert.equal(formatExperienceRange(5, null), '5+ years');
  assert.equal(formatExperienceRange(null, null), null);
  assert.deepEqual(splitLocation('Bhubaneswar, Odisha'), { city: 'Bhubaneswar', state: 'Odisha' });
  assert.deepEqual(splitLocation('Angul'), { city: 'Angul', state: null });
});

test('posting texts carry the essentials and the apply link, shaped per portal', () => {
  const url = 'https://seltech.store/careers/x?src=naukri';
  const naukri = postingText('naukri', vacancy, { applyUrl: url, companyName: 'Siddhartha Engineering Limited' });
  assert.match(naukri, /^Job title: Site Engineer \(Civil\)/);
  assert.match(naukri, /Work experience: 3–6 years/);
  assert.match(naukri, /Key skills: AutoCAD, Quantity survey, Primavera/);
  assert.match(naukri, /Education: B\.Tech Civil/);
  assert.match(naukri, /Annual CTC: ₹6–8 LPA/);
  assert.ok(naukri.includes(url));
  const linkedin = postingText('linkedin', vacancy, { applyUrl: url, companyName: 'SEL' });
  assert.match(linkedin, /^We're hiring: Site Engineer \(Civil\) — Bhubaneswar, Odisha/);
  assert.match(linkedin, /#hiring #careers #SiteEngineer/);
  assert.match(linkedin, /• Supervise foundations/);
  const indeed = postingText('indeed', vacancy, { applyUrl: url, companyName: 'SEL' });
  assert.match(indeed, /How to apply\nApply online: /);
  const referral = postingText('referral', vacancy, { applyUrl: url, companyName: 'SEL' });
  assert.ok(referral.split('\n').length <= 3);
  // No text ever has a blank-only line run or an "undefined".
  for (const text of [naukri, linkedin, indeed, referral]) {
    assert.ok(!/undefined|null/.test(text));
    assert.ok(!/\n{3,}/.test(text));
  }
});

test('HTML and XML are escaped; CDATA cannot be closed from inside', () => {
  const nasty = careersVacancyOf({
    jobDescription: { ...jd, title: 'Engineer <script>alert(1)</script> & "Co"', summary: 'a ]]> b\u0001c', responsibilities: ['<b>x</b>'] },
    requirement,
    posting,
  });
  const html = vacancyDescriptionHtml(nasty);
  assert.ok(!html.includes('<b>x</b>'));
  assert.ok(html.includes('&lt;b&gt;x&lt;/b&gt;'));
  assert.equal(cdata('a]]>b'), '<![CDATA[a]]]]><![CDATA[>b]]>');
  const xml = buildJobFeedXml({
    publisher: 'S & E <Ltd>',
    publisherUrl: 'https://seltech.store/careers',
    items: [{ vacancy: nasty, url: 'https://seltech.store/careers/x?src=indeed&y=1' }],
    now: new Date('2026-12-24T00:00:00Z'),
  });
  assert.match(xml, /^<\?xml version="1.0" encoding="utf-8"\?>\n<source>\n/);
  assert.ok(xml.includes('<publisher>S &amp; E &lt;Ltd&gt;</publisher>'));
  assert.ok(xml.includes('<country><![CDATA[IN]]></country>'));
  assert.ok(xml.includes('<city><![CDATA[Bhubaneswar]]></city>'));
  assert.ok(xml.includes('<jobtype><![CDATA[fulltime]]></jobtype>'));
  assert.ok(!xml.includes('\u0001'));
  // Every CDATA section that opens closes, and nothing but the split marker ends one early.
  assert.equal((xml.match(/<!\[CDATA\[/g) || []).length, (xml.match(/\]\]>/g) || []).length);
  assert.ok(xml.trimEnd().endsWith('</source>'));
});

test('job feed: every element Indeed requires, in its formats, on every job', () => {
  const feed = (over = {}, input = {}) =>
    buildJobFeedXml({
      publisher: 'SEL',
      publisherUrl: 'https://seltech.store/careers',
      indeedAccountEmail: 'hr@example.com',
      items: [{ vacancy: { ...vacancy, ...over }, url: 'https://seltech.store/careers/x?src=indeed' }],
      now: new Date('2026-12-24T10:00:00.500Z'),
      ...input,
    });
  const valueOf = (xml, name) => new RegExp(`<${name}>(?:<!\\[CDATA\\[(.*?)\\]\\]>)?</${name}>`, 's').exec(xml);
  const read = (xml, name) => {
    const match = valueOf(xml, name);
    assert.ok(match, `<${name}> is missing`);
    return match[1] ?? '';
  };

  const xml = feed();
  assert.equal(read(xml, 'date'), '2026-12-20T05:00:00Z');
  assert.equal(read(xml, 'expirationdate'), '2027-01-19');
  assert.equal(read(xml, 'referencenumber'), posting.slug);
  assert.equal(read(xml, 'requisitionid'), 'req1');
  assert.equal(read(xml, 'url'), 'https://seltech.store/careers/x?src=indeed&source=Indeed');
  assert.equal(read(xml, 'email'), 'hr@example.com');
  assert.equal(read(xml, 'salary'), '₹600000 - ₹800000 per year');
  assert.equal(read(xml, 'state'), 'Odisha');
  assert.ok(!read(xml, 'description').includes('CTC:'));

  // Nothing to say is an empty element, never a missing one.
  const names = (text) => [...text.matchAll(/^ {4}<(\w+)>/gm)].map((match) => match[1]);
  const bare = feed(
    { location: null, ctcRangeText: null, qualification: null, employmentType: null, department: null, experience: null, closesOn: null },
    { indeedAccountEmail: '' },
  );
  assert.deepEqual(names(bare), names(xml));
  for (const name of ['email', 'salary', 'city', 'state', 'education', 'jobtype', 'category', 'experience', 'expirationdate']) assert.equal(read(bare, name), '');

  // Pay with no form in the feed goes in the description, in the company's words.
  const upTo = feed({ ctcRangeText: 'Up to 12 LPA' });
  assert.equal(read(upTo, 'salary'), '');
  assert.ok(read(upTo, 'description').startsWith('<p>CTC: Up to 12 LPA</p>'));

  // An unreadable or future date is now: Indeed hides jobs dated ahead.
  assert.equal(read(feed({ publishedAt: 'soon' }), 'date'), '2026-12-24T10:00:00Z');
  assert.equal(read(feed({ publishedAt: '2027-03-01T00:00:00Z' }), 'date'), '2026-12-24T10:00:00Z');
});

test('feed pay: one figure or a range in rupees; anything else is left to the description', () => {
  assert.equal(feedSalary('₹4L – ₹6L a year'), '₹400000 - ₹600000 per year');
  assert.equal(feedSalary('₹45,000 per month'), '₹45000 per month');
  assert.equal(feedSalary('6 LPA'), '₹600000 per year');
  for (const text of ['Up to 12 LPA', '6 LPA onwards', '6+ LPA', 'From ₹6 LPA', '₹1,200 per day', 'As per industry standards', '', null]) {
    assert.equal(feedSalary(text), null, String(text));
  }
});

test('feed location: city and state from a freely typed place', () => {
  const company = { city: 'Bhubaneswar', state: 'Odisha' };
  const place = (text) => {
    const { city, state, postalcode } = feedLocation(text, company);
    return [city, state, postalcode].join('|');
  };
  assert.equal(place('Bhubaneswar, Odisha'), 'Bhubaneswar|Odisha|');
  assert.equal(place('Bhubaneswar, Odisha, India'), 'Bhubaneswar|Odisha|');
  assert.equal(place('Site office, Angul, Orissa - 759122'), 'Angul|Odisha|759122');
  assert.equal(place('Bhubaneswar / Cuttack, Odisha'), 'Bhubaneswar|Odisha|');
  assert.equal(place('Ranchi (Jharkhand)'), 'Ranchi|Jharkhand|');
  assert.equal(place('Kolkata - WB'), 'Kolkata|West Bengal|');
  assert.equal(place('Srinagar, Jammu & Kashmir'), 'Srinagar|Jammu & Kashmir|');
  assert.equal(place('Odisha'), '|Odisha|');
  assert.equal(place('Pan India'), '||');
  assert.equal(place('New Delhi'), 'New Delhi|Delhi|');
  assert.equal(place('bhubaneswar'), 'bhubaneswar|Odisha|');
  assert.equal(place('Raipur'), 'Raipur||');
  assert.equal(place(null), '||');
});

test('JSON-LD: required fields, employment type, India address, salary only when shown, script-safe', () => {
  const data = buildJobPostingJsonLd(vacancy, {
    url: 'https://seltech.store/careers/x',
    company: { name: 'Siddhartha Engineering Limited', website: 'https://sel.in', logoUrl: 'https://cdn/logo.png', city: 'Bhubaneswar', state: 'Odisha', pincode: '751001' },
  });
  assert.equal(data['@type'], 'JobPosting');
  assert.equal(data.employmentType, 'FULL_TIME');
  assert.equal(data.datePosted, '2026-12-20');
  assert.equal(data.validThrough, '2027-01-19T23:59:59+05:30');
  assert.equal(data.jobLocation.address.addressCountry, 'IN');
  assert.equal(data.jobLocation.address.addressLocality, 'Bhubaneswar');
  assert.equal(data.jobLocation.address.postalCode, '751001');
  assert.deepEqual(data.baseSalary.value, { '@type': 'QuantitativeValue', unitText: 'YEAR', minValue: 600000, maxValue: 800000 });
  assert.equal(data.hiringOrganization.logo, 'https://cdn/logo.png');
  assert.equal(data.experienceRequirements.monthsOfExperience, 36);
  const noSalary = buildJobPostingJsonLd(careersVacancyOf({ jobDescription: jd, requirement, posting: { ...posting, showCtcRange: false } }), {
    url: 'u',
    company: { name: 'SEL' },
  });
  assert.equal(noSalary.baseSalary, undefined);
  const script = jsonLdScript({ title: '</script><script>alert(1)</script>' });
  assert.ok(!script.includes('</script>'));
  assert.deepEqual(JSON.parse(script), { title: '</script><script>alert(1)</script>' });
});

test('CTC text is read in lakhs, rupees, months, or not at all', () => {
  assert.deepEqual(parseCtcRangeText('₹6–8 LPA'), { min: 600000, max: 800000, unit: 'YEAR' });
  assert.deepEqual(parseCtcRangeText('6 to 8 lakh per annum'), { min: 600000, max: 800000, unit: 'YEAR' });
  assert.deepEqual(parseCtcRangeText('₹4,50,000 – ₹6,00,000'), { min: 450000, max: 600000, unit: 'YEAR' });
  assert.deepEqual(parseCtcRangeText('Up to 12 LPA'), { min: null, max: 1200000, unit: 'YEAR' });
  assert.deepEqual(parseCtcRangeText('₹45,000 per month'), { min: 45000, max: null, unit: 'MONTH' });
  assert.deepEqual(parseCtcRangeText('₹4L – ₹6L a year'), { min: 400000, max: 600000, unit: 'YEAR' });
  assert.deepEqual(parseCtcRangeText('₹45K a month'), { min: 45000, max: null, unit: 'MONTH' });
  assert.equal(parseCtcRangeText('6-8'), null);
  assert.equal(parseCtcRangeText('₹1,200 per day'), null);
  assert.equal(parseCtcRangeText('₹1,500/day'), null);
  assert.equal(parseCtcRangeText('As per industry standards'), null);
  assert.equal(parseCtcRangeText(''), null);
});

test('application counts: every channel present, the total never below the sum', () => {
  const counts = postingCounts({ applicationCount: 2, applicationsByChannel: { linkedin: 2, naukri: 1 } });
  assert.equal(counts.total, 3);
  assert.equal(counts.byChannel.careers, 0);
  assert.equal(counts.byChannel.linkedin, 2);
  assert.equal(postingCounts(null).total, 0);
});

test('mobiles: Indian numbers to 10 digits, other countries with +, junk refused', () => {
  assert.equal(normaliseMobile('+91 98765-43210'), '9876543210');
  assert.equal(normaliseMobile('09876543210'), '9876543210');
  assert.equal(normaliseMobile('919876543210'), '9876543210');
  assert.equal(normaliseMobile('9876543210'), '9876543210');
  assert.equal(normaliseMobile('+971 50 123 4567'), '+971501234567');
  assert.equal(normaliseMobile('12345'), null);
  assert.equal(normaliseMobile('5876543210'), null);
  assert.equal(normaliseMobile(''), null);
});

test('the applicant is cleaned and every wrong field explained', () => {
  const good = validateApplicant(
    {
      name: '  Ravi   Kumar ',
      email: 'Ravi@Example.COM',
      mobile: '+91 98765 43210',
      currentLocation: 'Angul',
      totalExperienceYears: '4.25',
      noticePeriodDays: '30',
      currentCompany: 'ABC Infra',
      consent: 'on',
    },
    { consentRequired: true },
  );
  assert.deepEqual(good.errors, {});
  assert.deepEqual(good.applicant, {
    name: 'Ravi Kumar',
    email: 'ravi@example.com',
    mobile: '9876543210',
    currentLocation: 'Angul',
    totalExperienceYears: 4.3,
    currentCompany: 'ABC Infra',
    currentDesignation: '',
    noticePeriodDays: 30,
    consent: true,
  });

  const fresher = validateApplicant({ name: "D'Souza", email: 'a@b.in', mobile: '9876543210', currentLocation: 'Pune', totalExperienceYears: '0' }, { consentRequired: false });
  assert.equal(fresher.applicant.totalExperienceYears, 0);
  assert.equal(fresher.applicant.noticePeriodDays, null);

  const bad = validateApplicant(
    { name: 'x1', email: 'nope', mobile: '123', currentLocation: '', totalExperienceYears: '70', noticePeriodDays: '2.5' },
    { consentRequired: true },
  );
  assert.equal(bad.applicant, null);
  assert.deepEqual(Object.keys(bad.errors).sort(), ['consent', 'currentLocation', 'email', 'mobile', 'name', 'noticePeriodDays', 'totalExperienceYears']);
  assert.match(validateApplicant({}, { consentRequired: false }).errors.totalExperienceYears, /fresher/);
});

test('a referral mark is a plain id or code', () => {
  assert.equal(cleanReferralMark(' E1023 '), 'E1023');
  assert.equal(cleanReferralMark('abc_DEF-123'), 'abc_DEF-123');
  assert.equal(cleanReferralMark('a/b'), null);
  assert.equal(cleanReferralMark('x'), null);
  assert.equal(cleanReferralMark(undefined), null);
});

test('publishing, changing, closing and reopening keep the address and the counts', async () => {
  const { nextPosting, pickVacancyPosting } = await import('../src/lib/hr-careers.ts');
  const actor = { userId: 'u9', userName: 'Asha' };
  const defaults = { channels: ['careers', 'linkedin'], closesOn: '2027-01-23', showCtcRange: false };
  const nowIso = '2026-12-24T06:00:00.000Z';

  const first = nextPosting({ action: 'publish', current: null, slug: 'new-slug', actor, change: {}, defaults, nowIso });
  assert.equal(first.posting.slug, 'new-slug');
  assert.deepEqual(first.posting.channels, ['careers', 'linkedin']);
  assert.equal(first.posting.closesOn, '2027-01-23');
  assert.equal(first.posting.applicationCount, 0);
  assert.ok(!Object.values(first.posting).includes(undefined));

  const again = nextPosting({ action: 'publish', current: first.posting, slug: 'x', actor, change: {}, defaults, nowIso });
  assert.equal(again.status, 409);

  // A new version carries the earlier version's address and counts.
  const inherited = { ...posting, applicationCount: 4, applicationsByChannel: { linkedin: 4 } };
  const v2 = nextPosting({ action: 'publish', current: null, inherited, slug: 'other', actor, change: { channels: ['indeed', 'careers'], closesOn: '' }, defaults, nowIso });
  assert.equal(v2.posting.slug, posting.slug);
  assert.equal(v2.posting.applicationCount, 4);
  assert.deepEqual(v2.posting.channels, ['careers', 'indeed']);
  assert.equal(v2.posting.closesOn, null);

  const changed = nextPosting({ action: 'update', current: v2.posting, slug: 'x', actor, change: { showCtcRange: true, ctcRangeText: ' ₹6–8 LPA ' }, defaults, nowIso });
  assert.equal(changed.posting.showCtcRange, true);
  assert.equal(changed.posting.ctcRangeText, '₹6–8 LPA');
  assert.equal(changed.posting.publishedAt, v2.posting.publishedAt);

  const closed = nextPosting({ action: 'close', current: changed.posting, slug: 'x', actor, change: {}, defaults, nowIso });
  assert.equal(closed.posting.status, 'CLOSED');
  assert.equal(closed.posting.closedByName, 'Asha');
  assert.equal(nextPosting({ action: 'close', current: closed.posting, slug: 'x', actor, change: {}, defaults, nowIso }).status, 409);
  assert.equal(nextPosting({ action: 'update', current: closed.posting, slug: 'x', actor, change: {}, defaults, nowIso }).status, 409);

  const reopened = nextPosting({ action: 'reopen', current: closed.posting, slug: 'x', actor, change: {}, defaults, nowIso: '2027-02-01T00:00:00.000Z' });
  assert.equal(reopened.posting.status, 'LIVE');
  assert.equal(reopened.posting.closedAt, null);
  assert.equal(reopened.posting.closesOn, '2027-01-23');
  assert.equal(reopened.posting.publishedAt, '2027-02-01T00:00:00.000Z');
  assert.equal(reopened.posting.applicationCount, 4);
  assert.equal(nextPosting({ action: 'reopen', current: null, slug: 'x', actor, change: {}, defaults, nowIso }).status, 404);

  // The CTC text on the posting is what the vacancy shows, only while shown.
  const shown = careersVacancyOf({ jobDescription: { ...jd, ctcRangeText: undefined }, requirement, posting: changed.posting });
  assert.equal(shown.ctcRangeText, '₹6–8 LPA');

  const rows = [
    { id: 'a', posting: { ...posting, status: 'CLOSED', publishedAt: '2027-01-01T00:00:00Z' } },
    { id: 'b', posting: { ...posting, status: 'LIVE', publishedAt: '2026-01-01T00:00:00Z' } },
    { id: 'c', posting: null },
  ];
  assert.equal(pickVacancyPosting(rows).id, 'b');
  assert.equal(pickVacancyPosting([rows[0], rows[2]]).id, 'a');
  assert.equal(pickVacancyPosting([rows[2]]), null);
});
