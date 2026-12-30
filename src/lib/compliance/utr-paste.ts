/**
 * Bank transaction IDs pasted from the bank's own sheet: one person per line, the cells in any order.
 * A line is matched by employee number, else by an exact name; whatever date it holds is the payment
 * date, and the remaining cell that looks like a transaction ID is taken.
 *
 * Pure. A line that cannot be matched is reported, never guessed.
 */

import { isIsoDate, pad } from './dates.ts';

export interface PastePerson { id: string; empId: string; name: string }
export interface PastedPayment { employeeId: string; utr: string; payDate: string }
export interface PasteResult { rows: PastedPayment[]; unmatched: string[] }

const key = (value: string) => value.toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();

/** `05-07-2026`, `5/7/26`, `05-Jul-2026` or `2026-07-05`: day first, as Indian banks write it. */
export function readDate(value: string): string {
  const text = value.trim();
  if (isIsoDate(text)) return text;
  const match = /^(\d{1,2})[-/. ](\d{1,2}|[A-Za-z]{3,9})[-/. ](\d{4}|\d{2})$/.exec(text);
  if (!match) return '';
  const names = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  const month = /^\d/.test(match[2]) ? Number(match[2]) : names.indexOf(match[2].slice(0, 3).toLowerCase()) + 1;
  const iso = `${match[3].length === 2 ? `20${match[3]}` : match[3]}-${pad(month)}-${pad(Number(match[1]))}`;
  return isIsoDate(iso) ? iso : '';
}

/** Letters and digits with at least one digit, long enough not to be a serial number. */
const looksLikeId = (value: string) => /^[A-Za-z0-9/-]{8,60}$/.test(value) && /\d/.test(value);

/** Whose line this is: the cell holding their number, else their exact name. */
export function personFinder(people: readonly PastePerson[]) {
  const byNumber = new Map(people.map((person) => [key(person.empId), person]));
  const names = new Map<string, PastePerson | null>();
  // Two people with one name cannot be told apart by it.
  for (const person of people) names.set(key(person.name), names.has(key(person.name)) ? null : person);
  return (cells: readonly string[]): { person: PastePerson | undefined; at: number } => {
    const numbered = cells.findIndex((cell) => byNumber.has(key(cell)));
    const at = numbered >= 0 ? numbered : cells.findIndex((cell) => names.get(key(cell)));
    return { at, person: at < 0 ? undefined : byNumber.get(key(cells[at])) ?? names.get(key(cells[at])) ?? undefined };
  };
}

export function readPaste(text: string, people: readonly PastePerson[]): PasteResult {
  const find = personFinder(people);
  const numbers = new Set(people.map((person) => key(person.empId)));
  const rows = new Map<string, PastedPayment>();
  const unmatched: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const cells = line.split('\t').length > 1 ? line.split('\t') : line.split(/,|;|\s{2,}/);
    const values = cells.map((cell) => cell.trim()).filter(Boolean);
    if (!values.length) continue;
    const { person, at } = find(values);
    const rest = values.filter((_, index) => index !== at);
    const payDate = rest.map(readDate).find(Boolean) ?? '';
    const ids = rest.filter((value) => looksLikeId(value) && !readDate(value) && !numbers.has(key(value)));
    // An account number and a UTR both look like IDs: the UTR has letters, or is the last of them.
    const utr = ids.find((value) => /[A-Za-z]/.test(value)) ?? ids.at(-1) ?? '';
    if (person && (utr || payDate)) rows.set(person.id, { employeeId: person.id, utr, payDate });
    else unmatched.push(line.trim());
  }
  return { rows: [...rows.values()], unmatched };
}
