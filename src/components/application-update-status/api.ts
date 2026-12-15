'use client';

/**
 * The browser side of /api/application-update-status: authenticated requests, the response shapes,
 * and downloads.
 */

import { auth } from '@/lib/firebase';
import { viewAsHeaders } from '@/lib/view-as';
import type { AuditRights } from '@/lib/audit/audit-permissions';
import type { Period } from '@/lib/audit/audit-time';
import type { AuditEvent, RangeStats } from '@/lib/audit/audit-types';

export class AuditApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'AuditApiError';
    this.status = status;
  }
}

const BASE = '/api/application-update-status';

async function headers(json = false): Promise<Record<string, string>> {
  const user = auth.currentUser;
  if (!user) throw new AuditApiError('Your session has expired. Please sign in again.', 401);
  return {
    Authorization: `Bearer ${await user.getIdToken()}`,
    ...viewAsHeaders(),
    ...(json ? { 'Content-Type': 'application/json' } : {}),
  };
}

async function readJson<T>(response: Response): Promise<T> {
  const body = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (!response.ok) throw new AuditApiError(body.error || 'The request failed. Please try again.', response.status);
  return body;
}

export async function auditGet<T>(path: string, params?: URLSearchParams, signal?: AbortSignal): Promise<T> {
  const query = params && params.toString() ? `?${params.toString()}` : '';
  return readJson<T>(await fetch(`${BASE}${path}${query}`, { headers: await headers(), signal, cache: 'no-store' }));
}

export async function auditSend<T>(path: string, method: 'POST' | 'PUT', body: unknown): Promise<T> {
  return readJson<T>(await fetch(`${BASE}${path}`, { method, headers: await headers(true), body: JSON.stringify(body) }));
}

/** Fetch a file from the API and hand it to the browser as a download. */
export async function auditDownload(path: string, params: URLSearchParams): Promise<{ rows: number; truncated: boolean }> {
  const response = await fetch(`${BASE}${path}?${params.toString()}`, { headers: await headers(), cache: 'no-store' });
  if (!response.ok) await readJson(response);
  const blob = await response.blob();
  const disposition = response.headers.get('Content-Disposition') ?? '';
  const name = /filename="([^"]+)"/.exec(disposition)?.[1] ?? 'application-activity';
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return { rows: Number(response.headers.get('X-Export-Rows') ?? 0), truncated: response.headers.get('X-Export-Truncated') === 'true' };
}

/* ── response shapes ─────────────────────────────────────────────────────────────────────────── */

export interface PersonInfo {
  name: string | null;
  employeeId: string | null;
  designation: string | null;
  department: string | null;
}

export interface ModuleInfo {
  id: string;
  name: string;
  permissionModule: string;
  route: string | null;
  registered: boolean;
}

export interface SummaryResponse {
  period: Period;
  stats: RangeStats;
  pending: string[];
  modules: ModuleInfo[];
  people: Record<string, PersonInfo>;
  departments: string[];
  reach: string;
  rights: AuditRights;
}

export interface EventsResponse {
  rows: AuditEvent[];
  nextCursor: string | null;
  scanned: number;
  partial: boolean;
  fallback: boolean;
  people: Record<string, PersonInfo>;
}

export interface RecordSummary {
  key: string;
  recordId: string | null;
  recordRef: string | null;
  module: string;
  events: number;
  firstAt: number;
  lastAt: number;
  lastAction: string;
  lastUserName: string | null;
  lastEventId: string;
  deleted: boolean;
}

export interface RecordsResponse {
  records: RecordSummary[];
  scanned: number;
  partial: boolean;
}

export interface EventResponse {
  event: AuditEvent | null;
  record: string | null;
  lifecycle: AuditEvent[];
  people: Record<string, PersonInfo>;
  canViewSensitive: boolean;
}

export interface CoverageResponse {
  totals: {
    modules: number;
    modulesWithActivity: number;
    pages: number;
    writingPages: number;
    auditedPages: number;
    pendingPages: number;
    pagesSeen: number;
    unmappedCollections: number;
    failuresLast30Days: number | null;
  };
  modules: Array<{
    id: string;
    name: string;
    route: string | null;
    pages: number;
    writingPages: number;
    auditedPages: number;
    pendingPages: number;
    eventsLast30Days: number;
  }>;
  pending: Array<{ route: string; file: string; module: string | null; collections: string[] }>;
  unmappedCollections: Array<{ name: string; pages: number }>;
  unregistered: Array<{ name: string; events: number }>;
  lastFailure: { at: number; stage: string; module: string | null; action: string | null; code: string | null; message: string | null } | null;
  lastEvent: { at: number; module: string; action: string; userName: string | null; id: string } | null;
  period: Period;
  countingDaysPending: number;
}

export interface SettingsResponse {
  settings: { sensitiveFields: string[]; updatedAt: number | null; updatedByName: string | null };
  defaults: { sensitiveFields: string[] };
}
