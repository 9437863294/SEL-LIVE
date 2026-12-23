'use client';

/** The page frame, small tables, and the record a link such as `?id=` asks to open. */

import { useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import type { LucideIcon } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/shared/page-header';
import { cn } from '@/lib/utils';

export const HOME = '/hotel-management';

export function Page({ title, icon, back, path = [], badge, actions, children }: { title: ReactNode; icon?: LucideIcon; back?: string; path?: { label: string; href?: string }[]; badge?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <PageHeader title={title} icon={icon} backHref={back} badge={badge} breadcrumbs={[{ label: 'Hotel Management', href: HOME }, ...path]} actions={actions} />
      {children}
    </div>
  );
}

export function MiniTable<T>({ rows, columns, empty = 'None.', keyOf }: { rows: readonly T[]; columns: { header: string; cell: (row: T, index: number) => ReactNode; right?: boolean }[]; empty?: string; keyOf: (row: T, index: number) => string }) {
  if (!rows.length) return <p className="text-sm text-muted-foreground">{empty}</p>;
  return (
    <div className="min-w-0 overflow-x-auto">
      <table className="w-full text-sm">
        <thead><tr className="border-b text-left text-xs text-muted-foreground">{columns.map((column) => <th key={column.header} scope="col" className={cn('whitespace-nowrap px-2 py-2 font-medium first:pl-0', column.right && 'text-right')}>{column.header}</th>)}</tr></thead>
        <tbody>{rows.map((row, index) => <tr key={keyOf(row, index)} className="border-b last:border-b-0">{columns.map((column) => <td key={column.header} className={cn('px-2 py-2 align-top first:pl-0 max-sm:min-w-24', column.right && 'text-right tabular-nums')}>{column.cell(row, index)}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

/** Which record is open. A notification's `?id=` opens it, also when the page is already showing. */
export function useOpenId(): [string | null, (id: string | null) => void] {
  const linked = useSearchParams()?.get('id') ?? null;
  const [state, setState] = useState({ linked, id: linked });
  if (state.linked !== linked) setState({ linked, id: linked });
  return [state.linked !== linked ? linked : state.id, (id) => setState({ linked, id })];
}

export function LinkButton({ href, icon: Icon, children, variant = 'default' }: { href: string; icon?: LucideIcon; children: ReactNode; variant?: 'default' | 'outline' }) {
  return <Button asChild variant={variant}><Link href={href}>{Icon && <Icon className="mr-2 h-4 w-4" aria-hidden="true" />}{children}</Link></Button>;
}
export const TextLink = ({ href, children }: { href: string; children: ReactNode }) => <Link href={href} className="whitespace-nowrap font-medium text-primary hover:underline">{children}</Link>;
