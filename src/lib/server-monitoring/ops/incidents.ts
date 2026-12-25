/** An incident from the first sign to the lesson learnt. Its own thing: an alert that clears does not close it. */

export const STEPS = { new: 'New', investigating: 'Investigating', identified: 'Identified', fixing: 'Fix in progress', monitoring: 'Monitoring', resolved: 'Resolved' } as const;
export type IncidentStatus = keyof typeof STEPS;
export const PRIORITIES = { p1: 'P1 Critical', p2: 'P2 High', p3: 'P3 Medium', p4: 'P4 Low' } as const;
export type Priority = keyof typeof PRIORITIES;

export interface Entry {
  id: string;
  at: number;
  by: string;
  byId: string;
  kind: 'created' | 'status' | 'change' | 'note' | 'link' | 'reopened';
  text: string;
}
export const LINKS = { alerts: 'Alerts', errors: 'Errors', traces: 'Traces', deployments: 'Deployments', logs: 'Log searches' } as const;
export type LinkKind = keyof typeof LINKS;

export interface Incident {
  id: string;
  number: number;
  title: string;
  description: string;
  status: IncidentStatus;
  priority: Priority;
  service: string;
  module: string;
  owner: { id: string; name: string } | null;
  team: string;
  startedAt: number;
  createdAt: number;
  createdBy: string;
  updatedAt: number;
  resolvedAt: number | null;
  reopened: number;
  links: Record<LinkKind, string[]>;
  summary: string;
  rootCause: string;
  prevention: string;
  timeline: Entry[];
}

const TEXTS = { title: 150, description: 2000, service: 63, module: 60, team: 80, summary: 2000, rootCause: 2000, prevention: 2000 } as const;
type TextField = keyof typeof TEXTS;
const NAMES: Record<TextField | 'startedAt', string> = { title: 'the title', description: 'what happened', service: 'the service', module: 'the module', team: 'the team', summary: 'the resolution', rootCause: 'the root cause', prevention: 'the preventive action', startedAt: 'the start' };
export type IncidentInput = Partial<Record<TextField, string>> & { status?: IncidentStatus; priority?: Priority; owner?: string | null; startedAt?: number; note?: string; link?: { kind: LinkKind; value: string }; unlink?: { kind: LinkKind; value: string } };

const LINK_VALUES: Record<LinkKind, RegExp> = { alerts: /^[\w.~-]{3,300}$/, errors: /^[\w.~-]{10,300}$/, traces: /^[0-9a-f]{32}$/, deployments: /^[\w.-]{1,120}$/, logs: /^[^\s<>"]{1,1000}$/ };
const linkOf = (value: unknown): { kind: LinkKind; value: string } | null => {
  const { kind, value: text } = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>;
  return typeof kind === 'string' && Object.hasOwn(LINKS, kind) && typeof text === 'string' && LINK_VALUES[kind as LinkKind].test(text) ? { kind: kind as LinkKind, value: text } : null;
};

/** What may be written, or what is wrong with it. */
export function readIncident(raw: Record<string, unknown>, isNew: boolean, now: number): IncidentInput | string {
  const out: IncidentInput = {};
  for (const field of Object.keys(TEXTS) as TextField[]) {
    const value = raw[field];
    if (value === undefined) continue;
    if (typeof value !== 'string') return `Check ${NAMES[field]}.`;
    if (value.trim().length > TEXTS[field]) return `Keep ${NAMES[field]} to ${TEXTS[field].toLocaleString('en-IN')} characters.`;
    out[field] = value.trim();
  }
  if ((isNew || out.title !== undefined) && !out.title) return 'Enter a title.';
  if (raw.status !== undefined) {
    if (typeof raw.status !== 'string' || !Object.hasOwn(STEPS, raw.status)) return 'Choose a status.';
    out.status = raw.status as IncidentStatus;
  }
  if (raw.priority !== undefined) {
    if (typeof raw.priority !== 'string' || !Object.hasOwn(PRIORITIES, raw.priority)) return 'Choose a priority.';
    out.priority = raw.priority as Priority;
  }
  if (raw.owner !== undefined) {
    if (raw.owner !== null && !(typeof raw.owner === 'string' && /^[^/]{1,200}$/.test(raw.owner))) return 'Choose a person.';
    out.owner = raw.owner;
  }
  if (raw.startedAt !== undefined) {
    if (typeof raw.startedAt !== 'number' || !Number.isFinite(raw.startedAt) || raw.startedAt > now + 60_000 || raw.startedAt < now - 400 * 86_400_000) return 'Check the start: it must be in the past.';
    out.startedAt = raw.startedAt;
  }
  if (raw.note !== undefined) {
    if (typeof raw.note !== 'string' || !raw.note.trim()) return 'Write a note.';
    if (raw.note.length > 2000) return 'Keep the note to 2,000 characters.';
    out.note = raw.note.trim();
  }
  for (const key of ['link', 'unlink'] as const) {
    if (raw[key] === undefined) continue;
    const link = linkOf(raw[key]);
    if (!link) return 'Check the link: its kind and its ID.';
    out[key] = link;
  }
  return out;
}
/** Why it cannot be resolved yet. The lesson may follow; what was done may not. */
export const resolveProblem = (incident: Pick<Incident, 'summary'>, change: IncidentInput): string | null => (change.status === 'resolved' && !(change.summary ?? incident.summary) ? 'Write how it was resolved first.' : null);
