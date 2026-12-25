/**
 * All-day events as an iCalendar file (RFC 5545), for Outlook, Google Calendar and phones.
 *
 * Escaping, folding and CRLF endings all matter: Outlook refuses a file that gets one of them wrong,
 * and says nothing. Lines fold at 75 *octets*, not characters — "₹" and "—" are three bytes each —
 * and never inside a character. Dependency-free, so it is tested under Node.
 */

export interface IcsDayEvent {
  /** Stays the same from one export to the next, so importing again updates instead of duplicating. */
  uid: string;
  /** `YYYY-MM-DD` */
  date: string;
  summary: string;
  description?: string;
  category?: string;
  url?: string;
  /** Not certain yet: a planned cycle. */
  tentative?: boolean;
  cancelled?: boolean;
}

export const escapeIcsText = (value: string) =>
  value.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r\n|\r|\n/g, '\\n');

export function foldIcsLine(line: string): string {
  const encoder = new TextEncoder();
  const parts: string[] = [];
  let part = '';
  let size = 0;
  for (const character of line) {
    const bytes = encoder.encode(character).length;
    // A continuation line begins with a space, which counts towards its 75.
    if (size + bytes > 75) {
      parts.push(part);
      part = ' ';
      size = 1;
    }
    part += character;
    size += bytes;
  }
  parts.push(part);
  return parts.join('\r\n');
}

const icsDate = (date: string) => date.replaceAll('-', '');

function dayAfter(date: string): string {
  const next = new Date(`${date}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return next.toISOString().slice(0, 10);
}

const icsStamp = (now: Date) => `${now.toISOString().replace(/[-:]/g, '').slice(0, 15)}Z`;

export function buildIcs(name: string, events: readonly IcsDayEvent[], now: Date): string {
  const stamp = icsStamp(now);
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//SEL Live//Recurring Payments//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${escapeIcsText(name)}`,
  ];
  for (const event of events) {
    lines.push(
      'BEGIN:VEVENT',
      `UID:${event.uid}`,
      `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${icsDate(event.date)}`,
      // The end of an all-day event is the day after its last day.
      `DTEND;VALUE=DATE:${icsDate(dayAfter(event.date))}`,
      `SUMMARY:${escapeIcsText(event.summary)}`,
    );
    if (event.description) lines.push(`DESCRIPTION:${escapeIcsText(event.description)}`);
    if (event.category) lines.push(`CATEGORIES:${escapeIcsText(event.category)}`);
    // A URI value: not text, so not escaped.
    if (event.url) lines.push(`URL:${event.url}`);
    lines.push(`STATUS:${event.cancelled ? 'CANCELLED' : event.tentative ? 'TENTATIVE' : 'CONFIRMED'}`, 'TRANSP:TRANSPARENT', 'END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return `${lines.map(foldIcsLine).join('\r\n')}\r\n`;
}
