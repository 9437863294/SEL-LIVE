// What may be uploaded as a drawing or a project document, and how a stored file is described
// (src/lib/project-management-mdl-files.ts).

import assert from 'node:assert/strict';
import test from 'node:test';

const {
  addFiles,
  MAX_FILES,
  UPLOAD_LIMIT_MB,
  acceptedTypes,
  fileExtension,
  fileFamily,
  fileTypeLabel,
  formatFileSize,
  isUploadCancelled,
  previewKind,
  saveFailure,
  storageFileName,
  uploadProblem,
} = await import('../src/lib/project-management-mdl-files.ts');

const MB = 1024 * 1024;

test('the type is read from the end of the name, whatever its case', () => {
  assert.equal(fileExtension('Foundation Plan.rev2.PDF'), 'pdf');
  assert.equal(fileExtension('no-extension'), '');
  assert.equal(fileExtension('.hidden'), '');
  assert.equal(fileExtension('ends-with-dot.'), '');
  assert.equal(fileExtension(undefined), '');
  assert.equal(fileTypeLabel('a.dwg'), 'DWG');
  assert.equal(fileTypeLabel('a'), '—');
});

test('a drawing upload takes CAD, PDF, images and ZIP; a document takes anything but a program', () => {
  for (const name of ['a.pdf', 'a.DWG', 'a.dxf', 'a.png', 'a.jpeg', 'a.zip']) assert.equal(uploadProblem({ name, size: 10 }, 'drawing'), null, name);
  assert.match(uploadProblem({ name: 'a.docx', size: 10 }, 'drawing'), /^A \.docx file is not a drawing/);
  for (const name of ['a.docx', 'site-video.mp4', 'survey.kmz', 'README']) assert.equal(uploadProblem({ name, size: 10 }, 'document'), null, name);
  for (const name of ['a.exe', 'a.MSI', 'a.bat', 'a.js']) assert.match(uploadProblem({ name, size: 10 }, 'document'), /is a program/, name);
  assert.match(uploadProblem({ name: 'drawing', size: 10 }, 'drawing'), /^A file without a type/);
  assert.ok(acceptedTypes('drawing').split(',').includes('.dwg'));
  assert.equal(acceptedTypes('document'), undefined);
});

test('an empty file and one over the limit are refused, saying why', () => {
  assert.match(uploadProblem({ name: 'a.pdf', size: 0 }, 'drawing'), /empty/);
  assert.equal(uploadProblem({ name: 'a.pdf', size: UPLOAD_LIMIT_MB.drawing * MB }, 'drawing'), null);
  assert.match(uploadProblem({ name: 'a.pdf', size: 101 * MB }, 'drawing'), /101\.0 MB\. The limit is 100 MB/);
  assert.equal(uploadProblem({ name: 'a.pdf', size: 101 * MB }, 'document'), null);
});

test('sizes read in words, and a missing one is a dash', () => {
  assert.equal(formatFileSize(512), '512 B');
  assert.equal(formatFileSize(1536), '1.5 KB');
  assert.equal(formatFileSize(5 * MB), '5.0 MB');
  for (const value of [0, undefined, null, NaN, -4]) assert.equal(formatFileSize(value), '—');
});

test('a storage name keeps its type and never grows past 120 characters', () => {
  assert.equal(storageFileName('GA drawing (rev 2).pdf'), 'GA_drawing__rev_2_.pdf');
  const long = storageFileName(`${'x'.repeat(300)}.dwg`);
  assert.equal(long.length, 120);
  assert.ok(long.endsWith('.dwg'));
});

test('PDF and ordinary images open in the app; CAD, TIFF and office files are downloaded', () => {
  assert.equal(previewKind('a.pdf'), 'pdf');
  assert.equal(previewKind('a.JPG'), 'image');
  for (const name of ['a.dwg', 'a.tiff', 'a.heic', 'a.xlsx', 'a', undefined]) assert.equal(previewKind(name), null);
  assert.equal(fileFamily('a.dxf'), 'cad');
  assert.equal(fileFamily('a.tif'), 'image');
  assert.equal(fileFamily('a.xyz'), 'other');
});

test('a failure is told in words, never as a code', () => {
  const failed = (code, message = 'Firebase Storage: internal wording') => Object.assign(new Error(message), { code });
  assert.match(saveFailure(failed('storage/retry-limit-exceeded'), 'x'), /connection/);
  assert.match(saveFailure(failed('permission-denied'), 'x'), /not allowed/);
  assert.equal(saveFailure(failed('storage/unknown'), 'Try again in a minute.'), 'Try again in a minute.');
  assert.equal(saveFailure(new Error('This drawing was removed.'), 'x'), 'This drawing was removed.');
  assert.equal(isUploadCancelled(failed('storage/canceled')), true);
  assert.equal(isUploadCancelled(undefined), false);
});

test('picking several files: each once, refusals with their reason, and no more than fit', () => {
  const file = (name, size = 10, lastModified = 1) => ({ name, size, lastModified });
  const first = addFiles([], [file('a.pdf'), file('setup.exe'), file('empty.pdf', 0)], 'document');
  assert.deepEqual(first.files.map(({ name }) => name), ['a.pdf']);
  assert.deepEqual(first.refused.map(({ name }) => name), ['setup.exe', 'empty.pdf']);
  assert.match(first.refused[0].reason, /is a program/);
  assert.equal(first.left, 0);

  // The same file again is not sent twice; another one of the same name is another file.
  const second = addFiles(first.files, [file('a.pdf'), file('a.pdf', 11)], 'document');
  assert.equal(second.files.length, 2);
  assert.equal(first.files.length, 1);

  const many = addFiles(second.files, Array.from({ length: MAX_FILES }, (_, index) => file(`${index}.pdf`)), 'document');
  assert.equal(many.files.length, MAX_FILES);
  assert.equal(many.left, 2);
});
