'use client';

/**
 * The less used actions of a register row, behind one ⋯ button. Each menu keeps its own open state,
 * so a `DataList` may render it twice (phone card and table row) without the two opening together.
 */

import Link from 'next/link';
import { Fragment } from 'react';
import { MoreHorizontal, type LucideIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';

export interface RowMenuItem {
  key: string;
  label: string;
  icon: LucideIcon;
  /** A link, or `onSelect` for anything else. */
  href?: string;
  /** Opens `href` in a new tab: a page to print. */
  newTab?: boolean;
  onSelect?: () => void;
  danger?: boolean;
  /** Shown but not to be used; `label` should say why. */
  disabled?: boolean;
  /** Starts a new group. */
  separatorBefore?: boolean;
}

export function RowMenu({ label, items }: { /** Whose actions these are, for a screen reader. */ label: string; items: RowMenuItem[] }) {
  if (!items.length) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" className="h-8 px-2" aria-label={label}>
          <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
          <span className="ml-1.5 sm:hidden">More</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        {items.map((item, index) => {
          const body = (
            <>
              <item.icon className="mr-2 h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="min-w-0">{item.label}</span>
            </>
          );
          const tone = cn(item.danger && !item.disabled && 'text-destructive focus:text-destructive');
          return (
            <Fragment key={item.key}>
              {item.separatorBefore && index > 0 ? <DropdownMenuSeparator /> : null}
              {item.href && !item.disabled ? (
                <DropdownMenuItem asChild className={tone}>
                  <Link href={item.href} prefetch={false} {...(item.newTab ? { target: '_blank', rel: 'noopener noreferrer' } : {})}>
                    {body}
                  </Link>
                </DropdownMenuItem>
              ) : (
                <DropdownMenuItem disabled={item.disabled} className={tone} onSelect={() => item.onSelect?.()}>
                  {body}
                </DropdownMenuItem>
              )}
            </Fragment>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
