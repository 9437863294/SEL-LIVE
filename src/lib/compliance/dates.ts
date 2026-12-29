/** Wage-month arithmetic on plain `YYYY-MM` and `YYYY-MM-DD` text, so no machine's timezone can move a day. */

export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export const pad = (n: number) => String(n).padStart(2, '0');
export function monthParts(month: string): { year: number; month: number } {
  const [year, number] = month.split('-').map(Number);
  return { year, month: number };
}
export function daysIn(month: string): number {
  const parts = monthParts(month);
  return new Date(Date.UTC(parts.year, parts.month, 0)).getUTCDate();
}
export const monthName = (month: string) => MONTHS[monthParts(month).month - 1];
export const monthLabel = (month: string) => `${monthName(month)} ${monthParts(month).year}`;
export const firstDay = (month: string) => `${month}-01`;
export const lastDay = (month: string) => `${month}-${pad(daysIn(month))}`;
export function addMonths(month: string, by: number): string {
  const parts = monthParts(month);
  const at = parts.year * 12 + parts.month - 1 + by;
  return `${Math.floor(at / 12)}-${pad((at % 12) + 1)}`;
}
/** `2026-06-30` → `30-06-2026`; empty stays empty. */
export function dmy(iso: string | null | undefined, separator = '-'): string {
  if (!iso) return '';
  const [year, month, day] = iso.split('-');
  return [day, month, year].join(separator);
}
/** The Date exceljs writes, which reads a Date by its UTC fields. */
export function excelDate(iso: string): Date {
  const [year, month, day] = iso.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day));
}
export const isIsoDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)) && excelDate(value).toISOString().slice(0, 10) === value;
export const isMonth = (value: string) => /^\d{4}-(0[1-9]|1[0-2])$/.test(value);

/** Whole days from one date to another; negative when `to` is earlier. */
export const daysBetween = (from: string, to: string) => Math.round((excelDate(to).getTime() - excelDate(from).getTime()) / 86_400_000);

/** The day a month's pack is due: `dueDay` of the month after it. */
export function dueDate(month: string, dueDay: number): string {
  const next = addMonths(month, 1);
  return `${next}-${pad(Math.min(Math.max(1, dueDay), daysIn(next)))}`;
}

/** Whether a period (open-ended when `to` is null) touches the month. */
export const touchesMonth = (period: { from: string; to: string | null }, month: string) => period.from <= lastDay(month) && (!period.to || period.to >= firstDay(month));
