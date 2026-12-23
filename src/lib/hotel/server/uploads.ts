import 'server-only';

/**
 * Photos, videos, bills and documents. Stored under `hotel/…`, which storage.rules closes to
 * browsers, and read back only through the API by people who can see one of the file's hotels.
 */

import { getFirebaseAdminBucket } from '@/lib/firebase-admin';
import { HOTEL_STORAGE_PREFIX } from '../types';
import { HotelError, stampNew, type HotelContext } from './context';
import { col } from './store';

const MB = 1024 * 1024;
const TYPES: Record<string, { extension: string; limit: number }> = {
  'image/jpeg': { extension: 'jpg', limit: 10 * MB }, 'image/png': { extension: 'png', limit: 10 * MB }, 'image/webp': { extension: 'webp', limit: 10 * MB },
  'application/pdf': { extension: 'pdf', limit: 15 * MB },
  'video/mp4': { extension: 'mp4', limit: 25 * MB }, 'video/webm': { extension: 'webm', limit: 25 * MB }, 'video/quicktime': { extension: 'mov', limit: 25 * MB },
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': { extension: 'docx', limit: 15 * MB },
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': { extension: 'xlsx', limit: 15 * MB },
};

export async function saveUpload(context: HotelContext, request: Request) {
  let form: FormData;
  try { form = await request.formData(); } catch { throw new HotelError('Send the file as a form upload.'); }
  const file = form.get('file');
  const hotelId = String(form.get('hotelId') ?? '');
  if (!file || typeof file === 'string') throw new HotelError('Attach a file.');
  if (hotelId && !context.rights.byHotel[hotelId]) throw new HotelError('You do not have access to that hotel.', 403);
  const type = Object.hasOwn(TYPES, file.type) ? TYPES[file.type] : null;
  if (!type) throw new HotelError('Attach a photo, video, PDF, Word or Excel file.');
  if (file.size <= 0 || file.size > type.limit) throw new HotelError(`The file is too large: at most ${type.limit / MB} MB.`);
  const ref = col('uploads').doc();
  const storagePath = `${HOTEL_STORAGE_PREFIX}/${context.organizationId}/${context.today.slice(0, 7)}/${ref.id}.${type.extension}`;
  await getFirebaseAdminBucket().file(storagePath).save(Buffer.from(await file.arrayBuffer()), { contentType: file.type, resumable: false });
  const name = (file.name || `file.${type.extension}`).replace(/[\u0000-\u001f"\\/]/g, '_').slice(0, 150);
  await ref.set({ ...stampNew(context), hotelIds: hotelId ? [hotelId] : [], name, contentType: file.type, size: file.size, storagePath });
  return { file: { id: ref.id, name, contentType: file.type } };
}

export async function readUpload(context: HotelContext, id: string): Promise<Response> {
  const data = (await col('uploads').doc(id).get()).data();
  const allowed = data && data.organizationId === context.organizationId && (data.createdById === context.userId || (data.hotelIds as string[]).some((hotelId) => context.rights.byHotel[hotelId]) || (!data.hotelIds.length && context.rights.allHotels));
  if (!data || !allowed) throw new HotelError('That file was not found.', 404);
  const [bytes] = await getFirebaseAdminBucket().file(data.storagePath).download();
  const inline = /^(image|video)\/|pdf$/.test(data.contentType);
  return new Response(new Uint8Array(bytes), { headers: { 'content-type': data.contentType, 'cache-control': 'private, max-age=3600', 'x-content-type-options': 'nosniff', 'content-disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(data.name)}` } });
}
