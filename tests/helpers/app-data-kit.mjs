// Made-up records for the App Assistant's sources. The reader hands back only the fields a source asked for,
// so a source that forgets to read a field fails here and not in front of somebody.
import { dataViewer } from '../../src/lib/app-data/viewer.ts';

const pick = (data, fields) => {
  const out = {};
  for (const field of fields) {
    const parts = field.split('.');
    let from = data;
    for (const part of parts) from = from && typeof from === 'object' ? from[part] : undefined;
    if (from === undefined) continue;
    let to = out;
    for (const part of parts.slice(0, -1)) to = to[part] ??= {};
    to[parts.at(-1)] = from;
  }
  return out;
};

/** `reader({ 'loans/l1': {...}, 'loans/l1/emis/e1': {...} })` */
export function reader(docs) {
  const entries = Object.entries(docs).map(([path, data]) => ({ path, id: path.split('/').at(-1), data }));
  const asked = [];
  const give = (list, fields) => list.map((doc) => ({ ...doc, data: pick(doc.data, fields) }));
  return {
    asked,
    all: async (collection, fields) => { asked.push([collection, fields]); return give(entries.filter((doc) => doc.path.split('/').length === 2 && doc.path.startsWith(`${collection}/`)), fields); },
    recent: async (collection, fields, dateField, from) => { asked.push([collection, fields]); return give(entries.filter((doc) => doc.path.split('/').length === 2 && doc.path.startsWith(`${collection}/`) && typeof doc.data[dateField] === 'string' && doc.data[dateField] >= from), fields); },
    group: async (name, fields) => { asked.push([name, fields]); return give(entries.filter((doc) => doc.path.split('/').length > 2 && doc.path.split('/').at(-2) === name), fields); },
    one: async (path) => entries.find((doc) => doc.path === path) ?? null,
  };
}

/** `viewer({ 'Insurance.Personal Insurance': ['View'] }, { userId: 'u2' })` */
export const viewer = (permissions = {}, over = {}) => dataViewer({ userId: 'u1', organizationId: 'default', permissions, ...over });

/** The rows of a source this person may see: null when they may not ask at all. */
export async function seen(source, who, read, today = '2026-12-26') {
  if (!source.open(who)) return null;
  const rows = await source.load(read, today);
  const mine = await source.visible(who, read);
  return rows.filter(mine);
}
