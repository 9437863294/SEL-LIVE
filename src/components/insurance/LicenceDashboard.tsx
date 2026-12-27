'use client';

import { useMemo } from 'react';
import Link from 'next/link';
import { AlertTriangle, CheckCircle2, Clock, FileBadge, Loader2, Plus, RefreshCw, Send, ShieldAlert, Users, Wallet } from 'lucide-react';
import { useAuthorization } from '@/hooks/useAuthorization';
import { compactInr, formatDay, formatInr } from '@/lib/insurance';
import { expiriesByMonth, licenceFigures, licencesByType } from '@/lib/insurance-licences';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { PageHeader } from '@/components/shared/page-header';
import { LicenceExpiryChart, LicenceTypeBreakdown, StandingMeter, StatTile } from '@/components/insurance/dashboard-parts';
import { AccessDenied, LoadFailed } from '@/components/insurance/insurance-ui';
import { DashboardSkeleton } from '@/components/insurance/InsuranceDashboard';
import { useLicences } from '@/components/insurance/use-licences';

const MONTHS_AHEAD = 12;

/** The licence book at a glance: figures and charts only. The licences themselves are on the pages the tiles open. */
export function LicenceDashboard() {
  const { can } = useAuthorization();
  const canOpen = can('View Module', 'Insurance');
  const canAdd = can('Add', 'Insurance.Licences');
  const { rows, loadedAt, reload, failed, denied, isLoading } = useLicences();

  const { figures, months, types } = useMemo(() => {
    const now = loadedAt ?? new Date();
    return { figures: licenceFigures(rows, now), months: expiriesByMonth(rows, MONTHS_AHEAD, now), types: licencesByType(rows, now) };
  }, [rows, loadedAt]);

  if (denied || (!isLoading && !canOpen)) return <AccessDenied what="view the licence dashboard" />;
  if (!loadedAt && failed) return <LoadFailed what="the licences" onRetry={reload} />;
  if (!loadedAt) return <DashboardSkeleton />;

  const attention = figures.expired + figures.overStrength;
  return (
    <div className="space-y-4">
      <PageHeader
        icon={FileBadge}
        title="Licence Dashboard"
        badge={attention > 0 && (
          <Badge variant="danger" className="gap-1.5">
            <AlertTriangle className="h-3 w-3" /> {attention} need{attention === 1 ? 's' : ''} action
          </Badge>
        )}
        actions={
          <>
            <Button size="sm" variant="outline" onClick={reload} disabled={isLoading} className="gap-1.5">
              {isLoading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />} Refresh
            </Button>
            {canAdd && (
              <Link href="/insurance/licences/new">
                <Button size="sm" className="w-full gap-1.5"><Plus className="h-3.5 w-3.5" /> Add Licence</Button>
              </Link>
            )}
          </>
        }
      />

      {failed && (
        <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50/60 px-4 py-3 text-sm text-amber-800">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /> Could not refresh. These figures were read on {formatDay(loadedAt, 'dd MMM, HH:mm')}.
        </div>
      )}

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-3 xl:grid-cols-6">
        <StatTile label="In force" value={String(figures.inForce)} sub={`of ${figures.total} recorded`} icon={FileBadge} href="/insurance/licences" />
        <StatTile label="Renewal due" value={String(figures.due)} sub={figures.due ? 'Apply now' : 'None'} icon={Clock} attention={figures.due > 0 ? 'warning' : undefined} href="/insurance/licences/renewals-due" />
        <StatTile label="Renewal applied" value={String(figures.applied)} sub={figures.applied ? 'With the authority' : 'None'} icon={Send} href="/insurance/licences/renewals-due" />
        <StatTile label="Expired" value={String(figures.expired)} sub={figures.expired ? 'Not renewed' : 'None'} icon={ShieldAlert} attention={figures.expired > 0 ? 'critical' : undefined} href="/insurance/licences/renewals-due" />
        <StatTile
          label="Workers deployed"
          value={figures.workersDeployed.toLocaleString('en-IN')}
          sub={figures.overStrength ? `${figures.overStrength} over licensed strength` : `${figures.workersPermitted.toLocaleString('en-IN')} permitted`}
          icon={Users}
          attention={figures.overStrength > 0 ? 'critical' : undefined}
          href="/insurance/licences"
        />
        <StatTile label="Deposits to recover" value={compactInr(figures.depositsHeld)} sub={formatInr(figures.depositsHeld)} icon={Wallet} href="/insurance/licences" />
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card className="min-w-0 border-border/60 lg:col-span-2">
          <CardHeader className="pb-2"><CardTitle className="text-base">Licences running out, next {MONTHS_AHEAD} months</CardTitle></CardHeader>
          <CardContent className="pt-2"><LicenceExpiryChart buckets={months} /></CardContent>
        </Card>
        <Card className="min-w-0 border-border/60">
          <CardHeader className="pb-3"><CardTitle className="text-base">Standing</CardTitle></CardHeader>
          <CardContent className="pt-0">
            <StandingMeter good={figures.active + figures.applied} total={figures.active + figures.applied + figures.due + figures.expired} icon={{ good: CheckCircle2, warning: Clock, critical: AlertTriangle }} noun="licences" />
          </CardContent>
        </Card>
      </div>

      <Card className="min-w-0 border-border/60">
        <CardHeader className="pb-3"><CardTitle className="text-base">Licences by type</CardTitle></CardHeader>
        <CardContent className="pt-0"><LicenceTypeBreakdown rows={types} icons={{ good: CheckCircle2, due: Clock, expired: AlertTriangle }} /></CardContent>
      </Card>
    </div>
  );
}
