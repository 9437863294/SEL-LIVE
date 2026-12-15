'use client';

/** Application Update Status › Users: everyone with recorded activity in the period, from the user master. */

import { useMemo, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Users } from 'lucide-react';

import { SearchInput } from '@/components/shared/filter-bar';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useSummary } from '@/components/application-update-status/hooks';
import { UsersTable } from '@/components/application-update-status/module-explore';
import { AusHeader, AusSuspense, usePeriod } from '@/components/application-update-status/page-frame';
import { ErrorNotice, PendingDays, personName } from '@/components/application-update-status/ui';

const ALL = '__all';

function UsersPage() {
  const period = usePeriod();
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const department = params.get('department');
  const moduleName = params.get('module');
  const summary = useSummary(period.period, { department, module: moduleName });
  const [search, setSearch] = useState('');
  const data = summary.data;

  const users = useMemo(() => {
    const list = data?.stats.users ?? [];
    const q = search.trim().toLowerCase();
    if (!q) return list;
    return list.filter((u) => {
      const p = data?.people[u.userId];
      return [personName(u.userId, data?.people ?? {}, u.name), p?.employeeId, p?.designation, p?.department].some((v) => v && v.toLowerCase().includes(q));
    });
  }, [data, search]);

  const setDepartment = (value: string) => {
    const next = new URLSearchParams(params.toString());
    if (value === ALL) next.delete('department');
    else next.set('department', value);
    router.replace(`${pathname}?${next.toString()}`, { scroll: false });
  };

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <AusHeader title={moduleName ? `Users of ${moduleName}` : 'Users'} icon={Users} crumbs={[{ label: 'Users' }]} period={period} />
      {summary.error ? <ErrorNotice message={summary.error} onRetry={summary.reload} /> : null}
      {data ? <PendingDays pending={data.pending} /> : null}
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <SearchInput value={search} onChange={setSearch} placeholder="Find by name, employee ID, designation…" label="Find a person" className="min-w-0 flex-1 sm:max-w-sm" />
        {data?.departments.length ? (
          <Select value={department ?? ALL} onValueChange={setDepartment}>
            <SelectTrigger className="h-9 w-[12rem] text-left" aria-label="Department">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All departments</SelectItem>
              {data.departments.map((name) => (
                <SelectItem key={name} value={name}>
                  {name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : null}
      </div>
      <UsersTable users={users} loading={summary.loading} people={data?.people ?? {}} periodQuery={period.periodQuery} moduleName={moduleName ?? undefined} />
    </div>
  );
}

export default function ApplicationUpdateStatusUsersPage() {
  return (
    <AusSuspense>
      <UsersPage />
    </AusSuspense>
  );
}
