/**
 * How a logged value reads to a person, the same on screen and in an export: dates as IST dates,
 * amounts grouped the Indian way, yes/no for booleans, a dash for nothing.
 */

import { instantOf } from './audit-diff.ts';
import { formatIstDate, formatIstDateTime } from './audit-time.ts';

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const ISO_DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

/** A value as text. */
export function formatAuditValueText(value: unknown): string {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'number') return Number.isFinite(value) ? value.toLocaleString('en-IN', { maximumFractionDigits: 2 }) : String(value);
  const instant = instantOf(value);
  if (instant !== null) return formatIstDateTime(instant);
  if (typeof value === 'string') {
    if (ISO_DAY.test(value)) return formatIstDate(Date.parse(`${value}T00:00:00+05:30`));
    if (ISO_DATE_TIME.test(value)) {
      const ms = Date.parse(value);
      if (Number.isFinite(ms)) {
        // A day stored as an instant lands on IST midnight; showing 12:00 AM would be noise.
        const ist = new Date(ms + 5.5 * 3600_000);
        return ist.getUTCHours() === 0 && ist.getUTCMinutes() === 0 ? formatIstDate(ms) : formatIstDateTime(ms);
      }
    }
    return value;
  }
  if (Array.isArray(value)) return value.length ? value.map(formatAuditValueText).join(', ') : '—';
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

/** "netAmount", "net_amount" or "address.city" → "Net amount", "Address › City". */
export function humanizeField(key: string): string {
  return key
    .split('.')
    .map((part) => {
      const words = part
        .replace(/\[(\d+)\]/g, ' $1')
        .replace(/[_-]+/g, ' ')
        .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();
      return words ? words[0].toUpperCase() + words.slice(1) : part;
    })
    .join(' › ');
}
