'use client';

/** The browser's side of /api/compliance: every call carries the signed-in user's token. */

import { useCallback, useEffect, useRef, useState } from 'react';
import { auth } from '@/lib/firebase';
import { viewAsHeaders } from '@/lib/view-as';
import type { FileRef } from '@/lib/compliance/types';
import type { bootstrap, orderDetail } from '@/lib/compliance/server/setup';
import type { dashboard, PackView, PersonRow } from '@/lib/compliance/server/packs';
import type { employeeList, personDetail } from '@/lib/compliance/server/people';

export type { PackView, PersonRow };
export type Bootstrap = Awaited<ReturnType<typeof bootstrap>>;
export type OrderDetail = Awaited<ReturnType<typeof orderDetail>>;
export type DeploymentRow = OrderDetail['deployments'][number];
export type Dashboard = Awaited<ReturnType<typeof dashboard>>;
export type DashboardCard = Dashboard['cards'][number];
export type EmployeeOption = Awaited<ReturnType<typeof employeeList>>['employees'][number];
export type PersonDetail = Awaited<ReturnType<typeof personDetail>>['person'];

export class ComplianceApiError extends Error {
  readonly status: number;
  /** What is wrong with each field, by its path in the request. */
  readonly fields: Record<string, string>;
  constructor(message: string, status: number, fields: Record<string, string> = {}) {
    super(message);
    this.name = 'ComplianceApiError';
    this.status = status;
    this.fields = fields;
  }
}
export const errorText = (error: unknown) => (error instanceof Error && error.message ? error.message : 'Something went wrong. Try again.');

async function send(path: string, init: RequestInit = {}): Promise<Response> {
  const user = auth.currentUser;
  if (!user) throw new ComplianceApiError('You are signed out. Sign in again.', 401);
  const response = await fetch(`/api/compliance/${path}`, { ...init, cache: 'no-store', headers: { ...(init.headers as Record<string, string>), Authorization: `Bearer ${await user.getIdToken()}`, ...viewAsHeaders() } });
  if (response.ok) return response;
  const payload = (await response.json().catch(() => ({}))) as { error?: string; fields?: Record<string, string> };
  throw new ComplianceApiError(payload.error || `The request failed (${response.status}).`, response.status, payload.fields);
}

export const apiGet = async <T,>(path: string) => (await send(path)).json() as Promise<T>;
export const apiSend = async <T,>(method: 'POST' | 'PATCH' | 'DELETE', path: string, body?: unknown) =>
  (await send(path, { method, ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } }) })).json() as Promise<T>;

export async function uploadPackFile(packId: string, itemKey: string, file: File): Promise<FileRef> {
  const form = new FormData();
  form.set('itemKey', itemKey);
  form.set('file', file);
  return ((await (await send(`packs/${packId}/files`, { method: 'POST', body: form })).json()) as { file: FileRef }).file;
}

const saveBlob = (blob: Blob, name: string) => {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
};
export const downloadFile = async (file: Pick<FileRef, 'id' | 'name'>) => saveBlob(await (await send(`files/${file.id}`)).blob(), file.name);
export const downloadZip = async (packId: string, name: string) => saveBlob(await (await send(`packs/${packId}/zip`)).blob(), `${name}.zip`);

interface Answer<T> { path: string | null; data: T | null; error: string | null }
async function read<T>(path: string): Promise<Answer<T>> {
  try { return { path, data: await apiGet<T>(path), error: null }; } catch (error) { return { path, data: null, error: errorText(error) }; }
}

/** Loads a path, and again when it changes or `reload` is called. A slower earlier answer never replaces a later one. */
export function useLoad<T>(path: string | null) {
  const [state, setState] = useState<Answer<T>>({ path: null, data: null, error: null });
  const latest = useRef(0);
  useEffect(() => {
    if (!path) return;
    const turn = (latest.current += 1);
    void read<T>(path).then((answer) => { if (turn === latest.current) setState(answer); });
  }, [path]);
  const reload = useCallback(async () => {
    if (!path) return;
    const turn = (latest.current += 1);
    const answer = await read<T>(path);
    // A refresh that fails leaves what is on the screen rather than replacing it with an error.
    if (turn === latest.current) setState((now) => (answer.error && now.path === path && now.data ? now : answer));
  }, [path]);
  const setData = useCallback((data: T) => { latest.current += 1; setState({ path, data, error: null }); }, [path]);
  // An answer for another path (the month before the one now chosen) is not this one's.
  const mine = state.path === path;
  return { data: mine ? state.data : null, error: mine ? state.error : null, loading: Boolean(path) && !mine, reload, setData };
}
