'use client';

/** Small parts the vendor and category registers share: the quick views above a list and its column picker. */

import { useState, type ReactNode } from 'react';
import Link from 'next/link';
import { Columns3 } from 'lucide-react';
import { useInsideLink } from '@/components/shared/data-list';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';

/**
 * The link in a row that is itself clickable. Its click stops here, so opening it in a new tab does
 * not also move this page. On a phone the whole card is the link, and this is plain text inside it.
 */
export function RowLink({ href, title, className, children }: { href: string; title?: string; className?: string; children: ReactNode }) {
  if (useInsideLink()) return <span className={className} title={title}>{children}</span>;
  return <Link href={href} title={title} className={className} onClick={(event) => event.stopPropagation()}>{children}</Link>;
}

/** The ready-made cuts of a list, each with its count; one row that scrolls sideways on a phone. */
export function QuickViews<T extends string>({ value, onChange, views }: { value: T; onChange: (view: T) => void; views: ReadonlyArray<{ value: T; label: string; count: number }> }) {
  return (
    <div role="group" aria-label="Quick views" className="flex min-w-0 gap-1.5 overflow-x-auto pb-0.5">
      {views.map((view) => (
        <Button
          key={view.value}
          type="button"
          size="sm"
          variant={view.value === value ? 'default' : 'outline'}
          aria-pressed={view.value === value}
          className="shrink-0 gap-1.5 rounded-full"
          onClick={() => onChange(view.value)}
        >
          {view.label}
          <span className="tabular-nums opacity-80">{view.count}</span>
        </Button>
      ))}
    </div>
  );
}

/** Which optional columns a list shows, remembered in this browser. */
export function useColumnChoice<K extends string>(storageKey: string, hiddenAtFirst: readonly K[]) {
  const [hidden, setHidden] = useState<readonly K[]>(() => {
    if (typeof window === 'undefined') return hiddenAtFirst;
    try {
      const saved: unknown = JSON.parse(window.localStorage.getItem(storageKey) ?? 'null');
      return Array.isArray(saved) ? (saved as K[]) : hiddenAtFirst;
    } catch {
      return hiddenAtFirst;
    }
  });
  const toggle = (key: K, shown: boolean) => {
    const next = shown ? hidden.filter((item) => item !== key) : [...hidden, key];
    setHidden(next);
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(next));
    } catch {
      // Private browsing: the choice then lasts until the page is left.
    }
  };
  return { isShown: (key: K) => !hidden.includes(key), toggle };
}

export function ColumnPicker<K extends string>({ columns, choice }: { columns: ReadonlyArray<{ key: K; label: string }>; choice: { isShown: (key: K) => boolean; toggle: (key: K, shown: boolean) => void } }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="outline" size="icon" aria-label="Choose columns" title="Choose columns">
          <Columns3 className="h-4 w-4" aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-h-80 overflow-y-auto">
        <DropdownMenuLabel>Columns</DropdownMenuLabel>
        <DropdownMenuSeparator />
        {columns.map((column) => (
          <DropdownMenuCheckboxItem key={column.key} checked={choice.isShown(column.key)} onSelect={(event) => event.preventDefault()} onCheckedChange={(shown) => choice.toggle(column.key, shown === true)}>
            {column.label}
          </DropdownMenuCheckboxItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
