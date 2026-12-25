import 'server-only';

/** Incidents, each one document with its whole story. Every change writes a line of that story. */

import { randomUUID } from 'node:crypto';

import { redactText } from '../app/redact';
import { MONITORING_COLLECTIONS as C } from '../collections';
import { alertTitle, type Alert } from '../ops/alerts';
import { LINKS, PRIORITIES, STEPS, resolveProblem, type Entry, type Incident, type IncidentInput, type LinkKind } from '../ops/incidents';
import { db } from './store';

export const incidentRef = (id: string) => db().collection(C.incidents).doc(id);
const counterRef = () => db().collection(C.checkpoints).doc('incidents');
const NO_LINKS: Record<LinkKind, string[]> = { alerts: [], errors: [], traces: [], deployments: [], logs: [] };
const SYSTEM = { id: 'system', name: 'Server Monitoring' };
type By = { id: string; name: string };
const entry = (kind: Entry['kind'], text: string, by: By, now: number): Entry => ({ id: randomUUID(), at: now, by: by.name, byId: by.id, kind, text });
const clean = (text: string) => redactText(text, { max: 2000 });

export async function createIncident(input: IncidentInput, owner: By | null, by: By, now: number, id = `i${randomUUID()}`): Promise<Incident> {
  return db().runTransaction(async (transaction) => {
    const held = await transaction.get(incidentRef(id));
    if (held.exists) return held.data() as Incident;
    const number = Number((await transaction.get(counterRef())).data()?.last ?? 0) + 1;
    const incident: Incident = {
      id,
      number,
      title: clean(input.title ?? ''),
      description: clean(input.description ?? ''),
      status: 'new',
      priority: input.priority ?? 'p3',
      service: input.service ?? '',
      module: input.module ?? '',
      owner,
      team: input.team ?? '',
      startedAt: input.startedAt ?? now,
      createdAt: now,
      createdBy: by.name,
      updatedAt: now,
      resolvedAt: null,
      reopened: 0,
      links: input.link ? { ...NO_LINKS, [input.link.kind]: [input.link.value] } : NO_LINKS,
      summary: '',
      rootCause: '',
      prevention: '',
      timeline: [entry('created', 'Incident opened', by, now)],
    };
    transaction.set(incidentRef(id), incident);
    transaction.set(counterRef(), { last: number });
    return incident;
  });
}

export async function incidentFromAlert(alert: Alert, now: number): Promise<void> {
  const incident = await createIncident({ title: alertTitle(alert).slice(0, 150), description: alert.detail, priority: alert.severity === 'critical' ? 'p1' : 'p2', service: alert.target.slice(0, 63), startedAt: alert.openedAt, link: { kind: 'alerts', value: alert.id } }, null, SYSTEM, now, `a~${alert.id}`);
  await db().collection(C.alerts).doc(alert.id).set({ incident: incident.id }, { merge: true });
}

const TEXT_NAMES = { title: 'Title', description: 'What happened', service: 'Service', module: 'Module', team: 'Team', summary: 'Resolution', rootCause: 'Root cause', prevention: 'Preventive action' } as const;
/** What was changed, for the audit trail; a string when it may not be; null when there is no such incident. */
export async function changeIncident(id: string, input: IncidentInput, owner: By | null | undefined, by: By, now: number): Promise<{ incident: Incident; changes: Record<string, { from: unknown; to: unknown }> } | string | null> {
  return db().runTransaction(async (transaction) => {
    const stored = (await transaction.get(incidentRef(id))).data() as Incident | undefined;
    if (!stored) return null;
    const problem = resolveProblem(stored, input);
    if (problem) return problem;
    const next: Incident = { ...stored, links: { ...NO_LINKS, ...stored.links } };
    const changes: Record<string, { from: unknown; to: unknown }> = {};
    const said: Entry[] = [];
    const say = (kind: Entry['kind'], text: string) => said.push(entry(kind, text, by, now));
    for (const field of Object.keys(TEXT_NAMES) as Array<keyof typeof TEXT_NAMES>) {
      const value = input[field];
      if (value === undefined || clean(value) === stored[field]) continue;
      next[field] = clean(value);
      changes[field] = { from: stored[field], to: next[field] };
      say('change', `${TEXT_NAMES[field]} changed`);
    }
    if (input.priority && input.priority !== stored.priority) {
      next.priority = input.priority;
      changes.priority = { from: PRIORITIES[stored.priority], to: PRIORITIES[input.priority] };
      say('change', `Priority: ${PRIORITIES[input.priority]}`);
    }
    if (input.startedAt !== undefined && input.startedAt !== stored.startedAt) {
      next.startedAt = input.startedAt;
      changes.startedAt = { from: stored.startedAt, to: input.startedAt };
      say('change', 'Start changed');
    }
    if (owner !== undefined && (owner?.id ?? null) !== (stored.owner?.id ?? null)) {
      next.owner = owner;
      changes.owner = { from: stored.owner?.name ?? null, to: owner?.name ?? null };
      say('change', owner ? `Owner: ${owner.name}` : 'Owner removed');
    }
    if (input.status && input.status !== stored.status) {
      const again = stored.status === 'resolved';
      next.status = input.status;
      next.resolvedAt = input.status === 'resolved' ? now : null;
      if (again) next.reopened += 1;
      changes.status = { from: STEPS[stored.status], to: STEPS[input.status] };
      say(again ? 'reopened' : 'status', again ? `Opened again: ${STEPS[input.status]}` : STEPS[input.status]);
    }
    if (input.link && !next.links[input.link.kind].includes(input.link.value)) {
      next.links = { ...next.links, [input.link.kind]: [...next.links[input.link.kind], input.link.value].slice(-50) };
      changes.link = { from: null, to: `${LINKS[input.link.kind]}: ${input.link.value}` };
      say('link', `${LINKS[input.link.kind]}: ${input.link.value.slice(0, 200)}`);
    }
    if (input.unlink) next.links = { ...next.links, [input.unlink.kind]: next.links[input.unlink.kind].filter((value) => value !== input.unlink!.value) };
    if (input.note) {
      changes.note = { from: null, to: clean(input.note) };
      say('note', clean(input.note));
    }
    if (!said.length && !input.unlink) return { incident: stored, changes };
    next.updatedAt = now;
    // The first line is how it began, and is kept whatever comes after.
    next.timeline = [...stored.timeline, ...said];
    if (next.timeline.length > 300) next.timeline = [next.timeline[0], ...next.timeline.slice(-299)];
    transaction.set(incidentRef(id), next);
    return { incident: next, changes };
  });
}
