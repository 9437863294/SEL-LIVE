'use client';

/**
 * The home page's "Application Update Status" tab: the period's headline figures, then a tile per
 * module with activity — added, updated, deleted, people, the latest change — each opening that
 * module's activity. Figures and tiles only; the lists live in /application-update-status.
 *
 * The period here is the tab's own (today by default) rather than the address's: the home page's
 * address stays "/". Links carry it into the module.
 */

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { ArrowRight } from 'lucide-react';

import { clampPeriod, formatPeriod, periodRange, type PeriodPreset } from '@/lib/audit/audit-time';

import { FindDataBox } from './find-data-box';
import { useAuditRights, useSummary } from './hooks';
import { ActivityFigures, AUS_ROOT, ErrorNotice, ModuleTiles, PendingDays, PeriodPicker, ReachNotice, SectionTitle } from './ui';

export default function ApplicationUpdateStatusHome() {
  const [preset, setPreset] = useState<PeriodPreset>('today');
  const [custom, setCustom] = useState(() => periodRange('last7'));
  const period = useMemo(() => (preset === 'custom' ? clampPeriod(custom.from, custom.to) : periodRange(preset)), [preset, custom]);
  const periodQuery = preset === 'custom' ? `from=${period.from}&to=${period.to}` : `preset=${preset}`;
  const summary = useSummary(period);
  const { rights } = useAuditRights();
  const data = summary.data;

  return (
    <div className="flex min-w-0 flex-col gap-4 pt-3">
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
        <h2 className="min-w-0 text-base font-extrabold text-foreground">
          Application activity overview <span className="font-medium text-muted-foreground">· {formatPeriod(period)}</span>
        </h2>
        <FindDataBox periodQuery={periodQuery} className="ml-auto" />
        <PeriodPicker
          preset={preset}
          period={period}
          onPreset={(value) => {
            if (value === 'custom') setCustom(period);
            setPreset(value);
          }}
          onCustom={(from, to) => setCustom({ from, to })}
        />
      </div>

      <ReachNotice />

      {summary.error ? <ErrorNotice message={summary.error} onRetry={summary.reload} /> : null}
      {data ? <PendingDays pending={data.pending} /> : null}

      <ActivityFigures stats={data?.stats ?? null} loading={summary.loading} periodQuery={periodQuery} />

      <SectionTitle
        info={data ? `Showing ${data.reach}.` : undefined}
        actions={
          rights.moduleList ? (
            <Link href={`${AUS_ROOT}/modules?${periodQuery}`} className="flex items-center gap-1 text-xs font-semibold text-primary hover:underline">
              All modules
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          ) : null
        }
      >
        Module-wise update status
      </SectionTitle>
      <ModuleTiles modules={data?.modules ?? []} stats={data?.stats ?? null} periodQuery={periodQuery} loading={summary.loading} />
    </div>
  );
}
