import { millisOf } from '@/lib/recurring-payments-action-rules';

/** `25 Dec 2026, 04:10 pm`, from a Firestore timestamp or milliseconds; an em dash for neither. */
export function dateTime(value: unknown): string {
  const millis = typeof value === 'number' ? value : millisOf(value);
  if (!millis) return '—';
  return new Date(millis).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export const signedPercent = (value: number) => `${value > 0 ? '+' : value < 0 ? '−' : ''}${Math.abs(value).toFixed(1)}%`;

/** A document's stored reference is either an uploaded file's link or a number somebody typed. */
export const isLink = (reference: string | undefined): reference is string => /^https?:\/\//i.test(reference || '');
