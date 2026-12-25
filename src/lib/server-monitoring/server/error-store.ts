import 'server-only';

/**
 * One document per kind of error. The collection writes what was seen; people write status, assignee
 * and notes. Neither writes the other's fields, except that a resolved error seen again is opened.
 */

import { COUNTS_KEPT_MS, replaceHours, reopens, type ErrorGroup } from '../app/errors';
import { moduleOf } from '../app/modules';
import { MONITORING_COLLECTIONS as C } from '../collections';
import type { MonitoringSettings } from '../settings';
import { hourKeyOf } from '../time';
import type { AppService } from './app-collector';
import { db } from './store';

export const errorId = (service: string, fingerprint: string): string => `${service}~${fingerprint}`;
export const errorRef = (id: string) => db().collection(C.errors).doc(id);

/** `counts` is kept as text: as a map, every hour of every error would be an index entry. */
export const readGroup = (data: FirebaseFirestore.DocumentData): ErrorGroup => ({ ...(data as ErrorGroup), counts: JSON.parse(data.counts ?? '{}'), notes: data.notes ?? [] });

export async function storeErrors(project: string, service: AppService, hours: readonly number[], settings: MonitoringSettings, now: number): Promise<number> {
  const kept = new Set(hours);
  const samples = [...service.samples.values()].filter((sample) => hours.some((hour) => service.stretches.get(hour)?.errors[sample.fingerprint]));
  const oldest = hourKeyOf(now - COUNTS_KEPT_MS);
  for (let i = 0; i < samples.length; i += 100) {
    const part = samples.slice(i, i + 100);
    const documents = await db().getAll(...part.map((sample) => errorRef(errorId(service.id, sample.fingerprint))));
    const batch = db().batch();
    part.forEach((sample, index) => {
      const held = documents[index].exists ? readGroup(documents[index].data()!) : null;
      const tallies = [...service.stretches].flatMap(([hour, parts]) => (kept.has(hour) && parts.errors[sample.fingerprint] ? [{ hour, tally: parts.errors[sample.fingerprint] }] : []));
      const { counts, older } = replaceHours(held ?? { counts: {}, older: [0, 0] }, hours.map((hour) => {
        const tally = tallies.find((item) => item.hour === hour)?.tally;
        return [hourKeyOf(hour), tally ? [tally.n, tally.requests] : null];
      }), oldest);
      const first = Math.min(...tallies.map(({ tally }) => tally.first));
      const last = Math.max(...tallies.map(({ tally }) => tally.last));
      const newest = !held || last >= held.lastSeen;
      const again = held !== null && reopens(held, last, sample.revision, settings.reopenErrors);
      batch.set(
        errorRef(errorId(service.id, sample.fingerprint)),
        {
          counts: JSON.stringify(counts),
          older,
          firstSeen: Math.min(first, held?.firstSeen ?? Infinity),
          lastSeen: Math.max(last, held?.lastSeen ?? 0),
          ...(newest ? { type: sample.type, text: sample.text, stack: sample.stack, method: sample.method, source: sample.source, lastRevision: sample.revision, trace: sample.trace } : {}),
          ...(!held || first < held.firstSeen ? { firstRevision: sample.revision } : {}),
          ...(held ? {} : { id: errorId(service.id, sample.fingerprint), project, service: service.id, fingerprint: sample.fingerprint, route: sample.route, module: sample.route ? moduleOf(sample.route) : '', status: 'open', assignee: null, notes: [], resolvedAt: null, resolvedRevision: null, reopened: 0, reopenedAt: null }),
          ...(again ? { status: 'open', reopened: held.reopened + 1, reopenedAt: last } : {}),
        },
        { merge: true },
      );
    });
    await batch.commit();
  }
  return samples.length;
}

export async function removeOldErrors(before: number, limit: number): Promise<number> {
  const { docs } = await db().collection(C.errors).where('lastSeen', '<', before).limit(limit).get();
  if (!docs.length) return 0;
  const batch = db().batch();
  for (const document of docs) batch.delete(document.ref);
  await batch.commit();
  return docs.length;
}
