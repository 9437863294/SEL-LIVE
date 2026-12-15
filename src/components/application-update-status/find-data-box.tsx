'use client';

/**
 * "Find a record or value…": a search box that opens Find Data with what was typed. On the
 * dashboard's header and the home tab, for people given Data Search › View.
 */

import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { Search } from 'lucide-react';

import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';

import { useAuditRights } from './hooks';
import { AUS_ROOT } from './ui';

export function FindDataBox({ periodQuery, className }: { periodQuery?: string; className?: string }) {
  const { rights } = useAuditRights();
  const router = useRouter();
  const [text, setText] = useState('');
  if (!rights.search) return null;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const q = text.trim();
    if (!q) return;
    router.push(`${AUS_ROOT}/search?q=${encodeURIComponent(q)}${periodQuery ? `&${periodQuery}` : ''}`);
  };

  return (
    <form onSubmit={submit} role="search" className={cn('relative min-w-0', className)}>
      <label htmlFor="aus-find" className="sr-only">
        Find a record or value
      </label>
      <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
      <Input id="aus-find" value={text} onChange={(e) => setText(e.target.value)} placeholder="Find a record or value…" className="h-9 w-full min-w-0 pl-8 sm:w-[15rem]" />
    </form>
  );
}
