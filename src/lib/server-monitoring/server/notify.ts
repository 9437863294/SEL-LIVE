import 'server-only';

/** Ways out for an alert: in the app (and with it the phone), by email, and to a chat or another system. */

import { lookup } from 'node:dns/promises';
import { BlockList } from 'node:net';

import { sendEmail } from '@/lib/mail';
import { dispatchNotificationServer } from '@/lib/notifications-server';

import { MONITORING_COLLECTIONS as C } from '../collections';
import { ALERT_EVENTS, ALERT_SEVERITIES, alertTitle, figureText, type Alert, type AlertEvent } from '../ops/alerts';
import { moment } from '../format';
import { MONITORING_MODULE, MONITORING_ROOT } from '../permissions';
import type { Person } from '../ops/settings';
import { db } from './store';

export type HookKind = 'teams' | 'slack' | 'custom';
export const HOOK_KINDS: Record<HookKind, string> = { teams: 'Microsoft Teams', slack: 'Slack', custom: 'Other system' };
/** The address of a hook is a secret of its own: whoever has it can write there. It is stored apart and never sent back. */
export interface Hook {
  id: string;
  kind: HookKind;
  name: string;
  url: string;
}
export type HookView = Omit<Hook, 'url'> & { host: string };

const hooksRef = () => db().collection(C.settings).doc('hooks');
export const readHooks = async (): Promise<Hook[]> => ((await hooksRef().get()).data()?.hooks as Hook[] | undefined) ?? [];
export const viewHook = ({ url, ...hook }: Hook): HookView => ({ ...hook, host: new URL(url).hostname });

const HOSTS: Record<Exclude<HookKind, 'custom'>, RegExp> = { teams: /\.(?:webhook\.office\.com|logic\.azure\.com|api\.powerplatform\.com)$/, slack: /^hooks\.slack\.com$/ };
/** Names only, and none that point inside: a hook must not be a way to reach what only the server can. */
const OUTSIDE = /^(?!localhost$)(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/;
const INSIDE = /(?:^|\.)(?:internal|local|localhost|lan|intranet|home|corp)$|(?:^|\.)(?:nip\.io|sslip\.io|localtest\.me)$/;

export function hookProblem(kind: unknown, name: unknown, url: unknown): string | null {
  if (typeof kind !== 'string' || !Object.hasOwn(HOOK_KINDS, kind)) return 'Choose Teams, Slack or another system.';
  if (typeof name !== 'string' || !name.trim() || name.trim().length > 60) return 'Give the channel a name of up to 60 characters.';
  let address: URL;
  try {
    address = new URL(String(url ?? '').trim());
  } catch {
    return 'Enter the whole address, beginning with https://.';
  }
  const host = address.hostname.toLowerCase();
  if (address.protocol !== 'https:' || address.username || address.password || (address.port && address.port !== '443')) return 'The address must begin with https:// and hold no user or port.';
  if (kind !== 'custom' && !HOSTS[kind as 'teams' | 'slack'].test(host)) return `This is not an address of ${HOOK_KINDS[kind as HookKind]}.`;
  return OUTSIDE.test(host) && !INSIDE.test(host) ? null : 'The address must be a public one.';
}
export async function saveHooks(change: { add?: Omit<Hook, 'id'>; remove?: string }, now: number): Promise<Hook[]> {
  return db().runTransaction(async (transaction) => {
    const held = ((await transaction.get(hooksRef())).data()?.hooks as Hook[] | undefined) ?? [];
    const hooks = [...held.filter((hook) => hook.id !== change.remove), ...(change.add ? [{ id: `h${now.toString(36)}`, ...change.add }] : [])].slice(0, 10);
    transaction.set(hooksRef(), { hooks, updatedAt: now });
    return hooks;
  });
}

const site = () => (process.env.APP_BASE_URL || 'https://seltech.store').replace(/\/$/, '');
const escape = (value: string) => value.replace(/[&<>"']/g, (sign) => `&#${sign.charCodeAt(0)};`);

export interface Message {
  title: string;
  lines: string[];
  link: string;
}
export function messageOf(alert: Alert, event: AlertEvent): Message {
  const figure = figureText(alert.type, event === 'recovered' ? alert.worst : alert.value);
  const lasted = alert.clearedAt ? Math.max(1, Math.round((alert.clearedAt - alert.openedAt) / 60_000)) : null;
  return {
    title: event === 'opened' ? alertTitle(alert) : `${ALERT_EVENTS[event]}: ${alertTitle(alert)}`,
    lines: [
      event === 'recovered' && alert.closed ? `Closed. ${alert.closed}` : event === 'recovered' ? `It is over after ${lasted} ${lasted === 1 ? 'minute' : 'minutes'}.${figure ? ` At the worst: ${figure}.` : ''}` : figure ? `${figure}, against a limit of ${figureText(alert.type, alert.threshold)}.` : '',
      event === 'recovered' ? '' : alert.detail,
      event === 'escalated' ? 'Nobody has acknowledged it yet.' : '',
      `${ALERT_SEVERITIES[alert.severity]}, since ${moment(alert.openedAt)}.`,
    ].filter(Boolean),
    link: `${MONITORING_ROOT}/alerts?alert=${encodeURIComponent(alert.id)}`,
  };
}

const NOTICE = { info: 'INFO', warning: 'WARNING', critical: 'CRITICAL' } as const;

/** A public name can still lead inside. */
async function leadsOutside(host: string): Promise<boolean> {
  const found = await lookup(host, { all: true }).catch(() => []);
  const blocked = new BlockList();
  for (const [net, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.168.0.0', 16]] as const) blocked.addSubnet(net, bits, 'ipv4');
  for (const [net, bits] of [['::', 127], ['fc00::', 7], ['fe80::', 10], ['::ffff:0:0', 96]] as const) blocked.addSubnet(net, bits, 'ipv6');
  return found.length > 0 && found.every(({ address, family }) => !blocked.check(address, family === 6 ? 'ipv6' : 'ipv4'));
}
let resolves = leadsOutside;
/** Tests have no names to look up. */
export const setResolver = (next: ((host: string) => Promise<boolean>) | null): void => {
  resolves = next ?? leadsOutside;
};

/** Sends once. Throws when it did not go out. */
export async function deliver(channel: string, message: Message, alert: Alert, event: AlertEvent, people: readonly Person[], hooks: readonly Hook[]): Promise<void> {
  if (channel === 'app') {
    const sent = await dispatchNotificationServer({ userIds: people.map((person) => person.id) }, { type: 'system', title: message.title, body: message.lines.join(' '), module: MONITORING_MODULE, severity: event === 'recovered' ? 'INFO' : NOTICE[alert.severity], itemId: alert.id, link: message.link });
    if (!sent) throw new Error('The notification reached nobody.');
    return;
  }
  if (channel === 'email') {
    const users = await db().getAll(...people.map((person) => db().collection('users').doc(person.id)));
    const to = users.map((user) => user.data()).filter((user) => user && user.status !== 'Inactive' && typeof user.email === 'string' && user.email).map((user) => user!.email as string);
    if (!to.length) throw new Error('None of the recipients has an email address.');
    const text = `${message.lines.join('\n')}\n\n${site()}${message.link}`;
    const result = await sendEmail({ to, subject: `[SEL Live] ${message.title}`, text, html: `<h2 style="font:600 18px sans-serif">${escape(message.title)}</h2>${message.lines.map((line) => `<p style="font:14px sans-serif">${escape(line)}</p>`).join('')}<p style="font:14px sans-serif"><a href="${escape(site() + message.link)}">Open the alert</a></p>` });
    // It does not throw, it says so.
    if ((result as { success?: boolean } | undefined)?.success === false) throw new Error('The email could not be sent. Check the mail account of the app.');
    return;
  }
  const hook = hooks.find((item) => `hook-${item.id}` === channel);
  if (!hook) throw new Error('This channel was removed.');
  // Looked at again: an address stored long ago is held to today's rules.
  const problem = hookProblem(hook.kind, hook.name, hook.url);
  if (problem) throw new Error(problem);
  if (!(await resolves(new URL(hook.url).hostname))) throw new Error('The address does not lead to a public server.');
  const text = `${message.title}\n${message.lines.join('\n')}\n${site()}${message.link}`;
  const body =
    hook.kind === 'custom'
      ? { event, id: alert.id, type: alert.type, target: alert.target, severity: alert.severity, value: alert.value, threshold: alert.threshold, openedAt: new Date(alert.openedAt).toISOString(), clearedAt: alert.clearedAt && new Date(alert.clearedAt).toISOString(), text, link: site() + message.link }
      : hook.kind === 'slack'
        ? { text }
        : { type: 'message', attachments: [{ contentType: 'application/vnd.microsoft.card.adaptive', content: { $schema: 'http://adaptivecards.io/schemas/adaptive-card.json', type: 'AdaptiveCard', version: '1.4', body: [{ type: 'TextBlock', size: 'Medium', weight: 'Bolder', wrap: true, text: message.title }, ...message.lines.map((line) => ({ type: 'TextBlock', wrap: true, text: line }))], actions: [{ type: 'Action.OpenUrl', title: 'Open the alert', url: site() + message.link }] } }] };
  const response = await fetch(hook.url, { method: 'POST', redirect: 'error', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(10_000) }).catch(() => null);
  // Its answer is not kept: it is somebody else's text.
  if (!response?.ok) throw new Error(response ? `${HOOK_KINDS[hook.kind]} answered with ${response.status}.` : `${HOOK_KINDS[hook.kind]} could not be reached.`);
}
