'use client';

import type { MouseEventHandler, ReactNode } from 'react';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { Button } from '@/components/ui/button';

/**
 * The slim row above a banner page's banner: back, the breadcrumb trail, and the page's actions — no
 * title, because the banner carries it (the user asked for each page's title once, 12-18). Used by
 * the HR pages laid out with a banner that also need a way back or header actions (candidate profile,
 * candidate documents); banner pages with neither drop the row altogether.
 */
export function HrPageBar({
  backHref,
  backLabel = 'Back',
  onBackClick,
  crumbs = [],
  actions,
}: {
  backHref?: string;
  backLabel?: string;
  onBackClick?: MouseEventHandler<HTMLAnchorElement>;
  crumbs?: Array<{ label: string; href?: string }>;
  actions?: ReactNode;
}) {
  return (
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
      <div className="flex min-w-0 items-center gap-2.5">
        {backHref && (
          <Button asChild variant="outline" size="icon" className="h-9 w-9 shrink-0 rounded-xl">
            <Link href={backHref} aria-label={backLabel} title={backLabel} onClick={onBackClick}>
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            </Link>
          </Button>
        )}
        {crumbs.length > 0 && (
          <nav aria-label="Breadcrumb" className="hidden min-w-0 truncate text-xs text-muted-foreground sm:block">
            {crumbs.map((crumb, index) => (
              <span key={`${crumb.label}-${index}`}>
                {index > 0 && <span className="mx-1.5 text-slate-300">/</span>}
                {crumb.href ? (
                  <Link href={crumb.href} className="hover:text-slate-700 hover:underline">
                    {crumb.label}
                  </Link>
                ) : (
                  <span className="text-slate-600">{crumb.label}</span>
                )}
              </span>
            ))}
          </nav>
        )}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}
