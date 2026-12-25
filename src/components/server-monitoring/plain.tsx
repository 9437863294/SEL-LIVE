'use client';

/** The frame of a screen that is about now and not about a period: header, refresh, and the states it can be in. */

import { RefreshCw, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

import { ErrorNotice } from '@/components/application-update-status/ui';
import type { HeaderCrumb } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

import { useMonitoring } from './api';
import { MonitoringHeader, Waiting } from './screen';

export function RefreshButton({ reload, loading }: { reload: () => void; loading: boolean }) {
  return (
    <Button type="button" size="sm" variant="outline" className="h-9 w-9 px-0" aria-label="Refresh now" title="Refresh now" onClick={reload} disabled={loading}>
      <RefreshCw className={cn('h-4 w-4', loading && 'animate-spin')} aria-hidden="true" />
    </Button>
  );
}

export function PlainScreen<T>({ path, title, icon, crumbs, backFallback, actions, every = null, children }: { path: string; title: string | ((data: T | null) => string); icon: LucideIcon; crumbs: HeaderCrumb[]; backFallback?: string; actions?: ReactNode; every?: number | null; children: (data: T, reload: () => void) => ReactNode }) {
  const { data, error, loading, reload } = useMonitoring<T>(path, every);
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <MonitoringHeader title={typeof title === 'string' ? title : title(data)} icon={icon} crumbs={crumbs} backFallback={backFallback} actions={<div className="flex min-w-0 flex-wrap items-center gap-2">{actions}<RefreshButton reload={reload} loading={loading} /></div>} />
      {error ? <ErrorNotice message={error} onRetry={reload} /> : null}
      {data ? <div className="flex min-w-0 flex-col gap-4" aria-busy={loading}>{children(data, reload)}</div> : error ? null : <Waiting />}
    </div>
  );
}
