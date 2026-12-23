'use client';

/** The browser's side of /api/hotel: every call carries the signed-in user's token. */

import { useCallback, useEffect, useRef, useState } from 'react';
import { auth } from '@/lib/firebase';
import { viewAsHeaders } from '@/lib/view-as';
import type { FileRef } from '@/lib/hotel/types';

export class HotelApiError extends Error {
  readonly status: number;
  readonly code: string | null;
  readonly fields: Record<string, string>;
  readonly details: Record<string, unknown>;
  constructor(message: string, status: number, details?: unknown) {
    super(message);
    this.name = 'HotelApiError';
    this.status = status;
    this.details = details && typeof details === 'object' ? (details as Record<string, unknown>) : {};
    this.code = typeof this.details.code === 'string' ? this.details.code : null;
    this.fields = this.details.fields && typeof this.details.fields === 'object' ? (this.details.fields as Record<string, string>) : {};
  }
}
export const errorText = (error: unknown, fallback = 'Something went wrong. Try again.') => (error instanceof Error && error.message ? error.message : fallback);

async function send(path: string, init: RequestInit): Promise<Response> {
  const user = auth.currentUser;
  if (!user) throw new HotelApiError('You are signed out. Sign in again.', 401);
  const response = await fetch(`/api/hotel/${path}`, { ...init, cache: 'no-store', headers: { ...(init.headers as Record<string, string>), Authorization: `Bearer ${await user.getIdToken()}`, ...viewAsHeaders() } });
  if (response.ok) return response;
  const payload = (await response.json().catch(() => ({}))) as { error?: string; details?: unknown };
  throw new HotelApiError(payload.error || `The request failed (${response.status}).`, response.status, payload.details);
}
export async function hotelGet<T>(path: string): Promise<T> {
  return (await send(path, { method: 'GET' })).json() as Promise<T>;
}
export async function hotelSend<T>(method: 'POST' | 'PATCH' | 'DELETE', path: string, body?: unknown): Promise<T> {
  return (await send(path, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: body === undefined ? {} : { 'Content-Type': 'application/json' } })).json() as Promise<T>;
}

/** An id for something that may be sent twice; the server writes it once. */
export const newId = () => (typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID().replaceAll('-', '') : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 14)}`);

/* ── files ── */

/** A phone photo is several megabytes; 1600 px is plenty to see a fault, and sends on a weak signal. */
async function lighter(file: File): Promise<File> {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type) || file.size < 600_000) return file;
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85));
    return blob && blob.size < file.size ? new File([blob], file.name.replace(/\.\w+$/, '.jpg'), { type: 'image/jpeg' }) : file;
  } catch {
    return file;
  }
}
export async function uploadFile(file: File, hotelId: string | null): Promise<FileRef> {
  const form = new FormData();
  form.set('file', await lighter(file));
  if (hotelId) form.set('hotelId', hotelId);
  return ((await (await send('uploads', { method: 'POST', body: form })).json()) as { file: FileRef }).file;
}
export const fileBlob = async (id: string) => (await send(`uploads/${id}`, { method: 'GET' })).blob();
export async function openFile(file: FileRef): Promise<void> {
  // The tab has to open inside the click, or the browser blocks it.
  const inline = /^(image|video)\/|pdf$/.test(file.contentType);
  const tab = inline ? window.open('', '_blank') : null;
  try {
    const href = URL.createObjectURL(await fileBlob(file.id));
    if (tab) tab.location.href = href;
    else {
      const link = document.createElement('a');
      link.href = href;
      link.download = file.name;
      link.click();
    }
    setTimeout(() => URL.revokeObjectURL(href), 60_000);
  } catch (error) {
    tab?.close();
    throw error;
  }
}

/* ── reading ── */

export interface HotelQuery<T> { data: T | null; error: string | null; loading: boolean; reload: () => Promise<void> }

/** GET with the answer kept while it refreshes. A null path asks for nothing. */
export function useHotelQuery<T>(path: string | null): HotelQuery<T> {
  const [signedIn, setSignedIn] = useState(() => Boolean(auth.currentUser));
  const [state, setState] = useState<{ path: string; data: T | null; error: string | null } | null>(null);
  const latest = useRef(0);
  useEffect(() => auth.onAuthStateChanged((user) => setSignedIn(Boolean(user))), []);
  const run = useCallback(async () => {
    if (!path || !signedIn) return;
    const turn = ++latest.current;
    try {
      const data = await hotelGet<T>(path);
      if (turn === latest.current) setState({ path, data, error: null });
    } catch (error) {
      if (turn === latest.current) setState({ path, data: null, error: errorText(error, 'Could not load.') });
    }
  }, [path, signedIn]);
  useEffect(() => { void Promise.resolve().then(run); }, [run]);
  const current = state?.path === path ? state : null;
  return { data: current?.data ?? null, error: current?.error ?? null, loading: Boolean(path) && !current, reload: run };
}
