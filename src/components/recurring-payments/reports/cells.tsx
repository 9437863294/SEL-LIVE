'use client';

import { RP_TITLE } from '../rp-ui';
import Link from 'next/link';
import { cn } from '@/lib/utils';

/** Cells the report tables share. */

export const paymentHref = (id: string) => `/recurring-payments/payments/${id}`;

/**
 * A name that opens its record, cut to its column with the whole of it on hover. The click stops here:
 * the row opens the record too, and letting both run left two entries in the history, and moved this
 * tab as well when the link was opened in a new one.
 */
export function NameLink({ href, name, className }: { href: string; name: string; className?: string }) {
  return (
    <Link href={href} title={name} onClick={(event) => event.stopPropagation()} className={cn(RP_TITLE, 'hover:underline', className)}>
      {name}
    </Link>
  );
}

export function Cut({ text, className }: { text?: string | null; className?: string }) {
  if (!text) return <span className="text-muted-foreground">—</span>;
  return <span title={text} className={cn('block max-w-[10rem] truncate', className)}>{text}</span>;
}

/** `25 Dec 2026, 14:05` */
export function formatStamp(ms: number): string {
  if (!ms) return '—';
  return new Date(ms).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
}

export const plural = (count: number, noun: string, many = `${noun}s`) => `${count.toLocaleString('en-IN')} ${count === 1 ? noun : many}`;
