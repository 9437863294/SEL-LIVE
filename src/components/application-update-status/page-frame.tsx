'use client';

/**
 * What every page of Application Update Status starts with: the app's standard header (back, icon,
 * path, title — no description) with the period picker as its action, and the module registry.
 */

import { Suspense, type ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';

import { PageHeader, type HeaderCrumb } from '@/components/shared/page-header';
import { Skeleton } from '@/components/ui/skeleton';
import { useBackNavigation } from '@/hooks/use-back-navigation';
import { auditModuleById, buildAuditModules } from '@/lib/audit/audit-registry';
import { permissionModules } from '@/lib/permissions';

import type { ModuleInfo } from './api';
import { usePeriod, type PeriodState } from './hooks';
import { AUS_ROOT, PeriodPicker, ReachNotice } from './ui';

/** The registry, as the browser builds it from the same lists the server uses. */
export const AUDIT_MODULE_LIST: ModuleInfo[] = buildAuditModules(Object.keys(permissionModules));

/** A module by its URL id; a name only the log knows comes in as `?name=`. */
export function moduleForId(id: string, name?: string | null): ModuleInfo | null {
  return auditModuleById(id, AUDIT_MODULE_LIST, name ? [name] : []);
}

export const ROOT_CRUMB: HeaderCrumb = { label: 'Application Update Status', href: AUS_ROOT };

export function AusHeader({
  title,
  icon,
  crumbs = [],
  backFallback = AUS_ROOT,
  period,
  actions,
}: {
  title: ReactNode;
  icon: LucideIcon;
  /** The path after "Application Update Status". */
  crumbs?: HeaderCrumb[];
  backFallback?: string;
  /** The page's period; the picker is shown when given. */
  period?: PeriodState;
  actions?: ReactNode;
}) {
  const back = useBackNavigation(backFallback);
  return (
    <>
    <PageHeader
      icon={icon}
      title={title}
      breadcrumbs={[ROOT_CRUMB, ...crumbs]}
      backHref={back.href}
      backLabel={back.label}
      onBackClick={back.onClick}
      actions={
        period || actions ? (
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            {period ? <PeriodPicker preset={period.preset} period={period.period} onPreset={period.setPreset} onCustom={period.setCustom} /> : null}
            {actions}
          </div>
        ) : undefined
      }
    />
    <ReachNotice />
    </>
  );
}

/** `useSearchParams` needs a Suspense boundary above it. */
export function AusSuspense({ children }: { children: ReactNode }) {
  return (
    <Suspense
      fallback={
        <div className="flex flex-col gap-3" aria-busy="true">
          <Skeleton className="h-14 rounded-xl" />
          <Skeleton className="h-48 rounded-xl" />
        </div>
      }
    >
      {children}
    </Suspense>
  );
}

/** The period, for pages that show one. */
export { usePeriod };
