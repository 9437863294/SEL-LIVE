import test from 'node:test';
import assert from 'node:assert/strict';
import {
  RESUME_SCAN_FIELDS,
  RESUME_SCAN_SCHEMA,
  fillFormFromScan,
  resumeScanFound,
  resumeScanInstruction,
  sanitizeResumeScan,
  wordXmlToText,
} from '../src/lib/hr-resume-scan.ts';

test('the schema asks for every field, with no room for extra keys', () => {
  assert.deepEqual(RESUME_SCAN_SCHEMA.required, [...RESUME_SCAN_FIELDS]);
  assert.equal(RESUME_SCAN_SCHEMA.additionalProperties, false);
  assert.equal(RESUME_SCAN_SCHEMA.properties.skills.type, 'array');
  assert.equal(RESUME_SCAN_SCHEMA.properties.mobile.type, 'string');
});

test('an answer is cleaned: Indian mobiles to 10 digits, figures as plain numbers, junk dropped', () => {
  const scan = sanitizeResumeScan({
    name: '  Asha   Rao ',
    mobile: '+91 98765-43210',
    email: 'Asha.Rao@Example.COM',
    dateOfBirth: '1994-02-30x',
    address: 'Plot 4,\n Nayapalli, Bhubaneswar',
    currentCompany: 'L&T',
    totalExperienceYears: '6.25',
    currentCtc: '6,00,000',
    expectedCtc: 'negotiable',
    noticePeriodDays: '60',
    skills: ['AutoCAD', ' AutoCAD ', 'STAAD Pro', '', 7],
    injected: 'ignore me',
  });
  assert.equal(scan.name, 'Asha Rao');
  assert.equal(scan.mobile, '9876543210');
  assert.equal(scan.email, 'asha.rao@example.com');
  assert.equal(scan.dateOfBirth, '');
  assert.equal(scan.address, 'Plot 4, Nayapalli, Bhubaneswar');
  assert.equal(scan.totalExperienceYears, '6.3');
  assert.equal(scan.currentCtc, '600000');
  assert.equal(scan.expectedCtc, '');
  assert.equal(scan.noticePeriodDays, '60');
  assert.deepEqual(scan.skills, ['AutoCAD', 'STAAD Pro']);
  assert.ok(!('injected' in scan));
});

test('nonsense in, empty form fields out', () => {
  const scan = sanitizeResumeScan('not an object');
  assert.equal(resumeScanFound(scan), 0);
  assert.equal(sanitizeResumeScan({ email: 'not an email', mobile: '12', noticePeriodDays: '-3', totalExperienceYears: '400' }).email, '');
  assert.equal(sanitizeResumeScan({ mobile: '12' }).mobile, '');
  assert.equal(sanitizeResumeScan({ noticePeriodDays: '-3' }).noticePeriodDays, '');
  assert.equal(sanitizeResumeScan({ dateOfBirth: '1994-02-14' }).dateOfBirth, '1994-02-14');
});

test('filling: only empty fields, only fields on the form; what HR typed stays', () => {
  const form = { name: 'Asha', mobile: '', email: '', dateOfBirth: '', address: '', currentCompany: '', currentDesignation: '', currentLocation: '', noticePeriodDays: '', totalExperienceYears: '', currentCtc: '', expectedCtc: '', qualification: '', specialization: '', skills: '', source: 'Direct Application' };
  const scan = sanitizeResumeScan({ name: 'Asha Rao', mobile: '9876543210', email: 'a@b.in', currentCtc: '600000', skills: ['AutoCAD', 'Revit'] });
  const { form: next, filled, kept } = fillFormFromScan(form, scan, key => key !== 'currentCtc');
  assert.equal(next.name, 'Asha');
  assert.deepEqual(kept, ['name']);
  assert.deepEqual(filled, ['mobile', 'email', 'skills']);
  assert.equal(next.skills, 'AutoCAD, Revit');
  assert.equal(next.currentCtc, '');
  assert.equal(next.source, 'Direct Application');
});

test('the instruction carries the day and the company names, de-duplicated', () => {
  const text = resumeScanInstruction({ today: '2026-12-23', designations: ['Site Engineer', 'Site Engineer ', ''], qualifications: [] });
  assert.match(text, /Today is 2026-12-23\./);
  assert.match(text, /designations: Site Engineer$/m);
  assert.doesNotMatch(text, /qualifications/);
});

test('Word text: one line per paragraph, breaks and entities kept', () => {
  const xml =
    '<w:document><w:body><w:p><w:r><w:t>Asha Rao</w:t></w:r></w:p>' +
    '<w:p><w:r><w:t xml:space="preserve">Mobile:</w:t></w:r><w:r><w:tab/><w:t>98765 43210</w:t></w:r></w:p>' +
    '<w:p><w:r><w:t>L&amp;T &#8211; Site Engineer</w:t><w:br/><w:t>2019 &lt;to&gt; present</w:t></w:r></w:p>' +
    '<w:p></w:p></w:body></w:document>';
  assert.equal(wordXmlToText(xml), 'Asha Rao\nMobile: 98765 43210\nL&T – Site Engineer\n2019 <to> present');
});
