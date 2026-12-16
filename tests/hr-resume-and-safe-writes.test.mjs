/**
 * Candidate resume rules (src/lib/hr-resume.ts) and the HR service's undefined-safe writes
 * (src/lib/firestore-safe-writes.ts, src/lib/firestore-strip-undefined.ts).
 *
 * The write tests use the real Firebase client SDK: it validates a payload synchronously, before
 * anything is sent, which is where "Unsupported field value: undefined" comes from. The app points
 * at an emulator port nothing listens on, so no write can reach a real database.
 */
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { initializeApp } from 'firebase/app';
import {
  Timestamp,
  collection,
  connectFirestoreEmulator,
  doc,
  getFirestore,
  serverTimestamp,
  setDoc as rawSetDoc,
  terminate,
  writeBatch as rawWriteBatch,
} from 'firebase/firestore';
import { stripUndefined } from '../src/lib/firestore-strip-undefined.ts';
import { addDoc, setDoc, updateDoc, writeBatch } from '../src/lib/firestore-safe-writes.ts';
import { onePerPerson } from '../src/lib/people-directory.ts';
import {
  HR_RESUME_ID_PATTERN,
  HR_RESUME_MAX_BYTES,
  resumeBytesMatch,
  resumeContentType,
  resumeFileProblem,
  safeResumeFileName,
} from '../src/lib/hr-resume.ts';

const app = initializeApp({ projectId: 'demo-hr-safe-writes', apiKey: 'demo' }, 'hr-safe-writes');
const db = getFirestore(app);
connectFirestoreEmulator(db, '127.0.0.1', 1);
after(() => terminate(db));

const ref = doc(db, 'hrRequirements', 'r1');
const messy = () => ({
  designation: 'Site Engineer',
  projectId: undefined,
  budget: { notes: undefined, expectedCtc: 600000 },
  pendingApproverIds: ['u1', undefined, 'u2'],
  createdAt: serverTimestamp(),
});

/* ── stripUndefined ── */

test('stripUndefined drops undefined at every depth and keeps everything else', () => {
  const stamp = Timestamp.fromMillis(0);
  const sentinel = serverTimestamp();
  const out = stripUndefined({
    a: 1,
    b: undefined,
    c: null,
    d: { e: undefined, f: [1, undefined, { g: undefined, h: 'x' }] },
    stamp,
    sentinel,
  });
  assert.deepEqual(Object.keys(out).sort(), ['a', 'c', 'd', 'sentinel', 'stamp']);
  assert.equal(out.c, null);
  assert.deepEqual(out.d, { f: [1, { h: 'x' }] });
  assert.equal(out.stamp, stamp, 'a Timestamp passes through as the same object');
  assert.equal(out.sentinel, sentinel, 'a FieldValue sentinel passes through as the same object');
});

/* ── safe writes ── */

test('the raw SDK refuses undefined — the failure being fixed', () => {
  assert.throws(() => rawWriteBatch(db).set(ref, messy()), /Unsupported field value: undefined/);
  assert.throws(() => rawSetDoc(ref, messy()), /Unsupported field value: undefined/);
});

test('a safe batch accepts undefined in set and update, and chains to itself', () => {
  const batch = writeBatch(db);
  assert.equal(batch.set(ref, messy()), batch);
  assert.equal(batch.update(ref, { remarks: undefined, status: 'DRAFT' }), batch);
  assert.equal(batch.set(ref, messy(), { merge: true }), batch);
  assert.equal(typeof batch.commit, 'function');
});

test('safe setDoc, addDoc and updateDoc validate without throwing', () => {
  // Not awaited: nothing listens on the emulator port. Only the synchronous validation matters.
  const pending = [
    setDoc(ref, messy()),
    setDoc(ref, messy(), { merge: true }),
    addDoc(collection(db, 'candidates'), { name: 'A', dateOfBirth: undefined }),
    updateDoc(ref, { projectId: undefined, status: 'SUBMITTED' }),
  ];
  for (const promise of pending) {
    assert.equal(typeof promise.then, 'function');
    promise.catch(() => undefined);
  }
});

/* ── resume rules ── */

test('resumeContentType trusts the reported type, else the extension', () => {
  assert.equal(resumeContentType('cv.bin', 'application/pdf'), 'application/pdf');
  assert.equal(resumeContentType('Sridhar CV.PDF', ''), 'application/pdf');
  assert.equal(resumeContentType('cv.doc', ''), 'application/msword');
  assert.equal(
    resumeContentType('cv.docx', ''),
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  );
  assert.equal(resumeContentType('cv.exe', 'application/x-msdownload'), null);
  assert.equal(resumeContentType('photo.jpg', 'image/jpeg'), null);
});

test('resumeFileProblem refuses other types, empty and oversized files', () => {
  assert.equal(resumeFileProblem({ name: 'cv.pdf', type: 'application/pdf', size: 1000 }), null);
  assert.match(resumeFileProblem({ name: 'cv.png', type: 'image/png', size: 1000 }), /PDF or Word/);
  assert.match(resumeFileProblem({ name: 'cv.pdf', type: 'application/pdf', size: 0 }), /empty/);
  assert.match(
    resumeFileProblem({ name: 'cv.pdf', type: 'application/pdf', size: HR_RESUME_MAX_BYTES + 1 }),
    /under 5 MB/,
  );
});

test('resumeBytesMatch checks the file signature against the claimed type', () => {
  const bytes = (...values) => new Uint8Array([...values, 0, 0, 0, 0]);
  const pdf = bytes(0x25, 0x50, 0x44, 0x46);
  const zip = bytes(0x50, 0x4b, 0x03, 0x04);
  const ole = bytes(0xd0, 0xcf, 0x11, 0xe0);
  const exe = bytes(0x4d, 0x5a, 0x90, 0x00);
  const docx = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  assert.equal(resumeBytesMatch('application/pdf', pdf), true);
  assert.equal(resumeBytesMatch(docx, zip), true);
  assert.equal(resumeBytesMatch('application/msword', ole), true);
  assert.equal(resumeBytesMatch('application/pdf', exe), false, 'an executable renamed to .pdf');
  assert.equal(resumeBytesMatch('application/pdf', zip), false);
  assert.equal(resumeBytesMatch(docx, pdf), false);
  assert.equal(resumeBytesMatch('application/pdf', new Uint8Array()), false);
});

test('safeResumeFileName strips path and header characters but keeps the name readable', () => {
  assert.equal(safeResumeFileName('../../etc/passwd'), '.. .. etc passwd');
  assert.equal(safeResumeFileName('Résumé: A. Sridhar "Final".pdf'), 'Résumé A. Sridhar Final .pdf');
  assert.equal(safeResumeFileName('Debaprasad_Bhoi-CV (2026).docx'), 'Debaprasad_Bhoi-CV (2026).docx');
  assert.equal(safeResumeFileName('"""'), 'resume');
  const long = `${'x'.repeat(300)}.pdf`;
  assert.equal(safeResumeFileName(long).length, 120);
  assert.ok(safeResumeFileName(long).endsWith('.pdf'), 'a long name keeps its extension');
});

test('resume ids are what the upload route issues, and nothing that could leave the folder', () => {
  assert.equal(HR_RESUME_ID_PATTERN.test(randomUUID().replace(/-/g, '')), true);
  for (const bad of ['', '../secret', 'a/b', 'short', 'abc.def.ghi.jkl.mno', `${'a'.repeat(41)}`]) {
    assert.equal(HR_RESUME_ID_PATTERN.test(bad), false, bad);
  }
});

/* ── one row per person (the replacement picker) ── */

test('onePerPerson collapses employee-master duplicates into the most complete record', () => {
  // E1100 as the employee master held it on 2026-12-16: the sync's copy, and three older ones.
  const rows = [
    { id: 'a1', name: 'A PAULDURAI', employeeId: 'E1020', designation: 'Sr. Manager (Projects)' },
    { id: 'old1', name: 'A. SRIDHAR PATRO', employeeId: 'E1100', designation: '' },
    { id: 'sync', name: 'A. SRIDHAR PATRO', employeeId: 'E1100', designation: 'Chief Manager', department: 'Projects' },
    { id: 'old2', name: 'A. SRIDHAR PATRO', employeeId: 'e1100 ', designation: '' },
    { id: 'old3', name: 'A. SRIDHAR PATRO', employeeNo: 'E1100', employeeId: '313', designation: '' },
    { id: 'b1', name: 'ABHISHEK MOHANTY', employeeId: 'E1599', designation: 'Store Officer' },
  ];
  assert.deepEqual(onePerPerson(rows).map(row => row.id), ['a1', 'sync', 'b1']);
});

test('onePerPerson keeps the copy a saved record names, and falls back to email, then id', () => {
  const rows = [
    { id: 'old1', name: 'A. SRIDHAR PATRO', employeeId: 'E1100', designation: '' },
    { id: 'sync', name: 'A. SRIDHAR PATRO', employeeId: 'E1100', designation: 'Chief Manager' },
    { id: 'm1', name: 'No Code', email: 'Same@Example.com' },
    { id: 'm2', name: 'No Code', email: 'same@example.com', department: 'HR' },
    { id: 'x1', name: 'Nothing' },
    { id: 'x2', name: 'Nothing' },
  ];
  assert.deepEqual(onePerPerson(rows, ['old1']).map(row => row.id), ['old1', 'm2', 'x1', 'x2']);
  assert.deepEqual(onePerPerson([]), []);
});
