/**
 * A month's attendance pasted from Excel: one person per line, found by number or exact name, with a
 * cell for each day. If the paste has the heading row of day numbers (all of them, or part of the
 * month), the days are read from under it; otherwise they are the first run of cells after the name
 * that holds only attendance codes.
 *
 * Pure. A line that cannot be matched, or a cell that is not a code, is reported, never guessed.
 */

import { isDayMark, joinHalves, type DayCode } from './attendance.ts';
import { personFinder, type PastePerson } from './utr-paste.ts';

export interface PastedMonth { employeeId: string; codes: string[] }
export interface AttendancePaste {
  rows: PastedMonth[];
  unmatched: string[];
  /** Without the heading, these could start on more than one day. */
  unclear: string[];
  /** Cells that are not attendance codes. */
  unknown: string[];
}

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

/** The heading row: where its longest run of day numbers starts, on which day, and how many there are. */
function dayHeading(cells: readonly string[], days: number): { at: number; day: number; length: number } | null {
  const number = (cell: string | undefined) => (cell && /^\d{1,2}$/.test(cell) ? Number(cell) : 0);
  let best: { at: number; day: number; length: number } | null = null;
  for (let at = 0; at < cells.length; at += 1) {
    const day = number(cells[at]);
    if (!day || day > days) continue;
    let length = 1;
    while (day + length <= days && number(cells[at + length]) === day + length) length += 1;
    if (length >= 3 && length > (best?.length ?? 0)) best = { at, day, length };
  }
  return best;
}

export function readAttendancePaste(text: string, people: readonly PastePerson[], days: number): AttendancePaste {
  const find = personFinder(people);
  const lines = text.split(/\r?\n/).map((line) => line.split('\t').map((cell) => cell.trim())).filter((cells) => cells.some(Boolean));
  const headingLine = lines.findIndex((cells) => !find(cells).person && dayHeading(cells, days));
  const heading = headingLine < 0 ? null : dayHeading(lines[headingLine], days);
  const rows = new Map<string, PastedMonth>();
  const unmatched: string[] = [];
  const unclear: string[] = [];
  const unknown = new Set<string>();
  lines.forEach((cells, line) => {
    if (line === headingLine) return;
    const shown = cells.filter(Boolean).join(' · ');
    const { person, at } = find(cells);
    if (!person) { unmatched.push(shown); return; }
    let read: string[];
    if (heading) read = Array.from({ length: days }, (_, index) => (index + 1 >= heading.day && index + 1 < heading.day + heading.length ? cells[heading.at + index + 1 - heading.day] ?? '' : ''));
    else {
      const run = (start: number) => Array.from({ length: days }, (_, day) => cells[start + day] ?? '');
      // The first cells after the name that all read as attendance, with no more of it left over behind them.
      const start = cells.findIndex((_, index) => index > at && run(index).every((cell) => readMark(cell) !== null) && run(index).some(Boolean) && !readMark(cells[index + days] ?? ''));
      if (start < 0) { unmatched.push(shown); return; }
      // An empty first cell is day 1 only when the days fill the line exactly; it could as well be an empty column.
      if (!cells[start] && cells.length !== start + days) { unclear.push(shown); return; }
      read = run(start);
    }
    const codes = read.map((cell) => { const code = readMark(cell); if (code === null) unknown.add(cell); return code ?? ''; });
    if (codes.some(Boolean)) rows.set(person.id, { employeeId: person.id, codes });
    else unmatched.push(shown);
  });
  return { rows: [...rows.values()], unmatched, unclear, unknown: [...unknown] };
}
