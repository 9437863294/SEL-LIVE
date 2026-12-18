/**
 * The candidate document portal (src/lib/hr-document-portal.ts and hr-document-portal-server.ts):
 * levels, file counts, settings, file checks, the link's state, the status a document takes as files
 * come and go, the checklist seeding plan, what the candidate's page receives, the email, and the
 * seeding itself against the in-memory Firestore.
 *
 * Needs the server-module hooks (the server half imports `@/…` modules and Firebase Admin):
 * `node --experimental-strip-types --import ./tests/helpers/server-module-hooks.mjs --test …`.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { FakeFirestore } from './helpers/fake-firestore.mjs';
import {
  DEFAULT_DOCUMENT_PORTAL_SETTINGS,
  checklistEntryOf,
  documentAcceptAttribute,
  documentBytesMatch,
  documentContentType,
  documentFileLimits,
  documentFileProblem,
  documentFileProgress,
  documentLevelOf,
  documentPortalSettingsOf,
  documentPortalState,
  documentPortalUrl,
  fillDocumentTokens,
  sanitizeDocumentPortalSettings,
  sortDocuments,
  suggestedFileLimits,
} from '../src/lib/hr-document-portal.ts';
import {
  buildDocumentPortalView,
  buildDocumentRequestEmail,
  candidateMayEdit,
  cleanDocumentType,
  cleanDueDate,
  documentPortalItemView,
  documentStatusAfterFiles,
  logPortalActivity,
  newDocumentPortal,
  planChecklistSeed,
  portalExpiry,
  safeDocumentFileName,
  seedCandidateChecklist,
} from '../src/lib/hr-document-portal-server.ts';

const settings = DEFAULT_DOCUMENT_PORTAL_SETTINGS;

/* ── levels and file counts ───────────────────────────────────────────────────────────────────── */

test('a row reads its level, falling back to mandatory for rows saved before levels', () => {
  assert.equal(documentLevelOf({ level: 'priority' }), 'priority');
  assert.equal(documentLevelOf({ mandatory: false }), 'optional');
  assert.equal(documentLevelOf({ mandatory: true }), 'mandatory');
  assert.equal(documentLevelOf({}), 'mandatory');
  assert.equal(documentLevelOf({ level: 'urgent', mandatory: false }), 'optional');
});

test('rows sort priority first, then HR order, then name', () => {
  const rows = sortDocuments([
    { documentType: 'PAN', level: 'mandatory' },
    { documentType: 'Photo', level: 'optional' },
    { documentType: 'Aadhaar', level: 'priority', order: 2 },
    { documentType: 'Bank', level: 'priority', order: 1 },
  ]);
  assert.deepEqual(rows.map(row => row.documentType), ['Bank', 'Aadhaar', 'PAN', 'Photo']);
});

test('file limits are at least one, never inverted, and capped', () => {
  assert.deepEqual(documentFileLimits({}), { min: 1, max: 1 });
  assert.deepEqual(documentFileLimits({ minFiles: 3, maxFiles: 6 }), { min: 3, max: 6 });
  assert.deepEqual(documentFileLimits({ minFiles: 4, maxFiles: 2 }), { min: 4, max: 4 });
  assert.deepEqual(documentFileLimits({ minFiles: 0, maxFiles: 0 }), { min: 1, max: 1 });
  assert.deepEqual(documentFileLimits({ minFiles: 500, maxFiles: 900 }), { min: 24, max: 24 });
  assert.equal(documentFileProgress({ minFiles: 3, maxFiles: 6, files: [1] }), '1 of 3 files');
  assert.equal(documentFileProgress({ minFiles: 3, maxFiles: 6, files: [1, 2, 3, 4] }), '4 files');
  assert.equal(documentFileProgress({}), null);
});

test('salary slips ask for three months; other names get sensible counts', () => {
  assert.deepEqual(suggestedFileLimits('Previous Salary Slips'), { minFiles: 3, maxFiles: 6 });
  assert.deepEqual(suggestedFileLimits('Payslip'), { minFiles: 3, maxFiles: 6 });
  assert.deepEqual(suggestedFileLimits('Aadhaar'), { minFiles: 1, maxFiles: 2 });
  assert.deepEqual(suggestedFileLimits('Something else'), { minFiles: 1, maxFiles: 3 });
});

test('a checklist entry is filled in: level from mandatory, counts suggested by name', () => {
  assert.deepEqual(checklistEntryOf({ documentType: 'Previous Salary Slips', mandatory: true }), {
    documentType: 'Previous Salary Slips',
    mandatory: true,
    appliesTo: [],
    level: 'mandatory',
    note: '',
    minFiles: 3,
    maxFiles: 6,
  });
  const optional = checklistEntryOf({ documentType: 'UAN', mandatory: false, minFiles: 2, maxFiles: 1, appliesTo: ['Contract'] });
  assert.equal(optional.level, 'optional');
  assert.equal(optional.mandatory, false);
  assert.deepEqual([optional.minFiles, optional.maxFiles], [2, 2]);
  assert.deepEqual(optional.appliesTo, ['Contract']);
  assert.equal(checklistEntryOf({ documentType: 'PAN', mandatory: false, level: 'priority' }).mandatory, true);
});

/* ── settings ─────────────────────────────────────────────────────────────────────────────────── */

test('portal settings are checked value by value and fall back to the defaults', () => {
  assert.deepEqual(sanitizeDocumentPortalSettings(null), settings);
  const saved = sanitizeDocumentPortalSettings({
    linkValidDays: 900,
    maxFileMb: 0,
    maxCandidateAdditions: -4,
    allowedKinds: ['pdf', 'exe', 'pdf'],
    enabled: 'yes',
    email: { cc: ['hr@example.com', 'not an address', 7], subject: 'Docs' },
  });
  assert.equal(saved.linkValidDays, 365);
  assert.equal(saved.maxFileMb, 1);
  assert.equal(saved.maxCandidateAdditions, 0);
  assert.deepEqual(saved.allowedKinds, ['pdf']);
  assert.equal(saved.enabled, true);
  assert.deepEqual(saved.email.cc, ['hr@example.com']);
  assert.equal(saved.email.subject, 'Docs');
  assert.equal(saved.email.buttonLabel, settings.email.buttonLabel);
  assert.deepEqual(sanitizeDocumentPortalSettings({ allowedKinds: [] }).allowedKinds, settings.allowedKinds);
  assert.equal(documentPortalSettingsOf({ documents: { portal: { linkValidDays: 7 } } }).linkValidDays, 7);
  assert.equal(documentPortalSettingsOf(undefined).linkValidDays, settings.linkValidDays);
});

test('tokens fill in and unknown ones stay as typed', () => {
  assert.equal(fillDocumentTokens('Dear {firstName}, {unknown} by {expiresOn}', { firstName: 'Asha', expiresOn: '1 Jan' }), 'Dear Asha, {unknown} by 1 Jan');
  assert.equal(fillDocumentTokens('{documentCount} documents', { documentCount: 0 }), '0 documents');
});

/* ── files ────────────────────────────────────────────────────────────────────────────────────── */

test('file problems: empty, too big, wrong kind; content type by name or reported type', () => {
  const limits = { maxFileMb: 2, allowedKinds: ['pdf', 'image'] };
  assert.equal(documentFileProblem({ name: 'a.pdf', type: 'application/pdf', size: 1000 }, limits), null);
  assert.match(documentFileProblem({ name: 'a.pdf', type: 'application/pdf', size: 0 }, limits), /empty/);
  assert.match(documentFileProblem({ name: 'a.pdf', type: 'application/pdf', size: 3 * 1024 * 1024 }, limits), /larger than 2 MB/);
  assert.match(documentFileProblem({ name: 'a.docx', type: '', size: 10 }, limits), /not accepted/);
  assert.equal(documentContentType('scan.JPG', '', ['image']), 'image/jpeg');
  assert.equal(documentContentType('x', 'image/png', ['image']), 'image/png');
  assert.equal(documentContentType('x.exe', 'application/octet-stream', ['pdf', 'image', 'word']), null);
  const accept = documentAcceptAttribute(['pdf']);
  assert.ok(accept.includes('application/pdf') && accept.includes('.pdf') && !accept.includes('image'));
});

test('bytes must match the claimed type, so a renamed program is refused', () => {
  const bytes = (...values) => new Uint8Array([...values, ...new Array(16).fill(0)]);
  assert.equal(documentBytesMatch('application/pdf', bytes(0x25, 0x50, 0x44, 0x46)), true);
  assert.equal(documentBytesMatch('application/pdf', bytes(0x4d, 0x5a)), false);
  assert.equal(documentBytesMatch('image/jpeg', bytes(0xff, 0xd8, 0xff)), true);
  assert.equal(documentBytesMatch('image/png', bytes(0x89, 0x50, 0x4e, 0x47)), true);
  const webp = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]);
  assert.equal(documentBytesMatch('image/webp', webp), true);
  assert.equal(documentBytesMatch('application/vnd.openxmlformats-officedocument.wordprocessingml.document', bytes(0x50, 0x4b, 0x03, 0x04)), true);
  assert.equal(documentBytesMatch('application/msword', bytes(0xd0, 0xcf, 0x11, 0xe0)), true);
  assert.equal(documentBytesMatch('text/html', bytes(0x3c)), false);
});

test('stored file names keep letters and digits only, never a colon', () => {
  assert.equal(safeDocumentFileName('Salary: Jan/2026 <final>.pdf'), 'Salary Jan 2026 final .pdf');
  assert.equal(safeDocumentFileName('आधार कार्ड.pdf'), 'आधार कार्ड.pdf');
  assert.equal(safeDocumentFileName('???'), 'document');
  assert.equal(cleanDocumentType('  Previous   Salary Slips '), 'Previous Salary Slips');
  assert.equal(cleanDocumentType(42), '');
  assert.equal(cleanDocumentType('x'.repeat(100)).length, 80);
  assert.equal(cleanDueDate('2027-01-15'), '2027-01-15');
  assert.equal(cleanDueDate('15/01/2027'), null);
});

/* ── the link ─────────────────────────────────────────────────────────────────────────────────── */

test('a link is open, expired or closed; a new one has a 48-hex token and the settings expiry', () => {
  const now = new Date('2026-12-18T10:00:00Z');
  const portal = newDocumentPortal({ settings, actor: { userId: 'u1', userName: 'HR' }, now });
  assert.match(portal.token, /^[a-f0-9]{48}$/);
  assert.equal(portal.status, 'OPEN');
  assert.equal(portal.expiresAt, '2027-01-17T10:00:00.000Z');
  assert.equal(portal.allowAdditions, true);
  assert.equal(portal.message, null);
  assert.ok(Object.values(portal).every(value => value !== undefined));
  assert.equal(documentPortalState(portal, now), 'open');
  assert.equal(documentPortalState(portal, new Date('2027-02-01T00:00:00Z')), 'expired');
  assert.equal(documentPortalState({ ...portal, status: 'CLOSED' }, now), 'closed');
  assert.equal(documentPortalState(null), 'none');
  assert.equal(portalExpiry(0, now), null);
  assert.equal(newDocumentPortal({ settings, actor: { userId: 'u', userName: 'HR' }, validDays: 0, allowAdditions: false, message: ' Hi ' }).message, 'Hi');
  assert.equal(documentPortalUrl('https://seltech.store/', 'abc'), 'https://seltech.store/documents/abc');
});

/* ── status as files come and go ──────────────────────────────────────────────────────────────── */

test('a document is uploaded once it has its minimum number of files', () => {
  assert.equal(documentStatusAfterFiles('PENDING', 1, 1), 'UPLOADED');
  assert.equal(documentStatusAfterFiles('PENDING', 2, 3), 'PENDING');
  assert.equal(documentStatusAfterFiles('PENDING', 3, 3), 'UPLOADED');
  assert.equal(documentStatusAfterFiles('REUPLOAD_REQUIRED', 1, 3), 'REUPLOAD_REQUIRED');
  assert.equal(documentStatusAfterFiles('REUPLOAD_REQUIRED', 3, 3), 'UPLOADED');
  assert.equal(documentStatusAfterFiles('REJECTED', 1, 1), 'UPLOADED');
  assert.equal(documentStatusAfterFiles('UPLOADED', 0, 1), 'PENDING');
  assert.equal(documentStatusAfterFiles('UNDER_VERIFICATION', 4, 3), 'UNDER_VERIFICATION');
  assert.equal(documentStatusAfterFiles('UNDER_VERIFICATION', 1, 3), 'PENDING');
  assert.equal(documentStatusAfterFiles('VERIFIED', 0, 1), 'VERIFIED');
  assert.equal(documentStatusAfterFiles('WAIVED', 0, 1), 'WAIVED');
  assert.equal(documentStatusAfterFiles(undefined, 0, 1), 'PENDING');
  assert.equal(candidateMayEdit('VERIFIED'), false);
  assert.equal(candidateMayEdit('WAIVED'), false);
  assert.equal(candidateMayEdit('REUPLOAD_REQUIRED'), true);
});

/* ── seeding the checklist ────────────────────────────────────────────────────────────────────── */

test('seeding skips documents the candidate has and adopts rows asked for before the offer', () => {
  const plan = planChecklistSeed({
    checklist: [
      { documentType: 'PAN', mandatory: true },
      { documentType: ' pan ', mandatory: true },
      { documentType: 'Aadhaar', mandatory: true, level: 'priority' },
      { documentType: 'Previous Salary Slips', mandatory: true },
      { documentType: 'Apprentice certificate', mandatory: true, appliesTo: ['Apprentice'] },
      { documentType: '   ', mandatory: true },
    ],
    employmentType: 'Permanent',
    existing: [
      { id: 'r1', documentType: 'pan' },
      { id: 'r2', documentType: 'Driving licence', joiningRecordId: 'old' },
      { id: 'r3', documentType: 'Aadhaar', isDeleted: true },
    ],
    joiningRecordId: 'j1',
    offerId: 'o1',
  });
  assert.deepEqual(plan.create.map(entry => entry.documentType), ['Aadhaar', 'Previous Salary Slips']);
  assert.deepEqual(plan.create.map(entry => [entry.level, entry.minFiles, entry.maxFiles]), [['priority', 1, 2], ['mandatory', 3, 6]]);
  assert.deepEqual(plan.adopt, ['r1', 'r2']);

  const before = planChecklistSeed({ checklist: [{ documentType: 'Apprentice certificate', mandatory: true, appliesTo: ['Apprentice'] }], existing: [] });
  assert.equal(before.create.length, 1, 'an unknown employment type keeps restricted entries');
  assert.deepEqual(before.adopt, []);
});

test('seedCandidateChecklist writes the rows, adopts the old ones and refreshes the joining record', async () => {
  const db = new FakeFirestore();
  globalThis.__db = db;
  db.seed('preJoining', 'early', { organizationId: 'org', candidateId: 'c1', documentType: 'PAN', level: 'priority', mandatory: true, status: 'UPLOADED', files: [] });
  db.seed('joiningRecords', 'j1', { organizationId: 'org', candidateId: 'c1', status: 'DOCUMENTS_PENDING' });
  const outcome = await seedCandidateChecklist(db, {
    organizationId: 'org',
    candidateId: 'c1',
    checklist: [
      { documentType: 'PAN', mandatory: true },
      { documentType: 'Previous Salary Slips', mandatory: true, note: 'Last three months' },
      { documentType: 'UAN', mandatory: false },
    ],
    employmentType: 'Permanent',
    context: { applicationId: 'a1', requirementId: 'r1', offerId: 'o1', joiningRecordId: 'j1' },
    actor: { userId: 'c1', userName: 'Asha (candidate portal)' },
  });
  assert.deepEqual(outcome, { created: 2, adopted: 1 });
  const rows = [...db._store.entries()].filter(([path]) => path.startsWith('preJoining/')).map(([, data]) => data);
  const slips = rows.find(row => row.documentType === 'Previous Salary Slips');
  assert.equal(slips.minFiles, 3);
  assert.equal(slips.maxFiles, 6);
  assert.equal(slips.note, 'Last three months');
  assert.equal(slips.addedBy, 'checklist');
  assert.equal(slips.joiningRecordId, 'j1');
  assert.equal(slips.status, 'PENDING');
  assert.deepEqual(slips.files, []);
  const early = db.read('preJoining', 'early');
  assert.equal(early.joiningRecordId, 'j1');
  assert.equal(early.offerId, 'o1');
  assert.equal(early.applicationId, 'a1');
  const joining = db.read('joiningRecords', 'j1');
  assert.equal(joining.documentsReady, false, 'the slips are still outstanding');
  assert.equal(joining.status, 'DOCUMENTS_PENDING');
});

/* ── what the candidate sees ──────────────────────────────────────────────────────────────────── */

test('the candidate sees names and sizes, never file paths or HR fields', () => {
  const row = {
    id: 'd1',
    documentType: 'Previous Salary Slips',
    level: 'mandatory',
    mandatory: true,
    status: 'REUPLOAD_REQUIRED',
    verificationRemarks: 'October slip is unreadable',
    verifiedByName: 'HR Person',
    minFiles: 3,
    maxFiles: 6,
    files: [{ id: 'f1', fileName: 'oct.pdf', filePath: 'hr-resumes/documents/org/c1/f1', fileSize: 1200, contentType: 'application/pdf', uploadedAt: '2026-12-18T10:00:00Z', uploadedVia: 'portal', uploadedByName: 'Asha' }],
  };
  const item = documentPortalItemView(row);
  assert.equal(item.remarks, 'October slip is unreadable');
  assert.equal(item.canUpload, true);
  assert.deepEqual(item.files, [{ id: 'f1', fileName: 'oct.pdf', fileSize: 1200, uploadedAt: '2026-12-18T10:00:00Z' }]);
  assert.equal(JSON.stringify(item).includes('hr-resumes'), false);
  assert.equal(JSON.stringify(item).includes('HR Person'), false);
  assert.equal(documentPortalItemView({ ...row, status: 'VERIFIED' }).remarks, null);
  assert.equal(documentPortalItemView({ ...row, status: 'VERIFIED' }).canUpload, false);

  const view = buildDocumentPortalView({
    candidate: { name: 'Asha Rani Das' },
    context: { designation: 'Site Engineer', joiningDate: '2027-01-05' },
    portal: { token: 't', status: 'OPEN', createdAt: '', createdById: '', createdByName: '', expiresAt: null, allowAdditions: true, message: '  ' },
    settings: { ...settings, maxCandidateAdditions: 2, pageIntro: 'Hi {firstName}, {requiredCount} of {documentCount} for {designation} at {company}, open until {expiresOn}.' },
    company: { legalName: 'SEL Test Ltd', email: 'hr@example.com', phone: '0674 000' },
    items: [row, { id: 'd2', documentType: 'Extra', level: 'optional', addedBy: 'candidate', status: 'UPLOADED', files: [] }, { id: 'd3', documentType: 'Gone', isDeleted: true }],
  });
  assert.equal(view.firstName, 'Asha');
  assert.equal(view.message, null);
  assert.equal(view.intro, 'Hi Asha, 1 of 2 for Site Engineer at SEL Test Ltd, open until HR closes it.');
  assert.equal(view.items.length, 2);
  assert.equal(view.additionsLeft, 1);
  assert.equal(view.allowAdditions, true);
  assert.deepEqual(view.contact, { name: 'HR Department', email: 'hr@example.com', phone: '0674 000' });
});

test('the email carries the button, the address and what is still wanted, escaped', () => {
  const email = buildDocumentRequestEmail({
    settings,
    values: { firstName: 'Asha <b>', designation: 'Site Engineer', company: 'SEL', requiredCount: 2, documentCount: 3, expiresOn: '17 January 2027' },
    url: 'https://seltech.store/documents/abc',
    items: [
      { documentType: 'Previous Salary Slips', level: 'mandatory', minFiles: 3, status: 'PENDING' },
      { documentType: 'PAN', level: 'priority', status: 'PENDING' },
      { documentType: 'Photo', level: 'optional', status: 'VERIFIED' },
      { documentType: 'Removed', level: 'mandatory', status: 'PENDING', isDeleted: true },
    ],
  });
  assert.equal(email.subject, 'Documents required — Site Engineer, SEL');
  assert.ok(email.html.includes('href="https://seltech.store/documents/abc"'));
  assert.ok(email.html.includes('Asha &lt;b&gt;'));
  assert.ok(email.html.indexOf('PAN') < email.html.indexOf('Previous Salary Slips (3 files)'), 'priority first');
  assert.equal(email.html.includes('Photo'), false, 'settled documents are not asked for');
  assert.equal(email.html.includes('Removed'), false);
  assert.ok(email.text.includes('Upload your documents: https://seltech.store/documents/abc'));
  assert.ok(email.text.includes('Needed first:\n- PAN'));
});

test('the upload-link email fills the reading pane, with the logo, headline band and company footer', () => {
  const email = buildDocumentRequestEmail({
    settings,
    values: { firstName: 'Asha', designation: 'Site Engineer', company: 'Sample Engineering Limited', requiredCount: 1, documentCount: 1, expiresOn: '17 January 2027' },
    url: 'https://seltech.store/documents/abc',
    items: [{ documentType: 'PAN', level: 'priority', status: 'PENDING' }],
    signature: 'Sample Engineering Limited\nBhubaneswar',
    company: { name: 'Sample Engineering Limited', tagline: 'Electrical Engineers', logoUrl: 'cid:sel-company-logo' },
  });
  assert.ok(!email.html.includes('max-width'), 'no fixed-width column');
  assert.match(email.html, /<img src="cid:sel-company-logo"/);
  assert.ok(email.html.includes('Please share<br>your documents.'));
  assert.ok(email.html.includes('Document request · SEL'));
  assert.ok(email.html.includes('DOCUMENTS REQUESTED'));
  assert.ok(email.html.includes('Documents we need'));
  assert.ok(email.html.includes('NEEDED FIRST'));
  assert.ok(email.html.includes('<br><span style="font-size:12px">Bhubaneswar</span>'), 'signature in the footer');
  assert.ok(!/welcome/i.test(email.html), 'never welcomes a candidate as a joiner');

  const plain = buildDocumentRequestEmail({ settings, values: { company: 'SEL Group' }, url: 'https://x.example/d', items: [] });
  assert.ok(!plain.html.includes('<img'), 'without a logo the initials show');

  const custom = sanitizeDocumentPortalSettings({ email: { eyebrow: '', headline: ' ' } });
  assert.equal(custom.email.eyebrow, '');
  assert.equal(custom.email.headline, DEFAULT_DOCUMENT_PORTAL_SETTINGS.email.headline);
});

test('a portal action lands in HR\u2019s trail and the central audit trail, the candidate named apart from users', async () => {
  const db = new FakeFirestore();
  globalThis.__db = db;
  globalThis.__logs = [];
  await logPortalActivity(db, {
    organizationId: 'org',
    entityType: 'preJoining',
    entityId: 'doc1',
    requirementId: 'r1',
    action: 'Document uploaded by candidate',
    summary: 'Asha uploaded PAN',
    actor: { userId: 'candidate:c1', userName: 'Asha (document portal)' },
  });
  const hrRows = [...db._store.entries()].filter(([path]) => path.startsWith('hrActivities/')).map(([, data]) => data);
  assert.equal(hrRows.length, 1);
  assert.equal(hrRows[0].userId, 'candidate:c1', 'HR\u2019s trail keeps what it always showed');
  assert.equal(globalThis.__logs.length, 1);
  const event = globalThis.__logs[0];
  assert.equal(event.module, 'HR & Recruitment');
  assert.equal(event.userId, 'candidate:c1');
  assert.equal(event.pagePath, '/documents', 'never the page address with the private token');
  assert.equal(event.recordId, 'doc1');
  assert.equal(event.documentPath, 'preJoining/doc1');
  assert.equal(event.source, 'api');
});
