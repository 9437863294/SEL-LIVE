'use client';

/**
 * HR's browser calls for the candidate document portal (src/lib/hr-document-portal.ts). Every write
 * goes through a server route: the link, the requested documents and the files are written with
 * the Admin SDK after the route checks the caller's Pre-Joining permission, so nothing here depends
 * on Firestore or Storage rules. Each call returns `{ ok, error }` rather than throwing, with the
 * error already written for a person.
 */

import { auth } from './firebase';
import {
  documentFileRoute,
  type CandidateDocumentPortal,
  type DocumentEmailRequest,
  type DocumentFileRemoveRequest,
  type DocumentItemRequest,
  type DocumentLinkRequest,
  type DocumentUploadResult,
} from './hr-document-portal';

export type PortalCallResult<T = Record<string, never>> = ({ ok: true } & T) | { ok: false; error: string };

async function authHeader(): Promise<Record<string, string> | null> {
  const user = auth.currentUser;
  return user ? { Authorization: `Bearer ${await user.getIdToken()}` } : null;
}

async function errorOf(response: Response, fallback: string): Promise<string> {
  const data = (await response.json().catch(() => ({}))) as { error?: unknown };
  return typeof data.error === 'string' && data.error ? data.error : `${fallback} (the server answered ${response.status}).`;
}

async function postJson<T>(path: string, body: unknown, fallback: string): Promise<PortalCallResult<T>> {
  try {
    const header = await authHeader();
    if (!header) return { ok: false, error: 'Your session expired. Sign in again and retry.' };
    const response = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...header },
      body: JSON.stringify(body),
    });
    if (!response.ok) return { ok: false, error: await errorOf(response, fallback) };
    const data = (await response.json().catch(() => ({}))) as T;
    return { ok: true, ...data };
  } catch {
    return { ok: false, error: `${fallback}. Check the connection and retry.` };
  }
}

/** Creates, regenerates, closes, reopens or updates the candidate's upload link. */
export const requestDocumentLink = (input: DocumentLinkRequest) =>
  postJson<{ portal: CandidateDocumentPortal; url: string; seeded?: number }>('/api/hr/documents/link', input, 'The upload link could not be changed');

/** Emails the candidate their upload link (creating it first if none is open). */
export const emailDocumentLink = (input: DocumentEmailRequest) =>
  postJson<{ to: string; url: string; note?: string }>('/api/hr/documents/email', input, 'The email could not be sent');

/** Adds, edits or removes a requested document. */
export const saveDocumentItem = (input: DocumentItemRequest) =>
  postJson<{ documentId: string }>('/api/hr/documents/items', input, 'The document could not be saved');

/** Removes one file of a document. */
export const removeDocumentFile = (input: Omit<DocumentFileRemoveRequest, 'token'>) =>
  postJson<{ fileCount: number }>('/api/hr/documents/files', input, 'The file could not be removed');

/** Uploads files to a document on the candidate's behalf. */
export async function uploadDocumentFiles(documentId: string, files: readonly File[]): Promise<PortalCallResult<Omit<DocumentUploadResult, 'ok'>>> {
  try {
    const header = await authHeader();
    if (!header) return { ok: false, error: 'Your session expired. Sign in again and retry.' };
    const form = new FormData();
    form.set('documentId', documentId);
    for (const file of files) form.append('file', file, file.name);
    const response = await fetch('/api/hr/documents/upload', { method: 'POST', headers: header, body: form });
    if (!response.ok) return { ok: false, error: await errorOf(response, 'The file could not be uploaded') };
    const data = (await response.json()) as DocumentUploadResult;
    return { ok: true, documentId: data.documentId, files: data.files, fileCount: data.fileCount };
  } catch {
    return { ok: false, error: 'The file could not be uploaded. Check the connection and retry.' };
  }
}

/**
 * Opens one uploaded file: PDFs and images in a new tab, Word files as a download. The tab is
 * opened before the fetch so the browser does not treat it as a pop-up.
 */
export async function openDocumentFile(documentId: string, file: { id: string; fileName: string; contentType?: string }): Promise<void> {
  const viewable = !file.contentType || file.contentType === 'application/pdf' || file.contentType.startsWith('image/');
  const tab = viewable ? window.open('', '_blank') : null;
  try {
    const header = await authHeader();
    if (!header) throw new Error('Your session expired. Sign in again and retry.');
    const response = await fetch(documentFileRoute(documentId, file.id), { headers: header, cache: 'no-store' });
    if (!response.ok) throw new Error(await errorOf(response, 'The file could not be opened'));
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    if (tab && (blob.type === 'application/pdf' || blob.type.startsWith('image/'))) {
      tab.opener = null;
      tab.location.href = url;
    } else {
      tab?.close();
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = file.fileName || 'document';
      anchor.click();
    }
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch (error) {
    tab?.close();
    throw error;
  }
}
