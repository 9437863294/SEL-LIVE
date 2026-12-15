'use client';

/** Application Update Status › Modules: a tile per module, active ones first; each opens its activity. */

import { useMemo, useState } from 'react';
import { Boxes } from 'lucide-react';

import { SearchInput } from '@/components/shared/filter-bar';
import { useSummary } from '@/components/application-update-status/hooks';
import { AusHeader, AusSuspense, usePeriod } from '@/components/application-update-status/page-frame';
import { ErrorNotice, ModuleTiles, PendingDays } from '@/components/application-update-status/ui';

function Modules() {
  const period = usePeriod();
  const summary = useSummary(period.period);
  const [search, setSearch] = useState('');
  const data = summary.data;

  const filtered = useMemo(() => {
    if (!data) return null;
    const q = search.trim().toLowerCase();
    if (!q) return { modules: data.modules, stats: data.stats };
    const keep = (name: string) => name.toLowerCase().includes(q);
    return {
      modules: data.modules.filter((m) => keep(m.name)),
      stats: { ...data.stats, modules: data.stats.modules.filter((m) => keep(m.module)) },
    };
  }, [data, search]);

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <AusHeader title="Modules" icon={Boxes} crumbs={[{ label: 'Modules' }]} period={period} />
      {summary.error ? <ErrorNotice message={summary.error} onRetry={summary.reload} /> : null}
      {data ? <PendingDays pending={data.pending} /> : null}
      <SearchInput value={search} onChange={setSearch} placeholder="Find a module…" label="Find a module" className="sm:max-w-xs" />
      <ModuleTiles modules={filtered?.modules ?? []} stats={filtered?.stats ?? null} periodQuery={period.periodQuery} showQuiet loading={summary.loading} />
    </div>
  );
}

export default function ModulesPage() {
  return (
    <AusSuspense>
      <Modules />
    </AusSuspense>
  );
}
