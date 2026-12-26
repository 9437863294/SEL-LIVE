'use client';

/**
 * Browser-side calls to `/api/app-assistant`. The Switch User header goes along, so an administrator
 * viewing as somebody gets the answers that person would get.
 */

import { auth } from '@/lib/firebase';
import { viewAsHeaders } from '@/lib/view-as';
import type { AppAssistantSettings, AssistantAnswer, AssistantTurn } from './assistant';

async function send(path: string, init: RequestInit): Promise<Response> {
  // A page opened directly asks before Firebase has restored the session.
  await auth.authStateReady();
  const user = auth.currentUser;
  if (!user) throw new Error('Your session has expired. Please sign in again.');
  const token = await user.getIdToken();
  return fetch(path, {
    ...init,
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, ...(init.headers ?? {}) },
  }).catch(() => {
    throw new Error('Could not reach the server. Check your connection and try again.');
  });
}

async function call<T>(path: string, init: RequestInit, failure: string): Promise<T> {
  const response = await send(path, init);
  const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) throw new Error(typeof data.error === 'string' ? data.error : failure);
  return data as T;
}

export interface AssistantStatus {
  /** This person has the assistant. Off, its button is not shown. */
  available: boolean;
  /** AI answers are switched on, and the server can give them. */
  ai: boolean;
  /** Answers may use the company's records, and this person has some to ask about. */
  records: boolean;
  /** Questions left today. */
  left: number;
}

export const fetchAssistantStatus = () =>
  call<AssistantStatus>('/api/app-assistant', { headers: viewAsHeaders() }, 'The assistant could not be loaded.');

const NOT_ANSWERED = 'Your question could not be answered. Try again.';

/**
 * Asks, calling `onStep` with what is being looked at while the answer is worked out. The server
 * sends one line of JSON for each step and a last one for the answer.
 */
export async function askAssistant(
  input: { question: string; history: AssistantTurn[]; page: string },
  onStep: (step: string) => void,
): Promise<AssistantAnswer & { left: number }> {
  const response = await send('/api/app-assistant', { method: 'POST', headers: viewAsHeaders(), body: JSON.stringify(input) });
  if (!response.ok || !response.body) {
    const data = (await response.json().catch(() => ({}))) as { error?: unknown };
    throw new Error(typeof data.error === 'string' ? data.error : NOT_ANSWERED);
  }
  const got: { answer?: AssistantAnswer & { left: number } } = {};
  const take = (line: string) => {
    if (!line.trim()) return;
    const said = JSON.parse(line) as { step?: string; answer?: AssistantAnswer & { left: number }; error?: string };
    if (said.error) throw new Error(said.error);
    if (said.step) onStep(said.step);
    if (said.answer) got.answer = said.answer;
  };
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let rest = '';
  for (;;) {
    const { done, value } = await reader.read().catch(() => {
      throw new Error('The connection was lost before the answer came. Try again.');
    });
    rest += decoder.decode(value, { stream: !done });
    const lines = rest.split('\n');
    rest = lines.pop() ?? '';
    lines.forEach(take);
    if (done) break;
  }
  take(rest);
  if (!got.answer) throw new Error(NOT_ANSWERED);
  return got.answer;
}

export interface AssistantSettingsReply {
  settings: AppAssistantSettings;
  /** Whether the server holds a Claude API key. */
  configured: boolean;
  /** The modules whose records it can read, by permission name and by the name on screen. */
  modules: { key: string; name: string }[];
}

export const fetchAssistantSettings = () =>
  call<AssistantSettingsReply>('/api/app-assistant/settings', {}, 'The settings could not be loaded.');

/** Sent to the window after a save, so the button in the header appears or goes without a reload. */
export const ASSISTANT_CHANGED = 'sel:app-assistant-changed';

export async function saveAssistantSettings(settings: AppAssistantSettings): Promise<AssistantSettingsReply> {
  const reply = await call<AssistantSettingsReply>('/api/app-assistant/settings', { method: 'PUT', body: JSON.stringify(settings) }, 'The settings could not be saved.');
  window.dispatchEvent(new Event(ASSISTANT_CHANGED));
  return reply;
}
