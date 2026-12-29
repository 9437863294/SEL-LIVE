import 'server-only';

/**
 * The pack's files. All of them sit under `compliance/…` in Storage, which storage.rules closes to
 * browsers, and are read back only through the API: a register prints wages and Aadhaar numbers.
 */

import JSZip from 'jszip';
import { getFirebaseAdminBucket } from '@/lib/firebase-admin';
import { monthLabel } from '../dates';
import { registerFileName } from '../defaults';
import layouts from '../layouts.json' with { type: 'json' };
import { writeRegister } from '../registers';
import type { Layouts } from '../render';
import { COMPLIANCE_STORAGE_PREFIX, isLocked, packId, type CompliancePack, type FileRef, type ProfileItem } from '../types';
import { clean, col, ComplianceError, logAfter, need, type ComplianceContext } from './context';
import { assemble, changePack, packTarget, type Assembled } from './packs';

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const MB = 1024 * 1024;
/** What a proof may be. The ECR is a text file as the EPFO portal takes it, or the PDF it gives back. */
const UPLOAD_TYPES: Record<string, string> = { pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', xlsx: XLSX, xls: 'application/vnd.ms-excel', csv: 'text/csv', txt: 'text/plain', zip: 'application/zip' };
const UPLOAD_LIMIT = 15 * MB;

interface StoredFile extends FileRef { organizationId: string; orderId: string; month: string; packId: string; itemKey: string; storagePath: string; removedAt: string | null }

const folder = (orderId: string, month: string) => `${COMPLIANCE_STORAGE_PREFIX}/${orderId}/${month}`;
const startsWith = (bytes: Uint8Array, ...values: number[]) => values.every((value, index) => bytes[index] === value);
/** Whether the bytes are what the name says, for the types a browser would open. */
function looksRight(extension: string, bytes: Uint8Array): boolean {
  if (extension === 'pdf') return new TextDecoder('latin1').decode(bytes.subarray(0, 1024)).includes('%PDF-');
  if (extension === 'png') return startsWith(bytes, 0x89, 0x50, 0x4e, 0x47);
  if (extension === 'jpg' || extension === 'jpeg') return startsWith(bytes, 0xff, 0xd8, 0xff);
  if (extension === 'xlsx' || extension === 'zip') return startsWith(bytes, 0x50, 0x4b);
  return true;
}

/** Write these registers from one reading of the month and store them, replacing the last ones. */
export async function writeFiles(context: ComplianceContext, built: Assembled, items: readonly ProfileItem[]): Promise<Map<string, FileRef>> {
  const ExcelJS = (await import('exceljs')).default;
  const files = new Map<string, FileRef>();
  for (const item of items) {
    const workbook = new ExcelJS.Workbook();
    writeRegister(workbook, layouts as unknown as Layouts, item.layoutKey!, built.prep);
    const bytes = Buffer.from(await workbook.xlsx.writeBuffer());
    const id = `${built.pack.id}__${item.key}`;
    const storagePath = `${folder(built.order.id, built.month)}/${item.key}.xlsx`;
    await getFirebaseAdminBucket().file(storagePath).save(bytes, { contentType: XLSX, resumable: false });
    const file: FileRef = { id, name: registerFileName(built.shortName, built.month, item), contentType: XLSX, size: bytes.length, at: context.now, byName: context.userName };
    await col('files').doc(id).set(clean({ ...file, organizationId: context.organizationId, orderId: built.order.id, month: built.month, packId: built.pack.id, itemKey: item.key, storagePath, removedAt: null } satisfies StoredFile));
    files.set(item.key, file);
  }
  return files;
}

export async function saveUpload(context: ComplianceContext, id: string, request: Request) {
  need(context, 'edit');
  const { order, month } = await packTarget(context, id);
  let form: FormData;
  try { form = await request.formData(); } catch { throw new ComplianceError('Send the file as a form upload.'); }
  const upload = form.get('file');
  const itemKey = String(form.get('itemKey') ?? '');
  const item = order.profile.find((entry) => entry.key === itemKey && entry.enabled && entry.type === 'upload');
  if (!item) throw new ComplianceError('That document is not on this PO’s checklist.');
  if (!upload || typeof upload === 'string') throw new ComplianceError('Choose a file.');
  const extension = upload.name.split('.').pop()?.toLowerCase() ?? '';
  if (!Object.hasOwn(UPLOAD_TYPES, extension)) throw new ComplianceError('Attach a PDF, photo, Excel, CSV, text or zip file.', 422);
  if (!upload.size || upload.size > UPLOAD_LIMIT) throw new ComplianceError(upload.size ? `The file is too large: at most ${UPLOAD_LIMIT / MB} MB.` : 'This file is empty.', 422);
  const bytes = new Uint8Array(await upload.arrayBuffer());
  if (!looksRight(extension, bytes)) throw new ComplianceError('This file is not what its name says. Save it again and retry.', 422);
  const current = (await col('packs').doc(id).get()).data() as CompliancePack | undefined;
  if (current && isLocked(current.status)) throw new ComplianceError('This month has been submitted, so its files are locked. Reopen it first.', 409);

  const ref = col('files').doc();
  const storagePath = `${folder(order.id, month)}/${itemKey}-${ref.id}.${extension}`;
  await getFirebaseAdminBucket().file(storagePath).save(Buffer.from(bytes), { contentType: UPLOAD_TYPES[extension], resumable: false });
  const file: FileRef = { id: ref.id, name: upload.name.replace(/[\u0000-\u001f"\\/]/g, '_').slice(-150), contentType: UPLOAD_TYPES[extension], size: upload.size, at: context.now, byName: context.userName };
  await ref.set(clean({ ...file, organizationId: context.organizationId, orderId: order.id, month, packId: id, itemKey, storagePath, removedAt: null } satisfies StoredFile));
  await changePack(context, order.id, month, (pack) => {
    pack.items[itemKey] = { files: [...(pack.items[itemKey]?.files ?? []), file], fingerprint: null };
    return { action: `Attached ${item.title}`, detail: file.name };
  });
  return { file };
}

async function storedFile(context: ComplianceContext, id: string): Promise<StoredFile> {
  const data = (await col('files').doc(id).get()).data() as StoredFile | undefined;
  if (!data || data.organizationId !== context.organizationId || data.removedAt) throw new ComplianceError('That file was not found.', 404);
  return { ...data, id };
}
export async function fileBytes(context: ComplianceContext, id: string): Promise<{ file: StoredFile; bytes: Buffer }> {
  const file = await storedFile(context, id);
  const [bytes] = await getFirebaseAdminBucket().file(file.storagePath).download();
  return { file, bytes };
}

const answer = (bytes: Uint8Array, name: string, contentType: string, inline: boolean) => new Response(new Uint8Array(bytes), {
  headers: { 'content-type': contentType, 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff', 'content-disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(name)}` },
});

export async function readFile(context: ComplianceContext, id: string): Promise<Response> {
  need(context, 'download');
  const { file, bytes } = await fileBytes(context, id);
  logAfter(context, 'Downloaded file', file.packId, file.name);
  return answer(bytes, file.name, file.contentType, /^image\/|pdf$/.test(file.contentType));
}

/** Only what was attached by hand: a generated register is replaced by generating it again. */
export async function removeFile(context: ComplianceContext, id: string) {
  need(context, 'edit');
  const file = await storedFile(context, id);
  await changePack(context, file.orderId, file.month, (pack) => {
    const item = pack.items[file.itemKey];
    if (!item || item.fingerprint) throw new ComplianceError('A generated register cannot be removed.', 400);
    item.files = item.files.filter((entry) => entry.id !== id);
    return { action: 'Removed attachment', detail: file.name };
  });
  // The object stays: a file somebody submitted from must not vanish because a list was tidied.
  await col('files').doc(id).set({ removedAt: context.now }, { merge: true });
  return { ok: true };
}

export async function zipPack(context: ComplianceContext, id: string): Promise<Response> {
  need(context, 'download');
  const { order, month } = await packTarget(context, id);
  const built = await assemble(context, order, month);
  const files = built.profile.filter((item) => item.enabled).flatMap((item) => (built.pack.items[item.key]?.files ?? []).map((file) => ({ item, file })));
  if (!files.length) throw new ComplianceError('There are no files to download yet.', 404);
  const zip = new JSZip();
  const used = new Set<string>();
  for (const { item, file } of files) {
    const { bytes } = await fileBytes(context, file.id);
    // Attachments keep their own names in a folder each, so two "challan.pdf" files do not meet.
    let path = item.type === 'generated' ? file.name : `${item.title.replace(/[\\/:*?"<>|]+/g, ' ').trim()}/${file.name}`;
    for (let copy = 2; used.has(path); copy += 1) path = path.replace(/( \(\d+\))?(\.\w+)?$/, ` (${copy})$2`);
    used.add(path);
    zip.file(path, bytes);
  }
  logAfter(context, 'Downloaded all files', packId(order.id, month), `${order.shortName} ${monthLabel(month)}`, { files: files.length });
  return answer(await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' }), `${order.shortName} ${monthLabel(month)}.zip`.replace(/[\\/:*?"<>|]+/g, ' '), 'application/zip', false);
}
