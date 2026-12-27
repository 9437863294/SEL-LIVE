/**
 * Who a comment mentions: the "@Name" in its text, read back into people.
 *
 * Names overlap — "@Amit Dash" begins with "@Amit Das" — so looking for each name in the text told both.
 * Here every "@" is read once, against the longest name that fits, and the name must end where the
 * word ends.
 *
 * Pure: the comment box and the test suite use the same reading.
 */

export interface Mentionable {
  id: string;
  name: string;
}

/** Letters, their marks, digits and underscore: what a word is made of, in any script. */
const WORD = '\\p{L}\\p{M}\\p{N}_';

const words = (name: string) => name.trim().split(/\s+/).filter(Boolean);
/** A name as compared: capitals and the width of the spaces do not make another person. */
const nameKey = (name: string) => words(name).join(' ').toLowerCase();
const escaped = (word: string) => word.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&');

/**
 * The ids of the people mentioned, in the order they appear, each once. Two people can have the same
 * name: `picked` — those chosen from the list, in order — says which of them was meant. A shared name
 * typed by hand, with nobody picked, goes to all who have it: better one told too many than the one
 * asked for not told.
 */
export function mentionedUsers(text: string, users: readonly Mentionable[], picked: readonly string[] = []): string[] {
  const byName = new Map<string, string[]>();
  for (const user of users) {
    const key = nameKey(user.name);
    if (key) byName.set(key, [...(byName.get(key) ?? []), user.id]);
  }
  if (!byName.size || !text.includes('@')) return [];

  // Longest first: the first alternative that ends at a word end is the one taken. The character before
  // the "@" is part of the match (an e-mail address is no mention) — older iPhones refuse a lookbehind.
  const names = [...byName.keys()].sort((a, b) => b.length - a.length).map((key) => words(key).map(escaped).join('\\s+'));
  const mention = new RegExp(`(?:^|[^${WORD}])@(${names.join('|')})(?![${WORD}])`, 'giu');
  const counts = new Map<string, number>();
  for (const match of text.matchAll(mention)) {
    const key = nameKey(match[1]);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }

  const found: string[] = [];
  for (const [key, count] of counts) {
    const ids = byName.get(key) ?? [];
    // Named once but picked twice: the first pick was taken out of the text again, so the last ones count.
    const chosen = ids.length > 1 ? picked.filter((id) => ids.includes(id)).slice(-count) : [];
    found.push(...(chosen.length ? chosen : ids));
  }
  return [...new Set(found)];
}
