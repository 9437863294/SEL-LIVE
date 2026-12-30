/**
 * A month's attendance pasted from Excel: one person per line, found by number or exact name, with a
 * cell for each day. If the paste has the heading row of day numbers, the days are read from under
 * it; otherwise they are the first run of cells after the name that holds only attendance codes.
 *
 * Pure. A line that cannot be matched, or a cell that is not a code, is reported, never guessed.
 */

import { isDayMark, joinHalves, type DayCode } from './attendance.ts';
import { personFinder, type PastePerson } from './utr-paste.ts';

export interface PastedMonth { employeeId: string; codes: string[] }
export interface AttendancePaste { rows: PastedMonth[]; unmatched: string[]; unknown: string[] }

/** What site registers write for each. */
const SPELLINGS: Record<string, DayCode | 'HD'> = {
  P: 'P', PR: 'P', PRESENT: 'P', OD: 'P', A: 'A', AB: 'A', ABS: 'A', ABSENT: 'A', WO: 'WO', W: 'WO', OFF: 'WO', WOFF: 'WO', 'W/O': 'WO', 'W/OFF': 'WO', SUN: 'WO',
  H: 'H', PH: 'H', NH: 'H', FH: 'H', HO: 'H', L: 'L', CL: 'L', PL: 'L', EL: 'L', SL: 'L', LEAVE: 'L', HD: 'HD', HALF: 'HD', '1/2': 'HD', '½': 'HD', '0.5': 'HD',
};
/** The register's code for a pasted cell; null when it is not one. A dash or an empty cell is no mark. */
export function readMark(cell: string): string | null {
  const text = cell.toUpperCase().replace(/[\s.]+(?!5$)/g, '');
  if (!text || text === '-' || text === '–') return '';
  if (Object.hasOwn(SPELLINGS, text)) return SPELLINGS[text];
  const [first, second, more] = text.split('/').map((half) => SPELLINGS[half]);
  if (!first || !second || more) return null;
  const code = joinHalves(first, second);
  return isDayMark(code) ? code : null;
}

const isDayNumber = (cell: string, day: number) => /^\d{1,2}$/.test(cell.trim()) && Number(cell) === day;

export function readAttendancePaste(text: string, people: readonly PastePerson[], days: number): AttendancePaste {
  const find = personFinder(people);
  const lines = text.split(/\r?\n/).map((line) => line.split('\t').map((cell) => cell.trim())).filter((cells) => cells.some(Boolean));
  // The heading: 1, 2, 3 … as far as the month's last day.
  let heading = -1;
  for (const cells of lines) {
    const at = cells.findIndex((_, start) => Array.from({ length: days }, (_unused, day) => isDayNumber(cells[start + day] ?? '', day + 1)).every(Boolean));
    if (at >= 0) { heading = at; break; }
  }
  const rows = new Map<string, PastedMonth>();
  const unmatched: string[] = [];
  const unknown = new Set<string>();
  for (const cells of lines) {
    if (heading >= 0 && isDayNumber(cells[heading] ?? '', 1) && isDayNumber(cells[heading + 1] ?? '', 2)) continue;
    const { person, at } = find(cells);
    const run = (start: number) => Array.from({ length: days }, (_, day) => cells[start + day] ?? '');
    // Without a heading: the first cells after the name that all read as attendance, and with no more of it left over behind them.
    const more = (index: number) => Boolean(readMark(cells[index + days] ?? ''));
    const start = heading >= 0 ? heading : cells.findIndex((_, index) => index > at && run(index).every((cell) => readMark(cell) !== null) && run(index).some(Boolean) && !more(index));
    if (!person || start < 0) { unmatched.push(cells.filter(Boolean).join(' · ')); continue; }
    const codes = run(start).map((cell) => { const code = readMark(cell); if (code === null) unknown.add(cell); return code ?? ''; });
    if (codes.some(Boolean)) rows.set(person.id, { employeeId: person.id, codes });
    else unmatched.push(cells.filter(Boolean).join(' · '));
  }
  return { rows: [...rows.values()], unmatched, unknown: [...unknown] };
}
